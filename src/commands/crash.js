// /crash – a rakéta szorzója nő, időben ki kell szállni (a tulajdonos kérése, 2026-11-17: új szórakoztató parancsok a
// blackjack mintájára). A szabályok: src/services/crashGame.js; a kártya: src/services/crashCard.js.
//
// Menet: a parancs levonja a tétet; rövid visszaszámlálás után a rakéta felszáll, és a kártya kb. másodpercenként
// frissül. A „Kiszállok” gomb a bot órája szerinti pillanatnyi szorzóval fizet (ez sosem kevesebb a kiírtnál, mert a kép
// egy kicsit késik). Megadható automatikus kiszállás is (pl. 2,00×). Kiszállás után a rakéta tovább repül, hogy látszódjon,
// hol zuhant le; a végén az „Újra” gomb ugyanazzal a téttel indít új kört.
//
// Pénzügyi védelem: egyszerre egy kör tagonként; a lezuhanási pont a kör elején, titokban eldől; a kör elszámolása
// egyszer történik (kiszállás vagy lezuhanás, amelyik előbb jön), a jóváírás hibánál újrapróbál; a Discord-szerkesztés
// hibája a pénzt nem érinti.
const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const { addCredits, removeCredits, getCreditBalance } = require('../services/economy');
const { cardDisplayName } = require('../services/cardText');
const crash = require('../services/crashGame');
const { renderCrashCard, formatMultiplier } = require('../services/crashCard');
const { formatNumber } = require('../services/leaderboardCard');

const COUNTDOWN_MS = 2000;
const FRAME_MS = 1200;
const BUSY_FRAME_MS = 2400;
// Ha egyszerre sok rakéta repül, ritkábban frissítünk (Discord-szerkesztési limit védelme).
const MAX_CONCURRENT_FLIGHTS = 6;
const REPLAY_IDLE_MS = 60_000;
const SESSION_MAX_MS = 20 * 60_000;
const GRANT_RETRY_DELAY_MS = 400;

const activeRounds = new Set();
let flying = 0;

function getMaxStake() {
  const parsed = Number.parseInt(process.env.CASINO_MAX_STAKE ?? '25000', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : Infinity;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function grantCredits(guildId, userId, amount, context) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const balance = await addCredits(guildId, userId, amount);
      return { ok: true, balance };
    } catch (error) {
      if (attempt === 2) {
        console.error(`Crash: nem sikerült jóváírni ${amount} kreditet (${context}, userId=${userId}): ${error.message}`);
        return { ok: false, balance: null };
      }
      // eslint-disable-next-line no-await-in-loop
      await sleep(GRANT_RETRY_DELAY_MS);
    }
  }
  return { ok: false, balance: null };
}

function altOf(view) {
  const status = {
    countdown: 'Indul', flying: view.cashedAt ? 'Kiszálltál, a rakéta még repül' : 'Repül', crashed: 'Lezuhant',
  }[view.status];
  const parts = ['Crash', status, `Szorzó: ${formatMultiplier(view.multiplier)}`, `Tét: ${formatNumber(view.stake)}`];
  if (view.autoCashOut) parts.push(`Automatikus kiszállás: ${formatMultiplier(view.autoCashOut)}`);
  if (view.cashedAt) parts.push(`Kiszállás: ${formatMultiplier(view.cashedAt)}`, `Nyeremény: ${formatNumber(view.payout)}`);
  if (view.status === 'crashed') parts.push(`Eredmény: ${view.cashedAt ? 'nyert' : 'vesztett'}`, `Új egyenleg: ${view.balance == null ? '–' : formatNumber(view.balance)}`);
  return parts.join(' | ');
}

function buildButtons(sessionId, round, { phase, locked = false }) {
  const row = new ActionRowBuilder();
  if (phase === 'over') {
    row.addComponents(new ButtonBuilder()
      .setCustomId(`cr:${sessionId}:again`)
      .setStyle(ButtonStyle.Primary)
      .setEmoji('🔁')
      .setLabel(`Újra (${formatNumber(round.stake)} kredit)`)
      .setDisabled(locked));
    return row;
  }
  if (round.cashedAt) {
    row.addComponents(new ButtonBuilder()
      .setCustomId(`cr:${sessionId}:cash`)
      .setStyle(ButtonStyle.Success)
      .setLabel(`Kiszálltál ${formatMultiplier(round.cashedAt)} · +${formatNumber(round.payout)}`)
      .setDisabled(true));
    return row;
  }
  const shown = phase === 'countdown' ? round.stake : crash.payoutFor(round.stake, round.shownMultiplier);
  row.addComponents(new ButtonBuilder()
    .setCustomId(`cr:${sessionId}:cash`)
    .setStyle(ButtonStyle.Success)
    .setEmoji('🪂')
    .setLabel(phase === 'countdown' ? 'Kiszállok (mindjárt indul)' : `Kiszállok · ${formatNumber(shown)} kredit`)
    .setDisabled(locked || phase === 'countdown'));
  return row;
}

async function buildPayload(sessionId, round, view, frameNo, options) {
  const components = [buildButtons(sessionId, round, options)];
  try {
    const image = await renderCrashCard(view);
    return {
      content: options.notice ?? '',
      embeds: [],
      files: [new AttachmentBuilder(image, { name: `crash-${frameNo}.png`, description: altOf(view) })],
      attachments: [],
      components,
    };
  } catch (error) {
    console.error(`Crash: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    const embed = new EmbedBuilder()
      .setColor(view.status === 'crashed' && !view.cashedAt ? 0xef5350 : 0x5fd1ff)
      .setTitle(`🚀 Crash · ${formatMultiplier(view.multiplier)}`)
      .setDescription(altOf(view).replace(/ \| /g, '\n'));
    return { content: options.notice ?? '', embeds: [embed], files: [], attachments: [], components };
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('crash')
    .setDescription('Crash kreditért: a rakéta szorzója nő, szállj ki, mielőtt lezuhan.')
    .addIntegerOption((option) => option
      .setName('kredit')
      .setDescription('A tét összege kreditben.')
      .setRequired(true)
      .setMinValue(1))
    .addNumberOption((option) => option
      .setName('kiszallas')
      .setNameLocalization('hu', 'kiszállás')
      .setDescription('Automatikus kiszállás ennél a szorzónál, például 2 (1,01–25). Ha üres, csak a gombbal szállsz ki.')
      .setRequired(false)
      .setMinValue(1.01)
      .setMaxValue(25)),

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({ content: 'Ezt a parancsot csak szerveren használhatod.', flags: MessageFlags.Ephemeral });
      return;
    }
    const { guildId } = interaction;
    const userId = interaction.user.id;
    const stake = interaction.options.getInteger('kredit', true);
    const autoOption = interaction.options.getNumber('kiszallas');
    const autoCashOut = autoOption == null ? null : crash.normalizeAutoCashOut(autoOption);
    const maxStake = getMaxStake();
    if (!(stake >= 1 && stake <= maxStake)) {
      await interaction.reply({ content: `Érvénytelen tét. Minimum 1, maximum ${formatNumber(maxStake)} kredit.`, flags: MessageFlags.Ephemeral });
      return;
    }
    const key = `${guildId}:${userId}`;
    if (activeRounds.has(key)) {
      await interaction.reply({ content: 'Már repül egy rakétád. Várd meg a végét, utána indíthatsz újat.', flags: MessageFlags.Ephemeral });
      return;
    }

    let holding = false;
    const acquire = () => {
      if (holding) return true;
      if (activeRounds.has(key)) return false;
      holding = true;
      activeRounds.add(key);
      return true;
    };
    const release = () => {
      if (holding) {
        holding = false;
        activeRounds.delete(key);
      }
    };
    acquire();

    try {
      await removeCredits(guildId, userId, stake);
    } catch {
      release();
      const balance = await getCreditBalance(guildId, userId).catch(() => null);
      await interaction.reply({
        content: `Nincs elég egyenleged ehhez a téthez.${balance == null ? '' : ` Egyenleg: **${formatNumber(balance)}** kredit.`}`,
        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
      return;
    }

    const name = cardDisplayName(interaction.member, interaction.user, null);
    const sessionId = interaction.id;
    const sessionStartedAt = Date.now();
    let frameNo = 0;
    let message = null;
    let collector = null;
    let replayTimer = null;

    const newRound = () => ({
      stake,
      autoCashOut,
      crashPoint: crash.rollCrashPoint(),
      launchAt: Date.now() + COUNTDOWN_MS,
      shownMultiplier: 1,
      cashedAt: null,
      payout: 0,
      settled: false, // kiszállt vagy lezuhant (a pénz elszámolva)
      over: false, // a rakéta lezuhant (a kép is a végén van)
      balance: null,
      notice: null,
      shownCountdown: false,
      finalShown: false,
    });
    let round = newRound();
    let collectorEnded = false;

    const viewOf = (status) => ({
      status,
      multiplier: status === 'crashed' ? round.crashPoint : round.shownMultiplier,
      reachedMax: round.crashPoint >= crash.readMaxMultiplier(),
      stake: round.stake,
      autoCashOut: round.autoCashOut,
      cashedAt: round.cashedAt,
      payout: round.cashedAt ? round.payout : crash.payoutFor(round.stake, round.shownMultiplier),
      balance: round.balance,
      name,
    });

    // Kiszállás adott szorzóval: egyszer fut (a settled jelző még a jóváírás előtt beáll).
    const settleCashOut = async (multiplier, reason) => {
      if (round.settled) return false;
      round.settled = true;
      round.cashedAt = multiplier;
      round.payout = crash.payoutFor(round.stake, multiplier);
      const grant = await grantCredits(guildId, userId, round.payout, `kiszállás ${multiplier} (${reason})`);
      round.balance = grant.balance;
      if (!grant.ok) round.notice = '⚠️ A nyeremény jóváírásánál hiba történt, kérlek jelezd egy adminnak!';
      return true;
    };

    const edit = async (payload) => {
      if (!message) return;
      await message.edit(payload).catch((error) => {
        console.error(`Crash: az üzenet nem frissíthető (${message.id}): ${error.message}`);
      });
    };

    // Egy kör a felszállástól a lezuhanásig: a képkockák, az automatikus kiszállás és a lezuhanás.
    const fly = async () => {
      const current = round;
      const crashAtMs = current.launchAt + crash.timeToReach(current.crashPoint);
      const autoAtMs = current.autoCashOut && current.autoCashOut < current.crashPoint
        ? current.launchAt + crash.timeToReach(current.autoCashOut)
        : null;
      flying += 1;
      try {
        while (!current.over) {
          const now = Date.now();
          if (autoAtMs != null && !current.settled && now >= autoAtMs) {
            current.shownMultiplier = current.autoCashOut;
            // eslint-disable-next-line no-await-in-loop
            await settleCashOut(current.autoCashOut, 'automatikus');
          }
          if (now >= crashAtMs) {
            // A legnagyobb szorzónál a rakéta célba ér: aki még bent van, ezzel a szorzóval kiszáll.
            if (!current.settled && current.crashPoint >= crash.readMaxMultiplier()) {
              current.shownMultiplier = current.crashPoint;
              // eslint-disable-next-line no-await-in-loop
              await settleCashOut(current.crashPoint, 'célba ért');
            }
            current.over = true;
            if (!current.settled) {
              current.settled = true;
              // eslint-disable-next-line no-await-in-loop
              current.balance = await getCreditBalance(guildId, userId).catch(() => null);
            } else if (current.balance == null) {
              // eslint-disable-next-line no-await-in-loop
              current.balance = await getCreditBalance(guildId, userId).catch(() => null);
            }
            break;
          }
          if (now >= current.launchAt) {
            current.shownMultiplier = Math.max(current.shownMultiplier, crash.multiplierAt(now - current.launchAt));
            if (current.shownMultiplier >= current.crashPoint) current.shownMultiplier = crash.floor2(current.crashPoint - 0.01);
          }
          const phase = now < current.launchAt ? 'countdown' : 'flying';
          // A visszaszámlálás képe körönként egyszer kell (az első körnél már az indító üzenet mutatja).
          if (phase === 'flying' || !current.shownCountdown) {
            current.shownCountdown = true;
            // eslint-disable-next-line no-await-in-loop
            await edit(await buildPayload(sessionId, current, viewOf(phase), (frameNo += 1), { phase, notice: current.notice }));
          }
          // A következő képkocka, de a lezuhanás és az automatikus kiszállás pillanatát nem lépjük át.
          const interval = flying > MAX_CONCURRENT_FLIGHTS ? BUSY_FRAME_MS : FRAME_MS;
          const targets = [Date.now() + interval, crashAtMs];
          if (autoAtMs != null && !current.settled) targets.push(autoAtMs);
          if (Date.now() < current.launchAt) targets.push(current.launchAt);
          const wait = Math.max(50, Math.min(...targets) - Date.now());
          // eslint-disable-next-line no-await-in-loop
          await sleep(wait);
        }
      } finally {
        flying -= 1;
      }
      release();
      await edit(await buildPayload(sessionId, current, viewOf('crashed'), (frameNo += 1), {
        phase: 'over', notice: current.notice, locked: collectorEnded,
      }));
      current.finalShown = true;
      // Az „Újra” egy percig nyomható.
      clearTimeout(replayTimer);
      if (!collectorEnded) replayTimer = setTimeout(() => collector?.stop('idle'), REPLAY_IDLE_MS);
    };

    try {
      const first = await buildPayload(sessionId, round, viewOf('countdown'), (frameNo += 1), { phase: 'countdown' });
      delete first.attachments;
      await interaction.reply(first);
      message = await interaction.fetchReply();
      round.shownCountdown = true;
    } catch (error) {
      console.error(`Crash: az indító üzenet nem küldhető el (${error.message}), a tét visszajár.`);
      await grantCredits(guildId, userId, stake, 'visszatérítés: nem indult el');
      release();
      return;
    }

    collector = message.createMessageComponentCollector({
      time: SESSION_MAX_MS,
      filter: (i) => i.customId.startsWith(`cr:${sessionId}:`),
    });

    let busy = false;
    collector.on('collect', async (btn) => {
      if (btn.user.id !== userId) {
        await btn.reply({ content: 'Ez nem a te rakétád. Indíts sajátot: `/crash`.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      const action = btn.customId.split(':')[2];
      if (action === 'cash') {
        // A kiszállás pillanata a gombnyomás beérkezése: a szorzót és az elszámolás jelzőjét még bármilyen várakozás
        // előtt rögzítjük, így a közben lejáró lezuhanás nem előzheti meg.
        const pressedAt = Date.now();
        const current = round;
        let settling = null;
        if (!current.settled && pressedAt >= current.launchAt) {
          const multiplier = crash.cashOutAt(pressedAt - current.launchAt, current.crashPoint);
          if (multiplier != null) {
            current.shownMultiplier = Math.max(current.shownMultiplier, multiplier);
            settling = settleCashOut(multiplier, 'gomb');
          }
        }
        await btn.deferUpdate().catch(() => {});
        if (!settling) return;
        await settling;
        if (!current.over) {
          await edit(await buildPayload(sessionId, current, viewOf('flying'), (frameNo += 1), { phase: 'flying', notice: current.notice }));
        }
        return;
      }
      if (action !== 'again' || busy) {
        await btn.deferUpdate().catch(() => {});
        return;
      }
      busy = true;
      try {
        await btn.deferUpdate().catch(() => {});
        if (!round.over) return;
        if (Date.now() - sessionStartedAt > SESSION_MAX_MS - REPLAY_IDLE_MS) {
          await btn.followUp({ content: 'A munkamenet lejárt, indíts újat a `/crash` paranccsal.', flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }
        if (!acquire()) {
          await btn.followUp({ content: 'Már repül egy másik rakétád. Várd meg a végét.', flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }
        try {
          await removeCredits(guildId, userId, stake);
        } catch {
          release();
          const balance = await getCreditBalance(guildId, userId).catch(() => null);
          await btn.followUp({
            content: `Nincs elég egyenleged az újabb körhöz.${balance == null ? '' : ` Egyenleg: **${formatNumber(balance)}** kredit.`}`,
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
          return;
        }
        clearTimeout(replayTimer);
        round = newRound();
        fly().catch((error) => console.error(`Crash: a kör hibával állt le (${error.message})`));
      } finally {
        busy = false;
      }
    });

    collector.on('end', async () => {
      collectorEnded = true;
      clearTimeout(replayTimer);
      // Ha a kör még tart (munkamenet vége repülés közben), a fly() maga zárja le, már tiltott gombbal.
      for (let i = 0; !round.finalShown && i < 400; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await sleep(100);
      }
      await edit({ components: [buildButtons(sessionId, round, { phase: 'over', locked: true })] });
    });

    fly().catch((error) => console.error(`Crash: a kör hibával állt le (${error.message})`));
  },
};

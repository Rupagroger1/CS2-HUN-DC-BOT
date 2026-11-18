// /rulett – közös rulettasztal (a tulajdonos kérése, 2026-11-18). A szabályok: src/services/rouletteGame.js, a kártya:
// src/services/rouletteCard.js.
//
// Menet: a `/rulett tét:500` asztalt nyit a csatornán. 30 másodpercig bárki tehet rá: minden gombnyomás egy tét az asztal
// tétjével (szín, páros/páratlan, fele, tucat), számra a két lenyíló menüből. Egy tag egy pörgetésre legfeljebb 8 tétet
// tehet. A nyitó a „Pörgetés most” gombbal hamarabb is indíthatja. Egy pörgetés mindenkinek; utána a kártyán a nyertes
// tétek, és az „Új kör” gombbal (bárki) ugyanazon az üzeneten új kör indul.
//
// Pénzügyi védelem: a tét a gombnyomáskor levonódik (atomi levonás, fedezet nélkül nem megy); a fogadás lezárása és a
// nyerő szám sorsolása szinkron, így a késve (a lezárás után) teljesülő levonás tétje visszajár, és nem vesz részt; a
// kifizetés egyszer, tagonként összevonva történik, hibánál újrapróbál; ha a kör félbeszakad (pl. törölték az üzenetet a
// fogadás alatt), minden tét visszajár.
const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  AttachmentBuilder,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const { addCredits, removeCredits, getCreditBalance } = require('../services/economy');
const { cardDisplayName } = require('../services/cardText');
const roulette = require('../services/rouletteGame');
const { renderRouletteCard } = require('../services/rouletteCard');
const { formatNumber } = require('../services/leaderboardCard');

const BETTING_MS = 30_000;
const REFRESH_MS = 2500;
const SPIN_FRAMES = 3;
const FRAME_MS = 1100;
const REPLAY_MS = 60_000;
const SESSION_MAX_MS = 30 * 60_000;
const MAX_BETS_PER_USER = 8;
const GRANT_RETRY_DELAY_MS = 400;

const OUTSIDE_ROWS = [
  [['red', 'Piros', ButtonStyle.Danger], ['black', 'Fekete', ButtonStyle.Secondary], ['even', 'Páros', ButtonStyle.Primary], ['odd', 'Páratlan', ButtonStyle.Primary]],
  [['low', '1–18', ButtonStyle.Secondary], ['high', '19–36', ButtonStyle.Secondary], ['d1', '1–12', ButtonStyle.Secondary], ['d2', '13–24', ButtonStyle.Secondary], ['d3', '25–36', ButtonStyle.Secondary]],
];

// Csatornánként egy asztal.
const tables = new Map();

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
      await addCredits(guildId, userId, amount);
      return true;
    } catch (error) {
      if (attempt === 2) {
        console.error(`Rulett: nem sikerült jóváírni ${amount} kreditet (${context}, userId=${userId}): ${error.message}`);
        return false;
      }
      // eslint-disable-next-line no-await-in-loop
      await sleep(GRANT_RETRY_DELAY_MS);
    }
  }
  return false;
}

// A kártyára kerülő név: díszbetűs becenévnél a Discord-felhasználónév (cardText.js).
function displayName(member, user) {
  return cardDisplayName(member, user, 'Ismeretlen');
}

const PHASE_LABEL = { betting: 'Fogadás', spinning: 'Pörgetés', result: 'Eredmény', closed: 'Lezárva' };

function altOf(table, view) {
  const parts = ['Rulett', PHASE_LABEL[view.phase], `Kör: ${table.round}`, `Tét: ${formatNumber(table.stake)}`, `Tétek: ${view.bets.length}`, `Kassza: ${formatNumber(view.totalStake ?? 0)}`];
  if (view.phase === 'result') {
    parts.push(`Eredmény: ${view.pocket} ${roulette.colorName(view.pocket)}`, `Nyertes tétek: ${view.winners}`, `Kifizetve: ${formatNumber(view.totalPaid ?? 0)}`);
  }
  return parts.join(' | ');
}

function numberOptions(from, to) {
  const options = [];
  for (let n = from; n <= to; n += 1) {
    options.push({ label: `${n} (${roulette.colorName(n)})`, value: `n:${n}` });
  }
  return options;
}

function buildComponents(table, phase) {
  const prefix = `rl:${table.id}`;
  if (phase === 'betting') {
    const rows = OUTSIDE_ROWS.map((row) => new ActionRowBuilder().addComponents(
      row.map(([key, label, style]) => new ButtonBuilder().setCustomId(`${prefix}:b:${table.round}:${key}`).setStyle(style).setLabel(label)),
    ));
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
      .setCustomId(`${prefix}:n:${table.round}:low`).setPlaceholder('Számra teszek: 0–18').addOptions(numberOptions(0, 18))));
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
      .setCustomId(`${prefix}:n:${table.round}:high`).setPlaceholder('Számra teszek: 19–36').addOptions(numberOptions(19, 36))));
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${prefix}:spin:${table.round}`).setStyle(ButtonStyle.Success).setEmoji('🎡').setLabel('Pörgetés most (nyitó)'),
    ));
    return rows;
  }
  if (phase === 'result' && !table.locked) {
    return [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${prefix}:again:${table.round}`).setStyle(ButtonStyle.Success).setEmoji('🔁').setLabel('Új kör'),
    )];
  }
  return [];
}

async function buildPayload(table, view) {
  const components = buildComponents(table, view.phase);
  table.frameNo += 1;
  try {
    const image = await renderRouletteCard(view);
    return {
      content: view.notice ?? '',
      embeds: [],
      files: [new AttachmentBuilder(image, { name: `rulett-${table.frameNo}.png`, description: altOf(table, view) })],
      attachments: [],
      components,
    };
  } catch (error) {
    console.error(`Rulett: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    const lines = view.bets.slice(0, 15).map((bet) => `• **${bet.name}** – ${bet.label} – ${formatNumber(bet.stake)}${view.phase === 'result' ? (bet.payout ? ` → +${formatNumber(bet.payout)}` : ' → 0') : ''}`);
    const embed = new EmbedBuilder()
      .setColor(view.phase === 'result' ? 0x3ddc84 : 0x7fb4ff)
      .setTitle(`🎡 Rulett · ${PHASE_LABEL[view.phase]}${view.phase === 'result' ? ` · ${view.pocket} (${roulette.colorName(view.pocket)})` : ''}`)
      .setDescription(`${altOf(table, view).replace(/ \| /g, ' · ')}\n\n${lines.join('\n') || 'Nincs tét.'}`);
    return { content: view.notice ?? '', embeds: [embed], files: [], attachments: [], components };
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('rulett')
    .setDescription('Közös rulettasztal kreditért: 30 másodperc fogadás, egy pörgetés mindenkinek.')
    .addIntegerOption((option) => option
      .setName('tet')
      .setNameLocalization('hu', 'tét')
      .setDescription('Egy tét összege ezen az asztalon (minden gombnyomás ennyi).')
      .setRequired(true)
      .setMinValue(1)),

  async execute(interaction) {
    if (!interaction.guildId || !interaction.channelId) {
      await interaction.reply({ content: 'Ezt a parancsot csak szerveren használhatod.', flags: MessageFlags.Ephemeral });
      return;
    }
    const { guildId, channelId } = interaction;
    const stake = interaction.options.getInteger('tet', true);
    const maxStake = getMaxStake();
    if (!(stake >= 1 && stake <= maxStake)) {
      await interaction.reply({ content: `Érvénytelen tét. Minimum 1, maximum ${formatNumber(maxStake)} kredit.`, flags: MessageFlags.Ephemeral });
      return;
    }
    const existing = tables.get(channelId);
    if (existing && existing.phase !== 'result') {
      await interaction.reply({
        content: `Ezen a csatornán már fut egy rulettasztal (${formatNumber(existing.stake)} kredit/tét). Tegyél rá ott!`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (existing) existing.close();

    const table = {
      id: interaction.id,
      guildId,
      channelId,
      stake,
      openerId: interaction.user.id,
      round: 0,
      phase: 'betting',
      bets: [],
      pending: new Map(),
      closesAt: 0,
      frameNo: 0,
      locked: false,
      closed: false,
      close: () => {},
    };
    tables.set(channelId, table);

    let message = null;
    let collector = null;
    let spinTimer = null;
    let refreshTimer = null;
    let replayTimer = null;
    let lastRefresh = 0;

    const totals = () => table.bets.reduce((sum, bet) => sum + bet.stake, 0);
    const bettingView = () => ({
      phase: 'betting',
      stake,
      secondsLeft: Math.max(0, Math.ceil((table.closesAt - Date.now()) / 1000)),
      bets: table.bets,
      totalStake: totals(),
    });
    const edit = async (payload) => {
      if (!message) return;
      await message.edit(payload).catch((error) => {
        console.error(`Rulett: az üzenet nem frissíthető (${message.id}): ${error.message}`);
      });
    };
    const release = () => {
      if (tables.get(channelId) === table) tables.delete(channelId);
    };

    // A kártya frissítése fogadás közben (legfeljebb REFRESH_MS-enként, hogy a Discord ne fojtsa vissza).
    const scheduleRefresh = () => {
      if (refreshTimer || table.phase !== 'betting') return;
      const wait = Math.max(0, lastRefresh + REFRESH_MS - Date.now());
      refreshTimer = setTimeout(async () => {
        refreshTimer = null;
        if (table.phase !== 'betting') return;
        lastRefresh = Date.now();
        await edit(await buildPayload(table, bettingView()));
      }, wait);
    };

    // Minden tét visszatérítése (félbeszakadt kör).
    const refundAll = async (reason) => {
      const byUser = new Map();
      for (const bet of table.bets) byUser.set(bet.userId, (byUser.get(bet.userId) ?? 0) + bet.stake);
      table.bets = [];
      const results = await Promise.all([...byUser].map(([userId, amount]) => grantCredits(guildId, userId, amount, `visszatérítés (${reason})`)));
      return results.every(Boolean);
    };

    const spin = async () => {
      if (table.phase !== 'betting') return;
      // A fogadás lezárása és a sorsolás szinkron: innentől beérkező levonás tétje visszajár.
      table.phase = 'spinning';
      clearTimeout(spinTimer);
      clearTimeout(refreshTimer);
      refreshTimer = null;
      const pocket = roulette.rollPocket();
      const bets = table.bets;
      if (!bets.length) {
        table.phase = 'closed';
        table.locked = true;
        release();
        await edit(await buildPayload(table, { phase: 'closed', stake, bets: [], totalStake: 0, note: 'Senki nem tett, az asztal bezárult.' }));
        collector?.stop('empty');
        return;
      }
      for (let frame = 0; frame < SPIN_FRAMES; frame += 1) {
        // eslint-disable-next-line no-await-in-loop
        await edit(await buildPayload(table, {
          phase: 'spinning', stake, bets, totalStake: totals(), rotation: frame * 1.7 + 0.4, ballAngle: -frame * 2.6 - 0.8,
        }));
        // eslint-disable-next-line no-await-in-loop
        await sleep(FRAME_MS);
      }
      // Elszámolás: tétenként a kifizetés, tagonként összevonva egy jóváírás.
      const byUser = new Map();
      for (const bet of bets) {
        bet.payout = roulette.payoutFor(bet.key, bet.stake, pocket);
        if (bet.payout > 0) byUser.set(bet.userId, (byUser.get(bet.userId) ?? 0) + bet.payout);
      }
      const grants = await Promise.all([...byUser].map(([userId, amount]) => grantCredits(guildId, userId, amount, `rulett nyeremény (${pocket})`)));
      table.phase = 'result';
      const totalPaid = bets.reduce((sum, bet) => sum + bet.payout, 0);
      const view = {
        phase: 'result', stake, bets, pocket, totalStake: totals(), totalPaid,
        winners: bets.filter((bet) => bet.payout > 0).length, rotation: 0.6,
        notice: grants.every(Boolean) ? '' : '⚠️ Egy nyeremény jóváírásánál hiba történt, kérlek jelezd egy adminnak!',
      };
      await edit(await buildPayload(table, view));
      table.lastView = view;
      clearTimeout(replayTimer);
      replayTimer = setTimeout(() => collector?.stop('idle'), REPLAY_MS);
    };

    const startRound = async (openerId) => {
      table.round += 1;
      table.phase = 'betting';
      table.bets = [];
      table.pending = new Map();
      table.openerId = openerId;
      table.closesAt = Date.now() + BETTING_MS;
      lastRefresh = Date.now();
      clearTimeout(replayTimer);
      spinTimer = setTimeout(() => {
        spin().catch((error) => console.error(`Rulett: a pörgetés hibával állt le (${error.message})`));
      }, BETTING_MS);
    };

    table.close = () => {
      table.locked = true;
      collector?.stop('replaced');
    };

    try {
      await startRound(interaction.user.id);
      const first = await buildPayload(table, bettingView());
      delete first.attachments;
      await interaction.reply(first);
      message = await interaction.fetchReply();
    } catch (error) {
      clearTimeout(spinTimer);
      release();
      console.error(`Rulett: az asztal nem nyitható meg (${error.message}).`);
      return;
    }

    collector = message.createMessageComponentCollector({
      time: SESSION_MAX_MS,
      filter: (i) => i.customId.startsWith(`rl:${table.id}:`),
    });

    collector.on('collect', async (component) => {
      const [, , action, roundText, extra] = component.customId.split(':');
      const round = Number(roundText);
      const userId = component.user.id;

      if (action === 'b' || action === 'n') {
        const key = action === 'n' ? component.values?.[0] : extra;
        const info = roulette.betInfo(key);
        // Minden döntés szinkron, minden várakozás előtt.
        if (!info || table.phase !== 'betting' || round !== table.round) {
          await component.reply({ content: 'Ennél a körnél a fogadás már lezárult.', flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }
        const placed = table.bets.filter((bet) => bet.userId === userId).length + (table.pending.get(userId) ?? 0);
        if (placed >= MAX_BETS_PER_USER) {
          await component.reply({ content: `Egy pörgetésre legfeljebb ${MAX_BETS_PER_USER} tétet tehetsz.`, flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }
        table.pending.set(userId, (table.pending.get(userId) ?? 0) + 1);
        const roundAtBet = table.round;
        // Azonnali (csak neki látszó) jelzés, a válasz utána jön: lassú adatbázisnál se járjon le a Discord 3 mp-es határideje.
        await component.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
        const answer = (content) => component.editReply({ content }).catch(() => {});
        let charged = false;
        try {
          await removeCredits(guildId, userId, stake);
          charged = true;
        } catch {
          // fedezethiány: lent
        }
        table.pending.set(userId, Math.max(0, (table.pending.get(userId) ?? 1) - 1));
        if (!charged) {
          const balance = await getCreditBalance(guildId, userId).catch(() => null);
          await answer(`Nincs elég egyenleged ehhez a téthez (${formatNumber(stake)} kredit).${balance == null ? '' : ` Egyenleg: **${formatNumber(balance)}** kredit.`}`);
          return;
        }
        if (table.phase !== 'betting' || table.round !== roundAtBet) {
          // A levonás a fogadás lezárása után teljesült: a tét visszajár, és nem vesz részt a pörgetésben.
          const ok = await grantCredits(guildId, userId, stake, 'visszatérítés: késve érkezett tét');
          await answer(ok ? 'A fogadás közben lezárult, a téted visszajárt.' : '⚠️ A tét visszatérítésénél hiba történt, kérlek jelezd egy adminnak!');
          return;
        }
        const name = displayName(component.member, component.user);
        table.bets.push({ userId, name, key: info.key, label: info.label, stake, payout: 0 });
        const mine = table.bets.filter((bet) => bet.userId === userId).length;
        await answer(`✅ Tét: **${info.label}** – ${formatNumber(stake)} kredit (nyerés esetén ${formatNumber(stake * info.payout)}). Tétjeid ebben a körben: ${mine}/${MAX_BETS_PER_USER}.`);
        scheduleRefresh();
        return;
      }

      if (action === 'spin') {
        if (table.phase !== 'betting' || round !== table.round) {
          await component.deferUpdate().catch(() => {});
          return;
        }
        if (userId !== table.openerId) {
          await component.reply({ content: 'A pörgetést csak az indíthatja, aki ezt a kört nyitotta (különben 30 mp után magától indul).', flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }
        await component.deferUpdate().catch(() => {});
        await spin();
        return;
      }

      if (action === 'again') {
        if (table.phase !== 'result' || round !== table.round || table.locked) {
          await component.deferUpdate().catch(() => {});
          return;
        }
        await component.deferUpdate().catch(() => {});
        await startRound(userId);
        await edit(await buildPayload(table, bettingView()));
        return;
      }
      await component.deferUpdate().catch(() => {});
    });

    collector.on('end', async (_collected, reason) => {
      clearTimeout(replayTimer);
      clearTimeout(refreshTimer);
      if (table.phase === 'betting') {
        // A fogadás alatt leállt (pl. törölték az üzenetet): minden tét visszajár.
        clearTimeout(spinTimer);
        table.phase = 'closed';
        table.locked = true;
        console.error(`Rulett: a kör félbeszakadt (${reason}), minden tét visszajár.`);
        const ok = await refundAll(reason);
        release();
        await edit(await buildPayload(table, {
          phase: 'closed', stake, bets: [], totalStake: 0,
          note: ok ? 'Az asztal bezárult, a tétek visszajártak.' : 'Az asztal bezárult. ⚠️ Egy visszatérítésnél hiba történt, jelezd egy adminnak!',
        }));
        return;
      }
      // Pörgetés közben a pörgetés maga fejezi be a kört; utána csak a gombok tűnnek el.
      for (let i = 0; table.phase === 'spinning' && i < 100; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await sleep(100);
      }
      table.locked = true;
      release();
      if (table.phase === 'result') await edit({ components: [] });
    });
  },
};

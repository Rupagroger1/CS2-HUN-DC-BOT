// /reflex – reflex-párbaj két tag között (a tulajdonos kérése, 2026-11-17: új szórakoztató parancsok a blackjack
// mintájára). A kártya: src/services/reflexCard.js.
//
// Menet: a kihívó megadja az ellenfelet és a tétet (a sajátja rögtön levonódik). Az ellenfél elfogadja (az ő tétje is
// levonódik) vagy elutasítja; a kihívó visszavonhatja. Elfogadás után „KÉSZÜLJ…”: a gomb piros („Várj…”), és véletlen
// 2–6 másodperc múlva zöldre vált („LŐJ!”). Aki előbb nyomja meg a zöld gombot, viszi a kasszát (a két tétet). Aki a jel
// előtt nyom, veszít. Ha a jel után 10 másodpercig senki nem lő, döntetlen: mindkét tét visszajár.
//
// A piros és a zöld gombnak külön azonosítója van (rx:{id}:wait és rx:{id}:shoot), így a bot azt nézi, melyik gombot
// nyomta meg a játékos, nem azt, mikor ért be a kattintás: aki még a pirosat nyomta meg, az korán lőtt, akkor is, ha a
// kattintása a váltás után érkezik meg; zöldet csak az nyomhat, aki már látta a jelet.
//
// A párbaj két tag között zajlik, házelőny nincs (mint a blackjack párbajnál): a győztes a teljes kasszát kapja.
// Pénzügyi védelem: egy tag egyszerre egy párbajban lehet; a döntés az első érvényes gombnyomáskor, minden várakozás
// előtt megszületik; az elszámolás egyszer történik; minden lezáráskor (elutasítás, visszavonás, lejárat, hiba) a
// levont tét visszajár; a jóváírás hibánál újrapróbál.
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
const { renderReflexCard, formatMs } = require('../services/reflexCard');
const { formatNumber, loadAvatarImage } = require('../services/leaderboardCard');

const ACCEPT_TIMEOUT_MS = 60_000;
const MIN_DELAY_MS = 2000;
const MAX_DELAY_MS = 6000;
const SHOOT_WINDOW_MS = 10_000;
const AVATAR_TIMEOUT_MS = 2500;
const GRANT_RETRY_DELAY_MS = 400;

const busyUsers = new Set();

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
        console.error(`Reflex: nem sikerült jóváírni ${amount} kreditet (${context}, userId=${userId}): ${error.message}`);
        return { ok: false, balance: null };
      }
      // eslint-disable-next-line no-await-in-loop
      await sleep(GRANT_RETRY_DELAY_MS);
    }
  }
  return { ok: false, balance: null };
}

// A kártyára kerülő név: díszbetűs becenévnél a Discord-felhasználónév (cardText.js).
function displayName(member, user) {
  return cardDisplayName(member, user, 'Ismeretlen');
}

function altOf(view) {
  const phase = {
    challenge: 'Kihívás', ready: 'Készülj', go: 'Lőj', result: 'Eredmény', closed: 'Lezárva',
  }[view.phase];
  const parts = ['Reflex-párbaj', phase, `Kihívó: ${view.challenger.name}`, `Ellenfél: ${view.opponent.name}`, `Tét: ${formatNumber(view.stake)}`];
  if (view.phase === 'result') {
    const winner = view.winnerSide === 'left' ? view.challenger.name : view.opponent.name;
    parts.push(`Győztes: ${winner}`, `Ok: ${view.reason === 'early' ? 'korai lövés' : 'előbb lőtt'}`);
    if (Number.isFinite(view.reactionMs) && view.reason !== 'early') parts.push(`Reakcióidő: ${formatMs(view.reactionMs)}`);
  }
  if (view.phase === 'closed') parts.push(`Ok: ${view.reason}`);
  return parts.join(' | ');
}

function buildButtons(id, phase) {
  const row = new ActionRowBuilder();
  if (phase === 'challenge') {
    row.addComponents(
      new ButtonBuilder().setCustomId(`rx:${id}:accept`).setStyle(ButtonStyle.Success).setLabel('Elfogadom'),
      new ButtonBuilder().setCustomId(`rx:${id}:decline`).setStyle(ButtonStyle.Danger).setLabel('Elutasítom'),
      new ButtonBuilder().setCustomId(`rx:${id}:cancel`).setStyle(ButtonStyle.Secondary).setLabel('Visszavonom'),
    );
    return [row];
  }
  if (phase === 'ready') {
    row.addComponents(new ButtonBuilder().setCustomId(`rx:${id}:wait`).setStyle(ButtonStyle.Danger).setEmoji('✋').setLabel('Várj…'));
    return [row];
  }
  if (phase === 'go') {
    row.addComponents(new ButtonBuilder().setCustomId(`rx:${id}:shoot`).setStyle(ButtonStyle.Success).setEmoji('🔫').setLabel('LŐJ!'));
    return [row];
  }
  return [];
}

async function buildPayload(id, view, frameNo, { mention = null } = {}) {
  const components = buildButtons(id, view.phase);
  try {
    const image = await renderReflexCard(view);
    return {
      content: mention ?? '',
      embeds: [],
      files: [new AttachmentBuilder(image, { name: `reflex-${frameNo}.png`, description: altOf(view) })],
      attachments: [],
      components,
    };
  } catch (error) {
    console.error(`Reflex: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    const embed = new EmbedBuilder()
      .setColor(view.phase === 'go' ? 0x3ddc84 : 0xff5a67)
      .setTitle(`🔫 Reflex-párbaj · ${altOf(view).split(' | ')[1]}`)
      .setDescription(altOf(view).replace(/ \| /g, '\n'));
    return { content: mention ?? '', embeds: [embed], files: [], attachments: [], components };
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('reflex')
    .setDescription('Reflex-párbaj kreditért: aki a LŐJ! jelre előbb nyom, viszi a kasszát.')
    .addUserOption((option) => option
      .setName('ellenfel')
      .setNameLocalization('hu', 'ellenfél')
      .setDescription('Kit hívsz ki?')
      .setRequired(true))
    .addIntegerOption((option) => option
      .setName('kredit')
      .setDescription('A tét fejenként, kreditben.')
      .setRequired(true)
      .setMinValue(1)),

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({ content: 'Ezt a parancsot csak szerveren használhatod.', flags: MessageFlags.Ephemeral });
      return;
    }
    const { guildId } = interaction;
    const challengerUser = interaction.user;
    const opponentUser = interaction.options.getUser('ellenfel', true);
    const stake = interaction.options.getInteger('kredit', true);
    const maxStake = getMaxStake();

    let refusal = null;
    if (opponentUser.id === challengerUser.id) refusal = 'Magadat nem hívhatod ki.';
    else if (opponentUser.bot) refusal = 'Botot nem hívhatsz ki párbajra.';
    else if (!(stake >= 1 && stake <= maxStake)) refusal = `Érvénytelen tét. Minimum 1, maximum ${formatNumber(maxStake)} kredit.`;
    else if (busyUsers.has(challengerUser.id)) refusal = 'Már benne vagy egy reflex-párbajban. Előbb fejezd be.';
    else if (busyUsers.has(opponentUser.id)) refusal = 'Az ellenfeled épp egy másik reflex-párbajban van.';
    if (refusal) {
      await interaction.reply({ content: refusal, flags: MessageFlags.Ephemeral });
      return;
    }

    busyUsers.add(challengerUser.id);
    busyUsers.add(opponentUser.id);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      busyUsers.delete(challengerUser.id);
      busyUsers.delete(opponentUser.id);
    };

    try {
      await removeCredits(guildId, challengerUser.id, stake);
    } catch {
      release();
      const balance = await getCreditBalance(guildId, challengerUser.id).catch(() => null);
      await interaction.reply({
        content: `Nincs elég egyenleged ehhez a téthez.${balance == null ? '' : ` Egyenleg: **${formatNumber(balance)}** kredit.`}`,
        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
      return;
    }

    const opponentMember = interaction.options.getMember('ellenfel') ?? null;
    const challenger = { id: challengerUser.id, name: displayName(interaction.member, challengerUser), image: null };
    const opponent = { id: opponentUser.id, name: displayName(opponentMember, opponentUser), image: null };
    const id = interaction.id;
    let frameNo = 0;
    const baseView = { challenger, opponent, stake };

    // A profilképek a háttérben töltődnek (a kihívás képe monogrammal megy ki, hogy a válasz ne késsen).
    Promise.all([
      loadAvatarImage(challengerUser.displayAvatarURL?.({ extension: 'png', size: 256 }), AVATAR_TIMEOUT_MS),
      loadAvatarImage(opponentUser.displayAvatarURL?.({ extension: 'png', size: 256 }), AVATAR_TIMEOUT_MS),
    ]).then(([left, right]) => {
      challenger.image = left ?? null;
      opponent.image = right ?? null;
    }).catch(() => {});

    let message;
    try {
      const first = await buildPayload(id, { ...baseView, phase: 'challenge' }, (frameNo += 1), { mention: `<@${opponentUser.id}>` });
      delete first.attachments;
      await interaction.reply({ ...first, allowedMentions: { users: [opponentUser.id], roles: [], parse: [] } });
      message = await interaction.fetchReply();
    } catch (error) {
      console.error(`Reflex: a kihívás nem küldhető el (${error.message}), a tét visszajár.`);
      await grantCredits(guildId, challengerUser.id, stake, 'visszatérítés: a kihívás nem ment ki');
      release();
      return;
    }

    // A párbaj állapota; minden döntés szinkron (várakozás nélkül) születik, így két gyors kattintás nem ütközhet.
    const state = {
      phase: 'challenge', // challenge | accepting | ready | go | over
      goSentAt: null, // a zöld jel elküldésének pillanata
      goAt: null, // amikor a Discord elfogadta a zöld jelet (ettől látják a játékosok)
      winnerSide: null,
      reason: null,
      reactionMs: null,
    };
    let goTimer = null;
    let windowTimer = null;

    const edit = async (payload) => {
      await message.edit(payload).catch((error) => {
        console.error(`Reflex: az üzenet nem frissíthető (${message.id}): ${error.message}`);
      });
    };

    // Teljes időkorlát: elfogadás + várakozás + lövési ablak, bőven (egy elakadt párbaj se maradjon nyitva).
    const collector = message.createMessageComponentCollector({
      time: ACCEPT_TIMEOUT_MS + MAX_DELAY_MS + SHOOT_WINDOW_MS + 60_000,
      filter: (i) => i.customId.startsWith(`rx:${id}:`),
    });
    const acceptTimer = setTimeout(() => collector.stop('expired'), ACCEPT_TIMEOUT_MS);

    // Lezárás visszatérítéssel (elutasítás, visszavonás, lejárat, hiba, döntetlen).
    const closeWithRefund = async (reason, { refundOpponent = false } = {}) => {
      state.phase = 'over';
      clearTimeout(acceptTimer);
      clearTimeout(goTimer);
      clearTimeout(windowTimer);
      const grants = [grantCredits(guildId, challengerUser.id, stake, `visszatérítés (${reason})`)];
      if (refundOpponent) grants.push(grantCredits(guildId, opponentUser.id, stake, `visszatérítés (${reason})`));
      const results = await Promise.all(grants);
      release();
      const payload = await buildPayload(id, { ...baseView, phase: 'closed', reason }, (frameNo += 1));
      if (results.some((result) => !result.ok)) payload.content = '⚠️ A tét visszatérítésénél hiba történt, kérlek jelezd egy adminnak!';
      await edit(payload);
      collector.stop('done');
    };

    // A győztes kifizetése (a teljes kassza). Egyszer fut: a hívó már beállította a phase = 'over'-t.
    const finishWithWinner = async (winnerSide, reason, reactionMs = null) => {
      clearTimeout(goTimer);
      clearTimeout(windowTimer);
      state.winnerSide = winnerSide;
      state.reason = reason;
      state.reactionMs = reactionMs;
      const winnerId = winnerSide === 'left' ? challengerUser.id : opponentUser.id;
      const grant = await grantCredits(guildId, winnerId, stake * 2, `győzelem (${reason})`);
      release();
      const payload = await buildPayload(id, {
        ...baseView, phase: 'result', winnerSide, reason, reactionMs,
      }, (frameNo += 1));
      if (!grant.ok) payload.content = '⚠️ A nyeremény jóváírásánál hiba történt, kérlek jelezd egy adminnak!';
      await edit(payload);
      collector.stop('done');
    };

    const startDuel = async () => {
      state.phase = 'ready';
      await edit(await buildPayload(id, { ...baseView, phase: 'ready' }, (frameNo += 1)));
      // A zöld jel képét előre megrajzoljuk, hogy a jel pillanatában ne a rajzolás késleltesse.
      const goPayload = await buildPayload(id, { ...baseView, phase: 'go' }, (frameNo += 1));
      const delay = MIN_DELAY_MS + Math.floor(Math.random() * (MAX_DELAY_MS - MIN_DELAY_MS));
      goTimer = setTimeout(async () => {
        if (state.phase !== 'ready') return;
        state.phase = 'go';
        state.goSentAt = Date.now();
        await edit(goPayload);
        state.goAt = Date.now();
        if (state.phase !== 'go') return;
        // A lövési ablak attól indul, hogy a jel kint van.
        windowTimer = setTimeout(() => {
          if (state.phase !== 'go') return;
          closeWithRefund('timeout', { refundOpponent: true }).catch((error) => console.error(`Reflex: lezárási hiba (${error.message})`));
        }, SHOOT_WINDOW_MS);
      }, delay);
    };

    collector.on('collect', async (btn) => {
      const action = btn.customId.split(':')[2];
      const userId = btn.user.id;
      const isChallenger = userId === challengerUser.id;
      const isOpponent = userId === opponentUser.id;

      if (action === 'wait' || action === 'shoot') {
        // A döntés a gombnyomás beérkezésének pillanatában, minden várakozás előtt.
        const at = Date.now();
        if (!isChallenger && !isOpponent) {
          await btn.reply({ content: 'Ez nem a te párbajod.', flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }
        const side = isChallenger ? 'left' : 'right';
        // A piros gomb: korai lövés (akkor is, ha a kattintás már a zöld jel után ért be).
        if (action === 'wait' && (state.phase === 'ready' || state.phase === 'go')) {
          state.phase = 'over';
          await btn.deferUpdate().catch(() => {});
          await finishWithWinner(side === 'left' ? 'right' : 'left', 'early');
          return;
        }
        if (action === 'shoot' && state.phase === 'go') {
          state.phase = 'over';
          const reactionMs = Math.max(0, at - (state.goAt ?? state.goSentAt));
          await btn.deferUpdate().catch(() => {});
          await finishWithWinner(side, 'shot', reactionMs);
          return;
        }
        await btn.deferUpdate().catch(() => {});
        return;
      }

      if (state.phase !== 'challenge') {
        await btn.deferUpdate().catch(() => {});
        return;
      }
      if (action === 'cancel') {
        if (!isChallenger) {
          await btn.reply({ content: 'Csak a kihívó vonhatja vissza a kihívást.', flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }
        state.phase = 'over';
        await btn.deferUpdate().catch(() => {});
        await closeWithRefund('cancelled');
        return;
      }
      if (!isOpponent) {
        await btn.reply({ content: 'Csak a kihívott dönthet a kihívásról.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      if (action === 'decline') {
        state.phase = 'over';
        await btn.deferUpdate().catch(() => {});
        await closeWithRefund('declined');
        return;
      }
      if (action === 'accept') {
        state.phase = 'accepting';
        clearTimeout(acceptTimer);
        await btn.deferUpdate().catch(() => {});
        try {
          await removeCredits(guildId, opponentUser.id, stake);
        } catch {
          const balance = await getCreditBalance(guildId, opponentUser.id).catch(() => null);
          await btn.followUp({
            content: `Nincs elég egyenleged a párbajhoz.${balance == null ? '' : ` Egyenleg: **${formatNumber(balance)}** kredit.`}`,
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
          await closeWithRefund('failed');
          return;
        }
        await startDuel();
      }
    });

    collector.on('end', async (_collected, reason) => {
      if (state.phase === 'challenge') {
        // Lejárat (vagy törölt üzenet) elfogadás előtt: a kihívó tétje visszajár.
        await closeWithRefund('expired');
      } else if (state.phase === 'ready' || state.phase === 'go') {
        // A párbaj közben leállt (pl. törölték az üzenetet): döntetlen, mindkét tét visszajár.
        console.error(`Reflex: a párbaj félbeszakadt (${reason}), mindkét tét visszajár.`);
        await closeWithRefund('timeout', { refundOpponent: true });
      }
    });
  },
};

// /skinkvíz – „Melyik drágább?” (a tulajdonos kérése, 2026-11-17: új szórakoztató parancsok a blackjack mintájára).
// A kártya: src/services/skinQuizCard.js, az árlista: src/services/skinQuizPool.js, az eredmények:
// src/services/skinQuizScores.js.
//
// Két valódi CS2-skin képpel; ki kell találni, melyik drágább a Steam piacon. Minden helyes válasz növeli a sorozatot, és
// annyi pontot ér, ahányadik a sorozatban (sorozat-szorzó: 1., 2., 3. … helyes válasz = 1, 2, 3 … pont). A sorozat
// előrehaladtával a két ár egyre közelebb kerül egymáshoz. Az első rossz válasz (vagy 20 másodperc tétlenség) véget vet
// a játéknak; a legjobb sorozat a szerver toplistájára kerül.
//
// Ingyenes, kreditet nem mozgat: az árak a válaszidő alatt kikereshetők a Steam piacon, így egy kreditjutalmat
// ki lehetne játszani; a tét a toplista helye.
const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const { getPool, pickPair, formatUsd } = require('../services/skinQuizPool');
const { cardDisplayName } = require('../services/cardText');
const { renderSkinQuizCard, loadSkinImage, describeItem } = require('../services/skinQuizCard');
const { recordGame, getPersonalBest, topScores } = require('../services/skinQuizScores');
const { formatNumber } = require('../services/leaderboardCard');

const ANSWER_MS = 20_000;
const REVEAL_MS = 2200;
const END_IDLE_MS = 60_000;
const SESSION_MAX_MS = 60 * 60_000;
const RECENT_LIMIT = 40;

const activePlayers = new Set();

// A kártyára kerülő név: díszbetűs becenévnél a Discord-felhasználónév (cardText.js).
function displayName(member, user) {
  return cardDisplayName(member, user, 'Ismeretlen');
}

function shortLabel(item) {
  const { skin } = describeItem(item?.name);
  return skin.length > 38 ? `${skin.slice(0, 37)}…` : skin;
}

const PHASE_LABEL = {
  question: 'Kérdés', correct: 'Helyes', wrong: 'Rossz', timeout: 'Lejárt',
};

function altOf(view) {
  const parts = [
    'Skinkvíz',
    PHASE_LABEL[view.phase],
    `Sorozat: ${view.streak}`,
    `Pont: ${view.points}`,
    `Bal: ${view.left.name}`,
    `Jobb: ${view.right.name}`,
  ];
  if (view.phase !== 'question') {
    parts.push(
      `Bal ár: ${formatUsd(view.left.price)}`,
      `Jobb ár: ${formatUsd(view.right.price)}`,
      `Tipp: ${{ left: 'bal', right: 'jobb' }[view.chosen] ?? 'nincs'}`,
    );
  }
  // A skinnevekben „ | ” van, ezért itt „ · ” választja el a mezőket.
  return parts.join(' · ');
}

function buildButtons(id, view) {
  if (view.phase === 'question') {
    return [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`sq:${id}:pick:${view.round}:left`).setStyle(ButtonStyle.Primary).setLabel(`◀ ${shortLabel(view.left)}`),
      new ButtonBuilder().setCustomId(`sq:${id}:pick:${view.round}:right`).setStyle(ButtonStyle.Primary).setLabel(`${shortLabel(view.right)} ▶`),
    )];
  }
  if (view.phase === 'wrong' || view.phase === 'timeout') {
    if (view.locked) return [];
    return [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`sq:${id}:again`).setStyle(ButtonStyle.Success).setEmoji('🔁').setLabel('Új játék'),
      new ButtonBuilder().setCustomId(`sq:${id}:top`).setStyle(ButtonStyle.Secondary).setEmoji('🏆').setLabel('Toplista'),
    )];
  }
  return [];
}

async function buildPayload(id, view, frameNo, { notice = '' } = {}) {
  const components = buildButtons(id, view);
  try {
    const image = await renderSkinQuizCard(view);
    return {
      content: notice,
      embeds: [],
      files: [new AttachmentBuilder(image, { name: `skinkviz-${frameNo}.png`, description: altOf(view) })],
      attachments: [],
      components,
    };
  } catch (error) {
    console.error(`Skinkvíz: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    const revealed = view.phase !== 'question';
    const line = (side) => `${side === 'left' ? '◀' : '▶'} **${view[side].name}**${revealed ? ` – ${formatUsd(view[side].price)}` : ''}`;
    const embed = new EmbedBuilder()
      .setColor(view.phase === 'question' ? 0x7fb4ff : (view.phase === 'correct' ? 0x3ddc84 : 0xff5a67))
      .setTitle(`💸 Skinkvíz · ${PHASE_LABEL[view.phase]}`)
      .setDescription(`${line('left')}\n${line('right')}\n\nSorozat: **${view.streak}** · Pont: **${view.points}**`);
    return { content: notice, embeds: [embed], files: [], attachments: [], components };
  }
}

async function showLeaderboard(btn, guildId) {
  const rows = await topScores(guildId, 10).catch(() => null);
  if (!rows) {
    await btn.reply({ content: 'A toplista most nem olvasható, próbáld újra később.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return;
  }
  const own = await getPersonalBest(guildId, btn.user.id).catch(() => 0);
  const medals = ['🥇', '🥈', '🥉'];
  const lines = rows.map((row, index) => `${medals[index] ?? `**${index + 1}.**`} <@${row.userId}> – **${formatNumber(row.best)}** sorozat (${formatNumber(row.bestPoints ?? 0)} pont)`);
  const embed = new EmbedBuilder()
    .setColor(0xffd166)
    .setTitle('🏆 Skinkvíz-toplista')
    .setDescription(lines.length ? lines.join('\n') : 'Még senki nem került fel. Légy te az első!')
    .setFooter({ text: `A te legjobb sorozatod: ${formatNumber(own)}` });
  await btn.reply({ embeds: [embed], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {});
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('skinkviz')
    .setNameLocalization('hu', 'skinkvíz')
    .setDescription('Melyik skin drágább a Steam piacon? Sorozat, pontok, toplista. Ingyenes.'),

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({ content: 'Ezt a parancsot csak szerveren használhatod.', flags: MessageFlags.Ephemeral });
      return;
    }
    const { guildId } = interaction;
    const userId = interaction.user.id;
    if (activePlayers.has(userId)) {
      await interaction.reply({ content: 'Már fut egy skinkvízed. Előbb fejezd be.', flags: MessageFlags.Ephemeral });
      return;
    }
    activePlayers.add(userId);
    let held = true;
    const release = () => {
      if (!held) return;
      held = false;
      activePlayers.delete(userId);
    };
    const acquire = () => {
      if (held || activePlayers.has(userId)) return false;
      activePlayers.add(userId);
      held = true;
      return true;
    };

    try {
      await interaction.deferReply();
    } catch (error) {
      release();
      console.error(`Skinkvíz: a válasz nem indítható (${error.message}).`);
      return;
    }

    let pool;
    try {
      pool = await getPool();
    } catch (error) {
      console.error(`Skinkvíz: az árlista nem érhető el (${error.message}).`);
    }
    if (!pool || !Array.isArray(pool.items) || pool.items.length < 2) {
      release();
      await interaction.editReply({ content: 'A skinárak most nem érhetők el, próbáld újra később.' }).catch(() => {});
      return;
    }

    const name = displayName(interaction.member, interaction.user);
    const id = interaction.id;
    const state = {
      phase: 'loading', // loading | question | reveal | over
      round: 0,
      streak: 0,
      points: 0,
      gained: 0,
      best: await getPersonalBest(guildId, userId).catch(() => 0),
      pair: null,
      nextPair: null,
      chosen: null,
      images: [null, null],
      recent: [],
    };
    let frameNo = 0;
    let message = null;
    let collector = null;
    let answerTimer = null;
    let revealTimer = null;
    let endTimer = null;
    let collectorEnded = false;

    const remember = (pair) => {
      for (const item of [pair.left, pair.right]) state.recent.push(item.name);
      while (state.recent.length > RECENT_LIMIT) state.recent.shift();
    };
    const choosePair = (streak) => pickPair(pool.items, streak, { recent: new Set(state.recent) });
    const imagesFor = (pair) => Promise.all([loadSkinImage(pair.left), loadSkinImage(pair.right)]).catch(() => [null, null]);
    const viewOf = (phase, extra = {}) => ({
      phase,
      left: state.pair.left,
      right: state.pair.right,
      leftImage: state.images[0],
      rightImage: state.images[1],
      chosen: state.chosen,
      streak: state.streak,
      points: state.points,
      gained: state.gained,
      best: state.best,
      pricesAt: pool.fetchedAt,
      round: state.round,
      ...extra,
    });

    const edit = async (payload) => {
      if (!message) return;
      await message.edit(payload).catch((error) => {
        console.error(`Skinkvíz: az üzenet nem frissíthető (${message.id}): ${error.message}`);
      });
    };

    // Játék vége (rossz válasz vagy lejárt idő): eredmény mentése, a gombok helyén Új játék és Toplista.
    const finish = async (reason) => {
      state.phase = 'over';
      clearTimeout(answerTimer);
      clearTimeout(revealTimer);
      const record = await recordGame(guildId, userId, name, { streak: state.streak, points: state.points }).catch((error) => {
        console.error(`Skinkvíz: az eredmény nem menthető (${error.message}).`);
        return null;
      });
      release();
      const newRecord = Boolean(record && state.streak > 0 && state.streak > record.previousBest);
      state.best = Math.max(state.best, state.streak);
      const notice = newRecord ? `🏆 **Új egyéni rekord: ${formatNumber(state.streak)} helyes válasz egymás után!**` : '';
      await edit(await buildPayload(id, viewOf(reason, { locked: collectorEnded }), (frameNo += 1), { notice }));
      clearTimeout(endTimer);
      if (!collectorEnded) endTimer = setTimeout(() => collector?.stop('idle'), END_IDLE_MS);
    };

    // Új kérdés: az előre kiválasztott (és már letöltött képű) párral, ha van.
    const ask = async () => {
      const pair = state.nextPair ?? choosePair(state.streak);
      state.nextPair = null;
      if (!pair) {
        await finish('timeout');
        return;
      }
      remember(pair);
      state.pair = pair;
      state.chosen = null;
      state.round += 1;
      const round = state.round;
      state.images = await imagesFor(pair);
      if (state.phase === 'over') return;
      const payload = await buildPayload(id, viewOf('question'), (frameNo += 1));
      // A gombok azonosítója a kör számát is tartalmazza, így egy előző kérdésre késve beérkező kattintás nem számít.
      state.phase = 'question';
      if (!message) {
        await interaction.editReply(payload);
        message = await interaction.fetchReply();
      } else {
        await edit(payload);
      }
      if (state.round !== round || state.phase !== 'question') return;
      answerTimer = setTimeout(() => {
        if (state.round === round && state.phase === 'question') {
          finish('timeout').catch((error) => console.error(`Skinkvíz: lezárási hiba (${error.message})`));
        }
      }, ANSWER_MS);
      // A következő pár már most kiválasztva, a képei a gondolkodási idő alatt töltődnek.
      const next = choosePair(state.streak + 1);
      if (next) {
        state.nextPair = next;
        imagesFor(next).catch(() => {});
      }
    };

    try {
      await ask();
    } catch (error) {
      release();
      console.error(`Skinkvíz: az első kérdés nem küldhető el (${error.message}).`);
      await interaction.editReply({ content: 'A skinkvíz most nem indítható, próbáld újra később.' }).catch(() => {});
      return;
    }
    if (!message) {
      release();
      return;
    }

    collector = message.createMessageComponentCollector({
      time: SESSION_MAX_MS,
      filter: (i) => i.customId.startsWith(`sq:${id}:`),
    });

    let restarting = false;
    collector.on('collect', async (btn) => {
      const [, , action, roundText, side] = btn.customId.split(':');
      if (action === 'top') {
        await showLeaderboard(btn, guildId);
        return;
      }
      if (btn.user.id !== userId) {
        await btn.reply({ content: 'Ez nem a te kvízed. Indíts sajátot: `/skinkvíz`.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      if (action === 'pick') {
        // A döntés a gombnyomáskor, minden várakozás előtt: egy kérdésre egy válasz számít.
        if (state.phase !== 'question' || Number(roundText) !== state.round || (side !== 'left' && side !== 'right')) {
          await btn.deferUpdate().catch(() => {});
          return;
        }
        state.phase = 'reveal';
        clearTimeout(answerTimer);
        state.chosen = side;
        const correctSide = state.pair.left.price > state.pair.right.price ? 'left' : 'right';
        const correct = side === correctSide;
        if (correct) {
          state.streak += 1;
          state.gained = state.streak;
          state.points += state.gained;
        }
        await btn.deferUpdate().catch(() => {});
        if (!correct) {
          await finish('wrong');
          return;
        }
        await edit(await buildPayload(id, viewOf('correct'), (frameNo += 1)));
        if (collectorEnded) {
          await finish('timeout');
          return;
        }
        revealTimer = setTimeout(() => {
          ask().catch(async (error) => {
            console.error(`Skinkvíz: a következő kérdés hibával állt le (${error.message})`);
            if (state.phase !== 'over') await finish('timeout');
          });
        }, REVEAL_MS);
        return;
      }
      if (action !== 'again' || restarting) {
        await btn.deferUpdate().catch(() => {});
        return;
      }
      restarting = true;
      try {
        await btn.deferUpdate().catch(() => {});
        if (state.phase !== 'over' || collectorEnded) return;
        if (!acquire()) {
          await btn.followUp({ content: 'Már fut egy másik skinkvízed. Előbb fejezd be.', flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }
        clearTimeout(endTimer);
        state.phase = 'loading';
        state.streak = 0;
        state.points = 0;
        state.gained = 0;
        state.nextPair = null;
        await ask().catch(async (error) => {
          console.error(`Skinkvíz: az új játék nem indult el (${error.message})`);
          if (state.phase !== 'over') await finish('timeout');
        });
      } finally {
        restarting = false;
      }
    });

    collector.on('end', async () => {
      collectorEnded = true;
      clearTimeout(endTimer);
      if (state.phase === 'question' || state.phase === 'reveal' || state.phase === 'loading') {
        // A munkamenet ideje lejárt játék közben: lezárás, az eddigi sorozat számít.
        clearTimeout(revealTimer);
        await finish('timeout');
        return;
      }
      if (state.phase === 'over') {
        await edit({ components: [] });
      }
    });
  },
};

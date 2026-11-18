// /aknamező – 5×5-ös mező rejtett C4-ekkel (a tulajdonos kérése, 2026-11-17: új szórakoztató parancsok a blackjack
// mintájára). A szabályok és a szorzó: src/services/minesGame.js; a kártya: src/services/minesCard.js.
//
// Menet: a parancs levonja a tétet, és megjelenik a mező (25 gomb) és alatta a Kiszállás és a Véletlen mező gomb. Minden
// biztonságos mezővel nő a szorzó; a Kiszállás kifizeti a pillanatnyi nyereményt, C4-re lépve a tét elvész. A kör végén
// az „Újra” gomb ugyanazzal a téttel és bombaszámmal új kört indít (újra levonja a tétet).
//
// Pénzügyi védelem (mint a nyerőgépnél és a blackjacknél):
//   * egy tagnak egyszerre egy aknamezője futhat;
//   * a gombokat egy zár sorba állítja (dupla kattintás nem fizethet ki kétszer, és nem léphet két mezőre egyszerre);
//   * a kör elszámolása egyszer történik: az állapot még a jóváírás előtt lezárul;
//   * a jóváírás hibánál egyszer újrapróbál, és ha akkor sem sikerül, a konzolra és a játékosnak is kiírja;
//   * ha a játékos 60 másodpercig nem lép: lépés után a bot kiszáll helyette (megkapja a nyereményt), lépés nélkül
//     visszajár a tét.
// Az üzenet Components V2 (a 25 mezőhöz és a két gombhoz 6 gombsor kell, a régi formátum csak 5-öt enged).
const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  TextDisplayBuilder,
  MessageFlags,
} = require('discord.js');
const { addCredits, removeCredits, getCreditBalance } = require('../services/economy');
const { cardDisplayName } = require('../services/cardText');
const mines = require('../services/minesGame');
const { renderMinesCard, formatMultiplier } = require('../services/minesCard');
const { formatNumber } = require('../services/leaderboardCard');

const IDLE_MS = 60_000;
const SESSION_MAX_MS = 20 * 60_000;
const GRANT_RETRY_DELAY_MS = 400;

const activeGames = new Set();

function getMaxStake() {
  const parsed = Number.parseInt(process.env.CASINO_MAX_STAKE ?? '25000', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : Infinity;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Jóváírás egyszeri újrapróbálással: { ok, balance }.
async function grantCredits(guildId, userId, amount, context) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const balance = await addCredits(guildId, userId, amount);
      return { ok: true, balance };
    } catch (error) {
      if (attempt === 2) {
        console.error(`Aknamező: nem sikerült jóváírni ${amount} kreditet (${context}, userId=${userId}): ${error.message}`);
        return { ok: false, balance: null };
      }
      // eslint-disable-next-line no-await-in-loop
      await sleep(GRANT_RETRY_DELAY_MS);
    }
  }
  return { ok: false, balance: null };
}

// A kártya adatai a kör állapotából.
function viewOf(round, { name, balance = null, reason = null } = {}) {
  const picks = round.revealed.size;
  const multiplier = mines.currentMultiplier(round);
  return {
    status: round.refunded ? 'refunded' : round.status,
    reason,
    stake: round.stake,
    bombs: round.bombs,
    picks,
    multiplier,
    next: round.status === 'playing' ? mines.nextMultiplier(round) : null,
    payout: round.status === 'busted' ? 0 : (picks ? mines.payoutFor(round.stake, multiplier) : 0),
    balance,
    name,
  };
}

// A kép alt-szövege: a teljes állapot egy sorban (képernyőolvasó, próbák).
function altOf(view) {
  const status = { playing: 'Játékban', cashed: 'Kiszálltál', busted: 'Bumm', refunded: 'Lejárt, a tét visszajárt' }[view.status];
  const parts = ['Aknamező', status, `Tét: ${formatNumber(view.stake)}`, `C4: ${view.bombs}`, `Felfedve: ${view.picks}`,
    `Szorzó: ${formatMultiplier(view.multiplier)}`];
  if (view.status === 'playing') parts.push(`Kiszállás: ${formatNumber(view.payout)}`);
  if (view.status === 'cashed') parts.push(`Nyeremény: ${formatNumber(view.payout)}`);
  if (view.status !== 'playing') parts.push(`Új egyenleg: ${view.balance == null ? '–' : formatNumber(view.balance)}`);
  return parts.join(' | ');
}

function tileButton(sessionId, round, cell) {
  const button = new ButtonBuilder().setCustomId(`mn:${sessionId}:c:${cell}`);
  const finished = round.status !== 'playing';
  if (round.revealed.has(cell)) {
    return button.setStyle(ButtonStyle.Success).setEmoji('💎').setDisabled(true);
  }
  if (finished) {
    if (cell === round.hitCell) return button.setStyle(ButtonStyle.Danger).setEmoji('💥').setDisabled(true);
    if (round.bombCells.has(cell)) return button.setStyle(ButtonStyle.Danger).setEmoji('💣').setDisabled(true);
    return button.setStyle(ButtonStyle.Secondary).setEmoji('💎').setDisabled(true);
  }
  return button.setStyle(ButtonStyle.Secondary).setEmoji('❔');
}

function buildRows(sessionId, round, { locked = false, canReplay = true } = {}) {
  const rows = [];
  for (let row = 0; row < mines.GRID_SIZE / mines.COLUMNS; row += 1) {
    const actionRow = new ActionRowBuilder();
    for (let column = 0; column < mines.COLUMNS; column += 1) {
      const button = tileButton(sessionId, round, row * mines.COLUMNS + column);
      if (locked) button.setDisabled(true);
      actionRow.addComponents(button);
    }
    rows.push(actionRow);
  }
  const controls = new ActionRowBuilder();
  if (round.status === 'playing') {
    const picks = round.revealed.size;
    const payout = picks ? mines.payoutFor(round.stake, mines.currentMultiplier(round)) : 0;
    controls.addComponents(
      new ButtonBuilder()
        .setCustomId(`mn:${sessionId}:cash`)
        .setStyle(ButtonStyle.Success)
        .setLabel(picks ? `Kiszállás · ${formatNumber(payout)} kredit` : 'Kiszállás')
        .setDisabled(locked || !picks),
      new ButtonBuilder()
        .setCustomId(`mn:${sessionId}:random`)
        .setStyle(ButtonStyle.Primary)
        .setEmoji('🎲')
        .setLabel('Véletlen mező')
        .setDisabled(locked),
    );
  } else {
    controls.addComponents(
      new ButtonBuilder()
        .setCustomId(`mn:${sessionId}:again`)
        .setStyle(ButtonStyle.Primary)
        .setEmoji('🔁')
        .setLabel(`Újra (${formatNumber(round.stake)} kredit, ${round.bombs} C4)`)
        .setDisabled(locked || !canReplay),
    );
  }
  rows.push(controls);
  return rows;
}

// A teljes üzenet: kártya (vagy szöveges tartalék) + mező + vezérlők. frameNo: a kép fájlneve változzon (Discord-gyorsítótár).
async function buildPayload(sessionId, round, view, frameNo, options = {}) {
  const components = [];
  const files = [];
  try {
    const image = await renderMinesCard(view);
    const fileName = `aknamezo-${frameNo}.png`;
    files.push(new AttachmentBuilder(image, { name: fileName, description: altOf(view) }));
    components.push(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${fileName}`).setDescription(altOf(view).slice(0, 1024)),
    ));
  } catch (error) {
    console.error(`Aknamező: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    components.push(new TextDisplayBuilder().setContent(`### 💣 ${altOf(view).replace(/ \| /g, ' · ')}`));
  }
  if (options.notice) components.push(new TextDisplayBuilder().setContent(options.notice));
  components.push(...buildRows(sessionId, round, options));
  return { components, files, attachments: [], flags: MessageFlags.IsComponentsV2 };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('aknamezo')
    .setNameLocalization('hu', 'aknamező')
    .setDescription('Aknamező kreditért: kerüld el a C4-eket, és szállj ki időben a nyereménnyel.')
    .addIntegerOption((option) => option
      .setName('kredit')
      .setDescription('A tét összege kreditben.')
      .setRequired(true)
      .setMinValue(1))
    .addIntegerOption((option) => option
      .setName('bombak')
      .setNameLocalization('hu', 'bombák')
      .setDescription(`Hány C4 legyen a 25 mező alatt (${mines.MIN_BOMBS}–${mines.MAX_BOMBS}, alapból ${mines.DEFAULT_BOMBS}). Több bomba = nagyobb szorzó.`)
      .setRequired(false)
      .setMinValue(mines.MIN_BOMBS)
      .setMaxValue(mines.MAX_BOMBS)),

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({ content: 'Ezt a parancsot csak szerveren használhatod.', flags: MessageFlags.Ephemeral });
      return;
    }
    const { guildId } = interaction;
    const userId = interaction.user.id;
    const stake = interaction.options.getInteger('kredit', true);
    const bombs = mines.clampBombs(interaction.options.getInteger('bombak') ?? mines.DEFAULT_BOMBS);
    const maxStake = getMaxStake();
    if (!(stake >= 1 && stake <= maxStake)) {
      await interaction.reply({
        content: `Érvénytelen tét. Minimum 1, maximum ${formatNumber(maxStake)} kredit.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const gameKey = `${guildId}:${userId}`;
    if (activeGames.has(gameKey)) {
      await interaction.reply({
        content: 'Már fut egy aknameződ. Előbb fejezd be (vagy szállj ki), utána indíthatsz újat.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    // A zár csak a futó körre szól: a kör végén feloldódik (így a tag új aknamezőt is indíthat), az „Újra” újra felveszi.
    let holding = true;
    activeGames.add(gameKey);
    const release = () => {
      if (holding) {
        holding = false;
        activeGames.delete(gameKey);
      }
    };
    const acquire = () => {
      if (holding) return true;
      if (activeGames.has(gameKey)) return false;
      holding = true;
      activeGames.add(gameKey);
      return true;
    };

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
    const startedAt = Date.now();
    let frameNo = 0;
    let round = mines.createRound({ stake, bombs });

    try {
      await interaction.reply(await buildPayload(sessionId, round, viewOf(round, { name }), (frameNo += 1)));
    } catch (error) {
      // Ha a játék meg sem jelent, a tét visszajár.
      console.error(`Aknamező: az indító üzenet nem küldhető el (${error.message}), a tét visszajár.`);
      await grantCredits(guildId, userId, stake, 'visszatérítés: nem indult el');
      release();
      return;
    }
    const message = await interaction.fetchReply();

    const collector = message.createMessageComponentCollector({
      idle: IDLE_MS,
      time: SESSION_MAX_MS,
      filter: (i) => i.customId.startsWith(`mn:${sessionId}:`),
    });

    let busy = false;

    // A kör lezárása kifizetéssel (kiszállás, automatikus kiszállás, lejárat). Egyszer fut: az állapot rögtön lezárul.
    const cashOut = async (reason) => {
      if (round.status !== 'playing') return { balance: null, notice: null };
      const picks = round.revealed.size;
      if (!picks) {
        // Lépés nélkül nincs kockázat: a tét visszajár.
        round.status = 'cashed';
        round.refunded = true;
        release();
        const refund = await grantCredits(guildId, userId, round.stake, 'visszatérítés: lépés nélkül lejárt');
        return {
          balance: refund.balance,
          notice: refund.ok
            ? '-# ⏱️ Lejárt az idő, mielőtt léptél volna: a tét visszajárt.'
            : '⚠️ A tét visszatérítésénél hiba történt, kérlek jelezd egy adminnak!',
          refunded: true,
        };
      }
      round.status = 'cashed';
      release();
      const payout = mines.payoutFor(round.stake, mines.currentMultiplier(round));
      const grant = await grantCredits(guildId, userId, payout, `kiszállás (${reason})`);
      return {
        balance: grant.balance,
        notice: grant.ok ? null : '⚠️ A nyeremény jóváírásánál hiba történt, kérlek jelezd egy adminnak!',
      };
    };

    const show = async (options = {}) => {
      const view = viewOf(round, { name, balance: options.balance ?? null, reason: options.reason ?? null });
      const payload = await buildPayload(sessionId, round, view, (frameNo += 1), options);
      await message.edit(payload).catch((error) => {
        console.error(`Aknamező: az üzenet nem frissíthető (${message.id}): ${error.message}`);
      });
    };

    collector.on('collect', async (btn) => {
      if (btn.user.id !== userId) {
        await btn.reply({ content: 'Ez nem a te aknameződ. Indíts sajátot: `/aknamező`.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      if (busy) {
        await btn.reply({ content: 'Egy lépés már folyamatban van, várj egy pillanatot.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      busy = true;
      try {
        await btn.deferUpdate();
        const parts = btn.customId.split(':');
        const action = parts[2];

        if (action === 'again') {
          if (round.status === 'playing') return;
          if (Date.now() - startedAt > SESSION_MAX_MS - IDLE_MS) {
            await show({ canReplay: false, notice: '-# A munkamenet lejárt, indíts újat a `/aknamező` paranccsal.' });
            collector.stop('max');
            return;
          }
          if (!acquire()) {
            await btn.followUp({
              content: 'Már fut egy másik aknameződ. Előbb fejezd be azt.',
              flags: MessageFlags.Ephemeral,
            }).catch(() => {});
            return;
          }
          try {
            await removeCredits(guildId, userId, round.stake);
          } catch {
            release();
            const balance = await getCreditBalance(guildId, userId).catch(() => null);
            await btn.followUp({
              content: `Nincs elég egyenleged az újabb körhöz.${balance == null ? '' : ` Egyenleg: **${formatNumber(balance)}** kredit.`}`,
              flags: MessageFlags.Ephemeral,
            }).catch(() => {});
            return;
          }
          round = mines.createRound({ stake: round.stake, bombs: round.bombs });
          await show();
          return;
        }

        if (round.status !== 'playing') return;

        if (action === 'cash') {
          if (!round.revealed.size) return;
          const result = await cashOut('kiszállás');
          await show({ balance: result.balance, reason: 'cashout', notice: result.notice });
          return;
        }

        let cell = Number.parseInt(parts[3], 10);
        if (action === 'random') {
          const hidden = [];
          for (let i = 0; i < mines.GRID_SIZE; i += 1) if (!round.revealed.has(i)) hidden.push(i);
          cell = hidden[Math.floor(Math.random() * hidden.length)];
        } else if (action !== 'c') {
          return;
        }

        const step = mines.reveal(round, cell);
        if (step.result === 'bomb') {
          release();
          const balance = await getCreditBalance(guildId, userId).catch(() => null);
          await show({ balance });
          return;
        }
        if (step.result === 'safe' && step.autoCashOut) {
          const result = await cashOut('automatikus');
          const capped = round.revealed.size < mines.safeCellsTotal(round);
          await show({
            balance: result.balance,
            reason: 'cashout',
            notice: result.notice ?? (capped
              ? `-# 🏁 Elérted a legnagyobb szorzót (${formatMultiplier(mines.readMaxMultiplier())}), a bot kiszállt a nyereménnyel.`
              : '-# 🏁 Minden biztonságos mezőt megtaláltál!'),
          });
          return;
        }
        await show();
      } catch (error) {
        console.error(`Aknamező: a gombkezelés hibázott (${error.message})`);
      } finally {
        busy = false;
      }
    });

    collector.on('end', async () => {
      // Várjuk meg a folyamatban lévő lépést, hogy a lejárat ne fusson vele egyszerre.
      for (let i = 0; busy && i < 50; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await sleep(100);
      }
      try {
        if (round.status === 'playing') {
          const result = await cashOut('lejárat');
          await show({ balance: result.balance, reason: 'timeout', notice: result.notice, locked: true });
        } else {
          await show({ locked: true, balance: await getCreditBalance(guildId, userId).catch(() => null) });
        }
      } finally {
        release();
      }
    });
  },
};

const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  MessageFlags,
} = require('discord.js');
const {
  addCredits,
  removeCredits,
  getCreditBalance,
} = require('../services/economy');
const {
  SYMBOLS,
  PAYLINES,
  rollGrid,
  spin,
  getTheoreticalRtp,
} = require('../services/slotGame');
const { renderSlotCard } = require('../services/slotCard');
const { formatNumber } = require('../services/leaderboardCard');

// Egy pörgetés ritmusa: a hengerek egymás után állnak meg, STEP_MS különbséggel (összesen ~2,7 mp).
const STEP_MS = 900;
// Ha egyszerre sok gép pörög, a közbenső képkockákat kihagyjuk (Discord-szerkesztési limit védelme).
const MAX_CONCURRENT_ANIMATIONS = 8;
const SESSION_IDLE_MS = 120_000;
const SESSION_MAX_MS = 30 * 60_000;
const FINAL_VERIFY_DELAY_MS = 4_000;
const GRANT_RETRY_DELAY_MS = 400;
const REEL_COUNT = 3;

const TIER_COLORS = {
  partial: 0xf5c451,
  even: 0xf5c451,
  win: 0xffd166,
  big: 0xffbf2e,
  jackpot: 0xffd94a,
};

// Egy felhasználónak egyszerre egy pörgetése futhat (több megnyitott gépen is).
const activeSpins = new Set();
let runningAnimations = 0;

function getMaxStake() {
  const parsed = Number.parseInt(process.env.CASINO_MAX_STAKE ?? '25000', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : Infinity;
}

function getSpinKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatMultiple(multiple) {
  return new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 1 }).format(multiple);
}

// Jóváírás egyszeri újrapróbálással: a nyeremény elvesztése a legrosszabb hiba, hiszen a tét már levonódott.
// Visszaad: { ok, balance } – hibánál ok = false, és a hiba a konzolra kerül.
async function grantCredits(guildId, userId, amount, context) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const balance = await addCredits(guildId, userId, amount);
      return { ok: true, balance };
    } catch (error) {
      if (attempt === 2) {
        console.error(`Nyerőgép: nem sikerült jóváírni ${amount} kreditet (${context}, userId=${userId}): ${error.message}`);
        return { ok: false, balance: null };
      }
      // eslint-disable-next-line no-await-in-loop
      await sleep(GRANT_RETRY_DELAY_MS);
    }
  }
  return { ok: false, balance: null };
}

// --- Üzenetek -------------------------------------------------------------------------------------

function computeBetSteps(session) {
  const maxStake = getMaxStake();
  const half = Math.max(1, Math.floor(session.stake / 2));
  const doubled = Math.min(maxStake, session.stake * 2);
  return {
    half,
    doubled,
    canHalf: half < session.stake,
    canDouble: doubled > session.stake && doubled <= session.balance,
  };
}

function buildButtons(session, { spinning = false } = {}) {
  const steps = computeBetSteps(session);
  const id = session.id;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`slot:${id}:spin`)
      .setLabel(`Pörgetés · ${formatNumber(session.stake)}`)
      .setEmoji('🎰')
      .setStyle(ButtonStyle.Success)
      .setDisabled(spinning || session.balance < session.stake),
    new ButtonBuilder()
      .setCustomId(`slot:${id}:half`)
      .setLabel('½ tét')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(spinning || !steps.canHalf),
    new ButtonBuilder()
      .setCustomId(`slot:${id}:double`)
      .setLabel('2× tét')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(spinning || !steps.canDouble),
    new ButtonBuilder()
      .setCustomId(`slot:${id}:info`)
      .setLabel('Kifizetések')
      .setEmoji('📋')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`slot:${id}:done`)
      .setLabel('Kész')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(spinning),
  );
}

function buildAltText(frame) {
  const grid = frame.grid.map((row) => row.map((symbol) => symbol.emoji).join(' ')).join(' / ');
  if (frame.stopped < REEL_COUNT || !frame.result) {
    return 'Nyerőgép: a hengerek pörögnek.';
  }
  const outcome = frame.result.payout > 0
    ? `Nyeremény: ${formatNumber(frame.result.payout)} kredit.`
    : 'Nincs nyeremény.';
  return `Nyerőgép: ${grid}. ${outcome}`;
}

function buildWinEmbed(result, payoutFailed) {
  const rows = result.lines.map(({ line, match, symbol, multiple }) => {
    const icons = Array.from({ length: REEL_COUNT }, (_, index) => (index < match ? symbol.emoji : '▫️')).join(' ');
    return `${icons}  **${line.name}** · ×${formatMultiple(multiple)}`;
  });
  const embed = new EmbedBuilder()
    .setTitle('Nyerő vonalak')
    .setColor(TIER_COLORS[result.tier] ?? TIER_COLORS.win)
    .setDescription(rows.join('\n'));
  if (payoutFailed) {
    embed.addFields({
      name: '⚠️ Hiba',
      value: 'A kifizetésnél hiba történt, kérlek jelezd egy adminnak!',
      inline: false,
    });
  }
  return embed;
}

// Tartalék, ha a kártya nem rajzolható: a szöveges rács (emojikkal), hogy a játék így is működjön.
function buildFallbackEmbed(frame) {
  const finished = frame.stopped >= REEL_COUNT && frame.result;
  const grid = frame.grid.map((row) => row.map((symbol) => symbol.emoji).join('   ')).join('\n\n');
  const embed = new EmbedBuilder()
    .setTitle(finished ? (frame.result.payout > 0 ? 'Nyertél!' : 'Nincs nyeremény') : 'Nyerőgép')
    .setColor(finished && frame.result.payout > 0 ? 0x00c853 : 0x5b7bd5)
    .setDescription(finished ? grid : 'A hengerek pörögnek…')
    .addFields(
      { name: 'Tét', value: `${formatNumber(frame.stake)} kredit`, inline: true },
      { name: 'Egyenleg', value: `${formatNumber(frame.balance)} kredit`, inline: true },
    );
  if (finished && frame.result.payout > 0) {
    embed.addFields({ name: 'Nyeremény', value: `**${formatNumber(frame.result.payout)}** kredit`, inline: true });
  }
  return embed;
}

function buildPaytableEmbed() {
  const maxStake = getMaxStake();
  const groups = new Map();
  for (const symbol of SYMBOLS) {
    const group = groups.get(symbol.tripleMult) ?? [];
    group.push(symbol);
    groups.set(symbol.tripleMult, group);
  }
  const rows = [...groups.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([tripleMult, symbols]) => {
      const triple = tripleMult / 5;
      const pair = tripleMult / 10;
      const icons = symbols.map((symbol) => symbol.emoji).join('');
      return `${icons}  három egyforma **${formatMultiple(triple)}×** · bal oldali pár **${formatMultiple(pair)}×**`;
    });
  const rtp = new Intl.NumberFormat('hu-HU', { style: 'percent', maximumFractionDigits: 1 }).format(getTheoreticalRtp());

  return new EmbedBuilder()
    .setTitle('Nyerőgép · kifizetések')
    .setColor(0x5b7bd5)
    .setDescription([
      `**${PAYLINES.length} nyerővonal** van: a 3 sor és a 2 átló. A tét egyenlően oszlik meg köztük, a vonalak nyereménye összeadódik.`,
      'Egy vonal nyer, ha 3 egyforma van rajta, vagy ha a **bal oldali két mező** egyforma (ez a fele).',
    ].join('\n'))
    .addFields(
      {
        name: 'Szorzók (vonalanként, a teljes tét többszöröse)',
        value: rows.join('\n'),
        inline: false,
      },
      {
        name: 'Tudnivalók',
        value: [
          `Tét: 1 – ${Number.isFinite(maxStake) ? formatNumber(maxStake) : '∞'} kredit.`,
          `Elméleti visszafizetés: ~${rtp}.`,
          'A nyeremény egész kreditre, lefelé kerekítve érkezik.',
        ].join('\n'),
        inline: false,
      },
    );
}

// --- Játékmenet -----------------------------------------------------------------------------------

// Egy képkocka csomagja: kártya + (eredménynél) a nyerő vonalak embedje + gombok.
async function buildFramePayload(session, frame, { spinning, withEmbed = false, payoutFailed = false }) {
  const components = [buildButtons(session, { spinning })];
  try {
    const image = await renderSlotCard({ ...frame, session: { spins: session.spins, net: session.net } });
    const name = `nyerogep-${session.spinNo}-${frame.stopped}.png`;
    const attachment = new AttachmentBuilder(image, { name, description: buildAltText(frame).slice(0, 1000) });
    const embeds = withEmbed && frame.result?.payout > 0 ? [buildWinEmbed(frame.result, payoutFailed)] : [];
    return { payload: { files: [attachment], embeds, components, allowedMentions: { parse: [] } }, name };
  } catch (error) {
    console.error(`Nyerőgép: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    const embeds = [buildFallbackEmbed(frame)];
    if (withEmbed && frame.result?.payout > 0) embeds.push(buildWinEmbed(frame.result, payoutFailed));
    return { payload: { files: [], embeds, components, allowedMentions: { parse: [] } }, name: null };
  }
}

// Szerkesztéshez (üzenet-csere): a régi képet le kell cserélni, ezért `attachments: []`. A discord.js ezt a
// tömböt módosítja (beleírja az új fájlokat), így minden szerkesztés friss tömböt kap – újrapróbálásnál vagy
// az ellenőrző újrakiírásnál ugyanaz a csomag nem duplázhatja meg a mellékletet.
function toEditPayload(built) {
  return { ...built.payload, attachments: [] };
}

async function postFinal(session, message, built, spinNo) {
  try {
    await message.edit(toEditPayload(built));
  } catch (error) {
    console.warn(`Nyerőgép: a végeredmény kiírása nem sikerült (${message.id}), újrapróbálom: ${error.message}`);
    try {
      await message.edit(toEditPayload(built));
    } catch (retryError) {
      console.error(`Nyerőgép: a végeredményt nem sikerült kiírni (${message.id}): ${retryError.message}`);
      return;
    }
  }

  // Ha pár másodperc múlva nem a végeredmény látszik (és közben nem indult új pörgetés), újra kiírjuk.
  if (!built.name) return;
  const timer = setTimeout(async () => {
    if (session.spinNo !== spinNo || session.busy || session.ended) return;
    const current = await message.channel?.messages.fetch({ message: message.id, force: true }).catch(() => null);
    if (!current || current.attachments.first()?.name === built.name) return;
    console.warn(`Nyerőgép: a végeredmény helyett másik kép látszik (${message.id}), újra kiírom.`);
    await message.edit(toEditPayload(built)).catch((error) => {
      console.error(`Nyerőgép: a végeredmény újbóli kiírása nem sikerült (${message.id}): ${error.message}`);
    });
  }, FINAL_VERIFY_DELAY_MS);
  timer.unref?.();
}

// A már levont tétű pörgetés lefolyása: eredmény sorsolása, azonnali jóváírás, a hengerek egymás utáni
// megállása, végül az eredmény. A `message` az első (pörgő) képkockát már mutatja.
async function playSpin(session, message) {
  const { stake } = session;
  const spinNo = session.spinNo;
  const result = spin(stake);
  // A jóváírás a pörgő animáció alatt, azonnal megtörténik: így egy közbeni leállás sem veszíthet nyereményt.
  const settlePromise = result.payout > 0
    ? grantCredits(session.guildId, session.userId, result.payout, 'nyeremeny')
    : Promise.resolve({ ok: true, balance: null });

  const baseFrame = { grid: result.grid, stake, balance: session.balance, seed: spinNo };

  if (runningAnimations < MAX_CONCURRENT_ANIMATIONS) {
    runningAnimations += 1;
    try {
      for (let stopped = 1; stopped < REEL_COUNT; stopped += 1) {
        // A következő képkocka a várakozás alatt készül el.
        // eslint-disable-next-line no-await-in-loop
        const [built] = await Promise.all([
          buildFramePayload(session, { ...baseFrame, stopped, result: null }, { spinning: true }),
          sleep(STEP_MS),
        ]);
        message.edit(toEditPayload(built)).catch(() => {});
      }
      await sleep(STEP_MS);
    } finally {
      runningAnimations = Math.max(0, runningAnimations - 1);
    }
  } else {
    await sleep(STEP_MS);
  }

  const settled = await settlePromise;
  if (settled.ok && settled.balance !== null) {
    session.balance = settled.balance;
  }
  const paid = settled.ok ? result.payout : 0;
  session.spins += 1;
  session.net += paid - stake;

  const built = await buildFramePayload(
    session,
    { ...baseFrame, balance: session.balance, stopped: REEL_COUNT, result },
    { spinning: false, withEmbed: true, payoutFailed: !settled.ok },
  );
  await postFinal(session, message, built, spinNo);
}

// Tét levonása + pörgetés indítása egy gombnyomásból. A visszaadott érték: a futó pörgetés ígérete.
async function startButtonSpin(session, btn) {
  const spinKey = getSpinKey(session.guildId, session.userId);
  // Szinkron foglalás minden await előtt: egy gyors dupla kattintás ne vonhassa le kétszer a tétet.
  activeSpins.add(spinKey);
  session.busy = true;

  try {
    await btn.deferUpdate().catch(() => {});

    try {
      session.balance = await removeCredits(session.guildId, session.userId, session.stake);
    } catch (error) {
      const balance = await getCreditBalance(session.guildId, session.userId).catch(() => null);
      if (balance !== null) session.balance = balance;
      const content = balance !== null && balance < session.stake
        ? `Nincs elég egyenleged ehhez a téthez. Egyenleg: **${formatNumber(balance)}** kredit.`
        : 'Nem sikerült levonni a tétet. Próbáld meg újra kicsit később.';
      await btn.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      // A gombok frissítése: ha nincs fedezet, a Pörgetés gomb letiltva marad.
      await session.message.edit({ components: [buildButtons(session)] }).catch(() => {});
      return;
    }

    session.spinNo += 1;
    const first = await buildFramePayload(
      session,
      {
        grid: session.lastGrid, stake: session.stake, balance: session.balance, stopped: 0, result: null, seed: session.spinNo,
      },
      { spinning: true },
    );
    await session.message.edit(toEditPayload(first)).catch((error) => {
      console.warn(`Nyerőgép: a pörgő kép kiírása nem sikerült (${session.message.id}): ${error.message}`);
    });
    await playSpin(session, session.message);
  } finally {
    session.busy = false;
    activeSpins.delete(spinKey);
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('slot')
    .setNameLocalization('hu', 'nyerőgép')
    .setDescription('Klasszikus 3×3-as nyerőgép 5 nyerővonallal, kreditért.')
    .addIntegerOption((option) => option
      .setName('kredit')
      .setDescription('A tét összege kreditben.')
      .setRequired(true)
      .setMinValue(1)),

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const stake = interaction.options.getInteger('kredit', true);
    const maxStake = getMaxStake();
    if (stake <= 0 || stake > maxStake) {
      await interaction.reply({
        content: `Érvénytelen tét. Minimum 1, maximum ${formatNumber(maxStake)} kredit.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const { guildId } = interaction;
    const userId = interaction.user.id;
    const spinKey = getSpinKey(guildId, userId);
    if (activeSpins.has(spinKey)) {
      await interaction.reply({
        content: 'Nálad már pörög egy nyerőgép. Várd meg, amíg megáll.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Szinkron foglalás minden await előtt (lásd startButtonSpin).
    activeSpins.add(spinKey);
    let balance;
    try {
      balance = await removeCredits(guildId, userId, stake);
    } catch (error) {
      activeSpins.delete(spinKey);
      const current = await getCreditBalance(guildId, userId).catch(() => null);
      await interaction.reply({
        content: current !== null && current < stake
          ? `Nincs elég egyenleged ehhez a téthez. Egyenleg: **${formatNumber(current)}** kredit.`
          : 'Nem sikerült levonni a tétet. Próbáld meg újra kicsit később.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const session = {
      id: interaction.id,
      guildId,
      userId,
      stake,
      balance,
      spins: 0,
      net: 0,
      spinNo: 1,
      busy: true,
      ended: false,
      message: null,
      // Az induló (még teljesen pörgő) képkockához nem kell valódi rács, csak egy kitöltő.
      lastGrid: rollGrid(),
      running: null,
    };

    // A tét már levonódott: ha az első kép nem küldhető el (pl. lejárt az interakció), visszajár.
    let message;
    try {
      const first = await buildFramePayload(
        session,
        {
          grid: session.lastGrid, stake, balance, stopped: 0, result: null, seed: session.spinNo,
        },
        { spinning: true },
      );
      // Új üzenetnél nincs mit lecserélni, ezért itt nincs `attachments: []`.
      await interaction.reply(first.payload);
      message = await interaction.fetchReply().catch(() => interaction.fetchReply());
    } catch (error) {
      console.error(`Nyerőgép: az első kép nem küldhető el, a tét visszajár (userId=${userId}): ${error.message}`);
      activeSpins.delete(spinKey);
      await interaction.deleteReply().catch(() => {});
      await grantCredits(guildId, userId, stake, 'visszatérítés');
      return;
    }
    session.message = message;

    const collector = message.createMessageComponentCollector({
      idle: SESSION_IDLE_MS,
      time: SESSION_MAX_MS,
      filter: (i) => i.customId.startsWith(`slot:${session.id}:`),
    });

    collector.on('collect', async (btn) => {
      try {
        if (btn.user.id !== userId) {
          await btn.reply({ content: 'Ezt a gépet csak az indítója használhatja. Indíts sajátot a /nyerőgép paranccsal.', flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }

        const action = btn.customId.split(':')[2];
        if (action === 'info') {
          await btn.reply({ embeds: [buildPaytableEmbed()], flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }
        if (session.ended) {
          await btn.reply({ content: 'Ez a gép már lezárult. Indíts újat a /nyerőgép paranccsal.', flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }
        if (session.busy || activeSpins.has(spinKey)) {
          await btn.reply({
            content: session.busy ? 'Már pörög.' : 'Nálad már pörög egy nyerőgép. Várd meg, amíg megáll.',
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
          return;
        }

        if (action === 'half' || action === 'double') {
          const steps = computeBetSteps(session);
          session.stake = action === 'half' ? steps.half : steps.doubled;
          await btn.update({ components: [buildButtons(session)] }).catch(() => {});
          return;
        }

        if (action === 'done') {
          session.ended = true;
          await btn.update({ components: [] }).catch(() => {});
          collector.stop('done');
          return;
        }

        if (action === 'spin') {
          session.running = startButtonSpin(session, btn);
          await session.running;
        }
      } catch (error) {
        console.error(`Nyerőgép: a gombkezelés hibázott (${error.message})`);
      }
    });

    collector.on('end', async (collected, reason) => {
      session.ended = true;
      try {
        // Ha épp pörög, megvárjuk a végeredményt, mielőtt levesszük a gombokat.
        await session.running;
      } catch {
        // a pörgetés hibáját a saját kezelője már naplózta
      }
      if (reason !== 'done') {
        await message.edit({ components: [] }).catch(() => {});
      }
      // A zárat nem itt engedjük el: azt a pörgetés a saját `finally` ágában teszi (egy másik, épp pörgő
      // gépének zárát ez a munkamenet nem törölheti).
    });

    // Az első pörgetés a parancs elindítja; a gombok csak a következő köröknél kellenek.
    session.running = (async () => {
      try {
        await playSpin(session, message);
      } finally {
        session.busy = false;
        activeSpins.delete(spinKey);
      }
    })().catch((error) => {
      console.error(`Nyerőgép: az első pörgetés megszakadt (userId=${userId}): ${error.message}`);
    });
  },
};

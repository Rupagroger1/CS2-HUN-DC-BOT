const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} = require('discord.js');
const {
  addCredits,
  removeCredits,
  getCreditBalance,
} = require('../services/economy');

const SYMBOLS = [
  { key: 'cherries', emoji: '<:cherries:1470056453367660667>', label: 'Cherries', weight: 30, tripleMult: 5 },
  { key: 'lemon', emoji: '<:lemon:1470056445549609050>', label: 'Lemon', weight: 30, tripleMult: 5 },
  { key: 'orange', emoji: '<:orange:1470056457981399195>', label: 'Orange', weight: 30, tripleMult: 5 },
  { key: 'grape', emoji: '<:grape:1470057003077468330>', label: 'Grape', weight: 20, tripleMult: 10 },
  { key: 'watermelon', emoji: '<:watermelon:1470056455036997759>', label: 'Watermelon', weight: 15, tripleMult: 20 },
  { key: 'seven', emoji: '<:seven:1470056459646533795>', label: 'Seven', weight: 10, tripleMult: 50 },
];

const PAYLINES = [
  { id: 1, name: 'Top sor', cells: [[0, 0], [0, 1], [0, 2]] },
  { id: 2, name: 'Middle sor', cells: [[1, 0], [1, 1], [1, 2]] },
  { id: 3, name: 'Bottom sor', cells: [[2, 0], [2, 1], [2, 2]] },
  { id: 4, name: 'Diagonal ↘', cells: [[0, 0], [1, 1], [2, 2]] },
  { id: 5, name: 'Diagonal ↗', cells: [[2, 0], [1, 1], [0, 2]] },
];

const SPIN_TICK_MS = 250;
const FIXED_SPIN_MS = 2500;
const activeSpins = new Map();

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

function getSpinKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

// addCredits() can only realistically fail on a DB/infra error. Logs the failure instead of
// silently swallowing it, so a lost payout after the stake was already debited is at least
// visible in the logs.
async function grantCredits(guildId, userId, amount, context) {
  try {
    await addCredits(guildId, userId, amount);
    return true;
  } catch (error) {
    console.error(`Slot: nem sikerült jóváírni ${amount} kreditet (${context}, userId=${userId}): ${error.message}`);
    return false;
  }
}

function pickSymbol() {
  const total = SYMBOLS.reduce((sum, s) => sum + s.weight, 0);
  const roll = Math.random() * total;
  let acc = 0;
  for (const symbol of SYMBOLS) {
    acc += symbol.weight;
    if (roll <= acc) return symbol;
  }
  return SYMBOLS[0];
}

function buildGrid() {
  const col1 = [pickSymbol(), pickSymbol(), pickSymbol()];
  const col2 = [pickSymbol(), pickSymbol(), pickSymbol()];
  const col3 = [pickSymbol(), pickSymbol(), pickSymbol()];
  return [
    [col1[0], col2[0], col3[0]],
    [col1[1], col2[1], col3[1]],
    [col1[2], col2[2], col3[2]],
  ];
}

function renderGrid(grid) {
  const line1 = grid[0].map((s) => s.emoji).join('  ');
  const line2 = grid[1].map((s) => s.emoji).join('  ');
  const line3 = grid[2].map((s) => s.emoji).join('  ');
  return `${line1}\n\n${line2}\n\n${line3}`;
}

function buildButtons(id, spinning) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`slot:${id}:spin`)
      .setLabel('PÖRGETÉS')
      .setStyle(ButtonStyle.Success)
      .setDisabled(spinning),
  );
}

function getSymbolByKey(key) {
  return SYMBOLS.find((s) => s.key === key) ?? SYMBOLS[0];
}

function evaluateLine(lineSymbols) {
  const [a, b, c] = lineSymbols;
  if (a.key === b.key && b.key === c.key) {
    return { match: 3, symbol: a };
  }
  if (a.key === b.key) {
    return { match: 2, symbol: a };
  }
  return { match: 0, symbol: null };
}

function evaluatePayout(grid, totalBet) {
  const lineBet = totalBet / PAYLINES.length;
  let totalMultiplier = 0;
  const wins = [];

  for (const line of PAYLINES) {
    const symbols = line.cells.map(([r, c]) => grid[r][c]);
    const result = evaluateLine(symbols);
    if (result.match === 3) {
      totalMultiplier += result.symbol.tripleMult;
      wins.push({ lineId: line.id, match: 'AAA', symbol: result.symbol.key });
    } else if (result.match === 2) {
      totalMultiplier += result.symbol.tripleMult / 2;
      wins.push({ lineId: line.id, match: 'AAx', symbol: result.symbol.key });
    }
  }

  const rawWin = lineBet * totalMultiplier;
  const payout = Math.floor(rawWin);
  return { payout, wins, lineBet };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('slot')
    .setNameLocalization('hu', 'nyerőgép')
    .setDescription('Klasszikus 3×3-as nyerőgép kreditért.')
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
    const maxStakeEnv = Number.parseInt(process.env.CASINO_MAX_STAKE ?? '25000', 10);
    const maxStake = Number.isFinite(maxStakeEnv) && maxStakeEnv > 0 ? maxStakeEnv : Infinity;
    if (stake <= 0 || stake > maxStake) {
      await interaction.reply({
        content: `Érvénytelen tét. Minimum 1, maximum ${formatNumber(maxStake)} kredit.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const balance = await getCreditBalance(interaction.guildId, interaction.user.id);
    if (balance < stake) {
      await interaction.reply({
        content: `Nincs elég egyenleged ehhez a téthez. Egyenleg: **${formatNumber(balance)}** kredit.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const baseEmbed = new EmbedBuilder()
      .setTitle('Nyerőgép')
      .setColor(0x1565c0)
      .addFields(
        { name: 'Tét', value: `${formatNumber(stake)} kredit`, inline: true },
        { name: 'Eredmény', value: 'Nyomj a PÖRGETÉS gombra.', inline: true },
      );

    await interaction.reply({
      embeds: [baseEmbed],
      components: [buildButtons(interaction.id, false)],
    });
    const message = await interaction.fetchReply();

    let spinning = false;
    let finished = false;
    let timer = null;
    let ticks = 0;
    let editing = false;
    let stopping = false;
    let spinStartedAt = null;
    let lastGrid = null;

    const stopSpin = async (reason = null) => {
      if (!spinning || stopping) return;
      stopping = true;
      spinning = false;
      if (timer) clearInterval(timer);
      activeSpins.delete(getSpinKey(interaction.guildId, interaction.user.id));

      const grid = lastGrid ?? buildGrid();
      const { payout, wins } = evaluatePayout(grid, stake);

      let payoutFailed = false;
      if (payout > 0) {
        payoutFailed = !(await grantCredits(interaction.guildId, interaction.user.id, payout, 'nyeremeny'));
      }
      const balanceAfter = await getCreditBalance(interaction.guildId, interaction.user.id).catch(() => balance);
      const win = payout > 0;

      const finalEmbed = new EmbedBuilder()
        .setTitle(win ? 'Nyertél!' : 'Vesztettél.')
        .setColor(win ? 0x00c853 : 0xef5350)
        .setDescription(`\n${renderGrid(grid)}\n`)
        .addFields(
          { name: 'Kifizetés', value: win ? `**${formatNumber(payout)}** kredit` : 'Nincs kifizetés.', inline: true },
          { name: 'Új egyenleg', value: `${formatNumber(balanceAfter)} kredit`, inline: true },
        );
      if (payoutFailed) {
        finalEmbed.addFields({
          name: '⚠️ Hiba',
          value: 'A kifizetésnél hiba történt, kérlek jelezd egy adminnak!',
          inline: false,
        });
      }

      await message.edit({
        embeds: [finalEmbed],
        components: [buildButtons(interaction.id, false)],
      }).catch(() => {});

      if (reason) {
        await message.edit({
          embeds: [
            EmbedBuilder.from(finalEmbed)
              .setFooter({ text: reason }),
          ],
          components: [buildButtons(interaction.id, false)],
        }).catch(() => {});
      }

      stopping = false;
    };

    const collector = message.createMessageComponentCollector({
      time: 90_000,
      filter: (i) => i.customId.startsWith(`slot:${interaction.id}:`),
    });

    collector.on('collect', async (btn) => {
      if (btn.user.id !== interaction.user.id) {
        await btn.reply({ content: 'Ezt csak az indító használhatja.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }

      if (finished) {
        await btn.reply({ content: 'A kör lezárult.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }

      if (spinning) {
        await btn.reply({ content: 'Már pörög.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }

      const spinKey = getSpinKey(interaction.guildId, interaction.user.id);
      if (activeSpins.has(spinKey)) {
        await btn.reply({ content: 'Egyszerre csak egy pörgetésed lehet.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }

      // Reserve synchronously, before any await: otherwise a fast double-click on PÖRGETÉS
      // could let two collect events both pass the guards above and both call removeCredits
      // before either resolves, debiting the stake twice for one logical spin.
      activeSpins.set(spinKey, true);

      await btn.deferUpdate().catch(() => {});

      const currentBalance = await getCreditBalance(interaction.guildId, interaction.user.id);
      if (currentBalance < stake) {
        activeSpins.delete(spinKey);
        await btn.followUp({
          content: `Nincs elég egyenleged ehhez a téthez. Egyenleg: **${formatNumber(currentBalance)}** kredit.`,
          flags: MessageFlags.Ephemeral,
        }).catch(() => {});
        return;
      }

      try {
        await removeCredits(interaction.guildId, interaction.user.id, stake);
      } catch (error) {
        activeSpins.delete(spinKey);
        await btn.followUp({ content: error.message ?? 'Nem sikerült levonni a tétet.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }

      spinning = true;
      ticks = 0;
      spinStartedAt = Date.now();
      await message.edit({ components: [buildButtons(interaction.id, true)] }).catch(() => {});

      timer = setInterval(async () => {
        if (!spinning || editing || stopping) return;
        ticks += 1;
        const tempGrid = buildGrid();
        lastGrid = tempGrid;
        editing = true;
        await message.edit({
          embeds: [
            EmbedBuilder.from(baseEmbed)
              .setDescription(renderGrid(tempGrid))
              .setFields(
                { name: 'Tét', value: `${formatNumber(stake)} kredit`, inline: true },
                { name: 'Eredmény', value: 'Pörgetés...', inline: true },
              ),
          ],
        }).catch(() => {});
        editing = false;

        if (spinStartedAt && Date.now() - spinStartedAt >= FIXED_SPIN_MS) {
          await stopSpin('A gép megállt.');
          return;
        }
      }, SPIN_TICK_MS);
    });

    collector.on('end', async () => {
      finished = true;
      if (spinning) {
        await stopSpin('Időlimit: automatikus megállás.');
      }
      await message.edit({ components: [] }).catch(() => {});
      activeSpins.delete(getSpinKey(interaction.guildId, interaction.user.id));
    });
  },
};

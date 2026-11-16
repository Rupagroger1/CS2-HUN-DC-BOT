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
const { renderCoinflipCard } = require('../services/coinflipCard');

// 2026-11-17: minden lépés képes kártya (services/coinflipCard.js: rajzolt érmék, feldobás, eredmény). A kép alt-szövege a
// teljes állapotot leírja (képernyőolvasó, próbák); ha a kép nem rajzolható, a régi szöveges kártya a tartalék.
const STATUS_TEXT = {
  choose: 'Válassz oldalt', chosen: 'Kiválasztva', flip: 'Feldobás', win: 'Nyertél', lose: 'Vesztettél',
};
const SIDE_LABEL = { head: 'Fej', tail: 'Írás' };

function coinflipAlt(view) {
  const status = view.phase === 'result' ? STATUS_TEXT[view.result === view.choice ? 'win' : 'lose'] : STATUS_TEXT[view.phase];
  const parts = ['Fej vagy írás', status, `Tét: ${formatNumber(view.stake)}`];
  if (view.choice) parts.push(`Választás: ${SIDE_LABEL[view.choice]}`);
  if (view.phase === 'result') {
    parts.push(`Eredmény: ${SIDE_LABEL[view.result]}`);
    parts.push(`Kifizetés: ${view.payoutFailed ? 'HIBA' : formatNumber(view.payout)}`);
    parts.push(`Új egyenleg: ${view.balance == null ? '–' : formatNumber(view.balance)}`);
  } else {
    parts.push(`Egyenleg: ${formatNumber(view.balance)}`);
  }
  return parts.join(' | ');
}

// A képes csomag (szerkesztéshez is: a régi képet lecseréli); rajzolási hibánál a megadott szöveges kártya.
async function cardPayload(view, fallbackEmbed, { content = '', frameNo = 0 } = {}) {
  try {
    const image = await renderCoinflipCard(view);
    return {
      content,
      embeds: [],
      files: [new AttachmentBuilder(image, { name: `fej-vagy-iras-${frameNo}.png`, description: coinflipAlt(view) })],
      attachments: [],
    };
  } catch (error) {
    console.error(`Coinflip: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    return { content, embeds: [fallbackEmbed], files: [], attachments: [] };
  }
}

// Szöveges üzenet (megszakítás, lejárat, fedezethiány): a képet le kell venni róla.
function textPayload(embed) {
  return { content: '', embeds: [embed], files: [], attachments: [] };
}

const COINFLIP_PANEL_COLOR = 0x2563eb;
const COINFLIP_SUCCESS_COLOR = 0x16a34a;
const COINFLIP_ERROR_COLOR = 0xdc2626;
const COINFLIP_WARNING_COLOR = 0xd97706;

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

// addCredits() can only realistically fail on a DB/infra error. Logs the failure instead of
// silently swallowing it, so a lost payout after the stake was already debited is at least
// visible in the logs (and callers can tell the player something went wrong).
async function grantCredits(guildId, userId, amount, context) {
  try {
    await addCredits(guildId, userId, amount);
    return true;
  } catch (error) {
    console.error(`Coinflip: nem sikerült jóváírni ${amount} kreditet (${context}, userId=${userId}): ${error.message}`);
    return false;
  }
}

function calcMultiplier() {
  const edgeBp = Number.parseInt(process.env.CASINO_EDGE_BP ?? '400', 10);
  const edge = Number.isFinite(edgeBp) ? Math.max(0, edgeBp) / 10_000 : 0.04;
  return Math.max(0, 1 - edge);
}

function buildSideButtons(id, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`cf:${id}:head`)
      .setLabel('Fej')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`cf:${id}:tail`)
      .setLabel('Írás')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
  );
}

function buildConfirmButtons(id, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`cf:${id}:start`)
      .setLabel('Indítás')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`cf:${id}:cancel`)
      .setLabel('Mégse')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
  );
}

function buildCoinflipPanelEmbed({
  stake,
  balance,
  choice = null,
  description,
  color = COINFLIP_PANEL_COLOR,
  title = 'Fej vagy írás',
}) {
  const choiceLabel = choice === 'head' ? 'Fej' : choice === 'tail' ? 'Írás' : null;
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .setDescription(description)
    .addFields(
      { name: 'Tét', value: `**${formatNumber(stake)} kredit**`, inline: true },
      { name: 'Egyenleg', value: `**${formatNumber(balance)} kredit**`, inline: true },
    );

  if (choiceLabel) {
    embed.addFields(
      { name: 'Választás', value: `**${choiceLabel}**`, inline: true },
      { name: 'Következő lépés', value: 'Nyomd meg az **Indítás** gombot a feldobáshoz, vagy a **Mégse** gombot a kilépéshez.', inline: false },
    );
  } else {
    embed.addFields({
      name: 'Válassz oldalt',
      value: 'Tedd meg a tippedet a **Fej** vagy az **Írás** gombbal. Ez indítja a kör következő lépését.',
      inline: false,
    });
  }

  return embed;
}

function buildOutcomeEmbed({
  stake,
  choice,
  flipResult,
  payout,
  balanceAfter,
}) {
  const choiceLabel = choice === 'head' ? 'Fej' : 'Írás';
  const flipLabel = flipResult === 'head' ? 'Fej' : 'Írás';
  const win = payout > 0;

  return new EmbedBuilder()
    .setTitle(win ? 'Fej vagy írás • Nyertél' : 'Fej vagy írás • Vesztettél')
    .setColor(win ? COINFLIP_SUCCESS_COLOR : COINFLIP_ERROR_COLOR)
    .setDescription(
      win
        ? `A feldobás eredménye **${flipLabel}** lett. A tipped bejött, a nyereményed jóváírva.`
        : `A feldobás eredménye **${flipLabel}** lett. Ezúttal nem a te tipped jött be.`,
    )
    .addFields(
      { name: 'Tét', value: `**${formatNumber(stake)} kredit**`, inline: true },
      { name: 'Választás', value: `**${choiceLabel}**`, inline: true },
      { name: 'Eredmény', value: `**${flipLabel}**`, inline: true },
      { name: 'Kifizetés', value: win ? `**${formatNumber(payout)} kredit**` : 'Nincs nyeremény', inline: true },
      { name: 'Új egyenleg', value: `**${formatNumber(balanceAfter)} kredit**`, inline: true },
    );
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('coinflip')
    .setNameLocalization('hu', 'fej-vagy-írás')
    .setDescription('Fej vagy írás szerverpénzért, interaktívan.')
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

    const sessionId = interaction.id;
    const playerName = interaction.member?.displayName ?? interaction.user.globalName ?? interaction.user.username ?? null;
    // A nyereség, ha bejön (a kifizetés mínusz a tét): a kártya „HA BEJÖN” csempéje.
    const potential = Math.floor(stake * 2 * calcMultiplier()) - stake;
    const baseView = { stake, balance, potential, name: playerName };
    let frameNo = 0;

    const baseEmbed = buildCoinflipPanelEmbed({
      stake,
      balance,
      description: '**Válassz oldalt**\nTedd meg a tippedet, majd indítsd el a feldobást.',
    });

    const first = await cardPayload({ ...baseView, phase: 'choose' }, baseEmbed, { frameNo: (frameNo += 1) });
    delete first.attachments;
    await interaction.reply(first);

    const message = await interaction.fetchReply();

    await message.edit({
      components: [buildSideButtons(sessionId)],
    });

    let choice = null;
    let finished = false;
    // A tét levonása után a kör mindenképp végigmegy (a lejárat sem szakíthatja félbe).
    let roundStarted = false;

    const collector = message.createMessageComponentCollector({
      time: 45_000,
      filter: (i) => i.user.id === interaction.user.id && i.customId.startsWith(`cf:${sessionId}:`),
    });

    const stopAll = async () => {
      finished = true;
      collector.stop();
      await message.edit({ components: [] }).catch(() => {});
    };

    let processingAction = false;
    collector.on('collect', async (btn) => {
      if (finished) {
        await btn.reply({ content: 'A kör már lezárult.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      // Synchronous re-entrancy guard: without it, a fast double-click on "Indítás" could let
      // two collect events both pass the checks below and both call removeCredits before
      // either resolves, debiting the stake twice for one logical spin.
      if (processingAction) {
        await btn.reply({ content: 'Egy művelet már folyamatban van, várj egy pillanatot.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      processingAction = true;

      try {
      const [, , action] = btn.customId.split(':');

      if (action === 'head' || action === 'tail') {
        choice = action;
        const updated = buildCoinflipPanelEmbed({
          stake,
          balance,
          choice,
          description: `**Kiválasztva: ${choice === 'head' ? 'Fej' : 'Írás'}**\nHa készen állsz, indítsd el a feldobást.`,
          color: choice === 'head' ? COINFLIP_PANEL_COLOR : 0x4f46e5,
        });
        await btn.deferUpdate();
        const chosen = await cardPayload({ ...baseView, phase: 'chosen', choice }, updated, { frameNo: (frameNo += 1) });
        await message.edit({
          ...chosen,
          components: [buildConfirmButtons(sessionId)],
        });
        return;
      }

      if (action === 'cancel') {
        await btn.deferUpdate();
        await message.edit({
          ...textPayload(null),
          embeds: [
            new EmbedBuilder()
              .setTitle('Fej vagy írás megszakítva')
              .setColor(COINFLIP_WARNING_COLOR)
              .setDescription('A kör megszakadt, nem történt levonás, a teljes egyenleged változatlan maradt.')
              .addFields(
                { name: 'Tét', value: `**${formatNumber(stake)} kredit**`, inline: true },
                { name: 'Egyenleg', value: `**${formatNumber(balance)} kredit**`, inline: true },
              ),
          ],
          components: [],
        });
        await stopAll();
        return;
      }

      if (action === 'start') {
        if (!choice) {
          await btn.reply({ content: 'Előbb válassz oldalt (Fej/Írás).', flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }

        // A gombnyomást azonnal visszaigazoljuk: lassú adatbázis mellett a Discord 3 másodperces
        // határideje különben lejárhatna, miközben a tét már levonódott.
        await btn.deferUpdate();

        // újra ellenőrzés és tét levonás
        const currentBalance = await getCreditBalance(interaction.guildId, interaction.user.id);
        if (currentBalance < stake) {
          await message.edit({
            ...textPayload(null),
            embeds: [
              new EmbedBuilder()
                .setTitle('Nincs elég egyenleg')
                .setColor(COINFLIP_ERROR_COLOR)
                .setDescription('A kör nem indítható el, mert a jelenlegi egyenleged már nem fedezi a tétet.')
                .addFields(
                  { name: 'Tét', value: `**${formatNumber(stake)} kredit**`, inline: true },
                  { name: 'Aktuális egyenleg', value: `**${formatNumber(currentBalance)} kredit**`, inline: true },
                ),
            ],
            components: [],
          });
          await stopAll();
          return;
        }

        try {
          await removeCredits(interaction.guildId, interaction.user.id, stake);
        } catch (error) {
          await btn.followUp({
            content: 'Nem sikerült levonni a tétet. Próbáld meg újra kicsit később.',
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
          await message.edit({
            components: [],
          }).catch(() => {});
          await stopAll();
          return;
        }
        roundStarted = true;

        // A dobás és a kifizetés rögtön a levonás után történik, az animáció már csak megjelenítés:
        // így egy közbeni Discord-hiba vagy egy törölt üzenet nem viheti el a tétet vagy a nyereményt.
        const flipResult = Math.random() < 0.5 ? 'head' : 'tail';
        const multiplier = calcMultiplier();
        const payout = flipResult === choice ? Math.floor(stake * 2 * multiplier) : 0;
        let payoutFailed = false;
        if (payout > 0) {
          payoutFailed = !(await grantCredits(interaction.guildId, interaction.user.id, payout, 'nyeremeny'));
        }
        const balanceAfter = await getCreditBalance(interaction.guildId, interaction.user.id).catch(() => null);

        // Animáció: a pénz már rendezve van, ez csak megjelenítés. A képkockák és a végeredmény előre elkészülnek.
        const flipView = { ...baseView, phase: 'flip', choice };
        const flipFallback = buildCoinflipPanelEmbed({
          stake, balance, choice, description: '**Feldobás folyamatban**\n🪙 Pörög...', color: 0x1d4ed8, title: 'Fej vagy írás • Feldobás',
        });
        const resultView = {
          ...baseView, phase: 'result', choice, result: flipResult, payout, payoutFailed, balance: balanceAfter ?? balance,
        };
        const finalEmbed = buildOutcomeEmbed({
          stake,
          choice,
          flipResult,
          payout,
          balanceAfter: balanceAfter ?? balance,
        });
        if (payoutFailed) {
          finalEmbed.addFields({
            name: '⚠️ Hiba',
            value: 'A kifizetésnél hiba történt, kérlek jelezd egy adminnak!',
            inline: false,
          });
        }
        const framesReady = Promise.all([0, 1, 2].map((frame) => cardPayload({ ...flipView, frame }, flipFallback, { frameNo: frameNo + 1 + frame })));
        const finalReady = cardPayload(resultView, finalEmbed, {
          frameNo: frameNo + 4,
          content: payoutFailed ? '⚠️ A kifizetésnél hiba történt, kérlek jelezd egy adminnak!' : '',
        });
        frameNo += 4;
        const frames = await framesReady;
        for (const frame of frames) {
          await message.edit({ ...frame, components: [] }).catch(() => {});
          // eslint-disable-next-line no-await-in-loop
          await new Promise((resolve) => setTimeout(resolve, 600));
        }

        await message.edit({
          ...(await finalReady),
          components: [],
        }).catch((error) => {
          console.error(`Coinflip: a végeredményt nem sikerült kiírni (${message.id}): ${error.message}`);
        });
        await stopAll();
      }
      } catch (error) {
        console.error(`Coinflip: a gombkezelés hibázott (${error.message})`);
      } finally {
        processingAction = false;
      }
    });

    collector.on('end', async () => {
      if (!finished && !roundStarted) {
        await message.edit({
          ...textPayload(null),
          embeds: [
            new EmbedBuilder()
              .setTitle('Fej vagy írás lejárt')
              .setColor(COINFLIP_WARNING_COLOR)
              .setDescription('Nem történt választás időben, ezért a kör automatikusan lezárult.')
              .addFields(
                { name: 'Tét', value: `**${formatNumber(stake)} kredit**`, inline: true },
                { name: 'Egyenleg', value: `**${formatNumber(balance)} kredit**`, inline: true },
              ),
          ],
          components: [],
        }).catch(() => {});
      }
    });
  },
};

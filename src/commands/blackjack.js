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

const SINGLEPLAYER_TIMEOUT_MS = 45_000;
const PVP_TIMEOUT_MS = 120_000;
const PVP_IDLE_TIMEOUT_MS = 45_000;
const BLACKJACK_COMMAND_TIMEOUT_MS = Math.max(55_000, PVP_IDLE_TIMEOUT_MS + 10_000);
const DEAL_ANIMATION_EMOJI = '<:playingcards:1465067006108635290>';
const BLACKJACK_WIN_PAYOUT_MULTIPLIER = (() => {
  const raw = Number.parseFloat(process.env.BLACKJACK_WIN_PAYOUT_MULTIPLIER ?? '2.05');
  return Number.isFinite(raw) ? Math.max(1, raw) : 2.05;
})();

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

// addCredits() can only realistically fail on a DB/infra error (no balance check on
// credit), which used to be swallowed with .catch(() => {}) while the embed still told the
// player they were paid. This logs the failure and lets callers show an honest message instead.
async function grantCredits(guildId, userId, amount, context) {
  try {
    await addCredits(guildId, userId, amount);
    return true;
  } catch (error) {
    console.error(`Blackjack: nem sikerult jovairni ${amount} kreditet (${context}, userId=${userId}): ${error.message}`);
    return false;
  }
}

async function resolveDisplayName(guild, user) {
  if (!user) {
    return 'Ismeretlen játékos';
  }
  if (!guild) {
    return user.globalName ?? user.username ?? user.tag ?? `Felhasználó ${user.id}`;
  }
  const member = guild.members.cache.get(user.id)
    ?? await guild.members.fetch(user.id).catch(() => null);
  return member?.displayName ?? user.globalName ?? user.username ?? user.tag ?? `Felhasználó ${user.id}`;
}

function drawCard() {
  const ranks = [
    { label: 'A', value: 11 },
    { label: '2', value: 2 },
    { label: '3', value: 3 },
    { label: '4', value: 4 },
    { label: '5', value: 5 },
    { label: '6', value: 6 },
    { label: '7', value: 7 },
    { label: '8', value: 8 },
    { label: '9', value: 9 },
    { label: '10', value: 10 },
    { label: 'J', value: 10 },
    { label: 'Q', value: 10 },
    { label: 'K', value: 10 },
  ];
  return ranks[Math.floor(Math.random() * ranks.length)];
}

function handValue(cards) {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    total += card.value;
    if (card.label === 'A') aces += 1;
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return total;
}

function renderCards(cards) {
  return cards.map((card) => `[\`${card.label}\`]`).join(' ') || '-';
}

function createPlaceholderCards(count = 2) {
  return Array.from({ length: count }, () => ({ label: '?', value: 0 }));
}

function buildSingleControls({ canDouble, disabled = false }) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('bj_hit')
      .setLabel('Húzok')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('bj_stand')
      .setLabel('Megállok')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('bj_double')
      .setLabel('Duplázok')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || !canDouble),
  );
}

function buildPvpControls({ hitId, standId, disabled = false }) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(hitId)
      .setLabel('Húzok')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(standId)
      .setLabel('Megállok')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
  );
}

function buildChallengeControls({ acceptId, declineId, disabled = false }) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(acceptId)
      .setLabel('Elfogadom')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(declineId)
      .setLabel('Elutasítom')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
  );
}

function outcomeStyle(result) {
  switch (result) {
    case 'win':
      return { title: 'Nyertél!', color: 0x00c853 };
    case 'push':
      return { title: 'Push (döntetlen)', color: 0xffc107 };
    case 'bust':
      return { title: 'Túllépted a 21-et', color: 0xef5350 };
    default:
      return { title: 'Vesztettél', color: 0xef5350 };
  }
}

function buildSingleEmbed({
  title,
  color,
  stake,
  payoutText,
  balanceText,
  playerCards,
  dealerCards,
  hideDealer,
  description,
  playerValueLabel,
  dealerValueLabel,
}) {
  const playerValue = playerValueLabel ?? handValue(playerCards);
  const dealerValue = hideDealer
    ? (dealerValueLabel ?? 'rejtett')
    : (dealerValueLabel ?? handValue(dealerCards));
  const dealerDisplay = hideDealer
    ? [dealerCards[0], { label: '?', value: 0 }]
    : dealerCards;

  return new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .setDescription(description ?? null)
    .addFields(
      { name: 'Tét', value: `${formatNumber(stake)} kredit`, inline: true },
      { name: 'Kifizetés', value: payoutText ?? 'A kör végén frissül', inline: true },
      { name: 'Új egyenleg', value: balanceText ?? 'A kör végén frissül', inline: true },
      { name: `Te (${playerValue})`, value: renderCards(playerCards), inline: false },
      { name: `Bot (${dealerValue})`, value: renderCards(dealerDisplay), inline: false },
    )
    .setFooter({ text: 'Blackjack – szerverpénzes játékmód' });
}

function formatPvpPlayerLabel(player, hideValues = false) {
  if (hideValues) {
    return `${formatPvpName(player)} (?)`;
  }
  const value = handValue(player.cards);
  const status = player.busted ? `TÚL (${value})` : `${value}`;
  return `${formatPvpName(player)} (${status})`;
}

function formatPvpName(player) {
  if (!player) {
    return 'Ismeretlen játékos';
  }
  return player.displayName ?? player.mention ?? `Felhasználó ${player.id}`;
}

function buildPvpEmbed({
  title,
  color,
  stake,
  players,
  currentPlayerId,
  currentPlayerName,
  statusText,
  hideValues = false,
}) {
  const currentLabel = currentPlayerName ?? (currentPlayerId ? `<@${currentPlayerId}>` : null);
  const currentValue = currentLabel ?? 'Kör vége';

  return new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .setDescription(statusText || null)
    .addFields(
      { name: 'Tét fejenként', value: `${formatNumber(stake)} kredit`, inline: true },
      { name: 'Kassza', value: `${formatNumber(stake * 2)} kredit`, inline: true },
      { name: 'Következő játékos', value: currentValue, inline: true },
      { name: formatPvpPlayerLabel(players[0], hideValues), value: renderCards(players[0].cards), inline: false },
      { name: formatPvpPlayerLabel(players[1], hideValues), value: renderCards(players[1].cards), inline: false },
    )
    .setFooter({ text: 'Blackjack párbaj' });
}

function determinePvpResult(players) {
  const [first, second] = players;
  if (first.busted && second.busted) {
    return { result: 'push' };
  }
  if (first.busted) {
    return { result: 'win', winner: second, loser: first };
  }
  if (second.busted) {
    return { result: 'win', winner: first, loser: second };
  }
  const firstValue = handValue(first.cards);
  const secondValue = handValue(second.cards);
  if (firstValue === secondValue) {
    return { result: 'push' };
  }
  return firstValue > secondValue
    ? { result: 'win', winner: first, loser: second }
    : { result: 'win', winner: second, loser: first };
}

async function startSinglePlayer(interaction, stake) {
  const userId = interaction.user.id;

  try {
    await removeCredits(interaction.guildId, userId, stake);
  } catch (error) {
    await interaction.reply({
      content: 'Nem sikerült levonni a tétet. Próbáld meg újra kicsit később.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const playerCards = [];
  const dealerCards = [];
  const placeholderCards = createPlaceholderCards(2);
  let totalStake = stake;
  let ended = false;

  await interaction.reply({
    embeds: [
      buildSingleEmbed({
        title: 'Blackjack',
        color: 0x1565c0,
        stake: totalStake,
        playerCards: placeholderCards,
        dealerCards: placeholderCards,
        hideDealer: true,
        description: 'Kártyák kiosztása...',
        playerValueLabel: '?',
        dealerValueLabel: '?',
      }),
    ],
    components: [buildSingleControls({ canDouble: true, disabled: true })],
  });
  const reply = await interaction.fetchReply();

  playerCards.push(drawCard(), drawCard());
  dealerCards.push(drawCard(), drawCard());

  await reply.edit({
    embeds: [
      buildSingleEmbed({
        title: 'Blackjack',
        color: 0x1565c0,
        stake: totalStake,
        playerCards,
        dealerCards,
        hideDealer: true,
      }),
    ],
    components: [buildSingleControls({ canDouble: true })],
  });

  const collector = reply.createMessageComponentCollector({
    time: SINGLEPLAYER_TIMEOUT_MS,
    filter: (i) => i.user.id === userId && ['bj_hit', 'bj_stand', 'bj_double'].includes(i.customId),
  });

  const finish = async (result) => {
    if (ended) return;
    ended = true;
    collector.stop();

    let payout = 0;
    let payoutFailed = false;
    if (result === 'win') {
      payout = Math.floor(totalStake * BLACKJACK_WIN_PAYOUT_MULTIPLIER);
      payoutFailed = !(await grantCredits(interaction.guildId, userId, payout, 'single-player nyeremeny'));
    } else if (result === 'push') {
      payout = totalStake;
      payoutFailed = !(await grantCredits(interaction.guildId, userId, payout, 'single-player push visszaterites'));
    }

    const style = outcomeStyle(result);
    const payoutText = payoutFailed
      ? '⚠️ Hiba történt a jóváírásnál - jelezd egy adminnak!'
      : (payout > 0 ? `**${formatNumber(payout)}** kredit` : 'Nincs kifizetés');
    const balanceAfter = await getCreditBalance(interaction.guildId, userId).catch(() => null);
    const balanceText = balanceAfter == null
      ? '-'
      : `${formatNumber(balanceAfter)} kredit`;

    const embed = buildSingleEmbed({
      title: style.title,
      color: style.color,
      stake: totalStake,
      payoutText,
      balanceText,
      playerCards,
      dealerCards,
      hideDealer: false,
    });

    await reply.edit({
      embeds: [embed],
      components: [],
    });
  };

  let processingAction = false;
  collector.on('collect', async (btn) => {
    if (ended) {
      await btn.reply({ content: 'A kör már lezárult.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }
    // Synchronous re-entrancy guard: a fast double-click can queue two 'collect' events for
    // the same button before the first one's await chain (e.g. removeCredits for bj_double)
    // resolves. Checking/setting this flag before any await closes that double-spend window.
    if (processingAction) {
      await btn.reply({ content: 'Egy művelet már folyamatban van, várj egy pillanatot.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }
    processingAction = true;

    try {
      await btn.deferUpdate();
      const action = btn.customId;

      if (action === 'bj_hit') {
      playerCards.push(drawCard());
      const value = handValue(playerCards);
      if (value > 21) {
        await reply.edit({
          embeds: [
            buildSingleEmbed({
              title: 'Túllépted a 21-et!',
              color: 0xef5350,
              stake: totalStake,
              playerCards,
              dealerCards,
              hideDealer: true,
              payoutText: 'Nincs kifizetés',
              balanceText: '-',
            }),
          ],
          components: [],
        });
        await finish('bust');
        return;
      }

      await reply.edit({
        embeds: [
          buildSingleEmbed({
            title: 'Blackjack',
            color: 0x1565c0,
            stake: totalStake,
            playerCards,
            dealerCards,
            hideDealer: true,
            payoutText: 'A kör végén frissül',
            balanceText: 'A kör végén frissül',
          }),
        ],
        components: [buildSingleControls({ canDouble: false })],
      });
      return;
    }

    if (action === 'bj_double') {
      try {
        await removeCredits(interaction.guildId, userId, stake);
        totalStake += stake;
      } catch (error) {
        await btn.followUp({
          content: 'Nem sikerült levonni a duplázáshoz szükséges tétet. Próbáld meg újra kicsit később.',
          flags: MessageFlags.Ephemeral,
        }).catch(() => {});
        await reply.edit({
          components: [],
        }).catch(() => {});
        ended = true;
        collector.stop();
        return;
      }

      playerCards.push(drawCard());
      const playerValue = handValue(playerCards);
      if (playerValue > 21) {
        await reply.edit({
          embeds: [
            buildSingleEmbed({
              title: 'Túllépted a 21-et! (Dupla tét)',
              color: 0xef5350,
              stake: totalStake,
              playerCards,
              dealerCards,
              hideDealer: true,
              payoutText: 'Nincs kifizetés',
              balanceText: '-',
            }),
          ],
          components: [],
        });
        await finish('bust');
        return;
      }
      // duplázás után automatikus stand
    }

    if (action === 'bj_stand' || action === 'bj_double') {
      while (handValue(dealerCards) < 17) {
        dealerCards.push(drawCard());
      }
      const dealerValue = handValue(dealerCards);
      const playerValue = handValue(playerCards);
      let result = 'lose';
      if (dealerValue > 21 || playerValue > dealerValue) {
        result = 'win';
      } else if (playerValue === dealerValue) {
        result = 'push';
      }

      await reply.edit({
        embeds: [
          buildSingleEmbed({
            title: 'Lejátszva',
            color: 0x1565c0,
            stake: totalStake,
            playerCards,
            dealerCards,
            hideDealer: false,
            payoutText: 'A kör végén frissül',
            balanceText: 'A kör végén frissül',
          }),
        ],
        components: [],
      });
      await finish(result);
    }
    } finally {
      processingAction = false;
    }
  });

  collector.on('end', async () => {
    if (!ended) {
      ended = true;
      await reply.edit({ components: [] }).catch(() => {});
    }
  });
}

async function startPvp(interaction, stake, opponent) {
  const challenger = interaction.user;
  const guild = interaction.guild;
  if (!opponent || opponent.bot) {
    await interaction.reply({
      content: 'Botot nem hívhatsz ki.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (opponent.id === challenger.id) {
    await interaction.reply({
      content: 'Saját magadat nem hívhatod ki.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  try {
    await removeCredits(interaction.guildId, challenger.id, stake);
  } catch (error) {
    await interaction.reply({
      content: 'Nem sikerült levonni a tétet. Próbáld meg újra kicsit később.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const gameId = `${interaction.id}-${Date.now().toString(36)}`;
  const acceptId = `bj_pvp_${gameId}_accept`;
  const declineId = `bj_pvp_${gameId}_decline`;
  const hitId = `bj_pvp_${gameId}_hit`;
  const standId = `bj_pvp_${gameId}_stand`;
  const validIds = new Set([acceptId, declineId, hitId, standId]);

  const challengeEmbed = new EmbedBuilder()
    .setTitle('Blackjack kihívás')
    .setColor(0x1565c0)
    .setDescription(`${challenger} kihívta ${opponent} játékost.`)
    .addFields(
      { name: 'Tét fejenként', value: `${formatNumber(stake)} kredit`, inline: true },
      { name: 'Válaszidő', value: `${Math.floor(PVP_IDLE_TIMEOUT_MS / 1000)} mp`, inline: true },
    )
    .setFooter({ text: 'Kihívás elfogadásához nyomd meg az Elfogadom gombot.' });

  await interaction.reply({
    embeds: [challengeEmbed],
    components: [buildChallengeControls({ acceptId, declineId })],
    allowedMentions: { users: [opponent.id], roles: [], parse: [] },
  });

  const reply = await interaction.fetchReply();
  const challengeLink = interaction.guildId
    ? `https://discord.com/channels/${interaction.guildId}/${reply.channelId}/${reply.id}`
    : null;
  const challengerName = await resolveDisplayName(guild, challenger);
  const dmEmbed = new EmbedBuilder()
    .setTitle(`${DEAL_ANIMATION_EMOJI} Blackjack kihívás`)
    .setColor(0x1565c0)
    .setDescription(`${challengerName} kihívott téged egy párbajra.`)
    .addFields(
      { name: 'Tét fejenként', value: `${formatNumber(stake)} kredit`, inline: true },
      { name: 'Válaszidő', value: `${Math.floor(PVP_IDLE_TIMEOUT_MS / 1000)} mp`, inline: true },
      { name: 'Szerver', value: guild?.name ?? 'Ismeretlen', inline: true },
    )
    .setFooter({ text: 'A kihívást a szerveren tudod elfogadni vagy elutasítani.' });
  const dmComponents = challengeLink
    ? [new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setLabel('Kihívás megnyitása')
          .setStyle(ButtonStyle.Link)
          .setURL(challengeLink),
      )]
    : [];
  await opponent.send({ embeds: [dmEmbed], components: dmComponents }).catch(() => {});
  let accepted = false;
  let ended = false;
  let players = null;
  let currentIndex = 0;

  const refundChallenger = async () => {
    await grantCredits(interaction.guildId, challenger.id, stake, 'pvp kihivas visszaterites');
  };

  const collector = reply.createMessageComponentCollector({
    time: PVP_TIMEOUT_MS,
    idle: PVP_IDLE_TIMEOUT_MS,
    filter: (i) => validIds.has(i.customId),
  });

  const settlePvp = async (result) => {
    if (result.result === 'push') {
      const [firstOk, secondOk] = await Promise.all([
        grantCredits(interaction.guildId, players[0].id, stake, 'pvp push visszaterites'),
        grantCredits(interaction.guildId, players[1].id, stake, 'pvp push visszaterites'),
      ]);
      return firstOk && secondOk;
    }
    if (result.winner) {
      return grantCredits(interaction.guildId, result.winner.id, stake * 2, 'pvp nyeremeny');
    }
    return true;
  };

  const finishPvp = async (result, statusText, colorOverride) => {
    if (ended) return;
    ended = true;
    collector.stop();

    const payoutOk = await settlePvp(result);
    const color = colorOverride
      ?? (result.result === 'push' ? 0xffc107 : 0x00c853);
    const finalStatusText = payoutOk
      ? statusText
      : `${statusText}\n\n⚠️ Hiba történt a kifizetésnél, kérlek jelezd egy adminnak!`;

    await reply.edit({
      embeds: [
        buildPvpEmbed({
          title: 'Blackjack párbaj vége',
          color,
          stake,
          players,
          currentPlayerId: null,
          statusText: finalStatusText,
        }),
      ],
      components: [],
    });
  };

  let processingAction = false;
  collector.on('collect', async (btn) => {
    if (ended) {
      await btn.reply({ content: 'A kör már lezárult.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }
    // Same synchronous re-entrancy guard as the single-player collector: without it, a fast
    // double-click on "Elfogadom" (or hit/stand) could let two collect events both pass the
    // `accepted`/state checks below and both call removeCredits before either resolves.
    if (processingAction) {
      await btn.reply({ content: 'Egy művelet már folyamatban van, várj egy pillanatot.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }
    processingAction = true;

    try {
    if (!accepted) {
      if (btn.user.id !== opponent.id) {
        await btn.reply({ content: 'Csak a kihívott dönthet.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }

      if (btn.customId === declineId) {
        await btn.deferUpdate();
        await refundChallenger();
        await reply.edit({
          embeds: [
            new EmbedBuilder()
              .setTitle('Kihívás elutasítva')
              .setColor(0xef5350)
              .setDescription(`${opponent} elutasította a kihívást.`),
          ],
          components: [],
        });
        ended = true;
        collector.stop();
        return;
      }

      if (btn.customId === acceptId) {
        await btn.deferUpdate();
        try {
          await removeCredits(interaction.guildId, opponent.id, stake);
        } catch (error) {
          await refundChallenger();
          await btn.followUp({
            content: 'Nem sikerült levonni a kihíváshoz szükséges tétet. Próbáld meg újra kicsit később.',
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
          await reply.edit({
            components: [],
          }).catch(() => {});
          ended = true;
          collector.stop();
          return;
        }

        const [challengerName, opponentName] = await Promise.all([
          resolveDisplayName(guild, challenger),
          resolveDisplayName(guild, opponent),
        ]);
        players = [
          {
            id: challenger.id,
            mention: challenger.toString(),
            displayName: challengerName,
            cards: [],
            stood: false,
            busted: false,
          },
          {
            id: opponent.id,
            mention: opponent.toString(),
            displayName: opponentName,
            cards: [],
            stood: false,
            busted: false,
          },
        ];
        accepted = true;
        currentIndex = 0;

        const dealPlayers = players.map((player) => ({
          ...player,
          cards: createPlaceholderCards(2),
        }));

        await reply.edit({
          embeds: [
            buildPvpEmbed({
              title: 'Blackjack párbaj',
              color: 0x1565c0,
              stake,
              players: dealPlayers,
              currentPlayerId: players[currentIndex].id,
              currentPlayerName: 'Kiosztás alatt',
              statusText: 'Kártyák kiosztása...',
              hideValues: true,
            }),
          ],
          components: [buildPvpControls({ hitId, standId, disabled: true })],
        });

        players[0].cards = [drawCard(), drawCard()];
        players[1].cards = [drawCard(), drawCard()];

        await reply.edit({
          embeds: [
            buildPvpEmbed({
              title: 'Blackjack párbaj',
              color: 0x1565c0,
              stake,
              players,
              currentPlayerId: players[currentIndex].id,
              currentPlayerName: players[currentIndex].displayName,
            }),
          ],
          components: [buildPvpControls({ hitId, standId })],
        });
        return;
      }

      await btn.reply({ content: 'A játék még nem indult el.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }

    if (btn.customId !== hitId && btn.customId !== standId) {
      await btn.reply({ content: 'Ismeretlen művelet.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }

    const currentPlayer = players[currentIndex];
    const otherIndex = currentIndex === 0 ? 1 : 0;
    const otherPlayer = players[otherIndex];

    if (btn.user.id !== currentPlayer.id) {
      await btn.reply({ content: 'Most nem te jössz.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }

    await btn.deferUpdate();

    if (btn.customId === hitId) {
      currentPlayer.cards.push(drawCard());
      if (handValue(currentPlayer.cards) > 21) {
        currentPlayer.busted = true;
        currentPlayer.stood = true;
        const statusText = `${formatPvpName(currentPlayer)} túllépte a 21-et. Nyertes: ${formatPvpName(otherPlayer)}`;
        await finishPvp({ result: 'win', winner: otherPlayer, loser: currentPlayer }, statusText);
        return;
      }
    }

    if (btn.customId === standId) {
      currentPlayer.stood = true;
    }

    if (currentPlayer.stood && !otherPlayer.stood && !otherPlayer.busted) {
      currentIndex = otherIndex;
    }

    if ((currentPlayer.stood || currentPlayer.busted)
      && (otherPlayer.stood || otherPlayer.busted)) {
      const result = determinePvpResult(players);
      const statusText = result.result === 'push'
        ? 'Döntetlen, a tét visszajár.'
        : `Nyertes: ${formatPvpName(result.winner)}`;
      await finishPvp(result, statusText);
      return;
    }

    await reply.edit({
      embeds: [
        buildPvpEmbed({
          title: 'Blackjack párbaj',
          color: 0x1565c0,
          stake,
          players,
          currentPlayerId: players[currentIndex].id,
          currentPlayerName: players[currentIndex].displayName,
        }),
      ],
      components: [buildPvpControls({ hitId, standId })],
    });
    } finally {
      processingAction = false;
    }
  });

  collector.on('end', async () => {
    if (ended) {
      return;
    }

    if (!accepted) {
      await refundChallenger();
      await reply.edit({
        embeds: [
          new EmbedBuilder()
            .setTitle('Kihívás lejárt')
            .setColor(0xffc107)
            .setDescription('A kihívásra nem érkezett válasz időben.'),
        ],
        components: [],
      }).catch(() => {});
      return;
    }

    if (players) {
      const forfeiting = players[currentIndex];
      const otherPlayer = players.find((player) => player.id !== forfeiting.id);
      if (otherPlayer) {
        const statusText = `Idő lejárt. Nyertes: ${formatPvpName(otherPlayer)}`;
        await finishPvp({ result: 'win', winner: otherPlayer, loser: forfeiting }, statusText, 0xef5350);
        return;
      }
    }

    await reply.edit({ components: [] }).catch(() => {});
  });
}

module.exports = {
  timeoutMs: BLACKJACK_COMMAND_TIMEOUT_MS,
  preventConcurrentUsage: true,
  busyMessage: 'A blackjack köröd előkészítése még fut. Várd meg, amíg befejeződik.',
  data: new SlashCommandBuilder()
    .setName('blackjack')
    .setDescription('Interaktív blackjack parti szerverpénzzel.')
    .addUserOption((option) => option
      .setName('ellenfel')
      .setNameLocalization('hu', 'ellenfél')
      .setDescription('Add meg az ellenfelet. Bot ellen: válaszd a CS2 HUN botot.')
      .setRequired(true))
    .addIntegerOption((option) => option
      .setName('kredit')
      .setDescription('Tét összege kreditben.')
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

    const opponent = interaction.options.getUser('ellenfel', true);
    const stake = interaction.options.getInteger('kredit', true);
    const botUserId = interaction.client.user?.id ?? null;

    if (opponent.id === botUserId) {
      await startSinglePlayer(interaction, stake);
      return;
    }

    if (opponent.bot) {
      await interaction.reply({
        content: 'Csak a CS2 HUN botot választhatod bot ellenfélnek.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await startPvp(interaction, stake, opponent);
  },
};

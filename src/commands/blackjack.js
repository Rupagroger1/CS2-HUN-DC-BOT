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
const FINAL_STATE_VERIFY_DELAY_MS = 4_000;
const PVP_TIMEOUT_MS = 120_000;
const PVP_IDLE_TIMEOUT_MS = 45_000;
const BLACKJACK_COMMAND_TIMEOUT_MS = Math.max(55_000, PVP_IDLE_TIMEOUT_MS + 10_000);
const DEAL_ANIMATION_EMOJI = '<:playingcards:1465067006108635290>';
const BLACKJACK_WIN_PAYOUT_MULTIPLIER = (() => {
  const raw = Number.parseFloat(process.env.BLACKJACK_WIN_PAYOUT_MULTIPLIER ?? '2.05');
  return Number.isFinite(raw) ? Math.max(1, raw) : 2.05;
})();
// Klasszikus kaszinószabály: természetes blackjack (21 az első két lapból) 3:2 arányban fizet,
// magasabb, mint egy sima nyerés - ezért külön szorzóval konfigurálható.
const BLACKJACK_NATURAL_PAYOUT_MULTIPLIER = (() => {
  const raw = Number.parseFloat(process.env.BLACKJACK_NATURAL_PAYOUT_MULTIPLIER ?? '2.5');
  return Number.isFinite(raw) ? Math.max(1, raw) : 2.5;
})();

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

// Ugyanaz a kaszinó-tétkorlát, mint a fej vagy írásnál és a nyerőgépnél (CASINO_MAX_STAKE).
function getMaxStake() {
  const parsed = Number.parseInt(process.env.CASINO_MAX_STAKE ?? '25000', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : Infinity;
}

// Ha a tét nem vonható le: fedezethiánynál az egyenleget is megmutatjuk, különben átmeneti hibát jelzünk.
async function describeDebitFailure(guildId, userId, stake) {
  const balance = await getCreditBalance(guildId, userId).catch(() => null);
  return balance !== null && balance < stake
    ? `Nincs elég egyenleged ehhez a téthez. Egyenleg: **${formatNumber(balance)}** kredit.`
    : 'Nem sikerült levonni a tétet. Próbáld meg újra kicsit később.';
}

// addCredits() can only realistically fail on a DB/infra error (no balance check on
// credit), which used to be swallowed with .catch(() => {}) while the embed still told the
// player they were paid. This logs the failure and lets callers show an honest message instead.
async function grantCredits(guildId, userId, amount, context) {
  try {
    await addCredits(guildId, userId, amount);
    return true;
  } catch (error) {
    console.error(`Blackjack: nem sikerült jóváírni ${amount} kreditet (${context}, userId=${userId}): ${error.message}`);
    return false;
  }
}

function embedSignature(embed) {
  const data = embed?.data ?? embed;
  return JSON.stringify([data?.title ?? null, (data?.fields ?? []).map((field) => field.value)]);
}

// A kör végeredménye a legfontosabb szerkesztés: ha elveszik, a játékos a félkész állapotot
// látja, pedig a kreditet már megkapta (2026-09-27-én 25 körből 3-szor fordult elő, hiba
// nélkül). Ezért hibánál újrapróbáljuk, és pár másodperc múlva visszaolvassuk az üzenetet:
// ha nem a végeredmény látszik, újra kiírjuk.
async function publishFinalState(message, payload) {
  try {
    await message.edit(payload);
  } catch (error) {
    console.warn(`Blackjack: a végeredmény kiírása nem sikerült (${message.id}), újrapróbálom: ${error.message}`);
    try {
      await message.edit(payload);
    } catch (retryError) {
      console.error(`Blackjack: a végeredményt nem sikerült kiírni (${message.id}): ${retryError.message}`);
      return;
    }
  }

  const expected = embedSignature(payload.embeds?.[0]);
  const timer = setTimeout(async () => {
    const current = await message.channel?.messages.fetch({ message: message.id, force: true }).catch(() => null);
    if (!current || embedSignature(current.embeds?.[0]) === expected) {
      return;
    }
    console.warn(`Blackjack: a végeredmény helyett "${current.embeds?.[0]?.title ?? '?'}" látszik (${message.id}), újra kiírom.`);
    await message.edit(payload).catch((error) => {
      console.error(`Blackjack: a végeredmény újbóli kiírása nem sikerült (${message.id}): ${error.message}`);
    });
  }, FINAL_STATE_VERIFY_DELAY_MS);
  timer.unref?.();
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

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = [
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

function createShuffledDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ label: rank.label, value: rank.value, suit });
    }
  }
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

// Egy valódi, visszatevés nélküli 52 lapos pakli körönként/parti-nkénti, hogy ne lehessen pl.
// négy királyt húzni egy kézben. 52 lap bőven elég egy körre (osztással együtt is), de az üres
// pakli elleni védőháló miatt (ha mégis kifogyna) automatikusan újrakeveredik.
function createShoe() {
  let cards = createShuffledDeck();
  return {
    draw() {
      if (cards.length === 0) {
        cards = createShuffledDeck();
      }
      return cards.pop();
    },
  };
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
  if (!cards.length) return '-';
  return cards.map((card) => (card.label === '?' ? '`??`' : `\`${card.label}${card.suit ?? ''}\``)).join(' ');
}

function isNatural(cards) {
  return cards.length === 2 && handValue(cards) === 21;
}

function buildSingleControls({ canDouble, canSplit = false, disabled = false }) {
  const row = new ActionRowBuilder().addComponents(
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
  if (canSplit) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('bj_split')
        .setLabel('Osztok')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
    );
  }
  return row;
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
  stakeNote,
  payoutText,
  balanceText,
  playerCards,
  playerHands,
  dealerCards,
  hideDealer,
}) {
  const dealerValue = hideDealer ? 'rejtett' : handValue(dealerCards);
  const dealerDisplay = hideDealer
    ? [dealerCards[0], { label: '?', value: 0 }]
    : dealerCards;

  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .addFields(
      { name: 'Tét', value: `${formatNumber(stake)} kredit${stakeNote ?? ''}`, inline: true },
      { name: 'Kifizetés', value: payoutText ?? 'A kör végén frissül', inline: true },
      { name: 'Új egyenleg', value: balanceText ?? 'A kör végén frissül', inline: true },
    );

  if (playerHands && playerHands.length > 1) {
    playerHands.forEach((hand, index) => {
      const marker = hand.active ? ' ▶' : (hand.statusLabel ? ` — ${hand.statusLabel}` : '');
      embed.addFields({
        name: `${index + 1}. kéz (${handValue(hand.cards)})${marker}`,
        value: renderCards(hand.cards),
        inline: false,
      });
    });
  } else {
    embed.addFields({ name: `Te (${handValue(playerCards)})`, value: renderCards(playerCards), inline: false });
  }

  embed.addFields({ name: `Bot (${dealerValue})`, value: renderCards(dealerDisplay), inline: false });

  return embed;
}

function formatPvpPlayerLabel(player, hideValues = false) {
  if (hideValues) {
    return `${formatPvpName(player)} (?)`;
  }
  const value = handValue(player.cards);
  let status;
  if (player.busted) {
    status = `TÚL (${value})`;
  } else if (player.natural) {
    status = `${value} – Blackjack!`;
  } else {
    status = `${value}`;
  }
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
    // Egy természetes blackjack (21 az első két lapból) megver egy később összerakott 21-et.
    if (first.natural && !second.natural) {
      return { result: 'win', winner: first, loser: second };
    }
    if (second.natural && !first.natural) {
      return { result: 'win', winner: second, loser: first };
    }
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
      content: await describeDebitFailure(interaction.guildId, userId, stake),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // A tét már levonódott: ha a kör üzenete nem küldhető el (pl. egy lassú adatbázis miatt lejárt a
  // Discord 3 másodperces határideje), a tét visszajár, nem tűnik el szó nélkül.
  const sendRoundMessage = async (payload) => {
    try {
      await interaction.reply(payload);
      return await interaction.fetchReply();
    } catch (error) {
      console.error(`Blackjack: a kör üzenete nem küldhető el, a tét visszajár (userId=${userId}): ${error.message}`);
      await interaction.deleteReply().catch(() => {});
      await grantCredits(interaction.guildId, userId, stake, 'single-player visszaterites');
      return null;
    }
  };

  const shoe = createShoe();
  let ended = false;

  // A kártyák kiosztása tisztán szinkron (nincs benne DB-hívás), ezért még az első reply előtt
  // megtörténhet - így rögtön a végleges lapokkal válaszolunk, nincs külön "kiosztás" villanás.
  // A payout-tal járó DB hívásokat (grantCredits/getCreditBalance) csak az első reply UTÁN
  // indítjuk el, hogy a Discord 3 másodperces interakció-visszaigazolási határidejét biztosan
  // tartsuk (az csak az első reply-ra vonatkozik, a későbbi edit()-ekre nem).
  const dealerCards = [shoe.draw(), shoe.draw()];
  let hands = [{ cards: [shoe.draw(), shoe.draw()], stakeAmount: stake, busted: false, active: true }];
  let activeHandIndex = 0;

  const renderStateEmbed = ({ title, color, hideDealer, payoutText, balanceText }) => buildSingleEmbed({
    title,
    color,
    stake: hands.length > 1 ? stake : hands[0].stakeAmount,
    stakeNote: hands.length > 1 ? ' / kéz (2 kéz)' : '',
    payoutText,
    balanceText,
    playerHands: hands.length > 1 ? hands : undefined,
    playerCards: hands.length === 1 ? hands[0].cards : undefined,
    dealerCards,
    hideDealer,
  });

  // Vegasi "peek" szabály: ha az osztásból bárkinek természetes 21-e (blackjack) van, a kör
  // azonnal lezárul - a játékos nem húzhat/duplázhat/oszthat egy már eldőlt kézre.
  const playerNatural = isNatural(hands[0].cards);
  const dealerNatural = isNatural(dealerCards);

  if (playerNatural || dealerNatural) {
    ended = true;
    const result = playerNatural && dealerNatural ? 'push' : playerNatural ? 'natural' : 'dealer-natural';
    const style = result === 'natural'
      ? { title: 'Blackjack! Természetes 21', color: 0x00c853 }
      : result === 'push'
        ? { title: 'Push - mindkettőtöknek természetes 21-e volt', color: 0xffc107 }
        : { title: 'A bot természetes 21-et húzott', color: 0xef5350 };

    const reply = await sendRoundMessage({
      embeds: [renderStateEmbed({
        title: style.title,
        color: style.color,
        hideDealer: false,
        payoutText: 'A kör végén frissül',
        balanceText: 'A kör végén frissül',
      })],
      components: [],
    });
    if (!reply) return;

    let payout = 0;
    let payoutFailed = false;
    if (result === 'natural') {
      payout = Math.floor(stake * BLACKJACK_NATURAL_PAYOUT_MULTIPLIER);
      payoutFailed = !(await grantCredits(interaction.guildId, userId, payout, 'single-player natural blackjack'));
    } else if (result === 'push') {
      payout = stake;
      payoutFailed = !(await grantCredits(interaction.guildId, userId, payout, 'single-player push visszaterites'));
    }

    const payoutText = payoutFailed
      ? '⚠️ Hiba történt a jóváírásnál - jelezd egy adminnak!'
      : (payout > 0 ? `**${formatNumber(payout)}** kredit` : 'Nincs kifizetés');
    const balanceAfter = await getCreditBalance(interaction.guildId, userId).catch(() => null);
    const balanceText = balanceAfter == null ? '-' : `${formatNumber(balanceAfter)} kredit`;

    await publishFinalState(reply, {
      embeds: [renderStateEmbed({ title: style.title, color: style.color, hideDealer: false, payoutText, balanceText })],
      components: [],
    });
    return;
  }

  const canSplit = hands[0].cards[0].value === hands[0].cards[1].value;

  const reply = await sendRoundMessage({
    embeds: [renderStateEmbed({ title: 'Blackjack', color: 0x1565c0, hideDealer: true })],
    components: [buildSingleControls({ canDouble: true, canSplit })],
  });
  if (!reply) return;

  const collector = reply.createMessageComponentCollector({
    time: SINGLEPLAYER_TIMEOUT_MS,
    filter: (i) => i.user.id === userId && ['bj_hit', 'bj_stand', 'bj_double', 'bj_split'].includes(i.customId),
  });

  const runDealerAndSettle = async ({ timedOut = false } = {}) => {
    if (ended) return;
    ended = true;
    collector.stop();

    if (hands.some((hand) => !hand.busted)) {
      while (handValue(dealerCards) < 17) {
        dealerCards.push(shoe.draw());
      }
    }

    // Nincs köztes „A kör végén frissül” szerkesztés: a jóváírás pár tized másodperc, és a
    // két gyors egymás utáni szerkesztésből a köztes néha a végeredmény helyén ragadt.
    const dealerValue = handValue(dealerCards);
    let totalPayout = 0;
    for (const hand of hands) {
      const playerValue = handValue(hand.cards);
      if (hand.busted) {
        hand.result = 'bust';
      } else if (dealerValue > 21 || playerValue > dealerValue) {
        hand.result = 'win';
      } else if (playerValue === dealerValue) {
        hand.result = 'push';
      } else {
        hand.result = 'lose';
      }
      hand.payout = hand.result === 'win'
        ? Math.floor(hand.stakeAmount * BLACKJACK_WIN_PAYOUT_MULTIPLIER)
        : hand.result === 'push'
          ? hand.stakeAmount
          : 0;
      hand.statusLabel = { win: 'Nyert', push: 'Push', lose: 'Vesztett', bust: 'Túllépte' }[hand.result];
      hand.active = false;
      totalPayout += hand.payout;
    }

    let payoutFailed = false;
    if (totalPayout > 0) {
      payoutFailed = !(await grantCredits(interaction.guildId, userId, totalPayout, 'single-player kifizetes'));
    }

    let title;
    let color;
    if (hands.length === 1) {
      const style = outcomeStyle(hands[0].result);
      title = style.title;
      color = style.color;
    } else {
      const stakedTotal = hands.reduce((sum, hand) => sum + hand.stakeAmount, 0);
      title = 'Lejátszva';
      color = totalPayout > stakedTotal ? 0x00c853 : totalPayout === stakedTotal ? 0xffc107 : 0xef5350;
    }

    const payoutText = payoutFailed
      ? '⚠️ Hiba történt a jóváírásnál - jelezd egy adminnak!'
      : (totalPayout > 0 ? `**${formatNumber(totalPayout)}** kredit` : 'Nincs kifizetés');
    const balanceAfter = await getCreditBalance(interaction.guildId, userId).catch(() => null);
    const balanceText = balanceAfter == null ? '-' : `${formatNumber(balanceAfter)} kredit`;

    const finalEmbed = renderStateEmbed({ title, color, hideDealer: false, payoutText, balanceText });
    if (timedOut) {
      finalEmbed.setDescription('⏱️ Lejárt az idő, ezért a bot helyetted megállt.');
    }
    await publishFinalState(reply, {
      embeds: [finalEmbed],
      components: [],
    });
  };

  const advanceHandOrFinish = async () => {
    if (activeHandIndex < hands.length - 1) {
      hands[activeHandIndex].active = false;
      activeHandIndex += 1;
      hands[activeHandIndex].active = true;
      await reply.edit({
        embeds: [renderStateEmbed({ title: 'Blackjack – osztott kéz', color: 0x1565c0, hideDealer: true })],
        components: [buildSingleControls({ canDouble: false, canSplit: false })],
      });
      return;
    }
    await runDealerAndSettle();
  };

  let processingAction = false;
  // A futó gombnyomás feldolgozása: a lejárat ezt megvárja, hogy pl. egy duplázás tétje ne maradjon ki
  // a kör elszámolásából.
  let pendingAction = Promise.resolve();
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
    let actionDone;
    pendingAction = new Promise((resolve) => { actionDone = resolve; });

    try {
      await btn.deferUpdate();
      const action = btn.customId;
      const activeHand = hands[activeHandIndex];

      if (action === 'bj_split') {
        const eligible = hands.length === 1
          && activeHand.cards.length === 2
          && activeHand.cards[0].value === activeHand.cards[1].value;
        if (!eligible) {
          return;
        }
        try {
          await removeCredits(interaction.guildId, userId, stake);
        } catch (error) {
          await btn.followUp({
            content: 'Nem sikerült levonni a második tétet az osztáshoz.',
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
          return;
        }

        const [cardA, cardB] = activeHand.cards;
        hands = [
          { cards: [cardA, shoe.draw()], stakeAmount: stake, busted: false, active: true },
          { cards: [cardB, shoe.draw()], stakeAmount: stake, busted: false, active: false },
        ];
        activeHandIndex = 0;

        await reply.edit({
          embeds: [renderStateEmbed({ title: 'Blackjack – osztott kéz', color: 0x1565c0, hideDealer: true })],
          components: [buildSingleControls({ canDouble: false, canSplit: false })],
        });
        return;
      }

      if (action === 'bj_hit') {
        activeHand.cards.push(shoe.draw());
        if (handValue(activeHand.cards) > 21) {
          activeHand.busted = true;
          await advanceHandOrFinish();
          return;
        }

        await reply.edit({
          embeds: [renderStateEmbed({ title: 'Blackjack', color: 0x1565c0, hideDealer: true })],
          components: [buildSingleControls({ canDouble: false, canSplit: false })],
        });
        return;
      }

      if (action === 'bj_double') {
        if (hands.length > 1 || activeHand.cards.length !== 2) {
          return;
        }
        try {
          await removeCredits(interaction.guildId, userId, stake);
          activeHand.stakeAmount += stake;
        } catch (error) {
          await btn.followUp({
            content: 'Nem sikerült levonni a duplázáshoz szükséges tétet. Próbáld meg újra kicsit később.',
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
          return;
        }

        activeHand.cards.push(shoe.draw());
        if (handValue(activeHand.cards) > 21) {
          activeHand.busted = true;
        }
        // duplázás után automatikus megállás
        await advanceHandOrFinish();
        return;
      }

      if (action === 'bj_stand') {
        await advanceHandOrFinish();
      }
    } catch (error) {
      console.error(`Blackjack: a gombkezelés hibázott (userId=${userId}): ${error.message}`);
    } finally {
      processingAction = false;
      actionDone();
    }
  });

  collector.on('end', async () => {
    await pendingAction;
    if (!ended) {
      // Lejárt az idő: a bot a játékos helyett megáll és lezárja a kört, így a tét nem tűnik el szó nélkül.
      await runDealerAndSettle({ timedOut: true });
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
      content: await describeDebitFailure(interaction.guildId, challenger.id, stake),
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

  // A kihívó tétje már levonódott: ha a kihívás nem küldhető el, visszajár.
  let reply;
  try {
    await interaction.reply({
      embeds: [challengeEmbed],
      components: [buildChallengeControls({ acceptId, declineId })],
      allowedMentions: { users: [opponent.id], roles: [], parse: [] },
    });
    reply = await interaction.fetchReply();
  } catch (error) {
    console.error(`Blackjack: a kihívás nem küldhető el, a tét visszajár (userId=${challenger.id}): ${error.message}`);
    await interaction.deleteReply().catch(() => {});
    await grantCredits(interaction.guildId, challenger.id, stake, 'pvp kihivas visszaterites');
    return;
  }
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
  const shoe = createShoe();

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
  // A futó gombnyomás feldolgozása: a lejárat ezt megvárja (pl. egy épp elfogadott kihívás tétjét).
  let pendingAction = Promise.resolve();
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
    let actionDone;
    pendingAction = new Promise((resolve) => { actionDone = resolve; });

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
            content: await describeDebitFailure(interaction.guildId, opponent.id, stake),
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
          await reply.edit({
            embeds: [
              new EmbedBuilder()
                .setTitle('Kihívás meghiúsult')
                .setColor(0xef5350)
                .setDescription(`${opponent} tétjét nem sikerült levonni, ezért a párbaj nem indult el. A kihívó tétje visszajárt.`),
            ],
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

        // btn.deferUpdate() már megtörtént fentebb, tehát a Discord-interakció visszaigazolva
        // van - innentől nyugodtan osztunk és rögtön a végleges lapokkal edit()-elünk, nincs
        // szükség külön "kiosztás alatt" villanásra.
        players[0].cards = [shoe.draw(), shoe.draw()];
        players[1].cards = [shoe.draw(), shoe.draw()];
        players[0].natural = isNatural(players[0].cards);
        players[1].natural = isNatural(players[1].cards);
        if (players[0].natural) players[0].stood = true;
        if (players[1].natural) players[1].stood = true;

        // Ha mindkettőjüknek természetes 21-e (blackjack) van osztásból, a kör azonnal
        // eldől; ha csak az egyiknek, ő automatikusan megáll és a másik játssza le a kezét.
        if (players[0].stood && players[1].stood) {
          const result = determinePvpResult(players);
          const statusText = result.result === 'push'
            ? 'Mindkettőtöknek természetes blackjackje volt - döntetlen, a tét visszajár.'
            : `${formatPvpName(result.winner)} természetes blackjacket húzott!`;
          await finishPvp(result, statusText);
          return;
        }

        currentIndex = players[0].natural ? 1 : 0;
        const naturalPlayer = players[0].natural ? players[0] : (players[1].natural ? players[1] : null);

        await reply.edit({
          embeds: [
            buildPvpEmbed({
              title: 'Blackjack párbaj',
              color: 0x1565c0,
              stake,
              players,
              currentPlayerId: players[currentIndex].id,
              currentPlayerName: players[currentIndex].displayName,
              statusText: naturalPlayer
                ? `${formatPvpName(naturalPlayer)} természetes blackjacket húzott és rögtön megáll!`
                : undefined,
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
      currentPlayer.cards.push(shoe.draw());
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
    } catch (error) {
      console.error(`Blackjack: a párbaj gombkezelése hibázott (${error.message})`);
    } finally {
      processingAction = false;
      actionDone();
    }
  });

  collector.on('end', async () => {
    await pendingAction;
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
    .setDescription('Interaktív blackjack kreditért, a bot vagy egy játékos ellen.')
    .addUserOption((option) => option
      .setName('ellenfel')
      .setNameLocalization('hu', 'ellenfél')
      .setDescription('Add meg az ellenfelet. Bot ellen: válaszd a CS2 HUN botot.')
      .setRequired(true))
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

    const opponent = interaction.options.getUser('ellenfel', true);
    const stake = interaction.options.getInteger('kredit', true);
    const botUserId = interaction.client.user?.id ?? null;

    const maxStake = getMaxStake();
    if (stake <= 0 || stake > maxStake) {
      await interaction.reply({
        content: `Érvénytelen tét. Minimum 1, maximum ${formatNumber(maxStake)} kredit.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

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

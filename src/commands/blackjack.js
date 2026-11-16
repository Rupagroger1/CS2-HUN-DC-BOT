// /blackjack – a szerver legnépszerűbb parancsa. 2026-11-16-i teljes körű frissítés (a tulajdonos kérése: „valami brutál
// komoly”):
//   * képes asztal (src/services/blackjackCard.js): valódi kártyalapok, filc asztal, zsetonok, eredmény-csempék;
//   * egy üzeneten több kör: a kör végén „Újra” (ugyanazzal a téttel), ½ tét / 2× tét, Kész – mint a nyerőgépnél;
//   * az osztó lapjai egyenként fordulnak fel (a kifizetés már előtte jóváíródik, így egy leállás sem veszít pénzt);
//   * Tipp gomb (alapstratégia), duplázás osztás után is, lágy kéz kiírása („7/17”), munkamenet-összesítő és sorozat;
//   * a párbaj is képes asztalt kap.
// A pénzügyi szabályok (szorzók, tétkorlát, időkorlát, dupla kattintás elleni zár, visszatérítések) változatlanok.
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
const { renderBlackjackTable } = require('../services/blackjackCard');

const ROUND_TIMEOUT_MS = 45_000;
const SESSION_IDLE_MS = 120_000;
const SESSION_MAX_MS = 30 * 60_000;
const FINAL_STATE_VERIFY_DELAY_MS = 4_000;
const DEALER_STEP_MS = 850;
const GRANT_RETRY_DELAY_MS = 400;
// Ha egyszerre sok asztalon húz az osztó, a köztes képkockákat kihagyjuk (Discord-szerkesztési limit védelme).
const MAX_CONCURRENT_ANIMATIONS = 8;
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

const COLORS = {
  play: 0x1565c0,
  win: 0x00c853,
  push: 0xffc107,
  lose: 0xef5350,
};

let runningAnimations = 0;

function formatNumber(value) {
  return new Intl.NumberFormat('hu-HU', { useGrouping: 'always' }).format(Number(value ?? 0));
}

function formatMultiplier(value) {
  return new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 2 }).format(value);
}

function formatSigned(value) {
  if (value > 0) return `+${formatNumber(value)}`;
  if (value < 0) return `−${formatNumber(Math.abs(value))}`;
  return '±0';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// A blackjack saját tétkorlátja (2026-11-16, a tulajdonos kérése: „a maximum tét lehetne több, mondjuk 100.000”).
// A fej vagy írás és a nyerőgép továbbra is a közös CASINO_MAX_STAKE-et (alap: 25 000) használja.
const DEFAULT_BLACKJACK_MAX_STAKE = 100_000;
function getMaxStake() {
  const parsed = Number.parseInt(process.env.BLACKJACK_MAX_STAKE ?? String(DEFAULT_BLACKJACK_MAX_STAKE), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : Infinity;
}

// Ha a tét nem vonható le: fedezethiánynál az egyenleget is megmutatjuk, különben átmeneti hibát jelzünk.
async function describeDebitFailure(guildId, userId, stake) {
  const balance = await getCreditBalance(guildId, userId).catch(() => null);
  return balance !== null && balance < stake
    ? `Nincs elég egyenleged ehhez a téthez. Egyenleg: **${formatNumber(balance)}** kredit.`
    : 'Nem sikerült levonni a tétet. Próbáld meg újra kicsit később.';
}

// Jóváírás egyszeri újrapróbálással: a nyeremény elvesztése a legrosszabb hiba, hiszen a tét már levonódott.
// Hibánál a konzolra ír, és a hívó becsületes üzenetet mutat (nem állítja, hogy kifizette).
async function grantCredits(guildId, userId, amount, context) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const balance = await addCredits(guildId, userId, amount);
      return { ok: true, balance: Number.isFinite(balance) ? balance : null };
    } catch (error) {
      if (attempt === 2) {
        console.error(`Blackjack: nem sikerült jóváírni ${amount} kreditet (${context}, userId=${userId}): ${error.message}`);
        return { ok: false, balance: null };
      }
      // eslint-disable-next-line no-await-in-loop
      await sleep(GRANT_RETRY_DELAY_MS);
    }
  }
  return { ok: false, balance: null };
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

// --- Pakli és lapértékek ----------------------------------------------------------------------------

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

// Egy valódi, visszatevés nélküli 52 lapos pakli körönként, hogy ne lehessen pl. négy királyt húzni egy kézben. 52 lap
// bőven elég egy körre (osztással együtt is), de az üres pakli elleni védőháló miatt automatikusan újrakeveredik.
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

// { total, soft }: soft = van ász, ami még 11-nek számít (a „lágy” kéz, pl. A+6 = 7 vagy 17).
function handInfo(cards) {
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
  return { total, soft: aces > 0 };
}

function handValue(cards) {
  return handInfo(cards).total;
}

function isNatural(cards) {
  return cards.length === 2 && handValue(cards) === 21;
}

function cardText(card) {
  return card.hidden ? '??' : `${card.label}${card.suit ?? ''}`;
}

function renderCards(cards) {
  if (!cards.length) return '-';
  return cards.map((card) => `\`${cardText(card)}\``).join(' ');
}

// A kép érték-jelvénye: lágy kéznél játék közben mindkét érték („7/17”), túllépésnél „TÚL 24”.
function valueLabel(cards, { showSoft = false } = {}) {
  const { total, soft } = handInfo(cards);
  if (total > 21) return `TÚL ${total}`;
  if (showSoft && soft && total < 21) return `${total - 10}/${total}`;
  return String(total);
}

function valueTone(cards) {
  const total = handValue(cards);
  if (total > 21) return 'bust';
  if (total === 21) return 'gold';
  return 'normal';
}

// --- Alapstratégia (Tipp gomb) -----------------------------------------------------------------------
// Az osztó 17-nél (lágy 17-nél is) megáll, duplázni két lapra lehet (osztás után is), osztani egyszer.

function recommendAction(cards, upCard, { canDouble, canSplit }) {
  const up = upCard.value;
  const { total, soft } = handInfo(cards);
  if (canSplit && cards.length === 2 && cards[0].value === cards[1].value) {
    const pair = cards[0].value;
    const split = pair === 11
      || pair === 8
      || (pair === 9 && ![7, 10, 11].includes(up))
      || ((pair === 2 || pair === 3 || pair === 7) && up <= 7)
      || (pair === 6 && up <= 6)
      || (pair === 4 && (up === 5 || up === 6));
    if (split) return 'split';
  }
  if (soft) {
    if (total >= 19) return 'stand';
    if (total === 18) {
      if (up >= 3 && up <= 6) return canDouble ? 'double' : 'stand';
      return up <= 8 ? 'stand' : 'hit';
    }
    if (total === 17) return canDouble && up >= 3 && up <= 6 ? 'double' : 'hit';
    if (total >= 15) return canDouble && up >= 4 && up <= 6 ? 'double' : 'hit';
    if (total >= 13) return canDouble && up >= 5 && up <= 6 ? 'double' : 'hit';
    return 'hit';
  }
  if (total >= 17) return 'stand';
  if (total >= 13) return up <= 6 ? 'stand' : 'hit';
  if (total === 12) return up >= 4 && up <= 6 ? 'stand' : 'hit';
  if (total === 11) return canDouble && up !== 11 ? 'double' : 'hit';
  if (total === 10) return canDouble && up <= 9 ? 'double' : 'hit';
  if (total === 9) return canDouble && up >= 3 && up <= 6 ? 'double' : 'hit';
  return 'hit';
}

const ACTION_ADVICE = {
  hit: 'Húzz!',
  stand: 'Állj meg!',
  double: 'Duplázz!',
  split: 'Oszd szét!',
};

function describeHand(cards, canSplit) {
  const { total, soft } = handInfo(cards);
  if (canSplit && cards.length === 2) {
    return cards[0].label === 'A' ? 'ász-pár' : `${cards[0].value}-es pár`;
  }
  return `${soft ? 'lágy' : 'kemény'} ${total}`;
}

// --- Gombok ------------------------------------------------------------------------------------------

function canDoubleHand(session, round) {
  const hand = round.hands[round.activeIndex];
  return Boolean(hand) && hand.cards.length === 2 && !hand.doubled && !hand.busted
    && (session.balance === null || session.balance >= hand.baseStake);
}

function canSplitHand(session, round) {
  const hand = round.hands[round.activeIndex];
  return round.hands.length === 1 && hand.cards.length === 2 && !hand.doubled
    && hand.cards[0].value === hand.cards[1].value
    && (session.balance === null || session.balance >= hand.baseStake);
}

function buildPlayButtons(session, round) {
  const id = session.id;
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`bj:${id}:hit`).setLabel('Húzok').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`bj:${id}:stand`).setLabel('Megállok').setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`bj:${id}:double`)
      .setLabel('Duplázok')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!canDoubleHand(session, round)),
  );
  if (canSplitHand(session, round)) {
    row.addComponents(new ButtonBuilder().setCustomId(`bj:${id}:split`).setLabel('Osztok').setStyle(ButtonStyle.Secondary));
  }
  row.addComponents(new ButtonBuilder().setCustomId(`bj:${id}:tip`).setLabel('Tipp').setEmoji('💡').setStyle(ButtonStyle.Secondary));
  return row;
}

function computeStakeSteps(session) {
  const maxStake = getMaxStake();
  const half = Math.max(1, Math.floor(session.stake / 2));
  const doubled = Math.min(maxStake, session.stake * 2);
  return {
    half,
    doubled,
    canHalf: half < session.stake,
    canDouble: doubled > session.stake && (session.balance === null || doubled <= session.balance),
  };
}

function buildNextButtons(session) {
  const id = session.id;
  const steps = computeStakeSteps(session);
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`bj:${id}:again`)
      .setLabel(`Újra · ${formatNumber(session.stake)}`)
      .setEmoji('🔁')
      .setStyle(ButtonStyle.Success)
      .setDisabled(session.balance !== null && session.balance < session.stake),
    new ButtonBuilder().setCustomId(`bj:${id}:half`).setLabel('½ tét').setStyle(ButtonStyle.Secondary).setDisabled(!steps.canHalf),
    new ButtonBuilder().setCustomId(`bj:${id}:stake2x`).setLabel('2× tét').setStyle(ButtonStyle.Secondary).setDisabled(!steps.canDouble),
    new ButtonBuilder().setCustomId(`bj:${id}:rules`).setLabel('Szabályok').setEmoji('📋').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bj:${id}:done`).setLabel('Kész').setStyle(ButtonStyle.Secondary),
  );
}

function buildRulesEmbed() {
  const maxStake = getMaxStake();
  return new EmbedBuilder()
    .setTitle('Blackjack · szabályok')
    .setColor(COLORS.play)
    .setDescription('A cél: a lapjaid összege legyen közelebb a 21-hez, mint az osztóé, de ne lépd túl. A képes lapok 10-et érnek, az ász 1-et vagy 11-et. Minden kör friss, megkevert 52 lapos paklival megy.')
    .addFields(
      {
        name: 'Kifizetések (a tét többszöröse)',
        value: [
          `Természetes blackjack (21 az első két lapból): **${formatMultiplier(BLACKJACK_NATURAL_PAYOUT_MULTIPLIER)}×**`,
          `Győzelem: **${formatMultiplier(BLACKJACK_WIN_PAYOUT_MULTIPLIER)}×**`,
          'Döntetlen: a tét visszajár · Vereség vagy túllépés: 0',
        ].join('\n'),
        inline: false,
      },
      {
        name: 'Lépések',
        value: [
          '**Húzok** – még egy lap · **Megállok** – az osztó jön',
          '**Duplázok** – a tét duplája, pontosan egy lap, utána megállsz (osztás után is)',
          '**Osztok** – egyforma értékű pár két külön kézre, kezenként a tettel',
          '**💡 Tipp** – mit javasol az alapstratégia (csak neked látszik)',
        ].join('\n'),
        inline: false,
      },
      {
        name: 'Tudnivalók',
        value: [
          'Az osztó 16-ig húz, 17-nél (lágy 17-nél is) megáll.',
          'Ha az osztásból bárkinek blackjackje van, a kör azonnal eldől.',
          `${Math.floor(ROUND_TIMEOUT_MS / 1000)} mp tétlenség után a bot helyetted megáll.`,
          `Tét: 1 – ${Number.isFinite(maxStake) ? formatNumber(maxStake) : '∞'} kredit.`,
        ].join('\n'),
        inline: false,
      },
    );
}

// --- Egyszemélyes kör: megjelenítés ----------------------------------------------------------------

const OUTCOMES = {
  natural: { alt: 'Blackjack! Természetes 21', image: 'BLACKJACK!', tone: 'natural', color: COLORS.win },
  'natural-push': { alt: 'Push - mindkettőtöknek természetes 21-e volt', image: 'DÖNTETLEN', tone: 'push', color: COLORS.push },
  'dealer-natural': { alt: 'A bot természetes 21-et húzott', image: 'OSZTÓ: BLACKJACK', tone: 'lose', color: COLORS.lose },
  win: { alt: 'Nyertél!', image: 'NYERTÉL', tone: 'win', color: COLORS.win },
  push: { alt: 'Push (döntetlen)', image: 'DÖNTETLEN', tone: 'push', color: COLORS.push },
  bust: { alt: 'Túllépted a 21-et', image: 'TÚLLÉPTED', tone: 'lose', color: COLORS.lose },
  lose: { alt: 'Vesztettél', image: 'VESZTETTÉL', tone: 'lose', color: COLORS.lose },
};

const HAND_RESULT = {
  natural: { label: 'Blackjack', tone: 'natural' },
  win: { label: 'Nyert', tone: 'win' },
  push: { label: 'Push', tone: 'push' },
  lose: { label: 'Vesztett', tone: 'lose' },
  bust: { label: 'Túllépte', tone: 'bust' },
};

function feltText() {
  return `BLACKJACK ×${formatMultiplier(BLACKJACK_NATURAL_PAYOUT_MULTIPLIER)} · NYERÉS ×${formatMultiplier(BLACKJACK_WIN_PAYOUT_MULTIPLIER)} · AZ OSZTÓ 17-NÉL MEGÁLL`;
}

function stakedTotal(round) {
  return round.hands.reduce((sum, hand) => sum + hand.stakeAmount, 0);
}

// A kép állapotai: 'play' (a játékos lép, az osztó második lapja rejtett), 'dealer' (az osztó lapjai fordulnak, az első
// `dealerShown` látszik) és 'done' (végeredmény, view.result-tal).
function visibleDealerCards(round, view) {
  if (view.phase === 'play') return [round.dealerCards[0], { hidden: true }];
  if (view.phase === 'dealer') return round.dealerCards.slice(0, Math.max(2, view.dealerShown ?? 2));
  return round.dealerCards;
}

// Az osztó animációja alatt a kör előtti állás látszik (a kifizetés addigra már jóváíródott, de a játékos még nem
// láthatja, hogy nyert-e); a végeredmény a friss számokat mutatja.
function shownStats(session, view) {
  return view.snapshot ?? { balance: session.balance, net: session.net, streak: session.streak };
}

function sessionInfo(session, stats = session) {
  const parts = [`${session.roundNo}. kör`];
  if (stats.net !== 0) parts.push(`nettó ${formatSigned(stats.net)}`);
  if (stats.streak >= 2) parts.push(`${stats.streak} nyerés sorban`);
  return parts.join(' · ');
}

function buildSingleScene(session, round, view) {
  const done = view.phase === 'done';
  const result = view.result;
  const dealerCards = visibleDealerCards(round, view);
  const dealerKnown = dealerCards.filter((card) => !card.hidden);
  const multiHand = round.hands.length > 1;
  const staked = stakedTotal(round);

  let title = 'TE JÖSSZ';
  let tone = 'play';
  if (view.phase === 'dealer') {
    title = view.pendingOutcome ? OUTCOMES[view.pendingOutcome].image : 'AZ OSZTÓ LAPJAI';
    tone = view.pendingOutcome ? OUTCOMES[view.pendingOutcome].tone : 'dealer';
  } else if (done) {
    title = result.outcome.image;
    tone = result.outcome.tone;
  } else if (multiHand) {
    title = `${round.activeIndex + 1}. KÉZ`;
  }

  const hands = round.hands.map((hand, index) => {
    let resultPill = null;
    if (done && hand.result) {
      const meta = HAND_RESULT[hand.result];
      const gain = hand.payout > 0 && hand.result !== 'push' ? ` +${formatNumber(hand.payout)}` : '';
      resultPill = { text: `${meta.label.toUpperCase()}${multiHand ? '' : gain}`, tone: meta.tone };
    }
    return {
      cards: hand.cards,
      valueText: valueLabel(hand.cards, { showSoft: view.phase === 'play' }),
      valueTone: valueTone(hand.cards),
      active: view.phase === 'play' && index === round.activeIndex,
      chips: { amount: hand.stakeAmount, count: hand.doubled ? 2 : 1 },
      result: resultPill,
    };
  });

  let payoutTile;
  if (!done) {
    payoutTile = { label: 'KIFIZETÉS', value: '–', sub: view.phase === 'dealer' ? 'mindjárt…' : 'a kör végén', valueColor: 'rgba(214, 224, 242, 0.55)' };
  } else if (result.payoutFailed) {
    payoutTile = { label: 'KIFIZETÉS', value: 'HIBA', sub: 'szólj egy adminnak', valueColor: '#fdb4b4' };
  } else if (result.totalPayout > 0) {
    const multiple = result.totalPayout / Math.max(1, staked);
    const profit = result.totalPayout > staked;
    payoutTile = {
      label: 'KIFIZETÉS',
      value: `+${formatNumber(result.totalPayout)}`,
      sub: result.totalPayout === staked ? 'a tét visszajár' : `${formatMultiplier(result.multiple ?? Math.round(multiple * 100) / 100)}× a tét`,
      valueColor: profit ? '#ffd166' : '#d6deeb',
      highlight: profit,
    };
  } else {
    payoutTile = { label: 'KIFIZETÉS', value: '0', sub: 'nincs kifizetés', valueColor: 'rgba(214, 224, 242, 0.7)' };
  }

  let stakeSub = 'kredit';
  if (multiHand) stakeSub = `${round.hands.length} kéz`;
  else if (round.hands[0].doubled) stakeSub = 'duplázva';

  return {
    title,
    tone,
    heading: 'BLACKJACK',
    player: session.playerName,
    info: sessionInfo(session, shownStats(session, view)),
    feltText: feltText(),
    seed: session.roundNo,
    top: {
      label: 'OSZTÓ',
      hands: [{
        cards: dealerCards,
        valueText: view.phase === 'play' ? valueLabel(dealerKnown, { showSoft: true }) : valueLabel(dealerCards),
        valueTone: view.phase === 'play' ? 'normal' : valueTone(dealerCards),
      }],
    },
    bottom: { label: 'TE', hands },
    tiles: [
      { label: 'TÉT', value: formatNumber(staked), sub: stakeSub },
      payoutTile,
      {
        label: 'EGYENLEG',
        value: shownStats(session, view).balance === null ? '–' : formatNumber(shownStats(session, view).balance),
        sub: 'kredit',
      },
    ],
  };
}

// A kép szöveges leírása (alt-szöveg): képernyőolvasónak és a próbáknak is ez a „szöveges nézet”.
function buildSingleAlt(session, round, view) {
  const dealerCards = visibleDealerCards(round, view);
  const known = dealerCards.filter((card) => !card.hidden);
  const status = view.phase === 'play'
    ? 'Te jössz'
    : view.phase === 'dealer'
      ? (view.pendingOutcome ? OUTCOMES[view.pendingOutcome].alt : 'Az osztó lapjai')
      : view.result.outcome.alt;
  const parts = ['Blackjack', status];
  if (round.hands.length === 1) {
    const hand = round.hands[0];
    parts.push(`Te: ${handValue(hand.cards)} [${hand.cards.map(cardText).join(' ')}]`);
  } else {
    round.hands.forEach((hand, index) => {
      const marker = view.phase === 'play' && index === round.activeIndex ? ' ▶' : '';
      const state = view.phase === 'done' && hand.result ? ` (${HAND_RESULT[hand.result].label})` : '';
      parts.push(`${index + 1}. kéz${marker}${state}: ${handValue(hand.cards)} [${hand.cards.map(cardText).join(' ')}]`);
    });
  }
  const dealerValue = view.phase === 'play' ? `${handValue(known)}+?` : String(handValue(dealerCards));
  parts.push(`Osztó: ${dealerValue} [${dealerCards.map(cardText).join(' ')}]`);
  parts.push(`Tét: ${formatNumber(stakedTotal(round))}${round.hands.length > 1 ? ' (2 kéz)' : ''}`);
  if (view.phase === 'done') {
    parts.push(`Kifizetés: ${view.result.payoutFailed ? 'HIBA' : formatNumber(view.result.totalPayout)}`);
  } else {
    parts.push('Kifizetés: –');
  }
  const { balance } = shownStats(session, view);
  parts.push(`Egyenleg: ${balance === null ? '–' : formatNumber(balance)}`);
  return parts.join(' | ');
}

function buildSingleContent(round, view) {
  if (view.phase === 'play') {
    const deadline = Math.floor(round.deadline / 1000);
    const hand = round.hands.length > 1 ? ` (${round.activeIndex + 1}. kéz)` : '';
    return `🃏 Te jössz${hand}! Lépj <t:${deadline}:R>, különben a bot megáll helyetted.`;
  }
  if (view.phase === 'done') {
    const lines = [];
    if (view.timedOut) lines.push('⏱️ Lejárt az idő, ezért a bot helyetted megállt.');
    if (view.result.payoutFailed) lines.push('⚠️ Hiba történt a jóváírásnál - jelezd egy adminnak!');
    return lines.join('\n');
  }
  return '';
}

// Tartalék, ha a kép nem rajzolható: a régi, szöveges asztal, hogy a játék így is menjen.
function buildSingleFallbackEmbed(session, round, view) {
  const done = view.phase === 'done';
  const outcome = done ? view.result.outcome : (view.pendingOutcome ? OUTCOMES[view.pendingOutcome] : null);
  const dealerCards = visibleDealerCards(round, view);
  const embed = new EmbedBuilder()
    .setTitle(outcome ? outcome.alt : (round.hands.length > 1 ? 'Blackjack – osztott kéz' : 'Blackjack'))
    .setColor(outcome ? outcome.color : COLORS.play);
  let payoutText = 'A kör végén frissül';
  if (done) {
    payoutText = view.result.payoutFailed
      ? '⚠️ Hiba történt a jóváírásnál - jelezd egy adminnak!'
      : (view.result.totalPayout > 0 ? `**${formatNumber(view.result.totalPayout)}** kredit` : 'Nincs kifizetés');
  }
  embed.addFields(
    { name: 'Tét', value: `${formatNumber(stakedTotal(round))} kredit${round.hands.length > 1 ? ' (2 kéz)' : ''}`, inline: true },
    { name: 'Kifizetés', value: payoutText, inline: true },
    { name: 'Új egyenleg', value: done && session.balance !== null ? `${formatNumber(session.balance)} kredit` : 'A kör végén frissül', inline: true },
  );
  if (round.hands.length > 1) {
    round.hands.forEach((hand, index) => {
      const marker = view.phase === 'play' && index === round.activeIndex ? ' ▶' : (done && hand.result ? ` — ${HAND_RESULT[hand.result].label}` : '');
      embed.addFields({ name: `${index + 1}. kéz (${handValue(hand.cards)})${marker}`, value: renderCards(hand.cards), inline: false });
    });
  } else {
    embed.addFields({ name: `Te (${handValue(round.hands[0].cards)})`, value: renderCards(round.hands[0].cards), inline: false });
  }
  const dealerValue = view.phase === 'play' ? 'rejtett' : handValue(dealerCards);
  embed.addFields({ name: `Bot (${dealerValue})`, value: renderCards(dealerCards), inline: false });
  return embed;
}

function singleComponents(session, round, view) {
  if (view.phase === 'play') return [buildPlayButtons(session, round)];
  if (view.phase === 'done' && !session.ended) return [buildNextButtons(session)];
  return [];
}

// Egy képkocka csomagja. Hibánál (pl. hiányzó betű, vászon-hiba) a szöveges tartalékra vált.
async function buildSinglePayload(session, round, view) {
  const components = singleComponents(session, round, view);
  const content = buildSingleContent(round, view);
  const alt = buildSingleAlt(session, round, view);
  session.frameNo += 1;
  const name = `blackjack-${session.roundNo}-${session.frameNo}.png`;
  try {
    const image = await renderBlackjackTable(buildSingleScene(session, round, view));
    const attachment = new AttachmentBuilder(image, { name, description: alt.slice(0, 1000) });
    return {
      payload: { content, embeds: [], files: [attachment], components, allowedMentions: { parse: [] } },
      name,
    };
  } catch (error) {
    console.error(`Blackjack: az asztal nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    return {
      payload: { content, embeds: [buildSingleFallbackEmbed(session, round, view)], files: [], components, allowedMentions: { parse: [] } },
      name: null,
    };
  }
}

// Szerkesztéshez: a régi képet le kell cserélni (`attachments: []`). A discord.js ezt a tömböt módosítja, ezért minden
// szerkesztés friss tömböt kap – így egy újrapróbálás sem duplázhatja meg a mellékletet.
function toEditPayload(built) {
  return { ...built.payload, attachments: [] };
}

// A kör végeredménye a legfontosabb szerkesztés: ha elveszik, a játékos a félkész állapotot látja, pedig a kreditet már
// megkapta (2026-09-27-én 25 körből 3-szor fordult elő, hiba nélkül). Ezért hibánál újrapróbáljuk, és pár másodperc
// múlva visszaolvassuk az üzenetet: ha nem a végeredmény látszik (és közben nem indult új kör), újra kiírjuk.
async function publishFinalState(session, built, roundNo) {
  const { message } = session;
  try {
    await message.edit(toEditPayload(built));
  } catch (error) {
    console.warn(`Blackjack: a végeredmény kiírása nem sikerült (${message.id}), újrapróbálom: ${error.message}`);
    try {
      await message.edit(toEditPayload(built));
    } catch (retryError) {
      console.error(`Blackjack: a végeredményt nem sikerült kiírni (${message.id}): ${retryError.message}`);
      return;
    }
  }

  if (!built.name) return;
  const timer = setTimeout(async () => {
    if (session.roundNo !== roundNo || session.round?.phase !== 'done') return;
    const current = await message.channel?.messages.fetch({ message: message.id, force: true }).catch(() => null);
    if (!current || current.attachments?.first?.()?.name === built.name) return;
    if (session.roundNo !== roundNo || session.round?.phase !== 'done') return;
    console.warn(`Blackjack: a végeredmény helyett más látszik (${message.id}), újra kiírom.`);
    // A gombok a mostani állapotból (pl. közben átállított tét), a kép a végeredményből.
    const payload = { ...toEditPayload(built), components: session.ended ? [] : [buildNextButtons(session)] };
    await message.edit(payload).catch((error) => {
      console.error(`Blackjack: a végeredmény újbóli kiírása nem sikerült (${message.id}): ${error.message}`);
    });
  }, FINAL_STATE_VERIFY_DELAY_MS);
  timer.unref?.();
}

// --- Egyszemélyes kör: játékmenet --------------------------------------------------------------------

function dealRound(session, stake) {
  const shoe = createShoe();
  session.roundNo += 1;
  // Osztás sorrendje mint az asztalnál: játékos, osztó, játékos, osztó.
  const first = shoe.draw();
  const dealerUp = shoe.draw();
  const second = shoe.draw();
  const dealerHole = shoe.draw();
  const round = {
    no: session.roundNo,
    shoe,
    stake,
    dealerCards: [dealerUp, dealerHole],
    hands: [{ cards: [first, second], stakeAmount: stake, baseStake: stake, busted: false, doubled: false }],
    activeIndex: 0,
    phase: 'play',
    deadline: Date.now() + ROUND_TIMEOUT_MS,
    timer: null,
    natural: null,
  };
  // Vegasi „peek” szabály: ha az osztásból bárkinek természetes 21-e (blackjack) van, a kör azonnal lezárul – a játékos
  // nem húzhat/duplázhat/oszthat egy már eldőlt kézre.
  const playerNatural = isNatural(round.hands[0].cards);
  const dealerNatural = isNatural(round.dealerCards);
  if (playerNatural || dealerNatural) {
    round.phase = 'natural';
    round.natural = playerNatural && dealerNatural ? 'natural-push' : (playerNatural ? 'natural' : 'dealer-natural');
  }
  session.round = round;
  return round;
}

function initialView(round) {
  return round.phase === 'natural'
    ? { phase: 'dealer', dealerShown: 2, pendingOutcome: round.natural }
    : { phase: 'play' };
}

function scoreHands(round) {
  const dealerValue = handValue(round.dealerCards);
  for (const hand of round.hands) {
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
  }
}

function scoreNatural(round) {
  const hand = round.hands[0];
  if (round.natural === 'natural') {
    hand.result = 'natural';
    hand.payout = Math.floor(hand.stakeAmount * BLACKJACK_NATURAL_PAYOUT_MULTIPLIER);
  } else if (round.natural === 'natural-push') {
    hand.result = 'push';
    hand.payout = hand.stakeAmount;
  } else {
    hand.result = 'lose';
    hand.payout = 0;
  }
}

function roundOutcome(round, totalPayout) {
  if (round.natural) return OUTCOMES[round.natural];
  if (round.hands.length === 1) return OUTCOMES[round.hands[0].result];
  const staked = stakedTotal(round);
  if (totalPayout > staked) return OUTCOMES.win;
  if (totalPayout === staked) return OUTCOMES.push;
  return OUTCOMES.lose;
}

// Az osztó lapjai egyenként fordulnak fel. A pénz ekkor már jóvá van írva, ez csak megjelenítés; ha sok asztal
// animál egyszerre, kimarad.
async function animateDealer(session, round, snapshot) {
  if (runningAnimations >= MAX_CONCURRENT_ANIMATIONS) return;
  runningAnimations += 1;
  try {
    for (let shown = 2; shown <= round.dealerCards.length; shown += 1) {
      // eslint-disable-next-line no-await-in-loop
      const [built] = await Promise.all([
        buildSinglePayload(session, round, { phase: 'dealer', dealerShown: shown, snapshot }),
        shown === 2 ? Promise.resolve() : sleep(DEALER_STEP_MS),
      ]);
      // eslint-disable-next-line no-await-in-loop
      await session.message.edit(toEditPayload(built)).catch((error) => {
        console.warn(`Blackjack: az osztó lapjának kiírása nem sikerült (${session.message.id}): ${error.message}`);
      });
    }
    await sleep(DEALER_STEP_MS);
  } finally {
    runningAnimations = Math.max(0, runningAnimations - 1);
  }
}

// A kör lezárása: az osztó húz, elszámolás, jóváírás, animáció, végeredmény. Egyszer fut le körönként.
async function settleRound(session, round, { timedOut = false } = {}) {
  if (round.phase !== 'play' && round.phase !== 'natural') return;
  const wasNatural = round.phase === 'natural';
  round.phase = 'dealer';
  clearTimeout(round.timer);

  if (wasNatural) {
    scoreNatural(round);
  } else {
    if (round.hands.some((hand) => !hand.busted)) {
      while (handValue(round.dealerCards) < 17) {
        round.dealerCards.push(round.shoe.draw());
      }
    }
    scoreHands(round);
  }

  const staked = stakedTotal(round);
  const totalPayout = round.hands.reduce((sum, hand) => sum + hand.payout, 0);
  const snapshot = { balance: session.balance, net: session.net, streak: session.streak };
  let payoutFailed = false;
  let balance = null;
  if (totalPayout > 0) {
    const granted = await grantCredits(session.guildId, session.userId, totalPayout, wasNatural ? 'single-player natural' : 'single-player kifizetes');
    payoutFailed = !granted.ok;
    balance = granted.balance;
  }
  if (balance === null) {
    balance = await getCreditBalance(session.guildId, session.userId).catch(() => null);
  }
  if (balance !== null) session.balance = balance;

  const paid = payoutFailed ? 0 : totalPayout;
  session.net += paid - staked;
  if (paid > staked) session.streak += 1;
  else if (paid < staked) session.streak = 0;

  // Animáció csak akkor, ha az osztónak volt mit felfednie (ha minden kéz túllépett, rögtön az eredmény jön).
  if (!wasNatural && round.hands.some((hand) => !hand.busted)) {
    await animateDealer(session, round, snapshot);
  }

  round.phase = 'done';
  const view = {
    phase: 'done',
    timedOut,
    result: {
      outcome: roundOutcome(round, totalPayout),
      totalPayout,
      payoutFailed,
      // Egy kéznél a szabály szerinti szorzó (a lefelé kerekített kredit miatt a hányados pl. 2,04 lehetne).
      multiple: round.hands.length === 1
        ? ({ win: BLACKJACK_WIN_PAYOUT_MULTIPLIER, natural: BLACKJACK_NATURAL_PAYOUT_MULTIPLIER }[round.hands[0].result] ?? null)
        : null,
    },
  };
  const built = await buildSinglePayload(session, round, view);
  await publishFinalState(session, built, round.no);
}

// Egy kiosztott kör indítása, miután az első képe kint van: azonnal eldőlt körnél elszámolás, különben a lejárat.
async function beginRound(session, round) {
  if (round.phase === 'natural') {
    await settleRound(session, round);
    return;
  }
  round.timer = setTimeout(() => {
    // Lejárt az idő: a bot a játékos helyett megáll. A futó gombnyomást megvárjuk (pl. egy duplázás tétje ne
    // maradjon ki az elszámolásból).
    session.timerRun = (async () => {
      await session.pendingAction;
      if (session.round === round && round.phase === 'play') {
        await settleRound(session, round, { timedOut: true });
      }
    })().catch((error) => {
      console.error(`Blackjack: a lejárt kör lezárása hibázott (userId=${session.userId}): ${error.message}`);
    });
  }, ROUND_TIMEOUT_MS);
}

async function refreshPlayFrame(session, round) {
  const built = await buildSinglePayload(session, round, { phase: 'play' });
  await session.message.edit(toEditPayload(built));
}

// A következő kéz jön (osztás után), vagy ha nincs több, az osztó.
async function advanceHandOrSettle(session, round) {
  if (round.activeIndex < round.hands.length - 1) {
    round.activeIndex += 1;
    await refreshPlayFrame(session, round);
    return;
  }
  await settleRound(session, round);
}

async function handlePlayAction(session, round, action, btn) {
  const hand = round.hands[round.activeIndex];

  if (action === 'split') {
    if (!canSplitHand({ balance: null }, round)) return;
    try {
      session.balance = await removeCredits(session.guildId, session.userId, hand.baseStake);
    } catch (error) {
      await btn.followUp({ content: 'Nem sikerült levonni a második tétet az osztáshoz.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }
    const [cardA, cardB] = hand.cards;
    round.hands = [
      { cards: [cardA, round.shoe.draw()], stakeAmount: hand.baseStake, baseStake: hand.baseStake, busted: false, doubled: false },
      { cards: [cardB, round.shoe.draw()], stakeAmount: hand.baseStake, baseStake: hand.baseStake, busted: false, doubled: false },
    ];
    round.activeIndex = 0;
    await refreshPlayFrame(session, round);
    return;
  }

  if (action === 'hit') {
    hand.cards.push(round.shoe.draw());
    const value = handValue(hand.cards);
    if (value > 21) {
      hand.busted = true;
      await advanceHandOrSettle(session, round);
      return;
    }
    // 21-nél nincs mit tovább húzni: a kéz automatikusan megáll.
    if (value === 21) {
      await advanceHandOrSettle(session, round);
      return;
    }
    await refreshPlayFrame(session, round);
    return;
  }

  if (action === 'double') {
    if (hand.cards.length !== 2 || hand.doubled) return;
    try {
      session.balance = await removeCredits(session.guildId, session.userId, hand.baseStake);
      hand.stakeAmount += hand.baseStake;
      hand.doubled = true;
    } catch (error) {
      await btn.followUp({
        content: await describeDebitFailure(session.guildId, session.userId, hand.baseStake),
        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
      return;
    }
    hand.cards.push(round.shoe.draw());
    if (handValue(hand.cards) > 21) {
      hand.busted = true;
    }
    // Duplázás után automatikus megállás.
    await advanceHandOrSettle(session, round);
    return;
  }

  if (action === 'stand') {
    await advanceHandOrSettle(session, round);
  }
}

async function startNextRound(session, btn) {
  const stake = session.stake;
  try {
    session.balance = await removeCredits(session.guildId, session.userId, stake);
  } catch (error) {
    await btn.followUp({
      content: await describeDebitFailure(session.guildId, session.userId, stake),
      flags: MessageFlags.Ephemeral,
    }).catch(() => {});
    const balance = await getCreditBalance(session.guildId, session.userId).catch(() => null);
    if (balance !== null) session.balance = balance;
    await session.message.edit({ components: [buildNextButtons(session)] }).catch(() => {});
    return;
  }
  const round = dealRound(session, stake);
  const built = await buildSinglePayload(session, round, initialView(round));
  // Ha a kép nem kerül ki, a kör ettől még él: a lejárat lezárja, a tét tehát nem veszhet el.
  await session.message.edit(toEditPayload(built)).catch((error) => {
    console.warn(`Blackjack: az új kör kiírása nem sikerült (${session.message.id}): ${error.message}`);
  });
  await beginRound(session, round);
}

function tipMessage(session, round) {
  const hand = round.hands[round.activeIndex];
  const canSplit = canSplitHand(session, round);
  const action = recommendAction(hand.cards, round.dealerCards[0], { canDouble: canDoubleHand(session, round), canSplit });
  const up = round.dealerCards[0];
  return `💡 **Tipp: ${ACTION_ADVICE[action]}** – ${describeHand(hand.cards, canSplit && action === 'split')} az osztó ${up.label}${up.suit} lapja ellen.\n-# Az alapstratégia szerint: hosszú távon ez a legjobb lépés, de egy körre nincs garancia.`;
}

async function startSinglePlayer(interaction, stake) {
  const { guildId } = interaction;
  const userId = interaction.user.id;

  let balance;
  try {
    balance = await removeCredits(guildId, userId, stake);
  } catch (error) {
    await interaction.reply({
      content: await describeDebitFailure(guildId, userId, stake),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const session = {
    id: interaction.id,
    guildId,
    userId,
    playerName: interaction.member?.displayName ?? interaction.user.globalName ?? interaction.user.username ?? 'Játékos',
    stake,
    balance: Number.isFinite(balance) ? balance : null,
    roundNo: 0,
    frameNo: 0,
    net: 0,
    streak: 0,
    ended: false,
    message: null,
    round: null,
    pendingAction: Promise.resolve(),
    timerRun: Promise.resolve(),
  };

  // A kártyák kiosztása és a kép tisztán helyi munka (nincs benne DB-hívás), ezért még az első válasz előtt megtörténhet.
  // A jóváírással járó DB-hívások csak az első válasz UTÁN indulnak, hogy a Discord 3 másodperces határidejét tartsuk.
  const round = dealRound(session, stake);
  try {
    const built = await buildSinglePayload(session, round, initialView(round));
    await interaction.reply(built.payload);
    session.message = await interaction.fetchReply();
  } catch (error) {
    // A tét már levonódott: ha a kör üzenete nem küldhető el (pl. egy lassú adatbázis miatt lejárt a Discord
    // 3 másodperces határideje), a tét visszajár, nem tűnik el szó nélkül.
    console.error(`Blackjack: a kör üzenete nem küldhető el, a tét visszajár (userId=${userId}): ${error.message}`);
    round.phase = 'done';
    await interaction.deleteReply().catch(() => {});
    await grantCredits(guildId, userId, stake, 'single-player visszaterites');
    return;
  }

  const collector = session.message.createMessageComponentCollector({
    idle: SESSION_IDLE_MS,
    time: SESSION_MAX_MS,
    filter: (i) => i.customId.startsWith(`bj:${session.id}:`),
  });

  let processingAction = false;
  collector.on('collect', async (btn) => {
    try {
      if (btn.user.id !== userId) {
        await btn.reply({ content: 'Ez nem a te asztalod. Saját kört a /blackjack paranccsal indíthatsz.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      const action = btn.customId.split(':')[2];
      const current = session.round;

      if (action === 'rules') {
        await btn.reply({ embeds: [buildRulesEmbed()], flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      if (action === 'tip') {
        const content = current && current.phase === 'play' ? tipMessage(session, current) : 'A kör már lezárult.';
        await btn.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      if (session.ended) {
        await btn.reply({ content: 'Ez az asztal már lezárult. Indíts újat a /blackjack paranccsal.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      // Szinkron zár minden await előtt: egy gyors dupla kattintás két 'collect' eseményt is küldhet, mielőtt az első
      // (pl. a duplázás levonása) lefutna. A zár ezt a dupla levonás-ablakot zárja be.
      if (processingAction) {
        await btn.reply({ content: 'Egy művelet már folyamatban van, várj egy pillanatot.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }

      const playAction = ['hit', 'stand', 'double', 'split'].includes(action);
      if (playAction && (!current || current.phase !== 'play')) {
        await btn.reply({ content: 'A kör már lezárult.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      if (!playAction && current && current.phase !== 'done') {
        await btn.reply({ content: 'Előbb fejezd be ezt a kört.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }

      if (action === 'half' || action === 'stake2x') {
        const steps = computeStakeSteps(session);
        session.stake = action === 'half' ? steps.half : steps.doubled;
        await btn.update({ components: [buildNextButtons(session)] }).catch(() => {});
        return;
      }
      if (action === 'done') {
        session.ended = true;
        await btn.update({ components: [] }).catch(() => {});
        collector.stop('done');
        return;
      }

      processingAction = true;
      let actionDone;
      session.pendingAction = new Promise((resolve) => { actionDone = resolve; });
      try {
        await btn.deferUpdate();
        if (playAction) {
          await handlePlayAction(session, current, action, btn);
        } else if (action === 'again') {
          await startNextRound(session, btn);
        }
      } finally {
        processingAction = false;
        actionDone();
      }
    } catch (error) {
      console.error(`Blackjack: a gombkezelés hibázott (userId=${userId}): ${error.message}`);
    }
  });

  collector.on('end', async (collected, reason) => {
    session.ended = true;
    try {
      await session.pendingAction;
      await session.timerRun;
      const current = session.round;
      if (current && current.phase === 'play') {
        // Az asztal lezárul (pl. a 30 perces korlát) egy futó kör közben: a bot megáll a játékos helyett.
        await settleRound(session, current, { timedOut: true });
        return;
      }
      if (reason !== 'done' && reason !== 'messageDelete') {
        await session.message.edit({ components: [] }).catch(() => {});
      }
    } catch (error) {
      console.error(`Blackjack: az asztal lezárása hibázott (userId=${userId}): ${error.message}`);
    }
  });

  await beginRound(session, round);
}

// --- Párbaj ------------------------------------------------------------------------------------------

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

function formatPvpName(player) {
  if (!player) {
    return 'Ismeretlen játékos';
  }
  return player.displayName ?? player.mention ?? `Felhasználó ${player.id}`;
}

function formatPvpPlayerLabel(player) {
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

// Tartalék, ha a kép nem rajzolható.
function buildPvpFallbackEmbed({ title, color, stake, players, currentName, statusText }) {
  return new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .setDescription(statusText || null)
    .addFields(
      { name: 'Tét fejenként', value: `${formatNumber(stake)} kredit`, inline: true },
      { name: 'Kassza', value: `${formatNumber(stake * 2)} kredit`, inline: true },
      { name: 'Következő játékos', value: currentName ?? 'Kör vége', inline: true },
      { name: formatPvpPlayerLabel(players[0]), value: renderCards(players[0].cards), inline: false },
      { name: formatPvpPlayerLabel(players[1]), value: renderCards(players[1].cards), inline: false },
    )
    .setFooter({ text: 'Blackjack párbaj' });
}

// view: { stake, players, currentIndex (játék közben), result (a végén), statusText, deadline, frameNo }
async function buildPvpPayload(view) {
  const { stake, players, result } = view;
  const done = Boolean(result);
  const current = done ? null : players[view.currentIndex];
  const pvpResult = (player) => {
    if (!done) return null;
    if (result.result === 'push') return { text: 'DÖNTETLEN', tone: 'push' };
    if (result.winner?.id === player.id) return { text: `NYERT +${formatNumber(stake)}`, tone: 'win' };
    return player.busted ? { text: 'TÚLLÉPTE', tone: 'bust' } : { text: 'VESZTETT', tone: 'lose' };
  };
  const row = (player, index) => ({
    label: formatPvpName(player),
    plainLabel: true,
    highlightActive: true,
    hands: [{
      cards: player.cards,
      valueText: valueLabel(player.cards, { showSoft: !done && !player.stood }),
      valueTone: valueTone(player.cards),
      active: !done && index === view.currentIndex,
      chips: { amount: stake, count: 1 },
      result: pvpResult(player),
    }],
  });

  const lines = [];
  if (!done) {
    lines.push(`🃏 ${current.mention}, te jössz! Lépj <t:${Math.floor(view.deadline / 1000)}:R>.`);
  }
  if (view.statusText) lines.push(view.statusText);
  const content = lines.join('\n');

  const altParts = [
    'Blackjack párbaj',
    done ? 'Párbaj vége' : 'Játék folyamatban',
    ...players.map((player) => `${formatPvpName(player)}: ${handValue(player.cards)}${player.busted ? ' (túl)' : ''} [${player.cards.map(cardText).join(' ')}]`),
    done
      ? (result.result === 'push' ? 'Eredmény: döntetlen' : `Nyertes: ${formatPvpName(result.winner)}`)
      : `Következő: ${formatPvpName(current)}`,
    `Tét fejenként: ${formatNumber(stake)}`,
    `Kassza: ${formatNumber(stake * 2)}`,
  ];
  const alt = altParts.join(' | ');
  const components = done ? [] : [buildPvpControls({ hitId: view.hitId, standId: view.standId })];

  let tone = 'play';
  let title = 'PÁRBAJ';
  if (done) {
    tone = result.result === 'push' ? 'push' : 'win';
    title = result.result === 'push' ? 'DÖNTETLEN' : 'PÁRBAJ VÉGE';
  }
  const name = `blackjack-parbaj-${view.frameNo}.png`;
  try {
    const image = await renderBlackjackTable({
      title,
      tone,
      heading: 'PÁRBAJ',
      player: `${formatPvpName(players[0])} vs ${formatPvpName(players[1])}`,
      info: 'blackjack párbaj',
      feltText: 'BLACKJACK PÁRBAJ · A 21-HEZ KÖZELEBBI VISZI A KASSZÁT',
      seed: view.frameNo,
      top: row(players[0], 0),
      bottom: row(players[1], 1),
      tiles: [
        { label: 'TÉT / FŐ', value: formatNumber(stake), sub: 'kredit' },
        { label: 'KASSZA', value: formatNumber(stake * 2), sub: 'a nyertesé', highlight: done && result.result !== 'push' },
        done
          ? { label: result.result === 'push' ? 'EREDMÉNY' : 'NYERTES', value: result.result === 'push' ? 'Döntetlen' : formatPvpName(result.winner), plainValue: true, sub: result.result === 'push' ? 'a tét visszajár' : `+${formatNumber(stake)} kredit` }
          : { label: 'KÖVETKEZŐ', value: formatPvpName(current), plainValue: true, sub: 'húz vagy megáll' },
      ],
    });
    const attachment = new AttachmentBuilder(image, { name, description: alt.slice(0, 1000) });
    return {
      content, embeds: [], files: [attachment], attachments: [], components, allowedMentions: { parse: [] },
    };
  } catch (error) {
    console.error(`Blackjack: a párbaj asztala nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    const embed = buildPvpFallbackEmbed({
      title: done ? 'Blackjack párbaj vége' : 'Blackjack párbaj',
      color: done ? (result.result === 'push' ? COLORS.push : COLORS.win) : COLORS.play,
      stake,
      players,
      currentName: current ? formatPvpName(current) : null,
      statusText: view.statusText,
    });
    return {
      content: done ? '' : lines[0], embeds: [embed], files: [], attachments: [], components, allowedMentions: { parse: [] },
    };
  }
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
    .setTitle(`${DEAL_ANIMATION_EMOJI} Blackjack kihívás`)
    .setColor(COLORS.play)
    .setDescription(`${challenger} kihívta ${opponent} játékost egy blackjack párbajra. Aki közelebb kerül a 21-hez (túllépés nélkül), viszi a kasszát.`)
    .addFields(
      { name: 'Tét fejenként', value: `${formatNumber(stake)} kredit`, inline: true },
      { name: 'Kassza', value: `${formatNumber(stake * 2)} kredit`, inline: true },
      { name: 'Válaszidő', value: `<t:${Math.floor((Date.now() + PVP_IDLE_TIMEOUT_MS) / 1000)}:R>`, inline: true },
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
    .setColor(COLORS.play)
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
  let frameNo = 0;
  const startedAt = Date.now();
  const shoe = createShoe();

  const refundChallenger = async () => {
    await grantCredits(interaction.guildId, challenger.id, stake, 'pvp kihivas visszaterites');
  };

  const collector = reply.createMessageComponentCollector({
    time: PVP_TIMEOUT_MS,
    idle: PVP_IDLE_TIMEOUT_MS,
    filter: (i) => validIds.has(i.customId),
  });

  // A soron lévő lépési határideje: a tétlenségi idő vagy a teljes játékidő vége, amelyik korábbi.
  const turnDeadline = () => Math.min(Date.now() + PVP_IDLE_TIMEOUT_MS, startedAt + PVP_TIMEOUT_MS);

  const pvpFrame = (extra = {}) => {
    frameNo += 1;
    return buildPvpPayload({
      stake, players, currentIndex, hitId, standId, frameNo, deadline: turnDeadline(), ...extra,
    });
  };

  const settlePvp = async (result) => {
    if (result.result === 'push') {
      const [firstOk, secondOk] = await Promise.all([
        grantCredits(interaction.guildId, players[0].id, stake, 'pvp push visszaterites'),
        grantCredits(interaction.guildId, players[1].id, stake, 'pvp push visszaterites'),
      ]);
      return firstOk.ok && secondOk.ok;
    }
    if (result.winner) {
      return (await grantCredits(interaction.guildId, result.winner.id, stake * 2, 'pvp nyeremeny')).ok;
    }
    return true;
  };

  const finishPvp = async (result, statusText) => {
    if (ended) return;
    ended = true;
    collector.stop();

    const payoutOk = await settlePvp(result);
    const finalStatusText = payoutOk
      ? statusText
      : `${statusText}\n\n⚠️ Hiba történt a kifizetésnél, kérlek jelezd egy adminnak!`;

    const payload = await pvpFrame({ result, statusText: `🏁 ${finalStatusText}` });
    await reply.edit(payload).catch(async (error) => {
      console.warn(`Blackjack: a párbaj végeredményének kiírása nem sikerült (${reply.id}), újrapróbálom: ${error.message}`);
      await reply.edit({ ...payload, attachments: [] }).catch((retryError) => {
        console.error(`Blackjack: a párbaj végeredményét nem sikerült kiírni (${reply.id}): ${retryError.message}`);
      });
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
    // Ugyanaz a szinkron zár, mint az egyszemélyes asztalnál: egy gyors dupla kattintás az „Elfogadom”-ra (vagy a
    // húzásra/megállásra) különben mindkét eseményt átengedné, és kétszer vonna le.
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
                .setColor(COLORS.lose)
                .setDescription(`${opponent} elutasította a kihívást. A kihívó tétje visszajárt.`),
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
                  .setColor(COLORS.lose)
                  .setDescription(`${opponent} tétjét nem sikerült levonni, ezért a párbaj nem indult el. A kihívó tétje visszajárt.`),
              ],
              components: [],
            }).catch(() => {});
            ended = true;
            collector.stop();
            return;
          }

          const [challengerDisplay, opponentDisplay] = await Promise.all([
            resolveDisplayName(guild, challenger),
            resolveDisplayName(guild, opponent),
          ]);
          players = [
            {
              id: challenger.id, mention: challenger.toString(), displayName: challengerDisplay, cards: [], stood: false, busted: false,
            },
            {
              id: opponent.id, mention: opponent.toString(), displayName: opponentDisplay, cards: [], stood: false, busted: false,
            },
          ];
          accepted = true;
          currentIndex = 0;

          // A btn.deferUpdate() már megtörtént, a Discord-interakció vissza van igazolva: osztunk, és rögtön a végleges
          // lapokkal szerkesztünk.
          players[0].cards = [shoe.draw(), shoe.draw()];
          players[1].cards = [shoe.draw(), shoe.draw()];
          players[0].natural = isNatural(players[0].cards);
          players[1].natural = isNatural(players[1].cards);
          if (players[0].natural) players[0].stood = true;
          if (players[1].natural) players[1].stood = true;

          // Ha mindkettőjüknek természetes 21-e (blackjack) van osztásból, a kör azonnal eldől; ha csak az egyiknek,
          // ő automatikusan megáll, és a másik játssza le a kezét.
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

          await reply.edit(await pvpFrame({
            statusText: naturalPlayer
              ? `✨ ${formatPvpName(naturalPlayer)} természetes blackjacket húzott, és rögtön megáll!`
              : undefined,
          }));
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
        // 21-nél nincs mit tovább húzni: automatikusan megáll.
        if (handValue(currentPlayer.cards) === 21) {
          currentPlayer.stood = true;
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

      await reply.edit(await pvpFrame());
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
            .setColor(COLORS.push)
            .setDescription('A kihívásra nem érkezett válasz időben. A kihívó tétje visszajárt.'),
        ],
        components: [],
      }).catch(() => {});
      return;
    }

    if (players) {
      const forfeiting = players[currentIndex];
      const otherPlayer = players.find((player) => player.id !== forfeiting.id);
      if (otherPlayer) {
        const statusText = `⏱️ ${formatPvpName(forfeiting)} ideje lejárt. Nyertes: ${formatPvpName(otherPlayer)}`;
        await finishPvp({ result: 'win', winner: otherPlayer, loser: forfeiting }, statusText);
        return;
      }
    }

    await reply.edit({ components: [] }).catch(() => {});
  });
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

  // A próbáknak (scripts/economy-test/blackjack.js): az alapstratégia és a lapérték kiszámítása.
  _internal: { recommendAction, handInfo },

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

// ELO-farmolásra utaló jelek a párbajnaplóból (a tulajdonos kérése, 2026-12-24). Csak olvas és számol: nem büntet, nem módosít,
// és amit talál, az jelzés, nem bizonyíték – kevés játékosnál a párosítás is ugyanazokat hozza össze. Az eredmény az
// /admin arena gyanus-parok parancsban látszik (src/admin/arenaTools.js), a weboldalon nem.
//
// Párokat vizsgál a futó szezonból. Erős jel az, ami két egymással valóban küzdő játékosnál véletlenül alig fordul elő:
//   - rule:  az esélyesebb fél eredménye eltér attól függően, hogy a pár párbajai épp számítanak-e (arenaSkill.oneSided)
//   - swap:  a győzelmek feltűnően hosszú, felváltott sorozatokban jönnek (sorozatpróba)
//   - quick: a párbajaik sokkal gyorsabban lemennek, mint másoknak
// Kísérő jel, ami önmagában ártatlan is lehet:
//   - feed:   az egyik játékos pontjainak nagy része ettől az egy ellenféltől jött
//   - free:   a pontok nagy része úgy jött, hogy az ellenfél 0 ELO-n állt, vagyis neki nem került semmibe
//   - volume: mindketten leginkább egymással játszanak
const arenaSkill = require('./arenaSkill');

const MIN_PAIR_DUELS = 40;
// Erős jelhez legalább ennyi szórásnyi eltérés kell (a véletlen esélye ezrelék alatti; több száz pár van).
const RULE_Z = 3.3;
const RULE_GAP = 0.15;
const RULE_MIN_SIDE = 15;
const SWAP_Z = -4;
const SWAP_RATIO = 0.65;
const SWAP_MIN_SHARE = 0.2;
const QUICK_RATIO = 0.6;
const QUICK_MIN_GAPS = 30;
// Egymás utáni párbajnak az számít, ami ennyi időn belül követi az előzőt.
const REMATCH_MS = 3 * 60_000;
const FEED_SHARE = 0.35;
const FEED_POINTS = 100;
const FREE_SHARE = 0.5;
const VOLUME_SHARE = 0.4;
const VOLUME_DUELS = 100;
const STRONG = new Set(['rule', 'swap', 'quick']);

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

// Mennyire tér el két arány (k1/n1 és k2/n2) a véletlentől, szórásban mérve.
function proportionZ(k1, n1, k2, n2) {
  const pooled = (k1 + k2) / (n1 + n2);
  const spread = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
  return spread > 0 ? (k1 / n1 - k2 / n2) / spread : 0;
}

// Sorozatpróba: hány összefüggő sorozatból áll az eredménysor ahhoz képest, amennyi véletlen sorrendnél várható.
function runsTest(results) {
  const n = results.length;
  const wins = results.filter(Boolean).length;
  const losses = n - wins;
  if (!wins || !losses || n < 3) return { z: 0, ratio: 1, longest: n };
  let runs = 1;
  let length = 1;
  let longest = 1;
  for (let i = 1; i < n; i += 1) {
    if (results[i] === results[i - 1]) length += 1;
    else {
      runs += 1;
      length = 1;
    }
    longest = Math.max(longest, length);
  }
  const expected = 1 + (2 * wins * losses) / n;
  const variance = (2 * wins * losses * (2 * wins * losses - n)) / (n * n * (n - 1));
  return { z: variance > 0 ? (runs - expected) / Math.sqrt(variance) : 0, ratio: runs / expected, longest };
}

// A párbajok két részre osztva: amikor a pár a farmolás elleni szabály alatt állt (a megelőző 24 óra vagy 7 nap szerint), és
// amikor nem, de már volt elég párbajuk. Mindkettőben: hányszor kapott ki az esélyesebb fél.
function ruleSplit(duels, favourite) {
  const windows = [arenaSkill.ONE_SIDED_WINDOW_MS, arenaSkill.ONE_SIDED_LONG_WINDOW_MS].map((ms) => ({ ms, from: 0, wins: 0 }));
  const split = { off: [0, 0], on: [0, 0] };
  duels.forEach((duel, index) => {
    let blocked = false;
    let counts = false;
    for (const window of windows) {
      while (duels[window.from].at <= duel.at - window.ms) {
        if (duels[window.from].winnerId === favourite) window.wins -= 1;
        window.from += 1;
      }
      const count = index - window.from;
      if (arenaSkill.oneSided(count, window.wins)) blocked = true;
      if (count >= arenaSkill.ONE_SIDED_DUELS) counts = true;
    }
    if (blocked || counts) {
      const side = blocked ? split.off : split.on;
      side[1] += 1;
      if (duel.winnerId !== favourite) side[0] += 1;
    }
    if (duel.winnerId === favourite) for (const window of windows) window.wins += 1;
  });
  return split;
}

const percent = (value) => `${Math.round(value * 100)}%`;

// duels: a szezon párbajai időrendben: { winnerId, loserId, at, rated, gain, loss, loserElo }. Az eredmény párjai a jelek
// szerint rendezve: [{ favourite, other, duels, wins, losses, points, pointShare, lastAt, signals: [{ key, strong, text }] }].
// options.player: csak az ő párjai, a jel nélküliek is (hogy látszódjon, kivel mennyit játszott).
function reviewPairs(duels, { player = null } = {}) {
  const pairs = new Map();
  const totals = new Map();
  const net = new Map();
  const add = (map, key, value) => map.set(key, (map.get(key) ?? 0) + value);
  for (const duel of duels) {
    const [a, b] = duel.winnerId < duel.loserId ? [duel.winnerId, duel.loserId] : [duel.loserId, duel.winnerId];
    const key = `${a}|${b}`;
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key).push(duel);
    add(totals, duel.winnerId, 1);
    add(totals, duel.loserId, 1);
    if (duel.rated) {
      add(net, `${duel.winnerId}|${duel.loserId}`, duel.gain);
      add(net, `${duel.loserId}|${duel.winnerId}`, -duel.loss);
    }
  }
  // Játékosonként a nyereséges ellenfeleitől szerzett pontok összege: ehhez viszonyít a feed.
  const earned = new Map();
  for (const [key, points] of net) if (points > 0) add(earned, key.split('|')[0], points);
  const gapsOf = (list) => list.slice(1).map((duel, i) => duel.at - list[i].at).filter((gap) => gap > 0 && gap <= REMATCH_MS);
  const usualGap = median([...pairs.values()].map(gapsOf).filter((gaps) => gaps.length >= QUICK_MIN_GAPS).map(median));

  const found = [];
  for (const [key, list] of pairs) {
    const [a, b] = key.split('|');
    if (player && a !== player && b !== player) continue;
    if (!player && list.length < MIN_PAIR_DUELS) continue;
    const winsA = list.filter((duel) => duel.winnerId === a).length;
    const pointsOf = (one, two) => net.get(`${one}|${two}`) ?? 0;
    // Az esélyesebb fél az, aki többet nyert; egyenlőnél, aki több pontot szerzett.
    const aLeads = winsA * 2 === list.length ? pointsOf(a, b) >= pointsOf(b, a) : winsA * 2 > list.length;
    const [favourite, other] = aLeads ? [a, b] : [b, a];
    const wins = aLeads ? winsA : list.length - winsA;
    const losses = list.length - wins;
    const points = Math.round(pointsOf(favourite, other) * 10) / 10;
    const pointShare = points > 0 ? points / earned.get(favourite) : 0;
    const signals = [];
    const signal = (id, text) => signals.push({ key: id, strong: STRONG.has(id), text });

    if (list.length >= MIN_PAIR_DUELS) {
      const { off, on } = ruleSplit(list, favourite);
      if (off[1] >= RULE_MIN_SIDE && on[1] >= RULE_MIN_SIDE) {
        const [lossOff, lossOn] = [off[0] / off[1], on[0] / on[1]];
        if (lossOff - lossOn >= RULE_GAP && proportionZ(off[0], off[1], on[0], on[1]) >= RULE_Z) {
          signal('rule', `Más az eredmény, amikor nem számít: az esélyesebb ilyenkor ${percent(lossOff)}-ban kap ki, egyébként ${percent(lossOn)}-ban.`);
        }
      }
      const { z, ratio, longest } = runsTest(list.map((duel) => duel.winnerId === favourite));
      if (losses / list.length >= SWAP_MIN_SHARE && z <= SWAP_Z && ratio <= SWAP_RATIO) {
        signal('swap', `Hosszú, felváltott sorozatokban nyernek (a leghosszabb ${longest} párbaj).`);
      }
      const gaps = gapsOf(list);
      const gap = median(gaps);
      if (usualGap && gaps.length >= QUICK_MIN_GAPS && gap <= usualGap * QUICK_RATIO) {
        signal('quick', `Nagyon gyors párbajok: jellemzően ${Math.round(gap / 1000)} mp, másoknál ${Math.round(usualGap / 1000)} mp.`);
      }
      if (points >= FEED_POINTS && pointShare >= FEED_SHARE) {
        signal('feed', `A pontjai ${percent(pointShare)}-a ettől az ellenféltől jött (${arenaSkill.formatPoints(points)} ELO).`);
      }
      const gained = list.filter((duel) => duel.rated && duel.winnerId === favourite);
      const gain = gained.reduce((sum, duel) => sum + duel.gain, 0);
      const free = gained.filter((duel) => duel.loserElo <= 0).reduce((sum, duel) => sum + duel.gain, 0);
      if (gain >= FEED_POINTS && free / gain >= FREE_SHARE) {
        signal('free', `A nyert pontok ${percent(free / gain)}-ánál az ellenfél 0 ELO-n állt, neki nem került semmibe.`);
      }
      const shares = [favourite, other].map((id) => list.length / totals.get(id));
      if (list.length >= VOLUME_DUELS && Math.min(...shares) >= VOLUME_SHARE) {
        signal('volume', `Leginkább egymással játszanak (a párbajaik ${percent(shares[0])}-a és ${percent(shares[1])}-a).`);
      }
    }
    if (!player && !signals.length) continue;
    found.push({ favourite, other, duels: list.length, wins, losses, points, pointShare, lastAt: list[list.length - 1].at, signals });
  }
  const strongOf = (pair) => pair.signals.filter((item) => item.strong).length;
  return found.sort((x, y) => strongOf(y) - strongOf(x) || y.signals.length - x.signals.length || y.points - x.points || y.duels - x.duels);
}

module.exports = { MIN_PAIR_DUELS, proportionZ, runsTest, reviewPairs };

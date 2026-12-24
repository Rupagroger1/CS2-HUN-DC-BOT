// Az 1v1 aréna pontozásának szimulációja (ELO 3, 2026-12-08; ELO 4: tizedes pont, 2026-12-15): kitalált játékosok valódi tudással, esténként 2–12 ember a
// szerveren, a párosító a pontozás párosítási értéke szerint párosít, a párbajt a valódi tudás dönti el. A valódi
// pontozást (src/services/arenaSkill.js) a recordDuel szabályaival (egyoldalú pár, felzárkózás egy ellenfél ellen)
// veti össze a régivel (ELO 2, 2026-12-07–08), és ellenőrzi:
// - a sorrend (a látható ELO és a valódi tudás rangkorrelációja), az ELO nem fúvódik fel (az átlag nem kúszik),
//   a sokat játszó nem kerül előbbre csak attól, hogy sokat játszik;
// - az új erős játékos gyorsan a helyére kerül, a kezdőt nem párosítja a profikkal;
// - a farmolás (két fiók egymás ellen, egy nap alatt vagy hetekig naponta) nem hoz sok pontot;
// - egy erős és egy gyenge rendszeres játékos sok közös párbaja egyiküket sem húzza el (az egyoldalú szabály torzítás nélkül).
//
//   node scripts/arena-test/rating-sim.js            (a próba; ~1 perc)
//   node scripts/arena-test/rating-sim.js --valtozatok   (a szabályok változatainak összevetése a dokumentációhoz)
const arenaSkill = require('../../src/services/arenaSkill');

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2027, 0, 1, 18);

// ---- ELO 2 (az előző pontozás, a 2026-12-08-i arenaRatings.js-ből; csak az összevetéshez) ----
const elo2 = (() => {
  const expected = (a, b) => 1 / (1 + 10 ** ((b - a) / 400));
  const k = (n) => 16 + 24 * Math.max(0, 1 - n / 30);
  const certainty = (n) => Math.min(1, (n + 1) / 30);
  const streakBonus = (streak, e) => {
    const points = streak >= 7 ? 3 : streak >= 5 ? 2 : streak >= 3 ? 1 : 0;
    return Math.max(0, Math.round(points * Math.min(1, 2 * (1 - e))));
  };
  return {
    name: 'ELO 2',
    init(p) { Object.assign(p, { display: 0, n: 0, streak: 0 }); },
    mm: (p) => p.display,
    duel(w, l, { headshot }) {
      const e = expected(w.display, l.display);
      const base = Math.max(1, Math.round(k(w.n) * (1 - e) * certainty(l.n)));
      const lossBase = Math.max(0, Math.round(k(l.n) * (1 - e) * certainty(w.n)));
      const bonus = headshot ? 1 : 0;
      const gain = base + bonus + streakBonus(Math.min(w.streak + 1, 7), e);
      const loss = Math.min(lossBase + bonus, l.display);
      w.display += gain;
      l.display -= loss;
      w.streak += 1;
      l.streak = 0;
      w.n += 1;
      l.n += 1;
      return { gain, loss, rated: true };
    },
  };
})();

// ---- ELO 3: a valódi arenaSkill, a recordDuel párszabályaival (a pár korábbi párbajai: { at, w, rated }) ----
// rules: symmetric (az egyoldalú szabály mindkét irányban), longWindow (a 7 napos ablak is), pullWindow (a felzárkózás
// egy ellenfél ellen: ennyi ms alatt az első PULL_PAIR_DUELS számított párbajban; 0: mindig).
// ELO 4 (2026-12-15): a nagy különbségű (≥ 85% esélyű) párbaj is számít, tizedes ponttal (gap: false); 2026-12-09 és 12-15
// között nem számított (gap: true, csak az összevetéshez).
// 2026-12-24 óta a pontot érő párbajok aránya is számít (counted: arenaSkill.pairUnrated).
const FINAL_RULES = { symmetric: true, longWindow: true, pullWindow: arenaSkill.PULL_PAIR_WINDOW_MS, gap: false, counted: true };
const ELO3_GAP_RULES = { ...FINAL_RULES, gap: true };
function elo3(rules = FINAL_RULES, name = 'ELO 3') {
  const pairs = new Map();
  const asPlayer = (p) => ({ elo: p.display, duels: p.n, lastDuelAt: p.lastAt, skill: p.skill, skillRd: p.rd, skillVol: p.vol, skillAt: p.skillAt });
  const oneSided = (list, winnerId) => {
    const wins = list.filter((x) => x.w === winnerId).length;
    if (rules.symmetric) return arenaSkill.oneSided(list.length, wins);
    return list.length >= arenaSkill.ONE_SIDED_DUELS && wins / list.length >= arenaSkill.ONE_SIDED_SHARE;
  };
  return {
    name,
    pairs,
    init(p) { Object.assign(p, { display: 0, n: 0, skill: null, rd: null, vol: null, skillAt: null, lastAt: null }); },
    mm: (p) => arenaSkill.matchRating(asPlayer(p), p.now ?? START),
    duel(w, l, { headshot, now }) {
      const key = w.id < l.id ? `${w.id}:${l.id}` : `${l.id}:${w.id}`;
      const history = (pairs.get(key) ?? []).filter((x) => x.at > now - Math.max(rules.pullWindow, 7 * DAY));
      const day = history.filter((x) => x.at > now - arenaSkill.ONE_SIDED_WINDOW_MS);
      const week = history.filter((x) => x.at > now - arenaSkill.ONE_SIDED_LONG_WINDOW_MS);
      const tally = (list) => {
        const rated = list.filter((x) => x.rated);
        return { duels: list.length, wins: list.filter((x) => x.w === w.id).length, rated: rated.length, ratedWins: rated.filter((x) => x.w === w.id).length };
      };
      const oneSidedNow = rules.counted
        ? arenaSkill.pairUnrated({ day: tally(day), week: tally(week) })
        : oneSided(day, w.id) || (rules.longWindow && oneSided(week, w.id));
      // Túl nagy különbség (valamelyik fél esélye ≥ 85%): ELO 3-ban (gap: true) a tudásérték tanult, a látható ELO nem
      // mozdult; ELO 4-ben (gap: false) ez is számít, a pontozó tizedes pontjával.
      const gap = !oneSidedNow && rules.gap === true && arenaSkill.mismatch({ winner: asPlayer(w), loser: asPlayer(l), now });
      const unrated = oneSidedNow || gap;
      const pairRated = rules.pullWindow ? history.filter((x) => x.rated && x.at > now - rules.pullWindow).length : 0;
      let gain = 0;
      let loss = 0;
      if (!oneSidedNow) {
        const points = arenaSkill.duelPoints({ winner: asPlayer(w), loser: asPlayer(l), headshotBonus: headshot, now, pairRated });
        if (!gap) ({ gain, loss } = points);
        for (const [p, skill] of [[w, points.winnerSkill], [l, points.loserSkill]]) Object.assign(p, { skill: skill.skill, rd: skill.rd, vol: skill.vol, skillAt: now });
      }
      w.display += gain;
      l.display = Math.max(0, l.display - loss);
      for (const p of [w, l]) Object.assign(p, { n: p.n + 1, lastAt: now });
      history.push({ at: now, w: w.id, rated: !unrated });
      pairs.set(key, history);
      return { gain, loss, rated: !unrated, reason: oneSidedNow ? 'one-sided' : gap ? 'gap' : null };
    },
  };
}

// ---- Tiszta Glicko-2 (csak az összevetéshez): a látható érték maga a tudásérték (500-ról), szabályok nélkül ----
const glickoPure = {
  name: 'Glicko-2',
  init(p) { Object.assign(p, { display: 0, n: 0, skill: arenaSkill.SKILL_PRIOR, rd: arenaSkill.RD_NEW, vol: arenaSkill.VOL_START, skillAt: null }); },
  mm: (p) => p.skill,
  duel(w, l, { now }) {
    const a = { skill: w.skill, rd: arenaSkill.currentRd(w.rd, w.skillAt, now), vol: w.vol };
    const b = { skill: l.skill, rd: arenaSkill.currentRd(l.rd, l.skillAt, now), vol: l.vol };
    const nw = arenaSkill.glicko2(a, b, 1);
    const nl = arenaSkill.glicko2(b, a, 0);
    const before = [w.display, l.display];
    for (const [p, k] of [[w, nw], [l, nl]]) {
      Object.assign(p, { skill: k.skill, rd: Math.max(arenaSkill.RD_MIN, k.rd), vol: k.vol, skillAt: now, n: p.n + 1 });
      p.display = Math.max(0, Math.round(k.skill));
    }
    return { gain: w.display - before[0], loss: before[1] - l.display, rated: true };
  },
};

// ---- segédek ----
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function normal(r) {
  let u = 0;
  while (u === 0) u = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
function spearman(xs, ys) {
  const rank = (arr) => {
    const r = new Array(arr.length);
    arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]).forEach(([, i], k) => { r[i] = k; });
    return r;
  };
  const rx = rank(xs);
  const ry = rank(ys);
  const m = (xs.length - 1) / 2;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < xs.length; i += 1) {
    num += (rx[i] - m) * (ry[i] - m);
    dx += (rx[i] - m) ** 2;
    dy += (ry[i] - m) ** 2;
  }
  return num / Math.sqrt(dx * dy);
}

// ---- a közösség: 30 rendszeres játékos és 90 új (fele kezdő, harmada átlagos, a többi erős), ~1 év (365 este) ----
function population(r, days) {
  const players = [];
  for (let i = 0; i < 30; i += 1) {
    players.push({ id: players.length, kind: 'rendszeres', T: clamp(600 + 150 * normal(r), 200, 1100), act: Math.exp(0.9 * normal(r)), join: 0, leave: days });
  }
  for (let i = 0; i < 90; i += 1) {
    const u = r();
    let kind = 'erős';
    let T = clamp(950 + 80 * normal(r), 800, 1200);
    let life = 60 + Math.floor(200 * r());
    if (u < 0.5) {
      kind = 'kezdő';
      T = clamp(320 + 110 * normal(r), 0, 600);
      life = 10 + Math.floor(60 * r());
    } else if (u < 0.85) {
      kind = 'átlagos';
      T = clamp(580 + 90 * normal(r), 300, 850);
      life = 40 + Math.floor(150 * r());
    }
    const join = Math.floor(r() * days * 0.85);
    players.push({ id: players.length, kind, T, act: Math.exp(0.7 * normal(r)) * 1.5, join, leave: Math.min(days, join + life) });
  }
  return players;
}

function run(system, { seed = 1, days = 365, rounds = 24, walk = 0 } = {}) {
  const pr = rng(seed);
  const pop = population(pr, days);
  const r = rng(seed * 7919 + 13);
  for (const p of pop) {
    system.init(p);
    Object.assign(p, { last: null, firstOpps: [], trace: [] });
  }
  const stats = { duels: 0, unrated: 0, mismatched: 0, gap: 0, offset: [] };
  for (let d = 0; d < days; d += 1) {
    const active = pop.filter((p) => p.join <= d && p.leave > d);
    // walk: a valódi tudás naponta ennyi szórással változik (fejlődés, visszaesés).
    if (walk) for (const p of active) p.T = Math.max(0, p.T + walk * normal(r));
    const k = Math.min(active.length, 2 + Math.floor(r() * 11));
    const pool = active.slice();
    const online = [];
    while (online.length < k && pool.length) {
      let x = r() * pool.reduce((a, p) => a + p.act, 0);
      let i = 0;
      for (; i < pool.length - 1; i += 1) {
        x -= pool[i].act;
        if (x <= 0) break;
      }
      online.push(pool.splice(i, 1)[0]);
    }
    if (online.length < 2) continue;
    for (let round = 0; round < rounds; round += 1) {
      const now = START + d * DAY + round * 90_000;
      for (const p of online) p.now = now;
      // A párosító: a várakozók közül a legkisebb különbségű pár (az előző ellenfél büntetéssel), 2–4 várakozónként.
      const queue = [];
      const pairs = [];
      const qmax = 2 + Math.floor(r() * 3);
      const pairBest = () => {
        let best = null;
        for (let i = 0; i < queue.length; i += 1) {
          for (let j = i + 1; j < queue.length; j += 1) {
            const cost = Math.abs(system.mm(queue[i]) - system.mm(queue[j])) + (queue[i].last === queue[j].id ? 300 : 0) + i * 40;
            if (!best || cost < best.cost) best = { cost, i, j };
          }
        }
        const b = queue.splice(best.j, 1)[0];
        pairs.push([queue.splice(best.i, 1)[0], b]);
      };
      for (const p of online.slice().sort(() => r() - 0.5)) {
        queue.push(p);
        if (queue.length >= qmax) pairBest();
      }
      while (queue.length >= 2) pairBest();
      for (const [a, b] of pairs) {
        const aWins = r() < 1 / (1 + 10 ** ((b.T - a.T) / 400));
        const w = aWins ? a : b;
        const l = aWins ? b : a;
        const res = system.duel(w, l, { headshot: r() < 0.55, now });
        stats.duels += 1;
        if (!res.rated && res.reason !== 'gap') stats.unrated += 1;
        if (res.reason === 'gap') stats.mismatched += 1;
        stats.gap += Math.abs(w.T - l.T);
        for (const [x, y] of [[w, l], [l, w]]) {
          if (x.n <= 30) x.firstOpps.push(y.T - x.T);
          if (x.n <= 400) x.trace.push(x.display);
        }
        w.last = l.id;
        l.last = w.id;
      }
    }
    const est = pop.filter((p) => p.n >= 100 && p.join <= d && p.leave > d);
    if (est.length) stats.offset.push([d, mean(est.map((p) => p.display - p.T))]);
  }
  return { pop, stats, days };
}

function report({ pop, stats, days }) {
  const est = pop.filter((p) => p.n >= 100);
  const offset = mean(est.map((p) => p.display - p.T));
  const half = stats.offset.filter(([d]) => d > days / 2);
  const conv = (kind) => median(pop.filter((p) => p.kind === kind && p.trace.length >= 150).map((p) => {
    for (let i = 0; i + 20 <= p.trace.length; i += 1) {
      if (p.trace.slice(i, i + 20).every((x) => Math.abs(x - p.T - offset) < 100)) return i + 1;
    }
    return p.trace.length;
  }));
  const beginners = pop.filter((p) => p.kind === 'kezdő' && p.firstOpps.length >= 10);
  return {
    rho: spearman(est.map((p) => p.display), est.map((p) => p.T)),
    drift: half.length > 2 ? half[half.length - 1][1] - half[0][1] : 0,
    activity: spearman(est.map((p) => p.display - p.T - offset), est.map((p) => p.n)),
    convStrong: conv('erős'),
    convAverage: conv('átlagos'),
    stomp: mean(beginners.map((p) => p.firstOpps.filter((x) => x > 300).length / p.firstOpps.length)),
    gap: stats.gap / stats.duels,
    unrated: stats.unrated / stats.duels,
    mismatched: stats.mismatched / stats.duels,
    duels: stats.duels,
  };
}

// Farmolás: két friss fiók, every naponként perDay párbaj (1 percenként), times alkalommal; az egyik mindig nyer.
function farm(system, perDay, times, every = 1) {
  const a = { id: 'a' };
  const b = { id: 'b' };
  system.init(a);
  system.init(b);
  for (let d = 0; d < times; d += 1) {
    for (let i = 0; i < perDay; i += 1) system.duel(a, b, { headshot: true, now: START + d * every * DAY + i * 60_000 });
  }
  return a.display;
}

// Egy erős (900) és egy gyenge (500) rendszeres játékos, a helyükön, 30 napig naponta 30 közös párbaj (a valódi esély
// szerint, ~91%): mennyit mozdul az erősebb tudásértéke és ELO-ja (torzítatlan szabálynál ~0).
function lopsided(system, seed = 5) {
  const r = rng(seed);
  const strong = { id: 's' };
  const weak = { id: 'w' };
  system.init(strong);
  system.init(weak);
  Object.assign(strong, { display: 900, n: 500, skill: 900, rd: 52, vol: 0.04, skillAt: START, lastAt: START });
  Object.assign(weak, { display: 500, n: 500, skill: 500, rd: 52, vol: 0.04, skillAt: START, lastAt: START });
  for (let d = 0; d < 30; d += 1) {
    for (let i = 0; i < 30; i += 1) {
      const strongWins = r() < 1 / (1 + 10 ** (-400 / 400));
      const [w, l] = strongWins ? [strong, weak] : [weak, strong];
      system.duel(w, l, { headshot: false, now: START + d * DAY + i * 90_000 });
    }
  }
  return { skill: system === elo2 || system === glickoPure ? NaN : strong.skill - 900, display: strong.display - 900 };
}

function summary(make, seeds) {
  const runs = seeds.map((seed) => report(run(make(), { seed, walk: 4 })));
  const avg = (key) => mean(runs.map((x) => x[key]));
  return {
    rho: avg('rho'),
    drift: avg('drift'),
    activity: avg('activity'),
    convStrong: avg('convStrong'),
    convAverage: avg('convAverage'),
    stomp: avg('stomp'),
    gap: avg('gap'),
    unrated: avg('unrated'),
    mismatched: avg('mismatched'),
    farmDay: farm(make(), 129, 1),
    farmMonth: farm(make(), 10, 30),
    farmWeekly: farm(make(), 10, 12, 8),
    lopsided: lopsided(make()),
  };
}

const fmt = (row) => [
  `rangkorreláció ${row.rho.toFixed(3)}`,
  `ELO-kúszás az év második felében ${row.drift.toFixed(0)}`,
  `aktivitás-torzítás ${row.activity.toFixed(2)}`,
  `új erős a helyén ${row.convStrong.toFixed(0)} párbaj után (átlagos: ${row.convAverage.toFixed(0)})`,
  `kezdő a 300+-zal erősebbel (első 30) ${(100 * row.stomp).toFixed(1)}%`,
  `párok valódi különbsége ${row.gap.toFixed(0)}`,
  `nem számított: egyoldalú pár ${(100 * row.unrated).toFixed(1)}%, túl nagy különbség ${(100 * (row.mismatched ?? 0)).toFixed(1)}%`,
  `farmolás 129–0 egy nap: ${Math.round(row.farmDay)}, 30 napig napi 10: ${Math.round(row.farmMonth)}, 3 hónapig 8 naponta 10: ${Math.round(row.farmWeekly)}`,
  `erős–gyenge pár 30 nap: tudás ${Number.isNaN(row.lopsided.skill) ? '–' : row.lopsided.skill.toFixed(0)}, ELO ${row.lopsided.display.toFixed(0)}`,
].join('\n    ');

if (process.argv.includes('--valtozatok')) {
  const seeds = [1, 2, 3];
  const variants = [
    ['ELO 2 (2026-12-07)', () => elo2],
    ['Glicko-2 (tiszta: a látható érték a tudásérték, 500-ról; szabályok nélkül)', () => glickoPure],
    ['ELO 3, egyoldalú szabály csak a győztesre, 24 óra', () => elo3({ symmetric: false, longWindow: false, pullWindow: 0 })],
    ['ELO 3, mindkét irányban, 24 óra', () => elo3({ symmetric: true, longWindow: false, pullWindow: 0 })],
    ['ELO 3, + 7 napos egyoldalú ablak', () => elo3({ symmetric: true, longWindow: true, pullWindow: 0 })],
    ['ELO 3, + felzárkózás ellenfelenként 7 napig 10', () => elo3({ symmetric: true, longWindow: true, pullWindow: 7 * DAY })],
    ['ELO 3 (felzárkózás ellenfelenként 60 napig 10; 85% fölött nem számít)', () => elo3(ELO3_GAP_RULES)],
    ['ELO 4 (végleges: tizedes pont, 85% fölött is számít)', () => elo3()],
  ];
  for (const [name, make] of variants) console.log(`${name}\n    ${fmt(summary(make, seeds))}`);
  process.exit(0);
}

// ---- a próba ----
let failed = 0;
let passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  -> ${detail}`}`);
}
const seeds = [1, 2];
const old = summary(() => elo2, seeds);
const now = summary(() => elo3(), seeds);
console.log(`ELO 2:\n    ${fmt(old)}\nELO 4:\n    ${fmt(now)}`);
check('a sorrend: a látható ELO és a valódi tudás rangkorrelációja ≥ 0,9, és jobb, mint az ELO 2-é', now.rho >= 0.9 && now.rho > old.rho, `${now.rho} / ${old.rho}`);
check('nincs felfúvódás: az év második felében az átlag legfeljebb 25-öt kúszik', Math.abs(now.drift) <= 25, now.drift);
// 2026-12-09 óta a felzárkózás lassabb (a tulajdonos döntése): a sokat játszó hamarabb a helyén, így a torzítás kicsit nő
// (0,00 → ~0,2), de a 0,3-as határ alatt marad.
check('nem a sok játék visz előre: az aktivitás-torzítás ≤ 0,3', now.activity <= 0.3, `${now.activity} / ${old.activity}`);
// A tulajdonos döntése (2026-12-09, „Google” 0-ról 11 perc, 69 párbaj alatt top 1 lett): az erős új játékos ne 20–30,
// hanem kb. 100 párbaj alatt érjen a helyére (a tudásérték és a párosítás ettől még rögtön felér).
check('az új erős játékos 80–160 párbaj alatt a helyén (nem túl gyorsan, de nem is ragad lent)', now.convStrong >= 80 && now.convStrong <= 160, `${now.convStrong} / ${old.convStrong}`);
check('a kezdő az első 30 párbajában ritkábban kap 300+-zal erősebbet, mint az ELO 2-ben', now.stomp < old.stomp, `${now.stomp} / ${old.stomp}`);
check('a párok átlagos valódi különbsége kisebb, mint az ELO 2-ben', now.gap < old.gap, `${now.gap} / ${old.gap}`);
check('a rendes játékban a párbajok legfeljebb 15%-a nem számít (egyoldalú pár)', now.unrated <= 0.15, now.unrated);
// ELO 4: a nagy különbség (≥ 85% esély) miatt egy párbaj sem marad pont nélkül (ELO 3-ban a profik győzelmeinek ~fele).
check('ELO 4: túl nagy különbség miatt egy párbaj sem marad pont nélkül', now.mismatched === 0, now.mismatched);
check('farmolás egy nap (129–0): legfeljebb 250 ELO (ELO 2: ~490)', now.farmDay <= 250 && now.farmDay < old.farmDay, `${now.farmDay} / ${old.farmDay}`);
check('farmolás 30 napig naponta 10: legfeljebb 250 ELO (ELO 2: ~860)', now.farmMonth <= 250 && now.farmMonth < old.farmMonth, `${now.farmMonth} / ${old.farmMonth}`);
check('farmolás 3 hónapig 8 naponta 10: legfeljebb 400 ELO (a ritkított farmolás sem éri meg)', now.farmWeekly <= 400, now.farmWeekly);
check('erős–gyenge rendszeres pár (30 nap, 900 párbaj): az erősebb tudásértéke és ELO-ja legfeljebb 30-at mozdul',
  Math.abs(now.lopsided.skill) <= 30 && Math.abs(now.lopsided.display) <= 30, JSON.stringify(now.lopsided));
console.log(`\n${passed}/${passed + failed} rendben`);
process.exit(failed ? 1 : 0);

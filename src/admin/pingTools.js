// /admin ping – a bot válaszideje (a tulajdonos döntése, 2026-11-18: a /ping-et 30 nap alatt csak 2 ember, az adminok
// használták, ezért a tagok listájáról az /admin alá került). Élő kapcsolat (WS), üzenet oda-vissza, adatbázis, üzemidő.
const { performance } = require('node:perf_hooks');
const ui = require('./ui');
const { initDatabase } = require('../database');

// Európából a Discord (USA) felé ~100 ms WS-ping és ~200–300 ms oda-vissza idő a normális.
const THRESHOLDS = {
  ws: { good: 150, mid: 300 },
  roundtrip: { good: 400, mid: 800 },
  database: { good: 150, mid: 400 },
};
const LEVELS = [
  { rank: 0, mark: '🟢', color: ui.COLORS.success, text: 'Minden rendben, a bot gyorsan reagál.' },
  { rank: 1, mark: '🟡', color: ui.COLORS.warn, text: 'A bot működik, de egy kicsit lassabb a szokásosnál.' },
  { rank: 2, mark: '🔴', color: ui.COLORS.error, text: 'A bot lassan válaszol, lehet, hogy átmeneti probléma van.' },
];

function level(ms, thresholds) {
  if (ms <= thresholds.good) return LEVELS[0];
  if (ms <= thresholds.mid) return LEVELS[1];
  return LEVELS[2];
}

function uptimeText(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days} nap ${hours} óra`;
  if (hours > 0) return `${hours} óra ${minutes} perc`;
  return `${minutes} perc ${total % 60} mp`;
}

async function databaseLatency() {
  const startedAt = performance.now();
  try {
    const db = await initDatabase();
    await db.get('SELECT 1 AS ok');
    return Math.round(performance.now() - startedAt);
  } catch {
    return null;
  }
}

async function ping(interaction, res) {
  const startedAt = performance.now();
  await res.loading('Mérés…');
  const roundtrip = Math.round(performance.now() - startedAt);
  const rawWs = interaction.client?.ws?.ping;
  // Újraindítás után az első heartbeat-ig (~40 mp) a WS-ping még -1.
  const ws = Number.isFinite(rawWs) && rawWs >= 0 ? Math.round(rawWs) : null;
  const database = await databaseLatency();
  const measured = [
    ws === null ? null : level(ws, THRESHOLDS.ws),
    level(roundtrip, THRESHOLDS.roundtrip),
    database === null ? LEVELS[2] : level(database, THRESHOLDS.database),
  ].filter(Boolean);
  const overall = measured.reduce((worst, entry) => (entry.rank > worst.rank ? entry : worst), LEVELS[0]);
  await res.show(ui.card({
    color: overall.color,
    title: '🏓 Ping',
    intro: overall.text,
    sections: [[
      ui.line('Élő kapcsolat (WS)', ws === null ? '⏳ mérés alatt' : `${level(ws, THRESHOLDS.ws).mark} ${ws} ms`),
      ui.line('Üzenet oda-vissza', `${level(roundtrip, THRESHOLDS.roundtrip).mark} ${roundtrip} ms`),
      ui.line('Adatbázis', database === null ? '🔴 nem elérhető' : `${level(database, THRESHOLDS.database).mark} ${database} ms`),
      ui.line('Üzemidő', uptimeText(process.uptime())),
    ]],
  }));
}

module.exports = {
  handlers: {
    ping,
  },
};

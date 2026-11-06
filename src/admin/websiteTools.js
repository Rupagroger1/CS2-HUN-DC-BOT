// /admin weboldal – a weboldal Discord-gombjainak kattintásai (cs2hun.hu/discord?src=…), forrásonként: honnan jönnek a
// csatlakozók (főoldal, Community, 1v1 Arena, menü, lábléc, TikTok …). Az adat a weboldal D1-adatbázisából jön
// (/api/discord-clicks, a bot titkával); a bot csak lekérdezi, nem tárolja.
const ui = require('./ui');
const actions = require('./actions');

// A forrás rövid neve (a weboldal linkjeinek ?src= értékei, lásd website/scripts/layout.mjs és a lapok gombjai).
const SOURCE_LABELS = {
  direct: 'közvetlen link (pl. Discordon, TikTokon megosztva, forrás nélkül)',
  home: 'főoldal',
  kozosseg: 'Community oldal',
  '1v1': '1v1 Arena oldal',
  nav: 'felső sáv',
  menu: 'mobilmenü',
  footer: 'lábléc',
  tiktok: 'TikTok',
  other: 'egyéb',
};

function sourceLabel(source) {
  if (SOURCE_LABELS[source]) return SOURCE_LABELS[source];
  const [page, place] = String(source).split('-');
  return place ? `${SOURCE_LABELS[page] ?? page} · ${SOURCE_LABELS[place] ?? place}` : String(source);
}

function summarize(rows, fromDay) {
  const bySource = new Map();
  let total = 0;
  for (const row of rows) {
    if (row.day < fromDay) continue;
    total += row.count;
    bySource.set(row.source, (bySource.get(row.source) ?? 0) + row.count);
  }
  return { total, sources: [...bySource.entries()].sort((a, b) => b[1] - a[1]) };
}

async function websiteClicks(interaction, res) {
  const service = interaction.client.arenaWebsite;
  if (!service?.enabled) actions.fail('A weboldal kapcsolata nincs beállítva (WEBSITE_SYNC_URL, WEBSITE_SYNC_TOKEN).');
  await res.loading('Weboldal-statisztika…');
  let data;
  try {
    data = await service.getDiscordClicks(30);
  } catch {
    actions.fail('A weboldal most nem érhető el. Próbáld újra pár perc múlva.');
  }
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  const days = [...new Set(rows.map((row) => row.day))].sort();
  const last7From = days.length ? days[Math.max(0, days.length - 7)] : data?.to;
  const week = summarize(rows, last7From ?? '');
  const month = summarize(rows, data?.from ?? '');
  const top = month.sources.slice(0, 10).map(([source, count]) => `\`${String(count).padStart(5, ' ')}\` ${sourceLabel(source)}`);
  await res.show(ui.card({
    color: ui.COLORS.info,
    title: '🌐 Weboldal: Discord-gombok kattintásai',
    sections: [
      [
        ui.line('Utolsó 7 nap', `**${week.total}** kattintás`),
        ui.line('Utolsó 30 nap', `**${month.total}** kattintás`),
      ],
      top.length ? ['**Honnan (30 nap)**', ...top] : ['-# Még nincs mért kattintás.'],
      ['-# A kattintás a cs2hun.hu/discord linkre számít (nem a tényleges belépés). A TikTokon a cs2hun.hu/discord?src=tiktok linket érdemes használni, így külön látszik.'],
    ],
  }));
}

module.exports = {
  handlers: {
    weboldal: websiteClicks,
  },
  sourceLabel,
};

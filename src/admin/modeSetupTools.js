// /admin rush-beallitas – a CS2 Rush (3v3) mód egykattintásos beállítása (a tulajdonos kérése, 2026-11-29): rang, kategória,
// keresési csatorna, „létrehozás” hangszoba 3 fős csapatszobákkal, a csapatkereső és a rangválasztó (bevezető). A munka a
// services/lfgModeSetup.js-ben van; ez a lépések eredményét mutatja. Megismételhető (ami megvan, azt nem hozza létre újra).
const ui = require('./ui');
const actions = require('./actions');
const { setupRushMode } = require('../services/lfgModeSetup');

const STATUS_ICONS = {
  created: '✅',
  updated: '✅',
  exists: '☑️',
  skipped: '⏭️',
  failed: '❌',
};
const STATUS_TEXT = {
  created: 'létrehozva',
  updated: 'frissítve',
  exists: 'már megvolt',
  skipped: 'kihagyva',
  failed: 'nem sikerült',
};

async function rushSetup(interaction, res) {
  const lfgManager = interaction.client.lfgManager;
  if (!lfgManager || !interaction.guild) actions.fail('A csapatkereső most nem érhető el.');
  await res.loading('Roham mód beállítása…');
  const { ok, report } = await setupRushMode({
    guild: interaction.guild,
    lfgManager,
    tempVoice: interaction.client.tempVoiceManager ?? null,
  });
  const lines = report.map((item) => `${STATUS_ICONS[item.status] ?? '•'} **${item.label}** – ${STATUS_TEXT[item.status] ?? item.status}${item.detail ? `: ${item.detail}` : ''}`);
  await res.show(ui.card({
    color: ok ? ui.COLORS.success : ui.COLORS.error,
    title: ok ? '🏰 A Roham mód kész' : '🏰 A Roham mód beállítása részben sikerült',
    intro: ok
      ? 'A tagok mostantól a `/csapattárs mód: Roham` paranccsal kereshetnek társat (3 fős csapat, rang nélkül).'
      : 'Ami ❌, az nem jött létre (legtöbbször a bot jogai miatt: Szerepkörök kezelése, Csatornák kezelése, Szerver kezelése). Javítás után futtasd újra: ami már megvan, azt nem duplázza.',
    sections: [lines],
    footer: 'A parancs megismételhető. A @Roham rang pingelése a többi módrang szabályait követi (csak a /csapattárs-szal).',
  }));
}

// /admin csatorna csapatkereso – a gombos csapatkereső (services/lfgPanels.js) be- és kikapcsolása (próbaüzem, 2026-12-26).
async function teamFinderButtons(interaction, res) {
  const lfgManager = interaction.client.lfgManager;
  if (!lfgManager?.panels || !interaction.guild) actions.fail('A csapatkereső most nem érhető el.');
  const enable = interaction.options.getString('rendszer', true) === 'gombos';
  await res.loading(enable ? 'Gombos csapatkereső bekapcsolása…' : 'Visszaállítás a „létrehozás” szobákra…');
  const { ok, report } = await lfgManager.panels.setEnabled(interaction.guild, enable);
  const lines = report.map((item) => `${STATUS_ICONS[item.status] ?? '•'} **${item.label}** – ${item.detail}`);
  await res.show(ui.card({
    color: ok ? ui.COLORS.success : ui.COLORS.error,
    title: enable
      ? (ok ? 'A gombos csapatkereső be van kapcsolva' : 'A gombos csapatkereső részben kapcsolt be')
      : (ok ? 'Visszaállt a „létrehozás” szobás rendszer' : 'A visszaállítás részben sikerült'),
    intro: enable
      ? 'A „létrehozás” hangszobákat a tagok nem látják. Te adminisztrátorként igen: a tagok nézetét a Szerverbeállítások → Rangok → „Szerver megtekintése rangként” mutatja.'
      : 'A gombok lekerültek. A már megnyitott csapatszobák kiürülésig megmaradnak.',
    sections: [lines.length ? lines : ['Nem volt mit módosítani.']],
    footer: ok ? 'Bármikor visszaváltható ugyanezzel a paranccsal.' : 'Javítás után futtasd újra: ami már kész, azt nem duplázza.',
  }));
}

module.exports = {
  handlers: {
    'csatorna csapatkereso': teamFinderButtons,
    'rush-beallitas': rushSetup,
  },
  timeouts: {
    'csatorna csapatkereso': 120 * 1000,
    'rush-beallitas': 120 * 1000,
  },
};

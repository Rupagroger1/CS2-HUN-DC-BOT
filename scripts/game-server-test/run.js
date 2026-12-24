// A játékszerver-telepítő (.github/scripts/game-server-cybrancee.sh, „Game server (Cybrancee)” munkafolyamat) próbája egy
// kamu Cybrancee-panellel a gépen: a valódi bash-szkript fut, valódi HTTP-kérésekkel (curl), de a panel, a Metamod- és a
// CounterStrikeSharp-letöltés is kamu. A Cybrancee-hez és az internethez nem nyúl. Kell hozzá: bash, curl, jq.
//
//   node scripts/game-server-test/run.js
//
// A próbacsoportok egymástól függetlenek (mindegyiknek saját kamu panelje van), ezért egyszerre többet futtat
// (GS_TEST_JOBS, alapból 4; GS_TEST_JOBS=1 az eredeti, egymás utáni sor). Egymás után ~18 perc volt, így ~5 perc.
// Egy-egy csoport külön: GS_TEST_ONLY=21 (a csoport sorszáma, vesszővel több is).
// A kimenet csoportonként, az eredeti sorrendben jelenik meg.
'use strict';

const http = require('node:http');
const dgram = require('node:dgram');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, '.github', 'scripts', 'game-server-cybrancee.sh');
const SERVER_ID = '711efe60';
const KEY = 'kamu-panel-kulcs-123';
const GAMEINFO = [
  '"GameInfo"',
  '{',
  '\tFileSystem',
  '\t{',
  '\t\tSearchPaths',
  '\t\t{',
  '\t\t\tGame_LowViolence\tcsgo_lv // Perfect World content override',
  '',
  '\t\t\tGame\tcsgo',
  // Az igazi gameinfo.gi hosszú: nagy fájlnál a „grep -q | curl” csővezeték félbevágja az olvasást (curl: 23).
  ...Array.from({ length: 4000 }, (_, i) => `\t\t\t// kitöltő sor ${i} – a valódi fájlban itt további beállítások vannak`),
  '\t\t}',
  '\t}',
  '}',
  '',
].join('\n');

const DB_PASSWORD = 'titkos-adatbazis-jelszo-42';
const GSLT = 'GSLT-TITKOS-TOKEN-777';

// A K4-Arenas kiadás zip-je a valódi szerkezettel (K4-Arenas/{plugins,shared}, macOS-szeméttel együtt).
function buildK4Zip() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'k4-'));
  for (const file of ['K4-Arenas/plugins/K4-Arenas/K4-Arenas.dll', 'K4-Arenas/plugins/K4-Arenas/lang/en.json',
    'K4-Arenas/shared/K4-ArenaSharedApi/K4-ArenaSharedApi.dll', 'K4-Arenas/shared/KitsuneMenu/KitsuneMenu.dll',
    '__MACOSX/K4-Arenas/plugins/K4-Arenas/._K4-Arenas.dll']) {
    fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), 'x');
  }
  execFileSync('zip', ['-qr', 'K4-Arenas.zip', 'K4-Arenas', '__MACOSX'], { cwd: dir });
  return fs.readFileSync(path.join(dir, 'K4-Arenas.zip'));
}
const K4_ZIP = buildK4Zip();

// A kiegészítő pluginok kiadásai a valódi szerkezettel (háromféle gyökér, Windowsos natív könyvtárak, .pdb, a SimpleAdmin
// nem kellő részei) – a release/download útvonalukon szolgálja ki a kamu szerver.
const BOM = '\uFEFF';
function buildZip(name, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addon-'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  const roots = [...new Set(Object.keys(files).map((file) => file.split('/')[0]))];
  execFileSync('zip', ['-qr', name, ...roots], { cwd: dir });
  return fs.readFileSync(path.join(dir, name));
}
const CSS_ROOT = 'addons/counterstrikesharp';
// A K4-Arenas kiadásának bot-kiegészítője (K4-Arenas-Bots/{plugins,shared}, macOS-szeméttel).
const K4_BOTS_ZIP = buildZip('K4-Arenas-Bots.zip', {
  'K4-Arenas-Bots/plugins/K4-Arenas-Bots/K4-Arenas-Bots.dll': 'x',
  'K4-Arenas-Bots/shared/K4-ArenaSharedApi/K4-ArenaSharedApi.dll': 'bots-api',
  '__MACOSX/K4-Arenas-Bots/plugins/K4-Arenas-Bots/._K4-Arenas-Bots.dll': 'x',
});
const ADDON_ZIPS = {
  '/ghdl/NickFox007/AnyBaseLibCS2/releases/download/0.9.4/AnyBaseLib.zip': buildZip('AnyBaseLib.zip', {
    [`${CSS_ROOT}/shared/AnyBaseLib/AnyBaseLib.dll`]: 'x', [`${CSS_ROOT}/shared/AnyBaseLib/AnyBaseLib.pdb`]: 'x',
    [`${CSS_ROOT}/shared/AnyBaseLib/runtimes/win-x64/native/e_sqlite3.dll`]: 'x',
    [`${CSS_ROOT}/shared/AnyBaseLib/runtimes/linux-arm64/native/libe_sqlite3.so`]: 'x',
    [`${CSS_ROOT}/shared/AnyBaseLib/runtimes/linux-x64/native/libe_sqlite3.so`]: 'x',
  }),
  '/ghdl/NickFox007/PlayerSettingsCS2/releases/download/0.9.4/PlayerSettings.zip': buildZip('PlayerSettings.zip', {
    [`${CSS_ROOT}/plugins/PlayerSettings/PlayerSettings.dll`]: 'x', [`${CSS_ROOT}/shared/PlayerSettingsApi/PlayerSettingsApi.dll`]: 'x',
  }),
  '/ghdl/NickFox007/MenuManagerCS2/releases/download/1.4.1/MenuManager.zip': buildZip('MenuManager.zip', {
    [`${CSS_ROOT}/plugins/MenuManagerCore/MenuManagerCore.dll`]: 'x', [`${CSS_ROOT}/shared/MenuManagerApi/MenuManagerApi.dll`]: 'x',
  }),
  '/ghdl/daffyyyy/CS2-SimpleAdmin/releases/download/build-1.9.1/CS2-SimpleAdmin-1.9.1.zip': buildZip('sa.zip', {
    'counterstrikesharp/plugins/CS2-SimpleAdmin/CS2-SimpleAdmin.dll': 'x',
    'counterstrikesharp/plugins/CS2-SimpleAdmin/lang/en.json': '{"sa_prefix": "{lightred}[SA] {default}"}',
    'counterstrikesharp/plugins/CS2-SimpleAdmin/runtimes/win/lib/net10.0/x.dll': 'x',
    'counterstrikesharp/plugins/CS2-SimpleAdmin_FunCommands/CS2-SimpleAdmin_FunCommands.dll': 'x',
    'counterstrikesharp/plugins/CS2-SimpleAdmin_StealthModule/CS2-SimpleAdmin_StealthModule.dll': 'x',
    'counterstrikesharp/shared/CS2-SimpleAdminApi/CS2-SimpleAdminApi.dll': 'x',
  }),
  // A karbantartott pályaszavazó: verziós mappán belül addons/counterstrikesharp/…
  '/ghdl/M-archand/RockTheVote-CSS/releases/download/v2.4.0/RockTheVote-v2.4.0.zip': buildZip('rtv.zip', {
    [`RockTheVote-v2.4.0/${CSS_ROOT}/plugins/RockTheVote/RockTheVote.dll`]: 'x',
    [`RockTheVote-v2.4.0/${CSS_ROOT}/plugins/RockTheVote/lang/en.json`]: '{\n  // English\n  "rtv.prefix": "{red}[RTV]{default}"\n}',
    [`RockTheVote-v2.4.0/${CSS_ROOT}/plugins/RockTheVote/maplist.example.txt`]: 'de_dust2',
  }),
  // A menükezelő: plugins/ és shared/ a gyökérben.
  '/ghdl/schwarper/CS2MenuManager/releases/download/v1.0.43/CS2MenuManager-v43.zip': buildZip('mm.zip', {
    'plugins/CS2MenuManager_MenuManager/CS2MenuManager_MenuManager.dll': 'x', 'plugins/CS2MenuManager_MenuManager/CS2MenuManager_MenuManager.pdb': 'x',
    'shared/CS2MenuManager/CS2MenuManager.dll': 'x', 'shared/CS2MenuManager/config.toml': 'x = 1',
  }),
  '/ghdl/partiusfabaa/cs2-advertisement/releases/download/v1.0.8-recompile/Advertisement.zip': buildZip('Advertisement.zip', {
    [`${CSS_ROOT}/plugins/Advertisement/Advertisement.dll`]: 'x',
  }),
  // A skin-plugin: a tárgy-adatok 28 nyelven (ebből csak a magyar és az angol kell), és a saját gamedata-fájlja.
  '/ghdl/Nereziel/cs2-WeaponPaints/releases/download/build-466/WeaponPaints.zip': buildZip('WeaponPaints.zip', {
    [`${CSS_ROOT}/plugins/WeaponPaints/WeaponPaints.dll`]: 'x', [`${CSS_ROOT}/plugins/WeaponPaints/MySqlConnector.dll`]: 'x',
    [`${CSS_ROOT}/plugins/WeaponPaints/data/skins_hu.json`]: '[]', [`${CSS_ROOT}/plugins/WeaponPaints/data/skins_en.json`]: '[]',
    [`${CSS_ROOT}/plugins/WeaponPaints/data/skins_de.json`]: '[]', [`${CSS_ROOT}/plugins/WeaponPaints/data/gloves_ja.json`]: '[]',
    [`${CSS_ROOT}/plugins/WeaponPaints/lang/en.json`]: '{\n\t"wp_prefix": "{lightblue}[WeaponPaints] {default}",\n\t"None": "None"\n}',
    [`${CSS_ROOT}/gamedata/weaponpaints.json`]: '{}',
  }),
};
// A MultiAddonManager kiadása (tar.gz, a valódi szerkezettel: addons/metamod/*.vdf, addons/multiaddonmanager/bin, cfg).
function buildTarGz(name, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addon-tar-'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  const roots = [...new Set(Object.keys(files).map((file) => file.split('/')[0]))];
  execFileSync('tar', ['-czf', name, ...roots], { cwd: dir });
  return fs.readFileSync(path.join(dir, name));
}
ADDON_ZIPS['/ghdl/Source2ZE/MultiAddonManager/releases/download/v1.7.5/MultiAddonManager-v1.7.5-steamrt3.tar.gz'] = buildTarGz('mam.tar.gz', {
  'addons/metamod/multiaddonmanager.vdf': '"Metamod Plugin"\n{\n\t"alias"\t"multiaddonmanager"\n\t"file"\t"addons/multiaddonmanager/bin/multiaddonmanager"\n}\n',
  'addons/multiaddonmanager/bin/multiaddonmanager.so': 'kamu-so',
  'cfg/multiaddonmanager/multiaddonmanager.cfg': 'mm_extra_addons ""\n',
});
// A kamu kiadások lenyomatai (élesben: .github/scripts/addons.sha256).
const ADDON_HASHES = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'addon-hash-')), 'addons.sha256');
fs.writeFileSync(ADDON_HASHES, Object.entries(ADDON_ZIPS)
  .map(([url, content]) => `${crypto.createHash('sha256').update(content).digest('hex')}  ${path.basename(url)}\n`).join(''));
// A tulajdonos gyűjteménye a kamu Steamen (a pályák címével).
const COLLECTION_ID = '3828356540';
const COLLECTION_ITEMS = { 3139172262: 'Redline (1v1 Multi Arena)', 3172439876: 'am_blackline', 3356301765: '[Multi 1v1] Am Forgotten Yard' };
const CSS_DIR = '/game/csgo/addons/counterstrikesharp';
const SA_CONFIG = `${CSS_DIR}/configs/plugins/CS2-SimpleAdmin/CS2-SimpleAdmin.json`;
const WP_CONFIG = `${CSS_DIR}/configs/plugins/WeaponPaints/WeaponPaints.json`;
const MMC_CONFIG = `${CSS_DIR}/configs/plugins/MenuManagerCore/MenuManagerCore.json`;
const CS2MM_CONFIG = `${CSS_DIR}/shared/CS2MenuManager/config.toml`;
const RTV_LANG = `${CSS_DIR}/plugins/RockTheVote/lang`;
const SA_COMMANDS = `${CSS_DIR}/configs/plugins/CS2-SimpleAdmin/Commands.json`;
const SA_LANG = `${CSS_DIR}/plugins/CS2-SimpleAdmin/lang`;
const ADV_CONFIG = `${CSS_DIR}/configs/plugins/Advertisement/Advertisement.json`;
const ADMINS = `${CSS_DIR}/configs/admins.json`;
const REPO_FILE = (...parts) => fs.readFileSync(path.join(ROOT, 'game-server', ...parts), 'utf8');
const MENU_CONTROLS = JSON.parse(REPO_FILE('configs', 'menu_controls.json'));
const K4_CONFIG = '/game/csgo/addons/counterstrikesharp/configs/plugins/K4-Arenas/K4-Arenas.json';
// A CounterStrikeSharp a generált beállítófájl első sorába megjegyzést ír, és olvasáskor kihagyja a megjegyzéseket.
const K4_LANG = '/game/csgo/addons/counterstrikesharp/plugins/K4-Arenas/lang';
const KITSUNE_DIR = '/game/csgo/addons/counterstrikesharp/shared/KitsuneMenu';
const CORE_JSON = '/game/csgo/addons/counterstrikesharp/configs/core.json';
const K4_ORIGINAL_PREFIX = '{silver}[ {lime}K4-Arenas {silver}]';
const CS2HUN_PREFIX = '{silver}[ {lime}CS2-HUN {silver}]';
const HU_JSON = fs.readFileSync(path.join(ROOT, 'game-server', 'lang', 'K4-Arenas', 'hu.json'), 'utf8');
const CSS_CONFIG_HEADER = "// This configuration was automatically generated by CounterStrikeSharp for plugin 'K4-Arenas', at 2026/10/26 11:49:39\n";
const parseCssJson = (text) => JSON.parse(text.split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n'));

let failures = 0;
// Párhuzamos futásnál minden csoport a saját pufferébe ír (a sorai nem keverednek a többiével).
const output = new AsyncLocalStorage();
function check(name, condition, detail = '') {
  const line = `${condition ? 'PASS' : 'FAIL'}  ${name}${condition ? '' : `  -> ${detail}`}`;
  const buffer = output.getStore();
  if (buffer) buffer.push(line);
  else console.log(line);
  if (!condition) failures += 1;
}

// --- A próbacsoportok párhuzamos futtatása ---
const blocks = [];
const block = (fn) => blocks.push(fn);
async function runBlocks() {
  const jobs = Math.max(1, Math.floor(Number(process.env.GS_TEST_JOBS)) || 4);
  // GS_TEST_ONLY=21 vagy 3,21: csak ezek a csoportok (1-től számozva) – fejlesztés közben, egy csoport gyors kipróbálásához.
  const only = new Set(String(process.env.GS_TEST_ONLY ?? '').split(',').map(Number).filter((n) => n > 0));
  if (only.size) {
    for (let i = blocks.length - 1; i >= 0; i -= 1) if (!only.has(i + 1)) blocks.splice(i, 1);
    console.log(`Csak a(z) ${[...only].join(', ')}. próbacsoport fut.`);
  }
  const results = blocks.map(() => null);
  let next = 0;
  let printed = 0;
  // Egy csoport kimenete akkor jelenik meg, amikor ő és az összes előtte lévő végzett (az eredeti sorrend marad).
  const flush = () => {
    while (printed < results.length && results[printed]) {
      for (const line of results[printed]) console.log(line);
      printed += 1;
    }
  };
  const worker = async () => {
    while (next < blocks.length) {
      const index = next;
      next += 1;
      const lines = [];
      try {
        await output.run(lines, blocks[index]);
      } catch (error) {
        output.run(lines, () => check(`${index + 1}. próbacsoport: kivétellel megállt`, false, error?.stack ?? String(error)));
      }
      results[index] = lines;
      flush();
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, blocks.length) }, worker));
}

// --- Kamu panel ---

function createPanel({ uploadFails = false, flakyResources = false, noA2s = false, collectionMap = 'am_blackline' } = {}) {
  const files = new Map([['/game/csgo/gameinfo.gi', { content: GAMEINFO, modified: Date.now() - 3600_000 }]]);
  const dirs = new Set(['/', '/game', '/game/csgo']);
  const panel = {
    files, dirs, state: 'running', calls: [], uploads: [], pulls: [], power: [], authFailures: 0,
    port: 0, databases: [], dbCreates: 0, variables: {}, flakyAfterPower: false,
    // A futó pálya (A2S-lekérdezésre ezt adja); a Workshop-gyűjtemény pályája csak az újraindulás után jelenik meg.
    map: 'de_dust2', a2sPort: 0, a2sQueries: 0,
    // A panel konzolja (websocketen „send logs” kérésre ezeket küldi), és hogy ki kérte le.
    consoleLines: [], consoleAuths: [],
    // Újraindításkor élőben jövő konzolsorok (a websocketen bejelentkezett klienseknek), és a bejelentkezett kliensek.
    bootConsole: [], consoleClients: new Set(),
    // A „watch” próbájához: a bejelentkezés után kicsit később jövő élő sorok, és hogy utána összeomlik-e a szerver.
    watchLines: [], crashOnWatch: false,
    // Az „update” próbájához: a Steam elutasítása (pl. „bad_version”; null = listázza), hogy az újraindítás frissít-e,
    // és hogy a frissítés kiveszi-e a gameinfo.gi Metamod-sorát; a játékosok és botok száma (A2S); a munkafolyamat
    // futásai (GitHub API); és hogy a Steam válaszol-e.
    steamReject: null, updateFixes: true, updateWipesGameinfo: false, a2sPlayers: 3, a2sBots: 2, ghRuns: [], steamDown: false,
    // Az automatikus javítás próbájához: a legfrissebb CounterStrikeSharp a kamu GitHubon; hogy a frissítés után a fent lévő
    // CounterStrikeSharp összeomlasztja-e a szervert (mint az 1.41.9.7 után az 1.0.378); melyik változat javítja; és hogy
    // most összeomlik-e (indításkor rövid „running” után „offline”, napló és lekérdezési válasz nélkül).
    latestCss: '1.0.378', updateBreaksPlugins: false, fixedCss: null, crashing: false, crashes: 0,
    // A try-map próbájához: a panel konzolparancsai, és a Workshop-pályák (azonosító → belső név, arénák száma, a betöltés
    // konzolsorai). Ismeretlen azonosítónál a pálya nem töltődik be.
    commands: [], workshopMaps: {},
    // A mentés (backup) próbájához: a csomag panel-mentés kerete, a panel-mentések és a szerveren tömörítések.
    backupLimit: 2, backups: [], compresses: [],
  };
  const addDir = (dir) => {
    let current = '';
    for (const part of dir.split('/').filter(Boolean)) {
      current += `/${part}`;
      dirs.add(current);
    }
  };
  const addFile = (file, content = '', modified = Date.now()) => {
    addDir(path.posix.dirname(file));
    files.set(file, { content, modified });
  };
  panel.addFile = addFile;
  panel.addDir = addDir;
  panel.renames = [];
  const listing = (dir) => {
    const norm = dir.replace(/\/+$/, '') || '/';
    if (!dirs.has(norm)) return null;
    const children = new Map();
    for (const d of dirs) {
      if (d !== norm && path.posix.dirname(d) === norm) children.set(path.posix.basename(d), { is_file: false, modified: Date.now() });
    }
    for (const [file, info] of files) {
      if (path.posix.dirname(file) === norm) children.set(path.posix.basename(file), { is_file: true, modified: info.modified, size: info.content.length });
    }
    return [...children].map(([name, info]) => ({
      object: 'file_object',
      attributes: {
        name, is_file: info.is_file, is_symlink: false, size: info.size ?? 0,
        // A Pterodactyl ISO-időt ad időzónával; a node lehet nem UTC.
        modified_at: new Date(info.modified).toISOString().replace('Z', '+00:00'),
      },
    }));
  };
  // Újraindításkor: ha a CounterStrikeSharp fent van és a gameinfo.gi-ben ott a Metamod sora, friss napló készül.
  const LOG = '/game/csgo/addons/counterstrikesharp/logs/log-all20261027.txt';
  const appendLog = (text) => addFile(LOG, `${files.get(LOG)?.content ?? ''}${text}`, Date.now());
  const boot = () => {
    for (const send of panel.consoleClients) for (const line of panel.bootConsole) send({ event: 'console output', args: [line] });
    const gameinfo = files.get('/game/csgo/gameinfo.gi')?.content ?? '';
    if (!dirs.has('/game/csgo/addons/counterstrikesharp') || !gameinfo.includes('csgo/addons/metamod')) return;
    appendLog('CounterStrikeSharp betöltve\n');
    if (dirs.has(`${CSS_DIR}/plugins/RockTheVote`)) appendLog('[INFO] (cssharp:PluginContext) Finished loading plugin RockTheVote\n');
    if (dirs.has(`${CSS_DIR}/plugins/CS2HUN`)) appendLog('[INFO] (cssharp:PluginContext) Finished loading plugin CS2HUN\n');
    if (dirs.has(`${CSS_DIR}/plugins/WeaponPaints`)) {
      // A skin-plugin üres adatbázis-beállítással kivételt dob (DatabaseHost nélkül nem indul).
      let wp = {};
      try { wp = files.has(WP_CONFIG) ? parseCssJson(files.get(WP_CONFIG).content) : {}; } catch { wp = {}; }
      appendLog(wp.DatabaseHost === 'db.kamu.hu' && wp.DatabasePassword === DB_PASSWORD
        ? '[INFO] (cssharp:PluginContext) Finished loading plugin WeaponPaints\n'
        : '[EROR] (cssharp:PluginContext) Failed to load plugin WeaponPaints\nSystem.Exception: You need to setup Database credentials in config!\n');
    }
    if (dirs.has(`${CSS_DIR}/plugins/Advertisement`)) {
      // A plugin csak akkor írja meg a saját (angol) beállítását, ha még nincs.
      if (!files.has(ADV_CONFIG)) addFile(ADV_CONFIG, '{"WelcomeMessage": {"Message": "Welcome"}}');
      appendLog('[INFO] (cssharp:PluginContext) Finished loading plugin Advertisement\n');
    }
    if (dirs.has(`${CSS_DIR}/plugins/CS2-SimpleAdmin`)) {
      let sa = {};
      try { sa = files.has(SA_CONFIG) ? parseCssJson(files.get(SA_CONFIG).content).DatabaseConfig ?? {} : {}; } catch { sa = { hibas: true }; }
      // A SimpleAdmin frissítés-ellenőrzése (a saját weboldalán) időnként időtúllépéssel hibát ír: ártalmatlan.
      if (panel.saVersionTimeout) {
        appendLog('[EROR] plugin:CS2-SimpleAdmin (RELEASE) An error occurred while checking version.\n'
          + '    System.Threading.Tasks.TaskCanceledException: The request was canceled due to the configured HttpClient.Timeout of 3 seconds elapsing.\n'
          + '     ---> System.TimeoutException: A task was canceled.\n');
      }
      appendLog(sa.DatabaseType === 'MySQL' && sa.DatabaseHost === 'db.kamu.hu' && sa.DatabasePassword === DB_PASSWORD
        ? '[INFO] (cssharp:PluginContext) Finished loading plugin CS2-SimpleAdmin\n'
        : '[EROR] (plugin:CS2-SimpleAdmin) Unable to connect to the database\nMySqlConnector.MySqlException: Access denied for user \'u7_kamu\'\n   at MySqlConnector.Core.ServerSession.ConnectAsync\n');
    }
    if (!dirs.has('/game/csgo/addons/counterstrikesharp/plugins/K4-Arenas')) return;
    // A K4-Arenas első indításkor elkészíti a beállítófájlját (még a gyári adatbázissal).
    if (!files.has(K4_CONFIG)) {
      addFile(K4_CONFIG, CSS_CONFIG_HEADER + JSON.stringify({
        'use-predefined-config': true,
        'database-settings': { host: 'localhost', username: 'root', database: 'database', password: 'password', port: 3306, sslmode: 'preferred', 'table-prefix': '', 'table-purge-days': 30 },
        'round-settings': [
          { TranslationName: 'k4.rounds.rifle', TeamSize: 1 },
          { TranslationName: 'k4.rounds.sniper', TeamSize: 1 },
          { TranslationName: 'k4.rounds.pistol', TeamSize: 1 },
          { TranslationName: 'k4.rounds.scout', TeamSize: 1, PrimaryWeapon: 'weapon_ssg08' },
          { TranslationName: 'k4.rounds.awp', TeamSize: 1, PrimaryWeapon: 'weapon_awp' },
          { TranslationName: 'k4.rounds.knife', TeamSize: 1 },
          { TranslationName: 'k4.rounds.2vs2', TeamSize: 2, EnabledByDefault: false },
          { TranslationName: 'k4.rounds.3vs3', TeamSize: 3, EnabledByDefault: false },
        ],
        'default-weapon-settings': { 'default-rifle': null, 'default-round': 'k4.rounds.sniper' },
        'allowed-weapon-prefs': { rifle: true, sniper: true, smg: true, lmg: true, shotgun: true, pistol: true },
        ConfigVersion: 10,
      }, null, 2));
    }
    const db = parseCssJson(files.get(K4_CONFIG).content)['database-settings'];
    appendLog(db.host === 'db.kamu.hu' && db.password === DB_PASSWORD
      ? '[INFO] (plugin:K4-Arenas) Database connected, tables ready\n'
      : '[EROR] (plugin:K4-Arenas) Unable to connect to any of the specified MySQL hosts\n');
  };

  const dbView = (db, withPassword) => ({
    object: 'server_database',
    attributes: {
      id: 'db1', host: { address: 'db.kamu.hu', port: 3306 }, name: db.name, username: db.username,
      connections_from: db.remote, max_connections: 0,
      ...(withPassword ? { relationships: { password: { object: 'database_password', attributes: { password: db.password } } } } : {}),
    },
  });
  const json = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const readBody = (req) => new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });

  panel.server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const body = await readBody(req);
    panel.calls.push(`${req.method} ${url.pathname}`);

    // Kamu letöltések (Metamod-tükör és GitHub API).
    if (url.pathname === '/mms/mmsource-latest-linux') { res.end('mmsource-2.0.0-git1483-linux.tar.gz\n'); return; }
    if (url.pathname === '/mms/mmsource-2.0.0-git1483-linux.tar.gz') { res.end(Buffer.alloc(2048, 1)); return; }
    if (url.pathname === '/gh/repos/roflmuffin/CounterStrikeSharp/releases/latest') {
      const base = `http://127.0.0.1:${panel.port}/dl`;
      const v = panel.latestCss;
      json(res, 200, { tag_name: `v${v}`, assets: [
        { name: `counterstrikesharp-linux-${v}.zip`, browser_download_url: `${base}/css-linux.zip` },
        { name: `counterstrikesharp-with-runtime-windows-${v}.zip`, browser_download_url: `${base}/css-win.zip` },
        { name: `counterstrikesharp-with-runtime-linux-${v}.zip`, browser_download_url: `${base}/counterstrikesharp-with-runtime-linux-${v}.zip` },
      ] });
      return;
    }
    if (url.pathname === '/gh/repos/KitsuneLab-Development/K4-Arenas/releases/latest') {
      json(res, 200, { tag_name: 'v2.0.8', assets: [
        { name: 'K4-Arenas-Bots.zip', browser_download_url: `http://127.0.0.1:${panel.port}/dl/bots.zip` },
        { name: 'K4-Arenas.zip', browser_download_url: `http://127.0.0.1:${panel.port}/dl/K4-Arenas.zip` },
      ] });
      return;
    }
    if (url.pathname === '/dl/K4-Arenas.zip') { res.end(K4_ZIP); return; }
    if (url.pathname === '/dl/bots.zip') { res.end(K4_BOTS_ZIP); return; }
    if (ADDON_ZIPS[url.pathname]) { res.end(ADDON_ZIPS[url.pathname]); return; }
    if (url.pathname === '/steam/ISteamRemoteStorage/GetCollectionDetails/v1/') {
      const id = new URLSearchParams(body.toString()).get('publishedfileids[0]');
      json(res, 200, { response: { collectiondetails: [id === COLLECTION_ID
        ? { publishedfileid: id, result: 1, children: Object.keys(COLLECTION_ITEMS).map((child) => ({ publishedfileid: child, sortorder: 1, filetype: 0 })) }
        : { publishedfileid: id, result: 9 }] } });
      return;
    }
    if (url.pathname === '/steam/ISteamRemoteStorage/GetPublishedFileDetails/v1/') {
      const params = new URLSearchParams(body.toString());
      const ids = [...params.keys()].filter((key) => key.startsWith('publishedfileids')).map((key) => params.get(key));
      json(res, 200, { response: { publishedfiledetails: ids.map((id) => (COLLECTION_ITEMS[id]
        ? { publishedfileid: id, result: 1, title: COLLECTION_ITEMS[id], consumer_app_id: 730 } : { publishedfileid: id, result: 9 })) } });
      return;
    }
    if (url.pathname === '/steam/ISteamApps/GetServersAtAddress/v1/') {
      if (panel.steamDown) { res.writeHead(503); res.end('down'); return; }
      const addr = `127.0.0.1:${panel.a2sPort}`;
      // A leállt szervert a Steam nem listázza.
      json(res, 200, { response: { success: true, servers: [
        { addr: '127.0.0.1:60410', appid: 252490, gamedir: 'rust', gameport: 60408 },
        ...(panel.state === 'running' ? [{ addr, appid: 730, gamedir: 'csgo', gameport: panel.a2sPort, ...(panel.steamReject ? { reject: panel.steamReject } : {}) }] : []),
      ] } });
      return;
    }
    if (url.pathname === '/steam/ISteamApps/UpToDateCheck/v1/') {
      json(res, 200, { response: { success: true, up_to_date: false, required_version: 14196, message: 'Server version required: 1.41.9.6' } });
      return;
    }
    if (url.pathname === '/gh/repos/Rupagroger1/CS2-HUN-DC-BOT/actions/workflows/game-server-cybrancee.yml/runs') {
      json(res, 200, { total_count: panel.ghRuns.length, workflow_runs: panel.ghRuns });
      return;
    }
    if (url.pathname.startsWith('/dl/')) { res.end(Buffer.alloc(4096, 2)); return; }

    // Aláírt feltöltési cím (a node-ra, kulcs nélkül, tokennel).
    if (url.pathname === '/upload/file') {
      if (url.searchParams.get('token') !== 'alairt' || uploadFails) { json(res, 413, { error: 'too large' }); return; }
      const name = /filename="([^"]+)"/.exec(body.toString('latin1'))?.[1];
      const dir = url.searchParams.get('directory');
      panel.uploads.push({ name, dir, bytes: body.length, raw: body.toString('latin1') });
      addFile(`${dir}/${name}`, 'archive');
      res.end('');
      return;
    }

    const prefix = `/api/client/servers/${SERVER_ID}`;
    if (req.headers.authorization !== `Bearer ${KEY}` || !url.pathname.startsWith(prefix)) {
      panel.authFailures += 1;
      json(res, 403, { errors: [{ code: 'AccessDeniedHttpException' }] });
      return;
    }
    const route = url.pathname.slice(prefix.length) || '/';
    const payload = () => JSON.parse(body.toString('utf8') || '{}');
    const backupView = (b) => ({ object: 'backup', attributes: { uuid: b.uuid, name: b.name, ignored_files: b.ignored.split('\n').filter(Boolean),
      is_successful: b.completedAt ? true : false, is_locked: b.isLocked, bytes: b.completedAt ? 5 * 1048576 : 0,
      created_at: '2026-12-21T19:00:00+00:00', completed_at: b.completedAt ?? null } });
    const backupMatch = /^\/backups\/([0-9a-f-]+)$/.exec(route);
    if (req.method === 'GET' && backupMatch) {
      const found = panel.backups.find((b) => b.uuid === backupMatch[1]);
      if (!found) { json(res, 404, { errors: [] }); return; }
      json(res, 200, backupView(found)); return;
    }
    switch (`${req.method} ${route}`) {
      case 'GET /backups': json(res, 200, { object: 'list', data: panel.backups.map(backupView) }); return;
      case 'POST /backups': {
        if (panel.backups.length >= panel.backupLimit) { json(res, 400, { errors: [{ detail: 'backup limit' }] }); return; }
        const { name, ignored = '', is_locked: isLocked = false } = payload();
        const backup = { uuid: crypto.randomUUID(), name, ignored, isLocked, completedAt: null };
        panel.backups.push(backup);
        // Mint az igazi panel: a mentés a háttérben készül, kicsit később lesz kész.
        setTimeout(() => { backup.completedAt = '2026-12-21T19:01:00+00:00'; }, 1500);
        json(res, 200, backupView(backup)); return;
      }
      case 'POST /files/compress': {
        const { root, files: names } = payload();
        panel.compresses.push({ root, files: names });
        const name = `archive-2026-12-21T190000Z-${panel.compresses.length}.tar.gz`;
        const inside = [...files.keys()].filter((file) => names.some((n) => file === `${root}/${n}` || file.startsWith(`${root}/${n}/`)));
        addFile(`${root}/${name}`, `tar:${inside.join(',')}`);
        json(res, 200, { object: 'file_object', attributes: { name, size: 1024, is_file: true } }); return;
      }
      case 'GET /websocket': json(res, 200, { data: { token: 'kamu-jwt', socket: `ws://127.0.0.1:${panel.port}/api/servers/uuid-kamu/ws` } }); return;
      case 'GET /': json(res, 200, { attributes: { name: 'CSGO 2', identifier: SERVER_ID, limits: { disk: 61440, memory: 6144 }, feature_limits: { databases: 1, backups: panel.backupLimit, allocations: 2 }, relationships: { allocations: { object: 'list', data: [
        { object: 'allocation', attributes: { id: 2, ip: '10.0.0.9', ip_alias: null, port: 27020, is_default: false } },
        { object: 'allocation', attributes: { id: 1, ip: '127.0.0.1', ip_alias: null, port: panel.a2sPort, is_default: true } },
      ] } } } }); return;
      case 'GET /startup': {
        const collection = panel.variables.HOST_WORKSHOP_COLLECTION ?? '';
        // A MAX_PLAYERS alapból nem írható át (mint egyes csomagoknál); a set-slots próbája átírhatóvá teszi (maxPlayersEditable).
        const variable = (env, value, rules = 'required|string|max:20') => ({ object: 'egg_variable', attributes: { env_variable: env, server_value: value, default_value: '', is_editable: env !== 'MAX_PLAYERS' || panel.maxPlayersEditable === true, rules } });
        json(res, 200, { object: 'list', data: [
          variable('SRCDS_MAP', 'de_dust2'), variable('HOST_WORKSHOP_COLLECTION', collection), variable('STEAM_ACC', GSLT),
          variable('MAX_PLAYERS', panel.variables.MAX_PLAYERS ?? '16'),
        ], meta: {
          startup_command: `./game/cs2.sh -dedicated +map de_dust2 +host_workshop_collection ${collection} +sv_setsteamaccount ${GSLT}`,
          raw_startup_command: './game/cs2.sh -dedicated +map {{SRCDS_MAP}} +host_workshop_collection {{HOST_WORKSHOP_COLLECTION}} +sv_setsteamaccount {{STEAM_ACC}}',
        } });
        return;
      }
      case 'GET /resources':
        // Az igazi panel újraindítás közben egyszer nem JSON-t adott (jq: parse error), ezt utánozzuk.
        if (flakyResources && panel.flakyAfterPower) {
          panel.flakyAfterPower = false;
          res.writeHead(200, { 'content-type': 'text/plain' });
          res.end('no healthy upstream');
          return;
        }
        json(res, 200, { attributes: { current_state: panel.state, resources: { disk_bytes: 40 * 1024 ** 3 } } }); return;
      case 'POST /command': {
        const { command } = payload();
        panel.commands.push(command);
        const [verb, arg] = command.split(' ');
        const load = (name, arenas, lines = []) => setTimeout(() => {
          for (const send of panel.consoleClients) for (const line of lines) send({ event: 'console output', args: [line] });
          panel.map = name;
          appendLog(`[INFO] plugin:CS2HUN CS2HUN: ${name}: ${arenas} aréna (${arenas * 2} kezdőpontból).\n`);
        }, 1500);
        if (verb === 'host_workshop_map' && panel.workshopMaps[arg]) {
          const map = panel.workshopMaps[arg];
          load(map.name, map.arenas, map.console);
        }
        if (verb === 'host_workshop_collection') load(collectionMap, 25);
        // Az árnyék önellenőrzése (Arena/Shadow.cs): a plugin sorai, a végén az összegzés.
        if (verb === 'css_arnyekteszt' && panel.shadowLines) {
          setTimeout(() => appendLog(panel.shadowLines.map((l) => `[INFO] plugin:CS2HUN CS2HUN: ${l}\n`).join('')), 1200);
        }
        res.writeHead(204); res.end(); return;
      }
      case 'POST /power': {
        const { signal } = payload();
        panel.power.push(signal);
        panel.flakyAfterPower = true;
        if (signal === 'stop') panel.state = 'offline';
        // Mint az igazi panelnél: újraindítás jele után még kb. 1 mp-ig a régi „running” állapot látszik, csak utána
        // indul újra (ekkor jön az új pálya és a friss napló).
        const startUp = () => {
          panel.state = 'starting';
          // A Cybrancee indításkor frissít: a frissített szervert a Steam újra listázza; a frissítés a gameinfo.gi-t
          // a gyárira cserélheti (a Metamod sora nélkül).
          if (panel.steamReject === 'bad_version' && panel.updateFixes) {
            panel.steamReject = null;
            if (panel.updateWipesGameinfo) files.set('/game/csgo/gameinfo.gi', { content: GAMEINFO, modified: Date.now() });
            if (panel.updateBreaksPlugins) panel.crashing = true;
          }
          setTimeout(() => {
            panel.map = panel.variables.HOST_WORKSHOP_COLLECTION ? collectionMap : 'de_dust2';
            if (panel.crashing) {
              // A pálya betöltésekor összeomlik (napló nélkül); a panel nem indítja újra.
              panel.state = 'running';
              panel.crashes += 1;
              setTimeout(() => { panel.state = 'offline'; }, 1500);
              return;
            }
            boot();
            panel.state = 'running';
          }, 1200);
        };
        if (signal === 'start') startUp();
        if (signal === 'restart') setTimeout(startUp, 1200);
        res.writeHead(204); res.end(); return;
      }
      case 'GET /files/list': {
        const data = listing(url.searchParams.get('directory'));
        if (!data) { json(res, 404, { errors: [] }); return; }
        json(res, 200, { object: 'list', data }); return;
      }
      case 'GET /files/contents': {
        const file = files.get(url.searchParams.get('file'));
        if (!file) { json(res, 404, { errors: [] }); return; }
        res.end(file.content); return;
      }
      case 'POST /files/write': addFile(url.searchParams.get('file'), body.toString('utf8')); res.writeHead(204); res.end(); return;
      case 'GET /files/upload': json(res, 200, { object: 'signed_url', attributes: { url: `http://127.0.0.1:${panel.port}/upload/file?token=alairt` } }); return;
      case 'POST /files/pull': {
        const { url: from, directory, filename } = payload();
        panel.pulls.push({ from, directory, filename });
        addFile(`${directory}/${filename}`, 'archive');
        res.writeHead(204); res.end(); return;
      }
      case 'POST /files/decompress': {
        const { root, file } = payload();
        if (!files.has(`${root}/${file}`)) { json(res, 404, { errors: [] }); return; }
        if (/^mmsource/.test(file)) { addFile(`${root}/addons/metamod/bin/linuxsteamrt64/libserver.so`, 'mm'); addFile(`${root}/addons/metamod.vdf`, 'vdf'); }
        if (/^counterstrikesharp/.test(file)) {
          if (panel.fixedCss && file.includes(`-${panel.fixedCss}.zip`)) panel.crashing = false;
          addDir(`${root}/addons/counterstrikesharp/plugins`);
          addFile(`${root}/addons/metamod/counterstrikesharp.vdf`, 'vdf');
          if (!files.has(CORE_JSON)) addFile(CORE_JSON, '{\n    "PublicChatTrigger": [ "!" ],\n    "ServerLanguage": "en",\n    "PluginHotReloadEnabled": true\n}\n');
        }
        if (/^cs2hun-addons/.test(file)) {
          for (const dir of ['plugins/Advertisement', 'plugins/MenuManagerCore', 'plugins/PlayerSettings', 'shared/AnyBaseLib', 'shared/CS2-SimpleAdminApi']) addDir(`${CSS_DIR}/${dir}`);
          addFile(`${SA_LANG}/en.json`, '{"sa_prefix": "{lightred}[SA] {default}", "sa_kick": "Kick"}');
          // A gyári nyelvi fájlok BOM-mal és „//” megjegyzéssel (a jq így nem olvasná).
          addFile(`${RTV_LANG}/en.json`, `${BOM}{\n  // English\n  "rtv.prefix": "{red}[RTV]{default}",\n  "votemap.prefix": "{red}[VoteMap]{default}",\n  "extendtime.prefix": "{red}[VoteExtend]{default}",\n  "nextmap": "Next map: {0}"\n}`);
          addFile(`${RTV_LANG}/hu.json`, `${BOM}{\n  // Hungarian\n  "rtv.prefix": "{red}[RTV]{default}",\n  "votemap.prefix": "{red}[VoteMap]{default}",\n  "extendtime.prefix": "{red}[VoteExtend]{default}",\n  "nextmap": "A köv. pálya ez lesz: {0}",\n  "general.changing-map": "A térkép módosítása {zöldre}{0}"\n}`);
          addFile(`${CSS_DIR}/plugins/RockTheVote/maplist.txt`, '//Put your map list here\nde_dust2\n');
          if ((panel.uploads.filter((u) => u.name === file).pop()?.raw ?? '').includes('plugins/WeaponPaints/WeaponPaints.dll')) {
            // A CounterStrikeSharp az új plugint azonnal betölti: ekkor már kell a beállítása (adatbázis).
            panel.wpConfigAtExtract = files.get(WP_CONFIG)?.content ?? null;
            addDir(`${CSS_DIR}/plugins/WeaponPaints`);
            addFile(`${CSS_DIR}/plugins/WeaponPaints/lang/en.json`, '{\n\t"wp_prefix": "{lightblue}[WeaponPaints] {default}",\n\t"None": "None"\n}');
          }
          // A saját plugin csak akkor van a csomagban, ha a munkafolyamat lefordította.
          if ((panel.uploads.filter((u) => u.name === file).pop()?.raw ?? '').includes('plugins/CS2HUN/CS2HUN.dll')) addDir(`${CSS_DIR}/plugins/CS2HUN`);
          // A MultiAddonManager csak a kattintható szavazómenühöz (vote_panorama.json WorkshopId) van a csomagban.
          if ((panel.uploads.filter((u) => u.name === file).pop()?.raw ?? '').includes('addons/metamod/multiaddonmanager.vdf')) {
            addFile(`${root}/addons/metamod/multiaddonmanager.vdf`, 'vdf');
            addFile(`${root}/addons/multiaddonmanager/bin/multiaddonmanager.so`, 'so');
          }
        }
        if (/^k4-arenas/.test(file)) {
          addDir(`${root}/addons/counterstrikesharp/shared/K4-ArenaSharedApi`);
          // A csomag a gyári nyelvi fájlokat hozza (K4-Arenas előtaggal) – minden telepítés felülírja őket.
          for (const lang of ['en', 'pl']) addFile(`${K4_LANG}/${lang}.json`, JSON.stringify({ 'k4.general.prefix': K4_ORIGINAL_PREFIX, 'k4.rounds.rifle': `Rifle-${lang}` }, null, 2));
        }
        res.writeHead(204); res.end(); return;
      }
      case 'GET /databases': {
        const withPassword = url.searchParams.get('include') === 'password';
        json(res, 200, { object: 'list', data: panel.databases.map((db) => dbView(db, withPassword)) }); return;
      }
      case 'POST /databases': {
        const { database, remote } = payload();
        panel.dbCreates += 1;
        const db = { name: `s7_${database}`, username: 'u7_kamu', remote, password: DB_PASSWORD };
        panel.databases.push(db);
        json(res, 200, dbView(db, url.searchParams.get('include') === 'password')); return;
      }
      case 'PUT /startup/variable': {
        const { key, value } = payload();
        panel.variables[key] = value;
        json(res, 200, { object: 'egg_variable', attributes: { env_variable: key, server_value: value } }); return;
      }
      case 'POST /files/delete': {
        const { root, files: names } = payload();
        for (const name of names) {
          const target = `${root}/${name}`;
          files.delete(target);
          // A Pterodactyl a mappát a tartalmával együtt törli.
          for (const file of [...files.keys()]) if (file.startsWith(`${target}/`)) files.delete(file);
          for (const dir of [...dirs]) if (dir === target || dir.startsWith(`${target}/`)) dirs.delete(dir);
        }
        res.writeHead(204); res.end(); return;
      }
      case 'PUT /files/rename': {
        const { root, files: moves } = payload();
        for (const { from, to } of moves) {
          // A gyökérből („/”) is lehet áthelyezni: path.posix.join, hogy ne legyen „//” az útvonal elején.
          const source = path.posix.join(root, from);
          const target = path.posix.join(root, to);
          if (files.has(target) || dirs.has(target)) { json(res, 400, { errors: [{ detail: 'a cél már létezik' }] }); return; }
          panel.renames.push(`${from} -> ${to}`);
          for (const [file, info] of [...files]) {
            if (file === source || file.startsWith(`${source}/`)) {
              files.delete(file);
              addFile(target + file.slice(source.length), info.content, info.modified);
            }
          }
          for (const dir of [...dirs]) {
            if (dir === source || dir.startsWith(`${source}/`)) { dirs.delete(dir); addDir(target + dir.slice(source.length)); }
          }
        }
        res.writeHead(204); res.end(); return;
      }
      case 'POST /files/create-folder': {
        const { root, name } = payload();
        addDir(`${root}/${name}`);
        res.writeHead(204); res.end(); return;
      }
      default: json(res, 404, { errors: [{ detail: `ismeretlen: ${req.method} ${route}` }] });
    }
  });
  // Kamu A2S (UDP): challenge-et kér, a challenge-dzsel ismételt kérésre a szerver adatait adja – csak futó szervernél.
  const udp = dgram.createSocket('udp4');
  const CHALLENGE = Buffer.from([1, 2, 3, 4]);
  udp.on('message', (msg, rinfo) => {
    if (noA2s || panel.state !== 'running') return;
    panel.a2sQueries += 1;
    const header = Buffer.from([0xff, 0xff, 0xff, 0xff]);
    const request = Buffer.concat([header, Buffer.from('TSource Engine Query\0', 'latin1')]);
    if (msg.equals(request)) {
      udp.send(Buffer.concat([header, Buffer.from([0x41]), CHALLENGE]), rinfo.port, rinfo.address);
      return;
    }
    if (!msg.equals(Buffer.concat([request, CHALLENGE]))) return;
    const str = (text) => Buffer.from(`${text}\0`, 'utf8');
    udp.send(Buffer.concat([header, Buffer.from([0x49, 17]), str('CS2 HUN | 1v1 Aréna'), str(panel.map), str('csgo'), str('Counter-Strike 2'),
      Buffer.from([0xda, 0x02, panel.a2sPlayers, panel.a2sMax ?? 16, panel.a2sBots, 0x64, 0x6c, 0, 1])]), rinfo.port, rinfo.address);
  });
  // A konzol websocketje (Pterodactyl Wings): a böngésző címe (Origin) és a token kell, utána „send logs” -> előzmények.
  panel.server.on('upgrade', (req, sock) => {
    sock.on('error', () => {});
    sock.on('close', () => { for (const client of panel.consoleClients) if (client.sock === sock) panel.consoleClients.delete(client); });
    if (req.headers.origin !== `http://127.0.0.1:${panel.port}`) { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const send = (event) => {
      if (sock.destroyed) return;
      const payload = Buffer.from(JSON.stringify(event));
      const head = payload.length < 126 ? Buffer.from([0x81, payload.length]) : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 255]);
      sock.write(Buffer.concat([head, payload]));
    };
    send.sock = sock;
    let buffer = Buffer.alloc(0);
    sock.on('data', (data) => {
      buffer = Buffer.concat([buffer, data]);
      while (buffer.length >= 2) {
        let length = buffer[1] & 0x7f;
        let offset = 2;
        if (length === 126) { length = buffer.readUInt16BE(2); offset = 4; }
        if (buffer.length < offset + 4 + length) return;
        const mask = buffer.subarray(offset, offset + 4);
        const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length).map((b, i) => b ^ mask[i % 4]));
        const opcode = buffer[0] & 0x0f;
        buffer = buffer.subarray(offset + 4 + length);
        if (opcode === 8) { panel.consoleClients.delete(send); sock.end(); return; }
        const message = JSON.parse(payload.toString('utf8'));
        if (message.event === 'auth') {
          panel.consoleAuths.push(message.args[0]);
          if (message.args[0] === 'kamu-jwt') panel.consoleClients.add(send);
          send(message.args[0] === 'kamu-jwt' ? { event: 'auth success' } : { event: 'jwt error', args: ['rossz token'] });
          send({ event: 'status', args: [panel.state] });
          if (message.args[0] === 'kamu-jwt' && (panel.watchLines.length || panel.crashOnWatch)) {
            setTimeout(() => {
              for (const line of panel.watchLines) send({ event: 'console output', args: [line] });
              if (panel.crashOnWatch) {
                panel.state = 'offline';
                send({ event: 'daemon message', args: ['Server marked as offline...'] });
              }
            }, 1500);
          }
        } else if (message.event === 'send logs') {
          for (const line of panel.consoleLines) send({ event: 'console output', args: [line] });
        }
      }
    });
  });
  const close = panel.server.close.bind(panel.server);
  panel.server.close = (...args) => { udp.close(); return close(...args); };
  return new Promise((resolve) => {
    udp.bind(0, '127.0.0.1', () => {
      panel.a2sPort = udp.address().port;
      panel.server.listen(0, '127.0.0.1', () => {
        panel.port = panel.server.address().port;
        resolve(panel);
      });
    });
  });
}

// A próbák (a K4-Arenaséi is) alapból „k4” módban futnak, a repó aréna-módjától (game-server/configs/arena.json)
// függetlenül: a repó game-server mappájának másolata, „k4” móddal. Az „instant” módot a saját próbái állítják be.
const K4_MODE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-k4mode-'));
fs.cpSync(path.join(ROOT, 'game-server'), K4_MODE_DIR, { recursive: true, filter: (src) => !/[\\/](bin|obj)$/.test(src) });
fs.writeFileSync(path.join(K4_MODE_DIR, 'configs', 'arena.json'), JSON.stringify({ Mode: 'k4' }));
process.on('exit', () => fs.rmSync(K4_MODE_DIR, { recursive: true, force: true }));

// A chat-üzenet szövege a css_uzenet parancsból (base64 UTF-8), vagy null, ha nem ilyen parancs.
function chatText(command) {
  const match = /^css_uzenet ([A-Za-z0-9+/=]+)$/.exec(command);
  return match ? Buffer.from(match[1], 'base64').toString('utf8') : null;
}

function runScript(panel, { action, dryRun = false, key = KEY, value = '', env: extraEnv = {} }) {
  return new Promise((resolve) => {
    const env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PANEL_URL: `http://127.0.0.1:${panel.port}`,
      SERVER_ID,
      PANEL_API_KEY: key,
      GITHUB_TOKEN: 'kamu-github',
      ACTION: action,
      VALUE: value,
      DRY_RUN: dryRun ? 'true' : 'false',
      MMS_DROP: `http://127.0.0.1:${panel.port}/mms`,
      GITHUB_API: `http://127.0.0.1:${panel.port}/gh`,
      GITHUB_DOWNLOAD: `http://127.0.0.1:${panel.port}/ghdl`,
      ADDON_HASHES,
      STEAM_API: `http://127.0.0.1:${panel.port}/steam`,
      POLL_SECONDS: '1',
      VERIFY_TIMEOUT_SECONDS: '6',
      LEAVE_TIMEOUT_SECONDS: '5',
      QUERY_TIMEOUT_SECONDS: '8',
      CAPTURE_TAIL_SECONDS: '1',
      GAME_FILES_DIR: K4_MODE_DIR,
      // Az újraindítás előtti chat-visszaszámlálás (restart_countdown) a próbákban ki van kapcsolva, csak a sajátja kapcsolja be.
      RESTART_COUNTDOWN_SECONDS: '0',
      ...extraEnv,
    };
    const child = spawn('bash', [SCRIPT], { env });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { out += chunk; });
    child.on('close', (code) => resolve({ code, out }));
  });
}

(async () => {
  block(async () => {
    const panel = await createPanel();
    const { code, out } = await runScript(panel, { action: 'status' });
    check('status: lefut', code === 0, out);
    check('status: semmi sincs fent', /Metamod: nincs · CounterStrikeSharp: nincs · gameinfo.gi sor: nincs beírva/.test(out), out);
    check('status: nem indít újra, nem ír', panel.power.length === 0 && !panel.calls.some((c) => c.startsWith('POST')), JSON.stringify(panel.calls));
    check('status: lekérdezi a szervert (pálya, játékosok)', /A szerver válaszol \(127\.0\.0\.1:\d+\): pálya: de_dust2, játékosok: 3\/16 \(ebből bot: 2\)/.test(out), out);
    check('status: az indítási sablon és a pályás változók látszanak', /\+host_workshop_collection \{\{HOST_WORKSHOP_COLLECTION\}\}/.test(out) && /SRCDS_MAP = de_dust2 {2}\(átírható: igen; szabály: required\|string\|max:20\)/.test(out)
      && /MAX_PLAYERS = 16 {2}\(átírható: nem;/.test(out) && /STEAM_ACC \(érték elrejtve\)/.test(out) && !/STEAM_ACC.*szabály/.test(out), out);
    check('status: a GSLT-token nem került a kimenetbe', !out.includes(GSLT), out);
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel();
    await runScript(panel, { action: 'install-plugins' });
    await runScript(panel, { action: 'install-arena' });
    const LOG_KEY = 'NaploKulcs0123456789abcdefXYZ';
    panel.addFile('/game/csgo/cfg/server.cfg', `hostname "CS2 HUN"\nrcon_password "rcon-titok-55"\nsv_password ""\nlog on\nlogaddress_add_http "http://1.2.3.4:5015/cs2-log/${LOG_KEY}"\nbot_quota 2\n`);
    panel.addFile('/game/csgo/addons/counterstrikesharp/configs/core.json', '{\n  "ServerLanguage": "en",\n  "PluginHotReloadEnabled": true\n}\n');
    panel.addDir('/game/csgo/addons/counterstrikesharp/dotnet/shared/Microsoft.NETCore.App/8.0.11');
    panel.addFile('/game/bin/linuxsteamrt64/steamapps/workshop/content/730/3172439876/am_blackline.vpk', 'x'.repeat(3 * 1048576));
    panel.addFile('/game/bin/linuxsteamrt64/steamapps/workshop/content/730/3139172262/redline.vpk', 'x');
    const calls = panel.calls.length;
    const { code, out } = await runScript(panel, { action: 'show-config' });
    check('beállítások: lefut, nem ír, nem indít újra', code === 0 && !panel.calls.slice(calls).some((c) => !c.startsWith('GET')), JSON.stringify(panel.calls.slice(calls)));
    check('beállítások: lemez, .NET-verzió, pluginok', /Lemez: 40960 MB használatban, keret: 61440 MB/.test(out) && /- 8\.0\.11\//.test(out) && /- K4-Arenas\//.test(out), out.slice(0, 1500));
    check('beállítások: a fájlok tartalma látszik', /\| bot_quota 2/.test(out) && /"ServerLanguage": "en"/.test(out) && /round-settings/.test(out), out.slice(0, 3000));
    check('beállítások: a Workshop-pályák neve és mérete', /- 3172439876: am_blackline {2}\(3 MB\)/.test(out) && /- 3139172262: redline/.test(out), out.slice(-1500));
    check('beállítások: a titkok rejtve', !out.includes(LOG_KEY) && !out.includes('rcon-titok-55') && !out.includes(DB_PASSWORD) && /cs2-log\/••••/.test(out), out);
    check('beállítások: a bot címe és az adatbázis címe, neve, felhasználója sem látszik', !out.includes('1.2.3.4')
      && !['db.kamu.hu', 's7_arena', 'u7_kamu'].some((value) => out.includes(value)), out);
    panel.server.close();
  });

  block(async () => {
    // Konzol és napló: a panel konzolja (websocket) és a CounterStrikeSharp-napló hibái, csak olvasva.
    const panel = await createPanel();
    const LOG_KEY = 'NaploKulcsKonzol0123456789XYZ';
    panel.consoleLines = [
      `\u001b[33mcontainer@pterodactyl~\u001b[0m ./game/cs2.sh -dedicated +map de_dust2 +rcon_password "rcon-titok-55" +sv_setsteamaccount ${GSLT}`,
      "Error writing user config file 'cfg/cs2_user_keys_0_slot0.vcfg'",
      ' failed to dlopen /home/container/game/bin/linuxsteamrt64/librenderdoc.so error=cannot open shared object file',
      'with error:',
      'texturebase.cpp(3739):ResourceHandleToData( maps/am_blackline/lightmaps/irradiance.vtex ) failed! Falling back to error texture!',
      'texturebase.cpp(3739):ResourceHandleToData( maps/de_dust2/lightmaps/irradiance.vtex ) failed! Falling back to error texture!',
      'Failed loading resource "maps/prefabs/misc/terrorist_team_intro_variant2/world_visibility.vvis_c" (ERROR_FILEOPEN: File not found)',
      'L 10/27/2026 - 21:03:07: server_cvar: "cash_team_terrorist_win_bomb" "2700"',
      `logaddress_add_http "http://1.2.3.4:5015/cs2-log/${LOG_KEY}"`,
      "exec: couldn't exec '{*}cfg/maps/am_blackline.cfg', unable to read file",
      "ERROR: Error parsing string 'kRenderGlow' as int",
      '[S_API FAIL] Tried to access Steam interface SteamUtils010 before SteamAPI_Init succeeded.',
      'CNavMesh::TestRayToMesh error.  Ray did not exit nav area.',
      'Host_Error: kamu motorhiba a próbához',
    ];
    const now = new Date();
    const stamp = (minutesAgo) => new Date(now.getTime() - minutesAgo * 60_000).toISOString().replace('T', ' ').replace('Z', ' +00:00');
    panel.addFile('/game/csgo/addons/counterstrikesharp/logs/log-cssharp20261027.txt', `${stamp(1)} [INFO] (cssharp:Core) csak mag\n`);
    panel.addFile('/game/csgo/addons/counterstrikesharp/logs/log-all20261027.txt', [
      `${stamp(600)} [EROR] plugin:Regi Régi hiba 12`,
      `${stamp(30)} [INFO] (cssharp:PluginContext) Finished loading plugin RockTheVote`,
      `${stamp(20)} [EROR] (cssharp:Core) Error invoking callback`,
      'System.Reflection.TargetInvocationException: Exception has been thrown by the target of an invocation.',
      ' ---> System.FormatException: Input string was not in a correct format. Failure to parse near offset 21.',
      '   at System.String.FormatHelper(IFormatProvider provider, String format, ReadOnlySpan`1 args)',
      `${stamp(10)} [EROR] (cssharp:Core) Error invoking callback`,
      'System.Reflection.TargetInvocationException: Exception has been thrown by the target of an invocation.',
      // Telepítéskor az új plugin a beállítása előtt töltődött be, az újraindítás után rendben: ez nem új hiba.
      `${stamp(15)} [EROR] (cssharp:PluginManager) Failed to load plugin from /home/container/game/csgo/addons/counterstrikesharp/plugins/WeaponPaints/WeaponPaints.dll`,
      'System.InvalidOperationException: You need to setup Database credentials in "configs/plugins/WeaponPaints/WeaponPaints.json"!',
      `${stamp(14)} [INFO] (cssharp:PluginContext) Loading plugin WeaponPaints`,
      `${stamp(14)} [INFO] (cssharp:PluginContext) Finished loading plugin WeaponPaints`,
      `${stamp(5)} [FATL] plugin:K4-Arenas No spawn points detected on map: `,
      // Ez a plugin utána sem töltődött be: új hiba (a következő plugin sikeres betöltése nem számít neki).
      `${stamp(3)} [INFO] (cssharp:PluginContext) Loading plugin Kamu`,
      `${stamp(3)} [EROR] (cssharp:PluginManager) Failed to load plugin from /home/container/game/csgo/addons/counterstrikesharp/plugins/Kamu/Kamu.dll`,
      `${stamp(3)} [INFO] (cssharp:PluginContext) Finished loading plugin Masik`,
      `${stamp(4)} [EROR] plugin:CS2-SimpleAdmin (RELEASE) Detected setting "sv_hibernate_when_empty true", set false to make plugin work properly`,
      // A tétlenség miatti szünetek összesítése (DuelWatch.cs), nevek nélkül.
      ...['30 mp-ig tétlen volt, szünetre került (néző).', 'megmozdult, visszajött a szünetről.', '30 mp-ig tétlen volt, szünetre került (néző).', 'megmozdult (gomb: Attack), visszajött a szünetről.',
        '30 mp-ig tétlen volt, szünetre került (néző).', '', 'csapatválasztása a pálya betöltésekor nem hozza vissza a szünetről.',
        'a pályaváltás után is szüneten marad (tétlen).', '30 mp-ig tétlen volt, szünetre került (néző).', 'szünete véget ért (kilépett).']
        .map((what) => `${stamp(2)} [INFO] plugin:CS2HUN CS2HUN: ${what ? `aréna: Kamu Tétlen ${what}` : 'am_kamu: 12 aréna (24 kezdőpontból).'}`),
      // Az AFK-jelzések és a figyelmeztetések: a tétlen játékosé után szünet jött, az aktívé után nem.
      ...['Kamu Tétlen az előző párbajában sem mozdult: ha most veszít, nem számít (AFK).', 'Kamu Aktív az előző párbajában sem mozdult: ha most veszít, nem számít (AFK).',
        'Kamu Aktív figyelmeztetést kapott, mert eddig nem mozdult.'].map((what) => `${stamp(2)} [INFO] plugin:CS2HUN CS2HUN: aréna: ${what}`),
      `${stamp(2)} [INFO] plugin:CS2HUN CS2HUN: a chat-szűrő bekapcsolt (TextMsg, azonosító: 124).`,
      `${stamp(2)} [WARN] plugin:CS2HUN CS2HUN: a bot ELO-végpontja nem válaszol (Connection refused (10.20.30.40:5015) http://10.20.30.40:5015/cs2-api/titkos-kulcs-77); ELO nélkül megy tovább.`,
      `${stamp(1)} [INFO] plugin:CS2HUN CS2HUN: a bemelegítés kimarad (mp_warmup_end), a meccs rögtön indul.`,
      // Egy játékos adatainak törlése (PlayerErasure.cs) és a weboldali skinek betöltése: külön részben, szó szerint.
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: adattörlés (2026-12-16-1): adatbázis kész – 16 oszlop átnézve, 59 sor törölve, 4 sor névtelenítve.`,
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: adattörlés (2026-12-16-1):   s70004_arena.wp_player_skins.steamid: 42 sor törölve`,
      // A saját felület (Hud/HudPanels.cs, Tab/TabPanels.cs, Arena/MatchStart.cs): külön részben.
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: a pálya első köre elindult (am_kamu, 1 indítás után, GameStartTime 3,2).`,
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: új középső panelek: létrejött a pályán (am_kamu, a kör kezdete után), 2 játékosnak elküldve.`,
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: belépés: Kamu néző Béla választott: játszik (panel, 4.2 mp a belépése után).`,
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: belépés: most 1 játszik, 0 néző, 1 még választ.`,
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: új felület: 2 játékosból 2 kapja a paneleket; eddig 1 játékos gépén bizonyított (kattintott a menüben).`,
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: I billentyű: bekapcsolva (a válaszok helye: 40).`,
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: adminpanel: Chat tiltása, „Spam”, 10 perc: végrehajtva.`,
      // A dupla fegyverelővétel próbája (RoundTest.cs): külön részben, a legutóbbi állással.
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: próba: állás: A: 0 dupla / 5 kiosztás`,
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: próba: 11. kiosztás: M, 1. játékos, győztesként, oldalváltás: nem, AK-47, ping 12 ms, az előző párbaj után 1.02 mp.`,
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: próba: DUPLA a 11. kiosztásnál: M, 1. játékos, győztesként, 1200 ms-mal utána jelezve.`,
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: próba: mérés 11 (M, játék lépése): ${Array.from({ length: 9 }, (_, i) => `+${i} ak47 elő DEPLOY@${i * 16}/${i} lő 64 köv 0 szül 00/3 óra ${i}`).join(' | ')} | mérés-vége`,
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: próba: állás: A: 1 dupla / 6 kiosztás`,
      // Az árnyék-próba (Arena/Shadow.cs): külön részben.
      `${stamp(3)} [INFO] plugin:CS2HUN CS2HUN: árnyék: 1. árnyék-párbaj (Teleport/Bot): 2. felvétel, 7. aréna, AK-47; az árnyék nyert`,
      `${stamp(2)} [INFO] plugin:CS2HUN CS2HUN: aréna az utolsó percben: 3 párbaj indult, 0 folttörlés, 0 kimentés a kezdődobozból, 0 kimaradt újraindítás; most 1 párbaj, 0 várakozó, 2 játékos (1 bot, bot_quota 1), 16 aréna (ebből 1 különbözőben indult párbaj), 0 késről fegyverre váltás; pálya: aim_redline.`,
      // A párbajkezdések napi összesítése (FrameStart.cs): a percsorokból, a javítások külön.
      ...[[12, 1, 2, ', 0 győztes keze pihent az új fegyver előtt (legrövidebb 0 ms), 0 nem'], [9, 0, 1, ', 8 győztes keze pihent az új fegyver előtt (legrövidebb 266 ms), 1 nem'], [4, 0, 0, ', 4 győztes keze pihent az új fegyver előtt (legrövidebb 250 ms), 0 nem'], [0, 0, 0, '']].map(([duels, repaired, late, hands]) => `${stamp(2)} [INFO] plugin:CS2HUN CS2HUN: aréna az utolsó percben: ${duels} párbaj indult, 0 folttörlés, 0 kimentés a kezdődobozból, 0 kimaradt újraindítás; most 1 párbaj, 0 várakozó, 2 játékos (0 bot, bot_quota 0), 16 aréna (ebből 1 különbözőben indult párbaj), 0 késről fegyverre váltás, ${repaired} javított párbajkezdés, ${late} párbajnál kesztyű miatt később jövő fegyver${hands}; várakozás a sorban (emberek, a halál utáni 1.0 mp nélkül): ${duels} párosítás, átlag 0.1 mp, leghosszabb 0.4 mp, 2 mp fölött 0, 5 mp fölött 0; visszavágó 0 (0 harmadszor egymás után, ${duels} emberi párbajból); pálya: aim_redline.`),
      `${stamp(2)} [WARN] plugin:CS2HUN CS2HUN: aréna: párbajkezdés javítva: a(z) 1. játékos nem kapott fegyvert (mód: P).`,
      `${stamp(2)} [INFO] plugin:CS2HUN CS2HUN: weboldali skinek betöltve: Kamu (most T) – T oldalon nincs kesztyű, CT oldalon kesztyű 5030 [festés 10006, minta 0, kopás 0.01]; a következő párbajától látszik.`,
      '',
    ].join('\n'), Date.now() - 1000);
    const calls = panel.calls.length;
    const { code, out } = await runScript(panel, { action: 'console' });
    check('konzol: lefut, csak olvas', code === 0 && !panel.calls.slice(calls).some((c) => !c.startsWith('GET')) && panel.consoleAuths.join() === 'kamu-jwt', out);
    check('konzol: az ismert motorzaj csoportosítva, a „terrorist” szó nem hiba',
      /hiba-jellegű: 11 – ismert, ártalmatlan: 10, figyelendő: 1/.test(out) && /1× a botok útkeresése/.test(out) && /2× textúra\/lightmap/.test(out) && /1× librenderdoc\.so/.test(out) && /1× egy könyvtár betöltése nem sikerült/.test(out) && !/\| L 10\/27\/2026/.test(out), out);
    check('konzol: az ismeretlen hiba figyelendőként, szó szerint', /Figyelendő sorok:\n {2}\| Host_Error: kamu motorhiba a próbához/.test(out), out);
    check('konzol: a titkok (RCON, GSLT, napló-kulcs) rejtve', !out.replace(`::add-mask::${GSLT}`, '').includes(GSLT) && !out.includes('rcon-titok-55') && !out.includes(LOG_KEY), out);
    check('napló: a tétlenség miatti szünetek összesítése, nevek nélkül',
      /4 szünet, 1 játékos; 2 visszatérés: legfeljebb 3 mp 2, .*; 3 alkalommal 180 mp-en belül megint szünet \(váltakozás\); 1 alkalommal új szünet visszatérési sor nélkül/.test(out)
      && /új pálya \(am_kamu\), szünetel: 1\. játékos\n.*1\. játékostól csapatválasztás .*\n.*1\. játékos az új pályán is szünetel\n.*\n.*1\. játékos szünete véget ért \(kilépett\)/.test(out)
      && /1\. játékos visszajött 0 mp után \(gomb: Attack\)/.test(out), out);
    check('napló: az AFK-jelzések és figyelmeztetések száma, és hány után nem lett szünet (téves érzékelés gyanúja), nevek nélkül',
      /AFK-jelzés: 2 \(2 játékos\), ebből 60 mp-en belül szünet lett 1, nem lett 1\n„Itt vagy\?” figyelmeztetés: 1 \(1 játékos\), ebből 60 mp-en belül szünet lett 0, nem lett 1/.test(out)
      && !/Kamu Aktív/.test(out.split('=== Szünetek')[1]?.split('=== Párosítás')[0] ?? 'Kamu Aktív'), out);
    check('napló: a párbajkezdések napi összesítése, a javítással, és a párosításé is megmarad',
      /25 párbaj indult, 1 kezdést kellett javítani, 3 párbajnál jött a fegyver a kesztyű miatt később\nA győztes keze az új fegyver előtt 12 alkalommal pihent eleget \(legrövidebb 250 ms\), 1 alkalommal nem\n {2}[0-9:]{5} {2}párbajkezdés javítva: a\(z\) 1\. játékos nem kapott fegyvert \(mód: P\)\./.test(out)
      && /3 perc párosítással, 25 párosítás;/.test(out), out);
    check('napló: a hibák csoportosítva, az okkal (a belső kivétel), az újak jelölve',
      /CounterStrikeSharp-napló: 7 hiba \(6 féle\), ebből az utolsó 3 órában: 5/.test(out) && /2× \(utoljára [0-9:]+, ÚJ\) \[EROR\] \(cssharp:Core\) Error invoking callback\n {6}↳ System\.FormatException: Input string/.test(out)
      && /1× \(utoljára [0-9:]+\) \[EROR\] plugin:Regi/.test(out) && /Napló: log-all20261027\.txt/.test(out), out);
    check('napló: a később hibátlanul betöltődött plugin hibája nem új, a be nem töltődötté igen',
      /1× \(utoljára [0-9:]+, utána hibátlanul betöltődött\) \[EROR\] \(cssharp:PluginManager\) Failed to load plugin from \S*\/WeaponPaints\/WeaponPaints\.dll/.test(out)
      && /1× \(utoljára [0-9:]+, ÚJ\) \[EROR\] \(cssharp:PluginManager\) Failed to load plugin from \S*\/Kamu\/Kamu\.dll/.test(out), out);
    check('napló: a CS2HUN saját sorai is látszanak (chat-szűrő, bemelegítés), IP-cím és végpont-kulcs nélkül',
      /--- A CS2HUN plugin legutóbbi sorai\n(?: {2}\| .*\n){3}/.test(out) && /\| .*CS2HUN: a chat-szűrő bekapcsolt \(TextMsg, azonosító: 124\)/.test(out)
      && /\| .*CS2HUN: a bemelegítés kimarad/.test(out) && !out.includes('10.20.30.40') && !out.includes('titkos-kulcs-77') && /cs2-api\/••••/.test(out), out.slice(-1500));
    check('napló: az adattörlés és a weboldali skinek külön részben, szó szerint',
      /--- Adattörlés \(a mai napló\)\n {2}\| .*CS2HUN: adattörlés \(2026-12-16-1\): adatbázis kész – 16 oszlop átnézve, 59 sor törölve, 4 sor névtelenítve\.\n {2}\| .*wp_player_skins\.steamid: 42 sor törölve\n/.test(out)
      && /--- Skinek: weboldali betöltés \(a mai napló\)\n {2}\| .*CS2HUN: weboldali skinek betöltve: Kamu \(most T\)/.test(out)
      && !/Fegyverkiosztás|Dupla előhúzás|Óra-késés/.test(out), out.slice(-2500));
    check('napló: a saját felület (első kör, panelek, hány játékos kapja, I billentyű, adminpanel) külön részben',
      /--- Új felület: panelek, menü, I billentyű, adminpanel \(a mai napló\)\n {2}\| .*a pálya első köre elindult.*\n {2}\| .*új középső panelek: létrejött.*\n {2}\| .*új felület: 2 játékosból 2 kapja a paneleket.*\n {2}\| .*I billentyű: bekapcsolva.*\n {2}\| .*adminpanel: Chat tiltása.*végrehajtva\./.test(out)
      && !/billentyű|adminpanel/.test(out.slice(out.indexOf('--- A CS2HUN plugin legutóbbi sorai'), out.indexOf('--- Új felület'))), out.slice(-2500));
    check('napló: a belépési választó külön részben, a játékosok neve nélkül',
      /--- Belépés: játék vagy nézés \(a mai napló\)\n {2}\| .*belépés: \(játékos\) választott: játszik \(panel, 4\.2 mp.*\n {2}\| .*belépés: most 1 játszik, 0 néző, 1 még választ\./.test(out)
      && !out.includes('Béla'), out.slice(-2500));
    const probe = out.slice(out.indexOf('--- Dupla fegyverelővétel'));
    check('napló: a dupla fegyverelővétel próbája külön részben, a legutóbbi állással, a hosszú mérés-sor is végig',
      /^--- Dupla fegyverelővétel: próba \(a mai napló\)\n {2}Állás: A: 1 dupla \/ 6 kiosztás\n {2}\| .*11\. kiosztás: M, .*\n {2}\| .*DUPLA a 11\. kiosztásnál: M.*\n {2}\| .*mérés 11 \(M, játék lépése\): .*\| mérés-vége\n/.test(probe)
      && !/próba:/.test(out.slice(out.indexOf('--- A CS2HUN plugin legutóbbi sorai'), out.indexOf('--- Felirat és neon tábla'))), probe.slice(0, 800));
    check('napló: az árnyék-próba sorai külön részben', /--- Árnyék-próba \(a mai napló\)\n {2}\| .*CS2HUN: árnyék: 1\. árnyék-párbaj \(Teleport\/Bot\)/.test(out)
      && !/árnyék:/.test(out.slice(out.indexOf('--- A CS2HUN plugin legutóbbi sorai'), out.indexOf('--- Felirat és neon tábla'))), out.slice(-1500));
    const scheduled = await runScript(panel, { action: 'console', env: { FAIL_ON_NEW: 'true' } });
    check('napló, ütemezve: új hibánál piros', scheduled.code !== 0 && /Új hiba a játékszerver naplójában/.test(scheduled.out), scheduled.out.slice(-800));
    const quiet = await runScript(panel, { action: 'console', env: { FAIL_ON_NEW: 'true', NEW_HOURS: '0.01' } });
    check('napló, ütemezve: csak régi hibánál zöld (a konzol figyelendő sora nem tesz pirossá)', quiet.code === 0 && /ebből az utolsó 0\.01 órában: 0/.test(quiet.out), quiet.out.slice(-800));
    panel.map = '';
    const empty = await runScript(panel, { action: 'status' });
    check('állapot: üres pályanévnél sem csúsznak el a mezők', /pálya: \?, játékosok: 3\/16 \(ebből bot: 2\), név: CS2 HUN \| 1v1 Aréna/.test(empty.out), empty.out.slice(0, 1200));
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel();
    const { code, out } = await runScript(panel, { action: 'install-plugins', dryRun: true });
    check('próbafutás: lefut', code === 0, out);
    check('próbafutás: nem tölt fel, nem indít újra', panel.uploads.length === 0 && panel.power.length === 0, JSON.stringify(panel));
    check('próbafutás: a gameinfo.gi változatlan', panel.files.get('/game/csgo/gameinfo.gi').content === GAMEINFO);
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel();
    const { code, out } = await runScript(panel, { action: 'install-plugins' });
    check('telepítés: lefut', code === 0, out);
    check('telepítés: előbb leállít, utána elindít', JSON.stringify(panel.power) === JSON.stringify(['stop', 'start']), JSON.stringify(panel.power));
    check('telepítés: a Linuxos Metamod és a with-runtime Linuxos CounterStrikeSharp került fel a game/csgo-ba',
      panel.uploads.map((u) => `${u.dir}/${u.name}`).join(',') === '/game/csgo/mmsource-2.0.0-git1483-linux.tar.gz,/game/csgo/counterstrikesharp-with-runtime-linux-1.0.378.zip',
      JSON.stringify(panel.uploads));
    check('telepítés: kicsomagolva, az archívumok törölve', panel.dirs.has('/game/csgo/addons/counterstrikesharp') && !panel.files.has('/game/csgo/counterstrikesharp-with-runtime-linux-1.0.378.zip'));
    const gameinfo = panel.files.get('/game/csgo/gameinfo.gi').content;
    check('telepítés: a Metamod sora a Game_LowViolence alatt, ugyanazzal a behúzással',
      gameinfo.includes('\t\t\tGame_LowViolence\tcsgo_lv // Perfect World content override\n\t\t\tGame\tcsgo/addons/metamod\n'), gameinfo);
    check('telepítés: az ellenőrzés a friss naplót látja', /A CounterStrikeSharp betöltődött/.test(out) && /Metamod: fent van · CounterStrikeSharp: fent van · gameinfo.gi sor: beírva/.test(out), out);
    check('telepítés: a kulcs nem került a kimenetbe', !out.includes(KEY));

    // Másodszor: a sort nem írja be újra.
    const again = await runScript(panel, { action: 'install-plugins' });
    const lines = panel.files.get('/game/csgo/gameinfo.gi').content.split('\n').filter((line) => line.includes('csgo/addons/metamod'));
    check('ismételt telepítés: lefut, a sor csak egyszer van benne', again.code === 0 && lines.length === 1, again.out);
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel({ uploadFails: true });
    const { code, out } = await runScript(panel, { action: 'install-plugins' });
    check('ha a feltöltés nem megy: a szerver maga tölti le (pull)', code === 0 && panel.pulls.length === 2 && /maga tölti le/.test(out), out);
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel();
    panel.files.set('/game/csgo/gameinfo.gi', { content: GAMEINFO.replace('Game_LowViolence', 'Game_Valami'), modified: Date.now() });
    const { code, out } = await runScript(panel, { action: 'patch-gameinfo' });
    check('ismeretlen gameinfo.gi: hibával áll le, nem ír bele', code !== 0 && /nem található a Game_LowViolence/.test(out) && panel.power.length === 0, out);
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel();
    const { code, out } = await runScript(panel, { action: 'status', key: 'rossz-kulcs' });
    check('rossz kulcs: érthető hibával áll le', code !== 0 && /nem fér hozzá a játékszerverhez/.test(out) && !out.includes('rossz-kulcs'), out);
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel();
    panel.files.set('/game/csgo/gameinfo.gi', { content: GAMEINFO, modified: Date.now() });
    // A CounterStrikeSharp hiányzik: az ellenőrzésnek pirosnak kell lennie (nem jön friss napló).
    const { code, out } = await runScript(panel, { action: 'patch-gameinfo' });
    check('ha nem töltődik be: a futás piros, érthető üzenettel', code !== 0 && /nem jelent meg friss CounterStrikeSharp-napló/.test(out), out.slice(-600));
    check('ha nem töltődik be: az újraindítás konzolja akkor is kiíródik (ilyenkor kell a leginkább)',
      /A panel „Error” fülére került sorok: 0 \(0 féle\)/.test(out), out.slice(-600));
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel();
    const early = await runScript(panel, { action: 'install-arena' });
    check('aréna: CounterStrikeSharp nélkül érthető hibával áll le', early.code !== 0 && /Előbb a CounterStrikeSharp kell/.test(early.out), early.out);

    await runScript(panel, { action: 'install-plugins' });
    panel.power.length = 0;
    const { code, out } = await runScript(panel, { action: 'install-arena' });
    check('aréna: lefut', code === 0, out.slice(-1500));
    check('aréna: egy adatbázis jött létre a panelen', panel.dbCreates === 1 && panel.databases[0].remote === '%');
    const k4Upload = panel.uploads.find((u) => /^k4-arenas/.test(u.name));
    check('aréna: a bot-kiegészítő (K4-Arenas-Bots) is a csomagban, a saját megosztott könyvtára nélkül',
      Boolean(k4Upload) && k4Upload.raw.includes('addons/counterstrikesharp/plugins/K4-Arenas-Bots/K4-Arenas-Bots.dll') && !k4Upload.raw.includes('bots-api'), k4Upload?.name);
    check('aréna: a zip a CounterStrikeSharp mappaszerkezetében, macOS-szemét nélkül',
      Boolean(k4Upload) && k4Upload.raw.includes('addons/counterstrikesharp/plugins/K4-Arenas/K4-Arenas.dll')
      && k4Upload.raw.includes('addons/counterstrikesharp/shared/K4-ArenaSharedApi/') && !k4Upload.raw.includes('__MACOSX') && !k4Upload.raw.includes('/._'),
      k4Upload?.name);
    const config = parseCssJson(panel.files.get(K4_CONFIG)?.content ?? '{}');
    const db = config['database-settings'] ?? {};
    check('aréna: az adatbázis a beállításban', db.host === 'db.kamu.hu' && db.port === 3306 && db.database === 's7_arena' && db.username === 'u7_kamu' && db.password === DB_PASSWORD, JSON.stringify(db));
    check('aréna: a CounterStrikeSharp megjegyzéses fejléce megmaradt', (panel.files.get(K4_CONFIG)?.content ?? '').startsWith(CSS_CONFIG_HEADER));
    check('aréna: a többi beállítás megmaradt', db.sslmode === 'preferred' && config['use-predefined-config'] === true && config.ConfigVersion === 10);
    check('aréna: csak a 4 választott kör maradt (puska, pisztoly, Scout, AWP), a csapatos körök sem', JSON.stringify((config['round-settings'] ?? []).map((r) => r.TranslationName)) === JSON.stringify(['k4.rounds.rifle', 'k4.rounds.pistol', 'k4.rounds.scout', 'k4.rounds.awp']), JSON.stringify(config['round-settings']));
    check('aréna: a körök beállításai megmaradtak, az alapkör puska', config['round-settings']?.[3]?.PrimaryWeapon === 'weapon_awp' && config['default-weapon-settings']?.['default-round'] === 'k4.rounds.rifle', JSON.stringify(config));
    check('aréna: a !guns menüben csak puska és pisztoly', JSON.stringify(config['allowed-weapon-prefs']) === JSON.stringify({ rifle: true, sniper: false, smg: false, lmg: false, shotgun: false, pistol: true }), JSON.stringify(config['allowed-weapon-prefs']));
    check('aréna: magyar szövegek fent (a repó hu.json-ja)', panel.files.get(`${K4_LANG}/hu.json`)?.content === HU_JSON);
    check('aréna: az előtag minden nyelven [CS2-HUN]', ['en', 'pl'].every((lang) => JSON.parse(panel.files.get(`${K4_LANG}/${lang}.json`).content)['k4.general.prefix'] === CS2HUN_PREFIX)
      && JSON.parse(panel.files.get(`${K4_LANG}/en.json`).content)['k4.rounds.rifle'] === 'Rifle-en' && JSON.parse(HU_JSON)['k4.general.prefix'] === CS2HUN_PREFIX);
    const gameconfig = panel.files.get(`${CSS_DIR}/plugins/K4-Arenas/gameconfig.cfg`)?.content;
    check('aréna: a játékmód a repóból (csapatnevek, magyar zászló, 2 mp fagyasztás, nincs bemelegítés, 60 mp-es párbaj)', gameconfig === REPO_FILE('configs', 'k4-gameconfig.cfg')
      && /^mp_warmuptime 0$/m.test(gameconfig) && /^mp_do_warmup_period 0$/m.test(gameconfig)
      && ['mp_roundtime', 'mp_roundtime_defuse', 'mp_roundtime_hostage'].every((name) => new RegExp(`^${name} 1$`, 'm').test(gameconfig))
      && /^mp_teamname_1 "CS2HUN\.HU"$/m.test(gameconfig) && /^mp_teamname_2 "CS2HUN\.HU"$/m.test(gameconfig) && /^mp_teamflag_1 "HU"$/m.test(gameconfig) && /^mp_freezetime 2$/m.test(gameconfig)
      && /csapatnevek: CS2HUN\.HU\/CS2HUN\.HU/.test(out), out.slice(-1500));
    check('aréna: a !guns/!rounds menü (KitsuneMenu) gombjai és magyar lábléce a repóból, mint a !ws menüé (W/S, E, R)',
      panel.files.get(`${KITSUNE_DIR}/menu_config.jsonc`)?.content === REPO_FILE('configs', 'KitsuneMenu', 'menu_config.jsonc')
      && panel.files.get(`${KITSUNE_DIR}/menu_translations.jsonc`)?.content === REPO_FILE('configs', 'KitsuneMenu', 'menu_translations.jsonc')
      && JSON.parse(REPO_FILE('configs', 'KitsuneMenu', 'menu_config.jsonc')).Select === 'Use' && JSON.parse(REPO_FILE('configs', 'KitsuneMenu', 'menu_config.jsonc')).Exit === 'Reload'
      && JSON.parse(REPO_FILE('configs', 'KitsuneMenu', 'menu_translations.jsonc')).FooterMain === JSON.parse(REPO_FILE('lang', 'MenuManagerCore', 'hu.json'))['menumanager.footer']
      && /K4-Arenas menü \(!guns, !rounds\): kiválasztás: Use, kilépés: Reload/.test(out), out.slice(-1500));
    check('aréna: a CounterStrikeSharp alapnyelve magyar, a többi beállítás megmaradt', JSON.parse(panel.files.get(CORE_JSON).content).ServerLanguage === 'hu' && JSON.parse(panel.files.get(CORE_JSON).content).PluginHotReloadEnabled === true);
    check('aréna: első indítás (beállítófájl), majd újraindítás', JSON.stringify(panel.power) === JSON.stringify(['restart', 'restart']), JSON.stringify(panel.power));
    check('aréna: betöltődött, az első indítás régi hibáját nem jelzi', /A K4-Arenas betöltődött/.test(out) && !/A K4-Arenas hibát jelzett/.test(out), out.slice(-800));
    check('aréna: az adatbázis-jelszó nincs a kimenetben (csak maszkolva)', !out.replace(`::add-mask::${DB_PASSWORD}`, '').includes(DB_PASSWORD));

    panel.power.length = 0;
    const again = await runScript(panel, { action: 'install-arena' });
    check('aréna ismét: a meglévő adatbázist használja, nincs első indítás', again.code === 0 && panel.dbCreates === 1 && JSON.stringify(panel.power) === JSON.stringify(['restart']), again.out.slice(-800));

    // Ha az adatbázis rossz (pl. a jelszót átírták a panelen), a futás piros.
    panel.databases[0].password = 'mas-jelszo';
    const broken = await runScript(panel, { action: 'install-arena' });
    check('aréna: adatbázis-hibánál piros, a hibasorral', broken.code !== 0 && /A K4-Arenas hibát jelzett/.test(broken.out) && /Unable to connect/.test(broken.out), broken.out.slice(-800));
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel();
    const early = await runScript(panel, { action: 'configure-arena' });
    check('aréna-beállítás: K4-Arenas nélkül érthető hibával áll le', early.code !== 0 && /Előbb a K4-Arenas kell/.test(early.out), early.out.slice(-400));
    await runScript(panel, { action: 'install-plugins' });
    await runScript(panel, { action: 'install-arena' });
    // Valaki (vagy egy frissítés) visszaállította: gyári előtag, angol alapnyelv, minden kör.
    const config = parseCssJson(panel.files.get(K4_CONFIG).content);
    config['round-settings'].push({ TranslationName: 'k4.rounds.knife', TeamSize: 1 });
    panel.files.set(K4_CONFIG, { content: CSS_CONFIG_HEADER + JSON.stringify(config, null, 2), modified: Date.now() });
    panel.files.set(`${K4_LANG}/en.json`, { content: JSON.stringify({ 'k4.general.prefix': K4_ORIGINAL_PREFIX }), modified: Date.now() });
    panel.files.set(CORE_JSON, { content: '{ "ServerLanguage": "en" }', modified: Date.now() });
    // A korábban javasolt bot-sorok a server.cfg-ben (fill módban a bot-kiegészítő nem működne).
    const LOG_KEY = 'NaploKulcsBots0123456789abcXYZ';
    const keep = ['log on', 'logaddress_delall_http', `logaddress_add_http "http://1.2.3.4:5015/cs2-log/${LOG_KEY}"`, 'mp_bot_quota_note 1', '// bot_quota régi megjegyzés'];
    panel.addFile('/game/csgo/cfg/server.cfg', [keep[0], keep[1], keep[2], 'bot_quota 2', '  bot_quota_mode fill', 'sv_hibernate_when_empty 1', keep[3], keep[4], ''].join('\n'));
    panel.power.length = 0;
    const { code, out } = await runScript(panel, { action: 'configure-arena' });
    const cfg = panel.files.get('/game/csgo/cfg/server.cfg').content;
    check('aréna-beállítás: a server.cfg bot-sorai kikerültek, a többi sor (a napló-kulcs is) változatlan, és nem látszik',
      cfg === `${keep.join('\n')}\nsv_hibernate_when_empty 0\nsv_logecho 0\n` && /2 bot-sor/.test(out) && !out.includes(LOG_KEY), JSON.stringify(cfg));
    check('aréna-beállítás: üresen sincs altatás (a régi sv_hibernate_when_empty 1 helyett 0)', /sv_hibernate_when_empty 0 – a szerver üresen is ébren marad/.test(out)
      && (cfg.match(/sv_hibernate_when_empty/g) ?? []).length === 1, JSON.stringify(cfg));
    const after = parseCssJson(panel.files.get(K4_CONFIG).content);
    check('aréna-beállítás: lefut, újraindít, ellenőriz', code === 0 && JSON.stringify(panel.power) === JSON.stringify(['restart']) && /A K4-Arenas betöltődött/.test(out), out.slice(-800));
    check('aréna-beállítás: a körök, az előtag és a nyelv újra a választott', JSON.stringify(after['round-settings'].map((r) => r.TranslationName)) === JSON.stringify(['k4.rounds.rifle', 'k4.rounds.pistol', 'k4.rounds.scout', 'k4.rounds.awp'])
      && JSON.parse(panel.files.get(`${K4_LANG}/en.json`).content)['k4.general.prefix'] === CS2HUN_PREFIX && JSON.parse(panel.files.get(CORE_JSON).content).ServerLanguage === 'hu'
      && /körök: rifle, pistol, scout, awp/.test(out), out.slice(-800));
    check('aréna-beállítás: az adatbázis-jelszó nincs a kimenetben', !out.replace(`::add-mask::${DB_PASSWORD}`, '').includes(DB_PASSWORD));

    // A szerveren átírt játékmód a repó szerintire áll vissza.
    panel.files.set(`${CSS_DIR}/plugins/K4-Arenas/gameconfig.cfg`, { content: 'mp_freezetime 3\n', modified: Date.now() });
    await runScript(panel, { action: 'configure-arena' });
    check('aréna-beállítás: a játékmód újra a repó szerinti', panel.files.get(`${CSS_DIR}/plugins/K4-Arenas/gameconfig.cfg`)?.content === REPO_FILE('configs', 'k4-gameconfig.cfg'));

    // Hibás játékmód-fájl a repóban (kétszer szereplő parancs): piros, mielőtt bármi felkerülne.
    const badDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-cfg-'));
    fs.cpSync(K4_MODE_DIR, badDir, { recursive: true });
    fs.appendFileSync(path.join(badDir, 'configs', 'k4-gameconfig.cfg'), 'mp_freezetime 5\n');
    const writesBefore = panel.calls.filter((c) => c.startsWith('POST')).length;
    const badCfg = await runScript(panel, { action: 'configure-arena', env: { GAME_FILES_DIR: badDir } });
    fs.rmSync(badDir, { recursive: true, force: true });
    check('aréna-beállítás: hibás játékmód-fájlnál piros, a parancs nevével, és nem ír semmit', badCfg.code !== 0 && /kétszer: mp_freezetime/.test(badCfg.out)
      && panel.calls.filter((c) => c.startsWith('POST')).length === writesBefore, badCfg.out.slice(-600));

    // Ha egy frissítés átnevezné a köröket: semmit nem kapcsol ki, csak figyelmeztet.
    config['round-settings'] = [{ TranslationName: 'k4.rounds.new_rifle', TeamSize: 1 }, { TranslationName: 'k4.rounds.new_awp', TeamSize: 1 }, { TranslationName: 'k4.rounds.duo', TeamSize: 2 }];
    panel.files.set(K4_CONFIG, { content: CSS_CONFIG_HEADER + JSON.stringify(config, null, 2), modified: Date.now() });
    const renamed = await runScript(panel, { action: 'configure-arena' });
    const kept = parseCssJson(panel.files.get(K4_CONFIG).content)['round-settings'].map((r) => r.TranslationName);
    check('aréna-beállítás: ismeretlen körneveknél minden egyéni kör marad, figyelmeztetéssel', renamed.code === 0 && JSON.stringify(kept) === JSON.stringify(['k4.rounds.new_rifle', 'k4.rounds.new_awp']) && /egy sincs a K4-Arenas beállításában/.test(renamed.out), renamed.out.slice(-600));
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel({ flakyResources: true });
    await runScript(panel, { action: 'install-plugins' });
    const { code, out } = await runScript(panel, { action: 'install-arena' });
    check('ha a panel újraindítás közben nem JSON-t ad: kivárja, nem áll le', code === 0 && /A K4-Arenas betöltődött/.test(out) && !/parse error/.test(out), out.slice(-800));
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel();
    await runScript(panel, { action: 'install-plugins' });
    await runScript(panel, { action: 'install-arena' });
    panel.files.set(K4_CONFIG, { content: `${CSS_CONFIG_HEADER}{ "database-settings": { "password": "${DB_PASSWORD}", `, modified: Date.now() });
    const { code, out } = await runScript(panel, { action: 'install-arena' });
    check('aréna: olvashatatlan beállítófájlnál piros, érthető üzenettel, jelszó nélkül',
      code !== 0 && /sem olvasható JSON-ként/.test(out) && !out.replace(`::add-mask::${DB_PASSWORD}`, '').includes(DB_PASSWORD), out.slice(-600));
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel();
    const early = await runScript(panel, { action: 'install-addons' });
    check('kiegészítők: CounterStrikeSharp nélkül érthető hibával áll le', early.code !== 0 && /Előbb a CounterStrikeSharp kell/.test(early.out), early.out.slice(-400));
    await runScript(panel, { action: 'install-plugins' });
    panel.variables.HOST_WORKSHOP_COLLECTION = COLLECTION_ID;
    // A panelen már felvett admin megmarad.
    panel.addFile(ADMINS, JSON.stringify({ Haver: { identity: '76561190000000001', flags: ['@css/generic'] } }));
    // A szerveren már lévő parancsjog-felülírás (megjegyzéssel, ahogy a CounterStrikeSharp engedi) megmarad.
    panel.addFile(SA_COMMANDS, '{ "commands": { "css_admin": { "aliases": ["css_admin"] }, "css_kick": { "aliases": ["css_kick", "css_kirug"] } } }');
    panel.addFile(`${CSS_DIR}/configs/admin_overrides.json`, '// kézzel felvett\n{ "css_sajat": { "flags": ["@css/vip"], "check_type": "all", "enabled": true } }\n');
    // Az élő szerveren a régi (abnerfs-féle) szavazó beállítása van fent.
    panel.addFile(`${CSS_DIR}/configs/plugins/RockTheVote/RockTheVote.json`, JSON.stringify({ Version: 9, MapsInCoolDown: 1 }));

    const before = { uploads: panel.uploads.length, power: panel.power.length };
    const dry = await runScript(panel, { action: 'install-addons', dryRun: true });
    check('kiegészítők, próbafutás: nem tölt fel, nem ír, nem indít újra', dry.code === 0 && panel.uploads.length === before.uploads && !panel.files.has(ADV_CONFIG) && panel.power.length === before.power
      && /redline:3139172262/.test(dry.out), dry.out.slice(-800));

    const swapped = path.join(os.tmpdir(), `csere-${process.pid}.sha256`);
    fs.writeFileSync(swapped, fs.readFileSync(ADDON_HASHES, 'utf8').replace(/^\w{8}(?=\w+ {2}WeaponPaints)/m, '00000000'));
    const refused = await runScript(panel, { action: 'install-addons', env: { ADDON_HASHES: swapped } });
    fs.rmSync(swapped);
    check('kiegészítők: ha egy letöltött csomag nem a kipróbált fájl, semmi nem települ, és a szerver fut tovább', refused.code !== 0
      && /WeaponPaints\.zip .* nem a kipróbált fájl/.test(refused.out) && panel.uploads.length === before.uploads && panel.power.length === before.power, refused.out.slice(-600));

    panel.power.length = 0;
    // Az újraindítás konzolja (élőben, a websocketen): a panel „Error” fülére kerülő sorok fajtánként, egy példával.
    panel.bootConsole = [
      'Normál indulási sor, semmi gond',
      "Error writing user config file 'cfg/cs2_user_keys_0_slot0.vcfg'",
      '"Kopy™<1><[U:1:190852890]><TERRORIST>" ChangeTeam() CTMDBG , team 2, req team 0 willSwitch 0, 273.31',
      '"Más "idézőjeles" név<12><BOT><TERRORIST>" ChangeTeam() CTMDBG , team 2, req team 0 willSwitch 0, 274.08',
      `\u001b[31mKamu ERROR a próbához, GSLT: ${GSLT}\u001b[0m`,
      'Information: ez info, nem hiba',
    ];
    const { code, out } = await runScript(panel, { action: 'install-addons' });
    panel.bootConsole = [];
    // A telepítés előtt leáll (a futó szerverre kicsomagolt fájlok kidobták a játékosokat), a végén elindul (2026-12-06).
    check('kiegészítők: lefut, leállít, telepít, elindít, és betöltődtek', code === 0 && JSON.stringify(panel.power) === JSON.stringify(['stop', 'start'])
      && /A pályaszavazás, a hirdetések, az admin és a skinek betöltődtek/.test(out), out.slice(-1200));
    const errorPart = out.slice(out.indexOf('a panel „Error” fülére került sorok ==='));
    check('újraindítás konzolja: a panel szabályával (az „error” betűsor) 4 sor, 3 féle; a CTMDBG-sorok egy fajta, magyarázattal',
      /A panel „Error” fülére került sorok: 4 \(3 féle\), az összes rögzített sorból: 6/.test(errorPart)
      && /- 2× – a CS2 saját csapatváltási hibakereső sora \(nem hiba\).*\(először a rögzítés 3\. sorában\)/.test(errorPart)
      && /\| Kamu ERROR a próbához[^\n]*\n {6}utána: Information: ez info, nem hiba/.test(errorPart)
      && /előtte: Normál indulási sor, semmi gond\n {4}\| Error writing user config file/.test(errorPart)
      && /\| Error writing user config file 'cfg\/cs2_user_keys_0_slot0\.vcfg'/.test(errorPart)
      && /\| Kamu ERROR a próbához/.test(errorPart) && !/\| (Normál indulási sor|Information: ez info)/.test(errorPart), errorPart.slice(0, 1500));
    check('újraindítás konzolja: a titok (GSLT) és a színkód nem látszik', !out.replace(`::add-mask::${GSLT}`, '').includes(GSLT)
      && !errorPart.includes('\u001b['), errorPart.slice(0, 1500));
    const upload = panel.uploads.find((u) => /^cs2hun-addons/.test(u.name));
    const raw = upload?.raw ?? '';
    check('kiegészítők: mind a hat plugin a CounterStrikeSharp mappaszerkezetében',
      ['plugins/CS2-SimpleAdmin/CS2-SimpleAdmin.dll', 'shared/CS2-SimpleAdminApi/', 'plugins/RockTheVote/RockTheVote.dll', 'plugins/RockTheVote/lang/en.json',
        'plugins/CS2MenuManager_MenuManager/CS2MenuManager_MenuManager.dll', 'shared/CS2MenuManager/CS2MenuManager.dll',
        'plugins/Advertisement/Advertisement.dll', 'plugins/MenuManagerCore/', 'shared/MenuManagerApi/', 'plugins/PlayerSettings/', 'shared/PlayerSettingsApi/',
        'shared/AnyBaseLib/AnyBaseLib.dll', 'shared/AnyBaseLib/runtimes/linux-x64/native/libe_sqlite3.so'].every((file) => raw.includes(`addons/counterstrikesharp/${file}`)), upload?.name);
    check('kiegészítők: a fölösleges részek kimaradtak (FunCommands, Stealth, Windows/ARM natív, .pdb)',
      !/FunCommands|StealthModule|runtimes\/win|linux-arm64|\.pdb|RockTheVote-v2\.4\.0/.test(raw), (raw.match(/addons\/[^\s\u0000]*/g) ?? []).join(' ').slice(0, 800));
    const admins = JSON.parse(panel.files.get(ADMINS).content);
    // 2026-12-16: a tulajdonos kérésére a repó admins.json-ja üres (a szerveren lévő bejegyzését a CS2HUN plugin veszi ki:
    // PlayerErasure.cs); a szerveren felvett admin megmarad.
    check('kiegészítők: a repó listája a meglévő adminok mellé kerül, a szerveren felvett admin megmaradt',
      JSON.stringify(Object.keys(admins)) === JSON.stringify(['Haver']) && admins.Haver?.identity === '76561190000000001', JSON.stringify(admins));
    // 2026-12-22: a mindenkinek szóló hirdetések helyett a CS2HUN személyes tippjei (Chat.cs); a plugin az országadatbázis miatt marad.
    check('kiegészítők: a hirdetések ki vannak kapcsolva (a plugin gyári angol szövegei sem jönnek)', panel.files.get(ADV_CONFIG)?.content === REPO_FILE('configs', 'Advertisement.json')
      && JSON.parse(panel.files.get(ADV_CONFIG).content).Ads.length === 0);
    const maplist = panel.files.get(`${CSS_DIR}/configs/plugins/RockTheVote/maplist.txt`)?.content ?? '';
    check('kiegészítők: pályalista a gyűjteményből, mindkét helyen', /^redline:3139172262$/m.test(maplist) && /^am_blackline:3172439876$/m.test(maplist)
      && /^am_forgotten_yard:3356301765$/m.test(maplist) && !/de_dust2/.test(maplist) && panel.files.get(`${CSS_DIR}/plugins/RockTheVote/maplist.txt`)?.content === maplist, maplist);
    const rtvConfig = JSON.parse(panel.files.get(`${CSS_DIR}/configs/plugins/RockTheVote/RockTheVote.json`).content);
    check('kiegészítők: pályát bárki ajánlhat, !rtv 1 perc után; a régi szavazó beállítása lecserélve',
      rtvConfig.ConfigVersion === 26 && rtvConfig.Nominate?.Permission === '' && rtvConfig.Rtv?.MapStartDelay === 60 && rtvConfig.Version === undefined && rtvConfig.MapsInCoolDown === undefined, JSON.stringify(rtvConfig));
    const rtvHu = JSON.parse(panel.files.get(`${RTV_LANG}/hu.json`).content);
    check('kiegészítők: a pályaszavazás magyar szövegei a repóból (a hibás gyári „{zöldre}” helyett), [CS2-HUN] előtaggal',
      panel.files.get(`${RTV_LANG}/hu.json`).content === REPO_FILE('lang', 'RockTheVote', 'hu.json') && !/zöldre/.test(panel.files.get(`${RTV_LANG}/hu.json`).content)
      && rtvHu['rtv.prefix'] === '{silver}[ {lime}CS2-HUN {silver}]{default}' && rtvHu['extendtime.prefix'] === rtvHu['rtv.prefix'] && rtvHu['general.changing-map'] === 'Pályaváltás: {gold}{0}', JSON.stringify(rtvHu));
    const rtvEn = JSON.parse(panel.files.get(`${RTV_LANG}/en.json`).content.replace(/^\uFEFF/, '').replace(/^\s*\/\/.*$/gm, ''));
    check('kiegészítők: a többi nyelvi fájlban (BOM-os, megjegyzéses gyári fájl) csak az előtag változik',
      rtvEn['votemap.prefix'] === rtvHu['rtv.prefix'] && rtvEn['rtv.prefix'] === rtvHu['rtv.prefix'] && rtvEn.nextmap === 'Next map: {0}', JSON.stringify(rtvEn));
    const sa = parseCssJson(panel.files.get(SA_CONFIG).content);
    check('kiegészítők: az admin plugin a játékszerver MySQL-adatbázisát használja, magyar idővel',
      sa.DatabaseConfig?.DatabaseType === 'MySQL' && sa.DatabaseConfig.DatabaseName === 's7_arena' && sa.DatabaseConfig.DatabaseUser === 'u7_kamu'
      && sa.DatabaseConfig.DatabasePassword === DB_PASSWORD && sa.DatabaseConfig.DatabasePort === 3306 && sa.Timezone === 'Europe/Budapest', JSON.stringify(sa));
    check('kiegészítők: az admin plugin a belépő büntetéseit nem írja ki (kétszer írta; a CS2HUN egyszer)',
      sa.OtherSettings?.NotifyPenaltiesToAdminOnConnect === false, JSON.stringify(sa.OtherSettings));
    // Az !admin „Pályaváltás” menüje a gyűjtemény pályáival, a pályalista sorrendjében (2026-12-01).
    const maplistEntries = maplist.split('\n').filter((l) => l && !l.startsWith('//')).map((l) => l.split(':'));
    check('kiegészítők: az admin pályaváltó menüje a gyűjtemény pályáit mutatja, sorrendben (WorkshopMaps)',
      maplistEntries.length > 0 && JSON.stringify(Object.entries(sa.WorkshopMaps ?? {})) === JSON.stringify(maplistEntries.map(([n, id]) => [n, Number(id)]))
      && Array.isArray(sa.DefaultMaps) && sa.DefaultMaps.length === 0, JSON.stringify({ WorkshopMaps: sa.WorkshopMaps, DefaultMaps: sa.DefaultMaps }));
    check('kiegészítők: az admin plugin magyarul, [CS2-HUN] előtaggal minden nyelven', panel.files.get(`${SA_LANG}/hu.json`)?.content === REPO_FILE('lang', 'CS2-SimpleAdmin', 'hu.json')
      && JSON.parse(panel.files.get(`${SA_LANG}/en.json`).content).sa_prefix === JSON.parse(REPO_FILE('lang', 'CS2-SimpleAdmin', 'hu.json')).sa_prefix
      && JSON.parse(panel.files.get(`${SA_LANG}/en.json`).content).sa_kick === 'Kick');
    const overrides = JSON.parse(panel.files.get(`${CSS_DIR}/configs/admin_overrides.json`)?.content ?? '{}');
    check('kiegészítők: parancsjogok a jóváhagyott lépcső szerint (!rr, !vote Admintól; átnevezés, IP-kitiltás FőAdmintól), a szerveren lévő felülírás marad',
      ['css_rr', 'css_rg', 'css_restart', 'css_restartgame', 'css_vote'].every((name) => overrides[name]?.flags?.[0] === '@css/changemap' && overrides[name].check_type === 'all')
      && overrides.css_rename?.flags?.[0] === '@css/unban' && overrides.css_prename?.flags?.[0] === '@css/unban' && overrides.css_banip?.flags?.[0] === '@css/permban'
      && overrides.css_sajat?.flags?.[0] === '@css/vip', JSON.stringify(overrides));
    // Az !admin a CS2HUN adminpaneljéé; a szerveren átnevezett többi parancs marad.
    const saCommands = JSON.parse(panel.files.get(SA_COMMANDS)?.content ?? '{}').commands ?? {};
    check('kiegészítők: az !admin a CS2HUN-é, a SimpleAdmin menüje !saadmin, a többi parancsneve változatlan',
      JSON.stringify(saCommands.css_admin) === '{"aliases":["css_saadmin"]}' && saCommands.css_kick?.aliases?.join() === 'css_kick,css_kirug' && Object.keys(saCommands).length === 2, JSON.stringify(saCommands));
    check('kiegészítők: a !adminhelp magyar súgója a repóból', panel.files.get(`${CSS_DIR}/plugins/CS2-SimpleAdmin/admin_help.txt`)?.content === REPO_FILE('configs', 'admin_help.txt'));
    // A skinek menüje (MenuManagerCore): magyar nyelvi fájl nélkül a nyers kulcsok látszottak (2026-11-07).
    check('kiegészítők: a menük magyar szövegei a repóból (menumanager.*)', panel.files.get(`${CSS_DIR}/plugins/MenuManagerCore/lang/hu.json`)?.content
      === REPO_FILE('lang', 'MenuManagerCore', 'hu.json') && JSON.parse(REPO_FILE('lang', 'MenuManagerCore', 'hu.json'))['menumanager.selected_item'].includes('[MENUITEM]'));
    // Egységes menüvezérlés (2026-12-01): minden menü (MenuManagerCore: !knife, !ws, !guns, admin; CS2MenuManager: !rtv)
    // ugyanazokkal a gombokkal, és amíg nyitva van, a játékos nem mozog.
    const mmc = parseCssJson(panel.files.get(MMC_CONFIG)?.content ?? '{}');
    check('menük: a MenuManagerCore gombjai a menu_controls.json szerint (W/S, A/D, E, Shift, R), fagyasztással, mindig WASD-menü',
      MENU_CONTROLS.Up === 'Forward' && MENU_CONTROLS.Back === 'Speed' && MENU_CONTROLS.Exit === 'Reload' && MENU_CONTROLS.FreezePlayer === true
      && JSON.stringify(mmc.ButtonsConfig) === JSON.stringify({ UpButton: 8, DownButton: 16, LeftButton: 512, RightButton: 1024, SelectButton: 32, BackButton: 65536, ExitButton: 8192 })
      && mmc.MoveWhileOpenMenu === false && mmc.DefaultMenu === 'ButtonMenu' && /mozgás W\/S, lapozás A\/D, kiválasztás E, vissza Shift, kilépés R; a játékos nem mozog/.test(out), JSON.stringify(mmc));
    const cs2mm = panel.files.get(CS2MM_CONFIG)?.content ?? '';
    check('menük: a pályaszavazás menüje (CS2MenuManager) ugyanazokkal a gombokkal, fagyasztással, a repóból',
      cs2mm === REPO_FILE('configs', 'CS2MenuManager', 'config.toml') && /\[Buttons\]\nScrollUp = "W"\nScrollDown = "S"\nSelect = "E"\nPrev = "Shift"\nExit = "R"/.test(cs2mm)
      && /FreezePlayer = true/.test(cs2mm) && /ForceConfigSettings = true/.test(cs2mm), cs2mm.slice(0, 300));
    // A pálya végi szavazás menüje a repó vote_panorama.json-jától függ: kitöltött WorkshopId-nél a kattintható
    // („panorama”) menü a csomag fájljával, üresen WASD-menü (a két esetet külön is nézi a szavazómenü-próba lent).
    const repoPanorama = JSON.parse(REPO_FILE('configs', 'vote_panorama.json'));
    const panoramaOn = Boolean(repoPanorama.WorkshopId);
    check(`menük: a pálya végi szavazás ${panoramaOn ? 'kattintható (panorama) menü' : 'WASD-menü'}, a többi szavazómenü WASD, a szavazás 15 mp; a skinek és az admin menüje is mindig WASD-menü`,
      rtvConfig.EndOfMapVote?.MenuType === (panoramaOn ? 'panorama' : 'WasdMenu') && rtvConfig.EndOfMapVote.VoteDuration === 15 && rtvConfig.Rtv.MapVoteDuration === 15
      && (panoramaOn ? rtvConfig.PanoramaMenu?.AddonName === repoPanorama.Layout && rtvConfig.PanoramaMenu.EnableClickVoting === true : rtvConfig.PanoramaMenu === undefined)
      && rtvConfig.Nominate.MenuType === 'WasdMenu' && rtvConfig.Votemap?.MenuType === 'WasdMenu' && rtvConfig.MapChooser?.MenuType === 'WasdMenu'
      && parseCssJson(panel.files.get(WP_CONFIG).content).MenuType === 'dynamic' && sa.MenuConfigs?.MenuType === 'dynamic', JSON.stringify({ rtv: rtvConfig, sa: sa.MenuConfigs }));
    {
      // A „Maradjon” sor is egy hely a MapsToShow-ból: a pálya végi szavazásban eggyel több, így minden pálya benne van.
      const mapCount = maplist.split('\n').filter((l) => l && !l.startsWith('//')).length;
      check('pályaszavazás: minden pálya a pálya végi szavazásban (MapsToShow = pályák + a „Maradjon” sor), az !rtv-ben is mind',
        mapCount > 0 && rtvConfig.EndOfMapVote?.MapsToShow === mapCount + 1 && rtvConfig.Rtv?.MapsToShow === mapCount,
        JSON.stringify({ mapCount, end: rtvConfig.EndOfMapVote?.MapsToShow, rtv: rtvConfig.Rtv?.MapsToShow }));
    }
    check('pályaszavazás: a szavazás után rögtön vált (az !rtv után sincs külön várakozás, és nem a kör végén: MapChangeDelay 0)',
      rtvConfig.Rtv?.MapChangeDelay === 0 && rtvConfig.Rtv.ChangeAtRoundEnd === false, JSON.stringify(rtvConfig.Rtv));
    check('pályaszavazás: a pálya idejének végén indul, mindenkinek, a mostani pálya is választható (+15 perc, akárhányszor)',
      rtvConfig.General?.ForceMapChange === false && rtvConfig.General.MaxMapExtensions === 0 && rtvConfig.General.RoundTimeExtension === 15
      && rtvConfig.EndOfMapVote?.Enabled === true && rtvConfig.EndOfMapVote.IncludeExtendCurrentMap === true
      && rtvConfig.EndOfMapVote.ChangeMapImmediately === false, JSON.stringify(rtvConfig.General));
    check('kiegészítők: aréna nélkül az aréna szövegeihez és játékmódjához nem nyúl', !panel.files.has(`${K4_LANG}/hu.json`)
      && !panel.files.has(`${CSS_DIR}/plugins/K4-Arenas/gameconfig.cfg`));
    // A tábla SZERVERHONLAP gombja a motd.txt címére visz.
    check('kiegészítők: a motd.txt a weboldal címével (a tábla SZERVERHONLAP gombja)', panel.files.get('/game/csgo/motd.txt')?.content === REPO_FILE('configs', 'motd.txt')
      && /^https:\/\/cs2hun\.hu\/\n$/.test(REPO_FILE('configs', 'motd.txt')) && /Szerverhonlap \(a tábla gombja\): https:\/\/cs2hun\.hu\//.test(out), panel.files.get('/game/csgo/motd.txt')?.content);
    check('kiegészítők: az adatbázis-jelszó nincs a kimenetben', !out.replace(`::add-mask::${DB_PASSWORD}`, '').includes(DB_PASSWORD));
    check('skinek: a WeaponPaints a csomagban a gamedata-fájljával, csak a magyar és az angol tárgy-adattal',
      raw.includes('addons/counterstrikesharp/plugins/WeaponPaints/WeaponPaints.dll') && raw.includes('addons/counterstrikesharp/gamedata/weaponpaints.json')
      && raw.includes('plugins/WeaponPaints/data/skins_hu.json') && raw.includes('plugins/WeaponPaints/data/skins_en.json')
      && !raw.includes('skins_de.json') && !raw.includes('gloves_ja.json'), (raw.match(/WeaponPaints\/[^\s\u0000]*/g) ?? []).join(' '));
    check('skinek: a beállítás (adatbázis) már a kicsomagolás előtt fent van (a CounterStrikeSharp azonnal betölti a plugint)',
      parseCssJson(panel.wpConfigAtExtract ?? '{}').DatabaseHost === 'db.kamu.hu', String(panel.wpConfigAtExtract).slice(0, 200));
    const wp = parseCssJson(panel.files.get(WP_CONFIG)?.content ?? '{}');
    check('skinek: a játékszerver adatbázisa, magyar skin-nevek, a weboldal, a skinek parancsai a CS2HUN-é (a WeaponPaints menüi wp-előtaggal), nincs !kill',
      wp.DatabaseHost === 'db.kamu.hu' && wp.DatabasePort === 3306 && wp.DatabaseName === 's7_arena' && wp.DatabaseUser === 'u7_kamu'
      && wp.DatabasePassword === DB_PASSWORD && wp.SkinsLanguage === 'hu' && wp.Website === 'cs2hun.hu/skins' && wp.ConfigVersion === 10
      && ['SkinSelection', 'Knife', 'Glove', 'Agent'].map((key) => wp.Additional?.[`Command${key}`]?.join()).join() === 'wpskins,wpknife,wpgloves,wpagents'
      && wp.Additional.CommandKillEnabled === false,
      JSON.stringify({ ...wp, DatabasePassword: '…' }));
    const core = JSON.parse(panel.files.get(CORE_JSON).content);
    check('skinek: a CounterStrikeSharp FollowCS2ServerGuidelines kikapcsolva, a többi beállítás marad', core.FollowCS2ServerGuidelines === false
      && core.PluginHotReloadEnabled === true && /FollowCS2ServerGuidelines = false/.test(out), JSON.stringify(core));
    const wpEn = JSON.parse(panel.files.get(`${CSS_DIR}/plugins/WeaponPaints/lang/en.json`).content);
    check('skinek: magyar szövegek a repóból, [CS2-HUN] előtaggal a többi nyelven is', panel.files.get(`${CSS_DIR}/plugins/WeaponPaints/lang/hu.json`)?.content === REPO_FILE('lang', 'WeaponPaints', 'hu.json')
      && wpEn.wp_prefix === JSON.parse(REPO_FILE('lang', 'WeaponPaints', 'hu.json')).wp_prefix && wpEn.None === 'None', JSON.stringify(wpEn));

    // Ismételt futás: a szavazó saját (kiegészített) beállítása megmarad, csak a mi két értékünk íródik felül.
    panel.files.set(`${CSS_DIR}/configs/plugins/RockTheVote/RockTheVote.json`, { content: `${CSS_CONFIG_HEADER}${JSON.stringify({ ...rtvConfig, Rtv: { ...rtvConfig.Rtv, VotePercentage: 70, MapStartDelay: 180 }, Nominate: { Permission: '@css/vip' }, General: { MapsInCoolDown: 2 } }, null, 2)}`, modified: Date.now() });
    // Ismételt futás: a plugin által kiegészített beállítás (megjegyzéses fejléccel) megmarad, csak az adatbázis frissül.
    panel.files.set(SA_CONFIG, { content: `${CSS_CONFIG_HEADER}${JSON.stringify({ ...sa, MultiServerMode: false, DatabaseConfig: { ...sa.DatabaseConfig, DatabaseType: 'SQLite' } }, null, 2)}`, modified: Date.now() });
    // Ismételt futás: a skin-plugin szerveren átírt beállításai (pl. menütípus, kikapcsolt zenekészlet) megmaradnak.
    panel.files.set(MMC_CONFIG, { content: `${CSS_CONFIG_HEADER}${JSON.stringify({ ...mmc, SoundClick: 'kamu.vsnd', MoveWhileOpenMenu: true, ButtonsConfig: { ...mmc.ButtonsConfig, BackButton: 4 } }, null, 2)}`, modified: Date.now() });
    panel.files.set(WP_CONFIG, { content: `${CSS_CONFIG_HEADER}${JSON.stringify({ ...wp, MenuType: 'center', SkinsLanguage: 'en', Additional: { ...wp.Additional, MusicEnabled: false } }, null, 2)}`, modified: Date.now() });
    // Ha az aréna fent van, az install-addons az aréna magyar szövegeit is felteszi (a belépési sorok jelölése a CS2HUN
    // chat-szűrőjének).
    panel.addFile(K4_CONFIG, JSON.stringify({ 'database-settings': { host: 'db' } }));
    panel.addFile(`${CSS_DIR}/plugins/K4-Arenas/K4-Arenas.dll`, 'k4');
    const again = await runScript(panel, { action: 'install-addons' });
    const k4Hu = JSON.parse(panel.files.get(`${K4_LANG}/hu.json`)?.content ?? '{}');
    check('kiegészítők ismét: árénával az aréna játékmódja is fent (a tábla csapatnevei: CS2HUN.HU)',
      panel.files.get(`${CSS_DIR}/plugins/K4-Arenas/gameconfig.cfg`)?.content === REPO_FILE('configs', 'k4-gameconfig.cfg')
      && /^mp_teamname_2 "CS2HUN\.HU"$/m.test(REPO_FILE('configs', 'k4-gameconfig.cfg')), again.out.slice(-600));
    check('kiegészítők ismét: az aréna magyar szövegei is fent, a K4 belépési sorai jelölve (a chat-szűrő elnyeli őket)',
      panel.files.get(`${K4_LANG}/hu.json`)?.content === HU_JSON && ['k4.chat.queue_added', 'k4.chat.arena_afk', 'k4.chat.arena_commands']
        .every((key) => k4Hu[key]?.startsWith('\u200b\u2060')) && !k4Hu['k4.chat.arena_roundstart_html'].includes('\u200b'), JSON.stringify(k4Hu).slice(0, 400));
    check('kiegészítők ismét: a kör eleji aréna-sor is jelölve (csak középen látszik), a menücímekben nincs chat-színkód',
      k4Hu['k4.chat.arena_roundstart']?.startsWith('\u200b\u2060') && !/\{/.test(k4Hu['k4.menu.roundpref.title']) && !/\{/.test(k4Hu['k4.menu.weaponpref.title']),
      JSON.stringify(k4Hu).slice(0, 400));
    check('kiegészítők ismét: a !guns/!rounds menü (KitsuneMenu) beállítása is fent',
      panel.files.get(`${KITSUNE_DIR}/menu_config.jsonc`)?.content === REPO_FILE('configs', 'KitsuneMenu', 'menu_config.jsonc')
      && panel.files.get(`${KITSUNE_DIR}/menu_translations.jsonc`)?.content === REPO_FILE('configs', 'KitsuneMenu', 'menu_translations.jsonc'), again.out.slice(-600));
    const wp2 = parseCssJson(panel.files.get(WP_CONFIG).content);
    // A menü típusa a miénk (egységes menüvezérlés, menu_controls.json): a szerveren átírt „center” visszaáll WASD-menüre.
    check('skinek ismét: a szerveren átírt beállítások maradnak, a mieink (a menü típusa is) visszaállnak', wp2.MenuType === 'dynamic' && wp2.Additional.MusicEnabled === false
      && wp2.SkinsLanguage === 'hu' && wp2.Additional.CommandKillEnabled === false, JSON.stringify({ ...wp2, DatabasePassword: '…' }));
    const sa2 = parseCssJson(panel.files.get(SA_CONFIG).content);
    check('kiegészítők ismét: a meglévő admin-beállítás megmarad, az adatbázis újra MySQL', again.code === 0 && sa2.MultiServerMode === false && sa2.DatabaseConfig.DatabaseType === 'MySQL', again.out.slice(-600));
    const rtv2 = JSON.parse(panel.files.get(`${CSS_DIR}/configs/plugins/RockTheVote/RockTheVote.json`).content);
    check('kiegészítők ismét: a szavazó egyéb beállításai megmaradnak, a saját értékek visszaállnak',
      rtv2.Rtv.VotePercentage === 70 && rtv2.General.MapsInCoolDown === 0 && rtv2.Rtv.MapsToShow === maplist.split('\n').filter((l) => l && !l.startsWith('//')).length && rtv2.Rtv.MapStartDelay === 60 && rtv2.Nominate.Permission === ''
      && rtv2.Nominate.MenuType === 'WasdMenu' && rtv2.Rtv.MapVoteDuration === MENU_CONTROLS.MapVoteSeconds, JSON.stringify(rtv2));
    const mmc2 = parseCssJson(panel.files.get(MMC_CONFIG).content);
    check('menük ismét: a MenuManagerCore szerveren átírt egyéb beállítása marad, a gombok és a fagyasztás visszaállnak',
      mmc2.SoundClick === 'kamu.vsnd' && mmc2.ButtonsConfig.BackButton === 65536 && mmc2.MoveWhileOpenMenu === false && mmc2.DefaultMenu === 'ButtonMenu', JSON.stringify(mmc2));

    // A saját plugin (CS2HUN): a munkafolyamat lefordítja (PLUGIN_BUILD_DIR), a szkript a többi mellé csomagolja, és a
    // server.cfg napló-továbbításából írja be a bot olvasó végpontját (a kulcs nem látszik a kimenetben).
    const buildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2hun-build-'));
    fs.mkdirSync(path.join(buildDir, 'lang'));
    fs.writeFileSync(path.join(buildDir, 'CS2HUN.dll'), 'kamu-plugin');
    // A weboldali skinekhez a MySqlConnector is a plugin mellé kerül; a CounterStrikeSharp sajátja nem (a szerveré fut).
    fs.writeFileSync(path.join(buildDir, 'MySqlConnector.dll'), 'kamu-mysql');
    fs.writeFileSync(path.join(buildDir, 'CounterStrikeSharp.API.dll'), 'kamu-css');
    fs.copyFileSync(path.join(ROOT, 'game-server', 'plugin', 'CS2HUN', 'lang', 'hu.json'), path.join(buildDir, 'lang', 'hu.json'));
    const PLUGIN_KEY = 'PluginKulcs0123456789abcdefXYZ';
    panel.addFile('/game/csgo/cfg/server.cfg', `hostname "CS2 HUN"\nlog on\n// logaddress_add_http "http://9.9.9.9:1/cs2-log/regi-kikommentelt-kulcs-000"\nlogaddress_add_http "http://1.2.3.4:5015/cs2-log/${PLUGIN_KEY}"\n`);
    panel.addFile(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`, `${CSS_CONFIG_HEADER}${JSON.stringify({ ApiBase: 'http://regi', RefreshSeconds: 45, ConfigVersion: 1 })}`);
    panel.power.length = 0;
    const withPlugin = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir } });
    const pluginZip = panel.uploads.filter((u) => /^cs2hun-addons/.test(u.name)).pop()?.raw ?? '';
    const pluginConfig = JSON.parse(panel.files.get(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`)?.content ?? '{}');
    check('saját plugin: lefut, a többi mellé csomagolva (a dll, a MySqlConnector és a nyelvi fájl, a CounterStrikeSharp nem), betöltődött', withPlugin.code === 0
      && pluginZip.includes('addons/counterstrikesharp/plugins/CS2HUN/CS2HUN.dll') && pluginZip.includes('addons/counterstrikesharp/plugins/CS2HUN/lang/hu.json')
      && pluginZip.includes('addons/counterstrikesharp/plugins/CS2HUN/MySqlConnector.dll') && !pluginZip.includes('plugins/CS2HUN/CounterStrikeSharp')
      && /a skinek és a saját plugin \(CS2HUN\) betöltődött/.test(withPlugin.out), withPlugin.out.slice(-1200));
    check('saját plugin: az ELO-végpont a napló-továbbításból (a kikommentelt sor nem számít), a többi beállítás megmaradt',
      pluginConfig.ApiBase === `http://1.2.3.4:5015/cs2-api/${PLUGIN_KEY}` && pluginConfig.RefreshSeconds === 45, JSON.stringify(pluginConfig));
    check('saját plugin: a kulcs nem látszik a kimenetben', !withPlugin.out.replace(`::add-mask::${PLUGIN_KEY}`, '').includes(PLUGIN_KEY)
      && /cs2-api\/••••/.test(withPlugin.out), withPlugin.out.slice(-1200));
    // Az aréna üzemmódja (game-server/configs/arena.json): a CS2HUN beállításába kerül, a saját aréna cfg-je fent. (A
    // próbák alapból „k4” módban futnak; a repó módja „k4” vagy „instant”.)
    const repoArenaMode = JSON.parse(REPO_FILE('configs', 'arena.json')).Mode;
    check(`aréna: „k4” mód a CS2HUN beállításában is, a saját aréna cfg-je fent (game/csgo/cfg); a repó módja (${repoArenaMode}) érvényes`,
      ['k4', 'instant'].includes(repoArenaMode) && pluginConfig.Arena?.Mode === 'k4'
      && panel.files.get('/game/csgo/cfg/cs2hun-arena.cfg')?.content === REPO_FILE('configs', 'cs2hun-arena.cfg')
      && /^mp_ignore_round_win_conditions 1$/m.test(REPO_FILE('configs', 'cs2hun-arena.cfg'))
      // A gyári csapatválasztó nem nyílhat ki a belépési választó alatt (2026-12-24).
      && /^sv_disable_teamselect_menu 1$/m.test(REPO_FILE('configs', 'cs2hun-arena.cfg')) && /Aréna: K4-Arenas/.test(withPlugin.out),
      JSON.stringify(pluginConfig.Arena));
    {
      // „instant”: a K4-Arenas és a bot-kiegészítője a plugins/disabled mappába; vissza „k4”-re: onnan vissza.
      const K4_DLL = `${CSS_DIR}/plugins/K4-Arenas/K4-Arenas.dll`;
      const K4_BOTS_DLL = `${CSS_DIR}/plugins/K4-Arenas-Bots/K4-Arenas-Bots.dll`;
      panel.addFile(K4_DLL, 'k4');
      panel.addFile(K4_BOTS_DLL, 'k4-bots');
      const modeDir = (mode) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-arena-'));
        fs.cpSync(K4_MODE_DIR, dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'configs', 'arena.json'), JSON.stringify({ Mode: mode }));
        return dir;
      };
      const instantDir = modeDir('instant');
      const instant = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: instantDir } });
      const instantConfig = JSON.parse(panel.files.get(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`)?.content ?? '{}');
      check('aréna „instant”: a K4-Arenas és a K4-Arenas-Bots kikapcsolva (plugins/disabled), a CS2HUN-ban Arena.Mode: instant, a többi beállítás marad',
        instant.code === 0 && !panel.files.has(K4_DLL) && !panel.files.has(K4_BOTS_DLL)
        && panel.files.get(`${CSS_DIR}/plugins/disabled/K4-Arenas/K4-Arenas.dll`)?.content === 'k4'
        && panel.files.has(`${CSS_DIR}/plugins/disabled/K4-Arenas-Bots/K4-Arenas-Bots.dll`)
        && instantConfig.Arena?.Mode === 'instant' && instantConfig.RefreshSeconds === 45 && /Aréna: saját \(azonnali új ellenfél/.test(instant.out),
        `${instant.out.slice(-800)}\n${JSON.stringify(instantConfig.Arena)}`);
      // A rangképek ELO-határai a repóból (2026-12-01: 0-tól, 35 pontonként): a szerveren lévő régi lista helyére kerülnek,
      // a többi beállítás marad; hibás lista (nem 17 növekvő szám) érthető hibával megállítja a telepítést.
      {
        const repoArena = JSON.parse(REPO_FILE('configs', 'arena.json'));
        const eloDir = modeDir('instant');
        fs.writeFileSync(path.join(eloDir, 'configs', 'arena.json'), JSON.stringify({ Mode: 'instant', SkillGroupElo: repoArena.SkillGroupElo }));
        const before = JSON.parse(panel.files.get(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`)?.content ?? '{}');
        panel.addFile(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`, JSON.stringify({ ...before, SkillGroupElo: [700, 750, 800, 850, 900, 950, 1000, 1050, 1100, 1150, 1200, 1250, 1300, 1350, 1400, 1450, 1500] }));
        const withElo = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: eloDir } });
        const eloConfig = JSON.parse(panel.files.get(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`)?.content ?? '{}');
        check('rangok: a repó ELO-határai (0-tól, Silver I a kezdés) a szerveren lévő régi lista helyére kerülnek, a többi beállítás marad',
          withElo.code === 0 && Array.isArray(repoArena.SkillGroupElo) && repoArena.SkillGroupElo.length === 17 && repoArena.SkillGroupElo[0] > 0
          && JSON.stringify(eloConfig.SkillGroupElo) === JSON.stringify(repoArena.SkillGroupElo) && eloConfig.RefreshSeconds === 45
          && eloConfig.Arena?.Mode === 'instant', `${withElo.out.slice(-600)}\n${JSON.stringify(eloConfig.SkillGroupElo)}`);
        fs.writeFileSync(path.join(eloDir, 'configs', 'arena.json'), JSON.stringify({ Mode: 'instant', SkillGroupElo: [35, 70, 50] }));
        const badElo = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: eloDir } });
        const afterBad = JSON.parse(panel.files.get(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`)?.content ?? '{}');
        check('rangok: hibás ELO-határ lista esetén érthető hiba, a szerver beállítása nem változik',
          badElo.code !== 0 && /SkillGroupElo 17 növekvő/.test(badElo.out)
          && JSON.stringify(afterBad.SkillGroupElo) === JSON.stringify(repoArena.SkillGroupElo), badElo.out.slice(-600));
        // A neon tábla (2026-12-10) a repóból kapcsol: a modell és az igazítás a CS2HUN Arena.Branding-jába kerül, a felirat
        // többi, szerveren átírt beállítása marad. A repóban üres (a régi felirat) vagy a csomag egyik modellje (2026-12-10
        // óta a neon tábla, a Workshop-csomag frissítése után).
        const repoBrand = JSON.parse(REPO_FILE('configs', 'arena.json'));
        const brandConfig = JSON.parse(panel.files.get(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`)?.content ?? '{}');
        panel.addFile(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`,
          JSON.stringify({ ...brandConfig, Arena: { ...brandConfig.Arena, Branding: { Text: 'CS2HUN.HU', FontSize: 99 } } }));
        fs.writeFileSync(path.join(eloDir, 'configs', 'arena.json'), JSON.stringify({ Mode: 'instant', SkillGroupElo: repoArena.SkillGroupElo,
          BrandModel: 'models/cs2hun/neon_sign.vmdl', BrandModelRotation: [0, 90, 0], BrandModelScale: 1.25 }));
        const neon = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: eloDir } });
        const neonConfig = JSON.parse(panel.files.get(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`)?.content ?? '{}');
        check('neon tábla: a repó BrandModel-je, igazítása és mérete a CS2HUN beállításába kerül, a felirat többi beállítása marad',
          neon.code === 0 && (repoBrand.BrandModel === '' || fs.existsSync(path.join(ROOT, 'game-server', 'workshop', 'cs2hun_vote', repoBrand.BrandModel))) && neonConfig.Arena?.Branding?.Model === 'models/cs2hun/neon_sign.vmdl'
          && JSON.stringify(neonConfig.Arena?.Branding?.ModelRotation) === '[0,90,0]' && neonConfig.Arena?.Branding?.ModelScale === 1.25
          && neonConfig.Arena?.Branding?.FontSize === 99 && neonConfig.Arena?.Branding?.Text === 'CS2HUN.HU' && neonConfig.Arena?.Mode === 'instant',
          `${neon.out.slice(-600)}\n${JSON.stringify(neonConfig.Arena)}`);
        // A ModelDoc a lapot +90°-kal elforgatva fordítja be (2026-12-10: a tábla merőlegesen állt ki a falból): a neon
        // táblához a repóban a [0, -90, 0] igazítás kell (a plugin próbája: NeonSignScenarios).
        check('neon tábla: a repóban a neon táblához a [0, -90, 0] igazítás tartozik (a befordított lap a falra simul)',
          repoBrand.BrandModel !== 'models/cs2hun/neon_sign.vmdl' || JSON.stringify(repoBrand.BrandModelRotation) === '[0,-90,0]',
          JSON.stringify(repoBrand.BrandModelRotation));
        fs.writeFileSync(path.join(eloDir, 'configs', 'arena.json'), JSON.stringify({ Mode: 'instant', SkillGroupElo: repoArena.SkillGroupElo,
          BrandModel: 'models/cs2hun/nincs_ilyen.vmdl' }));
        const badNeon = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: eloDir } });
        const afterBadNeon = JSON.parse(panel.files.get(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`)?.content ?? '{}');
        check('neon tábla: a csomagban nem létező modell érthető hibával megállítja a telepítést, a szerver beállítása nem változik',
          badNeon.code !== 0 && /BrandModel \(models\/cs2hun\/nincs_ilyen\.vmdl\) nincs meg/.test(badNeon.out)
          && afterBadNeon.Arena?.Branding?.Model === 'models/cs2hun/neon_sign.vmdl', badNeon.out.slice(-600));
        fs.writeFileSync(path.join(eloDir, 'configs', 'arena.json'), JSON.stringify({ Mode: 'instant', SkillGroupElo: repoArena.SkillGroupElo }));
        const offNeon = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: eloDir } });
        const offConfig = JSON.parse(panel.files.get(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`)?.content ?? '{}');
        check('neon tábla: BrandModel nélkül üres a modell (a régi felirat), alap igazítással',
          offNeon.code === 0 && offConfig.Arena?.Branding?.Model === '' && JSON.stringify(offConfig.Arena?.Branding?.ModelRotation) === '[0,0,0]'
          && offConfig.Arena?.Branding?.ModelScale === 1 && offConfig.Arena?.Branding?.FontSize === 99, offNeon.out.slice(-600));
      }
      // Újra „instant”, K4 nélkül a plugins mappában: a K4 szövegei nem kerülnek fel (nem jön létre csonka mappa), a
      // kikapcsolt példány érintetlen marad.
      const quiet = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: instantDir } });
      check('aréna „instant” ismét: nincs csonka plugins/K4-Arenas mappa, a kikapcsolt K4-Arenas érintetlen',
        quiet.code === 0 && ![...panel.files.keys()].some((f) => f.startsWith(`${CSS_DIR}/plugins/K4-Arenas/`))
        && panel.files.get(`${CSS_DIR}/plugins/disabled/K4-Arenas/K4-Arenas.dll`)?.content === 'k4', quiet.out.slice(-800));
      const configureInstant = await runScript(panel, { action: 'configure-arena', env: { GAME_FILES_DIR: instantDir } });
      check('aréna „instant”: a configure-arena érthető hibával áll meg (a K4 ki van kapcsolva)',
        configureInstant.code !== 0 && /„instant” módban ki van kapcsolva/.test(configureInstant.out), configureInstant.out.slice(-600));
      // Újra „instant” (pl. egy install-arena után ismét fent van a K4): a régi kikapcsolt példány helyére az új kerül.
      panel.addFile(K4_DLL, 'k4-uj');
      const again2 = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: instantDir } });
      check('aréna „instant” ismét: a frissen felkerült K4-Arenas is kikapcsolva, a régi kikapcsolt példány helyén',
        again2.code === 0 && !panel.files.has(K4_DLL) && panel.files.get(`${CSS_DIR}/plugins/disabled/K4-Arenas/K4-Arenas.dll`)?.content === 'k4-uj',
        again2.out.slice(-800));
      const k4Dir = modeDir('k4');
      const back = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: k4Dir } });
      fs.rmSync(k4Dir, { recursive: true, force: true });
      check('aréna vissza „k4”-re: a K4-Arenas és a bot-kiegészítő újra a helyén, a CS2HUN-ban Arena.Mode: k4',
        back.code === 0 && panel.files.get(K4_DLL)?.content === 'k4-uj' && panel.files.has(K4_BOTS_DLL)
        && !panel.files.has(`${CSS_DIR}/plugins/disabled/K4-Arenas/K4-Arenas.dll`)
        && JSON.parse(panel.files.get(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`).content).Arena?.Mode === 'k4', back.out.slice(-800));
      fs.rmSync(instantDir, { recursive: true, force: true });
      const badDir = modeDir('gyors');
      const uploadsBefore = panel.uploads.length;
      const bad = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: badDir } });
      fs.rmSync(badDir, { recursive: true, force: true });
      check('aréna: ismeretlen mód („gyors”): piros, érthető üzenettel, és semmi nem kerül fel',
        bad.code !== 0 && /a Mode „k4” vagy „instant” legyen/.test(bad.out) && panel.uploads.length === uploadsBefore, bad.out.slice(-600));
    }
    // A kattintható pályaszavazó menü (vote_panorama.json, 2026-12-09): ha a WorkshopId be van írva, a MultiAddonManager
    // (Metamod-bővítmény) a többi mellé kerül, a beállítása a Workshop-csomaggal, és a RockTheVote „panorama” menüt használ
    // (9 pálya + „Maradjon”); üresen a MultiAddonManager lekerül, és minden marad WASD-menü.
    {
      const MAM_VDF = '/game/csgo/addons/metamod/multiaddonmanager.vdf';
      const MAM_CFG = '/game/csgo/cfg/multiaddonmanager/multiaddonmanager.cfg';
      const RTV_JSON = `${CSS_DIR}/configs/plugins/RockTheVote/RockTheVote.json`;
      const WORKSHOP_ID = '3851234567';
      const voteDir = (settings) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-vote-'));
        fs.cpSync(K4_MODE_DIR, dir, { recursive: true });
        const base = JSON.parse(fs.readFileSync(path.join(dir, 'configs', 'vote_panorama.json'), 'utf8'));
        fs.writeFileSync(path.join(dir, 'configs', 'vote_panorama.json'), JSON.stringify({ ...base, ...settings }));
        return dir;
      };
      const repoVote = JSON.parse(REPO_FILE('configs', 'vote_panorama.json'));
      check('szavazómenü: a repóban a WorkshopId üres vagy szám, a Layout a csomag fájlja (game-server/workshop/cs2hun_vote)',
        /^([0-9]{6,12})?$/.test(repoVote.WorkshopId) && fs.existsSync(path.join(ROOT, 'game-server', 'workshop', 'cs2hun_vote', repoVote.Layout))
        && /s2r:\/\/panorama\/styles\/custom_game\/cs2hun_vote\.vcss_c/.test(REPO_FILE('workshop', 'cs2hun_vote', 'panorama', 'layout', 'custom_game', 'cs2hun_vote.xml'))
        && fs.existsSync(path.join(ROOT, 'game-server', 'workshop', 'cs2hun_vote', 'panorama', 'styles', 'custom_game', 'cs2hun_vote.css')),
        JSON.stringify(repoVote));
      // A csapatlogó ugyanebben a csomagban: a játék a panorama/images/tournaments/teams/<mp_teamlogo>.svg-t keresi.
      // Csak egyszerű elemek (téglalap, útvonal), hogy a Panorama SVG-rajzolója biztosan értse; a build.ps1 minden
      // forrása megvan, és a logót is fordítja.
      {
        const pkg = path.join(ROOT, 'game-server', 'workshop', 'cs2hun_vote');
        const logo = REPO_FILE('workshop', 'cs2hun_vote', 'panorama', 'images', 'tournaments', 'teams', 'cs2hun.svg');
        const tags = [...logo.matchAll(/<([a-zA-Z]+)/g)].map((m) => m[1]);
        const build = fs.readFileSync(path.join(pkg, 'build.ps1'), 'utf8');
        const drawn = fs.readdirSync(path.join(pkg, 'panorama', 'images', 'custom_game', 'cs2hun')).sort();
        const expected = Object.keys(require('../hud/build-images.js').FILES).map((name) => `${name}.svg`).sort();
        const sources = [...build.matchAll(/^\s*"((?:panorama|materials|models)\\[^"]+\.(?:xml|css|svg|vmat|vmdl|png|smd))"/gm)].map((m) => m[1]);
        check('csapatlogó: a csomagban van (tournaments/teams/cs2hun.svg, 512×512, csak rect és path), és a build.ps1 fordítja',
          /^<svg [^>]*viewBox="0 0 512 512"/.test(logo) && tags[0] === 'svg' && tags.slice(1).every((t) => t === 'rect' || t === 'path')
          && tags.includes('path') && sources.length === 9 && sources.includes('panorama\\images\\tournaments\\teams\\cs2hun.svg')
          // A középső panelek (cs2hun_hud) is; a szabályaikat a scripts/hud/check.js nézi.
          && ['cs2hun_hud'].every((name) => sources.includes(`panorama\\layout\\custom_game\\${name}.xml`) && sources.includes(`panorama\\styles\\custom_game\\${name}.css`))
          // A felületek rajzait a mappából veszi: pontosan azok vannak benne, amiket a scripts/hud/build-images.js készít.
          && build.includes('$ImageDir = "panorama\\images\\custom_game\\cs2hun"') && drawn.join() === expected.join()
          && sources.every((s) => fs.existsSync(path.join(pkg, ...s.split('\\'))))
          && build.includes('"panorama\\images\\tournaments\\teams\\cs2hun.vsvg_c"'),
          `${tags.join(',')} | ${sources.join(', ')} | rajzok: ${drawn.length} / ${expected.length}`);
        // 2026-12-10 óta be is van kapcsolva: mindkét játékmód (K4 és saját aréna) a csomag logóját nevezi meg.
        check('csapatlogó: bekapcsolva mindkét játékmódban (mp_teamlogo_1/2 "cs2hun", a csomag logójának neve)',
          ['k4-gameconfig.cfg', 'cs2hun-arena.cfg'].every((cfg) => /^mp_teamlogo_1 "cs2hun"$/m.test(REPO_FILE('configs', cfg))
            && /^mp_teamlogo_2 "cs2hun"$/m.test(REPO_FILE('configs', cfg)))
          && fs.existsSync(path.join(pkg, 'panorama', 'images', 'tournaments', 'teams', 'cs2hun.svg')));
        // A neon tábla (2026-12-10) ugyanebben a csomagban: az anyag (saját fényű, nem átlátszó: sötét tábla, hogy világos
        // falon is látsszon; additívan alig látszott), a modell (a lap az
        // SMD-ből, az anyaggal), a kép és a lap, és a build.ps1 mindkettőt fordítja (a kép .vtex_c-jét is keresi).
        const vmat = REPO_FILE('workshop', 'cs2hun_vote', 'materials', 'cs2hun', 'neon_sign.vmat');
        const vmdl = REPO_FILE('workshop', 'cs2hun_vote', 'models', 'cs2hun', 'neon_sign.vmdl');
        const smd = REPO_FILE('workshop', 'cs2hun_vote', 'models', 'cs2hun', 'neon_sign.smd');
        const png = fs.readFileSync(path.join(pkg, 'materials', 'cs2hun', 'neon_sign.png'));
        check('neon tábla: anyag, modell, kép és lap a csomagban, a build.ps1 fordítja őket',
          /shader "csgo_unlitgeneric\.vfx"/.test(vmat) && /^\s*F_UNLIT 1$/m.test(vmat) && !/^\s*F_BLEND_MODE/m.test(vmat) && /TextureColor "materials\/cs2hun\/neon_sign\.png"/.test(vmat)
          && /^<!-- kv3 encoding:text:version\{[0-9a-f-]+\} format:modeldoc\d+:version\{[0-9a-f-]+\} -->/.test(vmdl)
          && vmdl.includes('filename = "models/cs2hun/neon_sign.smd"') && vmdl.includes('"materials/cs2hun/neon_sign.vmat"')
          && /^version 1\b/.test(smd) && /\ntriangles\n/.test(smd) && (smd.match(/\nneon_sign\n/g) || []).length === 4
          && png.readUInt32BE(16) === 2048 && png.readUInt32BE(20) === 512
          && smd.includes('0 0.000000 -80.000000 -20.000000 ') && smd.includes('0 0.000000 80.000000 20.000000 ')
          && ['materials\\cs2hun\\neon_sign.vmat', 'models\\cs2hun\\neon_sign.vmdl', 'materials\\cs2hun\\neon_sign.png', 'models\\cs2hun\\neon_sign.smd'].every((s) => sources.includes(s))
          && build.includes('"materials\\cs2hun\\neon_sign.vmat_c"') && build.includes('"models\\cs2hun\\neon_sign.vmdl_c"')
          && build.includes('$TextureFilter = "neon_sign*.vtex_c"'),
          sources.join(', '));
      }
      const onDir = voteDir({ WorkshopId: WORKSHOP_ID });
      panel.bootConsole = [
        '[MultiAddonManager] Plugin loaded successfully!',
        '[MultiAddonManager] Executing config',
        `[MultiAddonManager] Addon ${WORKSHOP_ID} is not installed, queuing a download`,
        `[MultiAddonManager] Addon ${WORKSHOP_ID} downloaded successfully`,
      ];
      const on = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: onDir } });
      const onZip = panel.uploads.filter((u) => /^cs2hun-addons/.test(u.name)).pop()?.raw ?? '';
      const onRtv = JSON.parse(panel.files.get(RTV_JSON)?.content ?? '{}');
      const mamCfg = panel.files.get(MAM_CFG)?.content ?? '';
      check('szavazómenü be: a MultiAddonManager a csomagban (vdf és .so), a beállítása a Workshop-csomaggal, néma újracsatlakozással',
        on.code === 0 && onZip.includes('addons/metamod/multiaddonmanager.vdf') && onZip.includes('addons/multiaddonmanager/bin/multiaddonmanager.so')
        && new RegExp(`^mm_extra_addons\\s+"${WORKSHOP_ID}"$`, 'm').test(mamCfg) && /^mm_client_extra_addons\s+""$/m.test(mamCfg)
        && /^mm_block_disconnect_messages\s+1$/m.test(mamCfg) && /^mm_cache_clients_with_addons\s+0$/m.test(mamCfg)
        && /^mm_addon_mount_download\s+1$/m.test(mamCfg)
        && /Kattintható szavazómenü: bekapcsolva \(Workshop: 3851234567/.test(on.out), `${on.out.slice(-1500)}\n${mamCfg}`);
      check('szavazómenü be: a RockTheVote „panorama” menüje (9 pálya + „Maradjon”, kattintással, a repó Layout-ja), a jelölés WASD marad',
        onRtv.EndOfMapVote?.MenuType === 'panorama' && onRtv.EndOfMapVote.MapsToShow === Math.min(maplist.split('\n').filter((l) => l && !l.startsWith('//')).length + 1, 10)
        && onRtv.Rtv.MapsToShow <= 10 && onRtv.PanoramaMenu?.AddonName === repoVote.Layout && onRtv.PanoramaMenu.EnableClickVoting === true
        && onRtv.General?.HideHudAfterVote === false && onRtv.PanoramaMenu.MapVoteMenuPosition === repoVote.Position && onRtv.Nominate.MenuType === 'WasdMenu'
        && /Pályaszavazás: kattintható menü \(Workshop: 3851234567\)/.test(on.out), JSON.stringify(onRtv));
      check('szavazómenü be: az újraindítás konzoljából a MultiAddonManager sorai (betöltődött, letöltötte a csomagot)',
        /--- MultiAddonManager \(a konzolból\)/.test(on.out) && /\| \[MultiAddonManager\] Addon 3851234567 downloaded successfully/.test(on.out)
        && !/::warning::A MultiAddonManager betöltése nem látszik/.test(on.out), on.out.slice(-1500));
      // 2026-12-10 élesben: a Steam-bejelentkezés előtt egyszer nem indul el a letöltés, utána magától újrapróbálja.
      panel.bootConsole = [
        '[MultiAddonManager] Plugin loaded successfully!',
        `[MultiAddonManager] MountAddon: Addon ${WORKSHOP_ID} is not installed, queuing a download`,
        `[MultiAddonManager] DownloadAddon: Addon download for ${WORKSHOP_ID} failed to start, addon ID is invalid or server is not logged on Steam`,
        '[MultiAddonManager] Logged on to Steam',
        '[MultiAddonManager] Retrying 1 pending addon download(s)',
        `[MultiAddonManager] Addon ${WORKSHOP_ID} downloaded successfully`,
        `[MultiAddonManager] Adding search path: /home/container/game/bin/linuxsteamrt64/steamapps/workshop/content/730/${WORKSHOP_ID}/${WORKSHOP_ID}.vpk`,
      ];
      const retried = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: onDir } });
      check('szavazómenü be: a Steam-bejelentkezés előtti sikertelen indítás után letöltötte – zöld',
        retried.code === 0 && !/::error::A MultiAddonManager hibát jelzett/.test(retried.out)
        && /\| \[MultiAddonManager\] Addon 3851234567 downloaded successfully/.test(retried.out), retried.out.slice(-1500));
      panel.bootConsole = ['[MultiAddonManager] Plugin loaded successfully!',
        `[MultiAddonManager] Adding search path: /home/container/game/bin/linuxsteamrt64/steamapps/workshop/content/730/${WORKSHOP_ID}/${WORKSHOP_ID}.vpk`];
      const mounted = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: onDir } });
      check('szavazómenü be: a csomag már fent volt (csak betölti) – zöld', mounted.code === 0 && !/::error::/.test(mounted.out), mounted.out.slice(-1200));
      panel.bootConsole = ['[MultiAddonManager] Plugin loaded successfully!',
        `[MultiAddonManager] Addon ${WORKSHOP_ID} downloaded successfully`,
        `[MultiAddonManager] Addon ${WORKSHOP_ID} download failed with reason "File not found" (9)`];
      const failed = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: onDir } });
      check('szavazómenü be: ha a csomag letöltése nem sikerül, a futás piros, és megmondja, hogyan kell visszaállítani',
        failed.code !== 0 && /::error::A MultiAddonManager hibát jelzett/.test(failed.out) && /WorkshopId-t üresre/.test(failed.out), failed.out.slice(-1200));
      panel.bootConsole = [];
      fs.rmSync(onDir, { recursive: true, force: true });
      const badVote = voteDir({ WorkshopId: 'abc' });
      const uploadsBeforeVote = panel.uploads.length;
      const badRun = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: badVote } });
      fs.rmSync(badVote, { recursive: true, force: true });
      check('szavazómenü: hibás WorkshopId („abc”): piros, érthető üzenettel, és semmi nem kerül fel',
        badRun.code !== 0 && /vote_panorama\.json: a WorkshopId üres vagy csak számjegy/.test(badRun.out) && panel.uploads.length === uploadsBeforeVote, badRun.out.slice(-600));
      check('szavazómenü be után: a MultiAddonManager fent van (a következő próba ezt veszi le)', panel.files.has(MAM_VDF), [...panel.files.keys()].filter((f) => /multiaddon/.test(f)).join(', '));
      // A kikapcsolás a repó beállításával (üres WorkshopId), de K4 módban, mint a többi próba.
      const offDir = voteDir({ WorkshopId: '' });
      const off = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: offDir } });
      const offRtv = JSON.parse(panel.files.get(RTV_JSON)?.content ?? '{}');
      check('szavazómenü ki (üres WorkshopId): a MultiAddonManager lekerül (vdf és mappa), a szavazás újra WASD-menü, minden pályával',
        off.code === 0 && !panel.files.has(MAM_VDF) && ![...panel.files.keys()].some((f) => f.startsWith('/game/csgo/addons/multiaddonmanager/'))
        && offRtv.EndOfMapVote?.MenuType === 'WasdMenu' && offRtv.EndOfMapVote.MapsToShow === maplist.split('\n').filter((l) => l && !l.startsWith('//')).length + 1
        && /Kattintható szavazómenü: kikapcsolva, a MultiAddonManager lekerül/.test(off.out)
        && !(panel.uploads.filter((u) => /^cs2hun-addons/.test(u.name)).pop()?.raw ?? '').includes('multiaddonmanager'), off.out.slice(-1200));
      const offAgain = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir, GAME_FILES_DIR: offDir } });
      fs.rmSync(offDir, { recursive: true, force: true });
      check('szavazómenü ki ismét: nincs mit levenni, nem is ír róla', offAgain.code === 0 && !/Kattintható szavazómenü/.test(offAgain.out), offAgain.out.slice(-600));
    }
    // A játéknapló nem íródik a panel konzoljába (a tulajdonos döntése, 2026-10-30): a panel „Error” füle a „TERRORIST”
    // szót is hibának számolja. A server.cfg többi sora (a napló-továbbítás is) marad, a bot ugyanúgy megkapja a naplót.
    const SERVER_CFG = '/game/csgo/cfg/server.cfg';
    const cfgAfter = panel.files.get(SERVER_CFG).content;
    check('kiegészítők: sv_logecho 0 a server.cfg végére, a többi sor (a napló-továbbítás is) változatlan',
      cfgAfter === `hostname "CS2 HUN"\nlog on\n// logaddress_add_http "http://9.9.9.9:1/cs2-log/regi-kikommentelt-kulcs-000"\nlogaddress_add_http "http://1.2.3.4:5015/cs2-log/${PLUGIN_KEY}"\nsv_logecho 0\n`
      && /server\.cfg: sv_logecho 0 – a játéknapló nem íródik a konzolba/.test(withPlugin.out), JSON.stringify(cfgAfter));
    panel.addFile(SERVER_CFG, `hostname "CS2 HUN"\n  sv_logecho 1 // régi\nlog on\nsv_logecho "1"\nsv_logechoxyz 5\n`);
    const echoOld = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir } });
    const cfgEcho = panel.files.get(SERVER_CFG);
    check('kiegészítők: a régi sv_logecho sorok helyett egy „sv_logecho 0” (a hasonló nevű más sor marad)', echoOld.code === 0
      && cfgEcho.content === 'hostname "CS2 HUN"\nlog on\nsv_logechoxyz 5\nsv_logecho 0\n', JSON.stringify(cfgEcho.content));
    const echoAgain = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir } });
    check('kiegészítők: ha már „sv_logecho 0”, a server.cfg-hez nem nyúl', echoAgain.code === 0 && panel.files.get(SERVER_CFG) === cfgEcho
      && !/server\.cfg: sv_logecho/.test(echoAgain.out), echoAgain.out.slice(-600));
    panel.addFile(SERVER_CFG, '');
    const echoEmpty = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir } });
    check('kiegészítők: üres/olvashatatlan server.cfg-nél figyelmeztet, és nem ír', echoEmpty.code === 0 && panel.files.get(SERVER_CFG).content === ''
      && /A server\.cfg nem olvasható: a sv_logecho nem változott/.test(echoEmpty.out), echoEmpty.out.slice(-600));
    panel.addFile('/game/csgo/cfg/server.cfg', 'hostname "CS2 HUN"\n');
    const noLog = await runScript(panel, { action: 'install-addons', env: { PLUGIN_BUILD_DIR: buildDir } });
    check('saját plugin: napló-továbbítás nélkül figyelmeztet, és ELO nélkül megy', noLog.code === 0 && /nincs napló-továbbítás/.test(noLog.out)
      && JSON.parse(panel.files.get(`${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json`).content).ApiBase === '', noLog.out.slice(-800));
    fs.rmSync(buildDir, { recursive: true, force: true });

    // Hibás repó-fordítás (ismeretlen kapcsos zárójeles szó, mint a gyári „{zöldre}”): piros, mielőtt bármi felkerülne.
    const badDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-lang-'));
    fs.cpSync(K4_MODE_DIR, badDir, { recursive: true });
    fs.writeFileSync(path.join(badDir, 'lang', 'RockTheVote', 'hu.json'),
      JSON.stringify({ ...JSON.parse(REPO_FILE('lang', 'RockTheVote', 'hu.json')), 'general.changing-map': 'A térkép módosítása {zöldre}{0}' }, null, 2));
    const uploadsBefore = panel.uploads.length;
    const badLang = await runScript(panel, { action: 'install-addons', env: { GAME_FILES_DIR: badDir } });
    fs.rmSync(badDir, { recursive: true, force: true });
    check('kiegészítők: hibás fordításnál ({zöldre}) piros a kulccsal, és semmi nem kerül fel', badLang.code !== 0
      && /general\.changing-map: \{zöldre\}/.test(badLang.out) && panel.uploads.length === uploadsBefore
      && panel.files.get(`${RTV_LANG}/hu.json`).content === REPO_FILE('lang', 'RockTheVote', 'hu.json'), badLang.out.slice(-600));

    // Belépéskor egyetlen sor (a tulajdonos kérése, 2026-11-07 este): az Advertisement üdvözlése ki van kapcsolva; ha
    // valaki visszatenné, piros, mielőtt bármi felkerülne.
    check('üdvözlés: a repóban ki van kapcsolva (belépéskor csak a belépési üzenet)', JSON.parse(REPO_FILE('configs', 'Advertisement.json')).WelcomeMessage === null);
    {
      const welcomeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-welcome-'));
      fs.cpSync(K4_MODE_DIR, welcomeDir, { recursive: true });
      const adverts = JSON.parse(REPO_FILE('configs', 'Advertisement.json'));
      adverts.WelcomeMessage = { MessageType: 0, Message: ' {LIME}CS2 HUN {GREY}· Szia, {GOLD}{PLAYERNAME}{GREY}!', DisplayDelay: 5 };
      fs.writeFileSync(path.join(welcomeDir, 'configs', 'Advertisement.json'), JSON.stringify(adverts, null, 2));
      const uploadsBeforeWelcome = panel.uploads.length;
      const badWelcome = await runScript(panel, { action: 'install-addons', env: { GAME_FILES_DIR: welcomeDir } });
      fs.rmSync(welcomeDir, { recursive: true, force: true });
      check('üdvözlés (visszatéve): piros, érthető üzenettel, és semmi nem kerül fel', badWelcome.code !== 0
        && /az üdvözlés \(WelcomeMessage\) legyen kikapcsolva/.test(badWelcome.out) && panel.uploads.length === uploadsBeforeWelcome, badWelcome.out.slice(-600));
    }
    // A !guns/!rounds menü hibás gombneve (vagy két funkció ugyanazon a gombon): piros, mielőtt bármi felkerülne.
    for (const [name, change, pattern] of [
      ['ismeretlen gomb', { Select: 'E' }, /ismeretlen vagy hiányzó gomb:\n {2}- Select: E/],
      ['ugyanaz a gomb', { Exit: 'Use' }, /mind más legyen/],
    ]) {
      const menuDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-kitsune-'));
      fs.cpSync(K4_MODE_DIR, menuDir, { recursive: true });
      const menu = { ...JSON.parse(REPO_FILE('configs', 'KitsuneMenu', 'menu_config.jsonc')), ...change };
      fs.writeFileSync(path.join(menuDir, 'configs', 'KitsuneMenu', 'menu_config.jsonc'), JSON.stringify(menu, null, 2));
      const uploadsBeforeMenu = panel.uploads.length;
      const badMenu = await runScript(panel, { action: 'install-addons', env: { GAME_FILES_DIR: menuDir } });
      fs.rmSync(menuDir, { recursive: true, force: true });
      check(`aréna-menü (${name}): piros, érthető üzenettel, és semmi nem kerül fel`, badMenu.code !== 0 && pattern.test(badMenu.out)
        && panel.uploads.length === uploadsBeforeMenu, badMenu.out.slice(-600));
    }

    // A SimpleAdmin frissítés-ellenőrzésének időtúllépése (2026-11-08 élesben): nem piros, csak megjegyzés.
    panel.saVersionTimeout = true;
    const versionTimeout = await runScript(panel, { action: 'install-addons' });
    panel.saVersionTimeout = false;
    check('kiegészítők: a SimpleAdmin frissítés-ellenőrzésének időtúllépése nem piros (ártalmatlan, megjegyzéssel)', versionTimeout.code === 0
      && !/Egy kiegészítő plugin hibát jelzett/.test(versionTimeout.out) && /nem érte el a frissítés-ellenőrzés címét/.test(versionTimeout.out),
      versionTimeout.out.slice(-600));

    // Rossz adatbázis-jelszó: a futás piros, a hibasorral.
    panel.databases[0].password = 'mas-jelszo';
    const broken = await runScript(panel, { action: 'install-addons' });
    check('kiegészítők: adatbázis-hibánál piros, a hibasorral és az utána következő okkal', broken.code !== 0 && /Egy kiegészítő plugin hibát jelzett/.test(broken.out) && /CS2-SimpleAdmin/.test(broken.out)
      && /MySqlException: Access denied for user/.test(broken.out), broken.out.slice(-600));
    // A tulajdonos (2026-12-06): „előbb egyszer kidob a szerverről és később számol vissza”. Játékosokkal a visszaszámlálás
    // a legelső zavaró lépés (leállítás, feltöltés) előtt jön, és csak egy leállítás-indítás van.
    panel.power.length = 0;
    panel.commands.length = 0;
    panel.calls.length = 0;
    const countedInstall = await runScript(panel, { action: 'install-addons', env: { RESTART_COUNTDOWN_SECONDS: '2' } });
    const firstChat = panel.calls.findIndex((c) => c.startsWith('POST ') && c.endsWith('/command'));
    const firstUpload = panel.calls.indexOf('POST /upload/file');
    const firstStop = panel.calls.findIndex((c) => c.startsWith('POST ') && c.endsWith('/power'));
    const installSays = panel.commands.map(chatText).filter((c) => /^(A szerver 2 másodperc múlva újraindul|Újraindítás: 1$)/.test(c ?? ''));
    check('kiegészítők: játékosokkal előbb visszaszámlálás, utána leállítás és feltöltés, a végén egy indítás',
      installSays.length === 2 && firstChat >= 0 && firstUpload > firstStop && firstStop > firstChat
      && JSON.stringify(panel.power) === JSON.stringify(['stop', 'start']), `${JSON.stringify(panel.calls.slice(0, 60))}\n${countedInstall.out.slice(-800)}`);
    panel.server.close();
  });

  // Foglalt hely a VIP-eknek és az adminoknak (set-slots; a tulajdonos döntése, 2026-11-15: 2 foglalt hely; a létszám a 2026-12-03-i terheléses próba óta 30 + 2, előtte 20 + 2).
  block(async () => {
    const panel = await createPanel();
    const SERVER_CFG = '/game/csgo/cfg/server.cfg';
    const LOG_KEY = 'NaploKulcsLetszam0123456789XYZ';
    // A CounterStrikeSharp és a CS2HUN fent van (az újraindítás utáni ellenőrzés a betöltésüket nézi).
    panel.addFile('/game/csgo/gameinfo.gi', '\t\t\tGame\tcsgo/addons/metamod\n\t\t\tGame\tcsgo\n');
    panel.addFile(`${CSS_DIR}/plugins/CS2HUN/CS2HUN.dll`, 'dll');
    panel.addFile(SERVER_CFG, `hostname "CS2 HUN"\nlog on\nlogaddress_add_http "http://1.2.3.4:5015/cs2-log/${LOG_KEY}"\n`);
    const cfgBefore = panel.files.get(SERVER_CFG).content;
    const locked = await runScript(panel, { action: 'set-slots' });
    check('létszám: ha a MAX_PLAYERS a panelen nem írható át, piros, érthető üzenettel, és semmi nem változik',
      locked.code !== 0 && /A MAX_PLAYERS a panelen nem írható át \(most: 16\)/.test(locked.out) && panel.variables.MAX_PLAYERS === undefined
      && panel.files.get(SERVER_CFG).content === cfgBefore && !panel.power.includes('restart'), locked.out.slice(-600));
    panel.maxPlayersEditable = true;
    const dry = await runScript(panel, { action: 'set-slots', dryRun: true });
    check('létszám: próbafutásnál kiírja a tervet, de nem változtat', dry.code === 0 && /30 nyilvános \+ 2 foglalt hely .*= MAX_PLAYERS 32, sv_visiblemaxplayers 30/.test(dry.out)
      && /MAX_PLAYERS: 16 → 32/.test(dry.out) && panel.variables.MAX_PLAYERS === undefined && panel.files.get(SERVER_CFG).content === cfgBefore
      && !panel.power.includes('restart'), dry.out.slice(-600));
    panel.a2sMax = 30;
    const ok = await runScript(panel, { action: 'set-slots' });
    const cfg = panel.files.get(SERVER_CFG).content;
    check('létszám: MAX_PLAYERS 32 a panelen, sv_visiblemaxplayers 30 a server.cfg végén (a többi sor, a napló-kulcs is marad), újraindítva',
      ok.code === 0 && panel.variables.MAX_PLAYERS === '32' && cfg === `${cfgBefore}sv_visiblemaxplayers 30\n` && panel.power.includes('restart')
      && /MAX_PLAYERS: 16 → 32/.test(ok.out) && /A szerverlistában 30 hely látszik; a foglalt helyek: 2\./.test(ok.out) && !ok.out.includes(LOG_KEY), ok.out.slice(-900));
    panel.power = [];
    const again = await runScript(panel, { action: 'set-slots' });
    check('létszám: ha minden a helyén, nem nyúl semmihez és nem indít újra', again.code === 0 && /Minden a helyén, újraindítás nem kell/.test(again.out)
      && /MAX_PLAYERS: 32 \(nem változik\)/.test(again.out) && panel.power.length === 0 && panel.files.get(SERVER_CFG).content === cfg, again.out.slice(-600));
    const badDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-slots-'));
    fs.cpSync(K4_MODE_DIR, badDir, { recursive: true });
    fs.writeFileSync(path.join(badDir, 'configs', 'slots.json'), JSON.stringify({ PublicSlots: 60, ReservedSlots: 8 }));
    const tooMany = await runScript(panel, { action: 'set-slots', env: { GAME_FILES_DIR: badDir } });
    fs.writeFileSync(path.join(badDir, 'configs', 'slots.json'), JSON.stringify({ PublicSlots: 20, ReservedSlots: 0 }));
    const none = await runScript(panel, { action: 'set-slots', dryRun: true, env: { GAME_FILES_DIR: badDir } });
    fs.rmSync(badDir, { recursive: true, force: true });
    check('létszám: 64 fölött piros; foglalt hely nélkül MAX_PLAYERS 20 és sv_visiblemaxplayers -1 lenne',
      tooMany.code !== 0 && /együtt legfeljebb 64/.test(tooMany.out) && panel.variables.MAX_PLAYERS === '32'
      && none.code === 0 && /MAX_PLAYERS 20, sv_visiblemaxplayers -1/.test(none.out) && /server\.cfg: sv_visiblemaxplayers -1/.test(none.out), none.out.slice(-600));
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel();
    const bad = await runScript(panel, { action: 'set-collection', value: '123; rm -rf /' });
    check('gyűjtemény: hibás azonosító elutasítva', bad.code !== 0 && /csak számjegy/.test(bad.out) && !Object.keys(panel.variables).length, bad.out);
    const ok = await runScript(panel, { action: 'set-collection', value: '3456789012' });
    check('gyűjtemény: beállítva és újraindítva', ok.code === 0 && panel.variables.HOST_WORKSHOP_COLLECTION === '3456789012' && panel.power.includes('restart'), ok.out);
    // Az újraindítás jele után a régi futás még válaszol (de_dust2): a szkriptnek az újraindulást kell megvárnia.
    check('gyűjtemény: megvárja az újraindulást, és a gyűjtemény pályáját látja', /A gyűjtemény pályája betöltődött: am_blackline/.test(ok.out) && !/pálya: de_dust2/.test(ok.out), ok.out.slice(-800));
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel({ collectionMap: 'de_dust2' });
    const { code, out } = await runScript(panel, { action: 'set-collection', value: '3456789012' });
    check('gyűjtemény: ha gyári pályán indul, figyelmeztet', code === 0 && /gyári pályán fut \(de_dust2\)/.test(out), out.slice(-800));
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel({ noA2s: true });
    const { code, out } = await runScript(panel, { action: 'set-collection', value: '3456789012' });
    check('gyűjtemény: ha a szerver nem válaszol, a futás piros', code !== 0 && /sem válaszolt a lekérdezésre/.test(out), out.slice(-800));
    const status = await runScript(panel, { action: 'status' });
    check('status: ha a szerver nem válaszol, csak figyelmeztet', status.code === 0 && /nem válaszolt a lekérdezésre/.test(status.out), status.out.slice(-800));
    panel.server.close();
  });

  block(async () => {
    // watch: a konzol élő figyelése csatlakozás közben. Összeomlásnál az utolsó sorok, titkok és IP-címek nélkül.
    const panel = await createPanel();
    panel.watchLines = [
      'Client "Rupa" connected (82.79.161.53:27005).',
      `Kamu sor a GSLT-vel: ${GSLT}`,
      '"Rupa<2><[U:1:312302684]><>" joined team "TERRORIST"',
      'Segmentation fault (core dumped)',
    ];
    panel.crashOnWatch = true;
    // A CounterStrikeSharp naplójában a SimpleAdmin kiírja a belépő IP-címét: a watch kimenetében ez sem látszhat.
    panel.addFile('/game/csgo/addons/counterstrikesharp/logs/log-all20261102.txt',
      '2026-11-02 15:55:34.984 +00:00 [INFO] plugin:CS2-SimpleAdmin (RELEASE) [BAN CHECK] Player Rupa (76561198272568412) IP: 82.79.161.53 - BanType: 1\n');
    const { code, out } = await runScript(panel, { action: 'watch', value: '5', env: { WATCH_SECONDS: '30' } });
    const tail = out.slice(out.indexOf('=== A figyelt konzol utolsó sorai'));
    check('watch: összeomlásnál jelzi, és az utolsó sorok látszanak (az összeomlás sora, a panel üzenete)', code === 0
      && /A szerver figyelés közben leállt \(állapot: offline\)/.test(out) && /Segmentation fault \(core dumped\)/.test(tail)
      && /\[Pterodactyl Daemon\]: Server marked as offline/.test(tail) && /joined team "TERRORIST"/.test(tail), out.slice(-1500));
    check('watch: a játékos IP-címe és a GSLT nem látszik (a konzolban és a napló végén sem)', !out.includes('82.79.161.53') && /connected \(•\.•\.•\.•:27005\)/.test(tail)
      && /\[BAN CHECK\] Player Rupa \(76561198272568412\) IP: •\.•\.•\.• - BanType/.test(tail)
      && !out.replace(`::add-mask::${GSLT}`, '').includes(GSLT), tail.slice(0, 1500));
    // A status (és a telepítések) is a napló végét írja ki: ott sem látszhat a játékos IP-címe (2026-11-07-ig látszott).
    const statusTail = await runScript(panel, { action: 'status' });
    check('status: a napló végén a játékos IP-címe nem látszik', statusTail.code === 0 && !statusTail.out.includes('82.79.161.53')
      && /\[BAN CHECK\] Player Rupa \(76561198272568412\) IP: •\.•\.•\.• - BanType/.test(statusTail.out), statusTail.out.slice(-1500));
    check('watch: a hibasorok a panel szabályával („TERRORIST” is)', /=== A figyelt konzol: a panel „Error” fülére került sorok ===\nA panel „Error” fülére került sorok: 1 \(1 féle\)/.test(out), out.slice(-1500));
    check('watch: futó szervert nem indít újra, nem ír', panel.power.length === 0 && !panel.calls.some((c) => c.startsWith('POST') || c.startsWith('PUT')), JSON.stringify(panel.calls));
    panel.server.close();
  });

  block(async () => {
    const panel = await createPanel();
    panel.watchLines = ['Normál sor: a játékos csatlakozott'];
    const { code, out } = await runScript(panel, { action: 'watch', value: 'abc', env: { WATCH_SECONDS: '4' } });
    check('watch: ha a szerver végig fut, azt írja, és a sorok látszanak', code === 0 && /A szerver a figyelés végéig futott/.test(out)
      && /Normál sor: a játékos csatlakozott/.test(out) && !/figyelés közben leállt/.test(out), out.slice(-1200));
    panel.state = 'offline';
    panel.watchLines = [];
    panel.bootConsole = ['Indulási sor a figyeléskor'];
    const started = await runScript(panel, { action: 'watch', env: { WATCH_SECONDS: '4' } });
    check('watch: leállított szervert elindít, és az indulás is rögzül', started.code === 0 && JSON.stringify(panel.power) === JSON.stringify(['start'])
      && /elindítom/.test(started.out) && /Indulási sor a figyeléskor/.test(started.out), started.out.slice(-1200));
    panel.power.length = 0;
    const dry = await runScript(panel, { action: 'watch', dryRun: true });
    check('watch, próbafutás: semmit nem csinál', dry.code === 0 && /DRY_RUN: a konzol figyelése kimarad/.test(dry.out) && panel.power.length === 0, dry.out);
    panel.server.close();
  });

  block(async () => {
    // update: a CS2-frissítés figyelése (az ütemezett ellenőrzés is ezzel kezd). Egy CS2-frissítés után a Steam a régi
    // szervert nem listázza („bad_version”); a Cybrancee indításkor frissít, ami a gameinfo.gi Metamod-sorát kiveheti.
    const panel = await createPanel();
    await runScript(panel, { action: 'install-plugins' });
    const ENV = { GITHUB_REPOSITORY: 'Rupagroger1/CS2-HUN-DC-BOT', GITHUB_RUN_ID: '777', STEAM_RECHECK_SECONDS: '0', UPDATE_VERIFY_TIMEOUT_SECONDS: '8' };
    panel.power.length = 0;
    const fresh = await runScript(panel, { action: 'console', env: { ...ENV, UPDATE_CHECK: 'true' } });
    check('update (ütemezve): friss szervernél nem indít újra, utána a konzol ellenőrzése fut', fresh.code === 0
      && /CS2-változat: friss \(a Steam listázza a szervert\)/.test(fresh.out) && panel.power.length === 0
      && /=== Konzol \(a panel „Console” oldala\) ===/.test(fresh.out), fresh.out.slice(-1200));
    const manual = await runScript(panel, { action: 'console', env: ENV });
    check('console (kézzel): a frissítést nem nézi', manual.code === 0 && !/CS2-változat/.test(manual.out), manual.out.slice(-600));

    panel.steamReject = 'bad_version';
    const busy = await runScript(panel, { action: 'update', env: ENV });
    check('update: elavult, de játékos van fent (3, ebből 2 bot): nem indít újra, jelzi', busy.code === 0
      && /CS2-változata elavult \(a Steam szerint 1\.41\.9\.6 kell\)/.test(busy.out) && /1 játékos van fent: most nem indítom újra/.test(busy.out)
      && panel.power.length === 0, busy.out.slice(-800));
    panel.a2sPlayers = 2;
    panel.ghRuns = [{ id: 776, status: 'queued' }, { id: 777, status: 'in_progress' }];
    const other = await runScript(panel, { action: 'update', env: ENV });
    check('update: ha egy másik futás vár vagy dolgozik a szerveren, nem indít újra (a saját futása nem számít)', other.code === 0
      && /másik futás épp a szerveren dolgozik/.test(other.out) && panel.power.length === 0, other.out.slice(-800));
    // 2026-12-08: egy feladat nélkül napok óta „queued” futás ne tiltson le mindent (3 óránál régebbi sorban állót nem számol).
    panel.ghRuns = [{ id: 775, status: 'queued', created_at: '2026-01-01T00:00:00Z' }, { id: 777, status: 'in_progress' }];
    const stale = await runScript(panel, { action: 'update', env: ENV, dryRun: true });
    check('update: a 3 óránál régebben sorban álló futás nem számít', stale.code === 0 && !/másik futás épp/.test(stale.out)
      && /DRY_RUN: a frissítő újraindítás kimarad/.test(stale.out) && panel.power.length === 0, stale.out.slice(-600));
    panel.ghRuns = [{ id: 777, status: 'in_progress' }, { id: 700, status: 'completed' }];
    const dry = await runScript(panel, { action: 'update', env: ENV, dryRun: true });
    check('update, próbafutás: nem indít újra', dry.code === 0 && /DRY_RUN: a frissítő újraindítás kimarad/.test(dry.out) && panel.power.length === 0, dry.out.slice(-600));

    panel.updateWipesGameinfo = true;
    const updated = await runScript(panel, { action: 'update', env: ENV });
    check('update: elavult, üres szerver: újraindít, a kivett Metamod-sort visszaírja, még egyszer indít, ellenőriz', updated.code === 0
      && JSON.stringify(panel.power) === JSON.stringify(['restart', 'restart']) && /kivette a gameinfo\.gi Metamod-sorát/.test(updated.out)
      && /A CounterStrikeSharp betöltődött/.test(updated.out) && /A szerver frissült \(1\.41\.9\.6\), a pluginok betöltődtek, és a Steam újra listázza/.test(updated.out)
      && panel.files.get('/game/csgo/gameinfo.gi').content.includes('csgo/addons/metamod'), updated.out.slice(-1500));

    panel.power.length = 0;
    panel.steamReject = 'bad_version';
    panel.updateFixes = false;
    panel.updateWipesGameinfo = false;
    const stuck = await runScript(panel, { action: 'update', env: { ...ENV, STEAM_RECHECK_TRIES: '2' } });
    check('update: ha újraindítás után is elavult, a futás piros, az okkal (egy újraindítás, a sor megvolt)', stuck.code !== 0
      && /újraindult, de a Steam még mindig nem listázza \(bad_version\)/.test(stuck.out) && JSON.stringify(panel.power) === JSON.stringify(['restart']), stuck.out.slice(-1000));

    panel.power.length = 0;
    panel.steamReject = 'banned';
    const banned = await runScript(panel, { action: 'update', env: ENV });
    check('update: más elutasításnál (nem a változat) nem indít újra, figyelmeztet', banned.code === 0
      && /elutasítja a szervert \(banned\): ez nem a CS2-változat/.test(banned.out) && panel.power.length === 0, banned.out.slice(-600));
    panel.steamDown = true;
    const down = await runScript(panel, { action: 'console', env: { ...ENV, UPDATE_CHECK: 'true' } });
    check('update (ütemezve): ha a Steam nem válaszol, kimarad, a konzol ellenőrzése lefut', down.code === 0
      && /A Steam listája most nem kérdezhető le/.test(down.out) && panel.power.length === 0 && /=== Konzol/.test(down.out), down.out.slice(-800));
    panel.server.close();
  });

  block(async () => {
    // Kényszerített frissítés (kézzel, value: force; 2026-12-01, az 1v1 nyitásakor): játékosokkal is újraindít, előtte
    // figyelmeztetés a chatben; az ütemezett ellenőrzés (UPDATE_CHECK) sosem kényszerít, a próbafutás semmit nem csinál.
    const panel = await createPanel();
    await runScript(panel, { action: 'install-plugins' });
    const ENV = { GITHUB_REPOSITORY: 'Rupagroger1/CS2-HUN-DC-BOT', GITHUB_RUN_ID: '777', STEAM_RECHECK_SECONDS: '0', UPDATE_VERIFY_TIMEOUT_SECONDS: '8', FORCE_WARN_SECONDS: '0' };
    panel.steamReject = 'bad_version';
    panel.power.length = 0;
    panel.commands.length = 0;
    const scheduled = await runScript(panel, { action: 'console', value: 'force', env: { ...ENV, UPDATE_CHECK: 'true' } });
    check('update force: az ütemezett ellenőrzés játékosokkal sosem kényszerít', scheduled.code === 0 && panel.power.length === 0
      && /1 játékos van fent: most nem indítom újra/.test(scheduled.out) && panel.commands.length === 0, scheduled.out.slice(-800));
    const dryForce = await runScript(panel, { action: 'update', value: 'force', env: ENV, dryRun: true });
    check('update force, próbafutás: nincs figyelmeztetés és újraindítás', dryForce.code === 0 && panel.power.length === 0
      && panel.commands.length === 0 && /Kényszerített frissítés: 1 játékos van fent/.test(dryForce.out), dryForce.out.slice(-800));
    const forced = await runScript(panel, { action: 'update', value: 'force', env: ENV });
    check('update force: 1 játékos fent, mégis újraindít, előtte figyelmeztetés a chatben, utána ellenőriz', forced.code === 0
      && panel.power.includes('restart') && panel.commands.map(chatText).some((c) => /^CS2-frissítés: a szerver 0 másodperc múlva újraindul/.test(c ?? ''))
      && /Kényszerített frissítés: 1 játékos van fent/.test(forced.out) && /A szerver frissült/.test(forced.out), forced.out.slice(-1200));
    // Visszaszámlálás a chatben (2026-12-06, a tulajdonos: „mindig mikor újraindul a szerver, a chaten számolj vissza
    // 10-től”): játékosokkal az újraindítás előtt másodpercenként egy sor, utána jön a restart; üres szervernél nincs.
    panel.steamReject = 'bad_version';
    panel.power.length = 0;
    panel.commands.length = 0;
    const started = Date.now();
    const counted = await runScript(panel, { action: 'update', value: 'force', env: { ...ENV, RESTART_COUNTDOWN_SECONDS: '3' } });
    // A szöveg base64-ben megy a CS2HUN css_uzenet parancsának (a panel konzolja elhagyná az ékezeteket).
    const says = panel.commands.map(chatText).filter((c) => /^(A szerver 3 másodperc múlva újraindul|Újraindítás: [12]$)/.test(c ?? ''));
    check('visszaszámlálás: játékosokkal 3, 2, 1 a chatben az újraindítás előtt, ékezethelyesen (kb. másodpercenként)', counted.code === 0
      && says.length === 3 && /3 másodperc múlva/.test(says[0]) && says[1] === 'Újraindítás: 2' && says[2] === 'Újraindítás: 1'
      && panel.commands.every((c) => /^[\x20-\x7e]*$/.test(c))
      && panel.power.includes('restart') && Date.now() - started >= 3000, `${says.join(' | ')}\n${counted.out.slice(-600)}`);
    panel.a2sPlayers = 0;
    panel.a2sBots = 0;
    panel.steamReject = 'bad_version';
    panel.power.length = 0;
    panel.commands.length = 0;
    const empty = await runScript(panel, { action: 'update', value: 'force', env: { ...ENV, RESTART_COUNTDOWN_SECONDS: '3' } });
    check('visszaszámlálás: üres szervernél nincs', empty.code === 0 && panel.power.includes('restart')
      && !panel.commands.some((c) => /^css_uzenet /.test(c)), empty.out.slice(-600));
    panel.server.close();
  });

  block(async () => {
    // Automatikus javítás (a tulajdonos döntése, 2026-11-12): az 1.41.9.7-es CS2 után a CounterStrikeSharp 1.0.378 a pálya
    // betöltésekor összeomlasztotta a szervert, és fél napig állt. Ha a frissítés után a szerver nem jön fel, a legfrissebb
    // Metamod és CounterStrikeSharp kerül fel; ha még nincs javított kiadás, jelölő marad, és a következő ellenőrzés újrapróbálja.
    const panel = await createPanel();
    const VERSION = `${CSS_DIR}/cs2hun-installed.txt`;
    const MARKER = `${CSS_DIR}/cs2hun-repair-pending.txt`;
    const MM = 'mmsource-2.0.0-git1483-linux.tar.gz';
    const ENV = {
      GITHUB_REPOSITORY: 'Rupagroger1/CS2-HUN-DC-BOT', GITHUB_RUN_ID: '777', STEAM_RECHECK_SECONDS: '0',
      UPDATE_VERIFY_TIMEOUT_SECONDS: '8', OFFLINE_GIVEUP_SECONDS: '2', REPAIR_PROBE_SECONDS: '2',
    };
    const SCHEDULED = { ...ENV, UPDATE_CHECK: 'true' };
    const powerIs = (...signals) => JSON.stringify(panel.power) === JSON.stringify(signals);
    const reset = () => { panel.power.length = 0; };

    const install = await runScript(panel, { action: 'install-plugins' });
    check('install-plugins: a telepített csomagok neve feljegyezve a szerveren', install.code === 0
      && panel.files.get(VERSION)?.content.trim() === `${MM} counterstrikesharp-with-runtime-linux-1.0.378.zip`, install.out.slice(-800));

    // 1. A CS2-frissítés után a régi CounterStrikeSharp összeomlasztja a szervert; az 1.0.380 már kint van, és javítja.
    panel.a2sPlayers = 2;
    panel.steamReject = 'bad_version';
    panel.updateBreaksPlugins = true;
    panel.latestCss = '1.0.380';
    panel.fixedCss = '1.0.380';
    reset();
    const repaired = await runScript(panel, { action: 'console', env: SCHEDULED });
    check('javítás: a frissítés után összeomlik → a legfrissebb CounterStrikeSharp felkerül, elindul, a Steam újra listázza', repaired.code === 0
      && /a szerver nem jött fel: automatikus javítás/.test(repaired.out) && /most fent: [^;]*1\.0\.378\.zip; legfrissebb: [^)]*1\.0\.380\.zip/.test(repaired.out)
      && powerIs('restart', 'start') && panel.uploads.some((u) => u.name === 'counterstrikesharp-with-runtime-linux-1.0.380.zip')
      && panel.files.get(VERSION)?.content.trim() === `${MM} counterstrikesharp-with-runtime-linux-1.0.380.zip`
      && !panel.files.has(MARKER) && /A szerver frissült \(1\.41\.9\.6\)/.test(repaired.out) && /=== Konzol/.test(repaired.out), repaired.out.slice(-2500));

    // 2. A következő frissítés megint elrontja, és még nincs újabb CounterStrikeSharp: piros, jelölő a szerveren.
    panel.steamReject = 'bad_version';
    panel.fixedCss = '1.0.381';
    reset();
    const pending = await runScript(panel, { action: 'update', env: ENV });
    check('javítás: ha még nincs újabb kiadás, a futás piros, az okkal, és jelölő marad (nem indít újra még egyszer)', pending.code !== 0
      && /legfrissebb Metamod és CounterStrikeSharp már fent van \([^)]*1\.0\.380\.zip\), még nincs javított kiadás/.test(pending.out)
      && /Minden ütemezett ellenőrzés újrapróbálja/.test(pending.out) && powerIs('restart') && panel.state === 'offline'
      && /még nincs javított kiadás/.test(panel.files.get(MARKER)?.content ?? ''), pending.out.slice(-2000));

    // 3. Ütemezett ellenőrzés, még mindig nincs újabb: elindítja (a CS2 is frissülhetett), nem jön fel → csak figyelmeztet.
    reset();
    const still = await runScript(panel, { action: 'console', env: SCHEDULED });
    check('újrapróbálás: nincs újabb kiadás → elindítja, nem jön fel → figyelmeztet (nem piros), a jelölő marad, a konzol is lefut', still.code === 0
      && /Egy korábbi CS2-frissítés után a szerver nem jött fel/.test(still.out) && /Újrapróbálás: elindítom a szervert/.test(still.out)
      && /A szerver még mindig nem jön fel/.test(still.out) && powerIs('start') && panel.files.has(MARKER)
      && panel.files.get(VERSION)?.content.includes('1.0.380') && /=== Konzol/.test(still.out), still.out.slice(-2000));

    // 4. Ha egy másik futás dolgozik a szerveren, vagy próbafutás: nem nyúl hozzá.
    panel.ghRuns = [{ id: 776, status: 'in_progress' }];
    reset();
    const busy = await runScript(panel, { action: 'update', env: ENV });
    check('újrapróbálás: ha egy másik futás dolgozik a szerveren, kimarad', busy.code === 0 && /az újrapróbálás most kimarad/.test(busy.out)
      && panel.power.length === 0 && panel.files.has(MARKER), busy.out.slice(-1000));
    panel.ghRuns = [];
    panel.latestCss = '1.0.381';
    const dry = await runScript(panel, { action: 'update', env: ENV, dryRun: true });
    check('újrapróbálás, próbafutás: nem tölt fel, nem indít', dry.code === 0 && /DRY_RUN: a javítás kimarad/.test(dry.out)
      && panel.power.length === 0 && !panel.uploads.some((u) => u.name.includes('1.0.381')) && panel.files.has(MARKER), dry.out.slice(-1000));

    // 5. Megjelent az 1.0.381: a következő ellenőrzés felteszi, elindítja, a jelölőt törli.
    const fixed = await runScript(panel, { action: 'console', env: SCHEDULED });
    check('újrapróbálás: új kiadásnál felteszi, elindítja (leállított szervert nem állít le), a jelölőt törli', fixed.code === 0
      && /legfrissebb: [^)]*1\.0\.381\.zip/.test(fixed.out) && /A javítás sikerült: a szerver újra fut/.test(fixed.out) && powerIs('start')
      && !panel.files.has(MARKER) && panel.files.get(VERSION)?.content.includes('1.0.381') && panel.state === 'running', fixed.out.slice(-2000));

    // 6. Jelölő, de a szerver már fut és válaszol (pl. kézzel javították): a jelölőt törli, a szokásos ellenőrzés jön.
    panel.addFile(MARKER, '2026-11-12 02:40 UTC: régi jelölő\n');
    reset();
    const manual = await runScript(panel, { action: 'console', env: SCHEDULED });
    check('újrapróbálás: ha a szerver azóta fut és válaszol, a jelölőt törli, nem indít újra, a frissítést a szokásos módon nézi', manual.code === 0
      && /A szerver azóta fut és válaszol/.test(manual.out) && !panel.files.has(MARKER) && panel.power.length === 0
      && /CS2-változat: friss/.test(manual.out), manual.out.slice(-1500));

    // 7. Az újabb kiadással sem jön fel: piros, a jelölő marad.
    panel.steamReject = 'bad_version';
    panel.latestCss = '1.0.382';
    panel.fixedCss = '1.0.383';
    reset();
    const worse = await runScript(panel, { action: 'update', env: ENV });
    check('javítás: ha a legfrissebb kiadással sem jön fel, a futás piros, és jelölő marad', worse.code !== 0
      && /a legfrissebb Metamoddal és CounterStrikeSharp-pal \([^)]*1\.0\.382\.zip\) sem jött fel/.test(worse.out)
      && powerIs('restart', 'start') && panel.files.has(MARKER), worse.out.slice(-2000));

    // 8. A kézi install-plugins (ha sikerül) törli a jelölőt.
    panel.latestCss = '1.0.383';
    reset();
    const reinstall = await runScript(panel, { action: 'install-plugins' });
    check('install-plugins: sikeres telepítés után a jelölő törölve', reinstall.code === 0 && !panel.files.has(MARKER)
      && /A javítás jelölője törölve/.test(reinstall.out) && panel.files.get(VERSION)?.content.includes('1.0.383'), reinstall.out.slice(-1500));

    // 9. Jelölő nélkül egy leállított szervert nem indít el (lehet, hogy szándékosan áll).
    panel.state = 'offline';
    reset();
    const stopped = await runScript(panel, { action: 'console', env: SCHEDULED });
    check('jelölő nélkül a leállított szervert nem indítja el (csak jelzi, hogy a Steam nem tud róla)', stopped.code === 0
      && /A Steam most nem tud a szerverről/.test(stopped.out) && panel.power.length === 0, stopped.out.slice(-1000));
    panel.server.close();
  });

  block(async () => {
    // try-map: Workshop-pályák kipróbálása, mielőtt a gyűjteménybe kerülnének (a tulajdonos döntése, 2026-11-13: havas
    // pályák decemberre). Csak üres szerveren; egyenként betölti, kiírja az arénák számát és a navigációs háló hibáját,
    // utána visszavált a gyűjteményre.
    const panel = await createPanel();
    await runScript(panel, { action: 'install-plugins' });
    panel.variables.HOST_WORKSHOP_COLLECTION = COLLECTION_ID;
    panel.workshopMaps = {
      3148936897: { name: 'am_winterbound', arenas: 16 },
      3231391250: { name: 'am_snowfall_wf', arenas: 12, console: [
        'CNavMesh::TestRayToMesh error.  Ray did not exit nav area',
        'Nav mesh version 35 for maps/am_snowfall_wf differ from defaults. Please re-export the map.',
      ] },
      3473261828: { name: 'am_snow', arenas: 2 },
    };
    const ENV = { GITHUB_REPOSITORY: 'Rupagroger1/CS2-HUN-DC-BOT', GITHUB_RUN_ID: '777', TRYMAP_TIMEOUT_SECONDS: '6' };

    const bad = await runScript(panel, { action: 'try-map', value: 'am_snow', env: ENV });
    check('try-map: azonosító helyett mást kapva piros, érthető üzenettel, nem küld parancsot', bad.code !== 0
      && /a kipróbálandó Workshop-pályák azonosítója kell/.test(bad.out) && panel.commands.length === 0, bad.out.slice(-500));

    panel.a2sPlayers = 3;
    panel.a2sBots = 2;
    const busy = await runScript(panel, { action: 'try-map', value: '3148936897', env: ENV });
    check('try-map: ha játékos van fent, piros, és nem vált pályát', busy.code !== 0 && /1 játékos van fent/.test(busy.out)
      && panel.commands.length === 0, busy.out.slice(-500));

    // Terheléses próba (load-test, 2026-12-03): rossz lépcső és játékos fent esetén piros; próbafutásnál csak a terv.
    const badSteps = await runScript(panel, { action: 'load-test', value: '10,99', env: ENV });
    check('load-test: 63 fölötti lépcső piros, parancs nélkül', badSteps.code !== 0 && /1 és 63 között/.test(badSteps.out) && panel.commands.length === 0, badSteps.out.slice(-400));
    const busyLoad = await runScript(panel, { action: 'load-test', value: '10,20', env: ENV });
    check('load-test: ha játékos van fent, piros, és nem indít újra', busyLoad.code !== 0 && /csak üres szerveren/.test(busyLoad.out)
      && panel.commands.length === 0 && !panel.power.includes('restart'), busyLoad.out.slice(-400));
    // Az árnyék önellenőrzése (shadow-test, 2026-12-22): rossz érték és játékos fent esetén piros, parancs nélkül.
    const badShadow = await runScript(panel, { action: 'shadow-test', value: '40', env: ENV });
    check('shadow-test: 15 perc fölött piros, parancs nélkül', badShadow.code !== 0 && /1 és 15 között/.test(badShadow.out) && panel.commands.length === 0, badShadow.out.slice(-400));
    const manyBots = await runScript(panel, { action: 'shadow-test', value: '5x40', env: ENV });
    check('shadow-test: 24 bot fölött piros, parancs nélkül', manyBots.code !== 0 && /2 és 24 között/.test(manyBots.out) && panel.commands.length === 0, manyBots.out.slice(-400));
    const busyShadow = await runScript(panel, { action: 'shadow-test', value: '1', env: ENV });
    check('shadow-test: ha játékos van fent, piros, és nem küld parancsot', busyShadow.code !== 0 && /csak üres szerveren/.test(busyShadow.out)
      && panel.commands.length === 0, busyShadow.out.slice(-400));
    panel.a2sPlayers = 0;
    panel.a2sBots = 0;
    const SHADOW_ENV = { ...ENV, SHADOWTEST_POLL_SECONDS: '1', SHADOWTEST_EXTRA_SECONDS: '-54' };
    const dryShadow = await runScript(panel, { action: 'shadow-test', env: SHADOW_ENV, dryRun: true });
    check('shadow-test, próbafutás: alapból 5 perc, kiírja a parancsot, de nem küldi el', dryShadow.code === 0
      && /Konzolparancs: css_arnyekteszt 300\s/.test(dryShadow.out) && panel.commands.length === 0, dryShadow.out.slice(-400));
    const dryMany = await runScript(panel, { action: 'shadow-test', value: '08x16', env: SHADOW_ENV, dryRun: true });
    check('shadow-test, próbafutás: több bottal is (perc x botok)', dryMany.code === 0
      && /Konzolparancs: css_arnyekteszt 480 16\s/.test(dryMany.out) && panel.commands.length === 0, dryMany.out.slice(-400));
    panel.shadowLines = ['árnyék: önellenőrzés indul két bottal, 60 mp.', 'aréna: nem ide tartozó sor',
      'árnyék: önellenőrzés, Teleport/Bot: 3 párbaj, eltérés átlag 0.4', 'árnyék: önellenőrzés vége (letelt az idő), 3 árnyék-párbaj; a leghosszabb képkocka 0.2 ms.'];
    const shadow = await runScript(panel, { action: 'shadow-test', value: '1', env: SHADOW_ENV });
    check('shadow-test: elindítja, megvárja és kiírja a mérést, újraindítás nélkül', shadow.code === 0
      && JSON.stringify(panel.commands) === '["css_arnyekteszt 60"]' && !panel.power.includes('restart')
      && /\| árnyék: önellenőrzés, Teleport\/Bot: 3 párbaj, eltérés átlag 0\.4\n/.test(shadow.out) && !/nem ide tartozó/.test(shadow.out)
      && !/nem futott végig/.test(shadow.out), shadow.out.slice(-900));
    panel.shadowLines = null;
    const noShadow = await runScript(panel, { action: 'shadow-test', value: '1', env: SHADOW_ENV });
    check('shadow-test: ha a plugin nem válaszol (régi változat), piros; a korábbi próba sorait nem mutatja', noShadow.code !== 0
      && /nincs nyoma a próbának/.test(noShadow.out) && !/Teleport\/Bot/.test(noShadow.out), noShadow.out.slice(-600));
    panel.commands.length = 0;
    const dry = await runScript(panel, { action: 'try-map', value: '3148936897', env: ENV, dryRun: true });
    const dryLoad = await runScript(panel, { action: 'load-test', value: '10,20', env: ENV, dryRun: true });
    check('load-test, próbafutás: kiírja a csomagot és a tervet, de nem változtat', dryLoad.code === 0 && /A szerver csomagja: CPU-korlát/.test(dryLoad.out)
      && /MAX_PLAYERS: .* → 64/.test(dryLoad.out) && /DRY_RUN: a próba kimarad/.test(dryLoad.out) && panel.commands.length === 0
      && !panel.power.includes('restart'), dryLoad.out.slice(-500));
    check('try-map, próbafutás: kiírja a parancsot, de nem küldi el', dry.code === 0 && /Konzolparancs: host_workshop_map 3148936897/.test(dry.out)
      && panel.commands.length === 0, dry.out.slice(-500));

    panel.power.length = 0;
    const run = await runScript(panel, { action: 'try-map', value: '3148936897,3231391250,3473261828,999999999', env: ENV });
    check('try-map: egyenként betölti a pályákat (újraindítás nélkül), utána visszavált a gyűjteményre', run.code === 0
      && JSON.stringify(panel.commands) === JSON.stringify(['host_workshop_map 3148936897', 'host_workshop_map 3231391250',
        'host_workshop_map 3473261828', 'host_workshop_map 999999999', `host_workshop_collection ${COLLECTION_ID}`])
      && /Vissza a gyűjteményre: am_blackline/.test(run.out) && panel.map === 'am_blackline' && panel.power.length === 0, run.out.slice(-2500));
    check('try-map: a jó pálya arénaszámmal, navigációs hiba nélkül',
      /Pálya: am_winterbound \(3148936897\) · am_winterbound: 16 aréna \(32 kezdőpontból\)\. · navigációs háló hibasora: 0/.test(run.out), run.out.slice(-2500));
    check('try-map: a navigációs háló hibáját jelzi, a sorával (az ártalmatlan útkeresési sort nem számolja, és a sorai közt sincs)',
      /Pálya: am_snowfall_wf \(3231391250\) · am_snowfall_wf: 12 aréna .* · navigációs háló hibasora: 1\n {4}\| Nav mesh version 35 for maps\/am_snowfall_wf differ from defaults\. Please re-export the map\.\n=== 3473261828/.test(run.out), run.out.slice(-2500));
    check('try-map: a kevés arénájú és a be nem töltődő pályát is jelzi', /Pálya: am_snow \(3473261828\) · am_snow: 2 aréna/.test(run.out)
      && /A\(z\) 999999999 pálya 6 mp alatt sem töltődött be/.test(run.out), run.out.slice(-2500));
    panel.server.close();
  });

  block(async () => {
    // Mentés (backup, 2026-12-21, az újraépítés előtt): adatbázis (mysqldump, a jelszó fájlban, nem a parancssorban),
    // az addons/cfg becsomagolva a szerveren, leírás, zárolt panel-mentés csak a mentés mappájáról. Nem indít újra, nem töröl.
    const panel = await createPanel();
    await runScript(panel, { action: 'install-plugins' });
    await runScript(panel, { action: 'install-arena' });
    panel.addFile('/game/csgo/cfg/server.cfg', 'hostname "CS2 HUN"\n');
    panel.addFile('/game/csgo/addons/counterstrikesharp/configs/plugins/CS2HUN/CS2HUN.json', '{}');
    panel.addDir('/steamcmd');
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-backup-'));
    const argvLog = path.join(bin, 'argv.txt');
    // Kamu mysqldump és mysql: a beállítófájlból olvassák a jelszót (ellenőrzik), a parancssoruk a naplóba kerül.
    const fakeDump = path.join(bin, 'mysqldump');
    fs.writeFileSync(fakeDump, `#!/usr/bin/env bash
if [[ "$1" == "--help" ]]; then echo "  --column-statistics  Add column statistics"; exit 0; fi
echo "mysqldump $*" >> "${argvLog}"
cnf="\${1#--defaults-extra-file=}"
grep -q 'password="${DB_PASSWORD}"' "$cnf" || { echo "Access denied for user" >&2; exit 2; }
[[ -n "\${DUMP_FAIL:-}" ]] && { echo "mysqldump: Got error: 2003: Can't connect to MySQL server" >&2; exit 2; }
printf -- '-- MySQL dump\\nCREATE TABLE \`wp_player_skins\` (\\n  id int\\n);\\nINSERT INTO \`wp_player_skins\` VALUES (1);\\nCREATE TABLE \`sa_bans\` (\\n  id int\\n);\\n-- Dump completed on 2026-12-21 19:00:00\\n'
`, { mode: 0o755 });
    const fakeMysql = path.join(bin, 'mysql');
    fs.writeFileSync(fakeMysql, `#!/usr/bin/env bash
echo "mysql $*" >> "${argvLog}"
printf 'sa_bans\\t3\\nwp_player_skins\\t12\\n'
`, { mode: 0o755 });
    const ENV = { MYSQLDUMP: fakeDump, MYSQL_CLIENT: fakeMysql, GITHUB_SHA: 'abc1234def', BACKUP_TIMEOUT_SECONDS: '10' };

    const before = panel.calls.length;
    const dry = await runScript(panel, { action: 'backup', env: ENV, dryRun: true });
    const writes = panel.calls.slice(before).filter((c) => !c.startsWith('GET'));
    check('mentés, próbafutás: lefut, csak olvas (a mysqldump igen, feltöltés, tömörítés, panel-mentés nem)', dry.code === 0
      && writes.length === 0 && /Próbafutás: a\(z\) \d{8}-\d{6}-mentes-adatbazis\.sql\.gz nem kerül fel/.test(dry.out), dry.out.slice(-1500));

    const calls = panel.calls.length;
    const power = panel.power.length;
    const run = await runScript(panel, { action: 'backup', value: 'régi szerver!', env: ENV });
    const stamp = /Mentés: (\d{8}-\d{6}-regi-szerver) →/.exec(run.out)?.[1];
    check('mentés: lefut, a név a VALUE-ból (ékezet és jel nélkül)', run.code === 0 && Boolean(stamp), run.out.slice(-2500));
    check('mentés: az adatbázis feltöltve a mentés mappájába',
      panel.uploads.some((u) => u.dir === '/cs2hun-mentes' && u.name === `${stamp}-adatbazis.sql.gz`) && panel.dirs.has('/cs2hun-mentes'), JSON.stringify(panel.uploads.map((u) => [u.dir, u.name])));
    const uploaded = panel.uploads.find((u) => u.name === `${stamp}-adatbazis.sql.gz`)?.raw ?? '';
    check('mentés: a feltöltött adatbázis tömörített (gzip)', uploaded.includes('\x1f\x8b'), uploaded.slice(0, 200));
    check('mentés: a táblák és soraik száma a naplóban', /2 tábla/.test(run.out) && /- sa_bans: 3 sor/.test(run.out) && /- wp_player_skins: 12 sor/.test(run.out), run.out);
    const argv = fs.readFileSync(argvLog, 'utf8');
    check('mentés: a jelszó nincs a parancssorban és a kimenetben (csak a GitHub elrejtő sorában); a MariaDB-hez a column-statistics ki', !argv.includes(DB_PASSWORD)
      && !run.out.replace(/^::add-mask::.*$/gm, '').includes(DB_PASSWORD)
      && /mysqldump --defaults-extra-file=\S+ --single-transaction .*--column-statistics=0 s7_arena/.test(argv), argv);
    check('mentés: a beállítófájl (a jelszóval) nem marad a gépen', !/mentes\.cnf/.test(fs.readdirSync(os.tmpdir()).join(',')), '');
    check('mentés: az addons, cfg és gameinfo.gi becsomagolva a game/csgo-ban, és átkerült a mentés mappájába',
      JSON.stringify(panel.compresses) === JSON.stringify([{ root: '/game/csgo', files: ['addons', 'cfg', 'gameinfo.gi'] }])
      && panel.files.has(`/cs2hun-mentes/${stamp}-addons-cfg.tar.gz`) && ![...panel.files.keys()].some((f) => /^\/game\/csgo\/archive-/.test(f))
      && panel.files.get(`/cs2hun-mentes/${stamp}-addons-cfg.tar.gz`).content.includes('/game/csgo/cfg/server.cfg'), JSON.stringify(panel.renames));
    const note = panel.files.get(`/cs2hun-mentes/${stamp}-leiras.txt`)?.content ?? '';
    check('mentés: leírás a mentés mellett (a repó változatával)', /A repó változata \(audit\): abc1234def/.test(note) && note.includes(`${stamp}-adatbazis.sql.gz`), note);
    const backup = panel.backups[0];
    check('mentés: zárolt panel-mentés, csak a mentés mappájáról', panel.backups.length === 1 && backup.isLocked === true && backup.name === `cs2hun-${stamp}`
      && backup.ignored.split('\n').includes('/game') && backup.ignored.split('\n').includes('/steamcmd') && !backup.ignored.includes('cs2hun-mentes')
      && /Panel-mentés kész: 5 MB/.test(run.out), JSON.stringify(backup) + run.out.slice(-800));
    check('mentés: nem indít újra, nem töröl', panel.power.length === power && !panel.calls.slice(calls).some((c) => c === 'POST /files/delete' || c === 'POST /power'), JSON.stringify(panel.calls.slice(calls)));
    check('mentés: leltár a pluginokról', /=== Leltár/.test(run.out) && /CounterStrikeSharp-pluginok/.test(run.out) && /- K4-Arenas\//.test(run.out), run.out.slice(-1500));

    // Ha a csomag nem enged több panel-mentést, régit nem töröl: piros, de a szerveren lévő mentés elkészül.
    panel.backupLimit = 1;
    const full = await runScript(panel, { action: 'backup', env: ENV });
    check('mentés: tele a panel-mentés keret → régit nem töröl, jelzi (piros), a mappába a mentés elkészül', full.code !== 0
      && /Nincs szabad hely panel-mentésnek \(1\/1\); régit nem törlök/.test(full.out) && panel.backups.length === 1
      && panel.uploads.filter((u) => u.dir === '/cs2hun-mentes').length === 2, full.out.slice(-1200));
    panel.backupLimit = 0;
    const none = await runScript(panel, { action: 'backup', env: ENV });
    check('mentés: ha a csomag nem enged panel-mentést, az nem hiba', none.code === 0 && /A csomag nem enged panel-mentést/.test(none.out), none.out.slice(-800));

    // Ha az adatbázis nem érhető el, a többi rész elkészül, de a futás piros (nem teljes a mentés).
    const fail = await runScript(panel, { action: 'backup', env: { ...ENV, DUMP_FAIL: '1' } });
    check('mentés: elérhetetlen adatbázis → piros, érthető üzenettel, a beállítások becsomagolva', fail.code !== 0
      && /Az adatbázis mentése nem sikerült: mysqldump: Got error: 2003/.test(fail.out) && /A mentés nem teljes/.test(fail.out)
      && panel.compresses.length === 4, fail.out.slice(-1200));
    fs.rmSync(bin, { recursive: true, force: true });
    panel.server.close();
  });

  block(async () => {
    // Próbaüzem (test-mode, 2026-12-21): csak a CS2HUN fut, a többi CounterStrikeSharp-plugin a plugins/disabled-be kerül
    // (jelölőfájllal), és vissza. Semmit nem töröl; próbaüzem alatt az install-addons nem fut.
    const panel = await createPanel();
    await runScript(panel, { action: 'install-plugins' });
    for (const name of ['CS2HUN', 'RockTheVote', 'WeaponPaints', 'Advertisement', 'CS2-SimpleAdmin', 'MenuManagerCore', 'PlayerSettings', 'CS2MenuManager_MenuManager']) {
      panel.addFile(`${CSS_DIR}/plugins/${name}/${name}.dll`, 'dll');
    }
    panel.addFile(`${CSS_DIR}/plugins/disabled/K4-Arenas/K4-Arenas.dll`, 'dll');
    const MARKER = `${CSS_DIR}/plugins/disabled/cs2hun-proba.txt`;
    // Mint élesben: a log-all… mellett van egy log-cssharp… napló is, és az a frissebb (a jelölő ne arra essen).
    panel.addFile(`${CSS_DIR}/logs/log-all20261027.txt`, '[INFO] (cssharp:PluginContext) Finished loading plugin WeaponPaints\n[INFO] (cssharp:PluginContext) Finished loading plugin RockTheVote\n', Date.now() - 60_000);
    panel.addFile(`${CSS_DIR}/logs/log-cssharp20261027.txt`, '[INFO] (cssharp:Core) betöltve\n', Date.now());
    const OTHERS = ['Advertisement', 'CS2-SimpleAdmin', 'CS2MenuManager_MenuManager', 'MenuManagerCore', 'PlayerSettings', 'RockTheVote', 'WeaponPaints'];

    const bad = await runScript(panel, { action: 'test-mode', value: 'valami' });
    check('test-mode: ismeretlen érték → piros, érthető üzenettel, nem mozdít semmit', bad.code !== 0 && /csak-sajat .* vagy vissza/.test(bad.out)
      && panel.renames.length === 0, bad.out.slice(-400));
    const dry = await runScript(panel, { action: 'test-mode', value: 'csak-sajat', dryRun: true });
    check('test-mode, próbafutás: kiírja, mi kerülne félre, de nem mozdít és nem indít újra', dry.code === 0
      && /Félrekerül \(plugins\/disabled\): Advertisement, CS2-SimpleAdmin, CS2MenuManager_MenuManager, MenuManagerCore, PlayerSettings, RockTheVote, WeaponPaints/.test(dry.out)
      && panel.renames.length === 0 && !panel.files.has(MARKER), dry.out.slice(-600));

    const power = panel.power.length;
    const on = await runScript(panel, { action: 'test-mode', value: 'csak-sajat' });
    check('test-mode csak-sajat: a CS2HUN marad, a többi a plugins/disabled-be, a K4-Arenas is ott marad', on.code === 0
      && panel.dirs.has(`${CSS_DIR}/plugins/CS2HUN`) && OTHERS.every((n) => !panel.dirs.has(`${CSS_DIR}/plugins/${n}`) && panel.files.has(`${CSS_DIR}/plugins/disabled/${n}/${n}.dll`))
      && panel.files.has(`${CSS_DIR}/plugins/disabled/K4-Arenas/K4-Arenas.dll`), on.out.slice(-1200));
    check('test-mode csak-sajat: a jelölőben a félretett pluginok', (panel.files.get(MARKER)?.content ?? '').trim().split('\n').join(',') === OTHERS.join(','),
      panel.files.get(MARKER)?.content);
    check('test-mode csak-sajat: újraindít, és csak a CS2HUN töltődött be', panel.power.length === power + 1 && panel.power.at(-1) === 'restart'
      && /Az újraindítás után betöltött pluginok: CS2HUN\n/.test(on.out), on.out.slice(-1200));
    const again = await runScript(panel, { action: 'test-mode', value: 'csak-sajat' });
    check('test-mode csak-sajat másodszor: piros (már próbaüzem), nem indít újra', again.code !== 0 && /már próbaüzemben van/.test(again.out)
      && panel.power.length === power + 1, again.out.slice(-400));
    const uploads = panel.uploads.length;
    const install = await runScript(panel, { action: 'install-addons' });
    check('install-addons próbaüzem alatt: piros, nem tölt fel, nem indít újra', install.code !== 0 && /próbaüzemben van .* előbb a test-mode vissza/.test(install.out)
      && panel.uploads.length === uploads && panel.power.length === power + 1, install.out.slice(-400));

    const off = await runScript(panel, { action: 'test-mode', value: 'vissza' });
    check('test-mode vissza: minden a helyére, a jelölő törölve, a K4-Arenas kikapcsolva marad', off.code === 0
      && OTHERS.every((n) => panel.files.has(`${CSS_DIR}/plugins/${n}/${n}.dll`) && !panel.dirs.has(`${CSS_DIR}/plugins/disabled/${n}`))
      && !panel.files.has(MARKER) && panel.files.has(`${CSS_DIR}/plugins/disabled/K4-Arenas/K4-Arenas.dll`), off.out.slice(-1200));
    check('test-mode vissza: újraindít, és a pluginok újra betöltődnek', panel.power.length === power + 2
      && /Az újraindítás után betöltött pluginok: .*CS2HUN.*RockTheVote/.test(off.out), off.out.slice(-1200));
    const none = await runScript(panel, { action: 'test-mode', value: 'vissza' });
    check('test-mode vissza próbaüzem nélkül: nincs teendő, nem indít újra', none.code === 0 && /Nincs próbaüzem/.test(none.out)
      && panel.power.length === power + 2, none.out.slice(-400));

    // CS2HUN nélkül nincs értelme (csak az futna): piros, semmi nem mozdul.
    panel.files.delete(`${CSS_DIR}/plugins/CS2HUN/CS2HUN.dll`);
    panel.dirs.delete(`${CSS_DIR}/plugins/CS2HUN`);
    const renames = panel.renames.length;
    const noOwn = await runScript(panel, { action: 'test-mode', value: 'csak-sajat' });
    check('test-mode csak-sajat CS2HUN nélkül: piros, nem mozdít', noOwn.code !== 0 && /A CS2HUN plugin nincs fent/.test(noOwn.out)
      && panel.renames.length === renames, noOwn.out.slice(-400));
    panel.server.close();
  });

  await runBlocks();

  console.log(failures ? `\n${failures} hiba` : '\nMinden próba rendben.');
  process.exit(failures ? 1 : 0);
})();

// A rangkártya-szerkesztő (/kartya) élő előnézetéhez a bot SAJÁT rajzoló kódját fűzi egy böngészős csomaggá
// (public/card-renderer.js), így az előnézet pontosan az lesz, amit a bot a /rank parancsnál rajzol.
//
// A src/rankCard.js és a belőle betöltött modulok sima Canvas 2D hívásokkal rajzolnak; a Node-os függőségeiket
// (a @napi-rs/canvas, az fs és a path) itt kis böngészős helyettesítők pótolják. Más külső modul nem kerülhet a
// csomagba (hibát jelez). Nincs külön csomagoló: egy egyszerű CommonJS-befűző, a modulok forrása változatlan.
//
//   node scripts/build-card-renderer.mjs           a csomag előállítása
//   node scripts/build-card-renderer.mjs --check   csak ellenőriz: naprakész-e a csomag (különben 1-es kilépési kód)
//
// A bot rajzolójának (rankCard.js, levelUpCard.js, leaderboardCard.js, cardAccent.js) minden módosítása után újra kell
// futtatni, különben a weboldal előnézete eltérhet a Discordos képtől. A „Tesztek” munkafolyamat ellenőrzi.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const websiteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(websiteDir, '..');
const OUTPUT = path.join(websiteDir, 'public', 'card-renderer.js');
const ENTRY = 'src/rankCard.js';
const SHIMS = {
  '@napi-rs/canvas': 'shim:canvas',
  fs: 'shim:fs',
  'node:fs': 'shim:fs',
  path: 'shim:path',
  'node:path': 'shim:path',
};
const REQUIRE = /\brequire\((['"])([^'"]+)\1\)/g;

function resolveModule(fromId, specifier) {
  if (SHIMS[specifier]) return SHIMS[specifier];
  if (!specifier.startsWith('.')) {
    throw new Error(`${fromId}: a(z) „${specifier}” modul nem kerülhet a böngészős csomagba.`);
  }
  const base = path.resolve(repoRoot, path.dirname(fromId), specifier);
  const file = [base, `${base}.js`, path.join(base, 'index.js')].find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
  if (!file) throw new Error(`${fromId}: nem található: ${specifier}`);
  return path.relative(repoRoot, file).split(path.sep).join('/');
}

function collect() {
  const modules = new Map();
  const queue = [ENTRY];
  while (queue.length) {
    const id = queue.shift();
    if (modules.has(id)) continue;
    let source = fs.readFileSync(path.join(repoRoot, id), 'utf8').replace(/\r\n/g, '\n');
    source = source.replace(REQUIRE, (_, quote, specifier) => {
      const resolved = resolveModule(id, specifier);
      if (!resolved.startsWith('shim:') && !modules.has(resolved)) queue.push(resolved);
      return `require(${JSON.stringify(resolved)})`;
    });
    modules.set(id, source);
  }
  return modules;
}

// A böngészős helyettesítők: vászon (createCanvas/loadImage), a betűtípusokat a CSS @font-face tölti be, fájlrendszer nincs.
const RUNTIME = `
  var process = { env: {}, cwd: function () { return '/'; }, platform: 'browser' };
  function dirnameOf(id) { var i = id.lastIndexOf('/'); return i > 0 ? id.slice(0, i) : '.'; }
  var shims = {
    'shim:canvas': {
      Path2D: window.Path2D,
      createCanvas: function (w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; },
      loadImage: function (src) {
        return new Promise(function (resolve, reject) {
          var img = new Image();
          img.decoding = 'async';
          img.onload = function () { resolve(img); };
          img.onerror = function () { reject(new Error('A kép nem tölthető be.')); };
          img.src = src;
        });
      },
      GlobalFonts: {
        has: function () { return true; },
        registerFromPath: function () { return false; },
        register: function () { return null; },
        loadFontsFromDir: function () { return 0; }
      }
    },
    'shim:fs': {
      existsSync: function () { return false; },
      readFileSync: function () { throw new Error('Fájlrendszer nincs a böngészőben.'); }
    },
    'shim:path': {
      join: function () { return Array.prototype.join.call(arguments, '/'); },
      resolve: function () { return Array.prototype.join.call(arguments, '/'); },
      dirname: dirnameOf,
      basename: function (p) { return String(p).split('/').pop(); },
      sep: '/'
    }
  };
  var cache = {};
  function req(id) {
    if (shims[id]) return shims[id];
    if (cache[id]) return cache[id].exports;
    var module = { exports: {} };
    cache[id] = module;
    defs[id].call(module.exports, module, module.exports, req, id, dirnameOf(id), process);
    return module.exports;
  }
`;

function build() {
  const modules = collect();
  const hash = crypto.createHash('sha1');
  for (const [id, source] of modules) hash.update(id).update('\0').update(source).update('\0');
  const digest = hash.digest('hex').slice(0, 12);
  const defs = [...modules].map(([id, source]) => (
    `  ${JSON.stringify(id)}: function (module, exports, require, __filename, __dirname, process) {\n${source}\n  }`
  )).join(',\n');
  return `// GENERÁLT FÁJL, ne szerkeszd kézzel: node website/scripts/build-card-renderer.mjs
// A bot rangkártya-rajzolója (${[...modules.keys()].join(', ')}) a böngészőben. Forrás-ujjlenyomat: ${digest}
(function () {
  var defs = {
${defs}
  };
${RUNTIME}
  var card = req(${JSON.stringify(ENTRY)});
  var accent = req('src/services/cardAccent.js');
  var base = req('src/services/leaderboardCard.js');
  window.CS2RankCard = {
    version: ${JSON.stringify(digest)},
    width: card.RANK_CARD_WIDTH,
    height: card.RANK_CARD_HEIGHT,
    drawRankCard: card.drawRankCard,
    drawThemeBackground: card.drawThemeBackground,
    drawDefaultBackground: base.drawAmbientBackground,
    drawAvatar: base.drawAvatar,
    getThemeById: card.getThemeById,
    drawAvatarDecorations: card.drawAvatarDecorations,
    normalizeAccentColor: accent.normalizeAccentColor,
    isReadableAccentColor: accent.isReadableAccentColor
  };
})();
`;
}

const output = build();
if (process.argv.includes('--check')) {
  const current = fs.existsSync(OUTPUT) ? fs.readFileSync(OUTPUT, 'utf8').replace(/\r\n/g, '\n') : '';
  if (current !== output) {
    console.error('A public/card-renderer.js elavult: futtasd a node website/scripts/build-card-renderer.mjs parancsot.');
    process.exit(1);
  }
  console.log('A rangkártya-rajzoló csomag naprakész.');
} else {
  fs.writeFileSync(OUTPUT, output);
  console.log(`Kész: ${path.relative(websiteDir, OUTPUT)} (${Math.round(output.length / 1024)} KB)`);
}

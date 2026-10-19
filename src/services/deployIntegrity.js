// Telepítés-ellenőrzés: induláskor összeveti a szerveren lévő src/ fájlokat a GitHubról legutóbb telepített változattal.
//
// A telepítő (.github/scripts/deploy-cybrancee.sh) minden telepítéskor feltölt egy deploy-manifest.json fájlt a bot
// gyökerébe: benne a commit azonosítója és minden src/ fájl SHA-256 ujjlenyomata. Ha induláskor valamelyik fájl eltér,
// hiányzik, vagy idegen fájl van a src/ mappában, a konzolon egy jól látható figyelmeztetés jelenik meg a fájlnevekkel.
//
// Miért: 2026-10-19-én a szerverre egy régi helyi másolat src/ mappája került, és a bot a következő újraindításkor
// érthetetlen hibával állt le. Ilyenkor most már név szerint látszik, mely fájlok nem a telepített változatból valók.
// A javítás: GitHub → Actions → Deploy to Cybrancee → Run workflow (a "full" bepipálásával).
//
// Csak Node beépített moduljait használja, és semmit nem módosít; ha nincs jegyzék (helyi futtatás, próbák), csendben marad.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const MANIFEST_FILE = 'deploy-manifest.json';
// A src/data/ régi állapotfájloknak volt a helye (a bot olvashatja), ezért nem számít idegen fájlnak.
const IGNORED_PREFIXES = ['src/data/'];
const MAX_LISTED = 10;

function listFiles(dir, root, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, root, out);
    else if (entry.isFile()) out.push(path.relative(root, full).split(path.sep).join('/'));
  }
  return out;
}

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function checkDeployIntegrity({ rootDir = PROJECT_ROOT } = {}) {
  const manifestPath = path.join(rootDir, MANIFEST_FILE);
  if (!fs.existsSync(manifestPath)) {
    return { status: 'no-manifest' };
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    return { status: 'unreadable', error: error.message };
  }

  const expected = manifest?.files && typeof manifest.files === 'object' ? manifest.files : {};
  const changed = [];
  const missing = [];
  for (const [relPath, hash] of Object.entries(expected)) {
    const full = path.join(rootDir, ...relPath.split('/'));
    if (!fs.existsSync(full)) missing.push(relPath);
    else if (sha256(full) !== hash) changed.push(relPath);
  }

  const srcDir = path.join(rootDir, 'src');
  const extra = fs.existsSync(srcDir)
    ? listFiles(srcDir, rootDir).filter((relPath) => !Object.hasOwn(expected, relPath)
      && !IGNORED_PREFIXES.some((prefix) => relPath.startsWith(prefix)))
    : [];

  const ok = !changed.length && !missing.length && !extra.length;
  return {
    status: ok ? 'ok' : 'mismatch',
    commit: typeof manifest.commit === 'string' ? manifest.commit : null,
    deployedAt: typeof manifest.deployedAt === 'string' ? manifest.deployedAt : null,
    fileCount: Object.keys(expected).length,
    changed,
    missing,
    extra,
  };
}

function formatList(label, items) {
  if (!items.length) return null;
  const shown = items.slice(0, MAX_LISTED).join(', ');
  const rest = items.length > MAX_LISTED ? ` és még ${items.length - MAX_LISTED}` : '';
  return `${label}: ${shown}${rest}`;
}

// Kiírja az eredményt a konzolra, és visszaadja (a runtime-state is megkapja, így a telepítés utáni ellenőrzés is látja).
function reportDeployIntegrity(options = {}) {
  const log = options.logger ?? console;
  let result;
  try {
    result = checkDeployIntegrity(options);
  } catch (error) {
    result = { status: 'error', error: error.message };
  }

  const shortCommit = result.commit ? result.commit.slice(0, 7) : 'ismeretlen';
  if (result.status === 'ok') {
    log.log(`✅ A szerver fájljai egyeznek a GitHubról telepített változattal (${shortCommit}, ${result.fileCount} fájl).`);
  } else if (result.status === 'mismatch') {
    const details = [
      formatList('eltér', result.changed),
      formatList('hiányzik', result.missing),
      formatList('idegen fájl', result.extra),
    ].filter(Boolean).join('; ');
    log.warn(
      `⚠️ FIGYELEM: a szerver fájljai nem egyeznek a GitHubról telepített változattal (${shortCommit}). ${details}. `
      + 'Valaki vagy valami közvetlenül módosította a szerver fájljait. Javítás: GitHub → Actions → Deploy to Cybrancee → '
      + 'Run workflow, a "full" bepipálásával.',
    );
  } else if (result.status === 'unreadable' || result.status === 'error') {
    log.warn(`⚠️ A telepítés-ellenőrzés nem futott le: ${result.error}`);
  }
  return result;
}

module.exports = { checkDeployIntegrity, reportDeployIntegrity, MANIFEST_FILE };

// Az adatbázis-mentések titkosított másolata egy privát GitHub-repóban, hogy a bot tárhelyének elvesztését is túléljék.
// Leírás a tulajdonosnak: docs/kulso-szolgaltatasok.md.
//
// Beállítások (.env, a Cybrancee-panelen; mind a kettő kell):
//   OFFSITE_BACKUP_TOKEN        GitHub-kulcs, csak a mentés-repóhoz, Contents: Read and write joggal
//   OFFSITE_BACKUP_PASSPHRASE   a titkosítás jelszava (legalább 20 karakter); nélküle a másolat nem nyitható ki
//   OFFSITE_BACKUP_REPO         csak ha a repó neve nem az alapértelmezett
//
// A mentések egy kiadás (release, „mentesek”) csatolt fájljai: így a régiek törölhetők, és a git-előzmény nem nő.
// A fájl: „CS2HUNB1” + só (16) + nonce (12) + AES-256-GCM titkosított mentés + ellenőrző bélyeg (16). A kulcs scrypt-tel készül a
// jelszóból.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { backupTime } = require('./backupFile');
const { backupsToKeep } = require('./databaseBackupService');

const DEFAULT_REPO = 'Rupagroger1/cs2-hun-mentes';
const RELEASE_TAG = 'mentesek';
const API = 'https://api.github.com';
const UPLOADS = 'https://uploads.github.com';
const RECENT_KEPT = 12; // emellett 14 napig napi egy, 8 hétig heti egy, mint a helyi mentéseknél
const MAGIC = Buffer.from('CS2HUNB1');
const SALT_BYTES = 16;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + SALT_BYTES + NONCE_BYTES;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SUFFIX = '.enc';
const MIN_PASSPHRASE = 20;
const ATTEMPTS = 3;
const TIMEOUT_MS = 2 * 60_000;
const PAGE_SIZE = 100;
const MAX_LIST_PAGES = 10; // egy kiadásban legfeljebb 1000 fájl lehet

const scrypt = promisify(crypto.scrypt);
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

async function encrypt(data, passphrase) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', await scrypt(passphrase, salt, 32, SCRYPT), nonce);
  cipher.setAAD(MAGIC);
  return Buffer.concat([MAGIC, salt, nonce, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
}

async function decrypt(file, passphrase) {
  if (file.length < HEADER_BYTES + TAG_BYTES || !file.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('ez nem a bot titkosított mentése');
  }
  const salt = file.subarray(MAGIC.length, MAGIC.length + SALT_BYTES);
  const nonce = file.subarray(MAGIC.length + SALT_BYTES, HEADER_BYTES);
  const decipher = crypto.createDecipheriv('aes-256-gcm', await scrypt(passphrase, salt, 32, SCRYPT), nonce);
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(file.subarray(file.length - TAG_BYTES));
  try {
    return Buffer.concat([decipher.update(file.subarray(HEADER_BYTES, file.length - TAG_BYTES)), decipher.final()]);
  } catch {
    throw new Error('a jelszó (OFFSITE_BACKUP_PASSPHRASE) nem ehhez a mentéshez való, vagy a fájl sérült');
  }
}

const HINTS = {
  401: 'a kulcs (OFFSITE_BACKUP_TOKEN) hibás vagy lejárt',
  403: 'a kulcsnak nincs joga hozzá (Contents: Read and write kell)',
  404: 'a repó nem létezik, vagy a kulcs nem ehhez a repóhoz készült',
};

class OffsiteBackup {
  // options: { token, passphrase, repo, fetch, wait }
  constructor(options = {}) {
    this.token = String(options.token ?? '').trim();
    this.passphrase = String(options.passphrase ?? '').trim();
    this.repo = String(options.repo ?? '').trim() || DEFAULT_REPO;
    this.fetch = options.fetch ?? ((...args) => fetch(...args));
    this.wait = options.wait ?? ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); }));
    this.requested = Boolean(this.token || this.passphrase);
    this.configError = this.requested ? this.checkConfig() : null;
    this.enabled = this.requested && !this.configError;
  }

  checkConfig() {
    if (!this.token || !this.passphrase) return 'hiányzik az OFFSITE_BACKUP_TOKEN vagy az OFFSITE_BACKUP_PASSPHRASE (mind a kettő kell)';
    if (/[^\x21-\x7e]/.test(this.token)) return 'az OFFSITE_BACKUP_TOKEN hibás (szóköz vagy ékezet van benne)';
    if (this.passphrase.length < MIN_PASSPHRASE) return `az OFFSITE_BACKUP_PASSPHRASE túl rövid (legalább ${MIN_PASSPHRASE} karakter kell)`;
    if (!/^[\w.-]+\/[\w.-]+$/.test(this.repo)) return 'az OFFSITE_BACKUP_REPO formája: tulajdonos/repó';
    return null;
  }

  // Egy kérés a repóhoz; átmeneti hibánál újrapróbálja. Az allowed állapotkódoknál nem dob hibát.
  async request(method, route, { base = API, json = null, body = null, accept = 'application/vnd.github+json', allowed = [] } = {}) {
    let lastError;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      let retry = true;
      try {
        // eslint-disable-next-line no-await-in-loop
        const response = await this.fetch(`${base}/repos/${this.repo}${route}`, {
          method,
          body: body ?? (json ? JSON.stringify(json) : undefined),
          headers: {
            Accept: accept,
            Authorization: `Bearer ${this.token}`,
            'User-Agent': 'cs2hun-bot',
            'X-GitHub-Api-Version': '2022-11-28',
            // Megadott típus nélkül a fetch text/plain-t küldene, amit a GitHub visszautasít (415).
            ...(body || json ? { 'Content-Type': body ? 'application/octet-stream' : 'application/json' } : {}),
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        // eslint-disable-next-line no-await-in-loop
        const data = Buffer.from(await response.arrayBuffer());
        if (response.ok || allowed.includes(response.status)) return { status: response.status, data };
        retry = response.status >= 500 || response.status === 429;
        throw new Error(`a GitHub hibát adott (${response.status})${HINTS[response.status] ? `: ${HINTS[response.status]}` : ''}`);
      } catch (error) {
        lastError = error;
        if (!retry) break;
      }
      // eslint-disable-next-line no-await-in-loop
      if (attempt < ATTEMPTS) await this.wait(attempt * 5000);
    }
    throw lastError;
  }

  async json(method, route, options) {
    const { status, data } = await this.request(method, route, options);
    return { status, value: data.length ? JSON.parse(data.toString('utf8')) : null };
  }

  // A mentéseket tartó kiadás azonosítója. Az első feltöltéskor létrehozza (üres repóba előbb egy README-t tesz).
  async releaseId({ create = false } = {}) {
    const found = await this.json('GET', `/releases/tags/${RELEASE_TAG}`, { allowed: [404] });
    if (found.status !== 404) return found.value.id;
    if (!create) return null;
    const release = { json: { tag_name: RELEASE_TAG, name: 'Adatbázis-mentések', body: 'A CS2 HUN bot titkosított mentései. Ne töröld.' } };
    const first = await this.json('POST', '/releases', { ...release, allowed: [422] });
    if (first.status !== 422) return first.value.id;
    const text = '# CS2 HUN – titkosított adatbázis-mentések\n\nA mentések a Releases alatt, a „mentesek” kiadásban vannak.\n';
    await this.request('PUT', '/contents/README.md', { json: { message: 'Mentés-repó előkészítése', content: Buffer.from(text).toString('base64') }, allowed: [422] });
    return (await this.json('POST', '/releases', release)).value.id;
  }

  // A kiadás mentésfájljai: [{ id, name, time, size, digest, ready }], a legfrissebb elöl.
  async assets(releaseId) {
    const found = [];
    for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
      // eslint-disable-next-line no-await-in-loop
      const { value } = await this.json('GET', `/releases/${releaseId}/assets?per_page=${PAGE_SIZE}&page=${page}`);
      for (const asset of value) {
        const name = asset.name.endsWith(SUFFIX) ? asset.name.slice(0, -SUFFIX.length) : '';
        const time = backupTime(name);
        if (time !== null) found.push({ id: asset.id, name, time, size: asset.size, digest: asset.digest ?? null, ready: asset.state === 'uploaded' });
      }
      if (value.length < PAGE_SIZE) break;
    }
    return found.sort((a, b) => b.time - a.time);
  }

  // Titkosítva feltölti a mentést, ellenőrzi, majd törli a már nem kellő régieket.
  async upload(filePath) {
    const { value: repo } = await this.json('GET', '');
    if (repo.private !== true) throw new Error(`a(z) ${this.repo} repó nyilvános, ezért nem töltök fel mentést: állítsd privátra`);
    const body = await encrypt(await fs.readFile(filePath), this.passphrase);
    const release = await this.releaseId({ create: true });
    const name = path.basename(filePath);
    const stored = (asset) => asset?.ready && asset.size === body.length && (!asset.digest || asset.digest === `sha256:${sha256(body)}`);
    const route = `/releases/${release}/assets?name=${encodeURIComponent(`${name}${SUFFIX}`)}`;
    const upload = () => this.request('POST', route, { base: UPLOADS, body, allowed: [422] });

    // 422: ilyen nevű fájl már van. Ha egy megszakadt kísérlet csonkja, törli, és újra feltölti.
    if ((await upload()).status === 422) {
      const partial = (await this.assets(release)).find((asset) => asset.name === name);
      if (partial && !stored(partial)) {
        await this.remove(partial);
        await upload();
      }
    }
    const assets = await this.assets(release);
    if (!stored(assets.find((asset) => asset.name === name))) throw new Error('a feltöltött mentés nem egyezik az elküldöttel');
    await this.prune(assets).catch((error) => console.warn(`Külső mentés: a régiek törlése nem sikerült (${error.message}).`));
    return body.length;
  }

  async remove(asset) {
    await this.request('DELETE', `/releases/assets/${asset.id}`, { allowed: [404] });
  }

  async prune(assets) {
    const kept = backupsToKeep(assets, RECENT_KEPT);
    for (const asset of assets) {
      // eslint-disable-next-line no-await-in-loop
      if (!kept.has(asset)) await this.remove(asset);
    }
  }

  // A külső mentések: [{ id, name, time, … }], a legfrissebb elöl.
  async list() {
    const release = await this.releaseId();
    return release ? (await this.assets(release)).filter((asset) => asset.ready) : [];
  }

  // Letölti és kinyitja a mentést a megadott mappába; a kész fájl útvonalát adja vissza.
  async download(name, dir) {
    const asset = (await this.list()).find((entry) => entry.name === name);
    if (!asset) throw new Error(`nincs ilyen külső mentés: ${name}`);
    const { data: file } = await this.request('GET', `/releases/assets/${asset.id}`, { accept: 'application/octet-stream' });
    const data = await decrypt(file, this.passphrase);
    await fs.mkdir(dir, { recursive: true });
    const target = path.join(dir, name);
    await fs.writeFile(`${target}.tmp`, data, { mode: 0o600 });
    await fs.rename(`${target}.tmp`, target);
    return target;
  }
}

function offsiteBackupFromEnv(env = process.env) {
  return new OffsiteBackup({ token: env.OFFSITE_BACKUP_TOKEN, passphrase: env.OFFSITE_BACKUP_PASSPHRASE, repo: env.OFFSITE_BACKUP_REPO });
}

module.exports = { OffsiteBackup, decrypt, encrypt, offsiteBackupFromEnv };

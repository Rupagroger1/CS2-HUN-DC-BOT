// Az adatbázis-mentések titkosított másolata a Cloudflare R2-n (S3-as felület), hogy a bot tárhelyének elvesztését is túléljék.
// Leírás a tulajdonosnak: docs/kulso-szolgaltatasok.md.
//
// Beállítások (.env, a Cybrancee-panelen; mind a négy kell):
//   OFFSITE_BACKUP_URL          https://<fiók>.eu.r2.cloudflarestorage.com/<tároló>
//   OFFSITE_BACKUP_ACCESS_KEY   Access Key ID
//   OFFSITE_BACKUP_SECRET_KEY   Secret Access Key
//   OFFSITE_BACKUP_PASSPHRASE   a titkosítás jelszava (legalább 20 karakter); nélküle a másolat nem nyitható ki
//
// A fájl: „CS2HUNB1” + só (16) + nonce (12) + AES-256-GCM titkosított mentés + ellenőrző bélyeg (16). A kulcs scrypt-tel készül a
// jelszóból. A bot sosem töröl a tárolóból: a régieket a tároló saját életciklus-szabálya törli.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { backupTime } = require('./backupFile');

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
const MAX_LIST_PAGES = 50;

const scrypt = promisify(crypto.scrypt);
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
const encode = (text) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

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

// AWS Signature Version 4 (az R2 is ezt várja; a régió „auto”). A headers minden eleme bekerül az aláírásba.
function sign({ method, url, headers, payloadHash, accessKey, secretKey, date, region = 'auto' }) {
  const stamp = date.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const scope = `${stamp.slice(0, 8)}/${region}/s3/aws4_request`;
  const all = { ...headers, host: url.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': stamp };
  const names = Object.keys(all).sort();
  const query = [...url.searchParams].map(([key, value]) => `${encode(key)}=${encode(value)}`).sort().join('&');
  const canonical = [method, url.pathname, query, ...names.map((name) => `${name}:${all[name]}`), '', names.join(';'), payloadHash].join('\n');
  const key = ['s3', 'aws4_request'].reduce(hmac, hmac(hmac(`AWS4${secretKey}`, stamp.slice(0, 8)), region));
  const signature = hmac(key, ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n')).toString('hex');
  const { host, ...sent } = all; // a host fejlécet a fetch teszi hozzá
  return { ...sent, authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` };
}

class OffsiteBackup {
  // options: { url, accessKey, secretKey, passphrase, fetch, wait }
  constructor(options = {}) {
    const given = ['url', 'accessKey', 'secretKey', 'passphrase'].map((name) => String(options[name] ?? '').trim());
    [, this.accessKey, this.secretKey, this.passphrase] = given;
    this.fetch = options.fetch ?? ((...args) => fetch(...args));
    this.wait = options.wait ?? ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); }));
    this.requested = given.some(Boolean);
    this.configError = this.requested ? this.checkConfig(given) : null;
    this.enabled = this.requested && !this.configError;
  }

  checkConfig(given) {
    if (!given.every(Boolean)) return 'hiányzik egy OFFSITE_BACKUP_… beállítás (mind a négy kell)';
    if (this.passphrase.length < MIN_PASSPHRASE) return `az OFFSITE_BACKUP_PASSPHRASE túl rövid (legalább ${MIN_PASSPHRASE} karakter kell)`;
    try {
      this.base = new URL(given[0].replace(/\/+$/, ''));
    } catch {
      return 'az OFFSITE_BACKUP_URL nem érvényes cím';
    }
    if (this.base.protocol !== 'https:' || !/^\/[a-z0-9-]+$/.test(this.base.pathname)) {
      return 'az OFFSITE_BACKUP_URL vége a tároló neve legyen (https://….r2.cloudflarestorage.com/tarolo-neve)';
    }
    return null;
  }

  async request(method, { name = '', query = {}, body = null } = {}) {
    const url = new URL(this.base);
    if (name) url.pathname += `/${name}`;
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    let lastError;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      let retry = true;
      try {
        // eslint-disable-next-line no-await-in-loop
        const response = await this.fetch(url, {
          method,
          body: body ?? undefined,
          headers: sign({
            method, url, headers: {}, payloadHash: sha256(body ?? ''), accessKey: this.accessKey, secretKey: this.secretKey, date: new Date(),
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        // eslint-disable-next-line no-await-in-loop
        const data = Buffer.from(await response.arrayBuffer());
        if (response.ok) return data;
        const code = /<Code>(\w+)<\/Code>/.exec(data.toString('utf8', 0, 2000))?.[1];
        retry = response.status >= 500 || response.status === 429;
        throw new Error(`a külső tároló hibát adott: ${response.status}${code ? ` ${code}` : ''}`);
      } catch (error) {
        lastError = error;
        if (!retry) break;
      }
      // eslint-disable-next-line no-await-in-loop
      if (attempt < ATTEMPTS) await this.wait(attempt * 5000);
    }
    throw lastError;
  }

  // Titkosítva feltölti a mentést. A tartalom lenyomata az aláírás része: sérült feltöltést a tároló visszautasít.
  async upload(filePath) {
    const body = await encrypt(await fs.readFile(filePath), this.passphrase);
    await this.request('PUT', { name: `${path.basename(filePath)}${SUFFIX}`, body });
    return body.length;
  }

  // A tárolóban lévő mentések: [{ name, time }], a legfrissebb elöl.
  async list() {
    const found = [];
    let after = '';
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      // eslint-disable-next-line no-await-in-loop
      const xml = (await this.request('GET', { query: { 'list-type': '2', prefix: 'db-backup-', ...(after ? { 'start-after': after } : {}) } })).toString('utf8');
      const keys = [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((match) => match[1]);
      for (const key of keys) {
        const name = key.endsWith(SUFFIX) ? key.slice(0, -SUFFIX.length) : '';
        const time = backupTime(name);
        if (time !== null && !name.includes('/')) found.push({ name, time });
      }
      if (!keys.length || !/<IsTruncated>true<\/IsTruncated>/.test(xml)) break;
      after = keys.at(-1);
    }
    return found.sort((a, b) => b.time - a.time);
  }

  // Letölti és kinyitja a mentést a megadott mappába; a kész fájl útvonalát adja vissza.
  async download(name, dir) {
    if (backupTime(name) === null || path.basename(name) !== name) throw new Error('ez nem mentésfájl neve');
    const data = await decrypt(await this.request('GET', { name: `${name}${SUFFIX}` }), this.passphrase);
    await fs.mkdir(dir, { recursive: true });
    const target = path.join(dir, name);
    await fs.writeFile(`${target}.tmp`, data, { mode: 0o600 });
    await fs.rename(`${target}.tmp`, target);
    return target;
  }
}

function offsiteBackupFromEnv(env = process.env) {
  return new OffsiteBackup({
    url: env.OFFSITE_BACKUP_URL,
    accessKey: env.OFFSITE_BACKUP_ACCESS_KEY,
    secretKey: env.OFFSITE_BACKUP_SECRET_KEY,
    passphrase: env.OFFSITE_BACKUP_PASSPHRASE,
  });
}

module.exports = { OffsiteBackup, decrypt, encrypt, offsiteBackupFromEnv, sign };

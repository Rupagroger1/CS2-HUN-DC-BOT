// Discord–Steam párosítás: a bot és a weboldal (cs2hun.hu/parositas) közti kapocs (a tulajdonos kérése, 2026-11-18).
//
// 1. A /párosítás parancs munkamenetet nyit (openSession): egy véletlen kódot és a tag nevét, profilképét feltölti a
//    weboldalra (/api/link/session), a tag a linket (…/parositas#<kód>) privát üzenetben kapja. A link 10 percig él, és
//    egy újabb /párosítás érvényteleníti az előzőt.
// 2. A tag a weboldalon a hivatalos Steam-oldalon belép; a weboldal a Steammel ellenőrizteti a belépést, és a
//    munkamenetet „verified” állapotba teszi a SteamID-vel (a bot jelszót, e-mailt nem lát, csak a SteamID-t).
// 3. A bot ezt lekérdezi (/api/link/poll): amíg van nyitott munkamenet, 2 másodpercenként, egyébként 5 percenként (így
//    egy újraindulás közben igazolt párosítás sem vész el). Elmenti az összekötést (steamLinkService.linkVerifiedSteamId),
//    visszaírja az eredményt (/api/link/result), és frissíti a tag Discord-üzenetét (vagy, ha az már nem érhető el,
//    privát üzenetet küld). Akinek az összekötését a Steam-fiók igazolt gazdája felülírta, értesítést kap.
// Ugyanaz a titok védi és ugyanarra a címre megy, mint a weboldal-szinkron (WEBSITE_SYNC_TOKEN, WEBSITE_SYNC_URL).
const crypto = require('node:crypto');
const { linkVerifiedSteamId } = require('./steamLinkService');
const { isDatabaseUnavailableError } = require('../database');

const SESSION_TTL_MS = 10 * 60_000;
const ACTIVE_POLL_MS = 2000;
const IDLE_POLL_MS = 5 * 60_000;
const FIRST_POLL_MS = 15_000;
const REQUEST_TIMEOUT_MS = 10_000;
const WARN_AFTER_FAILURES = 5;
const OPEN_COOLDOWN_MS = 4000;
const MAX_REMEMBERED = 200;
const USER_AGENT = 'CS2HUN-Bot (steam-link)';
const STEAM_ID_PATTERN = /^7656119\d{10}$/;
const ID_PATTERN = /^[0-9a-f]{64}$/;
const AVATAR_HASH_PATTERN = /^[0-9a-f]{40}$/;

function originOf(url) {
  try {
    const parsed = new URL(String(url ?? '').trim());
    return parsed.protocol === 'https:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

// Ugyanaz a lenyomat, mint a weboldalé (website/lib/linkApi.js: hashCode).
function hashCode(code) {
  return crypto.createHash('sha256').update(`link:${code}`).digest('hex');
}

function steamAvatarUrl(hash) {
  return AVATAR_HASH_PATTERN.test(String(hash ?? '')) ? `https://avatars.fastly.steamstatic.com/${hash}_full.jpg` : null;
}

class SteamLinkRelayError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'SteamLinkRelayError';
    this.code = code;
  }
}

class SteamLinkRelay {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.apiOrigin = originOf(options.syncUrl);
    this.token = String(options.token ?? '').trim();
    this.pageUrl = String(options.pageUrl || 'https://cs2hun.hu/parositas').trim();
    this.runtimeState = options.runtimeState ?? null;
    this.sessions = new Map(); // munkamenet-azonosító (a kód lenyomata) → { userId, expiresAt, onEvent }
    this.inflight = new Set();
    this.applied = new Map(); // azonosító → már elmentett eredmény (ha a visszaírás nem sikerült, csak azt ismételjük)
    this.lastOpen = new Map();
    this.timer = null;
    this.polling = false;
    this.pollAgain = false;
    this.failures = 0;
    this.warned = false;
  }

  get enabled() {
    return Boolean(this.apiOrigin && this.token && /^https:\/\//.test(this.pageUrl));
  }

  init() {
    if (!this.enabled || this.timer) return;
    this.schedule(FIRST_POLL_MS);
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
  }

  // Ugyanaz a tag ne nyisson másodpercenként újat (minden nyitás a weboldal napi keretéből fogy).
  cooldownLeft(userId) {
    const last = this.lastOpen.get(userId) ?? 0;
    return Math.max(0, OPEN_COOLDOWN_MS - (Date.now() - last));
  }

  // Új munkamenet a tagnak. onEvent({ type: 'linked' | 'failed' | 'expired' | 'replaced', ... }) a Discord-üzenet
  // frissítéséhez. Visszaadja a linket és a lejáratot.
  async openSession({ user, member = null, onEvent = null }) {
    if (!this.enabled) throw new SteamLinkRelayError('A párosítás most nincs beállítva.', 'disabled');
    this.lastOpen.set(user.id, Date.now());
    if (this.lastOpen.size > MAX_REMEMBERED) {
      const cutoff = Date.now() - OPEN_COOLDOWN_MS;
      for (const [id, at] of this.lastOpen) if (at < cutoff) this.lastOpen.delete(id);
    }
    const code = crypto.randomBytes(32).toString('base64url');
    const id = hashCode(code);
    const expiresAt = Date.now() + SESSION_TTL_MS;
    const name = String(member?.displayName ?? user.globalName ?? user.username ?? 'Discord-tag').slice(0, 64);
    const avatarSource = typeof member?.displayAvatarURL === 'function' ? member : user;
    const avatar = typeof avatarSource?.displayAvatarURL === 'function'
      ? avatarSource.displayAvatarURL({ extension: 'png', size: 128 })
      : null;
    await this.request('/api/link/session', { code, userId: user.id, name, avatar, expiresAt });
    // A tag korábbi, még nyitott munkamenete a weboldalon is érvénytelen lett.
    for (const [otherId, session] of this.sessions) {
      if (session.userId !== user.id) continue;
      this.sessions.delete(otherId);
      this.emit(session, { type: 'replaced' });
    }
    this.sessions.set(id, { userId: user.id, expiresAt, onEvent });
    this.schedule(ACTIVE_POLL_MS);
    return { id, url: `${this.pageUrl}#${code}`, expiresAt };
  }

  // A tag maga zárta le (pl. törölte az összekötést, vagy új panelt nyitott): az üzenetét többé nem frissítjük.
  forget(id) {
    this.sessions.delete(id);
  }

  emit(session, event) {
    if (!session?.onEvent) return;
    Promise.resolve()
      .then(() => session.onEvent(event))
      .catch((error) => console.warn(`Steam-párosítás: a Discord-üzenet nem frissíthető: ${error.message}`));
  }

  schedule(delayMs) {
    if (!this.enabled) return;
    if (this.polling) {
      this.pollAgain = true;
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.poll(), delayMs);
    this.timer.unref?.();
  }

  expireSessions() {
    const now = Date.now();
    for (const [id, session] of this.sessions) {
      if (session.expiresAt > now) continue;
      this.sessions.delete(id);
      this.emit(session, { type: 'expired' });
    }
  }

  async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      const response = await this.request('/api/link/poll', {});
      const rows = Array.isArray(response?.verified) ? response.verified : [];
      for (const row of rows) {
        // eslint-disable-next-line no-await-in-loop
        await this.processVerified(row);
      }
      this.noteSuccess();
    } catch (error) {
      this.noteFailure(error);
    } finally {
      this.expireSessions();
      this.polling = false;
      const again = this.pollAgain;
      this.pollAgain = false;
      this.timer = null;
      this.schedule(again ? 0 : (this.sessions.size ? ACTIVE_POLL_MS : IDLE_POLL_MS));
    }
  }

  async processVerified(row) {
    const id = String(row?.id ?? '');
    const userId = String(row?.userId ?? '');
    const steamId = String(row?.steamid ?? '');
    if (!ID_PATTERN.test(id) || !/^\d{5,25}$/.test(userId) || !STEAM_ID_PATTERN.test(steamId) || this.inflight.has(id)) return;
    this.inflight.add(id);
    try {
      let outcome = this.applied.get(id);
      if (!outcome) {
        outcome = await this.apply({ userId, steamId, name: row.steamName ?? null, avatar: row.steamAvatar ?? null });
        this.remember(id, outcome);
        await this.announce(id, outcome);
      }
      await this.request('/api/link/result', { id, status: outcome.ok ? 'linked' : 'failed', message: outcome.message });
      this.applied.delete(id);
    } catch (error) {
      // A visszaírás nem sikerült: a következő lekérdezés újra hozza, és csak a visszaírást ismételjük.
      console.warn(`Steam-párosítás: az eredmény nem írható vissza a weboldalra: ${error.message}`);
    } finally {
      this.inflight.delete(id);
    }
  }

  remember(id, outcome) {
    this.applied.set(id, outcome);
    if (this.applied.size > MAX_REMEMBERED) this.applied.delete(this.applied.keys().next().value);
  }

  async apply({ userId, steamId, name, avatar }) {
    const steamName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 64) : null;
    const steamAvatar = AVATAR_HASH_PATTERN.test(String(avatar ?? '')) ? avatar : null;
    try {
      const result = await linkVerifiedSteamId(userId, steamId, { name: steamName, avatar: steamAvatar });
      const label = steamName ? `a(z) ${steamName} Steam-fiók` : 'a Steam-fiókod';
      return {
        ok: true,
        userId,
        steamId,
        steamName,
        steamAvatarUrl: steamAvatarUrl(steamAvatar),
        displaced: result.displaced,
        changed: result.changed,
        message: result.changed
          ? `${label[0].toUpperCase()}${label.slice(1)} össze van kötve a Discord-fiókoddal. Visszamehetsz a Discordra.`
          : `${label[0].toUpperCase()}${label.slice(1)} eddig is hozzád tartozott, most már Steam-belépéssel igazolva. Visszamehetsz a Discordra.`,
      };
    } catch (error) {
      if (!isDatabaseUnavailableError(error)) console.warn(`Steam-párosítás: az összekötés nem menthető (${userId}): ${error.message}`);
      return {
        ok: false,
        userId,
        steamId,
        message: 'A bot most nem tudta elmenteni az összekötést. Írd be újra a /párosítás parancsot a Discordon.',
      };
    }
  }

  // A Discord-üzenet frissítése (vagy privát üzenet, ha a /párosítás üzenete már nem érhető el), és a kiszorított tagok
  // értesítése.
  async announce(id, outcome) {
    const session = this.sessions.get(id);
    this.sessions.delete(id);
    if (session?.onEvent) {
      this.emit(session, { type: outcome.ok ? 'linked' : 'failed', ...outcome });
    } else if (outcome.ok) {
      await this.dm(outcome.userId, [
        '✅ **Steam-párosítás kész.**',
        `${outcome.steamName ? `A(z) **${outcome.steamName}** Steam-fiók` : 'A Steam-fiókod'} össze van kötve a Discord-fiókoddal, Steam-belépéssel igazolva.`,
        'A részleteket és a beállításokat a `/párosítás` parancs mutatja.',
      ].join('\n'));
    }
    for (const other of outcome.displaced ?? []) {
      // eslint-disable-next-line no-await-in-loop
      await this.dm(other, [
        '🔗 **A Steam-összekötésed megszűnt.**',
        'Az eddig hozzád kötött Steam-fiók gazdája Steam-bejelentkezéssel igazolta a fiókját, és egy másik Discord-fiókhoz kötötte.',
        'Ha a Steam-fiók a tiéd, írd be a `/párosítás` parancsot, és kösd össze újra Steam-belépéssel.',
      ].join('\n'));
    }
  }

  async dm(userId, content) {
    try {
      const user = this.client?.users?.cache?.get(userId) ?? await this.client?.users?.fetch?.(userId);
      await user?.send?.({ content, allowedMentions: { parse: [] } });
    } catch {
      // Zárt privát üzenetek: nincs más út, a tag a /párosítás paranccsal úgyis látja az állapotot.
    }
  }

  async request(path, body) {
    const response = await fetch(`${this.apiOrigin}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
        'user-agent': USER_AGENT,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new SteamLinkRelayError(`HTTP ${response.status}${text ? ` – ${text.slice(0, 200)}` : ''}`, 'http');
    }
    return response.json().catch(() => null);
  }

  noteSuccess() {
    if (this.warned) console.warn(`Steam-párosítás: a weboldal újra elérhető ${this.failures} sikertelen próbálkozás után.`);
    this.failures = 0;
    this.warned = false;
  }

  noteFailure(error) {
    this.failures += 1;
    if (this.failures < WARN_AFTER_FAILURES || this.warned) return;
    this.warned = true;
    const message = `Steam-párosítás: a weboldal nem érhető el (${this.failures}× egymás után): ${error.message}`;
    console.warn(message);
    this.runtimeState?.noteIssue?.('warn', 'steam_link', message, { stack: error?.stack ?? null });
  }
}

module.exports = {
  SESSION_TTL_MS,
  SteamLinkRelay,
  SteamLinkRelayError,
  hashCode,
  steamAvatarUrl,
};

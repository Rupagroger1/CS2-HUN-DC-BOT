// Az 1v1 szerver adminpaneljének naplója (a tulajdonos kérése, 2026-12-24: „a fontosabb adminműveletek kerüljenek
// naplózásra”). A játékban végrehajtott műveletet a CS2HUN plugin küldi ide (Menu/AdminDesk.cs; POST /cs2-api/<kulcs>/admin,
// arenaLogReceiver.js), és a bot adminnaplójába kerül kártyaként (logCards.js, arena_deed): ki, kivel, mit, miért, meddig,
// és hogy sikerült-e. A jog nélküli próbálkozás is.
//
// A büntetést magát a játékszerver adminpluginja (SimpleAdmin) menti; itt semmi nem dől el, ez csak a napló.
const STEAM_ID64_PATTERN = /^7656119\d{10}$/;
const ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
const REMEMBERED = 300;
const MAX_MINUTES = 10 * 365 * 24 * 60;

// Ugyanezek a pluginban: Menu/AdminRules.cs, AdminDeed. target: kell-e hozzá játékos.
const ACTIONS = new Set(['warn', 'gag', 'mute', 'silence', 'kick', 'ban', 'slay', 'spectate', 'unban', 'ungag', 'unmute', 'unsilence', 'map']);
const OUTCOMES = new Set(['done', 'unsure', 'denied']);

const oneLine = (value, limit) => String(value ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, limit).trim();

// A játékos által írt név: se kattintható link, se említés ne legyen belőle.
const playerName = (value) => oneLine(value, 64).replace(/</g, '‹').replace(/>/g, '›').replace(/:\/\//g, ':/ /').replace(/\]\(/g, '] (').replace(/@/g, '@\u200b') || 'ismeretlen';

// A beérkezett művelet ellenőrizve, vagy null.
function parseDeed(body) {
  const id = String(body?.id ?? '');
  const admin = String(body?.admin ?? '');
  const action = String(body?.action ?? '');
  const outcome = String(body?.outcome ?? '');
  const target = String(body?.target ?? '');
  if (!ID_PATTERN.test(id) || !STEAM_ID64_PATTERN.test(admin) || !ACTIONS.has(action) || !OUTCOMES.has(outcome)) return null;
  if (action === 'map' ? !oneLine(body.newMap, 64) : !STEAM_ID64_PATTERN.test(target)) return null;
  const minutes = body.minutes === null || body.minutes === undefined ? null : Number(body.minutes);
  if (minutes !== null && (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_MINUTES)) return null;
  return {
    id,
    deed: action,
    outcome,
    adminId: admin,
    adminName: playerName(body.adminName),
    playerId: action === 'map' ? null : target,
    playerName: action === 'map' ? null : playerName(body.targetName),
    reason: oneLine(body.reason, 120) || null,
    minutes,
    newMap: action === 'map' ? oneLine(body.newMap, 64) : null,
    map: oneLine(body.map, 64) || null,
  };
}

class ArenaAdminLog {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    // A már naplózott kérések: ha a plugin nem kapta meg a választ, ugyanazzal az azonosítóval újra küldi.
    this.seen = new Set();
  }

  async accept(body) {
    const deed = parseDeed(body);
    if (!deed) return { status: 'invalid' };
    if (this.seen.has(deed.id)) return { status: 'ok' };
    const logManager = this.client?.logManager;
    if (!logManager) throw new Error('a napló még nem áll készen');
    this.seen.add(deed.id);
    if (this.seen.size > REMEMBERED) this.seen.delete(this.seen.values().next().value);
    const { id, ...metadata } = deed;
    try {
      await logManager.log('admin', 'arena_deed', { guildId: this.guildId, metadata });
    } catch (error) {
      this.seen.delete(id);
      throw error;
    }
    return { status: 'ok' };
  }
}

module.exports = { ACTIONS, ArenaAdminLog, parseDeed };

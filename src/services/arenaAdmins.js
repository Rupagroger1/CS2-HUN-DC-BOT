// A közösségi 1v1 szerver adminjai a Discord-rangból (docs/1v1-szerver.md, „Adminok”).
//
// A tulajdonos döntése (2026-10-30): aki a Discordon Próbaidős Admin, Admin vagy FőAdmin rangú (vagy a Discord-szerver
// tulajdonosa), és összekötötte a Steam-fiókját (2026-11-18 óta: /párosítás), az a játékszerveren is admin, a rangjának
// megfelelő jogokkal. A rang levétele után a jog is megszűnik. SteamID-ket nem kell kézzel gyűjteni.
//
// A CS2HUN plugin percenként kérdezi le (GET /cs2-api/<ARENA_LOG_TOKEN>/admins, arenaLogReceiver.js), és ő adja meg,
// illetve veszi el a jogokat; a rangokhoz tartozó jogok a plugin beállításában vannak (AdminRanks).
//
// Minden változás (felvétel, rangváltás, levétel, másik Steam-fiók) bekerül az admin-naplóba: a tulajdonos látja, ki
// melyik Steam-fiókkal kapott játékbeli admint, és hogy az összekötés Steam-belépéssel igazolt-e (/párosítás), vagy még
// a régi, a /stat-tal kézzel beírt (önbevallásos) fajta.
//
// VIP-ek (a tulajdonos döntése, 2026-11-08: „az adminok meg a VIP legyenek külön kiemelve a TAB-on meg mindenhol”): aki a
// Discordon VIP-rangú (VIP_ROLE_ID) és összekötötte a Steam-fiókját, a plugin a TAB-on, a chatben és a belépési üzenetben
// kiemeli. Jogot nem kap; aki admin is, az adminként szerepel.
const { getJsonState, initDatabase, setJsonState } = require('../database');
const {
  ADMIN_LEVEL_ROLE_IDS,
  FOADMIN_ROLE_IDS,
  PROBAIDOS_ADMIN_ROLE_IDS,
  memberHasAnyRole,
} = require('./commandAccess');
const { ensureMemberDirectory } = require('./memberDirectory');
const { VIP_ROLE_ID } = require('./vipReward');
const { isLinkVerified } = require('./steamLinkService');

// A játékbeli teljes jog (Tulajdonos, @css/root) csak a Discord-szerver tulajdonosáé: a Discord „Adminisztrátor”
// jogosultságot más is kaphat (pl. egy FőAdmin rang), ő a rangja szerinti jogot kapja.
function rankOf(member, guild) {
  if (guild?.ownerId && member.id === guild.ownerId) return 'tulajdonos';
  if (memberHasAnyRole(member, FOADMIN_ROLE_IDS)) return 'foadmin';
  if (memberHasAnyRole(member, ADMIN_LEVEL_ROLE_IDS)) return 'admin';
  if (memberHasAnyRole(member, PROBAIDOS_ADMIN_ROLE_IDS)) return 'probaidos';
  return null;
}
const RANK_LABELS = Object.freeze({
  probaidos: 'Próbaidős Admin',
  admin: 'Admin',
  foadmin: 'FőAdmin',
  tulajdonos: 'Tulajdonos',
});
const STEAM_ID64_PATTERN = /^7656\d{13}$/;
const STATE_KEY = 'arena_admins_snapshot';
// Ennyi ideig adja vissza a legutóbbi listát (a plugin percenként kérdez, a Discord-tagokat ritkábban elég nézni).
const CACHE_MS = 30_000;
const MAX_LOG_ENTRIES_PER_REFRESH = 25;

class ArenaAdmins {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.now = options.now ?? (() => Date.now());
    this.cache = null;
    this.cachedAt = 0;
    this.pending = null;
    this.snapshot = null;
    this.ensureDirectory = options.ensureDirectory ?? ensureMemberDirectory;
    this.vipRoleId = options.vipRoleId ?? VIP_ROLE_ID;
    // A legutóbbi sikeres összeállítás VIP-jei (SteamID-k); hibánál ez marad.
    this.vips = [];
  }

  // A VIP-ek SteamID-i (az adminlistával együtt áll össze, ugyanazzal a gyorsítótárral).
  async getVips() {
    await this.getAdmins();
    return this.vips;
  }

  guild() {
    const guilds = this.client?.guilds?.cache;
    if (!guilds) return null;
    return (this.guildId ? guilds.get(this.guildId) : null) ?? guilds.first?.() ?? null;
  }

  // A plugin ezt kapja: [{ steamid, rank }]. Hibánál a legutóbbi ismert listát adja (egy pillanatnyi Discord- vagy
  // adatbázis-hiba miatt ne vesszen el mindenki joga); ha még nincs ilyen, a hibát továbbadja (a plugin ilyenkor nem
  // változtat a meglévő jogokon).
  async getAdmins() {
    if (this.cache && this.now() - this.cachedAt < CACHE_MS) return this.cache;
    if (!this.pending) {
      this.pending = this.refresh()
        .then((admins) => {
          this.cache = admins;
          this.cachedAt = this.now();
          return admins;
        })
        .catch((error) => {
          if (this.cache) {
            console.warn(`1v1 adminok: a lista most nem frissíthető (${error.message}), a legutóbbit adom.`);
            return this.cache;
          }
          throw error;
        })
        .finally(() => {
          this.pending = null;
        });
    }
    return this.pending;
  }

  // A rangot a teljes Discord-taglistából olvassa (memberDirectory: egyszer lekérve, az események naprakészen tartják).
  // Amíg a taglista nem teljes, nem dönt: hibát ad, így senki joga nem vész el egy pillanatnyi Discord-hiba miatt.
  async refresh() {
    const guild = this.guild();
    // Üres lista minden játékbeli adminjogot elvenne: ha a Discord-szerver nem látszik (kiesés, induló bot), az hiba.
    if (!guild) throw new Error('a Discord-szerver most nem érhető el');
    if (!await this.ensureDirectory(guild)) throw new Error('a Discord-taglista még nem teljes');
    const db = await initDatabase();
    const links = await db.all('SELECT discord_id, steam_id64 FROM user_steam_links');
    const admins = [];
    const vips = [];
    const seen = new Set();
    for (const link of links) {
      const discordId = String(link.discord_id ?? '');
      const steamId = String(link.steam_id64 ?? '');
      if (!discordId || !STEAM_ID64_PATTERN.test(steamId) || seen.has(steamId)) continue;
      const member = guild.members?.cache?.get(discordId);
      if (!member || member.user?.bot) continue;
      const rank = rankOf(member, guild);
      if (!rank) {
        if (this.vipRoleId && memberHasAnyRole(member, [this.vipRoleId])) {
          seen.add(steamId);
          vips.push(steamId);
        }
        continue;
      }
      seen.add(steamId);
      admins.push({ steamid: steamId, rank, discordId, name: member.displayName ?? member.user?.username ?? null });
    }
    await this.logChanges(guild, admins);
    this.vips = vips;
    return admins.map(({ steamid, rank }) => ({ steamid, rank }));
  }

  // Az előző állapothoz képest változott adminok az admin-naplóba (felvétel, rangváltás, Steam-csere, levétel). Az
  // állapot az adatbázisban marad, így a bot újraindítása után sem jelenik meg újra mindenki.
  async logChanges(guild, admins) {
    if (!this.snapshot) {
      const stored = await getJsonState(STATE_KEY).catch(() => null);
      this.snapshot = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
    }
    const previous = this.snapshot;
    const next = {};
    for (const admin of admins) next[admin.discordId] = { steamid: admin.steamid, rank: admin.rank };

    const changes = [];
    for (const admin of admins) {
      const before = previous[admin.discordId];
      if (!before) changes.push({ change: 'add', ...admin });
      else if (before.rank !== admin.rank || before.steamid !== admin.steamid) {
        changes.push({ change: 'update', ...admin, previousRank: before.rank, previousSteamId: before.steamid });
      }
    }
    for (const [discordId, before] of Object.entries(previous)) {
      if (!next[discordId]) changes.push({ change: 'remove', discordId, steamid: before.steamid, rank: before.rank });
    }
    if (changes.length === 0) return;

    this.snapshot = next;
    await setJsonState(STATE_KEY, next).catch((error) => {
      console.warn(`1v1 adminok: az állapot mentése nem sikerült: ${error.message}`);
    });
    const logManager = this.client?.logManager;
    if (!logManager) return;
    for (const change of changes.slice(0, MAX_LOG_ENTRIES_PER_REFRESH)) {
      const verified = change.change === 'remove'
        ? null
        // eslint-disable-next-line no-await-in-loop
        : await isLinkVerified(change.discordId, change.steamid).catch(() => null);
      // eslint-disable-next-line no-await-in-loop
      await logManager.log('admin', 'arena_admin', {
        guildId: guild.id,
        targetId: change.discordId,
        metadata: {
          change: change.change,
          rank: RANK_LABELS[change.rank] ?? change.rank,
          previousRank: change.previousRank ? RANK_LABELS[change.previousRank] ?? change.previousRank : null,
          steamId: change.steamid,
          previousSteamId: change.previousSteamId && change.previousSteamId !== change.steamid ? change.previousSteamId : null,
          userTag: change.name ?? null,
          verified,
        },
      }).catch(() => {});
    }
  }
}

module.exports = {
  ArenaAdmins,
  RANK_LABELS,
  rankOf,
};

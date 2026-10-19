// 10 fős sorbaállás (PUG).
//
// Hogyan használják a tagok: a `/pug` paranccsal bárki nyit egy lobbyt (a kártya a parancs csatornájába, vagy ha a
// PUG_CHANNEL_ID be van állítva, oda kerül). A többiek a kártya „Csatlakozom” gombjával állnak be. 10 főnél a bot két
// kiegyensúlyozott csapatot rak össze (pugRating.js: Faceit ELO, ha a tag összekötötte a Steam-fiókját, különben a
// rangválasztóban beállított rang alapján becsült érték), a két kapitány (a csapat legerősebbje) a kártya gombjaival
// felváltva tilt a pályákból, amíg egy marad, és mindkét csapat saját, privát hangszobát kap (a hangban ülő játékosokat a
// bot át is rakja). A meccs után a „Meccs vége” gomb zárja le, ekkor a bot törli a hangszobákat.
//
// Szabályok: egy tag egyszerre egy aktív lobbyban lehet; a nyitott lobby 60 perc után lejár, ha addig nem telik meg (minden
// beállás frissíti); a tiltásra 40 másodperce van a kapitánynak, utána a bot tilt véletlenszerűen; ha a két hangszoba 15
// percig üres, vagy a csapatok összeállása óta 4 óra eltelt, a meccs magától lezárul. A szervező és az adminisztrátorok a
// „Lezárás” gombbal bármikor lezárhatják a lobbyt.
//
// Tárolás: a lobbyk a `pug_lobbies`, a játékosok a `pug_players` táblában élnek (újraindítás-biztos): induláskor a takarítás
// folytatja a félbemaradt tiltásokat, és a gombok azonosítója (`pug:<művelet>:<lobby>`) alapján minden gomb tovább működik.
// A lobby részletei (csapatok, kapitányok, tiltások, hangszobák) a `state_json` oszlopban vannak.
const {
  ChannelType,
  EmbedBuilder,
  Events,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
} = require('discord.js');
const { initDatabase, isDatabaseUnavailableError, withTransaction } = require('../database');
const { resolveSuspendedRole } = require('./accountQuarantine');
const { LfgRankDirectory } = require('./lfgRanks');
const { FOADMIN_ROLE_IDS, STAFF_LEVELS, resolveMemberStaffLevel } = require('./commandAccess');
const { balanceTeams, pickCaptain, resolveRating } = require('./pugRating');
const {
  ACTIVE_STATUSES,
  LOBBY_SIZE,
  PREFIX,
  STATUS,
  TEAMS,
  buildConfirmView,
  buildLobbyCard,
  clip,
  remainingMaps,
  teamLabel,
} = require('./pugViews');

const MINUTE_MS = 60 * 1000;
const SWEEP_INTERVAL_MS = MINUTE_MS;
const OPEN_LIFETIME_MS = 60 * MINUTE_MS;
const VETO_TURN_MS = 40 * 1000;
const ROOMS_EMPTY_FINISH_MS = 15 * MINUTE_MS;
const MATCH_MAX_MS = 4 * 60 * MINUTE_MS;
const CREATE_COOLDOWN_MS = 2 * MINUTE_MS;
const MAX_OPEN_LOBBIES = 3;
const FACEIT_LOOKUP_TIMEOUT_MS = 2000;
const ROOM_ALERT_COOLDOWN_MS = 15 * MINUTE_MS;
const ROOM_DELETE_RETRY_MS = 24 * 60 * MINUTE_MS;
const TEAM_SIZE = LOBBY_SIZE / 2;
// A pályák alapból a CS2 Active Duty pályái (2026. júliustól: a Cache váltotta az Overpasst). A PUG_MAP_POOL változóval
// felülírható, vesszővel elválasztva (2–10 pálya), pl. PUG_MAP_POOL=Ancient,Anubis,Dust II,Inferno,Mirage,Nuke,Train
const DEFAULT_MAP_POOL = ['Ancient', 'Anubis', 'Cache', 'Dust II', 'Inferno', 'Mirage', 'Nuke'];

function logError(scope, error) {
  // Adatbázis-kiesésnél (pl. a rendszeres takarításnál) az adatbázis-modul egyszer, összesítve jelez.
  if (isDatabaseUnavailableError(error)) return;
  console.error(`PUG: ${scope}: ${error?.message ?? error}`);
}

// Az interakció már nem válaszolható (lejárt a 3 másodperc / a token): ilyenkor nincs mit tenni, és nem is hiba.
function isStaleInteraction(error) {
  const code = Number(error?.code ?? error?.rawError?.code ?? 0);
  if (code === 10062 || code === 40060) return true;
  const message = String(error?.message ?? '').toLowerCase();
  return message.includes('unknown interaction') || message.includes('already been acknowledged') || message.includes('invalid webhook token');
}

function parseSnowflake(value) {
  const text = String(value ?? '').trim();
  return /^\d{17,20}$/.test(text) ? text : null;
}

// „Ancient, Anubis,Dust II” -> ['Ancient', 'Anubis', 'Dust II']. Érvénytelen (2-nél kevesebb vagy 10-nél több pálya): null.
function parseMapPool(raw) {
  if (raw == null || String(raw).trim() === '') return null;
  const seen = new Set();
  const maps = [];
  for (const part of String(raw).split(/[,;\n]/)) {
    const name = part.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    maps.push(name);
  }
  return maps.length >= 2 && maps.length <= 10 ? maps : null;
}

function parseState(raw) {
  try {
    const value = JSON.parse(String(raw ?? '{}'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function toPlayer(row) {
  return {
    userId: String(row.user_id),
    name: row.display_name ?? null,
    rating: Number(row.rating),
    source: row.rating_source,
    label: row.rating_label ?? null,
    team: row.team ?? null,
    joinedAt: Number(row.joined_at),
  };
}

function toLobby(row, playerRows) {
  if (!row) return null;
  return {
    id: Number(row.id),
    guildId: String(row.guild_id),
    channelId: String(row.channel_id),
    messageId: row.message_id ? String(row.message_id) : null,
    creatorId: String(row.creator_id),
    status: row.status,
    state: parseState(row.state_json),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    expiresAt: Number(row.expires_at),
    closedAt: row.closed_at == null ? null : Number(row.closed_at),
    players: playerRows.map(toPlayer),
  };
}

function lobbyRef(lobby) {
  return lobby.messageId
    ? `[PUG #${lobby.id}](https://discord.com/channels/${lobby.guildId}/${lobby.channelId}/${lobby.messageId})`
    : `PUG #${lobby.id}`;
}

function formatWait(ms) {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return `${seconds} másodperc`;
  return `${Math.ceil(seconds / 60)} perc`;
}

class PugManager {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.getDb = options.getDb ?? initDatabase;
    this.withTransaction = options.withTransaction ?? withTransaction;
    this.ranks = options.rankDirectory ?? new LfgRankDirectory(client);
    this.verifyFaceit = options.verifyFaceit ?? defaultVerifyFaceit;
    this.random = options.random ?? Math.random;
    this.sweepIntervalMs = options.sweepIntervalMs ?? SWEEP_INTERVAL_MS;
    this.vetoTurnMs = options.vetoTurnMs ?? VETO_TURN_MS;
    this.getAlertChannelId = options.getAlertChannelId ?? (() => null);
    const envPool = parseMapPool(process.env.PUG_MAP_POOL);
    if (process.env.PUG_MAP_POOL && !envPool) {
      console.warn('PUG: a PUG_MAP_POOL érvénytelen (2–10 pálya kell, vesszővel elválasztva), az alap pályalista marad.');
    }
    this.mapPool = options.mapPool ?? envPool ?? DEFAULT_MAP_POOL;
    this.channelId = options.channelId ?? parseSnowflake(process.env.PUG_CHANNEL_ID);
    this.voiceCategoryId = options.voiceCategoryId ?? parseSnowflake(process.env.PUG_VOICE_CATEGORY_ID);
    this.sweepTimer = null;
    this.sweeping = false;
    this.lobbyLocks = new Map();
    this.userLocks = new Map();
    this.vetoTimers = new Map();
    // A kártyák, amelyek frissítését a Discord nem fogadta el: a takarítás újra megpróbálja.
    this.staleCards = new Set();
    this.listeners = [];
    this.lastRoomAlertAt = 0;
    this.stopped = false;
  }

  // --- Életciklus ---

  async init() {
    this.stopped = false;
    this.registerListeners();
    // Az indulási takarítás folytatja a félbemaradt tiltásokat (újraindítás után), lezárja a közben lejárt lobbykat, és minden
    // aktív kártyát egyszer frissít (a leállás előtt elmaradt frissítés, vagy a leállás alatt törölt kártya így kiderül).
    await this.sweep({ refreshCards: true }).catch((error) => logError('indulási takarítás sikertelen', error));
    this.sweepTimer = setInterval(() => {
      this.sweep().catch((error) => logError('takarítás sikertelen', error));
    }, this.sweepIntervalMs);
    this.sweepTimer.unref?.();
  }

  stop() {
    // Leállítás után (SIGTERM / SIGINT) a még futó műveletek nem indítanak új időzítőt, és a takarítás sem fut.
    this.stopped = true;
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
    for (const timer of this.vetoTimers.values()) clearTimeout(timer);
    this.vetoTimers.clear();
    for (const [event, handler] of this.listeners) this.client.off?.(event, handler);
    this.listeners = [];
  }

  registerListeners() {
    if (typeof this.client.on !== 'function' || this.listeners.length) return;
    const on = (event, handler) => {
      this.client.on(event, handler);
      this.listeners.push([event, handler]);
    };
    on(Events.MessageDelete, (message) => this.handleMessageDelete(message).catch((error) => logError('törölt kártya kezelése', error)));
    // Csoportos törlés (pl. az adminisztrátori takarítás) is törölheti a kártyát: erről csak ez az esemény szól.
    on(Events.MessageBulkDelete, (messages) => {
      for (const message of messages?.values?.() ?? []) {
        this.handleMessageDelete(message).catch((error) => logError('törölt kártya kezelése', error));
      }
    });
    on(Events.GuildMemberRemove, (member) => this.handleMemberRemove(member).catch((error) => logError('kilépő tag kezelése', error)));
  }

  // --- Adatbázis ---

  async getLobby(lobbyId) {
    if (!Number.isInteger(lobbyId) || lobbyId <= 0) return null;
    const db = await this.getDb();
    const row = await db.get('SELECT * FROM pug_lobbies WHERE id = ?', lobbyId);
    if (!row) return null;
    const players = await db.all('SELECT * FROM pug_players WHERE lobby_id = ? ORDER BY joined_at ASC, user_id ASC', lobbyId);
    return toLobby(row, players);
  }

  // Csak az adott szerver lobbyja (a gombok azonosítója szerverfüggetlen).
  async getLobbyIn(guildId, lobbyId) {
    const lobby = await this.getLobby(lobbyId);
    return lobby && (!guildId || lobby.guildId === String(guildId)) ? lobby : null;
  }

  async saveLobby(lobby) {
    const db = await this.getDb();
    lobby.updatedAt = Date.now();
    await db.run(
      `UPDATE pug_lobbies
       SET message_id = ?, creator_id = ?, status = ?, state_json = ?, updated_at = ?, expires_at = ?, closed_at = ?
       WHERE id = ?`,
      lobby.messageId,
      lobby.creatorId,
      lobby.status,
      JSON.stringify(lobby.state),
      lobby.updatedAt,
      lobby.expiresAt,
      lobby.closedAt,
      lobby.id,
    );
  }

  async insertPlayer(lobby, player) {
    const db = await this.getDb();
    await db.run(
      `INSERT INTO pug_players
         (lobby_id, user_id, guild_id, display_name, rating, rating_source, rating_label, team, joined_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      lobby.id,
      player.userId,
      lobby.guildId,
      player.name,
      player.rating,
      player.source,
      player.label,
      null,
      player.joinedAt,
    );
  }

  // A tag aktív (nyitott, tiltás alatti vagy folyamatban lévő) lobbyja, vagy null.
  async activeLobbyOf(guildId, userId) {
    const db = await this.getDb();
    const row = await db.get(
      `SELECT l.id AS id FROM pug_players p JOIN pug_lobbies l ON l.id = p.lobby_id
       WHERE p.guild_id = ? AND p.user_id = ? AND l.status IN (?, ?, ?)
       ORDER BY l.id DESC LIMIT 1`,
      guildId,
      userId,
      ...ACTIVE_STATUSES,
    );
    return row ? this.getLobby(Number(row.id)) : null;
  }

  async withLock(map, key, task) {
    const previous = map.get(key) ?? Promise.resolve();
    const run = previous.catch(() => {}).then(task);
    const tail = run.catch(() => {});
    map.set(key, tail);
    try {
      return await run;
    } finally {
      if (map.get(key) === tail) map.delete(key);
    }
  }

  withLobbyLock(lobbyId, task) {
    return this.withLock(this.lobbyLocks, lobbyId, task);
  }

  withUserLock(userId, task) {
    return this.withLock(this.userLocks, userId, task);
  }

  // --- Tagok ---

  async memberOf(interaction) {
    if (interaction.member?.roles?.cache) return interaction.member;
    return interaction.guild?.members?.fetch?.(interaction.user.id).catch(() => null) ?? null;
  }

  async checkEligibility(member, guild) {
    if (!member) return 'Nem találom a tagságodat, próbáld újra.';
    const timeoutUntil = Number(member.communicationDisabledUntilTimestamp ?? 0);
    if (timeoutUntil > Date.now()) return 'Timeout alatt nem állhatsz be PUG-ba.';
    const suspended = await resolveSuspendedRole(guild).catch(() => null);
    if (suspended && member.roles?.cache?.has(suspended.id)) {
      return 'A fiókod felfüggesztett állapotban van, ezért most nem állhatsz be PUG-ba. Nyiss ticketet, ha ez tévedés.';
    }
    return null;
  }

  // Adminisztrátor a bot szintjei szerint (Próbaidős Admin és följebb) vagy a Discord jogai szerint.
  isStaff(interaction) {
    const permissions = interaction.memberPermissions;
    if (permissions?.has?.(PermissionFlagsBits.ManageMessages) || permissions?.has?.(PermissionFlagsBits.ModerateMembers)) return true;
    return interaction.member ? resolveMemberStaffLevel(interaction.member) >= STAFF_LEVELS.PROBAIDOS_ADMIN : false;
  }

  async lookupFaceit(userId) {
    try {
      return await Promise.race([
        this.verifyFaceit(userId),
        new Promise((resolve) => {
          const timer = setTimeout(() => resolve(null), FACEIT_LOOKUP_TIMEOUT_MS);
          timer.unref?.();
        }),
      ]);
    } catch {
      return null;
    }
  }

  // A játékos értéke a csapatbeosztáshoz (beálláskor egyszer számoljuk, a sorral együtt mentjük).
  async ratePlayer(member, guild, user) {
    const [faceit, directory] = await Promise.all([
      this.lookupFaceit(user.id),
      this.ranks.get(guild, { waitMs: 1000 }).catch(() => null),
    ]);
    const rating = resolveRating({ faceit, member, directory });
    return {
      userId: user.id,
      name: clip(member?.displayName ?? user.globalName ?? user.username ?? user.id, 40),
      rating: rating.rating,
      source: rating.source,
      label: rating.label,
      team: null,
      joinedAt: Date.now(),
    };
  }

  // --- Interakciók ---

  isPugInteraction(interaction) {
    return typeof interaction?.customId === 'string' && interaction.customId.startsWith(PREFIX);
  }

  // Minden gombnyomás ide fut be. Garantált, hogy a tag választ kap: váratlan hiba esetén is érthető üzenetet.
  async handleInteraction(interaction) {
    try {
      await this.route(interaction);
    } catch (error) {
      if (isStaleInteraction(error)) return true;
      logError(`„${interaction.customId ?? 'ismeretlen'}” sikertelen`, error);
      await this.failSoftly(interaction, error);
    }
    return true;
  }

  async failSoftly(interaction, error) {
    const content = isDatabaseUnavailableError(error)
      ? 'Az adatbázis most nem érhető el. Próbáld újra egy perc múlva.'
      : 'Valami félresikerült, a kérésedet nem tudtam teljesíteni. Próbáld újra, és ha ismétlődik, jelezd az adminisztrátoroknak.';
    try {
      await this.respond(interaction, { content, components: [] });
    } catch (inner) {
      if (!isStaleInteraction(inner)) logError('a hibaüzenet küldése sikertelen', inner);
    }
  }

  async route(interaction) {
    const [action, rawId, arg] = interaction.customId.slice(PREFIX.length).split(':');
    const lobbyId = Number(rawId);
    if (!interaction.isButton?.()) {
      await this.respond(interaction, { content: 'Ismeretlen művelet.' });
      return;
    }
    switch (action) {
      case 'join': await this.join(interaction, lobbyId); break;
      case 'leave': await this.leave(interaction, lobbyId); break;
      case 'ban': await this.ban(interaction, lobbyId, Number(arg)); break;
      case 'close': await this.askConfirm(interaction, lobbyId, 'closeok'); break;
      case 'end': await this.askConfirm(interaction, lobbyId, 'endok'); break;
      case 'closeok': await this.close(interaction, lobbyId); break;
      case 'endok': await this.end(interaction, lobbyId); break;
      case 'keep':
        await this.ackUpdate(interaction);
        await this.respond(interaction, { content: 'Rendben, nem változott semmi.', components: [] });
        break;
      default: await this.respond(interaction, { content: 'Ismeretlen művelet.' }); break;
    }
  }

  // Igaz, ha a gombot egy privát (ephemeral) üzeneten nyomták meg (a megerősítésen): a válasz annak a helyén jelenik meg.
  isOnPrivateMessage(interaction) {
    return interaction.message?.flags?.has?.(MessageFlags.Ephemeral) === true;
  }

  async ackUpdate(interaction) {
    await interaction.deferUpdate();
    interaction.__pugAck = 'update';
  }

  async ackReply(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    interaction.__pugAck = 'reply';
  }

  // Privát válasz: a privát üzenet (megerősítés) cseréje a helyén, egyébként új privát üzenet. A nyilvános kártyát soha nem
  // cseréli (azt az editCard frissíti).
  async respond(interaction, payload) {
    const body = { content: '', embeds: [], components: [], ...payload };
    if (interaction.__pugAck === 'reply' || (interaction.__pugAck === 'update' && this.isOnPrivateMessage(interaction))) {
      await interaction.editReply(body);
      return;
    }
    const fresh = { content: body.content, components: body.components, flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) await interaction.followUp(fresh);
    else await interaction.reply(fresh);
  }

  // --- Új lobby (/pug) ---

  async resolveLobbyChannel(guild, fallback) {
    if (!this.channelId) return fallback?.isTextBased?.() ? fallback : null;
    return this.client.channels.cache.get(this.channelId)
      ?? await this.client.channels.fetch(this.channelId).catch(() => null)
      ?? null;
  }

  async create(interaction) {
    const guild = interaction.guild;
    if (!guild) {
      await interaction.reply({ content: 'Ezt csak a szerveren használhatod.', flags: MessageFlags.Ephemeral });
      return;
    }
    await this.ackReply(interaction);
    const member = await this.memberOf(interaction);
    const blocked = await this.checkEligibility(member, guild);
    if (blocked) {
      await this.respond(interaction, { content: blocked });
      return;
    }
    const channel = await this.resolveLobbyChannel(guild, interaction.channel);
    if (!channel?.send) {
      await this.respond(interaction, { content: 'Nem találom a PUG-csatornát. Szólj az adminisztrátoroknak.' });
      return;
    }

    const outcome = await this.withUserLock(interaction.user.id, async () => {
      const active = await this.activeLobbyOf(guild.id, interaction.user.id);
      if (active) {
        return { error: `Már benne vagy egy PUG-ban (${lobbyRef(active)}). Egyszerre csak egy lobbyban lehetsz.` };
      }
      const db = await this.getDb();
      const now = Date.now();
      const recent = await db.get(
        'SELECT MAX(created_at) AS last_created FROM pug_lobbies WHERE guild_id = ? AND creator_id = ?',
        guild.id,
        interaction.user.id,
      );
      const lastCreated = Number(recent?.last_created ?? 0);
      if (lastCreated && now - lastCreated < CREATE_COOLDOWN_MS) {
        return { error: `Új PUG-ot ${formatWait(CREATE_COOLDOWN_MS - (now - lastCreated))} múlva indíthatsz.` };
      }
      const open = await db.all(
        'SELECT id FROM pug_lobbies WHERE guild_id = ? AND status = ? ORDER BY id DESC',
        guild.id,
        STATUS.OPEN,
      );
      if (open.length >= MAX_OPEN_LOBBIES) {
        const newest = await this.getLobby(Number(open[0].id));
        return { error: `Most ${open.length} nyitott PUG is gyűjti a játékosokat, előbb azok teljenek meg. Állj be például ide: ${newest ? lobbyRef(newest) : `PUG #${open[0].id}`}` };
      }

      const player = await this.ratePlayer(member, guild, interaction.user);
      const state = { v: 1, creatorName: player.name, mapPool: [...this.mapPool], bans: [] };
      const insert = await db.run(
        `INSERT INTO pug_lobbies (guild_id, channel_id, creator_id, status, state_json, created_at, updated_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        guild.id,
        channel.id,
        interaction.user.id,
        STATUS.OPEN,
        JSON.stringify(state),
        now,
        now,
        now + OPEN_LIFETIME_MS,
      );
      const lobbyId = Number(insert?.lastID);
      let lobby = null;
      let message = null;
      try {
        if (!Number.isInteger(lobbyId) || lobbyId <= 0) throw new Error('a lobby nem kapott azonosítót');
        await this.insertPlayer({ id: lobbyId, guildId: guild.id }, player);
        lobby = await this.getLobby(lobbyId);
        if (!lobby) throw new Error('a lobby nem olvasható vissza');
        message = await channel.send({ ...buildLobbyCard(lobby), allowedMentions: { parse: [] } });
        lobby.messageId = message.id;
        await this.saveLobby(lobby);
      } catch (error) {
        logError('a lobby kiírása sikertelen', error);
        // A ki nem írt (vagy el nem mentett) lobby nem marad meg: kártya nélkül a gombjai nem működnének, és a tagot is
        // „aktív lobbyban” tartaná.
        await message?.delete?.().catch(() => {});
        if (Number.isInteger(lobbyId) && lobbyId > 0) {
          await db.run('DELETE FROM pug_players WHERE lobby_id = ?', lobbyId).catch(() => {});
          await db.run('DELETE FROM pug_lobbies WHERE id = ?', lobbyId).catch(() => {});
        }
        return { error: 'A lobbyt nem sikerült kiírni. Próbáld újra, és ha ismétlődik, szólj az adminisztrátoroknak.' };
      }
      return { lobby, player };
    });

    if (outcome.error) {
      await this.respond(interaction, { content: outcome.error });
      return;
    }
    await this.respond(interaction, {
      content: `✅ Kész a lobby: ${lobbyRef(outcome.lobby)}. Szólj a többieknek, hogy álljanak be a **Csatlakozom** gombbal!\n${this.ratingNote(outcome.player)}`,
    });
  }

  ratingNote(player) {
    const base = `A csapatbeosztásnál ezzel számolok: **${player.label}** (≈${player.rating.toLocaleString('hu-HU')}).`;
    if (player.source === 'faceit') return base;
    if (player.source === 'default') {
      return `${base}\n💡 Nincs beállított rangod: állítsd be a rangválasztóban, vagy kösd össze a Steam-fiókodat (\`/stat steam:… mentés:True\`) a Faceit ELO-dhoz.`;
    }
    return `${base}\n💡 Ez becslés a rangod alapján. Ha összekötöd a Steam-fiókodat (\`/stat steam:… mentés:True\`), a bot a Faceit ELO-dat használja.`;
  }

  // --- Beállás, kilépés ---

  async join(interaction, lobbyId) {
    await this.ackUpdate(interaction);
    const guild = interaction.guild;
    const user = interaction.user;
    const member = await this.memberOf(interaction);
    const blocked = await this.checkEligibility(member, guild);
    if (blocked) {
      await this.respond(interaction, { content: blocked });
      return;
    }

    const unavailable = (lobby) => {
      if (!lobby) return 'Ez a lobby már nem elérhető.';
      if (lobby.status === STATUS.VETO || lobby.status === STATUS.LIVE) return 'Ez a lobby már megtelt. Indíts újat: `/pug`';
      if (lobby.status !== STATUS.OPEN) return 'Ez a lobby már lezárult. Indíts újat: `/pug`';
      return null;
    };
    const outcome = await this.withUserLock(user.id, async () => {
      const active = await this.activeLobbyOf(guild.id, user.id);
      if (active) {
        return {
          error: active.id === lobbyId
            ? 'Már bent vagy ebben a lobbyban.'
            : `Már benne vagy egy másik PUG-ban (${lobbyRef(active)}). Előbb lépj ki onnan a **Kilépek** gombbal.`,
        };
      }
      // Gyors előszűrés (a lezárt vagy megtelt lobbyra kattintó azonnal választ kap), a végleges ellenőrzés a zár alatt van.
      const early = unavailable(await this.getLobbyIn(interaction.guildId, lobbyId));
      if (early) return { error: early };
      // A Faceit-lekérdezés lassú lehet: a lobby zárolása előtt fut, hogy a többiek beállását ne tartsa fel.
      const player = await this.ratePlayer(member, guild, user);
      return this.withLobbyLock(lobbyId, async () => {
        const lobby = await this.getLobbyIn(interaction.guildId, lobbyId);
        const error = unavailable(lobby);
        if (error) return { error };
        if (Date.now() >= lobby.expiresAt) {
          await this.finishLocked(lobby, STATUS.EXPIRED, { reason: 'expired' });
          return { error: 'Ez a lobby lejárt. Indíts újat: `/pug`' };
        }
        if (lobby.players.some((item) => item.userId === user.id)) return { error: 'Már bent vagy ebben a lobbyban.' };
        if (lobby.players.length >= LOBBY_SIZE) return { error: 'Ez a lobby már megtelt.' };

        player.joinedAt = Date.now();
        await this.insertPlayer(lobby, player);
        lobby.players.push(player);
        lobby.expiresAt = Date.now() + OPEN_LIFETIME_MS;
        if (lobby.players.length >= LOBBY_SIZE) {
          await this.formTeams(lobby, guild);
          return { lobby, player, full: true };
        }
        await this.saveLobby(lobby);
        await this.editCard(lobby);
        return { lobby, player };
      });
    });

    if (outcome.error) {
      await this.respond(interaction, { content: outcome.error });
      return;
    }
    const { lobby, player, full } = outcome;
    if (full) {
      const team = lobby.players.find((item) => item.userId === user.id)?.team;
      await this.respond(interaction, { content: `🎉 Megvan a 10 fő! A ${teamLabel(team)} tagja vagy. Most a kapitányok tiltanak a pályákból.` });
      await this.announceFull(lobby);
      await this.movePlayersToRooms(lobby, guild);
      return;
    }
    await this.respond(interaction, {
      content: `✅ Beálltál (${lobby.players.length}/${LOBBY_SIZE}).\n${this.ratingNote(player)}`,
    });
  }

  async leave(interaction, lobbyId) {
    await this.ackUpdate(interaction);
    const outcome = await this.withUserLock(interaction.user.id, () => this.withLobbyLock(lobbyId, async () => {
      const lobby = await this.getLobbyIn(interaction.guildId, lobbyId);
      if (!lobby || !ACTIVE_STATUSES.includes(lobby.status)) return { error: 'Ez a lobby már lezárult.' };
      if (lobby.status !== STATUS.OPEN) {
        return { error: 'A csapatok már összeálltak, innen nem lehet kilépni. Ha mégsem tudsz játszani, szólj a kapitányodnak.' };
      }
      if (!lobby.players.some((item) => item.userId === interaction.user.id)) return { error: 'Nem vagy bent ebben a lobbyban.' };
      await this.removePlayerLocked(lobby, interaction.user.id);
      return { lobby };
    }));
    await this.respond(interaction, { content: outcome.error ?? `Kiléptél a PUG #${lobbyId} lobbyból.` });
  }

  // Egy játékos eltávolítása a nyitott lobbyból (a zár alatt). Ha senki sem marad, a lobby lezárul. Ha a szervező lép ki, a
  // szervezést (és vele a lezárás jogát) a legrégebben bent lévő játékos veszi át: a kilépett szervező már nem zárhatja le.
  async removePlayerLocked(lobby, userId) {
    const db = await this.getDb();
    await db.run('DELETE FROM pug_players WHERE lobby_id = ? AND user_id = ?', lobby.id, userId);
    lobby.players = lobby.players.filter((item) => item.userId !== userId);
    if (!lobby.players.length) {
      await this.finishLocked(lobby, STATUS.CANCELLED, { reason: 'empty_lobby' });
      return;
    }
    if (lobby.creatorId === userId) {
      lobby.creatorId = lobby.players[0].userId;
      lobby.state.creatorName = lobby.players[0].name;
    }
    await this.saveLobby(lobby);
    await this.editCard(lobby);
  }

  // --- Csapatok és pályatiltás ---

  // 10 főnél (a lobby zárja alatt): csapatbeosztás, kapitányok, a tiltás kezdete, a hangszobák.
  async formTeams(lobby, guild) {
    const split = balanceTeams(lobby.players, this.random);
    const teamOf = new Map();
    for (const player of split.A) teamOf.set(player.userId, 'A');
    for (const player of split.B) teamOf.set(player.userId, 'B');
    for (const player of lobby.players) player.team = teamOf.get(player.userId);
    const captainA = pickCaptain(split.A);
    const captainB = pickCaptain(split.B);
    // Az utolsó (döntő) tiltás mindig a gyengébb csapaté: páratlan számú pályánál (páros számú tiltás) az erősebb kezd,
    // páros számú pályánál a gyengébb. Egyenlő erőnél véletlen.
    let firstBan;
    if (split.sumA === split.sumB) {
      firstBan = this.random() < 0.5 ? 'A' : 'B';
    } else {
      const stronger = split.sumA > split.sumB ? 'A' : 'B';
      const weaker = stronger === 'A' ? 'B' : 'A';
      firstBan = (lobby.state.mapPool ?? []).length % 2 === 1 ? stronger : weaker;
    }
    const now = Date.now();
    lobby.status = STATUS.VETO;
    Object.assign(lobby.state, {
      teams: { A: { captainId: captainA.userId }, B: { captainId: captainB.userId } },
      teamsAt: now,
      firstBan,
      turn: firstBan,
      turnDeadline: now + this.vetoTurnMs,
      bans: [],
      rooms: {},
    });

    const db = await this.getDb();
    await this.withTransaction('PUG csapatbeosztás', async () => {
      for (const player of lobby.players) {
        await db.run('UPDATE pug_players SET team = ? WHERE lobby_id = ? AND user_id = ?', player.team, lobby.id, player.userId);
      }
      await this.saveLobby(lobby);
    });
    // A csapatok már mentve vannak: innen minden hiba csak naplózódik, hogy a 10 játékos értesítése és az átrakás ne maradjon el.
    const roomsCreated = await this.createRooms(lobby, guild);
    try {
      await this.saveLobby(lobby);
    } catch (error) {
      logError(`a hangszobák mentése sikertelen (#${lobby.id})`, error);
      // Az el nem mentett szobákról a bot később nem tudna: inkább most töröljük őket (a meccs hangszoba nélkül megy tovább).
      if (roomsCreated) {
        await this.deleteRooms(lobby);
        lobby.state.rooms = {};
        lobby.state.roomsCreatedAt = null;
        lobby.state.roomsDeletedAt = null;
        lobby.state.roomError = 'a hangszobák nem menthetők';
      }
    }
    await this.editCard(lobby);
    this.scheduleVeto(lobby);
  }

  async ban(interaction, lobbyId, mapIndex) {
    await this.ackUpdate(interaction);
    const outcome = await this.withLobbyLock(lobbyId, async () => {
      const lobby = await this.getLobbyIn(interaction.guildId, lobbyId);
      if (!lobby || lobby.status !== STATUS.VETO) return { error: 'A pályatiltás már véget ért.' };
      const turn = lobby.state.turn;
      const captainId = lobby.state.teams?.[turn]?.captainId;
      if (interaction.user.id !== captainId) {
        const isOtherCaptain = Object.values(lobby.state.teams ?? {}).some((team) => team.captainId === interaction.user.id);
        return {
          error: isOtherCaptain
            ? `Most a ${teamLabel(turn)} kapitánya (<@${captainId}>) tilt, várd meg a sorodat.`
            : `Csak a kapitányok tilthatnak. Most a ${teamLabel(turn)} kapitánya (<@${captainId}>) következik.`,
        };
      }
      const map = lobby.state.mapPool?.[mapIndex];
      if (!map || !remainingMaps(lobby).includes(map)) return { error: 'Ez a pálya már ki van tiltva.' };
      await this.applyBan(lobby, map, { byUserId: interaction.user.id });
      return { lobby, map };
    });
    if (outcome.error) {
      await this.respond(interaction, { content: outcome.error });
      return;
    }
    if (outcome.lobby.status === STATUS.LIVE) await this.announceLive(outcome.lobby);
  }

  // Egy tiltás rögzítése (a zár alatt). Ha egy pálya marad, az a meccs pályája, és indul a meccs.
  async applyBan(lobby, map, { byUserId = null } = {}) {
    const now = Date.now();
    lobby.state.bans = [...(lobby.state.bans ?? []), { map, team: lobby.state.turn, byUserId, auto: !byUserId, at: now }];
    const remaining = remainingMaps(lobby);
    if (remaining.length <= 1) {
      lobby.status = STATUS.LIVE;
      lobby.state.map = remaining[0] ?? map;
      lobby.state.liveAt = now;
      lobby.state.turn = null;
      lobby.state.turnDeadline = null;
    } else {
      lobby.state.turn = lobby.state.turn === 'A' ? 'B' : 'A';
      lobby.state.turnDeadline = now + this.vetoTurnMs;
    }
    await this.saveLobby(lobby);
    await this.editCard(lobby);
    this.scheduleVeto(lobby);
  }

  scheduleVeto(lobby) {
    const existing = this.vetoTimers.get(lobby.id);
    if (existing) clearTimeout(existing);
    this.vetoTimers.delete(lobby.id);
    if (this.stopped || lobby.status !== STATUS.VETO || !lobby.state.turnDeadline) return;
    const delay = Math.max(0, Number(lobby.state.turnDeadline) - Date.now()) + 250;
    const timer = setTimeout(() => {
      this.vetoTimers.delete(lobby.id);
      this.autoBan(lobby.id).catch((error) => logError(`az automatikus tiltás sikertelen (#${lobby.id})`, error));
    }, delay);
    timer.unref?.();
    this.vetoTimers.set(lobby.id, timer);
  }

  // Lejárt a kapitány ideje: a bot tilt egy véletlen pályát helyette.
  async autoBan(lobbyId) {
    let live = null;
    await this.withLobbyLock(lobbyId, async () => {
      const lobby = await this.getLobby(lobbyId);
      if (!lobby || lobby.status !== STATUS.VETO) return;
      if (Date.now() < Number(lobby.state.turnDeadline ?? 0)) {
        this.scheduleVeto(lobby);
        return;
      }
      const remaining = remainingMaps(lobby);
      const map = remaining[Math.min(remaining.length - 1, Math.floor(this.random() * remaining.length))];
      await this.applyBan(lobby, map);
      if (lobby.status === STATUS.LIVE) live = lobby;
    });
    if (live) await this.announceLive(live);
  }

  // --- Lezárás ---

  canClose(interaction, lobby) {
    return lobby.creatorId === interaction.user.id || this.isStaff(interaction);
  }

  canEnd(interaction, lobby) {
    const captains = Object.values(lobby.state.teams ?? {}).map((team) => team.captainId);
    return captains.includes(interaction.user.id) || this.canClose(interaction, lobby);
  }

  async askConfirm(interaction, lobbyId, action) {
    await this.ackReply(interaction);
    const lobby = await this.getLobbyIn(interaction.guildId, lobbyId);
    if (!lobby || !ACTIVE_STATUSES.includes(lobby.status)) {
      await this.respond(interaction, { content: 'Ez a lobby már lezárult.' });
      return;
    }
    if (action === 'endok' ? !this.canEnd(interaction, lobby) : !this.canClose(interaction, lobby)) {
      await this.respond(interaction, {
        content: action === 'endok'
          ? 'A meccset a kapitányok, a szervező vagy egy adminisztrátor zárhatja le.'
          : 'A lobbyt a szervező vagy egy adminisztrátor zárhatja le.',
      });
      return;
    }
    await this.respond(interaction, buildConfirmView(lobby, action));
  }

  async close(interaction, lobbyId) {
    await this.ackUpdate(interaction);
    const outcome = await this.withLobbyLock(lobbyId, async () => {
      const lobby = await this.getLobbyIn(interaction.guildId, lobbyId);
      if (!lobby || !ACTIVE_STATUSES.includes(lobby.status)) return { error: 'Ez a lobby már lezárult.' };
      if (!this.canClose(interaction, lobby)) return { error: 'A lobbyt a szervező vagy egy adminisztrátor zárhatja le.' };
      await this.finishLocked(lobby, STATUS.CANCELLED, { reason: 'closed', byUserId: interaction.user.id });
      return { lobby };
    });
    await this.respond(interaction, { content: outcome.error ?? `Lezártad a PUG #${lobbyId} lobbyt.`, components: [] });
  }

  async end(interaction, lobbyId) {
    await this.ackUpdate(interaction);
    const outcome = await this.withLobbyLock(lobbyId, async () => {
      const lobby = await this.getLobbyIn(interaction.guildId, lobbyId);
      if (!lobby || !ACTIVE_STATUSES.includes(lobby.status)) return { error: 'Ez a meccs már lezárult.' };
      if (lobby.status !== STATUS.LIVE) return { error: 'A meccs még el sem kezdődött. A lobbyt a **Lezárás** gombbal zárhatod le.' };
      if (!this.canEnd(interaction, lobby)) return { error: 'A meccset a kapitányok, a szervező vagy egy adminisztrátor zárhatja le.' };
      await this.finishLocked(lobby, STATUS.FINISHED, { reason: 'button', byUserId: interaction.user.id });
      return { lobby };
    });
    await this.respond(interaction, { content: outcome.error ?? `🏁 A PUG #${lobbyId} meccs lezárva, a hangszobák törölve. GG!`, components: [] });
  }

  // A lobby lezárása (a zár alatt): a hangszobák törlése, mentés, a kártya végleges állapota.
  async finishLocked(lobby, status, { reason = null, byUserId = null } = {}) {
    lobby.status = status;
    lobby.closedAt = Date.now();
    lobby.state.endReason = reason;
    lobby.state.endedBy = byUserId;
    lobby.state.turn = null;
    lobby.state.turnDeadline = null;
    this.scheduleVeto(lobby);
    await this.deleteRooms(lobby);
    await this.saveLobby(lobby);
    await this.editCard(lobby);
  }

  // --- Kártya és értesítések ---

  async channelOf(lobby) {
    return this.client.channels.cache.get(lobby.channelId)
      ?? await this.client.channels.fetch(lobby.channelId).catch(() => null);
  }

  async editCard(lobby) {
    if (!lobby.messageId) return true;
    const channel = await this.channelOf(lobby);
    if (!channel?.messages?.edit) return true;
    try {
      await channel.messages.edit(lobby.messageId, { ...buildLobbyCard(lobby), allowedMentions: { parse: [] } });
      this.staleCards.delete(lobby.id);
      return true;
    } catch (error) {
      if (Number(error?.code) === 10008) {
        // A kártyát törölték, de erről nem jött esemény (pl. a bot épp nem futott): ugyanúgy kezeljük, mint a törlést. A
        // kezelés a lobby zárját kéri, ezért nem várjuk meg (a hívó épp a zár alatt lehet).
        const messageId = lobby.messageId;
        setImmediate(() => {
          this.handleMessageDelete({ id: messageId }).catch((inner) => logError('törölt kártya kezelése', inner));
        });
        return true;
      }
      if (!this.staleCards.has(lobby.id)) logError(`a kártya frissítése sikertelen (#${lobby.id})`, error);
      this.staleCards.add(lobby.id);
      return false;
    }
  }

  async announceFull(lobby) {
    const channel = await this.channelOf(lobby);
    if (!channel?.send) return;
    const ids = lobby.players.map((player) => player.userId);
    const rooms = lobby.state.rooms ?? {};
    const roomText = rooms.A && rooms.B ? `\n🔊 ${TEAMS.A.emoji} <#${rooms.A}> · ${TEAMS.B.emoji} <#${rooms.B}>` : '';
    await channel.send({
      content: [
        `🔔 **Megvan a 10 fő a PUG #${lobby.id} meccshez!** ${ids.map((id) => `<@${id}>`).join(' ')}`,
        `Kapitányok: ${TEAMS.A.emoji} <@${lobby.state.teams.A.captainId}> · ${TEAMS.B.emoji} <@${lobby.state.teams.B.captainId}>. A pályatiltás a lobby kártyáján megy.${roomText}`,
      ].join('\n'),
      allowedMentions: { users: ids },
      ...(lobby.messageId ? { reply: { messageReference: lobby.messageId, failIfNotExists: false } } : {}),
    }).catch((error) => logError(`a megtelt lobby jelzése sikertelen (#${lobby.id})`, error));
  }

  async announceLive(lobby) {
    const channel = await this.channelOf(lobby);
    if (!channel?.send) return;
    await channel.send({
      content: `🗺️ **PUG #${lobby.id}**: a pálya **${lobby.state.map}**. Jó játékot!`,
      allowedMentions: { parse: [] },
      ...(lobby.messageId ? { reply: { messageReference: lobby.messageId, failIfNotExists: false } } : {}),
    }).catch((error) => logError(`a pálya kihirdetése sikertelen (#${lobby.id})`, error));
  }

  // --- Hangszobák ---

  roomPermissions(lobby, guild, team) {
    const allow = [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.Connect,
      PermissionFlagsBits.Speak,
      PermissionFlagsBits.Stream,
      PermissionFlagsBits.UseVAD,
    ];
    // A típus megadásával a discord.js nem keresi a tagot a gyorsítótárban (újraindítás után még hiányozhat onnan).
    return [
      { id: guild.roles.everyone.id, type: OverwriteType.Role, deny: [PermissionFlagsBits.Connect] },
      ...lobby.players.filter((player) => player.team === team).map((player) => ({ id: player.userId, type: OverwriteType.Member, allow })),
    ];
  }

  // Az @everyone-től meg van tagadva a belépés a szobába?
  isRoomPrivate(room, guild) {
    const deny = room?.permissionOverwrites?.cache?.get?.(guild.roles.everyone.id)?.deny;
    if (!deny) return false;
    if (typeof deny.has === 'function') return deny.has(PermissionFlagsBits.Connect);
    return Array.isArray(deny) && deny.includes(PermissionFlagsBits.Connect);
  }

  // A két csapat privát hangszobája. Nyilvános tartalék-szobát szándékosan nem nyitunk (a másik csapat hallgatózhatna):
  // ha a privát szoba nem jön létre, a meccs hangszoba nélkül megy tovább, és az adminisztrátorok értesülnek.
  async createRooms(lobby, guild) {
    const cardChannel = this.client.channels.cache.get(lobby.channelId) ?? guild.channels.cache.get(lobby.channelId);
    // Szálban (vagy fórum-bejegyzésben) a szál szülője szöveges csatorna, nem kategória: annak a kategóriája kell.
    const base = cardChannel?.isThread?.() ? cardChannel.parent : cardChannel;
    const parent = this.voiceCategoryId ?? base?.parentId ?? undefined;
    const created = [];
    try {
      for (const team of ['A', 'B']) {
        const captain = lobby.players.find((player) => player.userId === lobby.state.teams[team].captainId);
        const room = await guild.channels.create({
          name: clip(`${TEAMS[team].emoji} PUG #${lobby.id} · ${captain?.name ?? TEAMS[team].name} csapata`, 100),
          type: ChannelType.GuildVoice,
          parent,
          userLimit: TEAM_SIZE,
          permissionOverwrites: this.roomPermissions(lobby, guild, team),
          reason: `PUG #${lobby.id}`,
        });
        if (!room) throw new Error('a Discord nem adott vissza szobát');
        created.push(room);
        if (!this.isRoomPrivate(room, guild)) throw new Error('a létrehozott szoba nem privát (az @everyone beléphetne)');
        lobby.state.rooms = { ...(lobby.state.rooms ?? {}), [team]: room.id };
      }
    } catch (error) {
      for (const room of created) await room.delete?.(`PUG #${lobby.id}: a hangszobák nem jöttek létre`).catch(() => {});
      lobby.state.rooms = {};
      lobby.state.roomError = String(error?.message ?? error).slice(0, 200);
      await this.reportRoomFailure(lobby, lobby.state.roomError);
      return false;
    }
    lobby.state.roomsCreatedAt = Date.now();
    lobby.state.roomsEmptySince = null;
    lobby.state.roomError = null;
    return true;
  }

  // A hangban ülő játékosok átrakása a csapatuk szobájába (ha a bot nem teheti meg, csendben kimarad).
  async movePlayersToRooms(lobby, guild) {
    const rooms = lobby.state.rooms ?? {};
    await Promise.allSettled(lobby.players.map(async (player) => {
      const target = rooms[player.team];
      const member = guild.members?.cache?.get(player.userId);
      if (!target || !member?.voice?.channelId || member.voice.channelId === target) return;
      await member.voice.setChannel(target, `PUG #${lobby.id}`);
    }));
  }

  // A csapatok hangszobáinak törlése. Amit most nem sikerült törölni (Discord-hiba, a szerver épp nem elérhető), az a
  // `roomsPending` listán marad, és a takarítás újra megpróbálja; a már nem létező szoba töröltnek számít. Igaz, ha nem maradt szoba.
  async deleteRooms(lobby) {
    if (lobby.state.roomsDeletedAt) return true;
    const ids = lobby.state.roomsPending ?? Object.values(lobby.state.rooms ?? {}).filter(Boolean);
    if (!ids.length) return true;
    const guild = this.client.guilds.cache.get(lobby.guildId);
    const left = [];
    for (const id of ids) {
      if (!guild) {
        left.push(id);
        continue;
      }
      let channel = guild.channels.cache.get(id) ?? null;
      if (!channel) {
        try {
          channel = await guild.channels.fetch(id);
        } catch (error) {
          if (Number(error?.code) !== 10003) left.push(id);
          continue;
        }
      }
      if (!channel) continue;
      try {
        await channel.delete(`PUG #${lobby.id} vége`);
      } catch (error) {
        if (Number(error?.code) === 10003) continue;
        left.push(id);
        logError(`a hangszoba törlése sikertelen (#${lobby.id})`, error);
      }
    }
    if (left.length) {
      lobby.state.roomsPending = left;
      return false;
    }
    delete lobby.state.roomsPending;
    lobby.state.roomsDeletedAt = Date.now();
    return true;
  }

  async roomsOccupied(lobby, guild) {
    for (const id of Object.values(lobby.state.rooms ?? {}).filter(Boolean)) {
      const channel = guild.channels.cache.get(id) ?? await guild.channels.fetch(id).catch(() => null);
      if ((channel?.members?.size ?? 0) > 0) return true;
    }
    return false;
  }

  async reportRoomFailure(lobby, detail) {
    logError(`a hangszobák nem jöttek létre (#${lobby.id})`, new Error(detail));
    const now = Date.now();
    if (now - this.lastRoomAlertAt < ROOM_ALERT_COOLDOWN_MS) return;
    this.lastRoomAlertAt = now;
    const channelId = this.getAlertChannelId?.();
    if (!channelId) return;
    const channel = this.client.channels.cache.get(channelId) ?? await this.client.channels.fetch(channelId).catch(() => null);
    if (!channel?.send) return;
    const roles = [...FOADMIN_ROLE_IDS];
    await channel.send({
      content: `⚠️ **PUG: nem nyíltak meg a csapatok hangszobái** ${roles.map((id) => `<@&${id}>`).join(' ')}`.trim(),
      embeds: [new EmbedBuilder()
        .setColor(0xf59e0b)
        .setTitle('A PUG csapatainak privát hangszobái nem jöttek létre')
        .setDescription([
          `Lobby: PUG #${lobby.id} · szervező: <@${lobby.creatorId}>`,
          `Ok: ${detail}`,
          'A meccs hangszoba nélkül megy tovább. Javítsd a bot jogait (Csatornák kezelése, Szerepkörök kezelése, Tagok áthelyezése).',
        ].join('\n'))
        .setTimestamp(new Date(now))],
      allowedMentions: { parse: [], roles },
    }).catch(() => {});
  }

  // --- Események ---

  async handleMessageDelete(message) {
    if (!message?.id) return;
    const db = await this.getDb();
    const row = await db.get(
      'SELECT id FROM pug_lobbies WHERE message_id = ? AND status IN (?, ?, ?)',
      String(message.id),
      ...ACTIVE_STATUSES,
    );
    if (!row) return;
    await this.withLobbyLock(Number(row.id), async () => {
      const lobby = await this.getLobby(Number(row.id));
      if (!lobby || lobby.messageId !== String(message.id) || !ACTIVE_STATUSES.includes(lobby.status)) return;
      if (lobby.status !== STATUS.OPEN) {
        // Tiltás vagy meccs közben a kártya nélkül nem lehetne tovább tiltani vagy lezárni: újra kitesszük.
        const channel = await this.channelOf(lobby);
        const fresh = await channel?.send?.({ ...buildLobbyCard(lobby), allowedMentions: { parse: [] } }).catch(() => null);
        if (fresh) {
          lobby.messageId = fresh.id;
          await this.saveLobby(lobby);
          return;
        }
      }
      lobby.messageId = null;
      await this.finishLocked(lobby, STATUS.CANCELLED, { reason: 'message_deleted' });
    });
  }

  // A szervert elhagyó tag lekerül a nyitott lobbyból (a már összeállt csapatokat nem bontjuk meg).
  async handleMemberRemove(member) {
    if (!member?.id || !member.guild) return;
    const db = await this.getDb();
    const rows = await db.all(
      `SELECT l.id AS id FROM pug_players p JOIN pug_lobbies l ON l.id = p.lobby_id
       WHERE p.guild_id = ? AND p.user_id = ? AND l.status = ?`,
      member.guild.id,
      member.id,
      STATUS.OPEN,
    );
    for (const row of rows) {
      await this.withLobbyLock(Number(row.id), async () => {
        const lobby = await this.getLobby(Number(row.id));
        if (!lobby || lobby.status !== STATUS.OPEN || !lobby.players.some((item) => item.userId === member.id)) return;
        await this.removePlayerLocked(lobby, member.id);
      });
    }
  }

  // --- Időzített takarítás ---

  async sweep({ refreshCards = false } = {}) {
    if (this.sweeping || this.stopped) return;
    this.sweeping = true;
    try {
      const db = await this.getDb();
      const rows = await db.all('SELECT id FROM pug_lobbies WHERE status IN (?, ?, ?)', ...ACTIVE_STATUSES);
      for (const row of rows) {
        await this.sweepLobby(Number(row.id), { refreshCard: refreshCards }).catch((error) => logError(`a lobby takarítása sikertelen (#${row.id})`, error));
      }
      // Lezárt lobbyk hangszobái, amelyeket a lezáráskor nem sikerült törölni (legfeljebb egy napig próbálkozunk).
      const pending = await db.all(
        'SELECT id FROM pug_lobbies WHERE status IN (?, ?, ?) AND closed_at >= ? AND state_json LIKE ?',
        STATUS.FINISHED,
        STATUS.CANCELLED,
        STATUS.EXPIRED,
        Date.now() - ROOM_DELETE_RETRY_MS,
        '%"roomsPending"%',
      );
      for (const row of pending) {
        await this.withLobbyLock(Number(row.id), async () => {
          const lobby = await this.getLobby(Number(row.id));
          if (!lobby?.state.roomsPending || ACTIVE_STATUSES.includes(lobby.status)) return;
          await this.deleteRooms(lobby);
          await this.saveLobby(lobby);
        }).catch((error) => logError(`a hangszobák törlésének újrapróbálása sikertelen (#${row.id})`, error));
      }
      // Lezárt lobby el nem fogadott kártyája: még egyszer megpróbáljuk a végleges állapotot kitenni, utána feladjuk.
      const activeIds = new Set(rows.map((row) => Number(row.id)));
      for (const lobbyId of [...this.staleCards].filter((id) => !activeIds.has(id))) {
        const lobby = await this.getLobby(lobbyId).catch(() => null);
        if (lobby) await this.editCard(lobby);
        this.staleCards.delete(lobbyId);
      }
    } finally {
      this.sweeping = false;
    }
  }

  async sweepLobby(lobbyId, { refreshCard = false } = {}) {
    let live = null;
    let formed = null;
    await this.withLobbyLock(lobbyId, async () => {
      const lobby = await this.getLobby(lobbyId);
      if (!lobby || !ACTIVE_STATUSES.includes(lobby.status)) return;
      const now = Date.now();
      const guild = this.client.guilds.cache.get(lobby.guildId);
      if (lobby.status === STATUS.OPEN) {
        if (lobby.players.length >= LOBBY_SIZE && guild) {
          // Megtelt, de a csapatbeosztás félbemaradt (pl. adatbázis-hiba vagy újraindítás a 10. beálláskor): most pótoljuk.
          await this.formTeams(lobby, guild);
          formed = { lobby, guild };
        } else if (now >= lobby.expiresAt) {
          await this.finishLocked(lobby, STATUS.EXPIRED, { reason: 'expired' });
        } else if (refreshCard || this.staleCards.has(lobby.id)) {
          await this.editCard(lobby);
        }
        return;
      }
      if (now - Number(lobby.state.teamsAt ?? lobby.createdAt) >= MATCH_MAX_MS) {
        await this.finishLocked(lobby, STATUS.FINISHED, { reason: 'timeout' });
        return;
      }
      if (lobby.status === STATUS.VETO) {
        if (now >= Number(lobby.state.turnDeadline ?? 0)) {
          const remaining = remainingMaps(lobby);
          await this.applyBan(lobby, remaining[Math.min(remaining.length - 1, Math.floor(this.random() * remaining.length))]);
          if (lobby.status === STATUS.LIVE) live = lobby;
        } else {
          this.scheduleVeto(lobby);
        }
      }
      if (refreshCard || this.staleCards.has(lobby.id)) await this.editCard(lobby);
      // Üres hangszobák: ha a csapatok 15 percig egyik szobában sincsenek, a meccs véget ért.
      if (!guild || !lobby.state.roomsCreatedAt || lobby.state.roomsDeletedAt) return;
      if (await this.roomsOccupied(lobby, guild)) {
        if (lobby.state.roomsEmptySince) {
          lobby.state.roomsEmptySince = null;
          await this.saveLobby(lobby);
        }
      } else if (!lobby.state.roomsEmptySince) {
        lobby.state.roomsEmptySince = now;
        await this.saveLobby(lobby);
      } else if (now - Number(lobby.state.roomsEmptySince) >= ROOMS_EMPTY_FINISH_MS) {
        await this.finishLocked(lobby, STATUS.FINISHED, { reason: 'empty' });
        live = null;
      }
    });
    if (formed) {
      await this.announceFull(formed.lobby);
      await this.movePlayersToRooms(formed.lobby, formed.guild);
    }
    if (live) await this.announceLive(live);
  }
}

// Alapértelmezett Faceit-lekérdezés: ha a tag összekötötte a Steam-fiókját, és a FACEIT API be van állítva, a valódi ELO-t
// és szintet adja vissza. Bármilyen hiba esetén null (ilyenkor a rangja alapján becsülünk).
async function defaultVerifyFaceit(userId) {
  try {
    const { getFaceitStatsBySteamId, isFaceitConfigured } = require('./faceit');
    if (!isFaceitConfigured()) return null;
    const { getLinkedSteamId } = require('./steamLinkService');
    const steamId = await getLinkedSteamId(userId);
    if (!steamId) return null;
    const stats = await getFaceitStatsBySteamId(steamId);
    const elo = Number(stats?.faceitElo);
    const level = Number(stats?.skillLevel);
    return {
      elo: Number.isFinite(elo) && elo > 0 ? elo : null,
      level: Number.isInteger(level) && level >= 1 && level <= 10 ? level : null,
    };
  } catch {
    return null;
  }
}

module.exports = PugManager;
module.exports.DEFAULT_MAP_POOL = DEFAULT_MAP_POOL;
module.exports.STATUS = STATUS;
module.exports.parseMapPool = parseMapPool;

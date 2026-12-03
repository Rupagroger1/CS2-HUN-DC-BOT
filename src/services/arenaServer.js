// A közösségi CS2 1v1 szerver (aréna) figyelése: percenként lekérdezi a játékszervert (A2S, lásd a2sQuery.js), és
// - egy állandó, magától frissülő állapotkártyát tart fenn a beállított csatornában (ARENA_STATUS_CHANNEL_ID),
// - átadja az állapotot a weboldalnak (websiteSync → cs2hun.hu/1v1).
// (Az /1v1 parancs 2026-11-18-án megszűnt, a tulajdonos kérésére: az állapot, a toplista és a profil a kártyán és a
// cs2hun.hu/1v1 oldalon látszik.)
// Amíg az ARENA_SERVER_ADDRESS nincs megadva, semmit sem kérdez le és nem tesz ki kártyát.
// A szerver beállítása: docs/1v1-szerver.md.
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  escapeMarkdown,
} = require('discord.js');
const { getJsonState, setJsonState, isDatabaseUnavailableError } = require('../database');
const {
  parseServerAddress,
  formatServerAddress,
  queryInfo: defaultQueryInfo,
  queryPlayers: defaultQueryPlayers,
} = require('./a2sQuery');
const { mapLabel } = require('./arenaMapNames');
const { renderArenaStatusCard } = require('./arenaStatusCard');

const DEFAULT_INTERVAL_MS = 60_000;
const MIN_INTERVAL_MS = 20_000;
const FIRST_RUN_DELAY_MS = 15_000;
const QUERY_TIMEOUT_MS = 3000;
// Ennyi egymás utáni sikertelen lekérdezés után számít a szerver offline-nak (egy elveszett UDP-csomag még nem az).
const OFFLINE_AFTER_FAILURES = 2;
// A kártya akkor is frissül ennyi időnként, ha semmi sem változott (a „frissítve” sor ne legyen nagyon régi).
const CARD_REFRESH_MS = 10 * 60_000;
const MAX_LISTED_PLAYERS = 15;
const MAX_NAME_LENGTH = 32;
const DEFAULT_PAGE_URL = 'https://cs2hun.hu/1v1';
// A weboldal 1v1 oldala ezzel a horgonnyal magától megnyitja a Steamet (a Discord link gombja steam:// címet nem fogad el).
const DEFAULT_CONNECT_URL = 'https://cs2hun.hu/1v1#csatlakozas';
const DEFAULT_TITLE = 'CS2 HUN 1v1 Aréna';
// Az állapotkártya képe (2026-12-01, a tulajdonos kérése: „komolyabb, képes, kevesebb emoji”; arenaStatusCard.js).
const CARD_FILE = 'arena-1v1.png';
// A képen a „most a szerveren” lista ennyi nevet ad át (ötöt rajzol, a többiről „…és még N”).
const CARD_PLAYERS = 30;
// A szerveren látott pályák (a weboldal pályalistájához, cs2hun.hu/1v1#palyak). A Workshop-gyűjtemény azonosítója csak a
// játékszerver panelján van, a bot nem ismeri, ezért azt listázzuk, amit a lekérdezések során ténylegesen láttunk futni
// (az app_state táblában, pályaváltáskor mentve). 30 napnál régebben látott pálya kikerül.
const MAP_HISTORY_KEY = 'arena_map_history';
const MAP_HISTORY_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
const MAP_HISTORY_MAX = 60;
const MAP_LIST_MAX = 40;

const COLORS = {
  online: 0x22c55e,
  empty: 0x3b82f6,
  offline: 0xdc2626,
  unknown: 0x64748b,
};

const unix = (ms) => Math.floor(Number(ms) / 1000);

function clip(text, max) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

// Linket vagy meghívót tartalmazó név (ne lehessen a játékosnévvel reklámozni a Discordon).
const LINK_IN_NAME = /(?:https?:\/\/|www\.|discord(?:app)?\s*\.\s*(?:gg|com|io|me)|\.gg\s*\/)/i;
const MASKED_NAME = 'Játékos (link a névben)';
// Vezérlőkarakterek, láthatatlan szóközök és írásirány-váltók.
const INVISIBLE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

// Játékosnév formázás nélkül (pl. a weboldalra): láthatatlan karakterek nélkül, rövidítve, link/meghívó helyett semleges
// szöveggel. Üres névre üres szöveg.
function plainPlayerName(name) {
  const text = String(name ?? '').replace(INVISIBLE, '').trim();
  if (!text) return '';
  if (LINK_IN_NAME.test(text)) return MASKED_NAME;
  return clip(text, MAX_NAME_LENGTH);
}

// Játékosnév a Discord-kártyára: mint fent, és a Discord-formázás kikapcsolva.
function cleanName(name) {
  const text = plainPlayerName(String(name ?? '').replace(/`/g, "'"));
  if (!text || text === MASKED_NAME) return text;
  return escapeMarkdown(text);
}

// Egy toplistás játékos neve: az összekötött tag Discord-említéssel (nem pingel), a többiek a játékbeli nevükkel.
function playerLabel(player) {
  if (player?.discordId) return `<@${player.discordId}>`;
  return cleanName(player?.name) || 'Névtelen játékos';
}

function formatDuration(seconds) {
  const minutes = Math.floor(Math.max(0, Number(seconds) || 0) / 60);
  if (minutes < 1) return 'most jött';
  if (minutes < 60) return `${minutes} perce`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} ó ${rest} p` : `${hours} órája`;
}

// Létszám a foglalt helyekkel: a szerver a nyilvános helyek számát mutatja maximumnak (sv_visiblemaxplayers), a VIP-ek és
// az adminok e fölött, foglalt helyen is beléphetnek. Ilyenkor nem „21 / 20”, hanem „20 / 20 (+1 foglalt helyen)”.
function formatPlayerCount(humans, maxPlayers) {
  if (!Number.isFinite(humans) || !Number.isFinite(maxPlayers)) return '– / –';
  if (maxPlayers > 0 && humans > maxPlayers) return `${maxPlayers} / ${maxPlayers} (+${humans - maxPlayers} foglalt helyen)`;
  return `${humans} / ${maxPlayers}`;
}

// A pálya belső neve a Workshop-útvonal nélkül, kisbetűvel (ez a pályalista kulcsa).
function mapKey(raw) {
  const name = String(raw ?? '').trim().toLowerCase().split('/').pop();
  return /^[a-z0-9_.-]{1,64}$/.test(name) ? name : null;
}

function httpsUrl(value, fallback) {
  try {
    const url = new URL(String(value ?? '').trim());
    return url.protocol === 'https:' ? url.toString() : fallback;
  } catch {
    return fallback;
  }
}

function parseInterval(value) {
  const number = Number.parseInt(value ?? '', 10);
  return Number.isFinite(number) ? Math.max(MIN_INTERVAL_MS, number) : DEFAULT_INTERVAL_MS;
}

class ArenaServerService {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.rawAddress = String(options.address ?? '').trim();
    this.address = parseServerAddress(this.rawAddress);
    this.statusChannelId = /^\d{5,25}$/.test(String(options.statusChannelId ?? '').trim())
      ? String(options.statusChannelId).trim()
      : null;
    this.intervalMs = parseInterval(options.intervalMs);
    this.pageUrl = httpsUrl(options.pageUrl, DEFAULT_PAGE_URL);
    this.connectUrl = httpsUrl(options.connectUrl, DEFAULT_CONNECT_URL);
    this.title = clip(String(options.title ?? '').trim() || DEFAULT_TITLE, 80);
    this.queryInfo = options.queryInfo ?? defaultQueryInfo;
    this.queryPlayers = options.queryPlayers ?? defaultQueryPlayers;
    // Az ELO-toplista (arenaRatings.js): a kártyán a legjobb 3 játékos.
    this.ratings = options.ratings ?? null;
    this.topThree = [];
    this.now = options.now ?? (() => Date.now());
    this.timer = null;
    this.firstRunTimer = null;
    this.inflight = null;
    this.cardInflight = null;
    this.failures = 0;
    this.lastCardKey = null;
    this.lastCardAt = 0;
    this.cardWarned = false;
    // A látott pályák (mapKey → { firstSeenAt, lastSeenAt }); null, amíg az adatbázisból be nem töltöttük.
    this.mapHistory = null;
    this.mapHistoryLoading = null;
    this.currentMapKey = null;
    this.mapHistoryWarned = false;
    this.mapNoting = null;
    this.status = {
      state: 'unknown',
      info: null,
      players: [],
      checkedAt: null,
      lastOnlineAt: null,
      error: null,
    };
  }

  get configured() {
    return Boolean(this.address);
  }

  get displayAddress() {
    return this.address ? formatServerAddress(this.address) : null;
  }

  init() {
    if (this.timer || this.firstRunTimer) return;
    if (!this.configured) {
      const reason = this.rawAddress ? `érvénytelen ARENA_SERVER_ADDRESS (${clip(this.rawAddress, 60)})` : 'nincs megadva ARENA_SERVER_ADDRESS';
      console.log(`1v1 szerver: kikapcsolva (${reason}).`);
      return;
    }
    const card = this.statusChannelId ? `állapotkártya: <#${this.statusChannelId}>` : 'állapotkártya nélkül (nincs ARENA_STATUS_CHANNEL_ID)';
    console.log(`1v1 szerver: figyelés bekapcsolva (${this.displayAddress}, ${Math.round(this.intervalMs / 1000)} mp-enként, ${card}).`);
    this.firstRunTimer = setTimeout(() => {
      this.firstRunTimer = null;
      void this.tick();
      this.timer = setInterval(() => void this.tick(), this.intervalMs);
      this.timer.unref?.();
    }, FIRST_RUN_DELAY_MS);
    this.firstRunTimer.unref?.();
  }

  stop() {
    clearTimeout(this.firstRunTimer);
    clearInterval(this.timer);
    this.firstRunTimer = null;
    this.timer = null;
  }

  async tick() {
    await this.refresh();
    await this.refreshTopThree();
    await this.updateCard().catch((error) => this.noteCardFailure(error));
  }

  // Egy lekérdezés (az egyidejű kérések ugyanazt kapják).
  refresh() {
    if (!this.configured) return Promise.resolve(this.getStatus());
    if (!this.inflight) {
      this.inflight = this.refreshInternal().finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  async refreshInternal() {
    const checkedAt = this.now();
    try {
      const info = await this.queryInfo(this.address, { timeoutMs: QUERY_TIMEOUT_MS });
      // A játékoslista hiánya nem jelenti, hogy a szerver offline: ilyenkor csak a létszám látszik.
      const players = await this.queryPlayers(this.address, { timeoutMs: QUERY_TIMEOUT_MS }).catch(() => null);
      const wasOffline = this.status.state === 'offline';
      this.failures = 0;
      this.status = {
        state: 'online',
        info,
        players: Array.isArray(players) ? players : [],
        playersKnown: Array.isArray(players),
        checkedAt,
        lastOnlineAt: checkedAt,
        error: null,
      };
      if (wasOffline) console.log(`1v1 szerver: újra elérhető (${this.displayAddress}).`);
      // A pályalista (adatbázis-írás pályaváltáskor) nem lassítja és nem rontja el a lekérdezést.
      this.mapNoting = this.noteMap(info?.map, checkedAt).catch((error) => this.noteMapHistoryFailure(error));
    } catch (error) {
      this.failures += 1;
      const goesOffline = this.failures >= OFFLINE_AFTER_FAILURES || this.status.state !== 'online';
      // Csak az állapotváltás kerül a konzolra: online → offline, illetve ha már az első lekérdezés sem sikerül.
      if (goesOffline && this.status.state !== 'offline') {
        console.warn(`1v1 szerver: nem válaszol (${this.displayAddress}): ${error.message}`);
      }
      this.status = goesOffline
        ? { ...this.status, state: 'offline', info: null, players: [], playersKnown: false, checkedAt, error: error.message }
        : { ...this.status, checkedAt, error: error.message };
    }
    return this.getStatus();
  }

  // A kártya top 3-a; adatbázis-hiba esetén az előző marad.
  async refreshTopThree() {
    if (!this.ratings) return;
    try {
      this.topThree = await this.ratings.getLeaderboard(3);
    } catch {
      // marad az előző
    }
  }

  getStatus() {
    return { ...this.status, configured: this.configured, address: this.displayAddress };
  }

  // A kártyán megjelenő játékosok: név szerint üresek nélkül (még csatlakoznak), pontszám szerint csökkenőben.
  listedPlayers(status) {
    return status.players
      .map((player) => ({ ...player, label: cleanName(player.name) }))
      .filter((player) => player.label)
      .sort((a, b) => b.score - a.score || b.durationSeconds - a.durationSeconds);
  }

  // Az állapotkártya nézete.
  buildView(status = this.getStatus()) {
    const embed = new EmbedBuilder().setTitle(this.title);
    if (!status.configured) {
      embed
        .setColor(COLORS.unknown)
        .setDescription([
          'A közösség saját **1v1 aréna szervere** hamarosan indul.',
          'Párbajok egy az egy ellen, több arénában egyszerre: minden párbaj után rögtön jön a hozzád hasonló ELO-jú új ellenfél.',
          '',
          `-# A részleteket itt fogod látni, amint a szerver elindul: ${this.pageUrl}`,
        ].join('\n'));
      return { embeds: [embed], components: [] };
    }

    const address = this.displayAddress;
    const lines = [];
    const info = status.info;
    if (status.state === 'online' && info) {
      const humans = Math.max(0, info.players - info.bots);
      const color = humans > 0 ? COLORS.online : COLORS.empty;
      embed.setColor(color);
      lines.push(`**Online**${info.passwordProtected ? ' · jelszavas' : ''} · **${clip(mapLabel(info.map) ?? info.map, 40)}**`);
      lines.push(`**Játékosok:** ${formatPlayerCount(humans, info.maxPlayers)}${info.bots > 0 ? ` (+${info.bots} bot)` : ''}`);
      const listed = this.listedPlayers(status);
      if (listed.length) {
        lines.push('');
        listed.slice(0, MAX_LISTED_PLAYERS).forEach((player, index) => {
          lines.push(`\`${String(index + 1).padStart(2, ' ')}.\` ${player.label} · **${player.score}** pont · ${formatDuration(player.durationSeconds)}`);
        });
        if (listed.length > MAX_LISTED_PLAYERS) {
          lines.push(`-# …és még ${listed.length - MAX_LISTED_PLAYERS} játékos`);
        }
      } else if (humans === 0) {
        lines.push('', 'Most senki sem játszik – légy te az első!');
      }
    } else if (status.state === 'offline') {
      embed.setColor(COLORS.offline);
      lines.push('**Offline** – a szerver most nem válaszol.');
      if (status.lastOnlineAt) {
        lines.push(`-# Utoljára elérhető: <t:${unix(status.lastOnlineAt)}:R>`);
      }
    } else {
      embed.setColor(COLORS.unknown);
      lines.push('Az állapot lekérdezése folyamatban…');
    }

    if (this.topThree.length) {
      lines.push('', '**Toplista (ELO)**');
      this.topThree.forEach((player, index) => {
        // A győzelem–vereség mérleg nem jelenik meg (a tulajdonos döntése, 2026-11-01).
        lines.push(`\`${index + 1}.\` ${playerLabel(player)} · **${player.elo}** ELO`);
      });
      lines.push(`-# A teljes lista és a profilod: ${this.pageUrl}#toplista`);
    }
    lines.push('', '**Csatlakozás:** a gombbal, vagy a CS2 konzoljába (`~`) írd be:', `\`\`\`connect ${address}\`\`\``);
    if (status.checkedAt) {
      lines.push(`-# Frissítve: <t:${unix(status.checkedAt)}:R>`);
    }
    embed.setDescription(lines.join('\n'));

    return { embeds: [embed], components: [this.linkRow()] };
  }

  linkRow() {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Csatlakozás').setURL(this.connectUrl),
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Toplista és profilok').setURL(this.pageUrl),
    );
  }

  // A kép adatai (arenaStatusCard.js): a toplista neve a Discord-név, ha a tag összekötötte a fiókját és a szerveren van.
  cardView(status = this.getStatus(), guild = null) {
    const info = status.state === 'online' ? status.info : null;
    const listed = info ? this.listedPlayers(status) : [];
    const nameOf = (player) => {
      const member = player.discordId ? guild?.members?.cache?.get(player.discordId) : null;
      return plainPlayerName(member?.displayName) || plainPlayerName(player.name) || 'Névtelen játékos';
    };
    return {
      online: Boolean(info),
      mapLabel: info ? clip(mapLabel(info.map) ?? info.map ?? '', 40) : null,
      humans: info ? Math.min(Math.max(0, info.players - info.bots), info.maxPlayers || Infinity) : 0,
      maxPlayers: info?.maxPlayers ?? 0,
      bots: info?.bots ?? 0,
      season: this.ratings?.currentSeason?.()?.label ?? null,
      minDuels: this.ratings?.minDuels ?? 10,
      address: this.displayAddress,
      top: this.topThree.map((player, index) => ({ rank: index + 1, name: nameOf(player), elo: player.elo, tier: player.tier ?? null })),
      players: listed.slice(0, CARD_PLAYERS).map((player) => ({ name: plainPlayerName(player.name) || 'Játékos', score: player.score })),
      morePlayers: Math.max(0, listed.length - CARD_PLAYERS),
    };
  }

  // A kártya képpel: a kép mutat mindent (állapot, pálya, létszám, szezon, csatlakozás, top 3, fent lévők), a szöveg
  // csak a lényeget (és a konzolparancsot, hogy másolható legyen). Ha a kép nem készül el, a szöveges kártya megy.
  async buildCardPayload(status = this.getStatus(), guild = null) {
    if (!status.configured || status.state === 'unknown') return { ...this.buildView(status), files: [], attachments: [] };
    let image = null;
    try {
      // A rajzolás helyi (hálózat nélküli), nem akadhat el: időkorlát nem kell (a próbák léptetett órájával hamisan lejárna).
      // A folyamatban lévő rajzolás (a próbák megvárhatják: valódi időben készül, nem a léptetett órával).
      this.cardRendering = renderArenaStatusCard(this.cardView(status, guild));
      image = await this.cardRendering;
    } catch (error) {
      if (!this.cardImageWarned) {
        this.cardImageWarned = true;
        console.warn(`1v1 szerver: az állapotkártya képe nem készült el (${error.message}); szöveges kártya megy.`);
      }
    }
    if (!image) return { ...this.buildView(status), files: [], attachments: [] };
    this.cardImageWarned = false;
    const info = status.info;
    const lines = [];
    if (status.state === 'online' && info) {
      const humans = Math.max(0, info.players - info.bots);
      lines.push(`**Online** · ${clip(mapLabel(info.map) ?? info.map, 40)} · ${formatPlayerCount(humans, info.maxPlayers)} játékos${info.bots > 0 ? ` (+${info.bots} bot)` : ''}`);
    } else {
      lines.push('**Offline** – a szerver most nem válaszol.');
      if (status.lastOnlineAt) lines.push(`-# Utoljára elérhető: <t:${unix(status.lastOnlineAt)}:R>`);
    }
    lines.push('', 'Csatlakozás a gombbal, vagy a CS2 konzoljába (`~`):', `\`\`\`connect ${this.displayAddress}\`\`\``);
    if (status.checkedAt) lines.push(`-# Frissítve: <t:${unix(status.checkedAt)}:R>`);
    const embed = new EmbedBuilder()
      .setTitle(this.title)
      .setColor(status.state === 'online' ? (Math.max(0, (info?.players ?? 0) - (info?.bots ?? 0)) > 0 ? COLORS.online : COLORS.empty) : COLORS.offline)
      .setDescription(lines.join('\n'))
      .setImage(`attachment://${CARD_FILE}`);
    return {
      embeds: [embed],
      components: [this.linkRow()],
      files: [new AttachmentBuilder(image, { name: CARD_FILE })],
      attachments: [],
    };
  }

  // A kártya „tartalma” a frissítés ideje nélkül: ha ez nem változik, a kártyát nem kell szerkeszteni.
  cardKey(status) {
    return JSON.stringify({
      state: status.state,
      map: status.info?.map ?? null,
      players: status.info ? status.info.players - status.info.bots : null,
      max: status.info?.maxPlayers ?? null,
      bots: status.info?.bots ?? null,
      locked: status.info?.passwordProtected ?? null,
      list: this.listedPlayers(status).slice(0, MAX_LISTED_PLAYERS).map((player) => [player.label, player.score, Math.floor(player.durationSeconds / 60)]),
      lastOnlineAt: status.state === 'offline' ? status.lastOnlineAt : null,
      top: this.topThree.map((player) => [player.steamId64, player.elo, player.tier, player.wins, player.losses, player.discordId, player.name]),
      season: this.ratings?.currentSeason?.()?.label ?? null,
    });
  }

  updateCard({ force = false } = {}) {
    if (!this.cardInflight) {
      this.cardInflight = this.updateCardInternal({ force }).finally(() => {
        this.cardInflight = null;
      });
    }
    return this.cardInflight;
  }

  async updateCardInternal({ force }) {
    if (!this.configured || !this.statusChannelId) return { status: 'disabled' };
    const status = this.getStatus();
    if (status.state === 'unknown') return { status: 'waiting' };
    const key = this.cardKey(status);
    const now = this.now();
    if (!force && key === this.lastCardKey && now - this.lastCardAt < CARD_REFRESH_MS) {
      return { status: 'unchanged' };
    }

    const guild = this.client.guilds.cache.get(this.guildId);
    if (!guild) return { status: 'missing_guild' };
    const channel = guild.channels.cache.get(this.statusChannelId)
      ?? await Promise.resolve(guild.channels.fetch?.(this.statusChannelId)).catch(() => null);
    if (!channel?.isTextBased?.()) {
      throw new Error(`az állapotkártya csatornája (${this.statusChannelId}) nem található vagy nem szöveges.`);
    }

    const stateKey = `arena_status_card:${guild.id}`;
    const state = await getJsonState(stateKey).catch((error) => {
      if (isDatabaseUnavailableError(error)) throw error;
      return null;
    });
    const payload = { ...(await this.buildCardPayload(status, guild)), allowedMentions: { parse: [] } };

    let message = null;
    if (state?.messageId && state.channelId === channel.id) {
      message = await channel.messages.fetch(state.messageId).catch(() => null);
    }
    const posted = !message;
    if (message) {
      await message.edit(payload);
    } else {
      message = await channel.send(payload);
      await setJsonState(stateKey, { channelId: channel.id, messageId: message.id, postedAt: now });
      // Ha a csatorna megváltozott, a régi kártya ne maradjon ott elavultan.
      if (state?.messageId && state.channelId && state.channelId !== channel.id) {
        const oldChannel = guild.channels.cache.get(state.channelId);
        const oldMessage = await Promise.resolve(oldChannel?.messages?.fetch(state.messageId)).catch(() => null);
        await oldMessage?.delete().catch(() => {});
      }
    }
    this.lastCardKey = key;
    this.lastCardAt = now;
    if (this.cardWarned) {
      console.log('1v1 szerver: az állapotkártya frissítése helyreállt.');
      this.cardWarned = false;
    }
    return { status: posted ? 'posted' : 'updated', messageId: message.id };
  }

  noteCardFailure(error) {
    if (this.cardWarned || isDatabaseUnavailableError(error)) return;
    this.cardWarned = true;
    console.warn(`1v1 szerver: az állapotkártya nem frissíthető: ${error.message}`);
  }

  // --- A látott pályák -----------------------------------------------------------------------------------------------

  async loadMapHistory() {
    if (this.mapHistory) return this.mapHistory;
    if (!this.mapHistoryLoading) {
      this.mapHistoryLoading = getJsonState(MAP_HISTORY_KEY)
        .then((stored) => {
          const history = {};
          const entries = stored && typeof stored === 'object' && stored.maps && typeof stored.maps === 'object' ? stored.maps : {};
          for (const [key, value] of Object.entries(entries)) {
            if (mapKey(key) !== key || !Number.isFinite(value?.lastSeenAt)) continue;
            history[key] = {
              firstSeenAt: Number.isFinite(value.firstSeenAt) ? value.firstSeenAt : value.lastSeenAt,
              lastSeenAt: value.lastSeenAt,
            };
          }
          this.mapHistory = history;
          return history;
        })
        .finally(() => {
          this.mapHistoryLoading = null;
        });
    }
    return this.mapHistoryLoading;
  }

  // Egy sikeres lekérdezés pályája. Csak új pályánál vagy pályaváltáskor ír az adatbázisba (15 percenként legfeljebb
  // egyszer, nem minden lekérdezésnél); az adatbázis kiesése a figyelést nem akasztja meg.
  async noteMap(rawMap, at) {
    const key = mapKey(rawMap);
    if (!key) return;
    let history;
    try {
      history = await this.loadMapHistory();
    } catch (error) {
      this.noteMapHistoryFailure(error);
      return;
    }
    const known = history[key];
    const changed = this.currentMapKey !== key;
    this.currentMapKey = key;
    history[key] = { firstSeenAt: known?.firstSeenAt ?? at, lastSeenAt: at };
    if (known && !changed) return;
    this.pruneMapHistory(at);
    try {
      await setJsonState(MAP_HISTORY_KEY, { maps: this.mapHistory });
    } catch (error) {
      this.noteMapHistoryFailure(error);
    }
  }

  pruneMapHistory(now) {
    const history = this.mapHistory ?? {};
    const entries = Object.entries(history)
      .filter(([, value]) => now - value.lastSeenAt <= MAP_HISTORY_MAX_AGE_MS)
      .sort((a, b) => b[1].lastSeenAt - a[1].lastSeenAt)
      .slice(0, MAP_HISTORY_MAX);
    this.mapHistory = Object.fromEntries(entries);
  }

  noteMapHistoryFailure(error) {
    if (this.mapHistoryWarned || isDatabaseUnavailableError(error)) return;
    this.mapHistoryWarned = true;
    console.warn(`1v1 szerver: a látott pályák nem menthetők: ${error.message}`);
  }

  // A weboldal pályalistája: az elmúlt 30 napban látott pályák olvasható névvel, név szerint, egy név egyszer (két
  // változat ugyanazzal a névvel a legutóbb látottként). A most futó pályát a weboldal az élő adatból jelöli.
  recentMaps(now = this.now()) {
    if (!this.mapHistory) return [];
    const byLabel = new Map();
    for (const [key, value] of Object.entries(this.mapHistory)) {
      const lastSeenAt = key === this.currentMapKey && this.status.state === 'online' ? Math.max(value.lastSeenAt, this.status.checkedAt ?? 0) : value.lastSeenAt;
      if (now - lastSeenAt > MAP_HISTORY_MAX_AGE_MS) continue;
      const label = mapLabel(key) ?? key;
      const previous = byLabel.get(label);
      if (!previous || previous.lastSeenAt < lastSeenAt) byLabel.set(label, { name: key, label, lastSeenAt });
    }
    return [...byLabel.values()]
      .sort((a, b) => a.label.localeCompare(b.label, 'hu'))
      .slice(0, MAP_LIST_MAX);
  }

  // A weboldalnak (cs2hun.hu/1v1): csak a létszám, a pálya és a cím – játékosnevek nélkül.
  toSnapshot() {
    if (!this.configured) return null;
    const status = this.getStatus();
    const info = status.state === 'online' ? status.info : null;
    return {
      address: this.displayAddress,
      state: status.state,
      name: info ? clip(info.name, 80) : null,
      map: info ? clip(info.map, 40) : null,
      // Olvasható pályanév (pl. „Forgotten Yard” a „forgottenyard_arenas” helyett); a weboldal ezt mutatja.
      mapLabel: info ? mapLabel(info.map) : null,
      players: info ? Math.max(0, info.players - info.bots) : null,
      maxPlayers: info ? info.maxPlayers : null,
      checkedAt: status.checkedAt,
      lastOnlineAt: status.lastOnlineAt,
    };
  }
}

// A bot állapotszövege az 1v1 Aréna reklámjával (a tulajdonos kérése, 2026-12-01: „a Boldog karácsony helyett az 1v1
// aréna IP-címét kell promóznunk, legyen feltűnő”): „⚔️ 1v1 Aréna · connect <cím>”, ha fent vannak, a létszámmal.
// Érvénytelen vagy hiányzó címnél null (ilyenkor marad az évszakos szöveg).
function arenaPromoText(rawAddress, status = null) {
  let address = null;
  try {
    const parsed = parseServerAddress(rawAddress);
    address = parsed ? formatServerAddress(parsed) : null;
  } catch {
    address = null;
  }
  if (!address) return null;
  const info = status?.state === 'online' ? status.info : null;
  const humans = info ? Math.max(0, (Number(info.players) || 0) - (Number(info.bots) || 0)) : 0;
  return `⚔️ 1v1 Aréna${humans > 0 ? ` (${humans} fent)` : ''} · connect ${address}`;
}

module.exports = {
  arenaPromoText,
  ArenaServerService,
  formatPlayerCount,
  cleanName,
  plainPlayerName,
  playerLabel,
  _internal: { cleanName, formatDuration, mapKey },
};

// A közösségi CS2 1v1 szerver (aréna) figyelése: percenként lekérdezi a játékszervert (A2S, lásd a2sQuery.js), és
// - egy állandó, magától frissülő állapotkártyát tart fenn a beállított csatornában (ARENA_STATUS_CHANNEL_ID),
// - kiszolgálja az /1v1 parancsot (ugyanaz a kártya, privátban),
// - átadja az állapotot a weboldalnak (websiteSync → cs2hun.hu/1v1).
// Amíg az ARENA_SERVER_ADDRESS nincs megadva, semmit sem kérdez le és nem tesz ki kártyát; az /1v1 ilyenkor azt írja,
// hogy a szerver hamarosan indul. A szerver beállítása: docs/1v1-szerver.md.
const {
  ActionRowBuilder,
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

const DEFAULT_INTERVAL_MS = 60_000;
const MIN_INTERVAL_MS = 20_000;
const FIRST_RUN_DELAY_MS = 15_000;
const QUERY_TIMEOUT_MS = 3000;
// Ennyi egymás utáni sikertelen lekérdezés után számít a szerver offline-nak (egy elveszett UDP-csomag még nem az).
const OFFLINE_AFTER_FAILURES = 2;
// Az /1v1 ennél frissebb állapotot nem kérdez le újra.
const COMMAND_MAX_AGE_MS = 15_000;
// A kártya akkor is frissül ennyi időnként, ha semmi sem változott (a „frissítve” sor ne legyen nagyon régi).
const CARD_REFRESH_MS = 10 * 60_000;
const MAX_LISTED_PLAYERS = 15;
const MAX_NAME_LENGTH = 32;
const DEFAULT_PAGE_URL = 'https://cs2hun.hu/1v1';
// A weboldal 1v1 oldala ezzel a horgonnyal magától megnyitja a Steamet (a Discord link gombja steam:// címet nem fogad el).
const DEFAULT_CONNECT_URL = 'https://cs2hun.hu/1v1#csatlakozas';
const DEFAULT_TITLE = 'CS2 HUN 1v1 Aréna';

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

  // Az /1v1-nek: ha a legutóbbi állapot elég friss, azt adja, különben újra lekérdez.
  async getFreshStatus() {
    const checkedAt = this.status.checkedAt;
    if (!this.configured || (checkedAt && this.now() - checkedAt < COMMAND_MAX_AGE_MS)) {
      return this.getStatus();
    }
    return this.refresh();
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

  // Közös nézet az állapotkártyához és az /1v1 parancshoz.
  buildView(status = this.getStatus()) {
    const embed = new EmbedBuilder().setTitle(`⚔️ ${this.title}`);
    if (!status.configured) {
      embed
        .setColor(COLORS.unknown)
        .setDescription([
          'A közösség saját **1v1 aréna szervere** hamarosan indul! 🔥',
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
      lines.push(`🟢 **Online**${info.passwordProtected ? ' · 🔒 jelszavas' : ''} · 🗺️ **${clip(mapLabel(info.map) ?? info.map, 40)}**`);
      lines.push(`👥 **Játékosok:** ${humans} / ${info.maxPlayers}${info.bots > 0 ? ` (+${info.bots} bot)` : ''}`);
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
        lines.push('', 'Most senki sem játszik – légy te az első! 💪');
      }
    } else if (status.state === 'offline') {
      embed.setColor(COLORS.offline);
      lines.push('🔴 **Offline** – a szerver most nem válaszol.');
      if (status.lastOnlineAt) {
        lines.push(`-# Utoljára elérhető: <t:${unix(status.lastOnlineAt)}:R>`);
      }
    } else {
      embed.setColor(COLORS.unknown);
      lines.push('⏳ Az állapot lekérdezése folyamatban…');
    }

    if (this.topThree.length) {
      const medals = ['🥇', '🥈', '🥉'];
      lines.push('', '**🏆 Toplista (ELO)**');
      this.topThree.forEach((player, index) => {
        // A győzelem–vereség mérleg nem jelenik meg (a tulajdonos döntése, 2026-11-01).
        lines.push(`${medals[index]} ${playerLabel(player)} · **${player.elo}** ELO`);
      });
      lines.push('-# A teljes lista: `/1v1 toplista`');
    }
    lines.push('', '**Csatlakozás:** a gombbal, vagy a CS2 konzoljába (`~`) írd be:', `\`\`\`connect ${address}\`\`\``);
    if (status.checkedAt) {
      lines.push(`-# Frissítve: <t:${unix(status.checkedAt)}:R>`);
    }
    embed.setDescription(lines.join('\n'));

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Csatlakozás').setEmoji('🎮').setURL(this.connectUrl),
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Részletek').setEmoji('🌐').setURL(this.pageUrl),
    );
    return { embeds: [embed], components: [row] };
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
      top: this.topThree.map((player) => [player.steamId64, player.elo, player.wins, player.losses, player.discordId, player.name]),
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
    const payload = { ...this.buildView(status), allowedMentions: { parse: [] } };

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

module.exports = {
  ArenaServerService,
  cleanName,
  plainPlayerName,
  playerLabel,
  _internal: { cleanName, formatDuration },
};

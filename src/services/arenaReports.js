// Játékosjelentések az 1v1 szerverről (a tulajdonos kérése, 2026-12-23): a játékban a /report parancs (a CS2HUN plugin,
// Reports.cs) küldi ide (POST /cs2-api/<kulcs>/report, arenaLogReceiver.js), és az adminok a 🗒️┃ticket csatornában kapnak
// róla egy kártyát.
//
// - Egy ügy = egy jelentett játékos nyitott esete. Ha MERGE_MS-en belül más is jelenti, nem új kártya lesz belőle: a meglévő
//   bővül, és alatta egy rövid válasz jelzi. Az adminrangok az új ügynél kapnak pinget, és ha már THIRD_REPORTER játékos
//   jelentette; óránként legfeljebb MAX_PINGS_PER_HOUR-szor.
// - Védelem a visszaélés ellen, jelentőnként: COOLDOWN_MS két jelentés között, naponta DAILY_LIMIT, ugyanazt a játékost
//   naponta egyszer. Akinek STRIKES jelentése alaptalan volt STRIKE_WINDOW_MS alatt, BLOCK_MS-ig nem jelenthet.
// - A jelentés előbb az adatbázisba kerül (app_state), és csak utána kap választ a játékos. A kártya külön megy ki: ha a
//   Discord épp nem elérhető, a bot később (újraindítás után is) elküldi.
// - Az admin a kártya gombjaival veszi át és zárja le az ügyet. A saját magáról szólót nem kezelheti.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  ModalBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThumbnailBuilder,
} = require('discord.js');
const { getJsonState, initDatabase, setJsonState } = require('../database');
const { STAFF_LEVELS, ensureMinimumStaffLevel } = require('./commandAccess');
const { mapLabel } = require('./arenaMapNames');
const { WEAPONS } = require('./arenaServer');
const { getAccountFacts } = require('./steam');
const { getLinkedSteamId } = require('./steamLinkService');
const { formatNumber, formatSpan, line, plainText, quote } = require('./logCardKit');

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const COOLDOWN_MS = 3 * MINUTE_MS;
const DAILY_LIMIT = 5;
const MERGE_MS = 6 * HOUR_MS;
const THIRD_REPORTER = 3;
const MAX_PINGS_PER_HOUR = 8;
const STRIKES = 3;
const STRIKE_WINDOW_MS = 30 * DAY_MS;
const BLOCK_MS = 7 * DAY_MS;
// Meddig marad meg egy ügy a nyilvántartásban (a „korábbi jelentések” sorhoz és a gombokhoz).
const KEEP_MS = 90 * DAY_MS;
const KEEP_CASES = 400;
const REPORTS_PER_CASE = 20;
const REPORTS_SHOWN = 5;
const NOTE_LIMIT = 200;
const OUTCOME_LIMIT = 300;
const RETRY_MS = MINUTE_MS;
// Ennyit vár a kiegészítő adatokra (Steam, statisztika): ami addig nincs meg, az kimarad a kártyáról.
const FACTS_TIMEOUT_MS = 12_000;

const STEAM_ID64_PATTERN = /^7656119\d{10}$/;
const REPORT_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
const BUTTON_PREFIX = 'arenareport:';

// Ugyanezek az azonosítók a pluginban: ReportRules.cs, Reasons.
const REASONS = {
  cheat: { label: 'Csalás', color: 0xef4444 },
  abuse: { label: 'Sértő viselkedés', color: 0xf97316 },
  rules: { label: 'Más szabályszegés', color: 0xf59e0b },
  other: { label: 'Egyéb probléma', color: 0x3b82f6 },
};
const REASON_ORDER = Object.keys(REASONS);

const STATUS = {
  new: { title: '🚩 Új jelentés' },
  claimed: { title: '👀 Folyamatban', color: 0x3b82f6, by: 'Átvette' },
  resolved: { title: '✅ Megoldva', color: 0x22c55e, by: 'Lezárta' },
  unfounded: { title: '⚪ Alaptalan', color: 0x64748b, by: 'Lezárta' },
};
const isOpen = (entry) => entry.status === 'new' || entry.status === 'claimed';

const toInt = (value) => (Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : 0);
const oneLine = (value, limit) => String(value ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, limit).trim();
const seconds = (ms) => Math.max(1, Math.ceil(ms / 1000));
const when = (ms, style = 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`;

// A játékos által írt szöveg: se említés, se kattintható link ne legyen belőle.
function safe(value, limit) {
  const text = plainText(String(value ?? '').replace(/</g, '‹').replace(/>/g, '›').replace(/:\/\//g, ':/ /'), limit);
  return text?.replace(/@/g, '@\u200b') ?? null;
}

const steamLink = (id) => `[${id}](https://steamcommunity.com/profiles/${id})`;

function weaponName(raw) {
  const key = String(raw ?? '').toLowerCase();
  if (!key) return null;
  return WEAPONS[key] ?? (key.includes('knife') || key.includes('bayonet') ? 'kés' : safe(raw, 24));
}

// A beérkezett jelentés ellenőrizve, vagy null.
function parseReport(body) {
  const reporter = String(body?.reporter ?? '');
  const target = String(body?.target ?? '');
  const reason = String(body?.reason ?? '');
  if (!STEAM_ID64_PATTERN.test(reporter) || !STEAM_ID64_PATTERN.test(target) || reporter === target) return null;
  if (!Object.hasOwn(REASONS, reason) || !REPORT_ID_PATTERN.test(String(body?.id ?? ''))) return null;
  return {
    target,
    targetName: oneLine(body.targetName, 64) || 'ismeretlen',
    report: {
      id: String(body.id),
      reporter,
      name: oneLine(body.reporterName, 64) || 'ismeretlen',
      reason,
      note: oneLine(body.note, NOTE_LIMIT) || null,
      map: oneLine(body.map, 64) || null,
      players: Math.max(0, Math.min(64, toInt(body.players))),
      left: body.targetLeft === true,
      dueled: body.dueled === true,
    },
  };
}

function emptyState() {
  return { next: 1, cases: [], pings: [] };
}

class ArenaReports {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.channelId = options.channelId ?? null;
    this.roleIds = [...(options.roleIds ?? [])];
    this.ratings = options.ratings ?? null;
    this.presence = options.presence ?? null;
    this.connectUrl = /^https?:\/\//.test(String(options.connectUrl ?? '')) ? String(options.connectUrl) : null;
    this.accountFacts = options.accountFacts ?? getAccountFacts;
    this.state = null;
    this.tail = Promise.resolve();
    this.flushing = null;
    this.flushAgain = false;
    this.retryTimer = null;
    this.stopped = false;
    this.warnedAt = 0;
    // A kiküldött kártyák, amíg az azonosítójuk nincs elmentve (ha az adatbázis épp akkor nem elérhető, ne menjen ki kétszer).
    this.sent = new Map();
  }

  get stateKey() { return `arena:reports:${this.guildId ?? 'global'}`; }

  // --- Tárolás ---

  async load() {
    if (!this.state) {
      const stored = await getJsonState(this.stateKey);
      this.state = { ...emptyState(), ...(stored && typeof stored === 'object' ? stored : null) };
    }
    return this.state;
  }

  // Minden változtatás sorban, egy másolaton: ha a mentés nem sikerül, a memóriában sem változik semmi. A change visszaadja
  // az eredményt; ha nem változtatott, { unchanged: true } is van benne, és akkor nincs mentés.
  update(change) {
    const run = this.tail.then(async () => {
      const next = structuredClone(await this.load());
      const result = change(next);
      if (!result?.unchanged) {
        await setJsonState(this.stateKey, next);
        this.state = next;
      }
      return result;
    });
    this.tail = run.catch(() => {});
    return run;
  }

  // --- Beérkező jelentés ---

  // { status: 'sent' | 'duplicate' | 'cooldown' | 'limit' | 'blocked' | 'invalid', wait? } – a wait másodperc: ennyi múlva
  // küldhet legközelebb. Hibát dob, ha nem sikerült elmenteni (a plugin ilyenkor újra próbálja, ugyanazzal az azonosítóval).
  async accept(body) {
    const parsed = parseReport(body);
    if (!parsed || !this.channelId) return { status: 'invalid' };
    const result = await this.update((state) => this.apply(state, parsed, Date.now()));
    if (result.status === 'sent') this.flushSoon();
    return { status: result.status, ...(result.wait ? { wait: result.wait } : null) };
  }

  apply(state, { target, targetName, report }, now) {
    const refuse = (status, wait = 0) => ({ status, wait, unchanged: true });
    const all = state.cases.flatMap((entry) => entry.reports.map((item) => ({ entry, item })));
    // Ugyanaz a kérés másodszor (elveszett a válasz): már megvan.
    if (all.some(({ item }) => item.id === report.id)) return refuse('sent', seconds(COOLDOWN_MS));

    const mine = all.filter(({ item }) => item.reporter === report.reporter);
    const blockedUntil = this.blockedUntil(state, report.reporter, now);
    if (blockedUntil > now) return refuse('blocked', seconds(blockedUntil - now));
    // A lezárt, intézkedéssel végződött ügy után újra jelentheti, ha a játékos folytatja.
    if (mine.some(({ entry, item }) => entry.target === target && entry.status !== 'resolved' && now - item.at < DAY_MS)) return refuse('duplicate');
    const last = Math.max(0, ...mine.map(({ item }) => item.at));
    if (now - last < COOLDOWN_MS) return refuse('cooldown', seconds(COOLDOWN_MS - (now - last)));
    if (mine.filter(({ item }) => now - item.at < DAY_MS).length >= DAILY_LIMIT) return refuse('limit');

    const entry = state.cases.find((item) => item.target === target && isOpen(item) && !item.gone && !item.erased
      && item.reports.length < REPORTS_PER_CASE && now - item.reports.at(-1).at < MERGE_MS);
    if (entry) {
      entry.reports.push({ ...report, at: now });
      entry.name = targetName;
      entry.dirty = true;
    } else {
      state.cases.push({
        no: state.next, target, name: targetName, status: 'new', at: now, reports: [{ ...report, at: now }], messageId: null, replies: [], dirty: true,
      });
      state.next += 1;
    }
    state.cases = state.cases.filter((item) => now - item.reports.at(-1).at < KEEP_MS).slice(-KEEP_CASES);
    return { status: 'sent', wait: seconds(COOLDOWN_MS) };
  }

  // Hány alaptalan jelentése volt (STRIKE_WINDOW_MS alatt), a lezárás idejével.
  strikesOf(state, steamId, now) {
    return state.cases
      .filter((entry) => entry.status === 'unfounded' && now - entry.closedAt < STRIKE_WINDOW_MS && entry.reports.some((item) => item.reporter === steamId))
      .map((entry) => entry.closedAt)
      .sort((a, b) => a - b);
  }

  blockedUntil(state, steamId, now) {
    const strikes = this.strikesOf(state, steamId, now);
    return strikes.length >= STRIKES ? strikes.at(-1) + BLOCK_MS : 0;
  }

  // --- Küldés a Discordra ---

  async start() {
    if (!this.channelId) {
      console.log('1v1 jelentések: nincs csatorna megadva, a /report ki van kapcsolva.');
      return;
    }
    await this.load();
    this.flushSoon();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  flushSoon() {
    void this.flush().catch((error) => this.warn(error));
  }

  warn(error) {
    if (Date.now() - this.warnedAt < 10 * MINUTE_MS && this.warnedAt) return;
    this.warnedAt = Date.now();
    console.warn(`1v1 jelentések: egy kártya most nem küldhető ki (${error?.message ?? error}), percenként újra próbálja.`);
  }

  // Minden, ami még nem ment ki. Egyszerre egy fut; ami közben érkezik, azt a végén még egyszer átnézi.
  flush() {
    if (this.flushing) {
      this.flushAgain = true;
      return this.flushing;
    }
    this.flushing = (async () => {
      do {
        this.flushAgain = false;
        // eslint-disable-next-line no-await-in-loop
        await this.flushOnce();
      } while (this.flushAgain && !this.stopped);
    })().finally(() => { this.flushing = null; });
    return this.flushing;
  }

  async flushOnce() {
    let failed = null;
    const state = await this.load().catch((error) => { failed = error; return null; });
    const waiting = (state?.cases ?? []).filter((entry) => entry.dirty || entry.erased).map((entry) => entry.no);
    for (const no of waiting) {
      if (this.stopped) return;
      try {
        // eslint-disable-next-line no-await-in-loop
        await this.deliver(no);
      } catch (error) {
        failed = error;
      }
    }
    if (failed && !this.stopped) {
      this.warn(failed);
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this.flushSoon(), RETRY_MS);
      this.retryTimer.unref?.();
    }
  }

  async resolveChannel() {
    const channel = this.client.channels.cache.get(this.channelId) ?? await this.client.channels.fetch(this.channelId);
    if (!channel?.isTextBased?.()) throw new Error('a jelentések csatornája nem érhető el');
    return channel;
  }

  find(no) { return this.state?.cases.find((entry) => entry.no === no) ?? null; }

  change(no, apply) {
    return this.update((state) => {
      const entry = state.cases.find((item) => item.no === no);
      if (!entry) return { unchanged: true };
      return apply(entry, state) ?? {};
    });
  }

  async deliver(no) {
    const entry = this.find(no);
    if (!entry) return;
    const channel = await this.resolveChannel();
    if (entry.erased) {
      await this.removeMessages(channel, entry);
      return;
    }
    const messageId = entry.messageId ?? this.sent.get(no) ?? null;
    if (!messageId) {
      const facts = await this.collectFacts(entry);
      const ping = this.mayPing();
      const message = await channel.send({ ...this.render({ ...entry, facts }, { ping }), nonce: `arenarep-${no}`, enforceNonce: true });
      this.sent.set(no, message.id);
      await this.change(no, (item, state) => {
        item.messageId = message.id;
        item.facts = facts;
        // Ami a kártyával együtt ment ki; ami közben érkezett, az a következő körben.
        item.told = entry.reports.length;
        item.dirty = item.reports.length > entry.reports.length || item.status !== entry.status;
        if (ping) this.notePing(state);
      });
      this.sent.delete(no);
      if (this.find(no)?.dirty) this.flushAgain = true;
      return;
    }

    const message = await this.fetchMessage(channel, messageId);
    if (!message) {
      // Az admin törölte a kártyát: nem küldi ki újra; a következő jelentés új ügy.
      await this.change(no, (item) => { item.gone = true; item.dirty = false; });
      return;
    }
    // Ha a kártya kiment, de a mentés akkor nem sikerült, az adatait újra le kell kérdezni.
    const facts = entry.facts ?? await this.collectFacts(entry);
    await message.edit(this.render({ ...entry, facts }));
    // A szerkesztésről a Discord nem szól: minden további jelentésről egy rövid válasz megy a kártyára.
    const told = Math.max(1, entry.told ?? 1);
    const fresh = entry.reports.slice(told);
    let replyId = null;
    let ping = false;
    if (fresh.length) {
      const before = new Set(entry.reports.slice(0, told).map((item) => item.reporter)).size;
      const reporters = new Set(entry.reports.map((item) => item.reporter)).size;
      ping = before < THIRD_REPORTER && reporters >= THIRD_REPORTER && this.mayPing();
      const reply = await channel.send({
        ...this.renderFollowUp(entry, fresh, { ping, reporters }),
        reply: { messageReference: messageId, failIfNotExists: false },
        nonce: `arenarep-${no}-${entry.reports.length}`,
        enforceNonce: true,
      });
      replyId = reply.id;
    }
    await this.change(no, (item, state) => {
      item.messageId = messageId;
      item.facts = facts;
      item.told = entry.reports.length;
      if (replyId) item.replies = [...(item.replies ?? []), replyId];
      item.dirty = item.reports.length > entry.reports.length || item.status !== entry.status || item.by !== entry.by;
      if (ping) this.notePing(state);
    });
    this.sent.delete(no);
    if (this.find(no)?.dirty) this.flushAgain = true;
  }

  async fetchMessage(channel, id) {
    try {
      return await channel.messages.fetch(id);
    } catch (error) {
      if (error?.code === 10008) return null;
      throw error;
    }
  }

  async removeMessages(channel, entry) {
    for (const id of [entry.messageId, ...(entry.replies ?? [])].filter(Boolean)) {
      // eslint-disable-next-line no-await-in-loop
      const message = await this.fetchMessage(channel, id);
      // eslint-disable-next-line no-await-in-loop
      if (message) await message.delete();
    }
    await this.update((state) => {
      state.cases = state.cases.filter((item) => item.no !== entry.no);
      return {};
    });
  }

  mayPing() {
    const now = Date.now();
    return this.roleIds.length > 0 && (this.state?.pings ?? []).filter((at) => now - at < HOUR_MS).length < MAX_PINGS_PER_HOUR;
  }

  notePing(state) {
    const now = Date.now();
    state.pings = [...(state.pings ?? []).filter((at) => now - at < HOUR_MS), now];
  }

  // --- A kártya adatai ---

  // Amit a bot a jelentett játékosról és a jelentőről tud, a jelentés pillanatában. Ami nem kérdezhető le, az null.
  async collectFacts(entry) {
    const first = entry.reports[0];
    let timer = null;
    const limit = new Promise((resolve) => { timer = setTimeout(resolve, FACTS_TIMEOUT_MS, null); });
    const ask = (task) => Promise.race([Promise.resolve().then(task).catch(() => null), limit]);
    const [player, reporter, playtime, headshots, pair, duels, account] = await Promise.all([
      ask(() => this.ratings?.getPlayer(entry.target)),
      ask(() => this.ratings?.getPlayer(first.reporter)),
      ask(() => this.presence?.playtimeOf([entry.target])),
      ask(() => this.headshotsOf(entry.target)),
      ask(() => this.ratings?.getHeadToHead([entry.target, first.reporter])),
      ask(() => this.ratings?.getRecentDuels(entry.target, 20)),
      ask(() => this.accountFacts(entry.target)),
    ]);
    clearTimeout(timer);
    const winsOver = (winner) => pair?.pairs?.find((item) => item.winner === winner)?.count ?? 0;
    const last = duels?.find((duel) => duel.opponentId === first.reporter) ?? null;
    const [targetDiscord, reporterDiscord] = await Promise.all([
      ask(() => player?.discordId ?? this.discordOf(entry.target)), ask(() => reporter?.discordId ?? this.discordOf(first.reporter)),
    ]);
    return {
      player: player ? { elo: player.elo, rank: player.rank ?? null, wins: player.wins, losses: player.losses } : null,
      playtime: playtime?.get?.(entry.target) ?? null,
      headshots: headshots ?? null,
      record: [winsOver(first.reporter), winsOver(entry.target)],
      last: last ? { at: last.occurredAt, weapon: last.weapon, headshot: last.headshot, targetWon: last.won } : null,
      account: account ?? null,
      targetDiscord: targetDiscord ?? null,
      reporterDiscord: reporterDiscord ?? null,
    };
  }

  // A győzelmei hány százaléka fejlövés, az utóbbi 30 napban (kevés győzelemből nem mond semmit).
  async headshotsOf(steamId) {
    if (!this.guildId) return null;
    const db = await initDatabase();
    const row = await db.get(
      `SELECT COUNT(*) AS wins, SUM(headshot) AS hs FROM arena_duels
       WHERE guild_id = ? AND winner_steam_id64 = ? AND occurred_at >= ?`,
      this.guildId, String(steamId), Date.now() - 30 * DAY_MS,
    );
    const wins = toInt(row?.wins);
    return wins >= 10 ? { wins, percent: Math.round((toInt(row.hs) / wins) * 100) } : null;
  }

  async discordOf(steamId) {
    const db = await initDatabase();
    const row = await db.get('SELECT discord_id AS discordId FROM user_steam_links WHERE steam_id64 = ? ORDER BY updated_at DESC LIMIT 1', String(steamId));
    return row?.discordId ? String(row.discordId) : null;
  }

  // --- Megjelenítés ---

  reasonsOf(entry) {
    const used = new Set(entry.reports.map((item) => item.reason));
    return REASON_ORDER.filter((id) => used.has(id));
  }

  // A korábbi ügyei (a nyilvántartás 90 napja alatt).
  historyOf(entry) {
    const past = (this.state?.cases ?? []).filter((item) => item.target === entry.target && item.no < entry.no && !item.erased);
    if (!past.length) return null;
    const count = (status) => past.filter((item) => item.status === status).length;
    const parts = [[count('resolved'), 'megoldva'], [count('unfounded'), 'alaptalan'], [past.filter(isOpen).length, 'nyitott']]
      .filter(([number]) => number > 0).map(([number, label]) => `${number} ${label}`);
    return `${past.length} (${parts.join(', ')})`;
  }

  targetLines(entry) {
    const { facts } = entry;
    const { player, account } = facts ?? {};
    const lines = [];
    if (player) {
      lines.push(line('ELO', `${formatNumber(player.elo)}${player.rank ? ` · ${player.rank}. hely` : ''} · ${player.wins} győzelem, ${player.losses} vereség`));
    } else {
      lines.push(line('ELO', 'még nincs párbaja'));
    }
    if (facts?.headshots) lines.push(line('Fejlövés', `a győzelmei ${facts.headshots.percent}%-a (30 nap, ${facts.headshots.wins} győzelem)`));
    const time = [
      facts?.playtime >= 60 ? `${formatSpan(facts.playtime * 1000)} a szerveren` : null,
      account?.cs2Hours != null ? `${formatNumber(account.cs2Hours)} óra CS2` : null,
    ].filter(Boolean);
    if (time.length) lines.push(line('Játékidő', time.join(' · ')));
    const bans = account && account.vacBans != null
      ? [
        account.vacBans > 0 ? `${account.vacBans} VAC-kitiltás` : null,
        account.gameBans > 0 ? `${account.gameBans} játékkitiltás` : null,
      ].filter(Boolean)
      : null;
    const steam = [
      account?.createdAt ? `a fiók kora ${formatSpan(entry.at - account.createdAt)}` : null,
      bans ? (bans.length ? `⚠️ ${bans.join(', ')} (${account.daysSinceLastBan ?? 0} napja)` : 'nincs kitiltása') : null,
    ].filter(Boolean);
    if (steam.length) lines.push(line('Steam', steam.join(' · ')));
    if (facts?.targetDiscord) lines.push(line('Discord', `<@${facts.targetDiscord}>`));
    lines.push(line('Korábbi jelentései', this.historyOf(entry)));
    return lines.filter(Boolean);
  }

  reporterLines(entry) {
    const now = Date.now();
    const shown = entry.reports.slice(0, REPORTS_SHOWN);
    const severalReasons = this.reasonsOf(entry).length > 1;
    const blocks = shown.map((item, index) => {
      const strikes = this.state ? this.strikesOf(this.state, item.reporter, now).length : 0;
      const who = item.reporter
        ? [`**${safe(item.name, 40)}**`, steamLink(item.reporter), index === 0 && entry.facts?.reporterDiscord ? `<@${entry.facts.reporterDiscord}>` : null]
        : ['**törölt játékos**'];
      const extra = [severalReasons ? REASONS[item.reason].label : null, when(item.at), strikes ? `⚠️ ${strikes} alaptalan jelentése volt` : null];
      return [[...who, ...extra].filter(Boolean).join(' · '), quote(safe(item.note, NOTE_LIMIT + 20))].filter(Boolean).join('\n');
    });
    const more = entry.reports.length - shown.length;
    if (more > 0) blocks.push(`-# és még ${more} jelentés`);
    return [`**${entry.reports.length > 1 ? `Jelentették (${entry.reports.length})` : 'Jelentette'}**`, ...blocks];
  }

  duelLine(entry) {
    const { record = [0, 0], last } = entry.facts ?? {};
    const first = entry.reports[0];
    if (!first.reporter) return null;
    const [reporterWins, targetWins] = record;
    if (!last && reporterWins + targetWins === 0) return first.dueled ? null : line('Egymás ellen', 'nem játszottak');
    const parts = [`${safe(first.name, 32)} ${reporterWins}–${targetWins} ${safe(entry.name, 32)}`];
    if (last) {
      const how = [weaponName(last.weapon), last.headshot ? 'fejlövés' : null].filter(Boolean).join(', ');
      parts.push(`utoljára ${when(last.at)}: ${safe(last.targetWon ? entry.name : first.name, 32)} nyert${how ? ` (${how})` : ''}`);
    }
    return line('Egymás ellen', parts.join(' · '));
  }

  render(entry, { ping = false } = {}) {
    const status = STATUS[entry.status];
    const reasons = this.reasonsOf(entry);
    const last = entry.reports.at(-1);
    const text = (content) => new TextDisplayBuilder().setContent(content);
    const separator = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small);
    const container = new ContainerBuilder().setAccentColor(status.color ?? REASONS[reasons[0]].color);

    const head = text([
      `### ${status.title} #${entry.no} · ${reasons.map((id) => REASONS[id].label).join(', ')}`,
      `**${safe(entry.name, 40)}**`,
      steamLink(entry.target),
    ].join('\n'));
    if (entry.facts?.account?.avatarUrl) {
      container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(head)
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(entry.facts.account.avatarUrl)));
    } else {
      container.addTextDisplayComponents(head);
    }
    if (status.by && entry.by) {
      container.addTextDisplayComponents(text([
        `${status.by} <@${entry.by}> ${when(entry.closedAt ?? entry.claimedAt)}`, quote(safe(entry.outcome, OUTCOME_LIMIT + 20)),
      ].filter(Boolean).join('\n')));
    }
    container.addSeparatorComponents(separator()).addTextDisplayComponents(text(this.targetLines(entry).join('\n')));
    container.addSeparatorComponents(separator()).addTextDisplayComponents(text(
      [...this.reporterLines(entry), this.duelLine(entry)].filter(Boolean).join('\n').slice(0, 2400),
    ));
    container.addTextDisplayComponents(text(`-# ${[
      mapLabel(last.map) ? safe(mapLabel(last.map), 40) : null,
      last.players ? `${last.players} játékos volt fent` : null,
      last.left ? 'a jelentett már kilépett' : null,
      when(entry.at, 'f'),
    ].filter(Boolean).join(' · ')}`));

    const button = (action, label, style) => new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}${action}:${entry.no}`).setLabel(label).setStyle(style);
    const row = new ActionRowBuilder();
    if (entry.status === 'new') row.addComponents(button('claim', 'Átveszem', ButtonStyle.Primary));
    if (isOpen(entry)) {
      row.addComponents(button('resolve', 'Megoldva', ButtonStyle.Success), button('unfounded', 'Alaptalan', ButtonStyle.Secondary));
    } else {
      row.addComponents(button('reopen', 'Újranyitás', ButtonStyle.Secondary));
    }
    row.addComponents(new ButtonBuilder().setLabel('Steam-profil').setStyle(ButtonStyle.Link).setURL(`https://steamcommunity.com/profiles/${entry.target}`));
    if (this.connectUrl && isOpen(entry)) row.addComponents(new ButtonBuilder().setLabel('Csatlakozás').setStyle(ButtonStyle.Link).setURL(this.connectUrl));
    container.addSeparatorComponents(separator()).addActionRowComponents(row);
    return this.message(container, ping);
  }

  renderFollowUp(entry, fresh, { ping, reporters }) {
    const rows = fresh.slice(-3).map((item) => [
      `🚩 **Újabb jelentés #${entry.no}** · ${safe(entry.name, 40)} · ${REASONS[item.reason].label} · jelentette ${item.reporter ? safe(item.name, 40) : 'törölt játékos'}`,
      quote(safe(item.note, NOTE_LIMIT + 20)),
    ].filter(Boolean).join('\n'));
    if (reporters >= THIRD_REPORTER) rows.push(`-# Eddig ${reporters} játékos jelentette.`);
    return this.message(new TextDisplayBuilder().setContent(rows.join('\n')), ping);
  }

  // A rangok pingje a kártya fölött (V2-üzenetben nincs külön szövegmező); más említés nem értesít senkit.
  message(component, ping) {
    const roles = ping ? this.roleIds : [];
    return {
      components: [...(roles.length ? [new TextDisplayBuilder().setContent(roles.map((id) => `<@&${id}>`).join(' '))] : []), component],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [], roles },
    };
  }

  // --- Kezelés ---

  isReportInteraction(customId) { return typeof customId === 'string' && customId.startsWith(BUTTON_PREFIX); }

  async handleInteraction(interaction) {
    const [action, noText] = interaction.customId.slice(BUTTON_PREFIX.length).split(':');
    const no = toInt(noText);
    if (!await ensureMinimumStaffLevel(interaction, STAFF_LEVELS.PROBAIDOS_ADMIN, 'A jelentéseket csak az adminok kezelhetik.')) return;
    const tell = (content) => {
      const payload = { content, flags: MessageFlags.Ephemeral };
      return interaction.deferred || interaction.replied ? interaction.followUp(payload) : interaction.reply(payload);
    };
    const entry = this.find(no);
    if (entry && (entry.facts?.targetDiscord === interaction.user.id)) {
      await tell('Ez a jelentés rólad szól, ezért egy másik adminnak kell kezelnie.');
      return;
    }
    // A „Megoldva” előbb megkérdezi, mi lett az intézkedés (nem kötelező); az űrlapnak kell az első válasznak lennie.
    if (action === 'resolve' && interaction.isButton?.()) {
      if (!entry) await tell('Ez a jelentés már nincs meg a nyilvántartásban (90 napig őrizzük).');
      else await interaction.showModal(this.outcomeModal(entry));
      return;
    }
    await interaction.deferUpdate();
    let result;
    try {
      // Aki a jelentés után kötötte össze a Steam-fiókját, annál is.
      const own = await getLinkedSteamId(interaction.user.id);
      result = await this.change(no, (item) => {
        if (own && String(own) === item.target) return { unchanged: true, refused: 'Ez a jelentés rólad szól, ezért egy másik adminnak kell kezelnie.' };
        return this.act(item, action, interaction);
      });
    } catch (error) {
      console.error(`1v1 jelentések: a #${no} kezelése nem menthető: ${error.message}`);
      await tell('Ezt most nem sikerült elmenteni. Próbáld újra egy perc múlva.');
      return;
    }
    if (result?.refused) await tell(result.refused);
    else if (result?.unchanged) await tell('Ez a jelentés már nincs meg a nyilvántartásban (90 napig őrizzük).');
    // A visszautasításnál is: ha a kártya régi állapotot mutat, most frissül.
    await this.flush().catch((error) => this.warn(error));
  }

  act(entry, action, interaction) {
    const now = Date.now();
    const closed = !isOpen(entry);
    const refuse = (refused) => { entry.dirty = true; return { refused }; };
    if (action === 'claim') {
      if (closed) return refuse('Ezt a jelentést már lezárták.');
      if (entry.status === 'claimed') return refuse(`Ezt a jelentést már <@${entry.by}> kezeli.`);
      Object.assign(entry, { status: 'claimed', by: interaction.user.id, claimedAt: now });
    } else if (action === 'resolve' || action === 'unfounded') {
      if (closed) return refuse(`Ezt a jelentést már lezárta <@${entry.by}>.`);
      const outcome = action === 'resolve' ? oneLine(interaction.fields?.getTextInputValue('outcome'), OUTCOME_LIMIT) || null : null;
      Object.assign(entry, { status: action === 'resolve' ? 'resolved' : 'unfounded', by: interaction.user.id, closedAt: now, outcome });
    } else if (action === 'reopen') {
      if (!closed) return refuse('Ez a jelentés nyitva van.');
      Object.assign(entry, { status: 'new', by: null, claimedAt: null, closedAt: null, outcome: null });
    } else {
      return { unchanged: true };
    }
    entry.dirty = true;
    return {};
  }

  outcomeModal(entry) {
    return new ModalBuilder().setCustomId(`${BUTTON_PREFIX}resolve:${entry.no}`).setTitle(`Jelentés #${entry.no} lezárása`)
      .addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('outcome').setLabel('Mi lett az intézkedés? (nem kötelező)').setStyle(TextInputStyle.Short)
          .setPlaceholder('pl. kitiltva 7 napra').setMaxLength(OUTCOME_LIMIT).setRequired(false),
      ));
  }

  // --- Egy játékos adatainak törlése (arenaPlayerErasure.js) ---

  // A róla szóló ügyek (a kártyákkal együtt) törlődnek; amit ő jelentett, abban a neve és a SteamID-je. A törölt ügyek száma.
  async forget(steamId64) {
    const id = String(steamId64);
    const result = await this.update((state) => {
      let changed = 0;
      for (const entry of state.cases) {
        if (entry.target === id) {
          entry.erased = true;
          changed += 1;
          continue;
        }
        if (!entry.reports.some((item) => item.reporter === id)) continue;
        for (const item of entry.reports) if (item.reporter === id) Object.assign(item, { reporter: null, name: null, note: null });
        if (entry.facts && !entry.reports[0].reporter) Object.assign(entry.facts, { reporterDiscord: null, record: [0, 0], last: null });
        entry.dirty = true;
        changed += 1;
      }
      return changed ? { changed } : { changed, unchanged: true };
    });
    if (result.changed) this.flushSoon();
    return result.changed;
  }
}

module.exports = {
  ArenaReports,
  REASONS,
  _internal: { parseReport, COOLDOWN_MS, DAILY_LIMIT, MERGE_MS, MAX_PINGS_PER_HOUR, STRIKES, BLOCK_MS, KEEP_MS, RETRY_MS },
};

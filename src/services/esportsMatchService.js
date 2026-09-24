// Nagy tornák (S- és A-tier) meccsei a Liquipediáról:
// - meccskártya 1 órával kezdés előtt (Bo3/Bo5), ami élőben és a végén frissül,
// - napi menetrend reggel 10-kor (minden nagy meccs, a Bo1-ek is), ami a nap folyamán frissül.
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} = require('discord.js');
const { getJsonState, setJsonState } = require('../database');
const { fetchMatches, matchBaseKey, LIQUIPEDIA_BASE } = require('./esportsMatchSource');
const { renderMatchBanner } = require('./esportsMatchCard');

const STATE_KEY = 'esports_match_state';
const DEFAULT_CHANNEL_ID = '1552323400247021668';
const DEFAULT_POLL_INTERVAL_MS = 5 * 60 * 1000;
const CARD_LEAD_MS = 60 * 60 * 1000;
// Ha a bot épp nem futott, a már régen elkezdődött meccsekre nem küldünk utólag kártyát.
const CARD_LATE_POST_MS = 30 * 60 * 1000;
const SAME_MATCH_WINDOW_MS = 6 * 60 * 60 * 1000;
const CARD_GIVE_UP_MS = 10 * 60 * 60 * 1000;
const CARD_RETENTION_MS = 3 * 24 * 60 * 60 * 1000;
// A napi menetrend 10:00 és 14:00 között megy ki (egy esti újraindítás ne posztoljon "mai" listát).
const SCHEDULE_HOUR = 10;
const SCHEDULE_LAST_HOUR = 14;
const SCHEDULE_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_SCHEDULE_LINES = 40;
const CARD_FORMATS = /^Bo[35]$/i;
const TIMEZONE = 'Europe/Budapest';
const MATCHES_PAGE_URL = `${LIQUIPEDIA_BASE}/counterstrike/Liquipedia:Matches`;
const FAILURE_WARN_THRESHOLD = 3;
const FAILURE_REWARN_MS = 3 * 60 * 60 * 1000;

const COLORS = { upcoming: 0x3b82f6, major: 0xf5b301, live: 0xef4444, finished: 0x22c55e };
const PLATFORM_LABELS = {
  twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick', afreeca: 'AfreecaTV', afreecatv: 'AfreecaTV', soop: 'SOOP',
  trovo: 'Trovo', huya: 'Huya', douyu: 'Douyu', bilibili: 'Bilibili', facebook: 'Facebook', tiktok: 'TikTok',
};

// --- Mi számít "nagy meccsnek" ---
// S-tier tornák (Majorok, IEM, BLAST, PGL, ESL Pro League...) minden meccse. A Liquipedia A-tier
// kategóriája tág (kisebb kupák is beleesnek), ezért onnan csak az mehet, ahol legalább egy élcsapat
// játszik. Selejtezők soha.
const TOP_TEAMS = new Set([
  'vitality', 'spirit', 'mouz', 'faze', 'navi', 'natusvincere', 'g2', 'falcons', 'mongolz', 'themongolz', 'aurora',
  'furia', 'liquid', 'astralis', 'pain', '3dmax', 'heroic', 'virtuspro', 'eternalfire', 'big', 'fnatic', 'complexity',
  'nrg', 'm80', 'gamerlegion', 'legacy', 'mibr', 'imperial', 'b8', 'parivision', 'lynnvision', 'tyloo', 'passionua',
  'wildcard', 'saw', 'monte', 'ence', 'ninjasinpyjamas', 'nip', 'cloud9', 'betboom', 'nemiga', 'sangal', 'og', 'apeks',
  'bcgame', 'rareatom', 'gentlemates', 'fluxo', 'sharks', 'oddik', 'alliance', 'thehuns', 'huns',
]);
// Selejtezők, ESL Challenger League kupák és bemutatómeccsek nem számítanak nagy meccsnek.
const QUALIFIER_RE = /\bqual(?:ifier|ifiers|ification)?s?\b|\bqualifying\b|\bECL\b|\bcup #\d+|\bshowmatch\b/i;

function normalizeTeam(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/^team\s+/, '')
    .replace(/\s+(?:esports?|gaming|clan|team|club)$/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function hasTopTeam(match) {
  return [match.team1, match.team2].some((team) => team
    && (TOP_TEAMS.has(normalizeTeam(team.fullName)) || TOP_TEAMS.has(normalizeTeam(team.shortName))));
}

function isBigMatch(match) {
  const tournamentText = `${match.tournament?.name ?? ''} ${match.tournament?.stage ?? ''}`;
  if (QUALIFIER_RE.test(tournamentText)) {
    return false;
  }
  return match.tier === 1 || hasTopTeam(match);
}

function parseSnowflake(value) {
  const trimmed = String(value ?? '').trim();
  return /^\d{17,20}$/.test(trimmed) ? trimmed : null;
}

function isMajorMatch(match) {
  return /\bMajor\b/.test(match?.tournament?.name ?? '');
}

function teamName(team) {
  return team?.fullName ?? 'TBD';
}

function platformLabel(platform) {
  const key = String(platform ?? '').toLowerCase();
  return PLATFORM_LABELS[key] ?? (key ? key[0].toUpperCase() + key.slice(1) : 'Stream');
}

function budapestParts(ms) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
  return { dateKey: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

function hungarianDateLabel(ms) {
  return new Intl.DateTimeFormat('hu-HU', {
    timeZone: TIMEZONE, month: 'long', day: 'numeric', weekday: 'long',
  }).format(new Date(ms));
}

function sameMatch(a, b) {
  return a.baseKey === b.baseKey && Math.abs(a.startsAt - b.startsAt) <= SAME_MATCH_WINDOW_MS;
}

function statusOf(match, now) {
  if (match.finished) {
    return 'finished';
  }
  return now >= match.startsAt ? 'live' : 'upcoming';
}

function unix(ms) {
  return Math.floor(ms / 1000);
}

// --- Meccskártya ---

function buildStreamButtons(match) {
  const buttons = match.streams.slice(0, 4).map((stream) => new ButtonBuilder()
    .setStyle(ButtonStyle.Link)
    .setLabel(`📺 ${platformLabel(stream.platform)} · ${stream.channel}`.slice(0, 80))
    .setURL(stream.url));
  if (match.tournament.url) {
    buttons.push(new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel('Torna oldala (Liquipedia)')
      .setURL(match.tournament.url));
  }
  return buttons.length ? [new ActionRowBuilder().addComponents(buttons)] : [];
}

async function buildCardPayload(match, status) {
  const major = isMajorMatch(match);
  const t1 = teamName(match.team1);
  const t2 = teamName(match.team2);
  const s1 = match.score1 ?? 0;
  const s2 = match.score2 ?? 0;
  const tournamentLine = `🏆 **${match.tournament.name}**${match.tournament.stage ? ` · ${match.tournament.stage}` : ''}${match.format ? ` · ${match.format}` : ''}`;
  const streamLine = match.streams.length
    ? match.streams.slice(0, 4).map((stream) => `[${platformLabel(stream.platform)} · ${stream.channel}](${stream.url})`).join('  ·  ')
    : 'a torna oldalán (Liquipedia)';

  const lines = [];
  let title = `${t1}  vs  ${t2}`;
  let color = major ? COLORS.major : COLORS.upcoming;
  if (status === 'finished') {
    const winner = match.team1?.winner ? t1 : match.team2?.winner ? t2 : null;
    title = `${t1}  ${s1} : ${s2}  ${t2}`;
    color = COLORS.finished;
    lines.push(`**✅ Véget ért**${winner ? ` — **${winner}** nyert` : ''}`, tournamentLine);
  } else if (status === 'live') {
    color = COLORS.live;
    lines.push('**🔴 ÉLŐ — most megy!**', tournamentLine, '', `📊 **Állás:** ${t1} **${s1} : ${s2}** ${t2}`, `📺 **Közvetítés:** ${streamLine}`);
  } else {
    lines.push(major ? '**🌟 Major-meccs**' : '**⚔️ Közelgő nagy meccs**', tournamentLine, '',
      `🕒 **Kezdés:** <t:${unix(match.startsAt)}:F>  ·  <t:${unix(match.startsAt)}:R>`,
      `📺 **Közvetítés:** ${streamLine}`);
  }

  const fileName = `meccs-${status}.png`;
  const files = [];
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(title.slice(0, 256))
    .setDescription(lines.join('\n'));
  if (match.tournament.url) {
    embed.setURL(match.tournament.url);
  }
  try {
    files.push(new AttachmentBuilder(await renderMatchBanner(match, status), { name: fileName }));
    embed.setImage(`attachment://${fileName}`);
  } catch (error) {
    console.warn(`EsportsMatchService: banner hiba: ${error.message}`);
  }
  return { embeds: [embed], files, components: buildStreamButtons(match), allowedMentions: { parse: [] } };
}

// --- Napi menetrend ---

function scheduleLine(entry) {
  const t1 = entry.team1;
  const t2 = entry.team2;
  const meta = [entry.format, entry.stage].filter(Boolean).join(' · ');
  if (entry.status === 'finished') {
    const left = entry.winner === 1 ? `**${t1}**` : t1;
    const right = entry.winner === 2 ? `**${t2}**` : t2;
    return `✅ ${left} ${entry.score1 ?? 0} : ${entry.score2 ?? 0} ${right}${meta ? ` · ${meta}` : ''}`;
  }
  if (entry.status === 'live') {
    return `🔴 **ÉLŐ** · **${t1}** ${entry.score1 ?? 0} : ${entry.score2 ?? 0} **${t2}**${meta ? ` · ${meta}` : ''}`;
  }
  return `🕒 <t:${unix(entry.startsAt)}:t> · **${t1}** vs **${t2}**${meta ? ` · ${meta}` : ''}`;
}

function buildSchedulePayload(schedule) {
  const groups = new Map();
  for (const entry of [...schedule.entries].sort((a, b) => a.startsAt - b.startsAt)) {
    if (!groups.has(entry.tournament)) {
      groups.set(entry.tournament, []);
    }
    groups.get(entry.tournament).push(entry);
  }
  const lines = [`**${schedule.dateLabel}** · a következő 24 óra nagy meccsei (S- és A-tier)`];
  let count = 0;
  for (const [tournament, entries] of groups) {
    const major = /\bMajor\b/.test(tournament);
    lines.push('', `${major ? '🌟' : '🏆'} **${tournament}**`);
    for (const entry of entries) {
      if (count >= MAX_SCHEDULE_LINES) {
        break;
      }
      lines.push(scheduleLine(entry));
      count += 1;
    }
  }
  if (schedule.entries.length > count) {
    lines.push('', `…és még ${schedule.entries.length - count} meccs a Liquipedián.`);
  }
  if (schedule.pendingCount > 0) {
    lines.push('', `➕ Még ${schedule.pendingCount} meccs párosítása nem dőlt el.`);
  }
  const hasMajor = schedule.entries.some((entry) => /\bMajor\b/.test(entry.tournament));
  const embed = new EmbedBuilder()
    .setColor(hasMajor ? COLORS.major : COLORS.upcoming)
    .setTitle('📅 Mai nagy CS2 meccsek')
    .setURL(MATCHES_PAGE_URL)
    .setDescription(lines.join('\n').slice(0, 4000));
  const components = [new ActionRowBuilder().addComponents(new ButtonBuilder()
    .setStyle(ButtonStyle.Link)
    .setLabel('Teljes menetrend (Liquipedia)')
    .setURL(MATCHES_PAGE_URL))];
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

function toScheduleEntry(match, now) {
  return {
    baseKey: matchBaseKey(match),
    startsAt: match.startsAt,
    team1: teamName(match.team1),
    team2: teamName(match.team2),
    format: match.format,
    stage: match.tournament.stage,
    tournament: match.tournament.name,
    status: statusOf(match, now),
    score1: match.score1,
    score2: match.score2,
    winner: match.team1?.winner ? 1 : match.team2?.winner ? 2 : 0,
  };
}

class EsportsMatchService {
  constructor(client, options = {}) {
    this.client = client;
    this.enabled = options.enabled !== false;
    this.channelId = parseSnowflake(options.channelId) ?? DEFAULT_CHANNEL_ID;
    this.pollIntervalMs = Number.isFinite(options.pollIntervalMs)
      ? Math.max(2 * 60 * 1000, options.pollIntervalMs)
      : DEFAULT_POLL_INTERVAL_MS;
    this.fetchMatches = options.fetchMatches ?? fetchMatches;
    this.state = { cards: {}, schedule: null };
    this.timer = null;
    this.isRunning = false;
    this.isPolling = false;
    this.consecutiveFailures = 0;
    this.failureWarnedAt = 0;
  }

  async init() {
    if (!this.enabled || !this.channelId) {
      return;
    }
    const stored = await getJsonState(STATE_KEY);
    if (stored && typeof stored === 'object') {
      this.state = { cards: stored.cards ?? {}, schedule: stored.schedule ?? null };
    }
    this.isRunning = true;
    await this.poll();
  }

  stop() {
    this.isRunning = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  scheduleNext() {
    if (!this.isRunning) {
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.poll().catch((error) => console.error(`EsportsMatchService poll hiba: ${error.message}`));
    }, this.pollIntervalMs);
  }

  async saveState() {
    try {
      await setJsonState(STATE_KEY, this.state);
    } catch (error) {
      console.warn(`EsportsMatchService állapot mentési hiba: ${error.message}`);
    }
  }

  async ensureChannel() {
    const channel = this.client.channels.cache.get(this.channelId)
      ?? await this.client.channels.fetch(this.channelId).catch(() => null);
    return channel?.isTextBased?.() ? channel : null;
  }

  noteFailure(error) {
    this.consecutiveFailures += 1;
    const now = Date.now();
    if (!this.startupReported) {
      // Az indulás utáni első lekérés hibája fontos jelzés (pl. a Liquipedia nem érhető el a szerverről).
      this.startupReported = true;
      this.failureWarnedAt = now;
      console.warn(`EsportsMatchService: az első Liquipedia-lekérés sikertelen: ${error.message}`);
      return;
    }
    if (this.consecutiveFailures < FAILURE_WARN_THRESHOLD) {
      return;
    }
    if (this.failureWarnedAt && now - this.failureWarnedAt < FAILURE_REWARN_MS) {
      return;
    }
    this.failureWarnedAt = now;
    console.warn(`EsportsMatchService: a Liquipedia meccslista lekérése egymás után ${this.consecutiveFailures} alkalommal sikertelen (utolsó hiba: ${error.message}).`);
  }

  noteSuccess() {
    if (this.failureWarnedAt) {
      console.log(`EsportsMatchService: a Liquipedia meccslista újra elérhető (${this.consecutiveFailures} sikertelen lekérés után).`);
    }
    this.consecutiveFailures = 0;
    this.failureWarnedAt = 0;
  }

  needsRecent(now) {
    const cardWaiting = Object.values(this.state.cards).some((card) => !['finished', 'lost'].includes(card.status) && card.startsAt <= now);
    const scheduleWaiting = (this.state.schedule?.entries ?? []).some((entry) => entry.status !== 'finished' && entry.startsAt <= now);
    return cardWaiting || scheduleWaiting;
  }

  async poll() {
    if (this.isPolling) {
      return;
    }
    this.isPolling = true;
    try {
      const now = Date.now();
      let upcoming;
      let recent = [];
      try {
        // Külön kérjük az S- és az A-tier meccseket, mert a meccslista a szintet nem jelöli.
        const sTier = (await this.fetchMatches('upcoming', { tiers: '1' })).map((match) => ({ ...match, tier: 1 }));
        const aTier = (await this.fetchMatches('upcoming', { tiers: '2' })).map((match) => ({ ...match, tier: 2 }));
        upcoming = [...sTier, ...aTier].filter(isBigMatch);
        if (this.needsRecent(now)) {
          recent = await this.fetchMatches('recent', { tiers: '1,2' });
        }
      } catch (error) {
        this.noteFailure(error);
        return;
      }
      this.noteSuccess();

      const channel = await this.ensureChannel();
      if (!channel) {
        console.warn(`EsportsMatchService: nem található az e-sport csatorna (${this.channelId}).`);
        return;
      }
      const withKeys = (list) => list
        .filter((match) => match.team1 && match.team2)
        .map((match) => ({ ...match, baseKey: matchBaseKey(match) }));
      const upcomingKeyed = withKeys(upcoming);
      const recentKeyed = withKeys(recent);
      if (!this.startupReported) {
        this.startupReported = true;
        const nextCard = upcomingKeyed.find((match) => CARD_FORMATS.test(match.format ?? '') && match.startsAt > now);
        console.log(`✅ E-sport meccsfigyelő elindult: ${upcomingKeyed.length} nagy meccs a Liquipedián${nextCard ? `, a következő kártya: ${teamName(nextCard.team1)} vs ${teamName(nextCard.team2)}` : ''}`);
      }

      let changed = false;
      changed = (await this.updateCards(channel, upcomingKeyed, recentKeyed, now)) || changed;
      // Reggel előbb a napi áttekintés menjen ki, utána a közeli meccs kártyája.
      changed = (await this.updateSchedule(channel, upcoming, upcomingKeyed, recentKeyed, now)) || changed;
      changed = (await this.postNewCards(channel, upcomingKeyed, now)) || changed;
      changed = this.pruneCards(now) || changed;
      if (changed) {
        await this.saveState();
      }
    } catch (error) {
      console.error(`EsportsMatchService poll hiba: ${error.message}`);
    } finally {
      this.isPolling = false;
      this.scheduleNext();
    }
  }

  findCard(match) {
    return Object.entries(this.state.cards).find(([, card]) => sameMatch(card, match)) ?? null;
  }

  async postNewCards(channel, upcoming, now) {
    let changed = false;
    for (const match of upcoming) {
      if (!CARD_FORMATS.test(match.format ?? '') || match.finished) {
        continue;
      }
      const untilStart = match.startsAt - now;
      if (untilStart > CARD_LEAD_MS || -untilStart > CARD_LATE_POST_MS || this.findCard(match)) {
        continue;
      }
      const status = statusOf(match, now);
      try {
        const message = await channel.send(await buildCardPayload(match, status));
        this.state.cards[`${match.baseKey}@${match.startsAt}`] = {
          baseKey: match.baseKey,
          startsAt: match.startsAt,
          messageId: message.id,
          status,
          score1: match.score1,
          score2: match.score2,
          postedAt: now,
        };
        changed = true;
      } catch (error) {
        console.error(`EsportsMatchService: meccskártya küldése sikertelen (${match.baseKey}): ${error.message}`);
      }
    }
    return changed;
  }

  async updateCards(channel, upcoming, recent, now) {
    let changed = false;
    for (const [id, card] of Object.entries(this.state.cards)) {
      if (['finished', 'lost'].includes(card.status)) {
        continue;
      }
      const finishedMatch = recent.find((match) => match.finished && sameMatch(card, match));
      const current = finishedMatch ?? upcoming.find((match) => sameMatch(card, match));
      if (!current) {
        if (now - card.startsAt > CARD_GIVE_UP_MS) {
          card.status = 'lost';
          changed = true;
        }
        continue;
      }
      const status = statusOf(current, now);
      const differs = status !== card.status
        || current.score1 !== card.score1
        || current.score2 !== card.score2
        || current.startsAt !== card.startsAt;
      if (!differs) {
        continue;
      }
      try {
        const message = await channel.messages.fetch(card.messageId);
        const payload = await buildCardPayload(current, status);
        await message.edit({ ...payload, attachments: [] });
      } catch (error) {
        if (error?.code === 10008) {
          // Az üzenetet törölték: nem követjük tovább.
          card.status = 'lost';
          changed = true;
          continue;
        }
        console.error(`EsportsMatchService: meccskártya frissítése sikertelen (${id}): ${error.message}`);
        continue;
      }
      Object.assign(card, { status, score1: current.score1, score2: current.score2, startsAt: current.startsAt });
      changed = true;
    }
    return changed;
  }

  async updateSchedule(channel, rawUpcoming, upcoming, recent, now) {
    const { dateKey, hour } = budapestParts(now);
    let schedule = this.state.schedule;
    let changed = false;

    if (schedule?.dateKey !== dateKey && hour >= SCHEDULE_HOUR && hour < SCHEDULE_LAST_HOUR) {
      const windowEnd = now + SCHEDULE_WINDOW_MS;
      const entries = upcoming
        .filter((match) => match.startsAt <= windowEnd && !match.finished)
        .map((match) => toScheduleEntry(match, now));
      const pendingCount = rawUpcoming.filter((match) => (!match.team1 || !match.team2) && match.startsAt <= windowEnd).length;
      schedule = { dateKey, dateLabel: hungarianDateLabel(now), entries, pendingCount, messageId: null, signature: null };
      this.state.schedule = schedule;
      changed = true;
      if (entries.length > 0) {
        try {
          const payload = buildSchedulePayload(schedule);
          const message = await channel.send(payload);
          schedule.messageId = message.id;
          schedule.signature = JSON.stringify(payload.embeds[0].data.description);
        } catch (error) {
          console.error(`EsportsMatchService: napi menetrend küldése sikertelen: ${error.message}`);
        }
      }
      return changed;
    }

    if (!schedule?.messageId || !schedule.entries?.length) {
      return changed;
    }
    for (const entry of schedule.entries) {
      if (entry.status === 'finished') {
        continue;
      }
      const match = recent.find((item) => item.finished && sameMatch(entry, item))
        ?? upcoming.find((item) => sameMatch(entry, item));
      if (match) {
        Object.assign(entry, toScheduleEntry(match, now));
      }
    }
    const payload = buildSchedulePayload(schedule);
    const signature = JSON.stringify(payload.embeds[0].data.description);
    if (signature === schedule.signature) {
      return changed;
    }
    try {
      const message = await channel.messages.fetch(schedule.messageId);
      await message.edit(payload);
      schedule.signature = signature;
      changed = true;
    } catch (error) {
      if (error?.code === 10008) {
        schedule.messageId = null;
        changed = true;
      } else {
        console.error(`EsportsMatchService: napi menetrend frissítése sikertelen: ${error.message}`);
      }
    }
    return changed;
  }

  pruneCards(now) {
    let changed = false;
    for (const [id, card] of Object.entries(this.state.cards)) {
      if (now - card.startsAt > CARD_RETENTION_MS) {
        delete this.state.cards[id];
        changed = true;
      }
    }
    return changed;
  }
}

module.exports = EsportsMatchService;
module.exports.buildCardPayload = buildCardPayload;
module.exports.buildSchedulePayload = buildSchedulePayload;
module.exports.toScheduleEntry = toScheduleEntry;
module.exports.hungarianDateLabel = hungarianDateLabel;
module.exports.isBigMatch = isBigMatch;

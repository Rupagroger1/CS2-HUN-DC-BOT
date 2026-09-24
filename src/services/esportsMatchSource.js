// Liquipedia meccslista (Counter-Strike): közelgő, élő és lejátszott meccsek a nagy tornákról.
//
// Liquipedia API-szabályok (https://liquipedia.net/api-terms-of-use):
// - egyedi, elérhetőséget tartalmazó User-Agent,
// - gzip tömörítés,
// - "action=parse" kérésből legfeljebb 1 / 30 másodperc,
// - a tartalom CC-BY-SA 3.0, a Liquipediát forrásként fel kell tüntetni.
const { decodeEntities } = require('./esportsNewsText');

const LIQUIPEDIA_BASE = 'https://liquipedia.net';
const API_URL = `${LIQUIPEDIA_BASE}/counterstrike/api.php`;
const USER_AGENT = 'CS2-HUN-DC-BOT/1.0 (https://discord.gg/cs2hun)';
// S-tier és A-tier: a "nagy tornák" (Majorok, IEM, BLAST, PGL, ESL Pro League stb.).
const DEFAULT_TIERS = '1,2';
const MIN_PARSE_INTERVAL_MS = 31_000;
const REQUEST_TIMEOUT_MS = 20_000;
const CACHE_TTL_MS = 4 * 60 * 1000;

let lastParseAt = 0;
let parseQueue = Promise.resolve();
const cache = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Az összes Liquipedia parse-kérés egy sorban, legalább 31 mp-es közökkel fut.
function scheduleParse(task) {
  const run = parseQueue.then(async () => {
    const wait = lastParseAt + MIN_PARSE_INTERVAL_MS - Date.now();
    if (wait > 0) {
      await sleep(wait);
    }
    try {
      return await task();
    } finally {
      lastParseAt = Date.now();
    }
  });
  parseQueue = run.catch(() => {});
  return run;
}

async function parseWikitext(text) {
  return scheduleParse(async () => {
    const url = new URL(API_URL);
    url.searchParams.set('action', 'parse');
    url.searchParams.set('format', 'json');
    url.searchParams.set('prop', 'text');
    url.searchParams.set('contentmodel', 'wikitext');
    url.searchParams.set('disablelimitreport', '1');
    url.searchParams.set('text', text);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, 'Accept-Encoding': 'gzip', Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) {
        const error = new Error(`Liquipedia válasz: ${response.status}`);
        error.status = response.status;
        throw error;
      }
      const json = await response.json();
      const html = json?.parse?.text?.['*'];
      if (typeof html !== 'string') {
        throw new Error(`Liquipedia hibás válasz: ${JSON.stringify(json?.error ?? json).slice(0, 200)}`);
      }
      return html;
    } catch (error) {
      if (error?.name === 'AbortError') {
        const timeoutError = new Error('Liquipedia lekérés timeout');
        timeoutError.code = 'LIQUIPEDIA_TIMEOUT';
        throw timeoutError;
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  });
}

function absoluteUrl(path) {
  if (!path) {
    return null;
  }
  const decoded = decodeEntities(path);
  return decoded.startsWith('http') ? decoded : `${LIQUIPEDIA_BASE}${decoded}`;
}

// "/commons/images/thumb/3/3d/Astralis_2020_allmode.png/41px-Astralis_2020_allmode.png" -> eredeti kép
function originalImageUrl(src) {
  if (!src) {
    return null;
  }
  const match = src.match(/^(.*)\/thumb\/(.+?\.(?:png|jpe?g|svg|webp|gif))\/[^/]+$/i);
  const path = match ? `${match[1]}/${match[2]}` : src;
  // Az SVG-t a canvas nem mindig tudja betölteni: annak a PNG előnézetét kérjük.
  if (/\.svg$/i.test(path) && match) {
    return absoluteUrl(src.replace(/\/\d+px-/, '/300px-'));
  }
  return absoluteUrl(path);
}

function stripTags(html) {
  return decodeEntities(String(html ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function parseOpponent(html) {
  if (!html) {
    return null;
  }
  const nameMatch = html.match(/<span class="name"[^>]*>(?:<a [^>]*title="([^"]*)"[^>]*>)?([^<]*)/);
  const shortName = stripTags(nameMatch?.[2] ?? '');
  if (!shortName || /^tbd$/i.test(shortName)) {
    return null;
  }
  const fullName = decodeEntities(nameMatch?.[1] ?? shortName).replace(/\s*\(page does not exist\)\s*$/i, '').trim();
  // Sötét hátterű bannerhez a "darkmode" logót választjuk, különben az "allmode"-ot.
  const darkLogo = html.match(/team-template-darkmode[\s\S]*?<img [^>]*src="([^"]+)"/);
  const anyLogo = [...html.matchAll(/<span class="team-template-image-icon(?![^"]*lightmode)[^"]*"[\s\S]*?<img [^>]*src="([^"]+)"/g)][0];
  return {
    shortName,
    fullName: fullName || shortName,
    logoUrl: originalImageUrl(darkLogo?.[1] ?? anyLogo?.[1] ?? null),
    winner: /match-info-header-winner/.test(html.slice(0, 200)),
  };
}

function parseMatchBlock(block) {
  const timestamp = Number((block.match(/data-timestamp="(\d+)"/) ?? [])[1]);
  if (!Number.isFinite(timestamp)) {
    return null;
  }
  const headerEnd = block.indexOf('match-info-tournament');
  const header = headerEnd > 0 ? block.slice(0, headerEnd) : block;
  const parts = header.split('<div class="match-info-header-opponent').slice(1).map((part) => `<div class="match-info-header-opponent${part}`);
  const team1 = parseOpponent(parts[0]);
  const team2 = parseOpponent(parts[1]);

  const scores = [...header.matchAll(/match-info-header-scoreholder-score(?:\s[^"]*)?">([^<]*)</g)].map((m) => stripTags(m[1]));
  const format = (header.match(/scoreholder-lower">\(([^)]+)\)/) ?? [])[1] ?? null;

  const tournamentMatch = block.match(/match-info-tournament-name"><a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
  const tournamentPath = decodeEntities(tournamentMatch?.[1] ?? '');
  const tournamentText = stripTags(tournamentMatch?.[2] ?? '');
  const [tournamentName, ...stageParts] = tournamentText.split(' - ');
  const iconArea = block.slice(block.indexOf('match-info-tournament'));
  const tournamentIcon = (iconArea.match(/darkmode[\s\S]*?<img [^>]*src="([^"]+)"/) ?? [])[1]
    ?? [...iconArea.matchAll(/<img [^>]*src="([^"]+)"/g)].map((m) => m[1]).find((src) => !/lightmode/i.test(src))
    ?? null;

  const streams = [];
  for (const match of block.matchAll(/href="(\/counterstrike\/Special:Stream\/([^/"]+)\/([^"]+))"/g)) {
    const url = absoluteUrl(match[1]);
    if (!streams.some((stream) => stream.url === url)) {
      let channel = decodeEntities(match[3]);
      try {
        channel = decodeURIComponent(channel);
      } catch {
        // hibás %-kódolás: marad az eredeti
      }
      streams.push({ platform: decodeEntities(match[2]), channel: channel.replace(/_/g, ' '), url });
    }
  }

  const toScore = (value) => (value !== undefined && /^\d+$/.test(value) ? Number(value) : null);
  return {
    startsAt: timestamp * 1000,
    finished: /data-finished="finished"/.test(block),
    team1,
    team2,
    score1: toScore(scores[0]),
    score2: toScore(scores[1]),
    format,
    tournament: {
      name: tournamentName || tournamentText || 'Ismeretlen torna',
      stage: stageParts.join(' - ') || null,
      path: tournamentPath,
      url: absoluteUrl(tournamentPath),
      iconUrl: originalImageUrl(tournamentIcon),
    },
    streams,
  };
}

function parseMatchTicker(html) {
  return String(html ?? '')
    .split('<div class="match-info">')
    .slice(1)
    .map(parseMatchBlock)
    .filter(Boolean);
}

// A meccs azonosítója: torna + szakasz + a két csapat. (A kezdési idő csúszhat, ezért az nincs benne.)
function matchBaseKey(match) {
  const team = (t) => (t?.fullName ?? 'TBD').toLowerCase();
  return `${match.tournament.path}|${team(match.team1)}|${team(match.team2)}|${match.format ?? ''}`;
}

async function fetchMatches(type, { tiers = DEFAULT_TIERS, limit = 50, maxAgeMs = CACHE_TTL_MS } = {}) {
  const cacheKey = `${type}|${tiers}|${limit}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < maxAgeMs) {
    return cached.matches;
  }
  const text = `{{#invoke:Lua|invoke|module=MatchTicker/Custom|fn=mainPage|dev=false|type=${type}|limit=${limit}|filterbuttons-liquipediatier=${tiers}}}`;
  const matches = parseMatchTicker(await parseWikitext(text));
  cache.set(cacheKey, { fetchedAt: Date.now(), matches });
  return matches;
}

module.exports = {
  LIQUIPEDIA_BASE,
  USER_AGENT,
  fetchMatches,
  matchBaseKey,
  parseMatchTicker,
};

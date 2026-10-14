// A rangkártya-szerkesztő (/kartya) végpontjainak közös része. A functions/ mappán kívül van, így nem lesz belőle útvonal.
//
// Kétféle hívó van:
//  - a bot: Bearer SYNC_TOKEN (ugyanaz a titok, mint a /api/push-nál; a botnál WEBSITE_SYNC_TOKEN);
//  - a böngésző: az x-card-session fejlécben a személyes link azonosítója (a bot nyitotta, 15 percig él).
// A kreditet és a tulajdont a bot kezeli a saját adatbázisában; itt csak a munkamenet és a mentési kérés él (D1).

export const SESSION_HEADER = 'x-card-session';
const SID_PATTERN = /^[A-Za-z0-9_-]{40,64}$/;
const USER_ID_PATTERN = /^\d{5,25}$/;
const ITEM_PATTERN = /^[A-Za-z0-9_-]{1,96}$/;
const ACCENT_PATTERN = /^#[0-9a-f]{6}$/;
// A bot a lejárat után még ennyi ideig feldolgozza az utolsó pillanatban leadott mentést.
export const ORDER_GRACE_MS = 2 * 60_000;

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export function isConfigured(env) {
  return Boolean(env.SYNC_TOKEN && env.CARD_DB);
}

// Időzítésfüggetlen összehasonlítás: mindkét oldal SHA-256 lenyomatát vetjük össze.
export async function isBot(request, env) {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '');
  if (!match || !env.SYNC_TOKEN) return false;
  const encoder = new TextEncoder();
  const [given, expected] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(match[1].trim())),
    crypto.subtle.digest('SHA-256', encoder.encode(env.SYNC_TOKEN)),
  ]);
  return crypto.subtle.timingSafeEqual(given, expected);
}

export function sessionIdFrom(request) {
  const sid = request.headers.get(SESSION_HEADER) ?? '';
  return SID_PATTERN.test(sid) ? sid : null;
}

export function isSessionId(value) {
  return typeof value === 'string' && SID_PATTERN.test(value);
}

export function isUserId(value) {
  return typeof value === 'string' && USER_ID_PATTERN.test(value);
}

// A méretkorlát bájtban számít, és a bejelentett hossz alapján már a beolvasás előtt érvényesül.
export async function readJson(request, maxBytes) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return { error: 'too_large' };
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > maxBytes) return { error: 'too_large' };
  try {
    return { data: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { error: 'invalid_json' };
  }
}

// A böngészőtől érkező kívánt állapot: minden mező üres (alapértelmezett) vagy egy rövid azonosító, a szín #rrggbb.
// Hogy az azonosító létezik-e, és mennyibe kerül, azt a bot dönti el.
export function parseSelection(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const selection = {};
  for (const key of ['theme', 'frame', 'glow']) {
    const item = value[key];
    if (item === null || item === undefined) {
      selection[key] = null;
    } else if (typeof item === 'string' && ITEM_PATTERN.test(item)) {
      selection[key] = item;
    } else {
      return null;
    }
  }
  const accent = value.accent;
  if (accent === null || accent === undefined) {
    selection.accent = null;
  } else if (typeof accent === 'string' && ACCENT_PATTERN.test(accent.toLowerCase())) {
    selection.accent = accent.toLowerCase();
  } else {
    return null;
  }
  return selection;
}

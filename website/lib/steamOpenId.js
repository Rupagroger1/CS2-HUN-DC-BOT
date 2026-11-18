// A Steam-belépés (OpenID 2.0) ellenőrzése, közösen a skinválasztónak (/api/skins/callback) és a Discord–Steam
// párosításnak (/api/link/callback). A functions/ mappán kívül van, így nem lesz belőle útvonal.
//
// A Steam visszatérési válaszát magával a Steammel ellenőriztetjük (check_authentication), csak utána hiszünk a
// SteamID-nek. A jelszót, e-mailt nem látjuk: a Steam csak azt igazolja, hogy a belépő melyik fiók gazdája.

export const STEAM_OPENID = 'https://steamcommunity.com/openid/login';
const CLAIMED_ID = /^https:\/\/steamcommunity\.com\/openid\/id\/(7656119\d{10})$/;
// Ezeknek a mezőknek a Steam aláírása alatt kell lenniük (különben a nem aláírt mezőt bárki átírhatná).
const MUST_BE_SIGNED = ['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce'];
// A Steam válasza ennyi ideig használható fel: egy kiszivárgott visszatérési linkkel később nem lehet belépni.
const MAX_NONCE_AGE_MS = 5 * 60_000;
const STEAM_TIMEOUT_MS = 8000;
const PROFILE_TIMEOUT_MS = 2500;
const MAX_NAME_LENGTH = 64;
const AVATAR_PATTERN = /^[0-9a-f]{40}$/;

// A Steam belépési oldalának címe: a belépés után a returnTo címre tér vissza.
export function steamLoginUrl(origin, returnTo) {
  const steam = new URL(STEAM_OPENID);
  steam.search = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': returnTo,
    'openid.realm': origin,
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
  }).toString();
  return steam.toString();
}

// A response_nonce az OpenID szerint a kiállítás idejével kezdődik (pl. „2026-10-28T10:00:00Z…”).
function freshNonce(nonce) {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)/.exec(nonce ?? '');
  const issued = match ? Date.parse(match[1]) : NaN;
  const age = Date.now() - issued;
  return Number.isFinite(issued) && age <= MAX_NONCE_AGE_MS && age >= -60_000;
}

async function verifyWithSteam(params) {
  const body = new URLSearchParams();
  for (const [key, value] of params) {
    if (key.startsWith('openid.')) body.set(key, value);
  }
  body.set('openid.mode', 'check_authentication');
  try {
    const response = await fetch(STEAM_OPENID, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(STEAM_TIMEOUT_MS),
    });
    return response.ok && /(?:^|\n)is_valid:true(?:\n|$)/.test(await response.text());
  } catch {
    return false;
  }
}

// A Steam visszatérési válaszának ellenőrzése. expectedReturnTo: pontosan az a cím, amit a belépésnél megadtunk.
// Eredmény: { steamid } vagy { error: 'cancel' | 'login' | 'expired' | 'steam' }.
export async function verifySteamLogin(params, expectedReturnTo) {
  if (params.get('openid.mode') === 'cancel') return { error: 'cancel' };
  const claimed = CLAIMED_ID.exec(params.get('openid.claimed_id') ?? '');
  const wellFormed = claimed
    && params.get('openid.mode') === 'id_res'
    && params.get('openid.op_endpoint') === STEAM_OPENID
    && params.get('openid.identity') === params.get('openid.claimed_id')
    && params.get('openid.return_to') === expectedReturnTo
    && MUST_BE_SIGNED.every((field) => (params.get('openid.signed') ?? '').split(',').includes(field));
  if (!wellFormed) return { error: 'login' };
  if (!freshNonce(params.get('openid.response_nonce'))) return { error: 'expired' };
  if (!(await verifyWithSteam(params))) return { error: 'steam' };
  return { steamid: claimed[1] };
}

export function avatarHash(url) {
  const match = /\/([0-9a-f]{40})(?:_medium|_full)?\.jpg$/.exec(url ?? '');
  return match ? match[1] : null;
}

export function steamAvatarUrl(hash, size = 'medium') {
  return typeof hash === 'string' && AVATAR_PATTERN.test(hash)
    ? `https://avatars.fastly.steamstatic.com/${hash}_${size}.jpg`
    : null;
}

function xmlField(xml, tag) {
  const match = new RegExp(`<${tag}>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))</${tag}>`).exec(xml);
  return match ? (match[1] ?? match[2] ?? '') : '';
}

// A név és a profilkép (lenyomat) a nyilvános Steam-profilból (kulcs nélkül). Ha a Steam lassú vagy a profil privát,
// név nélkül megyünk tovább: az oldal ilyenkor a SteamID-t mutatja.
export async function fetchSteamProfile(steamid) {
  try {
    const response = await fetch(`https://steamcommunity.com/profiles/${steamid}/?xml=1`, {
      signal: AbortSignal.timeout(PROFILE_TIMEOUT_MS),
    });
    if (!response.ok) return { name: null, avatar: null };
    const xml = (await response.text()).slice(0, 64 * 1024);
    // eslint-disable-next-line no-control-regex
    const name = xmlField(xml, 'steamID').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_NAME_LENGTH);
    return { name: name || null, avatar: avatarHash(xmlField(xml, 'avatarMedium').trim()) };
  } catch {
    return { name: null, avatar: null };
  }
}

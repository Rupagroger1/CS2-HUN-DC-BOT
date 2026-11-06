// GET /api/skins/login?state=…[&to=/útvonal] – átirányítás a Steam belépési oldalára (OpenID). A state-et az oldal (skins.js,
// vagy bármelyik oldalon a felső sáv fiókgombja: site.js) a böngészőfülben tárolja, és belépés után csak akkor fogadja
// el a kulcsot, ha visszakapta: így más nem léptethet be valakit a saját fiókjába egy előre elkészített linkkel.
// A „to” az oldal, ahová a belépés után visszatér (csak a returnPath által engedett helyi útvonal; alapból /skins).
import { STEAM_OPENID, callbackUrl, isState, returnPath } from '../../../lib/skinsApi.js';

export function onRequestGet({ request }) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state');
  const to = returnPath(url.searchParams.get('to'));
  if (!isState(state)) return Response.redirect(`${url.origin}${to ?? '/skins'}#error=state`, 302);

  const returnTo = callbackUrl(url.origin, state, to);
  const steam = new URL(STEAM_OPENID);
  steam.search = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': returnTo,
    'openid.realm': url.origin,
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
  }).toString();
  return new Response(null, { status: 302, headers: { location: steam.toString(), 'cache-control': 'no-store' } });
}

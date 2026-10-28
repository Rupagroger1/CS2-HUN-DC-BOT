// GET /api/skins/login?state=… – átirányítás a Steam belépési oldalára (OpenID). A state-et az oldal (skins.js) a
// böngészőfülben tárolja, és belépés után csak akkor fogadja el a kulcsot, ha visszakapta: így más nem léptethet be
// valakit a saját fiókjába egy előre elkészített linkkel.
import { STEAM_OPENID, isState } from '../../../lib/skinsApi.js';

export function onRequestGet({ request }) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state');
  if (!isState(state)) return Response.redirect(`${url.origin}/skins#error=state`, 302);

  const returnTo = `${url.origin}/api/skins/callback?state=${state}`;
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

// GET /api/skins/login?state=…[&to=/útvonal] – átirányítás a Steam belépési oldalára (OpenID). A state-et az oldal (skins.js,
// vagy bármelyik oldalon a felső sáv fiókgombja: site.js) a böngészőfülben tárolja, és belépés után csak akkor fogadja
// el a kulcsot, ha visszakapta: így más nem léptethet be valakit a saját fiókjába egy előre elkészített linkkel.
// A „to” az oldal, ahová a belépés után visszatér (csak a returnPath által engedett helyi útvonal; alapból /skins).
import { callbackUrl, isState, returnPath } from '../../../lib/skinsApi.js';
import { steamLoginUrl } from '../../../lib/steamOpenId.js';

export function onRequestGet({ request }) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state');
  const to = returnPath(url.searchParams.get('to'));
  if (!isState(state)) return Response.redirect(`${url.origin}${to ?? '/skins'}#error=state`, 302);

  const steam = steamLoginUrl(url.origin, callbackUrl(url.origin, state, to));
  return new Response(null, { status: 302, headers: { location: steam, 'cache-control': 'no-store' } });
}

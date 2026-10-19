// Átirányítások a végleges címre (https://cs2hun.hu), hogy ne legyen több azonos oldal a keresőkben:
//  - a régi cs2hun.pages.dev cím → cs2hun.hu (kivétel az /api/ útvonal: a bot ide tölti fel a pillanatképet, ezt nem szabad átirányítani);
//  - a www.cs2hun.hu → cs2hun.hu.
// Az előnézeti címek (pl. valami.cs2hun.pages.dev) nem érintettek.
const FINAL_HOST = 'cs2hun.hu';
const REDIRECTED_HOSTS = {
  'cs2hun.pages.dev': (pathname) => !pathname.startsWith('/api/'),
  'www.cs2hun.hu': () => true,
};

export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  const applies = REDIRECTED_HOSTS[url.hostname];
  if (applies?.(url.pathname)) {
    url.hostname = FINAL_HOST;
    url.port = '';
    return Response.redirect(url.toString(), 301);
  }
  const response = await next();
  // A _headers fájl a Functions válaszaira (/api/…) nem vonatkozik: ezeket a fejléceket itt tesszük rájuk.
  if (url.pathname.startsWith('/api/')) {
    const res = new Response(response.body, response);
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('X-Robots-Tag', 'noindex');
    return res;
  }
  return response;
}

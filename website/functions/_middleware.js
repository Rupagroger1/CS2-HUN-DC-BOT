// A régi cs2hun.pages.dev cím a végleges tartományra (cs2hun.hu) irányít át, így nincs két azonos oldal a keresőkben.
// Kivétel az /api/ útvonal: a bot ide tölti fel a pillanatképet (WEBSITE_SYNC_URL), ezt nem szabad átirányítani.
// Az előnézeti címek (pl. valami.cs2hun.pages.dev) nem érintettek.
const OLD_HOST = 'cs2hun.pages.dev';
const NEW_HOST = 'cs2hun.hu';

export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (url.hostname === OLD_HOST && !url.pathname.startsWith('/api/')) {
    url.hostname = NEW_HOST;
    url.port = '';
    return Response.redirect(url.toString(), 301);
  }
  return next();
}

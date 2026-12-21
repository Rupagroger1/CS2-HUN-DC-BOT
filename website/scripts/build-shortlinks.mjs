// A Community oldal (/kozosseg) szekcióinak rövid, megosztható linkjei: cs2hun.hu/bot, /gyik … Ezek kis
// statikus oldalak, saját megosztási képpel és szöveggel (a Discord, a Messenger stb. ezt mutatja a link mellett), és
// azonnal továbbvisznek a Community oldal megfelelő részére (/kozosseg#toplista …). Erre azért van szükség, mert a #
// utáni részt a Discord nem kapja meg. (A 2026. novemberi újratervezés előtt ezek a részek a főoldalon voltak.)
//
//   node scripts/build-shortlinks.mjs      → public/<név>.html (a Cloudflare Pages /<név> címen szolgálja ki)
//
// Az oldalak nem kerülnek a keresőkbe (noindex), a Community oldal a kanonikus. A megosztási képek a scripts/og-split.html
// sablonból készülnek (PAGES táblázat; node scripts/render-og.mjs <név>); a kép neve minden cseréhez új legyen (a Discord URL szerint
// gyorsítótáraz). Új rövid linknél a public/_routes.json "include" listájába is vedd fel (a www → cs2hun.hu átirányítás miatt).
// A /frissitesek nem rövid link, hanem önálló oldal (public/frissitesek.html, mind a 15 frissítés): azt kézzel szerkeszd.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stampHtml } from './stamp-assets.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '..', 'public');
const ORIGIN = 'https://cs2hun.hu';

// név (a cím: /név), a Community oldal horgonya, az oldal címe (h1), a megosztás címe és leírása, a kép és a leírása, a gomb felirata.
// A megosztás címe csak a név és a rész neve („Counter-Strike 2 Hungary toplista”): a mondatot a megosztási kép mondja el.
const LINKS = [
  {
    name: 'rolunk', hash: 'rolunk', heading: 'Rólunk', button: 'Tovább a bemutatkozáshoz',
    title: 'Counter-Strike 2 Hungary bemutatkozás',
    description: 'Magyarország legnagyobb és legaktívabb CS2-közössége, 2023 óta: Discord-szerver, saját bot és 1v1 szerver.',
    image: 'og-rolunk-8.jpg', alt: 'CS2 HUN – Rólunk, a célkereszt logóval',
  },
  {
    name: 'miert', hash: 'miert', heading: 'Miért itt?', button: 'Tovább: miért itt?',
    title: 'Counter-Strike 2 Hungary funkciók',
    description: 'Csapattárs-keresés, CS2-hírek magyarul, szintek és rangok, saját hangszobák és nyereményjátékok.',
    image: 'og-miert-7.jpg', alt: 'CS2 HUN – Miért itt?, két szövegbuborékkal',
  },
  {
    name: 'modok', hash: 'modok', heading: 'Módok', button: 'Tovább a módokhoz',
    title: 'Counter-Strike 2 Hungary játékmódok',
    description: 'Csapattárs-keresés Premierhez, Versengőhöz, Szárnysegédhez, Rohamhoz és Faceithez.',
    image: 'og-modok-7.jpg', alt: 'CS2 HUN – Játékmódok, „5v5” felirattal',
  },
  {
    name: 'bot', hash: 'bot', heading: 'A CS2 HUN bot', button: 'Tovább a bothoz',
    title: 'Counter-Strike 2 Hungary bot',
    description: 'A szerver saját Discord-botja: csapatkeresés, szintek és rangok, kredit, CS2-hírek magyarul, moderáció.',
    image: 'og-bot-7.jpg', alt: 'CS2 HUN – A bot, profilkártyával',
  },
  // A /toplista 2026 novembere óta önálló oldal (public/toplista.html: a Discord és az 1v1 Aréna toplistája); a heti nézete
  // innen nyílik.
  {
    name: 'heti-toplista', hash: 'heti-toplista', target: '/toplista#heti-toplista', heading: 'Heti toplista', button: 'Tovább a heti toplistához',
    title: 'Counter-Strike 2 Hungary heti toplista',
    description: 'A hét legaktívabb tagjai, üzenetek és hangban töltött idő alapján. Hétfőnként újraindul.',
    image: 'og-heti-toplista-7.jpg', alt: 'CS2 HUN – Heti toplista, dobogóval',
  },
  {
    name: 'szabalyzat', hash: 'szabalyzat', heading: 'Szabályzat', button: 'Tovább a szabályzathoz',
    title: 'Counter-Strike 2 Hungary szabályzat',
    description: 'A CS2 Hungary Discord-szerver szabályai: csalás, többfiókozás, diszkrimináció és mérgező viselkedés nélkül, egymást tisztelve.',
    image: 'og-szabalyzat-7.jpg', alt: 'CS2 HUN – Szabályzat, paragrafusjellel',
  },
  {
    name: 'gyik', hash: 'gyik', heading: 'Gyakori kérdések', button: 'Tovább a kérdésekhez',
    title: 'Counter-Strike 2 Hungary GYIK',
    description: 'Gyakori kérdések a közösségről, a botról és az 1v1 Arénáról.',
    image: 'og-gyik-7.jpg', alt: 'CS2 HUN – Gyakori kérdések, kérdőjellel',
  },
];

const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function page(link) {
  const target = link.target ?? `/kozosseg#${link.hash}`;
  const url = `${ORIGIN}/${link.name}`;
  const image = `${ORIGIN}/img/${link.image}`;
  return `<!doctype html>
<html lang="hu">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <!-- Rövid, megosztható link a főoldal egy részére: saját megosztási képpel és szöveggel, és azonnal továbbvisz a
       ${esc(target)} részre. Generált fájl: a scripts/build-shortlinks.mjs készíti, ott szerkeszd. -->
  <meta http-equiv="refresh" content="0; url=${esc(target)}">
  <title>${esc(link.title.includes('Counter-Strike 2 Hungary') ? link.title : `${link.title} | CS2 Hungary`)}</title>
  <meta name="description" content="${esc(link.description)}">
  <meta name="robots" content="noindex, follow">
  <meta name="theme-color" content="#0b110e">
  <meta name="color-scheme" content="dark">
  <link rel="icon" type="image/png" href="/img/favicon-64.png">
  <link rel="apple-touch-icon" href="/img/apple-touch-icon.png">

  <meta property="og:type" content="website">
  <meta property="og:locale" content="hu_HU">
  <meta property="og:url" content="${esc(url)}">
  <meta property="og:title" content="${esc(link.title)}">
  <meta property="og:description" content="${esc(link.description)}">
  <meta property="og:image" content="${esc(image)}">
  <meta property="og:image:type" content="image/jpeg">
  <meta property="og:image:width" content="2400">
  <meta property="og:image:height" content="1260">
  <meta property="og:image:alt" content="${esc(link.alt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(link.title)}">
  <meta name="twitter:description" content="${esc(link.description)}">
  <meta name="twitter:image" content="${esc(image)}">
  <meta name="twitter:image:alt" content="${esc(link.alt)}">

  <script src="/boot.js"></script>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <main class="notfound">
    <img src="/img/logo-96.png" alt="" width="56" height="56">
    <h1 class="notfound__title">${esc(link.heading)}</h1>
    <p class="section__sub">Ha nem visz tovább magától, kattints a gombra.</p>
    <a class="btn btn--primary btn--lg" href="${esc(target)}">${esc(link.button)}</a>
  </main>
</body>
</html>
`;
}

for (const link of LINKS) {
  const file = path.join(publicDir, `${link.name}.html`);
  fs.writeFileSync(file, stampHtml(page(link)));
  if (!fs.existsSync(path.join(publicDir, 'img', link.image))) console.warn(`Figyelem: hiányzik a kép: img/${link.image}`);
}
console.log(`Kész: ${LINKS.length} rövid link (${LINKS.map((link) => '/' + link.name).join(', ')}).`);

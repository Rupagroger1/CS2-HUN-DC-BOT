// A főoldal szekcióinak rövid, megosztható linkjei: cs2hun.hu/toplista, /bot, /gyik … Ezek kis statikus oldalak, saját
// megosztási képpel és szöveggel (a Discord, a Messenger stb. ezt mutatja a link mellett), és azonnal továbbvisznek a
// főoldal megfelelő részére (/#toplista …). Erre azért van szükség, mert a # utáni részt a Discord nem kapja meg, így a
// cs2hun.hu/#bot mindig a főoldal képét mutatná.
//
//   node scripts/build-shortlinks.mjs      → public/<név>.html (a Cloudflare Pages /<név> címen szolgálja ki)
//
// Az oldalak nem kerülnek a keresőkbe (noindex), a főoldal a kanonikus. A megosztási képek a scripts/og-card.html
// sablonból készülnek (node scripts/render-og.mjs <név>); a kép neve minden cseréhez új legyen (a Discord URL szerint
// gyorsítótáraz). Új rövid linknél a public/_routes.json "include" listájába is vedd fel (a www → cs2hun.hu átirányítás miatt).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stampHtml } from './stamp-assets.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '..', 'public');
const ORIGIN = 'https://cs2hun.hu';

// név (a cím: /név), a főoldal horgonya, az oldal címe (h1), a megosztás címe és leírása, a kép és a leírása, a gomb felirata.
// A megosztás címe csak a név és a rész neve („Counter-Strike 2 Hungary toplista”): a mondatot a megosztási kép mondja el.
const LINKS = [
  {
    name: 'frissitesek', hash: 'frissitesek', heading: 'Frissítések', button: 'Tovább a frissítésekhez',
    title: 'Counter-Strike 2 Hungary frissítések',
    description: 'A CS2 HUN bot friss újdonságai: SZINT-rangok, új bolt, megújult kártyák, ládanyitás, raktár, 10 fős PUG, heti toplista és erősebb védelem.',
    image: 'og-frissitesek-2.jpg', alt: 'Counter-Strike 2 Hungary – „Mi újság a botnál?” felirat villámmal, gomolygó CS2-füstben',
  },
  {
    name: 'rolunk', hash: 'rolunk', heading: 'Rólunk', button: 'Tovább a bemutatkozáshoz',
    title: 'Counter-Strike 2 Hungary bemutatkozás',
    description: 'Magyarország legnagyobb és legaktívabb CS2-közössége, 2023 óta: csapattársak, CS2-hírek magyarul, rangok, saját hangszobák és nyereményjátékok egy helyen.',
    image: 'og-rolunk-3.jpg', alt: 'Counter-Strike 2 Hungary – „Mi az a CS2 Hungary?” felirat gomolygó CS2-füstben',
  },
  {
    name: 'miert', hash: 'miert', heading: 'Miért itt?', button: 'Tovább: miért itt?',
    title: 'Counter-Strike 2 Hungary funkciók',
    description: 'Csapat percek alatt, CS2-hírek magyarul, SZINT-rangok, saját hangszobák és nyereményjátékok: ezért érdemes a CS2 Hungary Discord-szerverén játszani.',
    image: 'og-miert-2.jpg', alt: 'Counter-Strike 2 Hungary – „Több, mint csapatkeresés.” felirat gomolygó CS2-füstben',
  },
  {
    name: 'modok', hash: 'modok', heading: 'Módok', button: 'Tovább a módokhoz',
    title: 'Counter-Strike 2 Hungary játékmódok',
    description: 'Bármelyik CS2-módhoz percek alatt találsz csapattársat a CS2 Hungary Discord-szerverén.',
    image: 'og-modok-2.jpg', alt: 'Counter-Strike 2 Hungary – „Premier. Versengő. Faceit.” felirat gomolygó CS2-füstben',
  },
  {
    name: 'bot', hash: 'bot', heading: 'A CS2 HUN bot', button: 'Tovább a bothoz',
    title: 'Counter-Strike 2 Hungary bot',
    description: 'A CS2 Hungary saját Discord-botja: csapatot keres, szintet és rangot oszt, kreditet számol, magyarul hírt ad a CS2-ről, és vigyáz a szerverre.',
    image: 'og-bot-2.jpg', alt: 'Counter-Strike 2 Hungary – „CS2 HUN bot.” felirat kék fényű CS2-füstben',
  },
  {
    name: 'toplista', hash: 'toplista', heading: 'Toplista', button: 'Tovább a toplistához',
    title: 'Counter-Strike 2 Hungary toplista',
    description: 'Üzenetek és hangban töltött idő alapján, élőben frissítve – összesítve és heti bontásban is. Lépj szintet, és kerülj fel te is!',
    image: 'og-toplista-2.jpg', alt: 'Counter-Strike 2 Hungary – „A szerver legaktívabbjai.” felirat kupával, gomolygó CS2-füstben',
  },
  {
    name: 'heti-toplista', hash: 'heti-toplista', heading: 'Heti toplista', button: 'Tovább a heti toplistához',
    title: 'Counter-Strike 2 Hungary heti toplista',
    description: 'Ki volt a legaktívabb a héten? Üzenetek és hangban töltött idő alapján, élőben frissítve, minden héten újra.',
    image: 'og-heti-toplista-2.jpg', alt: 'Counter-Strike 2 Hungary – „Heti toplista.” felirat kupával, kék fényű CS2-füstben',
  },
  {
    name: 'szabalyzat', hash: 'szabalyzat', heading: 'Szabályzat', button: 'Tovább a szabályzathoz',
    title: 'Counter-Strike 2 Hungary szabályzat',
    description: 'A CS2 Hungary Discord-szerver szabályai: csalás, többfiókozás, diszkrimináció és mérgező viselkedés nélkül, egymást tisztelve.',
    image: 'og-szabalyzat-2.jpg', alt: 'Counter-Strike 2 Hungary – „Fair play, mindenhol.” felirat kék fényű CS2-füstben',
  },
  {
    name: 'gyik', hash: 'gyik', heading: 'Gyakori kérdések', button: 'Tovább a kérdésekhez',
    title: 'Counter-Strike 2 Hungary GYIK',
    description: 'Minden, amit a magyar CS2-közösségről és a csapattársak kereséséről tudni érdemes.',
    image: 'og-gyik-2.jpg', alt: 'Counter-Strike 2 Hungary – „Kérdésed van?” felirat gomolygó CS2-füstben',
  },
];

const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function page(link) {
  const target = `/#${link.hash}`;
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
  <meta name="theme-color" content="#0a0b0f">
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
  <link rel="stylesheet" href="/sections.css">
</head>
<body>
  <main class="notfound">
    <p class="kicker kicker--center">Counter-Strike 2 Hungary</p>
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

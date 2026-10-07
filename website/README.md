# CS2 Hungary – weboldal (cs2hun.hu)

Cloudflare Pages projekt (`cs2hun`), build nélküli, sima HTML/CSS/JS. A bot ötpercenként feltölti a szerver pillanatképét
(`functions/api/push.js` → KV `SITE_DATA`), az oldal ezt olvassa a `/api/stats` címről.

## Felépítés

| Fájl | Mit csinál |
| --- | --- |
| `public/index.html` | az egyetlen oldal (hero, szalag, kártyák, módválasztó, toplista, szabályzat, finálé) |
| `public/boot.js` | azonnal fut: `js` osztály + mozgás-mód (`data-motion`, `data-calm`) – ettől nem villan fel a tartalom betöltéskor |
| `public/styles.css` | alapok, topbar, gombok, hero, HUD |
| `public/sections.css` | a többi szekció, a kártyák mini-jelenetei, a 404 és a „mozgás kikapcsolva” szabályok |
| `public/app.js` | élő adatok, beúszások, módválasztó, toplista, mérföldkő-sáv, finálé-konfetti, animációkapcsoló |
| `public/wall.js` | a hero „fala”: WebGL-es, valós időben megvilágított beton + lövésnyomok + szikrák (2D tartalékkal) |
| `functions/` | `/api/stats`, `/api/push` (a botnak), `/discord` (átirányítás a meghívóra) |
| `scripts/render-og.mjs` | a megosztási kép (`img/og-*.jpg`) előállítása a hero képernyőképéből |

## Keresők és AI-asszisztensek (SEO/GEO)

- `index.html`: tiszta cím és leírás, `hreflang`, Open Graph/Twitter, JSON-LD (`WebSite`, `Organization`, `WebPage`, `FAQPage`).
  A `#gyik` szekció szövege **szó szerint egyezik** a JSON-LD `FAQPage` szövegével – módosításkor mindkettőt át kell írni.
- `csapattars-keresese.html`: külön útmutató-oldal (`/csapattars-keresese`), `HowTo` + `BreadcrumbList` adatokkal.
- `robots.txt` (AI-crawlerek kifejezetten engedélyezve), `sitemap.xml` (új oldalnál bővítendő, `lastmod`), `llms.txt` (az AI-k számára írt összefoglaló).
- `<kulcs>.txt`: IndexNow kulcsfájl (a kulcs a fájl neve és tartalma is). Új/módosított oldalaknál: `POST https://api.indexnow.org/IndexNow`
  `{ host, key, keyLocation, urlList }` – a Bing (és rajta keresztül a ChatGPT-keresés) hamarabb értesül.
- Cloudflare: az „AI Crawl Control” / „Block AI bots” beállítás ne tiltsa az AI-crawlereket, különben az AI-k nem látják az oldalt.

## További fájlok és megoldások

- `bot.css` + `app.js` (`setupBotChat`): az „A bot” szekció; a csevegő példaadatokkal készült, a parancsok listája a bot valódi (magyar nevű) parancsait tükrözi – új parancsnál itt, az `llms.txt`-ben és a GYIK-ban is frissíteni kell.
- `season.css` + `boot.js`: évszakos díszítés (karácsony: dec. 1. – jan. 6., vagy `?xmas`; kikapcsolás: `?xmas=0`). Új évszakhoz a `boot.js` dátumlogikáját és egy új `html[data-season="…"]` blokkot kell bővíteni.
- `functions/_middleware.js`: a `cs2hun.pages.dev` és a `www.cs2hun.hu` átirányít a `cs2hun.hu`-ra (az `/api/` kivétel, mert a bot oda tölt fel).
- `_redirects`: a Google Search Console igazolófájlja átirányítás nélkül, a pontos `.html` címen (a Pages egyébként 308-cal levágná a `.html`-t) – ne töröld.
- `?debug`: a `window.__wall` (lövések, indítási időmérés) és a `window.__initTimes` (az app.js lépései) érhető el hibakereséshez.
- Kipróbált, de **nem használt**: `content-visibility: auto` a képernyőn kívüli szekciókon – gyorsabb betöltést ad, de a menüből és a `#horgonnyal` való ugrás pontatlan lett tőle.
- Érintés: a lövés csak rövid tartás után indul, és ha az ujj elmozdul (görgetés), el sem kezd; koppintás = 1 lövés.

## Tudnivalók

- **CSP**: a `_headers` szigorú (`script-src 'self'`, `style-src 'self'`), ezért nincs inline script és `style=""` attribútum.
  A JS-ből beállított stílusok (`element.style…`) megengedettek. A QA-hoz érdemes a valódi `_headers`-szel kiszolgálni az oldalt.
- **Mozgás**: az animációk alapból futnak mindenkinél. A láblécben lévő gomb az összes animációt kikapcsolja
  (`sessionStorage`, csak az adott munkamenetre). A `prefers-reduced-motion` beállításnál a villogás és a rázkódás kimarad
  (`data-calm="on"`), a torkolattűz nem villan, a zseblámpa simán kapcsol be.
- **A fal** (`wall.js`): a 1920×1080-as „világ”-ból vág ki egy cover darabot. Teljesítményre hangolja magát (renderfelbontás
  0,5–1 között), az oldalról elgörgetve vagy rejtett lapnál leáll. WebGL nélkül 2D-s fal marad ugyanazokkal a lövésekkel.
  Hibakereséshez a `/?debug` címen elérhető a `window.__wall`.
- **Megosztási kép**: minden cseréhez új fájlnév kell (a Discord URL szerint gyorsítótárazza), és az `og:image` címkét is át kell írni:
  `cd website && npm i --no-save puppeteer-core && node scripts/render-og.mjs img/og-4.jpg`.
- **Telepítés**: `npm run deploy` (élesre a `main` ágból: `wrangler pages deploy --branch main --project-name cs2hun`).

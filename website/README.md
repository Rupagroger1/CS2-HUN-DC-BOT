# CS2 Hungary – weboldal (cs2hun.hu)

Cloudflare Pages projekt (`cs2hun`), build nélküli, sima HTML/CSS/JS. A bot ötpercenként feltölti a szerver pillanatképét
(`functions/api/push.js` → KV `SITE_DATA`), az oldal ezt olvassa a `/api/stats` címről.

## Felépítés

| Fájl | Mit csinál |
| --- | --- |
| `public/index.html` | az egyetlen oldal (hero, szalag, kártyák, módválasztó, toplista, szabályzat, finálé) |
| `public/biztonsag.html` + `public/security.css` | a „Biztonság” oldal (`/biztonsag`): védelmi rétegek, egy támadás útja, adatkezelési táblázat. Tartalma a bot tényleges működését írja le (`docs/biztonsagi-vedelem.md`), ezért a bot biztonsági funkcióinak változásakor ezt is frissíteni kell. Szándékosan nem tartalmaz küszöbértékeket és belső részleteket. Az adatkezelési táblázat számai a `.env` alapértékei (`AUDIT_LOG_ARCHIVE_DAYS=180`, `MESSAGE_SNAPSHOT_DAYS=14`): ha ezeket vagy a `SECURITY_*_ENABLED` kapcsolókat módosítják, az oldalt is frissíteni kell. A szóhasználat a szerver ranglétráját követi (Próbaidős Admin → Admin → FőAdmin → Tulajdonos), „moderátor” nem szerepelhet. Ha a szerver `.env`-jébe `ANTHROPIC_API_KEY` kerül, bekapcsol az MI-képellenőrzés (az új tagok képeit külső szolgáltatás értékeli): ekkor az adatkezelési táblázatot ki kell egészíteni. |
| `public/boot.js` | azonnal fut: `js` osztály + mozgás-mód (`data-motion`, `data-calm`) – ettől nem villan fel a tartalom betöltéskor |
| `public/styles.css` | alapok, topbar, gombok, hero, HUD |
| `public/sections.css` | a többi szekció, a kártyák mini-jelenetei, a 404 és a „mozgás kikapcsolva” szabályok |
| `public/parancsok.html` | **generált** oldal: a bot összes parancsa (`/parancsok`) – ne szerkeszd kézzel, lásd lent „A parancsok oldala” |
| `public/commands.css`, `public/commands.js` | a `/parancsok` oldal stílusa, keresője és kategóriaszűrője |
| `public/app.js` | élő adatok, beúszások, módválasztó, toplista, mérföldkő-sáv, finálé-konfetti, animációkapcsoló |
| `public/wall.js` | a hero „fala” – vezérlő a főszálon: bevitel, tár és szórás, a bevezető AK-sorozat, a címbetűk találata, az éles célkereszt, a hangok bekötése |
| `public/wall-render.js` | a fal rajzolása: WebGL-es, valós időben megvilágított beton + lövésnyomok + szikrák (2D tartalékkal). Egy **Workerben** fut (OffscreenCanvas), így a görgetés és a szöveganimációk sosem várnak rá; ha a böngésző nem tudja, ugyanez a fájl a főszálon fut |
| `public/wall-sound.js` | lövéshangok: nincs hangfájl, a hangok a böngészőben készülnek (Web Audio), szabad időben, apró szeletekben |
| `functions/` | `/api/stats`, `/api/push` (a botnak), `/api/card/*` (rangkártya-szerkesztő), `/discord` (átirányítás a meghívóra) |
| `public/kartya.html` + `kartya.css` + `kartya.js` | a rangkártya-szerkesztő (`/kartya`), lásd lent |
| `public/card-renderer.js` | **generált**: a bot rangkártya-rajzolója a böngészőben (`scripts/build-card-renderer.mjs`) |
| `scripts/render-og.mjs` | a megosztási kép (`img/og-*.jpg`) előállítása a hero képernyőképéből |

## Rangkártya-szerkesztő (`/kartya`)

A tagok a weboldalon szerkeszthetik a `/rank` kártyájukat: hátteret, keretet, fényt és saját kiemelőszínt választanak, élő
előnézettel, és a hiányzó elemeket a kreditjükből megveszik.

1. Discordon a `/rank` kártya alatti (és a `/bolt` témáinál lévő) **Rangkártya szerkesztése** gomb személyes munkamenetet nyit:
   a bot feltölti a kártya adatait, az egyenleget, a tulajdont és a katalógust (`POST /api/card/session`, Bearer `SYNC_TOKEN`),
   és rejtett üzenetben elküldi a linket: `https://cs2hun.hu/kartya#<azonosító>`. A link 15 percig él; egy újabb gombnyomás
   érvényteleníti az előzőt. Az azonosító a böngészőfülben marad (`sessionStorage`), a címsorból azonnal eltűnik.
2. Az oldal (`kartya.js`) a bot **saját** rajzolójával rajzolja az előnézetet (`card-renderer.js`), ezért ugyanaz látszik, mint
   Discordon. Ugyanazok a betűk kellenek, mint a bot szerverén: DejaVu Sans és a bot Saira Condensed Black fájlja (`fonts/`).
3. A mentés csak kérés (`POST /api/card/order`, fejléc: `x-card-session`). A bot kérdezi le (`POST /api/card/poll`; nyitott
   munkamenet alatt 1,5 mp-enként, egyébként percenként), ő ellenőrzi az árat és az egyenleget, egy tranzakcióban vásárol és
   szerel fel (`src/services/cardEditor.js`), majd visszaküldi az eredményt (`POST /api/card/result`). A kreditekhez és a bot
   adatbázisához a weboldal nem fér hozzá.

- **Tárolás**: Cloudflare D1 (`CARD_DB`, `cs2hun-card`), mert erősen konzisztens (a KV akár egy percig is a régi értéket adhatná).
  Csak a munkamenet és a mentési kérés van benne. Séma: `migrations/`; új séma alkalmazása:
  `npx wrangler d1 migrations apply cs2hun-card --remote`.
- **A rajzoló csomag**: a bot kártyakódjának (`src/rankCard.js`, `src/services/levelUpCard.js`, `leaderboardCard.js`,
  `cardAccent.js`) minden módosítása után: `node scripts/build-card-renderer.mjs` (a „Tesztek” munkafolyamat `--check`-kel ellenőrzi).
- **Helyi próba**: `website/.dev.vars`-ba `SYNC_TOKEN=…`, `npx wrangler d1 migrations apply cs2hun-card --local`, `npm run dev`;
  a bot oldalát a gazdasági próba (`scripts/economy-test/card-editor.js`) kamu weboldallal próbálja.
- **Árak**: a témák és díszek ára a bot boltjáé; a saját kiemelőszín egyszeri feloldása `CARD_ACCENT_PRICE` (alap: 50 000 kredit).
  Csak elég világos szín választható (`src/services/cardAccent.js`), hogy a sötét kártyán olvasható maradjon.

## Keresők és AI-asszisztensek (SEO/GEO)

- `index.html`: tiszta cím és leírás, `hreflang`, Open Graph/Twitter, JSON-LD (`WebSite`, `Organization`, `WebPage`, `FAQPage`).
  A `#gyik` szekció szövege **szó szerint egyezik** a JSON-LD `FAQPage` szövegével – módosításkor mindkettőt át kell írni.
- `csapattars-keresese.html`: külön útmutató-oldal (`/csapattars-keresese`), `HowTo` + `BreadcrumbList` adatokkal.
- `biztonsag.html`: a biztonsági oldal (`/biztonsag`), `WebPage` + `BreadcrumbList` adatokkal; a GYIK „Hogyan védett a szerver?” válasza erre mutat.
- `robots.txt` (AI-crawlerek kifejezetten engedélyezve), `sitemap.xml` (új oldalnál bővítendő, `lastmod`), `llms.txt` (az AI-k számára írt összefoglaló).
- `<kulcs>.txt`: IndexNow kulcsfájl (a kulcs a fájl neve és tartalma is). Új/módosított oldalaknál: `POST https://api.indexnow.org/IndexNow`
  `{ host, key, keyLocation, urlList }` – a Bing (és rajta keresztül a ChatGPT-keresés) hamarabb értesül.
- Cloudflare: az „AI Crawl Control” / „Block AI bots” beállítás ne tiltsa az AI-crawlereket, különben az AI-k nem látják az oldalt.

## További fájlok és megoldások

- `bot.css` + `app.js` (`setupBotChat`): az „A bot” szekció; a csevegő példaadatokkal készült. A parancs-chipek a `/parancsok#horgony` oldalra linkelnek (a horgony a parancs ékezet nélküli neve, pl. `#nyerogep`).

## A parancsok oldala (`/parancsok`)

A bot parancsai két forrásból épülnek oldallá, a `public/parancsok.html` **generált fájl**:

- `data/registry.json` – a bot valódi parancsai (nevek, magyar nevek, opciók, típusok). A `node scripts/sync-registry.cjs` állítja elő a `src/commands` fájlokból, ugyanúgy, ahogy az `index.js` betölti őket.
- `data/commands.json` – a kézzel írt leírások: összefoglaló, részletek, opciók szövege, példák, szabályok, árak. A kulcs a parancs belső (ékezet nélküli) neve, pl. `slot`; a megjelenő név a registryből jön.

Új vagy módosított parancs után:

```
node scripts/sync-registry.cjs   # a bot parancsainak pillanatképe
# data/commands.json: leírás hozzáadása / módosítása (új parancsnál kötelező)
node scripts/build-commands.mjs  # az oldal előállítása + ellenőrzés
```

A build hibát jelez (és nem ír), ha egy parancsnak nincs leírása, egy leírt opció nem létezik, egy al-parancs hiányzik, vagy ha a főoldal chipjei, az `llms.txt` vagy a `sitemap.xml` nem tud az új parancsról (`--check`: csak ellenőriz). A `hiddenCommands` listán lévő parancsok (most: a moderátori `/admin`) szándékosan nem szerepelnek az oldalon, és leírást sem kell hozzájuk írni. Ha a bot számai változnak (napi jutalom, árak, limitek), a `commands.json` szövegeit is át kell írni – az éles értékek a panel `.env`-jében és a `src/services` fájlokban vannak.

A Discordos `/help` (`src/commands/help.js`) minden parancsnál link-gombot ad az oldal megfelelő horgonyához (`https://cs2hun.hu/parancsok#<ékezet nélküli név>`), ezért a horgonyok neve nem változhat meg.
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
- **A fal** (`wall.js` + `wall-render.js`): a 1920×1080-as „világ”-ból vág ki egy cover darabot. A rajzolás egy Workerben fut
  (a `wall.js` átadja neki a vásznakat, és üzenetekben küldi az egér helyét és a lövéseket); a WebGL-környezet létrehozása és a
  shaderek fordítása így nem fagyasztja a főszálat. Teljesítményre hangolja magát (renderfelbontás 0,5–1 között), az oldalról
  elgörgetve vagy rejtett lapnál leáll. Ha a Worker nem indul (régi böngésző, nincs WebGL a Workerben), a `wall-render.js`
  ugyanúgy a főszálon fut, WebGL nélkül pedig 2D-s fal marad ugyanazokkal a lövésekkel. A Worker URL-je a `wall-render.js`
  script-címke (ujjlenyomatos) `src`-je, így a gyorsítótár-bélyeg a Workerre is érvényes.
- **Célkereszt** (`wall.js`): egy apró 2D vászon, eszközképpontra igazítva (élesen rajzol 100%-os, 125%-os, 200%-os skálázáson is),
  a helyét közvetlenül az egéresemény állítja `transform`-mal (nem a rajzolóciklus), lövéskor szétnyílik, címbetű-találatnál
  találatjelzőt (hitmarker) kap.
- **Lövéshang** (`wall-sound.js`): az első kattintás (felhasználói művelet) kapcsolja be, a bevezető sorozat néma. Egérrel alapból
  be van kapcsolva, érintőképernyőn ki; a HUD-beli gomb némítja, a választást a `localStorage` (`cs2hun-sound`) őrzi.
- Hibakereséshez a `/?debug` címen elérhető a `window.__wall`; `&worker=0` a főszálas tartalékot kényszeríti ki, `&pin` rögzíti a
  renderfelbontást (mérésekhez).
- **Megosztási kép**: minden cseréhez új fájlnév kell (a Discord URL szerint gyorsítótárazza), és az `og:image` címkét is át kell írni:
  `cd website && npm i --no-save puppeteer-core && node scripts/render-og.mjs img/og-4.jpg`.
- **Gyorsítótár és ujjlenyomatok**: a Cloudflare Pages a JS/CSS fájlokat alapból 4 órára gyorsítótárazza, a HTML-t viszont nem. Ezért minden HTML-ben a helyi `.css`/`.js` hivatkozás tartalom-ujjlenyomatot kap (`/app.js?v=ab12cd34ef`). **Minden telepítés előtt futtasd: `node scripts/stamp-assets.mjs`** (az `npm run deploy` magától is megteszi, a `/parancsok` oldal építése is). E nélkül egy új HTML mellé a látogató böngészője órákig a régi `app.js`-t használhatja (így maradt egyszer a régi mérföldkő-szám). Ellenőrzés: `node scripts/stamp-assets.mjs --check`.
- **Telepítés**: az `audit` ágba kerülő `website/**` változás automatikusan élesre megy (`.github/workflows/website-deploy.yml`, feltöltés előtt a `.github/scripts/website-check.mjs` ellenőrzi az oldalt; a leírás: `docs/deploy-cybrancee.md`). Kézzel: Actions → *Deploy website (Cloudflare Pages)* → Run workflow, vagy a `website` mappából `npm run deploy` (`wrangler pages deploy --branch main --project-name cs2hun`). Visszaállítás: Cloudflare → Workers & Pages → `cs2hun` → Deployments → *Rollback to this deployment*.

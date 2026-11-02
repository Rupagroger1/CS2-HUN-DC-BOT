# CS2 Hungary – weboldal (cs2hun.hu)

Cloudflare Pages projekt (`cs2hun`), build nélküli, sima HTML/CSS/JS. A bot ötpercenként feltölti a szerver pillanatképét
(`functions/api/push.js` → KV `SITE_DATA`), az oldal ezt olvassa a `/api/stats` címről.

## Felépítés

A 2026. novemberi teljes átalakítás óta (a tulajdonos kérésére) az oldal középpontjában a közösség **1v1 aréna szervere**
áll; a Discord-közösség a főoldal második felében és az aloldalakon kap helyet. Cél: profi, letisztult oldal, kevés és
visszafogott animációval, ami gyenge telefonon sem akad (lásd *Akadásmentesség*).

| Fájl | Mit csinál |
| --- | --- |
| `public/index.html` | a főoldal: hero az aréna élő szerverkártyájával és a csatlakozással, élő számok, hogyan működik (lépések, aréna-létra, a négy kör), ELO-toplista, rangok, skinek, a szerver parancsai, Közösség (Discord, funkciók, aktivitási toplista), szabályzat + GYIK, záró felhívás |
| `public/1v1.html` | az 1v1 szerver részletes oldala (`/1v1`): élő állapot és csatlakozás, teljes ELO-toplista, mind a 18 rang ELO-határa, az ELO szabályai, körök, parancsok, szabályok; lásd lent *Az 1v1 oldal* |
| `public/styles.css` | a közös dizájnrendszer: színek és betűk (`:root`), felső sáv és lenyíló menü, gombok, panelek, szekciófejlécek, aloldal-keret (`.doc`), 404, lábléc, beúszás, „mozgás kikapcsolva” |
| `public/arena.css` | a főoldal és az `/1v1` részei (hero, szerverkártya, létra, körök, toplisták, rangsáv, skinek, közösség, GYIK) |
| `public/site.js` | a közös szkript minden oldalon: felső sáv és menü, egyszeri beúszás, animációkapcsoló, és ahol kell, az élő adat (`/api/stats`): Discord-számok, az aréna állapota és ELO-toplistája (rangokkal), aktivitási toplista fülekkel. A régi `app.js` és `arena.js` helyett |
| `public/boot.js` | azonnal fut: `js` osztály + mozgás-mód (`data-motion`, `data-calm`) és az évszak – ettől nem villan fel a tartalom betöltéskor |
| `scripts/layout.mjs` + `scripts/build-layout.mjs` | a közös felső sáv, lábléc és ikonkészlet **egy helyen**: a kézzel szerkesztett oldalakba a `<!-- layout:… -->` jelölők közé írja be (`node scripts/build-layout.mjs`), a `/parancsok` oldalt a `build-commands.mjs` ugyanebből építi. Menüpont vagy láblécelem módosítása csak itt, utána futtasd mindkettőt. A deploy előtti ellenőrzés (`.github/scripts/website-check.mjs`) elavult közös résznél megáll |
| `public/frissitesek.html` + `public/updates.css` | a „Frissítések” oldal (`/frissitesek`), lásd lent |
| `public/biztonsag.html` + `public/security.css` | a „Biztonság” oldal (`/biztonsag`): védelmi rétegek, egy támadás útja, adatkezelési táblázat. Tartalma a bot tényleges működését írja le (`docs/biztonsagi-vedelem.md`), ezért a bot biztonsági funkcióinak változásakor ezt is frissíteni kell. Szándékosan nem tartalmaz küszöbértékeket és belső részleteket. Az adatkezelési táblázat számai a `.env` alapértékei (`AUDIT_LOG_ARCHIVE_DAYS=180`, `MESSAGE_SNAPSHOT_DAYS=14`): ha ezeket vagy a `SECURITY_*_ENABLED` kapcsolókat módosítják, az oldalt is frissíteni kell. A szóhasználat a szerver ranglétráját követi (Próbaidős Admin → Admin → FőAdmin → Tulajdonos), „moderátor” nem szerepelhet. Ha a szerver `.env`-jébe `ANTHROPIC_API_KEY` kerül, bekapcsol az MI-képellenőrzés (az új tagok képeit külső szolgáltatás értékeli): ekkor az adatkezelési táblázatot ki kell egészíteni. |
| `public/parancsok.html` | **generált** oldal: a bot összes parancsa (`/parancsok`) – ne szerkeszd kézzel, lásd lent „A parancsok oldala” |
| `public/commands.css`, `public/commands.js` | a `/parancsok` oldal stílusa, keresője és kategóriaszűrője |
| `public/img/arena/*.webp` | a körök fegyverei és a skin-ízelítő képei (a WeaponPaints nyilvános képeiből, helyben, kicsinyítve, webp-ben) |
| `functions/` | `/api/stats`, `/api/push` (a botnak), `/api/card/*` (rangkártya-szerkesztő), `/api/skins/*` (skinválasztó), `/discord` (átirányítás a meghívóra) |
| `public/kartya.html` + `kartya.css` + `kartya.js` | a rangkártya-szerkesztő (`/kartya`), lásd lent |
| `public/skins.html` + `skins.css` + `skins.js` | a skinválasztó (`/skins`), Steam-belépéssel, lásd lent *Skinválasztó* |
| `public/card-renderer.js` | **generált**: a bot rangkártya-rajzolója a böngészőben (`scripts/build-card-renderer.mjs`) |
| `scripts/render-og.mjs` + `scripts/og-card.html` + `scripts/og-smoke.js` | a megosztási kép (`img/og-*.jpg`): a sablon (nem kerül fel az oldalra) kétszeres felbontásban rajzolva; a füst a korábbi hero WebGL-shadere (`og-smoke.js`), ami az oldalon már nem fut |

## Kinézet

- **Irány**: sötét grafit felület (alap `#090a0d`, panel `#111318`), vékony vonalak, „versenyközvetítés-szerű” tipográfia
  (Saira Condensed a címekben, Inter a szövegben, a számok táblázatos számjegyekkel). A fő akcentus a tűz (narancs,
  `--amber` = `#ff6a2b`, T), a másodlagos a jég (kék, `--blue`, CT), az online jelzés zöld; a magyar trikolor apró jelként
  (`.tricolor`). A narancs gombokon sötét szöveg áll (`--on-amber`, 7:1 feletti kontraszt). A kiemelt paneleken kis
  „célkereszt” sarkok (`.hud`, statikus). A színek a `styles.css` `:root` tokenjeiben vannak; a régi nevek (`--amber`,
  `--panel`, `--surface`, `--line` …) megmaradtak, mert a skinválasztó, a kártyaszerkesztő, a parancsok és a biztonsági oldal
  saját stílusai is ezeket használják.
- **Háttér**: statikus. A hero mögött a korábbi füst állóképe (`img/hero-smoke.webp`) halványan, tűz- és jégfény, és egy
  finom célzórács; az aloldalak tetején ugyanez a füst (`.doc::before`, `.cmdpage::before`, `.arena-page::before`). A részeket
  vékony vonal választja el. Nincs WebGL, nincs rögzített (`fixed`) háttér, nincs elmosott (`backdrop-filter`) felület.
- **Rangjelzés**: a toplistákon a rang neve és egy színes rombusz (`.tier tier--silver|gold|mg|eagle|smfc|ge`), saját
  jelöléssel – a játék rangképei a Valve tulajdonai, ezért nem kerülnek az oldalra. A rang az ELO-ból a játékszerver
  pluginjával azonos határok szerint jön (`site.js`: `TIER_LIMITS`, ugyanaz, mint a `game-server/plugin/CS2HUN` `SkillGroupElo`
  alapértéke). Ha a szerveren a határokat átírják, a `site.js`-t, az `index.html` rangsávját és az `1v1.html` táblázatát is
  frissíteni kell.

## Akadásmentesség: animációs szabályok

A tulajdonos kérésére az oldal gyenge telefonon se akadjon, és kevesebb, de profibb animáció legyen. **Mérve** (Playwright,
telefonos nézet, 4× lassított processzor, a főoldal végiggörgetése): az új oldalon a medián képkocka 16,7 ms (60 kép/mp), és
nincs 50 ms feletti képkocka; ugyanezzel a méréssel a korábbi (WebGL-füstös) főoldal medián képkockája 66,7 ms volt.
Ezt így lehet megtartani:

- **Animáció csak `transform` és `opacity` lehet** – ezeket a videokártya futtatja. Nem lehet animálni: színt (`color`,
  `background`, `border-color`), árnyékot, `top`/`left`/méretet, `clip-path`-ot, és a `blur()`/`drop-shadow()` szűrőt sem.
  Kiemelés helyett egy előre megrajzolt réteg átlátszósága animál (pl. a gombok `::before` rétege). Ellenőrzés:
  `document.getAnimations()` – a kulcskockákban ne legyen más tulajdonság.
- **Ami mozog**: a hero egyszeri beúszása betöltéskor, a görgetéskor egyszer beúszó részek (`data-reveal`, IntersectionObserver,
  utána leválik), az online jelzés pulzálása, a játékoshelyek feltöltődése új adatnál, és a rámutatás (hover). Folyamatosan
  csak az online jelzés pulzál. Új animációt csak ezek mintájára (rövid, egyszeri, `transform`/`opacity`) tegyél.
- **Görgetéskor** a JS csak egy osztályt vált a felső sávon (amikor átlépi a 8 px-t); nincs görgetéshez kötött számolás.
- **SVG belsejét ne animáld** (`<animate>`, vagy CSS-animáció egy `<g>`/`<path>` elemen): az a processzoron fut.
- **Mozgás kikapcsolva**: a láblécben lévő gomb az összes animációt kikapcsolja (`sessionStorage`, csak az adott munkamenetre);
  a `prefers-reduced-motion` beállításnál (`data-calm="on"`) a beúszás csak áttűnés, elmozdulás nélkül.

## Közösség (`#kozosseg`) és a szóhasználat

- **Szóhasználat** (a tulajdonos kérésére, mindenhol így): a Counter-Strike 2 Hungary **Magyarország legnagyobb és
  legaktívabb CS2-közössége**, ahol a nap bármelyik órájában, bármelyik módhoz (Premier, Versengő, Szárnysegéd, Faceit) akad
  csapattárs. Mottó: „Csatlakozz, és soha többé ne játssz egyedül.” Ne „az egyik legnagyobb” – ez a főoldal szövegére, a
  meta-leírásokra, a strukturált adatokra (JSON-LD, GYIK), a `llms.txt`-re és a megosztási képekre is vonatkozik.
- **A rész** (`index.html`, `#kozosseg`): bal oldalt a cím, a fő állítás, a taglétszám kerekítve (`data-members-round`), a
  mottó és a Discord-gomb; jobb oldalt négy kártya (csapatkereső, 10 fős PUG, a bot, védelem), alatta az aktivitási toplista.
  A régi rövid linkek horgonyai itt vannak (`#rolunk` a bemutatkozás, `#miert` a kártyák, `#modok` a csapatkereső kártya,
  `#bot` a bot kártyája, `#toplista` és `#heti-toplista` a toplista), így a `cs2hun.hu/rolunk` stb. linkek továbbra is jó
  helyre visznek. A bot kártyája a `/parancsok` oldalra mutat (ezt a `build-commands.mjs` ellenőrzi).

## Frissítések (`/frissitesek`)

- A legfelül kiemelt kártya a legújabb nagy újdonság (most: a saját 1v1 aréna szerver, a `/1v1` oldalra mutat), alatta a bot
  15 újdonsága egyszerű kártyákon (`.upd-grid`, asztalon 3, tableten 2, telefonon 1 oszlop): ikon, sorszám, cím, leírás,
  parancsok. A korábbi élő mini-jelenetek (kb. 100 KB animáció) a 2026. novemberi átalakításkor kikerültek; a főoldalon
  nincs Frissítések rész.
- **Új frissítés**: másold le egy kártya (`article.upd`) HTML-jét a `frissitesek.html`-ben, és írd át; ha nagy újdonság, a
  kiemelt kártyát (`.upd-feature`) cseréld. A számok (árak, jutalmak, esélyek) a bot tényleges adataiból jönnek
  (`scripts/render-szint-skala.js`, `src/services/cardThemeShop.js`, `data/crates.json`, `src/services/pugManager.js`); ha ott
  változnak, itt is frissíteni kell. Az oldal leírását a `llms.txt` is tartalmazza.

## Heti toplista (`#heti-toplista`)

A Közösség rész aktivitási toplistája fölött három fül van: **Összesített** (szint szerint, mint a `/toplista`), **Ez a hét** és **Múlt hét**. A heti
lista a hét eleje (hétfő 00:00, magyar idő) óta szerzett XP szerint rendez, mellette a heti üzenetek és a heti hangidő látszik.
A `https://cs2hun.hu/#heti-toplista` cím egyből a heti nézetet nyitja meg (eseményekhez megosztható).

- **Az adat** a bot pillanatképének `weekly` mezője: `{ start, end, measuredFrom, top: [...], lastWeek }` (a sorokban
  `rank`, `name`, `avatarUrl`, `xp`, `messages`, `voiceSeconds`). A bot oldala: `src/services/weeklyBoard.js` – a hét elején
  elmenti mindenki állását, a heti érték a mostani és az akkori különbsége; hétváltáskor a lezárt hét végeredménye lesz a
  „Múlt hét”. Hétfő 00:00 után 5 mp-cel a bot soron kívül is feltölt.
- **Miért XP?** Abban már benne vannak a szerzés szabályai (üzenetek közti várakozás, a némítva/egyedül töltött hangidő nem
  számít), így üzenetspammel nem lehet előrejutni. Az üzenet- és hangszám ugyanaz a számláló, mint az összesítettben.
- Az első héten (és ha a mérés egy hétnél tovább szünetelt) a mérés a hét közben indul; ezt az időszak sora jelzi
  („a mérés … indult”). A rejtett tagok (`WEBSITE_HIDDEN_USER_IDS`) itt is név és kép nélkül szerepelnek.
- Amíg a bot nem küld heti adatot, a fülek nem látszanak, és az oldal a korábbi, összesített toplistát mutatja.
- **Próba**: `node scripts/website-test/weekly.js` (a „Tesztek” munkafolyamat is futtatja).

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
   munkamenet alatt 4 mp-enként, a link megnyitása és egy mentés után rövid ideig 1,5 mp-enként, nyitott munkamenet nélkül
   percenként), ő ellenőrzi az árat és az egyenleget, egy tranzakcióban vásárol és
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

## Skinválasztó (`/skins`)

A tulajdonos kérésére (2026. október) a játékosok a weboldalon is beállíthatják az 1v1 szerveren használt skineket: fegyverskin
(kopás, minta, StatTrak), kés, kesztyű, ügynök, zenekészlet, kitűző; T és CT oldalra együtt vagy külön. A szerveren a
WeaponPaints plugin adja a skineket (`docs/1v1-szerver.md`), a játékban is választhatók (`!ws`, `!knife`, `!gloves`).

1. **Belépés Steammel** (`functions/api/skins/login.js` → Steam OpenID → `callback.js`). A Steam válaszát magával a Steammel
   ellenőrizzük (`check_authentication`), csak utána hiszünk a SteamID-nek. A név és a profilkép a nyilvános Steam-profilból
   jön (kulcs nélkül; ha nem érhető el, név nélkül lép be).
   - A belépési kulcs a címsor `#` utáni részében jut az oldalhoz, és csak akkor érvényes, ha vele jön az a véletlen `state`,
     amit a fül indulás előtt eltett (`sessionStorage`) – így más nem léptethet be valakit a saját fiókjába.
   - A kulcs a böngészőben marad (`localStorage`), az `x-skins-session` fejlécben megy. **Süti nincs** (a lábléc állítása
     igaz marad), és CSRF sincs. Az adatbázisban csak a kulcs SHA-256 lenyomata van; 30 napig él, játékosonként legfeljebb
     5 eszközön.
2. **Választás** (`public/skins.js`): a katalógus a szerveren futó WeaponPaints saját adataiból készül, így pontosan az
   választható, amit a szerver ismer, ugyanazokkal a magyar nevekkel (és angolul is kereshető). A mentés előtti választás
   a böngészőben megmarad (belépés közben is). Mentés: `PUT /api/skins/me` (2 mp-enként legfeljebb egy).
3. **A szerverre**: a CS2HUN plugin a fent lévő játékosok választását kérdezi le (`GET /api/skins/loadouts?ids=…`, legfeljebb
   64), beírja a WeaponPaints tábláiba, és frissítteti a játékos skinjeit. Nyilvános végpont: a választott skin a játékban is
   mindenkinek látszik, és csak a megadott SteamID-k adata jön vissza.

- **Választás formája**: `{ t: {...}, ct: {...} }`; oldalanként `skins` (fegyverazonosító → `p` festés, `w` kopás 0–1,
  `s` minta 0–1000, `st` StatTrak), `knife`, `glove`, `agent`, `music`, `pin`. A „gyári” is kifejezett érték (`p: 0`,
  `weapon_knife`, `glove: 0`, `agent: ""`, `music/pin: 0`), mert csak így írja felül a játékban korábban választottat. Ami
  hiányzik, azt a weboldal nem állította: a szerveren a játékban választott marad.
- **Tárolás**: a kártyaszerkesztő D1-adatbázisában két tábla (`migrations/0003_skins.sql`: `skin_sessions`,
  `skin_selections`). A függvények az első kérésnél maguk is létrehozzák őket (`lib/skinsApi.js`, `ensureSchema`), így
  élesítéskor nem kell külön lépés.
- **Katalógus**: `public/skin-data/catalog.json`, a `scripts/build-skin-catalog.mjs` állítja elő a WeaponPaints kiadásának
  `data/*_hu.json` (és `*_en.json`) fájljaiból; a WeaponPaints frissítésekor (a telepítőben új kiadás) újra kell építeni. A
  Doppler-fázisok a festés azonosítója alapján kapnak jelölést. A képek a WeaponPaints nyilvános GitHub-tárhelyéről jönnek
  (`raw.githubusercontent.com`, a CSP `img-src`-ben engedélyezve), a profilképek a Steam CDN-jéről.
- **Próba**: `node scripts/website-test/skins.mjs` (kamu Steam, memóriás SQLite; a „Tesztek” munkafolyamat is futtatja).

## Keresők és AI-asszisztensek (SEO/GEO)

- `index.html`: tiszta cím és leírás, `hreflang`, Open Graph/Twitter, JSON-LD (`WebSite`, `Organization`, `WebPage`, `FAQPage`).
  A `#gyik` szekció szövege **szó szerint egyezik** a JSON-LD `FAQPage` szövegével – módosításkor mindkettőt át kell írni.
- `csapattars-keresese.html`: külön útmutató-oldal (`/csapattars-keresese`), `HowTo` + `BreadcrumbList` adatokkal.
- `biztonsag.html`: a biztonsági oldal (`/biztonsag`), `WebPage` + `BreadcrumbList` adatokkal; a GYIK „Hogyan védett a szerver?” válasza erre mutat.
- `1v1.html`: az 1v1 aréna oldal (`/1v1`), `WebPage` + `BreadcrumbList` adatokkal.
- `robots.txt` (AI-crawlerek kifejezetten engedélyezve), `sitemap.xml` (új oldalnál bővítendő, `lastmod`), `llms.txt` (az AI-k számára írt összefoglaló).
- `<kulcs>.txt`: IndexNow kulcsfájl (a kulcs a fájl neve és tartalma is). Új/módosított oldalaknál: `POST https://api.indexnow.org/IndexNow`
  `{ host, key, keyLocation, urlList }` – a Bing (és rajta keresztül a ChatGPT-keresés) hamarabb értesül.
- Cloudflare: az „AI Crawl Control” / „Block AI bots” beállítás ne tiltsa az AI-crawlereket, különben az AI-k nem látják az oldalt.

## További fájlok és megoldások

- A bot parancsai egyenként a `/parancsok#horgony` címen érhetők el (a horgony a parancs ékezet nélküli neve, pl. `#nyerogep`).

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

A build hibát jelez (és nem ír), ha egy parancsnak nincs leírása, egy leírt opció nem létezik, egy al-parancs hiányzik, ha az `llms.txt` vagy a `sitemap.xml` nem tud az új parancsról, vagy ha a főoldalról (a Közösség rész bot-kártyájából) hiányzik a `/parancsok` link (`--check`: csak ellenőriz). A `hiddenCommands` listán lévő parancsok (most: a moderátori `/admin`) szándékosan nem szerepelnek az oldalon, és leírást sem kell hozzájuk írni. Ha a bot számai változnak (napi jutalom, árak, limitek), a `commands.json` szövegeit is át kell írni – az éles értékek a panel `.env`-jében és a `src/services` fájlokban vannak.

A Discordos `/help` (`src/commands/help.js`) minden parancsnál link-gombot ad az oldal megfelelő horgonyához (`https://cs2hun.hu/parancsok#<ékezet nélküli név>`), ezért a horgonyok neve nem változhat meg.
- `season.css` + `boot.js`: évszakos díszítés (karácsony: dec. 1. – jan. 6., vagy `?xmas`; kikapcsolás: `?xmas=0`): mikulássapka a logón, piros–zöld fény a záró felhívásban, üdvözlet a láblécben (`site.js`). Csak statikus díszek (a korábbi égősor és a hó animációja kimaradt). Új évszakhoz a `boot.js` dátumlogikáját és egy új `html[data-season="…"]` blokkot kell bővíteni.
- `functions/_middleware.js`: a `cs2hun.pages.dev` és a `www.cs2hun.hu` átirányít a `cs2hun.hu`-ra (az `/api/` kivétel, mert a bot oda tölt fel).
  A middleware csak a `public/_routes.json`-ban felsorolt címeken fut (lásd lent, *Terhelés és a Cloudflare napi kerete*).
- `public/discord.html`: tartalék a `/discord` címre (azonnali átirányítás az állandó meghívóra). Rendesen a `functions/discord.js`
  válaszol; ez csak akkor látszik, ha a Cloudflare a függvényeket épp nem futtatja, így a „Csatlakozom” gomb akkor is működik.
- `_redirects`: a Google Search Console igazolófájlja átirányítás nélkül, a pontos `.html` címen (a Pages egyébként 308-cal levágná a `.html`-t) – ne töröld.
- Kipróbált, de **nem használt**: `content-visibility: auto` a képernyőn kívüli szekciókon – gyorsabb betöltést ad, de a menüből és a `#horgonnyal` való ugrás pontatlan lett tőle.

## Terhelés és a Cloudflare napi kerete

Az ingyenes Cloudflare-csomagban a **függvényhívások** (Pages Functions) száma napi 100 000 (UTC éjfélkor nullázódik), a statikus
fájlok (HTML, CSS, JS, képek, betűk) kiszolgálása korlátlan és ingyenes. Ezért:

- **`public/_routes.json`**: a függvények csak az oldalak címein (`/`, `/biztonsag`, `/parancsok`, `/csapattars-keresese`, `/kartya`
  – a www és a pages.dev átirányítása miatt), a `/discord`-on és az `/api/*` alatt futnak. Nélküle a gyökérben lévő
  `_middleware.js` miatt **minden** kérés (minden CSS, JS, kép, betű) függvényhívás lenne: egy oldalmegnyitás kb. 15 hívás.
  Új oldalnál a címét ide is fel kell venni (különben a www-címe nem irányít át). Legfeljebb 100 szabály lehet.
- **Ha a napi keret mégis elfogy**: a projekt alapból „fail open” módban van, vagyis a Cloudflare a függvények helyett a statikus
  fájlokat szolgálja ki. Az oldal ilyenkor is betölt, csak az élő számok helyén „–” áll, a `/discord` a tartalék oldalra visz
  (`public/discord.html`), a kártyaszerkesztő pedig éjfélig (UTC) nem ment. Ezt ne állítsd „fail closed”-ra.
- **Élő adatok**: a böngésző 2 percenként kéri le (`site.js`, `REFRESH_MS`, csak azokon az oldalakon, ahol van mit kirajzolni: a főoldalon és az `/1v1`-en; a bot úgyis csak 5 percenként tölt fel), fülváltáskor
  legfeljebb percenként; a válasz a peremhálózaton 60 mp-ig gyorsítótárazott (egy KV-olvasás percenként és adatközpontonként).
  A `/discord` a meghívót 5 percig gyorsítótárazza. A KV-hiba nem 500-as hiba, hanem rövid `503` válasz.
- **Becslés**: oldalmegnyitásonként 1 hívás + látogatónként 2 percenként 1 + a bot (5 percenként 1 feltöltés, a kártyaszerkesztő
  percenként 1, nyitott szerkesztőnél 4 mp-enként). Néhány ezer látogató egy nap alatt bőven belefér.
- **Helyi terhelési próba**: `website/.dev.vars`-ba `SYNC_TOKEN=…`, `npx wrangler d1 migrations apply cs2hun-card --local`,
  `npx wrangler pages dev --port 8788`, majd például `npx autocannon -c 100 -d 10 http://127.0.0.1:8788/api/stats`.
- **Ajánlott Cloudflare-beállítás** (a kódon kívül): egy *Rate limiting* szabály (Security → WAF → Rate limiting rules; az ingyenes
  csomagban egy szabály jár): ha az URI path `/api/stats`, `/api/card/session` vagy `/api/card/order`, akkor IP-címenként
  10 másodperc alatt 30 kérés felett blokkolás 10 másodpercig. A bot végpontjait (`/api/push`, `/api/card/poll`,
  `/api/card/result`) és a `/discord`-ot ne vedd bele (a mobilszolgáltatók sok előfizetőt engednek ki egy IP-címen, a
  „Csatlakozom” gomb ne akadjon el; a `/discord` úgyis gyorsítótárazott). Egy blokkolás csak annyit jelent, hogy pár
  másodpercig nem frissülnek az élő számok. A *Bot Fight Mode*-ot és az *Under Attack* módot ne kapcsold be tartósan: a bot feltöltéseit
  (és a keresőket, AI-crawlereket) is megakaszthatják.

## Tudnivalók

- **CSP**: a `_headers` szigorú (`script-src 'self'`, `style-src 'self'`), ezért nincs inline script és `style=""` attribútum. Kivétel a Cloudflare Web Analytics (sütimentes látogatottság-mérés): a Cloudflare által beszúrt `static.cloudflareinsights.com` szkript és a `cloudflareinsights.com` felé küldött mérés engedélyezett. Az `/api/` válaszainak fejléceit a `functions/_middleware.js` állítja (a `_headers` a Functions válaszaira nem vonatkozik).
  A JS-ből beállított stílusok (`element.style…`) megengedettek. A QA-hoz érdemes a valódi `_headers`-szel kiszolgálni az oldalt.
- **Kinézet, háttér, mozgás**: lásd fent (*Kinézet*, *Akadásmentesség*). Minden oldalon `color-scheme: dark` és
  `theme-color: #090a0d`. A korábbi WebGL-füstös hero (és előtte a lőhető betonfal, a T vs CT ügynökök, a módválasztó, a
  csevegős bot-bemutató, a finálé konfettije) a git előzményeiben megtalálható; a füst shadere a megosztási képekhez
  megmaradt (`scripts/og-smoke.js`).
- **A hero** (`index.html`, `#arena`): bal oldalt a cím („Egy az egy ellen.”), a Csatlakozás gomb és a konzolparancs
  másolása, jobb oldalt a szerver élő kártyája (állapot, pálya, játékoshelyek, a toplista első három helye), alul az élő
  számok (játékos a szerveren, Discord-tag, online, hangban). A felső sáv a tetején átlátszó, görgetve tömör sötét hátteret
  kap (`.topbar.is-scrolled`). A felső sáv „Csatlakozás” gombja alapból a `/1v1#csatlakozas` címre visz (onnan nyílik a
  Steam); ahol az oldal amúgy is lekéri az élő adatot (főoldal, `/1v1`), a `site.js` közvetlen `steam://connect/…` linkre cseréli.
- **Menü**: asztalon a felső sávban; 1180 px alatt lenyíló panel a menü gombbal (Escape bezárja). JS nélkül a menü rejtve
  marad, minden link a láblécben is megvan.
- **Megosztási képek és szövegek** (amit a Discord, a Messenger stb. a link mellé tesz): oldalanként saját kép és szöveg. A szöveg
  az oldal `og:title` / `og:description` címkéje. A cím (`og:title`, `twitter:title`) a tulajdonos kérésére csak a név, illetve
  a név és a rész neve („Counter-Strike 2 Hungary”, „Counter-Strike 2 Hungary toplista”, „… biztonság”, „… parancsok”): a
  mondatot („Itt mindig megvan az ötödik.”, „Mi újság a botnál?”) a kép mondja el, kétszer nem kell. `og:site_name` nincs, mert
  a Discord a cím fölé külön sorba írná, és a név kétszer látszana. A böngészőfül és a Google-találat címe (`<title>`) a
  kereséshez hosszabb maradhat. A Discord a link előnézetét egy ideig gyorsítótárazza, ezért egy már elküldött link a régi
  szöveget mutathatja. A kép a `scripts/og-card.html` sablonból készül (`?page=home|biztonsag|
  parancsok|csapattars`): a háttér a korábbi hero füstje ugyanazzal a shaderrel (a `scripts/og-smoke.js`-ből, kétszeres
  felbontásban, a hero arányában, így éles és nyugodt), rajta a márka, egy rövid, nagy főcím és legfeljebb egy rövid alcím.
  Oldalanként más a füst mintája és a fények hangulata (Biztonság: hideg kék, pajzzsal; Parancsok: meleg narancs,
  „/parancsok”; Csapattárs-útmutató: tüzes). A Discord kb. 400 px szélesen mutatja és újratömöríti a képet, ezért csak nagy
  elemek legyenek (a korábbi képek apró szalagszövege és felnagyított háttere kicsiben pixelesnek látszott).
  **Élesség** (a tulajdonos kérésére, egy éles, kemény szélű referenciakép mintájára): a kép 2400×1260-as (kétszeres
  felbontás, nem kicsinyítjük 1200-ra); a főcím kemény szélű, térhatású (elmosás nélküli, rétegzett) árnyékot kap világos
  derengés helyett, a márkasor és az alcím éles, sötét kontúrral; a füst sötétebb és kontrasztosabb (`filter: contrast()`),
  hogy ne hasson ködösnek. A betűk között levegő van (`letter-spacing: 0.045em`, sorköz 1,04, az ékezetek nem érnek a
  fölöttük lévő sorhoz); a főcím magától kisebb lesz, ha a leghosszabb sora 980 px-nél szélesebb, vagy nem fér el.
  Elkészítés: `cd website && npm i --no-save puppeteer-core sharp && node scripts/render-og.mjs` (Linuxon a Chrome útja a
  `CHROME_PATH` változóban, pl. a Playwright Chromiuma) (mind a négy kép a
  `public/img` mappába, a `render-og.mjs` `PAGES` táblázatának fájlneveivel; csak egy oldal: `node scripts/render-og.mjs
  biztonsag`). Minden cseréhez új fájlnév kell (a Discord URL szerint gyorsítótárazza; a táblázatban a számot növeld), és az
  oldal `og:image` / `twitter:image` címkéit is át kell írni (`index.html`, `biztonsag.html`, `csapattars-keresese.html`,
  a `/parancsok` oldalé a `scripts/build-commands.mjs`-ben, majd `node scripts/build-commands.mjs`). Most használatban:
  `og-11.jpg` (főoldal, „Lépj be az arénába.”), `og-biztonsag-2.jpg`, `og-parancsok-2.jpg`, `og-csapattars-2.jpg`, `og-1v1-1.jpg` (`1v1.html`), `og-frissitesek-2.jpg`
  (a `/frissitesek` oldalé, a `frissitesek.html`-ben), és a rövid linkeké (lent). A
  `#horgony` utáni rész a megosztásnál nem számít (a Discord nem kapja meg), ezért például a `cs2hun.hu/#bot` a főoldal képét
  mutatja – a szekciókhoz ezért vannak rövid linkek.
- **Rövid linkek a főoldal szekcióihoz** (megosztáshoz): `cs2hun.hu/rolunk`, `/miert`, `/modok`, `/bot`, `/toplista`,
  `/heti-toplista`, `/szabalyzat`, `/gyik` (a `/frissitesek` már önálló oldal, nem rövid link). Mindegyik egy kis statikus oldal (`public/<név>.html`) saját megosztási képpel
  (`og-<név>-2.jpg`, a Rólunké `og-rolunk-3.jpg`) és szöveggel, amely azonnal továbbvisz a főoldal megfelelő részére (`/#toplista` …; a `/heti-toplista` a
  heti nézetet nyitja). Nem kerülnek a keresőkbe (`noindex`). Generált fájlok: a `scripts/build-shortlinks.mjs` táblázatában
  szerkeszd őket, majd `node scripts/build-shortlinks.mjs`; a képek: `node scripts/render-og.mjs <név>`. Új rövid linket a
  `public/_routes.json` `include` listájába is vegyél fel (a www → cs2hun.hu átirányítás miatt).
- **Gyorsítótár és ujjlenyomatok**: a JS/CSS fájlok a `_headers` szerint egy évig (`immutable`) gyorsítótárazódnak, a HTML viszont nem. Ezért minden HTML-ben a helyi `.css`/`.js` hivatkozás tartalom-ujjlenyomatot kap (`/site.js?v=ab12cd34ef`). **Minden telepítés előtt futtasd: `node scripts/stamp-assets.mjs`** (az `npm run deploy` magától is megteszi, a `/parancsok` oldal építése is). E nélkül egy új HTML mellé a látogató böngészője órákig a régi `site.js`-t használhatja (így maradt egyszer egy régi szám a főoldalon). Ellenőrzés: `node scripts/stamp-assets.mjs --check`. A GitHubos deploy (és a PR-okon a „Tesztek”) a `.github/scripts/website-check.mjs`-sel ugyanezt ellenőrzi, és elavult ujjlenyomatnál megáll; ilyenkor futtasd: `cd website && node scripts/stamp-assets.mjs`, és commitold az átírt HTML-fájlokat.
- **Telepítés**: az `audit` ágba kerülő `website/**` változás automatikusan élesre megy (`.github/workflows/website-deploy.yml`, feltöltés előtt a `.github/scripts/website-check.mjs` ellenőrzi az oldalt; a leírás: `docs/deploy-cybrancee.md`). Kézzel: Actions → *Deploy website (Cloudflare Pages)* → Run workflow, vagy a `website` mappából `npm run deploy` (`wrangler pages deploy --branch main --project-name cs2hun`). Visszaállítás: Cloudflare → Workers & Pages → `cs2hun` → Deployments → *Rollback to this deployment*.

## Az 1v1 oldal (`/1v1`) és az aréna a főoldalon

A közösségi CS2 1v1 aréna szerver oldala (a szerver beállítása: `docs/1v1-szerver.md`). A főoldal hero-ja, ELO-toplistája és
rangsávja ugyanebből az adatból dolgozik (`site.js`, `data-arena-*`).

- **Élő állapot**: a bot a pillanatképben (`/api/push`) egy `arena` mezőt is küld: `{ address, state, name, map, players,
  maxPlayers, checkedAt, lastOnlineAt }` (`state`: `online` | `offline` | `unknown`), vagy `null`, amíg a botnál nincs megadva
  az `ARENA_SERVER_ADDRESS`. A fent lévő játékosok nevei szándékosan nincsenek benne (azok csak a Discordon látszanak). A
  `site.js` ebből tölti ki a dobozokat (`[data-arena]`, `data-state`: `loading` | `soon` | `online` | `offline` | `unknown`);
  15 percnél régebbi pillanatképnél „Ismeretlen”, és ha az adat nem érhető el (pl. a Cloudflare épp nem futtatja a
  függvényeket), szintén „Ismeretlen”. „Hamarosan” állapotban (nincs szerver) a Csatlakozás gombok a Discordra visznek.
- **Toplista** (`/1v1#toplista`, a főoldalon `#elo-toplista`): a pillanatkép `arena.top` mezője, legfeljebb 10 sor:
  `{ rank, name, elo, wins, losses }` (azonosítók nélkül). **A győzelem–vereség mérleg nem jelenik meg** (a tulajdonos
  döntése, 2026-11-01): helyezés, név, rang (az ELO-ból) és ELO. A név az összekötött tag Discord-neve (a
  `WEBSITE_HIDDEN_USER_IDS`-ben lévőké „Rejtett tag”), a többieké a játékbeli név (linket tartalmazó név helyett „Játékos
  (link a névben)”). A `site.js` textContent-ként írja be. A rangsávon a toplista első helyezettje is látszik.
- **Csatlakozás**: a gomb `steam://connect/<cím>` link (csak `host:port` alakú cím kerülhet bele). A Discord link gombja
  `steam://` címet nem fogad el, ezért a bot gombja a `/1v1#csatlakozas` címre visz: ilyenkor, ha a szerver online, az oldal
  magától is megnyitja a Steamet (egyszer). A „Konzolparancs másolása” a `connect <cím>` szöveget másolja.
- **A szerver parancsai és szabályai** az oldalon a játékszerver saját listáját követik (`game-server/plugin/CS2HUN/lang/hu.json`,
  `cs2hun.help.*`, és `game-server/configs/Advertisement.json`); ha ott változik, itt is frissíteni kell. Az ELO szabályai
  (1000-es kezdés, +1 a fejlövésért, napi 10 párbaj páronként, legalább 10 párbaj a toplistához) a bot
  `src/services/arenaRatings.js`-éből és az `.env` alapértékeiből jönnek (`ARENA_ELO_PAIR_DAILY_LIMIT`, `ARENA_TOPLIST_MIN_DUELS`).
- **Képek**: a körök és a skin-ízelítő képei helyben vannak (`img/arena/`), a skinválasztó a WeaponPaints nyilvános képeit
  használja.

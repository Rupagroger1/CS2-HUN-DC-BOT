# CS2 Hungary – weboldal (cs2hun.hu)

Cloudflare Pages projekt (`cs2hun`), build nélküli, sima HTML/CSS/JS. A bot ötpercenként feltölti a szerver pillanatképét
(`functions/api/push.js` → KV `SITE_DATA`), az oldal ezt olvassa a `/api/stats` címről.

## Felépítés

| Fájl | Mit csinál |
| --- | --- |
| `public/index.html` | a főoldal (hero, szalag, három kiemelt frissítés, rólunk, kártyák, módválasztó, bot, toplista, szabályzat, GYIK, finálé) |
| `public/biztonsag.html` + `public/security.css` | a „Biztonság” oldal (`/biztonsag`): védelmi rétegek, egy támadás útja, adatkezelési táblázat. Tartalma a bot tényleges működését írja le (`docs/biztonsagi-vedelem.md`), ezért a bot biztonsági funkcióinak változásakor ezt is frissíteni kell. Szándékosan nem tartalmaz küszöbértékeket és belső részleteket. Az adatkezelési táblázat számai a `.env` alapértékei (`AUDIT_LOG_ARCHIVE_DAYS=180`, `MESSAGE_SNAPSHOT_DAYS=14`): ha ezeket vagy a `SECURITY_*_ENABLED` kapcsolókat módosítják, az oldalt is frissíteni kell. A szóhasználat a szerver ranglétráját követi (Próbaidős Admin → Admin → FőAdmin → Tulajdonos), „moderátor” nem szerepelhet. Ha a szerver `.env`-jébe `ANTHROPIC_API_KEY` kerül, bekapcsol az MI-képellenőrzés (az új tagok képeit külső szolgáltatás értékeli): ekkor az adatkezelési táblázatot ki kell egészíteni. |
| `public/boot.js` | azonnal fut: `js` osztály + mozgás-mód (`data-motion`, `data-calm`) – ettől nem villan fel a tartalom betöltéskor |
| `public/styles.css` | alapok (sötét téma, színtokenek), felső sáv, gombok, a füstös hero |
| `public/sections.css` | a többi szekció, a kártyák mini-jelenetei, a 404 és a „mozgás kikapcsolva” szabályok |
| `public/frissitesek.html` | a „Frissítések” oldal (`/frissitesek`): a bot mind a 15 friss újdonsága, mindegyik saját élő mini-jelenettel, lásd lent |
| `public/updates.css` | a frissítés-kártyák és élő mini-jelenetei (a `/frissitesek` oldal, a főoldal `#frissitesek` része és a „Miért itt?” három jelenete), lásd lent |
| `public/parancsok.html` | **generált** oldal: a bot összes parancsa (`/parancsok`) – ne szerkeszd kézzel, lásd lent „A parancsok oldala” |
| `public/commands.css`, `public/commands.js` | a `/parancsok` oldal stílusa, keresője és kategóriaszűrője |
| `public/app.js` | élő adatok, beúszások, a hero görgetési áttűnése, a Módok szekció, toplista (összesített és heti fülek), finálé-konfetti, animációkapcsoló |
| `public/hero-smoke.js` | a hero füstje (WebGL): a cím a CS2 füstjében áll (lásd lent, *A hero* és *A füst*) |
| `public/img/hero-smoke.webp` | a füst állóképe: ezt mutatja a hero mozgás, WebGL vagy JS nélkül |
| `functions/` | `/api/stats`, `/api/push` (a botnak), `/api/card/*` (rangkártya-szerkesztő), `/discord` (átirányítás a meghívóra) |
| `public/kartya.html` + `kartya.css` + `kartya.js` | a rangkártya-szerkesztő (`/kartya`), lásd lent |
| `public/1v1.html` + `arena.css` + `arena.js` | a közösségi 1v1 aréna szerver oldala (`/1v1`), lásd lent *Az 1v1 oldal* |
| `public/skins.html` + `skins.css` + `skins.js` | a skinválasztó (`/skins`), Steam-belépéssel, lásd lent *Skinválasztó* |
| `public/card-renderer.js` | **generált**: a bot rangkártya-rajzolója a böngészőben (`scripts/build-card-renderer.mjs`) |
| `scripts/render-og.mjs` + `scripts/og-card.html` | a megosztási kép (`img/og-*.jpg`): a sablon (nem kerül fel az oldalra) kétszeres felbontásban rajzolva, élesen kicsinyítve |

## Háttér és átmenetek a részek között

A tulajdonos kérésére görgetéskor a részek között nincs éles határ, és a háttér sehol sem túl sötét.

- **Közös háttér** (`.ambient` az `index.html` elején, stílusa a `sections.css`-ben, mozgatása az `app.js`
  `setupAmbient` függvényében): egyetlen, a képernyőhöz rögzített réteg (halvány füst, a hero állóképe, és tűz- meg
  jégfény) minden rész mögött. A részeknek nincs saját háttérfoltjuk (ne is kapjanak: az éles határt adna). Görgetéskor a
  füst kicsit felfelé, a fények körbe úsznak (csak `transform`), és a háttér a hero kifutásával fokozatosan erősödik,
  így a hero alja és az első rész között sincs határ. Kikapcsolt animációknál a háttér végig teljes erővel látszik, az
  első rész teteje a hero sötét aljából olvad bele. A `body` ezért átlátszó (az alapszín a `html`-en van).
- **Fénycsík a részek között** (`.seam`): vékony, tűzből jégbe váltó csík, amely a képernyőre érve középről kinyílik, a
  közepén egy apró fénylő rombusszal. Új rész elé is tegyél egyet (`<div class="seam" aria-hidden="true" data-reveal>`).
- A részek közti térköz kisebb lett (`.section`: legfeljebb 120 px fent és lent), hogy ne legyenek hosszú üres sávok.

## Akadásmentesség: animációs szabályok

A tulajdonos kérésére az oldal gyenge telefonon se akadjon. Mérve (Chrome, 4× lassított processzor, telefonos nézet): álló
képernyőn a futó animációk szinte semmi munkát nem adnak a böngészőnek, görgetéskor képkockánként csak néhány ms jut rá.
Ezt így lehet megtartani:

- **Animáció csak `transform`, `opacity` és „nem mozgató” `filter` (pl. `brightness`, `saturate`, `hue-rotate`) lehet** –
  ezeket a videokártya futtatja. Nem lehet animálni: színt (`color`, `background`, `border-color`), árnyékot (`box-shadow`,
  `text-shadow`), `top`/`left`/méretet, `clip-path`-ot, `z-index`-et, `visibility`-t, és a `blur()`/`drop-shadow()` szűrőt
  sem (a Chrome ezeket a processzoron számolja, minden képkockán). Kiemelés, fény, keret helyett: egy előre megrajzolt
  `::before`/`::after` réteg, és annak az átlátszósága animál (lásd pl. `.xpm__lvl::after`, `.gd__acc::after`); színváltás
  helyett két réteg átúsztatása vagy szűrő (`.slot__ico`, `ed-color`). A pakli sorrendje mélységgel (`translateZ`) megy.
  Ellenőrzés: `document.getAnimations()` – a futó animációk kulcskockáiban ne legyen más tulajdonság.
- **SVG belsejét ne animáld** (`<animate>`, `<animateMotion>`, vagy CSS-animáció egy `<g>`/`<path>`/`<polyline>` elemen):
  az mindig a processzoron fut, és a „mozgás kikapcsolva” sem állítja meg. Helyette külön `<svg>` vagy HTML-elem mozogjon
  (`.gift__lid`, `.act__line`, `.wm__run`).
- **Csak a látható rész animáljon**: a jelenetek `.is-inview` alatt (`data-scene`), a hero animációi állnak, amíg a hero
  nincs a képernyőn (`.hero.is-away`), a csevegő kurzora csak látható csevegőnél villog (`.chat.is-inview`).
- **Görgetéshez kötött mozgás CSS-ből**: a fejlécek sorszáma és a felső sáv haladásjelzője `animation-timeline`-nal megy
  (`head-par`, `page-progress`); JavaScript csak ott számol, ahol a böngésző ezt nem ismeri. Görgetéskor ne írj
  képkockánként CSS-változót sok elemre.
- **Számlálók**: a számok kb. 22-szer frissülnek másodpercenként (`countTo`, a Premier-demó), nem minden képkockán.

## A főoldal letisztítása (2026. október)

A tulajdonos kérésére a főoldalon minden csak egyszer szerepel, és csak a hasznos infó marad. Ne kerüljenek vissza:
- a Frissítések részbe csak a három kiemelt újdonság (a teljes lista a `/frissitesek` oldalon van, lásd lent);
- a „Miért itt?” részben 6 kártya van, a védelemnél csak 3 pont (a többi a `/biztonsag` oldalon);
- a Rólunk jobb oldalán egy rövid bekezdés (a funkciókat a „Miért itt?” sorolja fel), élő online-szám nélkül (az a herón van);
- a Bot részben nincs parancslista, csak egy mondat, a csevegős bemutató és az „Összes parancs” gomb (`/parancsok`).

## Rólunk (`#rolunk`) és a szerver bemutatása

- **Szóhasználat** (a tulajdonos kérésére, mindenhol így): a Counter-Strike 2 Hungary **Magyarország legnagyobb és
  legaktívabb CS2-közössége**, ahol a nap bármelyik órájában, bármelyik módhoz (Premier, Versengő, Szárnysegéd, Faceit) akad
  csapattárs. Mottó: „Csatlakozz, és soha többé ne játssz egyedül.” Ne „az egyik legnagyobb” – ez a főoldal szövegére, a
  meta-leírásokra, a strukturált adatokra (JSON-LD, GYIK), a `llms.txt`-re és a megosztási képekre is vonatkozik.
- **A rész**: bal oldalt a cím, a fő állítás, a mottó (apró trikolórral) és a „Csatlakozom” gomb; jobb oldalt egy rövid
  bekezdés színes kiemelésekkel (taglétszám kerekítve, `data-members-round`) és az útmutató linkje. Stílus: `sections.css` (`.section--about`, `.about__*`, `.hl--*`).

## Frissítések (`/frissitesek` és a főoldal `#frissitesek` része)

A bot friss újdonságai, mindegyik egy kártyán, saját élő mini-jelenettel (ugyanúgy, mint a „Több, mint csapatkeresés”
kártyái).

- **A főoldalon** (közvetlenül a hero után) csak a három kiemelt kártya áll egy sorban (`.bento--feat`): Ládanyitás, 10 fős
  PUG, Megújult kártyák; alattuk a „Mind a 15 frissítés” gomb a `/frissitesek` oldalra. 1060 px alatt kettő egymás mellett,
  a harmadik alattuk; 760 px alatt oldalra húzható sorban, lapozóval (`app.js`: `setupUpdates`).
- **A `/frissitesek` oldal** (`public/frissitesek.html`, kézzel szerkesztett, kereshető oldal, `og-frissitesek-2.jpg`
  megosztási képpel): mind a 15 kártya a teljes rácsban (`.bento--all`), telefonon egymás alatt; a végén csatlakozásra hívó
  doboz. Új frissítésnél az új kártya ide kerül; ha a főoldal kiemelt hármasába is, ott a régit cseréld le rá (a
  kártya HTML-je a két helyen azonos, a főoldalon a leírás lehet rövidebb).
- **A 15 kártya**: SZINT-rangok (a SZINT-skála oszlopai), új XP- és kreditrendszer, új bolt (témák, avatárdíszek,
  gyorsítók), megújult kártyák (öt kártya pakliban), ládanyitás (pörgő szalag, eladás/megtartás), raktár, csapatkereső
  (a jelentkező átkerül a kereső szobájába, lezárt hirdetés), 10 fős PUG (csapatok, pályatiltás), `/szerver-infó`,
  `/aktivitás`, heti toplista, rangkártya-szerkesztő, reakciók a CS2-frissítésekre, gyorsabb működés, erősebb védelem.
  A számok (árak, jutalmak, esélyek) a bot tényleges adataiból jönnek (`scripts/render-szint-skala.js`,
  `src/services/cardThemeShop.js`, `data/crates.json`, `src/services/pugManager.js`); ha ott változnak, itt is frissíteni kell.
  A ládánál: az esély a tárgy súlya a láda összes súlyához mérve (mint a bot `chanceText`-je, pl. AK-47 a Revolution
  Case-ben 3,4%), az eladási érték a `crateService.js` `CRATE_VALUE_RANGES` sávjában van, 50-re kerekítve (ugyanezt írja
  le a `/parancsok` oldal is: `data/commands.json`, `lada-nyitas`).
  A `/szerver-infó` kártya számai élők (`data-stat`, mint a herón).
- **A „Miért itt?” rész** három kártyája ugyanezeket a jeleneteket használja: a SZINT-kártya a SZINT-skálát (`.szl`), a
  kredit-kártya a boltot (`.shop`), a védelem a feltört fiók jelenetét (`.gd`). Ha egy jelenet változik, mindkét helyen nézd
  meg (a jelenetek a saját szélességükhöz igazodnak, a „Miért itt?” kártyáin `container-type: inline-size` kell hozzá).
- **Felépítés**: minden kártya `article.panel.tile.upd.upd--<név>` a `.bento--upd` rácsban; benne `.scene` (a jelenet,
  `aria-hidden`) és `.tile__text` (ikon, parancsok, cím, leírás). Asztali gépen 12 oszlopos rács (soronként 7+5 vagy 4+4+4).
- **Animáció**: tiszta CSS (`transform`/`opacity`), csak a képernyőn lévő jeleneten fut (`.is-inview`, `setupScenes`). A
  jelenetek a saját szélességükhöz igazodnak (`@container`), így ugyanaz a jelenet a rácsban és a telefonos sorban is rendben
  van. Kikapcsolt mozgásnál minden jelenet egy beszédes végállapotban áll (az `updates.css` végén).
- **Új kártya**: másold le egy hasonló méretű kártyát a `frissitesek.html`-ben, a jelenetét az `updates.css`-ben egy új,
  `.upd--<név>` / saját előtagú blokkban írd meg (az osztálynevek ne ütközzenek a `sections.css`-ével), add meg a rácsbeli
  szélességét (a sor összege 12), és a „mozgás kikapcsolva” végállapotát. Ellenőrizd asztali, tablet- és telefonos
  szélességen, mozgással és anélkül. Az oldal leírását a `llms.txt` is tartalmazza, és a főoldal gombján a szám
  („Mind a 15 frissítés”) is változik.

## Heti toplista (`#heti-toplista`)

A toplista fölött három fül van: **Összesített** (szint szerint, mint a `/toplista`), **Ez a hét** és **Múlt hét**. A heti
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

- `bot.css` + `app.js` (`setupBotChat`): a „Bot” szekció: egy mondat, „Összes parancs” gomb (`/parancsok`) és a csevegő, példaadatokkal. A parancsok egyenként a `/parancsok#horgony` címen érhetők el (a horgony a parancs ékezet nélküli neve, pl. `#nyerogep`).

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

A build hibát jelez (és nem ír), ha egy parancsnak nincs leírása, egy leírt opció nem létezik, egy al-parancs hiányzik, ha az `llms.txt` vagy a `sitemap.xml` nem tud az új parancsról, vagy ha a főoldal Bot részéből hiányzik az „Összes parancs” link (`--check`: csak ellenőriz). A `hiddenCommands` listán lévő parancsok (most: a moderátori `/admin`) szándékosan nem szerepelnek az oldalon, és leírást sem kell hozzájuk írni. Ha a bot számai változnak (napi jutalom, árak, limitek), a `commands.json` szövegeit is át kell írni – az éles értékek a panel `.env`-jében és a `src/services` fájlokban vannak.

A Discordos `/help` (`src/commands/help.js`) minden parancsnál link-gombot ad az oldal megfelelő horgonyához (`https://cs2hun.hu/parancsok#<ékezet nélküli név>`), ezért a horgonyok neve nem változhat meg.
- `season.css` + `boot.js`: évszakos díszítés (karácsony: dec. 1. – jan. 6., vagy `?xmas`; kikapcsolás: `?xmas=0`). Új évszakhoz a `boot.js` dátumlogikáját és egy új `html[data-season="…"]` blokkot kell bővíteni.
- `functions/_middleware.js`: a `cs2hun.pages.dev` és a `www.cs2hun.hu` átirányít a `cs2hun.hu`-ra (az `/api/` kivétel, mert a bot oda tölt fel).
  A middleware csak a `public/_routes.json`-ban felsorolt címeken fut (lásd lent, *Terhelés és a Cloudflare napi kerete*).
- `public/discord.html`: tartalék a `/discord` címre (azonnali átirányítás az állandó meghívóra). Rendesen a `functions/discord.js`
  válaszol; ez csak akkor látszik, ha a Cloudflare a függvényeket épp nem futtatja, így a „Csatlakozom” gomb akkor is működik.
- `_redirects`: a Google Search Console igazolófájlja átirányítás nélkül, a pontos `.html` címen (a Pages egyébként 308-cal levágná a `.html`-t) – ne töröld.
- `?debug`: a `window.__initTimes` (az app.js lépései) érhető el hibakereséshez.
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
- **Élő adatok**: a böngésző 2 percenként kéri le (`app.js`, `REFRESH_MS`; a bot úgyis csak 5 percenként tölt fel), fülváltáskor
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
- **Kinézet**: sötét, füstös téma, a főoldali hero folytatása (alap `#0a0b0f`, kártya `#12141a`, szöveg `#f3f1ec`, tűz `#ff6a2b`
  = `--amber`, jég `#5b9dff` = `--blue`). A színek a `styles.css` `:root` tokenjeiben vannak. Tűzszínű felületre fehér szöveg
  csak a mélyebb `--amber-fill` (`#cc3f0e`) árnyalaton kerül (kontraszt); a kártyákon belüli mini-felületek (üzenet,
  csapatkereső-kártya, mezők) a `--surface` színt kapják. A fények tűz (T, bal lent) és jég (CT, jobb fent) színűek, mint a
  heróban. A füst állóképe (`--smoke`, `img/hero-smoke.webp`) halványan a Módok és a Toplista hátterében, a finálé mögött és
  az aloldalak tetején (`.doc::before`, `.cmdpage::before`) is megjelenik. A hero alján lévő két szalag
  (`.tape`, a hero utolsó sora, így a hero élő füstje mögötte is folytatódik, és csak a szalag alatt halványul el; a hero
  ezért a szalag magasságával (`--tape-h`) magasabb, az első képernyő képe nem változik): elöl széles, sötét, áttetsző „üveg” sáv tűz–jég fényű éllel és lassan végigsöprő fénnyel; mögötte keskenyebb,
  kék „jég” szalag olvasható, ritkított betűkkel, amely bal oldalt az elülső alól bújik ki, és jobbra legyezőszerűen
  eltávolodik tőle (`--spread` a távolság, `--tilt` a dőlés, széles kijelzőn kisebb); a két végén tűz- és jégfény. Az
  `app.js` annyi másolatot tesz a sávokba, hogy a képernyő teljes szélességén se nyíljon rés, és a másolatok animációját
  az eredeti ütemére állítja (különben a példányok elcsúsznak egymástól). Három „még sötétebb képernyő” saját tokenekkel: a
  hero (`.hero`, `--hero-*`), a bot csevegőablaka (`.chat`, Discord-szerű) és a Módok bal oldali játék-képernyője
  (`.mode-panel__art`). Minden oldalon `color-scheme: dark` és `theme-color: #0a0b0f`.
- **Mozgás**: az animációk alapból futnak mindenkinél. A láblécben lévő gomb az összes animációt kikapcsolja
  (`sessionStorage`, csak az adott munkamenetre). A `prefers-reduced-motion` beállításnál (`data-calm="on"`) a hero füstje
  nyugodt módban fut (lassabban gomolyog, nincs gránátpukkanás), és a finálé konfettije kimarad. Ez a beállítás
  Windowsban a kikapcsolt *Animációs effektusok* (a „legjobb teljesítmény” mód is kikapcsolja), ezért sok játékosnál ez az alap;
  korábban ilyenkor állókép volt, ami hibának tűnt. Állókép csak a lábléc gombjával kikapcsolt mozgásnál, WebGL nélkül vagy
  elveszett WebGL-környezetnél van (ez utóbbiból a böngésző helyreállítása után visszajön). **Hibakeresés:** a `cs2hun.hu/?debug`
  címen a hero bal alsó sarkában kiírja, élő-e a füst (élőnél a képkocka/mp-t és a felbontást is), és ha nem, miért.
- **A hero** (füst): sötét színpad, a cím („Itt mindig megvan az ötödik.”) a CS2 füstjében áll. Betöltéskor a cím sorai maszk mögül
  csúsznak fel (CSS), egy füstgránát pukkan, és a füst a cím körül már a pukkanás közben megritkul. A cím a füst előtt áll
  (`.hero__stage` z-index 2): a sorok beúszása után az `app.js` `setupTitleLight` része `.is-lit` osztályt ad neki, ekkor a
  sorok maszkja feloldódik, és finom fény gyúl a betűk körül (fehér sorok halvány fehér–hideg kék, az „ötödik” tűzszínű
  fénnyel, alatta szoros sötét árnyék); a füstben a cím fénye a körülötte lévő füstöt is megvilágítja (`uGlow`, görgetéskor
  elhalványul). A füstöt bal lent meleg (T, tűz), jobb fent hideg (CT, jég) fény világítja meg; a fények lassan „lélegeznek” és
  vándorolnak, mögöttük egy távolabbi, lassabb, halvány füstréteg mélységet ad. Alul a két gomb (Csatlakozom a szerverhez, Mit
  kapok?) és az élő számok (tag, online, hangcsatornában). A főoldal felső sávjában nincs külön „Csatlakozom” gomb (elég a
  heróbeli); az aloldalakon megmaradt, mert ott ez az egyetlen. Az `app.js` `setupHero` része görgetésre a címet felfelé
  úsztatja és elhalványítja, a felső sáv a tetején átlátszó (mögötte halvány sötét átmenet, a menüpontok világosak, szoros sötét
  árnyékkal, hogy a világos füst előtt is jól látszanak), görgetve sötét, homályosított hátteret kap (`.topbar.is-scrolled`). A korábbi változatok (lőhető
  betonfal, T vs CT ügynökök a HUNGARY vízjellel és a módválasztóval, összeálló csapatok a háttérben, egérrel oszlatható füst
  és HE-gránát) a git előzményeiben megtalálhatók.
- **A füst** (`hero-smoke.js`, egy `<canvas>` a cím, a szöveg és a gombok mögött): WebGL-shader (tartománytorzított simplex
  zaj hat oktávval, a fény a sűrűség meredekségéből, mögötte egy halvány háttérréteg; enyhe mozis kontraszt és vignetta, a
  végén finom zaj tünteti el a sötét átmenetek sávosodását). Felbontás: asztali gépen natív (a kijelző tényleges felbontásáig,
  retinán is), legfeljebb kb. 3 megapixel; 80%-on indul, és ha az első másodpercekben folyékony, natívra vált, ha lassú
  (45 kép/mp alatt), lépésenként lejjebb megy (legfeljebb háromszor; egy váltás után már csak lefelé). Érintőképernyőn
  legfeljebb a CSS-felbontás és kb. 0,42 megapixel, 30 kép/mp. Nagy frissítésű monitoron is legfeljebb kb. 60–75 kép/mp
  (minden 2–4. képkocka, egyenletes ütemben). Csak akkor rajzol, ha a
  hero látszik és a lap előtérben van. A lábléc gombjával kikapcsolt mozgásnál, WebGL nélkül vagy elveszett WebGL-környezetnél
  a hero `.is-still` osztályt kap, és az `img/hero-smoke.webp` állóképet mutatja (JS nélkül is ez látszik). Az állókép
  ugyanebből a shaderből készült (1600×1000, `uTime` = 18, a hero hátterére komponálva); ha a shader kinézete változik,
  érdemes újrarajzolni. `?debug`: a jelző a sarokban és `window.__smoke` (felbontás, minőség, állapot); `?debug&q=0.5`
  rögzített minőséggel rajzol (próbához).
- **Pontosság**: a menü szövege a főoldalon pontosan a tartalom jobb széléig ér (egy vonalban a hero számaival), a felső
  felirat („Counter-Strike 2 Hungary”) a betűköz kiegyenlítésével pontosan középen áll, a görgetősáv vékony és sötét
  (`scrollbar-color`).
- **Megosztási képek és szövegek** (amit a Discord, a Messenger stb. a link mellé tesz): oldalanként saját kép és szöveg. A szöveg
  az oldal `og:title` / `og:description` címkéje. A cím (`og:title`, `twitter:title`) a tulajdonos kérésére csak a név, illetve
  a név és a rész neve („Counter-Strike 2 Hungary”, „Counter-Strike 2 Hungary toplista”, „… biztonság”, „… parancsok”): a
  mondatot („Itt mindig megvan az ötödik.”, „Mi újság a botnál?”) a kép mondja el, kétszer nem kell. `og:site_name` nincs, mert
  a Discord a cím fölé külön sorba írná, és a név kétszer látszana. A böngészőfül és a Google-találat címe (`<title>`) a
  kereséshez hosszabb maradhat. A Discord a link előnézetét egy ideig gyorsítótárazza, ezért egy már elküldött link a régi
  szöveget mutathatja. A kép a `scripts/og-card.html` sablonból készül (`?page=home|biztonsag|
  parancsok|csapattars`): a háttér a weboldal füstje ugyanazzal a shaderrel (a `public/hero-smoke.js`-ből, kétszeres
  felbontásban, a hero arányában, így éles és nyugodt), rajta a márka, egy rövid, nagy főcím és legfeljebb egy rövid alcím.
  Oldalanként más a füst mintája és a fények hangulata (Biztonság: hideg kék, pajzzsal; Parancsok: meleg narancs,
  „/parancsok”; Csapattárs-útmutató: tüzes). A Discord kb. 400 px szélesen mutatja és újratömöríti a képet, ezért csak nagy
  elemek legyenek (a korábbi képek apró szalagszövege és felnagyított háttere kicsiben pixelesnek látszott).
  **Élesség** (a tulajdonos kérésére, egy éles, kemény szélű referenciakép mintájára): a kép 2400×1260-as (kétszeres
  felbontás, nem kicsinyítjük 1200-ra); a főcím kemény szélű, térhatású (elmosás nélküli, rétegzett) árnyékot kap világos
  derengés helyett, a márkasor és az alcím éles, sötét kontúrral; a füst sötétebb és kontrasztosabb (`filter: contrast()`),
  hogy ne hasson ködösnek. A betűk között levegő van (`letter-spacing: 0.045em`, sorköz 1,04, az ékezetek nem érnek a
  fölöttük lévő sorhoz); a főcím magától kisebb lesz, ha a leghosszabb sora 980 px-nél szélesebb, vagy nem fér el.
  Elkészítés: `cd website && npm i --no-save puppeteer-core sharp && node scripts/render-og.mjs` (mind a négy kép a
  `public/img` mappába, a `render-og.mjs` `PAGES` táblázatának fájlneveivel; csak egy oldal: `node scripts/render-og.mjs
  biztonsag`). Minden cseréhez új fájlnév kell (a Discord URL szerint gyorsítótárazza; a táblázatban a számot növeld), és az
  oldal `og:image` / `twitter:image` címkéit is át kell írni (`index.html`, `biztonsag.html`, `csapattars-keresese.html`,
  a `/parancsok` oldalé a `scripts/build-commands.mjs`-ben, majd `node scripts/build-commands.mjs`). Most használatban:
  `og-10.jpg` (főoldal), `og-biztonsag-2.jpg`, `og-parancsok-2.jpg`, `og-csapattars-2.jpg`, `og-1v1-1.jpg` (`1v1.html`), `og-frissitesek-2.jpg`
  (a `/frissitesek` oldalé, a `frissitesek.html`-ben), és a rövid linkeké (lent). A
  `#horgony` utáni rész a megosztásnál nem számít (a Discord nem kapja meg), ezért például a `cs2hun.hu/#bot` a főoldal képét
  mutatja – a szekciókhoz ezért vannak rövid linkek.
- **Rövid linkek a főoldal szekcióihoz** (megosztáshoz): `cs2hun.hu/rolunk`, `/miert`, `/modok`, `/bot`, `/toplista`,
  `/heti-toplista`, `/szabalyzat`, `/gyik` (a `/frissitesek` már önálló oldal, nem rövid link). Mindegyik egy kis statikus oldal (`public/<név>.html`) saját megosztási képpel
  (`og-<név>-2.jpg`, a Rólunké `og-rolunk-3.jpg`) és szöveggel, amely azonnal továbbvisz a főoldal megfelelő részére (`/#toplista` …; a `/heti-toplista` a
  heti nézetet nyitja). Nem kerülnek a keresőkbe (`noindex`). Generált fájlok: a `scripts/build-shortlinks.mjs` táblázatában
  szerkeszd őket, majd `node scripts/build-shortlinks.mjs`; a képek: `node scripts/render-og.mjs <név>`. Új rövid linket a
  `public/_routes.json` `include` listájába is vegyél fel (a www → cs2hun.hu átirányítás miatt).
- **Gyorsítótár és ujjlenyomatok**: a JS/CSS fájlok a `_headers` szerint egy évig (`immutable`) gyorsítótárazódnak, a HTML viszont nem. Ezért minden HTML-ben a helyi `.css`/`.js` hivatkozás tartalom-ujjlenyomatot kap (`/app.js?v=ab12cd34ef`). **Minden telepítés előtt futtasd: `node scripts/stamp-assets.mjs`** (az `npm run deploy` magától is megteszi, a `/parancsok` oldal építése is). E nélkül egy új HTML mellé a látogató böngészője órákig a régi `app.js`-t használhatja (így maradt egyszer egy régi szám a főoldalon). Ellenőrzés: `node scripts/stamp-assets.mjs --check`. A GitHubos deploy (és a PR-okon a „Tesztek”) a `.github/scripts/website-check.mjs`-sel ugyanezt ellenőrzi, és elavult ujjlenyomatnál megáll; ilyenkor futtasd: `cd website && node scripts/stamp-assets.mjs`, és commitold az átírt HTML-fájlokat.
- **Telepítés**: az `audit` ágba kerülő `website/**` változás automatikusan élesre megy (`.github/workflows/website-deploy.yml`, feltöltés előtt a `.github/scripts/website-check.mjs` ellenőrzi az oldalt; a leírás: `docs/deploy-cybrancee.md`). Kézzel: Actions → *Deploy website (Cloudflare Pages)* → Run workflow, vagy a `website` mappából `npm run deploy` (`wrangler pages deploy --branch main --project-name cs2hun`). Visszaállítás: Cloudflare → Workers & Pages → `cs2hun` → Deployments → *Rollback to this deployment*.

## Az 1v1 oldal (`/1v1`)

A közösségi CS2 1v1 aréna szerver oldala (a szerver beállítása: `docs/1v1-szerver.md`).

- **Élő állapot**: a bot a pillanatképben (`/api/push`) egy `arena` mezőt is küld: `{ address, state, name, map, players,
  maxPlayers, checkedAt, lastOnlineAt }` (`state`: `online` | `offline` | `unknown`), vagy `null`, amíg a botnál nincs megadva
  az `ARENA_SERVER_ADDRESS`. A fent lévő játékosok nevei szándékosan nincsenek benne (azok csak a Discordon látszanak). Az `arena.js` ebből
  tölti ki a dobozt (`data-state`: `soon` | `online` | `offline` | `unknown`); 15 percnél régebbi pillanatképnél „Ismeretlen”.
- **Toplista** (`#toplista`): a pillanatkép `arena.top` mezője, legfeljebb 10 sor: `{ rank, name, elo, wins, losses }`
  (azonosítók nélkül). A név az összekötött tag Discord-neve (a `WEBSITE_HIDDEN_USER_IDS`-ben lévőké „Rejtett tag”), a
  többieké a játékbeli név (linket tartalmazó név helyett „Játékos (link a névben)”). Az `arena.js` textContent-ként írja be.
- **Csatlakozás**: a gomb `steam://connect/<cím>` link (csak `host:port` alakú cím kerülhet bele). A Discord link gombja
  `steam://` címet nem fogad el, ezért a bot gombja a `/1v1#csatlakozas` címre visz: ilyenkor, ha a szerver online, az oldal
  magától is megnyitja a Steamet (egyszer). A „Konzolparancs másolása” a `connect <cím>` szöveget másolja.
- A főmenübe és a láblécbe (még) nem került be: az oldalra a Discord-kártya, a `/1v1` parancs és a `sitemap.xml`/`llms.txt` visz.

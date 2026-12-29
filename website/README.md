# CS2 Hungary – weboldal (cs2hun.hu)

Cloudflare Pages projekt (`cs2hun`), build nélküli, sima HTML/CSS/JS. A bot ötpercenként feltölti a szerver pillanatképét
(`functions/api/push.js` → KV `SITE_DATA`), 30 másodpercenként az élő adatot (`functions/api/live.js` → D1 `CARD_DB`), az
oldal a kettőt összefésülve olvassa a `/api/stats` címről. A játékosprofilokat (`/jatekos/<slug>`) is a bot tölti fel; lásd
lent *Játékosprofilok, élő adat, Discord-kattintások*.

## Felépítés

A márka három projektje a három fő irány, és mindegyiknek saját színe van (lásd *Kinézet*): **Közösség** (`/kozosseg`, piros:
a Discord-szerver), **bot** (`/parancsok`, papírfehér) és **1v1 Aréna** (`/1v1`, zöld: a saját CS2-szerver).
A **főoldal** a hármat mutatja be egymás után.

| Fájl | Mit csinál |
| --- | --- |
| `public/index.html` + `public/home.css` | a főoldal (`/`): Magyarország térképe a tagokból, utána a három projekt egy-egy teljes képernyős fejezete, ugyanazokkal a pontokkal. Lásd lent *A főoldal* |
| `public/kozosseg.html` + `public/community.css` + `public/community-hub.css` + `public/community-hub.js` | a Community oldal (`/kozosseg`; 2026-12-09 óta teljesen új): az első képernyőn a Discord élő állapota (online, hangban, hol vannak), a hét dobogója és a nyitott csapatkeresések, alatta az élő keresések, a toplista a hét hangjával és chatjével, a szerver napi és heti számai grafikonnal, a bot bemutatója, értékek, GYIK és szabályzat. A `community.css` a bot-bemutatót, az értékeket, a toplistát (ezt a `/toplista` is betölti) és a GYIK-ot adja, a `community-hub.*` az új részeket. Lásd lent *Community* |
| `public/1v1.html` + `public/arena.css` + `public/arena-hub.css` + `public/arena-hub.js` | az 1v1 Arena oldal (`/1v1`; 2026-12-07 óta teljesen új): az első képernyőn élő állapot, dobogó és a saját statisztikád (játékoskeresővel), alatta a toplista a heti, a legaktívabb és a legtöbbet játszó játékosokkal, a most futó arénák és a párbajfolyam, számok, tudnivalók; bármely névre kattintva a játékos adatlapja becsúszik. Lásd lent *Az 1v1 oldal* |
| `public/1v1-toplista.html` | az 1v1 Aréna saját toplistája (`/1v1-toplista`, 2026-12-05): az első 50 játékos ELO szerint, a toplistások száma, a szezon visszaszámlálása. A Discord 1v1-kártyájának „Toplista” gombja ide visz. Stílusa a `toplista.css` végén (`.tsingle`), lásd lent *Az 1v1 oldal* → Toplista |
| `public/1v1-elo.html` + `public/elo.css` | „Így működik az ELO” (`/1v1-elo`, 2026-12-16): az ELO-rendszer magyarázata röviden, a szerver valódi számaival (miért annyi a pont, a chat sora, bónuszok, nem számító párbajok, rangok, kérdések). Statikus, élő adat nélkül; a fejléce a `toplista.css` `.thero`-ja. Lásd lent *Az 1v1 oldal* → ELO-oldal |
| `public/styles.css` | a közös dizájnrendszer: betűk, színek (`:root`), a színes sávok (`[data-band]`), felső sáv és telefonos menü, gombok, az oldalak fejléce (`.band`), a pontmező helye (`.field`, `.slot`), szekciófejlécek (`.head`), számsor (`.nums`), dobogó (`.pod`), lenyílók (`.acc`), záró sáv (`.cta`), 404, lábléc, beúszás, oldalátmenet, „mozgás kikapcsolva” |
| `public/dots.js` | a pontmező: az oldalak fejlécének pontokból álló ábrái (térkép, dobogó, pajzs, kés, szám …). Egyetlen WebGL-hívás, magától leáll. A használata a fájl elején; lásd lent *A pontmező* |
| `public/arena-rhythm.js` | az `/1v1` „Mikor érdemes jönni?” blokkja: a hét óráinak pontrácsa és az üres aréna melletti mondat (stílusa az `arena-hub.css`-ben). Lásd lent *Az 1v1 oldal* → Heti ritmus |
| `public/lfg.css` | a csapatkeresések kártyái és táblája (`.lfg-*`, `.lfgboard`): a `/kozosseg` és a `/csapattars-keresese` tölti be |
| `public/elo.js` | az ELO-kalkulátor (`/1v1-elo`) |
| `public/site.js` | a közös szkript minden oldalon: felső sáv és menü, a Steam-fiók gombja (közös belépés, lásd lent), egyszeri beúszás, animációkapcsoló, a bot-bemutató fülei, másolás gombok, és ahol kell, az élő adat (`/api/stats`, 30 mp-enként): Discord-számok, a hangszobák, a következő hiányos csapat (`[data-lfg-squad]`), az aréna állapota, címe és ELO-toplistája, a párbajfolyam (`[data-feed]`), aktivitási toplista fülekkel. A profiloldal a `window.cs2hun` segédeit használja. Minden lekérés után `cs2hun:stats` eseményt küld (`detail`: `{ data, now, stale, liveStale }`, hibánál `{ error: true }`), és a `window.cs2hun.stats`-ba is beteszi: az `arena-hub.js`, a `community-hub.js` és a `dots.js` ebből dolgozik, külön nem kérnek le semmit |
| `public/jatekos.html` + `public/player.css` + `public/player.js` + `public/duel-log.js` (a párbajnapló számolása) | a játékosprofil (`/jatekos/<slug>`) sablonja és szkriptje; magában a `/jatekos` kezdőoldal. Lásd lent *Játékosprofilok* |
| `public/boot.js` | azonnal fut: `js` osztály, mozgás-mód (`data-motion`, `data-calm`) és az évszak (`data-season`) – ettől nem villan fel a tartalom betöltéskor; kikapcsolt animációknál az oldalátmenetet is átugorja |
| `public/img/bot/*.webp` | a bot saját kártyái (rang, kredit, szintlépés) a bot-bemutatóhoz: az `assets/kartyak-bemutato.png` kivágásai, kicsinyítve |
| `scripts/layout.mjs` + `scripts/build-layout.mjs` | a közös felső sáv, lábléc és ikonkészlet **egy helyen**: a kézzel szerkesztett oldalakba a `<!-- layout:… -->` jelölők közé írja be (`node scripts/build-layout.mjs`), a `/parancsok` oldalt a `build-commands.mjs` ugyanebből építi. Menüpont vagy láblécelem módosítása csak itt, utána futtasd mindkettőt. A deploy előtti ellenőrzés (`.github/scripts/website-check.mjs`) elavult közös résznél megáll |
| `public/biztonsag.html` + `public/security.css` | a „Biztonság” oldal (`/biztonsag`): védelmi rétegek, egy támadás útja, adatkezelési táblázat. Tartalma a bot tényleges működését írja le (`docs/biztonsagi-vedelem.md`), ezért a bot biztonsági funkcióinak változásakor ezt is frissíteni kell. Szándékosan nem tartalmaz küszöbértékeket és belső részleteket. Az adatkezelési táblázat számai a `.env` alapértékei (`AUDIT_LOG_ARCHIVE_DAYS=180`, `MESSAGE_SNAPSHOT_DAYS=14`): ha ezeket vagy a `SECURITY_*_ENABLED` kapcsolókat módosítják, az oldalt is frissíteni kell. A szóhasználat a szerver ranglétráját követi (Próbaidős Admin → Admin → FőAdmin → Tulajdonos), „moderátor” nem szerepelhet. Ha a szerver `.env`-jébe `ANTHROPIC_API_KEY` kerül, bekapcsol az MI-képellenőrzés (az új tagok képeit külső szolgáltatás értékeli): ekkor az adatkezelési táblázatot ki kell egészíteni. |
| `public/parancsok.html` | **generált** oldal: a bot összes parancsa (`/parancsok`) – ne szerkeszd kézzel, lásd lent „A parancsok oldala” |
| `public/commands.css`, `public/commands.js` | a `/parancsok` oldal stílusa, keresője és kategóriaszűrője |
| `public/img/arena/*.webp` | a skin-képek (a WeaponPaints nyilvános képeiből, helyben, kicsinyítve): az AK-47 és a kés képéből a `dots.js` pontokat is rajzol |
| `functions/` | `/api/stats`, `/api/push` és `/api/live` (a botnak), `/api/arena/*` (profilok és képeik, a botnak), `/jatekos/<slug>` (profiloldal), `/og/jatekos/<slug>.jpg` (megosztási kép), `/api/account` (a belépett látogató), `/api/card/*` (rangkártya-szerkesztő, a profilból kért szerkesztő is), `/api/skins/*` (skinválasztó), `/discord` (átirányítás a meghívóra, kattintásméréssel), `/api/discord-clicks` (a botnak) |
| `lib/arenaApi.js` | az élő adat, a profilok, a kattintások és a profilból kért szerkesztő közös része (táblák, ellenőrzések, a profiloldal kitöltése `renderProfilePage`, a tartalék CSP) |
| `public/kartya.html` + `kartya.css` + `kartya.js` | a rangkártya-szerkesztő (`/kartya`), lásd lent |
| `public/skins.html` + `skins.css` + `skins.js` | a skinválasztó (`/skins`), Steam-belépéssel, lásd lent *Skinválasztó* |
| `public/card-renderer.js` | **generált**: a bot rangkártya-rajzolója a böngészőben (`scripts/build-card-renderer.mjs`) |
| `scripts/render-og.mjs` + `scripts/og-split.html` | a megosztási képek (`img/og-*.jpg`): a sablon (nem kerül fel az oldalra) az oldalak fejlécét rajzolja kétszeres felbontásban; lásd lent *Megosztási képek* |

## Kinézet

2026-12-21-én teljesen újra készült (a tulajdonos kérése: „alkoss valami igazán kiemelkedőt”, egyedi, letisztult, ne legyen
sablonos). Az arculat a logóból jön: a célkereszt három színe a három projekt.

- **Színek** (`styles.css`, `:root`): zöldes árnyalatú, majdnem fekete alap (`--bg` `#0b110e`), és a zászló három színe
  sávként: `--flag-red` `#d32a3c` (Közösség), `--flag-white` `#eef1ea` (bot, tudnivalók), `--flag-green` `#17693f` (1v1 Aréna).
  Sötét alapon szövegnek a világosabb párjuk (`--red`, `--green`). A gombok semlegesek: sötéten világosak, világoson sötétek.
  Fényfolt, színátmenet, füst, üveghatás és árnyék nincs.
- **Sávok** (`data-band="red|green|paper|dark"`): a sáv minden benne lévő elem színét a változókon át állítja be, ezért ugyanaz
  a gomb, lista vagy lenyíló mindenhol olvasható. Új elemnél csak változót használj (`--text`, `--line`, `--btn` …), fix színt ne.
- **Az oldalak váza**: `.band` fejléc az oldal színével (balra cím és gombok, jobbra a pontokból álló ábra), sötét tartalom
  hajszálvonalakkal, a végén `.cta` sáv, lábléc. Az oldal színe a menüben és a kiemelésekben is megjelenik (`body[data-tone]`).
- **Betű**: egyetlen család, az Archivo (OFL, helyben): a széles vágata (`--display`) a címeké és a számoké, a normál a
  szövegé. Mondatkezdő nagybetű; nincs csupa nagybetűs cím, kétszínű cím és kis felirat a címek fölött.
- **Geometria**: 1280 px széles tartalom, 4–6 px lekerekítés, 1 px-es vonalak. Rámutatáskor a gomb köré négy célkereszt-vonás
  húzódik.
- **Szövegek** (a tulajdonos kérése, 2026-12-21): rövid, tárgyszerű, természetes; töltelék, marketinges közhely és felesleges
  jelző nélkül. Ami nem illik a márkához (mikulássapka, giccs), nem kerül az oldalra.
- **Rangjelzés**: a toplistákon a rang neve és egy színes négyzet (`.tier tier--silver|gold|mg|eagle|smfc|ge`), saját
  jelöléssel – a játék rangképei a Valve tulajdonai, ezért nem kerülnek az oldalra. A rang az ELO-ból a játékszerver
  pluginjával azonos határok szerint jön (`site.js`: `TIER_LIMITS`, ugyanaz, mint a `game-server/plugin/CS2HUN` `SkillGroupElo`
  alapértéke). Ha a szerveren a határokat átírják, a `site.js`-t, az `1v1.html` rangsávját és táblázatát, valamint az
  `1v1-elo.html` rangtábláját is frissíteni kell.

### A pontmező (`dots.js`)

Az oldalak közös jele: pontokból álló ábra, lehetőleg valódi mennyiséggel. A főoldalon egy pont egy tag, a Közösségen egy
üzenet, az 1v1-en egy párbaj, a toplistán egy játékos; ilyenkor az ábra alatt ki is van írva. Ahol nincs mögötte szám (pajzs,
szív, kés), ott nincs is felirat. Az egér célkereszt lesz fölötte, kattintásra a pontok szétugranak, majd visszaállnak.

- Mező: `data-field` a sávon, benne egy vagy több `<div class="slot" data-dots="…">`. Az ábrák a `dots.js` `SHAPES` táblázatában
  vannak (kis vászonra rajzolt alakok); a `text` bármilyen rövid szöveget, a `columns` oszlopdiagramot rajzol
  (`data-values`), a `text` + `data-text="week"` az év hetének számát.
- Az élő adat a `data-count` / `data-values` / `data-filled` átírásával változtatja a képet, a pontok maguktól átrendeződnek.
- Ha a pontok megálltak, a rajzolás leáll. Kikapcsolt vagy csökkentett mozgásnál és WebGL nélkül állókép készül.
- Akadásmentesség (2026-12-22, mérve): az élő adat 30 másodpercenként ugyanazt az értéket is visszaírja; a pontok csak valódi
  változásra mozdulnak (`MutationObserver` a régi értékkel vet össze, a `setCrowd` változatlan létszámnál nem csinál semmit,
  a rács körüli kis eltérés pontonként állandó). A főoldal vászna nem ragad a képernyőhöz: 140% magas, a tartalommal görög
  (a böngésző görgeti), és a `dots.js` csak akkor teszi arrébb, ha a képernyő a széléhez ér (`nextAnchor`). Így görgetés
  közben nincs képkockánkénti újrarajzolás, és a pontok nem késnek a szöveg mögött. Ezt ne állítsd vissza `sticky`-re.
- **Külön szálon rajzol** (2026-12-22, `dots-worker.js`): a WebGL-vászon első képkockája a fő szálon minden oldalváltáskor
  50–200 ms-ra megállította az oldalt (mérve: pontmező nélkül nincs ilyen). A `dots.js` számolja a pontokat, a kész tömböt
  átadja a szálnak, az rajzol (OffscreenCanvas). A főoldal vándorló vásznánál két vászon váltja egymást: az új helyére előbb
  a rejtett rajzolódik meg, és csak utána cserélnek. A szál címe a `<link rel="prefetch" href="/dots-worker.js" data-dots-worker>`
  -ből jön (ujjlenyomattal); ahol ez nincs, vagy a szál nem indul, a fő szálon rajzol, végül állókép.
- A mező csak az oldalváltás (View Transitions) vége után indul (`boot.js`: `window.cs2hunTransition`, `dots.js`:
  `transitionDone`), és a shaderek a `KHR_parallel_shader_compile`-lal a háttérben fordulnak: így a főoldalra lépéskor az
  átúszás nem akad meg.

## Akadásmentesség: animációs szabályok

A tulajdonos kérésére az animációk semmilyen körülmények között nem mehetnek a teljesítmény rovására. **Mérve** (2026-12-21,
Playwright, 4× lassított processzor): a főoldal 11 kérés és kb. 300 KB (tömörítés előtt), a legnagyobb elem 0,3–0,6 mp alatt
megjelenik, az elrendezés nem ugrik (CLS 0–0,01), és betöltés után 5 mp-cel egyik oldalon sem fut képkocka-számítás.

- **Animáció csak `transform` és `opacity` lehet** – ezeket a videokártya futtatja. Nem lehet animálni színt (kivétel a kis
  linkek színe rámutatáskor), árnyékot, `top`/`left`/méretet, `clip-path`-ot és szűrőt. `backdrop-filter` nincs.
- **Folyamatosan nem fut semmi.** Ami mozog: a pontmező (amíg a pontok a helyükre érnek, vagy az egér fölöttük van), a
  görgetéskor egyszer beúszó részek (`data-reveal`, IntersectionObserver, utána leválik), a bot-bemutató megnyíló jelenete,
  a dobogó és a sávok felépülése új adatnál, a rámutatás, a menü megnyitása és az oldalátmenet.
- **Görgetéskor** a JS csak egy osztályt vált a felső sávon; a pontmező azt nézi, melyik ábra van középen. Az ugrósáv
  (`.jumpnav`) `position: sticky`, az aktív részt IntersectionObserver jelöli (`site.js`: `setupJumpNav`).
- **Oldalátmenet**: a böngésző saját View Transitions-e (`@view-transition`, csak CSS; a többi böngészőben sima oldalbetöltés).
- **Előre letöltés**: a `_headers` `Speculation-Rules` fejléce a `speculation-rules.json`-ra mutat: ha az egér 0,2 mp-ig egy
  belső link fölött áll (telefonon érintéskor), a böngésző előre letölti a következő oldalt (csak prefetch, szkript nem fut).
  Az `/api/*`, `/og/*`, `/kartya`, `/parositas` és `/discord` kimarad.
- **Mozgás kikapcsolva**: a láblécben lévő gomb az összes animációt kikapcsolja (`sessionStorage`, csak az adott munkamenetre,
  `data-motion="off"`); a `prefers-reduced-motion` beállításnál (`data-calm="on"`) a beúszás csak áttűnés, a pontmező állókép.
- **Mérés újra**: egy helyi kamu szerver kell, ami a `public` mappát a valódi `_headers`-szel (CSP) szolgálja ki, és kamu
  `/api/stats` választ ad; a lassítást a Chrome DevTools protokoll `Emulation.setCPUThrottlingRate`-jével (4) érdemes mérni.

## 1v1 Aréna: fejlesztés alatt (2026-12-29 óta, átmenetileg)

A tulajdonos kérése (2026-12-29): a weboldalon minden, ami az 1v1 Arénához tartozik, csak ennyit írjon ki: „Fejlesztés alatt, jelenleg nem elérhető!”
A lenti *Az 1v1 oldal*, *Játékosprofilok* és *Skinválasztó* szakaszok a kikapcsolt, teljes változatot írják le.

- **Oldalak**: `/1v1`, `/1v1-toplista`, `/1v1-elo`, `/skins`, `/jatekos` – a `<main data-arena-off>` csak a mondat. A
  `/jatekos/<slug>` függvénye a sablonban lévő `data-arena-off` jelre minden profil helyett ezt adja (a megosztási kártyán sincs adat).
- **Részek más oldalakon**: a főoldal zöld fejezete és a `/kihívás` sora, a `/toplista` zöld oszlopa, a `/kozosseg` GYIK-ja és
  szabályzata, a `/parositas` „Mire jó?” listája, a `/tamogatas` szerveres VIP-előnyei, a `/parancsok` `/kihívás` kártyája
  (`data/commands.json`: `unavailable`), a telefonos menü „Csatlakozás a szerverhez” gombja (`layout.mjs`), `llms.txt`.
- **Ami marad**: a menüpontok (az oldalak a mondatot mutatják), a `/biztonsag` adatkezelési táblázata (az adatok megvannak), a bot
  feltöltései és az `/api/*` végpontok, valamint az aréna CSS- és JS-fájljai (most egyik aréna-oldal sem tölti be őket).
- **Az eredeti oldalak** a `website/arena-eredeti/` mappában vannak (nem kerülnek fel a webre). A próbák
  (`scripts/arena-test/elo.js`, `scripts/website-test/arena-site.mjs`) addig ezeket vetik össze a bot számaival: ha közben a
  pontozás vagy a rangok változnak, ezeket kell frissíteni.
- **Visszaállítás**: az `arena-eredeti/*.html` vissza a `public/` mappába (és a mappa törlése), a többi helyen a kikapcsoló PR
  változásait kell visszaírni (az utolsó teljes változat: `dc551c6` commit), a `commands.json`-ból az `unavailable` sort törölni.
  Utána `node scripts/build-layout.mjs` és `node scripts/build-commands.mjs`. A próbák maguktól visszaállnak a valódi oldalakra.

## A főoldal (`/`)

- **Nyitókép**: „Magyarország CS2-közössége” és Magyarország térképe, pontosan annyi ponttal, ahány tagja a Discordnak
  (`stats.members`); a világosak az online tagok, a pirosak a hangszobákban beszélgetők. A jelmagyarázat a három élő szám a térkép
  aljával egy vonalban (2026-12-26, a tulajdonos kérése: jobban észrevehető legyen), a pontok színével: egy számra állva csak a hozzá tartozó pontok maradnak fényesek. A pontok helye véletlenszerű.
  A határ, a Duna, a Tisza és a Balaton a Natural Earth közkincs adataiból (`dots.js`: `MAP`). Ha az élő adat nem ér ide
  időben, az előző oldalon látott létszámmal rajzol. Télen a pontok hóesésként érkeznek (`data-season="xmas"`).
- **Fejezetek** (`.chapter`, a magyar zászló sorrendjében: piros, fehér, zöld): görgetve ugyanezek a pontok rendeződnek át. A
  Közösségnél öt alak, annyi kitöltve, ahányan a legújabb nyitott csapatkeresésben vannak, mellette a hangszobák; a botnál a
  `/profil` kártyája és a parancsok; az 1v1 Arénánál az AK-47, a toplista első három helye, az elmúlt nap párbajai és a szerver címe.
- **Zárás**: a logó (C – katona – S) pontokból, a zászló színeiben, a Discord-gomb, alatta a támogatás sora.
- **Hullám a térképen** (2026-12-26, `dots.js`: `ping`, `ripple`): megnyitáskor a térkép halványan áll össze, majd Budapestről
  egy piros-fehér-zöld hullám kapcsolja fel az online tagokat. Kattintásra bárhonnan indul, és ha az élő adat szerint valaki
  most lépett be egy hangszobába, a pontjából kis hullám indul.
- **Az AK-47 tüzel** (`trigger`, `recoil`): lenyomva tartva másodpercenként tíz lövés, 30-as tár (`data-ammo`), újratöltés.
- **Görgetésjelző** (`.more`): lefelé szűkülő nyíl a térkép pontjaiból a nyitókép alján, a zászló három színében, lefelé
  futó hullámmal, szöveg nélkül (a tulajdonos kérése).
- **Elosztás**: asztalon a gombok a cím és a számok között középen állnak (a tulajdonos kérése).
- Kikapcsolt mozgásnál nincs hullám és tüzelés, és a rájuk utaló felirat sem látszik.
- A rajzolás a `site.js`-ben (`renderHome`, `renderSquad`) és a `dots.js`-ben; beégetett szám nincs.
- A felső sáv és a lábléc minden oldalon ugyanaz (a tulajdonos kérése, 2026-12-21).

## Community (`/kozosseg`) és a szóhasználat

- **Szóhasználat**: a címek és a szövegek tárgyszerűek (a tulajdonos kérése, 2026-12-21). A keresőknek szóló leírásokban
  (meta, JSON-LD, `llms.txt`) és a GYIK-ban a Counter-Strike 2 Hungary a tulajdonos korábbi kérése szerint „Magyarország
  legnagyobb és legaktívabb CS2-közössége” (ne „az egyik legnagyobb”). A módok sorrendje: Premier, Versengő, Szárnysegéd,
  Roham, Faceit. A márka neve **CS2 HUN**; a három projekt: Counter-Strike 2 Hungary (Discord-közösség), CS2 HUN (bot), CS2 HUN | 1v1 Aréna (szerver).
- **Újratervezés (2026-12-09, a tulajdonos kérése, az 1v1 oldal mintájára):** kevés szöveg, élő adat elöl. A rajzolás a
  `community-hub.js`-ben (a `site.js` `cs2hun:stats` eseményéből, külön lekérés nélkül), a stílus a `community-hub.css`-ben;
  animáció csak `transform`/`opacity`, egyszer (új adatnál), kikapcsolt mozgásnál semmi.
- **Az oldal**:
  - **Fejléc** (`#rolunk`, piros sáv): „Counter-Strike 2 Hungary”, a Discord-gomb, a meghívó másolása (`data-copy`), és az elmúlt 7
    nap üzenetei pontokból, naponként egy oszlop (`community-hub.js`: `renderWeekDots`; egy pont egy üzenet).
  - **Élő számok és három hasáb** (`.cx-now`, `.cx-deck`): **Élő** (`[data-cx-live]`: online, tagok, hangban hány csatornában, mai üzenetek a tegnapi
    ugyanennyi órához mérve, mai új tagok, és **hol vannak most a hangban**: a hangcsatornák kategóriái szerint), **a hét
    dobogója** (az első három heti XP szerint, a pillér magassága a valódi XP-arány), **csapatot keresnek** (a nyitott
    `/csapattárs`-keresések módonként és a legújabb három).
  - **Ugrósáv**: Élő · Csapatkeresés · Toplista · Számok · Bot · Tudnivalók.
  - **Csapatkeresés** (`#csapatkereses`): a nyitott keresések teljes listája (`[data-lfg-live]`, lásd *Élő csapatkeresések*).
  - **Toplista** (`#toplista`, `#heti-toplista`): a heti nézet az alapértelmezett (`data-board-default="week"`), mellette
    **a hét hangja** és **a hét chatje** (a legtöbb hangidő és üzenet a héten, 3–3 fő).
  - **Számok** (`#szamok`): Ma / 7 nap fül; üzenetek, írók, hangidő, hangban járt tagok, csúcs egyszerre, új tagok
    (változás a tegnaphoz / előző héthez), és két oszlopgrafikon (üzenetek, a legtöbb ember egyszerre a hangban) óránként
    vagy naponként, rámutatásra pontos érték, a képernyőolvasónak táblázat. Amíg nincs adat, a grafikonok nem látszanak.
  - **Bot** (`#bot`, a csapatkereső jelenete `#modok`; fölötte „Ma N parancs”), **Tudnivalók** (`#tudnivalok`: értékek
    `#miert`, GYIK `#gyik`, szabályzat `#szabalyzat`), záró felhívás.
  - A régi rövid linkek (`cs2hun.hu/rolunk` …) ezekre a horgonyokra visznek. A `/community` cím a `/kozosseg`-re irányít
    (`_redirects`).
- **Az adat** (`src/services/websiteSync.js`): a pillanatkép `activity: { today, week }` mezője az `/aktivitas` összesítője
  (`getSummary('ma'|'7nap')`; a 7 napos 15 percig gyorsítótárazott): `messages`, `chatters`, `voiceMinutes`, `voiceUsers`,
  `peak`, `peakAt`, `joins`, `commands`, `change: { messages, voice }` (százalék), `partial`, és `series` (`{ h | day, m, v }`,
  a jövőbeli órák nélkül, a nem mért óra `null`). A `weekly` mellé `voice` és `chat` (a hét hangja és chatje) került. Az élő
  adatban (30 mp-enként, `src/services/arenaWebsite.js` → `stats`) a `voiceRooms` (hány hangcsatornában vannak) és a
  `voiceGroups: [{ name, people, rooms }]`: csak a **mindenki által látható** kategóriák neve (szűrt, legfeljebb 32 karakter),
  csatorna- és tagnév nincs benne; az AFK-csatorna és a botok nem számítanak. Felhasználói azonosító sehol nincs.
- **A bot bemutatója**: hét fül (csapatkereső, PUG, szintek, kredit, láda, CS2-hírek, védelem), mindegyikhez egy kis
  „jelenet”: a bot saját kártyái (`img/bot/`), a /pug alap pályalistája (`src/services/pugManager.js`), a szintjutalmak
  (`scripts/render-szint-skala.js`), a skinek képei. JS nélkül a jelenetek egymás alatt látszanak. A „Példa” feliratú részek
  szemléltetések, nem élő adatok. Ha a bot számai (árak, jutalmak, pályák) változnak, itt is frissíteni kell.
- A bot része a `/parancsok` oldalra mutat (ezt a `build-commands.mjs` ellenőrzi).

## Frissítések (megszűnt)

A `/frissitesek` oldal (dátumos napló és az 1v1 Aréna heti naplója) 2026-12-22-én a tulajdonos kérésére megszűnt; a cím
301-gyel a főoldalra visz (`public/_redirects`). Heti naplót már nem kell írni.

## Heti toplista (`#heti-toplista`)

A Community oldal aktivitási toplistája fölött három fül van: **Ez a hét** (2026-12-09 óta ez nyílik meg, `data-board-default="week"`), **Múlt hét** és **Összesített** (szint szerint, mint a `/toplista`). A heti
lista a hét eleje (hétfő 00:00, magyar idő) óta szerzett XP szerint rendez, mellette a heti üzenetek és a heti hangidő látszik.
A `https://cs2hun.hu/kozosseg#heti-toplista` (rövid link: `cs2hun.hu/heti-toplista`) cím egyből a heti nézetet nyitja meg (eseményekhez megosztható).

- **Az adat** a bot pillanatképének `weekly` mezője: `{ start, end, measuredFrom, top: [...], voice: [...], chat: [...], lastWeek }` (a sorokban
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

- **Címek (`<title>`, 2026-12-24)**: elöl az, amit az emberek beírnak („magyar CS2 1v1 szerver”, „magyar CS2 Discord-szerver”,
  „CS2 csapattárs kereső”), a végén a márka, mindenhol **CS2 HUN** (a „CS2 Hungary” egy másik Discord-szerver neve is).
  A cím legfeljebb kb. 60, a leírás kb. 160 karakter, különben a Google levágja; a JSON-LD `name`/`description` ugyanaz.
  A `sitemap.xml` `lastmod` csak valódi tartalmi változásnál frissül. A szerver címe az `/1v1` HTML-jében is benne van
  (a főoldalon is), hogy JavaScript nélkül is olvasható legyen: ha a cím változik, mindkettőt át kell írni.
- `index.html`: tiszta cím és leírás, `hreflang`, Open Graph/Twitter, JSON-LD (`WebSite`, `Organization`, `WebPage` a két
  irány hivatkozásával).
- `kozosseg.html`: JSON-LD (`WebPage`, `BreadcrumbList`, a bot `SoftwareApplication`-ként, `FAQPage`). A `#gyik` szekció szövege
  **szó szerint egyezik** a JSON-LD `FAQPage` szövegével – módosításkor mindkettőt át kell írni.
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
- **Téli mód** (`boot.js`: `data-season="xmas"`, nov. 15. – jan. 6. automatikusan, vagy `?xmas`; kikapcsolás: `?xmas=0`): a
  2026-12-21-i megújítás óta egyetlen dolgot változtat: a főoldal térképének pontjai hóesésként érkeznek. A korábbi téli
  díszek (külön hóesés, dér, hópelyhek) kikerültek (a tulajdonos: „ami nem illik, ne legyen rajta”).
- `functions/_middleware.js`: a `cs2hun.pages.dev` és a `www.cs2hun.hu` átirányít a `cs2hun.hu`-ra (az `/api/` kivétel, mert a bot oda tölt fel).
  A middleware csak a `public/_routes.json`-ban felsorolt címeken fut (lásd lent, *Terhelés és a Cloudflare napi kerete*).
- `public/discord.html`: tartalék a `/discord` címre (azonnali átirányítás az állandó meghívóra). Rendesen a `functions/discord.js`
  válaszol; ez csak akkor látszik, ha a Cloudflare a függvényeket épp nem futtatja, így a „Csatlakozom” gomb akkor is működik.
- `_redirects`: a Google Search Console igazolófájlja átirányítás nélkül, a pontos `.html` címen (a Pages egyébként 308-cal levágná a `.html`-t) – ne töröld.
- Kipróbált, de **nem használt**: `content-visibility: auto` a képernyőn kívüli szekciókon – gyorsabb betöltést ad, de a menüből és a `#horgonnyal` való ugrás pontatlan lett tőle.

## Terhelés és a Cloudflare napi kerete

Az ingyenes Cloudflare-csomagban a **függvényhívások** (Pages Functions) száma napi 100 000 (UTC éjfélkor nullázódik), a statikus
fájlok (HTML, CSS, JS, képek, betűk) kiszolgálása korlátlan és ingyenes. Ezért:

- **`public/_routes.json`**: a függvények csak az oldalak címein (`/`, `/kozosseg`, `/biztonsag`, `/parancsok`, `/csapattars-keresese`, `/kartya`
  – a www és a pages.dev átirányítása miatt), a játékosprofilokon (`/jatekos`, `/jatekos/*`) és képeiken (`/og/*`), a `/discord`-on
  és az `/api/*` alatt futnak. Nélküle a gyökérben lévő
  `_middleware.js` miatt **minden** kérés (minden CSS, JS, kép, betű) függvényhívás lenne: egy oldalmegnyitás kb. 15 hívás.
  Új oldalnál a címét ide is fel kell venni (különben a www-címe nem irányít át). Legfeljebb 100 szabály lehet.
- **Ha a napi keret mégis elfogy**: a projekt alapból „fail open” módban van, vagyis a Cloudflare a függvények helyett a statikus
  fájlokat szolgálja ki. Az oldal ilyenkor is betölt, csak az élő számok helyén „–” áll, a `/discord` a tartalék oldalra visz
  (`public/discord.html`), a kártyaszerkesztő pedig éjfélig (UTC) nem ment. Ezt ne állítsd „fail closed”-ra.
- **Élő adatok**: a böngésző 30 másodpercenként kéri le (`site.js`, `REFRESH_MS`, csak a **látható** fülön és csak azokon az
  oldalakon, ahol van mit kirajzolni: a főoldalon, a `/kozosseg`-en és az `/1v1`-en; a tulajdonos döntése, 2026. november:
  gyakori frissítés WebSocket helyett), fülváltáskor legfeljebb 30 mp-enként; a válasz a böngészőben és a peremhálózaton 20 mp-ig
  gyorsítótárazott (egy KV- és egy D1-olvasás 20 mp-enként és adatközpontonként). A `/discord` a meghívót 5 percig
  gyorsítótárazza (a kattintást ettől még számolja). A KV-hiba nem 500-as hiba, hanem rövid `503` válasz.
- **Becslés**: oldalmegnyitásonként 1 hívás + látogatónként, amíg a fül látható, 30 mp-enként 1 (egy 5 perces látogatás kb. 10
  hívás) + a bot (30 mp-enként 1 élő adat = napi 2 880, 5 percenként 1 pillanatkép, a profilok csak változáskor, a
  kártyaszerkesztő percenként 1, nyitott szerkesztőnél 4 mp-enként); a játékoskereső listája keresésenként legfeljebb 1
  (5 percig gyorsítótárazott). Napi néhány ezer látogatás belefér a 100 000-be; ha a
  Cloudflare-en (Workers & Pages → Metrics) a hívások tartósan 70 000 fölött járnak, a `REFRESH_MS`-t érdemes 60 mp-re emelni.
  A D1 ingyenes kerete (napi 5 millió olvasott és 100 000 írt sor) ehhez bőven elég.
- **Helyi terhelési próba**: `website/.dev.vars`-ba `SYNC_TOKEN=…`, `npx wrangler d1 migrations apply cs2hun-card --local`,
  `npx wrangler pages dev --port 8788`, majd például `npx autocannon -c 100 -d 10 http://127.0.0.1:8788/api/stats`.
- **Ajánlott Cloudflare-beállítás** (a kódon kívül): egy *Rate limiting* szabály (Security → WAF → Rate limiting rules; az ingyenes
  csomagban egy szabály jár): ha az URI path `/api/stats`, `/api/account`, `/api/card/session`, `/api/card/order` vagy
  `/api/card/request`, akkor IP-címenként 10 másodperc alatt 30 kérés felett blokkolás 10 másodpercig. A bot végpontjait
  (`/api/push`, `/api/live`, `/api/arena/*`, `/api/card/poll`, `/api/card/result`, `/api/card/request-result`,
  `/api/discord-clicks`) és a `/discord`-ot ne vedd bele (a mobilszolgáltatók sok előfizetőt engednek ki egy IP-címen, a
  „Csatlakozom” gomb ne akadjon el; a `/discord` úgyis gyorsítótárazott). Egy blokkolás csak annyit jelent, hogy pár
  másodpercig nem frissülnek az élő számok. A *Bot Fight Mode*-ot és az *Under Attack* módot ne kapcsold be tartósan: a bot feltöltéseit
  (és a keresőket, AI-crawlereket) is megakaszthatják.

## Tudnivalók

- **CSP**: a `_headers` szigorú (`script-src 'self'`, `style-src 'self'`), ezért nincs inline script és `style=""` attribútum. Kivétel a Cloudflare Web Analytics (sütimentes látogatottság-mérés): a Cloudflare által beszúrt `static.cloudflareinsights.com` szkript és a `cloudflareinsights.com` felé küldött mérés engedélyezett. A Google Analytics 4 (`site.js`: `GA_ID`, `setupConsent`) a `*.googletagmanager.com`, `*.google-analytics.com` és `*.analytics.google.com` címeket kapta meg; a gtag.js csak a sütisáv „Elfogadom” gombja után töltődik be, elutasításnál és visszavonásnál (lábléc: „Sütik”) a `_ga` sütik törlődnek. Üres `GA_ID` mellett nincs sáv és mérés. A sütisáv keskeny, a képernyő alján (2026-12-22, a tulajdonos kérése: a korábbi doboz kitakarta a főoldal számait); a helyét (`--consent-h`) a főoldal nyitóképe és a lap alja kihagyja, a `boot.js` már az első kirajzolás előtt jelzi (`html[data-consent="ask"]`), így a lap nem ugrik; választás után a `site.js` (`releaseConsentSpace`) leveszi a jelzést, és a nyitókép tartalma a sávval együtt lecsúszik. A nyitókép minden méretben kitölti a képernyőt, és sötét háttere a sáv mögött is végigér, a sáv pedig átlátszatlanul, a nyitókép összeállása után (1,1 mp) csúszik be: a következő, piros szakasz így betöltéskor sem villan fel (2026-12-26). A kulcs és a 12 hónap a `boot.js`-ben és a `site.js`-ben is szerepel: együtt kell átírni. A CSP-t a `lib/arenaApi.js` `FALLBACK_CSP`-jében is át kell írni. Az `/api/` válaszainak fejléceit a `functions/_middleware.js` állítja (a `_headers` a Functions válaszaira nem vonatkozik).
  A JS-ből beállított stílusok (`element.style…`) megengedettek. A QA-hoz érdemes a valódi `_headers`-szel kiszolgálni az oldalt.
- **Kinézet, háttér, mozgás**: lásd fent (*Kinézet*, *Akadásmentesség*). Minden oldalon `color-scheme: dark` és
  `theme-color: #0b110e`. A korábbi arculatok (a penge és a füst, a WebGL-füstös hero, a kettéváló főoldal) a git
  előzményeiben megtalálhatók.
- **Kattintási célok** (WCAG 2.5.8, legalább 24×24 px): a morzsamenü linkjei, az önálló szöveglinkek (`.textlink`), a
  parancsok oldalának kódcímkéi (`a.cmdref`) és a Toplisták „tovább” linkjei láthatatlan belső margóval nagyobbak, a sorok
  magassága nem változik. A mondaton belüli szövegközi linkekre a szabály kivételt ad.
- **Felső sáv** (minden oldalon ugyanaz, `layout.mjs`): logó, Közösség, 1v1 Aréna, Skinek, Parancsok, Toplisták; a
  mostani oldal alatt az oldal színe húz vonalat. Jobbra Támogatás (szív), a fiókgomb (kilépve „Belépés”, belépve profilkép és
  név) és a „Discord” gomb. 1240 px alatt a Támogatás és a fiók csak ikon.
- **Menü** (1024 px alatt): teljes képernyős, a három projekt három színes sávja a saját aloldalaival, alattuk a többi link, a
  Discord és a szerver gombja. Nyitva a lap többi része nem érhető el (`inert`), nem görög; Escape vagy egy link bezárja.
  JS nélkül a menü rejtve marad, minden link a láblécben is megvan.
- **Megosztási képek és szövegek** (amit a Discord, a Messenger stb. a link mellé tesz): oldalanként saját kép és szöveg. A szöveg
  az oldal `og:title` / `og:description` címkéje. A cím (`og:title`, `twitter:title`) a tulajdonos kérésére csak a név, illetve
  a név és a rész neve („Counter-Strike 2 Hungary”, „Counter-Strike 2 Hungary toplista”, „… biztonság”, „… parancsok”): a
  mondatot („Itt mindig megvan az ötödik.”, „Mi újság a botnál?”) a kép mondja el, kétszer nem kell. `og:site_name` nincs, mert
  a Discord a cím fölé külön sorba írná, és a név kétszer látszana. A böngészőfül és a Google-találat címe (`<title>`) a
  kereséshez hosszabb maradhat. A Discord a link előnézetét egy ideig gyorsítótárazza, ezért egy már elküldött link a régi
  szöveget mutathatja. Minden kép a `scripts/og-split.html` sablonból készül (2026-12-21 óta az új
  arculatban): fent a márkasáv, alatta az oldal színe, a neve, egy ténysor és a pontokból álló jele (a pontokat a `dots.js`
  rajzolja). A márkasávban a `logo.webp` van. A `PAGES` táblázatában egy sor egy oldal; ha egy oldal címe változik, ott is írd át, és készíts új képet.
  Elkészítés: `cd website && npm i --no-save playwright sharp && npx playwright install chromium`, majd
  `node scripts/render-og.mjs` (minden kép a `public/img` mappába, 2400×1260; csak egy oldal: `node scripts/render-og.mjs
  biztonsag`; próbaképek máshova: `OG_OUT=/tmp/og node scripts/render-og.mjs`). Minden cseréhez új fájlnév kell (a Discord URL
  szerint gyorsítótárazza; a `render-og.mjs` táblázatában a számot növeld), és az oldal `og:image` / `twitter:image` (és
  `og:image:alt`, JSON-LD `primaryImageOfPage`) címkéit is át kell írni: a kézzel írt oldalakban, a `/parancsok` oldalét a
  `scripts/build-commands.mjs`-ben, a rövid linkekét a `scripts/build-shortlinks.mjs` táblázatában, a saját kép nélküli
  játékosprofilokét a `lib/arenaApi.js`-ben és a `functions/og/jatekos/[file].js`-ben. A használt fájlnevek a `render-og.mjs`
  `PAGES` táblázatában vannak. A bot Discordra kitett ELO-magyarázata a kép másolatát használja
  (`src/assets/arena/elo-guide-banner.jpg`, az 1v1 szerver 3D-s logójával; ugyanez a parancs készíti, `elo-kartya` néven, a bot új kép után a kártyát újra kiküldi). A
  `#horgony` utáni rész a megosztásnál nem számít (a Discord nem kapja meg), ezért például a `cs2hun.hu/kozosseg#bot` a
  Community oldal képét mutatja – a szekciókhoz ezért vannak rövid linkek.
- **Toplisták** (`/toplista`, `public/toplista.html` + `toplista.css`; 2026. november, a tulajdonos kérésére): a két toplista
  egy helyen, egymás mellett (980 px alatt egymás alatt): balra a Discord aktivitási toplistája (ugyanaz, mint a
  `/kozosseg#toplista`, fülekkel: Összesített, Ez a hét, Múlt hét; a `#heti-toplista` a heti nézetet nyitja), jobbra az 1v1
  Aréna ELO-toplistája (a TAB-tábla, a nevek a profilra mutatnak). Ugyanazt a `/api/stats` adatot használja, mint a többi
  oldal (`site.js`: `data-board-*`, `data-arena-rows`); a Community és az arena stílusát is betölti. A menüben az 1v1 Aréna után.
- **Rövid linkek a Community oldal szekcióihoz** (megosztáshoz): `cs2hun.hu/rolunk`, `/miert`, `/modok`, `/bot`,
  `/heti-toplista` (ez a `/toplista#heti-toplista`-ra visz), `/szabalyzat`, `/gyik` (a `/toplista` önálló oldal, nem rövid link). Mindegyik egy kis statikus oldal (`public/<név>.html`) saját megosztási képpel
  és szöveggel, amely azonnal továbbvisz a Community oldal megfelelő részére (`/kozosseg#toplista` …; a `/heti-toplista` a
  heti nézetet nyitja). Nem kerülnek a keresőkbe (`noindex`). Generált fájlok: a `scripts/build-shortlinks.mjs` táblázatában
  szerkeszd őket, majd `node scripts/build-shortlinks.mjs`; a képek: `node scripts/render-og.mjs <név>`. Új rövid linket a
  `public/_routes.json` `include` listájába is vegyél fel (a www → cs2hun.hu átirányítás miatt).
- **Gyorsítótár és ujjlenyomatok**: a JS/CSS fájlok a `_headers` szerint egy évig (`immutable`) gyorsítótárazódnak, a HTML viszont nem. Ezért minden HTML-ben a helyi `.css`/`.js` hivatkozás tartalom-ujjlenyomatot kap (`/site.js?v=ab12cd34ef`). 2026-12-21 óta a közvetlenül az `img/` mappában lévő képek is (a fejléc logója, az Apple-ikon: `/img/logo.webp?v=…`), mert a `_headers` szerint a böngésző egy napig tárolja őket, és a logócsere után a telefonokon még a régi látszott; az előtöltött kép (`rel="preload"`, a füst) kivétel, mert a CSS ujjlenyomat nélkül kéri; ilyen most nincs. A böngészőikon (`/favicon.png`) szándékosan ujjlenyomat nélküli: a Google állandó ikoncímet kér, és minden új cím után napokig-hetekig a régi ikont mutatja a találatoknál; a böngésző ezt a fájlt minden betöltéskor újra ellenőrzi. **Minden telepítés előtt futtasd: `node scripts/stamp-assets.mjs`** (az `npm run deploy` magától is megteszi, a `/parancsok` oldal építése is). E nélkül egy új HTML mellé a látogató böngészője órákig a régi `site.js`-t használhatja (így maradt egyszer egy régi szám a főoldalon). Ellenőrzés: `node scripts/stamp-assets.mjs --check`. A GitHubos deploy (és a PR-okon a „Tesztek”) a `.github/scripts/website-check.mjs`-sel ugyanezt ellenőrzi, és elavult ujjlenyomatnál megáll; ilyenkor futtasd: `cd website && node scripts/stamp-assets.mjs`, és commitold az átírt HTML-fájlokat.
- **Telepítés**: az `audit` ágba kerülő `website/**` változás automatikusan élesre megy (`.github/workflows/website-deploy.yml`, feltöltés előtt a `.github/scripts/website-check.mjs` ellenőrzi az oldalt; a leírás: `docs/deploy-cybrancee.md`). Kézzel: Actions → *Deploy website (Cloudflare Pages)* → Run workflow, vagy a `website` mappából `npm run deploy` (`wrangler pages deploy --branch main --project-name cs2hun`). Visszaállítás: Cloudflare → Workers & Pages → `cs2hun` → Deployments → *Rollback to this deployment*.

## Az 1v1 oldal (`/1v1`)

A CS2 HUN | 1v1 Aréna szerver oldala (a szerver beállítása: `docs/1v1-szerver.md`). A főoldal 1v1 Arena fele ugyanebből az
adatból dolgozik (`site.js`, `data-arena-*`).

**Újratervezés (2026-12-07, a tulajdonos kérése):** kevés szöveg, élő adat. A zöld fejlécben a csatlakozás
és az elmúlt 24 óra párbajai pontokból (egy pont egy párbaj, `arena-hub.js`: `renderDuelDots`), alatta **élő állapot** (`[data-arena]`: online/offline, létszám a helyekhez, telítettség – Üres, Csendes, Élénk,
Pörgős, Telt ház –, a pálya, párbajok az elmúlt órában és napon, ki van fent), **dobogó** (az első három) és **Te** (a saját
statisztikád). Alatta: toplista mellékes listákkal (`#toplista`), a most futó arénák és a párbajfolyam (`#arenak`), számok
(`#szamok`), tudnivalók (`#tudnivalok`: három lépés, rangok, ELO, körök, parancsok, szabályok, VIP, skinek). A rajzolás az
`arena-hub.js`-ben (a `site.js` `cs2hun:stats` eseményéből, külön lekérés nélkül), a stílus az `arena-hub.css`-ben; animáció
csak `transform`/`opacity` (a csökkentett mozgás és az animációkapcsoló kikapcsolja). Az előző oldal a git-előzményben van.
A régi horgonyok megmaradtak (`#szerver`, `#palyak`, `#utmutato`, `#hogyan-mukodik`, `#korok`, `#elo`, `#rangok`,
`#parbajok`, `#parancsok`, `#szabalyok`, `#vip`, `#skinek`), így a régi linkek a megfelelő részre visznek.

- **Élő állapot**: a bot a pillanatképben (`/api/push`) egy `arena` mezőt is küld: `{ address, state, name, map, players,
  maxPlayers, checkedAt, lastOnlineAt }` (`state`: `online` | `offline` | `unknown`), vagy `null`, amíg a botnál nincs megadva
  az `ARENA_SERVER_ADDRESS`. A fent lévők listája 2026-12-07 óta (a tulajdonos kérése) az élő adatban van (`arena.roster`,
  lásd lent *Most az arénákban*). A
  `site.js` ebből tölti ki a dobozokat (`[data-arena]`, `data-state`: `loading` | `soon` | `online` | `offline` | `unknown`);
  15 percnél régebbi pillanatképnél „Ismeretlen”, és ha az adat nem érhető el (pl. a Cloudflare épp nem futtatja a
  függvényeket), szintén „Ismeretlen”. „Hamarosan” állapotban (nincs szerver) a Csatlakozás gombok a Discordra visznek.
  **Foglalt helyek** (2026-11-15): a szerver a nyilvános helyek számát mutatja maximumnak (`sv_visiblemaxplayers` 20), a
  VIP-ek és az adminok e fölött, foglalt helyen is beléphetnek; ilyenkor a létszám „30 / 30 +1 foglalt” (`site.js`:
  `playersText`; a Discord-kártyán „30 / 30 (+1 foglalt helyen)”, `src/services/arenaServer.js`: `formatPlayerCount`).
- **Heti ritmus** (`#mikor`, „Mikor érdemes jönni?”; 2026-12-22, a tulajdonos kérése): a hét napjai és órái szerint átlagosan
  hány játékos párbajozott. A bot a pillanatképben küldi (`arena.rhythm: { from, weeks, days }`, `days[0]` a hétfő, naponként
  24 szám **tizedekben**: 25 = átlagosan 2,5 játékos; `src/services/arenaSiteStats.js`: `rhythm`): az elmúlt 28 nap teljes órái,
  budapesti idő szerint, szezontól függetlenül, óránként legfeljebb egyszer számolva. Egy játékos egy órában egyszer számít.
  Nevet, azonosítót nem tartalmaz. Egy hétnél kevesebb mérésnél `null`, ilyenkor a blokk rejtve marad. Az `arena-rhythm.js`
  rajzolja: egy pont egy óra, a területe a létszám; a mostani óra bekarikázva; rámutatásra, koppintásra vagy a nyilakkal
  olvasható egy óra adata, a képernyőolvasónak naponkénti táblázat. Ha a szerver üres, a „Most az arénákban” doboz a
  következő 24 óra legforgalmasabb idősávját írja ki („Ma 18 és 22 óra között szoktak a legtöbben játszani.”): a csúcs
  körüli órák, amelyek elérik a csúcs 60%-át, legfeljebb 6 óra; 1 játékosnál kisebb átlagnál nem ír ki semmit.
- **Toplista** (`/1v1#toplista`): a pillanatkép `arena.top` mezője. A bot 2026-12-05 óta
  az első 50 játékost küldi és a toplistások számát (`arena.ranked`); az `/1v1` az első 10-et mutatja („Mind az 50” gombbal
  kinyitható), a `/toplista` oldal az első 10-et,
  a külön **`/1v1-toplista`** oldal (`data-arena-limit="50"`) mind az 50-et, fölötte „63 játékos a toplistán”
  (`data-arena-ranked`). A menüben ezen az oldalon az „1v1 Aréna” a jelölt, a láblécben az „ELO-toplista” ide mutat. Egy sor:
  `{ rank, name, elo, tier, wins, losses, slug, vip }` (a `slug` a játékosprofil címe, ha van; SteamID nincs benne). 2026-12-07
  óta még: `delta24` (ELO-változás 24 óra alatt), `prevRank` (a 24 órával korábbi helyezés; `null`: új a listán, „ÚJ”),
  `hs` (a fejlövéses győzelmek aránya, %), `weapon` (a legtöbb győzelmet hozó fegyver), `playtime` (játékidő, mp), a
  dobogósoknál `avatarUrl` (csak összekötött, nem rejtett tag Discord-képe). Az `/1v1` oszlopai: helyezés és mozgás (▲/▼/ÚJ),
  játékos, ELO (és a 24 órás változás), Gy–V, arány (sávval), HS, játékidő; keskeny képernyőn a kevésbé fontosak eltűnnek.
  A név a profilra mutat (`/jatekos/<slug>`). **A győzelem–vereség mérleg 2026-12-07 óta látszik** (a tulajdonos kérése;
  2026-11-01 és 12-07 között szándékosan nem). A név az összekötött tag Discord-neve (a
  `WEBSITE_HIDDEN_USER_IDS`-ben lévőké „Rejtett tag”), a többieké a játékbeli név (linket tartalmazó név helyett „Játékos
  (link a névben)”). A `site.js` és az `arena-hub.js` textContent-ként írja be. A rangsávon a toplista első helyezettje is látszik.
- **ELO-oldal** (`/1v1-elo`, 2026-12-16, a tulajdonos kérése: „ha valaki megkérdi, hogyan működik az ELO-rendszer, miért
  kapott ennyit, miért vont le annyit … röviden és tömören, érthetően … profi, prémium hatású”): hat szabály (esély, két szám,
  tizedre pontos, felzárkózás, új ellenfél, nagy különbség), pontok a tudáskülönbség szerint, a játékbeli chat sora
  magyarázattal, bónuszok, mikor nem mozdul, a 18 rang a rangvédelemmel, gyakori kérdések (ugyanezek a JSON-LD
  `FAQPage`-ben). A táblázat és a példák számai az `src/services/arenaSkill.js` `duelPoints` valódi kimenetei (két beállt
  játékos, bizonytalanság 52, a saját szintjén): **ha a pontozás vagy a rangok változnak, ezt az oldalt is frissíteni kell.**
  Ide mutat az `/1v1` „Így számít az ELO” blokkjának „Részletesen, példákkal” linkje, a `/1v1-toplista` fejléce, a lábléc
  („Így működik az ELO”), a profil várható pontja („Hogyan számol?”) és a profil „nem számított” megjegyzése. A menüben itt is
  az „1v1 Aréna” a jelölt (`layout.mjs`: `PARENT`).
- **Dobogó** (`[data-hub-podium]`): az első három a zászló három színén, profilképpel (ha van), alatta „X ponttal
  vezet Y előtt”. Csak akkor rajzolódik újra, ha a három vagy az ELO-juk változott (a talapzat ilyenkor újra felnő).
- **Te** (`[data-hub-you]`): belépve (a közös Steam-belépés, `/api/account`) a saját helyezésed, ELO-d, Gy–V, arányod,
  HS-ed és játékidőd (`/api/arena/profile`), gombbal az adatlaphoz és a profilhoz; belépés nélkül három lépés és a belépés
  gombja; ha még nincs profilod (kevés párbaj), egy mondat. Alatta játékoskereső (`/api/arena/players`, csak az első
  fókuszkor kéri le; ékezet és kis-nagybetű nélkül, nyilakkal és Enterrel).
- **Mellékes listák** a toplista mellett (`arena.boards`, az 5 perces pillanatképben): *A hét legjobbjai* (`week`: a hét –
  hétfő 0:00, magyar idő – óta szerzett ELO, a számított győzelmek és vereségek), *Legaktívabbak* (`active`: az elmúlt 7 nap
  párbajai, a nem számítók is), *Legtöbbet játszók* (`playtime`: játékidő), mindegyik legfeljebb 5. Egy elem:
  `{ name, slug, vip, elo, tier, rank }` + `delta, wins, losses` / `duels` / `seconds`; a név ugyanúgy, mint a toplistán. A
  bot a párbajnaplóból számolja (`src/services/arenaSiteStats.js`): az elmúlt 7 nap párbajai a memóriában vannak, frissítéskor
  csak az új sorokat kéri le; a szezon játékosonkénti adata (fejlövés, fegyver) egy csoportosított lekérdezés, 4 percig megőrizve.
- **Most az arénákban** (`#arenak`, az élő adatból, 30 mp-enként): `arena.roster: [{ name, slug, elo, tier, rank, vip, since,
  arena }]`, arénánként párba rendezve (az üres hely: „bot vagy új ellenfél”). A forrás a játékszerver pluginja: 3 mp-enként
  elküldi az arénákban (T vagy CT) lévők SteamID-jét (`challenges?online=…`, `docs/1v1-szerver.md`), a nézők és az `!afk`-ban
  lévők nincsenek benne; az aréna száma az A2S-lista pontszámából jön (név szerint párosítva, azonos nevűeknél nincs). Rejtett
  tag: „Rejtett tag” profil nélkül, ismeretlen: „Új játékos”. Ha a plugin 20 mp-nél régebben jelentkezett, `null` (nem
  tudjuk), ilyenkor nincs lista. SteamID nincs benne. Mellette: `arena.activity: { hour, day, players }` – párbajok az elmúlt
  órában és 24 órában (az élő kártya sorai). Alatta a párbajfolyam (`#parbajok`).
- **Számok** (`#szamok`): `arena.stats: { duels, headshots, day, week, players24, players7, playtimeSeconds }` – a szezon
  párbajai és fejlövés-aránya (%), párbajok 24 óra alatt és a héten, aktív játékosok 24 óra és 7 nap alatt, összes játékidő;
  alatta a pályák (`#palyak`).
- **Játékidő** (a bot oldala: `src/services/arenaPresence.js`, az `arena_playtime` tábla a tulajdonos jóváhagyásával): két
  egymás utáni plugin-jelzés közti időt annak írjuk jóvá, aki mindkettőben fent volt; a 20 mp-nél hosszabb kiesés (újraindulás,
  hálózati hiba) nem számít. 2 percenként (és leálláskor) mentve. Kezdőérték (egyszer, a bevezetéskor; a tulajdonos döntése:
  „becsléssel”): a megőrzött párbajnaplóból, ülésenként (5 percnél kisebb szünet egy ülés, plusz 1 perc a belépésre), külön
  oszlopban (`estimated_seconds`), így látszik, mennyi a becslés. A kijelzett érték a mért és a becsült összege.
- **Játékos-adatlap** (`<dialog data-hub-drawer>`): az oldalon bármely játékosnévre kattintva (sima kattintás; Ctrl- vagy
  középső kattintás a profiloldalt nyitja) jobbról, telefonon alulról becsúszik: helyezés, ELO, Gy–V gyűrű, HS, fegyver,
  játékidő, ELO-görbe, legutóbbi párbajok, link a teljes profilra. Adat: `GET /api/arena/profile?slug=<slug>` →
  `{ ok, slug, rank, total, profile }` (a profiloldal adata, SteamID nélkül), a böngészőben és a peremen 2 percig
  gyorsítótárazott; csak kattintásra kér. Esc, a háttér vagy a bezárás gomb zárja.
- **Visszaszámlálás a következő szezonig** (`[data-season-countdown]`, az `/1v1#toplista`-n és a `/toplista` ELO-oszlopában):
  amíg a következő ELO-szezon nem indult el, a bot a pillanatképben küldi: `arena.nextSeason: { label, startsAt }`
  (`src/services/arenaRatings.js`: `nextSeason`, a kezdet az `ARENA_SEASON_START`). A doboz a kezdés napját és óráját
  (magyar idő) és a hátralévő időt mutatja („15 nap 4 óra”), félpercenként frissül; a böngésző órája helyett a válasz `Date`
  fejlécéhez igazít. A kezdés után eltűnik, és pár másodperc múlva újra lekéri az adatot (új szezonnév, üres toplista).
  Ha nincs következő szezon (`null`), nem látszik.
- **Csatlakozás**: a gomb `steam://connect/<cím>` link (csak `host:port` alakú cím kerülhet bele). A Discord link gombja
  `steam://` címet nem fogad el, ezért a bot gombja a `/1v1#csatlakozas` címre visz: ilyenkor, ha a szerver online, az oldal
  magától is megnyitja a Steamet (egyszer). Az „IP másolása” egy kattintással a szerver címét (`host:port`), a
  „Konzolparancs” a `connect <cím>` szöveget másolja. Amíg nincs szerver, a cím helyén „Még nincs beállítva” áll, és a
  másolás gombjai nem látszanak.
- **Párbajfolyam** (`#parbajok`, mint a játék killfeedje): az elmúlt 6 óra legfeljebb 12 párbaja az élő adatból
  (`feed`: `{ at, winner: { name, slug }, loser: { name, slug }, gain, loss, rated, hs, weapon }`), a nevek ugyanúgy, mint a
  toplistán (összekötött tag: Discord-név, rejtett tag: „Rejtett tag”, a többiek: játékbeli név linkek nélkül). A főoldal
  aréna-felén a legutóbbi kettő látszik (linkek nélkül, mert az egész fél egy link; alacsony képernyőn és álló telefonon nem).
  Belépve a saját párbaj piros keretet kap.
- **Valós idejű?** Majdnem: a bot az élő részt (online, hangban, a szerver állapota és pályája, a párbajfolyam) 30
  másodpercenként küldi a D1-be (`/api/live`; a KV napi 1 000 írása ehhez kevés lenne), a böngésző 30 mp-enként kér újat, a válasz
  20 mp-ig gyorsítótárazott – a késés így legfeljebb kb. egy perc. A taglétszám és a toplisták továbbra is az 5 perces
  pillanatképből jönnek. 10 percnél régebbi élő adatnál (pl. a bot újraindul) csak a pillanatkép számít. A Cloudflare a
  játékszervert közvetlenül (UDP-n, A2S) nem tudja lekérdezni, WebSocket pedig a tulajdonos döntése szerint nincs.
- **Pályák** (`#palyak`, a *Számok* alatt): a most futó pálya élőben (a pillanatkép `arena.map`, az élő kártyán), a
  pályaváltás módja a parancsok között (15 perces pályák, `rtv`, `nominate`, `!nextmap`, `!maps`). **A szerver pályái** (`[data-arena-maps]`; 2026-11-15, 2026-12-08 óta a mostani pályalistából): a CS2HUN plugin
  pályaváltáskor elküldi a botnak a pályaszavazás listáját (RockTheVote `maplist.txt`, a telepítő írja a
  Workshop-gyűjteményből; `game-server/plugin/CS2HUN/Arena/MapRotation.cs` → `POST /cs2-api/<kulcs>/duel`
  `{ type: "maps" }`), a bot az `app_state` táblában `arena_map_rotation` kulccsal menti (`src/services/arenaServer.js`:
  `noteRotation`), és a pillanatképben csak ezeket küldi: `arena.maps: [{ name, label, lastSeenAt }]` és
  `arena.mapsFromRotation: true`. A `lastSeenAt` a lekérdezések során látott pályákból jön (`noteMap`,
  `arena_map_history`); a még nem futott pályánál `null` („Új a listán”). Amíg a plugin nem küldött listát (régebbi
  plugin), az elmúlt 30 napban látott pályák látszanak („Pályák az elmúlt 30 napból”). A most futót az élő adat
  pályaneve jelöli („Most fut”), a többinél „Utoljára: 3 napja”. Képek nincsenek (a Workshop-azonosító már megvan a
  listában, a Steam nyilvános `GetPublishedFileDetails` API-ja kulcs nélkül megadná őket).
- **Ugrósáv** (`.jumpnav`, a fejléc alatt): Élő · Toplista · Arénák · Számok · Tudnivalók. A felső sáv alatt
  ragad (a `body.has-jumpnav` a szekciók `scroll-margin-top`-ját a sáv magasságával megnöveli), telefonon vízszintesen
  görgethető (a jobb széle elhalványul), az aktív részt `aria-current` jelöli. Új szekciónál a sávba is vedd fel.
- **VIP** (`#vip`, 2026-11-15, a tulajdonos döntése: a VIP a támogatók köszönete, játékbeli előny nélkül): a négy előny a bot
  köszönőüzenetének listája (`src/services/vipWelcome.js`, `VIP_PERKS`), a foglalt helyek száma a
  `game-server/configs/slots.json`-ból (30 + 2; 2026-12-03-ig 20 + 2) – ha ott változik, itt (a *Tudnivalók* VIP-kártyáján és a
  `tamogatas.html`-ben) is. A támogatás a Patreonon megy (a #189 óta: `/tamogatas`, rövid link `/patreon`); a VIP-rész gombja
  a `/tamogatas` oldalra visz.
- **Egyszeri támogatás és skin-adomány** (`/tamogatas#modok`, 2026-11-17, a tulajdonos kérése: jutalom nélkül is lehessen
  támogatni, pénzzel vagy skinnel): három kártya (havi Patreon VIP-pel · egyszeri Revolut · skin Steam-cserével), mindkét
  egyszeri módhoz három lépés, a fogadó Steam-fiók ellenőrizhető adatai (Rupa, SteamID64 76561198272568412) a cserelink
  másolásával (`[data-copy]`, `site.js`), és a csalások elleni tudnivalók. A célok a `_redirects` rövid linkjeiben vannak
  (`/revolut`, `/skin-adomany`): ha a Revolut-link vagy a Steam-cserelink változik (pl. a Steamen új cserelinket kérsz),
  csak ott kell átírni. A bot `/támogatás` parancsa (`src/commands/tamogatas.js`) ugyanezekre a linkekre mutat.
- **A szerver parancsai és szabályai** az oldalon a játékszerver saját listáját követik (`game-server/plugin/CS2HUN/lang/hu.json`,
  `cs2hun.help.*`, és `game-server/configs/Advertisement.json`); ha ott változik, itt is frissíteni kell. Az ELO szabályai
  (0-s kezdés; ELO 2: beszoktatás az első 30 párbajban, a fejlövés +1-e a vesztestől, sorozatbónusz, az AFK-vereség nem
  számít; nincs napi párkorlát, legalább 1 párbaj a toplistához) a bot
  `src/services/arenaRatings.js`-éből és az `.env` alapértékeiből jönnek (`ARENA_ELO_PAIR_DAILY_LIMIT`, `ARENA_TOPLIST_MIN_DUELS`).
- **Képek**: a körök és a skin-ízelítő képei helyben vannak (`img/arena/`), a skinválasztó a WeaponPaints nyilvános képeit
  használja.

## Játékosprofilok, élő adat, Discord-kattintások

A tulajdonos kérésére (2026. november). Minden adat a rangkártya-szerkesztő D1-adatbázisában (`CARD_DB`, `cs2hun-card`) van,
öt új táblában (a tulajdonos jóváhagyásával; `migrations/0004_live_profiles.sql`, a függvények maguk is létrehozzák őket):
`site_live` (az élő adat és a helyezések), `arena_profiles`, `arena_cards`, `discord_clicks`, `card_requests`. A bot MySQL-je
nem kerül ki a netre: a weboldal csak azt látja, amit a bot feltölt (`src/services/arenaWebsite.js`, beállítás nélkül indul,
ha a `WEBSITE_SYNC_URL` és a `WEBSITE_SYNC_TOKEN` meg van adva). Állapot a Discordon: `/admin weboldal`.

- **Profil** (`/jatekos/<slug>`): annak van, akinek legalább annyi párbaja van, amennyi a toplistához kell (`ARENA_TOPLIST_MIN_DUELS`,
  alapból 1: aki már párbajozott; az oldalak szövegei is ezt mondják, ha változik, ott is át kell írni), és nincs a `WEBSITE_HIDDEN_USER_IDS`-ben. Tartalma (a tulajdonos döntése): név és kép (összekötött tagnál a
  Discord-név és -kép, egyébként a játékbeli név), ELO, rang, helyezés, legjobb ELO, párbajok száma, a 90 napos ELO-görbe
  (napi záróértékek, rámutatásra a nap értéke, táblázatban is) és a legutóbbi 10 párbaj (ellenfél, fegyver, fejlövés, ±ELO).
  2026-12-07 óta (a tulajdonos kérése) a győzelmek és a vereségek száma, a győzelmi arány, a fejlövés-arány, a kedvenc
  fegyver és a játékidő is (`[data-p-stats]`, `player.js`: `renderStats`; a törzsben `wins, losses, hs, weapon, playtime`). A cím nem a SteamID, hanem egy 10 jegyű kód: `HMAC-SHA256(WEBSITE_SYNC_TOKEN,
  'cs2hun-profile:' + SteamID)` első 10 hexa jegye (`src/services/arenaProfileSlug.js`) – állandó, de a SteamID nem fejthető
  vissza belőle. A profilok nem kerülnek a keresőkbe (`noindex`), és a sitemapben sincsenek.
- **Steam-link** (2026-12-27, a tulajdonos döntése): minden profilon és az `/1v1` adatlapján „Steam-profil” link (`site.js`: `steamLink`),
  a törzs `steam` mezőjéből. A `/párosítás` megosztása ezt nem érinti (az a `/stat`-ra szól); a rejtett tagnak nincs profilja,
  így linkje sincs. Az adatkezelési rész (`biztonsag.html`) ezt írja le: ha a szabály változik, ott is át kell írni.
- **Egymás ellen** (`#egymas-ellen`; 2026-12-22, a tulajdonos kérése): a futó szezon mérlege az ellenfelek ellen. A törzsben
  `rivals: { count, top, best, worst, all }` (`src/services/arenaWebsite.js`: `buildRivals`, az adat az
  `arenaRatings.getRivals`-ból): `top` a tíz leggyakoribb ellenfél (`{ slug, name, wins, losses }`), `best` / `worst` a legjobb és
  a legrosszabb mérleg (győzelem mínusz vereség; legalább 5 közös párbajtól, különben `null`), `all` minden ellenfél
  (`slug → [győzelem, vereség]`, legfeljebb 400). Ugyanúgy számol, mint a játékbeli „MÉRLEG”: a pont nélküli párbaj is benne
  van. Csak az szerepel, akinek van profilja, így az elrejtett tag és a törölt játékos nem. **Összevetés** (`player.js`:
  `setupRivals`): a listából, keresővel, vagy belépve a „Velem” gombbal; a másik profil a `/api/arena/profile`-ból jön, csak
  kérésre. A választás a címbe kerül (`/jatekos/<slug>?vs=<slug>`), a link elküldhető.
- **Párbajnapló** (`#parbajok`; 2026-12-24, a tulajdonos kérése): elsőre a profilban lévő 8 legutóbbi párbaj látszik, az „Összes
  párbaj” gombra pedig a teljes elérhető mérkőzéstörténet: ellenfél, eredmény, fegyver, pont, időpont. Szűrhető ellenfélre,
  eredményre és időszakra (egy nap; ha van korábbi szezonból való párbaj, szezonra is), fölötte a szűrt párbajok mérlege,
  napi bontásban is. 50 soronként töltődik be (`player.js`: `setupLog`; a számolás a `duel-log.js`-ben, böngésző nélkül is
  próbálható). A link elküldhető: `?parbajok=mind`, egy ellenfélre `?parbajok=<slug>`; az összevetés „Egymás elleni
  párbajaik” gombja is ide visz. Az oldal csak a tényeket mutatja, gyanúsnak senkit nem jelöl.
  **Adat**: `GET /api/arena/duels?slug=<slug>` (`functions/api/arena/duels.js`), csak kérésre, 2 percig gyorsítótárazva. A bot
  játékosonként és UTC-naponként egy tömör csomagot küld (`src/services/arenaWebsite.js`: `packDuels`, `syncDuels`), és csak a
  változott napot. A sorok a `site_live` táblában vannak (`duels:<slug>:<nap>`), új tábla nem kellett. Annyi látszik, amennyi a
  bot párbajnaplójában megvan (`ARENA_DUEL_RETENTION_DAYS`, alapból 90 nap): a teljes szinkron a kiöregedett napokat a
  weboldalról is törli. Akinek nincs profilja (elrejtett vagy törölt játékos), annak a naplója sem elérhető, a többiekében pedig
  „Rejtett tag”, illetve „Névtelen játékos”.
- **Feltöltés**: a bot 5 percenként (és másfél perccel indulás után) összegyűjti a profilokat, és csak a változottakat tölti
  fel (`/api/arena/profiles`, 25-ösével); a kikerülteket (pl. elrejtett tag) azonnal törli, 6 óránként pedig mindent újra
  feltölt, és a listán nem szereplőket a weboldalon is törli (`prune`). A helyezések egy sorban mennek (`site_live` → `arena_ranks`).
- **Megosztási kép**: a bot rajzolja (`src/services/arenaProfileCard.js`, 1200×630 JPEG: név, kép, ELO, rang, helyezés,
  ELO-görbe) és csak akkor tölti fel, ha a tartalma változott (`/api/arena/card`); a profiloldal `og:image` címkéje a kép
  verzióját is tartalmazza, így a Discord az újat kéri le. Kép nélkül az 1v1 oldal általános képe megy.
- **Az oldal**: a `functions/jatekos/[slug].js` a `public/jatekos.html` sablonba írja a címet, a megosztási címkéket és a profil
  adatát (a `main` `data-profile` attribútumába, mert a CSP beágyazott szkriptet nem enged); a `player.js` rajzolja ki. A
  `_headers` a függvények válaszaira nem vonatkozik: a biztonsági fejléceket a sablon statikus válaszából másolja, ha ott
  nincs, a `lib/arenaApi.js` `FALLBACK_CSP`-jét teszi rá – ennek egyeznie kell a `_headers` CSP-jével (a
  `.github/scripts/website-check.mjs` figyeli). A peremhálózat 60 mp-ig gyorsítótárazza.
- **Közös Steam-belépés** (felső sáv, fiókgomb; a skinválasztóval közös): `/api/skins/login?state=…&to=<útvonal>` – a `to` csak
  az oldal saját címei közül lehet (`lib/skinsApi.js`, `returnPath`), a Steam után oda tér vissza. A kulcs a böngészőben
  marad (`localStorage`, `cs2hun-skins-session`), a név, a kép és a saját profil címe a `/api/account`-ból jön (eltéve
  `cs2hun-account`, 12 óráig). A fiók menüje: Profilom, Skinjeim, Kilépés.
- **Rangkártya-szerkesztő a profilból**: a saját profilon a „Rangkártya szerkesztése” gomb `POST /api/card/request` (2 percenként
  egy). A link **nem** a böngészőbe megy (a `/stat` összekötés nincs ellenőrizve, bárki megadhat bármilyen SteamID-t):
  a bot a következő lekérdezéskor (az élő adat válasza jelzi, ha vár kérés) a Steam-fiókhoz kötött Discord-tagnak privát
  üzenetben küldi el. Állapotok: `sent`, `unlinked` (nincs összekötve), `ambiguous` (több tag is ugyanazt a SteamID-t adta
  meg – ilyenkor senki nem kapja meg, a `/rank` gombjával nyitható), `dm_closed`, `error`, 10 perc után `expired`.
- **Discord-kattintások**: minden `/discord` link `?src=<oldal>-<hely>` jelölést kap (`nav`, `menu`, `footer`; az oldalon belüli
  gombok `?src=<oldal>`; a `layout.mjs` és a `build-commands.mjs` írja), a `functions/discord.js` naponta és forrásonként
  számol (név, IP és süti nélkül; ismeretlen forrás: `other`, jelölés nélkül: `direct`). A Discordon: `/admin weboldal`
  (az elmúlt 7 nap forrásonként; `GET /api/discord-clicks?days=…`).
- **Játékoskereső** (`/jatekos`, a kezdőoldalon és a „nincs ilyen” oldalon; 2026-11-15): `GET /api/arena/players` →
  `{ ok, total, players: [{ slug, name, elo, rank, vip }] }`, helyezés szerint (a helyezés nélküliek a végén). A profilok
  törzséből csak ezt a négy mezőt olvassa (`json_extract`), SteamID és görbe nincs benne; séma-módosítás nem kellett. A
  böngészőben és a peremen 5 percig gyorsítótárazott, és csak az első kattintáskor kéri le az oldal (`player.js`:
  `setupSearch`); a keresés a böngészőben fut, ékezet és kis-nagybetű nélkül, a név elején kezdődő találatok előbb,
  legfeljebb 12 sor, Enterre az első találat. JS nélkül a kereső rejtve marad.
- **Próba**: `node scripts/website-test/arena-site.mjs` (a weboldal oldala: végpontok memóriás SQLite-tal, kamu Steam),
  `node scripts/website-test/arena-website.js` (a bot oldala: kamu Discord, kamu weboldal) és
  `node scripts/arena-test/site-stats.js` (az 1v1 oldal új adatai: játékidő, kik vannak fent, heti és aktív lista,
  helyezésváltozás, dobogó, virtuális órával).

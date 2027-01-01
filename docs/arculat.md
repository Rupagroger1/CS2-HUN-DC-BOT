# Arculat (2026. december)

2026-12-18-án a tulajdonos új, egységes arculatot kért („új logó, bannerek, összhangba kéne hozni a dolgokat”), és a
három javasolt logóirány közül a **trikolór H**-t választotta. Korábban legalább öt külön stílus élt egymás mellett
(kerek célkereszt-logó, zászlós ikon a hivatalos CS-figurával, lángos Discord-banner, narancs ügynökös panelbannerek,
trikolór „Counter Strike 2” felirat). Az új képeken nincs hivatalos CS2-grafika (ügynök, logó): minden saját rajz.

## A logó: a zászlós C – katona – S, térben (2026-12-25)

A tulajdonos a célkeresztes jelet mindenhol lecseréltette („többet nem szeretném látni ezt a logót sehol sem”), és azt kérte,
hogy a logó „összefüggésben legyen a jelenlegi Discord-logónkkal is”. Több irány után a mostani szerverikonját küldte el („ezen az
irányon menj tovább”), és a térbeli változatot választotta. A logó ezért **a szerverikon képe térben: a magyar zászló három
sávja, a fehéren fekete, csiszolt fémből a C – katona – S**.

- **A kész rajz:** `assets/branding/logo/logo.png` (1024×1024, ez a Discord-szerverikonnak is jó) és `logo-nagy.jpg` (2048×2048).
  Kézzel nem szerkesztjük; a kisebb méretek ebből készülnek: `node scripts/render-brand.js web` (`scripts/brand/logo.js`).
- **A weboldalon:** `img/logo.webp` (fejléc, lábléc, a megosztási képek márkasávja, a rövid linkek oldala), `favicon.png`
  (böngészőfül, Google) és `img/apple-touch-icon.png` (telefon kezdőképernyője). A fejlécben és a láblécben 42 képpontos: a gombokkal
  egyforma magas, velük egyező, 4 képpontos sarokkal (2026-12-26, a tulajdonos kérése: az 50 képpontos túl nagy volt, és kilógott az oldal stílusából).
- **A betűk magassága kötött** (a tulajdonos kérése: „ahogy az eredeti képen van”): a C és az S a szerverikonon mért helyen és
  méretben ül, a talpuk a katona talpa fölött van. 512-es rácson: C 54–203 × 210–327, katona 180–340 × 160–349, S 288–453 × 211–328.
- **Pontokból** (a főoldal végén és a Rólunk megosztási képén) ugyanez a felirat a zászló három sávjával: a
  `website/public/dots.js` `LOGO` útvonala. Ha a rajz változik, azt is írd át.
- **Mozgó változat a Discord-szerverikonnak:** `assets/branding/logo/logo-mozgo.gif` (512×512, 4 mp, végtelen kör), a kész
  logóból készül: `python scripts/render-logo-mozgo.py` (numpy, scipy, Pillow). **Három lövésből áll össze a logó:** a kamera
  ráközelít a katonára, elsötétül mögötte a kép, minden lövése bevág egy sávot a zászlóból (piros, fehér, zöld), végül a C és
  az S izzó fémként becsapódik a helyére, és feketére hűl. Az első elképzelést (lassú mozgás, fénycsík, egy lövés) a tulajdonos
  elvetette: „valami olyan kell, ami kicsiben is látványosan jól látszik”. A szerverlistában az ikon 48 képpontos, ezért itt
  minden mozdulat az egész képet kitölti. A Discord a listában csak ráhúzott egérnél játssza le, addig az első kockát mutatja:
  az pontosan a kész logó. A weboldalra ez nem kerül ki.
- **Animált szerverbanner hozzá** (a tulajdonos kérése: „egy ehhez illő nagyon király animált banner”):
  `assets/branding/logo/banner-mozgo.gif` (960×540, 4 mp, 9 MB, végtelen kör), `python scripts/render-banner-mozgo.py`. Az
  ikon katonája ide lő be: hullámzó selyemzászló előtt elalszik a fény, majd balról, az ikon felől három nyomjelző lövedék jön,
  a találatok sorra felgyújtják a zászló sávjait, közben izzó fémként becsapódik a CS2, a HUN és a .HU, és a helyükön kihűlnek.
  **Katona nincs a banneren:** az első változaton rajta volt, de nagyban a tulajdonos szerint „nagyon látszik, hogy AI által
  létrehozott karakter”, és az ikonon úgyis ott áll mellette. A fém betűket a Blender számolja, a selymet a szkript. **A Discord
  vágásához igazodik:** a csatornalista tetején a 63–490. sor látszik (960×540-es rácson), a szerver neve a 115–170. sorra kerül,
  ezért a felirat kb. a 225–362. sorban van, a zöld sáv pedig már a 388.-nál kezdődik, hogy jól látszódjon. Ezt is csak ráhúzott
  egérnél játssza le a Discord, az első kocka ezért a kész kép. A 10 MB-os korlát miatt a selyem minden második kockán lép, és a
  GIF-et a `gifsicle` tömöríti. A két mozgó kép közös része a `scripts/brand/mozgo.py`.
- **A meghívó háttere** (állókép, 1920×1080): `assets/branding/logo/meghivo-hatter.png`, `python scripts/render-meghivo-hatter.py`.
  A banner selyemzászlója, felirat nélkül (a tulajdonos kérése: „sima zászló legyen”). A Discord kártyája középen 480×589 képpont.
  Mobilon a kártya az egész képernyőt kitölti, ott a háttér nem látszik.

Így készült: Higgsfield, `nano_banana_3` (2k, 1:1), a szerverikon a mintakép. A kérés lényege: „Premium 3D redesign of the reference
icon, keeping its idea and layout exactly: a square Hungarian flag, the letters and the soldier are solid black polished metal
pieces, like a luxury car badge”; a zászló színei #C8102E és #14663A. Utána helyi képszerkesztéssel kaptak egyenletes színt a
sávok, és került a C és az S az eredeti helyére (a gép a katona talpával egy vonalba, túl alacsonyra tette őket).

A felépítés a hivatalos Counter-Strike-logót követi (a Valve védjegye), ezért saját márkaként nem védethető le.

**A Google-találat ikonja** a Google saját, tárolt másolata: ikoncsere után napokig vagy hetekig a régit mutatja, és állandó
ikoncímet kér. Ezért az ikon címe ezután mindig `/favicon.png`, ujjlenyomat nélkül; új ikonnál csak a fájl cserélődik. Gyorsítani
a Search Console-ban lehet: URL-ellenőrzés → `https://cs2hun.hu/` → Indexelés kérése (ezt csak a tulajdonos tudja).

Elvetett irányok: a „pajzs-H” (2026-12-24-én pár óráig kint volt, a tulajdonosnak nem tetszett, és nem kötődött a Discord-ikonhoz),
a katona a feliratban (C, katona, S, 2 HUN: „nem jo”), a katona egyedül a zászló színeiben, a holló, a csodaszarvas és a huszárzsinór.

## A /profil kártya (2027-01-01)

A tulajdonos kérése: a régi kártya „túl zsúfolt, túl sok az info rajta”, legyen „letisztult, prémium, komoly”. A terveket képen
kapta meg, és ezt választotta. Rajzoló: `src/rankCard.js` (`drawRankCard`, 1100×430).

- **Ami rajta van:** avatar, név, a nagy szintszám, egyetlen sáv, alatta helyezés, kredit, dicséret. Ami még nincs (dicséret), annak a
  helye sem látszik. Lekerült az üzenetszám, a hangidő, az XP-számok és a külön chat- és hangszint.
- **A sáv** a chat- és a hangszint közül azt mutatja, amelyikben a tag előrébb jár (a profilszint a kettő összege).
- **Alap háttér:** a csapatkereső nyelve (szénfekete lap, −12°-os sávok, trikolór). Téli dísz nincs rajta.
- **A boltban vett** háttér, keret és fény, meg a saját kiemelőszín érvényesül.
- **A weboldal szerkesztője** (`/kartya`) ugyanezt a rajzolót futtatja: módosítás után `node website/scripts/build-card-renderer.mjs`.
- **Próba:** `node scripts/economy-test/profile.js`.

## Discord-arculat: a tulipánkés (2026-12-21, este)

A tulajdonos a szerverprofil 3D-s bannerét és a C4-es ikont élőben látva teljesen tiszta lapot kért: új ikon és új, álló
banner, egy közös, prémium vizuális nyelven, a korábbi képek egyetlen elemének felhasználása nélkül. Több irány vázlata
(szegmenses és pályarajzos H, huszárcsákós maszk, tulipánok) közül egy színben, 24 px-es körben ez működött a legjobban:

**A jel egy félig nyitott pillangókés, ami egyben magyar tulipán.** A penge a középső szirom, a két markolat a két
szélső: balról jobbra piros, fehér (acél), zöld. A CS egyik legismertebb kése és a magyar népi díszítés egyik legismertebb
motívuma ugyanabban a formában. Szöveg nincs benne.

**A felirat (CS2 HUN) saját rajz, nem betűkészlet**, és a jel maga a HUN „U” betűje. A többi betű a jel formáiból épül: a
markolat vastagsága, pengehegyben kifutó végek, és ugyanazok a keskeny csatornák (H, N), amik a markolatot a pengétől is
elválasztják. A feliratban csak az U színes.

**Az ikon és a banner ugyanannak a tárgynak a képe.** Anyagok: szatén acél, eloxált piros és zöld markolat, majdnem fekete
lap. A banner bal oldalán a jel fekete acélból, óriásméretben is ott van, csak a peremén futnak végig a zászló színei; a
lapon alig látható dombornyomás az apró jelekből, fél lépéssel eltolva, a kékfestő rendje szerint. Nincs füst, szikra,
hüvely vagy ragyogás.

**A Discord vágásai szerint van elrendezve.** A tulajdonos képernyőképein az ikon a banner bal 30%-ára lóg, a profilkártya a
kép 2,44:1-es, a csevegésbe küldött meghívó csak a 4,17:1-es középső sávját mutatja. Ezért a felirat a szélesség
33–96%-a közé, függőlegesen középre került: semmi nem takarja és semmi nem vágja le. Az ikon hátteréből kör alakú vágásban is
marad levegő a szirmok hegye körül.

**Az animált ikon** nyugalmi képe pontosan az állókép, és ez az első kockája is. 5,5 másodpercenként egy lassú csillanás fut
végig rajta, közben a szirmok 2,6 fokot a penge felé hajlanak, majd visszanyílnak. Villogás nincs.

A rajz egy helyen van (`scripts/brand/tulipan.py`), a 3D-s testek és anyagok a `scripts/brand/dombormu.py`-ban, a jelenetek a
`scripts/render-tulipan.py`-ban (Blender Cycles, a `bpy` Python-csomagból; a telepítés a fájl elején van leírva, `--proba`
kapcsolóval pár másodperces próbakép készül). Ez egyelőre a Discord-szerver bannere (az ikonját a zászlós szerverikon váltotta le); a
weboldalon a szerverikon jeléből készült logó van (fent), a célkeresztet 2026-12-24-én mindenhol leváltottuk.

## A végleges, zászlós szerverikon (2026-12-22)

A tulajdonos a régi szerverikon irányát választotta (magyar zászló, rajta C – katona – S), és abból kért végleges, prémium
változatot: az arányok maradjanak, a kidolgozás legyen sokkal jobb, az animáció folyamatos és ne zavaró, és az ikon
animáció nélkül is legyen tökéletes. Az előző napi, fémlapos változatot (`ikon-cs.*`, villanógránáttal) ez váltotta le, az
a git előzményeiben van meg.

- **Az arányok a régi ikonéi.** A szerverlistában az ikon 40 képpont, ott dől el, hogy működik-e: ezért karcsú a katona,
  széles a C és az S, a jel teljes egészében a fehér sávban van, és a lapja tiszta fekete. A betűk 16–17 egységre állnak
  a katonától (a tulajdonos szerint korábban túl közel volt a C).
- **A zászló** 3D-s selyem, valódi redőkkel (`scripts/brand/selyem.py`). A sávok szélén varrás fut két sor öltéssel, a
  pirosba és a zöldbe a banner kékfestő rendű tulipán- és rombuszmintája van beleszőve, alig láthatóan.
- **A jel** fekete acél dombormű polírozott élekkel, a selyem előtt lebeg, és árnyékot vet rá. A betűk a CS2 HUN felirat
  betűinek széles változatai, vésett belső vonallal. A katona saját rajz (`scripts/brand/katona.py`): a hivatalos logó
  katonáját (a Valve védjegye) nem vettük át és nem rajzoltuk körbe, ennek AK van a kezében, magasan vágott sisakja és
  fülhallgatója van.
- **A fények:** a redőket kirajzoló alacsony fénynek a jel nem vet árnyékot (hosszan elnyúlna a fehér sávon), a rövid
  árnyék egy szemből jövő lámpáé. A piros csillanása is piros, különben rózsaszínnek látszana.
- **Az animáció** 4,2 mp, folyamatos, minden kockája felismerhető ikon, a kép sosem tűnik el. A selyem végig hullámzik, a
  jel finoman himbálózik. Egyszer elsül az AK (kis torkolattűz, kirepülő hüvely), a lövés hulláma körben végigfut a
  selymen, megbillenti a betűket, és ahol átmegy, aranyan felizzanak a szövetbe rejtett tulipánok. A végén egy fénysáv
  úszik át a fekete acélon. A hullámok egész számú kört tesznek meg, ezért az ismétlésnek nincs varrata; az első kocka az
  állókép.

A jelenet és az időzítés: `scripts/render-zaszlos-ikon.py`.

## A bot profilképe: robotfej (2026-12-22)

A tulajdonos olyan képet kért, amiről látszik, hogy bot, és hogy a CS2 HUN közösségé, a taglistában is felismerhető, és nincs
háttere. Előtte elvetett irányok: katona, zománcozott érme (kicsiben szétesett), síkbeli jelek (olcsó hatás), tulipán (nincs köze
a CS2-höz), AK-47 és karambit (nincs köze a bothoz).

- **Bot:** fehér, párnásan kerek robotfej, az arca egy fekete kijelző. **CS2:** a két szeme egy-egy világító célkereszt.
  **HUN:** játékos fejhallgató, a pántja és a kagylói piros, fehér és zöld.
- **Átlátszó háttér:** a kép körbe van vágva, és az egész robot elfér abban a körben, amire a Discord a profilképet vágja.
- **Az animáció** 4 mp, az első kockája az állókép: a robot lassan körbenéz, pislog, lő egy hármas sorozatot (a szemei pirosra
  váltanak és szétnyílnak, mint a játékban), aztán kacsint.

- **A profilkártya bannere** ugyanebből az anyagból: a fejhallgató három színe csőként fut a robot mögül jobbra, alatta a
  CS2HUN.HU felirat. A felirat jobbra ül, mert balra lent a profilkép, jobbra fent a menügomb takar.

- **A weboldalon** (2026-12-23, a tulajdonos kérésére) ez jelöli a botot: a `/parancsok` fejlécében (mozog; a
  főoldalról a tulajdonos kérésére 2026-12-25-én lekerült, hogy a pontok animációja ne szakadjon meg), a `/kozosseg#bot` címe előtt, a `/bot` rövid
  linken, és a `/bot` és a `/parancsok` megosztási képén. A fájlok (`website/public/img/bot/robot*.webp`) a `bot-ikon.png` és a
  feliratos animáció kicsinyített másai. A weboldal és a közösség logója továbbra is a célkereszt: az a CS2 HUN jele, a robot a boté.
- **A Discordon** a bot kártyái (`/help`, `/támogatás`) a bot élő profilképét mutatják, tehát maguktól követik a cserét.

A jelenetek és az időzítés: `scripts/render-bot-robot.py`.

## Az 1v1 Aréna logója: 1V1 (2026-12-23)

A tulajdonos külön logót kért az 1v1 szervernek, és hat 3D-s vázlat közül (célgömb, célgömb lőszerekkel, két lőszer, két robot,
kettéosztott robot, felirat) az önálló feliratot választotta: **3D-s 1V1, keret és háttér nélkül.** A piros és a zöld 1-es a két
ellenfél, köztük a fehér V: így a zászló is kiadja magát. Az anyaga és a fényei a bot robotjáéval közösek.

- **Az animáció** 5,6 mp (2026-12-23, a tulajdonos kérése: „valami komolyabb profibb látványosabb kreativabb”), az első kockája
  az állókép. Egy rézköpenyes lövedék hátulról átrobban a V-n; a V izzó törésfelületű szilánkokra hullik, és lassítva szétrepül,
  közben a kamera körbefordul, és oldalról is látszik a lövedék a légörvényeivel. Aztán visszapörög az idő, a szilánkok
  összeállnak, és a felirat villanással, lökéshullámmal és szikrákkal csapódik össze; a végén egy fénysáv úszik át a betűkön.
  A szétrepülés minden eleme egyetlen értékből jön (`scripts/brand/attores.py`, `spread`), ezért pontos a visszapörgetés és
  nincs varrat az ismétlésnél. Előtte: a két 1-es a V-nek billent (kevésnek bizonyult).
- **A weboldalon** (`website/public/img/1v1/`): az `/1v1` fejlécében a felirat **pontokból** áll, az oldal
  többi ábrájának stílusában, a két játékos között (`dots.js`: `SHAPES.duel`, `Field.shoot`; 2026-12-24, a tulajdonos kérése: a 3D-s
  animáció „nagyon nem illik a weboldal stílusához”). 6–7 másodpercenként az egyik játékos rálő a másikra: a lövedék a lövő saját
  pontjaiból áll össze, lassítva átszakítja a V-t, és a pontok maguktól visszarendeződnek. **3D-s animáció a weboldalra ne kerüljön.**
  2026-12-24 óta a 3D-s logó állóképként sincs a weboldalon (a tulajdonos kérése: „nagyon nem illik ide”). A főoldal
  aréna-részének címében és az ELO és a skinek megosztási képén az „1v1” a cím betűivel áll, végig fehéren
  (a tulajdonos kérése), a morzsamenükben sima szöveg. A mappában csak a Discordnak szóló `logo-512.png` maradt.
- **A Discordon** a `/szerver` 1v1 fülén (`logo-512.png`) és az ELO-magyarázat fejlécképén. Az #1v1-aréna állapotkártyáján nincs
  (2026-12-24, a tulajdonos kérése).
- **A játékban** a belépési választón és az üdvözlésen: a CS2 felülete itt csak vektoros rajzot fogad biztosan, ezért ott
  ugyanez a felirat lapokból rajzolva van (`scripts/hud/logo-1v1.js` → `brand.svg`). A játékosok a Workshop-csomag következő
  frissítésével kapják meg. Mozogni ott nem tud (a Panorama a szerver panelein csak átlátszóságot animál), és a CS2
  szerverlistája semmilyen szerverikont nem mutat.
- **Marad:** a csapatlogó üres közepű hatszöge (a pontszám kerül bele) és a falon a CS2HUN neon tábla.

A betűk és az állókép: `scripts/render-1v1-logo.py`; az animáció: `scripts/brand/attores.py`.

## A korábbi jel: trikolór célkereszt (2026-12-21, 2026-12-24-én visszavonva)

**Már sehol nem használjuk, új képre ne kerüljön.** A játékban a „várakozás ellenfélre” jele is ez volt: ott 2026-12-24
óta a két kard látszik (a rajza a Workshop-csomagban még megvan, de a plugin nem mutatja). A leírás és a rajzoló a többi, vele készült kép (bannerek) miatt maradt meg.

A tulajdonos 2026-12-21-én teljes, „prémium” arculatmegújítást kért (új logó, mozis banner, mindkettő animálva is),
a térdelő lövészt pedig elvetette („túl gagyi”). A cél egy olyan jel lett, amire az ember ránéz, és azonnal beugrik,
hogy ez a CS2 Hungary. Két irány közül (töltényzászló, trikolór célkereszt) a **trikolór célkeresztet** választotta.

A jel a játék célkeresztje: négy szár középső réssel, középen pont, vékony sötét körvonal. A felső szár piros, az
oldalsók és a pont fehér, az alsó zöld: fentről lefelé olvasva a zászló (nem balról jobbra, mert úgy az olasz zászlót
idézné). Síkszínek; 32 px-es körben is felismerhető. Mellette a felirat: **CS2 // HUN** (Saira Condensed Black, 12°-os
dőléssel, a két szó között trikolór hármas perjel, amely a betűknél meredekebb). A felirat a betűkészlet saját
körvonalaiból készül (`scripts/brand/glyphs.js`), így a PNG, a GIF és az SVG betűre pontosan egyforma, az SVG-hez
nem kell betűkészlet.

A rajza egy helyen van: `scripts/brand/crosshair.js`; a képek: `node scripts/render-crosshair.js`
(`assets/branding/celkereszt/`), a szerverprofil 3D-s bannere kivételével (lásd lentebb). Az ikon animációjában a hármas sorozatra a szárak szétnyílnak és a kereszt felrúg
(mint a játékban), a villanások bevilágítják a füstöt, utána fémes csillanás fut végig. A banneren a tulajdonos
kérésére nincs rajta a célkereszt (a Discord mindenhol mellé teszi az ikont), és 2026-12-21 óta a „CS2 // HUN” felirat
sem: csak a weboldal címe, CS2HUN.HU, a logó betűjével (Saira Condensed Black, dőlve), nagyban, a „.HU” pirossal. Így a
kis bannerképen is jól olvasható. A felirat a közép alatt van, mert a csatornalista tetején a Discord a szerver nevét a
banner felső részére írja. A háttér füst, bal felülről piros, jobb alulról zöld fénynyaláb, felszálló szikrák; a
sorozatra a felirat három része villan fel egymás után (CS2, HUN, .HU; mögöttük piros, fehér, zöld izzás), utána
csillanás. Minden lényeges a középső sávban van, mert
a Discord a felfedezés kártyáján a bal alsó sarkot az ikonnal, a jobb felsőt a nagyítás gombjával takarja, a
profil-előugró ablak pedig csak a középső sávot mutatja. A GIF-ek első kockája nyugodt (a listákban ez látszik). A füst csak minden ötödik kockán lép
(a banneren; az ikonon minden másodikon): a lassú, lágy füstön ez nem látszik, a banner GIF viszont így 5 MB alatt marad
(a Discord animált bannerre kb. 10 MB-ot enged).

A szerverprofil bannerére (ez látszik a felfedezésben, a szerverkártyán, a szerver profilkártyáján és a csevegésbe küldött
meghívó előnézetén) külön kép készült. A tulajdonos 2026-12-21-én azt kérte, hogy ezzel tűnjünk ki a többi szerver közül
(„még valamivel extrázd … vagy csinálj jobbat”), ezért ez a banner **valódi 3D-s jelenet**: sötét, nedves padlón áll a
CS2HUN.HU kiemelt, letört élű betűkkel, mögötte füstben piros, fehér és zöld reflektorok legyezője (balról jobbra a
zászló színei), körülötte kiömlött és röpülő 7,62-es hüvelyek és szikrák. Minden saját modell. A felfedezés kártyáin a
többi szerver képe jellemzően sötét vagy sík; itt a három telt színű fény, a nagy fehér felirat és az arany hüvelyek
kis méretben is elütnek tőlük.

A Discord ugyanezt a képet a felfedezés / keresés kártyáján és a szerverkártyán szinte egészben mutatja (16:9, 2:1), a
profilkártyán a középső 5:2-es sávját, a meghívó-előnézeten ennél is keskenyebb, kb. 4,2:1-es csíkot (a 960×540-es rácson
a tulajdonos képernyőképein a 188–419. és a 167–385. sor látszott), és mindegyiken az ikon a bal alsó részre lóg (a 309.
sortól, a szélesség ~28%-áig). Ezért csak a CS2HUN.HU van rajta, vízszintesen középen, 115 px magas betűkkel, a 193–307.
sorban: a kártyákon nagy és hangsúlyos, a meghívó-előnézet csíkjába is belefér, és az ikon fölött marad. A tulajdonos
kérésére állókép („nem kell animált legyen”), nagy felbontásban (2560×1440) és élesen.

Ezt a képet a Blender számolja (Cycles, a `bpy` Python-csomagból, külön Blender telepítése nélkül), nem a többi kép
Node-os rajzolója. A csomag nincs a repo függőségei között, csak a fejlesztői gépen kell; a telepítés és a gyors próba
(`--proba`) a `scripts/render-banner-3d.py` elején van leírva. A jelenet számai (betűméret, fények, hüvelyek helye)
ugyanott vannak; a közös rész (betűk, anyagok, fények, füst) a `scripts/brand/blender3d.py`. Módosítás után a négy fenti
vágást érdemes megnézni.

A meghívó hátterére (a böngészőben megnyitott meghívó, a megerősítő ablakok és a beléptetés mögött, egész oldalon,
középen a meghívókártyával) külön kép készült: felirat nélkül, mert a kártya kitakarná. Rajta a célkereszt nagyban,
szétnyílt állásban, úgy, hogy a kártya a középső résébe essen, és a négy szár keretezze; telefonon a piros és a zöld
szár marad a kártya fölött és alatt. Ez állókép, a meghívó háttere nem animálható.

2026-12-21 óta, a tulajdonos kérésére („frissítsd mindenhol a logónkat”), mindenhol a célkereszt van: a bot akkori profilképén
(piros alapon, a függőleges szárak sötéten, a vízszintesek és a pont fehéren, hogy a bot a szerver ikonjától
megkülönböztethető legyen), a weboldal ikonjain (favicon,
fejléc-logó, Apple-ikon) és a weboldal megosztási képein (a márkasorban és a Rólunk képén; a főoldal képén nincs logó,
az maradt). A megosztási képek ezért új fájlnevet kaptak, mert a Discord a régi címhez a régi előnézetet tárolja.
A ticket-, a rangválasztó- és a szabályzatpanel fejlécén a tulajdonos kérésére nem a logó, hanem a panel témájának ikonja
áll, a logó stílusában (tömör formák a zászló színeiben, vékony fekete körvonallal): belépőjegy piros letéphető véggel,
három csúcsos rangsáv (piros, fehér, zöld), nyitott könyv piros–zöld borítóval.

## A korábbi logó: térdelő lövész (2026-12-21)

A tulajdonos 2026-12-21-én új logót kért („ha ránéz az ember, tudja, hogy ez egy Counter-Strike magyar Discord-szerver”,
legyen „prémiumabb hatású”). Több kör után ezt választotta: **térdelő lövész AK-val, piros–fehér–zöld kitöltéssel**, a
sávok az arculat 12°-os dőlésével. Saját rajz: a hivatalos CS-logó katonáját (a Valve védjegye) szándékosan nem vettük át,
és nem is rajzoltuk körbe; ez a figura más pózban (térdelő céllövő-tartás, az első könyök a térden) és más fegyverrel
(AK) van. Síkszínek, árnyék és ragyogás nélkül, egy színben is működik (fekete világos alapon, fehér piros alapon).

A rajza egy helyen van: `scripts/brand/soldier.js` (csontvázból felépítve: az ízületek közti végtagok elvékonyodó
formák, az első láb és az első kar körül vékony rés). Az animált ikonok közös része (háttér, hármas sorozat
torkolattűzzel és hüvelyekkel, fénycsík, GIF-készítés): `scripts/brand/icon-fx.js`.

A logó van a szerverikonon (és a karácsonyi ikonokon), és a tulajdonos kérésére 2026-12-21 óta mindenhol, ahol
korábban a H volt: a bot profilképén (piros alapon sötéten, a középső sáv fehér, hogy a szerver ikonjától
megkülönböztethető legyen), a ticket-, rangválasztó- és szabályzatpanel fejlécén, a weboldal ikonjain (favicon,
fejléc-logó, Apple-ikon) és a weboldal megosztási képein (a márkasorban, a Rólunk képén nagyban). A korábbi H rajza
(`brand.js`: `drawMark`) megmaradt, de egyik kép sem használja.

## A korábbi jel: trikolór H (2026-12-18)

Két ferde szár (bal piros, jobb zöld) és köztük a fehér keresztléc: egyszerre a zászló és a „HUN”. A dőlése −12°, ugyanaz,
mint a weboldal „pengéjéé” (`website/public/styles.css`: `--blade`), így a H és a penge egy rendszer. Szöveg nélkül is
működik, 16–24 px-en is felismerhető (favicon, emoji, profilkép). A rajza egy helyen van: `scripts/brand/brand.js`.

## A régi, zászlós ikon animálva (2026-12-21)

A tulajdonos kérésére („ezt csináld meg animálva, és úgy, hogy passzoljon a mostani bannerhez is”) a 2026. december
előtti szerverikon is elkészült animálva, két változatban (lásd a táblázatot). Ez a régi ikon feliratát (a hivatalos
Counter-Strike-logó C✕S jelét a katonával, a Valve védjegye) használja: a felirat a régi ikon képéből jön, nem
újrarajzolva. A katona külön réteg, lövéskor csak ő rúg hátra. A szerverikonnak a tulajdonos választja ki, melyiket teszi
fel (a lövészes, a karácsonyi vagy a zászlós).

## Színek

| Név | Érték | Mire |
| --- | --- | --- |
| Alap | `#08080a` | háttér (a weboldal `--bg`-je) |
| Panel | `#111114` | kártyák, ikonok alapja (a weboldal `--panel`-je) |
| Szöveg | `#eef2f7` | címek, a logó középső sávja |
| Halvány | `#9a9aa3` | másodlagos szöveg |
| Piros | `#e5394a` | a logó felső sávja, kiemelés, fő akció |
| Zöld | `#2db56e` | a logó alsó sávja, siker |
| Arany | `#f2b84b` | kredit, jutalom |
| Kék | `#5b8cff` | információ |

Betűk: **Saira Condensed Black** a címekhez (csupa nagybetű), **Inter** a szöveghez – ugyanaz, mint eddig.

## A képek és előállításuk

Minden kép a fejlesztői gépen (vagy itt, a felhőben) készül, nem a szerveren. A kimenet determinisztikus.

| Kép | Hol | Parancs |
| --- | --- | --- |
| **Tulipánkés:** a szerverikon állóképe (1024×1024) | `assets/branding/tulipan/discord/szerver-ikon.png` | `python scripts/render-tulipan.py ikon` (Blender: lásd a fájl elején) |
| **Tulipánkés:** az animált szerverikon (512×512, 5,5 mp) | `assets/branding/tulipan/discord/szerver-ikon-animalt.gif` | `python scripts/render-tulipan.py animacio` |
| **Tulipánkés:** a szerverbanner és a szerverprofil bannere (állókép, 2560×1440) | `assets/branding/tulipan/discord/szerver-banner.png` | `python scripts/render-tulipan.py banner` |
| **Tulipánkés:** a síkbeli jel és felirat: színes sötét háttérre, `-vilagos-hatterre`, és egyszínű `-feher`, `-fekete` (SVG és átlátszó PNG) | `assets/branding/tulipan/logo/jel*`, `felirat*` | `python scripts/render-tulipan.py logo` |
| **A végleges, zászlós szerverikon:** animálva (512×512, 4,2 mp: lobogó selyem, egy lövés, a hullámától felizzó tulipánok) és állóképként (1024×1024) | `assets/branding/zaszlos/szerverikon.gif`, `szerverikon.png` | `python scripts/render-zaszlos-ikon.py animacio`, illetve `ikon` (Blender) |
| **A bot profilképe:** robotfej célkereszt szemekkel, átlátszó háttérrel, animálva (512×512, 4 mp) és állóképként (1024×1024) | `assets/branding/bot/bot-ikon.gif`, `bot-ikon.png` | `python scripts/render-bot-robot.py animacio`, illetve `ikon` (Blender) |
| **A bot profilkártyájának bannere:** trikolór csövek és a CS2HUN.HU felirat (2040×720) | `assets/branding/bot/bot-banner.png` | `python scripts/render-bot-robot.py banner` (Blender) |
| **Az 1v1 Aréna logója:** 3D-s 1V1 felirat átlátszó háttérrel: négyzetes és szélesre vágott állókép, és animálva (512×512, 5,6 mp; a `-sotet` a Discord sötét színével) | `assets/branding/1v1/1v1-logo.png`, `1v1-logo-szeles.png`, `1v1-logo.webp`, `1v1-logo.gif`, `1v1-logo-sotet.gif` | `python scripts/render-1v1-logo.py logo`, `animacio`; a weboldal másolatai: `web` (Blender) |
| **Célkereszt:** a logó (jel magában; vízszintesen felirattal sötét és világos alapra; állva; egyszínű), SVG és PNG | `assets/branding/celkereszt/logo-jel`, `logo-vizszintes`, `logo-vizszintes-vilagos`, `logo-allo`, `logo-egyszinu` (`.svg`, `.png`) | `node scripts/render-crosshair.js` |
| **Célkereszt:** animált szerverikon (512×512, 3 mp: hármas sorozat, villanás, csillanás) és állókép (1024) | `assets/branding/celkereszt/ikon.gif`, `ikon.png` | `node scripts/render-crosshair.js` |
| **Célkereszt:** animált szerverbanner a csatornalista tetejére (960×540, 4 mp, csak a CS2HUN.HU felirat: füst, fénynyalábok, szikrák, a felirat részeinek villanása, csillanás) és állókép (960×540 és 1920×1080) | `assets/branding/celkereszt/banner.gif`, `banner.png`, `banner-nagy.png` | `node scripts/render-crosshair.js` |
| A szerverprofil korábbi bannere (állókép, 2560×1440, 3D-s jelenet: CS2HUN.HU felirat nedves padlón, piros–fehér–zöld reflektorok, hüvelyek, szikrák) | `assets/branding/celkereszt/profil-banner.png` | `python scripts/render-banner-3d.py` (Blender: `pip install bpy numpy pillow`) |
| **Célkereszt:** a szerverútmutató bannere (állókép, 1920×480, 4:1; csak a CS2HUN.HU felirat, középen, a beállítások 2:1-es előnézetébe is belefér) | `assets/branding/celkereszt/utmutato-banner.png` | `node scripts/render-crosshair.js` |
| **Célkereszt:** a meghívó háttere (1920×1080, felirat nélkül, a szétnyílt célkereszt keretezi a meghívókártyát) | `assets/branding/celkereszt/meghivo-hatter.png` | `node scripts/render-crosshair.js` |
| Szerverikon: a térdelő lövész (animált, 512×512: hármas sorozat, fénycsík) és állókép (1024) | `assets/branding/cs2hun-logo.gif`, `cs2hun-logo.png`, `cs2hun-icon-512.png` | `node scripts/render-logo.js` |
| Karácsonyi szerverikonok (Mikulás-sapka, hóesés): hóesés, csillagszóró, sorozat | `assets/branding/winter/ikon-hoeses.gif`, `ikon-csillagszoro.gif`, `ikon-sorozat.gif` | `node scripts/render-winter.js` |
| Téli szerverbanner (hóesés, hósapkás CS2HUN.HU felirat; 2026-12-21 óta a „Boldog karácsonyt” és a „Magyarország CS2-közössége” sor nélkül, mert a Discordban úgysem látszott): álló és animált | `assets/branding/winter/banner-tel.png`, `banner-tel.gif` | `node scripts/render-winter.js` |
| A régi, zászlós szerverikon animálva (a fekete C✕S felirat a katonával; hóesés, hármas sorozat): lobogó zászlón, illetve sötét alapon a téli banner ferde, izzó sávjai előtt | `assets/branding/zaszlos/ikon-lobogo.gif`, `ikon-sotet.gif` (+ az első kocka PNG-ben; a forrás a régi ikon: `regi-ikon-512.png`) | `node scripts/render-flag-icon.js` |
| Discord-szerverbanner (1920×1080; „Penge” CS2HUN.HU felirattal, 2026-12-21) | `assets/branding/server-banner.png` | `node scripts/render-brand.js server-banner` |
| Ticket-, rangválasztó- és szabályzatpanel fejléce (1920×425, alacsony csík; balra a cím, jobbra a panel ikonja a zászló színeiben: jegy, rangjelzés, nyitott könyv) | `src/assets/panels/*.png` | `node scripts/render-brand.js panels` |
| **A logó** a weboldalon: fejléc, favicon, Apple-ikon | `website/public/img/logo.webp`, `apple-touch-icon.png`, `website/public/favicon.png` | `node scripts/render-brand.js web` |
| **A logó** letölthető fájlokban: 1024×1024 (szerverikonnak is) és 2048×2048 | `assets/branding/logo/logo.png`, `logo-nagy.jpg` | kész rajz, nem készül szkriptből (lásd fent) |
| **A logó mozgó változata** a Discord-szerverikonnak (512×512, 4 mp) | `assets/branding/logo/logo-mozgo.gif` | `python scripts/render-logo-mozgo.py` |
| **Animált szerverbanner** a mozgó logóhoz (960×540, 4 mp) | `assets/branding/logo/banner-mozgo.gif` | `python scripts/render-banner-mozgo.py` (Blender: `pip install bpy`, és `gifsicle`) |
| **A meghívó háttere** (1920×1080): sima selyemzászló, felirat nélkül | `assets/branding/logo/meghivo-hatter.png` | `python scripts/render-meghivo-hatter.py` |
| A meghívó korábbi háttere (3840×2160): a weboldal pontokból álló Magyarország-térképe, felirat nélkül | `assets/branding/logo/meghivo-hatter.jpg` | `node website/scripts/render-og.mjs meghivo` |
| A weboldal megosztási képei (a márkasorban a logó) | `website/public/img/og-*.jpg` | `node website/scripts/render-og.mjs` (lásd `website/README.md`) |

A panelfejlécek a `src/` alatt vannak, mert a telepítés csak a `src/` mappát viszi fel a szerverre. A bot a kép
ujjlenyomatát a panel tartalmához számolja, így új kép után a következő induláskor a panel magától újra kimegy.

## Amit kézzel kell beállítani a Discordban

Ezeket a bot nem tudja (vagy nem szabad neki) beállítani, a tulajdonos teszi fel:

1. **Szerverikon:** Szerverbeállítások → Szerverprofil → Ikon: `assets/branding/logo/logo-mozgo.gif` (boost nélkül a `logo.png`).
   A korábbi zászlós ikon: `assets/branding/zaszlos/szerverikon.gif` (`szerverikon.png`). Karácsonykor a `assets/branding/winter/` egyik `ikon-*.gif`-je is feltehető. A korábbiak: tulipánkés
   (`tulipan/discord/szerver-ikon-animalt.gif`), célkereszt (`celkereszt/ikon.gif`), lövész (`cs2hun-logo.gif`), a régi
   zászlós (`zaszlos/ikon-lobogo.gif`, `ikon-sotet.gif`).
2. **Szerverprofil bannere:** Szerverbeállítások → Szerverprofil → Banner: `assets/branding/tulipan/discord/szerver-banner.png`
   (állókép, a tulajdonos kérésére nem animált). Ez látszik a felfedezésben, a szerverkártyán, a profilkártyán és a
   csevegésbe küldött meghívón.
3. **Szerverbanner a csatornalista tetején** (animálva 3. szintű boost kell hozzá): `assets/branding/logo/banner-mozgo.gif`, a mozgó
   logó párja. A korábbi állókép (2. szintű boost) ugyanaz, mint a szerverprofilé. Karácsonykor
   `assets/branding/winter/banner-tel.png`, animálva a `banner-tel.gif` (3. szintű boost kell hozzá).
4. **Szerver meghívó háttér:** Szerverbeállítások → Áttekintés → meghívó háttér: `assets/branding/logo/meghivo-hatter.png`
   (ide ne a bannert tegyük: a felirata a meghívókártya mögé esne).
5. **Szerverútmutató bannere:** Szerverbeállítások → Bemutatkozás (Szerverútmutató) → Szerverútmutató bannere:
   `assets/branding/celkereszt/utmutato-banner.png`.
6. **A bot profilképe:** Discord Developer Portal → az alkalmazás → Bot → ikon: `assets/branding/bot/bot-ikon-sotet.gif`
   (a Discord az átlátszó GIF hátterét feketével tölti ki, ezért ennek a háttere a felület sötét színe; átlátszó: `bot-ikon.webp`, `.gif`)
   vagy a feliratos változat: `bot-ikon-cs2hun-sotet.gif` (átlátszó: `bot-ikon-cs2hun.webp`), 5 mp, a kijelzőn feltárul a CS2HUN
   (állóképként a `bot-ikon.png`).
   Ugyanott a Banner: `assets/branding/bot/bot-banner.png`.

## Játékon belüli felületek

A játékban látszó panelek (párbaj, eredmény, menü, TAB, pályaszavazás) közös designja, színei és rajzai:
`docs/kozepso-panelek.md`, „A kinézet”. A rajzok kóddal készülnek: `node scripts/hud/build-images.js`.

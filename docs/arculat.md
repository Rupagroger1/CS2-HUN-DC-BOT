# Arculat (2026. december)

2026-12-18-án a tulajdonos új, egységes arculatot kért („új logó, bannerek, összhangba kéne hozni a dolgokat”), és a
három javasolt logóirány közül a **trikolór H**-t választotta. Korábban legalább öt külön stílus élt egymás mellett
(kerek célkereszt-logó, zászlós ikon a hivatalos CS-figurával, lángos Discord-banner, narancs ügynökös panelbannerek,
trikolór „Counter Strike 2” felirat). Az új képeken nincs hivatalos CS2-grafika (ügynök, logó): minden saját rajz.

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
kapcsolóval pár másodperces próbakép készül). Ez egyelőre a Discord-szerver ikonja és bannere; a weboldalon, a bot
profilképén, a paneleken, a meghívó hátterén és a szerverútmutatón még a lentebb leírt célkereszt van.

## A zászlós CS-ikon új változata (2026-12-21, éjjel)

A tulajdonos a tulipánkés után elküldte a legrégebbi, animált szerverikont, és ahhoz hasonlót, de sokkal jobbat kért. A régi
kép: magyar zászló, rajta feketén a hivatalos CS-logó; berepül egy villanógránát, a kép fehérre vakul, aztán a zászló, a
katona és a betűk újra összeállnak. Ez a történet maradt, minden más új, és a banner világából való:

- **A zászló** három fémlap, köztük a felirat betűiből ismert keskeny csatorna; a piroson és a zöldön a banner
  dombornyomott mintája, alig láthatóan.
- **A C és az S** a CS2 HUN felirat betűi, 14 fokkal megdöntve, teljes formájukban. Az első változatban a katona
  körvonala vágta ki a C-t, és a tulajdonos szerint túl közel volt hozzá; azóta a két betű pontosan mért távolságra áll
  (`katona.py`: `GAP_C`, `GAP_S`), és a fehér sáv közepén ül.
- **A katona** saját rajz (`scripts/brand/katona.py`). A hivatalos logó katonáját (a Valve védjegye) nem vettük át és nem
  rajzoltuk körbe: ennek AK van a kezében, magasan vágott sisakja és fülhallgatója van, és előredőlve lép. Tizennyolc
  rétegből áll, mindegyik a maga magasságában, így a fekete sziluetten belül is látszik a formája. Nagyobb, mint a régi: a
  sisakja és a bakancsa átlóg a színes sávokra, ettől kis méretben is felismerhető.
- **Az animáció** 5,6 mp. A gránát (`scripts/brand/villanogranat.py`) valódi 3D-s test, árnyékot vet. A villanás körönként
  egyetlen egy, és a fehér lassan tisztul, mint a játékban. A végén egy csillanás fut át. Az első kocka a nyugalmi kép.

A jelenet és az időzítés: `scripts/render-zaszlos-ikon.py`. A tulajdonos választja ki, hogy ez vagy a tulipánkés legyen
fent; a banner mindkettőhöz ugyanaz.

## A korábbi jel: trikolór célkereszt (2026-12-21)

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

2026-12-21 óta, a tulajdonos kérésére („frissítsd mindenhol a logónkat”), mindenhol a célkereszt van: a bot profilképén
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
| **Zászlós CS-ikon:** animált szerverikon (512×512, 5,6 mp: villanógránát, a zászló újra összeáll) és állókép (1024×1024) | `assets/branding/zaszlos/ikon-cs.gif`, `ikon-cs.png` | `python scripts/render-zaszlos-ikon.py animacio`, illetve `ikon` (Blender) |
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
| A bot profilképe (piros alapon a célkereszt: a függőleges szárak sötéten, a vízszintesek és a pont fehéren) | `assets/branding/bot-avatar.png` | `node scripts/render-brand.js avatar` |
| Ticket-, rangválasztó- és szabályzatpanel fejléce (1920×425, alacsony csík; balra a cím, jobbra a panel ikonja a zászló színeiben: jegy, rangjelzés, nyitott könyv) | `src/assets/panels/*.png` | `node scripts/render-brand.js panels` |
| A weboldal ikonjai (favicon, fejléc-logó, Apple-ikon; a célkereszt sötét alapon) | `website/public/img/favicon-64.png`, `logo-96.png`, `apple-touch-icon.png` | `node scripts/render-brand.js web` |
| A weboldal megosztási képei (a márkasorban a weboldal Apple-ikonja, azaz a célkereszt) | `website/public/img/og-*.jpg` | `node website/scripts/render-og.mjs` (lásd `website/README.md`) |

A panelfejlécek a `src/` alatt vannak, mert a telepítés csak a `src/` mappát viszi fel a szerverre. A bot a kép
ujjlenyomatát a panel tartalmához számolja, így új kép után a következő induláskor a panel magától újra kimegy.

## Amit kézzel kell beállítani a Discordban

Ezeket a bot nem tudja (vagy nem szabad neki) beállítani, a tulajdonos teszi fel:

1. **Szerverikon:** Szerverbeállítások → Szerverprofil → Ikon: `assets/branding/zaszlos/ikon-cs.gif` (boost nélkül az
   `ikon-cs.png`) vagy `assets/branding/tulipan/discord/szerver-ikon-animalt.gif` (boost nélkül a `szerver-ikon.png`). Karácsonykor a `assets/branding/winter/` egyik `ikon-*.gif`-je is feltehető. A korábbiak:
   célkereszt (`celkereszt/ikon.gif`), lövész (`cs2hun-logo.gif`), zászlós (`zaszlos/ikon-*.gif`).
2. **Szerverprofil bannere:** Szerverbeállítások → Szerverprofil → Banner: `assets/branding/tulipan/discord/szerver-banner.png`
   (állókép, a tulajdonos kérésére nem animált). Ez látszik a felfedezésben, a szerverkártyán, a profilkártyán és a
   csevegésbe küldött meghívón.
3. **Szerverbanner a csatornalista tetején** (2. szintű boost kell hozzá): ugyanez a kép. Karácsonykor
   `assets/branding/winter/banner-tel.png`, animálva a `banner-tel.gif` (3. szintű boost kell hozzá).
4. **Szerver meghívó háttér:** Szerverbeállítások → Áttekintés → meghívó háttér: `assets/branding/celkereszt/meghivo-hatter.png`
   (ide ne a bannert tegyük: a felirata a meghívókártya mögé esne).
5. **Szerverútmutató bannere:** Szerverbeállítások → Bemutatkozás (Szerverútmutató) → Szerverútmutató bannere:
   `assets/branding/celkereszt/utmutato-banner.png`.
6. **A bot profilképe:** Discord Developer Portal → az alkalmazás → Bot → ikon: `assets/branding/bot-avatar.png`.

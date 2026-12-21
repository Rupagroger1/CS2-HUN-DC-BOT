# Arculat (2026. december)

2026-12-18-án a tulajdonos új, egységes arculatot kért („új logó, bannerek, összhangba kéne hozni a dolgokat”), és a
három javasolt logóirány közül a **trikolór H**-t választotta. Korábban legalább öt külön stílus élt egymás mellett
(kerek célkereszt-logó, zászlós ikon a hivatalos CS-figurával, lángos Discord-banner, narancs ügynökös panelbannerek,
trikolór „Counter Strike 2” felirat). Az új képeken nincs hivatalos CS2-grafika (ügynök, logó): minden saját rajz.

## Az új jel: trikolór célkereszt (2026-12-21)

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
| **Célkereszt:** a logó (jel magában; vízszintesen felirattal sötét és világos alapra; állva; egyszínű), SVG és PNG | `assets/branding/celkereszt/logo-jel`, `logo-vizszintes`, `logo-vizszintes-vilagos`, `logo-allo`, `logo-egyszinu` (`.svg`, `.png`) | `node scripts/render-crosshair.js` |
| **Célkereszt:** animált szerverikon (512×512, 3 mp: hármas sorozat, villanás, csillanás) és állókép (1024) | `assets/branding/celkereszt/ikon.gif`, `ikon.png` | `node scripts/render-crosshair.js` |
| **Célkereszt:** animált szerverbanner a csatornalista tetejére (960×540, 4 mp, csak a CS2HUN.HU felirat: füst, fénynyalábok, szikrák, a felirat részeinek villanása, csillanás) és állókép (960×540 és 1920×1080) | `assets/branding/celkereszt/banner.gif`, `banner.png`, `banner-nagy.png` | `node scripts/render-crosshair.js` |
| A szerverprofil bannere (állókép, 2560×1440, 3D-s jelenet: CS2HUN.HU felirat nedves padlón, piros–fehér–zöld reflektorok, hüvelyek, szikrák) | `assets/branding/celkereszt/profil-banner.png` | `python scripts/render-banner-3d.py` (Blender: `pip install bpy numpy pillow`) |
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

1. **Szerverikon:** Szerverbeállítások → Áttekintés → ikon: a célkereszt, `assets/branding/celkereszt/ikon.gif`
   (boost nélkül az `ikon.png`); a korábbi, lövészes: `assets/branding/cs2hun-logo.gif`. Karácsonykor a `assets/branding/winter/` egyik `ikon-*.gif`-je; ünnepek után vissza az alapra.
   A régi, zászlós ikon animálva: `assets/branding/zaszlos/ikon-lobogo.gif` vagy `ikon-sotet.gif`.
2. **Szerverbanner:** Szerverbeállítások → Áttekintés → szerverbanner: a célkereszt, animálva
   `assets/branding/celkereszt/banner.gif` (3. szintű boost kell hozzá), állóképként `banner.png`; a korábbi:
   `assets/branding/server-banner.png` (2. szintű boost kell hozzá). Karácsonykor `assets/branding/winter/banner-tel.png`, vagy animálva a `banner-tel.gif`
   (3. szintű boost kell hozzá).
3. **Szerverprofil bannere:** Szerverbeállítások → Szerverprofil → Banner: `assets/branding/celkereszt/profil-banner.png`
   (állókép, a tulajdonos kérésére nem animált). Ez látszik a felfedezésben, a szerverkártyán, a profilkártyán és a
   csevegésbe küldött meghívón. Ide ne a csatornalista bannerét tegyük: annak a feliratát az ikon takarja, és a
   meghívó-előnézet levágja.
4. **Szerver meghívó háttér:** Szerverbeállítások → Áttekintés → meghívó háttér: `assets/branding/celkereszt/meghivo-hatter.png`
   (ide ne a bannert tegyük: a felirata a meghívókártya mögé esne).
5. **Szerverútmutató bannere:** Szerverbeállítások → Bemutatkozás (Szerverútmutató) → Szerverútmutató bannere:
   `assets/branding/celkereszt/utmutato-banner.png`.
6. **A bot profilképe:** Discord Developer Portal → az alkalmazás → Bot → ikon: `assets/branding/bot-avatar.png`.

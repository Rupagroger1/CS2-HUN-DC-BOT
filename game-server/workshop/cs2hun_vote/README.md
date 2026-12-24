# CS2 HUN – középső panelek, játékoslista (TAB), kattintható pályaszavazó menü, csapatlogó és neon tábla (Workshop-csomag)

A 1v1 szerver pálya végi és `!rtv`-szavazása ezzel a csomaggal egy egérrel kattintható panel lesz (a WASD-menü
helyett). A panel kinézete ez a csomag: a játékosok gépére a szerver tölti le (MultiAddonManager), nekik semmit nem
kell tenniük, és feliratkozniuk sem kell.

Ugyanebben a csomagban van a szerver logója is (a hatszög-jelvény), a T és a CT csapatlogójaként (lent:
„Csapatlogó”), és a pályák falán világító neon CS2HUN.HU tábla (lent: „Neon tábla”).

2026-12-23 óta a játék középső paneljei is ebben vannak (párbaj, eredmény, ranglépés, belépési választó, kattintható menü;
`cs2hun_hud`): a
tartalmukat a saját plugin küldi, leírás: `docs/kozepso-panelek.md`. Az elrendezésük készített fájl
(`node scripts/hud/build-layout.js`), kézzel nem írjuk. Amíg a feltöltött csomagban nincsenek benne, a szerveren a régi középső
doboz megy.

A saját játékoslista (TAB; `cs2hun_tab`) is itt van, a saját rangjelvényekkel (`panorama/images/custom_game/cs2hun`): leírás:
`docs/tab-jatekoslista.md`. Az elrendezése és a rajzai is készített fájlok (`node scripts/hud/build-tab.js`,
`node scripts/hud/build-images.js`). Amíg a feltöltött csomagban nincsenek benne, a gyári TAB látszik.

A pályaszavazó fájljai a RockTheVote (M-archand/RockTheVote-CSS, 2.4.0) panorámás menüjén alapulnak, mert a szerver ugyanazt a
RockTheVote-ot használja, és a panel elemeinek nevét ő adja. A 3. változattól (2026-12-23) csak a nevek az övéi: a felépítés
(`node scripts/hud/build-vote.js`) és a kinézet a CS2 HUN saját designja (`docs/kozepso-panelek.md`, „A kinézet”).

```
cs2hun_vote/
  panorama/layout/custom_game/cs2hun_vote.xml   a panel felépítése
  panorama/styles/custom_game/cs2hun_vote.css   a kinézete
  panorama/layout/custom_game/cs2hun_hud.xml    a középső panelek és a menü felépítése
  panorama/styles/custom_game/cs2hun_hud.css    a kinézetük
  panorama/layout/custom_game/cs2hun_tab.xml    a játékoslista (TAB) felépítése
  panorama/styles/custom_game/cs2hun_tab.css    a kinézete
  panorama/images/custom_game/cs2hun/*.svg      a 18 rang jelvénye, a lapok, jelek és ikonok (109 rajz)
  panorama/images/tournaments/teams/cs2hun.svg  a csapatlogó (a hatszög-jelvény)
  materials/cs2hun/neon_sign.vmat               a neon tábla anyaga (saját fényű, nem átlátszó)
  materials/cs2hun/neon_sign.png                a neon tábla képe (scripts/render-neon-sign.js rajzolja)
  models/cs2hun/neon_sign.vmdl                  a neon tábla modellje (ModelDoc)
  models/cs2hun/neon_sign.smd                   a modell lapja (egy téglalap, 160 × 40 egység)
  build.bat, build.ps1                          fordítás (Windows)
  preview.png                                   előnézeti kép a Workshopra (1024×1024, scripts/render-vote-preview.js)
```

## 1. Előkészület (egyszer)

1. Steam → Könyvtár → jobb klikk a **Counter-Strike 2**-n → **Tulajdonságok** → **DLC** (letölthető tartalom) →
   pipáld be a **Counter-Strike 2 Workshop Tools**-t, és várd meg, amíg letölti (több GB).
2. Másold a `cs2hun_vote` mappát a gépedre (pl. az Asztalra). Mindegy, hova, csak egyben legyen.
3. A csapatlogó miatt: a CS2 mappájában a `game\csgo\gameinfo.gi` → `AddonConfig` → `"VpkDirectories"` listájába egy
   új sor: `"include" "panorama/images/tournaments/teams"`. A Workshop Manager csak az itt felsorolt mappákat teszi a
   feltöltött csomagba, és ez alapból nincs benne (a logó nélküle kimarad). Jegyzettömbbel, mentésnél „Fájl típusa:
   Minden fájl”, különben `gameinfo.gi.txt` lesz belőle. A módosított fájl neve a feltöltések között
   `gameinfo.gi.logo`, az eredeti marad `gameinfo.gi`.
   - **Csak a feltöltés idejére** kerül a helyére (az eredeti → `gameinfo.gi.eredeti`, a `gameinfo.gi.logo` →
     `gameinfo.gi`), utána vissza. A módosított `gameinfo.gi`-vel a CS2 védetlen módban indul, akkor is, ha a Steamből
     indítod, és egyik VAC-védett szerverre sem enged fel („Lekapcsolódva … Védetlen módban indítottad a játékot”;
     2026-12-10).
   - A Workshop Tools csak induláskor olvassa be. Ha a „Contents” listában (lent) nincs `vsvg_c`, a módosított fájl nincs
     a helyén.

## 2. Fordítás

1. Dupla kattintás a **`build.bat`**-ra.
   - Ha a Windows rákérdez („A Windows megvédte a számítógépét”), **További információ** → **Futtatás mindenképp**.
2. Megkeresi a CS2-t, bemásolja a forrást a CS2 mappájába (`content\csgo_addons\cs2hun_vote`), és a Valve saját
   fordítójával lefordítja (`game\csgo_addons\cs2hun_vote\...vxml_c`, `...vcss_c`, a logó: `...cs2hun.vsvg_c`, és a
   neon tábla: `...neon_sign.vmat_c`, `...neon_sign.vmdl_c` és a képe, `...neon_sign_png_….vtex_c`).
3. A végén zölddel: **„Minden kész.”** Ha pirossal hibát ír, küldd el a teljes ablak szövegét (képernyőkép is jó).
   - Ha nem találja a CS2-t (másik meghajtón van):
     `powershell -ExecutionPolicy Bypass -File build.ps1 -Cs2Path "D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive"`

## 3. Feltöltés a Workshopra

1. Steam → **Counter-Strike 2** → **Indítás** → a felugró ablakban **Launch Counter-Strike 2 Workshop Tools** (nem az
   Item Editor, az a skinkészítő).
2. A kiegészítők listájában jelöld ki a **cs2hun_vote**-ot → **Launch Tools** (nem a *Launch Workshop Item Tools*). Enélkül a
   Workshop Manager üres, és a **New** gomb sincs ott.
3. Az **Asset Browser** ablakban: felül **Tools** menü → **Workshop Manager** (vagy a felső eszköztár Workshop Manager
   gombja).
4. **New** (új tétel), és töltsd ki:
   - **Title:** `CS2 HUN 1v1 Aréna – játékfelület` (2026-12-23-ig „CS2 HUN – pályaszavazó menü”; a csomag mappájának és
     belső nevének, a `cs2hun_vote`-nak nem kell változnia)
   - **Description:**

     ```
     A CS2 HUN 1v1 Aréna szerver saját játékfelülete. Feliratkozni nem kell: amikor felcsatlakozol, magától letöltődik.

     Mi van benne?
     • Párbaj közben: ki az ellenfeled, az eredmény, az ELO-változás és a ranglépés
     • Kattintható menü (!menu): fegyverek, skinek, párbajkihívás, statisztika, segítség
     • Saját játékoslista (TAB), 18 egyedi rangjelvénnyel
     • Pályaszavazás egy kattintással
     • A CS2 HUN csapatlogója és neon táblája a pályákon

     Élő állapot, toplista és játékosprofilok: cs2hun.hu/1v1
     Discord: discord.gg/cs2hun

     English: This is the custom in-game interface of the Hungarian CS2 HUN 1v1 Arena server. It downloads automatically when you join, no subscription needed.

     A pályaszavazás a RockTheVote (M-archand) menüjén alapul.
     ```
   - **Preview image:** a mappában lévő `preview.png`
   - **Visibility:** **Public** (nyilvános). *Private* vagy *Friends only* esetén a szerver nem tudja letölteni.
5. **Publish / Submit**. Ha a Steam a Workshop-feltételek elfogadását kéri, fogadd el (a böngészőben megnyíló oldalon),
   különben a tétel rejtett marad.
6. A feltöltés után a Steam megnyitja a tétel oldalát. A címben ott a szám: `...filedetails/?id=`**`3851234567`**.
   **Ezt a számot küldd el** (nem titok). Ezzel kapcsolom be a szerveren.

Új Workshop-tételnél a Steam néha órákig is dolgozik, mire a szerverek le tudják tölteni. Ha az első próba ezért
nem sikerül, később újra megpróbálom.

## 4. Bekapcsolás és próba (ezt én csinálom)

1. A számot beírom a `game-server/configs/vote_panorama.json` `WorkshopId` mezőjébe (PR, `audit`).
2. Üres szerveren lefuttatom a **Game server (Cybrancee)** munkafolyamat `install-addons` lépését: felkerül a
   MultiAddonManager, és a RockTheVote a kattintható menüt használja. A futás kiírja, hogy a szerver letöltötte-e a
   csomagot; ha nem, piros.
3. Te felcsatlakozol (egyszer gyorsan újracsatlakoztat, ez a letöltés), beírod: `!rtv` → megjelenik a panel →
   kattintasz egy pályára.

## Visszaállítás

Ha bármi gond van: a `WorkshopId` újra üres (`""`), és `install-addons`. A MultiAddonManager lekerül, a szavazás
ugyanaz a számozott WASD-menü, mint előtte (`!3`, `3`, `css_3` is megy).

## Frissítés (ha a kinézet változik)

**Mindig új tételként (New), nem a meglévő felülírásával (Re-Upload).** Akinek a gépén már ott van a csomag, annál a CS2 azt
használja tovább: a belépéskor csak azt nézi, hogy a tétel megvan-e, és újat csak akkor tölt, ha a Steam jelzi, hogy elavult. Aki
nem iratkozott fel a tételre, annál ez a jelzés nem jön meg megbízhatóan (a kliens kódjából, 2026-12-24). Az ilyen játékos az új
panelekből semmit nem lát, a régit pedig nem kapja meg. A szerverről ezt sem frissíteni, sem észrevenni nem lehet. Új azonosítónál
viszont mindenkinek le kell töltenie, belépéskor, magától.

- 2026-12-23: a csomag Re-Uploaddal frissült (19:54 UTC). Az előző változatban csak a pályaszavazás volt, ezért a visszatérő
  játékosok csak az új pályaválasztót látták; aki feliratkozott a tételre, annál megjelent minden.

1. A módosított fájlok a repóba kerülnek (PR).
2. Újra `build.bat`, és a `gameinfo.gi` cseréje (Előkészület 3.).
3. Workshop Tools → cs2hun_vote → Asset Browser → Tools → Workshop Manager → **New**: név, a teljes leírás (a 3. rész szövege), kép
   (`preview.png`), láthatóság **Nyilvános**. Küldés előtt a **Contents** gomb: 111 fájl kell (3 vxml_c, 3 vcss_c, 102 vsvg_c,
   vmat_c, vmdl_c, vtex_c). Ha csak a `tournaments/teams/cs2hun.vsvg_c` hiányzik, lásd az Előkészület 3. pontját; a jelvények
   (`custom_game/cs2hun`) maguktól is bekerülnek, ahhoz a `gameinfo.gi`-t nem kell átírni. A feltöltés után a Workshop Tools
   bezárása, és az eredeti `gameinfo.gi` vissza a helyére, különben a játék nem enged fel a szerverre.
4. Az új azonosító a `game-server/configs/vote_panorama.json` `WorkshopId` mezőjébe (PR), és `install-addons`. A régi tétel addig
   maradjon fent. A szerveren a régi csomag fájljai is ott maradnak; a plugin csak a bekapcsoltat nézi (`mm_extra_addons`).

- 2026-12-24: `3862295620`, ugyanazzal a 111 fájllal, mint az addigi `3853404089` (bájtra összevetve).

A meglévő tétel gombjai a Workshop Managerben (kijelölés után): az **Edit** csak a nevet, a leírást és a képet módosítja, a
**Re-Upload** a fájlokat cseréli (ott van a **Contents** is). Mindkét ablak a leírásnak csak az elejét tölti vissza, és a
**Küldés** azzal írja felül a teljeset: küldés előtt újra be kell illeszteni a teljes szöveget.

A szerver a saját példányát frissíti (a MultiAddonManager `mm_addon_mount_download 1`: pályaváltáskor kéri, 2026-12-10 óta), és
a következő pályától használja. Ez csak a szerverre igaz, a játékosok gépére nem.

## Csapatlogó

A CS2 a csapatlogót (`mp_teamlogo_1` / `mp_teamlogo_2`) mindig a játékos saját gépéről tölti be: a szerver csak a
nevét küldi, a képet nem. A játék a `panorama/images/tournaments/teams/<név>.svg` fájlt keresi (a profi csapatok
logói is ott vannak). Mivel ezt a csomagot minden játékos letölti, a logó is vele érkezik.

- A logó: `panorama/images/tournaments/teams/cs2hun.svg`, a neve a szerveren `cs2hun`. Hatszög-jelvény (a tulajdonos
  választása, 2026-12-10, tíz változat közül): sötét hatszög, a pereme fent piros, oldalt fehér, lent zöld, enyhe
  izzással. A közepe szándékosan üres: a Tab-táblán a csapat pontszáma pont a logó közepére kerül, és a korábbi
  zászlós CS-logónál a szám mögött átlátszott a katona. Csak `rect` és `path` van benne (a próba ezt nézi).
- Hol látszik: a Tab-táblán, a két csapat oszlopában (pontszám, csapatnév) halvány háttérként. A játék ott 20%-os
  átlátszósággal rajzolja, ezt a szerver nem tudja állítani. A képernyő tetején lévő sávon és a kör végi
  panelen a CS2 a saját T/CT jelét mutatja, csapatlogót nem.
- **Bekapcsolva** (2026-12-10): `mp_teamlogo_1 "cs2hun"` és `mp_teamlogo_2 "cs2hun"` mindkét játékmódban
  (`game-server/configs/k4-gameconfig.cfg`, `cs2hun-arena.cfg`). Előbb a Workshop Manager kihagyta a lefordított logót
  (`cs2hun.vsvg_c`) a csomagból: a „Contents” listában csak 5 fájl volt. Az ok: a helyi `gameinfo.gi`
  `VpkDirectories` listájában nem volt benne a `panorama/images/tournaments/teams` (lásd az Előkészület 3. pontját).
  Azóta 6 fájl (487 KB).

## Neon tábla

A pályák falán eddig a CS2 beépített 3D-szövege volt a felirat (`point_worldtext`): egyszínű betűk, a zászló két
külön szövegsávból. A neon tábla egy kép (`materials/cs2hun/neon_sign.png`): sötét táblán a CS2HUN.HU fehér
neonbetűkkel, alatta a magyar zászló három neoncsöve, körülöttük izzással. A modell egyetlen téglalap (160 × 40 egység)
ezzel a képpel.

- Az anyag saját fényű és nem átlátszó (`csgo_unlitgeneric`, `F_UNLIT 1`): a sötét tábla minden falon ugyanúgy
  olvasható. 2026-12-10-ig fekete háttérrel, additív anyagon (`F_BLEND_MODE 4`) volt: a fekete átlátszott, és világos
  falon (homok, hó, ég) a fehér izzás alig látszott (a tulajdonos képei).
- A kép újrarajzolása (ha a felirat vagy a színek változnak): `node scripts/render-neon-sign.js` (a modell lapját,
  `neon_sign.smd`, is újraírja), utána `build.bat` és **Update**.
- A helyét ugyanaz a falkereső adja, mint a régi feliratét (sík fal a tábla mögött, látható helyen), a tábla teljes
  méretével (160 × 40 egység; a pluginban `ModelWidth` × `ModelHeight`).
- Bekapcsolás: a csomag frissítése után a `game-server/configs/arena.json` `BrandModel` mezőjébe kerül a
  `models/cs2hun/neon_sign.vmdl`, és `install-addons`. Előbb nem, mert akinél a régi csomag van, annál a tábla helyén
  hibás („ERROR”) modell lenne.
- A szerver is ellenőrzi: csak akkor rakja ki, ha a pálya betöltésekor előtöltötte, és a szerver letöltött
  Workshop-csomagjában tényleg benne van a modell. Különben a régi felirat marad, és a napló megírja, miért
  (`CS2HUN: neon tábla: …`).
- A ModelDoc a lapot +90°-kal elforgatva fordítja be (az SMD-ben +X felé néz, a lefordított modellben +Y felé, a
  betűk -X felé futnak). Ezért az `arena.json`-ban `"BrandModelRotation": [0, -90, 0]`: e nélkül a tábla merőlegesen
  állt ki a falból, a felirat vége a falban (2026-12-10, a tulajdonos képei).
- Ha a tábla rossz irányba néz vagy rossz méretű: a `BrandModelRotation` (`[pitch, yaw, roll]` fokban, a fenti
  `[0, -90, 0]`-hoz képest: ±90 yaw az élével fordítja, 180 pitch fejjel lefelé, 180 yaw hátulról) és a
  `BrandModelScale` (szorzó) javítja, a csomag újrafordítása nélkül.
- Neonvillanás (2026-12-10): átlagosan 20 másodpercenként a tábla egy pillanatra megremeg, mint egy akadozó neoncső. A
  plugin a modell színét állítja pár lépésben (`Arena/BrandModel.cs`, `ModelFlickerSeconds`, 0 = nincs), ezért nem kell
  hozzá a csomagot újrafordítani, és a szervert sem terheli (villanásonként táblánként 6 apró változás).
- Visszaállítás: a `BrandModel` újra üres (`""`), és `install-addons`.

## Amit a szerver hozzátesz (nem a csomag része)

- A sorok a Workshop-gyűjtemény sorrendjében (a RockTheVote keverné őket).
- Egyszerre legfeljebb 10 sor: 9 pálya + „Maradjon ez a pálya (+15 perc)”; a többi pálya `!nominate`-tel kerülhet be.
- A szavazatok sávja, a fogyó idő és a végeredmény (`docs/kozepso-panelek.md`, „A pályaszavazás”).
- A szavazás elején a chatben is ott vannak a sorok számmal, és a `!3` / `3` / `css_3` a 3. sorra szavaz – annak is,
  akinél a panel nem jelent meg.

Részletek: `docs/1v1-szerver.md` („Kattintható szavazómenü”).

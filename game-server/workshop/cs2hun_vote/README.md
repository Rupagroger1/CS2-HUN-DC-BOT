# CS2 HUN – kattintható pályaszavazó menü (Workshop-csomag)

A 1v1 szerver pálya végi és `!rtv`-szavazása ezzel a csomaggal egy egérrel kattintható panel lesz (a WASD-menü
helyett). A panel kinézete ez a csomag: a játékosok gépére a szerver tölti le (MultiAddonManager), nekik semmit nem
kell tenniük, és feliratkozniuk sem kell.

A fájlok a RockTheVote (M-archand/RockTheVote-CSS, 2.4.0) panorámás menüjén alapulnak, mert a szerver ugyanazt a
RockTheVote-ot használja, és a panel elemeinek nevét ő adja. A változások: saját fájlnév (`cs2hun_vote`), magyar
„Bezárás” gomb.

```
cs2hun_vote/
  panorama/layout/custom_game/cs2hun_vote.xml   a panel felépítése
  panorama/styles/custom_game/cs2hun_vote.css   a kinézete
  build.bat, build.ps1                          fordítás (Windows)
  preview.png                                   előnézeti kép a Workshopra (512×512)
```

## 1. Előkészület (egyszer)

1. Steam → Könyvtár → jobb klikk a **Counter-Strike 2**-n → **Tulajdonságok** → **DLC** (letölthető tartalom) →
   pipáld be a **Counter-Strike 2 Workshop Tools**-t, és várd meg, amíg letölti (több GB).
2. Másold a `cs2hun_vote` mappát a gépedre (pl. az Asztalra). Mindegy, hova, csak egyben legyen.

## 2. Fordítás

1. Dupla kattintás a **`build.bat`**-ra.
   - Ha a Windows rákérdez („A Windows megvédte a számítógépét”), **További információ** → **Futtatás mindenképp**.
2. Megkeresi a CS2-t, bemásolja a forrást a CS2 mappájába (`content\csgo_addons\cs2hun_vote`), és a Valve saját
   fordítójával lefordítja (`game\csgo_addons\cs2hun_vote\...vxml_c` és `...vcss_c`).
3. A végén zölddel: **„Minden kész.”** Ha pirossal hibát ír, küldd el a teljes ablak szövegét (képernyőkép is jó).
   - Ha nem találja a CS2-t (másik meghajtón van):
     `powershell -ExecutionPolicy Bypass -File build.ps1 -Cs2Path "D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive"`

## 3. Feltöltés a Workshopra

1. Steam → **Counter-Strike 2** → **Indítás** → a felugró ablakban **Launch Counter-Strike 2 Workshop Tools**.
2. A kiegészítők listájában jelöld ki a **cs2hun_vote**-ot → **Launch Tools**.
3. Az **Asset Browser** ablakban: felül **Tools** menü → **Workshop Manager** (vagy a felső eszköztár Workshop Manager
   gombja).
4. **New** (új tétel), és töltsd ki:
   - **Title:** `CS2 HUN – pályaszavazó menü`
   - **Description:** `A CS2 HUN 1v1 szerver (cs2hun.hu) kattintható pályaszavazó menüje. A szerver automatikusan
     letölti, külön feliratkozni nem kell. A RockTheVote (M-archand) panorámás menüjén alapul.`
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

1. A módosított fájlok a repóba kerülnek (PR).
2. Újra `build.bat`.
3. Workshop Tools → cs2hun_vote → Asset Browser → Tools → Workshop Manager → a meglévő tétel kijelölése →
   **Update** (az azonosító marad, a szerveren nem kell semmit átírni).

## Amit a szerver hozzátesz (nem a csomag része)

- A sorok a Workshop-gyűjtemény sorrendjében (a RockTheVote keverné őket).
- Egyszerre legfeljebb 10 sor: 9 pálya + „Maradjon ez a pálya (+15 perc)”; a többi pálya `!nominate`-tel kerülhet be.
- A szavazás elején a chatben is ott vannak a sorok számmal, és a `!3` / `3` / `css_3` a 3. sorra szavaz – annak is,
  akinél a panel nem jelent meg.

Részletek: `docs/1v1-szerver.md` („Kattintható szavazómenü”).

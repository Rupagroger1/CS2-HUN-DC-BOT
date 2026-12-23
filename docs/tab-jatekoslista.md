# A játékoslista (TAB)

2026-12-23, a tulajdonos kérése: „a teljes TAB (játékoslista) megújítása! … Ne csak egyszerű szöveges rangnevek legyenek,
hanem igényesen megtervezett, egymástól jól megkülönböztethető rangjelzések … nem hasonlít egy átlagos 1v1 szerver
játékoslistájára.”

## 1. Mit tudott a gyári, és miért nem volt elég

A CS2 saját listáján a szerver csak néhány mező tartalmát adja meg: a név előtti szöveget (`[ARÉNA 3]`), a pontszámot, a
rangképet és egy kis érmét. A kinézete, a sorrendje és a színei nem módosíthatók, ezért:

- két csapatra bontja a játékosokat, pedig itt nincs csapat: **nem látszik, ki kivel játszik**;
- a „Pont” oszlopban az aréna száma alapján számolt sorrend áll (999, 998 …), aminek a játékos szemében nincs értelme;
- a rang egy apró kép, a neve nélkül; a tulajdonost, az admint és a VIP-et egy még kisebb érme jelzi;
- van rajta gazdaság, körszám és MVP, ami itt semmit nem jelent.

## 2. A koncepció: az Arénatábla

Egy sor = egy aréna. A két ellenfél egymással szemben áll, középen hatszögben az aréna száma. Ránézésre látszik, ki kivel
játszik, és melyik arénában vagy te. Ilyen listát csak egy arénaszerver tud értelmesen mutatni, másik szerveré nem néz ki így.

```
 ⬡ CS2 HUN Aréna                                          14 játékos   12 perc maradt   24 ms
 [jelvény] Név            7–4    906  \   ⬡1   \  1046   12–7            Név [jelvény]
           Rang                                                         Rang
 [jelvény] Név …                          ⬡2
 várakozó   várakozó   ‖ szünetel   ‖ néző
```

- **A saját arénád** fehér kerettel és fehér hatszöggel jelölve: nem kell keresni magad.
- **Párbaj végén** 2,5 mp-ig a győztes lapja zöld, a vesztesé halvány, utána jön az új ellenfél. Aki az arénában marad, az az
  oldalán marad, ezért a lista nem ugrál.
- **Alul** azok, akik épp várnak, és halványan, szünet jellel, akik szünetelnek vagy csak néznek.
- **Szabad arénák**: legalább négy sor mindig látszik, az üresek keretként. Kevés játékosnál sem üres a tábla.

### A 18 rang jelvénye

Mind saját rajz (`scripts/hud/build-ranks.js`; közös ecset: `draw.js`), hatszögben, mint a csapatlogó. A fejlécben
a szerver logója van (1V1, `docs/arculat.md`). A család a színéről, a fokozat a jeléről
ismerszik meg, szín nélkül is:

| Rang | Szín | Jel |
|---|---|---|
| Silver I–IV | acél | 1, 2, 3, 4 sáv |
| Silver Elite, Elite Master | világos ezüst | sáv és csillag; a Mesternél szárnyak is |
| Gold Nova I–III | arany | 1, 2, 3 csillag |
| Gold Nova Master | arany | csillag babérban, szárnyakkal |
| Master Guardian I, II | kék | egy kard, két keresztbe tett kard |
| Master Guardian Elite | kék | keresztkard babérban |
| Distinguished Master Guardian | kék | pajzs csillaggal, szárnyakkal |
| Legendary Eagle, Eagle Master | lila | turul; a Mesternél aranykerettel, koronával |
| Supreme Master First Class | bíbor és arany | korona kardokkal, szárnyakkal |
| Global Elite | piros–fehér–zöld perem | arany csillag babérban, szárnyakkal: csak ez hordja a zászló színeit |

A jelvény alatt a rang neve is ott van (20 főig). Ugyanezek a jelvények mennek a középső paneleken (ranglépés, statisztika).

### Különleges státuszok

| Státusz | Lap | Jel |
|---|---|---|
| Tulajdonos | arany, finom méhsejt-mintával | korona |
| Admin | piros, mintával | pajzs |
| VIP | kék, mintával | gyémánt |
| A szezon első három helyezettje | – | érem a jelvény sarkán (1, 2, 3) |
| Győzelmi sorozat (3-tól) | – | láng és a szám |
| Gyenge kapcsolat (120 ms-tól) | – | piros jelerő; másnak a pingje nem látszik, a sajátod fent van |

### Ami szándékosan nincs rajta

Assist, MVP, pénz, a pont-oszlop, a győzelem–vereség teljes mérlege (a tulajdonos döntése), profilkép (a saját panelen a CS2 nem
engedi), mozgás és villogás.

## 3. Méretek

A tábla 1320 képpont széles (1080 magas képernyőn), 4:3-ason is kifér. A sorok mérete a létszámhoz igazodik:

| Fent lévők | Sor | Mi látszik |
|---|---|---|
| 14-ig | nagy | minden, nagy betűvel |
| 20-ig | közepes | minden |
| 32-ig | kicsi | a rang neve nélkül (a jelvény mutatja) |

A tábla mindig eltakarja a gyári listát, mert azt elrejteni nem lehet: a magassága az alatta lévőhöz igazodik.

## 4. Hogyan működik

- A CS2 saját panelje (`custom_hud_layout`), ugyanabban a Workshop-csomagban, mint a középső panelek. A TAB lenyomását a
  játékos gépe kezeli, ezért a tábla azonnal ott van; a szerver csak a tartalmat frissíti, félmásodpercenként, és csak azt, ami
  változott.
- **A gyári lista változatlanul megy alatta.** Az látszik, ha a csomagban még nincs benne az új tábla, ha ki van kapcsolva, ha a
  panel hibázott (a pálya végéig), és a pálya végi eredménynél.
- **Némítás, profil**: a gyári listán lehet egérrel rákattintani a játékosokra. Ehhez `!tab`: magadnak visszaváltasz a gyárira,
  újabb `!tab` az újra. A szerver megjegyzi.

| Parancs | Kinek | Mit csinál |
|---|---|---|
| `!tab` | mindenkinek | saját magadnak: új vagy gyári lista |
| `!tablista proba` | root admin | csak a root admin látja az újat (ez az alap) |
| `!tablista be` | root admin | mindenki az újat látja |
| `!tablista ki` | root admin | mindenki a gyárit látja |

## 5. Kiadás

1. A plugin az `install-addons` lépéssel kerül a szerverre. Magában nem változtat semmin: a gyári TAB megy.
2. Az új Workshop-csomag (`game-server/workshop/cs2hun_vote/README.md`, „Frissítés”): mindig új tételként, új azonosítóval, mert
   a meglévő tétel frissítése nem jut el annak a gépére, aki a régit már letöltötte.
3. A következő pályától a root admin az új táblát látja. Ha rendben van: `!tablista be`.

## 6. Módosítás és próba

| Fájl | Mi van benne |
|---|---|
| `scripts/hud/build-images.js` | a jelvények (`build-ranks.js`), a jelek és a lapok (`build-shapes.js`) rajza → `images/custom_game/cs2hun/*.svg` |
| `scripts/hud/build-tab.js` | az elrendezés → `cs2hun_tab.xml` |
| `panorama/styles/custom_game/cs2hun_tab.css` | a kinézet; a méretei a `TabView.cs` `Sizes` táblájával egyeznek |
| `plugin/CS2HUN/Tab/TabRows.cs` | ki melyik sorban, melyik oldalon áll |
| `plugin/CS2HUN/Tab/TabView.cs` | mi kerül a táblára, mekkora sorokkal, mennyi fér ki a névből |
| `plugin/CS2HUN/Tab/TabPanels.cs` | a kapcsolat a játékkal, a parancsok |

```bash
dotnet run --project scripts/arena-core-test -c Release -- --tab-scenes /tmp/tab.json
```

```bash
node scripts/hud/check.js
```

```bash
node scripts/hud/preview.js /tmp/tab.json /tmp/kepek --panel cs2hun_tab
```

Az első a jeleneteket írja ki (1–32 játékos, mind a 18 rang, státuszok, leghosszabb nevek), a második a csomag szabályait
nézi, a harmadik képet készít róluk. A képen piros téglalap jelzi a gyári lista helyét: ha látszik belőle valami, a tábla nem
takarja el.

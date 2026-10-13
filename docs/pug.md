# 10 fős sorbaállás (PUG)

A tagok a `/pug` paranccsal 10 fős meccset szerveznek. A bot kitesz egy lobby-kártyát, a többiek gombbal állnak be, és
amikor összejön a 10 fő, a bot két kiegyensúlyozott csapatot rak össze, a két kapitány felváltva tilt a pályákból, és
mindkét csapat saját, privát hangszobát kap. Adminisztrátori parancs nincs: minden a kártya gombjain történik.

## Játékosoknak

| Lépés | Mi történik |
| --- | --- |
| `/pug` | Kikerül a lobby-kártya (a parancs csatornájába, vagy a beállított PUG-csatornába), a szervező automatikusan bent van. A parancs privát válasza a kártyára mutat, és megírja, milyen értékkel számol a bot. |
| **Csatlakozom** | Beállás. Privát visszajelzés: hányadik vagy, és mivel számol a bot (pl. „Premier: 15 000 – 19 999 (≈1 625)”). |
| **Kilépek** | Kilépés, amíg a lobby gyűjt. Ha mindenki kilép, a lobby lezárul. Ha a szervező lép ki, a szervezést (és a lezárás jogát) a legrégebben bent lévő játékos veszi át. A csapatok összeállása után kilépni már nem lehet. |
| **10 fő** | A bot összerakja a csapatokat, kijelöli a kapitányokat, megnyitja a két hangszobát, átrakja oda a hangban ülő játékosokat, és a csatornában szól mind a 10 játékosnak. |
| **Pályagombok** | A soron következő kapitány tilt egy pályát. Ha egy pálya marad, az a meccs pályája (a bot kihirdeti a csatornában). |
| **Meccs vége** | A kapitányok, a szervező vagy egy adminisztrátor zárja le a meccset (megerősítés után). A bot törli a hangszobákat. |
| **Lezárás** | A szervező vagy egy adminisztrátor bármikor lezárhatja a lobbyt (gyűjtés vagy tiltás közben, megerősítés után). |

### Csapatbeosztás

* **Az érték (közös skála: Faceit ELO):**
  1. ha a tag összekötötte a Steam-fiókját (`/stat steam:… mentés:True`), és a FACEIT API be van állítva: a fiókhoz tartozó Faceit
     ELO (vagy ELO nélkül a szintje). A fiókot a tag maga adja meg, a bot nem ellenőrzi, hogy tényleg az övé-e (egy Steam-fiókot
     csak egy tag köthet össze), ezért a címke „összekötött fiók”, nem „ellenőrzött”;
  2. különben a rangválasztóban beállított rangjából becsül, ebben a sorrendben: Faceit-szint (a szint ELO-sávjának közepe),
     Premier-sáv (a sáv közepe átszámolva: 5 000 ≈ 750, 15 000 ≈ 1 450, 25 000 ≈ 2 150 ELO), Versengő, majd Szárnysegéd rang
     (a rangosztályban elfoglalt hely szerint);
  3. ha egyik sincs: 1 000.

  Az értéket a bot beálláskor egyszer számolja ki és menti el (a kártyán látszik).
* **Beosztás:** a bot mind a 126 lehetséges 5–5-ös felosztást megnézi, és a legkisebb összeg-különbségűt választja (egyenlőségnél
  azt, ahol a két legjobb játékos is közelebb van egymáshoz; ha így is több egyforma van, véletlenszerűen).
* **Kapitány:** a csapat legerősebb játékosa.
* **Tiltási sorrend:** az utolsó, döntő tiltás mindig a gyengébb (kisebb összegű) csapaté: páratlan számú pályánál (az alap 7)
  az erősebb kezd, páros számúnál a gyengébb. Egyenlő erőnél véletlen. Egy tiltásra 40
  másodperc jut, utána a bot tilt egy véletlen pályát (a kártyán „lejárt az idő, a bot tiltott” jelzéssel).

### Hangszobák

* Mindkét csapat saját szobát kap („🔵 PUG #12 · Kapitány csapata”, legfeljebb 5 fő), a kártya kategóriájában (vagy a
  `PUG_VOICE_CATEGORY_ID` kategóriában). A szobába csak a csapat tagjai léphetnek be (az @everyone-tól a belépés meg van tagadva).
* Ha a privát szoba nem hozható létre, a bot **nem** nyit nyilvános tartalék-szobát (a másik csapat hallgatózhatna): a meccs
  hangszoba nélkül megy tovább, a kártyán ez látszik, és az adminisztrátori riasztás-csatornába (a biztonsági riasztások csatornája)
  értesítés megy (15 percenként legfeljebb egy).
* A bot a meccs végén törli a szobákat; ha egy törlés nem sikerül (Discord-hiba), a takarítás egy napig újra megpróbálja. Ha a
  két szoba **15 percig üres**, vagy a csapatok összeállása óta **4 óra** eltelt, a meccs magától lezárul.

### Korlátok

* Egy tag egyszerre **egy aktív lobbyban** lehet (gyűjtő, tiltás alatti vagy folyamatban lévő meccs).
* Új lobbyt egy tag **2 percenként** indíthat, és egyszerre legfeljebb **3 lobby** gyűjthet játékosokat.
* A gyűjtő lobby **60 perc** után lejár, ha addig nem telik meg; minden új beállás újraindítja az időt.
* Timeout alatt vagy felfüggesztett fiókkal nem lehet beállni.

## Beállítások (`.env`, mind opcionális)

| Változó | Alapérték | Mit állít |
| --- | --- | --- |
| `PUG_MAP_POOL` | `Ancient,Anubis,Cache,Dust II,Inferno,Mirage,Nuke` | A pályák, vesszővel elválasztva (2–10 pálya). Érvénytelen értéknél az alaplista marad (a konzolban figyelmeztetés). |
| `PUG_CHANNEL_ID` | – | Ha meg van adva, minden lobby-kártya ide kerül (bárhol kiadott `/pug` esetén is). Különben a parancs csatornájába. |
| `PUG_VOICE_CATEGORY_ID` | – | A csapatok hangszobáinak kategóriája. Különben a kártya csatornájának kategóriája. |

Az alap pályalista a CS2 Active Duty pályái (2026. júliustól a Cache váltotta az Overpasst). Ha a Valve változtat a pályákon,
a `PUG_MAP_POOL`-lal a bot frissítése nélkül átállítható; a már futó tiltások a saját (induláskor rögzített) listájukkal mennek végig.

A bot jogai: **Csatornák kezelése** (szobák létrehozása, törlése), **Szerepkörök kezelése** (a szobák jogai), **Tagok
áthelyezése** (a hangban ülők átrakása). Az áthelyezéshez a botnak is be kell tudnia lépni a szobába, amit az @everyone-tól
megtagadott belépés a botra is érvényesít: ez most azért működik, mert a botnak Administrator joga van (mint a csapatkeresőnél).
Administrator nélkül az átrakás csendben kimarad, a többi működik.

## Működés

* **Fájlok:** `src/commands/pug.js` (a parancs), `src/services/pugManager.js` (a logika), `src/services/pugRating.js` (az érték
  és a csapatbeosztás, tiszta függvények), `src/services/pugViews.js` (a kártya és a gombok).
* **Tárolás:** a `pug_lobbies` tábla (egy sor lobbynként: állapot, kártya, lejárat; a csapatok kapitányai, a tiltások és a
  hangszobák a `state_json` oszlopban) és a `pug_players` tábla (egy sor játékosonként: az érték, a forrása és a csapat). A
  lezárt lobbyk megmaradnak (előzmény), a bot nem törli őket. Mindkét tábla benne van az adatbázis-mentésben.
* **Állapotok:** `open` (gyűjt) → `veto` (tiltás) → `live` (meccs) → `finished`; vagy `cancelled` (lezárták / mindenki kilépett /
  a gyűjtő kártyát törölték) és `expired` (nem telt meg).
* **Újraindítás:** a gombok azonosítója `pug:<művelet>:<lobby>[:<pálya>]`, így a régi kártyák gombjai újraindítás után is
  működnek. Induláskor a takarítás pótolja a leállás alatt lejárt tiltási időket, és lezárja a közben lejárt lobbykat.
* **Takarítás (percenként):** lejárat, elmaradt automatikus tiltás, üres hangszobák, 4 órás korlát, az el nem fogadott
  kártyafrissítések újrapróbálása, a lezárt lobbyk nem törölhető hangszobáinak újrapróbálása, és ha a 10. beálláskor a
  csapatbeosztás félbemaradt (pl. adatbázis-hiba), annak pótlása.
* **Egyidejűség:** a beállások lobbynként és tagonként sorban futnak, így egyszerre kattintó tagokból is pontosan 10 áll be, és a
  csapatbeosztás egyszer történik meg. A csapatbeosztás egy adatbázis-tranzakció (vagy minden játékos csapatot kap, vagy senki).
* **Törölt kártya:** gyűjtés közben a lobby lezárul; tiltás vagy meccs közben a bot újra kiteszi a kártyát (különben nem
  lehetne tovább tiltani vagy lezárni). Ugyanez történik csoportos törlésnél (adminisztrátori takarítás), és akkor is, ha a
  kártyát a bot leállása alatt törölték (induláskor minden aktív kártyát egyszer frissít, és így kiderül).
* **Szálban kiadott `/pug`:** a hangszobák a szál csatornájának kategóriájába kerülnek.
* **Szervert elhagyó tag:** lekerül a gyűjtő lobbyból; a már összeállt csapatokat a bot nem bontja meg.

## Próba

```
node scripts/pug-test/pug.js
```

A valódi `pugManager` fut a valódi SQL-lel egy memóriás SQLite-on, kamu Discord-világgal (hangszobák jogokkal, rangok,
hangállapotok, a tagok áthelyezése) és virtuális órával; a `data/` mappába nem ír. A gazdasági próbák keretét használja
(`scripts/economy-test/harness.js`, lásd `gazdasagi-tesztek.md`), a bővítés a `scripts/pug-test/world.js`-ben van. Kipróbálja: a
csapatbeosztást (minden 5–5-ös felosztással összevetve), az értékbecslést, a teljes utat (beállás, csapatok, hangszobák, tiltás,
meccs vége), az egy-lobby szabályt, a kilépést, a lejáratot, az automatikus tiltást, az újraindítást tiltás közben, az egyszerre
kattintókat, a lezárás jogosultságát, a hangszoba-hibát, az üres szobákat, a 4 órás korlátot, a törölt kártyát, a kilépő tagot,
a korlátokat, az adatbázis-hibát, a lassú Faceitet és a félbemaradt csapatbeosztás pótlását. A GitHub Actions (Tesztek) minden
PR-on lefuttatja.

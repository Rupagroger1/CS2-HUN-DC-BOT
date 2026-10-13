# Indítási próba

A `scripts/boot-test/` a **teljes botot** (`src/index.js`) tölti be egy kamu Discord-kapcsolattal, virtuális órával és
memóriás adatbázissal. Utána végigküld rajta egy rögzített eseménysort:
* ready, sima és ismételt üzenet, saját és idegen Discord-meghívó (törlési jog nélkül is), tiltott link, szerkesztett üzenet;
* parancsok: `/ping`, túl gyorsan ismételve, ismeretlen parancs, rejtett karakteres és emojis bemenet, `/napi`, `/help`, `/pug`,
  privát válasz-szállítás, hibás, lassú és elakadó parancs;
* gombok (köztük a csapatkereső és a PUG egy-egy gombja) és gyors kattintássorozat;
* új tag friss és régi fiókkal, szabályzat-elfogadás, kilépés;
* hangszobába be- és kilépés, meghívó létrehozása, csatorna és naplócsatorna törlése, idegen szerver;
* gateway-események (debug, szétkapcsolás, újracsatlakozás, folytatás, figyelmeztetés, hiba);
* 3 óra futás az időzítőkkel, végül leállítás (SIGTERM).

Minden kifelé irányuló hatás naplóba kerül: Discord-hívások és -REST-kérések, konzolüzenetek, fájlírások (valódi írás nincs),
az eseménykezelők kódja és sorrendje, az időzítők, végül a teljes adatbázis-tartalom. Hálózat, Discord-token és éles
adatbázis nem kell hozzá. Az index.js 102 élő (nem holt kódú) függvényéből 101 lefut benne.

```
node scripts/boot-test/boot.js                    # füstpróba: betöltődik-e a bot, végigfut-e (a CI is ezt futtatja)
node scripts/boot-test/compare.js [alap-ref]      # összevetés: ugyanazt teszi-e, mint az alap (alapból origin/audit)
```

## Mire jó az összevetés

Átalakítás (refaktor) után igazolja, hogy a bot viselkedése **nem változott**. A `compare.js` az alap változatot egy ideiglenes
git-munkapéldányba teszi, és mindkét változaton lefuttatja a próbát. A mostanin kétszer fut, hogy a próba saját
determinizmusa is igazolva legyen. Ha a két napló bájtra azonos, a viselkedés is azonos; ha nem, kiírja az első eltérést.

Szándékos hibákkal ellenőrizve észreveszi: egy megváltozott üzenetszöveget, egy korlát-értéket, az eseménykezelők
sorrendjének cseréjét, egy időköz megváltozását és a leállítás-kezelő módosítását.

Ha egy módosítás **szándékosan** változtat viselkedést (új funkció, hibajavítás), az összevetés természetesen eltérést mutat;
ilyenkor a füstpróba (`boot.js`) a lényeg.

## Hibakeresés

`BOOT_TEST_DUMP_DIR=<mappa> node scripts/boot-test/boot.js . napló.json` – a kiírt szöveges fájlok tartalma (egységesítve)
a mappába is mentődik, a teljes napló a `napló.json`-ba.

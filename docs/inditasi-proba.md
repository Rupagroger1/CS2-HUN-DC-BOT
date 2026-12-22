# Indítási próba

A `scripts/boot-test/` a **teljes botot** (`src/index.js`) tölti be egy kamu Discord-kapcsolattal, virtuális órával és
memóriás adatbázissal. Utána végigküld rajta egy rögzített eseménysort:
* ready, sima és ismételt üzenet, saját és idegen Discord-meghívó (törlési jog nélkül is), tiltott link, szerkesztett üzenet,
  válasz-üzenet (reply, egy rövid is) és rendszerüzenet (szál létrehozása);
* parancsok: `/avatár`, túl gyorsan ismételve, ismeretlen parancs, rejtett karakteres és emojis bemenet, `/támogatás`, `/help`,
  privát válasz-szállítás, hibás, lassú és elakadó parancs;
* gombok (köztük a csapatkereső, az /event Toplista, a Raktárom és a megszűnt Részletes profil gombja) és gyors kattintássorozat;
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
node scripts/boot-test/message-xp.js              # szöveges XP: a boot.js lefuttatása, majd az adatbázis ellenőrzése (a CI is)
node scripts/boot-test/stale-buttons.js           # az újraindulás előtti üzenetek gombjai érthető választ adnak (a CI is)
```

## Szöveges XP (`message-xp.js`)

A szöveges XP a kreditkiosztást is táplálja (az óránkénti kreditkeret az XP-gyarapodás arányában oszlik meg), ezért ez is
pénzt mozgató szabály. A `message-xp.js` a boot.js eseménysora után az adatbázis végállapotán ellenőrzi:
* a sima üzenet XP-t ér, az ismétlése nem számít;
* a válasz-üzenet (reply) XP-t ér, számít az üzenetek közé (`user_stats.total_messages`, `user_channel_stats`), és kredit is jár utána;
* a túl rövid válasz-üzenet („ok”) számít az üzenetek közé, de XP-t nem ér;
* a rendszerüzenet (szál létrehozása, a szál nevével) se XP-t nem ér, se nem számít.

Azért külön fájl, mert a `compare.js` a boot.js-t a régi változaton is lefuttatja: ott ezek az ellenőrzések nem
teljesülnének, de az összevetésnek akkor is végig kell futnia és meg kell mutatnia az eltérést.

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

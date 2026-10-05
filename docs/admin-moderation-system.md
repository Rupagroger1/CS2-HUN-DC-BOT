# Admin és Moderációs Rendszer

## Áttekintés

Az adminisztratív rész mostantól egy központi `/admin` slash parancs köré épül.

Az új rendszer fő elemei:

- lejáró warnok
- warn alapú automatikus timeout lépcsők
- admin előzmények adatbázisban
- tagkezelő admin műveletek egy helyen

Az összes moderációs esemény a `moderation_cases` táblába kerül.

Az `/admin` parancsok használata külön moderációs logként is megjelenik, így visszanézhető, melyik admin melyik alparancsot futtatta és kin.
Az admin parancslog alapból a közös naplócsatornába (`LOG_CHANNEL_ID`) megy; külön csatornára az `ADMIN_COMMAND_LOG_CHANNEL_ID` beállítással irányítható.

## Warn logika

- Minden warn automatikusan lejár `WARN_EXPIRE_DAYS` nap után.
- A bot csak az aktív, még nem lejárt warnokat számolja.
- Warn kiosztásakor a rendszer megnézi az aktuális aktív warn számot, és ha elér egy küszöböt, automatikus timeoutot is adhat.

Alapértelmezett szabályzat:

- 2 warn -> 1 óra timeout
- 3 warn -> 1 nap timeout
- 4 warn -> 3 nap timeout
- 5 warn -> 7 nap timeout
- 6 warn -> 14 nap timeout
- 7 warn -> 28 nap timeout

Ha a tagon már van egy hosszabb aktív timeout, a warn rendszer azt nem rövidíti le.

## Admin parancsok

A központi parancs: `/admin`

Elérhető alparancsok:

- `warn`
- `warnok`
- `warn-torles`
- `timeout`
- `timeout-felold`
- `kirugas`
- `taginfo`
- `szabalyzat`

`/admin taginfo` most már egy kibővített admin nézetet ad, benne például:

- aktív warnok és timeout
- utolsó admin események
- profil / szöveg / hang szint
- összes üzenet és voice idő
- kredit egyenleg
- top aktív csatorna
- ticket statisztika
- szerepek, csatlakozási és fiókadatok

## Jogosultságok

A parancs továbbra is a meglévő `commandAccess` rendszerre támaszkodik.

Admin szintek:

- `Próbaidős Admin`
- `Admin`
- `FőAdmin`

Alparancs jogosultsági mátrix:

- `Próbaidős Admin`: `warn`, `warnok`, `taginfo`, `szabalyzat`, `timeout`, `timeout-felold`, `kirugas`
- `Admin`: minden próbaidős admin jog + `warn-torles`

Emellett az egyes műveletekhez a Discord oldali jogok is kellenek:

- timeout: `Moderate Members`
- kick: `Kick Members`

A szerephierarchiát a parancs minden kritikus művelet előtt ellenőrzi:

- az admin nem kezelhet saját vagy nála magasabb rangú tagot
- a bot sem kezelhet nála magasabb rangú tagot vagy szerepet

## Konfiguráció

`.env` / `.env.example`:

- `WARN_EXPIRE_DAYS`
- `WARN_TIMEOUT_POLICY`

Példa:

```env
WARN_EXPIRE_DAYS=30
WARN_TIMEOUT_POLICY=2:1h,3:1d,4:3d,5:7d,6:14d,7:28d
```

Az időtartam utótagjai:

- `m` = perc
- `h` = óra
- `d` = nap

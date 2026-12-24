# Admin és moderációs rendszer

Minden admin funkció egyetlen `/admin` parancs alatt van. A parancsot csak az adminisztrátorok látják (Discord-oldalon a
„Tagok moderálása” jog kell hozzá, ez mindhárom adminisztrátori rangnak megvan), a bot pedig ezen felül a saját
admin-szintjeit is ellenőrzi.

- Minden válasz **csak a parancsot kiadó adminisztrátornak** látszik, egységes kártyán (Components V2).
- Minden adminisztrátori lépés a **#log** csatornába is bekerül, az adminisztrátor nevével.
- A szankciókról (figyelmeztetés, timeout, kirúgás, kitiltás) a tag **DM-et** kap, a fellebbezés módjával.
- Minden ügy a `moderation_cases` táblába kerül, így a tag teljes előzménye visszakereshető.

A kód: `src/commands/admin.js` (a parancs felépítése és az útválasztás), a logika a `src/admin/` mappában.

## Alparancsok

| Alparancs | Mit csinál | Szint |
|---|---|---|
| `warn` | Figyelmeztetés; a lépcső szerinti következményt (timeout, kitiltás) a bot magától alkalmazza. Indok-javaslatok a szabályzatból. | Próbaidős |
| `warn-törlés` | Aktív figyelmeztetés törlése; az azonosítót név/indok alapján kínálja fel. | Admin |
| `warnok` | Egy tag aktív figyelmeztetései, a listából törölhetők. | Próbaidős (törlés: Admin) |
| `warnok-szerver` | Az összes aktív figyelmeztetés tagonként, lapozva, TXT-exporttal. | Próbaidős |
| `timeout` | Timeout 1 perctől 28 napig; az időtartam szabadon írható (10p, 2ó, 1n, 1ó30p, 1 hét). | Próbaidős |
| `timeout-feloldás` | Aktív timeout levétele. | Próbaidős |
| `kirúgás` | Kirúgás (Discord-oldalon a Kirúgás jog is kell). | Próbaidős* |
| `kitiltás` | Végleges kitiltás, opcionális üzenettörléssel; azonosítóval szerveren kívüli felhasználó is. | Admin |
| `kitiltás-feloldás` | Kitiltás feloldása a kitiltottak listájából. | Admin |
| `taginfó` | Adminisztrátori panel (lásd lent). Kilépett vagy kitiltott felhasználóra is működik. | Próbaidős |
| `jegyzet` | Belső jegyzet egy tagról (a tag nem látja). | Próbaidős |
| `szabályzat` | A figyelmeztetési lépcsők. | Próbaidős |
| `törlés` | 1–500 üzenet törlése; szűrhető tagra, botokra, emberekre, linkekre, fájlokra, szövegre. | Próbaidős |
| `felfüggesztés-feloldás` | A Felfüggesztett rang levétele és az alaprangok kiosztása. | Admin |
| `kredit` | Kredit hozzáadása, levonása vagy pontos beállítása, indokkal. | Admin |
| `xp hozzáadás / elvétel / nullázás` | XP-korrekciók; a SZINT-rang igazodik, a nullázás megerősítést kér. | Próbaidős |
| `csatorna lassítás / zárolás / feloldás` | Slowmode; zárolásnál a tagok nem írhatnak, az adminisztrátorok igen, feloldáskor minden jog pontosan visszaáll. | Próbaidős |
| `csatorna átvizsgálás` | A teljes Discord-szerver átvizsgálása: csatornák, kategóriák, rangok, veszélyes jogok, üres vagy azonos nevű részek, kihasználatlan lehetőségek. Csak olvas; az összegzés és a letölthető jelentés csak neked látszik. Próba: `node scripts/moderation-test/server-audit.js`. | FőAdmin |
| `csatorna átrendezés` | A szerver új felépítése: egységes csatornanevek, külön ticketkategória, rövidebb belépési kérdőív. Először csak előnézetet mutat; változás az Alkalmazom gombra történik, előtte a bot elmenti a mostani állapotot, amelyet a Visszaállítás gomb hoz vissza. A csatornák jogai nem változnak. A játékmódok kategóriái szándékosan külön maradnak: a csapatkereső ezek alapján azonosítja a csapatszobákat (`src/services/serverLayout.js`). Próba: `node scripts/moderation-test/server-layout.js`. | FőAdmin |
| `ticket panel / lezárás` | Ticketpanel újraküldése, ticket lezárása. | Próbaidős |
| `nyereményjáték befejezés / újrasorsolás / jelentkezők` | A befejezés azonnal sorsol; az újrasorsolás kihagyja a korábbi nyertest. Indítás: a `/nyereményjáték` paranccsal (adminként a `csatorna` opcióval más szobába is). | Próbaidős |
| `parancshasználat` | Melyik parancsot hányszor és hány különböző tag használta az elmúlt 30 napban; a 30 napja senki által nem használt parancsok külön listában, a megszűnt parancsok (pl. a 2026-11-18-i szűrés után a `/event-toplista`) régi hívásai egy külön sorban (a parancsnaplóból, `commandUsageLog.js`). Ugyanez a telepítési napló végén is megjelenik. | Admin |
| `ping` | A bot válaszideje: élő kapcsolat (WS), üzenet oda-vissza, adatbázis, üzemidő, Újramérés gombbal. Ugyanúgy néz ki, mint a 2026-11-18-ig önálló `/ping` (a tulajdonos kérésére), és mint az, a csatornában mindenki látja. | Próbaidős |
| `teszt cs2-frissítés / heti-xp` | Előnézetek, alapból csak az adminisztrátor látja. | Próbaidős |

A **Támogató** rang külön, a `/nyereményjáték` paranccsal indíthat nyereményjátékot (az adminok is): a poszt mindig a
🎁┃nyereményjátékok szobába kerül, a lezárás, az újrasorsolás és a jelentkezőlista az adminoknál marad. A parancs a
Discordban az „Áthelyezés” (Move Members) joghoz van kötve, mert ez a Támogatónak és a stábnak megvan, a sima tagoknak nincs.
A `pontküszöb` opcióval **aktivitási nyereményjáték** indul: csak az jelentkezhet, aki a kihirdetés óta összegyűjtötte a pontot
(1 üzenet = 1 pont, 3 perc voice = 1 pont), a sorsolás jegyek szerint súlyozott. Részletek: `aktivitasi-nyeremenyjatek.md`.

\* A próbaidős adminoknak Discord-oldalon nincs Kirúgás joguk, ezért náluk a kártya ezt jelzi.

A szinteket a `src/admin/access.js` táblája adja meg. A Discord-oldali jogot (Timeout adása, Kirúgás, Kitiltás,
Csatornák kezelése) a művelet külön is ellenőrzi, és a rangsort is: senki nem moderálhat a sajátjával egyenlő
vagy magasabb rangú tagot, a tulajdonost vagy a botot.

## Taginfó-panel

A `/admin taginfó` egy kártyán mutatja a tag állapotát (timeout, felfüggesztés, kitiltás, friss fiók), a fiók- és
csatlakozási adatokat, a rangokat, a moderációs összesítőt (aktív figyelmeztetések, a következő lépcső, az ügyek
száma típusonként, a legutóbbi ügyek és jegyzet) és az aktivitást (szint, üzenetek, hangidő, kredit, ticketek).

Alatta gombok: **Figyelmeztetés, Timeout / Timeout feloldása, Kirúgás, Kitiltás / Kitiltás feloldása, Jegyzet,
Előzmények, Figyelmeztetések, Frissítés.** A gombok űrlapot nyitnak (indok, időtartam, üzenettörlés), a lépés után a
panel frissül és felül mutatja az eredményt. Amihez az adminisztrátornak nincs szintje, az a gomb ki van szürkítve.

## Figyelmeztetési lépcsők

A következmény mindig az új figyelmeztetés utáni aktív figyelmeztetések számától függ:

| Aktív | Következmény | A figyelmeztetés lejár |
|---|---|---|
| 1 | 1 óra timeout | 2 hónap |
| 2 | 8 óra timeout | 3 hónap |
| 3 | 1 nap timeout | 4 hónap |
| 4 | végleges kitiltás | – (az ügyek lezárulnak) |

2026-12-03 óta négy lépcső van (korábban kilenc: 1. nincs következmény, … 9. kitiltás); a már kiadott figyelmeztetések a
kiadáskori lejáratukkal maradnak, de a számuk az új lépcsők szerint számít.

Ha a tagon már fut egy hosszabb timeout, a lépcső nem rövidíti le. A táblázat a
`src/services/moderationService.js` `WARN_POLICY` tömbjében van; kamu adatos próbája: `node scripts/moderation-test/warn-policy.js`.

**A 4. figyelmeztetés kitiltása:** ha a figyelmeztetést Próbaidős Admin adta ki, a kitiltás nem megy végbe azonnal. A tag
addig a 3. lépcső szerinti (1 napos) timeoutot kapja, a kitiltást pedig egy admin hagyja jóvá a biztonsági csatornában
(részletek: `docs/biztonsagi-vedelem.md`). Admin vagy magasabb szint esetén a kitiltás automatikus.

## Napló

- figyelmeztetés, figyelmeztetés-törlés, jegyzet, kredit, XP, felfüggesztés-feloldás: saját admin-naplókártya;
- timeout, kirúgás, kitiltás, feloldások: a Discord-eseményből készülő kártya, végrehajtóként az adminisztrátorral;
- üzenettörlés: egy összesítő bejegyzés; nyereményjáték: a nyereményjáték-napló;
- csatornazárolás és lassítás: a csatornamódosítás kártyája, az indokban az adminisztrátor nevével.

Alapból minden a közös naplócsatornába (`LOG_CHANNEL_ID`) megy, kivéve a be- és kilépéseket: a szerverre való
be-/kilépés, a hangcsatornák ki-be lépegetése és az ideiglenes szobák megnyitása/bezárása a #be-ki csatornába
(`MEMBER_LOG_CHANNEL_ID`). Az admin-bejegyzések külön csatornába is irányíthatók az
`ADMIN_COMMAND_LOG_CHANNEL_ID` beállítással. Ha egy külön csatorna nem elérhető, a bejegyzés a közös
naplócsatornába kerül.

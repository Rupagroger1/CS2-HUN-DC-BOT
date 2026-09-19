# Jelentés — I. fázis: hibakeresés és javítás

**Dátum:** 2026-09-18 – 2026-09-19
**Módszer:** teljes kódbázis-átvizsgálás (5 párhuzamos felderítő menet + saját, kézi átolvasás az `index.js` és `database.js` gerincfájlokon), a talált hibák kijavítása 31 különálló, tematikus git commitban, majd a teljes `src/` fa telepítése és a bot újraindítása a Cybrancee produkciós szerveren, a naplók/diagnosztika ellenőrzésével.
**Érintett fájlok:** 39 forrásfájl + `.env.example`.
**Élesben tesztelve:** igen — a javított kód fut a produkciós szerveren, a bot tisztán elindult (21 parancs, 260 sikeres DB lekérdezés, 0 hiba, 0 diagnosztikai figyelmeztetés az újraindítás óta).

Helyi éles bot futtatását szándékosan elkerültem: ugyanazzal a Discord tokennel és MySQL adatbázissal futott volna, mint a produkciós példány, ami dupla eseményfeldolgozást (pl. dupla XP, dupla nyereményjáték-sorsolás) okozhatott volna. Minden fájlt `node -c`-vel szintaktikailag, és `require()`-rel betöltési szinten leteszteltem, majd a végleges ellenőrzést az éles újraindítás és a `runtime-state.json` diagnosztika adta.

---

## 1. Kritikus biztonsági és adatintegritási hibák

### 1.1 Cross-guild adatszivárgás — `nyeremenyjatek-jelentkezok.js`
Az azonosító alapján történő lekérdezés (`getGiveawayById`) nem ellenőrizte, hogy a nyereményjáték a jelenlegi szerverhez tartozik-e. A `giveaways.id` egy globális, sorosan növekvő azonosító — ha a bot valaha több szerveren futna, bármelyik szerver admin parancsnoka meg tudta volna nézni/exportálni egy **másik szerver** nyereményjátékának összes jelentkezőjét (Discord user ID-k + csatlakozási időbélyeg), egyszerű ID-találgatással. A testvérparancs (`nyeremenyjatek-ujrasorsol.js`) már korábban is védett ez ellen. *(commit `406b6c3`)*

### 1.2 Dupla-kattintás versenyhelyzetek a gazdasági parancsokban — `blackjack.js`, `coinflip.js`, `slot.js`
Mindhárom parancs gombkezelője csak egy `ended`/`finished`/`spinning` jelzőt ellenőrzött **szinkron módon**, de a tényleges tétlevonás (`removeCredits`) `await` mögött történt. Két gyors kattintás ugyanarra a gombra (pl. „Duplázok”, „Indítás”, „PÖRGETÉS”) mindkét esemény-feldolgozást átengedhette az ellenőrzésen, mielőtt az első `removeCredits` lefutott volna — **dupla tétlevonást** okozva egyetlen logikai körre. Mindhárom helyen szinkron `processingAction`/foglalás-jelző zárja most a rést, még az első `await` előtt beállítva. *(commitek `e95aa2f`, `58b2811`, `6fd3335`)*

### 1.3 Elnyelt kifizetési hibák, hamis sikerüzenettel
Több helyen a kredit-jóváírás (`addCredits`) hibáját csendben elnyelte a kód (`.catch(() => {})`), miközben a felhasználónak *mindig* azt mutatta, mintha a kifizetés sikerült volna:
- **blackjack.js / coinflip.js / slot.js**: nyeremény-kifizetés hiba esetén a játékos ténylegesen elveszíthette a tétjét úgy, hogy sem ő, sem senki más nem szerzett tudomást róla. `coinflip.js`-ben a hívás emellett **egyáltalán nem is volt** `.catch()`-csel védve — hiba esetén a teljes gombkezelő elszállt, a kör „feldobás folyamatban” állapotban ragadt.
- **vipReward.js**: a VIP szerep kiosztásának hibáját eldobtuk, utána mégis elküldtük a „megkaptad a VIP rangot” gratuláló üzenetet.
- **levelUpNotification.js**: a szintlépési kredit jutalom jóváírásának hibáját eldobtuk, az embed viszont mindig azt írta, hogy a jutalom jóváírásra került.

Mindegyik helyen most már követjük a művelet tényleges kimenetelét, logoljuk a hibát, és a felhasználó felé is jelezzük, ha valami nem sikerült, ahelyett hogy hamis sikert mutatnánk. *(commitek `e95aa2f`, `58b2811`, `6fd3335`, `0e5ba73`)*

### 1.4 Versenyhelyzet a warn-számlálásban — `moderationService.js`
`createWarnCase` a beszúrás előtt olvasta ki az aktív warnok számát, zárolás nélkül. Két közel egyidejű warn (két admin, vagy dupla kattintás) ugyanazt a warn-számot olvashatta ki, és ugyanazt az eszkalációs szintet (rövidebb timeout-ot) kaphatta — a második, valójában súlyosabb warn gyengébb büntetést kapott volna a kelleténél. Új, guildId:userId szerinti sorbaállítás zárja a rést. *(commit `3e0a15c`)*

### 1.5 Ticket-létrehozási hibák — `ticketManager.js`
- **Árva ticket-csatorna:** ha a csatorna/DB-rekord létrehozása után a névfrissítés, üdvözlő üzenet vagy log esemény bármelyike hibázott, a teljes függvény `null`-t adott vissza — a felhasználó azt az üzenetet kapta, hogy a létrehozás sikertelen volt, miközben egy valódi, de üdvözlő üzenet/bezárás gomb nélküli, nyitott ticket maradt utána, ami a `maxOpenTicketsPerUser` limit miatt örökre blokkolta az újrapróbálkozást.
- **Létrehozási verseny:** a nyitott ticket / limit ellenőrzés és a tényleges létrehozás között nem volt zárolás — két közel egyidejű modal-beküldés két nyitott ticketet hozhatott létre egy felhasználónak, megkerülve a limitet.
- **Néma hibák:** a ticket log esemény és a transcript (archívum) küldési hibái nyom nélkül tűntek el; egy sikertelen transcript-melléklet-küldés a teljes beszélgetés-bizonyítékot elveszíthette.

Mindhárom probléma javítva: a lépések külön védettek és mindig a valós eredményt adják vissza, a létrehozás guildId:userId szerint sorba állítva, minden hibaág logolva. *(commit `3317739`)*

### 1.6 Versenyhelyzet a meghívó-cache-ben — `inviteTracker.js`
A meghívó létrehozás/törlés eseményei a tagbelépés-feldolgozástól függetlenül, közvetlenül módosították a cache-t. Ha egy meghívó törlése/létrehozása pont akkor történt, amikor egy tagbelépés-keresés lassú Discord API hívásra várt, a belépés-keresés később megérkező, már elavult állapota csendben felülírhatta a közben történt meghívó-változást — hibás meghívó-forrás attribúciót okozva. Minden guild-cache-mutáció most egyetlen, guild szerinti sorban fut. *(commit `0988b8f`)*

### 1.7 Hiányzó staff-parancs a kredit kézi módosítására — `admin.js` / `penzmod.js`
A `penzmod.js` (`/kredit` — admin kredit hozzáadás/levonás) `legacyAdmin: true` jelzővel rendelkezett, de **nem volt felvéve** az `/admin` delegált alparancsai közé — így a staffnak jelenleg **egyáltalán nem volt működő parancsa** egy felhasználó egyenlegének kézi korrigálására. Most `/admin kredit` néven elérhető. *(commit `614791e`)*

---

## 2. Egyéb hibás/hiányzó hibakezelés

| Fájl | Probléma | Javítás |
|---|---|---|
| `cs2NewsService.js` | A review-csatornára küldés hibája a teljes `postNewsItem()`-et elszállította, *mielőtt* a hír „látottnak” jelölése megtörtént volna → a következő poll ciklus újra publikálta ugyanazt a hírt. | Saját try/catch a review-küldésen, a publikus közzététel állapota mindig konzisztens marad. *(`49a94c3`)* |
| `logManager.js` | `channel.deleted` ellenőrzés — ez a property discord.js v14-ben már nem létezik (mindig `undefined`), így egy törölt log-csatorna cache-bejegyzése **örökre** beragadt, a teljes naplózási csatorna némán leállt. | A client saját, hiteles csatorna-cache-ében ellenőrizzük a tagságot; küldési hiba esetén is töröljük a cache bejegyzést. *(`e402559`)* |
| `tempvoice.js` | A helyi `withTimeout()` időtúllépéskor `resolve`-olt `undefined`-del *dobás helyett* — a `beallit` alparancs ezután `undefined.lobbyChannelId`-t próbált olvasni. | Lecserélve a közös, helyesen dobó `services/asyncUtils` implementációra. *(`26358cd`)* |
| `tempvoice.js` | A `torol` alparancs guild-szűrés nélkül törölt minden konfigurációt (a `status` már szűrt). | Guild szerinti szűrés hozzáadva. *(`26358cd`)* |
| `commandAccess.js` | A jogosultsághiány-üzenet **nyilvánosan**, a csatornába ment, feleslegesen megmutatva mindenkinek, hogy valaki egy tiltott admin parancsot próbált. | `MessageFlags.Ephemeral`. *(`93706ee`)* |
| `steam.js` | `fetchPlayerBans` volt az egyetlen ág egy `Promise.all`-ban catch nélkül — egy átmeneti hiba a (nem kritikus) ban-lekérdezésen az egész statisztika-lekérést elszalasztotta. | `.catch(() => null)` hozzáadva, konzisztensen a testvér-hívásokkal. *(`7a0d39f`)* |
| `kredit-kuldes.js` | A hibaágban mindig egy generikus szöveget mutattunk, elnyelve a `transferCredits()` saját, konkrét (napi limit, elégtelen egyenleg) üzeneteit. | Az eredeti hibaüzenetet mutatjuk. *(`7a0d39f`)* |
| `addxp.js` | A DB-hívások nem voltak try/catch-csel védve. | Try/catch + specifikus hibaüzenet. *(`7a0d39f`)* |
| `raktar.js` | Az eladási hibaág második `comp.update()` hívása nem volt védve — ha ez is elhasalt, egy félrevezető „Időkorlát” üzenet jelent meg egy valójában nem időkapcsolatos hiba helyett; sehol nem volt `console.error`. | Mindkét hibaág saját catch-csel és logolással. *(`a3cc1cb`)* |

---

## 3. Hardcode-olt értékek → `.env`

- **VIP ideiglenes hangcsatorna** (`index.js`): a második (VIP) temp-voice lobby csatorna/kategória ID-je, név-prefixe és létszámkorlátja hardcode-olva volt, szemben az első lobbyval. Új `TEMP_VOICE_VIP_*` env változók (ugyanazokkal az alapértelmezett értékekkel, tehát a viselkedés változatlan). *(`f727cbe`)*
- **`shopService.js` VIP_ROLE_ID**: hardcode-olva volt, míg a `vipReward.js` már env-ből olvasta — ha valaki csak az env változót állítja át, a bolt és a szintlépési jutalom más-más szerepet osztott volna ki. Most mindkettő env-ből jön. *(`c5c89f2`)*
- **`faceit.js` REQUEST_TIMEOUT_MS**: egyetlen hardcode-olt szám volt, míg a fájl többi időzítése mind env-ből jött. Új `FACEIT_REQUEST_TIMEOUT_MS`. *(`42139f3`)*
- **`tempvoice.js` VIP_LOBBY_ID**: az első pont változása után ez is env-ből olvas. *(`26358cd`)*

---

## 4. Holt kód

- **`blackjack.js`**: `runLiveDealAnimation()` egy azonnal visszatérő no-op stub volt, két helyen is meghívva felesleges lezárás-építéssel együtt.
- **`rankCard.js`**: `renderGuildBadge()` (sosem hívott, saját kapcsolója mindig `null`), `renderStatsPanelBackdrop()` és `renderAvatarBackdrop()` (üres stubok) törölve.
- **`faceit.js`**: `buildRecentResultString()` sehonnan nem hívott, és emellett törött is volt (mindkét ága ugyanazt a karaktert adta vissza).
- **`cs2NewsService.js`**: `splitStructuredContent()` és `formatDescription()` (~70 sor) — egyik sem volt hívva sehonnan.
- **`lootbox.js`**: egy tautologikus ellenőrzés (`ownerId !== interaction.user.id`), ami a fölötte lévő ellenőrzés miatt sosem lehetett igaz.
- **`cs2-frissites-teszt.js`**: helyi `withTimeout()` duplikálta a közös `services/asyncUtils` implementációt.

---

## 5. Helyesírás — ékezetek és mojibake

A talált és javított hibás/hiányzó ékezetek jelentős része **rendszerszintű** volt: egy-egy fájl gyakorlatilag *összes* felhasználói szövege ékezetek nélkül volt írva (nem elszórt elgépelések). Ez arra utal, hogy ezek a fájlok valamikor egy nem UTF-8-barát szerkesztőn/környezeten mentek át.

**A legsúlyosabb eset:** `src/cs2NewsGlossary.json` — a CS2 patch note hírek automatikus magyarítására használt szógyűjtemény **mind a 46 bejegyzése** dupla-kódolt UTF-8 „mojibake” volt (pl. `frissÃ­tÃ©s` a `frissítés` helyett, `JÃ¡tÃ©kmenet` a `Játékmenet` helyett). Ezt a cs2NewsService használja minden egyes CS2-hír fordításánál — a hiba minden alkalommal értelmezhetetlen karakterszemetet szúrt volna a **publikus hírfolyamba**. Programmatikusan visszafejtve (a szöveget Windows-1252-ként újrakódolva, majd UTF-8-ként visszadekódolva) és `JSON.parse`-szal ellenőrizve, hogy az eredmény érvényes és helyes. *(`3a63ab1`)*

**Teljesen újraírt fájlok** (szinte minden felhasználói szöveg javítva):
- `szerver-info.js` — publikus, gyakran használt embed. *(`894adef`)*
- `shopService.js` — VIP bolt összes visszajelzése. *(`c5c89f2`)*
- `felfuggesztes-felold.js`, `kredit-info.js`. *(`ca194d2`)*
- A heti XP toplista **képbe égetett** szövege (`weeklyXpHighlightsService.js`) — ez minden héten kimegy a szerverre, magas láthatósággal. *(`e4ac962`)*

**Egyéb javított helyek:** `cs2NewsService.js` review-embed és hibaüzenetei, `crateService.js` (2 mojibake + 2 ékezet-hiányos log), `teammateSearchRouter.js` (audit-log indok), `raktar.js` (select menü placeholder, láda-címke, üres raktár üzenet), `nyeremenyjatek-ujrasorsol.js` (egy inkonzisztens fallback-szöveg), `database.js`, `index.js`, `runtimeState.js`, `databaseBackupService.js`, `leveling.js`, `translate.js` (belső hiba-/diagnosztikai üzenetek), `asyncUtils.js` (`Muvelet` → `Művelet`).

Külön ellenőriztem és **szándékosan nem nyúltam** a parancsnevekhez (`setName`/`setNameLocalization`) — a Discord slash parancsnevek nem tartalmazhatnak ékezetes karaktert, úgyhogy az olyan minták, mint `nyeremenyjatek-uj` vagy `felfuggesztes-felold`, helyesen maradtak ékezet nélkül.

---

## 6. Egyéb versenyhelyzet-javítás

- **`registerLogEvents.js`**: a `memberRoleState` cache kizárólag `member.id`-vel volt kulcsolva, guild nélkül. Jelenleg egytenant a bot, így nincs élő hatása, de ha valaha több szerveren futna, ugyanaz a Discord user ID két szerveren keresztezhette volna egymás cache-bejegyzését. Kulcs mostantól `guildId:memberId`. *(`a2e12a6`)*
- **`weeklyXpHighlightsService.js`**: `getCachedImage()` egy sikertelen avatar-letöltést is **örökre** elmentett a cache-be `null`-ként — egyetlen átmeneti hálózati hiba azt eredményezte, hogy az adott felhasználó avatarja minden **következő heti** toplistán üresen jelent meg, a folyamat teljes futása alatt. Sikertelen letöltés után most töröljük a bejegyzést, a következő hívás újrapróbál. *(`e4ac962`)*

---

## 7. Amit megvizsgáltam, de NEM változtattam — indoklással

Néhány ügynök-jelentésben szereplő találatot ellenőriztem, de tudatosan otthagytam, mert a javítás kockázata nagyobb lett volna, mint a haszna, vagy mert a mélyebb ellenőrzés kiderítette, hogy nem valós probléma:

- **`admin.js` / `felfuggesztes-felold.js` / `resetxp.js` — hiányzó `setDefaultMemberPermissions`:** Ez a három parancs (illetve az `/admin` alparancsai) egyedi Discord-szerepeken (FőAdmin/Admin/Próbaidős Admin) alapuló, saját jogosultság-ellenőrzést használ (`commandAccess.js`), **nem** feltétlenül esik egybe azzal, hogy a szereptulajdonosoknak van-e Discord-szintű „Administrator” jogosultsága is. Az `/admin` legalacsonyabb szintje (Próbaidős Admin) sok mindennapi alparancsot (pl. `torles`, `addxp`, `warn`) fed le. Ha a `setDefaultMemberPermissions(Administrator)`-t ráteszem a top-level `/admin`-ra, és a Próbaidős Admin szerep a szerveren *nem* rendelkezik valódi Discord Administrator joggal, a próbaidős staff **teljesen kizáródna** az `/admin` parancsból — ezt innen, kód alapján nem tudtam biztonságosan ellenőrizni. A futásidejű ellenőrzés (`ensureSubcommandAccess`) már most is korrektul zár, ez csak egy UI-szintű, kozmetikai réteg lenne. **Javaslat:** vagy ellenőrizd a szerver Discord-szerepbeállításait (van-e Administrator a Próbaidős Admin szerepen), vagy állítsd be a parancs-jogosultságokat közvetlenül a Discord szerver Integrations menüjében (ez a hivatalosan ajánlott, kódváltoztatás nélküli út).
- **`tempVoiceManager.js` „lockChannel” — feltételes `permissionOverwrites.edit`:** az egyik ügynök-jelentés egy ilyen hibát írt le, de a jelenlegi kódban a `choice === 'lock'`/`'unlock'` ág **feltétel nélkül** hívja az `.edit()`-et, amíg az `@everyone` szerep létezik — nem találtam a leírt mintát („csak akkor hív, ha `overwrites` létezik”) sehol a fájlban. Valószínűleg egy pontatlan/elavult megfigyelés volt; nem változtattam.
- **`admin.js` — `timeout`/`kirugas`/`kitiltas` hiányzó saját try/catch:** a `warn` ághoz képest ez a három kézi moderációs alparancs nem véd saját try/catch-csel, de az index.js globális dispatcher hibafogója **már most is** lekezeli és egy generikus magyar hibaüzenetet küld — tehát nem összeomlás- vagy unhandled-rejection kockázat, csak kevésbé specifikus hibaüzenet. Alacsony prioritásúnak ítéltem a sokkal nagyobb, valódi hibákhoz képest, nem nyúltam hozzá.
- **`shop.js` „confirm” gomb — hiányzó debounce:** a UI rétegen nincs re-entrancy védelem, DE a `shopService.purchaseVip()` saját `purchaseLocks` Set-je már véd egy adott felhasználó egyidejű vásárlásai ellen (a második próbálkozás egy „már folyamatban van” hibát kap) — ellenőriztem, ez a védelem tényleg működik, dupla terhelés nem lehetséges. Nem valós hiba.
- **`weeklyXpHighlightsService.js` — `tick()` a `runSafe()` mutex megkerülésével:** az egyik jelentés ezt lehetséges kockázatként írta le, ha valaha közvetlenül hívnák a `tick()`-et egy admin parancsból. Végigkerestem a teljes kódbázist: **jelenleg sehonnan nem hívják** közvetlenül, csak a `runSafe()`-en keresztül — jelenleg nem kihasználható, nem változtattam.
- **`rankCard.js` — ~1000 soros holt témaépítő kód:** 7 kézzel írt és 50 procedurálisan generált háttértéma épül fel a modul betöltésekor, amit a fájl végén két sor (`.length = 0` + `push(MODERN_BACKGROUND_THEME)`) azonnal felülír egyetlen témára — a szint-alapú témaváltás funkció így teljesen inaktív. A nyilvánvalóan holt kódot (3 kis függvény) töröltem, de magát a nagy témaépítő blokkot **szándékosan nem** — ennek eltávolítása vagy a szint-alapú témaváltás visszaállítása látható viselkedést érintene (minden rangkártya kinézete változna), ami túlmutat egy hibajavító körön, és a teljes témarendszer alapos átvizsgálását igényelné a biztonságos módosításhoz.
- **`lfgManager.js` (~15 hardcode-olt szerep/csatorna ID) és `teammateSearchRouter.js` (4 szerep/csatorna ID):** ezek konfigurálhatóvá tétele (env vagy JSON-fájl, a `commandAccess.js`/`adminRoles.json` mintájára) nagyobb strukturális változás lenne, nem egyszerű bugfix — a következő körre javaslom.

---

## 8. Mi működik, de érdemes átgondolni a következő körben

1. **Hang XP versenyhelyzet** (`voiceTracker.js` + `leveling.js` `applyVoiceExperienceBatch`): az esemény-vezérelt (`handleVoiceStateUpdate`) és az időzítő-vezérelt (`processTick`) útvonal között nincs zárolás, és a batch-frissítés `SELECT` majd abszolút érték `UPDATE`-tel dolgozik `SET col = col + ?` helyett — átfedő ablakban dupla XP-t vagy elveszett voice-secondöket okozhat. Ez a legmélyebb, legkockázatosabb talált probléma: a teljes hang-XP gazdaság középpontjában van, és egy hibás javítás rosszabb lenne, mint a jelenlegi (ritkán jelentkező) hiba. Éles voice-session-teszt nélkül nem mertem hozzányúlni ebben a körben.
2. **`admin.js` `setDefaultMemberPermissions`** — lásd 7. pont; a Discord szerver-oldali szerep/jogosultság beállítások ellenőrzése után biztonságosan hozzáadható.
3. **`lfgManager.js` / `teammateSearchRouter.js` hardcode-olt ID-k** — konfigurálhatóvá tétel a következő körben.
4. **`rankCard.js` téma-rendszer** — döntés kell: visszaállítani a szint-alapú témaváltást (viselkedés-változás, terméktulajdonosi döntés), vagy formálisan törölni a holt generáló kódot és csak az egy aktív témát megtartani (tiszta cleanup, nulla viselkedés-változás).
5. **`admin.js` `timeout`/`kirugas`/`kitiltas`** — saját try/catch hozzáadása specifikusabb hibaüzenetekért (kozmetikai, nem kritikus).

---

## 9. Miért ezeket a megoldásokat választottam (röviden)

- **Versenyhelyzeteknél** mindenhol a kódbázisban már bevált, guildId(:userId) szerinti promise-lánc-alapú sorbaállítást másoltam (`index.js` `runInviteModerationSerial` mintája) ahelyett, hogy új zárolási mechanizmust vezettem volna be — kevesebb új fogalom, konzisztens a kódbázis stílusával.
- **Elnyelt hibáknál** a minimális, biztonságos beavatkozást választottam: logolás + a felhasználó felé is jelzés hiba esetén, ahelyett hogy a teljes gazdasági logikát (pl. blackjack/coinflip) átírtam volna a tranzakciós `economy.js` helperekre — ez utóbbi jelentősen nagyobb, kockázatosabb refaktor lett volna a „ne vezess be új funkciót” elv mellett.
- **Holt kódnál** csak a *bizonyítottan* és *biztonságosan* eltávolítható részeket töröltem (sehonnan nem hívott függvények); ahol a holt kód eltávolítása látható viselkedést változtatott volna (rankCard témák), inkább dokumentáltam és a következő körre hagytam.
- **Mojibake-nél** programmatikus, ellenőrizhető visszafejtést használtam (nem kézi átírást) — 46 bejegyzésnél a kézi javítás hibalehetőséget hordozott volna, a script + `JSON.parse` validáció garantálja a pontosságot.

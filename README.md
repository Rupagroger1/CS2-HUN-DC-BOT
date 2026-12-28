# CS2 HUN Discord-bot

A CS2 HUN Discord-szerver saját botja és a hozzá tartozó weboldal (cs2hun.hu). Ez a leírás azt mutatja meg, **mit tud a
bot, hogyan kerül élesbe egy változás, mit tegyél, ha baj van, és hol mi található** – programozói tudás nélkül is.

---

## Mit tud a bot

| Terület | Parancsok | Röviden |
| --- | --- | --- |
| Szintek és statisztika | `/profil` (szint, helyezés és kredit egy kártyán), `/toplista` (szint, kredit, 1v1, meghívó és event toplista; kötelező kategória), `/szerver` (aktivitás, csúcsok, CS2 szerver, adatlap), `/event`, `/stat`, `/invites` | Chat- és hangszint, SZINT-rangok, toplisták, szerverstatisztika, CS2/FACEIT-statisztika, meghívók |
| Kredit és játékok | `/kredit-küldés`, `/bolt`, `/láda-nyitás` (a raktárral), `/nyerőgép`, `/aknamező`, `/crash`, `/reflex`, `/skinkvíz`, `/rulett`, `/blackjack`, `/rablás` | Szerverpénz aktivitásért, bolt (témák, boosterek, díszek), kaszinó, ládák és raktár, rablás |
| Közösség | `/csapattárs`, `/kihívás`, `/párosítás`, `/ár`, `/avatár`, `/help`, `/támogatás` | Csapatkereső, 1v1 kihívás kreditre a közösségi szerveren, Discord–Steam összekötés Steam-belépéssel, Steam-árak, profilkép, súgó (a weboldalra visz), támogatás |
| Adminisztráció | `/admin`, `/nyereményjáték` | Moderálás, figyelmeztetések, taginfó, csatornaeszközök, nyereményjáték, korrekciók, parancshasználat, ping (csak adminoknak); nyereményjáték indítása (`/nyereményjáték`) a Támogatóknak is, más szobába csak adminként |

A háttérben is dolgozik: ideiglenes hangszobák, ticketrendszer, rangválasztó, szintezés, CS2-hírek magyarul,
naplózás a #log csatornába, és többrétegű védelem (csalók, raid, „nuke”, spam, idegen meghívók).
A parancsok részletes leírása a weboldalon van: cs2hun.hu/parancsok. 2026-11-18-án a használati adatok alapján
(`/admin parancshasználat`) a hasonlót mutató parancsok összevonódtak, a szinte sosem használtak (`/pug`, `/fej-vagy-írás`)
megszűntek, a `/ping` az `/admin` alá került. Az `/1v1` is megszűnt (a tulajdonos kérésére): az aréna
állapota, toplistája és a profilok a Discord-kártyán és a cs2hun.hu/1v1 oldalon látszanak.

---

## Hogyan kerül élesbe egy változás

A bot a **Cybrancee** szerveren fut, a kódja a **GitHubon**, az `audit` ágon van. Egy változás útja:

1. A módosítás egy saját ágon készül, és minden próba lefut rajta (lásd lent: *Próbák*).
2. PR (változáscsomag) nyílik az `audit` ágba; a GitHub újra lefuttatja a próbákat.
3. Beolvasztás után a **„Deploy to Cybrancee”** munkafolyamat magától feltölti a fájlokat, újraindítja a botot, és
   **megvárja, hogy tényleg elinduljon**. Ha nem indul el, a futás piros lesz, és a GitHub e-mailt küld.

**Fájlt kézzel (panel fájlkezelő, SFTP) vagy egy gépen lévő mappából feltölteni tilos.** 2026. október 19-én egy régi
másolat így került fel, és a bot nem indult el. Azóta a telepítés minden alkalommal ellenőrzi a szerver fájljait, 6 óránként
pedig egy külön ellenőrzés is lefut, és ha valami eltér a GitHubtól, visszaállítja. Részletek: [docs/deploy-cybrancee.md](docs/deploy-cybrancee.md).

A weboldal ugyanígy, magától frissül, ha a `website/` mappa változik ([website/README.md](website/README.md)).

---

## Ha baj van

| Mit látsz | Mit jelent | Mit tegyél |
| --- | --- | --- |
| A konzolon: `⚠️ FIGYELEM: a szerver fájljai nem egyeznek…` | A szerverre a GitHubot megkerülve került fájl. | GitHub → Actions → **Deploy to Cybrancee** → Run workflow, `full` bepipálva. |
| A konzolon: `Adatbázis: betelt a MySQL-szerver tárhelye…` | A Cybrancee adatbázis-szerverén elfogyott a hely. | Írj a Cybrancee ügyfélszolgálatának. A bot közben tovább próbálkozik. |
| A konzolon: `Adatbázis: a MySQL-szerver … óta akadozik / nem érhető el` | A tárhely adatbázisa lassú vagy nem válaszol. | Általában magától rendbe jön („helyreállt” sor jelzi). Ha órákig tart, szólj a Cybrancee-nek. |
| Piros **Deploy to Cybrancee** futás | A telepítés vagy a bot indulása nem sikerült. | Nyisd meg a futást: az összefoglaló kiírja az okát. |
| Piros **Szerver-ellenőrzés** futás | Valaki/valami közvetlenül módosította a szerver fájljait; a futás már kijavította. | Nézd meg a panel **Activity** fülén, ki és mikor módosított. |
| A bot nem válaszol | Leállt vagy újraindul. | Panel → Console. Újraindítás a panelen; ha nem indul, futtasd a telepítést `full` bepipálva. |

---

## A mappák térképe

| Mappa / fájl | Mi van benne |
| --- | --- |
| `src/` | **A bot kódja** (részletesen lent). Csak ez kerül fel a szerverre. |
| `website/` | A cs2hun.hu weboldal ([website/README.md](website/README.md)). |
| `scripts/` | Próbák (tesztek) és egyszeri eszközök (képek előállítása, AutoMod-beállítás, 6000-es bejelentés). |
| `docs/` | Leírások (lent a listájuk). |
| `assets/` | A bot képei és betűkészletei (logó, nyerőgép-szimbólumok, szabályzat). A bot által küldött panelfejlécek a `src/assets/` alatt vannak, mert csak a `src/` kerül fel a szerverre. Az arculat: [docs/arculat.md](docs/arculat.md). |
| `data/` | Kezdő adatok (ládák tartalma, ideiglenes szobák alapbeállítása, az adatbázis tanúsítványa). A szerveren lévő `data/` mappát (mentések, állapot) a telepítés sosem írja felül. |
| `.github/` | Az automatikus munkafolyamatok: telepítés, szerver-ellenőrzés, próbák, `.env`-szerkesztés, weboldal. |
| `.env.example` | **Az összes beállítás magyarázattal.** Az igazi `.env` (titkokkal) csak a szerveren van. |
| `CLAUDE.md` | A munkaszabályok (a Claude ezek szerint dolgozik). |
| `package.json` | A bot csomagjai és parancsai (`npm start`, `npm test`). |

### `src/` – a bot kódja témák szerint

**Indítás és alapok**
- `index.js` – a bot indítása és az események szétosztása (üzenet, gomb, belépés…) a megfelelő részekhez.
- `database.js` – az adatbázis (MySQL a szerveren, SQLite a próbáknál): kapcsolat, táblák, hibák összesítése. Próba:
  `scripts/database-test/mysql.js`.
- `services/homeGuild.js` – a bot csak a saját szerverét szolgálja ki; `services/staleComponents.js` – érthető válasz az
  újraindulás előtti üzenetek gombjaira.
- `services/botConfig.js` – a beállítások beolvasása a `.env`-ből.
- `services/deployIntegrity.js` – induláskor ellenőrzi, hogy a szerver fájljai a GitHubról telepített változattal egyeznek-e.

**Parancsok** – `commands/`: minden fájl egy perjeles parancs (pl. `commands/profil.js` = `/profil`). Az `/admin` részei az `admin/` mappában vannak.

**Szintrendszer**
- `leveling.js` (XP és szintek az adatbázisban), `progression.js` (a szintgörbe és a jutalmak), `voiceTracker.js` (hang-XP).
- `services/levelRoles.js` (SZINT-rangok), `levelUpNotification.js` és `levelUpCard.js` (szintlépési jutalom; az üzenet alapból kikapcsolva),
  `weeklyXpHighlightsService.js` (heti összefoglaló), `vipReward.js` (a régi 25/25-ös VIP-jutalom, alapból kikapcsolva),
  `vipWelcome.js` (a VIP mint támogatói köszönet: üzenet a rang megkapásakor, Steam-kötés).
- `services/seasonDecor.js`: téli-karácsonyi hangulat nov. 15. – jan. 6. (a weboldallal és a CS2 szerverrel azonos
  napokon): évszakos állapotszöveg, és minden képes kártyán letisztult téli réteg – jégkék fényvonal és dér a kártya
  tetején, egy nagy jégkristály vízjelként, finom hóesés, piros–jégkék ünnepi fény, a szerverinfó ikonján jégkék gyűrű;
  a megvásárolt kártyatémát nem díszíti
  (`SEASON_THEME`; próba: `scripts/season-test/season.js`).

**Kártyák (képek)**
- Egy képi család (a toplista stílusa): közös hangulatos háttér, üvegpanelek, derengő cím, Saira számok.
- `rankCard.js` (`/profil` kártya, témák), `services/leaderboardCard.js` (toplisták), `cardWidgets.js` (közös elemek),
  `flatCard.js` (az adatgazdag kártyák alapja: `activityCard.js`, `serverInfoCard.js`, `crateCard.js`), `slotCard.js`, `blackjackCard.js` (a `/blackjack` asztala),
  `cardAccent.js` (saját kiemelőszín).

**Kredit, bolt, játékok**
- `services/economy.js` (egyenlegek, kaszinó, raktár), `stakeLedger.js` (a játékokban bent lévő tétek: újraindulás után
  visszajárnak), `creditAllocator.js` (óránkénti kreditosztás),
  `crateService.js` (ládák), `slotGame.js` (nyerőgép szabályai).
- Bolt: `activeEffects.js` és `activeEffectShop.js` (boosterek), `cardThemeShop.js` (témák), `avatarDecoShop.js` (díszek),
  `cardEditor.js` és `cardEditorRelay.js` (rangkártya-szerkesztő a weboldalon).

**Csapatkereső**
- `services/lfgManager.js` (a csapatkereső motorja), `lfgCard.js`, `lfgViews.js`, `lfgModes.js`, `lfgRanks.js`, `lfgTime.js`,
  `lfgText.js`, `lfgRouting.js`, `lfgRoleLock.js`, `lfgAutoMod.js`, `rolePingLedger.js`, `teammateSearchRouter.js`, `teammateSearchNotices.js`.
  Leírás: [docs/csapatkereso.md](docs/csapatkereso.md).

**Közösségi 1v1 szerver**
- `services/arenaServer.js` (a szerver figyelése, állapotkártya, a weboldal 1v1 oldalának adata), `a2sQuery.js` (a CS2
  szerver lekérdezése), `arenaLogReceiver.js` (a játékszerver naplójának fogadása a bot portján), `arenaLog.js` (a
  párbajok kiszűrése a naplóból), `arenaRatings.js` (ELO, toplista, profil, a 90 napnál régebbi párbajok törlése). Leírás és a játékszerver beállítása:
  [docs/1v1-szerver.md](docs/1v1-szerver.md). A játékszerver (Cybrancee „CSGO 2”) pluginjai a **Game server (Cybrancee)**
  munkafolyamattal telepíthetők (GitHub → Actions).

**Közösségi rendszerek**
- `tempVoiceManager.js` (ideiglenes hangszobák), `ticketManager.js`, `tickets.js` és `services/ticketArchive.js` (ticketek,
  a lezártak átirata és csatolmányai), `services/serverAudit.js` (`/admin csatorna átvizsgálás`),
  `giveawayManager.js` és `giveaways.js` (nyereményjáték), `services/selfRoles.js` (rangválasztó), `rulesMessages.js` (szabályzat).

**Naplózás (#log)**
- `services/logManager.js` (kézbesítés), `logCards.js` és `logCardKit.js` (a bejegyzések kinézete), `registerLogEvents.js`
  (mit naplózunk), `memberLogEvents.js`, `memberLogCard.js`, `memberLifecycle.js` (be- és kilépések), `auditArchive.js`
  (tartós napló az adatbázisban), `commandUsageLog.js` (parancshasználat: `/admin parancshasználat`, és a telepítési napló végén).

**Védelem** – leírás: [docs/biztonsagi-vedelem.md](docs/biztonsagi-vedelem.md)
- `services/securityGuard.js` (csalók, feltört fiókok, NSFW), `raidGuard.js` (tömeges belépés), `nukeGuard.js` (szerverszétverés,
  admin-aktivitás), `spamFilter.js` és `messageContent.js` (spam- és linkszűrő), `inviteModeration.js` (idegen meghívók),
  `accountQuarantine.js` (új fiókok), `moderationService.js` (figyelmeztetések, timeoutok, kitiltások).

**Meghívók, statisztika, külső szolgáltatások**
- `services/inviteTracker.js` és `inviteLeaderboard.js` (ki kit hívott meg), `activityStats.js` (a `/szerver` Aktivitás és Csúcsok fülének adatai),
  `memberDirectory.js` és `memberRankings.js` (taglista a rangsorokhoz), `steam.js`, `steamLinkService.js`, `faceit.js` (`/stat`); `steamLinkRelay.js` és `steamLinkCard.js` (`/párosítás`: Steam-belépéssel
  igazolt összekötés a weboldalon, cs2hun.hu/parositas).

**CS2-hírek** – `services/cs2NewsService.js` (figyelés és kiküldés), `cs2NewsParser.js`, `cs2NewsRenderer.js`,
`cs2NewsTranslator.js`, `translate.js`, `translatedNames.js`, valamint a `cs2NewsGlossary.json` szószedet.

**Weboldal** – `services/websiteSync.js` (a weboldal élő számai), `weeklyBoard.js` (a weboldal heti toplistája),
`cardEditorRelay.js` (rangkártya-szerkesztő).

**Működés és felügyelet**
- `services/commandAccess.js` (ki mit használhat), `commandChannels.js` (parancs-szobák), `commandLimits.js` (túl gyors
  ismétlés, bemenet-ellenőrzés), `commandLocales.js` (magyar parancsnevek), `interactionReplies.js` (válaszok, hibaüzenetek).
- `runtimeState.js` (a bot állapota a `data/runtime-state.json`-ban), `statusNotifier.js` (indulási értesítés),
  `gatewayDiagnostics.js` és `restMonitor.js` (Discord-kapcsolat figyelése), `databaseBackupService.js` és `backupHealth.js`
  (adatbázis-mentés), `asyncUtils.js` és `networkRetry.js` (időkorlátok, újrapróbálás).

---

## Próbák (tesztek)

A próbák kamu Discord-szerveren, memóriában futó adatbázissal dolgoznak: nem kell hozzájuk token, internet vagy az éles
adatbázis, és semmit nem módosítanak a szerveren.

```
npm test                              # a három fő próba egymás után: gazdasági, csapatkereső, indítási
node scripts/economy-test/run-all.js  # a pénzt mozgató parancsok
node scripts/lfg-test/run-all.js      # a csapatkereső (kb. 1 perc)
node scripts/boot-test/boot.js        # elindul-e a teljes bot
npm run test:osszevetes     # a bot ugyanúgy viselkedik-e, mint az éles változat (átalakítás után)
node scripts/website-test/weekly.js   # a weboldal heti toplistája (hétváltás, nullázás, feltöltés)
node scripts/arena-test/arena.js      # az 1v1 szerver figyelése (kamu CS2 szerverrel), és a kártya
node scripts/arena-test/elo.js        # az 1v1 ELO: naplósorok, pontszámítás, napló-fogadó, toplista, profil
```

A GitHub minden PR-nál magától lefuttatja őket. Leírások: [docs/gazdasagi-tesztek.md](docs/gazdasagi-tesztek.md),
[docs/inditasi-proba.md](docs/inditasi-proba.md), [scripts/lfg-test/README.md](scripts/lfg-test/README.md).

**Kártyák olvashatósága.** A Discord a képes kártyákat legfeljebb 550 px szélesen mutatja (az 1100 px-es kártyát a
felére kicsinyíti). A kártyát rajzoló próbák (gazdasági, nyereményjáték, `/stat`, téli téma) alatt a
`scripts/card-test/probe.js` feljegyzi a kártyák minden szövegét és fényfoltját. A `scripts/card-test/check.js` hibát
jelez, ha egy szöveg a chatben túl kicsi (9 px alatt, azaz a kártyán 18 px alatt; a szokásos alsó határ 22 px) vagy
túl halvány (6:1-nél gyengébb kontraszt), illetve ha egy fényfolt éles vonalat hagy a háttérben. A CI ezt is lefuttatja;
helyben:

```
CARD_PROBE_OUT=/tmp/kartyak.jsonl NODE_OPTIONS="--require ./scripts/card-test/probe.js" node scripts/season-test/season.js
node scripts/card-test/check.js /tmp/kartyak.jsonl
```

---

## Leírások (`docs/`)

| Fájl | Miről szól |
| --- | --- |
| [deploy-cybrancee.md](docs/deploy-cybrancee.md) | Telepítés, szerver-ellenőrzés, `.env` módosítása, a weboldal közzététele |
| [admin-moderation-system.md](docs/admin-moderation-system.md) | Az `/admin` parancs és a moderációs rendszer |
| [biztonsagi-vedelem.md](docs/biztonsagi-vedelem.md) | Mit véd a bot, mikor avatkozik be, mi állítható |
| [automod.md](docs/automod.md) | A Discord AutoMod-szabályai |
| [csapatkereso.md](docs/csapatkereso.md) | A `/csapattárs` csapatkereső |
| [1v1-szerver.md](docs/1v1-szerver.md) | A közösségi 1v1 szerver: a játékszerver beállítása, az állapotkártya, az ELO-toplista és a `/kihívás` |
| [1v1-pontozas.md](docs/1v1-pontozas.md) | Az 1v1 ELO és a rangok számolása |
| [admin-kezikonyv.md](docs/admin-kezikonyv.md) | Kézikönyv a játékszerver adminjainak |
| [aktivitasi-nyeremenyjatek.md](docs/aktivitasi-nyeremenyjatek.md) | Az aktivitási event: pontok, jegyek, sorsolás, emlékeztetők |
| [vip-szobak.md](docs/vip-szobak.md) | A VIP-hangszobák és a vezérlőpultjuk |
| [ujraepites.md](docs/ujraepites.md) | A játékszerver újraépítése (2026. december) |
| [gazdasagi-tesztek.md](docs/gazdasagi-tesztek.md) | A pénzt mozgató parancsok próbái |
| [minosegi-eszkozok.md](docs/minosegi-eszkozok.md) | Mélyebb próbák: véletlen esetek, elrontott kód, weboldal, C#-mérés, SVG |
| [teszt-bot.md](docs/teszt-bot.md) | Külön teszt Discord-szerver és tesztbot |
| [inditasi-proba.md](docs/inditasi-proba.md) | Az indítási próba és összevetés |
| [arculat.md](docs/arculat.md) | Az arculat (logó: trikolór célkereszt; színek, bannerek, karácsonyi kiadás): a képek előállítása és amit a Discordban kézzel kell cserélni |
| [CS2_TIKTOK_EDITING_GUIDE.md](docs/CS2_TIKTOK_EDITING_GUIDE.md) | TikTok-vágási tudásbázis: poénkeresés, jelenet → mém, hang, vágás és felirat, hat sablon, hangtár, trendnapló, saját eredmények |

A régebbi jelentések és átállási útmutatók a git-előzményekben megtalálhatók.

# A játékszerver újraépítése (2026. december)

## Miért

A dupla fegyverelővétel (újraéledéskor a fegyver kétszer kerül elő) sok javítás után is megmaradt. A 2026-12-21-i
változat (#432) a fegyvert már a születés képkockájában adja, mégis előjött. A tulajdonos aznap este ezt írta: „az első
10 párbaj (kb.) hiba nélkül lement, de mikor már elkezdtem volna örülni, megint elkezdte csinálni”. Korábban azt is
megírta, hogy mindenkinél előjön, nem csak nála.

A tulajdonos döntése (2026-12-21): a szervert a nulláról újraépítjük, nem foltozzuk tovább. A feltételei:

- **Előbb mentés és leltár** arról, mely adatokat és funkciókat kell átmenteni. Ez a dokumentum a leltár, a mentést a
  `backup` művelet készíti (lásd lent).
- **Megmarad:**
  - az ELO-rendszer és a rangok;
  - a toplista és a hozzá tartozó adatok;
  - a mostani pályaválasztás;
  - a TAB-tábla funkciói és adatai;
  - a középső panelek és a működésük.
- **A fő cél** a dupla fegyverelővétel végleges megszüntetése. Különös figyelmet kap a fegyverkezelés, a születés
  (spawn) és a felszerelés (loadout).
- **A régi szerver csak akkor törlődik véglegesen,** ha az új elkészült, ki van próbálva, és minden megtartandó funkció
  működik. A törlést a tulajdonos hagyja jóvá.
- **Hol épül:** ugyanezen a Cybrancee-szerveren, próbaablakokban (a tulajdonos választása, 2026-12-21). A régi
  beállítás közben félre van téve, és egy lépéssel visszaállítható. Új szervert nem bérlünk, így az IP-cím és a bot
  beállítása (`.env`) sem változik.

Minden lépésnél kérdezünk, ha a Cybrancee-szervert, az adatbázist érinti, vagy valamit törölni kell (CLAUDE.md).

## Hol vannak az adatok

| Adat | Hol van | Érinti az újraépítés? |
|---|---|---|
| ELO, rangok, párbajok, szezonok, toplista, játékidő (`arena_players`, `arena_duels`, `arena_seasons`, `arena_season_results`, `arena_playtime`) | A bot adatbázisa, a bot szerverén | **Nem.** A bot a játékszerver naplójából számol (`src/services/arenaLog.js`, `arenaRatings.js`). |
| Discord–Steam összekötés (`user_steam_links`), kihívások, kreditek | A bot adatbázisa | Nem |
| Skinválasztások (WeaponPaints `wp_player_*`), tiltások és némítások (SimpleAdmin `sa_*`), a K4-Arenas régi táblái | A játékszerver MySQL-adatbázisa (Cybrancee) | Nem nyúlunk hozzá; a `backup` kimenti |
| Plugin- és szerverbeállítások | A repóban (`game-server/`). A szerveren: `addons/counterstrikesharp/configs`, `cfg/server.cfg` (RCON, a napló-továbbítás kulcsa), `gameinfo.gi` | A `backup` becsomagolja (a titkok miatt csak a szerveren marad) |
| A Workshop-gyűjtemény, a létszám (`MAX_PLAYERS`), a GSLT | A panel indítási változói | Nem (ugyanaz a szerver) |
| A bot beállítása a játékszerverhez (`ARENA_SERVER_ADDRESS`, `ARENA_LOG_TOKEN`…) | A bot `.env`-je | Nem (ugyanaz az IP-cím) |

A régi szerver kódja és beállítása a repóban marad. A mentéskor futó változat commitja a mentés leírásában is benne
van: `…-leiras.txt`.

## Leltár: ami most fut (2026-12-21)

### Külső bővítmények

A rögzített változatok a `.github/scripts/game-server-cybrancee.sh` `ADDONS` listájában vannak.

- **Metamod:Source 2.0, CounterStrikeSharp** (a .NET-futtatóval): a mentéskor a szerveren a git1494-es Metamod és az
  1.0.381-es CounterStrikeSharp volt (az automatikus javítás tette fel); a saját plugin az 1.0.378-ra fordul
- **MultiAddonManager** v1.7.5 (Metamod-bővítmény): a kattintható szavazómenü Workshop-csomagjához
- **RockTheVote-CSS** v2.4.0 (pályaszavazás) és **CS2MenuManager** v1.0.43
- **CS2-SimpleAdmin** 1.9.1 (admin, tiltás, némítás), mellette **MenuManagerCS2** 1.4.1, **PlayerSettingsCS2**
  0.9.4 és **AnyBaseLibCS2** 0.9.4
- **cs2-advertisement** 1.0.8 (üdvözlés, hirdetések)
- **cs2-WeaponPaints** build-466 (skinek, kés, kesztyű)
- **K4-Arenas** v2.0.8: ki van kapcsolva (`plugins/disabled`), mert a saját aréna fut („instant” mód)

### A saját plugin (`game-server/plugin/CS2HUN`)

**Megtartandó (a tulajdonos listája):**

- **ELO és rangok:**
  - `DuelFeed.cs`, `DuelPointsText.cs`: az ELO-változás a chatben;
  - `RankUp.cs`, `RankUpBanner.cs`, `RankRevealGate.cs`;
  - a bot oldalán: `arenaLog.js`, `arenaRatings.js`.
- **Toplista:**
  - a `!top` parancs (`CS2HUN.cs`, a bot `/top` végpontjáról);
  - a weboldal.
- **Pályaválasztás:**
  - a szavazás: `MapVoteState.cs`, `PanoramaVote.cs`, `PanoramaVoteBridge.cs`, `VoteNumbers.cs`, `VoteMenuRows.cs`,
    `MenuGuard.cs`, `MapVotePause.cs`;
  - a pályalista és a botos pályák: `MapRotation.cs`, `BotMaps.cs`, `NoBotMaps.cs`;
  - a RockTheVote, a Workshop-gyűjtemény és a `game-server/workshop/cs2hun_vote`.
- **TAB:**
  - `ArenaScoreboard.cs`: az aréna szerinti sorrend és az „[ARÉNA n]” címke;
  - `RoleTags.cs`, `RoleBadges.cs`, `PlayerRoles.cs`: az admin- és VIP-kiemelés;
  - `ServerWebsite.cs`, `InfoPanel.cs`: a SZERVERHONLAP gomb.
- **Középső panelek:** `ArenaBanner.cs`, `CenterShow.cs`, `RankUpBanner.cs`, `Streak.cs`, `HeadToHead.cs`, valamint
  `CardPreview.cs` (az összes panel kipróbálása); a próbájuk a `scripts/arena-core-test`.

**Az aréna magja: ezt írjuk újra.** Itt van a fegyverkezelés, a születés és a felszerelés:

- `InstantArena.cs`: a párbaj indítása, az újraéledés, a fegyverek kiosztása;
- `Matchmaker.cs`, `ArenaLayout.cs`, `ArenaTeleports.cs`, `SpawnBoxes.cs`: a párosítás és a kezdőpontok;
- `ArenaLoadout.cs`, `ArenaRules.cs`, `ArenaWeapons.cs`, `WeaponMenu.cs` (`!guns`);
- `SpawnLook.cs`: kesztyű és modell újraéledéskor, a WeaponPaints helyett;
- `DuelWatch.cs`, `ArenaIdle.cs`, `ReturningPlayers.cs`, `BotFiller.cs`, `BotTakeover.cs`, `ArenaConfig.cs`.

**Egyéb részek, amelyekről a tulajdonos dönt (nem voltak a listán):**

- **Skinek:**
  - `SkinCatalog.cs`, `SkinMenu.cs` (`!ws`);
  - `SkinSync.cs`: a weboldali skinválasztó;
  - `WeaponPaintsBridge.cs`, és maga a WeaponPaints.
  - Ez nyúl a legtöbbet a fegyverekhez.
- **Admin:** a SimpleAdmin és az `AdminSync.cs` (az adminok a Discord-rangból).
- **Foglalt hely a VIP-eknek:** `ReservedSlots.cs`.
- **Kihívások:** `ChallengeSync.cs` (`/kihívás`, kreditre), `DuelChallenge.cs` és `DuelInvites.cs` (`!párbaj`).
- **Belépési üzenet és ország:** `ChatFilter.cs`, `GeoIp.cs`, `MmdbReader.cs`; előtag nélküli parancsok:
  `ChatTriggers.cs`.
- **Szerverüzenetek, hirdetések:** `ServerAnnounce.cs` és az Advertisement.
- **Pálya-díszítés:**
  - `ArenaBranding.cs`, `BrandModel.cs` (neon tábla), `BrandGeometry.cs`, `BrandDebug.cs`, `AddonVpk.cs`;
  - `ArenaDecals.cs` (vérfoltok);
  - `Season.cs`, `SeasonCalendar.cs` (téli díszítés), a csapatlogó.
- **Bemelegítés nélkül:** `Warmup.cs`.
- **Teljesítménynapló és ping:** `PerfMonitor.cs`, `Scheduler.cs`; a terheléses próba: `LoadTest.cs`.
- **Egy játékos adatainak törlése:** `PlayerErasure.cs`, `PlayerErasureRules.cs`.

## A lépések

0. **Mentés és leltár.** A „Game server (Cybrancee)” munkafolyamat `backup` műveletével (`value`: `regi-szerver`).
   Semmit nem töröl, nem ír felül, és nem indít újra. A szerver `cs2hun-mentes` mappájába kerül:
   - `…-adatbazis.sql.gz`: a játékszerver MySQL-adatbázisa (mysqldump);
   - `…-addons-cfg.tar.gz`: az `addons` és a `cfg` mappa és a `gameinfo.gi`;
   - `…-leiras.txt`: mikor és melyik repóváltozatból készült;
   - ha a csomag enged, zárolt panel-mentés is készül erről a mappáról.

   A napló csak neveket, méreteket és sorszámokat mutat, mert a repó nyilvános.
1. **Csupasz próba.** Két körben.
   - **Első kör: csak a saját plugin** (2026-12-21 este, a tulajdonos kérésére még aznap). A `test-mode` művelet
     `csak-sajat` értékkel a CS2HUN-on kívül minden CounterStrikeSharp-plugint a `plugins/disabled` mappába tesz:
     WeaponPaints, SimpleAdmin, RockTheVote, menük, Advertisement. Utána újraindít.
     - Az aréna közben mindenkinek megy tovább. Skin, admin-parancs, pályaszavazás és hirdetés ilyenkor nincs; a pálya
       ideje végén a CS2HUN maga vált pályát.
     - A fegyver WeaponPaints nélkül is a születés képkockájában jár, mint élesben: a próba csak a külső pluginok
       hiányában tér el.
     - Vége: `test-mode` `vissza` (újraindítással). Próbaüzem alatt az `install-addons` nem fut.
     - **Eredmény (2026-12-21 este):** a dupla így is előjött, győztesként és vesztesként is. A külső pluginok tehát nem
       okozzák.
   - **A fegyverelővétel próbája** (a tulajdonos: „Készítsd el a próbát”): lásd lent, „A fegyverelővétel próbája”. Az első
     menete szerint a körös újraélesztésnél nincs dupla; a harmadik azt keresi, annak melyik része számít. Az eredménye
     dönti el, kell-e a második kör.
   - **Második kör, ha kell:** friss Metamod és CounterStrikeSharp, és egy újonnan írt, kicsi aréna-mag: párosítás,
     születés, fegyver, párbaj vége. Más bővítmény nincs fent.
   - A régi pluginok nem törlődnek, csak félrekerülnek, és egy művelettel visszaállnak.
   - Próbaablak kevés játékos idején: legalább 30–45 perc, 2–4 emberrel, több pályaváltással (a hiba 2026-12-21-én
     csak ~10 párbaj után jött elő).
   - **Ha itt nincs dupla:** a hiba valamelyik kivett részben volt. Egyenként tesszük vissza őket, mindegyik után
     próbával, így kiderül, melyik okozza.
   - **Ha itt is van:** a CS2 csinálja a szerver adta fegyverrel, és a fegyverkiosztást kell alapjaiban másképp
     megoldani. Ezt is itt, a csupasz szerveren derítjük ki.
2. **A megtartandó részek visszaépítése egyenként,** mindegyik után próbával:
   - a párbajok naplózása a botnak (ELO);
   - a középső panelek;
   - a TAB;
   - a pályaválasztás;
   - a toplista;
   - utána, a tulajdonos döntése szerint, a többi rész.
3. **Átállás.** Ha minden működik, az új lesz az éles. A régi pluginok és a mentés még legalább egy hétig megmaradnak,
   és csak a tulajdonos jóváhagyásával törlődnek.

## A fegyverelővétel próbája

A tulajdonos megfigyelése (2026-12-21): az xplay.gg 1v1 arénáján, ahol a játékosok akkor kapnak új ellenfelet, amikor
mindenki végzett, nincs dupla. Az xplay kódja nem nyilvános. A nyílt forrású K4-Arenas viszont ugyanígy működik, ezért
azzal vetettük össze a miénket:

| | K4-Arenas | CS2HUN (éles) |
|---|---|---|
| Ki éleszti újra a játékost | A CS2, az új kör elején | A plugin, kör közben (`player.Respawn`) |
| Mikor jár a fegyver | A `player_spawn` alatt | A születés képkockájában |
| Hogyan jár a fegyver | `RemoveWeapons`, majd `GiveNamedItem` | Ugyanígy |
| Kezdeti fagyasztás | 3 mp (`mp_freezetime`) | Nincs |

A fegyverosztás tehát ugyanaz, az újraélesztés más.

A próba kódja a `RoundTest.cs`, a számlálója a `DrawTest.cs`. A párbajok blokkokban, véletlen sorrendben kapják a módot,
így mindegyik közel ugyanannyi párbajt kap.

### Az első menet eredménye (2026-12-21 este)

Két mód futott: **A** (ahogy élesben) és **K** (körös: az ölés után a plugin lezárja a kört, a CS2 új kört indít és
mindenkit újraéleszt). Az első jelzéstől számolva, egy játékossal (a tulajdonos), egy pályán, kikapcsolt külső
pluginokkal:

| Mód | Dupla / kiosztás | Győztesként | Halál után |
|---|---|---|---|
| A | 6 / 18 | 5 / 16 | 1 / 2 |
| K | 0 / 17 | 0 / 16 | 0 / 1 |

Ekkora különbség véletlenül kb. 1–2% eséllyel jönne ki. **A dupla tehát azon múlik, hogyan éled újra a játékos és kapja a
fegyvert**, nem a külső pluginokon. Ami gyengíti az eredményt: a halál utáni eset alig szerepelt, és a K-t fel lehetett
ismerni a kiírt döntetlen körről.

A K-t nem kapcsoljuk be élesben: a kör újraindítása mindenkit újraéleszt, ezért aki hamarabb végez, annak várnia kellene
a többi arénára. A tulajdonos feltétele, hogy a gyors párbajok megmaradjanak.

### A második menet: nem döntött el semmit (2026-12-21 este)

Próbaüzemben 281 kiosztás ment le a mostani és három új móddal, de egyetlen jelzés sem jött, a mostani módnál sem (0 / 70).
A kiosztások nagy része két másik játékosé volt. A tulajdonos látott duplát, de nem jelezte, ezért nem tudni, melyik
módnál. **Ebből a menetből a duplákról nem lehet következtetni.** Ami kiderült:

- az új módok a kiolvasott kb. 200 kiosztásnál javítás nélkül működtek, a gyors párbajok megmaradtak;
- a szerver a kiosztás utáni 20 képkockában minden mért esetben egyszer vette elő a kapott fegyvert. A második előhúzás tehát
  valószínűleg a játékos gépén keletkezik;
- a P-nél a test születési jelzője (`IsSpawning`) még a kiosztás képkockájában lezárul, a többinél csak a következőben: ott a
  játékos gépe egy köztes állapotot is kaphat, amelyben a test épp születik, de a fegyver már a kezében van. A körösről
  nincs ilyen mérés. Ezért a P a legerősebb jelölt, de ez még nincs bizonyítva.

### A harmadik menet: az éles szerveren, csak a tulajdonos párbajaiban

A külső pluginokat nem kell kikapcsolni (nélkülük is előjött a dupla), így nem kell próbaablak. A próba annál fut, aki
bekapcsolja (`!proba`, root admin), újra beírva vége; kilépés és pályaváltás után folytatódik, a szerver újraindulásáig. A
többiek egymás elleni párbajai az éles úton mennek.

**Az első estéje (2026-12-22):** a tulajdonos kb. 30 párbajából kb. 3–5 volt dupla. A `!proba` nem indult el: a naplóban
egyetlen sora sincs, valószínűleg mert a tulajdonosi jog hiányzott (a 2026-12-16-i adattörléssel a Steam-összekötés is törlődött, lásd
`docs/1v1-szerver.md`, „Egy játékos adatainak törlése”; a `/párosítás` adja vissza). Mind a 30 párbaj tehát az éles úton
ment. **Ez a mérce: 30-ból kb. 3–5**, a tulajdonos emlékezete szerint, jelzések nélkül.

**A próba ezért kattintás nélkül megy** (`!proba`: a tulajdonos minden párbaja a P módon indul).

**A második estéje (2026-12-22): a P-nél nem volt dupla.** A napló szerint mind a 30 párbaj a P módon ment (26 győztesként, 4
halál után), 35 ms pinggel, bekapcsolt skinekkel, javítás és hiba nélkül, a megszokott 1 mp-es újrakezdéssel. A tulajdonos:
„Lenyomtam 30 párbajt ÉS VÉGRE EGY DUPLA SEM VOLT”.

| | Dupla / párbaj | A test születése lezárul |
|---|---|---|
| A (régi út), 2026-12-21 | 6 / 18 | a következő képkockában (50/50 mérés) |
| A (régi út), 2026-12-22 | kb. 3–5 / 30 | – |
| **P (képkocka eleje), 2026-12-22** | **0 / 30** | **ugyanabban a képkockában (82/82 mérés)** |

**Az élesítés (2026-12-22):** a P lett az éles út mindenkinek (`FrameStart.cs`), a botoknak is. Ezzel derül ki, hogy másnál,
más pinggel is elmarad-e a dupla. Ami még nincs kipróbálva: a kesztyű miatt később jövő fegyver (pl. új kesztyű választása
után) a 30 párbajban nem fordult elő; annak a kiosztása is a képkocka elejére került.

- **Biztonság:** ha a képkocka eleje 0,2 mp-ig nem jönne meg, a párbaj a régi módon indul. A kezdés után 0,25 mp-cel a
  plugin ellenőrzi, hogy mindkét játékos él-e, a helyére került-e és van-e fegyvere, és pótolja, ami hiányzik.
- **Figyelés:** a naplóban a percenkénti „aréna az utolsó percben” sor mutatja, hány párbajkezdést kellett javítani, és
  hánynál jött a fegyver a kesztyű miatt később. A javításokról külön sor is van („párbajkezdés javítva”). A `console` művelet az
  egész napot összesíti („Párbajkezdés a képkocka elején”). A duplát a szerver nem látja, azt csak a játékosok.
- **Ha mégis előjönne:** `!proba a` a régi utat kapcsolja vissza a saját párbajainkra, hogy össze lehessen vetni a kettőt.
  Utána az M jön (`!proba m`), lásd lent.

**A parancs az élesítés óta** (root admin):

- `!proba a`: a játékos minden párbaja a régi módon; `p`, `e`, `n` vagy `m`: a megadott módon. A végén elég megmondani, kb.
  hány dupla volt;
- `!proba vegyes`: a módok véletlen sorrendben, és minden duplát jelezni kell;
- `!proba` önmagában: ha megy a próba, vége; ha nem, a használata.

Ha a P-nél is 30-ból kb. 4 lenne a dupla, annak, hogy 30 párbajban egy se legyen, kb. 1–2% az esélye (30-ból 3-nál kb. 4%).
A tulajdonos tudta, melyik mód megy, és egyedül próbálta, ezért az eredményt az élesítés utáni esték erősítik meg.

A módok:

- **A:** a régi út (2026-12-22-ig ez volt az éles), ez a mérce;
- **P (az éles út):** az újraélesztés és a fegyver a képkocka **elején**, a játék saját lépésén belül jön. A CounterStrikeSharp minden
  időzítője és `NextFrame`-je a képkocka szimulációja **után** fut (`Hook_GameFrame`, utóhorog), így a régi
  úton az újraéledés is; a körösnél feltehetően a játék a saját lépésében végzi;
- **E:** mint az A, de a játékos gépe megkapja az új kör eseményét (`round_start`). Csak ő kapja: a szerver, a napló és a
  bot szerint nincs új kör;
- **N:** mint az A, de az új kör értékeivel: az élve maradt győztes testét a plugin nem rendeli hozzá újra (a
  CounterStrikeSharp `Respawn`-ja előbb `SetPawn`-t hív), és a játékos `NextAttack` ideje nulla;
- **M:** P, E és N együtt.

A P-nél és az M-nél a kesztyű miatt később jövő fegyver is a képkocka elején jár.

**A vegyes próba kieséses.** Előbb A, P, M megy. Amelyik két duplát kap (az A kivételével), kiesik. Ha a P kiesik, de az M nem, jön az E
és az N is.

A körös mód (K) kikerült: élesben mindenkit újraélesztene. A fegyver a `player_spawn` alatt sem jön már: a játékos gépe
szempontjából ugyanaz a képkocka, a skinek visszaírását (`SpawnLook.cs`) viszont megelőzné.

**Jelzés a vegyes próbánál:** kattintás az egérgörgővel (alapból a jelölés gombja), `!dupla`, vagy `bind F6 css_dupla`. A
számlálás csak egy próbakattintás után indul, és minden 10. párbajnál a chat kiírja, hány duplát jelzett. A jelzés a
legutóbbi kiosztáshoz kerül; ha az 0,4 mp-nél frissebb, az előzőhöz.

**A vegyes próbánál nem számít** az a kiosztás, amelyiknél a kesztyű-skin átírása miatt a fegyver később jön, amelyiket javítani kellett,
és amelyik közvetlenül egy új kör után van.

**Az eredmény** a `console` művelet „Dupla fegyverelővétel: próba” részében: az állás módonként, és kiosztásonként a mérés
(a képkocka pontja, a fegyver elővételi állapota). Módonként kb. 30 párbaj kell; nagyjából minden harmadikat veszítse el a
játékos.

Hogyan döntünk:

- **A P dupla nélkül marad:** a képkocka pontja az ok. A P lesz az éles út mindenkinek. *(Ez történt, 2026-12-22.)*
- **A P-nél is előjön:** jön az M (`!proba m`). Ha annál nincs, az E és az N mutatja meg, melyik rész kell.
- **Az M-nél is előjön:** a kör újraindításának egy eddig nem utánzott része számít; a mérések alapján keressük tovább, és
  jöhet a csupasz próba második köre.

**2026-12-23, a győztes kezének pihenője.** A P módban a győztes régi és új fegyvere ugyanabban a képkockában cserélődött, és
emiatt a fegyver néha rossz tartásban maradt (SSG 08). Azóta a győztes keze az új fegyver előtt 0,25 mp-ig üres; a születés és a
fegyver továbbra is egy képkockában jön. Részletek: `docs/1v1-szerver.md`, „A győztes kezének pihenője”. A `!proba` minden módja
ezzel megy, így a dupla előhúzás szempontjából is újra ellenőrizhető.

**Az első teljes nap mindenkinél (2026-12-23):** 5066 párbaj indult a P módon, legfeljebb 7 játékossal, emberek között is. Egy
kezdést sem kellett javítani, 174 párbajnál jött később a fegyver a kesztyű miatt, hiba nem volt, a tick végig 64. (A tulajdonos
30 párbaja bot ellen ment; a régi út 6/18-as mérése is.) A duplát a szerver nem látja: azt a játékosok jelzik.

## Visszaállítás

- **Próbaablak után:** `test-mode` `vissza`: a félretett pluginok a jelölőfájl
  (`plugins/disabled/cs2hun-proba.txt`) szerint visszakerülnek, és a szerver újraindul.
- **A régi kód és beállítás:** a repóban van. Az `install-addons` az `audit` ágról újra felteszi.
- **Ha a szerveren lévő fájlok is kellenek:** a `cs2hun-mentes` mappában vannak.
  - Az `…-addons-cfg.tar.gz` a `game/csgo` mappába bontható ki.
  - Az adatbázis a `…-adatbazis.sql.gz`-ből tölthető vissza.
  - Mindkettőt csak a tulajdonos jóváhagyásával, a munkafolyamaton át csináljuk; ehhez a lépést akkor írjuk meg, ha
    szükség lesz rá.

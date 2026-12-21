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
   - **Az A/K próba** (a tulajdonos: „Készítsd el a próbát”): lásd lent, „Az A/K próba”. Az eredménye dönti el, kell-e a
     második kör.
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

## Az A/K próba

A tulajdonos megfigyelése (2026-12-21): az xplay.gg 1v1 arénáján, ahol a játékosok akkor kapnak új ellenfelet, amikor
mindenki végzett, nincs dupla. Az xplay kódja nem nyilvános. A nyílt forrású K4-Arenas viszont ugyanígy működik, ezért
azzal vetettük össze a miénket:

| | K4-Arenas | CS2HUN (éles) |
|---|---|---|
| Ki éleszti újra a játékost | A CS2, az új kör elején | A plugin, kör közben (`player.Respawn`) |
| Mikor jár a fegyver | A `player_spawn` alatt | A születés képkockájában |
| Hogyan jár a fegyver | `RemoveWeapons`, majd `GiveNamedItem` | Ugyanígy |
| Kezdeti fagyasztás | 3 mp (`mp_freezetime`) | Nincs |

A fegyverosztás tehát ugyanaz, az újraélesztés más. Hogy ez okozza-e a duplát, még nincs bizonyítva: ezt méri a próba.

**Hogyan megy.** A `test-mode` `csak-sajat` alatt magától fut (`RoundTest.cs`, a számláló: `DrawTest.cs`); élesben nem
csinál semmit. A párbajok kettes blokkokban, véletlen sorrendben kapják a módot:

- **A:** ahogy élesben;
- **K:** az ölés után a plugin lezárja a kört, a CS2 új kört indít és mindenkit újraéleszt, a fegyver a `player_spawn`
  alatt jön. A szünet ugyanannyi, mint az A-nál (`RespawnDelaySeconds`, 1 mp);
- **F:** mint a K, 1 mp kezdeti fagyasztással. Csak akkor jön (az A helyett), ha a K-nál is volt már 3 dupla.

A kör újraindítása mindenkit újraéleszt, ezért K csak akkor jöhet, ha más párbaj épp nem fut. A próbához egy vagy két
ember kell (egy ember mellé jön a bot). A körös párbajok előtt a játék kiírja a döntetlen kört: ez a próba része.

**Jelzés:** ha a fegyver kétszer jön elő, `!dupla` a chatbe, vagy gombra téve a konzolban: `bind F6 css_dupla`. A jelzés a
legutóbbi kiosztáshoz kerül; ha az 0,6 mp-nél frissebb, az előzőhöz.

**Az eredmény** a `console` művelet „Dupla fegyverelővétel: próba” részében: módonként a duplák és a kiosztások száma,
külön győztesként és halál után. Kb. 30 párbaj kell.

- **A-nál van, K-nál nincs:** az újraélesztés módja az ok. Az új arénamag a CS2-re bízza az újraélesztést, úgy, hogy a
  gyors párbajok megmaradjanak.
- **K-nál is van, F-nél nincs:** a kezdeti fagyasztás hiánya számít.
- **Mindháromnál van:** az újraélesztés nem ok; jön a második kör (friss Metamod és CounterStrikeSharp, kicsi arénamag).

## Visszaállítás

- **Próbaablak után:** `test-mode` `vissza`: a félretett pluginok a jelölőfájl
  (`plugins/disabled/cs2hun-proba.txt`) szerint visszakerülnek, és a szerver újraindul.
- **A régi kód és beállítás:** a repóban van. Az `install-addons` az `audit` ágról újra felteszi.
- **Ha a szerveren lévő fájlok is kellenek:** a `cs2hun-mentes` mappában vannak.
  - Az `…-addons-cfg.tar.gz` a `game/csgo` mappába bontható ki.
  - Az adatbázis a `…-adatbazis.sql.gz`-ből tölthető vissza.
  - Mindkettőt csak a tulajdonos jóváhagyásával, a munkafolyamaton át csináljuk; ehhez a lépést akkor írjuk meg, ha
    szükség lesz rá.

# Közösségi 1v1 szerver (aréna)

A közösség saját CS2 1v1 szervere: egyszerre sok kis aréna, mindegyikben két játékos párbajozik. Aki nyer, egy arénával
feljebb lép, aki veszít, lejjebb. Ez a leírás három részből áll:

1. **A játékszerver** (ezt kell bérelni és beállítani): mi kell hozzá, és milyen sorrendben.
2. **A bot és a weboldal** (ez már kész): állapotkártya, `cs2hun.hu/1v1`, és hogyan kötöd össze őket a szerverrel.
3. **Az ELO-toplista**: a játékszerver a naplóját a botnak küldi, ebből számol a bot pontot (állapotkártya, `cs2hun.hu/1v1`, a játékban `!elo` és `!top`).

---

## 1. A játékszerver

### Mi kell hozzá

| Elem | Mire jó | Honnan |
| --- | --- | --- |
| Bérelt CS2 szerver | Ezen fut a játék | Tárhelyszolgáltató (lent: *Tárhely*) |
| Steam játékszerver-token (GSLT) | Enélkül a szerver nem látszik a nyilvános listákban, és csak helyi hálózatról lehet rá csatlakozni | <https://steamcommunity.com/dev/managegameservers> |
| Metamod:Source (2.x) | A pluginok alapja | <https://www.sourcemm.net/downloads.php?branch=dev> |
| CounterStrikeSharp (`with-runtime` csomag) | A C# pluginok futtatója | <https://github.com/roflmuffin/CounterStrikeSharp/releases> |
| Aréna plugin | Az arénák, a létra, a fegyverválasztás | lent: *Aréna plugin* |
| Aréna pálya | Sok kis aréna egy pályán | Steam Workshop (lent: *Pályák*) |

### Tárhely

Ajánlás: a **Cybrancee** CS2-csomagja, mert a bot is ott fut (egy helyen a számlázás és az ügyfélszolgálat).
Az árak (2026. október, havonta, USD): Nova 4 GB – 7,99 · Master 6 GB – 11,99 · Global Elite 10 GB – 19,99. Mindegyikre
90 napos pénzvisszafizetési garancia van, és a DDoS-védelem benne van az árban.

- **Helyszín:** rendeléskor **Európát** válaszd. A pontos várost kérdezd meg az ügyfélszolgálattól: Magyarországról a
  Frankfurt, Bécs vagy Amszterdam közeli szerverrel lesz a legkisebb a ping.
- **Méret:** kezdésnek a Nova (4 GB) valószínűleg elég kb. 16 főig. Ha a panel memóriahiányt jelez, vagy a szerver akad,
  válts Masterre. Ez becslés: a 90 napos garancia alatt kiderül.
- **Rendelés előtt kérdezd meg** az ügyfélszolgálattól: telepíthető-e Metamod és CounterStrikeSharp (van-e rá egykattintásos
  telepítő), van-e SFTP-hozzáférés, és kapsz-e MySQL-adatbázist a játékszerverhez (a K4-Arenas pluginnak kell).

> A játékszerver **külön szerver** a bottól: a fájljait a saját paneljén kezeled. A bot szerverére vonatkozó szabály (oda kód
> csak a GitHubról, a „Deploy to Cybrancee” munkafolyamattal kerülhet) a játékszerverre nem vonatkozik, és fordítva: a
> játékszerver fájljait a bot telepítője sosem érinti.

### Steam játékszerver-token (GSLT)

1. Nyisd meg: <https://steamcommunity.com/dev/managegameservers> (a Steam-fióknak telefonszámmal hitelesítettnek kell lennie,
   és nem lehet korlátozott fiók).
2. Az alkalmazás azonosítója (App ID): **730**. Megjegyzésnek pl. „CS2 HUN 1v1”.
3. A kapott tokent **csak a játékszerver paneljén** add meg (általában „Steam Account Token” / `STEAM_ACCT` mező, vagy az
   indítási sorban `+sv_setsteamaccount <token>`). Ez titok: ne írd a chatbe, a Discordra és a GitHubra.

### Pluginok telepítése

**Automatikusan (ajánlott):** GitHub → Actions → **Game server (Cybrancee)** → Run workflow (az `audit` ágon):
- `install-plugins`: letölti a Metamod:Source 2.0 és a CounterStrikeSharp (`with-runtime`) legfrissebb **Linuxos**
  kiadását, feltölti a játékszerver `game/csgo` mappájába, kicsomagolja, beírja a `gameinfo.gi` sort, újraindítja a
  szervert, és megvárja, hogy a CounterStrikeSharp friss naplót írjon (ha nem ír, a futás piros). Többször is futtatható.
  A telepített csomagok nevét feljegyzi a szerverre, és törli az automatikus javítás jelölőjét (lásd az `update`-nél).
- `patch-gameinfo`: ha egy CS2-frissítés felülírta a `gameinfo.gi`-t (a pluginok eltűntek), csak a sort írja vissza.
- `update`: CS2-frissítés, ha kell (2026-11-07 óta). **Ütemezve 3 óránként magától is lefut**, a `console` előtt.
  - **Miért kell:** egy CS2-frissítés után a Steam a régi változatú szervert nem listázza (`reject: bad_version`). Ilyenkor
    a szerver nem látszik a szerverböngésző Internet-listájában (a keresés sem találja), és a frissített játékkal nem
    lehet rá csatlakozni („a kliensed elavult”). A Kedvencek a szervert közvetlenül kérdezik, nem a Steam listáját. A Cybrancee szerver az új változatot csak újraindításkor tölti le.
    Háromszor fordult elő (1.41.9.3, 1.41.9.4, 1.41.9.6); a 2026-11-07-i esetben a szerver napokig elavult volt.
  - **Mit csinál:** megkérdezi a Steamet (`ISteamApps/GetServersAtAddress`). Ha a szerver elavult, újraindítja, és:
    - ha a frissítés kivette a `gameinfo.gi` Metamod-sorát, visszaírja, és még egyszer újraindítja;
    - ellenőrzi, hogy a pluginok betöltődtek, a szerver válaszol, és a Steam újra listázza.
  - **Visszaszámlálás újraindítás előtt** (2026-12-06, a tulajdonos: „mindig mikor újraindul a szerver, a chaten számolj
    vissza 10-től”): minden újraindítás (`restart_server`: telepítés, frissítés, gyűjtemény …) előtt, ha van fent bárki (a botokat nem vonja le),
    a chatbe „A szerver 10 mp múlva újraindul …”, majd másodpercenként „Újraindítás: 9 … 1” (`restart_countdown`,
    `RESTART_COUNTDOWN_SECONDS`, alap 10). Üres szervernél kimarad. **Ékezethelyesen** (2026-12-06, a tulajdonos képe:
    „jraindts: 8” állt „Újraindítás: 8” helyett): a panel konzolja a `say`-ből elhagyja a nem ASCII betűket, ezért a
    chat-üzenetek (`chat_message`) base64-ben mennek a CS2HUN `css_uzenet` parancsának (`ServerAnnounce.cs`, csak a
    szerverkonzolból), az írja ki „[CS2-HUN]” előtaggal.
  - **Mikor nem indít újra:**
    - ha játékos van fent (a botok nem számítanak): a következő ellenőrzéskor újra megnézi. **Kényszerített frissítés**
      (2026-12-01, az 1v1 nyitásakor): kézzel futtatva `update`, `value: force` – ha a szerver elavult, a fent lévők a
      chatben figyelmeztetést kapnak („a szerver 60 mp múlva újraindul”), és utána akkor is újraindul. Friss szervert nem
      indít újra; az ütemezett ellenőrzés sosem kényszerít;
    - ha egy másik futás (pl. egy kézi telepítés) épp dolgozik vagy vár a szerveren;
    - ha a Steam más okból utasítja el a szervert (nem a változat miatt; pl. a GSLT-token gondja). Ilyenkor csak figyelmeztet.
  - **Ha nem sikerül** (újraindítás után is elavult, vagy a pluginok nem töltődtek be), a futás piros, és a GitHub
    e-mailt küld.
  - **Automatikus javítás (2026-11-12 óta):** a Metamod és a CounterStrikeSharp a CS2 belső felépítésére épül, így egy
    CS2-frissítés után a régi változatuk összeomlaszthatja a szervert.
    - **Az eset:** 2026-11-12-én az 1.41.9.7-es CS2 után a CounterStrikeSharp 1.0.378 a pálya betöltésekor összeomlott. A
      panel a második gyors összeomlás után nem indította újra („Aborting automatic restart”), és a szerver fél napig
      állt, pedig a javított 1.0.380 addigra kint volt.
    - **Mit csinál most:** ha a szerver a frissítő újraindítás után nem jön fel (nincs friss CounterStrikeSharp-napló és
      lekérdezési válasz; ha a szerver leáll és leállva marad, `OFFLINE_GIVEUP_SECONDS`, 60 mp után nem vár tovább), a
      munkafolyamat felteszi a Metamod és a CounterStrikeSharp legfrissebb kiadását, és elindítja a szervert.
    - **Ha ez nem segít, vagy még nincs újabb kiadás:**
      - a futás piros (e-mail);
      - a szerveren jelölő marad: `addons/counterstrikesharp/cs2hun-repair-pending.txt`, benne az okkal;
      - minden ütemezett ellenőrzés újrapróbálja. Ha azóta jelent meg újabb kiadás, felteszi; ha nem, csak elindítja a
        szervert, mert a Cybrancee indításkor a CS2-t is frissíti. Ha így sem jön fel, csak figyelmeztet (nem piros).
      - Ha a szerver közben rendbe jött (pl. kézzel), a jelölőt törli. A sikeres `install-plugins` is törli.
    - **Honnan tudja, mi van fent:** az `install-plugins` (és a javítás) feljegyzi a szerverre a telepített két csomag
      nevét: `addons/counterstrikesharp/cs2hun-installed.txt`. Ha ez a fájl hiányzik, az első javítás a legfrissebbet
      teszi fel.
    - **Leállított szervert jelölő nélkül sosem indít el**, mert lehet, hogy szándékosan áll.
- `status`: csak lekérdezés: mi van fent, a CounterStrikeSharp legutóbbi naplósorai, a szerver válasza a nyilvános
  lekérdezésre (A2S: pálya, játékosok, botok), és az indítási parancs sablonja a pályás változókkal. A titkos értékeket
  (pl. a GSLT-tokent) nem írja ki.
- `backup` (2026-12-21, a szerver újraépítése előtt, lásd `docs/ujraepites.md`): mentés a szerver `cs2hun-mentes`
  mappájába. Nem töröl, nem ír felül, és nem indít újra. A `value` a mentés neve (pl. `regi-szerver`). Ezek készülnek:
  - a játékszerver MySQL-adatbázisa (mysqldump, a jelszó egy ideiglenes beállítófájlban, nem a parancssorban);
  - az `addons` és a `cfg` mappa és a `gameinfo.gi` becsomagolva (a panel tömörítésével);
  - egy rövid leírás a repó változatával;
  - ha a csomag enged, egy zárolt panel-mentés is, csak erről a mappáról. Régi panel-mentést nem töröl: ha nincs szabad
    hely, jelzi.

  A repó nyilvános, ezért a mentés a szerveren marad, a naplóba csak nevek, méretek és a táblák sorainak száma kerül.
  A végén leltár: a Metamod-bővítmények, a pluginok (a kikapcsoltak is), a megosztott könyvtárak és a
  plugin-beállítások.
- `test-mode` (2026-12-21, a dupla fegyverelővétel kereséséhez, lásd `docs/ujraepites.md`): próbaüzem.
  - `value: csak-sajat`: a CS2HUN-on kívül minden CounterStrikeSharp-plugin a `plugins/disabled` mappába kerül, utána
    újraindul a szerver. Hogy mi került oda, a `plugins/disabled/cs2hun-proba.txt` jelölő őrzi. A Metamod-bővítmények
    maradnak, és semmi nem törlődik.
  - `value: vissza`: a jelölő szerint minden visszakerül, utána újraindul a szerver.
  - Mindkettő kiírja, mely pluginok töltődtek be az újraindítás után.
  - Próbaüzem alatt az `install-addons` piros, és nem telepít (különben a félretett pluginokat újra feltenné).
  - WeaponPaints nélkül a CS2HUN is a születés képkockájában adja a fegyvert (`InstantArena.cs`), ahogy élesben.
  - A dupla fegyverelővétel próbájához (`!proba`, `RoundTest.cs`) nem kell: az az éles szerveren fut, csak annak a
    párbajaiban, aki (root adminként) bekapcsolta. Az eredménye a `console` művelet „Dupla fegyverelővétel: próba”
    részében.
- `shadow-test` (2026-12-22, lásd `docs/arnyek-proba.md`): az árnyék önellenőrzése botokkal, `value` percig
  (1–15, alapból 5), több bottal is, pl. `5x16` (ekkor a terhelést is méri). Csak üres szerveren, újraindítás nélkül; ha közben játékos lép be, a plugin azonnal abbahagyja.
- `show-config`: csak lekérdezés: a `server.cfg`, a CounterStrikeSharp `core.json`-ja, az `admins.json` és a K4-Arenas
  beállításai, a pluginok és beállítómappák listája, a letöltött Workshop-pályák (azonosító → pályanév és méret), a
  CounterStrikeSharp .NET-futtatójának verziója és a lemezhasználat. A jelszavakat, tokeneket (a napló-továbbítás
  kulcsát is) elrejti.
- `console`: csak lekérdezés: a panel „Console” oldalának utolsó ~150 sora (a panel websocketjén át, ahogy a böngésző
  kapja) szétválogatva, és a CounterStrikeSharp mai naplójának (`log-all…txt`) hibái.
  - **Teljesítmény és párosítás visszamenőleg** (2026-12-08): utána a napló összes 5 perces teljesítménysora táblázatban
    (tick, akadás, plugin-idő, GC-szünet, memória, CSS-időzítők; `PerfMonitor.cs`), összesítve (a CSS-időzítők száma
    nem nőhet folyamatosan: az szivárgás), az akadás-figyelmeztetések, és a percenkénti aréna-sorokból a párosítási idők
    (átlag, leghosszabb, 2026-12-08 óta 2 mp fölött is, és 5 mp fölött), az 5 mp fölötti várakozású percek listája a perc
    végi állapottal (párbajok, várakozók, játékosok, bot). Egy korábbi nap naplója: `value` = a nap (`20261207`), alapból
    a legfrissebb. A számolás: `.github/scripts/panel_console.py perf`.
  - A konzol hibái két csoportba kerülnek. Az ismert, ártalmatlan motorzajt darabszámmal írja ki: a dedikált szervernek
    nincs grafikája és játékosfiókja, ezért hiányzik a textúra, a lightmap és a `librenderdoc.so`, és nem írható a
    `cs2_user_*.vcfg`. A többi hibasort figyelendőként szó szerint kiírja. A panel „Error” füle minden sort oda tesz,
    amiben bárhol ott van az „error” betűsor, kis- és nagybetűtől függetlenül (a panel saját kódja:
    `toLowerCase().includes("error")`), így a „TERRORIST” csapatnevet is; a `console` ezeket nem számolja.
    2026-10-30 óta a játéknapló nem íródik a konzolba (`sv_logecho 0`, lásd `install-addons`), így ott jóval kevesebb
    ilyen sor van.
  - **Az újraindítás konzolja:** a panel a konzolnak csak az utolsó ~150 sorát őrzi, az indulás hibái később nem
    látszanak. Ezért minden újraindításkor (`install-plugins`, `patch-gameinfo`, `install-arena`, `configure-arena`,
    `install-addons`) a szkript az újraindítás előtt rácsatlakozik a konzolra, a szerver válaszáig (+20 mp) rögzíti, és
    kiírja azokat a sorokat, amelyeket a panel az „Error” fülre tesz (a panel szabályával), fajtánként összevonva (a
    játékos neve, a számok és a pálya neve nem számít), darabszámmal, egy példával és – ha ismert – a magyarázattal. Ha
    a futás közben hibával áll le (pl. a pluginok nem töltődtek be), a lista akkor is kiíródik. A titkok rejtve.
  - A napló hibáit (`[EROR]`, `[FATL]`, a pluginokéit is) üzenet szerint csoportosítja, darabszámmal, az utolsó
    időponttal és az okkal (a kivétel, pl. `System.FormatException: …`).
  - A titkokat (RCON-jelszó, GSLT, a napló-továbbítás kulcsa) elrejti.
  - Ütemezve 3 óránként is lefut (előtte az `update`), és piros, ha az utolsó 3 órában új hiba került a naplóba; ilyenkor a GitHub e-mailt
    küld. A konzol figyelendő sorai nem tesznek pirossá, mert a konzol nem jelzi, mikor íródtak; ezeket a kézi futás
    mutatja. Egy plugin betöltési hibája („Failed to load plugin …”) nem számít újnak, ha utána ugyanaz a plugin hibátlanul
    betöltődött: telepítéskor a CounterStrikeSharp az új fájlt azonnal betölti, az újraindítás után rendben van
    (2026-10-28-án a WeaponPaints így jelzett hibát a beállítása előtt; azóta az `install-addons` a skin-plugin
    beállítását a kicsomagolás előtt írja fel).
- `watch`: a konzol élő rögzítése, amíg valaki csatlakozik (2026-11-02 óta).
  - **Miért kell:** ha a CS2 összeomlik, arról a CounterStrikeSharp naplója nem ír (a napló egyszerűen megszakad). A
    panel konzolja egy leállt szervernél üres. 2026-11-02-én így nem látszott, mi omlott össze csapatválasztáskor.
  - **Használat:** a `value` mezőbe a percek száma (alapból 10, legfeljebb 25). Ezalatt kell csatlakozni, és azt csinálni,
    amitől a gond jön.
  - **Ha a szerver közben leáll:** a rögzítés még 20 mp-ig fut (a panel üzenetei miatt). Utána kiírja a konzol utolsó
    200 sorát, a hibasorokat (a panel szabályával) és a CounterStrikeSharp-napló végét.
  - **Titkok:** a titkok és az IP-címek (a játékosoké is) rejtve vannak.
  - Leállított szervert elindít (az indulás is rögzül); mást nem ír.
- **A tábla SZERVERHONLAP gombja:** a cím a `motd.txt` első sora. A repóban: `game-server/configs/motd.txt`
  (`https://cs2hun.hu/`). Az `install-addons` a `game/csgo` mappába teszi, és piros, ha az első sor nem `https://` cím.
  - **A `motd.txt` önmagában nem elég** (2026-11-07, a tulajdonos képe: nincs gomb). A CS2 kliense a gomb címét a játék
    „InfoPanel” hálózati szövegtáblájának „motd” bejegyzéséből olvassa. A CS:GO ezt a fájlból magától kitöltötte, a CS2
    nem.
  - Ezért a CS2HUN minden pályaindításkor beírja (`ServerWebsite.cs`, `InfoPanel.cs`; a cs2-gungame plugin mintájára).
    A naplóban: „CS2HUN: a SZERVERHONLAP gomb beírva”. `ServerWebsite: false`-szal kikapcsolható.
  - A CounterStrikeSharp-nak nincs ehhez felülete, ezért a motor függvénytábláját hívja közvetlenül. A sorszámok a CS2
    SDK-ból valók (alliedmodders/hl2sdk, `networkstringtabledefs.h`), és egyeznek a gungame-ével.
  - **Óvintézkedések**, mert egy CS2-frissítés elcsúsztathatja a sorszámokat:
    - csak akkor ír, ha a megtalált tábla neve „InfoPanel”;
    - a hívás idejére jelzőfájlt tesz le (`plugins/CS2HUN/server-website-v1.guard`). Ha a szerver a hívás közben állt
      le, induláskor ott találja, és többé nem próbálkozik; a naplóban figyelmeztetés. Újra a `GuardVersion` emelésével
      lehet bekapcsolni.
  - **Próba:** `scripts/website-button-test/run.sh` (a CI-ban is). Egy kamu motort fordít a CS2 SDK osztályaival
    (g++, a Linuxos szerver függvénytábla-elrendezésében), és megnézi, hogy a plugin a jó függvényeket hívja-e, jó
    adattal. Egy elrontott sorszámnál piros.
- **Egyedi logó és zászlók a táblán** (a tulajdonos jóváhagyta, 2026-11-07; folyamatban).
  - A csapatlogót és minden más képet a játékos gépe rajzol a saját fájljaiból, a szerver nem tud új képet küldeni.
    A nagy szerverek (pl. AlphaCS) ezért egy Workshop-csomagot töltetnek le a játékosokkal csatlakozáskor
    (MultiAddonManager, `mm_extra_addons`).
  - **A CS2 táblájának kódja szerint** (SteamDatabase/GameTracking-CS2, `panorama/scripts/scoreboard.js`):
    - a pingtől jobbra lévő oszlop a játékos kitett tárgyának képe (`InventoryAPI.GetFlairItemImage` + `_small.png`);
      a profilszint-ikont (`icons/xp/level<N>.png`) a CS2 táblája már nem rajzolja ki;
    - a csapatlogó a játék által adott útvonalról töltődik be (`team_logo_image_path`);
    - a SZERVERHONLAP gomb a `MatchStatsAPI.GetServerWebsiteURL`-t olvassa (az „InfoPanel” tábla „motd” bejegyzése, fent).
  - Zászlóhoz tehát a csomagnak egy-egy létező érme képét kellene zászlóra cserélnie, a plugin pedig a játékos
    kitett tárgyát állítaná az országához tartozó érmére. Egy ilyen Workshop-csomagot („Country Flags Scoreboard”)
    a Steam eltávolított, mert sértette a közösségi szabályokat.
  - **Kísérlet:** `!ikonteszt <szint> [érme]` (csak root admin, `ScoreboardIconTest.cs`) a saját soron beállítja a
    profilszintet és a kitett érmét (`InventoryServices.Rank[5]`); `!ikonteszt ki` visszaállít.
  - **Csapatlogó** (a tulajdonos kérése, 2026-12-10: a T és a CT logója a szerver logója; 2026-12-10 óta a hatszög-jelvény:
    sötét hatszög, fent piros, oldalt fehér, lent zöld perem, üres közép a pontszámnak): a kattintható
    szavazómenü Workshop-csomagja (`game-server/workshop/cs2hun_vote`, lent) amúgy is felkerül minden játékos gépére,
    ezért a logó ebben utazik: `panorama/images/tournaments/teams/cs2hun.svg` (ezen az útvonalon keresi a játék a
    csapatlogókat, `file://{images}/tournaments/teams/<mp_teamlogo>.svg`; a profi csapatoké is itt van
    `.vsvg_c`-ként). A Tab-táblán, a csapatok pontszáma és neve mögött látszik, halványan (a játék 20%-os
    átlátszósággal rajzolja, `scoreboard.css` → `.sb-team-logo-bg`). Az `mp_teamlogo_1/2 "cs2hun"` 2026-12-10 óta be
    van kapcsolva (a csomag Workshop-frissítése után); részletek: a csomag `README.md`-je („Csapatlogó”).
  - **Neon tábla** (a tulajdonos választása, 2026-12-10: „3 · Neon”, alsó sor nélkül): a falfelirat helyén egy saját fényű
    modell ugyanebből a csomagból (`models/cs2hun/neon_sign.vmdl`, a képét a `scripts/render-neon-sign.js` rajzolja). A
    plugin (`Arena/BrandModel.cs`) előtölti, és csak akkor rakja ki, ha a szerver letöltött Workshop-csomagjában benne van
    (`Arena/AddonVpk.cs` olvassa a VPK tartalomjegyzékét); különben a régi felirat marad. Kapcsoló:
    `game-server/configs/arena.json` → `BrandModel` (igazítás: `BrandModelRotation`, `BrandModelScale`), csak a csomag
    Workshop-frissítése után; részletek: a csomag `README.md`-je („Neon tábla”). Pályánként előre vehető a hely
    (`ArenaConfig.cs` → `MapSigns`): az am_winterbound-on „oldalfal- közép 80”, az am_banana_kat-on 2026-12-10 óta
    „végfal+ 170” (a tulajdonos képe: a T kezdőhely mögötti fehér falra, a zsákrakás fölé; 200-on ferde a fal, a hosszú alacsony fal fölötti
    messzi ház helyett). A ládák és a fedezék minden nézőpontból takarják, ezért a beállított helyen nincs láthatósági
    feltétel (a takarás a naplóban marad); a többi jelöltnek két nézőpontból kell látszania.
- `install-arena`: a K4-Arenas legfrissebb kiadása. Ha a játékszervernek még nincs, a panelen létrehoz egy MySQL-adatbázist
  (`…_arena`), feltölti a plugint a CounterStrikeSharp mappáiba, egy első indítással elkészítteti vele a beállítófájlt,
  beírja az adatbázis adatait, kiveszi a 2v2/3v3 köröket (az ELO csak egy az egy elleni párbajt számol), újraindít, és a
  naplóból ellenőrzi, hogy a plugin betöltődött és elérte az adatbázist. Az adatbázis jelszava csak a beállítófájlba kerül.
- `configure-arena`: az aréna beállításai a tulajdonos döntése szerint (2026-10-27):
  - **botok csak páratlan létszámnál:** a K4-Arenas kiadásában lévő K4-Arenas-Bots kiegészítő (az `install-arena`
    telepíti, a K4-Arenas-szal azonos verzióban) csak akkor küld be egy botot, ha valakinek nem jut ellenfél; páros
    létszámnál nincs bot. Ehhez `bot_quota_mode normal` kell (a K4-Arenas állítja be), ezért a `server.cfg`
    `bot_quota` és `bot_quota_mode` sorai kikerülnek. A fájl többi sora (a napló-továbbítás kulcsa is) változatlan
    marad, és a futás nem írja ki;
  - **nincs altatás üresen** (a tulajdonos döntése, 2026-10-27): a `server.cfg`-be `sv_hibernate_when_empty 0` kerül
    (az esetleges régi sor helyett), mert a SimpleAdmin altatás közben nem működik rendesen. Ha a `server.cfg` nem
    olvasható, nem ír semmit. Az `sv_logecho 0` sort is beírja (lásd `install-addons`);
  - csak a **puska, AWP, pisztoly és Scout** kör (a K4-Arenas `round-settings`-ében), a `!guns` menüben csak puska és
    pisztoly választható (az AWP- és a Scout-kör fegyvere fix); ha az alapkör kikapcsolt kör volt, a puska lesz az;
  - magyar szövegek: `game-server/lang/K4-Arenas/hu.json` (a repóban szerkeszthető), és a `[CS2-HUN]` előtag minden
    nyelvi fájlban (a gyári `[K4-Arenas]` helyett);
  - a CounterStrikeSharp alapnyelve (`core.json` → `ServerLanguage`) magyar: ezen írnak a pluginok annak, aki nem
    választott mást (`!lang`);
  - a játékmód (`game-server/configs/k4-gameconfig.cfg` → a K4-Arenas `gameconfig.cfg`-je, amit minden pálya indulásakor
    lefuttat): 2 mp fagyasztás (a K4 alapja 3), 15 perces pályák, a pályaváltást csak a RockTheVote intézi, és a márka.
    A tábla két csapatneve „CS2HUN.HU” (mindkettő, a tulajdonos kérése, 2026-11-07), mellettük a magyar zászló, a tábla felirata
    „cs2hun.hu/1v1 · discord.gg/cs2hun”. Soronként egy „parancs érték”, megjegyzés csak külön sorban; egy parancs csak
    egyszer szerepelhet, mert különben a K4-Arenas az egész fájlt eldobja. A szkript ezt feltöltés előtt ellenőrzi.
    2026-11-07 óta az `install-addons` is felteszi (ha az aréna fent van).
  Újraindít, és a naplóból ellenőrzi, hogy a plugin betöltődött. Az `install-arena` is alkalmazza a nyelvi részt, mert
  egy frissítés felülírja a nyelvi fájlokat. A körök listája a szkriptben (`K4_ROUNDS`) van; ha egy K4-frissítés
  átnevezné a köröket, semmit nem kapcsol ki, csak figyelmeztet.
- `install-addons`: a kiegészítő pluginok rögzített, kipróbált kiadásai (a szkript `ADDONS` listája), egy feltöltéssel és
  egy újraindítással. Ha van fent valaki, előbb 10 mp-es visszaszámlálás a chatben, utána leáll a szerver, a fájlok a
  leállított szerverre kerülnek, és a végén elindul (2026-12-06 óta; korábban a futó szerverre csomagolt ki, ami már a
  visszaszámlálás előtt kidobta a játékosokat). Ha a telepítés közben hibával áll le, a szerver akkor is elindul. A pluginok:
  - **pályaszavazás** (a karbantartott M-archand-féle RockTheVote a CS2MenuManagerrel; az eredeti, 2024-es abnerfs-féle
    a mostani CounterStrikeSharp-pal nem töltődött be): `!rtv`, `!nominate` (bárki, gyárilag csak VIP), `!nextmap`,
    `!timeleft`, `!maps`, és a pálya végi szavazás. 2026-12-04 óta (a tulajdonos: „egy pálya max. 15 percig tartson, és
    a végén minden felhasználó válasszon a pályák közül, mintha csak egy rtv lett volna; a mostani pályát is vissza
    lehessen választani”) a 15. perc **végén** indul (`ForceMapChange: false`; korábban 3 perccel előtte, játék közben),
    mindenkinek, 15 mp-ig (2026-12-24-ig 30): az összes többi pálya és a **„Maradjon ez a pálya (+15 perc)”** (akárhányszor,
    `MaxMapExtensions: 0`). Közben a saját aréna áll: a párbajok döntetlenül (ELO nélkül) véget érnek, új nem indul, és
    a chat szól, hogy szavazzanak. Ha a „Maradjon” nyer, az aréna megy tovább; különben a RockTheVote a szavazás végén
    pályát vált. **Ha a RockTheVote nem indítja el a szavazást** (2026-12-14, a tulajdonos: „nem sikerült pályát választaniuk a játékosoknak”: a napló szerint napokon át órákig ugyanaz a pálya ment, pl. 12-14-én 10:57 és 18:54 között 30-szor az am_winterbound, a RockTheVote egyszer sem indított szavazást, a plugin 60 mp után lezárta a kört, és a CS2 ugyanazt a pályát töltötte be újra; frissen indított szerveren még ment, később beragadt), a pálya idejének lejárta után 5 mp-cel (`Arena.MapVoteStartSeconds`) a plugin indítja el, a RockTheVote saját `StartVote`-jával (`Arena/MapVotePause.cs`, `KickMapVote`), és a naplóba írja a RockTheVote állapotát (`CS2HUN: a pálya ideje lejárt, de a RockTheVote nem indított szavazást: …`: EofVoteHappening, MapChangeScheduled, bemelegítés, GameStartTime, játszott idő). **Az ok** (a napló, 2026-12-15, 12:16-tól minden pálya végén): a CS2 `GameStartTime`-ja 0, minden állapotjelző hamis, bemelegítés nincs. A RockTheVote a játszott időt a `GameStartTime`-ból számolja, és ha az 0, a játszott idő nála 0, a pálya ideje sosem jár le, ezért a saját időzítője sosem indít (`TimeLimitManager.TimePlayed`). A CS2HUN ilyenkor a pálya indulásától méri az időt, így ő tudja, hogy lejárt. Frissen indított szerveren a `GameStartTime` még be van állítva, ezért ment akkor rendben. **Miért 0** (2026-12-24, a szerver kódjából): a pályán egyetlen kör sem indult el, mert a plugin `KeepMatchStarted` része a pálya elejétől jelezte, hogy a meccs már elindult. Azóta a plugin a pálya elején elindítja a kört (`Arena/MatchStart.cs`; a naplóban: „a pálya első köre elindult”), így a RockTheVote időzítője is megy. A plugin indítása azóta minden pálya végén működik (12-15., 08:22–15:55: 30 pályaindulás, ugyanaz a pálya egymás után egyszer sem; a másik pályára váltó utolsó lépésre nem volt szükség). Ha 60 mp alatt sem jön pályaváltás (`Arena.MapVoteWaitSeconds`), a plugin **egy másik pályára vált** a szavazás listájából (bot nélküli pályára nem; `SwitchToRotationMap`, a chat szól); korábban csak lezárta a kört, és ugyanaz a pálya jött. Ha nincs hová váltani, vagy a váltás 30 mp alatt sem történik meg, lezárja a kört, mint eddig. A naplóban: a `console` művelet „Pályaszavazás és pályaváltás” része (a pályaindulások sorban és a szavazás sorai). A `!rtv` a pálya
    indulása után 1 perccel kérhető. **Szavazás alatt** (2026-12-10, a tulajdonos: „30 másodperc után egyből dobja is be
    őket a választott pályára, aki hamarább választ az pedig ne tudjon mozogni a pályaválasztásig”, és a döntése: az
    aréna álljon): az `!rtv`-vel indult szavazás alatt is ugyanúgy áll az aréna, mint a 15. perc végén (a párbajok
    döntetlenül, ELO nélkül véget érnek), és **aki már szavazott, nem mozoghat** (körülnézni tud), amíg el nem dől, hol
    megy tovább a játék: új pálya nyert → a pályaváltásig; a „Maradjon” nyert → mindenki újra mozoghat, az aréna indul
    (`Arena/MapVotePause.cs`, `MapVoteState.cs`: a RockTheVote 2.4.0 belső neveivel, reflexióval; ha nem olvasható,
    csak a 15. perc végén áll meg az aréna, fagyasztás nélkül). Ha mindenki szavazott, a szavazás a 15 mp előtt véget ér
    (a RockTheVote így működik). A szavazás vége után a RockTheVote 3 mp-cel vált (ennyi idő alatt mindenki látja, melyik
    pálya nyert); az `!rtv` után eddig ez elé jött még 5 mp (`Rtv.MapChangeDelay`), most 0. Ha 30 mp alatt sem jön a
    váltás (`Arena.MapChangeWaitSeconds`), a fagyasztás feloldódik, és az aréna megy tovább. A pályalistát a Workshop-gyűjteményből írja (`név:azonosító`), így egy új pálya után
    elég a gyűjteménybe tenni és újra futtatni. Ugyanezt a listát a CS2HUN plugin pályaváltáskor elküldi a botnak
    (`Arena/MapRotation.cs`, 2026-12-08), és a weboldal (cs2hun.hu/1v1, „Pályák a szerveren”) csak ezeket mutatja. A szavazó többi beállítása (pl. a szavazási arány) a szerveren
    módosítható, az újrafuttatás csak a fenti értékeket állítja vissza. Magyar szövegek: `game-server/lang/RockTheVote/hu.json`
    (a gyári gépi fordításban `{zöldre}` állt a `{green}` színkód helyén: a pályaváltás üzenete kivételt dobott, a pálya
    nem váltott, a 15. perc végén a CS2 saját szavazása váltott pályát, és utána senki nem tudott csapatba lépni);
  - **hirdetések** (Advertisement): `game-server/configs/Advertisement.json` – 2026-12-22 óta nincs egy sem (`"Ads": []`): az
    5 percenként mindenkinek menő sorok helyett a CS2HUN ad személyes tippet két párbaj között (`Chat.cs`,
    `docs/chat-uzenetek.md`). A plugin az országadatbázis (GeoLite2) miatt marad fent. **Üdvözlés nincs** (`"WelcomeMessage":
    null`, a tulajdonos kérése, 2026-11-07 este: belépéskor csak egy sor legyen, lásd lent); ha valaki visszatenné, a
    telepítő feltöltés előtt piros. Ha egyszer mégis kellene: az üdvözlésben a `{SILVER}`/`{BLUEGREY}` szín kódja maga is
    sortörés (2026-10-30-án ezért esett szét az első sor);
  - **admin** (CS2-SimpleAdmin a MenuManager, PlayerSettings és AnyBaseLib függőségekkel): kirúgás, kitiltás,
    némítás, pályaváltás. Az `!admin` 2026-12-24 óta a CS2HUN adminpanelje (`docs/kozepso-panelek.md`, 7. pont); a SimpleAdmin saját
    menüje `!saadmin` néven a tartalék (`Commands.json`, a telepítő írja). A játékszerver MySQL-adatbázisát használja, magyar idővel; magyar szövegek:
    `game-server/lang/CS2-SimpleAdmin/hu.json`, és a `!adminhelp` magyar súgója: `game-server/configs/admin_help.txt`.
    **Az adminok a Discord-rangból jönnek** (a tulajdonos döntése, 2026-10-30): a saját plugin (CS2HUN, lent) percenként
    lekéri a bottól, ki admin, és a rangja szerint ad jogot. A rangok jogai és a parancsok: `docs/admin-kezikonyv.md`.
    A `game-server/configs/admins.json` 2026-12-16 óta üres (a tulajdonos kérésére kikerült belőle, lásd „Egy játékos
    adatainak törlése”); a telepítő a szerveren lévő mellé teszi, így a szerveren kézzel felvett adminok megmaradnak. A parancsjogok a jóváhagyott lépcsőhöz igazítva
    (`game-server/configs/admin_overrides.json`: a `!rr` és a `!vote` Admintól, az átnevezés és az IP-kitiltás
    FőAdmintól); a szerveren felvett egyéb felülírások megmaradnak;
  - **saját plugin (CS2HUN)**, `game-server/plugin/CS2HUN` (C#, CounterStrikeSharp 1.0.378, .NET 10). A munkafolyamat
    minden `install-addons`-nál lefordítja (`dotnet publish`); a PR-okon a `tests.yml` `plugin` jobja ellenőrzi, hogy
    fordul-e. Amit tud:
    - **Az összeomlások oka: a MaxMind.Db könyvtár** (2026-11-02). A szerver kétszer omlott össze, mindkétszer pontosan
      akkor, amikor a plugin a MaxMind.Db könyvtárral megnyitotta az országadatbázist:
      - #140 (2026-11-01): a megnyitás a plugin betöltésekor volt. A napló a „Loading plugin CS2HUN” sornál megszakadt, a
        „Finished loading” sor nem jelent meg. A plugint visszaállítottuk (#141).
      - #142 (2026-11-02): a megnyitás az első belépéskor volt. A szerver akkor omlott össze, amikor a tulajdonos
        csatlakozott (a csapatválasztó menünél), kétszer egymás után, utána offline maradt. Visszaállítás: #145.

      A CounterStrikeSharp naplójában egyik esetben sincs hiba: a CS2 folyamata omlott össze, nem egy elkapható kivétel
      jött. A szerveren az Advertisement plugin a könyvtár egy másik változatát (4.1.0) hozza, a mienk 4.3.4 volt.
      Ellenpróba: a #139-es pluginnal (ország nélkül) a tulajdonos 2026-11-02-én 19:36-kor csatlakozott, csapatot
      választott és játszott, 19:52-kor pályaváltás is volt, összeomlás nélkül.

      Ezért az országadatbázist a saját olvasó (`MmdbReader.cs`) olvassa:
      - nincs külső könyvtár és fájlleképezés: a fájlt egyszer a memóriába olvassa;
      - minden hiba közönséges kivétel, amit a plugin elkap.

      Az ország 2026-11-07 óta be van kapcsolva (`ShowCountry: true`), a saját olvasóval.
      Óvatosságból megmaradt a szabály: játékost/entitást a plugin csak a pálya betöltése után kérdez le (`MapReady`).
    - **Az országadatbázis-olvasó próbája** (`scripts/geoip-test`): a valódi GeoLite2-Country.mmdb-n (a rögzített
      Advertisement-kiadásból) 20 000 véletlen és több ismert IP-címre összeveti az eredményt a MaxMind hivatalos
      könyvtáráéval, és sérült, levágott vagy szemét fájllal is kipróbálja. A könyvtár csak itt kell, a pluginba nem
      kerül. A `tests.yml` `plugin` jobja lefuttatja, és piros, ha a plugin mellé MaxMind-könyvtár kerülne. Kézzel:
      `dotnet run --project scripts/geoip-test -c Release -- <GeoLite2-Country.mmdb>`.
    - **Rangkép a táblán** (a tulajdonos döntése, 2026-11-01): a bot ELO-jából (ugyanaz, mint az állapotkártyán és a
      cs2hun.hu/1v1 oldalon) a CS2 versenymódjának 18 fokozatú rangképe a név mellett (`CompetitiveRankType = 12`). A név
      elé nem kerül címke. A határok (`SkillGroupElo`, 17 szám; 2026-12-15 óta a felső hat határ lejjebb került – ELO 4, a
      tulajdonos jóváhagyásával: a legjobb ELO 940 volt, így a felső négy rangot senki sem érhette el –: Master Guardian Elite 740,
      Distinguished 810, Legendary Eagle 870, Legendary Eagle Master 920, Supreme 960, Global Elite 1000-től; a sávok középen a
      legszélesebbek, felfelé szűkülnek, csak lejjebb kerültek, így senki sem esett vissza. 2026-12-05 és 12-15 között **fokozatos**: Silverben 40, Gold Novában 70, Master
      Guardianben 90, Legendary Eagle-ben 110 pontonként, a Supreme és a Global Elite 130 és 150 ponttal feljebb – a
      tulajdonos: „az elején könnyen lépjenek rangot az emberek Silver Elite Masterig, utána már nehezedjen … szép
      fokozatosan, mint a játékban”; 2026-12-05 és 12-07 között hozzá **rangszorzó** is volt a pontokra – Silverben a
      győzelem 1,5-szörös, a vereség 0,5-szörös, Gold Novában 1,25 és 0,75 –, ezt az ELO 2 megszüntette, lásd
      Pontszámítás). 2026-12-04 és 12-05 között Silver Elite Masterig 50, onnan 100 pontonként; 2026-12-03 és 12-04 között végig 100-asával – „túl hamar lehet rangot lépni és túl hamar lehet lebukni”;
      2026-12-01 és 12-03 között 35-ösével; a szerverre az
      `install-addons` viszi fel a `game-server/configs/arena.json`-ból, hogy a bot és a weboldal határaival egyezzen).
      **Rangvédelem** (2026-12-03): aki elért egy rangot, csak akkor esik vissza, ha az ELO-ja 25 ponttal a rang határa
      alá kerül (`src/services/arenaTiers.js`, `protectedTierIndex`; egy esésnél legfeljebb a védelmi sávig). A megszerzett
      rangot a bot tárolja (`arena_players.rank_tier`, -1 = még nincs; szezonváltáskor törlődik), és minden helyre
      elküldi (`tier`: a plugin `/players` és `/duels` válaszában, a weboldal toplistájában és profiljában, a Discord
      állapot- és profilkártyáján); a tábla rangképe ezt mutatja, ha nincs, az ELO-ból számol:

      | ELO | Rang | ELO | Rang |
      | --- | --- | --- | --- |
      | 0– (kezdés) | Silver I | 480– | Gold Nova Master |
      | 40– | Silver II | 570– | Master Guardian I |
      | 80– | Silver III | 660– | Master Guardian II |
      | 120– | Silver IV | 740– | Master Guardian Elite |
      | 160– | Silver Elite | 810– | Distinguished Master Guardian |
      | 200– | Silver Elite Master | 870– | Legendary Eagle |
      | 270– | Gold Nova I | 920– | Legendary Eagle Master |
      | 340– | Gold Nova II | 960– | Supreme Master First Class |
      | 410– | Gold Nova III | 1000– | Global Elite |

      **Ranglépés** (2026-12-04, a tulajdonos: „hívja fel a játékos figyelmét egy hanggal meg középen egy animációval
      is”): a bot a párbajok hírfolyamában a győztes párbaj előtti rangját is küldi (`winnerTierBefore`); ha az új nagyobb,
      a plugin (`Arena/RankUp.cs`, `Arena/RankUpBanner.cs`) a győztesnek:
      - hangot játszik (`RankUpSound`, alapból `UIPanorama.gameover_newskillgroup`, a versenymód „új rang” hangja; ha a CS2
        nem ismeri, az `Arena.SpecialSound`);
      - a képernyő közepén 4 mp-es (2026-12-05-ig 5) animációt mutat: nagyban, aranyban „RANGLÉPÉS” (2026-12-05-ig kicsiben, betűnként, a tulajdonos: „lehetne nagyobb, kiemeltebb, mert most alig látszik”), alatta nagyban az új rang a csoport színében (két
        fehér villanás, új rangcsoportnál még egy, utána csillogás). Más nincs rajta (2026-12-05, a tulajdonos: „alul nem
        kell kiírni, hogy melyik rangból melyikbe lépett, elég csak annyi, hogy ranglépés és a rang”; az „ÚJ RANGCSOPORT”
        fejléc is kikerült: „nagyon hülyén hangzik”). 2026-12-20 óta (a tulajdonos: „két középső panelt küld a rendszer … jelenjenek meg
        … egymással harmonizáló, egységes formában”) a ranglépés és a párbaj kártyája **egy panel**: ha a kártya kint van,
        vagy közben jön, ugyanabban a dobozban, méretváltás nélkül előbb 1,8 mp ranglépés, utána a kártya, a felső sorában
        az új ranggal („▲ MASTER GUARDIAN I”; `CenterShow.cs`, `ShowRankUpWithDuel`). Egyedül 4 mp; ha utána 15 mp-en belül
        jön a következő kártya, annak a felső sorában is ott az új rang. Eddig a kártya megállt, és a 4 mp-es ranglépés után
        folytatódott: két külön panel egymás után;
      - és egy sort ír a chatbe (Gold Nova I-től mindenkinek, alatta csak neki). Kikapcsolás: `RankUpEffect: false`. Kipróbálás (root): `!ranglepes [rang 1–17]`.

      2026-12-23 és 24 között egy saját TAB-tábla takarta el a gyárit. A tulajdonos visszakérte a gyárit (2026-12-24: „nem
      lehet megfelelően rákattintani a játékosokra és megnyitni a profiljukat”): a saját panelen a CS2 nem ad profilt, némítást
      és barátkérést, a gyárin jobb klikk után mindez ott van. A saját tábla ezért teljesen kikerült.

      A CS2 a rangokat csak akkor rajzolja ki, ha a szerver „felfedi” őket, és csak 10 győzelemtől.
      - **Felfedés:** amíg valaki nyomva tartja a TAB-ot, a plugin minden képkockán elküldi neki a
        `CCSUsrMsg_ServerRankRevealAll` üzenetet.
      - **Győzelmek:** a győzelmek száma mindig 10. Így a valódi győzelem–vereség itt sem látszik.
      - **A mezők őrzése:** a CS2 maga is írja a rangmezőket, pl. csapatváltáskor, a K4-Arenas pedig minden körben csapatot
        vált. Ezért a plugin minden képkockán ellenőrzi őket, és ha eltérnek, visszaírja.
      - **Előzmény:** 2026-11-07-én a tulajdonos táblájáról hiányzott a rang. Akkor a plugin csak frissítéskor írta be a
        mezőket, és a felfedést csak a TAB lenyomásakor egyszer küldte el. Ezt a működő rang-pluginok (a
        partiusfabaa/cs2-ranks FakeRank modulja) mintájára javítottuk.
      - **Villogás 4 játékosnál** (a tulajdonos jelezte, 2026-11-07; 2 játékosnál nincs). A CS2 táblája (scoreboard.js,
        „skillgroup”) csak akkor rajzolja újra a rangképet, ha a rangérték változik, és 0-nál elrejti. A felfedő üzenet
        önmagában nem rajzol újra semmit, a villogás tehát azt jelzi, hogy valami más is átírja a mezőket. A telepített
        pluginok közül egyik sem írja őket (a kiadásaikban nincs ilyen mező). Ezért a plugin most méri: ha a legutóbb általa
        beírt értéket más átírta, percenként egy sor kerül a naplóba („a táblán a rangot más is átírta az utolsó
        percben … típus/rang/győzelem …”), amit a `console` művelet mutat. Ebből derül ki az ok, és ehhez igazítjuk a
        javítást.
        - **Az ok** (mérés, 2026-11-08, 8 játékossal): a CS2 minden játékosnál 6 képkockánként (percenként ~640-szer) 0-ra
          írja a rangot és a győzelmeket (típus/rang/győzelem 12/0/0). Az `OnTick`-ben (a CounterStrikeSharp-ban a játék
          képkockája után) visszaírt érték így is időnként 0-ként ment ki: a rangkép eltűnt, és a kliens a helyén mást
          mutatott (a tulajdonos videóján váltakozó, halványuló rangképek).
        - **A javítás:** a plugin közvetlenül az entitások frissítése után (`OnServerPostEntityThink`) írja vissza a
          mezőket. Az 5 percenkénti naplósor („rang a táblán, utolsó 5 perc: a játék átírta … ; a küldés után is átírva:
          …”) második fele mutatja, hogy a visszaírás után átírta-e még valami: ha ott „senkinél” áll, a javítás működik.
        - **A fő ok** (a tulajdonos megfigyelése, 2026-11-08: „Ha ESC-et nyomok … nem villognak, de ha TAB-ot, úgy igen!”):
          a plugin addig minden képkockán (másodpercenként 64-szer) elküldte a „rangok felfedése” üzenetet, amíg a TAB
          nyomva volt, és a kliens minden alkalommal újrarajzolta a rangképeket. Most csak a TAB lenyomásakor, és fél
          másodperc múlva még egyszer (`RankRevealGate.cs`, próba: `scripts/arena-core-test`). Ha így a rangok nem
          jelennének meg a TAB-on, a felfedés ütemén kell állítani, nem a mezőkön.
        - **Hirtelen TAB-nál felvillanó rangok** (2026-12-04, a tulajdonos: „ha hirtelen megnyomom a TAB-ot, még most is egy
          kicsit megvillannak a rangok”): a CS2 táblája (`scoreboard.js`, „skillgroup”) a rangképet csak a felfedés után
          mutatja, addig elrejti. A tábla a lenyomáskor azonnal kinyílik, a felfedő üzenet viszont csak egy ping múlva ér
          oda: addig nincs rangkép, utána előugrik. A szerver által küldött érték közben végig jó volt (a naplósor szerint
          „a küldés után is átírva: senkinél”). Most a TAB nélkül is megy egy felfedő üzenet másodpercenként (a csukott táblán
          ez nem rajzol semmit, mert a rangkép csak értékváltozáskor rajzolódik újra), így a felfedés már ott van, mire a
          TAB-ot lenyomja. Lenyomva tartva marad a régi ütem. 2026-12-06-án a tulajdonos szerint rövid TAB-nyomásra még
          mindig megvillannak (hosszan tartva nem): kipróbáláshoz játékosonként választható mód, `!rangfelfedes 1|2|3`
          (csak `@css/root`): 1 = alap (fent), 2 = csak előre (TAB nélkül fél másodpercenként, lenyomáskor nem; ha ettől
          megszűnik, a lenyomáskori felfedés rajzolta újra a rangokat), 3 = csak lenyomáskor (egyszer, előre nem). A
          kiválasztott mód kilépésig marad, a napló írja („rangfelfedés-próba”). A tulajdonos kipróbálta: „!rangfelfedes 2 jól
          működik” – 2026-12-06 óta **a 2-es az alap** mindenkinél (a lenyomáskori felfedés rajzolta újra a rangokat); az 1-es
          („régi”) és a 3-as próbának megmaradt. Utána: „a TAB jól működik, de ha ESC-et nyomok, azzal már nem” – az ESC-menü
          tábláján a 2-es mód fél másodpercenkénti felfedése rajzolja újra a rangokat. Próbának a 4-es mód: csak akkor megy
          előre felfedés, ha a játékos épp mozgás- vagy lőgombot nyom (ESC-menüben nem, TAB-bal nem). A tulajdonos kipróbálta
          („a !rangfelfedes 4 is működött”): 2026-12-06 este óta **a 4-es az alap** mindenkinél; az 1–3 próbának megmaradt;
        - **A bot rangja** (2026-12-04, a tulajdonos: „sokszor a botra is akar adni rangot”): a CS2 a kilépett játékos helyét
          (a játékos-entitást) újra kiosztja, és a bot vagy az új belépő az előző gazda rangját örökölhette, mert ezeket a
          mezőket a plugin nem írta. Most a botnál és a még ELO nélküli játékosnál is írja: 0, vagyis nincs rangkép
          (`ScoreboardRanks`, `RankRevealGate.cs`).

      `ScoreboardRank: "premier"` esetén a régi Premier-féle szám (maga az ELO) látszik.

      Zászlót a CS2 táblája nem tud mutatni: nincs rá oszlop, és saját képet a szerver nem tud a játékosnak küldeni. Az
      ország a belépési üzenetben látszik.
    - **Belépés** (a tulajdonos döntése, 2026-11-01): „Rupa csatlakozott · Magyarország · 868 ELO · 7. hely” (aki még
      nem járt itt: „X most jár itt először”). Az ország az IP-címből jön, a szerveren már meglévő GeoLite2 országadatbázisból (az Advertisement plugin
      csomagjáé, `plugins/Advertisement/GeoLite2-Country.mmdb`; `GeoIp.cs`, `MmdbReader.cs`): az IP nem megy ki a gépről,
      és nem jelenik meg, csak az ország neve (magyarul, ha ismert). A CS2 chatje képet nem tud mutatni, ezért zászló
      helyett az ország neve áll. Ha nem tudni (pl. LAN), ország nélkül. `ShowCountry: false`-szal kikapcsolható; akkor:
      „Rupa csatlakozott · 868 ELO · 7. hely”. SteamID nincs benne;
      a gyári be- és kilépő, valamint csapatváltó üzenetek nem jelennek meg (a K4-Arenas minden körben csapatot vált).
    - **A chat üzenetei** (a tulajdonos kérése, 2026-12-22: átvizsgálás és nagyobb frissítés): a teljes leltár, az elvek és az
      ismétlődések okai: `docs/chat-uzenetek.md`.
    - **Belépéskor egyetlen chat-sor** (a tulajdonos kérése, 2026-11-07 este: „Csak egy sor legyen!”): a belépési
      üzenet mindenkinek (fent). Az Advertisement üdvözlése ki van kapcsolva. Aki először jár itt, 2026-12-22 óta három
      sornyi üdvözlést kap, csak ő látja.

      A K4-Arenas belépéskor még három sort írna ki (várólista, AFK, `!guns`/`!rounds`), és minden kör elején egy
      „Aréna: 1 · ellenfél: … · kör: …” sort. Ezeket nem lehet kikapcsolni.
      - Ezek a szövegek a magyar nyelvi fájlban (`game-server/lang/K4-Arenas/hu.json`) egy láthatatlan jelölővel
        (`\u200b\u2060`) kezdődnek.
      - A CS2HUN chat-szűrője (`ChatFilter.cs`, a CounterStrikeSharp `HookUserMessage`-ével, a TextMsg üzeneten) a
        jelölős üzeneteket nem engedi ki. A kör adatai középen ugyanúgy megjelennek.
      - **A szűrő a pálya betöltésekor kapcsol be**, és ezt a naplóba is beírja („CS2HUN: a chat-szűrő bekapcsolt”; a
        `console` művelet a CS2HUN sorait külön mutatja). Az első változat (#156) a plugin betöltésekor kapcsolt be, és
        élesben nem nyelt el semmit: a CounterStrikeSharp szerint az üzenettípus azonosítója akkor még nem kérdezhető le.
      - Ha a szűrő nem indulna el, a sorok ugyanúgy látszanak, mint addig.
      - Az aréna magyar szövegeit az `install-addons` is felteszi, ha az aréna fent van.
    - **Nincs bemelegítés** (a tulajdonos kérése, 2026-11-07): a meccs rögtön indul. A játékmódban `mp_warmuptime 0` és
      `mp_do_warmup_period 0`, de a K4-Arenas ezt csak a pálya indulása után futtatja, amikor a CS2 a bemelegítést már
      elkezdte. Ezért a CS2HUN (`Warmup.cs`) a pálya indulása után és minden belépéskor lezárja (`mp_warmup_end`), ha
      tart; a naplóban: „CS2HUN: a bemelegítés kimarad”. `SkipWarmup: false`-szal kikapcsolható.
    - **Egy párbaj legfeljebb 60 mp** (a tulajdonos döntése, 2026-11-07): `mp_roundtime`, `mp_roundtime_defuse` és
      `mp_roundtime_hostage` 1 perc a játékmódban. A K4-Arenas körökre épül: új ellenfelet csak akkor ad, ha minden aréna
      végzett, így a gyors párok legfeljebb kb. 1 percet várnak a lassúakra. Ha a 60 mp alatt nincs győztes, döntetlen: a
      K4 mindkét játékost vesztesnek sorolja (egy arénával lejjebb kerülnek), az ELO nem változik.
      - **Azonnali új ellenfél** (a halál után rögtön, a többiekre várás nélkül; a tulajdonos kérdése, 2026-11-07) a
        K4-Arenas-szal nem oldható meg: a plugin egész rendszere a körökre épül, nincs rá beállítás, és a megosztott
        felülete (K4-ArenaSharedApi) sem enged ilyet.
    - **Saját aréna** (a tulajdonos döntése, 2026-11-08: „mint az XPlay-en”, hasonló ELO-jú ellenféllel, saját
      adatbázis-táblákkal a `!guns`/`!rounds` beállításaihoz). Kapcsoló: `game-server/configs/arena.json`
      (`"Mode": "k4"` vagy `"instant"`); az `install-addons` (és az `install-arena`, `configure-arena`) a CS2HUN
      beállításába írja, és „instant” módban a K4-Arenast és a bot-kiegészítőjét a `plugins/disabled` mappába teszi (a
      CounterStrikeSharp az ottaniakat nem tölti be); „k4”-re visszaállítva onnan vissza.
      - **Működés** (`game-server/plugin/CS2HUN/Arena/`):
        - a CS2-kör nem ér véget (`cs2hun-arena.cfg`: `mp_ignore_round_win_conditions 1`, a plugin minden pálya
          indulásakor lefuttatja); a pálya ideje (`mp_timelimit`, 15 perc) végén az aréna megáll a pályaszavazás idejére
          (fent, pályaszavazás), és ha nem jön pályaváltás, a plugin zárja le a kört;
        - az arénák a pálya kezdőpontjaiból (`ArenaLayout.cs`: a legközelebbi ellenséges kezdőpontok távolságának
          mediánja szerint csoportosít, a K4-Arenas elvével, saját kóddal). Mentőlépés (2026-12-01): ha egy arénára 16 vagy
          több kezdőpont jutna (a szorosan egymás mellé épített „[Multi1v1]” pályákon, pl. am_arctic, am_snow,
          aim_redline_snow, így 1 aréna lett), minden kezdőpont csak a legközelebbi ellenfeléhez kötődik, és két csoport
          csak akkor egy aréna, ha a T-k és a CT-k is nagyon közel vannak; a megszokott pályákon ez nem fut;
        - ha valaki meghal (vagy a párbaj 60 mp alatt sem dől el), 1,5 mp múlva mindketten a várakozók közé kerülnek, és a
          párosító (`Matchmaker.cs`) a legjobb pontszámú szabad játékost adja. **Pontozós párosító** (2026-12-05, a
          tulajdonos: „4-en játszottunk, és folyamatosan csak egy ember ellen dobott össze … fair legyen, de mégis egy
          kicsit váltakozó”): pontszám = ELO-különbség + büntetés a friss ellenfelekért (az utolsó 5 ellenfélből, a
          legutóbbi 600, utána 300, 150, 100, 50 pont, mindkét játékos listájából). Az előző ellenfelet csak akkor kapja
          vissza, ha 2 mp alatt senki más nem szabadult fel (ha már sorban játszottak egymás ellen, 4,5 mp; 2026-12-07-ig 5,
          12-08-ig 4,5 mp, sorozatban 9–10 mp, `Arena.FreshOpponentWaitSeconds`), és rögtön, ha senki más nem játszik (két
          játékosnál nincs üres várakozás). Fair párosítás: ha a legjobb szabad ellenfél is 250 ELO-nál messzebb van, de egy
          épp párbajozó játékos feleannyira sincs, legfeljebb 2 mp-et vár rá (12-08-ig 3). **Elsőbbség** (2026-12-07, a
          tulajdonos: „bizonyos esetekben indokolatlanul sokáig tart, mire a játékos megfelelő ellenfelet kap”): aki már 3 mp
          (12-08-ig 5 mp) óta vár, azt a fair-szabály nem tartja vissza, a legjobb szabad ellenfelet kapja. **Felső határ**
          (2026-12-08, a tulajdonos: „ne menjen 5 mp fölé, sőt jó lenne, ha mindig 1,5–2 mp lenne”): aki 4,5 mp óta vár, a
          legjobb szabad ellenfelet kapja, akkor is, ha az visszavágó, a bot vagy messze van ELO-ban (`Matchmaker.MaxWaitMs`;
          az értékek 12-08 óta állandók, nem beállítások). Az ok a 2026-12-07-i naplóból: 1112 párosításból 127 várt 5 mp
          fölött, szinte mind 3–4 játékosnál (3 ember és a bot, vagy 4 ember), 9–10,2 mp-es csúccsal: a sorozatban
          kétszeresére, háromszorosára nőtt visszavágó-várakozás. A két 33 mp-es várakozás (20:13, 21:11) a pályaszavazás
          volt: amíg tart, nincs párosítás, és ha a pálya maradt, a várakozás a szavazás idejét is tartalmazta; most a
          szavazás után újraindul (`Matchmaker.Restart`). Szimulációval (2–12 mp-es párbajok, 2–10 játékos, páratlan
          létszámnál a bottal, 4 × 60 perc): a leghosszabb várakozás 7,5–9,8 → 4,5 mp, 5 mp fölött 1,4–4,8% → 0, 2 mp fölött
          43–52% → 17–23%, az átlag 1,9–2,2 → 1,4–1,7 mp. Az ára: több visszavágó (3–4 játékosnál 21–22 → 45%, 8–10
          játékosnál 6–9 → 25–27%), és a harmadik egymás utáni ugyanazzal 3–4 játékosnál 1,5 → 12–14% (ez is csak 4,5 mp
          várakozás után). Az ok, amit a szimuláció megtalált: a
          fair-szabályt a később érkező szemszögéből is nézte, így a régóta váró, eltérő ELO-jú játékost az újak rendre
          „átugrották” (szétszórt ELO-nál 10–14,5 mp várakozás). Most (30 perces szimuláció, 4–12 játékos, 0–1200 és
          150–1500 ELO): a leghosszabb várakozás 9–10 mp, a játékosok 90%-a legfeljebb 4,5–4,8 mp-et vár (eddig 5), az
          átlag 3–8%-kal kevesebb; a párok ELO-különbsége legfeljebb 4%-kal, a visszavágók aránya 2–3 százalékponttal több,
          a leghosszabb sorozat ugyanazzal nem nőtt. A plugin a betöltéskor kiírja a tényleges beállításokat („CS2HUN:
          párosítás: …”), a percenkénti aréna-sorban pedig a várakozást is („várakozás a sorban: N párosítás, átlag, leghosszabb,
          2 mp fölött, 5 mp fölött”). A kamu adatos szimulációban (`scripts/arena-core-test`) 4 játékosnál a
          visszavágók aránya 63%-ról ~25%-ra, a leghosszabb sorozat ugyanazzal 11-ről 3–4-re esett, az átlagos várakozás
          ~2,5 mp. (2026-12-04 és 12-05 között a visszavágó 2 mp után jött, ezért négy játékosnál szinte mindig a saját
          ellenfelét kapta vissza mindenki.) **Harmadszor egymás után nem** (2026-12-15, a tulajdonos: „amikor négy játékos tartózkodik a szerveren, a párosítás gyakorlatilag mindig ugyanúgy történik … a párok egyáltalán nem váltakoznak”, és a döntése: ezért néha 5 mp-nél tovább is várhatnak): két ember, aki már kétszer egymás után játszott, csak akkor kerül harmadszor össze, ha senki más nem játszik és nem is vár (pl. ketten vannak), vagy 20 mp alatt sem szabadult fel senki más (`Matchmaker.StreakBreakMaxWaitMs`); ez a 4,5 mp-es felső határ kivétele. A bottal játszott sorozatra nem vonatkozik. Az ok: négy játékosnál két párbaj fut egyszerre, és a cseréhez a kettőnek 2, illetve 4,5 mp-en belül kellett véget érnie, ami ritka; szimulációban a párbajok ~49%-a volt visszavágó, ~19%-a legalább a harmadik egymás után ugyanazzal, a leghosszabb sorozat 8. Most (szimuláció, 4 játékos): visszavágó ~38%, harmadik egymás után 0, leghosszabb sorozat 2; az átlagos várakozás nem nőtt (1,9 → 1,8 mp, mert a két pár ettől összehangolódik), a várakozások ~7%-a 5 mp fölött (legfeljebb a másik párbaj végéig, jellemzően 5–15 mp). 3 ember és a bot, 6 és 10 játékos: a leghosszabb sorozat 5/5/3 → 2, az átlagos várakozás legfeljebb 0,2 mp-cel több. A percenkénti aréna-sor 12-15 óta a visszavágókat is számolja („visszavágó N (M harmadszor egymás után, K emberi párbajból)”), a `console` művelet „Párok váltakozása” sora összesíti. **Az újraéledési szünet is „játszónak” számít** (2026-12-15 este; élesben a fenti szabály után is 91% visszavágó volt, 82% legalább a harmadik egymás után, és egy elfogadott `!párbaj` párja más ellenfelet kapott): a párbaj vége és a visszatérés közötti 1 mp-ben (`RespawnDelaySeconds`) a párosító eddig senkit sem látott, ezért a várakozó két ember ilyenkor rögtön újra egymást kapta, és a `!párbaj` / `/kihívás` párjára váró sem várt tovább. Most ezek a játékosok is számítanak (`Arena/ReturningPlayers.cs`, legfeljebb 3 mp-cel a várt visszatérés után). A szimuláció az 1 mp-es szünettel: a régi változat 99% visszavágó, sorozat 69 (mint élesben), az új 37%, sorozat 2. A párbaj vége után 1 mp-cel jön az új ellenfél, és a párosítás rögtön lefut, amint valaki a
          várakozók közé kerül, nem csak a 0,25 mp-es ütemben (2026-12-04, a tulajdonos: „valamivel lehetne gyorsabb a
          játékostalálás … gördülékenyebben”; előtte 1,5 mp és 4 mp, két játékosnál minden párbaj előtt ~5,5 mp;
          `RespawnDelaySeconds`, `RematchWaitSeconds`; 2026-12-23 óta az 1 mp-ből az utolsó 0,25 a párosítás után telik el,
          lent: „A győztes kezének pihenője”). Átnézés a gyors váltások miatt (2026-12-05, a tulajdonos: „ne
          menjen a szerver rovására … semmi bug ne keletkezzen ebből”): ha egy pár mégsem kap arénát (kevés arénás pályán
          sok játékos), a régi helyére kerül vissza a sorban, és a negyedmásodperces ütemben jön az újabb próba (nem
          képkockánként, és az „ellenfél keresése” kártya sem indul újra; `Requeue`);
        - a győztes az arénájában vár, az új ellenfél oda érkezik, kivéve ha van kisebb sorszámú szabad aréna: akkor
          mindketten oda kerülnek (lent); az egyik fél T, a másik CT, így a bot
          ELO-számolása változatlan (minden ölés két ellenkező csapatú játékos között egy párbaj);
        - más arénák játékosai nem sebezhetik egymást (a CounterStrikeSharp `OnPlayerTakeDamagePre` figyelője);
        - **csak népszerű fegyverek, mindkét játékosnak ugyanaz** (a tulajdonos kérése és javaslata, 2026-11-08;
          2026-11-09: „a Rifle körökben ne legyen elérhető a Desert Eagle”, új Pistol kör, a Deagle-kör önálló marad):
          a körök az `Arena.Rounds`-ban (CS2HUN.json; `Category`, `Weight`). Előbb a kategória jön a köreinek összesített
          súlya szerint: **Rifle** ~72% (AK-47 22, M4A1-S 11, M4A4 11, AWP 17, SSG 08 17; csak a rifle, pisztoly
          nélkül), **Pistol** ~11% (USP-S, Desert Eagle, Glock-18, 4–4; csak a pisztoly), **Desert Eagle-kör** ~9% (10; a
          Pistol körök Desert Eagle-jével együtt a Desert Eagle összesen ugyanannyiszor jön, mint eddig), kés ~5%,
          **R8 Revolver-kör** ~3% (3; csak R8 Revolver, késsel). 2026-12-04, a tulajdonos: „Kevesebb legyen a különleges zeus
          kör és add hozzá különleges körként a R8 Revolver köröket is”: az R8 Revolver-kör új. **Zeus-kör nincs** (2026-12-09,
          a tulajdonos: „a zeus köröket vedd ki teljesen nem kell zeus mostantól”; előtte ~1%): a sorsolás és a `!guns` egy
          régi szerveroldali kör-lista Zeus-körét is kihagyja (`ArenaWeapons.ActiveRounds`), és ha valakihez mégis Zeus
          kerülne, a plugin elveszi (`EnforceLoadout`).
          Utána a kategórián belül egy fegyver, amit mindkét játékos bekapcsolt (`!guns`, lent). Más lőfegyver nincs.
          Páncél, sisak (`ArenaLoadout.cs`), a Pistol körök kivételével: ott nincs páncél és sisak (2026-12-05, a tulajdonos:
          „A pisztoly körökben ne legyen pajzs, tehát egy fejlövés legyen elég”; a USP-S és a Glock-18 fejlövése sisakkal nem
          ölt). Aznap korábban (#307) a kérés félreértésével az ellenkezője ment ki (az első fejlövés nem ölt), az visszavonva.
          **Pontosan egy előhúzás** (2026-12-06, a tulajdonos: „a játékos sok esetben kétszer veszi elő ugyanazt a fegyvert
          spawnolás után”): a WeaponPaints (build-466) minden kiosztott fegyverre kétszer tette rá a skint, rögtön
          (`OnGiveNamedItemPost`) és egy szerverütemmel később (`OnEntitySpawned` → `NextWorldUpdate`), mindkétszer új
          tárgy-azonosítóval (ItemID) és modell-beállítással; ha a második a kézbe kerülés után ért a gépre, a játék újra
          elővette a fegyvert. A CS2HUN a késleltetett másodikat kiveszi (`WeaponPaintsBridge.DisableDeferredSkin`: a
          WeaponPaints `OnEntitySpawned`-figyelője, betöltés után 3 mp-cel és minden pálya elején; a napló egyszer írja, hogy
          sikerült-e). Az arénában minden fegyver GiveNamedItem-mel jön, ott az első rátétel adja a skint.
          **Kés nélküli születés** (2026-12-06, a tulajdonos: „először automatikusan előveszi a kést, majd szinte azonnal
          átvált … ne legyen semmilyen dupla fegyverelővétel”): az ok a játék születéskor adott kése volt: a skinplugin
          (WeaponPaints, `OnItemPickup` → `GiveOnItemPickup`) lecseréli, és a játékos gépének `slot3`-at küld, ami a ping miatt
          a kör fegyvere után ér oda. Ezért `mp_t_default_melee ""` / `mp_ct_default_melee ""` (`cs2hun-arena.cfg`): születéskor
          nincs kés, a CS2HUN a kör fegyverét adja, utána a kést; ekkor már két tárgy van nála, és a skinplugin nem küld
          `slot3`-at. A játékos rögtön a kör fegyverével (pisztolykörben a pisztollyal) születik, váltás nélkül.
          2026-12-06 óta **nincs** előre „kés, majd fegyver” újrahúzás (a tulajdonos: „spawnolásnál van, hogy kétszer veszi
          elő a fegyvert”; amióta a parancs a játékos gépének megy és tényleg hat, kétszer látszott az előhúzás), csak a lenti
          kés-őr vált, ha kés került a kézbe. Előtte: a fegyver a párbaj elején kicsivel a kiosztása után (0,3 mp) újra elő
          volt húzva (kés, majd a kör fegyvere; `RedeployWeapon`): 2026-12-05-én, a tulajdonos képén, az SSG 08 rossz tartásban volt (a cső szembe nézett, a két kéz
          széttárva, mint az előző kör R8 Revolverénél), mert a skinplugin a kiosztás közben cseréli a fegyvert (a valódi ok valószínűleg más: lent,
          „A győztes kezének pihenője”).
          2026-12-05 és 06 között a kés a fegyver után került a játékoshoz (a tulajdonos: „sokszor egyből a kést veszi elő a
          rifle körökben is”); 2026-12-06 és 10 között embernél fegyveres körben 1 mp-cel később (lent: „A kés 1 mp-cel
          később”), 2026-12-10 óta a fegyverrel együtt (lent: „Kés és fegyver egyszerre”).
          **Kés-őr** (2026-12-06, a játékosok: „néha … hiába M4-kör van, úgy spawnolok, hogy kés van a kezemben”): a
          skinplugin a kést néha később cseréli, és az új kés kerül a kézbe. A születés után ~2,5 mp-ig 0,15 mp-enként
          figyeljük a kezet (`GuardAgainstKnife`, `ArenaRules.KnifeGuard`): újonnan kapott kés → vissza a kör fegyverére
          (`slot1`/`slot2`, a játékos gépének küldve: `ExecuteClientCommand`, ahogy a skinplugin a kést; a szerveroldali
          `ExecuteClientCommandFromServer` nem váltott, első élesítéskor 9 párbajra 37 sikertelen próba jutott); ha a játékos
          maga veszi elő a már meglévő kését, azt nem bántjuk. A
          percenkénti naplósor írja, hányszor kellett visszaváltani („késről fegyverre váltás”).
          **Pálya adta kés, kés-felvételi csere** (2026-12-06, a tulajdonos: „am_winterbound pályán ritkán még előfordul,
          hogy először a kést veszi elő, vagy … kétszer veszi elő a fegyvert … azt szeretném, hogy ezeket 100% ne
          csinálja”): az aim-pályák gyakran tesznek a pályára `game_player_equip`-et, ami születéskor, a CS2HUN kiosztása
          előtt kést ad; erre a WeaponPaints (`OnItemPickup` → `GiveOnItemPickup`, ha a kés az egyetlen tárgy: késkörben is)
          USP-t ad, a kést újra cseréli és `slot3`-at küld a játékos gépének, ami a ping miatt a kör fegyvere után ér oda.
          Ezért az arénában (1) a pálya `game_player_equip`-jei kikerülnek (a pálya elején és ha a kör újraindítása újra
          létrehozza; a napló pályánként írja: „a pálya felszerelés-osztói: N game_player_equip (kivéve), … player_weaponstrip,
          … point_clientcommand”), és (2) a WeaponPaints kés-felvételkori cseréje ki van véve
          (`WeaponPaintsBridge.DisableKnifePickupRefresh`, a `DisableDeferredSkin` mellett; a skint, a kés típusát is, a
          GiveNamedItem utáni horog már rátette).
          **A kés 1 mp-cel később** (2026-12-06 és 10 között; élesben mérve az am_winterbound-on): a pálya nem adott kést, a
          skinplugin kés-cseréje ki volt véve, mégis minden újraéledésnél a kés volt a kézben 150 ms-mal a kiosztás után. Az
          ok a WeaponPaints születéskori kesztyű-rátétele (`OnPlayerSpawn` → `GivePlayerGloves`): a játékos gépének
          „lastinv”-et küld (előző tárgy elő), kesztyű-skinnél 0,08 mp múlva még egyet. Ezért embernél fegyveres körben
          először csak a kör fegyvere jött, a kés 1 mp múlva, és 0,5 mp-nél, majd a kés után a gépnek a kör fegyverének
          helye ment (`slot1`/`slot2`), hogy a kés érkezésekor se a kés kerüljön elő.
          **Kés és fegyver egyszerre** (2026-12-10, a tulajdonos videója: „előbb megkapod a fegyvert (ak) és rá 1
          másodpercre (kb) a kést … aki egyből le spawnol és elő akarja venni a kést az nem tudja”, és „kétszer veszi elő”):
          a videón (élve maradt győztes, a kezében késsel) a teleportnál megjött az AK, 0,5 mp múlva a fenti `slot1` a gépen
          újra elővette (a gép fegyverlistájában ekkor még ott volt az előző kör AWP-je is), és a kés 1 mp múlva jött. Azóta
          (`InstantArena.Equip` → `GiveLoadout`): a teleportnál a régi fegyverek rögtön elkerülnek, és a kör összes tárgya
          (kés, pisztoly, elsődleges fegyver; az utoljára kapott kerül kézbe) egyszerre jön, `ArenaRules.LoadoutDelay`
          (0,2 mp) múlva, embernél és botnál, az újraéledőnél és a győztesnél egyformán (a két játékos egyszerre kap
          fegyvert). A szerver születéskor semmit nem ad, így a skinplugin „lastinv”-jei (a születés utáni képkocka és
          +0,08 mp) még üres kézre érnek a géphez, a tárgyak csak utánuk (ugyanazon a csatornán, sorban): nincs mire váltani.
          Előre küldött `slot1`/`slot2` nincs; a gépnek csak a kés-őr küld parancsot, ha a fegyver megjelenése előtt kés van
          a kézben. Ha a játékos maga veszi elő a kését (akár rögtön), az az ő döntése: a kés-őr ezt nem bántja.
          **Kesztyűs újraéledés** (2026-12-10, a tulajdonos: „nem mindig de még mindig van olyan hogy ugyanúgy duplán veszi
          elő a fegyvert”): a skinplugin kesztyű-skinnél a második „lastinv”-vel együtt a játékosmodell
          `first_or_third_person` részét 0-ra, 0,2 mp-es időzítővel vissza 1-re állítja; ez a születés után legfeljebb ~0,33
          mp-cel jön, a 0,2 mp-es kiosztásnál már az előhúzás közben, és a gépen a kéz újraépül. Ha a párbaj valamelyik
          játékosa kesztyű-skinnel éled újra (`WeaponPaintsBridge.GloveOf`, a WeaponPaints memóriájából; ha nem olvasható,
          igennek veszi), a tárgyak mindkettejüknek `ArenaRules.GloveLoadoutDelay` (0,4 mp) múlva jönnek.
          **Elővételek sorrendje** (2026-12-10, a tulajdonos: „továbbra is előfordul … nekem is többször egymás után”): a
          mérés szerint 794 kiosztásból 0 dupla előhúzás és 0 kés a kézben jött ki: a szerveren a fegyver nem cserélődött.
          **Győztesnél nincs üres kéz** (2026-12-11, a tulajdonos: „40-es pingnél többet csinálta”): a mai naplóban a
          valódi ismétlés csak élve maradt győztesnél jött (124–469 ms-nál kés, majd újra a fegyver), mert a régi fegyverek
          a helyére tevéskor elkerültek, és a kiosztásig üres kézzel a játékos gépe (a ping miatt a régi állapot szerint) a
          kést választotta. Azóta a győztes régi fegyverei a kiosztásig nála maradnak tűzzárral (`LockOldWeapons`,
          `ArenaRules.AttackLockTicks`), és a `GiveLoadout` ugyanabban az ütemben veszi el őket, amelyben az újakat adja.
          **A győztes nem vált oldalt** (2026-12-11, a tulajdonos videója): győztesként az AK előkerült, ~0,45 mp múlva
          eltűnt és újra előkerült, az első előhúzás még a régi oldal kesztyűjével, a második már az újéval. A szerver ezt
          nem látja (egy `item_equip`), a játékos gépe a kéz modelljét az oldalváltás (`SwitchTeam` újraéledés nélkül)
          után később cseréli, és ezzel a fegyvert is újra előveszi. Azóta aki élve marad, a saját oldalán marad, az ellenfele
          kerül a másikra (`ArenaRules.ATerrorist`); ha mindketten élnek és egy oldalon állnak, véletlen, ki vált.
          **A győztes is újraéled** (2026-12-11, a tulajdonos második videója, am_winterbound, SSG 08 után M4A1-S-kör): a
          győztesnél (oldalváltás nélkül) az M4A1-S előkerült, ~0,2 mp múlva a kéz eltűnt, és újra előkerült. A napló
          szerint a szerver ekkor is egy elővételt látott (0 ismétlés): a második előhúzást a játékos gépe csinálja, ha egy
          élő játékos kezéből a szerver elveszi a fegyvert és újat ad (sem az oldalváltás, sem az üres kéz kivétele nem
          segített). Akkor úgy tűnt, az újraéledő vesztesnél ez nem jön elő; ez téves volt (lent: kesztyű újraéledéskor).
          Ezért a győztes is újraéled (`InstantArena.Place`: a régi fegyverei rögtön elkerülnek, `Respawn`), és ugyanúgy
          kapja a tárgyakat, mint a vesztes; a tűzzár (`LockOldWeapons`) megszűnt.
          **Kesztyű újraéledéskor – a kiváltó ok** (2026-12-14, a tulajdonos: „régóta fennálló, többször jelzett hiba …
          keresd meg a probléma valódi kiváltó okát”; két videó: újraéledő vesztesként AK-val, újraéledő győztesként SSG
          08-cal, mindkettőben a második előhúzás ~0,4 mp-cel az első után, és a szerver mindkétszer egy elővételt látott).
          A 21:34-es videón az első előhúzásnál sötét, alap kesztyű látszik, a másodiknál már a saját fehér-türkiz kesztyűje:
          a második előhúzást a játékos gépe csinálja, amikor a kesztyűt és vele a kezet újraépíti. Ennek oka a WeaponPaints
          (build-466) születéskori kesztyű-rátétele (`OnPlayerSpawn` → `GivePlayerGloves`): MINDEN újraéledéskor törli a
          kesztyű festését, 0,08 mp múlva új tárgy-azonosítóval (ItemID) újraírja, „lastinv”-et küld és a
          `first_or_third_person` testrészt 0-ra, majd 1-re állítja, akkor is, ha a játékoson már pontosan ez a kesztyű van
          (az előző életben már ez volt rajta). A gép az új azonosítójú kesztyűt új tárgyként kezeli, és
          a kezet újraépíti. A korábbi
          javítások (#380–#402) a fegyverek időzítését és a győztes kezelését változtatták, a kesztyű újraírása mindvégig
          megmaradt; a WeaponPaints legújabb kiadása is minden újraéledéskor újraírja, a frissítése nem segítene.
          Ezért a WeaponPaints születéskori eseménykezelőjét a CS2HUN átveszi (`Arena/SpawnLook.cs`,
          `WeaponPaintsBridge.TakeOverSpawn`, a `TuneWeaponPaints`-ben; leálláskor visszaadja): a zenekészlet, az ügynökmodell
          és a kitűző minden születéskor a WeaponPaints saját függvényeivel, a kesztyű pedig (`ArenaRules.GloveAtSpawn`):
          **megtartva**, ha a testen még az a tárgy van (típus, tárgy-azonosító, tulajdonságok száma), amit a WeaponPaints
          legutóbb ráírt, és ugyanaz a kinézet jár (a saját feljegyzésünk, `ArenaRules.GloveRecord`, fél másodperccel az
          írás után) – a kesztyűhöz senki nem nyúl, csak a modell beépített kesztyűjét rejtő testrész (`first_or_third_person`
          1) kerül vissza, a fegyverek 0,2 mp múlva jönnek (oldalváltáskor, más modellnél 0,4 mp); **újraírva**, ha más
          kesztyű jár vagy nincs feljegyzés (első újraéledés, oldalanként más kesztyű, új választás), vagy a festést le kell
          venni: a WeaponPaints a régi módon, a fegyverek 0,4 mp múlva (mint a #407 előtt). A párbaj két játékosa mindig
          egyszerre kap fegyvert (a hosszabbik várakozás számít; ha a döntés a helyére tevés után jönne, a `GiveLoadout` a
          különbséget még kivárja).
          **A #407 (2026-12-14 délután) nem működött**: a festés-tulajdonságokat olvasta ki, de a CounterStrikeSharp
          `NetworkedVector`-a csak `CHandle`-t ad vissza, minden mást kivétellel dob – így minden újraéledés „nincs kesztyű →
          újraírva” lett, és az ehhez tartozó 1 mp-es várakozással a fegyverek lassan jöttek (a tulajdonos 22:33-as videója:
          ~1 mp üres kéz, és a második előhúzás ~0,5 mp-cel az első után így is megvolt, a saját kesztyűvel mindkettőben).
          Ugyanekkor az ügynökmodellt csak „más modell” esetén adta: a játék a születés után a csapat alapmodelljét teszi a
          testre, így minden második életben az alapmodell maradt. Mindkettő javítva (2026-12-14 este): a döntés a
          tulajdonságok darabszámán és a saját feljegyzésen múlik, az ügynök mindig, és egyik döntésnél sincs 0,4 mp-nél
          hosszabb várakozás (a tulajdonos: „A szerver értelme és az egyedisége még mindig a pörgős gyors körök”).
          **Minden vissza, ugyanabban a képkockában** (2026-12-15, a tulajdonos próbájának idővonala, am_winterbound és
          am_nuke_kat, 12 újraéledés): a játék a Respawn alatt, a player_spawn esemény UTÁN nemcsak a modellt cseréli a csapat
          alapmodelljére (ctm_sas), hanem a kesztyűt is lenullázza (típus, tárgy-azonosító 0), és a kesztyű-váltás
          számlálóját (`m_nEconGlovesChanged`) eggyel lépteti – a WeaponPaints újabb változatának állítása („the pawn keeps it
          across respawns”) nálunk nem igaz. Ezért a „megtartott” életekben (a #408 óta minden második) nem volt saját
          kesztyű, és a gép minden életben kesztyű- és számlálóváltást kapott. A szerver minden kiosztásnál egy elővételt
          mutatott (DEPLOY, ~1 mp múlva IDLE). Most a `SpawnLookNow` a Respawn után, még ugyanabban a képkockában
          visszaírja a megtartott kesztyűt ugyanazzal a tárgy-azonosítóval és festéssel (a WeaponPaints tulajdonság-írójával,
          `WeaponPaintsBridge.AttributeSetter`), a számlálót az előző értékére, és a beépített kesztyű rejtését; kesztyű-skin
          nélkül csak a számlálót. A gép így két élet között semmilyen változást nem lát a kézen. Ha a visszaírás nem
          sikerül (a WeaponPaints tulajdonság-írója nem érhető el), a WeaponPaints írja újra, a régi módon.
          **Ügynök rögtön** (2026-12-14 este, `SpawnLookNow`): a játék születéskor a csapat alapmodelljét teszi a testre, a
          WeaponPaints csak a következő képkockán az ügynököt, így a játékos gépe minden életben modellcserét kapott (ügynök →
          alap → ügynök), és a kezet, amit a modellből épít, újraépíthette. Ezért a Respawn után, még ugyanabban a
          képkockában visszakerül az ügynök (és kesztyű-skinnél a beépített kesztyű rejtése); a botos próbán (4 bot,
          am_winterbound) a szerver kiosztásonként egy elővételt mutatott (DEPLOY, ~1 mp múlva IDLE), modell- és
          kesztyűváltás nélkül – a botokra a WeaponPaints nem tesz skint, kesztyűt, ügynököt.
          **A nyomozás vége** (2026-12-15–16): a kiosztás után a szerver minden esetben egy elővételt látott, a modell, a
          maszk és a kesztyű már nem változott, a botoknál sem; a második előhúzást a játékos gépe játszotta le. A
          tulajdonos próbáján (`!huzas`, `!dupla`) egyik változat sem szüntette meg (mostani; csak a kör fegyvere; a
          WeaponPaints nélkül; állandó tárgy-azonosító; azonnali kiosztás; párbaj-kártya nélkül), a játékos órája sem késett,
          és a jelzések szinte mind a tulajdonostól jöttek. 2026-12-16-án a tulajdonos minden játékszerver-adatát töröltük
          (lent: „Egy játékos adatainak törlése”), és utána a dupla előhúzás nagyjából megszűnt: az ok a fiókjához kötött
          szerveradat volt (a WeaponPaints sorai: 42 fegyverskin, kesztyű, kés, ügynök, zene, kitűző; a K4-Arenas sora; a
          SimpleAdmin sorai; a tulajdonosi jog). Ha a Steam-fiók újbóli összekötése (és vele a tulajdonosi jog) után
          visszajön, az a jogra utal. Ezért 2026-12-16-án a nyomozás minden eszköze kikerült: a `!huzas` próba és a `!dupla`
          jelzés (`Arena/DrawProbe.cs`), a képkockánkénti idővonal (`Arena/DrawTimeline.cs`), az elővételek mérése
          (`Arena/DeployWatch.cs`), a kézfigyelő mérés és a pályánkénti előhúzás-összesítő, a „kés máshonnan” és a kés-őr
          eseti sorai, az óra-késés, a kesztyű újraéledéskori naplósorai, a percenkénti sor ezekhez tartozó számai, és a
          `console` „Fegyverkiosztás”, „Dupla előhúzás: jelzések…”, „Óra-késés…” része. A javítások maradnak: a gyors
          kiosztás (0,2 mp, kesztyű-újraírásnál 0,4 mp), a kés-őr, a kesztyű megtartása és visszaírása, az ügynök rögtön.
          Ha az átvétel nem sikerül (más WeaponPaints-változat), a napló szól („…nem sikerült átvenni…”), és minden a régi
          módon megy (kesztyű-skinnél 0,4 mp). A napló indításkor: „a WeaponPaints születéskori kesztyű-újraírása kivéve”.
          **A fegyver a születés képkockájában** (2026-12-21, a tulajdonos: „ez a fegyveres duplikáció bugg végre el tünne
          … ez miatt vesztettunk a jatekosokbol”, és: „Korábban azt hittem csak nekem csinálja de nem, sajnos ezt mindenkinél
          csinálja” – a 12-16-i magyarázat, a tulajdonos fiókjához kötött adat, tehát téves volt). Ami az összes eddigi
          próbában közös volt: a tárgyak mindig a születés UTÁN jöttek (0,2 mp-cel, új modellnél 0,4-gyel; a 12-16-i „E”
          próbán, az „azonnali kiosztáson” is egy képkockával később, a helyére tevés képkockájában), vagyis a játékos gépe
          egy már élő, általa jósolt testen kapta a szerver elővételét, a saját parancsain kívül. A mérések ehhez illenek: a
          szerver mindig egy elővételt látott, a gép kb. minden második kiosztásnál kettőt (a 12-15-i videón a fegyver előbb
          előhúzás nélkül, nyugalmi helyzetben jelent meg, majd ~0,25 mp múlva jött a teljes előhúzás), nagyobb pingnél
          gyakrabban, és skin, kártya, kés, sőt újraéledés nélkül (a győztesnél 12-11 előtt) is. A hivatalos játék (kör eleje,
          deathmatch) és a deathmatch pluginok (pl. a NockyCZ/CS2-Deathmatch a `player_spawn` alatt adja) a fegyvert a
          születés képkockájában adják: a gép a születést és a kézben lévő fegyvert egy frissítésben kapja. Azóta így megy
          (`InstantArena`: a két játékos újraéledése után, még ugyanabban a képkockában `EquipAtSpawn` → `Equip` →
          `GiveLoadout`, `ArenaRules.SpawnLoadoutDelay` = 0): a helyére tevés és a kés, a pisztoly, a fegyver egyszerre, üres
          kéz nélkül. Kivétel, ha a WeaponPaints-nek a kesztyűhöz hozzá kell nyúlnia (`Apply`, `Strip`: a pálya első
          újraéledése, oldalanként más kesztyű, új választás): ő a következő képkockán és 0,08 mp múlva „lastinv”-et küld a
          gépnek, ami a már ott lévő kést venné elő, ezért ilyenkor maradt a 0,4 mp (mindkét játékosnál). Ha a WeaponPaints
          születéskori kezelőjének átvétele nem sikerül, minden a régi módon (0,2 / 0,4 mp). Ha a teste valamiért mégsem él
          a Respawn után, a `player_spawn` utáni képkocka teszi a helyére, ahogy eddig.
          **A kezdés a képkocka elején** (2026-12-22, `FrameStart.cs`): a fenti változat után is maradt dupla (30 párbajból kb.
          3–5). A plugin időzítői a képkocka szimulációja után futnak, ezért az ott újraélesztett test születése csak a
          következő képkockában zárult le, miközben a fegyver már a kezében volt. A helyére tevés, az újraélesztés és a fegyver
          azóta a következő képkocka elején, a játék saját lépésében megy (`OnServerPreEntityThink`): a tulajdonos így 30
          párbajból egy duplát sem látott, ugyanolyan gyors újrakezdéssel. A próbák és a mérések: `docs/ujraepites.md`.
          **A győztes kezének pihenője** (2026-12-23, `HandRest.cs`; a tulajdonos: „a fegyvert a karakterem nagyon furcsa,
          hibás pozícióban tartja, viszont amint célzok vele, helyreáll”, SSG 08; valószínűleg ugyanez volt a 12-05-i kép is, nem a
          skinplugin). Ami biztos, a játék kliensének kódjából (1.42.0.2):
          a kéz és a fegyver mozgását a játékos gépén egy állapotgép viszi, amely csak akkor indul tiszta lappal, ha a kéz
          legalább 0,1 mp-ig nem látszott, és utána fegyver van benne; különben a futó állapotgép vált fegyvert. A vesztes keze
          a halál és az újraéledés között nem látszik, nála mindig újraindul. A győztes régi fegyvere viszont 12-21 óta
          ugyanabban a képkockában tűnt el, amelyikben az új megjött (12-10 és 12-21 között 0,2–0,4 mp-cel előbb), így nála
          soha. A tulajdonos képén ő volt a győztes, SSG 08 után SSG 08-cal, és a kéz a fegyver mozgáskészletének egyik
          megnézett helyzetével sem egyezik, hanem az alaphelyzettel: a fegyver ága nem adott mozdulatot. A távcső alatt a kéz
          rejtve van, ezért hozza helyre a célzás: utána tiszta lappal indul. Ami nem bizonyított: a kliensen belül pontosan mi
          hagyja üresen az ágat (a mi oldalunkról nem javítható).
          A javítás ezért a kiváltó helyzetet szünteti meg: az élve maradt játékos fegyverei a párosításkor elkerülnek, és a
          helyére tevés, az újraéledés és az új fegyver 0,25 mp múlva jön (`HandRest.Seconds`, a határ két és félszerese a
          csomagvesztés miatt), továbbra is egy képkockában. A körök nem lassabbak: a párosítás ennyivel hamarabb történik
          (`HandRest.RequeueAfter`), a párbaj vége és az új kör között továbbra is 1 mp telik el. Amíg a győztes ellenfélre
          vár, a fegyvere nála marad. Ha a 0,25 mp alatt valamelyikük kilép, a párbaj elmarad (nem feladás), a másik rögtön új
          ellenfelet kap. A percenkénti aréna-sor számolja: „N győztes keze pihent az új fegyver előtt (legrövidebb … ms),
          M nem”; a `console` „Párbajkezdés a képkocka elején” része összesíti. Az M-nek nullának kell lennie.
          A fegyverek neve mindenhol (kártya, menü, weboldal) a játékbeli: **SSG 08**,
          **Desert Eagle** (2026-11-10, átnézés: korábban helyenként „Scout” és „Deagle” állt);
        - **EGYÉB KÖRÖK** (2026-11-10, átnézés): a Desert Eagle-, a kés- és (2026-12-04 óta) az R8 Revolver-kör a
          `!guns` harmadik kategóriája (`Category: "egyeb"`), egyenként kikapcsolható (a Zeus-kör 2026-12-09-ig volt itt).
          Saját kulcsuk van (`Key`: `round_deagle`, `round_knife`, `round_revolver`), így a Desert Eagle-kör a Pistol kör
          Desert Eagle-jétől külön kapcsolható. A sorsolásban mindegyik önálló csoport: aki a késkört kikapcsolja, annál a
          késkör esélye arányosan oszlik el az összes többi kör között (pl. a Rifle ~72%-ról ~76%-ra nő);
        - **fegyverválasztó: `!guns`** (`!fegyver`, `!rounds` is; `WeaponMenu.cs`, `ArenaWeapons.cs`; a tulajdonos kérése,
          2026-11-09: „a játékosok saját maguk választhassák ki, hogy az egyes kategóriákon belül mely fegyverekkel
          szeretnének játszani … lehessen akár egyetlen konkrét fegyvert is kiválasztani”):
          - menü (ugyanaz, mint a `!ws`-é: WASD + E): „RIFLE – 5/5 bekapcsolva”, „PISTOL – 3/3 …”, „EGYÉB KÖRÖK – 3/3 …”,
            „Alapértelmezés (minden be)”; a kategóriában „Összes bekapcsolása”, „Összes kikapcsolása”, a fegyverek és
            körök egyenként „[BE] AK-47” / „[KI] Késkör”, „« Vissza”. Minden változás után a menü frissül („– mentve” a
            címben), és a kattintások után a chatben egyetlen sor jön („Mentve: 18/19 fegyver és kör be · a
            következő párbajtól”; 2026-12-22-ig minden kattintásra külön);
          - alapból mindenkinél minden be; aki egy kategóriában mindent kikapcsol, ilyen kört nem kap. Mindent kikapcsolni
            nem lehet (2026-12-09): ha a kattintás után egy kör sem maradna, a választás nem mentődik („Legalább egy kör
            maradjon bekapcsolva”);
          - a párbaj fegyvere a két játékos **közösen bekapcsolt** fegyverei közül jön (mindketten ugyanazt kapják). A
            kategóriák esélye ettől nem változik: aki a Rifle-ben csak az AWP-t hagyja, a Rifle körökben mindig AWP-t kap.
            Ha nincs közös fegyver egy kategóriában, abból a kategóriából nem jön kör annál a párnál;
          - **közös kör nélkül** (2026-12-09, a tulajdonos: „ha kikapcsolnak adott köröket mondjuk zeus, ssg akkor tényleg ne
            dobjon be olyan köröket, mert mostmár többen is szóltak”): az ok az volt, hogy ha két játékosnak egyáltalán
            nem volt közös bekapcsolt köre (pl. az egyik csak AK-47-et, a másik csak AWP-t hagyott), a plugin az összes
            körből sorsolt, a kikapcsoltakat is beleértve. Azóta (`ArenaLoadouts.ChooseRound`): a **párosító** az ilyen
            párt `IncompatiblePenalty`-val (500, mint egy 500 ELO-s különbség) drágábbnak veszi, így ha van más szabad
            ellenfél, azt kapják (a várakozás nem nő); ha mégis összekerülnek, a kör véletlenül **az egyikük bekapcsolt
            köreiből** jön (sosem olyan, amit mindketten kikapcsoltak), és a másik egy chat-sort kap: „Nincs közös
            körötök, X választott · !guns” (ugyanazzal az ellenféllel 10
            percenként legfeljebb egyszer). Kamu adatos próba: 3000 véletlen beállításpárral egyszer sem jött a választás
            által nem engedett kör (`scripts/arena-core-test`);
          - mentés: `plugins/CS2HUN/weapon-prefs.json` (SteamID → a kikapcsolt fegyverek és egyéb körök), változáskor, 2 mp-es
            késleltetéssel; indításkor egyszer beolvasva. Kilépés, visszalépés, pályaváltás, újraindítás és
            újratelepítés után is megmarad (a telepítő nem írja felül). Adatbázis nem kell;
          - szerveroldali ellenőrzés: ha a párbajozóhoz bármilyen úton a párbaj fegyverén kívüli lőfegyver kerül
            (felvétel, más plugin), a plugin a következő képkockán elveszi (a tárgy azonosítója szerint: az M4A1-S és az
            M4A4, az USP-S és a P2000 is külön számít), és percenként legfeljebb egyszer a naplóba írja („… a párbajon
            kívüli fegyvert kapott …; elvéve”). A gránátok maradnak, a kés is, kivéve a kés nélküli kört (ott a
            WeaponPaints által újra adott kést is elveszi); Zeust 2026-12-09 óta senki sem tarthat meg. Vásárolni amúgy sem lehet
            (`mp_buytime 0`), és a halott fegyvere nem esik le (`mp_death_drop_gun 0`);
          - új fegyver vagy kategória: egy új kör az `Arena.Rounds`-ban (`Category` = pl. `smg`), kódváltozás nélkül
            megjelenik a menüben;
        - **különleges kör** (ritkán, a tulajdonos ötlete): AWP- és SSG 08-párbajban 20% eséllyel **noscope** (a távcső nem
          nyílik ki: a fegyver másodlagos lövése minden képkockán későbbre tolva), lőfegyveres párbajban 7% eséllyel **csak
          fejlövés** (más találat nem sebez; késkörben nincs). Állítható: `Arena.NoScopeChance`,
          `Arena.HeadshotOnlyChance` (0 = soha). A „csak fejlövés” körben a győzelemért **nem jár +1 fejlövés-bónusz**
          (2026-11-10, átnézés; ott minden győzelem fejlövés): két ember párbajának elején a plugin szól a botnak
          (`POST <ApiBase>/duel`, `type: start`, `headshotOnly`), és a bot az ölésnél ennek alapján dönt. 2026-12-05 óta a
          jelzés a kezdés idejét is viszi (`at`, a szerver órája, a naplósor alakjában): a gyors visszavágó jelzése
          megelőzheti az előző ölés naplósorát (a napló kötegekben jön), és a bot az ölést a naplósor ideje szerint a saját
          párbajához köti (`arenaLog.js`, `takeHeadshotOnly`); ha a két óra nem egyezne, a régi út (az utolsó jelzés) marad. A vesztes ugyanannyit
          veszít, mint máskor;
        - **új középső panelek és kattintható menü** (`Hud/`, 2026-12-23; a tulajdonos: „a középső panelek teljes körű átvizsgálása
          és megújítása”): saját panel a Workshop-csomagból (párbaj, eredmény, ELO, keresés, szünet, ranglépés, pálya végi
          mérleg, kihívás, üdvözlő) és a menü (`I` billentyű vagy `!menu`; `Menu/`, 2026-12-24: főoldal, játékosok és profiljuk,
          fegyverek, skinek, segítség, és az adminoknak külön adminpanel). Mindenkinél,
          magától megy (2026-12-24 óta nincs hozzá parancs); tartalékként az alábbi régi kártya marad. Leírás, tartalék, módosítás:
          `docs/kozepso-panelek.md`;
        - **a párbaj kártyája középen** (`ArenaBanner.cs`; a tulajdonos, 2026-11-09, képpel: „ez a dolog jelenleg buggol,
          plusz hamar eltűnik … legyen letisztult, komoly, de mégis egyedi … minden új kör elején legyen kiemelve: Aréna 1 –
          AWP, Ellenfél: Matyi … ne tűnjön el gyorsan … az egyedi köröket még jobban emeld ki … egyedi kör a kés- és a
          Zeus-kör is”):
          - **2026-12-20: teljes megújítás és az egymás elleni mérleg** (a tulajdonos: „sokkal prémiumabb, modernebb,
            profibb és letisztultabb megjelenést szeretnék. Ne legyenek zsúfoltak … A párbajpaneleknél szeretném, ha az
            ellenfél neve és a fontosabb adatok mellett az egymás elleni mérlegünk is megjelenne … ne foglaljon el túl sok
            helyet”). Minden panel ugyanaz a négysoros váz, minden sornak egy dolga van (`ArenaBanner.cs` fejléce):
            - kis felső sor: noscope és csak fejlövés körnél a fegyver a kör színében, ranglépés után az új rang
              („▲ MASTER GUARDIAN I”), különben üres (a CS2 miatt az első sornak kicsinek kell lennie). Az aréna száma
              (eredetileg „A R É N A · 2”) **2026-12-20 óta egyik panelen sincs kint** (a tulajdonos: „Az arénát vedd ki
              mindegyikből azt felesleges kiirni”; a TAB-on és a klán-tagben marad);
            - fő sor: mi (a fegyver borostyánban, a különleges kör neve a kör színében), nagyban, a CS2 körvégi betűjével;
            - kivel: „VS **Kovács Bence**” (az „ELLENFÉL” felirat helyett a rövid, szürke VS; a név 24 px);
            - adatsor: „1042 ELO · MÉRLEG 3–1” (a szám világos, a felirat szürke, a győzelem zöld, a vereség piros; első
              párbajnál „ELSŐ TALÁLKOZÁS”, még nem játszott ellenfélnél „ÚJ JÁTÉKOS”, bot ellen „BOT · NEM SZÁMÍT AZ
              ELO-BA”). A doboz ugyanolyan magas, mint eddig (az eddigi üres alsó sor helyén van az adatsor).
            - Animáció: belépéskor egy fénycsík fut végig a fő soron (`ArenaBanner.Glint`: csak a betűk színe változik, a
              méretük nem, így a doboz sem); különleges körnél kint maradás alatt is 0,9 mp-enként újra. A ranglépésen a
              sötétből előtűnik, fehéren villan, a fénycsík a „RANGLÉPÉS”-en, majd a rangon is végigfut.
            - Ellenfélkeresés: fölül „P Á R O S Í T Á S · 0:07” (mióta keres), alatta a lüktető „ELLENFÉL KERESÉSE”. Szünet:
              „S Z Ü N E T”, **NEM MOZDULTÁL**, „Nyomj meg egy gombot” (a nyelvi fájlban sima szövegként, a HTML-t a plugin
              rakja össze: `ArenaBanner.Idle`).
            - **A mérleg adata** (`Arena/HeadToHead.cs`): a bot a `/players` válaszban (30 mp-enként) a fent lévők egymás
              közti párbajait küldi a futó szezonból, irányonként, és hogy a naplója melyik soráig számolt (`h2h.upTo`;
              `arenaRatings.js`, `getHeadToHead`; séma-módosítás nélkül, az `arena_duels` táblából). Az ennél újabb párbajokat
              a hírfolyam hozza (a tételben a napló azonosítója: `duelId`). A következő párbaj 1 mp múlva indul, a hírfolyam
              addig még nem hozza, ezért a plugin a párbaj végén (ölés vagy sérült kilépés) azonnal fel is jegyzi; amint a
              hírfolyam hozza, a feljegyzés helyett az számít (kétszer nem), ha nem hozza, 60 mp után elévül. Minden rögzített
              párbaj számít (a nem számított és az AFK-párbaj is: a naplóban ugyanúgy győztes és vesztes van). Régebbi botnál
              nincs mérleg a kártyán.
            - `!kartyak`: tíz panel (a ranglépés egyedül és a párbaj kártyájával egy panelben is). Az arena-core-test
              (`CenterPanelScenarios.cs`) minden panelt ellenőriz: négy sor, kis első sor, minden sor elfér, a doboz mérete a
              kockák között (és a ranglépésből a kártyába váltáskor) nem változik, a mérleg nem számol kétszer, és egyik
              panelen sincs kint az aréna.
            Az alábbi régebbi leírás a korábbi állapotokat őrzi.
          - 2026-12-04 óta letisztultabb (a tulajdonos: „nézhetnének ki jobban, komolyabban, kicsit élesebben,
            profibban”): halványabb aréna és félkövér borostyán fegyvernév, alatta
            „ELLENFÉL **Matyi** Gold Nova II · 1042 ELO” (a név félkövér fehér, a rang a rangcsoport színében; bot ellen
            „· BOT”), zárójel nélkül. Ugyanez a stílus minden középső kártyán (a tulajdonos: „legyen érvényes a különleges
            körökre is, mindenhol, ahol középső kártyát használunk”): a különleges körnél csak a kör neve félkövéren, a kör
            színében, alatta az ellenfél sora; az ellenfélkeresés (**ELLENFÉL KERESÉSE**, alatta három sáv, amelyeken
            borostyán fény fut végig; `ArenaBanner.Waiting`); a szünet („S Z Ü N E T”, **NEM MOZDULTÁL**); a ranglépésnél
            „R A N G L É P É S” és a rang neve félkövéren. 2026-12-05 óta a különleges körön, az ellenfélkeresésen és a
            ranglépésen nincs több szöveg (a tulajdonos: „elég csak annyi, hogy NOSCOPE KÖR, ELLENFÉL Matyi Silver II ·
            1042 ELO … nem kell a fölösleges írás”; „ellenfélkeresés: ott is elég csak ennyi, nem kell az is, hogy 1v1
            párbaj”). **Fontos:** minden középső kártya első sora kicsi betűs. Ha nagy betűs (pl. „ARÉNA 1 · SSG 08”,
            „KÉSKÖR”), a CS2 csak azt az egy sort mutatja, a többit levágja (2026-11-10/11, és újra 2026-12-05, a tulajdonos
            képei). Ezért a párbaj- és a különleges kártya tetején egy rövid színes sáv (`▬▬▬▬▬`) volt szöveg helyett, az
            ellenfélkeresésen pedig a futó sávok voltak fent. 2026-12-05 óta (a tulajdonos: „az összesből vegyük ki felülről
            azt a kicsi vízszintes vonalat … maradjon ugyanilyen a mérete”) a sáv helyén egy üres, kis betűs sor van
            (`ArenaBanner.Lead`): nem látszik, de a doboz ugyanakkora, és a CS2 a többi sort is mutatja. Az ellenfélkeresésen
            azóta a felirat színe lüktet (fehér, arany, borostyán). Ugyanakkor a betűk egy fokkal nagyobbak („valamivel
            lehetnek nagyobbak”): aréna és fegyver `fontSize-xl`, az ellenfél neve `fontSize-l`, a rang és az ELO `fontSize-m`,
            az ellenfélkeresés felirata `fontSize-xl`; a név a kártyán legfeljebb 16 betű (eddig 20), hogy ne törjön.
            Alul is egy ugyanilyen üres, kis betűs sor van (`ArenaBanner.Tail`), így a szöveg függőlegesen a doboz közepén
            van (2026-12-05, a tulajdonos: „középre helyezd a szövegeket … fontos az összkép”).
            2026-12-05 óta az ellenfél sorában nincs rang, csak a név és az ELO: „ELLENFÉL **Kovács Bence** · 120 ELO”
            (bot ellen „· BOT”), minden középső kártyán (a tulajdonos: „a rang is nem kell felesleges … csak simán ennyi
            legyen pl hogy: ARÉNA 2 - AK47 / ELLENFÉL Kovács Bence - 120 ELO”). A rang a ranglépés-kártyán és a
            Discordon továbbra is látszik.
            Az arena-core-test minden kártyán ellenőrzi.
          - **2026-12-05 később: nagyobb szöveg, a CS2 körvégi feliratának betűjével** (a tulajdonos képei: „túl nagy a
            kocka, és ahhoz képest kicsi a szöveg … valami profibb, komolyabb, élesebb betűstílus … 1 másodperccel rövidüljön a
            megjelenésük”). A CS2 doboza (`CSGOHudAlerts`) a játék stílusa szerint mindig **300 px széles** (a CS2
            `csgostyles.css`: `alert-width: 300px`; a magassága a szövegé), kisebbre nem vehető, ezért a szöveg lett nagyobb:
            - a fő sor (a fegyver, a különleges kör neve, az ellenfélkeresés, a ranglépésnél a rang, a szünetnél a „NEM
              MOZDULTÁL”) a CS2 saját körvégi feliratának betűjével: **Stratum2 Medium Condensed, félkövér** (a játék
              `hudwinpanel.css`-e: `WinPanel__Result__Title`; az osztálya `stratum-medium-condensed`), egy font-címkében egy
              osztály (`ArenaBanner.Title`). A keskenyebb betűvel a nagyobb szöveg is egy sorban marad;
            - méret: `fontSize-xxl` (40 px; eddig `fontSize-xl`, 32 px), a 12 betűnél hosszabb `fontSize-xl` („CSAK FEJLÖVÉS”;
              eddig `fontSize-l`); az ellenfélkeresés `fontSize-xl`; a ranglépésnél a 13 betűig `fontSize-xxl`, 18-ig
              `fontSize-xl`, 22-ig `fontSize-l`, fölötte `fontSize-m`. Az ellenfél neve is ezzel a betűvel (`fontSize-l`);
            - a sima kártyán az aréna a kis betűs első sorba került, betűnként (**„A R É N A · 2”**, mint a ranglépés
              fejléce), alatta nagyban a fegyver (**AK-47**), alul az ellenfél. Így az első sor (amelynek kicsinek kell
              lennie, lásd fent) nem üres hely, és a fegyver a saját sorában lehet nagy. A különleges körnél és a keresésnél az
              első sor továbbra is üres;
            - rövidebb: a párbaj kártyája 2 mp (eddig 3), a különleges körnél 3 (eddig 4), a ranglépés 4 mp (eddig 5), a
              „NEM MOZDULTÁL” 7 mp (eddig 8);
            - **kipróbálás (root admin): `!kartyak`** (`Arena/CardPreview.cs`): az összes középső kártya egymás után, magadon
              (sima párbaj ember és bot ellen, az öt különleges kör, az ellenfélkeresés, a szünet és a ranglépés; kb. 30 mp,
              elsőbbséggel, a saját párbajod kártyája megvárja);
            - utána (a tulajdonos a mintaképek után: „Igen javítsd!”): az ellenfél sora („ELLENFÉL Kovács Bence · 1042 ELO”)
              ember ellen két sorba tört (az „ELO” új sorba került). Azóta a felirat `fontSize-s` (12 px), a név
              `fontSize-ml` (20 px), az ELO `fontSize-sm` (16 px), a név legfeljebb 14 betű (eddig 16): egy sorban marad, a
              doboz alacsonyabb. A szünet alsó sora nagyobb (`fontSize-sm`, eddig `fontSize-s`) és rövidebb: „Mozdítsd meg
              az egeret”. Még aznap (a tulajdonos képe: „az ELLENFÉL feliratot csak akkor írja kicsibe, ha hosszú a név … így
              nagyon kicsi és alig olvasható”): a méret a sor becsült szélességétől függ (`ArenaBanner.OpponentSizes`; a
              tulajdonos képein mért betűszélességekkel): ami elfér, rendes méretben (felirat és ELO `fontSize-m`, név
              `fontSize-l`), a hosszabb sor `fontSize-sm`, a még hosszabbnál a név `fontSize-ml`, a leghosszabbnál a felirat
              `fontSize-s`.
            A régi leírás:
          - minden párbaj elején „ARÉNA 3 · AWP” (a fegyver neve fehérből borostyánra villan), alatta „Ellenfél: Matyi
            (1042 ELO)”; kint marad `Arena.InfoSeconds` ideig (alapból 3 mp, 2026-12-05 óta, a tulajdonos: „1-2 másodperccel
            hamarabb tűnjenek el”; 2026-11-10 és 12-05 között 4, előtte 8, a tulajdonos szerint „túl hosszúnak tűnik”), ha a párbaj előbb véget ér, addig. 2026-11-11 és 12-05 között fölötte kis fejléc állt
            („1V1 PÁRBAJ”); 2026-12-05 óta nincs (a tulajdonos: „1v1 párbaj, vedd ki a párbaj kártyából is”). Fejléc nélkül a
            CS2 akkor az „Ellenfél” sort nem mutatta, csak az „ARÉNA 1 · USP-S” sort (2026-11-10 és 11-11, a tulajdonos képei),
            pedig a szerver elküldte; a fejléccel kezdődő különleges kártyán ugyanez a sor mindig látszott. (Az első
            próbálkozás, a sor árnyalatának másodpercenkénti változtatása, nem segített, kikerült.);
          - **egyedi kör** (noscope, csak fejlövés, kés, R8 Revolver; a Zeus-kör 2026-12-09-ig): a kör neve nagyban („REVOLVER-KÖR” …;
            2026-12-05-ig fölötte „KÜLÖNLEGES KÖR”, alatta az aréna és a fegyver is), a kör saját színével (noscope piros, fejlövés narancs, kés kék, R8 zöld;
            ha az R8-kör „csak fejlövés” is, a fejlövés-kártya jön); magyarázó mondat nincs (2026-11-10, a tulajdonos:
            „A távcső nem nyílik – csípőből lőj! … meg az ehhez hasonló szövegeket töröld, felesleges”). A név fehérből
            a kör színére vált, egyszer fehéren villan, utána fél másodpercenként lüktet; 1 mp-cel tovább kint marad (2026-12-05-ig 2-vel), és egy
            rövid hang szól (`Arena.SpecialSound`, üres = csendben). A betűméret végig ugyanaz, hogy a doboz ne váltson
            méretet;
          - **minden képkockán újraküldve** (`Arena/CenterShow.cs`; 2026-11-10, a tulajdonos videója a késkör kártyájáról):
            a CS2 a középső dobozt magától hamar bezárja, akármennyi időt kér a plugin. A másodpercenként (különleges körnél
            félmásodpercenként) újraküldött kártya ezért összecsukódott egy fehér csíkká, kifehéredett, majd újra kinyílt.
            Most, ahogy a CounterStrikeSharp saját középső menüje is, a plugin minden képkockán elküldi az aktuális kockát,
            amíg a kártya kint van (csak annak, akinek épp kártyája van). Nyitott menü (`!ws`, `!guns`, a WeaponPaints vagy a
            CounterStrikeSharp menüje) alatt kimarad, utána folytatódik. Ugyanígy marad kint a „Várakozás ellenfélre…”
            (amíg nem jön ellenfél, legfeljebb 2 percig) és a tétlenség miatti „SZÜNET” (7 mp; 2026-12-05-ig 8);
          - az első változat (2026-11-09) „»» NOSCOPE KÖR ««” sora a CS2 dobozában új sorba tört, és 4 mp után eltűnt;
            most nincs a sor szélére tett jel, a hosszabb név („CSAK FEJLÖVÉS”) egy fokkal kisebb, a 20 karakternél hosszabb
            játékosnév levágva;
          - leáll, ha a párbaj véget ér, vagy a játékos chat-parancsot ír (`!guns`, `!ws`, `!knife` …), hogy ne takarja
            a menüt (ugyanabban a dobozban jelenik meg);
          - **télen** (nov. 15. – jan. 6., mint a weboldal téli témája; `Season.cs`, `SeasonCalendar.cs`) egy
            ünnepi sor megy a chatbe: „★ Kellemes ünnepeket kíván a CS2 HUN csapata!”, dec. 27-től „★ Boldog új évet…”;
            2026-12-22 óta játékosonként egyszer, két párbaj között (addig 15 percenként mindenkinek). A szervernév
            nem változik (a tulajdonos döntése, 2026-11-13). `Season.Mode`: `auto` (a naptár szerint), `xmas` (mindig,
            kipróbáláshoz), `off`. A napok magyar idő szerint számítanak (UTC+1);
        - **váltakozó helyszín, 1-től számolt aréna-szám** (2026-12-06, a tulajdonos: „mindig csak egy helyre dobja be az
          embereket, tudna ez váltakozni”): a pár a pálya bármelyik szabad arénájába kerülhet (`ArenaRules.PickArena`): ahol
          nem folyik párbaj és nem vár más győztes, ahol egyikük sem játszott a legutóbbi 2 párbajában (ha van ilyen), és a
          legrégebben használt 3 közül véletlenszerűen; ha az oldalon több kezdőpont van, nem ugyanaz, mint legutóbb
          (`PickSpot`). A **kijelzett szám** (TAB, „ARÉNA n”, a Discord „Aréna 1”; a kártyán 2026-12-20 óta nincs) ettől független: a legkisebb
          szabad (`PairSlot`), így a TAB-on továbbra is az 1-es van felül (2026-12-04, a tulajdonos: „mindig a legkevesebb
          aréna legyen legfelül, vagyis aréna 1”). Kikapcsolható: `Arena.RotateArenas: false` (akkor a legkisebb sorszámú
          szabad aréna, `ArenaRules.PairArena`). A percenkénti naplósor írja, hány különböző arénában indult párbaj. Más
          győztes arénájába nem kerül senki;
          „[ARÉNA 3]” a név előtt (nézőnek váltva törlődik, hogy a TAB-on ne maradjon ott a régi aréna). **A TAB aréna szerint
          rendezve** (`ArenaScoreboard.cs`, `Arena.ScoreboardByArena`; 2026-12-04, a tulajdonos: „mindig a legkevesebb aréna
          legyen legfelül, vagyis aréna 1 … mikor majd sokan leszünk a szerveren, ez hogy fog akkor kinézni?”): a CS2 a
          TAB-ot csak a pontszám („Pont” oszlop) szerint rendezi, ezért a párbajozó pontszáma 1000 − aréna (aréna 1: 999,
          aréna 2: 998 …); felül az 1-es aréna két játékosa (a T és a CT részen), a várakozók (0) alul. Az ölés és a halál
          oszlopa változatlan; a CS2 ölésért adott pontja a következő képkockán visszaáll. A Discord-kártya „Most a szerveren”
          listája ilyenkor „Aréna 1”-et ír a pont helyett (`src/services/arenaServer.js`) (a klán-tag „ARÉNA 3”, a zárójelet a CS2 teszi köré; tulajnál,
          adminnál és VIP-nél helyette a rang, lásd lent), középen az aréna, a kör és az ellenfél (ELO-val);
        - **nincs assist** (2026-11-08, a tulajdonos képe: „Rupa + m.tamas … betmön”, m.tamas egy másik arénából): a CS2
          a kör végéig őrzi a játékosok sebzésnaplóját, és ebből ad assistot; a mi körünk nem ér véget, így egy korábbi
          ellenfél is kapott. Minden párbaj elején mindkét játékos sebzésnaplója kiürül, és ha a CS2 mégis adna assistot,
          a halálhírből (kill-feed) a plugin kiveszi;
        - **minden párbaj elején tiszta fal** (`Arena.ClearDecals`, `ArenaDecals.cs`; a tulajdonos, 2026-11-09: „nem az a
          gond, hogy ezek vannak, hanem hogy mindig ott maradnak … régebben mindig új kör indult, és ezek resetelődtek”).
          A CS2 a kör elején a játékosok gépén letörli a vért és a golyónyomokat a falakról és a tárgyakról; a saját
          arénában nincs új kör, ezért a plugin minden párbaj elején ugyanezt a két üzenetet küldi a párbajozónak
          (`GE_ClearWorldDecalsEvent`, `GE_ClearEntityDecalsEvent`, `flagstoclear` = `DecalFlags_t.eAllButCannotClear`:
          a pálya saját, nem törölhető díszítései maradnak). Párbaj közben a foltok látszanak, ahogy egy körben. A
          percenkénti aréna-sor mutatja, hány törlés ment ki. Ami nem segített: a test vértípusa és a sebzés „vérzik”
          jelzője (2026-11-08), és a TE_WorldDecal / TE_Decal üzenetek szűrése (2026-11-09: a napló szerint egy sem ment
          ki, a CS2 a foltot nem ezekkel rakja ki); a `r_cleardecals` a CS2-ben csak `sv_cheats` mellett működik.
        - **CS2HUN.HU felirat minden pályán** (`Arena.Branding`, `ArenaBranding.cs`; a tulajdonos kérése, 2026-12-01: a
          téli aréna-pályákon más közösségek logói vannak, „a legjobb az lenne, ha mi is fel tudnánk tüntetni a logónkat a
          pályákon”). A CS2 beépített 3D-szövege (`point_worldtext`); bármelyik pályán működik, a pályához nem kell nyúlni
          (kép-logó így nem lehet, azt a játékosok gépének le kellene töltenie).
          - **Helye** (`Placement`): alapból `wall`, a hely keresése a `BrandGeometry.cs`-ben (CounterStrikeSharp nélkül,
            kamu pályán kipróbálva: `scripts/arena-core-test`, `BrandScenarios.cs`). **2026-12-04 óta** (a tulajdonos három
            képe: a felirat egy falmélyedés elé került és átlógott a fal kiugrására; egy ferde, görbe havas falba belelógott;
            a középső nagy fedezékre került, mert azt vette végfalnak):
            - a felirat **teljes területét** (egy kis ráhagyással) 9×5 sugárral letapogatja: mindenhol fal kell (nem lyuk,
              nem kiugró tárgy), a pontokra illesztett síktól legfeljebb 8 egység eltéréssel. A felirat erre a síkra kerül
              (**ha a fal dől, a felirat is vele dől**), a legjobban kiugró pont elé 1,5 egységgel – sosem lóg bele a falba;
            - a **végfal a kezdőhely mögött** van (a kezdőhelytől kifelé mérve), így a középső fedezék nem lehet végfal;
            - a felirat közepének és négy sarkának **látszania kell** az aréna legalább két pontjáról (a kezdőhelyek és a
              köztük lévő szakasz negyedei, szemmagasságban), nem túl ferdén; és a **saját arénájához** kell a legközelebb
              lennie (alacsony falú pályán ne a szomszéd aréna falára kerüljön);
            - **Pályánként beállítható hely** (`MapSigns`, 2026-12-05, am_winterbound: „ez még mindig rossz helyen van,
              kerüljön lentebb középre”): pl. `"am_winterbound": "oldalfal- közép 80"` (a napló „jelöltek:” sorának nevei).
              Ezt próbálja először, és ezen a pályán az oldalfal előtt álló keskeny tárgy (pl. az aréna közepén a fedezék)
              mögé is néz: a tárgyon átlépve a következő felületen próbál, és a látszás dönti el, jó-e. Az am_winterbound
              7–16. arénájában a középen álló, kb. 145 magas fedezékbe ütközött minden alacsony mérés, és a felirat 170-re,
              az ablakra került (a falon kb. 115 és 235 között ablak van, a sugárnak sík fal; alul 75-ig lábazat). A többi
              pálya helye nem változik. A beállított helynél a 90 alatti „alacsony fal” feltétel 128 egységgel a fal mögé is
              néz (a 14. arénában az ablakos ház előtt egy 145 magas fal áll, a felirat arra kerül).
            - **Minden arénában ugyanott** (2026-12-05, a tulajdonos: „minden pályán nézd meg, … minden arénában ugyanott van-e”):
              ha a választott hely egy arénában nem jó, előbb érdes fallal, majd az oldalfal előtt álló tárgy mögött is
              próbálja, és csak ezután kap az aréna más helyet. A naplóban a „takarva” arénáknál nézőpontonként (CT, T, ¼, ½,
              ¾) az ok: „messze”, „ferdén”, vagy „takarja … egységgel előtte, … magasan”.
            - **pályánként egy hely**: a jelöltek sorrendben – az oldalfal közepe (110, 140, 90, 75, 60, 50, 40, 170 egységgel a
              padló fölött, előbb a CT→T iránytól balra eső oldalon; a 75 és a 60 2026-12-05 óta, am_winterbound, a
              tulajdonos képe: „kerüljön lentebb, középre” – a fal közepén ablak van, és a felirat eddig az ablak fölé, 170-re
              került; a 75 és a 60 sem lett jó, ezért 2026-12-05 óta az 50 és a 40 is jelölt; a 90 alattiak csak olyan falra
              mehetnek, amely a felirat fölött is folytatódik, alacsony válaszfalra nem), a kezdőhely mögötti fal (150–270 egység, hogy a középső
              fedezék fölött is látsszon), végül az oldalfal a középtől eltolva –, az első, amely az arénák legalább
              háromnegyedében jó; ha egyik sem, az, amelyik a legtöbb arénában jó (érdes fallal együtt). Ahol az nem jó,
              ott az első jó jelölt; **ahol egy sem, ott nincs felirat** (inkább semmi, mint egy hibás).
            - **Az irány az arénához kötött** (2026-12-04, a tulajdonos képe a Redline-ról: „minden arénában más helyen van
              a felirat”): a tengely a CT kezdőhelytől a T felé mutat, az oldalfal „+” oldala ettől balra. Korábban a pozitív
              világtengely felé mutatott, és a különböző szögekben álló Redline-arénákban ugyanaz a hely egyszer „+”,
              egyszer „−” volt, ezért mindegyik más helyet kapott. A tükrözött (vagy felcserélt CT/T-jű) arénákat a terem
              „ujjlenyomata” igazítja a többihez: az oldalfalak távolsága öt ponton; ha a tükrözött vagy fordított változat
              sokkal jobban hasonlít az első arénára, az aréna iránya megfordul (a naplóban: „3. aréna tükrözött”).
              Kamu pályán kipróbálva (`BrandScenarios.cs`, 7.): 16 elforgatott, tükrözött és felcserélt aréna, mindben
              ugyanott (a régi változattal két különböző helyen). A napló „helyek:” sora arénánként mutatja a helyet.
            - **A terem iránya a falakból** (2026-12-04, am_map: „menjen balrább, ott, ahol régebben volt, pont
              középen”): ha az oldalfal legfeljebb kb. 35°-ra tér el a kezdőhelyek tengelyétől, a „közép” és az oldalak a
              falhoz igazodnak. Az am_map arénáiban a kezdőhelyek kb. 17°-ban ferdén állnak az egyenes teremben, és a ferde
              tengely mentén mért oldalfal kb. 150 egységgel a CT felé csúsztatta a feliratot (kamu pályán: 8. próba).
            Az oldalfal legfeljebb 1200 egységre lehet, és legfeljebb kb. 53°-ban állhat a mérés irányához (a felirat a fal
            saját síkjára fordul); egy nézőpont legfeljebb 1200 egységről számít (2026-12-04, élesítés utáni próba: az
            am_map és a Redline széles, elforgatott arénáinak a fele nem kapott feliratot).
            Ahol így sincs hely, egy második kör legfeljebb 16 egység egyenetlenséget is elfogad (a naplóban „(érdes fal)”;
            2026-12-04, Redline: három aréna sziklás falán nem volt 8 egységen belül sík rész): a felirat így is a legjobban
            kiugró pont elé kerül, tehát nem lóg bele, csak helyenként kicsit távolabb van a faltól.
            A helyet pályánként egyszer számolja (a kör eleji újrarakás ugyanoda teszi). A naplóban: az elhelyezés
            („elhelyezés: oldalfal+ közép 110; 16/16 arénán; … sugár, … ms”), a jelöltek eredménye okokkal (pl. „egyenetlen”,
            „lyuk”, „kiugrás”, „takarva”, „szomszéd aréna”; az oldalfal közepének jelöltjei mindig), az első két aréna
            felirata, és (2026-12-05 óta) a választott oldalfal függőleges profilja minden arénában a közép vonalában, a
            közép jelöltjeinek arénánkénti eredményével („oldalfal- közép 110 arénánként – jó: 1,2,…; lyuk: 3,…”; ha a hely nem
            oldalfal, az első két aréna mindkét oldalfalának profilja) („falprofil:
            1. aréna oldalfal- (padló 139): -40…90: 410, 100…190: -, …”: a padló fölötti magasságonként a fal távolsága, a
            „-” nyílás, pl. ablak), így látszik, milyen magasan van az ablak vagy a párkány. A `try-map` a betöltött pálya
            feliratsorait is kiírja (a `console` csak a napló utolsó 25 sorát mutatja, és a visszaváltás kitolja őket). Játékban a `!felirat` (root) a
            legközelebbi felirat fajtáját, látszását és a fal–felirat hézagot is kiírja, a `!felirat oda` elé teleportál.
            Korábbi változatok: `above` (az aréna közepe fölött lebegve: „nagyon zavaró”), `floor` (a padlón a kezdőhelyek
            előtt: a ládák alá került), a 2026-12-01-es falmérés (csak a felirat közepén nézte a falat).
          - **Kinézet** (2026-12-04, a tulajdonos: „legyen menőbb, komolyabb, profibb hatású, legyen benne valami
            csillogás, legyen éles”): vastag betű (`FontName`, „Arial Black”; ha a játékos gépén nincs meg, a játék
            alapbetűje), nagyobb felbontással rajzolva (`FontSize` 112 × `WorldUnitsPerPx` 0,16 ≈ 18 egység magas, éles
            betűk), mögötte sötét árnyék (`Shadow`, `ShadowColor`, `ShadowAlpha` 170), és egy csillanás (`Sparkle`,
            `SparkleText` „+”, `SparkleColor` `#FFF4C2`): 6,5 másodpercenként végigfut a betűkön, utána egy betűn felvillan
            (arénánként kicsit eltolva, másodpercenként 32 lépésben). 2026-12-04-ig „✦” volt: a játék betűkészletében nincs
            ilyen jel, és sötét négyzetként takarta a betűket (a tulajdonos képe: „CS2HU▯HU”); a régi beállítást is „+”-ra cseréli.
          - **Színe** (`Flag`, alap): a magyar zászló – egy felirat csak egyszínű lehet, ezért a fehér szöveg (`TextColor`)
            fölé egy piros (`TopColor`, `#CD2A3E`), alá egy zöld (`BottomColor`, `#436F4D`) sáv kerül (`BarText`, ▬ jelek):
            felülről piros, fehér, zöld. `Flag: false` = egyszínű (`Color`).
          - Sok arénánál (`MaxEntities`, 300 sor felett) a padlós módban csak a CT oldal kap feliratot.
          - A kör újraindítása a plugin entitásait törli, ezért az arénák felépítése után és minden kör elején újra kikerül.
            A naplóban pályánként egyszer: „CS2HUN: felirat (CS2HUN.HU, fal) N sorban, M/K arénán.”
      - **Bot páratlan létszámnál** (`Arena.FillBot`): a plugin `bot_quota 1`-et állít, ha páratlan a játékosok száma
        (egyedül is van ellenfél), párosnál 0-t; a bot ELO-t nem kap és nem ad (a bot a naplóban „BOT”). A bot csak
        végső eset (`Matchmaker.cs`, 2026-11-10, átnézés): ember mindig emberrel párosul, ha van szabad, és a botot csak az
        kapja, akinek nem jutott ember (korábban a bot 1000 ELO-nak számított, így egy 1000 körüli játékos akkor is a botot
        kapta, ha egy másik ember is szabad volt). A középső kártyán bot ellen „(bot)” áll, nem ELO.
        **Erőssége** (2026-12-07, a tulajdonos: „erősebb botokat”): `bot_difficulty 3` (profi; 0 könnyű, 1 normál, 2
        nehéz) a `cs2hun-arena.cfg`-ben, minden pálya indulásakor; addig nem volt beállítva (a játék alapértéke). Csak az
        ezután belépő botra hat, ezért a pályaváltáskor újra belépő bot már ilyen.
        **Pályaváltás után** (`Arena/BotFiller.cs`; 2026-11-10, a tulajdonos: „felléptem a szerverre, de nem akar bedobni
        egyik csapatba sem”): a bot a szerver indulása után belépett, de ha az ember a pályaváltáskor fent maradt, a bot
        nem jött vissza (a napló szerint 18:06-kor és 18:58-kor: „1 várakozó, 1 játékos (0 bot)” perceken át). A CS2 a
        pályaváltáskor kiteszi a botot, a plugin pedig megjegyezte, hogy a `bot_quota` már 1, ezért nem állította be
        újra. Most a `bot_quota` valódi értékét nézi; pályaváltáskor 0-ról indul; ha bot kellene, de 10 mp alatt sem lép
        be, kétszer újra beállítja (0 → 1), utána `bot_add_t`; minden próba a naplóba kerül („bot kellene …, de nem lépett
        be”). A csapat nélkül maradt botot csapatba teszi. A percenkénti aréna-sorban a `bot_quota` is látszik. A
        várakozó játékos (aki csapatban van, de nincs ellenfele) nem tud csapatot váltani: a csapatot a rendszer
        osztja, a párbaj kezdetén.
        **Bot nélküli pálya** (`Arena/BotMaps.cs`, `Arena/NoBotMaps.cs`, `Arena.NoBotSwitchSeconds`, alapból 10; a tulajdonos
        döntése, 2026-11-10: „automatikus pályaváltás”): néhány Workshop-pályán a CS2 nem enged be botot (az am_anubis_p-n a
        konzol szerint nyolc próba – bot_quota, bot_add_t – után sem jött, és a pálya betöltésekor: „Nav mesh … differ from
        defaults. Please re-export the map”). A plugin megjegyzi, melyik pályán volt már bot és melyiken nem
        (`plugins/CS2HUN/bot-maps.json`; a telepítés megtartja; ha még nincs, az am_anubis_p rossznak indul). Ha egyetlen
        ember van fent, és nem jön bot (ismert rossz pályán 5 mp, különben a próbák után kb. 1 perc), a chatben szól, és
        10 mp múlva egy olyan pályára vált a szavazás listájából (`RockTheVote/maplist.txt`, `host_workshop_map`), ahol már
        volt bot (ha még nincs ilyen, bármelyik nem rossz pályára). Ha közben más is belép vagy megjön a bot, a váltás
        elmarad. Két automatikus váltás között legalább 2 perc. Két vagy több játékosnál ezek a pályák is maradnak (páros
        létszámnál bot nem is kell; háromnál a várakozó a chatben megtudja, és `rtv`-vel válthat). Ha egy rossz pályán
        később mégis jön bot, jó lesz.
      - **Kezdődobozok és a „Meccs kezdetéig” visszaszámlálás** (`Arena/SpawnBoxes.cs`, `Arena/ArenaTeleports.cs`,
        `KeepMatchStarted` és `RescueFromSpawnBoxes` az `InstantArena.cs`-ben; 2026-12-05, a tulajdonos képei az am_map-ról:
        „nem akart botot bedobni … rá 10 másodpercre dobja be”, „TAB-on azt mutatja, hogy bent van a bot, de mégsincs bent a
        pályán”, „egy fekete valamibe dobott, ahonnan nem tudok kimenni”, „nem értem, miért van ilyen Meccs kezdetéig
        visszaszámláló”). Két ok együtt:
        - Több Multi1v1 pályán (am_map, am_map2, am_aztec, am_usp …) a kezdőpontok egy sötét dobozban vannak a pálya
          alatt, és a pálya `trigger_teleport`-ja dobja fel a játékost az arénába. A plugin a párbaj elején a kezdőpontra
          (a dobozba) tette a játékost, és ha a pálya teleportja nem sült el, ott ragadt. **Most** a plugin egyenesen oda
          teszi, ahova a pálya teleportja tenné (a cél helye és iránya; landmarkos teleportnál az eltolás), és
          negyedmásodpercenként megnézi, van-e élő játékos kezdődobozban: a párbajozót rögtön az arénájába teszi, mást 1 mp
          után oda, ahova a pálya teleportja tette volna (csak a kezdőpontot tartalmazó teleport-mezők számítanak, egy
          leesés elleni teleport nem). Ha valakinek a helyére tevése 1 mp alatt sem jön meg, a plugin pótolja.
        - A CS2 „Game Commencing” szabálya: ha valamelyik csapat kiürül (pl. az egyetlen ember szünetre megy, a bot kilép),
          majd újra mindkét csapatban van játékos, a játék 3 mp-es visszaszámlálással („Meccs kezdetéig: 3…”) újraindítja
          a kört, és mindenkit a kezdődobozokba tesz. Ezért érkezett a bot kb. 10 mp-cel később. **Most** a plugin minden
          képkockán jelzi a játéknak, hogy a meccs már elindult (`m_bFirstConnected`), így ez az újraindítás elmarad
          (a bemelegítés alatt nem nyúl hozzá).
        A naplóban: „… a pálya alatti kezdődobozban volt …; a helyére téve”, „a CS2 újraindította volna a meccset …;
        kimarad” (percenként legfeljebb egyszer), minden kör vége az okával („kör vége (ok: …)”), a percenkénti sorban a
        kimentések és a kimaradt újraindítások száma, a pálya sorában pedig, hány kezdőpont van a pálya alatti dobozban.
      - **Napló:** percenként egy összesítő sor („aréna az utolsó percben: … párbaj indult, … folttörlés; most … párbaj, … várakozó,
        … játékos (… bot), … aréna”), és pályánként az arénák száma; a `console` művelet a CS2HUN sorait mutatja.
      - **Feladás** (`Arena/DuelWatch.cs`, `Arena.ForfeitCounts`; 2026-11-10, átnézés: az ELO-vesztés ne legyen
        megúszható): aki a párbajban már sérült (az ellenfele eltalálta), és kilép, nézőnek megy (`!afk` is) vagy megöli
        magát (a világ öli meg, pl. leesik), **vereséget kap**. A plugin szól a botnak (`POST <ApiBase>/duel`,
        `type: forfeit`, egyedi azonosítóval, így egy feladás csak egyszer számít), a bot a szokásos ELO-val rögzíti
        („feladta” fegyverrel; a weboldalon is így látszik, a chatben az ELO-sor végén). Csak két ember párbajában;
        sértetlenül kilépni továbbra is szabad (nincs ELO). A győztes sorozata nő, a vesztesé nullázódik.
      - **Tétlen játékos** (`Arena/DuelWatch.cs`, `Arena.AfkSeconds`, alapból 30; 2026-11-10, átnézés): aki a párbajaiban
        összesen 30 mp-ig semmit nem csinál (nem nyúl a gombokhoz és az egérhez, nem találja el az ellenfelét, nem ír a
        chatbe), szünetre kerül (néző, mint az `!afk`-kal), az ellenfele új ellenfelet kap. 20 mp után figyelmeztetést kap
        („Itt vagy? Mozdulj, különben szünet jön”). A párbajok közti várakozás nem számít, és bármilyen bevitel nulláról
        indítja. Ez nem feladás (nincs ELO). 0 = kikapcsolva. Visszajönni (2026-12-01, a tulajdonos
        kérése) elég megnyomni egy gombot vagy kattintani; az `!afk` és a csapatválasztás is működik. A saját `!afk`-kal
        szünetelőkre ez nem vonatkozik (ők nézni akarnak, a kattintás a nézett játékost váltja).
        **Csak a saját bevitel számít** (2026-12-23, a tulajdonos: „ha ALT+TAB-bal kilépek … a szerver folyamatosan
        váltogatja az AFK és az aktív állapotomat”; `ArenaIdle.cs`): addig a szünetről a nézési irány 3°-os változása is
        visszahozott. A szünetelő viszont néző, és belső nézetben a gépe a **nézett** játékos irányát küldi a sajátjaként
        (Source SDK, `C_BasePlayer::CalcInEyeCamView`), így amint a nézett játékos fordult, a szünetelő „visszatért”, új
        ellenfelet kapott, 30 mp múlva újra szünetre került, és így tovább. A 2026-12-23-i napló igazolta: 30 szünetből 27
        után 3 mp-en belül „visszajött” a játékos, és 21-szer 3 percen belül megint szünetre került (6 játékos). Azóta:
        - szünetről csak egy **frissen lenyomott gomb** hoz vissza (képkockánként nézve, hogy a rövid kattintás se vesszen
          el), vagy a nézett játékos váltása (`spec_next`, `spec_prev`, `spec_mode`). Az egér mozgatása magában nem: belső
          nézetben nem különböztethető meg a nézett játékosétól;
        - a TAB nem számít (az ALT+TAB része), és az sem, ami végig lenyomva áll (beragadt gomb);
        - párbajban a helyzet változása sem (lökhetik is), a helyére tétel utáni 0,4 mp-ben pedig semmi;
        - a szünet a pályaváltáson is átmegy: aki nem nyom semmit, az új pályán sem kap ellenfelet. Az első estén egyszer
          mégis elveszett (20:41 szünet, 20:52 új pálya, 20:53 megint szünet; UTC). A napló kizárta, hogy a párosító törölte
          volna; ami maradt: gombnyomás a szavazás alatt, `!afk`, vagy a pálya betöltésekor érkező csapatválasztás. Azóta az
          utóbbi nem számít (az első gomb úgyis visszahozza), és a szünet **minden** vége a naplóba kerül, az okával.
        A naplóban a visszatérésnél az oka is ott van („megmozdult (gomb: Attack; a nézési iránya gomb nélkül is változott,
        1,8 mp után)”), a `console` művelet pedig összesíti a szüneteket. Az első estén (2026-12-23, 11 szünet) mind a 10
        visszatérés gombnyomásra jött, és négyszer látszott, hogy a nézési irány 2–3 mp után gomb nélkül változott: a régi
        szabály ezeknél hozta volna vissza a játékost. Próbák: `scripts/arena-core-test/IdleScenarios.cs`.
        **Aki játszik, nem kerülhet szünetre** (2026-12-23, a tulajdonos: a játékosok szerint a rendszer „véletlenszerűen
        AFK-ba helyezte őket, annak ellenére, hogy aktívan játszottak”). Lehetséges volt, a valódi érzékelő kóddal
        megismételve: a párbajt csak negyedmásodpercenként néztük, így egy 60–130 ms-os lenyomás (egy lövés, egy távcső)
        többnyire két minta közé esett, az egér pedig csak a kezdőiránytól 3°-ra számított. Aki szöget tartott, annál több
        párbajon át semmi nem látszott, és az idejük összeadódott 30 mp-ig; gyors (1–2 mp-es) párbajoknál pedig téves
        AFK-jelzés jött (a győztes nem kapott pontot, és „nem mozdult” állt a chatben). Azóta párbajban:
        - a gombokat és az egeret **képkockánként** nézzük, az első bevitelig; a gomb **elengedése** is bevitel;
        - az egérnek az **összes** mozgása számít, 1°-tól (akinek a keze nincs az egéren, annál ez pontosan 0);
        - az ellenfél eltalálása és a chat is azt jelenti, hogy a játékos itt van;
        - csak a látott idő telik: ha a teste épp nem olvasható, vagy a szerver megakad, az nem tétlenség;
        - 10 mp-cel a szünet előtt „Itt vagy?”, minden párbajban egyszer.
        A `console` művelet azt is kiírja, hány AFK-jelzés és figyelmeztetés után **nem** lett szünet: ha sok, az érzékelés
        megint téved.
      - **Belépés: játék vagy nézés** (a tulajdonos kérése, 2026-12-24: „ne kerüljön automatikusan azonnal játékba …
        mindenki maga dönthesse el, mikor szeretne játszani, és mikor szeretne csak nézőként jelen lenni”;
        `Arena/EntryDesk.cs` a szabályok, `Arena/EntryFlow.cs` a játékban, `Hud/HudEntryView.cs` a felület):
        - Aki belép, néző, és egy másodperc múlva megjelenik a választó: **Játék indítása** vagy **Nézőként
          csatlakozás**. Alattuk élő sor: rögtön kap-e ellenfelet vagy hányan várnak, és hány párbaj megy. Amíg nem
          választ, semmi nem teszi be a játékba; a chat kétszer szól neki (15 és 60 mp után).
        - Ugyanezt teszi a `!play` (`!jatek`), a `!spec` (`!nezo`) és a menü „Nézés” / „Játék” gombja. Bármikor át lehet
          váltani; **párbaj közben kérve a párbaj még lemegy**, és csak utána lesz néző (`!play`: mégis marad).
        - **A CS2 saját csapatválasztója ki van kapcsolva** (`sv_disable_teamselect_menu 1`, `cs2hun-arena.cfg`), az M sem
          nyitja ki. Belépéskor a játékos gépe magától kinyitja, és az első este naplója szerint valószínűleg a mi
          választónk alatt is nyitva maradt: négy belépőből kettő a miénken nézőt nyomott, majd 0,7 és 3 mp múlva a gyárin
          játékot, egy pedig 68 mp után csak a gyárin döntött. A jobb oldal a gyárin a CT, a miénken a „Nézőként”. Ha a naplóban újra „(csapatválasztó)” áll
          egy belépő mellett, ez a beállítás nem érvényes.
        - **A néző nem kerülhet a párosításba:** a sorba csak az áll be, aki a „játszik” állapotban van (`JoinArena`,
          `Requeue`), és ha bármi más (admin, plugin, a játék) csapatba tenné, visszakerül nézőnek (`KeepOut`).
        - **A sor:** ha minden aréna foglalt, a várakozó kártyáján látszik, hányadik, és hányan várnak. A felszabaduló
          arénába a legrégebben várakozó kerül, a hozzá legjobban illő ellenféllel. Minden 5 mp várakozás növeli az
          elsőbbségét (`Matchmaker.LeftOutWeight`): próbával mérve (2 aréna, 9 ember, köztük egy sokkal erősebb) a
          leghosszabb várakozás 78 mp-ről 21 mp-re csökkent.
        - **Pályaváltáskor a döntés megmarad** (10 percig, a lassan töltőnek is); aki kilép és visszajön, újra választ.
          Akit a tétlenség tett szünetre, az továbbra is játékos: egy gombnyomásra visszajön.
        - A beállítás: `AskOnJoin` (alapból igen; nemmel mindenki rögtön játszik, mint 2026-12-24 előtt). A naplóban
          „belépés:” sorok: ki mit választott, és percenként, ha változott, hányan választanak, játszanak és néznek.
        - Próba: `dotnet run --project scripts/arena-core-test -- --entry` (kamu szerver a valódi szabályokkal és
          párosítóval: belépés, váltás párbaj közben, admin, tétlenség, pályaváltás, kilépés, sor, és 8 × 1500 véletlen
          esemény 24 játékossal).
      - **`!afk`** (szünet): azonnal nézőnek tesz (a párbajnak vége, az ellenfél újat kap), újra beírva visszakerül a
        várakozók közé. A K4-Arenas `!challenge`, `!duel` és `!queue` parancsa ebben az üzemmódban egy sorban elmondja, mi van
        helyette (az ellenfelet a párosító adja, várólista helyett azonnal jön az új ellenfél); a `!guns` és a `!rounds`
        a fegyverválasztó (fent). A `!parancsok` (`!help`) az itteni parancsokat sorolja (`!guns`, `!ws`, kés/kesztyű,
        `!play`, `!spec`, `!afk`, `!elo`, `!top`, `rtv`, `!dc`).
      - **Néző és csapat nélküli játékos** (`ArenaRules.cs`; 2026-11-08, a tulajdonos: „ha használom a !hide-ot … egy kis
        idő után mégis visszadob”): a SimpleAdmin `!hide`-ja (css_hide) megöli az admint, nézőnek, majd csapat nélkülire
        teszi. A párbaj vége után a rendszer korábban mindkét felet visszatette a várakozók közé, a csapat nélkülit T-be
        rakva. Csapatot csak az kap, aki maga kéri (2026-12-24 óta az új belépő is: lásd „Belépés: játék vagy nézés”). Aki nézőnek vagy csapat nélkülire vált, kikerül a párosításból (a várakozók közül, a
        párbajából, a megtartott arénájából), és a pályaváltás sem teszi vissza. A `!hide` vége (újra `!hide`) nézőnek
        tesz: onnan `!play`-jel vagy a menüből lehet visszajönni.
      - **„Láthatatlan” játékos** (a tulajdonos jelezte, 2026-11-08): párbaj közben a plugin negyedmásodpercenként
        ellenőrzi a párbajozók testét. Ha más csapatban maradt, mint a játékos, átlátszó, vagy nem normál módon rajzolódik,
        kijavítja, és percenként legfeljebb egyszer a naplóba írja („aréna: … nem látszott volna (…); javítva”).
        Párbajba csak T-ben vagy CT-ben lévő játékos kerül. Ha a naplóban „nincs modellje” áll, a skin-plugin
        ügynöke (`!agents`) nem töltődött be.
      - **Állapot:** 2026-11-08 élő próba „instant” módban, este 8 játékossal. Hátravan: a `!guns`/`!rounds` saját menüje
        és adatbázis-táblái. Ha a próba nem sikerül, `"Mode": "k4"` visszaállítja.
      - **Próba:** `dotnet run --project scripts/arena-core-test` (a CI-ban is): arénakeresés kamu pályákon (16, 12, 20
        aréna, szórt kezdőpontokkal, egy közös tér), párosítás (hasonló ELO, szabad arénák száma, visszavágó csak ha
        nincs más), és ki kerül a várakozók közé a csapata szerint (a `!hide` menete, új belépő, néző, `!afk`).
    - **A győzelem–vereség mérleg** (a tulajdonos döntése, 2026-11-01) nem jelenik meg a Discordon (az állapotkártya)
      és a játékban (`!elo`, `!top`); csak az ELO és a helyezés. A weboldalon 2026-12-07 óta látszik (a tulajdonos
      kérése, az 1v1 oldal újratervezése). (Az adatbázisban megvan, a toplista-feltétel – `ARENA_TOPLIST_MIN_DUELS`,
      2026-12-05 óta alapból 1 párbaj – ebből számol.)
    - **Tiszta chat** (a tulajdonos kérése, 2026-12-09: „tisztább, letisztultabb, profibb legyen a chat”): a halálkori
      sebzésjelentés (2026-11-01 óta) megszűnt; párbajonként egyetlen ELO-sor jön; a nem számító párbajról
      2026-12-22 óta páronként félóránként egy; a győzelmi sorozatot csak 5, 10, 15 … győzelemnél
      hirdeti ki (a régi, ölésszámláló 3-as/5-ös kihirdetése és a mérföldkövek közötti saját sorozat-sor kikerült).
    - **Parancsok:** `!elo` / `!rank` [név], `!top`, `!dc` / `!discord`, `!web`, `!parancsok` / `!help` / `!commands`
      (a szerver parancsai témák szerint, 6–7 sorban), `!tippek` (a tippek ki- és bekapcsolása), `!vissza` (visszavágó a
      legutóbbi ellenfélnek, `Arena/DuelChallenge.cs`).
    - **Előtag nélküli chat-parancsok** (`ChatTriggers.cs`, a tulajdonos kérése, 2026-11-01): ahogy a nagy szervereken,
      elég a chatbe annyit írni, hogy `rtv`, `nominate <pálya>` (`nom`), `timeleft` – a `!` vagy `/` nélkül is működik.
      A plugin a játékos nevében lefuttatja a pályaszavazó parancsát (`css_rtv`, `css_nominate`, `css_timeleft`), a
      chat-üzenet ugyanúgy megjelenik. A szó után csak egy pályanév jöhet (betű, szám, `_`, `-`, `.`), így a chatből más
      parancsot nem lehet lefuttatni. A beállításban (`ChatTriggers`) bővíthető, csak `css_` kezdetű parancs lehet;
      üresen kikapcsolva.
    - **Párbaj után az ELO-változás a chatben** (`DuelFeed.cs`, a tulajdonos kérése, 2026-11-01, a Cybershoke
      „Points: 944 [+2 for Kill]” sorainak mintájára): mindkét játékos pár másodpercen belül látja, 2026-12-09 óta pl.
      „Győzelem Ленгер ellen · +8 ELO · fejlövés +1 · ELO-d: 1017”, illetve „Vereség Rupa ellen · −8 ELO · fejlövés −1 ·
      ELO-d: 984”. Előtte „ELO: 1017 [+8 győzelem · +1 fejlövés] · Ленгер ellen” volt, de a tulajdonos képén (2026-12-09)
      az „1017 [+8” rész csillagokká vált: valószínűleg a játékos gépén a Steam szövegszűrője a szóközzel, zárójellel, pluszjellel
      elválasztott számsort (telefonszámnak, linknek nézve) kitakarja. Azóta két szám között mindig szó áll („ELO”,
      „fejlövés”). 2026-12-22 óta: „Győzelem Ленгер ellen · 1008 ELO (+8,6) · ebben +1 fejlövés”, egyetlen sorba férve. Ha a napi párkorlát miatt, vagy mert a vesztes AFK volt (ELO 2), nem számított, azt írja ki. A plugin `DuelFeedSeconds` (alap 2) másodpercenként kéri le a bottól
      (`GET /cs2-api/<ARENA_LOG_TOKEN>/duels?after=<sorszám>`; a bot a memóriában tartja az utolsó 10 perc párbajait, csak
      SteamID-vel, játékbeli névvel és ELO-val), és a táblán is azonnal frissíti az ELO-t. Az első kéréskor és a bot
      újraindulása után régi párbajt nem ír ki. Üres szervernél nem kérdez. Kikapcsolható: `ShowDuelElo: false`.
    - **Bejelentések:** győzelmi sorozat 3, 5, 10, 15, 20 és 30 győzelemnél (bot elleni győzelem nem számít; a feladott
      párbaj győzelemnek számít), és ha valaki a toplista élére kerül. A sorozat pályaváltáskor megmarad (2026-11-10,
      átnézés: a 15 perces pályán korábban nullázódott); csak a vereség és a kilépés nullázza.
    - **Adminok a Discord-rangból** (`AdminSync.cs`): percenként lekéri a bottól az adminlistát
      (`GET /cs2-api/<ARENA_LOG_TOKEN>/admins`: aki a Discordon Próbaidős Admin, Admin vagy FőAdmin (vagy a Discord-
      szerver tulajdonosa), és a `/párosítás`-sal összekötötte a Steam-fiókját), és a rangnak megfelelő jogokat és védettséget adja
      meg (`AdminRanks` a plugin beállításában; alapértékek: `docs/admin-kezikonyv.md`). Akinek a rangja megszűnt, attól
      elveszi – de csak azt, amit ő adott (az `admins.json` és a SimpleAdmin saját adminjaihoz nem nyúl). Ha a bot nem
      válaszol, semmit nem változtat. Belépéskor az admin egy sorban látja a rangját. A bot minden változást (felvétel,
      rangváltás, levétel, Steam-csere) az admin-naplóba ír, a Steam-profil linkjével, és jelzi, hogy az összekötés
      Steam-belépéssel igazolt-e (`/párosítás`), vagy még a régi, a `/stat`-tal kézzel beírt fajta (`src/services/arenaAdmins.js`).
    - **Admin és VIP kiemelése** (`RoleTags.cs`, `PlayerRoles.cs`; a tulajdonos döntése, 2026-11-08: „az adminok meg a
      VIP legyenek külön kiemelve a TAB-on meg mindenhol, ahol lehet”):
      - **ki:** a Discord-rangból kapott adminok (a Discord-szerver tulajdonosa „TULAJ”, a többi „ADMIN”), a
        `configs/admins.json` és a SimpleAdmin adminjai (`@css/root`: TULAJ, `@css/generic`: ADMIN), és a VIP-ek: akinek a
        Discordon VIP-rangja van (`VIP_ROLE_ID`) és a `/párosítás`-sal összekötötte a Steam-fiókját. A VIP-listát a bot az
        adminlistával együtt adja (`vips`); jogot nem kapnak. A VIP a támogatók köszönete (a tulajdonos döntése,
        2026-11-15): a rangot a támogatási oldal vagy egy admin adja, a 25/25-ös szintért már nem jár (akinek megvolt,
        megtartja). Aki megkapja, attól a bot privát üzenetben megköszöni a támogatást, és ha még nincs összekötve, leírja a
        Steam-kötést (`src/services/vipWelcome.js`; zárt privát üzenetnél a `VIP_WELCOME_CHANNEL_ID` csatornába). A weboldalon
        a VIP jelvényt kap a játékosprofilján, a toplistán és a profil megosztási képén (a bot `vip` mezője). A támogatás a
        Patreonon megy (patreon.com/cs2hun; a weboldalon a `/tamogatas` oldal és a `cs2hun.hu/patreon` rövid link): a
        VIP-rangot a Patreon Discord-összekötése adja (a VIP szinthez rendelve; a Patreon botjának rangja a VIP fölött
        legyen a Discord rangsorában), a lemondás után a Patreon veszi le;
      - **TAB és kill-feed:** mindenkinél az aréna, „[ARÉNA 3] Rupa” (2026-12-03, a tulajdonos: „a tulajt ne írja, helyette
        írja az arénát, az fontosabb”; 2026-11-09-től 12-03-ig a rangosoknál „[★ TULAJ]” volt). Itt a CS2 a nevet nem tudja
        színezni; a rangot a név előtti jelvény mutatja (lent);
      - **chat:** csak a név színe jelzi a rangot, előtag nélkül (2026-12-03: „elég … chatben kiemelni a nevét”; a színek
        a 2026-11-09-i döntés szerint): arany-sárga a tulaj, piros az admin, kék a VIP. A játék chat-üzenetét (SayText2) a
        plugin a kiküldés előtt írja át, csak a nevet: a parancsok és a SimpleAdmin némítása érintetlen;
      - **belépési üzenet:** „Rupa csatlakozott · …”, a név ugyanígy színezve;
      - **rangjelvény a TAB-on** (`RoleBadges.cs`; a tulajdonos választása, 2026-12-01: „komolyabb, menőbb” jelölés): a
        név előtti kis kép (a kitett érme helye, `InventoryServices.Rank[5]`) a rang jelvénye lesz – `RoleBadges.Owner`
        (alap 6133, Brigadier General Pin), `Admin` (6110, Guardian Pin), `Vip` (4887, Paris 2023 Diamond Coin); a CS2
        gyűjthető tárgyainak azonosítói (a WeaponPaints `collectibles_hu.json`-ja), 0 = nincs. Képkockánként megtartja
        (a CS2 és a WeaponPaints `!pins` visszaírná); a többiek érméje érintetlen. Próba: `!ikonteszt <szint> <érme>`;
      - `RoleTags: false` kikapcsolja.
    - **Weboldali skinek** (`SkinSync.cs`): 15 mp-enként és belépés után lekéri a fent lévők weboldalon mentett választását
      (`https://cs2hun.hu/api/skins/loadouts?ids=…`, a `SkinApi` beállítás), és ami azóta változott, beírja a WeaponPaints
      tábláiba (ugyanúgy, mint a játékbeli `!ws` menü). A saját arénában utána a CS2HUN maga tölti be a WeaponPaints
      memóriájába (a WeaponPaints `GetPlayerData`-ja, háttérszálon), `wp_refresh` nélkül: minden párbaj elején (a
      győztesnek is) a fegyverek, a kesztyű és az ügynök ebből jön, így a következő párbajtól látszik; a naplóba
      „weboldali skinek betöltve: Név (most T) – T oldalon kesztyű …, CT oldalon …”. Ok (2026-12-15, a tulajdonos: „A
      weboldalon beállított kesztyűskinemet nem mindig tölti be … egy másik kesztyűskint … a szerver egyáltalán nem
      töltötte be”): a `wp_refresh`-t a WeaponPaints egy kör vége után a következő kör kezdetéig csendben eldobja (a saját
      arénában a kör végtelen), élő játékosnál a halálát várta (győztesnél a következő vereségig), és a kesztyűt rögtön
      még a régi adattal írta újra. Figyelem: a weboldal a T és a CT oldalt külön tárolja („Mindkét oldal” módban
      egyszerre állítja); 2026-12-15-én a tulajdonosnál a két oldal kesztyűje különbözött. Máshol (nem a saját aréna)
      maradt a `wp_refresh`: halott játékosnál azonnal, élőnél a kör végén (a fegyvert is újraosztja, ami párbaj közben
      zavarna; a játékos szól erről). Ha a betöltés nem sikerül, a régi út.
      Az adatbázist a WeaponPaints beállításából olvassa (új titok nem kell). Hogy mit vitt már át, a
      `plugins/CS2HUN/skin-sync.json` őrzi, így újraindítás után sem írja felül újra a játékban azóta választottat. Ha a
      weboldal vagy az adatbázis nem érhető el, egyszer figyelmeztet a naplóban, és később újrapróbálja. A pluginnal
      együtt a `MySqlConnector.dll` is felkerül (a WeaponPaints a sajátját hozza a saját mappájában, a kettő változata eltérhet).
    A bot olvasó végpontjáról kérdez (`GET /cs2-api/<ARENA_LOG_TOKEN>/players`, `/top`): ugyanaz a cím és kulcs, mint a
    napló-továbbításé, ezért az `install-addons` a `server.cfg` `logaddress_add_http` sorából írja be a plugin
    beállításába (`configs/plugins/CS2HUN/CS2HUN.json` → `ApiBase`; a kulcs nem kerül a kimenetbe). Ha nincs
    napló-továbbítás, vagy a bot nem válaszol, a plugin ELO nélkül megy tovább. A többi beállítás (frissítés gyakorisága,
    a sorozatok lépcsői, a `!top` hossza, a be-/kilépő üzenetek) a szerveren módosítható, és az újratelepítés megtartja.
    Szövegek: `game-server/plugin/CS2HUN/lang/hu.json` (az `en.json` ugyanaz, hogy a nyelvet váltók is ezt lássák);
  - **skinek (WeaponPaints)**: a tulajdonos döntése (2026-10-28). **A Valve szabályaival ütközik** (a szerver nem adhat
    olyan tárgyat, ami nincs meg a játékosnak). A szerverbérlők szerint a Valve ezért a szerver tulajdonosát korlátozhatja:
    nem kérhet új GSLT-t, tiltják a telefonszámát, rövidebb játéktiltást kaphat. A tulajdonos ezt a kockázatot vállalta.
    - **`!ws`, `!skins`, `!knife`, `!gloves`, `!agents` az új kattintható menüben nyílnak** (a tulajdonos kérése, 2026-12-24:
      „A kés skin kiválasztásánál még a régi menü jön vissza”; `SkinMenu.cs`, `Hud/HudMenu.cs`): kés, utána a skinje;
      kesztyűtípus, utána a skinje; ügynök, oldalanként külön. A választás ugyanazon az úton kerül az adatbázisba, mint a
      weboldalé (`WriteLoadout`), mindkét oldalra. A lista a WeaponPaints saját tárgylistáiból jön (`skins_hu.json`,
      `gloves_hu.json`, `agents_hu.json`). A WeaponPaints WASD-menüi tartaléknak maradtak wp-előtaggal (`!wpknife`,
      `!wpgloves`, `!wpagents`, `!wpskins`): a telepítő így írja a beállításába, és a CS2HUN ezeket nyitja meg annál,
      akinél az új menü nem megy.
    - Parancsok: `!ws` / `!skin` (a kézben lévő fegyver skinjei, a CS2HUN-é; az alap késnél a kések listája
      nyílik; a választás után egyetlen csere és egy „Skin frissítve.” sor: a plugin előbb a WeaponPaints memóriájába
      tölti az új skint, és csak utána kér `wp_refresh`-t – 2026-12-04-ig kettőt kért, mert a WeaponPaints az első kérésre
      még a régi adattal adja újra a fegyvert; `WeaponPaintsBridge.cs`), `!music`, `!pins`, `!stattrak`; `!wp` újratölti
      a választást; `!wsinfo` a tudnivalókat és a weboldalt (`cs2hun.hu/skins`) írja ki. A `!kill` ki van kapcsolva (az
      arénában a saját halál a másiknak adná a kört).
    - A weboldalon (`cs2hun.hu/skins`, Steam-belépéssel) is választható; a szerverre a saját plugin viszi át (fent).
      A weboldal leírása: `website/README.md` (Skinválasztó).
    - A választás a játékszerver MySQL-adatbázisában marad (a `wp_player_*` táblákat a plugin maga hozza létre).
    - Skin-nevek magyarul (`SkinsLanguage: hu`); a 28 nyelvű tárgy-adatból csak a magyar és az angol kerül fel (90 MB helyett
      6 MB). Szövegek: `game-server/lang/WeaponPaints/hu.json` (gyárilag nincs magyar).
    - A menük (MenuManagerCore) magyar szövegei: `game-server/lang/MenuManagerCore/hu.json` (gyárilag nincs magyar).
      2026-11-07-ig a `!ws`/`!knife` menüben a nyers kulcsok látszottak (`menumanager.selected_item`,
      `menumanager.footer`), a kiválasztott elem helyén is. Az `install-addons` felteszi a fájlt, és piros, ha egy
      menü-szöveg hiányzik belőle.
      - **Kinézet** (a tulajdonos kérése, 2026-11-07, az AlphaCS szerver mintájára): a kijelölt elem sárga
        „▶[ … ]◀”, a lábléc „Mozgás: [W/S] | Kiválasztás: [E] | Vissza: [Shift] | Kilépés: [R]”, alatta
        „Lapozás: [A/D]” (narancs, a gombok sárgák).
    - **Egységes menüvezérlés** (a tulajdonos kérése, 2026-12-01: „ez a dolog mindegyik parancsnál egyformán működjön”, és
      az RTV-ben választás közben mozgott a karakter): minden menü ugyanazokkal a gombokkal megy, és **amíg nyitva van, a
      játékos nem mozog**: **W/S** fel/le, **A/D** lapozás (6 soronként; a szavazóban nincs rá szükség), **E**
      kiválasztás, **Shift** vissza (almenüből), **R** kilépés.
      - Az egyetlen forrás: `game-server/configs/menu_controls.json` (CounterStrikeSharp `PlayerButtons` nevek, a
        fagyasztás és a szavazás hossza). A szerveren három menükönyvtár rajzol, az `install-addons` mindhármat ehhez
        igazítja, és piros, ha valamelyik eltér:
        - MenuManagerCore (a WeaponPaints és a CS2HUN tartalék menüi – `!wpknife`, `!wpgloves` … –, az admin menü): a
          `configs/plugins/MenuManagerCore/MenuManagerCore.json` `ButtonsConfig`-ja (gyárilag a vissza a Ctrl volt),
          `MoveWhileOpenMenu: false`; a szerveren átírt egyéb beállítás marad. A WeaponPaints és a SimpleAdmin
          `MenuType`-ja `dynamic`, a CS2HUN a `NewMenuForcetype(…, ButtonMenu)`-t kéri: így a `!menus`-szal választott
          más menütípus (chat, konzol) sem keveri össze.
        - CS2MenuManager (a pályaszavazás: `!rtv`, `!nominate`, a pálya végi szavazás): a repó
          `game-server/configs/CS2MenuManager/config.toml`-ja kerül a `shared/CS2MenuManager/config.toml` helyére
          (gyárilag a kilépés a Tab volt, és a játékos mozoghatott); a lábléc és a kijelölés színe olyan, mint a többi
          menüé. A szavazó minden menüje WASD-menü, a szavazás 15 mp (gyárilag 60, a pálya végén 150), mert addig áll a
          játékos; az R-rel bármikor kiléphet.
        - KitsuneMenu (a K4-Arenas menüje, ha a K4 aréna fut): `game-server/configs/KitsuneMenu` (lásd lent).
      - **Két menü egyszerre:** ha a játékosnak nyitva van egy menüje (pl. `!knife`), és megnyílik a pályaszavazás, a
        CS2HUN menüőre (`MenuGuard.cs`) ötödmásodpercen belül bezárja a másikat; különben mindkettő
        ugyanarra a gombra lépne, és felváltva rajzolnának.
      - A `!guns` kategóriáiból a Shift (vagy a „« Vissza” sor) a főmenübe visz.
    - **Pályaszavazás: minden pálya, a gyűjtemény sorrendjében** (a tulajdonos kérése, 2026-12-01): nincs pihentetett
      pálya (`General.MapsInCoolDown: 0`, gyárilag 3 – 4 pályánál így csak egy maradt a menüben), és a szavazás az összes
      pályát mutatja (`MapsToShow` = a pályalista mérete; a pálya végi szavazásban eggyel több, mert a „Maradjon” sor is
      egy hely – 2026-12-09-ig így egy pálya kimaradt). A pályalista (`maplist.txt`) a Workshop-gyűjtemény
      sorrendjében készül. A RockTheVote a szavazás pályáit mindig véletlenszerűen keveri (nem állítható): a CS2HUN
      menüőre (`MenuGuard.cs`) minden frissen nyílt szavazómenü sorait a pályalista sorrendjébe rendezi (a sor a saját
      választásával együtt mozog, a szavazat a kiírt pályára megy; a „hosszabbítás” a végére kerül).
      - **Szavazás számmal** (a tulajdonos kérése, 2026-12-09: „sokan ahhoz vannak szokva, hogy a számokkal válasszák
        ki a mappokat”; `VoteNumbers.cs`, `VoteMenuRows.cs`): a menüőr a pályamenü sorait sorszámmal látja el („1. am_redline”,
        a szám az egész listában egyedi, a 2. lapon is). A CS2 a szám-gombokat nem küldi el a szervernek (azokkal a kliens
        fegyvert vált), ezért – ahogy a nagy szervereken – kétféleképpen lehet számmal szavazni: a chatbe írva (`!3` vagy
        csak `3`; a sor nem jelenik meg a chatben), vagy gombra kötve: `bind 3 "slot3;css_3"` (a gomb így fegyvert is vált,
        szavazáskor a 3. sorra szavaz; `css_1`…`css_9`). A szavazás elején a chat pályánként egyszer szól erről, és a
        teljes 1–9-es bind-sort a játékos konzoljába írja. A W/S + E ugyanúgy megy. A választás a menü saját útján megy
        (`Choose`: letiltott sor, hang, bezárás), a szavazat a sorhoz kötött pályára (a RockTheVote a nevet a sor
        választásában tartja, a felirat változása nem számít). Próba: `scripts/arena-core-test` (kamu menüvel).
      - **Ami nem megy:** a menükezelő (MenuManagerCore 1.4.1, a legfrissebb) a címet változatlanul írja ki, és nem
        rajzol oldalszámlálót („2/21”) vagy „↓” nyilakat. Ezekhez a pluginon kellene változtatni.
      - **Kattintható szavazómenü** (a tulajdonos kérése, 2026-12-09; `game-server/configs/vote_panorama.json`): ha a
        `WorkshopId` be van írva, a pálya végi és az `!rtv`-szavazás egy egérrel kattintható panel (a RockTheVote 2.4.0
        „panorama” menüje, `EndOfMapVote.MenuType: panorama`, `PanoramaMenu`) a WASD-menü helyett; a `!nominate` marad
        WASD-menü. A panel kinézete egy saját Workshop-csomag (`game-server/workshop/cs2hun_vote`: a RockTheVote
        neveivel, a CS2 HUN saját designjával, élő szavazatsávokkal, `docs/kozepso-panelek.md`; fordítás és feltöltés a mappa `README.md`-je szerint,
        Windowson, a CS2 Workshop Toolsszal). A játékosok gépére a **MultiAddonManager** (Source2ZE, v1.7.5,
        Metamod-bővítmény) tölti le: az `install-addons` ilyenkor a többi mellé csomagolja, és megírja a beállítását
        (`cfg/multiaddonmanager/multiaddonmanager.cfg`: `mm_extra_addons "<WorkshopId>"`, `mm_block_disconnect_messages 1`).
        Csatlakozáskor és pályaváltáskor a játékos egyszer gyorsan újracsatlakozik (így tölti le a csomagot; „kilépett”
        üzenet nélkül). Egyszerre legfeljebb 10 sor: 9 pálya + „Maradjon” (a RockTheVote panelje ennyit rajzol; a többi
        pálya `!nominate`-tel kerülhet be). A CS2HUN (`PanoramaVote.cs`, `PanoramaVoteBridge.cs`, a RockTheVote 2.4.0
        belső neveivel, reflexióval) a szavazás első tizedmásodpercében a panel sorait a gyűjtemény sorrendjébe rendezi
        (csak amíg senki nem szavazott; a panel szövegét a RockTheVote saját rajzolója frissíti, hiba esetén minden
        visszaáll), a chatbe is kiírja a sorokat számmal, és a `!3` / `3` / `css_3` a panel 3. sorára szavaz (annak is,
        akinél a panel nem jelent meg), visszajelzéssel („A szavazatod: …”; a RockTheVote alapból nem enged
        újraszavazást). Ha a RockTheVote belső nevei nem stimmelnek (másik változat), mindez kimarad, a panel a
        RockTheVote saját útján megy. Az `install-addons` az újraindítás konzoljából kiírja a MultiAddonManager sorait,
        és piros, ha a csomag letöltése nem sikerült. Próba: `scripts/arena-core-test` (kamu RockTheVote-tal) és a
        telepítő próbája (be, ki, letöltési hiba, hibás azonosító).
        **Visszaállítás:** a `WorkshopId` üresre (`""`), és `install-addons`: a MultiAddonManager lekerül, a szavazás
        újra a számozott WASD-menü.
    - **A `!guns` és a `!rounds` menüje ugyanígy működik** (a tulajdonos kérése, 2026-11-07): ezt a K4-Arenas a saját
      menükönyvtárával (KitsuneMenu, `shared/KitsuneMenu`) rajzolja, gyárilag angolul és más gombokkal („Move: WASD |
      Select: Jump | Exit: TAB”). A repó két fájlja (`game-server/configs/KitsuneMenu/`) a dll mellé kerül:
      `menu_config.jsonc` (W/S mozgás, E kiválasztás, R kilépés, a fegyvermenü almenüjéből Shift vissza) és
      `menu_translations.jsonc` (ugyanaz a magyar lábléc, mint a `!ws` menüé). A K4 menücímeiben nincs chat-színkód (a
      menü HTML, a címet a KitsuneMenu színezi). Az `install-arena`, a `configure-arena` és az `install-addons` felteszi,
      és piros, ha egy gomb neve ismeretlen, vagy két funkció ugyanazon a gombon van. A KitsuneMenu csak a szerver
      indulásakor olvassa be (a futások újraindítanak). A menü kinézete (piros cím, „►” jelölő) a könyvtárban rögzített.
    - A CounterStrikeSharp `core.json`-jában `FollowCS2ServerGuidelines: false` (enélkül a plugin nem adhat skint).
    - A szerveren átírt egyéb beállításai (menütípus, kikapcsolt funkciók) megmaradnak;
  - minden üzenet előtagja `[CS2-HUN]`;
  - **a játéknapló nem íródik a panel konzoljába** (a tulajdonos döntése, 2026-10-30): a `server.cfg` végére
    `sv_logecho 0` kerül (az esetleges régi sor helyett; a fájl többi sora változatlan, és ha nem olvasható, nem ír semmit).
    A panel „Error” füle minden sort hibának számolt, amiben „error” betűsor van, így a „TERRORIST” szót is: minden ölés,
    kör és pontszám „hiba” lett (99+). A napló a bothoz (`logaddress_add_http`, ELO) és a naplófájlba ugyanúgy megy, csak
    a konzolban nem látszanak az ölések, a chat és a be- és kilépések. A CS2 saját csapatváltási sorai
    (`ChangeTeam() CTMDBG …`, `OnPreResetRound => CTMDBG …`) nem a naplóból jönnek, ezek megmaradnak, így az „Error”
    számláló lassabban, de nő tovább. A valódi hibákat a `console` válogatja ki.
  A repó nyelvi fájljaiban (`game-server/lang/*/hu.json`) kapcsos zárójelben csak színkód (`{green}`, `{lime}` …) vagy
  kitöltendő hely (`{0}`, `{1:N2}`) állhat; a szkript (`install-arena`, `configure-arena`, `install-addons`) ezt minden
  feltöltés előtt ellenőrzi, és hibánál a kulcs nevével piros.
  A SimpleAdmin szórakoztató parancsai és rejtőzködő modulja, a más rendszerekhez való natív könyvtárak és a
  hibakereső fájlok nem kerülnek fel. A naplóból ellenőrzi a betöltést; adatbázis- vagy betöltési hibánál piros, és a
  hibasor után kiírja a következő sorokat is (ott áll az oka).
- `try-map` (a `value` mezőben egy vagy több Workshop-pálya azonosítója, vesszővel; 2026-11-13): pályák kipróbálása,
  mielőtt a gyűjteménybe kerülnének (a gyűjteményt csak a tulajdonos szerkesztheti a Steamen).
  - **Csak üres szerveren** fut (ha játékos van fent, vagy egy másik futás dolgozik, piros, és nem vált pályát).
  - Egyenként betölti a pályákat (`host_workshop_map`, a panel konzolparancsával; a szerver előbb letölti, legfeljebb 10
    percig vár), és pályánként kiírja:
    - az arénák számát a CS2HUN naplójából (4 alatt figyelmeztet);
    - a navigációs háló hibáját a betöltés konzoljából („Nav mesh … Please re-export the map”: ilyen pályán nem lép be
      bot, mint az am_anubis_p-n); az ártalmatlan „CNavMesh::TestRayToMesh” sor nem számít;
    - a panel „Error” fülére kerülő sorokat.
  - A végén visszavált a gyűjteményre (`host_workshop_collection`). Újraindítás nincs.
- `set-collection` (a `value` mezőben a Workshop-gyűjtemény azonosítója): a szerver ennek a gyűjteménynek a pályáiról indul
  (a panel „Workshop Collection” beállítása), újraindítással. Megvárja, hogy a szerver ténylegesen újrainduljon és a
  pályák letöltése után válaszoljon (legfeljebb 15 percig), és kiírja, melyik pályán fut. Ha nem válaszol, a futás piros;
  ha gyári pályán (pl. `de_dust2`) indult, figyelmeztet: ilyenkor a gyűjtemény valószínűleg nem nyilvános.
  A gyűjteménynek **közzétettnek és nyilvánosnak** kell lennie (a Steamen a „This collection is not yet published” sáv ne
  látsszon), különben a szerver nem tudja letölteni.
- `set-slots` (2026-11-15): a létszám a `game-server/configs/slots.json` szerint: **30 nyilvános + 2 foglalt hely** a
  VIP-eknek és az adminoknak (a foglalt hely a tulajdonos döntése, 2026-11-15; a 30 a 2026-12-03-i terheléses próba
  eredménye, előtte 20). A panel `MAX_PLAYERS`-e a kettő összege (32), a `server.cfg`-ben `sv_visiblemaxplayers` a
  nyilvános (30): a szerverlistában, a Discord-kártyán és a weboldalon ennyi hely látszik. Aki foglalt helyen van, azt a
  Discord-kártya „30 / 30 (+1 foglalt helyen)”, a weboldal „30 / 30 +1 foglalt” alakban írja (nem „31 / 30”). A weboldal
  1v1 oldalán a VIP-rész és a „Helyek” cella a 30 + 2-t írja (a támogatás oldal és a VIP-üdvözlés is): ha a
  `slots.json` változik, ott is
  (`website/README.md`, *VIP*). Ha a
  nyilvános helyek betelnek, csak VIP vagy admin maradhat bent: a CS2HUN plugin (`ReservedSlots.cs`, `ReservedSlots: false`
  kikapcsolja) a belépés után 1,5 mp-cel kilépteti a többieket („A szerver tele van (20/20). Foglalt hely a VIP-eknek és az
  adminoknak jut…”). A botok nem számítanak. Ha a `MAX_PLAYERS` a panelen nem írható át, a futás piros, és semmi nem
  változik; ha minden a helyén, nem indít újra. Foglalt hely nélkül (`ReservedSlots: 0`) az `sv_visiblemaxplayers` -1.
  Megjegyzés: páratlan létszámnál (31 ember) a saját aréna egy botot is beállít, ő is foglal egy helyet, így ilyenkor a
  32. hely betelik.
  **Miért 32 (a 2026-12-03-i load-test):** a csomag 2 CPU-mag és 6 GB; 10/20/30/32 párbajozó bottal a CPU 17/29/41/45%
  (a 200%-ból), a memória 1,1–1,25 GB, a tick végig 64/s, akadás alig (0–1 db 15 mp-enként). 40, 50 és 60 kért botból is
  csak 32 lépett be: a CS2 egy csapatba legfeljebb annyi játékost enged, ahány kezdőpont van, és mind a 10 pályán 16
  aréna = 32 kezdőpont. Ennél több hely nem használható; a gép a 32-t bőven bírja.
- `load-test` (2026-12-03, a tulajdonos kérése: „mennyit bírna meg a szerver … a legprofibban letesztelnéd, és a végén be
  is állítanád a tökéletes felhasználókorlátot”): terheléses próba, csak üres szerveren. A `MAX_PLAYERS` ideiglenesen 64
  (a CS2 felső határa), utána lépcsőnként (`value`, alapból `10,20,30,40,50,60`) N bot a szerveren a CS2HUN plugin
  `css_terheles N` parancsával (csak a szerverkonzolból; a botok egymással párbajoznak az arénákban, a bot-szabály addig
  áll, `LoadTest.cs`). Lépcsőnként 75 mp beállás, utána 6 mérés 10 mp-enként a panelről (CPU, memória); a plugin
  15 mp-enként a naplóba írja a tényleges tick/s-t, a leghosszabb ticket és az akadásokat (> 2 tick). A végén
  `css_terheles 0`, és a létszám vissza a `slots.json` szerint (set-slots). Az eredmény táblázata a futás összegzésében.
  A bot a gépnek többet dolgoztat, mint egy ember (útkeresés), a hálózatnak kevesebbet.

**Saját ütemező és állandó teljesítménynapló** (2026-12-07, a tulajdonos: „memóriaszivárgás vagy indokolatlan
CPU-terhelés … ne csak tüneti kezelés”; `Scheduler.cs`, `PerfMonitor.cs`). A CounterStrikeSharp (1.0.378 és a legfrissebb
1.0.381 is) minden `AddTimer`-t a plugin `Timers` listájába tesz, és onnan sosem veszi ki, a visszahívást pedig „örökre”
bejegyzi (`FunctionReference`, Permanent), az egyszeri időzítőt is. Párbajonként játékosonként ~85 egyszeri időzítő indult
(kés-őr, előhúzás-mérés, késleltetett kés), forgalmas estén percenként ~4–5 ezer, a szerver újraindításáig megtartva
mindazt, amit elértek (játékos, párbaj): a memória és a szemétgyűjtés ideje folyamatosan nőtt. Most minden egyszeri,
késleltetett feladat (`After`, pályaváltáskor elmaradó: `AfterThisMap`) a saját sorba kerül, amit a plugin egyetlen
képkocka-figyelője futtat le (a játék idejével mérve, mint az `AddTimer`: a pálya betöltése alatt áll), és utána nem marad
belőle semmi; az ismétlődő időzítők (néhány darab) maradnak. Próba:
`scripts/arena-core-test` (sorrend, azonos idő, hibatűrés, 200 ezer feladat 40 percen át). A plugin 5 percenként egy sort ír
a naplóba (ha volt játékos): „CS2HUN: teljesítmény az utolsó 5 percben: … | tick X/s, leghosszabb képkocka-köz, akadás
(>2 tick, ebből 100 ms fölött) | plugin: átlag ms/képkocka, a legtöbbet futó részei | .NET: GC, szünet, foglalás MB/perc,
halom | memória | időzítők: CSS N, saját M várakozik (K lefutott)”. A „CSS N” állandó kell maradjon (eddig percenként
ezrekkel nőtt). Ha 250 ms-nál tovább nem jön képkocka (játékos van fent, nem a pályaváltás körül), azonnal egy
„CS2HUN: akadás: …” figyelmeztetés is megy, benne a plugin és a .NET szemétgyűjtésének ideje az előző képkockában.

A munkafolyamat ugyanazt a `PANEL_API_KEY` secretet használja, mint a bot telepítése (a kulcs a Cybrancee-fiókhoz tartozik,
így a játékszervert is eléri), a játékszerver azonosítója (`711efe60`) a munkafolyamatban van. A bot szerveréhez nem nyúl.
Próba kamu panellel: `node scripts/game-server-test/run.js` (a próbacsoportok 4-esével párhuzamosan, ~5 perc;
`GS_TEST_JOBS=1` az egymás utáni sor). A PR-okon a „Tesztek” munkafolyamat `game-server` feladata csak akkor futtatja, ha a PR
a telepítő fájljaihoz nyúl (a szkript és segédei, a próba, a `tests.yml`, a `game-server` mappa a plugin forráskódja
nélkül, de a nyelvi fájljaival); egy Discord-bot vagy weboldal-módosításnál a lépés kimarad, és a CI ~1 perc.

**Kézzel** (ha a munkafolyamat valamiért nem használható):

1. **Metamod:Source** – ha a panelen van telepítő, azzal. Kézzel: a csomag `addons` mappáját a szerver `game/csgo/` mappájába
   másolod, és a `game/csgo/gameinfo.gi` fájlban a `Game_LowViolence csgo_lv` sor **alá** beírod: `Game csgo/addons/metamod`.
   Ellenőrzés: a szerver konzoljában a `meta list` parancs válaszol. (A CS2 frissítései a `gameinfo.gi`-t felülírhatják: ha a
   pluginok egy frissítés után eltűnnek, ezt a sort kell visszaírni.)
2. **CounterStrikeSharp** – a `with-runtime` nevű csomagot töltsd le (ebben a .NET is benne van), és az `addons` mappáját
   ugyanoda másold. Ellenőrzés: a konzolban a `css_plugins list` parancs válaszol.
3. **Aréna plugin** – lent.

### Aréna plugin

| Plugin | Állapot (2026. október) | Megjegyzés |
| --- | --- | --- |
| **K4-Arenas** (KitsuneLab) | A legelterjedtebb. Utolsó kiadás: v2.0.8. 2026. július 31. óta archivált (nem fejlesztik tovább). | Bármelyik aréna pályán működik, van létra, fegyverválasztás (`!guns`), körtípusok, kihívás, 2v2/3v3 körök. **MySQL-adatbázis kell hozzá** (a játékosok beállításait tárolja). |
| **alerena** (a K4-Arenas folytatása) | Aktívan fejlesztik, de még csak kiadás előtti (3.0.0-rc) változat, kevés felhasználóval. | Nem kell hozzá adatbázis-szerver, és van benne beépített ELO (`!top`, `!elo`). Akkor érdemes rá váltani, ha a K4-Arenas egy CS2-frissítés után nem működik. |
| CS2-Multi-1v1 | A szerzője szerint nem támogatott. | Csak egy pályára van felkészítve. Nem ajánlott. |

Ajánlás: **K4-Arenas**. Telepítés: a kiadás (`Releases`) zip-jét a `game/csgo/addons/counterstrikesharp/` mappába bontod
(a zip mappaszerkezete szerint), egyszer elindítod a szervert, hogy elkészüljön a beállítófájlja
(`addons/counterstrikesharp/configs/plugins/K4-Arenas/`), abba beírod a játékszerver MySQL-adatbázisának adatait, majd
újraindítod a szervert.

**Fontos az ELO miatt (3. rész):** a 2v2/3v3 köröket a plugin beállításaiban kapcsold ki, mert ott egy ölésből nem derül ki,
ki kit győzött le egy az egy ellen.

### Pályák

Aréna pálya kell (sok kis, egyforma aréna, mindegyikben egy T és egy CT kezdőpont). A Workshopban az „1v1 arena” keresésre
sok van; a legismertebb az `aim_redline` család. Egy Workshop-pálya indítása: `host_workshop_map <workshop-azonosító>`
(a panelen általában a „Workshop map ID” mezőben adható meg indulási pályának). Annyi játékost engedj (`maxplayers`), ahány
aréna × 2 van a pályán.

### Ajánlott alapbeállítások (`game/csgo/cfg/server.cfg`)

```
hostname "CS2 HUN | 1v1 Aréna | cs2hun.hu"
sv_password ""            // nyilvános szerver
sv_lan 0
sv_region 3               // Európa
rcon_password ""          // RCON nem kell a bothoz: üresen hagyva ki van kapcsolva
mp_autoteambalance 0
mp_limitteams 0
sv_hibernate_when_empty 0 // üresen is ébren marad (a SimpleAdmin kéri; a configure-arena állítja be)
sv_logecho 0              // a játéknapló nem íródik a konzolba (az install-addons állítja be; a bot ugyanúgy megkapja)
```

A bothoz **nem kell** RCON-jelszó és plugin sem: a bot ugyanazt a nyilvános lekérdezést használja, amit a Steam
szerverböngészője (A2S). Csak az kell, hogy a szerver UDP-portja (alapból 27015) kívülről elérhető legyen.

---

## 2. A bot és a weboldal

### Mit tud már

| Rész | Mit csinál |
| --- | --- |
| Állapotkártya | Egy csatornában egyetlen, magától frissülő kártya: online/offline, pálya, létszám (botok nélkül), a fent lévő játékosok pontszám szerint (legfeljebb 15), a konzolba írható `connect` parancs, és két gomb (Csatlakozás, Részletek). A linket vagy Discord-meghívót tartalmazó játékosnév helyett „Játékos (link a névben)” látszik, hogy a névvel ne lehessen reklámozni. Percenként kérdezi le a szervert, de csak akkor szerkeszti a kártyát, ha valami változott (és legalább 10 percenként, hogy a fent lévők adatai ne legyenek régiek). |
| `cs2hun.hu/1v1` | Élő állapot (a bot 5 percenként küldi a weboldalnak), csatlakozás gomb (`steam://connect/…`), a szerver címének (IP) és a konzolparancsnak az egy kattintásos másolása, a most futó pálya, a működés, a csatlakozás lépései és a szabályok. A főoldal 1v1 Arena oldala az állapotot, a létszámot és a pályát mutatja. Játékosnevek a weboldalon nincsenek, csak a Discordon. |
| Csatlakozás gomb | A Discord link gombja `steam://` címet nem fogad el, ezért a gomb a `cs2hun.hu/1v1#csatlakozas` címre visz, ahonnan az oldal magától megnyitja a Steamet (ha a szerver online). |

Offline-nak csak két egymás utáni sikertelen lekérdezés után számít a szerver (egy elveszett UDP-csomag még nem az). A
konzolba csak az állapotváltás kerül (egy sor: „nem válaszol”, illetve „újra elérhető”); ha a szerver már a bot
indulásakor sem fut, arról nincs sor.

### Bekapcsolás (amikor a szerver fut)

A `.env` két beállítása kell (GitHub → Actions → **Env config (Cybrancee)** → `set`, majd újraindítás; lásd
[deploy-cybrancee.md](deploy-cybrancee.md)):

| Beállítás | Példa | Mit állít |
| --- | --- | --- |
| `ARENA_SERVER_ADDRESS` | `185.10.20.30:27015` | A játékszerver címe (IP vagy domain, kettősponttal a port). Ez nem titok: a játékosok is ezt írják be. |
| `ARENA_STATUS_CHANNEL_ID` | `1234567890123456789` | Ebbe a csatornába kerül az állapotkártya. Érdemes egy külön, csak olvasható csatorna (pl. `#1v1-szerver`), ahol a botnak van üzenetküldési joga. |

Opcionális: `ARENA_POLL_INTERVAL_MS` (alap 60 000 = 1 perc, legalább 20 000), `ARENA_SERVER_TITLE` (a kártya címe),
`ARENA_PAGE_URL` és `ARENA_CONNECT_URL` (a két gomb címe). Sikeres indulásról a konzolba nem kerül sor. A kártya kb. 15 másodperccel az indulás után kerül ki.

**A kártya** (2026-12-04 óta kép nélkül, a tulajdonos kérése: „a kép mégsem kell, csak a fontos infók; legyen letisztult,
egyedi és nagyon profi”): a cím a weboldalra mutat; alatta egy sorban az állapot, a pálya és a létszám („**Online** ·
Winterbound · 2 / 30 játékos”); mezők: *Csatlakozás · CS2 konzol (~)* (a `connect` parancs, másolható), *Toplista* (2026-12-05
óta a szezon neve nélkül, a tulajdonos: „ne legyen ott sehol sem az, hogy: 1. szezon”; top 3: ELO és rang, az összekötött tag Discord-említéssel, ami nem pingel), és ha van, *Most a szerveren* (legfeljebb
8 név, pont szerint); lábléc nélkül (2026-12-05-ig a láblécben a frissítés ideje volt). Két gomb: Csatlakozás és Toplista; ez 2026-12-05 óta a weboldal külön 1v1-toplistájára visz (`cs2hun.hu/1v1-toplista`, az első 50 játékos; korábban „Toplista és profilok” néven az `/1v1` oldalra). A tulajdonos: „csak annyit írni, hogy Toplista, ami egyből a weboldalon az 1v1 aréna toplistájához vinne, ami egy külön oldal kéne legyen”.
Kibővítve (2026-12-04, a tulajdonos: „külön szobát kap, nyugodtan ki lehet tölteni hasznos infóval”): a toplista a top
10 (alatta: hány játékos van a toplistán, és hány párbaj után kerülsz fel), *Legutóbbi párbajok* (az utolsó 5: győztes ›
vesztes, fegyver, fejlövés, +ELO, mikor). (Alul egy sorban *Párbajok (24 óra)*, *Toplistán*, *Szezon* is volt, és egy második,
„Tudnivalók” rész; ez a tulajdonos kérésére ugyanaznap lekerült, a számok és a lábléc 2026-12-05-én: „ezt a részt
töröld, nem kell”.) Az 1v1 pályák olvasható
nevei: `src/services/arenaMapNames.js` (pl. `am_map` → Aim Map).
**Mindig egy kártya** (2026-12-04: egy átmeneti Discord-hiba után új kártya ment ki, a régi tovább frissült, így kettő
lett): új kártya csak akkor megy ki, ha a régit tényleg törölték (Unknown Message, 10008); más hibánál a következő
percben újrapróbálja. Ha az új kártya azonosítója nem menthető, az új kártya törlődik. Indításkor (és új kártya után) a bot
a csatorna utolsó 30 üzenetéből törli a saját korábbi, ottfelejtett 1v1 kártyáit.

**Újraküldés** (2026-12-04: a tulajdonos asztali Discordján a kártyából csak a két gomb látszott): a mentett kártyán ott
a kinézet változata (`CARD_LAYOUT_VERSION` az `arenaServer.js`-ben). Ha ez régebbi, a bot egyszer törli a régi kártyát, és
egy új, teljes kártyát küld (előbb törlés, utána küldés, így sosem lesz kint kettő). Ha a kártya kinézete lényegesen
változik, elég a számot eggyel növelni, és a következő indításkor friss kártya megy ki. Ha valaki a kártyán a
„beágyazások eltávolítása” gombbal elrejtette az embedet, a következő frissítésnél a bot visszakapcsolja. Ha az új
kártyából is csak a gombok látszanak, a saját Discordodban kapcsold be: Beállítások → Csevegés → „Beágyazások és
linkelőnézetek megjelenítése” (ez a botok kártyáit is elrejti).

### Próba

`node scripts/arena-test/arena.js` – egy kamu CS2 szervert indít a gépen (UDP), és végigpróbálja a lekérdezést (challenge,
több csomagos válasz, időtúllépés, szemét válasz), a kártyát (kikerül, csak változáskor szerkeszt, offline és vissza, törölt
kártya helyett új, Discord-hiba, átmeneti hibánál nincs második kártya, az ottfelejtett kártya törlődik), és a weboldalnak
küldött adatot. A GitHub minden PR-nál lefuttatja.

### Fájlok

- `src/services/a2sQuery.js` – a szerver lekérdezése (A2S_INFO, A2S_PLAYER), külső csomag nélkül.
- `src/services/arenaServer.js` – figyelés, állapotkártya, a weboldalnak küldött adat.
- `website/public/1v1.html`, `arena.css`, `site.js` – a weboldal oldala (a főoldal 1v1 Arena fele is ebből az adatból él).

---

## 3. ELO-toplista

Minden játékosnak van ELO-pontja, és van toplista a Discordon (az állapotkártya top 3-a) és a weboldalon
(`cs2hun.hu/1v1#toplista`). Aki a `/párosítás` paranccsal összekötötte a Steam-fiókját, a Discord-nevével szerepel (a weboldalon
a `WEBSITE_HIDDEN_USER_IDS`-ben lévők név nélkül), a többiek a játékbeli nevükkel.

### Honnan tudja a bot, ki kit győzött le?

A CS2 szerver beépített naplóküldésével (`logaddress_add_http`): a játékszerver HTTP-n elküldi a naplósorait a bot
Cybrancee-szerverének saját portjára (a bot panelján a **Ports** / Network fülön látszik, pl. `5015`). A bot ezt a portot
magától használja (a Pterodactyl a `SERVER_PORT` változóban adja át), a Cybrancee-n semmit sem kell átállítani.

A naplóban minden ölés egy sor (`"Név<…><[U:1:…]><CT>" … killed "Név2<…><[U:1:…]><TERRORIST>" … with "ak47"`). Egy
aréna-körben az ölés dönti el a párbajt, ezért **minden két ember közti ölés egy megnyert párbaj**. Nem számít:
a bot, a konzol, a zuhanás és az öngyilkosság, a csapattárs megölése, a bemelegítés, és ami két kör között történik (a
„Round_End” vagy a pályaváltás „Match_Start” sora után a következő „Round_Start”-ig). A bot indulásakor kör közbennek
veszi az állapotot: a saját arénában egy kör a teljes, 15 perces pálya, és 2026-11-10-ig a bot újraindulása (minden
frissítése) után a pálya végéig egy párbaj sem számított.

**A K4-Arenas beállításaiban kapcsold ki a 2v2/3v3 köröket**, mert ott egy ölésből nem derül ki, ki kit győzött le egy az
egy ellen.

### Pontszámítás

- Mindenki **0** ponttal, **Silver I**-ről indul (a tulajdonos döntése, 2026-12-01; korábban 1000-ről, Gold Nova II-ről).
  **0 alá senki nem eshet:** ha a vesztesnek kevesebb pontja van, mint a veszteség, 0-ra áll.
- **ELO 3 (2026-12-08, a mostani):** rejtett tudásérték (Glicko-2; a párosítás ezt használja) és a belőle számolt látható
  ELO (a rang és a toplista ebből). Egyenlő erőnél továbbra is +8 / −8, a fejlövés +1-e a vesztestől. A sorozatbónusz
  megszűnt. Farmolás ellen: ha egy pár 24 órán vagy 7 napon belül legalább 10-szer játszott, és valamelyikük legalább
  80%-ot nyert, a párbaj nem ér pontot; 2026-12-24 óta akkor sem, ha a pontot érő párbajaikból nyert valamelyikük legalább
  85%-ot (24 óra alatt 20, 7 nap alatt 40 ilyen párbajtól). Az új játékos ~25 párbaj alatt a helyére kerül. A meglévő ELO-k és rangok nem
  változtak. Részletek, összevetés és szimuláció: [`1v1-pontozas.md`](1v1-pontozas.md). Az alábbi ELO 2-leírás a
  történethez marad (a K, a beszoktatás, a bizonyosság és a sorozatbónusz már nem él).
- **Győzelmi sorozat ELO nélkül (2026-12-08):** csak a pontot hozó győzelem viszi tovább, a számított vereség megszakítja.
  5, 10, 15 … győzelemnél a szerveren mindenki látja (hanggal), és kredit jár (összekötött fióknak, napi kerettel); hétfőn
  heti sorozat- és fejlövéskirály a Discordon és a weboldalon. Részletek: [`1v1-pontozas.md`](1v1-pontozas.md).
- **ELO 2 (2026-12-07):** a játékosok panaszai nyomán („vesztek 13-at, nyerek 3-at”, „pár mp AFK −60 ELO”, „a top 1 az
  aktivitáson múlik”, „egy most érkezett erős játékos 15 párbajjal −200-at vesz el, 65 győzelem visszahozni”) a tulajdonos
  döntései: nullázás nélkül, mostantól; a fejlövés +1-e a vesztestől jön; kis sorozatbónusz; új `loser_change` oszlop.
  - **Alap:** klasszikus ELO (K = 16 a beszoktatás után): egyenlő erőnél +8 / −8, 200 pont különbségnél 4, illetve 12; a
    győztes annyit kap, amennyit a vesztes veszít. Így a sok párbaj magában nem visz feljebb (a 2026-12-05 – 12-07 közötti
    Silver- és Gold Nova-szorzó a győzelemért többet adott, mint amennyit a vereségért levont, és ez a sokat játszókat
    emelte – a valódi adatokon a párbajszám és az ELO összefüggése 0,96 volt).
  - **Beszoktatás:** a szezon első 30 párbajában a K 40-ről egyenletesen 16-ra csökken (`kFactor`), így az új játékos
    hamar a tudása szerinti helyre kerül.
  - **Bizonyosság:** az ellenfél eredménye `(n + 1) / 30` súllyal számít, ahol `n` az ellenfél szezonbeli párbajainak
    száma (29-től teljesen; `certainty`). Ezért egy még beszoktatás alatt álló, erős új játékos elleni vereség keveset von
    le (a próbában: 15 vereség egy új játékos ellen −63, a régi szabállyal −236), és két új játékos párbaja is keveset
    számít (az új szezon első párbajai +1–2 pontot érnek, a pontok a következő 10–20 párbajban nyílnak szét).
  - **Fejlövés:** a győztes **+1**-et kap, és ezt a +1-et a vesztes veszíti el (a tulajdonos döntése, 2026-12-07; 2026-11-01
    és 12-07 között a győztes kapta a semmiből). A „csak fejlövés” körben nem jár.
  - **Győzelmi sorozat:** zsinórban a 3. győzelemtől +1, az 5.-től +2, a 7.-től +3 a győztesnek (a vesztestől nem von le
    többet), de csak annyi, amennyit az ellenfél erőssége indokol: `bónusz × min(1, 2 × (1 − várható eredmény))`, így egy
    sokkal gyengébb ellenfél legyőzése nem hoz teljes bónuszt (a szimulációban a sima bónusz a top játékost 534-ről 708-ra
    emelte, így csak 599-re). A sorozat a naplóból számol: a szezonban az utolsó számított vereség óta (`winStreak`).
  - **AFK:** ha a vesztes az előző párbajában sem mozdult (legalább 1 mp-ig), és ebben is legalább 1 mp-e áll, a plugin jelzi (`type: idle`,
    `DuelWatch.cs`, `IdleRules`), és a párbaj nem számít (sem pont, sem győzelem vagy vereség; a naplóban `rated = 0`).
    Így a gép elől felállt játékos a szünetig (30 mp tétlenség) legfeljebb egy párbajt veszít, nem tízet. Ha mégis
    megmozdul, a jelzés visszavonódik.
- **Átállás (2026-12-01):** az 1. szezon éjfélkor 1000 ELO-val indult; a bot a 0-s kezdésre egyszer átállít mindenkit
  (0 ELO, 0–0; előtte adatbázis-mentés, `ensureZeroBase`, jelző: `app_state` `arena_zero_base:<szerver>`). A lezárt
  Tesztszezon eredménye marad.
- **Minden párbaj számít** (a tulajdonos döntése, 2026-11-08: „Ne írja ezt ki, minden párbaj számítson!”): nincs napi
  párkorlát. Korábban ugyanaz a két játékos 24 órán belül legfeljebb 10 párbajért kapott pontot, a többi után a játékban
  „Ez a párbaj … ellen nem számított az ELO-ba” sor jött. Visszakapcsolható: `ARENA_ELO_PAIR_DAILY_LIMIT=10` a bot
  `.env`-jében (a korlát fölötti párbaj is bekerül a naplóba és a győzelmek közé, csak pont és fejlövés-bónusz nem jár
  érte). Korlát nélkül egy barát második fiókjával is lehet pontot gyűjteni: ha ilyet látsz, ezzel kapcsold vissza.
- A toplistára az kerül, akinek legalább **1** párbaja van (`ARENA_TOPLIST_MIN_DUELS`; a nyitáskor, 2026-12-05 a 10-ről 1-re
  csökkent, a tulajdonos kérésére: nincs minimum).
- Ugyanaz a naplósor kétszer nem számít (ha a játékszerver újraküldené).

### Szezonok

- **A tulajdonos döntése (2026-11-13):** a nyilvános nyitáskor új szezon indul, a tesztidőszak eredményei archiválva
  maradnak. Az **1. szezon 2026. december 1-jén 0:00-kor** (magyar idő) indul; előtte a futó szezon neve „Tesztszezon”.
  Beállítás: `ARENA_SEASON` (1) és `ARENA_SEASON_START` (`2026-12-01T00:00:00+01:00`; `off` = nincs váltás).
- **A váltás** (`src/services/arenaRatings.js`, `ensureSeason`): a bot percenként, és minden párbaj rögzítése előtt
  megnézi, eljött-e a kezdés. Ha igen, egyszer:
  1. adatbázis-mentés (`data/backups/database`, az ok: „1v1 szezonváltás: Tesztszezon → 1. szezon”);
  2. egy tranzakcióban a mostani állás a lezárt szezon végeredménye lesz (`arena_season_results`: ELO, legjobb ELO,
     győzelem, vereség, helyezés – ahogy a toplistán volt, a toplistához kellő párbajszám alattiak helyezés nélkül), és bekerül a két
     szezon az `arena_seasons` táblába;
  3. mindenki 0 ELO-ról (Silver I), 0–0-ról indul. A nevek, a Steam-összekötések és a párbajnapló megmaradnak.
  A szezon sora jelzi, hogy a váltás megtörtént: újraindítás után sem fut le még egyszer.
- **Ahol látszik:**
  - a toplista (a weboldal 1v1 és toplista oldala) a futó szezoné, a fejlécében a neve
    („ELO-toplista · 1. szezon”);
  - a profil ELO-görbéje és legutóbbi párbajai a szezon kezdetétől számítanak;
  - a weboldal játékosprofilja „Korábbi szezonok” alatt mutatja a lezárt szezont („Tesztszezon:
    1182 ELO · 1. hely (34 játékosból)”). Aki a lezárt szezon toplistáján szerepelt, annak a weboldali profilja a
    váltás után is megmarad (helyezés nélkül, amíg az új szezonban nincs meg a toplistához kellő párbajszáma).
- **Következő szezon:** `ARENA_SEASON=2` és az új `ARENA_SEASON_START` a bot `.env`-jében; az 1. szezon akkor zárul le
  ugyanígy.

### Bekapcsolás

1. **Titkos kulcs:** találj ki egy legalább 24 karakteres, véletlen kulcsot (csak betű, szám, `-` és `_`; pl. egy
   jelszókezelő „jelszó generálása” funkciójával). Ez titok: ne írd a chatbe, a Discordra és a GitHubra.
2. **A bot `.env`-jébe** (Cybrancee panel → a bot szervere → Files → `.env`, mert titkot az „Env config” munkafolyamat nem
   írhat): `ARENA_LOG_TOKEN=<a kulcs>`. Az `ARENA_SERVER_ADDRESS` is legyen kitöltve (2. rész): a bot csak erről a
   címről fogad naplót. Sikeres indulásról a konzolba nem kerül sor, csak hibáról
   (pl. ha a port nem nyitható meg).
3. **A játékszerver `game/csgo/cfg/server.cfg` fájljába:**

   ```
   log on
   logaddress_delall_http
   logaddress_add_http "http://<a bot IP-je>:<a bot portja>/cs2-log/<a kulcs>"
   ```

   A bot IP-je és portja a bot panelján, a szerver neve alatt látszik (pl. `1.2.3.4:5015`).
4. Az első párbaj után a bot konzoljában: `1v1 napló-fogadó: megérkeztek az első naplósorok a játékszervertől (…)`.
   Ha helyette `… ismeretlen IP-ről (x.x.x.x) jött napló, elutasítva` áll, a játékszerver más IP-ről küld, mint a játék
   címe: ezt az IP-t add meg az `ARENA_LOG_ALLOWED_IPS` beállításban.

### Biztonság

- A bot csak `POST /cs2-log/<kulcs>` kérést fogad, rossz címre vagy kulcsra egyszerű 404-et ad, és legfeljebb 512 KB-ot
  olvas be kérésenként.
- Csak a játékszerver IP-jéről fogad. A kapcsolat titkosítatlan (a CS2 így küldi), de a kulcs önmagában nem elég: más
  gépről hamis párbajt küldeni nem lehet.
- Amíg nincs `ARENA_LOG_TOKEN`, a bot nem nyit portot.

### Adatok

- `arena_players`: Steam-azonosító, utolsó játékbeli név, ELO, legjobb ELO, győzelem, vereség, első és utolsó párbaj ideje.
- `arena_duels`: minden párbaj (győztes, vesztes, a pontjaik előtte, a pontváltozás, számított-e, fegyver, fejlövés, idő).
  A `rated` mező: `0` = nem számított (párkorlát vagy AFK), `1` = számított, `2` = számított, és fejlövés-bónusz is járt
  (a győztes `+1`; ezeknél az `elo_change` a vesztes vesztesége); `3` és `4` ugyanez a rangszorzóval (2026-12-05 – 12-07;
  az `elo_change` az alap); `5` és `6` az ELO 2 (2026-12-07 óta; a `6` fejlövés-bónusszal): az `elo_change` a győztes
  teljes nyereménye, a `loser_change` a vesztes valódi vesztesége (a régi soroknál üres).
- Mindkettő bekerül a napi adatbázis-mentésbe.
- **A párbajnaplóból a bot naponta törli a 90 napnál régebbi sorokat** (a tulajdonos döntése, 2026. október;
  `ARENA_DUEL_RETENTION_DAYS`, `0` = nincs törlés, legalább 2 nap). Az első takarítás 10 perccel az indulás után fut, és
  ha volt mit törölni, egy sor jelzi a konzolban. A pontok, a győzelmek és a vereségek az `arena_players` táblában
  vannak, ezért a törlés nem változtat rajtuk. A naplót a játékosprofil ELO-görbéje, mérlegei és párbajnaplója használja
  (a weboldalon annyi látszik, amennyi itt megvan), és a pontozás szabályai, amelyek a pár korábbi párbajait nézik.

### Egy játékos adatainak törlése (2026. december)

A tulajdonos kérése (2026-12-16): „teljesen törölnéd az összes hozzám kapcsolódó szerveradatot: az ELO-pontjaimat,
rangomat, statisztikáimat, játékidőmet, előzményeimet, valamint minden tulajdonosi, adminisztrátori és egyéb
jogosultságomat … amikor legközelebb felcsatlakozom a szerverre, a rendszer teljesen új játékosként kezeljen … más
játékosok adatait természetesen ne érintse.” A döntései: csak a játékszerver adatai (a Discord-oldali kredit, szint,
tárgyak maradnak); a közös párbajok névtelenítve maradnak; a Steam-összekötés is törlődik.

- **A bot** (`src/services/arenaPlayerErasure.js`, a kérések az `ERASURE_REQUESTS` listában; induláskor, kérésenként
  egyszer, jelző: `app_state` `arena_player_erasure:<kérés>`, a SteamID nincs benne): egy tranzakcióban törlődik az
  ELO-sor (`arena_players`: ELO, rang, győzelmek, vereségek, rejtett tudásérték), a szezoneredmények
  (`arena_season_results`), a játékidő (`arena_playtime`) és a Steam-összekötés (`user_steam_links`, az igazolással és a
  megosztással együtt; a Discord-szerver tulajdonosa ezen át kapja a játékban a tulajdonosi rangot). A párbajnaplóban
  (`arena_duels`) a SteamID helyére `0` kerül (`src/services/arenaAnonymous.js`): a sor a másik játékos előzményében névtelen
  ellenfélként marad, az ő ELO-ja és győzelem/vereség-száma nem változik; a névtelen „játékos” egyik listán sincs (heti
  és aktív lista, heti királyok, hányan játszottak, játékidő-becslés). Ha a játékos a múlt hét királya volt, a heti
  eredményből a sora kikerül. Utána teljes profilszinkron (a weboldalról a profil és a rangkártya is törlődik).
- **A weboldal** (`POST /api/arena/erase`, a bot szinkronkulcsával): a skinválasztás, a skinválasztó belépései, a
  profil és a rangkártya, a rangkártya-kérések, a Steam-párosítás munkamenetei. Ha a weboldal nem érhető el, a bot
  10 percenként újrapróbálja (és a következő induláskor is).
- **A játékszerver**: a tulajdonosi root-jog a `game-server/configs/admins.json`-ból kikerült; a CS2HUN plugin a
  saját fájljaiból (`!guns`-beállítás, skin-szinkron) és a játékszerver adatbázisából (WeaponPaints, SimpleAdmin és a többi
  plugin táblái) törli a játékost (`game-server/plugin/CS2HUN/PlayerErasure.cs`). A `console` „Adattörlés (a mai
  napló)” része táblánként mutatja, mi törlődött. 2026-12-16 (`2026-12-16-1`): az admins.json 1 bejegyzése, 16 oszlop
  átnézve, 59 sor törölve (WeaponPaints: 42 fegyverskin, 2 kesztyű, 2 kés, 2 zene, 2 kitűző, 1 ügynök; K4-Arenas: 1;
  SimpleAdmin: 5 IP-sor, 2 kapott figyelmeztetés), 4 sor névtelenítve (az általa kiadott figyelmeztetések, másoknál).
- A játékosjelentések (`arenaReports.js`, 2026-12-23): a róla szóló ügyek a kártyájukkal együtt törlődnek, a saját
  jelentéseiből a neve, a SteamID-je és a leírása kikerül.
- A régi adatbázis-mentésekhez (`data/backups`) és a naplókhoz egyik sem nyúl; a Discordon már kiküldött üzenetek
  (párbajfolyam, heti királyok) is maradnak.
- Utána a játékos új játékosként kezd: az első párbajától új ELO-sor, előzmények nélkül; egy újraindulás ezt már nem
  törli. Ha újra összeköti a Steam-fiókját (/párosítás), a Discord-rangja szerinti jog (a tulajdonosé is) visszajön.
- Próba: `node scripts/arena-test/erasure.js` (bot), `node scripts/website-test/arena-site.mjs` (weboldal).
- **Átkötés egy másik profilra** (`src/services/arenaRelink.js`, 2026-12-25): ha egy tag a Discordjával egy másik Steam-fiókja
  profilját látja, és a tulajdonos kéri, kérésenként egyszer a másik profil kerül a neve alá. Statisztika nem változik, nem
  igazolt összekötés lesz belőle. Alapesetben a tag maga váltson: `/párosítás` → „Másik fiók összekötése”.
  Próba: `node scripts/arena-test/relink.js`.

### Nyilvános nyitás és decemberi verseny (2026. december)

A tulajdonos kérése (2026-12-05): a szerver nyilvános nyitása egy versennyel együtt. Aki **2026. december 26. 23:59-kor**
(magyar idő) az ELO-toplista első három helyén áll, nyer: 🥇 ★ Paracord Knife | Marble Fade, 🥈 ★ Specialist Gloves |
Marble Fade, 🥉 M4A4 | Temukau. Minimum párbajszám nincs: egy párbaj után mindenki a toplistán van.

- **`/admin arena elo-nullazas`** (főadmin): mindenki 0 ELO, 0 legjobb ELO, 0–0, Silver I, **archív nélkül**
  (`ArenaRatings.resetAllRatings`). Előbb megmutatja, hány játékost érint, és egy piros gombbal kell megerősíteni (5 percig
  él, csak a kiadója nyomhatja meg). Előtte adatbázis-mentés készül. A nevek, a Steam-összekötések, a lezárt szezonok
  és a párbajnapló megmaradnak, de a profil ELO-görbéje és „legutóbbi párbajai” a nullázástól számítanak (az ideje az
  `app_state` `arena_manual_reset:<szerver>` kulcsában, induláskor visszatöltődik). A játékszerver a következő
  frissítéskor (30 mp) már 0-t mutat.
- **`/admin arena jatekos-nullazas <játékos> [figyelmeztetes] [indok]`** (admin; 2026-12-21, csalás miatt): egy
  játékos nullázása (`ArenaRatings.resetPlayer`). A játékos a listából választható (keres a játékbeli és a Discord-névre és
  a SteamID-re), vagy a pontos neve is beírható. Megerősítés után, előtte adatbázis-mentéssel: 0 ELO, 0 legjobb ELO, 0–0,
  Silver I, a rejtett tudásértéke is újraindul (különben a felzárkózás visszahúzná), és a futó szezonban vívott pontot
  érő párbajai „nem számított”-ra állnak, így a weboldal heti toplistájáról, a profil ELO-görbéjéből és a szezon
  győzelmei közül is eltűnik. Az ellenfelek ELO-ja nem változik, a párbajnapló sorai megmaradnak. Ha összekötötte a
  Discord-fiókját, a bot privátban figyelmezteti (indok, és hogy ha folytatja, kitiltjuk); ha nem, vagy zárva vannak a
  privát üzenetei, a kártya kiírja, hogy nem ment el. Napló: `arena jatekos-nullazas` a #log-ban.
- **`/admin arena gyanus-parok [játékos]`** (admin; 2026-12-24): ELO-farmolásra utaló jelek a futó szezon párbajaiból
  (`src/services/arenaFarmSignals.js`). Csak olvas: nem büntet, semmit nem módosít, és a weboldalon nem látszik. A legalább
  40 közös párbajt játszó párokat nézi; 🔴 erős jel, ami véletlenül alig fordul elő, 🟡 kísérő jel, ami önmagában ártatlan is
  lehet (kevés játékosnál a párosítás is ugyanazokat hozza össze). **Jelzés, nem bizonyíték**: a pár mellett a párbajaik linkje
  is ott van a weboldalra, döntés előtt azt kell megnézni. Játékossal megadva az ő összes ellenfele látszik, jel nélkül is.
- **Egyszeri ELO-levonás a farmolásgyanús pároknál** (`src/services/arenaFarmCorrection.js`; a tulajdonos döntése, 2026-12-24):
  a szigorított farmolás elleni szabály visszajátszása azoknak a pároknak a korábbi párbajain, amelyeknél más az eredmény,
  amikor nem jár pont. Ami ma már nem érne pontot, annak a nyereségét az esélyesebb fél elveszti (az ott elvesztett pontjait
  visszakapja); a látható ELO és a rejtett tudásérték ugyanannyival csökken. Az ellenfelek ELO-ja, a párbajnapló, a
  győzelmek, a vereségek és a legjobb ELO nem változik. A bot induláskor futtatja, egyszer: csak elkészült adatbázis-mentés
  után, egy tranzakcióban, és legfeljebb a jóváhagyott 4 játékosnál (ha többet érintene, nem csinál semmit). A korábbi
  értékek az `app_state` `arena_farm_correction_20261224:<szerver>` sorában maradnak, ebből vonható vissza. A részletek a
  #log-ban, a konzolon név nélkül.
- **`/admin arena verseny-felhivas [csatorna] [ping]`** (admin): a bejelentés (`src/services/arenaLaunchAnnouncement.js`,
  a banner `src/assets/event/arena-verseny-banner.png`). Csatorna nélkül csak te látod; csatornával oda megy ki; az
  `@everyone` csak a `ping` bepipálásával (csatorna nélkül a ping hibát ad). Ha a toplistán még van valaki, az előnézet
  figyelmeztet, hogy előbb nullázz (a felhívás „mindenki 0 ELO-ról indul”-t ír).
- A banner újrarajzolása: `node scripts/render-arena-banner.js` (a skinképek: `src/assets/event/arena-verseny/`).
- A #1v1-szerver kártya tetején a verseny végéig ugyanez a PNG látszik csatolmányként (a weboldalról behúzott JPG a
  tulajdonos szerint rosszabb minőségű volt). A fájlnévben a kép ujjlenyomata van: szerkesztéskor a feltöltött kép megmarad,
  új banner telepítésekor magától cserélődik; december 26. 23:59 után a kép lekerül a kártyáról.

- **A nyertesek kihirdetése** (`src/services/arenaContestResult.js`, a kép: `arenaContestResultCard.js`; a tulajdonos kérése,
  2026-12-27): a bot indulásakor egyszer kimegy az állapotkártya csatornájába (#1v1-aréna): dobogós kép, a három nyertes az
  ELO-jával és a nyereményével. Aki összekötötte a Steam-fiókját, említést kap; @everyone nincs. A végeredmény a december
  26. 23:59-es állás, a profilokat a weboldali címük jelöli (név és SteamID nincs a kódban). Hogy kiment, az `app_state`
  `arena_contest_result_202612:<szerver>` sora őrzi. Próba: `node scripts/arena-test/contest-result.js`.

Ajánlott sorrend: próba a config szobába ping nélkül → `elo-nullazas` → kiküldés a bejelentések csatornába pinggel.

### Az ELO-magyarázat a Discordon (2026. december)

A tulajdonos kérése (2026-12-16): „Tedd ki a Discordra is az ELO-magyarázatot”, majd: „legyen rövidebb, és ez után jöjjön
csak a CS2 HUN 1V1 ARÉNA rész”. A [cs2hun.hu/1v1-elo](https://cs2hun.hu/1v1-elo) oldal rövid változata egy Components
V2-es kártyán (`src/services/arenaEloGuide.js`, kb. 1300 karakter): fejléckép, *Miért annyi a pont?*, *Mennyit ér egy
párbaj* (négysoros táblázat), *Bónusz*, *Jó tudni* (rejtett tudás, felzárkózás, új ellenfél, 85% fölött, mi nem számít,
rangvédelem), alul a **Részletesen** gomb (az oldal; a Toplista gomb 2026-12-16 óta nincs rajta, a tulajdonos: „elég csak
a Részletesen rész”).

- **A számok nem kézzel írottak:** a táblázat az `arenaSkill.duelPoints` valódi kimenete (két beállt játékos a saját
  szintjén, bónusz nélkül), a bónuszok és a határok az `arenaSkill` és az `arenaTiers` állandóiból jönnek. Ha a pontozás
  változik, a kártya is. Az `elo.js` próba azt is nézi, hogy a weboldal táblázata egyezik-e a valódi pontozással.
- **Magától, egyszer:** a bot indulásakor kikerül az állapotkártya csatornájába (`ARENA_STATUS_CHANNEL_ID`, a
  #1v1-szerver). Másik csatorna: `ARENA_ELO_GUIDE_CHANNEL_ID`, `off`: nincs kiküldés. Az üzenet azonosítója az `app_state`
  `arena_elo_guide:<szerver>` kulcsában van. Ha a kártya tartalma, a képe vagy az elrendezése (`GUIDE_LAYOUT`) később
  változik, a bot **nem szerkeszti** (a tulajdonos, 2026-12-16: „nem szeretném hogy azt írja hogy módosítva”), hanem új
  üzenetként küldi ki, és a régit törli. Csatornaváltáskor is a régit törli.
- **Sorrend:** az állapotkártya („CS2 HUN 1V1 ARÉNA”) mindig a magyarázat **alatt** van. Ha a magyarázat újabb üzenet
  (alatta van), a kártya a következő frissítéskor egyszer újra kimegy (a régi törlődik; `ArenaServerService.guideBelow`,
  a konzolban: `az állapotkártya újra kiküldve az ELO-magyarázat alá`). A magyarázat kiküldése vagy újraküldése után a
  bot azonnal frissíti a kártyát. Az állapotkártyán a „(módosítva)” jelzés nem kerülhető el: percenként frissül.
- **Ha valaki törli**, a bot nem teszi ki újra (a jelző megmarad). Újra kitenni a parancssal lehet.
- Az állapotkártya „ottfelejtett kártya” takarítása nem törli: az csak a `## <kártyacím>` kezdetű bot-üzeneteket nézi, ez
  pedig `## Miért annyi a pont?`-tal kezdődik.
- **Kézzel: `/admin aréna elo-magyarázat [csatorna] [ping]`** (admin): csatorna nélkül csak te látod (előnézet),
  csatornával oda megy ki, `@everyone` csak a `ping` bepipálásával (csatorna nélkül a ping hibát ad). A **#1v1-szerver**
  csatornába küldött példány lesz a magától frissülő (a korábbi lekerül, a „törölve” jelző megszűnik), és a kártya
  rögtön alá kerül. Máshová küldött példányt a bot **nem** frissít.
- A fejléckép az oldal megosztási képének (`website/public/img/og-elo-10.jpg`) 3D-s logós változata: `src/assets/arena/elo-guide-banner.jpg`
  (a rajzolás: `node website/scripts/render-og.mjs elo-kartya`). A csatolmány nevében a kép ujjlenyomata van, így a kint lévő kártya a következő induláskor magától cserél.

**A nyitási nullázás megtörtént magától** (a tulajdonos kérése, 2026-12-05: „mindenkinek nullázd az ELO-ját a toplistában
mindenhol”), a tesztidőszak törlése pedig 2026-12-10-én. Az ezeket végző, minden induláskor lefutó egyszeri kód
2026-12-22-én kikerült: ha a „már lefutott” jelzője egyszer elveszne, újra nullázott volna mindenkit. Az `/admin aréna
elo-nullázás` ezután is használható, és mindenhol azonnal frissít (`src/services/arenaRefresh.js`).

## 4. Kihívás (`/kihívás`)

Két tag egy párbaj-sorozatot játszik egymás ellen a szerveren, kreditre (a tulajdonos kérése, 2026-11-18).

- **Indítás a Discordon:** `/kihívás ellenfél:@valaki kredit:500 győzelem:2`. Mindkettőjüknek össze kell kötnie a
  Steam-fiókját a `/párosítás` paranccsal (a szerver ebből tudja, ki kicsoda). A kihívó tétje rögtön levonódik; az ellenfél
  5 percig fogadhatja el (az ő tétje is levonódik) vagy utasíthatja el; a kihívó visszavonhatja.
- **Gyülekező:** elfogadás után 15 percük van feljönni a szerverre. Amint mindketten játszanak (csapatban, nem nézők),
  a plugin a következő szabad arénában egymás ellen párosítja őket; aki a párjára vár, közben nem kap más ellenfelet.
  A gyülekezés alatt bármelyikük lemondhatja (mindkét tét visszajár); kivéve azt, aki még nem jött fel, ha az ellenfele
  már fent volt (a tulajdonos döntése, 2026-11-18): így a lemondással nem úszható meg a „nem jött el” vereség.
- **Sorozat:** a két fél közötti minden párbaj számít (a feladás is): aki előbb éri el a győzelmek számát (1, 2 vagy 3),
  viszi a kasszát (2 × tét). A Discordos kártya élőben mutatja az állást, a végén a csatornában eredményhirdetés.
- **Lezárás, ha nem fejeződik be:**
  - 15 perc gyülekezés után nem indult el: ha csak az egyikük jött fel a szerverre (a másik egyszer sem), a megjelent
    nyer és viszi a kasszát (a tulajdonos döntése, 2026-11-18); ha mindketten fent voltak, vagy egyikük sem, mindkét tét
    visszajár. Ha a figyelésben vakfolt volt (a plugin 2 percnél tovább nem kérdezett, vagy a bot újraindult), nem tudni
    biztosan, ki volt fent, ezért ilyenkor is visszajár;
  - a sorozat közben valaki 3 percnél tovább nincs a szerveren (vagy néző/AFK): az ellenfele nyer;
  - ha egyikük sincs fent: visszajár;
  - ha a szerver 5 percig nem jelentkezik: visszajár;
  - 45 perc után: visszajár.
- **Pénz:** a letétet a bot az adatbázisban is tartja (`app_state`, `arena:challenges`), így egy újraindulás (telepítés)
  után a sorozat folytatódik; minden lezárás egyszer fut, a kifizetés hibánál újrapróbál.
- **A szerver oldala:** a CS2HUN plugin `ChallengeSyncSeconds` (alapból 3) másodpercenként lekéri a futó kihívásokat
  (`GET /cs2-api/<kulcs>/challenges?online=<SteamID,...>`, ugyanaz a kulcs és IP-szűrés, mint a többi végpontnál), és
  közben megmondja, kik játszanak. A válaszban nincs Discord-azonosító. Kihívás csak akkor indítható, ha a plugin az
  elmúlt 2 percben jelentkezett. Ugyanebből a jelzésből számolja a bot 2026-12-07 óta a weboldal játékidejét és a „Most az
  arénákban” listát (`src/services/arenaPresence.js`, `arena_playtime` tábla; lásd `website/README.md`, *Az 1v1 oldal*).
- **Fájlok:** `src/commands/kihivas.js`, `src/services/arenaChallenges.js`, `src/services/challengeCard.js`,
  `game-server/plugin/CS2HUN/Arena/ChallengeSync.cs`, `Arena/Matchmaker.cs` (a kihívó párok előre).
- **Próbák:** `node scripts/economy-test/challenge.js`, `node scripts/arena-test/elo.js` (a végpont),
  `dotnet run --project scripts/arena-core-test` (a párosító).

### Fájlok

- `src/services/arenaLog.js` – a naplósorok értelmezése és a párbajok kiszűrése.
- `src/services/arenaRatings.js` – ELO, párlimit, toplista, profil.
- `src/services/arenaLogReceiver.js` – a napló fogadása a bot portján.
- Próba: `node scripts/arena-test/elo.js` (kamu naplósorok, valódi HTTP-kérések a gépen, toplista, profil, weboldal-adat).

## 5. Játékosjelentés (`/report`)

Csaló vagy szabályszegő jelentése a játékból a 🗒️┃ticket csatornába: [jatekosjelentes.md](jatekosjelentes.md).

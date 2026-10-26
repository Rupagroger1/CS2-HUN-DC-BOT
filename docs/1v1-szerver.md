# Közösségi 1v1 szerver (aréna)

A közösség saját CS2 1v1 szervere: egyszerre sok kis aréna, mindegyikben két játékos párbajozik. Aki nyer, egy arénával
feljebb lép, aki veszít, lejjebb. Ez a leírás két részből áll:

1. **A játékszerver** (ezt kell bérelni és beállítani): mi kell hozzá, és milyen sorrendben.
2. **A bot és a weboldal** (ez már kész): állapotkártya, `/1v1` parancs, `cs2hun.hu/1v1`, és hogyan kötöd össze őket a szerverrel.

A 3. rész az ELO-toplista terve: ez még nincs kész, a megvalósítása előtt döntés kell róla.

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

**Fontos az ELO miatt (3. rész):** ha később ELO-toplista lesz, a 2v2/3v3 köröket a plugin beállításaiban kapcsold ki, mert
ott egy ölésből nem derül ki, ki kit győzött le egy az egy ellen.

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
sv_hibernate_when_empty 1
```

A bothoz **nem kell** RCON-jelszó és plugin sem: a bot ugyanazt a nyilvános lekérdezést használja, amit a Steam
szerverböngészője (A2S). Csak az kell, hogy a szerver UDP-portja (alapból 27015) kívülről elérhető legyen.

---

## 2. A bot és a weboldal

### Mit tud már

| Rész | Mit csinál |
| --- | --- |
| Állapotkártya | Egy csatornában egyetlen, magától frissülő kártya: online/offline, pálya, létszám (botok nélkül), a fent lévő játékosok pontszám szerint (legfeljebb 15), a konzolba írható `connect` parancs, és két gomb (Csatlakozás, Részletek). A linket vagy Discord-meghívót tartalmazó játékosnév helyett „Játékos (link a névben)” látszik, hogy a névvel ne lehessen reklámozni. Percenként kérdezi le a szervert, de csak akkor szerkeszti a kártyát, ha valami változott (és legalább 10 percenként, hogy a „frissítve” sor ne legyen régi). |
| `/1v1` | Ugyanez a kártya privátban, frissen lekérdezve (15 mp-en belül nem kérdez újra). Amíg nincs szerver, azt írja, hogy hamarosan indul. A többi parancshoz hasonlóan a `#bot-parancsok` szobában működik. |
| `cs2hun.hu/1v1` | Élő állapot (a bot 5 percenként küldi a weboldalnak), csatlakozás gomb (`steam://connect/…`), a konzolparancs másolása, a működés, a csatlakozás lépései és a szabályok. Játékosnevek a weboldalon nincsenek, csak a Discordon. |
| Csatlakozás gomb | A Discord link gombja `steam://` címet nem fogad el, ezért a gomb a `cs2hun.hu/1v1#csatlakozas` címre visz, ahonnan az oldal magától megnyitja a Steamet (ha a szerver online). |

Offline-nak csak két egymás utáni sikertelen lekérdezés után számít a szerver (egy elveszett UDP-csomag még nem az). A
konzolba csak az állapotváltás kerül (egy sor: „nem válaszol”, illetve „újra elérhető”).

### Bekapcsolás (amikor a szerver fut)

A `.env` két beállítása kell (GitHub → Actions → **Env config (Cybrancee)** → `set`, majd újraindítás; lásd
[deploy-cybrancee.md](deploy-cybrancee.md)):

| Beállítás | Példa | Mit állít |
| --- | --- | --- |
| `ARENA_SERVER_ADDRESS` | `185.10.20.30:27015` | A játékszerver címe (IP vagy domain, kettősponttal a port). Ez nem titok: a játékosok is ezt írják be. |
| `ARENA_STATUS_CHANNEL_ID` | `1234567890123456789` | Ebbe a csatornába kerül az állapotkártya. Érdemes egy külön, csak olvasható csatorna (pl. `#1v1-szerver`), ahol a botnak van üzenetküldési joga. |

Opcionális: `ARENA_POLL_INTERVAL_MS` (alap 60 000 = 1 perc, legalább 20 000), `ARENA_SERVER_TITLE` (a kártya címe),
`ARENA_PAGE_URL` és `ARENA_CONNECT_URL` (a két gomb címe). Indulás után a konzolban egy sor jelzi:
`1v1 szerver: figyelés bekapcsolva (…)`. A kártya kb. 15 másodperccel az indulás után kerül ki.

### Próba

`node scripts/arena-test/arena.js` – egy kamu CS2 szervert indít a gépen (UDP), és végigpróbálja a lekérdezést (challenge,
több csomagos válasz, időtúllépés, szemét válasz), a kártyát (kikerül, csak változáskor szerkeszt, offline és vissza, törölt
kártya helyett új, Discord-hiba), az `/1v1` parancsot és a weboldalnak küldött adatot. A GitHub minden PR-nál lefuttatja.

### Fájlok

- `src/services/a2sQuery.js` – a szerver lekérdezése (A2S_INFO, A2S_PLAYER), külső csomag nélkül.
- `src/services/arenaServer.js` – figyelés, állapotkártya, a weboldalnak küldött adat.
- `src/commands/1v1.js` – az `/1v1` parancs.
- `website/public/1v1.html`, `arena.css`, `arena.js` – a weboldal oldala.

---

## 3. ELO-toplista (terv, döntésre vár)

Cél: minden játékosnak legyen ELO-pontja, és legyen toplista a Discordon (`/1v1` alatt) és a weboldalon. Akik a `/stat`
paranccsal összekötötték a Steam-fiókjukat, a Discord-nevükkel szerepeljenek.

Ehhez a botnak meg kell tudnia, **ki kit győzött le**. A nyilvános lekérdezés (A2S) ezt nem mondja meg, ezért a
játékszervernek el kell küldenie az eredményeket. Erre a CS2 beépített naplóküldését használnánk (`logaddress_add_http`):
a szerver minden ölést egy sorban naplóz (`"Név<…><[U:1:…]><CT>" … killed "Név2<…><[U:1:…]><TERRORIST>" …`). Egy aréna-körben
az ölés eldönti a párbajt, így minden két ember közti ölés egy megnyert párbaj, amiből a bot számolja az ELO-t
(botok, öngyilkosság, csapattárs megölése és a bemelegítés nem számít). Előnye: nem függ a plugintól, és a pluginváltás sem
viszi el az eredményeket.

Döntések, amelyekhez a tulajdonos jóváhagyása kell:

1. **Hová küldje a játékszerver a naplót?**
   - *közvetlenül a botnak*: a bot Cybrancee-szerverén kell hozzá egy nyitott port (a panel Network fülén látszik, van-e).
     Gyors, és nem fogyaszt a weboldal keretéből. Ez a Cybrancee-beállítást érinti.
   - *a weboldalon keresztül* (`cs2hun.hu/api/…`): a Cybrancee-hez nem kell nyúlni, de minden naplóküldés a weboldal napi
     ingyenes függvénykeretéből (100 000) fogy. Hogy ez mennyi, csak a futó szerveren mérhető.
2. **Új adatbázistáblák** a botnál: a játékosok ELO-ja (Steam-azonosító, név, ELO, győzelem, vereség, utolsó játék) és a
   párbajok naplója (ki, kit, mikor, mennyi ELO-t).
3. **Visszaélések elleni védelem**: ugyanaz a pár naponta csak korlátozott számú párbajért kapjon pontot (ne lehessen egy
   barát második fiókjával pontot gyűjteni), és a toplistán csak legalább 10 párbaj után szerepeljen valaki.

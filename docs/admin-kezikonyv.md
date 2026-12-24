# CS2 HUN – admin-kézikönyv (1v1 aréna szerver)

Ez a leírás a CS2 HUN 1v1 aréna szerverének adminjainak szól: hogyan leszel admin, mit tehetsz a rangoddal, és hogyan
kezelj egy szabályszegőt vagy csalót. A szerveren a CS2-SimpleAdmin plugin fut (1.9.1), magyar szövegekkel és
`[CS2-HUN]` előtaggal. Játék közben a `!adminhelp` parancs egy rövid súgót ír ki.

## 1. Hogyan leszel admin?

Nem kell senkinek SteamID-t küldeni, és nem kell kézzel felvenni:

1. A Discordon admin rangod van (Próbaidős Admin, Admin vagy FőAdmin).
2. A Discordon a `/párosítás` paranccsal összekötötted a Steam-fiókodat (Steam-belépéssel, egyszer kell).
3. Legfeljebb 1 percen belül admin vagy a játékszerveren is. Belépéskor a chat kiírja a rangodat
   („Admin vagy: Admin · menü: !admin · súgó: !adminhelp”; a szerver újraindításáig egyszer).

Ha a Discordon leveszik a rangodat, a játékszerveren is 1 percen belül megszűnik.

Minden változás (ki kapott admint, milyen ranggal, melyik Steam-fiókkal; rangváltás; levétel) bekerül a Discord
admin-naplójába, azzal együtt, hogy az összekötés Steam-belépéssel igazolt-e. A `/párosítás` Steam-belépéssel köt össze,
így csak a saját fiókodat kötheted; a régi, a `/stat`-tal kézzel beírt összekötés önbevallás, ezt a tulajdonos a naplóban
ellenőrzi. Ha még ilyen van, erősítsd meg: `/párosítás` → Megerősítés Steammel.

A szerver beállításában (`configs/admins.json`) 2026-12-16 óta senki nem szerepel (a tulajdonos kérésére a bejegyzése
kikerült); a játékbeli jog csak a Discord-rangból és a Steam-összekötésből jön.

## 2. Rangok és jogok

| Rang | Mit tehet | Védettség |
| --- | --- | --- |
| Próbaidős Admin | admin menü, játékosok listája és adatai, figyelmeztetés, kirúgás, chat- és hangnémítás (legfeljebb 7 napra), láthatatlan megfigyelés, nézőbe tétel, büntetési előzmények, a nemrég kilépettek listája, üzenet az adminoknak | 10 |
| Admin | + kitiltás legfeljebb 7 napra (kilépett játékosé is), pályaváltás, kör újraindítása, szavazás, megölés | 20 |
| FőAdmin | + végleges kitiltás, 7 napnál hosszabb vagy végleges némítás, kitiltás feloldása, IP-kitiltás, átnevezés | 30 |
| Tulajdonos | minden: adminok kezelése, szerverparancsok (`!rcon`, `!cvar`) | 100 |

**Védettség:** kisebb védettségű admin nem léphet fel nagyobb védettségű ellen (nem rúghatja ki, nem némíthatja, nem
tilthatja ki). Egyforma rangúak egymás ellen igen – ezt ne használd ki.

## 3. Alapok

- **Parancs:** a chatbe `!` jellel (`!kick`), a konzolba `css_` előtaggal (`css_kick`). A `/` is működik a chatben, és
  akkor a parancs nem látszik a többieknek (`/kick …`).
- **Kit:** a név egy része elég (`!kick rupa`). Ha több játékos neve illik rá, a parancs nem fut le: ilyenkor a
  `!players` listából a játékos számával add meg (`!kick #12`). Csoportok: `@me` (te), `@t`, `@ct`, `@alive`, `@dead`,
  `@all` – a veszélyes, több játékost érintő büntetéseket (pl. `!ban @all`) a szerver letiltja.
- **Idő:** percben. 60 = 1 óra, 1440 = 1 nap, 10080 = 7 nap, 0 = végleges (csak FőAdmintól).
- **Ok:** mindig írj okot, idézőjelben, ha több szó: `!ban #12 1440 "wallhack – videó: #admin-bizonyítékok"`. A
  játékos látja, és a fellebbezésnél ez alapján döntünk.
- **Adminpanel:** az `I` billentyű (vagy `!menu`) → **Admin**, vagy rögtön az `!admin`. Kattintva elérsz mindent: a fent
  lévők és a nemrég kilépettek, egy játékos adatai és korábbi büntetései, figyelmeztetés, némítás, kirúgás, kitiltás és a
  feloldásuk, megölés, nézőbe rakás, pályaváltás. Az okot és az időt listából választod, és minden művelet előtt
  megerősítést kér. Csak az a gomb látszik, amihez a rangodnak joga van. Párbaj közben megnyitva a párbaj végén jelenik meg.
- **Napló:** amit az adminpanelen csinálsz, a Discord admin-naplójába kerül (ki, kivel, mit, miért, meddig).
- Ahol az új panel nem megy, az `!admin` a SimpleAdmin saját menüjét nyitja (közvetlenül: `!saadmin`).

## 4. Megfigyelés és információ (Próbaidős Admintól)

| Parancs | Mire jó |
| --- | --- |
| `!players` | a fent lévők listája a számukkal (`#12`), SteamID-vel |
| `!who <név>` | egy játékos adatai a konzolban: SteamID, büntetései, figyelmeztetései |
| `!history <név vagy SteamID64> [bans/gags/mutes/silences/warns]` | a korábbi büntetései (a konzolban) |
| `!warns <név>` | a figyelmeztetései |
| `!disconnected` | a nemrég kilépett 10 játékos – kilépés után is megbüntethetők |
| `!hide` | **láthatatlan megfigyelés:** nézőbe kerülsz, és a táblán sem látszol; újra beírva vége |
| `!team <név> spec` | a játékost nézőbe teszi (pl. AFK) |
| `!tp <név>` / `!bring <név>` | odamész hozzá / magadhoz hozod (csak indokolt esetben, párbaj közben ne) |
| `!penalties` | (bárki) a saját aktív büntetései – ezt mondd a játékosnak, ha kérdezi |

## 5. Büntetések

### Figyelmeztetés (Próbaidős Admintól)

- `!warn <név> <ok>` – figyelmeztetés; nyilvántartásba kerül (`!warns`).
- `!unwarn <név vagy SteamID64>` – a legutóbbi figyelmeztetés visszavonása.

### Chat és hang (Próbaidős Admintól, legfeljebb 7 nap; hosszabb és végleges FőAdmintól)

| Parancs | Mit tilt | Feloldás |
| --- | --- | --- |
| `!gag <név> <perc> <ok>` | írást a chatbe | `!ungag <név>` |
| `!mute <név> <perc> <ok>` | beszédet (mikrofon) | `!unmute <név>` |
| `!silence <név> <perc> <ok>` | mindkettőt | `!unsilence <név>` |

A kilépett játékost a SteamID64-ével lehet: `!addgag`, `!addmute`, `!addsilence <SteamID64> <perc> <ok>`.

### Kirúgás és kitiltás

| Parancs | Rang | Mit tesz |
| --- | --- | --- |
| `!kick <név> <ok>` | Próbaidős Admintól | kirúgja; azonnal visszajöhet |
| `!ban <név> <perc> <ok>` | Admintól (legfeljebb 10080 perc = 7 nap), FőAdmintól végleges is (0) | kitiltja |
| `!addban <SteamID64> <perc> <ok>` | Admintól | kitiltja a már kilépett játékost (`!disconnected`-ből) |
| `!banip <IP> <perc> <ok>` | FőAdmintól | IP-cím kitiltása (csak visszatérő tiltottnál, több fiókkal) |
| `!unban <SteamID64 vagy IP> <ok>` | FőAdmintól | kitiltás feloldása (pl. sikeres fellebbezés után) |

Ha ok nélkül vagy idő nélkül írod a `!ban`-t, a szerver menüt nyit az időtartamhoz és az okhoz. Kattintva egyszerűbb: adminpanel → a játékos → Kitiltás.

## 6. Üzenetek

| Parancs | Ki látja |
| --- | --- |
| `!asay <üzenet>` | csak az adminok (adminok közti egyeztetés) |
| `!say <üzenet>` | mindenki, adminüzenetként a chatben |
| `!psay <név> <üzenet>` | csak az adott játékos |
| `!csay <üzenet>` / `!hsay <üzenet>` | mindenki, a képernyő közepén / felül |

Gyorsabban, a chatben:
- **csapatchatben** (`U` billentyű) `@`-cal kezdett üzenet (`@figyeljétek a kék sapkást`) csak az adminoknak megy;
- **általános chatben** `@`-cal kezdett üzenet mindenkinek szóló adminüzenet lesz (mint a `!say`).

**A játékosok is így hívnak admint:** ha egy játékos a csapatchatbe `@`-cal kezdve ír (`@csaló a 3-as arénában`), azt
csak a fent lévő adminok látják. Ezt mondd el nekik, ha kérdezik.

## 7. Pálya és kör (Admintól)

- `!map <pálya>` vagy `!wsmap <Workshop-név vagy azonosító>` – pályaváltás. Inkább hagyd a játékosokra (`!rtv`,
  pályaszavazás); csak hibás pályánál vagy üres szervernél válts.
- Adminpanel → **Pályák**: a Workshop-gyűjtemény pályái közül (a pályaszavazás sorrendjében), megerősítés után 3
  másodperccel vált. A listát az `install-addons` frissíti a gyűjteményből (2026-12-01-ig üres volt).
- `!rr` – a kör (játék) újraindítása · `!vote "Kérdés?" "Igen" "Nem"` – szavazás.
- `!slay <név>` – megöli; `!slap <név> [sebzés]` – meglöki. Csak indokolt esetben (pl. beragadt játékos), szórakozásból
  soha.

## 8. Átnevezés (FőAdmintól)

- `!rename <név> <új név>` – a pályaváltásig átnevezi (sértő név).
- `!prename <név> <új név>` – tartósan átnevezi, amíg fel nem oldod.

## 9. Csak a tulajdonos

- `!addadmin <SteamID64> <név> <jogok> <védettség> <perc>` / `!deladmin <SteamID64>` – kézi admin a Discord-rangtól
  függetlenül (ritkán kell: a rangok a Discordról jönnek).
- `!reloadadmins`, `!reloadbans` – a listák újratöltése.
- `!rcon <parancs>`, `!cvar <beállítás> <érték>` – szerverparancs. A szerver beállításai a GitHubról jönnek
  (`docs/1v1-szerver.md`): ami itt kézzel átírt, a következő telepítéskor visszaállhat.

## 10. Csaló vagy szabályszegő – lépésről lépésre

**Ha egy játékos jelenti** (a játékban a `/report` paranccsal), kártya jön a Discord 🗒️┃ticket csatornájába, pinggel; ha épp a
szerveren vagy, a chatben is kapsz egy sort. „Átveszem”: a többiek látják, hogy foglalkozol vele. Utána az alábbi lépések,
végül „Megoldva” (írd oda, mi lett az intézkedés) vagy „Alaptalan”. A téves lezárás az „Újranyitás” gombbal visszavonható.
Az „Alaptalan” a jelentőnél számít (30 nap alatt három után egy hétig nem jelenthet), ezért csak akkor használd, ha megnézted.
Részletek: [jatekosjelentes.md](jatekosjelentes.md).

1. **Ne szólj rá a chatben.** Írd be: `!hide` – láthatatlan nézőként figyeld (a táblán sem látszol, így nem tudja,
   hogy nézik).
2. **Figyeld legalább 2–3 percig:** falon át követés, túl gyors célzás, mindig fejlövés, furcsa mozgás.
3. **Rögzíts bizonyítékot:** képernyőfelvétel (pl. Windows: Win+Alt+R, Nvidia: Alt+F9), és tedd a Discord
   admin-csatornájába. Bizonyíték nélkül végleges kitiltás nincs.
4. **Büntess:**
   - gyanú, de nem biztos: `!asay`-jel kérj még egy admint, hogy ő is nézze;
   - egyértelmű: `!ban <név> 10080 "csalás – videó a Discordon"` (Admin), és szólj egy FőAdminnak a véglegesítéshez;
   - ha közben kilépett: `!disconnected`, majd `!addban <SteamID64> 10080 "csalás"`.
5. **Kilépés a megfigyelésből:** `!hide` újra.

Sértegetés, spam: először `!warn`, ismétlésnél `!gag`/`!mute` (pl. 30–60 perc), utána hosszabb. Szándékos AFK vagy a
kör húzása: `!team <név> spec`, ismétlésnél `!kick`.

## 11. Fellebbezés és nyilvántartás

- Ha olyan játékos lép be, akinek már volt büntetése, a chat egy sorban kiírja nektek („X korábbi büntetései: 1 kitiltás ·
  2 figyelmeztetés”). Akinek nem volt, arról nem jön sor.
- Minden büntetés a szerver adatbázisában marad (`!history`), a játékos a sajátját a `!penalties` paranccsal látja.
- Fellebbezni a Discordon, ticketben lehet. Feloldani FőAdmin tud (`!unban`, `!ungag`, `!unmute`, `!unsilence`).
- Saját vitádban ne büntess: hívj egy másik admint.

## 12. Ha valami nem megy

- **„Nincs jogod”:** nézd meg a Discordon, hogy összekötötted-e a Steamed (`/párosítás`), és hogy a rangod megvan-e. Várj
  1 percet, vagy lépj ki és be.
- **A parancs nem talál senkit:** írj hosszabb névrészletet, vagy a számát (`!players` → `!kick #12`).
- **Nem tudod a pontos parancsot:** `!admin` (adminpanel) vagy `!adminhelp` (súgó).

A szerveren nincs: noclip, godmode és fegyverosztás (nem kell az arénához, és visszaélésre adna lehetőséget).

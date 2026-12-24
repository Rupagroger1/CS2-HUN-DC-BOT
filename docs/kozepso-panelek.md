# A játék középső paneljei

2026-12-23, a tulajdonos kérése: „az összes középső panelt alaposan megvizsgálnád, és teljesen átgondolnánk, hogyan kellene
működniük, milyen szerepet töltsenek be … Nem szeretnék egyszerű ráncfelvarrást.” Ez a leírás előbb értékeli a régi
paneleket, utána leírja az újakat, a végén azt, hogyan működnek és hogyan kell őket kiadni.

Ugyanezen a napon a tulajdonos második kérésére („valóban prémium, egyedi és professzionális megjelenést”) minden játékbeli
felület közös designt kapott: a középső panelek, a menü és a pályaszavazás is. A kinézet szabályai: 5. pont.

## 1. Miért volt mind egyforma: a régi doboz

Minden középső panel a CS2 beépített középső szövegdobozában (`PrintToCenterHtml`) jelent meg. Ez a doboz

- 300 képpont széles, betűi legfeljebb 40 képpontosak, képet, gombot, elrendezést nem tud;
- egyszerre egyetlen dolgot mutat: ami utoljára jön, az az előzőt eltünteti (ezért kellett például a ranglépést és a párbajt
  összevonni);
- nem kattintható: a `!guns` és a `!ws` menüjében W/S/E billentyűvel kell lépkedni, közben a karakter áll;
- képkockánként újra kell küldeni, különben kialszik.

A CS2 2026 augusztusa óta saját panelt is enged (`custom_hud_layout`): bármekkora, bárhol lehet, ikonokkal, gombokkal, és csak
a változást kell elküldeni. A pályaszavazás nálunk már ilyen. Az új panelek mind erre épülnek; a régi doboz tartaléknak marad
(6. pont).

## 2. Értékelés panelenként

| Panel | Kell? | Tartalom | Működés | Dizájn | Első látogatóként | Döntés |
|---|---|---|---|---|---|---|
| Párbaj kártyája | Igen: ez mondja meg, ki ellen és mivel játszol. | Fegyver, név, ELO, mérleg: jó. Hiányzik, ha az ellenfél épp sorozatban nyer. | 2 mp-ig kint; ha bármi más jön, felülírja. | Keskeny doboz, a hosszú név és az adatok egymásra szorulnak. | A „VS” és a „mérleg” érthető, de sok kis szöveg. | **Újraépítve** |
| Különleges körök (noscope, csak fejlövés, kés, revolver) | Igen: szabályt közöl, amit tudni kell a lövés előtt. | Csak betűszínnel tér el a rendes körtől. | 3 mp | A szín könnyen elvész a pályán. | Nem tűnik fel elsőre, hogy más a szabály. | **Újraépítve**: piros csempe, a szabály nevével |
| A párbaj eredménye | Hiányzik. | Győzelem után csak a chatben jön egy sor, pár másodperccel később. | – | – | Az új játékos nem tudja, mi történt. | **Új panel** |
| Döntetlen (letelt a 60 mp) | Hiányzik. | Semmi nem mondja meg, miért jött másik ellenfél. | – | – | Hibának tűnik. | **Új panel** |
| Ellenfélkeresés | Igen. | „Ellenfél keresése” mozgó pontokkal: a várakozás üres idő. | Addig van kint, amíg vár. | Rendben. | Nem derül ki, meddig tart és miért. | **Átalakítva**: a saját rang, ELO és helyezés; hosszabb várakozásnál az ok |
| Szünet (nem mozdult) | Igen. | Elmondja, mit kell tenni. | Csak a gép által indított szünetnél látszik; aki maga írta be, hogy `!afk`, annak semmi nem jelzi. | Rendben. | Az `!afk` után nem tudja, hogyan jön vissza. | **Átalakítva**: mindkét szünetben kint van, a folytatás módjával |
| Ranglépés | Igen: a legjobb pillanat a szerveren. | Szöveg, rangjelvény nélkül. | A párbaj kártyájával kellett összevonni, mert egyszerre csak egy fér ki. | A rang színe csak a betűn. | A rang nevéből nem derül ki, milyen jelvény jár vele. | **Újraépítve**: külön sáv a rang jelvényével (2026-12-23 óta a sajátunk, lásd „5. A kinézet”), a párbaj kártyája mellett |
| `!guns` menü | Igen. | Rendben. | Három szint mélyen, billentyűkkel; közben állsz. | Szöveges lista. | Meg kell tanulni kezelni. | **Átalakítva** a kattintható menü Fegyverek oldalává |
| `!ws` menü | Igen. | Csak a kézben lévő fegyver. | Hosszú lista, soronként léptetve. | Szöveges lista. | Ugyanaz. | **Átalakítva** a menü Skinek oldalává: bármelyik fegyver, lapozva |
| Pályaszavazás | Igen. | Rendben. | Kattintható és számmal is megy. | Más színvilág, mint a weboldalé. | Érthető. | **Újraépítve**: élő szavazatsávok, fogyó óra, a nyertes aranyban |
| Üdvözlés | Hiányzik, a helyén három chat-sor van. | A chatben elúszik. | – | – | Pont az nem látja, akinek szól. | **Új panel**, egyszer |
| Pálya végi mérleg | Hiányzik, a helyén egy chat-sor van. | Győzelem, vereség, ELO. | A szavazás alatt elúszik. | – | – | **Új panel** a szavazás mellett |
| Párbajkihívás | Hiányzik, csak chat-sor. | Ki hívott ki. | Aki lő, nem olvas chatet: a kihívás lejár. | – | – | **Új panel** (rövid üzenet) |
| Főmenü | Hiányzik. | Húsznál több parancs van, menü nélkül. | – | – | Aki nem ismeri a parancsokat, nem találja meg a funkciókat. | **Új**: `!menu` |
| Győzelmi sorozat | Külön panel nem kell. | A mérföldkő a chatben és hanggal szól. | – | – | – | **Nincs külön panel**: a győzelem csempéjén („3 sorban”) és az ellenfél kártyáján látszik |
| WeaponPaints (`!knife`, `!gloves`, `!agents`) és az admin menüje | Igen. | Más készítők pluginjai. | Saját menüjük. | – | – | 2026-12-24-ig maradt; azóta a kés, a kesztyű és az ügynök is a **Skinek oldal** része, az adminoknak pedig saját **adminpanel** van a menüben |

## 3. A közös elvek

- **Egy hely, egy forma.** A párbaj, az eredmény, a keresés és a szünet ugyanabban a sávban jelenik meg, fent középen. Mindig
  ugyanakkora, ezért fél pillantás elég hozzá.
- **A bal fél színe elmondja, miről van szó.** Zöld: győzelem. Piros: különleges szabály vagy vereség. Arany: ranglépés.
  Sötét: a rendes párbaj, a várakozás és a szünet.
- **Semmi nem lóg a játék saját kijelzőire**: a csapatok és az idő sávjára, az ölések listájára, a chatre, az életre és a
  lőszerre, a fegyverek listájára, a célkereszt környékére. A próba ezt minden képarányon méri (5. pont).
- **A TAB elsőbbséget kap**: amíg a játékos nyomja, minden középső panel eltűnik.
- **Mindegyik magától tűnik el**: párbaj 2 mp (különleges kör 3), eredmény legfeljebb 2,5 mp, ranglépés 4 mp. A körök
  üteme nem változik, a panel sosem tart fel senkit.
- **Ugyanaz egyszer.** Ami panelen kint van, az nem jön chatben is.
- **Az ellenfél rangja a jelvénye**, név nélkül: a hatszögben elfér, és nem kell külön olvasni.
- **Nincs rajtuk**: aréna száma, fejléc a nyilvánvalóhoz, a győzelmek és vereségek teljes száma.

## 4. Az új panelek

| Panel | Mikor | Mi van rajta |
|---|---|---|
| Kártya: párbaj | minden párbaj elején | fegyver ikonja és neve · az ellenfél rangjelvénye · neve · ELO vagy „új játékos” · „6 győzelem sorban”, ha van · egymás elleni mérleg |
| Kártya: győzelem, vereség, döntetlen | a párbaj végétől a következő kártyáig | ki ellen · friss mérleg · „3 sorban” |
| ELO-csík a kártya alatt | amikor a pont megjön | +12,4 · 880 ELO · bónusz · mennyi van a következő rangig |
| Belépési választó | belépés után, amíg nem dönt | két nagy gomb: Játék indítása (rögtön kap-e ellenfelet, vagy hányan várnak) · Nézőként csatlakozás (hány párbaj megy) |
| Kártya: ellenfélkeresés | amíg vár | saját rang, ELO, helyezés; 10 mp után az ok; ha minden aréna foglalt: hányadik a sorban, és hányan várnak |
| Kártya: szünet | amíg tart | hogyan folytassa |
| Kártya: néző | 7 mp-ig, amikor nézőnek megy | hogyan álljon be játszani |
| Ranglépés | 4 mp | az új jelvény, a rang neve, ELO |
| Rövid üzenet a jobb szélen | kihívás érkezésekor | ki hívott ki, hogyan válaszolhat |
| Üdvözlő bal oldalt | egyszer, az első belépéskor | három mondat a szerverről |
| Pálya végi mérleg | a szavazás alatt (legalább 3 párbaj után) | győzelem, vereség, ELO, legjobb sorozat |
| Pályaszavazás a jobb szélen | a pálya végén és `!rtv` után | sorok számmal, szavazatsáv és szavazatszám, hátralévő idő, a végén a nyertes |
| Menü | az **`I` billentyű** vagy `!menu` (és `!guns`, `!ws`, `!skins`, `!knife`, `!gloves`, `!agents`, `!admin`) | Főoldal · Játékosok (profil, kihívás, jelentés) · Fegyverek · Skinek (kés, kesztyű, ügynök is) · Segítség · Admin (csak adminnak) · Nézés / Játék; részletesen: 7. pont |

**A menü és a párbaj.** Aki a menüt nézi, az nem tud mozogni, ezért nem kap közben ellenfelet, és ez nem számít tétlenségnek.
Párbaj közben kérve a menü a párbaj végén nyílik ki. 90 másodperc kattintás nélkül bezárul.

**A belépési választó** a párbaj kártyájának nagy testvére: a vágás két oldala a két lehetőség, középen a logó. Az állapotból
következik (`HudEntryPanel.cs`): addig van kint, amíg a játékos nem döntött; a pályaszavazás idejére félreáll. Ha a szerver
Workshop-csomagja régebbi (nincs benne az `entry` panel rajza), a régi középső doboz és a chat írja ki ugyanezt. Hogy mi következik a döntésből: `docs/1v1-szerver.md`, „Belépés: játék vagy nézés”.

## 5. A kinézet

**Az alapforma a vágás.** Minden felület ugyanabból épül: egyetlen dőlésszögű ferde él, és ahol két fél találkozik, a vágáson
egy hatszög (a csapatlogó alakja). Benne az, ami a legfontosabb: az ellenfél rangja, az eredmény jele, a hátralévő másodperc.
Lekerekített sarok, árnyék, fénykör nincs.

| Szín | Jelentése | Kód |
|---|---|---|
| zöld | győzelem, bekapcsolva, szavazat | `#1f8a50`, `#58d493` |
| piros | vereség, különleges szabály, az utolsó másodpercek | `#d32a3c`, `#ff6473` |
| arany | rang, nyertes, tulajdonos | `#f0c75e` |
| fehér | a tiéd, a kijelölt | `#eff4f0` |
| kék | VIP | `#6cc3ff` |
| lapok | – | `#0b110e`, `#141c18`, `#1e2924` |

Szín csak ezzel a jelentéssel van. A betű a játéké (Stratum2), 18 képpont alatt csak keskeny képernyőn és az érmek számában.

**Mozgás** csak ott van, ahol valami történt: a kártya két fele a hatszög felől nyílik szét, a győzelemnél és a ranglépésnél egy
fénycsík fut végig a lapon, az ELO és a szavazatok sávja kicsúszik.

**A rajzok** mind sajátok, kóddal készülnek (`scripts/hud/draw.js` a közös ecset; `build-ranks.js` a 18 rang,
`build-shapes.js` a lapok, jelek, ikonok, érmek, `logo-1v1.js` a szerver logója). A `node scripts/hud/build-images.js` írja ki őket. Csak a fegyverek ikonja a
játéké.

**A 18 rang jelvénye** hatszögben, mint a csapatlogó. A család a színéről, a fokozat a jeléről ismerszik meg, szín nélkül is:
Silver I–IV acél, 1–4 sáv · Silver Elite, Elite Master ezüst, sáv és csillag, a Mesternél szárnyak · Gold Nova I–III arany, 1–3
csillag · Gold Nova Master csillag babérban · Master Guardian I, II kék, egy és két kard · Master Guardian Elite keresztkard
babérban · Distinguished Master Guardian pajzs csillaggal · Legendary Eagle, Eagle Master lila turul, a Mesternél korona ·
Supreme bíbor és arany, korona kardokkal · Global Elite a zászló színeivel, arany csillag.

**A játék kijelzői** (1080 képpont magas képernyőn, a CS2 felületének fájljaiból mérve) a `scripts/hud/preview.js` `ZONES`
listájában vannak. A `--zones` kapcsoló minden panelt minden képarányon (4:3, 16:10, 16:9, 21:9) hozzájuk mér, és hibát ad, ha
bármelyik rálóg. Ahol 4:3-on nem férne el, a panel kisebb (`.AspectRatio4x3`: ezt az osztályt a játék teszi fel).

**A pályaszavazás.** A panelt a RockTheVote nyitja, ő írja ki a szavazatszámokat, és ő jelöli a saját szavazatot és a nyertest. A
plugin ehhez teszi hozzá a sávokat (hányan szavaztak rá a szavazók közül), a fogyó időt, a vezető sort és a végeredményt
(`Hud/HudVote.cs`, `PanoramaVote.cs`). Aki szavazott, az is látja tovább az állást, de az egere felszabadul
(`HideHudAfterVote: false` a RockTheVote beállításában). A plugin része nélkül is használható: olyankor a sorok „1. pálya”
felirattal, sávok nélkül látszanak.

## 6. Működés

**Részei.** Az elrendezés és a stílus a szerver Workshop-csomagjában van (`game-server/workshop/cs2hun_vote`, ugyanabban, mint
a pályaszavazás panelje), a tartalmat a plugin küldi:

| Fájl | Mire való |
|---|---|
| `scripts/hud/build-layout.js` → `…/layout/custom_game/cs2hun_hud.xml` | az elrendezés (készített fájl, kézzel nem írjuk) |
| `…/styles/custom_game/cs2hun_hud.css` | a kinézet |
| `scripts/hud/build-images.js` → `…/images/custom_game/cs2hun/*.svg` | a rajzok (készített fájlok) |
| `scripts/hud/build-vote.js` → `…/cs2hun_vote.xml`, `cs2hun_vote.css` | a pályaszavazás |
| `game-server/plugin/CS2HUN/Hud/HudIds.cs` | az elemek nevei, ikonok, és mely fájloknak kell a csomagban lenniük |
| `HudVote.cs` | a pályaszavazás élő része |
| `HudEntryView.cs`, `HudEntryPanel.cs` | a belépési választó tartalma, és hogy mikor van kint |
| `HudViews.cs` | a panelek tartalma |
| `HudState.cs` | mi van kint kinél: csak a változás megy ki |
| `HudGame.cs` | melyik esemény mit mutat, és meddig |
| `HudPanels.cs`, `HudGate.cs` | a panel létrehozása és küldése, és hogy mikor jöhet létre |

**Ki látja: mindenki, magától**, minden pályán, a szerver indulásától. 2026-12-24 óta nincs hozzá parancs és mód (a tulajdonos
kérése; addig a `!panelek be | ki | proba` kapcsolta, a szerveren ott maradt `hud-mode.json`-t a plugin nem olvassa). A `!kartyak`
(root admin) minden panelt végigmutat egymás után (kb. 40 mp).

**Mikor jön létre** (`HudGate.cs`): a pálya első köre után fél másodperccel; ha a pályán nem indul kör, a pálya indulása után
8 mp-cel akkor is. A kör újraindítása törli, utána újra létrejön.

**Miért nem látta senki 2026-12-24-én.** Két külön oka volt:

1. *Nem jött létre.* A panel a pálya első körére várt. 08:40-től (UTC) a játék egyik pályán sem indított kört, ezért
   egyik sem jött létre, senkinél, és ennek a naplóban nem volt nyoma. A pályaszavazás panelját a RockTheVote hozza létre, az
   nem vár a körre: ezért az ment. A kör azért nem indult, mert a plugin `KeepMatchStarted` része (ami a „Meccs kezdetéig”
   visszaszámlálást tiltja) a pálya legelejétől jelezte a játéknak, hogy a meccs már elindult; ha a pálya bemelegítéssel indult,
   annak a lezárása mégis elindította a kört. Most a plugin a pálya elején maga indítja a kört (`Arena/MatchStart.cs`), a
   `KeepMatchStarted` csak az elindult meccset védi, és a panel kör nélkül is létrejön.
2. *A játékos gépén a régi csomag maradt* (2026-12-23 este): lásd `game-server/workshop/cs2hun_vote/README.md`, „Frissítés”.

**Ellenőrzés a naplóból** (a munkafolyamat `console` művelete, „Új felület” rész): pályánként „a pálya első köre elindult”,
„létrejött a pályán (…), N játékosnak elküldve”, és ha változik, „N játékosból N kapja a paneleket”. Hogy a játékos
gépén is megjelent, azt a szerver csak onnan tudja, ha rákattint a menüben valamire; a sor ezt is számolja.

**Tartalék.** A régi középső doboz és a WASD-menük kódja megmaradt, és magától az megy, ha
- a szerver letöltött Workshop-csomagjában nincs benne az új panel vagy valamelyik rajza (fél percenként újra megnézi, és
  pályánként egyszer a naplóba írja);
- a panel létrehozása vagy küldése ismételten hibázik (pl. egy CS2-frissítés után): az első két hiba után 5 mp múlva újra
  létrehozza, a harmadik után a pálya végéig mindenkinél a régi megy, és a következő pályán újra próbálja.

A `!menu` és az `I` a régi doboznál is megy: rövid WASD-menüként; az `!admin` ott a SimpleAdmin saját menüjét nyitja.

**Chat.** Akinél az új panel megy, ott ezek a chat-sorok elmaradnak, mert a panel ugyanezt mondja: a párbaj ELO-sora, a szünet és
a visszatérés sora, az üdvözlő három sora, a pálya mérlege (`docs/chat-uzenetek.md`).

### A kliens szabályai

A CS2 a szerverről jövő elrendezést ellenőrzi, és ha bármi nem tetszik neki, **hangtalanul** nem jelenik meg semmi. Amit eddig
tudunk ([cs2-hud-panel](https://github.com/nvmxre/cs2-hud-panel), [Source 2 Wiki](https://www.source2.wiki/Entities/custom_hud_layout)):

- csak `Panel`, `Label`, `Image` és `Button` lehet benne, kötött tulajdonságokkal; a `Button`-on `hittest` nem;
- a gyökér Panelnek nem lehet azonosítója; elemen belüli stílus (`style`) nincs; csak lefordított stílusfájl tölthető be;
- a `@keyframes` neve idézőjelben áll, és csak átlátszóságot változtathat; méret és láthatóság nem animálható;
- az állapot a játékos helyéhez (slot) kötődik, nem a játékoshoz: új játékosnál minden elemet újra kell küldeni;
- a kör újraindítása törli a panelt, utána újra létre kell hozni. Kör nélküli pályán is létrehozható (a pályaszavazás panelje
  2026-12-24-én 14 ilyen pályán ment).

Ezeket a `scripts/hud/check.js` nézi, a CI-ban is.

### Módosítás

1. Elrendezés: `scripts/hud/build-layout.js` (a szavazásé `build-vote.js`, a rajzoké `build-images.js`), és utána futtatni kell.
   Kinézet: `cs2hun_hud.css`, `cs2hun_vote.css`.
2. Próba:

   ```bash
   dotnet run --project scripts/arena-core-test -c Release -- --hud-scenes /tmp/jelenetek.json
   ```

   ```bash
   node scripts/hud/check.js /tmp/jelenetek.json
   ```

   ```bash
   node scripts/hud/preview.js /tmp/jelenetek.json /tmp/kepek
   ```

   ```bash
   node scripts/hud/preview.js /tmp/jelenetek.json --zones
   ```

   Az első a panelek szövegét, a menü gombjait és a küldés sorrendjét próbálja (`HudScenarios.cs`), és kiírja a jeleneteket; a
   második a csomag szabályait; a harmadik képet készít minden panelről; a negyedik azt nézi, hogy egyik panel sem lóg-e a játék
   kijelzőire. A szavazás jelenetei: `--vote-scenes`, a képei `--panel cs2hun_vote`. A játék ikonjai és betűje nincsenek a repóban (a
   Valve-é), ezért a képen helyettük helyőrző van.
3. Szöveg vagy viselkedés: elég az `install-addons`. Elrendezés vagy kinézet: a Workshop-csomag frissítése is kell
   (`game-server/workshop/cs2hun_vote/README.md`, „Frissítés”).
4. **Sorrend, ha új elem kell:** előbb a csomag, utána a plugin. A plugin azt nézi, hogy a fájlok megvannak-e, azt nem, hogy
   egy meglévő fájl régi-e.

## 7. A menü és az adminpanel

2026-12-24, a tulajdonos kérése: „Felejtsünk el minden korábbi, elavult menümegoldást! Egy teljesen új, modern, prémium és
könnyen használható rendszert szeretnék … egy billentyű megnyomásával is … Kizárólag az adminisztrátorok számára legyen
elérhető egy külön adminpanel a menün belül.” Az előző, füles menü (`HudMenu.cs`) kódja és rajzai nincsenek meg többé.

**Felépítés.** Egy fiók a képernyő bal szélétől: balra a játékos (jelvény, név, ELO) és az oldalak, jobbra az oldal. Felül a
címe, a szakaszai (pl. Fegyverek / Kés / Kesztyű / Ügynök), a lapozó és a „vissza”. Egy művelet eredménye pár másodpercig a
fejléc helyén áll. A jobb felső saroktól a radar, a chat és az élet kijelzője szabad marad.

| Oldal | Mi van rajta |
|---|---|
| Főoldal | saját rang, ELO, helyezés, mennyi van a következő rangig · a toplista eleje · hányan vannak fent, hány párbaj megy · ha kihívták: Elfogadom / Nem |
| Játékosok | mindenki, aki fent van, jelvénnyel, állapottal; innen a **profil**: ELO, helyezés, egymás elleni mérleg, Kihívás, Jelentés (adminnak: az adminlapja) |
| Fegyverek | mely körökben játszik; zöld pipa = bekapcsolva |
| Skinek | fegyver, kés, kesztyű, ügynök, lapozható listával |
| Segítség | a legfontosabb parancsok, és a jelentés |
| Admin | csak adminnak, lásd lent |

**Az `I` billentyű.** A CS2-ben az `I` gyárilag a `show_loadout_toggle` parancs: a játékos gépén átkapcsol egy kijelzési
beállítást (a jobb alsó felszereléslista mutatását), játékbeli szerepe nincs, ezért nem ütközik semmivel. A szerver a billentyűt nem látja, de
tizedmásodpercenként megkérdezi a beállítás értékét (`cl_showloadout`), és ha megváltozott, a játékos lenyomta. A menü bezárása után a
beállítást visszakapcsolja arra, ami a játékosé volt. A játékosnak nincs vele teendője; aki az `I`-t más parancsra tette át, annál a `!menu` működik.

- A válaszok fogadásához a plugin a motor egyetlen üres függvényét cseréli (`Menu/ClientReplies.cs`), és csak akkor, ha a
  motorban minden pontosan azon a helyen és néven van, ahogy várja. Ha egy CS2-frissítés ezt megváltoztatja, csak az `I` kapcsol ki, a naplóban
  „I billentyű: … nem használható” sorral.
- Ha a szerver épp ennek az indításakor állna le, a következő indításkor kimarad (őrfájl: `menu-key-v1.guard` a plugin
  mappájában; törlése után újra próbálja).
- A motornak ezt a táblázatát más bővítmény is használja: a MultiAddonManager a 16. helyét cseréli ki. Az első éles
  változat keresése ott megállt, és az `I` kikapcsolva maradt (2026-12-24). Azóta a keresés átlépi az idegen
  bejegyzéseket; a javítás a valódi motorfájlon, ugyanezzel a cserével kipróbálva.
- A naplóban percenként, ha változott: „I billentyű: 6 játékosnál figyelve, 6 gépe válaszol”.

**Mikor nyílik.** Aki a menüt nézi, nem kap ellenfelet. Párbaj közben kérve a párbaj végén nyílik ki, pályaszavazás alatt a szavazás után; ugyanaz a gomb visszavonja.
90 másodperc kattintás nélkül bezárul.

**Az adminpanel.** Fent lévők, Kilépettek, Kitiltások, Némítások, Pályák, Napló. Egy játékos lapján: SteamID, állapot, ELO, ping, mióta van
fent, eddigi és most érvényes büntetései, és a műveletek: figyelmeztetés, chat / hang / teljes némítás és feloldásuk, kirúgás, kitiltás és
feloldása, megölés, nézőbe rakás; a Pályák oldalon pályaváltás. Az ok és az idő listából választható, és minden művelet előtt megerősítés jön.
A rangok és jogok: `docs/admin-kezikonyv.md`.

A jogosultság a szerveren dől el, nem a gombokon:

1. az adminoldal csak annak rajzolódik ki, akinek a szerver szerint van joga; ezt másodpercenként újra megnézi, így egy levett
   rangnál a panel magától bezárul;
2. a kattintás csak akkor számít, ha az a gomb épp kint van a játékosnál;
3. a végrehajtás pillanatában újra ellenőrzi a jogot, a célpont védettségét és az időtartamot; a célpontot a SteamID-je szerint keresi
   meg, így ha közben kilépett, és más ült a helyére, a művelet nem őt éri;
4. a műveletet a SimpleAdmin parancsa végzi az admin nevében, és az is ellenőrzi a jogot és a védettséget.

A művelet után a szerver megnézi, tényleg megtörtént-e, és csak akkor írja ki, hogy kész. **Napló:** minden végrehajtott művelet és jog nélküli
kísérlet a Discord adminnaplójába kerül (ki, kivel, mit, miért, meddig; `src/services/arenaAdminLog.js`), a szerver naplójába név és SteamID nélkül.

| Fájl (`game-server/plugin/CS2HUN/Menu/`) | Mire való |
|---|---|
| `MenuModel.cs`, `MenuView.cs`, `MenuTrail.cs` | az oldalak leírása, a kirajzolásuk, és a visszalépés |
| `MenuPages.cs`, `AdminPages.cs` | mi van egy oldalon |
| `AdminRules.cs`, `PenaltyRows.cs` | jogok, időtartamok, parancsok; a büntetések sorai |
| `MenuDesk.cs`, `AdminDesk.cs`, `AdminRecords.cs` | megnyitás és kattintás; adminműveletek; a büntetések olvasása |
| `MenuKey.cs`, `MenuKeyWatch.cs`, `ClientReplies.cs`, `ReplySlot.cs` | az `I` billentyű |

Az első kettő sor és a jogok a CounterStrikeSharp-tól függetlenek: a `scripts/arena-core-test` minden oldalt, jogot és parancsot kipróbál
(`MenuScenarios.cs`, `MenuKeyScenarios.cs`).

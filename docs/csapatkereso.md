# Csapatkereső

A tagok a `/csapattárs` paranccsal keresnek csapattársat Premierhez, Versengőhöz, Szárnysegédhez, Rohamhoz (Rush) és Faceithez. A parancs
**bárhol használható**, a hirdetést a bot a mód csatornájába írja ki. Egyetlen parancs van, menü, lista vagy kitett panel nincs:
a keresés indítása a parancs, a többi (jelentkezés, kilépés, kezelés) a hirdetés gombjain történik. Adminisztrátori parancs nincs.

**Próbaüzem (2026-12-26 óta): gombos csapatkereső.** Az `/admin csatorna csapatkereso` paranccsal kapcsolható be és ki; amíg nincs
bekapcsolva, minden úgy működik, ahogy lent le van írva. Ami bekapcsolva más, azt a *Gombos csapatkereső* rész írja le.

## Játékosoknak

| Parancs | Mit csinál |
| --- | --- |
| `/csapattárs mód:…` | A **mód kötelező** (Premier, Versengő, Szárnysegéd, Roham, Faceit), és rögtön megnyílik az űrlap: hány társat keresel, a rangod, kiket vártok, mikor, megjegyzés. |

* **A keresés kezelése:** a hirdetés **Kezelés** gombján (csak a keresőnek és az adminisztrátoroknak) privát panel nyílik:
  szerkesztés, +1 óra, újra értesítés, jelentkező eltávolítása, lezárás. A kezelőpanel a helyén frissül minden művelet után, így nem
  kell újra megnyitni. A jelentkezők a hirdetés **Kilépek** gombjával lépnek ki.
* **Korlátok:** ha a tagnak már van keresése jelentkezőkkel, vagy már jelentkezett egy másikra, a parancs rövid üzenetben mondja meg,
  mit tegyen (Kezelés / Kilépek gomb), és a hirdetésre mutató linket is adja.
* **Elavult gombok:** a korábbi menü, lista és panel régi üzenetein maradt gombok érthető választ kapnak („Ez a gomb már nem
  használható…”), és a bot induláskor egyszer törli a korábban kitett panelt.
* A sikertelen műveletek is érthető üzenetet adnak (nincs „gondolkodik” állapotban elakadó kérés).

### Arculat
Közös forrás: `services/lfgTheme.js` (színek, betű, a −12°-os dőlés, rangtáblák, sziluett). Az alapja a CS2 HUN paneljeinek nyelve.

* **Módok színe** (`lfgModes.js`): Premier lila, Versengő kék, Szárnysegéd sárga, Roham piros, Faceit narancs.
* **Rangtáblák:** minden módban ugyanaz a tábla, a rang saját színével. A Faceit-szintnél a képen csak a szint áll, az ELO nem.
* **Ikonok** (`services/lfgIcons.js`): a gombok egyforma vonalas ikonjai és a létszámsáv dőlt jelei. A bot induláskor a saját
  alkalmazás-emojijaként tölti fel őket (nem foglalnak helyet a szerver emojijai közül). Ha nem érhetők el, a gombok nélkülük
  vagy alap emojival jelennek meg. Ha egy rajz változik, a `NAME_PREFIX` változata nő.
* **Mozgó bannerek** (`assets/lfg/panel-<mód>.gif`) az állandó kártyákon: csak a mód neve (az „5 az 5 ellen” sort a tulajdonos
  2027-01-01-jén levetette, mindenki tudja) és annyi hely, ahány fős a csapat, és a helyek egymás után
  telnek meg. Újrarajzolás: `node scripts/render-lfg-panels.js` (ffmpeg kell hozzá), utána a `PANEL_VERSION` növelése.
* **Próba:** `node scripts/lfg-test/design.js` (része a `run-all.js`-nek).

### A hirdetés kártyája
Az új hirdetések egy rendezett kártyaként jelennek meg (Components V2, mint a ticket- és hírkártyák). A megjelenés 2026-12-29 óta
mind az öt módban ugyanaz az arculat, módonként egyetlen színnel (lásd *Arculat*):

* **A csapat felállása (kép, `services/lfgLobbyCard.js`):** fent a trikolór, a mód neve és a létszám (3/5), alatta minden hely egy
  dőlt játékoskártya: avatar, név és rangtábla; a keresőé „Kereső” jelet kap, a keresővel érkező társ és a szabad hely
  sziluettet. A kép minden változáskor frissül (ugyanarra az állapotra gyorsítótárból), a jelentkezők avatarja a jelentkezéskor
  mentődik.
* **Szöveg:** csak az, ami a képen nem látszik: „Még N játékos kell”, a megjegyzés idézetként, a csapat kattintható nevei, a
  keresett rang (a tartomány két végének emojijával), mikor, Faceit-ellenőrzés, hangszoba (ahol a kereső ül, kattintásra belép).
* **Lábléc:** a keresés száma és a lejárat visszaszámlálása; amíg a kereső hangcsatornában ül: „nem jár le” (lásd *Szabályok*).
* **Gombok két sorban:** elöl **Csatlakozom** és **Belépés a hangszobába**, alattuk **Kilépek**, **Kezelés** (csak a keresőnek /
  adminisztrátornak) és **Szólj, ha keresnek**. A lezárás, a szerkesztés, a +1 óra, az újra értesítés és a jelentkező eltávolítása
  a **Kezelés** privát panelén van, így a hirdetés nem zsúfolt.
* **Kép nélkül:** ha a kép 4 másodpercen belül nem készül el (vagy a Discord elutasítaná), szöveges kártya jelenik meg a kereső
  rangjával, a létszámsávval (3/5) és a jelentkezők listájával.
* **Értesítés:** a kártya fölött egy 🔔 sor említi a keresett rangokat, de csak amíg a keresés nyitott; a kártya frissítései
  (jelentkezés, kilépés, szerkesztés) soha nem pingelnek újra, és a kereső / jelentkezők említése sem küld értesítést.
* **Állapotok:** nyitott (a mód színe), kész (zöld, **Belépés a hangszobába** gombbal; ha nincs szoba, **Kezelés** gombbal; mellette
  **Dicséret**, lásd *Dicséretek*),
  lezárt / lejárt / lecserélt (szürke, gombok nélkül).
* **Archívum (lezárás után tömör):** a lejárt / lezárt / lecserélt keresés kártyája, és a kész csapaté a szobája törlése után,
  hogy a csatornában az élő keresések legyenek elöl:
  * keskeny képcsík (2026-12-29): a mód, mi lett a kereséssel, és a csapat kis képei. A nem összeállt keresés szürke, a kész
    csapat színes;
  * alatta a kereső neve, a keresett rang és a jelentkezők száma (kész csapatnál a létszám és a csapat nevei). A nevek a mentett
    adatból jönnek, így a szervert azóta elhagyó tag sem „ismeretlen-felhasználó”;
  * mi történt és mennyi ideig volt kint („A keresés lejárt · 27 percig volt kint”), kész csapatnál, mennyi idő alatt állt össze;
  * alul egy kattintható meghívó: „Te is csapattársat keresel? Használd: /csapattárs” (a parancs-említés egy koppintással
    elindítja a parancsot; az azonosítót a bot induláskor lekéri, és minden /csapattárs használatkor frissíti).
  * **Törlés (a tulajdonos kérése, 2027-01-01):** hogy a szobában az maradjon, amihez csatlakozni lehet, a lejárt / lezárt /
    lecserélt keresés kártyája **5 perc** után törlődik, a kész csapaté a hangszobája vége után **1 órával** (élő szoba mellett és
    a megbeszélt időpont előtt soha). Csak az üzenet tűnik el, a keresés adatai az adatbázisban maradnak. A bot egyesével,
    másfél másodpercenként töröl; a percenkénti takarítás indítja. Az adatbázisból már kikerült, régi kártyákat egyszer, indulás
    után törli (`lfg_orphan_cards` kulcs); tagok üzenetéhez, élő kereséshez és a gombos kártyához nem nyúl.
    A keresésről szóló nyilvános értesítések („🎉 Megvan a csapat!”, „🔔 … még N játékos kell!”) a kártyával együtt törlődnek
    (`meta.noticeIds`), a régiek az egyszeri átnézéskor.
  * Elrendezés-váltáskor (`CARD_LAYOUT_VERSION`) a bot induláskor egyszer, lassan (kártyánként 1,5 másodpercet várva) a korábban
    lezárt hirdetéseket is az új kártyára frissíti (a legutóbbi 300-at; az állapot az app_state `lfg_card_layout` kulcsán).
* **Ikonok:** díszítő (alap) emoji nincs a kártyán, a címkék magukért beszélnek; csak a mód és a rangok egyedi emojija, a
  létszámsáv és a ping-sor 🔔-je látszik.
* **Premier rangtáblák** (2026-11-29, `services/premierPlates.js`): a Premier rangok emojija a bevezető egyszínű körei helyett a
  CS2 rangtábláinak színe (szürke 1K, világoskék 5K, kék 10K, lila 15K, rózsaszín 20K, piros 25K, arany 30K). A bot induláskor
  megrajzolja, és a saját alkalmazás-emojijaként feltölti őket (`cs2hun_premier_v1_<sáv>`; ami már fent van, azt nem tölti fel
  újra; a szerver emojihelyét nem foglalja). Ha a feltöltés nem sikerül, maradnak a bevezető emojijai.
* Ha a Discord átmenetileg nem fogadja el egy hirdetés frissítését, a takarítás (percenként) újra megpróbálja, így a hirdetés nem
  marad tartósan elavult.

### Hangszobák
* **Ahol a kereső ül:** ha a kereső egy hangcsatornában van, a hirdetésen megjelenik a **Hangszoba** sor, így a jelentkezők egy
  kattintással odamennek. A hirdetés követi a kereső szobaváltásait (belép, átlép, kilép), a változást 3 másodperc után veszi át.
  Csak olyan szoba jelenik meg, amelybe mások is beléphetnek: a nyilvános szoba, vagy a mód kategóriájában lévő, nem zárt ideiglenes
  csapat-szoba (ez akkor is, ha a hozzáférés rangokhoz kötött); az „➕ létrehozás” csatorna, az AFK-csatorna, a zárt és a privát szobák
  nem. A létrehozás után a kereső visszajelzést kap, ha a szobája látszik, illetve tippet, ha nem ül hangcsatornában.
* **Akik a kereső szobájában ülnek (a tulajdonos kérése, 2027-01-01, `services/lfgRoomMates.js`):** a kártyán a valódi képük,
  nevük és rangjuk látszik, és a létszámba is beleszámítanak, akkor is, ha nem nyomták meg a **Csatlakozom** gombot. Sisakos alak
  csak a szabad helyen van, és a kereső olyan társánál, aki még nincs a szobában („A kereső társa, foglalt hely”).
  * Csak a mód csapatszobája számít (zárva is), a nyilvános társalgó nem; a botok sem. Későbbre szóló
    keresésnél a mostani szobatársak nem számítanak, csak a megbeszélt időponttól. Ha a kereső kilép, a többiek lekerülnek.
  * Aki belép, előbb a kereső által megadott foglalt helyekre ül, a többiek szabad helyet töltenek be. Ki- és belépéskor a kártya
    3 másodperc után frissül.
  * **Teli szoba:** a kártya 5/5 lesz („Most teli a csapat”), a Csatlakozom gomb nem nyomható. Ha valaki kilép, a hely újra
    szabad. Ha **2 percig** teli marad (a percenkénti takarítás nézi), a csapat kész, és a szobájában marad; a bent ülők is a
    csapat tagjai lesznek, tehát egymást megdicsérhetik. Értesítés csak akkor megy ki, ha egy jelentkező még nincs bent.
  * Ha a kereső teli szobából keres, vagy szerkesztéskor új számot ad meg, az ő szava számít: legalább egy hely szabad marad.
  * Aki kilép a keresésből, de a szobában marad, nem számít, amíg ki nem megy és vissza nem jön.
  * A weboldalra a szobában ülők neve és képe nem kerül ki (ott „A kereső társa”), és a teli keresés sem látszik.
* **Átrakás csatlakozáskor:** ha a jelentkező a **Csatlakozom** gomb megnyomásakor már ül egy hangcsatornában, a bot átrakja
  abba a szobába, ahol a kereső épp van (a pillanatnyi szobába, akkor is, ha a hirdetés még a 3 másodperces késleltetés miatt a
  régit mutatja). Csak a hirdetésen is mutatható szobába rak át (lásd fent: a zárt vagy privát szobába nem), és a tele szobába
  sem (ha a létszámkorlát betelt). Aki nem ül hangcsatornában, azt a Discord nem engedi behúzni: ő a szoba linkjét kapja, egy
  koppintással belép. Ha az átrakás nem sikerül (pl. hiányzó jog), a jelentkezés ettől még megvan, és a jelentkező a linket kapja.
  Betelésnél ugyanez: ha a csapat a kereső szobájába hívódik, a jelentkező oda kerül; új privát szoba nyitásakor nem rak át senkit
  (a kereső sincs benne), ott a link marad.
* **Betelés után:**
  * ha a kereső egy ideiglenes csapat-szobában ül (a mód csatornájának kategóriájában, és a csapat belefér a létszámkorlátba), a
    csapat **oda hívódik**, új szoba nem nyílik (a szobát nem a bot kezeli: nem védi és nem törli);
  * különben **privát hangszoba** nyílik `Csapat · <kereső>` néven (csak a csapattagoknak belépős, a hirdetés csatornájának
    kategóriájában, a csapat létszámának megfelelő limittel); a később csatlakozók automatikusan engedélyt kapnak.
  * **Az adminok kezelhetik:** a szoba a kategóriája jogaiból indul (ami ott be van állítva, pl. a stáb joga vagy egy rang
    tiltása, itt is érvényes), és az adminisztrátori rangok (FőAdmin, Admin, Próbaidős Admin) beléphetnek, és kezelhetik:
    átnevezés, limit, jogok, áthelyezés, némítás, törlés. Más rang kategóriából örökölt *belépési* joga nem jön át, így a szoba
    privát marad. A bot csak a saját jogait oszthatja ki (a „Jogosultságok kezelése” jogot csak Administrator joggal). Ha a teljes
    jog-lista nem fogadható el, a szoba a kategória jogai nélkül, privátként nyílik (a stáb ekkor is beléphet), és erről egy sor
    kerül a konzolba. A korábban, admin-jog nélkül nyílt szobáknál a percenkénti takarítás egyszer pótolja a jogot.
* Ha a privát szoba nem hozható létre (pl. hiányzó bot-jog), a bot **nem** nyit nyilvános szobát: a csapat értesítést kap, az
  adminisztrátorok riasztást, a kereső pedig a hirdetés **Kezelés → Hangszoba nyitása** gombjával újra próbálhatja.
* **A privát hangszoba élettartama** (a bot percenként ellenőriz):
  * Ha még **senki nem lépett be**, a szoba **1 percig** vár (a tulajdonos kérése, 2026-12-29). Időpontra szerveződött csapatnál az **időpont után** számít a
    1 perc (legfeljebb 12 órával a szoba létrehozása után). Utána a szoba törlődik, a hirdetésről eltűnik a hivatkozás.
  * Amíg valaki **bent van**, a szoba marad (nincs felső korlát).
  * Ha **mindenki kilépett** belőle, a szoba **szinte azonnal** (kb. 1 másodperc múlva) törlődik, mint minden más ideiglenes
    hangszoba (a tulajdonos kérése, 2026-12-29).
  * Törölt szobát a kereső a hirdetés **Kezelés → Hangszoba nyitása** gombjával újra megnyithat (a csapat tagjai kapnak belépési jogot).
  * Ha a szobát kézzel törlik, a bot ezt rögzíti, és eltávolítja a hivatkozást a hirdetésről.

### Dicséretek (`/rep`)
A tulajdonos kérése (2026-12-31, egy tag ötlete nyomán): legyen látható, kivel jó játszani. Csak dicséret van, mínusz pont nincs;
akivel gond volt, azt ticketben kell jelenteni. Kód: `services/praiseFlow.js` (szabályok, panel), `praiseStore.js` (adatbázis),
`praiseCard.js` (a kártya képe), `commands/rep.js`.

* **Két út, ugyanaz a privát panel:** a kész csapat kártyáján a **Dicséret** gomb (a szoba törlése utáni tömör kártyán is, amíg a kártya le nem törlődik: a hangszoba vége után 1 óráig),
  és a `/rep` parancs 7 napig (`tag` nélkül a saját kártya és a megdicsérhető társak listája, `tag`-gal rögtön az indokok).
* **Három lépés egy üzenetben:** kit → miért (**Jó kommunikáció**, **Csapatjátékos**, **Jó hangulat**) → kész, és innen a következő
  társ. Egyetlen csapattársnál (Szárnysegéd) az első lépés kimarad. Az állapot a gombok azonosítójában van: újraindítás után is működik.
* **Ki adhat:** aki az elmúlt 7 napban egy lezárult keresésben egy csapatban volt az illetővel (kész csapat, vagy jelentkezőkkel lezárt
  keresés). 15 perccel a csapat összeállása, illetve a megbeszélt időpont után. Timeout és felfüggesztés alatt nem lehet.
* **Korlátok:** ugyanannak 7 naponta egyszer, naponta (budapesti idő) legfeljebb 5. Dupla kattintás is csak egyet ad.
* **Hol látszik:** a `/profil` kártyán (a helyezés és a kredit mellett), a hirdetés képén a tag avatarjának sarkában, és indokonként a
  `/rep` kártyáján. Dicséret nélkül nincs jel. A hirdetés képe a következő frissülésekor veszi át az új számot.
* **Tárolás:** `player_praises` tábla (ki, kit, miért, melyik keresés után, mikor); az adatbázis-mentés része.
* **Próba:** `node scripts/lfg-test/praise.js` (része a `run-all.js`-nek).

### Gombos csapatkereső (próbaüzem)
A tulajdonos kérése: ne álljanak kihasználatlan szobák, de mind az öt mód látszódjon. Kód: `services/lfgPanels.js`, a szobanyitás a
`tempVoiceManager.js` `openTeamRoom` része, a szoba vezérlőpultja a `tempVoiceVip.js` `renderTeamPanel` része.

* **Bekapcsolás:** `/admin csatorna csapatkereso rendszer: Gombos` (főadmin). A módok kategóriái és szöveges szobái maradnak, a
  „➕ létrehozás” hangszobákat a tagok nem látják (nem törlődnek; az eredeti jogaik elmentve). A Társalgó ➕ szobája nem változik.
  Ha egy mód ➕ szobáját valaki törli, a gombok ettől még nyitnak szobát, amíg a mód kategóriája megvan (2026-12-29); a régi
  rendszerre visszaváltáshoz viszont a ➕ szoba kell.
* **Visszaváltás:** ugyanez a parancs, `„Létrehozás” szobás`: a ➕ szobák az eredeti jogaikkal jönnek vissza, a kártyák törlődnek. A
  már nyitott csapatszobák kiürülésig maradnak.
* **Állandó kártya** minden mód szobájának alján, két gombbal: **Társat keresek** (ugyanaz az űrlap, mint a `/csapattárs`) és **Csak
  hangszoba kell** (keresés nélkül nyit szobát annak, akinek megvan a csapata). Beszélgetés közben a kártya nem ugrál: 45 másodperc
  csend után (4 üzenettől 5 másodperc, 10 üzenettől azonnal) kerül újra alulra, értesítés nélkül.
* **A kereséssel rögtön hangszoba nyílik** (`Csapat N`, a mód létszámával), a hirdetésen **Belépés a hangszobába** gomb van. A keresőt,
  és aki csatlakozáskor már hangszobában ül, a bot átrakja. A szoba nyitva áll, így a keresővel érkező barátok is beléphetnek.
  Ha a szoba nem nyílik meg, a keresés ettől még kimegy. Időpontra vagy későbbre szóló keresésnél nem nyílik szoba előre: a csapat a
  betelésekor kap privát szobát, a régi módon.
* **Meddig marad a szoba:** a kereséssel nyílt szoba **1 percig** várja az első belépőt, utána törlődik (a tulajdonos kérése, 2026-12-27);
  ha már voltak bent, és mindenki kilépett, szinte azonnal, akkor is, ha a keresés még nyitott (2026-12-29). A
  hirdetés ettől kint marad: a következő jelentkezőnek új szoba nyílik, és a kereső a **Kezelés → Hangszoba nyitása** gombbal is
  nyithat újat. A kész csapatot is 1 percig várja, a „Csak hangszoba kell” szobája 1 percig (a tulajdonos kérése, 2026-12-29). Ha a keresés lezárul és nincs bent
  senki, a szoba rögtön törlődik. Aki már saját szobában ül, annak a keresése azt viszi tovább.
* **A szoba gazdája szabja meg, ki léphet be:** a szoba csevegőjében lévő kártyán **Lezárás / Megnyitás**, **Meghívás** (értesítést
  küld, zárt szobába is beenged), **Kirúgás** (kiteszi, és nem jöhet vissza, amíg a **Lista szerkesztése** le nem veszi; a keresésére
  sem jelentkezhet) és **Létszám**. A szoba neve nem módosítható. Zárt szobába a keresésre jelentkezettek is beléphetnek, és záráskor
  a bent lévők meghívottá válnak. Az adminokat nem lehet kizárni: a FőAdmin, Admin és Próbaidős Admin rang zárt vagy betelt szobába
  is beléphet, és kezelheti (áthelyezés, némítás, átnevezés, törlés), mint a csapatok privát szobáit (2026-12-29).
* Az állapot az app_state `lfg_buttons:<szerver>` kulcsán van (kapcsoló, a kártyák azonosítói, a ➕ szobák eredeti jogai), a szobáké a
  szobakezelő nyilvántartásában; mindkettő túléli az újraindítást. Próba: `scripts/lfg-test/buttons.js`.

### Rangok
A rangok a szerver **Onboarding**-jából jönnek (Premier-értékelés, Versengő rang, Szárnysegéd rang, Faceit-szint), ugyanonnan,
ahonnan a rangválasztó is. A bot felismeri a rangodat a rangjaid alapján, és előre kitölti az űrlapot. Ha a bevezetőben
módosítanak, a csapatkereső is követi (10 percen belül). Aki az adott módhoz nem állított be rangot, a keresése létrehozása után tippet kap, hol teheti
meg (a rangválasztó csatornájában, a „Rangjaim beállítása” gombbal).

* **Értesítés** (2026-11-29 óta, a tulajdonos döntése: kevesebb, de célzottabb ping): rang szerinti keresésnél (hasonló / ugyanaz a
  rang) **csak a rangok** kapnak pinget, **legfeljebb kettő**: a kereső rangja és a keresett tartományból a hozzá legközelebbi
  (azonos távolságnál a magasabb); a játékmód rangja (@Premier, @Versengő, @Szárnysegéd, @Faceit) ilyenkor nem. „Bármilyen rangnál”,
  ha a kereső rangját a bot nem ismeri, vagy a tartományban nincs rang-szerepkör, a játékmód rangja kap értesítést.
* **Hasonló rang:** a kereső rangja körül Premiernél ±1 sáv, a többi módnál ±2 rang; ez a „keresett rang” és a jelentkezők
  rangellenőrzésének tartománya.
* **Csendes csatorna (ping-védelem):** ugyanazt a rangot – a játékmód rangját is – 5 percen belül nem pingeli kétszer (rang szerinti
  keresésnél ilyenkor a következő legközelebbi jön helyette). Ha minden érintett rang várakozik, a hirdetés **ping nélkül** megy ki; a
  kereső megtudja, miért, és hány másik keresés fut most a módban. Az „Újra értesít” a kiírás / az előző értesítés után 5 perccel érhető el.
* **„Szólj, ha keresnek”** (`services/lfgAlerts.js`): a hirdetés **Szólj, ha keresnek** gombjával bárki feliratkozhat egy vagy több játékmódra. Új
  keresésnél (és az „Újra értesít”-nél) a bot privát üzenetet küld azoknak a feliratkozóknak, akiknek a rangja a keresett
  tartományba esik („Bármilyet” keresésnél a rang nélkülieknek is), akik épp nincsenek keresésben, és akiket a rangjukon keresztül
  nem pingelt a hirdetés. Tagonként legfeljebb 20 percenként egy üzenet, éjjel (0–8 óra) nem megy, keresésenként legfeljebb 15 tag
  (a kereső rangjához legközelebbiek). A feliratkozások az app_state `lfg_alerts:<szerver>` kulcsán vannak; akinek a privát üzenetei
  tiltva vannak, arról a feliratkozás lekerül.
* **Rangeltérés:** ha a jelentkező rangja a keresett tartományon kívül esik, a bot megerősítést kér (nem tiltja).
* **Faceit:** ha a tag összekötötte a Steam-fiókját (`/párosítás`), és a FACEIT API be van állítva, a hirdetésen „Steam-fiók szerint:
  Faceit X. szint · ELO (nem igazolt)” sor látszik. A régi, kézzel beírt Steam-összekötés önbevallás (a bot nem ellenőrizte, kié a fiók), ezért
  ez csak tájékoztató adat: nem „ellenőrzött”, és nem írja felül a megadott rangot. Ugyanazt a Steam-fiókot egyszerre csak egy
  Discord-fiók kötheti össze.

### Rangok pingelése: csak a `/csapattárs` paranccsal
A játékmódokat (@Premier, @Versengő, @Szárnysegéd, @Faceit) és a rangsávok szerepköreit csak a `/csapattárs` hirdetése pingeli,
így mindenki ugyanazon az úton keres csapattársat, és nincs spam vagy rossz csatornába írt ping. Aki kézzel próbálkozik, az
**figyelmeztetést** kap, **büntetést nem**. A rendszer három rétegből áll:

* **AutoMod-szabály** (`lfgAutoMod.js`): aki begépeli, hogy `@Premier`, vagy kiválasztja a rangot az említés-listából, annak a
  Discord **küldés előtt** blokkolja az üzenetet, és a szobában, közvetlenül küldés közben, **csak ő** látja a rövid tájékoztatást
  („A játékmódokat és a rangokat csak a /csapattárs paranccsal pingelheted…”). Az üzenet el sem megy, így értesítés sem, és törölni
  sem kell. (A botok sima üzenetre nem küldhetnek „csak te látod” üzenetet, az AutoMod blokkoló üzenete az egyetlen beépített mód
  erre.) A szabályt a bot tartja rendben (név: „Csapatkereső: rangok pingelése (a bot kezeli)”): a minta a játékmódok nevei
  (kis- és nagybetűre és az ékezetek hiányára/keverésére érzéketlenül) és az összes védett rang nyers említése (`<@&azonosító>`);
  az adminisztrátori szerepkörök mentesek. Kézzel ne szerkeszd, a bot felülírja.
* **Tartalék szűrő** (`teammateSearchRouter.js`): ha valami mégis átjut (az AutoMod nem fogja meg, vagy ki van kapcsolva), az üzenet
  **azonnal törlődik**, és rövid emlékeztető kártya jelenik meg a szobában a tag említésével (15 mp után eltűnik; itt a „csak ő
  látja” nem megoldható). Az emlékeztető felhasználónként percenként egyszer megy ki. Az adminisztrátorokra (Próbaidős Admin és följebb)
  nem vonatkozik. A szűrő a nyers említést (`<@&id>`), a ténylegesen megpingelt rangot és a szövegként begépelt `@Nevet` ismeri fel
  (a `valaki@premier.hu` vagy a `@Premierleague` nem találat). Ha a rang már megpingelte a tagokat (a szűrő nem előzi meg), az
  értesítés kimegy, de a próbálkozó így is megkapja a figyelmeztetést.
* **Ping-zár** (`lfgRoleLock.js`): a rangok említhetőségét állítja. **Puha módban (alapállapot)** a rangok pingelhetők maradnak,
  hogy a tagok kiválaszthassák őket, megpróbálhassák a pinget, és így megkapják a figyelmeztetést (ha a rangot nem is lehetne
  kiválasztani, a tagok meg sem próbálnák, és sosem tanulnák meg a parancsot). **Zárolt módban** a rangok nem említhetők (az
  említés-listában sem látszanak), a hirdetések viszont tovább pingelnek, mert a botnak Administrator joga van.

* A nyilvántartás (`rolePingLedger.js`) csak a hirdetések rangonkénti 5 perces védelmét tartja számon (`app_state`, `role_ping_ledger`).
* **Kapcsoló:** `LFG_ROLE_MENTION_LOCK` a panel `.env` fájljában (módosítás után a bot újraindítása kell):
  * üres vagy `soft`: puha mód (alapállapot): a rangok pingelhetők, AutoMod-szabály él;
  * `1` / `lock`: a rangok nem említhetők, AutoMod-szabály él (ha a tagok már ismerik a parancsot);
  * `0` / `off`: a bot nem módosít semmit (a rangok és az AutoMod-szabály úgy maradnak, ahogy vannak; a tartalék szűrő ilyenkor is töröl és emlékeztet);
  * `unlock`: a rangok pingelhetők, és a bot törli az AutoMod-szabályt.

### Szabályok
* Egyszerre egy aktív keresés (a jelentkező nélküli régit az új lecseréli, de csak az új sikeres kiírása után); új keresés 2 percenként indítható
  (a sikertelenül kiírt keresés nem számít bele). A létrehozás zárolt lépés, így a dupla kattintás sem hoz létre két hirdetést.
* Egy játékos egyszerre egy keresésben szerepelhet (kereső vagy jelentkező).
* A „hány társat keresel” alapján telik be a hirdetés (a keresővel együtt lévő haverokat nem kell jelentkeztetni);
  a szobájában ülők gombnyomás nélkül is számítanak (lásd *Hangszobák*).
* A megjegyzésben nem lehet link/meghívó (a hirdetést a bot teszi ki, így a spamszűrő nem látná); az említések semlegesítve vannak.
* Timeout alatt és felfüggesztett fiókkal nem használható.
* A hirdetés alapból 20 percig él (időponttal: az időpont után 45 percig, „ma este” / „később”: 3 óráig), +1 órával
  meghosszabbítható, legfeljebb 18 órára. Újra értesítés: 20 percenként, legfeljebb 3×.
* **Amíg a kereső hangcsatornában ül, a keresés nem jár le** (bármelyik hangcsatorna számít, az AFK-csatorna nem). A kártya
  láblécén ilyenkor a visszaszámlálás helyett ez áll: „amíg a kereső hangcsatornában van, nem jár le”. Ha a kereső kilép, a
  keresésnek legalább **10 perce** marad (egy gyors újracsatlakozás nem zárja le), utána a szokásos módon lejár. Ha a bot a
  kilépést nem látta (pl. újraindítás közben történt), a takarítás ugyanígy 10 percet ad. A 18 órás felső korlát ilyenkor is
  érvényes. A deploy előtt kiírt hirdetések a következő takarításkor (legfeljebb 1 perc) állnak át.
* Aki kilép a szerverről, lekerül a hirdetésről; ha a kereső lép ki, a hirdetés lezárul.

## Adminisztrátoroknak

Ami kell:

* **Rush mód (2026-11-29):** a CS2 3v3 Rush módja rang nélküli csapatkeresés (`MODES.rush`, `ranked: false`): az űrlapon nincs
  rang és keresett rang, a keresés a @Rush rangot pingeli (a csendes-csatorna szabállyal), a kész csapat 3 fős szobát kap. A
  szerveren az **`/admin rush-beallitas`** (főadmin) állítja be egy kattintással, a Premier mintájára (`services/lfgModeSetup.js`):
  @Rush rang a Premier módrang alá, RUSH kategória a Szárnysegéd után a Premier kategória jogaival, benne a keresések csatornája
  (a Premier csatornájának neve, témája, lassítása, jogai) és a „létrehozás” hangszoba; a szobakezelő 3 fős csapatszobákkal
  kezeli (az `app_state` `temp_voice_extra_lobbies` kulcsán, mert a `data/tempVoiceConfigs.fixed.json` zárolja a fájlos
  beállítást); a csapatkereső beállításába (`lfg_config`: `channels.rush`, `modeRoles.rush`) és a bevezető „Játékmódok”
  kérdésébe is felkerül (a rangválasztó ebből dolgozik). Ikon és szín (2026-11-29): a Rush szerver-emojit kap a toronyból
  (`src/assets/lfg/rush-icon-256.png` – az src/ alatt, mert a telepítés csak azt tölti fel; `scripts/render-selfroles-icons.js`), ez látszik a bevezetőben, a rangválasztóban és a
  hirdetéseken (`lfg_config.modeEmojis.rush`); a @Rush rang ikonja (2-es Boost-szinttől) és színe (#d8333f). Premier és
  Szárnysegéd (2026-11-30, a tulajdonos kérése: komolyabb, élesebb, de a CS2 ikonjaitól ne térjen el): ugyanebben a csempében a
  játék Premier-értékelés táblája (lila) és a Szárnysegéd két katonája (sárga; a régi emoji képéből kivágva:
  `assets/emojis/source/wingman-figures.png`); `premier` és `szarnyseged` szerver-emoji lesz belőlük, ezek kerülnek a bevezető
  opcióira, a hirdetésekre (`modeEmojis.premier`, `modeEmojis.szarnyseged`), a rangválasztó panel kategóriáira és a @Premier,
  @Szárnysegéd rang ikonjára (2-es Boost-szinttől; a beállított ikon hash-ét az `lfg_config.modeRoleIcons` jegyzi meg). A régi
  Premier-ikonok (a bevezető Premier-es nevű szerver-emojija és a csapatkereső alkalmazás-emojija) törlődnek, a régi Szárnysegéd-
  emojik maradnak. **Egységes ikonok (2026-12-01, a tulajdonos kérése):** a Versengő és a Faceit is ebbe a csempe-családba került
  (a jel a régi: a Versengő narancs–kék katonája – vektorizálva: `assets/emojis/source/versengo.svg` –, illetve a Faceit narancs
  nyila feketén), `versengo` és `faceit_mod` szerver-emojiként (a régi `CS2` és `faceit` emoji marad, a rangválasztó más kategóriái
  használják); a Szárnysegéd pedig új ikont kapott: két rohamsisakos katona mellképe feketén a sárgán (a pajzsos, apró katonás
  változat kicsiben pixeles volt). Ugyanaznap minden csempe fényesebb lett (fényív, mélyebb alj, éles belső szegély); a Roham
  ikonja is változatszámot kapott (`RUSH_ICON_VERSION`), így az is újra felkerül. Ha egy
  ikon képe megváltozik, a `MODE_ICONS` `version` száma nő: a következő futás újra feltölti a szerver-emojit és a rangikont
  (`lfg_config.modeIconVersions`, `modeRoleIconVersions`), és a bevezetőbe, a hirdetésekre is az új kerül. A végén a 📜┃szabályzat rangválasztó panelje azonnal frissül (`selfRoles.ensurePanel`). Megismételhető: ami megvan, azt nem hozza létre újra; minden lépésről
  jelentés jön. **Roham (2026-11-30):** a tulajdonos a módot Rohamra nevezte át: a bot is így mutatja (`MODES.rush.label`), és
  minden módlistában a Szárnysegéd után áll (a `MODES` sorrendje; a bevezetőben a beállítás teszi a Szárnysegéd-opció után). A
  beállítás a rangot, a kategóriát „Rush” és „Roham” néven is felismeri (a rangot a tárolt `modeRoles.rush` szerint is). Ha
  korábban átnevezés miatt kettőzött példány jött létre, a legkorábbi marad: az újabb Rush/Roham rang törlődik (a bevezető
  opciójával együtt), az újabb kategóriából az üres csatornák és szobák (a szobakezelőből is: `removeExtraLobby`), végül maga a
  kategória, ha kiürült. Amíg nincs beállítva, a `/csapattárs mód: Rush` érthető választ ad (nem nyílik űrlap). Próba: `scripts/lfg-test/mode-setup.js`.

* **Keresés lezárása:** az adminisztrátor a hirdetés **Kezelés** gombjával bármelyik keresést kezelheti és lezárhatja (a
  moderációs jogosultsága alapján).
* **Panel:** kitett panel nincs, és kitenni sem lehet (a keresés a `/csapattárs mód:…` paranccsal indul). Ha egy korábbi verzió
  kitett egyet, a bot induláskor egyszer törli (`lfg_panel:<szerver>` állapot).
* **Csatornák és hangszoba-kategória:** a módok keresési csatornái az `lfgModes.js`-ben vannak; az `app_state` `lfg_config:<szerver>`
  kulcsa (`channels` módonként, `voiceCategoryId`) felülírhatja őket. A privát szobák alapból a hirdetés csatornájának kategóriájába nyílnak.
* **A csapatok privát hangszobái:** az adminisztrátori rangok beléphetnek, és a Discordban kezelhetik őket (átnevezés, limit,
  jogok, áthelyezés, némítás, törlés); lásd fent, a *Hangszobák* résznél. Kód: `lfgRoomPermissions.js`.
* **Hibák:** ha a privát hangszoba nem hozható létre, a bot riasztást küld az adminisztrátoroknak, a konzolba pedig csak valódi
  hiba kerül (a bot jogai: csatornák és szerepkörök kezelése, írás a keresési csatornákba, említés).

## Működés és tárolás
* Kód: `src/services/lfgManager.js` (működés), `lfgViews.js` (privát nézetek: kezelés, megerősítések), `lfgCard.js` (a hirdetés
  kártyája), `rolePingLedger.js` (a hirdetések rangonkénti ping-védelme), `lfgRoleLock.js` (ping-zár), `lfgAutoMod.js` (AutoMod-szabály),
  `teammateSearchRouter.js` és `teammateSearchNotices.js` (tartalék szűrő és emlékeztető), `lfgModes.js` (módok, állapotok, közös
  segédek), `lfgRanks.js` (rangok, tartomány), `lfgTime.js` (időpontok), `lfgText.js` (megjegyzés-szűrés), `lfgRoomPermissions.js` (a privát hangszoba jogai); parancs: `src/commands/csapattars.js`.
* A hirdetések az `lfg_posts` táblában élnek, így újraindítás után is helyesen járnak le; a lezárt sorok 45 napig maradnak. A hirdetés
  részletei (rangtartomány, pingek, időpont, a kereső szobája) a `members_json` oszlopban vannak, ezért az új adatokhoz nem kell
  sémamódosítás.
* **Próbák:** a rendszer helyi próbakörnyezete a `scripts/lfg-test/` mappában van (`node scripts/lfg-test/run-all.js`): hamis szerver, valódi
  kód és SQL, a Discord korlátainak ellenőrzésével; minden csapatkereső-módosítás előtt érdemes lefuttatni.
* A bot csak akkor működik hibátlanul, ha írhat a keresési csatornákba, hozhat létre csatornát és (privát szobához) kezelhet
  szerepköröket, a rangok pedig említhetők, vagy a botnak van „Mindenki és minden rang említése” joga.

## A `/stat` és a Steam-összekötés adatvédelme
* A Steam-fiókot 2026-11-18 óta a `/párosítás` köti össze, Steam-belépéssel (a weboldalon, cs2hun.hu/parositas): a jelszót
  senki nem látja, a Steam csak a SteamID-t igazolja. Ha előtte más kötötte össze magát ugyanezzel a fiókkal (a régi,
  kézzel beírt módon), az a Steammel igazolt gazdánál lesz, a korábbi tag pedig privát üzenetben értesítést kap.
* Az összekötött fiókot mások **alapból nem kérhetik le**. A tag a `/párosítás` panelén (Megosztás bekapcsolása) engedélyezheti,
  hogy `/stat felhasználó:@tag` működjön rá (ilyenkor a Steam-profilja és az azonosítója látszik); ugyanott vissza is vonhatja.
  A weboldalon az 1v1 profilokon a Steam-link ettől függetlenül látszik (2026-12-27, a tulajdonos döntése).
* Az összekötés törlése (`/párosítás` → Törlés) a megosztást is kikapcsolja. Másik Steam-fiókra cseréléskor a megosztás kikapcsol.

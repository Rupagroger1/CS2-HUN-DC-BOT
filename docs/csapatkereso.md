# Csapatkereső

A tagok a `/csapattárs` paranccsal (vagy a panel gombjaival) keresnek csapattársat Premierhez, Versengőhöz,
Szárnysegédhez és Faceithez. A parancs **bárhol használható**, a hirdetést a bot a mód csatornájába írja ki.
Egyetlen parancs van: a többi funkció a parancs gombos menüjében érhető el.

## Játékosoknak

| Parancs | Mit csinál |
| --- | --- |
| `/csapattárs` | Privát menü: a négy módhoz egy-egy gomb az új keresés indításához, **Nyitott keresések** (lista), **A keresésem** (kezelés). A menü megmutatja, módonként hány nyitott keresés van, és a saját keresésed állapotát. |
| `/csapattárs mód:…` | Gyorsút: rögtön az űrlap nyílik meg (hány társat keresel, a rangod, kiket vártok, mikor, megjegyzés). |

* **Nyitott keresések:** a lista játékmódra szűrhető, a „Csak a rangomnak megfelelők” kapcsolóval pedig csak a rangodnak való keresések
  látszanak. A listából közvetlenül jelentkezhetsz.
* **A keresésem:** a saját keresés kezelése (szerkesztés, hangszoba, +1 óra, újra értesítés, jelentkező eltávolítása, lezárás).
* A panelen ugyanezek a gombok megvannak (a lista és a saját keresés privát üzenetben nyílik meg).

### A hirdetés kártyája
Az új hirdetések egy rendezett kártyaként jelennek meg (Components V2, mint a ticket- és hírkártyák):

* **Fejléc:** a mód és „még N játékos kell”, a kereső (egyszer, a rangjával) és a megjegyzés idézetként; jobbra a kereső avatarja.
* **Részletek:** keresett rang (a tartomány két végének emojijával), mikor (időponttal a pontos idő és a visszaszámlálás),
  Faceit-ellenőrzés, hangszoba.
* **Csapat:** létszámsáv (🟩🟩🟩⬛⬛ 3/5) és a jelentkezők rangokkal; a keresővel lévő haverok külön sorban.
* **Gombok:** **Csatlakozom**, **Kilépek**, **Kezelés** (csak a keresőnek / adminisztrátornak). A lezárás, a szerkesztés, a hangszoba,
  a +1 óra, az újra értesítés és a jelentkező eltávolítása a **Kezelés** privát panelén van, így a hirdetés nem zsúfolt.
* **Értesítés:** a kártya fölött egy 🔔 sor említi a keresett rangokat, de csak amíg a keresés nyitott; a kártya frissítései
  (jelentkezés, kilépés, szerkesztés) soha nem pingelnek újra, és a kereső / jelentkezők említése sem küld értesítést.
* **Állapotok:** nyitott (a mód színe), kész (zöld, hangszoba-link gombbal), lezárt / lejárt / lecserélt (szürke, gombok nélkül).

A frissítés előtt kiírt, embedes hirdetések a lejáratukig a régi kinézettel (és gombokkal, köztük a **Lezárom**mal) működnek tovább:
egy már elküldött üzenet nem alakítható át az új kártyává.

### Rangok
A rangok a szerver **Onboarding**-jából jönnek (Premier-értékelés, Versengő rang, Szárnysegéd rang, Faceit-szint), ugyanonnan,
ahonnan a rangválasztó is. A bot felismeri a rangodat a rangjaid alapján, és előre kitölti az űrlapot. Ha a bevezetőben
módosítanak, a csapatkereső is követi (10 percen belül).

* **Értesítés:** a hirdetés **mindig a játékmód rangját pingeli elsőként** (@Premier, @Versengő, @Szárnysegéd, @Faceit), mellé
  rang szerinti keresésnél **legfeljebb két rangot**: a kereső rangját és a keresett tartományból a hozzá legközelebbit
  (azonos távolságnál a magasabbat). „Bármilyen rangnál”, vagy ha a kereső rangját a bot nem ismeri, csak a játékmód rangja kap értesítést.
* **Hasonló rang:** a kereső rangja körül Premiernél ±1 sáv, a többi módnál ±2 rang; ez a „keresett rang” és a jelentkezők
  rangellenőrzésének tartománya.
* **Ping-védelem:** ugyanazt a *rangot* 5 percen belül nem pingeli kétszer (ilyenkor a következő legközelebbi jön helyette; több
  egyidejű keresés sem spamel), a játékmód rangja viszont mindig megkapja a pinget. A kereső megkapja, melyik rang miért maradt
  értesítés nélkül. Az „Újra értesít” a kiírás / az előző értesítés után 5 perccel érhető el.
* **Rangeltérés:** ha a jelentkező rangja a keresett tartományon kívül esik, a bot megerősítést kér (nem tiltja).
* **Faceit:** ha a tag összekötötte a Steam-fiókját (`/stat`), és a FACEIT API be van állítva, a hirdetésen „🔗 Steam-fiók szerint:
  Faceit X. szint · ELO (nem igazolt)” sor látszik. A Steam-összekötés önbevallás (a bot nem tudja ellenőrizni, kié a fiók), ezért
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
  Az `/csapatkereso állapot` mutatja a mód, a rangok és a szabály állapotát.

### Szabályok
* Egyszerre egy aktív keresés (a jelentkező nélküli régit az új lecseréli); új keresés 2 percenként indítható.
* Egy játékos egyszerre egy keresésben szerepelhet (kereső vagy jelentkező).
* A „hány társat keresel” alapján telik be a hirdetés (a keresővel együtt lévő haverokat nem kell jelentkeztetni).
* Betelés után **privát hangszoba** `Csapat · <kereső>` néven nyílik (csak a csapattagoknak belépős, a hirdetés csatornájának
  kategóriájában, a csapat létszámának megfelelő limittel); a kereső korábban is nyithat (Kezelés, 🔊); a később csatlakozók
  automatikusan engedélyt kapnak.
* Ha a privát szoba nem hozható létre (pl. hiányzó bot-jog), a bot **nem** nyit nyilvános szobát: a csapat értesítést kap, az adminisztrátorok
  riasztást, a kereső pedig a Kezelés → Hangszoba nyitása gombbal újra próbálhatja.
* **A hangszoba élettartama** (a bot percenként ellenőriz):
  * Ha még **senki nem lépett be**, a szoba **15 percig** vár. Időpontra szerveződött csapatnál az **időpont után** számít a
    15 perc (legfeljebb 12 órával a szoba létrehozása után). Utána a szoba törlődik, a hirdetésről eltűnik a hivatkozás.
  * Amíg valaki **bent van**, a szoba marad (nincs felső korlát).
  * Ha **mindenki kilépett** belőle, a szoba **3–4 perc múlva** törlődik (a türelmi idő egy gyors újracsatlakozást kibír).
  * Törölt szobát a kereső a **Kezelés → Hangszoba nyitása** gombbal újra megnyithat (a csapat tagjai kapnak belépési jogot).
  * Ha a szobát kézzel törlik, a bot ezt rögzíti, és eltávolítja a hivatkozást a hirdetésről.
* A megjegyzésben nem lehet link/meghívó (a hirdetést a bot teszi ki, így a spamszűrő nem látná); az említések semlegesítve vannak.
* Timeout alatt és felfüggesztett fiókkal nem használható.
* A hirdetés alapból 20 percig él (időponttal: az időpont után 45 percig, „ma este” / „később”: 3 óráig), +1 órával
  meghosszabbítható, legfeljebb 18 órára. Újra értesítés: 20 percenként, legfeljebb 3×.
* Aki kilép a szerverről, lekerül a hirdetésről; ha a kereső lép ki, a hirdetés lezárul.

## Adminisztrátoroknak: `/csapatkereso`

Egyetlen parancs van, a **művelet** választja ki, mit csináljon (a többi mező a művelet kiegészítő adata, nem kötelező):

| Művelet | Mit csinál |
| --- | --- |
| `panel` (+ `csatorna`) | Kiteszi a csapatkereső panelt (rövid útmutató, módonként egy „Keresek” gomb, nyitott keresések, saját keresés; a régi rendszer paneljét és az előző példányt törli). Nem kötelező: a `/csapattárs` parancs panel nélkül is működik. A bot a panelt karbantartja: ha a kinézete változik, induláskor magától kicseréli. |
| `csatorna` (+ `mód`, `csatorna`) | Egy mód keresési csatornája (csatorna nélkül az alapértelmezett). Akár mind a négy mód mehet ugyanabba a csatornába. |
| `hangszoba` (+ `kategória`) | A privát hangszobák kategóriája (nélküle a hirdetés csatornájának kategóriája). |
| `állapot` | Ellenőrzés: csatornák, rangok forrása, jogosultságok (írás, hangszoba-létrehozás, rangok említése). |
| `statisztika` (+ `napok`) | Hány keresés indult, hányból lett csapat, mennyi idő alatt. |
| `lezárás` (+ `azonosító`) | Egy nyitott keresés lezárása (az azonosító a hirdetés láblécében: „Keresés #12”). |

A jogosultság műveletenként állítható (`csapatkereso panel`, `csapatkereso allapot` stb.).

## Működés és tárolás
* Kód: `src/services/lfgManager.js` (működés), `rolePingLedger.js` (a hirdetések rangonkénti ping-védelme), `lfgRoleLock.js` (ping-zár),
  `lfgAutoMod.js` (AutoMod-szabály), `teammateSearchRouter.js` és `teammateSearchNotices.js` (tartalék szűrő és emlékeztető), `lfgCard.js` (a hirdetés és a panel kártyája), `lfgModes.js` (módok, állapotok,
  közös segédek), `lfgRanks.js` (rangok, tartomány), `lfgTime.js` (időpontok), `lfgText.js` (megjegyzés-szűrés);
  parancsok: `src/commands/csapattars.js`, `csapatkereso.js`.
* A hirdetések az `lfg_posts` táblában élnek, így újraindítás után is helyesen járnak le; a lezárt sorok 45 napig maradnak (statisztika).
* A beállítások (csatornák, hangszoba-kategória) az `app_state`-ben vannak (`lfg_config:<szerver>`).
* A bot csak akkor működik hibátlanul, ha írhat a keresési csatornákba, hozhat létre csatornát és (privát szobához) kezelhet
  szerepköröket, a rangok pedig említhetők, vagy a botnak van „Mindenki és minden rang említése” joga. Ezt az `állapot` ellenőrzi.

## A `/stat` és a Steam-összekötés adatvédelme
* A mentett Steam-fiókot (`/stat steam:… mentés:Igen`) mások **alapból nem kérhetik le**. A tag a `/stat megosztás:Igen` paranccsal
  engedélyezheti, hogy `/stat felhasználó:@tag` működjön rá (ilyenkor a Steam-profilja és az azonosítója látszik); `megosztás:Nem` visszavonja.
* A mentés törlése (`/stat törlés:Igen`) a megosztást is kikapcsolja.

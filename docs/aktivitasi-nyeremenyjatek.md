# Aktivitási nyereményjáték

Olyan nyereményjáték („Community Event”), amelyre csak az jelentkezhet, aki a kihirdetés óta elég aktív volt a
szerveren. A sorsolás véletlenszerű, de a jegyek súlyozzák: több pontért és a meghívott, aktív barátokért több jegy jár.
Az első ilyen event nyereménye egy ★ Ursus Knife | Vanilla (felajánlotta: RØNIN).

## Indítás

A `/nyereményjáték` parancs (Támogatók, adminok; más szobát a `csatorna` opcióval csak admin választhat) **`pontküszöb`** opciójával:

```
/nyereményjáték nyeremény: Ursus Knife | Vanilla  időtartam: 1 hét  pontküszöb: 100  kép: <a hirdetés képe>
```

Az időtartam a kihirdetés pillanatától számít (pl. szombat 18:00 → a következő szombat 18:00). Ha a `pontküszöb` üres,
a nyereményjáték a régi módon működik, feltétel nélkül.

## Szabályok

| | |
| --- | --- |
| **Pont** | 1 üzenet = 1 pont, 3 perc voice = 1 pont, csak a kihirdetés után gyűjtött számít |
| **Érvényes üzenet** | az XP szabályai szerint: legalább 8 karakter, 10 percen belül nem ismétlés, 20 mp-enként csak egy számít; a válasz-üzenet (reply) is |
| **Érvényes voice** | ami XP-t ér: nem némítva, nem egyedül, nem az AFK-szobában |
| **Jelentkezés** | a gomb csak az elért ponttal vesz fel; addig privát üzenetben megmutatja az állást (hány pont van meg, mennyi hiányzik, meddig lehet gyűjteni) |
| **Jegyek** | a küszöb 1× = 1 jegy, 2× = 2 jegy, 3× vagy több = 3 jegy (a sorsoláskori pont számít) |
| **Meghívás** | aki már bent van, minden érvényes meghívottjáért +1 jegyet kap, legfeljebb +2-t (így legfeljebb 5 jegy) |
| **Érvényes meghívott** | az event alatt lépett be a meghívó linkjén, még a szerveren van, a fiókja a belépésekor legalább 30 napos, új tag (korábban nem volt a szerveren és nem voice-ozott), és ő maga is legalább 20 pontot gyűjtött |
| **Fiók** | legalább 30 napos Discord-fiók (a friss, kamu fiókok ellen) |
| **Sorsolás** | a jegyek arányában; aki közben kilépett a szerverről, kimarad |

A poszton látszik a feltétel és az, hogy hányan vannak már bent. A végén a bot kihirdeti a nyertest (a jogosultak és a
jegyek számával), a #log-ba pedig a nyertes állása is bekerül (pont, üzenet, voice, jegy).

## /event [tag]

Kártya, mindenkinek látható (a tagok lássák egymás állását), a /rank és az /invites kártyák stílusában
(`src/services/eventCard.js`). Mint a többi kártyás parancs, a #bot-parancsok szobában fut; a `tag` opcióval más állása is
megnézhető.

- Fejléc: COMMUNITY EVENT, a nyeremény, a sorsolás ideje és a hátralévő idő, a kés képe (`src/assets/event/ursus-knife-card.png`).
- A tag: avatar (a /boltban vett kerettel, fénnyel), név, állapot (bent a sorsolásban / jelentkezhet / még gyűjt / túl friss
  fiók), helyezés a pontgyűjtők között (csak a szerveren lévő tagok közül, mint a /event-toplistán), a pontszám.
- Haladássáv 0-tól 300 pontig (100: jelentkezés, 200: 2 jegy, 300: 3 jegy) és a következő cél.
- Csempék: üzenet-pont, voice (idő és pont), érvényes meghívottak, jegyek (pontokért + meghívásért).
- Lábléc: hányan vannak bent, hány jegy van összesen, és a tag esélye.
- A kártya alatt a nyereményjáték gombja (bárki megnyomhatja: a saját állását látja privátban, és ha megvan a pontja,
  bekerül) és a posztra mutató gomb. Ha a kép nem készül el, egy embed mutatja ugyanezt.

## Event toplista: /toplista kategória:Event toplista, és az /event „Toplista” gombja

2026-11-18-ig önálló /event-toplista parancs volt (a parancsok szűrésekor beolvadt). A /toplista Event kategóriája
nyilvános kártyát küld (oldal opcióval); az /event kártya alatti Toplista gombra a kattintó privátban kapja, a saját
oldalánál.

A pontgyűjtők rangsora egy nyilvános kártyán (`src/services/eventLeaderboardCard.js`), hogy feltűnjön: sokaknak megvan a
pontja, de nem jelentkeztek, mert nem tudnak a gombról. Mint a /event, a #bot-parancsok szobában fut.

- A kártya 2026-11-18 óta (a tulajdonos kérésére) ugyanaz, mint a /toplista többi kategóriájáé: „Event toplista” cím
  és oldalszám (`leaderboardCard.renderRankedListCard`).
- Oldalanként 10 tag, két oszlopban: helyezés, avatar (kerettel, fénnyel), név, pont, és az állapot: „Bent · N jegy”
  (zöld), „Jelentkezhet!” (narancs), „Még X pont kell”, „Túl friss fiók”. Az egyenlő pontúak ugyanazt a helyezést kapják.
- A kártya fölött egy rövid szöveg: a nyeremény, a sorsolás ideje, hányan vannak bent és hány jegy van, kiemelve **hány
  tagnak van meg a pontja úgy, hogy még nincs bent**, és a kiadó helyezése és teendője (pl. „jelentkezz a lenti
  gombbal!”).
- Gombok: Jelentkezés / állásom (a nyereményjátéké, bárki megnyomhatja), a posztra mutató gomb, és 2 percig a lapozás
  (Előző, Következő, Az én helyem) a kiadónak; másnak a lapozó egy privát útbaigazítást ad. Utána a lapozó eltűnik, a
  jelentkezés gombja marad. Ha a kép nem készül el, egy embed mutatja ugyanezt.
- Csak a szerveren lévő, valódi tagok szerepelnek (a kilépettek a sorsoláson úgyis kimaradnak), és a helyezés ugyanaz,
  mint a /event kártyáján (`src/services/eventLeaderboard.js`). A pontok legfeljebb egy percesek.
- A nyereményjáték posztján a feltétel alatt: „Az állásod és a toplista: /event (vagy /toplista → Event toplista)”.

## Jelentkezési emlékeztető (privát üzenet)

Aki összegyűjtötte a jelentkezéshez kellő pontot, de még nem jelentkezett, egyszer privát üzenetet kap a bottól
(`src/services/eventJoinReminder.js`): hány pontja van, hogy még nincs bent, hány jegy járna, mikor a sorsolás, és egy
linkgomb a nyereményjáték posztjára, ahol a „Jelentkezés / állásom” gombbal bekerül.

- 2 percenként fut; egy körben legfeljebb 5 üzenet, köztük 2 mp szünettel (a bot ne tűnjön tömeges üzenetküldőnek). A
  bekapcsoláskor már jogosultak (a „hátralék”) így kb. fél óra alatt megkapják, a legtöbb ponttal kezdve.
- Éjfél és reggel 8 között (budapesti idő) nem küld; a reggeli kör pótolja.
- Csak a szerveren lévő, nem bot, elég régi fiókú tag kap, aki még nincs bent; közvetlenül küldés előtt újra ellenőrzi a
  pontot és a jelentkezést.
- Eventenként egyszer: a nyilvántartás az event állapotában van (`joinReminders` a `giveaway_activity:<id>` kulcsban),
  így újraindítás után sem megy ki újra. Zárt privát üzenetnél, és ha a Discord szerint nincs közös szerverük (pl. a tag
  közben kilépett), is megjegyzi: nem próbálja újra, és a sorban utána következőket sem tartja fel. Hálózati hibánál a
  következő kör újrapróbálja.
- Az üzenetben nincs jelentkezés gomb, csak link a posztra: a bot csak a saját szerveréről fogad gombnyomást
  (`RESTRICT_GUILD_ID`), a privát üzenetben nyomott gombot elutasítaná.
- Körönként egy sor a #log-ba: „Event-emlékeztető kiküldve” (kik kapták meg, kinek zárt vagy nem elérhető a privát
  üzenete).

## Utolsó hívás (megvan a pontja, de még nincs bent)

A sorsolás előtti felhívás azoknak, akik összegyűjtötték a jelentkezéshez kellő pontot, de nem nyomták meg a gombot
(`src/services/eventLastCall.js`, a kép: `src/services/eventLastCallCard.js`). A futó event friss állásából készül. A
nyeremény felajánlói (felhasználónév: `k0py_`, `ronin_002`) szándékosan nem jelentkeztek, ők nem szerepelnek benne
(`EXCLUDED_USERNAMES`).

- Senkit nem pingel (a tulajdonos maga pingel).
- A kép az event-toplista stílusában: fejléc „COMMUNITY EVENT · UTOLSÓ HÍVÁS” felirattal, nagy narancs számmal hány tagnak
  van meg a pontja úgy, hogy még nincs bent, mellette „Holnap 17:56-kor sorsolás – jelentkezz most!” (budapesti idő
  szerint „Ma” / „Holnap”, messzebb a dátum). Alatta ezek a tagok a legtöbb ponttal kezdve (legfeljebb 20, két oszlopban),
  a toplista-helyezésükkel és a pontjukkal; ha többen vannak, a láblécben „+N további tag”.
- A szöveg csak a cím („Holnap sorsolás! Megvan a pontod, de még nem vagy bent?”) és hogy hány tagnak van meg a pontja,
  és hogy a gombot is meg kell nyomni. A teendő, a sorsolás ideje, a jegyek és a névlista a tulajdonos kérésére kimaradt.
- Gombok: Jelentkezés / állásom (a nyereményjátéké, bárki megnyomhatja: aki jogosult, bekerül) és a posztra mutató gomb.
  Ha a kép nem készül el, kép nélkül megy ki.
- A bot telepítés után egyszer, előnézetként kiküldi a config szobába (#1112092321673121792). Hogy kiment, az app_state
  `event_last_call_preview:<változat>` kulcsa jegyzi (most `ursus-2`). Ha induláskor nem fut event, azt is feljegyzi, így egy későbbi eventnél sem küldi ki magától.
- `/admin teszt event-utolsó-hívás [csatorna]`: előnézet csak neked, vagy kiküldés a megadott szobába (a friss állással,
  ping nélkül).

## A felhívás

A kés bannere: `src/assets/event/community-event-banner.png`, 4K (3840×1500), veszteségmentes PNG, a felirat csak
„COMMUNITY EVENT”. A `node scripts/render-banner.js ursus` készíti az `assets/event/ursus-knife-vanilla-4x.png` képből:
ez a Steam 512×384-es kés-képének 4×-es, EDSR mesterséges intelligenciás felnagyítással (OpenCV dnn_superres, EDSR_x4
modell) készült és enyhén élesített változata, mert nagyobb eredeti kép nincs (a Steam nagyobb mérete csak körbetölti).
A kést a banner nem világosítja: a Discord világosabban mutatja a képet, és egy korábbi fényes csík ott kiégette a
pengét. A `src/` alá kerül, mert a telepítés csak azt viszi fel a szerverre. A felhívás szövege:
`src/services/eventAnnouncement.js`.

- A bot telepítés után egyszer, előnézetként kiküldi a config szobába (#1112092321673121792). Hogy kiment, az app_state
  `event_announcement_preview:<változat>` kulcsa jegyzi (most `ursus-2`), így újraindításkor nem megy ki újra; ha a
  felhívás változik, a változat emelésével a javított előnézet is kimegy egyszer.
- `/admin teszt event-felhívás [csatorna]`: előnézet csak neked, vagy kiküldés a megadott szobába. Ha már fut az event,
  a kártyán a sorsolás ideje és a nyereményjáték posztjára mutató gomb is ott van, ezért élesben az event elindítása
  után érdemes kiküldeni.

## Adminoknak

- `/admin nyereményjáték jelentkezők`: minden jelentkező pontja és jegye (a meghívásért járókkal együtt; futó játéknál
  az élő, lezártnál a sorsoláskori állás), a teljes lista TXT-ben a meghívottak számával.
- `/admin nyereményjáték újrasorsolás`: a jegyek szerint sorsol újra, a korábbi nyertes és a kilépettek nélkül.
- `/admin nyereményjáték befejezés`: azonnali lezárás és sorsolás.
- **Törlés:** ha egy futó nyereményjáték (bármelyik, nem csak az aktivitási) posztját törlöd, a bot azonnal visszavonja:
  nincs sorsolás és kihirdetés, az időzítők és a pontszámlálás leállnak, a `/event` sem mutatja, a #log-ba
  „Nyereményjáték törölve” kerül, az állapota `cancelled` (a listákban „🗑️ törölve”). Ha a poszt a bot leállása alatt
  tűnt el, induláskor a poszt frissítése veszi észre („ismeretlen üzenet”), és ugyanígy visszavonja; jogosultsági vagy
  hálózati hibánál nem.

## Működés

- `src/services/activityGiveaway.js`: a pontszámítás, a jelentkezési feltétel és a súlyozott sorsolás.
- Az üzeneteket a bot memóriában számolja, és percenként (meg leállításkor) menti; egy váratlan újraindítás legfeljebb az
  utolsó perc üzeneteit veszítheti el. A voice-pontok a `user_stats.voice_seconds` növekedéséből jönnek: a kihirdetéskor
  a bot mindenki állását elmenti, és a különbség számít.
- A meghívottakat az `invite_members` táblából olvassa (az inviteTracker írja, kilépéskor törli), a visszatérő tagot a
  `member_lifecycle` és a kihirdetéskori voice-állás alapján ismeri fel; a fiók korát a Discord-azonosítóból számolja.
- Minden az `app_state` táblában van (`giveaway_activity:<id>`, `giveaway_activity_base:<id>`), az adatbázis szerkezete
  nem változott.
- Ha az adatbázis nem érhető el, a gomb hibát jelez, és senkit nem vesz fel ellenőrzés nélkül.

## Próba

```
node scripts/giveaway-test/activity.js             # a teljes forgatókönyv kamu szerveren (a CI is futtatja)
SHOW_TEXTS=1 node scripts/giveaway-test/activity.js # a poszt és a válaszok szövegével
```

Ellenőrzi: indítás, a poszt és a #log, pont nélküli kattintás, az üzenetszabályok (rövid, ismételt, túl gyors, reply,
@everyone, rendszer- és botüzenet), voice- és vegyes pontok, fiatal fiók, ismételt kattintás, újraindítás utáni folytatás,
adatbázis-hiba, jegyek, a vége utáni üzenet, kilépett jelentkező, lezárás és kihirdetés, újrasorsolás, jelentkezőlista,
a súlyozás aránya (6000 sorsolással), és hogy a feltétel nélküli nyereményjáték változatlanul működik. A meghívásoknál:
érvényes meghívott üzenettel és voice-szal, kevés pont, friss fiók, visszatérő tag, az event előtt belépett, a +2-es
plafon, kilépett meghívott, és hogy pont nélkül a meghívás nem ad jegyet. A /event minden állapota (bent van, pont
nélkül, fiatal fiók, jelentkezhet → a gombjával be is kerül, nincs event), az event-toplista (sorrend és azonos
helyezés, a kilépett pontgyűjtő kimarad, állapotok és jegyek, a „még nincs bent” számláló, a kiadó helye, a /event-tel
egyező helyezés, lapozás, más nem lapozhat, Az én helyem, a toplista gombjával jelentkezés, embed-tartalék, túl nagy
oldalszám, a lapozó lejárta, nincs event; `CARD_PREVIEW_DIR=<mappa>` a kártyák képét is kimenti), a jelentkezési
emlékeztető (éjszakai csend, az üzenet szövege és linkgombja, körönként legfeljebb 5, a legtöbb ponttal kezdve, zárt
privát üzenet, nincs közös szerver (nem állítja meg a kört), a bent lévő, a friss fiókú és a kilépett tag nem kap,
mindenki csak egyszer, #log, mentés, újraindítás után sem újra, az időzítő), a felhívás (egyszer a config szobába, képpel,
event közben dátummal és gombbal, event nélkül anélkül) és az /admin teszt event-felhívás előnézete és kiküldése. Az utolsó
hívás: egyszer a config szobába, ping nélkül, képpel (a még nem jelentkezettek a legtöbb ponttal kezdve, a toplista
helyezésével; a felajánlók, a bent lévők és a friss fiókúak nincsenek rajta), a rövid szöveg (a teendő, a sorsolás, a
jegyek, a névlista és az @everyone nélkül), a gombjával jelentkezés, újraindítás után sem újra, a „Ma” / „Holnap” cím, a
„mindenki bent van” változat, az /admin teszt event-utolsó-hívás előnézete és kiküldése ping nélkül, és event nélkül nem
küld (később sem magától). A
poszt törlése: visszavonás, más üzenet törlése nem érinti, ismételt esemény, #log, leálló számlálás, /event, régi gomb,
admin lezárás, a lejárat után sincs sorsolás, feltétel nélküli nyereményjáték, és a leállás alatt törölt poszt.

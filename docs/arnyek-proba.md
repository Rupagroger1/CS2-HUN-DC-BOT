# Az árnyék

A tulajdonos kérése (2026-12-22): „Jöhet az árnyék-próba”. Páratlan létszámnál eddig a játék botja volt az ellenfél. Az
árnyék ugyanaz a bot, de a játékos egy valódi, ugyanabban az arénában lejátszott párbajának felvételét játssza: ugyanott
indul, ugyanazt a kört kapja, és úgy megy, ahogy a játékos ment. Ha meglátja az ellenfelét, a játékos mért reakcióidejével
fordul rá, és oda lő, ahová a játékos szokott.

A zárt próba kérdése az volt, botnak érződik-e. A tulajdonos válasza 22 árnyék-párbaj után (2026-12-22): „Nem érződött
botnak, szerintem ez rendben van”, és utána: „Árnyék mindenkinek”.

## Kinek és mikortól

- **2026. december 27., 0 órától mindenkinek**, magától (`CS2HUN.json`, `Arena.ShadowsFrom`). A verseny december 26-án
  23:59-ig tart, addig senkinek. Üres érték: senkinek, csak a root admin zárt próbája marad.
- Mindenki a **saját** árnyéka ellen játszik, és csak akkor, ha bot jutna neki (páratlan létszám). Aki új, annak előbb sima
  bot jön, amíg nincs felvétele.
- Aki nem kéri: `!arnyek`. A felvételei törlődnek, és sima bot jön; újra beírva visszakapcsol. A szerver újraindításáig marad
  meg.
- A párbaj kártyáján „BOT” helyett „ÁRNYÉK” áll, a bot neve „<név> árnyéka”. A chat csak az első alkalommal írja le, mi ez.

## Parancsok

| Parancs | Ki | Mit csinál |
| --- | --- | --- |
| `!arnyek` | bárki | a saját árnyéka ki- és bekapcsolása |
| `!arnyek` a `ShadowsFrom` előtt | root admin | zárt próba magának, párbajonkénti naplósorral |
| `!arnyek rossz` | root admin | az utolsó árnyék-párbaj megjelölése a naplóban (botnak érződött) |
| `!arnyek ki`, `!arnyek be` | root admin | az egész kikapcsolása mindenkinél a szerver újraindításáig, és vissza |

## Szabályok

- Amíg nem jár mindenkinek, és senki nem próbálja, a figyelő sem fut.
- A felvételek csak a memóriában vannak, a kilépésig: pályánként, arénánként és oldalanként a legutóbbi 3, összesen legfeljebb
  48, és legfeljebb 5 percnyi (kb. 1 MB); játékosonként a legutóbbi 3 pályáé. Adatbázisba és fájlba semmi nem kerül.
- Egyszerre legfeljebb 8 párbajt veszünk fel (12-t, ha a játékosnak még alig van felvétele). Akiről már 12 felvétel van legalább
  4 arénából, annak csak minden negyedik párbaját.
- Amíg 4-nél kevesebb arénából van felvétel, két árnyék-párbaj között egy sima jön, utána minden ötödik sima.
- A bot elleni párbaj eddig sem számított az ELO-ba és a statisztikába; az árnyék is bot, így ez nem változik.
- Nem lesz felvétel a túl rövid (1,5 mp alatti) párbajból, abból, amelyikben a játékos alig mozgott, és abból sem, amelyikben
  áthelyezték.
- Az árnyék csak azt veszi észre, amire rálát és ami a látómezejében van, vagy ha eltalálják. 0,2 mp-nél gyorsabban nem lő.
- Kevés mért adatnál egy közepes játékos értékeivel lő. Késes körben a játék botja támad.

## Hogyan működik

| Fájl (`game-server/plugin/CS2HUN/Arena/`) | Feladata |
| --- | --- |
| `ShadowRecording.cs` | felvétel, a reakcióidő, a lövések és a tűzharcok kimérése, a felvételek tárolása |
| `ShadowPilot.cs` | mit tegyen az árnyék ebben a képkockában: követés, reakció, harc, keresés |
| `Shadow.cs` | olvasás a játékból, írás a botba, parancsok, napló, önellenőrzés |

Az első kettő nem függ a játéktól: `scripts/arena-core-test` (`ShadowScenarios.cs`) egy kamu mozgásmotorral próbálja ki.

Az árnyékot nem helyezzük át: minden képkocka elején akkora sebességet kap, amekkorával a következő felvett helyre ér, és a
játék saját mozgása viszi. Így nem megy át a falon, és az ellenfél gépén is folyamatos. Külső bővítmény nem kell hozzá.

Létrán ez nem elég: ott a játék csak a mozgásgombokból és a nézésből számol. A tulajdonos próbáján az árnyék ezért megállt egy
létrán (átlag 23 egység eltérés). Azóta a felvétel a mozgásgombokat is tárolja, és az árnyék a létrán azokat nyomja; ha így is
14 egységnél jobban eltér, elengedi a létrát, és a felvétel íve szerint megy tovább.

A bot nézését nem elég a testén átírni: a játék botja minden képkockában a saját mezőiből (merre néz előre, melyik pontra
néz) újraszámolja, mielőtt lépne és lőne. Az első önellenőrzésen (2026-12-22) emiatt átlagosan 50–160 fokkal máshová nézett.
Ezért a plugin ezeket a mezőket is írja, a test nézését pedig a képkocka végén is: a bot a következő parancsát abból indítja.
A mérések a szerveren, két bottal (2026-12-22):

| Mód | Nézés-eltérés átlag / lövéskor | Eredmény |
| --- | --- | --- |
| csak a test nézése, a képkocka elején | 50–160 fok / – | rossz irányba néz |
| a bot mezői is, a képkocka elején | 60 fok / 17 fok | rossz irányba néz |
| a bot mezői is, a képkocka végén is | 0,9 fok / 0,4 fok | **ez az alap**, 50 lövésből 19 talált |

A mozgás mindegyiknél jó volt (jellemzően 0,1–0,2 egység eltérés, ugrás nélkül, 64-es tick). Kikerült az áthelyező hívás (megdöntötte a
testet) és az elaltatott bot (nem mozdult).

## Ha valami nem jó

- Gyors kikapcsolás mindenkinél: `!arnyek ki` (root admin). Végleg: a `ShadowsFrom` üresre állítása.
- Hiba esetén azt a párbajt a sima bot játssza tovább; 3 hiba után annál a játékosnál, 10 után mindenkinél magától kikapcsol.
- Mindenkinél kikapcsol akkor is, ha 6 mp-en át képkockánként átlagosan 1,5 ms-nál többet visz el (egy képkocka 15,6 ms).
- Ha arrébb lökik vagy elakad, és a felvétel következő 2,5 mp-ében van hozzá közeli hely, onnan folytatja.
- Ha az árnyék 48 egységnél messzebb kerül a felvételtől (elállták az útját), a játék botja veszi át.
- Ha a ravaszhúzásra nem megy el lövés, a plugin a következő lövési módra vált, és ezt a naplóba írja.

## Mérés

- `shadow-test` művelet („Game server (Cybrancee)” munkafolyamat, `value`: percek, pl. `5`): üres szerveren két bot párbajozik,
  az egyik a másik árnyéka. A végén egy összesítő sor. Több bottal (pl. `5x16`: 5 perc, 16 bot) a terhelést is méri: mindenkit
  felvesz, mint élesben.
- `console` művelet, „Árnyék-próba” rész: félóránként és pályaváltáskor egy összesítő sor; a zárt próbánál és a kétbotos
  önellenőrzésnél a felvételek és a párbajok sorai is. Név és SteamID nincs bennük.

Mit jelentenek a számok egy párbaj sorában:

- **eltérés**: hány egységre volt az árnyék a felvételtől (egy játékos 32 egység széles);
- **nézés-eltérés**: hány fokkal nézett máshová, mint kértük (0 körül jó; a **lövéskor** mért a legfontosabb);
- **sebesség-eltérés**: a kért és a valódi sebesség különbsége (a talaj súrlódása miatt 10–20 a szokásos);
- **ugrás**: hány képkockában nem simította az ellenfél gépe a mozgását (0 a jó);
- **ravasz**, **lövés**, **találat**: ha van ravasz, de nincs lövés, az a lövési mód nem működik;
- **létrán**: hány képkockát töltött létrán, ott mennyi volt a legnagyobb eltérés, és hányszor kellett elengednie a létrát;
- **a játék botja**: mennyi ideig vezette a játék botja, és miért.

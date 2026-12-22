# Árnyék-próba

A tulajdonos kérése (2026-12-22): „Jöhet az árnyék-próba”. Páratlan létszámnál eddig a játék botja volt az ellenfél. Az
árnyék ugyanaz a bot, de egy valódi, ugyanabban az arénában lejátszott párbaj felvételét játssza: ugyanott indul, ugyanazt a
kört kapja, és úgy megy, ahogy a játékos ment. Ha meglátja az ellenfelét, a játékos mért reakcióidejével fordul rá, és oda lő,
ahová a játékos szokott.

Ez zárt próba. A kérdés, amit eldönt: botnak érződik-e. A tulajdonos válasza 22 árnyék-párbaj után (2026-12-22): „Nem
érződött botnak, szerintem ez rendben van”. Hogy mások is kapjanak-e árnyékot, az külön döntés; addig csak a root admin
kapcsolhatja be, magának.

## Kipróbálás

1. `!arnyek` a chatbe (root admin). Innentől a plugin felveszi a párbajaidat.
2. Játssz legalább egy párbajt, bárki vagy a bot ellen. Az első használható felvételnél üzenet jön.
3. A következő bot elleni párbajod már a saját árnyékod ellen megy; a neve „<neved> árnyéka”, a párbaj kártyáján pedig
   „BOT” helyett „ÁRNYÉK” áll. A chatbe párbajonként nem ír semmit; hogy melyik felvétel volt, a naplóban van.
   Amíg 4-nél kevesebb arénából van felvétel, minden második bot elleni párbaj sima (abból is új felvétel lesz), utána
   minden ötödik.
4. Ha egy párbaj botnak érződött: `!arnyek rossz`. Ez a naplóban megjelöli az utolsót.
5. Vége: `!arnyek` még egyszer, vagy lépj ki. A felvételek törlődnek.

## Szabályok

- Csak annak a párbajaira hat, aki bekapcsolta. Amíg senki nem kapcsolta be, a figyelő sem fut.
- A felvételek csak a memóriában vannak, pályánként: arénánként és oldalanként a legutóbbi 3, összesen legfeljebb 48.
  Adatbázisba és fájlba semmi nem kerül.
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

- Hiba esetén azt a párbajt a sima bot játssza tovább; 3 hiba után a próba magától kikapcsol.
- Akkor is kikapcsol, ha képkockánként átlagosan 1,5 ms-nál többet visz el (egy képkocka 15,6 ms).
- Ha arrébb lökik vagy elakad, és a felvétel következő 2,5 mp-ében van hozzá közeli hely, onnan folytatja.
- Ha az árnyék 48 egységnél messzebb kerül a felvételtől (elállták az útját), a játék botja veszi át.
- Ha a ravaszhúzásra nem megy el lövés, a plugin a következő lövési módra vált, és ezt a naplóba írja.

## Mérés

- `shadow-test` művelet („Game server (Cybrancee)” munkafolyamat, `value`: percek): üres szerveren két bot párbajozik, az egyik a
  másik árnyéka. A végén egy összesítő sor.
- `console` művelet, „Árnyék-próba” rész: a felvételek és az árnyék-párbajok sorai. Név és SteamID nincs bennük.

Mit jelentenek a számok egy párbaj sorában:

- **eltérés**: hány egységre volt az árnyék a felvételtől (egy játékos 32 egység széles);
- **nézés-eltérés**: hány fokkal nézett máshová, mint kértük (0 körül jó; a **lövéskor** mért a legfontosabb);
- **sebesség-eltérés**: a kért és a valódi sebesség különbsége (a talaj súrlódása miatt 10–20 a szokásos);
- **ugrás**: hány képkockában nem simította az ellenfél gépe a mozgását (0 a jó);
- **ravasz**, **lövés**, **találat**: ha van ravasz, de nincs lövés, az a lövési mód nem működik;
- **a játék botja**: mennyi ideig vezette a játék botja, és miért.

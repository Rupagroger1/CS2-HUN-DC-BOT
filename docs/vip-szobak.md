# VIP hangszobák

2026-12-03-án átírva (a tulajdonos kérése: „fullba átnézni és fejleszteni”). Kód: `src/tempVoiceVip.js` (szabályok,
vezérlőpult), `src/tempVoiceManager.js` (szobák létrehozása, törlése, nyilvántartás). Próba: `node scripts/tempvoice-test/vip.js`.

## Mi volt a baj

* **VIP-rang nélkül is lehetett szobát nyitni.** A bot semmit nem ellenőrzött, csak a „létrehozás” lobbi Discord-jogára
  hagyatkozott: akit valaki beáthelyezett, vagy ha a lobbi joga elállítódott, az is kapott szobát.
* **Újraindítás (minden telepítés) után a bot elfelejtette a szobákat:** a tulajdonos elveszett („csak a tulajdonos
  módosíthat”), az átnevezett szobákat pedig nem ismerte fel, így azok nem is törlődtek.
* **A zárás nem zárt:** csak az @everyone-t tiltotta, a VIP-rang engedélye felülírta, így minden VIP bejutott.
* Bármilyen rangot (akár @everyone-t) be lehetett engedni, a tulajdonjogot nem VIP-nek is át lehetett adni, és egy
  kiürült szobát a következő VIP az előző tulajdonos beállításaival (beengedettjeivel) kaphatott meg.

## Hogyan működik most

* **VIP-zár:** VIP-szobát csak VIP-rangú tag (`VIP_ROLE_ID`) vagy admin nyithat. Aki nem az, azt a bot kiteszi a lobbiból,
  privátban megírja, miért (10 percenként legfeljebb egyszer), és a naplóba „💎 VIP szoba elutasítva” kártya kerül.
  Indításkor a bot figyelmeztet, ha a lobbiba a Discord-jogok szerint bárki beléphet (érdemes a lobbinál az @everyone
  csatlakozását tiltani, a VIP-rangét engedni).
* **Jogok:** a szoba jogai mindig a kategória jogaiból és a szoba állapotából számolódnak, egyetlen írással. Minden VIP-szoba
  újonnan nyílik (nincs „újrahasznosítás”).
* **Vezérlőpult** (a szoba csevegőjében, gombokkal, mindig az aktuális állapottal): Átnevezés, Létszám, Bezárás / Megnyitás,
  Elrejtés / Felfedés, Beengedés, Kitiltás, Kirúgás, Lista szerkesztése, Átadás, Alaphelyzet.
  * A zárás és az elrejtés az @everyone-ra és a VIP-rangra is vonatkozik; a beengedettek (VIP-rang nélkül is) bejöhetnek.
  * Beengedni, kitiltani csak tagot lehet (legfeljebb 25-öt); a kitiltott bent lévőt a bot kiteszi. Adminokat nem lehet kitiltani.
  * Átnevezés: legfeljebb 40 karakter, link, meghívó, @everyone nélkül; a „VIP <szám>” nevek foglaltak. A Discord 10 percenként
    csak kétszer enged átnevezni: ilyenkor a bot szól, hogy a név pár perc múlva jelenik meg.
  * A régi (lenyíló menüs) panel gombjaira a bot új panelt küld.
* **Tulajdonjog:** csak VIP-nek (vagy adminnak) adható át. Ha a tulajdonos kilép, vagy elveszti a VIP-rangot, a szobában lévő
  másik VIP kapja meg (a szobában értesítés megy róla). Lejárt VIP nem kezelheti a szobát.
* **Megjegyzett beállítások:** a név, a létszám, a zárás, a rejtés és a listák tulajdonosonként mentődnek
  (`temp_voice_owner_prefs`, 2-es formátum; a régi formátum automatikusan átalakul, a rangok kimaradnak). A következő szoba
  már így nyílik. Ha egy listán lévő tag azóta kilépett és emiatt a létrehozás hibás, a bot listák nélkül nyitja meg.
* **Nyilvántartás:** a szobák (tulajdonos, szám, állapot, panel) az `app_state` `temp_voice_rooms` kulcsán is megvannak, így
  újraindítás után is a bot kezelésében maradnak; az üresek hamarosan törlődnek. Az átírás előtt nyitott, átnevezett
  szobákat a bot nem ismeri: ha maradt ilyen üres szoba a VIP-kategóriában, kézzel kell törölni.

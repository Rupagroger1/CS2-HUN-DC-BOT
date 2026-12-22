# Gazdasági próbák

A pénzt mozgató parancsok automatikus próbái a `scripts/economy-test/` mappában vannak. A **valódi** parancsokat és
a **valódi** gazdasági SQL-t futtatják, egy kamu Discord-szerveren, memóriában futó adatbázissal és virtuális órával.
Discord-token, éles adatbázis vagy internet nem kell hozzájuk, és a `data/` mappába sem írnak. A parancsok – mint
élesben – a közös válaszkezelőn (`src/services/interactionReplies.js`) át kapják az interakciót, így az is kiderül, ha
egy privátnak szánt válasz nyilvánosan jelenne meg.

```
npm ci                                   # ha még nincs node_modules
node scripts/economy-test/run-all.js     # minden próba (kb. 5 másodperc)
node scripts/economy-test/blackjack.js   # egy parancs próbái, részletes PASS/FAIL listával
```

A GitHub Actions **Tesztek** munkafolyamata minden, az `audit` ágba nyitott PR-on lefuttatja őket. Ha egy próba hibás,
a PR piros lesz, még mielőtt a módosítás élesbe kerülne.

## Mit ellenőriznek

| Fájl | Parancs | Főbb esetek |
| --- | --- | --- |
| `blackjack.js` | `/blackjack` | 120 kör a bot ellen (osztással, duplázással, természetes 21-gyel), 40 kör ugyanazon az asztalon az **Újra** gombbal (tétfelezéssel/-duplázással), Újra fedezet nélkül, duplázás osztás után, dupla kattintás, maximális tét, lejárat (automatikus megállás), utolsó pillanatban nyomott gomb, lassú adatbázis, kifizetési hiba, Tipp és Szabályok (pénzt nem mozgat, az alapstratégia ismert helyzetei), idegen kattintás, a kép nem rajzolható (szöveges tartalék), a valódi asztal-rajzoló minden állapotban; párbaj: 40 játék pénzmegmaradása, elutasítás, lejárat, fedezethiány. Az állapotot a kép alt-szövegéből olvassa |
| `slot.js` | `/nyerőgép` | 80 pörgetés pontos elszámolása, dupla kattintás, tét felezése/duplázása, két gép egyszerre, az első kép nem küldhető el, kifizetési hiba újrapróbálással, törölt üzenet, rajzolási hiba, tétlenség |
| `mines.js` | `/aknamező` | 60 kör pontos elszámolása (kiszállás és C4, 1–24 bombával), dupla kattintás (egy mező egyszer nyílik, a Kiszállás egyszer fizet), lejárat (lépés nélkül visszajár a tét, lépés után a bot kiszáll a nyereménnyel), idegen kattintás, egyszerre egy játék, Újra (fedezet nélkül is), Véletlen mező, a legnagyobb szorzónál automatikus kiszállás, kifizetési hiba, Discord-hiba, a szorzó matematikája (minden pillanatban 96% a várható visszatérítés), a valódi rajzoló minden állapotban. Az állapotot a kép alt-szövegéből olvassa |
| `crash.js` | `/crash` | 40 kör pontos elszámolása (kiszállás gombbal a lezuhanás előtt és után), automatikus kiszállás (pontosan a megadott szorzóval, vagy veszteség, ha előtte lezuhan), azonnali lezuhanás (a gomb a visszaszámlálás alatt tiltva), dupla kattintás, idegen kattintás, egyszerre egy kör, Újra (fedezet nélkül is, egy perc után letiltva), célba érés a legnagyobb szorzónál, kifizetési hiba, Discord-hiba, a lezuhanási pont eloszlása (P(pont ≥ x) = 0,96 / x, 100 000 sorsolással), a valódi rajzoló minden állapotban. Az állapotot a kép alt-szövegéből olvassa |
| `reflex.js` | `/reflex` | 30 párbaj pontos elszámolása (a győztes viszi a kasszát, a két tag együttes egyenlege nem változik), korai lövés (a jel után beérkező piros kattintás is), egyszerre lövés és dupla kattintás (egy győztes, egy kifizetés), senki nem lő (mindkét tét visszajár), elutasítás, visszavonás, lejárat, az ellenfél fedezethiánya, idegen kattintás, érvénytelen kihívások (magad, bot, túl nagy tét, foglalt tag), törölt üzenet, jóváírási hiba, a valódi rajzoló minden állapotban. Az állapotot a kép alt-szövegéből olvassa |
| `stakes.js` | bent lévő tétek (`src/services/stakeLedger.js`) | Minden tétes játék (blackjack, crash, aknamező, rulett, reflex, kihívás): ha a bot kör közben újraindul, a bent lévő tét a következő induláskor pontosan egyszer visszajár; lezárt játéknál nem fizet kétszer; a véglegesítés elveszett válasza után sem íródik jóvá kétszer; tartós adatbázis-hibánál a tét nyoma megmarad |
| `credit-payout.js` | óránkénti kreditosztás (nem parancs) | Az első osztás 90 mp-cel az első indulás után, majd óránként; hat újraindulás egy órán belül sem oszt plusz keretet; ha a bot az osztás idején állt, induláskor egyszer pótolja |
| `skinquiz.js` | `/skinkvíz` | Kreditet nem mozgat, de ugyanebben a keretben fut: 15 helyes válaszos sorozat (sorozat és pont pontosan, egyre közelebbi árak), rossz válasz, lejárt idő (20 mp), dupla és az előző kérdésre késve beérkező kattintás, idegen kattintás, egyszerre egy játék, Új játék, toplista és egyéni rekord, a gombok eltűnése, kártyahiba, az árlista letöltése (szűrés, 429-nél szünet, 5 hiba után leáll, sikertelen frissítésnél a régi marad, tartalék pillanatkép), a valódi rajzoló minden állapotban. Hálózat nélkül fut (a fetch tiltva). Az állapotot a kép alt-szövegéből olvassa (itt „ · ” választja el a mezőket) |
| `roulette.js` | `/rulett` | 12 kör × 9 tét pontos elszámolása (minden tétfajta, a nulla is, a próba saját szabálytáblájával), a 8 tétes korlát, fedezethiány, a lezárás után teljesülő levonás tétje visszajár, csak a nyitó pörgethet korán, régi kör gombja nem számít, Új kör, egy asztal csatornánként, üres asztal, törölt üzenet (visszatérítés), jóváírási hiba, a nyerő szám eloszlása és minden tétfajta 36/37-es várható visszatérítése, a valódi rajzoló. Az állapotot a kép alt-szövegéből olvassa |
| `profile.js` | `/profil` (a `/rank` és a `/kredit` helyett) | Kreditet nem mozgat (csak olvas, ezt is ellenőrzi), de ugyanebben a keretben fut: a kártya adatai (szint, helyezés, kredit a jobb oszlopban), a kártya kimegy, más tag profilja, nincs Részletes profil gomb (2026-11-29-én megszűnt), és a régi üzeneteken maradt gombja privát, érthető választ kap |
| `shop.js` | `/bolt` (2026-11-29-től új) | Kirakat a napi ajánlattal (kép, akciós gombok), a napi ajánlat témájának megvétele megerősítéssel (pontosan az akciós ár megy le, a vásárlás a kedvezménnyel rögzül, a téma rögtön felkerül, képes nyugta), dupla kattintás a megerősítésen (egyszer vesz), fedezethiány (letiltott gomb, hamisított megerősítés sem vesz), éjfél közben változott ár (price_changed: nem von le), felpróbálás (a saját kártya a témával, semmi nem változik), Gyűjteményem (a régi vásárlások is, fel- és levétel, kredit nem mozdul), aktív booster figyelmeztetése, idegen kattintás |
| `parositas.js` | `/párosítás` | Kreditet nem mozgat, de ugyanebben a keretben fut, a weboldal valódi függvényeivel (`website/functions/api/link/*`, memóriás D1) és kamu Steammel: új összekötés (link, Steam-belépés, a panel magától frissül, a weboldal is „kész”), megosztás be és ki, másik fiókra csere és „Mégse”, törlés megerősítéssel, a régi (kézzel beírt) összekötés megerősítése, a Steammel igazolt gazda elsőbbsége (a korábbi tag értesítést kap), lejárat és új link, újabb /párosítás (a régi panel linkje érvénytelen), túl gyors ismétlés, a weboldal kiesése, mentési hiba, újraindulás utáni feldolgozás (privát üzenet), beállítás nélküli bot, a panel lejárta, és hogy a `/stat` már nem köt össze. A weboldal végpontjainak részletes próbája: `scripts/website-test/link.mjs` |
| `usage.js` | `/admin parancshasználat` | Kreditet nem mozgat, de ugyanebben a keretben fut: a parancsnapló rögzítése és mentése, a 7 és 30 napos és a teljes összesítés (hívás, különböző tag), a sosem használt parancsok 0-val, a sorrend, az óránkénti frissítés és a runtime-state jelzése (a telepítési napló ebből írja ki), a /admin kártya jogosultsággal és anélkül, a /admin ping a régi /ping kinézetével (embed, jelerősség-emojik, Újramérés gomb), és hogy a megszűnt parancsok régi hívásai külön sorba kerülnek |
| `server.js` | `/szerver` | Kreditet nem mozgat, de ugyanebben a keretben fut: a rekordok és átlagok számolása (legjobb nap, voice-csúcs, a mai nap a rekordban igen, az átlagban nem), a négy fül (Aktivitás az időszakkal, Csúcsok, CS2 szerver Csatlakozás gombbal, Adatlap), fülváltás a kész nézetekkel, hibás fül (üzenet, a nézet marad), 5 perc után a fülek eltűnnek |
| `challenge.js` | `/kihívás` | Teljes sorozat (letét, élő állás, győzelem, a kassza a győztesé, eredményhirdetés), 12 sorozat véletlen eredménnyel (1, 2 és 3 győzelemig: a két tag együttes egyenlege megmarad), elutasítás, visszavonás, 5 perces lejárat, az ellenfél fedezethiánya, érvénytelen kihívások (Steam-kötés nélkül, magad, bot, túl nagy tét, foglalt tag, nem elérhető szerver), lemondás és 15 perces lejárat a gyülekezés alatt (idegen nem mondhat le; aki egyedül jött fel, nyer, és a másik ilyenkor nem mondhatja le; ha mindketten vagy egyikük sem, illetve kiesés vagy újraindulás után visszajár), távollét a sorozat közben (aki elmegy, veszít; ha mindketten, visszajár), néma szerver, 45 perces felső korlát, más párbajok nem számítanak, a valódi ELO-rögzítés (feladással) beleszámít, újraindulás utáni folytatás egyszeri kifizetéssel, jóváírási hiba, a valódi rajzoló. A plugin végpontját (`GET /challenges`) a `scripts/arena-test/elo.js` valódi HTTP-n, a plugin párosítóját a `scripts/arena-core-test` próbálja ki |
| `arena-streak.js` | 1v1 győzelmi sorozat (nem parancs: a párbaj-rögzítés és a heti kihirdetés) | A mérföldkövek kreditje a valódi párbaj-rögzítésen át (5 → 200, 10 → 500, a hírfolyamban is), ugyanaz az esemény kétszer nem fizet, összekötés nélkül nincs kredit, napi keret (magyar idő szerint, másnap újra), egyszerre jött mérföldkövek sem lépik át a keretet, „off” és 0-s keret, jóváírási hiba (nem fizet, a keret visszajár, a párbaj rögzül); heti királyok: az első indításkor nem hirdet és nem fizet, hétfőn egy üzenet a két királlyal és 1000-1000 kredittel, újra és újraindulás után sem kétszer, a nem összekötött király nem kap, csatorna nélkül is lezárja a hetet; a pénz nem keletkezik máshol |
| `transfer.js` | `/kredit-küldés` | azonnali és megerősítéses küldés, dupla kattintás, fedezethiány, napi fogadási limit és éjféli újraindulás, két megerősítés egyszerre, adatbázis-hiba, 80 véletlen küldés pénzmegmaradása |
| `rob.js` | `/rablás` | siker, rossz gomb, lejárat, gyors hibátlan bevitel, várakozási idők, érvénytelen esetek, párhuzamos rablások, közben elköltött pénz, védőfelszerelés, adatbázis-hiba; a képes kártya szakaszai (kód → lezárt billentyűk → feltörve / lebuktál), a bevitel közben nem rajzol újra, szöveges tartalék, a valódi rajzoló. Az állapotot a kép alt-szövegéből olvassa |
| `lootbox.js` | `/láda-nyitás` (a raktárral: „Raktáram” elem, „Raktárom” gomb; korábban `/raktár`) | nyitás (pörgés, lassulás, végeredmény; az eredmény a kép alt-szövegéből és a gombokból), eladás (dupla kattintással is, a gombon kiírt érték), megtartás, lejárat, fedezethiány érthető, privát üzenettel, 25 nyitás elszámolása, kép nélküli tartalék, mind a 7 láda, a láda összességében veszteséges (kék és lila a láda ára alatt, rózsaszín kicsit fölötte, 70–90% visszatérülés, 15–35% nyereséges nyitás, 3000 valódi nyitáson is); raktár: csak a használójának látszik (eladás közben is), eladás menüből, oldal és „összes” eladása megerősítéssel, Mégsem |
| `card-editor.js` | weboldalas rangkártya-szerkesztő | téma + keret + fény egy mentésben, ismételt mentés (nem fizet újra), váltás és alapra állítás, fedezethiány, saját kiemelőszín (egyszeri feloldás, túl sötét / hibás szín), ismeretlen elemek, a /boltban vett elem, két mentés egyszerre, adatbázis-hiba, a weboldal felől érkező mentés feldolgozása elakadt visszaküldéssel |

Minden szakasz végén a próba azt is ellenőrzi, hogy:
* a Discord minden kérést elfogadott volna (üzenethossz, gombok, embed-korlátok, 3 másodperces válaszidő);
* nem maradt kezeletlen hiba vagy váratlan konzol-hiba;
* senki egyenlege nem lett negatív.

Ha egy próba egy elakadt várakozás miatt idő előtt leállna (a Node ilyenkor csendben, sikeres kóddal lépne ki), a keret ezt
hibaként jelzi (`FAIL a próba idő előtt leállt`, 3-as kilépési kód), így a CI sem mutathat zöldet egy félbemaradt próbára.

A szöveges XP (ami a kreditkiosztást is táplálja) nem parancs, ezért a teljes boton próbálható ki:
`node scripts/boot-test/message-xp.js` (lásd `inditasi-proba.md`).

## Hogyan működik

* **`harness.js`**: a környezet. A `data/levels.sqlite` helyett mindig üres, memóriás adatbázissal indul. A tranzakciókat
  egymás után futtatja, ahogy az élő MySQL sorzárai is tennék. Adatbázis-késleltetést és -hibát is tud szimulálni
  (`env.db.latencyMs`, `env.db.fail(...)`).
* **`fakes.js`**: a kamu Discord: tagok, csatornák, üzenetek, gombok, lenyíló menük, gombgyűjtők (collector) és
  interakciók, a Discord szabályaival. Discord-késleltetést és -hibát is tud szimulálni (`world.api.latencyMs`,
  `world.failApi(...)`), és egy üzenet „törölhető” egy adminisztrátor nevében (`message.markDeleted()`).
* **`clock.js`**: virtuális óra. A 45 másodperces vagy 30 perces időkorlátok azonnal letelnek, és minden futás
  ugyanúgy zajlik (a véletlen is rögzített magértékből jön).

Új próba: a meglévő fájlok mintájára (`section(...)`, `check(...)`), majd a fájl felvétele a `run-all.js` listájába.

## Az első futáskor talált és javított hibák (2026. október)

| Parancs | Hiba | Javítás |
| --- | --- | --- |
| `/fej-vagy-írás` | Ha a dobás animációja közben egy Discord-szerkesztés hibázott, vagy valaki törölte az üzenetet, a tét levonódott, de dobás és kifizetés nem történt. Lassú adatbázisnál a gombnyomás visszaigazolása lekéste a 3 másodpercet. | A gombnyomás azonnal visszaigazolódik, a dobás és a kifizetés rögtön a levonás után történik, az animáció már csak megjelenítés. |
| `/blackjack` | A 45 másodperces lejáratkor a tét szó nélkül elveszett (félkész kártya maradt). Az utolsó pillanatban megnyomott Megállok/Duplázok nem zárta le a kört. | Lejáratkor a bot a játékos helyett megáll és lezárja a kört („Lejárt az idő…”), a lejárat megvárja a folyamatban lévő gombnyomást. |
| `/blackjack` | Lassú adatbázisnál a tét levonódott, de a kör üzenete nem ment ki (lejárt a 3 másodperc), és a tét elveszett. | Ha a kör (vagy a párbaj-kihívás) üzenete nem küldhető el, a tét visszajár. |
| `/blackjack` | Nem volt maximális tét (a weboldal szerint 1–25 000). | Ugyanaz a `CASINO_MAX_STAKE` korlát, mint a többi kaszinójátéknál (2026-11-16 óta a blackjacknek saját korlátja van: `BLACKJACK_MAX_STAKE`, alap 100 000). |
| `/blackjack` | Fedezethiánynál „próbáld újra később” üzenet; egy játék közbeni Discord-hiba kezeletlen hibát okozott. | Érthető „Nincs elég egyenleged” üzenet; a gombkezelő hibái naplózva. |
| `/kredit-küldés` | Ha a bot épp foglalt volt, és a Küldés gomb két lenyomása egyszerre ért be, a pénz kétszer ment át. | A megerősítés csak egyszer dolgozható fel. |
| `/rablás` | Gyors, de hibátlan bevitelnél (a Discord válasza előtt nyomott következő gomb) a bot rossz gombnak vette, és a tag lebukott. | A lépés még a Discord-válasz előtt elszámolódik. |
| `/raktár` | Az „Összes eladása” / „Oldal eladása” megerősítése után a bot újra lekérdezte a tárgyakat, így egy közben érkezett (pl. ládából nyert) tárgyat is eladhatott. | Pontosan a megerősítéskor mutatott tárgyak kelnek el. |

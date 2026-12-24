# Játékosjelentés az 1v1 szerverről (`/report`)

A tulajdonos kérése (2026-12-23): „Ha valaki csalóval találkozik, vagy szabályszegést tapasztal, egy egyszerű paranccsal tudja
jelenteni az esetet, amelyről az adminok automatikus Discord-értesítést kapnak.” Az értesítés a 🗒️┃ticket csatornába megy
(`1427727162290475008`).

## A játékosnak

| Mit ír | Mi történik |
| --- | --- |
| `/report` | lista a szerveren lévőkről (elöl a legutóbbi ellenfele) és az utóbbi 10 percben kilépettekről, utána az ok |
| `/report név` | rögtön az ok; a névből egy részlet is elég |
| `/report név leírás` | az ok után a leírással együtt megy el |

- Ugyanez: `/jelent`, `/jelentes`, `/jelentés`, és mindegyik `!`-lel is. A beírt sor nem jelenik meg a chatben, így a jelentett
  játékos nem látja. A menüben (`I`) a Segítség oldalon és minden játékos profilján gomb is van hozzá.
- Okok: csalás, sértő viselkedés, más szabályszegés, egyéb probléma. Az „egyéb” oknál leírás nélkül a szerver megkérdezi, mi
  történt: a játékos következő chatsora a leírás (a többiek nem látják). 45 másodperc után leírás nélkül megy el.
- Párbaj közben beírva a választó a párbaj végén nyílik ki, és amíg nyitva van, a játékos nem kap ellenfelet.
- Mindig kap választ: megérkezett, várnia kell, ezt már jelentette, vagy most nem ment el.

**Emlékeztető a chatben:** „Csalóval vagy szabályszegővel találkoztál? Írd be: /report”. Két párbaj között jön, a belépés után 8
perccel először, aztán 25 percenként, és a tippektől legalább 3 perc választja el. Aki a szerver indulása óta már használta a
parancsot, vagy egyedül van fent, annak nem. Kikapcsolása: `ReportReminder: false` a plugin beállításában.

## Az adminnak

A kártyán ott van a jelentett neve, SteamID-je és profilja, az ELO-ja és mérlege, a játékideje, a fejlövésaránya, a
Steam-fiókja kora és kitiltásai, a Discord-tagja (ha összekötötte), a korábbi jelentései; a jelentő neve, SteamID-je, leírása; az
egymás elleni mérlegük, a pálya és a létszám. Ami nem kérdezhető le, az a sor kimarad, a kártya akkor is kimegy.

| Gomb | Mit csinál |
| --- | --- |
| Átveszem | a többiek látják, hogy foglalkozol vele |
| Megoldva | lezárja; megkérdezi, mi lett az intézkedés (nem kötelező) |
| Alaptalan | lezárja; a jelentőnél beleszámít a visszaélés elleni védelembe |
| Újranyitás | a lezárt ügyön, ha tévedés volt |
| Steam-profil, Csatlakozás | a játékos profilja, illetve a szerver |

Próbaidős Admintól felfelé bárki kezelheti, kivéve a róla szólót. Ha ugyanazt a játékost 6 órán belül más is jelenti, a kártya
bővül, és alatta egy rövid válasz jelzi. Az adminrangok az új ügynél kapnak pinget, és ha már három játékos jelentette.
A játékban fent lévő adminok (kirúgási vagy kitiltási joggal) egy chatsort is kapnak; a jelentett admin nem.

## Védelem a visszaélés ellen

Mind a bot oldalán van, ezért pályaváltás és újraindítás után is érvényes:

- két jelentés között 3 perc, naponta legfeljebb 5, ugyanazt a játékost naponta egyszer (ha az előző ügy „Megoldva” lett, és a
  játékos folytatja, újra lehet);
- 30 nap alatt 3 alaptalan jelentés után egy hétig nem jelenthet; a kártyán addig is látszik, hány volt;
- óránként legfeljebb 8 ping (a kártyák akkor is kimennek);
- a névből és a leírásból nem lesz említés vagy kattintható link.

## Megbízhatóság

- A játékos csak akkor kap „megérkezett” választ, ha a jelentés már az adatbázisban van. A plugin háromszor próbálja elküldeni,
  mindig ugyanazzal az azonosítóval, így egy elveszett válaszból nem lesz két jelentés.
- Ha a Discord épp nem elérhető, a bot percenként újra próbálja, újraindulás után is.
- A nyilvántartás az `app_state` táblában van (`arena:reports:<szerver>`), 90 napig, legfeljebb 400 ügy. A kiküldött kártyák a
  csatornában maradnak.
- Adattörlésnél (`arenaPlayerErasure.js`) a játékosról szóló ügyek a kártyájukkal együtt törlődnek, a saját jelentéseiből a neve,
  a SteamID-je és a leírása kikerül.

## Fájlok és beállítások

- Plugin: `game-server/plugin/CS2HUN/Reports.cs` (parancs, választó, küldés), `ReportRules.cs` (a tiszta, próbált szabályok),
  `Hud/HudMenu.cs` (a menü oldalai). Az új menüpanel nélkül a WASD-menüben választ.
- Bot: `src/services/arenaReports.js`; a végpont `POST /cs2-api/<kulcs>/report` (`arenaLogReceiver.js`), ugyanazzal a kulccsal és
  IP-szűréssel, mint a többi.
- `ARENA_REPORT_CHANNEL_ID`: másik csatorna (üresen a 🗒️┃ticket). A ping a ticketek rangjaié (`TICKET_SUPPORT_ROLE_ID`).
- Próbák: `node scripts/arena-test/reports.js`, `dotnet run --project scripts/arena-core-test -c Release`.

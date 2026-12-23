# Biztonsági védelem

Ez a dokumentum azt írja le, mit véd a bot, mikor és hogyan avatkozik be, és mit állíthat be a tulajdonos.
A riasztások a biztonsági riasztási csatornába kerülnek (`SECURITY_ALERT_CHANNEL_ID`), a súlyosakhoz a bot megpingeli a FőAdmin rangot.

## Raid-védelem (tömeges belépés)

Ha rövid idő alatt szokatlanul sokan lépnek be, a bot **raid-módba** kapcsol.

**Mikor indul?**
- 60 másodpercen belül legalább 8 új belépő, vagy
- 60 másodpercen belül legalább 5 olyan belépő, akinek a Discord-fiókja 30 napnál fiatalabb.

**Mit csinál raid-módban?**
- A raid-mód ideje alatt belépők **nem kapják meg az alaprangot**, hanem a **Felfüggesztett** rangot (fogva tartás), és privát üzenetet kapnak, hogy mi történt.
- A raid-mód indulása előtti percekben belépők utólag szintén fogságba kerülnek (a roham első tagjai is).
- Riasztás megy a csatornába a FőAdmin pingjével és gombokkal:
  - **Raid-mód kikapcsolása** – mindenkit azonnal elenged, és megkapják az alaprangot;
  - **Meghívások szüneteltetése** – a Discord saját funkciójával 60 percre letiltja az új meghívókat;
  - **Fogvatartottak kirúgása** / **kitiltása** – megerősítést kér, kitiltásnál az elmúlt óra üzeneteit is törli (ADMIN szint kell hozzá).
- A raid-mód 15 perc után lejár, ha nem érkezik több roham (a tartó roham meghosszabbítja). Erről értesítés megy.
- A fogvatartottak **60 perc után automatikusan** megkapják az alaprangot, ha addig senki nem avatkozott be.
- A leállás ideje alatt belépők a bot újraindulásakor utólag végigmennek a belépési folyamaton.
- Ha a bot nem tudja kiosztani a Felfüggesztett rangot (hiányzó jog, a rang a bot fölött van, nem létezik), az adminisztrátorok riasztást kapnak (10 percenként legfeljebb egyet) – korábban ez csak a konzolba került.

**Beállítások (`.env`, mind elhagyható):** `SECURITY_RAID_ENABLED`, `SECURITY_RAID_JOINS`, `SECURITY_RAID_WINDOW_SECONDS`, `SECURITY_RAID_YOUNG_JOINS`, `SECURITY_RAID_YOUNG_DAYS`, `SECURITY_RAID_MODE_MINUTES`, `SECURITY_RAID_HOLD_MINUTES`, `SECURITY_RAID_INVITE_PAUSE_MINUTES` (lásd `.env.example`).

## Belépési kapu (szabályzat-elfogadás)

Ha a Discord-szerveren be van kapcsolva a **Szabályzat-ellenőrzés** (Membership Screening: Szerverbeállítások → Közösség → Szabályzat-ellenőrzés), a tag az **elfogadás után** kapja meg az alaprangot, nem a belépéskor. Aki nem fogadja el, nem kap rangot.

- Az `ACCOUNT_MIN_AGE_DAYS` értékénél (alapból 7 napnál) fiatalabb fiók a belépéskor azonnal megkapja a Felfüggesztett rangot (a szabályzat elfogadása ezt nem oldja fel).
- Ha a szabályzat-ellenőrzés ki van kapcsolva, a belépés ugyanúgy működik, mint eddig.

## Anti-nuke (a szerver szétverése ellen)

A bot a Discord auditnaplóját figyeli, és végrehajtónként számolja a romboló műveleteket (alapból 60 másodperces ablakban).

| Művelet | Küszöb |
| --- | --- |
| csatorna törlése | 4 |
| rang törlése | 4 |
| tag kitiltása | 5 |
| tag kirúgása | 5 |
| webhook létrehozása | 4 |
| csatorna / rang létrehozása | 10 |

A bot **saját műveleteit** nem számolja.

**Mit tesz, ha a küszöböt átlépik?**
- **Védett végrehajtó** (a szerver tulajdonosa, FőAdmin, vagy valódi Discord-adminisztrátor): csak riasztás megy a biztonsági csatornába FőAdmin-pinggel, a bot nem avatkozik be.
- **Mindenki más** (Admin vagy Próbaidős Admin, jogot kapott tag, idegen bot): a bot azonnal **visszafogja**: leveszi a veszélyes jogú rangjait (Adminisztrátor, Szerver kezelése, Rangok / Csatornák / Webhookok kezelése, Kitiltás, Kirúgás), az embert 60 perc időkorlátra teszi, a rombolást végző idegen botot pedig kirúgja, ha a jogát nem lehet elvenni.
  Idegen botnál a tömeges kitiltás / kirúgás csak riasztás (a raid-ellenes botok éppen ezt csinálják).
- A riasztás gombjai: **Tervezett volt** (FőAdmin: visszaadja a levett rangokat, feloldja az időkorlátot, 30 percig nem riaszt újra), **Végrehajtó rangjainak levétele**, **Végrehajtó kitiltása** (megerősítéssel), idegen botnál **Bot kirúgása**. A rang- és kitiltás-gombokhoz admin szint kell, és csak nálad alacsonyabb rangú tagon működnek.

**Továbbá riaszt:**
- minden **új bot** a szerveren, ha nem a tulajdonos hívta meg (kiírja, ha veszélyes jogú rangot kapott; „Bot kirúgása” gombbal);
- **Adminisztrátor jog kiosztása** (rangon, új rangon vagy tagnak adott rangon keresztül); nem védett végrehajtónál a bot azonnal vissza is vonja, védettnél gombbal kérhető;
- **inaktív tagok tömeges eltávolítása** (prune).

**Beállítások (`.env`, mind elhagyható):** `SECURITY_NUKE_ENABLED`, `SECURITY_NUKE_AUTO_CONTAIN`, `SECURITY_NUKE_WINDOW_SECONDS`, `SECURITY_NUKE_CHANNEL_DELETES`, `SECURITY_NUKE_ROLE_DELETES`, `SECURITY_NUKE_BANS`, `SECURITY_NUKE_KICKS`, `SECURITY_NUKE_WEBHOOKS`, `SECURITY_NUKE_CHANNEL_CREATES`, `SECURITY_NUKE_ROLE_CREATES`, `SECURITY_NUKE_TIMEOUT_MINUTES`, `SECURITY_NUKE_MUTE_MINUTES` (lásd `.env.example`).

## Szokatlan adminisztrátori aktivitás

Ha egy adminisztrátor 10 percen belül legalább **10 figyelmeztetést / timeoutot** vagy **3 kitiltást / kirúgást** ad ki (a bot parancsain keresztül), riasztás megy a biztonsági csatornába (30 percenként legfeljebb egy, adminisztrátoronként). Ez egy feltört (eltérített) adminisztrátori fiók gyors észrevételére szolgál. A közvetlenül a Discordban végzett tömeges kitiltást / kirúgást az anti-nuke számolja külön; a riasztásból a rangok levehetők, vagy „Rendben” gombbal lezárható.
A figyelmeztetés automatikus timeoutja nem számít külön műveletnek.
Beállítás: `SECURITY_STAFF_ANOMALY_ENABLED`, `SECURITY_STAFF_ANOMALY_MINUTES`, `SECURITY_STAFF_ANOMALY_SOFT`, `SECURITY_STAFF_ANOMALY_HARD`.

## A 4. figyelmeztetés utáni kitiltás

Az utolsó lépcső (2026-12-03 óta a 4., korábban a 9.) aktív figyelmeztetése eddig automatikus végleges kitiltással járt, bárki adta ki.
Mostantól, ha a figyelmeztetést **Próbaidős Admin** (vagy alacsonyabb szint) adta ki:
- a kitiltás **nem történik meg azonnal**, a tag addig az előző lépcső szerinti timeoutot kapja (most a 3. lépcső **1 napos timeoutja**);
- a biztonsági csatornába **jóváhagyási kérés** kerül FőAdmin-pinggel, **Kitiltás jóváhagyása** / **Elvetés** gombokkal (admin szint és Discord „Tagok kitiltása” jog kell hozzá; a saját kérését senki nem hagyhatja jóvá);
- elvetésnél a tag nincs kitiltva, a timeout marad; jóváhagyásnál a kitiltás végrehajtódik, az aktív ügyek lezárulnak, és a jóváhagyó neve bekerül az ügyek közé.

Admin vagy magasabb szint esetén minden marad a régi (automatikus kitiltás).

## Riasztások gombjai

A biztonsági riasztások gombjaihoz nemcsak a megfelelő admin szint kell: kirúgni és kitiltani mindenki csak a saját rangjánál alacsonyabb rangú tagot tud, a szerver tulajdonosát és a botot senki.

## Üzenetszűrők (adathalász-, spam- és meghívó-védelem)

A biztonsági őr (`src/services/securityGuard.js`) és a régi spamszűrő a közös `src/services/messageContent.js` segítségével nézi át az üzeneteket.

**Mit lát az őr?**
- A linkeket séma nélkül is (`pelda.ru/gift`, `www.pelda.ru`, szó közepén álló `https://` is), a böngésző által másképp értelmezett alakokat is (`https://steamcommunity.com(@evil.ru`, zárójel, port, Unicode-pont, fordított perjel).
- Az üzenet minden szöveges részét: tartalom, **továbbított üzenet**, **szavazás** (kérdés és válaszok), **link-gombok** és az új típusú (Components V2) botüzenetek szövegét.
- **Szerkesztést**: az utólag átírt üzenet ugyanazon a szűrőn megy át, mint az új; a késve érkező link-előnézet is (az előnézet leírása viszont **nem** büntet: azt harmadik fél írta, így csak a link címe számít).
- **Webhookok és idegen botok** üzenetét (az adathalász-linkeket törli, és riaszt, de csak az első riasztás pingel), a saját botunkét nem.
- **Staff-tagok** üzenetét is: adathalász-link esetén törlés + riasztás FőAdmin-pinggel (némítás nélkül); ugyanaz az idegen linkes üzenet több csatornában szintén (a link nélküli közlemény nem akad el). A kapcsoló: `SECURITY_STAFF_CHECKS`.
- **Utánzó címeket**: márka-hasonmás (`steamcommunlty`, `dıscord-nitro`), márka-aldomain (`discord.com.evil.ru`, `discord.evil.ru`), csaló szavak (`gift`, `nitro`, `claim`, `verify`...), gyenge végződéssel (`.me`, `.co`) és útvonal nélkül is.
- A **Discord-meghívókat** minden alakjukban és mindet (nem csak az elsőt). Öt feletti meghívó egy üzenetben már szabálysértés.

**Téves találatok ellen:** a hétköznapi szöveg nem link: `Szia.Top`, `peti.gg` (Discord-név), `zoli.gg@gmail.com`, kód-részlet (`java.net`), fájlnév (`setup.zip`). Szavakkal egyező végződésnél (`.gg`, `.top`, `.pro`, `.live`...) a séma és útvonal nélküli cím csak kötőjellel vagy számjeggyel (`discord-nitro.top`) számít linknek; az utánzó / listás címeket az adathalász-ellenőrzés ettől függetlenül megtalálja. A kulcsszó-szűrő szó elejére illeszt (a `Seth` név nem találat az `eth` kulcsszóra).

**Alapból tiltott rövidítők:** a `SPAM_DOMAINS` alapértéke bővült (`bit.ly`, `bitly.com`, `shorturl.gg`, `s.id`, `t.ly`, `adf.ly`, `bit.do`, `x.gd`, `ouo.io`...), a Discord-meghívót elrejtő átirányítók (`dsc.gg`, `discord.me`, `discord.link`, `invite.gg`) mindig tiltottak.

**Beállítások (`.env`, mind elhagyható):** `SECURITY_STAFF_CHECKS`, `SECURITY_BOT_MESSAGE_CHECKS`, `SPAM_DOMAINS` (lásd `.env.example`).

**Ismert korlát:** a bot nem tud olyan címet felismerni, amely se nem utánzó, se nem szerepel az adathalász-listán (teljesen új, ártatlan nevű domain); erre a médiazár (az első 24 órában nincs link) és a több csatornás azonos üzenet felismerése nyújt védelmet.

## Tartós napló (naplóarchívum és üzenet-pillanatképek)

A Discordban látható napló (naplócsatornák) kitörölhető: egy támadó először a naplót takarítja el. Ezért a bot a naplót az **adatbázisban** is megőrzi.

**Naplóarchívum (`audit_log_archive`)**
- A naplócsatornákba küldött **minden** bejegyzés (tag-, rang-, csatorna-, moderációs és egyéb esemény) az adatbázisba is bekerül: idő, kategória, művelet, érintett tag, végrehajtó, csatorna, indok és a teljes bejegyzés.
- Hozzáfűzős tábla: a bot csak ír bele, kitörölni csak a megőrzési idő (alapból **180 nap**) lejárta után törli a régi bejegyzéseket.
- A keresés a kódban kész (`AuditLogArchive.search`), parancsot még nem kapott; az archívum az adatbázis-mentésnek nem része (saját megőrzése van), az adatbázisból közvetlenül olvasható.

**Üzenet-pillanatképek (`message_snapshots`)**
- A **nyilvános csatornákban** (amit a @everyone lát) írt üzenetek utolsó ismert tartalma **14 napig** az adatbázisban van. Ticketek, privát csatornák, privát szálak, botok és webhookok üzenete **nem** kerül bele.
- Ennek köszönhetően a naplóban az olyan üzenet szerkesztése / törlése is látszik, amit a bot nem látott (újraindítás előtt írták): eddig az ilyen szerkesztés és törlés kimaradt a naplóból. Törlés után a pillanatkép is törlődik.

**Napló-csatorna törlése:** ha a napló valamelyik csatornáját törlik, a bot jelzi a biztonsági csatornában (vagy ha az a törölt, másik csatornában) FőAdmin-pinggel, és privát üzenetet küld a szerver tulajdonosának.

**A bot saját műveletei:** a bot rendszeres csatornaműveletei (ideiglenes hangszoba, ticket, csapatszoba) továbbra sem kerülnek a naplóba, de a bot **minden más** csatornaműveletét naplózza (kiszivárgott token használatának nyoma). Ha a bot a saját fiókjával szokatlanul sok rangot töröl (3), webhookot hoz létre (3), vagy tagot tilt ki / rúg ki (10) egy perc alatt, riasztás megy a biztonsági csatornába FőAdmin-pinggel (token-visszaállítás tanáccsal). A raid-riasztás kirúgás / kitiltás gombja előre jelzi a tömeges műveletet, arra nem riaszt.

**Beállítások (`.env`, mind elhagyható):** `AUDIT_LOG_ARCHIVE_ENABLED`, `AUDIT_LOG_ARCHIVE_DAYS`, `MESSAGE_SNAPSHOTS_ENABLED`, `MESSAGE_SNAPSHOT_DAYS`, `SECURITY_NUKE_BOT_ROLE_DELETES`, `SECURITY_NUKE_BOT_WEBHOOKS`, `SECURITY_NUKE_BOT_BANS`, `SECURITY_NUKE_BOT_KICKS`.

## Adatbázis-mentés

- A mentés **alapból be van kapcsolva** (6 óránként és minden induláskor, `data/backups/database`; a legutóbbi 12 mentés, 14 napig naponta egy és 8 hétig hetente egy marad meg). Kikapcsolni csak a kifejezett `DATABASE_BACKUP_DISABLED=true` (vagy `1` / `yes` / `on` / `igen`) tudja. A régi `DATABASE_BACKUP_ENABLED` beállítást a bot már **nem olvassa** (a régi mintafájl `false` értéke sok szerveren ottmaradt, és csendben mentés nélkül hagyta az adatbázist); ha a `.env`-ben még ott van, egyszerűen nincs hatása (a konzolra sem ír miatta).
- A mentési listára felkerültek a korábban kimaradt táblák: **moderációs ügyek** (figyelmeztetések, timeoutok, kitiltások), tagok be-/kilépési adatai, Steam-összekötések, csapatkereső hirdetések, aktív hatások és a napi átutalási összegek.
- Ha egy tábla nem olvasható, a mentés a többi táblával elkészül (a kihagyott tábla látszik az állapotban), nem hibázik el egészében.
- Minden mentés egyetlen pillanat állapota, és a bot elkészülte után vissza is olvassa: ha a fájl nem pontosan azt tartalmazza, ami az adatbázisban volt, a mentés hibásnak számít.
- **Visszaállítás:** `docs/visszaallitas.md` (előnézettel, megerősítéssel, és előtte a mostani állapot mentésével).
- **Mentés-ellenőrzés:** ha a mentés ki van kapcsolva, hibázik, 24 órája (vagy a mentési időköz kétszerese) nem készült friss mentés, vagy tábla maradt ki, riasztás megy a biztonsági csatornába (ugyanarról 12 óránként legfeljebb egy; a súlyosaknál FőAdmin-ping).
- **Fontos:** a mentés ugyanazon a tárhelyen készül, mint a bot; szerver-szintű meghibásodás ellen időnként érdemes a `data/backups/database` mappát másik helyre letölteni.

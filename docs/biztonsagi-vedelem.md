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
- Ha a bot nem tudja kiosztani a Felfüggesztett rangot (hiányzó jog, a rang a bot fölött van, nem létezik), a moderátorok riasztást kapnak (10 percenként legfeljebb egyet) – korábban ez csak a konzolba került.

**Beállítások (`.env`, mind elhagyható):** `SECURITY_RAID_ENABLED`, `SECURITY_RAID_JOINS`, `SECURITY_RAID_WINDOW_SECONDS`, `SECURITY_RAID_YOUNG_JOINS`, `SECURITY_RAID_YOUNG_DAYS`, `SECURITY_RAID_MODE_MINUTES`, `SECURITY_RAID_HOLD_MINUTES`, `SECURITY_RAID_INVITE_PAUSE_MINUTES` (lásd `.env.example`).

## Belépési kapu (szabályzat-elfogadás)

Ha a Discord-szerveren be van kapcsolva a **Szabályzat-ellenőrzés** (Membership Screening: Szerverbeállítások → Közösség → Szabályzat-ellenőrzés), a tag az **elfogadás után** kapja meg az alaprangot, nem a belépéskor. Aki nem fogadja el, nem kap rangot.

- A 30 napnál fiatalabb fiók a belépéskor azonnal megkapja a Felfüggesztett rangot (a szabályzat elfogadása ezt nem oldja fel).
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
- **Mindenki más** (alacsonyabb moderátor, jogot kapott tag, idegen bot): a bot azonnal **visszafogja**: leveszi a veszélyes jogú rangjait (Adminisztrátor, Szerver kezelése, Rangok / Csatornák / Webhookok kezelése, Kitiltás, Kirúgás), az embert 60 perc időkorlátra teszi, a rombolást végző idegen botot pedig kirúgja, ha a jogát nem lehet elvenni.
  Idegen botnál a tömeges kitiltás / kirúgás csak riasztás (a raid-ellenes botok éppen ezt csinálják).
- A riasztás gombjai: **Tervezett volt** (FőAdmin: visszaadja a levett rangokat, feloldja az időkorlátot, 30 percig nem riaszt újra), **Végrehajtó rangjainak levétele**, **Végrehajtó kitiltása** (megerősítéssel), idegen botnál **Bot kirúgása**. A rang- és kitiltás-gombokhoz admin szint kell, és csak nálad alacsonyabb rangú tagon működnek.

**Továbbá riaszt:**
- minden **új bot** a szerveren, ha nem a tulajdonos hívta meg (kiírja, ha veszélyes jogú rangot kapott; „Bot kirúgása” gombbal);
- **Adminisztrátor jog kiosztása** (rangon, új rangon vagy tagnak adott rangon keresztül); nem védett végrehajtónál a bot azonnal vissza is vonja, védettnél gombbal kérhető;
- **inaktív tagok tömeges eltávolítása** (prune).

**Beállítások (`.env`, mind elhagyható):** `SECURITY_NUKE_ENABLED`, `SECURITY_NUKE_AUTO_CONTAIN`, `SECURITY_NUKE_WINDOW_SECONDS`, `SECURITY_NUKE_CHANNEL_DELETES`, `SECURITY_NUKE_ROLE_DELETES`, `SECURITY_NUKE_BANS`, `SECURITY_NUKE_KICKS`, `SECURITY_NUKE_WEBHOOKS`, `SECURITY_NUKE_CHANNEL_CREATES`, `SECURITY_NUKE_ROLE_CREATES`, `SECURITY_NUKE_TIMEOUT_MINUTES`, `SECURITY_NUKE_MUTE_MINUTES` (lásd `.env.example`).

## Szokatlan moderátori aktivitás

Ha egy moderátor 10 percen belül legalább **10 figyelmeztetést / timeoutot** vagy **3 kitiltást / kirúgást** ad ki (a bot parancsain keresztül), riasztás megy a biztonsági csatornába (30 percenként legfeljebb egy, moderátoronként). Ez egy feltört (eltérített) moderátori fiók gyors észrevételére szolgál. A közvetlenül a Discordban végzett tömeges kitiltást / kirúgást az anti-nuke számolja külön; a riasztásból a rangok levehetők, vagy „Rendben” gombbal lezárható.
A figyelmeztetés automatikus timeoutja nem számít külön műveletnek.
Beállítás: `SECURITY_STAFF_ANOMALY_ENABLED`, `SECURITY_STAFF_ANOMALY_MINUTES`, `SECURITY_STAFF_ANOMALY_SOFT`, `SECURITY_STAFF_ANOMALY_HARD`.

## A 9. figyelmeztetés utáni kitiltás

A 9. aktív figyelmeztetés eddig automatikus végleges kitiltással járt, bárki adta ki.
Mostantól, ha a figyelmeztetést **Próbaidős Admin** (vagy alacsonyabb szint) adta ki:
- a kitiltás **nem történik meg azonnal**, a tag addig a 8. lépcső szerinti **14 napos timeoutot** kapja;
- a biztonsági csatornába **jóváhagyási kérés** kerül FőAdmin-pinggel, **Kitiltás jóváhagyása** / **Elvetés** gombokkal (admin szint és Discord „Tagok kitiltása” jog kell hozzá; a saját kérését senki nem hagyhatja jóvá);
- elvetésnél a tag nincs kitiltva, a timeout marad; jóváhagyásnál a kitiltás végrehajtódik, az aktív ügyek lezárulnak, és a jóváhagyó neve bekerül az ügyek közé.

Admin vagy magasabb szint esetén minden marad a régi (automatikus kitiltás).

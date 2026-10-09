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

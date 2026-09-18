## MySQL reset atallas

Ez az atallas ugy van kialakitva, hogy egy uj, ures MySQL adatbazis legyen a teljes nullazas.

### Cybrancee oldalon

1. `Databases` -> `New Database`
2. Hozz letre egy uj, ures adatbazist.
3. Masold ki a host, port, adatbazisnev, user es jelszo adatokat.

### Bot oldalon

Az `.env` fajlban allitsd at:

```env
DATABASE_PROVIDER=mysql
MYSQL_HOST=
MYSQL_PORT=3306
MYSQL_DATABASE=
MYSQL_USER=
MYSQL_PASSWORD=
```

### Mit jelent a nullazas

- Az uj ures MySQL adatbazis miatt minden korabbi XP, kredit, ticket, giveaway, invite es temp voice DB-adat ujrakezdodik.
- A regi `data/levels.sqlite` fajl megmaradhat biztonsagi masolatnak, de MySQL modban mar nem az lesz az aktiv adatforras.
- A JSON allapotfajlok ettol fuggetlenul megmaradnak:
  - `data/runtime-state.json`
  - `data/restMonitor.log`
  - `data/tempVoiceConfigs.json`
  - `data/tempVoiceConfigs.fixed.json`
  - `data/tempVoiceOwnerPrefs.json`
  - `src/data/cs2NewsState.json`

### Elso inditas

Az elso inditasnal a bot automatikusan letrehozza a szukseges tablakat az uj MySQL adatbazisban.
Kulon import nem kell, ha a cel a teljes reset.

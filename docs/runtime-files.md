## Aktiv runtime fajlok

MySQL modban ezek maradtak tenylegesen aktiv fajlkent:

- `data/tempVoiceConfigs.fixed.json`: fix temp voice override. Ha letezik, elsoseget kap es zarja a normal temp voice beallitast.
- `data/restMonitor.log`: Discord REST monitor naplo.
- `data/runtime-state.json`: futasi allapot snapshot a gyors hibakereseshez.
- `data/backups/database/*.json.gz`: automatikus adatbazis snapshotok.

Ha `DATABASE_PROVIDER=sqlite`, akkor a fo adatbazis tovabbra is a `data/levels.sqlite`.
Ha `DATABASE_PROVIDER=mysql`, akkor a fo adatbazis mar a Cybrancee MySQL szerver, es a `runtime-state.json` `extra.database` blokkja mutatja az aktiv backendet.

## Seed / fallback fajlok

Ezek mar nem az elsoleges runtime allapotforrasok, csak seed vagy fallback szerepuk maradt:

- `data/adminRoles.json`: admin role seed, az aktiv konfiguracio adatbazisbol johet.
- `data/crates.json`: lada seed import, az aktiv lada lista adatbazisbol toltodik.
- `data/tempVoiceConfigs.json`: temp voice seed/fallback, az aktiv konfiguracio adatbazisbol toltodik.
- `data/tempVoiceOwnerPrefs.json`: temp voice owner pref seed/fallback, az aktiv allapot adatbazisbol toltodik.
- `src/data/cs2NewsState.json`: CS2 hir state fallback; az elsoleges allapot adatbazisban van.
- `src/data/cs2NewsGlossary.json`: statikus szotar, nem runtime allapot.

## Nem hasznalt vagy legacy fajlok

A korabbi regi DB/log masolatok es egyertelmuen arva service fajlok mar ki lettek takaritva a workspace-bol.

## Cybrancee megjegyzes

Ha a bot Cybrancee-n fut, en csak akkor latom a frissitett allapotfajlokat, ha azok vissza vannak szinkronizalva ebbe a workspace-be.
Erre a legfontosabb fajl most a `data/runtime-state.json`, mert egy helyen osszefoglalja a bot allapotat es a fo aktiv adatfajlokat.

## Cybrancee Cleanup

Ez a lista a jelenlegi MySQL-first allapothoz keszult.

Elotte:

1. ellenorizd, hogy a `data/backups/database/` mappaban van friss backup
2. vard meg, hogy a backup kesz legyen
3. ha biztosra akarsz menni, toltsd le a `data/runtime-state.json`-t is

## Most torolheto

Ezek mar nem aktiv runtime forrasok a jelenlegi rendszerben:

- `data/levels.sqlite`

## Kesobb torolheto, ha mar volt legalabb 1 stabil restart az uj builddel

Ezek seed vagy fallback fajlok. A botnak mar nem ezek az elsodleges forrasai, de hibaturobb marad a rendszer, ha egy darabig megvannak:

- `data/adminRoles.json`
- `data/crates.json`
- `data/tempVoiceConfigs.json`
- `data/tempVoiceOwnerPrefs.json`
- `src/data/cs2NewsState.json`

Ha ezeket is torolni akarod, elotte legyen igaz:

- a bot mar MySQL-rol fut
- a `data/runtime-state.json` frissul
- a `lada-nyitas` rendben megy
- a `tempvoice` rendben megy
- a CS2 news kuldes rendben megy

## Ne torold

Ezek vagy aktivak, vagy direkt kezben tartott override-ok:

- `data/tempVoiceConfigs.fixed.json`
- `data/restMonitor.log`
- `data/runtime-state.json`
- `data/backups/database/`

## Megjegyzes

- Ha a `data/tempVoiceConfigs.fixed.json` megvan, az felulirja a normal temp voice configot.
- A `data/crates.json` mar csak seed, de hasznos lehet, ha kesobb a lada tartalmat akarod szerkeszteni.
- A `data/adminRoles.json` mar nem kotelezo a futashoz, de jo tartalek, ha egyszer ujra kell seedelni a DB-t.

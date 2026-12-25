# Minőségi eszközök

A mélyebb próbák a `scripts/quality/` mappában vannak, saját `package.json`-nal: a bot szerverére nem kerül belőlük csomag.
Mind ingyenes. Első használat előtt: `npm ci && npm ci --prefix scripts/quality`.

| Mit | Parancs | Mikor fut magától |
| --- | --- | --- |
| **Véletlen esetek** (fast-check): sok véletlen utalás, tét, láda, újraindulás és párbaj a valódi kóddal; kredit nem keletkezhet és nem tűnhet el | `node scripts/quality/property.js` | minden PR-on (Tesztek), hetente 5000 esettel, mindig új kezdőértékkel |
| **Elrontott kód** (Stryker): szándékosan elrontja a kredit- és ELO-kódot, és megnézi, észreveszik-e a próbák | `node scripts/quality/mutation-check.js crashGame` | hetente (Minőség) |
| **Weboldal** (axe-core, Lighthouse): akadálymentesség minden oldalon, telefonon és gépen; sebesség a fő oldalakon | `node scripts/quality/website.mjs` | a weboldalhoz nyúló PR-okon és hetente (Minőség) |
| **CS2-frissítés** (cs2-signatures): eltörte-e a legfrissebb CS2 a CounterStrikeSharpot; csak figyelmeztet | `python3 .github/scripts/signature_check.py` | 3 óránként, a játékszerver ellenőrzése előtt |
| **A CS2HUN plugin mérése** (dotnet-trace, dotnet-counters) | `bash scripts/quality/profile-plugin.sh [counters]` | nem, csak kézzel |
| **SVG-k tömörítése** (SVGO), a kinézet összevetésével | `node scripts/quality/svg.mjs [--write] fájl.svg` | nem, csak kézzel |

## Tudnivalók

- **Véletlen esetek.** Ha hibát talál, kiírja a legkisebb hibás esetet és a kezdőértéket. Ugyanaz újra: `FC_SEED=<szám> node scripts/quality/property.js`.
- **Elrontott kód.** A „Survived” sor azt jelenti, hogy a kódot el lehetett rontani úgy, hogy minden próba zöld maradt: oda új
  próba kellhet. Nem minden ilyen sor gond (pl. egy beállítás alapértékének szövege). A részletes jelentés a futás
  „Artifacts” részén tölthető le, helyben a `reports/mutation/index.html`.
- **Weboldal.** Komoly akadálymentességi hibánál, vagy ha egy pontszám a szkript `LIMITS` határa alá esik, a futás piros.
- **CS2-frissítés.** A CounterStrikeSharpot nézi, a saját pluginunk és a többi plugin saját mintáit nem.
- **A plugin mérése** a játék nélküli próbát (`scripts/arena-core-test`) méri; az élő szerveren nem futtatható, mert a panel nem
  ad parancssort.
- **SVG.** A `assets/branding` logóit a rajzoló szkriptek állítják elő, ott a következő rajzolás felülírja a tömörítést: a
  kiadott (weboldalra, nyomdába szánt) másolatot tömörítsd. A `game-server/workshop` SVG-ihez ne használd. PNG, PDF vagy EPS
  készítése SVG-ből: Inkscape.
- **csharp-lsp.** A Claude Code C#-bővítménye a `csharp-ls` 0.24.0-s változatával működik (a legfrissebb csomag hibás).

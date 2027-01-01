# Csapatkereső-próbák

A `/csapattárs` rendszer helyi próbakörnyezete: hamis Discord-szerver (tagok, rangok, csatornák, hangszobák, üzenetek,
interakciók) + a **valódi** `LfgManager` + a valódi SQL egy ideiglenes SQLite-on. A kimenő üzeneteket, kártyákat és űrlapokat a
Discord ismert korlátai szerint ellenőrzi (V2 komponensek, embedek, menük, gombok, űrlapok), így a hibás tartalom nem csak élesben derül ki.

```
node scripts/lfg-test/run-all.js
```

| Fájl | Mit próbál |
| --- | --- |
| `main.js` | élő út (a `/csapattárs` kötelező módja, űrlap, hirdetés, jelentkezés, kezelés), a legutóbbi keresésből előtöltött űrlap és az átjelentkezés (Q1–Q8, köztük két egymás felé átjelentkező tag holtpont nélkül), szélsőséges esetek (egyidejű kattintások, lejárat, hibák, lassú adatbázis), hangszoba-követés, a privát szoba jogai (az adminok kezelhetik, a kategória jogai, privát marad), a megszűnt menü/lista/panel régi gombjai és a régi panel törlése |
| `buttons.js` | a gombos csapatkereső (`/admin csatorna csapatkereso`) a valódi szobakezelővel: be- és kikapcsolás, a kártyák, a kereséssel nyíló szoba, „Csak hangszoba kell”, a szoba gazdájának vezérlőpultja, újraindítás |
| `room-mates.js` | a kereső szobájában ülők a hirdetésen: valódi kép és név, a létszám, a betelt szoba (2 perc), zárt szoba, társalgó, későbbre szóló keresés |
| `praise.js` | dicséretek: a kész csapat „Dicséret” gombja és a `/rep`, minden szabály (ki, kit, mikor, hányszor), a számok a képeken, hibák |
| `stress.js` | méret- és szélsőérték-ellenőrzés (hosszú nevek, sok egyidejű hirdetés, 25-nél több rang, elakadt frissítés) |
| `router.js` | a kézi rang-ping szűrője és az AutoMod-minták |
| `soak.js` | véletlenszerű terhelés (`SEED=3 STEPS=500`): sok tag véletlen műveletei közben az invariánsok ellenőrzése |
| `preview.js` | az összes nézet szövege egyben (szövegek áttekintéséhez) |

A teszt a `data/levels.sqlite` fájlt használja ideiglenes adatbázisnak, és a végén törli; ha a fájl már létezik, nem indul el.
Futtasd tiszta munkamásolatban (`git worktree add`, a `node_modules` hivatkozásával).

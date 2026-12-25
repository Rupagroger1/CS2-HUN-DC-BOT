# Az adatbázis visszaállítása mentésből

A bot 6 óránként, és minden indulásakor menti az adatbázist a saját szerverére (`data/backups/database`). Minden mentést
azonnal visszaolvas és összevet azzal, ami az adatbázisban volt; ha eltér, riaszt a biztonsági csatornában.

**Meddig lehet visszalépni?** A legutóbbi 12 mentés mindig megvan, emellett 14 napig naponta egy, 8 hétig hetente egy.

## Visszaállítás lépésről lépésre

Minden lépés a GitHubon, az **Actions → Env config** munkafolyamattal megy (`action: set`, a `restart` bepipálva).
Titok egyik beállításban sincs. Az eredmény a bot konzolján látszik (Cybrancee-panel → a bot szervere → Console).

1. **Melyik mentések vannak?** `DATABASE_RESTORE` = `lista`. A konzolon megjelennek a mentések, például
   `20261223-120000  (2026. dec. 23. 13:00, magyar idő)`.
2. **Előnézet.** `DATABASE_RESTORE` = a kiválasztott mentés, például `20261223-120000` (vagy `legutobbi`). A konzol táblánként kiírja, hány sor van
   most, és hány lenne a visszaállítás után. **Ekkor még semmi nem változik.**
3. **Végrehajtás.** `DATABASE_RESTORE_CONFIRM` = `igen`.
4. **Takarítás.** Ha a konzolon megjelent a „Visszaállítás kész”, töröld mindkét beállítást (`action: unset`).

**Csak egy részt állítanál vissza?** A `DATABASE_RESTORE_TABLES` beállításba a táblák neve kerül, vesszővel elválasztva:

| Mi állna vissza | Táblák |
| --- | --- |
| az 1v1 ELO és a párbajok | `arena_players,arena_duels,arena_playtime` |
| kredit, XP, szint | `user_stats` |
| raktár, ládák | `user_inventory,crate_defs` |
| figyelmeztetések, kitiltások | `moderation_cases` |

## Mi védi az adatokat közben?

- Megerősítés nélkül a bot csak kiírja, mi történne.
- A visszaállítás előtt a mostani állapotról is készül mentés. Ha az nem sikerül, a visszaállítás el sem indul.
- Vagy minden kért tábla visszaáll, vagy semmi nem változik: a bot a véglegesítés előtt soronként összeveti az eredményt a
  mentéssel, és hiba vagy eltérés esetén mindent a régiben hagy.
- Egy kérés egyszer fut le, akkor is, ha a beállítás bennmarad, és a bot újraindul.
- A visszaállítás a Discord-belépés előtt fut, így közben senki nem ír az adatbázisba.

## Mi nincs a mentésben?

A parancshasználati napló, a naplóarchívum és a 14 napos üzenet-pillanatképek (`command_usage`, `audit_log_archive`,
`message_snapshots`). A játékszerver adatait (addonok, beállítások, a skinek és a játékbeli büntetések adatbázisa) a
**Game server (Cybrancee) → `backup`** művelet menti.

**Fontos:** a mentések ugyanazon a tárhelyen vannak, mint a bot. Ha maga a tárhely veszne el, ezek is elvesznek; erre való a
külső, titkosított másolat (beállítás: `docs/kulso-szolgaltatasok.md`).

## Visszaállítás a külső másolatból (ha a tárhely is elveszett)

1. Az új tárhelyre a bot a szokásos telepítéssel kerül fel; az `.env`-be kerüljön vissza a négy `OFFSITE_BACKUP_…` beállítás,
   ugyanazzal a jelszóval.
2. Innen minden ugyanaz, mint fent: a `lista` a külső tárolóban lévő mentéseket is kiírja, a kiválasztottat a bot letölti,
   kinyitja, ellenőrzi, és visszaállítja.

## Próba

`node scripts/database-test/restore.js` – minden táblát feltölt, ment, megrongál, visszaállít, és soronként összevet; a
`mysql` kapcsolóval valódi MySQL-kiszolgálón is. A CI minden PR-on lefuttatja mindkettőt.

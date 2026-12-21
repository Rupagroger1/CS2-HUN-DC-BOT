# Arculat (2026. december)

2026-12-18-án a tulajdonos új, egységes arculatot kért („új logó, bannerek, összhangba kéne hozni a dolgokat”), és a
három javasolt logóirány közül a **trikolór H**-t választotta. Korábban legalább öt külön stílus élt egymás mellett
(kerek célkereszt-logó, zászlós ikon a hivatalos CS-figurával, lángos Discord-banner, narancs ügynökös panelbannerek,
trikolór „Counter Strike 2” felirat). Az új képeken nincs hivatalos CS2-grafika (ügynök, logó): minden saját rajz.

## A jel

Két ferde szár (bal piros, jobb zöld) és köztük a fehér keresztléc: egyszerre a zászló és a „HUN”. A dőlése −12°, ugyanaz,
mint a weboldal „pengéjéé” (`website/public/styles.css`: `--blade`), így a H és a penge egy rendszer. Szöveg nélkül is
működik, 16–24 px-en is felismerhető (favicon, emoji, profilkép). A rajza egy helyen van: `scripts/brand/brand.js`.

## Színek

| Név | Érték | Mire |
| --- | --- | --- |
| Alap | `#08080a` | háttér (a weboldal `--bg`-je) |
| Panel | `#111114` | kártyák, ikonok alapja (a weboldal `--panel`-je) |
| Szöveg | `#eef2f7` | címek, a H keresztléce |
| Halvány | `#9a9aa3` | másodlagos szöveg |
| Piros | `#e5394a` | a H bal szára, kiemelés, fő akció |
| Zöld | `#2db56e` | a H jobb szára, siker |
| Arany | `#f2b84b` | kredit, jutalom |
| Kék | `#5b8cff` | információ |

Betűk: **Saira Condensed Black** a címekhez (csupa nagybetű), **Inter** a szöveghez – ugyanaz, mint eddig.

## A képek és előállításuk

Minden kép a fejlesztői gépen (vagy itt, a felhőben) készül, nem a szerveren. A kimenet determinisztikus.

| Kép | Hol | Parancs |
| --- | --- | --- |
| Szerverikon (animált, 512×512) és állókép (1024) | `assets/branding/cs2hun-logo.gif`, `cs2hun-logo.png`, `cs2hun-icon-512.png` | `node scripts/render-logo.js` |
| Discord-szerverbanner (1920×1080; „Penge” CS2HUN.HU felirattal, 2026-12-21) | `assets/branding/server-banner.png` | `node scripts/render-brand.js server-banner` |
| A bot profilképe (piros alapon sötét H) | `assets/branding/bot-avatar.png` | `node scripts/render-brand.js avatar` |
| Ticket-, rangválasztó- és szabályzatpanel fejléce | `src/assets/panels/*.png` | `node scripts/render-brand.js panels` |
| A weboldal ikonjai (favicon, fejléc-logó, Apple-ikon) | `website/public/img/favicon-64.png`, `logo-96.png`, `apple-touch-icon.png` | `node scripts/render-brand.js web` |
| A weboldal megosztási képei | `website/public/img/og-*.jpg` | `node website/scripts/render-og.mjs` (lásd `website/README.md`) |

A panelfejlécek a `src/` alatt vannak, mert a telepítés csak a `src/` mappát viszi fel a szerverre. A bot a kép
ujjlenyomatát a panel tartalmához számolja, így új kép után a következő induláskor a panel magától újra kimegy.

## Amit kézzel kell beállítani a Discordban

Ezeket a bot nem tudja (vagy nem szabad neki) beállítani, a tulajdonos teszi fel:

1. **Szerverikon:** Szerverbeállítások → Áttekintés → ikon: `assets/branding/cs2hun-logo.gif` (boost nélkül a
   `cs2hun-logo.png`).
2. **Szerverbanner:** Szerverbeállítások → Áttekintés → szerverbanner: `assets/branding/server-banner.png` (2. szintű
   boost kell hozzá).
3. **A bot profilképe:** Discord Developer Portal → az alkalmazás → Bot → ikon: `assets/branding/bot-avatar.png`.

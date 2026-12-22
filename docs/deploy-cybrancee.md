# Telepítés a Cybrancee szerverre

## Az egyetlen út: GitHub → `audit` ág → automatikus telepítés

A bot kódja **csak** így kerülhet a szerverre: a változás PR-ral bekerül az `audit` ágba, és a GitHub Actions
(`.github/workflows/deploy-cybrancee.yml`) magától felteszi. Fájlt kézzel (panel fájlkezelő, SFTP) vagy egy gépen lévő
mappából feltölteni **tilos**: 2026-10-19-én egy régi helyi másolat így került fel, és a bot a következő újraindításkor
nem indult el. Az alábbi védelmek ezt most már maguktól észreveszik és kijavítják.

Csak a `src/` mappa és a `package.json` / `package-lock.json` érintett. A `data/` mappa (kredit-állapot, mentések) és az
`.env` **soha nem** kerül felülírásra.

## Mit csinál egy telepítés

1. **Szintaxis-ellenőrzés** a `src/` mappán: hibás kód nem kerül fel.
2. **Feltöltés:** a megváltozott fájlok fel, a GitHubról törölt fájlok le.
3. **Egyeztetés:** a szerver teljes `src/` mappáját összeveti a GitHubbal. Ami eltér vagy hiányzik, újra felkerül, ami a
   GitHubon nincs (idegen fájl), lekerül. (A `src/data/` régi állapotfájljaihoz nem nyúl.)
4. **Telepítési jegyzék:** a szerver gyökerébe kerül egy `deploy-manifest.json` – benne a commit és minden `src/` fájl
   ujjlenyomata. A bot induláskor ehhez méri a fájljait (lásd lent).
5. **Újraindítás és ellenőrzés:** megvárja (legfeljebb 4 percig), hogy a bot tényleg elinduljon és betöltse a parancsokat.
   Ha indítási hiba van, vagy nem indul el, a futás **piros** lesz, és a GitHub e-mailt küld róla.

Ha egy változás csak a weboldalt érinti, a bot nem indul újra, de az egyeztetés (3–4.) akkor is lefut.

## Ütemezett szerver-ellenőrzés

A **Szerver-ellenőrzés (Cybrancee)** munkafolyamat (`.github/workflows/server-check-cybrancee.yml`) 6 óránként
lefuttatja az egyeztetést, újraindítás nélkül. Ha eltérést talál, kijavítja (a következő indításkor lép életbe), és
**piros** lesz: ez azt jelenti, hogy valaki vagy valami a GitHubot megkerülve módosította a szerver fájljait. A futás
összefoglalója név szerint felsorolja a fájlokat. Kézzel is indítható: Actions → Szerver-ellenőrzés → Run workflow.

## A bot induláskori fájl-ellenőrzése

A bot indításkor elsőként összeveti a fájljait a telepítési jegyzékkel (`src/services/deployIntegrity.js`):

- Ha minden rendben, a konzolra nem ír semmit (az eredmény a `data/runtime-state.json`-ba kerül, a telepítés onnan ellenőrzi).
- `⚠️ FIGYELEM: a szerver fájljai nem egyeznek…` – felsorolja az eltérő, hiányzó és idegen fájlokat. **Teendő:**
  GitHub → Actions → **Deploy to Cybrancee** → Run workflow, az `audit` ágat választva, a `full` kapcsolót bepipálva.

## Egyszeri beállítás

1. **API-kulcs a panelen:** panel.cybrancee.com → Account → API Credentials → Create.
   Az „Allowed IPs” mezőt hagyd üresen (a GitHub futtatóinak IP-je változik). Másold ki a kulcsot.
2. **Secret a GitHubon:** a repó → Settings → Secrets and variables → Actions → New repository secret.
   Név: `PANEL_API_KEY`, érték: a kulcs.
3. **Első teljes feltöltés:** a repó → Actions → „Deploy to Cybrancee” → Run workflow, az `audit` ágat választva,
   a `full` kapcsolót bepipálva.

## Hasznos tudnivalók

- Egy futás eredménye (feltöltött és törölt fájlok, az egyeztetés, az indulás) az Actions futás összefoglalójában látszik.
- **Csomagok (node_modules):** a telepítés csak a `package.json`-t és a `package-lock.json`-t tölti fel, a csomagokat nem
  cseréli le. Minden telepítés és minden 6 órás ellenőrzés összeveti a szerver csomagjait a `package-lock.json`-nal, és
  figyelmeztet, ha régiek vagy hiányoznak. Ilyenkor:
  1. a panel Startup oldalán kapcsold be az **NPM INSTALL** kapcsolót;
  2. indítsd újra a botot (az első indulás ilyenkor hosszabb);
  3. kapcsold vissza az NPM INSTALL-t;
  4. ellenőrzés: Actions → „Szerver-ellenőrzés (Cybrancee)” → Run workflow; a naplóban ez álljon: „A szerver csomagjai
     frissek”.

  A bot addig a régi csomagokkal fut tovább. Ha viszont **új** csomag került be, nélküle el sem indul: ilyenkor a kapcsolót
  még a telepítés előtt kapcsold be. A telepítő próbája: `node scripts/deploy-test/run.js` (kamu panellel).
- Ha a kulcs lejár vagy kiszivárog, a panelen töröld, hozz létre újat, és frissítsd a secretet.
- A Cybrancee panel IP-szűréssel vagy bot-védelemmel megakadályozhatja az API-hívásokat; ilyenkor a futás 403-mal hibázik.

## Az `.env` megnézése és módosítása (Env config)

A szerveren lévő `.env` beállításait kézzel indítható lépéssel lehet megnézni és egyenként módosítani, a panel megnyitása nélkül
(`.github/workflows/env-config-cybrancee.yml`, ugyanazt a `PANEL_API_KEY` secretet használja, mint a telepítés).

**Indítás:** repo → Actions → **Env config (Cybrancee)** → Run workflow (az `audit` ágat választva):

| Művelet | Mit csinál |
| --- | --- |
| `list` | Kilistázza a beállításokat. Értéket csak akkor mutat, ha a kulcs szerepel a `.env.example` fájlban, nem titkos nevű, és az érték egyszerű (betű, szám, szóköz, pont, vessző, kettőspont, per-jel, kötőjel, aláhúzás) és nem titokszerű. **Minden mást elrejt**, és csak azt írja ki, hogy elrejtve, meg a hosszát. |
| `set` | Egy beállítás átírása vagy hozzáadása (`key` + `value`). |
| `unset` | Egy vagy több beállítás törlése (`key`; több kulcs vesszővel elválasztva, pl. `ROB_MIN_AMOUNT,ROB_MAX_AMOUNT`). Több kulcsnál egy mentés és egy írás készül, és ha bármelyik kulcs nem törölhető, egyiket sem törli. |

A `dry_run` (próbafutás) bepipálásával a futás csak kiírja, mit módosítana: az `.env`-hez nem nyúl, és a botot sem indítja újra.

A `restart` bepipálásával a bot a módosítás után újraindul (a beállítások csak újraindításkor lépnek életbe); ez akkor is megtörténik, ha nem volt mit módosítani
(pl. egy korábbi, sikertelen újraindítás megismétlésére; a `restart` csak `set` / `unset` mellett hat, `list` mellett nem). Utána a telepítőhöz hasonlóan
(legfeljebb 4 percig) megvárja, hogy a bot tényleg elinduljon és betöltse a parancsokat (a `data/runtime-state.json` alapján); indítási hibánál vagy ha nem indul el,
a futás piros. A panel állapotjelzőjét (`running` / `starting`) nem figyeli: ennél a szervernél akkor is `starting`, amikor a bot már rendben fut
(2026-10-20-án emiatt lett tévesen piros egy futás). Ha az újraindítás nem sikerül,
az `.env` a módosított értéken marad (az eredeti a mentésben van, a hibaüzenet kiírja a nevét): futtasd újra a műveletet a régi értékkel, vagy másold vissza a mentést a panelen.

**Mit lehet módosítani:** átírni vagy hozzáadni csak a `.env.example` fájlban felsorolt (akár kikommentezett) beállítást lehet, új beállítást előbb abba kell felvenni.
Törölni (`unset`) az ismeretlen, nem titkos kulcsot is lehet (pl. egy régi, már nem használt beállítást), de annak az értéke sosem íródik ki.
A védelmi kapcsolók (`SECURITY_*`, `ACCOUNT_MIN_AGE_DAYS`, `DATABASE_BACKUP_DISABLED`...) és a rang-/csatornaazonosítók szándékosan átírhatók, mert ez az eszköz fő célja; az értéket a szkript nem vizsgálja (a nyoma a futás összefoglalójában és a mentésben marad). Nem módosítható és nem törölhető:
- titkos jellegű kulcs (pl. `DISCORD_TOKEN`, `MYSQL_*`, `*_API_KEY`, `*_TOKEN`, `*_PASSWORD`, `*_PWD`, `*_PIN`, `*_JWT`, `*WEBHOOK*`, `*_URL`);
- védett kulcs: `GUILD_ID`, `APPLICATION_ID`, `CLIENT_ID`, `DATABASE_PROVIDER`, `RESTRICT_GUILD_ID`;
- útvonal-jellegű kulcs (`*_PATH`, `*_DIR`, `*_FILE`): rossz érték fontos fájlokat vihetne el.

Ezeket a Cybrancee panelen kell beállítani. Az érték is csak egyszerű, nem titokszerű lehet (legfeljebb 200 karakter, nem lehet benne idézőjel,
`#`, `=`, `$`, `@`, `!`, fordított perjel, sortörés), és ha a jelenlegi érték titokszerű, azt sem írja felül, nem törli.

**Biztonsági szabályok:**
- **Titkot soha ne írj a `value` mezőbe**: a GitHub a megadott értéket a lépés fejlécében, a futás adatai között akkor is megőrzi, ha a szkript elutasítja. A szkript saját kimenete és az összefoglaló viszont nem tartalmaz titkot, mert csak a fenti biztonságos alakú értékek íródnak ki.
- Az `.env`-et sosem írja felül egészében: csak a megadott sort cseréli (vagy adja hozzá / törli), a többi sor bájtra pontosan marad (a sorvégek soronként, a záró sortörés hiánya is; a módosított sor `export` előtagja megmarad, a sor végén álló megjegyzése viszont elvész). Egyetlen kivétel: ha egy záró sortörés nélküli CRLF fájl utolsó sora törlődik, az új utolsó sor végén egy CR maradhat (a dotenv-nek ez nem számít). Ha a kulcs kétszer szerepel, vagy többsoros értékű, nem nyúl hozzá.
- Ha az `.env` szokatlan (HTML-oldal, üres, nem UTF-8, NUL karakter, magányos CR sorvég, lezáratlan idézőjel, nincs benne `DISCORD_TOKEN`/`GUILD_ID`), semmit nem csinál, és hibát jelez. A fájl elején álló BOM jelet (Windowsos szerkesztők teszik oda; a dotenv figyelmen kívül hagyja) megőrzi.
- Módosítás előtt mentést készít a szerver gyökerébe (`.env.bak-ÉÉÉÉHHNN-ÓÓPPMM`, az utolsó 5-öt tartja meg, a mentést visszaolvasva ellenőrzi), a mentés után, az írás előtt újra beolvassa a fájlt (ha közben megváltozott, megáll; a pár másodperces ablakot a panel API nem teszi teljesen kizárhatóvá, ezért egyszerre csak egy szerkesztés legyen folyamatban), és írás után visszaolvassa. Az írás ellenőrzéséig bármilyen hibánál vagy megszakításnál visszaállítja az eredetit, és a visszaállítás sikerét is ellenőrzi. Ha az sem sikerül, piros hibában kiírja, melyik `.env.bak-…` fájlt kell a panelen `.env` néven visszamásolni.
- A `.env.bak-…` mentések a **teljes `.env`-et tartalmazzák, titkokkal együtt** (a szerveren, nem a GitHubon). Token-csere után a régi mentéseket érdemes a panelen törölni.
- Csak az `audit` ágról fut. Ez balesetvédelem, nem hozzáférési határ: a munkafolyamatot bárki elindíthatja, akinek írási joga van a repóhoz. Ha ennél erősebb védelem kell, a `PANEL_API_KEY`-t GitHub Environmentbe lehet tenni, `audit` ágra korlátozva és kötelező jóváhagyóval.
- Egyszerre egy módosítást indíts, és utána nézd meg az eredményt (a telepítés külön sorban fut, nem várja be ezt).

Az eredmény (a beállítások listája, a módosítás régi → új értéke) a futás összefoglalójában is látszik.

## A weboldal közzététele (Cloudflare Pages)

A `website/` mappa változásai (cs2hun.hu) az `audit` ágba kerülés után **automatikusan élesre mennek**
(`.github/workflows/website-deploy.yml`, Cloudflare Pages `cs2hun` projekt, a bot telepítésétől függetlenül). Kézzel is indítható:
Actions → **Deploy website (Cloudflare Pages)** → Run workflow (az `audit` ágat választva).

**Egyszeri beállítás (a tulajdonos végzi, a kulcsot senkinek nem kell megmutatni):**
1. Cloudflare (dash.cloudflare.com) → jobb felül a profil → **My Profile → API Tokens → Create Token → Create Custom Token**.
   Jogosultság: **Account → Cloudflare Pages → Edit**, a fiók: a saját fiókod. Create Token, a kulcsot másold ki (csak egyszer látszik).
2. A fiók azonosítója: Cloudflare → **Workers & Pages → Overview**, jobb oldalt az **Account ID** (vagy a böngésző címsorában a `dash.cloudflare.com/` utáni hosszú szám-betű sor).
3. GitHub → a repó → **Settings → Secrets and variables → Actions → New repository secret**, kétszer:
   - név: `CLOUDFLARE_API_TOKEN`, érték: a kimásolt kulcs
   - név: `CLOUDFLARE_ACCOUNT_ID`, érték: az Account ID

**Mit csinál egy futás:**
- Ha a két secret valamelyike hiányzik, érthető hibaüzenettel megáll (semmi nem kerül fel).
- Feltöltés előtt ellenőrzi a weboldalt (`.github/scripts/website-check.mjs`): érvényes-e minden JSON-LD, nincs-e beágyazott stílus vagy script (a szigorú CSP letiltaná), léteznek-e a helyi hivatkozások, és naprakész-e a CSS/JS hivatkozások `?v=` ujjlenyomata. Hibás oldal nem kerül élesre.
  Elavult ujjlenyomatnál (egy CSS/JS fájl változott, a HTML-ek nem) a javítás: `cd website && node scripts/stamp-assets.mjs`, majd commit.
  Ugyanez az ellenőrzés a PR-okon is lefut (Tesztek → „Weboldal-ellenőrzés”), így a hiba már merge előtt kiderül.
- Majd `wrangler pages deploy --branch main --project-name cs2hun`: ugyanaz, mint a kézi `npm run deploy` a `website` mappából (a `functions/` mappa, vagyis az élő `/api/stats` is felmegy), csak az ujjlenyomatokat nem írja át, hanem a fenti ellenőrzés megköveteli, hogy a commit már naprakészen tartalmazza őket.

**Visszaállítás, ha egy változat rossz lett:** Cloudflare → Workers & Pages → `cs2hun` → **Deployments** → a korábbi, jó változat mellett **Rollback to this deployment** (azonnali, nem kell hozzá kód).

**Figyelem az első közzétételnél:** az `audit` ág weboldala az eddig közzé nem tett korábbi változásokat is tartalmazza (a „A bot” szekció, a nyerőgép-frissítés, a Biztonság oldal), ezek az első futással együtt kerülnek fel.

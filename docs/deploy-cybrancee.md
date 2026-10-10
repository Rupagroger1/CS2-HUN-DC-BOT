# Automatikus telepites a Cybrancee szerverre

Minden alkalommal, amikor egy valtozas bekerul az `audit` agba, a GitHub Actions
(`.github/workflows/deploy-cybrancee.yml`) automatikusan:

1. szintaxis-ellenorzest futtat a `src/` mappan (hibas kod nem kerul fel a szerverre),
2. a megvaltozott fajlokat feltolti a Cybrancee panel API-jan at,
3. ujrainditja a botot.

Csak a `src/` mappa es a `package.json` / `package-lock.json` erintett. A `data/` mappa
(kredit-allapot, mentesek) es az `.env` **soha nem** kerul felulirasra.

## Egyszeri beallitas

1. **API-kulcs a panelen:** panel.cybrancee.com -> Account -> API Credentials -> Create.
   Az "Allowed IPs" mezot hagyd uresen (a GitHub futtatok IP-je valtozik). Masold ki a kulcsot.
2. **Secret a GitHubon:** a repo -> Settings -> Secrets and variables -> Actions ->
   New repository secret. Nev: `PANEL_API_KEY`, ertek: a kulcs.
3. **Elso teljes feltoltes:** a repo -> Actions -> "Deploy to Cybrancee" -> Run workflow,
   az `audit` agat valasztva, a `full` kapcsolot bepipalva.

Ettol kezdve minden `audit` agba kerulo valtozas magatol feltoltodik.

## Hasznos tudnivalok

- A munkafolyamat eredmenye (feltoltott fajlok, a szerver allapota) az Actions futas
  osszefoglalojaban latszik.
- Ha a `package.json` megvaltozik, a futas figyelmeztet: ilyenkor a panel Startup oldalan
  kapcsold be az **NPM INSTALL** kapcsolot, hogy az uj csomagok telepuljenek.
- Ha a kulcs lejar vagy kiszivarog, a panelen told, hozz letre ujat, es frissitsd a secretet.
- A Cybrancee panel IP-szuressel vagy bot-vedelemmel megakadalyozhatja az API-hivasokat;
  ilyenkor a futas 403-mal hibazik, a `Feltoltes es ujrainditas` lepesben.

## Az `.env` megnézése és módosítása (Env config)

A szerveren lévő `.env` beállításait kézzel indítható lépéssel lehet megnézni és egyenként módosítani, a panel megnyitása nélkül
(`.github/workflows/env-config-cybrancee.yml`, ugyanazt a `PANEL_API_KEY` secretet használja, mint a telepítés).

**Indítás:** repo → Actions → **Env config (Cybrancee)** → Run workflow (az `audit` ágat választva):

| Művelet | Mit csinál |
| --- | --- |
| `list` | Kilistázza a beállításokat. Értéket csak akkor mutat, ha a kulcs szerepel a `.env.example` fájlban, nem titkos nevű, és az érték egyszerű (betű, szám, szóköz, pont, vessző, kettőspont, per-jel, kötőjel, aláhúzás) és nem titokszerű. **Minden mást elrejt**, és csak azt írja ki, hogy elrejtve, meg a hosszát. |
| `set` | Egy beállítás átírása vagy hozzáadása (`key` + `value`). |
| `unset` | Egy beállítás törlése (`key`). |

A `restart` bepipálásával a bot a módosítás után újraindul (a beállítások csak újraindításkor lépnek életbe); ez akkor is megtörténik, ha nem volt mit módosítani
(pl. egy korábbi, sikertelen újraindítás megismétlésére). A lépés ~10 másodpercenként legfeljebb egy percig várja, hogy a szerver `running` állapotú legyen,
különben piros lesz a futás. Ez nem bizonyítja, hogy a bot stabilan fut: a módosítás után nézd meg a Discordon vagy a panel konzolján. Ha az újraindítás nem sikerül,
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
- Feltöltés előtt ellenőrzi a weboldalt (`.github/scripts/website-check.mjs`): érvényes-e minden JSON-LD, nincs-e beágyazott stílus vagy script (a szigorú CSP letiltaná), léteznek-e a helyi hivatkozások. Hibás oldal nem kerül élesre.
- Majd `wrangler pages deploy --branch main --project-name cs2hun`: ugyanaz, mint a kézi `npm run deploy` a `website` mappából (a `functions/` mappa, vagyis az élő `/api/stats` is felmegy).

**Visszaállítás, ha egy változat rossz lett:** Cloudflare → Workers & Pages → `cs2hun` → **Deployments** → a korábbi, jó változat mellett **Rollback to this deployment** (azonnali, nem kell hozzá kód).

**Figyelem az első közzétételnél:** az `audit` ág weboldala az eddig közzé nem tett korábbi változásokat is tartalmazza (a „A bot” szekció, a nyerőgép-frissítés, a Biztonság oldal), ezek az első futással együtt kerülnek fel.

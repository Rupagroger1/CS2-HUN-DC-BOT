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

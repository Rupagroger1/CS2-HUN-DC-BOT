# Külső mentés, hibafigyelés és GitHub-védelem

A kód mindenhez kész, de csak akkor működik, ha az itteni beállítások megvannak. Beállítás nélkül a bot úgy fut, mint eddig.

**Titkot (kulcs, jelszó, DSN, életjel-cím) csak a Cybrancee-panelen a `.env` fájlba, illetve a GitHub Secrets közé írj. A chatbe,
a repóba és az „Env config” munkafolyamatba soha.** Az `.env` módosítása után a botot újra kell indítani.

## 1. Külső, titkosított mentés (privát GitHub-repó)

A bot minden sikeres adatbázis-mentést (6 óránként és induláskor) titkosítva a privát `Rupagroger1/cs2-hun-mentes` repóba is
feltölt (Releases → „Adatbázis-mentések”). Ingyenes, bankkártya nem kell. Ugyanannyi mentés marad meg, mint a tárhelyen: a
legutóbbi 12, 14 napig napi egy, 8 hétig heti egy. Ha a feltöltés nem sikerül, a biztonsági csatornában riasztás jön.
Nyilvános repóba a bot nem tölt fel.

1. **Repó:** GitHub → New repository → név: `cs2-hun-mentes`, **Private**. Más nem kell bele.
2. **Kulcs:** GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token:
   - Repository access: **Only select repositories** → csak a `cs2-hun-mentes`;
   - Permissions → Repository permissions → **Contents: Read and write**. Más jog nem kell.
   - Ha lejáratot állítasz be, lejárat után a feltöltés leáll, és a bot riaszt.
3. **`.env` a bot szerverén:** `OFFSITE_BACKUP_TOKEN` = a kulcs; `OFFSITE_BACKUP_PASSPHRASE` = saját, legalább 20 karakteres jelszó,
   `#` és idézőjel nélkül. Utána a bot újraindítása.
4. **A jelszót mentsd el jelszókezelőbe is.** Ha a tárhely elveszik, és a jelszó csak ott volt meg, a külső mentések sem
   nyithatók ki. (A GitHub-kulcs pótolható, a jelszó nem.)
5. **Ellenőrzés:** újraindítás után a repó Releases oldalán megjelenik egy `db-backup-….json.gz.enc` fájl.

Aki a kulcsot megszerzi, a külső mentéseket törölni tudja, elolvasni nem. A helyi mentések ettől függetlenül megvannak.

Visszaállítás belőle: `docs/visszaallitas.md`.

## 2. Életjel (Healthchecks.io)

Akkor is értesít, ha az egész tárhely áll, és a bot nem tudna szólni. Négy figyelés kell (Add Check), a „Ping URL” ide kerül:

| Figyelés | Period | Grace | Hova kerül a cím |
| --- | --- | --- | --- |
| Bot | 5 perc | 10 perc | `.env`: `HEALTHCHECK_BOT_URL` |
| Adatbázis-mentés | 6 óra | 1 óra | `.env`: `HEALTHCHECK_BACKUP_URL` |
| Szerver-ellenőrzés | 6 óra | 3 óra | GitHub secret: `HEALTHCHECK_SERVER_CHECK_URL` |
| Játékszerver-frissítés | 3 óra | 3 óra | GitHub secret: `HEALTHCHECK_GAME_SERVER_URL` |

A GitHub secret helye: a repó → Settings → Secrets and variables → Actions → New repository secret. A mentés figyelése akkor is
hibát jelez, ha a helyi mentés jó, de a külső másolat nem sikerült.

## 3. Hibajelentés (Sentry)

1. sentry.io → regisztráció, adattárolás: **EU** → új projekt, platform: **Node.js**. Csomagot nem kell telepíteni.
2. A projekt → Settings → Client Keys (DSN) → a DSN az `.env`-be: `SENTRY_DSN`.

Mi megy ki: a hiba szövege, a kódsorok és a parancs neve. Felhasználó és üzenet nem; az azonosítókat, IP- és e-mail-címeket,
hivatkozásokat és kulcsokat a bot kitakarja. Ugyanaz a hiba 10 percenként egyszer, naponta összesen legfeljebb 100 jelentés megy ki.
A weboldal nincs bekötve.

## 4. GitHub-védelem

**A repó → Settings → Advanced Security:** kapcsold be ezeket: **Dependabot alerts**, **Dependabot security updates**,
**Secret Protection** (secret scanning), **Push protection**.

**Az `audit` ág szabálya:** töltsd le a repóból a `.github/rulesets/audit.json` fájlt, majd Settings → Rules → Rulesets →
New ruleset → **Import a ruleset** → a fájl → **Create**. Ettől az `audit` ágba csak PR-ral, sikeres tesztekkel kerülhet kód, és az ág
nem törölhető. Jóváhagyó nem kell, így a merge ugyanúgy megy, mint eddig. Ha egy teszt neve változik a
`.github/workflows/tests.yml` fájlban, a szabályban is át kell írni.

**Már bekapcsolva, teendő nélkül:** a CodeQL (`.github/workflows/codeql.yml`; találatok: Security → Code scanning) és a Dependabot havi,
összevont frissítései (`.github/dependabot.yml`). A bot npm-frissítésének merge-elése után a szerveren NPM INSTALL kell
(`docs/deploy-cybrancee.md`).

## Próba

`node scripts/external-test/run.js` – titkosítás, feltöltés, visszaállítás üres tárhelyen, életjel, hibajelentés, kamu
kiszolgálókkal. A CI minden PR-on lefuttatja.

# Külső mentés, hibafigyelés és GitHub-védelem

A kód mindenhez kész, de csak akkor működik, ha az itteni beállítások megvannak. Beállítás nélkül a bot úgy fut, mint eddig.

**Titkot (kulcs, jelszó, DSN, életjel-cím) csak a Cybrancee-panelen a `.env` fájlba, illetve a GitHub Secrets közé írj. A chatbe,
a repóba és az „Env config” munkafolyamatba soha.** Az `.env` módosítása után a botot újra kell indítani.

## 1. Külső, titkosított mentés (Cloudflare R2)

A bot minden sikeres adatbázis-mentést (6 óránként és induláskor) titkosítva a Cloudflare R2-re is feltölt. A Cloudflare a
tartalmát nem tudja elolvasni. Ha a feltöltés nem sikerül, a biztonsági csatornában riasztás jön.

1. **Tároló:** Cloudflare → **R2 object storage** → Create bucket. Név: `cs2hun-mentes`, Location: **Specify jurisdiction →
   European Union**. (Az R2 bekapcsolásához fizetési mód kell; 10 GB-ig ingyenes.)
2. **Törlésvédelem:** a tároló → Settings → **Bucket lock rules** → Add: minden fájlra, **30 nap**. Eddig senki nem törölheti,
   a bot kulcsával sem.
3. **Régiek törlése:** ugyanott **Object lifecycle rules** → Add: törlés **60 nap** után. (A helyi mentések is 8 hétig
   maradnak meg.)
4. **Kulcs:** R2 → Account Details → API Tokens → **Manage** → Create Account API token → **Object Read & Write**, csak a
   `cs2hun-mentes` tárolóra.
5. **`.env` a bot szerverén:**

   | Beállítás | Érték |
   | --- | --- |
   | `OFFSITE_BACKUP_URL` | `https://<fiókazonosító>.eu.r2.cloudflarestorage.com/cs2hun-mentes` |
   | `OFFSITE_BACKUP_ACCESS_KEY` | Access Key ID |
   | `OFFSITE_BACKUP_SECRET_KEY` | Secret Access Key |
   | `OFFSITE_BACKUP_PASSPHRASE` | saját, legalább 20 karakteres jelszó, `#` és idézőjel nélkül |

6. **A jelszót és a két kulcsot mentsd el jelszókezelőbe is.** Ha a tárhely elveszik, és a jelszó csak ott volt meg, a külső
   mentések sem nyithatók ki.
7. **Ellenőrzés:** újraindítás után a tárolóban megjelenik egy `db-backup-….json.gz.enc` fájl.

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

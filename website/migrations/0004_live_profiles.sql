-- Élő adat, játékosprofilok, profilkártya-képek, Discord-kattintások, a profilból kért rangkártya-szerkesztő.
-- A tulajdonos jóváhagyásával (2026. november). A függvények az első kérésnél maguk is létrehozzák őket
-- (lib/arenaApi.js, ensureArenaSchema), így élesítéskor nem kell külön lépés. A bot MySQL-adatbázisához nem nyúl.
-- site_live: kulcs → JSON. „live”: a bot 30 mp-enként (online, hangban, az aréna állapota, a friss párbajok);
--   „arena_ranks”: a profilok helyezései (slug → helyezés), a profilszinkron írja.
CREATE TABLE IF NOT EXISTS site_live (key TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at INTEGER NOT NULL);
-- arena_profiles: játékosonként a nyilvános profil (cs2hun.hu/jatekos/<slug>). A slug a SteamID-ből a bot titkával
--   képzett rövid lenyomat; a SteamID csak itt van (a saját profil megkereséséhez), a weboldal nem mutatja.
CREATE TABLE IF NOT EXISTS arena_profiles (slug TEXT PRIMARY KEY, steamid TEXT NOT NULL, body TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS arena_profiles_steamid ON arena_profiles (steamid);
-- arena_cards: a profil megosztási képe (JPEG, base64), a bot rajzolja; a version változásakor cserélődik.
CREATE TABLE IF NOT EXISTS arena_cards (slug TEXT PRIMARY KEY, version TEXT NOT NULL, image TEXT NOT NULL, updated_at INTEGER NOT NULL);
-- discord_clicks: naponta (magyar idő) és forrásonként (?src=…) a /discord link kattintásai.
CREATE TABLE IF NOT EXISTS discord_clicks (day TEXT NOT NULL, source TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (day, source));
-- card_requests: a profilból (Steam-belépéssel) kért rangkártya-szerkesztő; a bot a linket az összekötött Discord-tagnak
--   küldi privát üzenetben, a böngésző csak az állapotot látja.
CREATE TABLE IF NOT EXISTS card_requests (request_id TEXT PRIMARY KEY, steamid TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS card_requests_status ON card_requests (status, created_at);
CREATE INDEX IF NOT EXISTS card_requests_steamid ON card_requests (steamid, created_at);

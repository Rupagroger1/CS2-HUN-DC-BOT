-- Skinválasztó (/skins). A tulajdonos jóváhagyásával (2026. október): két tábla, a játékszerver adatbázisához nem nyúl.
-- skin_sessions: Steam-belépés után a böngésző munkamenete. Csak a kulcs SHA-256 lenyomata van itt, maga a kulcs a
--   böngészőben marad (localStorage), így egy adatbázis-mentésből sem lehet belépni.
-- skin_selections: játékosonként a weboldalon választott skinek (JSON). A játékszerver CS2HUN pluginja kérdezi le a fent
--   lévő játékosokét, és beírja a WeaponPaints tábláiba.
-- A függvények az első kérésnél maguk is lefuttatják (lib/skinsApi.js, ensureSchema), így külön alkalmazás nélkül is működik.
CREATE TABLE IF NOT EXISTS skin_sessions (
  token_hash TEXT PRIMARY KEY,
  steamid TEXT NOT NULL,
  name TEXT,
  avatar TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS skin_sessions_steamid ON skin_sessions (steamid);
CREATE INDEX IF NOT EXISTS skin_sessions_expires ON skin_sessions (expires_at);

CREATE TABLE IF NOT EXISTS skin_selections (
  steamid TEXT PRIMARY KEY,
  loadout TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Discord–Steam párosítás (/parositas, a bot /párosítás parancsa). A tulajdonos jóváhagyásával (2026-11-18).
-- steam_link_sessions: a folyamatban lévő párosítások. A kódnak és a Steam-belépési kísérletnek csak a SHA-256
--   lenyomata van itt; a Discord-név és -profilkép az oldalon mutatja, kit köt össze a link. Egy munkamenet legfeljebb
--   15 percig él, és utána legkésőbb 15 perccel törlődik (lib/linkApi.js). Az összekötés maga a bot adatbázisába kerül.
-- A függvények az első kérésnél maguk is létrehozzák (lib/linkApi.js, ensureLinkSchema), így élesítéskor nem kell külön lépés.
CREATE TABLE IF NOT EXISTS steam_link_sessions (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  discord_name TEXT NOT NULL,
  discord_avatar TEXT,
  status TEXT NOT NULL,
  attempt_hash TEXT,
  steamid TEXT,
  steam_name TEXT,
  steam_avatar TEXT,
  message TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS steam_link_sessions_user ON steam_link_sessions (user_id);
CREATE INDEX IF NOT EXISTS steam_link_sessions_attempt ON steam_link_sessions (attempt_hash);
CREATE INDEX IF NOT EXISTS steam_link_sessions_status ON steam_link_sessions (status, expires_at);

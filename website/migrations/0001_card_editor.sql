-- Rangkártya-szerkesztő (/kartya). Kreditet és tulajdont itt nem tárolunk: az a bot MySQL-adatbázisában van.
-- card_sessions: a bot nyitja (személyes link, 15 perc), a benne lévő állapotot (egyenleg, tulajdon, felszerelés)
--   a bot írja és frissíti minden mentés után.
-- card_orders: a weboldal írja („ezt szeretném viselni”), a bot dolgozza fel és írja vissza az eredményt.
CREATE TABLE IF NOT EXISTS card_sessions (
  sid TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  state TEXT NOT NULL,
  profile TEXT NOT NULL,
  catalog TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS card_sessions_user ON card_sessions (user_id);
CREATE INDEX IF NOT EXISTS card_sessions_expires ON card_sessions (expires_at);

CREATE TABLE IF NOT EXISTS card_orders (
  order_id TEXT PRIMARY KEY,
  sid TEXT NOT NULL,
  selection TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS card_orders_status ON card_orders (status, created_at);
CREATE INDEX IF NOT EXISTS card_orders_sid ON card_orders (sid);

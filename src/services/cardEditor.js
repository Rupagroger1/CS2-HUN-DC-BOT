// Rangkártya-szerkesztő (weboldal, /kartya): a szerkesztő állapota és a mentés.
//
// A weboldal csak azt küldi el, mit szeretne viselni a tag (téma, keret, fény, saját kiemelőszín). Az árat, a
// tulajdont és az egyenleget itt ellenőrizzük, és a hiányzó elemek megvétele, a kredit levonása és a felszerelés
// egyetlen tranzakcióban történik. Ugyanazok a shop_purchases sorok és ugyanaz a feltételes levonás, mint a /boltban,
// így a /boltban és a weboldalon vett elemek egyformán „megvannak”. Ha egy mentés kétszer érkezik be (pl. a bot
// újraindul a feldolgozás közben), a második már nem fizet: minden elem megvan, csak a felszerelés ismétlődik.
const { initDatabase, withTransaction } = require('../database');
const { CARD_THEME_CATALOG } = require('./cardThemeShop');
const { CATALOG: AVATAR_DECO_CATALOG } = require('./avatarDecoShop');
const { normalizeAccentColor, isReadableAccentColor } = require('./cardAccent');

const THEME_PREFIX = 'card-theme:';
const DECO_PREFIX = 'avatar-deco:';
const ACCENT_ITEM_ID = 'card-accent:custom';

function positiveIntEnv(name, fallback) {
  const raw = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

// A saját kiemelőszín egyszeri feloldása; utána a szín bármikor ingyen cserélhető.
const ACCENT_PRICE = positiveIntEnv('CARD_ACCENT_PRICE', 50_000);

const THEMES = new Map(CARD_THEME_CATALOG.map((entry) => [entry.themeId, entry]));
const DECOS = {
  frame: new Map(AVATAR_DECO_CATALOG.filter((entry) => entry.slot === 'frame').map((entry) => [entry.itemId, entry])),
  glow: new Map(AVATAR_DECO_CATALOG.filter((entry) => entry.slot === 'glow').map((entry) => [entry.itemId, entry])),
};

const editLocks = new Set();

class CardEditorError extends Error {
  constructor(message, code = 'card_editor_error', details = null) {
    super(message);
    this.name = 'CardEditorError';
    this.code = code;
    this.details = details;
  }
}

function formatNumber(value) {
  return String(Math.max(0, Math.floor(Number(value ?? 0)))).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

// A weboldalnak küldött katalógus: csak a név és az ár (a megjelenés a böngészős rajzolóban van).
function getCardEditorCatalog() {
  return {
    themes: CARD_THEME_CATALOG.map(({ themeId, name, price, tier, tierLabel }) => ({ id: themeId, name, price, tier, tierLabel })),
    frames: [...DECOS.frame.values()].map(({ itemId, name, price }) => ({ id: itemId, name, price })),
    glows: [...DECOS.glow.values()].map(({ itemId, name, price }) => ({ id: itemId, name, price })),
    accent: { price: ACCENT_PRICE },
  };
}

async function ensureUserRow(db, guildId, userId) {
  await db.run(
    `
      INSERT INTO user_stats (guild_id, user_id)
      VALUES (?, ?)
      ON CONFLICT(guild_id, user_id) DO NOTHING
    `,
    guildId,
    userId,
  );
}

async function readAccount(db, guildId, userId) {
  return db.get(
    `
      SELECT credit_balance AS balance,
             equipped_card_theme_id AS theme,
             equipped_avatar_frame_id AS frame,
             equipped_avatar_glow_id AS glow,
             card_accent_color AS accent
      FROM user_stats
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );
}

async function readOwned(db, guildId, userId) {
  const rows = await db.all(
    `
      SELECT shop_item_id AS shopItemId
      FROM shop_purchases
      WHERE guild_id = ? AND user_id = ? AND status = 'completed'
        AND (shop_item_id LIKE ? OR shop_item_id LIKE ? OR shop_item_id = ?)
    `,
    guildId,
    userId,
    `${THEME_PREFIX}%`,
    `${DECO_PREFIX}%`,
    ACCENT_ITEM_ID,
  );
  const owned = { themes: new Set(), frames: new Set(), glows: new Set(), accent: false };
  for (const { shopItemId } of rows ?? []) {
    if (shopItemId === ACCENT_ITEM_ID) {
      owned.accent = true;
    } else if (shopItemId.startsWith(THEME_PREFIX)) {
      owned.themes.add(shopItemId.slice(THEME_PREFIX.length));
    } else if (shopItemId.startsWith(`${DECO_PREFIX}frame:`)) {
      owned.frames.add(shopItemId.slice(`${DECO_PREFIX}frame:`.length));
    } else if (shopItemId.startsWith(`${DECO_PREFIX}glow:`)) {
      owned.glows.add(shopItemId.slice(`${DECO_PREFIX}glow:`.length));
    }
  }
  return owned;
}

function toState(account, owned) {
  return {
    balance: Number(account?.balance ?? 0),
    equipped: {
      theme: account?.theme ?? null,
      frame: account?.frame ?? null,
      glow: account?.glow ?? null,
      accent: normalizeAccentColor(account?.accent),
    },
    owned: {
      themes: [...owned.themes],
      frames: [...owned.frames],
      glows: [...owned.glows],
      accent: owned.accent,
    },
  };
}

async function getCardEditorState({ guildId, userId }) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);
  const [account, owned] = await Promise.all([readAccount(db, guildId, userId), readOwned(db, guildId, userId)]);
  return toState(account, owned);
}

// A kért állapot formai ellenőrzése (az árak és a tulajdon a tranzakcióban dőlnek el).
function parseSelection(selection) {
  if (!selection || typeof selection !== 'object') {
    throw new CardEditorError('Hibás kérés.', 'invalid_selection');
  }
  const pick = (key) => {
    const value = selection[key];
    if (value === null || value === undefined || value === '') return null;
    if (typeof value !== 'string' || value.length > 96) throw new CardEditorError('Hibás kérés.', 'invalid_selection');
    return value;
  };
  const accentRaw = pick('accent');
  const accent = accentRaw === null ? null : normalizeAccentColor(accentRaw);
  if (accentRaw !== null && !accent) {
    throw new CardEditorError('Érvénytelen szín.', 'invalid_accent');
  }
  if (accent && !isReadableAccentColor(accent)) {
    throw new CardEditorError('Ez a szín túl sötét, nem látszana a kártyán. Válassz világosabbat.', 'accent_too_dark');
  }
  return { theme: pick('theme'), frame: pick('frame'), glow: pick('glow'), accent };
}

// Ismeretlen azonosító (pl. egy már nem árult, de felszerelt téma) csak akkor maradhat, ha nem változik.
function assertKnown(value, current, catalog, label) {
  if (value !== null && value !== current && !catalog.has(value)) {
    throw new CardEditorError(`Ismeretlen ${label}.`, 'unknown_item');
  }
}

async function applyCardEditorSelection({ guildId, userId, selection }) {
  const wanted = parseSelection(selection);
  const lockKey = `${guildId}:${userId}`;
  if (editLocks.has(lockKey)) {
    throw new CardEditorError('Egy előző mentésed még folyamatban van.', 'pending');
  }
  editLocks.add(lockKey);

  try {
    const db = await initDatabase();
    return await withTransaction('cardEditorApply', async () => {
      await ensureUserRow(db, guildId, userId);
      const [account, owned] = await Promise.all([readAccount(db, guildId, userId), readOwned(db, guildId, userId)]);

      assertKnown(wanted.theme, account?.theme ?? null, THEMES, 'téma');
      assertKnown(wanted.frame, account?.frame ?? null, DECOS.frame, 'keret');
      assertKnown(wanted.glow, account?.glow ?? null, DECOS.glow, 'fény');

      const purchases = [];
      const theme = wanted.theme ? THEMES.get(wanted.theme) : null;
      if (theme && !owned.themes.has(theme.themeId)) {
        purchases.push({
          shopItemId: `${THEME_PREFIX}${theme.themeId}`,
          label: `${theme.name} téma`,
          price: theme.price,
          snapshot: { themeId: theme.themeId, name: theme.name, price: theme.price },
          reward: { type: 'card_theme', themeId: theme.themeId },
          own: () => owned.themes.add(theme.themeId),
        });
      }
      for (const slot of ['frame', 'glow']) {
        const entry = wanted[slot] ? DECOS[slot].get(wanted[slot]) : null;
        const ownedSet = slot === 'frame' ? owned.frames : owned.glows;
        if (entry && !ownedSet.has(entry.itemId)) {
          purchases.push({
            shopItemId: `${DECO_PREFIX}${slot}:${entry.itemId}`,
            label: entry.name,
            price: entry.price,
            snapshot: { slot, itemId: entry.itemId, name: entry.name, price: entry.price },
            reward: { type: 'avatar_deco', slot, itemId: entry.itemId },
            own: () => ownedSet.add(entry.itemId),
          });
        }
      }
      if (wanted.accent && !owned.accent) {
        purchases.push({
          shopItemId: ACCENT_ITEM_ID,
          label: 'Saját kiemelőszín',
          price: ACCENT_PRICE,
          snapshot: { name: 'Saját kiemelőszín', price: ACCENT_PRICE },
          reward: { type: 'card_accent' },
          own: () => { owned.accent = true; },
        });
      }

      const total = purchases.reduce((sum, purchase) => sum + purchase.price, 0);
      const balance = Number(account?.balance ?? 0);
      if (balance < total) {
        throw new CardEditorError(
          `Még ${formatNumber(total - balance)} kredit hiányzik.`,
          'insufficient_credits',
          { missing: total - balance },
        );
      }
      if (total > 0) {
        const debit = await db.run(
          `
            UPDATE user_stats
            SET credit_balance = credit_balance - ?
            WHERE guild_id = ? AND user_id = ? AND credit_balance >= ?
          `,
          total,
          guildId,
          userId,
          total,
        );
        if (!debit?.changes) {
          throw new CardEditorError('Nincs elég kredited.', 'insufficient_credits');
        }
      }

      const now = Date.now();
      for (const purchase of purchases) {
        // eslint-disable-next-line no-await-in-loop
        await db.run(
          `
            INSERT INTO shop_purchases (
              guild_id, user_id, shop_item_id, item_snapshot_json, price_paid,
              status, reward_state_json, fulfillment_error,
              purchased_at, fulfilled_at, expires_at, refunded_at
            )
            VALUES (?, ?, ?, ?, ?, 'completed', ?, NULL, ?, ?, NULL, NULL)
          `,
          guildId,
          userId,
          purchase.shopItemId,
          JSON.stringify({ ...purchase.snapshot, source: 'web-editor' }),
          purchase.price,
          JSON.stringify(purchase.reward),
          now,
          now,
        );
        purchase.own();
      }

      await db.run(
        `
          UPDATE user_stats
          SET equipped_card_theme_id = ?,
              equipped_avatar_frame_id = ?,
              equipped_avatar_glow_id = ?,
              card_accent_color = ?
          WHERE guild_id = ? AND user_id = ?
        `,
        wanted.theme,
        wanted.frame,
        wanted.glow,
        wanted.accent,
        guildId,
        userId,
      );

      const after = await readAccount(db, guildId, userId);
      return {
        spent: total,
        bought: purchases.map((purchase) => purchase.label),
        state: toState(after, owned),
      };
    });
  } finally {
    editLocks.delete(lockKey);
  }
}

module.exports = {
  ACCENT_PRICE,
  CardEditorError,
  getCardEditorCatalog,
  getCardEditorState,
  applyCardEditorSelection,
};

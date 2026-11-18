// Rangkártya-szerkesztő: a Discord és a weboldal (cs2hun.hu/kartya) összekötése.
//
// 1. A „Rangkártya szerkesztése” gomb (/rank, /bolt) egy személyes munkamenetet nyit: a bot feltölti a weboldalra
//    (/api/card/session) a tag kártyájának adatait, az egyenlegét, a tulajdonát és a katalógust, és rejtett üzenetben
//    elküldi a linket (…/kartya#<azonosító>). A link 15 percig él, csak ehhez a taghoz tartozik, és egy újabb gombnyomás
//    érvényteleníti az előzőt.
// 2. A weboldal a mentést (a kívánt állapotot) a saját adatbázisába (D1) teszi. A bot ezt kérdezi le (/api/card/poll):
//    amíg van nyitott munkamenet, 1,5 másodpercenként, egyébként percenként. A feldolgozás után az eredményt és az új
//    állapotot visszaküldi (/api/card/result).
// 3. A weboldali játékosprofilról is kérhető (Steam-belépéssel, cs2hun.hu/jatekos/…): a kérés a lekérdezés válaszában
//    jön (requests). A bot a Steam-fiókhoz a /párosítás paranccsal összekötött tagnak privát üzenetben küldi el ugyanazt a
//    személyes linket, mint a gombnál; a böngésző a linket nem kapja meg, csak az eredményt (sent, unlinked, ambiguous,
//    dm_closed, error). Így a szerkesztőt csak a Discord-fiók gazdája nyithatja meg. Ha a weboldal élő adatának
//    feltöltése (arenaWebsite.js) függő kérést jelez, a bot azonnal lekérdez (pollSoon).
// Az adatbázis így most sem kerül ki a netre: a weboldal csak kérést küld, a kreditet a bot vonja le (cardEditor.js).
// Ugyanaz a titok védi, mint a weboldal-szinkront (WEBSITE_SYNC_TOKEN), és ugyanarra a címre megy (WEBSITE_SYNC_URL).
const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} = require('discord.js');
const {
  CardEditorError,
  getCardEditorCatalog,
  getCardEditorState,
  applyCardEditorSelection,
} = require('./cardEditor');
const { isDatabaseUnavailableError } = require('../database');

const OPEN_BUTTON_ID = 'card-editor:open';
const SESSION_TTL_MS = 15 * 60_000;
// Lekérdezési ritmus: gyorsan (1,5 mp) csak közvetlenül a link megnyitása és egy mentés után kérdezünk, amikor a tag
// épp ment (vagy újra menteni fog); nyitott szerkesztő mellett egyébként 4 mp-enként, nyitott szerkesztő nélkül percenként.
// Minden kérés a weboldal (Cloudflare) napi függvénykeretéből fogy, ezért nem kérdezünk folyamatosan 1,5 mp-enként.
const FAST_POLL_MS = 1500;
const ACTIVE_POLL_MS = 4000;
const SLOW_POLL_MS = 60_000;
const FAST_AFTER_OPEN_MS = 20_000;
const FAST_AFTER_ORDER_MS = 45_000;
// Ennyi gombnyomás-időbélyeg felett a régieket eldobjuk (a lista különben a bot futása alatt végig nőne).
const MAX_OPEN_ENTRIES = 500;
const REQUEST_TIMEOUT_MS = 10_000;
const OPEN_COOLDOWN_MS = 5000;
const WARN_AFTER_FAILURES = 5;
const USER_AGENT = 'CS2HUN-Bot (card-editor)';

function originOf(url) {
  try {
    const parsed = new URL(String(url ?? '').trim());
    return parsed.protocol === 'https:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

class CardEditorRelay {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.apiOrigin = originOf(options.syncUrl);
    this.token = String(options.token ?? '').trim();
    this.editorUrl = String(options.editorUrl || 'https://cs2hun.hu/kartya').trim();
    // A rangkártya adatai a /rank parancsból (ugyanaz a kép készül a weboldalon is).
    this.collectCardData = options.collectCardData ?? null;
    // A profilból kért szerkesztőhöz: Steam-fiók → összekötött tagok (arenaRatings.getDiscordIdsForSteam).
    this.ratings = options.ratings ?? null;
    this.requestsInflight = new Set();
    this.pollAgain = false;
    this.runtimeState = options.runtimeState ?? null;
    this.timer = null;
    this.polling = false;
    this.fastUntil = 0;
    this.activeUntil = 0;
    this.nextDelay = null;
    this.inflight = new Set();
    this.lastOpen = new Map();
    this.failures = 0;
    this.warned = false;
  }

  get enabled() {
    return Boolean(this.guildId && this.apiOrigin && this.token && /^https:\/\//.test(this.editorUrl));
  }

  init() {
    if (!this.enabled || this.timer) return;
    this.schedule(SLOW_POLL_MS);
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
  }

  // A /rank és a /bolt ezt a sort teszi az üzenet alá (ha a szerkesztő be van állítva).
  buildOpenRow() {
    if (!this.enabled) return null;
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(OPEN_BUTTON_ID)
        .setLabel('Rangkártya szerkesztése')
        .setStyle(ButtonStyle.Secondary),
    );
  }

  isOpenButton(customId) {
    return customId === OPEN_BUTTON_ID;
  }

  async handleButton(interaction) {
    if (!this.enabled || !interaction.guild || interaction.guild.id !== this.guildId) {
      await interaction.reply({ content: 'A rangkártya-szerkesztő most nem érhető el.', flags: MessageFlags.Ephemeral });
      return;
    }
    const userId = interaction.user.id;
    const last = this.lastOpen.get(userId) ?? 0;
    if (Date.now() - last < OPEN_COOLDOWN_MS) {
      await interaction.reply({ content: 'Az előbb már kaptál linket. Várj pár másodpercet, és próbáld újra.', flags: MessageFlags.Ephemeral });
      return;
    }
    this.lastOpen.set(userId, Date.now());
    if (this.lastOpen.size > MAX_OPEN_ENTRIES) {
      const cutoff = Date.now() - OPEN_COOLDOWN_MS;
      for (const [id, at] of this.lastOpen) if (at < cutoff) this.lastOpen.delete(id);
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const url = await this.openSession({
        guild: interaction.guild,
        user: interaction.user,
        member: interaction.member ?? null,
      });
      await interaction.editReply({
        content: [
          '**Rangkártya-szerkesztő**',
          'A link csak a tiéd, és 15 percig érvényes. Ne add tovább: aki megnyitja, a te kreditedből vásárolhat.',
          'Mentés után a /profil azonnal az új kártyádat mutatja.',
        ].join('\n'),
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Szerkesztő megnyitása').setURL(url),
          ),
        ],
      });
    } catch (error) {
      this.lastOpen.delete(userId);
      if (!isDatabaseUnavailableError(error)) {
        console.warn(`Rangkártya-szerkesztő: a munkamenet nem nyitható meg: ${error.message}`);
      }
      await interaction.editReply({ content: 'A szerkesztő most nem érhető el. Próbáld újra pár perc múlva.' });
    }
  }

  async openSession({ guild, user, member: given = null }) {
    const member = given ?? guild.members.cache.get(user.id) ?? null;
    const [card, state] = await Promise.all([
      this.collectCardData(guild, user, member),
      getCardEditorState({ guildId: guild.id, userId: user.id }),
    ]);
    const sid = crypto.randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + SESSION_TTL_MS;
    await this.request('/api/card/session', {
      sid,
      userId: user.id,
      expiresAt,
      state,
      profile: {
        avatarUrl: card.avatarUrl,
        card: card.cardOptions,
      },
      catalog: getCardEditorCatalog(),
    });
    this.activeUntil = Math.max(this.activeUntil, expiresAt);
    this.fastUntil = Math.max(this.fastUntil, Date.now() + FAST_AFTER_OPEN_MS);
    this.schedule(FAST_POLL_MS);
    return `${this.editorUrl}#${sid}`;
  }

  // Azonnali lekérdezés (a weboldal függő, profilból kért szerkesztőt jelzett). Ha épp fut egy, utána még egy.
  pollSoon() {
    if (!this.enabled) return;
    if (this.polling) {
      this.pollAgain = true;
      return;
    }
    this.schedule(0);
  }

  schedule(delayMs) {
    if (!this.enabled) return;
    clearTimeout(this.timer);
    this.nextDelay = delayMs;
    this.timer = setTimeout(() => void this.poll(), delayMs);
    this.timer.unref?.();
  }

  async poll() {
    if (this.polling) return;
    this.polling = true;
    let active = 0;
    try {
      const response = await this.request('/api/card/poll', {});
      active = Number(response?.active ?? 0);
      const orders = Array.isArray(response?.orders) ? response.orders : [];
      if (orders.length) this.fastUntil = Math.max(this.fastUntil, Date.now() + FAST_AFTER_ORDER_MS);
      for (const order of orders) {
        // eslint-disable-next-line no-await-in-loop
        await this.processOrder(order);
      }
      const requests = Array.isArray(response?.requests) ? response.requests : [];
      for (const request of requests) {
        // eslint-disable-next-line no-await-in-loop
        await this.processRequest(request);
      }
      this.noteSuccess();
    } catch (error) {
      this.noteFailure(error);
    } finally {
      this.polling = false;
      const again = this.pollAgain;
      this.pollAgain = false;
      this.schedule(again ? 0 : this.nextPollDelay(active));
    }
  }

  // A weboldali profilból kért szerkesztő: a linket az összekötött tag privát üzenetben kapja.
  async processRequest(request) {
    const requestId = String(request?.requestId ?? '');
    const steamId = String(request?.steamid ?? '');
    if (!/^[A-Za-z0-9_-]{24}$/.test(requestId) || !/^7656119\d{10}$/.test(steamId) || this.requestsInflight.has(requestId)) return;
    this.requestsInflight.add(requestId);
    try {
      const status = await this.deliverRequest(steamId);
      await this.request('/api/card/request-result', { requestId, status });
    } finally {
      this.requestsInflight.delete(requestId);
    }
  }

  async deliverRequest(steamId) {
    const guild = this.client?.guilds?.cache?.get(this.guildId) ?? null;
    if (!guild || !this.ratings) return 'error';
    let ids;
    try {
      ids = await this.ratings.getDiscordIdsForSteam(steamId);
    } catch (error) {
      if (!isDatabaseUnavailableError(error)) console.warn(`Rangkártya-szerkesztő: a Steam-összekötés nem olvasható: ${error.message}`);
      return 'error';
    }
    const members = [];
    for (const id of ids) {
      // eslint-disable-next-line no-await-in-loop
      const member = guild.members.cache.get(id) ?? await guild.members.fetch(id).catch(() => null);
      if (member) members.push(member);
    }
    if (!members.length) return 'unlinked';
    // Ha több tag is ehhez a Steam-fiókhoz kötötte magát, nem tudjuk, melyikük kérte: a gombot kell használnia.
    if (members.length > 1) return 'ambiguous';
    const [member] = members;
    const user = member.user;
    // A weboldal játékosonként 2 percenként enged egy kérést; a gomb várakozási ideje is ettől számít.
    this.lastOpen.set(user.id, Date.now());
    let url;
    try {
      url = await this.openSession({ guild, user, member });
    } catch (error) {
      this.lastOpen.delete(user.id);
      if (!isDatabaseUnavailableError(error)) console.warn(`Rangkártya-szerkesztő: a munkamenet nem nyitható meg: ${error.message}`);
      return 'error';
    }
    try {
      await user.send({
        content: [
          '**Rangkártya-szerkesztő** – a weboldalon (cs2hun.hu, a játékosprofilodról) kérted.',
          'A link csak a tiéd, és 15 percig érvényes. Ne add tovább: aki megnyitja, a te kreditedből vásárolhat.',
          'Ha nem te kérted, egyszerűen hagyd figyelmen kívül.',
        ].join('\n'),
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Szerkesztő megnyitása').setURL(url),
          ),
        ],
      });
      return 'sent';
    } catch (error) {
      return error?.code === 50007 ? 'dm_closed' : 'error';
    }
  }

  // A következő lekérdezésig hátralévő idő (lásd a fenti ritmust).
  nextPollDelay(active) {
    const now = Date.now();
    if (now < this.fastUntil) return FAST_POLL_MS;
    if (active > 0 || now < this.activeUntil) return ACTIVE_POLL_MS;
    return SLOW_POLL_MS;
  }

  async processOrder(order) {
    const orderId = String(order?.orderId ?? '');
    const userId = String(order?.userId ?? '');
    if (!orderId || !/^\d{5,25}$/.test(userId) || this.inflight.has(orderId)) return;
    this.inflight.add(orderId);
    try {
      let result;
      try {
        const applied = await applyCardEditorSelection({ guildId: this.guildId, userId, selection: order.selection });
        result = {
          ok: true,
          message: applied.bought.length
            ? `Kész: megvetted (${applied.bought.join(', ')}), és már a kártyádon van.`
            : 'Kész: a kártyád frissült.',
          state: applied.state,
        };
      } catch (error) {
        if (!(error instanceof CardEditorError) && !isDatabaseUnavailableError(error)) {
          console.warn(`Rangkártya-szerkesztő: a mentés nem sikerült (${userId}): ${error.message}`);
        }
        result = {
          ok: false,
          message: error instanceof CardEditorError ? error.message : 'A mentés most nem sikerült. Próbáld újra kicsit később.',
          state: await getCardEditorState({ guildId: this.guildId, userId }).catch(() => null),
        };
      }
      await this.request('/api/card/result', { orderId, ...result });
    } finally {
      this.inflight.delete(orderId);
    }
  }

  async request(path, body) {
    const response = await fetch(`${this.apiOrigin}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
        'user-agent': USER_AGENT,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status}${text ? ` – ${text.slice(0, 200)}` : ''}`);
    }
    return response.json().catch(() => null);
  }

  noteSuccess() {
    if (this.warned) {
      console.warn(`Rangkártya-szerkesztő: a weboldal újra elérhető ${this.failures} sikertelen próbálkozás után.`);
    }
    this.failures = 0;
    this.warned = false;
  }

  noteFailure(error) {
    this.failures += 1;
    if (this.failures < WARN_AFTER_FAILURES || this.warned) return;
    this.warned = true;
    const message = `Rangkártya-szerkesztő: a weboldal nem érhető el (${this.failures}× egymás után): ${error.message}`;
    console.warn(message);
    this.runtimeState?.noteIssue?.('warn', 'card_editor', message, { stack: error?.stack ?? null });
  }
}

module.exports = {
  CardEditorRelay,
  OPEN_BUTTON_ID,
};

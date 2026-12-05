// Kamu Discord-világ a gazdasági parancsok kipróbálásához: szerver, tagok, csatornák, üzenetek, gombgyűjtők
// (collector) és interakciók. A Discord szabályait követi: a parancsra / gombnyomásra 3 másodpercen belül válaszolni
// kell, egy interakcióra csak egyszer lehet válaszolni, a válasz 15 percig szerkeszthető, a törölt üzenet nem
// szerkeszthető. A kimenő tartalmat a csapatkereső-próba ellenőrzője vizsgálja a Discord korlátai szerint.
const { EventEmitter } = require('events');
const path = require('path');
const { Collection, MessageFlags } = require('discord.js');
const { toJson, validatePayload } = require('../lfg-test/validate.js');
// A parancsok élesben a közös válaszkezelőn (Proxy) át kapják az interakciót; a próba is így hívja őket.
const { wrapCommandInteraction } = require(path.join(__dirname, '..', '..', 'src', 'services', 'interactionReplies.js'));

const FIRST_RESPONSE_MS = 3000;
const TOKEN_LIFETIME_MS = 15 * 60 * 1000;

let snowflake = 1300000000000000000n;
const nextId = () => String((snowflake += 7919n));

class DiscordLikeError extends Error {
  constructor(message, code, status = 400) {
    super(message);
    this.name = 'DiscordAPIError';
    this.code = code;
    this.status = status;
  }
}

const flagBits = (flags) => Number(flags?.bitfield ?? flags ?? 0);

function embedView(json) {
  // A discord.js Embed objektumához hasonló: a mezők közvetlenül és a `data` alatt is elérhetők.
  return { ...json, data: json };
}

// --- Üzenetek és gyűjtők ---

class FakeCollector extends EventEmitter {
  constructor(world, message, options = {}) {
    super();
    this.world = world;
    this.message = message;
    this.filter = options.filter ?? (() => true);
    this.componentType = options.componentType ?? null;
    this.max = options.max ?? null;
    this.idle = options.idle ?? null;
    this.collected = new Collection();
    this.ended = false;
    this.endReason = null;
    this.timeTimer = options.time ? setTimeout(() => this.stop('time'), options.time) : null;
    this.idleTimer = this.idle ? setTimeout(() => this.stop('idle'), this.idle) : null;
  }

  async handle(interaction) {
    if (this.ended) return false;
    if (this.componentType && interaction.componentType !== this.componentType) return false;
    const pass = await this.filter(interaction, this.collected);
    if (!pass) return false;
    this.collected.set(interaction.id, interaction);
    // A discord.js sem várja meg az (aszinkron) eseménykezelőket.
    this.emit('collect', interaction);
    if (this.idle) {
      clearTimeout(this.idleTimer);
      this.idleTimer = setTimeout(() => this.stop('idle'), this.idle);
    }
    if (this.max && this.collected.size >= this.max) this.stop('limit');
    return true;
  }

  stop(reason = 'user') {
    if (this.ended) return;
    this.ended = true;
    this.endReason = reason;
    clearTimeout(this.timeTimer);
    clearTimeout(this.idleTimer);
    this.emit('end', this.collected, reason);
  }
}

class FakeMessage {
  constructor(world, channel, payload, { author = null, ephemeral = false, loading = false } = {}) {
    this.world = world;
    this.id = nextId();
    this.createdTimestamp = Date.now();
    this.channel = channel;
    this.channelId = channel?.id ?? null;
    this.guildId = world.guild.id;
    this.author = author ?? world.client.user;
    this.ephemeral = ephemeral;
    this.loading = loading;
    this.deleted = false;
    this.content = '';
    this.embedJson = [];
    this.components = [];
    this.attachments = new Collection();
    this.collectors = [];
    this.history = [];
    if (!loading) this.apply(payload ?? {}, { initial: true });
    channel?.messages.cache.set(this.id, this);
    world.messages.push(this);
  }

  get embeds() { return this.embedJson.map(embedView); }

  get flags() { return { bitfield: this.ephemeral ? MessageFlags.Ephemeral : 0 }; }

  apply(payload, { initial = false } = {}) {
    const body = typeof payload === 'string' ? { content: payload } : payload;
    // Components V2: a jelző egyszer bekapcsolva megmarad (a Discord sem engedi visszavenni), és a validálás ehhez igazodik.
    const bits = Number(body.flags?.bitfield ?? body.flags ?? 0);
    if ((bits & MessageFlags.IsComponentsV2) !== 0) this.v2 = true;
    if (initial || 'content' in body) this.content = body.content ?? '';
    if (initial || 'embeds' in body) this.embedJson = toJson(body.embeds ?? []);
    if (initial || 'components' in body) this.components = toJson(body.components ?? []);
    const files = body.files ?? [];
    // Mint a Discord: szerkesztéskor az `attachments` listában (id szerint) felsorolt régi csatolmányok megmaradnak, a többi lekerül.
    if (initial || Array.isArray(body.attachments)) {
      const keep = new Set((body.attachments ?? []).map((attachment) => attachment?.id).filter(Boolean));
      this.attachments = new Collection([...this.attachments].filter(([id]) => keep.has(id)));
    }
    for (const file of files) {
      const id = nextId();
      this.attachments.set(id, { id, name: file?.name ?? file?.data?.name ?? 'fajl', description: file?.description ?? null });
    }
    this.loading = false;
    const merged = {
      content: this.content || undefined,
      embeds: this.embedJson,
      components: this.components,
      files: [...this.attachments.values()],
      flags: (this.ephemeral ? MessageFlags.Ephemeral : 0) | (this.v2 ? MessageFlags.IsComponentsV2 : 0),
    };
    const check = validatePayload(merged, `üzenet #${this.id}`);
    if (!check.ok) for (const problem of check.problems) this.world.problem(problem);
    // Az `attachment://név` hivatkozásnak (képtár, bélyegkép, embed-kép) az üzenet egy csatolmányára kell mutatnia.
    const names = new Set([...this.attachments.values()].map((file) => file.name));
    for (const [, name] of JSON.stringify([this.components, this.embedJson]).matchAll(/"attachment:\/\/([^"]+)"/g)) {
      if (!names.has(name)) this.world.problem(`üzenet #${this.id}: az attachment://${name} hivatkozáshoz nincs csatolmány`);
    }
    this.history.push({ at: Date.now(), text: this.text() });
  }

  async edit(payload) {
    await this.world.apiCall('edit', { message: this });
    if (this.deleted) throw new DiscordLikeError('Unknown Message', 10008, 404);
    this.apply(payload);
    return this;
  }

  async delete() {
    await this.world.apiCall('delete', { message: this });
    if (this.deleted) throw new DiscordLikeError('Unknown Message', 10008, 404);
    this.markDeleted();
    return this;
  }

  // Valaki más (pl. egy adminisztrátor) törli az üzenetet: a gyűjtők 'messageDelete' okkal leállnak.
  markDeleted() {
    this.deleted = true;
    this.channel?.messages.cache.delete(this.id);
    for (const collector of this.collectors) collector.stop('messageDelete');
  }

  createMessageComponentCollector(options = {}) {
    const collector = new FakeCollector(this.world, this, options);
    this.collectors.push(collector);
    return collector;
  }

  // Szöveges nézet: tartalom + embedek (cím, leírás, mezők, lábléc).
  text() {
    const parts = [];
    if (this.content) parts.push(this.content);
    // V2 üzenetben a szöveges részek (TextDisplay, 10-es típus) a komponensek között vannak.
    const walk = (node) => {
      if (!node) return;
      if (node.type === 10 && node.content) parts.push(node.content);
      for (const child of node.components ?? []) walk(child);
    };
    for (const node of this.components) walk(node);
    for (const embed of this.embedJson) {
      if (embed.title) parts.push(`# ${embed.title}`);
      if (embed.description) parts.push(embed.description);
      for (const field of embed.fields ?? []) parts.push(`${field.name}: ${field.value}`);
      if (embed.footer?.text) parts.push(`-# ${embed.footer.text}`);
    }
    return parts.join('\n');
  }

  field(name) {
    for (const embed of this.embedJson) {
      const found = (embed.fields ?? []).find((field) => field.name === name || field.name.startsWith(name));
      if (found) return found.value;
    }
    return null;
  }

  title() { return this.embedJson[0]?.title ?? null; }

  buttons() {
    const found = [];
    const walk = (node) => {
      if (!node) return;
      if (node.type === 2) found.push({ label: node.label ?? '', customId: node.custom_id, disabled: Boolean(node.disabled), url: node.url ?? null });
      for (const child of node.components ?? []) walk(child);
    };
    for (const row of this.components) walk(row);
    return found;
  }

  activeButtons() { return this.buttons().filter((button) => !button.disabled && !button.url); }

  selects() {
    const found = [];
    const walk = (node) => {
      if (!node) return;
      if (node.type === 3) found.push({ customId: node.custom_id, disabled: Boolean(node.disabled), options: node.options ?? [] });
      for (const child of node.components ?? []) walk(child);
    };
    for (const row of this.components) walk(row);
    return found;
  }
}

class FakeChannel {
  constructor(world, { id = nextId(), name = 'kaszino' } = {}) {
    this.world = world;
    this.id = id;
    this.name = name;
    this.type = 0;
    this.guild = world.guild;
    this.guildId = world.guild.id;
    this.messages = {
      cache: new Collection(),
      fetch: async (arg) => {
        await world.apiCall('fetch', { channel: this });
        // Lista: fetch({ limit }) – a legutóbbi (nem törölt) üzenetek, a legújabb elöl.
        if (arg && typeof arg === 'object' && !arg.message && arg.limit) {
          const recent = [...this.messages.cache.values()].filter((message) => !message.deleted).reverse().slice(0, arg.limit);
          return new Collection(recent.map((message) => [message.id, message]));
        }
        const id = typeof arg === 'string' ? arg : arg?.message;
        const message = this.messages.cache.get(id);
        if (!message || message.deleted) throw new DiscordLikeError('Unknown Message', 10008, 404);
        return message;
      },
    };
  }

  isTextBased() { return true; }

  toString() { return `<#${this.id}>`; }

  async send(payload) {
    await this.world.apiCall('send', { channel: this });
    return new FakeMessage(this.world, this, payload);
  }
}

// --- Felhasználók, szerver, kliens ---

class FakeUser {
  constructor(world, { id = nextId(), username, bot = false } = {}) {
    this.world = world;
    this.id = id;
    this.username = username;
    this.globalName = username;
    this.tag = username;
    this.bot = bot;
    this.dmClosed = false;
  }

  toString() { return `<@${this.id}>`; }

  displayAvatarURL() { return `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(this.id) % 5n)}.png`; }

  async send(payload) {
    await this.world.apiCall('dm', { user: this });
    if (this.dmClosed) throw new DiscordLikeError('Cannot send messages to this user', 50007, 403);
    const message = new FakeMessage(this.world, null, payload, { author: this.world.client.user });
    this.world.dms.push({ to: this.id, message });
    return message;
  }
}

class FakeMember {
  constructor(world, user) {
    this.world = world;
    this.id = user.id;
    this.user = user;
    this.guild = world.guild;
    this.displayName = user.username;
    this.roles = { cache: new Collection() };
  }

  toString() { return `<@${this.id}>`; }
}

class FakeGuild {
  constructor(world) {
    this.world = world;
    this.id = '1100000000000000001';
    this.name = 'CS2 HUN (teszt)';
    this.members = {
      cache: new Collection(),
      fetch: async (id) => {
        await world.apiCall('member', { id });
        const member = this.members.cache.get(typeof id === 'string' ? id : id?.user ?? id);
        if (!member) throw new DiscordLikeError('Unknown Member', 10007, 404);
        return member;
      },
    };
    this.channels = { cache: new Collection() };
  }
}

class FakeClient extends EventEmitter {
  constructor(world) {
    super();
    this.world = world;
    this.user = new FakeUser(world, { id: '1100000000000000099', username: 'CS2 HUN', bot: true });
    this.users = {
      cache: new Collection([[this.user.id, this.user]]),
      fetch: async (id) => this.users.cache.get(id) ?? null,
    };
    this.channels = { cache: new Collection(), fetch: async (id) => this.channels.cache.get(id) ?? null };
  }
}

// --- Interakciók ---

class FakeOptions {
  constructor(world, values) {
    this.world = world;
    this.values = values ?? {};
  }

  require(name, required) {
    if (required && this.values[name] == null) throw new Error(`Hiányzó kötelező opció: ${name}`);
    return this.values[name] ?? null;
  }

  getInteger(name, required = false) { return this.require(name, required); }

  getNumber(name, required = false) { return this.require(name, required); }

  getString(name, required = false) { return this.require(name, required); }

  getBoolean(name, required = false) { return this.require(name, required); }

  getUser(name, required = false) { return this.require(name, required); }

  getMember(name) {
    const user = this.values[name];
    return user ? this.world.guild.members.cache.get(user.id) ?? null : null;
  }

  getSubcommand() { return this.values.subcommand ?? null; }

  getFocused(full = false) { return full ? { name: '', value: '' } : ''; }
}

class FakeInteraction {
  constructor(world, { kind, user, channel, message = null, customId = null, commandName = null, options = {}, values = [] }) {
    this.world = world;
    this.kind = kind; // 'command' | 'button'
    this.id = nextId();
    this.createdAt = Date.now();
    // Mint a discord.js-ben (a /admin ping az üzenet és a parancs időbélyegéből méri az oda-vissza időt).
    this.createdTimestamp = this.createdAt;
    this.user = user;
    this.member = world.guild.members.cache.get(user.id) ?? null;
    this.guild = world.guild;
    this.guildId = world.guild.id;
    this.client = world.client;
    this.channel = channel;
    this.channelId = channel?.id ?? null;
    this.message = message;
    this.customId = customId;
    this.commandName = commandName;
    this.componentType = { button: 2, select: 3 }[kind] ?? null;
    this.values = values;
    this.options = new FakeOptions(world, options);
    this.replied = false;
    this.deferred = false;
    this.ephemeral = null;
    this.deferredKind = null;
    this.replyMessage = null;
    this.followUps = [];
    this.calls = [];
  }

  isChatInputCommand() { return this.kind === 'command'; }

  isCommand() { return this.kind === 'command'; }

  isButton() { return this.kind === 'button'; }

  isMessageComponent() { return this.kind === 'button' || this.kind === 'select'; }

  isStringSelectMenu() { return this.kind === 'select'; }

  isModalSubmit() { return false; }

  isAutocomplete() { return false; }

  isRepliable() { return true; }

  inGuild() { return true; }

  get acknowledged() { return this.replied || this.deferred; }

  async acknowledge(type) {
    await this.world.apiCall(type, { interaction: this });
    const elapsed = Date.now() - this.createdAt;
    if (elapsed > FIRST_RESPONSE_MS) {
      this.world.late.push({ type, kind: this.kind, customId: this.customId, commandName: this.commandName, elapsed });
      throw new DiscordLikeError('Unknown interaction', 10062, 404);
    }
    if (this.acknowledged) {
      const error = new Error('The reply to this interaction has already been sent or deferred.');
      error.code = 'InteractionAlreadyReplied';
      throw error;
    }
    this.calls.push(type);
  }

  async webhook(type) {
    await this.world.apiCall(type, { interaction: this });
    if (!this.acknowledged) {
      const error = new Error('The reply to this interaction has not been sent or deferred.');
      error.code = 'InteractionNotReplied';
      throw error;
    }
    if (Date.now() - this.createdAt > TOKEN_LIFETIME_MS) throw new DiscordLikeError('Invalid Webhook Token', 50027, 401);
    this.calls.push(type);
  }

  async reply(payload) {
    const body = typeof payload === 'string' ? { content: payload } : payload;
    await this.acknowledge('reply');
    this.replied = true;
    this.ephemeral = (flagBits(body.flags) & MessageFlags.Ephemeral) !== 0;
    this.replyMessage = new FakeMessage(this.world, this.channel, body, { ephemeral: this.ephemeral });
    return body.fetchReply || body.withResponse ? this.replyMessage : { id: this.id, interaction: this };
  }

  async deferReply(options = {}) {
    await this.acknowledge('deferReply');
    this.deferred = true;
    this.deferredKind = 'reply';
    this.ephemeral = (flagBits(options.flags) & MessageFlags.Ephemeral) !== 0 || options.ephemeral === true;
    this.replyMessage = new FakeMessage(this.world, this.channel, null, { ephemeral: this.ephemeral, loading: true });
    return { id: this.id, interaction: this };
  }

  async deferUpdate() {
    if (!this.isMessageComponent()) throw new Error('deferUpdate csak gombra vagy menüre használható');
    await this.acknowledge('deferUpdate');
    this.deferred = true;
    this.deferredKind = 'update';
    return { id: this.id, interaction: this };
  }

  async update(payload) {
    if (!this.isMessageComponent()) throw new Error('update csak gombra vagy menüre használható');
    await this.acknowledge('update');
    this.replied = true;
    this.deferredKind = 'update';
    if (this.message.deleted) throw new DiscordLikeError('Unknown Message', 10008, 404);
    this.message.apply(payload);
    return { id: this.id, interaction: this };
  }

  target() {
    return this.deferredKind === 'update' ? this.message : this.replyMessage;
  }

  async editReply(payload) {
    await this.webhook('editReply');
    const target = this.target();
    if (!target || target.deleted) throw new DiscordLikeError('Unknown Message', 10008, 404);
    target.apply(typeof payload === 'string' ? { content: payload } : payload);
    return target;
  }

  async fetchReply() {
    await this.webhook('fetchReply');
    const target = this.target();
    if (!target || target.deleted) throw new DiscordLikeError('Unknown Message', 10008, 404);
    return target;
  }

  async deleteReply() {
    await this.webhook('deleteReply');
    const target = this.target();
    if (!target || target.deleted) throw new DiscordLikeError('Unknown Message', 10008, 404);
    target.markDeleted();
  }

  async followUp(payload) {
    await this.webhook('followUp');
    const body = typeof payload === 'string' ? { content: payload } : payload;
    const ephemeral = (flagBits(body.flags) & MessageFlags.Ephemeral) !== 0;
    const message = new FakeMessage(this.world, this.channel, body, { ephemeral });
    this.followUps.push(message);
    return message;
  }

  // Az összes privát (csak a felhasználónak látszó) válasz szövege, a legutóbbi a végén.
  privateTexts() {
    const texts = [];
    if (this.replyMessage?.ephemeral && !this.replyMessage.loading) texts.push(this.replyMessage.text());
    for (const message of this.followUps) if (message.ephemeral) texts.push(message.text());
    return texts;
  }
}

// --- A világ ---

class World {
  constructor(clock) {
    this.clock = clock;
    this.problems = [];
    this.late = [];
    this.unanswered = [];
    this.messages = [];
    this.dms = [];
    this.api = { latencyMs: 0, rules: [] };
    this.guild = new FakeGuild(this);
    this.client = new FakeClient(this);
    this.channel = this.addChannel('kaszino');
  }

  problem(text) { this.problems.push(text); }

  addChannel(name) {
    const channel = new FakeChannel(this, { name });
    this.guild.channels.cache.set(channel.id, channel);
    this.client.channels.cache.set(channel.id, channel);
    return channel;
  }

  addUser(username, { bot = false } = {}) {
    const user = new FakeUser(this, { username, bot });
    this.client.users.cache.set(user.id, user);
    this.guild.members.cache.set(user.id, new FakeMember(this, user));
    return user;
  }

  // Minden kamu Discord-kérés ezen megy át: késleltetés és beállított hibák.
  async apiCall(op, detail) {
    if (this.api.latencyMs > 0) await this.clock.sleep(this.api.latencyMs);
    for (const rule of this.api.rules) {
      if (rule.remaining <= 0 || rule.op !== op) continue;
      if (rule.match && !rule.match(detail)) continue;
      rule.remaining -= 1;
      rule.hits += 1;
      throw new DiscordLikeError(rule.message, rule.code, rule.status);
    }
  }

  // Pl. failApi('edit', { times: 2 }) – a következő két üzenetszerkesztés hibával tér vissza.
  failApi(op, { times = 1, code = 0, status = 503, message = 'Service Unavailable', match = null } = {}) {
    const rule = { op, remaining: times, hits: 0, code, status, message, match };
    this.api.rules.push(rule);
    return rule;
  }

  clearApiFaults() { this.api.rules = []; }

  // Perjel-parancs futtatása: nem várjuk meg (a virtuális idő nem telik magától), a teszt teker tovább.
  command(module, user, options = {}, { channel = this.channel } = {}) {
    const interaction = new FakeInteraction(this, {
      kind: 'command', user, channel, commandName: module.data.name, options,
    });
    this.watchFirstResponse(interaction);
    interaction.done = Promise.resolve()
      .then(() => module.execute(wrapCommandInteraction(interaction, module)))
      .catch((error) => {
        this.problem(`A(z) /${module.data.name} parancs kivétellel állt le: ${error?.stack ?? error}`);
      });
    return interaction;
  }

  // Gombnyomás egy üzeneten: csak létező és engedélyezett gomb nyomható meg (mint a Discord kliensben).
  click(user, message, matcher) {
    const button = this.findButton(message, matcher);
    if (button.disabled) throw new Error(`A gomb le van tiltva: ${button.label || button.customId}`);
    return this.press(user, message, button.customId);
  }

  // Választás egy lenyíló menüből (csak a menüben szereplő érték választható).
  select(user, message, customId, values) {
    const menu = message.selects().find((s) => s.customId === customId);
    if (!menu) throw new Error(`Nincs ilyen menü: ${customId}`);
    const allowed = new Set(menu.options.map((option) => option.value));
    for (const value of values) if (!allowed.has(value)) throw new Error(`A menüben nincs ilyen érték: ${value}`);
    return this.press(user, message, customId, { kind: 'select', values });
  }

  // Nyers gombnyomás egy customId-ra (pl. egy már eltűnt, de a kliensben még látszó gombra).
  press(user, message, customId, { kind = 'button', values = [] } = {}) {
    const interaction = new FakeInteraction(this, { kind, user, channel: message.channel, message, customId, values });
    this.watchFirstResponse(interaction);
    interaction.delivered = (async () => {
      let collected = false;
      for (const collector of [...message.collectors]) {
        // eslint-disable-next-line no-await-in-loop
        if (await collector.handle(interaction)) collected = true;
      }
      return collected;
    })();
    return interaction;
  }

  findButton(message, matcher) {
    if (!message) throw new Error('Nincs üzenet, amin gombot lehetne nyomni');
    const buttons = message.buttons();
    const button = typeof matcher === 'function'
      ? buttons.find(matcher)
      : buttons.find((b) => b.customId === matcher || b.label === matcher)
        ?? buttons.find((b) => b.label.includes(matcher) || b.customId.includes(matcher));
    if (!button) throw new Error(`Nincs ilyen gomb: ${matcher}. Van: ${buttons.map((b) => b.label || b.customId).join(', ') || '(egy sem)'}`);
    return button;
  }

  // Ha 3 másodpercen belül senki nem válaszol, a felhasználó „Az interakció sikertelen” hibát lát.
  watchFirstResponse(interaction) {
    setTimeout(() => {
      if (!interaction.acknowledged) {
        this.unanswered.push({ kind: interaction.kind, customId: interaction.customId, commandName: interaction.commandName });
      }
    }, FIRST_RESPONSE_MS + 1);
  }
}

module.exports = { DiscordLikeError, FakeInteraction, FakeMessage, World, nextId };

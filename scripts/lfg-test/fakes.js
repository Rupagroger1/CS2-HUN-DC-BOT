// Hamis Discord-világ a csapatkereső kipróbálásához: szerver, rangok, tagok, csatornák, üzenetek, interakciók.
// A valódi discord.js-építőket használja, és minden kimenő tartalmat a Discord ismert korlátai szerint ellenőriz.
const path = require('path');
const { EventEmitter } = require('events');
const {
  ChannelType,
  Collection,
  MessageFlags,
  MessageFlagsBitField,
  PermissionFlagsBits,
  PermissionsBitField,
} = require('discord.js');
const { T, toJson, validateModal, validatePayload } = require('./validate.js');

const ORIGINAL_NOW = Date.now.bind(Date);
let snowflake = 1100000000000000000n;
const nextId = () => String((snowflake += 7919n));

class DiscordLikeError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
    this.name = 'DiscordAPIError';
  }
}

const flagBits = (flags) => Number(flags?.bitfield ?? flags ?? 0);

// --- Üzenetek ---

class FakeMessage {
  constructor(world, channel, payload, { author, ephemeral = false, replyTo = null } = {}) {
    this.world = world;
    this.id = nextId();
    this.channel = channel;
    this.channelId = channel?.id ?? null;
    this.guildId = world.guild.id;
    this.author = author ?? world.client.user;
    this.createdTimestamp = Date.now();
    this.deleted = false;
    this.replyTo = replyTo;
    this.reference = replyTo ? { messageId: replyTo } : null;
    this.history = [];
    this.apply(payload, { initial: true, ephemeral });
  }

  apply(payload, { initial = false, ephemeral = false } = {}) {
    const bits = flagBits(payload.flags) | (ephemeral ? MessageFlags.Ephemeral : 0);
    const v2 = (bits & MessageFlags.IsComponentsV2) !== 0;
    if (!initial) {
      const wasV2 = this.v2 === true;
      if (!wasV2 && v2) this.world.problem(`#${this.id}: egy meglévő, nem V2 üzenetre nem lehet V2 jelzőt tenni szerkesztéssel`);
      if (wasV2 && !v2 && (payload.content || (payload.embeds ?? []).length)) {
        this.world.problem(`#${this.id}: V2 üzenetet nem lehet content-tel vagy embeddel szerkeszteni`);
      }
    }
    const effectiveFlags = initial ? bits : bits | (this.v2 ? MessageFlags.IsComponentsV2 : 0) | (this.ephemeral ? MessageFlags.Ephemeral : 0);
    this.v2 = (effectiveFlags & MessageFlags.IsComponentsV2) !== 0;
    this.ephemeral = (effectiveFlags & MessageFlags.Ephemeral) !== 0;
    this.flags = new MessageFlagsBitField(effectiveFlags);
    const check = validatePayload({ ...payload, flags: effectiveFlags }, `üzenet #${this.id}`);
    if (!check.ok) for (const problem of check.problems) this.world.problem(problem);
    if (initial || 'content' in payload) this.content = payload.content ?? (this.v2 ? undefined : this.content ?? '');
    if (initial || 'embeds' in payload) this.embeds = toJson(payload.embeds ?? []);
    if (initial || 'components' in payload) this.components = toJson(payload.components ?? []);
    this.allowedMentions = payload.allowedMentions ?? this.allowedMentions;
    this.history.push({ at: Date.now(), payload: { content: this.content, embeds: this.embeds, components: this.components } });
  }

  async edit(payload) {
    if (this.deleted) throw new DiscordLikeError('Unknown Message', 10008);
    this.apply(payload);
    this.world.events.push({ type: 'edit', messageId: this.id });
    return this;
  }

  async reply(payload) {
    if (this.deleted) throw new DiscordLikeError('Unknown Message', 10008);
    return this.channel.send(payload, { replyTo: this.id });
  }

  async delete() {
    this.deleted = true;
    this.channel?.messages?.cache?.delete?.(this.id);
    this.world.events.push({ type: 'delete', messageId: this.id });
    this.world.client.emit('messageDelete', this);
  }

  // Egyszerű szöveges nézet (a teszteknek és az áttekintéshez).
  text() {
    const parts = [];
    if (this.content) parts.push(this.content);
    for (const embed of this.embeds ?? []) {
      if (embed.title) parts.push(`# ${embed.title}`);
      if (embed.description) parts.push(embed.description);
      for (const field of embed.fields ?? []) parts.push(`${field.name}: ${field.value}`);
      if (embed.footer?.text) parts.push(`-# ${embed.footer.text}`);
    }
    const walk = (node) => {
      if (!node) return;
      if (node.type === T.TextDisplay) parts.push(node.content);
      for (const child of node.components ?? []) walk(child);
      if (node.accessory) walk(node.accessory);
    };
    for (const node of this.components ?? []) walk(node);
    return parts.join('\n');
  }

  // Minden megnyomható elem: { kind, label, customId, disabled, url, options }
  controls() {
    const found = [];
    const walk = (node) => {
      if (!node) return;
      if (node.type === T.Button) found.push({ kind: 'button', label: node.label ?? '', emoji: node.emoji, customId: node.custom_id, disabled: Boolean(node.disabled), url: node.url, style: node.style });
      if (node.type === T.StringSelect) found.push({ kind: 'select', label: node.placeholder ?? '', customId: node.custom_id, disabled: Boolean(node.disabled), options: node.options ?? [] });
      for (const child of node.components ?? []) walk(child);
      if (node.accessory) walk(node.accessory);
    };
    for (const node of this.components ?? []) walk(node);
    return found;
  }
}

class FakeChannel {
  constructor(world, { id = nextId(), name, type = ChannelType.GuildText, parentId = null } = {}) {
    this.world = world;
    this.id = id;
    this.name = name ?? `csatorna-${id.slice(-4)}`;
    this.type = type;
    this.parentId = parentId;
    this.guild = world.guild;
    this.messages = {
      cache: new Collection(),
      fetch: async (arg) => {
        if (typeof arg === 'string') {
          const message = this.messages.cache.get(arg);
          if (!message || message.deleted) throw new DiscordLikeError('Unknown Message', 10008);
          return message;
        }
        const all = [...this.messages.cache].filter(([, m]) => !m.deleted).reverse();
        const start = arg?.before ? all.findIndex(([id]) => id === arg.before) + 1 : 0;
        return new Collection(all.slice(start, start + (arg?.limit ?? all.length)));
      },
      delete: async (id) => { await this.messages.cache.get(id)?.delete(); },
    };
    this.sendFailure = null;
  }

  isTextBased() { return this.type === ChannelType.GuildText || this.type === ChannelType.GuildAnnouncement; }

  permissionsFor(subject) {
    const denied = this.world.deniedView.get(`${this.id}:${subject?.id}`);
    const bits = denied ? 0n : PermissionsBitField.All;
    return new PermissionsBitField(bits);
  }

  async send(payload, { replyTo = null } = {}) {
    if (this.sendFailure) throw this.sendFailure;
    const message = new FakeMessage(this.world, this, typeof payload === 'string' ? { content: payload } : payload, { replyTo });
    this.messages.cache.set(message.id, message);
    this.world.events.push({ type: 'send', channelId: this.id, messageId: message.id, replyTo });
    return message;
  }
}

class FakeVoiceChannel extends FakeChannel {
  constructor(world, options) {
    super(world, { ...options, type: ChannelType.GuildVoice });
    this.userLimit = options.userLimit ?? 0;
    this.members = new Collection();
    this.hiddenFromEveryone = false;
    this.permissionOverwrites = {
      cache: new Collection(),
      // A discord.js-hez hasonlóan: a harmadik paraméter `type`-ja (0 rang, 1 tag) dönti el a jog típusát; ha nincs, a meglévőé,
      // különben a @everyone rang, minden más tag.
      edit: async (id, perms, options = {}) => {
        const current = this.permissionOverwrites.cache.get(id);
        const type = typeof options?.type === 'number' ? options.type : (current?.type ?? (id === world.guild.roles.everyone.id ? 0 : 1));
        let allow = current?.allow?.bitfield ?? 0n;
        let deny = current?.deny?.bitfield ?? 0n;
        for (const [name, value] of Object.entries(perms)) {
          const bit = PermissionFlagsBits[name];
          if (!bit) throw new Error(`ismeretlen jog: ${name}`);
          if (value === true) { allow |= bit; deny &= ~bit; } else if (value === false) { deny |= bit; allow &= ~bit; }
        }
        this.permissionOverwrites.cache.set(id, { id, type, allow: new PermissionsBitField(allow), deny: new PermissionsBitField(deny) });
        world.events.push({ type: 'overwriteEdit', channelId: this.id, targetId: id, perms });
      },
      delete: async (id) => { this.permissionOverwrites.cache.delete(id); },
      // Az összes jog cseréje egyetlen írással.
      set: async (list) => {
        if (world.permissionFailure) throw world.permissionFailure;
        this.permissionOverwrites.cache.clear();
        for (const item of list) {
          this.permissionOverwrites.cache.set(item.id, { id: item.id, type: item.type, allow: new PermissionsBitField(item.allow), deny: new PermissionsBitField(item.deny) });
        }
        world.events.push({ type: 'overwriteSet', channelId: this.id });
      },
    };
  }

  // A @everyone (szerepkör) jogai: az alap minden jog, a csatorna felülírásai és a rejtés szerint.
  permissionsFor(subject) {
    if (subject && subject.id === this.world.guild.roles.everyone.id) {
      let bits = PermissionsBitField.All & ~PermissionFlagsBits.Administrator;
      const overwrite = this.permissionOverwrites.cache.get(subject.id);
      if (overwrite) bits = (bits & ~overwrite.deny.bitfield) | overwrite.allow.bitfield;
      if (this.hiddenFromEveryone) bits &= ~PermissionFlagsBits.ViewChannel;
      return new PermissionsBitField(bits);
    }
    return new PermissionsBitField(PermissionsBitField.All);
  }

  async delete(reason) {
    this.world.guild.channels.cache.delete(this.id);
    this.world.client.channels.cache.delete(this.id);
    this.deletedReason = reason;
    this.world.events.push({ type: 'channelDelete', channelId: this.id, reason });
    this.world.client.emit('channelDelete', this);
  }
}

// --- Felhasználók, tagok ---

class FakeUser {
  constructor(world, { id = nextId(), username, bot = false } = {}) {
    this.world = world;
    this.id = id;
    this.username = username ?? `felhasznalo${id.slice(-4)}`;
    this.globalName = null;
    this.bot = bot;
    this.dms = [];
    this.dmFails = false;
  }

  displayAvatarURL() { return `https://cdn.discordapp.com/avatars/${this.id}/hash.png`; }

  async send(payload) {
    if (this.dmFails) throw new DiscordLikeError('Cannot send messages to this user', 50007);
    const check = validatePayload(typeof payload === 'string' ? { content: payload } : payload, `DM ${this.username}`);
    if (!check.ok) for (const problem of check.problems) this.world.problem(problem);
    this.dms.push(payload);
    return { id: nextId() };
  }
}

class FakeMember {
  constructor(world, user, roleIds = []) {
    this.world = world;
    this.user = user;
    this.id = user.id;
    this.displayName = user.username;
    this.guild = world.guild;
    this.roles = { cache: new Collection(roleIds.map((id) => [id, world.guild.roles.cache.get(id)])) };
    this.communicationDisabledUntilTimestamp = null;
    this.permissions = new PermissionsBitField(0n);
    this.voice = world.voiceStateFor(this, null);
  }
}

// --- Szerver ---

class FakeGuild {
  constructor(world) {
    this.world = world;
    this.id = nextId();
    this.name = 'Counter-Strike 2 Hungary';
    this.afkChannelId = null;
    this.roles = {
      cache: new Collection(),
      everyone: null,
      fetch: async () => this.roles.cache,
    };
    this.roles.everyone = { id: this.id, name: '@everyone', mentionable: false };
    this.roles.cache.set(this.id, this.roles.everyone);
    this.emojis = { cache: new Collection() };
    this.channels = {
      cache: new Collection(),
      fetch: async (id) => this.channels.cache.get(id) ?? null,
      create: async (options) => {
        if (world.channelCreateFailure) throw world.channelCreateFailure;
        if (world.channelCreateFailOnce) {
          const error = world.channelCreateFailOnce;
          world.channelCreateFailOnce = null;
          throw error;
        }
        const room = new FakeVoiceChannel(world, { name: options.name, parentId: options.parent ?? null, userLimit: options.userLimit });
        // A Discordhoz hasonlóan: a nem létező rangra szóló jog és (ha a bot nem Administrator) a bot saját jogain túli jog
        // kiosztása hibát ad; a „Jogosultságok kezelése” jogot csak Administrator oszthatja ki.
        const me = this.members.me;
        const botBits = me?.permissions?.bitfield ?? PermissionsBitField.All;
        const botIsAdmin = (botBits & PermissionFlagsBits.Administrator) !== 0n;
        for (const overwrite of options.permissionOverwrites ?? []) {
          const allow = PermissionsBitField.resolve(overwrite.allow ?? 0n);
          const deny = PermissionsBitField.resolve(overwrite.deny ?? 0n);
          const type = typeof overwrite.type === 'number' ? overwrite.type : (overwrite.id === this.roles.everyone.id ? 0 : 1);
          if (type === 0 && !this.roles.cache.has(overwrite.id)) throw new DiscordLikeError('Unknown Role', 10011);
          if (!botIsAdmin && ((allow | deny) & ~(botBits & ~PermissionFlagsBits.ManageRoles)) !== 0n) {
            throw new DiscordLikeError('Missing Permissions', 50013);
          }
          room.permissionOverwrites.cache.set(overwrite.id, { id: overwrite.id, type, allow: new PermissionsBitField(allow), deny: new PermissionsBitField(deny) });
        }
        room.reason = options.reason;
        this.channels.cache.set(room.id, room);
        world.client.channels.cache.set(room.id, room);
        world.events.push({ type: 'channelCreate', channelId: room.id, name: room.name });
        return room;
      },
    };
    this.members = {
      cache: new Collection(),
      fetch: async (id) => this.members.cache.get(id) ?? null,
      me: null,
    };
    this.autoModerationRules = { fetch: async () => new Collection() };
  }
}

class FakeClient extends EventEmitter {
  constructor(world) {
    super();
    this.world = world;
    this.user = new FakeUser(world, { id: 'BOT', username: 'CS2 HUN', bot: true });
    this.guilds = { cache: new Collection() };
    this.channels = {
      cache: new Collection(),
      fetch: async (id) => this.channels.cache.get(id) ?? null,
    };
    this.users = {
      cache: new Collection(),
      fetch: async (id) => this.users.cache.get(id) ?? null,
    };
    this.rest = { get: async () => { throw new Error('nincs onboarding'); } };
  }

  // A discord.js kliens `off` metódusa.
  off(event, handler) { return this.removeListener(event, handler); }
}

// --- Interakciók ---

class FakeInteraction {
  constructor(world, user, { channel, message = null, customId = null, kind }) {
    this.world = world;
    this.client = world.client;
    this.kind = kind; // 'command' | 'button' | 'select' | 'modal'
    this.user = user;
    this.member = world.guild.members.cache.get(user.id) ?? null;
    this.memberPermissions = this.member?.permissions ?? new PermissionsBitField(0n);
    this.guild = world.guild;
    this.guildId = world.guild.id;
    this.channel = channel;
    this.channelId = channel?.id;
    this.message = message;
    this.customId = customId;
    this.replied = false;
    this.deferred = false;
    this.ephemeral = false;
    this.deferredKind = null;
    this.createdAt = Date.now();
    this.responses = [];
    this.modalShown = null;
    this.replyMessage = null;
    this.values = [];
    this.options = { getString: () => null };
    this.fields = null;
  }

  isMessageComponent() { return this.kind === 'button' || this.kind === 'select'; }
  isButton() { return this.kind === 'button'; }
  isStringSelectMenu() { return this.kind === 'select'; }
  isModalSubmit() { return this.kind === 'modal'; }
  isFromMessage() { return this.kind === 'modal' && Boolean(this.message); }
  isChatInputCommand() { return this.kind === 'command'; }
  isAutocomplete() { return false; }
  isRepliable() { return true; }

  assertTime() {
    const elapsed = Date.now() - this.createdAt;
    if (!this.replied && !this.deferred && elapsed > this.world.maxFirstResponseMs) {
      this.world.slow.push({ customId: this.customId, kind: this.kind, elapsed });
      throw new DiscordLikeError('Unknown interaction', 10062);
    }
  }

  assertNotAcknowledged() {
    if (this.replied || this.deferred) {
      const error = new Error('The reply to this interaction has already been sent or deferred.');
      error.code = 'InteractionAlreadyReplied';
      throw error;
    }
  }

  record(type, payload) { this.responses.push({ type, payload }); }

  async reply(payload) {
    this.assertTime();
    this.assertNotAcknowledged();
    const body = typeof payload === 'string' ? { content: payload } : payload;
    this.replied = true;
    this.ephemeral = (flagBits(body.flags) & MessageFlags.Ephemeral) !== 0;
    this.replyMessage = new FakeMessage(this.world, this.channel, body, { author: this.client.user, ephemeral: this.ephemeral });
    this.world.ephemeralOrPublic(this.replyMessage);
    this.record('reply', body);
    return this.replyMessage;
  }

  async deferReply(options = {}) {
    this.assertTime();
    this.assertNotAcknowledged();
    this.deferred = true;
    this.deferredKind = 'reply';
    this.ephemeral = (flagBits(options.flags) & MessageFlags.Ephemeral) !== 0;
    this.record('deferReply', options);
  }

  async deferUpdate() {
    this.assertTime();
    this.assertNotAcknowledged();
    if (!this.isMessageComponent() && !(this.kind === 'modal' && this.message)) {
      throw new Error('deferUpdate csak komponens-interakcióra használható');
    }
    this.deferred = true;
    this.deferredKind = 'update';
    this.record('deferUpdate', {});
  }

  async update(payload) {
    this.assertTime();
    this.assertNotAcknowledged();
    if (!this.isMessageComponent() && !(this.kind === 'modal' && this.message)) throw new Error('update csak komponens-interakcióra használható');
    this.replied = true;
    this.deferredKind = 'update';
    await this.message.edit(typeof payload === 'string' ? { content: payload } : payload);
    this.record('update', payload);
  }

  async editReply(payload) {
    if (!this.replied && !this.deferred) {
      const error = new Error('The reply to this interaction has not been sent or deferred.');
      error.code = 'InteractionNotReplied';
      throw error;
    }
    const body = typeof payload === 'string' ? { content: payload } : payload;
    if (this.deferredKind === 'update') {
      await this.message.edit(body);
      this.record('editReply(update)', body);
      return this.message;
    }
    if (!this.replyMessage) {
      this.replyMessage = new FakeMessage(this.world, this.channel, body, { author: this.client.user, ephemeral: this.ephemeral });
      this.world.ephemeralOrPublic(this.replyMessage);
    } else {
      await this.replyMessage.edit(body);
    }
    this.record('editReply', body);
    return this.replyMessage;
  }

  async followUp(payload) {
    if (!this.replied && !this.deferred) {
      const error = new Error('The reply to this interaction has not been sent or deferred.');
      error.code = 'InteractionNotReplied';
      throw error;
    }
    const body = typeof payload === 'string' ? { content: payload } : payload;
    const ephemeral = (flagBits(body.flags) & MessageFlags.Ephemeral) !== 0;
    const message = new FakeMessage(this.world, this.channel, body, { author: this.client.user, ephemeral });
    this.world.ephemeralOrPublic(message);
    this.followUps = [...(this.followUps ?? []), message];
    this.record('followUp', body);
    return message;
  }

  async showModal(modal) {
    this.assertTime();
    this.assertNotAcknowledged();
    if (this.kind === 'modal') throw new Error('modalra nem lehet modalt nyitni');
    const check = validateModal(modal, 'űrlap');
    if (!check.ok) {
      for (const problem of check.problems) this.world.problem(problem);
      const error = new DiscordLikeError('Invalid Form Body', 50035);
      error.status = 400;
      throw error;
    }
    this.modalShown = toJson(modal);
    this.replied = true; // a modal megnyitása válasznak számít
    this.record('showModal', {});
  }
}

class FakeModalFields {
  constructor(map) { this.map = map; }

  getTextInputValue(id) {
    if (!(id in this.map)) throw new Error(`Nincs ilyen mező: ${id}`);
    return String(this.map[id] ?? '');
  }

  getStringSelectValues(id) {
    if (!(id in this.map)) throw new Error(`Nincs ilyen mező: ${id}`);
    const value = this.map[id];
    return Array.isArray(value) ? value : (value == null ? [] : [String(value)]);
  }
}

// --- A világ ---

class World {
  constructor() {
    this.problems = [];
    this.slow = [];
    this.events = [];
    this.console = [];
    this.deniedView = new Map();
    this.maxFirstResponseMs = 2900;
    this.channelCreateFailure = null;
    // Ha meg van adva, csak a következő csatorna-létrehozás ad ezzel hibát (a tartalék-próbálkozás kipróbálásához).
    this.channelCreateFailOnce = null;
    // Ha meg van adva, a tagok áthelyezése (voice.setChannel) ezzel a hibával tér vissza (pl. hiányzó jog).
    this.moveFailure = null;
    this.guild = new FakeGuild(this);
    this.client = new FakeClient(this);
    this.client.guilds.cache.set(this.guild.id, this.guild);
    this.botMember = null;
    this.members = new Map();
    this.timeOffset = 0;
    this.realNow = ORIGINAL_NOW;
  }

  problem(message) {
    if (!this.problems.includes(message)) this.problems.push(message);
  }

  ephemeralOrPublic(message) {
    // A nem privát interakció-válaszok (nyilvános üzenetek) bekerülnek a csatorna üzenetei közé.
    if (!message.ephemeral && message.channel?.messages?.cache) message.channel.messages.cache.set(message.id, message);
  }

  installClock() {
    this.timeOffset = 0;
    Date.now = () => this.realNow() + this.timeOffset;
  }

  advance(ms) { this.timeOffset += ms; }

  restoreClock() { Date.now = this.realNow; }

  captureConsole() {
    this.originalConsole = { error: console.error, warn: console.warn };
    console.error = (...args) => { this.console.push(`ERROR ${args.join(' ')}`); };
    console.warn = (...args) => { this.console.push(`WARN ${args.join(' ')}`); };
  }

  releaseConsole() {
    if (this.originalConsole) Object.assign(console, this.originalConsole);
  }

  addRole(name, { id = nextId(), mentionable = true } = {}) {
    const role = {
      id,
      name,
      mentionable,
      managed: false,
      editable: true,
      guild: this.guild,
      setMentionable: async (value) => { role.mentionable = value; return role; },
    };
    this.guild.roles.cache.set(id, role);
    return role;
  }

  addTextChannel(options = {}) {
    const channel = new FakeChannel(this, options);
    this.guild.channels.cache.set(channel.id, channel);
    this.client.channels.cache.set(channel.id, channel);
    return channel;
  }

  setupBot({ permissions = PermissionsBitField.All } = {}) {
    const user = this.client.user;
    const member = new FakeMember(this, user, []);
    member.permissions = new PermissionsBitField(permissions);
    this.guild.members.cache.set(user.id, member);
    this.guild.members.me = member;
    this.botMember = member;
    return member;
  }

  // Ideiglenes szoba-kezelő (temp voice) csonk: a „létrehozás” csatornák és a kezelt szobák.
  installTempVoice() {
    this.tempVoice = { lobbies: new Set(), managed: new Set() };
    this.client.tempVoiceManager = {
      isLobbyChannelId: (id) => this.tempVoice.lobbies.has(id),
      isManagedChannel: (channel) => this.tempVoice.managed.has(channel?.id),
    };
  }

  // Kategória a saját jogaival: `overwrites`: [{ id, type (0 rang, 1 tag), allow, deny }] (bitmezők).
  addCategory({ id = nextId(), name = 'kategória', overwrites = [] } = {}) {
    const category = new FakeChannel(this, { id, name, type: ChannelType.GuildCategory });
    category.permissionOverwrites = { cache: new Collection() };
    for (const overwrite of overwrites) {
      category.permissionOverwrites.cache.set(overwrite.id, {
        id: overwrite.id,
        type: overwrite.type,
        allow: new PermissionsBitField(PermissionsBitField.resolve(overwrite.allow ?? 0n)),
        deny: new PermissionsBitField(PermissionsBitField.resolve(overwrite.deny ?? 0n)),
      });
    }
    this.guild.channels.cache.set(category.id, category);
    this.client.channels.cache.set(category.id, category);
    return category;
  }

  addVoiceChannel({ name, parentId = null, userLimit = 0, managed = false, lobby = false, hidden = false } = {}) {
    const room = new FakeVoiceChannel(this, { name, parentId, userLimit });
    room.hiddenFromEveryone = hidden;
    this.guild.channels.cache.set(room.id, room);
    this.client.channels.cache.set(room.id, room);
    if (this.tempVoice) {
      if (managed) this.tempVoice.managed.add(room.id);
      if (lobby) this.tempVoice.lobbies.add(room.id);
    }
    return room;
  }

  // A tag hangállapota, a discord.js-hez hasonlóan áthelyezéssel (setChannel): a Discord csak hangcsatornában ülő tagot enged
  // áthelyezni, és csak létező hangcsatornába.
  voiceStateFor(member, channel) {
    const world = this;
    return {
      channelId: channel?.id ?? null,
      channel: channel ?? null,
      async setChannel(target, reason) {
        if (world.moveFailure) throw world.moveFailure;
        const id = typeof target === 'string' ? target : target?.id;
        const room = world.guild.channels.cache.get(id);
        if (!room || room.type !== ChannelType.GuildVoice) throw new DiscordLikeError('Unknown Channel', 10003);
        if (!member.voice.channelId) throw new DiscordLikeError('Target user is not connected to voice.', 40032);
        world.events.push({ type: 'move', memberId: member.id, channelId: id, reason });
        world.moveToVoice(member, room);
        return member;
      },
    };
  }

  // A tag belép egy hangcsatornába / átlép / kilép (null), és a hangállapot-esemény is kimegy.
  moveToVoice(member, channel) {
    const oldChannelId = member.voice.channelId;
    const oldChannel = member.voice.channel;
    oldChannel?.members?.delete(member.id);
    member.voice = this.voiceStateFor(member, channel);
    channel?.members?.set(member.id, member);
    this.client.emit('voiceStateUpdate',
      { id: member.id, channelId: oldChannelId, guild: this.guild },
      { id: member.id, channelId: channel?.id ?? null, guild: this.guild });
  }

  addMember(username, { roleIds = [], id = nextId(), staff = false } = {}) {
    const user = new FakeUser(this, { id, username });
    const member = new FakeMember(this, user, roleIds);
    if (staff) member.permissions = new PermissionsBitField(PermissionFlagsBits.ManageMessages | PermissionFlagsBits.ModerateMembers);
    this.guild.members.cache.set(user.id, member);
    this.client.users.cache.set(user.id, user);
    this.members.set(username, member);
    return member;
  }

  removeMember(member) {
    this.guild.members.cache.delete(member.id);
    this.client.emit('guildMemberRemove', member);
  }

  fakeCommand(user, channel, options = {}) {
    const interaction = new FakeInteraction(this, user, { channel, kind: 'command' });
    // A Discord a parancs azonosítóját és nevét is elküldi (a kártyán ebből lesz kattintható a /csapattárs).
    interaction.commandName = 'csapattars';
    interaction.commandId = this.commandId ?? '1400000000000000777';
    interaction.options = {
      getString: (name) => options[name] ?? null,
      getInteger: (name) => options[name] ?? null,
      getChannel: (name) => options[name] ?? null,
      getUser: (name) => options[name] ?? null,
    };
    return interaction;
  }

  fakeComponent(user, message, control, values = null) {
    const kind = control.kind === 'select' ? 'select' : 'button';
    const interaction = new FakeInteraction(this, user, { channel: message.channel, message, customId: control.customId, kind });
    interaction.values = values ?? [];
    return interaction;
  }

  fakeModalSubmit(user, modal, values, sourceMessage = null) {
    const interaction = new FakeInteraction(this, user, { channel: sourceMessage?.channel ?? null, message: sourceMessage, customId: modal.custom_id, kind: 'modal' });
    interaction.fields = new FakeModalFields(values);
    return interaction;
  }
}

// Az űrlap alapértelmezett kitöltése (úgy, ahogy a Discord kliens előtölti): mezőazonosító -> érték.
function defaultModalValues(modal, overrides = {}) {
  const values = {};
  for (const label of modal.components ?? []) {
    const inner = label.component;
    if (!inner) continue;
    if (inner.type === T.StringSelect) {
      values[inner.custom_id] = (inner.options ?? []).filter((option) => option.default).map((option) => option.value);
    } else if (inner.type === T.TextInput) {
      values[inner.custom_id] = inner.value ?? '';
    }
  }
  return { ...values, ...overrides };
}

module.exports = {
  DiscordLikeError,
  FakeChannel,
  FakeInteraction,
  FakeMessage,
  FakeVoiceChannel,
  World,
  defaultModalValues,
  nextId,
};

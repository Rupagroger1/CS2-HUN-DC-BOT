// A gazdasági próbák kamu Discord-világának (scripts/economy-test/fakes.js) bővítése a PUG-hoz: szerepkörök (@everyone és
// rangok), hangszobák létrehozása és törlése jogosultság-felülírásokkal, a tagok hangállapota (és áthelyezése), a kártya
// szerkesztése azonosító alapján (channel.messages.edit), a privát üzenetek jelzői (message.flags.has), és a PUG-gombok
// megnyomása úgy, ahogy az index.js továbbítja őket a pugManagernek.
const { ChannelType, Collection, MessageFlags, OverwriteType, PermissionFlagsBits, PermissionsBitField } = require('discord.js');
const { DiscordLikeError, FakeInteraction, FakeMessage, nextId } = require('../economy-test/fakes.js');

// A valódi discord.js üzenet jelzője BitField (has() metódussal); a gazdasági próbák kamu üzenete csak számot ad.
Object.defineProperty(FakeMessage.prototype, 'flags', {
  configurable: true,
  get() {
    const bitfield = this.ephemeral ? Number(MessageFlags.Ephemeral) : 0;
    return { bitfield, has: (flag) => (bitfield & Number(flag)) !== 0 };
  },
});

class FakeVoiceChannel {
  constructor(world, { name, parentId = null, userLimit = 0, reason = null }) {
    this.world = world;
    this.id = nextId();
    this.name = name;
    this.type = ChannelType.GuildVoice;
    this.parentId = parentId;
    this.userLimit = userLimit;
    this.reason = reason;
    this.guild = world.guild;
    this.deleted = false;
    this.permissionOverwrites = { cache: new Collection() };
  }

  // A hangban ülő tagok (a discord.js is a hangállapotokból számolja).
  get members() {
    return new Collection([...this.world.guild.members.cache].filter(([, member]) => member.voice?.channelId === this.id));
  }

  canConnect(memberId) {
    const everyone = this.permissionOverwrites.cache.get(this.world.guild.roles.everyone.id);
    const own = this.permissionOverwrites.cache.get(memberId);
    if (own?.allow.has(PermissionFlagsBits.Connect)) return true;
    return !everyone?.deny.has(PermissionFlagsBits.Connect);
  }

  async delete(reason) {
    await this.world.apiCall('deleteChannel', { channel: this });
    if (this.deleted) throw new DiscordLikeError('Unknown Channel', 10003, 404);
    this.deleted = true;
    this.deletedReason = reason;
    this.world.guild.channels.cache.delete(this.id);
    this.world.client.channels.cache.delete(this.id);
    // A bent ülők kiesnek a hangból.
    for (const member of this.members.values()) member.voice = voiceState(this.world, member, null);
    this.world.client.emit('channelDelete', this);
    return this;
  }

  toString() { return `<#${this.id}>`; }
}

function voiceState(world, member, channelId) {
  return {
    channelId,
    get channel() { return channelId ? world.guild.channels.cache.get(channelId) ?? null : null; },
    async setChannel(target) {
      await world.apiCall('moveMember', { member, target });
      const id = typeof target === 'string' ? target : target?.id;
      const room = world.guild.channels.cache.get(id);
      if (!room) throw new DiscordLikeError('Unknown Channel', 10003, 404);
      if (!member.voice.channelId) throw new DiscordLikeError('Target user is not connected to voice.', 40032, 400);
      member.voice = voiceState(world, member, id);
      return member;
    },
  };
}

function extendChannel(world, channel, { parentId = null } = {}) {
  channel.parentId = parentId;
  channel.messages.edit = async (id, payload) => {
    await world.apiCall('edit', { channelMessageId: id });
    const message = channel.messages.cache.get(id);
    if (!message || message.deleted) throw new DiscordLikeError('Unknown Message', 10008, 404);
    message.apply(payload);
    return message;
  };
  return channel;
}

function extendWorld(world) {
  const { guild, client } = world;
  guild.roles = {
    cache: new Collection(),
    fetch: async (id) => (id ? guild.roles.cache.get(id) ?? null : guild.roles.cache),
  };
  guild.roles.everyone = { id: guild.id, name: '@everyone' };
  guild.roles.cache.set(guild.id, guild.roles.everyone);
  guild.emojis = { cache: new Collection() };
  client.guilds = { cache: new Collection([[guild.id, guild]]) };
  extendChannel(world, world.channel, { parentId: '1100000000000000777' });

  world.createdRooms = [];
  guild.channels.fetch = async (id) => {
    await world.apiCall('fetchChannel', { id });
    const channel = guild.channels.cache.get(id);
    if (!channel) throw new DiscordLikeError('Unknown Channel', 10003, 404);
    return channel;
  };
  guild.channels.create = async (options) => {
    await world.apiCall('createChannel', { options });
    if (options.type !== ChannelType.GuildVoice) throw new Error('A próbában csak hangszoba hozható létre.');
    const room = new FakeVoiceChannel(world, {
      name: options.name, parentId: options.parent ?? null, userLimit: options.userLimit ?? 0, reason: options.reason ?? null,
    });
    if (world.ignoreOverwrites) {
      // Olyan eset, amikor a Discord létrehozza a szobát, de a felülírások nélkül (a bot nem állíthatja be őket).
    } else {
      for (const overwrite of options.permissionOverwrites ?? []) {
        // A discord.js típus nélkül a gyorsítótárban keresi a tagot / szerepkört, és újraindítás után ez hibát dobhat.
        if (overwrite.type !== OverwriteType.Member && overwrite.type !== OverwriteType.Role) {
          world.problem(`Jogosultság-felülírás típus nélkül: ${overwrite.id}`);
        }
        const bits = (list) => (list ?? []).reduce((acc, bit) => acc | BigInt(bit), 0n);
        room.permissionOverwrites.cache.set(overwrite.id, {
          id: overwrite.id,
          type: overwrite.type,
          allow: new PermissionsBitField(bits(overwrite.allow)),
          deny: new PermissionsBitField(bits(overwrite.deny)),
        });
      }
    }
    if (String(options.name ?? '').length > 100) world.problem(`Túl hosszú csatornanév: ${options.name}`);
    guild.channels.cache.set(room.id, room);
    client.channels.cache.set(room.id, room);
    world.createdRooms.push(room);
    return room;
  };

  world.addPugChannel = (name) => extendChannel(world, world.addChannel(name), { parentId: '1100000000000000778' });

  // Szál egy szöveges csatornában: a szülője a csatorna (nem kategória), a kategória a csatorna szülője.
  world.addPugThread = (name, parentChannel) => {
    const thread = extendChannel(world, world.addChannel(name), { parentId: parentChannel.id });
    thread.isThread = () => true;
    thread.parent = parentChannel;
    return thread;
  };

  // Tag a megadott szerepkörökkel (pl. Premier-sáv), opcionálisan adminisztrátori jogokkal.
  world.addPugMember = (username, { roleIds = [], staff = false } = {}) => {
    const user = world.addUser(username);
    const member = guild.members.cache.get(user.id);
    for (const id of roleIds) {
      if (!guild.roles.cache.has(id)) guild.roles.cache.set(id, { id, name: `rang-${id.slice(-4)}` });
      member.roles.cache.set(id, guild.roles.cache.get(id));
    }
    member.voice = voiceState(world, member, null);
    member.communicationDisabledUntilTimestamp = null;
    member.staff = staff;
    return user;
  };

  // Belépés egy (meglévő) hangszobába, vagy kilépés (null).
  world.setVoice = (user, channel) => {
    const member = guild.members.cache.get(user.id);
    member.voice = voiceState(world, member, channel?.id ?? null);
  };

  world.addLobbyVoice = (name = 'PUG váró') => {
    const room = new FakeVoiceChannel(world, { name });
    guild.channels.cache.set(room.id, room);
    client.channels.cache.set(room.id, room);
    return room;
  };

  // PUG-gomb megnyomása: ugyanúgy jut el a pugManagerhez, mint az index.js-ben (isPugInteraction -> handleInteraction).
  world.pugPress = (manager, user, message, customId) => {
    const interaction = new FakeInteraction(world, { kind: 'button', user, channel: message.channel, message, customId });
    const member = guild.members.cache.get(user.id);
    interaction.memberPermissions = member?.staff
      ? new PermissionsBitField(PermissionFlagsBits.ManageMessages)
      : new PermissionsBitField(0n);
    world.watchFirstResponse(interaction);
    interaction.done = manager.isPugInteraction(interaction)
      ? manager.handleInteraction(interaction).catch((error) => world.problem(`A PUG-gomb kivétellel állt le: ${error?.stack ?? error}`))
      : Promise.resolve(world.problem(`Nem PUG-gomb: ${customId}`));
    return interaction;
  };

  world.pugClick = (manager, user, message, matcher) => {
    const button = world.findButton(message, matcher);
    if (button.disabled) throw new Error(`A gomb le van tiltva: ${button.label || button.customId}`);
    return world.pugPress(manager, user, message, button.customId);
  };

  return world;
}

module.exports = { FakeVoiceChannel, extendWorld };

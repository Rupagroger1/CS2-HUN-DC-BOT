// A Rush mód beállítója (services/lfgModeSetup.js, /admin rush-beallitas): egy kamu szerveren a Premier mintájára létrehozza a
// rangot, a kategóriát, a keresési csatornát, a „létrehozás” szobát (3 fős csapatszobákkal), a csapatkereső beállítását és a
// bevezető opcióját; másodszorra semmit nem hoz létre újra; jogosultsághiánynál érthető, lépésenkénti jelentés.
// Futtatás: node scripts/lfg-test/mode-setup.js (a csapatkereső próbakörnyezetében: ideiglenes SQLite).
const { ChannelType, Collection, PermissionsBitField } = require('discord.js');
const { boot, cleanup, src } = require('./harness.js');

const results = [];
function check(name, condition, detail = '') {
  results.push({ name, ok: Boolean(condition), detail });
  process.stdout.write(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail && !condition ? `  -> ${detail}` : ''}\n`);
}

let counter = 9_100_000_000_000_000n;
const nextId = () => String((counter += 1n));

function overwrites(list) {
  const cache = new Collection();
  for (const item of list) cache.set(item.id, { id: item.id, type: item.type, allow: new PermissionsBitField(item.allow), deny: new PermissionsBitField(item.deny ?? 0n) });
  return { cache };
}

// Kamu szerver: rangok, típusos csatornák (kategória, szöveges, hang), pozíció, a bevezető REST-je.
function fakeGuild({ id, premierRoleId, premierTextId, wingmanTextId, failRoles = false, boosted = true, premierOptionEmoji = true }) {
  const guild = { id, client: {}, features: boosted ? ['ROLE_ICONS', 'COMMUNITY'] : ['COMMUNITY'] };
  const created = { roles: [], channels: [], puts: [], emojis: [], icons: [] };
  // A szerver emojijai: a csapatkereső Premier-emojija (lfgModes.js) már megvan.
  guild.emojis = {
    cache: new Collection([['1470112246456652088', { id: '1470112246456652088', name: 'Premier', animated: false }]]),
    async create({ attachment, name }) {
      const emoji = { id: nextId(), name, animated: false, size: Buffer.isBuffer(attachment) ? attachment.length : 0, source: typeof attachment === 'string' ? attachment : null };
      guild.emojis.cache.set(emoji.id, emoji);
      created.emojis.push(emoji);
      return emoji;
    },
  };
  guild.roles = {
    cache: new Collection(),
    async create(options) {
      if (failRoles) throw Object.assign(new Error('Missing Permissions'), { code: 50013 });
      const role = { id: nextId(), name: options.name, color: options.color, mentionable: options.mentionable, position: 1, icon: null };
      role.setPosition = async (position) => { role.position = position; return role; };
      role.setIcon = async (image) => { role.icon = 'ikon'; created.icons.push(image); return role; };
      role.setColor = async (color) => { role.color = color; return role; };
      guild.roles.cache.set(role.id, role);
      created.roles.push(role);
      return role;
    },
  };
  guild.roles.cache.set(premierRoleId, { id: premierRoleId, name: 'Premier', mentionable: true, position: 40 });
  const addChannel = (data) => {
    const channel = { position: 0, ...data };
    channel.setPosition = async (position) => { channel.position = position; return channel; };
    guild.channels.cache.set(channel.id, channel);
    return channel;
  };
  guild.channels = {
    cache: new Collection(),
    fetch: async (channelId) => guild.channels.cache.get(channelId) ?? null,
    async create(options) {
      const channel = addChannel({
        id: nextId(),
        name: options.name,
        type: options.type,
        parentId: options.parent ?? null,
        topic: options.topic ?? null,
        rateLimitPerUser: options.rateLimitPerUser ?? 0,
        bitrate: options.bitrate ?? null,
        permissionOverwrites: overwrites(options.permissionOverwrites ?? []),
      });
      created.channels.push(channel);
      return channel;
    },
  };
  const staff = '7000000000000000001';
  const premierCategory = addChannel({ id: nextId(), name: 'PREMIER', type: ChannelType.GuildCategory, position: 3,
    permissionOverwrites: overwrites([{ id, type: 0, allow: 0n, deny: PermissionsBitField.Flags.ViewChannel }, { id: staff, type: 0, allow: PermissionsBitField.Flags.ViewChannel }]) });
  const wingmanCategory = addChannel({ id: nextId(), name: 'SZÁRNYSEGÉD', type: ChannelType.GuildCategory, position: 5, permissionOverwrites: overwrites([]) });
  addChannel({ id: premierTextId, name: '🔎 | premier', type: ChannelType.GuildText, parentId: premierCategory.id, topic: 'Premier csapattárs: /csapattárs', rateLimitPerUser: 30,
    permissionOverwrites: overwrites([{ id: staff, type: 0, allow: PermissionsBitField.Flags.SendMessages }]) });
  addChannel({ id: wingmanTextId, name: '🔎 | szárnysegéd', type: ChannelType.GuildText, parentId: wingmanCategory.id, permissionOverwrites: overwrites([]) });
  const premierLobby = addChannel({ id: nextId(), name: '➕ | létrehozás', type: ChannelType.GuildVoice, parentId: premierCategory.id, bitrate: 96000,
    permissionOverwrites: overwrites([{ id: staff, type: 0, allow: PermissionsBitField.Flags.Connect }]) });
  const onboarding = {
    guild_id: id, enabled: true, mode: 0, default_channel_ids: [premierTextId],
    prompts: [
      { id: '1113155020473499680', type: 0, title: 'Milyen játékmódokat játszol?', single_select: false, required: false, in_onboarding: true,
        options: [{ id: 'o1', title: 'Premier', description: null, role_ids: [premierRoleId], channel_ids: [], emoji: premierOptionEmoji ? { id: '555', name: 'Premier', animated: false } : null }] },
      { id: '1160574685218607168', type: 0, title: 'Premier', single_select: true, required: false, in_onboarding: true,
        options: [{ id: 'o2', title: '1,000-4,999', description: null, role_ids: ['8000000000000000001'], channel_ids: [], emoji: { id: null, name: '⚪', animated: false } }] },
    ],
  };
  guild.client.rest = {
    get: async () => JSON.parse(JSON.stringify(onboarding)),
    put: async (route, { body }) => {
      created.puts.push(body);
      // A Discord válasza: az opciók emoji-objektummal.
      onboarding.prompts = body.prompts.map((prompt) => ({ ...prompt, options: prompt.options.map((option) => ({
        ...option, id: option.id ?? nextId(), emoji: option.emoji_id || option.emoji_name ? { id: option.emoji_id, name: option.emoji_name, animated: option.emoji_animated } : null,
      })) }));
      return onboarding;
    },
  };
  return { guild, created, premierCategory, wingmanCategory, premierLobby, staff, onboarding };
}

(async () => {
  const env = await boot();
  const { world, manager } = env;
  const { setupRushMode } = require(src('services/lfgModeSetup.js'));
  const { getJsonState } = require(src('database.js'));
  manager.maintainRoleLock = async () => {};
  try {
    const premierRoleId = env.directory.modes.premier.modeRoleId;
    const fake = fakeGuild({ id: world.guild.id, premierRoleId, premierTextId: '1112063360679293018', wingmanTextId: '1268165013596672023' });
    const lobbies = [];
    const tempVoice = {
      configs: [{ lobbyChannelId: fake.premierLobby.id, categoryId: fake.premierCategory.id, namePrefix: 'Csapat', userLimit: 5, cooldownMs: 30000, lobbyTimeoutMs: 5000 }],
      getConfigs() { return this.configs; },
      getConfigByLobbyId(lobbyId) { return this.configs.find((config) => config.lobbyChannelId === lobbyId) ?? null; },
      async addExtraLobby(config) { lobbies.push(config); this.configs.push(config); return config; },
    };

    // --- Első futás: minden létrejön ---
    const first = await setupRushMode({ guild: fake.guild, lfgManager: manager, tempVoice });
    const status = (label) => first.report.find((item) => item.label.startsWith(label))?.status;
    check('S1 minden lépés sikerült', first.ok && first.report.every((item) => ['created', 'updated', 'exists'].includes(item.status))
      && first.report.filter((item) => item.status === 'created').length >= 9, JSON.stringify(first.report));
    const emoji = fake.created.emojis[0];
    check('S1b Rush szerver-emoji a 256 px-es toronyból', emoji?.name === 'rush' && emoji.size > 1000 && emoji.size < 256 * 1024, JSON.stringify(emoji));
    check('S1c a @Rush rang ikont kapott (Boost 2-vel) és az ikon pirosát', fake.created.icons.length === 1 && fake.created.roles[0].color === 0xd8333f);
    const savedEmoji = (await getJsonState(`lfg_config:${world.guild.id}`))?.modeEmojis?.rush;
    const { MODES } = require(src('services/lfgModes.js'));
    check('S1d a csapatkereső hirdetésein a Rush-emoji', savedEmoji === `<:rush:${emoji.id}>` && MODES.rush.emoji === savedEmoji, `${savedEmoji} ${MODES.rush.emoji}`);
    const role = fake.created.roles[0];
    check('S2 @Rush rang a Premier alatt, ugyanúgy említhető', role?.name === 'Rush' && role.mentionable === true && role.position === 40, JSON.stringify(role));
    const category = fake.created.channels.find((channel) => channel.type === ChannelType.GuildCategory);
    check('S3 RUSH kategória a Szárnysegéd után, a Premier kategória jogaival', category?.name === 'RUSH' && category.position === fake.wingmanCategory.position + 1
      && category.permissionOverwrites.cache.size === fake.premierCategory.permissionOverwrites.cache.size
      && category.permissionOverwrites.cache.get(fake.staff)?.allow.has(PermissionsBitField.Flags.ViewChannel), JSON.stringify(category?.position));
    const text = fake.created.channels.find((channel) => channel.type === ChannelType.GuildText);
    check('S4 a keresések csatornája: név, téma, lassítás, jogok a Premierről', text?.name === '🔎 | rush' && /mód: Rush – 3 fős csapat, rang nélkül/.test(text.topic ?? '')
      && text.rateLimitPerUser === 30 && text.parentId === category.id && text.permissionOverwrites.cache.has(fake.staff), JSON.stringify({ name: text?.name, topic: text?.topic }));
    const lobby = fake.created.channels.find((channel) => channel.type === ChannelType.GuildVoice);
    check('S5 „létrehozás” hangszoba a kategóriában, a Premier lobbi nevével és jogaival', lobby?.name === '➕ | létrehozás' && lobby.parentId === category.id
      && lobby.bitrate === 96000 && lobby.permissionOverwrites.cache.has(fake.staff));
    check('S6 3 fős csapatszobák a szobakezelőben (a Premier beállításaival)', lobbies.length === 1 && lobbies[0].lobbyChannelId === lobby.id && lobbies[0].userLimit === 3
      && lobbies[0].categoryId === category.id && lobbies[0].namePrefix === 'Csapat' && lobbies[0].cooldownMs === 30000, JSON.stringify(lobbies));
    const config = await getJsonState(`lfg_config:${world.guild.id}`);
    check('S7 csapatkereső: a csatorna és a módrang elmentve', config?.channels?.rush === text.id && config?.modeRoles?.rush === role.id, JSON.stringify(config));
    check('S7b a csapatkereső azonnal ismeri', (await manager.channelIdFor(world.guild.id, 'rush')) === text.id);
    const put = fake.created.puts[0];
    const modesPrompt = put?.prompts.find((prompt) => prompt.id === '1113155020473499680');
    const rushOption = modesPrompt?.options.find((option) => option.title === 'Rush');
    check('S8 a bevezető Játékmódok kérdésébe új opció a ranggal, a csatornával és a Rush-emojival', rushOption && rushOption.role_ids[0] === role.id && rushOption.channel_ids[0] === text.id && !rushOption.id
      && rushOption.emoji_id === emoji.id && rushOption.emoji_name === 'rush', JSON.stringify(rushOption));
    const premierOption = modesPrompt?.options.find((option) => option.title === 'Premier');
    const otherPrompt = put?.prompts.find((prompt) => prompt.id === '1160574685218607168');
    check('S9 a meglévő opciók azonosítóval és emojival maradnak (emoji_id / emoji_name)', premierOption?.id === 'o1' && premierOption.emoji_id === '555' && premierOption.emoji_name === 'Premier'
      && otherPrompt?.options[0].emoji_name === '⚪' && otherPrompt.options[0].emoji_id === null && !('emoji' in premierOption), JSON.stringify(premierOption));
    check('S10 a bevezető többi beállítása változatlan', put?.enabled === true && put.mode === 0 && put.default_channel_ids.join() === '1112063360679293018');
    check('S11 a lépések olvasható jelentése', status('@Rush') === 'created' && status('Rangválasztó') === 'created');

    // --- Második futás: semmi nem duplázódik ---
    const second = await setupRushMode({ guild: fake.guild, lfgManager: manager, tempVoice });
    check('S12 másodszorra minden „már megvolt”', second.ok && second.report.every((item) => item.status === 'exists'), JSON.stringify(second.report));
    check('S13 nem jött létre új rang, csatorna, szoba, emoji, és a bevezető sem íródott újra', fake.created.roles.length === 1 && fake.created.channels.length === 3
      && lobbies.length === 1 && fake.created.puts.length === 1 && fake.created.emojis.length === 1 && fake.created.icons.length === 1);

    // --- A már beállított (ikon nélküli) Rush pótlása + a Premier-opció ikonja, Boost nélkül ---
    const plain = fakeGuild({ id: world.guild.id, premierRoleId, premierTextId: '1112063360679293018', wingmanTextId: '1268165013596672023', boosted: false, premierOptionEmoji: false });
    // Ezen a szerveren a csapatkereső Premier-ikonja nem szerver-emoji (alkalmazás-emoji): a képéből készül egy.
    plain.guild.emojis.cache.delete('1470112246456652088');
    const plainTemp = { configs: [...tempVoice.configs], getConfigs() { return this.configs; }, getConfigByLobbyId(lobbyId) { return this.configs.find((c) => c.lobbyChannelId === lobbyId) ?? null; }, async addExtraLobby(c) { this.configs.push(c); } };
    const third = await setupRushMode({ guild: plain.guild, lfgManager: manager, tempVoice: plainTemp });
    const iconStep = third.report.find((item) => item.label === '@Rush rang ikonja');
    check('S15 Boost nélkül a rangikon érthetően kimarad, a többi rendben', third.ok && iconStep?.status === 'skipped' && /Boost/.test(iconStep.detail), JSON.stringify(third.report));
    const plainModes = plain.created.puts[0]?.prompts.find((prompt) => prompt.id === '1113155020473499680');
    const plainPremier = plainModes?.options.find((option) => option.title === 'Premier');
    const premierEmoji = plain.created.emojis.find((item) => item.name === 'premier');
    check('S16 Premier szerver-emoji a csapatkereső Premier-ikonjának képéből, és az ikon nélküli Premier-opció ezt kapja', premierEmoji
      && premierEmoji.source === 'https://cdn.discordapp.com/emojis/1470112246456652088.png?size=128&quality=lossless'
      && plainPremier?.emoji_id === premierEmoji.id && plainPremier.emoji_name === 'premier', JSON.stringify({ premierEmoji, plainPremier }));

    // --- Az első változat (a Premier témáját másolta) csatornájának témája a Rush-hoz igazodik; a kézzel írthoz nem nyúl ---
    text.topic = 'Rush csapattárs: /csapattárs';
    text.setTopic = async (topic) => { text.topic = topic; return text; };
    const retopic = await setupRushMode({ guild: fake.guild, lfgManager: manager, tempVoice });
    check('S17 a régi (Premierről másolt) téma a Rush sajátjára cserélődik', /rang nélkül/.test(text.topic) && retopic.report.find((item) => item.label === 'Keresések csatornája')?.status === 'updated', text.topic);
    text.topic = 'Saját szöveg';
    await setupRushMode({ guild: fake.guild, lfgManager: manager, tempVoice });
    check('S18 a kézzel átírt témához nem nyúl', text.topic === 'Saját szöveg');

    // --- Jogosultsághiány: érthető jelentés, a többi lépés nem omlik össze ---
    const broken = fakeGuild({ id: '9200000000000000001', premierRoleId, premierTextId: '1112063360679293018', wingmanTextId: '1268165013596672023', failRoles: true });
    const failed = await setupRushMode({ guild: broken.guild, lfgManager: manager, tempVoice: { getConfigs: () => [], addExtraLobby: async () => {} } });
    const roleStep = failed.report.find((item) => item.label.startsWith('@Rush'));
    check('S14 rang nélkül: a rang lépése hibát jelez, a csatornák létrejönnek, a csapatkereső és a bevezető nem (rang kell hozzá)', !failed.ok && roleStep?.status === 'failed'
      && /Missing Permissions/.test(roleStep.detail) && failed.report.some((item) => item.label === 'RUSH kategória' && item.status === 'created')
      && !failed.report.some((item) => item.label.startsWith('Csapatkereső') || item.label.startsWith('Rangválasztó')), JSON.stringify(failed.report));
  } catch (error) {
    check('kivétel', false, error.stack);
  } finally {
    cleanup(world);
  }
  const failedCount = results.filter((item) => !item.ok).length;
  process.stdout.write(`\n${results.length - failedCount}/${results.length} rendben\n`);
  process.exit(failedCount ? 1 : 0);
})();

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
function fakeGuild({ id, premierRoleId, wingmanRoleId, premierTextId, wingmanTextId, failRoles = false, boosted = true, premierOptionEmoji = true }) {
  const guild = { id, client: {}, features: boosted ? ['ROLE_ICONS', 'COMMUNITY'] : ['COMMUNITY'] };
  const created = { roles: [], channels: [], puts: [], emojis: [], icons: [], deleted: [], panels: 0, modeRoleIcons: [], deletedRoles: [], deletedChannels: [] };
  const withDelete = (emoji, cache) => Object.assign(emoji, { async delete() { cache?.delete(emoji.id); created.deleted.push(emoji.name); return emoji; } });
  // A szerver emojijai: a bevezető régi Premier- és Szárnysegéd-ikonja (szerver-emoji).
  guild.emojis = { cache: new Collection() };
  for (const [emojiId, name] of [['555', 'Premier'], ['777', 'wingman'], ['888', 'CS2'], ['999', 'faceit']]) guild.emojis.cache.set(emojiId, withDelete({ id: emojiId, name, animated: false }, guild.emojis.cache));
  guild.emojis.create = async ({ attachment, name }) => {
    const emoji = withDelete({ id: nextId(), name, animated: false, size: Buffer.isBuffer(attachment) ? attachment.length : 0 }, guild.emojis.cache);
    guild.emojis.cache.set(emoji.id, emoji);
    created.emojis.push(emoji);
    return emoji;
  };
  // A bot alkalmazás-emojijai: a csapatkereső régi Premier-ikonja (lfgModes.js).
  const appEmojis = new Collection([['1470112246456652088', null]]);
  appEmojis.set('1470112246456652088', withDelete({ id: '1470112246456652088', name: 'Premier', animated: false }, appEmojis));
  guild.client.application = { emojis: { fetch: async (emojiId) => appEmojis.get(emojiId) ?? Promise.reject(new Error('Unknown Emoji')) } };
  // A rangválasztó panel: az első frissítés új panelt küld, utána naprakész.
  guild.client.selfRoles = { async ensurePanel() { created.panels += 1; return created.panels === 1 ? { messageId: '1' } : { status: 'unchanged' }; } };
  guild.roles = {
    cache: new Collection(),
    async create(options) {
      if (failRoles) throw Object.assign(new Error('Missing Permissions'), { code: 50013 });
      const role = { id: nextId(), name: options.name, color: options.color, mentionable: options.mentionable, position: 1, icon: null };
      role.setPosition = async (position) => { role.position = position; return role; };
      role.setIcon = async (image) => { role.icon = 'ikon'; created.icons.push(image); return role; };
      role.setColor = async (color) => { role.color = color; return role; };
      role.delete = async () => { guild.roles.cache.delete(role.id); created.deletedRoles.push(role.name); return role; };
      guild.roles.cache.set(role.id, role);
      created.roles.push(role);
      return role;
    },
  };
  // A meglévő módrangok (a régi ikonjukkal); a rangikon cseréje új hash-t ad.
  for (const [roleId, name] of [[premierRoleId, 'Premier'], [wingmanRoleId, 'Szárnysegéd']]) {
    const modeRole = { id: roleId, name, mentionable: true, position: name === 'Premier' ? 40 : 38, icon: 'regi-ikon' };
    modeRole.setIcon = async (image) => { modeRole.icon = `uj-ikon-${created.modeRoleIcons.length}`; created.modeRoleIcons.push({ name, size: image.length }); return modeRole; };
    guild.roles.cache.set(roleId, modeRole);
  }
  const addChannel = (data) => {
    const channel = { position: 0, ...data };
    channel.setPosition = async (position) => { channel.position = position; return channel; };
    channel.delete = async () => { guild.channels.cache.delete(channel.id); created.deletedChannels.push(channel.name); return channel; };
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
        options: [
          { id: 'o1', title: 'Premier', description: null, role_ids: [premierRoleId], channel_ids: [], emoji: premierOptionEmoji ? { id: '555', name: 'Premier', animated: false } : null },
          { id: 'o3', title: 'Szárnysegéd', description: null, role_ids: [wingmanRoleId], channel_ids: [], emoji: { id: '777', name: 'wingman', animated: false } },
          { id: 'o4', title: 'Versengő', description: null, role_ids: ['8000000000000000011'], channel_ids: [], emoji: { id: '888', name: 'CS2', animated: false } },
          { id: 'o5', title: 'Faceit', description: null, role_ids: ['8000000000000000012'], channel_ids: [], emoji: { id: '999', name: 'faceit', animated: false } },
        ] },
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
  return { guild, created, premierCategory, wingmanCategory, premierLobby, staff, onboarding, appEmojis };
}

(async () => {
  const env = await boot();
  const { world, manager } = env;
  const { setupRushMode } = require(src('services/lfgModeSetup.js'));
  const { getJsonState, setJsonState: saveState } = require(src('database.js'));
  manager.maintainRoleLock = async () => {};
  try {
    const premierRoleId = env.directory.modes.premier.modeRoleId;
    const wingmanRoleId = env.directory.modes.szarnyseged.modeRoleId;
    const fake = fakeGuild({ id: world.guild.id, premierRoleId, wingmanRoleId, premierTextId: '1112063360679293018', wingmanTextId: '1268165013596672023' });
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
    check('S2 @Roham rang a Premier alatt, ugyanúgy említhető', role?.name === 'Roham' && role.mentionable === true && role.position === 40, JSON.stringify(role));
    const category = fake.created.channels.find((channel) => channel.type === ChannelType.GuildCategory);
    check('S3 ROHAM kategória a Szárnysegéd után, a Premier kategória jogaival', category?.name === 'ROHAM' && category.position === fake.wingmanCategory.position + 1
      && category.permissionOverwrites.cache.size === fake.premierCategory.permissionOverwrites.cache.size
      && category.permissionOverwrites.cache.get(fake.staff)?.allow.has(PermissionsBitField.Flags.ViewChannel), JSON.stringify(category?.position));
    const text = fake.created.channels.find((channel) => channel.type === ChannelType.GuildText);
    check('S4 a keresések csatornája: név, téma, lassítás, jogok a Premierről', text?.name === '🔎 | roham' && /mód: Roham – 3 fős csapat, rang nélkül/.test(text.topic ?? '')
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
    const rushOption = modesPrompt?.options.find((option) => option.title === 'Roham');
    check('S8 a bevezető Játékmódok kérdésébe új opció a ranggal, a csatornával és a Rush-emojival', rushOption && rushOption.role_ids[0] === role.id && rushOption.channel_ids[0] === text.id && !rushOption.id
      && rushOption.emoji_id === emoji.id && rushOption.emoji_name === 'rush', JSON.stringify(rushOption));
    const premierOption = modesPrompt?.options.find((option) => option.title === 'Premier');
    const otherPrompt = put?.prompts.find((prompt) => prompt.id === '1160574685218607168');
    check('S9 a meglévő opciók azonosítóval és emojival maradnak (emoji_id / emoji_name)', premierOption?.id === 'o1' && typeof premierOption.emoji_id === 'string'
      && otherPrompt?.options[0].emoji_name === '⚪' && otherPrompt.options[0].emoji_id === null && !('emoji' in premierOption), JSON.stringify(premierOption));
    const newPremier = fake.created.emojis.find((item) => item.name === 'premier');
    const newWingman = fake.created.emojis.find((item) => item.name === 'szarnyseged');
    check('S19 új Premier- és Szárnysegéd-ikon (szerver-emoji a 256 px-es képből)', newPremier?.size > 1000 && newPremier.size < 256 * 1024
      && newWingman?.size > 1000 && newWingman.size < 256 * 1024, JSON.stringify(fake.created.emojis));
    const wingmanOption = modesPrompt?.options.find((option) => option.title === 'Szárnysegéd');
    check('S20 a bevezetőben a Premier- és a Szárnysegéd-opció az új ikont kapja (azonosítójuk marad)', premierOption?.emoji_id === newPremier?.id && premierOption.emoji_name === 'premier'
      && wingmanOption?.id === 'o3' && wingmanOption.emoji_id === newWingman?.id && wingmanOption.emoji_name === 'szarnyseged', JSON.stringify({ premierOption, wingmanOption }));
    check('S21 a régi Premier-ikonok törölve (a bevezetőé és a csapatkeresőé), a régi Szárnysegéd-, CS2- és faceit-emoji marad', fake.created.deleted.sort().join() === 'Premier,Premier'
      && !fake.guild.emojis.cache.has('555') && !fake.appEmojis.has('1470112246456652088') && ['777', '888', '999'].every((emojiId) => fake.guild.emojis.cache.has(emojiId)), JSON.stringify(fake.created.deleted));
    const newVersengo = fake.created.emojis.find((item) => item.name === 'versengo');
    const newFaceit = fake.created.emojis.find((item) => item.name === 'faceit_mod');
    const versengoOption = modesPrompt?.options.find((option) => option.title === 'Versengő');
    const faceitOption = modesPrompt?.options.find((option) => option.title === 'Faceit');
    check('S30 új Versengő- és Faceit-ikon (saját néven), a bevezetőben az opciójuk megkapja (azonosítójuk marad)', newVersengo?.size > 1000 && newFaceit?.size > 1000
      && versengoOption?.id === 'o4' && versengoOption.emoji_id === newVersengo.id && versengoOption.emoji_name === 'versengo'
      && faceitOption?.id === 'o5' && faceitOption.emoji_id === newFaceit.id && faceitOption.emoji_name === 'faceit_mod', JSON.stringify({ versengoOption, faceitOption }));
    const savedModes = (await getJsonState(`lfg_config:${world.guild.id}`))?.modeEmojis ?? {};
    check('S22 a csapatkereső hirdetésein az új ikonok', savedModes.premier === `<:premier:${newPremier?.id}>` && savedModes.szarnyseged === `<:szarnyseged:${newWingman?.id}>`
      && savedModes.versengo === `<:versengo:${newVersengo?.id}>` && savedModes.faceit === `<:faceit_mod:${newFaceit?.id}>`
      && ['premier', 'szarnyseged', 'versengo', 'faceit'].every((mode) => MODES[mode].emoji === savedModes[mode]), JSON.stringify(savedModes));
    check('S23 a rangválasztó panel azonnal frissült', fake.created.panels === 1 && status('Rangválasztó panel') === 'updated');
    check('S24 a @Premier és a @Szárnysegéd rang ikonja az új kép', fake.created.modeRoleIcons.map((item) => item.name).join() === 'Premier,Szárnysegéd'
      && fake.created.modeRoleIcons.every((item) => item.size > 1000) && status('@Premier rang ikonja') === 'updated' && status('@Szárnysegéd rang ikonja') === 'updated'
      && fake.guild.roles.cache.get(premierRoleId).icon === 'uj-ikon-0', JSON.stringify(fake.created.modeRoleIcons));
    check('S10 a bevezető többi beállítása változatlan', put?.enabled === true && put.mode === 0 && put.default_channel_ids.join() === '1112063360679293018');
    check('S11 a lépések olvasható jelentése', status('@Roham') === 'created' && status('Rangválasztó') === 'created');

    // --- Második futás: semmi nem duplázódik ---
    const second = await setupRushMode({ guild: fake.guild, lfgManager: manager, tempVoice });
    check('S12 másodszorra minden „már megvolt”', second.ok && second.report.every((item) => item.status === 'exists'), JSON.stringify(second.report));
    check('S13 nem jött létre új rang, csatorna, szoba, emoji, és a bevezető sem íródott újra', fake.created.roles.length === 1 && fake.created.channels.length === 3
      && lobbies.length === 1 && fake.created.puts.length === 1 && fake.created.emojis.length === 5 && fake.created.icons.length === 1 && fake.created.deleted.length === 2
      && fake.created.modeRoleIcons.length === 2);

    // --- Egy ikon képe megváltozik (a Szárnysegéd 1-es változata van fent): a következő futás az új képet tölti fel ---
    {
      const key = `lfg_config:${world.guild.id}`;
      const before = await getJsonState(key);
      const oldWingmanId = /:(\d+)>/.exec(before.modeEmojis.szarnyseged)[1];
      await saveState(key, { ...before, modeIconVersions: { ...before.modeIconVersions, szarnyseged: 1 }, modeRoleIconVersions: { ...before.modeRoleIconVersions, szarnyseged: 1 } });
      const upgrade = await setupRushMode({ guild: fake.guild, lfgManager: manager, tempVoice });
      const after = await getJsonState(key);
      const replacement = fake.created.emojis.at(-1);
      const upgradedOption = fake.created.puts.at(-1)?.prompts.find((prompt) => prompt.id === '1113155020473499680')?.options.find((option) => option.title === 'Szárnysegéd');
      check('S31 új képváltozatnál a Szárnysegéd-ikon újra felkerül (a régi változat törlődik), a bevezető, a csapatkereső és a rang is az újat kapja',
        upgrade.ok && fake.created.emojis.length === 6 && replacement.name === 'szarnyseged' && !fake.guild.emojis.cache.has(oldWingmanId)
        && upgradedOption?.id === 'o3' && upgradedOption.emoji_id === replacement.id && after.modeEmojis.szarnyseged === `<:szarnyseged:${replacement.id}>`
        && after.modeIconVersions.szarnyseged === 3 && fake.created.modeRoleIcons.length === 3 && fake.created.modeRoleIcons.at(-1).name === 'Szárnysegéd'
        && fake.created.puts.length === 2 && upgrade.report.filter((item) => item.status !== 'exists').length === 4, JSON.stringify(upgrade.report));
      const settled = await setupRushMode({ guild: fake.guild, lfgManager: manager, tempVoice });
      check('S32 utána újra minden „már megvolt”', settled.ok && settled.report.every((item) => item.status === 'exists') && fake.created.emojis.length === 6, JSON.stringify(settled.report));
    }

    // --- A valós eset (2026-12-01): az előző napi változatok vannak fent (a Roham és a Premier változata még nincs feljegyezve, a
    // Szárnysegédé 2, a Versengőé és a Faceité 1); a fényes csempe mind az ötöt cseréli: emoji, rangikon, bevezető, csapatkereső ---
    {
      const key = `lfg_config:${world.guild.id}`;
      const before = await getJsonState(key);
      const yesterday = { szarnyseged: 2, versengo: 1, faceit: 1 };
      await saveState(key, { ...before, modeIconVersions: yesterday, modeRoleIconVersions: yesterday });
      const emojisBefore = fake.created.emojis.length;
      const putsBefore = fake.created.puts.length;
      const rushIconsBefore = fake.created.icons.length;
      const modeRoleIconsBefore = fake.created.modeRoleIcons.length;
      const shiny = await setupRushMode({ guild: fake.guild, lfgManager: manager, tempVoice });
      const after = await getJsonState(key);
      const fresh = fake.created.emojis.slice(emojisBefore);
      const options = fake.created.puts.at(-1)?.prompts.find((prompt) => prompt.id === '1113155020473499680')?.options ?? [];
      const byTitle = (title) => options.find((option) => option.title === title);
      const newId = (name) => fresh.find((item) => item.name === name)?.id;
      check('S33 a fényes csempe: mind az öt ikon újra felkerül (a régi törlődik), a bevezető egy írással, a csapatkereső és a rangok is az újat kapják',
        shiny.ok && fresh.map((item) => item.name).sort().join() === 'faceit_mod,premier,rush,szarnyseged,versengo'
        && fake.created.puts.length === putsBefore + 1 && fake.created.icons.length === rushIconsBefore + 1
        && fake.created.modeRoleIcons.length === modeRoleIconsBefore + 2
        && byTitle('Roham')?.emoji_id === newId('rush') && byTitle('Premier')?.emoji_id === newId('premier') && byTitle('Szárnysegéd')?.emoji_id === newId('szarnyseged')
        && byTitle('Versengő')?.emoji_id === newId('versengo') && byTitle('Faceit')?.emoji_id === newId('faceit_mod')
        && after.modeEmojis.rush === `<:rush:${newId('rush')}>` && after.modeEmojis.faceit === `<:faceit_mod:${newId('faceit_mod')}>`
        && fresh.every((item) => fake.guild.emojis.cache.get(item.id)) && fake.guild.emojis.cache.filter((item) => item.name === 'rush').size === 1
        && after.modeIconVersions.rush === 2 && after.modeIconVersions.premier === 2 && after.modeRoleIconVersions.rush === 2,
        JSON.stringify(shiny.report.filter((item) => item.status !== 'exists')));
      const calm = await setupRushMode({ guild: fake.guild, lfgManager: manager, tempVoice });
      check('S34 utána újra minden „már megvolt”', calm.ok && calm.report.every((item) => item.status === 'exists'), JSON.stringify(calm.report.filter((item) => item.status !== 'exists')));
    }

    // --- A már beállított (ikon nélküli) Rush pótlása + a Premier-opció ikonja, Boost nélkül ---
    const plain = fakeGuild({ id: world.guild.id, premierRoleId, wingmanRoleId, premierTextId: '1112063360679293018', wingmanTextId: '1268165013596672023', boosted: false, premierOptionEmoji: false });
    const plainTemp = { configs: [...tempVoice.configs], getConfigs() { return this.configs; }, getConfigByLobbyId(lobbyId) { return this.configs.find((c) => c.lobbyChannelId === lobbyId) ?? null; }, async addExtraLobby(c) { this.configs.push(c); } };
    const third = await setupRushMode({ guild: plain.guild, lfgManager: manager, tempVoice: plainTemp });
    const iconStep = third.report.find((item) => item.label === '@Roham rang ikonja');
    check('S15 Boost nélkül a rangikon érthetően kimarad, a többi rendben', third.ok && iconStep?.status === 'skipped' && /Boost/.test(iconStep.detail), JSON.stringify(third.report));
    const plainModes = plain.created.puts[0]?.prompts.find((prompt) => prompt.id === '1113155020473499680');
    const plainPremier = plainModes?.options.find((option) => option.title === 'Premier');
    const premierEmoji = plain.created.emojis.find((item) => item.name === 'premier');
    check('S16 egy másik szerveren (ahol a tárolt Premier-ikon nincs meg) újra létrejön, és az ikon nélküli Premier-opció ezt kapja', premierEmoji
      && plainPremier?.emoji_id === premierEmoji.id && plainPremier.emoji_name === 'premier', JSON.stringify({ premierEmoji, plainPremier }));

    // --- Az első változat (a Premier témáját másolta) csatornájának témája a Rush-hoz igazodik; a kézzel írthoz nem nyúl ---
    text.topic = 'Rush csapattárs: /csapattárs';
    text.setTopic = async (topic) => { text.topic = topic; return text; };
    const retopic = await setupRushMode({ guild: fake.guild, lfgManager: manager, tempVoice });
    check('S17 a régi (Premierről másolt) téma a Rush sajátjára cserélődik', /rang nélkül/.test(text.topic) && retopic.report.find((item) => item.label === 'Keresések csatornája')?.status === 'updated', text.topic);
    text.topic = 'Saját szöveg';
    await setupRushMode({ guild: fake.guild, lfgManager: manager, tempVoice });
    check('S18 a kézzel átírt témához nem nyúl', text.topic === 'Saját szöveg');

    // --- A valós eset (2026-11-30): a tagok Rohamra nevezték át a rangot és a kategóriát, a korábbi változat ezért újakat hozott
    // létre mellé („Rush” rang, RUSH kategória üres csatornákkal), és a bevezetőbe a végére még egy opciót. Az új futás rendet tesz.
    {
      const dup = fakeGuild({ id: '9300000000000000001', premierRoleId, wingmanRoleId, premierTextId: '1112063360679293018', wingmanTextId: '1268165013596672023' });
      const dupLobbies = [];
      const removedLobbies = [];
      const dupTemp = {
        configs: [{ lobbyChannelId: dup.premierLobby.id, categoryId: dup.premierCategory.id, namePrefix: 'Csapat', userLimit: 5 }],
        getConfigs() { return this.configs; },
        getConfigByLobbyId(lobbyId) { return this.configs.find((c) => c.lobbyChannelId === lobbyId) ?? null; },
        async addExtraLobby(c) { dupLobbies.push(c); this.configs.push(c); return c; },
        async removeExtraLobby(lobbyId) { removedLobbies.push(lobbyId); this.configs = this.configs.filter((c) => c.lobbyChannelId !== lobbyId); return true; },
      };
      await setupRushMode({ guild: dup.guild, lfgManager: manager, tempVoice: dupTemp });
      const original = dup.created.roles[0];
      const originalCategory = dup.created.channels.find((channel) => channel.type === ChannelType.GuildCategory);
      const originalText = dup.created.channels.find((channel) => channel.type === ChannelType.GuildText);
      const originalLobby = dup.created.channels.find((channel) => channel.type === ChannelType.GuildVoice);
      // A tagok átnevezései: a rang és a kategória „Roham”, a szoba más nevet kap; a bevezetőben az opció neve „Rush”, és a
      // Szárnysegéd elé került.
      original.name = 'Roham';
      originalCategory.name = '🏰 ROHAM';
      originalLobby.name = '➕ | új roham';
      // A korábbi változat kettőzött példányai (újabb azonosítóval): „Rush” rang, RUSH kategória üres csatornával és szobával.
      const extraRole = await dup.guild.roles.create({ name: 'Rush', color: 0xd8333f, mentionable: true });
      const extraCategory = await dup.guild.channels.create({ name: 'RUSH', type: ChannelType.GuildCategory });
      const extraText = await dup.guild.channels.create({ name: '🔎 | rush', type: ChannelType.GuildText, parent: extraCategory.id });
      const extraLobby = await dup.guild.channels.create({ name: '➕ | létrehozás', type: ChannelType.GuildVoice, parent: extraCategory.id });
      await dupTemp.addExtraLobby({ lobbyChannelId: extraLobby.id, categoryId: extraCategory.id, userLimit: 3 });
      const dupConfig = (await getJsonState(`lfg_config:${dup.guild.id}`)) ?? {};
      await saveState(`lfg_config:${dup.guild.id}`, { ...dupConfig, channels: { ...dupConfig.channels, rush: extraText.id }, modeRoles: { ...dupConfig.modeRoles, rush: extraRole.id } });
      const modesNow = dup.onboarding.prompts.find((prompt) => prompt.id === '1113155020473499680');
      const originalOption = modesNow.options.find((option) => option.role_ids.includes(original.id));
      originalOption.title = 'Rush';
      modesNow.options = [modesNow.options[0], originalOption, ...modesNow.options.filter((option) => option !== originalOption).slice(1),
        { id: 'dup1', title: 'Rush', description: '3v3', role_ids: [extraRole.id], channel_ids: [extraText.id], emoji: null }];
      const rolesBefore = dup.created.roles.length;
      const channelsBefore = dup.created.channels.length;

      const fix = await setupRushMode({ guild: dup.guild, lfgManager: manager, tempVoice: dupTemp });
      const cleanup = fix.report.find((item) => item.label === 'Kettőzött Roham-példányok törlése');
      check('S25 a kettőzött „Rush” rang és a RUSH kategória (az üres csatornáival, a szobakezelőből is) törlődik, az eredeti marad',
        fix.ok && cleanup?.status === 'updated' && !dup.guild.roles.cache.has(extraRole.id) && dup.guild.roles.cache.has(original.id)
        && !dup.guild.channels.cache.has(extraCategory.id) && !dup.guild.channels.cache.has(extraText.id) && !dup.guild.channels.cache.has(extraLobby.id)
        && removedLobbies.join() === extraLobby.id && dup.guild.channels.cache.has(originalCategory.id), JSON.stringify(fix.report));
      check('S26 az átnevezett rangot, kategóriát és szobát felismeri: nem hoz létre újat', dup.created.roles.length === rolesBefore
        && dup.created.channels.length === channelsBefore && dupLobbies.length === 2, JSON.stringify({ roles: dup.created.roles.length, channels: dup.created.channels.length }));
      const fixedConfig = await getJsonState(`lfg_config:${dup.guild.id}`);
      check('S27 a csapatkereső újra az eredeti rangot és csatornát használja', fixedConfig.modeRoles.rush === original.id && fixedConfig.channels.rush === originalText.id, JSON.stringify(fixedConfig));
      const fixedModes = dup.created.puts.at(-1)?.prompts.find((prompt) => prompt.id === '1113155020473499680');
      check('S28 a bevezetőben a kettőzött opció törölve, a Roham neve Roham, és a Szárnysegéd után áll',
        fixedModes?.options.map((option) => option.title).join() === 'Premier,Szárnysegéd,Roham,Versengő,Faceit' && fixedModes.options[2].id === originalOption.id,
        JSON.stringify(fixedModes?.options.map((option) => option.title)));
      const again = await setupRushMode({ guild: dup.guild, lfgManager: manager, tempVoice: dupTemp });
      check('S29 utána minden „már megvolt”', again.ok && again.report.every((item) => item.status === 'exists'), JSON.stringify(again.report.filter((item) => item.status !== 'exists')));
    }

    // --- Jogosultsághiány: érthető jelentés, a többi lépés nem omlik össze ---
    const broken = fakeGuild({ id: '9200000000000000001', premierRoleId, wingmanRoleId, premierTextId: '1112063360679293018', wingmanTextId: '1268165013596672023', failRoles: true });
    const failed = await setupRushMode({ guild: broken.guild, lfgManager: manager, tempVoice: { getConfigs: () => [], addExtraLobby: async () => {} } });
    const roleStep = failed.report.find((item) => item.label.startsWith('@Roham'));
    check('S14 rang nélkül: a rang lépése hibát jelez, a csatornák létrejönnek, a csapatkereső és a bevezető nem (rang kell hozzá)', !failed.ok && roleStep?.status === 'failed'
      && /Missing Permissions/.test(roleStep.detail) && failed.report.some((item) => item.label === 'Roham kategória' && item.status === 'created')
      && !failed.report.some((item) => item.label.startsWith('Csapatkereső') || item.label.startsWith('Rangválasztó (bevezető')), JSON.stringify(failed.report));
  } catch (error) {
    check('kivétel', false, error.stack);
  } finally {
    cleanup(world);
  }
  const failedCount = results.filter((item) => !item.ok).length;
  process.stdout.write(`\n${results.length - failedCount}/${results.length} rendben\n`);
  process.exit(failedCount ? 1 : 0);
})();

// /admin csatorna átrendezés (src/services/serverLayout.js, src/admin/layoutTools.js) kamu, módosítható szerverrel.
//
//   node scripts/moderation-test/server-layout.js
//
// Amit ellenőriz: az előnézet semmit nem ír; az alkalmazás pontosan a tervet hajtja végre, a jogokhoz nem nyúl; a megismételt
// alkalmazás üres; a visszaállítás az eredeti állapotot adja vissza; csak főadmin használhatja; hibánál folytatható.
const fs = require('node:fs');
const { ChannelType: T, Collection, MessageFlags, PermissionsBitField } = require('discord.js');
const { boot, createRunner, src } = require('../economy-test/harness.js');

(async () => {
  const env = await boot({ seed: 4 });
  const { check, section, finish } = createRunner(env);
  const admin = require(src('commands/admin.js'));
  const { buildPlan } = require(src('services/serverLayout.js'));
  const TicketManager = require(src('ticketManager.js'));
  const { createTicketRecord } = require(src('tickets.js'));

  const GUILD_ID = '900000000000000001';
  const FOADMIN = '1209939456249962536';
  const id = (n) => `9100000000000${String(n).padStart(5, '0')}`;
  const writes = [];
  const bad = []; // jogokhoz nyúló vagy érvénytelen kérések
  let failNext = null;
  let nextId = 900;
  const guard = (label) => {
    if (failNext && failNext.test(label)) { failNext = null; throw new Error('próba: a Discord elutasította'); }
    writes.push(label);
  };

  const cache = new Collection();
  const addChannel = (data) => {
    const channel = {
      rawPosition: 0, parentId: null, isThread: () => false, permissionOverwrites: { cache: new Collection() }, ...data,
      async edit({ name, parent, lockPermissions, reason, ...rest }) {
        guard(`edit ${channel.name}`);
        if (Object.keys(rest).length) bad.push(`váratlan mező: ${Object.keys(rest)}`);
        if (parent !== undefined) {
          if (lockPermissions !== false) bad.push(`${channel.name}: a jogok felülíródnának`);
          if (parent !== null && cache.get(parent)?.type !== T.GuildCategory) bad.push(`${channel.name}: nem létező kategória`);
          channel.parentId = parent;
        }
        if (name) channel.name = name;
      },
      async delete() {
        guard(`delete ${channel.name}`);
        if ([...cache.values()].some((entry) => entry.parentId === channel.id)) bad.push(`nem üres kategória törlése: ${channel.name}`);
        cache.delete(channel.id);
      },
    };
    cache.set(channel.id, channel);
    return channel;
  };
  const counters = {};
  const position = (kind) => { counters[kind] = (counters[kind] ?? -1) + 1; return counters[kind]; };
  let n = 100;
  const category = (name, children) => {
    n += 1;
    const parent = addChannel({ id: id(n), name, type: T.GuildCategory, rawPosition: position('category') });
    for (const [childName, type, fixedId] of children) {
      n += 1;
      addChannel({ id: fixedId ?? id(n), name: childName, type, parentId: parent.id, rawPosition: position(type === T.GuildVoice ? 'voice' : 'text') });
    }
    return parent;
  };
  // A szerver 2026-12-22-i állapota.
  const [TEXT, NEWS, VOICE] = [T.GuildText, T.GuildAnnouncement, T.GuildVoice];
  category('ADMIN RÉSZLEG', [['💬┃társalgó', TEXT], ['🗒️┃log', TEXT], ['🧠┃ötletek', TEXT]]);
  category('INFORMÁCIÓK', [['📜┃szabályzat', TEXT], ['🛠️┃cs2-frissítések', NEWS], ['🔔┃bejelentések', NEWS], ['🎁┃nyereményjátékok', NEWS], ['🤝┃partnerek', TEXT], ['⚔️┃1v1-aréna', TEXT]]);
  const TICKET = '1420889443518251068';
  category('ÁLTALÁNOS', [['💬┃társalgó', TEXT], ['🎬┃klippek-mémek', TEXT], ['🔄┃csereajánlatok', TEXT], ['🎫┃ticket-nyitás', TEXT, TICKET], ['🤖┃bot-parancsok', TEXT], ['🚨┃0131-tag', TEXT, id(500)]]);
  const RUSH = id(600);
  category('PREMIER', [['➕┃premier', VOICE, id(701)], ['🔎┃premier', TEXT, '1112063360679293018'], ['Csapat 2', VOICE]]);
  category('VERSENGŐ', [['➕┃versengő', VOICE, id(702)], ['🔎┃versengő', TEXT, '1268164921795809352'], ['Csapat 1', VOICE]]);
  category('SZÁRNYSEGÉD', [['➕┃szárnysegéd', VOICE, id(703)], ['🔎┃szárnysegéd', TEXT, '1268165013596672023']]);
  category('ROHAM', [['➕┃roham', VOICE, id(704)], ['🔎┃roham', TEXT, RUSH]]);
  category('FACEIT', [['➕┃faceit', VOICE, id(705)], ['🔎┃faceit', TEXT, '1268262074597773372'], ['Csapat 1', VOICE]]);
  category('TÁRSALGÓ', [['➕┃társalgó', VOICE, id(706)], ['Társalgó 1', VOICE]]);
  const afkCategory = category('AWAY FROM KEYBOARD', [['AFK', VOICE, id(707)]]);
  afkCategory.permissionOverwrites.cache.set(GUILD_ID, { id: GUILD_ID, type: 0, allow: new PermissionsBitField(1024n), deny: new PermissionsBitField(2048n) });

  const roles = new Collection(['Partner', 'Felfüggesztett', 'VIP', 'Admin'].map((name, index) => {
    const role = { id: id(800 + index), name, hoist: true, managed: false, async setHoist(value) { guard(`hoist ${name}`); role.hoist = value; } };
    return [role.id, role];
  }));
  const option = (title) => ({ id: '1', title, description: null, role_ids: ['5'], channel_ids: [], emoji: { id: '77', name: 'x', animated: false } });
  let onboarding = {
    enabled: true, mode: 1, default_channel_ids: ['1', '2'],
    prompts: [
      ['1113155020473499680', 'Milyen típusú meccsek érdekelnek ?', true], ['1160574685218607168', 'Válaszd ki a Premier szintednek megfelelőt!', true],
      ['1116691539171758192', 'Válaszd ki a Versengő rangod!', true], ['1116691539419201670', 'Válaszd ki a Szárnysegéd rangod!', true],
      ['1268259939063955629', 'Válaszd ki a faceit szintednek megfelelőt!', false], ['42', 'Saját kérdés', true],
    ].map(([promptId, title, inOnboarding]) => ({ id: promptId, type: 0, title, single_select: true, required: inOnboarding, in_onboarding: inOnboarding, options: [option('a')] })),
  };
  const client = { user: { id: id(1) } };
  const guild = {
    id: GUILD_ID, client, afkChannelId: id(707),
    roles: { cache: roles, everyone: { id: GUILD_ID } },
    channels: {
      cache,
      async fetch(channelId) { return cache.get(channelId) ?? null; },
      async create({ name, type, permissionOverwrites }) {
        guard(`create ${name}`);
        nextId += 1;
        const created = addChannel({ id: id(nextId), name, type, rawPosition: 99 });
        created.created = permissionOverwrites;
        return created;
      },
      async setPositions(list) {
        guard('positions');
        for (const entry of list) {
          if (!cache.has(entry.channel)) bad.push(`ismeretlen csatorna a sorrendben: ${entry.channel}`);
          cache.get(entry.channel).rawPosition = entry.position;
        }
      },
    },
  };
  client.rest = {
    async get() { return structuredClone(onboarding); },
    async put(route, { body }) {
      guard('onboarding');
      onboarding = { ...body, prompts: body.prompts.map((prompt) => ({ ...prompt, options: prompt.options.map(({ emoji_id: emojiId, emoji_name: name, emoji_animated: animated, ...rest }) => ({ ...rest, emoji: { id: emojiId, name, animated } })) })) };
    },
  };
  client.guilds = { cache: new Map([[GUILD_ID, guild]]) };
  client.ticketManager = new TicketManager(client, { guildId: GUILD_ID });
  const lobbyConfigs = [701, 702, 703, 704, 705].map((lobby) => ({ lobbyChannelId: id(lobby), namePrefix: 'Csapat' }));
  client.tempVoiceManager = { getConfigs: () => [...lobbyConfigs, { lobbyChannelId: id(706), namePrefix: 'Társalgó' }] };
  const { MODES } = require(src('services/lfgModes.js'));
  client.lfgManager = { channelIdFor: async (guildId, key) => MODES[key].channelId ?? RUSH, ranks: { invalidate() {} } };
  await createTicketRecord({ guildId: GUILD_ID, userId: id(3), channelId: id(500), category: 'general' });

  // A szerver oldalsávja, ahogy a Discord mutatja: szövegesek előbb, utána a hangcsatornák.
  const tree = () => [...cache.values()].filter((entry) => entry.type === T.GuildCategory).sort((a, b) => a.rawPosition - b.rawPosition).map((entry) => {
    const children = (voice) => [...cache.values()].filter((child) => child.parentId === entry.id && (child.type === VOICE) === voice).sort((a, b) => a.rawPosition - b.rawPosition);
    return { name: entry.name, text: children(false).map((child) => child.name), voice: children(true).map((child) => child.name) };
  });
  const sorted = (key, value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value);
  const state = () => JSON.stringify([tree(), roles.map((role) => [role.name, role.hoist]), onboarding], sorted);
  const before = state();
  const beforeTree = tree();

  const makeInteraction = (roleId) => {
    const interaction = {
      guild, guildId: GUILD_ID, client, inGuild: () => true, replied: false, deferred: false, shown: [], user: { id: id(3) },
      member: { id: id(3), roles: { cache: new Collection([[roleId, { id: roleId }]]) }, permissions: new PermissionsBitField(0n) },
      options: { getSubcommandGroup: () => 'csatorna', getSubcommand: () => 'atrendezes' },
      async reply(payload) { interaction.replied = true; interaction.shown.push(payload); },
      async update(payload) { interaction.replied = true; interaction.shown.push(payload); },
      async editReply(payload) { interaction.shown.push(payload); },
    };
    return interaction;
  };
  const json = (payload) => JSON.stringify(payload.components.map((part) => part.toJSON()));
  async function preview() {
    const interaction = makeInteraction(FOADMIN);
    await admin.execute(interaction);
    const shown = json(interaction.shown.at(-1));
    return { interaction, shown, ids: [...shown.matchAll(/admin:sr:\w+:\w+/g)].map(([value]) => value) };
  }
  async function press(ids, answer, roleId = FOADMIN, userId = id(3)) {
    const interaction = makeInteraction(roleId);
    interaction.user = { id: userId };
    interaction.customId = ids.find((value) => value.endsWith(`:${answer}`));
    await admin.handleComponent(interaction);
    return json(interaction.shown.at(-1));
  }

  await section('SR1 az előnézet csak olvas, és csak főadminé', async () => {
    const denied = makeInteraction('1209941587090473000');
    await admin.execute(denied);
    check('próbaidős admin nem használhatja', /Nincs jogosultságod/.test(json(denied.shown.at(-1))));
    const { interaction, shown, ids } = await preview();
    check('csak a kérőnek látszik', Boolean(interaction.shown[0].flags & MessageFlags.Ephemeral));
    check('a változások szerepelnek benne', /ticket-nyitás → \*\*segítség\*\*/.test(shown) && /TICKETEK/.test(shown) && /premier-kereső/.test(shown) && /AWAY FROM KEYBOARD/.test(shown), shown);
    check('minden csatornát megtalált', !/Nem találom/.test(shown), shown);
    check('belefér a Discord 4000 karakteres korlátjába', shown.length < 6000 && [...shown.matchAll(/"content":"((?:[^"\\]|\\.)*)"/g)].reduce((sum, match) => sum + JSON.parse(`"${match[1]}"`).length, 0) < 3800);
    check('visszaállítás gomb még nincs', ids.some((value) => value.endsWith(':apply')) && !ids.some((value) => value.endsWith(':restore')));
    check('más nem nyomhatja meg', /nem te kérted/.test(await press(ids, 'apply', FOADMIN, id(4))));
    await press(ids, 'no');
    check('Mégse után a gomb lejárt', /lejárt/.test(await press(ids, 'apply')));
    check('semmi nem változott', writes.length === 0 && state() === before, writes.join(', '));
  });

  await section('SR2 alkalmazás: a várt felépítés', async () => {
    const { ids } = await preview();
    const result = await press(ids, 'apply');
    check('sikeres', /Az új felépítés él/.test(result) && !/Nem sikerült/.test(result), result);
    const now = tree();
    if (process.env.LAYOUT_JSON) fs.writeFileSync(process.env.LAYOUT_JSON, JSON.stringify({ before: beforeTree, after: now }));
    check('kategóriák sorrendje', now.map((entry) => entry.name).join() === 'ADMIN RÉSZLEG,TICKETEK,INFORMÁCIÓK,KÖZÖSSÉG,PREMIER,VERSENGŐ,FACEIT,SZÁRNYSEGÉD,ROHAM,BESZÉLGETÉS', now.map((entry) => entry.name).join());
    const at = (name) => now.find((entry) => entry.name === name);
    check('információk', at('INFORMÁCIÓK').text.join() === 'szabályzat,bejelentések,cs2-frissítések,nyereményjátékok,1v1-aréna,🤝┃partnerek', at('INFORMÁCIÓK').text.join());
    check('közösség', at('KÖZÖSSÉG').text.join() === 'társalgó,klippek-mémek,csereajánlatok,bot-parancsok,segítség', at('KÖZÖSSÉG').text.join());
    check('játékmód', at('PREMIER').text.join() === 'premier-kereső' && at('PREMIER').voice.join() === '+ Új Premier szoba,Csapat 2', JSON.stringify(at('PREMIER')));
    check('beszélgetés, az AFK a végén', at('BESZÉLGETÉS').voice.join() === '+ Új beszélgetőszoba,Társalgó 1,AFK', at('BESZÉLGETÉS').voice.join());
    check('a ticket a rejtett kategóriában', at('TICKETEK').text.join() === '🚨┃0131-tag' && [...cache.values()].find((entry) => entry.name === 'TICKETEK').created[0].deny.length === 1);
    check('az admin részleg érintetlen', JSON.stringify(at('ADMIN RÉSZLEG')) === JSON.stringify(beforeTree[0]));
    check('az új ticketek is ide nyílnak, újraindítás után is', client.ticketManager.categoryId === [...cache.values()].find((entry) => entry.name === 'TICKETEK').id);
    check('taglista: Partner és Felfüggesztett nem külön csoport', roles.map((role) => role.hoist).join() === 'false,false,true,true');
    check('belépéskor három kérdés (játékmód, Premier, saját)', onboarding.prompts.filter((prompt) => prompt.in_onboarding).length === 3
      && onboarding.prompts[0].title === 'Milyen játékmódok érdekelnek?' && onboarding.prompts[5].title === 'Saját kérdés' && onboarding.prompts[0].options[0].emoji.id === '77', JSON.stringify(onboarding.prompts));
    check('jogot nem írt felül, érvényes kérések', bad.length === 0, bad.join(' | '));
  });

  await section('SR3 megismételve nincs teendő', async () => {
    const { shown, ids } = await preview();
    check('már a terv szerint néz ki, csak visszaállítani lehet', /már a terv szerint/.test(shown) && ids.some((value) => value.endsWith(':restore')) && !ids.some((value) => value.endsWith(':apply')), shown);
  });

  await section('SR4 visszaállítás', async () => {
    const { ids } = await preview();
    const result = await press(ids, 'restore');
    check('sikeres', /visszaállt/.test(result) && !/Nem sikerült/.test(result), result);
    check('pontosan az eredeti állapot', state() === before, JSON.stringify(tree()));
    const afk = [...cache.values()].find((entry) => entry.name === 'AWAY FROM KEYBOARD');
    check('az AFK-kategória az eredeti jogokkal jött vissza', afk.created[0].allow === 1024n && afk.created[0].deny === 2048n);
    check('a ticketek a régi helyre nyílnak', client.ticketManager.categoryId === null);
    check('érvényes kérések', bad.length === 0, bad.join(' | '));
  });

  await section('SR5 félbemaradt alkalmazás: folytatható, és az eredeti állapot áll vissza', async () => {
    failNext = /edit .*klippek/;
    const first = await press((await preview()).ids, 'apply');
    check('a hibát kiírja', /1 nem sikerült/.test(first) && /klippek/.test(first), first);
    const again = await preview();
    check('másodszorra csak a maradék van hátra', /klippek/.test(again.shown) && !/premier-kereső/.test(again.shown), again.shown);
    await press(again.ids, 'apply');
    check('kész', tree().find((entry) => entry.name === 'KÖZÖSSÉG').text.includes('klippek-mémek'));
    await press((await preview()).ids, 'restore');
    check('az eredeti állapot állt vissza', state() === before);
  });

  await section('SR6 hiányzó csatorna: kimarad, a többi megy', async () => {
    const memes = [...cache.values()].find((entry) => /klippek/.test(entry.name));
    cache.delete(memes.id);
    const plan = await buildPlan({ guild, lfgManager: client.lfgManager, tempVoice: client.tempVoiceManager, ticketManager: client.ticketManager });
    check('jelzi', plan.missing.join() === 'csatorna: klippek-mémek' && plan.changes.length > 10, plan.missing.join());
  });

  finish();
})();

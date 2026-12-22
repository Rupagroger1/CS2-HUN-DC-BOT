// /admin csatorna átvizsgálás (src/services/serverAudit.js, src/admin/auditTools.js) kamu szerverrel.
//
//   node scripts/moderation-test/server-audit.js
//
// Amit ellenőriz: egy szándékosan hibás szerveren minden hibafajtát megtalál, egy rendben lévőn nem riaszt; csak olvas (a kamu
// szerver minden módosító hívásra hibát dob); csak főadmin futtathatja, a válasz csak neki látszik, a konzolra semmi nem kerül.
const {
  AutoModerationRuleTriggerType, ChannelType, Collection, MessageFlags, PermissionFlagsBits: P, PermissionsBitField, SnowflakeUtil,
} = require('discord.js');
const { boot, createRunner, src } = require('../economy-test/harness.js');

(async () => {
  const env = await boot({ seed: 3 });
  const { check, section, finish } = createRunner(env);
  const audit = require(src('services/serverAudit.js'));
  const admin = require(src('commands/admin.js'));
  const DAY = 24 * 60 * 60 * 1000;
  const GUILD_ID = '900000000000000001';
  const FOADMIN = '1209939456249962536';
  const NOW = Date.now();
  const id = (n) => `9100000000000${String(n).padStart(5, '0')}`;
  const messageAt = (daysAgo) => String(SnowflakeUtil.generate({ timestamp: NOW - daysAgo * DAY }));

  // Csak olvasható objektum: minden módosításra utaló hívás hibát dob.
  const writes = [];
  const readOnly = (target, name) => new Proxy(target, {
    get(object, key) {
      if (typeof key === 'string' && /^(set|edit|delete|create|add|remove|send|ban|kick|prune|leave)(?=[A-Z]|$)/.test(key) && !(object instanceof Map)) {
        writes.push(`${name}.${key}`);
        throw new Error(`próba: módosító hívás: ${name}.${key}`);
      }
      const value = Reflect.get(object, key, object);
      return typeof value === 'function' ? value.bind(object) : value;
    },
  });

  function makeGuild({ roles, channels, members, settings = {}, automod = [], webhooks = [], invites = [], onboarding = null, events = 1 }) {
    const roleCache = new Collection();
    const channelCache = new Collection();
    const memberCache = new Collection();
    for (const member of members) {
      memberCache.set(member.id, {
        id: member.id,
        user: { id: member.id, username: member.name, bot: Boolean(member.bot) },
        joinedTimestamp: NOW - 100 * DAY,
        permissions: new PermissionsBitField(member.permissions ?? 0n),
        roles: { highest: null, cache: new Collection() },
      });
    }
    for (const role of roles) {
      const entry = {
        ...role,
        permissions: new PermissionsBitField(role.permissions ?? 0n),
        members: { size: role.count ?? 0 },
        comparePositionTo: (other) => role.position - other.position,
      };
      roleCache.set(role.id, entry);
    }
    const me = memberCache.get(id(1));
    me.roles.highest = roleCache.get(id(12));
    for (const channel of channels) {
      channelCache.set(channel.id, readOnly({
        createdTimestamp: NOW - 200 * DAY,
        parentId: null,
        ...channel,
        members: { size: 0 },
        isThread: () => false,
        permissionsLocked: true,
        permissionsFor: (who) => new PermissionsBitField(who === me ? channel.bot ?? P.Administrator : channel.everyone ?? (P.ViewChannel | P.SendMessages | P.Connect)),
        permissionOverwrites: {
          cache: new Collection((channel.overwrites ?? []).map((overwrite) => [overwrite.id, {
            id: overwrite.id, type: overwrite.type ?? 0, allow: new PermissionsBitField(overwrite.allow ?? 0n), deny: new PermissionsBitField(overwrite.deny ?? 0n),
          }])),
        },
      }, `csatorna ${channel.name}`));
    }
    const list = (entries) => new Collection(entries.map((entry, index) => [String(index), entry]));
    return readOnly({
      id: GUILD_ID,
      name: 'Próbaszerver',
      memberCount: memberCache.size,
      premiumTier: 3,
      premiumSubscriptionCount: 20,
      features: ['COMMUNITY', 'DISCOVERABLE'],
      verificationLevel: 2,
      explicitContentFilter: 2,
      mfaLevel: 1,
      defaultMessageNotifications: 1,
      description: 'leírás',
      banner: 'x',
      splash: 'x',
      discoverySplash: 'x',
      afkChannelId: id(50),
      emojis: { cache: list(Array.from({ length: 480 }, (_, i) => ({ animated: i % 2 === 0 }))) },
      stickers: { cache: { size: 55 } },
      soundboardSounds: { fetch: async () => ({ size: 45 }) },
      roles: { cache: roleCache, everyone: roleCache.get(GUILD_ID) },
      channels: { cache: channelCache },
      members: { cache: memberCache, me, fetch: async () => memberCache },
      autoModerationRules: { fetch: async () => list(automod) },
      fetchWebhooks: async () => list(webhooks),
      invites: { fetch: async () => list(invites) },
      fetchIntegrations: async () => list([]),
      scheduledEvents: { fetch: async () => ({ size: events }) },
      fetchOnboarding: async () => onboarding ?? { enabled: true, defaultChannels: { size: 7 }, prompts: new Collection([['1', { title: 'Rangod?', options: { size: 5 }, required: true, inOnboarding: true }]]) },
      fetchWelcomeScreen: async () => ({ description: 'Szia', welcomeChannels: { size: 5 } }),
      ...settings,
    }, 'szerver');
  }

  const bots = [{ id: id(1), name: 'CS2HUN Bot', bot: true, permissions: P.Administrator }];
  const baseRoles = [
    { id: GUILD_ID, name: '@everyone', position: 0, count: 100 },
    { id: id(12), name: 'CS2HUN Bot', position: 40, managed: true, count: 1, permissions: P.Administrator },
  ];
  const rule = (triggerType, enabled = true) => ({ name: `szabály ${triggerType}`, enabled, triggerType });
  const goodAutomod = [rule(AutoModerationRuleTriggerType.Keyword), rule(AutoModerationRuleTriggerType.Spam), rule(AutoModerationRuleTriggerType.MentionSpam)];

  const bad = makeGuild({
    members: [...bots, { id: id(2), name: 'IdegenBot', bot: true, permissions: P.Administrator }, { id: id(3), name: 'tag' }],
    roles: [
      { ...baseRoles[0], permissions: P.MentionEveryone },
      baseRoles[1],
      { id: id(13), name: 'Tulaj', position: 50, count: 6, permissions: P.Administrator },
      { id: '1113267230549999666', name: 'VIP', position: 45, count: 12 },
      { id: id(14), name: 'Régi rang', position: 3, count: 0 },
      { id: id(15), name: 'Verseny', position: 4, count: 150, mentionable: true, hoist: true },
      { id: id(16), name: '🏆 verseny', position: 5, count: 2 },
    ],
    channels: [
      { id: id(30), name: 'INFORMÁCIÓ', type: ChannelType.GuildCategory },
      { id: id(31), name: 'ÜRES', type: ChannelType.GuildCategory },
      { id: id(32), name: 'chat', type: ChannelType.GuildText, parentId: id(30), lastMessageId: messageAt(0), overwrites: [{ id: GUILD_ID, allow: P.ManageMessages }] },
      { id: id(33), name: '📋┃admin-log', type: ChannelType.GuildText, parentId: id(30), lastMessageId: messageAt(1), topic: 'x' },
      { id: id(34), name: 'klipek', type: ChannelType.GuildText, parentId: id(30), lastMessageId: messageAt(120), topic: 'x' },
      { id: id(35), name: 'Csapat 1', type: ChannelType.GuildVoice, parentId: id(30), overwrites: [{ id: id(99), type: 1, allow: P.Connect }] },
      { id: id(36), name: '🔊 csapat 1', type: ChannelType.GuildVoice, overwrites: [{ id: id(3), type: 1, allow: P.ManageChannels }] },
      { id: '1112084191794958356', name: 'bot-parancsok', type: ChannelType.GuildText, parentId: id(30), lastMessageId: messageAt(0), topic: 'x', bot: P.ViewChannel },
    ],
    settings: { mfaLevel: 0, verificationLevel: 1, explicitContentFilter: 0, defaultMessageNotifications: 0, banner: null, description: null, afkChannelId: null, stickers: { cache: { size: 3 } } },
    automod: [rule(AutoModerationRuleTriggerType.Keyword), rule(AutoModerationRuleTriggerType.Spam, false)],
    webhooks: [{ name: 'régi hook', channelId: id(32), owner: { id: id(98) }, applicationId: null }],
    invites: Array.from({ length: 12 }, (_, i) => ({ code: `k${i}`, uses: 0, maxAge: 0, createdTimestamp: NOW - 90 * DAY, inviter: { username: 'x' } })),
    onboarding: { enabled: true, defaultChannels: { size: 7 }, prompts: new Collection() },
    events: 0,
  });

  await section('SA1 a hibás szerver minden hibáját megtalálja', async () => {
    const snapshot = await audit.collectSnapshot(bad);
    const findings = audit.analyze(snapshot);
    const find = (pattern) => findings.find((finding) => pattern.test(finding.title));
    const expect = (name, level, pattern, item = null) => {
      const finding = find(pattern);
      check(name, finding?.level === level && (item === null || finding.items.some((entry) => item.test(entry))), JSON.stringify(finding ?? null));
    };
    expect('@everyone veszélyes joga', 'critical', /@everyone rangnak/, /@everyone ping/);
    expect('csatornában mindenkinek adott jog', 'critical', /mindenki veszélyes jogot kap/, /#chat \(INFORMÁCIÓ\): üzenetek kezelése/);
    expect('látható belső csatorna', 'critical', /Belsőnek tűnő/, /admin-log/);
    expect('másik bot adminjoggal (a sajátot nem)', 'warning', /Más botok/, /^IdegenBot$/);
    expect('adminisztrátori rang', 'warning', /teljes adminisztrátori/, /Tulaj: 6 tag/);
    expect('pingelhető nagy rang', 'warning', /megpingelhet/, /Verseny: 150/);
    expect('nincs kétlépcsős azonosítás', 'warning', /kétlépcsős/);
    expect('alacsony ellenőrzési szint', 'warning', /ellenőrzési szint/);
    expect('kényes képek szűrője', 'warning', /kényes képek/);
    expect('minden üzenetről értesítés', 'warning', /minden üzenetről/);
    expect('hiányzó AutoMod (a kikapcsolt sem számít)', 'warning', /Hiányzó AutoMod/, /feltételezett spam/);
    expect('nem létező csatornára hivatkozik a bot', 'warning', /amely nem létezik/, /LEVEL_UP_CHANNEL_ID/);
    expect('a bot nem írhat a saját csatornájába', 'warning', /nem írhat a saját/, /bot-parancsok/);
    expect('a VIP rang a bot fölött van', 'warning', /rangja fölött/, /^VIP$/);
    expect('személyre adott moderátori jog', 'warning', /személyre adott/, /csatornák kezelése/);
    expect('kilépett tag webhookja', 'warning', /webhook/, /régi hook → #chat/);
    expect('üres kategória', 'cleanup', /Üres kategóriák/, /^ÜRES$/);
    expect('azonos nevű hangcsatornák (emoji és kisbetű nem számít)', 'cleanup', /Azonos nevű csatornák/, /^2× .*Csapat 1.*csapat 1/);
    expect('csendes csatorna', 'cleanup', /Csendes/, /klipek.*120 napja/);
    expect('kilépett tag egyedi joga', 'cleanup', /Elavult egyedi/, /kilépett tag/);
    expect('használaton kívüli rang', 'cleanup', /semmi nem használja/, /^Régi rang$/);
    expect('azonos nevű rangok', 'cleanup', /Azonos nevű rangok/, /Verseny \(150 tag\)/);
    expect('nem használt meghívók', 'cleanup', /meghívók: 12 db/);
    expect('kategórián kívüli csatorna', 'cleanup', /Kategórián kívüli/);
    expect('leírás nélküli csatorna', 'idea', /leírás nélkül/, /#chat/);
    expect('szabad matricahelyek (az emoji majdnem tele, azt nem írja)', 'idea', /Szabad helyek/, /^matrica: 3 \/ 60$/);
    check('az emoji nem szerepel a szabad helyek közt', !find(/Szabad helyek/).items.some((entry) => /emoji/.test(entry)));
    expect('nincs esemény', 'idea', /Discord-esemény/);
    expect('nincs belépési kérdés', 'idea', /belépési kérdések közt/);
    expect('nincs fórum', 'idea', /fórumcsatorna/);
    check('súlyosság szerint rendezve', findings.map((finding) => audit.LEVELS.indexOf(finding.level)).every((value, index, list) => !index || list[index - 1] <= value));
    const report = audit.renderReport(snapshot, findings);
    check('a jelentésben a teljes csatorna- és ranglista is ott van', report.includes('**INFORMÁCIÓ**') && report.includes('- klipek · szöveges') && report.includes('- VIP · 12 tag') && !/undefined|NaN|\[object/.test(report));
  });

  await section('SA2 rendben lévő szerveren nem riaszt', async () => {
    const references = new Map();
    const good = makeGuild({
      members: bots,
      roles: [...baseRoles, { id: id(20), name: 'Tag', position: 2, count: 90 },
        // Szándékos beállítások: a csapatkereső pingelhető rangja, és a SZINT-rangok azonos neve.
        { id: id(21), name: 'Premier', position: 3, count: 200, mentionable: true },
        { id: id(22), name: 'SZINT', position: 4, count: 5 }, { id: id(23), name: 'SZINT', position: 5, count: 5 }],
      channels: [
        { id: id(40), name: 'KÖZÖSSÉG', type: ChannelType.GuildCategory },
        { id: id(41), name: 'chat', type: ChannelType.GuildText, parentId: id(40), lastMessageId: messageAt(0), topic: 'Beszélgetés' },
        { id: id(42), name: 'segítség', type: ChannelType.GuildForum, parentId: id(40), topic: 'x' },
        { id: id(43), name: 'admin-log', type: ChannelType.GuildText, parentId: id(40), lastMessageId: messageAt(0), everyone: 0n },
      ],
      automod: goodAutomod,
    });
    const findings = audit.analyze(await audit.collectSnapshot(good, { references }));
    check('nincs megállapítás', findings.length === 0, JSON.stringify(findings));
  });

  await section('SA3 a parancs: csak főadminnak, csak neki látszik, csak olvas', async () => {
    const run = async (roleId) => {
      const sent = [];
      const interaction = {
        guild: bad, guildId: GUILD_ID, inGuild: () => true, replied: false, deferred: false, client: {},
        user: { id: id(3) },
        member: { id: id(3), roles: { cache: new Collection([[roleId, { id: roleId }]]) }, permissions: new PermissionsBitField(0n) },
        options: { getSubcommandGroup: () => 'csatorna', getSubcommand: () => 'atvizsgalas' },
        async reply(payload) { interaction.replied = true; sent.push(['reply', payload]); },
        async editReply(payload) { sent.push(['editReply', payload]); },
      };
      await admin.execute(interaction);
      return sent;
    };
    const denied = await run('1209941587090473000');
    check('próbaidős admin: nincs jogosultsága, fájlt nem kap', denied.length === 1 && /Nincs jogosultságod/.test(JSON.stringify(denied[0][1].components[0].toJSON())) && !denied[0][1].files);
    const ok = await run(FOADMIN);
    const last = ok.at(-1)?.[1];
    check('főadmin: az első válasz csak neki látszik', Boolean(ok[0][1].flags & MessageFlags.Ephemeral));
    check('összegzés és letölthető jelentés', /Szerver-átvizsgálás/.test(JSON.stringify(last.components[0].toJSON())) && /^szerver-atvizsgalas-\d{4}-\d\d-\d\d\.md$/.test(last.files?.[0]?.name ?? '')
      && last.files[0].attachment.toString('utf8').includes('## Rangok'), JSON.stringify(last).slice(0, 400));
    check('a szerveren semmit nem próbált módosítani', writes.length === 0, writes.join(', '));
  });

  finish();
})();

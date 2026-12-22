// A Discord-szerver átvizsgálása (/admin csatorna átvizsgálás): csatornák, kategóriák, rangok, jogosultságok, beállítások és a
// kihasználatlan részek. Csak olvas: semmit nem hoz létre, nem módosít és nem töröl.
//
// Három lépés: collectSnapshot (adatgyűjtés a szerverről és az aktivitás-táblából) → analyze (tiszta függvény: megállapítások
// súlyosság szerint) → renderReport (olvasható szöveg a letölthető fájlba). A jelentés jogosultsági gyengeségeket is
// tartalmazhat, ezért csak a parancsot kiadó főadmin kapja meg, naplóba és konzolra nem kerül belőle semmi.
const fs = require('node:fs');
const path = require('node:path');
const {
  AutoModerationRuleTriggerType,
  ChannelType,
  GuildDefaultMessageNotifications,
  GuildExplicitContentFilter,
  GuildMFALevel,
  GuildVerificationLevel,
  PermissionFlagsBits,
  PermissionsBitField,
  SnowflakeUtil,
} = require('discord.js');
const { initDatabase } = require('../database');
const { ensureMemberDirectory } = require('./memberDirectory');

const DAY_MS = 24 * 60 * 60 * 1000;
const QUIET_DAYS = 60;
const RECENT_DAYS = 30;
const SRC_ROOT = path.join(__dirname, '..');

const LEVELS = ['critical', 'warning', 'cleanup', 'idea'];
const LEVEL_TITLES = {
  critical: '🔴 Sürgős (biztonság)',
  warning: '🟠 Javítandó',
  cleanup: '🧹 Takarítható',
  idea: '💡 Kihasználatlan lehetőség',
};

// Amit egy sima tagnak nem szabad tudnia.
const DANGEROUS = [
  ['Administrator', 'adminisztrátor'],
  ['ManageGuild', 'szerver kezelése'],
  ['ManageRoles', 'rangok kezelése'],
  ['ManageChannels', 'csatornák kezelése'],
  ['ManageWebhooks', 'webhookok kezelése'],
  ['ManageMessages', 'üzenetek kezelése'],
  ['ManageThreads', 'szálak kezelése'],
  ['ManageNicknames', 'becenevek kezelése'],
  ['ManageGuildExpressions', 'emojik kezelése'],
  ['ManageEvents', 'események kezelése'],
  ['KickMembers', 'kirúgás'],
  ['BanMembers', 'kitiltás'],
  ['ModerateMembers', 'időkorlát adása'],
  ['ViewAuditLog', 'eseménynapló'],
  ['MentionEveryone', '@everyone ping'],
  ['MoveMembers', 'tagok mozgatása'],
  ['MuteMembers', 'mások némítása'],
  ['DeafenMembers', 'mások süketítése'],
];

const TEXT_TYPES = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement]);
const VOICE_TYPES = new Set([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);
const TYPE_LABELS = {
  [ChannelType.GuildText]: 'szöveges',
  [ChannelType.GuildAnnouncement]: 'hírcsatorna',
  [ChannelType.GuildVoice]: 'hang',
  [ChannelType.GuildStageVoice]: 'színpad',
  [ChannelType.GuildCategory]: 'kategória',
  [ChannelType.GuildForum]: 'fórum',
  [ChannelType.GuildMedia]: 'média',
};
// Névről belsőnek tűnő csatorna: ezt a tagoknak nem kellene látniuk.
const PRIVATE_NAME = /(^|[^\p{L}])(admin|adminok|staff|stáb|mod|moderátor|log|logok|napló|config|konfig|ticket-?log|audit)([^\p{L}]|$)/iu;

// A kódban csatorna- vagy rangazonosítót tartalmazó állandók neve (pl. LOG_CHANNEL_ID, HOST_ROLE_IDS, DEFAULT_ADMIN_ROLES).
const REFERENCE_NAME = /^(?=\S*(CHANNEL|ROLE|CATEGORY|LOBBY))[A-Z0-9_]*_(IDS?|ROLES)\b/;

const EMOJI_LIMITS = [50, 100, 150, 250];
const STICKER_LIMITS = [5, 15, 30, 60];
const SOUND_LIMITS = [8, 24, 36, 48];

// --- Adatgyűjtés ---

// A csapatkereső rangjai szándékosan pingelhetők (lfgRoleLock.js, puha mód): a kézi pinget az AutoMod és a szűrő kezeli.
const LFG_ROLE_NAME = /^(?:Premier|Versengő|Szárnysegéd|Roham|Faceit|Challenger|Level \d+|\d+,\d{3}-\d+,\d{3}|.+ \((?:MM|WM)\))$/i;

// A bot kódjában szereplő azonosítók: { id → ['NÉV (fájl)'] }. Ebből látszik, mire támaszkodik a bot (azt nem ajánljuk
// törlésre), és mire hivatkozik úgy, hogy már nem létezik.
function collectReferencedIds({ root = SRC_ROOT, env = process.env } = {}) {
  const references = new Map();
  const add = (id, label) => {
    const labels = references.get(id) ?? [];
    if (!labels.includes(label)) labels.push(label);
    references.set(id, labels);
  };
  for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    let lastName = null;
    for (const line of fs.readFileSync(path.join(entry.parentPath ?? entry.path, entry.name), 'utf8').split('\n')) {
      const code = line.replace(/^\s*\/\/.*$/, '');
      lastName = code.match(/(?:const|let|static)\s+([A-Z][A-Z0-9_]+)\s*=/)?.[1] ?? lastName;
      for (const [, id] of code.matchAll(/['"`](\d{17,20})['"`]/g)) add(id, `${lastName ?? 'azonosító'} (${entry.name})`);
    }
  }
  for (const [name, value] of Object.entries(env)) {
    if (!/(CHANNEL|ROLE|CATEGORY)/.test(name)) continue;
    for (const [id] of String(value).matchAll(/\d{17,20}/g)) add(id, `${name} (.env)`);
  }
  return references;
}

const attempt = (promise) => Promise.resolve(promise).catch(() => null);

async function channelActivity(guildId, now) {
  const rows = await initDatabase()
    .then((db) => db.all(
      `SELECT channel_id AS channelId, SUM(message_count) AS messages, COUNT(*) AS members, MAX(last_message_at) AS lastAt,
              SUM(CASE WHEN last_message_at > ? THEN 1 ELSE 0 END) AS recentMembers
       FROM user_channel_stats WHERE guild_id = ? GROUP BY channel_id`,
      now - RECENT_DAYS * DAY_MS,
      guildId,
    ))
    .catch(() => null);
  return rows && new Map(rows.map((row) => [String(row.channelId), {
    messages: Number(row.messages) || 0,
    members: Number(row.members) || 0,
    recentMembers: Number(row.recentMembers) || 0,
    lastAt: Number(row.lastAt) || 0,
  }]));
}

function permissionNames(bitfield) {
  const permissions = new PermissionsBitField(bitfield ?? 0n);
  if (permissions.bitfield & PermissionFlagsBits.Administrator) return ['adminisztrátor'];
  return DANGEROUS.filter(([flag]) => permissions.has(PermissionFlagsBits[flag], false)).map(([, label]) => label);
}

async function collectSnapshot(guild, { now = Date.now(), references = collectReferencedIds() } = {}) {
  const membersComplete = await ensureMemberDirectory(guild).catch(() => false);
  const [automod, webhooks, invites, integrations, events, onboarding, welcome, sounds, activity] = await Promise.all([
    attempt(guild.autoModerationRules?.fetch()),
    attempt(guild.fetchWebhooks?.()),
    attempt(guild.invites?.fetch()),
    attempt(guild.fetchIntegrations?.()),
    attempt(guild.scheduledEvents?.fetch()),
    attempt(guild.fetchOnboarding?.()),
    attempt(guild.fetchWelcomeScreen?.()),
    attempt(guild.soundboardSounds?.fetch()),
    channelActivity(guild.id, now),
  ]);
  const me = guild.members.me;
  const everyone = guild.roles.everyone;

  const roles = [...guild.roles.cache.values()].sort((a, b) => b.position - a.position).map((role) => ({
    id: role.id,
    name: role.name,
    position: role.position,
    members: role.members?.size ?? 0,
    managed: Boolean(role.managed),
    everyone: role.id === everyone.id,
    hoist: Boolean(role.hoist),
    mentionable: Boolean(role.mentionable),
    icon: Boolean(role.icon || role.unicodeEmoji),
    dangerous: permissionNames(role.permissions?.bitfield),
    // A rangot csak a bot legmagasabb rangja alatt tudja kiosztani.
    aboveBot: Boolean(me && role.comparePositionTo?.(me.roles.highest) >= 0),
  }));

  const channels = [...guild.channels.cache.values()]
    .filter((channel) => !channel.isThread?.())
    .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))
    .map((channel) => {
      const publicPermissions = channel.permissionsFor?.(everyone) ?? null;
      const mine = me ? channel.permissionsFor?.(me) : null;
      const usage = activity?.get(channel.id) ?? null;
      const lastMessageAt = channel.lastMessageId ? Number(SnowflakeUtil.timestampFrom(channel.lastMessageId)) : null;
      return {
        id: channel.id,
        name: channel.name,
        type: channel.type,
        parentId: channel.parentId ?? null,
        createdAt: channel.createdTimestamp ?? null,
        topic: channel.topic ?? null,
        slowmode: channel.rateLimitPerUser ?? 0,
        userLimit: channel.userLimit ?? 0,
        connected: VOICE_TYPES.has(channel.type) ? channel.members?.size ?? 0 : 0,
        lastAt: Math.max(lastMessageAt ?? 0, usage?.lastAt ?? 0) || null,
        usage,
        synced: channel.permissionsLocked ?? null,
        publicView: Boolean(publicPermissions?.has(PermissionFlagsBits.ViewChannel)),
        publicWrite: Boolean(publicPermissions?.has(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages)),
        publicConnect: Boolean(publicPermissions?.has(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.Connect)),
        botView: mine ? mine.has(PermissionFlagsBits.ViewChannel) : null,
        botWrite: mine ? mine.has(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages) : null,
        overwrites: [...(channel.permissionOverwrites?.cache?.values?.() ?? [])].map((overwrite) => ({
          id: overwrite.id,
          kind: overwrite.type === 0 ? 'role' : 'member',
          exists: overwrite.type === 0 ? guild.roles.cache.has(overwrite.id) : guild.members.cache.has(overwrite.id),
          bot: overwrite.type === 1 && Boolean(guild.members.cache.get(overwrite.id)?.user?.bot),
          empty: overwrite.allow.bitfield === 0n && overwrite.deny.bitfield === 0n,
          dangerous: permissionNames(overwrite.allow.bitfield),
          everyone: overwrite.id === everyone.id,
        })),
      };
    });

  const members = [...guild.members.cache.values()];
  const known = (id) => guild.roles.cache.has(id) || guild.channels.cache.has(id);
  const missingReferences = [...references]
    .filter(([id, labels]) => !known(id) && labels.some((label) => REFERENCE_NAME.test(label)))
    .map(([id, labels]) => ({ id, labels }));

  return {
    now,
    membersComplete: Boolean(membersComplete),
    references,
    missingReferences,
    roles,
    channels,
    bots: members.filter((member) => member.user.bot).map((member) => ({
      name: member.user.username,
      dangerous: permissionNames(member.permissions?.bitfield),
      self: member.id === me?.id,
      joinedAt: member.joinedTimestamp ?? null,
    })),
    webhooks: webhooks && [...webhooks.values()].map((hook) => ({
      name: hook.name, channelId: hook.channelId, ownerGone: Boolean(hook.owner && !guild.members.cache.has(hook.owner.id)), application: Boolean(hook.applicationId),
    })),
    invites: invites && [...invites.values()].map((invite) => ({
      code: invite.code, uses: invite.uses ?? 0, permanent: !invite.maxAge, createdAt: invite.createdTimestamp ?? null, inviter: invite.inviter?.username ?? null,
    })),
    integrations: integrations && integrations.size,
    events: events && events.size,
    automod: automod && [...automod.values()].map((rule) => ({ name: rule.name, enabled: rule.enabled, trigger: rule.triggerType })),
    onboarding: onboarding && {
      enabled: Boolean(onboarding.enabled),
      defaultChannels: onboarding.defaultChannels?.size ?? 0,
      prompts: [...(onboarding.prompts?.values?.() ?? [])].map((prompt) => ({
        title: prompt.title, options: prompt.options?.size ?? 0, required: Boolean(prompt.required), inOnboarding: prompt.inOnboarding !== false,
      })),
    },
    welcome: welcome && { description: welcome.description ?? null, channels: welcome.welcomeChannels?.size ?? 0 },
    server: {
      name: guild.name,
      members: guild.memberCount ?? members.length,
      boosts: guild.premiumSubscriptionCount ?? 0,
      tier: Number(guild.premiumTier) || 0,
      features: [...(guild.features ?? [])],
      verification: guild.verificationLevel,
      contentFilter: guild.explicitContentFilter,
      mfa: guild.mfaLevel,
      notifications: guild.defaultMessageNotifications,
      description: guild.description ?? null,
      banner: Boolean(guild.banner),
      splash: Boolean(guild.splash),
      discoverySplash: Boolean(guild.discoverySplash),
      afkChannelId: guild.afkChannelId ?? null,
      systemChannelId: guild.systemChannelId ?? null,
      rulesChannelId: guild.rulesChannelId ?? null,
      safetyAlertsChannelId: guild.safetyAlertsChannelId ?? null,
      emojis: [...(guild.emojis?.cache?.values?.() ?? [])].reduce((sum, emoji) => {
        sum[emoji.animated ? 'animated' : 'still'] += 1;
        return sum;
      }, { still: 0, animated: 0 }),
      stickers: guild.stickers?.cache?.size ?? 0,
      sounds: sounds?.size ?? null,
    },
  };
}

// --- Elemzés ---

// Csak a betűk és számok: a „🔊┃Csapat 1” és a „Csapat 1” ugyanaz a név.
function plainName(name) {
  return String(name ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function analyze(snapshot) {
  const { server, roles, channels, references, now } = snapshot;
  const findings = [];
  const add = (level, title, detail = null, items = []) => findings.push({ level, title, detail, items });
  const byId = new Map(channels.map((channel) => [channel.id, channel]));
  const categories = channels.filter((channel) => channel.type === ChannelType.GuildCategory);
  const rooms = channels.filter((channel) => channel.type !== ChannelType.GuildCategory);
  const label = (channel) => {
    const parent = byId.get(channel.parentId);
    return `#${channel.name}${parent ? ` (${parent.name})` : ''}`;
  };
  const daysAgo = (at) => Math.floor((now - at) / DAY_MS);
  const usedByBot = (id) => references.has(id);

  // Jogosultságok
  const everyone = roles.find((role) => role.everyone);
  if (everyone?.dangerous.length) {
    add('critical', 'Az @everyone rangnak veszélyes joga van', 'Ezt minden tag megkapja, az új belépők is. Vedd el a rangtól.', everyone.dangerous);
  }
  const openDangerous = rooms.concat(categories).flatMap((channel) => channel.overwrites
    .filter((overwrite) => overwrite.everyone && overwrite.dangerous.length)
    .map((overwrite) => `${label(channel)}: ${overwrite.dangerous.join(', ')}`));
  if (openDangerous.length) add('critical', 'Csatornák, ahol mindenki veszélyes jogot kap', 'A csatorna saját jogosultságai közt az @everyone sorban van engedélyezve.', openDangerous);
  const exposed = rooms.filter((channel) => channel.publicView && PRIVATE_NAME.test(channel.name));
  if (exposed.length) add('critical', 'Belsőnek tűnő csatornák, amelyeket mindenki lát', 'A nevük alapján csak az adminisztrátoroknak szólnak. Ha szándékos, nincs teendő.', exposed.map(label));
  const adminBots = (snapshot.bots ?? []).filter((bot) => !bot.self && bot.dangerous.includes('adminisztrátor'));
  if (adminBots.length) {
    add('warning', 'Más botok adminisztrátori joggal', 'Ha egy ilyen bot fiókját feltörik, az egész szervert törölheti. Csak a szükséges jogokat hagyd meg.', adminBots.map((bot) => bot.name));
  }
  const adminRoles = roles.filter((role) => role.dangerous.includes('adminisztrátor') && !role.managed);
  if (adminRoles.length) {
    add('warning', 'Rangok teljes adminisztrátori joggal', 'Minél kevesebb embernél legyen. A többieknek elég a kirúgás, kitiltás, időkorlát és üzenetkezelés.', adminRoles.map((role) => `${role.name}: ${role.members} tag`));
  }
  const loudRoles = roles.filter((role) => role.mentionable && !role.everyone && role.members >= 100 && !LFG_ROLE_NAME.test(role.name));
  if (loudRoles.length) add('warning', 'Nagy létszámú rang, amelyet bárki megpingelhet', 'Kapcsold ki a rangnál a „Bárki megemlítheti” beállítást; a bot így is tudja pingelni.', loudRoles.map((role) => `${role.name}: ${role.members} tag`));

  // Szerverbeállítások
  if (server.mfa === GuildMFALevel.None) add('warning', 'Nincs kötelező kétlépcsős azonosítás a moderátoroknak', 'Szerverbeállítások → Biztonság. Egy ellopott adminfiók így nem tud kitiltani vagy csatornát törölni.');
  if (server.verification < GuildVerificationLevel.Medium) add('warning', 'Alacsony ellenőrzési szint', 'Legalább „Közepes” ajánlott: a friss spamfiókok így nem írhatnak azonnal.');
  if (server.contentFilter !== GuildExplicitContentFilter.AllMembers) add('warning', 'A kényes képek szűrője nem mindenkire vonatkozik', 'Szerverbeállítások → Biztonság: minden tag médiáját szűrje.');
  if (server.notifications === GuildDefaultMessageNotifications.AllMessages) add('warning', 'Alapból minden üzenetről értesítés megy', 'Ekkora szerveren emiatt sokan némítanak vagy kilépnek. Állítsd „Csak említések” értékre.');
  if (snapshot.automod) {
    const active = snapshot.automod.filter((rule) => rule.enabled);
    const has = (type) => active.some((rule) => rule.trigger === type);
    const missing = [
      has(AutoModerationRuleTriggerType.MentionSpam) ? null : 'tömeges megemlítés szűrése',
      has(AutoModerationRuleTriggerType.Spam) ? null : 'feltételezett spam szűrése',
      has(AutoModerationRuleTriggerType.KeywordPreset) || has(AutoModerationRuleTriggerType.Keyword) ? null : 'tiltott szavak szűrése',
    ].filter(Boolean);
    if (missing.length) add('warning', 'Hiányzó AutoMod-szabályok', 'A Discord saját szűrője akkor is véd, amikor a bot épp újraindul.', missing);
    const disabled = snapshot.automod.filter((rule) => !rule.enabled);
    if (disabled.length) add('cleanup', 'Kikapcsolt AutoMod-szabályok', null, disabled.map((rule) => rule.name));
  }

  // A bot és a szerver kapcsolata
  if (snapshot.missingReferences.length) {
    add('warning', 'A bot olyan csatornára vagy rangra hivatkozik, amely nem létezik', 'Vagy törölték, vagy a bot nem látja. Az ide tartozó funkció nem működik.', snapshot.missingReferences.map(({ id, labels }) => `${id}: ${labels.join(', ')}`));
  }
  const blind = rooms.filter((channel) => usedByBot(channel.id) && channel.botView === false);
  if (blind.length) add('warning', 'A bot nem látja a saját csatornáját', null, blind.map(label));
  const mute = rooms.filter((channel) => usedByBot(channel.id) && TEXT_TYPES.has(channel.type) && channel.botView && channel.botWrite === false);
  if (mute.length) add('warning', 'A bot nem írhat a saját csatornájába', null, mute.map(label));
  const unreachable = roles.filter((role) => role.aboveBot && !role.managed && !role.everyone && usedByBot(role.id) && !role.dangerous.length);
  if (unreachable.length) add('warning', 'A bot rangja fölött lévő rangok, amelyeket a botnak kellene kezelnie', 'Húzd a bot rangját ezek fölé, különben nem tudja kiosztani őket.', unreachable.map((role) => role.name));

  // Csatornák
  const empty = categories.filter((category) => !rooms.some((channel) => channel.parentId === category.id));
  if (empty.length) add('cleanup', 'Üres kategóriák', null, empty.map((category) => `${category.name}${usedByBot(category.id) ? ' (a bot használja, maradjon)' : ''}`));
  const duplicates = new Map();
  for (const channel of rooms) {
    const key = `${VOICE_TYPES.has(channel.type) ? 'hang' : 'szöveg'}:${plainName(channel.name) || channel.name}`;
    duplicates.set(key, [...(duplicates.get(key) ?? []), channel]);
  }
  const repeated = [...duplicates.values()].filter((list) => list.length > 1);
  if (repeated.length) add('cleanup', 'Azonos nevű csatornák', 'A tag nem tudja, melyikbe menjen, a keresőben sem lehet megkülönböztetni őket.', repeated.map((list) => `${list.length}× ${list.map(label).join(' | ')}`));
  const quiet = rooms.filter((channel) => TEXT_TYPES.has(channel.type) && channel.publicWrite && channel.createdAt && daysAgo(channel.createdAt) > QUIET_DAYS
    && (!channel.lastAt || daysAgo(channel.lastAt) > QUIET_DAYS));
  if (quiet.length) {
    add('cleanup', `Csendes beszélgetős csatornák (${QUIET_DAYS} napja nincs üzenet)`, 'Olvaszd össze egy élővel, vagy archiváld (rejtsd el), mielőtt törölnéd.',
      quiet.map((channel) => `${label(channel)}: ${channel.lastAt ? `${daysAgo(channel.lastAt)} napja` : 'soha'}${usedByBot(channel.id) ? ' (a bot használja)' : ''}`));
  }
  if (snapshot.channels.some((channel) => channel.usage)) {
    const narrow = rooms.filter((channel) => TEXT_TYPES.has(channel.type) && channel.publicWrite && channel.usage && !quiet.includes(channel)
      && channel.usage.recentMembers > 0 && channel.usage.recentMembers < 5);
    if (narrow.length) add('idea', `Csatornák, ahol ${RECENT_DAYS} nap alatt 5-nél kevesebben írtak`, 'Jobb elnevezés, rögzített üzenet vagy összevonás segíthet.', narrow.map((channel) => `${label(channel)}: ${channel.usage.recentMembers} tag`));
  }
  const orphan = rooms.filter((channel) => !channel.parentId);
  if (orphan.length) add('cleanup', 'Kategórián kívüli csatornák', 'A csatornalista tetején lógnak. Ha nem szándékos, tedd őket kategóriába.', orphan.map(label));
  const deadOverwrites = channels.flatMap((channel) => channel.overwrites
    .filter((overwrite) => (overwrite.kind === 'role' ? !overwrite.exists : snapshot.membersComplete && !overwrite.exists))
    .map((overwrite) => `${label(channel)}: ${overwrite.kind === 'role' ? 'törölt rang' : 'kilépett tag'} ${overwrite.id}`));
  if (deadOverwrites.length) add('cleanup', 'Elavult egyedi jogok (kilépett tag vagy törölt rang)', 'Csak zavarnak az áttekintésben.', deadOverwrites);
  const personal = channels.flatMap((channel) => channel.overwrites
    .filter((overwrite) => overwrite.kind === 'member' && overwrite.exists && !overwrite.bot && overwrite.dangerous.length)
    .map((overwrite) => `${label(channel)}: ${overwrite.id} (${overwrite.dangerous.join(', ')})`));
  if (personal.length) add('warning', 'Tagnak személyre adott moderátori jog', 'Ha leveszik a rangját, ez a joga megmarad. Használj helyette rangot. (A VIP-szobáknál szándékos lehet.)', personal);

  // Rangok
  const usedInOverwrites = new Set(channels.flatMap((channel) => channel.overwrites.map((overwrite) => overwrite.id)));
  if (snapshot.membersComplete) {
    const unused = roles.filter((role) => !role.everyone && !role.managed && role.members === 0);
    const removable = unused.filter((role) => !usedByBot(role.id) && !usedInOverwrites.has(role.id));
    if (removable.length) add('cleanup', 'Rangok, amelyek senkin sincsenek, és semmi nem használja őket', 'Biztonságosan törölhetők, ha nem egy másik bot vagy a belépési kérdések osztják.', removable.map((role) => role.name));
    const keep = unused.filter((role) => !removable.includes(role));
    if (keep.length) add('idea', 'Rangok, amelyek senkin sincsenek, de a bot vagy egy csatorna hivatkozik rájuk', 'Nézd meg, hogy működik-e a hozzájuk tartozó funkció.', keep.map((role) => role.name));
  }
  const roleNames = new Map();
  for (const role of roles.filter((entry) => !entry.managed && !entry.everyone)) {
    const key = plainName(role.name) || role.name;
    roleNames.set(key, [...(roleNames.get(key) ?? []), role]);
  }
  const sameRoles = [...roleNames.values()].filter((list) => list.length > 1 && !list.every((role) => role.name === 'SZINT'));
  if (sameRoles.length) add('cleanup', 'Azonos nevű rangok', null, sameRoles.map((list) => list.map((role) => `${role.name} (${role.members} tag)`).join(' | ')));

  // Meghívók, webhookok
  if (snapshot.webhooks) {
    const abandoned = snapshot.webhooks.filter((hook) => hook.ownerGone && !hook.application);
    if (abandoned.length) add('warning', 'Kilépett tag által készített webhookok', 'Akinek megvan a címe, a szerveren kívülről is írhat a csatornába. Ha nem ismered, töröld.', abandoned.map((hook) => `${hook.name} → ${byId.has(hook.channelId) ? label(byId.get(hook.channelId)) : hook.channelId}`));
  }
  if (snapshot.invites) {
    const idle = snapshot.invites.filter((invite) => invite.permanent && invite.uses === 0 && invite.createdAt && daysAgo(invite.createdAt) > QUIET_DAYS);
    if (idle.length >= 10) add('cleanup', `Soha nem használt, lejárat nélküli meghívók: ${idle.length} db`, 'Szerverbeállítások → Meghívók. A bot meghívó-követése is gyorsabb lesz nélkülük.');
    if (snapshot.invites.length >= 900) add('warning', `Közel a meghívók korlátja (${snapshot.invites.length} / 1000)`, 'Ha betelik, senki sem tud új meghívót készíteni.');
  }

  // Kihasználatlan lehetőségek
  const undescribed = rooms.filter((channel) => TEXT_TYPES.has(channel.type) && channel.publicWrite && !channel.topic);
  if (undescribed.length) add('idea', 'Beszélgetős csatornák leírás nélkül', 'Egy mondat a csatorna tetején megmutatja az újaknak, mire való.', undescribed.map(label));
  const slots = (used, limit) => `${used} / ${limit}`;
  const spare = [];
  if (server.emojis.still < EMOJI_LIMITS[server.tier] * 0.7) spare.push(`emoji: ${slots(server.emojis.still, EMOJI_LIMITS[server.tier])}`);
  if (server.emojis.animated < EMOJI_LIMITS[server.tier] * 0.7) spare.push(`mozgó emoji: ${slots(server.emojis.animated, EMOJI_LIMITS[server.tier])}`);
  if (server.stickers < STICKER_LIMITS[server.tier] * 0.7) spare.push(`matrica: ${slots(server.stickers, STICKER_LIMITS[server.tier])}`);
  if (server.sounds !== null && server.sounds < SOUND_LIMITS[server.tier] * 0.7) spare.push(`hangpanel: ${slots(server.sounds, SOUND_LIMITS[server.tier])}`);
  if (spare.length) add('idea', 'Szabad helyek, amiket a boostok adnak', 'CS2-s emojik, matricák és rövid hangok (pl. „ace”, „bomb has been planted”): a tagok ötleteiből szavazással is összejöhet.', spare);
  const visuals = [
    server.tier >= 2 && !server.banner ? 'szerverbanner' : null,
    server.tier >= 1 && !server.splash ? 'meghívó háttérképe' : null,
    server.features.includes('DISCOVERABLE') && !server.discoverySplash ? 'a Felfedezés oldal képe' : null,
    server.description ? null : 'a szerver leírása',
  ].filter(Boolean);
  if (visuals.length) add('idea', 'Be nem állított megjelenés', null, visuals);
  if (server.tier >= 2) {
    const plain = roles.filter((role) => role.hoist && !role.icon && !role.everyone && !role.managed);
    if (plain.length) add('idea', 'Kiemelt rangok ikon nélkül', 'A 2-es booster-szinttől a rang ikonja a név mellett is látszik.', plain.map((role) => role.name));
  }
  if (snapshot.events === 0) add('idea', 'Nincs meghirdetett Discord-esemény', 'A versenyek, sorsolások és 1v1-estek a szerver tetején jelennének meg, és a Discord értesíti az érdeklődőket.');
  if (snapshot.onboarding && !snapshot.onboarding.enabled) add('idea', 'A belépési kérdések (onboarding) ki vannak kapcsolva', 'Az új tag itt választhat rangot és érdeklődést.');
  if (snapshot.onboarding?.enabled && !snapshot.onboarding.prompts.length) add('idea', 'A belépési kérdések közt nincs egy sem', 'Kérdezd meg a Premier-rangot és hogy csapatot, 1v1-et vagy beszélgetést keres-e: rögtön a jó csatornákat látja.');
  if (snapshot.welcome && snapshot.welcome.channels < 3) add('idea', 'Az üdvözlőképernyőn 3-nál kevesebb csatorna van', 'Legfeljebb 5 lehet: szabályzat, csapatkereső, 1v1 szerver, nyereményjáték, chat.');
  if (!server.afkChannelId) add('idea', 'Nincs beállítva AFK-csatorna', 'A tétlen tagok ott nem foglalják a helyet a csapatszobákban.');
  if (!channels.some((channel) => channel.type === ChannelType.GuildForum || channel.type === ChannelType.GuildMedia)) {
    add('idea', 'Nincs fórumcsatorna', 'Klipekhez, segítségkéréshez és eladásokhoz áttekinthetőbb: minden téma külön szál, címkékkel és kereshetően.');
  }
  if (channels.length >= 450) add('warning', `Közel a csatornák korlátja (${channels.length} / 500)`);
  if (roles.length >= 225) add('warning', `Közel a rangok korlátja (${roles.length} / 250)`);

  return findings.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
}

// --- Jelentés ---

function countByLevel(findings) {
  return Object.fromEntries(LEVELS.map((level) => [level, findings.filter((finding) => finding.level === level).length]));
}

function renderReport(snapshot, findings) {
  const { server, channels, roles, now } = snapshot;
  const date = new Intl.DateTimeFormat('hu-HU', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Budapest' }).format(new Date(now));
  const lines = [
    `# ${server.name}: szerver-átvizsgálás`,
    '',
    `${date} · ${server.members} tag · ${server.boosts} boost (${server.tier}. szint) · ${channels.length} csatorna · ${roles.length} rang`,
    '',
    '> Ez a jelentés jogosultsági gyengeségeket is tartalmazhat: nyilvános helyre ne tedd ki.',
    '',
  ];
  for (const level of LEVELS) {
    const list = findings.filter((finding) => finding.level === level);
    if (!list.length) continue;
    lines.push(`## ${LEVEL_TITLES[level]}`, '');
    for (const finding of list) {
      lines.push(`### ${finding.title}`, '');
      if (finding.detail) lines.push(finding.detail, '');
      for (const item of finding.items) lines.push(`- ${item}`);
      if (finding.items.length) lines.push('');
    }
  }

  const days = (at) => (at ? `${Math.floor((now - at) / DAY_MS)} napja` : 'soha');
  const describe = (channel) => {
    const facts = [TYPE_LABELS[channel.type] ?? 'egyéb'];
    if (!channel.publicView) facts.push('rejtett');
    else if (VOICE_TYPES.has(channel.type)) facts.push(channel.publicConnect ? 'nyilvános' : 'látszik, de zárt');
    else facts.push(channel.publicWrite ? 'nyilvános' : 'csak olvasható');
    if (TEXT_TYPES.has(channel.type)) facts.push(`utolsó üzenet: ${days(channel.lastAt)}`);
    if (channel.usage) facts.push(`${channel.usage.messages} üzenet, ${RECENT_DAYS} nap alatt ${channel.usage.recentMembers} tag`);
    if (channel.slowmode) facts.push(`lassú mód: ${channel.slowmode} mp`);
    if (channel.userLimit) facts.push(`${channel.userLimit} fő`);
    if (channel.synced === false && channel.parentId) facts.push('egyedi jogok');
    if (snapshot.references.has(channel.id)) facts.push('a bot használja');
    return `${channel.name} · ${facts.join(' · ')}`;
  };
  lines.push('## Csatornák', '');
  const top = channels.filter((channel) => !channel.parentId && channel.type !== ChannelType.GuildCategory);
  if (top.length) lines.push('**(kategória nélkül)**', ...top.map((channel) => `- ${describe(channel)}`), '');
  for (const category of channels.filter((channel) => channel.type === ChannelType.GuildCategory)) {
    const children = channels.filter((channel) => channel.parentId === category.id);
    lines.push(`**${category.name}**${category.publicView ? '' : ' (rejtett)'}`, ...children.map((channel) => `- ${describe(channel)}`), '');
  }
  lines.push('## Rangok (fentről lefelé)', '');
  for (const role of roles) {
    const facts = [`${role.members} tag`];
    if (role.managed) facts.push('bothoz vagy szolgáltatáshoz tartozik');
    if (role.hoist) facts.push('kiemelt');
    if (role.mentionable) facts.push('bárki pingelheti');
    if (role.dangerous.length) facts.push(`jogok: ${role.dangerous.join(', ')}`);
    if (snapshot.references.has(role.id)) facts.push('a bot használja');
    lines.push(`- ${role.name} · ${facts.join(' · ')}`);
  }
  lines.push('', '## Botok', '', ...(snapshot.bots ?? []).map((bot) => `- ${bot.name}${bot.dangerous.length ? ` · jogok: ${bot.dangerous.join(', ')}` : ''}`), '');
  if (snapshot.onboarding) {
    lines.push('## Belépési kérdések', '', `${snapshot.onboarding.enabled ? 'Bekapcsolva' : 'Kikapcsolva'}, ${snapshot.onboarding.defaultChannels} alapcsatorna.`, '',
      ...snapshot.onboarding.prompts.map((prompt) => `- ${prompt.title} (${prompt.options} válasz${prompt.required ? ', kötelező' : ''}${prompt.inOnboarding ? '' : ', csak a Csatornák és rangok oldalon'})`), '');
  }
  const unavailable = [
    snapshot.membersComplete ? null : 'a teljes taglista (a rangok létszáma hiányos lehet)',
    snapshot.automod ? null : 'AutoMod-szabályok',
    snapshot.webhooks ? null : 'webhookok',
    snapshot.invites ? null : 'meghívók',
    snapshot.onboarding ? null : 'belépési kérdések',
  ].filter(Boolean);
  if (unavailable.length) lines.push('## Amit nem sikerült lekérdezni', '', ...unavailable.map((entry) => `- ${entry}`), '');
  return `${lines.join('\n').trimEnd()}\n`;
}

module.exports = {
  LEVELS,
  LEVEL_TITLES,
  analyze,
  collectReferencedIds,
  collectSnapshot,
  countByLevel,
  renderReport,
};

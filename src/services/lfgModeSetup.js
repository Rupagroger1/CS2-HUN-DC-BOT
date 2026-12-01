// A Rush mód egykattintásos beállítása (a tulajdonos kérése, 2026-11-29: „annyi mindent kell csinálni, hogy unom”; a CS2
// Rush 3v3 módja 2026 szeptemberében jelent meg). Az `/admin rush-beallitas` futtatja. Mindent a Premier mintájára hoz létre:
//   1. @Rush rang (a Premier módrang alá, ugyanolyan említhetőséggel);
//   2. RUSH kategória a Szárnysegéd után, a Premier kategória jogaival;
//   3. a kategóriában a keresések csatornája (a Premier csatornájának neve, témája, lassítása és jogai, „premier” helyett „rush”)
//      és a „létrehozás” hangszoba (a Premier lobbijának jogaival);
//   4. a „létrehozás” szobát a szobakezelő 3 fős csapatszobákkal kezeli (app_state, újraindítás után is);
//   5. a csapatkereső beállításába a csatorna és a módrang (lfg_config: channels.rush, modeRoles.rush);
//   6. a bevezető (Onboarding) „Játékmódok” kérdésébe új opció a ranggal és a csatornával – így a rangválasztóban is ott van.
//   7. (2026-11-29, a tulajdonos kérése) ikon és szín: Rush szerver-emoji a toronyból, a @Rush rang ikonja (ha a szerver Boost-
//      szintje engedi) és színe, a bevezetőben a Rush-opció emojija; (2026-11-30) a Premier és a Szárnysegéd új ikonja is
//      (szerver-emoji, csapatkereső, bevezető, a módrang ikonja), a régi Premier-ikonok törlésével; végül a rangválasztó panel
//      azonnali frissítése.
// Megismételhető: ami már megvan, azt nem hozza létre újra (és nem írja át), csak jelenti. Minden lépés eredménye külön sor.
const fs = require('node:fs');
const path = require('node:path');
const { ChannelType, Routes } = require('discord.js');
const { getJsonState, setJsonState } = require('../database');
const { PROMPT_IDS } = require('./lfgRanks');
const { MODES } = require('./lfgModes');

// A Rush ikonja (a tulajdonos választása, 2026-11-29: piros csempe, fehér bástyatorony; scripts/render-selfroles-icons.js):
// 256 px-es PNG, ebből lesz a szerver-emoji (bevezető, rangválasztó, csapatkereső) és a rang ikonja. Az src/ alatt van, mert a
// telepítés („Deploy to Cybrancee”) csak az src/ mappát tölti fel a szerverre.
const ICON_PATH = path.join(__dirname, '..', 'assets', 'lfg', 'rush-icon-256.png');
const EMOJI_NAME = 'rush';
// A Roham-ikon képváltozata (2: a fényes csempe, 2026-12-01); ha nő, a következő futás újra feltölti az emojit és a rangikont.
const RUSH_ICON_VERSION = 2;
// A Premier és a Szárnysegéd új ikonja (2026-11-30, a tulajdonos kérése: komolyabb, élesebb, feltűnőbb, de a CS2 ikonjaitól ne
// térjen el): a Rush csempéjének családjában a játék Premier-értékelés táblája (lila), illetve a Szárnysegéd két katonája (sárga).
// A régi Premier-ikonok törölhetők (a tulajdonos kérése); a régi Szárnysegéd-emojik maradnak (máshol is használhatók).
// 2026-12-01: a Versengő és a Faceit is ebbe a csempe-családba került (a jel a régi, a stílus a Premieré és a Rohamé), a Szárnysegéd
// pedig új, pajzsos ikont kapott. A régi `CS2` és `faceit` szerver-emojik maradnak (a rangválasztó más kategóriái használják),
// ezért az újak saját nevet kapnak. `version`: ha egy ikon képe megváltozik, a szám nő, és a következő futás újra feltölti
// (szerver-emoji, módrang ikonja); a beállítás a feltöltött változatot jegyzi meg (lfg_config.modeIconVersions).
const MODE_ICONS = [
  {
    mode: 'premier',
    label: 'Premier',
    file: path.join(__dirname, '..', 'assets', 'lfg', 'premier-icon-256.png'),
    name: 'premier',
    // 2: a fényes csempe (2026-12-01).
    version: 2,
    // A csapatkereső régi Premier-ikonja (alkalmazás-emoji, lfgModes.js).
    oldAppEmojiId: '1470112246456652088',
    // A bevezető Premier-opciójának régi szerver-emojija is törölhető, ha a neve Premier-es.
    deleteOld: /premier/i,
    optionTitle: /premier/i,
  },
  {
    mode: 'szarnyseged',
    label: 'Szárnysegéd',
    file: path.join(__dirname, '..', 'assets', 'lfg', 'wingman-icon-256.png'),
    name: 'szarnyseged',
    // 2: a pajzsos ikon; 3: a két sisakos katona mellképe a fényes csempén (2026-12-01).
    version: 3,
    oldAppEmojiId: null,
    deleteOld: null,
    optionTitle: /szárnysegéd|szarnyseged|wingman/i,
  },
  {
    mode: 'versengo',
    label: 'Versengő',
    file: path.join(__dirname, '..', 'assets', 'lfg', 'versengo-icon-256.png'),
    name: 'versengo',
    version: 2,
    oldAppEmojiId: null,
    deleteOld: null,
    optionTitle: /versengő|versengo|competitive/i,
  },
  {
    mode: 'faceit',
    label: 'Faceit',
    file: path.join(__dirname, '..', 'assets', 'lfg', 'faceit-icon-256.png'),
    name: 'faceit_mod',
    version: 2,
    oldAppEmojiId: null,
    deleteOld: null,
    optionTitle: /faceit/i,
  },
];
const MODE_KEY = 'rush';
// A mód magyar neve 2026-11-30 óta Roham (a tulajdonos átnevezte); a régi „Rush” nevű rangot, kategóriát is felismeri.
const ROLE_NAME = 'Roham';
// Az ikon pirosa.
const ROLE_COLOR = 0xd8333f;
const CATEGORY_NAME = 'ROHAM';
const TEAM_SIZE = 3;
const REASON = 'Roham mód beállítása (/admin rush-beallitas)';
const OPTION_DESCRIPTION = '3v3, tornyok elfoglalása – csapattársat keresek hozzá';
// A keresési csatorna témája: a Roham rang nélküli, ezért nem a Premier „hasonló rangúak” szövege.
const RUSH_TOPIC = 'Írd be: /csapattárs mód: Roham – 3 fős csapat, rang nélkül. A bot kiírja a keresésedet, és szól a Roham-játékosoknak.';
// A korábbi témák (a Premierről másolt, illetve a „Rush” nevű): ha még ezek vannak a csatornán, a bot a mostanira cseréli.
const OLD_RUSH_TOPIC = 'Írd be: /csapattárs mód: Rush – 3 fős csapat, rang nélkül. A bot kiírja a keresésedet, és szól a Rush-játékosoknak.';

const isRushName = (name) => /\b(rush|roham)\b/i.test(String(name ?? ''));
const isRushRoleName = (name) => /^\s*(rush|roham)\s*$/i.test(String(name ?? ''));
const isWingmanOptionTitle = (title) => /szárnysegéd|szarnyseged|wingman/i.test(String(title ?? ''));
// Snowflake szerinti sorrend: a korábban létrehozott elöl.
const byAge = (items) => [...items].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0));

function cloneOverwrites(channel) {
  return [...(channel?.permissionOverwrites?.cache?.values?.() ?? [])].map((overwrite) => ({
    id: overwrite.id,
    type: overwrite.type,
    allow: overwrite.allow?.bitfield ?? overwrite.allow ?? 0n,
    deny: overwrite.deny?.bitfield ?? overwrite.deny ?? 0n,
  }));
}

function renamePremier(text, to = { lower: 'roham', title: 'Roham', upper: 'ROHAM' }) {
  return String(text ?? '').replace(/premier/g, to.lower).replace(/Premier/g, to.title).replace(/PREMIER/g, to.upper);
}

// Az első változat a Premier témáját „Rush”-ra cserélve másolta.
const legacyRename = (text) => renamePremier(text, { lower: 'rush', title: 'Rush', upper: 'RUSH' });

// Egy kategória gyerekcsatornája törölhető, ha üres: szöveges csatornában nincs üzenet, hangszobában nincs senki.
function isEmptyChannel(channel) {
  if (channel.type === ChannelType.GuildText) return !channel.lastMessageId;
  if (channel.type === ChannelType.GuildVoice) return !(channel.members?.size);
  return false;
}

// A bevezető opciója írásra: a Discord az emojit itt emoji_id / emoji_name / emoji_animated mezőkben várja.
function optionForWrite(option) {
  const emoji = option.emoji ?? null;
  return {
    ...(option.id ? { id: option.id } : {}),
    title: option.title,
    description: option.description ?? null,
    channel_ids: option.channel_ids ?? [],
    role_ids: option.role_ids ?? [],
    emoji_id: emoji?.id ?? option.emoji_id ?? null,
    emoji_name: emoji?.name ?? option.emoji_name ?? null,
    emoji_animated: Boolean(emoji?.animated ?? option.emoji_animated ?? false),
  };
}

function promptForWrite(prompt) {
  return {
    id: prompt.id,
    type: prompt.type,
    title: prompt.title,
    single_select: Boolean(prompt.single_select),
    required: Boolean(prompt.required),
    in_onboarding: Boolean(prompt.in_onboarding),
    options: (prompt.options ?? []).map(optionForWrite),
  };
}

async function step(report, label, task) {
  try {
    const result = await task();
    report.push({ label, status: result?.status ?? 'ok', detail: result?.detail ?? null });
    return result;
  } catch (error) {
    report.push({ label, status: 'failed', detail: error?.message ?? String(error) });
    return null;
  }
}

// guild: a szerver; lfgManager: a csapatkereső (a Premier csatornája, a beállítás és a ping-zár miatt); tempVoice: a
// szobakezelő. Visszaad: { report: [{ label, status: 'created'|'exists'|'updated'|'failed'|'skipped', detail }], ok }.
async function setupRushMode({ guild, lfgManager, tempVoice, rest = guild?.client?.rest }) {
  const report = [];
  const directory = await lfgManager.ranks.get(guild);
  const premierChannelId = await lfgManager.channelIdFor(guild.id, 'premier');
  const premierText = guild.channels.cache.get(premierChannelId) ?? await guild.channels.fetch(premierChannelId).catch(() => null);
  const premierCategory = premierText?.parentId ? guild.channels.cache.get(premierText.parentId) : null;
  const premierLobbyConfig = tempVoice?.getConfigs?.().find((config) => premierCategory && config.categoryId === premierCategory.id) ?? null;
  const premierLobby = premierLobbyConfig ? guild.channels.cache.get(premierLobbyConfig.lobbyChannelId) ?? null : null;
  const premierRole = directory?.modes?.premier?.modeRoleId ? guild.roles.cache.get(directory.modes.premier.modeRoleId) : null;
  if (!premierText || !premierCategory) {
    return { ok: false, report: [{ label: 'Minta (Premier)', status: 'failed', detail: 'A Premier keresési csatornája vagy kategóriája nem található, ezért nincs mit lemásolni.' }] };
  }

  // 0. Kettőzött példányok (2026-11-30): ha a tagok átnevezték a rangot vagy a kategóriát (Rush -> Roham), a korábbi változat
  // nem ismerte fel, és újakat hozott létre mellé. A legkorábbi marad; az újabb, Rush/Roham nevű rang törlődik, az újabb
  // kategóriából az üres csatornák és szobák, utána maga a kategória, ha kiürült. A bevezetőből az újabb rang opciója törlődik.
  const storedConfig = (await getJsonState(`lfg_config:${guild.id}`).catch(() => null)) ?? {};
  const storedRole = storedConfig.modeRoles?.[MODE_KEY] ? guild.roles.cache.get(String(storedConfig.modeRoles[MODE_KEY])) : null;
  const roleCandidates = byAge(new Set([...guild.roles.cache.filter((item) => isRushRoleName(item.name)).values(), ...(storedRole ? [storedRole] : [])]));
  const storedTextParent = storedConfig.channels?.[MODE_KEY] ? guild.channels.cache.get(String(storedConfig.channels[MODE_KEY]))?.parentId : null;
  const categoryCandidates = byAge(new Set([
    ...guild.channels.cache.filter((item) => item.type === ChannelType.GuildCategory && isRushName(item.name)).values(),
    ...(storedTextParent && guild.channels.cache.get(storedTextParent)?.type === ChannelType.GuildCategory ? [guild.channels.cache.get(storedTextParent)] : []),
  ]));
  const keptRole = roleCandidates[0] ?? null;
  const keptCategory = categoryCandidates[0] ?? null;
  const removedRoleIds = [];
  if (roleCandidates.length > 1 || categoryCandidates.length > 1) {
    await step(report, 'Kettőzött Roham-példányok törlése', async () => {
      const removed = [];
      const kept = [];
      for (const extra of roleCandidates.slice(1).filter((item) => isRushRoleName(item.name))) {
        await extra.delete(REASON);
        removedRoleIds.push(String(extra.id));
        removed.push(`@${extra.name} rang`);
      }
      for (const extra of categoryCandidates.slice(1)) {
        const children = [...guild.channels.cache.filter((item) => item.parentId === extra.id).values()];
        for (const child of children) {
          if (!isEmptyChannel(child)) {
            kept.push(`<#${child.id}> (nem üres)`);
            continue;
          }
          await child.delete(REASON);
          if (child.type === ChannelType.GuildVoice) await tempVoice?.removeExtraLobby?.(child.id);
          removed.push(`#${child.name}`);
        }
        if (!guild.channels.cache.some((item) => item.parentId === extra.id)) {
          await extra.delete(REASON);
          removed.push(`${extra.name} kategória`);
        }
      }
      return {
        status: 'updated',
        detail: `${removed.length ? `törölve: ${removed.join(', ')}` : 'nem volt mit törölni'}${kept.length ? `; megmaradt: ${kept.join(', ')}` : ''}`,
      };
    });
  }

  // 1. Rang
  const role = (await step(report, '@Roham rang', async () => {
    const existing = keptRole;
    if (existing) return { status: 'exists', role: existing, detail: `<@&${existing.id}>` };
    const created = await guild.roles.create({
      name: ROLE_NAME,
      color: ROLE_COLOR,
      mentionable: premierRole?.mentionable ?? true,
      hoist: false,
      permissions: [],
      reason: REASON,
    });
    if (premierRole) await created.setPosition(premierRole.position, { reason: REASON }).catch(() => {});
    return { status: 'created', role: created, detail: `<@&${created.id}>` };
  }))?.role ?? null;

  // 2. Kategória a Szárnysegéd (vagy a Premier) után
  const category = (await step(report, 'Roham kategória', async () => {
    const existing = keptCategory;
    if (existing) return { status: 'exists', channel: existing, detail: existing.name };
    const wingmanChannelId = await lfgManager.channelIdFor(guild.id, 'szarnyseged');
    const wingmanCategory = guild.channels.cache.get(guild.channels.cache.get(wingmanChannelId)?.parentId ?? '') ?? premierCategory;
    const created = await guild.channels.create({
      name: CATEGORY_NAME,
      type: ChannelType.GuildCategory,
      permissionOverwrites: cloneOverwrites(premierCategory),
      reason: REASON,
    });
    await created.setPosition((wingmanCategory?.position ?? premierCategory.position) + 1, { reason: REASON }).catch(() => {});
    return { status: 'created', channel: created, detail: created.name };
  }))?.channel ?? null;

  // 3a. A keresések csatornája
  const text = category ? (await step(report, 'Keresések csatornája', async () => {
    const existing = guild.channels.cache.find((item) => item.parentId === category.id && item.type === ChannelType.GuildText);
    if (existing) {
      // A korábbi beállítás a Premier témáját másolta („hasonló rangúak”); ha még az van rajta, a Rush saját témájára cseréljük
      // (a kézzel átírt témához nem nyúlunk).
      const oldTopic = (premierText.topic && existing.topic === legacyRename(premierText.topic)) || existing.topic === OLD_RUSH_TOPIC;
      if (oldTopic && existing.setTopic) {
        await existing.setTopic(RUSH_TOPIC, REASON);
        return { status: 'updated', channel: existing, detail: `<#${existing.id}> (a témája a Rohamhoz igazítva)` };
      }
      return { status: 'exists', channel: existing, detail: `<#${existing.id}>` };
    }
    const created = await guild.channels.create({
      name: renamePremier(premierText.name) || 'roham',
      type: ChannelType.GuildText,
      parent: category.id,
      topic: RUSH_TOPIC,
      rateLimitPerUser: premierText.rateLimitPerUser ?? 0,
      permissionOverwrites: cloneOverwrites(premierText),
      reason: REASON,
    });
    return { status: 'created', channel: created, detail: `<#${created.id}>` };
  }))?.channel ?? null : null;

  // 3b. A „létrehozás” hangszoba
  const lobby = category ? (await step(report, '„Létrehozás” hangszoba', async () => {
    // Ami a szobakezelőben már „létrehozás” szoba ebben a kategóriában, az az (akkor is, ha átnevezték).
    const managed = tempVoice?.getConfigs?.().find((config) => config.categoryId === category.id
      && guild.channels.cache.get(config.lobbyChannelId)?.parentId === category.id);
    const existing = (managed ? guild.channels.cache.get(managed.lobbyChannelId) : null)
      ?? guild.channels.cache.find((item) => item.parentId === category.id && item.type === ChannelType.GuildVoice
        && (!premierLobby || item.name === premierLobby.name));
    if (existing) return { status: 'exists', channel: existing, detail: `<#${existing.id}>` };
    const created = await guild.channels.create({
      name: premierLobby?.name ?? '➕ | létrehozás',
      type: ChannelType.GuildVoice,
      parent: category.id,
      bitrate: premierLobby?.bitrate ?? undefined,
      permissionOverwrites: premierLobby ? cloneOverwrites(premierLobby) : cloneOverwrites(premierCategory),
      reason: REASON,
    });
    return { status: 'created', channel: created, detail: `<#${created.id}>` };
  }))?.channel ?? null : null;

  // 4. A szobakezelő: 3 fős csapatszobák
  if (lobby && tempVoice?.addExtraLobby) {
    await step(report, `Csapatszobák (${TEAM_SIZE} fős)`, async () => {
      if (tempVoice.getConfigByLobbyId?.(lobby.id)) return { status: 'exists', detail: `<#${lobby.id}>` };
      await tempVoice.addExtraLobby({
        lobbyChannelId: lobby.id,
        guildId: guild.id,
        categoryId: category.id,
        namePrefix: premierLobbyConfig?.namePrefix,
        allowCustomization: premierLobbyConfig?.allowCustomization ?? false,
        cooldownMs: premierLobbyConfig?.cooldownMs,
        lobbyTimeoutMs: premierLobbyConfig?.lobbyTimeoutMs,
        userLimit: TEAM_SIZE,
      });
      return { status: 'created', detail: `aki belép a <#${lobby.id}> szobába, kap egy ${TEAM_SIZE} fős csapatszobát` };
    });
  } else {
    report.push({ label: `Csapatszobák (${TEAM_SIZE} fős)`, status: 'skipped', detail: 'a szobakezelő nem érhető el' });
  }

  // 5. A csapatkereső beállítása
  if (text && role) {
    await step(report, 'Csapatkereső (/csapattárs mód: Roham)', async () => {
      const key = `lfg_config:${guild.id}`;
      const stored = (await getJsonState(key).catch(() => null)) ?? {};
      const same = stored.channels?.[MODE_KEY] === text.id && stored.modeRoles?.[MODE_KEY] === role.id;
      if (!same) {
        await setJsonState(key, {
          ...stored,
          channels: { ...(stored.channels ?? {}), [MODE_KEY]: text.id },
          modeRoles: { ...(stored.modeRoles ?? {}), [MODE_KEY]: role.id },
        });
      }
      lfgManager.configCache?.delete?.(guild.id);
      await lfgManager.getConfig(guild.id);
      return { status: same ? 'exists' : 'created', detail: `a keresések a <#${text.id}> csatornába mennek, a ping a <@&${role.id}> rangnak szól` };
    });
  }

  // 7a. A Rush szerver-emoji (a bevezető és a rangválasztó csak szerver-emojit fogad el)
  const icon = fs.existsSync(ICON_PATH) ? fs.readFileSync(ICON_PATH) : null;
  const configKey = `lfg_config:${guild.id}`;
  const rushVersions = async () => {
    const stored = (await getJsonState(configKey).catch(() => null)) ?? {};
    return { emoji: stored.modeIconVersions?.rush ?? 1, role: stored.modeRoleIconVersions?.rush ?? 1, stored };
  };
  const rememberRushVersion = async (field) => {
    const fresh = (await getJsonState(configKey).catch(() => null)) ?? {};
    await setJsonState(configKey, { ...fresh, [field]: { ...(fresh[field] ?? {}), rush: RUSH_ICON_VERSION } });
  };
  const emoji = (await step(report, 'Roham ikon (szerver-emoji)', async () => {
    const existing = guild.emojis?.cache?.find?.((item) => String(item.name).toLowerCase() === EMOJI_NAME);
    const versions = await rushVersions();
    if (existing && versions.emoji >= RUSH_ICON_VERSION) return { status: 'exists', emoji: existing, detail: `<:${existing.name}:${existing.id}>` };
    if (!icon) return existing ? { status: 'exists', emoji: existing, detail: `<:${existing.name}:${existing.id}>` } : { status: 'skipped', detail: 'nincs meg az ikon képe' };
    // A régebbi képváltozat helyet ad az újnak (a bevezető és a csapatkereső alább az újat kapja).
    if (existing?.delete) await existing.delete(REASON).catch(() => {});
    const created = await guild.emojis.create({ attachment: icon, name: EMOJI_NAME, reason: REASON });
    await rememberRushVersion('modeIconVersions');
    return { status: existing ? 'updated' : 'created', emoji: created, detail: `<:${created.name}:${created.id}>` };
  }))?.emoji ?? null;
  const emojiMarkdown = emoji ? `<:${emoji.name}:${emoji.id}>` : null;

  // 7b. A rang ikonja és színe
  if (role) {
    await step(report, '@Roham rang ikonja', async () => {
      const hadIcon = Boolean(role.icon);
      if (hadIcon && (await rushVersions()).role >= RUSH_ICON_VERSION) return { status: 'exists', detail: 'a rangnak már van ikonja' };
      if (!(guild.features ?? []).includes('ROLE_ICONS')) {
        return { status: 'skipped', detail: 'a rangikonhoz a szervernek legalább 2-es Boost-szint kell' };
      }
      if (!icon) return { status: 'skipped', detail: 'nincs meg az ikon képe' };
      await role.setIcon(icon, REASON);
      await rememberRushVersion('modeRoleIconVersions');
      return { status: hadIcon ? 'updated' : 'created', detail: 'a bástyatorony a rang mellett' };
    });
    await step(report, '@Roham rang színe', async () => {
      if (Number(role.color) === ROLE_COLOR) return { status: 'exists', detail: '#d8333f' };
      await role.setColor(ROLE_COLOR, REASON);
      return { status: 'updated', detail: '#d8333f (az ikon pirosa)' };
    });
  }

  // 7c. A csapatkereső hirdetésein is a Rush-emoji
  if (emojiMarkdown) {
    await step(report, 'Roham ikon a csapatkeresőben', async () => {
      const key = `lfg_config:${guild.id}`;
      const stored = (await getJsonState(key).catch(() => null)) ?? {};
      if (stored.modeEmojis?.[MODE_KEY] === emojiMarkdown) return { status: 'exists', detail: emojiMarkdown };
      await setJsonState(key, { ...stored, modeEmojis: { ...(stored.modeEmojis ?? {}), [MODE_KEY]: emojiMarkdown } });
      lfgManager.configCache?.delete?.(guild.id);
      await lfgManager.getConfig(guild.id);
      return { status: 'updated', detail: `a hirdetéseken ${emojiMarkdown} a 🏰 helyett` };
    });
  }

  // 7d. A Premier és a Szárnysegéd új szerver-emojija: ha még nincs (a beállításban tárolt azonosító szerint), létrejön; a
  // Premiernél a régi, azonos nevű szerver-emoji és a csapatkereső régi alkalmazás-emojija törlődik.
  const iconConfig = (await getJsonState(`lfg_config:${guild.id}`).catch(() => null)) ?? {};
  const storedEmojis = iconConfig.modeEmojis ?? {};
  // A feltöltött ikonváltozat; ahol még nincs feljegyezve, az az első (a 2026-11-30-i) változat.
  const storedVersions = iconConfig.modeIconVersions ?? {};
  const storedVersion = (mode) => storedVersions[mode] ?? 1;
  const rememberVersion = async (field, mode, version) => {
    const key = `lfg_config:${guild.id}`;
    const fresh = (await getJsonState(key).catch(() => null)) ?? {};
    await setJsonState(key, { ...fresh, [field]: { ...(fresh[field] ?? {}), [mode]: version } });
  };
  const modeIcons = [];
  for (const icon of MODE_ICONS) {
    const created = (await step(report, `${icon.label} ikon (szerver-emoji)`, async () => {
      const storedId = /<a?:\w+:(\d+)>/.exec(storedEmojis[icon.mode] ?? '')?.[1] ?? null;
      const current = storedId ? guild.emojis?.cache?.get?.(storedId) : null;
      // Az ikon csak akkor naprakész, ha a szerveren a mostani képváltozata van; különben az új kép felkerül helyette.
      const upToDate = current && current.name === icon.name && storedVersion(icon.mode) >= icon.version;
      if (upToDate) return { status: 'exists', emoji: current, detail: `<:${current.name}:${current.id}>` };
      if (!fs.existsSync(icon.file)) return { status: 'skipped', detail: 'nincs meg az ikon képe' };
      const removed = [];
      // Az azonos nevű régi emoji (egy korábbi futás maradéka) helyet ad az újnak.
      for (const old of [...(guild.emojis?.cache?.values?.() ?? [])].filter((item) => item.name === icon.name)) {
        await old.delete?.(REASON).then(() => removed.push(old.name)).catch(() => {});
      }
      const emoji = await guild.emojis.create({ attachment: fs.readFileSync(icon.file), name: icon.name, reason: REASON });
      const appEmojis = guild.client?.application?.emojis;
      const oldApp = icon.oldAppEmojiId && appEmojis?.fetch ? await appEmojis.fetch(icon.oldAppEmojiId).catch(() => null) : null;
      if (oldApp?.delete) await oldApp.delete().then(() => removed.push(`régi ${icon.label} (a csapatkereső ikonja)`)).catch(() => {});
      await rememberVersion('modeIconVersions', icon.mode, icon.version);
      return { status: current ? 'updated' : 'created', emoji, detail: `<:${emoji.name}:${emoji.id}>${removed.length ? ` (törölve: ${removed.join(', ')})` : ''}` };
    }))?.emoji ?? null;
    // 7f. A módrang ikonja (2026-11-30, a tulajdonos kérése: a rangok mellett is az új ikon). A beállított ikon hash-ét a
    // beállítás megjegyzi (lfg_config.modeRoleIcons): amíg a rangon ez van, nem tölti fel újra.
    const modeRoleId = directory?.modes?.[icon.mode]?.modeRoleId;
    const modeRole = modeRoleId ? guild.roles.cache.get(String(modeRoleId)) : null;
    if (modeRole?.setIcon) {
      await step(report, `@${modeRole.name} rang ikonja`, async () => {
        const key = `lfg_config:${guild.id}`;
        const stored = (await getJsonState(key).catch(() => null)) ?? {};
        const roleVersion = stored.modeRoleIconVersions?.[icon.mode] ?? 1;
        if (modeRole.icon && stored.modeRoleIcons?.[icon.mode] === modeRole.icon && roleVersion >= icon.version) {
          return { status: 'exists', detail: 'a rangon már az új ikon van' };
        }
        if (!(guild.features ?? []).includes('ROLE_ICONS')) {
          return { status: 'skipped', detail: 'a rangikonhoz a szervernek legalább 2-es Boost-szint kell' };
        }
        if (!fs.existsSync(icon.file)) return { status: 'skipped', detail: 'nincs meg az ikon képe' };
        const updated = await modeRole.setIcon(fs.readFileSync(icon.file), REASON);
        const hash = updated?.icon ?? modeRole.icon ?? null;
        const fresh = (await getJsonState(key).catch(() => null)) ?? {};
        await setJsonState(key, {
          ...fresh,
          modeRoleIcons: { ...(fresh.modeRoleIcons ?? {}), [icon.mode]: hash },
          modeRoleIconVersions: { ...(fresh.modeRoleIconVersions ?? {}), [icon.mode]: icon.version },
        });
        return { status: 'updated', detail: `a(z) ${icon.label}-ikon a rang mellett` };
      });
    }
    if (!created) continue;
    modeIcons.push({ ...icon, emoji: created });
    // 7e. A csapatkereső hirdetésein is az új ikon
    const markdown = `<:${created.name}:${created.id}>`;
    await step(report, `${icon.label} ikon a csapatkeresőben`, async () => {
      const key = `lfg_config:${guild.id}`;
      const stored = (await getJsonState(key).catch(() => null)) ?? {};
      if (stored.modeEmojis?.[icon.mode] === markdown) return { status: 'exists', detail: markdown };
      await setJsonState(key, { ...stored, modeEmojis: { ...(stored.modeEmojis ?? {}), [icon.mode]: markdown } });
      lfgManager.configCache?.delete?.(guild.id);
      await lfgManager.getConfig(guild.id);
      return { status: 'updated', detail: `a ${icon.label}-hirdetéseken ${markdown}` };
    });
  }

  // 6. A bevezető „Játékmódok” kérdése (a rangválasztó ebből dolgozik): a Rush-opció a ranggal, a csatornával és az ikonnal;
  // a Premier-opció a meglévő Premier-emojit kapja, ha nincs ikonja. Egyetlen írás, csak ha van mit változtatni.
  if (role && text) {
    await step(report, 'Rangválasztó (bevezető „Játékmódok” kérdése)', async () => {
      const onboarding = await rest.get(Routes.guildOnboarding(guild.id));
      const prompts = Array.isArray(onboarding?.prompts) ? onboarding.prompts : [];
      const modes = prompts.find((prompt) => prompt.id === PROMPT_IDS.modes) ?? prompts.find((prompt) => /játékmód|jatekmod/i.test(prompt.title ?? ''));
      if (!modes) return { status: 'skipped', detail: 'nincs „Játékmódok” kérdés a bevezetőben; vedd fel kézzel a @Roham rangot' };
      const changes = [];
      // A törölt (kettőzött) rang opciója kikerül.
      const options = (modes.options ?? []).map(optionForWrite).filter((option) => {
        const stale = option.role_ids.some((id) => removedRoleIds.includes(String(id))) && !option.role_ids.map(String).includes(String(role.id));
        if (stale) changes.push(`a kettőzött „${option.title}” opció törölve`);
        return !stale;
      });
      const rushEmoji = emoji ? { emoji_id: String(emoji.id), emoji_name: emoji.name, emoji_animated: false } : { emoji_id: null, emoji_name: '🏰', emoji_animated: false };
      let rushOption = options.find((option) => option.role_ids.map(String).includes(String(role.id)));
      const added = !rushOption;
      if (added) {
        rushOption = { ...optionForWrite({ title: ROLE_NAME, description: OPTION_DESCRIPTION, role_ids: [role.id], channel_ids: [text.id] }), ...rushEmoji };
        options.push(rushOption);
        changes.push('a Roham felkerült a Játékmódok közé');
      } else {
        if (emoji && rushOption.emoji_id !== String(emoji.id)) {
          Object.assign(rushOption, rushEmoji);
          changes.push('a Roham-opció ikonja a torony lett');
        }
        if (/^\s*rush\s*$/i.test(rushOption.title ?? '')) {
          rushOption.title = ROLE_NAME;
          changes.push('a Rush-opció neve Roham lett');
        }
      }
      // Sorrend (a tulajdonos kérése, 2026-11-30): a Roham közvetlenül a Szárnysegéd után.
      const wingmanRoleId = directory?.modes?.szarnyseged?.modeRoleId;
      const wingmanOption = options.find((item) => wingmanRoleId && item.role_ids.map(String).includes(String(wingmanRoleId)))
        ?? options.find((item) => isWingmanOptionTitle(item.title));
      if (wingmanOption) {
        const target = options.indexOf(wingmanOption) + 1;
        if (options[target] !== rushOption) {
          options.splice(options.indexOf(rushOption), 1);
          options.splice(options.indexOf(wingmanOption) + 1, 0, rushOption);
          changes.push('a Roham a Szárnysegéd után került');
        }
      }
      // A Premier- és a Szárnysegéd-opció ikonja: az új szerver-emoji (7d). A Premier régi szerver-emojija utána törlődik.
      const replaced = [];
      for (const icon of modeIcons) {
        const modeRoleId = directory?.modes?.[icon.mode]?.modeRoleId;
        const option = options.find((item) => modeRoleId && item.role_ids.map(String).includes(String(modeRoleId)))
          ?? options.find((item) => icon.optionTitle.test(item.title ?? ''));
        if (!option || option.emoji_id === String(icon.emoji.id)) continue;
        if (option.emoji_id && icon.deleteOld?.test(option.emoji_name ?? '')) replaced.push(option.emoji_id);
        Object.assign(option, { emoji_id: String(icon.emoji.id), emoji_name: icon.emoji.name, emoji_animated: false });
        changes.push(`a ${icon.label}-opció megkapta az új ikont`);
      }
      if (!changes.length) return { status: 'exists', detail: 'a Roham (a Szárnysegéd után) és a módok új ikonjai szerepelnek a Játékmódok között' };
      const updated = prompts.map((prompt) => (prompt.id === modes.id ? { ...promptForWrite(prompt), options } : promptForWrite(prompt)));
      await rest.put(Routes.guildOnboarding(guild.id), {
        body: {
          prompts: updated,
          default_channel_ids: onboarding.default_channel_ids ?? [],
          enabled: Boolean(onboarding.enabled),
          mode: onboarding.mode ?? 0,
        },
        reason: REASON,
      });
      lfgManager.ranks.invalidate?.(guild.id);
      // A lecserélt régi Premier-emoji törlése (a tulajdonos kérése), ha a szerveré.
      for (const id of replaced) {
        const old = guild.emojis?.cache?.get?.(id);
        if (old?.delete) await old.delete(REASON).then(() => changes.push(`a régi ${old.name} emoji törölve`)).catch(() => {});
      }
      return { status: added ? 'created' : 'updated', detail: changes.join('; ') };
    });
  }

  // A ping-zár és az AutoMod a @Rush rangra is (a többi módrang mintájára); háttérben, nem várunk rá.
  lfgManager.maintainRoleLock?.().catch?.(() => {});
  // A rangválasztó panel (📜┃szabályzat) azonnal frissül (különben 6 óránként néz rá a bevezetőre); csak változáskor küld újat.
  const selfRoles = guild.client?.selfRoles;
  if (selfRoles?.ensurePanel) {
    await step(report, 'Rangválasztó panel (szabályzat)', async () => {
      const result = await selfRoles.ensurePanel();
      if (result?.status === 'unchanged') return { status: 'exists', detail: 'a panel naprakész' };
      if (result?.messageId) return { status: 'updated', detail: 'új panel ment ki a friss ikonokkal' };
      return { status: 'skipped', detail: `a panel most nem frissült (${result?.status ?? 'ismeretlen'})` };
    });
  }
  return { ok: !report.some((item) => item.status === 'failed'), report };
}

module.exports = { setupRushMode, optionForWrite, promptForWrite };

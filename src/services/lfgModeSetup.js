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
//      szintje engedi) és színe, a bevezetőben a Rush-opció emojija, és a Premier-opcióé is (a meglévő Premier-emoji), ha nincs.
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
const PREMIER_EMOJI_NAME = 'premier';
const MODE_KEY = 'rush';
const ROLE_NAME = 'Rush';
// Az ikon pirosa.
const ROLE_COLOR = 0xd8333f;
const CATEGORY_NAME = 'RUSH';
const TEAM_SIZE = 3;
const REASON = 'Rush mód beállítása (/admin rush-beallitas)';
const OPTION_DESCRIPTION = '3v3, tornyok elfoglalása – csapattársat keresek hozzá';
// A keresési csatorna témája: a Rush rang nélküli, ezért nem a Premier „hasonló rangúak” szövege.
const RUSH_TOPIC = 'Írd be: /csapattárs mód: Rush – 3 fős csapat, rang nélkül. A bot kiírja a keresésedet, és szól a Rush-játékosoknak.';

const isRushName = (name) => /\brush\b/i.test(String(name ?? ''));

function cloneOverwrites(channel) {
  return [...(channel?.permissionOverwrites?.cache?.values?.() ?? [])].map((overwrite) => ({
    id: overwrite.id,
    type: overwrite.type,
    allow: overwrite.allow?.bitfield ?? overwrite.allow ?? 0n,
    deny: overwrite.deny?.bitfield ?? overwrite.deny ?? 0n,
  }));
}

function renamePremier(text) {
  return String(text ?? '').replace(/premier/g, 'rush').replace(/Premier/g, 'Rush').replace(/PREMIER/g, 'RUSH');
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

  // 1. Rang
  const role = (await step(report, '@Rush rang', async () => {
    const existing = guild.roles.cache.find((item) => item.name.toLowerCase() === ROLE_NAME.toLowerCase());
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
  const category = (await step(report, 'RUSH kategória', async () => {
    const existing = guild.channels.cache.find((item) => item.type === ChannelType.GuildCategory && isRushName(item.name));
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
      if (premierText.topic && existing.topic === renamePremier(premierText.topic) && existing.setTopic) {
        await existing.setTopic(RUSH_TOPIC, REASON);
        return { status: 'updated', channel: existing, detail: `<#${existing.id}> (a témája a Rush-hoz igazítva)` };
      }
      return { status: 'exists', channel: existing, detail: `<#${existing.id}>` };
    }
    const created = await guild.channels.create({
      name: renamePremier(premierText.name) || 'rush',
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
    const existing = guild.channels.cache.find((item) => item.parentId === category.id && item.type === ChannelType.GuildVoice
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
    await step(report, 'Csapatkereső (/csapattárs mód: Rush)', async () => {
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
  const emoji = (await step(report, 'Rush ikon (szerver-emoji)', async () => {
    const existing = guild.emojis?.cache?.find?.((item) => String(item.name).toLowerCase() === EMOJI_NAME);
    if (existing) return { status: 'exists', emoji: existing, detail: `<:${existing.name}:${existing.id}>` };
    if (!icon) return { status: 'skipped', detail: 'nincs meg az ikon képe' };
    const created = await guild.emojis.create({ attachment: icon, name: EMOJI_NAME, reason: REASON });
    return { status: 'created', emoji: created, detail: `<:${created.name}:${created.id}>` };
  }))?.emoji ?? null;
  const emojiMarkdown = emoji ? `<:${emoji.name}:${emoji.id}>` : null;

  // 7b. A rang ikonja és színe
  if (role) {
    await step(report, '@Rush rang ikonja', async () => {
      if (role.icon) return { status: 'exists', detail: 'a rangnak már van ikonja' };
      if (!(guild.features ?? []).includes('ROLE_ICONS')) {
        return { status: 'skipped', detail: 'a rangikonhoz a szervernek legalább 2-es Boost-szint kell' };
      }
      if (!icon) return { status: 'skipped', detail: 'nincs meg az ikon képe' };
      await role.setIcon(icon, REASON);
      return { status: 'created', detail: 'a bástyatorony a rang mellett' };
    });
    await step(report, '@Rush rang színe', async () => {
      if (Number(role.color) === ROLE_COLOR) return { status: 'exists', detail: '#d8333f' };
      await role.setColor(ROLE_COLOR, REASON);
      return { status: 'updated', detail: '#d8333f (az ikon pirosa)' };
    });
  }

  // 7c. A csapatkereső hirdetésein is a Rush-emoji
  if (emojiMarkdown) {
    await step(report, 'Rush ikon a csapatkeresőben', async () => {
      const key = `lfg_config:${guild.id}`;
      const stored = (await getJsonState(key).catch(() => null)) ?? {};
      if (stored.modeEmojis?.[MODE_KEY] === emojiMarkdown) return { status: 'exists', detail: emojiMarkdown };
      await setJsonState(key, { ...stored, modeEmojis: { ...(stored.modeEmojis ?? {}), [MODE_KEY]: emojiMarkdown } });
      lfgManager.configCache?.delete?.(guild.id);
      await lfgManager.getConfig(guild.id);
      return { status: 'updated', detail: `a hirdetéseken ${emojiMarkdown} a 🏰 helyett` };
    });
  }

  // 7d. A Premier szerver-emoji a bevezető Premier-opciójához: a csapatkereső Premier-ikonja (lfgModes.js) nem a szerver saját
  // emojija (a bevezető csak azt fogadja el), ezért a képéből szerver-emoji készül, ha még nincs.
  const premierEmoji = (await step(report, 'Premier ikon (szerver-emoji)', async () => {
    const sourceId = /<a?:\w+:(\d+)>/.exec(MODES.premier.emoji ?? '')?.[1] ?? null;
    const existing = (sourceId ? guild.emojis?.cache?.get?.(sourceId) : null)
      ?? guild.emojis?.cache?.find?.((item) => String(item.name).toLowerCase() === PREMIER_EMOJI_NAME);
    if (existing) return { status: 'exists', emoji: existing, detail: `<:${existing.name}:${existing.id}>` };
    if (!sourceId) return { status: 'skipped', detail: 'nincs Premier-ikon a csapatkeresőben' };
    const created = await guild.emojis.create({
      attachment: `https://cdn.discordapp.com/emojis/${sourceId}.png?size=128&quality=lossless`,
      name: PREMIER_EMOJI_NAME,
      reason: REASON,
    });
    return { status: 'created', emoji: created, detail: `<:${created.name}:${created.id}> (a csapatkereső Premier-ikonjából)` };
  }))?.emoji ?? null;

  // 6. A bevezető „Játékmódok” kérdése (a rangválasztó ebből dolgozik): a Rush-opció a ranggal, a csatornával és az ikonnal;
  // a Premier-opció a meglévő Premier-emojit kapja, ha nincs ikonja. Egyetlen írás, csak ha van mit változtatni.
  if (role && text) {
    await step(report, 'Rangválasztó (bevezető „Játékmódok” kérdése)', async () => {
      const onboarding = await rest.get(Routes.guildOnboarding(guild.id));
      const prompts = Array.isArray(onboarding?.prompts) ? onboarding.prompts : [];
      const modes = prompts.find((prompt) => prompt.id === PROMPT_IDS.modes) ?? prompts.find((prompt) => /játékmód|jatekmod/i.test(prompt.title ?? ''));
      if (!modes) return { status: 'skipped', detail: 'nincs „Játékmódok” kérdés a bevezetőben; vedd fel kézzel a @Rush rangot' };
      const options = (modes.options ?? []).map(optionForWrite);
      const changes = [];
      const rushEmoji = emoji ? { emoji_id: String(emoji.id), emoji_name: emoji.name, emoji_animated: false } : { emoji_id: null, emoji_name: '🏰', emoji_animated: false };
      const rushOption = options.find((option) => option.role_ids.map(String).includes(role.id));
      if (!rushOption) {
        options.push({ ...optionForWrite({ title: ROLE_NAME, description: OPTION_DESCRIPTION, role_ids: [role.id], channel_ids: [text.id] }), ...rushEmoji });
        changes.push('a Rush felkerült a Játékmódok közé');
      } else if (emoji && rushOption.emoji_id !== String(emoji.id)) {
        Object.assign(rushOption, rushEmoji);
        changes.push('a Rush-opció ikonja a torony lett');
      }
      // A Premier-opció ikonja (ha nincs): a Premier szerver-emoji (7d).
      const premierRoleId = directory?.modes?.premier?.modeRoleId;
      const premierOption = options.find((option) => premierRoleId && option.role_ids.map(String).includes(String(premierRoleId)))
        ?? options.find((option) => /premier/i.test(option.title ?? ''));
      if (premierOption && !premierOption.emoji_id && !premierOption.emoji_name && premierEmoji) {
        Object.assign(premierOption, { emoji_id: String(premierEmoji.id), emoji_name: premierEmoji.name, emoji_animated: Boolean(premierEmoji.animated) });
        changes.push('a Premier-opció megkapta a Premier ikonját');
      }
      if (!changes.length) return { status: 'exists', detail: 'a Rush (és a Premier) ikonnal szerepel a Játékmódok között' };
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
      return { status: rushOption ? 'updated' : 'created', detail: `${changes.join('; ')} (a rangválasztó panel 10 percen belül frissül)` };
    });
  }

  // A ping-zár és az AutoMod a @Rush rangra is (a többi módrang mintájára); háttérben, nem várunk rá.
  lfgManager.maintainRoleLock?.().catch?.(() => {});
  return { ok: !report.some((item) => item.status === 'failed'), report };
}

module.exports = { setupRushMode, optionForWrite, promptForWrite };

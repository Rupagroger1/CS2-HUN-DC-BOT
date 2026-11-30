// A Rush mód egykattintásos beállítása (a tulajdonos kérése, 2026-11-29: „annyi mindent kell csinálni, hogy unom”; a CS2
// Rush 3v3 módja 2026 szeptemberében jelent meg). Az `/admin rush-beallitas` futtatja. Mindent a Premier mintájára hoz létre:
//   1. @Rush rang (a Premier módrang alá, ugyanolyan említhetőséggel);
//   2. RUSH kategória a Szárnysegéd után, a Premier kategória jogaival;
//   3. a kategóriában a keresések csatornája (a Premier csatornájának neve, témája, lassítása és jogai, „premier” helyett „rush”)
//      és a „létrehozás” hangszoba (a Premier lobbijának jogaival);
//   4. a „létrehozás” szobát a szobakezelő 3 fős csapatszobákkal kezeli (app_state, újraindítás után is);
//   5. a csapatkereső beállításába a csatorna és a módrang (lfg_config: channels.rush, modeRoles.rush);
//   6. a bevezető (Onboarding) „Játékmódok” kérdésébe új opció a ranggal és a csatornával – így a rangválasztóban is ott van.
// Megismételhető: ami már megvan, azt nem hozza létre újra (és nem írja át), csak jelenti. Minden lépés eredménye külön sor.
const { ChannelType, Routes } = require('discord.js');
const { getJsonState, setJsonState } = require('../database');
const { PROMPT_IDS } = require('./lfgRanks');

const MODE_KEY = 'rush';
const ROLE_NAME = 'Rush';
const ROLE_COLOR = 0xe5484d;
const CATEGORY_NAME = 'RUSH';
const TEAM_SIZE = 3;
const REASON = 'Rush mód beállítása (/admin rush-beallitas)';
const OPTION_DESCRIPTION = '3v3, tornyok elfoglalása – csapattársat keresek hozzá';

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
    if (existing) return { status: 'exists', channel: existing, detail: `<#${existing.id}>` };
    const created = await guild.channels.create({
      name: renamePremier(premierText.name) || 'rush',
      type: ChannelType.GuildText,
      parent: category.id,
      topic: premierText.topic ? renamePremier(premierText.topic) : undefined,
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

  // 6. A bevezető „Játékmódok” kérdése (a rangválasztó ebből dolgozik)
  if (role && text) {
    await step(report, 'Rangválasztó (bevezető „Játékmódok” kérdése)', async () => {
      const onboarding = await rest.get(Routes.guildOnboarding(guild.id));
      const prompts = Array.isArray(onboarding?.prompts) ? onboarding.prompts : [];
      const modes = prompts.find((prompt) => prompt.id === PROMPT_IDS.modes) ?? prompts.find((prompt) => /játékmód|jatekmod/i.test(prompt.title ?? ''));
      if (!modes) return { status: 'skipped', detail: 'nincs „Játékmódok” kérdés a bevezetőben; vedd fel kézzel a @Rush rangot' };
      if ((modes.options ?? []).some((option) => (option.role_ids ?? []).map(String).includes(role.id))) {
        return { status: 'exists', detail: 'a Rush már szerepel a Játékmódok között' };
      }
      const updated = prompts.map((prompt) => (prompt.id === modes.id
        ? { ...promptForWrite(prompt), options: [...promptForWrite(prompt).options, optionForWrite({
          title: ROLE_NAME,
          description: OPTION_DESCRIPTION,
          role_ids: [role.id],
          channel_ids: [text.id],
          emoji_name: '🏰',
        })] }
        : promptForWrite(prompt)));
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
      return { status: 'created', detail: 'a Rush felkerült a Játékmódok közé (a rangválasztó panel 10 percen belül frissül)' };
    });
  }

  // A ping-zár és az AutoMod a @Rush rangra is (a többi módrang mintájára); háttérben, nem várunk rá.
  lfgManager.maintainRoleLock?.().catch?.(() => {});
  return { ok: !report.some((item) => item.status === 'failed'), report };
}

module.exports = { setupRushMode, optionForWrite, promptForWrite };

// A Discord-szerver új felépítése (a tulajdonos kérése, 2026-12-22): emoji nélküli, egyértelmű csatornanevek, tisztább
// kategóriák, külön hely a ticketeknek, kevesebb csoport a taglistában, rövidebb belépési kérdőív.
//
// - buildPlan: az élő szerverből kiszámolja, mi változna; semmit nem ír. Ami már a terv szerinti, az nem szerepel benne.
// - applyPlan: előbb elmenti a mostani állapotot (app_state), aztán lépésenként végrehajtja a tervet.
// - restoreLayout: visszaállítja az elmentett állapotot.
//
// A játékmódok kategóriái SZÁNDÉKOSAN külön maradnak: a csapatkereső (lfgManager) abból tudja, melyik mód csapatszobájáról
// van szó, hogy egy kategóriában van a mód keresőcsatornájával, és egy kategóriába legfeljebb 50 csatorna fér.
// A csatornák jogai nem változnak: az áthelyezés mindig lockPermissions: false.
const { ChannelType, PermissionFlagsBits, Routes } = require('discord.js');
const { getJsonState, setJsonState } = require('../database');
const { MODES } = require('./lfgModes');
const { PROMPT_IDS } = require('./lfgRanks');
const { promptForWrite } = require('./lfgModeSetup');

const REASON = 'Új szerverfelépítés (/admin csatorna átrendezés)';
const TEXT_TYPES = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum]);
const VOICE_TYPES = new Set([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);
const TICKET_CATEGORY_NAME = 'TICKETEK';

const INFO = 'INFORMÁCIÓK';
const COMMUNITY = 'KÖZÖSSÉG';
const TALK = 'BESZÉLGETÉS';
// A kategóriák mostani és új neve (kisbetűs, emoji nélküli alakban keressük).
const CATEGORY_NAMES = { [INFO]: ['információk'], [COMMUNITY]: ['általános', 'közösség'] };
// A szöveges csatornák helye és sorrendje; a név az emoji nélküli mostani név.
const TEXT_ORDER = {
  [INFO]: ['szabályzat', 'bejelentések', 'cs2-frissítések', 'nyereményjátékok', '1v1-aréna'],
  [COMMUNITY]: ['társalgó', 'klippek-mémek', 'csereajánlatok', 'bot-parancsok'],
};
const SUPPORT_NAME = 'segítség';
const MODE_ORDER = ['premier', 'versengo', 'faceit', 'szarnyseged', 'rush'];
const UNHOISTED_ROLES = new Set(['partner', 'felfüggesztett']);
const PROMPT_CHANGES = new Map([
  [PROMPT_IDS.modes, { title: 'Milyen játékmódok érdekelnek?' }],
  [PROMPT_IDS.premier, { title: 'Mennyi a Premier-pontszámod?' }],
  // Belépéskor egy-egy 18 válaszos lista: a Csatornák és rangok oldalon és a rangválasztóban továbbra is beállítható.
  [PROMPT_IDS.versengo, { title: 'Mi a Versengő rangod?', in_onboarding: false, required: false }],
  [PROMPT_IDS.szarnyseged, { title: 'Mi a Szárnysegéd rangod?', in_onboarding: false, required: false }],
  [PROMPT_IDS.faceit, { title: 'Hányas a Faceit-szinted?' }],
  ['1489338432563056794', { title: 'Kérsz értesítést a CS2-frissítésekről?' }],
  ['1209935436152315976', { title: 'Van Prime státuszod?' }],
]);

const backupKey = (guildId) => `server_layout_backup:${guildId}`;
const ticketCategoryKey = (guildId) => `ticket_category:${guildId}`;

function plainName(name) {
  return String(name ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const allChannels = (guild) => [...guild.channels.cache.values()].filter((channel) => !channel.isThread?.());
const byPosition = (a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0);
const kindOf = (channel) => (channel.type === ChannelType.GuildCategory ? 'category' : VOICE_TYPES.has(channel.type) ? 'voice' : 'text');

async function fetchOnboarding(guild) {
  return guild.client.rest.get(Routes.guildOnboarding(guild.id));
}

// Mi változna. `openTicketChannelIds`: a nyitott ticketek csatornái.
async function buildPlan({ guild, lfgManager, tempVoice, ticketManager, openTicketChannelIds = [] }) {
  const channels = allChannels(guild);
  const categories = channels.filter((channel) => channel.type === ChannelType.GuildCategory).sort(byPosition);
  const missing = [];
  // Csatornaazonosító -> { name?, parentId? }: csak a tényleges változás kerül bele.
  const target = new Map();
  const want = (channel, change) => target.set(channel.id, { ...(target.get(channel.id) ?? {}), ...change });
  const layout = new Map(); // kategória-azonosító -> a csatornái a kívánt sorrendben (a többi a végén marad)

  const named = {};
  for (const [name, aliases] of Object.entries(CATEGORY_NAMES)) {
    const category = categories.find((entry) => aliases.includes(plainName(entry.name)));
    if (!category) { missing.push(`kategória: ${name}`); continue; }
    named[name] = category;
    want(category, { name });
    layout.set(category.id, []);
  }
  const ownCategoryIds = new Set(Object.values(named).map((category) => category.id));
  for (const [categoryName, names] of Object.entries(TEXT_ORDER)) {
    const category = named[categoryName];
    if (!category) continue;
    for (const name of names) {
      const channel = channels.find((entry) => TEXT_TYPES.has(entry.type) && ownCategoryIds.has(entry.parentId) && plainName(entry.name) === plainName(name));
      if (!channel) { missing.push(`csatorna: ${name}`); continue; }
      want(channel, { name, parentId: category.id });
      layout.get(category.id).push(channel.id);
    }
  }
  const support = guild.channels.cache.get(ticketManager?.panelChannelId);
  if (support && named[COMMUNITY]) {
    want(support, { name: SUPPORT_NAME, parentId: named[COMMUNITY].id });
    layout.get(named[COMMUNITY].id).push(support.id);
  } else missing.push('a ticketnyitó csatorna');

  // Játékmódok: a kategória marad, a keresőcsatorna és a „létrehozás” szoba kap egyértelmű nevet.
  const configs = tempVoice?.getConfigs?.() ?? [];
  const modeCategories = [];
  for (const key of MODE_ORDER) {
    // eslint-disable-next-line no-await-in-loop
    const text = guild.channels.cache.get(await lfgManager.channelIdFor(guild.id, key) ?? '');
    if (!text?.parentId) { missing.push(`játékmód: ${MODES[key].label}`); continue; }
    modeCategories.push(text.parentId);
    want(text, { name: `${MODES[key].label.toLocaleLowerCase('hu-HU')}-kereső` });
    layout.set(text.parentId, [text.id]);
    const lobby = configs.map((config) => guild.channels.cache.get(config.lobbyChannelId)).find((channel) => channel?.parentId === text.parentId);
    if (!lobby) { missing.push(`„létrehozás” szoba: ${MODES[key].label}`); continue; }
    want(lobby, { name: `+ Új ${MODES[key].label} szoba` });
    layout.get(text.parentId).push(lobby.id);
  }

  // Beszélgetés: a közös „létrehozás” szoba kategóriája, ide kerül az AFK is.
  const talkConfig = configs.find((config) => plainName(config.namePrefix) === 'társalgó');
  const talkLobby = guild.channels.cache.get(talkConfig?.lobbyChannelId ?? '');
  const talkCategory = guild.channels.cache.get(talkLobby?.parentId ?? '');
  const removeCategories = [];
  if (talkCategory) {
    want(talkCategory, { name: TALK });
    want(talkLobby, { name: '+ Új beszélgetőszoba' });
    layout.set(talkCategory.id, [talkLobby.id]);
    const afk = guild.channels.cache.get(guild.afkChannelId ?? '');
    if (afk && afk.parentId !== talkCategory.id) {
      want(afk, { parentId: talkCategory.id });
      const old = guild.channels.cache.get(afk.parentId ?? '');
      if (old && plainName(old.name) === 'away from keyboard' && channels.filter((entry) => entry.parentId === old.id).length === 1) removeCategories.push(old.id);
    }
  } else missing.push('a beszélgetős „létrehozás” szoba');

  // Ticketek külön, rejtett kategóriában.
  const savedTicketCategory = await getJsonState(ticketCategoryKey(guild.id));
  const ticketCategory = guild.channels.cache.get(savedTicketCategory?.categoryId ?? '') ?? null;
  const tickets = openTicketChannelIds.map((id) => guild.channels.cache.get(id)).filter((channel) => channel && (!ticketCategory || channel.parentId !== ticketCategory.id));

  const changes = [];
  for (const [id, change] of target) {
    const channel = guild.channels.cache.get(id);
    const entry = { id, kind: kindOf(channel), oldName: channel.name };
    if (change.name && change.name !== channel.name) entry.name = change.name;
    if (change.parentId && change.parentId !== channel.parentId) entry.parentId = change.parentId;
    if (entry.name || entry.parentId) changes.push(entry);
  }

  // Kategóriák sorrendje: ami nincs a tervben (pl. az admin részleg), az elöl marad, ahogy most van.
  const planned = [named[INFO]?.id, named[COMMUNITY]?.id, ...modeCategories, talkCategory?.id].filter(Boolean);
  const categoryOrder = [
    ...categories.filter((entry) => !planned.includes(entry.id) && !removeCategories.includes(entry.id)).map((entry) => entry.id),
    ...planned,
  ];

  const roles = [...guild.roles.cache.values()]
    .filter((role) => role.hoist && !role.managed && UNHOISTED_ROLES.has(plainName(role.name)))
    .map((role) => ({ id: role.id, name: role.name }));

  const onboarding = await fetchOnboarding(guild).catch(() => null);
  if (!onboarding) missing.push('a belépési kérdések (nem olvashatók)');
  const prompts = (onboarding?.prompts ?? []).flatMap((prompt) => {
    const change = PROMPT_CHANGES.get(String(prompt.id));
    if (!change || Object.entries(change).every(([key, value]) => prompt[key] === value)) return [];
    return [{ id: String(prompt.id), oldTitle: prompt.title, title: change.title, leavesOnboarding: change.in_onboarding === false && prompt.in_onboarding !== false }];
  });

  const plan = {
    changes, layout, categoryOrder, removeCategories, roles, prompts, missing,
    createTicketCategory: !ticketCategory,
    ticketCategoryId: ticketCategory?.id ?? null,
    ticketChannelIds: tickets.map((channel) => channel.id),
  };
  plan.positions = desiredPositions(guild, plan);
  plan.reorder = !sameOrder(guild, plan.positions);
  plan.empty = !changes.length && !roles.length && !prompts.length && !plan.createTicketCategory && !tickets.length && !removeCategories.length && !plan.reorder;
  return plan;
}

// A teljes kívánt sorrend: { id, position } típusonként (a Discord külön számolja a kategóriákat, a szöveges és a hangcsatornákat).
function desiredPositions(guild, plan, ticketCategoryId = plan.ticketCategoryId) {
  const channels = allChannels(guild).sort(byPosition);
  const parentOf = new Map(channels.map((channel) => [channel.id, channel.parentId ?? null]));
  for (const change of plan.changes) if (change.parentId) parentOf.set(change.id, change.parentId);
  const order = [...plan.categoryOrder.filter((id) => id !== ticketCategoryId)];
  if (ticketCategoryId) {
    // A ticketek az INFORMÁCIÓK fölé: akinek nyitott ticketje van, az legfelül látja.
    const first = order.findIndex((id) => plan.layout.has(id));
    order.splice(first < 0 ? order.length : first, 0, ticketCategoryId);
  }
  const result = order.map((id, position) => ({ id, position, kind: 'category' }));
  const counters = { text: 0, voice: 0 };
  for (const categoryId of [null, ...order]) {
    const listed = plan.layout.get(categoryId) ?? [];
    const children = channels.filter((channel) => channel.type !== ChannelType.GuildCategory && parentOf.get(channel.id) === categoryId);
    const rank = (channel) => (listed.includes(channel.id) ? listed.indexOf(channel.id) : listed.length);
    // A listán nem szereplő csatornák a mostani sorrendjükben a kategória végén maradnak.
    for (const channel of [...children].sort((a, b) => rank(a) - rank(b) || byPosition(a, b))) {
      const kind = kindOf(channel);
      result.push({ id: channel.id, position: counters[kind], kind });
      counters[kind] += 1;
    }
  }
  return result;
}

// Csak a látható sorrend számít (a kategóriákon belüli és a kategóriák közti), a pontos számok nem.
function sameOrder(guild, positions) {
  const groups = new Map();
  for (const { id, kind } of positions) {
    const channel = guild.channels.cache.get(id);
    if (!channel) return false;
    const key = kind === 'category' ? 'category' : `${kind}:${channel.parentId ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), channel]);
  }
  return [...groups.values()].every((list) => list.every((channel, index) => !index || byPosition(list[index - 1], channel) <= 0));
}

function serializeOverwrites(channel) {
  return [...(channel.permissionOverwrites?.cache?.values?.() ?? [])].map((overwrite) => ({
    id: overwrite.id, type: overwrite.type, allow: String(overwrite.allow.bitfield), deny: String(overwrite.deny.bitfield),
  }));
}

async function createBackup(guild, plan, ticketManager) {
  const onboarding = plan.prompts.length ? await fetchOnboarding(guild) : null;
  return {
    savedAt: Date.now(),
    channels: allChannels(guild).map((channel) => ({ id: channel.id, name: channel.name, parentId: channel.parentId ?? null, position: channel.rawPosition ?? 0 })),
    removed: plan.removeCategories.map((id) => {
      const category = guild.channels.cache.get(id);
      return { id, name: category.name, position: category.rawPosition ?? 0, overwrites: serializeOverwrites(category) };
    }),
    roles: plan.roles.map((role) => role.id),
    prompts: (onboarding?.prompts ?? []).filter((prompt) => PROMPT_CHANGES.has(String(prompt.id)))
      .map((prompt) => ({ id: String(prompt.id), title: prompt.title, in_onboarding: Boolean(prompt.in_onboarding), required: Boolean(prompt.required) })),
    ticketCategoryId: ticketManager?.categoryId ?? null,
  };
}

async function writePrompts(guild, changesById) {
  const onboarding = await fetchOnboarding(guild);
  await guild.client.rest.put(Routes.guildOnboarding(guild.id), {
    body: {
      prompts: (onboarding.prompts ?? []).map((prompt) => ({ ...promptForWrite(prompt), ...(changesById.get(String(prompt.id)) ?? {}) })),
      default_channel_ids: onboarding.default_channel_ids ?? [],
      enabled: Boolean(onboarding.enabled),
      mode: onboarding.mode ?? 0,
    },
    reason: REASON,
  });
}

function createSteps() {
  const failures = [];
  let done = 0;
  const step = async (label, task) => {
    try {
      const value = await task();
      done += 1;
      return value;
    } catch (error) {
      failures.push(`${label}: ${error?.message ?? error}`);
      return null;
    }
  };
  return { step, failures, count: () => done };
}

/* eslint-disable no-await-in-loop */
async function applyPlan({ guild, plan, ticketManager, lfgManager }) {
  // Az első mentés marad érvényben: egy megismételt alkalmazás nem írhatja felül az eredeti állapotot.
  if (!await getJsonState(backupKey(guild.id))) await setJsonState(backupKey(guild.id), await createBackup(guild, plan, ticketManager));
  const { step, failures, count } = createSteps();

  let ticketCategoryId = plan.ticketCategoryId;
  if (plan.createTicketCategory) {
    const created = await step(`„${TICKET_CATEGORY_NAME}” kategória`, async () => {
      const category = await guild.channels.create({
        name: TICKET_CATEGORY_NAME,
        type: ChannelType.GuildCategory,
        permissionOverwrites: [{ id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] }],
        reason: REASON,
      });
      await setJsonState(ticketCategoryKey(guild.id), { categoryId: category.id });
      return category;
    });
    ticketCategoryId = created?.id ?? null;
  }
  if (ticketCategoryId) {
    if (ticketManager) ticketManager.categoryId = ticketCategoryId;
    for (const id of plan.ticketChannelIds) {
      const channel = guild.channels.cache.get(id);
      if (channel) await step(`#${channel.name} áthelyezése`, () => channel.edit({ parent: ticketCategoryId, lockPermissions: false, reason: REASON }));
    }
  }
  for (const change of plan.changes) {
    const channel = guild.channels.cache.get(change.id);
    if (!channel) continue;
    await step(change.oldName, () => channel.edit({
      ...(change.name ? { name: change.name } : {}),
      ...(change.parentId ? { parent: change.parentId, lockPermissions: false } : {}),
      reason: REASON,
    }));
  }
  for (const id of plan.removeCategories) {
    const category = guild.channels.cache.get(id);
    // Csak akkor törlődik, ha tényleg kiürült.
    if (category && !allChannels(guild).some((channel) => channel.parentId === id)) await step(`„${category.name}” törlése`, () => category.delete(REASON));
  }
  await step('sorrend', () => guild.channels.setPositions(desiredPositions(guild, plan, ticketCategoryId)
    .filter(({ id }) => guild.channels.cache.has(id)).map(({ id, position }) => ({ channel: id, position }))));
  for (const { id, name } of plan.roles) await step(`${name} rang`, () => guild.roles.cache.get(id).setHoist(false, REASON));
  if (plan.prompts.length) {
    await step('belépési kérdések', () => writePrompts(guild, new Map(plan.prompts.map(({ id }) => [id, PROMPT_CHANGES.get(id)]))));
    lfgManager?.ranks?.invalidate?.(guild.id);
  }
  return { done: count(), failures };
}

async function restoreLayout({ guild, ticketManager, lfgManager }) {
  const backup = await getJsonState(backupKey(guild.id));
  if (!backup) return null;
  const { step, failures, count } = createSteps();
  const recreated = new Map();
  for (const category of backup.removed) {
    if (guild.channels.cache.has(category.id)) continue;
    const created = await step(`„${category.name}” kategória`, () => guild.channels.create({
      name: category.name,
      type: ChannelType.GuildCategory,
      permissionOverwrites: category.overwrites.map((overwrite) => ({ ...overwrite, allow: BigInt(overwrite.allow), deny: BigInt(overwrite.deny) })),
      reason: REASON,
    }));
    if (created) recreated.set(category.id, created.id);
  }
  const mapped = (id) => recreated.get(id) ?? id;
  if (recreated.size) {
    // Az újra létrehozott kategória új azonosítót kap: a mentés is erre mutat, hogy egy megismételt futás ne hozzon létre másikat.
    for (const entry of backup.removed) entry.id = mapped(entry.id);
    for (const entry of backup.channels) { entry.id = mapped(entry.id); entry.parentId = mapped(entry.parentId); }
    await setJsonState(backupKey(guild.id), backup);
  }
  for (const saved of backup.channels) {
    const channel = guild.channels.cache.get(saved.id);
    if (!channel) continue; // közben megszűnt (pl. ideiglenes hangszoba, lezárt ticket)
    const parentId = mapped(saved.parentId);
    const edit = {
      ...(channel.name !== saved.name ? { name: saved.name } : {}),
      ...((channel.parentId ?? null) !== parentId ? { parent: parentId, lockPermissions: false } : {}),
    };
    if (Object.keys(edit).length) await step(saved.name, () => channel.edit({ ...edit, reason: REASON }));
  }
  // A mentés óta nyílt ticketek vissza a régi helyükre, hogy az új kategória törölhető legyen.
  const ticketCategory = guild.channels.cache.get((await getJsonState(ticketCategoryKey(guild.id)))?.categoryId ?? '');
  if (ticketCategory) {
    for (const channel of allChannels(guild).filter((entry) => entry.parentId === ticketCategory.id)) {
      await step(`#${channel.name}`, () => channel.edit({ parent: backup.ticketCategoryId, lockPermissions: false, reason: REASON }));
    }
    if (!allChannels(guild).some((channel) => channel.parentId === ticketCategory.id)) await step('ticketkategória', () => ticketCategory.delete(REASON));
  }
  await step('sorrend', () => guild.channels.setPositions(backup.channels.map(({ id, position }) => ({ channel: mapped(id), position })).filter(({ channel }) => guild.channels.cache.has(channel))));
  for (const id of backup.roles) if (guild.roles.cache.has(id)) await step('taglista', () => guild.roles.cache.get(id).setHoist(true, REASON));
  if (backup.prompts.length) {
    await step('belépési kérdések', () => writePrompts(guild, new Map(backup.prompts.map(({ id, ...prompt }) => [id, prompt]))));
    lfgManager?.ranks?.invalidate?.(guild.id);
  }
  if (!failures.length) {
    // Hiba esetén a mentés megmarad, a visszaállítás újra futtatható.
    if (ticketManager) ticketManager.categoryId = backup.ticketCategoryId;
    await setJsonState(ticketCategoryKey(guild.id), null);
    await setJsonState(backupKey(guild.id), null);
  }
  return { done: count(), failures };
}
/* eslint-enable no-await-in-loop */

const getBackup = (guildId) => getJsonState(backupKey(guildId));

module.exports = { applyPlan, buildPlan, getBackup, restoreLayout, ticketCategoryKey };

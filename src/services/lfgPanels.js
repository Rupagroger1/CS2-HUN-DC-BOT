// Gombos csapatkereső (a tulajdonos kérése, 2026-12-26, próbaüzem): minden játékmód szobájának alján állandó kártya van két
// gombbal, a „➕ létrehozás” hangszobák pedig el vannak rejtve.
//   • „Társat keresek”: ugyanaz, mint a /csapattárs mód:… (az űrlap nyílik meg);
//   • „Csak hangszoba kell”: keresés nélkül nyit egy csapatszobát (aki a barátaival jön, a ➕ szoba helyett ezt használja).
// Bekapcsolva az azonnali kereséshez rögtön hangszoba nyílik (LfgManager.openSearchRoom), nem csak a csapat összeállásakor.
//
// Ki- és bekapcsolás: /admin csatorna csapatkereso (főadmin). Kikapcsoláskor a ➕ szobák az eredeti jogaikkal jönnek vissza, a
// kártyák törlődnek. Semmit nem töröl, amit nem maga hozott létre.
//
// Az állapot az app_state `lfg_buttons:<szerver>` kulcsán van:
//   { enabled, version, panels: { mód: { channelId, messageId } }, hidden: { szobaazonosító: [az eredeti jogok] } }
const path = require('path');
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  TextDisplayBuilder,
} = require('discord.js');
const { getJsonState, setJsonState } = require('../database');
const { MODES, PREFIX } = require('./lfgModes');
const { withIcon } = require('./lfgIcons');

// Ha a kártya kinézete változik, ez nő: induláskor a bot újra kirakja a kártyákat.
// 2: 2026-12-29, mozgó banner a mód felállásával és saját ikonok a gombokon. 3: 2027-01-01, a banneren csak a mód neve áll.
const PANEL_VERSION = 3;
// A módok mozgó bannerei (scripts/render-lfg-panels.js).
const BANNER_DIR = path.join(__dirname, '..', 'assets', 'lfg');
const BANNER_FILE = 'csapatkereso.gif';
// Az első indulásnál a kártya legfeljebb ennyit vár a gombok ikonjainak feltöltésére.
const ICONS_WAIT_MS = 20 * 1000;
const SEEK_ACTION = 'seek';
const VOICE_ACTION = 'voiceonly';
const REASON = 'Gombos csapatkereső (/admin csatorna csapatkereso)';

// A kártya a szoba alján marad: beszélgetés közben nem ugrál, a szünetben kerül újra alulra. Kevés új üzenetnél hosszabb, többnél
// rövidebb csendet vár; élénk beszélgetésnél (BUSY_MESSAGES) a csendet nem várja meg. Két kirakás között legalább MIN_GAP_MS telik el.
const FEW_QUIET_MS = 45 * 1000;
const SOME_MESSAGES = 4;
const SOME_QUIET_MS = 5 * 1000;
const BUSY_MESSAGES = 10;
const MIN_GAP_MS = 20 * 1000;

// A „Csak hangszoba kell” szobája ennyi ideig várja az első belépőt (a tulajdonos kérése, 2026-12-29: 5 helyett 1 perc).
const VOICE_ONLY_HOLD_MS = 60 * 1000;
const VOICE_ONLY_COOLDOWN_MS = 30 * 1000;

const ROOM_PANEL_HINT = 'A szoba csevegőjében megszabhatod, ki léphet be.';

const HIDE_BITS = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.Connect;

function logError(scope, error) {
  console.error(`Csapatkereső-gombok: ${scope}: ${error?.message ?? error}`);
}

function buildPanel(modeKey) {
  const mode = MODES[modeKey];
  const container = new ContainerBuilder().setAccentColor(mode.color);
  container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
    new MediaGalleryItemBuilder().setURL(`attachment://${BANNER_FILE}`).setDescription(`${mode.label} csapatkereső`),
  ));
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent([
    '**Társat keresek:** kiírom a keresésed, és nyitok hozzá hangszobát.',
    '**Csak hangszoba kell:** ha már megvan a csapatod.',
  ].join('\n')));
  container.addActionRowComponents(new ActionRowBuilder().addComponents(
    withIcon(new ButtonBuilder().setCustomId(`${PREFIX}${SEEK_ACTION}:${modeKey}`).setLabel('Társat keresek').setStyle(ButtonStyle.Success), 'search'),
    withIcon(new ButtonBuilder().setCustomId(`${PREFIX}${VOICE_ACTION}:${modeKey}`).setLabel('Csak hangszoba kell').setStyle(ButtonStyle.Secondary), 'voice'),
  ));
  return {
    components: [container],
    files: [new AttachmentBuilder(path.join(BANNER_DIR, `panel-${modeKey}.gif`), { name: BANNER_FILE })],
    flags: MessageFlags.IsComponentsV2,
  };
}

// A bot saját kártyája-e az üzenet (a kirakás eseménye megelőzheti az azonosítója elmentését).
function isPanelMessage(message) {
  if (!message?.author?.bot) return false;
  return JSON.stringify(message.components ?? []).includes(`${PREFIX}${SEEK_ACTION}:`);
}

function roomLinkRow(room) {
  return new ActionRowBuilder().addComponents(
    withIcon(new ButtonBuilder().setLabel('Belépés a hangszobába').setStyle(ButtonStyle.Link)
      .setURL(`https://discord.com/channels/${room.guild?.id ?? room.guildId}/${room.id}`), 'voice'),
  );
}

function serializeOverwrites(channel) {
  return [...(channel.permissionOverwrites?.cache?.values?.() ?? [])].map((overwrite) => ({
    id: String(overwrite.id),
    type: Number(overwrite.type),
    allow: String(overwrite.allow?.bitfield ?? 0n),
    deny: String(overwrite.deny?.bitfield ?? 0n),
  }));
}

const toOverwrites = (list) => list.map((item) => ({ id: item.id, type: item.type, allow: BigInt(item.allow), deny: BigInt(item.deny) }));

// Az eredeti jogokból a rejtett változat: a @everyone nem látja és nem lép be, és más sem kap erre külön engedélyt.
function hiddenOverwrites(list, everyoneId, botId = null) {
  const result = toOverwrites(list).map((item) => ({ ...item, allow: item.allow & ~HIDE_BITS }));
  const everyone = result.find((item) => item.id === everyoneId);
  if (everyone) everyone.deny |= HIDE_BITS;
  else result.push({ id: everyoneId, type: OverwriteType.Role, allow: 0n, deny: HIDE_BITS });
  // A botnak látnia kell a szobát: ha nem látná, a szobakezelő töröltnek venné, és a beállítását is eldobná.
  if (botId) {
    const bot = result.find((item) => item.id === botId);
    if (bot) { bot.allow |= HIDE_BITS; bot.deny &= ~HIDE_BITS; } else result.push({ id: botId, type: OverwriteType.Member, allow: HIDE_BITS, deny: 0n });
  }
  return result;
}

class LfgPanels {
  constructor(manager, { quietMs = {}, minGapMs = MIN_GAP_MS } = {}) {
    this.manager = manager;
    this.quietMs = { few: FEW_QUIET_MS, some: SOME_QUIET_MS, ...quietMs };
    this.minGapMs = minGapMs;
    this.guildId = null;
    this.state = { enabled: false, version: PANEL_VERSION, panels: {}, hidden: {} };
    this.pending = new Map(); // mód -> { count, timer }
    this.lastPosted = new Map(); // mód -> mikor került ki utoljára
    this.voiceCooldowns = new Map(); // tagazonosító -> az utolsó „Csak hangszoba kell” ideje
    this.queue = Promise.resolve();
    this.stopped = false;
  }

  get tempVoice() {
    return this.manager.client.tempVoiceManager ?? null;
  }

  isEnabled(guildId) {
    return this.state.enabled === true && this.guildId === guildId;
  }

  // Egyszerre egy művelet nyúl a kártyákhoz és az állapothoz (a kapcsoló és az újra kirakás ne keresztezze egymást).
  exclusive(task) {
    const next = this.queue.then(task);
    this.queue = next.catch(() => {});
    return next;
  }

  async save() {
    await setJsonState(`lfg_buttons:${this.guildId}`, this.state);
  }

  // --- Életciklus ---

  async init(guild) {
    if (!guild) return;
    this.stopped = false;
    const stored = await getJsonState(`lfg_buttons:${guild.id}`);
    this.guildId = guild.id;
    this.state = {
      enabled: stored?.enabled === true,
      version: Number(stored?.version ?? 0),
      panels: { ...(stored?.panels ?? {}) },
      hidden: { ...(stored?.hidden ?? {}) },
    };
    if (!this.state.enabled) return;
    const outdated = this.state.version !== PANEL_VERSION;
    // Ami a leállás alatt került a kártya alá (vagy ha a kártya eltűnt), az itt derül ki.
    for (const [modeKey, panel] of Object.entries(this.state.panels)) {
      const channel = guild.channels.cache.get(panel.channelId);
      if (channel && (outdated || channel.lastMessageId !== panel.messageId)) this.schedule(modeKey, 0);
    }
  }

  stop() {
    this.stopped = true;
    for (const item of this.pending.values()) clearTimeout(item.timer);
    this.pending.clear();
  }

  // --- A kártya a szoba alján ---

  modeOfChannel(channelId) {
    return Object.keys(this.state.panels).find((modeKey) => this.state.panels[modeKey].channelId === channelId) ?? null;
  }

  handleMessage(message) {
    if (!this.isEnabled(message?.guildId ?? message?.guild?.id)) return;
    const modeKey = this.modeOfChannel(message.channelId ?? message.channel?.id);
    if (!modeKey || isPanelMessage(message)) return;
    const count = (this.pending.get(modeKey)?.count ?? 0) + 1;
    const quiet = count >= BUSY_MESSAGES ? 0 : count >= SOME_MESSAGES ? this.quietMs.some : this.quietMs.few;
    this.schedule(modeKey, quiet, count);
  }

  // Ha valaki kézzel törli a kártyát, visszakerül. (A saját cserénél az állapotban már az új azonosító van.)
  handleMessageDelete(message) {
    if (!this.isEnabled(message?.guildId ?? message?.guild?.id)) return;
    const modeKey = Object.keys(this.state.panels).find((key) => this.state.panels[key].messageId === message.id);
    if (modeKey) this.schedule(modeKey, this.quietMs.some);
  }

  schedule(modeKey, quietMs, count = 1) {
    if (this.stopped) return;
    clearTimeout(this.pending.get(modeKey)?.timer);
    const gap = (this.lastPosted.get(modeKey) ?? 0) + this.minGapMs - Date.now();
    const timer = setTimeout(() => {
      this.pending.delete(modeKey);
      this.exclusive(async () => {
        if (this.stopped || !this.state.enabled) return;
        await this.post(modeKey);
      }).catch((error) => logError(`a kártya kirakása sikertelen (${modeKey})`, error));
    }, Math.max(0, quietMs, gap));
    timer.unref?.();
    this.pending.set(modeKey, { count, timer });
  }

  // A kártya kirakása a szoba aljára; a régi csak a sikeres kirakás után törlődik, így a gomb sosem hiányzik.
  async post(modeKey) {
    const guild = this.manager.client.guilds.cache.get(this.guildId);
    const channel = guild ? await this.manager.resolveModeChannel(guild, modeKey) : null;
    if (!channel) throw new Error('a mód szobája nem található');
    await Promise.race([this.manager.iconsReady, new Promise((resolve) => { setTimeout(resolve, ICONS_WAIT_MS).unref?.(); })]);
    const payload = buildPanel(modeKey);
    const message = await channel.send({
      ...payload,
      flags: payload.flags | MessageFlags.SuppressNotifications,
      allowedMentions: { parse: [] },
    });
    this.lastPosted.set(modeKey, Date.now());
    const previous = this.state.panels[modeKey];
    this.state.panels[modeKey] = { channelId: channel.id, messageId: message.id };
    this.state.version = PANEL_VERSION;
    try {
      await this.save();
    } catch (error) {
      // El nem mentett kártya újraindítás után árván maradna: inkább a régi marad.
      if (previous) this.state.panels[modeKey] = previous;
      else delete this.state.panels[modeKey];
      await message.delete().catch(() => {});
      throw error;
    }
    if (previous) await this.removeMessage(guild, previous);
    return channel;
  }

  async removeMessage(guild, panel) {
    const channel = guild.channels.cache.get(panel.channelId) ?? null;
    if (!channel?.messages) return true;
    return channel.messages.delete(panel.messageId).then(() => true).catch((error) => Number(error?.code) === 10008);
  }

  // --- Ki- és bekapcsolás ---

  // Visszaad: { ok, report: [{ label, status, detail }] } (a státuszok, mint a Roham-beállításnál).
  setEnabled(guild, enabled) {
    return this.exclusive(() => (enabled ? this.enable(guild) : this.disable(guild)));
  }

  async enable(guild) {
    this.guildId = guild.id;
    this.state.enabled = true;
    const report = [];
    for (const [modeKey, mode] of Object.entries(MODES)) {
      const channel = await this.manager.resolveModeChannel(guild, modeKey);
      const lobbyId = channel ? this.tempVoice?.teamLobbyOf?.(channel.parentId) ?? null : null;
      const lobby = lobbyId ? guild.channels.cache.get(lobbyId) ?? null : null;
      if (!channel || !lobby) {
        report.push({ label: mode.label, status: 'failed', detail: channel ? 'a kategóriájában nincs „létrehozás” hangszoba, ezért a gombok sem kerültek ki' : 'a keresések szobája nem található' });
        continue;
      }
      try {
        await this.post(modeKey);
        // Az eredeti jogok a rejtés előtt mentődnek, és ismételt bekapcsoláskor nem íródnak felül a rejtettel.
        if (!this.state.hidden[lobby.id]) {
          this.state.hidden[lobby.id] = serializeOverwrites(lobby);
          await this.save();
        }
        await lobby.permissionOverwrites.set(hiddenOverwrites(this.state.hidden[lobby.id], guild.roles.everyone.id, guild.members?.me?.id ?? null), REASON);
        report.push({ label: mode.label, status: 'updated', detail: `gombok a <#${channel.id}> szobában, a <#${lobby.id}> hangszoba elrejtve` });
      } catch (error) {
        logError(`bekapcsolás (${modeKey})`, error);
        report.push({ label: mode.label, status: 'failed', detail: String(error?.message ?? error).slice(0, 200) });
      }
    }
    await this.save();
    return { ok: report.every((item) => item.status !== 'failed'), report };
  }

  async disable(guild) {
    this.guildId = guild.id;
    this.state.enabled = false;
    for (const item of this.pending.values()) clearTimeout(item.timer);
    this.pending.clear();
    await this.save();
    const report = [];
    // Előbb a ➕ szobák jönnek vissza, utána tűnnek el a gombok, így végig van mód szobát nyitni.
    for (const [lobbyId, original] of Object.entries(this.state.hidden)) {
      const lobby = guild.channels.cache.get(lobbyId) ?? await guild.channels.fetch(lobbyId).catch(() => null);
      if (!lobby) {
        delete this.state.hidden[lobbyId];
        report.push({ label: 'Hangszoba', status: 'skipped', detail: `a(z) ${lobbyId} szoba már nem létezik` });
        continue;
      }
      try {
        // Az azóta törölt rangok és kilépett tagok jogait a Discord nem fogadná el.
        const usable = original.filter((item) => item.type !== OverwriteType.Role || guild.roles.cache.has(item.id));
        await lobby.permissionOverwrites.set(toOverwrites(usable), REASON);
        delete this.state.hidden[lobbyId];
        report.push({ label: 'Hangszoba', status: 'updated', detail: `<#${lobbyId}> újra látszik` });
      } catch (error) {
        logError(`a(z) ${lobbyId} szoba visszaállítása`, error);
        report.push({ label: 'Hangszoba', status: 'failed', detail: `<#${lobbyId}>: ${String(error?.message ?? error).slice(0, 200)}` });
      }
    }
    for (const [modeKey, panel] of Object.entries(this.state.panels)) {
      const removed = await this.removeMessage(guild, panel);
      if (removed) delete this.state.panels[modeKey];
      report.push({ label: `${MODES[modeKey]?.label ?? modeKey} gombjai`, status: removed ? 'updated' : 'failed', detail: removed ? 'levéve' : 'a kártya törlése nem sikerült' });
    }
    await this.save();
    return { ok: report.every((item) => item.status !== 'failed'), report };
  }

  // --- „Csak hangszoba kell” ---

  async openVoiceOnly(interaction, modeKey) {
    const manager = this.manager;
    const { guild, user } = interaction;
    await manager.ackReply(interaction);
    const answer = (content, room = null) => manager.present(interaction, { content, components: room ? [roomLinkRow(room)] : [] });
    if (!MODES[modeKey] || !guild || !this.isEnabled(guild.id)) {
      await answer('Ez a gomb már nem használható.');
      return;
    }
    const member = await manager.memberOf(interaction);
    const blocked = await manager.checkEligibility(member, guild);
    if (blocked) {
      await answer(blocked);
      return;
    }
    const channel = await manager.resolveModeChannel(guild, modeKey);
    const current = manager.ownerVoiceChannel(guild, user.id);
    if (current && channel?.parentId && current.parentId === channel.parentId && this.tempVoice?.isManagedChannel?.(current)) {
      await answer(`Már egy ${MODES[modeKey].label}-hangszobában ülsz: <#${current.id}>`);
      return;
    }
    const now = Date.now();
    const own = this.tempVoice?.teamRoomOf?.(guild, channel?.parentId, user.id) ?? null;
    if (!own) {
      const wait = (this.voiceCooldowns.get(user.id) ?? 0) + VOICE_ONLY_COOLDOWN_MS - now;
      if (wait > 0) {
        await answer(`Most nyitottál hangszobát, ${Math.ceil(wait / 1000)} mp múlva nyithatsz újat.`);
        return;
      }
      for (const [id, at] of this.voiceCooldowns) if (now - at >= VOICE_ONLY_COOLDOWN_MS) this.voiceCooldowns.delete(id);
      this.voiceCooldowns.set(user.id, now);
    }
    const room = own ?? await this.tempVoice?.openTeamRoom?.(guild, channel?.parentId, {
      ownerId: user.id,
      holdMs: VOICE_ONLY_HOLD_MS,
      holdKey: `user:${user.id}`,
    }) ?? null;
    if (!room) {
      this.voiceCooldowns.delete(user.id);
      await answer('A hangszobát most nem sikerült megnyitni. Próbáld újra, és ha ismétlődik, jelezd az adminisztrátoroknak.');
      return;
    }
    const moved = await manager.moveJoinerToRoom(guild, user.id, room);
    if (moved === 'moved' || moved === 'already') await answer(`Átraktalak a hangszobádba: <#${room.id}>\n-# ${ROOM_PANEL_HINT}`, room);
    else await answer(`Kész a hangszobád: <#${room.id}>\n-# Ha 1 percen belül senki nem lép be, törlődik. ${ROOM_PANEL_HINT}`, room);
  }
}

module.exports = { LfgPanels, PANEL_VERSION, ROOM_PANEL_HINT, SEEK_ACTION, VOICE_ACTION, buildPanel, hiddenOverwrites, isPanelMessage, roomLinkRow };

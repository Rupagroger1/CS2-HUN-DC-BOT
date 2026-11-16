// Raid-védelem: tömeges belépés észlelése és a belépők ideiglenes fogva tartása („raid-mód”).
//
// Észlelés: ha rövid időn belül sok tag lép be (alapból 8 belépő 60 másodperc alatt, vagy 5 friss, 30 napnál fiatalabb
// fiók), a bot raid-módba kapcsol. Raid-módban minden új belépő a Felfüggesztett rangot kapja (az alaprang helyett), a
// riasztás megy az adminisztrátorok csatornájába (FőAdmin-említéssel), és a közvetlenül a roham előtt belépők is fogságba kerülnek.
// A fogva tartottak a raid-mód vége után HOLD_MINUTES perccel automatikusan megkapják az alaprangot, hacsak egy admin
// előbb ki nem rúgja / ki nem tiltja őket. A riasztás gombjai: raid-mód vége (mindenki feloldva), meghívások szüneteltetése
// (Discord incidens-művelet), a fogva tartottak kirúgása / kitiltása (megerősítéssel).
//
// Az állapot (raid-mód lejárata, fogva tartottak) az adatbázisban is megvan, így újraindítás után sem szabadul fel senki
// idő előtt, és a leállás alatt belépők sem maradnak védelem nélkül (lásd listMissedJoins).
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  escapeMarkdown,
} = require('discord.js');
const { buildSecurityHoldMessage } = require('./securityNotice');
const { FOADMIN_ROLE_IDS, STAFF_LEVELS, ensureMinimumStaffLevel } = require('./commandAccess');

const MINUTE_MS = 60 * 1000;
const BUTTON_PREFIX = 'raid:';
const COLORS = { alert: 0xef4444, resolved: 0x22c55e, info: 0xf59e0b };

function envInt(name, fallback, min = 0) {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(value) ? Math.max(min, value) : fallback;
}

function envBool(name, fallback) {
  const raw = String(process.env[name] ?? '').trim().toLowerCase();
  if (!raw) return fallback;
  return !['0', 'false', 'off', 'no', 'nem'].includes(raw);
}

const ENABLED = envBool('SECURITY_RAID_ENABLED', true);
const JOINS = envInt('SECURITY_RAID_JOINS', 8, 2);
const WINDOW_MS = envInt('SECURITY_RAID_WINDOW_SECONDS', 60, 10) * 1000;
const YOUNG_JOINS = envInt('SECURITY_RAID_YOUNG_JOINS', 5, 2);
const YOUNG_AGE_MS = envInt('SECURITY_RAID_YOUNG_DAYS', 30, 1) * 24 * 60 * MINUTE_MS;
const MODE_MS = envInt('SECURITY_RAID_MODE_MINUTES', 15, 1) * MINUTE_MS;
const HOLD_MS = envInt('SECURITY_RAID_HOLD_MINUTES', 60, 1) * MINUTE_MS;
const INVITE_PAUSE_MS = envInt('SECURITY_RAID_INVITE_PAUSE_MINUTES', 60, 5) * MINUTE_MS;
const SWEEP_MS = MINUTE_MS;
const FAILURE_ALERT_COOLDOWN_MS = 10 * MINUTE_MS;
const MAX_LISTED = 12;
const PERSIST_DEBOUNCE_MS = 1500;

function formatMinutes(ms) {
  return `${Math.max(1, Math.round(ms / MINUTE_MS))} perc`;
}

class RaidGuard {
  // deps: { guildId, alertChannelId, getState, setState, resolveSuspendedRole, assignApprovedRoles, approvedRoleIds,
  //         onReleased(member), now() }
  constructor(client, deps = {}) {
    this.client = client;
    this.guildId = deps.guildId ?? null;
    this.alertChannelId = deps.alertChannelId ?? null;
    this.ticketChannelId = deps.ticketChannelId ?? null;
    this.getState = deps.getState ?? (async () => null);
    this.setState = deps.setState ?? (async () => {});
    this.resolveSuspendedRole = deps.resolveSuspendedRole ?? (async () => null);
    this.assignApprovedRoles = deps.assignApprovedRoles ?? (async () => ({ ok: true }));
    this.approvedRoleIds = deps.approvedRoleIds ?? [];
    this.onReleased = deps.onReleased ?? (async () => {});
    this.now = deps.now ?? (() => Date.now());

    this.joins = []; // { userId, at, young }
    this.activeUntil = 0;
    this.held = new Map(); // userId -> releaseAt
    this.timer = null;
    this.persistTimer = null;
    this.activating = null;
    this.lastFailureAlertAt = new Map(); // ok -> ideje
    this.lastSeenAt = 0;
    this.previousSeenAt = 0; // az előző futás utolsó élet-jele (a leállás alatt belépők felismeréséhez)
    this.alertMessageId = null;
  }

  // --- Életciklus ---

  async init() {
    if (!ENABLED) return;
    const state = await this.getState(this.stateKey()).catch(() => null);
    if (state) {
      this.activeUntil = Number(state.activeUntil ?? 0);
      this.lastSeenAt = Number(state.lastSeenAt ?? 0);
      this.previousSeenAt = this.lastSeenAt;
      for (const [userId, releaseAt] of Object.entries(state.held ?? {})) this.held.set(userId, Number(releaseAt));
    }
    if (!this.timer) {
      this.timer = setInterval(() => this.sweep().catch(() => {}), SWEEP_MS);
      this.timer.unref?.();
    }
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
  }

  stateKey() {
    return `raid_guard:${this.guildId ?? 'default'}`;
  }

  schedulePersist() {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persist().catch(() => {});
    }, PERSIST_DEBOUNCE_MS);
    this.persistTimer.unref?.();
  }

  async persist() {
    await this.setState(this.stateKey(), {
      activeUntil: this.activeUntil,
      lastSeenAt: this.now(),
      held: Object.fromEntries(this.held),
    });
  }

  // --- Állapot ---

  isRaidMode() {
    return ENABLED && this.now() < this.activeUntil;
  }

  isHeld(userId) {
    return this.held.has(String(userId));
  }

  heldIds() {
    return [...this.held.keys()];
  }

  // A leállás alatt belépők a megjegyzett utolsó élet-jel óta (a hívó a tagok közül szűri őket).
  missedSince() {
    return this.previousSeenAt || 0;
  }

  // --- Észlelés ---

  // Új belépő számolása. Visszaad: { hold } (igaz, ha a belépőt fogva kell tartani).
  async noteJoin(member) {
    if (!ENABLED || !member || member.user?.bot) return { hold: false };
    const now = this.now();
    const createdAt = member.user?.createdTimestamp ?? now;
    this.joins.push({ userId: member.id, at: now, young: now - createdAt < YOUNG_AGE_MS });
    this.joins = this.joins.filter((entry) => now - entry.at <= WINDOW_MS);

    if (this.isRaidMode()) {
      // A roham tart: a raid-mód meghosszabbodik.
      this.activeUntil = Math.max(this.activeUntil, now + MODE_MS);
      this.schedulePersist();
      return { hold: true };
    }

    const total = this.joins.length;
    const young = this.joins.filter((entry) => entry.young).length;
    if (total >= JOINS || young >= YOUNG_JOINS) {
      if (!this.activating) {
        this.activating = this.activate({ total, young }).finally(() => { this.activating = null; });
      }
      await this.activating;
      return { hold: true };
    }
    return { hold: false };
  }

  async activate({ total, young }) {
    const now = this.now();
    this.activeUntil = now + MODE_MS;
    await this.persist().catch(() => {});

    // A roham előtt belépők (a számolt ablakból) utólag fogságba kerülnek.
    const guild = this.client.guilds.cache.get(this.guildId ?? '') ?? this.client.guilds.cache.first?.() ?? null;
    const recent = [];
    for (const entry of this.joins) {
      if (this.held.has(entry.userId)) continue;
      const member = guild?.members.cache.get(entry.userId) ?? await guild?.members.fetch(entry.userId).catch(() => null);
      if (member) recent.push(member);
    }
    const heldNow = [];
    for (const member of recent) {
      const result = await this.holdMember(member, { retroactive: true });
      if (result.ok) heldNow.push(member);
    }
    await this.sendRaidAlert({ total, young, listed: recent });
    return heldNow;
  }

  // --- Fogva tartás ---

  // Az új belépő (vagy utólag a roham előtt belépők) fogságba: Felfüggesztett rang az alaprang helyett.
  async holdMember(member, { retroactive = false } = {}) {
    const guild = member.guild;
    // Már fogva van (pl. a roham észlelésekor utólag fogságba került, majd a saját belépési kezelője is hívja): nincs dupla DM.
    if (this.held.has(member.id)) return { ok: true, already: true };
    const role = await this.resolveSuspendedRole(guild);
    const botMember = guild.members.me;
    let failure = null;
    if (!botMember?.permissions?.has?.(PermissionFlagsBits.ManageRoles)) failure = 'a botnak nincs Szerepkörök kezelése joga';
    else if (!role) failure = 'a Felfüggesztett rang nem található';
    else if (role.position >= botMember.roles.highest.position) failure = 'a Felfüggesztett rang a bot rangja fölött van';
    if (failure) {
      await this.reportFailure(failure, member);
      return { ok: false, reason: failure };
    }

    try {
      if (retroactive) {
        for (const roleId of this.approvedRoleIds) {
          if (member.roles.cache.has(roleId)) await member.roles.remove(roleId, 'Raid-mód: utólagos fogva tartás').catch(() => {});
        }
      }
      if (!member.roles.cache.has(role.id)) await member.roles.add(role, 'Raid-mód: tömeges belépés, a belépők ideiglenes fogva tartása');
    } catch (error) {
      await this.reportFailure(`a rang kiosztása nem sikerült (${error?.message ?? error})`, member);
      return { ok: false, reason: 'role-failed' };
    }

    this.held.set(member.id, this.now() + HOLD_MS);
    this.schedulePersist();
    // Igényes, kártyás tájékoztató (securityNotice.js): miért, mikor oldódik fel magától, ticket gomb.
    await member.send(buildSecurityHoldMessage({
      guild,
      member,
      kind: 'raid',
      releaseAt: this.now() + HOLD_MS,
      ticketChannelId: this.ticketChannelId,
      now: this.now(),
    })).catch(() => {});
    return { ok: true };
  }

  async release(userId, { reason = 'Raid-mód: a fogva tartás lejárt' } = {}) {
    const id = String(userId);
    if (!this.held.has(id)) return { ok: false, reason: 'not-held' };
    const guild = this.client.guilds.cache.get(this.guildId ?? '') ?? this.client.guilds.cache.first?.() ?? null;
    const member = guild ? (guild.members.cache.get(id) ?? await guild.members.fetch(id).catch(() => null)) : null;
    if (!member) {
      this.held.delete(id);
      this.schedulePersist();
      return { ok: false, reason: 'gone' };
    }
    const role = await this.resolveSuspendedRole(guild);
    if (role && member.roles.cache.has(role.id)) {
      const removed = await member.roles.remove(role, reason).then(() => true).catch(() => false);
      if (!removed) return { ok: false, reason: 'remove-failed' };
    }
    await this.assignApprovedRoles(member, { reason: 'Raid-mód vége: alaprang', logger: () => {} }).catch(() => {});
    await this.onReleased(member).catch(() => {});
    this.held.delete(id);
    this.schedulePersist();
    return { ok: true };
  }

  async releaseAll(options = {}) {
    let released = 0;
    for (const userId of this.heldIds()) {
      const result = await this.release(userId, options);
      if (result.ok) released += 1;
    }
    return released;
  }

  async sweep() {
    if (!ENABLED) return;
    const now = this.now();
    this.lastSeenAt = now;
    if (this.activeUntil && now >= this.activeUntil && !this.isRaidMode()) {
      this.activeUntil = 0;
      this.schedulePersist();
      await this.sendNote('Raid-mód vége', `Nem érkezett új roham, a raid-mód lejárt. A fogva tartottak (${this.held.size} fő) a ${formatMinutes(HOLD_MS)}-es várakozás után automatikusan feloldódnak, vagy a gombokkal azonnal lehet dönteni.`, COLORS.info);
    }
    if (!this.isRaidMode()) {
      for (const [userId, releaseAt] of [...this.held]) {
        if (now >= releaseAt) await this.release(userId);
      }
    }
    // Élet-jel: ebből tudjuk, mikor volt utoljára a bot elérhető (a leállás alatt belépők felismerésére).
    this.schedulePersist();
  }

  // --- Riasztások ---

  async resolveAlertChannel() {
    if (!this.alertChannelId) return null;
    const channel = this.client.channels.cache.get(this.alertChannelId) ?? await this.client.channels.fetch(this.alertChannelId).catch(() => null);
    return channel?.isTextBased?.() ? channel : null;
  }

  staffRoles() {
    return [...FOADMIN_ROLE_IDS];
  }

  buildButtons() {
    return [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}off`).setLabel('Raid-mód vége, mindenki feloldva').setEmoji('✅').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}invites`).setLabel(`Meghívások szüneteltetése (${formatMinutes(INVITE_PAUSE_MS)})`).setEmoji('⏸️').setStyle(ButtonStyle.Secondary),
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}kick`).setLabel('Fogvatartottak kirúgása').setEmoji('👢').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}ban`).setLabel('Fogvatartottak kitiltása').setEmoji('🔨').setStyle(ButtonStyle.Danger),
      ),
    ];
  }

  async sendRaidAlert({ total, young, listed }) {
    const channel = await this.resolveAlertChannel();
    if (!channel) return;
    const lines = listed.slice(0, MAX_LISTED).map((member) => {
      const created = member.user?.createdTimestamp;
      return `<@${member.id}>${created ? ` · fiók <t:${Math.floor(created / 1000)}:R>` : ''}`;
    });
    const embed = new EmbedBuilder()
      .setColor(COLORS.alert)
      .setTitle('🚨 Raid-gyanú: tömeges belépés')
      .setDescription([
        `**${total}** belépő ${Math.round(WINDOW_MS / 1000)} másodperc alatt, közülük **${young}** friss (${Math.round(YOUNG_AGE_MS / (24 * 60 * MINUTE_MS))} napnál fiatalabb) fiók.`,
        `A bot **raid-módba** kapcsolt: ${formatMinutes(MODE_MS)}-ig minden új belépő a Felfüggesztett rangot kapja az alaprang helyett, a roham előtt belépők is fogságba kerültek.`,
        `A fogvatartottak ${formatMinutes(HOLD_MS)} múlva automatikusan megkapják az alaprangot, ha addig senki nem dönt.`,
      ].join('\n'))
      .addFields(
        { name: `Belépők (${listed.length})`, value: lines.length ? lines.join('\n') + (listed.length > MAX_LISTED ? `\n… +${listed.length - MAX_LISTED} fő` : '') : 'nincs adat' },
        { name: 'Fogvatartottak', value: `${this.held.size} fő`, inline: true },
        { name: 'Raid-mód vége', value: `<t:${Math.floor(this.activeUntil / 1000)}:R> (a roham alatt meghosszabbodik)`, inline: true },
      )
      .setTimestamp(new Date(this.now()));
    const roles = this.staffRoles();
    const message = await channel.send({
      content: `🚨 **Raid-gyanú** ${roles.map((id) => `<@&${id}>`).join(' ')}`.trim(),
      embeds: [embed],
      components: this.buildButtons(),
      allowedMentions: { parse: [], roles },
    }).catch(() => null);
    this.alertMessageId = message?.id ?? null;
  }

  async sendNote(title, description, color) {
    const channel = await this.resolveAlertChannel();
    if (!channel) return;
    await channel.send({
      embeds: [new EmbedBuilder().setColor(color).setTitle(`🛡️ ${title}`).setDescription(description).setTimestamp(new Date(this.now()))],
      allowedMentions: { parse: [] },
    }).catch(() => {});
  }

  // A karantén nem alkalmazható: ne csak a konzolra kerüljön, hanem az adminisztrátorok is lássák (10 percenként ugyanarról egyszer).
  async reportFailure(reason, member) {
    const now = this.now();
    if (now - (this.lastFailureAlertAt.get(reason) ?? 0) < FAILURE_ALERT_COOLDOWN_MS) return;
    this.lastFailureAlertAt.set(reason, now);
    const channel = await this.resolveAlertChannel();
    if (!channel) {
      console.warn(`Raid-védelem: a fogva tartás nem sikerült (${reason}).`);
      return;
    }
    const roles = this.staffRoles();
    await channel.send({
      content: `⚠️ **A friss tag védelme nem működik** ${roles.map((id) => `<@&${id}>`).join(' ')}`.trim(),
      embeds: [new EmbedBuilder()
        .setColor(COLORS.info)
        .setTitle('Karantén / fogva tartás sikertelen')
        .setDescription(`Ok: ${reason}.\nÉrintett tag: <@${member.id}> (${escapeMarkdown(member.user?.username ?? '?')}). Javítsd a bot jogait / rangsorát, különben az új belépők védelem nélkül maradnak.`)
        .setTimestamp(new Date(now))],
      allowedMentions: { parse: [], roles },
    }).catch(() => {});
  }

  // --- Gombok ---

  isRaidButton(customId) {
    return typeof customId === 'string' && customId.startsWith(BUTTON_PREFIX);
  }

  async handleButton(interaction) {
    const action = interaction.customId.slice(BUTTON_PREFIX.length);
    if (action === 'cancel') {
      await interaction.update({ content: 'Megszakítva.', components: [] }).catch(() => {});
      return;
    }
    const needsAdmin = ['kick', 'ban', 'confirm-kick', 'confirm-ban'].includes(action);
    const allowed = await ensureMinimumStaffLevel(
      interaction,
      needsAdmin ? STAFF_LEVELS.ADMIN : STAFF_LEVELS.PROBAIDOS_ADMIN,
      needsAdmin ? 'Ehhez admin jogosultság kell.' : 'Ehhez a művelethez adminisztrátori jogosultság kell.',
    );
    if (!allowed) return;
    const guild = interaction.guild;
    const moderatorId = interaction.user.id;

    if (action === 'off') {
      this.activeUntil = 0;
      this.schedulePersist();
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
      const released = await this.releaseAll({ reason: `Raid-mód vége (${interaction.user.tag})` });
      await interaction.editReply({ content: `✅ A raid-mód kikapcsolva, ${released} fogvatartott feloldva.` }).catch(() => {});
      await this.markResolved(interaction.message, `✅ Raid-mód vége · ${released} feloldva`, moderatorId);
      return;
    }

    if (action === 'invites') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
      try {
        const until = new Date(this.now() + INVITE_PAUSE_MS);
        await guild.setIncidentActions({
          invitesDisabledUntil: until,
          dmsDisabledUntil: guild.incidentsData?.dmsDisabledUntil ?? null,
        });
        await interaction.editReply({ content: `⏸️ A meghívások szüneteltetve vannak <t:${Math.floor(until.getTime() / 1000)}:R> lejáratig. (A Discord Biztonsági beállítás oldalán korábban is feloldható.)` });
      } catch (error) {
        await interaction.editReply({ content: `A meghívások szüneteltetése nem sikerült (kell a Szerver kezelése jog): ${error?.message ?? error}` }).catch(() => {});
      }
      return;
    }

    const count = this.held.size;
    if (action === 'kick' || action === 'ban') {
      if (!count) {
        await interaction.reply({ content: 'Nincs fogvatartott.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      await interaction.reply({
        content: `Biztosan ${action === 'kick' ? 'kirúgod' : 'kitiltod'} mind a **${count}** fogvatartottat?`,
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}confirm-${action}`).setLabel(action === 'kick' ? 'Igen, kirúgom őket' : 'Igen, kitiltom őket').setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}cancel`).setLabel('Mégse').setStyle(ButtonStyle.Secondary),
        )],
        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
      return;
    }

    if (action === 'confirm-kick' || action === 'confirm-ban') {
      const verb = action === 'confirm-kick' ? 'kick' : 'ban';
      const permission = verb === 'kick' ? PermissionFlagsBits.KickMembers : PermissionFlagsBits.BanMembers;
      if (!interaction.memberPermissions?.has(permission)) {
        await interaction.reply({ content: 'Ehhez nincs meg a szükséges Discord-jogosultságod.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      await interaction.deferUpdate().catch(() => {});
      let done = 0;
      let failed = 0;
      // A tömeges kirúgás / kitiltás adminisztrátori döntés: az anti-nuke ne riasszon a bot saját műveleteire.
      this.client.nukeGuard?.expectBotBulk?.(verb);
      for (const userId of this.heldIds()) {
        const reason = `Raid-mód: ${verb === 'kick' ? 'kirúgva' : 'kitiltva'} (${interaction.user.tag})`;
        this.client.logManager?.noteModeratorAction?.(userId, moderatorId);
        const ok = verb === 'kick'
          ? await guild.members.kick(userId, reason).then(() => true).catch(() => false)
          : await guild.bans.create(userId, { reason, deleteMessageSeconds: 60 * 60 }).then(() => true).catch(() => false);
        if (ok) {
          done += 1;
          this.held.delete(userId);
        } else {
          failed += 1;
        }
      }
      this.schedulePersist();
      await interaction.editReply({ content: `${verb === 'kick' ? '👢 Kirúgva' : '🔨 Kitiltva'}: ${done} fő${failed ? ` (${failed} nem sikerült: rangsor / jog)` : ''}.`, components: [] }).catch(() => {});
    }
  }

  async markResolved(alertMessage, label, moderatorId) {
    const original = alertMessage?.embeds?.[0];
    if (!original) return;
    const embed = EmbedBuilder.from(original)
      .setColor(COLORS.resolved)
      .addFields({ name: 'Adminisztrátori döntés', value: `${label} · <@${moderatorId}> · <t:${Math.floor(this.now() / 1000)}:R>` });
    await alertMessage.edit({ embeds: [embed], components: [], allowedMentions: { parse: [] } }).catch(() => {});
  }
}

module.exports = { RaidGuard, BUTTON_PREFIX };

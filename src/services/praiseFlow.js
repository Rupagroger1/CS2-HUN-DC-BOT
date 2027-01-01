// Dicséretek: a csapatkeresőben összeállt csapat tagjai megdicsérhetik egymást (a tulajdonos kérése, 2026-12-31). Két útja van,
// ugyanazzal a privát panellel: a kész csapat kártyájának „Dicséret” gombja, és a /rep parancs.
//
// A panel három lépés, egyetlen, a helyén frissülő privát üzenetben:
//   1. kit?    – a csapattársak listája (és hogy kit miért nem lehet most);
//   2. miért?  – a csapattárs dicséret-kártyája és a három indok gombja;
//   3. kész    – ugyanaz a kártya az új dicsérettel, és innen a következő csapattárs.
//
// Szabályok: csak dicséret van, mínusz nincs (a gondot a ticket intézi). Csak az adhat, aki az elmúlt 7 napban a csapatkeresőn át
// valóban egy csapatban volt az illetővel; a csapat összeállása (vagy a megbeszélt időpont) után 15 perccel, hogy a meccs előtt ne
// lehessen; ugyanannak 7 naponta egyszer, naponta legfeljebb 5-öt. Az állapot a gombok azonosítójában van, így a panel a bot
// újraindítása után is működik. Tárolás: praiseStore.js, a kép: praiseCard.js.
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  escapeMarkdown,
} = require('discord.js');
const { MODES, PRAISE_WINDOW_MS, PREFIX, STATUS, clip } = require('./lfgModes');
const { dayKey, formatClock } = require('./lfgTime');
const { withIcon } = require('./lfgIcons');
const { REASONS, REASON_KEYS, addPraise, praiseSummary, praisesGivenSince } = require('./praiseStore');
const { renderPraiseCard } = require('./praiseCard');

// Ennyi idővel a csapat összeállása után adható az első dicséret (ennyi idő alatt még a leggyorsabb meccs is elkezdődik).
const MIN_TEAM_AGE_MS = 15 * 60 * 1000;
// Ugyanazt a tagot ennyi időnként lehet újra megdicsérni, és naponta (budapesti idő) legfeljebb ennyi dicséret adható.
const SAME_PERSON_MS = 7 * 24 * 60 * 60 * 1000;
const DAILY_LIMIT = 5;
// Egy Discord-menü legfeljebb 25 elemű; a „most nem” sorokból ennyi látszik.
const MAX_OPTIONS = 25;
const MAX_NOTES = 5;
const CARD_FILE = 'dicseret.png';
const GREEN = 0x2db56e;
const GREY = 0x64748b;
// A /rep-ből nyílt panel: minden csapat számít; a gombról nyílté a keresés azonosítója.
const ALL_TEAMS = 'all';
const ACTIONS = new Set(['praise', 'praisepick', 'praisehome', 'praiseto']);

const PANEL_FLAGS = MessageFlags.Ephemeral | MessageFlags.IsComponentsV2;

const relative = (ms) => `<t:${Math.ceil(ms / 1000)}:R>`;
const bold = (name) => `**${escapeMarkdown(clip(name, 32))}**`;

function text(content) {
  return new TextDisplayBuilder().setContent(content);
}

function dayText(ms, now) {
  const key = dayKey(ms);
  if (key === dayKey(now)) return `ma ${formatClock(ms)}`;
  if (key === dayKey(now - 24 * 60 * 60 * 1000)) return `tegnap ${formatClock(ms)}`;
  return `${key.slice(5).replace('-', '.')}. ${formatClock(ms)}`;
}

// Mikortól adható dicséret: 15 perccel a csapat összeállása (félbehagyott keresésnél a későbbi csatlakozás) és, ha volt, a
// megbeszélt időpont után.
function availableAt(post, userId, mateId) {
  const joined = (id) => Number(post.members.find((member) => member.id === id)?.joinedAt) || post.createdAt;
  const formed = post.status === STATUS.FULL ? post.closedAt : Math.max(joined(userId), joined(mateId));
  const startsAt = post.meta?.whenKind === 'at' ? Number(post.meta.startsAt) || 0 : 0;
  return Math.max(formed, startsAt) + MIN_TEAM_AGE_MS;
}

class PraiseFlow {
  constructor(manager, { render = renderPraiseCard, now = () => Date.now() } = {}) {
    this.manager = manager;
    this.render = render;
    this.now = now;
  }

  handles(action) {
    return ACTIONS.has(action);
  }

  // --- Ki dicsérhető meg ---

  // A tag csapattársai: [{ id, name, post, at, state: 'ready' | 'wait' | 'done', until }], és hogy ma még hány dicséretet adhat.
  // `scope`: egy keresés azonosítója, vagy ALL_TEAMS. `outside`: a tag nem volt tagja ennek a csapatnak; `expired`: régi csapat.
  async overview(guild, userId, scope) {
    const now = this.now();
    const given = await praisesGivenSince(guild.id, userId, now - SAME_PERSON_MS);
    const today = given.filter((praise) => dayKey(praise.createdAt) === dayKey(now)).length;
    const result = { mates: [], left: Math.max(0, DAILY_LIMIT - today), outside: false, expired: false };

    let posts;
    if (scope === ALL_TEAMS) {
      posts = await this.manager.recentTeamsOf(guild.id, userId, now - PRAISE_WINDOW_MS);
    } else {
      const post = await this.manager.getPostIn(guild.id, Number(scope));
      if (!post?.members.some((member) => member.id === userId)) return { ...result, outside: Boolean(post), expired: !post };
      if (post.status === STATUS.OPEN || !post.closedAt || post.closedAt <= now - PRAISE_WINDOW_MS) return { ...result, expired: true };
      posts = [post];
    }

    const lastGiven = new Map();
    for (const praise of given) if (!lastGiven.has(praise.toUserId)) lastGiven.set(praise.toUserId, praise.createdAt);
    const mates = new Map();
    for (const post of posts) {
      for (const member of post.members) {
        if (member.id === userId) continue;
        const at = availableAt(post, userId, member.id);
        const before = mates.get(member.id);
        // Több közös csapatnál az számít, amelyikért már (előbb) adható dicséret; ezek közül a legfrissebb.
        if (before && (before.at <= now || before.at <= at)) continue;
        mates.set(member.id, { id: member.id, name: this.nameOf(guild, member, post), post, at });
      }
    }
    for (const mate of mates.values()) {
      const last = lastGiven.get(mate.id);
      if (last) Object.assign(mate, { state: 'done', until: last + SAME_PERSON_MS });
      else if (mate.at > now) Object.assign(mate, { state: 'wait', until: mate.at });
      else Object.assign(mate, { state: 'ready', until: null });
      result.mates.push(mate);
    }
    return result;
  }

  nameOf(guild, member, post) {
    const saved = member.id === post.ownerId ? (post.meta?.ownerName ?? member.name) : member.name;
    return guild.members?.cache?.get(member.id)?.displayName ?? saved ?? 'Csapattárs';
  }

  // Az adott tag most megdicsérhető-e; ha nem, a magyarázat.
  refusal(overview, mate, name) {
    if (!mate) {
      return `${bold(name)} az elmúlt 7 napban nem volt csapattársad a csapatkeresőben. Azt tudod megdicsérni, akivel a \`/csapattárs\` hirdetésén át kerültél egy csapatba.`;
    }
    if (mate.state === 'done') return `${bold(name)} ezen a héten már kapott tőled dicséretet. Újra: ${relative(mate.until)}.`;
    if (mate.state === 'wait') return `A meccs után dicsérheted meg: ${bold(name)} ${relative(mate.until)} lesz elérhető.`;
    if (overview.left <= 0) return `Ma már kiosztottad mind az ${DAILY_LIMIT} dicséretedet. Holnap újra adhatsz.`;
    return null;
  }

  // --- A panel három nézete ---

  async cardFile(guild, userId, name, added = null) {
    try {
      const member = guild.members?.cache?.get(userId) ?? await guild.members?.fetch?.(userId).catch(() => null);
      const summary = await praiseSummary(guild.id, userId);
      const avatarUrl = member?.user?.displayAvatarURL?.({ size: 256, extension: 'png', forceStatic: true }) ?? null;
      const image = await this.render({ name, avatarUrl, ...summary, added });
      return { summary, file: new AttachmentBuilder(image, { name: CARD_FILE }) };
    } catch (error) {
      // Kép nélkül is működik minden: a számok ilyenkor szövegben vannak.
      console.error(`Dicséret: a kártya nem készült el: ${error?.message ?? error}`);
      return { summary: null, file: null };
    }
  }

  panel({ card = null, name = '', body, rows = [], color = GREEN }) {
    const container = new ContainerBuilder().setAccentColor(color);
    if (card?.file) {
      container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(`attachment://${CARD_FILE}`).setDescription(clip(`${name} dicséretei: ${card.summary.total}`, 100)),
      ));
    }
    container.addTextDisplayComponents(text(body));
    if (rows.length) container.addActionRowComponents(...rows);
    return { components: [container], files: card?.file ? [card.file] : [], attachments: [], flags: MessageFlags.IsComponentsV2 };
  }

  // 1. Kit dicsérsz meg? `own`: a tag saját kártyája felül (/rep).
  async pickView(guild, user, scope, { notice = null, own = false } = {}) {
    const overview = await this.overview(guild, user.id, scope);
    if (overview.outside) {
      return this.panel({ color: GREY, body: '### Ez nem a te csapatod volt\nDicséretet a csapat tagjai adhatnak egymásnak. Akikkel te játszottál mostanában, azokat a `/rep` paranccsal dicsérheted meg.' });
    }
    if (overview.expired) {
      return this.panel({ color: GREY, body: '### Ez a csapat már túl régi\nDicséretet a csapat összeállása után 7 napig lehet adni. Akikkel azóta játszottál, azokat a `/rep` paranccsal dicsérheted meg.' });
    }
    const ready = overview.mates.filter((mate) => mate.state === 'ready');
    const ownName = guild.members?.cache?.get(user.id)?.displayName ?? user.globalName ?? user.username;
    const card = own ? await this.cardFile(guild, user.id, ownName) : null;

    const lines = [];
    if (notice) lines.push(notice);
    const rows = [];
    if (!overview.mates.length) {
      lines.push('### Még nincs kit megdicsérned', 'Ha a `/csapattárs` hirdetésén át összeáll egy csapatod, a meccs után itt dicsérheted meg a társaidat.');
    } else if (!ready.length) {
      lines.push('### Most nincs kit megdicsérned');
    } else if (overview.left <= 0) {
      lines.push('### Mára elfogytak a dicséreteid', `Naponta ${DAILY_LIMIT} dicséretet adhatsz, holnap újra osztogathatsz.`);
    } else {
      lines.push('### Kit dicsérsz meg?', `Válaszd ki a csapattársadat, akivel jó volt játszani. Ma még **${overview.left}** dicséretet adhatsz.`);
      rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId(`${PREFIX}praisepick:${scope}`)
        .setPlaceholder('Válassz csapattársat')
        .addOptions(ready.slice(0, MAX_OPTIONS).map((mate) => ({
          label: clip(mate.name, 100),
          description: `${MODES[mate.post.mode]?.label ?? 'Csapatkereső'} · ${dayText(mate.post.closedAt ?? mate.post.createdAt, this.now())}`,
          value: mate.id,
        })))));
    }
    const notes = [
      ...overview.mates.filter((mate) => mate.state === 'wait').map((mate) => `-# ${bold(mate.name)}: a meccs után, ${relative(mate.until)}`),
      ...overview.mates.filter((mate) => mate.state === 'done').map((mate) => `-# ${bold(mate.name)}: már megdicsérted, újra ${relative(mate.until)}`),
    ];
    if (notes.length) lines.push(...notes.slice(0, MAX_NOTES));
    if (notes.length > MAX_NOTES) lines.push(`-# és még ${notes.length - MAX_NOTES} csapattárs`);
    return this.panel({ card, name: ownName, body: lines.join('\n'), rows, color: ready.length && overview.left ? GREEN : GREY });
  }

  // 2. Miért? A kiválasztott csapattárs kártyája és az indokok; ha most nem dicsérhető, a magyarázat.
  async reasonView(guild, user, scope, target) {
    const overview = await this.overview(guild, user.id, scope);
    const mate = overview.mates.find((item) => item.id === target.id) ?? null;
    const name = mate?.name ?? target.name;
    const refusal = this.refusal(overview, mate, name);
    const card = await this.cardFile(guild, target.id, name);
    const back = this.backButton(scope, 'Másik csapattárs');
    if (refusal) {
      const rows = overview.mates.length > 1 || (overview.mates.length && !mate) ? [new ActionRowBuilder().addComponents(back)] : [];
      return this.panel({ card, name, body: refusal, rows, color: GREY });
    }
    const buttons = REASON_KEYS.map((key) => withIcon(new ButtonBuilder()
      .setCustomId(`${PREFIX}praiseto:${scope}:${target.id}:${key}`)
      .setLabel(REASONS[key].label)
      .setStyle(ButtonStyle.Success), REASONS[key].icon, REASONS[key].emoji));
    const rows = [new ActionRowBuilder().addComponents(...buttons)];
    if (overview.mates.length > 1) rows.push(new ActionRowBuilder().addComponents(back));
    return this.panel({
      card,
      name,
      body: `### Miért dicséred meg?\n${bold(name)} a te csapattársad volt (${MODES[mate.post.mode]?.label ?? 'Csapatkereső'}, ${dayText(mate.post.closedAt ?? mate.post.createdAt, this.now())}). Koppints arra, ami a legjobban illik rá.`,
      rows,
    });
  }

  backButton(scope, label) {
    return withIcon(new ButtonBuilder().setCustomId(`${PREFIX}praisehome:${scope}`).setLabel(label).setStyle(ButtonStyle.Secondary), 'search', '🔎');
  }

  // 3. A dicséret rögzítése (a tag zárolásában, hogy a dupla kattintás ne adjon kettőt), és az eredmény.
  async give(guild, user, scope, targetId, reason) {
    const outcome = await this.manager.withUserLock(user.id, async () => {
      const member = guild.members?.cache?.get(targetId) ?? await guild.members?.fetch?.(targetId).catch(() => null);
      if (!member) return { refusal: 'Ez a csapattársad már nincs a szerveren, ezért nem kaphat dicséretet.' };
      const overview = await this.overview(guild, user.id, scope);
      const mate = overview.mates.find((item) => item.id === targetId) ?? null;
      const name = mate?.name ?? member.displayName;
      const refusal = this.refusal(overview, mate, name);
      if (refusal) return { refusal, name };
      await addPraise({
        guildId: guild.id, fromUserId: user.id, toUserId: targetId, reason, postId: mate.post.id, mode: mate.post.mode, createdAt: this.now(),
      });
      const left = overview.left - 1;
      return { name, left, more: left > 0 && overview.mates.some((item) => item.id !== targetId && item.state === 'ready') };
    });
    if (outcome.refusal) return this.pickView(guild, user, scope, { notice: outcome.refusal });
    const card = await this.cardFile(guild, targetId, outcome.name, reason);
    return this.panel({
      card,
      name: outcome.name,
      body: `### Megdicsérted!\n${bold(outcome.name)} · ${REASONS[reason].label}\n-# ${outcome.left ? `Ma még ${outcome.left} dicséretet adhatsz.` : 'Ma ez volt az utolsó dicséreted, holnap újra adhatsz.'} A dicséretek a \`/profil\` kártyán és a csapatkereső hirdetésein is látszanak.`,
      rows: outcome.more ? [new ActionRowBuilder().addComponents(this.backButton(scope, 'Másik csapattárs dicsérete'))] : [],
    });
  }

  // --- Belépési pontok ---

  // Új privát panel: előbb egy azonnali válasz (a Discord 3 másodpercet ad), utána a kész nézet kerül a helyére. Hibánál is
  // érthető szöveg marad a helyén.
  async open(interaction, build) {
    await interaction.reply({ components: [text('Egy pillanat, összeszedem a csapattársaidat…')], flags: PANEL_FLAGS });
    await this.show(interaction, build);
  }

  async show(interaction, build) {
    let view;
    try {
      const blocked = await this.manager.checkEligibility(await this.manager.memberOf(interaction), interaction.guild);
      view = blocked ? this.panel({ color: GREY, body: blocked }) : await build();
    } catch (error) {
      console.error(`Dicséret: a panel nem készült el: ${error?.message ?? error}`);
      view = this.panel({ color: GREY, body: 'Most nem sikerült, próbáld meg újra egy kicsit később. Ha ismétlődik, jelezd az adminisztrátoroknak.' });
    }
    await interaction.editReply(view);
  }

  // A csapatkereső gombjai és menüje (lfgManager.route): lfg2:praise:<keresés>, praisepick:<kör>, praisehome:<kör>,
  // praiseto:<kör>:<tag>:<indok>.
  async handle(interaction, [action, scope, targetId, reason]) {
    const { guild, user } = interaction;
    if (action === 'praise') {
      await this.open(interaction, async () => {
        // Egyetlen megdicsérhető csapattársnál (Szárnysegéd) a lista kimarad.
        const overview = await this.overview(guild, user.id, scope);
        const [only] = overview.mates;
        return overview.mates.length === 1 ? this.reasonView(guild, user, scope, only) : this.pickView(guild, user, scope);
      });
      return;
    }
    await interaction.deferUpdate();
    await this.show(interaction, () => {
      if (action === 'praisepick') {
        const id = String(interaction.values?.[0] ?? '');
        return this.reasonView(guild, user, scope, { id, name: 'A csapattársad' });
      }
      if (action === 'praiseto' && REASONS[reason]) return this.give(guild, user, scope, targetId, reason);
      return this.pickView(guild, user, scope, { own: scope === ALL_TEAMS });
    });
  }

  // A /rep parancs: tag nélkül a lista (felül a saját kártya), taggal rögtön az indokok.
  async command(interaction, target = null) {
    const { guild, user } = interaction;
    await this.open(interaction, async () => {
      if (!target || target.id === user.id) {
        const notice = target ? 'Magadat nem dicsérheted meg, de itt látod, mennyi dicséretet kaptál.' : null;
        return this.pickView(guild, user, ALL_TEAMS, { own: true, notice });
      }
      if (target.bot) return this.panel({ color: GREY, body: 'Botot nem lehet megdicsérni, csak a csapattársaidat.' });
      const name = guild.members?.cache?.get(target.id)?.displayName ?? target.globalName ?? target.username;
      return this.reasonView(guild, user, ALL_TEAMS, { id: target.id, name });
    });
  }
}

module.exports = { DAILY_LIMIT, MIN_TEAM_AGE_MS, PraiseFlow, SAME_PERSON_MS };

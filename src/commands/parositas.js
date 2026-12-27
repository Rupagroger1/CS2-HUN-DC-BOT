// /párosítás – a Discord-fiók és a Steam-fiók összekötése Steam-bejelentkezéssel (a tulajdonos kérése, 2026-11-18:
// „ne a /stat paranccsal működjön, hanem külön, direkt erre egy paranccsal”).
//
// Egy csak a tagnak látható panel (kártya + gombok):
//   - nincs összekötve: „Bejelentkezés Steammel” link a cs2hun.hu/parositas oldalra (10 percig él). A tag ott a Steam
//     hivatalos oldalán belép, a bot (services/steamLinkRelay.js) elmenti az összekötést, és ez a panel magától frissül;
//   - régi, a /stat-tal kézzel beírt összekötés: ugyanez „Megerősítés Steammel” néven, mellette törlés;
//   - igazolt összekötés: Steam-profil, megosztás be/ki (lekérhetik-e mások a /stat-tal), másik fiók összekötése, törlés
//     (megerősítéssel).
// A Steam-belépés igazolja, hogy a fiók a tagé; ha előtte más kötötte össze magát ugyanezzel a fiókkal, az megszűnik
// (lásd steamLinkService.linkVerifiedSteamId). A panel gombjai 14 percig működnek, utána a parancs újra beírható.
const crypto = require('node:crypto');
const { cardDisplayName } = require('../services/cardText');
const {
  SlashCommandBuilder,
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} = require('discord.js');
const {
  getSteamLinkInfo,
  removeLinkedSteamId,
  setLinkShared,
} = require('../services/steamLinkService');
const { getPlayerSummary } = require('../services/steam');
const { renderSteamLinkCard } = require('../services/steamLinkCard');
const { loadAvatarImage } = require('../services/leaderboardCard');
const { steamAvatarUrl } = require('../services/steamLinkRelay');
const { isDatabaseUnavailableError } = require('../database');

const PANEL_MS = 14 * 60_000;
const AVATAR_TIMEOUT_MS = 2500;
const SUMMARY_TIMEOUT_MS = 2500;

const INTRO = {
  pending: [
    '**Steam-párosítás.** Kattints a **Bejelentkezés Steammel** gombra: a Steam hivatalos oldalán lépsz be, a jelszavadat senki nem látja.',
    'A link 10 percig érvényes, és csak a tiéd: ne add tovább. Ha kész, ez az üzenet magától frissül.',
  ],
  legacy: [
    '**Steam-párosítás.** Ezt a Steam-fiókot korábban kézzel írtad be. Erősítsd meg Steam-belépéssel, hogy biztosan a tiéd legyen:',
    'aki a Steammel igazolja, hogy az övé, annál lesz a fiók. A link 10 percig érvényes.',
  ],
  linked: [
    '**Steam-párosítás.** Ezt a fiókot használja a `/stat` (azonosító nélkül), az 1v1 Aréna ELO-d és profilod, a `/kihívás`,',
    'és ebből jön a VIP- és az admin-jelölés a CS2 szerveren.',
  ],
  confirm: ['**Biztosan törlöd az összekötést?** Utána a `/stat`, a profilod 1v1 része és a `/kihívás` nem találja a Steam-fiókodat, a CS2 szerveren pedig a VIP- és az admin-jelölés megszűnik, amíg újra össze nem kötöd.'],
  expired: ['A párosítás linkje lejárt. Kérj újat a gombbal, vagy írd be újra a `/párosítás` parancsot.'],
  replaced: ['Ez a link már nem érvényes, mert közben újat kértél. A friss linket a legutóbbi `/párosítás` üzeneted mutatja.'],
  removed: ['Az összekötés törölve. Bármikor újra összekötheted a Steam-fiókodat: írd be a `/párosítás` parancsot.'],
  failed: ['A párosítás most nem sikerült. Kérj új linket a gombbal, és próbáld újra.'],
};

const PHASE_LABEL = {
  pending: 'Párosítás',
  legacy: 'Megerősítés kell',
  linked: 'Összekötve',
  confirm: 'Törlés megerősítése',
  expired: 'Lejárt',
  replaced: 'Lejárt',
  removed: 'Törölve',
  failed: 'Sikertelen',
};

function displayName(member, user) {
  return cardDisplayName(member, user, 'Discord-tag');
}

function huDate(timestamp) {
  if (!Number.isFinite(timestamp)) return null;
  return new Intl.DateTimeFormat('hu-HU', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Budapest' })
    .format(new Date(timestamp));
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((resolve) => { setTimeout(() => resolve(null), ms).unref?.(); })]);
}

class Panel {
  constructor(interaction, relay) {
    this.interaction = interaction;
    this.holder = interaction; // amelyik interakció tokenjével az üzenet szerkeszthető (a legutóbbi gombnyomásé)
    this.relay = relay;
    this.user = interaction.user;
    this.member = interaction.member ?? null;
    this.key = crypto.randomBytes(4).toString('hex');
    this.phase = 'pending';
    this.info = null;
    this.session = null;
    this.notice = null;
    this.steam = null; // { name, image, url }
    this.discordImage = null;
    this.closed = false;
  }

  id(action) {
    return `pa:${this.key}:${action}`;
  }

  async load() {
    this.info = await getSteamLinkInfo(this.user.id);
    await this.loadSteamProfile();
  }

  async loadSteamProfile() {
    const info = this.info;
    if (!info) {
      this.steam = null;
      return;
    }
    let name = info.steamName ?? null;
    let url = steamAvatarUrl(info.steamAvatar);
    if (!name || !url) {
      const summary = await withTimeout(getPlayerSummary(info.steamId).catch(() => null), SUMMARY_TIMEOUT_MS);
      name ??= summary?.name ?? null;
      url ??= summary?.avatarUrl ?? null;
    }
    const image = url ? await loadAvatarImage(url, AVATAR_TIMEOUT_MS).catch(() => null) : null;
    this.steam = { name: name ?? 'Steam-fiók', image };
  }

  // Új Steam-belépési link (a régi, ha volt, érvényét veszti). Hibánál a panel szövegben mondja el, mi a baj.
  async openSession(phase) {
    this.phase = phase;
    this.notice = null;
    if (this.session) this.relay?.forget(this.session.id);
    this.session = null;
    if (!this.relay?.enabled) {
      this.notice = '⚠️ A Steam-belépés most nem érhető el (a weboldal nincs beállítva). Szólj egy adminisztrátornak.';
      return;
    }
    const wait = this.relay.cooldownLeft(this.user.id);
    if (wait > 0) {
      this.notice = `⏳ Az előbb már kértél linket. Várj ${Math.ceil(wait / 1000)} másodpercet, és nyomd meg újra a gombot.`;
      return;
    }
    try {
      this.session = await this.relay.openSession({
        user: this.user,
        member: this.member,
        onEvent: (event) => this.onRelayEvent(event),
      });
    } catch (error) {
      if (!isDatabaseUnavailableError(error)) console.warn(`Steam-párosítás: a link nem készíthető el: ${error.message}`);
      this.notice = '⚠️ A Steam-belépés linkje most nem készíthető el. Próbáld újra pár perc múlva.';
    }
  }

  async onRelayEvent(event) {
    if (this.closed) return;
    if (event.type === 'linked') {
      this.session = null;
      this.info = await getSteamLinkInfo(this.user.id).catch(() => null);
      if (this.info) {
        await this.loadSteamProfile();
        this.phase = 'linked';
        this.notice = event.changed === false
          ? '✅ **Kész!** Ez a Steam-fiók eddig is hozzád tartozott, most már Steam-belépéssel igazolva.'
          : '✅ **Kész!** A Steam-fiókod össze van kötve a Discord-fiókoddal, Steam-belépéssel igazolva.';
      } else {
        this.phase = 'failed';
      }
    } else if (event.type === 'failed') {
      this.session = null;
      this.phase = 'failed';
      this.notice = event.message ? `⚠️ ${event.message}` : null;
    } else if (event.type === 'expired' || event.type === 'replaced') {
      if (!['pending', 'legacy'].includes(this.phase)) return;
      this.session = null;
      this.phase = event.type;
      this.notice = null;
    } else {
      return;
    }
    await this.holder.editReply(await this.payload()).catch(() => {});
  }

  view() {
    // A törölt összekötés kártyája még a régi fiókot mutatja (halványan), a panel többi része már összekötés nélküli.
    const info = this.phase === 'removed' ? this.removedView?.info ?? null : this.info;
    const steam = this.phase === 'removed' ? this.removedView?.steam ?? null : this.steam;
    const cardPhase = {
      confirm: 'linked',
      replaced: 'expired',
    }[this.phase] ?? this.phase;
    return {
      phase: cardPhase,
      discord: { id: this.user.id, name: displayName(this.member, this.user), image: this.discordImage },
      steam: info ? steam : null,
      steamId: info?.steamId ?? null,
      verified: info?.verified ?? false,
      verifiedText: huDate(info?.verifiedAt) ?? 'Steam-belépéssel',
      shared: info?.shared ?? false,
      minutesLeft: this.session ? Math.ceil((this.session.expiresAt - Date.now()) / 60_000) : null,
    };
  }

  alt(view) {
    return [
      'Steam-párosítás',
      `Állapot: ${PHASE_LABEL[this.phase] ?? this.phase}`,
      `Discord: ${view.discord.name}`,
      `Steam: ${view.steam?.name ?? '–'}`,
      `SteamID: ${view.steamId ?? '–'}`,
      `Igazolva: ${view.verified ? 'igen' : 'nem'}`,
      `Megosztás: ${view.shared ? 'be' : 'ki'}`,
    ].join(' | ');
  }

  components() {
    const row = new ActionRowBuilder();
    const add = (...buttons) => row.addComponents(...buttons);
    const button = (action, label, style = ButtonStyle.Secondary) => new ButtonBuilder()
      .setCustomId(this.id(action)).setLabel(label).setStyle(style);
    const link = (label, url) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url);
    switch (this.phase) {
      case 'pending':
        if (this.session) add(link('Bejelentkezés Steammel', this.session.url));
        else add(button('new', 'Új link kérése', ButtonStyle.Primary));
        // Igazolt fióknál a „Másik fiók összekötése” után: vissza a meglévőhöz.
        if (this.info?.verified) add(button('back', 'Mégse'));
        break;
      case 'legacy':
        if (this.session) add(link('Megerősítés Steammel', this.session.url));
        else add(button('new', 'Új link kérése', ButtonStyle.Primary));
        add(button('remove', 'Összekötés törlése', ButtonStyle.Danger));
        break;
      case 'linked':
        add(
          link('Steam-profil', `https://steamcommunity.com/profiles/${this.info.steamId}`),
          button('share', this.info.shared ? 'Megosztás kikapcsolása' : 'Megosztás bekapcsolása'),
          button('new', 'Másik fiók összekötése'),
          button('remove', 'Törlés', ButtonStyle.Danger),
        );
        break;
      case 'confirm':
        add(button('confirm', 'Igen, törlöm', ButtonStyle.Danger), button('back', 'Mégse'));
        break;
      default:
        add(button('new', 'Új link kérése', ButtonStyle.Primary));
    }
    return [row];
  }

  text() {
    const lines = [...(INTRO[this.phase] ?? [])];
    if (this.phase === 'linked') {
      lines.push(this.info?.shared
        ? '🔓 **Megosztás: be.** Más tagok is lekérhetik a statisztikádat a `/stat felhasználó:@te` paranccsal.'
        : '🔒 **Megosztás: ki.** A statisztikádat csak te kéred le; mások a `/stat` paranccsal nem láthatják.');
      lines.push('-# Ha játszottál az 1v1 szerveren, a weboldalon a nyilvános profilodnál ott a Steam-linked is.');
    }
    if (this.notice) lines.unshift(this.notice);
    return lines.join('\n');
  }

  async payload() {
    const view = this.view();
    const base = { content: this.text(), components: this.closed ? [] : this.components(), allowedMentions: { parse: [] } };
    try {
      const image = await renderSteamLinkCard(view);
      return {
        ...base,
        files: [new AttachmentBuilder(image, { name: 'parositas.png', description: this.alt(view).slice(0, 1000) })],
        attachments: [],
      };
    } catch (error) {
      console.error(`Steam-párosítás: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
      return { ...base, content: `${base.content}\n-# ${this.alt(view)}`, files: [], attachments: [] };
    }
  }

  async handle(component) {
    const action = component.customId.split(':')[2];
    this.holder = component;
    if (action === 'share' && this.phase === 'linked') {
      await component.deferUpdate();
      const next = !this.info.shared;
      try {
        await setLinkShared(this.user.id, next);
        this.info = { ...this.info, shared: next };
        this.notice = null;
      } catch {
        this.notice = '⚠️ A beállítás most nem menthető. Próbáld újra pár perc múlva.';
      }
    } else if (action === 'new') {
      await component.deferUpdate();
      await this.openSession(this.info && !this.info.verified ? 'legacy' : 'pending');
    } else if (action === 'remove' && ['linked', 'legacy'].includes(this.phase)) {
      await component.deferUpdate();
      this.previous = this.phase;
      this.phase = 'confirm';
      this.notice = null;
    } else if (action === 'back' && this.phase === 'confirm') {
      await component.deferUpdate();
      this.phase = this.previous ?? 'linked';
    } else if (action === 'back' && this.phase === 'pending' && this.info?.verified) {
      await component.deferUpdate();
      if (this.session) this.relay?.forget(this.session.id);
      this.session = null;
      this.phase = 'linked';
      this.notice = null;
    } else if (action === 'confirm' && this.phase === 'confirm') {
      await component.deferUpdate();
      try {
        await removeLinkedSteamId(this.user.id);
        if (this.session) this.relay?.forget(this.session.id);
        this.session = null;
        this.removedView = { info: this.info, steam: this.steam };
        this.info = null;
        this.steam = null;
        this.phase = 'removed';
        this.notice = null;
      } catch {
        this.phase = this.previous ?? 'linked';
        this.notice = '⚠️ A törlés most nem sikerült. Próbáld újra pár perc múlva.';
      }
    } else {
      // Elavult gomb (pl. két gyors kattintás): csak frissítjük a panelt.
      await component.deferUpdate();
    }
    await component.editReply(await this.payload());
  }

  async close() {
    this.closed = true;
    if (this.session) this.relay?.forget(this.session.id);
    // A lejárt panelen csak a link marad (ha az összekötött fiók Steam-profilja), a többi gomb eltűnik.
    const keep = this.phase === 'linked' && this.info
      ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Steam-profil')
        .setURL(`https://steamcommunity.com/profiles/${this.info.steamId}`))]
      : [];
    await this.holder.editReply({ components: keep }).catch(() => {});
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('parositas')
    .setNameLocalization('hu', 'párosítás')
    .setDescription('Kösd össze a Discord-fiókodat a Steam-fiókoddal Steam-bejelentkezéssel (biztonságos, 1 perc).'),

  async execute(interaction) {
    if (!interaction.guild) {
      await interaction.reply({ content: 'Ezt a parancsot csak szerveren használhatod.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const panel = new Panel(interaction, interaction.client.steamLinkRelay ?? null);
    const avatarSource = typeof interaction.member?.displayAvatarURL === 'function' ? interaction.member : interaction.user;
    const avatarUrl = avatarSource.displayAvatarURL?.({ extension: 'png', size: 256 }) ?? null;
    try {
      [, panel.discordImage] = await Promise.all([
        panel.load(),
        avatarUrl ? loadAvatarImage(avatarUrl, AVATAR_TIMEOUT_MS).catch(() => null) : null,
      ]);
    } catch (error) {
      if (!isDatabaseUnavailableError(error)) console.warn(`Steam-párosítás: az összekötés nem olvasható: ${error.message}`);
      await interaction.editReply({ content: 'A párosítás most nem érhető el. Próbáld újra pár perc múlva.' });
      return;
    }
    if (!panel.info) await panel.openSession('pending');
    else if (!panel.info.verified) await panel.openSession('legacy');
    else panel.phase = 'linked';

    const message = await interaction.editReply(await panel.payload());
    if (!message?.createMessageComponentCollector) return;
    const collector = message.createMessageComponentCollector({
      filter: (component) => component.customId.startsWith(`pa:${panel.key}:`) && component.user.id === interaction.user.id,
      time: PANEL_MS,
    });
    collector.on('collect', (component) => {
      panel.handle(component).catch((error) => {
        console.warn(`Steam-párosítás: a gomb nem kezelhető: ${error.message}`);
      });
    });
    collector.on('end', () => {
      void panel.close();
    });
  },
};

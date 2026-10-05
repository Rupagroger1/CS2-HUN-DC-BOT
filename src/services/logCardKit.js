const {
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
  escapeMarkdown,
} = require('discord.js');

// A napló-kártyák közös építőkövei (Components V2). Minden naplóbejegyzés ugyanígy néz ki:
// ### emoji Cím   [avatar]
// név (profil-link)
// -# @felhasználónév · ID
// ── részletek ──
// ── jelzések ──

const DELAYED_EVENT_MS = 60 * 1000;
const numberFormat = new Intl.NumberFormat('hu-HU', { useGrouping: 'always' });

function formatNumber(value) {
  return numberFormat.format(Math.trunc(Number(value) || 0));
}

function toDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0;
}

function stamp(date, style) {
  return `<t:${Math.floor(date.getTime() / 1000)}:${style}>`;
}

// "7 nap 2 óra", "3 perc", "1 év 4 hónap" - két legnagyobb egység, a nulla részek nélkül.
function formatSpan(ms) {
  if (!Number.isFinite(ms) || ms < 60_000) return 'kevesebb mint 1 perc';
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const join = (major, majorUnit, minor, minorUnit) => (minor > 0 ? `${major} ${majorUnit} ${minor} ${minorUnit}` : `${major} ${majorUnit}`);
  if (days >= 365) return join(Math.floor(days / 365), 'év', Math.floor((days % 365) / 30), 'hónap');
  if (days >= 30) return join(Math.floor(days / 30), 'hónap', days % 30, 'nap');
  if (days >= 1) return join(days, 'nap', hours % 24, 'óra');
  if (hours >= 1) return join(hours, 'óra', minutes % 60, 'perc');
  return `${minutes} perc`;
}

function formatAgeAdjective(ms) {
  const hours = Math.floor(Math.max(0, ms) / 3_600_000);
  if (hours < 24) return `${Math.max(1, hours)} órás`;
  return `${Math.floor(hours / 24)} napos`;
}

function linkText(value) {
  return escapeMarkdown(String(value)).replace(/([[\]])/g, '\\$1');
}

// Felhasználó kattintható névvel. A <@id> beágyazott szövegben nem mindig jelenik meg névként
// (csak ha a néző kliense ismeri a tagot), ez a link viszont mindig.
function userLink(id, name) {
  const label = name ? linkText(name) : 'ismeretlen felhasználó';
  return `[**${label}**](https://discord.com/users/${id})`;
}

function plainText(value, maxLength = 300) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const clipped = text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
  return escapeMarkdown(clipped);
}

function line(label, value) {
  return value ? `**${label}:** ${value}` : null;
}

// Felhasználói szöveg idézetként; a sortörések megmaradnak.
function quote(text, maxLength = 900) {
  const clean = String(text ?? '').replace(/\r/g, '').trim();
  if (!clean) return null;
  const clipped = clean.length > maxLength ? `${clean.slice(0, maxLength - 1)}…` : clean;
  return clipped.split('\n').map((row) => `> ${row}`).join('\n');
}

function defaultAvatarUrl(userId) {
  try {
    return `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(userId) >> 22n) % 6n)}.png`;
  } catch {
    return 'https://cdn.discordapp.com/embed/avatars/0.png';
  }
}

// subject: { id, name, username, avatarUrl } - akiről a bejegyzés szól (avatarral), vagy null.
function buildHeader(title, subject) {
  if (!subject?.id) return `### ${title}`;
  const handle = subject.username && subject.username.toLowerCase() !== String(subject.name ?? '').toLowerCase()
    ? `@${escapeMarkdown(subject.username)} · `
    : '';
  return [
    `### ${title}`,
    userLink(subject.id, subject.name ?? subject.username),
    `-# ${handle}ID: ${subject.id}`,
  ].join('\n');
}

function renderCard({ color, title, subject = null, details = [], flags = [], eventAt = null, now = Date.now() }) {
  const container = new ContainerBuilder().setAccentColor(color);
  const header = new TextDisplayBuilder().setContent(buildHeader(title, subject));
  if (subject?.id) {
    container.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(header)
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(subject.avatarUrl || defaultAvatarUrl(subject.id))));
  } else {
    container.addTextDisplayComponents(header);
  }

  const detailText = details.filter(Boolean).join('\n');
  if (detailText) {
    container
      .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(detailText.slice(0, 3000)));
  }
  const flagText = flags.filter(Boolean).join('\n');
  if (flagText) {
    container
      .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(flagText.slice(0, 800)));
  }

  // Indulás előtt sorba állított eseménynél az üzenet ideje már nem az eseményé.
  if (eventAt && now - eventAt.getTime() > DELAYED_EVENT_MS) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# Esemény ideje: ${stamp(eventAt, 'f')}`));
  }

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}

module.exports = {
  buildHeader,
  defaultAvatarUrl,
  formatAgeAdjective,
  formatNumber,
  formatSpan,
  line,
  linkText,
  plainText,
  quote,
  renderCard,
  stamp,
  toCount,
  toDate,
  userLink,
};

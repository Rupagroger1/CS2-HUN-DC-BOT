const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
  escapeMarkdown,
} = require('discord.js');
const { buildHeader, defaultAvatarUrl, formatNumber, plainText, stamp, userLink } = require('../services/logCardKit');
const { isDatabaseUnavailableError } = require('../database');

// Az /admin válaszai ugyanabban a kártyastílusban készülnek, mint a #log bejegyzései (Components V2), és
// mindig csak a parancsot kiadó adminisztrátor látja őket. Az adminisztrátori lépések a naplóba külön is bekerülnek.

const COLORS = {
  success: 0x22c55e,
  info: 0x3b82f6,
  warn: 0xfacc15,
  sanction: 0xf43f5e,
  lifted: 0x14b8a6,
  neutral: 0x94a3b8,
  error: 0xef4444,
  pending: 0x64748b,
};

const V2_EPHEMERAL = MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral;
const TEXT_LIMIT = 3800;

function separator() {
  return new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small);
}

function clip(text, max) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function joinLines(lines) {
  return (Array.isArray(lines) ? lines : [lines]).filter((entry) => entry !== null && entry !== undefined && entry !== '').join('\n');
}

// subject: { id, name, username, avatarUrl } vagy null. sections: sorok tömbjei, köztük elválasztó.
function card({ color = COLORS.info, title, subject = null, intro = null, sections = [], footer = null, rows = [] }) {
  const container = new ContainerBuilder().setAccentColor(color);
  const headerText = joinLines([buildHeader(title, subject), intro]);
  if (subject?.id) {
    container.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(headerText, 1000)))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(subject.avatarUrl || defaultAvatarUrl(subject.id))));
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(headerText, 1000)));
  }

  for (const section of sections) {
    const text = joinLines(section);
    if (!text) continue;
    container
      .addSeparatorComponents(separator())
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(text, TEXT_LIMIT)));
  }

  if (footer) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(`-# ${footer}`, 500)));
  }

  const actionRows = rows.filter((row) => row?.components?.length);
  if (actionRows.length) {
    container.addSeparatorComponents(separator());
    container.addActionRowComponents(...actionRows);
  }

  return { components: [container], allowedMentions: { parse: [] } };
}

function errorCard(text, title = '❌ Nem sikerült') {
  return card({ color: COLORS.error, title, sections: [[text]] });
}

function noticeCard(text, title = 'ℹ️ Nincs teendő') {
  return card({ color: COLORS.neutral, title, sections: [[text]] });
}

function loadingCard(text = 'Folyamatban…') {
  return card({ color: COLORS.pending, title: `⏳ ${text}` });
}

// Egységes válaszküldés: az első válasz V2 + csak az adminisztrátornak látható, utána ugyanazt az üzenetet szerkeszti.
// (A deferReply helyett egy "folyamatban" kártya megy ki elsőként, így a V2 jelző már az első pillanattól megvan.)
function createResponder(interaction) {
  return {
    async show(payload) {
      if (interaction.replied || interaction.deferred) {
        const { flags, ...rest } = payload;
        return interaction.editReply(rest);
      }
      return interaction.reply({ ...payload, flags: V2_EPHEMERAL });
    },
    async loading(text) {
      if (interaction.replied || interaction.deferred) return null;
      return interaction.reply({ ...loadingCard(text), flags: V2_EPHEMERAL });
    },
  };
}

function describeFailure(error) {
  if (isDatabaseUnavailableError(error)) {
    return 'Az adatbázis most nem érhető el. Próbáld újra egy perc múlva.';
  }
  if (error?.code === 50013) return 'A botnak nincs ehhez jogosultsága (Discord: Missing Permissions).';
  if (error?.code === 10007) return 'A tag már nincs a szerveren.';
  if (error?.code === 10013) return 'Nem létező felhasználó.';
  return `Váratlan hiba: ${clip(error?.message ?? String(error), 300)}`;
}

function subjectOf(user, member = null) {
  if (!user && !member) return null;
  const resolvedUser = user ?? member.user;
  return {
    id: resolvedUser.id,
    name: member?.displayName ?? resolvedUser.globalName ?? resolvedUser.username,
    username: resolvedUser.username,
    avatarUrl: (member ?? resolvedUser).displayAvatarURL?.({ size: 128 }) ?? null,
  };
}

// Kattintható név egy ID-hoz (a gyorsítótárból); a bot saját bejegyzései "automatikus" címkét kapnak.
function nameLink(client, guild, userId, fallback = null) {
  if (!userId) return fallback ?? 'ismeretlen';
  if (userId === client?.user?.id) return '🤖 automatikus';
  const member = guild?.members?.cache?.get(userId);
  const user = member?.user ?? client?.users?.cache?.get(userId);
  return userLink(userId, member?.displayName ?? user?.globalName ?? user?.username ?? fallback ?? `…${String(userId).slice(-4)}`);
}

function line(label, value) {
  return value === null || value === undefined || value === '' ? null : `**${label}:** ${value}`;
}

function relative(ms) {
  return Number.isFinite(ms) && ms > 0 ? stamp(new Date(ms), 'R') : 'ismeretlen';
}

function fullDate(ms) {
  return Number.isFinite(ms) && ms > 0 ? stamp(new Date(ms), 'f') : 'ismeretlen';
}

function button(customId, label, style = ButtonStyle.Secondary, { emoji = null, disabled = false } = {}) {
  const builder = new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style).setDisabled(disabled);
  if (emoji) builder.setEmoji(emoji);
  return builder;
}

function row(...components) {
  return new ActionRowBuilder().addComponents(components.filter(Boolean));
}

module.exports = {
  COLORS,
  V2_EPHEMERAL,
  button,
  card,
  clip,
  createResponder,
  describeFailure,
  errorCard,
  escapeMarkdown,
  formatNumber,
  fullDate,
  line,
  loadingCard,
  nameLink,
  noticeCard,
  plainText,
  relative,
  row,
  stamp,
  subjectOf,
  userLink,
};

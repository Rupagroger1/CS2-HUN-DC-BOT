const {
  SlashCommandBuilder,
  MessageFlags,
} = require('discord.js');
const { kindStyle, measurePayload } = require('../services/cs2NewsRenderer');

const LIST_LIMIT = 10;
const DATE_FORMAT = new Intl.DateTimeFormat('hu-HU', {
  timeZone: 'Europe/Budapest',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function statusLabel(group) {
  if (group.posted) {
    return '✅ kiment';
  }
  return group.processed ? '▫️ feldolgozva' : '🆕 új';
}

function describeGroup(group, index) {
  const style = kindStyle(group.kind);
  const title = group.kind === 'update' ? `${group.primary.title} + jegyzet` : group.primary.title;
  return `\`${String(index + 1).padStart(2, ' ')}.\` ${style.emoji} ${DATE_FORMAT.format(group.date)} · **${title}** · ${statusLabel(group)}`;
}

module.exports = {
  legacyAdmin: true,
  // A Claude-fordítás egy nagy frissítésnél akár 1-2 perc is lehet (a válasz deferelt, a token 15 percig él).
  timeoutMs: 5 * 60 * 1000,
  slowWarnMs: 5 * 60 * 1000,
  data: new SlashCommandBuilder()
    .setName('cs2-frissites-teszt')
    .setDescription('A CS2-frissítések hírszolgáltatás előnézete és kézi kiküldése.'),

  async execute(interaction) {
    const service = interaction.client.cs2NewsService;
    if (!service) {
      await interaction.reply({ content: 'A CS2 hírszolgáltató nincs inicializálva.', flags: MessageFlags.Ephemeral });
      return;
    }
    const position = interaction.options.getInteger('sorszam') ?? 1;
    const targetChannel = interaction.options.getChannel('csatorna');
    const publishLive = interaction.options.getBoolean('eles') === true;
    if (targetChannel && !targetChannel.isTextBased()) {
      await interaction.reply({ content: 'Csak szöveges csatornába lehet küldeni.', flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    let groups;
    try {
      groups = await service.listRecentGroups(LIST_LIMIT);
    } catch (error) {
      await interaction.editReply({ content: `Nem sikerült lekérni a Steam-posztokat: ${error.message}` });
      return;
    }
    const group = groups[position - 1];
    if (!group) {
      await interaction.editReply({ content: `Nincs ${position}. poszt (a lista ${groups.length} elemű).` });
      return;
    }

    const header = [
      `**CS2-frissítések** · fordító: ${service.translatorStatus()}`,
      'A legutóbbi hivatalos posztok:',
      ...groups.map(describeGroup),
      '',
    ];

    if (publishLive) {
      await interaction.editReply({ content: [...header, `⏳ A(z) **${position}.** poszt kiküldése a hírcsatornába (fordítás folyamatban)…`].join('\n') });
      try {
        const { messages, prepared } = await service.publishGroupManually(group);
        await interaction.editReply({
          content: [...header, `✅ Kiküldve: ${messages[0].url} (${messages.length} üzenet, fordító: ${prepared.translation.provider}).`].join('\n'),
        });
      } catch (error) {
        await interaction.editReply({ content: [...header, `❌ A kiküldés nem sikerült: ${error.message}`].join('\n') });
      }
      return;
    }

    await interaction.editReply({ content: [...header, `⏳ A(z) **${position}.** poszt előnézete készül (a fordítás pár másodperc, Claude-dal akár egy perc)…`].join('\n') });

    let preview;
    try {
      preview = await service.renderGroupPreview(group);
    } catch (error) {
      await interaction.editReply({ content: [...header, `❌ Az előnézet nem sikerült: ${error.message}`].join('\n') });
      return;
    }

    const { prepared, payloads } = preview;
    const sizes = payloads.map((payload) => measurePayload(payload));
    const translationNote = [
      `fordító: ${prepared.translation.provider === 'claude' ? 'Claude' : 'Google gépi fordítás'}`,
      prepared.translation.claudeError ? `Claude-hiba: ${prepared.translation.claudeError}` : null,
      ...prepared.translation.issues,
    ].filter(Boolean).join(' · ');

    for (const payload of payloads) {
      if (targetChannel) {
        await targetChannel.send(payload);
      } else {
        await interaction.followUp({ ...payload, flags: payload.flags | MessageFlags.Ephemeral });
      }
    }

    await interaction.editReply({
      content: [
        ...header,
        `👁️ A(z) **${position}.** poszt előnézete ${targetChannel ? `kiküldve ide: ${targetChannel} (ping és közzététel nélkül)` : 'lent látható, csak te látod'}.`,
        `-# ${payloads.length} üzenet (${sizes.map((size) => `${size.text} karakter, ${size.components} komponens`).join(' + ')}) · ${translationNote}`,
        '-# Másik posztot a `sorszam` opcióval nézhetsz meg; az `eles` opció a hírcsatornába küldi (pinggel, közzététellel).',
      ].join('\n'),
    });
  },
};

// A lefordított CS2-posztból Components V2 üzenet(ek)et épít. Egy poszt egy kártya; csak ha nem fér bele
// egy üzenet korlátaiba (4000 karakter szöveg, 40 komponens), folytatódik a következő üzenetben.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} = require('discord.js');

const MESSAGE_TEXT_LIMIT = 3800;
const MESSAGE_COMPONENT_LIMIT = 36;
const TEXT_DISPLAY_LIMIT = 1800;
const MAX_GALLERY_ITEMS = 10;
const MAX_TABLE_ROWS = 12;

const KIND_STYLES = {
  update: { accent: 0xf59e0b, emoji: '🚀', label: 'Nagy frissítés' },
  patch: { accent: 0x3b82f6, emoji: '🛠️', label: 'Frissítési jegyzet' },
  news: { accent: 0x22c55e, emoji: '📰', label: 'Hivatalos hír' },
};

function kindStyle(kind) {
  return KIND_STYLES[kind] ?? KIND_STYLES.news;
}

// Egy bekezdés eleji "# ", "> ", "- ", "1. " ne legyen Markdown-címsor/idézet/lista.
function guardLineStart(text) {
  return /^(#{1,3}\s|>\s|[-*+]\s|\d+\.\s)/.test(text) ? `\\${text}` : text;
}

function renderListItems(items, ordered, depth = 0) {
  const lines = [];
  items.forEach((item, index) => {
    const marker = ordered ? `${index + 1}.` : '-';
    if (item.text) {
      lines.push(`${'  '.repeat(depth)}${marker} ${item.text}`);
    }
    lines.push(...renderListItems(item.children, false, item.text ? depth + 1 : depth));
  });
  return lines;
}

function renderTable(block) {
  const lines = [];
  const rows = block.rows;
  const headerRows = rows.filter((row) => row.every((cell) => cell.header));
  const bodyRows = rows.filter((row) => !row.every((cell) => cell.header));
  for (const row of headerRows) {
    lines.push(`**${row.map((cell) => cell.text).join(' · ')}**`);
  }
  for (const row of bodyRows.slice(0, MAX_TABLE_ROWS)) {
    lines.push(row.map((cell) => cell.text).join(' · '));
  }
  if (bodyRows.length > MAX_TABLE_ROWS) {
    lines.push(`-# …és még ${bodyRows.length - MAX_TABLE_ROWS} sor – a teljes táblázat az eredeti posztban.`);
  }
  return lines.join('\n');
}

// Szöveg darabolása sorhatáron (a túl hosszú sort mondathatáron) a TextDisplay-korlát alá.
function splitText(text, limit = TEXT_DISPLAY_LIMIT) {
  const chunks = [];
  let current = '';
  const push = () => {
    if (current.trim()) {
      chunks.push(current.trim());
    }
    current = '';
  };
  for (const line of text.split('\n')) {
    const pieces = line.length <= limit ? [line] : line.match(new RegExp(`[\\s\\S]{1,${limit - 1}}(?:\\s|$)`, 'g')) ?? [line.slice(0, limit)];
    for (const piece of pieces) {
      const candidate = current ? `${current}\n${piece}` : piece;
      if (candidate.length > limit) {
        push();
        current = piece;
      } else {
        current = candidate;
      }
    }
  }
  push();
  return chunks;
}

function textUnits(text) {
  return splitText(text).map((chunk) => ({
    kind: 'text',
    textLength: chunk.length,
    componentCount: 1,
    add: (container) => container.addTextDisplayComponents(new TextDisplayBuilder().setContent(chunk)),
  }));
}

function separatorUnit(spacing = SeparatorSpacingSize.Small) {
  return {
    kind: 'separator',
    textLength: 0,
    componentCount: 1,
    add: (container) => container.addSeparatorComponents(new SeparatorBuilder().setSpacing(spacing)),
  };
}

function videoButtons(mediaItems) {
  const videos = mediaItems.filter((media) => media.kind === 'video' && media.videoUrl).slice(0, 5);
  return videos.map((media, index) => new ButtonBuilder()
    .setStyle(ButtonStyle.Link)
    .setURL(media.videoUrl)
    .setEmoji('▶️')
    .setLabel(videos.length === 1 ? 'Videó lejátszása' : `${index + 1}. videó`));
}

function mediaUnits(mediaItems) {
  const units = [];
  for (let start = 0; start < mediaItems.length; start += MAX_GALLERY_ITEMS) {
    const group = mediaItems.slice(start, start + MAX_GALLERY_ITEMS).filter((media) => media.imageUrl || media.videoUrl);
    const withImage = group.filter((media) => media.imageUrl);
    const buttons = videoButtons(group);
    if (!withImage.length && !buttons.length) {
      continue;
    }
    units.push({
      kind: 'media',
      textLength: 0,
      componentCount: (withImage.length ? 1 : 0) + (buttons.length ? 1 + buttons.length : 0),
      add: (container) => {
        if (withImage.length) {
          container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(withImage.map((media) => {
            const item = new MediaGalleryItemBuilder().setURL(media.imageUrl);
            return media.kind === 'video' ? item.setDescription('Videó előnézete') : item;
          })));
        }
        if (buttons.length) {
          container.addActionRowComponents(new ActionRowBuilder().addComponents(buttons));
        }
      },
    });
  }
  return units;
}

// Blokkok -> egységek. A címsorok új szakaszt kezdenek; a média megszakítja a szöveget.
function blockUnits(blocks) {
  const units = [];
  let lines = [];
  const flushText = () => {
    const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    lines = [];
    if (text) {
      units.push(...textUnits(text));
    }
  };
  const pushParagraphLine = (line) => {
    if (lines.length && lines[lines.length - 1] !== '') {
      lines.push('');
    }
    lines.push(line);
  };

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    switch (block.type) {
      case 'heading':
        if (block.level <= 3) {
          flushText();
          lines.push(`### ${block.text}`);
        } else {
          pushParagraphLine(`**${block.text}**`);
        }
        break;
      case 'category':
        flushText();
        lines.push(`### ${block.emoji} ${block.label}`);
        break;
      case 'paragraph': {
        // Egy rövid bekezdés közvetlenül egy lista előtt alcím (pl. a pálya neve a jegyzetben).
        const next = blocks[index + 1];
        if (next?.type === 'list' && block.text.length <= 48 && !/[.!?:]$/.test(block.text)) {
          if (lines.length && lines[lines.length - 1] !== '' && !lines[lines.length - 1].startsWith('### ')) {
            lines.push('');
          }
          lines.push(`**${block.text}**`);
        } else {
          pushParagraphLine(guardLineStart(block.text));
        }
        break;
      }
      case 'list': {
        const previous = lines[lines.length - 1];
        if (previous && previous !== '' && !previous.startsWith('### ') && !previous.startsWith('**')) {
          lines.push('');
        }
        lines.push(...renderListItems(block.items, block.ordered));
        break;
      }
      case 'table':
        pushParagraphLine(renderTable(block));
        break;
      case 'rule':
        flushText();
        units.push(separatorUnit());
        break;
      case 'media': {
        flushText();
        const group = [block.media];
        while (blocks[index + 1]?.type === 'media') {
          index += 1;
          group.push(blocks[index].media);
        }
        units.push(...mediaUnits(group));
        break;
      }
      default:
        break;
    }
  }
  flushText();
  return units;
}

function linkButtonsUnit(links) {
  const buttons = links
    .filter((link) => link?.url)
    .slice(0, 5)
    .map((link) => new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(link.url).setLabel(link.label));
  if (!buttons.length) {
    return null;
  }
  return {
    kind: 'links',
    textLength: 0,
    componentCount: 1 + buttons.length,
    add: (container) => container.addActionRowComponents(new ActionRowBuilder().addComponents(buttons)),
  };
}

function buildUnits(post) {
  const style = kindStyle(post.kind);
  const units = [];

  if (post.hero) {
    units.push(...mediaUnits([post.hero]));
  }
  const unix = Math.floor(Number(post.date || Date.now()) / 1000);
  units.push(...textUnits(`## ${post.title}\n-# ${style.emoji} ${style.label} · <t:${unix}:f>`));

  if (post.summary?.length) {
    units.push(...textUnits(`**Röviden**\n${post.summary.map((line) => `- ${line}`).join('\n')}`));
  }

  const body = blockUnits(post.bodyBlocks ?? []);
  if (body.length) {
    units.push(separatorUnit(SeparatorSpacingSize.Large));
    units.push(...body);
  }

  const changes = blockUnits(post.changeBlocks ?? []);
  if (changes.length) {
    units.push({ ...separatorUnit(SeparatorSpacingSize.Large), sectionStart: true });
    units.push(...textUnits('## 📋 Változások'));
    units.push(...changes);
  }

  const links = linkButtonsUnit(post.links ?? []);
  if (links) {
    units.push(separatorUnit());
    units.push(links);
  }
  return units;
}

function sumUnits(units) {
  return units.reduce((total, unit) => ({
    text: total.text + unit.textLength,
    components: total.components + unit.componentCount,
  }), { text: 0, components: 0 });
}

// Az egységek üzenetekbe osztása. A "Változások" rész lehetőleg egy üzenetben marad: ha a mostaniba
// már nem fér bele egészben, de egy újba igen, ott kezdődik az új üzenet.
function packUnits(units, { pingText = null, title }) {
  const messages = [];
  const startMessage = (isFirst) => {
    const message = { units: [], text: 0, components: 1, isFirst };
    if (isFirst && pingText) {
      message.text += pingText.length;
      message.components += 1;
    } else if (!isFirst) {
      const label = `-# ↳ ${title} – folytatás`;
      message.units.push(...textUnits(label).map((unit) => ({ ...unit, kind: 'continuation' })));
      message.text += label.length;
      message.components += 1;
    }
    messages.push(message);
    return message;
  };

  let current = startMessage(true);
  units.forEach((unit, index) => {
    const fits = (message, size) => message.text + size.text <= MESSAGE_TEXT_LIMIT
      && message.components + size.components <= MESSAGE_COMPONENT_LIMIT;
    if (unit.sectionStart && current.units.length) {
      const section = sumUnits(units.slice(index));
      if (!fits(current, section) && section.text + 200 <= MESSAGE_TEXT_LIMIT && section.components + 2 <= MESSAGE_COMPONENT_LIMIT) {
        current = startMessage(false);
      }
    }
    if (!fits(current, { text: unit.textLength, components: unit.componentCount })) {
      current = startMessage(false);
    }
    const last = current.units[current.units.length - 1];
    if (unit.kind === 'separator' && (!last || last.kind === 'separator' || last.kind === 'continuation')) {
      return;
    }
    current.units.push(unit);
    current.text += unit.textLength;
    current.components += unit.componentCount;
  });

  for (const message of messages) {
    while (message.units.length && message.units[message.units.length - 1].kind === 'separator') {
      message.units.pop();
    }
  }
  return messages.filter((message) => message.units.some((unit) => unit.kind !== 'separator'));
}

// Visszaad: [{ components, flags, allowedMentions }] – sorrendben kiküldendő üzenetek.
function renderPost(post, { pingRoleId = null } = {}) {
  const style = kindStyle(post.kind);
  const pingText = pingRoleId ? `<@&${pingRoleId}>` : null;
  const messages = packUnits(buildUnits(post), { pingText, title: post.title });

  return messages.map((message) => {
    const container = new ContainerBuilder().setAccentColor(style.accent);
    for (const unit of message.units) {
      unit.add(container);
    }
    const components = [];
    if (message.isFirst && pingText) {
      components.push(new TextDisplayBuilder().setContent(pingText));
    }
    components.push(container);
    return {
      components,
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: message.isFirst && pingRoleId
        ? { parse: [], roles: [pingRoleId] }
        : { parse: [] },
    };
  });
}

// Az üzenet szövegének hossza és komponensszáma (teszteléshez, naplózáshoz).
function measurePayload(payload) {
  const json = payload.components.map((component) => component.toJSON());
  let text = 0;
  let count = 0;
  const visit = (component) => {
    count += 1;
    if (typeof component.content === 'string') {
      text += component.content.length;
    }
    for (const child of component.components ?? []) {
      visit(child);
    }
    if (component.accessory) {
      visit(component.accessory);
    }
  };
  json.forEach(visit);
  return { text, components: count };
}

module.exports = {
  KIND_STYLES,
  kindStyle,
  measurePayload,
  renderPost,
};

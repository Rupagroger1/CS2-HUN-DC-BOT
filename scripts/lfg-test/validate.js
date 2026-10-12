// A Discord API ismert korlátai (üzenet, V2 komponensek, embedek, űrlapok): a valódi kérés előtt itt ellenőrizzük a
// kimenő tartalmat, hogy egy elutasított (400) kérés ne csak élesben derüljön ki.
const { MessageFlags } = require('discord.js');

const T = { ActionRow: 1, Button: 2, StringSelect: 3, TextInput: 4, Section: 9, TextDisplay: 10, Thumbnail: 11, MediaGallery: 12, File: 13, Separator: 14, Container: 17, Label: 18 };

function toJson(value) {
  if (value == null) return value;
  if (Array.isArray(value)) return value.map(toJson);
  if (typeof value.toJSON === 'function') return value.toJSON();
  return value;
}

function countChars(text) {
  return [...String(text ?? '')].length;
}

class Problems {
  constructor() { this.list = []; }
  add(message) { this.list.push(message); }
  get ok() { return this.list.length === 0; }
}

function validateEmoji(emoji, where, p) {
  if (!emoji) return;
  if (typeof emoji === 'string') return;
  if (!emoji.id && !emoji.name) p.add(`${where}: emoji nem érvényes`);
}

function validateButton(button, where, p, ids) {
  if (button.style === 5) {
    if (!button.url) p.add(`${where}: link gombnak nincs url-je`);
    if (button.custom_id) p.add(`${where}: link gombnak nem lehet custom_id-ja`);
  } else {
    if (!button.custom_id) p.add(`${where}: gombnak nincs custom_id-ja (${button.label})`);
    else {
      if (countChars(button.custom_id) > 100) p.add(`${where}: custom_id hosszabb 100-nál (${button.custom_id})`);
      if (ids.has(button.custom_id)) p.add(`${where}: ismétlődő custom_id (${button.custom_id})`);
      ids.add(button.custom_id);
    }
  }
  if (!button.label && !button.emoji) p.add(`${where}: gombnak sincs felirata, sincs emojija`);
  if (button.label && countChars(button.label) > 80) p.add(`${where}: gomb felirata hosszabb 80-nál (${button.label})`);
  validateEmoji(button.emoji, where, p);
}

function validateSelect(select, where, p, ids, { modal = false } = {}) {
  if (!select.custom_id) p.add(`${where}: menünek nincs custom_id-ja`);
  else {
    if (countChars(select.custom_id) > 100) p.add(`${where}: menü custom_id hosszabb 100-nál`);
    if (ids.has(select.custom_id)) p.add(`${where}: ismétlődő custom_id (${select.custom_id})`);
    ids.add(select.custom_id);
  }
  const options = select.options ?? [];
  if (options.length < 1 || options.length > 25) p.add(`${where}: a menü ${options.length} opciós (1-25 kell)`);
  const values = new Set();
  let defaults = 0;
  for (const option of options) {
    if (!option.label || countChars(option.label) > 100) p.add(`${where}: opció felirata érvénytelen (${option.label})`);
    if (!option.value || countChars(option.value) > 100) p.add(`${where}: opció értéke érvénytelen (${option.value})`);
    if (option.description && countChars(option.description) > 100) p.add(`${where}: opció leírása hosszabb 100-nál (${option.description})`);
    if (values.has(option.value)) p.add(`${where}: ismétlődő opcióérték (${option.value})`);
    values.add(option.value);
    if (option.default) defaults += 1;
    validateEmoji(option.emoji, where, p);
  }
  if (select.placeholder && countChars(select.placeholder) > 150) p.add(`${where}: placeholder hosszabb 150-nél`);
  const min = select.min_values ?? 1;
  const max = select.max_values ?? 1;
  if (min < 0 || min > 25 || max < 1 || max > 25 || min > max) p.add(`${where}: min/max értékek érvénytelenek (${min}/${max})`);
  if (max > options.length) p.add(`${where}: max_values (${max}) nagyobb az opciók számánál`);
  if (defaults > max) p.add(`${where}: több alapértelmezett opció (${defaults}), mint a max_values (${max})`);
  if (defaults < min && min > 0 && modal) { /* kötelező menü alapértelmezés nélkül: megengedett */ }
}

function validateActionRow(row, where, p, ids) {
  const children = row.components ?? [];
  if (!children.length) p.add(`${where}: üres sor`);
  const buttons = children.filter((c) => c.type === T.Button);
  const selects = children.filter((c) => c.type === T.StringSelect);
  if (selects.length && children.length > 1) p.add(`${where}: menü mellett más komponens is van a sorban`);
  if (selects.length > 1) p.add(`${where}: több menü egy sorban`);
  if (buttons.length > 5) p.add(`${where}: ${buttons.length} gomb egy sorban (max 5)`);
  for (const child of children) {
    if (child.type === T.Button) validateButton(child, where, p, ids);
    else if (child.type === T.StringSelect) validateSelect(child, where, p, ids);
    else p.add(`${where}: ismeretlen komponens a sorban (${child.type})`);
  }
}

function validateEmbed(embed, where, p) {
  let total = 0;
  const count = (text, label, max) => {
    if (text == null) return;
    const length = countChars(text);
    total += length;
    if (length > max) p.add(`${where}: ${label} hosszabb ${max}-nál (${length})`);
  };
  count(embed.title, 'cím', 256);
  count(embed.description, 'leírás', 4096);
  count(embed.footer?.text, 'lábléc', 2048);
  count(embed.author?.name, 'szerző', 256);
  if ((embed.fields ?? []).length > 25) p.add(`${where}: több mint 25 mező`);
  for (const field of embed.fields ?? []) {
    count(field.name, 'mezőnév', 256);
    count(field.value, 'mezőérték', 1024);
    if (!String(field.name ?? '').trim() || !String(field.value ?? '').trim()) p.add(`${where}: üres mezőnév vagy -érték`);
  }
  if (total > 6000) p.add(`${where}: az embed összesen ${total} karakter (max 6000)`);
}

function walkV2(node, where, p, ids, stats) {
  stats.components += 1;
  switch (node.type) {
    case T.TextDisplay:
      if (!String(node.content ?? '').trim()) p.add(`${where}: üres szövegblokk`);
      stats.text += countChars(node.content);
      break;
    case T.Separator:
      break;
    case T.Thumbnail:
      if (!node.media?.url) p.add(`${where}: bélyegképnek nincs url-je`);
      if (node.description && countChars(node.description) > 1024) p.add(`${where}: bélyegkép leírása túl hosszú`);
      break;
    case T.Section: {
      const texts = node.components ?? [];
      if (texts.length < 1 || texts.length > 3) p.add(`${where}: a szekció ${texts.length} szövegblokkos (1-3 kell)`);
      for (const t of texts) walkV2(t, `${where}>szekció`, p, ids, stats);
      if (!node.accessory) p.add(`${where}: a szekciónak nincs kiegészítője`);
      else if (node.accessory.type === T.Button) { stats.components += 1; validateButton(node.accessory, `${where}>szekció-gomb`, p, ids); }
      else if (node.accessory.type === T.Thumbnail) walkV2(node.accessory, `${where}>szekció-bélyeg`, p, ids, stats);
      else p.add(`${where}: ismeretlen szekció-kiegészítő`);
      break;
    }
    case T.ActionRow:
      validateActionRow(node, `${where}>sor`, p, ids);
      stats.components += (node.components ?? []).length;
      break;
    case T.Container:
      for (const child of node.components ?? []) walkV2(child, `${where}>konténer`, p, ids, stats);
      break;
    case T.MediaGallery:
      stats.components += (node.items ?? []).length;
      break;
    default:
      p.add(`${where}: nem V2-ben használható komponens (${node.type})`);
  }
}

// `payload`: az interakció / üzenet küldésének tartalma (builderekkel). Visszaad: { ok, problems, kind }.
function validatePayload(payload, label = 'üzenet') {
  const p = new Problems();
  const flags = Number(payload.flags?.bitfield ?? payload.flags ?? 0);
  const v2 = (flags & MessageFlags.IsComponentsV2) !== 0;
  const content = payload.content;
  const embeds = toJson(payload.embeds ?? []);
  const components = toJson(payload.components ?? []);
  const ids = new Set();

  if (content != null && countChars(content) > 2000) p.add(`${label}: a tartalom hosszabb 2000-nél`);
  if (v2) {
    if (content) p.add(`${label}: V2 üzenetben nem lehet content`);
    if (embeds.length) p.add(`${label}: V2 üzenetben nem lehet embed`);
    if (components.length < 1) p.add(`${label}: V2 üzenet komponens nélkül`);
    if (components.length > 10) p.add(`${label}: ${components.length} legfelső szintű komponens (max 10)`);
    const stats = { components: 0, text: 0 };
    for (const node of components) walkV2(node, label, p, ids, stats);
    if (stats.components > 40) p.add(`${label}: ${stats.components} komponens összesen (max 40)`);
    if (stats.text > 4000) p.add(`${label}: ${stats.text} szövegkarakter összesen (max 4000)`);
    return { ok: p.ok, problems: p.list, kind: 'v2', stats };
  }
  if (!content && !embeds.length && !components.length && !(payload.files ?? []).length) p.add(`${label}: üres üzenet`);
  if (embeds.length > 10) p.add(`${label}: több mint 10 embed`);
  embeds.forEach((embed, i) => validateEmbed(embed, `${label}/embed${i + 1}`, p));
  if (components.length > 5) p.add(`${label}: több mint 5 komponenssor`);
  components.forEach((row, i) => {
    if (row.type !== T.ActionRow) p.add(`${label}: nem V2 üzenetben csak sor lehet legfelül (${row.type})`);
    else validateActionRow(row, `${label}/sor${i + 1}`, p, ids);
  });
  return { ok: p.ok, problems: p.list, kind: 'classic' };
}

function validateModal(modal, label = 'űrlap') {
  const p = new Problems();
  const json = toJson(modal);
  if (!json.custom_id || countChars(json.custom_id) > 100) p.add(`${label}: custom_id érvénytelen`);
  if (!json.title || countChars(json.title) > 45) p.add(`${label}: a cím ${countChars(json.title)} karakter (max 45): ${json.title}`);
  const comps = json.components ?? [];
  if (comps.length < 1 || comps.length > 5) p.add(`${label}: ${comps.length} komponens (1-5 kell)`);
  const ids = new Set();
  for (const comp of comps) {
    if (comp.type !== T.Label) { p.add(`${label}: nem címke a legfelső szinten (${comp.type})`); continue; }
    if (!comp.label || countChars(comp.label) > 45) p.add(`${label}: a címke ${countChars(comp.label)} karakter (max 45): ${comp.label}`);
    if (comp.description && countChars(comp.description) > 100) p.add(`${label}: a címke leírása hosszabb 100-nál (${comp.description})`);
    const inner = comp.component;
    if (!inner) { p.add(`${label}: a címkében nincs komponens`); continue; }
    if (inner.type === T.StringSelect) validateSelect(inner, `${label}/${comp.label}`, p, ids, { modal: true });
    else if (inner.type === T.TextInput) {
      if (!inner.custom_id) p.add(`${label}: szövegmezőnek nincs custom_id-ja`);
      else ids.add(inner.custom_id);
      if (inner.max_length != null && (inner.max_length < 1 || inner.max_length > 4000)) p.add(`${label}: max_length érvénytelen`);
      if (inner.value && inner.max_length && countChars(inner.value) > inner.max_length) p.add(`${label}: az alapérték hosszabb a max_length-nél`);
      if (inner.placeholder && countChars(inner.placeholder) > 100) p.add(`${label}: placeholder hosszabb 100-nál`);
    } else p.add(`${label}: ismeretlen komponens a címkében (${inner.type})`);
  }
  return { ok: p.ok, problems: p.list };
}

module.exports = { T, countChars, toJson, validateModal, validatePayload };

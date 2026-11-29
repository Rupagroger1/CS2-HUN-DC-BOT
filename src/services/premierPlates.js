// A CS2 Premier rangtábla-emojik (a tulajdonos kérése, 2026-11-29: a rangok előtti egyszínű körök helyett a játék színes
// rangtáblái). A bot a hét sávhoz (premierTiers.js) egy-egy kis képet rajzol (a sáv színe, átlós csíkok, a sáv alsó határa, pl.
// „5K”), és a saját alkalmazás-emojijaként tölti fel (a szerver emojihelyét nem foglalja; a bot bárhol használhatja, a
// menükben is). Ami már fent van (ugyanazzal a névvel), azt nem tölti fel újra.
//
// ensurePremierPlates(client) -> Map(sáv kulcsa -> { id, name, markdown }) vagy üres Map, ha az alkalmazás-emojik nem
// érhetők el (ilyenkor a csapatkereső a bevezető emojijait használja tovább).
const { createCanvas } = require('@napi-rs/canvas');
const { drawRoundedRect } = require('./leaderboardCard');
const { ensureFont } = require('./flatCard');
const { PREMIER_TIERS } = require('./premierTiers');

// A név része a változat: ha a rajz egyszer változik, új néven kerül fel (a régi nem ütközik).
const NAME_PREFIX = 'cs2hun_premier_v1_';
const SIZE = 128;

function shade(hex, amount) {
  const value = Number.parseInt(hex.slice(1), 16);
  const clamp = (channel) => Math.max(0, Math.min(255, Math.round(channel)));
  const r = clamp(((value >> 16) & 255) * (1 + amount));
  const g = clamp(((value >> 8) & 255) * (1 + amount));
  const b = clamp((value & 255) * (1 + amount));
  return `rgb(${r}, ${g}, ${b})`;
}

// Egy rangtábla képe: lekerekített, ferde szélű tábla a sáv színével, bal oldalt két átlós csík, középen a sáv alsó határa.
async function renderPlate(tier) {
  ensureFont();
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');
  const top = 8;
  const height = SIZE - top * 2;
  const gradient = ctx.createLinearGradient(0, top, 0, top + height);
  gradient.addColorStop(0, shade(tier.color, 0.18));
  gradient.addColorStop(1, shade(tier.color, -0.22));
  ctx.save();
  drawRoundedRect(ctx, 2, top, SIZE - 4, height, 20);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.clip();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  for (const offset of [6, 24]) {
    ctx.beginPath();
    ctx.moveTo(offset, top + height);
    ctx.lineTo(offset + 22, top);
    ctx.lineTo(offset + 32, top);
    ctx.lineTo(offset + 10, top + height);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, 2, top, SIZE - 4, height, 20);
  ctx.stroke();
  ctx.restore();

  const text = tier.short;
  let size = 72;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  do {
    ctx.fontVariationSettings = '"wght" 900';
    ctx.font = `bold ${size}px "Inter", "DejaVu Sans", sans-serif`;
    size -= 2;
  } while (ctx.measureText(text).width > SIZE - 34 && size > 30);
  ctx.lineWidth = 6;
  ctx.strokeStyle = tier.ink === '#ffffff' ? 'rgba(0, 0, 0, 0.45)' : 'rgba(255, 255, 255, 0.35)';
  ctx.strokeText(text, SIZE / 2 + 6, SIZE / 2 + 2);
  ctx.fillStyle = tier.ink;
  ctx.fillText(text, SIZE / 2 + 6, SIZE / 2 + 2);
  return canvas.encode('png');
}

function plateName(tier) {
  return `${NAME_PREFIX}${tier.key}`;
}

async function ensurePremierPlates(client) {
  const plates = new Map();
  const manager = client?.application?.emojis;
  if (!manager?.fetch || !manager?.create) return plates;
  const existing = await manager.fetch();
  for (const tier of PREMIER_TIERS) {
    const name = plateName(tier);
    let emoji = existing?.find?.((item) => item.name === name) ?? null;
    if (!emoji) {
      // eslint-disable-next-line no-await-in-loop
      emoji = await manager.create({ attachment: await renderPlate(tier), name });
    }
    if (emoji?.id) plates.set(tier.key, { id: String(emoji.id), name, markdown: `<:${name}:${emoji.id}>` });
  }
  return plates;
}

module.exports = { ensurePremierPlates, plateName, renderPlate };

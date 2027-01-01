// A csapatkereső saját gomb-ikonjai (a tulajdonos kérése, 2026-12-29: igényesebb, egységes gombok). Egyforma vonalvastagságú, fehér
// jelek a Discord eltérő stílusú alap emojijai helyett, és a létszámsáv dőlt jelei a 🟩⬛ helyett.
//
// A bot induláskor a saját alkalmazás-emojijaként tölti fel őket (mint a rangtáblákat, premierPlates.js): a szerver emojihelyét nem
// foglalják. Ami már fent van, azt nem tölti fel újra. Amíg (vagy ha) nem érhetők el, a gombok a megadott tartalék emojival, vagy
// anélkül jelennek meg: minden ugyanúgy működik.
const { createCanvas, Path2D } = require('@napi-rs/canvas');
const { filledSeats } = require('./lfgModes');
const { COLORS, slantPath } = require('./lfgTheme');

// A név része a változat: ha egy rajz változik, új néven kerül fel.
const NAME_PREFIX = 'cs2hun_lfg_v1_';
const SIZE = 128;

// 24×24-es rácson, 2,2 egységes vonallal.
const ICONS = {
  search: 'M10.5 3.5a7 7 0 1 0 0 14a7 7 0 1 0 0-14 M15.7 15.7L21 21',
  voice: 'M11 4.5L6.2 8.5H2.5v7h3.7L11 19.5z M15 9a4.2 4.2 0 0 1 0 6 M18 6a8.5 8.5 0 0 1 0 12',
  join: 'M9 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M2 20.5v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1 M19 7v6 M16 10h6',
  leave: 'M9.5 3.5H5a1.5 1.5 0 0 0-1.5 1.5v14A1.5 1.5 0 0 0 5 20.5h4.5 M9.5 12H20.5 M16 7.5l4.5 4.5l-4.5 4.5',
  manage: 'M3 7h9 M18 7h3 M15 4.2v5.6 M3 17h3 M12 17h9 M9 14.2v5.6',
  bell: 'M6 9.5a6 6 0 0 1 12 0c0 5 2.5 6.5 2.5 7.5h-17c0-1 2.5-2.500 2.500-7.500 M10 20.700a2.300 2.300 0 0 0 4 0',
  belloff: 'M8.500 4.700A6 6 0 0 1 18 9.500c0 2 .4 3.500 .9 4.600 M16.500 17h-13c0-1 2.500-2.500 2.500-7.500 M10 20.700a2.300 2.300 0 0 0 4 0 M3 3l18 18',
  edit: 'M4 20l1-4.500L16.200 4.300a1.500 1.500 0 0 1 2.100 0l1.400 1.400a1.500 1.500 0 0 1 0 2.100L8.500 19z M13.800 6.700l3.500 3.500',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M12 7.500V12l3.200 2',
  close: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M9 9l6 6 M15 9l-6 6',
  lock: 'M6.500 10.500h11a1.500 1.500 0 0 1 1.500 1.500v7a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 5 19v-7a1.500 1.500 0 0 1 1.500-1.500 M8 10.500V7.500a4 4 0 0 1 8 0v3',
  unlock: 'M6.500 10.500h11a1.500 1.500 0 0 1 1.500 1.500v7a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 5 19v-7a1.500 1.500 0 0 1 1.500-1.500 M8 10.500V7.500a4 4 0 0 1 7.700-1.500',
  kick: 'M9 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M2 20.500v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1 M16 10h6',
  people: 'M9 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M2 20.500v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1 M16 4.300a4 4 0 0 1 0 7.400 M19 14.900a5 5 0 0 1 3 4.600v1',
  // Dicséret (/rep): a gomb és a három indok jele.
  praise: 'M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.3a2 2 0 0 0 2-1.700l1.400-9a2 2 0 0 0-2-2.300z M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3',
  comms: 'M4 14v-2a8 8 0 0 1 16 0v2 M4 13.500h3v6H5.500A1.500 1.500 0 0 1 4 18z M20 13.500h-3v6h1.500A1.500 1.500 0 0 0 20 18z M18.500 19.500c0 1.500-2 2-4.500 2',
  mood: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M8 14c1 1.800 2.400 2.700 4 2.700s3-.9 4-2.700 M9 9.500h.01 M15 9.500h.01',
  list: 'M9 6h12 M9 12h12 M9 18h12 M4 6h.01 M4 12h.01 M4 18h.01',
};
const PIPS = { pipon: COLORS.green, pipoff: '#5a5c68' };

const loaded = new Map(); // ikonnév -> { id, name }

async function renderIcon(name) {
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');
  if (PIPS[name]) {
    slantPath(ctx, 30, 14, 48, 100, 8);
    ctx.fillStyle = PIPS[name];
    ctx.fill();
    return canvas.encode('png');
  }
  const path = new Path2D(ICONS[name]);
  ctx.scale(SIZE / 24, SIZE / 24);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Vékony sötét perem, hogy a fehér jel a világos témájú Discordban is látsszon.
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.lineWidth = 3.4;
  ctx.stroke(path);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.2;
  ctx.stroke(path);
  return canvas.encode('png');
}

// Ugyanez a jel egy kártyaképre rajzolva (bal felső sarok: x, y).
function drawIcon(ctx, name, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.stroke(new Path2D(ICONS[name]));
  ctx.restore();
}

const ICON_NAMES = [...Object.keys(ICONS), ...Object.keys(PIPS)];

// Feltölti a hiányzó ikonokat. Egy-egy hiba nem állítja meg a többit. Visszaad: hány ikon érhető el.
async function ensureLfgIcons(client) {
  const manager = client?.application?.emojis;
  if (!manager?.fetch || !manager?.create) return 0;
  const existing = await manager.fetch();
  let failure = null;
  for (const name of ICON_NAMES) {
    const fullName = `${NAME_PREFIX}${name}`;
    try {
      const emoji = existing?.find?.((item) => item.name === fullName)
        // eslint-disable-next-line no-await-in-loop
        ?? await manager.create({ attachment: await renderIcon(name), name: fullName });
      if (emoji?.id) loaded.set(name, { id: String(emoji.id), name: fullName });
    } catch (error) {
      failure = error;
    }
  }
  if (failure) console.error(`Csapatkereső: nem minden ikon töltődött fel (${loaded.size}/${ICON_NAMES.length}): ${failure?.message ?? failure}`);
  return loaded.size;
}

// Az ikon egy gombra; `fallback`: alap emoji, ha a saját ikon nem érhető el (null: ikon nélkül marad).
function withIcon(button, name, fallback = null) {
  const icon = loaded.get(name) ?? fallback;
  return icon ? button.setEmoji(icon) : button;
}

// Az ikon szövegben; ha nem érhető el, a tartalék.
function iconText(name, fallback = '') {
  const icon = loaded.get(name);
  return icon ? `<:${icon.name}:${icon.id}>` : fallback;
}

// A létszámsáv szövegben: a betöltött és a szabad helyek dőlt jelei, utána a létszám.
function slotBar(post) {
  const filled = filledSeats(post);
  return `${iconText('pipon', '🟩').repeat(filled)}${iconText('pipoff', '⬛').repeat(post.teamSize - filled)}  **${filled}/${post.teamSize}**`;
}

module.exports = { ICON_NAMES, drawIcon, ensureLfgIcons, iconText, renderIcon, slotBar, withIcon };

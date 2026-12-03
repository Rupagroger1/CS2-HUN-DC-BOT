// A weboldali játékosprofil megosztási képe (cs2hun.hu/jatekos/<slug>: a Discord és a Messenger ezt mutatja a link
// mellett). 1200×630-as JPEG, a weboldal arculatában: fekete-grafit alap, ferde piros penge, balra a játékos (kép, név,
// rang), jobbra az ELO nagy számmal, alul a 90 napos ELO-görbe. A Discord kb. 400 px szélesen mutatja, ezért csak nagy,
// jól olvasható elemek vannak rajta.
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { fetchWithTimeout } = require('./asyncUtils');
const { DISPLAY_FONT, ensureDisplayFont, drawSpacedText } = require('./levelUpCard');
const { IMAGE_FONT, drawAvatar, fitTextToWidth, formatNumber } = require('./leaderboardCard');
const { tierOf } = require('./arenaTiers');
const { drawSeasonDecor } = require('./seasonDecor');

const WIDTH = 1200;
const HEIGHT = 630;
const RED = '#f43f52';
const RED_FILL = '#ce2939';
const AVATAR_TIMEOUT_MS = 5000;
const JPEG_QUALITY = 92;
// A VIP jelvény színe (a játékban is kék a VIP neve; a téli téma fagykékjével egy családban).
const VIP_BLUE = '#5aa9ff';

async function loadAvatar(url) {
  if (typeof url !== 'string' || !/^https:\/\/cdn\.discordapp\.com\//.test(url)) return null;
  try {
    const response = await fetchWithTimeout(url, {}, AVATAR_TIMEOUT_MS, 'Profilkép');
    if (!response.ok) return null;
    return await loadImage(Buffer.from(await response.arrayBuffer()));
  } catch {
    return null;
  }
}

function drawBackground(ctx) {
  ctx.fillStyle = '#08080a';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // Jobb oldal: vörös peremfény lent.
  const glow = ctx.createRadialGradient(WIDTH, HEIGHT, 0, WIDTH, HEIGHT, 620);
  glow.addColorStop(0, 'rgba(206, 41, 57, 0.42)');
  glow.addColorStop(1, 'rgba(206, 41, 57, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // Bal oldal: grafit panel ferde (−12°) jobb széllel – a weboldal pengéje.
  const tilt = Math.tan((12 * Math.PI) / 180) * HEIGHT;
  const edge = 660;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(edge + tilt / 2, 0);
  ctx.lineTo(edge - tilt / 2, HEIGHT);
  ctx.lineTo(0, HEIGHT);
  ctx.closePath();
  ctx.fillStyle = '#111114';
  ctx.fill();
  // Halvány pontrács a panelen.
  ctx.save();
  ctx.clip();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  for (let y = 13; y < HEIGHT; y += 26) {
    for (let x = 13; x < edge + tilt; x += 26) {
      ctx.beginPath();
      ctx.arc(x, y, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
  // A penge.
  ctx.save();
  ctx.strokeStyle = RED;
  ctx.lineWidth = 4;
  ctx.shadowColor = 'rgba(244, 63, 82, 0.8)';
  ctx.shadowBlur = 16;
  ctx.beginPath();
  ctx.moveTo(edge + tilt / 2, 0);
  ctx.lineTo(edge - tilt / 2, HEIGHT);
  ctx.stroke();
  ctx.restore();
}

function drawHistory(ctx, history, box) {
  const points = (Array.isArray(history) ? history : []).filter((point) => Array.isArray(point) && Number.isFinite(point[1]));
  if (points.length < 2) return;
  const values = points.map((point) => point[1]);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (max - min < 20) {
    min -= 10;
    max += 10;
  }
  const x = (index) => box.x + (index / (points.length - 1)) * box.width;
  const y = (value) => box.y + box.height - ((value - min) / (max - min)) * box.height;
  ctx.save();
  const fill = ctx.createLinearGradient(0, box.y, 0, box.y + box.height);
  fill.addColorStop(0, 'rgba(244, 63, 82, 0.28)');
  fill.addColorStop(1, 'rgba(244, 63, 82, 0)');
  ctx.beginPath();
  ctx.moveTo(x(0), box.y + box.height);
  points.forEach((point, index) => ctx.lineTo(x(index), y(point[1])));
  ctx.lineTo(x(points.length - 1), box.y + box.height);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.beginPath();
  points.forEach((point, index) => (index ? ctx.lineTo(x(index), y(point[1])) : ctx.moveTo(x(index), y(point[1]))));
  ctx.strokeStyle = RED;
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

// A VIP jelvény (a támogatók köszönete): lekerekített, kék keretes „VIP” a rang neve után.
function drawVipBadge(ctx, x, centerY) {
  const text = 'VIP';
  ctx.save();
  ctx.font = `900 26px ${DISPLAY_FONT}`;
  const padX = 16;
  const width = Math.ceil(ctx.measureText(text).width) + padX * 2;
  const height = 40;
  const top = centerY - height / 2;
  ctx.beginPath();
  ctx.roundRect(x, top, width, height, 10);
  ctx.fillStyle = 'rgba(90, 169, 255, 0.16)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = VIP_BLUE;
  ctx.stroke();
  ctx.fillStyle = '#d6eaff';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, x + padX, centerY + 1);
  ctx.restore();
  return width;
}

// data: { name, elo, bestElo, rank, avatarUrl, history: [[t, elo]], vip }
async function renderArenaProfileCard(data) {
  ensureDisplayFont();
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  drawBackground(ctx);
  // Télen halvány hópelyhek a háttérben (seasonDecor.js), mint a weboldal téli témája.
  drawSeasonDecor(ctx, WIDTH, HEIGHT);

  const tier = tierOf(data.elo, data.tier);
  drawSpacedText(ctx, 'CS2 HUN | 1V1 ARÉNA', 64, 64, { font: `900 26px ${DISPLAY_FONT}`, color: RED, spacing: 4 });

  const avatar = await loadAvatar(data.avatarUrl);
  drawAvatar(ctx, 64, 118, 150, avatar, data.name ?? '?', data.name ?? '');

  const name = fitTextToWidth(ctx, String(data.name ?? 'Játékos').toUpperCase(), {
    maxWidth: 520, baseSize: 92, minSize: 44, weight: 900, fontFamily: DISPLAY_FONT,
  });
  ctx.font = name.font;
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(name.text, 64, 360);

  // A rang: színes rombusz és a neve.
  ctx.save();
  ctx.translate(76, 404);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = tier.color;
  ctx.fillRect(-10, -10, 20, 20);
  ctx.restore();
  ctx.font = `900 38px ${DISPLAY_FONT}`;
  ctx.fillStyle = tier.color;
  ctx.textBaseline = 'middle';
  const tierText = tier.name.toUpperCase();
  ctx.fillText(tierText, 102, 406);
  if (data.vip === true) drawVipBadge(ctx, 102 + Math.ceil(ctx.measureText(tierText).width) + 22, 406);

  // Jobb oldal: ELO.
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `900 34px ${DISPLAY_FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.fillText('ELO', 1136, 132);
  ctx.font = `900 210px ${DISPLAY_FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'right';
  ctx.fillText(formatNumber(Number(data.elo) || 0), 1140, 330);
  ctx.font = `700 30px ${IMAGE_FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  const place = data.rank ? `#${data.rank} a toplistán` : 'Még nincs a toplistán';
  ctx.fillText(place, 1140, 384);
  if (Number.isFinite(data.bestElo)) {
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.fillText(`Legjobb: ${formatNumber(data.bestElo)}`, 1140, 426);
  }
  ctx.textAlign = 'left';

  drawHistory(ctx, data.history, { x: 64, y: 470, width: 1072, height: 96 });
  // A Discord a linkelőnézetben kb. 400 px szélesen mutatja: ennél kisebb vagy halványabb szöveg ott olvashatatlan.
  ctx.font = `800 28px ${IMAGE_FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillText('cs2hun.hu/1v1', 64, 604);
  ctx.textAlign = 'right';
  ctx.fillStyle = RED_FILL;
  ctx.fillText('ELO · 90 nap', 1136, 604);

  return canvas.encode('jpeg', JPEG_QUALITY);
}

module.exports = { renderArenaProfileCard, WIDTH, HEIGHT };

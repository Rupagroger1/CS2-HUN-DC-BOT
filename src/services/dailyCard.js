// A /napi kártyája (2026-11-17, a tulajdonos kérése: a régi, szöveges parancsok felújítása, „nagyon profin”, fél méretben
// is élesen). A játékok napi bejelentkezési jutalmának mintájára: felül nagyban a mai jutalom, alatta egy 7 napos sáv
// (a felvett napok pipával, a mai kiemelve, az előttünk állók a jutalmukkal – látszik, miért éri meg holnap is jönni), a
// sorozat haladása a maximumig, alul az egyenleg, a holnapi jutalom és hogy mikor vehető fel újra.
// Ugyanazon a képi családon van, mint a többi kártya (közös háttér, Saira feliratok, üvegpanelek, télen a téli dísz).
const { createCanvas } = require('@napi-rs/canvas');
const {
  drawRoundedRect,
  fillRoundedRect,
  drawAmbientBackground,
  formatNumber,
} = require('./leaderboardCard');
const { ensureDisplayFont, rgba } = require('./levelUpCard');
const { drawPanel } = require('./cardWidgets');
const { drawSeasonDecor } = require('./seasonDecor');
const { drawDisplayText, drawPlainText, drawSparkle } = require('./blackjackCard');

const WIDTH = 1100;
const HEIGHT = 680;
const RADIUS = 26;
const GOLD = '#ffd166';
const GREEN = '#4ade80';
const MUTED = '#c3d1ec';
const DAYS_SHOWN = 7;

function drawCheck(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = size * 0.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.38, cy + size * 0.02);
  ctx.lineTo(cx - size * 0.1, cy + size * 0.3);
  ctx.lineTo(cx + size * 0.42, cy - size * 0.3);
  ctx.stroke();
  ctx.restore();
}

function drawLock(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = size * 0.12;
  ctx.beginPath();
  ctx.arc(cx, cy - size * 0.12, size * 0.22, Math.PI, 0);
  ctx.stroke();
  fillRoundedRect(ctx, cx - size * 0.34, cy - size * 0.1, size * 0.68, size * 0.5, size * 0.08, color);
  ctx.restore();
}

// Kis ajándékdoboz (a mai nap csempéjén és a fejlécben).
function drawGift(ctx, cx, cy, size, accent) {
  const w = size;
  const h = size * 0.7;
  ctx.save();
  ctx.shadowColor = rgba(accent, 0.7);
  ctx.shadowBlur = size * 0.4;
  fillRoundedRect(ctx, cx - w / 2, cy - h / 2 + size * 0.1, w, h, size * 0.1, accent);
  ctx.restore();
  fillRoundedRect(ctx, cx - w * 0.58, cy - h / 2 - size * 0.08, w * 1.16, size * 0.22, size * 0.06, '#fff4d6');
  ctx.fillStyle = '#d0323f';
  ctx.fillRect(cx - size * 0.08, cy - h / 2 - size * 0.08, size * 0.16, h + size * 0.18);
  ctx.beginPath();
  ctx.ellipse(cx - size * 0.17, cy - h / 2 - size * 0.16, size * 0.17, size * 0.09, -0.5, 0, Math.PI * 2);
  ctx.ellipse(cx + size * 0.17, cy - h / 2 - size * 0.16, size * 0.17, size * 0.09, 0.5, 0, Math.PI * 2);
  ctx.fill();
}

// Az ablak, amit a 7 napos sáv mutat: a mai nap lehetőleg a harmadik helyen (látszik két felvett és négy jövőbeli nap).
function dayWindow(today) {
  const start = Math.max(1, Math.max(1, today) - 2);
  return Array.from({ length: DAYS_SHOWN }, (_, index) => start + index);
}

// data: {
//   state: 'claimed' | 'already',
//   name: 'Zsolt',
//   reward: 2150,              // a ma felvett jutalom (claimed), vagy a következő (already)
//   streak: 2,                 // a sorozat (claimed: a mai nappal együtt)
//   cap: 20,                   // ennyi napig nő a jutalom
//   rewardForDay: (day) => n,  // az adott sorozatnap jutalma
//   balance: 12345,
//   tomorrowReward: 2300,
//   resetText: 'holnap 0:00',  // mikor vehető fel újra
// }
async function renderDailyCard(data) {
  ensureDisplayFont();
  const claimed = data.state === 'claimed';
  const accent = claimed ? GOLD : '#9fb4d8';
  const cap = Math.max(1, data.cap ?? 20);
  const streak = Math.max(0, data.streak ?? 0);

  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, RADIUS);
  ctx.clip();
  drawAmbientBackground(ctx, WIDTH, HEIGHT);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.45)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawSeasonDecor(ctx, WIDTH, HEIGHT);
  const glow = ctx.createRadialGradient(WIDTH / 2, 130, 20, WIDTH / 2, 130, 460);
  glow.addColorStop(0, rgba(accent, claimed ? 0.36 : 0.16));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Fejléc: bal oldalt a parancs, jobb oldalt a tag; középen a mai jutalom nagyban.
  drawGift(ctx, 58, 52, 40, GOLD);
  drawDisplayText(ctx, 'NAPI JUTALOM', 92, 52, { size: 34, color: '#ffffff', spacing: 4, maxWidth: 300 });
  if (data.name) {
    drawPlainText(ctx, data.name, WIDTH - 36, 52, { size: 30, weight: 800, color: '#ffffff', align: 'right', maxWidth: 300 });
  }
  if (claimed) {
    drawDisplayText(ctx, `+${formatNumber(data.reward)}`, WIDTH / 2, 150, {
      size: 120, minSize: 60, maxWidth: 760, color: '#fff3c4', align: 'center', spacing: 2,
      glow: { color: rgba(GOLD, 0.85), blur: 34 },
    });
    drawDisplayText(ctx, 'KREDIT FELVÉVE', WIDTH / 2, 226, { size: 32, color: GOLD, align: 'center', spacing: 8 });
    const sparkleSpots = [[250, 110, 14], [300, 190, 9], [860, 100, 16], [820, 200, 10], [190, 160, 8], [910, 160, 8]];
    sparkleSpots.forEach(([x, y, s], index) => drawSparkle(ctx, x, y, s, index % 2 ? '#ffffff' : GOLD));
  } else {
    drawDisplayText(ctx, 'MA MÁR FELVETTED', WIDTH / 2, 140, {
      size: 84, minSize: 48, maxWidth: 860, color: '#ffffff', align: 'center', spacing: 4,
      glow: { color: rgba(accent, 0.6), blur: 26 },
    });
    drawPlainText(ctx, `Következő jutalom: ${formatNumber(data.reward)} kredit · ${data.resetText ?? 'holnap'}`, WIDTH / 2, 214, {
      size: 30, weight: 800, color: GOLD, align: 'center', maxWidth: 900,
    });
  }

  // A 7 napos sáv: felvett (pipa), mai (kiemelt), jövőbeli (jutalommal, lakattal), a maximum napja koronával.
  // A sorozat mindkét állapotban a mai nappal együtt értendő; felvételkor a mai, egyébként a holnapi nap a kiemelt.
  const today = Math.max(1, streak);
  const days = dayWindow(today);
  const highlighted = claimed ? today : today + 1;
  const trackTop = 268;
  const gap = 14;
  const tileW = (WIDTH - 72 - gap * (DAYS_SHOWN - 1)) / DAYS_SHOWN;
  const tileH = 150;
  days.forEach((day, index) => {
    const x = 36 + index * (tileW + gap);
    const isToday = day === highlighted;
    const done = day <= streak;
    const reward = data.rewardForDay ? data.rewardForDay(day) : 0;
    if (isToday) {
      ctx.save();
      ctx.shadowColor = rgba(claimed ? GOLD : '#9fc4ff', 0.75);
      ctx.shadowBlur = 26;
      fillRoundedRect(ctx, x, trackTop, tileW, tileH, 20, claimed ? 'rgba(255, 209, 102, 0.16)' : 'rgba(127, 180, 255, 0.14)');
      ctx.restore();
    }
    drawPanel(ctx, x, trackTop, tileW, tileH);
    if (isToday) {
      ctx.save();
      drawRoundedRect(ctx, x + 1.5, trackTop + 1.5, tileW - 3, tileH - 3, 19);
      ctx.lineWidth = 4;
      ctx.strokeStyle = claimed ? GOLD : '#9fc4ff';
      ctx.stroke();
      ctx.restore();
    }
    const cx = x + tileW / 2;
    const dayLabel = day === today ? 'MA' : (day === today + 1 ? 'HOLNAP' : `${day}. NAP`);
    const labelColor = isToday ? (claimed ? GOLD : '#9fc4ff') : (day === cap ? GOLD : 'rgba(255, 255, 255, 0.75)');
    drawDisplayText(ctx, dayLabel, cx, trackTop + 28, {
      size: 24, minSize: 16, maxWidth: tileW - 16, color: labelColor, align: 'center', spacing: 2,
    });
    if (done) {
      ctx.save();
      ctx.fillStyle = day === today && claimed ? rgba(GOLD, 0.95) : rgba(GREEN, 0.9);
      ctx.beginPath();
      ctx.arc(cx, trackTop + 76, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      drawCheck(ctx, cx, trackTop + 76, 30, '#0b1a10');
    } else if (isToday) {
      drawGift(ctx, cx, trackTop + 78, 44, GOLD);
    } else {
      drawLock(ctx, cx, trackTop + 78, 34, 'rgba(214, 224, 242, 0.55)');
    }
    drawDisplayText(ctx, formatNumber(reward), cx, trackTop + tileH - 28, {
      size: 30, minSize: 18, maxWidth: tileW - 14, color: done ? '#ffffff' : (isToday || day === cap ? GOLD : 'rgba(255, 255, 255, 0.82)'), align: 'center',
    });
  });

  // A sorozat haladása a maximumig.
  const barTop = trackTop + tileH + 30;
  const barX = 36;
  const barW = WIDTH - 72;
  const shownStreak = Math.min(cap, streak);
  drawDisplayText(ctx, 'SOROZAT', barX, barTop, { size: 26, color: '#ffffff', spacing: 4 });
  const progressText = shownStreak >= cap
    ? `${formatNumber(streak)} nap · elérted a maximumot!`
    : `${formatNumber(shownStreak)} / ${formatNumber(cap)} nap · a ${formatNumber(cap)}. naptól ${formatNumber(data.rewardForDay ? data.rewardForDay(cap) : 0)} kredit naponta`;
  drawPlainText(ctx, progressText, barX + barW, barTop, { size: 24, weight: 800, color: MUTED, align: 'right', maxWidth: barW - 180 });
  const trackY = barTop + 26;
  fillRoundedRect(ctx, barX, trackY, barW, 20, 10, 'rgba(255, 255, 255, 0.1)');
  const ratio = Math.min(1, shownStreak / cap);
  if (ratio > 0) {
    const fill = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    fill.addColorStop(0, '#4ade80');
    fill.addColorStop(1, GOLD);
    ctx.save();
    ctx.shadowColor = rgba(GOLD, 0.6);
    ctx.shadowBlur = 12;
    fillRoundedRect(ctx, barX, trackY, Math.max(20, barW * ratio), 20, 10, fill);
    ctx.restore();
  }

  // Alul: egyenleg, holnapi jutalom, mikor vehető fel újra.
  const tilesTop = trackY + 46;
  const tiles = [
    { label: 'EGYENLEG', value: formatNumber(data.balance), sub: 'kredit' },
    { label: claimed ? 'HOLNAP' : 'KÖVETKEZŐ', value: `+${formatNumber(claimed ? data.tomorrowReward : data.reward)}`, sub: 'ha nem hagyod ki', color: GOLD },
    { label: 'ÚJRA FELVEHETED', value: data.resetText ?? 'holnap', sub: 'magyar idő szerint', plain: true },
  ];
  const tileGap = 18;
  const bottomW = (WIDTH - 72 - tileGap * 2) / 3;
  const bottomH = HEIGHT - tilesTop - 28;
  tiles.forEach((tile, index) => {
    const x = 36 + index * (bottomW + tileGap);
    drawPanel(ctx, x, tilesTop, bottomW, bottomH);
    drawDisplayText(ctx, tile.label, x + 22, tilesTop + 30, { size: 22, color: 'rgba(255, 255, 255, 0.72)', spacing: 3, maxWidth: bottomW - 44 });
    if (tile.plain) {
      drawPlainText(ctx, tile.value, x + 22, tilesTop + 82, { size: 36, weight: 800, color: '#ffffff', maxWidth: bottomW - 44 });
    } else {
      drawDisplayText(ctx, tile.value, x + 22, tilesTop + 84, { size: 58, minSize: 28, maxWidth: bottomW - 44, color: tile.color ?? '#ffffff' });
    }
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  HEIGHT,
  renderDailyCard,
  dayWindow,
};

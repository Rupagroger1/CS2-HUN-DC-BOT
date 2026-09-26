// "VS" banner a meccskártyákhoz: két csapatlogó, csapatnevek, torna, és középen VS / élő / végeredmény.
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const { USER_AGENT } = require('./esportsMatchSource');

const WIDTH = 1200;
const HEIGHT = 420;
const FONT_DIR = path.join(__dirname, '..', '..', 'assets', 'fonts');
const TEXT_FONT = '"Inter", "DejaVu Sans", "Arial", sans-serif';
const LOGO_TIMEOUT_MS = 8000;
const MAX_LOGO_CACHE = 150;

const STATUS_STYLE = {
  upcoming: { accent: '#3b82f6', glow: 'rgba(59, 130, 246, 0.35)', label: 'HAMAROSAN' },
  major: { accent: '#f5b301', glow: 'rgba(245, 179, 1, 0.35)', label: 'MAJOR' },
  live: { accent: '#ef4444', glow: 'rgba(239, 68, 68, 0.4)', label: 'ÉLŐ' },
  finished: { accent: '#22c55e', glow: 'rgba(34, 197, 94, 0.35)', label: 'VÉGE' },
};

let fontsReady = false;
function ensureFonts() {
  if (fontsReady) {
    return;
  }
  fontsReady = true;
  const files = [
    ['Inter-Regular.ttf', 'Inter'],
    ['Inter-SemiBold.ttf', 'Inter'],
    ['Inter-Bold.ttf', 'Inter'],
  ];
  for (const [file, family] of files) {
    const fontPath = path.join(FONT_DIR, file);
    try {
      if (fs.existsSync(fontPath)) {
        GlobalFonts.registerFromPath(fontPath, family);
      }
    } catch {
      // A rendszer betűtípusa marad tartaléknak.
    }
  }
}

const logoCache = new Map();
async function loadLogo(url) {
  if (!url) {
    return null;
  }
  if (logoCache.has(url)) {
    return logoCache.get(url);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LOGO_TIMEOUT_MS);
  let image = null;
  try {
    const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: controller.signal });
    if (response.ok) {
      image = await loadImage(Buffer.from(await response.arrayBuffer()));
    }
  } catch {
    image = null;
  } finally {
    clearTimeout(timeout);
  }
  if (logoCache.size >= MAX_LOGO_CACHE) {
    logoCache.delete(logoCache.keys().next().value);
  }
  logoCache.set(url, image);
  return image;
}

function fitText(ctx, text, maxWidth, fontSize, fontWeight, family = TEXT_FONT, minSize = 18) {
  let size = fontSize;
  ctx.font = `${fontWeight} ${size}px ${family}`;
  while (ctx.measureText(text).width > maxWidth && size > minSize) {
    size -= 2;
    ctx.font = `${fontWeight} ${size}px ${family}`;
  }
  let output = text;
  while (ctx.measureText(output).width > maxWidth && output.length > 2) {
    output = `${output.slice(0, -2)}…`;
  }
  return output;
}

function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBackground(ctx, style) {
  const base = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
  base.addColorStop(0, '#0a0f1c');
  base.addColorStop(1, '#131d33');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Középről kiinduló, finom színes derengés.
  const glow = ctx.createRadialGradient(WIDTH / 2, HEIGHT / 2 + 20, 20, WIDTH / 2, HEIGHT / 2 + 20, 420);
  glow.addColorStop(0, style.glow);
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Diszkrét átlós csíkozás a textúrához.
  ctx.save();
  ctx.globalAlpha = 0.05;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  for (let x = -HEIGHT; x < WIDTH; x += 36) {
    ctx.beginPath();
    ctx.moveTo(x, HEIGHT);
    ctx.lineTo(x + HEIGHT, 0);
    ctx.stroke();
  }
  ctx.restore();

  // Alsó akcentuscsík.
  const bar = ctx.createLinearGradient(0, 0, WIDTH, 0);
  bar.addColorStop(0, 'rgba(0,0,0,0)');
  bar.addColorStop(0.5, style.accent);
  bar.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = bar;
  ctx.fillRect(0, HEIGHT - 6, WIDTH, 6);
}

function drawInitials(ctx, cx, cy, size, label) {
  const initials = String(label ?? '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || '?';
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e2e8f0';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(size / 3)}px ${TEXT_FONT}`;
  ctx.fillText(initials, cx, cy);
  ctx.restore();
}

const TEAM_NAME_MAX_WIDTH = 400;
const TEAM_NAME_BASE_SIZE = 36;
const TEAM_NAME_MIN_SIZE = 26;

function largestFittingSize(ctx, text, maxWidth, baseSize, minSize) {
  for (let size = baseSize; size >= minSize; size -= 1) {
    ctx.font = `700 ${size}px ${TEXT_FONT}`;
    if (ctx.measureText(text).width <= maxWidth) {
      return size;
    }
  }
  return null;
}

// A két csapatnév azonos méretben jelenik meg. Ha a teljes név a minimális méretben sem fér ki,
// a rövid nevet írjuk ki, és csak végső esetben vágunk „…”-val.
function resolveTeamLabels(ctx, teams) {
  const picks = teams.map((team) => {
    const options = [team?.fullName, team?.shortName].filter(Boolean);
    for (const text of options) {
      const size = largestFittingSize(ctx, text, TEAM_NAME_MAX_WIDTH, TEAM_NAME_BASE_SIZE, TEAM_NAME_MIN_SIZE);
      if (size) {
        return { text, size };
      }
    }
    const fallback = options[options.length - 1] ?? 'TBD';
    return { text: fitText(ctx, fallback, TEAM_NAME_MAX_WIDTH, TEAM_NAME_MIN_SIZE, 700), size: TEAM_NAME_MIN_SIZE };
  });
  const sharedSize = Math.min(...picks.map((pick) => pick.size));
  return picks.map((pick) => ({ text: pick.text, size: sharedSize }));
}

function drawTeam(ctx, team, logo, cx, { dimmed = false, highlight = null, label } = {}) {
  const logoSize = 170;
  const logoCy = 190;
  ctx.save();
  if (dimmed) {
    ctx.globalAlpha = 0.45;
  }
  if (logo) {
    const scale = Math.min(logoSize / logo.width, logoSize / logo.height);
    const w = logo.width * scale;
    const h = logo.height * scale;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 24;
    ctx.drawImage(logo, cx - w / 2, logoCy - h / 2, w, h);
    ctx.shadowBlur = 0;
  } else {
    drawInitials(ctx, cx, logoCy, logoSize, team?.shortName);
  }
  ctx.font = `700 ${label.size}px ${TEXT_FONT}`;
  ctx.fillStyle = highlight ?? '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(label.text, cx, 338);
  ctx.restore();
}

function drawChip(ctx, text, cx, cy, color) {
  ctx.save();
  ctx.font = `700 28px ${TEXT_FONT}`;
  const w = ctx.measureText(text).width + 44;
  roundedRect(ctx, cx - w / 2, cy - 23, w, 46, 23);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + 1);
  ctx.restore();
}

async function renderMatchBanner(match, status = 'upcoming') {
  ensureFonts();
  const isMajor = /\bMajor\b/.test(match?.tournament?.name ?? '');
  const style = STATUS_STYLE[status === 'upcoming' && isMajor ? 'major' : status] ?? STATUS_STYLE.upcoming;
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  drawBackground(ctx, style);

  // Fejléc: torna + szakasz.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(fitText(ctx, match.tournament.name, 1000, 40, 700), WIDTH / 2, 60);
  const sub = [match.tournament.stage, match.format].filter(Boolean).join('  •  ');
  if (sub) {
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(fitText(ctx, sub, 900, 28, 600), WIDTH / 2, 100);
  }

  const [logo1, logo2] = await Promise.all([loadLogo(match.team1?.logoUrl), loadLogo(match.team2?.logoUrl)]);
  const finished = status === 'finished';
  const winner1 = finished && match.team1?.winner;
  const winner2 = finished && match.team2?.winner;
  const [label1, label2] = resolveTeamLabels(ctx, [match.team1, match.team2]);
  drawTeam(ctx, match.team1, logo1, 250, { dimmed: finished && winner2, highlight: winner1 ? style.accent : null, label: label1 });
  drawTeam(ctx, match.team2, logo2, WIDTH - 250, { dimmed: finished && winner1, highlight: winner2 ? style.accent : null, label: label2 });

  // Közép: VS, vagy élő / végleges állás.
  const cx = WIDTH / 2;
  if (status === 'upcoming') {
    ctx.save();
    ctx.font = `700 124px ${TEXT_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = style.accent;
    ctx.shadowBlur = 30;
    const vs = ctx.createLinearGradient(cx - 90, 0, cx + 90, 0);
    vs.addColorStop(0, '#ffffff');
    vs.addColorStop(1, style.accent);
    ctx.fillStyle = vs;
    ctx.fillText('VS', cx, 200);
    ctx.restore();
    drawChip(ctx, isMajor ? 'MAJOR' : 'HAMAROSAN', cx, 300, isMajor ? '#b8860b' : 'rgba(59, 130, 246, 0.85)');
  } else {
    const s1 = match.score1 ?? 0;
    const s2 = match.score2 ?? 0;
    ctx.save();
    ctx.font = `800 110px ${TEXT_FONT}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillStyle = winner1 || (!finished && s1 > s2) ? style.accent : '#f8fafc';
    ctx.fillText(String(s1), cx - 34, 200);
    ctx.textAlign = 'left';
    ctx.fillStyle = winner2 || (!finished && s2 > s1) ? style.accent : '#f8fafc';
    ctx.fillText(String(s2), cx + 34, 200);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#64748b';
    ctx.fillText(':', cx, 192);
    ctx.restore();
    drawChip(ctx, finished ? 'VÉGEREDMÉNY' : '● ÉLŐ', cx, 300, finished ? 'rgba(34, 197, 94, 0.9)' : 'rgba(239, 68, 68, 0.95)');
  }

  return canvas.encode('png');
}

module.exports = { renderMatchBanner };

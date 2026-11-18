// Az /aknamező kártyája: a mező fölötti állapotsáv egy képen (a mező maga a Discord-gombokban van). Ugyanazon a képi
// családon, mint a nyerőgép és a blackjack: közös háttér, üvegpanelek, Saira számok; télen a téli dísz is.
//   fent: cím (AKNAMEZŐ / BUMM! / KISZÁLLTÁL) és egy sor magyarázat;
//   lent négy csempe: tét · C4-ek · szorzó (és a következő) · kiszállás értéke (a végén: nyeremény vagy veszteség).
// 1100 px széles, hogy a Discord pontosan a felére kicsinyítse, és így is olvasható legyen.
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
const HEIGHT = 340;
const OUTER_RADIUS = 26;
const TILE = { y: 150, height: 160, gap: 14, padding: 30 };

const STYLE = {
  playing: { title: 'AKNAMEZŐ', accent: '#7fb4ff', glow: 0.16 },
  cashed: { title: 'KISZÁLLTÁL', accent: '#ffd166', glow: 0.26 },
  busted: { title: 'BUMM!', accent: '#ff5a67', glow: 0.24 },
  refunded: { title: 'LEJÁRT', accent: '#7f95bd', glow: 0.12 },
};
const COLORS = {
  gold: '#ffd166',
  win: '#8af0c6',
  loss: '#ff8a95',
  muted: 'rgba(226, 233, 247, 0.9)',
  label: 'rgba(255, 255, 255, 0.85)',
};

function formatMultiplier(value) {
  return `×${new Intl.NumberFormat('hu-HU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;
}

function subtitle(view) {
  if (view.status === 'refunded') return 'Nem léptél egy mezőre sem, ezért a tét visszajárt.';
  if (view.status === 'busted') return 'C4-re léptél: a tét elveszett. A piros mezőkön voltak a bombák.';
  if (view.status === 'cashed') {
    const why = view.reason === 'timeout' ? 'Lejárt az idő, a bot kiszállt helyetted' : 'Időben kiszálltál';
    return `${why}: ${view.picks} biztonságos mező után.`;
  }
  if (!view.picks) return `Válassz egy mezőt! ${view.bombs} C4 rejtőzik a 25 mező alatt.`;
  return `${view.picks} biztonságos mező. Lépj tovább, vagy szállj ki a nyereménnyel.`;
}

function drawTile(ctx, x, width, { label, value, sub, valueColor = '#ffffff', accent = null }) {
  const { y, height } = TILE;
  if (accent) {
    ctx.save();
    ctx.shadowColor = rgba(accent, 0.45);
    ctx.shadowBlur = 22;
    fillRoundedRect(ctx, x, y, width, height, 20, 'rgba(18, 31, 55, 0.9)');
    ctx.restore();
  }
  drawPanel(ctx, x, y, width, height);
  if (accent) {
    ctx.save();
    drawRoundedRect(ctx, x + 1, y + 1, width - 2, height - 2, 19);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = rgba(accent, 0.85);
    ctx.stroke();
    ctx.restore();
  }
  const innerX = x + 20;
  const innerWidth = width - 40;
  drawDisplayText(ctx, label, innerX, y + 36, {
    size: 26, minSize: 22, maxWidth: innerWidth, color: COLORS.label, spacing: 3,
  });
  drawDisplayText(ctx, value, innerX, y + 92, {
    size: 60, minSize: 30, maxWidth: innerWidth, color: valueColor,
    glow: accent ? { color: rgba(accent, 0.5), blur: 18 } : null,
  });
  // Az alsó sor a csempe szélességéhez igazodik (22-ről legfeljebb 20 képpontig kisebb, csak utána vág): a Discord a
  // kártyát a felére kicsinyíti, ennél kisebb szöveg ott már nem olvasható.
  let subSize = 22;
  ctx.save();
  ctx.font = `600 ${subSize}px "DejaVu Sans", "Noto Sans", sans-serif`;
  while (subSize > 20 && ctx.measureText(sub).width > innerWidth) {
    subSize -= 1;
    ctx.font = `600 ${subSize}px "DejaVu Sans", "Noto Sans", sans-serif`;
  }
  ctx.restore();
  drawPlainText(ctx, sub, innerX, y + height - 26, { size: subSize, weight: 600, color: COLORS.muted, maxWidth: innerWidth });
}

// view: { status: 'playing'|'cashed'|'busted'|'refunded', reason?, stake, bombs, picks, multiplier, next, payout, balance, name? }
async function renderMinesCard(view) {
  ensureDisplayFont();
  const style = STYLE[view.status] ?? STYLE.playing;
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, OUTER_RADIUS);
  ctx.clip();

  drawAmbientBackground(ctx, WIDTH, HEIGHT);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.5)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawSeasonDecor(ctx, WIDTH, HEIGHT);
  const glow = ctx.createRadialGradient(WIDTH / 2, 60, 10, WIDTH / 2, 60, 420);
  glow.addColorStop(0, rgba(style.accent, style.glow));
  glow.addColorStop(1, rgba(style.accent, 0));
  ctx.fillStyle = glow;
  // A teljes kártyára: a fény a folt széléig fokozatosan halványul (egy kisebb téglalap vízszintes vonalat hagyna).
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  drawDisplayText(ctx, style.title, WIDTH / 2, 62, {
    size: 64, minSize: 40, maxWidth: WIDTH - 260, color: '#ffffff', align: 'center', spacing: 10,
    glow: { color: rgba(style.accent, 0.7), blur: 28 },
  });
  drawPlainText(ctx, subtitle(view), WIDTH / 2, 118, {
    size: 24, weight: 600, color: COLORS.muted, align: 'center', maxWidth: WIDTH - 100,
  });
  // Fent a két sarokban: balra az egyenleg (ha ismert), jobbra a játékos neve.
  if (view.balance != null && view.status !== 'playing') {
    drawPlainText(ctx, `Egyenleg: ${formatNumber(view.balance)}`, 30, 34, { size: 22, weight: 700, color: COLORS.muted, align: 'left', maxWidth: 260 });
  }
  if (view.name) {
    drawPlainText(ctx, view.name, WIDTH - 30, 34, { size: 22, weight: 700, color: COLORS.muted, align: 'right', maxWidth: 260 });
  }
  if (view.status === 'cashed') {
    drawSparkle(ctx, 250, 52, 12, COLORS.gold);
    drawSparkle(ctx, WIDTH - 250, 70, 9, COLORS.gold);
  }

  const width = (WIDTH - TILE.padding * 2 - TILE.gap * 3) / 4;
  const xAt = (index) => TILE.padding + index * (width + TILE.gap);
  drawTile(ctx, xAt(0), width, { label: 'TÉT', value: formatNumber(view.stake), sub: 'kredit' });
  drawTile(ctx, xAt(1), width, {
    label: 'C4', value: String(view.bombs), sub: 'a 25 mező alatt',
    valueColor: view.status === 'busted' ? COLORS.loss : '#ffffff',
  });
  drawTile(ctx, xAt(2), width, {
    label: 'SZORZÓ',
    value: formatMultiplier(view.multiplier),
    sub: view.status === 'playing' && view.next ? `következő ${formatMultiplier(view.next)}` : (view.status === 'playing' ? 'minden mező megvan' : 'a kör vége'),
  });
  if (view.status === 'playing') {
    drawTile(ctx, xAt(3), width, {
      label: 'KISZÁLLÁS', value: view.picks ? formatNumber(view.payout) : '–',
      sub: view.picks ? 'ha most kiszállsz' : 'lépj egy mezőre', valueColor: COLORS.gold, accent: view.picks ? COLORS.gold : null,
    });
  } else if (view.status === 'cashed') {
    drawTile(ctx, xAt(3), width, {
      label: 'NYEREMÉNY', value: `+${formatNumber(view.payout)}`,
      sub: 'kredit jóváírva', valueColor: COLORS.win, accent: COLORS.gold,
    });
  } else if (view.status === 'refunded') {
    drawTile(ctx, xAt(3), width, {
      label: 'VISSZAJÁRT', value: formatNumber(view.stake),
      sub: 'kredit',
    });
  } else {
    drawTile(ctx, xAt(3), width, {
      label: 'VESZTESÉG', value: `−${formatNumber(view.stake)}`,
      sub: 'kredit', valueColor: COLORS.loss, accent: '#ff5a67',
    });
  }

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  HEIGHT,
  renderMinesCard,
  formatMultiplier,
};

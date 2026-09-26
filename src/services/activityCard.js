// A /aktivitas kártyája: középen cím, balra az időszak, jobbra a dátum; négy mutató-csempe és két
// oszlopdiagram (üzenetek, voice-létszám). A Discord kb. 550 px szélesen mutatja, ezért 1100 px széles
// és nagy betűs; a toplisták és a változások szövegként (embedben) kerülnek a kép alá.
const { createCanvas } = require('@napi-rs/canvas');
const {
  IMAGE_FONT,
  IMAGE_TEXT,
  drawRoundedRect,
  fillRoundedRect,
  drawAmbientBackground,
  drawCardHeader,
  formatNumber,
} = require('./leaderboardCard');
const { TIME_ZONE, dayKeyWeekday } = require('./activityStats');
const {
  TILE_HEIGHT,
  formatSigned,
  drawPanel,
  drawPanelTitle,
  drawMutedText,
  drawChatIcon,
  drawMicIcon,
  drawClockIcon,
  drawMembersIcon,
  drawTile,
} = require('./cardWidgets');

const WIDTH = 1100;
const PADDING = 28;
const HEADER_HEIGHT = 84;
const GAP = 16;
const CHART_HEIGHT = 300;

// Diagram-színek (validálva a sötét panel-felületen: világosság-sáv, színtévesztő-elkülönülés, kontraszt).
const MESSAGE_COLOR = '#3b89e0';
const VOICE_COLOR = '#c4861f';
const MEMBER_COLOR = '#7c6fe0';
const GRID_COLOR = 'rgba(180, 205, 255, 0.09)';
const BASELINE_COLOR = 'rgba(180, 205, 255, 0.24)';

const WEEKDAY_SHORT = ['V', 'H', 'K', 'Sze', 'Cs', 'P', 'Szo'];

const TIME_FORMAT = new Intl.DateTimeFormat('hu-HU', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit' });
const SHORT_DATE_FORMAT = new Intl.DateTimeFormat('hu-HU', { timeZone: TIME_ZONE, month: 'short', day: 'numeric' });

function formatTime(timestamp) {
  return TIME_FORMAT.format(new Date(timestamp));
}

function formatShortDate(timestamp) {
  return SHORT_DATE_FORMAT.format(new Date(timestamp));
}

// Napkulcsból rövid dátum: „2026-09-26” -> „09. 26.”
function parseDayKeyLabel(dayKey) {
  return `${dayKey.slice(5, 7)}. ${dayKey.slice(8, 10)}.`;
}

// Percből kiírt időtartam: „45 perc”, „3 óra 20 perc”, 100 óra fölött csak „128 óra”.
function formatDuration(totalMinutes) {
  const minutes = Math.max(0, Math.round(Number(totalMinutes) || 0));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} perc`;
  if (hours >= 100 || !rest) return `${formatNumber(hours)} óra`;
  return `${hours} óra ${rest} perc`;
}

// Csempébe rövidebb forma: egy óra fölött egész órára kerekítve („87 óra”), alatta percben.
function formatDurationShort(totalMinutes) {
  const minutes = Math.max(0, Math.round(Number(totalMinutes) || 0));
  return minutes < 60 ? `${minutes} perc` : `${formatNumber(Math.round(minutes / 60))} óra`;
}

// „Szép” tengelyosztás: 1-2-5 lépcsők, legfeljebb ~4 rács-sor; egész értékekhez legalább 1-es lépés.
function niceTicks(maxValue, targetCount = 4) {
  if (!(maxValue > 0)) return [0];
  const rawStep = maxValue / targetCount;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = Math.max(1, [1, 2, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= rawStep));
  const ticks = [];
  for (let value = 0; value < maxValue + step; value += step) {
    ticks.push(value);
    if (value >= maxValue) break;
  }
  return ticks;
}

// --- Oszlopdiagram ---

function drawBarChart(ctx, x, y, width, height, chart) {
  drawPanel(ctx, x, y, width, height);
  drawPanelTitle(ctx, chart.title, x + 24, y + 40, 26);

  const plotLeft = x + 78;
  const plotRight = x + width - 24;
  const plotTop = y + 90;
  const plotBottom = y + height - 50;
  const plotHeight = plotBottom - plotTop;
  const points = chart.points;
  const maxValue = Math.max(0, ...points.map((point) => (point.future ? 0 : point.value)));
  const ticks = niceTicks(maxValue);
  const scaleMax = ticks[ticks.length - 1] || 1;

  // Rács és tengelyfeliratok (a 0-s alapvonal kicsit erősebb).
  ticks.forEach((tick) => {
    const tickY = Math.round(plotBottom - (tick / scaleMax) * plotHeight) + 0.5;
    ctx.save();
    ctx.strokeStyle = tick === 0 ? BASELINE_COLOR : GRID_COLOR;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotLeft, tickY);
    ctx.lineTo(plotRight, tickY);
    ctx.stroke();
    ctx.restore();
    drawMutedText(ctx, formatNumber(tick), plotLeft - 14, tickY, { align: 'right', size: 22 });
  });

  const slot = (plotRight - plotLeft) / points.length;
  const barWidth = Math.max(5, Math.min(28, Math.floor(slot * 0.64)));

  // A mérés előtti szakasz halvány sávot kap (mindig az elején van), hogy ne nullának látsszon.
  const untrackedCount = points.findIndex((point) => !point.untracked);
  const untrackedSlots = untrackedCount < 0 ? points.length : untrackedCount;
  if (untrackedSlots > 0) {
    const bandWidth = slot * untrackedSlots;
    fillRoundedRect(ctx, plotLeft + 2, plotTop - 8, bandWidth - 4, plotHeight + 8, 8, 'rgba(148, 163, 184, 0.07)');
    ctx.save();
    ctx.font = `600 22px ${IMAGE_FONT}`;
    const bandLabel = 'nincs adat';
    if (ctx.measureText(bandLabel).width + 16 <= bandWidth) {
      drawMutedText(ctx, bandLabel, plotLeft + bandWidth / 2, plotTop + plotHeight / 2, { align: 'center', size: 22 });
    }
    ctx.restore();
  }

  let maxIndex = -1;
  points.forEach((point, index) => {
    if (!point.future && point.value > 0 && (maxIndex < 0 || point.value > points[maxIndex].value)) {
      maxIndex = index;
    }
  });

  points.forEach((point, index) => {
    const centerX = plotLeft + slot * (index + 0.5);
    if (point.label) {
      drawMutedText(ctx, point.label, centerX, plotBottom + 28, { align: 'center', size: 22 });
    }
    if (point.future || !(point.value > 0)) return;
    const barHeight = Math.max(3, (point.value / scaleMax) * plotHeight);
    const barX = Math.round(centerX - barWidth / 2);
    const barTop = plotBottom - barHeight;
    const radius = Math.min(5, barHeight / 2, barWidth / 2);
    // Lekerekített adat-vég, szögletes alap.
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(barX, plotBottom);
    ctx.lineTo(barX, barTop + radius);
    ctx.quadraticCurveTo(barX, barTop, barX + radius, barTop);
    ctx.lineTo(barX + barWidth - radius, barTop);
    ctx.quadraticCurveTo(barX + barWidth, barTop, barX + barWidth, barTop + radius);
    ctx.lineTo(barX + barWidth, plotBottom);
    ctx.closePath();
    ctx.fillStyle = chart.color;
    ctx.globalAlpha = index === maxIndex ? 1 : 0.78;
    ctx.fill();
    ctx.restore();
  });

  if (maxIndex >= 0) {
    // Csak a legnagyobb érték kap feliratot: az olvasható, a többit a tengely hordozza.
    const point = points[maxIndex];
    const centerX = plotLeft + slot * (maxIndex + 0.5);
    const barTop = plotBottom - Math.max(3, (point.value / scaleMax) * plotHeight);
    ctx.save();
    ctx.font = `800 24px ${IMAGE_FONT}`;
    const label = chart.formatValue(point.value);
    const labelWidth = ctx.measureText(label).width;
    const labelX = Math.min(plotRight - labelWidth / 2, Math.max(plotLeft + labelWidth / 2, centerX));
    ctx.fillStyle = IMAGE_TEXT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(label, labelX, barTop - 10);
    ctx.restore();
  } else {
    drawMutedText(ctx, chart.emptyText, (plotLeft + plotRight) / 2, plotTop + plotHeight / 2 - 8, {
      align: 'center',
      size: 24,
      maxWidth: plotRight - plotLeft - 20,
    });
  }
}

// --- Összeállítás ---

function buildChartPoints(summary, pick) {
  const count = summary.series.length;
  return summary.series.map((point, index) => {
    let label = '';
    if (point.hour !== undefined) {
      label = point.hour % 6 === 0 ? `${String(point.hour).padStart(2, '0')}:00` : '';
    } else if (count <= 7) {
      label = WEEKDAY_SHORT[dayKeyWeekday(point.day)];
    } else if ((count - 1 - index) % 7 === 0) {
      // Szóköz nélkül („09.05.”), hogy hetenként elférjenek egymás mellett.
      label = `${point.day.slice(5, 7)}.${point.day.slice(8, 10)}.`;
    }
    return { label, value: pick(point), future: point.future, untracked: Boolean(point.untracked) };
  });
}

// Jobb felső címke: a dátum (ma az aktuális időponttal), több napnál a tartomány.
function buildDateLabel(summary) {
  const { period } = summary;
  const firstDay = period.dayKeys[0];
  const lastDay = period.dayKeys[period.dayKeys.length - 1];
  if (firstDay === lastDay) {
    return period.includesToday
      ? `${parseDayKeyLabel(firstDay)} ${formatTime(summary.generatedAt)}`
      : parseDayKeyLabel(firstDay);
  }
  return `${parseDayKeyLabel(firstDay)} – ${parseDayKeyLabel(lastDay)}`;
}

function buildTiles(summary) {
  let peakSub = 'még senki';
  if (summary.peak.count > 0 && summary.peak.at) {
    peakSub = summary.period.dayKeys.length === 1
      ? `${formatTime(summary.peak.at)}-kor`
      : `${formatShortDate(summary.peak.at)}, ${formatTime(summary.peak.at)}`;
  }
  return [
    {
      label: 'Üzenetek',
      value: formatNumber(summary.messages),
      sub: summary.chatters ? `${formatNumber(summary.chatters)} aktív író` : 'még nincs',
      color: MESSAGE_COLOR,
      icon: drawChatIcon,
    },
    {
      label: 'Voice-csúcs',
      value: `${formatNumber(summary.peak.count)} fő`,
      sub: peakSub,
      color: VOICE_COLOR,
      icon: drawMicIcon,
    },
    {
      label: 'Voice-idő',
      value: formatDurationShort(summary.voiceMinutes),
      sub: summary.voiceUsers ? `${formatNumber(summary.voiceUsers)} tag volt bent` : 'még senki',
      color: VOICE_COLOR,
      icon: drawClockIcon,
    },
    {
      label: 'Új tagok',
      value: formatSigned(summary.joins).replace('±0', '0'),
      sub: `${formatNumber(summary.leaves)} kilépett`,
      color: MEMBER_COLOR,
      icon: drawMembersIcon,
    },
  ];
}

async function renderActivityCard({ summary }) {
  const height = PADDING + HEADER_HEIGHT + GAP + TILE_HEIGHT + GAP + CHART_HEIGHT + PADDING;
  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');
  const contentX = PADDING;
  const contentWidth = WIDTH - PADDING * 2;
  const contentRight = contentX + contentWidth;

  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, height, 26);
  ctx.clip();
  drawAmbientBackground(ctx, WIDTH, height);

  drawCardHeader(ctx, {
    title: 'Aktivitás',
    leftLabel: summary.period.label,
    rightLabel: buildDateLabel(summary),
    contentX,
    contentWidth,
    midY: PADDING + HEADER_HEIGHT / 2,
  });

  const tiles = buildTiles(summary);
  const tileY = PADDING + HEADER_HEIGHT + GAP;
  const tileWidth = Math.floor((contentWidth - GAP * 3) / 4);
  tiles.forEach((tile, index) => {
    const tileX = contentX + index * (tileWidth + GAP);
    drawTile(ctx, tileX, tileY, index === tiles.length - 1 ? contentRight - tileX : tileWidth, tile);
  });

  // Két külön diagram, közös tengely nélkül (a két mennyiség skálája össze sem vethető).
  const single = summary.period.dayKeys.length === 1;
  const chartY = tileY + TILE_HEIGHT + GAP;
  const chartWidth = Math.floor((contentWidth - GAP) / 2);
  drawBarChart(ctx, contentX, chartY, chartWidth, CHART_HEIGHT, {
    title: single ? 'Üzenetek óránként' : 'Üzenetek naponta',
    color: MESSAGE_COLOR,
    points: buildChartPoints(summary, (point) => point.messages),
    formatValue: (value) => formatNumber(value),
    emptyText: 'Még nincs üzenet.',
  });
  const secondX = contentX + chartWidth + GAP;
  drawBarChart(ctx, secondX, chartY, contentRight - secondX, CHART_HEIGHT, {
    title: single ? 'Voice-ban egyszerre' : 'Voice-csúcs naponta',
    color: VOICE_COLOR,
    points: buildChartPoints(summary, (point) => point.voice),
    formatValue: (value) => `${formatNumber(value)} fő`,
    emptyText: 'Még senki nem volt bent.',
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  renderActivityCard,
  formatDuration,
  formatShortDate,
  formatTime,
  formatSigned,
  niceTicks,
};

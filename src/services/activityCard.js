// A /szerver Aktivitás fülének kártyája (és lent a Csúcsok fülé, renderRecordsCard): egyetlen kép, minden adattal (a parancs nem ír mellé szöveget).
// Felülről lefelé: fejléc (cím, időszak, dátum) · négy fő mutató a változással · két oszlopdiagram
// (üzenetek, voice-csúcs) · három top 5-ös lista · lábjegyzet. A toplista képi családján (flatCard.js: közös háttér,
// üvegpanelek, derengő cím), Inter betű; 1100 px széles, hogy a Discord kb. 50%-os nézetében is olvasható legyen.
const { createCanvas } = require('@napi-rs/canvas');
const {
  drawRoundedRect, fillRoundedRect, formatNumber, drawCardHeader,
} = require('./leaderboardCard');
const { TIME_ZONE, dayKeyWeekday } = require('./activityStats');
const { formatSigned } = require('./cardWidgets');
const {
  COLORS: BASE_COLORS,
  CAP_HEIGHT,
  ensureFont,
  measureText,
  drawText,
  fitSize,
  centeredBaseline,
  drawBackground,
  drawPanel,
  drawVerticalDivider,
} = require('./flatCard');

const WIDTH = 1100;
const PAD = 24;
const GAP = 12;
const HEADER_HEIGHT = 68;
const KPI_HEIGHT = 128;
const CHART_HEIGHT = 212;
const LIST_HEIGHT = 204;
const FOOTER_HEIGHT = 36;
const OUTER_RADIUS = 24;
const LIST_LIMIT = 5;

const COLORS = {
  ...BASE_COLORS,
  grid: 'rgba(160, 185, 230, 0.08)',
  baseline: 'rgba(160, 185, 230, 0.24)',
  noData: 'rgba(160, 185, 230, 0.06)',
  up: '#4ade80',
  down: '#f87171',
  // Diagram-színek, validálva a panel színén (#121b2b; az üvegpanel ugyanilyen sötét): világosság-sáv,
  // színtévesztő-elkülönülés, kontraszt.
  message: '#3b89e0',
  voice: '#c4861f',
};

// --- Formázás ---

const TIME_FORMAT = new Intl.DateTimeFormat('hu-HU', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit' });
const SHORT_DATE_FORMAT = new Intl.DateTimeFormat('hu-HU', { timeZone: TIME_ZONE, month: 'short', day: 'numeric' });

function formatTime(timestamp) {
  return TIME_FORMAT.format(new Date(timestamp));
}

function formatShortDate(timestamp) {
  return SHORT_DATE_FORMAT.format(new Date(timestamp));
}

// Napkulcsból rövid dátum: „2026-09-26” -> „09. 26.”
function dayLabel(dayKey) {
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

// Fő mutatóhoz: egy óra fölött egész órára kerekítve („87 óra”), alatta percben.
function formatDurationShort(totalMinutes) {
  const minutes = Math.max(0, Math.round(Number(totalMinutes) || 0));
  return minutes < 60 ? `${minutes} perc` : `${formatNumber(Math.round(minutes / 60))} óra`;
}

// Listába: 10 óra alatt óra + perc („3 óra 20 perc”), fölötte egész óra („95 óra”), hogy a név is elférjen.
function formatListDuration(totalMinutes) {
  const minutes = Math.max(0, Math.round(Number(totalMinutes) || 0));
  if (minutes < 600) return formatDuration(minutes);
  return `${formatNumber(Math.round(minutes / 60))} óra`;
}

// „Szép” tengelyosztás: 1-2-5 lépcsők (25-től felfelé 2,5 is), kb. 3 rács-sor; mindig egész lépés.
function niceTicks(maxValue, targetCount = 3) {
  if (!(maxValue > 0)) return [0];
  const rawStep = maxValue / targetCount;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const factors = magnitude >= 10 ? [1, 2, 2.5, 5, 10] : [1, 2, 5, 10];
  const step = Math.max(1, factors.map((factor) => factor * magnitude).find((candidate) => candidate >= rawStep));
  const ticks = [];
  for (let value = 0; value < maxValue + step; value += step) {
    ticks.push(value);
    if (value >= maxValue) break;
  }
  return ticks;
}

// A csatornanév eleji díszítése (emoji, „┃”, „|”) le, és a betűkészletben nem szereplő emojik ki.
function cleanChannelName(name) {
  const raw = String(name ?? '');
  const cleaned = raw
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u{FE0F}\u{200D}]/gu, '')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/[^\p{L}\p{N}]+$/u, '')
    .trim();
  return cleaned || raw;
}

// --- Alapelemek ---

// Kis háromszög a változás irányával (a betűkészlettől függetlenül rajzolva).
function drawTriangle(ctx, x, midY, size, direction, color) {
  ctx.save();
  ctx.beginPath();
  if (direction > 0) {
    ctx.moveTo(x, midY + size / 2);
    ctx.lineTo(x + size / 2, midY - size / 2);
    ctx.lineTo(x + size, midY + size / 2);
  } else {
    ctx.moveTo(x, midY - size / 2);
    ctx.lineTo(x + size / 2, midY + size / 2);
    ctx.lineTo(x + size, midY - size / 2);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

// Jobbra igazított változás-jelzés: „▲ 12%” zölden, „▼ 8%” pirosan, „±0%” szürkén.
function drawDelta(ctx, rightX, baseline, delta, size = 22) {
  if (!delta) return 0;
  const color = delta.direction > 0 ? COLORS.up : delta.direction < 0 ? COLORS.down : COLORS.secondary;
  const textWidth = drawText(ctx, delta.text, rightX, baseline, { size, weight: 700, color, align: 'right' });
  if (!delta.direction) return textWidth;
  const triangle = Math.round(size * 0.52);
  const midY = baseline - (size * CAP_HEIGHT) / 2;
  drawTriangle(ctx, rightX - textWidth - 8 - triangle, midY, triangle, delta.direction, color);
  return textWidth + 8 + triangle;
}

function toDelta(value, suffix) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const direction = Math.sign(value);
  const text = direction ? `${formatNumber(Math.abs(value))}${suffix}` : `±0${suffix}`;
  return { direction, text };
}

// --- Fejléc ---

// Mint a toplistán: középen a derengő cím, balra az időszak, jobbra a dátum egy-egy címkében.
function drawHeader(ctx, summary, x, y, width) {
  drawCardHeader(ctx, {
    title: 'Aktivitás',
    leftLabel: summary.period.label,
    rightLabel: buildDateLabel(summary),
    contentX: x,
    contentWidth: width,
    midY: y + HEADER_HEIGHT / 2,
    baseSize: 48,
    minSize: 34,
  });
}

// A dátum (ma az aktuális időponttal), több napnál a tartomány.
function buildDateLabel(summary) {
  const { period } = summary;
  const firstDay = period.dayKeys[0];
  const lastDay = period.dayKeys[period.dayKeys.length - 1];
  if (firstDay === lastDay) {
    return period.includesToday ? `${dayLabel(firstDay)} ${formatTime(summary.generatedAt)}` : dayLabel(firstDay);
  }
  return `${dayLabel(firstDay)} – ${dayLabel(lastDay)}`;
}

// --- Fő mutatók ---

function buildKpis(summary) {
  const deltas = summary.deltas ?? {};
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
      sub: summary.chatters ? `${formatNumber(summary.chatters)} aktív író` : 'még senki',
      delta: toDelta(deltas.messagesPercent, '%'),
    },
    {
      label: 'Voice-csúcs',
      value: `${formatNumber(summary.peak.count)} fő`,
      sub: peakSub,
      delta: toDelta(deltas.peakDiff, ' fő'),
    },
    {
      label: 'Voice-idő',
      value: formatDurationShort(summary.voiceMinutes),
      sub: summary.voiceUsers ? `${formatNumber(summary.voiceUsers)} tag volt bent` : 'még senki',
      delta: toDelta(deltas.voiceMinutesPercent, '%'),
    },
    {
      label: 'Új tagok',
      value: formatSigned(summary.joins).replace('±0', '0'),
      sub: `${formatNumber(summary.leaves)} kilépett`,
      delta: null,
    },
  ];
}

function drawKpiRow(ctx, kpis, x, y, width) {
  drawPanel(ctx, x, y, width, KPI_HEIGHT);
  const cellWidth = width / kpis.length;
  kpis.forEach((kpi, index) => {
    const cellX = x + index * cellWidth;
    if (index > 0) drawVerticalDivider(ctx, cellX, y + 20, y + KPI_HEIGHT - 20);
    const left = cellX + 24;
    const right = cellX + cellWidth - 18;
    const innerWidth = right - left;

    const labelBaseline = y + 36;
    const deltaWidth = kpi.delta ? measureText(ctx, kpi.delta.text, 22, 700) + (kpi.delta.direction ? 19 : 0) + 10 : 0;
    drawText(ctx, kpi.label, left, labelBaseline, {
      size: 22,
      weight: 600,
      color: COLORS.secondary,
      maxWidth: innerWidth - deltaWidth,
    });
    drawDelta(ctx, right, labelBaseline, kpi.delta);

    const valueSize = fitSize(ctx, kpi.value, innerWidth, 46, 32, 750);
    drawText(ctx, kpi.value, left - 1, y + 83, { size: valueSize, weight: 750, maxWidth: innerWidth });
    drawText(ctx, kpi.sub, left, y + 110, { size: 22, weight: 500, color: COLORS.muted, maxWidth: innerWidth });
  });
}

// --- Oszlopdiagram ---

const MONTH_SHORT_FORMAT = new Intl.DateTimeFormat('hu-HU', { timeZone: 'UTC', month: 'short' });

// Napkulcsból tengelyfelirat, a hónap csak hónapváltáskor: „22.”, „29.”, „okt. 6.”, „13.”, „20.”. Így hetente
// kifér, és a legutolsó (a mai nap) sem lóg ki a szélén. Ha nincs hónapváltás, az első felirat kapja a hónapot.
function axisDayLabel(dayKey, previousDayKey, endDayKey) {
  const day = Number(dayKey.slice(8, 10));
  const month = dayKey.slice(0, 7);
  const showMonth = previousDayKey ? previousDayKey.slice(0, 7) !== month : endDayKey?.slice(0, 7) === month;
  if (!showMonth) return `${day}.`;
  return `${MONTH_SHORT_FORMAT.format(new Date(`${dayKey}T12:00:00Z`))} ${day}.`;
}

// Feliratjelöltek: óránként 6 óránként, 7 napnál a hét napja, hosszabb időszaknál hetente a mai naptól
// visszafelé (dateDay: a felirat a kirajzoláskor kapja meg a hónapot, lásd layoutAxisLabels).
function buildChartPoints(summary, pick) {
  const count = summary.series.length;
  return summary.series.map((point, index) => {
    let label = '';
    let dateDay = null;
    if (point.hour !== undefined) {
      label = point.hour % 6 === 0 ? `${point.hour}:00` : '';
    } else if (count <= 7) {
      label = WEEKDAY_SHORT[dayKeyWeekday(point.day)];
    } else if ((count - 1 - index) % 7 === 0) {
      dateDay = point.day;
    }
    return {
      label,
      dateDay,
      value: pick(point),
      future: Boolean(point.future),
      untracked: Boolean(point.untracked),
      partial: Boolean(point.partial),
    };
  });
}

const WEEKDAY_SHORT = ['V', 'H', 'K', 'Sze', 'Cs', 'P', 'Szo'];
const AXIS_LABEL_GAP = 14;

// Az x-tengely feliratai balról jobbra; ütközésnél a korábbi marad ki, így a legutolsó (a mai) mindig
// látszik. A dátumoknál a hónap a kirajzolt feliratok közti hónapváltásra kerül (lásd axisDayLabel).
function layoutAxisLabels(ctx, points, plotLeft, plotRight, slot) {
  const endDay = [...points].reverse().find((point) => point.dateDay)?.dateDay ?? null;
  const placed = [];
  points.forEach((point, index) => {
    if (!point.label && !point.dateDay) return;
    for (;;) {
      const before = placed[placed.length - 1];
      const text = point.dateDay ? axisDayLabel(point.dateDay, before?.day ?? null, endDay) : point.label;
      const width = measureText(ctx, text, 22, 500);
      const centerX = plotLeft + slot * (index + 0.5);
      const x = Math.min(plotRight - width / 2, Math.max(plotLeft + width / 2, centerX));
      if (before && x - width / 2 < before.right + AXIS_LABEL_GAP) {
        placed.pop();
        continue;
      }
      placed.push({ text, x, right: x + width / 2, day: point.dateDay });
      return;
    }
  });
  return placed;
}

// A teljes (mért, lezárt) napok átlaga; a mai, még tartó nap és a mérés előtti napok kimaradnak.
function averageOfCompleteDays(points) {
  const complete = points.filter((point) => !point.untracked && !point.future && !point.partial);
  if (!complete.length) return null;
  return complete.reduce((sum, point) => sum + point.value, 0) / complete.length;
}

function drawBarPath(ctx, x, bottom, width, height, radius) {
  const top = bottom - height;
  const r = Math.min(radius, height, width / 2);
  ctx.beginPath();
  ctx.moveTo(x, bottom);
  ctx.lineTo(x, top + r);
  ctx.quadraticCurveTo(x, top, x + r, top);
  ctx.lineTo(x + width - r, top);
  ctx.quadraticCurveTo(x + width, top, x + width, top + r);
  ctx.lineTo(x + width, bottom);
  ctx.closePath();
}

function drawNoDataBand(ctx, x, top, width, height) {
  ctx.save();
  drawRoundedRect(ctx, x, top, width, height, 6);
  ctx.clip();
  ctx.fillStyle = COLORS.noData;
  ctx.fillRect(x, top, width, height);
  ctx.strokeStyle = 'rgba(160, 185, 230, 0.07)';
  ctx.lineWidth = 1.5;
  for (let offset = -height; offset < width; offset += 12) {
    ctx.beginPath();
    ctx.moveTo(x + offset, top + height);
    ctx.lineTo(x + offset + height, top);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBarChart(ctx, x, y, width, height, chart) {
  drawPanel(ctx, x, y, width, height);
  const titleBaseline = y + 40;
  drawText(ctx, chart.title, x + 24, titleBaseline, { size: 24, weight: 700 });
  if (chart.note) {
    drawText(ctx, chart.note, x + width - 22, titleBaseline, { size: 22, weight: 500, color: COLORS.secondary, align: 'right' });
  }

  const points = chart.points;
  const values = points.filter((point) => !point.future && !point.untracked).map((point) => point.value);
  const maxValue = Math.max(0, ...values);
  // A legnagyobb oszlop fölött maradjon hely a feliratának.
  const ticks = niceTicks(maxValue * 1.12);
  const scaleMax = ticks[ticks.length - 1] || 1;
  const tickLabels = ticks.map((tick) => formatNumber(tick));
  const axisWidth = Math.max(...tickLabels.map((label) => measureText(ctx, label, 22, 500)));

  const plotLeft = x + 24 + axisWidth + 14;
  const plotRight = x + width - 22;
  const plotTop = y + 62;
  const plotBottom = y + height - 44;
  const plotHeight = plotBottom - plotTop;

  ticks.forEach((tick, index) => {
    const tickY = Math.round(plotBottom - (tick / scaleMax) * plotHeight) + 0.5;
    ctx.save();
    ctx.strokeStyle = tick === 0 ? COLORS.baseline : COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotLeft, tickY);
    ctx.lineTo(plotRight, tickY);
    ctx.stroke();
    ctx.restore();
    drawText(ctx, tickLabels[index], plotLeft - 14, centeredBaseline(tickY, 22), {
      size: 22,
      weight: 500,
      color: COLORS.muted,
      align: 'right',
    });
  });

  const slot = (plotRight - plotLeft) / points.length;
  const barWidth = Math.max(4, Math.min(26, Math.floor(slot * 0.62)));

  // A mérés előtti szakasz (mindig az elején) sraffozott sávot kap, hogy ne nullának látsszon.
  const firstTracked = points.findIndex((point) => !point.untracked);
  const untrackedSlots = firstTracked < 0 ? points.length : firstTracked;
  if (untrackedSlots > 0) {
    const bandWidth = slot * untrackedSlots;
    drawNoDataBand(ctx, plotLeft + 1, plotTop, bandWidth - 2, plotHeight);
    const label = 'nincs adat';
    if (measureText(ctx, label, 22, 500) + 16 <= bandWidth) {
      drawText(ctx, label, plotLeft + bandWidth / 2, centeredBaseline(plotTop + plotHeight / 2, 22), {
        size: 22,
        weight: 500,
        color: COLORS.muted,
        align: 'center',
      });
    }
  }

  let maxIndex = -1;
  points.forEach((point, index) => {
    if (point.future || point.untracked || !(point.value > 0)) return;
    if (maxIndex < 0 || point.value > points[maxIndex].value) maxIndex = index;
  });

  for (const label of layoutAxisLabels(ctx, points, plotLeft, plotRight, slot)) {
    drawText(ctx, label.text, label.x, plotBottom + 30, { size: 22, weight: 500, color: COLORS.muted, align: 'center' });
  }

  points.forEach((point, index) => {
    const centerX = plotLeft + slot * (index + 0.5);
    if (point.future || point.untracked || !(point.value > 0)) return;
    const barHeight = Math.max(3, (point.value / scaleMax) * plotHeight);
    ctx.save();
    drawBarPath(ctx, Math.round(centerX - barWidth / 2), plotBottom, barWidth, barHeight, 4);
    ctx.fillStyle = chart.color;
    // A még tartó nap (vagy óra) halványabb: az értéke még nőhet.
    ctx.globalAlpha = point.partial ? 0.42 : 1;
    ctx.fill();
    ctx.restore();
  });

  if (maxIndex >= 0) {
    // Csak a legnagyobb érték kap feliratot; a többit a tengely hordozza.
    const point = points[maxIndex];
    const centerX = plotLeft + slot * (maxIndex + 0.5);
    const barTop = plotBottom - Math.max(3, (point.value / scaleMax) * plotHeight);
    const label = chart.formatValue(point.value);
    const labelWidth = measureText(ctx, label, 22, 700);
    const labelX = Math.min(plotRight - labelWidth / 2, Math.max(plotLeft + labelWidth / 2, centerX));
    drawText(ctx, label, labelX, Math.round(barTop - 9), { size: 22, weight: 700, align: 'center' });
  } else {
    drawText(ctx, chart.emptyText, (plotLeft + plotRight) / 2, centeredBaseline(plotTop + plotHeight / 2, 24), {
      size: 24,
      weight: 500,
      color: COLORS.secondary,
      align: 'center',
      maxWidth: plotRight - plotLeft - 20,
    });
  }
}

// --- Toplisták ---

function drawList(ctx, x, y, width, list) {
  const left = x + 24;
  const right = x + width - 22;
  drawText(ctx, list.title, left, y + 40, { size: 24, weight: 700, maxWidth: right - left });

  const rows = list.rows.slice(0, LIST_LIMIT);
  if (!rows.length) {
    drawText(ctx, 'Még nincs adat.', left, y + 96, { size: 22, weight: 500, color: COLORS.muted });
    return;
  }

  const rowTop = y + 52;
  const rowPitch = 28;
  const rowHeight = 25;
  const maxValue = Math.max(...rows.map((row) => row.value), 1);
  const rankWidth = measureText(ctx, `${rows.length}.`, 22, 600);
  const nameX = left + rankWidth + 14;
  const barLeft = nameX - 8;
  const barMaxWidth = right + 6 - barLeft;

  rows.forEach((row, index) => {
    const top = Math.round(rowTop + index * rowPitch);
    const baseline = centeredBaseline(top + rowHeight / 2, 22);
    // Halvány sáv a név mögött: a hossza az elsőhöz viszonyított érték.
    const barWidth = Math.max(10, (barMaxWidth * row.value) / maxValue);
    fillRoundedRect(ctx, barLeft, top, barWidth, rowHeight, 5, list.barColor);

    drawText(ctx, `${index + 1}.`, left + rankWidth, baseline, { size: 22, weight: 600, color: COLORS.muted, align: 'right' });
    const valueText = list.formatValue(row.value);
    const valueWidth = drawText(ctx, valueText, right, baseline, { size: 22, weight: 700, align: 'right' });
    const nameMax = right - valueWidth - 14 - nameX;
    if (list.prefix) {
      const prefixWidth = drawText(ctx, list.prefix, nameX, baseline, { size: 22, weight: 600, color: COLORS.muted });
      drawText(ctx, row.name, nameX + prefixWidth + 2, baseline, { size: 22, weight: 600, maxWidth: nameMax - prefixWidth - 2 });
    } else {
      drawText(ctx, row.name, nameX, baseline, { size: 22, weight: 600, maxWidth: nameMax });
    }
  });
}

// Oszlopszélességek: mindegyik megkapja a saját értékoszlopának helyét, a maradék egyenlően oszlik el
// a nevek között (így pl. a „9 óra 47 perc” mellett sem vágódik le a név).
function listColumnWidths(ctx, lists, width) {
  const needs = lists.map((list) => {
    const rows = list.rows.slice(0, LIST_LIMIT);
    const valueWidth = Math.max(0, ...rows.map((row) => measureText(ctx, list.formatValue(row.value), 22, 700)));
    const rankWidth = measureText(ctx, `${Math.max(1, rows.length)}.`, 22, 600);
    return 24 + rankWidth + 14 + valueWidth + 14 + 22;
  });
  const free = Math.max(0, width - needs.reduce((sum, need) => sum + need, 0));
  return needs.map((need) => need + free / lists.length);
}

function drawLists(ctx, lists, x, y, width) {
  drawPanel(ctx, x, y, width, LIST_HEIGHT);
  const widths = listColumnWidths(ctx, lists, width);
  let columnX = x;
  lists.forEach((list, index) => {
    if (index > 0) drawVerticalDivider(ctx, columnX, y + 20, y + LIST_HEIGHT - 20);
    drawList(ctx, columnX, y, widths[index], list);
    columnX += widths[index];
  });
}

// --- Lábjegyzet ---

function buildFooterNote(summary) {
  if (summary.deltas && [summary.deltas.messagesPercent, summary.deltas.peakDiff, summary.deltas.voiceMinutesPercent]
    .some((value) => Number.isFinite(value))) {
    return summary.compareLabel.charAt(0).toUpperCase() + summary.compareLabel.slice(1);
  }
  if (summary.partialCoverage && Number.isFinite(summary.trackingStartedAt)) {
    return `A mérés ${formatShortDate(summary.trackingStartedAt)} ${formatTime(summary.trackingStartedAt)}-kor indult, az előtte lévő napokról nincs adat`;
  }
  return '';
}

function drawFooter(ctx, summary, x, y, width) {
  const baseline = centeredBaseline(y + FOOTER_HEIGHT / 2, 22);
  const commandsText = `${formatNumber(summary.commands)} parancshasználat`;
  const commandsWidth = drawText(ctx, commandsText, x + width - 4, baseline, {
    size: 22,
    weight: 500,
    color: COLORS.muted,
    align: 'right',
  });
  const note = buildFooterNote(summary);
  if (note) {
    drawText(ctx, note, x + 4, baseline, { size: 22, weight: 500, color: COLORS.muted, maxWidth: width - commandsWidth - 40 });
  }
}

// --- Összeállítás ---

// rows: { chatters, voiceUsers, channels } – a parancs oldja fel a neveket ({ name, value }).
async function renderActivityCard({ summary, rows = {} }) {
  ensureFont();
  const height = PAD + HEADER_HEIGHT + GAP + KPI_HEIGHT + GAP + CHART_HEIGHT + GAP + LIST_HEIGHT + FOOTER_HEIGHT + PAD / 2;
  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');
  const contentX = PAD;
  const contentWidth = WIDTH - PAD * 2;

  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, height, OUTER_RADIUS);
  ctx.clip();
  // A közös háttér; télen a téli-karácsonyi díszítéssel (flatCard.drawBackground, seasonDecor.js).
  drawBackground(ctx, WIDTH, height);

  let cursorY = PAD;
  drawHeader(ctx, summary, contentX, cursorY, contentWidth);
  cursorY += HEADER_HEIGHT + GAP;

  drawKpiRow(ctx, buildKpis(summary), contentX, cursorY, contentWidth);
  cursorY += KPI_HEIGHT + GAP;

  // Két külön diagram, közös tengely nélkül (a két mennyiség skálája össze sem vethető).
  const single = summary.period.dayKeys.length === 1;
  const messagePoints = buildChartPoints(summary, (point) => point.messages);
  const voicePoints = buildChartPoints(summary, (point) => point.voice);
  const messageAverage = single ? null : averageOfCompleteDays(messagePoints);
  const voiceAverage = single ? null : averageOfCompleteDays(voicePoints);
  const chartWidth = Math.floor((contentWidth - GAP) / 2);
  drawBarChart(ctx, contentX, cursorY, chartWidth, CHART_HEIGHT, {
    title: single ? 'Üzenetek óránként' : 'Üzenetek naponta',
    note: messageAverage === null ? null : `átlag ${formatNumber(Math.round(messageAverage))}/nap`,
    color: COLORS.message,
    points: messagePoints,
    formatValue: (value) => formatNumber(value),
    emptyText: 'Még nincs üzenet.',
  });
  const secondX = contentX + chartWidth + GAP;
  drawBarChart(ctx, secondX, cursorY, contentX + contentWidth - secondX, CHART_HEIGHT, {
    title: single ? 'Voice-ban egyszerre' : 'Voice-csúcs naponta',
    note: voiceAverage === null ? null : `átlag ${formatNumber(Math.round(voiceAverage))} fő`,
    color: COLORS.voice,
    points: voicePoints,
    formatValue: (value) => `${formatNumber(value)} fő`,
    emptyText: 'Még senki nem volt bent.',
  });
  cursorY += CHART_HEIGHT + GAP;

  drawLists(ctx, [
    {
      title: 'Legtöbbet írók',
      rows: rows.chatters ?? [],
      formatValue: (value) => formatNumber(value),
      barColor: 'rgba(59, 137, 224, 0.17)',
    },
    {
      title: 'Legtöbbet voice-ban',
      rows: rows.voiceUsers ?? [],
      formatValue: formatListDuration,
      barColor: 'rgba(196, 134, 31, 0.17)',
    },
    {
      title: 'Legaktívabb csatornák',
      rows: (rows.channels ?? []).map((row) => ({ ...row, name: cleanChannelName(row.name) })),
      formatValue: (value) => formatNumber(value),
      barColor: 'rgba(59, 137, 224, 0.17)',
      prefix: '#',
    },
  ], contentX, cursorY, contentWidth);
  cursorY += LIST_HEIGHT;

  drawFooter(ctx, summary, contentX, cursorY, contentWidth);

  ctx.restore();
  return canvas.encode('png');
}

// --- Csúcsok (a /szerver „Csúcsok” füle) ---

const WEEKDAY_LONG = ['vasárnap', 'hétfő', 'kedd', 'szerda', 'csütörtök', 'péntek', 'szombat'];
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];

// „nov. 3., hétfő”
function recordDayLabel(dayKey) {
  const day = Number(dayKey.slice(8, 10));
  return `${MONTH_SHORT_FORMAT.format(new Date(`${dayKey}T12:00:00Z`))} ${day}., ${WEEKDAY_LONG[dayKeyWeekday(dayKey)]}`;
}

function formatDecimal(value) {
  return new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 1, minimumFractionDigits: value < 10 ? 1 : 0 }).format(value);
}

function buildRecordKpis(records) {
  const { best } = records;
  return [
    {
      label: 'Legtöbb üzenet',
      value: best.messages ? formatNumber(best.messages.value) : '–',
      sub: best.messages ? recordDayLabel(best.messages.day) : 'még nincs adat',
    },
    {
      label: 'Voice-csúcs',
      value: best.peak ? `${formatNumber(best.peak.count)} fő` : '–',
      sub: best.peak?.at ? `${formatShortDate(best.peak.at)}, ${formatTime(best.peak.at)}` : 'még nincs adat',
    },
    {
      label: 'Legtöbb voice-idő',
      value: best.voiceMinutes ? formatDurationShort(best.voiceMinutes.value) : '–',
      sub: best.voiceMinutes ? recordDayLabel(best.voiceMinutes.day) : 'még nincs adat',
    },
    {
      label: 'Legtöbb új tag',
      value: best.joins ? `+${formatNumber(best.joins.value)}` : '–',
      sub: best.joins ? recordDayLabel(best.joins.day) : 'még nincs adat',
    },
  ];
}

// A legmagasabb átlagú elem indexe (null, ha nincs adat).
function peakIndex(values) {
  let index = null;
  values.forEach((value, i) => {
    if (value !== null && value > 0 && (index === null || value > values[index])) index = i;
  });
  return index;
}

function recordsFooterNote(records) {
  return records.fromDay ? 'A rekordokban a mai nap is számít, az átlagokban csak a lezárt napok' : 'Még nincs elég adat';
}

// records: activityStats.getRecords(); rows: { chatters, voiceUsers, channels } (a parancs oldja fel a neveket).
async function renderRecordsCard({ records, rows = {} }) {
  ensureFont();
  const height = PAD + HEADER_HEIGHT + GAP + KPI_HEIGHT + GAP + CHART_HEIGHT + GAP + LIST_HEIGHT + FOOTER_HEIGHT + PAD / 2;
  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');
  const contentX = PAD;
  const contentWidth = WIDTH - PAD * 2;

  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, height, OUTER_RADIUS);
  ctx.clip();
  drawBackground(ctx, WIDTH, height);

  let cursorY = PAD;
  drawCardHeader(ctx, {
    title: 'Csúcsok',
    leftLabel: records.fromDay ? `${recordDayLabel(records.fromDay).split(',')[0]} óta` : 'Rekordok',
    rightLabel: records.fromDay ? `${formatNumber(records.dayCount)} nap` : 'nincs adat',
    contentX,
    contentWidth,
    midY: cursorY + HEADER_HEIGHT / 2,
    baseSize: 48,
    minSize: 34,
  });
  cursorY += HEADER_HEIGHT + GAP;

  drawKpiRow(ctx, buildRecordKpis(records), contentX, cursorY, contentWidth);
  cursorY += KPI_HEIGHT + GAP;

  const chartWidth = Math.floor((contentWidth - GAP) / 2);
  const weekPoints = MONDAY_FIRST.map((weekday) => {
    const value = records.weekdayMessages[weekday];
    return { label: WEEKDAY_SHORT[weekday], value: value ?? 0, untracked: value === null, future: false, partial: false };
  });
  drawBarChart(ctx, contentX, cursorY, chartWidth, CHART_HEIGHT, {
    title: 'Egy átlagos hét',
    note: 'üzenet/nap',
    color: COLORS.message,
    points: weekPoints,
    formatValue: (value) => formatNumber(Math.round(value)),
    emptyText: 'Még nincs elég adat.',
  });
  const hourPoints = records.hourVoice.map((value, hour) => ({
    label: hour % 6 === 0 ? `${hour}:00` : '',
    value: value ?? 0,
    untracked: value === null,
    future: false,
    partial: false,
  }));
  const secondX = contentX + chartWidth + GAP;
  drawBarChart(ctx, secondX, cursorY, contentX + contentWidth - secondX, CHART_HEIGHT, {
    title: 'Egy átlagos nap',
    note: 'fő voice-ban',
    color: COLORS.voice,
    points: hourPoints,
    formatValue: (value) => `${formatDecimal(value)} fő`,
    emptyText: 'Még nincs elég adat.',
  });
  cursorY += CHART_HEIGHT + GAP;

  drawLists(ctx, [
    { title: 'Legtöbbet írók', rows: rows.chatters ?? [], formatValue: (value) => formatNumber(value), barColor: 'rgba(59, 137, 224, 0.17)' },
    { title: 'Legtöbbet voice-ban', rows: rows.voiceUsers ?? [], formatValue: formatListDuration, barColor: 'rgba(196, 134, 31, 0.17)' },
    {
      title: 'Legaktívabb csatornák',
      rows: (rows.channels ?? []).map((row) => ({ ...row, name: cleanChannelName(row.name) })),
      formatValue: (value) => formatNumber(value),
      barColor: 'rgba(59, 137, 224, 0.17)',
      prefix: '#',
    },
  ], contentX, cursorY, contentWidth);
  cursorY += LIST_HEIGHT;

  const baseline = centeredBaseline(cursorY + FOOTER_HEIGHT / 2, 22);
  const totalText = `${formatNumber(records.totals.messages)} üzenet összesen`;
  const totalWidth = drawText(ctx, totalText, contentX + contentWidth - 4, baseline, { size: 22, weight: 500, color: COLORS.muted, align: 'right' });
  drawText(ctx, recordsFooterNote(records), contentX + 4, baseline, {
    size: 22, weight: 500, color: COLORS.muted, maxWidth: contentWidth - totalWidth - 40,
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  renderActivityCard,
  renderRecordsCard,
  recordDayLabel,
  formatDuration,
  formatListDuration,
  formatShortDate,
  formatTime,
  formatSigned,
  niceTicks,
  cleanChannelName,
};

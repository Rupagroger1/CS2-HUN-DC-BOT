// A szabályzat fejléce (trikolór CS2-logó): `node scripts/render-rules-logo.js [kimenet.png]`
// Kimenet: assets/rules/szabalyzat-logo.png (ezt küldi a bot a szabályzat-kártya tetején).
//
// Forrás a hivatalos CS2-logó vektoros változata (assets/rules/cs2-logo.svg, Wikimedia Commons, közkincs), így a
// betűk bármekkora felbontásban hibátlanul élesek. A színhatárok a „2” töréspontjaihoz igazodnak: a piros ott ér
// véget, ahol a „2” felső szára lefelé fordul (a szár belső vonalának alsó széle), a zöld ott kezdődik, ahol az alsó
// szár indul (az alsó szár belső vonalának felső széle) – a vonalakat az SVG-ből olvassuk ki. A COUNTER és a STRIKE
// ugyanezeken a vonalakon vált színt. A színek fentről megvilágított átmenetet kapnak; vékony felső fényél és alsó
// belső árnyék (domborítás), halvány ferde csillanás, sötét körvonal, vetett árnyék és lágy színes fény.
//
// Fejlesztői gépen futtatandó (az SVG-t a szerveren nem rajzoljuk).
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, loadImage } = require('@napi-rs/canvas');

const RULES_DIR = path.join(__dirname, '..', 'assets', 'rules');
const SVG_PATH = path.join(RULES_DIR, 'cs2-logo.svg');
const OUTPUT_PATH = process.argv[2] ? path.resolve(process.argv[2]) : path.join(RULES_DIR, 'szabalyzat-logo.png');

// A logó (betűtest) szélessége pixelben; minden hatás ehhez arányosan méreteződik (U = 1 az 1440 széles eredetin).
const LOGO_WIDTH = 5760;
const U = LOGO_WIDTH / 1440;
const PAD = Math.round(28 * U);
// Az SVG nézetmérete (viewBox 0 0 556 114).
const VIEW_HEIGHT = 114;

const COLORS = {
  red: ['rgb(255,24,50)', 'rgb(204,4,34)'],
  white: ['rgb(255,255,255)', 'rgb(236,240,246)'],
  green: ['rgb(38,214,88)', 'rgb(12,142,56)'],
};

function layer(width, height) {
  const canvas = createCanvas(width, height);
  return [canvas, canvas.getContext('2d')];
}

// A vektoros logó fehér maszkként, a kért méretben.
async function renderMask(width, height) {
  const svg = fs.readFileSync(SVG_PATH, 'utf8')
    .replace(/fill="#1E202F"/g, 'fill="#FFFFFF"')
    .replace(/stroke="#1E202F"/g, 'stroke="#FFFFFF"')
    .replace(/width="556"/, `width="${width}"`)
    .replace(/height="114"/, `height="${height}"`);
  const image = await loadImage(Buffer.from(svg));
  const [mask, ctx] = layer(width, height);
  ctx.drawImage(image, 0, 0, width, height);
  return mask;
}

function tinted(source, fill) {
  const [canvas, ctx] = layer(source.width, source.height);
  ctx.drawImage(source, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

// Él: a maszk és az eltolt önmaga különbsége (felső fényél / alsó belső árnyék), enyhén elmosva.
function edge(mask, dy, fill, blurPx) {
  const [canvas, ctx] = layer(mask.width, mask.height);
  ctx.drawImage(mask, 0, 0);
  ctx.globalCompositeOperation = 'destination-out';
  ctx.drawImage(mask, 0, dy);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const [soft, sctx] = layer(mask.width, mask.height);
  sctx.filter = `blur(${blurPx}px)`;
  sctx.drawImage(canvas, 0, 0);
  return soft;
}

// A „2” (körvonalas útvonal) vízszintes szakaszainak y-értékei és a vonalvastagság, SVG-egységben. Fentről lefelé:
// felső szár külső és belső vonala, középső szár két vonala, alsó szár belső és külső vonala.
function twoOutline() {
  const svg = fs.readFileSync(SVG_PATH, 'utf8');
  const element = svg.match(/<path[^>]*stroke="[^"]*"[^>]*>/);
  if (!element) throw new Error('nem találom a „2” körvonalát az SVG-ben');
  const d = element[0].match(/\sd="([^"]+)"/)[1];
  const strokeWidth = Number(element[0].match(/stroke-width="([\d.]+)"/)?.[1] ?? 0);
  const tokens = d.match(/[A-Za-z]|-?[\d.]+/g);
  const lines = new Set();
  let command = null;
  let y = 0;
  for (let i = 0; i < tokens.length;) {
    if (/[A-Za-z]/.test(tokens[i])) { command = tokens[i]; i += 1; continue; }
    if (command === 'M' || command === 'L') { y = Number(tokens[i + 1]); i += 2; }
    else if (command === 'H') { lines.add(y); i += 1; }
    else if (command === 'V') { y = Number(tokens[i]); i += 1; }
    else if (command === 'C') { y = Number(tokens[i + 5]); i += 6; }
    else if (command === 'Z' || command === 'z') { i += 1; }
    else throw new Error(`váratlan SVG-parancs a „2” útvonalában: ${command}`);
  }
  const ys = [...lines].sort((a, b) => a - b);
  if (ys.length < 4) throw new Error(`a „2” útvonalában ${ys.length} vízszintes vonal van, legalább 4 kellene`);
  return { ys, strokeWidth };
}

async function render() {
  const w = LOGO_WIDTH;
  const h = Math.round(LOGO_WIDTH * 114 / 556);
  const mask = await renderMask(w, h);

  // Színhatárok a „2” töréspontjain: a felső szár belső vonalának alsó széle, az alsó szár belső vonalának felső széle.
  const { ys, strokeWidth } = twoOutline();
  const toPx = (value) => value * h / VIEW_HEIGHT;
  const redEnd = toPx(ys[1] + strokeWidth / 2);
  const greenStart = toPx(ys[ys.length - 2] - strokeWidth / 2);
  console.log(`A „2” vonalai: ${ys.join(', ')} (vastagság ${strokeWidth}); határok: ${redEnd.toFixed(1)} és ${greenStart.toFixed(1)} px (magasság ${h})`);

  // Színezett betűtest: három vízszintes sáv, mindegyik fentről megvilágított átmenettel.
  const [color, cctx] = layer(w, h);
  const band = (y0, y1, [top, bottom]) => {
    const gradient = cctx.createLinearGradient(0, y0, 0, y1);
    gradient.addColorStop(0, top);
    gradient.addColorStop(1, bottom);
    cctx.fillStyle = gradient;
    cctx.fillRect(0, y0, w, y1 - y0);
  };
  band(0, redEnd, COLORS.red);
  band(redEnd, greenStart, COLORS.white);
  band(greenStart, h, COLORS.green);
  cctx.globalCompositeOperation = 'destination-in';
  cctx.drawImage(mask, 0, 0);

  // Domborítás és csillanás a betűtesten belül.
  cctx.globalCompositeOperation = 'source-atop';
  cctx.drawImage(edge(mask, 2.5 * U, 'rgba(255,255,255,0.6)', 0.6 * U), 0, 0);
  cctx.drawImage(edge(mask, -3 * U, 'rgba(0,0,0,0.32)', 1 * U), 0, 0);
  const sheen = cctx.createLinearGradient(w * 0.2, 0, w * 0.36, h);
  sheen.addColorStop(0, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0.1)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  cctx.fillStyle = sheen;
  cctx.fillRect(0, 0, w, h);
  cctx.globalCompositeOperation = 'source-over';

  // Összeállítás margóval (az elmosás sehol sem vágódik el): vetett árnyék, színes fény, sötét körvonal, betűtest.
  const W = w + PAD * 2;
  const H = h + PAD * 2;
  const padded = (source, dx = 0, dy = 0) => {
    const [canvas, ctx] = layer(W, H);
    ctx.drawImage(source, PAD + dx, PAD + dy);
    return canvas;
  };
  const blurred = (source, blurPx) => {
    const [canvas, ctx] = layer(W, H);
    ctx.filter = `blur(${blurPx}px)`;
    ctx.drawImage(source, 0, 0);
    return canvas;
  };
  const [out, octx] = layer(W, H);
  octx.globalAlpha = 0.7;
  octx.drawImage(blurred(padded(tinted(mask, '#000000'), 0, 6 * U), 7 * U), 0, 0);
  octx.globalAlpha = 0.3;
  octx.drawImage(blurred(padded(color), 13 * U), 0, 0);
  octx.globalAlpha = 1;
  const outline = tinted(mask, '#0b0d12');
  const radius = 2.5 * U;
  for (let step = 0; step < 32; step += 1) {
    const angle = (step / 32) * Math.PI * 2;
    octx.drawImage(outline, PAD + Math.cos(angle) * radius, PAD + Math.sin(angle) * radius);
  }
  octx.drawImage(color, PAD, PAD);
  return out.encode('png');
}

render()
  .then((png) => {
    fs.writeFileSync(OUTPUT_PATH, png);
    console.log(`Kész: ${path.relative(process.cwd(), OUTPUT_PATH)} (${Math.round(png.length / 1024)} KB)`);
  })
  .catch((error) => {
    console.error(`A logó renderelése sikertelen: ${error.message}`);
    process.exitCode = 1;
  });

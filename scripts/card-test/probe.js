// Kártyamérő: a többi próba (gazdasági, nyereményjáték, /stat, téli téma) alatt csendben feljegyzi a kártyák minden
// szövegét (betűméret, szín, átlátszóság) és a sugárirányú fényfoltok festését. Az értékelés: scripts/card-test/check.js.
//
//   CARD_PROBE_OUT=/tmp/kartyak.jsonl NODE_OPTIONS="--require ./scripts/card-test/probe.js" node scripts/season-test/season.js
//
// Ha a CARD_PROBE_OUT nincs megadva, vagy a canvas csomag még nincs telepítve, nem csinál semmit.
const fs = require('fs');
const path = require('path');

const OUT = process.env.CARD_PROBE_OUT;
let canvasModule = null;
if (OUT) {
  try {
    canvasModule = require(require.resolve('@napi-rs/canvas', { paths: [path.join(__dirname, '..', '..')] }));
  } catch {
    canvasModule = null;
  }
}

if (canvasModule) {
  const records = [];
  const gradients = new WeakMap();
  let patched = false;

  const where = () => {
    for (const line of new Error().stack.split('\n')) {
      const match = /src\/(?:services\/)?([A-Za-z]+\.js):(\d+)/.exec(line);
      if (match && !/blackjackCard\.js:(9\d|1[0-4]\d)\b/.test(line)) return `${match[1]}:${match[2]}`;
    }
    return '?';
  };

  const patch = (ctx) => {
    if (patched) return;
    patched = true;
    const proto = Object.getPrototypeOf(ctx);
    for (const name of ['fillText', 'strokeText']) {
      const original = proto[name];
      proto[name] = function probedText(text, ...rest) {
        try {
          if (this.canvas?.width >= 1000 && String(text).trim()) {
            const style = name === 'fillText' ? this.fillStyle : this.strokeStyle;
            records.push({
              kind: 'text',
              at: where(),
              text: String(text).slice(0, 48),
              px: Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? 0),
              color: typeof style === 'string' ? style : 'gradient',
              globalAlpha: this.globalAlpha ?? 1,
              width: this.canvas.width,
            });
          }
        } catch {
          // A mérés soha nem zavarhatja a rajzolást.
        }
        return original.call(this, text, ...rest);
      };
    }
    const originalRadial = proto.createRadialGradient;
    proto.createRadialGradient = function probedRadial(x0, y0, r0, x1, y1, r1) {
      const gradient = originalRadial.call(this, x0, y0, r0, x1, y1, r1);
      gradients.set(gradient, { x: x1, y: y1, r: r1 });
      return gradient;
    };
    const originalFillRect = proto.fillRect;
    proto.fillRect = function probedFillRect(x, y, w, h) {
      try {
        const g = gradients.get(this.fillStyle);
        const W = this.canvas?.width ?? 0;
        const H = this.canvas?.height ?? 0;
        const t = this.getTransform();
        if (g && W >= 1000 && t.a === 1 && t.d === 1 && t.b === 0 && t.c === 0) {
          records.push({
            kind: 'glow', at: where(), W, H,
            rect: { x: x + t.e, y: y + t.f, w, h },
            spot: { x: g.x + t.e, y: g.y + t.f, r: g.r },
          });
        }
      } catch {
        // lásd fent
      }
      return originalFillRect.call(this, x, y, w, h);
    };
  };

  const realCreate = canvasModule.createCanvas;
  canvasModule.createCanvas = function createCanvas(...args) {
    const canvas = realCreate.apply(this, args);
    try { patch(canvas.getContext('2d')); } catch { /* lásd fent */ }
    return canvas;
  };

  process.on('exit', () => {
    if (records.length) fs.appendFileSync(OUT, `${records.map((r) => JSON.stringify(r)).join('\n')}\n`);
  });
}

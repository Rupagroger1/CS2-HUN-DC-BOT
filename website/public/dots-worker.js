// CS2 HUN – a pontmező rajzolója külön szálon (2026-12-22). A dots.js számolja a pontok helyét, ez csak kirajzolja őket.
//
// Miért külön szálon: egy WebGL-vászon első képkockája (a környezet létrehozása, a shaderek fordítása, az első átadás a
// képernyőnek) a fő szálon 50–200 ms-ra megállította az oldalt, minden oldalváltáskor. Itt a fő szál ebből semmit sem érez.
//
// Egy WebGL-környezet egy saját, láthatatlan vásznon rajzol, a kész képet a látható vásznak egyikére adja át (bitmaprenderer).
// Két látható vászon van: a főoldal vándorló vásznát úgy lehet arrébb tenni, hogy az új helyére előbb a rejtett vászon
// rajzolódik meg, és csak utána cserél a dots.js (így egy képkockára sem látszik rossz helyen a kép).
//
// Üzenetek (dots.js → ide):
//   init   { canvases, vertex, fragment, palette }       válasz: { type: 'ready', ok }
//   size   { width, height }                               a rajzolás mérete eszközpixelben
//   draw   { target, scene, data? }                        data: új ponttömb (Float32Array), ha változott; válasz: 'buffer'
//   (reveal: true esetén, ha kész, a válasz { type: 'drawn', id }: a dots.js ekkor cseréli a látható vásznat)
'use strict';

let gl = null;
let surface = null;
let outputs = [];
let uniforms = null;
let count = 0;

function setup({ canvases, vertex, fragment, palette }) {
  outputs = canvases.map((canvas) => canvas.getContext('bitmaprenderer'));
  surface = new OffscreenCanvas(1, 1);
  gl = surface.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'low-power' });
  if (!gl || outputs.some((output) => !output)) return false;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  const look = gl.getAttribLocation(program, 'a_look');
  const dot = gl.getAttribLocation(program, 'a_dot');
  gl.enableVertexAttribArray(dot);
  gl.enableVertexAttribArray(look);
  gl.vertexAttribPointer(dot, 4, gl.FLOAT, false, 24, 0);
  gl.vertexAttribPointer(look, 2, gl.FLOAT, false, 24, 16);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);
  const at = (name) => gl.getUniformLocation(program, name);
  uniforms = { view: at('u_view'), origin: at('u_origin'), shift: at('u_shift'), dpr: at('u_dpr'), edges: at('u_edges'), kinds: at('u_kinds'), gain: at('u_gain') };
  gl.uniform4fv(at('u_palette'), palette);
  return true;
}

function draw({ target, scene, data }) {
  if (data) {
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    count = data.length / 6;
    // A tömb visszamegy a dots.js-nek, hogy a következő képkockához ne kelljen újat foglalni.
    postMessage({ type: 'buffer', data }, [data.buffer]);
  }
  const u = uniforms;
  gl.viewport(0, 0, surface.width, surface.height);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.uniform2f(u.view, scene.width, scene.height);
  gl.uniform2f(u.origin, scene.x, scene.y);
  gl.uniform2f(u.shift, scene.shiftX, scene.shiftY);
  gl.uniform1f(u.dpr, scene.dpr);
  gl.uniform1fv(u.edges, scene.edges);
  gl.uniform1fv(u.kinds, scene.kinds);
  gl.uniform1fv(u.gain, scene.gain);
  if (count) gl.drawArrays(gl.POINTS, 0, count);
  outputs[target].transferFromImageBitmap(surface.transferToImageBitmap());
}

self.onmessage = ({ data: message }) => {
  try {
    if (message.type === 'init') {
      postMessage({ type: 'ready', ok: setup(message) });
    } else if (!gl) {
      // Sikertelen indulás után a dots.js már a saját rajzolójára váltott.
    } else if (message.type === 'size') {
      surface.width = message.width;
      surface.height = message.height;
    } else if (message.type === 'draw') {
      draw(message);
      if (message.reveal) postMessage({ type: 'drawn', id: message.id });
    }
  } catch {
    gl = null;
    postMessage({ type: 'ready', ok: false });
  }
};

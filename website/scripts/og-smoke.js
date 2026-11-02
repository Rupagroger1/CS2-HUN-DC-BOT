// A főoldali hero füstje (WebGL). A cím a CS2 füstjében áll: betöltéskor egy füstgránát pukkan, a füst a cím fölött kissé
// megritkul (olvasható maradjon), és lassan gomolyog. Mögötte egy távolabbi, lassabb, halvány füstréteg mélységet ad. A füstöt
// bal lent meleg (T, tűz), jobb fent hideg (CT, jég) fény világítja meg; a fények lassan „lélegeznek” és vándorolnak. A cím a
// füst előtt áll, és megvilágítja a körülötte lévő füstöt (fent hideg fehér, az „ötödik” sora körül tűzszínű fény).
//
// Csak akkor rajzol, ha a hero látszik és a lap előtérben van. Asztali gépen kb. 1,25 megapixeles vásznon rajzol (a CSS-méret
// kb. 80%-a), nagy frissítésű monitoron is legfeljebb kb. 75 képet másodpercenként; ha a gép 45 kép/mp alatt marad, kisebb
// felbontásra vált. „Csökkentett mozgás” rendszerbeállításnál (Windowsban a kikapcsolt „Animációs effektusok”, amit a
// „legjobb teljesítmény” beállítás is észrevétlenül kikapcsol, így sok játékosnál ez az alap) a füst nem áll meg, csak
// nyugodtabb: lassabban gomolyog, nincs gránátpukkanás. A lábléc gombjával kikapcsolt mozgásnál vagy WebGL nélkül a hero egy
// állóképet mutatott (.is-still → a régi img/hero-smoke.webp; ma a public/img/smoke-mono.webp a fekete-fehér változata); ha a WebGL menet közben elveszik, a böngésző helyreállítása után a füst
// visszajön. ?debug: a hero sarkában kiírja, élő-e a füst (képkocka/mp, felbontás), és ha nem, miért (window.__smoke is).
(() => {
  'use strict';

  const root = document.documentElement;
  const hero = document.querySelector('[data-hero]');
  const canvas = hero?.querySelector('[data-smoke]');
  const title = hero?.querySelector('[data-smoke-title]');
  if (!hero || !canvas || !title) return;

  const calm = root.dataset.calm === 'on';
  const debug = new URLSearchParams(location.search).has('debug');
  const STATES = {
    live: 'Füst: élő',
    calm: 'Füst: élő, nyugodt mód (a gépen ki vannak kapcsolva az animációs effektusok)',
    off: 'Füst: állókép – a lábléc gombjával ki vannak kapcsolva az animációk',
    nogl: 'Füst: állókép – a böngésző nem ad WebGL-t (pl. ki van kapcsolva a grafikus gyorsítás)',
    shader: 'Füst: állókép – a videokártya nem tudta lefordítani a füstöt',
    lost: 'Füst: állókép – elveszett a WebGL, a böngésző helyreállítására vár',
  };
  let badge = null;
  let stats = '';
  // Az állapot a hero data-smoke-state jellemzőjébe kerül; ?debug módban a sarokban ki is írjuk (élő füstnél a
  // képkocka/mp-vel és a felbontással együtt).
  const report = (state) => {
    hero.dataset.smokeState = state;
    if (!debug) return;
    if (!badge) {
      badge = document.createElement('p');
      badge.className = 'hero__debug';
      hero.append(badge);
    }
    badge.textContent = (STATES[state] || state) + (state === 'live' || state === 'calm' ? stats : '');
  };
  const still = (reason) => {
    hero.classList.remove('is-smoke');
    hero.classList.add('is-still');
    report(reason);
  };
  if (root.dataset.motion === 'off') {
    still('off');
    return;
  }

  const GL_OPTIONS = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'default' };
  let gl = null;
  for (const kind of ['webgl', 'experimental-webgl']) {
    try {
      gl = canvas.getContext(kind, GL_OPTIONS);
    } catch {
      gl = null;
    }
    if (gl) break;
  }
  if (!gl) {
    still('nogl');
    return;
  }

  const VERTEX = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';

  // 3D simplex zaj: Ashima Arts / Stefan Gustavson (MIT licenc). A füst sűrűsége tartománytorzított zajból (fbm) és
  // „gomolygó” rétegből áll; a fény a sűrűség meredekségéből jön (egy képponttal arrébb vett mintákból). A végén finom
  // zaj (dither) tünteti el a sötét átmenetek sávosodását.
  const FRAGMENT = `precision highp float;
uniform vec2 uRes;
uniform float uTime, uPop, uThin, uBump;
uniform vec2 uPopC;
uniform vec4 uTitle;
uniform vec4 uLight;
uniform vec2 uGain;
uniform float uGlow;
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;}
vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1./6.,1./3.);const vec4 D=vec4(0.,.5,1.,2.);
  vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
  float n_=.142857142857;vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.*x_);
  vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.+1.;vec4 s1=floor(b1)*2.+1.;vec4 sh=-step(h,vec4(0.));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.);m=m*m;
  return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
float fbm(vec3 p){float s=0.,a=.5;for(int i=0;i<6;i++){s+=a*snoise(p);p=p*2.03+vec3(1.7,9.2,3.1);a*=.5;}return s;}
float fbm3(vec3 p){float s=0.,a=.5;for(int i=0;i<3;i++){s+=a*snoise(p);p=p*2.07+vec3(5.1,1.3,7.7);a*=.5;}return s;}
float field(vec2 p,vec2 w,float t){
  float n=fbm(vec3(p*1.9+w*1.15+vec2(t*.026,-t*.008),t*.045));
  float b=1.-abs(snoise(vec3(p*4.2+w*.9,t*.06)));
  return (n*.5+.5)*.9+b*.22-.06;
}
void main(){
  vec2 f=gl_FragCoord.xy;float S=uRes.y;vec2 p=f/S;float t=uTime;
  vec3 q=vec3(p*1.15+vec2(t*.016,t*.005),t*.028);
  vec2 w=vec2(fbm3(q),fbm3(q+vec3(4.1,7.3,1.9)));
  float d=field(p,w,t);
  float e=1./S;
  vec2 g=vec2(field(p+vec2(e,0.),w,t)-d,field(p+vec2(0.,e),w,t)-d)*uBump;
  vec2 pc=uPopC/S;float R=uPop*2.6;
  float pop=1.-smoothstep(R*.62,R,length(p-pc)+(d*2.-1.)*.22);
  vec2 t0=uTitle.xy/S,t1=uTitle.zw/S;vec2 dq=max(max(t0-p,p-t1),0.);
  float thin=mix(1.,uThin,1.-smoothstep(0.,min(.22,(t1.y-t0.y)*.45),length(dq)));
  float dens=smoothstep(.3,.74,d)*pop*thin;
  vec3 nr=normalize(vec3(-g,1.));
  vec2 uv=f/uRes;
  float warm=smoothstep(1.25,0.,length((uv-uLight.xy)*vec2(1.,1.25)))*uGain.x;
  float cool=smoothstep(1.25,0.,length((uv-uLight.zw)*vec2(1.,1.25)))*uGain.y;
  float lw=max(dot(nr,normalize(vec3(-.75,-.55,.55))),0.);
  float lc=max(dot(nr,normalize(vec3(.75,.6,.5))),0.);
  vec3 col=mix(vec3(.15,.16,.19),vec3(.69,.71,.76),smoothstep(.2,.95,d));
  col*=.64+.36*nr.z;
  col+=vec3(1.,.42,.15)*lw*warm*.85;
  col+=vec3(.28,.57,1.)*lc*cool*.7;
  col+=vec3(1.,.46,.2)*warm*.08+vec3(.2,.45,1.)*cool*.07;
  float tl=exp(-length(dq)*7.)*uGlow;
  float ty=clamp((p.y-t0.y)/max(t1.y-t0.y,.001),0.,1.);
  vec3 tc=mix(vec3(1.,.5,.22),vec3(.82,.88,1.),smoothstep(.22,.42,ty));
  col+=tc*tl*(.26+.2*nr.z);
  float a=dens*.95;
  float bk=fbm3(vec3(p*.8+vec2(-t*.012,t*.006),t*.022+11.));
  float ba=smoothstep(-.05,.6,bk)*.3*pop*thin;
  vec3 bc=vec3(.2,.21,.25)+vec3(.55,.25,.1)*warm*.35+vec3(.12,.24,.5)*cool*.35+tc*tl*.3;
  col=mix(col,col*col*(3.-2.*clamp(col,0.,1.)),.22);
  vec3 rgb=col*a+bc*ba*(1.-a);
  float alpha=a+ba*(1.-a);
  float vig=smoothstep(1.2,.3,length((uv-vec2(.5,.56))*vec2(1.,.82)));
  rgb*=mix(.8,1.03,vig);
  rgb+=(fract(52.9829189*fract(dot(f,vec2(.06711056,.00583715))))-.5)/255.;
  gl_FragColor=vec4(clamp(rgb,0.,alpha),alpha);
}`;

  const compile = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader');
    return shader;
  };
  // A program és a puffer felépítése; induláskor és elveszett WebGL-környezet helyreállítása után fut.
  const U = {};
  const setupGL = () => {
    try {
      const program = gl.createProgram();
      gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'link');
      gl.useProgram(program);
      // Egyetlen, a képernyőt lefedő háromszög.
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const attribute = gl.getAttribLocation(program, 'p');
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, 2, gl.FLOAT, false, 0, 0);
      for (const name of ['uRes', 'uTime', 'uPop', 'uThin', 'uBump', 'uPopC', 'uTitle', 'uLight', 'uGain', 'uGlow']) U[name] = gl.getUniformLocation(program, name);
      gl.clearColor(0, 0, 0, 0);
      return true;
    } catch (error) {
      console.warn('hero-smoke:', error);
      return false;
    }
  };
  if (!setupGL()) {
    still('shader');
    return;
  }

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const smooth = (edge0, edge1, x) => {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const easeOut = (t) => 1 - (1 - clamp(t, 0, 1)) ** 3;

  // A vászon felbontása a CSS-méret töredéke: asztali gépen legfeljebb a 80%-a és kb. 1,25 megapixel (a hero a szalaggal
  // együtt; a füst így éles, a fény finom rajzolata is látszik), lassú gépen kevesebb. Érintőképernyős eszközön (telefon,
  // tablet) kisebb a keret, és elég 30 kép másodpercenként (a füst lassan mozog, így nem látszik, de kíméli az akkumulátort).
  // Asztali gépen akkor számít lassúnak egy képkocka, ha nem éri el a kb. 45 képet másodpercenként.
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const PIXEL_BUDGET = touch ? 420_000 : 3_000_000;
  const DPR_SHARE = touch ? 0.75 : 1;
  const MIN_FRAME_MS = touch ? 31 : 0;
  const SLOW_FRAME_MS = touch ? 59 : 22;
  // Nagy frissítésű (120–240 Hz-es) monitoron nem rajzolunk minden képkockát, hanem egyenletes ütemben minden 2. (3., 4.)
  // képkockát, így legfeljebb kb. 75 kép/mp: a lassan gomolygó füstön ez nem látszik, a videokártya terhelése a felére esik.
  const MIN_DESKTOP_GAP_MS = 15;
  // Asztali gépen 80%-os felbontással indul; ha az első másodpercekben folyékony, natív (éles, „4K”) felbontásra vált, ha
  // lassú, lejjebb lép. Egy visszalépés után már nem vált újra fel, így nem ugrál. ?debug&q=0.5: rögzített minőség (próbához).
  const forced = debug ? Number(new URLSearchParams(location.search).get('q')) : 0;
  let quality = forced > 0 ? clamp(forced, 0.3, 1) : touch ? 1 : 0.8;
  let settled = forced > 0;
  let scale = 0.5;
  let cssW = 0;
  let cssH = 0;
  let titleBox = [0, 0, 0, 0];
  let start = 0;
  let raf = 0;
  let visible = true;
  let running = false;
  let lost = false;
  let frames = 0;
  let slowFrames = 0;
  let lastFrame = 0;
  let lastDraw = 0;
  let rafGap = 16.7;
  let lastRaf = 0;
  let skipped = 0;
  let fpsFrames = 0;
  let fpsSince = 0;

  function measure() {
    const rect = hero.getBoundingClientRect();
    cssW = rect.width;
    cssH = rect.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const budget = Math.sqrt(PIXEL_BUDGET / Math.max(1, cssW * cssH));
    // Asztali gépen a kijelző tényleges felbontásáig (retinán is éles), telefonon legfeljebb a CSS-felbontásig.
    scale = clamp(Math.min(dpr * DPR_SHARE, budget) * quality, 0.28, touch ? 1 : dpr);
    const width = Math.max(2, Math.round(cssW * scale));
    const height = Math.max(2, Math.round(cssH * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    // A cím doboza a vászon (WebGL) koordinátáiban, alulról mérve. (Görgetéskor a cím finoman elúszik; ezt nem követjük.)
    const box = title.getBoundingClientRect();
    const titleTop = box.top - rect.top;
    titleBox = [
      (box.left - rect.left) * scale,
      (cssH - (titleTop + box.height)) * scale,
      (box.right - rect.left) * scale,
      (cssH - titleTop) * scale,
    ];
  }

  const now = () => (performance.now() - start) / 1000;

  function frame(time) {
    raf = 0;
    if (!running || !visible || document.hidden || lost) return;
    if (MIN_FRAME_MS) {
      if (time - lastDraw < MIN_FRAME_MS) {
        raf = requestAnimationFrame(frame);
        return;
      }
    } else {
      const gap = time - lastRaf;
      if (lastRaf && gap > 0 && gap < 100) rafGap += (gap - rafGap) * 0.1;
      lastRaf = time;
      if (++skipped < Math.ceil(MIN_DESKTOP_GAP_MS / rafGap)) {
        raf = requestAnimationFrame(frame);
        return;
      }
      skipped = 0;
    }
    lastDraw = time;
    const t = now();

    // A gránát pukkanása után mérve: lassú gépen kisebb felbontásra váltunk (legfeljebb háromszor), gyors gépen egyszer
    // natívra (asztali gépen).
    if (lastFrame && t > 2.5 && !forced && (quality > 0.56 || !settled)) {
      frames += 1;
      if (time - lastFrame > SLOW_FRAME_MS) slowFrames += 1;
      if (frames >= 45) {
        if (slowFrames > 22 && quality > 0.56) {
          quality *= 0.75;
          settled = true;
          measure();
        } else if (slowFrames <= 3 && !settled && quality < 1) {
          quality = 1;
          settled = true;
          measure();
        } else if (quality >= 1) {
          settled = true;
        }
        frames = 0;
        slowFrames = 0;
      }
    }
    lastFrame = time;

    // A cím fölött a füst már a pukkanás közben megritkul, így a cím pár másodperc után jól olvasható (eddig csak kb. 5 mp
    // után volt az). Nyugodt módban nincs pukkanás: a füst már ott van, a cím fölött megritkulva, és lassabban gomolyog.
    const pop = calm ? 1 : easeOut(t / 1.9);
    const thin = calm ? 0.45 : 1 - 0.55 * smooth(1, 3.4, t);
    const drift = calm ? t * 0.4 : t;

    // A tűz- és a jégfény lassan „lélegzik” és vándorol (a tűz kicsit élénkebben, mint a láng).
    const warmGain = 1 + 0.1 * Math.sin(drift * 0.37) + 0.05 * Math.sin(drift * 0.91 + 1.7);
    const coolGain = 1 + 0.07 * Math.sin(drift * 0.29 + 0.8);

    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform1f(U.uTime, drift + 12);
    gl.uniform1f(U.uPop, pop);
    gl.uniform1f(U.uThin, thin);
    gl.uniform1f(U.uBump, canvas.height * 0.09);
    gl.uniform2f(U.uPopC, canvas.width * 0.5, canvas.height * 0.36);
    gl.uniform4fv(U.uTitle, titleBox);
    gl.uniform4f(
      U.uLight,
      -0.05 + 0.05 * Math.sin(drift * 0.07),
      -0.05 + 0.04 * Math.sin(drift * 0.09 + 1),
      1.05 + 0.05 * Math.sin(drift * 0.06 + 2),
      1.05 + 0.04 * Math.sin(drift * 0.08 + 0.5),
    );
    gl.uniform2f(U.uGain, warmGain, coolGain);
    // A cím fénye a körülötte lévő füstön: a cím CSS-fényével együtt gyúl fel, lassan lüktet, és görgetéskor (ahogy a cím
    // elúszik) elhalványul.
    const scrolled = cssH ? clamp(window.scrollY / cssH, 0, 1) : 0;
    const glow = (calm ? 1 : smooth(1, 2.6, t)) * (0.9 + 0.1 * Math.sin(drift * 0.55)) * (1 - smooth(0, 0.45, scrolled));
    gl.uniform1f(U.uGlow, glow);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // ?debug: képkocka/mp és felbontás a sarokban, másodpercenként frissítve.
    if (debug) {
      fpsFrames += 1;
      if (time - fpsSince >= 1000) {
        if (fpsSince) stats = ` · ${Math.round((fpsFrames * 1000) / (time - fpsSince))} kép/mp · felbontás ${Math.round(scale * 100)}%`;
        fpsSince = time;
        fpsFrames = 0;
        report(hero.dataset.smokeState);
      }
    }
    raf = requestAnimationFrame(frame);
  }

  const kick = () => {
    if (running && visible && !document.hidden && !lost && !raf) {
      lastFrame = 0;
      raf = requestAnimationFrame(frame);
    }
  };

  // Elveszett WebGL-környezet (pl. a videokártya-illesztő újraindult): addig állókép, amíg a böngésző helyre nem állítja.
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    lost = true;
    cancelAnimationFrame(raf);
    raf = 0;
    still('lost');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    if (!setupGL()) {
      still('shader');
      return;
    }
    lost = false;
    hero.classList.remove('is-still');
    hero.classList.add('is-smoke');
    report(calm ? 'calm' : 'live');
    measure();
    kick();
  });

  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      kick();
    }).observe(hero);
  }
  document.addEventListener('visibilitychange', kick);
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (running) measure(); }).observe(hero);
  document.fonts?.ready.then(() => { if (running) measure(); });

  measure();
  start = performance.now();
  running = true;
  hero.classList.add('is-smoke');
  report(calm ? 'calm' : 'live');
  kick();

  if (debug) {
    window.__smoke = { get scale() { return scale; }, get quality() { return quality; }, get settled() { return settled; }, get state() { return hero.dataset.smokeState; } };
  }
})();

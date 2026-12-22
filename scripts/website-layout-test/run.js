// Weboldal-elrendezés próba (2026-12-10): minden oldalt több képernyőszélességen betölt (telefon, tablet, laptop, 80%-os
// nagyítás), és kigyűjti, hol lóg ki vagy vágódik le valami: vízszintes görgetés, a dobozából vagy a szülőjéből kilógó
// elem, egy overflow: hidden ős által levágott szöveg, JS-hibák. A helyi website/public fájljait szolgálja ki, az
// /api/ kéréseket az élő cs2hun.hu-ról veszi (valódi nevekkel, hosszú rangokkal).
//
//   node scripts/website-layout-test/run.js                 (minden oldal, alapszélességek)
//   PAGES=/1v1,/ WIDTHS=360,1280 node scripts/website-layout-test/run.js
//
// A szándékosan oldalra görgethető sávok (pl. .showcase__tabs, .chips, a skinválasztó .sk__nav sávja telefonon) kimaradnak,
// és a főoldal térképe is, amely széles képernyőn szándékosan a tartalomsávon túl, jobbra nő. Kilépési kód: 1, ha van hiba.
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const root = process.argv[2] || path.join(__dirname, '..', '..', 'website', 'public');
const IGNORE = /showcase__tabs|div\.chips|SZÜLŐBŐL: nav\.sk__nav|SZÜLŐBŐL: div\.slot\.hero__map|Transition was aborted/;
const pages = (process.env.PAGES || '/,/1v1,/1v1-toplista,/1v1-elo,/toplista,/heti-toplista,/kozosseg,/skins,/parancsok,/gyik,/bot,/discord,/miert,/modok,/rolunk,/szabalyzat,/tamogatas,/biztonsag,/csapattars-keresese,/parositas,/kartya,/jatekos/ronin,/nincs-ilyen').split(',');
const widths = (process.env.WIDTHS || '360,390,430,768,1024,1100,1280,1366,1440,2400').split(',').map(Number);
const cache = new Map();
async function live(url) { if (!cache.has(url)) { const r = await fetch(url); cache.set(url, { status: r.status, body: Buffer.from(await r.arrayBuffer()), ct: r.headers.get('content-type') }); } return cache.get(url); }
// A játékosprofil: a helyi sablon a toplista első helyezettjének élő adataival (a /jatekos/<bármi> ezt mutatja).
let profile;
function profilePage() {
  profile ??= (async () => {
    const { renderProfilePage } = await import(path.join(root, '..', 'lib', 'arenaApi.js'));
    const stats = JSON.parse((await live('https://cs2hun.hu/api/stats')).body);
    const { slug } = stats.arena.top[0];
    const data = JSON.parse((await live(`https://cs2hun.hu/api/arena/profile?slug=${slug}`)).body);
    return renderProfilePage(fs.readFileSync(path.join(root, 'jatekos.html'), 'utf8'), { slug, ...data });
  })();
  return profile;
}
(async () => {
  const b = await chromium.launch();
  const results = [];
  for (const w of widths) {
    const ctx = await b.newContext({ viewport: { width: w, height: 900 } });
    await ctx.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (u.hostname !== 'cs2hun.local') return route.abort();
      if (u.pathname.startsWith('/jatekos/')) return route.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: await profilePage() });
      if (u.pathname.startsWith('/api/') || u.pathname.startsWith('/og/')) {
        const r = await live('https://cs2hun.hu' + u.pathname + u.search);
        let body = r.body;
        return route.fulfill({ status: r.status, body, headers: { 'content-type': r.ct || 'application/json' } });
      }
      let f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
      if (!fs.existsSync(path.join(root, f)) && fs.existsSync(path.join(root, f + '.html'))) f += '.html';
      f = path.join(root, f);
      if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) return route.fulfill({ status: 404, path: path.join(root, '404.html'), headers: { 'content-type': 'text/html' } });
      const ext = path.extname(f);
      const ct = { '.css': 'text/css', '.js': 'application/javascript', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg' }[ext];
      return route.fulfill({ path: f, headers: ct ? { 'content-type': ct } : {} });
    });
    for (const pg of pages) {
      const p = await ctx.newPage();
      const errs = [];
      p.on('pageerror', (e) => errs.push(String(e.message).slice(0, 150)));
      try { await p.goto('http://cs2hun.local' + pg, { waitUntil: 'load', timeout: 30000 }); } catch (e) { results.push({ w, pg, issue: 'load: ' + e.message.slice(0, 100) }); await p.close(); continue; }
      await p.waitForTimeout(2500);
      await p.evaluate(() => { document.querySelectorAll('details').forEach((d) => (d.open = true)); document.querySelectorAll('[data-reveal]').forEach((e) => e.classList.add('is-in')); document.documentElement.classList.add('reveal-done'); });
      // A lap aljáig görgetés: a lusta részek is betöltődnek.
      await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 700) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } window.scrollTo(0, 0); });
      await p.waitForTimeout(800);
      const found = await p.evaluate(() => {
        const out = [];
        const doc = document.documentElement;
        if (doc.scrollWidth > window.innerWidth + 1) out.push(`VÍZSZINTES GÖRGETÉS: lap ${doc.scrollWidth}px > ${window.innerWidth}px`);
        const label = (el) => {
          const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
          const t = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
          return `${el.tagName.toLowerCase()}${cls}${t ? ` "${t}"` : ''}`;
        };
        const visible = (el) => { const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const isBox = (el) => { const s = getComputedStyle(el); return parseFloat(s.borderLeftWidth) > 0 || parseFloat(s.borderRightWidth) > 0 || (s.backgroundColor && !/rgba\(.*, 0\)$|transparent/.test(s.backgroundColor)) || el.classList.contains('panel'); };
        const all = [...document.body.querySelectorAll('*')].filter((el) => !el.closest('svg, [aria-hidden="true"], script, style, noscript, template, dialog:not([open]), [hidden]'));
        for (const el of all) {
          if (!visible(el)) continue;
          const s = getComputedStyle(el);
          if (s.position === 'fixed' || s.position === 'absolute') continue;
          const r = el.getBoundingClientRect();
          // 1) A képernyőből kilóg (vízszintesen), de nem egy görgethető sávban van.
          let scroller = el.parentElement; let inScroll = false;
          while (scroller && scroller !== document.body) { const ss = getComputedStyle(scroller); if (/(auto|scroll|hidden|clip)/.test(ss.overflowX)) { inScroll = true; break; } scroller = scroller.parentElement; }
          if (!inScroll && (r.right > window.innerWidth + 1 || r.left < -1)) out.push(`KÉPERNYŐN KÍVÜL: ${label(el)} (${Math.round(r.left)}–${Math.round(r.right)})`);
          // 2) Kilóg a keretes szülőjéből.
          let par = el.parentElement;
          while (par && par !== document.body && !isBox(par)) par = par.parentElement;
          if (par && par !== document.body && !inScroll) {
            const pr = par.getBoundingClientRect();
            if (r.right > pr.right + 1.5 || r.left < pr.left - 1.5) {
              const ps = getComputedStyle(par);
              if (!/(hidden|clip|auto|scroll)/.test(ps.overflowX)) out.push(`KILÓG A DOBOZBÓL: ${label(el)} → ${label(par).slice(0, 60)} (+${Math.round(Math.max(r.right - pr.right, pr.left - r.left))}px)`);
            }
          }
          // 2b) Kilóg a közvetlen szülőjéből (pl. egy sor szövege túlnyúlik a soron).
          const dp = el.parentElement;
          if (dp && dp !== document.body && !inScroll) {
            const ds = getComputedStyle(dp);
            if (!/^(inline|contents)/.test(ds.display)) {
              const dr = dp.getBoundingClientRect();
              if (r.right > dr.right + 1.5 || r.left < dr.left - 1.5) out.push(`KILÓG A SZÜLŐBŐL: ${label(el)} → ${label(dp).slice(0, 50)} (+${Math.round(Math.max(r.right - dr.right, dr.left - r.left))}px)`);
            }
          }
          // 2c) Egy overflow: hidden ős levágja (a láthatón kívül esik).
          if (inScroll && scroller && /(hidden|clip)/.test(getComputedStyle(scroller).overflowX) && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
            const cr = scroller.getBoundingClientRect();
            if ((r.right > cr.right + 1.5 || r.left < cr.left - 1.5) && el.textContent.trim() && el.children.length === 0) out.push(`LEVÁGVA: ${label(el)} ← ${label(scroller).slice(0, 50)} (+${Math.round(Math.max(r.right - cr.right, cr.left - r.left))}px)`);
          }
          // 3) Levágott szöveg „…” nélkül (pl. overflow: hidden egy fix szélességű elemen).
          if (/(hidden|clip)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 2 && s.textOverflow !== 'ellipsis' && el.children.length === 0 && el.textContent.trim()) out.push(`LEVÁGOTT SZÖVEG: ${label(el)} (${el.scrollWidth} > ${el.clientWidth})`);
          // 4) Egymásra csúszó testvérek (szöveges elemek egy sorban).
        }
        return [...new Set(out)].slice(0, 40);
      });
      for (const f of found) results.push({ w, pg, issue: f });
      for (const e of errs) results.push({ w, pg, issue: 'JS HIBA: ' + e });
      await p.close();
    }
    await ctx.close();
  }
  await b.close();
  // Csoportosítás: azonos hiba több szélességen egy sorban.
  const g = new Map();
  for (const r of results) { const k = r.pg + ' | ' + r.issue.replace(/\(\d+–\d+\)|\(\+\d+px\)|\d+px > \d+px|\(\d+ > \d+\)/g, ''); if (!g.has(k)) g.set(k, { ...r, ws: [] }); g.get(k).ws.push(r.w); }
  const bad = [...g.values()].filter((v) => !IGNORE.test(v.issue));
  for (const v of bad) console.log(`${v.pg} [${v.ws.join(',')}] ${v.issue}`);
  console.log(bad.length ? `HIBA: ${bad.length} elrendezési hiba.` : 'Az elrendezés rendben: semmi sem lóg ki és nem vágódik le.');
  process.exitCode = bad.length ? 1 : 0;
})();

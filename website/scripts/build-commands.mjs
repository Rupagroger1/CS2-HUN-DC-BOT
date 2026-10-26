// A /parancsok oldal előállítása. Bemenet: data/registry.json (a bot valódi parancsai – node scripts/sync-registry.cjs
// frissíti) és data/commands.json (a kézzel írt leírások, szabályok, árak). Kimenet: public/parancsok.html.
// Ugyanez a script ellenőrzi, hogy minden parancs le van-e írva, hogy az llms.txt és a sitemap is tud róla, és hogy a
// főoldal Bot része (amely már nem sorolja fel a parancsokat, csak egy „Összes parancs” gombja van) ide linkel.
//   node scripts/build-commands.mjs          előállítja az oldalt (hiba esetén nem ír)
//   node scripts/build-commands.mjs --check  csak ellenőriz
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stampHtml } from './stamp-assets.mjs';

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(site, file), 'utf8');
const registry = JSON.parse(read('data/registry.json')).commands;
const docs = JSON.parse(read('data/commands.json'));
const checkOnly = process.argv.includes('--check');

const ORIGIN = 'https://cs2hun.hu';
const PAGE_PATH = '/parancsok';
const TITLE = 'A CS2 HUN bot összes parancsa magyarul';
// A link előnézetének címe (Discord, Messenger …): csak a név és a rész neve, a többit a megosztási kép mondja el.
const SHARE_TITLE = 'Counter-Strike 2 Hungary parancsok';
const DESCRIPTION = 'A CS2 HUN Discord-bot összes parancsa magyarul: /rank, /napi, /bolt, /blackjack, /nyerőgép, /stat és a többi – használat, példák, szabályok és árak.';

const errors = [];
const warnings = [];

// --- segédfüggvények ----------------------------------------------------------------------------------
const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fold = (text) => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const slugOf = (command) => fold(command.hu).replace(/[^a-z0-9-]+/g, '-');

// A rejtett parancsok (pl. az adminoknak szóló /admin) szándékosan nem szerepelnek az oldalon.
const hidden = new Set(docs.hiddenCommands ?? []);
const shown = registry.filter((command) => !hidden.has(command.name));
const byName = new Map(shown.map((command) => [command.name, command]));
const bySlashName = new Map();
for (const command of shown) {
  bySlashName.set(`/${command.hu}`, command);
  bySlashName.set(`/${command.name}`, command);
}

// Rövid, biztonságos szövegformázás: `kód` (egy ismert parancs neve hivatkozás lesz), **félkövér**, [szöveg](cím).
// Az ezres tagolás szóköze törhetetlen lesz, hogy egy szám („50 000”) ne szakadjon két sorba.
function inline(text) {
  const stash = [];
  let out = esc(text).replace(/`([^`]+)`/g, (_, code) => {
    const target = bySlashName.get(code);
    const html = target
      ? `<a class="cmdref" href="#${slugOf(target)}"><code>${code}</code></a>`
      : `<code>${code}</code>`;
    stash.push(html);
    return `\u0000${stash.length - 1}\u0000`;
  });
  out = out
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
      const external = /^https?:/.test(href);
      return `<a class="textlink textlink--inline" href="${href}"${external ? ' rel="noopener" target="_blank"' : ''}>${label}</a>`;
    });
  out = out.replace(/(\d) (?=\d{3}(?!\d))/g, '$1&nbsp;');
  return out.replace(/\u0000(\d+)\u0000/g, (_, index) => stash[Number(index)]);
}

const TYPE_LABELS = { user: 'felhasználó', integer: 'szám', number: 'szám', string: 'szöveg', boolean: 'igen/nem', channel: 'csatorna', role: 'rang', mentionable: 'tag vagy rang', attachment: 'fájl' };
function typeLabel(option) {
  if (option.choices?.length) return 'választás';
  return TYPE_LABELS[option.type] ?? option.type;
}

// A típus csak akkor kerül ki, ha nem ugyanaz, mint az opció neve (különben „felhasználó felhasználó” lenne).
const showType = (option) => fold(option.hu) !== fold(typeLabel(option));

function argChip(option) {
  const kind = option.required ? 'req' : 'opt';
  return `<span class="arg arg--${kind}"><i>${esc(option.hu)}</i>${showType(option) ? `<em>${esc(typeLabel(option))}</em>` : ''}</span>`;
}

// --- kártyák ------------------------------------------------------------------------------------------
function optionRows(command, doc) {
  const rows = (command.options ?? []).filter((option) => option.type !== 'subcommand' && option.type !== 'group');
  if (!rows.length) return '';
  const documented = doc.options ?? {};
  for (const key of Object.keys(documented)) {
    if (!rows.some((option) => option.name === key)) errors.push(`/${command.hu}: a leírásban szereplő „${key}” opció nem létezik a botban`);
  }
  const items = rows.map((option) => {
    let text = documented[option.name];
    if (!text) {
      warnings.push(`/${command.hu}: a „${option.name}” opciónak nincs saját leírása, a bot szövege kerül ki`);
      text = option.description;
    }
    const extra = option.choices?.length
      ? `<span class="opt__choices">${option.choices.map((choice) => `<code>${esc(choice.name)}</code>`).join(' ')}</span>`
      : '';
    return `<div class="opt"><dt><span class="opt__name">${esc(option.hu)}</span><span class="opt__tag opt__tag--${option.required ? 'req' : 'opt'}">${option.required ? 'kötelező' : 'elhagyható'}</span>${showType(option) ? `<span class="opt__type">${esc(typeLabel(option))}</span>` : ''}</dt><dd>${inline(text)}${extra}</dd></div>`;
  });
  return `<h4 class="cmd__label">Opciók</h4><dl class="opts">${items.join('')}</dl>`;
}

function tableHtml(table) {
  const head = table.head.map((cell) => `<th scope="col">${inline(cell)}</th>`).join('');
  const body = table.rows.map((row) => `<tr>${row.map((cell, index) => (index === 0 ? `<th scope="row">${inline(cell)}</th>` : `<td>${inline(cell)}</td>`)).join('')}</tr>`).join('');
  const markup = `<div class="ctable-wrap"><table class="ctable"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  if (table.open) return `<h4 class="cmd__label">${esc(table.title)}</h4>${markup}`;
  return `<details class="cmd__more"><summary>${esc(table.title)} <span>(${table.rows.length})</span></summary>${markup}</details>`;
}

function flattenSubcommands(command) {
  const rows = [];
  for (const entry of command.options) {
    if (entry.type === 'subcommand') {
      rows.push({ top: entry.name, path: [entry.hu], description: entry.description, options: entry.options ?? [] });
    } else if (entry.type === 'group') {
      for (const inner of entry.options ?? []) {
        rows.push({ top: entry.name, path: [entry.hu, inner.hu], description: inner.description, options: inner.options ?? [] });
      }
    }
  }
  return rows;
}

function subcommandTable(command, doc) {
  const wanted = new Set(doc.subcommands ?? []);
  const ignored = new Set(docs.ignoreSubcommands ?? []);
  const all = flattenSubcommands(command);
  const known = new Set(all.map((row) => row.top));
  for (const name of wanted) if (!known.has(name)) errors.push(`/${command.hu}: a „${name}” al-parancs nem létezik a botban`);
  for (const name of known) {
    if (!wanted.has(name) && !ignored.has(name)) errors.push(`/${command.hu}: a „${name}” al-parancs nincs leírva (vegyük fel a subcommands vagy az ignoreSubcommands listába)`);
  }
  const rows = all.filter((row) => wanted.has(row.top));
  const body = rows.map((row) => {
    const usage = `<code class="subcmd">/${esc(command.hu)} ${row.path.map(esc).join(' ')}</code>${row.options.map(argChip).join('')}`;
    return `<tr><th scope="row">${usage}</th><td>${esc(row.description)}</td></tr>`;
  }).join('');
  return `<h4 class="cmd__label">Al-parancsok (${rows.length})</h4><div class="ctable-wrap"><table class="ctable ctable--subs"><thead><tr><th scope="col">Parancs</th><th scope="col">Mit csinál</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

function cardHtml(key, doc, command) {
  const slug = slugOf(command);
  const staff = doc.category === 'mod';
  const options = (command.options ?? []).filter((option) => option.type !== 'subcommand' && option.type !== 'group');
  const usage = `<div class="usage" role="group" aria-label="Használat"><span class="usage__cmd">/${esc(command.hu)}</span>${options.map(argChip).join('')}</div>`;
  const searchText = fold([
    command.hu, command.name, slug, doc.summary, ...(doc.details ?? []),
    ...options.map((option) => `${option.hu} ${(doc.options ?? {})[option.name] ?? ''}`),
    ...(doc.notes ?? []), ...(doc.examples ?? []).map((example) => `${example.cmd} ${example.text}`),
    ...(doc.tables ?? []).flatMap((table) => [table.title, ...table.rows.flat()]),
  ].join(' ')).replace(/[`*[\]()]/g, '');

  const parts = [
    `<header class="cmd__head"><h3 class="cmd__name" id="${slug}-nev"><a href="#${slug}" title="Közvetlen link ehhez a parancshoz"><span>/</span>${esc(command.hu)}</a></h3><span class="cmd__badge${staff ? ' cmd__badge--staff' : ''}">${staff ? 'Adminoknak' : 'Mindenki'}</span></header>`,
    `<p class="cmd__sum">${inline(doc.summary)}</p>`,
    usage,
    ...(doc.details ?? []).map((paragraph) => `<p>${inline(paragraph)}</p>`),
    optionRows(command, doc),
    doc.subcommands ? subcommandTable(command, doc) : '',
    (doc.examples ?? []).length
      ? `<h4 class="cmd__label">Példák</h4><ul class="examples">${doc.examples.map((example) => `<li><code>${esc(example.cmd)}</code><span>${inline(example.text)}</span></li>`).join('')}</ul>`
      : '',
    ...(doc.tables ?? []).map(tableHtml),
    (doc.notes ?? []).length
      ? `<h4 class="cmd__label">Jó tudni</h4><ul class="cmd__notes">${doc.notes.map((note) => `<li>${inline(note)}</li>`).join('')}</ul>`
      : '',
  ];
  return `<article class="cmd panel" id="${slug}" data-card data-cat="${doc.category}" data-search="${esc(searchText)}" aria-labelledby="${slug}-nev">${parts.filter(Boolean).join('')}</article>`;
}

// --- ellenőrzések -------------------------------------------------------------------------------------
const slugs = new Map();
for (const command of shown) {
  const slug = slugOf(command);
  if (slugs.has(slug)) errors.push(`Azonos horgony: ${slug}`);
  slugs.set(slug, command);
  if (!docs.commands[command.name]) errors.push(`/${command.hu} (${command.name}): nincs leírva a data/commands.json fájlban`);
}
for (const key of Object.keys(docs.commands)) {
  if (!byName.has(key)) errors.push(`A commands.json „${key}” kulcsa nem létezik a botban`);
}
const categoryIds = new Set(docs.categories.map((category) => category.id));
for (const [key, doc] of Object.entries(docs.commands)) {
  if (!categoryIds.has(doc.category)) errors.push(`${key}: ismeretlen kategória (${doc.category})`);
  if (!doc.summary) errors.push(`${key}: hiányzik a summary`);
}

const memberCommands = shown;
const home = read('public/index.html');
const llms = read('public/llms.txt');
const sitemap = read('public/sitemap.xml');
for (const command of memberCommands) {
  if (!llms.includes(`/${command.hu}`)) errors.push(`llms.txt: hiányzik a /${command.hu}`);
}
if (!home.includes(`href="${PAGE_PATH}"`)) errors.push(`index.html: a Bot részből hiányzik az „Összes parancs” link (${PAGE_PATH})`);
if (!sitemap.includes(`${ORIGIN}${PAGE_PATH}`)) errors.push('sitemap.xml: hiányzik a /parancsok');
if (!llms.includes(`${ORIGIN}${PAGE_PATH}`)) errors.push('llms.txt: hiányzik a /parancsok link');

// --- az oldal -----------------------------------------------------------------------------------------
const sprite = (read('public/csapattars-keresese.html').match(/<svg class="sprite"[\s\S]*?<\/svg>/) ?? [''])[0];
if (!sprite) errors.push('A csapattars-keresese.html-ben nem találom a sprite blokkot');

const categoriesInUse = docs.categories.filter((category) => Object.values(docs.commands).some((doc) => doc.category === category.id));
const cards = new Map();
for (const [key, doc] of Object.entries(docs.commands)) {
  const command = byName.get(key);
  if (command) cards.set(key, cardHtml(key, doc, command));
}

const sections = categoriesInUse.map((category) => {
  const keys = Object.entries(docs.commands).filter(([, doc]) => doc.category === category.id).map(([key]) => key).filter((key) => byName.has(key));
  const body = keys.map((key) => cards.get(key)).join('\n');
  return `<section class="cmdsec" id="kat-${category.id}" data-cat-section="${category.id}" aria-labelledby="kat-${category.id}-cim">
        <header class="cmdsec__head"><h2 id="kat-${category.id}-cim">${esc(category.title)}</h2><p>${esc(category.blurb)}</p></header>
        <div class="cmdsec__list">
${body}
        </div>
      </section>`;
}).join('\n\n      ');

const index = categoriesInUse.map((category) => {
  const keys = Object.entries(docs.commands).filter(([, doc]) => doc.category === category.id).map(([key]) => key).filter((key) => byName.has(key));
  return `<div class="cmdindex__group" data-cat-section="${category.id}"><p class="cmdindex__title">${esc(category.title)}</p><ul class="cmdchips">${keys.map((key) => `<li><a href="#${slugOf(byName.get(key))}">/${esc(byName.get(key).hu)}</a></li>`).join('')}</ul></div>`;
}).join('\n          ');

const chips = [`<button class="chip is-active" type="button" data-filter="all" aria-pressed="true">Mind <span>${shown.length}</span></button>`]
  .concat(categoriesInUse.map((category) => {
    const count = Object.values(docs.commands).filter((doc) => doc.category === category.id).length;
    return `<button class="chip" type="button" data-filter="${category.id}" aria-pressed="false">${esc(category.title)} <span>${count}</span></button>`;
  })).join('\n            ');

const itemList = [...cards.keys()].map((key, position) => {
  const command = byName.get(key);
  return { '@type': 'ListItem', position: position + 1, name: `/${command.hu}`, url: `${ORIGIN}${PAGE_PATH}#${slugOf(command)}`, description: docs.commands[key].summary.replace(/`/g, '') };
});
const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebPage', '@id': `${ORIGIN}${PAGE_PATH}#webpage`, url: `${ORIGIN}${PAGE_PATH}`, name: TITLE, description: DESCRIPTION,
      inLanguage: 'hu-HU', isPartOf: { '@id': `${ORIGIN}/#website` }, about: { '@id': `${ORIGIN}/#org` },
      breadcrumb: { '@id': `${ORIGIN}${PAGE_PATH}#breadcrumb` }, mainEntity: { '@id': `${ORIGIN}${PAGE_PATH}#parancsok` }, dateModified: docs.updated,
    },
    {
      '@type': 'BreadcrumbList', '@id': `${ORIGIN}${PAGE_PATH}#breadcrumb`,
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Counter-Strike 2 Hungary', item: `${ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: 'Bot', item: `${ORIGIN}/#bot` },
        { '@type': 'ListItem', position: 3, name: 'Parancsok', item: `${ORIGIN}${PAGE_PATH}` },
      ],
    },
    { '@type': 'ItemList', '@id': `${ORIGIN}${PAGE_PATH}#parancsok`, name: 'A CS2 HUN Discord-bot parancsai', numberOfItems: itemList.length, itemListElement: itemList },
  ],
};

const html = `<!doctype html>
<html lang="hu">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(TITLE)} | CS2 Hungary</title>
  <meta name="description" content="${esc(DESCRIPTION)}">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">
  <meta name="theme-color" content="#0a0b0f">
  <meta name="color-scheme" content="dark">
  <link rel="canonical" href="${ORIGIN}${PAGE_PATH}">
  <link rel="alternate" hreflang="hu" href="${ORIGIN}${PAGE_PATH}">
  <link rel="alternate" hreflang="x-default" href="${ORIGIN}${PAGE_PATH}">
  <link rel="icon" type="image/png" href="/img/favicon-64.png">
  <link rel="apple-touch-icon" href="/img/apple-touch-icon.png">
  <link rel="preload" href="/fonts/saira-condensed-black.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/fonts/inter-var.woff2" as="font" type="font/woff2" crossorigin>

  <meta property="og:type" content="article">
  <meta property="og:locale" content="hu_HU">
  <meta property="og:url" content="${ORIGIN}${PAGE_PATH}">
  <meta property="og:title" content="${esc(SHARE_TITLE)}">
  <meta property="og:description" content="${esc(DESCRIPTION)}">
  <meta property="og:image" content="${ORIGIN}/img/og-parancsok-2.jpg">
  <meta property="og:image:type" content="image/jpeg">
  <meta property="og:image:width" content="2400">
  <meta property="og:image:height" content="1260">
  <meta property="og:image:alt" content="Counter-Strike 2 Hungary – „/parancsok” felirat: a CS2 HUN bot minden parancsa, magyarul">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(SHARE_TITLE)}">
  <meta name="twitter:description" content="${esc(DESCRIPTION)}">
  <meta name="twitter:image" content="${ORIGIN}/img/og-parancsok-2.jpg">
  <meta name="twitter:image:alt" content="Counter-Strike 2 Hungary – „/parancsok” felirat: a CS2 HUN bot minden parancsa, magyarul">

  <script type="application/ld+json">
${JSON.stringify(jsonLd, null, 2)}
  </script>
  <script src="/boot.js"></script>
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/sections.css">
  <link rel="stylesheet" href="/commands.css">
  <link rel="stylesheet" href="/season.css">
  <script src="/app.js" defer></script>
  <script src="/commands.js" defer></script>
</head>
<body>
  <a class="skip" href="#top">Ugrás a tartalomra</a>
  ${sprite}

  <header class="topbar is-scrolled" data-topbar>
    <div class="topbar__inner">
      <a class="brand" href="/" aria-label="CS2 Hungary – főoldal">
        <img class="brand__logo" src="/img/logo-96.png" alt="" width="40" height="40">
        <span class="brand__name">CS2 <b>Hungary</b></span>
      </a>
      <nav class="nav" aria-label="Fő navigáció">
        <a href="/frissitesek">Frissítések</a>
        <a href="/#miert">Miért itt?</a>
        <a href="/#modok">Módok</a>
        <a href="/#bot">Bot</a>
        <a href="/#toplista">Toplista</a>
        <a href="/#szabalyzat">Szabályzat</a>
        <a href="/biztonsag">Biztonság</a>
        <a href="/#gyik">GYIK</a>
      </nav>
      <a class="btn btn--dark btn--sm" href="/discord" rel="noopener">
        <svg class="icon icon--fill"><use href="#i-discord"/></svg>
        Csatlakozom
      </a>
    </div>
    <span class="topbar__progress" data-progress aria-hidden="true"></span>
  </header>

  <main class="cmdpage" id="top">
    <div class="container cmdpage__inner">
      <nav class="doc__crumbs" aria-label="Morzsamenü">
        <a href="/">Counter-Strike 2 Hungary</a><span aria-hidden="true">/</span><a href="/#bot">Bot</a><span aria-hidden="true">/</span><span>Parancsok</span>
      </nav>

      <h1>A CS2 HUN bot parancsai</h1>
      <p class="cmdpage__lead">A bot összes parancsa egy helyen: mit csinál, hogyan kell használni, és mire érdemes figyelni. A parancsok a Counter-Strike 2 Hungary Discord-szerveren működnek: írj be egy <code>/</code> jelet, és a Discord felkínálja őket.</p>

      <ol class="cmdsteps" aria-label="Így használd a parancsokat">
        <li><strong>Írj egy <code>/</code> jelet.</strong><span>A #bot-parancsok csatornában (a /csapattárs és a /help bárhol működik, a /pug a csapatkereső csatornákban is). A Discord kilistázza a parancsokat, a CS2 HUN bot parancsai a logójával jelennek meg.</span></li>
        <li><strong>Válaszd ki a parancsot.</strong><span>Kezdd el begépelni a nevét, majd válaszd ki a listából, vagy nyomj Entert.</span></li>
        <li><strong>Töltsd ki a mezőket.</strong><span>A <em class="legend legend--req">sárga</em> mezők kötelezők, a <em class="legend legend--opt">szürke, szaggatott keretesek</em> elhagyhatók. Küldd el, és a bot válaszol.</span></li>
      </ol>

      <div class="cmdtools" data-tools>
        <div class="cmdtools__row">
          <label class="cmdsearch">
            <span class="sr-only">Keresés a parancsok között</span>
            <svg class="cmdsearch__icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input type="search" data-search-input placeholder="Keresés: pl. rank, kredit, nyerőgép" autocomplete="off" spellcheck="false" enterkeyhint="search">
            <kbd aria-hidden="true">/</kbd>
          </label>
          <div class="chips" role="group" aria-label="Szűrés kategóriára">
            ${chips}
          </div>
        </div>
        <p class="cmdtools__status" data-status role="status" aria-live="polite"></p>
      </div>

      <nav class="cmdindex" aria-label="Az összes parancs egy pillantásra" data-index>
        <div class="cmdindex__grid">
          ${index}
        </div>
      </nav>

      ${sections}

      <p class="cmdempty" data-empty hidden>Nincs a keresésnek megfelelő parancs. Próbálj rövidebb szót, vagy nézd meg a teljes listát a szűrők törlésével.</p>

      <section class="cmdgood" aria-labelledby="jo-tudni">
        <h2 id="jo-tudni">Jó tudni</h2>
        <ul class="cmd__notes">
          <li><strong>Csak a szerveren működnek.</strong> A parancsok privát üzenetben nem érhetők el.</li>
          <li><strong>Ugyanazt a parancsot pár másodpercenként használhatod.</strong> Ha túl gyorsan ismétled, a bot megírja, hány másodpercet kell még várnod.</li>
          <li><strong>Nem találsz egy parancsot?</strong> Használd a fenti keresőt, vagy kérdezz az adminoktól a Discordon.</li>
          <li><strong>A bot soha nem kéri a jelszavadat, a tokenedet vagy a bankkártyád adatait.</strong> Ne add meg senkinek, akárki is kéri.</li>
        </ul>
      </section>

      <aside class="doc__cta panel" data-spot>
        <div>
          <strong>Még nem vagy a szerveren?</strong>
          <span>Lépj be, és próbáld ki a parancsokat: a rangod, a krediteid és a csapattársad már várnak.</span>
        </div>
        <a class="btn btn--primary btn--lg" href="/discord" rel="noopener">
          <svg class="icon icon--fill"><use href="#i-discord"/></svg>
          Csatlakozom a szerverhez
        </a>
      </aside>
    </div>
  </main>

  <footer class="footer">
    <div class="container">
      <div class="footer__top">
        <a class="brand" href="/" aria-label="CS2 Hungary – főoldal">
          <img class="brand__logo" src="/img/logo-96.png" alt="" width="40" height="40">
          <span class="brand__name">CS2 <b>Hungary</b></span>
        </a>
        <div class="footer__social">
          <a class="social" href="/discord" rel="noopener" aria-label="CS2 Hungary a Discordon" title="Discord">
            <svg class="icon icon--fill" aria-hidden="true" focusable="false"><use href="#i-discord"/></svg>
          </a>
          <a class="social" href="https://www.tiktok.com/@cs2hungary" rel="noopener me" target="_blank" aria-label="CS2 Hungary a TikTokon" title="TikTok">
            <svg class="icon icon--fill" aria-hidden="true" focusable="false"><use href="#i-tiktok"/></svg>
          </a>
        </div>
      </div>
      <nav class="footer__links" aria-label="Lábléc">
        <a href="/frissitesek">Frissítések</a>
        <a href="/#modok">Módok</a>
        <a href="/#bot">Bot</a>
        <a href="${PAGE_PATH}" aria-current="page">Parancsok</a>
        <a href="/#toplista">Toplista</a>
        <a href="/#szabalyzat">Szabályzat</a>
        <a href="/biztonsag">Biztonság</a>
        <a href="/#gyik">GYIK</a>
        <a href="/csapattars-keresese">Csapattárs keresése</a>
      </nav>
      <div class="footer__bottom">
        <p class="footer__legal">Az oldal nem használ sütiket, és nem követi a látogatókat: a látogatottságot csak a Cloudflare sütimentes, név nélküli összesítője méri. Független, rajongói közösség. A Counter-Strike 2 és a játék grafikái a Valve Corporation tulajdonát képezik; a közösség nem áll kapcsolatban a Valve-vel.</p>
        <button class="motion-toggle" type="button" data-motion-toggle>
          <span data-motion-label>Animációk kikapcsolása</span>
        </button>
      </div>
    </div>
  </footer>
</body>
</html>
`;

for (const warning of warnings) console.warn(`FIGYELEM  ${warning}`);
if (errors.length) {
  for (const error of errors) console.error(`HIBA  ${error}`);
  console.error(`\n${errors.length} hiba, az oldal nem készült el.`);
  process.exit(1);
}
if (checkOnly) {
  console.log(`Rendben: ${shown.length} parancs (${hidden.size} rejtett), a főoldal, az llms.txt és a sitemap naprakész.`);
} else {
  fs.writeFileSync(path.join(site, 'public/parancsok.html'), stampHtml(html));
  console.log(`public/parancsok.html kész: ${shown.length} parancs, ${(html.length / 1024).toFixed(0)} kB.`);
}

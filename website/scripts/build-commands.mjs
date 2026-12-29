// A /parancsok oldal előállítása. Bemenet: data/registry.json (a bot valódi parancsai – node scripts/sync-registry.cjs
// frissíti) és data/commands.json (a kézzel írt leírások, szabályok, árak). Kimenet: public/parancsok.html.
// Ugyanez a script ellenőrzi, hogy minden parancs le van-e írva, hogy az llms.txt és a sitemap is tud róla, és hogy a
// Community oldal bot-része (/kozosseg#bot, amely nem sorolja fel a parancsokat, csak egy „Összes parancs” gombja van) ide linkel.
//   node scripts/build-commands.mjs          előállítja az oldalt (hiba esetén nem ír)
//   node scripts/build-commands.mjs --check  csak ellenőriz
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stampHtml } from './stamp-assets.mjs';
import { sprite, topbar, footer } from './layout.mjs';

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
const DESCRIPTION = 'A CS2 HUN Discord-bot összes parancsa magyarul: /profil, /bolt, /blackjack, /nyerőgép, /stat és a többi – használat, példák, szabályok és árak.';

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

// Átmenetileg nem elérhető parancs („unavailable” a commands.json-ban): a kártyán csak a neve és ez az egy mondat látszik.
function unavailableCard(doc, slug, command) {
  return `<article class="cmd" id="${slug}" data-card data-cat="${doc.category}" data-search="${esc(fold(`${command.hu} ${command.name} ${slug}`))}" aria-labelledby="${slug}-nev"><header class="cmd__head"><h3 class="cmd__name" id="${slug}-nev"><a href="#${slug}" title="Közvetlen link ehhez a parancshoz"><span>/</span>${esc(command.hu)}</a></h3></header><p class="cmd__sum">${esc(doc.unavailable)}</p></article>`;
}

function cardHtml(key, doc, command) {
  const slug = slugOf(command);
  if (doc.unavailable) return unavailableCard(doc, slug, command);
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
  return `<article class="cmd" id="${slug}" data-card data-cat="${doc.category}" data-search="${esc(searchText)}" aria-labelledby="${slug}-nev">${parts.filter(Boolean).join('')}</article>`;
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
const home = read('public/kozosseg.html');
const llms = read('public/llms.txt');
const sitemap = read('public/sitemap.xml');
for (const command of memberCommands) {
  if (!llms.includes(`/${command.hu}`)) errors.push(`llms.txt: hiányzik a /${command.hu}`);
}
if (!home.includes(`href="${PAGE_PATH}"`)) errors.push(`kozosseg.html: a CS2 HUN bot részéből (#bot) hiányzik a ${PAGE_PATH} link`);
if (!sitemap.includes(`${ORIGIN}${PAGE_PATH}`)) errors.push('sitemap.xml: hiányzik a /parancsok');
if (!llms.includes(`${ORIGIN}${PAGE_PATH}`)) errors.push('llms.txt: hiányzik a /parancsok link');

// --- az oldal -----------------------------------------------------------------------------------------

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

const chips = [`<button class="cmdfilter is-active" type="button" data-filter="all" aria-pressed="true">Mind <span>${shown.length}</span></button>`]
  .concat(categoriesInUse.map((category) => {
    const count = Object.values(docs.commands).filter((doc) => doc.category === category.id).length;
    return `<button class="cmdfilter" type="button" data-filter="${category.id}" aria-pressed="false">${esc(category.title)} <span>${count}</span></button>`;
  })).join('\n            ');

const itemList = [...cards.keys()].map((key, position) => {
  const command = byName.get(key);
  return { '@type': 'ListItem', position: position + 1, name: `/${command.hu}`, url: `${ORIGIN}${PAGE_PATH}#${slugOf(command)}`, description: (docs.commands[key].unavailable ?? docs.commands[key].summary).replace(/`/g, '') };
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
  <title>${esc(TITLE)}</title>
  <meta name="description" content="${esc(DESCRIPTION)}">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">
  <meta name="theme-color" content="#0b110e">
  <meta name="color-scheme" content="dark">
  <link rel="canonical" href="${ORIGIN}${PAGE_PATH}">
  <link rel="alternate" hreflang="hu" href="${ORIGIN}${PAGE_PATH}">
  <link rel="alternate" hreflang="x-default" href="${ORIGIN}${PAGE_PATH}">
  <link rel="icon" type="image/png" href="/favicon.png">
  <link rel="apple-touch-icon" href="/img/apple-touch-icon.png">
  <link rel="preload" href="/fonts/archivo-wide.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/fonts/archivo-text.woff2" as="font" type="font/woff2" crossorigin>

  <meta property="og:type" content="article">
  <meta property="og:locale" content="hu_HU">
  <meta property="og:url" content="${ORIGIN}${PAGE_PATH}">
  <meta property="og:title" content="${esc(SHARE_TITLE)}">
  <meta property="og:description" content="${esc(DESCRIPTION)}">
  <meta property="og:image" content="${ORIGIN}/img/og-parancsok-11.jpg">
  <meta property="og:image:type" content="image/jpeg">
  <meta property="og:image:width" content="2400">
  <meta property="og:image:height" content="1260">
  <meta property="og:image:alt" content="CS2 HUN – Parancsok, a bot fehér robotjával">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(SHARE_TITLE)}">
  <meta name="twitter:description" content="${esc(DESCRIPTION)}">
  <meta name="twitter:image" content="${ORIGIN}/img/og-parancsok-11.jpg">
  <meta name="twitter:image:alt" content="CS2 HUN – Parancsok, a bot fehér robotjával">

  <script type="application/ld+json">
${JSON.stringify(jsonLd, null, 2)}
  </script>
  <script src="/boot.js"></script>
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/commands.css">
  <script src="/site.js" defer></script>
  <script src="/commands.js" defer></script>
</head>
<body>
  <a class="skip" href="#top">Ugrás a tartalomra</a>
  ${sprite()}

  ${topbar('parancsok')}

  <main class="cmdpage" id="top">
    <header class="band cmdband" data-band="paper" aria-labelledby="cmd-title">
      <div class="container band__inner">
        <div class="band__copy">
          <nav class="crumbs" aria-label="Morzsamenü"><a href="/">CS2 HUN</a><span aria-hidden="true">/</span><a href="/kozosseg#bot">Bot</a><span aria-hidden="true">/</span><span>Parancsok</span></nav>
          <h1 class="band__title" id="cmd-title">Parancsok</h1>
          <p class="band__lead">Írj egy <code class="code">/</code> jelet a Discord <strong>#bot-parancsok</strong> csatornájába, és válassz a listából. Itt megtalálod, melyik mit csinál.</p>
        </div>
        <div class="slot cmdband__bot"><img src="/img/bot/robot.webp" data-bot-anim="/img/bot/robot-animalt.webp" alt="" width="768" height="768" decoding="async" fetchpriority="high"></div>
      </div>
    </header>

    <!-- Kereső: úgy néz ki, mint a parancssor a Discordon. Görgetéskor a felső sáv alatt marad (commands.js). -->
    <div class="cmdtools" data-tools data-band="paper">
      <div class="container cmdtools__row">
        <label class="cmdsearch">
          <span class="sr-only">Keresés a parancsok között</span>
          <span class="cmdsearch__slash" aria-hidden="true">/</span>
          <input type="search" data-search-input placeholder="profil, kredit, csapat…" autocomplete="off" spellcheck="false" enterkeyhint="search">
        </label>
        <p class="cmdtools__status" data-status role="status" aria-live="polite"></p>
        <div class="cmdfilters" role="group" aria-label="Szűrés kategóriára">
            ${chips}
        </div>
      </div>
    </div>

    <div class="container cmdpage__inner">
      <nav class="cmdindex" aria-label="Az összes parancs" data-index>
          ${index}
      </nav>

      <div class="cmdlist">
      <p class="cmdlegend">A mezők közül a <span class="arg arg--req"><i>kitöltött</i></span> kötelező, a <span class="arg arg--opt"><i>szaggatott</i></span> elhagyható.</p>

      ${sections}

      <p class="cmdempty" data-empty hidden>Nincs ilyen parancs. Próbálj rövidebb szót, vagy válaszd a „Mind” szűrőt.</p>

      <section class="cmdgood" aria-labelledby="jo-tudni">
        <h2 id="jo-tudni">Jó tudni</h2>
        <ul class="cmd__notes">
          <li><strong>Csak a szerveren működnek.</strong> Privát üzenetben nem érhetők el. A /csapattárs és a /help bármelyik csatornában megy.</li>
          <li><strong>Pár másodperc szünet kell</strong> ugyanannak a parancsnak két használata között. A bot kiírja, mennyit kell még várnod.</li>
          <li><strong>A bot soha nem kéri a jelszavadat, a tokenedet vagy a bankkártyád adatait.</strong> Ne add meg senkinek, akárki is kéri.</li>
          <li><strong>Elakadtál?</strong> Kérdezz az adminoktól a Discordon.</li>
        </ul>
      </section>
      </div>
    </div>

    <section class="cta" data-band="paper" aria-labelledby="cta-title">
      <div class="container cta__box">
        <h2 class="cta__title" id="cta-title">Próbáld ki a szerveren</h2>
        <div class="cta__actions">
          <a class="btn btn--primary btn--xl" href="/discord?src=parancsok" rel="noopener"><svg class="icon icon--fill" aria-hidden="true"><use href="#i-discord"/></svg>Csatlakozom a szerverhez</a>
        </div>
      </div>
    </section>
  </main>

  ${footer('parancsok')}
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
  console.log(`Rendben: ${shown.length} parancs (${hidden.size} rejtett), a Közösség oldal, az llms.txt és a sitemap naprakész.`);
} else {
  fs.writeFileSync(path.join(site, 'public/parancsok.html'), stampHtml(html));
  console.log(`public/parancsok.html kész: ${shown.length} parancs, ${(html.length / 1024).toFixed(0)} kB.`);
}

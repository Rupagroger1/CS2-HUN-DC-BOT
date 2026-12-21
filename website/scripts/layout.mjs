// Az oldalak közös részei egy helyen: az ikonkészlet (sprite), a felső sáv és a lábléc. A scripts/build-layout.mjs írja
// be őket a kézzel szerkesztett oldalakba (a <!-- layout:… --> jelölők közé), a scripts/build-commands.mjs pedig a
// generált /parancsok oldalba. Ha itt változik valami, futtasd: node scripts/build-layout.mjs (és a parancsok oldalához:
// node scripts/build-commands.mjs).
//
// Oldalak kulcsa (page): 'home' (/), 'kozosseg', '1v1', '1v1-toplista', '1v1-elo', 'toplista', 'skins', 'frissitesek', 'parancsok', 'biztonsag', 'tamogatas', 'csapattars',
// 'kartya', 'parositas', 'jatekos' (a játékosprofil sablonja).
// A két fő irány: Community (/kozosseg: a Discord-közösség és a CS2 HUN bot) és 1v1 Aréna (/1v1: a saját CS2-szerver).
// A /discord linkek ?src=<oldal>-<hely> jelölést kapnak (nav, menu, footer): a functions/discord.js naponta, név nélkül
// megszámolja, honnan jönnek a kattintások (a Discordon: /admin weboldal).

// Közös ikonok (Lucide, ISC licenc; a Discord-, TikTok- és Steam-logó: Simple Icons, CC0). Oldalra jellemző ikon az oldal
// saját, második sprite-jában legyen.
const ICONS = {
  discord: '<symbol id="i-discord" viewBox="0 0 24 24"><path fill="currentColor" d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"/></symbol>',
  tiktok: '<symbol id="i-tiktok" viewBox="0 0 24 24"><path fill="currentColor" d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/></symbol>',
  steam: '<symbol id="i-steam" viewBox="0 0 24 24"><path fill="currentColor" d="M11.98 0C5.68 0 .52 4.86.04 11.03l6.43 2.66a3.39 3.39 0 0 1 1.92-.59l2.86-4.15v-.06a4.53 4.53 0 1 1 4.53 4.53h-.1l-4.08 2.92.01.17a3.4 3.4 0 0 1-6.73.68L.29 15.24A12 12 0 1 0 11.98 0ZM7.54 18.2l-1.47-.61a2.55 2.55 0 1 0 1.4-3.5l1.52.63a1.88 1.88 0 1 1-1.45 3.47Zm11.4-9.26a3.02 3.02 0 1 0-3.02 3.02 3.02 3.02 0 0 0 3.02-3.02Zm-5.28 0a2.27 2.27 0 1 1 2.27 2.27 2.27 2.27 0 0 1-2.27-2.27Z"/></symbol>',
  arrow: '<symbol id="i-arrow" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></symbol>',
  chevron: '<symbol id="i-chevron" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></symbol>',
  check: '<symbol id="i-check" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></symbol>',
  copy: '<symbol id="i-copy" viewBox="0 0 24 24"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></symbol>',
  terminal: '<symbol id="i-terminal" viewBox="0 0 24 24"><path d="m4 17 6-6-6-6"/><path d="M12 19h8"/></symbol>',
  up: '<symbol id="i-up" viewBox="0 0 24 24"><path d="m5 12 7-7 7 7"/><path d="M12 19V5"/></symbol>',
  down: '<symbol id="i-down" viewBox="0 0 24 24"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></symbol>',
  crosshair: '<symbol id="i-crosshair" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M22 12h-4"/><path d="M6 12H2"/><path d="M12 6V2"/><path d="M12 22v-4"/></symbol>',
  trophy: '<symbol id="i-trophy" viewBox="0 0 24 24"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></symbol>',
  users: '<symbol id="i-users" viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></symbol>',
  swords: '<symbol id="i-swords" viewBox="0 0 24 24"><path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="m13 19 6-6"/><path d="m16 16 4 4"/><path d="m19 21 2-2"/><path d="M14.5 6.5 18 3h3v3l-3.5 3.5"/><path d="m5 14 4 4"/><path d="m7 17-3 3"/><path d="m3 19 2 2"/></symbol>',
  shield: '<symbol id="i-shield" viewBox="0 0 24 24"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></symbol>',
  message: '<symbol id="i-message" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></symbol>',
  headphones: '<symbol id="i-headphones" viewBox="0 0 24 24"><path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/></symbol>',
  star: '<symbol id="i-star" viewBox="0 0 24 24"><path fill="currentColor" stroke="none" d="m12 2.2 2.9 6.2 6.8.8-5 4.7 1.3 6.7L12 17.1 6 20.6l1.3-6.7-5-4.7 6.8-.8z"/></symbol>',
  map: '<symbol id="i-map" viewBox="0 0 24 24"><path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15"/><path d="M9 3.236v15"/></symbol>',
  server: '<symbol id="i-server" viewBox="0 0 24 24"><rect width="20" height="8" x="2" y="2" rx="2"/><rect width="20" height="8" x="2" y="14" rx="2"/><path d="M6 6h.01"/><path d="M6 18h.01"/></symbol>',
  zap: '<symbol id="i-zap" viewBox="0 0 24 24"><path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/></symbol>',
  newspaper: '<symbol id="i-newspaper" viewBox="0 0 24 24"><path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/><path d="M18 14h-8"/><path d="M15 18h-5"/><path d="M10 6h8v4h-8V6Z"/></symbol>',
  package: '<symbol id="i-package" viewBox="0 0 24 24"><path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7"/><path d="m7.5 4.27 9 5.15"/></symbol>',
  coins: '<symbol id="i-coins" viewBox="0 0 24 24"><circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/></symbol>',
  chart: '<symbol id="i-chart" viewBox="0 0 24 24"><path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/></symbol>',
  clock: '<symbol id="i-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></symbol>',
  heart: '<symbol id="i-heart" viewBox="0 0 24 24"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></symbol>',
};

const ORDER = Object.keys(ICONS);

export function sprite() {
  return [
    '<svg class="sprite" aria-hidden="true" focusable="false">',
    ...ORDER.map((name) => `    ${ICONS[name]}`),
    '  </svg>',
  ].join('\n');
}

// Az aréna oldalain (1v1, skinek) a fő gomb a szerverhez csatlakoztat, a többi oldalon a Discordra visz.
const ARENA_PAGES = new Set(['1v1', '1v1-toplista', '1v1-elo', 'skins', 'jatekos']);

// Az aloldalakon a menüben a szülőoldal kapja az aria-current jelölést (az 1v1 toplistáján és ELO-oldalán az „1v1 Aréna”).
const PARENT = { '1v1-toplista': '1v1', '1v1-elo': '1v1' };

// A kattintásmérés forrásneve (a functions/discord.js csak kisbetűt, számot és kötőjelet fogad el).
export const discordHref = (page, where) => `/discord?src=${page}-${where}`;

// A menü: a két fő irány és a közös toplista, egy elválasztó után a gyakori aloldalak. key: ezen az oldalon
// aria-current="page". A sorszám (idx) csak a telefonos (teljes képernyős) menüben látszik.
const NAV = [
  { label: 'Community', href: '/kozosseg', key: 'kozosseg', idx: '01' },
  { label: '1v1 Aréna', href: '/1v1', key: '1v1', idx: '02' },
  { label: 'Toplista', href: '/toplista', key: 'toplista', idx: '03', group: true },
  { label: 'Skinek', href: '/skins', key: 'skins' },
  { label: 'Parancsok', href: '/parancsok', key: 'parancsok' },
  { label: 'Frissítések', href: '/frissitesek', key: 'frissitesek' },
  // Csak a telefonos menüben (asztalon a felső sáv szíves gombja látszik helyette).
  { label: 'Támogatás', href: '/tamogatas', key: 'tamogatas', mobile: true, icon: 'heart' },
];

function current(item, page, { parent = true } = {}) {
  const match = item.key === page || (parent && item.key === PARENT[page]);
  return item.key && match ? ' aria-current="page"' : '';
}

const ICON = (name, extra = '') => `<svg class="icon${extra}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

// A főoldalon (a 2026. decemberi áttervezés óta, a tulajdonos kérése) egységesen magyar elnevezések és sorszám nélküli menü:
// „Community” helyett „Közösség”. A többi oldal menüje és lábléce változatlan.
const HOME_LABELS = { Community: 'Közösség' };
const labelFor = (label, page) => (page === 'home' ? HOME_LABELS[label] ?? label : label);

export function topbar(page) {
  const home = page === 'home';
  const homeLabel = home ? 'CS2 HUN – vissza az oldal tetejére' : 'CS2 HUN – főoldal';
  const links = NAV.map((item) => {
    const idx = item.idx && !home ? `<span class="nav__idx" aria-hidden="true">${item.idx}</span>` : '';
    const icon = item.icon ? ICON(item.icon, ' icon--fill nav__icon') : '';
    const cls = item.mobile ? 'nav__link nav__link--mobile' : 'nav__link';
    const link = `        <a class="${cls}" href="${item.href}"${current(item, page)}>${idx}${labelFor(item.label, page)}${icon}</a>`;
    return item.group && !home ? `${link}\n        <span class="nav__sep" aria-hidden="true"></span>` : link;
  }).join('\n');
  const arena = ARENA_PAGES.has(page);
  // Közös Steam-belépés (site.js: setupAccount): kilépve „Belépés”, belépve a profilkép, a név és egy kis menü (Profilom,
  // Skinjeim, Kilépés). Szűkebb kijelzőn csak az ikon / a profilkép. A skinválasztón a saját belépőgombja van, ott nem kell.
  const account = page === 'skins' ? '' : `        <div class="account">
          <button class="account-btn" type="button" aria-haspopup="true" aria-expanded="false" aria-label="Belépés Steammel" title="Belépés Steammel" data-account>
            ${ICON('steam', ' icon--fill account-btn__steam')}
            <span class="account-btn__face" data-account-face></span>
            <span class="account-btn__label" data-account-label>Belépés</span>
            ${ICON('chevron', ' account-btn__chev')}
          </button>
          <div class="account-menu" data-account-menu hidden></div>
        </div>
`;
  // Támogatás (a tulajdonos kérésére jól látható helyen, 2026-11-15): szív és felirat a felső sávban, 1280 px alatt csak a
  // szív, 1024 px alatt a menüben (nav__extra). A /tamogatas oldal írja le (havonta Patreon, köszönetként VIP; egyszeri
  // támogatás Revoluton; skin-adomány Steam-cserével).
  const support = `        <a class="support-btn" href="/tamogatas"${page === 'tamogatas' ? ' aria-current="page"' : ''} aria-label="Támogatás – Patreon, egyszeri támogatás vagy skin" title="Támogass minket: Patreon, egyszeri támogatás vagy skin">
          ${ICON('heart', ' icon--fill support-btn__icon')}<span class="support-btn__label">Támogatás</span>
        </a>
`;
  const actions = arena
    ? `        <a class="icon-btn topbar__discord" href="${discordHref(page, 'nav')}" rel="noopener" aria-label="Discord-szerver" title="Discord">
          ${ICON('discord', ' icon--fill')}
        </a>
        <a class="btn btn--primary btn--sm topbar__cta" href="/1v1#csatlakozas" data-connect>
          ${ICON('steam', ' icon--fill')}
          <span class="btn__long">Csatlakozás</span><span class="btn__short">Játék</span>
        </a>`
    : `        <a class="btn btn--primary btn--sm topbar__cta" href="${discordHref(page, 'nav')}" rel="noopener">
          ${ICON('discord', ' icon--fill')}
          <span class="btn__long">Discord</span><span class="btn__short">Discord</span>
        </a>`;
  return `<header class="topbar" data-topbar>
    <div class="container topbar__inner">
      <a class="brand" href="/" aria-label="${homeLabel}">
        <img class="brand__logo" src="/img/logo-96.png" alt="" width="32" height="32">
        <span class="brand__name">CS2 <b>HUN</b></span>
      </a>
      <nav class="nav" id="site-nav" aria-label="Fő navigáció">
${links}
        <div class="nav__extra">
          <a class="btn btn--primary btn--lg" href="${discordHref(page, 'menu')}" rel="noopener">${ICON('discord', ' icon--fill')}Csatlakozom a Discordhoz</a>
          <a class="btn btn--ghost btn--lg" href="/1v1#csatlakozas" data-connect data-connect-optional>${ICON('steam', ' icon--fill')}<span data-arena-connect-label>Csatlakozás a szerverhez</span></a>
        </div>
      </nav>
      <div class="topbar__actions">
${support}${account}${actions}
        <button class="icon-btn menu-btn" type="button" aria-expanded="false" aria-controls="site-nav" aria-label="Menü" data-menu>
          <span class="menu-btn__bars" aria-hidden="true"><i></i></span>
        </button>
      </div>
    </div>
  </header>`;
}

// A lábléc oszlopai. onPage: ha a link az adott oldalon belüli horgony, ott csak a #horgony kell.
const FOOTER_COLUMNS = [
  {
    title: 'Community',
    links: [
      { label: 'Discord-szerver', href: '/discord' },
      { label: 'A közösség', href: '/kozosseg', key: 'kozosseg' },
      { label: 'A CS2 HUN bot', href: '/kozosseg#bot', page: 'kozosseg' },
      { label: 'A bot parancsai', href: '/parancsok', key: 'parancsok' },
      { label: 'Csapattárs keresése', href: '/csapattars-keresese', key: 'csapattars' },
    ],
  },
  {
    title: '1v1 Aréna',
    links: [
      { label: 'A szerver', href: '/1v1', key: '1v1' },
      { label: 'ELO-toplista', href: '/1v1-toplista', key: '1v1-toplista' },
      { label: 'Így működik az ELO', href: '/1v1-elo', key: '1v1-elo' },
      { label: 'Játékosprofilok', href: '/jatekos', key: 'jatekos' },
      { label: 'Rangok', href: '/1v1#rangok', page: '1v1' },
      { label: 'Skinválasztó', href: '/skins', key: 'skins' },
    ],
  },
  {
    title: 'Tudnivalók',
    links: [
      { label: 'Frissítések', href: '/frissitesek', key: 'frissitesek' },
      { label: 'Aktivitási toplista', href: '/toplista#discord' },
      { label: 'Szabályzat', href: '/kozosseg#szabalyzat', page: 'kozosseg' },
      { label: 'Biztonság', href: '/biztonsag', key: 'biztonsag' },
      { label: 'Támogatás', href: '/tamogatas', key: 'tamogatas' },
      { label: 'GYIK', href: '/kozosseg#gyik', page: 'kozosseg' },
    ],
  },
];

export function footer(page) {
  const columns = FOOTER_COLUMNS.map((column) => {
    const items = column.links.map((link) => {
      const local = link.page === page ? link.href.slice(link.href.indexOf('#')) : link.href;
      const href = local === '/discord' ? discordHref(page, 'footer') : local;
      const rel = local === '/discord' ? ' rel="noopener"' : '';
      return `            <li><a href="${href}"${rel}${current(link, page, { parent: false })}>${link.label}</a></li>`;
    }).join('\n');
    const title = labelFor(column.title, page);
    return `        <nav class="footer__col" aria-label="${title}">
          <h2>${title}</h2>
          <ul>
${items}
          </ul>
        </nav>`;
  }).join('\n');
  return `<footer class="footer">
    <div class="container">
      <div class="footer__top">
        <div class="footer__about">
          <a class="brand" href="/" aria-label="CS2 HUN – főoldal">
            <img class="brand__logo" src="/img/logo-96.png" alt="" width="32" height="32">
            <span class="brand__name">CS2 <b>HUN</b></span>
          </a>
          <p>Egy márka, három projekt: a Counter-Strike 2 Hungary Discord-közösség, a CS2 HUN bot és a CS2 HUN | 1v1 Aréna szerver.</p>
          <div class="footer__social">
            <a class="social" href="${discordHref(page, 'footer')}" rel="noopener" aria-label="CS2 HUN a Discordon" title="Discord">
              <svg class="icon icon--fill" aria-hidden="true" focusable="false"><use href="#i-discord"/></svg>
            </a>
            <a class="social" href="https://www.tiktok.com/@cs2hungary" rel="noopener me" target="_blank" aria-label="CS2 HUN a TikTokon" title="TikTok">
              <svg class="icon icon--fill" aria-hidden="true" focusable="false"><use href="#i-tiktok"/></svg>
            </a>
          </div>
        </div>
${columns}
      </div>
      <div class="footer__bottom">
        <p class="footer__legal">Az oldal nem használ sütiket, és nem követi a látogatókat: a látogatottságot csak a Cloudflare sütimentes, név nélküli összesítője méri, a Discord-gombok kattintásait pedig csak naponta, oldalanként összesítve számoljuk. A toplistán a Discord-profilképek a Discord saját szerveréről töltődnek be. Független, rajongói közösség. A Counter-Strike 2 és a játék grafikái a Valve Corporation tulajdonát képezik; a közösség nem áll kapcsolatban a Valve-vel.</p>
        <button class="motion-toggle" type="button" data-motion-toggle>
          <span data-motion-label>Animációk kikapcsolása</span>
        </button>
      </div>
    </div>
  </footer>`;
}

// A jelölők közé írja a részeket. A jelölők: <!-- layout:sprite --> … <!-- /layout:sprite --> (topbar, footer ugyanígy).
export function applyLayout(html, page) {
  const parts = { sprite: sprite(), topbar: topbar(page), footer: footer(page) };
  let out = html;
  for (const [name, content] of Object.entries(parts)) {
    const pattern = new RegExp(`(<!-- layout:${name} -->)[\\s\\S]*?(<!-- /layout:${name} -->)`);
    if (!pattern.test(out)) continue;
    out = out.replace(pattern, (_, open, close) => `${open}\n  ${content}\n  ${close}`);
  }
  return out;
}

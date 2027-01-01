// A csapatkereső arculatának próbája (2026-12-29): a felállás képe, a rangtáblák, a kártya gombjai és a saját ikonok mind az öt
// módban, kamu adatokkal, adatbázis és Discord nélkül. Futtatás: node scripts/lfg-test/design.js
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const path = require('node:path');

const src = (file) => path.join(__dirname, '..', '..', 'src', file);
const { MODES } = require(src('services/lfgModes.js'));
const { buildAdCard, imageData, lobbyData } = require(src('services/lfgCard.js'));
const { renderLobbyCard } = require(src('services/lfgLobbyCard.js'));
const { rankPlate, displayFont, ensureFonts } = require(src('services/lfgTheme.js'));
const { ICON_NAMES, ensureLfgIcons, slotBar } = require(src('services/lfgIcons.js'));
const { MODE_KEYS, buildFallbackDirectory } = require(src('services/lfgRanks.js'));
const { buildPanel } = require(src('services/lfgPanels.js'));
const { buildManageView } = require(src('services/lfgViews.js'));

// Módonként a rangok feliratai (a Roham rang nélküli).
const directory = buildFallbackDirectory();
const ranksOf = (mode) => (directory.modes[mode].ladder ?? []).map((rank) => rank.label);

const results = [];
function check(name, condition, detail = '') {
  results.push(Boolean(condition));
  process.stdout.write(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail && !condition ? `  -> ${detail}` : ''}\n`);
}
const OWNER = '100000000000000001';
const JOINER = '100000000000000002';

function postFor(mode, status = 'open', joiners = 0) {
  const rank = ranksOf(mode)[2] ?? null;
  return {
    id: 12, guildId: '1', channelId: '2', messageId: '3', mode, ownerId: OWNER, status, teamSize: MODES[mode].teamSize, wanted: MODES[mode].teamSize - 1,
    note: 'Esti meccsek', startAt: null, createdAt: Date.now(), expiresAt: Date.now() + 3600000, roomChannelId: '4', meta: { roomButton: true, ownerName: 'Kereső' }, roles: [],
    members: [{ id: OWNER, name: 'Kereső', rankLabel: rank }, ...Array.from({ length: joiners }, (_, i) => ({ id: String(BigInt(JOINER) + BigInt(i)), name: `Őrült Űrhajós ${i}`, rankLabel: rank }))],
  };
}
const buttonRows = (json) => json.components.filter((item) => item.type === 1).map((row) => row.components);
const count = (json) => 1 + (json.components ?? []).reduce((sum, item) => sum + count(item), 0) + (json.accessory ? 1 : 0);

(async () => {
  ensureFonts();
  const measure = createCanvas(10, 10).getContext('2d');
  for (const [mode, info] of Object.entries(MODES)) {
    for (const [status, joiners] of [['open', 0], ['open', 1], ['full', info.teamSize - 1]]) {
      const post = { ...postFor(mode, status, joiners), closedAt: status === 'full' ? Date.now() : null };
      const data = lobbyData(post);
      // eslint-disable-next-line no-await-in-loop
      const image = await loadImage(await renderLobbyCard(data));
      check(`${mode} (${status}, ${joiners} jelentkező): a kép elkészül, minden helynek van kártyája`, image.width === 1100 && image.height > 300 && data.slots.length === info.teamSize, `${image.width}×${image.height}`);
      for (const url of ['attachment://lobbi.png', null]) {
        const container = buildAdCard(post, { lobbyImageUrl: url }).components.at(-1).toJSON();
        if (url && ranksOf(mode).length) check(`${mode} (${status}): a rangok a képre kerülnek`, data.slots[0].rankLabel === ranksOf(mode)[2]);
        const labels = buttonRows(container).map((row) => row.map((button) => button.label).join(',')).join(' | ');
        check(`${mode} (${status}, ${url ? 'képpel' : 'kép nélkül'}): a gombok változatlanok`, status === 'open'
          ? labels === 'Csatlakozom,Belépés a hangszobába | Kilépek,Kezelés,Szólj, ha keresnek' : labels === 'Belépés a hangszobába,Dicséret', labels);
        check(`${mode} (${status}, ${url ? 'képpel' : 'kép nélkül'}): a Discord határain belül`, count(container) <= 38, count(container));
      }
    }
    // A lezárt keresés keskeny csíkja: a képen a mód és az állapot, alatta a kereső és az idő; kép nélkül a mód is a szövegben.
    for (const status of ['closed', 'expired', 'replaced', 'full']) {
      const post = { ...postFor(mode, status, status === 'full' ? info.teamSize - 1 : 0), closedAt: Date.now(), roomDeletedAt: Date.now() };
      // eslint-disable-next-line no-await-in-loop
      const strip = await loadImage(await renderLobbyCard(imageData(post)));
      const [pictured, plain] = ['attachment://lobbi.png', null].map((url) => JSON.stringify(buildAdCard(post, { lobbyImageUrl: url }).components[0].toJSON()));
      // A kész csapat csíkja alatt egyetlen gomb marad, egy hétig: a Dicséret (praiseFlow.js). A többin nincs gomb.
      const buttons = (buttonRows(JSON.parse(pictured)).flat()).map((button) => button.label).join(',');
      check(`${mode} (${status}): lezárva keskeny képcsík, ${status === 'full' ? 'csak a Dicséret gombbal' : 'gombok nélkül'}`, strip.width === 1100 && strip.height < 150 && pictured.includes('"type":12') && buttons === (status === 'full' ? 'Dicséret' : '')
        && !plain.includes('"type":12') && plain.includes(info.label), pictured);
    }
    // Minden rang neve kifér a legkeskenyebb (ötfős) kártya tábláján is, a legkisebb betűmérettel.
    for (const label of ranksOf(mode)) {
      measure.font = displayFont(22);
      const plate = rankPlate(mode, label);
      check(`${mode}: a(z) „${label}” rang kifér és van saját színe`, measure.measureText(plate.text).width <= 160 && plate.color !== '#4a4a57', JSON.stringify([measure.measureText(plate.text).width, plate]));
    }
  }

  check('a rangos módok mind sorra kerültek', MODE_KEYS.filter((mode) => ranksOf(mode).length >= 6).length === 4);

  // Ikonok: nélkülük is működik minden, feltöltés után mindenhol ott vannak, és kétszer nem töltődnek fel.
  const post = postFor('premier', 'open', 1);
  check('ikonok nélkül a létszámsáv a régi jelekkel', slotBar(post).startsWith('🟩🟩⬛⬛⬛'), slotBar(post));
  check('ikonok nélkül a kártya és a panel felépül', buildAdCard(post).components.length > 0 && buildPanel('premier').components.length === 1);
  const uploaded = new Map();
  const emojis = {
    fetch: async () => ({ find: (test) => [...uploaded.values()].find(test) }),
    create: async ({ name, attachment }) => {
      if (name.endsWith('_kick')) throw new Error('próba-hiba');
      const emoji = { id: String(5000 + uploaded.size), name, size: attachment.length };
      uploaded.set(name, emoji);
      return emoji;
    },
  };
  const { error } = console;
  console.error = () => {};
  const loaded = await ensureLfgIcons({ application: { emojis } });
  console.error = error;
  check('egy hibás ikon nem állítja meg a többit', loaded === ICON_NAMES.length - 1, loaded);
  check('az ikonok neve és mérete a Discord határain belül', [...uploaded.values()].every((emoji) => /^\w{2,32}$/.test(emoji.name) && emoji.size < 256 * 1024));
  const before = uploaded.size;
  console.error = () => {};
  await ensureLfgIcons({ application: { emojis } });
  console.error = error;
  check('újraindításkor nem töltődnek fel újra', uploaded.size === before);
  check('a létszámsáv a saját jelekkel', /^(<:cs2hun_lfg_v1_pipon:\d+>){2}(<:cs2hun_lfg_v1_pipoff:\d+>){3} {2}\*\*2\/5\*\*$/.test(slotBar(post)), slotBar(post));
  const icons = (json) => buttonRows(json).flat().map((button) => button.emoji?.name);
  const card = icons(buildAdCard(post, { lobbyImageUrl: 'attachment://lobbi.png' }).components.at(-1).toJSON());
  check('a kártya minden gombján saját ikon', card.length === 5 && card.every((name) => name?.startsWith('cs2hun_lfg_v1_')), card);
  check('a panel gombjain saját ikon', icons(buildPanel('rush').components[0].toJSON()).every((name) => name?.startsWith('cs2hun_lfg_v1_')));
  check('a kezelőnézet felépül', JSON.stringify(buildManageView(post, { adUrl: 'https://discord.com', bumps: { used: 0, max: 3 } }).embeds[0].toJSON()).includes('Újra értesítés'));

  const failed = results.filter((ok) => !ok).length;
  process.stdout.write(`${results.length - failed}/${results.length} rendben\n`);
  process.exit(failed ? 2 : 0);
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack ?? error}\n`); process.exit(1); });

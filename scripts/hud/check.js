// A középső panelek (HUD) és a játékoslista (TAB) csomagjának ellenőrzése. A CS2 kliense a hibás elrendezést vagy stílust hangtalanul eldobja: a
// játékos nem lát semmit, a szerver nem tud róla. Ezért minden ismert szabályt itt nézünk (források:
// docs/kozepso-panelek.md, docs/tab-jatekoslista.md), és azt is, hogy a plugin által használt nevek tényleg megvannak-e a csomagban.
//
//   node scripts/hud/check.js                      az elrendezések és a stílusok szabályai
//   node scripts/hud/check.js <hud.json> [<tab.json> [<vote.json>]]   ugyanez, és a plugin jeleneteinek minden neve és osztálya
//     (a jelenetek: dotnet run --project scripts/arena-core-test -c Release -- --hud-scenes <hud.json>, ill. --tab-scenes <tab.json>, --vote-scenes <vote.json>)
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const build = require('./build-layout.js');
const tabBuild = require('./build-tab.js');
const voteBuild = require('./build-vote.js');
const images = require('./build-images.js');

const ROOT = path.join(__dirname, '../..');
const ADDON = path.join(ROOT, 'game-server/workshop/cs2hun_vote');
const read = (file) => fs.readFileSync(path.join(ADDON, file), 'utf8');

let fails = 0;
const check = (name, problems) => {
	const list = Array.isArray(problems) ? problems : problems ? [] : ['nem teljesül'];
	console.log(list.length === 0 ? `PASS  ${name}` : `FAIL  ${name}  -> ${list.slice(0, 12).join(' | ')}${list.length > 12 ? ` (+${list.length - 12})` : ''}`);
	if (list.length > 0) fails += 1;
};

// --- Elrendezés -------------------------------------------------------------------------------------------------------
// A kliens csak ezeket az elemeket és tulajdonságokat fogadja el egy szerverről jövő elrendezésben.
const ALLOWED = {
	Panel: ['id', 'class', 'hittest'],
	Label: ['id', 'class', 'hittest', 'text'],
	Image: ['id', 'class', 'hittest', 'src', 'languages'],
	Button: ['id', 'class'],
};

function parseLayout(xml) {
	const nodes = [];
	const problems = [];
	const stack = [];
	const tag = /<!--[\s\S]*?-->|<(\/?)([A-Za-z]+)((?:\s+[A-Za-z_:-]+="[^"]*")*)\s*(\/?)>/g;
	let last = 0;
	for (let m = tag.exec(xml); m; m = tag.exec(xml)) {
		if (xml.slice(last, m.index).trim()) problems.push(`idegen szöveg: ${xml.slice(last, m.index).trim().slice(0, 60)}`);
		last = tag.lastIndex;
		if (!m[2]) continue;
		if (m[1]) {
			const open = stack.pop();
			if (open?.name !== m[2]) problems.push(`rosszul zárt elem: </${m[2]}>`);
			continue;
		}
		const attrs = {};
		for (const [, key, value] of m[3].matchAll(/([A-Za-z_:-]+)="([^"]*)"/g)) {
			if (key in attrs) problems.push(`kétszer: ${key} (${m[2]})`);
			attrs[key] = value;
		}
		const node = { name: m[2], attrs, parent: stack.at(-1) ?? null, children: [] };
		stack.at(-1)?.children.push(node);
		nodes.push(node);
		if (!m[4]) stack.push(node);
	}
	if (xml.slice(last).trim()) problems.push('idegen szöveg a végén');
	if (stack.length > 0) problems.push(`nyitva maradt: ${stack.map((n) => n.name).join(' > ')}`);
	return { nodes, problems };
}

function checkLayout(name, { ownVariables }) {
	const xml = read(`panorama/layout/custom_game/${name}.xml`);
	const { nodes, problems } = parseLayout(xml);
	check(`${name}.xml: jól formált`, problems);
	const [root, ...rest] = nodes;
	check(`${name}.xml: a gyökér <root>, benne <styles> és egyetlen Panel, azonosító nélkül`, root?.name === 'root'
		&& root.children.length === 2 && root.children[0].name === 'styles' && root.children[1].name === 'Panel' && !('id' in root.children[1].attrs));
	const includes = nodes.filter((n) => n.name === 'include');
	check(`${name}.xml: csak a saját lefordított stílusát tölti be`, includes.length === 1 && Object.keys(includes[0].attrs).join() === 'src'
		&& includes[0].attrs.src === `s2r://panorama/styles/custom_game/${name}.vcss_c`);
	const elements = rest.filter((n) => !['styles', 'include'].includes(n.name));
	check(`${name}.xml: csak engedett elem és tulajdonság`, elements.flatMap((n) => {
		if (!ALLOWED[n.name]) return [`<${n.name}>`];
		return Object.keys(n.attrs).filter((a) => !ALLOWED[n.name].includes(a)).map((a) => `<${n.name} ${n.attrs.id ?? ''} ${a}>`);
	}));
	const ids = elements.map((n) => n.attrs.id).filter(Boolean);
	check(`${name}.xml: minden azonosító egyedi`, ids.filter((id, i) => ids.indexOf(id) !== i));
	if (ownVariables) {
		check(`${name}.xml: a felirat változója a saját neve`, elements.filter((n) => n.name === 'Label' && n.attrs.text.includes('{')
			&& n.attrs.text !== `{s:${n.attrs.id}}`).map((n) => `${n.attrs.id}: ${n.attrs.text}`));
		check(`${name}.xml: a gombon belül semmi nem fogja el a kattintást`, elements.filter((n) => {
			for (let p = n.parent; p; p = p.parent) if (p.name === 'Button') return n.attrs.hittest !== 'false' || n.name === 'Button';
			return false;
		}).map((n) => n.attrs.id ?? n.attrs.class));
	}
	return { elements, ids: new Set(ids), classes: new Set(elements.flatMap((n) => (n.attrs.class ?? '').split(/\s+/)).filter(Boolean)) };
}

// --- Stílus -----------------------------------------------------------------------------------------------------------
// A Panorama saját CSS-e: ami itt nincs, azt vagy nem ismeri, vagy még nem próbáltuk (bővíteni csak kipróbált tulajdonsággal).
const PROPERTIES = new Set(`align animation-delay animation-direction animation-duration animation-iteration-count animation-name animation-timing-function
	background-color background-image background-position background-repeat background-size border border-bottom border-left border-radius border-right border-top
	box-shadow color flow-children font-family font-size font-weight height horizontal-align ignore-parent-flow letter-spacing line-height margin margin-bottom
	margin-left margin-right margin-top max-height max-width min-height min-width opacity overflow padding padding-bottom padding-left padding-right padding-top
	text-align text-overflow text-transform transform transform-origin transition-delay transition-duration transition-property transition-timing-function vertical-align
	visibility wash-color white-space width z-index`.split(/\s+/));

function parseStyle(css) {
	const problems = [];
	const rules = [];
	const text = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
	const at = (index) => text.slice(0, index).split('\n').length;
	const body = (start) => {
		let depth = 0;
		for (let i = start; i < text.length; i += 1) {
			if (text[i] === '{') depth += 1;
			else if (text[i] === '}' && (depth -= 1) === 0) return i;
		}
		return -1;
	};
	let i = 0;
	while (i < text.length) {
		const open = text.indexOf('{', i);
		if (open < 0) {
			if (text.slice(i).trim()) problems.push(`${at(i)}. sor: idegen szöveg`);
			break;
		}
		const close = body(open);
		if (close < 0) {
			problems.push(`${at(open)}. sor: nyitva maradt`);
			break;
		}
		rules.push({ selector: text.slice(i, open).trim(), body: text.slice(open + 1, close), line: at(i + text.slice(i, open).search(/\S/)) });
		i = close + 1;
	}
	return { rules, problems };
}

const declarations = (rule) => rule.body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
	const colon = d.indexOf(':');
	return { property: d.slice(0, colon).trim(), value: d.slice(colon + 1).trim(), raw: d };
});

function checkStyle(name) {
	const { rules, problems } = parseStyle(read(`panorama/styles/custom_game/${name}.css`));
	const frames = rules.filter((r) => r.selector.startsWith('@'));
	const plain = rules.filter((r) => !r.selector.startsWith('@'));
	check(`${name}.css: jól formált`, problems);
	const all = plain.flatMap((r) => declarations(r).map((d) => ({ ...d, rule: r })));
	check(`${name}.css: minden sor „tulajdonság: érték”, pontosvesszővel`, all.filter((d) => !/^[a-z-]+$/.test(d.property) || !d.value || /[\n{}]/.test(d.value) || d.value.includes(':')
		&& !d.value.includes('s2r://')).map((d) => `${d.rule.selector}: ${d.raw.replace(/\s+/g, ' ').slice(0, 60)}`));
	check(`${name}.css: csak kipróbált Panorama-tulajdonság`, all.filter((d) => !PROPERTIES.has(d.property)).map((d) => `${d.rule.selector}: ${d.property}`));
	check(`${name}.css: @keyframes: a neve idézőjelben, @media és @import nincs`, frames.filter((r) => !/^@keyframes '[a-z0-9-]+'$/.test(r.selector)).map((r) => r.selector));
	const named = new Set(frames.map((r) => /'([^']+)'/.exec(r.selector)?.[1]));
	check(`${name}.css: minden animáció megvan`, all.filter((d) => d.property === 'animation-name' && !named.has(d.value.replace(/'/g, ''))).map((d) => d.value));
	const classes = new Set(plain.flatMap((r) => [...r.selector.matchAll(/\.([A-Za-z0-9_-]+)/g)].map((m) => m[1])));
	return { rules: plain, frames, all, classes };
}

// A csomag saját képei: a stílusban megnevezett mind megvan-e.
const OWN_IMAGE = /^url\("s2r:\/\/panorama\/images\/custom_game\/cs2hun\/([a-z0-9_]+)\.vsvg"\)$/;
const ownImages = (style) => style.all.filter((d) => d.property === 'background-image').map((d) => OWN_IMAGE.exec(d.value)?.[1]).filter(Boolean);

const hud = checkLayout('cs2hun_hud', { ownVariables: true });
const hudStyle = checkStyle('cs2hun_hud');
const vote = checkLayout('cs2hun_vote', { ownVariables: false });
const voteStyle = checkStyle('cs2hun_vote');

check('cs2hun_hud.xml: egyezik a készítővel (node scripts/hud/build-layout.js)', fs.readFileSync(build.OUT, 'utf8') === build.xml);
check('cs2hun_hud.css: a mozgó animáció csak átlátszóságot változtat', hudStyle.frames.filter((r) => [...r.body.matchAll(/([a-z-]+)\s*:/g)].some((m) => m[1] !== 'opacity')).map((r) => r.selector));
check('cs2hun_hud.css: méret és láthatóság nem animálható', hudStyle.all.filter((d) => d.property === 'transition-property' && /\b(width|height|visibility|margin|padding)\b/.test(d.value))
	.map((d) => `${d.rule.selector}: ${d.value}`));
check('cs2hun_hud.css: a fegyverek képe a játéké, minden más a saját rajzunk', hudStyle.all.filter((d) => d.property === 'background-image' && d.value !== 'none' && !OWN_IMAGE.test(d.value)
	&& !(/^\.i-[a-z0-9_]+$/.test(d.rule.selector) && /^url\("s2r:\/\/panorama\/images\/icons\/equipment\/[a-z0-9_]+\.vsvg"\)$/.test(d.value))).map((d) => `${d.rule.selector}: ${d.value}`));
// Ugyanazon az elemen ugyanazt a tulajdonságot nem mozgathatja animáció és áttűnés egyszerre: a kettő kioltja egymást.
check('cs2hun_hud.css: a lüktető elemnek nincs áttűnése', hudStyle.all.filter((d) => d.property === 'animation-name').map((d) => d.rule.selector.split('.')[1])
	.filter((cls) => hudStyle.all.some((d) => d.property === 'transition-property' && new RegExp(`\\.${cls}(\\.|$)`).test(d.rule.selector))));

// --- A plugin nevei ---------------------------------------------------------------------------------------------------
const source = fs.readFileSync(path.join(ROOT, 'game-server/plugin/CS2HUN/Hud/HudIds.cs'), 'utf8');
const constant = (name) => /(?:const (?:int|string) )/.test(source) && new RegExp(`const (?:int|string) ${name} = "?([^";]+)"?;`).exec(source)?.[1];
check('HudIds.cs: a számok egyeznek az elrendezéssel', [['Groups', build.GROUPS], ['TilesPerGroup', build.TILES_PER_GROUP], ['Rows', build.ROWS], ['HelpRows', build.HELP]]
	.filter(([name, value]) => Number(constant(name)) !== value).map(([name, value]) => `${name}: ${constant(name)} ≠ ${value}`));
const sections = ['Card', 'Elo', 'Rank', 'Tally', 'Note', 'Hello', 'Menu', 'Entry'].map(constant);
check('HudIds.cs: minden panel megvan', sections.filter((id) => !hud.ids.has(id)));
check('HudIds.cs: az elrendezés és a lefordított fájlok neve', constant('Layout') === 'panorama/layout/custom_game/cs2hun_hud.xml'
	&& ['panorama/layout/custom_game/cs2hun_hud.vxml_c', 'panorama/styles/custom_game/cs2hun_hud.vcss_c'].every((f) => source.includes(`"${f}"`)));
const weapons = [...source.slice(source.indexOf('WeaponIcons = new(')).split('};')[0].matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
check('minden fegyver és rang ikonja megvan a stílusban', weapons.length < 30 ? ['a fegyverlista nem olvasható'] : [...weapons.map((w) => `i-${w}`),
	...Array.from({ length: 18 }, (_, i) => `r-${i}`), 'r-new', 'r-bot'].filter((c) => !hudStyle.classes.has(c)));
check('az út a következő rangig: minden lépésnek van stílusa', Array.from({ length: Number(constant('RoadSteps')) }, (_, i) => `p-${i + 1}`).filter((c) => !hudStyle.classes.has(c)));
// Amit a stílus egy azonosítóra vagy osztályra ír, az az elrendezésben (vagy a plugin által ráadva) létezik.
// A HUD_SCOREBOARD_VISIBLE-t a játék teszi fel a felületre, amíg a játékos a TAB-ot nyomja.
// Az AspectRatio… osztályokat szintén a játék teszi fel, a képernyő aránya szerint (a saját felülete is ezeket használja).
const toggled = new Set(['HUD_SCOREBOARD_VISIBLE', 'AspectRatio4x3', 'AspectRatio16x10', 'shown', 'on', 'link', 'active', 'minus', 'plus', 'breathe', 'ask',
	'state', 'win', 'loss', 'quiet', 'special', 'record', 'solo', 'no-sub', 'top', 'no-road']);
check('cs2hun_hud.css: nincs gazdátlan osztály', [...hudStyle.classes].filter((c) => !hud.classes.has(c) && !toggled.has(c) && !/^([irp]|icon)-/.test(c)));
check('cs2hun_hud.xml: minden osztálynak van stílusa', [...hud.classes].filter((c) => !hudStyle.classes.has(c)));

// --- A játékoslista (TAB) ---------------------------------------------------------------------------------------------
const tab = checkLayout('cs2hun_tab', { ownVariables: false });
const tabStyle = checkStyle('cs2hun_tab');
check('cs2hun_tab.xml: egyezik a készítővel (node scripts/hud/build-tab.js)', fs.readFileSync(tabBuild.OUT, 'utf8') === tabBuild.xml);
check('cs2hun_tab.xml: a felirat változója a saját neve (az oszlopok neve kétszer szerepel)', tab.elements.filter((n) => n.name === 'Label' && n.attrs.text.includes('{')
	&& n.attrs.text !== `{s:${n.attrs.id}}` && !/^\{s:col_(kd|elo)\}$/.test(n.attrs.text)).map((n) => `${n.attrs.id}: ${n.attrs.text}`));
check('cs2hun_tab.xml: semmi nem fogja el az egeret', tab.elements.filter((n) => n.attrs.hittest !== 'false').map((n) => n.attrs.id ?? n.attrs.class));
check('cs2hun_tab.css: nincs mozgás és áttűnés (a TAB lenyomásakor azonnal kész)', tabStyle.frames.length + tabStyle.all.filter((d) => /^(transition|animation)/.test(d.property)).length === 0);
const visibleRule = tabStyle.rules.find((r) => r.selector === '.HUD_SCOREBOARD_VISIBLE .tab.on');
const hiddenRule = tabStyle.rules.find((r) => r.selector === '.tab');
check('cs2hun_tab.css: alapból rejtve, és csak a TAB alatt, a bekapcsoltnak látszik', /visibility:\s*visible/.test(visibleRule?.body ?? '') && /visibility:\s*collapse/.test(hiddenRule?.body ?? ''));
const tabToggled = new Set(['HUD_SCOREBOARD_VISIBLE', 'on', 'shown', 'mine', 'empty', 'free', 'winner', 'loser', 'resting', 'watching', 'bot', 'owner', 'admin', 'vip', 'few', 'tall', 'd2', 'd3',
	'm-1', 'm-2', 'm-3', 'f-silver', 'f-nova', 'f-guardian', 'f-eagle', 'f-supreme', 'f-global']);
check('cs2hun_tab.css: nincs gazdátlan osztály', [...tabStyle.classes].filter((c) => !tab.classes.has(c) && !tabToggled.has(c) && !/^r-/.test(c)));
check('cs2hun_tab.xml: minden osztálynak van stílusa', [...tab.classes].filter((c) => !tabStyle.classes.has(c)));
check('cs2hun_tab.css: minden rangnak, az új játékosnak és a botnak is van jelvénye', [...Array.from({ length: 18 }, (_, i) => `r-${i}`), 'r-new', 'r-bot'].filter((c) => !tabStyle.classes.has(c)));
const tabSource = fs.readFileSync(path.join(ROOT, 'game-server/plugin/CS2HUN/Tab/TabIds.cs'), 'utf8');
check('TabIds.cs: a számok és a fájlnevek egyeznek az elrendezéssel', [['Arenas', tabBuild.ARENAS], ['Waiting', tabBuild.WAITING]]
	.filter(([name, value]) => !tabSource.includes(`const int ${name} = ${value};`)).map(([name]) => name)
	.concat(['panorama/layout/custom_game/cs2hun_tab.xml', 'panorama/layout/custom_game/cs2hun_tab.vxml_c', 'panorama/styles/custom_game/cs2hun_tab.vcss_c'].filter((f) => !tabSource.includes(`"${f}"`))));

// --- A pályaszavazás --------------------------------------------------------------------------------------------------
check('cs2hun_vote.xml: egyezik a készítővel (node scripts/hud/build-vote.js)', fs.readFileSync(voteBuild.OUT, 'utf8') === voteBuild.xml);
// Amit a RockTheVote 2.4.0 megszólít (CustomHud.cs, RtvToast.cs): ha egy hiányzik, a szavazás nem látszik vagy nem kattintható.
const rtvIds = ['rtv_vote_dialog', 'rtv_header', 'rtv_vote_close', 'rtv_timer', 'rtv_toast', 'rtv_toast_header', 'rtv_toast_desc', 'rtv_toast_desc_num', 'rtv_toast_instr', 'rtv_toast_instr_cmd',
	'rtv_toast_instr_post', 'rtv_toast_bar_track', 'rtv_toast_bar', ...Array.from({ length: voteBuild.ROWS }, (_, i) => [`rtv_vote_${i + 1}`, `rtv_label_${i + 1}`, `rtv_count_${i + 1}`]).flat()];
check('cs2hun_vote.xml: a RockTheVote minden eleme megvan, a sorok gombok', [...rtvIds.filter((id) => !vote.ids.has(id)),
	...vote.elements.filter((n) => /^rtv_vote_(\d+|close)$/.test(n.attrs.id ?? '') && n.name !== 'Button').map((n) => n.attrs.id)]);
check('cs2hun_vote.xml: a feliratok változója', vote.elements.filter((n) => n.name === 'Label' && n.attrs.id && n.attrs.text !== `{s:${n.attrs.id.replace('rtv_label_', 'rtv_option_')}}`).map((n) => n.attrs.id));
check('cs2hun_vote.xml: a gombon belül semmi nem fogja el a kattintást', vote.elements.filter((n) => {
	for (let p = n.parent; p; p = p.parent) if (p.name === 'Button') return n.attrs.hittest !== 'false' || n.name === 'Button';
	return false;
}).map((n) => n.attrs.id ?? n.attrs.class));
check('cs2hun_vote.css: a mozgó animáció csak átlátszóságot változtat', voteStyle.frames.filter((r) => [...r.body.matchAll(/([a-z-]+)\s*:/g)].some((m) => m[1] !== 'opacity')).map((r) => r.selector));
check('cs2hun_vote.css: méret és láthatóság nem animálható', voteStyle.all.filter((d) => d.property === 'transition-property' && /\b(width|height|visibility|margin|padding)\b/.test(d.value))
	.map((d) => `${d.rule.selector}: ${d.value}`));
const voteToggled = new Set(['AspectRatio4x3', 'AspectRatio16x10', 'ours', 'many', 'decided', 'lead', 'none', 'last', 'rtv-row-hidden', 'rtv-row-voted', 'rtv-row-winner', 'rtv-dialog-hidden',
	'rtv-toast-on', 'rtv-bar-on', 'rtv-run']);
check('cs2hun_vote.css: nincs gazdátlan osztály', [...voteStyle.classes].filter((c) => !vote.classes.has(c) && !voteToggled.has(c) && !/^([st]-\d+|rtv-dur-\d+)$/.test(c)));
check('cs2hun_vote.xml: minden osztálynak van stílusa', [...vote.classes].filter((c) => !voteStyle.classes.has(c)));
const voteSource = fs.readFileSync(path.join(ROOT, 'game-server/plugin/CS2HUN/Hud/HudVote.cs'), 'utf8');
const steps = (name) => Array.from({ length: Number(new RegExp(`const int ${name} = (\\d+);`).exec(voteSource)?.[1] ?? 0) }, (_, i) => i + 1);
check('HudVote.cs: a sáv és az óra minden lépésének van stílusa, a sorok száma egyezik', steps('MaxRows').length !== voteBuild.ROWS ? ['MaxRows'] : [...steps('ShareSteps').map((n) => `s-${n}`), ...steps('TimeSteps').map((n) => `t-${n}`)]
	.filter((c) => !voteStyle.classes.has(c)));

// --- A rajzok ---------------------------------------------------------------------------------------------------------
const drawn = Object.keys(images.FILES);
const onDisk = fs.readdirSync(images.OUT).map((f) => f.replace(/\.svg$/, ''));
check('rajzok: a mappában pontosan a készítő rajzai vannak (node scripts/hud/build-images.js)', [...drawn.filter((n) => !onDisk.includes(n)), ...onDisk.filter((n) => !drawn.includes(n)),
	...drawn.filter((n) => onDisk.includes(n) && fs.readFileSync(path.join(images.OUT, `${n}.svg`), 'utf8') !== images.FILES[n]).map((n) => `${n} régi`)]);
check('rajzok: csak path és egyenes színátmenet (a CS2 rajzolója ennyit biztosan ért)', drawn.flatMap((n) => [...images.FILES[n].matchAll(/<([a-zA-Z]+)/g)].map((m) => m[1])
	.filter((t) => !['svg', 'path', 'defs', 'linearGradient', 'stop'].includes(t)).map((t) => `${n}: <${t}>`)));
check('rajzok: ép számok', drawn.filter((n) => /NaN|undefined|Infinity/.test(images.FILES[n])));
check('rajzok: mind különböző', new Set(Object.values(images.FILES)).size === drawn.length);
const usedImages = new Set([...ownImages(hudStyle), ...ownImages(tabStyle), ...ownImages(voteStyle)]);
check('rajzok: a stílusban megnevezett mind megvan, és mind használatban van', [...[...usedImages].filter((n) => !drawn.includes(n)), ...drawn.filter((n) => !usedImages.has(n))]);
for (const [name, style] of [['cs2hun_tab', tabStyle], ['cs2hun_vote', voteStyle]]) {
	check(`${name}.css: kép csak a saját rajzok közül`, style.all.filter((d) => d.property === 'background-image' && d.value !== 'none' && !OWN_IMAGE.test(d.value)).map((d) => `${d.rule.selector}: ${d.value}`));
}
// Amit egy stílus használ, annak a meglétét a szerver a panel bekapcsolása előtt a csomagban ellenőrzi (rank_00–rank_17: számolva).
// A belépési választó meglétét külön nézi (HudEntryView.cs: a régebbi csomagban még nincs benne, ott a menü helyén jelenik meg).
const entrySource = fs.readFileSync(path.join(ROOT, 'game-server/plugin/CS2HUN/Hud/HudEntryView.cs'), 'utf8');
// Ami nélkül a régebbi csomag is ép: a néző jele helyett ott a szünetelőé látszik.
const optional = new Set(['mark_watch']);
const compiled = (text) => new Set([...text.slice(text.indexOf('Compiled ='), text.indexOf('.ToArray()')).matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]));
for (const [file, text, style] of [['TabIds.cs', tabSource, tabStyle], ['HudIds.cs', source, hudStyle]]) {
	const known = new Set([...compiled(text), ...(style === hudStyle ? compiled(entrySource) : [])]);
	const used = [...new Set(ownImages(style))].filter((n) => !/^rank_\d+$/.test(n) && !optional.has(n));
	check(`${file}: a szerver minden rajz meglétét nézi`, used.length < 20 ? ['a lista nem olvasható'] : [...used.filter((n) => !known.has(n) && !known.has(/^plate_([a-z]+)_[lr]$/.exec(n)?.[1] ?? '')),
		...[...known].filter((n) => /_/.test(n) && !drawn.includes(n)).map((n) => `${n}: nincs ilyen rajz`)]);
}

// --- A jelenetek ------------------------------------------------------------------------------------------------------
function checkScenes(name, file, layout, style, classes, skip) {
	const ops = JSON.parse(fs.readFileSync(file, 'utf8')).flatMap((s) => s.ops);
	check(`${name} jelenetei: ${ops.length} változás beolvasva`, ops.length > 300);
	check(`${name} jelenetei: minden megnevezett elem megvan`, [...new Set(ops.map((o) => o.panel))].filter((id) => !layout.ids.has(id) && !/^(col_(kd|elo)|rtv_option_\d+)$/.test(id)));
	const labels = new Set(layout.elements.filter((n) => n.name === 'Label').map((n) => n.attrs.id));
	check(`${name} jelenetei: szöveg csak feliratnak megy`, [...new Set(ops.filter((o) => o.text != null).map((o) => o.panel))].filter((id) => !labels.has(id) && !/^(col_(kd|elo)|rtv_option_\d+)$/.test(id)));
	check(`${name} jelenetei: minden ráadott osztálynak van stílusa`, [...new Set(ops.filter((o) => o.cls).map((o) => o.cls))].filter((c) => c !== 'd1' && !style.classes.has(c)));
	// Az osztály ott hat, ahova a stílus írja: „elo.minus” csak akkor változtat, ha van rá szabály az elem osztályaival.
	const styled = (id, cls) => {
		const own = (layout.elements.find((n) => n.attrs.id === id)?.attrs.class ?? '').split(/\s+/);
		return style.rules.some((r) => r.selector.split(',').some((part) => part.trim().split(/\s+/).some((unit) => {
			const names = [...unit.matchAll(/\.([A-Za-z0-9_-]+)/g)].map((m) => m[1]);
			return names.includes(cls) && names.every((n) => n === cls || own.includes(n) || classes.has(n));
		})));
	};
	check(`${name} jelenetei: a ráadott osztály az adott elemen is számít`, [...new Set(ops.filter((o) => o.cls && o.on && o.cls !== 'd1').map((o) => `${o.panel} ${o.cls}`))]
		.filter((pair) => !styled(...pair.split(' '))));
	const used = new Set(ops.map((o) => o.panel));
	check(`${name} jelenetei: az elrendezés minden azonosítóját használja valami`, [...layout.ids].filter((id) => !used.has(id) && !skip.test(id)));
}
const [hudScenes, tabScenes, voteScenes] = process.argv.slice(2);
if (hudScenes) checkScenes('panelek', hudScenes, hud, hudStyle, toggled, /^(nav_|page_|act_|tile_|row_|group_|entry_(play|watch)$)/);
// Az arénák oldala csak állapotot kap (üres, saját, státusz), a ritka jelek (érem, láng, gyenge kapcsolat) pedig nem minden helyen fordulnak elő.
if (tabScenes) checkScenes('játékoslista', tabScenes, tab, tabStyle, tabToggled, /^(a\d+[lr](_(medal|place|role|fire|streak|net))?|w\d+_(role|away))$/);

// Az rtv_label_N változója rtv_option_N; amelyik sorra senki nem szavazott, annak a sávja nem kap semmit.
if (voteScenes) checkScenes('pályaszavazás', voteScenes, vote, voteStyle, voteToggled, /^(rtv_label_|rtv_toast|vote_share_)/);

// --- A csomag készítője -----------------------------------------------------------------------------------------------
const ps1 = read('build.ps1');
check('build.ps1: az új panel fájljait is lefordítja és ellenőrzi', ['layout\\custom_game\\cs2hun_hud.xml', 'styles\\custom_game\\cs2hun_hud.css', 'layout\\custom_game\\cs2hun_hud.vxml_c', 'styles\\custom_game\\cs2hun_hud.vcss_c',
	'layout\\custom_game\\cs2hun_tab.xml', 'styles\\custom_game\\cs2hun_tab.css', 'layout\\custom_game\\cs2hun_tab.vxml_c', 'styles\\custom_game\\cs2hun_tab.vcss_c']
	.filter((f) => !ps1.includes(`"panorama\\${f}"`)));

check('build.ps1: a rajzokat a mappából veszi', ps1.includes('$ImageDir = "panorama\\images\\custom_game\\cs2hun"') && ps1.includes('$Outputs += "$ImageDir\\$($image.BaseName).vsvg_c"'));

console.log(fails === 0 ? 'Minden rendben.' : `${fails} hiba`);
process.exitCode = fails === 0 ? 0 : 1;

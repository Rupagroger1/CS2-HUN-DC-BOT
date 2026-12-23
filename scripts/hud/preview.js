// A játék középső paneljeinek képe böngészőben, a valódi forrásból (cs2hun_hud.xml + cs2hun_hud.css), azzal a tartalommal,
// amit a plugin küld. Így a kinézet a játék nélkül is megnézhető; a végső próba a játékban a !kartyak.
//
//   dotnet run --project scripts/arena-core-test -c Release -- --hud-scenes /tmp/jelenetek.json
//   node scripts/hud/preview.js /tmp/jelenetek.json /tmp/kepek [--icons mappa] [--font fájl.woff2] [--only név,név]
//     [--panel cs2hun_vote]   a pályaszavazó panel (saját jelenetekkel)
//     [--panel cs2hun_tab]    a játékoslista (--tab-scenes); alatta pirossal a gyári lista helye: ha látszik, a tábla nem takarja el
//     [--width 1440]          a képernyő szélessége 1080 magasságnál (4:3-as képernyőn 1440)
//
// A Panorama (a CS2 felülete) elrendezése nem a weboldalaké, ezt itt fordítjuk át: a flow-children sorba vagy oszlopba rak,
// e nélkül a gyerekek egymás fölött vannak és a horizontal-align / vertical-align igazítja őket; a fill-parent-flow a
// maradék hely; a „text-overflow: shrink” kisebb betűt választ; a wash-color átfesti a képet.
// A játék ikonjai és betűje nincsenek a tárhelyen (a Valve-é): --icons nélkül helyőrző, --font nélkül hasonló betű látszik.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..', 'game-server', 'workshop', 'cs2hun_vote', 'panorama');
const layoutFile = (name) => path.join(root, 'layout', 'custom_game', `${name}.xml`);
const styleFile = (name) => path.join(root, 'styles', 'custom_game', `${name}.css`);

const PLACEHOLDER = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="10" rx="1" fill="white"/></svg>';
const dataUri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

// „s2r://panorama/images/icons/ui/pause.vsvg” → a mappa ui__pause.svg fájlja.
// A csomag saját képei (s2r://panorama/images/custom_game/…) a tárhelyről jönnek.
function icon(url, dir) {
	const own = /^s2r:\/\/panorama\/(images\/custom_game\/.+)\.vsvg$/.exec(url);
	if (own) return dataUri(fs.readFileSync(path.join(root, `${own[1]}.svg`), 'utf8'));
	const name = url.replace(/^s2r:\/\/panorama\/images\/icons\//, '').replace(/\.vsvg$/, '').replace(/\//g, '__');
	const file = dir && path.join(dir, `${name}.svg`);
	return dataUri(file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : PLACEHOLDER);
}

const OWN = { 'flow-children': '--flow', 'horizontal-align': '--halign', 'vertical-align': '--valign', 'wash-color': '--wash' };

function css(iconDir, name = 'cs2hun_hud') {
	let text = fs.readFileSync(styleFile(name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	text = text.replace(/url\(\s*"(s2r:[^"]+)"\s*\)/g, (_, url) => `url("${icon(url, iconDir)}")`);
	for (const [from, to] of Object.entries(OWN)) text = text.replace(new RegExp(`(^|[;{\\s])${from}\\s*:`, 'g'), `$1${to}:`);
	text = text
		.replace(/(width|height)\s*:\s*fill-parent-flow\(\s*([\d.]+)\s*\)/g, '--fill-$1: $2')
		.replace(/(width|height)\s*:\s*fit-children/g, '$1: max-content')
		.replace(/visibility\s*:\s*collapse/g, 'display: none !important')
		.replace(/visibility\s*:\s*visible/g, 'display: var(--display) !important')
		.replace(/text-overflow\s*:\s*shrink/g, '--shrink: 1')
		.replace(/text-overflow\s*:\s*ellipsis/g, '--cut: 1; overflow: hidden; text-overflow: ellipsis')
		.replace(/font-family\s*:[^;]+;/g, "font-family: HudFont0, HudFont1, 'Barlow Semi Condensed', 'Arial Narrow', sans-serif;");
	const props = ['--flow', '--halign', '--valign', '--wash', '--fill-width', '--fill-height', '--shrink', '--cut'];
	return props.map((p) => `@property ${p} { syntax: '*'; inherits: false; }`).join('\n') + text;
}

function html(xml) {
	const body = xml.slice(xml.indexOf('</styles>') + 9, xml.indexOf('</root>')).replace(/<!--[\s\S]*?-->/g, '');
	return body.replace(/<(\/?)(Panel|Label|Button)\b([^>]*?)(\/?)>/g, (_, close, tag, attrs, self) => {
		if (close) return '</div>';
		const text = /\btext="([^"]*)"/.exec(attrs)?.[1];
		const rest = attrs.replace(/\s(text|hittest)="[^"]*"/g, '');
		return `<div data-tag="${tag}"${text != null ? ` data-text="${text}"` : ''}${rest}>${self ? '</div>' : ''}`;
	});
}

// A böngészőben fut: a jelenet osztályai és szövegei, utána a Panorama-elrendezés átfordítása.
function draw(ops) {
	const at = (id) => document.getElementById(id);
	const vars = {};
	for (const op of ops) {
		if (op.text != null) vars[op.panel] = op.text;
		else at(op.panel)?.classList.toggle(op.cls, op.on);
	}
	for (const label of document.querySelectorAll('[data-text]')) {
		label.textContent = label.dataset.text.replace(/\{s:(\w+)\}/g, (_, name) => vars[name] ?? '');
	}
	const prop = (el, name) => getComputedStyle(el).getPropertyValue(name).trim();
	const self = { left: 'start', top: 'start', center: 'center', right: 'end', bottom: 'end', '': 'start', middle: 'center' };
	const all = [...document.querySelectorAll('#stage [data-tag]')];
	for (const el of all) {
		const flow = prop(el, '--flow');
		el.style.setProperty('--display', flow ? 'flex' : 'grid');
		el.style.display = flow ? 'flex' : 'grid';
		if (flow) el.style.flexDirection = flow.startsWith('right') ? 'row' : 'column';
		if (flow === 'right-wrap') Object.assign(el.style, { flexWrap: 'wrap', alignContent: 'flex-start' });
		if (el.dataset.tag === 'Label') el.style.display = 'block';
		if (el.dataset.tag === 'Label') el.style.setProperty('--display', 'block');
	}
	for (const el of all) {
		const parent = el.parentElement;
		const flow = parent.id === 'stage' ? '' : prop(parent, '--flow');
		const h = self[prop(el, '--halign')];
		const v = self[prop(el, '--valign')];
		const fill = { w: prop(el, '--fill-width'), h: prop(el, '--fill-height') };
		if (!flow) Object.assign(el.style, { gridArea: '1 / 1', justifySelf: h, alignSelf: v, ...(fill.h && { height: '100%' }), ...(fill.w && { width: '100%' }) });
		else {
			const main = flow === 'right' ? fill.w : fill.h;
			Object.assign(el.style, { flex: main ? `${main} 1 0` : 'none', alignSelf: flow === 'right' ? v : h, ...(main && { minWidth: 0, minHeight: 0 }) });
		}
		const wash = prop(el, '--wash');
		if (wash) {
			const image = getComputedStyle(el).backgroundImage;
			if (image !== 'none') {
				Object.assign(el.style, { webkitMaskImage: image, webkitMaskSize: 'contain', webkitMaskPosition: '50% 50%', webkitMaskRepeat: 'no-repeat', backgroundImage: 'none', backgroundColor: wash });
			}
		}
	}
	const shrunk = [];
	for (const el of all.filter((e) => prop(e, '--shrink') && e.offsetParent)) {
		let size = parseFloat(getComputedStyle(el).fontSize);
		const from = size;
		el.style.overflow = 'hidden';
		while (el.scrollWidth > el.clientWidth && size > 8) el.style.fontSize = `${(size -= 0.5)}px`;
		if (size < from) shrunk.push(`${el.id}: ${from} → ${size}px`);
	}
	// A tábla (cs2hun_tab) neveit a szerver vágja méretre: ha itt is levágódik, a becslése kevés.
	for (const el of all.filter((e) => prop(e, '--cut') && e.offsetParent && e.scrollWidth > e.clientWidth)) shrunk.push(`${el.id}: levágva „${el.textContent}”`);
	return shrunk;
}

const CHROME = `
	html, body { margin: 0; background: #1b211d; }
	#stage { position: relative; width: 1920px; height: 1080px; overflow: hidden; display: grid;
		background: linear-gradient(#8b9a9c 0 38%, #6d7268 38% 41%, #7f7a6b 41% 100%); }
	#stage * { box-sizing: border-box; transition: none !important; animation: none !important; }
	#stage > [data-tag] { position: relative; }
	/* A játék saját kijelzőinek helye, hogy látszódjon, mit nem szabad eltakarni. */
	.game { position: absolute; background: #0008; border-radius: 4px; }
	.cross { position: absolute; left: 950px; top: 530px; width: 20px; height: 20px;
		background: linear-gradient(#58d493,#58d493) 50% 0/2px 7px no-repeat, linear-gradient(#58d493,#58d493) 50% 100%/2px 7px no-repeat,
			linear-gradient(#58d493,#58d493) 0 50%/7px 2px no-repeat, linear-gradient(#58d493,#58d493) 100% 50%/7px 2px no-repeat; }`;
// A gyári lista helye a saját alatt (cs2hun_tab): 970 képpont széles, a magassága a játékosok számával nő.
const STOCK = (listed) => `<div style="position:absolute;left:50%;top:50%;width:970px;height:${Math.min(1080, 125 + 2 * Math.max(130, 14 * listed + 20) + 48)}px;transform:translate(-50%,calc(-50% + 30px));background:#f0f"></div>`;
const GAME = `<div class="game" style="left:24px;top:24px;width:270px;height:270px"></div><div class="game" style="left:680px;top:10px;width:560px;height:72px"></div>
	<div class="game" style="left:24px;bottom:18px;width:300px;height:44px"></div><div class="game" style="right:24px;bottom:18px;width:260px;height:44px"></div>
	<div class="game" style="right:24px;bottom:120px;width:210px;height:190px"></div><div class="cross"></div>`;

function page(ops, options) {
	// Több fájl vesszővel (pl. latin és latin-ext külön): amelyikben megvan a betű, abból rajzolja.
	const faces = [['font', 400], ['bold', 700]].flatMap(([name, weight]) => (options[name]?.split(',') || []).map((file, i) =>
		`@font-face { font-family: HudFont${i}; src: url(data:font/woff2;base64,${fs.readFileSync(file).toString('base64')}); font-weight: ${weight}; }`)).join('\n');
	return `<!doctype html><meta charset="utf-8"><style>${faces}${CHROME}${css(options.icons, options.panel)}</style><div id="stage" class="${options.panel === 'cs2hun_tab' ? 'HUD_SCOREBOARD_VISIBLE' : ''}" style="width:${options.width || 1920}px">${GAME}${options.listed ? STOCK(options.listed) : ''}${html(fs.readFileSync(layoutFile(options.panel || 'cs2hun_hud'), 'utf8'))}</div>`;
}

module.exports = { css, html, draw, page };

if (require.main === module) {
	const [scenesFile, out, ...rest] = process.argv.slice(2);
	const flag = (name) => (rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : null);
	if (!scenesFile || !out) {
		console.error('Használat: node scripts/hud/preview.js <jelenetek.json> <mappa> [--icons mappa] [--font fájl] [--bold fájl] [--only név,név] [--scale 2] [--panel név] [--width 1440]');
		process.exit(1);
	}
	(async () => {
		const { chromium } = require('playwright');
		fs.mkdirSync(out, { recursive: true });
		const only = flag('only')?.split(',');
		const browser = await chromium.launch();
		const tab = await browser.newPage({ viewport: { width: Number(flag('width') || 1920), height: 1080 }, deviceScaleFactor: Number(flag('scale') || 1) });
		for (const scene of JSON.parse(fs.readFileSync(scenesFile, 'utf8')).filter((s) => !only || only.includes(s.name))) {
			await tab.setContent(page(scene.ops, { icons: flag('icons'), font: flag('font'), bold: flag('bold'), panel: flag('panel') || undefined, width: Number(flag('width')) || undefined, listed: scene.listed }));
			await tab.evaluate(() => document.fonts.ready);
			const shrunk = await tab.evaluate(draw, scene.ops);
			await tab.screenshot({ path: path.join(out, `${scene.name}.png`) });
			console.log(scene.name + (shrunk.length ? `  (nem fér ki: ${shrunk.join('; ')})` : ''));
		}
		await browser.close();
	})();
}

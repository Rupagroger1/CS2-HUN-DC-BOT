// A saját játékoslista (TAB) elrendezésének készítője: game-server/workshop/cs2hun_vote/panorama/layout/custom_game/cs2hun_tab.xml
//
// A CS2 saját panelje (custom_hud_layout) nem ismer ismétlést: a 16 aréna két oldala és a várakozók 32 helye itt készül, egy
// helyről. Módosítás után: node scripts/hud/build-tab.js, node scripts/hud/check.js, és kép: scripts/hud/preview.js --panel cs2hun_tab.
// A számok (ARENAS, WAITING) egyeznek a plugin Tab/TabIds.cs állandóival; ezt a check.js is nézi.
//
// Egy sor egy aréna: a két ellenfél egymással szemben, tükrözve, középen az aréna száma.
//   [jelvény] név, rang            ölés–halál  ELO  ⟋ 3 ⟋  ELO  ölés–halál            név, rang [jelvény]
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '../../game-server/workshop/cs2hun_vote/panorama/layout/custom_game/cs2hun_tab.xml');
// Az elrendezés változata (a csomag kibontásakor látszik): minden módosításnál eggyel több.
const REVISION = 2;
const ARENAS = 16;
const WAITING = 32;

const out = [];
let depth = 1;
const line = (text) => out.push('\t'.repeat(depth) + text);
const attrs = (id, cls) => `${id ? ` id="${id}"` : ''} class="${cls}"`;
const panel = (id, cls, children) => {
	if (!children) return line(`<Panel${attrs(id, cls)} hittest="false" />`);
	line(`<Panel${attrs(id, cls)} hittest="false">`);
	depth += 1;
	children();
	depth -= 1;
	line('</Panel>');
};
// A felirat változója mindig az elem saját neve: a szerver ezt tölti ki (SetDialogVariableString).
const label = (id, cls) => line(`<Label${attrs(id, cls)} text="{s:${id}}" hittest="false" />`);

// A rang jelvénye, a külső sarkában a ranglista első három helyezettjének érmével.
const rank = (id, side) =>
	panel('', 'rank-box', () => {
		panel(`${id}_rank`, 'rank');
		panel(`${id}_medal`, `medal medal-${side}`, () => label(`${id}_place`, 'medal-num'));
	});
// A név sora: státusz jele, név, győzelmi sorozat, gyenge kapcsolat. A jobb oldalon tükrözve.
const nameLine = (id, side) => {
	const parts = [
		() => panel(`${id}_role`, `role role-${side}`),
		() => label(`${id}_name`, 'name'),
		() => panel(`${id}_fire`, 'fire', () => {
			panel('', 'fire-mark');
			label(`${id}_streak`, 'fire-num');
		}),
		() => panel(`${id}_net`, 'net'),
	];
	panel('', `name-line to-${side}`, () => (side === 'l' ? parts : parts.reverse()).forEach((part) => part()));
};
const who = (id, side) =>
	panel('', `who who-${side}`, () => {
		nameLine(id, side);
		label(`${id}_sub`, `sub to-${side}`);
	});

// Egy játékos lapja. Három réteg: a lap (státusz szerint), a győztes villanása, a saját sor kerete; ezeken a tartalom.
const side = (id, s) =>
	panel(id, `side side-${s}`, () => {
		panel('', `won won-${s}`);
		const parts = [
			() => rank(id, s),
			() => who(id, s),
			() => label(`${id}_kd`, 'kd'),
			() => label(`${id}_elo`, 'elo'),
			() => panel('', 'slant'),
		];
		panel('', 'side-in', () => (s === 'l' ? parts : parts.reverse()).forEach((part) => part()));
		panel('', `me me-${s}`);
	});

// Az oszlopok neve: ugyanazokkal a szélességekkel, mint a sorok.
const legend = () =>
	panel('', 'legend', () => {
		panel('', 'legend-side', () => {
			panel('', 'legend-fill');
			line('<Label class="legend-kd" text="{s:col_kd}" hittest="false" />');
			line('<Label class="legend-elo" text="{s:col_elo}" hittest="false" />');
			panel('', 'legend-slant');
		});
		panel('', 'legend-mid');
		panel('', 'legend-side', () => {
			panel('', 'legend-slant');
			line('<Label class="legend-elo" text="{s:col_elo}" hittest="false" />');
			line('<Label class="legend-kd" text="{s:col_kd}" hittest="false" />');
			panel('', 'legend-fill');
		});
	});

panel('', 'tab-root', () => {
	line('<!-- Változat: a csomag kibontásakor látszik, melyik van fent. -->');
	line(`<Label class="tab-version" text="cs2hun_tab revision ${REVISION}" hittest="false" />`);
	line('<!-- Csak a TAB alatt látszik (a játék HUD_SCOREBOARD_VISIBLE osztálya), és csak akinek a szerver bekapcsolta (on). -->');
	panel('tab', 'tab', () => {
		panel('', 'board', () => {
			panel('', 'head', () => {
				panel('', 'brand');
				label('title', 'title');
				panel('', 'head-fill');
				for (const id of ['players', 'time', 'ping']) {
					panel(`${id}_box`, 'fact', () => {
						label(`${id}`, 'fact-num');
						label(`${id}_unit`, 'fact-unit');
					});
				}
			});
			panel('legend', 'legend-box', legend);
			line('<!-- Az arénák: az 1-es felül. -->');
			for (let n = 1; n <= ARENAS; n += 1) {
				panel(`a${n}`, 'arena', () => {
					side(`a${n}l`, 'l');
					panel('', 'mid', () => {
						panel('', 'mid-hex');
						label(`a${n}_num`, 'mid-num');
					});
					side(`a${n}r`, 'r');
				});
			}
			line('<!-- Akik épp nem párbajoznak: előbb a várakozók, utána a szünetelők és a nézők. -->');
			panel('waiting', 'waiting', () => {
				for (let n = 1; n <= WAITING; n += 1) {
					panel(`w${n}`, 'chip', () => {
						panel('', 'chip-in', () => {
							panel(`w${n}_rank`, 'chip-rank');
							panel(`w${n}_role`, 'chip-role');
							label(`w${n}_name`, 'chip-name');
							panel(`w${n}_away`, 'chip-away');
							label(`w${n}_elo`, 'chip-elo');
						});
						panel('', 'chip-me');
					});
				}
			});
		});
	});
});

const xml = `<root>
	<!-- Ezt a fájlt a scripts/hud/build-tab.js készíti: kézzel ne írd át. Leírás: docs/tab-jatekoslista.md -->
	<styles>
		<include src="s2r://panorama/styles/custom_game/cs2hun_tab.vcss_c" />
	</styles>
${out.join('\n')}
</root>
`;

module.exports = { OUT, REVISION, ARENAS, WAITING, xml };
if (require.main === module) {
	fs.writeFileSync(OUT, xml);
	console.log(`Kész: ${path.relative(process.cwd(), OUT)} (${xml.length} bájt)`);
}

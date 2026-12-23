// A középső panelek (HUD) elrendezésének készítője: game-server/workshop/cs2hun_vote/panorama/layout/custom_game/cs2hun_hud.xml
//
// A CS2 saját panelje (custom_hud_layout) csak Panel, Label, Image és Button elemet enged, ismétlés (ciklus) nélkül: a menü
// 18 csempéje és 12 sora ezért itt készül, egy helyről. Módosítás után: node scripts/hud/build-layout.js, utána
// node scripts/hud/check.js (a kliens szabályai) és node scripts/hud/preview.js (kép).
// A számok (TILES, ROWS, HELP) egyeznek a plugin HudIds.cs állandóival; ezt a check.js is nézi.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '../../game-server/workshop/cs2hun_vote/panorama/layout/custom_game/cs2hun_hud.xml');
// Az elrendezés változata (a csomag kibontásakor látszik): minden módosításnál eggyel több.
const REVISION = 1;
const GROUPS = 3;
const TILES_PER_GROUP = 6;
const ROWS = 12;
const HELP = 8;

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
const button = (id, cls, children) => {
	line(`<Button${attrs(id, cls)}>`);
	depth += 1;
	children();
	depth -= 1;
	line('</Button>');
};

// A sáv: bal oldalt színes csempe (ikon, alatta felirat), középen cím és alcím, jobbra egy szám és a neve.
const strip = (id, extra = '', side = true) =>
	panel(id, `strip${extra}`, () => {
		panel(`${id}_tile`, 'strip-tile', () => {
			panel(`${id}_icon`, 'strip-icon');
			label(`${id}_tag`, 'strip-tag');
		});
		panel('', 'strip-body', () => {
			label(`${id}_title`, 'strip-title');
			label(`${id}_sub`, 'strip-sub');
		});
		if (side) {
			panel(`${id}_side`, 'strip-side', () => {
				label(`${id}_num`, 'strip-num');
				label(`${id}_unit`, 'strip-unit');
			});
		}
	});

// A jel (a weboldal logója): célkereszt a zászló színeivel, képfájl nélkül.
const mark = () =>
	panel('', 'mark', () => {
		for (const part of ['up', 'left', 'dot', 'right', 'down']) panel('', `mark-${part}`);
	});

const stat = (id, tone = '') =>
	panel('', `stat${tone}`, () => {
		label(id, 'stat-num');
		label(`${id}_l`, 'stat-label');
	});

panel('', 'hud-root', () => {
	line(`<!-- Változat: a csomag kibontásakor látszik, melyik van fent. -->`);
	line(`<Label class="hud-version" text="cs2hun_hud revision ${REVISION}" hittest="false" />`);

	line('<!-- A párbaj sávja: párbaj, eredmény, ellenfélkeresés, szünet. Mindig ugyanott, ugyanakkora. -->');
	strip('card');
	line('<!-- Az előző párbaj pontja: a sáv alatt, hogy a következő párbaj kártyája mellett is elférjen. -->');
	panel('elo', 'elo', () => {
		label('elo_delta', 'elo-delta');
		label('elo_now', 'elo-now');
		label('elo_note', 'elo-note');
	});
	line('<!-- Ranglépés: külön sáv a párbajé alatt. -->');
	strip('rank', ' strip-rank', false);

	line('<!-- A pálya végi mérleg, a szavazás alatt. -->');
	panel('tally', 'tally', () => {
		label('tally_title', 'tally-title');
		panel('', 'tally-row', () => {
			stat('tally_win');
			stat('tally_loss');
			stat('tally_elo');
			stat('tally_streak');
		});
	});

	line('<!-- Rövid üzenet, amire a játékosnak lépnie kell (kihívás érkezett, a menü a párbaj után nyílik). -->');
	panel('note', 'note', () => {
		panel('', 'note-tile', () => panel('note_icon', 'note-icon'));
		panel('', 'note-body', () => {
			label('note_title', 'note-title');
			label('note_sub', 'note-sub');
		});
	});

	line('<!-- Üdvözlő: egyszer, aki először jár itt. -->');
	panel('hello', 'hello', () => {
		panel('', 'hello-head', () => {
			mark();
			label('hello_title', 'hello-title');
		});
		for (let i = 1; i <= 3; i += 1) {
			panel('', 'hello-row', () => {
				label(`hello_n${i}`, 'hello-num');
				label(`hello_t${i}`, 'hello-text');
			});
		}
	});

	line('<!-- A menü (!menu): kattintható. -->');
	line('<Panel id="menu" class="menu" hittest="true">');
	depth += 1;
	line('<Panel class="menu-box" hittest="true">');
	depth += 1;
	panel('', 'menu-nav', () => {
		panel('', 'menu-brand', () => {
			mark();
			label('nav_brand', 'menu-brand-text');
		});
		for (const key of ['guns', 'skins', 'duel', 'me', 'help']) {
			button(`nav_${key}`, 'nav-button', () => {
				panel('', `nav-icon nav-icon-${key}`);
				label(`nav_${key}_t`, 'nav-text');
			});
		}
		panel('', 'menu-nav-foot', () => {
			button('nav_pause', 'nav-button nav-quiet', () => {
				panel('nav_pause_i', 'nav-icon');
				label('nav_pause_t', 'nav-text');
			});
			button('nav_close', 'nav-button nav-close', () => label('nav_close_t', 'nav-close-text'));
		});
	});
	panel('', 'menu-main', () => {
		label('page_title', 'page-title');
		label('page_sub', 'page-sub');
		panel('tiles', 'page', () => {
			for (let g = 1; g <= GROUPS; g += 1) {
				panel(`group_${g}`, 'group', () => {
					label(`group_${g}_t`, 'group-title');
					panel('', 'group-row', () => {
						for (let t = 1; t <= TILES_PER_GROUP; t += 1) {
							const n = (g - 1) * TILES_PER_GROUP + t;
							button(`tile_${n}`, 'tile', () => {
								panel(`tile_${n}_i`, 'tile-icon');
								label(`tile_${n}_t`, 'tile-text');
							});
						}
					});
				});
			}
		});
		panel('rows', 'page', () => {
			panel('', 'rows-cols', () => {
				for (let c = 0; c < 2; c += 1) {
					panel('', 'rows-col', () => {
						for (let r = 1; r <= ROWS / 2; r += 1) {
							const n = c * (ROWS / 2) + r;
							button(`row_${n}`, 'row', () => {
								label(`row_${n}_t`, 'row-text');
								label(`row_${n}_s`, 'row-side');
							});
						}
					});
				}
			});
			label('rows_empty', 'rows-empty');
		});
		panel('me', 'page', () => {
			panel('', 'me-head', () => {
				panel('me_badge', 'me-badge');
				panel('', 'me-names', () => {
					label('me_rank', 'me-rank');
					label('me_next', 'me-next');
				});
			});
			panel('', 'me-stats', () => {
				stat('me_elo');
				stat('me_place');
				stat('me_wins');
				stat('me_rate');
			});
			label('me_foot', 'me-foot');
		});
		panel('help', 'page', () => {
			for (let i = 1; i <= HELP; i += 1) {
				panel(`help_${i}`, 'help-row', () => {
					label(`help_${i}_c`, 'help-cmd');
					label(`help_${i}_t`, 'help-text');
				});
			}
		});
		panel('', 'menu-foot', () => {
			for (const n of [1, 2]) {
				button(`act_${n}`, `act${n === 1 ? ' act-main' : ''}`, () => label(`act_${n}_t`, 'act-text'));
			}
			panel('pager', 'pager', () => {
				button('page_prev', 'pager-button', () => panel('', 'pager-arrow pager-arrow-prev'));
				label('page_no', 'pager-no');
				button('page_next', 'pager-button', () => panel('', 'pager-arrow pager-arrow-next'));
			});
		});
	});
	depth -= 1;
	line('</Panel>');
	depth -= 1;
	line('</Panel>');
});

const xml = `<root>
	<styles>
		<include src="s2r://panorama/styles/custom_game/cs2hun_hud.vcss_c" />
	</styles>
${out.join('\n')}
</root>
`;
module.exports = { OUT, REVISION, GROUPS, TILES_PER_GROUP, ROWS, HELP, xml };
if (require.main === module) {
	fs.writeFileSync(OUT, xml);
	console.log(`Kész: ${path.relative(process.cwd(), OUT)} (${xml.length} bájt)`);
}

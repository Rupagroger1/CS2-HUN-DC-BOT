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
const REVISION = 5;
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
// Egy lap képe: külön elem a tartalom alatt, mert az átfestése (wash-color) és az áttűnése csak rá vonatkozhat.
const plate = (cls) => panel('', `plate ${cls}`);
// A fénycsík a lap fölött: a lap széle levágja.
const sweep = () => panel('', 'sweep', () => panel('', 'glint'));

// A párbaj és a ranglépés kártyája: két fél, középen a hatszög. A két fél a hatszög mögül csúszik ki.
const versus = (id, extra, tones, left, right) =>
	panel(id, `versus${extra}`, () => {
		panel('', 'half half-l', () => {
			for (const tone of tones) plate(`half-l-${tone}`);
			sweep();
			left();
		});
		panel('', 'half half-r', () => {
			plate(id === 'rank' ? 'half-r-gold' : 'half-r-dark');
			sweep();
			right();
		});
		panel(`${id}_hex`, 'versus-hex');
	});

const track = (fill, size) =>
	panel('', `track ${size}`, () => {
		panel('', `track-base ${size}-image`);
		panel(fill, `track-fill ${size}-image`);
	});

panel('', 'hud-root', () => {
	line('<!-- Változat: a csomag kibontásakor látszik, melyik van fent. -->');
	line(`<Label class="hud-version" text="cs2hun_hud revision ${REVISION}" hittest="false" />`);

	line('<!-- A párbaj kártyája: bal fele a fegyver vagy az állapot, középen az ellenfél rangja (vagy az állapot jele), jobb fele az ellenfél. -->');
	versus('card', '', ['dark', 'quiet', 'green', 'red'], () => {
		label('card_tag', 'duel-tag');
		panel('card_gun', 'duel-gun');
		label('card_word', 'duel-word');
		label('card_more', 'duel-more');
	}, () => {
		panel('', 'versus-body', () => {
			label('card_title', 'versus-title');
			label('card_sub', 'versus-sub');
		});
		panel('', 'versus-side', () => {
			label('card_num', 'versus-num');
			label('card_unit', 'versus-unit');
		});
	});

	line('<!-- Az előző párbaj pontja a kártya alatt, a következő rangig hátralévő úttal: a következő párbaj kártyája mellett is elfér. -->');
	panel('elo', 'points', () => {
		panel('', 'thin thin-l', () => {
			plate('thin-l-green');
			plate('thin-l-red');
			label('elo_note', 'points-note');
			label('elo_delta', 'points-delta');
		});
		panel('', 'thin thin-r', () => {
			plate('thin-r-plate');
			label('elo_now', 'points-now');
			track('elo_fill', 'track-small');
			panel('elo_next', 'points-next');
		});
	});

	line('<!-- Ranglépés: ugyanaz a kártya aranyban, nagyobb jelvénnyel, a pont helyén. -->');
	versus('rank', ' versus-rank', ['gold'], () => {
		label('rank_word', 'duel-word');
	}, () => {
		panel('', 'versus-body', () => {
			label('rank_title', 'versus-title');
			label('rank_sub', 'versus-sub');
		});
	});

	line('<!-- A pálya végi mérleg. -->');
	panel('tally', 'tally', () => {
		panel('', 'tally-head', () => {
			plate('tally-head-plate');
			label('tally_title', 'tally-title');
		});
		for (const key of ['win', 'loss', 'elo', 'streak']) {
			panel('', `tally-part${key === 'win' ? '' : ` tally-part-${key}`}`, () => {
				plate('tally-part-plate');
				label(`tally_${key}`, 'tally-num');
				label(`tally_${key}_l`, 'tally-label');
			});
		}
	});

	line('<!-- Amire a játékosnak válaszolnia kell (kihívás érkezett, a menü a párbaj után nyílik): a jobb szélen. -->');
	panel('note', 'note', () => {
		plate('note-plate');
		panel('note_icon', 'note-sign');
		panel('', 'note-body', () => {
			label('note_title', 'note-title');
			label('note_sub', 'note-sub');
		});
	});

	line('<!-- Üdvözlő a bal szélen: egyszer, aki először jár itt. -->');
	panel('hello', 'hello', () => {
		plate('hello-plate');
		panel('', 'hello-body', () => {
			panel('', 'hello-head', () => {
				panel('', 'hello-brand');
				label('hello_title', 'hello-title');
			});
			['duel', 'me', 'guns'].forEach((key, i) => {
				panel('', 'hello-row', () => {
					panel('', `hello-icon icon-${key}`);
					label(`hello_t${i + 1}`, 'hello-text');
				});
			});
		});
	});

	line('<!-- A menü (!menu): kattintható. A chat, az élet és a lőszer fölött fér el. -->');
	line('<Panel id="menu" class="menu" hittest="true">');
	depth += 1;
	panel('', 'menu-box', () => {
		panel('', 'menu-tabs', () => {
			panel('', 'menu-brand');
			for (const key of ['guns', 'skins', 'duel', 'me', 'help', 'pause', 'close']) {
				button(`nav_${key}`, key === 'close' ? 'tab tab-close' : 'tab', () => {
					plate('tab-plate');
					panel('', 'tab-body', () => {
						panel(key === 'pause' ? 'nav_pause_i' : '', `tab-icon${key === 'pause' ? '' : ` icon-${key}`}`);
						label(`nav_${key}_t`, 'tab-text');
					});
				});
			}
		});
		line('<Panel class="menu-main" hittest="true">');
		depth += 1;
		plate('menu-body-plate');
		panel('', 'page-head', () => {
			button('page_back', 'button button-small button-back', () => {
				plate('button-small-plate');
				panel('', 'button-icon icon-prev');
			});
			label('page_title', 'page-title');
			label('page_sub', 'page-sub');
			panel('pager', 'pager', () => {
				button('page_prev', 'button button-small', () => {
					plate('button-small-plate');
					panel('', 'button-icon icon-prev');
				});
				label('page_no', 'pager-no');
				button('page_next', 'button button-small', () => {
					plate('button-small-plate');
					panel('', 'button-icon icon-next');
				});
			});
			for (const n of [2, 1]) {
				button(`act_${n}`, `button button-wide${n === 1 ? ' button-main' : ''}`, () => {
					plate('button-wide-plate');
					label(`act_${n}_t`, 'button-text');
				});
			}
		});
		panel('tiles', 'page', () => {
			for (let g = 1; g <= GROUPS; g += 1) {
				panel(`group_${g}`, 'group', () => {
					label(`group_${g}_t`, 'group-title');
					for (let t = 1; t <= TILES_PER_GROUP; t += 1) {
						const n = (g - 1) * TILES_PER_GROUP + t;
						button(`tile_${n}`, 'tile', () => {
							plate('tile-off');
							plate('tile-link');
							plate('tile-on');
							plate('tile-hover');
							panel(`tile_${n}_i`, 'tile-icon');
							label(`tile_${n}_t`, 'tile-text');
						});
					}
				});
			}
		});
		panel('rows', 'page', () => {
			for (let c = 0; c < 2; c += 1) {
				panel('', 'rows-col', () => {
					for (let r = 1; r <= ROWS / 2; r += 1) {
						const n = c * (ROWS / 2) + r;
						button(`row_${n}`, 'row', () => {
							plate('row-plate');
							plate('row-on');
							plate('row-hover');
							panel('', 'row-body', () => {
								panel(`row_${n}_i`, 'row-badge');
								label(`row_${n}_t`, 'row-text');
								label(`row_${n}_s`, 'row-side');
							});
						});
					}
				});
			}
			label('rows_empty', 'rows-empty');
		});
		panel('me', 'page', () => {
			panel('me_badge', 'me-badge');
			panel('', 'me-body', () => {
				label('me_rank', 'me-rank');
				panel('', 'me-numbers', () => {
					label('me_elo', 'me-num');
					label('me_elo_l', 'me-unit');
					label('me_place', 'me-num me-num-second');
					label('me_place_l', 'me-unit');
				});
				panel('', 'me-road', () => {
					track('me_fill', 'track-large');
					panel('me_goal', 'me-goal');
				});
				label('me_next', 'me-next');
			});
			label('me_foot', 'me-foot');
		});
		panel('help', 'page', () => {
			for (let c = 0; c < 2; c += 1) {
				panel('', 'rows-col', () => {
					for (let r = 1; r <= HELP / 2; r += 1) {
						const n = c * (HELP / 2) + r;
						panel(`help_${n}`, 'help-row', () => {
							plate('help-plate');
							panel('', 'help-body', () => {
								label(`help_${n}_c`, 'help-cmd');
								label(`help_${n}_t`, 'help-text');
							});
						});
					}
				});
			}
		});
		depth -= 1;
		line('</Panel>');
	});
	depth -= 1;
	line('</Panel>');

	line('<!-- A belépési választó: a párbaj kártyájának nagy testvére, mindkét fele gomb. A hatszög a két gomb határán elnyeli a kattintást. -->');
	line('<Panel id="entry" class="entry" hittest="true">');
	depth += 1;
	panel('', 'entry-shade');
	panel('', 'entry-box', () => {
		button('entry_play', 'entry-half entry-l', () => {
			plate('entry-play-plate');
			plate('entry-hover entry-hover-l');
			panel('', 'entry-icon icon-duel');
			panel('', 'entry-body', () => {
				label('entry_play_t', 'entry-title');
				label('entry_play_s', 'entry-sub');
			});
		});
		button('entry_watch', 'entry-half entry-r', () => {
			plate('entry-watch-plate');
			plate('entry-hover entry-hover-r');
			panel('', 'entry-body', () => {
				label('entry_watch_t', 'entry-title');
				label('entry_watch_s', 'entry-sub');
			});
			panel('', 'entry-icon icon-watch');
		});
		line('<Panel class="entry-hex" hittest="true">');
		depth += 1;
		panel('', 'entry-brand');
		depth -= 1;
		line('</Panel>');
	});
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

// A középső panelek (HUD) elrendezésének készítője: game-server/workshop/cs2hun_vote/panorama/layout/custom_game/cs2hun_hud.xml
//
// A CS2 saját panelje (custom_hud_layout) csak Panel, Label, Image és Button elemet enged, ismétlés (ciklus) nélkül: a menü
// 18 csempéje és 14 sora ezért itt készül, egy helyről. Módosítás után: node scripts/hud/build-layout.js, utána
// node scripts/hud/check.js (a kliens szabályai) és node scripts/hud/preview.js (kép).
// A számok (TILES, ROWS, TOP, FACTS …) egyeznek a plugin HudIds.cs állandóival; ezt a check.js is nézi.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '../../game-server/workshop/cs2hun_vote/panorama/layout/custom_game/cs2hun_hud.xml');
// Az elrendezés változata (a csomag kibontásakor látszik): minden módosításnál eggyel több.
const REVISION = 6;
const TILE_ROWS = 3;
const TILES_PER_ROW = 6;
const ROWS = 14;
const SEGMENTS = 6;
const TOP = 8;
const FACTS = 8;
const ACTS = 10;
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

// Egy lap rugalmas szélességgel: a közepe egyszínű, a jobb vége (both: mindkettő) a vágás. A menü minden gombja ilyen.
const bar = (cls, both = false) =>
	panel('', cls ? `bar ${cls}` : 'bar', () => {
		if (both) panel('', 'bar-start');
		panel('', 'bar-face');
		panel('', 'bar-end');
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

	line('<!-- A menü (I billentyű, !menu): egy nagy fiók a képernyő bal szélén. Balra a saját adatok és az oldalak, jobbra az oldal. -->');
	line('<Panel id="menu" class="menu" hittest="true">');
	depth += 1;
	panel('', 'menu-box', () => {
		panel('', 'menu-back', () => {
			panel('', 'back-side');
			panel('', 'back-main');
			panel('', 'back-edge', () => {
				panel('', 'back-cut');
				panel('', 'back-line');
			});
		});
		panel('', 'menu-main', () => {
			panel('', 'page-head', () => {
				button('page_back', 'button button-back', () => {
					bar('button-bar', true);
					panel('', 'button-icon icon-prev');
				});
				label('page_title', 'page-title');
				for (let n = 1; n <= SEGMENTS; n += 1) {
					button(`seg_${n}`, 'seg', () => {
						bar('', true);
						label(`seg_${n}_t`, 'seg-text');
					});
				}
				label('page_sub', 'page-sub');
				panel('pager', 'pager', () => {
					button('page_prev', 'button button-turn', () => {
						bar('button-bar', true);
						panel('', 'button-icon icon-prev');
					});
					label('page_no', 'pager-no');
					button('page_next', 'button button-turn', () => {
						bar('button-bar', true);
						panel('', 'button-icon icon-next');
					});
				});
				for (const n of [2, 1]) {
					button(`go_${n}`, `button button-go${n === 1 ? ' button-main' : ''}`, () => {
						bar('button-bar', true);
						label(`go_${n}_t`, 'button-text');
					});
				}
			});
			// Válasz arra, amit épp tett: pár másodpercre a fejléc fölött.
			panel('notice', 'notice', () => {
				bar('notice-bar');
				label('notice_t', 'notice-text');
			});
			// Egy játékos adatlapja: a saját lapon az út a következő rangig, másén az egymás elleni mérleg.
			panel('hero', 'page hero', () => {
				panel('', 'hero-top', () => {
					panel('hero_badge', 'hero-badge');
					panel('', 'hero-body', () => {
						panel('', 'hero-numbers', () => {
							label('hero_elo', 'hero-elo');
							label('hero_elo_l', 'hero-unit');
						});
						label('hero_place', 'hero-place');
					});
				});
				label('hero_rank', 'hero-rank');
				panel('', 'hero-road', () => {
					track('hero_fill', 'track-large');
					panel('hero_goal', 'hero-goal');
				});
				label('hero_next', 'hero-next');
				panel('', 'hero-versus', () => {
					label('hero_vs_l', 'hero-vs-label');
					label('hero_vs', 'hero-vs');
				});
			});
			panel('top', 'page page-right', () => {
				for (let n = 1; n <= TOP; n += 1) {
					panel(`top_${n}`, 'standing', () => {
						bar('standing-bar');
						panel('', 'standing-body', () => {
							label(`top_${n}_n`, 'standing-place');
							panel(`top_${n}_i`, 'standing-badge');
							label(`top_${n}_t`, 'standing-name');
							label(`top_${n}_s`, 'standing-elo');
						});
					});
				}
			});
			panel('tiles', 'page page-down', () => {
				for (let g = 0; g < TILE_ROWS; g += 1) {
					panel('', 'tile-row', () => {
						for (let t = 1; t <= TILES_PER_ROW; t += 1) {
							const n = g * TILES_PER_ROW + t;
							button(`tile_${n}`, 'tile', () => {
								panel('', 'tile-plate', () => {
									panel('', 'tile-face');
									panel('', 'tile-edge');
								});
								panel(`tile_${n}_i`, 'tile-icon');
								label(`tile_${n}_t`, 'tile-text');
								panel('', 'tile-mark icon-check');
							});
						}
					});
				}
			});
			panel('rows', 'page page-columns', () => {
				for (let c = 0; c < 2; c += 1) {
					panel('', `column${c === 1 ? ' column-second' : ''}`, () => {
						for (let r = 1; r <= ROWS / 2; r += 1) {
							const n = c * (ROWS / 2) + r;
							button(`row_${n}`, 'row', () => {
								bar('row-bar');
								panel('', 'row-body', () => {
									panel('', 'row-pad');
									panel(`row_${n}_i`, 'row-badge');
									label(`row_${n}_t`, 'row-text');
									label(`row_${n}_s`, 'row-side');
								});
							});
						}
					});
				}
			});
			label('rows_empty', 'rows-empty');
			panel('facts', 'page facts', () => {
				for (let n = 1; n <= FACTS; n += 1) {
					panel(`fact_${n}`, 'fact', () => {
						label(`fact_${n}_l`, 'fact-label');
						label(`fact_${n}_v`, 'fact-value');
					});
				}
			});
			panel('acts', 'page acts', () => {
				for (let c = 0; c < 2; c += 1) {
					panel('', 'act-column', () => {
						for (let r = 1; r <= ACTS / 2; r += 1) {
							const n = c * (ACTS / 2) + r;
							button(`do_${n}`, 'act', () => {
								bar('act-bar');
								panel('', 'act-body', () => {
									panel(`do_${n}_i`, 'act-icon');
									label(`do_${n}_t`, 'act-text');
								});
							});
						}
					});
				}
			});
			panel('help', 'page page-columns', () => {
				for (let c = 0; c < 2; c += 1) {
					panel('', `column${c === 1 ? ' column-second' : ''}`, () => {
						for (let r = 1; r <= HELP / 2; r += 1) {
							const n = c * (HELP / 2) + r;
							panel(`help_${n}`, 'help-row', () => {
								bar('help-bar');
								panel('', 'help-body', () => {
									label(`help_${n}_c`, 'help-cmd');
									label(`help_${n}_t`, 'help-text');
								});
							});
						}
					});
				}
			});
			panel('confirm', 'page confirm', () => {
				panel('confirm_i', 'confirm-icon');
				panel('', 'confirm-body', () => {
					label('confirm_t', 'confirm-title');
					label('confirm_1', 'confirm-line');
					label('confirm_2', 'confirm-line');
					panel('', 'confirm-buttons', () => {
						for (const key of ['yes', 'no']) {
							button(`confirm_${key}`, `button button-wide${key === 'yes' ? ' button-main' : ''}`, () => {
								bar('button-bar button-bar-wide', true);
								label(`confirm_${key}_t`, 'button-text');
							});
						}
					});
				});
			});
		});
		// Az oldalsáv a lap fölött: a kijelölt oldal vágott vége átnyúlik az oldalra.
		panel('', 'menu-side', () => {
			panel('', 'side-list', () => {
				panel('', 'side-head', () => {
					panel('side_badge', 'side-badge');
					panel('', 'side-who', () => {
						label('side_name', 'side-name');
						label('side_line', 'side-line');
					});
				});
				for (const key of ['home', 'players', 'guns', 'skins', 'help', 'admin']) {
					button(`nav_${key}`, `nav${key === 'admin' ? ' nav-admin' : ''}`, () => {
						bar('nav-bar');
						panel('', 'nav-body', () => {
							panel('', `nav-icon icon-${key}`);
							label(`nav_${key}_t`, 'nav-text');
							if (key === 'players') label('nav_players_n', 'nav-count');
						});
					});
				}
			});
			panel('', 'side-foot', () => {
				button('side_switch', 'foot', () => {
					bar('', true);
					panel('', 'foot-body', () => {
						panel('side_switch_i', 'foot-icon');
						label('side_switch_t', 'foot-text');
					});
				});
				button('side_close', 'foot', () => {
					bar('', true);
					panel('', 'foot-body', () => {
						panel('side_close_i', 'foot-icon foot-cross icon-close');
						panel('side_key', 'foot-key', () => line('<Label class="foot-letter" text="I" hittest="false" />'));
						label('side_close_t', 'foot-text');
					});
				});
			});
		});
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
module.exports = { OUT, REVISION, TILE_ROWS, TILES_PER_ROW, ROWS, SEGMENTS, TOP, FACTS, ACTS, HELP, xml };
if (require.main === module) {
	fs.writeFileSync(OUT, xml);
	console.log(`Kész: ${path.relative(process.cwd(), OUT)} (${xml.length} bájt)`);
}

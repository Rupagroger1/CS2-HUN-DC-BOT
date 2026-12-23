// A kattintható pályaszavazás elrendezésének készítője: game-server/workshop/cs2hun_vote/panorama/layout/custom_game/cs2hun_vote.xml
//
// A panelt a RockTheVote 2.4.0 nyitja és tölti ki: az rtv_ kezdetű azonosítók és rtv- kezdetű osztályok az övéi, azok nem
// változhatnak. Amit a CS2HUN tesz hozzá (vote_ azonosítók, ours, s-N, t-N, lead, decided: Hud/HudVote.cs), az nélküle is
// használható panelt hagy: olyankor a sorok a RockTheVote „1. pálya” feliratát mutatják.
// Módosítás után: node scripts/hud/build-vote.js, node scripts/hud/check.js, és kép: scripts/hud/preview.js --panel cs2hun_vote.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '../../game-server/workshop/cs2hun_vote/panorama/layout/custom_game/cs2hun_vote.xml');
// Az elrendezés változata (a csomag kibontásakor látszik): minden módosításnál eggyel több.
const REVISION = 3;
// Ennyi sort tud a RockTheVote (CustomHud.MaxRows).
const ROWS = 10;

const out = [];
let depth = 1;
const line = (text) => out.push('\t'.repeat(depth) + text);
const attrs = (id, cls) => `${id ? ` id="${id}"` : ''} class="${cls}"`;
const block = (open, close, children) => {
	line(open);
	depth += 1;
	children();
	depth -= 1;
	line(close);
};
const panel = (id, cls, children) => (children
	? block(`<Panel${attrs(id, cls)} hittest="false">`, '</Panel>', children) : line(`<Panel${attrs(id, cls)} hittest="false" />`));
const button = (id, cls, children) => block(`<Button${attrs(id, cls)}>`, '</Button>', children);
const label = (id, cls, text = `{s:${id}}`) => line(`<Label${attrs(id, cls)} text="${text}" hittest="false" />`);

// Egy pálya sora, alulról fölfelé: a lap, a szavazatok sávja, a nyertes arany lapja, a szám, a felirat, a saját szavazat kerete.
const row = (n) =>
	button(`rtv_vote_${n}`, 'rtv-vote-row', () => {
		panel('', 'vote-track', () => panel(`vote_share_${n}`, 'vote-share'));
		panel('', 'vote-gold', () => panel('', 'vote-glint'));
		panel('', 'vote-key', () => label('', 'vote-key-num', String(n)));
		label(`rtv_label_${n}`, 'rtv-vote-row-label', `{s:rtv_option_${n}}`);
		label(`vote_name_${n}`, 'vote-name');
		panel('', 'vote-check');
		label(`rtv_count_${n}`, 'rtv-vote-count');
		panel('', 'vote-mine');
		panel('', 'vote-over');
	});

panel('', 'rtv-vote-root', () => {
	line('<!-- Változat: a játékban nem látszik, a csomag kibontásakor igen. -->');
	label('', 'rtv-version', `cs2hun_vote revision ${REVISION} (RockTheVote 2.4.0 layout)`);
	panel('rtv_vote_dialog', 'rtv-vote-dialog', () => {
		panel('', 'vote-head', () => {
			panel('', 'vote-head-plate', () => panel('vote_time', 'vote-time'));
			panel('', 'vote-title', () => {
				label('rtv_header', 'rtv-vote-kicker');
				label('vote_sub', 'vote-sub');
			});
			button('rtv_vote_close', 'rtv-vote-close', () => panel('', 'vote-close-icon'));
			line('<!-- A hátralévő másodperc a hatszögben; ha eldőlt, pipa. -->');
			panel('vote_clock', 'vote-clock', () => {
				panel('', 'vote-clock-done');
				label('rtv_timer', 'rtv-vote-timer');
			});
		});
		panel('', 'rtv-vote-options', () => {
			for (let n = 1; n <= ROWS; n += 1) row(n);
		});
	});
	line('<!-- Az !rtv-szavazás állása (a RockTheVote EnablePanoramaToast beállításával; most ki van kapcsolva). -->');
	panel('rtv_toast', 'rtv-toast', () => {
		label('rtv_toast_header', 'rtv-toast-header');
		panel('', 'rtv-toast-line', () => {
			label('rtv_toast_desc', 'rtv-toast-text');
			label('rtv_toast_desc_num', 'rtv-toast-text rtv-toast-strong');
		});
		panel('', 'rtv-toast-line', () => {
			label('rtv_toast_instr', 'rtv-toast-text');
			label('rtv_toast_instr_cmd', 'rtv-toast-text rtv-toast-strong');
			label('rtv_toast_instr_post', 'rtv-toast-text');
		});
		panel('rtv_toast_bar_track', 'rtv-toast-bar-track', () => panel('rtv_toast_bar', 'rtv-toast-bar'));
	});
});

const xml = `<root>
	<!-- Ezt a fájlt a scripts/hud/build-vote.js készíti: kézzel ne írd át. Leírás: docs/kozepso-panelek.md -->
	<styles>
		<include src="s2r://panorama/styles/custom_game/cs2hun_vote.vcss_c" />
	</styles>
${out.join('\n')}
</root>
`;

module.exports = { OUT, REVISION, ROWS, xml };
if (require.main === module) {
	fs.writeFileSync(OUT, xml);
	console.log(`Kész: ${path.relative(process.cwd(), OUT)} (${xml.length} bájt)`);
}

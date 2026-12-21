// Az ELO-oldal kalkulátora: a tudáskülönbségből az esély és a pont. A számok a bot valódi pontozásának (duelPoints,
// src/services/arenaSkill.js) kimenetei két beállt játékosra (bizonytalanság 52, a saját szintjén, bónusz nélkül), 25 pontonként;
// ha a pontozás változik, ezeket is újra kell számolni. A táblázat (JS nélkül is) ugyanezeket mutatja.
(() => {
  'use strict';

  // [az erősebb esélye %, a pont, ha az erősebb nyer, a pont, ha a gyengébb nyer], 0-tól 500 pont különbségig.
  const STEP = 25;
  const POINTS = [
    [50, 7.6, 7.6], [53, 7.1, 8.1], [57, 6.5, 8.7], [60, 6, 9.2], [64, 5.5, 9.7], [67, 5, 10.2], [70, 4.6, 10.7],
    [73, 4.1, 11.1], [75, 3.7, 11.6], [78, 3.3, 12], [80, 3, 12], [82, 2.7, 12], [84, 2.4, 12], [86, 2.1, 12],
    [88, 1.9, 12], [89, 1.6, 12.1], [90, 1.4, 12.1], [92, 1.3, 12.1], [93, 1.1, 12.1], [93, 1, 12.1], [94, 0.9, 12.1],
  ];

  const calc = document.querySelector('[data-elo-calc]');
  const input = document.querySelector('[data-elo-diff]');
  if (!calc || !input) return;
  const part = (name) => calc.querySelector(`[data-elo-${name}]`);
  const number = (value) => value.toLocaleString('hu-HU', { maximumFractionDigits: 1 });

  // Száz pont: ennyiből ennyi párbajt nyersz.
  const crowd = part('crowd');
  crowd.append(...Array.from({ length: 100 }, () => document.createElement('i')));

  function render() {
    const diff = Number(input.value);
    const [favorite, expected, upset] = POINTS[Math.abs(diff) / STEP];
    const chance = diff >= 0 ? favorite : 100 - favorite;
    const win = diff >= 0 ? expected : upset;
    const loss = diff >= 0 ? upset : expected;
    const label = diff === 0
      ? 'Egyforma a tudásotok'
      : `${Math.abs(diff)} ponttal ${diff > 0 ? 'erősebb vagy' : 'erősebb az ellenfeled'}`;
    part('label').textContent = label;
    input.setAttribute('aria-valuetext', label);
    part('chance').textContent = `${chance}%`;
    part('win').textContent = `+${number(win)}`;
    part('loss').textContent = `−${number(loss)}`;
    Array.from(crowd.children).forEach((dot, index) => dot.classList.toggle('is-on', index < chance));
  }

  input.addEventListener('input', render);
  render();
  calc.hidden = false;
  document.querySelector('[data-elo-table]')?.removeAttribute('open');
})();

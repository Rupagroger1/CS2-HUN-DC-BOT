// Azonnal fut (nem halasztott), hogy a beúszó elemek ne villanjanak fel betöltéskor: jelzi, hogy van JS, beállítja a mozgás-módot,
// és bekapcsolja az évszakos (karácsonyi) díszítést, ha épp annak az ideje van.
(() => {
  const root = document.documentElement;
  root.classList.add('js');
  let choice = null;
  try {
    // Csak a böngészőmunkamenetre szól: egy véletlen kattintás ne kapcsolja ki végleg az animációkat.
    choice = sessionStorage.getItem('cs2hun-motion');
    localStorage.removeItem('cs2hun-motion');
  } catch {
    // Tiltott tárhely: marad az alapértelmezett (bekapcsolt) mozgás.
  }
  // Biztonsági háló: ha a főszkript (site.js) valamiért nem indul el, a beúszásra váró elemek ne maradjanak láthatatlanok.
  setTimeout(() => { if (!root.dataset.ready) root.classList.add('no-app'); }, 4500);
  root.dataset.motion = choice === 'off' ? 'off' : 'on';
  root.dataset.calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'on' : 'off';

  // Kikapcsolt animációknál az oldalváltás (View Transitions) is azonnali: a régi és az új oldal is átugorja.
  if (root.dataset.motion === 'off') {
    const skip = (event) => event.viewTransition?.skipTransition();
    window.addEventListener('pageswap', skip);
    window.addEventListener('pagereveal', skip);
  }

  // Téli-karácsonyi hangulat: november 15-től január 6-ig automatikusan (a tulajdonos kérése, 2026-11-16: ne várjunk
  // december 1-ig). Kipróbálni bármikor lehet a ?xmas címmel, kikapcsolni a ?xmas=0-val.
  const now = new Date();
  let xmas = (now.getMonth() === 10 && now.getDate() >= 15) || now.getMonth() === 11 || (now.getMonth() === 0 && now.getDate() <= 6);
  const flag = new URLSearchParams(location.search).get('xmas');
  if (flag === '' || flag === '1') xmas = true;
  if (flag === '0') xmas = false;
  if (xmas) root.dataset.season = 'xmas';
})();

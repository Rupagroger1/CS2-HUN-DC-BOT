// Azonnal fut (nem halasztott), hogy a beúszó elemek ne villanjanak fel betöltéskor: jelzi, hogy van JS, beállítja a mozgás-módot,
// a főoldal nyitóanimációjának módját, és bekapcsolja az évszakos (karácsonyi) díszítést, ha épp annak az ideje van.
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

  // A főoldal nyitóanimációja munkamenetenként egyszer fut végig (data-intro="full"), utána csak egy rövid áttűnés
  // ("short"), hogy a visszalépés ne legyen lassú. A home.css olvassa.
  if (location.pathname === '/' || location.pathname === '/index.html') {
    let seen = false;
    try {
      seen = sessionStorage.getItem('cs2hun-intro') === '1';
      sessionStorage.setItem('cs2hun-intro', '1');
    } catch {
      // Tiltott tárhely: minden betöltéskor a teljes nyitás fut.
    }
    root.dataset.intro = seen ? 'short' : 'full';
  }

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

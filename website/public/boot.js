// Azonnal fut (nem halasztott), hogy a beúszó elemek ne villanjanak fel betöltéskor: jelzi, hogy van JS, beállítja a mozgás-módot,
// és jelzi a telet (a pontokból álló ábrák ilyenkor hóesésként állnak össze, dots.js).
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

  // Aki még nem választott a sütikről (site.js: setupConsent; ugyanaz a kulcs és ugyanaz a 12 hónap), annak alul megjelenik a
  // sütisáv. A helyét már az első kirajzolás előtt kihagyjuk a főoldal nyitóképéből, így nem takar ki semmit és nem ugrik a lap.
  let asked = false;
  try {
    const saved = JSON.parse(localStorage.getItem('cs2hun-consent') || 'null');
    asked = (saved?.choice === 'granted' || saved?.choice === 'denied') && Date.now() - saved.at <= 365 * 24 * 60 * 60_000;
  } catch {
    // Tiltott tárhely: minden oldalon kérdezünk.
  }
  if (!asked) root.dataset.consent = 'ask';

  // Kikapcsolt animációknál az oldalváltás (View Transitions) is azonnali: a régi és az új oldal is átugorja.
  if (root.dataset.motion === 'off') {
    const skip = (event) => event.viewTransition?.skipTransition();
    window.addEventListener('pageswap', skip);
    window.addEventListener('pagereveal', skip);
  }
  // Az oldalváltás vége: a pontmező (dots.js) csak utána indul, hogy a nyitó animáció ne az átúszással egy időben fusson.
  window.addEventListener('pagereveal', (event) => {
    if (event.viewTransition) window.cs2hunTransition = event.viewTransition.finished.catch(() => {});
  }, { once: true });

  // Tél: november 15-től január 6-ig. Más évszakos díszítés nincs (a tulajdonos kérése, 2026-12-21).
  // Kipróbálni bármikor lehet a ?xmas címmel, kikapcsolni a ?xmas=0-val.
  const now = new Date();
  let xmas = (now.getMonth() === 10 && now.getDate() >= 15) || now.getMonth() === 11 || (now.getMonth() === 0 && now.getDate() <= 6);
  const flag = new URLSearchParams(location.search).get('xmas');
  if (flag === '' || flag === '1') xmas = true;
  if (flag === '0') xmas = false;
  if (xmas) root.dataset.season = 'xmas';
})();

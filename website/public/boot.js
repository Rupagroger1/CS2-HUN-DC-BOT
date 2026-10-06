// Azonnal fut (nem halasztott), hogy a beúszó elemek ne villanjanak fel betöltéskor: jelzi, hogy van JS, és beállítja a mozgás-módot.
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
  root.dataset.motion = choice === 'off' ? 'off' : 'on';
  root.dataset.calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'on' : 'off';
})();

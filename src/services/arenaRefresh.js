// Az 1v1 adatok kézi módosítása után (ELO-nullázás, játékos törlése) rögtön frissíti a #1v1-szerver állapotkártyáját
// (toplista, legutóbbi párbajok), a weboldal toplistáját és a játékosprofilokat, hogy ne a következő ütemezett frissítésig
// (5–10 perc) látszódjon a régi.
async function refreshEverywhere(client) {
  const steps = [
    ['állapotkártya', async () => {
      await client.arenaServer?.refreshTopThree?.();
      await client.arenaServer?.updateCard?.({ force: true });
    }],
    ['weboldal', () => client.websiteSync?.runOnce?.()],
    ['weboldal-profilok', () => (client.arenaWebsite?.refreshAll ? client.arenaWebsite.refreshAll() : client.arenaWebsite?.profilesOnce?.())],
  ];
  for (const [label, step] of steps) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await step();
    } catch (error) {
      console.warn(`1v1: a nullázás utáni frissítés (${label}) nem sikerült: ${error.message}`);
    }
  }
}

module.exports = { refreshEverywhere };

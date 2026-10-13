# CS2 HUN Discord bot

- A tulajdonos a módosításokat magyarul kéri.
- Amit a tulajdonos kér, abban mindig biztos: a módosítást nem kell külön jóváhagyatni.
  Az elkészült és kipróbált módosítást a PR-ral együtt az `audit` ágba magad merge-eled.
- Az `audit` ágba sosem push-olsz közvetlenül, mindig PR-on keresztül.
- Merge előtt: `node --check` minden módosított .js fájlon, és a parancsot kamu adatokkal próbáld ki.
- Pénzt mozgató parancs (kaszinó, kredit, rablás, láda, raktár, napi) módosításakor a kamu adatos próba:
  `node scripts/economy-test/run-all.js` (lásd `docs/gazdasagi-tesztek.md`); új esethez új próba is kell.
- Viselkedést nem változtató átalakításnál (pl. az index.js szétbontása) az indítási összevetés:
  `node scripts/boot-test/compare.js` – a régi és az új változatnak azonosnak kell lennie (lásd `docs/inditasi-proba.md`).
- A `data/` mappát és az `.env` fájlt nem írod felül.
- Előbb rákérdezel: adatbázis-séma módosításnál, adatok törlésénél, a package.json módosításánál,
  és ha a Cybrancee szerver vagy a GitHub secretek beállítását érinti a változtatás.
- Titkokat (tokenek, API-kulcsok) nem kérsz el a chatben.

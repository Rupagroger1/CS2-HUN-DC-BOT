# CS2 HUN Discord bot

- A tulajdonos a módosításokat magyarul kéri.
- Amit a tulajdonos kér, abban mindig biztos: a módosítást nem kell külön jóváhagyatni.
  Az elkészült és kipróbált módosítást a PR-ral együtt az `audit` ágba magad merge-eled.
- Az `audit` ágba sosem push-olsz közvetlenül, mindig PR-on keresztül.
- A szerverre (Cybrancee) kód **csak** az `audit` ágon át, a „Deploy to Cybrancee” munkafolyamattal kerülhet.
  Sosem töltesz fel fájlt közvetlenül (panel API, SFTP, fájlkezelő), és sosem egy helyi mappából:
  2026-10-19-én egy régi helyi másolat így került fel, és a bot nem indult el. Ha a szerver gyanús,
  futtasd a munkafolyamatot `full` bepipálásával (lásd `docs/deploy-cybrancee.md`).
- Új munkát mindig a friss `origin/audit`-ról kezdesz (saját ágon), nem egy régi helyi ágról.
- Merge előtt: `node --check` minden módosított .js fájlon, és a parancsot kamu adatokkal próbáld ki.
- A hosszú játékszerver-próbát (`scripts/game-server-test/run.js`) helyben nem futtatod a PR előtt: a CI futtatja,
  ha a PR a telepítő fájljaihoz nyúl. Helyben csak a módosított részhez tartozó gyors próbák kellenek.
- Pénzt mozgató parancs (kaszinó, kredit, rablás, láda, raktár, napi) módosításakor a kamu adatos próba:
  `node scripts/economy-test/run-all.js` (lásd `docs/gazdasagi-tesztek.md`); új esethez új próba is kell.
- Viselkedést nem változtató átalakításnál (pl. az index.js szétbontása) az indítási összevetés:
  `node scripts/boot-test/compare.js` – a régi és az új változatnak azonosnak kell lennie (lásd `docs/inditasi-proba.md`).
- A `data/` mappát és az `.env` fájlt nem írod felül.
- TikTok-videó vagy beküldött CS2-es klip: először olvasd el a `docs/CS2_TIKTOK_EDITING_GUIDE.md` tudásbázist, és külön kérés nélkül
  abból indulj ki (poén, mém, hang, zene, vágás, felirat, effekt, felépítés). Minden videó után írd bele a tanulságot, az új trendet
  és ötletet (PR-on át). A repó nyilvános: tag neve, személyes adata, klip és kész videó nem kerül bele.
- **Nagyon fontos (a tulajdonos kérése, 2027-01-01): amit készítünk, soha ne hasson AI slopnak.** Ez mindenre igaz: videó, kép, szöveg,
  bejelentés, weboldal, a bot kinézete. Átadás előtt nézd meg ebből a szemmel; ami annak hat, azt javítsd ki. Ha mégis olyan
  hatása lehet, vagy a kérés maga vinne arra, szólj a tulajdonosnak még kirakás előtt, és mondd meg, mi miatt.
- Előbb rákérdezel: adatbázis-séma módosításnál, adatok törlésénél, a package.json módosításánál,
  és ha a Cybrancee szerver vagy a GitHub secretek beállítását érinti a változtatás.
- Titkokat (tokenek, API-kulcsok) nem kérsz el a chatben.
- Az effortot (Low/Medium/High/Extra/Max) a tulajdonos állítja a menüben, te nem tudod. Ha egy feladat többet érdemel
  (sok fájlt érintő vagy pénzmozgató átírás → High; nehéz, nem látszó okú hiba vagy nagy terv → Extra; Extrán is
  elakadt vagy nagyon drága hiba → Max), a munka elején szólj: „Ehhez érdemes High-ra / Extra-ra váltani”, röviden
  indokolva, és ha visszaválthat Mediumra, azt is jelezd.

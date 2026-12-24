# 1v1 aréna: pontozás és párosítás (ELO 3, 2026-12-08; ELO 4, 2026-12-15)

## ELO 4 (2026-12-15): tizedes pontok, a 85%-os szakadék vége, elérhető felső rangok, átlátható pontozás

A tulajdonos kérése (2026-12-15): az ELO-rendszer teljes felülvizsgálata, előbb elemzés, változtatás nélkül. Az elemzés
három javaslatcsomagjából a tulajdonos döntése: „Az első három mehet” (az adatbázis-oszloppal együtt).

**1. Tizedes pontok, a „nem számít” szakadék helyett** (`arenaSkill.duelPoints`, `arenaRatings.recordDuel`):
- A pont 0,1-re pontos (`POINT_STEP`). A látható ELO egész marad (`elo`, a rang, a toplista ebből), a tört rész egy új
  oszlopban gyűlik (`arena_players.elo_frac`, 0–0,9 vagy NULL; SQLite és MySQL is, magától jön létre). Szezonváltáskor
  és kézi nullázáskor ez is törlődik.
- A 85%-nál nagyobb esélyű („távoli”) párbaj 2026-12-09 óta nem számított: a szimulációban a profik győzelmeinek 49,5%-a
  így elveszett. Most ez is számít, a valódi, tört értékével: egy 91%-os győzelem +1,4, a meglepetés-vereség −12,1 (nem −17).
- A távoli párbaj a győzelmi sorozatba és a heti királyokba nem számít (se nem növeli, se nem szakítja meg, mint eddig):
  új fiókok legyőzésével nem lehet kreditet gyűjteni. Bónusz (fejlövés, kés, noscope, tiszta győzelem) sem jár benne.
- 85% alatt a győzelem továbbra is legalább +1.
- A naplóban (`arena_duels`) új kódok: `rated` = 20 + a bónuszok összege (közeli), 30 + a bónuszok összege (távoli); az
  `elo_change` és a `loser_change` ezekben a sorokban tized pontban (76 = 7,6). A régi sorok (1–17) változatlanul olvashatók
  (`duelDelta`).
- A plugin hírfolyamában a `gain` / `loss` a látható (egész) ELO változása marad (a régebbi plugin ezt írja ki); az új
  mezők: `points`, `lossPoints` (tizedes), `chance` (a győztes esélye), `far`, `winnerCalibrating`, `loserCalibrating`.

| | ELO 3 | ELO 4 (szimuláció) |
|---|---|---|
| A profik nem számító győzelme | 49,5% | 0% |
| A profik átlagos győzelme / veresége | +3,80 / −6,81 | +4,11 / −9,40 |
| Rangkorreláció | 0,964 | 0,967 |
| Erős új játékos a helyén | 154 párbaj | ~85 párbaj |
| Farmolás (129–0 egy nap) | 36 | 113 (a határ 250) |

**2. Rangsávok** (`arenaTiers.js`, a plugin, az `arena.json` és a weboldal): a legjobb élő ELO 940 volt (a szezon csúcsa 967),
így a Legendary Eagle (950) fölötti négy rangot senki sem érhette el. A felső hat határ lejjebb került, a többi változatlan:
Master Guardian Elite 740, Distinguished 810, Legendary Eagle 870, Legendary Eagle Master 920, Supreme 960, Global Elite
1000. Egyik határ sem lett magasabb, így senki sem esett vissza, legfeljebb feljebb lépett.

**3. Átláthatóság:**
- A játékban (DuelFeed.cs, DuelPointsText.cs): „Győzelem Rupa ellen · +7,6 ELO · fejlövés +1 · esély 50% · ELO-d: 1008”;
  ha az ellenfél még kalibrálódik (bizonytalanság ≥ 200, `CALIBRATING_RD`): „ellenfeled még kalibrálódik”.
- A weboldalon a pontok tizedesvesszővel (párbajfolyam, profil, toplista 24 órás és heti mérlege), a profilon „Egyenlő
  erős ellenféllel most: győzelem +7,6 · vereség −7,6” (`arenaSkill.evenPoints`, a felzárkózással együtt).
- A Discord állapotkártyáján a legutóbbi párbajoknál ugyanígy (+7,6).

A tulajdonos kérése (2026-12-08): az ELO-, a rang- és a párosítási rendszer teljes átvizsgálása. A kérés pontjai:
- aránytalan pontvesztés, túl kevés pontszerzés;
- nagy ELO-különbségű párok, és ne kerüljenek kezdők profik ellen;
- az ELO és a Glicko-2 összevetése próbákkal;
- se dupla pontozás, se felfúvódás;
- a meglévő játékosadatok és rangok nem nullázódnak.

A tulajdonos döntései (2026-12-08):
- a tudásérték új adatbázis-oszlopokban;
- a győzelmi sorozat bónusza megszűnik;
- farmolás elleni szabály;
- nullázáskor (szezon, kézi) a látható ELO 0-ra áll, a tudásérték megmarad.

Kód:
- pontozás: `src/services/arenaSkill.js`;
- rögzítés: `src/services/arenaRatings.js`, `recordDuel`;
- párosítás: `game-server/plugin/CS2HUN/Arena/Matchmaker.cs`.

## Mi változott röviden

| | ELO 2 (2026-12-07) | ELO 3 (2026-12-08) |
|---|---|---|
| Számítás | egy szám (ELO), K = 16, beszoktatás 40-ről | két szám: rejtett tudásérték (Glicko-2) és látható ELO (rang, toplista) |
| Új játékos | 0-ról, 100+ párbaj, mire a helyére ér | a látható ELO 0-ról (marad), a tudásérték 500-ról; ~100 párbaj alatt a helyén (2026-12-09 előtt ~25) |
| Párosítás | a látható ELO szerint (az új játékos a legkezdőbbek ellen) | a tudásérték szerint, várakozással bővülő ablak, legjobb összpárosítás |
| Győzelmi sorozat | +1–3 pont | nincs (felfújta az ELO-t) |
| Farmolás | két friss fiók 129–0: ~500 ELO | ~180, napi vagy heti farmolással sem sokkal több |
| Fejlövés | +1 a vesztestől | változatlan |
| Rangok | 100 ELO-s sávok, rangvédelem | változatlan |

## Miért (a gyökérokok)

A szimulációban (`scripts/arena-test/rating-sim.js`) egy évnyi közösség, a valódi pontozó kóddal. Az ELO 2 hibái:

- **Felfúvódás.** A sorozatbónusz, a 0-s padló és a legalább +1-es győzelem a semmiből teremtett pontot.
  - Az átlag fél év alatt +47-et kúszott.
  - Egy erős és egy gyenge rendszeres játékos 30 napos közös játékából az erősebb +113 ELO-t kapott, pedig a tudása nem változott.
- **Az új játékos 0-ról indult, és a látható ELO szerint párosított.** Egy erős újonc 110–130 párbaj alatt ért a helyére. Közben:
  - a kezdőket verte;
  - a rutinosaktól pontot vitt el (ez volt a „15 párbajjal −200” panasz);
  - a kezdők az első 30 párbajukban gyakrabban kaptak náluk sokkal erősebbet.
- **Farmolás.** Két friss fiók egymás ellen (a 2026-12-08-i éles adatokban 129–0):
  - egy nap alatt ~520 ELO;
  - 30 napig napi 10 párbajjal ~860.

## Az összevetés: ELO, Glicko-2, ELO 3

`node scripts/arena-test/rating-sim.js --valtozatok`. A szimuláció felépítése:
- 30 rendszeres és 90 új játékos (fele kezdő, harmada átlagos, a többi erős), 365 este;
- esténként 2–12 ember a szerveren;
- a valódi tudás naponta kicsit változik;
- a párosító a rendszer saját párosítási értéke szerint párosít.

| | ELO 2 | tiszta Glicko-2 | ELO 3 |
|---|---|---|---|
| Rangkorreláció (látható érték és valódi tudás) | 0,955 | 0,963 | 0,967 |
| ELO-kúszás az év második felében | +47 | +7 | −1 |
| Új erős játékos a helyén (párbaj) | 112 | 22 | 28 |
| Farmolás: 129–0 egy nap | 518 | 975 | 184 |
| Farmolás: 30 napig napi 10 | 860 | 1041 | 184 |
| Farmolás: 3 hónapig 8 naponta 10 | 500 | 985 | 365 |
| Erős–gyenge rendszeres pár, 30 nap (az erősebb ELO-ja) | +113 | +54 | +11 |
| Nem számított párbaj (rendes játékban) | 0% | 0% | 2,0% |

**A tiszta Glicko-2 pontosabb, de két okból nem jó önmagában:**
- a látható érték 500-ról indulna, nem 0-ról (a tulajdonos döntése, 2026-12-01: 0-ról, Silver I-ről);
- két friss fiókkal egy nap alatt ~975 farmolható.

**Ezért ELO 3:** a Glicko-2 pontosságát a rejtett tudásérték adja, a látható ELO lépésről lépésre követi.

## A választott algoritmus (ELO 3)

### 1. Tudásérték (rejtett; `skill`, `skill_rd`, `skill_vol`, `skill_at`)

- Glicko-2 (Glickman, 2012), párbajonként egy lépés. Ezt használja a párosítás.
- Az új játékos 500-ról indul, 300-as bizonytalansággal, így gyorsan a helyére kerül.
- A bizonytalanság legalább 52, és tétlenséggel nő (naponta 10², vagyis egy hónap után 75, egy év után ~198).
- Volatilitás: 0,03, τ = 0,3.
- **Bizonyosság-megosztás:** egy párbaj meglepetése főleg a bizonytalanabb játékos értékét mozdítja.
  - Egy rutinos játékos egy teljesen új ellen alig veszít és alig nyer.
  - Két egyformán ismert játékos között a sima Glicko-2 érvényes.

### 2. Látható ELO (`elo`; a rang, a toplista és a weboldal ebből)

- 0-ról indul. Egy párbajban annyit lép, amennyit a tudásérték, legfeljebb ±12-t.
- **Lassabb felzárkózás (a tulajdonos döntése, 2026-12-09):** „Google” 0-ról kb. 11 perc, 69 párbaj alatt lett top 1.
  Azóta a lépés legfeljebb ±12 (eddig ±20), a felzárkózás 0,03-as arányú és legfeljebb +8 (eddig 0,2 és +60),
  ellenfelenként 30 párbajig (eddig 10). Egy erős új játékos így ~100 párbaj alatt ér a helyére; a tudásérték és a
  párosítás nem lassul. A szimulációban egy Google-szerű játékos 800-at ~80 párbaj után ér el (eddig 15 után).
- **Felzárkózás:** a látható ELO közben a tudásérték felé húz.
  - Ha alatta van, a győzelem többet ér, a vereség kevesebbet visz (legfeljebb +8 párbajonként).
  - Ha fölötte van, fordítva (legfeljebb 10).
  - A cél a „biztos” érték: tudásérték − (bizonytalanság − 52). Így az új játékos ELO-ja a mérés pontosságával együtt nő.
- A felzárkózás csak ismert ellenfél ellen jár: 100-as bizonytalanságig teljesen, 200 fölött semmi.
- Egy ellenfél ellen 60 napon belül (a szezonon vagy a nullázáson belül) csak az első 30 számított párbajban jár felzárkózás.
  - Enélkül két fiók hetente 10 párbajjal 6 hét alatt ~800-ig farmolhatott volna.
- Fejlövés: +1, a vesztestől (nullaösszegű), csak ha a vesztes ki tudja fizetni.
- **Stílusbónuszok (a tulajdonos kérése, 2026-12-09)**, ugyanígy a vesztestől, csak számított párbajban, mindegyik csak egészben:
  - késes ölés lőfegyveres körben: +3 (a késkörben nem);
  - noscope ölés mesterlövész-fegyverrel: +2 (a noscope körben nem);
  - tiszta győzelem (az ellenfél egyszer sem sebezte meg a győztest): +1.
  - A kör fajtáját csak a plugin tudja: a párbaj végén „kill” jelzést küld (DuelWatch.cs, SignalDuelKill), a bot az ölés
    naplósorát legfeljebb 1,5 mp-ig várakoztatja rá (arenaLog.js, waitForStyle). Ha elveszik, a párbaj bónusz nélkül számít.
  - A naplóban rated = 10 + a bónuszok összege (2–9; az 1 pontos bónusz a 8-as); a sorozatba a bónusz nélküli pont számít.
  - A chatben: „+5 győzelem · +4 késes ölés + tiszta győzelem”.
- A győzelem legalább +1, ha a győztes esélye 85% alatt volt.
- **Túl nagy különbség (2026-12-09 – 12-15; az ELO 4 óta számít, tizedes ponttal, lásd fent):** ha valamelyik fél esélye legalább 85% (kb. 310 pont
  különbség a tudásértékben), a párbaj egyik irányban sem mozdítja az ELO-t. A győzelem és a vereség bekerül, a rejtett
  tudásérték tanul belőle. Oka: a top1 sorra 0 / +1 pontot kapott a gyengébbek ellen, egy vereségért viszont −17-et.
  A játékban: „nem számított … túl nagy köztetek a különbség”. A szimulációban a párbajok ~16%-a ilyen.
- 0 alá senki sem esik.

Két ismert (nem új) játékos között, a helyükön (az esélyes győz / az esélyes veszít):

| Különbség | 0 | 100 | 200 | 300 | 400 |
|---|---|---|---|---|---|
| Pontok (ELO 4) | +7,6 / −7,6 | +5,5 / −9,7 | +3,7 / −11,6 | +2,4 / −12 | +1,4 / −12,1 |
| Pontok (ELO 3) | +8 / −8 | +5 / −10 | +4 / −12 | +2 / −12 | nem számít |

Fejlövéssel egyenlő erőnél: +8,6 / −8,6 (ELO 3: +9 / −9).

Egy új játékos (valódi tudás 950, a saját szintjén játszik) látható ELO-ja:

| Párbaj után | 10 | 20 | 60 | 100 | 150 |
|---|---|---|---|---|---|
| ELO (2026-12-09 óta) | ~70 | ~150 | ~450 | ~740 | ~900 |
| ELO (előtte) | ~330 | ~700 | ~930 | | |

### 3. Farmolás elleni szabály

**Az alapszabály (a tulajdonos döntése):**
- Ha a pár 24 órán belül már legalább 10-szer játszott, és valamelyikük ezek legalább 80%-át megnyerte, a párbaj nem ér pontot.
- A győzelem és a vereség ilyenkor is bekerül.
- A játékban: „nem számított … túl egyoldalú az állás”.

**Két kiegészítés a próbák alapján:**
- **Mindkét irányban.** Ha csak a győztesre nézné, egy erős és egy gyenge rendszeres játékos között az erősebb csak veszíteni tudna.
  - A szimulációban 30 nap alatt −413 ELO lett belőle.
  - Mindkét irányban +11 (torzítás nélkül).
- **7 napra is.** Különben napi 10 párbajjal egy hónap alatt ~960 farmolható.

**A pontot érő párbajokra is (2026-12-24, a tulajdonos döntése):**
- Ha a pár pontot érő párbajaiból 24 órán belül legalább 20-ból, vagy 7 napon belül legalább 40-ből 85%-ot ugyanaz nyert, a párbaj nem ér pontot (`arenaSkill.pairUnrated`).
- A nem számított párbajok ezen nem változtatnak: a pár addig áll, amíg a régi pontot érők ki nem esnek az ablakból.
- Miért nem egyszerű 24 órás tiltás az első egyoldalú pillanattól: egy kiegyenlített pár is indulhat 8–2-re. A valódi párbajnaplón visszajátszva az a rendes párok számított párbajainak 22%-át vette volna el, ez a változat 2,3%-át.
- A szimulációban (egy évnyi rendes játék) egyszer sem lép életbe.
- Visszamenőleg semmit nem változtat, a már megszerzett ELO marad.

A szabály csak a szezon (vagy a kézi nullázás) óta lejátszott párbajokat nézi. Az `ARENA_ELO_PAIR_DAILY_LIMIT` párkorlát (alapból ki) változatlan.

### 4. Meglévő adatok, átállás, nullázás

- **Senki ELO-ja és rangja nem változik az átálláskor.** Aki még nem játszott ELO 3-mal, annak a tudásértéke az első párbajakor jön létre:
  - az érték a mostani ELO-ja;
  - a bizonytalanság a szezonbeli párbajai számából (600 párbaj: 52, 12 párbaj: ~240).
- **Szezonváltáskor és kézi nullázáskor** a látható ELO 0-ra áll (mint eddig), a tudásérték megmarad, 150-es bizonytalansággal.
  - A párosítás így az első perctől tudás szerinti.
  - A látható ELO gyorsan visszaér: egy 900-as tudású játékos 10 párbaj után ~400-on, 20 után ~790-en, 30 után ~850-en áll.
- **A párbajnapló:** az ELO 3 párbajai `rated = 7` (fejlövés-bónusszal `8`). A régi sorok (1–6) változatlanul olvashatók (`duelDelta`).
- **Dupla pontozás nincs:** ugyanaz a naplósor (`event_key`) másodszor nem számít; a próba ezt is nézi.
- **Új oszlopok** (`arena_players`): `skill`, `skill_rd`, `skill_vol`, `skill_at`.
  - SQLite-on és MySQL-en is induláskor jönnek létre (`src/database.js`).
  - A meglévő sorokban üresek, amíg a játékos nem játszik.

### 5. Párosítás (a játékszerver pluginja)

- **A párosítás értéke a tudásérték.** A bot `GET /players` válaszában `mmr` mezőként jön.
  - A még nem játszotté 500. Régebbi bot esetén a látható ELO.
  - A párbaj után a hírfolyam (`winnerSkill`, `loserSkill`) frissíti.
  - Az új játékos így nem a legkezdőbbek ellen kezd. A kártyán és a táblán továbbra is a látható ELO látszik.
- **Bővülő ablak.** A fair-szabály ablaka a várakozással nő: 100, 1 mp után 200, 2 mp után 300 (eddig fixen 250, legfeljebb 2 mp).
  - Ha a különbség ennél nagyobb, és egy épp párbajozó ember feleakkora különbségre van, megvárja.
  - 3 mp után elsőbbség, 4,5 mp után bárki (felső határ, mint eddig).
- **Legjobb összpárosítás.** A várakozók között nem érkezési sorrendben párosít (a legrégebben váró a hozzá legközelebbit). Helyette ezt keresi, ebben a sorrendben:
  1. a lehető legtöbb pár;
  2. akinek már elsőbbsége van, az kapjon párt;
  3. a különbségek négyzetösszege a legkisebb legyen.
  - Így egy nagyon egyenlőtlen pár helyett két kicsit egyenlőtlen jön létre (pl. 500, 520, 900, 100: 500–100 és 520–900, nem 500–520 és 900–100).
  - 12 várakozó emberig így párosít, fölötte mohón, mint eddig.

Szimuláció az előző párosítóval szemben (2–12 mp-es párbajok, 550 ± 220-as tudásértékek, 6 × 60 perc):

| Játékos | 4 | 6 | 8 | 12 |
|---|---|---|---|---|
| Átlagos különbség | 197 → 196 | 254 → 237 | 252 → 231 | 177 → 158 |
| 300 fölötti párok | 27 → 26% | 33 → 30% | 32 → 27% | 17 → 15% |
| Kezdő (350 alatt) profi (850 fölött) ellen | 0 → 0% | 4,9 → 3,9% | 3,6 → 3,2% | 3,0 → 2,3% |
| Átlagos várakozás (mp) | 1,67 → 1,72 | 1,50 → 1,62 | 1,37 → 1,48 | 0,99 → 1,13 |
| Leghosszabb várakozás (mp) | 4,5 → 4,5 | 4,5 → 4,5 | 4,5 → 4,5 | 4,5 → 4,5 |

- Szűkebb ablakkal a párok tovább javulnának, de az átlagos várakozás 2 mp fölé nőne (a tulajdonos kérése 2026-12-08-án: 1,5–2 mp, soha 5 fölött).
- Kis létszámnál (3–4 ember) a párok minőségét a létszám dönti el: ott nincs miből választani.

### 6. Rangok

Az ELO 3-ban a rangsávok (`TIER_LIMITS` és társai) nem változtak (az ELO 4 óta a felső hat határ lejjebb van, lásd fent):
- a látható ELO skálája ugyanaz maradt, mindenki ELO-ja és rangja megmarad;
- a sávok átírása mindenkit átrangsorolna, ezt a tulajdonos kifejezetten nem kérte („ne nullázd le”);
- a rangvédelem is változatlan.

## Győzelmi sorozat ELO nélkül (2026-12-08)

A top játékosok panasza az ELO 3 után: „megöltem 10-szer egymás után fejjel, ő 1 killel elvette mindet, a sorozatért se
kaptam pontot”. A tulajdonos döntése: a sorozat jutalmat kap, de ELO-t nem (a sorozatbónusz hosszú távon felfújta a
pontokat). Kód: `src/services/arenaStreaks.js`, a számolás `arenaRatings.recordDuel`, a játékszerver oldala
`game-server/plugin/CS2HUN/Arena/Streak.cs`.

**A sorozat** a párbajnaplóból számolódik, a szezon (vagy a kézi nullázás) kezdetétől:
- csak a **pontot hozó győzelem** viszi tovább: a számított párbaj, ahol a győztes a fejlövés +1-e nélkül is legalább 1
  pontot kapott;
- így nem számít a farmolás elleni szabály miatt nem számított győzelem, és egy teljesen új ellenfél legyőzése sem
  (0 pont). Új fiókokkal vagy egy gyengébb ismerős ellen nem lehet sorozatot gyűjteni;
- a **számított vereség** megszakítja, a nem számított (AFK, túl egyoldalú pár, túl nagy különbség) nem.

**Jutalom:**
- **Kihirdetés a szerveren:** 5, 10, 15 … győzelemnél mindenki látja a chatben, hanggal („X 10 győzelmes sorozaton
  van!”). Ha valaki legalább 5-ös sorozatot szakít meg, azt is mindenki látja. 3-tól a játékos a saját sorozatát is látja.
  Kipróbálás (root admin): `!sorozatproba 10`.
- **Kredit a mérföldkövekért**, ha a Steam-fiók össze van kötve (`/párosítás`): 5 → 200, 10 → 500, 15 → 1000, 20-tól
  minden 5. → 1500. Tagonként naponta legfeljebb 3000. Ugyanaz az esemény kétszer nem fizet.
- **Heti sorozatkirály** (a hét leghosszabb sorozata; a hét elején futó sorozat a teljes hosszával) és
  **fejlövéskirály** (a legtöbb fejlövéses, pontot érő győzelem; egyenlőségnél a jobb arány):
  - hétfőn a Discordon (alapból az 1v1 állapotkártya csatornájában), a két királynak 1000-1000 kredit;
  - a weboldalon (cs2hun.hu/1v1) a hét állása élőben, alatta a múlt heti király;
  - az első indításkor a múlt hétért nem hirdet és nem fizet.

Beállítás (`.env`, mind elhagyható): `ARENA_STREAK_CREDITS`, `ARENA_STREAK_CREDIT_DAILY_CAP`, `ARENA_WEEKLY_CHANNEL_ID`,
`ARENA_WEEKLY_KING_CREDITS`. Adatbázis-séma nem változott: a napi keret és a heti eredmény az `app_state` táblában van.

## Próbák

- ELO 4: az `elo.js` E13d része (a tört pontok gyűlnek, a távoli párbaj a sorozaton kívül, a napló kódjai), az
  `arena-streak.js` S4b része (új fiókok ellen nincs sorozat-kredit és heti király), a `scripts/arena-core-test`
  DuelPointsText-próbái (tizedesvessző, saját esély), és a `scripts/website-test/arena-website.js` várható pontja.
- `node scripts/arena-test/elo.js` (2026-12-15: 434 eset; az E14 a győzelmi sorozat: számolás, új ellenfél, AFK, megszakítás,
  párkorlát, nullázás, mérföldkövek, heti királyok, a weboldal statisztikái).
- `node scripts/economy-test/arena-streak.js` (45 eset, a `run-all.js` része): a sorozat kreditje a valódi rögzítésen át,
  összekötés nélkül, napi keret, egyszerre jött mérföldkövek, „off”, jóváírási hiba, a heti királyok kihirdetése és
  egyszeri kifizetése (újraindulás után is), csatorna nélkül.
- Az `elo.js` ELO 3-részei:
  - a pontok táblája;
  - új és rutinos játékos;
  - felzárkózás, padló, fejlövés;
  - átállás a meglévő adatokkal (az ELO nem ugrik);
  - farmolás (két friss fiók, 129 párbaj);
  - az egyoldalú szabály mindkét irányban, 24 órán és 7 napon belül;
  - a túl nagy különbség (E13b: 85%-os határ, mindkét irányban, a tudásérték tanul, a bizonytalan új játékos számít);
  - felzárkózás egy ellenfél ellen;
  - a hírfolyam mezői;
  - a párosítási érték;
  - kézi nullázás (a tudásérték marad);
  - dupla esemény;
  - az adatbázis-oszlopok.
- `node scripts/arena-test/rating-sim.js` (12 ellenőrzés, ~2 mp). Ellenőrzi:
  - a sorrendet (rangkorreláció ≥ 0,9, jobb, mint az ELO 2);
  - hogy nincs felfúvódás (|kúszás| ≤ 25) és aktivitás-torzítás (≤ 0,3);
  - a beérkezést (80–160 párbaj: nem túl gyors, de nem ragad lent);
  - hogy a kezdők és a párok jobbak, mint az ELO 2-ben;
  - a nem számított párbajokat (egyoldalú pár ≤ 15%; ELO 4: túl nagy különbség miatt 0%, ELO 3-ban ≤ 25% volt);
  - a farmolást (≤ 250 / 250 / 400);
  - az erős–gyenge pár torzítását (≤ 30).
- `scripts/arena-core-test` (C#): a bővülő ablak, a legjobb összpárosítás (egyenlőség, elsőbbség, kevés aréna, bot, 12 fölött mohó), és a régi szimulációk (várakozás ≤ 4,5 mp).
- `scripts/arena-test/arena.js`, `site-stats.js`, `scripts/website-test/arena-website.js`, `node scripts/economy-test/run-all.js` (a kihívás a `recordDuel`-t használja): változatlanul átmennek.

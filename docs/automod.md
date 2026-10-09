# AutoMod-szabályok

A szerver Discord-os AutoMod-szabályai **küldés előtt** blokkolják a tiltott tartalmat (a bot saját szűrői, pl. a biztonsági őr, csak utána
törölnek). A szabályokat a `scripts/automod-baseline.js` tartja egy helyen: szárazfutással megmutatja, mi változna, `--apply` alkalmazza
(előtte mentést készít), visszaellenőrzi, és újrafuttatva nem módosít semmit. A Discord Szerverbeállítások → Biztonsági beállítás oldalán is
látszanak és kezelhetők, de a kézi módosítást a következő `--apply` felülírja (a kézzel hozzáadott **mentes csatornákat és rangokat** megtartja).

Az AutoMod **nem hat** az Administrator / Szerver kezelése joggal bírókra (Tulajdonos) és a botokra. Az adminisztrátori szerepkörök (FőAdmin, Admin,
Próbaidős Admin) minden szabály alól **mentesek**. Ezért az AutoMod működését csak sima tagfiókkal lehet kipróbálni.

| Szabály | Mit csinál | Akció |
| --- | --- | --- |
| **Kéretlennek tűnő tartalmak letiltása** | A Discord saját spam-felismerése | blokkolás |
| **Gyakran megjelölt szavak letiltása** | A Discord három készlete: trágár szavak, szexuális tartalom, gyalázkodás/gyűlölet | blokkolás |
| **Egyéni szavak letiltása** | Csak az egyértelmű, súlyos esetek: gyermekbántalmazás, nácizmus, súlyos sértések (`kurva anyád` és változatai), `buzi`, öngyilkosságra buzdítás (`kys`). Ékezetes és ékezet nélküli alak is | blokkolás |
| **Átverések és gyanús linkek** | IP-naplózók (grabify, iplogger…), utánzó címek (elgépelt `steamcommunity`, `discordnitro`, `dlscord`…), csalós kifejezések (`free nitro`, `claim your reward`, `airdrop`, `seed phrase`, `onlyfans`), URL-rövidítők (`bit.ly`, `tinyurl.com`…) | blokkolás + riasztás |
| **Tömeges említések letiltása** | Egy üzenetben legfeljebb **5** említés, raid-védelemmel | blokkolás + riasztás + **10 perc timeout** |
| **Szavak letiltása a tagprofilokban** | Név, becenév, bemutatkozás: gyűlölet, súlyos sértés, a vezetők megszemélyesítése (`tulajdonos`, `főadmin`, `moderátor`…), átverés-kifejezések | a tag interakcióinak letiltása (amíg át nem írja) + riasztás |
| **Csapatkereső: rangok pingelése (a bot kezeli)** | A játékmódok és rangok csak a `/csapattárs` paranccsal pingelhetők; a bot tartja rendben (lásd `csapatkereso.md`) | blokkolás |

A riasztások a szerver biztonsági riasztás-csatornájába (config szoba) mennek. A blokkoló üzenetet csak az üzenet írója látja.

## Amit szándékosan nem tiltunk
* **A hétköznapi káromkodást**: a szerver eddig is csak a súlyos eseteket tiltotta, ezt tartjuk. (A `Gyakran megjelölt szavak` készlet viszont a
  legdurvább, főleg angol kifejezéseket szűri.)
* **A Steam csereajánlat-linkeket** (`steamcommunity.com/tradeoffer/…`): a #csereajánlatok csatorna ezekből él. A `steamgifts.com` jogos oldal.
* **A Discord-meghívókat**: ezeket a bot külön kezeli (saját és partner-meghívók engedélyezése), ezért itt nincs duplázva.
* **A Steam-/FACEIT-/Discord-utánzó címek általános felismerését** a bot biztonsági őre végzi (távolság-alapú, a nyilvános adathalász-listával). Az AutoMod
  csak a legismertebb elgépeléseket és IP-naplózókat fogja meg küldés előtt.

## Használat

```
node scripts/automod-baseline.js                     # szárazfutás: mi változna (nem ír semmit)
node scripts/automod-baseline.js --apply             # alkalmazás (előtte mentés a ~/.cybrancee mappába), majd visszaellenőrzés
node scripts/automod-baseline.js --restore <fájl>    # visszaállítás egy mentésből
```

A szkript a bot tokenjét a panel `.env` fájljából olvassa a memóriába (ahogy az `announce-6000.js` is), nem írja ki. A mentések a
`~/.cybrancee/automod-backup-*.json` fájlokban vannak. Új tiltott szó vagy minta: a szkript felső részében a listákba kell felvenni, majd
szárazfutás és `--apply`. A korlátokat (kulcsszavanként 60 karakter, regexenként 260, legfeljebb 10 regex, 150 karakteres blokkoló üzenet,
legfeljebb 6 kulcsszó-szabály) a szkript futás előtt ellenőrzi.

## Amit az AutoMod nem tud, ezért a Discord beállításaiban érdemes rendben tartani
* **Ellenőrzési szint** (jelenleg: közepes) és **kötelező kétlépcsős azonosítás az adminisztrátoroknak** (be van kapcsolva).
* **Biztonsági riasztás-csatorna** (be van állítva: config szoba).
* Vészhelyzetben a Discord **„Incidens-műveletek”** (meghívók / privát üzenetek ideiglenes szüneteltetése) a Biztonsági beállítás oldalon érhető el.

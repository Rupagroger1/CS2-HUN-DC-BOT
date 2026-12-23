# A játékszerver chatüzenetei

A tulajdonos kérése (2026-12-22): „A cél nem az, hogy minél több üzenetet küldjünk, hanem éppen ellenkezőleg: csak a valóban
fontos és hasznos információk jelenjenek meg, megfelelő időben, igényes és egységes formában.”

Ez a leltár: mi megy a chatbe, mitől és kinek, és mi lett belőle az átvizsgáláskor. A küldés szabályai: `Chat.cs`, a tiszta
(próbált) részek: `ChatRules.cs`, a szövegek: `game-server/plugin/CS2HUN/lang/hu.json` (és `en.json`), a külső pluginoké:
`game-server/lang/RockTheVote/hu.json`, `game-server/lang/CS2-SimpleAdmin/hu.json`.

## Elvek

1. **Egy esemény, egy sor.** Ami a képernyő közepén vagy egy panelen már látszik, a chatben nem ismétlődik.
2. **Mindenkinek csak az megy, ami mindenkit érdekel:** ki jött és ment, sorozat, komolyabb ranglépés, új első, pályaváltás.
   A többit csak az érintett látja.
3. **Egy sorba férjen.** Legfeljebb 72 látható betű az előtaggal együtt; a nevek 20 betűnél vágva. A mellékes részek
   (ország, bónusz, esély) csak akkor kerülnek a sor végére, ha még kiférnek (`ChatText.Fit`).
4. **Színek:** parancs és jó hír `{lime}`, név és pálya `{gold}`, rossz hír és hiba `{lightred}`, mellékes `{silver}`; az
   elválasztó „ · ” halvány.
5. **Két szám között mindig szó álljon** (pl. „1008 ELO (+8,6)”): a Steam szövegszűrője a puszta számsort csillagokra cserélte
   (2026-12-09).
6. **Tipp ritkán, személyre szólóan, kétszer soha.**

## Miért jött több üzenet kétszer

| Mi ismétlődött | A valódi ok | A javítás |
| --- | --- | --- |
| „X büntetései …” az adminoknak (nullákkal is) | A CS2-SimpleAdmin a belépő adatait belépéskor többször tölti be, egymással párhuzamosan; mind azt látta, hogy még nem írta ki | A kiírása kikapcsolva (`NotifyPenaltiesToAdminOnConnect: false`, a telepítő állítja). A CS2HUN írja ki egyszer, csak ha van mit |
| „Admin vagy a szerveren …” | Két helyről ment: amikor a rangot megadta (a szerver indulása után), és belépéskor is | Egy helyről megy (`TellAdmin`), rangonként egyszer, amíg a szerver fut |
| „kilépett” és „csatlakozott” minden pálya elején | A CS2 pályaváltáskor is küld kilépést és belépést | `VisitLog`: a kilépés sora 2,5 mp-et vár, és pályaváltáskor elmarad; aki végig itt volt, arról belépéskor sincs sor |
| Pályaszavazás (5 sor ugyanarról) | A RockTheVote és a CS2HUN is jelezte az indulást, a szavazatot és a végét | A RockTheVote ismétlő sorai a chat-szűrőn fennakadnak; egy fejléc, a pályák, egy visszajelzés, egy eredmény |
| Feladott párbaj | Külön „feladta” sor, 2 mp múlva az ELO-sor | Az ELO-sor végén áll, hogy „feladta” |
| Tétlen ellenfél | A tétlen is, az ellenfele is kapott ELO-sort a szünet sora mellé | Csak a győztes kap egyet: „Nem számított: X nem mozdult” |
| `!guns` és skinek | Minden kattintás külön sort írt | A kattintások után egyetlen összesítő (`TellSettled`) |
| „új játékos” ismert játékosra | Ha a bot nem válaszolt, a plugin újnak írta | Ilyenkor csak annyi: „X csatlakozott” |

**Védőháló és ellenőrzés.** Ha egy plugin a jövőben mégis duplázna, ugyanaz a sor ugyanannak a játékosnak 1 mp-en belül nem megy
ki még egyszer (`ChatRepeatGuard` a `ChatFilter.cs`-ben). Ez számol is, és 15 percenként a naplóba írja:
„CS2HUN: chat, utolsó 15 perc: 84 sor ment ki, ismétlődő nem volt.” Ha volt, figyelmeztetésként azt is, melyik szöveg az
(nevek nélkül). A munkafolyamat `console` művelete mutatja.

**Az új középső paneleknél** (`docs/kozepso-panelek.md`, `!panelek`) az 1. elv szerint ezek a sorok elmaradnak annál, akinél a panel
megy, mert ott már látszik: „Győzelem X ellen · …” és „Vereség X ellen · …” (ELO-csík; nyitott menü alatt a chat-sor jön), a
szünet és a visszatérés sora, az első belépő üdvözlője, „Ezen a pályán: …”. Akinél a régi doboz megy, ott minden marad.

## Leltár

**Marad:** a tartalma jó volt, legfeljebb rövidebb. **Átalakult:** más a szövege, a címzettje vagy az ideje.

### Belépés, kilépés

| Üzenet | Mikor | Kinek | Döntés |
| --- | --- | --- | --- |
| „X csatlakozott · Magyarország · 868 ELO · 7. hely” | belépés | mindenkinek | marad (a tulajdonos, 2026-11-07: belépéskor egy sor) |
| „X most jár itt először · Magyarország” | első belépés | a többieknek | **új** |
| „Üdv nálunk, X! …” + 2 sor (hogyan megy, három parancs) | első belépés után 3 mp-cel | csak neki | **új** |
| „X visszajött” | 5 percen belüli visszatérés | mindenkinek | **új**, a teljes sor helyett |
| „X kilépett” | kilépés | mindenkinek | átalakult: halvány, pályaváltáskor nincs |
| „Admin vagy: … · menü: !admin · súgó: !adminhelp” | első belépés a szerver indulása óta | az adminnak | átalakult |
| „X korábbi büntetései: 1 kitiltás · 2 figyelmeztetés · más néven: …” | belépés után 8 mp-cel | a kirúgásra vagy kitiltásra jogosult adminoknak | átalakult: csak ha van mit |

Az „először jár itt” a bottól jön (`first` a `/players` válaszban): akinek se párbaja, se 1 percnél több játékideje nincs. Ha a
bot nem tudja, senkit nem nevez újnak.

### Párbaj

| Üzenet | Mikor | Kinek | Döntés |
| --- | --- | --- | --- |
| „Győzelem X ellen · 1008 ELO (+8,6) · ebben +1 fejlövés” | számított párbaj után | a két játékosnak | átalakult: az új ELO elöl, a zárójelben a teljes változás |
| … „megvan az első ELO-d!” | az új játékos első párbaja | neki, a sor végén | **új** |
| … „feladta” / „feladtad” | feladott párbaj | a sor végén | átalakult: nem külön sor |
| … „28% esélyed volt” | csak ha legfeljebb 35% vagy legalább 65% | a sor végén | átalakult: eddig mindig |
| „Nem számított: …” (napi korlát, egyoldalú pár) | nem számított párbaj | a két játékosnak | átalakult: páronként félóránként egyszer |
| „Ranglépés! Az új rangod: …” | ranglépés | neki | marad |
| „X új rangja: Gold Nova I” | ranglépés Gold Nova I-től | mindenkinek, rangonként naponta egyszer | **új**, a saját sor helyett |
| sorozat (5, 10, 15 …), megtört sorozat, sorozat-kredit | győzelem | mindenkinek, a kredit neki | marad, rövidebb |
| „X az új első az ELO-toplistán!” | új első | mindenkinek | marad; ugyanaz a név óránként egyszer |
| a kihívások (`/kihívás`) kiírása és állása | kihívás, kihívásos párbaj | a két játékosnak | marad, rövidebb |
| `!párbaj` üzenetei | kérés, elfogadás, elutasítás, lejárat | az érintetteknek | marad, rövidebb |
| `!vissza` | parancs | az érintetteknek | **új**: visszavágó a legutóbbi ellenfélnek, név nélkül |
| „X szünetre került”, „Nem mozdultál …”, `!afk` | tétlenség, szünet | az érintetteknek | marad, rövidebb |

### Pályaszavazás

| Üzenet | Mikor | Kinek | Döntés |
| --- | --- | --- | --- |
| „X pályát váltana · te is? rtv (1/3)” | `rtv` | mindenkinek | átalakult: két sorból egy |
| „Ezen a pályán: 12 győzelem · 7 vereség · +31,4 ELO” | a szavazás elején | kinek-kinek a sajátja, 3 párbajtól | **új** (csak az adott pálya; a teljes mérleg továbbra sem látszik a játékban) |
| „Pályaszavazás · kattints a pályára, vagy írd be a számát:” + a pályák | a szavazás elején | mindenkinek | átalakult: ez az egyetlen fejléc |
| „Szavaztál: X · a végéig nem mozoghatsz” | szavazat | neki | átalakult: egy sor |
| „Pályaváltás: X” vagy „Marad a pálya, folytatódnak a párbajok.” | eredmény | mindenkinek | átalakult: egy sor |
| „Bezártuk a menüdet …” | szavazáskor nyitott menü | neki | **törölve** |
| „Megvan a szükséges szavazat”, „A következő pálya: …”, a RockTheVote használati sora | szavazás | mindenkinek | **törölve** (elrejtve) |

### Tippek, súgó, beállítások

| Üzenet | Mikor | Kinek | Döntés |
| --- | --- | --- | --- |
| hirdetések 5 percenként | óra szerint | mindenkinek | **törölve** (`Advertisement.json`: `Ads: []`) |
| „Tipp: …” | két párbaj között; belépés után 4 perccel, aztán 10 percenként legfeljebb egy | akinek érdekes | **új**, a hirdetések helyett |
| „Csalóval vagy szabályszegővel találkoztál? Írd be: /report” | két párbaj között; belépés után 8 perccel, aztán 25 percenként | aki még nem használta | **új** (2026-12-23, [jatekosjelentes.md](jatekosjelentes.md)); a `!tippek` nem kapcsolja ki |
| ünnepi köszöntés | télen, az első tipp helyén | játékosonként egyszer | átalakult: eddig 15 percenként mindenkinek |
| `!help` | parancs | neki | átalakult: 11 sor helyett 7–9, témák szerint |
| „Mentve: 18/19 fegyver és kör be · a következő párbajtól” | `!guns` | neki | átalakult: a kattintások után egy sor |
| „Kiválasztottad: …”, „Weboldalon mentett skinjeid …” | skinválasztás | neki | átalakult: az utolsóról egy, illetve 2 percenként egy |

A tippek (a `Chat.cs`, `TipsFor` sorrendjében): skin a kézben lévő fegyverre, fegyverválasztás, `!vissza`, `!elo` és profil,
lövéskésés, Discord, `rtv`, `!párbaj`, `/párosítás`, kedvencek, támogatás. Amit a játékos már használt, arról nem kap tippet; a
támogatásról VIP és admin nem. A `!tippek` ki- és bekapcsolja (a szerver újraindításáig); az egész kikapcsolása: `Tips: false`.

### Admin és szerver

| Üzenet | Kinek | Döntés |
| --- | --- | --- |
| kitiltás, kirúgás, némítás, figyelmeztetés | mindenkinek és az érintettnek | marad; a nevek aranyak, az ok a halvány elválasztó után |
| „Jelentés: Név · Csalás” | a fent lévő adminoknak | **új** (2026-12-23): ha valaki a `/report`-tal jelentett |
| az újraindítás visszaszámlálása | mindenkinek | marad (a tulajdonos kérése) |
| root próbaparancsok (`!proba`, `!ikonteszt`, `!arnyek` beállításai) | aki beírta | marad |

## Új üzenet hozzáadása

1. A kulcs mindkét nyelvi fájlba kerüljön, a fenti színekkel.
2. Ha van benne `{0}`, a `scripts/arena-core-test/ChatScenarios.cs` `Samples` táblájába is kell egy hosszú minta.
3. `dotnet run --project scripts/arena-core-test`: piros, ha a sor nem fér ki, ha egy használt kulcs hiányzik, vagy ha egy kulcsot
   már semmi nem használ.

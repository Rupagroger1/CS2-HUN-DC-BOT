// A saját aréna arénakeresésének és párosításának próbája kamu pályákkal és kamu játékosokkal.
using CS2HUN;
using CS2HUN.Arena;

var fails = 0;
void Check(string name, bool ok, string detail = "")
{
    Console.WriteLine(ok ? $"PASS  {name}" : $"FAIL  {name}  -> {detail}");
    if (!ok) fails++;
}

// --- Arénakeresés ---------------------------------------------------------------------------------------------------
// Kamu aréna-pálya: N aréna egymás mellett (2000 egységenként), mindegyikben 1–2 T és 1–2 CT kezdőpont 900 egységre
// egymással szemben (mint az am_* pályákon).
List<SpawnSpot> Map(int arenas, int perSide, float gap = 2000f, float across = 900f, float jitter = 0f)
{
    var spots = new List<SpawnSpot>();
    var id = 0;
    var random = new Random(7);
    for (var a = 0; a < arenas; a++)
    {
        for (var s = 0; s < perSide; s++)
        {
            float J() => jitter == 0 ? 0 : (float)(random.NextDouble() * 2 - 1) * jitter;
            spots.Add(new SpawnSpot(id++, false, a * gap + s * 120 + J(), J(), 64, 90));
            spots.Add(new SpawnSpot(id++, true, a * gap + s * 120 + J(), across + J(), 64, 270));
        }
    }
    return spots;
}

var one = ArenaLayout.Build(Map(16, 1));
Check("16 aréna, oldalanként 1 kezdőpont: 16 aréna", one.Count == 16, one.Count.ToString());
Check("minden arénában 1 T és 1 CT", one.All(a => a.T.Count == 1 && a.Ct.Count == 1));
Check("az arénák sorszáma 1..16, a pályán elfoglalt hely szerint", one.Select(a => a.Number).SequenceEqual(Enumerable.Range(1, 16))
    && one.Zip(one.Skip(1)).All(p => p.First.T[0].X < p.Second.T[0].X));
var two = ArenaLayout.Build(Map(12, 2));
Check("12 aréna, oldalanként 2 kezdőpont: 12 aréna, mindegyikben 2–2", two.Count == 12 && two.All(a => a.T.Count == 2 && a.Ct.Count == 2), two.Count.ToString());
var noisy = ArenaLayout.Build(Map(20, 2, jitter: 60));
Check("szórt kezdőpontokkal is 20 aréna", noisy.Count == 20 && noisy.All(a => a.T.Count == 2 && a.Ct.Count == 2), noisy.Count.ToString());
Check("egy kezdőpont sem kerül két arénába", noisy.SelectMany(a => a.T.Concat(a.Ct)).Select(s => s.Id).Distinct().Count() == 80);
var onlyCt = ArenaLayout.Build(Map(4, 1).Where(s => s.Ct).ToList());
Check("csak CT kezdőpontok: nincs aréna", onlyCt.Count == 0);
// Egy nagy közös tér (pl. sima pálya): minden kezdőpont egy helyen → legalább egy aréna, minden kezdőponttal.
var single = ArenaLayout.Build(new List<SpawnSpot> { new(0, false, 0, 0, 0, 0), new(1, true, 50, 0, 0, 0), new(2, false, 10, 30, 0, 0), new(3, true, 60, 30, 0, 0) });
Check("egy közös tér: egy aréna, minden kezdőponttal", single.Count == 1 && single[0].T.Count == 2 && single[0].Ct.Count == 2, single.Count.ToString());

// „[Multi1v1]” pályák (2026-12-01: am_arctic, am_snow, aim_redline_snow): keskeny arénák szorosan egymás mellett (400–500
// egységenként), a T és a CT 1000 egységre egymással szemben – a szomszéd aréna kezdőpontja is az aréna-távolságon belül
// esik, így minden egy arénába került. A mentőlépés (3b) szétválasztja őket.
var tight = ArenaLayout.Build(Map(16, 1, gap: 400f, across: 1000f));
Check("szorosan egymás melletti arénák (oldalanként 1): 16 aréna", tight.Count == 16 && tight.All(a => a.T.Count == 1 && a.Ct.Count == 1), tight.Count.ToString());
var tightTwo = ArenaLayout.Build(Map(12, 2, gap: 500f, across: 1000f));
Check("szorosan egymás melletti arénák (oldalanként 2): 12 aréna, mindegyikben 2–2", tightTwo.Count == 12
    && tightTwo.All(a => a.T.Count == 2 && a.Ct.Count == 2), tightTwo.Count.ToString());
Check("a megszokott pályák (az első menet több arénát ad) nem változnak", ArenaLayout.Build(Map(16, 1)).Count == 16
    && ArenaLayout.Build(Map(12, 2)).Count == 12 && ArenaLayout.Build(Map(20, 2, jitter: 60)).Count == 20);

// --- Párosítás ------------------------------------------------------------------------------------------------------
var mm = new Matchmaker(rematchWaitMs: 4000);
mm.Enqueue(1, 1000, null, 0);
mm.Enqueue(2, 1500, null, 10);
mm.Enqueue(3, 1020, null, 20);
mm.Enqueue(4, 1480, null, 30);
var pairs = mm.TakePairs(freeArenas: 10, now: 100);
Check("4 várakozó: 2 pár, a hasonló ELO-júak együtt (1000–1020, 1500–1480)",
    pairs.Count == 2 && pairs.Contains((1UL, 3UL)) && pairs.Contains((2UL, 4UL)), string.Join(" ", pairs));
Check("a párba állítottak már nem várakoznak", mm.Count == 0);
// 2026-12-05 (átnézés): ha a pár mégsem kap arénát, a régi várakozási idejével kerül vissza (InstantArena.Requeue), így a
// sorban a helyén marad, és nem kerül a sor végére.
var requeue = new Matchmaker(rematchWaitMs: 0);
requeue.Enqueue(7, 1000, null, 5);
requeue.Enqueue(8, 1000, null, 50);
var since7 = requeue.SinceOf(7);
requeue.TakePairs(freeArenas: 1, now: 100);
requeue.Enqueue(7, 1000, null, since7 ?? 100);
requeue.Enqueue(9, 1000, null, 60);
Check("visszakerülés: a várakozás kezdete marad, és ő jön előbb", since7 == 5 && requeue.SinceOf(7) == 5 && requeue.SinceOf(8) == null
    && requeue.TakePairs(freeArenas: 1, now: 200).Single().A == 7UL);

mm.Enqueue(1, 1000, null, 0);
mm.Enqueue(2, 1010, null, 0);
mm.Enqueue(3, 1020, null, 0);
mm.Enqueue(4, 1030, null, 0);
pairs = mm.TakePairs(freeArenas: 1, now: 10);
Check("csak 1 szabad aréna: 1 pár, a többiek várnak", pairs.Count == 1 && mm.Count == 2, string.Join(" ", pairs));
mm.Clear();

// /kihívás: a kihívó párok előre, egymás ellen (akkor is, ha ELO-ban mással lennének közelebb, és visszavágóként is).
mm.Enqueue(1, 1000, lastOpponent: 2, now: 0);
mm.Enqueue(2, 1600, lastOpponent: 1, now: 0);
mm.Enqueue(3, 1010, null, 0);
mm.Enqueue(4, 1590, null, 0);
pairs = mm.TakePairs(10, now: 100, forced: new[] { (1UL, 2UL) });
Check("kihívás: a kihívó pár egymás ellen (ELO-tól és a visszavágó-várakozástól függetlenül), a többiek egymással",
    pairs.Count == 2 && pairs.Contains((1UL, 2UL)) && pairs.Contains((3UL, 4UL)) && mm.Count == 0, string.Join(" ", pairs));
mm.Enqueue(1, 1000, null, 0);
mm.Enqueue(3, 1010, null, 0);
pairs = mm.TakePairs(10, now: 100, forced: new[] { (1UL, 2UL) }, hold: new HashSet<ulong> { 1UL });
Check("kihívás: aki a párjára vár (az épp párbajban van), nem kap más ellenfelet", pairs.Count == 0 && mm.Count == 2, string.Join(" ", pairs));
pairs = mm.TakePairs(10, now: 100, forced: new[] { (1UL, 2UL) });
Check("kihívás: ha a párja nincs a szerveren (nincs hold), a szokásos módon párosodik", pairs.Count == 1 && pairs.Contains((1UL, 3UL)), string.Join(" ", pairs));
mm.Enqueue(1, 1000, null, 0);
mm.Enqueue(2, 1000, null, 0);
mm.Enqueue(5, 1000, null, 0);
mm.Enqueue(6, 1000, null, 0);
pairs = mm.TakePairs(1, now: 100, forced: new[] { (5UL, 6UL) });
Check("kihívás: kevés szabad arénánál a kihívó pár kapja az elsőt", pairs.Count == 1 && pairs[0] == (5UL, 6UL) && mm.Count == 2, string.Join(" ", pairs));
pairs = mm.TakePairs(10, now: 100, forced: new[] { (1UL, 1UL), (7UL, 8UL) });
Check("kihívás: hibás (önmaga elleni) vagy nem várakozó pár nem gond, a többiek párosodnak", pairs.Count == 1 && pairs.Contains((1UL, 2UL)), string.Join(" ", pairs));
mm.Clear();

// Visszavágó: aki most végzett, ne a saját ellenfelét kapja vissza rögtön, ha jön más.
mm.Enqueue(1, 1000, lastOpponent: 2, now: 0);
mm.Enqueue(2, 1000, lastOpponent: 1, now: 0);
pairs = mm.TakePairs(10, now: 1000);
Check("csak az előző ellenfél szabad: 4 mp-ig nem párosítja őket újra", pairs.Count == 0 && mm.Count == 2, string.Join(" ", pairs));
mm.Enqueue(3, 1300, lastOpponent: 4, now: 1500);
mm.Enqueue(4, 1350, lastOpponent: 3, now: 1500);
pairs = mm.TakePairs(10, now: 2000);
Check("ha közben más is végez, új ellenfeleket kapnak (1–3 vagy 1–4, 2–4 vagy 2–3), nem visszavágót",
    pairs.Count == 2 && pairs.All(p => !(p.A + p.B == 3 && Math.Min(p.A, p.B) == 1) && !(Math.Min(p.A, p.B) == 3 && Math.Max(p.A, p.B) == 4)), string.Join(" ", pairs));
mm.Clear();
mm.Enqueue(1, 1000, lastOpponent: 2, now: 0);
mm.Enqueue(2, 1000, lastOpponent: 1, now: 0);
pairs = mm.TakePairs(10, now: 4000);
Check("ha senki más nincs, 4 mp után visszavágó (két játékos is folyamatosan játszhat)", pairs.Count == 1, string.Join(" ", pairs));
// 2026-12-04, a tulajdonos: „gyorsabb, gördülékenyebb játékostalálás”: ha senki más nem játszik (nincs, aki közben
// felszabadulhatna), a visszavágó rögtön jön; ha más is játszik, a beállított ideig (alapból 2 mp) vár rá.
mm.Clear();
mm.Enqueue(1, 1000, lastOpponent: 2, now: 0);
mm.Enqueue(2, 1000, lastOpponent: 1, now: 0);
pairs = mm.TakePairs(10, now: 16, othersPlaying: false);
Check("ketten a szerveren (más nem játszik): a visszavágó rögtön, nincs üres várakozás", pairs.Count == 1 && mm.Count == 0, string.Join(" ", pairs));
mm.Enqueue(1, 1000, lastOpponent: 2, now: 0);
mm.Enqueue(2, 1000, lastOpponent: 1, now: 0);
pairs = mm.TakePairs(10, now: 16, othersPlaying: true);
Check("más is játszik: a visszavágó vár (közben más is felszabadulhat)", pairs.Count == 0 && mm.Count == 2, string.Join(" ", pairs));
mm.Clear();
// 2026-12-08, a tulajdonos: „ne menjen 5 mp fölé, sőt jó lenne, ha mindig 1,5–2 mp lenne”.
Check("alapbeállítás (2026-12-08): 1 mp az új ellenfélig, a visszavágó előtt 2 mp, sorozatban 4,5 mp, és senki sem vár 4,5 mp-nél tovább",
    new ArenaConfig().RespawnDelaySeconds == 1f && Matchmaker.MaxWaitMs == 4500 && Matchmaker.PriorityWaitMs == 3000
    && Matchmaker.GapWindow(0) == 100 && Matchmaker.GapWindow(1000) == 200 && Matchmaker.GapWindow(2000) == 300 && new Matchmaker().RematchWait(1) == 2000 && new Matchmaker().RematchWait(2) == 4500
    && new Matchmaker().RematchWait(5) == 4500);

// Egy várakozó: nincs pár.
mm.Clear();
mm.Enqueue(9, 1000, null, 0);
Check("egyedül: nincs pár, vár", mm.TakePairs(10, 99999).Count == 0 && mm.Count == 1);
mm.Enqueue(9, 1111, null, 50);
Check("újra beállva a várakozás kezdete marad", mm.TakePairs(10, 0).Count == 0 && mm.Count == 1);

// A bot csak végső eset (2026-11-10, átnézés): ember emberrel párosul, ha van szabad, a bot ELO-ja (1000) hiába közelebbi.
mm.Clear();
mm.Enqueue(100, 1000, null, 0, bot: true);
mm.Enqueue(1, 1010, null, 10);
mm.Enqueue(2, 1400, null, 20);
pairs = mm.TakePairs(10, 100);
Check("a bot (1000) és két ember (1010, 1400): a két ember együtt, a bot vár", pairs.Count == 1 && pairs[0] is (1, 2) or (2, 1) && mm.Count == 1 && mm.Contains(100), string.Join(" ", pairs));
mm.Enqueue(3, 1005, null, 200);
pairs = mm.TakePairs(10, 300);
Check("ha nincs más ember, a botot kapja", pairs.Count == 1 && pairs[0] is (3, 100) or (100, 3), string.Join(" ", pairs));
mm.Clear();
mm.Enqueue(100, 1000, null, 0, bot: true);
mm.Enqueue(1, 1000, null, 50);
mm.Enqueue(2, 1000, null, 60);
mm.Enqueue(3, 1000, null, 70);
pairs = mm.TakePairs(10, 100);
Check("3 ember és a bot: két ember együtt, a harmadik a bottal (a legrégebben váró bot sem vesz el embert)",
    pairs.Count == 2 && pairs.Count(p => p.A == 100 || p.B == 100) == 1 && pairs.Any(p => p is (1, 2) or (2, 1)), string.Join(" ", pairs));
mm.Clear();

// --- Pontozós párosító (2026-12-05, a tulajdonos: „4-en játszottunk, és folyamatosan csak egy ember ellen dobott össze …
// fair legyen, de mégis egy kicsit váltakozó”) ---------------------------------------------------------------------------
mm.Clear();
var pm = new Matchmaker(rematchWaitMs: 3000);
pm.Enqueue(1, 500, null, 0, recent: new ulong[] { 9, 2 });
pm.Enqueue(2, 500, null, 10, recent: new ulong[] { 8 });
pm.Enqueue(3, 600, null, 20);
pairs = pm.TakePairs(10, 100);
Check("a nemrég (2 párbajjal korábban) kapott ellenfél helyett a kicsit távolabbi, friss ellenfél (1–3, nem 1–2)",
    pairs.Count == 1 && pairs[0] == (1UL, 3UL), string.Join(" ", pairs));
pm.Clear();
pm.Enqueue(1, 500, null, 0, recent: new ulong[] { 2, 2 });
pm.Enqueue(2, 500, null, 0, recent: new ulong[] { 1, 1 });
// 2026-12-15 (a tulajdonos: „négy játékosnál … ugyanaz a két játékos kerül egymás ellen, és a párok egyáltalán nem
// váltakoznak”): harmadszor egymás után csak akkor, ha 20 mp alatt sem szabadult fel senki más (a 4,5 mp-es felső határ itt
// nem érvényes; a tulajdonos döntése).
Check("harmadszor egymás után (más is játszik): 20 mp-ig vár, a 4,5 mp-es felső határ itt nem érvényes (19,9-nél még vár, 20-nál jön)",
    pm.TakePairs(10, 4500).Count == 0 && pm.TakePairs(10, 19_999).Count == 0 && pm.TakePairs(10, 20_000).Count == 1);
pm.Enqueue(1, 500, null, 0, recent: new ulong[] { 2, 2, 2, 2, 2 });
pm.Enqueue(2, 500, null, 0, recent: new ulong[] { 1, 1, 1, 1, 1 });
Check("sokadszor egymás után is legfeljebb 20 mp", pm.TakePairs(10, 19_999).Count == 0 && pm.TakePairs(10, 20_000).Count == 1);
pm.Enqueue(1, 500, null, 0, recent: new ulong[] { 2, 2 });
pm.Enqueue(2, 500, null, 0, recent: new ulong[] { 1, 1 });
pm.Enqueue(3, 500, null, 4000);
pairs = pm.TakePairs(10, 4500, othersPlaying: false);
Check("harmadszor egymás után nem, ha egy harmadik ember szabad (más nem játszik): rögtön vele kap párt",
    pairs.Count == 1 && pairs[0].A + pairs[0].B != 3 && pm.Count == 1, string.Join(" ", pairs));
pm.Clear();
pm.Enqueue(1, 500, null, 0, recent: new ulong[] { 100, 100 });
pm.Enqueue(100, 500, null, 0, bot: true, recent: new ulong[] { 1, 1 });
Check("a bottal játszott sorozatra nem vonatkozik: 4,5 mp után harmadszor is a bot", pm.TakePairs(10, 4500).Count == 1);
pm.Clear();
var firstRematch = new Matchmaker();
firstRematch.Enqueue(1, 500, null, 0, recent: new ulong[] { 2, 3 });
firstRematch.Enqueue(2, 500, null, 0, recent: new ulong[] { 1, 4 });
Check("az első visszavágó (másodszor egymás után) marad: 2 mp után jöhet",
    firstRematch.TakePairs(10, 1999).Count == 0 && firstRematch.TakePairs(10, 2000).Count == 1);
var slow = new Matchmaker(rematchWaitMs: 10_000);
slow.Enqueue(1, 500, null, 0, recent: new ulong[] { 2 });
slow.Enqueue(2, 500, null, 0, recent: new ulong[] { 1 });
Check("túl hosszú alap (10 mp) mellett is legfeljebb 4,5 mp a visszavágó előtt", slow.RematchWait(1) == 4500
    && slow.TakePairs(10, 4499).Count == 0 && slow.TakePairs(10, 4500).Count == 1);
pm.Enqueue(1, 500, null, 0, recent: new ulong[] { 2, 2, 2 });
pm.Enqueue(2, 500, null, 0, recent: new ulong[] { 1, 1, 1 });
Check("ketten a szerveren (más nem játszik): sorozatban is rögtön a visszavágó", pm.TakePairs(10, 16, othersPlaying: false).Count == 1);
// 2026-12-05 (szimulációból): négyen vártak (két pár egyszerre végzett), és a régi pontozás mindkét párt visszavágóra tette.
pm.Clear();
pm.Enqueue(2, 0, null, 0, recent: new ulong[] { 3, 4, 4, 1 });
pm.Enqueue(3, 0, null, 0, recent: new ulong[] { 2, 1, 1, 4 });
pm.Enqueue(1, 0, null, 1000, recent: new ulong[] { 4, 4, 3, 3, 2 });
pm.Enqueue(4, 0, null, 1000, recent: new ulong[] { 1, 1, 2, 2, 3 });
pairs = pm.TakePairs(10, 1000, othersPlaying: false);
Check("ha négyen várnak (két pár egyszerre végzett), cserélnek: egyik pár sem visszavágó", pairs.Count == 2
    && !pairs.Any(p => p is (2, 3) or (3, 2) or (1, 4) or (4, 1)), string.Join(" ", pairs));
// Fair párosítás: nagy ELO-különbségnél pár mp-et vár a közelebbire, ha az épp játszik; utána a legjobb szabadot kapja.
pm.Clear();
pm.Enqueue(1, 1000, null, 0);
pm.Enqueue(2, 100, null, 0);
// ELO 3 (2026-12-08): az ablak a várakozással bővül (100, 1 mp után 200, 2 mp után 300), 3 mp után elsőbbség.
Check("1000 és 100 vár, egy 1050-es épp párbajozik: a 900-as különbségnél legfeljebb 3 mp-ig (az elsőbbségig) várnak rá",
    pm.TakePairs(10, 2999, playingElos: new[] { 1050 }).Count == 0);
Check("3 mp után a legjobb szabad ellenfél jön (senki sem ragad bent)", pm.TakePairs(10, 3000, playingElos: new[] { 1050 }).Count == 1);
pm.Enqueue(1, 1000, null, 0);
pm.Enqueue(2, 700, null, 0);
Check("bővülő ablak: a 300-as különbség 2 mp-ig vár a közelebbire, utána az ablakba fér",
    pm.TakePairs(10, 1999, playingElos: new[] { 1000 }).Count == 0 && pm.TakePairs(10, 2000, playingElos: new[] { 1000 }).Count == 1);
pm.Enqueue(1, 1000, null, 0);
pm.Enqueue(2, 850, null, 0);
Check("bővülő ablak: a 150-es különbség csak 0,5 mp-ig vár", pm.TakePairs(10, 499, playingElos: new[] { 1000 }).Count == 0
    && pm.TakePairs(10, 500, playingElos: new[] { 1000 }).Count == 1);
pm.Enqueue(1, 1000, null, 0);
pm.Enqueue(2, 100, null, 0);
Check("ha a párbajozók egyiküknél sem sokkal közelebbiek (2000), nincs értelme várni: rögtön párosít", pm.TakePairs(10, 10, playingElos: new[] { 2000 }).Count == 1);
pm.Enqueue(1, 1000, null, 0);
pm.Enqueue(2, 100, null, 0);
Check("a kisebb ELO-jú fél szemszögéből is: egy 400-as párbajozóra vár (a 100-as így nem „viszi el” az 1000-est)", pm.TakePairs(10, 10, playingElos: new[] { 400 }).Count == 0);
pm.Clear();
pm.Enqueue(1, 1000, null, 0);
pm.Enqueue(2, 900, null, 0);
Check("kis ELO-különbségnél (100) sem vár", pm.TakePairs(10, 10, playingElos: new[] { 1000 }).Count == 1);
pm.Clear();
// Elsőbbség (2026-12-07, a tulajdonos: „bizonyos esetekben indokolatlanul sokáig tart, mire a játékos megfelelő ellenfelet
// kap”): a régóta váró, eltérő ELO-jú játékost az újonnan érkező nem „ugorja át” azzal, hogy a hozzá közelebbi, épp
// párbajozó játékosra vár. Régen az 1500-as 2 mp-enként érkező új ellenfelet hiába várt (10–14,5 mp a szimulációban).
// 2026-12-08 óta az elsőbbség 3 mp (előtte 5).
var starve = new Matchmaker();
starve.Enqueue(1, 1500, null, 0);
starve.Enqueue(2, 200, null, 3000);
Check("elsőbbség: a 3 mp óta váró 1500-as megkapja az épp érkező 200-ast, bár annak egy 250-es párbajozó közelebbi volna",
    starve.TakePairs(10, 3000, playingElos: new[] { 250 }).Count == 1);
starve.Enqueue(1, 1500, null, 1000);
starve.Enqueue(2, 200, null, 3000);
Check("elsőbbség előtt (2 mp várakozás) a fair-szabály még a közelebbire vár", starve.TakePairs(10, 3000, playingElos: new[] { 250 }).Count == 0);
starve.Clear();
starve.Enqueue(1, 1000, lastOpponent: 2, now: 0);
starve.Enqueue(2, 1000, lastOpponent: 1, now: 0);
Check("visszavágó (ha más is játszik, alapbeállítással): 2 mp-ig vár", starve.TakePairs(10, 1999).Count == 0 && starve.TakePairs(10, 2000).Count == 1);
starve.Enqueue(1, 1000, null, 0, recent: new ulong[] { 2, 2 });
starve.Enqueue(2, 1000, null, 0, recent: new ulong[] { 1, 1 });
Check("sorozatban (harmadszor egymás után) 20 mp-ig vár, tovább nem (2026-12-15 óta; előtte 4,5 mp)",
    starve.TakePairs(10, 4500).Count == 0 && starve.TakePairs(10, 20_000).Count == 1);
// Felső határ (2026-12-08): a 2026-12-07-i naplóban 3–4 játékosnál 9–10,2 mp-es várakozások (a sorozatban megnövelt
// visszavágó-várakozás), és a pályaszavazás után 33 mp.
starve.Clear();
starve.Enqueue(1, 1000, null, 0, recent: new ulong[] { 100, 100, 100 });
starve.Enqueue(100, 0, null, 0, bot: true, recent: new ulong[] { 1, 1, 1 });
Check("3 ember és a bot: aki sorozatban a bottal játszott, 4,5 mp-ig vár emberre, utána a botot kapja",
    starve.TakePairs(10, 4499).Count == 0 && starve.TakePairs(10, 4500).Count == 1);
starve.Enqueue(1, 1300, lastOpponent: 2, now: 0);
starve.Enqueue(2, 0, lastOpponent: 1, now: 4000);
Check("a felső határ a fair-szabályt és a visszavágót együtt is felülírja (a 4,5 mp óta váró 1300-as kapja a frissen érkező 0-st)",
    starve.TakePairs(10, 4500, playingElos: new[] { 1250, 50 }).Count == 1 && starve.Count == 0);
starve.Enqueue(1, 1000, null, 0, recent: new ulong[] { 2, 2 });
starve.Enqueue(2, 1000, null, 0, recent: new ulong[] { 1, 1 });
starve.Enqueue(3, 1000, null, 0);
var capped = starve.TakePairs(10, 4500);
Check("a felső határon is a legjobb szabad jön: ha van friss ellenfél, azt kapja, nem a visszavágót",
    capped.Count == 1 && capped[0].A + capped[0].B != 3 && starve.Count == 1, string.Join(" ", capped));
starve.Clear();
// A pályaszavazás után (a pálya marad) a várakozás újraindul: a szavazás alatt nem volt párosítás.
starve.Enqueue(1, 1000, lastOpponent: 2, now: 0);
starve.Enqueue(2, 1000, lastOpponent: 1, now: 0);
starve.Enqueue(3, 1000, null, 0);
starve.Restart(33_000);
Check("pályaszavazás után: a várakozás újraindul (a szavazás 33 mp-e nem várakozás), a sorrend és a többi adat marad",
    starve.SinceOf(1) == 33_000 && starve.SinceOf(2) == 33_000 && starve.SinceOf(3) == 33_000 && starve.Count == 3
    && starve.TakePairs(10, 33_100).Count == 1 && starve.Count == 1 && starve.Contains(1) == false);
starve.Clear();

// Szimuláció: n játékos, véletlen hosszú (3–15 mp-es) párbajok, 1 mp a következőig (újraéledés; közben a játékos se nem
// párbajozik, se nem vár: ReturningPlayers; gapBlind: a 2026-12-15 előtti plugin, amely ezt az 1 mp-et nem látta); 20 perc. Mennyire forognak a párok,
// mennyi a leghosszabb sorozat ugyanazzal, és mennyit várnak. withBot: egy bot is (mint páratlan létszámnál a szerveren);
// a számok az emberekéi (a bottal játszott párbaj nem visszavágó, és a sorozatot is megszakítja).
(int Distinct, int MaxStreak, double AvgWaitMs, double MaxWaitMs, double AvgGap, int Duels, double RematchRate) Simulate(int n, int seed, Func<int, int>? eloOf = null, bool oldRule = false, bool withBot = false, bool gapBlind = false)
{
    var returning = new ReturningPlayers();
    var back = new Dictionary<ulong, long>();
    const ulong Bot = 999;
    var rng = new Random(seed);
    var sim = oldRule ? new Matchmaker(rematchWaitMs: 2000) : new Matchmaker();
    var recent = new Dictionary<ulong, List<ulong>>();
    var elo = new Dictionary<ulong, int>();
    var ends = new Dictionary<ulong, long>();
    var opponents = new Dictionary<ulong, HashSet<ulong>>();
    var streak = new Dictionary<ulong, int>();
    var maxStreak = 0;
    var waits = new List<long>();
    var gaps = new List<int>();
    var duels = 0;
    var rematches = 0;
    for (var i = 1; i <= n; i++)
    {
        var id = (ulong)i;
        elo[id] = eloOf?.Invoke(i) ?? 0;
        recent[id] = new List<ulong>();
        opponents[id] = new HashSet<ulong>();
        sim.Enqueue(id, elo[id], null, 0, recent: recent[id]);
    }
    if (withBot)
    {
        elo[Bot] = 0;
        recent[Bot] = new List<ulong>();
        sim.Enqueue(Bot, 0, null, 0, bot: true, recent: recent[Bot]);
    }
    for (long now = 0; now < 20 * 60_000; now += 250)
    {
        foreach (var id in ends.Where(e => e.Value <= now).Select(e => e.Key).ToList())
        {
            ends.Remove(id);
            back[id] = now + 1000;
            returning.Add(id, now + 1000);
        }
        foreach (var id in back.Where(e => e.Value <= now).Select(e => e.Key).ToList())
        {
            back.Remove(id);
            returning.Remove(id);
            sim.Enqueue(id, elo[id], null, now, bot: id == Bot, recent: oldRule ? recent[id].Take(1).ToList() : recent[id]);
        }
        var playing = ends.Keys.Where(id => id != Bot).Select(id => elo[id]).ToList();
        var since = sim.Ids.ToDictionary(id => id, id => sim.SinceOf(id) ?? now);
        foreach (var (a, b) in sim.TakePairs(n, now, othersPlaying: ends.Count > 0 || (!gapBlind && returning.Any(now, sim.Contains)), playingElos: oldRule ? null : playing))
        {
            var human = a != Bot && b != Bot;
            if (human)
            {
                duels += 1;
                if (recent[a].Count > 0 && recent[a][0] == b) rematches += 1;
                gaps.Add(Math.Abs(elo[a] - elo[b]));
            }
            if (a != Bot) waits.Add(now - since[a]);
            if (b != Bot) waits.Add(now - since[b]);
            foreach (var (x, y) in new[] { (a, b), (b, a) })
            {
                if (x != Bot)
                {
                    streak[x] = y != Bot && recent[x].Count > 0 && recent[x][0] == y ? streak.GetValueOrDefault(x) + 1 : y != Bot ? 1 : 0;
                    maxStreak = Math.Max(maxStreak, streak[x]);
                    if (y != Bot) opponents[x].Add(y);
                }
                recent[x].Insert(0, y);
                if (recent[x].Count > Matchmaker.RecentDepth) recent[x].RemoveAt(recent[x].Count - 1);
            }
            var end = now + rng.Next(3000, 15001);
            ends[a] = end;
            ends[b] = end;
        }
    }
    return (opponents.Values.Min(o => o.Count), maxStreak, waits.Average(), waits.Max(), gaps.Count > 0 ? gaps.Average() : 0, duels,
        Math.Round((double)rematches / duels, 2));
}

var old4 = Simulate(4, 1, oldRule: true);
var new4 = Simulate(4, 1);
Check("4 játékos (régi szabály): a hiba megismételve – a párbajok többsége visszavágó ugyanazzal", old4.RematchRate > 0.5, old4.ToString());
// 2026-12-08 (a tulajdonos: „ne menjen 5 mp fölé, sőt jó lenne, ha mindig 1,5–2 mp lenne”): az első visszavágó 2 mp után
// jöhet, és senki sem vár 4,5 mp-nél tovább. Ennek ára több visszavágó (4 játékosnál ebben a sorozatban 0,25 → 0,47; a
// régi, 2 mp-es szabállyal 0,64), de a harmadik egymás után ugyanazzal csak 4,5 mp várakozás után jöhet.
Check("4 játékos: mindenki mind a 3 másikkal, kevesebb visszavágó és rövidebb sorozat ugyanazzal, mint a régi szabállyal (0,64; 11)",
    new4.Distinct == 3 && new4.RematchRate < old4.RematchRate - 0.1 && new4.MaxStreak < old4.MaxStreak, $"új: {new4}, régi: {old4}");
// 2026-12-15: harmadszor egymás után nem (ebben a sorozatban 6 → 2, a visszavágók 47 → 37%); a várakozás átlaga nem nő
// (1,78 → 1,73 mp), a leghosszabb a másik párbaj végéig tart (itt 13,3 mp).
Check("4 játékos: legfeljebb kétszer egymás után ugyanazzal, átlagosan 2 mp-nél kevesebb várakozás, senki sem vár 20 mp-nél tovább",
    new4.MaxStreak <= 2 && new4.AvgWaitMs < 2000 && new4.MaxWaitMs <= 20_000, new4.ToString());
// 2026-12-15 este, élesben (4 ember, majd 3 ember és a bot): a párok 82%-a legalább a harmadik volt egymás után ugyanazzal,
// mert a másik párbaj vége utáni 1 mp-ben a párosító senkit sem látott (ReturningPlayers.cs): a két pár sosem keveredett.
var blind4 = Simulate(4, 1, gapBlind: true);
var blind3Bot = Simulate(3, 7, withBot: true, gapBlind: true);
Check("a hiba megismételve: ha az 1 mp-es újraéledést nem látja, 4 játékosnál és 3 ember + botnál is hosszú sorozatok ugyanazzal",
    blind4.MaxStreak > 4 && blind3Bot.MaxStreak > 4, $"4: {blind4}, 3+bot: {blind3Bot}");
Console.WriteLine($"  (szimuláció, 1 mp-es újraéledéssel: 4 játékos {new4}, régen {blind4}; 3 ember + bot {Simulate(3, 7, withBot: true)}, régen {blind3Bot})");
var back = new ReturningPlayers();
back.Add(5, 1000);
Check("visszatérő: az újraéledésig és utána 3 mp-ig számít, aztán nem (ha a visszatérés elmaradna)",
    back.Contains(5, 500) && back.Contains(5, 4000) && !back.Contains(5, 4001) && back.Any(500) && !back.Any(500, id => id == 5) && !back.Any(4001));
back.Remove(5);
Check("visszatérő: a várakozók közé kerülve már nem", !back.Contains(5, 500) && !back.Any(500));
// A !párbaj párja (2026-12-15, a tulajdonos: „elfogadta, mégsem minket rakott össze”): aki a párjára vár, az a párja
// újraéledése alatt sem kap mást (InPlay → hold), utána egymás ellen.
var inv = new Matchmaker();
inv.Enqueue(1, 1000, null, 0);
inv.Enqueue(3, 1000, null, 0);
var held = inv.TakePairs(10, 6000, new[] { ((ulong)1, (ulong)2) }, new HashSet<ulong> { 1 });
inv.Enqueue(2, 1000, null, 6000);
var invPairs = inv.TakePairs(10, 6100, new[] { ((ulong)1, (ulong)2) });
Check("!párbaj: a párjára váró (hold) nem kap mást, és amint a párja visszajön, egymás ellen",
    held.Count == 0 && invPairs.Count >= 1 && invPairs[0] == (1UL, 2UL), $"{held.Count}, {string.Join(",", invPairs)}");

var duo = Simulate(2, 2);
Check("2 játékos: folyamatos visszavágó, várakozás nélkül", duo.AvgWaitMs == 0 && duo.Duels > 50, duo.ToString());
var three = Simulate(3, 3);
Check("3 játékos: mindenki mindkét másikkal, legfeljebb 4-szer egymás után ugyanazzal", three.Distinct == 2 && three.MaxStreak <= 4, three.ToString());
// 3 ember és a bot (páratlan létszám a szerveren): 2026-12-07-én ez volt a leglassabb (9–10,2 mp-es várakozások).
var threeBot = Simulate(3, 7, withBot: true);
Check("3 ember és a bot: mindenki mindkét másikkal, legfeljebb kétszer egymás után ugyanazzal (eddig 5), átlag 2,2 mp alatt, legfeljebb 20 mp",
    threeBot.Distinct == 2 && threeBot.MaxStreak <= 2 && threeBot.AvgWaitMs < 2200 && threeBot.MaxWaitMs <= 20_000, threeBot.ToString());
var fiveBot = Simulate(5, 8, withBot: true);
Check("5 ember és a bot: legalább 3 különböző ellenfél, legfeljebb kétszer egymás után, átlag 2 mp alatt, legfeljebb 20 mp",
    fiveBot.Distinct >= 3 && fiveBot.MaxStreak <= 2 && fiveBot.AvgWaitMs < 2000 && fiveBot.MaxWaitMs <= 20_000, fiveBot.ToString());
var six = Simulate(6, 4);
Check("6 játékos: legalább 4 különböző ellenfél, 40%-nál kevesebb visszavágó, legfeljebb kétszer egymás után (eddig 5), átlag 2 mp alatti várakozás, legfeljebb 20 mp",
    six.Distinct >= 4 && six.RematchRate < 0.4 && six.MaxStreak <= 2 && six.AvgWaitMs < 2000 && six.MaxWaitMs <= 20_000, six.ToString());
var ten = Simulate(10, 5);
Check("10 játékos: legalább 6 különböző ellenfél, 25%-nál kevesebb visszavágó, legfeljebb kétszer egymás után, legfeljebb 20 mp várakozás",
    ten.Distinct >= 6 && ten.RematchRate < 0.25 && ten.MaxStreak <= 2 && ten.MaxWaitMs <= 20_000, ten.ToString());
// ELO-ban szétszórt játékosok: a párok ELO-különbsége kisebb, mint a régi szabállyal (fair), és így is forognak.
var spreadOld = Simulate(10, 6, i => i * 150, oldRule: true);
var spread = Simulate(10, 6, i => i * 150);
// 2026-12-07 (gyorsabb párosítás): a visszavágó előtt 5 helyett 4,5 mp, és aki 5 mp óta vár, elsőbbséget kap. 2026-12-08:
// az első visszavágó 2 mp után, az elsőbbség 3 mp, a fair-várakozás 2 mp, és senki sem vár 4,5 mp-nél tovább; a visszavágók
// aránya így ebben a sorozatban 26% (a régi, 2 mp-es szabállyal is annyi), a párok mégis közelebbiek ELO-ban.
Check("10 játékos 150–1500 ELO-val: kisebb ELO-különbségű párok, mint a régi szabállyal, legfeljebb 30% visszavágó, legfeljebb kétszer egymás után, legfeljebb 20 mp",
    spread.AvgGap < spreadOld.AvgGap * 0.85 && spread.RematchRate <= 0.3 && spread.MaxStreak <= 2 && spread.MaxWaitMs <= 20_000, $"új: {spread}, régi: {spreadOld}");

// Legjobb összpárosítás (ELO 3, 2026-12-08): nem érkezési sorrendben, mohón (a legrégebben váró a hozzá legközelebbit),
// hanem a különbségek négyzetösszege szerint: két kicsit egyenlőtlen pár egy nagyon egyenlőtlen helyett.
var best = new Matchmaker();
best.Enqueue(1, 500, null, 0);
best.Enqueue(2, 520, null, 10);
best.Enqueue(3, 900, null, 20);
best.Enqueue(4, 100, null, 30);
var bestPairs = best.TakePairs(10, 100);
Check("4 várakozó (500, 520, 900, 100): 500–100 és 520–900 (400 és 380), nem 500–520 és 900–100 (20 és 800)",
    bestPairs.Count == 2 && bestPairs.Contains((1UL, 4UL)) && bestPairs.Contains((2UL, 3UL)), string.Join(" ", bestPairs));
best.Enqueue(1, 500, null, 0);
best.Enqueue(2, 510, null, 1900);
best.Enqueue(3, 1500, null, 0);
bestPairs = best.TakePairs(10, 2000);
Check("3 várakozó, elsőbbség előtt: a két közeli (500–510) párt kap, az 1500-as vár egy közelebbire", bestPairs.Count == 1 && bestPairs[0] == (1UL, 2UL)
    && best.Contains(3), string.Join(" ", bestPairs));
best.Clear();
best.Enqueue(1, 500, null, 0);
best.Enqueue(2, 510, null, 1900);
best.Enqueue(3, 1500, null, 0);
bestPairs = best.TakePairs(10, 3000);
Check("3 várakozó, a két régóta váró (3 mp, elsőbbség) egymást kapja, az épp érkezett vár", bestPairs.Count == 1 && bestPairs[0] == (1UL, 3UL),
    string.Join(" ", bestPairs));
best.Clear();
best.Enqueue(1, 0, null, 0);
best.Enqueue(2, 0, null, 10);
best.Enqueue(3, 0, null, 20);
bestPairs = best.TakePairs(10, 100);
Check("egyenlő értékeknél a régebben várók kapnak párt (1–2), az utolsó vár", bestPairs.Count == 1 && bestPairs[0] == (1UL, 2UL), string.Join(" ", bestPairs));
best.Clear();
best.Enqueue(1, 500, null, 0);
best.Enqueue(2, 520, null, 10);
best.Enqueue(3, 900, null, 20);
best.Enqueue(4, 100, null, 30);
bestPairs = best.TakePairs(1, 100);
Check("1 szabad aréna: a legjobb összpárosításból a legrégebben váró párja indul (500–100)", bestPairs.Count == 1 && bestPairs[0] == (1UL, 4UL)
    && best.Count == 2, string.Join(" ", bestPairs));
best.Clear();
best.Enqueue(1, 500, null, 0);
best.Enqueue(2, 520, null, 10);
best.Enqueue(3, 900, null, 20);
best.Enqueue(50, 0, null, 0, bot: true);
bestPairs = best.TakePairs(10, 100);
Check("páratlan létszám a bottal: az emberek egymással (500–520), a botot az kapja, akinek nem jutott ember (900)",
    bestPairs.Count == 2 && bestPairs.Contains((1UL, 2UL)) && bestPairs.Contains((3UL, 50UL)), string.Join(" ", bestPairs));
best.Clear();
var many = new Matchmaker();
for (var i = 1; i <= 16; i++) many.Enqueue((ulong)i, i * 37 % 1000, null, i);
var manyPairs = many.TakePairs(20, 100);
Check("12-nél több várakozó: a régi (mohó) párosítással mindenki párt kap", manyPairs.Count == 8 && many.Count == 0, string.Join(" ", manyPairs));

// --- Saját ütemező (Scheduler.cs, 2026-12-07): a CounterStrikeSharp egyszeri AddTimer-e helyett, mert az sosem engedi el
// az időzítőt (szivárgás). Lefuttatja, aminek eljött az ideje, sorrendben, és utána nem marad benne semmi. ---------------
var sched = new Scheduler();
var schedLog = new List<string>();
sched.At(300, () => schedLog.Add("c"));
sched.At(100, () => schedLog.Add("a"));
sched.At(200, () => schedLog.Add("b"));
Check("ütemező: idő előtt semmi sem fut", sched.RunDue(99) == 0 && schedLog.Count == 0 && sched.Count == 3);
Check("ütemező: az esedékesek az idejük sorrendjében, a későbbi vár", sched.RunDue(250) == 2 && string.Join("", schedLog) == "ab" && sched.Count == 1);
Check("ütemező: a késve hívott futtatás is lefuttatja (nem vész el)", sched.RunDue(10_000) == 1 && string.Join("", schedLog) == "abc" && sched.Count == 0);
schedLog.Clear();
for (var i = 0; i < 5; i++)
{
    var k = i;
    sched.At(500, () => schedLog.Add(k.ToString()));
}
sched.RunDue(500);
Check("ütemező: azonos időre a bejegyzés sorrendjében", string.Join("", schedLog) == "01234");
schedLog.Clear();
sched.At(600, () =>
{
    schedLog.Add("első");
    sched.At(600, () => schedLog.Add("újra"));
});
Check("ütemező: a futás közben 0 késleltetéssel bejegyzett feladat csak a következő képkockán fut (nem akaszt meg)",
    sched.RunDue(600) == 1 && schedLog.SequenceEqual(new[] { "első" }) && sched.RunDue(600) == 1 && schedLog.Last() == "újra");
var schedErrors = 0;
schedLog.Clear();
sched.At(700, () => throw new InvalidOperationException("kamu hiba"));
sched.At(700, () => schedLog.Add("utána"));
Check("ütemező: egy feladat hibája a többit nem állítja meg, a hiba a naplóba megy",
    sched.RunDue(700, _ => schedErrors += 1) == 2 && schedErrors == 1 && schedLog.SequenceEqual(new[] { "utána" }) && sched.Count == 0);
// Terhelés: egy forgalmas este feladatai (percenként ~5 ezer, mint a régi időzítők; itt 200 ezer), 64 képkocka/mp-es
// futtatással: mind lefut, sorrendben, és a végén üres (a CounterStrikeSharp listája ugyanennyitől 200 ezer elemre nőtt volna).
var heavy = new Scheduler();
var heavyRng = new Random(11);
var heavyDue = new long[200_000];
var heavyRan = 0;
var heavyLate = 0L;
var heavyOrdered = true;
var heavyLast = long.MinValue;
long heavyNow = 0;
for (var i = 0; i < heavyDue.Length; i++)
{
    var due = heavyRng.Next(0, 40 * 60_000);
    heavyDue[i] = due;
    heavy.At(due, () =>
    {
        heavyRan += 1;
        if (due < heavyLast) heavyOrdered = false;
        heavyLast = due;
        heavyLate = Math.Max(heavyLate, heavyNow - due);
    });
}
var heavyWatch = System.Diagnostics.Stopwatch.StartNew();
long heavyMaxFrameTicks = 0;
for (heavyNow = 0; heavyNow <= 40 * 60_000 + 16; heavyNow += 16)
{
    var t0 = System.Diagnostics.Stopwatch.GetTimestamp();
    heavy.RunDue(heavyNow);
    heavyMaxFrameTicks = Math.Max(heavyMaxFrameTicks, System.Diagnostics.Stopwatch.GetTimestamp() - t0);
}
heavyWatch.Stop();
Check("ütemező, 200 ezer feladat 40 percen át: mind lefut, időrendben, legfeljebb egy képkockányit (16 ms) késve, és utána üres",
    heavyRan == heavyDue.Length && heavyOrdered && heavyLate < 16 && heavy.Count == 0 && heavy.Ran == heavyDue.Length,
    $"lefutott {heavyRan}, késés {heavyLate} ms, összesen {heavyWatch.ElapsedMilliseconds} ms, leghosszabb képkocka {heavyMaxFrameTicks * 1000.0 / System.Diagnostics.Stopwatch.Frequency:0.00} ms");
Console.WriteLine($"  (ütemező-terhelés: {heavyWatch.ElapsedMilliseconds} ms a 150 ezer képkockára, a leghosszabb {heavyMaxFrameTicks * 1000.0 / System.Diagnostics.Stopwatch.Frequency:0.00} ms)");

// --- Melyik arénába kerül az új pár (ArenaRules.PairArena; a tulajdonos, 2026-12-04: „mindig a legkevesebb aréna …
// vagyis aréna 1”; ketten játszottak, mégis a 2-esben, mert a győztes ott nyert korábban) ---
var arenaNums = new[] { 1, 2, 3, 4 };
var noHolders = new Dictionary<int, ulong>();
Check("üres szerver: aréna 1", ArenaRules.PairArena(arenaNums, Array.Empty<int>(), noHolders, 1, 2) == 1);
Check("a győztes a 2-esben vár, az 1-es üres: az új párbaj az 1-esben (a győztes átkerül)",
    ArenaRules.PairArena(arenaNums, Array.Empty<int>(), new Dictionary<int, ulong> { [2] = 1 }, 1, 2) == 1);
Check("az 1-esben párbaj folyik, a győztes a 3-asban vár: a 2-esbe kerül",
    ArenaRules.PairArena(arenaNums, new[] { 1 }, new Dictionary<int, ulong> { [3] = 7 }, 7, 8) == 2);
Check("más győztes arénájába nem kerül senki (az 1-esben Anna vár, a pár: Béla és Cili)",
    ArenaRules.PairArena(arenaNums, Array.Empty<int>(), new Dictionary<int, ulong> { [1] = 5 }, 6, 7) == 2);
Check("a győztes a saját arénájában marad, ha nincs kisebb szabad",
    ArenaRules.PairArena(arenaNums, new[] { 1, 2 }, new Dictionary<int, ulong> { [3] = 9 }, 9, 10) == 3);
Check("TAB-sorrend: aréna 1 → 999, aréna 2 → 998 (felül az 1-es), aréna nélkül 0; csökkenő aréna = növekvő pont",
    ArenaRules.ScoreboardScore(1) == 999 && ArenaRules.ScoreboardScore(2) == 998 && ArenaRules.ScoreboardScore(0) == 0
    && Enumerable.Range(1, 30).Select(ArenaRules.ScoreboardScore).Zip(Enumerable.Range(2, 30).Select(ArenaRules.ScoreboardScore)).All(p => p.First > p.Second && p.Second > 0));
Check("minden aréna foglalt: nincs aréna", ArenaRules.PairArena(new[] { 1, 2 }, new[] { 1 }, new Dictionary<int, ulong> { [2] = 5 }, 6, 7) == null);

// --- Váltakozó helyszín (ArenaRules.PickArena / PairSlot / PickSpot; 2026-12-06, a tulajdonos: „mindig csak egy helyre
// dobja be az embereket, tudna ez váltakozni”) ---
{
    var rotRng = new Random(7);
    var noUse = new Dictionary<int, long>();
    var noRecent = Array.Empty<int>();
    var sixteen = Enumerable.Range(1, 16).ToArray();
    Check("helyszín: üres szerveren is bármelyik szabad aréna jöhet (nem mindig az 1-es)",
        Enumerable.Range(0, 200).Select(_ => ArenaRules.PickArena(sixteen, Array.Empty<int>(), noHolders, 1, 2, noUse, noRecent, rotRng)).Distinct().Count() >= 3);
    Check("helyszín: folyó párbaj arénájába soha", Enumerable.Range(0, 300).All(_ =>
        ArenaRules.PickArena(arenaNums, new[] { 1, 3 }, noHolders, 1, 2, noUse, noRecent, rotRng) is 2 or 4));
    Check("helyszín: más várakozó győztes arénájába soha, a saját győztesébe igen", Enumerable.Range(0, 300).All(_ =>
        ArenaRules.PickArena(new[] { 1, 2 }, Array.Empty<int>(), new Dictionary<int, ulong> { [1] = 5, [2] = 6 }, 6, 7, noUse, noRecent, rotRng) == 2));
    Check("helyszín: minden foglalt → nincs aréna",
        ArenaRules.PickArena(new[] { 1, 2 }, new[] { 1 }, new Dictionary<int, ulong> { [2] = 5 }, 6, 7, noUse, noRecent, rotRng) == null);
    Check("helyszín: a pár legutóbbi arénái kimaradnak, ha van más", Enumerable.Range(0, 300).All(_ =>
        ArenaRules.PickArena(arenaNums, Array.Empty<int>(), noHolders, 1, 2, noUse, new[] { 1, 2, 3 }, rotRng) == 4));
    Check("helyszín: ha csak a legutóbbi szabad, az jön (senki sem marad aréna nélkül)",
        ArenaRules.PickArena(new[] { 1 }, Array.Empty<int>(), noHolders, 1, 2, noUse, new[] { 1 }, rotRng) == 1);
    Check("helyszín: a legrégebben használtak közül választ (a 3 legrégebbi: 1, 2, 3)", Enumerable.Range(0, 300).All(_ =>
        ArenaRules.PickArena(new[] { 1, 2, 3, 4, 5 }, Array.Empty<int>(), noHolders, 1, 2,
            new Dictionary<int, long> { [1] = 1, [2] = 2, [3] = 3, [4] = 9, [5] = 8 }, noRecent, rotRng) is 1 or 2 or 3));
    Check("kijelzett szám: a legkisebb szabad", ArenaRules.PairSlot(Array.Empty<int>()) == 1 && ArenaRules.PairSlot(new[] { 1, 3 }) == 2
        && ArenaRules.PairSlot(new[] { 2, 3 }) == 1 && ArenaRules.PairSlot(new[] { 1, 2 }) == 3);
    Check("kezdőpont: egy pontnál az az egy; több pontnál sosem ugyanaz, mint legutóbb",
        ArenaRules.PickSpot(1, 0, rotRng) == 0 && ArenaRules.PickSpot(1, null, rotRng) == 0
        && Enumerable.Range(0, 300).All(_ => ArenaRules.PickSpot(3, 1, rotRng) != 1)
        && Enumerable.Range(0, 300).Select(_ => ArenaRules.PickSpot(3, 1, rotRng)).Distinct().Count() == 2
        && Enumerable.Range(0, 300).All(_ => ArenaRules.PickSpot(2, 5, rotRng) is 0 or 1));

    // Kamu játék a plugin könyvelésével (StartDuel/EndDuel/ReleaseHold mása): n játékos, sok párbaj. Sosem kerülhet két
    // pár egy arénába, és várakozó győztes arénájába sem más; a kijelzett számok nem ütközhetnek és 1-től sűrűn számolnak.
    (bool Ok, int Distinct, int SameTwice, int MaxSlot, string Detail) RotationRun(int players, int arenaCount, int duels, int seed)
    {
        var r = new Random(seed);
        var arenas = Enumerable.Range(1, arenaCount).ToArray();
        var holder = new Dictionary<int, ulong>();
        var holderSlot = new Dictionary<ulong, int>();
        var lastUsed = new Dictionary<int, long>();
        var recent = new Dictionary<ulong, List<int>>();
        var activeList = new List<(int Arena, int Slot, ulong A, ulong B, int EndsAt)>();
        var waiting = Enumerable.Range(1, players).Select(i => (ulong)i).ToList();
        long seq = 0;
        int started = 0, sameTwice = 0, maxSlot = 0, t = 0;
        var used = new HashSet<int>();
        var lastArena = new Dictionary<ulong, int>();
        void Release(ulong id)
        {
            foreach (var k in holder.Where(h => h.Value == id).Select(h => h.Key).ToList()) holder.Remove(k);
            holderSlot.Remove(id);
        }
        while (started < duels && t < duels * 100)
        {
            t++;
            // A lejárt párbajok vége: a győztes (véletlen) az arénájában vár.
            foreach (var d in activeList.Where(d => d.EndsAt <= t).ToList())
            {
                activeList.Remove(d);
                var win = r.Next(2) == 0 ? d.A : d.B;
                Release(win);
                holder[d.Arena] = win;
                holderSlot[win] = d.Slot;
                waiting.Add(d.A);
                waiting.Add(d.B);
            }
            // Mint a plugin PairWaiting-je: akik most párt kapnak, azok kijelzett száma felszabadul.
            foreach (var id in waiting.Take(waiting.Count - waiting.Count % 2)) holderSlot.Remove(id);
            while (waiting.Count >= 2)
            {
                var i = r.Next(waiting.Count); var a = waiting[i]; waiting.RemoveAt(i);
                var j = r.Next(waiting.Count); var b = waiting[j]; waiting.RemoveAt(j);
                var n = ArenaRules.PickArena(arenas, activeList.Select(d => d.Arena), holder, a, b, lastUsed,
                    (recent.GetValueOrDefault(a) ?? new()).Concat(recent.GetValueOrDefault(b) ?? new()).ToHashSet(), r);
                var slot = ArenaRules.PairSlot(activeList.Select(d => d.Slot).Concat(holderSlot.Where(h => h.Key != a && h.Key != b).Select(h => h.Value)));
                if (n is not int arena) { waiting.Add(a); waiting.Add(b); break; }
                if (activeList.Any(d => d.Arena == arena)) return (false, 0, 0, 0, $"két pár egy arénában ({arena})");
                if (holder.TryGetValue(arena, out var h) && h != a && h != b) return (false, 0, 0, 0, $"más győztes arénája ({arena})");
                if (activeList.Any(d => d.Slot == slot) || holderSlot.Any(x => x.Key != a && x.Key != b && x.Value == slot))
                    return (false, 0, 0, 0, $"ütköző kijelzett szám ({slot})");
                Release(a);
                Release(b);
                lastUsed[arena] = ++seq;
                foreach (var id in new[] { a, b })
                {
                    if (lastArena.TryGetValue(id, out var prev) && prev == arena) sameTwice++;
                    lastArena[id] = arena;
                    var list = recent.TryGetValue(id, out var l) ? l : recent[id] = new List<int>();
                    list.Remove(arena); list.Insert(0, arena); if (list.Count > 2) list.RemoveRange(2, list.Count - 2);
                }
                used.Add(arena);
                maxSlot = Math.Max(maxSlot, slot);
                activeList.Add((arena, slot, a, b, t + 3 + r.Next(13)));
                started++;
            }
        }
        return (started >= duels, used.Count, sameTwice, maxSlot, $"{started} párbaj");
    }
    var four = RotationRun(4, 16, 400, 1);
    Check("kamu játék, 4 játékos, 16 aréna: nincs ütközés, legalább 12 különböző aréna, sosem ugyanott kétszer egymás után, a szám legfeljebb 2",
        four.Ok && four.Distinct >= 12 && four.SameTwice == 0 && four.MaxSlot <= 2, $"{four.Detail}, {four.Distinct} aréna, {four.SameTwice} ismétlés, max szám {four.MaxSlot}");
    var full = RotationRun(30, 16, 2000, 2);
    Check("kamu játék, 30 játékos, 16 aréna (telt ház): nincs ütközés, mind a 16 aréna használatban, a szám legfeljebb 16",
        full.Ok && full.Distinct == 16 && full.MaxSlot <= 16, $"{full.Detail}, {full.Distinct} aréna, max szám {full.MaxSlot}");
    var tiny = RotationRun(4, 2, 300, 3);
    Check("kamu játék, kevés arénás pálya (2 aréna, 4 játékos): nincs ütközés, a játék megy", tiny.Ok, tiny.Detail);
    var oneArena = RotationRun(2, 1, 100, 4);
    Check("kamu játék, egy arénás pálya (2 játékos): mindig az az egy", oneArena.Ok && oneArena.Distinct == 1, oneArena.Detail);
}

// --- Kés a kézben fegyveres körben (ArenaRules.KnifeGuard; 2026-12-06, a játékosok: „hiába M4-kör van, kés van a kezemben”) ---
{
    // Kamu idővonal, 0,15 mp-enként: mi van a kézben, és milyen kései vannak. A 3. ellenőrzésnél a skinplugin a régi kést (55)
    // újra cseréli (77), és az kerül a kézbe; a plugin visszavált; a 6.-nál a játékos maga veszi elő a kését (77).
    var hand = new (uint Active, bool ActiveKnife, uint Knife)[] { (10, false, 55), (10, false, 55), (77, true, 77), (10, false, 77), (10, false, 77), (77, true, 77), (77, true, 77) };
    var known = new HashSet<uint>();
    var guardSteps = new List<ArenaRules.KnifeGuardStep>();
    foreach (var (active, activeKnife, ownKnife) in hand)
    {
        var step = ArenaRules.KnifeGuard(activeKnife, active, known);
        guardSteps.Add(step);
        if (step == ArenaRules.KnifeGuardStep.Remember) known.Add(ownKnife);
        if (step == ArenaRules.KnifeGuardStep.Stop) break;
    }
    Check("kés-őr: fegyver a kézben → figyel tovább", guardSteps[0] == ArenaRules.KnifeGuardStep.Remember && guardSteps[1] == ArenaRules.KnifeGuardStep.Remember);
    Check("kés-őr: a skinplugin új kése került a kézbe → vissza a fegyverre", guardSteps[2] == ArenaRules.KnifeGuardStep.Switch);
    Check("kés-őr: a játékos maga vette elő a már látott kését → nem bántjuk, vége a figyelésnek",
        guardSteps.Count == 6 && guardSteps[5] == ArenaRules.KnifeGuardStep.Stop);
    Check("kés-őr: születéskor rögtön kés (még semmit sem láttunk) → vissza a fegyverre",
        ArenaRules.KnifeGuard(true, 5, new HashSet<uint>()) == ArenaRules.KnifeGuardStep.Switch);
}

// --- Ki kerül a várakozók közé (ArenaRules.cs) ---
// Az admin !hide-ja (SimpleAdmin css_hide): megöli (a párbaj véget ér), nézőnek (1), majd csapat nélkülire (0) teszi.
const int none = ArenaRules.NoTeam, spec = ArenaRules.Spectator, tTeam = 2, ctTeam = 3;
Check("!hide: nézőnek váltva kikerül a párosításból", ArenaRules.LeavesOnTeamChange(spec));
Check("!hide: csapat nélkülire váltva is kikerül", ArenaRules.LeavesOnTeamChange(none));
Check("!hide: a párbaj vége után (csapat nélkül) nem kerül vissza magától", ArenaRules.Join(none, assignTeam: false) == ArenaJoin.Skip);
Check("néző a párbaj vége után sem kerül vissza magától", ArenaRules.Join(spec, assignTeam: false) == ArenaJoin.Skip);
Check("T↔CT váltás (a párbaj oldala) nem veszi ki a párosításból", !ArenaRules.LeavesOnTeamChange(tTeam) && !ArenaRules.LeavesOnTeamChange(ctTeam));
Check("T-ben vagy CT-ben: a várakozók közé", ArenaRules.Join(tTeam, false) == ArenaJoin.Queue && ArenaRules.Join(ctTeam, false) == ArenaJoin.Queue);
Check("új belépő (még csapat nélkül): csapatot kap és beáll", ArenaRules.AssignOnConnect(none) && ArenaRules.Join(none, true) == ArenaJoin.AssignTeamThenQueue);
Check("új belépő, aki 2 mp-en belül nézőnek ment: nem kap csapatot", !ArenaRules.AssignOnConnect(spec) && ArenaRules.Join(spec, ArenaRules.AssignOnConnect(spec)) == ArenaJoin.Skip);
Check("nézőből maga kér csapatot (jointeam, pl. a !hide vége): beáll", ArenaRules.Join(spec, assignTeam: true) == ArenaJoin.AssignTeamThenQueue);
Check("csak T és CT játszik", ArenaRules.Playing(tTeam) && ArenaRules.Playing(ctTeam) && !ArenaRules.Playing(spec) && !ArenaRules.Playing(none));

// --- A rangok felfedése TAB-ra (RankRevealGate.cs): lenyomáskor és fél mp múlva, nem minden képkockán; 2026-12-04 óta TAB
// nélkül is másodpercenként (előre), hogy hirtelen lenyomáskor ne ugorjanak elő a rangképek ---
// (2026-12-06 óta ez a „régi”, 1-es mód; az alap a 2-es, lent.)
var gate = new RankRevealGate();
const ulong rupa = 76561198272568412, kopy = 76561198151118618;
gate.SetMode(rupa, RankRevealGate.ModeClassic);
gate.SetMode(kopy, RankRevealGate.ModeClassic);
Check("TAB nélkül: az első képkockán megy (előre felfed)", gate.ShouldReveal(rupa, false, 0));
var idleSent = 0;
for (var t = 16; t < 10000; t += 16) if (gate.ShouldReveal(rupa, false, t)) idleSent++;
Check("TAB nélkül 10 mp alatt ~10 üzenet (másodpercenként egy, nem képkockánként)", idleSent is >= 9 and <= 10, idleSent.ToString());
Check("TAB lenyomva: azonnal megy (akkor is, ha az előre felfedés épp most ment)", gate.ShouldReveal(rupa, true, 10001));
var sentWhileHeld = 0;
for (var t = 10017; t < 10501; t += 16) if (gate.ShouldReveal(rupa, true, t)) sentWhileHeld++;
Check("az első fél mp-ben (30 képkocka) nem megy újra", sentWhileHeld == 0, sentWhileHeld.ToString());
Check("fél mp múlva még egyszer", gate.ShouldReveal(rupa, true, 10501));
sentWhileHeld = 0;
for (var t = 10517; t < 20500; t += 16) if (gate.ShouldReveal(rupa, true, t)) sentWhileHeld++;
Check("utána 10 mp-ig nyomva tartva sem (régen ~600 üzenet)", sentWhileHeld == 0, sentWhileHeld.ToString());
Check("elengedve: rögtön újra az előre felfedés (a következő lenyomásra)", gate.ShouldReveal(rupa, false, 20516));
Check("utána egy mp-ig nem", !gate.ShouldReveal(rupa, false, 21000) && gate.ShouldReveal(rupa, false, 21516));
Check("hirtelen lenyomás az előre felfedés után: megint azonnal", gate.ShouldReveal(rupa, true, 21600));
Check("két játékos egymástól függetlenül", gate.ShouldReveal(kopy, true, 21600) && !gate.ShouldReveal(rupa, true, 21616));
gate.Forget(kopy);
gate.SetMode(kopy, RankRevealGate.ModeClassic);
Check("kilépés után újra belépve: lenyomáskor megy", gate.ShouldReveal(kopy, true, 30000));
var defaultGate = new RankRevealGate();
Check("alap (2026-12-06 este): csak játék közben – lenyomáskor és menüben nem megy", defaultGate.ModeOf(rupa) == RankRevealGate.ModeWhilePlaying
    && defaultGate.ShouldReveal(rupa, false, 0) && !defaultGate.ShouldReveal(rupa, true, 600) && !defaultGate.ShouldReveal(rupa, false, 1200, playing: false));
// A bot és a rang nélküli játékos rangja (CS2HUN.cs, ScoreboardRankFor): sosem kap rangképet (2026-12-04, a tulajdonos:
// „sokszor a botra is akar adni rangot”).
Check("rangkép: botnak soha; ELO nélkül nincs; ELO-val a rang (1–18)", ScoreboardRanks.For(isBot: true, tier: 5) == (0, 0)
    && ScoreboardRanks.For(isBot: false, tier: null) == (0, 0) && ScoreboardRanks.For(isBot: false, tier: 5) == (6, 10)
    && ScoreboardRanks.For(isBot: false, tier: 17) == (18, 10) && ScoreboardRanks.For(isBot: false, tier: 0) == (1, 10));

// --- Egy párbaj fegyverei (ArenaLoadout.cs): mindkét játékosnak ugyanaz; csak népszerű fegyverek (a tulajdonos, 2026-11-08) ---
// 2026-11-09: a Rifle körökben nincs Deagle, új Pistol kör (USP-S, Desert Eagle, Glock-18), a Deagle-kör önálló marad.
var rounds = ArenaConfig.DefaultRounds();
ArenaRoundConfig R(string name) => rounds.First(r => r.Name == name);
ArenaRoundConfig P(string weapon) => rounds.Single(r => r.Category == "pistol" && r.TSecondary == weapon);
var rng = new Random(2026);
// 2026-11-10: egységes nevek (SSG 08, Desert Eagle), a Desert Eagle-, kés- és Zeus-kör az EGYÉB KÖRÖK között kapcsolható.
// 2026-12-04: kevesebb Zeus-kör, új R8 Revolver-kör (a tulajdonos kérése). 2026-12-09: Zeus-kör nincs („nem kell zeus mostantól”).
Check("körök: AK-47, M4A1-S, M4A4, AWP, SSG 08, 3 Pistol, Desert Eagle, Kés, R8 Revolver (Zeus nincs)",
    rounds.Select(r => r.Name).SequenceEqual(new[] { "AK-47", "M4A1-S", "M4A4", "AWP", "SSG 08", "Pisztoly", "Pisztoly", "Pisztoly", "Desert Eagle", "Kés", "R8 Revolver" })
    && rounds.All(r => !ArenaWeapons.IsZeusRound(r)));
var allowed = new HashSet<string> { "", "weapon_ak47", "weapon_m4a1_silencer", "weapon_m4a1", "weapon_awp", "weapon_ssg08", "weapon_usp_silencer", "weapon_deagle", "weapon_glock", "weapon_revolver" };
var picks = Enumerable.Range(0, 30000).Select(_ => ArenaLoadouts.PickRound(rounds, rng)).ToList();
var loadouts = picks.Select(r => ArenaLoadouts.Pick(r, 0, 0, rng)).ToList();
Check("csak a kért fegyverek (AK-47, M4A1-S, M4A4, AWP, SSG 08, USP-S, Deagle, Glock-18, R8, kés; Zeus nem)", loadouts.All(l => allowed.Contains(l.Primary) && allowed.Contains(l.Secondary)));
double Share(Func<ArenaRoundConfig, bool> which) => picks.Count(which) / 30000.0;
double Cat(string c) => Share(r => r.Category == c);
Check("gyakoriság: Rifle ~72%, Pistol ~11%, Desert Eagle-kör ~9%, kés ~5%, R8 Revolver ~3%",
    Cat("rifle") is > 0.70 and < 0.745 && Cat("pistol") is > 0.095 and < 0.127 && Share(r => r.Name == "Desert Eagle") is > 0.08 and < 0.106
    && Share(r => r.Name == "Kés") is > 0.038 and < 0.055 && Share(r => r.Name == "R8 Revolver") is > 0.022 and < 0.034,
    $"rifle:{Cat("rifle"):P1} pistol:{Cat("pistol"):P1} deagle:{Share(r => r.Name == "Desert Eagle"):P1} r8:{Share(r => r.Name == "R8 Revolver"):P1}");
Check("a Deagle összesen ugyanannyiszor jön, mint eddig (~13%: Deagle-kör + Pistol-Deagle)",
    loadouts.Count(l => l.Secondary == "weapon_deagle") / 30000.0 is > 0.115 and < 0.145);
Check("Rifle körben nincs Deagle (se más pisztoly): csak a rifle", new[] { "AK-47", "M4A1-S", "M4A4", "AWP", "SSG 08" }
    .All(n => ArenaLoadouts.Pick(R(n), 0, 0, rng) is { Secondary: "" } l && l.Primary == R(n).T));
Check("M4A1-S és M4A4 külön kör (külön kapcsolható)", ArenaLoadouts.Pick(R("M4A1-S"), 0, 0, rng).Primary == "weapon_m4a1_silencer"
    && ArenaLoadouts.Pick(R("M4A4"), 0, 0, rng).Primary == "weapon_m4a1");
Check("Pistol kör: csak a pisztoly (USP-S, Desert Eagle, Glock-18), elsődleges nélkül", new[] { "weapon_usp_silencer", "weapon_deagle", "weapon_glock" }
    .All(w => ArenaLoadouts.Pick(P(w), 0, 0, rng) is { Primary: "" } l && l.Secondary == w));
// 2026-12-05, a tulajdonos: „A pisztoly körökben ne legyen pajzs, tehát egy fejlövés legyen elég”.
Check("Pistol kör: nincs páncél és sisak (egy fejlövés is öl); a többi körben marad", rounds.Where(r => r.Category == "pistol").All(r => !r.Armor && !r.Helmet)
    && rounds.Count(r => r.Category == "pistol") == 3 && rounds.Where(r => r.Category != "pistol").All(r => r.Armor && r.Helmet));
Check("Desert Eagle-kör: csak Desert Eagle; saját kulcsa van (a Pistol kör Desert Eagle-jétől külön kapcsolható)",
    ArenaLoadouts.Pick(R("Desert Eagle"), 0, 0, rng) is { Primary: "", Secondary: "weapon_deagle" }
    && R("Desert Eagle").Category == "egyeb" && ArenaWeapons.PrefKey(R("Desert Eagle")) == "round_deagle"
    && ArenaWeapons.PrefKey(P("weapon_deagle")) == "weapon_deagle");
Check("késkör: se elsődleges, se pisztoly (csak a kés)", ArenaLoadouts.Pick(R("Kés"), 0, 0, rng) is { Primary: "", Secondary: "" });
// Egy régi szerveroldali kör-lista Zeus-köre sem jön (2026-12-09).
var oldList = new List<ArenaRoundConfig>(rounds) { new() { Name = "Zeus", Category = "egyeb", Key = "round_zeus", T = "weapon_taser", Ct = "weapon_taser", TSecondary = "", CtSecondary = "", Weight = 50, Knife = false } };
Check("régi kör-lista Zeus-körrel: a Zeus-kör se a sorsolásban, se a menüben",
    Enumerable.Range(0, 5000).All(_ => !ArenaWeapons.IsZeusRound(ArenaLoadouts.PickRound(oldList, r => true, rng)))
    && ArenaWeapons.Categories(oldList).All(c => !c.Weapons.Contains("round_zeus"))
    && ArenaWeapons.IsZeusRound(oldList[^1]) && ArenaWeapons.IsZeus(31, "weapon_taser") && !ArenaWeapons.IsZeus(1, "weapon_deagle"));
Check("R8 Revolver-kör: csak R8, késsel; saját kulcsa van (round_revolver), a lőfegyver-ellenőrzés ismeri (64)",
    ArenaLoadouts.Pick(R("R8 Revolver"), 0, 0, rng) is { Primary: "", Secondary: "weapon_revolver", Knife: true } r8
    && R("R8 Revolver").Category == "egyeb" && ArenaWeapons.PrefKey(R("R8 Revolver")) == "round_revolver"
    && ArenaWeapons.AllowedGuns(r8) is { } r8Guns && r8Guns.SetEquals(new[] { 64 }));
Check("nevek: AK-47, M4A1-S, M4A4, SSG 08, Desert Eagle, USP-S, Glock-18, Zeus, R8 Revolver; késkörben üres (a kör neve: Kés)",
    ArenaLoadouts.WeaponName(new("weapon_ak47", "", ArenaSpecial.None)) == "AK-47"
    && ArenaLoadouts.WeaponName(new("weapon_m4a1_silencer", "", ArenaSpecial.None)) == "M4A1-S"
    && ArenaLoadouts.WeaponName(new("weapon_m4a1", "", ArenaSpecial.None)) == "M4A4"
    && ArenaLoadouts.WeaponName(new("weapon_ssg08", "", ArenaSpecial.None)) == "SSG 08"
    && ArenaLoadouts.WeaponName(new("", "weapon_deagle", ArenaSpecial.None)) == "Desert Eagle"
    && ArenaLoadouts.WeaponName(new("", "weapon_usp_silencer", ArenaSpecial.None)) == "USP-S"
    && ArenaLoadouts.WeaponName(new("", "weapon_glock", ArenaSpecial.None)) == "Glock-18"
    && ArenaLoadouts.WeaponName(new("weapon_taser", "", ArenaSpecial.None)) == "Zeus"
    && ArenaLoadouts.WeaponName(new("", "weapon_revolver", ArenaSpecial.None)) == "R8 Revolver"
    && ArenaLoadouts.WeaponName(new("", "", ArenaSpecial.None)) == "");
Check("0 súly kimarad, ha mind 0: egyenlő eséllyel", Enumerable.Range(0, 200).All(_ => ArenaLoadouts.PickRound(new List<ArenaRoundConfig>
    { new() { Name = "a", Weight = 0 }, new() { Name = "b", Weight = 3 } }, rng).Name == "b")
    && Enumerable.Range(0, 200).Select(_ => ArenaLoadouts.PickRound(new List<ArenaRoundConfig> { new() { Name = "a", Weight = 0 }, new() { Name = "b", Weight = 0 } }, rng).Name).Distinct().Count() == 2);

// --- Fegyverválasztó (!guns, ArenaWeapons.cs): kategóriák, mentés, a két játékos közös választása (2026-11-09) ---
var cats = ArenaWeapons.Categories(rounds);
Check("menü: RIFLE (AK-47, M4A1-S, M4A4, AWP, SSG 08), PISTOL (USP-S, Desert Eagle, Glock-18), EGYÉB KÖRÖK (Desert Eagle-, kés-, R8 Revolver-kör)",
    cats.Select(c => c.Id).SequenceEqual(new[] { "rifle", "pistol", "egyeb" })
    && cats[0].Weapons.Select(ArenaWeapons.MenuName).SequenceEqual(new[] { "AK-47", "M4A1-S", "M4A4", "AWP", "SSG 08" })
    && cats[1].Weapons.Select(ArenaWeapons.MenuName).SequenceEqual(new[] { "USP-S", "Desert Eagle", "Glock-18" })
    && cats[2].Weapons.SequenceEqual(new[] { "round_deagle", "round_knife", "round_revolver" }),
    string.Join(" | ", cats.Select(c => $"{c.Id}: {string.Join(", ", c.Weapons)}")));
Check("bővíthető: egy új kör új kategóriát és fegyvert hoz a menübe", ArenaWeapons.Categories(new List<ArenaRoundConfig>(rounds)
    { new() { Name = "SMG", Category = "smg", T = "weapon_mp9", Ct = "weapon_mp9", TSecondary = "", CtSecondary = "", Weight = 5 } })
    .Any(c => c.Id == "smg" && c.Weapons.SequenceEqual(new[] { "weapon_mp9" })));
Check("0 súlyú kör fegyvere nincs a menüben", !ArenaWeapons.Categories(rounds.Select(r => r.T == "weapon_ak47"
    ? new ArenaRoundConfig { Name = r.Name, Category = r.Category, T = r.T, Ct = r.Ct, TSecondary = "", CtSecondary = "", Weight = 0 } : r).ToList())[0].Weapons.Contains("weapon_ak47"));
const ulong Anna = 76561198000000001, Bela = 76561198000000002;
var prefs = new WeaponPrefs();
Check("alapból minden fegyver be (új játékos, nincs bejegyzés)", cats.SelectMany(c => c.Weapons).All(w => prefs.Enabled(Anna, w)) && prefs.Players == 0);
Check("egy fegyver kikapcsolása: csak annál a játékosnál, csak az a fegyver", prefs.Set(Anna, "weapon_m4a1", false)
    && !prefs.Enabled(Anna, "weapon_m4a1") && prefs.Enabled(Anna, "weapon_ak47") && prefs.Enabled(Bela, "weapon_m4a1"));
Check("ugyanaz újra: nincs változás (nincs fölösleges mentés)", !prefs.Set(Anna, "weapon_m4a1", false));
Check("összes ki egy kategóriában: a másik kategória érintetlen", prefs.SetAll(Anna, cats[1].Weapons, false)
    && prefs.EnabledCount(Anna, cats[1].Weapons) == 0 && prefs.EnabledCount(Anna, cats[0].Weapons) == 4);
Check("összes be: újra mind", prefs.SetAll(Anna, cats[1].Weapons, true) && prefs.EnabledCount(Anna, cats[1].Weapons) == 3);
var json = prefs.ToJson();
var loaded = WeaponPrefs.FromJson(json);
Check("mentés és visszatöltés (újracsatlakozás, újraindítás): ugyanaz", !loaded.Enabled(Anna, "weapon_m4a1") && loaded.Enabled(Anna, "weapon_ak47")
    && loaded.Enabled(Bela, "weapon_m4a1") && loaded.Players == 1 && json.Contains("76561198000000001"), json);
Check("alapértelmezés: a játékos bejegyzése törlődik, minden be", loaded.Reset(Anna) && loaded.Players == 0 && loaded.Enabled(Anna, "weapon_m4a1"));
Check("mindent visszakapcsolva sincs bejegyzés", prefs.Set(Anna, "weapon_m4a1", true) && prefs.Players == 0);
Check("hibás fájlrész kimarad, a jó megmarad", WeaponPrefs.FromJson("{\"x\": [\"weapon_ak47\"], \"76561198000000002\": [\"weapon_awp\", 5, \"rossz\"], \"76561198000000003\": \"nem lista\"}")
    is { Players: 1 } bad && !bad.Enabled(Bela, "weapon_awp") && bad.Enabled(Bela, "weapon_ak47"));

// A két játékos választása a sorsolásban.
List<ArenaRoundConfig> Duels(WeaponPrefs p, int n = 20000) =>
    Enumerable.Range(0, n).Select(_ => ArenaLoadouts.PickRound(rounds, r => p.Enabled(Anna, ArenaWeapons.PrefKey(r)) && p.Enabled(Bela, ArenaWeapons.PrefKey(r)), rng)).ToList();
var onlyAwp = new WeaponPrefs();
onlyAwp.SetAll(Anna, cats[0].Weapons.Where(w => w != "weapon_awp"), false);
var awpDuels = Duels(onlyAwp);
Check("Anna a Rifle-ben csak AWP-t hagyott: Rifle körben mindig AWP, mindkettejüknek",
    awpDuels.Where(r => r.Category == "rifle").All(r => r.T == "weapon_awp" && r.Ct == "weapon_awp") && awpDuels.Any(r => r.T == "weapon_awp"));
var rifleShare = awpDuels.Count(r => r.Category == "rifle") / 20000.0;
Check("a Rifle kör esélye ettől nem változik (~72%)", rifleShare is > 0.70 and < 0.745, rifleShare.ToString("P1"));
Check("Annánál a többi kategória (Pistol, Desert Eagle, kés, R8) marad", awpDuels.Any(r => r.Category == "pistol") && awpDuels.Any(r => r.Name == "Desert Eagle"));
var noCommon = new WeaponPrefs();
noCommon.SetAll(Anna, cats[0].Weapons.Where(w => w != "weapon_ak47"), false);
noCommon.SetAll(Bela, cats[0].Weapons.Where(w => w != "weapon_awp"), false);
var noCommonDuels = Duels(noCommon);
Check("Anna csak AK-47, Béla csak AWP: nincs közös rifle, így nincs Rifle kör (Pistol, Deagle, kés, R8 jön)",
    noCommonDuels.All(r => r.Category != "rifle") && noCommonDuels.Any(r => r.Category == "pistol"));
var glock = new WeaponPrefs();
glock.SetAll(Anna, cats[1].Weapons.Where(w => w != "weapon_glock"), false);
glock.SetAll(Bela, cats[1].Weapons.Where(w => w != "weapon_glock"), false);
Check("mindketten csak Glock-18: Pistol körben mindig Glock-18", Duels(glock).Where(r => r.Category == "pistol").All(r => r.TSecondary == "weapon_glock"));
var nothing = new WeaponPrefs();
foreach (var c in cats.Where(c => c.Id != "egyeb")) { nothing.SetAll(Anna, c.Weapons, false); }
var nothingDuels = Duels(nothing, 3000);
Check("Anna minden Rifle és Pistol fegyvert kikapcsolt: csak Desert Eagle-, kés- és R8 Revolver-kör", nothingDuels.All(r => r.Category == "egyeb")
    && nothingDuels.Select(r => r.Name).Distinct().OrderBy(x => x).SequenceEqual(new[] { "Desert Eagle", "Kés", "R8 Revolver" }));
// EGYÉB KÖRÖK (2026-11-10, a tulajdonos: „a Deagle- és késkör is kikapcsolható legyen”).
var noKnifeRound = new WeaponPrefs();
noKnifeRound.Set(Anna, "round_knife", false);
var noKnifeDuels = Duels(noKnifeRound, 30000);
double DuelShare(List<ArenaRoundConfig> d, Func<ArenaRoundConfig, bool> which) => d.Count(which) / (double)d.Count;
Check("Anna a késkört kikapcsolta: soha nincs késkör, a többi kör esélye arányosan nő (Rifle ~76%, R8 ~3%)",
    noKnifeDuels.All(r => r.Name != "Kés") && DuelShare(noKnifeDuels, r => r.Category == "rifle") is > 0.74 and < 0.775
    && DuelShare(noKnifeDuels, r => r.Name == "R8 Revolver") is > 0.022 and < 0.037,
    $"rifle:{DuelShare(noKnifeDuels, r => r.Category == "rifle"):P1} r8:{DuelShare(noKnifeDuels, r => r.Name == "R8 Revolver"):P1}");
Check("Béla a késkört nem kapcsolta ki, de Annával nem kap késkört (közös választás)", noKnifeDuels.All(r => r.Name != "Kés"));
var noDeagleRound = new WeaponPrefs();
noDeagleRound.Set(Bela, "round_deagle", false);
var noDeagleDuels = Duels(noDeagleRound, 20000);
Check("a Desert Eagle-kör kikapcsolva: nincs Desert Eagle-kör, de a Pistol körben a Desert Eagle megmarad",
    noDeagleDuels.All(r => r.Name != "Desert Eagle") && noDeagleDuels.Any(r => r.Category == "pistol" && r.TSecondary == "weapon_deagle"));
var noKnife = new WeaponPrefs();
noKnife.SetAll(Anna, cats[2].Weapons, false);
Check("az összes egyéb kör ki: csak Rifle és Pistol", Duels(noKnife, 5000).All(r => r.Category is "rifle" or "pistol"));
var allOff = new WeaponPrefs();
foreach (var c in cats) { allOff.SetAll(Anna, c.Weapons, false); }
var allOffDuels = Duels(allOff, 3000);
Check("Anna mindent kikapcsolt: hiba nélkül a választás nélküli sorsolás (bármelyik kör)", allOffDuels.Select(r => r.Name).Distinct().Count() >= 8);
Check("mentés: az egyéb kör kulcsa is visszatöltődik; a hibás kulcs kimarad",
    WeaponPrefs.FromJson("{\"76561198000000001\": [\"round_revolver\", \"Rossz Kulcs!\", \"round_knife\"]}") is { } egyeb
    && !egyeb.Enabled(Anna, "round_revolver") && !egyeb.Enabled(Anna, "round_knife") && egyeb.Enabled(Anna, "round_deagle")
    && WeaponPrefs.FromJson("{\"76561198000000001\": [\"Rossz Kulcs!\", \"x\"]}").Players == 0);

// --- !guns felújítás (2026-12-09, a tulajdonos: „ha kikapcsolnak adott köröket … tényleg ne dobjon be olyan köröket”) ---
RoundChoice Choose(WeaponPrefs p) => ArenaLoadouts.ChooseRound(rounds, r => p.Enabled(Anna, ArenaWeapons.PrefKey(r)), r => p.Enabled(Bela, ArenaWeapons.PrefKey(r)), rng);
bool AnnaOk(WeaponPrefs p, ArenaRoundConfig r) => p.Enabled(Anna, ArenaWeapons.PrefKey(r));
bool BelaOk(WeaponPrefs p, ArenaRoundConfig r) => p.Enabled(Bela, ArenaWeapons.PrefKey(r));
// Anna csak AK-47-et, Béla csak AWP-t hagyott bent (minden mást kikapcsoltak): nincs közös kör.
var disjoint = new WeaponPrefs();
foreach (var c in cats) { disjoint.SetAll(Anna, c.Weapons, false); disjoint.SetAll(Bela, c.Weapons, false); }
disjoint.Set(Anna, "weapon_ak47", true);
disjoint.Set(Bela, "weapon_awp", true);
var disjointChoices = Enumerable.Range(0, 4000).Select(_ => Choose(disjoint)).ToList();
Check("nincs közös kör (Anna csak AK, Béla csak AWP): soha más, mint AK-47 vagy AWP (régen bármi, a kikapcsoltak is)",
    disjointChoices.All(c => c.Round.Name is "AK-47" or "AWP"), string.Join(",", disjointChoices.Select(c => c.Round.Name).Distinct()));
Check("nincs közös kör: a kör mindig annak a választása, akiről a jelzés szól (AK = Anna, AWP = Béla), kb. fele-fele",
    disjointChoices.All(c => (c.Round.Name == "AK-47" && c.Agreement == RoundAgreement.OnlyA) || (c.Round.Name == "AWP" && c.Agreement == RoundAgreement.OnlyB))
    && disjointChoices.Count(c => c.Agreement == RoundAgreement.OnlyA) / 4000.0 is > 0.45 and < 0.55);
Check("nincs közös kör: a párosító ezt látja (AnyCommon hamis)", !ArenaLoadouts.AnyCommon(rounds, r => AnnaOk(disjoint, r), r => BelaOk(disjoint, r)));
// A gyakori panasz: Anna kikapcsolta az SSG 08-at, Béla csak SSG 08-at és R8-at hagyott; közös: az R8.
var noSsg = new WeaponPrefs();
noSsg.Set(Anna, "weapon_ssg08", false);
foreach (var c in cats) { noSsg.SetAll(Bela, c.Weapons, false); }
noSsg.Set(Bela, "weapon_ssg08", true);
noSsg.Set(Bela, "round_revolver", true);
var noSsgChoices = Enumerable.Range(0, 3000).Select(_ => Choose(noSsg)).ToList();
Check("van közös kör (R8): mindig az jön, közös választásként – a kikapcsolt SSG 08 soha",
    noSsgChoices.All(c => c.Round.Name == "R8 Revolver" && c.Agreement == RoundAgreement.Both));
// Véletlenszerű választások: közös kör esetén sosem jön olyan, amit valamelyikük kikapcsolt; közös nélkül sosem olyan, amit
// mindketten kikapcsoltak, és mindig annak a választása, akit a jelzés mond.
var fuzz = new Random(909);
var fuzzBad = 0;
var fuzzCommon = 0;
var allKeys = cats.SelectMany(c => c.Weapons).ToList();
for (var t = 0; t < 3000; t++)
{
    var p = new WeaponPrefs();
    foreach (var key in allKeys)
    {
        if (fuzz.NextDouble() < 0.6) p.Set(Anna, key, false);
        if (fuzz.NextDouble() < 0.6) p.Set(Bela, key, false);
    }
    var choice = Choose(p);
    var r = choice.Round;
    var common = ArenaLoadouts.AnyCommon(rounds, x => AnnaOk(p, x), x => BelaOk(p, x));
    if (common) fuzzCommon++;
    var ok = choice.Agreement switch
    {
        RoundAgreement.Both => common && AnnaOk(p, r) && BelaOk(p, r),
        RoundAgreement.OnlyA => !common && AnnaOk(p, r),
        RoundAgreement.OnlyB => !common && BelaOk(p, r),
        _ => !rounds.Any(x => AnnaOk(p, x)) && !rounds.Any(x => BelaOk(p, x)),
    };
    if (!ok || ArenaWeapons.IsZeusRound(r)) fuzzBad++;
}
Check("véletlen !guns-beállítások (3000): sosem jön olyan kör, amit a választás nem enged", fuzzBad == 0 && fuzzCommon is > 100 and < 2900,
    $"hibás: {fuzzBad}, közös körrel: {fuzzCommon}");
// A párosító: akinek nincs közös köre, azt nem teszi össze, ha van más szabad ellenfél.
{
    var pm2 = new Matchmaker();
    pm2.Enqueue(1, 1000, null, now: 0);
    pm2.Enqueue(2, 1000, null, now: 0);
    pm2.Enqueue(3, 1050, null, now: 0);
    pm2.Enqueue(4, 1050, null, now: 0);
    // 1 és 2 nem fér össze (pl. csak AK / csak AWP), 3 és 4 sem; keresztben igen.
    bool Fits(ulong x, ulong y) => !((x, y) is (1, 2) or (2, 1) or (3, 4) or (4, 3));
    var cp = pm2.TakePairs(10, 100, compatible: Fits);
    Check("párosító: a közös kör nélküli párt kerüli (1–3 és 2–4, nem 1–2 és 3–4)",
        cp.Count == 2 && cp.All(x => Fits(x.A, x.B)), string.Join(" ", cp));
    var pm3 = new Matchmaker();
    pm3.Enqueue(1, 1000, null, now: 0);
    pm3.Enqueue(2, 1000, null, now: 0);
    Check("párosító: ha nincs más, a közös kör nélküli pár is összekerül (nem vár feleslegesen)",
        pm3.TakePairs(10, 100, othersPlaying: false, compatible: (_, _) => false).Count == 1);
}
var onlyCategorized = rounds.Where(r => r.Category != "").ToList();
Check("ha semmi sem jöhetne (csak kategóriás körök, minden kikapcsolva): hiba nélkül egy kör a választás nélkül",
    Enumerable.Range(0, 200).All(_ => ArenaLoadouts.PickRound(onlyCategorized, r => false, rng) is { } r && onlyCategorized.Contains(r)));

// Szerveroldali ellenőrzés: a párbaj fegyverén kívüli lőfegyver nem maradhat a játékosnál.
Check("lőfegyver-azonosítók: AK-47, M4A1-S, USP-S lőfegyver; kés, gránát, Zeus nem",
    ArenaWeapons.IsGun(7) && ArenaWeapons.IsGun(60) && ArenaWeapons.IsGun(61) && !ArenaWeapons.IsGun(42) && !ArenaWeapons.IsGun(59)
    && !ArenaWeapons.IsGun(500) && !ArenaWeapons.IsGun(44) && !ArenaWeapons.IsGun(31));
Check("engedélyezett: AK-körben csak az AK-47 (a Deagle nem)", ArenaWeapons.AllowedGuns(new("weapon_ak47", "", ArenaSpecial.None)) is { Count: 1 } akGuns && akGuns.Contains(7) && !akGuns.Contains(1));
Check("engedélyezett: M4A1-S-körben az M4A1-S, nem az M4A4", ArenaWeapons.AllowedGuns(new("weapon_m4a1_silencer", "", ArenaSpecial.None)) is { } m4s && m4s.Contains(60) && !m4s.Contains(16));
Check("engedélyezett: USP-S-körben csak az USP-S (a P2000 nem)", ArenaWeapons.AllowedGuns(new("", "weapon_usp_silencer", ArenaSpecial.None)) is { } usp && usp.SetEquals(new[] { 61 }));
Check("késkörben egy lőfegyver sem", ArenaWeapons.AllowedGuns(new("", "", ArenaSpecial.None)) is { Count: 0 });
Check("ismeretlen fegyvernév: az ellenőrzés kimarad (a saját fegyverét nem vesszük el)", ArenaWeapons.AllowedGuns(new("weapon_valami", "", ArenaSpecial.None)) == null);

// --- Különleges kör: noscope csak mesterlövész-fegyvernél, csak fejlövés csak lőfegyveres körben; ritkán ---
Check("noscope 100%-kal: AWP- és SSG 08-körben mindig", Enumerable.Range(0, 50).All(_ => ArenaLoadouts.Pick(R("AWP"), 1, 0, rng).Special == ArenaSpecial.NoScope
    && ArenaLoadouts.Pick(R("SSG 08"), 1, 0, rng).Special == ArenaSpecial.NoScope));
Check("noscope 100%-kal sem puskánál, Deagle-nél", Enumerable.Range(0, 200).All(_ => ArenaLoadouts.Pick(R("AK-47"), 1, 0, rng).Special != ArenaSpecial.NoScope
    && ArenaLoadouts.Pick(R("Desert Eagle"), 1, 0, rng).Special != ArenaSpecial.NoScope));
Check("0 eséllyel nincs különleges kör", Enumerable.Range(0, 200).All(_ => ArenaLoadouts.Pick(R("AWP"), 0, 0, rng).Special == ArenaSpecial.None
    && ArenaLoadouts.Pick(R("AK-47"), 0, 0, rng).Special == ArenaSpecial.None));
Check("csak fejlövés 100%-kal: rifle-nél, Deagle-nél és pisztolynál mindig", Enumerable.Range(0, 50).All(_ => ArenaLoadouts.Pick(R("AK-47"), 0, 1, rng).Special == ArenaSpecial.HeadshotOnly
    && ArenaLoadouts.Pick(R("Desert Eagle"), 0, 1, rng).Special == ArenaSpecial.HeadshotOnly && ArenaLoadouts.Pick(P("weapon_glock"), 0, 1, rng).Special == ArenaSpecial.HeadshotOnly));
Check("csak fejlövés 100%-kal sem késkörben", Enumerable.Range(0, 50).All(_ => ArenaLoadouts.Pick(R("Kés"), 0, 1, rng).Special == ArenaSpecial.None));
var defaults = new ArenaConfig();
var awpSpecials = Enumerable.Range(0, 10000).Select(_ => ArenaLoadouts.Pick(R("AWP"), defaults.NoScopeChance, defaults.HeadshotOnlyChance, rng).Special).ToList();
var noScopeShare = awpSpecials.Count(s => s == ArenaSpecial.NoScope) / 10000.0;
Check("alapbeállítással az AWP-párbajok ~20%-a noscope (ritkán)", noScopeShare is > 0.17 and < 0.23, noScopeShare.ToString("P1"));
var rifleSpecials = Enumerable.Range(0, 10000).Select(_ => ArenaLoadouts.Pick(R("AK-47"), defaults.NoScopeChance, defaults.HeadshotOnlyChance, rng).Special).ToList();
var headshotShare = rifleSpecials.Count(s => s == ArenaSpecial.HeadshotOnly) / 10000.0;
Check("alapbeállítással a puska-párbajok ~7%-a csak fejlövés", headshotShare is > 0.05 and < 0.09, headshotShare.ToString("P1"));
Check("hibás esély (2, -1): 0 és 1 közé vágva", ArenaLoadouts.Pick(R("AWP"), 2, -1, rng).Special == ArenaSpecial.NoScope
    && ArenaLoadouts.Pick(R("AK-47"), -1, -1, rng).Special == ArenaSpecial.None);
Check("a régi foltok törlése párbajonként alapból be (ClearDecals)", defaults.ClearDecals);

// --- Admin és VIP kiemelése (PlayerRoles.cs) ---
Check("Discord-tulajdonos: TULAJ", PlayerRoles.Resolve("tulajdonos", false, false, false) == PlayerRole.Owner);
Check("Discord-admin (FőAdmin, Admin, Próbaidős): ADMIN, akkor is, ha VIP-rangja is van", new[] { "foadmin", "admin", "probaidos" }.All(r => PlayerRoles.Resolve(r, false, false, true) == PlayerRole.Admin));
Check("admins.json-tulajdonos (@css/root): TULAJ", PlayerRoles.Resolve(null, true, true, false) == PlayerRole.Owner);
Check("SimpleAdmin-admin (@css/generic): ADMIN", PlayerRoles.Resolve(null, false, true, false) == PlayerRole.Admin);
Check("VIP-rangú, nem admin: VIP", PlayerRoles.Resolve(null, false, false, true) == PlayerRole.Vip);
Check("se admin, se VIP: nincs kiemelés", PlayerRoles.Resolve(null, false, false, false) == PlayerRole.None);

// --- !ws: a kézben lévő fegyver skinjei (SkinCatalog.cs, a WeaponPaints skins_hu.json-jának alakjában) ---
var skinJson = """
[
  { "weapon_defindex": 7, "weapon_name": "weapon_ak47", "paint": 0, "paint_name": "AK-47 | Alap" },
  { "weapon_defindex": 7, "weapon_name": "weapon_ak47", "paint": 180, "image": "x", "paint_name": "AK-47 | Tűzkígyó" },
  { "weapon_defindex": 7, "weapon_name": "weapon_ak47", "paint": "282", "paint_name": "AK-47 | Redline" },
  { "weapon_defindex": 7, "weapon_name": "weapon_ak47", "paint": 180, "paint_name": "AK-47 | Tűzkígyó (másodszor)" },
  { "weapon_defindex": 9, "weapon_name": "weapon_awp", "paint": 344, "paint_name": "AWP | Dragon Lore" },
  { "weapon_defindex": 507, "weapon_name": "weapon_knife_karambit", "paint": 38, "paint_name": "★ Karambit | Fade" },
  { "weapon_defindex": 61, "weapon_name": "weapon_usp_silencer", "paint": 0, "paint_name": "" },
  { "weapon_name": "hibás sor" }
]
""";
var catalog = SkinCatalog.Parse(skinJson);
Check("skinlista: a hibás, üres és 0-s (gyári) sorok kimaradnak", catalog.Count == 5 && catalog.All(s => s.Paint > 0), catalog.Count.ToString());
var ak = SkinCatalog.ForWeapon(catalog, 7);
Check("AK-47 a kézben: csak az AK skinjei, egy festék egyszer, a fájl sorrendjében", ak.Select(s => s.Paint).SequenceEqual(new[] { 180, 282 }), string.Join(",", ak.Select(s => s.Paint)));
Check("a menü címe a fegyver neve (AK-47), a sorokban csak a skin neve", SkinCatalog.WeaponTitle(ak) == "AK-47" && SkinCatalog.ShortName(ak[0].PaintName) == "Tűzkígyó");
var knife = SkinCatalog.ForWeapon(catalog, 507);
Check("kés a kézben: a kés típusának (Karambit) skinjei", knife.Count == 1 && SkinCatalog.WeaponTitle(knife) == "★ Karambit" && SkinCatalog.ShortName(knife[0].PaintName) == "Fade");
Check("fegyver, amihez nincs skin: üres lista (a játékos a !skins-t kapja)", SkinCatalog.ForWeapon(catalog, 31).Count == 0);
Check("nem tömb vagy üres fájl: üres lista", SkinCatalog.Parse("{}").Count == 0 && SkinCatalog.Parse("[]").Count == 0);

// --- A párbaj kártyája középen (ArenaBanner.cs; a tulajdonos, 2026-11-09: „Aréna 1 – AWP, Ellenfél: Matyi … ne tűnjön el
// gyorsan … az egyedi köröket még jobban emeld ki … egyedi kör a kés- és a Zeus-kör is”) ---
var card = new DuelCard("ARÉNA 1", "AWP", "Ellenfél:", "Matyi", "1042 ELO");
var normal = ArenaBanner.Frames(card, DuelKind.Normal, null, 8);
Check("kártya: minden kockán „A R É N A · 1”, „AWP” és „Ellenfél: Matyi · 1042 ELO”", normal.All(f => f.Html.Contains("A R É N A · 1") && f.Html.Contains("AWP")
    && f.Html.Contains("Ellenfél:") && f.Html.Contains("Matyi") && f.Html.Contains("1042 ELO")), normal[0].Html);
Check("kártya: 8 mp-ig kint marad (másodpercenként újraküldve, a kockák között nincs rés)", normal[^1].AtMs is >= 7000 and < 8000
    && normal.Zip(normal.Skip(1)).All(p => p.Second.AtMs - p.First.AtMs <= p.First.Seconds * 1000));
Check("kártya: az első kocka azonnal, utána időrendben", normal[0].AtMs == 0 && normal.Zip(normal.Skip(1)).All(p => p.Second.AtMs > p.First.AtMs));
Check("kártya: nincs a sor szélére tett jel (a „»» … ««” új sorba tört)", normal.Concat(ArenaBanner.Frames(card, DuelKind.NoScope,
    new SpecialText("NOSCOPE KÖR"), 8)).All(f => !f.Html.Contains('»') && !f.Html.Contains('«')));
var noscope = ArenaBanner.Frames(card, DuelKind.NoScope, new SpecialText("NOSCOPE KÖR"), 8);
// 2026-12-05, a tulajdonos: „elég csak annyi, hogy NOSCOPE KÖR, ELLENFÉL Matyi Silver II · 1042 ELO … nem kell a fölösleges írás”.
Check("különleges kör: üres első sor (sáv nélkül), a kör neve, alatta az ellenfél sora; nincs „KÜLÖNLEGES KÖR” fejléc, aréna és fegyver", noscope.All(f => f.Html.StartsWith(ArenaBanner.Lead + "<font class='stratum-medium-condensed'><font class='fontSize-xxl'") && !f.Html.Contains("▬")
    && f.Html.Contains("<b>NOSCOPE KÖR</b></font></font><br>") && f.Html.Contains("Ellenfél:") && f.Html.Contains("Matyi") && f.Html.Contains("1042 ELO")
    && !f.Html.Contains("K Ü L Ö N") && !f.Html.Contains("ARÉNA") && !f.Html.Contains("AWP")), noscope[^1].Html);
// 2026-11-10, a tulajdonos: „A távcső nem nyílik – csípőből lőj! … meg az ehhez hasonló szövegeket töröld, felesleges”.
Check("különleges kör: nincs magyarázó mondat (üres sor, a kör neve, az ellenfél és egy üres sor: 4 sor)", noscope.All(f => !f.Html.Contains("csípőből")
    && System.Text.RegularExpressions.Regex.Matches(f.Html, "<br>").Count == 3));
// 2026-12-05, a tulajdonos: „1-2 másodperccel hamarabb tűnjenek el” (eddig 4 és 6 mp), aznap később: „1 másodperccel
// rövidüljön a megjelenésük” (3 és 4 helyett 2 és 3).
Check("a kártya alapból 2 mp-ig kint (különleges körnél 3)", new ArenaConfig().InfoSeconds == 2
    && ArenaBanner.EndMs(ArenaBanner.Frames(card, DuelKind.Normal, null, new ArenaConfig().InfoSeconds)) == 2000
    && ArenaBanner.EndMs(ArenaBanner.Frames(card, DuelKind.Knife, new SpecialText("KÉSKÖR"), new ArenaConfig().InfoSeconds)) is >= 3000 and <= 3500);
// 2026-11-10 (a tulajdonos videója): a doboz ne váltson méretet; a kockák minden képkockán újraküldve (CenterShow.cs).
static string Sizes(string html) => string.Join(",", System.Text.RegularExpressions.Regex.Matches(html, "fontSize-[a-z]+").Select(m => m.Value));
Check("különleges kör: fehér villanás, utána lüktet (két árnyalat); a betűméret (a doboz mérete) végig ugyanaz",
    noscope[0].Html.Contains("#FFFFFF'><b>NOSCOPE") && noscope[3].Html.Contains("#FFFFFF'><b>NOSCOPE") && noscope.All(f => f.Html.Contains("fontSize-xxl"))
    && noscope.Skip(5).Select(f => f.Html).Distinct().Count() == 2 && noscope.Select(f => Sizes(f.Html)).Distinct().Count() == 1);
Check("sima kártya: a betűméret végig ugyanaz", normal.Select(f => Sizes(f.Html)).Distinct().Count() == 1);
// 2026-12-05, a tulajdonos: „1v1 párbaj, vedd ki a párbaj kártyából is”.
// 2026-12-05, a tulajdonos: „vegyük ki felülről azt a kicsi vízszintes vonalat … maradjon ugyanilyen a mérete”, és „valamivel
// lehetnek nagyobbak”: az első sor üres és kis betűs (a doboz ugyanakkora), az aréna és a fegyver fontSize-xl.
// 2026-12-05 később (a tulajdonos képei: „túl nagy a kocka, és ahhoz képest kicsi a szöveg”): az aréna a kis betűs első
// sorban (betűnként), alatta a fegyver nagyban (fontSize-xxl, a CS2 körvégi feliratának betűjével), alatta az ellenfél.
Check("sima kártya: fölül kicsiben az aréna, alatta nagyban a fegyver, alatta az ellenfél, végül egy üres sor (4 sor)",
    normal.All(f => f.Html.StartsWith("<font class='fontSize-s' color='#9AA0A6'>A R É N A · 1</font><br><font class='stratum-medium-condensed'><font class='fontSize-xxl'")
        && !f.Html.Contains("▬") && !f.Html.Contains("1V1") && !f.Html.Contains("1 V 1")
        && System.Text.RegularExpressions.Regex.Matches(f.Html, "<br>").Count == 3 && f.Html.Contains("<b>AWP</b></font></font><br>")
        && f.Html.IndexOf("AWP") < f.Html.IndexOf("Ellenfél:") && f.Html.Contains("Matyi") && f.Html.EndsWith(ArenaBanner.Tail)), normal[1].Html);
Check("kocka az időben: azonnal az első, 150 ms-tól a borostyán fegyvernév, a végén az utolsó", ArenaBanner.FrameAt(normal, 0) == normal[0].Html
    && ArenaBanner.FrameAt(normal, 149) == normal[0].Html && ArenaBanner.FrameAt(normal, 150) == normal[1].Html
    && ArenaBanner.FrameAt(normal, 7999) == normal[^1].Html && ArenaBanner.FrameAt(new List<BannerFrame>(), 5) == "");
Check("kint marad: sima kártya 8 mp, különleges kör kb. 9 mp", ArenaBanner.EndMs(normal) == 8000
    && ArenaBanner.EndMs(noscope) is >= 9000 and <= 9500 && ArenaBanner.EndMs(new List<BannerFrame>()) == 0,
    $"{ArenaBanner.EndMs(normal)} {ArenaBanner.EndMs(noscope)}");
// 2026-12-05 óta 1 mp-cel (eddig 2-vel) tovább kint, mint a sima kártya.
Check("különleges kör: 1 mp-cel tovább kint (9 mp)", noscope[^1].AtMs is >= 8000 and < 9000);
var (noscopeColor, _) = ArenaBanner.Colors(DuelKind.NoScope);
var colors = new[] { DuelKind.NoScope, DuelKind.HeadshotOnly, DuelKind.Knife, DuelKind.Revolver }.Select(k => ArenaBanner.Colors(k).Accent).ToList();
Check("különleges körök saját színnel (noscope, fejlövés, kés, R8 mind más)", colors.Distinct().Count() == 4 && noscope.Skip(5).All(f => f.Html.Contains(noscopeColor) || f.Html.Contains(ArenaBanner.Colors(DuelKind.NoScope).Light)));
var longTitle = ArenaBanner.Frames(card, DuelKind.HeadshotOnly, new SpecialText("CSAK FEJLÖVÉS"), 8);
Check("hosszabb név (CSAK FEJLÖVÉS) egy fokkal kisebb, hogy ne törjön", longTitle.All(f => f.Html.Contains("fontSize-xl' color") && !f.Html.Contains("fontSize-xxl")));
Check("a fő sor mérete: 12 betűig fontSize-xxl (40 px), fölötte fontSize-xl (32 px)", ArenaBanner.TitleSize("REVOLVER-KÖR") == "fontSize-xxl"
    && ArenaBanner.TitleSize("Desert Eagle") == "fontSize-xxl" && ArenaBanner.TitleSize("AWP") == "fontSize-xxl" && ArenaBanner.TitleSize("CSAK FEJLÖVÉS") == "fontSize-xl");
Check("egyedi kör: noscope, csak fejlövés, kés és R8 Revolver (az R8 fejlövés-körben fejlövés-kör); a többi sima",
    ArenaBanner.KindOf(new("weapon_awp", "", ArenaSpecial.NoScope)) == DuelKind.NoScope
    && ArenaBanner.KindOf(new("weapon_ak47", "", ArenaSpecial.HeadshotOnly)) == DuelKind.HeadshotOnly
    && ArenaBanner.KindOf(ArenaLoadouts.Pick(R("Kés"), 0, 0, rng)) == DuelKind.Knife
    && ArenaBanner.KindOf(ArenaLoadouts.Pick(R("R8 Revolver"), 0, 0, rng)) == DuelKind.Revolver
    && ArenaBanner.KindOf(new("", "weapon_revolver", ArenaSpecial.HeadshotOnly)) == DuelKind.HeadshotOnly
    && ArenaBanner.KindOf(ArenaLoadouts.Pick(R("AWP"), 0, 0, rng)) == DuelKind.Normal
    && ArenaBanner.KindOf(ArenaLoadouts.Pick(R("Desert Eagle"), 0, 0, rng)) == DuelKind.Normal);
Check("bot ellen nincs ELO a kártyán, csak „· BOT”", ArenaBanner.Frames(new DuelCard("ARÉNA 1", "AWP", "ELLENFÉL", "Orin", "BOT"), DuelKind.Normal, null, 8)
    .All(f => f.Html.Contains("·  BOT") && !f.Html.Contains("ELO")));
// 2026-12-04, a tulajdonos képe: „középen ezek a dolgok nézhetnének ki jobban, komolyabban, kicsit élesebben, profibban”.
var proCard = ArenaBanner.Frames(new DuelCard("ARÉNA 2", "M4A1-S", "ELLENFÉL", "Kovács Bence", "120 ELO"), DuelKind.Normal, null, 4);
// 2026-12-05, a tulajdonos: „Ellenfél Matyi, elég csak utána az ELO … a rang nem kell, felesleges … ARÉNA 2 · AK47, ELLENFÉL
// Kovács Bence · 120 ELO”.
Check("kártya: félkövér fegyver, az ellenfél félkövér fehér, utána csak az ELO (rang nélkül, zárójel nélkül)",
    proCard.All(f => f.Html.Contains("<b>M4A1-S</b>") && f.Html.Contains("#FFFFFF'><b>Kovács Bence</b></font></font><font class='fontSize-sm' color='#9AA0A6'>  ·  120 ELO</font>")
        && !f.Html.Contains("Silver") && !f.Html.Contains("Gold") && !f.Html.Contains("(")), proCard[^1].Html);
Check("a játékosnévben a < > nem töri meg a HTML-t, a hosszú név levágva", ArenaBanner.Safe("<b>Rupa</b>") == "‹b›Rupa‹/b›"
    && ArenaBanner.Safe(new string('x', 40)).Length == ArenaBanner.MaxNameLength && ArenaBanner.Safe(new string('x', 40)).EndsWith('…'));
// 2026-12-05 később: az ellenfél sora egy sorban marad (a felirat 12 px, a név 20 px, az ELO 16 px, a név legfeljebb 14 betű).
// Aznap később (a tulajdonos: „az ELLENFÉL feliratot csak akkor írja kicsibe, ha hosszú a név”): rövid sor rendes méretben.
var shortCard = ArenaBanner.Frames(new DuelCard("ARÉNA 1", "AK-47", "ELLENFÉL", "Doc", "BOT"), DuelKind.Normal, null, 2)[^1].Html;
var midCard = ArenaBanner.Frames(new DuelCard("ARÉNA 1", "AK-47", "ELLENFÉL", "Kopy™", "82 ELO"), DuelKind.Normal, null, 2)[^1].Html;
Check("az ellenfél sora: rövid névnél rendes méret (ELLENFÉL fontSize-m, név fontSize-l, ELO fontSize-m)",
    shortCard.Contains("<font class='fontSize-m' color='#9AA0A6'>ELLENFÉL  </font><font class='stratum-medium-condensed'><font class='fontSize-l'")
    && shortCard.Contains("<font class='fontSize-m' color='#9AA0A6'>  ·  BOT</font>") && midCard.Contains("<font class='fontSize-m' color='#9AA0A6'>ELLENFÉL  </font>"), shortCard);
Check("az ellenfél sora: hosszú névnél kisebb (Kovács Bence · 120 ELO: név fontSize-ml); a leghosszabb is elfér; név legfeljebb 14 betű",
    proCard[^1].Html.Contains("<font class='fontSize-sm' color='#9AA0A6'>ELLENFÉL  </font><font class='stratum-medium-condensed'><font class='fontSize-ml'")
    && ArenaBanner.OpponentSizes("ELLENFÉL", "Szabó Kriszti…", "1042 ELO") == ("fontSize-s", "fontSize-ml", "fontSize-sm")
    && ArenaBanner.TextWidth("ELLENFÉL  ", 12, 0.5) + ArenaBanner.TextWidth("Szabó Kriszti…", 20, 0.38) + ArenaBanner.TextWidth("  ·  1042 ELO", 16, 0.5) <= ArenaBanner.LineWidth + 2
    && ArenaBanner.MaxNameLength == 14 && ArenaBanner.Safe("Szabó Krisztián") == "Szabó Kriszti…", proCard[^1].Html);

// --- Kés: 2026-12-09 óta (nincs Zeus-kör) minden alapkörben van ---
Check("minden körben van kés", rounds.All(r => ArenaLoadouts.Pick(r, 0, 0, rng).Knife));
Check("kés felismerése: alap kések, választott kések, a nevük alapján is; gránát és Zeus nem",
    ArenaWeapons.IsKnife(42, "weapon_knife") && ArenaWeapons.IsKnife(59, "weapon_knife_t") && ArenaWeapons.IsKnife(507, "weapon_knife")
    && ArenaWeapons.IsKnife(0, "weapon_bayonet") && !ArenaWeapons.IsKnife(44, "weapon_hegrenade") && !ArenaWeapons.IsKnife(31, "weapon_taser"));

// --- Tétlen játékos (DuelWatch.cs, ArenaIdle.cs; a tulajdonos kérése, 2026-11-10) ---
var pose = new IdlePose(0, 100, 200, 0, 0, 90);
Check("tétlenség: állva, egy helyben nézve nem mozdult", !pose.Moved(pose with { At = 30000 }, 24, 3)
    && !pose.Moved(pose with { X = 110, Yaw = 91.5f }, 24, 3));
Check("tétlenség: lépés (24 egység) vagy fordulás (3°) már mozdulat", pose.Moved(pose with { X = 125 }, 24, 3)
    && pose.Moved(pose with { Yaw = 94 }, 24, 3) && pose.Moved(pose with { Pitch = -5 }, 24, 3) && pose.Moved(pose with { Z = -30 }, 24, 3));
Check("szögkülönbség körbefordulva: 359° és 1° között 2°, 350° és 10° között 20°", Math.Abs(IdlePose.AngleDiff(359, 1) - 2) < 0.001
    && Math.Abs(IdlePose.AngleDiff(350, 10) - 20) < 0.001 && Math.Abs(IdlePose.AngleDiff(-179, 179) - 2) < 0.001
    && !new IdlePose(0, 0, 0, 0, 0, 359).Moved(new IdlePose(1, 0, 0, 0, 0, 1), 24, 3));
var arenaDefaults = new ArenaConfig();
Check("alapbeállítás: 30 mp tétlenség után szünet, a sérült kilépése feladás", arenaDefaults.AfkSeconds == 30 && arenaDefaults.ForfeitCounts);
// AFK-vereség (ELO 2, 2026-12-07; Azu panasza: „pár mp AFK −60 ELO”): az előző párbajában is végig tétlen, és ebben is 1 mp-e áll.
Check("AFK: az első tétlen párbaj még számít (nem hozott tétlen időt)", !IdleRules.IsAfk(0, 5000) && !IdleRules.IsAfk(0, 29_000));
Check("AFK: az előzőben is végig tétlen, és most 1 mp-e áll → nem számít; 1 mp alatt még igen",
    IdleRules.IsAfk(2500, 1000) && IdleRules.IsAfk(1, 8000) && !IdleRules.IsAfk(2500, 999) && !IdleRules.IsAfk(2500, 0));
{
    // Egy gép elől felállt játékos: párbajonként 3 mp-en belül megölik (a tétlen ideje gyűlik), 30 mp-nél szünetre kerül.
    long carried = 0;
    var counted = 0;
    var unrated = 0;
    while (carried < arenaDefaults.AfkSeconds * 1000L)
    {
        if (IdleRules.IsAfk(carried, 2500)) unrated += 1;
        else counted += 1;
        carried += 2500;
    }
    Check("AFK: a gép elől felállt játékos a szünetig 12 párbajból csak az elsőt veszíti el (régen mind a 12-t, kb. −60 ELO)",
        counted == 1 && unrated == 11, $"{counted} számít, {unrated} nem");
}

// --- Bot páratlan létszámnál (BotFiller.cs; 2026-11-10: pályaváltás után nem jött vissza a bot, a tulajdonos egyedül várt) ---
var filler = new BotFiller();
Check("bot: egy ember, bot_quota 0 → beállítja 1-re; páros létszámnál vissza 0-ra", filler.Decide(1, 0, 0, 0) == (BotAction.SetQuota, 1)
    && filler.Decide(2, 1, 1, 0) == (BotAction.SetQuota, 0) && filler.Decide(0, 0, 0, 0) == (BotAction.None, 0));
Check("bot: ha a bot bent van, nincs teendő", filler.Decide(1, 1, 1, 0) == (BotAction.None, 1));
var missing = new BotFiller();
var steps = new List<BotAction>
{
    missing.Decide(1, 1, 0, 0).Action,       // a bot_quota már 1 (a megjegyzett érték), de bot nincs: figyelni kezd
    missing.Decide(1, 1, 0, 9_000).Action,   // még vár
    missing.Decide(1, 1, 0, 10_000).Action,  // 10 mp: 1. próba (0 → 1)
    missing.Decide(1, 0, 0, 10_250).Action,  // a következő negyedmásodperc: vissza 1-re
    missing.Decide(1, 1, 0, 20_000).Action,  // vár (20 mp a következő próbáig)
    missing.Decide(1, 1, 0, 30_000).Action,  // 2. próba
    missing.Decide(1, 0, 0, 30_250).Action,
    missing.Decide(1, 1, 0, 50_000).Action,  // 3. próba: bot_add_t
};
Check("bot: pályaváltás után nem jön → 10 mp múlva újra beállítja, kétszer, utána bot_add_t", steps.SequenceEqual(new[]
    { BotAction.None, BotAction.None, BotAction.Toggle, BotAction.SetQuota, BotAction.None, BotAction.Toggle, BotAction.SetQuota, BotAction.AddBot }),
    string.Join(",", steps));
Check("bot: ha a bot belép, a próbák nullázódnak", missing.Decide(1, 1, 1, 51_000).Action == BotAction.None && missing.Attempts == 0
    && missing.Decide(1, 1, 0, 52_000).Action == BotAction.None && missing.Decide(1, 1, 0, 61_999).Action == BotAction.None
    && missing.Decide(1, 1, 0, 62_000).Action == BotAction.Toggle);
var mapChange = new BotFiller();
mapChange.Decide(1, 1, 0, 0);
mapChange.Reset();
Check("bot: pályaváltáskor (Reset, bot_quota 0) a következő döntés újra 1-re állít", mapChange.Decide(1, 0, 0, 100) == (BotAction.SetQuota, 1));

// --- Bot nélküli pálya (BotMaps.cs; 2026-11-10, a tulajdonos döntése: automatikus pályaváltás) ---
var voteMaps = BotMaps.ParseMapList("// a telepítő írja\nam_blackline:3070000001\nam_anubis_p:3242420753\n\nam_pro_wf:3306398735\nrossz sor\nnincs_id:\nforgottenyard_arenas:3070000004\n");
Check("pályalista: a „név:azonosító” sorok, a megjegyzés és a hibás sor kimarad", voteMaps.Count == 4
    && voteMaps[0] == new VoteMap("am_blackline", "3070000001") && voteMaps[1].Id == "3242420753");
var botMaps = new BotMaps();
Check("rossz pálya: megjegyzi; ugyanaz újra nem változás", botMaps.MarkBad("am_anubis_p") && !botMaps.MarkBad("am_anubis_p") && botMaps.IsBad("am_anubis_p"));
Check("jó pálya: megjegyzi; a rosszból jó lesz, ha mégis jön bot", botMaps.MarkGood("am_blackline") && botMaps.MarkBad("am_pro_wf")
    && botMaps.MarkGood("am_pro_wf") && !botMaps.IsBad("am_pro_wf") && botMaps.IsGood("am_pro_wf") && botMaps.MarkBad("am_pro_wf"));
var targets = Enumerable.Range(0, 200).Select(_ => botMaps.PickTarget(voteMaps, "am_anubis_p", rng)?.Name).Distinct().ToList();
Check("váltás: csak jó pályára, ha van (nem a mostanira, nem rosszra)", targets.SequenceEqual(new[] { "am_blackline" }), string.Join(",", targets));
var fresh = new BotMaps();
fresh.MarkBad("am_anubis_p");
var unknown = Enumerable.Range(0, 300).Select(_ => fresh.PickTarget(voteMaps, "am_anubis_p", rng)?.Name).Distinct().OrderBy(x => x).ToList();
Check("váltás: ha még nincs ismert jó pálya, bármelyik nem rossz (a mostanit kivéve)", unknown.SequenceEqual(new[] { "am_blackline", "am_pro_wf", "forgottenyard_arenas" }), string.Join(",", unknown));
var allBad = new BotMaps();
foreach (var m in voteMaps) allBad.MarkBad(m.Name);
Check("váltás: ha minden pálya rossz, vagy üres a lista, nincs hová (marad, és a chat szól)", allBad.PickTarget(voteMaps, "x", rng) == null
    && new BotMaps().PickTarget(new List<VoteMap>(), "x", rng) == null);
var reloaded = BotMaps.FromJson(botMaps.ToJson());
Check("mentés és visszatöltés: a jó és a rossz pályák megmaradnak", reloaded.IsGood("am_blackline") && reloaded.IsBad("am_anubis_p") && reloaded.IsBad("am_pro_wf")
    && !reloaded.IsGood("am_pro_wf"), botMaps.ToJson());
Check("hibás fájl: üres lista (a plugin újra megtanulja)", !BotMaps.FromJson("{nem json").IsBad("am_anubis_p")
    && !BotMaps.FromJson("[]").IsBad("am_anubis_p") && BotMaps.FromJson("{\"bad\": [\"am_x\", 5]}").IsBad("am_x"));
Check("alapbeállítás: 10 mp múlva vált", new ArenaConfig().NoBotSwitchSeconds == 10);

// --- Téli-karácsonyi hangulat (SeasonCalendar, a weboldallal azonos napok) ---------------------------------------------
Check("szezon: nov. 15. – jan. 6. (magyar idő), előtte és utána nincs",
    !SeasonCalendar.IsXmas(new DateTime(2026, 11, 14)) && SeasonCalendar.IsXmas(new DateTime(2026, 11, 15)) && SeasonCalendar.IsXmas(new DateTime(2026, 11, 30))
    && SeasonCalendar.IsXmas(new DateTime(2026, 12, 1)) && SeasonCalendar.IsXmas(new DateTime(2026, 12, 24))
    && SeasonCalendar.IsXmas(new DateTime(2027, 1, 6)) && !SeasonCalendar.IsXmas(new DateTime(2027, 1, 7)) && !SeasonCalendar.IsXmas(new DateTime(2027, 7, 1)));
Check("szezon: magyar idő szerint indul (nov. 14. 23:00 UTC = nov. 15. 0:00), és jan. 6. végéig tart",
    SeasonCalendar.IsXmas(SeasonCalendar.HungaryNow(new DateTime(2026, 11, 14, 23, 0, 0)))
    && !SeasonCalendar.IsXmas(SeasonCalendar.HungaryNow(new DateTime(2026, 11, 14, 22, 59, 0)))
    && SeasonCalendar.IsXmas(SeasonCalendar.HungaryNow(new DateTime(2027, 1, 6, 22, 59, 0)))
    && !SeasonCalendar.IsXmas(SeasonCalendar.HungaryNow(new DateTime(2027, 1, 6, 23, 0, 0))));
Check("szezon: dec. 27-től „Boldog új évet”, előtte karácsony",
    !SeasonCalendar.IsNewYear(new DateTime(2026, 12, 26)) && SeasonCalendar.IsNewYear(new DateTime(2026, 12, 27)) && SeasonCalendar.IsNewYear(new DateTime(2027, 1, 3)));
Check("szezon: novemberben téli köszöntés, december 1-től karácsonyi (nem korai „Kellemes ünnepeket”)",
    SeasonCalendar.IsEarlyWinter(new DateTime(2026, 11, 16)) && SeasonCalendar.IsEarlyWinter(new DateTime(2026, 11, 30))
    && !SeasonCalendar.IsEarlyWinter(new DateTime(2026, 12, 1)) && !SeasonCalendar.IsEarlyWinter(new DateTime(2027, 1, 2))
    && !SeasonCalendar.IsNewYear(new DateTime(2026, 11, 20)));
Check("szezon: Mode auto a naptár szerint, xmas mindig, off soha (kis- és nagybetű mindegy)",
    SeasonCalendar.Active("auto", new DateTime(2026, 12, 5)) && SeasonCalendar.Active("auto", new DateTime(2026, 11, 16))
    && !SeasonCalendar.Active("auto", new DateTime(2026, 11, 5))
    && SeasonCalendar.Active("XMAS", new DateTime(2026, 6, 1)) && !SeasonCalendar.Active("off", new DateTime(2026, 12, 24))
    && SeasonCalendar.Active(null, new DateTime(2026, 12, 24)) && SeasonCalendar.Active("", new DateTime(2026, 12, 24)));

// --- Foglalt hely a VIP-eknek és az adminoknak (ReservedSlots.cs; 20 nyilvános + 2 foglalt hely) -------------------------
Check("foglalt hely: amíg van nyilvános hely (19 másik ember), bárki belép",
    !ReservedSlotRules.ShouldKick(19, 20, 22, holder: false) && !ReservedSlotRules.ShouldKick(0, 20, 22, holder: false));
Check("foglalt hely: 20 másik embernél a nem VIP kilép, a VIP és az admin marad",
    ReservedSlotRules.ShouldKick(20, 20, 22, holder: false) && !ReservedSlotRules.ShouldKick(20, 20, 22, holder: true)
    && !ReservedSlotRules.ShouldKick(21, 20, 22, holder: true));
Check("foglalt hely: ha nincs beállítva (sv_visiblemaxplayers -1/0) vagy nincs foglalt hely (20/20), senki nem lép ki",
    !ReservedSlotRules.ShouldKick(25, -1, 22, holder: false) && !ReservedSlotRules.ShouldKick(25, 0, 22, holder: false)
    && !ReservedSlotRules.ShouldKick(25, 20, 20, holder: false) && !ReservedSlotRules.ShouldKick(25, 24, 22, holder: false));
Check("foglalt hely: a rang: VIP, admin és tulaj jogosult, a sima játékos nem",
    PlayerRoles.Resolve(null, false, false, isVip: true) != PlayerRole.None && PlayerRoles.Resolve("admin", false, false, false) != PlayerRole.None
    && PlayerRoles.Resolve(null, true, false, false) == PlayerRole.Owner && PlayerRoles.Resolve(null, false, false, false) == PlayerRole.None);

// --- A pálya alatti kezdődobozok (Arena/SpawnBoxes.cs): a játékos egyenesen az arénába kerül, és aki a dobozban
// ragadt, kimenthető (2026-12-05, a tulajdonos képei, am_map: „fekete rubrikába rak, ahonnan nem tudok kimenni”) ----------
{
    // Mint az am_map-on: a kezdőpont a pálya alatt (z = −216) egy 64×64-es dobozban, a teleport célja az arénában (z = 32,
    // 90°-os irány). A 2. teleport landmarkos, a 3. egy leesés elleni teleport az aréna alatt, kezdőpont nélkül.
    var boxes = new SpawnBoxes(new[]
    {
        new SpawnBox(-1032, -32, -232, -968, 32, -160, -1000, 500, 32, 90),
        new SpawnBox(968, -32, -232, 1032, 32, -160, 1000, 500, 32, 0, HasLandmark: true, LandmarkX: 1000, LandmarkY: 0, LandmarkZ: -216),
        new SpawnBox(-2000, -2000, -900, 2000, 2000, -800, 0, 0, 32, 0),
    });
    var inBox = new SpawnSpot(1, true, -1000, 0, -216, 270);
    var (real, moved) = boxes.Real(inBox, destYaw: true);
    Check("kezdődoboz: a párbaj helye a teleport célja, a célentitás irányával", moved && real.X == -1000 && real.Y == 500 && real.Z == 32 && real.Yaw == 90 && real.Id == 1 && real.Ct,
        $"{real}");
    var (forSign, _) = boxes.Real(inBox, destYaw: false);
    Check("kezdődoboz: a felirat a kezdőpont irányával számol (ahogy eddig)", forSign.Z == 32 && forSign.Yaw == 270, $"{forSign}");
    var (landmarked, lm) = boxes.Real(new SpawnSpot(2, false, 1010, 5, -216, 180), destYaw: true);
    Check("kezdődoboz landmarkkal: az eltolás és az irány marad", lm && landmarked.X == 1010 && landmarked.Y == 505 && landmarked.Z == 32 && landmarked.Yaw == 180, $"{landmarked}");
    var (outside, notMoved) = boxes.Real(new SpawnSpot(3, true, 300, 300, 32, 0), destYaw: true);
    Check("teleport-mezőn kívüli kezdőpont változatlan", !notMoved && outside.X == 300 && outside.Z == 32);
    Check("kezdődoboz: aki a dobozban ragadt, megtalálható, és oda kerül, ahova a pálya teleportja tenné",
        boxes.Contains(-990, 10, -216, 45) is { X: -1000, Y: 500, Z: 32, Yaw: 90 }, $"{boxes.Contains(-990, 10, -216, 45)}");
    Check("kezdődoboz: az arénában álló játékos nincs dobozban", boxes.Contains(-1000, 500, 32, 0) == null);
    Check("a leesés elleni teleport (kezdőpont nélkül) nem számít kezdődoboznak", boxes.Contains(0, 0, -850, 0) == null && boxes.WithSpawnCount == 2,
        boxes.WithSpawnCount.ToString());
    Check("teleport nélküli pályán semmi sem változik", SpawnBoxes.Empty.Real(inBox, true) == (inBox, false) && SpawnBoxes.Empty.Contains(-1000, 0, -216, 0) == null);
}

// --- A CS2HUN.HU falfelirat helye (Arena/BrandGeometry.cs; kamu pályák: BrandScenarios.cs) --------------------------------
BrandScenarios.Run(Check);

// --- A neon CS2HUN.HU tábla (Arena/AddonVpk.cs, SignPlacement.ModelAngles; NeonSignScenarios.cs) ----------------------
NeonSignScenarios.Run(Check);

// --- Számos pályaszavazás (VoteMenuRows.cs; kamu menü: VoteMenuScenarios.cs) ------------------------------------------
VoteMenuScenarios.Run(Check);

// --- Kattintható pályaszavazás (PanoramaVoteBridge.cs; kamu RockTheVote: PanoramaVoteScenarios.cs) ----------------------
PanoramaVoteScenarios.Run(Check);
MapVoteStateScenarios.Run(Check);

// --- !párbaj (DuelInvites.cs; DuelInviteScenarios.cs) -------------------------------------------------------------------
DuelInviteScenarios.Run(Check);

// --- A párbaj utáni chatsor számai (DuelPointsText.cs, ELO 4: tizedes pont, esély; DuelPointsTextScenarios.cs) ---------
DuelPointsTextScenarios.Run(Check);

// --- Ranglépés: hang és animáció (Arena/RankUpBanner.cs, 2026-12-04) ------------------------------------------------------
{
    var text = "Ranglépés";
    Check("ranglépés: csak felfelé", RankUpBanner.IsRankUp(4, 5) && !RankUpBanner.IsRankUp(5, 5) && !RankUpBanner.IsRankUp(5, 4)
        && !RankUpBanner.IsRankUp(null, 5) && !RankUpBanner.IsRankUp(4, null) && !RankUpBanner.IsRankUp(-1, 3) && !RankUpBanner.IsRankUp(16, 18));
    Check("18 rang, Silver Elite Master az 5., Global Elite a 17.", RankUpBanner.Names.Length == 18
        && RankUpBanner.NameOf(5) == "Silver Elite Master" && RankUpBanner.NameOf(17) == "Global Elite");
    Check("a fejléc betűnként, a szavak között pont", RankUpBanner.Spaced("Ranglépés") == "R A N G L É P É S"
        && RankUpBanner.Spaced("1V1 párbaj") == "1 V 1 · P Á R B A J");
    var silver = RankUpBanner.Frames(4, 5, text);
    var gold = RankUpBanner.Frames(5, 6, text);
    // 2026-12-05: 5 helyett kb. 4 mp (a tulajdonos: „1 másodperccel rövidüljön a megjelenésük a középső kártyáknak”).
    Check("az animáció kockái időrendben, kb. 4 mp, az utolsó után eltűnik", silver.Count > 10
        && silver.Zip(silver.Skip(1)).All(p => p.First.AtMs < p.Second.AtMs)
        && ArenaBanner.EndMs(silver) is >= 3800 and <= 5000 && silver[^1].Seconds == 1, ArenaBanner.EndMs(silver).ToString());
    // 2026-12-05, a tulajdonos: „alul nem kell kiírni, hogy melyik rangból melyikbe lépett, elég csak annyi, hogy ranglépés és a rang”.
    Check("minden kockán két sor (a doboz mérete nem változik): RANGLÉPÉS és az új rang, honnan hová nincs",
        silver.All(f => f.Html.Split("<br>").Length == 4 && f.Html.Contains("fontSize-xxl' color='") && f.Html.Contains("<b>RANGLÉPÉS</b>") && f.Html.Contains("<b>Silver Elite Master</b>") && !f.Html.Contains("»"))
        && silver.Select(f => Sizes(f.Html)).Distinct().Count() == 1);
    Check("a rang a csoport színében (Silver szürkéskék, Gold Nova arany)", silver.Any(f => f.Html.Contains("#AAB5C5"))
        && gold.Any(f => f.Html.Contains("#E8BD54")) && !silver.Any(f => f.Html.Contains("#E8BD54")));
    Check("fehér villanás a belépőben", silver.Take(8).Count(f => f.Html.Contains("fontSize") && f.Html.Split("<br>")[2].Contains("#FFFFFF")) >= 2);
    // 2026-12-05, a tulajdonos: az „ÚJ RANGCSOPORT” „nagyon hülyén hangzik”, legyen csak ranglépés.
    Check("új rangcsoportnál is RANGLÉPÉS a fejléc, csak a rang villan még egyszer", gold.All(f => f.Html.Contains("<b>RANGLÉPÉS</b>") && !f.Html.Contains("CSOPORT"))
        && gold.Count(f => f.Html.Split("<br>")[2].Contains("#FFFFFF")) > silver.Count(f => f.Html.Split("<br>")[2].Contains("#FFFFFF")));
    var dmg = RankUpBanner.Frames(12, 13, text);
    Check("hosszú rangnév kisebb betűvel, a rövid nagyban (fontSize-xxl), a párbaj kártyájának betűjével", dmg[0].Html.Contains("fontSize-m") && dmg[0].Html.Contains("Distinguished Master Guardian")
        && RankUpBanner.Frames(0, 1, text)[0].Html.Split("<br>")[2].Contains("fontSize-xxl") && RankUpBanner.Frames(0, 1, text)[0].Html.Contains("stratum-medium-condensed")
        && RankUpBanner.Frames(8, 9, text)[0].Html.Split("<br>")[2].Contains("fontSize-l'") && RankUpBanner.Frames(13, 14, text)[0].Html.Split("<br>")[2].Contains("fontSize-xl'")
        && RankUpBanner.Frames(15, 16, text)[0].Html.Split("<br>")[2].Contains("fontSize-ml'"));
}

// --- Ellenfélkeresés középen (ArenaBanner.Waiting; 2026-12-04, a tulajdonos: „újítsd fel még az ellenfél keresése
// kártyát is”) ---
var waitCard = ArenaBanner.Waiting("ELLENFÉL KERESÉSE", 120);
// 2026-12-05, a tulajdonos: „ott is elég csak ennyi, nem kell az is, hogy 1v1 párbaj”.
// 2026-12-05 később: „az összesből vegyük ki felülről azt a kicsi vízszintes vonalat” – a sávok helyett üres első sor, a
// cím nagyobb (fontSize-xl), és a színe lüktet.
Check("ellenfélkeresés: üres első sor (sávok nélkül), alatta félkövéren a cím, fejléc nélkül; 2 perc, a kockák között nincs rés",
    waitCard.All(f => f.Html.StartsWith(ArenaBanner.Lead + "<font class='stratum-medium-condensed'><font class='fontSize-xl'") && f.Html.EndsWith("<b>ELLENFÉL KERESÉSE</b></font></font><br><font class='fontSize-s'>&nbsp;</font>") && !f.Html.Contains("1 V 1")
        && f.Html.Split("<br>").Length == 3 && !f.Html.Contains('▬'))
    && ArenaBanner.EndMs(waitCard) is >= 120_000 and <= 121_000 && waitCard.Zip(waitCard.Skip(1)).All(p => p.Second.AtMs - p.First.AtMs <= p.First.Seconds * 1000));
Check("ellenfélkeresés: a cím színe lüktet (fehér, arany, borostyán, arany), a doboz mérete nem változik",
    waitCard[0].Html.Contains("#FFFFFF'><b>") && waitCard[1].Html.Contains("#FFD24A'><b>") && waitCard[2].Html.Contains("#FFB000'><b>")
    && waitCard[3].Html.Contains("#FFD24A'><b>") && waitCard[4].Html == waitCard[0].Html && waitCard.Select(f => Sizes(f.Html)).Distinct().Count() == 1);
// A doboz mérete ugyanaz, mint a sávval: az első sor továbbra is egy kis betűs sor (a különleges körnél és a keresésnél
// üres, a sima kártyán 2026-12-05 óta az aréna).
Check("középső kártyák: sehol nincs a felső kis sáv, az első sor kis betűs (különleges kör, keresés: üres)",
    ArenaBanner.Frames(card, DuelKind.Knife, new SpecialText("KÉSKÖR"), 3).Concat(waitCard).All(f => f.Html.StartsWith(ArenaBanner.Lead) && !f.Html.Contains('▬'))
    && ArenaBanner.Frames(card, DuelKind.Normal, null, 3).All(f => f.Html.StartsWith("<font class='fontSize-s' color=") && !f.Html.Contains('▬')));
// 2026-12-05, a tulajdonos: „középre helyezd a szövegeket”: alul is egy ugyanilyen üres, kis betűs sor, így a szöveg
// függőlegesen a doboz közepén van.
Check("középső kártyák: a szöveg függőlegesen középen (fent és lent egy-egy kis betűs sor)",
    ArenaBanner.Frames(card, DuelKind.Revolver, new SpecialText("REVOLVER-KÖR"), 3).Concat(waitCard).All(f => f.Html.StartsWith(ArenaBanner.Lead) && f.Html.EndsWith(ArenaBanner.Tail))
    && ArenaBanner.Frames(card, DuelKind.Normal, null, 3).All(f => f.Html.StartsWith("<font class='fontSize-s'") && f.Html.EndsWith(ArenaBanner.Tail)));
// 2026-12-05 (a tulajdonos: „valami profibb, komolyabb, élesebb betűstílus”): minden kártya fő sora a CS2 körvégi
// feliratának betűjével (Stratum2 Medium Condensed, félkövér), egy font-címkében egy osztály.
Check("középső kártyák: a fő sor a CS2 körvégi feliratának betűjével (párbaj, különleges kör, keresés, ranglépés)",
    ArenaBanner.Frames(card, DuelKind.Normal, null, 3).Concat(ArenaBanner.Frames(card, DuelKind.Revolver, new SpecialText("REVOLVER-KÖR"), 3)).Concat(waitCard)
        .Concat(RankUpBanner.Frames(3, 4, "Ranglépés")).All(f => f.Html.Contains("<font class='stratum-medium-condensed'><font class='fontSize-") && !f.Html.Contains("class='fontSize-xxl stratum")));
// !kartyak (CardPreview.cs): a kártyák egymás után, mindegyik a maga idejében.
{
    var first = ArenaBanner.Frames(card, DuelKind.Normal, null, 2);
    var second = ArenaBanner.Frames(card, DuelKind.Knife, new SpecialText("KÉSKÖR"), 2);
    var seq = ArenaBanner.Sequence(new List<IReadOnlyList<BannerFrame>> { first, new List<BannerFrame>(), second });
    Check("!kartyak: a kártyák egymás után, rés nélkül, a második az első vége után indul", seq.Count == first.Count + second.Count
        && ArenaBanner.EndMs(seq) == ArenaBanner.EndMs(first) + ArenaBanner.EndMs(second)
        && ArenaBanner.FrameAt(seq, ArenaBanner.EndMs(first) - 1) == first[^1].Html && ArenaBanner.FrameAt(seq, ArenaBanner.EndMs(first)) == second[0].Html
        && seq.Zip(seq.Skip(1)).All(p => p.Second.AtMs >= p.First.AtMs && p.Second.AtMs - p.First.AtMs <= p.First.Seconds * 1000));
}

// 2026-11-10/11 és 2026-12-05 (a tulajdonos képei): ha a középső kártya első sora nagy betűs, a CS2 a többi sort levágja.
{
    var all = new List<(string Name, string Html)>();
    foreach (var k in new[] { DuelKind.Normal, DuelKind.NoScope, DuelKind.HeadshotOnly, DuelKind.Knife, DuelKind.Revolver })
    {
        all.AddRange(ArenaBanner.Frames(card, k, k == DuelKind.Normal ? null : new SpecialText("X"), 4).Select(f => (k.ToString(), f.Html)));
    }
    all.AddRange(ArenaBanner.Waiting("ELLENFÉL KERESÉSE", 10).Select(f => ("keresés", f.Html)));
    all.AddRange(RankUpBanner.Frames(4, 5, "Ranglépés").Concat(RankUpBanner.Frames(5, 6, "Ranglépés")).Select(f => ("ranglépés", f.Html)));
    // A nyelvi fájl: a tárhely gyökerétől (a futtatás helyéből vagy a program mappájából felfelé keresve).
    string? langPath = null;
    foreach (var start in new[] { Directory.GetCurrentDirectory(), AppContext.BaseDirectory })
    {
        for (var d = new DirectoryInfo(start); d != null && langPath == null; d = d.Parent)
        {
            var candidate = Path.Combine(d.FullName, "game-server", "plugin", "CS2HUN", "lang", "hu.json");
            if (File.Exists(candidate)) langPath = candidate;
        }
    }
    var lang = System.Text.Json.JsonDocument.Parse(File.ReadAllText(langPath!));
    all.Add(("szünet", lang.RootElement.GetProperty("cs2hun.arena_idle_center").GetString()!));
    // Az első sorban csak fontSize-s lehet (a nagyobbak: sm, m, ml, l, xl, xxl, xxxl).
    var bigFirst = all.Where(x => !x.Html.StartsWith("<font class='fontSize-s'") || x.Html.IndexOf("<br>") < 0
        || System.Text.RegularExpressions.Regex.IsMatch(x.Html[..x.Html.IndexOf("<br>")], "fontSize-(?!s')")).Select(x => x.Name).Distinct().ToList();
    Check("minden középső kártya első sora kicsi betűs (különben a CS2 a többi sort levágja)", bigFirst.Count == 0, string.Join(", ", bigFirst));
}

// --- Rangfelfedés-módok kipróbáláshoz (RankRevealGate.SetMode; 2026-12-06, a TAB-os rangvillanás) ---
{
    var modes = new RankRevealGate();
    const ulong tester = 42;
    modes.SetMode(tester, RankRevealGate.ModeIdleOnly);
    var idleOnly = 0;
    for (var t = 0; t < 2000; t += 16) if (modes.ShouldReveal(tester, false, t)) idleOnly++;
    var pressed = 0;
    for (var t = 2000; t < 4000; t += 16) if (modes.ShouldReveal(tester, true, t)) pressed++;
    Check("2. mód (csak előre): TAB nélkül fél mp-enként, lenyomva soha", idleOnly == 4 && pressed == 0, $"{idleOnly}/{pressed}");
    modes.SetMode(tester, RankRevealGate.ModePressOnly);
    var idlePress = 0;
    for (var t = 4000; t < 6000; t += 16) if (modes.ShouldReveal(tester, false, t)) idlePress++;
    var pressOnce = 0;
    for (var t = 6000; t < 8000; t += 16) if (modes.ShouldReveal(tester, true, t)) pressOnce++;
    var again = modes.ShouldReveal(tester, false, 8000) || !modes.ShouldReveal(tester, true, 8016);
    Check("3. mód (csak lenyomáskor): előre soha, lenyomásonként egyszer", idlePress == 0 && pressOnce == 1 && !again, $"{idlePress}/{pressOnce}");
    modes.SetMode(tester, RankRevealGate.ModeWhilePlaying);
    var menu = 0;
    for (var t = 9000; t < 11000; t += 16) if (modes.ShouldReveal(tester, false, t, playing: false)) menu++;
    var playingSent = 0;
    for (var t = 11000; t < 13000; t += 16) if (modes.ShouldReveal(tester, false, t, playing: true)) playingSent++;
    var tabWhilePlaying = 0;
    for (var t = 13000; t < 14000; t += 16) if (modes.ShouldReveal(tester, true, t, playing: true)) tabWhilePlaying++;
    Check("4. mód (csak játék közben): menüben (nincs gomb) soha, játék közben fél mp-enként, TAB-bal soha",
        menu == 0 && playingSent == 4 && tabWhilePlaying == 0, $"{menu}/{playingSent}/{tabWhilePlaying}");
    modes.SetMode(tester, RankRevealGate.ModeClassic);
    Check("1. mód: a régi", modes.ModeOf(tester) == RankRevealGate.ModeClassic);
}

// --- Kiosztási sorrend (ArenaRules.GiveOrder; 2026-12-06: újraéledés után a legutoljára kapott tárgy kerül kézbe) ---
{
    var rifle = ArenaRules.GiveOrder("weapon_ak47", "weapon_glock", knife: true);
    Check("kiosztás: puskakör – kés, pisztoly, a puska utolsó", rifle.SequenceEqual(new[] { "weapon_knife", "weapon_glock", "weapon_ak47" }), string.Join(",", rifle));
    var pistol = ArenaRules.GiveOrder("", "weapon_deagle", knife: true);
    Check("kiosztás: pisztolykör – kés, a pisztoly utolsó", pistol.SequenceEqual(new[] { "weapon_knife", "weapon_deagle" }), string.Join(",", pistol));
    var noKnifeGive = ArenaRules.GiveOrder("weapon_awp", null, knife: false);
    Check("kiosztás: kés nélküli kör – csak a kör fegyvere", noKnifeGive.SequenceEqual(new[] { "weapon_awp" }), string.Join(",", noKnifeGive));
    var knifeOnly = ArenaRules.GiveOrder(null, " ", knife: true);
    Check("kiosztás: késkör – csak a kés", knifeOnly.SequenceEqual(new[] { "weapon_knife" }), string.Join(",", knifeOnly));
    // 2026-12-15: a dupla előhúzás próbájának „B” változata: csak a kör fő fegyvere (egyetlen elővétel).
    var mainRifle = ArenaRules.GiveOrder("weapon_ak47", "weapon_glock", knife: true, mainOnly: true);
    Check("kiosztás (próba B): puskakör – csak a puska", mainRifle.SequenceEqual(new[] { "weapon_ak47" }), string.Join(",", mainRifle));
    var mainPistol = ArenaRules.GiveOrder("", "weapon_deagle", knife: true, mainOnly: true);
    Check("kiosztás (próba B): pisztolykör – csak a pisztoly", mainPistol.SequenceEqual(new[] { "weapon_deagle" }), string.Join(",", mainPistol));
    var mainKnife = ArenaRules.GiveOrder(null, null, knife: true, mainOnly: true);
    Check("kiosztás (próba B): késkör – a kés marad", mainKnife.SequenceEqual(new[] { "weapon_knife" }), string.Join(",", mainKnife));
    var plan = ArenaRules.ProbePlan(22, new Random(7));
    var size = ArenaRules.ProbeVariants.Length;
    var blocksOk = Enumerable.Range(0, plan.Count / size).All(b => new string(plan.Skip(b * size).Take(size).OrderBy(c => c).ToArray()) == ArenaRules.ProbeVariants);
    var expected = (22 + size - 1) / size * size;
    Check($"próba: 22 párbaj → {expected} ({size}-es blokkok), blokkonként minden változat egyszer", plan.Count == expected && blocksOk, new string(plan.ToArray()));
    Check("próba: legalább egy blokk", ArenaRules.ProbePlan(0, new Random(1)).Count == size);
    Check("próba: minden változatnak van neve", ArenaRules.ProbeVariants.All(v => ArenaRules.ProbeVariantName(v) != "-"));
    // 2026-12-10: a kés a fegyverrel együtt jön, a skinplugin születéskori „lastinv”-jei (a következő képkocka, kesztyűnél
    // +0,08 mp, 64 tickes időzítővel legfeljebb ~0,11 mp) után; a tartalék legalább 4 képkocka, de ne legyen érezhető várakozás.
    const float tick = 1f / 64f;
    Check("kiosztás: a tárgyak a skinplugin második „lastinv”-je után jönnek, legalább 4 képkocka tartalékkal",
        ArenaRules.LoadoutDelay >= tick + 0.08f + tick + 4 * tick, $"{ArenaRules.LoadoutDelay}");
    Check("kiosztás: a teleport és a fegyverek közti üres kéz legfeljebb 0,25 mp", ArenaRules.LoadoutDelay <= 0.25f, $"{ArenaRules.LoadoutDelay}");
    // Kesztyű-skinnel újraéledőnél a skinplugin a modell „first_or_third_person” részét 0,08 + 0,2 mp-es időzítőkkel
    // (mindkettő legfeljebb egy képkockát késhet) állítja vissza, a születés utáni képkockától számolva.
    Check("kiosztás: kesztyűs újraéledésnél a tárgyak a skinplugin modell-visszaállítása után jönnek, legalább 4 képkocka tartalékkal",
        ArenaRules.GloveLoadoutDelay >= (0.08f + tick) + (0.2f + tick) + 4 * tick, $"{ArenaRules.GloveLoadoutDelay}");
    Check("kiosztás: kesztyűs újraéledésnél is legfeljebb 0,5 mp az üres kéz", ArenaRules.GloveLoadoutDelay <= 0.5f, $"{ArenaRules.GloveLoadoutDelay}");
    Check("kiosztás: a párbaj várakozása kesztyűs újraéledésnél a hosszabb, különben a rövid",
        ArenaRules.LoadoutDelayFor(true) == ArenaRules.GloveLoadoutDelay && ArenaRules.LoadoutDelayFor(false) == ArenaRules.LoadoutDelay);
}

// --- Ismételt elővétel az item_equip-sorrendből (ArenaRules.DeployRepeats; 2026-12-10, Arena/DeployWatch.cs) ---
Check("elővétel: kés, pisztoly, fegyver egyszer-egyszer: nem ismétlés", !ArenaRules.DeployRepeats(new[] { "knife", "deagle", "ak47" }), "");
Check("elővétel: csak a fegyver, vagy semmi: nem ismétlés", !ArenaRules.DeployRepeats(new[] { "ak47" }) && !ArenaRules.DeployRepeats(Array.Empty<string>()), "");
Check("elővétel: ugyanaz a fegyver kétszer: ismétlés", ArenaRules.DeployRepeats(new[] { "knife", "deagle", "ak47", "ak47" }), "");
Check("elővétel: a fegyverről késre és vissza: ismétlés (a fegyver kétszer)", ArenaRules.DeployRepeats(new[] { "ak47", "knife", "ak47" }), "");
Check("elővétel: kis- és nagybetű mindegy", ArenaRules.DeployRepeats(new[] { "AK47", "ak47" }), "");
{
    var r = new Random(1);
    Check("oldal: az élő győztes (T) T marad, az újraéledő ellenfél CT", ArenaRules.ATerrorist(2, true, 2, false, r) && ArenaRules.ATerrorist(2, true, 3, false, r), "");
    Check("oldal: az élő győztes (CT) CT marad", !ArenaRules.ATerrorist(3, true, 3, false, r) && !ArenaRules.ATerrorist(3, true, 2, false, r), "");
    Check("oldal: B az élő győztes, ő marad (CT → A a T)", ArenaRules.ATerrorist(3, false, 3, true, r) && !ArenaRules.ATerrorist(2, false, 2, true, r), "");
    Check("oldal: két élő, különböző oldalon: mindketten maradnak", ArenaRules.ATerrorist(2, true, 3, true, r) && !ArenaRules.ATerrorist(3, true, 2, true, r), "");
    Check("oldal: két újraéledő, különböző oldalon: maradnak", ArenaRules.ATerrorist(2, false, 3, false, r) && !ArenaRules.ATerrorist(3, false, 2, false, r), "");
    var both = Enumerable.Range(0, 200).Select(_ => ArenaRules.ATerrorist(2, true, 2, true, r)).ToList();
    Check("oldal: két élő ugyanazon az oldalon: véletlen, mindkét eset előfordul", both.Contains(true) && both.Contains(false), "");
    var noTeam = Enumerable.Range(0, 200).Select(_ => ArenaRules.ATerrorist(1, false, 0, false, r)).ToList();
    Check("oldal: nézőből/csapat nélkül: véletlen", noTeam.Contains(true) && noTeam.Contains(false), "");
}
Check("korai ismétlés: győztesnél 124 ms-nál kés, 514 ms-nál újra AK: hiba", ArenaRules.DeployRepeatsEarly(new (long, string)[] { (0, "knife"), (1, "ak47"), (124, "knife"), (514, "ak47") }), "");
Check("késői váltás: 1,7 mp-nél kés (a játékos maga): nem hiba", !ArenaRules.DeployRepeatsEarly(new (long, string)[] { (0, "knife"), (1, "awp"), (1765, "knife") }), "");
Check("késői váltás és vissza (1,8 és 1,9 mp): nem hiba", !ArenaRules.DeployRepeatsEarly(new (long, string)[] { (0, "knife"), (0, "ssg08"), (1703, "knife"), (1843, "ssg08") }), "");
Check("rendes sorrend: nem hiba", !ArenaRules.DeployRepeatsEarly(new (long, string)[] { (0, "knife"), (1, "deagle"), (2, "ak47") }), "");

// --- Dupla előhúzás mérése (ArenaRules.DrawWatch; 2026-12-06, a tulajdonos: „hányszor, meg milyen pályán”) ---
{
    var gun = new ArenaRules.DrawWatch(knifeRound: false);
    var drawSteps = new[]
    {
        gun.Step(true, "weapon_knife", 7, 100),          // még a kés van kézben (a kés-őr dolga)
        gun.Step(false, "weapon_ak47", 9, 200),          // a kör fegyvere: mérce
        gun.Step(false, "weapon_ak47", 9, 200),          // ugyanaz
        gun.Step(true, "weapon_knife", 7, 100),          // a játékos késre vált
        gun.Step(false, "weapon_ak47", 9, 200),          // vissza: ugyanaz az entitás → nem dupla
        gun.Step(false, "weapon_glock", 11, 300),        // pisztolyra vált: az ő döntése
        gun.Step(false, "weapon_ak47", 9, 201),          // új ItemID ugyanarra → újra előhúzva
        gun.Step(false, "weapon_ak47", 12, 201),         // új entitás → újra előhúzva
    };
    Check("előhúzás-mérés: kés a kézben a fegyver előtt → vár", drawSteps[0] == ArenaRules.DrawStep.Wait);
    Check("előhúzás-mérés: az első fegyver a mérce", drawSteps[1] == ArenaRules.DrawStep.Baseline);
    Check("előhúzás-mérés: saját váltás (kés, pisztoly, vissza) nem dupla",
        drawSteps[2] == ArenaRules.DrawStep.Same && drawSteps[3] == ArenaRules.DrawStep.Same && drawSteps[4] == ArenaRules.DrawStep.Same && drawSteps[5] == ArenaRules.DrawStep.Same);
    Check("előhúzás-mérés: új ItemID vagy új entitás ugyanarra a fegyverre → dupla",
        drawSteps[6] == ArenaRules.DrawStep.Redraw && drawSteps[7] == ArenaRules.DrawStep.Redraw);
    var knives = new ArenaRules.DrawWatch(knifeRound: true);
    Check("előhúzás-mérés késkörben: a kés a mérce, a lecserélt kés dupla",
        knives.Step(true, "weapon_knife", 5, 10) == ArenaRules.DrawStep.Baseline
        && knives.Step(false, "weapon_usp_silencer", 6, 11) == ArenaRules.DrawStep.Same
        && knives.Step(true, "weapon_knife_karambit", 8, 12) == ArenaRules.DrawStep.Redraw);
}

// --- Kesztyű újraéledéskor (ArenaRules.GloveAtSpawn; 2026-12-14, a tulajdonos két videója: vesztesként és győztesként is
// kétszer került elő a fegyver; a WeaponPaints minden újraéledéskor új tárgy-azonosítóval újraírta a kesztyűt: SpawnLook.cs).
// A festés-tulajdonságokat a CounterStrikeSharp nem adja ki (csak a darabszámukat): a döntés a saját feljegyzésünkön múlik. ---
{
    var look = new ArenaRules.GloveLook(5030, 10037, 412, 0.15f);
    var same = new ArenaRules.WornGlove(5030, 65590, 0, true, 3);
    var bare = new ArenaRules.WornGlove(0, 0, 0, false, 0);
    var record = new ArenaRules.GloveRecord(5030, 65590, 3, look);

    Check("feljegyzés: a WeaponPaints írása után kész, festett, a várt típusú kesztyű → feljegyezve",
        ArenaRules.RecordAfterWrite(same, look) == record);
    Check("feljegyzés: ha az írás nem látszik (nincs festés, nem kész, más típus, nincs tárgy-azonosító) → nincs",
        ArenaRules.RecordAfterWrite(same with { Attributes = 0 }, look) is null
        && ArenaRules.RecordAfterWrite(same with { Initialized = false }, look) is null
        && ArenaRules.RecordAfterWrite(same with { Def = 5027 }, look) is null
        && ArenaRules.RecordAfterWrite(same with { ItemId = 0 }, look) is null
        && ArenaRules.RecordAfterWrite(bare, look) is null);
    Check("feljegyzés: festés nélküli választásnál (0) vagy kesztyű nélkül nincs (a WeaponPaints dönt)",
        ArenaRules.RecordAfterWrite(same, look with { Paint = 0 }) is null && ArenaRules.RecordAfterWrite(same, null) is null);

    Check("rajta van: ugyanaz a tárgy (típus, tárgy-azonosító, tulajdonságok) és ugyanaz a kinézet jár",
        ArenaRules.StillWears(same, record, look));
    Check("rajta van: nincs feljegyzés → nem tudjuk (újraírja)", !ArenaRules.StillWears(same, null, look));
    Check("rajta van: más tárgy-azonosító (valaki újraírta), más típus, kevesebb tulajdonság, nem kész → nem",
        !ArenaRules.StillWears(same with { ItemId = 65591 }, record, look)
        && !ArenaRules.StillWears(same with { Def = 5027 }, record, look)
        && !ArenaRules.StillWears(same with { Attributes = 0 }, record, look)
        && !ArenaRules.StillWears(same with { Initialized = false }, record, look)
        && !ArenaRules.StillWears(bare, record, look));
    Check("rajta van: más festés, minta vagy kopás jár (új választás) → nem",
        !ArenaRules.StillWears(same, record, look with { Paint = 10038 })
        && !ArenaRules.StillWears(same, record, look with { Seed = 413 })
        && !ArenaRules.StillWears(same, record, look with { Wear = 0.2f }));
    Check("kesztyű: a WeaponPaints-é (fiók nélkül), a játékos saját Steames kesztyűje nem",
        ArenaRules.PluginGlove(same) && !ArenaRules.PluginGlove(same with { AccountId = 123 }) && !ArenaRules.PluginGlove(bare));

    Check("kesztyű-döntés: ugyanaz, semmi nem változott → megtartva (senki nem nyúl hozzá)",
        ArenaRules.GloveAtSpawn(same, look, record, ArenaRules.LookChange.None) == ArenaRules.GloveStep.Keep);
    Check("kesztyű-döntés: ugyanaz, a testrész-beállítás visszaállt → megtartva, a beépített kesztyű újra rejtve",
        ArenaRules.GloveAtSpawn(same, look, record, ArenaRules.LookChange.Hands) == ArenaRules.GloveStep.KeepHands);
    Check("kesztyű-döntés: ugyanaz, új modell (oldalváltás, ügynök) → megtartva, új modellel",
        ArenaRules.GloveAtSpawn(same, look, record, ArenaRules.LookChange.Model) == ArenaRules.GloveStep.KeepNewModel);
    var other = look with { Paint = 10038 };
    Check("kesztyű-döntés: más kesztyű jár (új választás, másik oldal más kesztyűvel) → újraírva, bármi változott",
        new[] { ArenaRules.LookChange.None, ArenaRules.LookChange.Hands, ArenaRules.LookChange.Model }
            .All(c => ArenaRules.GloveAtSpawn(same, other, record, c) == ArenaRules.GloveStep.Apply));
    Check("kesztyű-döntés: nincs feljegyzés (első újraéledés, új pálya) → újraírva",
        ArenaRules.GloveAtSpawn(same, look, null, ArenaRules.LookChange.None) == ArenaRules.GloveStep.Apply
        && ArenaRules.GloveAtSpawn(bare, look, null, ArenaRules.LookChange.Model) == ArenaRules.GloveStep.Apply);
    Check("kesztyű-döntés: a játékos saját Steames kesztyűje van rajta, a WeaponPaints-é jár → újraírva",
        ArenaRules.GloveAtSpawn(new ArenaRules.WornGlove(5034, 4_000_000_001, 99, true, 1), look, record, ArenaRules.LookChange.None) == ArenaRules.GloveStep.Apply);
    Check("kesztyű-döntés: nem jár kesztyű, a WeaponPaints festett kesztyűje van rajta → levéve",
        ArenaRules.GloveAtSpawn(same, null, record, ArenaRules.LookChange.None) == ArenaRules.GloveStep.Strip);
    Check("kesztyű-döntés: nem jár kesztyű, a festés már lekerült → nincs teendő",
        ArenaRules.GloveAtSpawn(same with { Attributes = 0 }, null, null, ArenaRules.LookChange.None) == ArenaRules.GloveStep.None);
    Check("kesztyű-döntés: nem jár kesztyű, a saját Steames kesztyűje vagy semmi sincs rajta → nincs teendő",
        ArenaRules.GloveAtSpawn(same with { AccountId = 99 }, null, null, ArenaRules.LookChange.Model) == ArenaRules.GloveStep.None
        && ArenaRules.GloveAtSpawn(bare, null, null, ArenaRules.LookChange.Model) == ArenaRules.GloveStep.None);

    Check("változás: új ügynök, nincs előző adat vagy más modell → modell",
        ArenaRules.LookChangeAt(true, true, true, true) == ArenaRules.LookChange.Model
        && ArenaRules.LookChangeAt(false, false, false, false) == ArenaRules.LookChange.Model
        && ArenaRules.LookChangeAt(false, true, false, true) == ArenaRules.LookChange.Model);
    Check("változás: ugyanaz a modell, más testrész-maszk → testrész", ArenaRules.LookChangeAt(false, true, true, false) == ArenaRules.LookChange.Hands);
    Check("változás: ugyanaz a modell és a maszk → semmi", ArenaRules.LookChangeAt(false, true, true, true) == ArenaRules.LookChange.None);

    // Újraéledések sora, ahogy a SpawnLook csinálja: születéskor döntés, Apply-nál a WeaponPaints új tárgy-azonosítóval ír,
    // fél másodperc múlva feljegyzés (RecordAfterWrite); megtartásnál a feljegyzés marad. A test a kesztyűt és a modellt
    // megtartja, oldalváltáskor a játék másik modellt ad.
    List<(ArenaRules.GloveStep Step, float Delay)> Lives(ArenaRules.GloveLook tLook, ArenaRules.GloveLook ctLook, (bool Ct, bool MaskReset)[] lives)
    {
        var result = new List<(ArenaRules.GloveStep, float)>();
        var glove = bare;
        ArenaRules.GloveRecord? written = null;
        (string Model, ulong Mask)? end = null;
        ulong nextId = 65578;
        foreach (var (ct, maskReset) in lives)
        {
            var model = ct ? "characters/models/ctm_sas/ctm_sas.vmdl" : "characters/models/tm_leet/tm_leet_varianta.vmdl";
            var mask = maskReset ? 0x1UL : 0x3UL;
            var known = end is not null;
            var change = ArenaRules.LookChangeAt(false, known, known && ArenaRules.SameModel(end!.Value.Model, model), known && end!.Value.Mask == mask);
            var wantedLook = ct ? ctLook : tLook;
            var step = ArenaRules.GloveAtSpawn(glove, wantedLook, written, change);
            result.Add((step, ArenaRules.LoadoutDelayAfter(step)));
            if (step == ArenaRules.GloveStep.Apply)
            {
                glove = new ArenaRules.WornGlove(wantedLook.Def, nextId++, 0, true, 3);
                written = ArenaRules.RecordAfterWrite(glove, wantedLook);
            }
            end = (model, 0x3UL);
        }
        return result;
    }
    var sixLives = Lives(look, look, Enumerable.Repeat((false, false), 6).ToArray());
    Check("6 újraéledés ugyanazon az oldalon: az első újraírja, a többi megtartja",
        sixLives[0].Step == ArenaRules.GloveStep.Apply && sixLives.Skip(1).All(l => l.Step == ArenaRules.GloveStep.Keep), string.Join(",", sixLives.Select(l => l.Step)));
    var sameBoth = Lives(look, look, new[] { (false, false), (false, false), (true, false), (true, false), (true, true), (false, false), (false, false) });
    Check("újraéledések, mindkét oldalon ugyanaz a kesztyű: csak az első írja, oldalváltáskor megtartja (új modellel)",
        sameBoth.Select(l => l.Step).SequenceEqual(new[] { ArenaRules.GloveStep.Apply, ArenaRules.GloveStep.Keep, ArenaRules.GloveStep.KeepNewModel,
            ArenaRules.GloveStep.Keep, ArenaRules.GloveStep.KeepHands, ArenaRules.GloveStep.KeepNewModel, ArenaRules.GloveStep.Keep }),
        string.Join(",", sameBoth.Select(l => l.Step)));
    Check("újraéledések, mindkét oldalon ugyanaz: a fegyverek 0,4 / 0,2 / 0,4 / 0,2 / 0,2 / 0,4 / 0,2 mp múlva (sosem több, mint a #407 előtt)",
        sameBoth.Select(l => l.Delay).SequenceEqual(new[] { 0.4f, 0.2f, 0.4f, 0.2f, 0.2f, 0.4f, 0.2f }), string.Join(",", sameBoth.Select(l => l.Delay)));
    var perSide = Lives(look, look with { Def = 5027, Paint = 10006 }, new[] { (false, false), (false, false), (true, false), (true, false), (false, false), (false, false) });
    Check("újraéledések, oldalanként más kesztyű: oldalváltáskor újraírja, utána ugyanazon az oldalon megtartja",
        perSide.Select(l => l.Step).SequenceEqual(new[] { ArenaRules.GloveStep.Apply, ArenaRules.GloveStep.Keep, ArenaRules.GloveStep.Apply,
            ArenaRules.GloveStep.Keep, ArenaRules.GloveStep.Apply, ArenaRules.GloveStep.Keep }),
        string.Join(",", perSide.Select(l => l.Step)));

    Check("várakozás: megtartott kesztyűnél (a testrész vissza is) és kesztyű nélkül a rendes",
        new[] { ArenaRules.GloveStep.Keep, ArenaRules.GloveStep.KeepHands, ArenaRules.GloveStep.None }
            .All(st => ArenaRules.LoadoutDelayAfter(st) == ArenaRules.LoadoutDelay));
    Check("várakozás: újraírt, levett kesztyűnél vagy új modellnél a kesztyűs (mint a #407 előtt)",
        new[] { ArenaRules.GloveStep.Apply, ArenaRules.GloveStep.Strip, ArenaRules.GloveStep.KeepNewModel }
            .All(st => ArenaRules.LoadoutDelayAfter(st) == ArenaRules.GloveLoadoutDelay));
    Check("várakozás: a pörgős kör (a tulajdonos, 2026-12-14): semmilyen döntésnél nem több 0,4 mp-nél",
        Enum.GetValues<ArenaRules.GloveStep>().All(st => ArenaRules.LoadoutDelayAfter(st) <= 0.4f));

    Check("modell: ugyanaz kis- és nagybetűtől, perjeltől és a „_c” végtől függetlenül",
        ArenaRules.SameModel("characters/models/ctm_sas/ctm_sas.vmdl", "Characters\\Models\\CTM_SAS\\ctm_sas.vmdl_c"));
    Check("modell: a WeaponPaints alakja (agents/models/…) és a játéké (characters/models/…) ugyanaz",
        ArenaRules.SameModel("agents/models/ctm_sas/ctm_sas.vmdl", "characters/models/ctm_sas/ctm_sas.vmdl")
        && ArenaRules.SameModel("agents/models/tm_leet/tm_leet_varianta.vmdl", "agents/models/tm_leet/tm_leet_varianta.vmdl"));
    Check("modell: ha az egyik csak a vége, az is egyezik", ArenaRules.SameModel("characters/models/tm_leet/tm_leet_varianta.vmdl", "tm_leet/tm_leet_varianta.vmdl"));
    Check("modell: más változat vagy más modell → nem ugyanaz",
        !ArenaRules.SameModel("agents/models/tm_leet/tm_leet_varianta.vmdl", "agents/models/tm_leet/tm_leet_variantb.vmdl")
        && !ArenaRules.SameModel("characters/models/ctm_sas.vmdl", "tm_sas.vmdl"));
    Check("modell: üres vagy ismeretlen → nem ugyanaz",
        !ArenaRules.SameModel(null, "x.vmdl") && !ArenaRules.SameModel("", "") && !ArenaRules.SameModel(" ", "x.vmdl") && !ArenaRules.SameModel("x.vmdl", null));
}

// --- Egy játékos adatainak törlése a játékszerveren (PlayerErasureRules.cs; a tulajdonos kérése, 2026-12-16) ---
{
    var forms = PlayerErasureRules.SteamIdForms(76561198272568412UL);
    Check("törlés: a SteamID minden alakja (64 bites, Steam2 mindkét előtaggal, Steam3)",
        forms.SequenceEqual(new[] { "76561198272568412", "STEAM_0:0:156151342", "STEAM_1:0:156151342", "[U:1:312302684]" }), string.Join(" ", forms));
    var odd = PlayerErasureRules.SteamIdForms(76561197960265729UL);
    Check("törlés: páratlan fiókszám (Y = 1)", odd.Contains("STEAM_1:1:0") && odd.Contains("[U:1:1]"), string.Join(" ", odd));
    Check("törlés: a „steam” oszlopok sora törlődik (WeaponPaints, SimpleAdmin játékos, PlayerSettings, K4)",
        new[] { "steamid", "SteamID", "player_steamid", "steam_id", "steamid64", "steam" }.All(c => PlayerErasureRules.ColumnAction(c) == ErasureColumnAction.Delete));
    Check("törlés: az admin-oszlop (ki adta a büntetést) csak névtelenítve", PlayerErasureRules.ColumnAction("admin_steamid") == ErasureColumnAction.Anonymize
        && PlayerErasureRules.ColumnAction("ADMIN_STEAMID") == ErasureColumnAction.Anonymize);
    Check("törlés: a többi oszlophoz nem nyúl", new[] { "id", "player_name", "admin_name", "ip", "address", "weapon_defindex" }
        .All(c => PlayerErasureRules.ColumnAction(c) == ErasureColumnAction.Skip));
    Check("törlés: az admin neve oszlop felismerése", PlayerErasureRules.IsAdminNameColumn("admin_name") && !PlayerErasureRules.IsAdminNameColumn("player_name"));
    Check("törlés: szám-oszlopba 0 kerül, szövegbe „Console”", PlayerErasureRules.IsNumericType("bigint") && PlayerErasureRules.IsNumericType("INT")
        && !PlayerErasureRules.IsNumericType("varchar") && PlayerErasureRules.AnonymousAdmin == "Console");
    Check("törlés: MySQL-név idézése (kötőjel, visszafelé idézőjel)", PlayerErasureRules.Quote("k4-arenas") == "`k4-arenas`" && PlayerErasureRules.Quote("a`b") == "`a``b`");

    const string adminsJson = """
    {
      // megjegyzés
      "Rupa (tulajdonos)": { "identity": "76561198272568412", "flags": ["@css/root"], "immunity": 100 },
      "Régi alak": { "identity": "STEAM_1:0:156151342", "flags": ["@css/generic"] },
      "Haver": { "identity": "76561190000000001", "flags": ["@css/generic"], "immunity": 10 },
    }
    """;
    var (erasedJson, removed) = PlayerErasureRules.RemoveAdmin(adminsJson, 76561198272568412UL);
    var afterNames = erasedJson == null ? new List<string>()
        : System.Text.Json.JsonDocument.Parse(erasedJson).RootElement.EnumerateObject().Select(p => p.Name).ToList();
    var haverImmunity = erasedJson == null ? -1
        : System.Text.Json.JsonDocument.Parse(erasedJson).RootElement.GetProperty("Haver").GetProperty("immunity").GetInt32();
    Check("törlés: admins.json – a játékos minden bejegyzése kikerül (bármelyik alakban), a többi admin marad",
        removed.SequenceEqual(new[] { "Rupa (tulajdonos)", "Régi alak" }) && afterNames.SequenceEqual(new[] { "Haver" }) && haverImmunity == 10,
        erasedJson ?? "null");
    var (untouched, untouchedRemoved) = PlayerErasureRules.RemoveAdmin("""{ "Haver": { "identity": "76561190000000001" } }""", 76561198272568412UL);
    Check("törlés: admins.json – ha nincs benne, nem írja át", untouched == null && untouchedRemoved.Count == 0);
    Check("törlés: admins.json – olvashatatlan fájlhoz nem nyúl", PlayerErasureRules.RemoveAdmin("{ nem json", 76561198272568412UL).Json == null);

    // A kérések ugyanazok, mint a botban (src/services/arenaPlayerErasure.js): azonos azonosító, azonos SteamID.
    var botFile = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "..", "src", "services", "arenaPlayerErasure.js"));
    var botSource = File.Exists(botFile) ? File.ReadAllText(botFile) : "";
    Check("törlés: a plugin kérései a botéval egyeznek", botSource.Length > 0 && PlayerErasureRules.Requests.Count > 0
        && PlayerErasureRules.Requests.All(r => botSource.Contains($"{{ id: '{r.Id}', steamId64: '{r.SteamId}' }}")), botFile);
    Check("törlés: a kérések azonosítója egyedi", PlayerErasureRules.Requests.Select(r => r.Id).Distinct().Count() == PlayerErasureRules.Requests.Count);
}

Console.WriteLine(fails == 0 ? "Minden próba rendben." : $"{fails} hiba");
return fails == 0 ? 0 : 1;

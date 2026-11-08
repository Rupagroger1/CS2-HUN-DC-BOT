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

mm.Enqueue(1, 1000, null, 0);
mm.Enqueue(2, 1010, null, 0);
mm.Enqueue(3, 1020, null, 0);
mm.Enqueue(4, 1030, null, 0);
pairs = mm.TakePairs(freeArenas: 1, now: 10);
Check("csak 1 szabad aréna: 1 pár, a többiek várnak", pairs.Count == 1 && mm.Count == 2, string.Join(" ", pairs));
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

// Egy várakozó: nincs pár.
mm.Clear();
mm.Enqueue(9, 1000, null, 0);
Check("egyedül: nincs pár, vár", mm.TakePairs(10, 99999).Count == 0 && mm.Count == 1);
mm.Enqueue(9, 1111, null, 50);
Check("újra beállva a várakozás kezdete marad", mm.TakePairs(10, 0).Count == 0 && mm.Count == 1);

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

// --- A rangok felfedése TAB-ra (RankRevealGate.cs): lenyomáskor és fél mp múlva, nem minden képkockán ---
var gate = new RankRevealGate();
const ulong rupa = 76561198272568412, kopy = 76561198151118618;
Check("nem nyomja a TAB-ot: nincs üzenet", !gate.ShouldReveal(rupa, false, 0));
Check("TAB lenyomva: azonnal megy", gate.ShouldReveal(rupa, true, 1000));
var sentWhileHeld = 0;
for (var t = 1016; t < 1500; t += 16) if (gate.ShouldReveal(rupa, true, t)) sentWhileHeld++;
Check("az első fél mp-ben (30 képkocka) nem megy újra", sentWhileHeld == 0, sentWhileHeld.ToString());
Check("fél mp múlva még egyszer", gate.ShouldReveal(rupa, true, 1500));
sentWhileHeld = 0;
for (var t = 1516; t < 11000; t += 16) if (gate.ShouldReveal(rupa, true, t)) sentWhileHeld++;
Check("utána 10 mp-ig nyomva tartva sem (régen ~600 üzenet)", sentWhileHeld == 0, sentWhileHeld.ToString());
Check("elengedve nincs üzenet", !gate.ShouldReveal(rupa, false, 11016));
Check("újra lenyomva: megint azonnal", gate.ShouldReveal(rupa, true, 11032));
Check("két játékos egymástól függetlenül", gate.ShouldReveal(kopy, true, 11032) && !gate.ShouldReveal(rupa, true, 11048));
gate.Forget(kopy);
Check("kilépés után újra belépve: lenyomáskor megy", gate.ShouldReveal(kopy, true, 20000));

Console.WriteLine(fails == 0 ? "Minden próba rendben." : $"{fails} hiba");
return fails == 0 ? 0 : 1;

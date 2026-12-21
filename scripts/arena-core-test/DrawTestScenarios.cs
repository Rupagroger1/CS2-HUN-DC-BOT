// A dupla fegyverelővétel próbájának számlálója (game-server/plugin/CS2HUN/Arena/DrawTest.cs), kamu párbajokkal.
using CS2HUN.Arena;

internal static class DrawTestScenarios
{
    public static void Run(Action<string, bool, string> check)
    {
        const ulong anna = 1, bela = 2;
        string Text(IEnumerable<DrawMode> modes) => string.Join("", modes);

        // Az első szakasz: négyes blokkok, mindegyikben egy-egy A, P, E, N; a sorrend nem mindig ugyanaz.
        var plan = new DrawTest(new Random(5));
        var modes = Enumerable.Range(0, 80).Select(_ => plan.NextInstant()).ToList();
        var blocks = modes.Chunk(4).ToList();
        check("próba: minden blokkban egy-egy A, P, E, N",
            blocks.All(b => b.Order().SequenceEqual(new[] { DrawMode.A, DrawMode.P, DrawMode.E, DrawMode.N })), Text(modes));
        check("próba: a blokkok sorrendje váltakozik (nem tudni előre, melyik jön)", blocks.Select(Text).Distinct().Count() > 8, Text(modes));
        check("próba: az első szakaszban nincs körös párbaj", !plan.TakeRound(), "");

        // A jelzés a legutóbbi kiosztáshoz; ha az még túl friss, az előzőhöz.
        var t = new DrawTest(new Random(1));
        check("próba: kiosztás nélkül nincs mit jelezni", t.Flag(anna, 1000) == (TestFlag.Nothing, null), "");
        t.Note(anna, DrawMode.A, wasAlive: true, 10_000);
        t.Note(bela, DrawMode.A, wasAlive: false, 10_000);
        var (r1, g1) = t.Flag(anna, 11_500);
        check("próba: a jelzés a saját legutóbbi kiosztásához kerül", r1 == TestFlag.Counted && g1?.Number == 1, $"{r1} {g1}");
        check("próba: ugyanarra a kiosztásra csak egyszer számít", t.Flag(anna, 12_000).Result == TestFlag.Already, "");
        t.Note(anna, DrawMode.P, wasAlive: false, 20_000);
        t.Note(anna, DrawMode.A, wasAlive: true, 24_000);
        var (r2, g2) = t.Flag(anna, 24_300);
        check("próba: 0,3 mp-cel az új kiosztás után a jelzés még az előzőről szól", r2 == TestFlag.Counted && g2?.Number == 3 && g2.Mode == DrawMode.P, $"{r2} {g2}");
        var (r3, g3) = t.Flag(anna, 25_000);
        check("próba: utána az újat is jelezheti", r3 == TestFlag.Counted && g3?.Number == 4, $"{r3} {g3}");
        check("próba: túl régi kiosztásra nem vesz fel jelzést", t.Flag(bela, 10_000 + DrawTest.FlagWindowMs + 1).Result == TestFlag.Nothing, "");

        // Az állás: módonként, győztesként / halál után; a javított kiosztás nem számít.
        t.Note(anna, DrawMode.P, wasAlive: true, 40_000).Counts = false;
        check("próba: az állás sora", t.Summary() ==
            "A: 2 dupla / 3 kiosztás (67%; győztesként 2/2, halál után 0/1) | P: 1 dupla / 1 kiosztás (100%; győztesként 0/0, halál után 1/1) | kihagyva: 1", t.Summary());
        check("próba: üres állás", new DrawTest(new Random(1)).Summary() == "még nincs kiosztás", "");

        // Kieséses: a 2. duplánál, a már kiosztott tervből is; az A sosem esik ki; a kihagyott kiosztás jelzése nem számít.
        var f = new DrawTest(new Random(3));
        long at = 100_000;
        void Double(DrawMode mode, bool counts = true)
        {
            at += 5000;
            f.Note(anna, mode, wasAlive: true, at).Counts = counts;
            f.Flag(anna, at + 1000);
        }
        for (var i = 0; i < 8; i++) Double(DrawMode.A);
        Double(DrawMode.P);
        Double(DrawMode.P, counts: false);
        check("próba: egy dupla (és egy kihagyott) még nem ejt ki, az A sosem esik ki", Text(f.Active()) == "APEN", Text(f.Active()));
        f.NextInstant();
        Double(DrawMode.P);
        check("próba: a 2. duplánál kiesik, és a megkezdett blokkból is kimarad",
            Text(f.Active()) == "AEN" && Enumerable.Range(0, 40).Select(_ => f.NextInstant()).All(m => m != DrawMode.P), Text(f.Active()));
        foreach (var mode in new[] { DrawMode.E, DrawMode.E, DrawMode.N }) Double(mode);
        check("próba: amíg az N versenyben van, nem jön az utolsó szakasz", Text(f.Active()) == "AN", Text(f.Active()));
        Double(DrawMode.N);
        check("próba: P, E, N után az M és a K jön", Text(f.Active()) == "AMK", Text(f.Active()));

        // A K csak akkor jön, ha a kör újraindítható; különben kimarad, és nem akasztja meg a többit.
        var last = new List<DrawMode>();
        for (var i = 0; i < 60; i++) last.Add(f.TakeRound() ? DrawMode.K : f.NextInstant());
        check("próba: az utolsó szakaszban A, M, K egyenlő arányban", last.Count(m => m == DrawMode.K) is >= 18 and <= 21
            && Math.Abs(last.Count(m => m == DrawMode.A) - last.Count(m => m == DrawMode.M)) <= 1, Text(last));
        var noRound = Enumerable.Range(0, 40).Select(_ => f.NextInstant()).ToList();
        check("próba: ha a kör nem indítható újra, csak A és M", noRound.All(m => m is DrawMode.A or DrawMode.M)
            && Math.Abs(noRound.Count(m => m == DrawMode.A) - noRound.Count(m => m == DrawMode.M)) <= 1, Text(noRound));
        Double(DrawMode.M);
        Double(DrawMode.M);
        Double(DrawMode.K);
        Double(DrawMode.K);
        check("próba: ha minden kiesett, csak az A marad", Text(f.Active()) == "A" && !f.TakeRound() && f.NextInstant() == DrawMode.A, Text(f.Active()));
        check("próba: a kiesett mód az állásban is látszik", f.Summary().Contains("P: 2 dupla / 2 kiosztás (100%; győztesként 2/2, halál után 0/0) KIESETT"), f.Summary());

        // Mit csinál másképp egy mód.
        check("próba: a módok jelentése", DrawTest.AtFrameStart(DrawMode.P) && DrawTest.RoundEvent(DrawMode.E) && DrawTest.InSpawn(DrawMode.N)
            && DrawTest.AtFrameStart(DrawMode.M) && DrawTest.RoundEvent(DrawMode.M) && DrawTest.InSpawn(DrawMode.M) && DrawTest.InSpawn(DrawMode.K)
            && !DrawTest.AtFrameStart(DrawMode.A) && !DrawTest.RoundEvent(DrawMode.A) && !DrawTest.InSpawn(DrawMode.A), "");
    }
}

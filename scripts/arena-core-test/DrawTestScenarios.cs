// A dupla fegyverelővétel próbájának számlálója (game-server/plugin/CS2HUN/Arena/DrawTest.cs), kamu párbajokkal.
using CS2HUN.Arena;

internal static class DrawTestScenarios
{
    public static void Run(Action<string, bool, string> check)
    {
        const ulong anna = 1, bela = 2;
        string Text(IEnumerable<DrawMode> modes) => string.Join("", modes);

        // Az első szakasz: hármas blokkok, mindegyikben egy-egy A, P, M; a sorrend nem mindig ugyanaz.
        var plan = new DrawTest(new Random(5));
        var modes = Enumerable.Range(0, 60).Select(_ => plan.Next()).ToList();
        var blocks = modes.Chunk(3).ToList();
        check("próba: minden blokkban egy-egy A, P, M",
            blocks.All(b => b.Order().SequenceEqual(new[] { DrawMode.A, DrawMode.P, DrawMode.M })), Text(modes));
        check("próba: a blokkok sorrendje váltakozik (nem tudni előre, melyik jön)", blocks.Select(Text).Distinct().Count() >= 5, Text(modes));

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
        long at = 100_000;
        void Double(DrawTest test, DrawMode mode, bool counts = true)
        {
            at += 5000;
            test.Note(anna, mode, wasAlive: true, at).Counts = counts;
            test.Flag(anna, at + 1000);
        }
        var f = new DrawTest(new Random(3));
        for (var i = 0; i < 8; i++) Double(f, DrawMode.A);
        Double(f, DrawMode.P);
        Double(f, DrawMode.P, counts: false);
        check("próba: egy dupla (és egy kihagyott) még nem ejt ki, az A sosem esik ki", Text(f.Active()) == "APM", Text(f.Active()));
        f.Next();
        Double(f, DrawMode.P);
        var after = Enumerable.Range(0, 42).Select(_ => f.Next()).ToList();
        check("próba: ha a P kiesik, jön az E és az N is, a megkezdett blokkból is kimarad a P",
            Text(f.Active()) == "AMEN" && !after.Contains(DrawMode.P) && after.Count(m => m == DrawMode.E) >= 9 && after.Count(m => m == DrawMode.N) >= 9, Text(after));
        check("próba: a kiesett mód az állásban is látszik", f.Summary().Contains("P: 2 dupla / 2 kiosztás (100%; győztesként 2/2, halál után 0/0) KIESETT"), f.Summary());
        Double(f, DrawMode.E);
        Double(f, DrawMode.E);
        check("próba: utána az E is kieshet", Text(f.Active()) == "AMN", Text(f.Active()));
        Double(f, DrawMode.M);
        Double(f, DrawMode.M);
        check("próba: ha a P és az M is kiesett, vége (csak az A marad)", Text(f.Active()) == "A" && Enumerable.Range(0, 5).All(_ => f.Next() == DrawMode.A), Text(f.Active()));

        // Az M kiesik, a P nem: a P megy tovább az A ellen.
        var g = new DrawTest(new Random(4));
        Double(g, DrawMode.M);
        Double(g, DrawMode.M);
        check("próba: ha csak az M esik ki, a P marad az A mellett", Text(g.Active()) == "AP", Text(g.Active()));

        // Mit csinál másképp egy mód.
        check("próba: a módok jelentése", DrawTest.AtFrameStart(DrawMode.P) && DrawTest.RoundEvent(DrawMode.E) && DrawTest.RoundValues(DrawMode.N)
            && DrawTest.AtFrameStart(DrawMode.M) && DrawTest.RoundEvent(DrawMode.M) && DrawTest.RoundValues(DrawMode.M)
            && !DrawTest.AtFrameStart(DrawMode.A) && !DrawTest.RoundEvent(DrawMode.A) && !DrawTest.RoundValues(DrawMode.A)
            && !DrawTest.RoundEvent(DrawMode.P) && !DrawTest.RoundValues(DrawMode.P), "");
    }
}

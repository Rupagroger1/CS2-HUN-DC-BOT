// A dupla fegyverelővétel A/K próbájának számlálója (game-server/plugin/CS2HUN/Arena/DrawTest.cs), kamu párbajokkal.
using CS2HUN.Arena;

internal static class DrawTestScenarios
{
    public static void Run(Action<string, bool, string> check)
    {
        const ulong anna = 1, bela = 2;

        // A két mód aránya: minden kettes blokkban egy A és egy K; a sorrend nem mindig ugyanaz.
        var plan = new DrawTest(new Random(5));
        var modes = Enumerable.Range(0, 60).Select(_ => plan.NextMode()).ToList();
        var blocks = modes.Chunk(2).ToList();
        check("próba: 60 párbajból 30 A és 30 K, minden blokkban egy-egy",
            modes.Count(m => m == DrawMode.A) == 30 && blocks.All(b => b.Contains(DrawMode.A) && b.Contains(DrawMode.K)), string.Join("", modes));
        check("próba: a blokkok sorrendje váltakozik (nem tudni előre, melyik jön)",
            blocks.Count(b => b[0] == DrawMode.A) is > 5 and < 25, string.Join("", modes));

        // A jelzés a legutóbbi kiosztáshoz; ha az még túl friss, az előzőhöz.
        var t = new DrawTest(new Random(1));
        check("próba: kiosztás nélkül nincs mit jelezni", t.Flag(anna, 1000) == (TestFlag.Nothing, null), "");
        t.Note(anna, DrawMode.A, wasAlive: true, 10_000);
        t.Note(bela, DrawMode.A, wasAlive: false, 10_000);
        var (r1, g1) = t.Flag(anna, 11_500);
        check("próba: a jelzés a saját legutóbbi kiosztásához kerül", r1 == TestFlag.Counted && g1?.Number == 1, $"{r1} {g1}");
        check("próba: ugyanarra a kiosztásra csak egyszer számít", t.Flag(anna, 12_000).Result == TestFlag.Already, "");
        t.Note(anna, DrawMode.K, wasAlive: false, 20_000);
        t.Note(anna, DrawMode.A, wasAlive: true, 24_000);
        var (r2, g2) = t.Flag(anna, 24_300);
        check("próba: 0,3 mp-cel az új kiosztás után a jelzés még az előzőről szól", r2 == TestFlag.Counted && g2?.Number == 3 && g2.Mode == DrawMode.K, $"{r2} {g2}");
        var (r3, g3) = t.Flag(anna, 25_000);
        check("próba: utána az újat is jelezheti", r3 == TestFlag.Counted && g3?.Number == 4, $"{r3} {g3}");
        check("próba: túl régi kiosztásra nem vesz fel jelzést", t.Flag(bela, 10_000 + DrawTest.FlagWindowMs + 1).Result == TestFlag.Nothing, "");

        // Az állás: módonként, győztesként / halál után; a javított kiosztás nem számít.
        t.Note(anna, DrawMode.K, wasAlive: true, 40_000).Counts = false;
        check("próba: az állás sora", t.Summary() ==
            "A (mostani): 2 dupla / 3 kiosztás (67%; győztesként 2/2, halál után 0/1) | K (körös): 1 dupla / 1 kiosztás (100%; győztesként 0/0, halál után 1/1) | kihagyva: 1", t.Summary());
        check("próba: üres állás", new DrawTest(new Random(1)).Summary() ==
            "A (mostani): 0 dupla / 0 kiosztás (–; győztesként 0/0, halál után 0/0) | K (körös): 0 dupla / 0 kiosztás (–; győztesként 0/0, halál után 0/0)", "");

        // A fagyasztásos mód csak akkor jön, ha a körösnél is volt elég dupla; a javított kiosztás jelzése nem számít bele.
        var f = new DrawTest(new Random(3));
        long at = 100_000;
        DrawTest.Give Double(DrawMode mode, bool counts = true)
        {
            at += 5000;
            var give = f.Note(anna, mode, wasAlive: true, at);
            give.Counts = counts;
            f.Flag(anna, at + 1000);
            return give;
        }
        for (var i = 0; i < 8; i++) Double(DrawMode.A);
        for (var i = 0; i < DrawTest.FreezeAfter - 1; i++) Double(DrawMode.K);
        Double(DrawMode.K, counts: false);
        check("próba: a K-nál 2 dupla (és egy kihagyott) még nem hozza a fagyasztást",
            Enumerable.Range(0, 20).Select(_ => f.NextMode()).All(m => m != DrawMode.F), "");
        Double(DrawMode.K);
        var after = Enumerable.Range(0, 20).Select(_ => f.NextMode()).ToList();
        check("próba: a K 3. duplája után K és F váltakozik, fele-fele", after.Count(m => m == DrawMode.F) == 10 && after.Count(m => m == DrawMode.K) == 10, string.Join("", after));
        f.Note(anna, DrawMode.F, wasAlive: false, at + 10_000);
        check("próba: az F az állásban", f.Summary().Contains(" | F (körös, 1 mp fagyasztás): 0 dupla / 1 kiosztás (0%; győztesként 0/0, halál után 0/1) | kihagyva: 1"), f.Summary());
    }
}

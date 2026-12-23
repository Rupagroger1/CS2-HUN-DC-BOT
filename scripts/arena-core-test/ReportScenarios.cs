// A /report szabályai (ReportRules.cs): a beírt szövegből ki a játékos és mi a leírás, a frissen kilépettek listája, és hogy az
// emlékeztető sor ritkán jön.
using CS2HUN;

internal static class ReportScenarios
{
    private const ulong A = 76561190000000001, B = 76561190000000002, C = 76561190000000003;

    public static void Run(Action<string, bool, string> check)
    {
        Names(check);
        Notes(check);
        Leavers(check);
        Reminder(check);
    }

    private static void Names(Action<string, bool, string> check)
    {
        var players = new ReportTarget[] { new(A, "Matyi"), new(B, "Matyi 2"), new(C, "Kovács Bence") };
        string Of(string? query)
        {
            var (match, targets, note) = ReportRules.Resolve(query, players);
            return $"{match}:{string.Join(",", targets.Select(t => t.Name))}:{note}";
        }
        void Is(string name, string? query, string expected) => check($"jelentés: {name}", Of(query) == expected, Of(query));
        const string all = "None:Matyi,Matyi 2,Kovács Bence:";
        Is("név nélkül a teljes lista", "", all);
        Is("null is üres", null, all);
        Is("a pontos név előbbre való a részletnél", "matyi", "One:Matyi:");
        Is("névrészlet, kis- és nagybetű nem számít", "KOVÁCS", "One:Kovács Bence:");
        Is("több szavas név és leírás", "Kovács Bence falon át lő", "One:Kovács Bence:falon át lő");
        Is("a leghosszabb illő név nyer", "Matyi 2 aimbot", "One:Matyi 2:aimbot");
        Is("idézőjelben is", "\"Kovács Bence\"", "One:Kovács Bence:");
        Is("ha többre illik, közülük választ, a leírás megmarad", "mat falon át lő", "Many:Matyi,Matyi 2:falon át lő");
        Is("ha senkire nem illik, az egész a leírás", "valaki csal", all + "valaki csal");
        Is("egy betűből nem találgat", "a", all + "a");
    }

    private static void Notes(Action<string, bool, string> check)
    {
        check("jelentés: a leírás egy sor, vezérlőkarakter nélkül", ReportRules.CleanNote("  falon\n\tát \u0007 lő ") == "falon át lő", ReportRules.CleanNote("  falon\n\tát \u0007 lő ") ?? "null");
        check("jelentés: az üres leírás nincs", ReportRules.CleanNote(" \n ") == null && ReportRules.CleanNote(null) == null, "");
        var cut = ReportRules.CleanNote(new string('a', ReportRules.NoteLimit - 1) + "😀 tovább")!;
        check("jelentés: a hosszú leírás vágva, fél karakter nélkül", cut.Length == ReportRules.NoteLimit - 1 && !cut.Any(char.IsSurrogate), cut.Length.ToString());
    }

    private static void Leavers(Action<string, bool, string> check)
    {
        var left = new RecentLeavers();
        left.Left(A, "Első", 0);
        left.Left(B, "Második", 1_000);
        check("kilépettek: a legutóbbi elöl, jelölve", string.Join(",", left.List(2_000).Select(l => l.Name)) == "Második,Első" && left.List(2_000).All(l => l.Left), "");
        left.Returned(B);
        check("kilépettek: aki visszajött, nincs rajta", left.List(2_000).Select(l => l.Id).SequenceEqual(new[] { A }), "");
        left.Left(A, "Új név", 3_000);
        check("kilépettek: egy játékos egyszer, az utolsó nevével", left.List(4_000).Select(l => l.Name).SequenceEqual(new[] { "Új név" }), "");
        check("kilépettek: 10 perc után lekerül", left.List(3_000 + RecentLeavers.KeepMs).Any() && !left.List(3_001 + RecentLeavers.KeepMs).Any(), "");
        for (ulong i = 0; i < 20; i++) left.Left(C + i, $"J{i}", 5_000);
        check("kilépettek: legfeljebb " + RecentLeavers.Limit, left.List(5_000).Count() == RecentLeavers.Limit && left.List(5_000).First().Name == "J19", "");
    }

    private static void Reminder(Action<string, bool, string> check)
    {
        var reminder = new ReportReminder();
        reminder.Arrive(A, 0);
        check("emlékeztető: belépés után nem rögtön", !reminder.Take(A, ReportReminder.FirstMs - 1) && reminder.Take(A, ReportReminder.FirstMs), "");
        // Pályaváltás (újra belép): nem kezdi elölről.
        reminder.Arrive(A, ReportReminder.FirstMs + 1_000);
        var count = 0;
        for (var now = ReportReminder.FirstMs + 1_000; now < ReportReminder.FirstMs + 2 * 3_600_000L; now += 20_000)
        {
            if (reminder.Take(A, now)) count++;
        }
        check("emlékeztető: két óra alatt legfeljebb 4, pályaváltással is", count is >= 3 and <= 4, count.ToString());

        // A tippekkel együtt: soha nem jön kettő egymás után.
        var tips = new TipPicker();
        reminder = new ReportReminder();
        var list = Enumerable.Range(0, 30).Select(i => new ChatTip($"t{(char)('a' + i % 26)}{i}", true)).ToList();
        tips.Arrive(B, 0);
        reminder.Arrive(B, 0);
        var lines = new List<long>();
        for (long now = 0; now < 3 * 3_600_000L; now += 30_000)
        {
            if (reminder.Take(B, now))
            {
                tips.Delay(B, now);
                lines.Add(now);
            }
            else if (tips.Next(B, list, now) != null)
            {
                reminder.Delay(B, now);
                lines.Add(now);
            }
        }
        var gap = lines.Zip(lines.Skip(1), (x, y) => y - x).Min();
        check("emlékeztető: a tipp és az emlékeztető között legalább " + ReportReminder.GapMs / 60_000 + " perc", gap >= ReportReminder.GapMs, $"{gap / 1000} mp");
    }
}

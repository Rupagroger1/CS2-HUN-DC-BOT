// A saját játékoslista (Tab/TabRows.cs, TabView.cs) kamu adatokkal: ki melyik sorba kerül, mi látszik róla, mi megy ki, és
// hogy a tábla minden létszámnál eltakarja-e a gyári listát. A lista képei ugyanezekből a jelenetekből készülnek:
// „dotnet run --project scripts/arena-core-test -- --tab-scenes <fájl>”, utána scripts/hud/preview.js --panel cs2hun_tab.
using System.Text.Json;
using System.Text.RegularExpressions;
using CS2HUN;
using CS2HUN.Arena;
using CS2HUN.Hud;
using CS2HUN.Tab;

internal static class TabScenarios
{
    public static void Run(Action<string, bool, string> check, string langDir)
    {
        var text = HudScenarios.TextOf(langDir);
        Rows(check);
        View(check, text);
        Names_(check);
        Sizes(check, text);
        Sending(check, text);
        Everywhere(check, langDir);
    }

    // --- Kitalált játékosok -------------------------------------------------------------------------------------------
    private static readonly string[] Names =
    {
        "Rupa", "Bence", "nagyzoli", "MrKrisztián", "s1mpla", "Kovács Peti", "Dorka", "xX_Vadász_Xx", "Ákos", "Gergő87", "Lili", "TomiBácsi",
        "headhunter", "Márk", "Őzike", "f0rtuna", "Szabi", "Zalán03", "NoScope Józsi", "Viktor", "Panni", "Csabi", "Dani", "Zsófi",
        "árvíztűrő tükörfúrógép", "Imi", "Réka", "Laci", "Milán", "Fanni", "Sanyi", "Bíborka",
    };

    private static readonly int[] TierElo = { 5, 43, 83, 122, 163, 214, 290, 362, 431, 505, 598, 686, 764, 832, 880, 922, 962, 1040 };

    private static TabPlayer Player(int n, int? tier = null, PlayerRole role = PlayerRole.None, int? place = null, int streak = 0, int ping = 24, bool bot = false)
    {
        var t = tier ?? (n * 7 + 3) % 18;
        return new TabPlayer((ulong)n, Names[(n - 1) % Names.Length], role, bot ? null : t, bot ? null : TierElo[t] + n, place, (n * 5 + 2) % 34, (n * 3 + 1) % 29, streak, ping, bot);
    }

    // players játékos, ebből waiting vár, away szünetel; a többi párban, az 1-es arénától.
    private static TabScene Scene(int players, int waiting = 0, int away = 0, Func<int, TabPlayer>? make = null, int? minutes = 12, bool ended = false)
    {
        make ??= n => Player(n, role: n switch { 1 => PlayerRole.Owner, 4 => PlayerRole.Admin, 7 or 18 => PlayerRole.Vip, _ => PlayerRole.None },
            place: n switch { 3 => 1, 6 => 2, 11 => 3, _ => null }, streak: n % 5 == 3 ? n : 0, ping: n == 9 ? 168 : 24);
        var known = Enumerable.Range(1, players).Select(make).ToDictionary(p => p.Id);
        var dueling = players - waiting - away;
        var board = new TabRows();
        var duels = Enumerable.Range(0, dueling / 2).Select(i => (i + 1, (ulong)(2 * i + 1), (ulong)(2 * i + 2))).ToList();
        if (ended)
        {
            board.NoteEnd(2, 3, 4, 3, 1000);
            duels.RemoveAll(d => d.Item1 == 2);
        }
        var holders = dueling % 2 == 1 ? new Dictionary<ulong, int> { [(ulong)dueling] = dueling / 2 + 1 } : new Dictionary<ulong, int>();
        var present = Enumerable.Range(1, players - away).Select(n => (ulong)n).ToList();
        var resting = Enumerable.Range(players - away + 1, away).Select(n => (ulong)n).ToList();
        var (rows, rest) = board.Arrange(duels, holders, present, resting, 1500);
        return new TabScene(rows, rest, known, known.Values.Count(p => !p.Bot), players, minutes);
    }

    private static IEnumerable<(string Name, TabScene Scene, ulong Me)> Scenes()
    {
        yield return ("tab-01-egyedul", Scene(1, minutes: 14), 1);
        yield return ("tab-02-bottal", Scene(2, make: n => Player(n, tier: 8, role: PlayerRole.None, bot: n == 2)), 1);
        yield return ("tab-02-uj", Scene(3, make: n => n == 1 ? Player(1) with { Tier = null, Elo = null, Kills = 0, Deaths = 2 } : Player(n)), 1);
        yield return ("tab-06", Scene(6, waiting: 0, away: 1), 2);
        yield return ("tab-12", Scene(12, waiting: 1, away: 1, ended: true), 6);
        yield return ("tab-14-mind", Scene(14), 5);
        yield return ("tab-20", Scene(20, waiting: 2, away: 2), 9);
        yield return ("tab-26", Scene(26, waiting: 3, away: 3), 14);
        yield return ("tab-32-mind", Scene(32), 21);
        yield return ("tab-32-varakoznak", Scene(32, waiting: 32, minutes: null), 7);
        // Mind a 18 rang, sorban: 1-es aréna: Silver I és II … 9-es: Supreme és Global Elite.
        yield return ("tab-rangok", Scene(18, make: n => Player(n, tier: n - 1)), 18);
        yield return ("tab-statuszok", Scene(8, make: n => Player(n, tier: new[] { 17, 16, 15, 14, 13, 9, 5, 0 }[n - 1],
            role: n switch { 1 => PlayerRole.Owner, 2 or 5 => PlayerRole.Admin, 3 or 6 => PlayerRole.Vip, _ => PlayerRole.None },
            place: n <= 3 ? n : null, streak: n is 1 or 4 or 5 ? 3 + n * 2 : 0, ping: n == 8 ? 190 : 20)), 4);
        // A leghosszabb nevek, minden jellel egyszerre.
        yield return ("tab-hosszu", Scene(8, make: n => Player(n, tier: 16 + n % 2, role: (PlayerRole)(n % 4), place: 1 + n % 3, streak: 27, ping: 210) with
            { Name = n % 2 == 0 ? "WWWWWWWWWWWWWWWWWWWW" : "Árvíztűrő Tükörfúrógép", Elo = 2480, Kills = 128, Deaths = 117 }), 3);
    }

    // A játékos saját lapja: csak neki megy (CS2HUNPlugin, Tab/TabPanels.cs).
    private static HudPart Own(TabContent content, ulong me)
    {
        var part = new HudPart().With(TabIds.Root, TabIds.On).Say("ping", "24");
        if (content.Cells.TryGetValue(me, out var cell))
        {
            part.With(cell.Cell, TabIds.Mine);
            if (cell.Arena != null) part.With(cell.Arena, TabIds.Mine);
        }
        return part;
    }

    public static void WriteScenes(string file, string langDir)
    {
        var text = HudScenarios.TextOf(langDir);
        var scenes = Scenes().Select(s =>
        {
            var content = TabView.Compose(text, s.Scene);
            var ops = new TabState().Update(content.Part).Concat(new TabState().Update(Own(content, s.Me)));
            return new { name = s.Name, listed = s.Scene.Listed, ops = ops.Select(o => new { panel = o.Panel, cls = o.Class, on = o.On, text = o.Text }) };
        });
        File.WriteAllText(file, JsonSerializer.Serialize(scenes));
        Console.WriteLine($"Kész: {file}");
    }

    // --- Ki hol áll ---------------------------------------------------------------------------------------------------
    private static string Show(IEnumerable<TabRow> rows) => string.Join(" ", rows.Select(r => $"{r.Slot}:{r.Left}-{r.Right}{(r.Ended ? $"!{r.Winner}" : "")}"));

    private static void Rows(Action<string, bool, string> check)
    {
        var none = new Dictionary<ulong, int>();
        var ids = new ulong[] { 1, 2, 3, 4, 5 };
        var board = new TabRows();
        var (rows, rest) = board.Arrange(new[] { (2, 3UL, 4UL), (1, 1UL, 2UL) }, none, ids, new ulong[] { 9 }, 0);
        check("TAB: az 1-es aréna felül, a többi utána", Show(rows) == "1:1-2 2:3-4", Show(rows));
        check("TAB: aki nem játszik, a várakozók között, a szünetelő a végén", rest.SequenceEqual(new[] { new TabRest(5, false), new TabRest(9, true) }), string.Join(",", rest));

        board.NoteEnd(1, 1, 2, 2, 1000);
        (rows, rest) = board.Arrange(new[] { (2, 3UL, 4UL) }, new Dictionary<ulong, int> { [2] = 1 }, ids, Array.Empty<ulong>(), 1100);
        check("TAB: a párbaj vége után a pár még együtt, a győztes jelölve", Show(rows) == "1:1-2!2 2:3-4", Show(rows));
        check("TAB: a vesztes ilyenkor nincs a várakozók között is", rest.All(r => r.Id != 1), string.Join(",", rest));

        // A győztes új ellenfelet kap (a párbajban ő az A): az oldalán marad.
        (rows, _) = board.Arrange(new[] { (1, 2UL, 5UL), (2, 3UL, 4UL) }, none, ids, Array.Empty<ulong>(), 1500);
        check("TAB: a győztes az oldalán marad, csak az ellenfele cserélődik", Show(rows) == "1:5-2 2:3-4", Show(rows));
        (rows, _) = board.Arrange(new[] { (1, 5UL, 2UL), (2, 4UL, 3UL) }, none, ids, Array.Empty<ulong>(), 1600);
        check("TAB: ugyanaz a pár fordítva: a helyükön maradnak", Show(rows) == "1:5-2 2:3-4", Show(rows));

        // Lejárt az eredmény: a győztes vár a sorában, a vesztes a várakozók között.
        board = new TabRows();
        board.NoteEnd(1, 1, 2, 1, 0);
        (rows, rest) = board.Arrange(Array.Empty<(int, ulong, ulong)>(), new Dictionary<ulong, int> { [1] = 1 }, new ulong[] { 1, 2 }, Array.Empty<ulong>(), TabRows.ResultMs + 1);
        check("TAB: az eredmény után a győztes az arénájában vár", Show(rows) == "1:1-" && rest.Single().Id == 2, Show(rows));
        board.NoteEnd(1, 1, 2, 1, 10_000);
        (rows, rest) = board.Arrange(Array.Empty<(int, ulong, ulong)>(), none, new ulong[] { 1 }, new ulong[] { 2 }, 10_100);
        check("TAB: ha a vesztes szünetre ment, az eredmény eltűnik", rows.Count == 0 && rest.Count == 2, Show(rows));
        board.NoteEnd(3, 1, 2, null, 20_000);
        (rows, _) = board.Arrange(new[] { (1, 2UL, 3UL) }, none, ids, Array.Empty<ulong>(), 20_100);
        check("TAB: aki már újra játszik, nem látszik két helyen", rows.Count == 1 && Show(rows) == "1:2-3", Show(rows));

        // Véletlen menet: soha senki nincs két helyen, és senki nem vész el.
        var rng = new Random(7);
        board = new TabRows();
        var bad = "";
        for (var round = 0; round < 3000 && bad.Length == 0; round++)
        {
            var all = Enumerable.Range(1, 1 + rng.Next(32)).Select(n => (ulong)n).OrderBy(_ => rng.Next()).ToList();
            var away = all.Take(rng.Next(3)).ToList();
            var present = all.Skip(away.Count).ToList();
            var free = new Stack<ulong>(present);
            var duels = new List<(int, ulong, ulong)>();
            for (var slot = 1; slot <= 16 && free.Count >= 2; slot++)
            {
                if (rng.Next(4) > 0) duels.Add((slot, free.Pop(), free.Pop()));
            }
            var holders = free.Take(rng.Next(3)).ToDictionary(id => id, _ => 1 + rng.Next(16));
            if (rng.Next(2) == 0 && all.Count > 1) board.NoteEnd(1 + rng.Next(16), all[0], all[1], rng.Next(3) == 0 ? null : all[1], round * 700);
            (rows, rest) = board.Arrange(duels, holders, present, away, round * 700 + 50);
            var seen = rows.SelectMany(r => new[] { r.Left, r.Right }).OfType<ulong>().Concat(rest.Select(r => r.Id)).ToList();
            if (seen.Count != seen.Distinct().Count() || !seen.OrderBy(x => x).SequenceEqual(all.OrderBy(x => x))) bad = $"{round}. kör: {Show(rows)}";
            if (duels.Any(d => rows.All(r => r.Slot != d.Item1 || r.Ended))) bad = $"{round}. kör: hiányzó párbaj: {Show(rows)}";
        }
        check("TAB: 3000 véletlen állás: mindenki pontosan egyszer látszik", bad.Length == 0, bad);
    }

    // --- Mi látszik ---------------------------------------------------------------------------------------------------
    private static bool On(HudPart part, string panel, string name) => part.Classes.Contains((panel, name));

    private static void View(Action<string, bool, string> check, HudText text)
    {
        var classes = Enumerable.Range(0, 18).Select(t => TabIds.RankClass(Player(1, tier: t))).ToList();
        check("TAB: mind a 18 rangnak saját jelvénye van", classes.Distinct().Count() == 18 && classes[0] == "r-0" && classes[17] == "r-17", string.Join(",", classes));
        check("TAB: az új játékos és a bot jelvénye külön", TabIds.RankClass(Player(1) with { Tier = null }) == "r-new" && TabIds.RankClass(Player(1, bot: true)) == "r-bot", "");

        var scene = Scene(8, make: n => Player(n, tier: n, role: (PlayerRole)(n % 4), place: n == 5 ? 1 : n == 6 ? 12 : null, streak: n == 5 ? 9 : 2, ping: n == 7 ? 150 : 30));
        var part = TabView.Compose(text, scene).Part;
        check("TAB: a sorok a sorszámukkal", part.Texts["a1_num"] == "1" && part.Texts["a4_num"] == "4" && On(part, "a4", "shown") && !On(part, "a5", "shown"), "");
        check("TAB: név, rang, ELO és ölés–halál", part.Texts["a1l_name"] == "Rupa" && part.Texts["a1l_sub"] == "Silver II" && part.Texts["a1l_elo"] == "44"
            && part.Texts["a1l_kd"] == "7–4" && On(part, "a1l_rank", "r-1") && On(part, "a1l_sub", "f-silver"), $"{part.Texts["a1l_sub"]} {part.Texts["a1l_elo"]} {part.Texts["a1l_kd"]}");
        check("TAB: a státusz a lapon és a névnél (VIP, admin, tulajdonos)", On(part, "a1l", "vip") && On(part, "a1l_role", "vip") && On(part, "a1r", "admin") && On(part, "a2l", "owner")
            && !part.Classes.Any(c => c.Panel is "a2r" or "a2r_role" && c.Class is "vip" or "admin" or "owner" && c.Panel == "a2r"), "");
        check("TAB: érem csak a ranglista első három helyén", On(part, "a3l_medal", "m-1") && part.Texts["a3l_place"] == "1" && !part.Classes.Any(c => c.Panel == "a3r_medal"), "");
        check("TAB: láng csak sorozatnál, gyenge kapcsolat csak nagy pingnél", On(part, "a3l_fire", "shown") && part.Texts["a3l_streak"] == "9" && !On(part, "a1l_fire", "shown")
            && On(part, "a4l_net", "shown") && !On(part, "a1l_net", "shown"), "");

        var single = TabView.Compose(text, Scene(1)).Part;
        check("TAB: egyedül is négy sor, a szabad arénák üresek", On(single, "a4", "shown") && On(single, "a2", "free") && On(single, "a2l", "empty") && On(single, "a1r", "empty") && !On(single, "a1l", "empty"), "");
        var bot = TabView.Compose(text, Scene(2, make: n => Player(n, bot: n == 2))).Part;
        check("TAB: a botnak nincs ELO-ja, és a neve alatt „Bot”", bot.Texts["a1r_elo"] == "" && bot.Texts["a1r_sub"] == "Bot" && bot.Texts["players"] == "1", bot.Texts["a1r_sub"]);
        var fresh = TabView.Compose(text, Scene(2, make: n => Player(n) with { Tier = null, Elo = null })).Part;
        check("TAB: új játékos: nincs rangja, de tudjuk, hogy új", fresh.Texts["a1l_sub"] == "Új játékos" && fresh.Texts["a1l_elo"] == "" && !fresh.Classes.Any(c => c.Panel == "a1l_sub"), fresh.Texts["a1l_sub"]);

        var ended = TabView.Compose(text, Scene(6, ended: true)).Part;
        check("TAB: a párbaj végén a győztes és a vesztes jelölve", On(ended, "a2l", "winner") && On(ended, "a2r", "loser") && !On(ended, "a1l", "winner"), "");
        var rest = TabView.Compose(text, Scene(6, waiting: 1, away: 1));
        check("TAB: a várakozó és a szünetelő alul, a szünetelő jelölve", On(rest.Part, "w1", "shown") && !On(rest.Part, "w1", "resting") && On(rest.Part, "w2", "resting")
            && On(rest.Part, "w2_away", "shown") && On(rest.Part, "waiting", "shown") && rest.Cells[6] == ("w2", null) && rest.Cells[1] == ("a1l", "a1"), "");
        // Aki maga kérte, hogy nézzen, a szem jelet kapja; akit a tétlenség tett szünetre, a két sávot.
        var breaks = Scene(6, waiting: 1, away: 1);
        var paused = TabView.Compose(text, breaks with { Rest = breaks.Rest.Select(r => r with { Paused = true }).ToList() });
        check("TAB: a néző jele a szem, a szünetelőé a két sáv", On(rest.Part, "w2_away", "watching") && !On(rest.Part, "w1_away", "watching") && !On(paused.Part, "w2_away", "watching") && On(paused.Part, "w2_away", "shown"), "");
        check("TAB: a hátralévő idő csak ha tudjuk, legalább 1 perc", !On(TabView.Compose(text, Scene(2, minutes: null)).Part, "time_box", "shown")
            && TabView.Compose(text, Scene(2, minutes: 0)).Part.Texts["time"] == "1", "");
        check("TAB: a győzelem–vereség mérleg nem látszik", !part.Texts.Values.Any(v => v.Contains('%') || v.Contains("győzelem")), "");
    }

    private static void Names_(Action<string, bool, string> check)
    {
        check("TAB: rövid név változatlan", TabText.Fit("Rupa", 9) == "Rupa", TabText.Fit("Rupa", 9));
        var cut = TabText.Fit("WWWWWWWWWWWWWWWWWWWW", 9);
        check("TAB: a hosszú név a helyéhez vágva", cut.EndsWith('…') && TabText.Width(cut) <= 9 && cut.Length >= 8, cut);
        check("TAB: sortörés és fél jel nincs a névben", TabText.Fit("a\nb", 9) == "ab" && !char.IsHighSurrogate(TabText.Fit("aaaaaaaaaaaaa😀😀", 9)[^2]), "");
        check("TAB: üres név sem hiba", TabText.Fit(null, 9) == "" && TabText.Fit("", 0.1f) == "", "");
    }

    // --- Méretek ------------------------------------------------------------------------------------------------------
    // A gyári lista magassága (a játék saját elrendezéséből): fejléc, csapatonként legalább 130 képpont, 28 képpont soronként.
    private static int StockHeight(int players, int spectators)
    {
        var playing = players - spectators;
        var uneven = Math.Max(130, 28 * (playing - playing / 3) + 20) + Math.Max(130, 28 * (playing / 3) + 20);
        return 125 + uneven + (spectators > 0 ? 20 + 28 * spectators : 0) + 48;
    }

    private static void Sizes(Action<string, bool, string> check, HudText text)
    {
        var css = File.ReadAllText(Path.Combine("game-server", "workshop", "cs2hun_vote", "panorama", "styles", "custom_game", "cs2hun_tab.css"));
        int MinHeight(string prefix) => int.Parse(Regex.Match(css, $@"(?:^|\n){Regex.Escape(prefix)}\.board\s*\{{[^}}]*?min-height: (\d+)px").Groups[1].Value);
        var minimum = new Dictionary<string, int> { ["d1"] = MinHeight(""), ["d2"] = MinHeight(".d2 "), ["d3"] = MinHeight(".d3 "), ["tall"] = MinHeight(".tab.tall "), ["few"] = MinHeight(".tab.few ") };
        var problems = new List<string>();
        var used = new HashSet<int>();
        for (var players = 1; players <= 32; players++)
        {
            for (var away = 0; away <= Math.Min(players, 6); away++)
            {
                for (var waiting = 0; waiting <= players - away; waiting++)
                {
                    var scene = Scene(players, waiting, away);
                    var content = TabView.Compose(text, scene);
                    var rows = Math.Max(TabView.MinRows, scene.Rows.Select(r => r.Slot).DefaultIfEmpty(0).Max());
                    var height = Math.Max(TabView.HeightOf(TabView.Sizes[content.Size - 1], rows, scene.Rest.Count),
                        minimum[new[] { "tall", "few" }.FirstOrDefault(c => On(content.Part, TabIds.Root, c)) ?? $"d{content.Size}"]);
                    used.Add(content.Size);
                    if (height > 1080) problems.Add($"{players}/{waiting}/{away}: {height} képpont nem fér ki");
                    // A gyári lista közepe 30 képponttal a képernyő közepe alatt van, a tábláé a margójával (a kliens a felét vagy
                    // az egészét számolja: mindkettőre jó kell legyen).
                    var stock = StockHeight(players, away) / 2;
                    var margin = On(content.Part, TabIds.Root, "tall") ? 0 : 40;
                    foreach (var shift in new[] { margin / 2, margin })
                    {
                        var (top, bottom) = (540 + shift - height / 2, 540 + shift + height / 2);
                        if (top > Math.Max(0, 570 - stock) || bottom < Math.Min(1080, 570 + stock)) problems.Add($"{players}/{waiting}/{away}: {top}–{bottom}, gyári {570 - stock}–{570 + stock}");
                    }
                    if (content.Cells.Count != players) problems.Add($"{players}/{waiting}/{away}: {content.Cells.Count} látszik");
                }
            }
        }
        check("TAB: 1–32 játékos, minden megoszlás: kifér, mindenki látszik, és a gyári listát eltakarja", problems.Count == 0, string.Join(" | ", problems.Take(4)));
        check("TAB: mind a három méret használatban", used.Count == 3, string.Join(",", used));
    }

    // --- Mi megy ki ---------------------------------------------------------------------------------------------------
    private static void Sending(Action<string, bool, string> check, HudText text)
    {
        var state = new TabState();
        var first = state.Update(TabView.Compose(text, Scene(12, waiting: 1, away: 1)).Part);
        check("TAB: változatlan állásnál semmi nem megy ki", state.Update(TabView.Compose(text, Scene(12, waiting: 1, away: 1)).Part).Count == 0, $"{first.Count} az első");
        var changed = state.Update(TabView.Compose(text, Scene(12, waiting: 1, away: 1, ended: true)).Part);
        check("TAB: egy párbaj végén csak a győztes és a vesztes jele", changed.Count == 2, string.Join(" ", changed.Select(o => $"{o.Panel}.{o.Class}")));
        var fewer = state.Update(TabView.Compose(text, Scene(2)).Part);
        check("TAB: aki eltűnt, annak a helye kikapcsol", fewer.Contains(HudOp.ForClass("a5", "shown", false)) && fewer.Contains(HudOp.ForClass("w1", "shown", false)), "");
        var all = state.Everything();
        check("TAB: az új entitás csak az érvényeset kapja", all.All(o => o.Text != null || o.On) && all.Contains(HudOp.ForClass("a1", "shown", true)), "");
        var replay = new TabState();
        var own = new HudPart().With("a1l", TabIds.Mine);
        replay.Update(own);
        replay.Update(new HudPart());
        check("TAB: a saját keret az új helyre költözik, a régi kikapcsol", replay.Everything(all: true).SequenceEqual(new[] { HudOp.ForClass("a1l", TabIds.Mine, false) }), "");
    }

    private static void Everywhere(Action<string, bool, string> check, string langDir)
    {
        foreach (var language in new[] { "hu", "en" })
        {
            var text = HudScenarios.TextOf(langDir, language);
            var problem = "";
            try
            {
                foreach (var scene in Scenes()) TabView.Compose(text, scene.Scene);
            }
            catch (Exception error)
            {
                problem = error.Message;
            }
            check($"TAB: minden szövege megvan ({language})", problem.Length == 0, problem);
        }
    }
}

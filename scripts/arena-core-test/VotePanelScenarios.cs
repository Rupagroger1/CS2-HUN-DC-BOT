// A kattintható pályaszavazás paneljének élő része (Hud/HudVote.cs) kamu szavazással: sávok, óra, vezető sor, eredmény.
// A képei ugyanezekből a jelenetekből készülnek: „dotnet run --project scripts/arena-core-test -- --vote-scenes <fájl>”,
// utána scripts/hud/preview.js --panel cs2hun_vote.
using System.Text.Json;
using CS2HUN.Hud;
using CS2HUN.Tab;

internal static class VotePanelScenarios
{
    private const string Stay = "Maradjon ez a pálya (+15 perc)";
    private static readonly string[] Six = { "redline", "am_mirage", "am_banana_kat", "am_winterbound", "am_forgotten_yard", Stay };
    private static readonly string[] Ten = { "redline", "am_mirage", "am_banana_kat", "am_winterbound", "am_forgotten_yard", "aim_map", "1v1_arena_mirage", "am_water", "am_nuke_remastered_2026", Stay };

    // Voted: melyik sorra szavazott, aki nézi (0: még nem). Winner: a nyertes sor (0: még tart).
    private sealed record Shot(string Name, VoteScene Scene, int Voted = 0, int Winner = 0, bool Ours = true);

    private static IEnumerable<Shot> Shots() => new Shot[]
    {
        new("szavazas-indul", new VoteScene(Six, new[] { 0, 0, 0, 0, 0, 0 }, 9, 30, 30, false)),
        new("szavazas-kozben", new VoteScene(Six, new[] { 3, 1, 0, 2, 0, 0 }, 9, 17, 30, false)),
        new("szavazas-szavaztam", new VoteScene(Six, new[] { 4, 1, 0, 3, 0, 1 }, 10, 8, 30, false), Voted: 4),
        new("szavazas-vege-kozel", new VoteScene(Six, new[] { 4, 1, 0, 4, 0, 1 }, 11, 3, 30, false), Voted: 1),
        new("szavazas-nyertes", new VoteScene(Six, new[] { 5, 1, 0, 3, 0, 1 }, 10, 0, 30, true), Voted: 4, Winner: 1),
        new("szavazas-nyertes-sajat", new VoteScene(Six, new[] { 1, 0, 0, 0, 0, 7 }, 8, 0, 30, true), Voted: 6, Winner: 6),
        new("szavazas-tiz", new VoteScene(Ten, new[] { 3, 1, 0, 2, 0, 9, 0, 1, 0, 4 }, 24, 21, 30, false), Voted: 6),
        new("szavazas-tartalek", new VoteScene(Six, new[] { 3, 1, 0, 2, 0, 0 }, 9, 17, 30, false), Voted: 1, Ours: false),
    };

    // Amit a RockTheVote 2.4.0 küld a panelnek (CustomHud.cs: ApplyGlobalContent, UpdateTimer, SetVotedRow, ShowWinner).
    private static IEnumerable<HudOp> Rtv(Shot shot)
    {
        yield return HudOp.ForText("rtv_header", "Szavazz a következő pályára:");
        yield return HudOp.ForText("rtv_timer", shot.Scene.SecondsLeft > 0 ? shot.Scene.SecondsLeft.ToString() : "");
        yield return HudOp.ForClass("rtv_vote_close", "rtv-row-hidden", shot.Winner > 0);
        for (var row = 1; row <= HudVote.MaxRows; row++)
        {
            var used = row <= shot.Scene.Options.Count;
            yield return HudOp.ForText($"rtv_option_{row}", used ? $"{row}. {shot.Scene.Options[row - 1]}" : "");
            yield return HudOp.ForText($"rtv_count_{row}", used ? shot.Scene.Votes[row - 1].ToString() : "");
            yield return HudOp.ForClass($"rtv_vote_{row}", "rtv-row-hidden", !used);
        }
        if (shot.Voted > 0) yield return HudOp.ForClass($"rtv_vote_{shot.Voted}", "rtv-row-voted", true);
        if (shot.Winner > 0) yield return HudOp.ForClass($"rtv_vote_{shot.Winner}", "rtv-row-winner", true);
    }

    public static void WriteScenes(string file, string langDir)
    {
        var text = HudScenarios.TextOf(langDir);
        var scenes = Shots().Select(shot => new
        {
            name = shot.Name,
            ops = Rtv(shot).Concat(shot.Ours ? new TabState().Update(HudVote.Compose(text, shot.Scene)) : new List<HudOp>())
                .Select(o => new { panel = o.Panel, cls = o.Class, on = o.On, text = o.Text }),
        });
        File.WriteAllText(file, JsonSerializer.Serialize(scenes));
        Console.WriteLine($"Kész: {file}");
    }

    private static bool On(HudPart part, string panel, string name) => part.Classes.Contains((panel, name));
    private static string Show(IEnumerable<HudOp> ops) => string.Join(" ", ops.Select(o => o.Text != null ? $"{o.Panel}=„{o.Text}”" : $"{o.Panel}.{o.Class}:{(o.On ? "be" : "ki")}"));

    public static void Run(Action<string, bool, string> check, string langDir)
    {
        var text = HudScenarios.TextOf(langDir);
        check("szavazópanel: a sáv lépései (senki, egy a sokból, fele, mindenki)", HudVote.Step(0, 9, 20) == 0 && HudVote.Step(1, 60, 20) == 1
            && HudVote.Step(5, 10, 20) == 10 && HudVote.Step(9, 9, 20) == 20 && HudVote.Step(12, 9, 20) == 20 && HudVote.Step(3, 0, 20) == 0, "");

        var part = HudVote.Compose(text, new VoteScene(Six, new[] { 3, 1, 0, 3, 0, 0 }, 14, 15, 30, false));
        check("szavazópanel: a vezető sorok kiemelve (holtversenynél mind), a szavazat nélküliek halványan",
            On(part, "rtv_vote_1", "lead") && On(part, "rtv_vote_4", "lead") && !On(part, "rtv_vote_2", "lead") && On(part, "rtv_vote_3", "none") && !On(part, "rtv_vote_1", "none"), "");
        check("szavazópanel: a sáv a szavazók számához mér (3 a 14-ből: 4/20), a nulla sávja üres",
            On(part, "vote_share_1", "s-4") && On(part, "vote_share_2", "s-1") && !part.Classes.Any(c => c.Panel == "vote_share_3"), "");
        check("szavazópanel: az óra a felénél, a szöveg: hány szavazat van meg", On(part, "vote_time", "t-15") && part.Texts["vote_sub"] == "7 / 14 szavazat"
            && !On(part, "vote_clock", "last") && part.Texts["vote_name_6"] == Stay, part.Texts["vote_sub"]);
        check("szavazópanel: 7 sorig a rendes, afölött az alacsonyabb sorok", !On(part, HudVote.Dialog, "many")
            && On(HudVote.Compose(text, new VoteScene(Ten, new int[10], 9, 30, 30, false)), HudVote.Dialog, "many"), "");

        var state = new TabState();
        state.Update(part);
        var next = state.Update(HudVote.Compose(text, new VoteScene(Six, new[] { 3, 1, 0, 4, 0, 0 }, 14, 15, 30, false)));
        check("szavazópanel: egy új szavazatnál csak a változás megy ki", next.Count is > 0 and <= 5 && next.All(o => o.Panel is "vote_sub" or "rtv_vote_1" or "vote_share_4"), Show(next));
        check("szavazópanel: változás nélkül semmi", state.Update(HudVote.Compose(text, new VoteScene(Six, new[] { 3, 1, 0, 4, 0, 0 }, 14, 15, 30, false))).Count == 0, "");

        var done = HudVote.Compose(text, new VoteScene(Six, new[] { 3, 1, 0, 4, 0, 0 }, 14, 0, 30, true));
        check("szavazópanel: ha eldőlt, a cím is ezt mondja, és az óra megáll", On(done, HudVote.Dialog, "decided") && done.Texts["rtv_header"] == "Eldőlt a szavazás"
            && !done.Classes.Any(c => c.Panel is "vote_time" or "vote_clock"), done.Texts["rtv_header"]);
        check("szavazópanel: az utolsó másodpercek jelölve", On(HudVote.Compose(text, new VoteScene(Six, new int[6], 9, 5, 30, false)), "vote_clock", "last"), "");
        var late = HudVote.Compose(text, new VoteScene(Six, new[] { 2, 0, 0, 0, 0, 0 }, 1, 10, 30, false));
        check("szavazópanel: ha egy szavazó már kilépett, a szavazat nem több a szavazóknál", late.Texts["vote_sub"] == "2 / 2 szavazat" && On(late, "vote_share_1", "s-20"), late.Texts["vote_sub"]);

        foreach (var language in new[] { "hu", "en" })
        {
            var bad = Shots().SelectMany(s => HudVote.Compose(HudScenarios.TextOf(langDir, language), s.Scene).Texts).Where(t => t.Value.Contains('{') || t.Value.EndsWith('…')).ToList();
            check($"szavazópanel ({language}): nincs kitöltetlen vagy levágott szöveg", bad.Count == 0, string.Join("; ", bad));
        }
    }
}

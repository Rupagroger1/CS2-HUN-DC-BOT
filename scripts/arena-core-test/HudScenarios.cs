// Az új középső panelek (Hud/HudState.cs, HudViews.cs, HudEntryView.cs) kamu adatokkal: mit küld a szerver, mit ír ki egy panel,
// melyik gomb mit jelent. A panelek képei ugyanezekből az adatokból készülnek: „dotnet run --project scripts/arena-core-test
// -- --hud-scenes <fájl>” kiírja őket, a scripts/hud/preview.js lerajzolja.
using System.Text.Json;
using CS2HUN;
using CS2HUN.Arena;
using CS2HUN.Hud;

internal static class HudScenarios
{
    public static HudText TextOf(string langDir, string language = "hu")
    {
        var lang = JsonDocument.Parse(File.ReadAllText(Path.Combine(langDir, $"{language}.json"))).RootElement;
        return (key, args) => string.Format(lang.GetProperty(key).GetString()!, args);
    }

    public static void Run(Action<string, bool, string> check, string langDir)
    {
        var text = TextOf(langDir);
        Sending(check, text);
        Views(check, text);
        MenuScenarios.Run(check, text);
        Entry(check, text);
        Rules(check);
        Everywhere(check, langDir);
    }

    private static string Show(IEnumerable<HudOp> ops) =>
        string.Join(" ", ops.Select(o => o.Text != null ? $"{o.Panel}=„{o.Text}”" : $"{o.Panel}.{o.Class}:{(o.On ? "be" : "ki")}"));

    public static bool On(HudPart part, string panel, string name) => part.Classes.Contains((panel, name));

    // --- Mi megy ki a kliensnek ---------------------------------------------------------------------------------------
    private static void Sending(Action<string, bool, string> check, HudText text)
    {
        var human = new HudDuel("i-ak47", "AK-47", null, "Matyi", 913, 14, false, false, false, (3, 1));
        var slot = new HudSlot();
        var first = slot.Show(HudIds.Card, HudViews.Duel(text, human));
        check("panel: a megjelenés az utolsó, a szöveg előtte már kint van", first[^1] == HudOp.ForClass(HudIds.Card, HudIds.Shown, true)
            && first.Any(o => o.Panel == "card_title" && o.Text == "Matyi"), Show(first));
        var again = slot.Show(HudIds.Card, HudViews.Duel(text, human));
        check("panel: ugyanaz még egyszer: semmi nem megy ki", again.Count == 0, Show(again));
        var changed = slot.Show(HudIds.Card, HudViews.Duel(text, human with { Opponent = "Zoli" }));
        check("panel: csak ami változott (a név)", changed.Count == 1 && changed[0] == HudOp.ForText("card_title", "Zoli"), Show(changed));
        var lost = slot.Show(HudIds.Card, HudViews.Lost(text, "Zoli", (3, 2), false));
        check("panel: a rang jelvénye lekerül, a vereség jele és színe fel; az ellenfél neve nem mozdul", lost.Contains(HudOp.ForClass("card_hex", "r-14", false))
            && lost.Contains(HudOp.ForClass("card_hex", "i-loss", true)) && lost.Contains(HudOp.ForClass(HudIds.Card, HudIds.Loss, true)) && !lost.Any(o => o.Panel == "card_title"), Show(lost));
        var hidden = slot.Hide(HudIds.Card);
        check("panel: eltűnéskor csak a megjelenés kapcsol ki (a szöveggel együtt halványul)", hidden.Count == 1
            && hidden[0] == HudOp.ForClass(HudIds.Card, HudIds.Shown, false) && !slot.IsShown(HudIds.Card) && slot.Hide(HudIds.Card).Count == 0, Show(hidden));
        var covered = slot.Show(HudIds.Card, HudViews.Duel(text, human), visible: false);
        check("panel: nyitott menü alatt a tartalma cserélődik, de nem jelenik meg", covered.Count > 0 && !covered.Any(o => o.Class == HudIds.Shown && o.Panel == HudIds.Card)
            && !slot.IsShown(HudIds.Card), Show(covered));
        check("panel: a menü után előjön", slot.Reveal(HudIds.Card).SequenceEqual(new[] { HudOp.ForClass(HudIds.Card, HudIds.Shown, true) }) && slot.IsShown(HudIds.Card), "");

        // Más játékos ül a kilépő helyére: a kliensen minden az előzőé.
        slot.Show(HudIds.Card, HudViews.Lost(text, "Zoli", null, false));
        slot.Forget();
        var all = slot.Everything();
        check("új játékos a helyen: minden panel rejtve", HudIds.Sections.All(s => all.Contains(HudOp.ForClass(s, HudIds.Shown, false)))
            && !all.Any(o => HudIds.Sections.Contains(o.Panel) && o.Class == HudIds.Shown && o.On), Show(all));
        var next = slot.Show(HudIds.Card, HudViews.Duel(text, human));
        check("új játékos a helyen: az előző játékos színe és ikonja is lekerül", next.Contains(HudOp.ForClass(HudIds.Card, HudIds.Loss, false))
            && next.Contains(HudOp.ForClass("card_hex", "i-loss", false)), Show(next));
        var full = slot.Everything();
        check("újraküldés: előbb a szövegek, utána a kikapcsolt, a végén a bekapcsolt osztályok", full.FindLastIndex(o => o.Text != null) < full.FindIndex(o => o.Class != null)
            && full.FindLastIndex(o => o is { Class: not null, On: false }) < full.FindIndex(o => o is { Class: not null, On: true })
            && full[^1] == HudOp.ForClass(HudIds.Card, HudIds.Shown, true), Show(full));
        check("szöveg: sortörés és színkód nélkül, legfeljebb MaxText betű", HudPart.Clean(" a\nb\u0004c ") == "abc" && HudPart.Clean(new string('x', 300)).Length == HudPart.MaxText
            && HudPart.Clean(null) == "", "");
    }

    // --- A panelek szövege --------------------------------------------------------------------------------------------
    private static void Views(Action<string, bool, string> check, HudText text)
    {
        var human = new HudDuel("i-ak47", "AK-47", null, "Matyi", 913, 14, false, false, false, (3, 1));
        var duel = HudViews.Duel(text, human);
        check("párbaj: fegyver, ellenfél, a rangja, ELO, mérleg", duel.Texts["card_tag"] == "AK-47" && On(duel, "card_gun", "i-ak47") && duel.Texts["card_title"] == "Matyi"
            && On(duel, "card_hex", "r-14") && duel.Texts["card_sub"] == "913 ELO" && duel.Texts["card_num"] == "3–1" && On(duel, HudIds.Card, "record")
            && !On(duel, HudIds.Card, "special") && !On(duel, HudIds.Card, "state"), duel.Texts["card_sub"]);
        var special = HudViews.Duel(text, human with { Special = "NOSCOPE KÖR", Streak = 5 });
        check("különleges kör: a kör neve piros lapon; az ellenfél sorozata", special.Texts["card_tag"] == "NOSCOPE KÖR" && On(special, HudIds.Card, "special")
            && special.Texts["card_sub"] == "913 ELO · 5 győzelem sorban", special.Texts["card_sub"]);
        check("párbaj: a rövid sorozat nem kerül ki", !HudViews.Duel(text, human with { Streak = 2 }).Texts["card_sub"].Contains("sorban"), "");
        var first = HudViews.Duel(text, human with { Record = (0, 0) });
        check("első találkozás: szöveg, 0–0 mérleg nélkül", first.Texts["card_sub"] == "913 ELO · első találkozás" && !On(first, HudIds.Card, "record"), first.Texts["card_sub"]);
        var unknown = HudViews.Duel(text, human with { Elo = null, Tier = null, Record = null });
        check("nincs még adat az ellenfélről: csak a neve és az üres jelvény, nem találunk ki semmit", On(unknown, HudIds.Card, "no-sub") && !On(unknown, HudIds.Card, "record")
            && On(unknown, "card_hex", "r-new"), unknown.Texts["card_sub"]);
        var bot = HudViews.Duel(text, human with { Bot = true, Elo = null, Tier = null, Record = null, Streak = 9 });
        var shadow = HudViews.Duel(text, human with { Bot = true, Shadow = true, Elo = null, Tier = null, Record = null });
        check("bot és árnyék: megmondja, hogy nem számít, és saját jele van", bot.Texts["card_sub"] == "bot, nem számít az ELO-ba" && shadow.Texts["card_sub"] == "árnyék, nem számít az ELO-ba"
            && On(bot, "card_hex", HudIds.BotRank), bot.Texts["card_sub"]);
        var won = HudViews.Won(text, "Matyi", (4, 1), 3, false);
        var single = HudViews.Won(text, "Matyi", null, 1, true);
        check("győzelem: a szó zöld lapon, sorozat és mérleg; feladásnál megmondja", won.Texts["card_word"] == "Győzelem" && On(won, HudIds.Card, HudIds.Win) && On(won, HudIds.Card, "state")
            && won.Texts["card_more"] == "3 sorban" && won.Texts["card_num"] == "4–1" && won.Texts["card_title"] == "Matyi"
            && single.Texts["card_sub"] == "feladta a párbajt" && single.Texts["card_more"] == "" && !On(single, HudIds.Card, "record"), single.Texts["card_sub"]);
        var minus = HudViews.Points(text, false, "8,1", 872, null, Thresholds);
        check("pont: „−8,1” pirossal, és az út a következő rangig", minus.Texts["elo_delta"] == "−8,1" && On(minus, HudIds.Elo, "minus") && On(minus, "elo_next", "r-15")
            && !On(minus, "elo_fill", "p-0") && !On(minus, HudIds.Elo, "top"), "");
        check("pont: a legfelső rangnál nincs tovább", On(HudViews.Points(text, true, "3", 1200, null, Thresholds), HudIds.Elo, "top"), "");
        Road(check);
        var up = HudViews.RankUp(text, 11, "+12,4", 664);
        check("ranglépés: a rang jelvénye, neve, és a pont, amivel elérte", On(up, "rank_hex", "r-11") && up.Texts["rank_title"] == RankUpBanner.NameOf(11) && up.Texts["rank_sub"] == "664 ELO · +12,4"
            && !On(up, HudIds.Rank, "no-sub") && On(HudViews.RankUp(text, 11), HudIds.Rank, "no-sub"), up.Texts["rank_sub"]);
        var wait = HudViews.Waiting(text, new HudMe(868, 13, 7), false);
        var fresh = HudViews.Waiting(text, null, false);
        check("ellenfélkeresés: közben a saját rangja, ELO-ja, helye; az új játékosnál egy sor", wait.Texts["card_title"] == RankUpBanner.NameOf(13) && wait.Texts["card_sub"] == "868 ELO · 7. hely"
            && fresh.Texts["card_sub"] == "Az első párbajod után lesz ELO-d" && On(fresh, HudIds.Card, "solo") && On(fresh, "card_hex", "breathe"), wait.Texts["card_sub"]);
        var there = HudViews.StillThere(text);
        check("tétlenség: a szünet előtt „Itt vagy?”, egy sorban a teendővel", there.Texts["card_word"] == "Itt vagy?" && there.Texts["card_sub"] == "Mozdulj, különben szünet jön"
            && On(there, HudIds.Card, "solo") && On(there, "card_hex", "i-pause") && On(there, HudIds.Card, HudIds.Quiet), there.Texts["card_sub"]);
        var tally = HudViews.Tally(text, 4, 9, -31.25, 2);
        check("mérleg: mínusz pont", tally.Texts["tally_elo"].StartsWith('−') && On(tally, "tally_elo", "minus") && tally.Texts["tally_streak"] == "2", tally.Texts["tally_elo"]);
        var map = new MapTally();
        foreach (var win in new[] { true, true, true, false, true }) map.Add(5, win, 5);
        check("mérleg: a pálya leghosszabb sorozata", map.Take(5) is { Wins: 4, Losses: 1, BestStreak: 3 }, "");
    }

    // Az út a következő rangig: a sáv mindig a saját rang két határa között van.
    private static void Road(Action<string, bool, string> check)
    {
        check("út a következő rangig: a rang alján üres, a közepén fél", HudRoad.Of(870, 14, Thresholds) == new HudRoad(0, 15) && HudRoad.Of(895, 14, Thresholds) == new HudRoad(10, 15)
            && HudRoad.Of(20, 0, Thresholds) == new HudRoad(10, 1), $"{HudRoad.Of(895, 14, Thresholds)}");
        // A rangvédelem miatt az ELO a rang alsó határa alá is mehet; ilyenkor a sáv üres, nem mínusz.
        check("út a következő rangig: rangvédelem alatt üres, a legfelsőnél nincs", HudRoad.Of(860, 14, Thresholds) == new HudRoad(0, 15) && HudRoad.Of(1500, 17, Thresholds) == null
            && Enumerable.Range(0, 1300).All(elo => HudRoad.Of(elo, null, Thresholds) is not { } road || (road.Step is >= 0 and <= HudIds.RoadSteps && road.Next is >= 1 and <= 17)), "");
    }

    private static void Rules(Action<string, bool, string> check)
    {
        // 2026-12-24: a játék egész nap nem indított kört, és a panelek meg a TAB erre vártak: senkinél nem jöttek létre.
        var gate = new HudGate();
        check("felület: pálya nélkül nem jön létre", !gate.Ready(0) && !gate.Ready(long.MaxValue - 1), "");
        gate.MapStarted(1000);
        check("felület: ha a pályán nem indul kör, akkor is létrejön", !gate.Ready(1000 + HudGate.NoRoundWaitMs - 1) && gate.Ready(1000 + HudGate.NoRoundWaitMs) && !gate.RoundSeen, "");
        gate.MapStarted(0);
        gate.RoundStarted(3000);
        check("felület: a kör kezdete után rögtön (nem várja ki a kör nélküli időt)", !gate.Ready(3000) && gate.Ready(3000 + HudGate.AfterRoundMs) && gate.RoundSeen, "");
        gate.Created(4000);
        check("felület: ha létrejött és eltűnt, nem próbálja minden ütemben újra", !gate.Ready(4001) && gate.Ready(4000 + HudGate.AgainMs), "");
        gate.Failed(5000);
        check("felület: egy hiba után újra létrejön", !gate.Broken && !gate.Ready(5001) && gate.Ready(5000 + HudGate.RetryMs), "");
        for (var i = 1; i < HudGate.MaxFailures; i++) gate.Failed(6000);
        check("felület: ismétlődő hibánál a pálya végéig a régi megy", gate.Broken && !gate.Ready(long.MaxValue - 1), "");
        gate.MapEnded();
        check("felület: két pálya között nem jön létre", !gate.Broken && !gate.Ready(long.MaxValue - 1), "");
        gate.MapStarted(10_000);
        check("felület: a következő pályán újra megy", gate.Ready(10_000 + HudGate.NoRoundWaitMs), "");
        var late = new HudGate();
        late.Reloaded(500);
        check("felület: a pálya közben betöltött pluginnál rögtön", late.Ready(500), "");

        check("első kör: ha nem indult el, a plugin indítja", MatchStartRules.Next(0, false, 0) == MatchStartStep.Restart && MatchStartRules.Next(0, false, 2) == MatchStartStep.Restart, "");
        check("első kör: ha elindult, nincs teendő", MatchStartRules.Next(3.5f, false, 0) == MatchStartStep.Started && MatchStartRules.Next(3.5f, true, 9) == MatchStartStep.Started, "");
        check("első kör: a bemelegítés végét és a játékszabályt megvárja", MatchStartRules.Next(0, true, 0) == MatchStartStep.Wait && MatchStartRules.Next(null, false, 0) == MatchStartStep.Wait, "");
        check("első kör: néhány próba után nem próbálja tovább", MatchStartRules.Next(0, false, MatchStartRules.MaxAttempts) == MatchStartStep.GiveUp && MatchStartRules.Next(null, false, 5) == MatchStartStep.GiveUp, "");
        check("„Meccs kezdetéig”: csak a már elindult meccset védjük (előtte ettől nem indult el a kör)",
            !MatchStartRules.KeepStarted(0, false) && MatchStartRules.KeepStarted(12, false) && !MatchStartRules.KeepStarted(12, true), "");
        var invites = new DuelInvites();
        invites.Send(1, 2, 0);
        check("kihívás: a menü tudja, ki hívta ki", invites.InviterOf(2, 1000) == 1 && invites.InviterOf(1, 1000) == null && invites.InviterOf(2, DuelInvites.InviteMs + 1) == null, "");
    }

    // Minden jelenet mindkét nyelven: nincs kitöltetlen vagy levágott szöveg, és ami kint van, abban nincs üres cím.
    private static void Everywhere(Action<string, bool, string> check, string langDir)
    {
        foreach (var language in new[] { "hu", "en" })
        {
            var ops = Scenes(TextOf(langDir, language)).SelectMany(s => s.Slot.Everything().Select(o => (s.Name, Op: o))).ToList();
            var bad = ops.Where(o => o.Op.Text is { } t && (t.Contains('{') || t.Contains('}') || t.EndsWith('…'))).Select(o => $"{o.Name}: {o.Op.Panel}=„{o.Op.Text}”").ToList();
            check($"szövegek ({language}): nincs kitöltetlen vagy levágott", bad.Count == 0, string.Join("; ", bad));
            // A tulajdonos kérése (2026-12-20): az aréna száma egyik panelen sincs.
            var arena = ops.Where(o => o.Op.Text is { } t && System.Text.RegularExpressions.Regex.IsMatch(t, @"(aréna|arena)\s*\d", System.Text.RegularExpressions.RegexOptions.IgnoreCase)).ToList();
            check($"szövegek ({language}): az aréna száma sehol", arena.Count == 0, string.Join("; ", arena.Select(o => o.Op.Text)));
        }
    }

    public static readonly int[] Thresholds = { 40, 80, 120, 160, 200, 270, 340, 410, 480, 570, 660, 740, 810, 870, 920, 960, 1000 };

    // Minden panel, ahogy a játékos látja (név → panelek).
    // A belépési választó.
    private static void Entry(Action<string, bool, string> check, HudText text)
    {
        var full = new HudEntryScene(3, 0, 13);
        var own = HudEntryView.Compose(text, full);
        check("belépő: két nagy gomb", own.Clicks.Count == 2 && own.Clicks["entry_play"] == EntryPick.Play && own.Clicks["entry_watch"] == EntryPick.Watch, "");
        string Play(HudEntryScene scene) => HudEntryView.PlaySub(text, scene);
        check("belépő: tele arénáknál megmondja, hányan várnak", Play(full).Contains('3') && own.Part.Texts["entry_watch_s"].Contains("13"), Play(full));
        check("belépő: ha van szabad aréna vagy senki nem vár, nincs sor", Play(new(5, 1, 3)) == Play(new(0, 0, 4)) && !Play(new(5, 1, 3)).Contains('5'), Play(new(5, 1, 3)));
        check("belépő: ha nem megy párbaj, azt mondja", HudEntryView.WatchSub(text, new(0, 16, 0)) == text("cs2hun.hud_entry_watch_none"), "");
        var queued = HudViews.Waiting(text, null, false, (2, 5));
        check("sorban: a kártyán a helye és hogy hányan várnak", queued.Texts["card_title"].StartsWith("2.") && queued.Texts["card_sub"].Contains('5'), $"{queued.Texts["card_title"]} / {queued.Texts["card_sub"]}");
        check("néző: a kártya jele a szem", On(HudViews.Watching(text), "card_hex", "i-watch") && On(HudViews.WatchNext(text), "note_icon", "i-watch"), "");
    }

    public static List<(string Name, HudSlot Slot)> Scenes(HudText text)
    {
        var me = new HudMe(868, 13, 7);
        var human = new HudDuel("i-ak47", "AK-47", null, "Kovács Bence", 1042, 17, false, false, false, (3, 1));
        var list = new List<(string, HudSlot)>();
        void Add(string name, params (string Section, HudPart Part)[] parts)
        {
            var slot = new HudSlot();
            foreach (var (section, part) in parts) slot.Show(section, part);
            list.Add((name, slot));
        }

        Add("parbaj", (HudIds.Card, HudViews.Duel(text, human)));
        Add("parbaj-elozo-pont", (HudIds.Card, HudViews.Duel(text, human with { Opponent = "Matyi", Icon = "i-awp", Weapon = "AWP", Elo = 913, Tier = 14, Record = (0, 0) })),
            (HudIds.Elo, HudViews.Points(text, true, "12,4", 893, "fejlövés +1", Thresholds)));
        Add("parbaj-noscope", (HudIds.Card, HudViews.Duel(text, human with { Icon = "i-ssg08", Weapon = "SSG 08", Special = "NOSCOPE KÖR", Streak = 6 })));
        Add("parbaj-fejloves", (HudIds.Card, HudViews.Duel(text, human with { Icon = "i-m4a1_silencer", Special = "CSAK FEJLÖVÉS", Opponent = "xX_HosszúNevűJátékos_1998_Xx", Tier = 8, Elo = 512 })));
        Add("parbaj-kes", (HudIds.Card, HudViews.Duel(text, human with { Icon = "i-knife", Special = "KÉSKÖR", Elo = null, Tier = null, NewPlayer = true, Record = (0, 0) })));
        Add("parbaj-bot", (HudIds.Card, HudViews.Duel(text, human with { Icon = "i-deagle", Weapon = "Desert Eagle", Opponent = "Akani", Bot = true, Elo = null, Tier = null, Record = null })));
        Add("gyozelem", (HudIds.Card, HudViews.Won(text, "Kovács Bence", (4, 1), 3, false)), (HudIds.Elo, HudViews.Points(text, true, "9,8", 903, null, Thresholds)));
        Add("vereseg", (HudIds.Card, HudViews.Lost(text, "Kovács Bence", (3, 2), false)), (HudIds.Elo, HudViews.Points(text, false, "7,6", 688, null, Thresholds)));
        Add("dontetlen", (HudIds.Card, HudViews.Draw(text, 60)));
        Add("kereses", (HudIds.Card, HudViews.Waiting(text, me, false)));
        Add("kereses-regota", (HudIds.Card, HudViews.Waiting(text, me, true)));
        Add("itt-vagy", (HudIds.Card, HudViews.StillThere(text)));
        Add("szunet", (HudIds.Card, HudViews.Paused(text, true)));
        Add("szunet-afk", (HudIds.Card, HudViews.Paused(text, false)));
        Add("ranglepes", (HudIds.Card, HudViews.Duel(text, human)), (HudIds.Rank, HudViews.RankUp(text, 11, "+12,4", 664)));
        Add("palyavege", (HudIds.Tally, HudViews.Tally(text, 12, 5, 84.3, 6)));
        Add("kihivas", (HudIds.Card, HudViews.Duel(text, human)), (HudIds.Note, HudViews.Note("i-duel", text("cs2hun.hud_invite", "Matyi"), text("cs2hun.hud_invite_sub"))));
        Add("udvozlo", (HudIds.Hello, HudViews.Hello(text, "Matyi", key: true)), (HudIds.Card, HudViews.Waiting(text, null, false)));
        Add("belepo", (HudIds.Entry, HudEntryView.Compose(text, new HudEntryScene(0, 9, 7)).Part));
        Add("belepo-sor", (HudIds.Entry, HudEntryView.Compose(text, new HudEntryScene(12, 0, 16)).Part));
        Add("sorban", (HudIds.Card, HudViews.Waiting(text, me, false, (2, 5))));
        Add("nezo", (HudIds.Card, HudViews.Watching(text)));
        Add("parbaj-utan-nezo", (HudIds.Card, HudViews.Duel(text, human)), (HudIds.Note, HudViews.WatchNext(text)));
        foreach (var (name, shown) in MenuScenarios.Scenes(text)) Add(name, (HudIds.Menu, shown.Part));
        return list;
    }

    public static void WriteScenes(string file, string langDir)
    {
        var scenes = Scenes(TextOf(langDir)).Select(s => new
        {
            name = s.Name,
            ops = s.Slot.Everything().Select(o => new { panel = o.Panel, cls = o.Class, on = o.On, text = o.Text }),
        });
        File.WriteAllText(file, JsonSerializer.Serialize(scenes));
        Console.WriteLine($"Kész: {file}");
    }
}

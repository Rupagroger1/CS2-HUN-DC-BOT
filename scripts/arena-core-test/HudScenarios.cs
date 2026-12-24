// Az új középső panelek (Hud/HudState.cs, HudViews.cs, HudMenu.cs) kamu adatokkal: mit küld a szerver, mit ír ki egy panel,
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
        Menu(check, text);
        Rules(check);
        Everywhere(check, langDir);
    }

    private static string Show(IEnumerable<HudOp> ops) =>
        string.Join(" ", ops.Select(o => o.Text != null ? $"{o.Panel}=„{o.Text}”" : $"{o.Panel}.{o.Class}:{(o.On ? "be" : "ki")}"));

    private static bool On(HudPart part, string panel, string name) => part.Classes.Contains((panel, name));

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

    // --- A menü: melyik gomb mit jelent -------------------------------------------------------------------------------
    private static void Menu(Action<string, bool, string> check, HudText text)
    {
        var off = new HashSet<string> { "weapon_ssg08" };
        HudScreen Guns(bool refused = false) => HudMenu.Guns(text, Categories, c => c, k => ItemName(text, k), IconOf, k => !off.Contains(k), false, refused);
        var guns = HudMenu.Render(text, Guns());
        var keys = Categories.SelectMany(c => c.Weapons).ToList();
        check("menü: minden körnek van gombja, és a saját körét kapcsolja", keys.All(k => guns.Clicks.Values.Contains(new HudAction.Toggle(k)))
            && Categories.Count <= HudIds.Groups && Categories.All(c => c.Weapons.Count <= HudIds.TilesPerGroup), string.Join(", ", keys));
        var ssg = guns.Clicks.First(c => c.Value.Equals(new HudAction.Toggle("weapon_ssg08"))).Key;
        var ak = guns.Clicks.First(c => c.Value.Equals(new HudAction.Toggle("weapon_ak47"))).Key;
        check("menü: a kikapcsolt kör sötét, a bekapcsolt zöld", !On(guns.Part, ssg, "on") && On(guns.Part, ak, "on") && guns.Part.Texts[$"{ak}_t"] == "AK-47", "");
        check("menü: „Mind be” csak ha van kikapcsolt", guns.Clicks.ContainsKey("act_1"), "");
        off.Clear();
        check("menü: ha minden be van kapcsolva, nincs „Mind be”", !HudMenu.Render(text, Guns()).Clicks.ContainsKey("act_1"), "");
        check("menü: az utolsó kör kikapcsolásánál megmondja, miért nem", HudMenu.Render(text, Guns(refused: true)).Part.Texts["page_sub"].Contains("Legalább"), "");

        var skins = Skins(31);
        HudMenuView Skin(int page) => HudMenu.Render(text, HudMenu.SkinList(text, 7, skins, 4, false), page);
        var one = Skin(0);
        var last = Skin(2);
        check("skinlista: 31 skin három oldal, az utolsón 7 sor", one.Pages == 3 && last.Clicks.Keys.Count(k => k.StartsWith("row_")) == 7
            && last.Clicks["row_7"].Equals(new HudAction.PickSkin(7, 31, SkinCatalog.Labels(skins)[30])) && last.Part.Texts["page_no"] == "3 / 3", last.Part.Texts["page_no"]);
        check("skinlista: a kiválasztott meg van jelölve", On(one.Part, "row_4", "on") && one.Part.Texts["row_4_s"] == "kiválasztva" && !On(one.Part, "row_5", "on"), "");
        check("skinlista: a lapozás a széleken megáll", Skin(-1).PageIndex == 0 && Skin(9).PageIndex == 2, "");
        check("skinlista: vissza a fegyverekhez, és „Skin nélkül”; a címe a fegyver neve", one.Clicks["page_back"].Equals(new HudAction.Open(HudPage.Skins))
            && On(one.Part, "page_title", HudIds.Shown) && !On(guns.Part, "page_title", HudIds.Shown) && one.Clicks["act_2"] is HudAction.PickSkin { Paint: 0, Defindex: 7 } && On(one.Part, "nav_skins", "active"), "");
        var none = HudMenu.Render(text, HudMenu.SkinList(text, 7, new List<SkinChoice>(), null, false));
        check("skinlista: ha nincs skin, üzenet, és nincs mire kattintani", On(none.Part, "rows_empty", HudIds.Shown) && !none.Clicks.Keys.Any(k => k.StartsWith("row_") || k == "act_2"), "");

        var rivals = new[] { new HudRival(1, "Zoli", null, true), new HudRival(2, "Matyi", 913, true, 14), new HudRival(3, "Gergő", 1200, false, 17) };
        var duel = HudMenu.Render(text, HudMenu.Duel(text, rivals, 2, null, false));
        check("párbaj oldal: elöl, aki játszik (ELO szerint), és mindenki a saját kihívását kapja", duel.Clicks["row_1"].Equals(new HudAction.Challenge(2))
            && duel.Clicks["row_2"].Equals(new HudAction.Challenge(1)) && duel.Clicks["row_3"].Equals(new HudAction.Challenge(3))
            && On(duel.Part, "row_1_i", "r-14") && On(duel.Part, "row_2_i", "r-new") && !On(one.Part, "row_1_i", HudIds.Shown)
            && duel.Part.Texts["row_1_s"] == "következő ellenfeled" && duel.Part.Texts["row_3_s"] == "szünetel", string.Join(" | ", duel.Part.Texts.Where(t => t.Key.StartsWith("row_")).Select(t => t.Value)));
        check("párbaj oldal: válaszgombok csak ha kihívták", !duel.Clicks.ContainsKey("act_1")
            && HudMenu.Render(text, HudMenu.Duel(text, rivals, null, "Matyi", false)) is { } asked && asked.Clicks["act_1"].Equals(new HudAction.Answer(true)) && asked.Clicks["act_2"].Equals(new HudAction.Answer(false)), "");

        var me = HudMenu.Render(text, HudMenu.Me(text, new HudMe(868, 13, 7), Thresholds, false)).Part;
        check("statisztika: rang, ELO, helyezés, és az út a következő rangig", me.Texts["me_next"] == $"Még 2 ELO a következő rangig: {RankUpBanner.NameOf(14)}" && me.Texts["me_place"] == "7."
            && On(me, "me_fill", "p-19") && On(me, "me_goal", "r-14"), me.Texts["me_next"]);
        // A tulajdonos döntése (2026-11-01): a győzelmek és vereségek száma a játékban nem látszik, csak a weboldalon.
        check("statisztika: győzelem–vereség és arány nincs", !me.Texts.Keys.Any(k => k.StartsWith("me_win") || k.StartsWith("me_rate")), "");
        var fresh = HudMenu.Render(text, HudMenu.Me(text, new HudMe(null, null, null), Thresholds, false)).Part;
        var top = HudMenu.Render(text, HudMenu.Me(text, new HudMe(1300, 17, 1), Thresholds, false)).Part;
        check("statisztika: új játékos és a legfelső rang", fresh.Texts["me_next"].StartsWith("Az első") && fresh.Texts["me_rank"] == "Még nincs rangod" && On(fresh, "me_badge", "r-new")
            && On(fresh, "me", "no-road") && top.Texts["me_next"] == "Ennél nincs feljebb." && On(top, "me", "no-road"), top.Texts["me_next"]);
        check("menü: a fül játék közben „Néző”, nézőként és szünetben „Játék”", HudMenu.Render(text, HudMenu.Help(text, true)).Part.Texts["nav_pause_t"] == "Játék"
            && HudMenu.Render(text, HudMenu.Help(text, false)).Part.Texts["nav_pause_t"] == "Néző" && HudMenu.Render(text, HudMenu.Help(text, false)).Clicks["nav_pause"].Equals(new HudAction.Switch()), "");
        Entry(check, text);
        Looks(check, text);

        var report = HudMenu.Render(text, HudMenu.Report(text, new ReportTarget[] { new(2, "Matyi"), new(3, "Zoli", Left: true) }, 2, false, id => id == 2 ? 14 : null));
        check("jelentés: a listában a legutóbbi ellenfél és a kilépett is jelölve", report.Clicks["row_1"].Equals(new HudAction.Reported(2)) && report.Clicks["row_2"].Equals(new HudAction.Reported(3))
            && report.Part.Texts["row_1_s"] == text("cs2hun.hud_report_last") && report.Part.Texts["row_2_s"] == text("cs2hun.hud_report_left"), "");
        var why = HudMenu.Render(text, HudMenu.ReportReason(text, "Matyi", false));
        check("jelentés: minden oknak saját gombja van, és vissza lehet lépni", ReportRules.Reasons.Select((id, i) => why.Clicks[$"row_{i + 1}"].Equals(new HudAction.Reason(id))).All(ok => ok)
            && why.Clicks["page_back"].Equals(new HudAction.Open(HudPage.Report)) && report.Clicks["page_back"].Equals(new HudAction.Open(HudPage.Help)) && On(why.Part, "nav_help", "active") && why.Part.Texts["page_title"].Contains("Matyi"), why.Part.Texts["page_title"]);
        check("jelentés: a Segítség oldalról is nyílik", HudMenu.Render(text, HudMenu.Help(text, false)).Clicks["act_1"].Equals(new HudAction.Open(HudPage.Report)), "");

        // Amelyik gomb nincs kint, annak nincs jelentése (a késve érkező kattintás semmit nem csinál).
        var always = new[] { "nav_", "page_prev", "page_next" };
        foreach (var (name, view) in new[] { ("fegyverek", guns), ("skinlista", last), ("párbaj", duel), ("jelentés", report), ("jelentés oka", why) })
        {
            var ghost = view.Clicks.Keys.Where(k => !always.Any(k.StartsWith) && !On(view.Part, k, HudIds.Shown)).ToList();
            check($"menü ({name}): csak a látható gombnak van jelentése", ghost.Count == 0, string.Join(", ", ghost));
        }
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

    private static readonly int[] Thresholds = { 40, 80, 120, 160, 200, 270, 340, 410, 480, 570, 660, 740, 810, 870, 920, 960, 1000 };

    private static List<WeaponCategory> Categories => ArenaWeapons.Categories(ArenaConfig.DefaultRounds());

    private static string ItemName(HudText text, string key) => key.StartsWith("round_") ? text($"cs2hun.guns_item_{key}") : ArenaWeapons.MenuName(key);

    // A kör ikonja: a kör fegyvere (a késkörnek nincs: kés).
    private static string IconOf(string key) => HudIds.WeaponIcon(ArenaWeapons.PrefWeapon(ArenaConfig.DefaultRounds().First(r => ArenaWeapons.PrefKey(r) == key)));

    private static List<SkinChoice> Skins(int count) =>
        Enumerable.Range(1, count).Select(i => new SkinChoice(7, "weapon_ak47", i,
            "AK-47 | " + new[] { "Tűzkígyó", "Vulkán", "Neonlovas", "Aszimov", "Vörösvonal", "A véres sport", "Legszebb álmok", "Üres tár", "Jégbe zárva", "Fantomzavaró", "Homokvihar", "Elit építmény", "Olajfolt" }[(i - 1) % 13]))
            .ToList();

    // Minden panel, ahogy a játékos látja (név → panelek).
    // A WeaponPaints valódi tárgylistái a weboldal katalógusából (website/scripts/build-skin-catalog.mjs), a WeaponPaints alakjában.
    private static (List<SkinChoice> Skins, List<SkinChoice> Gloves, List<AgentChoice> Agents) RealLooks()
    {
        var path = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "..", "website", "public", "skin-data", "catalog.json"));
        var root = JsonDocument.Parse(File.ReadAllText(path)).RootElement;
        // „★ Karambit” → „Karambit (★)”, ahogy a WeaponPaints fájljában áll; a fázisok ott nincsenek a névben.
        string Head(JsonElement item) => item.GetProperty("l").GetString()! is var l && l.StartsWith("★ ") ? $"{l[2..]} (★)" : l;
        IEnumerable<SkinChoice> Of(JsonElement item) => item.GetProperty("skins").EnumerateArray().Select(s => new SkinChoice(item.GetProperty("d").GetInt32(),
            item.TryGetProperty("n", out var name) ? name.GetString()! : "", s[0].GetInt32(), $"{Head(item)} | {s[1].GetString()!.Split(" · ")[0]}"));
        var agents = new[] { ("t", 2), ("ct", 3) }.SelectMany(side => root.GetProperty("agents").GetProperty(side.Item1).EnumerateArray()
            .Select(a => new { team = side.Item2, model = a[0].GetString(), agent_name = a[1].GetString() }));
        return (root.GetProperty("groups").EnumerateArray().SelectMany(g => g.GetProperty("weapons").EnumerateArray()).Concat(root.GetProperty("knives").EnumerateArray()).SelectMany(Of).ToList(),
            root.GetProperty("gloves").EnumerateArray().SelectMany(Of).ToList(), SkinCatalog.ParseAgents(JsonSerializer.Serialize(agents)));
    }

    // Kés, kesztyű, ügynök a kattintható menüben (a tulajdonos kérése, 2026-12-24).
    private static void Looks(Action<string, bool, string> check, HudText text)
    {
        var (all, gloves, agents) = RealLooks();
        var tiles = HudMenu.Render(text, HudMenu.Skins(text, SkinWeapons(), false));
        check("skinek: a kés, a kesztyű és az ügynök is az új menüben nyílik", new[] { HudPage.Knives, HudPage.Gloves, HudPage.Agents }.All(page => tiles.Clicks.Values.Contains(new HudAction.Open(page))), "");

        var knives = SkinCatalog.Knives(all);
        check("kések: mind a 20, csillag nélkül, ábécében", knives.Count == 20 && knives[0].Title == "Árnyéktőr" && knives[1].Title == "Bajonett" && knives[^1].Title == "Zsigerelőkés" && knives.All(k => !k.Title.Contains('★')),
            string.Join(", ", knives.Select(k => k.Title)));
        var list = HudMenu.Render(text, HudMenu.Knives(text, knives, "weapon_knife_butterfly", false), HudMenu.AtChosen);
        var at = knives.FindIndex(k => k.WeaponName == "weapon_knife_butterfly");
        check("kések: a listát ott nyitja ki, ahol a mostani kése van", list.Pages == 2 && list.PageIndex == at / HudIds.Rows && On(list.Part, $"row_{at % HudIds.Rows + 1}", "on")
            && list.Part.Texts[$"row_{at % HudIds.Rows + 1}_t"] == "Pillangókés", $"{list.PageIndex}. lap");
        var first = HudMenu.Render(text, HudMenu.Knives(text, knives, null, false), HudMenu.AtChosen);
        check("kések: gyári késnél az első lap, semmi nincs megjelölve; a gyári külön gomb", first.PageIndex == 0 && !Enumerable.Range(1, 12).Any(i => On(first.Part, $"row_{i}", "on"))
            && first.Clicks["act_2"].Equals(new HudAction.PickKnife("weapon_knife", 0)) && first.Clicks["row_1"].Equals(new HudAction.PickKnife("weapon_knife_push", 516)) && On(first.Part, "nav_skins", "active"), "");
        var karambit = SkinCatalog.ForWeapon(all, 507);
        var fades = HudMenu.Render(text, HudMenu.SkinList(text, 507, karambit, 568, false, knife: true), HudMenu.AtChosen);
        check("késskin: a vissza a késekhez visz, a cím a kés neve", fades.Clicks["page_back"].Equals(new HudAction.Open(HudPage.Knives)) && fades.Part.Texts["page_title"] == "Karambit", fades.Part.Texts["page_title"]);
        var labels = SkinCatalog.Labels(karambit);
        check("késskin: nincs két egyforma nevű sor (a Doppler fázisa ki van írva)", labels.Distinct().Count() == labels.Count && labels.Contains("Doppler · Rubin"), string.Join(", ", labels));

        var kinds = SkinCatalog.Items(gloves);
        var glove = HudMenu.Render(text, HudMenu.Gloves(text, kinds, 5030, false), HudMenu.AtChosen);
        check("kesztyűk: előbb a típus, utána a skinje", kinds.Count == 8 && glove.Clicks.Values.OfType<HudAction.GloveSkins>().Count() == 8 && glove.Clicks["act_2"].Equals(new HudAction.PickGlove(0, 0)), $"{kinds.Count}");
        var sport = SkinCatalog.ForWeapon(gloves, 5030);
        var pairs = HudMenu.Render(text, HudMenu.GloveList(text, sport, sport[3].Paint, false), HudMenu.AtChosen);
        check("kesztyű skinje: a kiválasztott megjelölve, vissza a típusokhoz", On(pairs.Part, "row_4", "on") && pairs.Clicks["row_4"].Equals(new HudAction.PickGlove(5030, sport[3].Paint))
            && pairs.Clicks["page_back"].Equals(new HudAction.Open(HudPage.Gloves)), "");

        var side = SkinCatalog.AgentsOf(agents, 2);
        var agent = HudMenu.Render(text, HudMenu.Agents(text, 2, side, side[20].Model, false), HudMenu.AtChosen);
        check("ügynökök: oldalanként, a másik oldal egy gomb, a gyári egy másik", side.Count == 34 && agent.PageIndex == 1 && On(agent.Part, "row_9", "on") && agent.Clicks["act_1"].Equals(new HudAction.AgentSide(3))
            && agent.Clicks["act_2"].Equals(new HudAction.PickAgent(2, null)), $"{side.Count}, {agent.PageIndex}. lap");
    }

    // A belépési választó: a saját paneljén és (régebbi Workshop-csomagnál) a menü helyén ugyanaz a két lehetőség.
    private static void Entry(Action<string, bool, string> check, HudText text)
    {
        var full = new HudEntryScene(3, 0, 13);
        var own = HudEntryView.Compose(text, full, own: true);
        var plain = HudEntryView.Compose(text, full, own: false);
        check("belépő: a saját panel két nagy gombja", own.Section == HudIds.Entry && own.Clicks.Count == 2 && own.Clicks["entry_play"] == EntryPick.Play && own.Clicks["entry_watch"] == EntryPick.Watch, "");
        check("belépő: a menü helyén ugyanaz a két gomb, a menü fülei nélkül", plain.Section == HudIds.Menu && plain.Clicks.Count == 2 && plain.Clicks["row_1"] == EntryPick.Play && plain.Clicks["row_7"] == EntryPick.Watch
            && new[] { "guns", "skins", "duel", "me", "help", "pause", "close" }.All(tab => On(plain.Part, $"nav_{tab}", "button")), "");
        check("belépő: mindkettőn ugyanaz a szöveg", own.Part.Texts["entry_play_t"] == plain.Part.Texts["row_1_t"] && own.Part.Texts["entry_play_s"] == plain.Part.Texts["row_1_s"]
            && own.Part.Texts["entry_watch_t"] == plain.Part.Texts["row_7_t"] && own.Part.Texts["entry_watch_s"] == plain.Part.Texts["row_7_s"], "");
        string Play(HudEntryScene scene) => HudEntryView.PlaySub(text, scene);
        check("belépő: tele arénáknál megmondja, hányan várnak", Play(full).Contains('3') && own.Part.Texts["entry_watch_s"].Contains("13"), Play(full));
        check("belépő: ha van szabad aréna vagy senki nem vár, nincs sor", Play(new(5, 1, 3)) == Play(new(0, 0, 4)) && !Play(new(5, 1, 3)).Contains('5'), Play(new(5, 1, 3)));
        check("belépő: ha nem megy párbaj, azt mondja", HudEntryView.WatchSub(text, new(0, 16, 0)) == text("cs2hun.hud_entry_watch_none"), "");
        var queued = HudViews.Waiting(text, null, false, (2, 5));
        check("sorban: a kártyán a helye és hogy hányan várnak", queued.Texts["card_title"].StartsWith("2.") && queued.Texts["card_sub"].Contains('5'), $"{queued.Texts["card_title"]} / {queued.Texts["card_sub"]}");
        // Az új jel mellett a régi is rajta van: a régebbi csomagban az látszik.
        check("néző: a kártya jele a szem, a régi csomagban a keresésé", On(HudViews.Watching(text), "card_hex", "i-watch") && On(HudViews.Watching(text), "card_hex", "i-search")
            && On(HudViews.WatchNext(text), "note_icon", "i-watch") && On(HudViews.WatchNext(text), "note_icon", "i-search"), "");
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
        void Menu(string name, HudScreen screen, int page = 0) => Add(name, (HudIds.Menu, HudMenu.Render(text, screen, page).Part));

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
        Add("udvozlo", (HudIds.Hello, HudViews.Hello(text, "Matyi")), (HudIds.Card, HudViews.Waiting(text, null, false)));
        foreach (var (name, scene, own) in new[] { ("belepo", new HudEntryScene(0, 9, 7), true), ("belepo-sor", new HudEntryScene(12, 0, 16), true), ("belepo-regi-csomag", new HudEntryScene(0, 9, 7), false) })
        {
            var entry = HudEntryView.Compose(text, scene, own);
            Add(name, (entry.Section, entry.Part));
        }
        Add("sorban", (HudIds.Card, HudViews.Waiting(text, me, false, (2, 5))));
        Add("nezo", (HudIds.Card, HudViews.Watching(text)));
        Add("parbaj-utan-nezo", (HudIds.Card, HudViews.Duel(text, human)), (HudIds.Note, HudViews.WatchNext(text)));
        var off = new HashSet<string> { "weapon_ssg08", "weapon_glock", "round_knife" };
        Menu("menu-fegyverek", HudMenu.Guns(text, Categories, c => text($"cs2hun.hud_cat_{c}"), k => ItemName(text, k), IconOf, k => !off.Contains(k), false));
        Menu("menu-skinek", HudMenu.Skins(text, SkinWeapons(), false));
        var (all, gloves, agents) = RealLooks();
        Menu("menu-skinlista", HudMenu.SkinList(text, 7, SkinCatalog.ForWeapon(all, 7), 675, false));
        Menu("menu-kesek", HudMenu.Knives(text, SkinCatalog.Knives(all), "weapon_knife_karambit", false));
        Menu("menu-kesskin", HudMenu.SkinList(text, 507, SkinCatalog.ForWeapon(all, 507), 418, false, knife: true));
        Menu("menu-kesztyuk", HudMenu.Gloves(text, SkinCatalog.Items(gloves), 5030, false));
        Menu("menu-kesztyuskin", HudMenu.GloveList(text, SkinCatalog.ForWeapon(gloves, 5030), 10048, false));
        Menu("menu-ugynok-t", HudMenu.Agents(text, 2, SkinCatalog.AgentsOf(agents, 2), "tm_phoenix/tm_phoenix_variantg", false), HudMenu.AtChosen);
        Menu("menu-ugynok-ct", HudMenu.Agents(text, 3, SkinCatalog.AgentsOf(agents, 3), null, false));
        Menu("menu-parbaj", HudMenu.Duel(text, new[]
        {
            new HudRival(1, "Kovács Bence", 1042, true, 17), new HudRival(2, "Matyi", 913, true, 14), new HudRival(3, "Zoli", 655, true, 10), new HudRival(4, "Petra", null, true), new HudRival(5, "Gergő", 720, false, 11),
        }, null, "Matyi", false));
        Menu("menu-statisztika", HudMenu.Me(text, me with { Elo = 903, Tier = 14 }, Thresholds, false));
        Menu("menu-statisztika-uj", HudMenu.Me(text, new HudMe(null, null, null), Thresholds, false));
        Menu("menu-segitseg", HudMenu.Help(text, true));
        Menu("menu-jelentes", HudMenu.Report(text, new ReportTarget[]
        {
            new(1, "Kovács Bence"), new(2, "Gergő"), new(3, "Matyi"), new(4, "xX_HosszúNevűJátékos_1998_Xx"), new(5, "Zoli"), new(6, "Petra", Left: true),
        }, 1, false, id => id switch { 1 => 17, 2 => 11, 3 => 14, 4 => 8, 5 => 10, _ => null }));
        Menu("menu-jelentes-ok", HudMenu.ReportReason(text, "Kovács Bence", false));
        return list;
    }

    private static List<(int, string, string)> SkinWeapons() => new()
    {
        (7, "i-ak47", "AK-47"), (60, "i-m4a1_silencer", "M4A1-S"), (16, "i-m4a1", "M4A4"), (9, "i-awp", "AWP"), (40, "i-ssg08", "SSG 08"), (61, "i-usp_silencer", "USP-S"),
        (1, "i-deagle", "Desert Eagle"), (4, "i-glock", "Glock-18"), (64, "i-revolver", "R8 Revolver"),
    };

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

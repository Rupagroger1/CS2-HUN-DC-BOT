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
        var human = new HudDuel("i-ak47", "AK-47", null, "Matyi", 913, false, false, false, (3, 1));
        var slot = new HudSlot();
        var first = slot.Show(HudIds.Card, HudViews.Duel(text, human));
        check("panel: a megjelenés az utolsó, a szöveg előtte már kint van", first[^1] == HudOp.ForClass(HudIds.Card, HudIds.Shown, true)
            && first.Any(o => o.Panel == "card_title" && o.Text == "Matyi"), Show(first));
        var again = slot.Show(HudIds.Card, HudViews.Duel(text, human));
        check("panel: ugyanaz még egyszer: semmi nem megy ki", again.Count == 0, Show(again));
        var changed = slot.Show(HudIds.Card, HudViews.Duel(text, human with { Opponent = "Zoli" }));
        check("panel: csak ami változott (a név)", changed.Count == 1 && changed[0] == HudOp.ForText("card_title", "Zoli"), Show(changed));
        var lost = slot.Show(HudIds.Card, HudViews.Lost(text, "Zoli", (3, 2), false));
        check("panel: a régi ikon lekerül, az új és a szín fel", lost.Contains(HudOp.ForClass("card_icon", "i-ak47", false))
            && lost.Contains(HudOp.ForClass("card_icon", "i-loss", true)) && lost.Contains(HudOp.ForClass("card_tile", HudIds.Red, true)), Show(lost));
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
        check("új játékos a helyen: az előző játékos színe és ikonja is lekerül", next.Contains(HudOp.ForClass("card_tile", HudIds.Red, false))
            && next.Contains(HudOp.ForClass("card_icon", "i-loss", false)), Show(next));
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
        var human = new HudDuel("i-ak47", "AK-47", null, "Matyi", 913, false, false, false, (3, 1));
        var duel = HudViews.Duel(text, human);
        check("párbaj: fegyver, ellenfél, ELO, mérleg", duel.Texts["card_tag"] == "AK-47" && duel.Texts["card_title"] == "Matyi" && duel.Texts["card_sub"] == "913 ELO"
            && duel.Texts["card_num"] == "3–1" && On(duel, "card_side", HudIds.Shown) && !On(duel, "card_tile", HudIds.Red), duel.Texts["card_sub"]);
        var special = HudViews.Duel(text, human with { Special = "NOSCOPE KÖR", Streak = 5 });
        check("különleges kör: a kör neve piros csempén; az ellenfél sorozata", special.Texts["card_tag"] == "NOSCOPE KÖR" && On(special, "card_tile", HudIds.Red)
            && special.Texts["card_sub"] == "913 ELO · 5 győzelem sorban", special.Texts["card_sub"]);
        check("párbaj: a rövid sorozat nem kerül ki", !HudViews.Duel(text, human with { Streak = 2 }).Texts["card_sub"].Contains("sorban"), "");
        var first = HudViews.Duel(text, human with { Record = (0, 0) });
        check("első találkozás: szöveg, 0–0 mérleg nélkül", first.Texts["card_sub"] == "913 ELO · első találkozás" && !On(first, "card_side", HudIds.Shown), first.Texts["card_sub"]);
        var unknown = HudViews.Duel(text, human with { Elo = null, Record = null });
        check("nincs még adat az ellenfélről: üres alsor, nem találunk ki semmit", unknown.Texts["card_sub"] == "" && !On(unknown, "card_side", HudIds.Shown), unknown.Texts["card_sub"]);
        var bot = HudViews.Duel(text, human with { Bot = true, Elo = null, Record = null, Streak = 9 });
        var shadow = HudViews.Duel(text, human with { Bot = true, Shadow = true, Elo = null, Record = null });
        check("bot és árnyék: megmondja, hogy nem számít", bot.Texts["card_sub"] == "bot, nem számít az ELO-ba" && shadow.Texts["card_sub"] == "árnyék, nem számít az ELO-ba", bot.Texts["card_sub"]);
        var won = HudViews.Won(text, "Matyi", (4, 1), 3, false);
        var single = HudViews.Won(text, "Matyi", null, 1, true);
        check("győzelem: sorozat és mérleg; feladásnál megmondja", won.Texts["card_tag"] == "3 sorban" && won.Texts["card_num"] == "4–1" && !On(won, "card_tile", HudIds.Red)
            && single.Texts["card_sub"] == "Matyi feladta" && On(single, "card_tile", "no-tag") && !On(single, "card_side", HudIds.Shown), single.Texts["card_sub"]);
        var minus = HudViews.Points(text, false, "8,1", 872, null);
        check("pont: „−8,1”, megjegyzés nélkül a helye is eltűnik", minus.Texts["elo_delta"] == "−8,1" && On(minus, HudIds.Elo, "minus") && !On(minus, "elo_note", HudIds.Shown), "");
        var wait = HudViews.Waiting(text, new HudMe(868, 13, 7, 0, 0), false);
        check("ellenfélkeresés: közben a saját rangja, ELO-ja, helye", wait.Texts["card_sub"] == $"{RankUpBanner.NameOf(13)} · 868 ELO · 7. hely"
            && HudViews.Waiting(text, null, false).Texts["card_sub"] == "az első párbajod után lesz ELO-d", wait.Texts["card_sub"]);
        var tally = HudViews.Tally(text, 4, 9, -31.25, 2);
        check("mérleg: mínusz pont", tally.Texts["tally_elo"].StartsWith('−') && On(tally, "tally_elo", "minus") && tally.Texts["tally_streak"] == "2", tally.Texts["tally_elo"]);
        var map = new MapTally();
        foreach (var win in new[] { true, true, true, false, true }) map.Add(5, win, 5);
        check("mérleg: a pálya leghosszabb sorozata", map.Take(5) is { Wins: 4, Losses: 1, BestStreak: 3 }, "");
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
            && last.Clicks["row_7"].Equals(new HudAction.PickSkin(7, 31, SkinCatalog.ShortName(skins[30].PaintName))) && last.Part.Texts["page_no"] == "3 / 3", last.Part.Texts["page_no"]);
        check("skinlista: a kiválasztott meg van jelölve", On(one.Part, "row_4", "on") && one.Part.Texts["row_4_s"] == "kiválasztva" && !On(one.Part, "row_5", "on"), "");
        check("skinlista: a lapozás a széleken megáll", Skin(-1).PageIndex == 0 && Skin(9).PageIndex == 2, "");
        check("skinlista: vissza a fegyverekhez, és „Skin nélkül”", one.Clicks["act_1"].Equals(new HudAction.Open(HudPage.Skins))
            && one.Clicks["act_2"] is HudAction.PickSkin { Paint: 0, Defindex: 7 } && On(one.Part, "nav_skins", "active"), "");
        var none = HudMenu.Render(text, HudMenu.SkinList(text, 7, new List<SkinChoice>(), null, false));
        check("skinlista: ha nincs skin, üzenet, és nincs mire kattintani", On(none.Part, "rows_empty", HudIds.Shown) && !none.Clicks.Keys.Any(k => k.StartsWith("row_") || k == "act_2"), "");

        var rivals = new[] { new HudRival(1, "Zoli", null, true), new HudRival(2, "Matyi", 913, true), new HudRival(3, "Gergő", 1200, false) };
        var duel = HudMenu.Render(text, HudMenu.Duel(text, rivals, 2, null, false));
        check("párbaj oldal: elöl, aki játszik (ELO szerint), és mindenki a saját kihívását kapja", duel.Clicks["row_1"].Equals(new HudAction.Challenge(2))
            && duel.Clicks["row_2"].Equals(new HudAction.Challenge(1)) && duel.Clicks["row_3"].Equals(new HudAction.Challenge(3))
            && duel.Part.Texts["row_1_s"] == "következő ellenfeled" && duel.Part.Texts["row_3_s"] == "szünetel", string.Join(" | ", duel.Part.Texts.Where(t => t.Key.StartsWith("row_")).Select(t => t.Value)));
        check("párbaj oldal: válaszgombok csak ha kihívták", !duel.Clicks.ContainsKey("act_1")
            && HudMenu.Render(text, HudMenu.Duel(text, rivals, null, "Matyi", false)) is { } asked && asked.Clicks["act_1"].Equals(new HudAction.Answer(true)) && asked.Clicks["act_2"].Equals(new HudAction.Answer(false)), "");

        var me = HudMenu.Render(text, HudMenu.Me(text, new HudMe(868, 13, 7, 2, 1), Thresholds, false)).Part;
        check("statisztika: mennyi kell a következő rangig, győzelmi arány", me.Texts["me_next"] == $"{RankUpBanner.NameOf(14)}: még 2 ELO" && me.Texts["me_rate"] == "67%", me.Texts["me_next"]);
        var fresh = HudMenu.Render(text, HudMenu.Me(text, new HudMe(null, null, null, 0, 0), Thresholds, false)).Part;
        var top = HudMenu.Render(text, HudMenu.Me(text, new HudMe(1300, 17, 1, 9, 0), Thresholds, false)).Part;
        check("statisztika: új játékos és a legfelső rang", fresh.Texts["me_next"].StartsWith("Az első") && fresh.Texts["me_rate"] == "–" && top.Texts["me_next"] == "Ennél nincs feljebb.", top.Texts["me_next"]);
        check("menü: szünet közben a gomb „Folytatás”", HudMenu.Render(text, HudMenu.Help(text, true)).Part.Texts["nav_pause_t"] == "Folytatás", "");

        var report = HudMenu.Render(text, HudMenu.Report(text, new ReportTarget[] { new(2, "Matyi"), new(3, "Zoli", Left: true) }, 2, false));
        check("jelentés: a listában a legutóbbi ellenfél és a kilépett is jelölve", report.Clicks["row_1"].Equals(new HudAction.Reported(2)) && report.Clicks["row_2"].Equals(new HudAction.Reported(3))
            && report.Part.Texts["row_1_s"] == text("cs2hun.hud_report_last") && report.Part.Texts["row_2_s"] == text("cs2hun.hud_report_left"), "");
        var why = HudMenu.Render(text, HudMenu.ReportReason(text, "Matyi", false));
        check("jelentés: minden oknak saját gombja van, és vissza lehet lépni", ReportRules.Reasons.Select((id, i) => why.Clicks[$"row_{i + 1}"].Equals(new HudAction.Reason(id))).All(ok => ok)
            && why.Clicks["act_1"].Equals(new HudAction.Open(HudPage.Report)) && why.Part.Texts["page_title"].Contains("Matyi"), why.Part.Texts["page_title"]);
        check("jelentés: a Segítség oldalról is nyílik", HudMenu.Render(text, HudMenu.Help(text, false)).Clicks["act_1"].Equals(new HudAction.Open(HudPage.Report)), "");

        // Amelyik gomb nincs kint, annak nincs jelentése (a késve érkező kattintás semmit nem csinál).
        var always = new[] { "nav_", "page_" };
        foreach (var (name, view) in new[] { ("fegyverek", guns), ("skinlista", last), ("párbaj", duel), ("jelentés", report), ("jelentés oka", why) })
        {
            var ghost = view.Clicks.Keys.Where(k => !always.Any(k.StartsWith) && !On(view.Part, k, HudIds.Shown)).ToList();
            check($"menü ({name}): csak a látható gombnak van jelentése", ghost.Count == 0, string.Join(", ", ghost));
        }
    }

    private static void Rules(Action<string, bool, string> check)
    {
        check("mód: próba alatt csak a root admin látja, „be” mindenki, „ki” senki", HudRules.Shows(HudMode.Trial, () => true) && !HudRules.Shows(HudMode.Trial, () => false)
            && HudRules.Shows(HudMode.On, () => false) && !HudRules.Shows(HudMode.Off, () => true), "");
        check("mód: a mentett szó visszaolvasható, ismeretlen szó nem vált", Enum.GetValues<HudMode>().All(m => HudRules.Parse(HudRules.NameOf(m)) == m)
            && HudRules.Parse("Próba") == HudMode.Trial && HudRules.Parse("akármi") == null && HudRules.Parse(null) == null, "");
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
    public static List<(string Name, HudSlot Slot)> Scenes(HudText text)
    {
        var me = new HudMe(868, 13, 7, 212, 131);
        var human = new HudDuel("i-ak47", "AK-47", null, "Kovács Bence", 1042, false, false, false, (3, 1));
        var list = new List<(string, HudSlot)>();
        void Add(string name, params (string Section, HudPart Part)[] parts)
        {
            var slot = new HudSlot();
            foreach (var (section, part) in parts) slot.Show(section, part);
            list.Add((name, slot));
        }
        void Menu(string name, HudScreen screen, int page = 0) => Add(name, (HudIds.Menu, HudMenu.Render(text, screen, page).Part));

        Add("parbaj", (HudIds.Card, HudViews.Duel(text, human)));
        Add("parbaj-elozo-pont", (HudIds.Card, HudViews.Duel(text, human with { Opponent = "Matyi", Icon = "i-awp", Weapon = "AWP", Elo = 913, Record = (0, 0) })),
            (HudIds.Elo, HudViews.Points(text, true, "12,4", 880, "fejlövés +1")));
        Add("parbaj-noscope", (HudIds.Card, HudViews.Duel(text, human with { Icon = "i-ssg08", Weapon = "SSG 08", Special = "NOSCOPE KÖR", Streak = 6 })));
        Add("parbaj-fejloves", (HudIds.Card, HudViews.Duel(text, human with { Icon = "i-m4a1_silencer", Special = "CSAK FEJLÖVÉS", Opponent = "xX_HosszúNevűJátékos_1998_Xx" })));
        Add("parbaj-kes", (HudIds.Card, HudViews.Duel(text, human with { Icon = "i-knife", Special = "KÉSKÖR", Elo = null, NewPlayer = true, Record = (0, 0) })));
        Add("parbaj-bot", (HudIds.Card, HudViews.Duel(text, human with { Icon = "i-deagle", Weapon = "Desert Eagle", Opponent = "Akani", Bot = true, Elo = null, Record = null })));
        Add("gyozelem", (HudIds.Card, HudViews.Won(text, "Kovács Bence", (4, 1), 3, false)), (HudIds.Elo, HudViews.Points(text, true, "9,8", 878, null)));
        Add("vereseg", (HudIds.Card, HudViews.Lost(text, "Kovács Bence", (3, 2), false)), (HudIds.Elo, HudViews.Points(text, false, "7,6", 860, null)));
        Add("dontetlen", (HudIds.Card, HudViews.Draw(text, 60)));
        Add("kereses", (HudIds.Card, HudViews.Waiting(text, me, false)));
        Add("kereses-regota", (HudIds.Card, HudViews.Waiting(text, me, true)));
        Add("szunet", (HudIds.Card, HudViews.Paused(text, true)));
        Add("szunet-afk", (HudIds.Card, HudViews.Paused(text, false)));
        Add("ranglepes", (HudIds.Card, HudViews.Duel(text, human)), (HudIds.Elo, HudViews.Points(text, true, "12,4", 664, null)), (HudIds.Rank, HudViews.RankUp(text, 11)));
        Add("palyavege", (HudIds.Tally, HudViews.Tally(text, 12, 5, 84.3, 6)));
        Add("kihivas", (HudIds.Card, HudViews.Duel(text, human)), (HudIds.Note, HudViews.Note("i-duel", text("cs2hun.hud_invite", "Matyi"), text("cs2hun.hud_invite_sub"))));
        Add("udvozlo", (HudIds.Hello, HudViews.Hello(text, "Matyi")), (HudIds.Card, HudViews.Waiting(text, null, false)));
        var off = new HashSet<string> { "weapon_ssg08", "weapon_glock", "round_knife" };
        Menu("menu-fegyverek", HudMenu.Guns(text, Categories, c => text($"cs2hun.hud_cat_{c}"), k => ItemName(text, k), IconOf, k => !off.Contains(k), false));
        Menu("menu-skinek", HudMenu.Skins(text, SkinWeapons(), false));
        Menu("menu-skinlista", HudMenu.SkinList(text, 7, Skins(31), 4, false), 0);
        Menu("menu-parbaj", HudMenu.Duel(text, new[]
        {
            new HudRival(1, "Kovács Bence", 1042, true), new HudRival(2, "Matyi", 913, true), new HudRival(3, "Zoli", 655, true), new HudRival(4, "Petra", null, true), new HudRival(5, "Gergő", 720, false),
        }, null, "Matyi", false));
        Menu("menu-statisztika", HudMenu.Me(text, me, Thresholds, false));
        Menu("menu-segitseg", HudMenu.Help(text, true));
        Menu("menu-jelentes", HudMenu.Report(text, new ReportTarget[]
        {
            new(1, "Kovács Bence"), new(2, "Gergő"), new(3, "Matyi"), new(4, "xX_HosszúNevűJátékos_1998_Xx"), new(5, "Zoli"), new(6, "Petra", Left: true),
        }, 1, false));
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

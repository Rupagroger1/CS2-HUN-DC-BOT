// Az új menü (Menu/MenuModel.cs, MenuView.cs, MenuPages.cs, AdminPages.cs, AdminRules.cs) kamu adatokkal: melyik gomb mit
// jelent, hova visz, és az adminpanelen kinek mi jelenik meg és mi hajtható végre. A képek ugyanezekből az adatokból
// készülnek (HudScenarios.cs, --hud-scenes).
using System.Text.Json;
using CS2HUN;
using CS2HUN.Arena;
using CS2HUN.Hud;
using CS2HUN.Menu;

internal static class MenuScenarios
{
    private static bool On(HudPart part, string panel, string name) => HudScenarios.On(part, panel, name);
    private static readonly MenuSide Side = new("Matyi", "913 ELO", "r-14", false, false, 5, false, true);
    private static MenuShown Show(HudText text, MenuScreen screen, int index = MenuPlace.AtChosen, bool back = false, MenuSide? side = null) => MenuView.Render(text, side ?? Side, screen, back, index);
    private static MenuAction To(MenuPage page, int item = 0, ulong player = 0) => new MenuAction.Go(new MenuPlace(page, item, player));

    // A rangok jogai (AdminSync.cs DefaultAdminRanks).
    private static Func<string, bool> Rank(string name)
    {
        var flags = name switch
        {
            "próbaidős" => new[] { "@css/generic", "@css/kick", "@css/chat" },
            "admin" => new[] { "@css/generic", "@css/kick", "@css/chat", "@css/ban", "@css/slay", "@css/changemap" },
            "főadmin" => new[] { "@css/generic", "@css/kick", "@css/chat", "@css/ban", "@css/slay", "@css/changemap", "@css/unban", "@css/permban", "@css/permmute" },
            "tulajdonos" => new[] { "@css/root" },
            _ => Array.Empty<string>(),
        };
        return flag => flags.Contains(flag);
    }

    public static void Run(Action<string, bool, string> check, HudText text)
    {
        Navigation(check, text);
        Guns(check, text);
        Looks(check, text);
        Players(check, text);
        Report(check, text);
        Rights(check);
        Commands(check);
        Admin(check, text);
        Clicks(check, text);
        Trail(check);
        Records(check);
        Proof(check);
    }

    // --- Navigáció ----------------------------------------------------------------------------------------------------
    private static void Navigation(Action<string, bool, string> check, HudText text)
    {
        var home = Show(text, Home(text));
        var pages = new[] { ("home", MenuPage.Home), ("players", MenuPage.Players), ("guns", MenuPage.Guns), ("skins", MenuPage.Skins), ("help", MenuPage.Help) };
        check("menü: az oldalsáv minden pontja a saját oldalára visz, a mostani kijelölve", pages.All(p => home.Clicks[$"nav_{p.Item1}"].Equals(new MenuAction.Open(new MenuPlace(p.Item2))))
            && On(home.Part, "nav_home", "active") && !On(home.Part, "nav_guns", "active"), "");
        check("menü: aki nem admin, annak nincs Admin pont, és kattintani sem lehet rá", !home.Clicks.ContainsKey("nav_admin") && !On(home.Part, "nav_admin", HudIds.Shown), "");
        var admin = Show(text, Home(text), side: Side with { Admin = true });
        check("menü: adminnak van", admin.Clicks["nav_admin"].Equals(new MenuAction.Open(new MenuPlace(MenuPage.AdminPlayers))) && !On(admin.Part, HudIds.Menu, "admin"), "");
        check("menü: a bezárás gombján az I csak akkor, ha a billentyű működik", On(home.Part, "side_key", HudIds.Shown) && !On(home.Part, "side_close_i", HudIds.Shown)
            && Show(text, Home(text), side: Side with { Key = false }) is { } plain && !On(plain.Part, "side_key", HudIds.Shown) && On(plain.Part, "side_close_i", HudIds.Shown), "");
        check("menü: játékosnak Nézés, nézőnek Játék", home.Part.Texts["side_switch_t"] == "Nézés" && home.Clicks["side_switch"].Equals(new MenuAction.Switch())
            && Show(text, Home(text), side: Side with { Watching = true }).Part.Texts["side_switch_t"] == "Játék", "");
        check("menü: vissza csak ha van hova", !home.Clicks.ContainsKey("page_back") && Show(text, Home(text), back: true).Clicks["page_back"].Equals(new MenuAction.Back()), "");
        // Az aloldalakon is látszik, melyik pont alatt van.
        foreach (var (page, nav) in new[] { (MenuPage.Profile, "players"), (MenuPage.SkinList, "skins"), (MenuPage.Agents, "skins"), (MenuPage.ReportReason, "help"), (MenuPage.AdminTerms, "admin"), (MenuPage.AdminLog, "admin") })
        {
            var shown = Show(text, new MenuScreen(page), side: Side with { Admin = true });
            check($"menü: {page} a(z) {nav} pont alatt", On(shown.Part, $"nav_{nav}", "active") && shown.Part.Classes.Count(c => c.Panel.StartsWith("nav_") && c.Class == "active") == 1
                && On(shown.Part, HudIds.Menu, "admin") == (nav == "admin"), "");
        }
        var invited = Show(text, Home(text) with { }, side: Side with { Invited = true });
        check("menü: ha kihívták, a Játékosok pontnál látszik", On(invited.Part, "nav_players_n", "ask") && home.Part.Texts["nav_players_n"] == "5", "");
        var asked = Show(text, Home(text, inviter: "Zoli"));
        check("főoldal: a kihívásra ott lehet válaszolni", asked.Part.Texts["page_title"].Contains("Zoli") && asked.Clicks["go_1"].Equals(new MenuAction.Answer(true)) && asked.Clicks["go_2"].Equals(new MenuAction.Answer(false)), "");
        var watching = Show(text, Home(text, watching: true));
        check("főoldal: nézőnek a játék indítása a fő gomb", watching.Clicks["go_1"].Equals(new MenuAction.Switch()) && !home.Clicks.ContainsKey("go_1"), "");
        check("főoldal: rang, ELO, helyezés, út a következő rangig", home.Part.Texts["hero_elo"] == "868" && home.Part.Texts["hero_rank"] == RankUpBanner.NameOf(13) && home.Part.Texts["hero_place"] == "7. hely"
            && home.Part.Texts["hero_next"] == $"Még 2 ELO a következő rangig: {RankUpBanner.NameOf(14)}" && On(home.Part, "hero_fill", "p-19") && On(home.Part, "hero_goal", "r-14"), home.Part.Texts["hero_next"]);
        var fresh = Show(text, Home(text, new HudMe(null, null, null))).Part;
        var best = Show(text, Home(text, new HudMe(1300, 17, 1))).Part;
        check("főoldal: új játékos és a legfelső rang: nincs út", On(fresh, "hero", "no-road") && fresh.Texts["hero_next"].StartsWith("Az első") && On(fresh, "hero_badge", "r-new")
            && On(best, "hero", "no-road") && best.Texts["hero_next"] == "Ennél nincs feljebb.", "");
        check("főoldal: a toplista nyolc sora, a sajátja kiemelve", On(home.Part, "top_7", "on") && home.Part.Classes.Count(c => c.Panel.StartsWith("top_") && c.Class == "on") == 1 && home.Part.Texts["top_1_n"] == "1.", "");
        check("főoldal: amíg a toplista nem érkezett meg, nincs a helyén semmi", !On(Show(text, MenuPages.Home(text, new MenuHome(new HudMe(868, 13, 7), 6, 3, false, null, null), HudScenarios.Thresholds, _ => null)).Part, "top", HudIds.Shown), "");
        // A tulajdonos döntése (2026-11-01): a győzelmek és vereségek teljes száma a játékban nem látszik.
        check("főoldal: győzelem–vereség mérleg nincs", home.Part.Texts.Keys.Where(k => k.StartsWith("hero_vs")).All(k => home.Part.Texts[k] == ""), "");
        var key = Show(text, MenuPages.Help(text, key: true)).Part;
        check("segítség: a menü billentyűje, vagy ha nem működik, a parancsa", key.Texts["help_1_c"] == "I billentyű" && Show(text, MenuPages.Help(text, key: false)).Part.Texts["help_1_c"] == "!menu", "");
    }

    // --- Fegyverek ----------------------------------------------------------------------------------------------------
    private static void Guns(Action<string, bool, string> check, HudText text)
    {
        var off = new HashSet<string> { "weapon_ssg08" };
        MenuShown Page() => Show(text, MenuPages.Guns(text, Categories, k => ItemName(text, k), IconOf, k => !off.Contains(k)));
        var guns = Page();
        var keys = Categories.SelectMany(c => c.Weapons).ToList();
        check("fegyverek: minden körnek van gombja, és a saját körét kapcsolja", keys.All(k => guns.Clicks.Values.Contains(new MenuAction.Toggle(k)))
            && Categories.Count <= HudIds.TileRows && Categories.All(c => c.Weapons.Count <= HudIds.TilesPerRow), string.Join(", ", keys));
        var ssg = guns.Clicks.First(c => c.Value.Equals(new MenuAction.Toggle("weapon_ssg08"))).Key;
        var ak = guns.Clicks.First(c => c.Value.Equals(new MenuAction.Toggle("weapon_ak47"))).Key;
        check("fegyverek: a kikapcsolt halvány, a bekapcsolt zöld; a cím megmondja, hány van be", !On(guns.Part, ssg, "on") && !On(guns.Part, ssg, "link") && On(guns.Part, ak, "on") && guns.Part.Texts[$"{ak}_t"] == "AK-47"
            && guns.Part.Texts["page_title"].StartsWith($"{keys.Count - 1} / {keys.Count}"), guns.Part.Texts["page_title"]);
        check("fegyverek: „Mind be” csak ha van kikapcsolt", guns.Clicks["go_1"].Equals(new MenuAction.AllRounds()), "");
        off.Clear();
        check("fegyverek: ha minden be van kapcsolva, nincs „Mind be”", !Page().Clicks.ContainsKey("go_1"), "");
        var refused = Show(text, MenuPages.Guns(text, Categories, k => ItemName(text, k), IconOf, k => !off.Contains(k)) with { Notice = text("cs2hun.hud_guns_keep_one") }).Part;
        check("menü: a válasz egy művelet után a fejléc fölött", refused.Texts["notice_t"].Contains("Legalább") && On(refused, "notice", HudIds.Shown) && !On(guns.Part, "notice", HudIds.Shown), "");
    }

    // --- Skinek -------------------------------------------------------------------------------------------------------
    private static void Looks(Action<string, bool, string> check, HudText text)
    {
        var weapons = Show(text, MenuPages.Skins(text, SkinWeapons()));
        check("skinek: a fegyver, a kés, a kesztyű és a két ügynök egy-egy szakasz", weapons.Clicks["seg_2"].Equals(new MenuAction.Open(new MenuPlace(MenuPage.Knives))) && weapons.Clicks["seg_3"].Equals(new MenuAction.Open(new MenuPlace(MenuPage.Gloves)))
            && weapons.Clicks["seg_4"].Equals(new MenuAction.Open(new MenuPlace(MenuPage.Agents, 2))) && weapons.Clicks["seg_5"].Equals(new MenuAction.Open(new MenuPlace(MenuPage.Agents, 3))) && On(weapons.Part, "seg_1", "active"), "");
        check("skinek: a fegyver a skinjeihez visz", weapons.Clicks["tile_1"].Equals(To(MenuPage.SkinList, 7)) && On(weapons.Part, "tile_1", "link"), "");
        var skins = Skins(31);
        MenuShown Skin(int index) => Show(text, MenuPages.SkinList(text, 7, skins, 4), index, back: true);
        var one = Skin(0);
        var last = Skin(2);
        check("skinlista: 31 skin három lap, az utolsón 3 sor", one.Pages == 3 && last.Clicks.Keys.Count(k => k.StartsWith("row_")) == 3
            && last.Clicks["row_3"].Equals(new MenuAction.PickSkin(7, 31, SkinCatalog.Labels(skins)[30])) && last.Part.Texts["page_no"] == "3 / 3", last.Part.Texts["page_no"]);
        check("skinlista: a kiválasztott meg van jelölve; a cím a fegyver", On(one.Part, "row_4", "on") && one.Part.Texts["row_4_s"] == "kiválasztva" && !On(one.Part, "row_5", "on") && one.Part.Texts["page_title"] == "AK-47", one.Part.Texts["page_title"]);
        check("skinlista: a lapozás a széleken megáll, és ott nyílik, ahol a kiválasztott van", Skin(9).Index == 2 && Show(text, MenuPages.SkinList(text, 7, skins, 20)).Index == 1, "");
        check("skinlista: „Skin nélkül” is választható", one.Clicks["go_2"] is MenuAction.PickSkin { Paint: 0, Defindex: 7 }, "");
        var none = Show(text, MenuPages.SkinList(text, 7, new List<SkinChoice>(), null));
        check("skinlista: ha nincs skin, üzenet, és nincs mire kattintani", On(none.Part, "rows_empty", HudIds.Shown) && !none.Clicks.Keys.Any(k => k.StartsWith("row_") || k == "go_2"), "");

        var (all, gloves, agents) = RealLooks();
        var knives = SkinCatalog.Knives(all);
        check("kések: mind a 20, csillag nélkül, ábécében", knives.Count == 20 && knives[0].Title == "Árnyéktőr" && knives[1].Title == "Bajonett" && knives[^1].Title == "Zsigerelőkés" && knives.All(k => !k.Title.Contains('★')),
            string.Join(", ", knives.Select(k => k.Title)));
        var list = Show(text, MenuPages.Knives(text, knives, "weapon_knife_butterfly"));
        var at = knives.FindIndex(k => k.WeaponName == "weapon_knife_butterfly");
        check("kések: a listát ott nyitja ki, ahol a mostani kése van", list.Pages == 2 && list.Index == at / HudIds.Rows && list.Part.Texts[$"row_{at % HudIds.Rows + 1}_t"] == "Pillangókés" && On(list.Part, $"row_{at % HudIds.Rows + 1}", "on"), "");
        var first = Show(text, MenuPages.Knives(text, knives, null));
        check("kések: gyári késnél az első lap, semmi nincs megjelölve; a gyári külön gomb", first.Index == 0 && !Enumerable.Range(1, HudIds.Rows).Any(i => On(first.Part, $"row_{i}", "on"))
            && first.Clicks["go_2"].Equals(new MenuAction.PickKnife("weapon_knife", 0)) && first.Clicks["row_1"].Equals(new MenuAction.PickKnife("weapon_knife_push", 516)), "");
        var labels = SkinCatalog.Labels(SkinCatalog.ForWeapon(all, 507));
        check("késskin: nincs két egyforma nevű sor (a Doppler fázisa ki van írva)", labels.Distinct().Count() == labels.Count && labels.Contains("Doppler · Rubin"), string.Join(", ", labels));
        var kinds = SkinCatalog.Items(gloves);
        var glove = Show(text, MenuPages.Gloves(text, kinds, 5030));
        check("kesztyűk: előbb a típus, utána a skinje", kinds.Count == 8 && glove.Clicks.Values.OfType<MenuAction.Go>().Count(g => g.Place.Page == MenuPage.GloveList) == 8 && glove.Clicks["go_2"].Equals(new MenuAction.PickGlove(0, 0)), $"{kinds.Count}");
        var sport = SkinCatalog.ForWeapon(gloves, 5030);
        var pairs = Show(text, MenuPages.GloveList(text, sport, sport[3].Paint));
        check("kesztyű skinje: a kiválasztott megjelölve", On(pairs.Part, "row_4", "on") && pairs.Clicks["row_4"].Equals(new MenuAction.PickGlove(5030, sport[3].Paint)), "");
        var side = SkinCatalog.AgentsOf(agents, 2);
        var agent = Show(text, MenuPages.Agents(text, 2, side, side[20].Model));
        check("ügynökök: oldalanként, a gyári egy külön gomb", side.Count == 34 && agent.Index == 1 && On(agent.Part, "row_7", "on") && On(agent.Part, "seg_4", "active") && agent.Clicks["go_2"].Equals(new MenuAction.PickAgent(2, null)), $"{agent.Index}");
    }

    // --- Játékosok és profil ------------------------------------------------------------------------------------------
    private static void Players(Action<string, bool, string> check, HudText text)
    {
        var players = new[] { Player(1, "Zoli", null, null, PlayerState.Waiting), Player(2, "Matyi", 913, 14, PlayerState.Dueling), Player(3, "Gergő", 1200, 17, PlayerState.Watching) };
        var list = Show(text, MenuPages.Players(text, players, null));
        check("játékosok: elöl, aki játszik (ELO szerint), a nézők a végén, és mindenki a saját profiljára visz", list.Clicks["row_1"].Equals(To(MenuPage.Profile, player: 2)) && list.Clicks["row_2"].Equals(To(MenuPage.Profile, player: 1))
            && list.Clicks["row_3"].Equals(To(MenuPage.Profile, player: 3)) && On(list.Part, "row_1_i", "r-14") && On(list.Part, "row_2_i", "r-new") && list.Part.Texts["row_3_s"] == "néző", "");
        var profile = Show(text, MenuPages.Profile(text, players[1], (3, 1), admin: false), back: true);
        check("profil: rang, ELO, egymás elleni mérleg; kihívás és jelentés", profile.Part.Texts["page_title"] == "Matyi" && profile.Part.Texts["hero_elo"] == "913" && profile.Part.Texts["hero_vs"] == "3–1"
            && profile.Clicks["do_6"].Equals(new MenuAction.Challenge(2)) && profile.Clicks["do_7"].Equals(new MenuAction.Reported(2)) && !profile.Clicks.Values.OfType<MenuAction.Go>().Any(), string.Join(", ", profile.Clicks.Keys));
        check("profil: adminnak egy gomb az adminlapjára", Show(text, MenuPages.Profile(text, players[1], null, admin: true)).Clicks["do_8"].Equals(To(MenuPage.AdminPlayer, player: 2)), "");
        check("profil: nézőt nem lehet kihívni; akivel már elfogadták, azt sem újra", !Show(text, MenuPages.Profile(text, players[2], null, false)).Clicks.Values.OfType<MenuAction.Challenge>().Any()
            && !Show(text, MenuPages.Profile(text, players[1] with { Partner = true }, null, false)).Clicks.Values.OfType<MenuAction.Challenge>().Any(), "");
        check("profil: ha még nem párbajoztak, azt mondja", Show(text, MenuPages.Profile(text, players[1], (0, 0), false)).Part.Texts["hero_vs_l"] == text("cs2hun.hud_vs_none"), "");
        check("játékosok: ha egyedül van, üzenet", On(Show(text, MenuPages.Players(text, Array.Empty<MenuPlayer>(), null)).Part, "rows_empty", HudIds.Shown), "");
    }

    private static void Report(Action<string, bool, string> check, HudText text)
    {
        var report = Show(text, MenuPages.Report(text, new ReportTarget[] { new(2, "Matyi"), new(3, "Zoli", Left: true) }, 2, id => id == 2 ? 14 : null), back: true);
        check("jelentés: a listában a legutóbbi ellenfél és a kilépett is jelölve", report.Clicks["row_1"].Equals(new MenuAction.Reported(2)) && report.Clicks["row_2"].Equals(new MenuAction.Reported(3))
            && report.Part.Texts["row_1_s"] == text("cs2hun.hud_report_last") && report.Part.Texts["row_2_s"] == text("cs2hun.hud_report_left"), "");
        var why = Show(text, MenuPages.ReportReason(text, "Matyi"), back: true);
        check("jelentés: minden oknak saját gombja van, és vissza lehet lépni", ReportRules.Reasons.Select((id, i) => why.Clicks[$"row_{i + 1}"].Equals(new MenuAction.Reason(id))).All(ok => ok)
            && why.Clicks.ContainsKey("page_back") && why.Part.Texts["page_title"].Contains("Matyi"), "");
        check("jelentés: a Segítség oldalról is nyílik", Show(text, MenuPages.Help(text, true)).Clicks["go_1"].Equals(To(MenuPage.Report)), "");
    }

    // --- Adminjogok ---------------------------------------------------------------------------------------------------
    private static readonly AdminTarget Here = new(76561190000000002, 5, Self: false, MayTarget: true);

    private static void Rights(Action<string, bool, string> check)
    {
        var deeds = Enum.GetValues<AdminDeed>();
        AdminVerdict Full(AdminDeed deed, string rank, AdminTarget? target = null) =>
            AdminRules.Check(deed, Rank(rank), deed == AdminDeed.Map ? null : target ?? Here, AdminRules.NeedsReason(deed) ? AdminRules.ReasonsOf(deed)[0] : null, AdminRules.NeedsMinutes(deed) ? 1440 : null);
        check("adminjog: jog nélkül egyetlen művelet sem megy, és a panel sem nyílik", deeds.All(d => Full(d, "senki") == AdminVerdict.NoRight) && !AdminRules.IsAdmin(Rank("senki")), "");
        string Allowed(string rank) => string.Join(" ", deeds.Where(d => Full(d, rank) == AdminVerdict.Ok));
        check("adminjog: próbaidős: figyelmeztetés, némítás, kirúgás, nézőbe; kitiltani, ölni, pályát váltani, kitiltást feloldani nem", Allowed("próbaidős") == "Warn Gag Mute Silence Kick Spectate Ungag Unmute Unsilence" && AdminRules.IsAdmin(Rank("próbaidős")), Allowed("próbaidős"));
        check("adminjog: admin: a kitiltás feloldásán kívül minden", Allowed("admin") == "Warn Gag Mute Silence Kick Ban Slay Spectate Ungag Unmute Unsilence Map", Allowed("admin"));
        check("adminjog: főadmin és tulajdonos: minden", Allowed("főadmin") == string.Join(" ", deeds) && Allowed("tulajdonos") == string.Join(" ", deeds), Allowed("főadmin"));

        AdminVerdict Ban(string rank, int? minutes, string? reason = "cheat") => AdminRules.Check(AdminDeed.Ban, Rank(rank), Here, reason, minutes);
        check("adminjog: 7 napnál hosszabb és végleges kitiltás csak főadmintól", Ban("admin", 10080) == AdminVerdict.Ok && Ban("admin", 43200) == AdminVerdict.TooLong && Ban("admin", 0) == AdminVerdict.TooLong && Ban("főadmin", 0) == AdminVerdict.Ok && Ban("tulajdonos", 0) == AdminVerdict.Ok, "");
        check("adminjog: a hosszú némítás külön jog", AdminRules.Check(AdminDeed.Gag, Rank("admin"), Here, "spam", 0) == AdminVerdict.TooLong && AdminRules.Check(AdminDeed.Gag, Rank("főadmin"), Here, "spam", 0) == AdminVerdict.Ok, "");
        check("adminjog: kitalált idő vagy ok nem megy át", Ban("főadmin", 12345) == AdminVerdict.BadTerms && Ban("főadmin", 7) == AdminVerdict.BadTerms && Ban("főadmin", -5) == AdminVerdict.BadTerms && Ban("főadmin", 60, "akármi") == AdminVerdict.BadTerms
            && Ban("főadmin", 60, null) == AdminVerdict.BadTerms && Ban("főadmin", null) == AdminVerdict.BadTerms, "");
        check("adminjog: a választható idők a jog szerint", AdminRules.MinutesOf(AdminDeed.Ban, Rank("admin")).SequenceEqual(new[] { 60, 1440, 4320, 10080 }) && AdminRules.MinutesOf(AdminDeed.Ban, Rank("főadmin")).Count == 6
            && AdminRules.MinutesOf(AdminDeed.Kick, Rank("tulajdonos")).Count == 0 && AdminRules.MinutesOf(AdminDeed.Silence, Rank("tulajdonos")).Count <= HudIds.Rows / 2, "");
        var punish = deeds.Where(d => d != AdminDeed.Map && !AdminRules.Lifts(d)).ToList();
        check("adminjog: magát és a védettebb játékost a tulajdonos sem büntetheti a panelen", punish.All(d => Full(d, "tulajdonos", Here with { Self = true }) == AdminVerdict.Self) && punish.All(d => Full(d, "főadmin", Here with { MayTarget = false }) == AdminVerdict.Protected), "");
        check("adminjog: a saját némítását senki nem oldhatja fel a panelen, a védettebb játékosét igen", deeds.Where(AdminRules.Lifts).All(d => Full(d, "tulajdonos", Here with { Self = true }) == AdminVerdict.Self && Full(d, "tulajdonos", Here with { MayTarget = false }) == AdminVerdict.Ok), "");
        var gone = Here with { UserId = null };
        check("adminjog: kilépett játékos: kitiltás és némítás megy, kirúgás és ölés nem", new[] { AdminDeed.Ban, AdminDeed.Gag, AdminDeed.Mute, AdminDeed.Silence }.All(d => Full(d, "tulajdonos", gone) == AdminVerdict.Ok)
            && new[] { AdminDeed.Kick, AdminDeed.Slay, AdminDeed.Spectate, AdminDeed.Warn }.All(d => Full(d, "tulajdonos", gone) == AdminVerdict.Gone), "");
        check("adminjog: célpont nélkül semmi", punish.All(d => AdminRules.Check(d, Rank("tulajdonos"), null, "rules", 60) == AdminVerdict.Gone) && AdminRules.Check(AdminDeed.Unban, Rank("tulajdonos"), new AdminTarget(0, null, false, true)) == AdminVerdict.Gone, "");
    }

    private static void Commands(Action<string, bool, string> check)
    {
        string? Run(AdminDeed deed, AdminTarget target, string reason = "Csalás", int minutes = 60) => AdminRules.Command(deed, target, reason, minutes);
        check("adminparancs: fent lévő játékosra a helye szerint", Run(AdminDeed.Ban, Here) == "css_ban #5 60 \"Csalás\"" && Run(AdminDeed.Silence, Here, minutes: 0) == "css_silence #5 0 \"Csalás\"" && Run(AdminDeed.Kick, Here) == "css_kick #5 \"Csalás\""
            && Run(AdminDeed.Slay, Here) == "css_slay #5" && Run(AdminDeed.Spectate, Here) == "css_team #5 spec" && Run(AdminDeed.Warn, Here) == "css_warn #5 60 \"Csalás\"", "");
        var gone = Here with { UserId = null };
        check("adminparancs: kilépettre a SteamID-je szerint, vagy sehogy", Run(AdminDeed.Ban, gone) == "css_addban 76561190000000002 60 \"Csalás\"" && Run(AdminDeed.Gag, gone) == "css_addgag 76561190000000002 60 \"Csalás\""
            && Run(AdminDeed.Mute, gone) == "css_addmute 76561190000000002 60 \"Csalás\"" && Run(AdminDeed.Kick, gone) == null && Run(AdminDeed.Slay, gone) == null, "");
        check("adminparancs: a feloldás mindig a SteamID szerint", Run(AdminDeed.Unban, Here, "Feloldás") == "css_unban 76561190000000002 \"Feloldás\"" && Run(AdminDeed.Unsilence, gone, "Feloldás") == "css_unsilence 76561190000000002 \"Feloldás\"", "");
        check("adminparancs: az okban nem lehet második parancs", Run(AdminDeed.Kick, Here, "a\"; quit\n;\\") == "css_kick #5 \"a quit\"", Run(AdminDeed.Kick, Here, "a\"; quit\n;\\") ?? "");
        var maps = new[] { ("aim_map", "3070284539"), ("awp_lego_2", "3146105097"), ("rossz", "1; quit") };
        check("adminparancs: pályaváltás csak a listáról, az azonosítójával", AdminRules.MapCommand("aim_map", maps) == "css_wsmap 3070284539" && AdminRules.MapCommand("de_dust2", maps) == null && AdminRules.MapCommand("rossz", maps) == null, "");
    }

    // --- Az adminpanel oldalai ----------------------------------------------------------------------------------------
    private static void Admin(Action<string, bool, string> check, HudText text)
    {
        MenuShown Card(string rank, Func<AdminSubject, AdminSubject>? change = null) => Show(text, AdminPages.Player(text, (change ?? (s => s))(Subject()), Rank(rank)), back: true, side: Side with { Admin = true });
        string Offered(MenuShown shown) => string.Join(" ", shown.Clicks.Values.OfType<MenuAction.Deed>().Select(d => d.Kind).Order());
        check("adminlap: csak az a művelet van kint, amihez joga van", Offered(Card("próbaidős")) == "Warn Gag Mute Silence Kick Spectate" && Offered(Card("admin")) == "Warn Gag Mute Silence Kick Ban Slay Spectate" && Offered(Card("senki")) == "", Offered(Card("admin")));
        check("adminlap: saját magán és védetten nincs büntetés", Offered(Card("tulajdonos", s => s with { Self = true })) == "" && Offered(Card("főadmin", s => s with { MayTarget = false })) == "", "");
        check("adminlap: kilépettnél csak a kitiltás és a némítás", Offered(Card("tulajdonos", s => s with { Online = false, State = PlayerState.Watching })) == "Gag Mute Silence Ban", Offered(Card("tulajdonos", s => s with { Online = false, State = PlayerState.Watching })));
        var muted = Card("admin", s => s with { File = s.File! with { Active = new[] { Row(4, PenaltyKind.Gag, "Kovács Bence", 25) } } });
        check("adminlap: némított játékosnál a helyén a feloldása, és látszik, meddig tart", Offered(muted) == "Warn Mute Kick Ban Slay Spectate Ungag" && muted.Part.Texts.Values.Any(v => v.StartsWith("még 25 perc")), Offered(muted));
        check("adminlap: legfeljebb annyi gomb, amennyi elfér", Card("tulajdonos").Clicks.Keys.Count(k => k.StartsWith("do_")) <= HudIds.Acts, "");
        check("adminlap: SteamID, állapot, ping, eddigi büntetések", Card("admin").Part.Texts["fact_1_v"] == "76561190000000002" && Card("admin").Part.Texts.Values.Contains("38 ms") && Card("admin").Part.Texts.Values.Any(v => v.StartsWith("1 kitiltás")), "");

        var draft = new AdminDraft(AdminDeed.Ban, 2, "Kovács Bence");
        MenuShown Terms(AdminDraft d, string rank = "admin") => Show(text, AdminPages.Terms(text, d, Rank(rank)), back: true, side: Side with { Admin = true });
        var empty = Terms(draft);
        check("kitiltás: bal hasábban az okok, a jobban az idők; a Tovább csak ha mindkettő megvan", empty.Clicks["row_1"].Equals(new MenuAction.DeedReason("cheat")) && empty.Clicks[$"row_{HudIds.Rows / 2 + 1}"].Equals(new MenuAction.DeedMinutes(60))
            && !empty.Clicks.ContainsKey("go_1") && !Terms(draft with { Reason = "cheat" }).Clicks.ContainsKey("go_1") && Terms(draft with { Reason = "cheat", Minutes = 60 }).Clicks["go_1"].Equals(new MenuAction.DeedReview()), "");
        check("kitiltás: a végleges csak annak van kint, akinek joga van", !Terms(draft).Clicks.Values.Contains(new MenuAction.DeedMinutes(0)) && Terms(draft, "főadmin").Clicks.Values.Contains(new MenuAction.DeedMinutes(0)), "");
        check("kirúgás: csak ok kell", Terms(new AdminDraft(AdminDeed.Kick, 2, "Matyi", "afk")).Clicks.ContainsKey("go_1"), "");
        check("okok és idők: mindegyik elfér a hasábjában", Enum.GetValues<AdminDeed>().Where(AdminRules.NeedsReason).All(d => AdminRules.ReasonsOf(d).Count <= HudIds.Rows / 2 && AdminRules.MinutesOf(d, Rank("tulajdonos")).Count <= HudIds.Rows / 2), "");
        var sure = Show(text, AdminPages.Confirm(text, draft with { Reason = "cheat", Minutes = 0 }), back: true);
        check("megerősítés: kit, miért, mennyi időre; igen és mégse", sure.Part.Texts["confirm_t"].Contains("Kovács Bence") && sure.Part.Texts["confirm_1"].Contains("Csalás") && sure.Part.Texts["confirm_2"].Contains("végleges")
            && sure.Clicks["confirm_yes"].Equals(new MenuAction.DeedDo()) && sure.Clicks["confirm_no"].Equals(new MenuAction.Back()) && On(sure.Part, "confirm_yes", "danger"), sure.Part.Texts["confirm_t"]);

        var ban = Row(12, PenaltyKind.Ban, "Gergő", null);
        check("kitiltások: a sor a részleteihez visz, ott a feloldás csak jog szerint", Show(text, AdminPages.Penalties(text, MenuPage.AdminBans, new[] { ban }, false, Rank("admin"))).Clicks["row_1"].Equals(To(MenuPage.AdminPenalty, 120))
            && Offered(Show(text, AdminPages.PenaltyCard(text, ban, Rank("admin")))) == "" && Offered(Show(text, AdminPages.PenaltyCard(text, ban, Rank("főadmin")))) == "Unban"
            && Offered(Show(text, AdminPages.PenaltyCard(text, ban with { Active = false }, Rank("főadmin")))) == "", "");
        check("kitiltások: betöltés, üres és elérhetetlen külön szöveg", new[] { (null, false), (null, true), (Array.Empty<Penalty>(), false) }.Select(c => Show(text, AdminPages.Penalties(text, MenuPage.AdminBans, c.Item1, c.Item2, Rank("admin"))).Part.Texts["rows_empty"]).Distinct().Count() == 3, "");
        var maps = Show(text, AdminPages.Maps(text, new[] { "aim_map", "aim_redline" }, "aim_map", Rank("admin")));
        check("pálya: a mostani nem kattintható", !maps.Clicks.ContainsKey("row_1") && On(maps.Part, "row_1", "still") && maps.Clicks["row_2"].Equals(new MenuAction.DeedMap("aim_redline")), "");
        check("pálya: akinek nincs hozzá joga, annak a szakasz sincs", !Show(text, AdminPages.Maps(text, Array.Empty<string>(), "", Rank("próbaidős"))).Clicks.Values.Contains(new MenuAction.Open(new MenuPlace(MenuPage.AdminMaps))), "");
    }

    // Amelyik gomb nincs kint, annak nincs jelentése (a késve érkező vagy hamisított kattintás semmit nem csinál).
    private static void Clicks(Action<string, bool, string> check, HudText text)
    {
        var ghosts = Scenes(text).SelectMany(s => s.Shown.Clicks.Keys.Where(k => !k.StartsWith("page_prev") && !k.StartsWith("page_next") && !On(s.Shown.Part, k, HudIds.Shown)).Select(k => $"{s.Name}: {k}")).ToList();
        check("menü: minden oldalon csak a látható gombnak van jelentése", ghosts.Count == 0, string.Join(", ", ghosts));
        var open = Scenes(text).Where(s => !s.Name.Contains("admin")).SelectMany(s => s.Shown.Clicks.Where(c => c.Value is MenuAction.Deed or MenuAction.DeedDo or MenuAction.DeedMap || (c.Value is MenuAction.Go go && MenuPlace.IsAdmin(go.Place.Page))
            || (c.Value is MenuAction.Open to && MenuPlace.IsAdmin(to.Place.Page))).Select(c => $"{s.Name}: {c.Key}")).ToList();
        check("menü: a játékosok oldalain nincs adminművelet", open.Count == 0, string.Join(", ", open));
    }

    // --- Merre járt a menüben -----------------------------------------------------------------------------------------
    private static void Trail(Action<string, bool, string> check)
    {
        var trail = new MenuTrail(new MenuPlace(MenuPage.Home));
        trail.Open(new MenuPlace(MenuPage.Players));
        check("út: az oldalsávról nyitva nincs hova visszalépni", !trail.HasBack, "");
        trail.Now.Index = 1;
        var link = new MenuPlace(MenuPage.Profile, Player: 5);
        trail.Go(link);
        trail.Now.Index = 0;
        trail.Go(new MenuPlace(MenuPage.AdminPlayer, Player: 5));
        check("út: a gomb helyét a lapozás nem írja át", link.Index == MenuPlace.AtChosen, $"{link.Index}");
        trail.Back();
        check("út: vissza a profilra", trail.Now.Page == MenuPage.Profile && trail.Now.Player == 5 && trail.HasBack, "");
        trail.Back();
        check("út: vissza a listára, ugyanarra a lapra", trail.Now is { Page: MenuPage.Players, Index: 1 } && !trail.HasBack, "");
        trail.Back();
        check("út: a kiindulásnál a vissza nem visz sehova", trail.Now.Page == MenuPage.Players, "");
        trail.Go(new MenuPlace(MenuPage.AdminPlayer, Player: 5));
        trail.Go(new MenuPlace(MenuPage.AdminTerms));
        trail.Go(new MenuPlace(MenuPage.AdminConfirm));
        trail.Leave(MenuPage.AdminTerms, MenuPage.AdminConfirm);
        check("út: a megerősítés után a játékos lapja, és onnan a lista", trail.Now.Page == MenuPage.AdminPlayer && trail.HasBack, $"{trail.Now.Page}");
        trail.Back();
        check("út: a befejezett lépések nem maradnak a visszalépésben", trail.Now.Page == MenuPage.Players, $"{trail.Now.Page}");
        for (var i = 0; i < 40; i++) trail.Go(new MenuPlace(MenuPage.Profile, Player: (ulong)i));
        var steps = 0;
        while (trail.HasBack && steps < 100) { trail.Back(); steps++; }
        check("út: a visszalépés véges", steps is > 0 and <= 12, $"{steps}");
    }

    // --- A SimpleAdmin tábláinak sorai ---------------------------------------------------------------------------------
    private static void Records(Action<string, bool, string> check)
    {
        var now = new DateTime(2026, 12, 24, 18, 0, 0);
        Penalty Row(int minutes, DateTime? ends, string status = "ACTIVE", string steam = "76561190000000002", string name = "Zoli", PenaltyKind table = PenaltyKind.Ban, string type = "") =>
            PenaltyRows.Of(table, 7, steam, name, "Lilla", "Csalás", minutes, now.AddHours(-1), ends, status, type, now);
        check("büntetés: a végleges érvényes, nincs hátralévő ideje", Row(0, null) is { Active: true, LeftMinutes: null } && Row(0, now.AddDays(-1)) is { Active: true, LeftMinutes: null }, "");
        check("büntetés: a hátralévő idő felfelé kerekítve", Row(120, now.AddSeconds(61)) is { Active: true, LeftMinutes: 2 }, "");
        check("büntetés: a lejárt akkor sem érvényes, ha a táblában még az", Row(60, now) is { Active: false, LeftMinutes: 0 } && Row(60, null) is { Active: false }, "");
        check("büntetés: a feloldott nem érvényes", !Row(0, null, "UNBANNED").Active && !Row(600, now.AddDays(1), "EXPIRED").Active, "");
        check("büntetés: a némítás fajtája a type oszlopból", Row(0, null, table: PenaltyKind.Mute, type: "GAG").Kind == PenaltyKind.Gag && Row(0, null, table: PenaltyKind.Mute, type: "SILENCE").Kind == PenaltyKind.Silence
            && Row(0, null, table: PenaltyKind.Mute, type: "MUTE").Kind == PenaltyKind.Mute, "");
        check("büntetés: név nélkül a SteamID, IP-kitiltásnál vonás", Row(0, null, name: " ").Name == "76561190000000002" && Row(0, null, steam: "", name: "") is { SteamId: 0, Name: "–" }, "");
        check("büntetés: a lekérdezés csak olvas", new[] { PenaltyKind.Ban, PenaltyKind.Mute, PenaltyKind.Warn }.All(k => PenaltyRows.Select(k, PenaltyRows.ActiveOnly, 98) is var sql && sql.StartsWith("SELECT ") && sql.EndsWith("LIMIT 98") && !sql.Contains(';')), "");
        var bare = Row(0, null, steam: "", name: "");
        check("büntetés: SteamID nélkülit a panel nem kínál feloldani", !AdminPages.PenaltyCard((key, _) => key, bare, Rank("tulajdonos")).Acts!.Any(), "");
    }

    // Csak azt mondja késznek, ami tényleg megtörtént.
    private static void Proof(Action<string, bool, string> check)
    {
        AdminFile File(params PenaltyKind[] active) => new(1, 1, 1, active.Select(k => MenuScenarios.Row(1, k, "Zoli", 5)).ToList());
        bool Did(AdminDeed deed, AdminFile? file, bool online = true, bool alive = true, bool inTeam = true) => AdminRules.Happened(deed, file, online, alive, inTeam);
        check("eredmény: a kitiltás és a némítás csak az adatbázis szerint kész", Did(AdminDeed.Ban, File(PenaltyKind.Ban)) && !Did(AdminDeed.Ban, File()) && Did(AdminDeed.Gag, File(PenaltyKind.Gag)) && !Did(AdminDeed.Gag, File(PenaltyKind.Mute)), "");
        check("eredmény: a feloldás is; ha az adatbázis nem olvasható, nem állítja, hogy kész", Did(AdminDeed.Unban, File()) && !Did(AdminDeed.Unban, File(PenaltyKind.Ban)) && !Did(AdminDeed.Unban, null) && !Did(AdminDeed.Unmute, null) && !Did(AdminDeed.Ban, null, online: false), "");
        check("eredmény: a kirúgás, ha kilépett; a megölés, ha nem él; a nézőbe rakás, ha nincs csapatban", Did(AdminDeed.Kick, null, online: false) && !Did(AdminDeed.Kick, null) && Did(AdminDeed.Slay, null, alive: false) && !Did(AdminDeed.Slay, null)
            && Did(AdminDeed.Spectate, null, inTeam: false) && !Did(AdminDeed.Spectate, null), "");
        check("eredmény: aminek van nyoma a táblákban, azt ott nézi", Enum.GetValues<AdminDeed>().Where(d => !AdminRules.LeavesRecord(d)).SequenceEqual(new[] { AdminDeed.Kick, AdminDeed.Slay, AdminDeed.Spectate, AdminDeed.Map }), "");
    }

    // --- Kamu adatok ---------------------------------------------------------------------------------------------------
    private static List<WeaponCategory> Categories => ArenaWeapons.Categories(ArenaConfig.DefaultRounds());

    private static string ItemName(HudText text, string key) => key.StartsWith("round_") ? text($"cs2hun.guns_item_{key}") : ArenaWeapons.MenuName(key);

    // A kör ikonja: a kör fegyvere (a késkörnek nincs: kés).
    private static string IconOf(string key) => HudIds.WeaponIcon(ArenaWeapons.PrefWeapon(ArenaConfig.DefaultRounds().First(r => ArenaWeapons.PrefKey(r) == key)));

    private static List<SkinChoice> Skins(int count) =>
        Enumerable.Range(1, count).Select(i => new SkinChoice(7, "weapon_ak47", i,
            "AK-47 | " + new[] { "Tűzkígyó", "Vulkán", "Neonlovas", "Aszimov", "Vörösvonal", "A véres sport", "Legszebb álmok", "Üres tár", "Jégbe zárva", "Fantomzavaró", "Homokvihar", "Elit építmény", "Olajfolt" }[(i - 1) % 13]))
            .ToList();

    // Valódi tárgynevek (looks.json: a weboldal katalógusának kivonata, website/scripts/build-skin-catalog.mjs), a WeaponPaints alakjában.
    private static (List<SkinChoice> Skins, List<SkinChoice> Gloves, List<AgentChoice> Agents) RealLooks()
    {
        var path = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "looks.json"));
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

    private static List<(int, string, string)> SkinWeapons() => new()
    {
        (7, "i-ak47", "AK-47"), (60, "i-m4a1_silencer", "M4A1-S"), (16, "i-m4a1", "M4A4"), (9, "i-awp", "AWP"), (40, "i-ssg08", "SSG 08"), (61, "i-usp_silencer", "USP-S"),
        (1, "i-deagle", "Desert Eagle"), (4, "i-glock", "Glock-18"), (64, "i-revolver", "R8 Revolver"),
    };

    private static MenuScreen Home(HudText text, HudMe? me = null, bool watching = false, string? inviter = null) => MenuPages.Home(text, new MenuHome(me ?? new HudMe(868, 13, 7), 6, 3, watching, inviter, new[]
    {
        (1, "Kovács Bence", 1042, false), (2, "Dani", 1011, false), (3, "xX_HosszúNevűJátékos_1998_Xx", 987, false), (4, "Lilla", 951, false), (5, "Botond", 922, false), (6, "Márk", 890, false), (7, "Matyi", 868, true), (8, "Zoli", 855, false),
    }), HudScenarios.Thresholds, elo => HudScenarios.Thresholds.Count(limit => elo >= limit));

    private static MenuPlayer Player(ulong id, string name, int? elo, int? tier, PlayerState state, PlayerRole role = PlayerRole.None) => new(id, name, elo, tier, elo == null ? null : (int)id, state, role);

    private static readonly MenuPlayer[] Everyone =
    {
        Player(1, "Kovács Bence", 1042, 17, PlayerState.Dueling, PlayerRole.Vip), Player(2, "Dani", 1011, 17, PlayerState.Dueling, PlayerRole.Admin), Player(3, "Zoli", 655, 10, PlayerState.Dueling), Player(4, "Petra", null, null, PlayerState.Waiting),
        Player(5, "xX_HosszúNevűJátékos_1998_Xx", 512, 8, PlayerState.Dueling), Player(6, "Gergő", 720, 11, PlayerState.Watching), Player(7, "Lilla", 951, 15, PlayerState.Dueling, PlayerRole.Owner), Player(8, "Botond", 922, 15, PlayerState.Dueling) with { Partner = true },
    };

    private static Penalty Row(int id, PenaltyKind kind, string name, int? left, string reason = "Csalás", bool active = true, int minutes = 10080) =>
        new(id, kind, 76561190000000000 + (ulong)id, name, "Lilla", reason, left == null && active ? 0 : minutes, new DateTime(2026, 12, 20 + id % 4, 18, 5 + id, 0), left, active);

    private static AdminSubject Subject() => new(76561190000000002, "Kovács Bence", 1042, 17, true, PlayerState.Dueling, PlayerRole.None, 38, 47, false, true, new AdminFile(1, 2, 0, Array.Empty<Penalty>()));

    // Minden oldal, ahogy a játékos (vagy az admin) látja: ezekből készülnek a képek.
    public static List<(string Name, MenuShown Shown)> Scenes(HudText text)
    {
        var list = new List<(string, MenuShown)>();
        var admin = Side with { Admin = true };
        void Add(string name, MenuScreen screen, bool back = false, MenuSide? side = null) => list.Add((name, Show(text, screen, back: back, side: side)));
        var me = Side with { Line = "868 ELO", Badge = "r-13" };
        Add("menu-fooldal", Home(text), side: me);
        Add("menu-fooldal-uj", Home(text, new HudMe(null, null, null), watching: true), side: me with { Badge = "r-new", Line = text("cs2hun.hud_me_unranked"), Watching = true, Key = false });
        Add("menu-fooldal-kihivas", Home(text, inviter: "Kovács Bence"), side: me with { Invited = true });
        Add("menu-fooldal-csucs", Home(text, new HudMe(1300, 17, 1)), side: me);
        Add("menu-jatekosok", MenuPages.Players(text, Everyone, null), side: me);
        Add("menu-profil", MenuPages.Profile(text, Everyone[0], (3, 1), false), true, me);
        Add("menu-profil-uj", MenuPages.Profile(text, Everyone[3], (0, 0), false), true, me);
        var off = new HashSet<string> { "weapon_ssg08", "weapon_glock", "round_knife" };
        Add("menu-fegyverek", MenuPages.Guns(text, Categories, k => ItemName(text, k), IconOf, k => !off.Contains(k)), side: me);
        Add("menu-fegyverek-utolso", MenuPages.Guns(text, Categories, k => ItemName(text, k), IconOf, k => k == "weapon_ak47") with { Notice = text("cs2hun.hud_guns_keep_one") }, side: me);
        Add("menu-skinek", MenuPages.Skins(text, SkinWeapons()), side: me);
        var (all, gloves, agents) = RealLooks();
        Add("menu-skinlista", MenuPages.SkinList(text, 7, SkinCatalog.ForWeapon(all, 7), 675), true, me);
        Add("menu-kesek", MenuPages.Knives(text, SkinCatalog.Knives(all), "weapon_knife_karambit"), side: me);
        Add("menu-kesskin", MenuPages.SkinList(text, 507, SkinCatalog.ForWeapon(all, 507), 418), true, me);
        Add("menu-kesztyuk", MenuPages.Gloves(text, SkinCatalog.Items(gloves), 5030), side: me);
        Add("menu-kesztyuskin", MenuPages.GloveList(text, SkinCatalog.ForWeapon(gloves, 5030), 10048), true, me);
        Add("menu-ugynok-t", MenuPages.Agents(text, 2, SkinCatalog.AgentsOf(agents, 2), "tm_phoenix/tm_phoenix_variantg"), side: me);
        Add("menu-ugynok-ct", MenuPages.Agents(text, 3, SkinCatalog.AgentsOf(agents, 3), null), side: me);
        Add("menu-segitseg", MenuPages.Help(text, key: true), side: me);
        Add("menu-jelentes", MenuPages.Report(text, new ReportTarget[]
        {
            new(1, "Kovács Bence"), new(2, "Gergő"), new(3, "Matyi"), new(4, "xX_HosszúNevűJátékos_1998_Xx"), new(5, "Zoli"), new(6, "Petra", Left: true),
        }, 1, id => id switch { 1 => 17, 2 => 11, 3 => 14, 4 => 8, 5 => 10, _ => null }), true, me);
        Add("menu-jelentes-ok", MenuPages.ReportReason(text, "Kovács Bence"), true, me);
        Add("menu-ertesites", MenuPages.Players(text, Everyone, null) with { Notice = "Kihívtad: Zoli" }, side: me);

        var has = Rank("tulajdonos");
        Add("menu-admin-jatekosok", AdminPages.Players(text, Everyone, id => id == 3, has), side: admin);
        Add("menu-admin-kilepettek", AdminPages.Left(text, new ReportTarget[] { new(1, "Kovács Bence", true), new(4, "xX_HosszúNevűJátékos_1998_Xx", true) }, _ => 9, has), side: admin);
        Add("menu-admin-kitiltasok", AdminPages.Penalties(text, MenuPage.AdminBans, new[] { Row(1, PenaltyKind.Ban, "Gergő", null), Row(2, PenaltyKind.Ban, "xX_HosszúNevűJátékos_1998_Xx", 3000), Row(3, PenaltyKind.Ban, "Zoli", 130) }, false, has), side: admin);
        Add("menu-admin-nemitasok", AdminPages.Penalties(text, MenuPage.AdminMutes, new[] { Row(4, PenaltyKind.Gag, "Petra", 25), Row(5, PenaltyKind.Mute, "Dani", 1500), Row(6, PenaltyKind.Silence, "Zoli", null) }, false, has), side: admin);
        Add("menu-admin-naplo", AdminPages.Penalties(text, MenuPage.AdminLog, Enumerable.Range(1, 30).Select(i => Row(i, (PenaltyKind)(i % 5), new[] { "Gergő", "Petra", "Zoli", "Dani", "xX_HosszúNevűJátékos_1998_Xx" }[i % 5], 60)).ToList(), false, has), side: admin);
        Add("menu-admin-ures", AdminPages.Penalties(text, MenuPage.AdminBans, Array.Empty<Penalty>(), false, has), side: admin);
        Add("menu-admin-palya", AdminPages.Maps(text, new[] { "aim_map", "aim_redline", "awp_lego_2", "aim_map_classic", "aim_9h_ak", "am_dust2_mid", "aim_deagle7k", "awp_india", "aim_usp", "aim_headshot" }, "aim_redline", has), side: admin);
        Add("menu-admin-jatekos", AdminPages.Player(text, Subject(), has), true, admin);
        Add("menu-admin-jatekos-nemitott", AdminPages.Player(text, Subject() with { File = new AdminFile(1, 3, 2, new[] { Row(4, PenaltyKind.Gag, "Kovács Bence", 25, "Spamelés"), Row(5, PenaltyKind.Mute, "Kovács Bence", 1500, "Sértő viselkedés") }) }, has), true, admin);
        Add("menu-admin-jatekos-vedett", AdminPages.Player(text, Subject() with { MayTarget = false, Name = "Lilla", File = null }, Rank("admin")), true, admin);
        Add("menu-admin-buntetes", AdminPages.PenaltyCard(text, Row(1, PenaltyKind.Ban, "Gergő", 3000), has), true, admin);
        var draft = new AdminDraft(AdminDeed.Ban, 2, "Kovács Bence", "cheat", 10080);
        Add("menu-admin-ok", AdminPages.Terms(text, draft with { Minutes = null }, has), true, admin);
        Add("menu-admin-ok-kesz", AdminPages.Terms(text, draft, has), true, admin);
        Add("menu-admin-ok-kirugas", AdminPages.Terms(text, new AdminDraft(AdminDeed.Kick, 5, "xX_HosszúNevűJátékos_1998_Xx"), has), true, admin);
        Add("menu-admin-megerosites", AdminPages.Confirm(text, draft), true, admin);
        Add("menu-admin-megerosites-feloldas", AdminPages.Confirm(text, new AdminDraft(AdminDeed.Unban, 5, "xX_HosszúNevűJátékos_1998_Xx")), true, admin);
        Add("menu-admin-megerosites-palya", AdminPages.Confirm(text, new AdminDraft(AdminDeed.Map, 0, "", Map: "aim_map_classic")), true, admin);
        Add("menu-admin-eredmeny", AdminPages.Player(text, Subject() with { Online = false, State = PlayerState.Watching }, has) with { Notice = text("cs2hun.hud_admin_done_ban", "Kovács Bence") }, true, admin);
        return list;
    }
}

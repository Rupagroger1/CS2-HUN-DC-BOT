// Az új menü oldalai a játékosoknak: Főoldal, Játékosok (és a játékosok lapja), Fegyverek, Skinek, Segítség, jelentés.
// Itt csak a tartalom készül; a kattintás végrehajtása a MenuDesk.cs-ben van. Az adminpanel oldalai: AdminPages.cs.
using CS2HUN.Arena;
using CS2HUN.Hud;

namespace CS2HUN.Menu;

internal enum PlayerState
{
    Dueling,
    Waiting,
    Watching,
}

// Egy másik játékos a szerveren. Partner: elfogadott kihívás, ő lesz a következő ellenfél.
internal sealed record MenuPlayer(ulong Id, string Name, int? Elo, int? Tier, int? Place, PlayerState State, PlayerRole Role = PlayerRole.None, bool Partner = false);

// Ami a főoldalhoz kell a szerverről. Top: a toplista eleje (null: még nem érkezett meg).
internal sealed record MenuHome(HudMe Me, int Players, int Duels, bool Watching, string? Inviter, IReadOnlyList<(int Place, string Name, int Elo, bool Mine)>? Top);

internal static class MenuPages
{
    // --- Főoldal ------------------------------------------------------------------------------------------------------
    // thresholds: a rangok ELO-határai (SkillGroupElo).
    public static MenuScreen Home(HudText text, MenuHome home, IReadOnlyList<int> thresholds, Func<int, int?> tierOf)
    {
        var me = home.Me;
        var road = me.Elo is int elo ? HudRoad.Of(elo, me.Tier, thresholds) : null;
        var screen = new MenuScreen(MenuPage.Home, text("cs2hun.hud_home", home.Players, home.Duels), home.Watching ? "" : text("cs2hun.hud_home_hold"))
        {
            Main = home.Watching ? new MenuButton(text("cs2hun.hud_entry_play"), new MenuAction.Switch(), MenuTone.Main) : null,
            Hero = new MenuHero(HudIds.RankIcon(me.Elo == null ? null : me.Tier), me.Tier is int tier && me.Elo != null ? RankUpBanner.NameOf(tier) : text("cs2hun.hud_me_unranked"),
                me.Elo is int now ? HudViews.Number(now) : "–", me.Place is int place ? text("cs2hun.hud_place", place) : "",
                me.Elo is not int points ? text("cs2hun.hud_me_none")
                    : road is { } next ? text("cs2hun.hud_me_next", RankUpBanner.NameOf(next.Next), Math.Max(1, thresholds[next.Next - 1] - points)) : text("cs2hun.hud_me_top"), road),
            Top = home.Top?.Select(t => new MenuTop($"{HudViews.Number(t.Place)}.", HudIds.RankIcon(tierOf(t.Elo)), t.Name, HudViews.Number(t.Elo), t.Mine)).ToList(),
        };
        return Invited(text, screen, home.Inviter);
    }

    // Kihívás vár: a két gomb a válasz (a főoldalon és a játékosok listáján is).
    private static MenuScreen Invited(HudText text, MenuScreen screen, string? inviter) => inviter == null ? screen : screen with
    {
        Title = text("cs2hun.hud_invite", inviter),
        Sub = "",
        Main = new MenuButton(text("cs2hun.hud_duel_yes"), new MenuAction.Answer(true), MenuTone.Main),
        Second = new MenuButton(text("cs2hun.hud_duel_no"), new MenuAction.Answer(false)),
    };

    // --- Játékosok ----------------------------------------------------------------------------------------------------
    public static string? ToneOf(PlayerRole role) => role switch
    {
        PlayerRole.Owner => "tone-owner",
        PlayerRole.Admin => "tone-admin",
        PlayerRole.Vip => "tone-vip",
        _ => null,
    };

    // Elöl, akik játszanak, ELO szerint; a nézők a végén.
    public static IEnumerable<MenuPlayer> Sorted(IEnumerable<MenuPlayer> players) =>
        players.OrderBy(p => p.State == PlayerState.Watching).ThenByDescending(p => p.Elo ?? -1).ThenBy(p => p.Name, StringComparer.OrdinalIgnoreCase);

    public static MenuScreen Players(HudText text, IReadOnlyList<MenuPlayer> players, string? inviter) =>
        Invited(text, new MenuScreen(MenuPage.Players, text("cs2hun.hud_players", players.Count), players.Count == 0 ? "" : text("cs2hun.hud_players_sub"))
        {
            Rows = Sorted(players).Select(p => new MenuRow(p.Name,
                p.Partner ? text("cs2hun.hud_duel_next") : p.State == PlayerState.Watching ? text("cs2hun.hud_state_watching") : p.Elo is int elo ? text("cs2hun.hud_elo", elo) : text("cs2hun.hud_new_player"),
                p.Partner, new MenuAction.Go(new MenuPlace(MenuPage.Profile, Player: p.Id)), HudIds.RankIcon(p.Tier), ToneOf(p.Role))).ToList(),
            Empty = text("cs2hun.hud_duel_empty"),
        }, inviter);

    public static string StateOf(HudText text, PlayerState state) => text(state switch
    {
        PlayerState.Dueling => "cs2hun.hud_state_dueling",
        PlayerState.Waiting => "cs2hun.hud_state_waiting",
        _ => "cs2hun.hud_state_watching",
    });

    // record: az egymás elleni mérleg a néző szemszögéből (null: nincs adat). admin: a megnyitónak van adminjoga.
    public static MenuScreen Profile(HudText text, MenuPlayer player, (int Wins, int Losses)? record, bool admin)
    {
        var acts = new List<MenuAct>();
        if (!player.Partner && player.State != PlayerState.Watching) acts.Add(new MenuAct("icon-duel", text("cs2hun.hud_act_challenge"), new MenuAction.Challenge(player.Id), MenuTone.Main));
        acts.Add(new MenuAct("icon-report", text("cs2hun.hud_act_report"), new MenuAction.Reported(player.Id)));
        if (admin) acts.Add(new MenuAct("icon-admin", text("cs2hun.hud_act_admin"), new MenuAction.Go(new MenuPlace(MenuPage.AdminPlayer, Player: player.Id)), MenuTone.Danger));
        var met = record is { } r && r.Wins + r.Losses > 0;
        return new MenuScreen(MenuPage.Profile, player.Name, player.Partner ? text("cs2hun.hud_duel_next") : StateOf(text, player.State))
        {
            Hero = new MenuHero(HudIds.RankIcon(player.Elo == null ? null : player.Tier), player.Tier is int tier && player.Elo != null ? RankUpBanner.NameOf(tier) : text("cs2hun.hud_player_unranked"),
                player.Elo is int elo ? HudViews.Number(elo) : "–", player.Place is int place ? text("cs2hun.hud_place", place) : "", "",
                Other: true, Vs: met ? $"{HudViews.Number(record!.Value.Wins)}–{HudViews.Number(record.Value.Losses)}" : "",
                VsLabel: record == null ? "" : text(met ? "cs2hun.hud_vs" : "cs2hun.hud_vs_none")),
            Acts = acts,
        };
    }

    // --- Fegyverek (!guns): mely körökkel játszik ---------------------------------------------------------------------
    public static MenuScreen Guns(HudText text, IReadOnlyList<WeaponCategory> categories, Func<string, string> itemName, Func<string, string> icon, Func<string, bool> enabled)
    {
        var all = categories.SelectMany(c => c.Weapons).ToList();
        var on = all.Count(enabled);
        return new MenuScreen(MenuPage.Guns, text("cs2hun.hud_guns_count", on, all.Count), text("cs2hun.hud_guns_sub"))
        {
            Tiles = categories.Select(c => (IReadOnlyList<MenuTile>)c.Weapons.Select(w => new MenuTile(icon(w), itemName(w), enabled(w), new MenuAction.Toggle(w))).ToList()).ToList(),
            Main = on == all.Count ? null : new MenuButton(text("cs2hun.hud_guns_all"), new MenuAction.AllRounds()),
        };
    }

    // --- Skinek -------------------------------------------------------------------------------------------------------
    // A szakaszok: fegyver, kés, kesztyű, a két oldal ügynöke (az arénában párbajonként cserélődik, ki melyik oldalon van).
    private static List<MenuSegment> Looks(HudText text, MenuPage page, int team = 0) => new()
    {
        new(text("cs2hun.hud_skins_weapons"), page == MenuPage.Skins, new MenuAction.Open(new MenuPlace(MenuPage.Skins))),
        new(text("cs2hun.hud_skins_knife"), page == MenuPage.Knives, new MenuAction.Open(new MenuPlace(MenuPage.Knives))),
        new(text("cs2hun.hud_skins_gloves"), page == MenuPage.Gloves, new MenuAction.Open(new MenuPlace(MenuPage.Gloves))),
        new(text("cs2hun.hud_agents_t"), page == MenuPage.Agents && team == 2, new MenuAction.Open(new MenuPlace(MenuPage.Agents, 2))),
        new(text("cs2hun.hud_agents_ct"), page == MenuPage.Agents && team == 3, new MenuAction.Open(new MenuPlace(MenuPage.Agents, 3))),
    };

    public static MenuScreen Skins(HudText text, IReadOnlyList<(int Defindex, string Icon, string Name)> weapons) => new(MenuPage.Skins)
    {
        Segments = Looks(text, MenuPage.Skins),
        Tiles = weapons.Chunk(HudIds.TilesPerRow).Select(row => (IReadOnlyList<MenuTile>)row
            .Select(w => new MenuTile(w.Icon, w.Name, null, new MenuAction.Go(new MenuPlace(MenuPage.SkinList, w.Defindex)))).ToList()).ToList(),
    };

    private static MenuRow Choice(HudText text, string label, string side, bool chosen, MenuAction action) =>
        new(label, chosen ? text("cs2hun.hud_skin_chosen") : side, chosen, action);

    public static MenuScreen SkinList(HudText text, int defindex, IReadOnlyList<SkinChoice> skins, int? chosen) => new(MenuPage.SkinList, SkinCatalog.WeaponTitle(skins))
    {
        Rows = SkinCatalog.Labels(skins).Zip(skins, (label, s) => Choice(text, label, "", s.Paint == chosen, new MenuAction.PickSkin(defindex, s.Paint, label))).ToList(),
        Empty = text("cs2hun.hud_skinlist_empty"),
        Second = skins.Count == 0 ? null : new MenuButton(text("cs2hun.hud_skin_default"), new MenuAction.PickSkin(defindex, 0, text("cs2hun.hud_skin_default"))),
    };

    // A kattintott kés rögtön az övé, és nyílik a skinjeinek listája. chosen: a mostani kése, null: gyári.
    public static MenuScreen Knives(HudText text, IReadOnlyList<SkinItem> knives, string? chosen) => new(MenuPage.Knives)
    {
        Segments = Looks(text, MenuPage.Knives),
        Rows = knives.Select(k => Choice(text, k.Title, "", k.WeaponName == chosen, new MenuAction.PickKnife(k.WeaponName, k.Defindex))).ToList(),
        Empty = text("cs2hun.hud_skinlist_empty"),
        Second = new MenuButton(text("cs2hun.hud_knife_default"), new MenuAction.PickKnife(SkinCatalog.DefaultKnife, 0)),
    };

    // Előbb a típus, utána a skinje. chosen: a mostani kesztyűje, null: gyári.
    public static MenuScreen Gloves(HudText text, IReadOnlyList<SkinItem> gloves, int? chosen) => new(MenuPage.Gloves)
    {
        Segments = Looks(text, MenuPage.Gloves),
        Rows = gloves.Select(g => Choice(text, g.Title, "", g.Defindex == chosen, new MenuAction.Go(new MenuPlace(MenuPage.GloveList, g.Defindex)))).ToList(),
        Empty = text("cs2hun.hud_skinlist_empty"),
        Second = DefaultGlove(text),
    };

    // chosen: a mostani festése, ha épp ilyen típusú kesztyűje van.
    public static MenuScreen GloveList(HudText text, IReadOnlyList<SkinChoice> skins, int? chosen) => new(MenuPage.GloveList, SkinCatalog.WeaponTitle(skins))
    {
        Rows = SkinCatalog.Labels(skins).Zip(skins, (label, s) => Choice(text, label, "", s.Paint == chosen, new MenuAction.PickGlove(s.Defindex, s.Paint))).ToList(),
        Empty = text("cs2hun.hud_skinlist_empty"),
        Second = DefaultGlove(text),
    };

    private static MenuButton DefaultGlove(HudText text) => new(text("cs2hun.hud_glove_default"), new MenuAction.PickGlove(0, 0));

    public static MenuScreen Agents(HudText text, int team, IReadOnlyList<AgentChoice> agents, string? chosen) => new(MenuPage.Agents)
    {
        Segments = Looks(text, MenuPage.Agents, team),
        Rows = agents.Select(a => Choice(text, a.Name, a.Faction, a.Model == chosen, new MenuAction.PickAgent(team, a.Model))).ToList(),
        Empty = text("cs2hun.hud_skinlist_empty"),
        Second = new MenuButton(text("cs2hun.hud_agent_default"), new MenuAction.PickAgent(team, null)),
    };

    // --- Segítség és jelentés -----------------------------------------------------------------------------------------
    // key: nála működik az I billentyű.
    public static MenuScreen Help(HudText text, bool key) => new(MenuPage.Help, text("cs2hun.hud_help"))
    {
        Help = Enumerable.Range(1, HudIds.HelpRows).Select(i => (Command: i > 1 ? text($"cs2hun.hud_help_{i}_c") : key ? text("cs2hun.hud_menu_key") : "!menu", Text: text($"cs2hun.hud_help_{i}_t"))).ToList(),
        Main = new MenuButton(text("cs2hun.hud_report"), new MenuAction.Go(new MenuPlace(MenuPage.Report))),
    };

    // /report: kit jelent. last: a legutóbbi ellenfele.
    public static MenuScreen Report(HudText text, IReadOnlyList<ReportTarget> players, ulong? last, Func<ulong, int?> tierOf) =>
        new(MenuPage.Report, text("cs2hun.hud_report"), text("cs2hun.hud_report_sub"))
        {
            Rows = players.Select(p => new MenuRow(p.Name, p.Left ? text("cs2hun.hud_report_left") : p.Id == last ? text("cs2hun.hud_report_last") : "", false,
                new MenuAction.Reported(p.Id), HudIds.RankIcon(tierOf(p.Id)))).ToList(),
            Empty = text("cs2hun.hud_duel_empty"),
        };

    public static MenuScreen ReportReason(HudText text, string name) => new(MenuPage.ReportReason, text("cs2hun.hud_report_reason", name), text("cs2hun.hud_report_reason_sub"))
    {
        Rows = ReportRules.Reasons.Select(id => new MenuRow(text($"cs2hun.report_reason_{id}"), "", false, new MenuAction.Reason(id))).ToList(),
        RowsRight = Array.Empty<MenuRow>(),
    };
}

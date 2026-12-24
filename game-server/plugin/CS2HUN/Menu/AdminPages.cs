// Az adminpanel oldalai: ki van fent, kik léptek ki, a futó kitiltások és némítások, pályaváltás, napló; egy játékos
// adminlapja; az ok és az idő választása; a megerősítés.
//
// Csak azok a gombok kerülnek ki, amikhez a megnyitónak joga van (AdminRules.cs). Ez a kényelem miatt van így: a zár nem itt
// van, hanem a szerver kattintáskori ellenőrzésében (AdminDesk.cs).
using CS2HUN.Hud;

namespace CS2HUN.Menu;

internal enum PenaltyKind
{
    Ban,
    Gag,
    Mute,
    Silence,
    Warn,
}

// Egy sor a SimpleAdmin adatbázisából. LeftMinutes: ennyi van hátra (null: végleges); Active: most is érvényes.
internal sealed record Penalty(int Id, PenaltyKind Kind, ulong SteamId, string Name, string Admin, string Reason, int Minutes, DateTime Created, int? LeftMinutes, bool Active);

// Egy játékos büntetései összesen, és ami most érvényes.
internal sealed record AdminFile(int Bans, int Mutes, int Warns, IReadOnlyList<Penalty> Active);

// Akinek az adminlapját nézik. Ping és Minutes (mióta van fent) csak fent lévőnél; File null: még tölt.
internal sealed record AdminSubject(ulong Id, string Name, int? Elo, int? Tier, bool Online, PlayerState State, PlayerRole Role, int Ping, int Minutes, bool Self, bool MayTarget, AdminFile? File, bool Unread = false);

// Az épp összeállított művelet.
internal sealed record AdminDraft(AdminDeed Deed, ulong Target, string Name, string? Reason = null, int? Minutes = null, string? Map = null);

internal static class AdminPages
{
    // --- Listák -------------------------------------------------------------------------------------------------------
    private static List<MenuSegment> Desk(HudText text, MenuPage page, Func<string, bool> has)
    {
        var list = new List<MenuSegment>();
        foreach (var (at, key, show) in new[]
        {
            (MenuPage.AdminPlayers, "players", true), (MenuPage.AdminLeft, "left", true), (MenuPage.AdminBans, "bans", true), (MenuPage.AdminMutes, "mutes", true),
            (MenuPage.AdminMaps, "maps", AdminRules.Has(AdminDeed.Map, has)), (MenuPage.AdminLog, "log", true),
        })
        {
            if (show) list.Add(new MenuSegment(text($"cs2hun.hud_admin_{key}"), page == at, new MenuAction.Open(new MenuPlace(at))));
        }
        return list;
    }

    // flags: a most némított játékosok jele a sor végén.
    public static MenuScreen Players(HudText text, IReadOnlyList<MenuPlayer> players, Func<ulong, bool> muted, Func<string, bool> has) => new(MenuPage.AdminPlayers)
    {
        Segments = Desk(text, MenuPage.AdminPlayers, has),
        Rows = MenuPages.Sorted(players).Select(p => new MenuRow(p.Name, muted(p.Id) ? text("cs2hun.hud_admin_is_muted") : MenuPages.StateOf(text, p.State), false,
            new MenuAction.Go(new MenuPlace(MenuPage.AdminPlayer, Player: p.Id)), HudIds.RankIcon(p.Tier), MenuPages.ToneOf(p.Role))).ToList(),
        Empty = text("cs2hun.hud_duel_empty"),
    };

    public static MenuScreen Left(HudText text, IReadOnlyList<ReportTarget> players, Func<ulong, int?> tierOf, Func<string, bool> has) => new(MenuPage.AdminLeft)
    {
        Segments = Desk(text, MenuPage.AdminLeft, has),
        Rows = players.Select(p => new MenuRow(p.Name, text("cs2hun.hud_report_left"), false, new MenuAction.Go(new MenuPlace(MenuPage.AdminPlayer, Player: p.Id)), HudIds.RankIcon(tierOf(p.Id)))).ToList(),
        Empty = text("cs2hun.hud_admin_left_none"),
    };

    // page: AdminBans, AdminMutes vagy AdminLog. penalties null: még tölt vagy nem érhető el (problem).
    public static MenuScreen Penalties(HudText text, MenuPage page, IReadOnlyList<Penalty>? penalties, bool problem, Func<string, bool> has) => new(page)
    {
        Segments = Desk(text, page, has),
        Rows = (penalties ?? Array.Empty<Penalty>()).Select(p => new MenuRow(p.Name,
            page == MenuPage.AdminLog ? Stamp(p.Created) : Remaining(text, p), false,
            new MenuAction.Go(new MenuPlace(MenuPage.AdminPenalty, p.Id * 10 + (int)p.Kind)), IconOf(p.Kind))).ToList(),
        Empty = text(problem ? "cs2hun.hud_admin_no_data" : penalties == null ? "cs2hun.hud_admin_loading" : page switch
        {
            MenuPage.AdminBans => "cs2hun.hud_admin_bans_none",
            MenuPage.AdminMutes => "cs2hun.hud_admin_mutes_none",
            _ => "cs2hun.hud_admin_log_none",
        }),
    };

    public static MenuScreen Maps(HudText text, IReadOnlyList<string> maps, string now, Func<string, bool> has) => new(MenuPage.AdminMaps)
    {
        Segments = Desk(text, MenuPage.AdminMaps, has),
        Rows = maps.Select(m => m.Equals(now, StringComparison.OrdinalIgnoreCase) ? new MenuRow(m, text("cs2hun.hud_admin_map_now"), true, null) : new MenuRow(m, "", false, new MenuAction.DeedMap(m))).ToList(),
        Empty = text("cs2hun.hud_admin_no_data"),
    };

    // --- Egy játékos adminlapja ---------------------------------------------------------------------------------------
    public static MenuScreen Player(HudText text, AdminSubject who, Func<string, bool> has)
    {
        var file = who.File;
        PenaltyKind? Muted(params PenaltyKind[] kinds) => file?.Active.Where(p => kinds.Contains(p.Kind)).Select(p => (PenaltyKind?)p.Kind).FirstOrDefault();
        var target = new AdminTarget(who.Id, who.Online ? 0 : null, who.Self, who.MayTarget);
        var acts = new List<MenuAct>();
        void Offer(AdminDeed deed, MenuTone tone = MenuTone.Plain)
        {
            if (AdminRules.Check(deed, has, target, draft: true) == AdminVerdict.Ok) acts.Add(new MenuAct(IconOf(deed), text(DeedKey(deed)), new MenuAction.Deed(deed), tone));
        }
        // A némítások helyén a feloldásuk áll, ha most érvényesek.
        if (Muted(PenaltyKind.Silence) != null) Offer(AdminDeed.Unsilence, MenuTone.Main);
        if (Muted(PenaltyKind.Gag) != null) Offer(AdminDeed.Ungag, MenuTone.Main);
        if (Muted(PenaltyKind.Mute) != null) Offer(AdminDeed.Unmute, MenuTone.Main);
        if (Muted(PenaltyKind.Ban) != null) Offer(AdminDeed.Unban, MenuTone.Main);
        Offer(AdminDeed.Warn);
        if (Muted(PenaltyKind.Gag, PenaltyKind.Silence) == null) Offer(AdminDeed.Gag);
        if (Muted(PenaltyKind.Mute, PenaltyKind.Silence) == null) Offer(AdminDeed.Mute);
        if (Muted(PenaltyKind.Gag, PenaltyKind.Mute, PenaltyKind.Silence) == null) Offer(AdminDeed.Silence);
        if (who.State != PlayerState.Watching) Offer(AdminDeed.Spectate);
        if (who.State != PlayerState.Watching) Offer(AdminDeed.Slay, MenuTone.Danger);
        Offer(AdminDeed.Kick, MenuTone.Danger);
        if (Muted(PenaltyKind.Ban) == null) Offer(AdminDeed.Ban, MenuTone.Danger);

        var facts = new List<(string, string)>
        {
            (text("cs2hun.hud_fact_steam"), who.Id.ToString(System.Globalization.CultureInfo.InvariantCulture)),
            (text("cs2hun.hud_fact_state"), who.Online ? MenuPages.StateOf(text, who.State) : text("cs2hun.hud_report_left")),
            (text("cs2hun.hud_fact_elo"), who.Elo is int elo ? $"{HudViews.Number(elo)} ({(who.Tier is int tier ? CS2HUN.Arena.RankUpBanner.NameOf(tier) : "–")})" : text("cs2hun.hud_player_unranked")),
        };
        if (who.Online)
        {
            facts.Add((text("cs2hun.hud_fact_here"), Span(text, who.Minutes)));
            facts.Add((text("cs2hun.hud_fact_ping"), $"{HudViews.Number(who.Ping)} ms"));
        }
        facts.Add((text("cs2hun.hud_fact_before"), file == null ? text(who.Unread ? "cs2hun.hud_admin_no_data" : "cs2hun.hud_admin_loading") : file.Bans + file.Mutes + file.Warns == 0 ? text("cs2hun.hud_fact_none")
            : Counts(text, file)));
        facts.AddRange((file?.Active ?? Array.Empty<Penalty>()).Where(p => p.Kind != PenaltyKind.Warn).Take(2).Select(p => (text(KindKey(p.Kind)), $"{Remaining(text, p)}, {p.Reason}")));
        return new MenuScreen(MenuPage.AdminPlayer, who.Name, who.Self ? text("cs2hun.hud_admin_self") : !who.MayTarget ? text("cs2hun.hud_admin_protected") : "") { Facts = facts, Acts = acts };
    }

    // Egy büntetés részletei; ha érvényes és van hozzá jog, a feloldása.
    public static MenuScreen PenaltyCard(HudText text, Penalty penalty, Func<string, bool> has)
    {
        var lift = LiftOf(penalty.Kind);
        var acts = new List<MenuAct>();
        if (penalty.Active && penalty.SteamId != 0 && lift is { } deed && AdminRules.Has(deed, has)) acts.Add(new MenuAct(IconOf(deed), text(DeedKey(deed)), new MenuAction.Deed(deed), MenuTone.Main));
        if (penalty.SteamId != 0) acts.Add(new MenuAct("icon-players", text("cs2hun.hud_act_player"), new MenuAction.Go(new MenuPlace(MenuPage.AdminPlayer, Player: penalty.SteamId))));
        return new MenuScreen(MenuPage.AdminPenalty, penalty.Name, text(KindKey(penalty.Kind)))
        {
            Facts = new List<(string, string)>
            {
                (text("cs2hun.hud_fact_reason"), penalty.Reason),
                (text("cs2hun.hud_fact_by"), penalty.Admin),
                (text("cs2hun.hud_fact_when"), Stamp(penalty.Created)),
                (text("cs2hun.hud_fact_length"), Length(text, penalty.Minutes)),
                (text("cs2hun.hud_fact_now"), penalty.Active ? Remaining(text, penalty) : text("cs2hun.hud_fact_over")),
                (text("cs2hun.hud_fact_steam"), penalty.SteamId == 0 ? "–" : penalty.SteamId.ToString(System.Globalization.CultureInfo.InvariantCulture)),
            },
            Acts = acts,
        };
    }

    // --- Ok, idő, megerősítés -----------------------------------------------------------------------------------------
    // Bal hasáb: miért; jobb: mennyi időre. A „Tovább” csak akkor van kint, ha minden megvan.
    public static MenuScreen Terms(HudText text, AdminDraft draft, Func<string, bool> has)
    {
        var minutes = AdminRules.MinutesOf(draft.Deed, has);
        var ready = draft.Reason != null && (minutes.Count == 0 || draft.Minutes != null);
        return new MenuScreen(MenuPage.AdminTerms, $"{text(DeedKey(draft.Deed))}: {draft.Name}", ready ? "" : text(minutes.Count == 0 ? "cs2hun.hud_admin_pick_reason" : "cs2hun.hud_admin_pick_both"))
        {
            Rows = AdminRules.ReasonsOf(draft.Deed).Select(id => new MenuRow(text($"cs2hun.hud_admin_reason_{id}"), "", id == draft.Reason, new MenuAction.DeedReason(id))).ToList(),
            RowsRight = minutes.Select(m => new MenuRow(Length(text, m), "", m == draft.Minutes, new MenuAction.DeedMinutes(m))).ToList(),
            Main = ready ? new MenuButton(text("cs2hun.hud_admin_next"), new MenuAction.DeedReview(), MenuTone.Main) : null,
        };
    }

    public static MenuScreen Confirm(HudText text, AdminDraft draft)
    {
        var lifts = AdminRules.Lifts(draft.Deed);
        var line = draft.Reason != null ? text("cs2hun.hud_admin_confirm_reason", text($"cs2hun.hud_admin_reason_{draft.Reason}")) : draft.Deed == AdminDeed.Map ? text("cs2hun.hud_admin_confirm_map") : "";
        return new MenuScreen(MenuPage.AdminConfirm)
        {
            Confirm = new MenuConfirm(IconOf(draft.Deed), text($"cs2hun.hud_admin_ask_{Key(draft.Deed)}", draft.Map ?? draft.Name), line,
                draft.Minutes is int minutes ? text("cs2hun.hud_admin_confirm_time", Length(text, minutes)) : "",
                new MenuButton(text($"cs2hun.hud_admin_yes_{Key(draft.Deed)}"), new MenuAction.DeedDo(), lifts || draft.Deed == AdminDeed.Map ? MenuTone.Main : MenuTone.Danger),
                new MenuButton(text("cs2hun.hud_admin_no"), new MenuAction.Back())),
        };
    }

    // „1 kitiltás, 2 némítás”: ami nem volt, az nincs benne.
    private static string Counts(HudText text, AdminFile file) => string.Join(", ", new[] { ("bans", file.Bans), ("mutes", file.Mutes), ("warns", file.Warns) }
        .Where(c => c.Item2 > 0).Select(c => text($"cs2hun.hud_count_{c.Item1}", c.Item2)));

    // --- Szavak -------------------------------------------------------------------------------------------------------
    private static string Key(AdminDeed deed) => deed.ToString().ToLowerInvariant();
    public static string DeedKey(AdminDeed deed) => $"cs2hun.hud_deed_{Key(deed)}";
    public static string KindKey(PenaltyKind kind) => $"cs2hun.hud_kind_{kind.ToString().ToLowerInvariant()}";

    public static AdminDeed? LiftOf(PenaltyKind kind) => kind switch
    {
        PenaltyKind.Ban => AdminDeed.Unban,
        PenaltyKind.Gag => AdminDeed.Ungag,
        PenaltyKind.Mute => AdminDeed.Unmute,
        PenaltyKind.Silence => AdminDeed.Unsilence,
        _ => null,
    };

    public static string IconOf(PenaltyKind kind) => kind switch
    {
        PenaltyKind.Ban => "icon-ban",
        PenaltyKind.Gag => "icon-gag",
        PenaltyKind.Mute => "icon-mute",
        PenaltyKind.Silence => "icon-silence",
        _ => "icon-warn",
    };

    public static string IconOf(AdminDeed deed) => deed switch
    {
        AdminDeed.Ban => "icon-ban",
        AdminDeed.Gag => "icon-gag",
        AdminDeed.Mute => "icon-mute",
        AdminDeed.Silence => "icon-silence",
        AdminDeed.Warn => "icon-warn",
        AdminDeed.Kick => "icon-kick",
        AdminDeed.Slay => "icon-slay",
        AdminDeed.Spectate => "icon-watch",
        AdminDeed.Map => "icon-map",
        _ => "icon-check",
    };

    // „10 perc”, „1 óra”, „3 nap”, „végleges”.
    public static string Length(HudText text, int minutes) => minutes <= 0 ? text("cs2hun.hud_time_forever") : Span(text, minutes);

    public static string Span(HudText text, int minutes) =>
        minutes >= AdminRules.Day ? text("cs2hun.hud_time_days", minutes / AdminRules.Day)
            : minutes >= 60 ? text("cs2hun.hud_time_hours", minutes / 60) : text("cs2hun.hud_time_minutes", Math.Max(1, minutes));

    // Mennyi van hátra belőle.
    public static string Remaining(HudText text, Penalty penalty) => penalty.LeftMinutes is int left ? text("cs2hun.hud_time_left", Span(text, left)) : text("cs2hun.hud_time_forever");

    private static string Stamp(DateTime at) => at.ToString("MM. dd. HH:mm", System.Globalization.CultureInfo.InvariantCulture);
}

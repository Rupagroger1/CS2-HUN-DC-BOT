// A kattintható menü (!menu) oldalai: Fegyverek, Skinek, Párbaj, Statisztika, Segítség. Itt az oldalak tartalma és az, hogy
// melyik gomb mit jelent; a kattintás végrehajtása a HudMenuSessions.cs-ben van.
//
// Az elrendezésben (cs2hun_hud.xml) minden gombnak állandó neve van (tile_1 … tile_18, row_1 … row_12, act_1, act_2): a
// szerver oldalanként mondja meg, mit jelentenek (Clicks). Amelyik gomb nincs kint, annak nincs jelentése: egy régi, késve
// megérkező kattintás így nem csinál semmit.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
using System.Globalization;
using CS2HUN.Arena;

namespace CS2HUN.Hud;

internal enum HudPage
{
    Guns,
    Skins,
    SkinList,
    // Kések; kesztyűtípusok és egy típus skinjei; egy oldal ügynökei.
    Knives,
    Gloves,
    GloveList,
    Agents,
    Duel,
    Me,
    Help,
    // /report (Reports.cs): kit, és miért.
    Report,
    ReportReason,
}

internal abstract record HudAction
{
    public sealed record Open(HudPage Page) : HudAction;
    // Egy kör be- vagy kikapcsolása (WeaponPrefs kulcsa).
    public sealed record Toggle(string Key) : HudAction;
    public sealed record AllRounds : HudAction;
    public sealed record WeaponSkins(int Defindex) : HudAction;
    public sealed record PickSkin(int Defindex, int Paint, string Label) : HudAction;
    // Kés: a gyári a SkinCatalog.DefaultKnife (akkor nincs skinlistája, Defindex 0).
    public sealed record PickKnife(string Weapon, int Defindex) : HudAction;
    public sealed record GloveSkins(int Defindex) : HudAction;
    // Defindex 0: a gyári kesztyű.
    public sealed record PickGlove(int Defindex, int Paint) : HudAction;
    // Az ügynökök másik oldala (2 = T, 3 = CT); Model null: a gyári.
    public sealed record AgentSide(int Team) : HudAction;
    public sealed record PickAgent(int Team, string? Model) : HudAction;
    public sealed record Challenge(ulong Player) : HudAction;
    public sealed record Answer(bool Accept) : HudAction;
    public sealed record Reported(ulong Player) : HudAction;
    public sealed record Reason(string Id) : HudAction;
    public sealed record Turn(int By) : HudAction;
    // Játékosból néző, nézőből játékos.
    public sealed record Switch : HudAction;
    public sealed record Close : HudAction;
}

// On: kapcsoló be vagy ki; null: nem kapcsoló, hanem továbbvisz.
internal sealed record HudTile(string Icon, string Text, bool? On, HudAction Action);

internal sealed record HudGroup(string Title, IReadOnlyList<HudTile> Tiles);

// Badge: a név előtti rangjelvény osztálya (a skinek listáján nincs).
internal sealed record HudRow(string Text, string Side, bool On, HudAction Action, string? Badge = null);

internal sealed record HudButton(string Text, HudAction Action);

// Egy oldal tartalma. Csak az jelenik meg, ami nem null.
// Title: csak ha mást mond, mint a kijelölt fül (egy fegyver neve, a jelentés); különben üres.
internal sealed record HudScreen(HudPage Page, string Title, string Sub)
{
    // Az alcím most válasz vagy kérdés (kihívták, egy művelet eredménye): kiemelve.
    public bool Ask { get; init; }
    // Honnan jött ide: a „vissza” nyíl.
    public HudPage? Back { get; init; }
    public IReadOnlyList<HudGroup>? Groups { get; init; }
    public IReadOnlyList<HudRow>? Rows { get; init; }
    // Mit írjon a lista helyére, ha üres.
    public string Empty { get; init; } = "";
    public HudMe? Me { get; init; }
    public string MeNext { get; init; } = "";
    public HudRoad? MeRoad { get; init; }
    public string MeFoot { get; init; } = "";
    public IReadOnlyList<(string Command, string Text)>? Help { get; init; }
    public HudButton? Main { get; init; }
    public HudButton? Second { get; init; }
    public bool Paused { get; init; }
}

internal sealed record HudMenuView(HudPart Part, IReadOnlyDictionary<string, HudAction> Clicks, int PageIndex, int Pages);

// Egy ellenfél a Párbaj oldalon.
internal sealed record HudRival(ulong Id, string Name, int? Elo, bool Playing, int? Tier = null);

internal static class HudMenu
{
    private static readonly (HudPage Page, string Key)[] Nav =
    {
        (HudPage.Guns, "guns"), (HudPage.Skins, "skins"), (HudPage.Duel, "duel"), (HudPage.Me, "me"), (HudPage.Help, "help"),
    };

    // Lapszám helyett: az a lap, amelyiken a kiválasztott sor van (egy lista első megnyitásakor).
    public const int AtChosen = -1;

    public static int PagesOf(int rows) => Math.Max(1, (rows + HudIds.Rows - 1) / HudIds.Rows);

    public static HudMenuView Render(HudText text, HudScreen screen, int pageIndex = 0)
    {
        var part = new HudPart();
        var clicks = new Dictionary<string, HudAction>();
        void Button(string id, HudAction action, bool show = true)
        {
            clicks[id] = action;
            if (show) part.With(id, HudIds.Shown);
        }

        // Az aloldalak a saját fülük alatt vannak.
        var active = screen.Page switch
        {
            HudPage.SkinList or HudPage.Knives or HudPage.Gloves or HudPage.GloveList or HudPage.Agents => HudPage.Skins,
            HudPage.Report or HudPage.ReportReason => HudPage.Help,
            _ => screen.Page,
        };
        foreach (var (page, key) in Nav)
        {
            part.Say($"nav_{key}_t", text($"cs2hun.hud_nav_{key}"));
            part.With($"nav_{key}", "active", page == active);
            Button($"nav_{key}", new HudAction.Open(page), show: false);
        }
        // A régebbi csomagban nincs szem jel: ott az icon-pause látszik.
        part.Say("nav_pause_t", text(screen.Paused ? "cs2hun.hud_nav_play" : "cs2hun.hud_nav_watch")).With("nav_pause_i", screen.Paused ? "icon-play" : "icon-pause")
            .With("nav_pause_i", "icon-watch", !screen.Paused);
        part.Say("nav_close_t", text("cs2hun.hud_nav_close"));
        Button("nav_pause", new HudAction.Switch(), show: false);
        Button("nav_close", new HudAction.Close(), show: false);
        part.Say("page_title", screen.Title).With("page_title", HudIds.Shown, screen.Title.Length > 0).Say("page_sub", screen.Sub).With("page_sub", "ask", screen.Ask);
        if (screen.Back is { } back) Button("page_back", new HudAction.Open(back));

        if (screen.Groups is { } groups)
        {
            part.With("tiles", HudIds.Shown);
            for (var g = 0; g < Math.Min(groups.Count, HudIds.Groups); g++)
            {
                part.With($"group_{g + 1}", HudIds.Shown).Say($"group_{g + 1}_t", groups[g].Title);
                for (var t = 0; t < Math.Min(groups[g].Tiles.Count, HudIds.TilesPerGroup); t++)
                {
                    var tile = groups[g].Tiles[t];
                    var id = $"tile_{g * HudIds.TilesPerGroup + t + 1}";
                    Button(id, tile.Action);
                    part.With(id, "on", tile.On == true).With(id, "link", tile.On == null).With($"{id}_i", tile.Icon).Say($"{id}_t", tile.Text);
                }
            }
        }

        var pages = 1;
        if (screen.Rows is { } rows)
        {
            pages = PagesOf(rows.Count);
            if (pageIndex == AtChosen) pageIndex = rows.TakeWhile(row => !row.On).Count() is var at && at < rows.Count ? at / HudIds.Rows : 0;
            pageIndex = Math.Clamp(pageIndex, 0, pages - 1);
            part.With("rows", HudIds.Shown).With("rows_empty", HudIds.Shown, rows.Count == 0).Say("rows_empty", screen.Empty);
            foreach (var (row, i) in rows.Skip(pageIndex * HudIds.Rows).Take(HudIds.Rows).Select((row, i) => (row, i)))
            {
                var id = $"row_{i + 1}";
                Button(id, row.Action);
                part.With(id, "on", row.On).Say($"{id}_t", row.Text).Say($"{id}_s", row.Side);
                if (row.Badge != null) part.With($"{id}_i", HudIds.Shown).With($"{id}_i", row.Badge);
            }
            if (pages > 1)
            {
                part.With("pager", HudIds.Shown).Say("page_no", $"{pageIndex + 1} / {pages}");
                Button("page_prev", new HudAction.Turn(-1), show: false);
                Button("page_next", new HudAction.Turn(1), show: false);
            }
        }

        if (screen.Me is { } me)
        {
            part.With("me", HudIds.Shown).With("me_badge", HudIds.RankIcon(me.Tier))
                .Say("me_rank", me.Tier is int tier ? RankUpBanner.NameOf(tier) : text("cs2hun.hud_me_unranked")).Say("me_next", screen.MeNext).Say("me_foot", screen.MeFoot)
                .Say("me_elo", me.Elo is int elo ? Number(elo) : "–").Say("me_elo_l", "ELO")
                .Say("me_place", me.Place is int place ? $"{Number(place)}." : "–").Say("me_place_l", text("cs2hun.hud_me_place"));
            if (screen.MeRoad is { } road) part.With("me_fill", $"p-{road.Step}", road.Step > 0).With("me_goal", HudIds.RankIcon(road.Next));
            else part.With("me", "no-road");
        }

        if (screen.Help is { } help)
        {
            part.With("help", HudIds.Shown);
            foreach (var ((command, what), i) in help.Take(HudIds.HelpRows).Select((h, i) => (h, i)))
            {
                part.With($"help_{i + 1}", HudIds.Shown).Say($"help_{i + 1}_c", command).Say($"help_{i + 1}_t", what);
            }
        }

        if (screen.Main is { } main)
        {
            Button("act_1", main.Action);
            part.Say("act_1_t", main.Text);
        }
        if (screen.Second is { } second)
        {
            Button("act_2", second.Action);
            part.Say("act_2_t", second.Text);
        }
        return new HudMenuView(part, clicks, pageIndex, pages);
    }

    private static string Number(int value) => value.ToString(CultureInfo.InvariantCulture);

    // --- Az oldalak ---------------------------------------------------------------------------------------------------
    // Fegyverek (!guns): mely körökkel játszik. A kikapcsolt csempe sötét, a bekapcsolt zöld.
    public static HudScreen Guns(HudText text, IReadOnlyList<WeaponCategory> categories, Func<string, string> categoryName,
        Func<string, string> itemName, Func<string, string> icon, Func<string, bool> enabled, bool paused, bool refused = false) =>
        new(HudPage.Guns, "", text(refused ? "cs2hun.hud_guns_keep_one" : "cs2hun.hud_guns_sub"))
        {
            Ask = refused,
            Groups = categories.Select(c => new HudGroup(categoryName(c.Id),
                c.Weapons.Select(w => new HudTile(icon(w), itemName(w), enabled(w), new HudAction.Toggle(w))).ToList())).ToList(),
            Main = categories.SelectMany(c => c.Weapons).All(enabled) ? null : new HudButton(text("cs2hun.hud_guns_all"), new HudAction.AllRounds()),
            Paused = paused,
        };

    // Skinek: előbb a fegyver, utána a listája; alul a kés, a kesztyű és az ügynök.
    public static HudScreen Skins(HudText text, IReadOnlyList<(int Defindex, string Icon, string Name)> weapons, bool paused) =>
        new(HudPage.Skins, "", text("cs2hun.hud_skins_sub"))
        {
            Groups = weapons.Chunk(HudIds.TilesPerGroup).Take(HudIds.Groups - 1).Select((chunk, i) => new HudGroup(i == 0 ? text("cs2hun.hud_skins_weapons") : "",
                    chunk.Select(w => new HudTile(w.Icon, w.Name, null, new HudAction.WeaponSkins(w.Defindex))).ToList()))
                .Append(new HudGroup(text("cs2hun.hud_skins_more"), new[]
                {
                    new HudTile("i-knife", text("cs2hun.hud_skins_knife"), null, new HudAction.Open(HudPage.Knives)),
                    new HudTile("i-gloves", text("cs2hun.hud_skins_gloves"), null, new HudAction.Open(HudPage.Gloves)),
                    new HudTile("i-agent", text("cs2hun.hud_skins_agent"), null, new HudAction.Open(HudPage.Agents)),
                })).ToList(),
            Paused = paused,
        };

    private static HudRow Choice(HudText text, string label, string side, bool chosen, HudAction action) =>
        new(label, chosen ? text("cs2hun.hud_skin_chosen") : side, chosen, action);

    // knife: a kések listájáról jött ide.
    public static HudScreen SkinList(HudText text, int defindex, IReadOnlyList<SkinChoice> skins, int? chosen, bool paused, bool knife = false) =>
        new(HudPage.SkinList, SkinCatalog.WeaponTitle(skins), text("cs2hun.hud_skinlist_sub"))
        {
            Rows = SkinCatalog.Labels(skins).Zip(skins, (label, s) => Choice(text, label, "", s.Paint == chosen, new HudAction.PickSkin(defindex, s.Paint, label))).ToList(),
            Empty = text("cs2hun.hud_skinlist_empty"),
            Back = knife ? HudPage.Knives : HudPage.Skins,
            Second = skins.Count == 0 ? null : new HudButton(text("cs2hun.hud_skin_default"), new HudAction.PickSkin(defindex, 0, text("cs2hun.hud_skin_default"))),
            Paused = paused,
        };

    // Kések: a kattintott kés rögtön az övé, és nyílik a skinjeinek listája. chosen: a mostani kése, null: gyári.
    public static HudScreen Knives(HudText text, IReadOnlyList<SkinItem> knives, string? chosen, bool paused) =>
        new(HudPage.Knives, text("cs2hun.hud_skins_knife"), text("cs2hun.hud_knives_sub"))
        {
            Rows = knives.Select(k => Choice(text, k.Title, "", k.WeaponName == chosen, new HudAction.PickKnife(k.WeaponName, k.Defindex))).ToList(),
            Empty = text("cs2hun.hud_skinlist_empty"),
            Back = HudPage.Skins,
            Second = new HudButton(text("cs2hun.hud_knife_default"), new HudAction.PickKnife(SkinCatalog.DefaultKnife, 0)),
            Paused = paused,
        };

    // Kesztyűk: előbb a típus, utána a skinje. chosen: a mostani kesztyűje, null: gyári.
    public static HudScreen Gloves(HudText text, IReadOnlyList<SkinItem> gloves, int? chosen, bool paused) =>
        new(HudPage.Gloves, text("cs2hun.hud_skins_gloves"), text("cs2hun.hud_gloves_sub"))
        {
            Rows = gloves.Select(g => Choice(text, g.Title, "", g.Defindex == chosen, new HudAction.GloveSkins(g.Defindex))).ToList(),
            Empty = text("cs2hun.hud_skinlist_empty"),
            Back = HudPage.Skins,
            Second = DefaultGlove(text),
            Paused = paused,
        };

    // chosen: a mostani festése, ha épp ilyen típusú kesztyűje van.
    public static HudScreen GloveList(HudText text, IReadOnlyList<SkinChoice> skins, int? chosen, bool paused) =>
        new(HudPage.GloveList, SkinCatalog.WeaponTitle(skins), text("cs2hun.hud_skinlist_sub"))
        {
            Rows = SkinCatalog.Labels(skins).Zip(skins, (label, s) => Choice(text, label, "", s.Paint == chosen, new HudAction.PickGlove(s.Defindex, s.Paint))).ToList(),
            Empty = text("cs2hun.hud_skinlist_empty"),
            Back = HudPage.Gloves,
            Second = DefaultGlove(text),
            Paused = paused,
        };

    private static HudButton DefaultGlove(HudText text) => new(text("cs2hun.hud_glove_default"), new HudAction.PickGlove(0, 0));

    // Ügynökök, oldalanként (team: 2 = T, 3 = CT): az arénában a két oldal párbajonként cserélődik.
    public static HudScreen Agents(HudText text, int team, IReadOnlyList<AgentChoice> agents, string? chosen, bool paused)
    {
        var other = team == 2 ? 3 : 2;
        return new HudScreen(HudPage.Agents, text(team == 2 ? "cs2hun.hud_agents_t" : "cs2hun.hud_agents_ct"), "")
        {
            Rows = agents.Select(a => Choice(text, a.Name, a.Faction, a.Model == chosen, new HudAction.PickAgent(team, a.Model))).ToList(),
            Empty = text("cs2hun.hud_skinlist_empty"),
            Back = HudPage.Skins,
            Main = new HudButton(text(other == 2 ? "cs2hun.hud_agents_to_t" : "cs2hun.hud_agents_to_ct"), new HudAction.AgentSide(other)),
            Second = new HudButton(text("cs2hun.hud_agent_default"), new HudAction.PickAgent(team, null)),
            Paused = paused,
        };
    }

    // Párbaj: kihívás név beírása nélkül. inviter: aki épp kihívta (akkor a két gomb a válasz).
    public static HudScreen Duel(HudText text, IReadOnlyList<HudRival> rivals, ulong? partner, string? inviter, bool paused) =>
        new(HudPage.Duel, "", inviter != null ? text("cs2hun.hud_duel_invited", inviter) : text("cs2hun.hud_duel_sub"))
        {
            Ask = inviter != null,
            Rows = rivals.OrderByDescending(r => r.Playing).ThenByDescending(r => r.Elo ?? -1).ThenBy(r => r.Name, StringComparer.OrdinalIgnoreCase)
                .Select(r => new HudRow(r.Name,
                    r.Id == partner ? text("cs2hun.hud_duel_next") : !r.Playing ? text("cs2hun.hud_duel_away") : r.Elo is int elo ? text("cs2hun.hud_elo", elo) : "",
                    r.Id == partner, new HudAction.Challenge(r.Id), HudIds.RankIcon(r.Tier))).ToList(),
            Empty = text("cs2hun.hud_duel_empty"),
            Main = inviter != null ? new HudButton(text("cs2hun.hud_duel_yes"), new HudAction.Answer(true)) : null,
            Second = inviter != null ? new HudButton(text("cs2hun.hud_duel_no"), new HudAction.Answer(false)) : null,
            Paused = paused,
        };

    // thresholds: a rangok ELO-határai (SkillGroupElo).
    public static HudScreen Me(HudText text, HudMe me, IReadOnlyList<int> thresholds, bool paused)
    {
        var road = me.Elo is int elo ? HudRoad.Of(elo, me.Tier, thresholds) : null;
        return new HudScreen(HudPage.Me, "", text("cs2hun.hud_me_sub"))
        {
            Me = me,
            MeRoad = road,
            MeNext = me.Elo is not int now ? text("cs2hun.hud_me_none")
                : road is { } next ? text("cs2hun.hud_me_next", RankUpBanner.NameOf(next.Next), Math.Max(1, thresholds[next.Next - 1] - now)) : text("cs2hun.hud_me_top"),
            MeFoot = text("cs2hun.hud_me_foot"),
            Paused = paused,
        };
    }

    public static HudScreen Help(HudText text, bool paused) =>
        new(HudPage.Help, "", text("cs2hun.hud_help_sub"))
        {
            Help = Enumerable.Range(1, HudIds.HelpRows)
                .Select(i => (Command: text($"cs2hun.hud_help_{i}_c"), Text: text($"cs2hun.hud_help_{i}_t"))).ToList(),
            Main = new HudButton(text("cs2hun.hud_report"), new HudAction.Open(HudPage.Report)),
            Paused = paused,
        };

    // /report: kit jelent. last: a legutóbbi ellenfele.
    public static HudScreen Report(HudText text, IReadOnlyList<ReportTarget> players, ulong? last, bool paused, Func<ulong, int?> tierOf) =>
        new(HudPage.Report, text("cs2hun.hud_report"), text("cs2hun.hud_report_sub"))
        {
            Rows = players.Select(p => new HudRow(p.Name,
                p.Left ? text("cs2hun.hud_report_left") : p.Id == last ? text("cs2hun.hud_report_last") : "", false, new HudAction.Reported(p.Id), HudIds.RankIcon(tierOf(p.Id)))).ToList(),
            Empty = text("cs2hun.hud_duel_empty"),
            Back = HudPage.Help,
            Paused = paused,
        };

    public static HudScreen ReportReason(HudText text, string name, bool paused) =>
        new(HudPage.ReportReason, text("cs2hun.hud_report_reason", name), text("cs2hun.hud_report_reason_sub"))
        {
            Rows = ReportRules.Reasons.Select(id => new HudRow(text($"cs2hun.report_reason_{id}"), "", false, new HudAction.Reason(id))).ToList(),
            Back = HudPage.Report,
            Paused = paused,
        };
}

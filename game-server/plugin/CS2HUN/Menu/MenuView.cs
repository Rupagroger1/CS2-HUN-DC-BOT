// Az új menü egy oldalából a kliensnek küldendő szövegek és osztályok, és hogy melyik gomb mit jelent.
//
// Az elrendezésben (cs2hun_hud.xml, menu) minden gombnak állandó neve van (row_1 … row_14, do_1 … do_10): a szerver
// oldalanként mondja meg, mit jelentenek (Clicks). Amelyik gomb nincs kint, annak nincs jelentése: egy késve megérkező vagy
// hamisított kattintás így nem csinál semmit.
using CS2HUN.Hud;

namespace CS2HUN.Menu;

internal static class MenuView
{
    private static readonly (MenuPage Page, string Key)[] Nav =
    {
        (MenuPage.Home, "home"), (MenuPage.Players, "players"), (MenuPage.Guns, "guns"), (MenuPage.Skins, "skins"), (MenuPage.Help, "help"), (MenuPage.AdminPlayers, "admin"),
    };

    // Az aloldalak a saját pontjuk alatt vannak.
    private static MenuPage NavOf(MenuPage page) => page switch
    {
        MenuPage.Profile => MenuPage.Players,
        MenuPage.SkinList or MenuPage.Knives or MenuPage.Gloves or MenuPage.GloveList or MenuPage.Agents => MenuPage.Skins,
        MenuPage.Report or MenuPage.ReportReason => MenuPage.Help,
        _ => MenuPlace.IsAdmin(page) ? MenuPage.AdminPlayers : page,
    };

    public static int PagesOf(int rows) => Math.Max(1, (rows + HudIds.Rows - 1) / HudIds.Rows);

    // back: van hova visszalépni.
    public static MenuShown Render(HudText text, MenuSide side, MenuScreen screen, bool back, int index = 0)
    {
        var part = new HudPart();
        var clicks = new Dictionary<string, MenuAction>();
        void Button(string id, MenuAction action)
        {
            clicks[id] = action;
            part.With(id, HudIds.Shown);
        }

        // --- Oldalsáv
        part.Say("side_name", side.Name).Say("side_line", side.Line).With("side_badge", side.Badge);
        foreach (var (page, key) in Nav)
        {
            if (page == MenuPage.AdminPlayers && !side.Admin) continue;
            part.Say($"nav_{key}_t", text($"cs2hun.hud_nav_{key}")).With($"nav_{key}", "active", page == NavOf(screen.Page));
            Button($"nav_{key}", new MenuAction.Open(new MenuPlace(page)));
        }
        part.Say("nav_players_n", side.Invited ? text("cs2hun.hud_nav_invited") : side.Others > 0 ? HudViews.Number(side.Others) : "").With("nav_players_n", "ask", side.Invited);
        part.Say("side_switch_t", text(side.Watching ? "cs2hun.hud_nav_play" : "cs2hun.hud_nav_watch")).With("side_switch_i", side.Watching ? "icon-play" : "icon-watch");
        part.Say("side_close_t", text("cs2hun.hud_nav_close")).With("side_key", HudIds.Shown, side.Key).With("side_close_i", HudIds.Shown, !side.Key);
        Button("side_switch", new MenuAction.Switch());
        Button("side_close", new MenuAction.Close());
        part.With(HudIds.Menu, "admin", MenuPlace.IsAdmin(screen.Page));

        // --- Fejléc
        if (back) Button("page_back", new MenuAction.Back());
        part.Say("page_title", screen.Title).With("page_title", HudIds.Shown, screen.Title.Length > 0).Say("page_sub", screen.Sub);
        part.Say("notice_t", screen.Notice ?? "").With("notice", HudIds.Shown, screen.Notice != null);
        foreach (var (segment, i) in (screen.Segments ?? Array.Empty<MenuSegment>()).Take(HudIds.Segments).Select((s, i) => (s, i + 1)))
        {
            Button($"seg_{i}", segment.Action);
            part.Say($"seg_{i}_t", segment.Text).With($"seg_{i}", "active", segment.Active);
        }
        foreach (var (button, id) in new[] { (screen.Main, "go_1"), (screen.Second, "go_2") })
        {
            if (button == null) continue;
            Button(id, button.Action);
            part.Say($"{id}_t", button.Text).With(id, "danger", button.Tone == MenuTone.Danger);
        }

        // --- Az oldal darabjai
        if (screen.Hero is { } hero)
        {
            part.With("hero", HudIds.Shown).With("hero", "other", hero.Other).With("hero", "no-road", hero.Road == null)
                .With("hero_badge", hero.Badge).Say("hero_rank", hero.Rank).Say("hero_elo", hero.Elo).Say("hero_elo_l", "ELO").Say("hero_place", hero.Place)
                .Say("hero_next", hero.Next).Say("hero_vs", hero.Vs).Say("hero_vs_l", hero.VsLabel);
            if (hero.Road is { } road) part.With("hero_fill", $"p-{road.Step}", road.Step > 0).With("hero_goal", HudIds.RankIcon(road.Next));
        }
        if (screen.Top is { } top)
        {
            part.With("top", HudIds.Shown);
            foreach (var (line, i) in top.Take(HudIds.TopRows).Select((t, i) => (t, i + 1)))
            {
                part.With($"top_{i}", HudIds.Shown).With($"top_{i}", "on", line.Mine).With($"top_{i}_i", line.Icon)
                    .Say($"top_{i}_n", line.Place).Say($"top_{i}_t", line.Name).Say($"top_{i}_s", line.Elo);
            }
        }
        if (screen.Tiles is { } groups)
        {
            part.With("tiles", HudIds.Shown);
            foreach (var (tiles, g) in groups.Take(HudIds.TileRows).Select((tiles, g) => (tiles, g)))
            {
                foreach (var (tile, t) in tiles.Take(HudIds.TilesPerRow).Select((tile, t) => (tile, t)))
                {
                    var id = $"tile_{g * HudIds.TilesPerRow + t + 1}";
                    Button(id, tile.Action);
                    part.With(id, "on", tile.On == true).With(id, "link", tile.On == null).With($"{id}_i", tile.Icon).Say($"{id}_t", tile.Text);
                }
            }
        }

        var pages = 1;
        if (screen.Rows is { } rows)
        {
            part.With("rows", HudIds.Shown).With("rows_empty", HudIds.Shown, rows.Count == 0).Say("rows_empty", screen.Empty);
            if (screen.RowsRight is { } right)
            {
                index = 0;
                foreach (var (row, i) in rows.Take(HudIds.Rows / 2).Select((row, i) => (row, i + 1))) Row(row, i);
                foreach (var (row, i) in right.Take(HudIds.Rows / 2).Select((row, i) => (row, HudIds.Rows / 2 + i + 1))) Row(row, i);
            }
            else
            {
                pages = PagesOf(rows.Count);
                if (index == MenuPlace.AtChosen) index = rows.TakeWhile(row => !row.On).Count() is var at && at < rows.Count ? at / HudIds.Rows : 0;
                index = Math.Clamp(index, 0, pages - 1);
                foreach (var (row, i) in rows.Skip(index * HudIds.Rows).Take(HudIds.Rows).Select((row, i) => (row, i + 1))) Row(row, i);
            }
            if (pages > 1)
            {
                part.With("pager", HudIds.Shown).Say("page_no", $"{index + 1} / {pages}");
                Button("page_prev", new MenuAction.Turn(-1));
                Button("page_next", new MenuAction.Turn(1));
            }
        }

        foreach (var ((label, value), i) in (screen.Facts ?? Array.Empty<(string, string)>()).Take(HudIds.FactRows).Select((fact, i) => (fact, i + 1)))
        {
            part.With("facts", HudIds.Shown).With($"fact_{i}", HudIds.Shown).Say($"fact_{i}_l", label).Say($"fact_{i}_v", value);
        }
        if (screen.Acts is { Count: > 0 } acts)
        {
            // Az adatlap mellett csak a jobb hasáb fér el.
            var first = screen.Hero != null ? HudIds.Acts / 2 : 0;
            part.With("acts", HudIds.Shown);
            foreach (var (act, i) in acts.Take(HudIds.Acts - first).Select((act, i) => (act, first + i + 1)))
            {
                Button($"do_{i}", act.Action);
                part.Say($"do_{i}_t", act.Text).With($"do_{i}_i", act.Icon).With($"do_{i}", "main", act.Tone == MenuTone.Main).With($"do_{i}", "danger", act.Tone == MenuTone.Danger);
            }
        }
        foreach (var ((command, what), i) in (screen.Help ?? Array.Empty<(string, string)>()).Take(HudIds.HelpRows).Select((help, i) => (help, i + 1)))
        {
            part.With("help", HudIds.Shown).With($"help_{i}", HudIds.Shown).Say($"help_{i}_c", command).Say($"help_{i}_t", what);
        }
        if (screen.Confirm is { } confirm)
        {
            part.With("confirm", HudIds.Shown).With("confirm_i", confirm.Icon).Say("confirm_t", confirm.Title).Say("confirm_1", confirm.Line).Say("confirm_2", confirm.More)
                .Say("confirm_yes_t", confirm.Yes.Text).With("confirm_yes", "danger", confirm.Yes.Tone == MenuTone.Danger).Say("confirm_no_t", confirm.No.Text);
            Button("confirm_yes", confirm.Yes.Action);
            Button("confirm_no", confirm.No.Action);
        }
        return new MenuShown(part, clicks, index, pages);

        void Row(MenuRow row, int i)
        {
            var id = $"row_{i}";
            if (row.Action != null) Button(id, row.Action);
            else part.With(id, HudIds.Shown).With(id, "still");
            part.With(id, "on", row.On).Say($"{id}_t", row.Text).Say($"{id}_s", row.Side);
            if (row.Icon != null) part.With($"{id}_i", HudIds.Shown).With($"{id}_i", row.Icon);
            if (row.Tone != null) part.With($"{id}_t", row.Tone);
        }
    }
}

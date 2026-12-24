// Az új középső panelek (HUD) elemeinek nevei. Ugyanezek vannak a Workshop-csomag elrendezésében (cs2hun_hud.xml) és
// stílusában (cs2hun_hud.css); hogy tényleg megvannak-e, a scripts/hud/check.js nézi (a kliens a hiányzót némán kihagyja).
// A CounterStrikeSharp-tól független (scripts/arena-core-test).
using System.Globalization;
using CS2HUN.Arena;

namespace CS2HUN.Hud;

internal static class HudIds
{
    public const string Layout = "panorama/layout/custom_game/cs2hun_hud.xml";
    // A csomagban ezek vannak lefordítva (a menü és a belépési választó rajzai nélkül: MenuCompiled, HudEntryView.Compiled). Ha bármelyik hiányzik, a játékosnál nem jelenne meg semmi, vagy (régi csomagnál) lap
    // nélküli feliratok lebegnének; olyankor a régi középső doboz megy.
    public static readonly string[] Compiled = new[]
        {
            "panorama/layout/custom_game/cs2hun_hud.vxml_c",
            "panorama/styles/custom_game/cs2hun_hud.vcss_c",
        }
        .Concat(Enumerable.Range(0, 18).Select(tier => $"rank_{tier.ToString("00", CultureInfo.InvariantCulture)}")
            .Concat(new[]
            {
                "brand", "glint", "half_l_dark", "half_l_gold", "half_l_green", "half_l_quiet", "half_l_red", "half_r_dark", "half_r_gold", "hello_plate",
                "icon_duel", "icon_guns", "icon_me", "note_plate", "rank_bot", "rank_new", "sign_draw", "sign_duel", "sign_loss", "sign_menu", "sign_pause",
                "sign_search", "sign_win", "tally_head", "tally_part", "thin_l_green", "thin_l_red", "thin_r", "track_small",
            })
            .Select(image => $"panorama/images/custom_game/cs2hun/{image}.vsvg_c"))
        .ToArray();

    // Az új menü saját rajzai. Külön lista: a régebbi csomagban még nincsenek benne, ott a többi panel ettől még megy.
    public static readonly string[] MenuCompiled = new[]
        {
            "cut_end", "cut_start", "icon_admin", "icon_ban", "icon_check", "icon_close", "icon_gag", "icon_help", "icon_home", "icon_kick", "icon_map", "icon_mute",
            "icon_next", "icon_play", "icon_players", "icon_prev", "icon_report", "icon_silence", "icon_skins", "icon_slay", "icon_warn", "icon_watch",
            "menu_corner", "menu_corner_line", "menu_cut", "menu_line", "tile_edge", "track_large",
        }
        .Select(image => $"panorama/images/custom_game/cs2hun/{image}.vsvg_c").ToArray();

    public const string Shown = "shown";

    // Az önállóan ki- és bekapcsolható panelek.
    public const string Card = "card";
    public const string Elo = "elo";
    public const string Rank = "rank";
    public const string Tally = "tally";
    public const string Note = "note";
    public const string Hello = "hello";
    public const string Menu = "menu";
    // A belépési választó (HudEntryView.cs); a régebbi csomagban még nincs meg.
    public const string Entry = "entry";
    public static readonly string[] Sections = { Card, Elo, Rank, Tally, Note, Hello, Menu, Entry };

    // Az elrendezés ismétlődő elemei (scripts/hud/build-layout.js ugyanezekkel készíti).
    public const int TileRows = 3;
    public const int TilesPerRow = 6;
    public const int Rows = 14;
    public const int Segments = 6;
    public const int TopRows = 8;
    public const int FactRows = 8;
    public const int Acts = 10;
    public const int HelpRows = 8;

    // Ennyi lépésből áll az út a következő rangig (.p-1 … .p-20 a stílusban).
    public const int RoadSteps = 20;

    // A kártya bal felének színe; a rendes párbajé sötét, ehhez nem kell osztály.
    public const string Win = "win";
    public const string Loss = "loss";
    public const string Quiet = "quiet";

    // A fegyverek, amelyeknek ikonja van a stílusfájlban (.i-…).
    private static readonly HashSet<string> WeaponIcons = new(StringComparer.Ordinal)
    {
        "ak47", "m4a1", "m4a1_silencer", "awp", "ssg08", "usp_silencer", "glock", "deagle", "revolver", "knife", "famas", "galilar",
        "aug", "sg556", "scar20", "g3sg1", "hkp2000", "p250", "fiveseven", "tec9", "cz75a", "elite", "mac10", "mp9", "mp7", "mp5sd",
        "ump45", "p90", "bizon", "nova", "xm1014", "mag7", "sawedoff", "m249", "negev",
    };

    // „weapon_ak47” → „i-ak47”; ismeretlen vagy üres (késkör): a kés.
    public static string WeaponIcon(string? weapon)
    {
        var name = (weapon ?? "").Trim().ToLowerInvariant();
        if (name.StartsWith("weapon_", StringComparison.Ordinal)) name = name["weapon_".Length..];
        return WeaponIcons.Contains(name) ? $"i-{name}" : "i-knife";
    }

    public static string WeaponIcon(ArenaLoadout loadout) =>
        WeaponIcon(loadout.Primary.Length > 0 ? loadout.Primary : loadout.Secondary);

    // A rang jelvénye (0 = Silver I … 17 = Global Elite; null: még nincs rangja).
    public static string RankIcon(int? tier) => tier is int t ? $"r-{Math.Clamp(t, 0, RankUpBanner.Names.Length - 1)}" : "r-new";
    public const string BotRank = "r-bot";

    public static IEnumerable<string> AllWeaponIcons => WeaponIcons.Select(name => $"i-{name}");
}

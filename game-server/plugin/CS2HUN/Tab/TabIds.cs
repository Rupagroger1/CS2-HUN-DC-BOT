// A saját játékoslista (TAB) elemeinek nevei. Ugyanezek vannak a Workshop-csomag elrendezésében (cs2hun_tab.xml, készíti:
// scripts/hud/build-tab.js) és stílusában (cs2hun_tab.css); hogy tényleg megvannak-e, a scripts/hud/check.js nézi.
// A CounterStrikeSharp-tól független (scripts/arena-core-test).
using System.Globalization;

namespace CS2HUN.Tab;

internal static class TabIds
{
    public const string Layout = "panorama/layout/custom_game/cs2hun_tab.xml";
    // A csomag lefordított fájljai: ha bármelyik hiányzik, a játékosnál üres tábla takarná el a gyári listát.
    public static readonly string[] Compiled = new[]
        {
            "panorama/layout/custom_game/cs2hun_tab.vxml_c",
            "panorama/styles/custom_game/cs2hun_tab.vcss_c",
        }
        .Concat(Enumerable.Range(0, 18).Select(tier => $"rank_{tier.ToString("00", CultureInfo.InvariantCulture)}")
            .Concat(new[]
            {
                "rank_new", "rank_bot", "brand", "hex_plain", "hex_mine", "medal_1", "medal_2", "medal_3",
                "mark_owner", "mark_admin", "mark_vip", "mark_streak", "mark_ping", "mark_pause",
            })
            .Concat(new[] { "plain", "owner", "admin", "vip", "empty", "me", "won" }.SelectMany(plate => new[] { $"plate_{plate}_l", $"plate_{plate}_r" }))
            .Select(image => $"panorama/images/custom_game/cs2hun/{image}.vsvg_c"))
        .ToArray();

    // Az elrendezés ismétlődő elemei (scripts/hud/build-tab.js ugyanezekkel készíti).
    public const int Arenas = 16;
    public const int Waiting = 32;

    // A tábla maga: az „on” osztály játékosonként megy, enélkül a gyári lista látszik.
    public const string Root = "tab";
    public const string On = "on";
    public const string Shown = "shown";
    public const string Mine = "mine";

    public static string Arena(int slot) => $"a{slot.ToString(CultureInfo.InvariantCulture)}";
    public static string Side(int slot, bool left) => $"{Arena(slot)}{(left ? "l" : "r")}";
    public static string Chip(int index) => $"w{index.ToString(CultureInfo.InvariantCulture)}";

    public static string RankClass(TabPlayer player) =>
        player.Bot ? "r-bot" : player.Tier is int tier and >= 0 and <= 17 ? $"r-{tier.ToString(CultureInfo.InvariantCulture)}" : "r-new";

    // A rang neve a rangcsalád színében.
    public static string? Family(TabPlayer player) => player.Bot || player.Tier is not int tier ? null : tier switch
    {
        <= 5 => "f-silver",
        <= 9 => "f-nova",
        <= 13 => "f-guardian",
        <= 15 => "f-eagle",
        16 => "f-supreme",
        _ => "f-global",
    };

    public static string? RoleClass(PlayerRole role) => role switch
    {
        PlayerRole.Owner => "owner",
        PlayerRole.Admin => "admin",
        PlayerRole.Vip => "vip",
        _ => null,
    };
}

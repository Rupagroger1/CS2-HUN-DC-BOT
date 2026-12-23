// Az új középső panelek (HUD) elemeinek nevei. Ugyanezek vannak a Workshop-csomag elrendezésében (cs2hun_hud.xml) és
// stílusában (cs2hun_hud.css); hogy tényleg megvannak-e, a scripts/hud/check.js nézi (a kliens a hiányzót némán kihagyja).
// A CounterStrikeSharp-tól független (scripts/arena-core-test).
using CS2HUN.Arena;

namespace CS2HUN.Hud;

internal static class HudIds
{
    public const string Layout = "panorama/layout/custom_game/cs2hun_hud.xml";
    // A csomagban ezek vannak lefordítva: ha bármelyik hiányzik, a játékosnál nem jelenne meg semmi.
    public static readonly string[] Compiled =
    {
        "panorama/layout/custom_game/cs2hun_hud.vxml_c",
        "panorama/styles/custom_game/cs2hun_hud.vcss_c",
    };

    public const string Shown = "shown";

    // Az önállóan ki- és bekapcsolható panelek.
    public const string Card = "card";
    public const string Elo = "elo";
    public const string Rank = "rank";
    public const string Tally = "tally";
    public const string Note = "note";
    public const string Hello = "hello";
    public const string Menu = "menu";
    public static readonly string[] Sections = { Card, Elo, Rank, Tally, Note, Hello, Menu };

    // Az elrendezés ismétlődő elemei (scripts/hud/build-layout.js ugyanezekkel készíti).
    public const int Groups = 3;
    public const int TilesPerGroup = 6;
    public const int Rows = 12;
    public const int HelpRows = 8;

    // A csempe színe: zöld (rendes párbaj, győzelem) az alap, ehhez nem kell osztály.
    public const string Red = "tone-red";
    public const string White = "tone-white";
    public const string Dark = "tone-dark";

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

    // A játék rangjelvénye (0 = Silver I … 17 = Global Elite).
    public static string RankIcon(int tier) => $"r-{Math.Clamp(tier, 0, RankUpBanner.Names.Length - 1)}";

    public static IEnumerable<string> AllWeaponIcons => WeaponIcons.Select(name => $"i-{name}");
}

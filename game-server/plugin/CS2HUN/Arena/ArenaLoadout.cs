// Saját aréna: egy párbaj fegyverei és különleges szabálya.
//
// - Azonos fegyver (a tulajdonos kérése, 2026-11-08: „azonos fegyverekkel harcoljanak … a fegyvereket továbbra is
//   véletlenszerűen kapják, de mindig azonos legyen”): a kör T és CT fegyvere közül (pl. AK-47 / M4A1-S) véletlenül egy,
//   és azt mindkét játékos megkapja; ugyanígy a pisztoly (Glock / USP-S).
// - Különleges kör (ritkán; a tulajdonos ötlete): mesterlövész-fegyvernél (AWP, Scout) noscope (nem lehet távcsövezni),
//   bármelyik körben „csak fejlövés” (más találat nem sebez). Az esélyük a CS2HUN.json „Arena” részében állítható.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal enum ArenaSpecial
{
    None,
    NoScope,
    HeadshotOnly,
}

internal sealed record ArenaLoadout(string Primary, string Secondary, ArenaSpecial Special);

internal static class ArenaLoadouts
{
    private static readonly HashSet<string> Snipers = new(StringComparer.OrdinalIgnoreCase)
    {
        "weapon_awp", "weapon_ssg08", "weapon_scar20", "weapon_g3sg1",
    };

    public static bool IsSniper(string weapon) => Snipers.Contains(weapon);

    public static ArenaLoadout Pick(ArenaRoundConfig round, double noScopeChance, double headshotOnlyChance, Random random)
    {
        var primary = PickOne(new[] { round.T, round.Ct }, random);
        var secondary = PickOne(new[] { round.TSecondary, round.CtSecondary }, random);
        var special = ArenaSpecial.None;
        if (IsSniper(primary) && random.NextDouble() < Math.Clamp(noScopeChance, 0, 1))
        {
            special = ArenaSpecial.NoScope;
        }
        else if (random.NextDouble() < Math.Clamp(headshotOnlyChance, 0, 1))
        {
            special = ArenaSpecial.HeadshotOnly;
        }
        return new ArenaLoadout(primary, secondary, special);
    }

    // A párbaj fegyverének neve a kiíráshoz (elsődleges, vagy pisztolykörben a pisztoly).
    public static string WeaponName(ArenaLoadout loadout)
    {
        var weapon = loadout.Primary.Length > 0 ? loadout.Primary : loadout.Secondary;
        return weapon.ToLowerInvariant() switch
        {
            "weapon_ak47" => "AK-47",
            "weapon_m4a1_silencer" => "M4A1-S",
            "weapon_m4a1" => "M4A4",
            "weapon_awp" => "AWP",
            "weapon_ssg08" => "Scout",
            "weapon_glock" => "Glock-18",
            "weapon_usp_silencer" => "USP-S",
            "weapon_hkp2000" => "P2000",
            "weapon_p250" => "P250",
            "weapon_deagle" => "Desert Eagle",
            "weapon_famas" => "FAMAS",
            "weapon_galilar" => "Galil AR",
            "" => "",
            var other => other.StartsWith("weapon_") ? other["weapon_".Length..].ToUpperInvariant() : other,
        };
    }

    private static string PickOne(IEnumerable<string> options, Random random)
    {
        var list = options.Where(o => !string.IsNullOrWhiteSpace(o)).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        return list.Count == 0 ? "" : list[random.Next(list.Count)];
    }
}

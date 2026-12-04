// Saját aréna: egy párbaj fegyverei és különleges szabálya.
//
// - Azonos fegyver (a tulajdonos kérése, 2026-11-08: „azonos fegyverekkel harcoljanak … a fegyvereket továbbra is
//   véletlenszerűen kapják, de mindig azonos legyen”): a kör T és CT fegyvere közül (pl. M4A1-S / M4A4) véletlenül egy,
//   és azt mindkét játékos megkapja; ugyanígy a pisztoly.
// - Különleges kör (ritkán; a tulajdonos ötlete): mesterlövész-fegyvernél (AWP, SSG 08) noscope (nem lehet távcsövezni),
//   lőfegyveres körben „csak fejlövés” (más találat nem sebez; kés- és Zeus-körben nincs). Az esélyük a CS2HUN.json „Arena”
//   részében állítható.
// - A kör a súlya szerinti eséllyel jön (PickRound; ArenaConfig.DefaultRounds: AK-47, M4, AWP, SSG 08, Pistol,
//   Desert Eagle, néha kés, ritkán Zeus).
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal enum ArenaSpecial
{
    None,
    NoScope,
    HeadshotOnly,
}

// Knife: kap-e kést (a Zeus-körben nem: a tulajdonos, 2026-11-09, „a zeus körökben kés is van nálad, ez hiba”).
internal sealed record ArenaLoadout(string Primary, string Secondary, ArenaSpecial Special, bool Knife = true);

internal static class ArenaLoadouts
{
    private static readonly HashSet<string> Snipers = new(StringComparer.OrdinalIgnoreCase)
    {
        "weapon_awp", "weapon_ssg08", "weapon_scar20", "weapon_g3sg1",
    };

    public static bool IsSniper(string weapon) => Snipers.Contains(weapon);

    // Lőfegyver (a kés és a Zeus nem): csak ilyen körben lehet „csak fejlövés”.
    public static bool IsFirearm(string weapon) =>
        weapon.Length > 0 && !weapon.Equals("weapon_taser", StringComparison.OrdinalIgnoreCase) && !weapon.Contains("knife", StringComparison.OrdinalIgnoreCase);

    // A kör a súlya szerinti eséllyel (0 súlyú kimarad; ha mind 0, egyenlő eséllyel).
    public static ArenaRoundConfig PickRound(IReadOnlyList<ArenaRoundConfig> rounds, Random random)
    {
        var total = rounds.Sum(r => Math.Max(0, r.Weight));
        if (total <= 0) return rounds[random.Next(rounds.Count)];
        var roll = random.Next(total);
        foreach (var round in rounds)
        {
            var weight = Math.Max(0, round.Weight);
            if (roll < weight) return round;
            roll -= weight;
        }
        return rounds[^1];
    }

    // A két játékos fegyverválasztásával (!guns, ArenaWeapons.cs): előbb a csoport (Rifle, Pistol, Desert Eagle-, kés-,
    // Zeus-kör) a beállított súlyok szerint, utána a csoporton belül egy olyan fegyver, amit mindketten bekapcsoltak
    // (allowed). A Rifle és a Pistol esélye nem függ attól, hány fegyvert kapcsolt be valaki: aki a Rifle-ben csak az
    // AWP-t hagyta, a Rifle-körökben mindig AWP-t kap. A kikapcsolt egyéb kör (pl. Zeus) kimarad, az esélye a többi körre
    // oszlik. Kategória nélküli kör mindig választható. Ha egyik kör sem engedélyezett (mindketten mindent kikapcsoltak), a
    // választás nélküli sorsolás.
    public static ArenaRoundConfig PickRound(IReadOnlyList<ArenaRoundConfig> rounds, Func<ArenaRoundConfig, bool> allowed, Random random)
    {
        var active = ArenaWeapons.ActiveRounds(rounds);
        var groups = active.Select((round, index) => (Round: round, Key: GroupOf(round, index)))
            .GroupBy(x => x.Key)
            .Select(g => (Weight: g.Sum(x => Math.Max(0, x.Round.Weight)), Allowed: g.Select(x => x.Round).Where(r => string.IsNullOrWhiteSpace(r.Category) || allowed(r)).ToList()))
            .Where(g => g.Allowed.Count > 0)
            .ToList();
        if (groups.Count == 0) return PickRound(rounds, random);
        var total = groups.Sum(g => g.Weight);
        var chosen = groups[^1].Allowed;
        if (total <= 0)
        {
            chosen = groups[random.Next(groups.Count)].Allowed;
        }
        else
        {
            var roll = random.Next(total);
            foreach (var group in groups)
            {
                if (roll < group.Weight)
                {
                    chosen = group.Allowed;
                    break;
                }
                roll -= group.Weight;
            }
        }
        return PickRound(chosen, random);
    }

    // A sorsolás csoportja: a fegyveres kategória (Rifle, Pistol) együtt; a saját kulcsú kör (Desert Eagle-, kés-, Zeus-kör)
    // és a kategória nélküli kör külön. Így aki a Zeus-kört kikapcsolja, annál a Zeus-kör esélye arányosan oszlik el az
    // összes többi kör között (nem csak a kés- és a Desert Eagle-kör kapja meg).
    private static string GroupOf(ArenaRoundConfig round, int index) =>
        string.IsNullOrWhiteSpace(round.Key) && ArenaWeapons.CategoryOf(round) is { Length: > 0 } category ? category : $"#{index}";

    public static ArenaLoadout Pick(ArenaRoundConfig round, double noScopeChance, double headshotOnlyChance, Random random)
    {
        var primary = PickOne(new[] { round.T, round.Ct }, random);
        var secondary = PickOne(new[] { round.TSecondary, round.CtSecondary }, random);
        var special = ArenaSpecial.None;
        if (IsSniper(primary) && random.NextDouble() < Math.Clamp(noScopeChance, 0, 1))
        {
            special = ArenaSpecial.NoScope;
        }
        else if ((IsFirearm(primary) || IsFirearm(secondary)) && random.NextDouble() < Math.Clamp(headshotOnlyChance, 0, 1))
        {
            special = ArenaSpecial.HeadshotOnly;
        }
        return new ArenaLoadout(primary, secondary, special, round.Knife);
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
            "weapon_ssg08" => "SSG 08",
            "weapon_glock" => "Glock-18",
            "weapon_usp_silencer" => "USP-S",
            "weapon_hkp2000" => "P2000",
            "weapon_p250" => "P250",
            "weapon_deagle" => "Desert Eagle",
            "weapon_taser" => "Zeus",
            "weapon_revolver" => "R8 Revolver",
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

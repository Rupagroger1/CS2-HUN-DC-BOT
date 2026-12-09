// Saját aréna: egy párbaj fegyverei és különleges szabálya.
//
// - Azonos fegyver (a tulajdonos kérése, 2026-11-08: „azonos fegyverekkel harcoljanak … a fegyvereket továbbra is
//   véletlenszerűen kapják, de mindig azonos legyen”): a kör T és CT fegyvere közül (pl. M4A1-S / M4A4) véletlenül egy,
//   és azt mindkét játékos megkapja; ugyanígy a pisztoly.
// - Különleges kör (ritkán; a tulajdonos ötlete): mesterlövész-fegyvernél (AWP, SSG 08) noscope (nem lehet távcsövezni),
//   lőfegyveres körben „csak fejlövés” (más találat nem sebez; késkörben nincs). Az esélyük a CS2HUN.json „Arena”
//   részében állítható.
// - A kör a súlya szerinti eséllyel jön (PickRound; ArenaConfig.DefaultRounds: AK-47, M4, AWP, SSG 08, Pistol,
//   Desert Eagle, néha kés és R8 Revolver). Zeus-kör 2026-12-09 óta nincs (a tulajdonos: „nem kell zeus mostantól”).
// - A két játékos választása (!guns) szerint (ChooseRound, 2026-12-09, a tulajdonos: „ha kikapcsolnak adott köröket …
//   tényleg ne dobjon be olyan köröket”): olyan kör, amit valamelyikük kikapcsolt, csak akkor jöhet, ha nincs közös
//   bekapcsolt körük; akkor is csak az egyikük bekapcsolt köreiből (sosem olyan, amit mindketten kikapcsoltak), és a
//   játék szól, miért. A párosító (Matchmaker) eleve a közös körrel rendelkező ellenfelet keresi.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal enum ArenaSpecial
{
    None,
    NoScope,
    HeadshotOnly,
}

// Knife: kap-e kést (a kör beállítása; 2026-12-09 óta minden alapkörben van).
internal sealed record ArenaLoadout(string Primary, string Secondary, ArenaSpecial Special, bool Knife = true);

// Kinek a választásából jött a kör: mindkettejükéből (a szokásos), csak az egyikükéből (nincs közös bekapcsolt körük), vagy
// egyikükéből sem (mindketten mindent kikapcsoltak: a menü ezt már nem engedi, csak régi mentésnél fordulhat elő).
internal enum RoundAgreement
{
    Both,
    OnlyA,
    OnlyB,
    Nobody,
}

internal sealed record RoundChoice(ArenaRoundConfig Round, RoundAgreement Agreement);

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
    // R8-kör) a beállított súlyok szerint, utána a csoporton belül egy olyan kör, amit mindketten bekapcsoltak. A Rifle és
    // a Pistol esélye nem függ attól, hány fegyvert kapcsolt be valaki: aki a Rifle-ben csak az AWP-t hagyta, a
    // Rifle-körökben mindig AWP-t kap. A kikapcsolt egyéb kör kimarad, az esélye a többi körre oszlik.
    // Ha nincs közös bekapcsolt kör (pl. az egyik csak AK-47-et, a másik csak AWP-t hagyott): 2026-12-09 előtt ilyenkor
    // bármelyik kör jöhetett, a kikapcsoltak is (Zeus, SSG …: a játékosok panasza). Azóta véletlenül az egyikük választása
    // dönt (az ő bekapcsolt köreiből, ugyanígy csoportonként), így olyan kör, amit mindketten kikapcsoltak, sosem jön.
    public static RoundChoice ChooseRound(IReadOnlyList<ArenaRoundConfig> rounds, Func<ArenaRoundConfig, bool> allowA,
        Func<ArenaRoundConfig, bool> allowB, Random random)
    {
        if (TryPick(rounds, r => allowA(r) && allowB(r), random) is { } both) return new RoundChoice(both, RoundAgreement.Both);
        var aFirst = random.Next(2) == 0;
        foreach (var useA in aFirst ? new[] { true, false } : new[] { false, true })
        {
            if (TryPick(rounds, useA ? allowA : allowB, random) is { } own)
            {
                return new RoundChoice(own, useA ? RoundAgreement.OnlyA : RoundAgreement.OnlyB);
            }
        }
        return new RoundChoice(PickRound(ArenaWeapons.ActiveRounds(rounds), random), RoundAgreement.Nobody);
    }

    // Egy közös választás (a régi hívóknak és a próbáknak): ha nincs engedélyezett kör, a választás nélküli sorsolás.
    public static ArenaRoundConfig PickRound(IReadOnlyList<ArenaRoundConfig> rounds, Func<ArenaRoundConfig, bool> allowed, Random random) =>
        TryPick(rounds, allowed, random) ?? PickRound(ArenaWeapons.ActiveRounds(rounds), random);

    // Van-e a két játékosnak legalább egy közös bekapcsolt köre (a párosító ezt keresi, Matchmaker).
    public static bool AnyCommon(IReadOnlyList<ArenaRoundConfig> rounds, Func<ArenaRoundConfig, bool> allowA, Func<ArenaRoundConfig, bool> allowB) =>
        ArenaWeapons.ActiveRounds(rounds).Any(r => string.IsNullOrWhiteSpace(r.Category) || (allowA(r) && allowB(r)));

    // Csoportonként a súlyok szerint, csak az engedélyezett körökből; null, ha egy sem engedélyezett. Kategória nélküli
    // kör mindig engedélyezett.
    private static ArenaRoundConfig? TryPick(IReadOnlyList<ArenaRoundConfig> rounds, Func<ArenaRoundConfig, bool> allowed, Random random)
    {
        var active = ArenaWeapons.ActiveRounds(rounds);
        var groups = active.Select((round, index) => (Round: round, Key: GroupOf(round, index)))
            .GroupBy(x => x.Key)
            .Select(g => (Weight: g.Sum(x => Math.Max(0, x.Round.Weight)), Allowed: g.Select(x => x.Round).Where(r => string.IsNullOrWhiteSpace(r.Category) || allowed(r)).ToList()))
            .Where(g => g.Allowed.Count > 0)
            .ToList();
        if (groups.Count == 0) return null;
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

    // A sorsolás csoportja: a fegyveres kategória (Rifle, Pistol) együtt; a saját kulcsú kör (Desert Eagle-, kés-, R8-kör)
    // és a kategória nélküli kör külön. Így aki pl. a késkört kikapcsolja, annál a késkör esélye arányosan oszlik el az
    // összes többi kör között (nem csak a Desert Eagle- és az R8-kör kapja meg).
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

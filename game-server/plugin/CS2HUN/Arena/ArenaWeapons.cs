// Saját aréna: a fegyverválasztó (!guns) adatai (a tulajdonos kérése, 2026-11-09: „a játékosok saját maguk választhassák
// ki, hogy az egyes kategóriákon belül mely fegyverekkel szeretnének játszani … lehessen akár egyetlen konkrét fegyvert is
// kiválasztani”).
//
// - A kategóriák és a fegyverek a körökből jönnek (ArenaConfig.DefaultRounds, „Category”): egy új körrel új fegyver vagy
//   új kategória kerül a menübe, kódváltozás nélkül.
// - Alapból minden fegyver be van kapcsolva; a játékosnál csak a kikapcsoltakat tároljuk (WeaponPrefs), SteamID szerint.
// - A párbaj fegyverét a két játékos közösen engedélyezett fegyverei közül sorsoljuk (ArenaLoadouts.PickRound), így
//   továbbra is mindketten ugyanazt kapják.
// - Szerveroldali ellenőrzés: a CS2 minden lőfegyverének azonosítója (Defindex), hogy a párbaj fegyverén kívül más ne
//   maradhasson a játékosnál (WeaponMenu.cs). A kés és a gránátok nem lőfegyverek: azokat nem érinti; Zeus 2026-12-09 óta
//   egyáltalán nem maradhat nála.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
using System.Text.Json;

namespace CS2HUN.Arena;

internal sealed record WeaponCategory(string Id, IReadOnlyList<string> Weapons);

internal static class ArenaWeapons
{
    // A CS2 lőfegyverei (a fegyver neve a GiveNamedItem-hez → a tárgy azonosítója). A CS2 egyes fegyvereknél az
    // alosztály nevét adja vissza (M4A1-S: weapon_m4a1, USP-S: weapon_hkp2000), ezért az ellenőrzés az azonosítóval megy.
    private static readonly Dictionary<string, int> GunDefindex = new(StringComparer.OrdinalIgnoreCase)
    {
        ["weapon_deagle"] = 1, ["weapon_elite"] = 2, ["weapon_fiveseven"] = 3, ["weapon_glock"] = 4, ["weapon_ak47"] = 7,
        ["weapon_aug"] = 8, ["weapon_awp"] = 9, ["weapon_famas"] = 10, ["weapon_g3sg1"] = 11, ["weapon_galilar"] = 13,
        ["weapon_m249"] = 14, ["weapon_m4a1"] = 16, ["weapon_mac10"] = 17, ["weapon_p90"] = 19, ["weapon_mp5sd"] = 23,
        ["weapon_ump45"] = 24, ["weapon_xm1014"] = 25, ["weapon_bizon"] = 26, ["weapon_mag7"] = 27, ["weapon_negev"] = 28,
        ["weapon_sawedoff"] = 29, ["weapon_tec9"] = 30, ["weapon_hkp2000"] = 32, ["weapon_mp7"] = 33, ["weapon_mp9"] = 34,
        ["weapon_nova"] = 35, ["weapon_p250"] = 36, ["weapon_scar20"] = 38, ["weapon_sg556"] = 39, ["weapon_ssg08"] = 40,
        ["weapon_m4a1_silencer"] = 60, ["weapon_usp_silencer"] = 61, ["weapon_cz75a"] = 63, ["weapon_revolver"] = 64,
    };

    private static readonly HashSet<int> GunDefindexes = GunDefindex.Values.ToHashSet();

    public static bool IsGun(int defindex) => GunDefindexes.Contains(defindex);

    // Zeus x27 (2026-12-09 óta nincs Zeus-kör: ha valahonnan mégis kapna, elvesszük).
    public static bool IsZeus(int defindex, string designerName) =>
        defindex == 31 || designerName.Contains("taser", StringComparison.OrdinalIgnoreCase);

    // Kés (az alap kések, az aranykés és a választható kések, 500–526), vagy a nevében kés / bajonett.
    public static bool IsKnife(int defindex, string designerName) =>
        defindex is 41 or 42 or 59 or (>= 500 and <= 526)
        || designerName.Contains("knife", StringComparison.OrdinalIgnoreCase) || designerName.Contains("bayonet", StringComparison.OrdinalIgnoreCase);

    // A párbajban engedélyezett lőfegyverek azonosítói; null, ha a kör olyan fegyvert ad, amit nem ismerünk (akkor az
    // ellenőrzés kimarad, hogy a saját fegyverét ne vegyük el).
    public static HashSet<int>? AllowedGuns(ArenaLoadout loadout)
    {
        var allowed = new HashSet<int>();
        foreach (var weapon in new[] { loadout.Primary, loadout.Secondary })
        {
            if (string.IsNullOrWhiteSpace(weapon) || !ArenaLoadouts.IsFirearm(weapon)) continue;
            if (!GunDefindex.TryGetValue(weapon, out var defindex)) return null;
            allowed.Add(defindex);
        }
        return allowed;
    }

    // A választható körök (0 súlyú kimarad; ha mind 0, mind). Zeus-kör sosem (2026-12-09, a tulajdonos: „a zeus köröket
    // vedd ki teljesen”): akkor sem, ha a szerver CS2HUN.json-jában egy régi kör-lista még tartalmazná.
    public static List<ArenaRoundConfig> ActiveRounds(IReadOnlyList<ArenaRoundConfig> rounds)
    {
        var usable = rounds.Where(r => !IsZeusRound(r)).ToList();
        if (usable.Count == 0) usable = ArenaConfig.DefaultRounds();
        var active = usable.Where(r => r.Weight > 0).ToList();
        return active.Count > 0 ? active : usable;
    }

    public static bool IsZeusRound(ArenaRoundConfig round) =>
        string.Equals(round.Key?.Trim(), "round_zeus", StringComparison.OrdinalIgnoreCase)
        || new[] { round.T, round.Ct, round.TSecondary, round.CtSecondary }.Any(w => string.Equals(w?.Trim(), "weapon_taser", StringComparison.OrdinalIgnoreCase));

    public static string CategoryOf(ArenaRoundConfig round) =>
        string.IsNullOrWhiteSpace(round.Category) ? "" : round.Category.Trim().ToLowerInvariant();

    // A kör fegyvere (az elsődleges, pisztolykörben a pisztoly).
    public static string PrefWeapon(ArenaRoundConfig round) =>
        new[] { round.T, round.Ct, round.TSecondary, round.CtSecondary }.FirstOrDefault(w => !string.IsNullOrWhiteSpace(w))?.Trim().ToLowerInvariant() ?? "";

    // A kör kulcsa a választóban: a saját kulcsa („round_deagle”), vagy a fegyvere („weapon_ak47”).
    public static string PrefKey(ArenaRoundConfig round) =>
        string.IsNullOrWhiteSpace(round.Key) ? PrefWeapon(round) : round.Key.Trim().ToLowerInvariant();

    // A menü kategóriái és fegyverei a körök sorrendjében (pl. RIFLE: AK-47, M4A1-S, …; PISTOL: USP-S, …).
    public static List<WeaponCategory> Categories(IReadOnlyList<ArenaRoundConfig> rounds)
    {
        var order = new List<string>();
        var weapons = new Dictionary<string, List<string>>();
        foreach (var round in ActiveRounds(rounds))
        {
            var category = CategoryOf(round);
            var weapon = PrefKey(round);
            if (category.Length == 0 || weapon.Length == 0) continue;
            if (!weapons.TryGetValue(category, out var list))
            {
                weapons[category] = list = new List<string>();
                order.Add(category);
            }
            if (!list.Contains(weapon)) list.Add(weapon);
        }
        return order.Select(c => new WeaponCategory(c, weapons[c])).ToList();
    }

    // A fegyver neve a menüben (ugyanaz, mint a kártyán: SSG 08, Desert Eagle; 2026-11-10 óta egységesen).
    public static string MenuName(string weapon) => ArenaLoadouts.WeaponName(new ArenaLoadout(weapon.ToLowerInvariant(), "", ArenaSpecial.None));
}

// A játékosok fegyverválasztása: SteamID → a kikapcsolt fegyverek (és egyéb körök, pl. „round_knife”). Aki nem állított semmit, annál minden be van
// kapcsolva (nincs bejegyzése). A fájl (plugins/CS2HUN/weapon-prefs.json) csak változáskor íródik.
internal sealed class WeaponPrefs
{
    private readonly Dictionary<ulong, HashSet<string>> _off = new();

    public int Players => _off.Count;

    public bool Enabled(ulong player, string weapon) =>
        !_off.TryGetValue(player, out var off) || !off.Contains(weapon.ToLowerInvariant());

    public int EnabledCount(ulong player, IEnumerable<string> weapons) => weapons.Count(w => Enabled(player, w));

    // Igaz, ha változott valami.
    public bool Set(ulong player, string weapon, bool on) => SetAll(player, new[] { weapon }, on);

    public bool SetAll(ulong player, IEnumerable<string> weapons, bool on)
    {
        var changed = false;
        foreach (var weapon in weapons.Select(w => w.ToLowerInvariant()))
        {
            if (on)
            {
                if (_off.TryGetValue(player, out var off) && off.Remove(weapon))
                {
                    changed = true;
                    if (off.Count == 0) _off.Remove(player);
                }
            }
            else
            {
                if (!_off.TryGetValue(player, out var off)) _off[player] = off = new HashSet<string>();
                changed |= off.Add(weapon);
            }
        }
        return changed;
    }

    public bool Reset(ulong player) => _off.Remove(player);

    public string ToJson() => JsonSerializer.Serialize(
        _off.OrderBy(p => p.Key).ToDictionary(p => p.Key.ToString(), p => p.Value.OrderBy(w => w, StringComparer.Ordinal).ToList()),
        new JsonSerializerOptions { WriteIndented = true });

    // Érvényes kulcs: kisbetű, szám, aláhúzás (pl. „weapon_ak47”, „round_knife”).
    private static bool IsPrefKey(string key) =>
        key.Length is >= 3 and <= 40 && key.All(c => c is (>= 'a' and <= 'z') or (>= '0' and <= '9') or '_');

    // Hibás sor vagy SteamID kimarad (a többi beállítás megmarad).
    public static WeaponPrefs FromJson(string json)
    {
        var prefs = new WeaponPrefs();
        using var document = JsonDocument.Parse(json, new JsonDocumentOptions { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip });
        if (document.RootElement.ValueKind != JsonValueKind.Object) return prefs;
        foreach (var entry in document.RootElement.EnumerateObject())
        {
            if (!ulong.TryParse(entry.Name, out var player) || entry.Value.ValueKind != JsonValueKind.Array) continue;
            var weapons = entry.Value.EnumerateArray().Where(v => v.ValueKind == JsonValueKind.String)
                .Select(v => v.GetString() ?? "").Where(IsPrefKey).ToList();
            if (weapons.Count > 0) prefs.SetAll(player, weapons, on: false);
        }
        return prefs;
    }
}

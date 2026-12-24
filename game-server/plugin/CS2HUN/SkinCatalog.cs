// A WeaponPaints tárgylistái (plugins/WeaponPaints/data/skins_<nyelv>.json, gloves_…, agents_…) a skinek menüjéhez
// (SkinMenu.cs, Hud/HudMenu.cs): egy fegyver skinjei, a kések, a kesztyűk és az ügynökök. A CounterStrikeSharp-tól
// független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
using System.Text.Json;

namespace CS2HUN;

internal sealed record SkinChoice(int Defindex, string WeaponName, int Paint, string PaintName);

// Egy kés vagy egy kesztyűtípus (WeaponName a kesztyűnél üres: a fájljában nincs benne).
internal sealed record SkinItem(int Defindex, string WeaponName, string Title);

// Egy ügynök. Team: 2 = T, 3 = CT; Model: ahogy a WeaponPaints adatbázisában áll („tm_phoenix/tm_phoenix_variantg”).
internal sealed record AgentChoice(int Team, string Model, string Name, string Faction);

internal static class SkinCatalog
{
    // A gyári kés neve a WeaponPaints adatbázisában.
    public const string DefaultKnife = "weapon_knife";

    // A WeaponPaints fájlja: [{ "weapon_defindex": 7, "weapon_name": "weapon_ak47", "paint": 180, "paint_name": "AK-47 | Tűzkígyó", … }]
    public static List<SkinChoice> Parse(string json)
    {
        var list = new List<SkinChoice>();
        using var document = JsonDocument.Parse(json, new JsonDocumentOptions { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip });
        if (document.RootElement.ValueKind != JsonValueKind.Array) return list;
        foreach (var item in document.RootElement.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object) continue;
            var defindex = Int(item, "weapon_defindex");
            var paint = Int(item, "paint");
            var name = Text(item, "paint_name");
            if (defindex is not > 0 || paint is not > 0 || name.Length == 0) continue;
            list.Add(new SkinChoice(defindex.Value, Text(item, "weapon_name"), paint.Value, name));
        }
        return list;
    }

    // Egy fegyver skinjei a fájl sorrendjében (egy festék egyszer).
    public static List<SkinChoice> ForWeapon(IEnumerable<SkinChoice> all, int defindex) =>
        all.Where(s => s.Defindex == defindex).GroupBy(s => s.Paint).Select(g => g.First()).ToList();

    // A kések, a nevük sorrendjében.
    public static List<SkinItem> Knives(IEnumerable<SkinChoice> all) =>
        Items(all.Where(s => s.WeaponName.StartsWith("weapon_knife_", StringComparison.Ordinal) || s.WeaponName == "weapon_bayonet"));

    // A listában előforduló tárgyak (kések, kesztyűtípusok), a nevük sorrendjében.
    public static List<SkinItem> Items(IEnumerable<SkinChoice> all) =>
        all.GroupBy(s => s.Defindex).Select(g => new SkinItem(g.Key, g.First().WeaponName, WeaponTitle(g.Take(1).ToList())))
            .OrderBy(item => Fold(item.Title), StringComparer.Ordinal).ToList();

    // A WeaponPaints fájlja: [{ "team": 2, "model": "tm_phoenix/tm_phoenix_variantg", "agent_name": "Csúzli | Phoenix", … }];
    // a gyári ügynök modellje „null”, azt a menü külön gombja adja.
    public static List<AgentChoice> ParseAgents(string json)
    {
        var list = new List<AgentChoice>();
        using var document = JsonDocument.Parse(json, new JsonDocumentOptions { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip });
        if (document.RootElement.ValueKind != JsonValueKind.Array) return list;
        foreach (var item in document.RootElement.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object) continue;
            var (team, model, name) = (Int(item, "team"), Text(item, "model"), Text(item, "agent_name"));
            if (team is not (2 or 3) || model.Length == 0 || model == "null" || name.Length == 0) continue;
            var bar = name.LastIndexOf(" | ", StringComparison.Ordinal);
            list.Add(new AgentChoice(team.Value, model, bar > 0 ? name[..bar].Trim() : name.Trim(), bar > 0 ? name[(bar + 3)..].Trim() : ""));
        }
        return list;
    }

    // Egy oldal ügynökei, csapatonként egymás mellett.
    public static List<AgentChoice> AgentsOf(IEnumerable<AgentChoice> all, int team) =>
        all.Where(a => a.Team == team).GroupBy(a => a.Model).Select(g => g.First())
            .OrderBy(a => Fold(a.Faction), StringComparer.Ordinal).ThenBy(a => Fold(a.Name), StringComparer.Ordinal).ToList();

    // A sorokban álló nevek. A Doppler-félék fázisai a fájlban ugyanazzal a névvel szerepelnek: a fázisuk (vagy ha nem
    // ismert, a sorszámuk) kerül mellé, ahogy a weboldalon (website/scripts/build-skin-catalog.mjs).
    public static List<string> Labels(IReadOnlyList<SkinChoice> skins)
    {
        var names = skins.Select(s => ShortName(s.PaintName)).ToList();
        var same = names.GroupBy(n => n).Where(g => g.Count() > 1).Select(g => g.Key).ToHashSet();
        var seen = new Dictionary<string, int>();
        return names.Select((name, i) =>
        {
            if (!same.Contains(name)) return name;
            var nth = seen[name] = seen.GetValueOrDefault(name) + 1;
            return $"{name} · {(Phases.TryGetValue(skins[i].Paint, out var phase) ? phase : $"{nth}. változat")}";
        }).ToList();
    }

    private static readonly Dictionary<int, string> Phases = new()
    {
        [415] = "Rubin", [416] = "Zafír", [417] = "Fekete gyöngy", [418] = "1. fázis", [419] = "2. fázis", [420] = "3. fázis", [421] = "4. fázis",
        [568] = "Smaragd", [569] = "1. fázis", [570] = "2. fázis", [571] = "3. fázis", [572] = "4. fázis",
        [617] = "Fekete gyöngy", [618] = "2. fázis", [619] = "Zafír",
        [852] = "1. fázis", [853] = "2. fázis", [854] = "3. fázis", [855] = "4. fázis",
        [1119] = "Smaragd", [1120] = "1. fázis", [1121] = "2. fázis", [1122] = "3. fázis", [1123] = "4. fázis",
    };

    // Sorba rendezéshez: kisbetű, ékezet és idézőjel nélkül (a szerver gépén nem biztos, hogy van magyar ábécé).
    private static string Fold(string text)
    {
        const string from = "áéíóöőúüű";
        const string to = "aeiooouuu";
        return string.Concat(text.ToLowerInvariant().Where(c => char.IsLetterOrDigit(c) || c == ' ').Select(c => from.IndexOf(c) is var i and >= 0 ? to[i] : c)).Trim();
    }

    // „AK-47 | Tűzkígyó” → „Tűzkígyó” (a menüben a fegyver neve a címben áll).
    public static string ShortName(string paintName)
    {
        var bar = paintName.IndexOf(" | ", StringComparison.Ordinal);
        return bar >= 0 ? paintName[(bar + 3)..].Trim() : paintName.Trim();
    }

    // A menü címe: „AK-47” (a skin nevének eleje), vagy a fegyver belső neve. A kések és kesztyűk csillaga nélkül
    // („Pillangókés (★) | Doppler” → „Pillangókés”).
    public static string WeaponTitle(IReadOnlyList<SkinChoice> skins)
    {
        if (skins.Count == 0) return "";
        var first = skins[0].PaintName;
        var bar = first.IndexOf(" | ", StringComparison.Ordinal);
        if (bar > 0) return first[..bar].Replace("(★)", "").Replace("★", "").Trim();
        var weapon = skins[0].WeaponName;
        return weapon.StartsWith("weapon_", StringComparison.Ordinal) ? weapon["weapon_".Length..] : weapon;
    }

    private static int? Int(JsonElement item, string key)
    {
        if (!item.TryGetProperty(key, out var value)) return null;
        if (value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var number)) return number;
        if (value.ValueKind == JsonValueKind.String && int.TryParse(value.GetString(), out var parsed)) return parsed;
        return null;
    }

    private static string Text(JsonElement item, string key) =>
        item.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() ?? "" : "";
}

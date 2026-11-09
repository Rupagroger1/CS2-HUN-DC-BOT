// A WeaponPaints skinlistája (plugins/WeaponPaints/data/skins_<nyelv>.json) a !ws / !skin menühöz (SkinMenu.cs): egy
// fegyver (a kézben lévő, a fegyver-azonosítója szerint) skinjei. A CounterStrikeSharp-tól független, hogy kamu adatokkal
// kipróbálható legyen (scripts/arena-core-test).
using System.Text.Json;

namespace CS2HUN;

internal sealed record SkinChoice(int Defindex, string WeaponName, int Paint, string PaintName);

internal static class SkinCatalog
{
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

    // „AK-47 | Tűzkígyó” → „Tűzkígyó” (a menüben a fegyver neve a címben áll).
    public static string ShortName(string paintName)
    {
        var bar = paintName.IndexOf(" | ", StringComparison.Ordinal);
        return bar >= 0 ? paintName[(bar + 3)..].Trim() : paintName.Trim();
    }

    // A menü címe: „AK-47” (a skin nevének eleje), vagy a fegyver belső neve.
    public static string WeaponTitle(IReadOnlyList<SkinChoice> skins)
    {
        if (skins.Count == 0) return "";
        var first = skins[0].PaintName;
        var bar = first.IndexOf(" | ", StringComparison.Ordinal);
        if (bar > 0) return first[..bar].Trim();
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

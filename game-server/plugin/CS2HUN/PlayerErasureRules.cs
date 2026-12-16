// Egy játékos adatainak törlése a játékszerveren (PlayerErasure.cs): a CounterStrikeSharp-tól független rész, hogy kamu
// adatokkal kipróbálható legyen (scripts/arena-core-test).
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace CS2HUN;

internal enum ErasureColumnAction
{
    Skip,
    Delete,
    Anonymize,
}

internal static class PlayerErasureRules
{
    public sealed record Request(string Id, ulong SteamId);

    // A törlési kérések: ugyanazzal az azonosítóval, mint a botban (src/services/arenaPlayerErasure.js, ERASURE_REQUESTS).
    // 2026-12-16, a tulajdonos kérése: „teljesen törölnéd az összes hozzám kapcsolódó szerveradatot … valamint minden
    // tulajdonosi, adminisztrátori és egyéb jogosultságomat”.
    public static readonly IReadOnlyList<Request> Requests = new[]
    {
        new Request("2026-12-16-1", 76561198272568412UL),
    };

    // Ezzel a névvel marad meg egy büntetés, amelyet a törölt játékos adott ki (a SimpleAdmin a konzol büntetéseit is így írja).
    public const string AnonymousAdmin = "Console";

    private const ulong SteamId64Base = 76561197960265728UL;

    // A SteamID minden szokásos alakja: 64 bites, STEAM_0/STEAM_1 (Steam2) és [U:1:…] (Steam3).
    public static IReadOnlyList<string> SteamIdForms(ulong id64)
    {
        var text = id64.ToString(CultureInfo.InvariantCulture);
        if (id64 <= SteamId64Base) return new[] { text };
        var account = id64 - SteamId64Base;
        var y = account & 1;
        var z = account >> 1;
        return new[] { text, $"STEAM_0:{y}:{z}", $"STEAM_1:{y}:{z}", $"[U:1:{account}]" };
    }

    // Az adatbázis egy oszlopa: ha a nevében „steam” van, a játékos azonosítója. Ha „admin” is (pl. a SimpleAdmin
    // admin_steamid-je: ki adta a büntetést), a sor egy másik játékosé (őt büntették), ezért csak az azonosító megy ki
    // (AnonymousAdmin). Minden más ilyen sor a játékosé, és törlődik.
    public static ErasureColumnAction ColumnAction(string column)
    {
        var name = column.ToLowerInvariant();
        if (!name.Contains("steam", StringComparison.Ordinal)) return ErasureColumnAction.Skip;
        return name.Contains("admin", StringComparison.Ordinal) ? ErasureColumnAction.Anonymize : ErasureColumnAction.Delete;
    }

    // Egy névtelenített admin-oszlop sorában az admin neve is (ha van ilyen oszlop a táblában).
    public static bool IsAdminNameColumn(string column) => column.Equals("admin_name", StringComparison.OrdinalIgnoreCase);

    public static bool IsNumericType(string dataType) => dataType.ToLowerInvariant() is
        "tinyint" or "smallint" or "mediumint" or "int" or "integer" or "bigint" or "decimal" or "numeric" or "float" or "double";

    // MySQL-azonosító idézése (pl. a „k4-arenas” tábla kötőjeles neve miatt).
    public static string Quote(string name) => "`" + name.Replace("`", "``", StringComparison.Ordinal) + "`";

    // A CounterStrikeSharp admins.json-jából a játékos bejegyzései (az identity bármelyik alakjában). Json: az új tartalom,
    // vagy null, ha nem volt mit kivenni (vagy nem olvasható); Removed: a kivett bejegyzések kulcsai.
    public static (string? Json, List<string> Removed) RemoveAdmin(string json, ulong id64)
    {
        var removed = new List<string>();
        JsonObject? root;
        try
        {
            root = JsonNode.Parse(json, documentOptions: new JsonDocumentOptions
            {
                CommentHandling = JsonCommentHandling.Skip,
                AllowTrailingCommas = true,
            }) as JsonObject;
        }
        catch (JsonException)
        {
            return (null, removed);
        }
        if (root == null) return (null, removed);
        var forms = SteamIdForms(id64);
        foreach (var (key, value) in root.ToList())
        {
            if (value is not JsonObject entry) continue;
            if (entry["identity"] is not JsonValue identity || !identity.TryGetValue<string>(out var text)) continue;
            if (forms.Contains(text.Trim(), StringComparer.OrdinalIgnoreCase)) removed.Add(key);
        }
        if (removed.Count == 0) return (null, removed);
        foreach (var key in removed) root.Remove(key);
        return (root.ToJsonString(new JsonSerializerOptions { WriteIndented = true }), removed);
    }
}

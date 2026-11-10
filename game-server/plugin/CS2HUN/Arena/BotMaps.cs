// Saját aréna: melyik pályán tud bot belépni (a tulajdonos döntése, 2026-11-10: „automatikus pályaváltás”).
//
// Néhány Workshop-pályán a CS2 nem enged be botot (am_anubis_p, am_pro_wf, am_minecraft_pierdolnik; a konzol szerint a
// pálya botoknak szóló útvonaltérképe hibás: „Nav mesh … differ from defaults. Please re-export the map”), és a
// bot_quota, a bot_add_t sem segít. Ha egy ember egyedül van fent, így nincs ellenfele. A plugin megjegyzi, melyik pályán
// volt már bot (jó) és melyiken nem jött (rossz), és egyedül lévő játékosnál egy jó pályára vált (InstantArena.cs).
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
using System.Text.Json;

namespace CS2HUN.Arena;

// A pályaszavazás egy pályája (RockTheVote maplist.txt: „név:Workshop-azonosító”).
internal sealed record VoteMap(string Name, string Id);

internal sealed class BotMaps
{
    private readonly HashSet<string> _good = new(StringComparer.OrdinalIgnoreCase);
    private readonly HashSet<string> _bad = new(StringComparer.OrdinalIgnoreCase);

    public bool IsBad(string map) => _bad.Contains(map);
    public bool IsGood(string map) => _good.Contains(map);

    // Igaz, ha változott (akkor kell menteni).
    public bool MarkGood(string map) => map.Length > 0 && (_good.Add(map) | _bad.Remove(map));
    public bool MarkBad(string map) => map.Length > 0 && (_bad.Add(map) | _good.Remove(map));

    // A pálya, ahová váltani lehet: nem a mostani, nem rossz; előbb azok közül, ahol már volt bot.
    public VoteMap? PickTarget(IReadOnlyList<VoteMap> maps, string current, Random random)
    {
        var usable = maps.Where(m => !m.Name.Equals(current, StringComparison.OrdinalIgnoreCase) && !_bad.Contains(m.Name)).ToList();
        if (usable.Count == 0) return null;
        var good = usable.Where(m => _good.Contains(m.Name)).ToList();
        var from = good.Count > 0 ? good : usable;
        return from[random.Next(from.Count)];
    }

    public static List<VoteMap> ParseMapList(string text) =>
        text.Split('\n')
            .Select(line => line.Trim())
            .Where(line => line.Length > 0 && !line.StartsWith("//"))
            .Select(line => line.Split(':'))
            .Where(parts => parts.Length == 2 && parts[0].Trim().Length > 0 && parts[1].Trim().All(char.IsDigit) && parts[1].Trim().Length > 0)
            .Select(parts => new VoteMap(parts[0].Trim(), parts[1].Trim()))
            .ToList();

    public string ToJson() => JsonSerializer.Serialize(new Dictionary<string, List<string>>
    {
        ["good"] = _good.OrderBy(m => m, StringComparer.Ordinal).ToList(),
        ["bad"] = _bad.OrderBy(m => m, StringComparer.Ordinal).ToList(),
    }, new JsonSerializerOptions { WriteIndented = true });

    // Hibás fájlnál üres (a plugin újra megtanulja).
    public static BotMaps FromJson(string json)
    {
        var maps = new BotMaps();
        try
        {
            using var document = JsonDocument.Parse(json);
            if (document.RootElement.ValueKind != JsonValueKind.Object) return maps;
            foreach (var (key, set) in new[] { ("good", maps._good), ("bad", maps._bad) })
            {
                if (!document.RootElement.TryGetProperty(key, out var list) || list.ValueKind != JsonValueKind.Array) continue;
                foreach (var item in list.EnumerateArray())
                {
                    if (item.ValueKind == JsonValueKind.String && item.GetString() is { Length: > 0 and <= 64 } name) set.Add(name);
                }
            }
            maps._good.ExceptWith(maps._bad);
        }
        catch (JsonException)
        {
            return new BotMaps();
        }
        return maps;
    }
}

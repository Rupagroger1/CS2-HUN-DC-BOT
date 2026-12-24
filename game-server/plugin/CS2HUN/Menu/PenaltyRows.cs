// A SimpleAdmin büntetéstábláinak egy sora: a lekérdezés szövege, és mi lesz belőle a menüben.
// A CounterStrikeSharp-tól és az adatbázistól független (scripts/arena-core-test).
using System.Globalization;

namespace CS2HUN.Menu;

internal static class PenaltyClock
{
    // A SimpleAdmin a táblákba magyar időt ír (Timezone = Europe/Budapest); ha a szerver nem ismeri a zónát, ő is UTC-t.
    public static DateTime Now()
    {
        try
        {
            return TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, TimeZoneInfo.FindSystemTimeZoneById("Europe/Budapest"));
        }
        catch (Exception error) when (error is TimeZoneNotFoundException or InvalidTimeZoneException)
        {
            return DateTime.UtcNow;
        }
    }
}

internal static class PenaltyRows
{
    // A lejárt büntetést a SimpleAdmin csak percenként írja át EXPIRED-re: a vége is számít.
    public const string ActiveOnly = "status = 'ACTIVE' AND (duration = 0 OR ends > @now)";

    public static string TableOf(PenaltyKind kind) => kind switch
    {
        PenaltyKind.Ban => "sa_bans",
        PenaltyKind.Warn => "sa_warns",
        _ => "sa_mutes",
    };

    // where: csak a kódban írt feltétel.
    public static string Select(PenaltyKind kind, string where, int limit) =>
        $"SELECT id, player_steamid, player_name, admin_name, reason, duration, created, ends, status, {(TableOf(kind) == "sa_mutes" ? "type" : "''")} FROM {TableOf(kind)}"
        + $" WHERE {where} ORDER BY id DESC LIMIT {limit.ToString(CultureInfo.InvariantCulture)}";

    // table: melyik táblából jött (a némításoknál a type oszlop mondja meg a fajtáját).
    public static Penalty Of(PenaltyKind table, int id, string steamId, string name, string admin, string reason, int minutes, DateTime created, DateTime? ends, string status, string type, DateTime now)
    {
        var kind = TableOf(table) != "sa_mutes" ? table : type switch
        {
            "GAG" => PenaltyKind.Gag,
            "SILENCE" => PenaltyKind.Silence,
            _ => PenaltyKind.Mute,
        };
        var forever = minutes <= 0;
        var active = status == "ACTIVE" && (forever || ends > now);
        int? left = forever ? null : ends is { } end ? (int)Math.Clamp(Math.Ceiling((end - now).TotalMinutes), 0, int.MaxValue) : 0;
        var player = ulong.TryParse(steamId, NumberStyles.None, CultureInfo.InvariantCulture, out var number) ? number : 0;
        return new Penalty(id, kind, player, name.Trim().Length > 0 ? name.Trim() : player != 0 ? player.ToString(CultureInfo.InvariantCulture) : "–", admin, reason, minutes, created, left, active);
    }
}

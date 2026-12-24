// Az adminpanel szabályai: melyik művelethez milyen jog kell, meddig szólhat, kin hajtható végre, és melyik paranccsal.
//
// A jogok a CounterStrikeSharp AdminManagerében vannak (Discord-rangból: AdminSync.cs), a büntetéseket a SimpleAdmin menti.
// Az adminpanel semmit nem ír közvetlenül az adatbázisba: az admin nevében futtatja a SimpleAdmin parancsát, így az is
// ellenőrzi a jogot és a védettséget. Az itteni ellenőrzés a másik, ettől független zár: a gomb kirakásakor, az ok
// választásakor és a végrehajtás pillanatában is lefut.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
using System.Globalization;

namespace CS2HUN.Menu;

internal enum AdminDeed
{
    Warn,
    Gag,
    Mute,
    Silence,
    Kick,
    Ban,
    Slay,
    Spectate,
    Unban,
    Ungag,
    Unmute,
    Unsilence,
    Map,
}

internal enum AdminVerdict
{
    Ok,
    NoRight,
    // Ilyen hosszú büntetéshez magasabb rang kell.
    TooLong,
    // Hiányzik vagy nem a listából való az ok vagy az idő.
    BadTerms,
    Self,
    // A célpont védettebb (magasabb rangú admin).
    Protected,
    // Már nincs a szerveren, és ez csak fent lévő játékosnál működik.
    Gone,
}

// Akin végrehajtjuk. UserId: a mostani helye a szerveren (null: nincs fent).
internal sealed record AdminTarget(ulong SteamId, int? UserId, bool Self, bool MayTarget);

internal static class AdminRules
{
    public const int Day = 1440;
    // Ennél hosszabbhoz (és a véglegeshez) külön jog kell; a SimpleAdmin ugyanezt a határt tartja.
    public const int LongMinutes = 7 * Day;
    public const int Forever = 0;

    // Bármelyik elég ahhoz, hogy az adminpanel megjelenjen.
    public static readonly string[] AnyFlag = { "@css/kick", "@css/chat", "@css/ban", "@css/root" };

    public static bool IsAdmin(Func<string, bool> has) => AnyFlag.Any(has);

    public static string FlagOf(AdminDeed deed) => deed switch
    {
        AdminDeed.Warn or AdminDeed.Kick or AdminDeed.Spectate => "@css/kick",
        AdminDeed.Gag or AdminDeed.Mute or AdminDeed.Silence or AdminDeed.Ungag or AdminDeed.Unmute or AdminDeed.Unsilence => "@css/chat",
        AdminDeed.Ban => "@css/ban",
        AdminDeed.Slay => "@css/slay",
        AdminDeed.Unban => "@css/unban",
        AdminDeed.Map => "@css/changemap",
        _ => "@css/root",
    };

    public static bool Has(AdminDeed deed, Func<string, bool> has) => has("@css/root") || has(FlagOf(deed));

    private static string? LongFlagOf(AdminDeed deed) => deed == AdminDeed.Ban ? "@css/permban" : "@css/permmute";

    public static bool Lifts(AdminDeed deed) => deed is AdminDeed.Unban or AdminDeed.Ungag or AdminDeed.Unmute or AdminDeed.Unsilence;

    // Amit megerősítés előtt okkal és idővel kell kitölteni.
    public static bool NeedsReason(AdminDeed deed) => deed is AdminDeed.Warn or AdminDeed.Gag or AdminDeed.Mute or AdminDeed.Silence or AdminDeed.Kick or AdminDeed.Ban;
    public static bool NeedsMinutes(AdminDeed deed) => NeedsReason(deed) && deed != AdminDeed.Kick;
    // Kilépett játékoson is végrehajtható (a SteamID-jére szól).
    public static bool WorksOffline(AdminDeed deed) => deed is AdminDeed.Ban or AdminDeed.Gag or AdminDeed.Mute or AdminDeed.Silence || Lifts(deed);

    // Az okok (a szövegük a nyelvi fájlban: cs2hun.hud_admin_reason_…).
    public static IReadOnlyList<string> ReasonsOf(AdminDeed deed) => deed switch
    {
        AdminDeed.Ban => new[] { "cheat", "evade", "abuse", "threat", "spoil", "ads", "rules" },
        AdminDeed.Kick => new[] { "afk", "abuse", "spoil", "name", "rules" },
        AdminDeed.Mute => new[] { "noise", "abuse", "spam", "threat", "rules" },
        AdminDeed.Gag => new[] { "spam", "abuse", "ads", "threat", "rules" },
        _ => new[] { "abuse", "spam", "ads", "threat", "spoil", "rules" },
    };

    private static readonly int[] BanMinutes = { 60, Day, 3 * Day, LongMinutes, 30 * Day, Forever };
    private static readonly int[] MuteMinutes = { 10, 30, 60, Day, LongMinutes, 30 * Day, Forever };
    private static readonly int[] WarnMinutes = { Day, LongMinutes, 30 * Day };

    // Az adminnak választható idők, rövidtől a véglegesig.
    public static IReadOnlyList<int> MinutesOf(AdminDeed deed, Func<string, bool> has)
    {
        if (!NeedsMinutes(deed)) return Array.Empty<int>();
        var all = deed switch { AdminDeed.Ban => BanMinutes, AdminDeed.Warn => WarnMinutes, _ => MuteMinutes };
        return all.Where(minutes => !IsLong(minutes) || MayLong(deed, has)).ToList();
    }

    private static bool IsLong(int minutes) => minutes == Forever || minutes > LongMinutes;
    private static bool MayLong(AdminDeed deed, Func<string, bool> has) => has("@css/root") || has(LongFlagOf(deed)!);

    // Végrehajtható-e. target null: nincs célpontja (pályaváltás). reason és minutes csak ott számít, ahol kell; draft: még
    // az ok és az idő választása előtt.
    public static AdminVerdict Check(AdminDeed deed, Func<string, bool> has, AdminTarget? target, string? reason = null, int? minutes = null, bool draft = false)
    {
        if (!Has(deed, has)) return AdminVerdict.NoRight;
        if (deed != AdminDeed.Map)
        {
            if (target == null || target.SteamId == 0) return AdminVerdict.Gone;
            // A saját büntetését sem oldhatja fel.
            if (target.Self) return AdminVerdict.Self;
            if (!Lifts(deed))
            {
                if (!target.MayTarget) return AdminVerdict.Protected;
                if (target.UserId == null && !WorksOffline(deed)) return AdminVerdict.Gone;
            }
        }
        if (draft) return AdminVerdict.Ok;
        if (NeedsReason(deed) && (reason == null || !ReasonsOf(deed).Contains(reason))) return AdminVerdict.BadTerms;
        if (NeedsMinutes(deed))
        {
            if (minutes is not int time) return AdminVerdict.BadTerms;
            if (IsLong(time) && !MayLong(deed, has)) return AdminVerdict.TooLong;
            if (!MinutesOf(deed, has).Contains(time)) return AdminVerdict.BadTerms;
        }
        return AdminVerdict.Ok;
    }

    // A SimpleAdmin parancsa. reason: a nyelvi fájl szövege (a játékostól semmi nem kerül bele). Null: nincs ilyen parancs.
    public static string? Command(AdminDeed deed, AdminTarget target, string reason = "", int minutes = 0)
    {
        var why = Quoted(reason);
        var time = minutes.ToString(CultureInfo.InvariantCulture);
        var id = target.SteamId.ToString(CultureInfo.InvariantCulture);
        if (deed is AdminDeed.Unban) return $"css_unban {id} {why}";
        if (deed is AdminDeed.Ungag) return $"css_ungag {id} {why}";
        if (deed is AdminDeed.Unmute) return $"css_unmute {id} {why}";
        if (deed is AdminDeed.Unsilence) return $"css_unsilence {id} {why}";
        if (target.UserId is not int user)
        {
            return deed switch
            {
                AdminDeed.Ban => $"css_addban {id} {time} {why}",
                AdminDeed.Gag => $"css_addgag {id} {time} {why}",
                AdminDeed.Mute => $"css_addmute {id} {time} {why}",
                AdminDeed.Silence => $"css_addsilence {id} {time} {why}",
                _ => null,
            };
        }
        var who = $"#{user.ToString(CultureInfo.InvariantCulture)}";
        return deed switch
        {
            AdminDeed.Ban => $"css_ban {who} {time} {why}",
            AdminDeed.Gag => $"css_gag {who} {time} {why}",
            AdminDeed.Mute => $"css_mute {who} {time} {why}",
            AdminDeed.Silence => $"css_silence {who} {time} {why}",
            AdminDeed.Warn => $"css_warn {who} {time} {why}",
            AdminDeed.Kick => $"css_kick {who} {why}",
            AdminDeed.Slay => $"css_slay {who}",
            AdminDeed.Spectate => $"css_team {who} spec",
            _ => null,
        };
    }

    // Marad-e nyoma a büntetések tábláiban.
    public static bool LeavesRecord(AdminDeed deed) => deed is not (AdminDeed.Kick or AdminDeed.Slay or AdminDeed.Spectate or AdminDeed.Map);

    // Tényleg megtörtént-e, amit az admin kért. file: a célpont friss adatai (null: nem olvasható, tehát nem bizonyított).
    public static bool Happened(AdminDeed deed, AdminFile? file, bool online, bool alive, bool inTeam)
    {
        bool Active(PenaltyKind kind) => file?.Active.Any(p => p.Kind == kind) == true;
        return deed switch
        {
            AdminDeed.Kick => !online,
            AdminDeed.Slay => !online || !alive,
            AdminDeed.Spectate => !online || !inTeam,
            AdminDeed.Ban => Active(PenaltyKind.Ban),
            AdminDeed.Gag => Active(PenaltyKind.Gag),
            AdminDeed.Mute => Active(PenaltyKind.Mute),
            AdminDeed.Silence => Active(PenaltyKind.Silence),
            AdminDeed.Warn => Active(PenaltyKind.Warn),
            AdminDeed.Unban => file != null && !Active(PenaltyKind.Ban),
            AdminDeed.Ungag => file != null && !Active(PenaltyKind.Gag),
            AdminDeed.Unmute => file != null && !Active(PenaltyKind.Mute),
            AdminDeed.Unsilence => file != null && !Active(PenaltyKind.Silence),
            _ => true,
        };
    }

    // A pályaváltás a Workshop-azonosítóval; csak a pályalistán szereplő pályára.
    public static string? MapCommand(string map, IEnumerable<(string Name, string Id)> known)
    {
        var id = known.Where(m => m.Name.Equals(map, StringComparison.OrdinalIgnoreCase)).Select(m => m.Id).FirstOrDefault();
        return id != null && id.Length is > 0 and <= 20 && id.All(char.IsAsciiDigit) ? $"css_wsmap {id}" : null;
    }

    private static string Quoted(string text) => $"\"{new string(text.Where(c => !char.IsControl(c) && c is not ('"' or ';' or '\\')).ToArray()).Trim()}\"";
}

// Saját aréna: a csapata szerint ki kerül a várakozók közé, és ki kerül ki a párosításból.
//
// 2026-11-08 (a tulajdonos: „ha használom a !hide-ot … egy kis idő után mégis visszadob”): a SimpleAdmin !hide-ja
// (css_hide) megöli az admint, nézőnek, majd csapat nélkülire teszi. A párbaj vége után a rendszer mindkét felet
// visszatette a várakozók közé, és a csapat nélkülit T-be rakta: így az admin visszakerült egy arénába. Most csapatot
// csak az új belépő kap (ha még nem ment nézőnek), és az, aki maga kért csapatot; aki nézőnek vagy csapat nélkülire vált,
// kikerül a párosításból. A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen
// (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal enum ArenaJoin
{
    // Már T vagy CT: a várakozók közé.
    Queue,
    // Előbb T-be tesszük, aztán a várakozók közé.
    AssignTeamThenQueue,
    // Néző vagy csapat nélküli, és nem kért csapatot: kimarad.
    Skip,
}

internal static class ArenaRules
{
    // A CS2 csapatszámai: 0 = csapat nélkül, 1 = néző, 2 = T, 3 = CT.
    public const int NoTeam = 0;
    public const int Spectator = 1;

    public static bool Playing(int team) => team is 2 or 3;

    // assignTeam: most lépett be, vagy maga kért csapatot (jointeam).
    public static ArenaJoin Join(int team, bool assignTeam) =>
        Playing(team) ? ArenaJoin.Queue : assignTeam ? ArenaJoin.AssignTeamThenQueue : ArenaJoin.Skip;

    // Csapatváltáskor: aki nézőnek vagy csapat nélkülire vált (pl. !hide), kikerül a párosításból.
    public static bool LeavesOnTeamChange(int newTeam) => !Playing(newTeam);

    // Új belépő: csak akkor kap csapatot magától, ha még csapat nélküli (a belépés utáni 2 mp-ben nem ment nézőnek).
    public static bool AssignOnConnect(int team) => team == NoTeam;

    // A TAB-on a pontszám (ArenaScoreboard.cs): 1000 − aréna (aréna 1: 999), így az 1-es aréna van felül; aréna nélkül 0.
    public const int ScoreBase = 1000;
    public static int ScoreboardScore(int arena) => arena is >= 1 and < 100 ? ScoreBase - arena : 0;

    // Az új pár arénája: a legkisebb sorszámú, amelyben nem folyik párbaj, és nem vár benne más győztes (a pár saját
    // győztesének arénája szabadnak számít, de csak akkor marad ott, ha nincs kisebb szabad). null: nincs szabad.
    public static int? PairArena(IEnumerable<int> arenas, IEnumerable<int> dueling, IReadOnlyDictionary<int, ulong> holders, ulong a, ulong b)
    {
        var busy = dueling.ToHashSet();
        busy.UnionWith(holders.Where(h => h.Value != a && h.Value != b).Select(h => h.Key));
        var free = arenas.Where(n => !busy.Contains(n)).ToList();
        return free.Count == 0 ? null : free.Min();
    }
}

// Az egymás elleni mérleg a párbaj kártyáján (a tulajdonos kérése, 2026-12-20: „az ellenfél neve és a fontosabb adatok
// mellett az egymás elleni mérlegünk is megjelenne … hány győzelmem és vereségem van az adott játékos ellen”), pl.
// „MÉRLEG 3–1” (ArenaBanner.cs).
//
// Honnan jön:
// - Alap: a bot a /players válaszban (CS2HUN.cs, Refresh, 30 mp-enként) a fent lévők egymás közti párbajait küldi a futó
//   szezonból, irányonként (ki kit hányszor győzött le), és hogy a naplója melyik soráig számolt (upTo; arenaRatings.js,
//   getHeadToHead).
// - A hírfolyam (DuelFeed.cs, 2 mp-enként): az upTo utáni párbajok (a napló azonosítójával, duelId) hozzáadódnak.
// - Helyben, azonnal: a plugin a párbaj végén (ölés vagy sérült kilépés, DuelWatch.cs) maga is feljegyzi; a következő párbaj
//   ugyanis 1 mp múlva indul, amikor a bot hírfolyama még nem hozta. Amint a hírfolyam hozza, a helyi feljegyzés kikerül
//   (a hírfolyam tétele számít helyette); ha a bot mégsem rögzítette, PendingMs után elévül.
// Régebbi bot (nincs mérleg a válaszban): a kártyán nincs mérleg (Known hamis).
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal sealed class HeadToHead
{
    // A helyi feljegyzés ennyi ideig számít, ha a hírfolyam nem hozza (a bot nem rögzítette, vagy a hírfolyam ki van kapcsolva).
    public const long PendingMs = 60_000;
    // Az alapnál ennyivel korábbi helyi feljegyzés már biztosan benne van (a bot pár másodperc alatt rögzít).
    public const long SettledMs = 10_000;
    private const int MaxFeed = 500;

    private readonly Dictionary<(ulong Winner, ulong Loser), int> _base = new();
    private readonly List<(long Id, ulong Winner, ulong Loser)> _feed = new();
    private readonly List<(ulong Winner, ulong Loser, long AtMs)> _pending = new();
    private long _upTo = -1;

    // Van-e már adat a bottól (a régebbi bot nem küld mérleget).
    public bool Known => _upTo >= 0;

    // Az alap a bottól: upTo a napló legnagyobb azonosítója, amíg számolt; requestedAtMs: mikor ment el a kérés.
    public void SetBase(long upTo, IEnumerable<(ulong Winner, ulong Loser, int Count)> pairs, long requestedAtMs)
    {
        _base.Clear();
        foreach (var (winner, loser, count) in pairs)
        {
            if (winner == loser || count <= 0) continue;
            _base[(winner, loser)] = _base.GetValueOrDefault((winner, loser)) + count;
        }
        _upTo = Math.Max(0, upTo);
        _feed.RemoveAll(item => item.Id <= _upTo);
        _pending.RemoveAll(item => item.AtMs < requestedAtMs - SettledMs);
    }

    // A hírfolyam egy párbaja (duelId: a napló azonosítója; 0, ha a bot nem küldte).
    public void Feed(long duelId, ulong winner, ulong loser)
    {
        if (winner == loser) return;
        // A helyi feljegyzés (a legrégebbi ugyanilyen) helyett mostantól a hírfolyam tétele számít.
        var index = _pending.FindIndex(item => item.Winner == winner && item.Loser == loser);
        if (index >= 0) _pending.RemoveAt(index);
        if (duelId <= 0 || duelId <= _upTo || _feed.Any(item => item.Id == duelId)) return;
        _feed.Add((duelId, winner, loser));
        if (_feed.Count > MaxFeed) _feed.RemoveRange(0, _feed.Count - MaxFeed);
    }

    // A plugin maga látta a párbaj végét (a bot még nem rögzítette).
    public void Local(ulong winner, ulong loser, long nowMs)
    {
        if (winner == loser) return;
        _pending.Add((winner, loser, nowMs));
    }

    // A mérleg me szemszögéből az opponent ellen: (győzelem, vereség); null, ha a bottól még nincs adat.
    public (int Wins, int Losses)? Record(ulong me, ulong opponent, long nowMs)
    {
        if (!Known || me == opponent) return null;
        _pending.RemoveAll(item => nowMs - item.AtMs > PendingMs);
        return (Count(me, opponent), Count(opponent, me));
    }

    private int Count(ulong winner, ulong loser) =>
        _base.GetValueOrDefault((winner, loser))
        + _feed.Count(item => item.Winner == winner && item.Loser == loser)
        + _pending.Count(item => item.Winner == winner && item.Loser == loser);
}

// Ki hol áll a saját játékoslistán (TAB): melyik sorban, melyik oldalon, vagy a várakozók között.
//
// Az azonnali arénában egy párbaj pár másodperc, és mindig más párok vannak. Hogy a lista ettől ne ugráljon:
//   - aki már a sorban állt, az oldalán marad: csak az ellenfele cserélődik;
//   - a párbaj vége után a pár ResultMs-ig még együtt látszik (a győztes zölden, a vesztes halványan), így a legtöbbször
//     egyből az új pár jön a helyükre, és a vesztes nem villan fel egy pillanatra a várakozók között.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Tab;

// Egy sor: Left / Right a játékos azonosítója (null: üres hely), Winner: a most véget ért párbaj győztese.
internal sealed record TabRow(int Slot, ulong? Left, ulong? Right, ulong? Winner, bool Ended);

// Paused: a tétlenség miatt szünetel (gombnyomásra visszajön); különben néző.
internal sealed record TabRest(ulong Id, bool Away, bool Paused = false);

internal sealed class TabRows
{
    public const long ResultMs = 2500;

    private sealed record Ended(int Slot, ulong A, ulong B, ulong? Winner, long UntilMs);

    private readonly List<Ended> _ended = new();
    private Dictionary<int, (ulong? Left, ulong? Right)> _last = new();

    // Véget ért egy párbaj (a győztes null: döntetlen).
    public void NoteEnd(int slot, ulong a, ulong b, ulong? winner, long nowMs)
    {
        _ended.RemoveAll(e => e.Slot == slot || e.UntilMs <= nowMs);
        _ended.Add(new Ended(slot, a, b, winner, nowMs + ResultMs));
    }

    public void Clear()
    {
        _ended.Clear();
        _last.Clear();
    }

    // duels: a folyó párbajok; holders: a győztes, aki az arénájában várja az új ellenfelét (azonosító → sor); present: aki a
    // szerveren van, csapatban; away: aki szünetel vagy néző. A sorrend a várakozóké: aki régebb óta vár, elöl.
    public (List<TabRow> Rows, List<TabRest> Resting) Arrange(IEnumerable<(int Slot, ulong A, ulong B)> duels, IReadOnlyDictionary<ulong, int> holders,
        IReadOnlyCollection<ulong> present, IReadOnlyCollection<ulong> away, long nowMs)
    {
        var rows = new SortedDictionary<int, TabRow>();
        var placed = new HashSet<ulong>();
        foreach (var (slot, a, b) in duels.OrderBy(d => d.Slot))
        {
            if (slot is < 1 or > TabIds.Arenas || rows.ContainsKey(slot) || placed.Contains(a) || placed.Contains(b)) continue;
            rows[slot] = Seat(slot, a, b, null, ended: false);
            placed.Add(a);
            placed.Add(b);
        }
        _ended.RemoveAll(e => e.UntilMs <= nowMs);
        foreach (var e in _ended)
        {
            // Ha bármelyikük már újra játszik, kilépett vagy szünetel, a régi eredmény eltűnik.
            if (e.Slot is < 1 or > TabIds.Arenas || rows.ContainsKey(e.Slot) || placed.Contains(e.A) || placed.Contains(e.B)
                || !present.Contains(e.A) || !present.Contains(e.B)) continue;
            rows[e.Slot] = Seat(e.Slot, e.A, e.B, e.Winner, ended: true);
            placed.Add(e.A);
            placed.Add(e.B);
        }
        foreach (var (id, slot) in holders.OrderBy(h => h.Value))
        {
            if (slot is < 1 or > TabIds.Arenas || rows.ContainsKey(slot) || placed.Contains(id) || !present.Contains(id)) continue;
            rows[slot] = Seat(slot, id, null, null, ended: false);
            placed.Add(id);
        }
        _last = rows.ToDictionary(r => r.Key, r => (r.Value.Left, r.Value.Right));
        var rest = present.Where(id => !placed.Contains(id)).Select(id => new TabRest(id, false))
            .Concat(away.Where(id => !placed.Contains(id) && !present.Contains(id)).Select(id => new TabRest(id, true))).ToList();
        return (rows.Values.ToList(), rest);
    }

    // Aki már ebben a sorban állt, az oldalán marad.
    private TabRow Seat(int slot, ulong a, ulong? b, ulong? winner, bool ended)
    {
        var swap = _last.TryGetValue(slot, out var last) && (last.Right == a || (b != null && last.Left == b));
        return swap ? new TabRow(slot, b, a, winner, ended) : new TabRow(slot, a, b, winner, ended);
    }
}

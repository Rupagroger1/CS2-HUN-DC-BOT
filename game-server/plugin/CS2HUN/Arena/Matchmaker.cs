// Saját aréna: a szabad játékosok párosítása (a tulajdonos döntése, 2026-11-08: „hasonló ELO-jú” ellenfél).
//
// Aki végzett egy párbajjal (vagy most lépett be), a várakozók közé kerül. A párosító:
//   - a legrégebben várakozótól indul, és a többi várakozó közül a hozzá ELO-ban legközelebbit választja;
//   - az előző ellenfelét csak akkor kapja újra, ha legalább RematchWait ideje vár, és nincs más (különben két
//     párbaj játékosai mindig egymás ellen maradnának: aki végez, rögtön a saját ellenfelét kapná vissza);
//   - legfeljebb annyi párt ad, ahány szabad aréna van;
//   - a bot (páratlan létszámnál) csak végső eset: ember mindig emberrel párosul, ha van szabad, és a bot csak azt kapja,
//     akinek nem jutott ember (2026-11-10, átnézés: a bot mindig 1000 ELO-nak számított, így az ELO szerint keresve egy
//     1000 körüli játékos akkor is a botot kapta, ha egy másik ember is szabad volt).
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal sealed class Matchmaker
{
    private sealed record Waiting(ulong Id, int Elo, ulong? LastOpponent, long Since, bool Bot);

    private readonly Dictionary<ulong, Waiting> _waiting = new();

    public Matchmaker(long rematchWaitMs) => RematchWaitMs = rematchWaitMs;

    public long RematchWaitMs { get; }

    public int Count => _waiting.Count;

    public bool Contains(ulong id) => _waiting.ContainsKey(id);

    public IEnumerable<ulong> Ids => _waiting.Keys;

    // Várakozók közé (ha már ott van, a várakozás kezdete marad).
    public void Enqueue(ulong id, int elo, ulong? lastOpponent, long now, bool bot = false)
    {
        if (_waiting.TryGetValue(id, out var existing))
        {
            _waiting[id] = existing with { Elo = elo, LastOpponent = lastOpponent ?? existing.LastOpponent, Bot = bot };
            return;
        }
        _waiting[id] = new Waiting(id, elo, lastOpponent, now, bot);
    }

    public void Remove(ulong id) => _waiting.Remove(id);

    public void Clear() => _waiting.Clear();

    // A most induló párok (és kivéve őket a várakozók közül).
    public List<(ulong A, ulong B)> TakePairs(int freeArenas, long now)
    {
        var pairs = new List<(ulong, ulong)>();
        // Előbb az emberek (a legrégebben várakozótól), a bot a végén: így nem „veszi el” valakitől az emberi ellenfelet.
        var order = _waiting.Values.OrderBy(w => w.Bot).ThenBy(w => w.Since).ThenBy(w => w.Id).ToList();
        var taken = new HashSet<ulong>();
        foreach (var a in order)
        {
            if (pairs.Count >= freeArenas) break;
            if (taken.Contains(a.Id)) continue;
            var others = order.Where(b => b.Id != a.Id && !taken.Contains(b.Id)).ToList();
            var fresh = others.Where(b => !IsRematch(a, b)).ToList();
            Waiting? pick = null;
            if (fresh.Count > 0)
            {
                pick = fresh.OrderBy(b => b.Bot).ThenBy(b => Math.Abs(b.Elo - a.Elo)).ThenBy(b => b.Since).First();
            }
            else
            {
                // Csak az előző ellenfél szabad: akkor kapja vissza, ha már mindketten eleget vártak egy másikra.
                var rematch = others.FirstOrDefault();
                if (rematch != null && now - a.Since >= RematchWaitMs && now - rematch.Since >= RematchWaitMs) pick = rematch;
            }
            if (pick == null) continue;
            taken.Add(a.Id);
            taken.Add(pick.Id);
            pairs.Add((a.Id, pick.Id));
        }
        foreach (var (x, y) in pairs)
        {
            _waiting.Remove(x);
            _waiting.Remove(y);
        }
        return pairs;
    }

    private static bool IsRematch(Waiting a, Waiting b) => a.LastOpponent == b.Id || b.LastOpponent == a.Id;
}

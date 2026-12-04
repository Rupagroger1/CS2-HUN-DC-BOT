// Saját aréna: a szabad játékosok párosítása (a tulajdonos döntése, 2026-11-08: „hasonló ELO-jú” ellenfél).
//
// Aki végzett egy párbajjal (vagy most lépett be), a várakozók közé kerül. A párosító:
//   - a legrégebben várakozótól indul, és a többi várakozó közül a hozzá ELO-ban legközelebbit választja;
//   - az előző ellenfelét csak akkor kapja újra, ha legalább RematchWait ideje vár, és nincs más (különben két
//     párbaj játékosai mindig egymás ellen maradnának: aki végez, rögtön a saját ellenfelét kapná vissza). Ha senki más
//     nem játszik (nincs, aki közben felszabadulhatna, pl. ketten vannak a szerveren), rögtön (2026-12-04, a tulajdonos:
//     „valamivel lehetne gyorsabb a játékostalálás … gördülékenyebben”: két játékosnál minden párbaj előtt 4 mp-et
//     vártak a semmire);
//   - legfeljebb annyi párt ad, ahány szabad aréna van;
//   - a bot (páratlan létszámnál) csak végső eset: ember mindig emberrel párosul, ha van szabad, és a bot csak azt kapja,
//     akinek nem jutott ember (2026-11-10, átnézés: a bot mindig 1000 ELO-nak számított, így az ELO szerint keresve egy
//     1000 körüli játékos akkor is a botot kapta, ha egy másik ember is szabad volt).
// Kihívás (/kihívás a Discordon, 2026-11-18): a kihívó párok (forced) előre kerülnek, és egymás ellen kapnak arénát, amint
// mindketten várakoznak (az „előző ellenfél” szabály rájuk nem vonatkozik: a sorozatban újra és újra egymás ellen
// játszanak). Akinek a párja épp egy másik párbajban van (hold), nem kap más ellenfelet: megvárja.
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

    // Mióta vár (a párosítás előtt); null, ha nem vár.
    public long? SinceOf(ulong id) => _waiting.TryGetValue(id, out var waiting) ? waiting.Since : null;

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
    // othersPlaying: játszik-e más (párbajban) a várakozókon kívül; ha nem, az előző ellenfél rögtön jöhet.
    public List<(ulong A, ulong B)> TakePairs(int freeArenas, long now,
        IReadOnlyCollection<(ulong A, ulong B)>? forced = null, IReadOnlySet<ulong>? hold = null, bool othersPlaying = true)
    {
        var pairs = new List<(ulong, ulong)>();
        var taken = new HashSet<ulong>();
        // Előbb a kihívó párok, ha mindketten várakoznak.
        foreach (var (x, y) in forced ?? Array.Empty<(ulong, ulong)>())
        {
            if (pairs.Count >= freeArenas) break;
            if (x == y || taken.Contains(x) || taken.Contains(y) || !_waiting.ContainsKey(x) || !_waiting.ContainsKey(y)) continue;
            taken.Add(x);
            taken.Add(y);
            pairs.Add((x, y));
        }
        // Utána mindenki más (a párjára váró kihívó kimarad). Előbb az emberek (a legrégebben várakozótól), a bot a végén:
        // így nem „veszi el” valakitől az emberi ellenfelet.
        var order = _waiting.Values
            .Where(w => !taken.Contains(w.Id) && (hold == null || !hold.Contains(w.Id)))
            .OrderBy(w => w.Bot).ThenBy(w => w.Since).ThenBy(w => w.Id).ToList();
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
                if (rematch != null && (!othersPlaying || (now - a.Since >= RematchWaitMs && now - rematch.Since >= RematchWaitMs))) pick = rematch;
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

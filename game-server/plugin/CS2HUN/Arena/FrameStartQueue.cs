// A képkocka elejére váró feladatok sora (FrameStart.cs). A CounterStrikeSharp-tól független (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal sealed class FrameStartQueue<T>
{
    private readonly List<(T Owner, Action Work, long At)> _waiting = new();

    // Éppen a sor fut: ami ilyenkor jönne, az már a képkocka elején van, rögtön mehet.
    public bool Running { get; private set; }

    public int Count => _waiting.Count;

    public void Add(T owner, Action work, long now) => _waiting.Add((owner, work, now));

    public void Clear() => _waiting.Clear();

    // A legrégebbi feladat ennél többet vár: a képkocka eleje valamiért nem jött meg.
    public bool Overdue(long now, long limitMs) => _waiting.Count > 0 && now - _waiting[0].At > limitMs;

    // Minden várakozó, sorban. A közben bekerülők a következő képkockára maradnak. Egy feladat hibája a többit nem állítja meg:
    // a run hívja (és védi) mindegyiket.
    public void Run(Action<T, Action> run)
    {
        if (_waiting.Count == 0) return;
        var now = _waiting.ToList();
        _waiting.Clear();
        Running = true;
        try
        {
            foreach (var (owner, work, _) in now) run(owner, work);
        }
        finally
        {
            Running = false;
        }
    }
}

// A dupla fegyverelővétel próbájának számlálója (2026-12-21, docs/ujraepites.md). A CounterStrikeSharp-tól független, hogy
// kamu adatokkal kipróbálható legyen (scripts/arena-core-test); a játékba a RoundTest.cs köti be, csak próbaüzemben.
//
// Az első menet eredménye (2026-12-21 este, az első jelzéstől számolva): A 6 dupla / 18, K 0 / 17. A második menet azt
// keresi, mitől jó a K, hogy az azonnali új ellenfél megmaradhasson. A módok:
//   A – ahogy élesben: a plugin éleszt újra és ad fegyvert, a játék képkockája UTÁN (a CounterStrikeSharp minden időzítője és
//       NextFrame-je a GameFrame utóhorgában fut);
//   P – ugyanez a képkocka ELEJÉN, a játék saját lépésén belül (OnServerPreEntityThink): ahogy a K-nál is a játék lépésében
//       történik minden;
//   E – mint az A, de a játékos gépe megkapja az új kör eseményét (round_start), ahogy a K-nál;
//   N – mint az A, de a fegyver a player_spawn alatt jön, és az élve maradt győztes testét a plugin nem rendeli hozzá újra
//       (a CounterStrikeSharp Respawn-ja előbb SetPawn-t hív), ahogy a K-nál;
//   M – P, E és N együtt;
//   K – körös: a párbaj végén a kör lezárul, a CS2 indít új kört és éleszt újra mindenkit (a K4-Arenas útja).
// Kieséses: az A végig marad (ő a mérce), a többi a DropAfter. duplája után kiesik. Előbb P, E, N; ha mind kiesett, M és K.
// A módok blokkokban, azon belül véletlen sorrendben jönnek: mindegyik közel ugyanannyi párbajt kap.
using System.Globalization;

namespace CS2HUN.Arena;

internal enum DrawMode
{
    A,
    P,
    E,
    N,
    M,
    K,
}

internal enum TestFlag
{
    // Feljegyezve.
    Counted,
    // Erre a kiosztásra már jött jelzés.
    Already,
    // Nincs (elég friss) kiosztás, amire vonatkozhatna.
    Nothing,
}

internal sealed class DrawTest
{
    // Egy kiosztás: melyik módban, élve maradt győztesként vagy halál után, és beleszámít-e (ha a kiosztást közben javítani
    // kellett, nem: az már nem a mód tiszta esete).
    public sealed record Give(int Number, ulong Player, DrawMode Mode, bool WasAlive, long At)
    {
        public bool Counts { get; set; } = true;
        public bool Flagged { get; set; }
    }

    // Ennyi idő alatt senki nem látja meg és jelzi a duplát (a második előhúzás ~0,25 mp-cel a fegyver után kezdődik): ami
    // ennél hamarabb jön, az még az előző kiosztásról szól.
    public const long ReactionMs = 600;
    // Ennél régebbi kiosztásra nem vesz fel jelzést.
    public const long FlagWindowMs = 90_000;
    // Ennyi dupla után esik ki egy mód (egy téves jelzés még nem ejti ki).
    public const int DropAfter = 2;

    private static readonly DrawMode[] FirstStage = { DrawMode.P, DrawMode.E, DrawMode.N };
    private static readonly DrawMode[] LastStage = { DrawMode.M, DrawMode.K };

    private readonly Random _random;
    private readonly Queue<DrawMode> _plan = new();
    private readonly List<Give> _gives = new();

    public DrawTest(Random random) => _random = random;

    public int Count => _gives.Count;

    // Mi mindent csinál másképp egy mód.
    public static bool AtFrameStart(DrawMode mode) => mode is DrawMode.P or DrawMode.M;

    public static bool RoundEvent(DrawMode mode) => mode is DrawMode.E or DrawMode.M;

    public static bool InSpawn(DrawMode mode) => mode is DrawMode.N or DrawMode.M or DrawMode.K;

    public bool Dropped(DrawMode mode) => mode != DrawMode.A && _gives.Count(g => g.Counts && g.Flagged && g.Mode == mode) >= DropAfter;

    // A most versenyben lévő módok, az A-val együtt.
    public List<DrawMode> Active()
    {
        var left = FirstStage.Where(m => !Dropped(m)).ToList();
        if (left.Count == 0) left = LastStage.Where(m => !Dropped(m)).ToList();
        left.Insert(0, DrawMode.A);
        return left;
    }

    // A következő párbaj módja (egy elemet elhasznál a tervből). A közben kiesett módokat átugorja.
    private DrawMode Peek()
    {
        while (true)
        {
            while (_plan.TryPeek(out var next))
            {
                if (!Dropped(next)) return next;
                _plan.Dequeue();
            }
            var block = Active().ToArray();
            _random.Shuffle(block);
            foreach (var mode in block) _plan.Enqueue(mode);
        }
    }

    // Igaz: a következő párbaj a körös (és a tervből elhasználva). Csak akkor kérdezzük, ha a kör most újraindítható.
    public bool TakeRound()
    {
        if (Peek() != DrawMode.K) return false;
        _plan.Dequeue();
        return true;
    }

    // A következő, kör közben induló párbaj módja: ha a K jönne, de a kör most nem indítható újra, a K kimarad.
    public DrawMode NextInstant()
    {
        while (true)
        {
            Peek();
            if (_plan.Dequeue() is var mode and not DrawMode.K) return mode;
        }
    }

    public Give Note(ulong player, DrawMode mode, bool wasAlive, long now)
    {
        var give = new Give(_gives.Count + 1, player, mode, wasAlive, now);
        _gives.Add(give);
        return give;
    }

    // A játékos jelezte, hogy kétszer jött elő a fegyver: a legutóbbi kiosztásához, vagy ha az még túl friss, az előzőhöz.
    public (TestFlag Result, Give? Give) Flag(ulong player, long now)
    {
        for (var i = _gives.Count - 1; i >= 0; i--)
        {
            var give = _gives[i];
            if (give.Player != player || now - give.At < ReactionMs) continue;
            if (now - give.At > FlagWindowMs) break;
            if (give.Flagged) return (TestFlag.Already, give);
            give.Flagged = true;
            return (TestFlag.Counted, give);
        }
        return (TestFlag.Nothing, null);
    }

    // Az állás egy sorban: módonként a kiosztások és a jelzések, külön az élve maradt győztesé és a halál utáni. Az a mód,
    // amelyik még nem jött, kimarad.
    public string Summary()
    {
        var parts = new List<string>();
        foreach (var mode in Enum.GetValues<DrawMode>())
        {
            var gives = _gives.Where(g => g.Counts && g.Mode == mode).ToList();
            if (gives.Count == 0) continue;
            var flags = gives.Count(g => g.Flagged);
            string Part(bool alive) => $"{gives.Count(g => g.WasAlive == alive && g.Flagged)}/{gives.Count(g => g.WasAlive == alive)}";
            parts.Add($"{mode}: {flags} dupla / {gives.Count} kiosztás ({(100.0 * flags / gives.Count).ToString("0", CultureInfo.InvariantCulture)}%; győztesként {Part(true)}, halál után {Part(false)}){(Dropped(mode) ? " KIESETT" : "")}");
        }
        var left = _gives.Count(g => !g.Counts);
        if (left > 0) parts.Add($"kihagyva: {left}");
        return parts.Count == 0 ? "még nincs kiosztás" : string.Join(" | ", parts);
    }
}

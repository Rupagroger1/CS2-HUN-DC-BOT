// A dupla fegyverelővétel próbájának számlálója (2026-12-21, docs/ujraepites.md). A CounterStrikeSharp-tól független, hogy
// kamu adatokkal kipróbálható legyen (scripts/arena-core-test); a játékba a RoundTest.cs köti be, csak annak a párbajaiban,
// aki a próbát magának bekapcsolta (!proba). Az eredménye: a P (2026-12-22: 0 dupla / 30), azóta ez az éles út (FrameStart.cs).
//
// Az első menet (2026-12-21 este, az első jelzéstől számolva): a mostani mód 6 dupla / 18, a körös (a CS2 új kört indít, és
// ő éleszt újra mindenkit) 0 / 17. A módok azt keresik, a körös út melyik része számít, azonnali új ellenféllel:
//   A – a régi út (2026-12-22-ig ez volt az éles): a plugin éleszt újra és ad fegyvert, a játék képkockája UTÁN (a CounterStrikeSharp minden időzítője és
//       NextFrame-je a GameFrame utóhorgában fut);
//   P – az éles út: ugyanez a képkocka ELEJÉN, a játék saját lépésén belül (OnServerPreEntityThink), ahogy a körösnél;
//   E – mint az A, de a játékos gépe megkapja az új kör eseményét (round_start);
//   N – mint az A, de az új kör értékeivel: az élve maradt győztes testét a plugin nem rendeli hozzá újra (a
//       CounterStrikeSharp Respawn-ja előbb SetPawn-t hív), és a játékos következő lövésének ideje (NextAttack) nulla;
//   M – P, E és N együtt.
// Előbb A, P, M: a legerősebb jelölt és a „minden együtt”. A DropAfter. duplánál egy mód kiesik (az A soha, ő a mérce). Ha a
// P kiesett, de az M nem, jön az E és az N: melyik kell a P mellé, vagy helyette. Ha az M is kiesett, a próba véget ért.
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
    public const long ReactionMs = 400;
    // Ennél régebbi kiosztásra nem vesz fel jelzést.
    public const long FlagWindowMs = 90_000;
    // Ennyi dupla után esik ki egy mód (egy téves jelzés még nem ejti ki).
    public const int DropAfter = 2;

    private readonly Random _random;
    private readonly Queue<DrawMode> _plan = new();
    private readonly List<Give> _gives = new();

    public DrawTest(Random random) => _random = random;

    public int Count => _gives.Count;

    // Mi mindent csinál másképp egy mód.
    public static bool AtFrameStart(DrawMode mode) => mode is DrawMode.P or DrawMode.M;

    public static bool RoundEvent(DrawMode mode) => mode is DrawMode.E or DrawMode.M;

    public static bool RoundValues(DrawMode mode) => mode is DrawMode.N or DrawMode.M;

    public bool Dropped(DrawMode mode) => mode != DrawMode.A && _gives.Count(g => g.Counts && g.Flagged && g.Mode == mode) >= DropAfter;

    // A most versenyben lévő módok, az A-val együtt. Csak az A maradt: a próba véget ért.
    public List<DrawMode> Active()
    {
        var modes = Dropped(DrawMode.P) && !Dropped(DrawMode.M)
            ? new[] { DrawMode.A, DrawMode.M, DrawMode.E, DrawMode.N }
            : new[] { DrawMode.A, DrawMode.P, DrawMode.M };
        return modes.Where(m => !Dropped(m)).ToList();
    }

    // A következő párbaj módja. A tervből átugorja azokat, amelyek közben kiestek vagy már nincsenek versenyben.
    public DrawMode Next()
    {
        var active = Active();
        while (true)
        {
            while (_plan.TryDequeue(out var next))
            {
                if (active.Contains(next)) return next;
            }
            var block = active.ToArray();
            _random.Shuffle(block);
            foreach (var mode in block) _plan.Enqueue(mode);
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

// A dupla fegyverelővétel A/K próbájának számlálója (2026-12-21, docs/ujraepites.md). A CounterStrikeSharp-tól független,
// hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test); a játékba a RoundTest.cs köti be, csak próbaüzemben.
//
// A kérdés: az számít-e, KI éleszti újra a játékost.
//   A – ahogy élesben: a plugin éleszti újra kör közben (player.Respawn), és ugyanabban a képkockában ad fegyvert;
//   K – körös, ahogy a K4-Arenas (és a tulajdonos megfigyelése szerint az xplay.gg) csinálja: a párbaj végén a kör lezárul,
//       a CS2 maga indít új kört és éleszt újra mindenkit, a plugin a player_spawn alatt ad fegyvert.
//   F – körös, 1 mp kezdeti fagyasztással (mp_freezetime 1). A K4-Arenas alapból 3 mp-et fagyaszt, mi semennyit: ha a K-nál is
//       van dupla (FreezeAfter jelzés), ez a következő gyanúsított, és onnantól a K és az F váltakozik (új ablak nélkül).
// A párbajok kettes blokkokban, azon belül véletlen sorrendben kapják a két módot: így a két mód mindig közel ugyanannyi
// párbajt kap, de nem lehet előre tudni, melyik jön.
using System.Globalization;

namespace CS2HUN.Arena;

internal enum DrawMode
{
    // Kör közben, a plugin éleszt újra (éles).
    A,
    // Az új kör elején, a CS2 éleszt újra.
    K,
    // Mint a K, 1 mp fagyasztással.
    F,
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

    // Ennyi dupla után a körös módnál jön a fagyasztásos mód.
    public const int FreezeAfter = 3;

    private readonly Random _random;
    private readonly Queue<DrawMode> _plan = new();
    private readonly List<Give> _gives = new();

    public DrawTest(Random random) => _random = random;

    public int Count => _gives.Count;

    // A következő párbaj módja (egy elemet elhasznál a tervből).
    public DrawMode NextMode()
    {
        if (_plan.Count == 0)
        {
            var other = _gives.Count(g => g.Counts && g.Flagged && g.Mode == DrawMode.K) >= FreezeAfter ? DrawMode.F : DrawMode.A;
            var roundFirst = _random.Next(2) == 0;
            _plan.Enqueue(roundFirst ? DrawMode.K : other);
            _plan.Enqueue(roundFirst ? other : DrawMode.K);
        }
        return _plan.Dequeue();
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

    // Az állás egy sorban: módonként a kiosztások és a jelzések, külön az élve maradt győztesé és a halál utáni.
    public string Summary()
    {
        string Side(DrawMode mode, string name)
        {
            var gives = _gives.Where(g => g.Counts && g.Mode == mode).ToList();
            var flags = gives.Count(g => g.Flagged);
            var percent = gives.Count == 0 ? "–" : (100.0 * flags / gives.Count).ToString("0", CultureInfo.InvariantCulture) + "%";
            string Part(bool alive) => $"{gives.Count(g => g.WasAlive == alive && g.Flagged)}/{gives.Count(g => g.WasAlive == alive)}";
            return $"{mode} ({name}): {flags} dupla / {gives.Count} kiosztás ({percent}; győztesként {Part(true)}, halál után {Part(false)})";
        }
        var left = _gives.Count(g => !g.Counts);
        var freeze = _gives.Any(g => g.Mode == DrawMode.F) ? $" | {Side(DrawMode.F, "körös, 1 mp fagyasztás")}" : "";
        return $"{Side(DrawMode.A, "mostani")} | {Side(DrawMode.K, "körös")}{freeze}{(left > 0 ? $" | kihagyva: {left}" : "")}";
    }
}

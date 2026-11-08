// Saját aréna (azonnali új ellenfél, a tulajdonos kérése, 2026-11-08): a pálya arénáinak megkeresése a kezdőpontokból.
//
// Az aréna-pályákon (am_*) minden arénában van egy vagy több T és CT kezdőpont, egymással szemben. Egy kezdőponthoz a
// legközelebbi ellenséges kezdőpont jellemzően a saját arénájában van. Ezért:
//   1. minden kezdőpontra kiszámoljuk a legközelebbi ellenséges kezdőpont távolságát, és ezek mediánját (×1,1) vesszük
//      „egy aréna” távolságnak;
//   2. az ennél közelebbi T–CT párokat egy csoportba vonjuk;
//   3. a túl közeli csoportokat (a középpontjuk az aréna-távolság 1,5-szeresén belül) összevonjuk;
//   4. aréna az a csoport, amelyben T és CT kezdőpont is van.
// Ha így egy aréna sem jön ki, az egész pálya egy aréna (minden kezdőponttal). Az elv a K4-Arenas-é (ArenaFinder), a kód
// saját. A CounterStrikeSharp-tól független, hogy kamu pályákon kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal readonly record struct SpawnSpot(int Id, bool Ct, float X, float Y, float Z, float Yaw);

internal sealed record ArenaSpots(int Number, IReadOnlyList<SpawnSpot> Ct, IReadOnlyList<SpawnSpot> T);

internal static class ArenaLayout
{
    public const float LinkFactor = 1.1f;
    public const float MergeFactor = 1.5f;

    public static List<ArenaSpots> Build(IReadOnlyList<SpawnSpot> spots)
    {
        var ct = spots.Where(s => s.Ct).ToList();
        var t = spots.Where(s => !s.Ct).ToList();
        if (ct.Count == 0 || t.Count == 0) return new List<ArenaSpots>();

        // 1. A legközelebbi ellenséges kezdőpontok távolságának mediánja.
        var nearest = spots.Select(s => (s.Ct ? t : ct).Min(e => Distance(s, e))).OrderBy(d => d).ToList();
        var median = nearest.Count % 2 == 1
            ? nearest[nearest.Count / 2]
            : (nearest[nearest.Count / 2 - 1] + nearest[nearest.Count / 2]) / 2f;
        var link = median * LinkFactor;

        // 2. Csoportok: az aréna-távolságon belüli T–CT párok egy csoportba.
        var parent = Enumerable.Range(0, spots.Count).ToArray();
        int Find(int i) => parent[i] == i ? i : parent[i] = Find(parent[i]);
        for (var i = 0; i < spots.Count; i++)
        {
            for (var j = i + 1; j < spots.Count; j++)
            {
                if (spots[i].Ct != spots[j].Ct && Distance(spots[i], spots[j]) <= link)
                {
                    parent[Find(j)] = Find(i);
                }
            }
        }
        var clusters = Enumerable.Range(0, spots.Count).GroupBy(Find).Select(g => g.Select(i => spots[i]).ToList()).ToList();

        // 3. A túl közeli csoportok összevonása (egy arénán belüli, külön csoportba került kezdőpontok).
        var merge = link * MergeFactor;
        bool merged;
        do
        {
            merged = false;
            for (var i = 0; i < clusters.Count && !merged; i++)
            {
                for (var j = i + 1; j < clusters.Count && !merged; j++)
                {
                    if (Distance(Centroid(clusters[i]), Centroid(clusters[j])) < merge)
                    {
                        clusters[i].AddRange(clusters[j]);
                        clusters.RemoveAt(j);
                        merged = true;
                    }
                }
            }
        }
        while (merged);

        // 4. Aréna: T és CT kezdőpont is van benne. Sorszám a pályán elfoglalt hely szerint (mindig ugyanaz a sorrend).
        var arenas = clusters
            .Where(c => c.Any(s => s.Ct) && c.Any(s => !s.Ct))
            .Select(c => (Spots: c, Center: Centroid(c)))
            .OrderBy(a => a.Center.X).ThenBy(a => a.Center.Y).ThenBy(a => a.Center.Z)
            .Select((a, index) => new ArenaSpots(index + 1, a.Spots.Where(s => s.Ct).ToList(), a.Spots.Where(s => !s.Ct).ToList()))
            .ToList();
        if (arenas.Count == 0) arenas.Add(new ArenaSpots(1, ct, t));
        return arenas;
    }

    private static float Distance(SpawnSpot a, SpawnSpot b) => Distance((a.X, a.Y, a.Z), (b.X, b.Y, b.Z));

    private static float Distance((float X, float Y, float Z) a, (float X, float Y, float Z) b)
    {
        var dx = a.X - b.X;
        var dy = a.Y - b.Y;
        var dz = a.Z - b.Z;
        return MathF.Sqrt(dx * dx + dy * dy + dz * dz);
    }

    private static (float X, float Y, float Z) Centroid(List<SpawnSpot> cluster) =>
        (cluster.Average(s => s.X), cluster.Average(s => s.Y), cluster.Average(s => s.Z));
}

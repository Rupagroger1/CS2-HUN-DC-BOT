// A pálya kezdődobozai (ArenaTeleports.cs): több Multi1v1 pályán (am_map, am_map2, am_aztec, am_usp …) a kezdőpontok egy
// rejtett, sötét dobozban vannak a pálya alatt, és a pálya egy trigger_teleport-ja dobja fel a játékost a valódi arénába.
//
// 2026-12-05, a tulajdonos képei (am_map): „nem akar összedobni az ellenféllel, hanem egy ilyen bugos fekete rubrikába
// rak”, „TAB-on azt mutatja, hogy bent van a bot, de mégsincs bent a pályán”. A plugin a párbaj elején a játékost a
// kezdőpontra (a dobozba) tette, és a pálya teleportjára bízta, hogy feldobja. Ha a teleport nem sült el (pl. a játék
// épp oda élesztette újra, vagy a kör újraindulásakor a teleport még nem élt), a játékos a dobozban ragadt.
//
// Most a plugin egyenesen oda teszi, ahova a pálya teleportja tenné (Real), és aki mégis egy kezdődobozban van, azt
// kimenti (Contains). A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

// Egy trigger_teleport: a mezője (Min–Max), a célja (Dest, DestYaw: a célentitás iránya) és a landmark, ha van (ilyenkor
// a landmarkhoz mért eltolás marad, az irány is).
internal readonly record struct SpawnBox(
    float MinX, float MinY, float MinZ, float MaxX, float MaxY, float MaxZ,
    float DestX, float DestY, float DestZ, float DestYaw,
    bool HasLandmark = false, float LandmarkX = 0, float LandmarkY = 0, float LandmarkZ = 0);

internal sealed class SpawnBoxes
{
    // A kezdőpont a játékos talppontja: a mező alja kicsit fölötte is lehet (lent 72, oldalt és fent 16 egység tűrés).
    public const float SideTolerance = 16f;
    public const float BelowTolerance = 72f;

    public static readonly SpawnBoxes Empty = new(Array.Empty<SpawnBox>());

    private readonly IReadOnlyList<SpawnBox> _boxes;
    // Azok a mezők, amelyekben kezdőpont van (csak ezekből mentünk ki: egy leesés elleni teleport nem kezdődoboz).
    private readonly HashSet<int> _withSpawn = new();

    public SpawnBoxes(IReadOnlyList<SpawnBox> boxes) => _boxes = boxes;

    public int Count => _boxes.Count;

    public int WithSpawnCount => _withSpawn.Count;

    private static bool Near(SpawnBox b, float x, float y, float z) =>
        x >= b.MinX - SideTolerance && x <= b.MaxX + SideTolerance && y >= b.MinY - SideTolerance && y <= b.MaxY + SideTolerance
        && z >= b.MinZ - BelowTolerance && z <= b.MaxZ + SideTolerance;

    private int IndexAt(float x, float y, float z)
    {
        for (var i = 0; i < _boxes.Count; i++)
        {
            if (Near(_boxes[i], x, y, z)) return i;
        }
        return -1;
    }

    private static SpawnSpot Apply(SpawnBox box, SpawnSpot spot, bool destYaw) => box.HasLandmark
        ? spot with { X = box.DestX + spot.X - box.LandmarkX, Y = box.DestY + spot.Y - box.LandmarkY, Z = box.DestZ + spot.Z - box.LandmarkZ }
        : spot with { X = box.DestX, Y = box.DestY, Z = box.DestZ, Yaw = destYaw ? box.DestYaw : spot.Yaw };

    // Hova kerül a játékos erről a kezdőpontról (Moved: a pálya teleportja után máshol). destYaw: a pálya teleportja a
    // célentitás irányába fordítja a játékost (landmark nélkül); a felirat a kezdőpont irányával számol (ArenaBranding.cs).
    // A kezdőpontot tartalmazó mezőt megjelöli (Contains csak ezeket nézi).
    public (SpawnSpot Spot, bool Moved) Real(SpawnSpot spot, bool destYaw)
    {
        var index = IndexAt(spot.X, spot.Y, spot.Z);
        if (index < 0) return (spot, false);
        _withSpawn.Add(index);
        return (Apply(_boxes[index], spot, destYaw), true);
    }

    // Kezdődobozban van-e ez a pont (csak a kezdőpontot tartalmazó mezők számítanak), és ha igen, hova dobta volna fel a
    // pálya teleportja.
    public SpawnSpot? Contains(float x, float y, float z, float yaw)
    {
        foreach (var index in _withSpawn)
        {
            var box = _boxes[index];
            if (Near(box, x, y, z)) return Apply(box, new SpawnSpot(-1, false, x, y, z, yaw), destYaw: true);
        }
        return null;
    }
}

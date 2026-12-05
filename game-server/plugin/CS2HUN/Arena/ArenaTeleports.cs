// A kezdőpontok valódi helye a pálya teleportjai után (2026-12-03, a !felirat parancs mutatta meg): több Multi1v1 pályán
// (am_map, am_map2, am_aztec, am_usp …) a kezdőpontok egy rejtett dobozban vannak a pálya alatt (pl. z = −216), és a pálya
// egy trigger_teleport-ja azonnal feldobja a játékost a valódi arénába (z = 32). A CS2HUN.HU felirat eddig a dobozba került.
//
// Itt a pálya trigger_teleport-jaiból (a mező: a helye + a Collision Mins/Maxs; a cél: a Target nevű entitás, Landmark
// esetén a landmarkhoz mért eltolással) kiszámoljuk, hova kerül a játékos az egyes kezdőpontokról. Ahol a kezdőpont nincs
// teleport-mezőben, változatlan marad. A felirat (ArenaBranding.cs) és 2026-12-05 óta a párbaj is ezt használja: a
// játékos egyenesen az arénába kerül, nem a dobozba (SpawnBoxes.cs, a tulajdonos képei: „fekete rubrikába rak”).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CS2HUN.Arena;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private int _teleportedSpawns;
    private int _teleportCount;
    // A pálya kezdődobozai (a párbajhoz és a kimentéshez; BuildArenas tölti).
    private SpawnBoxes _spawnBoxes = SpawnBoxes.Empty;

    private static SpawnBoxes ReadSpawnBoxes()
    {
        var boxes = new List<SpawnBox>();
        try
        {
            var named = new Dictionary<string, (float X, float Y, float Z, float Yaw)>(StringComparer.OrdinalIgnoreCase);
            foreach (var entity in Utilities.GetAllEntities())
            {
                if (!entity.IsValid || entity.Entity?.Name is not { Length: > 0 } name || named.ContainsKey(name)) continue;
                var baseEntity = entity.As<CBaseEntity>();
                if (baseEntity.AbsOrigin is { } at) named[name] = (at.X, at.Y, at.Z, baseEntity.AbsRotation?.Y ?? 0f);
            }
            foreach (var trigger in Utilities.FindAllEntitiesByDesignerName<CTriggerTeleport>("trigger_teleport"))
            {
                if (!trigger.IsValid || trigger.AbsOrigin is not { } origin || trigger.Collision is not { } box) continue;
                if (string.IsNullOrWhiteSpace(trigger.Target) || !named.TryGetValue(trigger.Target, out var dest)) continue;
                var hasLandmark = !string.IsNullOrWhiteSpace(trigger.Landmark) && named.ContainsKey(trigger.Landmark);
                var landmark = hasLandmark ? named[trigger.Landmark] : default;
                boxes.Add(new SpawnBox(origin.X + box.Mins.X, origin.Y + box.Mins.Y, origin.Z + box.Mins.Z,
                    origin.X + box.Maxs.X, origin.Y + box.Maxs.Y, origin.Z + box.Maxs.Z,
                    dest.X, dest.Y, dest.Z, dest.Yaw, hasLandmark, landmark.X, landmark.Y, landmark.Z));
            }
        }
        catch (Exception)
        {
            // Ha a pálya entitásai nem olvashatók, a kezdőpontokkal megy tovább.
        }
        return new SpawnBoxes(boxes);
    }

    // destYaw: a párbajhoz a pálya teleportjának iránya (ahogy a pálya maga is fordítaná a játékost); a felirat a kezdőpont
    // irányával számol, ahogy eddig.
    private List<ArenaSpots> EffectiveArenas(IReadOnlyList<ArenaSpots> arenas, bool destYaw = false)
    {
        var boxes = ReadSpawnBoxes();
        _teleportedSpawns = 0;
        _teleportCount = boxes.Count;
        if (boxes.Count == 0) return arenas.ToList();
        SpawnSpot Move(SpawnSpot spot)
        {
            var (real, moved) = boxes.Real(spot, destYaw);
            if (moved) _teleportedSpawns += 1;
            return real;
        }
        var result = arenas.Select(a => a with { Ct = a.Ct.Select(Move).ToList(), T = a.T.Select(Move).ToList() }).ToList();
        if (destYaw) _spawnBoxes = boxes;
        return result;
    }
}

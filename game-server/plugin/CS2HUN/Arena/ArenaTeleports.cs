// A kezdőpontok valódi helye a pálya teleportjai után (2026-12-03, a !felirat parancs mutatta meg): több Multi1v1 pályán
// (am_map, am_map2, am_aztec, am_usp …) a kezdőpontok egy rejtett dobozban vannak a pálya alatt (pl. z = −216), és a pálya
// egy trigger_teleport-ja azonnal feldobja a játékost a valódi arénába (z = 32). A CS2HUN.HU felirat eddig a dobozba került.
//
// Itt a pálya trigger_teleport-jaiból (a mező: a helye + a Collision Mins/Maxs; a cél: a Target nevű entitás, Landmark
// esetén a landmarkhoz mért eltolással) kiszámoljuk, hova kerül a játékos az egyes kezdőpontokról. Ahol a kezdőpont nincs
// teleport-mezőben, változatlan marad. Csak a felirat használja (ArenaBranding.cs); a párosítás a kezdőpontokkal megy.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private int _teleportedSpawns;
    private int _teleportCount;

    private List<ArenaSpots> EffectiveArenas(IReadOnlyList<ArenaSpots> arenas)
    {
        _teleportedSpawns = 0;
        _teleportCount = 0;
        var teleports = new List<(float MinX, float MinY, float MinZ, float MaxX, float MaxY, float MaxZ, Vector Dest, Vector? Landmark)>();
        try
        {
            var named = new Dictionary<string, Vector>(StringComparer.OrdinalIgnoreCase);
            foreach (var entity in Utilities.GetAllEntities())
            {
                if (!entity.IsValid || entity.Entity?.Name is not { Length: > 0 } name || named.ContainsKey(name)) continue;
                var baseEntity = entity.As<CBaseEntity>();
                if (baseEntity.AbsOrigin is { } at) named[name] = new Vector(at.X, at.Y, at.Z);
            }
            foreach (var trigger in Utilities.FindAllEntitiesByDesignerName<CTriggerTeleport>("trigger_teleport"))
            {
                if (!trigger.IsValid || trigger.AbsOrigin is not { } origin || trigger.Collision is not { } box) continue;
                if (string.IsNullOrWhiteSpace(trigger.Target) || !named.TryGetValue(trigger.Target, out var dest)) continue;
                Vector? landmark = !string.IsNullOrWhiteSpace(trigger.Landmark) && named.TryGetValue(trigger.Landmark, out var lm) ? lm : null;
                teleports.Add((origin.X + box.Mins.X, origin.Y + box.Mins.Y, origin.Z + box.Mins.Z,
                    origin.X + box.Maxs.X, origin.Y + box.Maxs.Y, origin.Z + box.Maxs.Z, dest, landmark));
            }
        }
        catch (Exception)
        {
            // Ha a pálya entitásai nem olvashatók, a kezdőpontokkal megy tovább.
        }
        _teleportCount = teleports.Count;
        if (teleports.Count == 0) return arenas.ToList();
        SpawnSpot Move(SpawnSpot spot)
        {
            foreach (var t in teleports)
            {
                // A kezdőpont a játékos talppontja: a mező alja kicsit fölötte is lehet.
                if (spot.X < t.MinX - 16f || spot.X > t.MaxX + 16f || spot.Y < t.MinY - 16f || spot.Y > t.MaxY + 16f
                    || spot.Z < t.MinZ - 72f || spot.Z > t.MaxZ + 16f) continue;
                _teleportedSpawns += 1;
                return t.Landmark is { } l
                    ? spot with { X = t.Dest.X + spot.X - l.X, Y = t.Dest.Y + spot.Y - l.Y, Z = t.Dest.Z + spot.Z - l.Z }
                    : spot with { X = t.Dest.X, Y = t.Dest.Y, Z = t.Dest.Z };
            }
            return spot;
        }
        return arenas.Select(a => a with { Ct = a.Ct.Select(Move).ToList(), T = a.T.Select(Move).ToList() }).ToList();
    }
}

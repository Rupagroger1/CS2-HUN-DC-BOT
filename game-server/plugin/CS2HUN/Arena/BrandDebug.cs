// A CS2HUN.HU felirat hibakeresése játékban (2026-12-03: a napló szerint minden arénában kint van, de a tulajdonos több
// pályán nem látja). Csak root admin.
//   !felirat        – a chatbe és a naplóba: a játékos helye, a legközelebbi felirat helye, a távolság, hogy a játékos
//                     szeméből van-e akadály a felirat előtt, a felirat helyének fajtája (pl. „oldalfal+ közép 110”), hány
//                     nézőpontból látszik és mekkora a hézag a fal és a felirat között; meg a pálya elhelyezési módja.
//   !felirat oda    – a legközelebbi felirat elé teleportál (a felirat síkjára merőlegesen, felé nézve).
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    [ConsoleCommand("css_felirat", "Hibakeresés: hol van a legközelebbi CS2HUN.HU felirat")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    [RequiresPermissions("@css/root")]
    public void OnBrandDebugCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is not { IsValid: true } || caller.PlayerPawn.Value is not { IsValid: true } pawn || pawn.AbsOrigin is not { } me) return;
        if (_brandSigns.Count == 0)
        {
            caller.PrintToChat($" {Prefix} Ezen a pályán nincs kint falfelirat{(_brandPlanMode.Length > 0 ? $" ({_brandPlanMode})" : "")}.");
            return;
        }
        var here = new V3(me.X, me.Y, me.Z);
        var sign = _brandSigns.OrderBy(s => (s.Center - here).Length).First();
        var at = sign.Center;
        var eye = new Vector(me.X, me.Y, me.Z + 64f);
        var options = new TraceOptions { InteractsWith = Contents.Solid | Contents.WorldGeometry | Contents.StaticLevel };
        var front = sign.At(0f, 0f, 3f);
        var target = new Vector(front.X, front.Y, front.Z);
        var hit = Trace.TraceEndShape(eye, target, null!, options);
        var distance = (front - new V3(me.X, me.Y, me.Z + 64f)).Length;
        var blocked = hit.DidHit() && hit.Fraction < 0.99f;
        var arena = sign.Arena < _brandArenas.Count ? _brandArenas[sign.Arena] : null;
        var spawns = arena == null ? "–" : string.Join(" ", arena.Ct.Select(s => $"CT({s.X:0},{s.Y:0},{s.Z:0})").Concat(arena.T.Select(s => $"T({s.X:0},{s.Y:0},{s.Z:0})")));
        var line = $"felirat-teszt: te ({me.X:0},{me.Y:0},{me.Z:0}), legközelebbi felirat {at} [{sign.Key}, {sign.Views} nézőpontból, hézag ≤ {sign.Gap:0.0}], "
            + $"távolság {distance:0}, {(blocked ? $"takarja valami {hit.Fraction * distance:0} egységre" : "nincs előtte akadály")}; "
            + $"aréna {sign.Arena + 1}: {spawns}; a pályán: {_brandPlanMode}";
        caller.PrintToChat($" {Prefix} {line}");
        Logger.LogInformation("CS2HUN: {Line} ({Map})", line, CounterStrikeSharp.API.Server.MapName);
        if (command.ArgCount >= 2 && command.GetArg(1).Trim().ToLowerInvariant() == "oda")
        {
            // A felirat elé 150 egységre (a síkjára merőlegesen), a padlóra, felé nézve.
            var stand = sign.At(0f, 0f, 150f);
            var down = Trace.TraceEndShape(new Vector(stand.X, stand.Y, stand.Z), new Vector(stand.X, stand.Y, stand.Z - 600f), null!, options);
            var floorZ = down.DidHit() && !down.IsAllSolid && down.Fraction < 1f ? stand.Z - down.Fraction * 600f : stand.Z - 100f;
            var to = new Vector(stand.X, stand.Y, floorZ + 2f);
            var dx = at.X - to.X;
            var dy = at.Y - to.Y;
            var yaw = MathF.Atan2(dy, dx) * 180f / MathF.PI;
            var pitch = -MathF.Atan2(at.Z - (to.Z + 64f), MathF.Sqrt(dx * dx + dy * dy)) * 180f / MathF.PI;
            pawn.Teleport(to, new QAngle(pitch, yaw, 0f), new Vector(0, 0, 0));
            caller.PrintToChat($" {Prefix} Odateleportáltalak a felirat elé ({to.X:0},{to.Y:0},{to.Z:0}).");
        }
    }
}

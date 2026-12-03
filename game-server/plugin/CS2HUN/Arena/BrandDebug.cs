// A CS2HUN.HU felirat hibakeresése játékban (2026-12-03: a napló szerint minden arénában kint van, de a tulajdonos több
// pályán nem látja). Csak root admin.
//   !felirat        – a chatbe és a naplóba: a játékos helye, a legközelebbi felirat helye, a távolság, és hogy a
//                     játékos szeméből van-e akadály a felirat előtt; meg a legközelebbi aréna kezdőhelyei.
//   !felirat oda    – a legközelebbi felirat elé teleportál (felé nézve), hogy látszódjon, hova került.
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
        var texts = _brandTexts.Where(t => t.IsValid && t.AbsOrigin != null).ToList();
        if (texts.Count == 0)
        {
            caller.PrintToChat($" {Prefix} Ezen a pályán nincs kint felirat.");
            return;
        }
        // A felirat sorai közül a középső (a szöveg) számít; a legközelebbi a játékoshoz.
        var nearest = texts.Where(t => t.MessageText != Config.Arena.Branding.BarText)
            .OrderBy(t => Distance(t.AbsOrigin!, me)).FirstOrDefault() ?? texts.OrderBy(t => Distance(t.AbsOrigin!, me)).First();
        var at = nearest.AbsOrigin!;
        var eye = new Vector(me.X, me.Y, me.Z + 64f);
        var options = new TraceOptions { InteractsWith = Contents.Solid | Contents.WorldGeometry | Contents.StaticLevel };
        var hit = Trace.TraceEndShape(eye, at, null!, options);
        var blocked = hit.DidHit() && hit.Fraction < 0.99f;
        var arena = (_brandArenas.Count > 0 ? _brandArenas : _arenaList.ToList()).OrderBy(a => a.Ct.Concat(a.T).Min(s => Dist2(s.X, s.Y, s.Z, me))).FirstOrDefault();
        var spawns = arena == null ? "–" : string.Join(" ", arena.Ct.Select(s => $"CT({s.X:0},{s.Y:0},{s.Z:0})").Concat(arena.T.Select(s => $"T({s.X:0},{s.Y:0},{s.Z:0})")));
        var line = $"felirat-teszt: te ({me.X:0},{me.Y:0},{me.Z:0}), legközelebbi felirat ({at.X:0},{at.Y:0},{at.Z:0}), távolság {Distance(at, me):0}, "
            + $"{(blocked ? $"takarja valami {hit.Fraction * Distance(at, eye):0} egységre" : "nincs előtte akadály")}; aréna {(arena?.Number.ToString() ?? "?")}: {spawns}";
        caller.PrintToChat($" {Prefix} {line}");
        Logger.LogInformation("CS2HUN: {Line} ({Map})", line, CounterStrikeSharp.API.Server.MapName);
        if (command.ArgCount >= 2 && command.GetArg(1).Trim().ToLowerInvariant() == "oda")
        {
            // A felirat elé, 120 egységre, a kezdőhelyek felé eső oldalon, a felirat alatt 40-nel, felé nézve.
            var cx = arena?.Ct.Concat(arena.T).Average(s => s.X) ?? me.X;
            var cy = arena?.Ct.Concat(arena.T).Average(s => s.Y) ?? me.Y;
            var dx = cx - at.X;
            var dy = cy - at.Y;
            var len = MathF.Max(1f, MathF.Sqrt(dx * dx + dy * dy));
            var to = new Vector(at.X + dx / len * 120f, at.Y + dy / len * 120f, at.Z - 104f);
            var yaw = MathF.Atan2(at.Y - to.Y, at.X - to.X) * 180f / MathF.PI;
            pawn.Teleport(to, new QAngle(-10f, yaw, 0f), new Vector(0, 0, 0));
            caller.PrintToChat($" {Prefix} Odateleportáltalak a felirat elé ({to.X:0},{to.Y:0},{to.Z:0}).");
        }
    }

    private static float Distance(Vector a, Vector b) => MathF.Sqrt(Dist2(a.X, a.Y, a.Z, b));

    private static float Dist2(float x, float y, float z, Vector b) => (x - b.X) * (x - b.X) + (y - b.Y) * (y - b.Y) + (z - b.Z) * (z - b.Z);
}

// A bot átvétele tiltva (a tulajdonos, 2026-12-09: „senkinek se lehessen átvenni a botot”).
//
// - A CS2-ben a nézőként követett bot E-vel átvehető; ezt a bot_controllable 0 tiltja. A két cfg-ben (cs2hun-arena.cfg,
//   k4-gameconfig.cfg) benne van, és a plugin is beállítja: betöltéskor és minden pálya elején (ha egy másik cfg vagy
//   plugin visszaállítaná).
// - Ha mégis átvesz valaki egy botot (bot_takeover esemény), a plugin a naplóba írja, újra beállítja a tiltást, és a
//   következő képkockán megöli az átvett botot: a párbajt így nem az ember játssza tovább a bot helyett. A játékos a
//   chatben megtudja, miért.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const string NoBotControlCommand = "bot_controllable 0";

    private void LoadBotTakeoverGuard()
    {
        Server.ExecuteCommand(NoBotControlCommand);
        // A pálya cfg-je (exec cs2hun-arena.cfg, 0,1 mp) után is, hogy biztosan ez maradjon.
        RegisterListener<Listeners.OnMapStart>(_ => After(2f, () => Server.ExecuteCommand(NoBotControlCommand)));
        RegisterEventHandler<EventBotTakeover>((@event, _) =>
        {
            var player = @event.Userid;
            Logger.LogWarning("CS2HUN: bot átvétele ({Player}): nem engedett, a bot_controllable újra 0, az átvett bot kiesik.",
                player?.PlayerName ?? "?");
            Server.ExecuteCommand(NoBotControlCommand);
            Server.NextFrame(() =>
            {
                if (player == null || !player.IsValid) return;
                var pawn = player.PlayerPawn.Value;
                if (pawn != null && pawn.IsValid && pawn.LifeState == (byte)LifeState_t.LIFE_ALIVE) pawn.CommitSuicide(false, true);
                player.PrintToChat(Msg("cs2hun.bot_takeover_blocked"));
            });
            return HookResult.Continue;
        });
    }
}

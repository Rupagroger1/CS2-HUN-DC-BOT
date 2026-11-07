// Nincs bemelegítés (a tulajdonos kérése, 2026-11-07: „Ne legyen olyan hogy bemelegítés egyből kezdődjön a meccs!”).
//
// A K4-Arenas játékmódjában (k4-gameconfig.cfg) már eddig is „mp_warmuptime 0” állt, a tulajdonos mégis bemelegítést kapott
// (2026-11-07). A K4 a játékmódot csak a pálya indulása után futtatja le, amikor a CS2 a bemelegítést a saját játékmód-
// beállításából már elkezdhette; most „mp_do_warmup_period 0” is áll benne. Hogy biztosan ne legyen, a pálya indulása után
// és minden belépéskor megnézzük, tart-e a bemelegítés, és ha igen, „mp_warmup_end”-del lezárjuk. Ilyenkor a CS2
// újraindítja a kört, és a K4-Arenas rögtön kiosztja az arénákat (a K4 maga is így zárja le, ha talál rá okot).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private void LoadWarmupSkip()
    {
        if (!Config.SkipWarmup) return;
        RegisterListener<Listeners.OnMapStart>(_ => AddTimer(1.0f, EndWarmup));
        RegisterEventHandler<EventPlayerConnectFull>((_, _) =>
        {
            Server.NextFrame(EndWarmup);
            return HookResult.Continue;
        });
        if (MapReady) Server.NextFrame(EndWarmup);
    }

    private void EndWarmup()
    {
        if (!MapReady) return;
        try
        {
            var rules = Utilities.FindAllEntitiesByDesignerName<CCSGameRulesProxy>("cs_gamerules").FirstOrDefault()?.GameRules;
            if (rules is not { WarmupPeriod: true }) return;
            Server.ExecuteCommand("mp_warmup_end");
            Logger.LogInformation("CS2HUN: a bemelegítés kimarad (mp_warmup_end), a meccs rögtön indul.");
        }
        catch (Exception)
        {
            // Egy pillanatnyi hiba miatt legfeljebb marad a bemelegítés; a következő belépéskor újra megnézi.
        }
    }
}

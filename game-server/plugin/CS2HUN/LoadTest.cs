// Terheléses próba a létszámkorláthoz (a tulajdonos kérése, 2026-12-03: „mennyit bírna meg a szerver … a legprofibban
// letesztelnéd, és a végén be is állítanád a tökéletes felhasználókorlátot”).
//
//   css_terheles <N>   (csak a szerverkonzolból: a „Game server (Cybrancee)” munkafolyamat load-test lépése küldi)
//                      N bot a szerveren (bot_quota N); a botok egymással párbajoznak az arénákban, mint a játékosok.
//                      0 = vége, a bot újra csak páratlan létszámnál jön (FillBot).
//
// Mérés: a plugin minden szerver-képkockán (OnTick) méri az eltelt időt. A próba alatt 15 mp-enként a naplóba:
// „CS2HUN: terhelés: N játékos (B bot), P párbaj | tick X/s (cél 64), átlag Y ms, leghosszabb Z ms, akadás (>2 tick) A db”.
// A CPU-t és a memóriát a munkafolyamat a panelről olvassa mellé.
using System.Diagnostics;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Commands;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private int _loadTestBots;
    private long _perfLast;
    private long _perfWindowStart;
    private int _perfTicks;
    private double _perfMaxMs;
    private int _perfHitches;

    private void LoadLoadTest()
    {
        RegisterListener<Listeners.OnTick>(() =>
        {
            if (_loadTestBots <= 0) return;
            try
            {
                PerfTick();
            }
            catch (Exception)
            {
                // A mérés hibája a játékot nem zavarhatja.
            }
        });
    }

    [ConsoleCommand("css_terheles", "Terheléses próba: N bot a szerveren (0 = vége)")]
    [CommandHelper(minArgs: 1, usage: "<botok száma, 0 = vége>", whoCanExecute: CommandUsage.SERVER_ONLY)]
    public void OnLoadTestCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (!int.TryParse(command.GetArg(1), out var bots) || bots < 0) return;
        bots = Math.Min(bots, Math.Max(0, Server.MaxPlayers - 1));
        SetTestBots(bots);
        Logger.LogInformation("CS2HUN: terhelés: próba {State} ({Bots} bot, férőhely {Max}).", bots > 0 ? "indul" : "vége", bots, Server.MaxPlayers);
    }

    // Az árnyék önellenőrzése is ezzel hozza a két botját (Arena/Shadow.cs).
    private void SetTestBots(int bots)
    {
        _loadTestBots = bots;
        Server.ExecuteCommand("bot_quota_mode normal");
        // A CS2 alapból csak akkor enged be botot, ha már van fent ember (bot_join_after_player 1): az üres szerveren a
        // 2026-12-03-i első próbánál egy bot sem jött be. A próba idejére 0, a végén vissza 1-re.
        Server.ExecuteCommand($"bot_join_after_player {(bots > 0 ? 0 : 1)}");
        Server.ExecuteCommand($"bot_quota {bots}");
        _perfLast = 0;
        _perfWindowStart = 0;
    }

    // A FillBot helyett, amíg a próba tart: a bot_quota a próba száma.
    private bool LoadTestHoldsBots()
    {
        if (_loadTestBots <= 0) return false;
        if (BotQuota() != _loadTestBots) Server.ExecuteCommand($"bot_quota {_loadTestBots}");
        return true;
    }

    private void PerfTick()
    {
        var now = Stopwatch.GetTimestamp();
        if (_perfLast == 0)
        {
            _perfLast = now;
            _perfWindowStart = now;
            _perfTicks = 0;
            _perfMaxMs = 0;
            _perfHitches = 0;
            return;
        }
        var deltaMs = (now - _perfLast) * 1000.0 / Stopwatch.Frequency;
        _perfLast = now;
        _perfTicks += 1;
        var tickMs = Server.TickInterval > 0 ? Server.TickInterval * 1000.0 : 15.625;
        if (deltaMs > _perfMaxMs) _perfMaxMs = deltaMs;
        if (deltaMs > tickMs * 2) _perfHitches += 1;
        var windowSeconds = (now - _perfWindowStart) / (double)Stopwatch.Frequency;
        if (windowSeconds < 15) return;
        var players = Utilities.GetPlayers().Where(p => p is { IsValid: true, IsHLTV: false }).ToList();
        Logger.LogInformation(
            "CS2HUN: terhelés: {Players} játékos ({Bots} bot), {Duels} párbaj | tick {Rate:0.0}/s (cél {Target:0}), átlag {Avg:0.00} ms, leghosszabb {Max:0.0} ms, akadás (>2 tick) {Hitches} db",
            players.Count, players.Count(p => p.IsBot), _duelOf.Values.Distinct().Count(d => !d.Over),
            _perfTicks / windowSeconds, 1000.0 / tickMs, windowSeconds * 1000.0 / Math.Max(1, _perfTicks), _perfMaxMs, _perfHitches);
        _perfWindowStart = now;
        _perfTicks = 0;
        _perfMaxMs = 0;
        _perfHitches = 0;
    }
}

// Halálkor sebzésjelentés a meghaltnak (a tulajdonos döntése, 2026-11-01):
//   [ CS2-HUN ] Ленгер 34 HP-val maradt · te: 2 találat, 66 sebzés · ő: 3 találat, 100 sebzés
//
// A kör sebzéseit páronként gyűjti (ki kit hányszor talált el, mennyit sebzett – a túlsebzés nélkül, vagyis legfeljebb
// annyit, amennyi élete a másiknak még volt), és a meghaltnak kiírja a gyilkossal közös párbaját. A kör elején törlődik.
// Bot ellen is megy; öngyilkosságnál és a világtól (zuhanás) kapott halálnál nem ír semmit.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private sealed class DamageTally
    {
        public int Hits;
        public int Damage;
    }

    // (támadó slot, áldozat slot) -> találat és sebzés ebben a körben; slot -> legutóbb ismert élet.
    private readonly Dictionary<(int Attacker, int Victim), DamageTally> _damage = new();
    private readonly Dictionary<int, int> _health = new();

    private void LoadDamageReport()
    {
        if (!Config.DamageReport) return;
        RegisterEventHandler<EventRoundStart>((_, _) =>
        {
            _damage.Clear();
            _health.Clear();
            return HookResult.Continue;
        });
        RegisterEventHandler<EventPlayerSpawn>((@event, _) =>
        {
            var player = @event.Userid;
            if (player is not { IsValid: true }) return HookResult.Continue;
            ForgetPlayerDamage(player.Slot);
            // Az arénában minden kör teljes élettel indul.
            _health[player.Slot] = 100;
            return HookResult.Continue;
        });
        // Egy váratlan hiba itt csak a sebzésjelentést érintheti, a játékot nem.
        RegisterEventHandler<EventPlayerHurt>((@event, info) => Safely(() => OnDamageHurt(@event, info)));
        RegisterEventHandler<EventPlayerDeath>((@event, info) => Safely(() => OnDamageDeath(@event, info)));
    }

    private static HookResult Safely(Func<HookResult> handler)
    {
        try
        {
            return handler();
        }
        catch (Exception)
        {
            return HookResult.Continue;
        }
    }

    // A saját arénában a győztes nem éled újra, csak új párbajt kap: a nyilvántartása is tiszta lappal, 100 HP-ról indul
    // (2026-11-10, átnézés: a régi, sérült életével számolt, így az új párbaj első találata kevesebbnek látszott).
    private void ResetDamageReport(CCSPlayerController player)
    {
        if (!Config.DamageReport || !player.IsValid) return;
        ForgetPlayerDamage(player.Slot);
        _health[player.Slot] = 100;
    }

    private void ForgetPlayerDamage(int slot)
    {
        _health.Remove(slot);
        foreach (var key in _damage.Keys.Where(key => key.Attacker == slot || key.Victim == slot).ToList()) _damage.Remove(key);
    }

    private HookResult OnDamageHurt(EventPlayerHurt @event, GameEventInfo info)
    {
        var victim = @event.Userid;
        var attacker = @event.Attacker;
        if (victim is not { IsValid: true } || attacker is not { IsValid: true } || attacker.Slot == victim.Slot)
        {
            return HookResult.Continue;
        }
        // A tényleges sebzés: legfeljebb annyi, amennyi élete még volt (egy 448-as AWP-lövés is csak 100-at ér).
        var before = _health.TryGetValue(victim.Slot, out var known) ? known : Math.Max(@event.Health + @event.DmgHealth, 0);
        var dealt = Math.Clamp(Math.Min(@event.DmgHealth, before), 0, 100);
        _health[victim.Slot] = Math.Max(@event.Health, 0);
        var key = (attacker.Slot, victim.Slot);
        if (!_damage.TryGetValue(key, out var tally)) _damage[key] = tally = new DamageTally();
        tally.Hits += 1;
        tally.Damage += dealt;
        return HookResult.Continue;
    }

    private HookResult OnDamageDeath(EventPlayerDeath @event, GameEventInfo info)
    {
        var victim = @event.Userid;
        var killer = @event.Attacker;
        if (victim is not { IsValid: true, IsBot: false, IsHLTV: false } || killer is not { IsValid: true }
            || killer.Slot == victim.Slot)
        {
            return HookResult.Continue;
        }
        var given = _damage.GetValueOrDefault((victim.Slot, killer.Slot)) ?? new DamageTally();
        var taken = _damage.GetValueOrDefault((killer.Slot, victim.Slot)) ?? new DamageTally();
        var killerHealth = killer.PlayerPawn.Value is { IsValid: true } pawn ? Math.Max(pawn.Health, 0) : 0;
        var killerName = killer.PlayerName;
        var victimSlot = victim.Slot;
        // A következő képkockán: a CS2 saját halál-üzenetei után jelenjen meg.
        Server.NextFrame(() =>
        {
            var target = Utilities.GetPlayerFromSlot(victimSlot);
            if (target is not { IsValid: true }) return;
            target.PrintToChat(Msg("cs2hun.damage_report", killerName, killerHealth, given.Hits, given.Damage, taken.Hits, taken.Damage));
        });
        return HookResult.Continue;
    }
}

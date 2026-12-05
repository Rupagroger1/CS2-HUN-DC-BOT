// Pisztolykörben az első fejlövés nem öl (HeadshotRule.cs; 2026-12-05, a tulajdonos: „A pisztoly körökben ne legyen, hogy
// egy fejlövésben meghaljanak az emberek”).
//
// 1. A találat előtt (OnArenaDamage → GuardHeadshot): ha a kör ilyen, a találat fejlövés, és az ellenfél ebben a párbajban
//    még nem találta el az áldozatot, az áldozat életereje a találat idejére HeadshotRule.Buffer-rel nő.
// 2. A játék a teljes sebzést levonja (fejlövés-szorzó, sisak: ahogy a játék számolja), de az áldozat nem hal meg.
// 3. A player_hurt esemény (még a kiküldése előtt) és a találat után az életerő is a valódi érték lesz: a sebzés levonva, de
//    legalább 1 HP. Így a sebzésjelentés (DamageReport.cs) és a játékosok is a valódi számot látják.
// Ha a találat után a játék valamiért nem jelez (más plugin megállította a sebzést), a következő képkockán ugyanez
// történik, így a megemelt életerő sosem marad meg.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // Az áldozat (ArenaId) → az életereje a találat előtt és a támadó; csak a találat idejére (ugyanazon a képkockán).
    private readonly Dictionary<ulong, (int Before, ulong Attacker)> _headshotGuard = new();
    private long _headshotLoggedAt;
    private int _headshotSaves;

    private void LoadPistolHeadshot()
    {
        RegisterListener<Listeners.OnPlayerTakeDamagePost>(OnHeadshotGuardPost);
        // Előtte, hogy a játékosokhoz és a többi figyelőhöz (DamageReport.cs, DuelWatch.cs) már a valódi szám menjen.
        RegisterEventHandler<EventPlayerHurt>(OnHeadshotGuardHurt, HookMode.Pre);
    }

    // OnArenaDamage hívja, ha a találat a párbaj ellenfelétől jön (és sebezhet).
    private void GuardHeadshot(CCSPlayerPawn victimPawn, ulong victimId, ulong attackerId, ArenaDuel duel, CTakeDamageInfo info)
    {
        if (duel.Round.HeadshotOneShot || _headshotGuard.ContainsKey(victimId)) return;
        // Csak lövés: a késszúrás (a fejre is) nem fejlövés.
        var shot = (info.BitsDamageType & (DamageTypes_t.DMG_SLASH | DamageTypes_t.DMG_CLUB)) == 0;
        var before = victimPawn.Health;
        if (!HeadshotRule.Protects(duel.Round.HeadshotOneShot, shot && info.GetHitGroup() == HitGroup_t.HITGROUP_HEAD, duel.Hurt.Contains(victimId), before)) return;
        _headshotGuard[victimId] = (before, attackerId);
        victimPawn.Health = before + HeadshotRule.Buffer;
        // Biztonsági háló: ha a találat utáni jelzés elmarad, a következő képkockán áll vissza (a játékos testét újra
        // megkeresve, hogy egy közben eltűnt testhez ne nyúljon).
        Server.NextFrame(() => ArenaSafely(() =>
        {
            if (_headshotGuard.ContainsKey(victimId) && ArenaPlayer(victimId)?.PlayerPawn.Value is { IsValid: true } pawn) FinishHeadshotGuard(victimId, pawn);
            else _headshotGuard.Remove(victimId);
        }));
    }

    private void OnHeadshotGuardPost(CCSPlayerPawn victimPawn, CTakeDamageInfo info, CTakeDamageResult result)
    {
        if (_headshotGuard.Count == 0) return;
        ArenaSafely(() =>
        {
            if (victimPawn.IsValid && victimPawn.OriginalController.Value is { IsValid: true } victim) FinishHeadshotGuard(ArenaId(victim), victimPawn);
        });
    }

    private HookResult OnHeadshotGuardHurt(EventPlayerHurt @event, GameEventInfo info)
    {
        if (_headshotGuard.Count == 0) return HookResult.Continue;
        ArenaSafely(() =>
        {
            if (@event.Userid is not { IsValid: true } victim || !_headshotGuard.TryGetValue(ArenaId(victim), out var guard)) return;
            var after = HeadshotRule.After(guard.Before, HeadshotRule.Damage(guard.Before, @event.Health));
            @event.Health = after;
            @event.DmgHealth = guard.Before - after;
        });
        return HookResult.Continue;
    }

    private void FinishHeadshotGuard(ulong victimId, CCSPlayerPawn pawn)
    {
        if (!_headshotGuard.Remove(victimId, out var guard) || !pawn.IsValid) return;
        var damage = HeadshotRule.Damage(guard.Before, pawn.Health);
        var after = HeadshotRule.After(guard.Before, damage);
        pawn.Health = after;
        Utilities.SetStateChanged(pawn, "CBaseEntity", "m_iHealth");
        var saved = HeadshotRule.Saved(guard.Before, damage);
        var victim = ArenaPlayer(victimId);
        var attacker = ArenaPlayer(guard.Attacker);
        if (saved)
        {
            _headshotSaves += 1;
            if (victim is { IsValid: true, IsBot: false }) victim.PrintToChat(Msg("cs2hun.arena_headshot_saved_victim", attacker?.PlayerName ?? "?", after));
            if (attacker is { IsValid: true, IsBot: false }) attacker.PrintToChat(Msg("cs2hun.arena_headshot_saved_attacker", victim?.PlayerName ?? "?", after));
        }
        // A naplóba percenként legfeljebb egyszer (a sebzésből látszik, számol-e a játék a sisakkal: USP-S kb. 70, Glock kb. 56).
        var now = NowMs;
        if (now - _headshotLoggedAt < 60_000) return;
        _headshotLoggedAt = now;
        Logger.LogInformation("CS2HUN: aréna: pisztolykör, első fejlövés: {Attacker} → {Victim}, {Damage} sebzés, {After} HP maradt{Saved}.",
            attacker?.PlayerName ?? "?", victim?.PlayerName ?? "?", damage, after, saved ? " (enélkül meghalt volna)" : "");
    }
}

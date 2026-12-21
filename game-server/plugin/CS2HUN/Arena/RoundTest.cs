// A dupla fegyverelővétel A/K próbája (2026-12-21, a tulajdonos: „Készítsd el a próbát”; docs/ujraepites.md). CSAK PRÓBAÜZEMBEN
// fut: ha a test-mode csak-sajat jelölője (plugins/disabled/cs2hun-proba.txt) ott van. Élesben a _drawTest null, és az aréna
// útja egy lépésben sem változik.
//
// A tulajdonos megfigyelése: az xplay.gg 1v1 arénáján, ahol körök között osztják az ellenfeleket, nincs dupla. A nyílt
// forrású, ugyanígy működő K4-Arenas kódja szerint a fegyverosztás ott is ugyanaz (RemoveWeapons, GiveNamedItem a születés
// képkockájában); ami más: nem a plugin éleszti újra a játékost kör közben, hanem a CS2 az új kör elején. A próba ezt az
// egy különbséget méri (a módok leírása: DrawTest.cs).
//
// A „K” (és az „F”) párbaj útja:
//   1. ölés → EndDuel → TryRoundRestart: a következő világfrissítésben TerminateRound(RespawnDelaySeconds). Nem az ölés
//      eseményében: a „Round_End” naplósor így biztosan az ölés sora után jön (a bot a körön kívüli ölést nem számolja);
//   2. round_prestart → párosítás, csapat, kezdőpont (StartDuel, Place), újraélesztés nélkül;
//   3. a CS2 mindenkit újraéleszt → player_spawn → Equip rögtön, az esemény alatt (OnArenaSpawn);
//   4. round_start → a kész párbajok maradnak (OnArenaRoundStart), és ellenőrzés: mindenki a helyén van-e, van-e fegyvere.
// Csak akkor körös, ha más párbaj nem fut (a kör újraindítása mindenkit újraéleszt). Ha a kör nem indul újra, a két játékos a
// megszokott módon folytatja.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Entities.Constants;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;
using Vector = CounterStrikeSharp.API.Modules.Utils.Vector;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // A kör lezárása után legfeljebb ennyivel később kell megjönnie az új körnek; utána a megszokott módon megy tovább.
    private const float RoundRestartGraceSeconds = 1.5f;
    // Ennyi idő után nézzük meg az új kör párbajozóit (a játékos ennyi idő alatt ~60 egységet tud futni).
    private const float RoundCheckAfterSeconds = 0.25f;
    private const float RoundCheckDistance = 200f;

    // Null: nincs próbaüzem.
    private DrawTest? _drawTest;

    private sealed record PendingRound(ulong[] Ids, DrawMode Mode);

    // A lezárt kör, amelyiknek az új köre még nem jött meg: addig nem indul új párbaj (PairWaiting).
    private PendingRound? _pendingRound;
    // Az éppen futó párosítás módja; az új kör elején (K, F) a Place nem éleszt újra, a CS2 fog.
    private DrawMode _placeMode = DrawMode.A;
    // A round_prestart már előkészítette a párbajokat: a round_start ne kezdje elölről. Mikor volt (NowMs), 0 = nem volt.
    private long _roundPreparedAt;
    private long _roundStartedAt;

    // Kiosztásonként: élve volt-e a párbaj előtt, oldalt váltott-e, és mikor ért véget az előző párbaja.
    private readonly Dictionary<ulong, (bool Alive, bool Switched)> _testBefore = new();
    private readonly Dictionary<ulong, long> _testEndedAt = new();
    private readonly HashSet<ulong> _testTold = new();

    private void LoadRoundTest()
    {
        var marker = Path.GetFullPath(Path.Combine(ModuleDirectory, "..", "disabled", "cs2hun-proba.txt"));
        if (!File.Exists(marker)) return;
        _drawTest = new DrawTest(Random.Shared);
        AddCommand("css_dupla", "Próba: most kétszer jött elő a fegyver", OnDoubleDrawCommand);
        RegisterEventHandler<EventRoundPrestart>((_, _) => { ArenaSafely(OnTestRoundPrestart); return HookResult.Continue; }, HookMode.Pre);
        Logger.LogInformation("CS2HUN: próba: a dupla fegyverelővétel próbája bekapcsolva (A = mostani, K = körös); jelzés: !dupla vagy css_dupla.");
    }

    private void ResetRoundTest()
    {
        _pendingRound = null;
        _placeMode = DrawMode.A;
        _roundPreparedAt = 0;
        _testBefore.Clear();
        _testEndedAt.Clear();
        _testTold.Clear();
    }

    // Egy ölés utáni párbajvég: körösen folytatódik-e. Igaz: a két játékost az új kör párosítja, az EndDuel nem ütemez.
    private bool TryRoundRestart(ulong[] ids, float delay)
    {
        if (_drawTest is not { } test || _pendingRound != null || _mapEnding || _mapVoteSince > 0) return false;
        // A kör újraindítása mindenkit újraéleszt: más futó párbajt nem szakíthat félbe.
        if (_duelOf.Values.Any(d => !d.Over)) return false;
        var mode = test.NextMode();
        if (mode == DrawMode.A) return false;
        var pending = new PendingRound(ids, mode);
        _pendingRound = pending;
        Server.NextWorldUpdate(() => ArenaSafely(() =>
        {
            if (!ReferenceEquals(_pendingRound, pending)) return;
            // Csak az új kör kezdetén számít; a következő körös párbaj és a pálya eleji cfg újra beállítja.
            Server.ExecuteCommand($"mp_freezetime {(mode == DrawMode.F ? 1 : 0)}");
            var rules = Utilities.FindAllEntitiesByDesignerName<CCSGameRulesProxy>("cs_gamerules").FirstOrDefault()?.GameRules;
            if (rules == null) CancelRoundRestart(pending);
            else rules.TerminateRound(delay, RoundEndReason.RoundDraw);
        }));
        AfterThisMap(delay + RoundRestartGraceSeconds, () => ArenaSafely(() => CancelRoundRestart(pending)));
        return true;
    }

    private void CancelRoundRestart(PendingRound pending)
    {
        if (!ReferenceEquals(_pendingRound, pending)) return;
        _pendingRound = null;
        Logger.LogWarning("CS2HUN: próba: a kör nem indult újra, a két játékos a megszokott módon folytatja.");
        foreach (var id in pending.Ids)
        {
            _returning.Remove(id);
            if (ArenaPlayer(id) is { } player) JoinArena(player);
            else LeaveArena(id);
        }
    }

    // Az új kör eleje, a CS2 újraélesztése előtt: a párosítás és a helyek most dőlnek el.
    private void OnTestRoundPrestart()
    {
        _roundStartedAt = NowMs;
        if (_pendingRound is not { } pending) return;
        _pendingRound = null;
        _roundPreparedAt = NowMs;
        foreach (var id in pending.Ids) _returning.Remove(id);
        _placeMode = pending.Mode;
        try
        {
            foreach (var player in ArenaPlayers()) JoinArena(player);
            PairWaiting(NowMs);
        }
        finally
        {
            _placeMode = DrawMode.A;
        }
    }

    // A round_start: igaz, ha a körös mód készítette elő (az OnArenaRoundStart ekkor nem törli a párbajokat).
    private bool RoundPrepared()
    {
        if (_roundPreparedAt == 0) return false;
        var fresh = NowMs - _roundPreparedAt < 2000;
        _roundPreparedAt = 0;
        if (fresh) AfterThisMap(RoundCheckAfterSeconds, () => ArenaSafely(CheckRoundDuels));
        return fresh;
    }

    // Az új kör párbajozói a helyükön vannak-e, élnek-e, és van-e fegyverük; ha nem, most pótoljuk, és a kiosztás nem számít
    // bele a próbába.
    private void CheckRoundDuels()
    {
        foreach (var duel in _duelOf.Values.Distinct().Where(d => d.ByRound && !d.Over).ToList())
        {
            foreach (var id in new[] { duel.A, duel.B })
            {
                if (ArenaPlayer(id) is not { } player) continue;
                string? problem = null;
                if (!player.PawnIsAlive)
                {
                    // A CS2 nem élesztette újra: a párbaj döntetlenül véget ér, és a két játékos a megszokott módon kap újat.
                    problem = "nem éledt újra";
                    EndDuel(duel, winner: null, requeueDelay: 0);
                }
                else if (_placeOnSpawn.ContainsKey(id))
                {
                    problem = "nem került a helyére";
                    duel.Repaired = true;
                    Equip(player);
                }
                else if (player.PlayerPawn.Value is { IsValid: true } pawn)
                {
                    if (pawn.WeaponServices is not { } services || !services.MyWeapons.Any(w => w.IsValid))
                    {
                        problem = "nem kapott fegyvert";
                        foreach (var weapon in ArenaRules.GiveOrder(duel.Loadout.Primary, duel.Loadout.Secondary, duel.Loadout.Knife)) player.GiveNamedItem(weapon);
                    }
                    if (_duelTarget.TryGetValue(id, out var spot) && pawn.AbsOrigin is { } at
                        && MathF.Sqrt((at.X - spot.X) * (at.X - spot.X) + (at.Y - spot.Y) * (at.Y - spot.Y)) > RoundCheckDistance)
                    {
                        problem = problem == null ? "nem a helyén volt" : $"{problem}, nem a helyén volt";
                        pawn.Teleport(new Vector(spot.X, spot.Y, spot.Z), new QAngle(0, spot.Yaw, 0), new Vector(0, 0, 0));
                    }
                }
                if (problem == null) continue;
                foreach (var give in duel.TestGives.Values) give.Counts = false;
                Logger.LogWarning("CS2HUN: próba: a körös párbajban a(z) {Slot}. játékos {Problem}; javítva, ez a párbaj nem számít.", player.Slot, problem);
                if (duel.Over) break;
            }
        }
    }

    // A Place hívja, mielőtt a csapat és az újraéledés változtatna.
    private void NoteTestBefore(CCSPlayerController player, CsTeam team)
    {
        if (_drawTest != null) _testBefore[ArenaId(player)] = (player.PawnIsAlive, player.Team != team);
    }

    private void NoteTestEnd(IEnumerable<ulong> ids)
    {
        if (_drawTest == null) return;
        foreach (var id in ids) _testEndedAt[id] = NowMs;
    }

    // A GiveLoadout hívja, amikor a fegyverek megjöttek: egy sor a naplóba (név és azonosító nélkül: a repó nyilvános).
    private void NoteTestGive(CCSPlayerController player, ArenaDuel duel)
    {
        if (_drawTest is not { } test || player.IsBot) return;
        var id = ArenaId(player);
        var now = NowMs;
        var (alive, switched) = _testBefore.GetValueOrDefault(id);
        var give = test.Note(id, duel.Mode, alive, now);
        duel.TestGives[id] = give;
        // A megszokott mód egy körindulás után (pályaindulás, elmaradt körös párosítás) nem tiszta eset: ott a CS2 is
        // újraélesztett, és a plugin is.
        if (duel.Repaired || (!duel.ByRound && now - _roundStartedAt < 1500)) give.Counts = false;
        var gap = _testEndedAt.Remove(id, out var ended) ? $"{(now - ended) / 1000.0:0.00} mp" : "–";
        Logger.LogInformation("CS2HUN: próba: {Number}. kiosztás: {Mode}, {Slot}. játékos, {Alive}, oldalváltás: {Switched}, {Weapon}, ping {Ping} ms, az előző párbaj után {Gap}{Skipped}.",
            give.Number, duel.Mode, player.Slot, alive ? "győztesként" : "halál után", switched ? "igen" : "nem",
            ArenaLoadouts.WeaponName(duel.Loadout) is { Length: > 0 } name ? name : duel.Round.Name, Math.Min(player.Ping, 999u), gap,
            give.Counts ? "" : " (nem számít)");
        if (give.Number % 10 == 0) LogTestSummary(test);
        if (_testTold.Add(id))
        {
            player.PrintToChat($" {Prefix} Próba megy: ha a fegyver kétszer jön elő, írd be: !dupla");
            player.PrintToChat($" {Prefix} Gombra is teheted (konzolba): bind F6 css_dupla");
        }
    }

    private void LogTestSummary(DrawTest test) => Logger.LogInformation("CS2HUN: próba: állás: {Summary}", test.Summary());

    private void OnDoubleDrawCommand(CCSPlayerController? player, CommandInfo info)
    {
        if (player is not { IsValid: true, IsBot: false } || _drawTest is not { } test) return;
        ArenaSafely(() =>
        {
            var now = NowMs;
            var (result, give) = test.Flag(ArenaId(player), now);
            player.PrintToChat($" {Prefix} " + result switch
            {
                TestFlag.Counted => "Feljegyezve, köszönjük!",
                TestFlag.Already => "Ezt a párbajt már jelezted.",
                _ => "Most nincs párbaj, amire vonatkozna.",
            });
            if (result != TestFlag.Counted || give == null) return;
            Logger.LogInformation("CS2HUN: próba: DUPLA a {Number}. kiosztásnál: {Mode}, {Slot}. játékos, {Alive}, {Ms} ms-mal utána jelezve{Skipped}.",
                give.Number, give.Mode, player.Slot, give.WasAlive ? "győztesként" : "halál után", now - give.At,
                give.Counts ? "" : " (nem számít)");
            LogTestSummary(test);
        });
    }
}

// A dupla fegyverelővétel próbája (2026-12-21, a tulajdonos: „Készítsd el a próbát”; docs/ujraepites.md). CSAK PRÓBAÜZEMBEN
// fut: ha a test-mode csak-sajat jelölője (plugins/disabled/cs2hun-proba.txt) ott van. Élesben a _drawTest null, minden
// párbaj módja A, és az aréna útja egy lépésben sem változik.
//
// A tulajdonos megfigyelése: az xplay.gg 1v1 arénáján, ahol körök között osztják az ellenfeleket, nincs dupla. Az első menet
// (A és K) ezt megerősítette; a második azt keresi, az új kör melyik része számít (a módok leírása: DrawTest.cs).
//
// A „K” párbaj útja:
//   1. ölés → EndDuel → TryRoundRestart: a következő világfrissítésben TerminateRound(RespawnDelaySeconds). Nem az ölés
//      eseményében: a „Round_End” naplósor így biztosan az ölés sora után jön (a bot a körön kívüli ölést nem számolja);
//   2. round_prestart → párosítás, csapat, kezdőpont (StartDuel, Place), újraélesztés nélkül;
//   3. a CS2 mindenkit újraéleszt → player_spawn → Equip rögtön, az esemény alatt (OnArenaSpawn);
//   4. round_start → a kész párbajok maradnak (OnArenaRoundStart), és ellenőrzés: mindenki a helyén van-e, van-e fegyvere.
// Csak akkor körös, ha más párbaj nem fut (a kör újraindítása mindenkit újraéleszt). Ha a kör nem indul újra, a két játékos a
// megszokott módon folytatja. A többi mód kör közben, azonnal párosít, mint az éles.
//
// Mérés: minden kiosztásnál, hogy a képkocka melyik pontján történt, és a kézben lévő fegyver elővételi állapota a kiosztáskor
// és utána MeasureTicks képkockán át (csak a változások): így az A és a duplamentes módok a szerver felől is összevethetők.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Entities.Constants;
using CounterStrikeSharp.API.Modules.Memory;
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

    private sealed record PendingRound(ulong[] Ids);

    // A lezárt kör, amelyiknek az új köre még nem jött meg: addig nem indul új párbaj (PairWaiting).
    private PendingRound? _pendingRound;
    // Az éppen futó párosítás az új kör elején van (K): a Place nem éleszt újra, a CS2 fog.
    private bool _placeByRound;
    // A round_prestart már előkészítette a párbajokat: a round_start ne kezdje elölről. Mikor volt (NowMs), 0 = nem volt.
    private long _roundPreparedAt;
    private long _roundStartedAt;

    // Kiosztásonként: élve volt-e a párbaj előtt, oldalt váltott-e, és mikor ért véget az előző párbaja.
    private readonly Dictionary<ulong, (bool Alive, bool Switched)> _testBefore = new();
    private readonly Dictionary<ulong, long> _testEndedAt = new();
    private readonly HashSet<ulong> _testTold = new();

    // A képkocka elejére (OnServerPreEntityThink) váró helyére tevések (P, M).
    private readonly List<(ArenaDuel Duel, Action Place, long At)> _frameStart = new();
    // A képkocka melyik pontján járunk (a méréshez).
    private string _framePhase = "képkocka után";

    private const int MeasureTicks = 20;

    private sealed class GiveMeasure
    {
        public required CCSPlayerController Player { get; init; }
        public required DrawTest.Give Give { get; init; }
        public required string Phase { get; init; }
        public required int Tick { get; init; }
        public required float Time { get; init; }
        public string Last { get; set; } = "";
        public List<string> Parts { get; } = new();
    }

    private readonly List<GiveMeasure> _measures = new();

    private void LoadRoundTest()
    {
        var marker = Path.GetFullPath(Path.Combine(ModuleDirectory, "..", "disabled", "cs2hun-proba.txt"));
        if (!File.Exists(marker)) return;
        _drawTest = new DrawTest(Random.Shared);
        AddCommand("css_dupla", "Próba: most kétszer jött elő a fegyver", OnDoubleDrawCommand);
        RegisterEventHandler<EventRoundPrestart>((_, _) => { ArenaSafely(OnTestRoundPrestart); return HookResult.Continue; }, HookMode.Pre);
        RegisterListener<Listeners.OnServerPreEntityThink>(() =>
        {
            _framePhase = "képkocka eleje";
            if (_frameStart.Count > 0) ArenaSafely(() => RunFrameStart(late: false));
            _framePhase = "játék lépése";
        });
        RegisterListener<Listeners.OnServerPostEntityThink>(() => _framePhase = "entitások után");
        RegisterListener<Listeners.OnTick>(() =>
        {
            _framePhase = "képkocka után";
            // Ha a képkocka eleje nem jönne meg, a párbaj akkor sem marad el (de nem számít).
            if (_frameStart.Count > 0 && NowMs - _frameStart[0].At > 200) ArenaSafely(() => RunFrameStart(late: true));
            if (_measures.Count > 0) ArenaSafely(MeasureTick);
        });
        Logger.LogInformation("CS2HUN: próba: a dupla fegyverelővétel próbája bekapcsolva (2. menet: A = mostani, P = képkocka eleje, E = kör eleji esemény, N = fegyver a születés alatt, M = P+E+N, K = körös); jelzés: !dupla vagy css_dupla.");
    }

    private void ResetRoundTest()
    {
        _pendingRound = null;
        _placeByRound = false;
        _frameStart.Clear();
        _measures.Clear();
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
        if (!test.TakeRound()) return false;
        var pending = new PendingRound(ids);
        _pendingRound = pending;
        Server.NextWorldUpdate(() => ArenaSafely(() =>
        {
            if (!ReferenceEquals(_pendingRound, pending)) return;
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
        _placeByRound = true;
        try
        {
            foreach (var player in ArenaPlayers()) JoinArena(player);
            PairWaiting(NowMs);
        }
        finally
        {
            _placeByRound = false;
        }
    }

    // A round_start: igaz, ha a körös mód készítette elő (az OnArenaRoundStart ekkor nem törli a párbajokat).
    private bool RoundPrepared()
    {
        if (_roundPreparedAt == 0) return false;
        var fresh = NowMs - _roundPreparedAt < 2000;
        _roundPreparedAt = 0;
        if (!fresh) return false;
        foreach (var duel in _duelOf.Values.Distinct().Where(d => d.ByRound && !d.Over)) CheckTestDuelLater(duel);
        return true;
    }

    // Az új párbaj módja: élesben (és két bot között) mindig A.
    private DrawMode TestModeFor(CCSPlayerController a, CCSPlayerController b)
    {
        if (_placeByRound) return DrawMode.K;
        return _drawTest is { } test && !(a.IsBot && b.IsBot) ? test.NextInstant() : DrawMode.A;
    }

    // A StartDuel hívja a két játékos helyére tevése előtt: igaz, ha az a képkocka elejére vár (P, M).
    private bool PlaceAtFrameStart(ArenaDuel duel, Action place)
    {
        if (!DrawTest.AtFrameStart(duel.Mode)) return false;
        _frameStart.Add((duel, place, NowMs));
        return true;
    }

    private void RunFrameStart(bool late)
    {
        var waiting = _frameStart.ToList();
        _frameStart.Clear();
        foreach (var (duel, place, _) in waiting)
        {
            // Közben (egy képkocka alatt) véget érhetett: valaki kilépett vagy nézőnek ment.
            if (duel.Over || !InTeam(ArenaPlayer(duel.A)) || !InTeam(ArenaPlayer(duel.B))) continue;
            if (late) duel.Repaired = true;
            ArenaSafely(place);
        }
    }

    // A StartDuel hívja, amikor mindkét játékos a helyén van, fegyverrel (a K kivételével).
    private void AfterTestPlaced(ArenaDuel duel, CCSPlayerController a, CCSPlayerController b)
    {
        if (duel.Mode == DrawMode.A) return;
        if (DrawTest.RoundEvent(duel.Mode))
        {
            foreach (var player in new[] { a, b })
            {
                if (player is not { IsValid: true, IsBot: false }) continue;
                // Csak ennek a játékosnak a gépe kapja: a szerver, a napló és a többiek szerint nincs új kör.
                var start = new EventRoundStart(true) { Timelimit = 3600, Fraglimit = 0, Objective = "" };
                start.FireEventToClient(player);
                start.Free();
            }
        }
        CheckTestDuelLater(duel);
    }

    // Az újraélesztés a mód szerint: élesben a CounterStrikeSharp Respawn-ja (SetPawn, majd a játék újraélesztése); az N-nél az
    // élve maradt győztesnél a SetPawn kimarad (a teste már hozzá tartozik). A halottnál kell: ő a megfigyelő testéből jön.
    private static void RespawnFor(CCSPlayerController player, ArenaDuel duel)
    {
        if (DrawTest.InSpawn(duel.Mode) && player.PawnIsAlive)
        {
            VirtualFunction.CreateVoid<IntPtr>(player.Handle, GameData.GetOffset("CCSPlayerController_Respawn"))(player.Handle);
        }
        else player.Respawn();
    }

    private void CheckTestDuelLater(ArenaDuel duel) => AfterThisMap(RoundCheckAfterSeconds, () => ArenaSafely(() => CheckTestDuel(duel)));

    // A próba párbajozói (az A kivételével) a helyükön vannak-e, élnek-e, és van-e fegyverük; ha nem, most pótoljuk, és a párbaj
    // nem számít bele a próbába.
    private void CheckTestDuel(ArenaDuel duel)
    {
        foreach (var id in new[] { duel.A, duel.B })
        {
            if (duel.Over) return;
            if (ArenaPlayer(id) is not { } player) continue;
            string? problem = null;
            if (!player.PawnIsAlive)
            {
                // Nem éledt újra: a párbaj döntetlenül véget ér, és a két játékos a megszokott módon kap újat.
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
            Logger.LogWarning("CS2HUN: próba: {Mode} párbajban a(z) {Slot}. játékos {Problem}; javítva, ez a párbaj nem számít.", duel.Mode.ToString(), player.Slot, problem);
        }
    }

    // --- Mérés ---------------------------------------------------------------------------------------------------------
    private void MeasureTick()
    {
        foreach (var measure in _measures.ToList())
        {
            var age = Server.TickCount - measure.Tick;
            if (measure.Player is { IsValid: true, PawnIsAlive: true } && age <= MeasureTicks && Sample(measure, $"+{age}")) continue;
            _measures.Remove(measure);
            Logger.LogInformation("CS2HUN: próba: mérés {Number} ({Mode}, {Phase}): {Parts}",
                measure.Give.Number, measure.Give.Mode.ToString(), measure.Phase, string.Join(" | ", measure.Parts));
        }
    }

    // A kézben lévő fegyver és a játékos állapota egy sorban, a kiosztás képkockájához és idejéhez képest; csak ha változott.
    //   elő: az elővételi állapot, az időbélyege (ms) és tickje; lő: mikortól lőhet (tick); köv: a játékos következő lehetséges
    //   lövése (ms); óra: a játékos órája (tick); szül: a test születési jelzői és a születések száma.
    private static bool Sample(GiveMeasure measure, string label)
    {
        try
        {
            if (measure.Player.PlayerPawn.Value is not { IsValid: true, WeaponServices: { } services } pawn) return false;
            string Ms(float time) => time <= 0 ? "0" : ((time - measure.Time) * 1000).ToString("0", System.Globalization.CultureInfo.InvariantCulture);
            string Tick(int tick) => tick <= 0 ? "0" : (tick - measure.Tick).ToString();
            var hand = "üres kéz";
            if (services.ActiveWeapon.Value is { IsValid: true } active)
            {
                var gun = active.As<CCSWeaponBase>();
                var state = gun.WeaponGameplayAnimState.ToString().Replace("WPN_ANIMSTATE_", "");
                hand = $"{active.DesignerName.Replace("weapon_", "")} elő {state}@{Ms(gun.WeaponGameplayAnimStateTimestamp)}/{Tick(gun.DeployTick)} lő {Tick(gun.NextPrimaryAttackTick)}";
            }
            var next = services.As<CCSPlayer_WeaponServices>().NextAttack;
            var text = $"{hand} köv {Ms(next)} szül {(pawn.IsSpawning ? 1 : 0)}{(pawn.Respawning ? 1 : 0)}/{pawn.NumSpawns}";
            if (text == measure.Last) return true;
            measure.Last = text;
            measure.Parts.Add($"{label} {text} óra {Tick((int)measure.Player.TickBase)}");
            return true;
        }
        catch (Exception)
        {
            return false;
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
        // A kör közben induló módok egy körindulás után (pályaindulás, elmaradt körös párosítás) nem tiszta esetek: ott a CS2
        // is újraélesztett, és a plugin is.
        if (duel.Repaired || (!duel.ByRound && now - _roundStartedAt < 1500)) give.Counts = false;
        var gap = _testEndedAt.Remove(id, out var ended) ? $"{(now - ended) / 1000.0:0.00} mp" : "–";
        Logger.LogInformation("CS2HUN: próba: {Number}. kiosztás: {Mode}, {Slot}. játékos, {Alive}, oldalváltás: {Switched}, {Weapon}, ping {Ping} ms, az előző párbaj után {Gap}{Skipped}.",
            give.Number, duel.Mode.ToString(), player.Slot, alive ? "győztesként" : "halál után", switched ? "igen" : "nem",
            ArenaLoadouts.WeaponName(duel.Loadout) is { Length: > 0 } name ? name : duel.Round.Name, Math.Min(player.Ping, 999u), gap,
            give.Counts ? "" : " (nem számít)");
        if (give.Number % 10 == 0) LogTestSummary(test);
        var measure = new GiveMeasure { Player = player, Give = give, Phase = _framePhase, Tick = Server.TickCount, Time = Server.CurrentTime };
        if (Sample(measure, "kiosztás")) _measures.Add(measure);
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
            var before = test.Active();
            var (result, give) = test.Flag(ArenaId(player), now);
            player.PrintToChat($" {Prefix} " + result switch
            {
                TestFlag.Counted => "Feljegyezve, köszönjük!",
                TestFlag.Already => "Ezt a párbajt már jelezted.",
                _ => "Most nincs párbaj, amire vonatkozna.",
            });
            if (result != TestFlag.Counted || give == null) return;
            Logger.LogInformation("CS2HUN: próba: DUPLA a {Number}. kiosztásnál: {Mode}, {Slot}. játékos, {Alive}, {Ms} ms-mal utána jelezve{Skipped}.",
                give.Number, give.Mode.ToString(), player.Slot, give.WasAlive ? "győztesként" : "halál után", now - give.At,
                give.Counts ? "" : " (nem számít)");
            LogTestSummary(test);
            if (!before.SequenceEqual(test.Active())) Logger.LogInformation("CS2HUN: próba: kiesés után versenyben: {Modes}.", string.Join(", ", test.Active()));
        });
    }
}

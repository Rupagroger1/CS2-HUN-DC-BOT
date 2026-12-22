// A dupla fegyverelővétel próbája az éles szerveren (2026-12-21/22; docs/ujraepites.md, a módok leírása: DrawTest.cs).
//
// A próba megtalálta: a kezdés a képkocka elején (P) dupla nélkül ment, ezért 2026-12-22 óta ez az éles út (FrameStart.cs).
// A !proba (root admin) az összehasonlításhoz maradt; csak annak a párbajaira hat, aki bekapcsolta. Kilépés és pályaváltás
// után folytatódik, újabb !proba-ra vége.
//
//   !proba a        – a játékos minden párbaja a régi módon (2026-12-22-ig ez volt az éles). A végén elég tudni, kb. hány
//                     dupla volt;
//   !proba p|e|n|m  – ugyanígy, a megadott módon;
//   !proba vegyes   – a módok véletlen sorrendben (DrawTest.cs), és minden duplát jelezni kell: egérgörgő-kattintás (a CS2
//                     alapból oda teszi a jelölést, player_ping), !dupla, vagy bind F6 css_dupla. A számlálás csak egy
//                     próbakattintás után indul.
//
// Mérés: a próbázó minden kiosztásánál, hogy a képkocka melyik pontján történt, és a kézben lévő fegyver elővételi állapota a
// kiosztáskor és utána MeasureTicks képkockán át (csak a változások).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Admin;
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
    // Ennyi kiosztásonként emlékeztet, hány duplát jelzett.
    private const int TestReminderEvery = 10;

    // Null: a szerver indulása óta senki nem kapcsolta be a próbát.
    private DrawTest? _drawTest;

    private sealed class Tester
    {
        // A végig egyforma mód; null: vegyes.
        public DrawMode? Fixed { get; init; }
        // Vegyes: az első jelzése (próbakattintás) megjött, a jelzés működik, onnan számolunk. Egyforma módnál rögtön.
        public bool Armed { get; set; }
        public int Gives { get; set; }
        public int Flags { get; set; }
        public long LastFlagAt { get; set; }
    }

    private readonly Dictionary<ulong, Tester> _testers = new();
    private long _roundStartedAt;

    // Kiosztásonként: élve volt-e a párbaj előtt, oldalt váltott-e, és mikor ért véget az előző párbaja.
    private readonly Dictionary<ulong, (bool Alive, bool Switched)> _testBefore = new();
    private readonly Dictionary<ulong, long> _testEndedAt = new();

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
        AddCommand("css_dupla", "Próba: most kétszer jött elő a fegyver", (player, _) =>
        {
            if (player is { IsValid: true, IsBot: false }) ArenaSafely(() => FlagDouble(player, fromCommand: true));
        });
    }

    [ConsoleCommand("css_proba", "Próba: a dupla fegyverelővétel keresése a saját párbajaidban (újra beírva vége)")]
    [CommandHelper(usage: "[a|p|e|n|m|vegyes]", whoCanExecute: CommandUsage.CLIENT_ONLY)]
    [RequiresPermissions("@css/root")]
    public void OnDrawTestCommand(CCSPlayerController? player, CommandInfo command)
    {
        if (player is not { IsValid: true, IsBot: false } || !ArenaOn) return;
        ArenaSafely(() =>
        {
            var id = ArenaId(player);
            var word = command.ArgCount > 1 ? command.GetArg(1).Trim().ToLowerInvariant() : "";
            if (_testers.Remove(id, out var tester))
            {
                Logger.LogInformation("CS2HUN: próba: vége a(z) {Slot}. játékosnál ({Mode}): {Gives} kiosztás, {Flags} jelzett dupla.",
                    player.Slot, ModeName(tester), tester.Gives, tester.Flags);
                if (_drawTest is { } test) LogTestSummary(test);
                player.PrintToChat($" {Prefix} Próba vége: {tester.Gives} párbaj. Jegyezd meg, hányszor jött elő kétszer a fegyver!");
                if (word.Length == 0) return;
            }
            DrawMode? mode = null;
            if (word != "vegyes")
            {
                if (word.Length != 1 || !Enum.TryParse<DrawMode>(word, ignoreCase: true, out var chosen) || !Enum.IsDefined(chosen) || char.IsDigit(word[0]))
                {
                    player.PrintToChat($" {Prefix} Összehasonlítás a régi kezdéssel: !proba a (vége: !proba). További módok: p, e, n, m, vegyes.");
                    return;
                }
                mode = chosen;
            }
            _drawTest ??= StartDrawTest();
            var started = _testers[id] = new Tester { Fixed = mode, Armed = mode != null };
            Logger.LogInformation("CS2HUN: próba: bekapcsolva a(z) {Slot}. játékosnál: {Mode}.", player.Slot, ModeName(started));
            if (mode != null)
            {
                player.PrintToChat($" {Prefix} Próba bekapcsolva ({mode}): mostantól minden párbajod így indul. Kattintani nem kell.");
                player.PrintToChat($" {Prefix} Csak figyeld, hányszor jön elő kétszer a fegyver. Vége: !proba");
                return;
            }
            player.PrintToChat($" {Prefix} Próba: kattints most egyet az egérgörgővel, hogy lássuk, működik-e a jelzés.");
            player.PrintToChat($" {Prefix} Ha nem jön válasz, írd be: !dupla");
        });
    }

    // Az első bekapcsoláskor: a figyelők csak innentől futnak.
    private DrawTest StartDrawTest()
    {
        AddCommandListener("player_ping", (player, _) =>
        {
            if (player is not { IsValid: true, IsBot: false } || !_testers.ContainsKey(ArenaId(player))) return HookResult.Continue;
            ArenaSafely(() => FlagDouble(player, fromCommand: false));
            // A jelölés maga nem kell a pályára.
            return HookResult.Handled;
        });
        // Ha a parancs nem érne ide, a játék eseménye még jelzi (a kettő egy kattintásnak számít: FlagDouble).
        RegisterEventHandler<EventPlayerPing>((@event, _) =>
        {
            if (@event.Userid is { IsValid: true, IsBot: false } player) ArenaSafely(() => FlagDouble(player, fromCommand: false));
            return HookResult.Continue;
        });
        RegisterEventHandler<EventRoundStart>((_, _) => { _roundStartedAt = NowMs; return HookResult.Continue; });
        RegisterListener<Listeners.OnServerPostEntityThink>(() => _framePhase = "entitások után");
        RegisterListener<Listeners.OnTick>(() =>
        {
            if (_measures.Count > 0) ArenaSafely(MeasureTick);
        });
        Logger.LogInformation("CS2HUN: próba: a dupla fegyverelővétel próbája elindult (A = régi, P = képkocka eleje, az éles, E = kör eleji esemény, N = az új kör értékei, M = P+E+N).");
        return new DrawTest(Random.Shared);
    }

    private static string ModeName(Tester tester) => tester.Fixed?.ToString() ?? "vegyes";

    // Új pálya: aki próbál, folytatja, a félbemaradt részletek nem kellenek.
    private void ResetRoundTest()
    {
        _measures.Clear();
        _testBefore.Clear();
        _testEndedAt.Clear();
    }

    private Tester? TesterOf(CCSPlayerController player) =>
        !player.IsBot && _testers.TryGetValue(ArenaId(player), out var tester) && tester.Armed ? tester : null;

    // Az új párbaj módja: ha egyik játékos sem próbál, mindig P (az éles út).
    private DrawMode TestModeFor(CCSPlayerController a, CCSPlayerController b) =>
        _drawTest is { } test && (TesterOf(a) ?? TesterOf(b)) is { } tester ? tester.Fixed ?? test.Next() : DrawMode.P;

    // A PlaceDuel hívja, amikor mindkét játékos a helyén van: ami az E, az N és az M módnál még kell.
    private void AfterTestPlaced(ArenaDuel duel, CCSPlayerController a, CCSPlayerController b)
    {
        if (DrawTest.RoundValues(duel.Mode))
        {
            foreach (var player in new[] { a, b })
            {
                if (player is not { IsValid: true, PawnIsAlive: true } || player.PlayerPawn.Value is not { IsValid: true, WeaponServices: { } services } pawn) continue;
                // A fegyver saját első lövésének ideje (az elővétel vége) marad: hamarabb így sem lőhet.
                services.As<CCSPlayer_WeaponServices>().NextAttack = 0;
                Utilities.SetStateChanged(pawn, "CBasePlayerPawn", "m_pWeaponServices");
            }
        }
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
    }

    // Az újraélesztés a mód szerint: élesben a CounterStrikeSharp Respawn-ja (SetPawn, majd a játék újraélesztése); az N-nél az
    // élve maradt győztesnél a SetPawn kimarad (a teste már hozzá tartozik). A halottnál kell: ő a megfigyelő testéből jön.
    private static void RespawnFor(CCSPlayerController player, ArenaDuel duel)
    {
        if (DrawTest.RoundValues(duel.Mode) && player.PawnIsAlive)
        {
            VirtualFunction.CreateVoid<IntPtr>(player.Handle, GameData.GetOffset("CCSPlayerController_Respawn"))(player.Handle);
        }
        else player.Respawn();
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
        if (_testers.Count > 0) _testBefore[ArenaId(player)] = (player.PawnIsAlive, player.Team != team);
    }

    private void NoteTestEnd(IEnumerable<ulong> ids)
    {
        if (_testers.Count == 0) return;
        foreach (var id in ids) _testEndedAt[id] = NowMs;
    }

    // A GiveLoadout hívja, amikor a fegyverek megjöttek: egy sor a naplóba (név és azonosító nélkül: a repó nyilvános).
    private void NoteTestGive(CCSPlayerController player, ArenaDuel duel)
    {
        if (_drawTest is not { } test || TesterOf(player) is not { } tester) return;
        var id = ArenaId(player);
        var now = NowMs;
        var (alive, switched) = _testBefore.GetValueOrDefault(id);
        var give = test.Note(id, duel.Mode, alive, now);
        duel.TestGives[id] = give;
        // Nem tiszta eset: javítani kellett; a kesztyű miatt a fegyver nem a születés képkockájában jött; vagy épp új kör
        // indult (pályaindulás), ahol a CS2 is újraélesztett, és a plugin is.
        if (duel.Repaired || duel.LoadoutDelay > 0f || now - _roundStartedAt < 1500) give.Counts = false;
        tester.Gives += 1;
        var gap = _testEndedAt.Remove(id, out var ended) ? $"{(now - ended) / 1000.0:0.00} mp" : "–";
        Logger.LogInformation("CS2HUN: próba: {Number}. kiosztás: {Mode}, {Slot}. játékos, {Alive}, oldalváltás: {Switched}, {Weapon}, ping {Ping} ms, az előző párbaj után {Gap}, a fegyver {Delay} ms-mal a születés után{Skipped}.",
            give.Number, duel.Mode.ToString(), player.Slot, alive ? "győztesként" : "halál után", switched ? "igen" : "nem",
            ArenaLoadouts.WeaponName(duel.Loadout) is { Length: > 0 } name ? name : duel.Round.Name, Math.Min(player.Ping, 999u), gap, (int)(duel.LoadoutDelay * 1000),
            give.Counts ? "" : " (nem számít)");
        if (give.Number % 10 == 0) LogTestSummary(test);
        var measure = new GiveMeasure { Player = player, Give = give, Phase = _framePhase, Tick = Server.TickCount, Time = Server.CurrentTime };
        if (Sample(measure, "kiosztás")) _measures.Add(measure);
        if (tester.Gives % TestReminderEvery == 0)
            player.PrintToChat(tester.Fixed is { } mode
                ? $" {Prefix} Próba ({mode}): eddig {tester.Gives} párbaj. Vége: !proba"
                : $" {Prefix} Próba: {tester.Gives} párbaj, {tester.Flags} jelzett dupla. Minden duplánál kattints a görgővel; vége: !proba");
    }

    private void LogTestSummary(DrawTest test) => Logger.LogInformation("CS2HUN: próba: állás: {Summary}", test.Summary());

    // A játékos jelzett (görgő, !dupla, F6): az első jelzés csak azt mutatja meg, hogy működik.
    private void FlagDouble(CCSPlayerController player, bool fromCommand)
    {
        var id = ArenaId(player);
        if (_drawTest is not { } test || !_testers.TryGetValue(id, out var tester))
        {
            if (fromCommand) player.PrintToChat($" {Prefix} Most nem megy próba.");
            return;
        }
        var now = NowMs;
        // Egy kattintás a parancsként és az eseményként is megjöhet.
        if (now - tester.LastFlagAt < 300) return;
        tester.LastFlagAt = now;
        if (!tester.Armed)
        {
            tester.Armed = true;
            Logger.LogInformation("CS2HUN: próba: a jelzés működik a(z) {Slot}. játékosnál: {How}.", player.Slot, fromCommand ? "parancs" : "görgő");
            player.PrintToChat($" {Prefix} Működik! A következő párbajodtól számolunk: minden duplánál jelezz ugyanígy.");
            return;
        }
        var before = test.Active();
        var (result, give) = test.Flag(id, now);
        if (result == TestFlag.Counted) tester.Flags += 1;
        player.PrintToChat($" {Prefix} " + result switch
        {
            TestFlag.Counted => $"Feljegyezve ({tester.Flags}. dupla).",
            TestFlag.Already => "Ezt a párbajt már jelezted.",
            _ => "Most nincs párbaj, amire vonatkozna.",
        });
        if (result != TestFlag.Counted || give == null) return;
        Logger.LogInformation("CS2HUN: próba: DUPLA a {Number}. kiosztásnál: {Mode}, {Slot}. játékos, {Alive}, {Ms} ms-mal utána jelezve{Skipped}.",
            give.Number, give.Mode.ToString(), player.Slot, give.WasAlive ? "győztesként" : "halál után", now - give.At,
            give.Counts ? "" : " (nem számít)");
        LogTestSummary(test);
        var active = test.Active();
        if (before.SequenceEqual(active)) return;
        Logger.LogInformation("CS2HUN: próba: kiesés után versenyben: {Modes}.", string.Join(", ", active));
        if (active.Count == 1) player.PrintToChat($" {Prefix} Megvan minden adat, a próbát befejezheted: !proba");
    }
}

// A dupla fegyverelővétel próbája az éles szerveren (2026-12-21; docs/ujraepites.md, a módok leírása: DrawTest.cs).
//
// Csak annál fut, aki bekapcsolja: !proba (root admin). A többi játékos egymás elleni párbajai az éles úton mennek (A mód);
// amíg senki nem kapcsolja be, egy figyelő sem fut. Újabb !proba-ra vége; kilépés és pályaváltás után folytatódik.
//
//   !proba          – a játékos minden párbaja a P módon megy. Jelezni nem kell: a végén elég tudni, kb. hány dupla volt;
//   !proba a|e|n|m  – ugyanígy, a megadott módon;
//   !proba vegyes   – a módok véletlen sorrendben (DrawTest.cs), és minden duplát jelezni kell.
//
// Miért így: a tulajdonos kétszer is látott duplát, de játék közben nem jelezte (2026-12-21 és 22), így a vegyes próbából
// semmi nem derült ki. Azt viszont meg tudta mondani, hogy 30 párbajból kb. 3–5 volt az éles úton (2026-12-22): ehhez mérhető
// egy végig egyforma módú próba.
//
// Jelzés: egérgörgő-kattintás (a CS2 alapból oda teszi a jelölést, player_ping), !dupla, vagy bind F6 css_dupla. A vegyes
// próbánál a számlálás csak egy próbakattintás után indul.
//
// Mérés: minden kiosztásnál, hogy a képkocka melyik pontján történt, és a kézben lévő fegyver elővételi állapota a kiosztáskor
// és utána MeasureTicks képkockán át (csak a változások).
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
    // Ennyivel a fegyverek után nézzük meg, rendben van-e minden (a játékos ennyi idő alatt ~60 egységet tud futni).
    private const float TestCheckAfterSeconds = 0.25f;
    private const float TestCheckDistance = 200f;
    private const float RunSpeed = 250f;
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

    // A képkocka elejére (OnServerPreEntityThink) váró helyére tevések és késleltetett fegyverek (P, M).
    private bool _runningFrameStart;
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
        AddCommand("css_dupla", "Próba: most kétszer jött elő a fegyver", (player, _) =>
        {
            if (player is { IsValid: true, IsBot: false }) ArenaSafely(() => FlagDouble(player, fromCommand: true));
        });
    }

    [ConsoleCommand("css_proba", "Próba: a dupla fegyverelővétel keresése a saját párbajaidban (újra beírva vége)")]
    [CommandHelper(usage: "[p|a|e|n|m|vegyes]", whoCanExecute: CommandUsage.CLIENT_ONLY)]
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
            DrawMode? mode = DrawMode.P;
            if (word == "vegyes") mode = null;
            else if (word.Length > 0)
            {
                if (word.Length != 1 || !Enum.TryParse<DrawMode>(word, ignoreCase: true, out var chosen) || !Enum.IsDefined(chosen) || char.IsDigit(word[0]))
                {
                    player.PrintToChat($" {Prefix} Használat: !proba, vagy !proba a / p / e / n / m / vegyes");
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
        Logger.LogInformation("CS2HUN: próba: a dupla fegyverelővétel próbája elindult (A = mostani, P = képkocka eleje, E = kör eleji esemény, N = az új kör értékei, M = P+E+N).");
        return new DrawTest(Random.Shared);
    }

    private static string ModeName(Tester tester) => tester.Fixed?.ToString() ?? "vegyes";

    // Új pálya: aki próbál, folytatja, a félbemaradt részletek nem kellenek.
    private void ResetRoundTest()
    {
        _frameStart.Clear();
        _measures.Clear();
        _testBefore.Clear();
        _testEndedAt.Clear();
    }

    private Tester? TesterOf(CCSPlayerController player) =>
        !player.IsBot && _testers.TryGetValue(ArenaId(player), out var tester) && tester.Armed ? tester : null;

    // Az új párbaj módja: ha egyik játékos sem próbál, mindig A.
    private DrawMode TestModeFor(CCSPlayerController a, CCSPlayerController b) =>
        _drawTest is { } test && (TesterOf(a) ?? TesterOf(b)) is { } tester ? tester.Fixed ?? test.Next() : DrawMode.A;

    // A StartDuel hívja a két játékos helyére tevése előtt: igaz, ha az a képkocka elejére vár (P, M).
    private bool PlaceAtFrameStart(ArenaDuel duel, Action place)
    {
        if (!DrawTest.AtFrameStart(duel.Mode)) return false;
        _frameStart.Add((duel, place, NowMs));
        return true;
    }

    // A GiveLoadout hívja: ha a fegyver a kesztyű miatt később jön (időzítőből, a képkocka után), a P és az M módnál az is a
    // következő képkocka elejére vár. Igaz: majd onnan jön.
    private bool GiveAtFrameStart(ArenaDuel duel, Action give)
    {
        if (_runningFrameStart || !DrawTest.AtFrameStart(duel.Mode)) return false;
        _frameStart.Add((duel, give, NowMs));
        return true;
    }

    private void RunFrameStart(bool late)
    {
        _runningFrameStart = true;
        try
        {
            RunFrameStartQueue(late);
        }
        finally
        {
            _runningFrameStart = false;
        }
    }

    private void RunFrameStartQueue(bool late)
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

    // A PlaceDuel hívja, amikor mindkét játékos a helyén van, fegyverrel.
    private void AfterTestPlaced(ArenaDuel duel, CCSPlayerController a, CCSPlayerController b)
    {
        if (duel.Mode == DrawMode.A) return;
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
        CheckTestDuelLater(duel);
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

    // A fegyverek a kesztyű miatt később is jöhetnek (LoadoutDelay): az ellenőrzés mindig utánuk van.
    private void CheckTestDuelLater(ArenaDuel duel) => AfterThisMap(duel.LoadoutDelay + TestCheckAfterSeconds, () => ArenaSafely(() => CheckTestDuel(duel)));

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
                    && MathF.Sqrt((at.X - spot.X) * (at.X - spot.X) + (at.Y - spot.Y) * (at.Y - spot.Y)) > TestCheckDistance + RunSpeed * duel.LoadoutDelay)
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

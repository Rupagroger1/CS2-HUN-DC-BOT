// Az árnyék: páratlan létszámnál a bot a játékos saját felvett párbaját játssza (2026-12-22, a tulajdonos: „Jöhet az
// árnyék-próba”, a kipróbálás után: „Nem érződött botnak”, „Árnyék mindenkinek”; docs/arnyek-proba.md). A felvételek csak a
// memóriában vannak, a kilépésig; a bot elleni párbaj eddig sem számított az ELO-ba.
//
//   ArenaConfig.ShadowsFrom – ettől az időponttól mindenkinek (a verseny vége után). Előtte csak a root admin próbálhatja.
//   !arnyek        – a játékos ki- és visszakapcsolja a saját árnyékát (kikapcsolva a felvételei törlődnek, és sima bot jön).
//                    ShadowsFrom előtt: a root admin zárt próbája, részletes naplóval.
//   !arnyek rossz  – root admin: az utolsó árnyék-párbaj megjelölése a naplóban (botnak érződött).
//   !arnyek ki / be – root admin: az egész kikapcsolása mindenkinél (a szerver újraindításáig), és vissza.
//   css_arnyekteszt <mp> [botok] – önellenőrzés, csak a szerverkonzolból és csak üres szerveren: az egyik botot felveszi, a
//                    másik az ő árnyéka; a mérést a naplóba írja (0 = vége). 2-nél több bottal az a terhelés mérése is:
//                    mindenkit felvesz, mint élesben.
//
// A felvétel: ShadowRecording.cs, a döntések: ShadowPilot.cs (mindkettő a játéktól függetlenül is kipróbálható); itt csak a
// játékból olvasás és a botba írás van. Ha bármi hibát dob, a párbajt a sima bot játssza tovább; MaxFailures hiba után annál
// a játékosnál, MaxFailuresAll hiba vagy túl sok képkockaidő után mindenkinél magától kikapcsol.
using System.Globalization;
using System.Numerics;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;
using Stopwatch = System.Diagnostics.Stopwatch;
using Vector = CounterStrikeSharp.API.Modules.Utils.Vector;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // Hogyan húzza meg a ravaszt: a bot saját gombjaival, a test gombjaival, vagy a játék botja lő, és mi csak a célzást adjuk.
    private enum ShadowFire
    {
        Bot,
        Buttons,
        Ai,
    }

    private const int MaxFailures = 3;
    private const int MaxFailuresAll = 10;
    // Ennél több idő képkockánként már a játékot lassíthatja: ha a 2 mp-es átlag egymás után SlowWindows-szor ennyi, vége (egy
    // kiugró képkocka, pl. a memória takarítása, még nem baj).
    private const double MaxShadowMs = 1.5;
    private const int SlowWindows = 3;
    // Mindenkinél nem párbajonként írunk a naplóba, hanem ennyi időnként egy összesítőt.
    private const long ShadowTotalsEveryMs = 30 * 60 * 1000;
    // Ennyi pálya felvételei maradnak meg játékosonként.
    private const int ShadowMaps = 3;
    // Ennyi képkockányi eredménytelen ravaszhúzás után a következő lövési mód jön.
    private const int DryFireTicks = 48;

    private ShadowFire _shadowFire = ShadowFire.Bot;

    private sealed class ShadowSession
    {
        public required ulong Id { get; init; }
        public required string Name { get; init; }
        // Zárt próba (root admin, önellenőrzés): minden párbajt felveszünk, és mindegyikről van naplósor.
        public required bool Own { get; init; }
        private readonly List<(string Map, ShadowStore Store)> _maps = new();
        public int Duels { get; set; }
        public int Failures { get; set; }
        public bool ToldFirst { get; set; }
        public bool LastWasShadow { get; set; }
        public string LastDuel { get; set; } = "";
        public IEnumerable<ShadowRecording> All => _maps.SelectMany(m => m.Store.All);

        public ShadowStore Store(string map)
        {
            foreach (var (name, known) in _maps)
            {
                if (name == map) return known;
            }
            if (_maps.Count >= ShadowMaps) _maps.RemoveAt(0);
            var store = new ShadowStore();
            _maps.Add((map, store));
            return store;
        }
    }

    // Egy párbaj, amelyben a bot árnyék.
    private sealed record ShadowPlan(ShadowSession Session, ulong Bot, ShadowRecording Recording);

    private sealed class ShadowTake
    {
        public required ShadowSession Session { get; init; }
        public required ulong Id { get; init; }
        public required ArenaDuel Duel { get; init; }
        public required CCSPlayerController Player { get; init; }
        public required CCSPlayerController Enemy { get; init; }
        public required bool Ct { get; init; }
        public required int Spot { get; init; }
        public ShadowRecorder Recorder { get; } = new();
        public Vector3[] EnemyHeads { get; } = new Vector3[32];
        public int Ticks { get; set; }
        public ShadowGun Gun { get; } = new();
        public int Ladder { get; set; }
    }

    private sealed class ShadowRun
    {
        public required ShadowPlan Plan { get; init; }
        public required ArenaDuel Duel { get; init; }
        public required CCSPlayerController Bot { get; init; }
        public required CCSPlayerController Enemy { get; init; }
        public required ShadowPilot Pilot { get; init; }
        public required ShadowFire Fire { get; set; }
        public ShadowGun Gun { get; } = new();
        public bool Hurt { get; set; }
        public bool Controlled { get; set; }
        public ShadowOrder Last { get; set; }
        public int Dry { get; set; }
        public float Turn { get; set; }
        // Mérések.
        public double ShotTurnSum { get; set; }
        public string LostHow { get; set; } = "";
        public int Shots { get; set; }
        public int Hits { get; set; }
        public int Steered { get; set; }
        public double TurnSum { get; set; }
        public float TurnMax { get; set; }
        public double SpeedOffSum { get; set; }
        public int Jumps { get; set; }
        public int LastInterpolation { get; set; } = -1;
        public float Tilt { get; set; }
        public int KnifeTicks { get; set; }
        // Ennyi képkockáig nem nyomunk mozgásgombot, hogy ne kapaszkodjon vissza a létrára.
        public int OffLadder { get; set; }
    }

    // Több árnyék-párbaj mérése egy sorban.
    private sealed class ShadowTotals
    {
        private readonly HashSet<ulong> _players = new();
        private double _drift, _turn, _shotTurn;
        private float _driftMax, _turnMax, _tilt, _ladderMax;
        private int _follow, _steered, _jumps, _fire, _shots, _hits, _won, _lost, _ladder, _dropped, _alone, _fight;

        // Az első párbaj ideje.
        public long Since { get; private set; }
        public int Duels { get; private set; }
        public int Players => _players.Count;

        public void Add(ShadowRun run, ulong? winner)
        {
            var pilot = run.Pilot;
            _players.Add(run.Plan.Session.Id);
            if (Duels == 0) Since = NowMs;
            Duels += 1;
            if (winner == run.Plan.Bot) _won += 1;
            if (pilot.LostAt >= 0) _lost += 1;
            _follow += pilot.FollowTicks;
            _fight += pilot.FightTicks;
            _alone += pilot.SearchTicks;
            _drift += pilot.DriftSum;
            _driftMax = MathF.Max(_driftMax, pilot.DriftMax);
            _ladder += pilot.LadderTicks;
            _ladderMax = MathF.Max(_ladderMax, pilot.LadderDriftMax);
            _dropped += pilot.LadderDropped;
            _steered += run.Steered;
            _turn += run.TurnSum;
            _turnMax = MathF.Max(_turnMax, run.TurnMax);
            _shotTurn += run.ShotTurnSum;
            _jumps += run.Jumps;
            _tilt = MathF.Max(_tilt, run.Tilt);
            _fire += pilot.FireTicks;
            _shots += run.Shots;
            _hits += run.Hits;
        }

        public string Text() =>
            $"{Duels} párbaj (az árnyék {_won}-t nyert), eltérés átlag {Text1(_drift / Math.Max(1, _follow))} (legnagyobb {Text1(_driftMax)}) egység"
            + $", nézés-eltérés átlag {Text2(_turn / Math.Max(1, _steered))} (legnagyobb {Text1(_turnMax)}, lövéskor {Text2(_shotTurn / Math.Max(1, _shots))}) fok"
            + $", ugrás {_jumps}/{_steered}, dőlés {Text1(_tilt)} fok, ravasz {_fire} képkocka → {_shots} lövés, {_hits} találat, leszakadt {_lost}"
            + $", létrán {_ladder} képkocka (legnagyobb eltérés {Text1(_ladderMax)}, elengedve {_dropped}×)"
            + $", a játék botja az idő {100 * _alone / Math.Max(1, _follow + _fight + _alone)}%-ában";
    }

    // Lövés észlelése: ugyanabban a fegyverben fogyott a lőszer.
    private sealed class ShadowGun
    {
        private uint _weapon;
        private int _clip;

        public bool Fired(uint weapon, int clip)
        {
            var fired = weapon == _weapon && clip >= 0 && clip < _clip;
            _weapon = weapon;
            _clip = clip;
            return fired;
        }
    }

    private sealed class ShadowSelfTest
    {
        public required long EndsAt { get; init; }
        public required int Bots { get; init; }
        public ShadowTotals Totals { get; } = new();
        // Kettőnél több bottal: mint élesben, mindenkit felveszünk.
        public bool Everyone => Bots > 2;
    }

    private readonly Dictionary<ulong, ShadowSession> _shadowSessions = new();
    private readonly List<ShadowTake> _shadowTakes = new();
    private readonly List<ShadowRun> _shadowRuns = new();
    // A bot eredeti neve, amíg árnyék (játékos-hely szerint).
    private readonly Dictionary<int, (string Own, string Shadow)> _shadowNames = new();
    private ShadowSelfTest? _shadowTest;
    private bool _shadowListening;
    private long _shadowTicks;
    private long _shadowSpent;
    private long _shadowSpentMax;
    private long _shadowSpentAll;
    private long _shadowTicksAll;
    private int _shadowSlow;
    private ShadowTotals _shadowTotals = new();
    // Akiknek nem kell az árnyék (!arnyek), és akiknek már elmagyaráztuk: a szerver újraindításáig.
    private readonly HashSet<ulong> _shadowOff = new();
    private readonly HashSet<ulong> _shadowTold = new();
    private int _shadowFailures;
    private bool _shadowHalted;

    private bool ShadowsForAll => !_shadowHalted && ShadowRules.Started(Config.Arena.ShadowsFrom, DateTimeOffset.UtcNow);

    [ConsoleCommand("css_arnyek", "Az árnyékod (páratlan létszámnál a bot a saját korábbi párbajodat játssza): ki- és bekapcsolás")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    public void OnShadowCommand(CCSPlayerController? player, CommandInfo command)
    {
        if (player is not { IsValid: true, IsBot: false } || !ArenaOn) return;
        ArenaSafely(() =>
        {
            var root = AdminManager.PlayerHasPermissions(player, "@css/root");
            var word = command.ArgCount > 1 ? command.GetArg(1).Trim().ToLowerInvariant() : "";
            if (root && word.Length > 0) ShadowAdmin(player, word);
            else if (ShadowsForAll) ToggleShadow(player);
            else if (root) ToggleShadowTrial(player);
            else player.PrintToChat(Msg("cs2hun.shadow_unavailable"));
        });
    }

    private void ShadowAdmin(CCSPlayerController player, string word)
    {
        switch (word)
        {
            case "rossz":
                if (!_shadowSessions.TryGetValue(ArenaId(player), out var session) || session.LastDuel.Length == 0)
                {
                    player.PrintToChat($" {Prefix} Még nem volt árnyék-párbajod.");
                    return;
                }
                Logger.LogInformation("CS2HUN: árnyék: ROSSZ jelzés: {Duel}", session.LastDuel);
                player.PrintToChat($" {Prefix} Megjelölve: a(z) {session.Duels}. árnyék-párbaj botnak érződött.");
                return;
            case "ki":
                HaltShadows("egy root admin kikapcsolta");
                player.PrintToChat($" {Prefix} Az árnyék mindenkinél kikapcsolva a szerver újraindításáig. Vissza: !arnyek be");
                return;
            case "be":
                _shadowHalted = false;
                _shadowFailures = 0;
                _shadowSlow = 0;
                Logger.LogInformation("CS2HUN: árnyék: egy root admin visszakapcsolta.");
                player.PrintToChat(ShadowsForAll ? $" {Prefix} Az árnyék mindenkinél bekapcsolva."
                    : $" {Prefix} Az árnyék visszakapcsolva, de mindenkinek csak ettől jár: {Config.Arena.ShadowsFrom}");
                return;
            default:
                player.PrintToChat($" {Prefix} !arnyek · !arnyek rossz · !arnyek ki · !arnyek be");
                return;
        }
    }

    // A játékos a saját árnyékát kapcsolja.
    private void ToggleShadow(CCSPlayerController player)
    {
        var id = ArenaId(player);
        if (_shadowOff.Remove(id))
        {
            player.PrintToChat(Msg("cs2hun.shadow_on"));
            return;
        }
        _shadowOff.Add(id);
        if (_shadowSessions.TryGetValue(id, out var session)) StopShadow(session);
        player.PrintToChat(Msg("cs2hun.shadow_off"));
    }

    // Zárt próba, amíg nem jár mindenkinek (root admin).
    private void ToggleShadowTrial(CCSPlayerController player)
    {
        var id = ArenaId(player);
        if (_shadowSessions.TryGetValue(id, out var session))
        {
            StopShadow(session);
            player.PrintToChat($" {Prefix} Árnyék-próba vége ({session.Duels} párbaj). A felvételeid törlődtek.");
            return;
        }
        StartShadow(id, player.PlayerName, own: true);
        Logger.LogInformation("CS2HUN: árnyék: bekapcsolva a(z) {Slot}. játékosnál ({Gear}).", player.Slot, _shadowFire);
        player.PrintToChat($" {Prefix} Árnyék-próba bekapcsolva: mostantól felveszem a párbajaidat ezen a pályán.");
        player.PrintToChat($" {Prefix} Ha bot az ellenfeled, a saját árnyékod ellen játszol. Vége: !arnyek");
    }

    // Mindenkinél vége, a szerver újraindításáig vagy a „!arnyek be”-ig.
    private void HaltShadows(string why)
    {
        _shadowHalted = true;
        FlushShadowTotals();
        foreach (var session in _shadowSessions.Values.ToList()) StopShadow(session);
        if (_shadowTest != null) EndShadowTest(why);
        Logger.LogWarning("CS2HUN: árnyék: mindenkinél kikapcsolva: {Why}.", why);
    }

    [ConsoleCommand("css_arnyekteszt", "Árnyék: önellenőrzés botokkal, üres szerveren (0 = vége)")]
    [CommandHelper(minArgs: 1, usage: "<másodperc, 0 = vége> [botok, alapból 2]", whoCanExecute: CommandUsage.SERVER_ONLY)]
    public void OnShadowSelfTestCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (!ArenaOn || !int.TryParse(command.GetArg(1), out var seconds) || seconds < 0) return;
        ArenaSafely(() =>
        {
            if (seconds == 0 || _shadowTest != null)
            {
                EndShadowTest("leállítva");
                if (seconds == 0) return;
            }
            if (AnyHuman() || _shadowSessions.Count > 0 || _loadTestBots > 0)
            {
                Logger.LogInformation("CS2HUN: árnyék: az önellenőrzés kimarad: játékos van fent, vagy más próba megy.");
                return;
            }
            var bots = command.ArgCount > 2 && int.TryParse(command.GetArg(2), out var wanted) ? Math.Clamp(wanted, 2, Math.Max(2, Server.MaxPlayers - 1)) : 2;
            seconds = Math.Clamp(seconds, 30, 1800);
            _shadowTest = new ShadowSelfTest { EndsAt = NowMs + seconds * 1000L, Bots = bots };
            (_shadowSpentMax, _shadowSpentAll, _shadowTicksAll) = (0, 0, 0);
            ListenShadow();
            SetTestBots(bots);
            Logger.LogInformation("CS2HUN: árnyék: önellenőrzés indul {Bots} bottal, {Seconds} mp.", bots, seconds);
        });
    }

    private static bool AnyHuman() => Utilities.GetPlayers().Any(p => p is { IsValid: true, IsBot: false, IsHLTV: false });

    private ShadowSession StartShadow(ulong id, string name, bool own)
    {
        ListenShadow();
        return _shadowSessions[id] = new ShadowSession { Id = id, Name = name, Own = own };
    }

    // Akit fel kell venni: a zárt próba, vagy ha már mindenkinek jár, mindenki, aki nem kapcsolta ki.
    private ShadowSession? ShadowSessionFor(CCSPlayerController player, ulong id)
    {
        if (_shadowSessions.TryGetValue(id, out var session)) return session;
        if (player.IsBot ? _shadowTest is not { Everyone: true } : !ShadowsForAll || _shadowOff.Contains(id)) return null;
        // Aki pályaváltás közben ment el, arról nem jön kilépés: a felvételei itt törlődnek.
        if (_shadowSessions.Count >= 24)
        {
            foreach (var gone in _shadowSessions.Values.Where(s => ArenaPlayer(s.Id) == null).ToList()) StopShadow(gone);
        }
        return StartShadow(id, player.PlayerName, own: false);
    }

    // Az első bekapcsoláskor: a figyelő csak innentől fut.
    private void ListenShadow()
    {
        if (_shadowListening) return;
        _shadowListening = true;
        var frame = Measure("árnyék", ShadowFrame);
        RegisterListener<Listeners.OnServerPreEntityThink>(() =>
        {
            if (_shadowTakes.Count > 0 || _shadowRuns.Count > 0 || _shadowTest != null) ArenaSafely(frame);
        });
        RegisterListener<Listeners.OnServerPostEntityThink>(() =>
        {
            if (_shadowRuns.Count > 0) ArenaSafely(ShadowFrameEnd);
        });
    }

    private void StopShadow(ShadowSession session)
    {
        _shadowSessions.Remove(session.Id);
        _shadowTakes.RemoveAll(t => ReferenceEquals(t.Session, session));
        foreach (var run in _shadowRuns.Where(r => ReferenceEquals(r.Plan.Session, session)).ToList()) FreeShadow(run);
        // A bot most visszakapja a nevét (csak az, amelyik ennek a játékosnak az árnyéka volt).
        foreach (var slot in _shadowNames.Where(n => n.Value.Shadow == ShadowName(session)).Select(n => n.Key).ToList())
        {
            if (Utilities.GetPlayerFromSlot(slot) is { IsValid: true } bot) RestoreShadowName(bot);
        }
        if (session.Own) Logger.LogInformation("CS2HUN: árnyék: kikapcsolva ({Duels} árnyék-párbaj).", session.Duels);
    }

    // --- A párbaj indulása és vége (InstantArena.cs hívja) ------------------------------------------------------------------
    // Az új pár egyik tagjának van használható felvétele, a másik a bot: a párbaj terve.
    private ShadowPlan? PlanShadow(CCSPlayerController a, CCSPlayerController b)
    {
        if (_shadowSessions.Count == 0 && _shadowTest == null) return null;
        try
        {
            RestoreShadowName(a);
            RestoreShadowName(b);
            // Az önellenőrzésben az első bot a „játékos”.
            if (_shadowTest is { Everyone: false } && _shadowSessions.Count == 0 && a.IsBot && b.IsBot) StartShadow(ArenaId(a), "Próba", own: true);
            var aTests = _shadowSessions.ContainsKey(ArenaId(a));
            var (tester, bot) = aTests ? (a, b) : (b, a);
            if (!bot.IsBot || !_shadowSessions.TryGetValue(ArenaId(tester), out var session)) return null;
            var busy = _duelOf.Values.Where(d => !d.Over).Select(d => d.Arena.Number).ToHashSet();
            busy.UnionWith(_arenaHolder.Keys);
            var store = session.Store(Server.MapName);
            var wants = store.Wants(session.LastWasShadow, Random.Shared);
            session.LastWasShadow = false;
            if (!wants) return null;
            bool? keep = tester.PawnIsAlive ? tester.Team == CsTeam.CounterTerrorist : null;
            var recording = store.Pick(n => !busy.Contains(n) && _arenaList.Any(x => x.Number == n),
                round => tester.IsBot || AllowsRound(session.Id, round), keep, Random.Shared);
            if (recording == null) return null;
            session.Duels += 1;
            session.LastWasShadow = true;
            var name = ShadowName(session);
            _shadowNames[bot.Slot] = (bot.PlayerName, name);
            SetShadowName(bot, name);
            return new ShadowPlan(session, ArenaId(bot), recording);
        }
        catch (Exception error)
        {
            Logger.LogWarning("CS2HUN: árnyék: a párbaj a sima bottal indul ({Kind}: {Text}).", LogSafe(error.GetType().Name), LogSafe(error.Message));
            return null;
        }
    }

    // A helyére került (Equip): a játékost felvesszük, a botot vezetni kezdjük.
    private void ShadowPlaced(CCSPlayerController player, ArenaDuel duel)
    {
        if (_shadowSessions.Count == 0 && _shadowTest == null && !ShadowsForAll) return;
        ArenaSafely(() =>
        {
            var id = ArenaId(player);
            if (ArenaPlayer(duel.Other(id)) is not { } enemy) return;
            _shadowTakes.RemoveAll(t => t.Id == id);
            // Magát az árnyékot nem vesszük fel (csak önellenőrzésnél fordulhatna elő).
            if (duel.Shadow?.Bot != id && ShadowSessionFor(player, id) is { } session && _lastSpot.TryGetValue(id, out var spot)
                && (session.Own || ShadowRules.Record(session.Store(Server.MapName), _shadowTakes.Count, Random.Shared)))
            {
                _shadowTakes.Add(new ShadowTake { Session = session, Id = id, Duel = duel, Player = player, Enemy = enemy, Ct = spot.Ct, Spot = spot.Index });
            }
            if (duel.Shadow is not { } plan || plan.Bot != id) return;
            foreach (var old in _shadowRuns.Where(r => ArenaId(r.Bot) == id).ToList()) FreeShadow(old);
            var recording = plan.Recording;
            var skill = new ShadowSkill(plan.Session.All, recording.Weapon);
            _shadowRuns.Add(new ShadowRun
            {
                Plan = plan, Duel = duel, Bot = player, Enemy = enemy, Fire = _shadowFire,
                Pilot = new ShadowPilot(recording, skill, Random.Shared),
            });
            // Nincs chatüzenet párbajonként (2026-12-22, a tulajdonos: „ne spamelje szét igy a chatet”): a párbaj kártyája
            // írja ki, hogy árnyék az ellenfél (ShowDuelCard), a felvétel száma a naplóban van. Hogy mi ez, azt mindenki
            // egyszer kapja meg, az első árnyék-párbajánál.
            if (plan.Session.Own || enemy.IsBot || !_shadowTold.Add(plan.Session.Id)) return;
            enemy.PrintToChat(Msg("cs2hun.shadow_first"));
        });
    }

    private void ShadowHurt(ulong victim, ulong attacker)
    {
        if (_shadowTakes.Count == 0 && _shadowRuns.Count == 0) return;
        foreach (var take in _shadowTakes)
        {
            if (take.Id == attacker) take.Recorder.Hit();
        }
        foreach (var run in _shadowRuns)
        {
            if (run.Plan.Bot == victim) run.Hurt = true;
            if (run.Plan.Bot == attacker) run.Hits += 1;
        }
    }

    // A párbaj vége (EndDuel): a felvétel elkészül, az árnyék mérése a naplóba.
    private void ShadowEnded(ArenaDuel duel, ulong? winner)
    {
        if (_shadowTakes.Count == 0 && _shadowRuns.Count == 0) return;
        ArenaSafely(() =>
        {
            foreach (var take in _shadowTakes.Where(t => ReferenceEquals(t.Duel, duel)).ToList())
            {
                _shadowTakes.Remove(take);
                if (take.Recorder.Finish(duel.Arena.Number, take.Ct, take.Spot, duel.Round, duel.Loadout) is not { } recording) continue;
                take.Session.Store(Server.MapName).Add(recording);
                if (!take.Session.Own) continue;
                Logger.LogInformation("CS2HUN: árnyék: {Number}. felvétel: {Arena}. aréna, {Side}, {Weapon}, {Seconds} mp, {Shots} lövés ({Hits} talált), reakció {Reaction}, {Fights} tűzharc, létrán {Ladder} képkocka.",
                    recording.Number, recording.Arena, recording.Ct ? "CT" : "T", ArenaLoadouts.WeaponName(recording.Loadout), Text1(recording.Seconds),
                    recording.Shots.Count, recording.Shots.Count(s => s.Hit), recording.Reaction is { } r ? $"{r * 1000 / 64} ms" : "–", recording.Fights.Count, take.Ladder);
                if (take.Session.ToldFirst || take.Player is not { IsValid: true, IsBot: false } player) continue;
                take.Session.ToldFirst = true;
                player.PrintToChat($" {Prefix} Megvan az első felvételed: a következő bot elleni párbajod már a saját árnyékod ellen megy.");
            }
            foreach (var run in _shadowRuns.Where(r => ReferenceEquals(r.Duel, duel)).ToList())
            {
                FreeShadow(run);
                ReportShadow(run, winner);
            }
        });
    }

    // Új kör vagy új pálya: a futó felvételek és árnyékok megszakadnak, a kész felvételek (pályánként) maradnak. Új pályán az
    // előző pálya botjai már nincsenek meg: hozzájuk nem nyúlunk.
    private void ResetShadow(bool newMap)
    {
        _shadowTakes.Clear();
        if (newMap)
        {
            FlushShadowTotals();
            _shadowRuns.Clear();
            _shadowNames.Clear();
            return;
        }
        foreach (var run in _shadowRuns.ToList()) FreeShadow(run);
    }

    // Kilépett: a próbája véget ér, a felvételei törlődnek; ha a bot ment el, a hely új gazdája a saját nevét viseli.
    private void ShadowLeft(ulong id)
    {
        if (_shadowSessions.TryGetValue(id, out var session)) StopShadow(session);
        if (IsHumanId(id)) return;
        _shadowRuns.RemoveAll(r => r.Plan.Bot == id);
        _shadowNames.Remove((int)id - 1);
    }

    // --- Képkockánként (a képkocka elején, a játék mozgásszámítása előtt) ----------------------------------------------------
    private void ShadowFrame()
    {
        var start = Stopwatch.GetTimestamp();
        for (var i = _shadowTakes.Count - 1; i >= 0; i--)
        {
            try
            {
                Record(_shadowTakes[i]);
            }
            catch (Exception error)
            {
                // Ez a felvétel elmarad, a játék megy tovább.
                _shadowTakes.RemoveAt(i);
                Logger.LogWarning("CS2HUN: árnyék: egy felvétel elmarad ({Kind}: {Text}).", LogSafe(error.GetType().Name), LogSafe(error.Message));
            }
        }
        foreach (var run in _shadowRuns.ToList())
        {
            // Közben elengedtük (egy hiba mindenkinél kikapcsolta): a bothoz már nem nyúlunk.
            if (!_shadowRuns.Contains(run)) continue;
            try
            {
                Drive(run);
            }
            catch (Exception error)
            {
                FailShadow(run, error);
            }
        }
        var spent = Stopwatch.GetTimestamp() - start;
        _shadowSpent += spent;
        if (spent > _shadowSpentMax) _shadowSpentMax = spent;
        _shadowTicks += 1;
        _shadowSpentAll += spent;
        _shadowTicksAll += 1;
        if (_shadowTicks % 128 != 0) return;
        var averageMs = _shadowSpent * 1000.0 / Stopwatch.Frequency / 128;
        _shadowSpent = 0;
        _shadowSlow = averageMs > MaxShadowMs ? _shadowSlow + 1 : 0;
        if (_shadowSlow >= SlowWindows)
        {
            HaltShadows($"túl lassú, {Text1(averageMs)} ms képkockánként");
            return;
        }
        if (_shadowTotals.Duels > 0 && NowMs - _shadowTotals.Since > ShadowTotalsEveryMs) FlushShadowTotals();
        if (_shadowTest is not { } test) return;
        if (AnyHuman()) EndShadowTest("játékos lépett be");
        else if (NowMs > test.EndsAt) EndShadowTest("letelt az idő");
    }

    private void Record(ShadowTake take)
    {
        var player = take.Player;
        if (!player.IsValid || !player.PawnIsAlive || player.PlayerPawn.Value is not { IsValid: true } pawn || pawn.AbsOrigin is not { } origin) return;
        var position = ToVector3(origin);
        var duck = DuckOf(pawn);
        var eye = position + new Vector3(0, 0, ShadowMath.EyeHeight(duck));
        var angles = pawn.EyeAngles;
        var sees = false;
        var head = default(Vector3);
        if (take.Enemy is { IsValid: true, PawnIsAlive: true } && take.Enemy.PlayerPawn.Value is { IsValid: true, AbsOrigin: { } enemyAt } enemy)
        {
            take.EnemyHeads[take.Ticks % 32] = HeadOf(enemyAt, enemy);
            // Amit a játékos a gépén lát, az a pingjével (és a kirajzolás 2 képkockájával) régebbi.
            var lag = player.IsBot ? 0 : Math.Min(24, (int)MathF.Round(Math.Min(player.Ping, 400u) * 0.064f) + 2);
            head = take.EnemyHeads[Math.Max(0, take.Ticks - lag) % 32];
            sees = ShadowMath.InView(angles.X, angles.Y, eye, head) && CanSee(eye, head, pawn);
        }
        var fired = take.Gun.Fired(GunOf(pawn, out var clip), clip);
        var buttons = player.Buttons;
        var keys = ShadowKeys.None;
        if ((buttons & PlayerButtons.Attack) != 0) keys |= ShadowKeys.Attack;
        if ((buttons & PlayerButtons.Attack2) != 0) keys |= ShadowKeys.Attack2;
        if ((buttons & PlayerButtons.Duck) != 0) keys |= ShadowKeys.Duck;
        if ((buttons & PlayerButtons.Jump) != 0) keys |= ShadowKeys.Jump;
        if ((buttons & PlayerButtons.Forward) != 0) keys |= ShadowKeys.Forward;
        if ((buttons & PlayerButtons.Back) != 0) keys |= ShadowKeys.Back;
        if ((buttons & PlayerButtons.Moveleft) != 0) keys |= ShadowKeys.Left;
        if ((buttons & PlayerButtons.Moveright) != 0) keys |= ShadowKeys.Right;
        if (pawn.ActualMoveType == MoveType_t.MOVETYPE_LADDER) keys |= ShadowKeys.Ladder;
        var punch = PunchOf(player, pawn);
        take.Recorder.Add(new ShadowFrame(position, angles.X, angles.Y, keys, OnGround(pawn), duck, pawn.IsScoped, head, sees), fired,
            punch.Pitch, punch.Yaw);
        if ((keys & ShadowKeys.Ladder) != 0) take.Ladder += 1;
        take.Ticks += 1;
    }

    private void Drive(ShadowRun run)
    {
        if (run.Pilot.Phase == ShadowPhase.Released) return;
        if (!run.Bot.IsValid || !run.Bot.PawnIsAlive || run.Bot.PlayerPawn.Value is not { IsValid: true, AbsOrigin: { } origin } pawn) return;
        if (!run.Enemy.IsValid || !run.Enemy.PawnIsAlive || run.Enemy.PlayerPawn.Value is not { IsValid: true, AbsOrigin: { } enemyAt } enemy) return;
        if (pawn.Bot is not { } bot)
        {
            run.Pilot.Release("nincs bot a testben");
            return;
        }
        var position = ToVector3(origin);
        var duck = DuckOf(pawn);
        var eye = position + new Vector3(0, 0, ShadowMath.EyeHeight(duck));
        var head = HeadOf(enemyAt, enemy);
        var angles = pawn.EyeAngles;
        var velocity = ToVector3(pawn.AbsVelocity);
        var weapon = GunOf(pawn, out var clip);
        var shot = run.Gun.Fired(weapon, clip);
        var punch = PunchOf(run.Bot, pawn);
        MeasureShadow(run, pawn, velocity, shot);
        var order = run.Pilot.Tick(new ShadowSense(position, velocity, angles.X, angles.Y, duck, OnGround(pawn), pawn.IsScoped,
            CanSee(eye, head, pawn), head, shot, run.Hurt, punch.Pitch, punch.Yaw));
        run.Hurt = false;
        if (run.Pilot.LostAt >= 0 && run.LostHow.Length == 0) run.LostHow = LostHow(run, pawn, position, duck);
        if ((order.Keys & ShadowKeys.Attack) != 0) WatchDryFire(run, pawn, shot);
        Apply(run, pawn, bot, order, velocity, eye);
        run.Last = order;
    }

    private void Apply(ShadowRun run, CCSPlayerPawn pawn, CCSBot bot, ShadowOrder order, Vector3 velocity, Vector3 eye)
    {
        var fighting = run.Pilot.Phase == ShadowPhase.Fight;
        // A játék botja az ellenfelet csak akkor veheti észre, ha a lövést rábízzuk.
        HoldBotFire(bot, order.HoldFire && !(fighting && run.Fire == ShadowFire.Ai));
        if (!order.Control)
        {
            if (run.Controlled) HandBack(run, bot);
            return;
        }
        run.Controlled = true;
        var next = new Vector3(order.Velocity.X, order.Velocity.Y, order.Vertical ?? velocity.Z);
        if (!ShadowMath.Finite(next) || !float.IsFinite(order.Pitch) || !float.IsFinite(order.Yaw))
        {
            run.Pilot.Release("hibás érték");
            HandBack(run, bot);
            return;
        }
        // A helyét nem írjuk: a sebességgel a játék saját mozgása viszi.
        pawn.AbsVelocity.X = next.X;
        pawn.AbsVelocity.Y = next.Y;
        pawn.AbsVelocity.Z = next.Z;
        SetView(pawn, order.Pitch, order.Yaw);
        LookThere(bot, eye, order.Pitch, order.Yaw);
        var yaw = ShadowMath.Radians(order.Yaw);
        var forward = next.X * MathF.Cos(yaw) + next.Y * MathF.Sin(yaw);
        var left = next.Y * MathF.Cos(yaw) - next.X * MathF.Sin(yaw);
        (forward, left) = OnLadder(run, pawn, order.Keys) ?? (forward, left);
        bot.ForwardSpeed = forward;
        bot.LeftSpeed = left;
        bot.IsRunning = true;
        bot.IsCrouching = (order.Keys & ShadowKeys.Duck) != 0;
        bot.IsStuck = false;
        bot.StuckTimestamp = Server.CurrentTime;
        var buttons = MoveButtons(forward, left);
        if ((order.Keys & ShadowKeys.Duck) != 0) buttons |= PlayerButtons.Duck;
        if ((order.Keys & ShadowKeys.Jump) != 0) buttons |= PlayerButtons.Jump;
        if ((order.Keys & ShadowKeys.Attack2) != 0) buttons |= PlayerButtons.Attack2;
        if ((order.Keys & ShadowKeys.Attack) != 0 && run.Fire != ShadowFire.Ai) buttons |= PlayerButtons.Attack;
        var mine = DrivenButtons;
        // Ha a játék botja lő, a ravaszt ő kezeli.
        if (run.Fire == ShadowFire.Ai && fighting) mine &= ~PlayerButtons.Attack;
        bot.ButtonFlags = (bot.ButtonFlags & ~(ulong)mine) | (ulong)buttons;
        if (run.Fire != ShadowFire.Buttons || pawn.MovementServices is not { } services) return;
        const ulong attack = (ulong)PlayerButtons.Attack;
        if ((order.Keys & ShadowKeys.Attack) != 0)
        {
            services.Buttons.ButtonStates[0] |= attack;
            services.QueuedButtonDownMask |= attack;
            services.QueuedButtonChangeMask |= attack;
        }
        else services.QueuedButtonDownMask &= ~attack;
    }

    // Létrán a felvétel mozgásgombjai kellenek (null: nincs létrán, a sebesség szerint). Ha a felvétel szerint nem létrán van, de
    // a játék szerint mégis odakapaszkodott, leveszi róla, és egy ideig nem nyom mozgásgombot: anélkül nem kapaszkodik vissza, a
    // helyére pedig a kért sebesség viszi.
    private (float Forward, float Left)? OnLadder(ShadowRun run, CCSPlayerPawn pawn, ShadowKeys keys)
    {
        if ((keys & ShadowKeys.Ladder) != 0)
        {
            run.OffLadder = 0;
            const float speed = 250f;
            return (((keys & ShadowKeys.Forward) != 0 ? speed : 0f) - ((keys & ShadowKeys.Back) != 0 ? speed : 0f),
                ((keys & ShadowKeys.Left) != 0 ? speed : 0f) - ((keys & ShadowKeys.Right) != 0 ? speed : 0f));
        }
        var hangs = pawn.ActualMoveType == MoveType_t.MOVETYPE_LADDER;
        if (hangs) SetMoveType(pawn, MoveType_t.MOVETYPE_WALK);
        if (hangs || (keys & ShadowKeys.Detach) != 0) run.OffLadder = 16;
        if (run.OffLadder == 0) return null;
        run.OffLadder -= 1;
        return (0f, 0f);
    }

    private static void SetView(CCSPlayerPawn pawn, float pitch, float yaw)
    {
        pawn.V_angle.X = pitch;
        pawn.V_angle.Y = yaw;
        pawn.EyeAngles.X = pitch;
        pawn.EyeAngles.Y = yaw;
    }

    // A bot akármelyik módon számolja a nézését (előre néz, vagy egy pontra), ugyanaz jöjjön ki.
    private static void LookThere(CCSBot bot, Vector3 eye, float pitch, float yaw)
    {
        bot.LookPitch = pitch;
        bot.LookYaw = yaw;
        bot.LookPitchVel = 0f;
        bot.LookYawVel = 0f;
        bot.LookAheadAngle = yaw;
        bot.LookUpAngle = pitch;
        var spot = eye + ShadowMath.Forward(pitch, yaw) * 1000f;
        bot.LookAtSpot.X = spot.X;
        bot.LookAtSpot.Y = spot.Y;
        bot.LookAtSpot.Z = spot.Z;
        bot.LookAtSpotDuration = 1f;
        bot.LookAtSpotTimestamp = Server.CurrentTime;
        bot.LookAtSpotClearIfClose = false;
        bot.LookAtSpotAttack = false;
        bot.InhibitLookAroundTimestamp = Server.CurrentTime + 0.5f;
        // Ha a játék botja épp az ellenfélre céloz: ugyanoda, a saját célzási hibája nélkül.
        bot.TargetSpot.X = bot.TargetSpotPredicted.X = spot.X;
        bot.TargetSpot.Y = bot.TargetSpotPredicted.Y = spot.Y;
        bot.TargetSpot.Z = bot.TargetSpotPredicted.Z = spot.Z;
        bot.AimGoal.X = pitch;
        bot.AimGoal.Y = yaw;
        bot.AimError.X = 0f;
        bot.AimError.Y = 0f;
    }

    private const PlayerButtons DrivenButtons = PlayerButtons.Attack | PlayerButtons.Attack2 | PlayerButtons.Jump | PlayerButtons.Duck
        | PlayerButtons.Forward | PlayerButtons.Back | PlayerButtons.Moveleft | PlayerButtons.Moveright;

    private static PlayerButtons MoveButtons(float forward, float left)
    {
        PlayerButtons buttons = 0;
        if (forward > 15f) buttons |= PlayerButtons.Forward;
        if (forward < -15f) buttons |= PlayerButtons.Back;
        if (left > 15f) buttons |= PlayerButtons.Moveleft;
        if (left < -15f) buttons |= PlayerButtons.Moveright;
        return buttons;
    }

    // Amíg az időzítő nem járt le, a játék botja nem foglalkozik az ellenféllel.
    private static void HoldBotFire(CCSBot bot, bool hold)
    {
        var timer = bot.IgnoreEnemiesTimer;
        timer.Duration = 1f;
        timer.Timescale = 1f;
        timer.Timestamp = hold ? Server.CurrentTime + 0.5f : 0f;
    }

    // Vissza a játék botjának: a tőlünk kapott gombok és beállítások elengedve.
    private static void HandBack(ShadowRun run, CCSBot bot)
    {
        run.Controlled = false;
        bot.ButtonFlags &= ~(ulong)DrivenButtons;
        bot.IsCrouching = false;
        bot.ForwardSpeed = 0f;
        bot.LeftSpeed = 0f;
        bot.LookAtSpotDuration = 0f;
        bot.InhibitLookAroundTimestamp = 0f;
    }

    private void FreeShadow(ShadowRun run)
    {
        _shadowRuns.Remove(run);
        try
        {
            if (!run.Bot.IsValid || run.Bot.PlayerPawn.Value is not { IsValid: true, Bot: { } bot }) return;
            HoldBotFire(bot, hold: false);
            if (run.Controlled) HandBack(run, bot);
        }
        catch (Exception)
        {
            // A bot teste már nincs meg: nincs mit elengedni.
        }
    }

    private void FailShadow(ShadowRun run, Exception error)
    {
        run.Pilot.Release("hiba");
        FreeShadow(run);
        var session = run.Plan.Session;
        session.Failures += 1;
        _shadowFailures += 1;
        Logger.LogWarning("CS2HUN: árnyék: hiba ({Kind}: {Text}, {Where}); a párbajt a sima bot játssza tovább ({Count}/{Max}).",
            LogSafe(error.GetType().Name), LogSafe(error.Message), error.TargetSite?.Name ?? "?", session.Failures, MaxFailures);
        if (_shadowFailures >= MaxFailuresAll)
        {
            HaltShadows($"{_shadowFailures} hiba");
            return;
        }
        if (session.Failures < MaxFailures) return;
        if (!session.Own) _shadowOff.Add(session.Id);
        else if (ArenaPlayer(session.Id) is { IsBot: false } player) player.PrintToChat($" {Prefix} Az árnyék-próba hiba miatt kikapcsolt; a bot a megszokott.");
        StopShadow(session);
    }

    // Nyomja a ravaszt, a fegyver lőhetne, mégsem megy el lövés: ez a mód nem működik, jön a következő.
    private void WatchDryFire(ShadowRun run, CCSPlayerPawn pawn, bool shot)
    {
        if (shot)
        {
            run.Dry = 0;
            return;
        }
        if (pawn.WeaponServices?.ActiveWeapon.Value is not { IsValid: true } weapon || weapon.Clip1 <= 0 || weapon.NextPrimaryAttackTick > Server.TickCount) return;
        run.Dry += 1;
        if (run.Dry < DryFireTicks || _shadowTest != null || run.Fire == ShadowFire.Ai) return;
        run.Dry = 0;
        _shadowFire = run.Fire = run.Fire == ShadowFire.Bot ? ShadowFire.Buttons : ShadowFire.Ai;
        Logger.LogWarning("CS2HUN: árnyék: a ravaszhúzásra nem megy el lövés; a következő mód jön ({Gear}).", run.Fire);
    }

    // --- Mérés ---------------------------------------------------------------------------------------------------------
    // A képkocka végén: hová nézett a bot, amikor lépett és lőtt.
    private void ShadowFrameEnd()
    {
        foreach (var run in _shadowRuns)
        {
            if (!run.Controlled || !run.Last.Control || !run.Bot.IsValid || !run.Bot.PawnIsAlive || run.Bot.PlayerPawn.Value is not { IsValid: true } pawn) continue;
            var (pitch, yaw) = (pawn.EyeAngles.X, pawn.EyeAngles.Y);
            run.Turn = ShadowMath.AngleBetween(pitch, yaw, run.Last.Pitch, run.Last.Yaw);
            run.Steered += 1;
            run.TurnSum += run.Turn;
            if (run.Turn > run.TurnMax) run.TurnMax = run.Turn;
            // A bot a következő parancsát ebből a nézésből indítja, és a játékosoknak is ez megy ki. (2026-12-22, önellenőrzés:
            // csak a képkocka elején írva átlag 60 fok az eltérés, itt is írva 0,9, lövéskor 0,4.)
            SetView(pawn, run.Last.Pitch, run.Last.Yaw);
        }
    }

    // Hol és mitől szakadt le a felvételről.
    private static string LostHow(ShadowRun run, CCSPlayerPawn pawn, Vector3 position, float duck)
    {
        var frame = run.Plan.Recording.Frames[run.Pilot.LostAt];
        var off = position - frame.Position;
        return $"{run.Pilot.LostAt}. képkocka, eltérés {off.X:0}/{off.Y:0}/{off.Z:0}, felvétel: {(frame.Ground ? "talajon" : "levegőben")}, guggolás {Text1(frame.Duck)}"
            + $"; most: {(OnGround(pawn) ? "talajon" : "levegőben")}, guggolás {Text1(duck)}, mozgásmód {pawn.ActualMoveType}";
    }

    // Az előző képkockában kért sebesség, és az, hogy az ellenfél gépén folyamatos maradt-e (InterpolationFrame: ha nő, a
    // játék a mozgást ugrásnak veszi, és nem simítja).
    private static void MeasureShadow(ShadowRun run, CCSPlayerPawn pawn, Vector3 velocity, bool shot)
    {
        if (shot)
        {
            run.Shots += 1;
            run.ShotTurnSum += run.Turn;
        }
        var interpolation = (int)pawn.InterpolationFrame;
        if (run.Controlled && run.Last.Control)
        {
            run.SpeedOffSum += Vector2.Distance(new Vector2(velocity.X, velocity.Y), run.Last.Velocity);
            if (interpolation != run.LastInterpolation) run.Jumps += 1;
            if (pawn.AbsRotation is { } body) run.Tilt = MathF.Max(run.Tilt, MathF.Abs(body.X));
            if (pawn.WeaponServices?.ActiveWeapon.Value is { IsValid: true } active && active.DesignerName.Contains("knife", StringComparison.Ordinal)) run.KnifeTicks += 1;
        }
        run.LastInterpolation = interpolation;
    }

    private void ReportShadow(ShadowRun run, ulong? winner)
    {
        var pilot = run.Pilot;
        var session = run.Plan.Session;
        var recording = run.Plan.Recording;
        var result = winner == null ? "döntetlen" : winner == run.Plan.Bot ? "az árnyék nyert" : "az árnyék veszített";
        var text = $"{session.Duels}. árnyék-párbaj ({run.Fire}): {recording.Number}. felvétel, {recording.Arena}. aréna, {ArenaLoadouts.WeaponName(recording.Loadout)}; {result}"
            + $" | követés {Text1(pilot.FollowTicks / 64.0)} mp, eltérés átlag {Text1(pilot.DriftSum / Math.Max(1, pilot.FollowTicks))}, legnagyobb {Text1(pilot.DriftMax)} egység"
            + $" | nézés-eltérés átlag {Text2(run.TurnSum / Math.Max(1, run.Steered))}, legnagyobb {Text1(run.TurnMax)}, lövéskor {Text2(run.ShotTurnSum / Math.Max(1, run.Shots))} fok; sebesség-eltérés átlag {Text1(run.SpeedOffSum / Math.Max(1, run.Steered))}"
            + $" | ugrás {run.Jumps}/{run.Steered} képkocka, dőlés {Text1(run.Tilt)} fok, kés a kézben {run.KnifeTicks} képkocka"
            + $" | észlelés {pilot.Contacts}, reakció {(pilot.FirstReaction < 0 ? "–" : $"{pilot.FirstReaction * 1000 / 64} ms")}"
            + $" | harc {Text1(pilot.FightTicks / 64.0)} mp, ravasz {pilot.FireTicks} képkocka, {run.Shots} lövés, {run.Hits} találat"
            + $" | a játék botja {Text1(pilot.SearchTicks / 64.0)} mp{(pilot.LeftBecause.Length > 0 ? $" ({pilot.LeftBecause}{(run.LostHow.Length > 0 ? $": {run.LostHow}" : "")})" : "")}, visszatalált {pilot.Rejoined}×"
            + $" | létrán {pilot.LadderTicks} képkocka (legnagyobb eltérés {Text1(pilot.LadderDriftMax)}, elengedve {pilot.LadderDropped}×)";
        session.LastDuel = text;
        if (session.Own) Logger.LogInformation("CS2HUN: árnyék: {Text}", text);
        if (_shadowTest is { } test) test.Totals.Add(run, winner);
        else if (!session.Own) _shadowTotals.Add(run, winner);
    }

    private void FlushShadowTotals()
    {
        var totals = _shadowTotals;
        _shadowTotals = new ShadowTotals();
        if (totals.Duels == 0 || _shadowTest != null) return;
        Logger.LogInformation("CS2HUN: árnyék: összesítő, {Minutes} perc, {Players} játékos: {Text}; {Cost}.", (NowMs - totals.Since) / 60000, totals.Players, totals.Text(), ShadowCost());
        (_shadowSpentMax, _shadowSpentAll, _shadowTicksAll) = (0, 0, 0);
    }

    private string ShadowCost() =>
        $"képkockánként átlag {Text2(_shadowSpentAll * 1000.0 / Stopwatch.Frequency / Math.Max(1, _shadowTicksAll))}, legfeljebb {Text1(_shadowSpentMax * 1000.0 / Stopwatch.Frequency)} ms";

    private void EndShadowTest(string why)
    {
        if (_shadowTest is not { } test) return;
        _shadowTest = null;
        foreach (var session in _shadowSessions.Values.Where(s => !IsHumanId(s.Id)).ToList()) StopShadow(session);
        SetTestBots(0);
        if (test.Totals.Duels > 0) Logger.LogInformation("CS2HUN: árnyék: önellenőrzés: {Text}; {Cost}.", test.Totals.Text(), ShadowCost());
        Logger.LogInformation("CS2HUN: árnyék: önellenőrzés vége ({Why}), {Bots} bot, {Duels} árnyék-párbaj.", why, test.Bots, test.Totals.Duels);
        (_shadowSpentMax, _shadowSpentAll, _shadowTicksAll) = (0, 0, 0);
    }

    // --- Segédek ---------------------------------------------------------------------------------------------------------
    private static string Text1(double value) => value.ToString("0.0", CultureInfo.InvariantCulture);

    private static string Text2(double value) => value.ToString("0.00", CultureInfo.InvariantCulture);

    private static Vector3 ToVector3(Vector v) => new(v.X, v.Y, v.Z);

    private static float DuckOf(CCSPlayerPawn pawn) => pawn.MovementServices?.As<CCSPlayer_MovementServices>().DuckAmount ?? 0f;

    private static bool OnGround(CCSPlayerPawn pawn) => (pawn.Flags & (uint)PlayerFlags.FL_ONGROUND) != 0;

    private static Vector3 HeadOf(Vector origin, CCSPlayerPawn pawn) => ToVector3(origin) + new Vector3(0, 0, ShadowMath.EyeHeight(DuckOf(pawn)) - 1f);

    private static uint GunOf(CCSPlayerPawn pawn, out int clip)
    {
        clip = -1;
        if (pawn.WeaponServices?.ActiveWeapon.Value is not { IsValid: true } weapon) return 0;
        clip = weapon.Clip1;
        return weapon.Index;
    }

    // A visszarúgás most (fok): a szerver az utolsó lövéskori értéket tárolja, ez azóta csillapodik (weapon_recoil_decay2_exp 8,
    // lin 18), és a lövésnél kétszer számít (weapon_recoil_scale 2). A felvételnél és a visszajátszásnál ugyanígy számoljuk.
    private static (float Pitch, float Yaw) PunchOf(CCSPlayerController player, CCSPlayerPawn pawn)
    {
        if (pawn.AimPunchServices is not { } punch) return (0f, 0f);
        var angle = punch.PredictableBaseAngle;
        var (x, y) = (angle.X, angle.Y);
        if (x == 0f && y == 0f || !float.IsFinite(x) || !float.IsFinite(y)) return (0f, 0f);
        var age = Math.Clamp((int)player.TickBase - punch.PredictableBaseTick, 0, 64) / 64f;
        var keep = MathF.Exp(-8f * age);
        var size = MathF.Sqrt(x * x + y * y) * keep;
        keep *= size > 18f * age ? 1f - 18f * age / size : 0f;
        return (2f * x * keep, 2f * y * keep);
    }

    private static readonly TraceOptions ShadowSight = new() { InteractsWith = Contents.Solid | Contents.WorldGeometry | Contents.StaticLevel };

    // Újrahasznált végpontok: képkockánként nem foglalunk natív memóriát.
    private readonly Vector _sightFrom = new(0, 0, 0);
    private readonly Vector _sightTo = new(0, 0, 0);

    // Rálát-e a fejre: a vonal végén az ellenfél teste már nem akadály.
    private bool CanSee(Vector3 eye, Vector3 head, CCSPlayerPawn from)
    {
        (_sightFrom.X, _sightFrom.Y, _sightFrom.Z) = (eye.X, eye.Y, eye.Z);
        (_sightTo.X, _sightTo.Y, _sightTo.Z) = (head.X, head.Y, head.Z);
        var hit = Trace.TraceEndShape(_sightFrom, _sightTo, from, ShadowSight);
        return !hit.DidHit() || (1f - hit.Fraction) * Vector3.Distance(eye, head) < 40f;
    }

    // A névmező 127 bájt: a hosszú, ékezetes vagy emojis nevet rövidítjük.
    private static string ShadowName(ShadowSession session)
    {
        var name = "";
        var bytes = 0;
        foreach (var rune in session.Name.EnumerateRunes())
        {
            bytes += rune.Utf8SequenceLength;
            if (bytes > 100) break;
            name += rune.ToString();
        }
        return $"{name} árnyéka";
    }

    private static void SetShadowName(CCSPlayerController bot, string name)
    {
        bot.PlayerName = name;
        Utilities.SetStateChanged(bot, "CBasePlayerController", "m_iszPlayerName");
    }

    private void RestoreShadowName(CCSPlayerController bot)
    {
        if (!bot.IsBot || !_shadowNames.Remove(bot.Slot, out var names) || bot.PlayerName != names.Shadow) return;
        SetShadowName(bot, names.Own);
    }
}

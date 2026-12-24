// Saját aréna: azonnali új ellenfél (a tulajdonos kérése, 2026-11-08: „ahogy megöltek, úgy egyből kapj egy másikat”, mint
// az XPlay-en; hasonló ELO-jú ellenféllel). Csak „Arena.Mode: instant” mellett működik; alapból („k4”) a K4-Arenas fut.
//
// Működés:
//   - a CS2-kör nem ér véget (cs2hun-arena.cfg: mp_ignore_round_win_conditions 1), a pálya ideje (mp_timelimit) végén a
//     plugin zárja le a kört, és a pályaváltás a szokásos;
//   - a pálya arénái a kezdőpontokból (ArenaLayout.cs); minden párbaj egy arénában, az egyik fél T, a másik CT (így a bot
//     ELO-számolása változatlanul működik: minden ölés két ellenkező csapatú játékos között egy párbaj);
//   - ha valaki meghal (vagy a párbaj DuelSeconds alatt sem dől el), mindketten a várakozók közé kerülnek, és a párosító
//     (Matchmaker.cs) a hasonló ELO-jú szabad játékost adja ellenfélnek; az új kör RespawnDelaySeconds múlva indul (a
//     párosítás HandRest.Seconds-cel előtte, hogy a győztes keze is pihenjen: HandRest.cs);
//   - a győztes a saját arénájában marad, az új ellenfél oda érkezik; a vesztes addig néző;
//   - más arénák játékosai nem sebezhetik egymást.
// Minden eseménykezelő elkapja a hibáit: egy hiba itt legfeljebb egy párbajt ronthat el, a szervert nem.
using System.Diagnostics.CodeAnalysis;
using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using System.Drawing;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Cvars;
using CounterStrikeSharp.API.Modules.Entities.Constants;
using CounterStrikeSharp.API.Modules.Timers;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;
using Vector = CounterStrikeSharp.API.Modules.Utils.Vector;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private sealed class ArenaDuel
    {
        public required ArenaSpots Arena { get; init; }
        // A kijelzett aréna-szám (TAB, „ARÉNA n”, a kártya): 1-től számol, független attól, hol van a pályán (ArenaRules.PairSlot).
        public required int Slot { get; init; }
        public required ulong A { get; init; }
        public required ulong B { get; init; }
        public required ArenaRoundConfig Round { get; init; }
        public required ArenaLoadout Loadout { get; init; }
        public required long StartedAt { get; init; }
        public bool Over { get; set; }
        // A két játékos a helyén van-e már: a párosítás után HandRest.Seconds-ig még a régi helyükön vannak (HandRest.cs).
        public bool Placed { get; set; }
        // A tárgyak ennyivel a helyére tevés után jönnek, mindkét játékosnál ugyanannyival (ArenaRules.LoadoutDelayFor).
        public float LoadoutDelay { get; set; } = ArenaRules.LoadoutDelay;
        // Akit az ellenfele már eltalált (a kilépése feladás), és aki már mozdult (nem tétlen); DuelWatch.cs.
        public HashSet<ulong> Hurt { get; } = new();
        public HashSet<ulong> Active { get; } = new();
        // Az első bevitelükig, képkockánként (a játékossal együtt, hogy ne kelljen minden képkockán megkeresni).
        public Dictionary<ulong, (CCSPlayerController Player, IdleWatch Watch)> Idle { get; } = new();
        public HashSet<ulong> IdleWarned { get; } = new();
        // Akiről a botnak jeleztük, hogy AFK (ELO 2: ha ő veszít, nem számít; DuelWatch.cs).
        public HashSet<ulong> IdleSignaled { get; } = new();
        // A kezdés ideje a szerver órája szerint, a naplósor alakjában (a bot ebből tudja, melyik párbajról szól a jelzés).
        public string? StartClock { get; set; }
        public bool Forfeited { get; set; }
        // Hogyan indul: élesben P, a képkocka elején (FrameStart.cs); más csak a !proba-val (RoundTest.cs, DrawTest.cs).
        // Kellett-e a kezdésén javítani, és a próbázó kiosztása a számlálóban.
        public DrawMode Mode { get; init; } = DrawMode.P;
        public bool Repaired { get; set; }
        public Dictionary<ulong, DrawTest.Give> TestGives { get; } = new();
        // A bot ebben a párbajban egy felvételt játszik (!arnyek, Shadow.cs); különben null.
        public ShadowPlan? Shadow { get; init; }
        public ulong Other(ulong id) => id == A ? B : A;
    }

    private bool ArenaOn => Config.Arena.Mode == "instant";
    private List<ArenaSpots> _arenaList = new();
    private Matchmaker _matchmaker = new(4000);
    private readonly Dictionary<ulong, ArenaDuel> _duelOf = new();
    private readonly Dictionary<int, ulong> _arenaHolder = new();
    // A várakozó győztes kijelzett száma (a TAB-on még ez áll mellette): amíg vár, más pár nem kapja meg.
    private readonly Dictionary<ulong, int> _holderSlot = new();
    // Váltakozó helyszín (ArenaRules.PickArena): melyik arénában indult utoljára párbaj (sorszám), és a játékosok legutóbbi
    // arénái (a legutóbbi elöl). Pályánként (ResetArena).
    private readonly Dictionary<int, long> _arenaLastUsed = new();
    private long _arenaUseSeq;
    private readonly Dictionary<ulong, List<int>> _recentArenas = new();
    private readonly Dictionary<ulong, (int Arena, bool Ct, int Index)> _lastSpot = new();
    private readonly HashSet<int> _arenasUsed = new();
    private const int RecentArenaDepth = 2;
    private readonly Dictionary<ulong, (ArenaSpots Arena, SpawnSpot Spot, ArenaDuel Duel, ulong Opponent)> _placeOnSpawn = new();
    // A játékosok korábbi ellenfelei, a legutóbbi elöl (legfeljebb Matchmaker.RecentDepth): a párosító ebből tudja, kit
    // kapott nemrég (Matchmaker.cs).
    private readonly Dictionary<ulong, List<ulong>> _recentOpponents = new();
    // A párbaj vége utáni újraéledési szünetben lévők (ReturningPlayers.cs): a párosító nekik is „játszóként” számol.
    private readonly ReturningPlayers _returning = new();
    private float _mapStartedAt;
    private bool _mapEnding;
    // A pálya ideje lejárt, vagy !rtv-szavazás folyik (CheckMapTime): mióta (Server.CurrentTime), 0 = nincs.
    private float _mapVoteSince;
    // A szünetet a pálya idejének vége indította-e (nem egy !rtv-szavazás).
    private bool _mapVoteTimeUp;
    private readonly BotFiller _botFiller = new();
    private long _botNoTeamLoggedAt;
    private int _duelsStarted;
    private long _arenaReportAt;
    private readonly Dictionary<ulong, long> _visibilityLoggedAt = new();
    // A párbaj helyei a pálya teleportja után (aréna sorszáma → a valódi helyek; SpawnBoxes.cs), és ahova a párbajozót
    // tettük (a kimentéshez). Kezdődobozban mióta van (a nem párbajozó játékosnál a pálya teleportjának 1 mp jár).
    private Dictionary<int, ArenaSpots> _playArenas = new();
    private readonly Dictionary<ulong, SpawnSpot> _duelTarget = new();
    private readonly Dictionary<ulong, long> _inBoxSince = new();
    private readonly Dictionary<ulong, long> _equipWaitSince = new();
    private long _rescueLoggedAt;
    private int _rescued;
    private static long NowMs => Environment.TickCount64;

    private void LoadInstantArena()
    {
        if (!ArenaOn) return;
        _matchmaker = new Matchmaker();
        // A tényleges párosítási beállítások a naplóba (2026-12-08 óta állandók, Matchmaker.cs).
        Logger.LogInformation("CS2HUN: párosítás: a visszavágó előtt {Rematch:0.0} mp (sorozatban {Rematch2:0.0} mp), legfeljebb {Max:0.0} mp várakozás (utána bárki jöhet), {Priority:0.0} mp várakozás után elsőbbség, fair-ablak {GapBase} ELO + {GapGrowth} ELO/mp (a tudásérték szerint), az új párbaj a halál után {Respawn:0.0} mp.",
            _matchmaker.RematchWait(1) / 1000.0, _matchmaker.RematchWait(2) / 1000.0, Matchmaker.MaxWaitMs / 1000.0,
            Matchmaker.PriorityWaitMs / 1000.0, Matchmaker.GapBaseElo, Matchmaker.GapGrowthEloPerSec, Math.Max(0.05f, Config.Arena.RespawnDelaySeconds));
        // A WeaponPaints késleltetett, második skin-rátétele és a kés felvételekori cseréje ki (WeaponPaintsBridge: ettől
        // vette elő a játékos kétszer a fegyvert, ill. került kés a kézbe). Betöltés után (a WeaponPaints lehet, hogy utánunk
        // töltődik be) és minden pálya elején.
        After(3f, TuneWeaponPaints);
        // A neon tábla modelljének előtöltése (BrandModel.cs).
        LoadBrandModel();
        RegisterListener<Listeners.OnMapStart>(_ =>
        {
            After(1f, TuneWeaponPaints);
            After(1f, () => ArenaSafely(() => RemoveMapEquip(report: true)));
            ResetArena();
            ResetSpawnLook();
            _mapStartedAt = Server.CurrentTime;
            // A játékmód (köridő, pénz, csapatok…) a saját cfg-ből, a pálya indulása után (ahogy a K4-Arenas a sajátját, hogy
            // a játékmód alapbeállítása ne írja felül); a pálya entitásai a következő másodpercre készek.
            After(0.1f, () => Server.ExecuteCommand("exec cs2hun-arena.cfg"));
            After(1.0f, () => ArenaSafely(BuildArenas));
            After(3f, () => ArenaSafely(LogTeamLogos));
            // Az első kör, mielőtt a játékosok betöltenek (MatchStart.cs); a bemelegítés lezárása (Warmup.cs) 1 mp-nél van.
            AfterThisMap(FirstRoundAfterSeconds, () => ArenaSafely(() => StartFirstRound(attempt: 0)));
        });
        RegisterListener<Listeners.OnPlayerTakeDamagePre>(OnArenaDamage);
        // A pálya saját felszerelés-osztója (game_player_equip) ki, ha a kör újraindítása újra létrehozza (lásd RemoveMapEquip).
        RegisterListener<Listeners.OnEntitySpawned>(entity =>
        {
            if (entity.DesignerName == MapEquipClass) Server.NextFrame(() => ArenaSafely(() => RemoveMapEquip(report: false)));
        });
        RegisterListener<Listeners.OnTick>(Measure("aréna-képkocka", () =>
        {
            if (!MapReady) return;
            // A CS2 ne indítsa újra a meccset, amikor egy kiürült csapatba újra kerül valaki (lásd KeepMatchStarted).
            KeepMatchStarted();
            NoScopeTick();
            // A középső üzenetek minden képkockán újraküldve, hogy ne csukódjanak össze (CenterShow.cs).
            ArenaSafely(CenterTick);
        }).Invoke);
        RegisterEventHandler<EventPlayerDeath>((@event, _) =>
        {
            ArenaSafely(() => OnArenaDeath(@event));
            // Az ölésért járó pont után a TAB-sorrend (ArenaScoreboard.cs).
            Server.NextFrame(() => ArenaSafely(ReapplyArenaScores));
            return HookResult.Continue;
        });
        // Egy az egy ellen nincs assist: ha a CS2 mégis adna (lásd ResetDamageRecords), a halálhírből kivesszük,
        // mielőtt a játékosokhoz megy (Pre).
        RegisterEventHandler<EventPlayerDeath>((@event, _) =>
        {
            ArenaSafely(() =>
            {
                if (@event.Assister is null && !@event.Assistedflash) return;
                @event.Set("assister", -1);
                @event.Assistedflash = false;
            });
            return HookResult.Continue;
        }, HookMode.Pre);
        // A WeaponPaints születéskori kezelője helyett (SpawnLook.cs): előbb a kesztyű döntése, hogy a párbaj fegyvereinek
        // ideje (Duel.LoadoutDelay) a következő képkockán, az Equip-ben már ehhez igazodjon.
        RegisterEventHandler<EventPlayerSpawn>((@event, _) => { ArenaSafely(() => OnSpawnLook(@event)); return HookResult.Continue; });
        RegisterEventHandler<EventPlayerSpawn>((@event, _) => { ArenaSafely(() => OnArenaSpawn(@event)); return HookResult.Continue; });
        RegisterEventHandler<EventRoundStart>((_, _) => { ArenaSafely(OnArenaRoundStart); return HookResult.Continue; });
        // A kör vége a naplóba (az okával): így kiderül, ha a CS2 mégis újraindítja a kört (pl. „Meccs kezdetéig”).
        RegisterEventHandler<EventRoundEnd>((@event, _) =>
        {
            ArenaSafely(() => Logger.LogInformation("CS2HUN: aréna: kör vége (ok: {Reason}, {Message}), {Players} játékos.",
                @event.Reason, @event.Message ?? "", ArenaPlayers().Count()));
            return HookResult.Continue;
        });
        // Belépés: az ember előbb választ, játszik vagy néz (EntryFlow.cs); a bot rögtön a várakozók közé.
        LoadEntry();
        RegisterEventHandler<EventPlayerConnectFull>((@event, _) =>
        {
            if (@event.Userid is not { IsValid: true, IsHLTV: false } player) return HookResult.Continue;
            if (player.IsBot) After(2.0f, () => ArenaSafely(() => JoinArena(player, assignTeam: player.IsValid && ArenaRules.AssignOnConnect((int)player.Team))));
            else ArenaSafely(() => EnterServer(player));
            return HookResult.Continue;
        });
        RegisterEventHandler<EventPlayerDisconnect>((@event, _) =>
        {
            if (@event.Userid is { IsValid: true } player)
            {
                ArenaSafely(() => LeaveArena(ArenaId(player)));
                ArenaSafely(() => ShadowLeft(ArenaId(player)));
                _scoreArena.Remove(ArenaId(player));
                ForgetSpawnLook(ArenaId(player));
                _joinWhenBuilt.Remove(ArenaId(player));
                _welcomeAfterEntry.Remove(player.SteamID);
            }
            return HookResult.Continue;
        });
        RegisterEventHandler<EventPlayerTeam>((@event, _) =>
        {
            var player = @event.Userid;
            if (player is not { IsValid: true, IsHLTV: false }) return HookResult.Continue;
            if (ArenaRules.LeavesOnTeamChange(@event.Team))
            {
                // Nézőnek vagy csapat nélkül (pl. az admin !hide-ja, a SimpleAdmin css_hide): kikerül a párosításból, és
                // amíg maga nem választ csapatot, nem is kerül vissza (ArenaRules.cs).
                ArenaSafely(() => LeaveArena(ArenaId(player)));
                // A néző TAB-ján ne maradjon ott a régi aréna („[ARÉNA 2] Rupa” nézőként; a tulajdonos képe, 2026-12-04).
                // A következő képkockára a játékos ki is léphetett (2026-12-06, a naplóban: „Schema target points to null”).
                Server.NextFrame(() => ArenaSafely(() =>
                {
                    if (!player.IsValid) return;
                    ClearArenaTag(player);
                    ClearArenaScore(player);
                }));
            }
            else
            {
                Server.NextFrame(() => ArenaSafely(() => KeepOut(player)));
                After(0.5f, () => ArenaSafely(() => JoinArena(player)));
            }
            return HookResult.Continue;
        });
        // A csapatot a rendszer osztja: kézzel csak nézőnek lehet menni (és onnan vissza).
        AddCommandListener("jointeam", OnArenaJoinTeam);
        // Csak ebben az üzemmódban: „k4” módban ezek a K4-Arenas parancsai.
        AddCommand("css_afk", "Szünet: nem kapsz ellenfelet (újra beírva vége)", OnArenaAfk);
        // !guns: a fegyverválasztó (WeaponMenu.cs).
        LoadWeaponMenu();
        // Feladás, tétlenség, a párbaj kezdetének jelzése a botnak (DuelWatch.cs).
        LoadDuelWatch();
        // !párbaj, !duel, !challenge: kihívás a játékban (DuelChallenge.cs).
        LoadDuelChallenge();
        // A párbajok kezdése a képkocka elején (FrameStart.cs), és az összehasonlító próbája (!proba, root admin; RoundTest.cs).
        LoadFrameStart();
        LoadRoundTest();
        // A pályák, ahol tud / nem tud bot belépni (NoBotMaps.cs).
        LoadBotMaps();
        foreach (var (name, key) in K4OnlyCommands)
        {
            AddCommand($"css_{name}", "A saját arénában nincs (elmondja, mi van helyette)", (player, _) =>
            {
                if (player is { IsValid: true, IsBot: false }) player.PrintToChat(Msg(key, name));
            });
        }
        AddTimer(0.25f, Measure("aréna-ütem", () => ArenaSafely(ArenaTick)), TimerFlags.REPEAT);
        // A CS2HUN.HU felirat csillanása (ArenaBranding.cs).
        AddTimer(1f / 32f, Measure("csillanás", BrandSparkleTick), TimerFlags.REPEAT);
        if (MapReady)
        {
            _mapStartedAt = Server.CurrentTime;
            Server.NextFrame(() => ArenaSafely(BuildArenas));
        }
        // A páncél nélküli körök száma (alapból a 3 Pistol kör): a naplóból látszik, hogy a szerver a kód köreit használja.
        Logger.LogInformation("CS2HUN: saját aréna bekapcsolva (azonnali új ellenfél, {Rounds} körtípus; {NoArmor} körben nincs páncél).",
            Config.Arena.Rounds.Count, Config.Arena.Rounds.Count(r => !r.Armor));
    }

    // A hívás helye (fájl:sor) a fordítótól jön: a névtelen függvények neve (pl. „<LoadInstantArena>b__26”) nem mondja meg,
    // hol volt a hiba (2026-12-05, élő napló).
    private bool? _deferredSkinOff;
    private bool? _knifePickupOff;

    private void TuneWeaponPaints()
    {
        var off = WeaponPaintsBridge.DisableDeferredSkin();
        if (_deferredSkinOff != off)
        {
            _deferredSkinOff = off;
            if (off) Logger.LogInformation("CS2HUN: a WeaponPaints késleltetett skin-rátétele kivéve (a fegyver egyszer kerül elő).");
            else Logger.LogWarning("CS2HUN: a WeaponPaints késleltetett skin-rátételét nem sikerült kivenni; a fegyver kétszer kerülhet elő.");
        }
        var knifeOff = WeaponPaintsBridge.DisableKnifePickupRefresh();
        if (_knifePickupOff != knifeOff)
        {
            _knifePickupOff = knifeOff;
            if (knifeOff) Logger.LogInformation("CS2HUN: a WeaponPaints kés-felvételkori cseréje (USP + slot3) kivéve (nem kerül kés a kézbe).");
            else Logger.LogWarning("CS2HUN: a WeaponPaints kés-felvételkori cseréjét nem sikerült kivenni; kés kerülhet a kézbe.");
        }
        // A születéskori kesztyű-újraírás helyett a CS2HUN dönt (SpawnLook.cs).
        TakeOverSpawnLook();
    }

    // A pálya saját felszerelés-osztója ki (2026-12-06, a tulajdonos: „am_winterbound pályán ritkán még előfordul, hogy
    // először a kést veszi elő, vagy … kétszer veszi elő a fegyvert”): az aim-pályák gyakran tesznek a pályára
    // game_player_equip-et, ami születéskor kést/fegyvert ad, a CS2HUN kiosztása előtt. Ettől a skinplugin is cserélt
    // (kés → USP + új kés + slot3), és a kör fegyvere után kés került a kézbe, vagy többször húzódott elő valami. Az arénában
    // minden tárgyat a CS2HUN ad, a pályáé nem kell. report: a pálya elején egyszer a naplóba, mi volt a pályán.
    private const string MapEquipClass = "game_player_equip";
    private int _mapEquipRemoved;

    private void RemoveMapEquip(bool report)
    {
        var removed = 0;
        foreach (var equip in Utilities.FindAllEntitiesByDesignerName<CBaseEntity>(MapEquipClass))
        {
            if (!equip.IsValid) continue;
            equip.Remove();
            removed += 1;
        }
        _mapEquipRemoved += removed;
        if (!report) return;
        var strips = Utilities.FindAllEntitiesByDesignerName<CBaseEntity>("player_weaponstrip").Count();
        var clientCommands = Utilities.FindAllEntitiesByDesignerName<CBaseEntity>("point_clientcommand").Count();
        Logger.LogInformation("CS2HUN: {Map}: a pálya felszerelés-osztói: {Equip} game_player_equip (kivéve), {Strip} player_weaponstrip, {ClientCommand} point_clientcommand.",
            Server.MapName, _mapEquipRemoved, strips, clientCommands);
    }

    private void ArenaSafely(Action action, [CallerFilePath] string file = "", [CallerLineNumber] int line = 0)
    {
        try
        {
            action();
        }
        catch (Exception error)
        {
            Logger.LogWarning("CS2HUN: aréna-hiba ({Where}, hívás: {File}:{Line}, {Kind}: {Text}); a játék megy tovább.",
                error.TargetSite?.Name ?? "?", Path.GetFileName(file), line, LogSafe(error.GetType().Name), LogSafe(error.Message));
        }
    }

    // A telepítő ellenőrzése az „error/fail/exception/unable/denied” szavakat a plugin hibájának venné (és a telepítés piros
    // lenne): ezekbe egy kötőjel kerül (pl. „NullReferenceE-xception”), a szöveg így is olvasható.
    private static string LogSafe(string text) =>
        Regex.Replace(text, "(?i)error|fail|exception|unable|denied", m => m.Value.Insert(1, "-"));

    private void ResetArena()
    {
        _arenaList = new List<ArenaSpots>();
        _joinWhenBuilt.Clear();
        _matchmaker.Clear();
        _duelOf.Clear();
        _arenaHolder.Clear();
        _holderSlot.Clear();
        _arenaLastUsed.Clear();
        _arenaUseSeq = 0;
        _recentArenas.Clear();
        _lastSpot.Clear();
        _arenasUsed.Clear();
        _equipToken.Clear();
        _handRest.ClearPlayers();
        _mapEquipRemoved = 0;
        _placeOnSpawn.Clear();
        _scoreArena.Clear();
        _mapEnding = false;
        _mapVoteSince = 0;
        ResetMapVotePause();
        _frameStart.Clear();
        ResetRoundTest();
        ResetShadow(newMap: true);
        // Pályaváltáskor a CS2 kiteszi a botot: nulláról indulunk, hogy a bot_quota tényleg változzon (BotFiller.cs).
        _botFiller.Reset();
        ResetNoBotMap();
        if (Config.Arena.FillBot) Server.ExecuteCommand("bot_quota 0");
        _visibilityLoggedAt.Clear();
        _playArenas = new Dictionary<int, ArenaSpots>();
        _spawnBoxes = SpawnBoxes.Empty;
        _duelTarget.Clear();
        _inBoxSince.Clear();
        _equipWaitSince.Clear();
        _rulesProxy = null;
        // A pályaváltás az entitásokat úgyis törli; a lista ürül.
        _brandTexts.Clear();
        _brandSparkles.Clear();
    }

    private void BuildArenas()
    {
        var spots = new List<SpawnSpot>();
        var id = 0;
        foreach (var (name, ct) in new[] { ("info_player_counterterrorist", true), ("info_player_terrorist", false) })
        {
            foreach (var spawn in Utilities.FindAllEntitiesByDesignerName<SpawnPoint>(name))
            {
                if (spawn.AbsOrigin is not { } origin) continue;
                spots.Add(new SpawnSpot(id++, ct, origin.X, origin.Y, origin.Z, spawn.AbsRotation?.Y ?? 0));
            }
        }
        _arenaList = ArenaLayout.Build(spots);
        // A párbajhoz a valódi helyek: ahol a kezdőpont a pálya alatti kezdődobozban van, ott oda, ahova a pálya
        // teleportja dobná (SpawnBoxes.cs); a plugin egyenesen oda teszi a játékost.
        _playArenas = EffectiveArenas(_arenaList, destYaw: true).ToDictionary(a => a.Number);
        Logger.LogInformation("CS2HUN: {Map}: {Arenas} aréna ({Spots} kezdőpontból){Boxes}.", Server.MapName, _arenaList.Count, spots.Count,
            _teleportedSpawns > 0 ? $"; {_teleportedSpawns} kezdőpont a pálya alatti dobozban ({_spawnBoxes.WithSpawnCount} kezdődoboz): a játékos egyenesen az arénába kerül" : "");
        // A CS2HUN.HU felirat az arénák fölé (ArenaBranding.cs).
        PlaceBranding();
        // Aki már fent van (pl. újratöltés), a várakozók közé.
        foreach (var player in ArenaPlayers()) JoinArena(player);
        // És aki közben kért játékot.
        foreach (var early in _joinWhenBuilt.ToList())
        {
            if (ArenaPlayer(early) is { } player) JoinArena(player, assignTeam: true, "a pálya elkészült");
        }
        _joinWhenBuilt.Clear();
    }

    // A rendszerben játszók: emberek és botok (a botok a páratlan létszámhoz), nézők nélkül.
    private static IEnumerable<CCSPlayerController> ArenaPlayers() =>
        Utilities.GetPlayers().Where(p => p is { IsValid: true, IsHLTV: false } && p.Connected == PlayerConnectedState.Connected
            && p.Team is CsTeam.Terrorist or CsTeam.CounterTerrorist);

    private static bool InTeam([NotNullWhen(true)] CCSPlayerController? player) =>
        player is { IsValid: true } && ArenaRules.Playing((int)player.Team);

    private CCSPlayerController? ArenaPlayer(ulong id) =>
        Utilities.GetPlayers().FirstOrDefault(p => p is { IsValid: true } && ArenaId(p) == id);

    // Botoknak nincs SteamID-juk: helyette a játékos-hely (a 64 bites tartomány elején, ütközés nélkül).
    private static ulong ArenaId(CCSPlayerController player) => player.IsBot ? (ulong)player.Slot + 1 : player.SteamID;

    private int ArenaElo(ulong id) => _stats.TryGetValue(id, out var stats) && stats.Elo is int elo ? elo : 0;

    // A párosítás értéke (ELO 3, 2026-12-08): a bot tudásértéke (mmr); régebbi botnál a látható ELO; akit még nem ismer
    // (épp belépett, a statisztikája még úton van), az új játékosok kezdőértéke (500), nem a 0 (így nem a legkezdőbbek ellen).
    public const int ArenaMmrDefault = 500;

    private int ArenaMmr(ulong id) => _stats.TryGetValue(id, out var stats) ? stats.Mmr ?? stats.Elo ?? ArenaMmrDefault : ArenaMmrDefault;

    // A várakozók közé. Ember csak akkor, ha játékot kért (EntryDesk.cs). Csapatot (T) csak az kap, aki most kérte
    // (assignTeam): a néző és a csapat nélküli játékos (pl. az admin !hide után) a párbaj végén nem kerül vissza magától.
    private void JoinArena(CCSPlayerController player, bool assignTeam = false, string how = "csapatba került")
    {
        if (!player.IsValid) return;
        if (!player.IsBot)
        {
            var me = ArenaId(player);
            if (!_entry.MayPlay(me)) return;
            // A párbaja közben kérte, hogy utána nézhessen.
            if (_entry.WatchesNext(me) && !_duelOf.ContainsKey(me))
            {
                ChooseWatch(player, "a párbaja után");
                return;
            }
            // A pálya arénái még nem készek: a BuildArenas veszi fel.
            if (_arenaList.Count == 0 && assignTeam) _joinWhenBuilt.Add(me);
        }
        if (_arenaList.Count == 0) return;
        // Pályaváltás után még szünetel (DuelWatch.cs): magától nem kerül be, csak ha ő kéri.
        if (!assignTeam && _idleBreak.TryGetValue(ArenaId(player), out var rest) && rest.WaitingForMap) return;
        switch (ArenaRules.Join((int)player.Team, assignTeam))
        {
            case ArenaJoin.Skip:
                return;
            case ArenaJoin.AssignTeamThenQueue:
                // Csapatválasztás helyett: a rendszer teszi be (az aréna úgyis eldönti, ki melyik oldalon áll).
                player.ChangeTeam(CsTeam.Terrorist);
                break;
        }
        var id = ArenaId(player);
        EndIdleBreak(player, how);
        if (_duelOf.ContainsKey(id) || _matchmaker.Contains(id)) return;
        _matchmaker.Enqueue(id, ArenaMmr(id), null, NowMs, bot: player.IsBot, recent: RecentOpponents(id));
        SchedulePairing();
        // Amíg nem jön ellenfél, középen kint marad (CenterShow.cs; legfeljebb 2 percig), hogy látszódjon, mi történik. Aki
        // rögtön párt kapott (a következő képkockán), annál nem villan fel: nála mindjárt a párbaj kártyája jön.
        if (!player.IsBot) AfterThisMap(WaitingCardAfterSeconds, () => ArenaSafely(() => ShowWaiting(player, id)));
    }

    private const float WaitingCardAfterSeconds = 0.1f;

    private void ShowWaiting(CCSPlayerController player, ulong id)
    {
        if (!player.IsValid || ArenaId(player) != id || !_matchmaker.Contains(id)) return;
        if (HudFor(player))
        {
            ShowHudWaiting(player, id);
            return;
        }
        var waiting = ArenaBanner.Waiting(Localizer["cs2hun.arena_waiting_eyebrow"].Value, Localizer["cs2hun.arena_waiting"].Value, 120);
        // Az ellenfél megtalálása után is, amíg a helyükre nem kerülnek: így a párbaj kártyája ugyanabban a dobozban jön.
        ShowCenter(player, waiting, () => _matchmaker.Contains(id) || (_duelOf.TryGetValue(id, out var duel) && !duel.Placed));
    }

    // Vissza a várakozók közé a régi helyére (a várakozás kezdete marad), azonnali újrapróba és új kártya nélkül.
    private void Requeue(CCSPlayerController player, long since)
    {
        if (!player.IsValid || _arenaList.Count == 0 || !InTeam(player)) return;
        var id = ArenaId(player);
        if (_duelOf.ContainsKey(id) || _matchmaker.Contains(id) || (!player.IsBot && !_entry.MayPlay(id))) return;
        _matchmaker.Enqueue(id, ArenaMmr(id), null, since, bot: player.IsBot, recent: RecentOpponents(id));
    }

    private void LeaveArena(ulong id)
    {
        // A tétlenség miatti szünet nem feladás (DuelWatch.cs).
        var idleMove = _idleMoved.Remove(id);
        // A !párbaj-kérései elmaradnak (DuelChallenge.cs).
        DropInvites(id);
        _matchmaker.Remove(id);
        _returning.Remove(id);
        _placeOnSpawn.Remove(id);
        _equipToken.Remove(id);
        _handRest.Forget(id);
        ReleaseHold(id);
        if (_duelOf.TryGetValue(id, out var duel))
        {
            // Sérülten kilép, nézőnek megy (!afk is): vereség az ELO-ban (DuelWatch.cs).
            if (!idleMove) TryForfeit(duel, id);
            EndDuel(duel, winner: duel.Other(id), requeueDelay: Config.Arena.RespawnDelaySeconds);
        }
        // Aki kiszáll, annak a tétlen ideje nulláról indul, ha visszajön.
        _idleTally.Remove(id);
    }

    private void ClearArenaTag(CCSPlayerController player)
    {
        if (!Config.Arena.ClanTags || !player.IsValid || player.Team is CsTeam.Terrorist or CsTeam.CounterTerrorist || player.Clan.Length == 0) return;
        player.Clan = "";
        Utilities.SetStateChanged(player, "CCSPlayerController", "m_szClan");
    }

    private HookResult OnArenaJoinTeam(CCSPlayerController? player, CommandInfo info)
    {
        if (player is not { IsValid: true } || !ArenaOn) return HookResult.Continue;
        var target = info.ArgCount >= 2 && int.TryParse(info.GetArg(1), out var team) ? team : -1;
        // A belépő gépe a betöltéskor magától is küldhet csapatválasztást: az nem az ő döntése (EntryDesk.SettleMs).
        if (_entry.Settling(ArenaId(player), NowMs)) return HookResult.Handled;
        if (target == (int)CsTeam.Spectator)
        {
            // Nézőnek menni mindig lehet; párbaj közben a párbaj végén (EntryFlow.cs). A csapatot a plugin váltja.
            ArenaSafely(() =>
            {
                if (_entry.Of(ArenaId(player)) == EntryChoice.Watching && !InTeam(player)) return;
                if (!WatchAfterThisDuel(player)) ChooseWatch(player, "csapatválasztó");
            });
            return HookResult.Handled;
        }
        if (player.Team is CsTeam.Terrorist or CsTeam.CounterTerrorist) return HookResult.Handled;
        // Tétlenség miatt szünetelt az előző pályán, és még tölt: marad a szüneten (IdleBreak.WaitingForMap).
        if (_idleBreak.TryGetValue(ArenaId(player), out var rest) && rest.WaitingForMap)
        {
            Logger.LogInformation("CS2HUN: aréna: {Name} csapatválasztása a pálya betöltésekor nem hozza vissza a szünetről.", player.PlayerName);
            return HookResult.Handled;
        }
        // Nézőből / csapat nélkül: beléphet (maga kérte), és a várakozók közé kerül. Hogy melyik oldalra, azt a párbaj dönti el.
        ArenaSafely(() => ChoosePlay(player, "csapatválasztó"));
        return HookResult.Handled;
    }

    private void ArenaTick()
    {
        if (!MapReady) return;
        EntryDeskTick(NowMs);
        if (_arenaList.Count == 0) return;
        CheckMapTime();
        if (_mapEnding || _mapVoteSince > 0) return;
        var now = NowMs;
        ExpireInvites(now);
        // A túl hosszú párbaj döntetlen: mindketten új ellenfelet kapnak.
        var limit = Math.Clamp(Config.Arena.DuelSeconds, 15, 600) * 1000L;
        foreach (var duel in _duelOf.Values.Distinct().Where(d => !d.Over && now - d.StartedAt > limit).ToList())
        {
            EndDuel(duel, winner: null, requeueDelay: 0, DuelEnd.TimeUp);
        }
        // Aki a párbajaiban sokáig nem mozdul, szünetre kerül (DuelWatch.cs).
        WatchIdle();
        WatchIdleReturn(now);
        // Aki a pálya alatti kezdődobozban ragadt, a helyére (SpawnBoxes.cs).
        RescueFromSpawnBoxes(now);
        foreach (var player in ArenaPlayers())
        {
            if (_duelOf.ContainsKey(ArenaId(player)) && player.PlayerPawn.Value is { IsValid: true } pawn && player.PawnIsAlive)
            {
                KeepVisible(player, pawn, checkModel: false);
            }
        }
        PairWaiting(now);
        FillBot();
        ReportArena(now);
    }

    // A várakozók párosítása: a 0,25 mp-es ütemben és rögtön, amikor valaki a várakozók közé kerül (a következő
    // képkockán; 2026-12-04, a tulajdonos: „gyorsabb, gördülékenyebb játékostalálás”).
    private void PairWaiting(long now)
    {
        if (_mapEnding || _mapVoteSince > 0 || _matchmaker.Count < 2) return;
        var free = FreeArenas().Count;
        // A /kihívás párjai előre (ChallengeSync.cs); aki a párjára vár, nem kap más ellenfelet.
        var (challengePairs, challengeHold) = ChallengePairing();
        // Utánuk a !párbaj-jal kért párok (DuelChallenge.cs).
        var (invitePairs, inviteHold) = InvitePairing();
        challengePairs.AddRange(invitePairs);
        challengeHold.UnionWith(inviteHold);
        // Aki a menüt nézi, nem kap ellenfelet (csak akit kihívott, vagy aki őt hívta ki: Hud/HudMenuSessions.cs).
        challengeHold.UnionWith(HudMenuHold());
        // A párbaj vége utáni 1 mp-es szünetben lévők is (ReturningPlayers.cs): különben ilyenkor úgy tűnik, senki más nincs.
        var othersPlaying = _duelOf.Values.Any(d => !d.Over) || _returning.Any(now, _matchmaker.Contains);
        // A most párbajozó emberek párosítási értéke: a fair párosításhoz (Matchmaker: érdemes-e pár mp-et várni egy közelebbire).
        var playingElos = _duelOf.Where(d => !d.Value.Over && ArenaPlayer(d.Key) is { IsBot: false }).Select(d => ArenaMmr(d.Key)).ToList();
        // A várakozás kezdete: ha a pár mégsem kap arénát, ugyanezzel kerül vissza (lásd StartDuel).
        var since = _matchmaker.Ids.ToDictionary(id => id, id => _matchmaker.SinceOf(id) ?? now);
        // A !guns választás (2026-12-09): akinek nincs közös bekapcsolt köre, azt lehetőleg nem párosítja össze.
        var pairs = _matchmaker.TakePairs(free + _arenaHolder.Count, now, challengePairs, challengeHold, othersPlaying, playingElos,
            compatible: (x, y) => ArenaLoadouts.AnyCommon(ArenaRounds, r => AllowsRound(x, r), r => AllowsRound(y, r)));
        // Akik most párt kaptak, azok kijelzett száma (várakozó győztesként) már senkit sem véd: így ha két párbaj egyszerre ér
        // véget, a két új pár az 1-es és 2-es számot kapja, nem a 3-ast (ArenaRules.PairSlot).
        foreach (var (a, b) in pairs)
        {
            _holderSlot.Remove(a);
            _holderSlot.Remove(b);
        }
        foreach (var (a, b) in pairs)
        {
            ArenaSafely(() => CloseHudMenuForDuel(a));
            ArenaSafely(() => CloseHudMenuForDuel(b));
            StartDuel(a, b, since.GetValueOrDefault(a, now), since.GetValueOrDefault(b, now));
            if (invitePairs.Contains((a, b)) || invitePairs.Contains((b, a))) AnnounceInviteDuel(a, b);
            else if (challengePairs.Contains((a, b)) || challengePairs.Contains((b, a))) AnnounceChallengeDuel(a, b);
        }
    }

    // Párbajban van, vagy a párbaja után mindjárt visszajön (a !párbaj és a /kihívás párja erre vár, nem kap mást).
    private bool InPlay(ulong id, long now) => (_duelOf.TryGetValue(id, out var duel) && !duel.Over) || _returning.Contains(id, now);

    private IReadOnlyList<ulong>? RecentOpponents(ulong id) => _recentOpponents.TryGetValue(id, out var list) ? list : null;

    private void RememberOpponent(ulong id, ulong opponent)
    {
        if (!_recentOpponents.TryGetValue(id, out var list)) _recentOpponents[id] = list = new List<ulong>();
        list.Insert(0, opponent);
        if (list.Count > Matchmaker.RecentDepth) list.RemoveRange(Matchmaker.RecentDepth, list.Count - Matchmaker.RecentDepth);
    }

    private IEnumerable<int> RecentArenas(ulong id) => _recentArenas.TryGetValue(id, out var list) ? list : Enumerable.Empty<int>();

    private void RememberArena(ulong id, int arena)
    {
        if (!_recentArenas.TryGetValue(id, out var list)) _recentArenas[id] = list = new List<int>();
        list.Remove(arena);
        list.Insert(0, arena);
        if (list.Count > RecentArenaDepth) list.RemoveRange(RecentArenaDepth, list.Count - RecentArenaDepth);
    }

    // A győztes már nem vár az arénájában (új párbaj, kilépés): az aréna és a kijelzett száma felszabadul.
    private void ReleaseHold(ulong id)
    {
        foreach (var held in _arenaHolder.Where(h => h.Value == id).Select(h => h.Key).ToList()) _arenaHolder.Remove(held);
        _holderSlot.Remove(id);
    }

    private bool _pairScheduled;

    private void SchedulePairing()
    {
        if (_pairScheduled) return;
        _pairScheduled = true;
        Server.NextFrame(() => ArenaSafely(() =>
        {
            _pairScheduled = false;
            if (MapReady && _arenaList.Count > 0) PairWaiting(NowMs);
        }));
    }

    // Páratlan létszámnál egy bot (hogy egyedül is legyen ellenfél); páros létszámnál nincs bot.
    private void FillBot()
    {
        // Terheléses próba alatt a bot_quota a próbáé (LoadTest.cs); a botok csapatba tétele (lent) akkor is kell.
        if (LoadTestHoldsBots())
        {
            PutBotsInTeams(Utilities.GetPlayers().Where(p => p is { IsValid: true, IsBot: true, IsHLTV: false }).ToList());
            return;
        }
        if (!Config.Arena.FillBot) return;
        var humans = ArenaPlayers().Count(p => !p.IsBot);
        var bots = Utilities.GetPlayers().Where(p => p is { IsValid: true, IsBot: true, IsHLTV: false }).ToList();
        var quota = BotQuota();
        // Aki a menüt nézi, most nem ellenfél: ha emiatt marad valaki pár nélkül, neki is kell bot (fordítva nem küldjük el a
        // botot, hogy a menü bezárása után ne kelljen várni rá).
        var active = humans - HudMenuAway(NowMs);
        var (action, wanted) = _botFiller.Decide(active % 2 == 1 ? active : humans, quota, bots.Count, NowMs);
        switch (action)
        {
            case BotAction.SetQuota:
                Server.ExecuteCommand($"bot_quota {wanted}");
                break;
            case BotAction.Toggle:
                Logger.LogWarning("CS2HUN: aréna: bot kellene ({Humans} ember), de nem lépett be (bot_quota {Quota}); újra beállítva ({Attempt}. próba).",
                    humans, quota, _botFiller.Attempts);
                // A következő negyedmásodpercben a bot_quota újra 1 lesz (SetQuota): a játék ettől hozza a botot.
                Server.ExecuteCommand("bot_quota 0");
                break;
            case BotAction.AddBot:
                Logger.LogWarning("CS2HUN: aréna: bot kellene ({Humans} ember), de a bot_quota beállítása után sem lépett be; bot_add_t ({Attempt}. próba).",
                    humans, _botFiller.Attempts);
                Server.ExecuteCommand("bot_add_t");
                break;
        }
        // Ha ez sem segít, a pályán nem tud bot lenni: egyedül lévő játékosnál pályaváltás, különben szól (NoBotMaps.cs).
        WatchNoBotMap(humans, bots.Count, wanted, action, NowMs);
        PutBotsInTeams(bots);
    }

    // A csapat nélküli vagy néző bot nem kap ellenfelet: csapatba tesszük (a párosító onnan veszi fel).
    private void PutBotsInTeams(List<CCSPlayerController> bots)
    {
        foreach (var bot in bots.Where(b => !ArenaRules.Playing((int)b.Team)))
        {
            bot.ChangeTeam(CsTeam.Terrorist);
            var now = NowMs;
            if (now - _botNoTeamLoggedAt < 60_000) continue;
            _botNoTeamLoggedAt = now;
            Logger.LogInformation("CS2HUN: aréna: a bot ({Name}) csapat nélkül volt, csapatba téve.", bot.PlayerName);
        }
    }

    private static int BotQuota()
    {
        try
        {
            return ConVar.Find("bot_quota")?.GetPrimitiveValue<int>() ?? -1;
        }
        catch (Exception)
        {
            return -1;
        }
    }

    // Percenként egy összesítő sor a naplóba (a console művelet mutatja): hány párbaj indult, ki vár, hány aréna van.
    private void ReportArena(long now)
    {
        if (now < _arenaReportAt) return;
        _arenaReportAt = now + 60_000;
        ReportHud();
        ReportEntry();
        var players = ArenaPlayers().ToList();
        if (players.Count == 0 && _duelsStarted == 0) return;
        Logger.LogInformation("CS2HUN: aréna az utolsó percben: {Duels} párbaj indult, {Decals} folttörlés, {Rescued} kimentés a kezdődobozból, {Commence} kimaradt újraindítás; most {Active} párbaj, {Waiting} várakozó, {Players} játékos ({Bots} bot, bot_quota {Quota}), {Arenas} aréna (ebből {Used} különbözőben indult párbaj), {KnifeFixes} késről fegyverre váltás, {Repaired} javított párbajkezdés, {Late} párbajnál kesztyű miatt később jövő fegyver, {Rested} győztes keze pihent az új fegyver előtt (legrövidebb {RestMin} ms), {RestMissed} nem; várakozás a sorban (emberek, a halál utáni {Respawn:0.0} mp nélkül): {Waits} párosítás, átlag {WaitAvg:0.0} mp, leghosszabb {WaitMax:0.0} mp, {Target:0} mp fölött {WaitsOverTarget}, {Limit:0} mp fölött {WaitsLong}; visszavágó {Rematches} ({ThirdInRow} harmadszor egymás után, {HumanDuels} emberi párbajból); pálya: {Map}.",
            _duelsStarted, _decalClears, _rescued, _commenceSkipped, _duelOf.Values.Distinct().Count(d => !d.Over), _matchmaker.Count, players.Count, players.Count(p => p.IsBot), BotQuota(), _arenaList.Count, _arenasUsed.Count, _knifeFixes, _startsRepaired, _lateLoadouts, _handRest.Rested, _handRest.ShortestMs, _handRest.Missed,
            Math.Max(0.05f, Config.Arena.RespawnDelaySeconds), _waits, _waits > 0 ? _waitSumMs / 1000.0 / _waits : 0.0, _waitMaxMs / 1000.0,
            TargetWaitMs / 1000.0, _waitsOverTarget, LongWaitMs / 1000.0, _waitsLong, _rematches, _thirdInRow, _humanDuels, Server.MapName);
        _duelsStarted = 0;
        _rematches = 0;
        _thirdInRow = 0;
        _humanDuels = 0;
        _waits = 0;
        _waitsOverTarget = 0;
        _waitsLong = 0;
        _waitSumMs = 0;
        _waitMaxMs = 0;
        _decalClears = 0;
        _rescued = 0;
        _commenceSkipped = 0;
        _arenasUsed.Clear();
        _knifeFixes = 0;
        _startsRepaired = 0;
        _lateLoadouts = 0;
        _handRest.ResetCounts();
    }

    // Mennyit várt az ember a sorban a párbaja előtt (a percenkénti naplósorba). A két határ a tulajdonosé (2026-12-08):
    // „ne menjen 5 mp fölé, sőt jó lenne, ha mindig 1,5–2 mp lenne”.
    private const long TargetWaitMs = 2000;
    // A párok váltakozása (2026-12-15, a tulajdonos: „négy játékosnál … ugyanaz a két játékos kerül egymás ellen”): két ember
    // párbajai közül hány volt visszavágó (ugyanaz, mint az előző), és ebből hány legalább a harmadik egymás után.
    private int _humanDuels;
    private int _rematches;
    private int _thirdInRow;
    private const long LongWaitMs = 5000;
    private int _waits;
    private int _waitsOverTarget;
    private int _waitsLong;
    private long _waitSumMs;
    private long _waitMaxMs;

    private void NoteWait(CCSPlayerController player, long since)
    {
        if (player.IsBot) return;
        var waited = Math.Max(0, NowMs - since);
        _waits += 1;
        _waitSumMs += waited;
        if (waited > _waitMaxMs) _waitMaxMs = waited;
        if (waited > TargetWaitMs) _waitsOverTarget += 1;
        if (waited > LongWaitMs) _waitsLong += 1;
    }

    private List<ArenaSpots> FreeArenas()
    {
        var busy = _duelOf.Values.Where(d => !d.Over).Select(d => d.Arena.Number).ToHashSet();
        busy.UnionWith(_arenaHolder.Keys);
        return _arenaList.Where(a => !busy.Contains(a.Number)).ToList();
    }

    private void StartDuel(ulong a, ulong b, long sinceA, long sinceB)
    {
        var playerA = ArenaPlayer(a);
        var playerB = ArenaPlayer(b);
        if (!InTeam(playerA) || !InTeam(playerB))
        {
            // Közben kilépett vagy nézőnek ment (pl. !hide): a másik visszamegy a várakozók közé. Csapaton kívüli
            // játékost nem teszünk párbajba: a T/CT-be váltott, de csapat nélküli testű játékost a többiek nem látták.
            if (InTeam(playerA)) Requeue(playerA, sinceA);
            if (InTeam(playerB)) Requeue(playerB, sinceB);
            return;
        }
        // Aréna: mindig a legkisebb sorszámú szabad (a tulajdonos, 2026-11-08: ketten az 5-ös arénában voltak, nem az
        // 1-esben). A győztes arénája (ahol vár) is szabadnak számít ennél a párnál, de csak akkor marad ott, ha nincs
        // kisebb szabad: 2026-12-04, a tulajdonos képe: ketten játszottak, mégis a 2-es arénában, mert a győztes korábban
        // ott nyert, és az aréna az övé maradt („mindig a legkevesebb aréna legyen legfelül, vagyis aréna 1”). Más
        // győztes arénájába nem kerül senki.
        // 2026-12-06 óta (RotateArenas) a pályán a hely váltakozik (a tulajdonos: „mindig csak egy helyre dobja be az
        // embereket”), a kijelzett szám (Slot) marad a legkisebb szabad: a TAB-on az 1-es aréna van felül.
        var active = _duelOf.Values.Where(d => !d.Over).Distinct().ToList();
        var number = Config.Arena.RotateArenas
            ? ArenaRules.PickArena(_arenaList.Select(x => x.Number), active.Select(d => d.Arena.Number), _arenaHolder, a, b,
                _arenaLastUsed, RecentArenas(a).Concat(RecentArenas(b)).ToHashSet(), Random.Shared)
            : ArenaRules.PairArena(_arenaList.Select(x => x.Number), active.Select(d => d.Arena.Number), _arenaHolder, a, b);
        var slot = ArenaRules.PairSlot(active.Select(d => d.Slot).Concat(_holderSlot.Where(h => h.Key != a && h.Key != b).Select(h => h.Value)));
        ReleaseHold(a);
        ReleaseHold(b);
        // Árnyék-próba (Shadow.cs): a felvétel arénája, köre és oldala; máskor null.
        var shadow = PlanShadow(playerA, playerB);
        if (shadow != null) number = shadow.Recording.Arena;
        var arena = number is int n ? _arenaList.FirstOrDefault(x => x.Number == n) : null;
        if (arena == null)
        {
            // Nincs aréna ennek a párnak (pl. kevés arénás pályán sok játékos, és a szabadnak számolt aréna egy másik
            // várakozó győztesé): vissza a várakozók közé, a helyükre a sorban. A következő próba a negyedmásodperces
            // ütemben (ArenaTick) jön, nem a következő képkockán, és a „ellenfél keresése” kártya sem indul újra
            // (2026-12-05, átnézés: különben képkockánként újrapróbálta volna).
            Requeue(playerA, sinceA);
            Requeue(playerB, sinceB);
            return;
        }
        // A kör a két játékos fegyverválasztása szerint (!guns): mindketten ugyanazt kapják, a közösen bekapcsoltak közül; ha
        // nincs ilyen, az egyikük bekapcsolt köreiből, és a másik megtudja, miért (TellRoundCompromise).
        var choice = ArenaLoadouts.ChooseRound(ArenaRounds, r => AllowsRound(a, r), r => AllowsRound(b, r), Random.Shared);
        var round = shadow?.Recording.Round ?? choice.Round;
        if (shadow == null) TellRoundCompromise(choice, playerA, playerB);
        var loadout = shadow?.Recording.Loadout ?? ArenaLoadouts.Pick(round, Config.Arena.NoScopeChance, Config.Arena.HeadshotOnlyChance, Random.Shared);
        var duel = new ArenaDuel { Arena = arena, Slot = slot, A = a, B = b, Round = round, Loadout = loadout, StartedAt = NowMs, Mode = TestModeFor(playerA, playerB), Shadow = shadow };
        _arenaLastUsed[arena.Number] = ++_arenaUseSeq;
        _arenasUsed.Add(arena.Number);
        RememberArena(a, arena.Number);
        RememberArena(b, arena.Number);
        _duelOf[a] = duel;
        _duelOf[b] = duel;
        // A botnak: „csak fejlövés” kör-e (ott nem jár fejlövés-bónusz; DuelWatch.cs).
        SignalDuelStart(duel);
        _duelsStarted += 1;
        NoteWait(playerA, sinceA);
        NoteWait(playerB, sinceB);
        if (!playerA.IsBot && !playerB.IsBot)
        {
            _humanDuels += 1;
            var before = RecentOpponents(a);
            if (before is { Count: > 0 } && before[0] == b)
            {
                _rematches += 1;
                if (before.Count > 1 && before[1] == b) _thirdInRow += 1;
            }
        }
        RememberOpponent(a, b);
        RememberOpponent(b, a);
        ResetDamageRecords(playerA);
        ResetDamageRecords(playerB);
        // Az egyik T, a másik CT, a saját kezdőpontjukon. Az élve maradt győztes nem vált oldalt (ArenaRules.ATerrorist).
        // Az árnyék a felvétele oldalán.
        var aIsT = shadow != null
            ? shadow.Recording.Ct == (shadow.Bot != a)
            : ArenaRules.ATerrorist((int)playerA.Team, playerA.PawnIsAlive, (int)playerB.Team, playerB.PawnIsAlive, Random.Shared);
        var teamA = aIsT ? CsTeam.Terrorist : CsTeam.CounterTerrorist;
        var teamB = aIsT ? CsTeam.CounterTerrorist : CsTeam.Terrorist;
        // A tárgyak várakozása: ha a CS2HUN dönt a születéskori kesztyűről (SpawnLook.cs), a születés képkockája, és a döntés
        // emeli meg, ha a WeaponPaints-nek a kesztyűhöz hozzá kell nyúlnia; ha nem (a régi mód: a WeaponPaints saját
        // születéskori kezelője fut, „lastinv”-vel), a kesztyű-skin szerint, előre.
        // WeaponPaints nélkül (próbaüzem, 2026-12-21) a kesztyűhöz senki nem nyúl: a fegyver ugyanúgy a születés
        // képkockájában jár, mint élesben, hogy a próba csak a WeaponPaints hiányában térjen el.
        duel.LoadoutDelay = _spawnLook is not null || !WeaponPaintsBridge.Loaded
            ? ArenaRules.SpawnLoadoutDelay
            : ArenaRules.LoadoutDelayFor(RespawnsWithGloves(playerA, teamA) || RespawnsWithGloves(playerB, teamB));
        // Az élve maradt győztes régi fegyverei most kerülnek el, a kör HandRest.Seconds múlva indul: így a keze a játékos gépén
        // tiszta lappal indul, ahogy a vesztesé (HandRest.cs). A párosítás ennyivel hamarabb jön (EndDuel), a kör nem lassabb.
        RestHands(playerA);
        RestHands(playerB);
        AfterThisMap(HandRest.Seconds, () => ArenaSafely(() => BeginPlacing(duel, () => PlaceDuel(duel, playerA, teamA, playerB, teamB))));
    }

    private readonly HandRest _handRest = new();

    private void RestHands(CCSPlayerController player)
    {
        if (!player.PawnIsAlive) return;
        if (Armed(player)) player.RemoveWeapons();
        _handRest.Emptied(ArenaId(player), NowMs);
    }

    // Van-e fegyvere; a kezében lévő külön is, mert a játékos gépe azt nézi.
    private static bool Armed(CCSPlayerController player) =>
        player.PlayerPawn.Value is { IsValid: true, WeaponServices: { } services }
        && (services.ActiveWeapon.Value is { IsValid: true } || services.MyWeapons.Any(w => w.IsValid));

    // A pihenő letelt: a helyükre, az újraéledés és a fegyverek a következő képkocka elején, a játék saját lépésében
    // (FrameStart.cs): így nem jön elő kétszer a fegyver.
    private void BeginPlacing(ArenaDuel duel, Action place)
    {
        if (!ReadyToPlace(duel)) return;
        if (!AtFrameStart(duel, place)) place();
    }

    private void PlaceDuel(ArenaDuel duel, CCSPlayerController playerA, CsTeam teamA, CCSPlayerController playerB, CsTeam teamB)
    {
        duel.Placed = true;
        Place(playerA, duel.Arena, teamA, duel, duel.B);
        Place(playerB, duel.Arena, teamB, duel, duel.A);
        // Mindkettő újraéledt (a kesztyű-döntésük, és vele a párbaj várakozása, kész): a helyükre és a fegyvereik még ebben
        // a képkockában (2026-12-21, ArenaRules.SpawnLoadoutDelay), nem a következőben. Ha valamelyik teste mégsem él, a
        // player_spawn utáni képkocka teszi a helyére (OnArenaSpawn), ahogy eddig.
        EquipAtSpawn(playerA);
        EquipAtSpawn(playerB);
        AfterTestPlaced(duel, playerA, playerB);
        if (duel.LoadoutDelay > 0f) _lateLoadouts += 1;
        CheckStartLater(duel);
    }

    private void EquipAtSpawn(CCSPlayerController player)
    {
        if (player.IsValid && player.PawnIsAlive) Equip(player);
    }

    // Van-e a skinpluginban kesztyű-skinje arra az oldalra (a párbajra mindenki újraéled, az élve maradt győztes is: Place).
    // Ha a skinplugin nem olvasható, igen (a hosszabb várakozás biztonságos).
    private static bool RespawnsWithGloves(CCSPlayerController player, CsTeam team) =>
        !player.IsBot && WeaponPaintsBridge.GloveOf(player.Slot, team) is not (ushort)0;

    // A CS2 a kör végéig őrzi, ki kit mennyire sebzett (a játékos sebzésnaplója), és ebből ad assistot annak, aki
    // a halott játékost korábban legalább 40-nel megsebezte. A mi körünk nem ér véget, ezért egy korábbi ellenfél is
    // assistot kapott, ha a győztest később más ölte meg (2026-11-08, a tulajdonos képe: „Rupa + m.tamas … betmön”, más
    // arénából). Ezért minden párbaj elején üresre állítjuk mindkét játékos sebzésnaplóját.
    private static void ResetDamageRecords(CCSPlayerController player)
    {
        if (player.DamageServices is not { } damage || damage.DamageList.Count == 0) return;
        damage.DamageList.RemoveAll();
        Utilities.SetStateChanged(player, "CCSPlayerController", "m_pDamageServices");
    }

    private void Place(CCSPlayerController player, ArenaSpots arena, CsTeam team, ArenaDuel duel, ulong opponent)
    {
        var spots = team == CsTeam.Terrorist ? arena.T : arena.Ct;
        var id = ArenaId(player);
        // Ha az oldalon több kezdőpont is van, nem ugyanaz, mint legutóbb ugyanitt (ArenaRules.PickSpot).
        var ct = team == CsTeam.CounterTerrorist;
        int? lastIndex = _lastSpot.TryGetValue(id, out var last) && last.Arena == arena.Number && last.Ct == ct ? last.Index : null;
        var index = duel.Shadow is { } shadow && shadow.Bot == id && shadow.Recording.Spot < spots.Count
            ? shadow.Recording.Spot
            : ArenaRules.PickSpot(spots.Count, lastIndex, Random.Shared);
        _lastSpot[id] = (arena.Number, ct, index);
        var spot = spots[index];
        NoteTestBefore(player, team);
        if (player.Team != team) player.SwitchTeam(team);
        _placeOnSpawn[id] = (arena, spot, duel, opponent);
        // Az élve maradt győztes is újraéled, ugyanúgy, mint a vesztes (2026-12-11, a tulajdonos második videója: győztesként
        // az M4A1-S előkerült, ~0,2 mp múlva a kéz eltűnt, és újra előkerült). A szerver ekkor is csak egy elővételt látott
        // (item_equip: kés, M4A1-S; a mért kiosztásban 0 ismétlés): a második előhúzást a játékos gépe csinálja. Ezért a győztes
        // régi fegyverei elkerülnek, és ő is újraéled: a két játékos útja egy. Az akkori feltevés, hogy az
        // újraéledő vesztesnél ilyen nem jön, téves volt (2026-12-14, a tulajdonos két új videója: vesztesként és győztesként
        // is): a második előhúzást a WeaponPaints születéskori kesztyű-újraírása okozta (SpawnLook.cs).
        // A régi fegyverei a párosításkor elkerültek (RestHands); ha közben mégis kapott valamit, az most.
        if (player.PawnIsAlive)
        {
            _handRest.Placed(id, Armed(player), NowMs);
            player.RemoveWeapons();
            var prior = PriorLookOf(player, id);
            RespawnFor(player, duel);
            SpawnLookNow(player, id, prior);
            // Ha az élő test újraélesztése valamiért nem küldene player_spawn-t, a helyére tevés akkor is megtörténik
            // (az Equip csak egyszer fut: a _placeOnSpawn bejegyzését az első hívás veszi ki).
            Server.NextFrame(() => ArenaSafely(() => Equip(player)));
        }
        else
        {
            var prior = PriorLookOf(player, id);
            RespawnFor(player, duel);
            SpawnLookNow(player, id, prior);
        }
    }

    private void OnArenaSpawn(EventPlayerSpawn @event)
    {
        var player = @event.Userid;
        if (player is not { IsValid: true } || !_placeOnSpawn.ContainsKey(ArenaId(player))) return;
        Server.NextFrame(() => ArenaSafely(() => Equip(player)));
    }

    // A helyére tesz, teljes élet és páncél, a kör fegyverei.
    private void Equip(CCSPlayerController player)
    {
        if (!player.IsValid || !_placeOnSpawn.Remove(ArenaId(player), out var place)) return;
        if (player.PlayerPawn.Value is not { IsValid: true } pawn) return;
        var (arena, spot, duel, opponent) = place;
        var round = duel.Round;
        KeepVisible(player, pawn, checkModel: true);
        // Új párbaj, tiszta fal: a régi vér és golyónyom eltűnik, ahogy régen a kör elején (ArenaDecals.cs).
        ClearDecals(player);
        // Egyenesen az arénába, nem a pálya alatti kezdődobozba (SpawnBoxes.cs).
        var target = PlaySpot(arena, spot);
        _duelTarget[ArenaId(player)] = target;
        _inBoxSince.Remove(ArenaId(player));
        pawn.Teleport(new Vector(target.X, target.Y, target.Z), new QAngle(0, target.Yaw, 0), new Vector(0, 0, 0));
        ShadowPlaced(player, duel);
        // A kör összes tárgya (a kés is) egyszerre jön (GiveLoadout): a születés képkockájában, vagy ha a kesztyű miatt várni
        // kell, kicsivel később (ArenaRules.LoadoutDelayAfter). Születéskor a szerver semmit nem ad; ha mégis lenne nála
        // valami (pl. a pálya adta), az most elkerül.
        player.RemoveWeapons();
        var token = ++_equipSerial;
        _equipToken[ArenaId(player)] = token;
        var placedAt = NowMs;
        // A születés képkockájában (SpawnLoadoutDelay), ha a kesztyű miatt nem kell várni; különben ennyivel később.
        if (duel.LoadoutDelay <= 0f) GiveLoadout(player, duel, token, placedAt);
        else After(duel.LoadoutDelay, () => ArenaSafely(() => GiveLoadout(player, duel, token, placedAt)));
        pawn.Health = 100;
        Utilities.SetStateChanged(pawn, "CBaseEntity", "m_iHealth");
        pawn.ArmorValue = round.Armor ? 100 : 0;
        Utilities.SetStateChanged(pawn, "CCSPlayerPawn", "m_ArmorValue");
        if (pawn.ItemServices?.As<CCSPlayer_ItemServices>() is { } items)
        {
            items.HasHelmet = round.Armor && round.Helmet;
            Utilities.SetStateChanged(pawn, "CBasePlayerPawn", "m_pItemServices");
        }
        if (Config.Arena.ClanTags)
        {
            // Tulaj, admin, VIP: csak a rang, „★ ADMIN” (RoleTags.cs); a többiek: „ARÉNA 3”.
            player.Clan = ClanTagFor(player, duel.Slot);
            Utilities.SetStateChanged(player, "CCSPlayerController", "m_szClan");
        }
        // A TAB aréna szerint: az 1-es aréna felül (ArenaScoreboard.cs).
        SetArenaScore(player, duel.Slot);
        if (!player.IsBot) ShowDuelCard(player, duel, opponent);
    }

    // A kör fegyverei és a kés egyszerre (2026-12-10, a tulajdonos videója: „előbb megkapod a fegyvert (ak) és rá 1
    // másodpercre (kb) a kést … aki egyből le spawnol és elő akarja venni a kést az nem tudja”; és „kétszer veszi elő”).
    // A videón (élve maradt győztes, a kezében késsel): a teleportnál megjött az AK, 0,5 mp múlva a plugin a játékos gépének
    // „slot1”-et küldött (hogy a kés érkezésekor ne a kést vegye elő), és a gép erre újra elővette az AK-t; a kés 1 mp múlva
    // jött. A régi fegyverek ekkor még ott voltak a gép fegyverlistájában (a jobb alsó sarokban az AK mellett a régi AWP),
    // így a „slot1” nem csak „a választást írta át”, ahogy 2026-12-06-án gondoltuk. Ezért nincs több előre küldött váltás:
    // a kés a fegyverrel együtt jön, és a gépnek csak a kés-őr küld parancsot, ha tényleg kés van a kézben.
    // A kés eddig azért jött 1 mp-cel később, mert a skinplugin (WeaponPaints, OnPlayerSpawn → GivePlayerGloves) születéskor
    // „lastinv”-et küld a gépnek (kesztyű-skinnél 0,08 mp múlva még egyet), és ha ekkor már kés és fegyver is volt nála, a
    // kés került elő. A szerver születéskor semmit nem ad (mp_*_default_* üres, a pálya game_player_equip-je kivéve), így
    // ha a tárgyak a „lastinv”-ek UTÁN érnek a géphez, a „lastinv”-nek nincs mire váltania: a teleport rögtön, a tárgyak
    // ArenaRules.LoadoutDelay múlva jönnek (a „lastinv” és a fegyverek ugyanazon a csatornán, sorban érnek oda). Az élve
    // maradt győztes ugyanígy (a Place-ben ő is újraéled), így a két játékos egyszerre kap fegyvert.
    // A token: ha közben új helyre került (új Equip), ez a kiosztás elmarad.
    // A párbaj várakozása a helyére tevés után még nőhet (a kesztyű döntése a születéskor: SpawnLook.cs, a másik játékosé is):
    // a különbséget még kivárja, hogy a két játékos tárgyai együtt jöjjenek, és a kesztyű a fegyver előtt kész legyen.
    private void GiveLoadout(CCSPlayerController player, ArenaDuel duel, long token, long placedAt)
    {
        if (!player.IsValid || !player.PawnIsAlive) return;
        var id = ArenaId(player);
        if (!_equipToken.TryGetValue(id, out var current) || current != token) return;
        var left = duel.LoadoutDelay - (NowMs - placedAt) / 1000f;
        if (left >= 0.02f)
        {
            After(left, () => ArenaSafely(() => GiveLoadout(player, duel, token, placedAt)));
            return;
        }
        // A kesztyű miatt később jövő fegyver időzítőből, a képkocka után érne ide: az is a képkocka elején jár (FrameStart.cs).
        if (AtFrameStart(duel, () => GiveLoadout(player, duel, token, placedAt))) return;
        _equipToken.Remove(id);
        var loadout = duel.Loadout;
        // Sorrend: kés, pisztoly, elsődleges fegyver (ArenaRules.GiveOrder): az utoljára kapott kerül kézbe.
        foreach (var weapon in ArenaRules.GiveOrder(loadout.Primary, loadout.Secondary, loadout.Knife))
        {
            player.GiveNamedItem(weapon);
        }
        StartKnifeGuard(player, duel, loadout);
        NoteTestGive(player, duel);
    }

    private readonly Dictionary<ulong, long> _equipToken = new();
    private long _equipSerial;

    // A kés-őr (GuardAgainstKnife) embernél, fegyveres körben, ha kés is jár. A fegyverváltást a játékos gépe végzi (a CS2-ben
    // a gép választja ki a kézben lévő fegyvert): a parancs neki megy (ExecuteClientCommand), ahogy a skinplugin is így teszi
    // kézbe a kést; a szerveroldali ExecuteClientCommandFromServer nem váltott (2026-12-06: 9 párbajra 37 sikertelen próba).
    private void StartKnifeGuard(CCSPlayerController player, ArenaDuel duel, ArenaLoadout loadout)
    {
        if (player.IsBot || !loadout.Knife) return;
        var primary = !string.IsNullOrWhiteSpace(loadout.Primary);
        if (!primary && string.IsNullOrWhiteSpace(loadout.Secondary)) return;
        var until = NowMs + KnifeGuardWindowMs;
        var knownKnives = new HashSet<uint>();
        After(KnifeGuardEvery, () => ArenaSafely(() => GuardAgainstKnife(player, duel, primary ? "slot1" : "slot2", until, knownKnives)));
    }

    // Kés a kézben fegyveres körben (2026-12-06, a játékosok: „néha előfordul, hogy hiába M4-kör van, úgy spawnolok, hogy kés
    // van a kezemben”): a skinplugin (WeaponPaints) a kést néha később cseréli, mint a fenti visszaváltás, és az új kés kerül
    // a kézbe. A születés után ~2,5 mp-ig figyeljük a kezet: ha egy újonnan kapott kés van benne (amit még nem láttunk, amikor
    // a fegyver volt a kézben), visszaváltunk a kör fegyverére. Ha a játékos maga veszi elő a már meglévő kését, az az ő
    // döntése: onnan nem figyeljük tovább.
    private void GuardAgainstKnife(CCSPlayerController player, ArenaDuel duel, string slot, long until, HashSet<uint> knownKnives)
    {
        // Előbb az IsValid: a kilépett játékosnál az ArenaId (IsBot) kivételt dobna (2026-12-06, a naplóban).
        if (!player.IsValid) return;
        var id = ArenaId(player);
        if (!player.PawnIsAlive || !_duelOf.TryGetValue(id, out var now) || !ReferenceEquals(now, duel) || duel.Over) return;
        if (player.PlayerPawn.Value?.WeaponServices is not { } services) return;
        var active = services.ActiveWeapon.Value;
        var next = KnifeGuardEvery;
        if (active is { IsValid: true })
        {
            var step = ArenaRules.KnifeGuard(ArenaWeapons.IsKnife(active.AttributeManager.Item.ItemDefinitionIndex, active.DesignerName),
                active.Index, knownKnives);
            if (step == ArenaRules.KnifeGuardStep.Remember)
            {
                // A fegyver van a kézben: megjegyezzük a mostani késeit (ha később ezek közül van kézben, azt ő vette elő).
                foreach (var handle in services.MyWeapons)
                {
                    if (handle.Value is { IsValid: true } weapon && ArenaWeapons.IsKnife(weapon.AttributeManager.Item.ItemDefinitionIndex, weapon.DesignerName))
                    {
                        knownKnives.Add(weapon.Index);
                    }
                }
            }
            else if (step == ArenaRules.KnifeGuardStep.Stop)
            {
                return;
            }
            else
            {
                // A játékos gépének (slot1: elsődleges fegyver, slot2: pisztoly); a váltás a ping miatt kicsit később látszik a
                // szerveren, ezért a következő ellenőrzés is később jön.
                player.ExecuteClientCommand(slot);
                _knifeFixes += 1;
                next = KnifeGuardAfterSwitch;
            }
        }
        if (NowMs < until) After(next, () => ArenaSafely(() => GuardAgainstKnife(player, duel, slot, until, knownKnives)));
    }

    // 0,05 mp-enként (2026-12-06 óta, korábban 0,15): ha mégis kés kerülne a kézbe, a lehető leghamarabb vissza.
    private const float KnifeGuardEvery = 0.05f;
    private const float KnifeGuardAfterSwitch = 0.35f;
    private const long KnifeGuardWindowMs = 2500;
    private int _knifeFixes;

    // A kezdőpont valódi helye (a pálya teleportja után); ha nincs ilyen, maga a kezdőpont.
    private SpawnSpot PlaySpot(ArenaSpots arena, SpawnSpot spot)
    {
        if (!_playArenas.TryGetValue(arena.Number, out var real)) return spot;
        foreach (var candidate in spot.Ct ? real.Ct : real.T)
        {
            if (candidate.Id == spot.Id) return candidate;
        }
        return spot;
    }

    // Kimentés a kezdődobozból (2026-12-05, a tulajdonos képei: „fekete rubrikába rak, ahonnan nem tudok kimenni”; a bot
    // „bent van, de mégsincs bent a pályán”). Negyedmásodpercenként: aki él, és egy kezdődobozban van, az a helyére kerül:
    // a párbajozó az arénájába (rögtön), más oda, ahova a pálya teleportja dobta volna (1 mp után, hogy a pálya maga
    // intézhesse). A naplóba percenként legfeljebb egyszer.
    private void RescueFromSpawnBoxes(long now)
    {
        foreach (var player in ArenaPlayers())
        {
            var id = ArenaId(player);
            if (!player.PawnIsAlive || player.PlayerPawn.Value is not { IsValid: true } pawn || pawn.AbsOrigin is not { } at)
            {
                _inBoxSince.Remove(id);
                _equipWaitSince.Remove(id);
                continue;
            }
            if (_placeOnSpawn.ContainsKey(id))
            {
                // A helyére tevés (Equip) a következő képkockán jön; ha 1 mp alatt sem jött (pl. elmaradt az újraéledés
                // eseménye), most.
                _inBoxSince.Remove(id);
                if (!_equipWaitSince.TryGetValue(id, out var waiting)) { _equipWaitSince[id] = now; continue; }
                if (now - waiting < 1000) continue;
                _equipWaitSince.Remove(id);
                Logger.LogWarning("CS2HUN: aréna: {Name} 1 mp után sem került a párbaja helyére; most odatéve.", player.PlayerName);
                Equip(player);
                continue;
            }
            _equipWaitSince.Remove(id);
            if (_spawnBoxes.WithSpawnCount == 0) continue;
            if (_spawnBoxes.Contains(at.X, at.Y, at.Z, pawn.AbsRotation?.Y ?? 0f) is not { } lifted)
            {
                _inBoxSince.Remove(id);
                continue;
            }
            SpawnSpot target;
            if (_duelOf.TryGetValue(id, out var duel) && duel.Placed && _duelTarget.TryGetValue(id, out var duelSpot))
            {
                target = duelSpot;
            }
            else
            {
                if (!_inBoxSince.TryGetValue(id, out var since)) { _inBoxSince[id] = now; continue; }
                if (now - since < 1000) continue;
                target = lifted;
            }
            _inBoxSince.Remove(id);
            pawn.Teleport(new Vector(target.X, target.Y, target.Z), new QAngle(0, target.Yaw, 0), new Vector(0, 0, 0));
            _rescued += 1;
            if (now - _rescueLoggedAt < 60_000) continue;
            _rescueLoggedAt = now;
            Logger.LogWarning("CS2HUN: aréna: {Name} a pálya alatti kezdődobozban volt ({X:0},{Y:0},{Z:0}); a helyére téve ({Where}).",
                player.PlayerName, at.X, at.Y, at.Z, _duelOf.ContainsKey(id) ? "a párbaja arénájába" : "ahova a pálya teleportja tette volna");
        }
    }

    // A CS2 „Game Commencing” szabálya: ha valamelyik csapat kiürül, a játék megjegyzi (m_bFirstConnected = false), és amikor
    // újra mindkét csapatban van játékos, 3 mp-es visszaszámlálással („Meccs kezdetéig: 3…”) újraindítja a kört. Nálunk ez
    // minden szünet (!afk, tétlenség) után megtörtént, amikor a bot visszajött (2026-12-05, a tulajdonos képe: „nem értem,
    // miért van ilyen meccs kezdetéig való visszaszámláló”): a bot így kb. 10 mp-cel később érkezett, és a kör
    // újraindulásakor mindenki a pálya alatti kezdődobozba került. Az arénában nincs „meccs”, ezért minden képkockán
    // jelezzük a játéknak, hogy a meccs már elindult. Csak a pálya első köre után (2026-12-24): előtte ettől a kör el sem
    // indult (MatchStart.cs).
    private CCSGameRulesProxy? _rulesProxy;
    private long _rulesLookupAt;
    private long _commenceLoggedAt;
    private int _commenceSkipped;

    private void KeepMatchStarted()
    {
        try
        {
            if (_rulesProxy is not { IsValid: true })
            {
                var now = NowMs;
                if (now < _rulesLookupAt) return;
                _rulesLookupAt = now + 1000;
                _rulesProxy = Utilities.FindAllEntitiesByDesignerName<CCSGameRulesProxy>("cs_gamerules").FirstOrDefault();
                if (_rulesProxy is not { IsValid: true }) return;
            }
            if (_rulesProxy.GameRules is not { } rules || rules.FirstConnected || !MatchStartRules.KeepStarted(rules.GameStartTime, rules.WarmupPeriod)) return;
            rules.FirstConnected = true;
            // Csak akkor számít, ha mindkét csapatban van játékos (különben a játék úgysem indítaná újra).
            if (rules.NumSpawnableTerrorist <= 0 || rules.NumSpawnableCT <= 0) return;
            _commenceSkipped += 1;
            var at = NowMs;
            if (at - _commenceLoggedAt < 60_000) return;
            _commenceLoggedAt = at;
            Logger.LogInformation("CS2HUN: aréna: a CS2 újraindította volna a meccset (újra mindkét csapatban van játékos); kimarad.");
        }
        catch (Exception)
        {
            // Legfeljebb a CS2 újraindítja a kört; a kimentés (RescueFromSpawnBoxes) akkor is a helyére teszi a játékost.
        }
    }

    // A párbaj kártyája középen (ArenaBanner.cs): nagyban a fegyver (különleges körnél a kör neve a kör színében, és egy rövid
    // hang), „VS Matyi”, alatta az ELO és az egymás elleni mérleg (az aréna száma 2026-12-20 óta nincs kint). Kint marad (Arena.InfoSeconds), amíg a párbaj
    // tart; ha közben véget ér, vagy a játékos menüt nyit (!guns, !ws), megáll, hogy ne takarja a következőt. Ranglépés után
    // a kettő egy panel (CenterShow.cs, RankUp.cs).
    private void ShowDuelCard(CCSPlayerController player, ArenaDuel duel, ulong opponent)
    {
        var other = ArenaPlayer(opponent);
        var weapon = ArenaLoadouts.WeaponName(duel.Loadout);
        var id = ArenaId(player);
        var bot = other is { IsBot: true } || !IsHumanId(opponent);
        // Az ellenfél ELO-ja a bottól (CS2HUN.cs): ha még nem játszott, „ÚJ JÁTÉKOS”; ha az adata még úton van, semmi.
        var known = _stats.TryGetValue(opponent, out var stats);
        var card = new DuelCard(
            weapon.Length > 0 ? weapon : duel.Round.Name,
            ArenaBanner.Safe(other?.PlayerName ?? "?"),
            bot ? null : stats?.Elo,
            bot,
            bot ? null : _headToHead.Record(id, opponent, NowMs),
            // Az árnyék-próbában (Shadow.cs) a „BOT” helyén „ÁRNYÉK”: hosszú névnél a levágott „… árnyéka” ezt nem mondaná el.
            duel.Shadow?.Bot == opponent ? CardLabels() with { Bot = Localizer["cs2hun.duel_card_shadow"].Value } : CardLabels(),
            NewPlayer: !bot && known && stats?.Elo == null);
        var kind = ArenaBanner.KindOf(duel.Loadout);
        SpecialText? special = kind switch
        {
            DuelKind.NoScope => Special("noscope"),
            DuelKind.HeadshotOnly => Special("headshot"),
            DuelKind.Knife => Special("knife"),
            DuelKind.Revolver => Special("revolver"),
            _ => null,
        };
        if (special != null) PlaySpecialSound(player);
        if (HudFor(player))
        {
            ArenaSafely(() => ShowHudDuel(player, duel, opponent, card, special?.Title));
            return;
        }
        // Minden képkockán az aktuális kocka (CenterShow.cs), amíg ez a párbaj tart.
        var show = new DuelCardShow(card, kind, special, Config.Arena.InfoSeconds,
            () => _duelOf.TryGetValue(id, out var current) && ReferenceEquals(current, duel) && !duel.Over);
        if (TakeRankRibbon(id) is { } rank)
        {
            // Épp kint van a ranglépés: folytatódik, és ugyanabban a dobozban jön utána a kártya; ha már lement, a kártya
            // felső sorában az új rang.
            if (ActiveCenter(player) is { RankUp: { } shown, Duel: null } current && shown == rank)
            {
                ShowRankUpWithDuel(player, rank, current.StartMs, show);
                return;
            }
            show = show with { Card = card with { Ribbon = RankUpBanner.Ribbon(rank.NewTier) } };
        }
        ShowCenter(player, ArenaBanner.Frames(show.Card, kind, special, show.HoldSeconds), show.Valid, duel: show);
    }

    // A kártya feliratai a nyelvi fájlból.
    private CardLabels CardLabels() => new(
        Localizer["cs2hun.duel_card_vs"].Value, Localizer["cs2hun.duel_card_elo_unit"].Value, Localizer["cs2hun.duel_card_record"].Value,
        Localizer["cs2hun.duel_card_first"].Value, Localizer["cs2hun.duel_card_bot"].Value, Localizer["cs2hun.duel_card_bot_note"].Value,
        Localizer["cs2hun.duel_card_new"].Value);

    private SpecialText Special(string key) => new(Localizer[$"cs2hun.arena_special_{key}_title"].Value);

    // A kártya leállítása (a játékos menüt nyit: a menü ugyanabban a dobozban jelenik meg); CenterShow.cs.
    private void StopDuelCard(CCSPlayerController player) => StopCenter(player);

    private void PlaySpecialSound(CCSPlayerController player)
    {
        var sound = Config.Arena.SpecialSound;
        if (string.IsNullOrWhiteSpace(sound)) return;
        try
        {
            player.EmitSound(sound, new RecipientFilter(player));
        }
        catch (Exception)
        {
            // Csak hang: ha nincs ilyen, csendben megy tovább.
        }
    }

    // „Láthatatlan” játékos (2026-11-08, a tulajdonos: „valaki full random láthatatlan lett”): ha a párbajozó teste más
    // csapatban maradt, mint ő, átlátszó, vagy nem rajzolódik, a többiek nem látják. Párbaj közben negyedmásodpercenként
    // ellenőrizzük, javítjuk, és percenként legfeljebb egyszer a naplóba írjuk, hogy kiderüljön az oka.
    private void KeepVisible(CCSPlayerController player, CCSPlayerPawn pawn, bool checkModel)
    {
        List<string>? problems = null;
        if (pawn.TeamNum != player.TeamNum)
        {
            (problems ??= new()).Add($"a teste a(z) {pawn.TeamNum}. csapatban, ő a(z) {player.TeamNum}.-ban");
            pawn.TeamNum = player.TeamNum;
            Utilities.SetStateChanged(pawn, "CBaseEntity", "m_iTeamNum");
        }
        var color = pawn.Render;
        if (color.A != 255)
        {
            (problems ??= new()).Add($"átlátszó ({color.A}/255)");
            pawn.Render = Color.FromArgb(255, color.R, color.G, color.B);
            Utilities.SetStateChanged(pawn, "CBaseModelEntity", "m_clrRender");
        }
        if (pawn.RenderMode != RenderMode_t.kRenderNormal)
        {
            (problems ??= new()).Add($"rajzolási mód: {pawn.RenderMode}");
            pawn.RenderMode = RenderMode_t.kRenderNormal;
            Utilities.SetStateChanged(pawn, "CBaseModelEntity", "m_nRenderMode");
        }
        if (checkModel)
        {
            // Csak a naplóhoz (nem javítjuk): üres modell = a skin-plugin ügynöke (!agents) nem töltődött be.
            string model;
            try
            {
                model = pawn.CBodyComponent?.SceneNode?.GetSkeletonInstance()?.ModelState.ModelName ?? "";
            }
            catch (Exception)
            {
                model = "?";
            }
            if (model.Length == 0) (problems ??= new()).Add("nincs modellje");
        }
        if (problems == null) return;
        var id = ArenaId(player);
        var now = NowMs;
        if (_visibilityLoggedAt.TryGetValue(id, out var last) && now - last < 60_000) return;
        _visibilityLoggedAt[id] = now;
        Logger.LogWarning("CS2HUN: aréna: {Name} nem látszott volna ({Problems}); javítva.", player.PlayerName, string.Join(", ", problems));
    }

    // !afk: szünet. Rögtön nézőnek megy (a párbajnak vége, az ellenfél újat kap); újra beírva visszajön a várakozók közé.
    private void OnArenaAfk(CCSPlayerController? player, CommandInfo info)
    {
        if (player is { IsValid: true, IsBot: false }) ArenaSafely(() => ToggleAfk(player));
    }

    // Az új panel a szünet végéig kint van, és utána az ellenfélkeresés jön: ott a chat-sor elmarad.
    private void ToggleAfk(CCSPlayerController player)
    {
        if (InTeam(player) || _entry.Of(ArenaId(player)) == EntryChoice.Deciding)
        {
            // A pályaváltás után is szünetel, amíg vissza nem jön.
            _entry.Watch(ArenaId(player), NowMs);
            CloseEntry(player);
            ToSpectators(player);
            if (HudFor(player)) After(0.1f, () => ArenaSafely(() => ShowHudPaused(player, idle: false)));
            else player.PrintToChat(Msg("cs2hun.arena_afk_on"));
        }
        else
        {
            ChoosePlay(player, "!afk");
            if (!HudFor(player)) player.PrintToChat(Msg("cs2hun.arena_afk_off"));
        }
    }

    // A K4-Arenas parancsai, amelyek a saját arénában nincsenek: ha valaki megszokásból beírja, megtudja, mi van helyette
    // (az ellenfelet a párosító adja, várólista helyett azonnal jön az új ellenfél). A !guns és a !rounds a fegyverválasztó
    // (WeaponMenu.cs).
    private static readonly (string Name, string Key)[] K4OnlyCommands =
    {
        ("queue", "cs2hun.arena_no_queue"),
    };

    private void OnArenaDeath(EventPlayerDeath @event)
    {
        var victim = @event.Userid;
        if (victim is not { IsValid: true }) return;
        var id = ArenaId(victim);
        if (!_duelOf.TryGetValue(id, out var duel) || duel.Over) return;
        // Még nincsenek a helyükön (HandRest.cs): a kör úgyis újraéleszti, a párbaj indul.
        if (!duel.Placed) return;
        // Nem az ellenfele ölte meg (megölte magát, leesett): ha már sérült volt, feladás (DuelWatch.cs).
        var attacker = @event.Attacker;
        var killed = attacker is { IsValid: true } && ArenaId(attacker) == duel.Other(id);
        if (attacker is not { IsValid: true } || !killed) TryForfeit(duel, id);
        else
        {
            SignalDuelKill(duel, ArenaId(attacker), @event.Weapon ?? "", @event.Noscope);
            // Az egymás elleni mérlegben azonnal (két ember párbaja; Arena/HeadToHead.cs): a következő párbaj 1 mp múlva
            // indul, a bot hírfolyama addig még nem hozza.
            if (IsHumanId(id) && IsHumanId(ArenaId(attacker))) _headToHead.Local(ArenaId(attacker), id, NowMs);
        }
        EndDuel(duel, winner: duel.Other(id), requeueDelay: Config.Arena.RespawnDelaySeconds, killed ? DuelEnd.Kill : DuelEnd.Other);
    }

    // A párbaj vége: a győztes az arénájában vár (az új ellenfél oda jön), mindketten a várakozók közé.
    private void EndDuel(ArenaDuel duel, ulong? winner, float requeueDelay, DuelEnd end = DuelEnd.Other)
    {
        if (duel.Over) return;
        // A végig tétlen játékos ideje hozzáadódik (DuelWatch.cs).
        CountIdle(duel);
        duel.Over = true;
        // El sem kezdődött (az ellenfél a pihenő alatt kilépett: HandRest.cs): rögtön új ellenfél.
        if (!duel.Placed) requeueDelay = 0;
        ShadowEnded(duel, winner);
        _duelOf.Remove(duel.A);
        _duelOf.Remove(duel.B);
        // Az új paneleken az eredmény is látszik (Hud/HudGame.cs).
        ArenaSafely(() => ShowHudResult(duel, winner, end));
        // A saját játékoslistán a pár még látszik egy pillanatig, a győztes zölden (Tab/TabRows.cs).
        if (duel.Placed) _tabRows.NoteEnd(duel.Slot, duel.A, duel.B, winner, NowMs);
        // A győztes (döntetlennél az egyik fél) az arénában vár: amíg el nem megy, az aréna az övé.
        var holder = winner ?? duel.A;
        if (ArenaPlayer(holder) is { PawnIsAlive: true })
        {
            ReleaseHold(holder);
            _arenaHolder[duel.Arena.Number] = holder;
            _holderSlot[holder] = duel.Slot;
        }
        var ids = winner is { } first ? new[] { first, duel.Other(first) } : new[] { duel.A, duel.B };
        // Az új kör a párosítás után még HandRest.Seconds-ig vár: ennyivel hamarabb a várakozók közé, így a párbaj vége és az
        // új kör között továbbra is requeueDelay telik el.
        var delay = HandRest.RequeueAfter(requeueDelay);
        foreach (var id in ids) _returning.Add(id, NowMs + (long)(delay * 1000));
        NoteTestEnd(ids);
        After(delay, () => ArenaSafely(() =>
        {
            // Két párbaj között, ha épp ideje van: egy tipp (Chat.cs).
            foreach (var id in ids) OfferTip(id);
            foreach (var id in ids) OpenLaterReport(id);
            foreach (var id in ids) _returning.Remove(id);
            foreach (var id in ids)
            {
                if (ArenaPlayer(id) is { } player) JoinArena(player);
                else LeaveArena(id);
            }
        }));
    }

    private void OnArenaRoundStart()
    {
        if (_mapEnding)
        {
            // A pálya idejének végén lezárt kör után nem jött pályaváltás: a párosítás ne álljon le (újabb teljes idő).
            Logger.LogWarning("CS2HUN: a pálya ideje lejárt, de nem jött pályaváltás; a saját aréna megy tovább.");
            _mapEnding = false;
            _mapStartedAt = Server.CurrentTime;
        }
        _mapVoteSince = 0;
        // Az újraéledt testek mozoghatnak; ha a szavazás még tart, a következő ütem újra megállítja a szavazókat.
        _voteFrozen.Clear();
        _mapVoteDoneAt = 0;
        // Új kör (pályaindítás, újraindítás): a CS2 mindenkit újraélesztett; minden párbaj újraindul.
        _duelOf.Clear();
        _arenaHolder.Clear();
        _holderSlot.Clear();
        _returning.Clear();
        _placeOnSpawn.Clear();
        _equipToken.Clear();
        _handRest.ClearPlayers();
        _frameStart.Clear();
        _matchmaker.Clear();
        ResetShadow(newMap: false);
        foreach (var player in ArenaPlayers()) JoinArena(player);
        // A kör újraindítása a plugin entitásait is törli: a felirat újra (a pálya entitásai a következő pillanatra készek).
        After(0.5f, () => ArenaSafely(PlaceBranding));
        HudRoundStart();
    }

    // Noscope kör: a mesterlövész-fegyver másodlagos „lövése” (a távcső) minden képkockán későbbre tolva, így nem nyílik ki.
    private void NoScopeTick()
    {
        if (_duelOf.Count == 0) return;
        foreach (var duel in _duelOf.Values.Distinct())
        {
            if (duel.Over || duel.Loadout.Special != ArenaSpecial.NoScope) continue;
            foreach (var id in new[] { duel.A, duel.B })
            {
                try
                {
                    if (ArenaPlayer(id) is not { PawnIsAlive: true } player) continue;
                    if (player.PlayerPawn.Value?.WeaponServices?.ActiveWeapon.Value is not { IsValid: true } weapon) continue;
                    if (!ArenaLoadouts.IsSniper(weapon.DesignerName)) continue;
                    weapon.NextSecondaryAttackTick = Server.TickCount + 64;
                    Utilities.SetStateChanged(weapon, "CBasePlayerWeapon", "m_nNextSecondaryAttackTick");
                }
                catch (Exception)
                {
                    // A következő képkockán újra.
                }
            }
        }
    }

    // Más arénák játékosai nem sebezhetik egymást (és a várakozó győztest sem bánthatja senki).
    private HookResult OnArenaDamage(CCSPlayerPawn victimPawn, CTakeDamageInfo info)
    {
        try
        {
            if (info.Attacker.Value is not { IsValid: true } attackerEntity || attackerEntity.DesignerName != "player") return HookResult.Continue;
            var attacker = attackerEntity.As<CCSPlayerPawn>().OriginalController.Value;
            var victim = victimPawn.OriginalController.Value;
            if (attacker is not { IsValid: true } || victim is not { IsValid: true } || attacker == victim) return HookResult.Continue;
            var attackerId = ArenaId(attacker);
            var victimId = ArenaId(victim);
            if (!_duelOf.TryGetValue(attackerId, out var duel) || duel.Over || duel.Other(attackerId) != victimId) return HookResult.Handled;
            // „Csak fejlövés” kör: más találat nem sebez.
            if (duel.Loadout.Special == ArenaSpecial.HeadshotOnly && info.GetHitGroup() != HitGroup_t.HITGROUP_HEAD) return HookResult.Handled;
            return HookResult.Continue;
        }
        catch (Exception)
        {
            return HookResult.Continue;
        }
    }

    // A pálya ideje (mp_timelimit): a kör nem ér véget magától. Az idő végén pályaszavazás (a RockTheVote tartja, lásd
    // ArenaConfig.MapVoteWaitSeconds): addig az aréna áll; ha a „Maradjon ez a pálya” nyer (a RockTheVote megnöveli az
    // mp_timelimit-et), megy tovább. Ha MapVoteWaitSeconds alatt sem jön pályaváltás, a plugin zárja le a kört (utána a
    // CS2 pályaváltása jön).
    // Az !rtv-vel indult szavazás alatt is áll az aréna, és aki szavazott, áll, amíg el nem dől, hol megy tovább a játék
    // (Arena/MapVotePause.cs). Ha új pálya nyert, az aréna a pályaváltásig áll (a RockTheVote a váltás előtt az
    // mp_timelimit-et 0-ra állítja: ettől még nem indul újra); ha ArenaConfig.MapChangeWaitSeconds alatt sem vált, megy tovább.
    private void CheckMapTime()
    {
        if (_mapEnding) return;
        var minutes = ConVar.Find("mp_timelimit")?.GetPrimitiveValue<float>() ?? 0f;
        var rules = Utilities.FindAllEntitiesByDesignerName<CCSGameRulesProxy>("cs_gamerules").FirstOrDefault()?.GameRules;
        // A játszott idő ugyanúgy, mint a RockTheVote-nál (a meccs kezdetétől), hogy egyszerre járjon le.
        var startedAt = rules is { GameStartTime: > 0 } ? rules.GameStartTime : _mapStartedAt;
        var timeUp = minutes > 0 && Server.CurrentTime - startedAt >= minutes * 60f;
        var vote = RtvVote();
        var voting = vote?.Voting == true;
        var nextMap = vote?.NextMap;
        if (timeUp || voting)
        {
            if (_mapVoteSince <= 0) StartMapVotePause(minutes, timeUp);
            _mapVoteDoneAt = 0;
            FreezeVoters(vote);
            if (timeUp && !voting && nextMap == null && !_mapVoteKicked
                && Server.CurrentTime - _mapVoteSince >= Math.Clamp(Config.Arena.MapVoteStartSeconds, 0, 60))
            {
                _mapVoteKicked = true;
                KickMapVote(vote, rules, minutes, startedAt);
                voting = vote?.Voting == true;
            }
            if (voting || !timeUp || Server.CurrentTime - _mapVoteSince < Math.Clamp(Config.Arena.MapVoteWaitSeconds, 0, 600) || rules == null) return;
            _mapEnding = true;
            if (SwitchToRotationMap(minutes, vote)) return;
            Logger.LogInformation("CS2HUN: a pálya ideje lejárt ({Minutes} perc), a szavazás után sem jött pályaváltás: a kör lezárva.", minutes);
            rules.TerminateRound(5.0f, RoundEndReason.RoundDraw);
            return;
        }
        if (_mapVoteSince <= 0) return;
        if (nextMap != null)
        {
            // Új pálya nyert: a váltásig mindenki marad, ahol van (a szavazók állnak).
            if (_mapVoteDoneAt <= 0) _mapVoteDoneAt = Server.CurrentTime;
            if (Server.CurrentTime - _mapVoteDoneAt < Math.Clamp(Config.Arena.MapChangeWaitSeconds, 0, 600))
            {
                FreezeVoters(vote);
                return;
            }
            Logger.LogInformation("CS2HUN: a szavazás után {Seconds} mp-ig sem jött pályaváltás ({Map}): az aréna megy tovább.",
                Math.Clamp(Config.Arena.MapChangeWaitSeconds, 0, 600), nextMap);
            ResumeAfterMapVote(minutes, "cs2hun.arena_map_change_late");
            return;
        }
        ResumeAfterMapVote(minutes, _mapVoteTimeUp ? "cs2hun.arena_map_stays" : "cs2hun.arena_vote_over");
    }

    // Az idő vége vagy egy !rtv-szavazás: a párbajok döntetlenül véget érnek (ELO nélkül), új nem indul, amíg a szavazás tart.
    private void StartMapVotePause(float minutes, bool timeUp)
    {
        _mapVoteSince = Server.CurrentTime;
        _mapVoteTimeUp = timeUp;
        _mapVoteKicked = false;
        foreach (var duel in _duelOf.Values.Distinct().Where(d => !d.Over).ToList()) EndDuel(duel, winner: null, requeueDelay: 0);
        if (timeUp) Logger.LogInformation("CS2HUN: a pálya ideje lejárt ({Minutes} perc): pályaszavazás, az aréna áll.", minutes);
        else Logger.LogInformation("CS2HUN: pályaszavazás (!rtv): az aréna áll.");
        foreach (var player in ArenaPlayers())
        {
            if (player is not { IsValid: true, IsBot: false }) continue;
            StopCenter(player);
            ArenaSafely(() => CloseHudMenu(player));
            ArenaSafely(() => ShowMapTally(player));
        }
        // A kattintható szavazás fejléce és a pályák sora (PanoramaVote.cs) mindent elmond; külön sor csak akkor, ha az nem
        // indult el (2026-12-22-ig ugyanarról a szavazásról a RockTheVote és a CS2HUN is írt, összesen öt sort).
        AfterThisMap(2f, () => ArenaSafely(() =>
        {
            if (_mapVoteSince <= 0 || _panoramaVoteOpen) return;
            foreach (var player in ArenaPlayers())
            {
                if (player is { IsValid: true, IsBot: false }) player.PrintToChat(Msg("cs2hun.arena_map_vote"));
            }
        }));
    }

    private void ResumeAfterMapVote(float minutes, string message)
    {
        _mapVoteSince = 0;
        _mapVoteDoneAt = 0;
        UnfreezeVoters();
        // A szavazás alatt nem volt párosítás: a várakozás most indul (különben 30–60 mp-es várakozásnak látszana, a
        // 2026-12-07-i napló 33 mp-e ez volt). A párosítás ugyanebben az ütemben jön (ArenaTick).
        _matchmaker.Restart(NowMs);
        Logger.LogInformation("CS2HUN: a szavazás véget ért, a pálya marad ({Message}, a pálya ideje most {Minutes:0.#} perc): az aréna megy tovább.",
            message, minutes);
        foreach (var player in ArenaPlayers())
        {
            if (player is not { IsValid: true, IsBot: false }) continue;
            player.PrintToChat(Msg(message));
            // Aki nem kap rögtön ellenfelet, annak az új panelen vissza az ellenfélkeresés (a szavazás alatt nem volt kint).
            var id = ArenaId(player);
            AfterThisMap(WaitingCardAfterSeconds, () => ArenaSafely(() =>
            {
                if (player.IsValid && HudFor(player)) ShowWaiting(player, id);
            }));
        }
    }
}

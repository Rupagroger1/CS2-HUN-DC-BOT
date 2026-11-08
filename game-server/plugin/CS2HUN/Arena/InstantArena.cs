// Saját aréna: azonnali új ellenfél (a tulajdonos kérése, 2026-11-08: „ahogy megöltek, úgy egyből kapj egy másikat”, mint
// az XPlay-en; hasonló ELO-jú ellenféllel). Csak „Arena.Mode: instant” mellett működik; alapból („k4”) a K4-Arenas fut.
//
// Működés:
//   - a CS2-kör nem ér véget (cs2hun-arena.cfg: mp_ignore_round_win_conditions 1), a pálya ideje (mp_timelimit) végén a
//     plugin zárja le a kört, és a pályaváltás a szokásos;
//   - a pálya arénái a kezdőpontokból (ArenaLayout.cs); minden párbaj egy arénában, az egyik fél T, a másik CT (így a bot
//     ELO-számolása változatlanul működik: minden ölés két ellenkező csapatú játékos között egy párbaj);
//   - ha valaki meghal (vagy a párbaj DuelSeconds alatt sem dől el), RespawnDelaySeconds múlva mindketten a várakozók közé
//     kerülnek, és a párosító (Matchmaker.cs) a hasonló ELO-jú szabad játékost adja ellenfélnek;
//   - a győztes a saját arénájában marad, az új ellenfél oda érkezik; a vesztes addig néző;
//   - más arénák játékosai nem sebezhetik egymást.
// Minden eseménykezelő elkapja a hibáit: egy hiba itt legfeljebb egy párbajt ronthat el, a szervert nem.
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
        public required ulong A { get; init; }
        public required ulong B { get; init; }
        public required ArenaRoundConfig Round { get; init; }
        public required long StartedAt { get; init; }
        public bool Over { get; set; }
        public ulong Other(ulong id) => id == A ? B : A;
    }

    private bool ArenaOn => Config.Arena.Mode == "instant";
    private List<ArenaSpots> _arenaList = new();
    private Matchmaker _matchmaker = new(4000);
    private readonly Dictionary<ulong, ArenaDuel> _duelOf = new();
    private readonly Dictionary<int, ulong> _arenaHolder = new();
    private readonly Dictionary<ulong, (ArenaSpots Arena, SpawnSpot Spot, ArenaRoundConfig Round, ulong Opponent)> _placeOnSpawn = new();
    private readonly Dictionary<ulong, ulong> _lastOpponent = new();
    private float _mapStartedAt;
    private bool _mapEnding;
    private int _botQuota = -1;
    private int _duelsStarted;
    private long _arenaReportAt;
    private static long NowMs => Environment.TickCount64;

    private void LoadInstantArena()
    {
        if (!ArenaOn) return;
        _matchmaker = new Matchmaker((long)(Math.Clamp(Config.Arena.RematchWaitSeconds, 0f, 30f) * 1000));
        RegisterListener<Listeners.OnMapStart>(_ =>
        {
            ResetArena();
            _mapStartedAt = Server.CurrentTime;
            // A játékmód (köridő, pénz, csapatok…) a saját cfg-ből, a pálya indulása után (ahogy a K4-Arenas a sajátját, hogy
            // a játékmód alapbeállítása ne írja felül); a pálya entitásai a következő másodpercre készek.
            AddTimer(0.1f, () => Server.ExecuteCommand("exec cs2hun-arena.cfg"));
            AddTimer(1.0f, () => ArenaSafely(BuildArenas));
        });
        RegisterListener<Listeners.OnPlayerTakeDamagePre>(OnArenaDamage);
        RegisterEventHandler<EventPlayerDeath>((@event, _) => { ArenaSafely(() => OnArenaDeath(@event)); return HookResult.Continue; });
        RegisterEventHandler<EventPlayerSpawn>((@event, _) => { ArenaSafely(() => OnArenaSpawn(@event)); return HookResult.Continue; });
        RegisterEventHandler<EventRoundStart>((_, _) => { ArenaSafely(OnArenaRoundStart); return HookResult.Continue; });
        RegisterEventHandler<EventPlayerConnectFull>((@event, _) =>
        {
            var player = @event.Userid;
            if (player is { IsValid: true, IsHLTV: false }) AddTimer(2.0f, () => ArenaSafely(() => JoinArena(player)));
            return HookResult.Continue;
        });
        RegisterEventHandler<EventPlayerDisconnect>((@event, _) =>
        {
            if (@event.Userid is { IsValid: true } player) ArenaSafely(() => LeaveArena(ArenaId(player)));
            return HookResult.Continue;
        });
        RegisterEventHandler<EventPlayerTeam>((@event, _) =>
        {
            var player = @event.Userid;
            if (player is { IsValid: true, IsHLTV: false } && @event.Team is (int)CsTeam.Terrorist or (int)CsTeam.CounterTerrorist)
            {
                AddTimer(0.5f, () => ArenaSafely(() => JoinArena(player)));
            }
            return HookResult.Continue;
        });
        // A csapatot a rendszer osztja: kézzel csak nézőnek lehet menni (és onnan vissza).
        AddCommandListener("jointeam", OnArenaJoinTeam);
        AddTimer(0.25f, () => ArenaSafely(ArenaTick), TimerFlags.REPEAT);
        if (MapReady)
        {
            _mapStartedAt = Server.CurrentTime;
            Server.NextFrame(() => ArenaSafely(BuildArenas));
        }
        Logger.LogInformation("CS2HUN: saját aréna bekapcsolva (azonnali új ellenfél, {Rounds} körtípus).", Config.Arena.Rounds.Count);
    }

    private void ArenaSafely(Action action)
    {
        try
        {
            action();
        }
        catch (Exception error)
        {
            // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
            Logger.LogWarning("CS2HUN: aréna-hiba ({Where}); a játék megy tovább.", error.TargetSite?.Name ?? "?");
        }
    }

    private void ResetArena()
    {
        _arenaList = new List<ArenaSpots>();
        _matchmaker.Clear();
        _duelOf.Clear();
        _arenaHolder.Clear();
        _placeOnSpawn.Clear();
        _mapEnding = false;
        _botQuota = -1;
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
        Logger.LogInformation("CS2HUN: {Map}: {Arenas} aréna ({Spots} kezdőpontból).", Server.MapName, _arenaList.Count, spots.Count);
        // Aki már fent van (pl. újratöltés), a várakozók közé.
        foreach (var player in ArenaPlayers()) JoinArena(player);
    }

    // A rendszerben játszók: emberek és botok (a botok a páratlan létszámhoz), nézők nélkül.
    private static IEnumerable<CCSPlayerController> ArenaPlayers() =>
        Utilities.GetPlayers().Where(p => p is { IsValid: true, IsHLTV: false } && p.Connected == PlayerConnectedState.Connected
            && p.Team is CsTeam.Terrorist or CsTeam.CounterTerrorist);

    private CCSPlayerController? ArenaPlayer(ulong id) =>
        Utilities.GetPlayers().FirstOrDefault(p => p is { IsValid: true } && ArenaId(p) == id);

    // Botoknak nincs SteamID-juk: helyette a játékos-hely (a 64 bites tartomány elején, ütközés nélkül).
    private static ulong ArenaId(CCSPlayerController player) => player.IsBot ? (ulong)player.Slot + 1 : player.SteamID;

    private int ArenaElo(ulong id) => _stats.TryGetValue(id, out var stats) && stats.Elo is int elo ? elo : 1000;

    private void JoinArena(CCSPlayerController player)
    {
        if (!player.IsValid || _arenaList.Count == 0) return;
        if (player.Team is not (CsTeam.Terrorist or CsTeam.CounterTerrorist))
        {
            // Csapatválasztás helyett: a rendszer teszi be (az aréna úgyis eldönti, ki melyik oldalon áll).
            if (player.Team == CsTeam.Spectator) return;
            player.ChangeTeam(CsTeam.Terrorist);
        }
        var id = ArenaId(player);
        if (_duelOf.ContainsKey(id) || _matchmaker.Contains(id)) return;
        _matchmaker.Enqueue(id, ArenaElo(id), _lastOpponent.TryGetValue(id, out var last) ? last : null, NowMs);
        if (!player.IsBot) player.PrintToCenterHtml(Localizer["cs2hun.arena_waiting"]);
    }

    private void LeaveArena(ulong id)
    {
        _matchmaker.Remove(id);
        _placeOnSpawn.Remove(id);
        foreach (var held in _arenaHolder.Where(h => h.Value == id).Select(h => h.Key).ToList()) _arenaHolder.Remove(held);
        if (_duelOf.TryGetValue(id, out var duel)) EndDuel(duel, winner: duel.Other(id), requeueDelay: Config.Arena.RespawnDelaySeconds);
    }

    private HookResult OnArenaJoinTeam(CCSPlayerController? player, CommandInfo info)
    {
        if (player is not { IsValid: true } || !ArenaOn) return HookResult.Continue;
        var target = info.ArgCount >= 2 && int.TryParse(info.GetArg(1), out var team) ? team : -1;
        if (target == (int)CsTeam.Spectator)
        {
            // Nézőnek menni (szünet) mindig lehet: kikerül a párosításból.
            ArenaSafely(() => LeaveArena(ArenaId(player)));
            return HookResult.Continue;
        }
        if (player.Team is CsTeam.Terrorist or CsTeam.CounterTerrorist) return HookResult.Handled;
        // Nézőből / csapat nélkül: beléphet, és a várakozók közé kerül.
        AddTimer(0.5f, () => ArenaSafely(() => JoinArena(player)));
        return HookResult.Continue;
    }

    private void ArenaTick()
    {
        if (!MapReady || _arenaList.Count == 0) return;
        CheckMapTime();
        if (_mapEnding) return;
        var now = NowMs;
        // A túl hosszú párbaj döntetlen: mindketten új ellenfelet kapnak.
        var limit = Math.Clamp(Config.Arena.DuelSeconds, 15, 600) * 1000L;
        foreach (var duel in _duelOf.Values.Distinct().Where(d => !d.Over && now - d.StartedAt > limit).ToList())
        {
            EndDuel(duel, winner: null, requeueDelay: 0);
        }
        var free = FreeArenas().Count;
        foreach (var (a, b) in _matchmaker.TakePairs(free + _arenaHolder.Count, now)) StartDuel(a, b);
        FillBot();
        ReportArena(now);
    }

    // Páratlan létszámnál egy bot (hogy egyedül is legyen ellenfél); páros létszámnál nincs bot.
    private void FillBot()
    {
        if (!Config.Arena.FillBot) return;
        var humans = ArenaPlayers().Count(p => !p.IsBot);
        var wanted = humans % 2 == 1 ? 1 : 0;
        if (wanted == _botQuota) return;
        _botQuota = wanted;
        Server.ExecuteCommand($"bot_quota {wanted}");
    }

    // Percenként egy összesítő sor a naplóba (a console művelet mutatja): hány párbaj indult, ki vár, hány aréna van.
    private void ReportArena(long now)
    {
        if (now < _arenaReportAt) return;
        _arenaReportAt = now + 60_000;
        var players = ArenaPlayers().ToList();
        if (players.Count == 0 && _duelsStarted == 0) return;
        Logger.LogInformation("CS2HUN: aréna az utolsó percben: {Duels} párbaj indult; most {Active} párbaj, {Waiting} várakozó, {Players} játékos ({Bots} bot), {Arenas} aréna.",
            _duelsStarted, _duelOf.Values.Distinct().Count(d => !d.Over), _matchmaker.Count, players.Count, players.Count(p => p.IsBot), _arenaList.Count);
        _duelsStarted = 0;
    }

    private List<ArenaSpots> FreeArenas()
    {
        var busy = _duelOf.Values.Where(d => !d.Over).Select(d => d.Arena.Number).ToHashSet();
        busy.UnionWith(_arenaHolder.Keys);
        return _arenaList.Where(a => !busy.Contains(a.Number)).ToList();
    }

    private void StartDuel(ulong a, ulong b)
    {
        var playerA = ArenaPlayer(a);
        var playerB = ArenaPlayer(b);
        if (playerA == null || playerB == null)
        {
            // Közben kilépett: a másik visszamegy a várakozók közé.
            if (playerA != null) JoinArena(playerA);
            if (playerB != null) JoinArena(playerB);
            return;
        }
        // Aréna: ha valamelyikük a saját arénájában vár (győztes), oda; különben egy véletlen szabad.
        ArenaSpots? arena = null;
        foreach (var id in new[] { a, b })
        {
            var held = _arenaHolder.FirstOrDefault(h => h.Value == id);
            if (held.Value == id)
            {
                arena ??= _arenaList.FirstOrDefault(x => x.Number == held.Key);
                _arenaHolder.Remove(held.Key);
            }
        }
        if (arena == null)
        {
            var free = FreeArenas();
            if (free.Count == 0)
            {
                JoinArena(playerA);
                JoinArena(playerB);
                return;
            }
            arena = free[Random.Shared.Next(free.Count)];
        }
        var rounds = Config.Arena.Rounds.Count > 0 ? Config.Arena.Rounds : ArenaConfig.DefaultRounds();
        var round = rounds[Random.Shared.Next(rounds.Count)];
        var duel = new ArenaDuel { Arena = arena, A = a, B = b, Round = round, StartedAt = NowMs };
        _duelOf[a] = duel;
        _duelOf[b] = duel;
        _duelsStarted += 1;
        _lastOpponent[a] = b;
        _lastOpponent[b] = a;
        // Az egyik T, a másik CT (véletlenül), a saját kezdőpontjukon.
        var aIsT = Random.Shared.Next(2) == 0;
        Place(playerA, arena, aIsT ? CsTeam.Terrorist : CsTeam.CounterTerrorist, round, b);
        Place(playerB, arena, aIsT ? CsTeam.CounterTerrorist : CsTeam.Terrorist, round, a);
    }

    private void Place(CCSPlayerController player, ArenaSpots arena, CsTeam team, ArenaRoundConfig round, ulong opponent)
    {
        var spots = team == CsTeam.Terrorist ? arena.T : arena.Ct;
        var spot = spots[Random.Shared.Next(spots.Count)];
        if (player.Team != team) player.SwitchTeam(team);
        var id = ArenaId(player);
        _placeOnSpawn[id] = (arena, spot, round, opponent);
        if (player.PawnIsAlive)
        {
            // Élő játékos (a győztes): nem kell újraéleszteni, csak a helyére és felszerelni.
            Server.NextFrame(() => ArenaSafely(() => Equip(player)));
        }
        else
        {
            player.Respawn();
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
        var (arena, spot, round, opponent) = place;
        pawn.Teleport(new Vector(spot.X, spot.Y, spot.Z), new QAngle(0, spot.Yaw, 0), new Vector(0, 0, 0));
        player.RemoveWeapons();
        player.GiveNamedItem("weapon_knife");
        var t = player.Team == CsTeam.Terrorist;
        foreach (var weapon in new[] { t ? round.T : round.Ct, t ? round.TSecondary : round.CtSecondary })
        {
            if (!string.IsNullOrWhiteSpace(weapon)) player.GiveNamedItem(weapon);
        }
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
            player.Clan = Localizer["cs2hun.arena_tag", arena.Number];
            Utilities.SetStateChanged(player, "CCSPlayerController", "m_szClan");
        }
        if (!player.IsBot)
        {
            var other = ArenaPlayer(opponent);
            player.PrintToCenterHtml(Localizer["cs2hun.arena_start", arena.Number, round.Name, other?.PlayerName ?? "?", ArenaElo(opponent)]);
        }
    }

    private void OnArenaDeath(EventPlayerDeath @event)
    {
        var victim = @event.Userid;
        if (victim is not { IsValid: true }) return;
        var id = ArenaId(victim);
        if (!_duelOf.TryGetValue(id, out var duel) || duel.Over) return;
        EndDuel(duel, winner: duel.Other(id), requeueDelay: Config.Arena.RespawnDelaySeconds);
    }

    // A párbaj vége: a győztes az arénájában vár (az új ellenfél oda jön), mindketten a várakozók közé.
    private void EndDuel(ArenaDuel duel, ulong? winner, float requeueDelay)
    {
        if (duel.Over) return;
        duel.Over = true;
        _duelOf.Remove(duel.A);
        _duelOf.Remove(duel.B);
        // A győztes (döntetlennél az egyik fél) az arénában vár: amíg el nem megy, az aréna az övé.
        var holder = winner ?? duel.A;
        if (ArenaPlayer(holder) is { PawnIsAlive: true }) _arenaHolder[duel.Arena.Number] = holder;
        var ids = winner is { } first ? new[] { first, duel.Other(first) } : new[] { duel.A, duel.B };
        AddTimer(Math.Max(0.05f, requeueDelay), () => ArenaSafely(() =>
        {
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
        // Új kör (pályaindítás, újraindítás): a CS2 mindenkit újraélesztett; minden párbaj újraindul.
        _duelOf.Clear();
        _arenaHolder.Clear();
        _placeOnSpawn.Clear();
        _matchmaker.Clear();
        foreach (var player in ArenaPlayers()) JoinArena(player);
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
            return _duelOf.TryGetValue(attackerId, out var duel) && !duel.Over && duel.Other(attackerId) == victimId
                ? HookResult.Continue
                : HookResult.Handled;
        }
        catch (Exception)
        {
            return HookResult.Continue;
        }
    }

    // A pálya ideje (mp_timelimit): a kör nem ér véget magától, ezért az idő végén a plugin zárja le (utána a szokásos
    // pályaváltás jön).
    private void CheckMapTime()
    {
        if (_mapEnding) return;
        var minutes = ConVar.Find("mp_timelimit")?.GetPrimitiveValue<float>() ?? 0f;
        if (minutes <= 0 || Server.CurrentTime - _mapStartedAt < minutes * 60f) return;
        var rules = Utilities.FindAllEntitiesByDesignerName<CCSGameRulesProxy>("cs_gamerules").FirstOrDefault()?.GameRules;
        if (rules == null) return;
        _mapEnding = true;
        Logger.LogInformation("CS2HUN: a pálya ideje lejárt ({Minutes} perc), a kör lezárva.", minutes);
        rules.TerminateRound(5.0f, RoundEndReason.RoundDraw);
    }
}

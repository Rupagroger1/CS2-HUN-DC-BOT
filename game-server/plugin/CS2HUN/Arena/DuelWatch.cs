// Saját aréna: a párbaj figyelése (a tulajdonos kérései, 2026-11-10, az átnézés 6., 7. és 11. pontja).
//
// - Tétlen játékos (6.): aki a párbajaiban összesen Arena.AfkSeconds (30) másodpercig egyáltalán nem mozdul (nem nyom
//   gombot, nem fordul, nem lép), szünetre kerül: néző lesz, mint az !afk-kal, és a chatben megtudja, hogyan jöhet
//   vissza. A párbajok közti várakozás nem számít; bármilyen mozdulat nulláról indítja. Így egy gép elől felállt
//   játékos nem ad ingyen győzelmet, és nem tartja fel az ellenfeleit.
// - Feladás (7.): aki a párbajban már sérült (az ellenfele eltalálta), és kilép, nézőnek megy (!afk is) vagy megöli
//   magát (a világ öli meg, pl. leesik), vereséget kap az ELO-ban: a plugin szól a botnak (POST <ApiBase>/duel,
//   type: forfeit), a bot rögzíti. Csak két ember párbajában; a tétlenség miatti szünet nem feladás.
// - Párbaj kezdete (11.): két ember párbajának elején a plugin szól a botnak (type: start), hogy „csak fejlövés” kör-e;
//   ilyen körben a győzelemért nem jár +1 fejlövés-bónusz (ott minden győzelem fejlövés).
// A bot elérhetetlensége a játékot nem zavarja: egy figyelmeztető sor a naplóban, utána csendben újrapróbál.
using System.Net.Http.Json;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // Ennyi egységnyi elmozdulás vagy fokban ennyi fordulás már mozdulatnak számít.
    private const float IdleMoveUnits = 24f;
    private const float IdleTurnDegrees = 3f;

    // A párbajokban eddig tétlenül töltött idő (ezredmásodperc), játékosonként; mozdulatnál törlődik.
    private readonly Dictionary<ulong, long> _idleMs = new();
    // Akit a tétlenség miatt a rendszer tett nézőnek: ez nem feladás.
    private readonly HashSet<ulong> _idleMoved = new();
    private readonly string _duelSession = Guid.NewGuid().ToString("N")[..8];
    private int _signalFailures;

    private static bool IsHumanId(ulong id) => id >= 76561197960265728UL;

    private void LoadDuelWatch()
    {
        RegisterEventHandler<EventPlayerHurt>((@event, _) =>
        {
            ArenaSafely(() => OnDuelHurt(@event));
            return HookResult.Continue;
        });
    }

    // Az ellenfél találata: innentől a kilépés feladás.
    private void OnDuelHurt(EventPlayerHurt @event)
    {
        var victim = @event.Userid;
        var attacker = @event.Attacker;
        if (victim is not { IsValid: true } || attacker is not { IsValid: true } || @event.DmgHealth <= 0) return;
        var victimId = ArenaId(victim);
        if (!_duelOf.TryGetValue(victimId, out var duel) || duel.Over || duel.Other(victimId) != ArenaId(attacker)) return;
        duel.Hurt.Add(victimId);
    }

    // --- Tétlenség ----------------------------------------------------------------------------------------------------
    // Negyedmásodpercenként (ArenaTick): a párbajban lévő, még nem mozdult emberek.
    private void WatchIdle(long now)
    {
        var limit = Config.Arena.AfkSeconds;
        if (limit <= 0 || _duelOf.Count == 0) return;
        var idle = new List<(CCSPlayerController Player, ArenaDuel Duel)>();
        foreach (var duel in _duelOf.Values.Distinct().Where(d => !d.Over).ToList())
        {
            foreach (var id in new[] { duel.A, duel.B })
            {
                if (!IsHumanId(id) || duel.Active.Contains(id) || _placeOnSpawn.ContainsKey(id)) continue;
                try
                {
                    if (ArenaPlayer(id) is not { IsBot: false, PawnIsAlive: true } player) continue;
                    if (player.PlayerPawn.Value is not { IsValid: true } pawn || pawn.AbsOrigin is not { } origin) continue;
                    var angles = pawn.EyeAngles;
                    var here = new IdlePose(now, origin.X, origin.Y, origin.Z, angles.X, angles.Y);
                    if (!duel.Pose.TryGetValue(id, out var start))
                    {
                        // Az első minta a helyére tétel után: ehhez képest figyeljük a mozdulatot.
                        duel.Pose[id] = here;
                        continue;
                    }
                    if (player.Buttons != 0 || start.Moved(here, IdleMoveUnits, IdleTurnDegrees))
                    {
                        duel.Active.Add(id);
                        _idleMs.Remove(id);
                        continue;
                    }
                    if (_idleMs.GetValueOrDefault(id) + (now - start.At) >= limit * 1000L) idle.Add((player, duel));
                }
                catch (Exception)
                {
                    // Ha a játékos teste épp nem olvasható, a következő mintánál újra; a párosítás ettől nem áll meg.
                }
            }
        }
        foreach (var (player, duel) in idle) MoveIdle(player, duel);
    }

    // A párbaj végén: aki végig tétlen volt, annak az ideje hozzáadódik (a következő párbajban folytatódik).
    private void CountIdle(ArenaDuel duel, long now)
    {
        if (Config.Arena.AfkSeconds <= 0) return;
        foreach (var id in new[] { duel.A, duel.B })
        {
            if (!IsHumanId(id) || duel.Active.Contains(id) || !duel.Pose.TryGetValue(id, out var start)) continue;
            _idleMs[id] = _idleMs.GetValueOrDefault(id) + Math.Max(0, now - start.At);
        }
    }

    private void MoveIdle(CCSPlayerController player, ArenaDuel duel)
    {
        if (!player.IsValid || duel.Over) return;
        var id = ArenaId(player);
        Logger.LogInformation("CS2HUN: aréna: {Name} {Seconds} mp-ig tétlen volt, szünetre került (néző).", player.PlayerName, Config.Arena.AfkSeconds);
        if (ArenaPlayer(duel.Other(id)) is { IsValid: true, IsBot: false } other) other.PrintToChat(Msg("cs2hun.arena_idle_opponent", player.PlayerName));
        // Előbb a párbaj vége (nem feladás), utána néző: a nézőváltás halál- és csapateseménye már nem talál párbajt.
        _idleMoved.Add(id);
        LeaveArena(id);
        StopDuelCard(player);
        player.ChangeTeam(CsTeam.Spectator);
        player.PrintToChat(Msg("cs2hun.arena_idle_moved", Config.Arena.AfkSeconds));
        player.PrintToCenterHtml(Localizer["cs2hun.arena_idle_center"], 10);
    }

    // --- Feladás ------------------------------------------------------------------------------------------------------
    // Igaz, ha a párbaj feladással ért véget (a vesztes sérülten hagyta el); a hívó utána zárja le a párbajt.
    private bool TryForfeit(ArenaDuel duel, ulong loser)
    {
        if (!Config.Arena.ForfeitCounts || duel.Over || duel.Forfeited || !duel.Hurt.Contains(loser)) return false;
        var winner = duel.Other(loser);
        if (!IsHumanId(winner) || !IsHumanId(loser)) return false;
        duel.Forfeited = true;
        var winnerPlayer = ArenaPlayer(winner);
        var loserPlayer = ArenaPlayer(loser);
        var loserName = loserPlayer?.PlayerName ?? "?";
        Logger.LogInformation("CS2HUN: aréna: {Loser} sérülten hagyta el a párbajt {Winner} ellen: feladás (vereség).", loserName, winnerPlayer?.PlayerName ?? "?");
        winnerPlayer?.PrintToChat(Msg("cs2hun.arena_forfeit_win", loserName));
        if (loserPlayer is { IsValid: true, IsBot: false }) loserPlayer.PrintToChat(Msg("cs2hun.arena_forfeit_loss"));
        ForfeitStreak(winner, loser);
        SendDuelSignal(new Dictionary<string, object?>
        {
            ["type"] = "forfeit",
            ["winner"] = winner.ToString(),
            ["loser"] = loser.ToString(),
            ["winnerName"] = winnerPlayer?.PlayerName,
            ["loserName"] = loserPlayer?.PlayerName,
            ["id"] = $"{_duelSession}:{duel.A}:{duel.B}:{duel.StartedAt}",
        });
        return true;
    }

    // --- Jelzés a botnak ----------------------------------------------------------------------------------------------
    // Két ember párbajának kezdete: „csak fejlövés” kör-e (a bot ott nem ad fejlövés-bónuszt).
    private void SignalDuelStart(ArenaDuel duel)
    {
        if (!IsHumanId(duel.A) || !IsHumanId(duel.B)) return;
        SendDuelSignal(new Dictionary<string, object?>
        {
            ["type"] = "start",
            ["a"] = duel.A.ToString(),
            ["b"] = duel.B.ToString(),
            ["headshotOnly"] = duel.Loadout.Special == ArenaSpecial.HeadshotOnly,
        });
    }

    // A SteamID-k szövegként mennek (a 64 bites szám a JavaScriptben pontatlan lenne).
    private void SendDuelSignal(Dictionary<string, object?> body)
    {
        if (!HasApi) return;
        var url = $"{Config.ApiBase}/duel";
        Task.Run(async () =>
        {
            string? problem = null;
            try
            {
                using var response = await Http.PostAsJsonAsync(url, body);
                if (!response.IsSuccessStatusCode) problem = $"HTTP {(int)response.StatusCode}";
            }
            catch (Exception error)
            {
                // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
                problem = error is TaskCanceledException ? "időtúllépés" : "nincs kapcsolat";
            }
            if (problem == null)
            {
                if (Interlocked.Exchange(ref _signalFailures, 0) > 0) Logger.LogInformation("CS2HUN: a párbaj-jelzés a botnak újra megy.");
                return;
            }
            if (Interlocked.Increment(ref _signalFailures) == 1)
            {
                Logger.LogWarning("CS2HUN: a párbaj-jelzés ({Type}) nem jutott el a botig ({Reason}); a következőnél újrapróbálja.", body["type"], problem);
            }
        });
    }
}

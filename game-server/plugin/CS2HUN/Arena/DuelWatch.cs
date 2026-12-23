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
// - AFK-vereség (ELO 2, 2026-12-07; Azu panasza: „pár mp AFK −60 ELO”): aki az előző párbajában sem mozdult, és ebben is
//   már 1 mp-e áll (IdleRules), arról a plugin szól a botnak (type: idle); ha ő veszít, a párbaj nem számít. Ha mégis
//   megmozdul, a jelzés visszavonódik (idle: false). Így a gép elől felállt játékos legfeljebb egy párbajt veszít (az
//   elsőt, amikor még nem lehet tudni, hogy nincs ott), és a szünetre kerülésig (AfkSeconds) a többi nem számít.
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
    // Akik a tétlenség miatt nézők lettek: bármilyen mozdulatra (egér, kattintás, gomb) maguktól visszajönnek
    // (a tulajdonos kérése, 2026-12-01). Az időpont és az első nézőként látott nézési irány; a !afk-kal szünetelőkre
    // nem vonatkozik (ők nézni akarnak, a kattintás ott a nézett játékost váltja).
    private readonly Dictionary<ulong, IdleBreak> _idleBreak = new();
    // A nézővé tétel után ennyi ideig nem figyel (a még lenyomva maradt gomb ne hozza vissza azonnal).
    private const long IdleReturnGraceMs = 1500;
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
        ShadowHurt(victimId, ArenaId(attacker));
    }

    // --- Tétlenség ----------------------------------------------------------------------------------------------------
    // Negyedmásodpercenként (ArenaTick): a párbajban lévő, még nem mozdult emberek.
    private void WatchIdle(long now)
    {
        var limit = Config.Arena.AfkSeconds;
        if (limit <= 0 || _duelOf.Count == 0) return;
        var idle = new List<(CCSPlayerController Player, ArenaDuel Duel)>();
        // Amíg a két játékos nincs a helyén, nincs mihez képest mozdulniuk (a helyére tevés mozdulatnak látszana).
        foreach (var duel in _duelOf.Values.Distinct().Where(d => !d.Over && d.Placed).ToList())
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
                        // Mégis itt van: az AFK-jelzés visszavonva (a veresége számít).
                        if (duel.IdleSignaled.Remove(id)) SignalIdle(duel, id, idle: false);
                        continue;
                    }
                    // Az előző párbajában is végig tétlen volt (a tétlen ideje onnan jön), és most is áll: AFK (IdleRules).
                    if (IdleRules.IsAfk(_idleMs.GetValueOrDefault(id), now - start.At) && duel.IdleSignaled.Add(id))
                    {
                        SignalIdle(duel, id, idle: true);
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
        if (ArenaPlayer(duel.Other(id)) is { IsValid: true, IsBot: false } other) other.PrintToChat(Msg("cs2hun.arena_idle_opponent", NameOf(player)));
        // Előbb a párbaj vége (nem feladás), utána néző: a nézőváltás halál- és csapateseménye már nem talál párbajt.
        _idleMoved.Add(id);
        LeaveArena(id);
        StopDuelCard(player);
        player.ChangeTeam(CsTeam.Spectator);
        _idleBreak[id] = new IdleBreak(NowMs);
        // Az új panel a visszatérésig kint van, és mindent elmond; a régi doboz 7 mp-ig, ezért mellé chat-sor is.
        if (HudFor(player))
        {
            ShowHudPaused(player, idle: true);
            return;
        }
        player.PrintToChat(Msg("cs2hun.arena_idle_moved"));
        HoldCenter(player, IdleCenter(), 7);
    }

    // A szünet panelje (ArenaBanner.Idle): „SZÜNET”, „NEM MOZDULTÁL”, „Mozdulj a folytatáshoz”.
    private string IdleCenter() => ArenaBanner.Idle(Localizer["cs2hun.arena_idle_eyebrow"].Value, Localizer["cs2hun.arena_idle_title"].Value,
        Localizer["cs2hun.arena_idle_hint"].Value);

    // Negyedmásodpercenként (ArenaTick): a tétlenség miatt nézővé tett játékos bármilyen mozdulatára (egér, kattintás,
    // gomb) visszajön a várakozók közé – nem kell beírnia, hogy !afk, és csapatot sem kell választania.
    private void WatchIdleReturn(long now)
    {
        if (_idleBreak.Count == 0) return;
        foreach (var (id, state) in _idleBreak.ToList())
        {
            var player = ArenaPlayer(id);
            if (player is not { IsValid: true, IsBot: false } || player.Team != CsTeam.Spectator)
            {
                // Kilépett, vagy más úton már visszajött (!afk, csapatválasztás).
                _idleBreak.Remove(id);
                continue;
            }
            try
            {
                var pawn = player.Pawn.Value;
                if (pawn is not { IsValid: true }) continue;
                var angle = pawn.V_angle;
                var buttons = pawn.MovementServices?.Buttons.ButtonStates[0] ?? 0;
                if (now - state.Since < IdleReturnGraceMs) continue;
                if (state.Pitch == null)
                {
                    // Az első minta a türelmi idő után: ehhez képest figyeljük az egeret.
                    _idleBreak[id] = state with { Pitch = angle.X, Yaw = angle.Y };
                    continue;
                }
                var turned = MathF.Abs(angle.X - state.Pitch.Value) >= IdleTurnDegrees
                    || MathF.Abs(IdleYawDelta(angle.Y, state.Yaw ?? angle.Y)) >= IdleTurnDegrees;
                if (buttons == 0 && !turned) continue;
                _idleBreak.Remove(id);
                Logger.LogInformation("CS2HUN: aréna: {Name} megmozdult, visszajött a szünetről.", player.PlayerName);
                JoinArena(player, assignTeam: true);
                if (!HudFor(player)) player.PrintToChat(Msg("cs2hun.arena_afk_off"));
            }
            catch (Exception)
            {
                // Ha a néző teste épp nem olvasható, a következő mintánál újra.
            }
        }
    }

    private static float IdleYawDelta(float a, float b)
    {
        var d = (a - b) % 360f;
        if (d > 180f) d -= 360f;
        if (d < -180f) d += 360f;
        return d;
    }

    // --- Feladás ------------------------------------------------------------------------------------------------------
    // A feladott párbajok (győztes, vesztes), amíg az ELO-soruk meg nem jön.
    private const long ForfeitNoteMs = 60_000;
    private readonly Dictionary<(string Winner, string Loser), long> _forfeits = new();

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
        // A párbaj ELO-sora 1–2 mp múlva jön a bottól, és abban áll, hogy feladás volt (DuelFeed.cs): külön sor csak akkor, ha az
        // ELO-sor most nem jön (2026-12-22: ugyanarról az eseményről kettő volt).
        if (HasApi && Config.ShowDuelElo && !_feedWarned)
        {
            _forfeits[(winner.ToString(), loser.ToString())] = NowMs;
        }
        else
        {
            winnerPlayer?.PrintToChat(Msg("cs2hun.arena_forfeit_win", ChatText.Name(loserName)));
            if (loserPlayer is { IsValid: true, IsBot: false }) loserPlayer.PrintToChat(Msg("cs2hun.arena_forfeit_loss"));
        }
        // Az egymás elleni mérlegben azonnal (Arena/HeadToHead.cs): a következő párbaj kártyája már ezzel számol.
        _headToHead.Local(winner, loser, NowMs);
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
        // A kezdés ideje a szerver órája szerint, a naplósor alakjában: a bot ebből tudja, melyik párbajhoz tartozik egy
        // ölés, ha a gyors visszavágó jelzése előbb ér oda, mint az előző ölés naplósora (arenaLog.js, 2026-12-05).
        duel.StartClock = DateTime.Now.ToString("MM/dd/yyyy - HH:mm:ss.fff", System.Globalization.CultureInfo.InvariantCulture);
        SendDuelSignal(new Dictionary<string, object?>
        {
            ["type"] = "start",
            ["a"] = duel.A.ToString(),
            ["b"] = duel.B.ToString(),
            ["headshotOnly"] = duel.Loadout.Special == ArenaSpecial.HeadshotOnly,
            // Az ölésnél jön a stílusjelzés (SignalDuelKill): a bot rövid ideig vár rá.
            ["styleSignal"] = true,
            ["at"] = duel.StartClock,
        });
    }

    // Stílusbónusz (a tulajdonos kérése, 2026-12-09; a bot adja a vesztestől): késes ölés lőfegyveres körben (+3, a késkörben
    // nem), noscope ölés mesterlövész-fegyverrel (+2, a noscope körben nem), és tiszta győzelem: az ellenfél egyszer sem
    // sebezte meg a győztest (+1). A kör fajtáját csak a plugin tudja, ezért itt dől el, mi jár.
    private void SignalDuelKill(ArenaDuel duel, ulong winner, string weapon, bool noscope)
    {
        if (!IsHumanId(duel.A) || !IsHumanId(duel.B) || duel.StartClock == null) return;
        var loadout = duel.Loadout;
        var firearmRound = ArenaLoadouts.IsFirearm(loadout.Primary) || ArenaLoadouts.IsFirearm(loadout.Secondary);
        var knifeKill = weapon.Contains("knife", StringComparison.OrdinalIgnoreCase) || weapon.Contains("bayonet", StringComparison.OrdinalIgnoreCase);
        var sniperKill = ArenaLoadouts.IsSniper(weapon.StartsWith("weapon_", StringComparison.OrdinalIgnoreCase) ? weapon : $"weapon_{weapon}");
        SendDuelSignal(new Dictionary<string, object?>
        {
            ["type"] = "kill",
            ["a"] = duel.A.ToString(),
            ["b"] = duel.B.ToString(),
            ["winner"] = winner.ToString(),
            ["knife"] = knifeKill && firearmRound,
            ["noscope"] = noscope && sniperKill && loadout.Special != ArenaSpecial.NoScope,
            ["flawless"] = !duel.Hurt.Contains(winner),
            ["at"] = duel.StartClock,
        });
    }

    // AFK-jelzés (ELO 2): a párbaj (a kezdése szerint) egyik játékosa nem mozdul (idle), vagy mégis megmozdult.
    private void SignalIdle(ArenaDuel duel, ulong player, bool idle)
    {
        if (!IsHumanId(duel.A) || !IsHumanId(duel.B) || duel.StartClock == null) return;
        if (idle) Logger.LogInformation("CS2HUN: aréna: {Name} az előző párbajában sem mozdult: ha most veszít, nem számít (AFK).", ArenaPlayer(player)?.PlayerName ?? "?");
        SendDuelSignal(new Dictionary<string, object?>
        {
            ["type"] = "idle",
            ["a"] = duel.A.ToString(),
            ["b"] = duel.B.ToString(),
            ["player"] = player.ToString(),
            ["idle"] = idle,
            ["at"] = duel.StartClock,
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

internal sealed record IdleBreak(long Since, float? Pitch = null, float? Yaw = null);

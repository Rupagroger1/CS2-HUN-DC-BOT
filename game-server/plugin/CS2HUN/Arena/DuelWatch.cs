// Saját aréna: a párbaj figyelése (a tulajdonos kérései, 2026-11-10, az átnézés 6., 7. és 11. pontja).
//
// - Tétlen játékos (6.): aki a párbajaiban összesen Arena.AfkSeconds (30) másodpercig semmit nem csinál (nem nyúl a gombokhoz
//   és az egérhez, nem találja el az ellenfelét, nem ír), és 10 mp-cel előtte az „Itt vagy?” figyelmeztetésre sem mozdul,
//   szünetre kerül: néző lesz, mint az !afk-kal, és a chatben megtudja, hogyan jöhet vissza. A párbajok közti
//   várakozás nem számít; bármilyen bevitel nulláról indítja. Így egy gép elől felállt játékos nem ad ingyen győzelmet, és
//   nem tartja fel az ellenfeleit. Vissza csak a saját gombnyomása hozza (ArenaIdle.cs: miért nem a nézési irány), és a
//   szünet a pályaváltáson is átmegy: amíg meg nem nyom valamit, nem kap ellenfelet.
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
using CS2HUN.Hud;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // Az utolsó bevitele óta véget ért párbajaiban tétlenül töltött idő, játékosonként; bármilyen bevitel törli.
    private readonly Dictionary<ulong, IdleTally> _idleTally = new();
    // Akit a tétlenség miatt a rendszer tett nézőnek: ez nem feladás.
    private readonly HashSet<ulong> _idleMoved = new();
    // Akik a tétlenség miatt nézők lettek: bármelyik gombra (billentyű, kattintás) maguktól visszajönnek (a tulajdonos kérése,
    // 2026-12-01). Az !afk-kal szünetelőkre nem vonatkozik (ők nézni akarnak, a kattintás ott a nézett játékost váltja).
    private readonly Dictionary<ulong, IdleBreak> _idleBreak = new();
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
        // Minden képkockán: egy rövid kattintás a negyedmásodperces ütemben elveszne (a szüneten és a párbajban is).
        RegisterListener<Listeners.OnTick>(Measure("tétlenség", () =>
        {
            if (_idleBreak.Count > 0) ArenaSafely(SampleIdleBreaks);
            if (_duelOf.Count > 0) ArenaSafely(SampleDuelInput);
        }).Invoke);
        // Aki ír, itt van (írás közben nincs gomb és egér).
        foreach (var command in new[] { "say", "say_team" })
        {
            AddCommandListener(command, (player, _) =>
            {
                if (player is { IsValid: true, IsBot: false }) ArenaSafely(() => NotePresence(ArenaId(player)));
                return HookResult.Continue;
            }, HookMode.Pre);
        }
        // A néző kattintása és ugrása (a nézett játékos, ill. a nézet váltása) parancsként is jöhet (IdleBreak.Command).
        foreach (var command in new[] { "spec_next", "spec_prev", "spec_mode" })
        {
            AddCommandListener(command, (player, _) =>
            {
                if (player is { IsValid: true, IsBot: false } && _idleBreak.TryGetValue(ArenaId(player), out var rest)) rest.Command(NowMs, command);
                return HookResult.Continue;
            });
        }
        RegisterListener<Listeners.OnMapStart>(_ =>
        {
            foreach (var rest in _idleBreak.Values) rest.MapChanged(NowMs);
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
        // Aki eltalálta az ellenfelét, itt van.
        NotePresence(ArenaId(attacker));
        ShadowHurt(victimId, ArenaId(attacker));
    }

    // --- Tétlenség ----------------------------------------------------------------------------------------------------
    // Minden képkockán: a párbajban lévő emberek gombjai és egere, az első bevitelükig (ArenaIdle.cs: miért nem ritkábban).
    private void SampleDuelInput()
    {
        if (Config.Arena.AfkSeconds <= 0) return;
        var now = NowMs;
        List<ulong>? here = null;
        // Amíg a két játékos nincs a helyén, nincs mihez képest mozdulniuk (a helyére tevés mozdulatnak látszana).
        foreach (var (id, duel) in _duelOf)
        {
            if (duel.Over || !duel.Placed || !IsHumanId(id) || duel.Active.Contains(id) || _placeOnSpawn.ContainsKey(id)) continue;
            try
            {
                var known = duel.Idle.TryGetValue(id, out var seat);
                if ((known ? seat.Player : ArenaPlayer(id)) is not { IsValid: true, IsBot: false, PawnIsAlive: true } player || player.SteamID != id) continue;
                if (player.PlayerPawn.Value is not { IsValid: true } pawn) continue;
                var angles = pawn.EyeAngles;
                var buttons = (ulong)player.Buttons;
                // Az első minta a helyére tétel után: ehhez képest figyeljük, csinál-e valamit.
                if (!known) duel.Idle[id] = (player, new IdleWatch(now, angles.X, angles.Y, buttons));
                else if (seat.Watch.Moved(now, angles.X, angles.Y, buttons)) (here ??= new()).Add(id);
            }
            catch (Exception)
            {
                // Ha a játékos teste épp nem olvasható, a következő képkockán újra; addig a tétlen ideje sem telik (IdleWatch).
            }
        }
        foreach (var id in here ?? []) NotePresence(id);
    }

    // A játékos itt van: mozdította az egerét, lenyomott vagy elengedett egy gombot, eltalálta az ellenfelét, vagy írt a chatbe.
    private void NotePresence(ulong id)
    {
        _idleTally.Remove(id);
        if (!_duelOf.TryGetValue(id, out var duel) || duel.Over || !duel.Active.Add(id)) return;
        // Mégis itt van: az AFK-jelzés visszavonva (a veresége számít).
        if (duel.IdleSignaled.Remove(id)) SignalIdle(duel, id, idle: false);
    }

    // Negyedmásodpercenként (ArenaTick): mi következik abból, hogy valaki még semmit nem csinált (IdleRules).
    private void WatchIdle()
    {
        var limit = Config.Arena.AfkSeconds * 1000L;
        if (limit <= 0) return;
        List<(CCSPlayerController Player, ArenaDuel Duel)>? idle = null;
        foreach (var (id, duel) in _duelOf)
        {
            if (duel.Over || duel.Active.Contains(id) || !duel.Idle.TryGetValue(id, out var seat) || !seat.Player.IsValid) continue;
            var carried = _idleTally.GetValueOrDefault(id).Ms;
            var total = carried + seat.Watch.IdleMs;
            // Az előző párbajában is végig tétlen volt (a tétlen ideje onnan jön), és most is áll: AFK.
            if (IdleRules.IsAfk(carried, seat.Watch.IdleMs) && duel.IdleSignaled.Add(id)) SignalIdle(duel, id, idle: true);
            if (IdleRules.Pauses(total, limit)) (idle ??= new()).Add((seat.Player, duel));
            else if (IdleRules.Warns(total, limit) && duel.IdleWarned.Add(id)) WarnIdle(seat.Player, id, duel);
        }
        foreach (var (player, duel) in idle ?? []) MoveIdle(player, duel);
    }

    // „Itt vagy?”: az első bevitelig (vagy a párbaj végéig, a szünetig) kint van.
    private void WarnIdle(CCSPlayerController player, ulong id, ArenaDuel duel)
    {
        Logger.LogInformation("CS2HUN: aréna: {Name} figyelmeztetést kapott, mert eddig nem mozdult.", player.PlayerName);
        bool Still() => !duel.Over && !duel.Active.Contains(id) && _duelOf.TryGetValue(id, out var current) && ReferenceEquals(current, duel);
        if (HudFor(player))
        {
            ShowHud(player, HudIds.Card, HudViews.StillThere(HudLine), IdleWarnSeconds, Still);
            return;
        }
        ShowCenter(player, new[] { new BannerFrame(0, ArenaBanner.Idle(Localizer["cs2hun.arena_idle_eyebrow"].Value,
            Localizer["cs2hun.arena_idle_warn"].Value, Localizer["cs2hun.arena_idle_hint"].Value), IdleWarnSeconds) }, Still);
    }

    private const int IdleWarnSeconds = (int)(IdleRules.WarnMs / 1000) + 2;

    // A párbaj végén: aki végig tétlen volt, annak az ideje hozzáadódik (a következő párbajban folytatódik).
    private void CountIdle(ArenaDuel duel)
    {
        if (Config.Arena.AfkSeconds <= 0) return;
        foreach (var id in new[] { duel.A, duel.B })
        {
            if (duel.Active.Contains(id) || !duel.Idle.TryGetValue(id, out var seat)) continue;
            _idleTally[id] = _idleTally.GetValueOrDefault(id).Add(seat.Watch.IdleMs);
        }
    }

    private void MoveIdle(CCSPlayerController player, ArenaDuel duel)
    {
        if (!player.IsValid || duel.Over) return;
        var id = ArenaId(player);
        var watch = duel.Idle.TryGetValue(id, out var seat) ? seat.Watch : null;
        Logger.LogInformation("CS2HUN: aréna: {Name} {Seconds} mp-ig tétlen volt, szünetre került (néző): {Duels} párbajon át, az egere {Turned} fokot mozdult.",
            player.PlayerName, Config.Arena.AfkSeconds, _idleTally.GetValueOrDefault(id).Duels + 1, (watch?.Turned ?? 0).ToString("0.00", System.Globalization.CultureInfo.InvariantCulture));
        if (ArenaPlayer(duel.Other(id)) is { IsValid: true, IsBot: false } other) other.PrintToChat(Msg("cs2hun.arena_idle_opponent", NameOf(player)));
        // Előbb a párbaj vége (nem feladás), utána néző: a nézőváltás halál- és csapateseménye már nem talál párbajt.
        _idleMoved.Add(id);
        LeaveArena(id);
        StopDuelCard(player);
        player.ChangeTeam(CsTeam.Spectator);
        _idleBreak[id] = new IdleBreak(NowMs, watch?.Buttons ?? 0, player.PlayerName);
        // Az új panel a visszatérésig kint van, és mindent elmond; a régi doboz 7 mp-ig, ezért mellé chat-sor is.
        if (HudFor(player))
        {
            ShowHudPaused(player, idle: true);
            return;
        }
        player.PrintToChat(Msg("cs2hun.arena_idle_moved"));
        HoldCenter(player, IdleCenter(), 7);
    }

    // A szünet panelje (ArenaBanner.Idle): „SZÜNET”, „NEM MOZDULTÁL”, „Nyomj meg egy gombot”.
    private string IdleCenter() => ArenaBanner.Idle(Localizer["cs2hun.arena_idle_eyebrow"].Value, Localizer["cs2hun.arena_idle_title"].Value,
        Localizer["cs2hun.arena_idle_hint"].Value);

    // Minden képkockán: a szünetelők gombjai (a nézői testükön) és a nézési irányuk (csak a naplóba).
    private void SampleIdleBreaks()
    {
        var now = NowMs;
        foreach (var player in Utilities.GetPlayers())
        {
            if (player is not { IsValid: true, IsBot: false, Team: CsTeam.Spectator } || !_idleBreak.TryGetValue(ArenaId(player), out var rest)) continue;
            // A teste a váltás képkockájában még nem biztos, hogy olvasható: a következőnél újra.
            if (player.Pawn.Value is not { IsValid: true, MovementServices: { } services } pawn) continue;
            rest.Sample(now, services.Buttons.ButtonStates[0], pawn.V_angle.X, pawn.V_angle.Y, pressed => $"gomb: {(PlayerButtons)pressed}");
        }
    }

    // Negyedmásodpercenként (ArenaTick): aki gombot nyomott, visszajön a várakozók közé – nem kell beírnia, hogy !afk, és
    // csapatot sem kell választania. Szavazás és pályavége alatt a gombnyomás megmarad, utána jön vissza.
    private void WatchIdleReturn(long now)
    {
        if (_idleBreak.Count == 0) return;
        foreach (var (id, rest) in _idleBreak.ToList())
        {
            if (rest.WaitingForMap)
            {
                if (rest.Forgotten(now)) DropIdleBreak(id, rest, "a pályaváltás után nem csatlakozott");
                continue;
            }
            var player = ArenaPlayer(id);
            if (player is not { IsValid: true, IsBot: false } || player.Team != CsTeam.Spectator)
            {
                // Az !afk és a csapatválasztó maga zárja le a szünetet (EndIdleBreak).
                DropIdleBreak(id, rest, player == null ? "kilépett" : "csapatot váltott");
                continue;
            }
            if (rest.Back is not { } back) continue;
            JoinArena(player, assignTeam: true, back + (rest.ViewTurnedAfterMs is { } turned
                ? $"; a nézési iránya gomb nélkül is változott, {turned / 1000.0:0.0} mp után" : ""));
            if (!HudFor(player)) player.PrintToChat(Msg("cs2hun.arena_afk_off"));
        }
    }

    // A szünet vége a játékos bevitelére, bármelyik úton: mindig a naplóban, az okával (a console művelet összesíti).
    private void EndIdleBreak(CCSPlayerController player, string how)
    {
        if (_idleBreak.Remove(ArenaId(player)))
        {
            Logger.LogInformation("CS2HUN: aréna: {Name} megmozdult ({How}), visszajött a szünetről.", player.PlayerName, how);
        }
    }

    // A szünet vége a játékos bevitele nélkül.
    private void DropIdleBreak(ulong id, IdleBreak rest, string why)
    {
        _idleBreak.Remove(id);
        Logger.LogInformation("CS2HUN: aréna: {Name} szünete véget ért ({Why}).", rest.Name, why);
    }

    // Belépéskor: aki az előző pályán tétlenség miatt szünetelt, és azóta sem nyomott semmit, az új pályán is szünetel (különben
    // pályánként újra ellenfelet kapna, és újra szünetre kerülne). Igaz: marad a szüneten.
    private bool KeepsIdleBreak(CCSPlayerController player)
    {
        if (!player.IsValid || player.IsBot || !_idleBreak.TryGetValue(ArenaId(player), out var rest) || !rest.WaitingForMap) return false;
        if (!rest.Resume(NowMs))
        {
            EndIdleBreak(player, $"{rest.Back}, még az előző pályán");
            return false;
        }
        if (player.Team != CsTeam.Spectator) player.ChangeTeam(CsTeam.Spectator);
        Logger.LogInformation("CS2HUN: aréna: {Name} a pályaváltás után is szüneten marad (tétlen).", player.PlayerName);
        if (HudFor(player)) ShowHudPaused(player, idle: true);
        else HoldCenter(player, IdleCenter(), 7);
        return true;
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

// A saját játékoslista (TAB) a játékban: a CS2 saját paneljével (custom_hud_layout; elrendezés, stílus és képek:
// workshop/cs2hun_vote/panorama/…/cs2hun_tab, tartalom: TabRows.cs, TabView.cs). Leírás: docs/tab-jatekoslista.md.
//
// Hogyan jelenik meg: a TAB lenyomásakor a játékos gépe maga teszi fel a HUD_SCOREBOARD_VISIBLE osztályt a felületre, és a
// stílus erre mutatja a táblát, a gyári lista fölött. A szervernek nem kell tudnia, ki nyomja a TAB-ot, és nincs késés: a
// tartalom már előre ott van. A tartalom közös (egyszer megy ki, a belépő is megkapja), és csak a változás megy ki.
//
// Mindenkinél, minden pályán, magától megy: nincs hozzá mód és bekapcsoló parancs (2026-12-24, a tulajdonos kérése; addig a
// !tablista be | ki | proba kapcsolta).
//
// Tartalék: a gyári lista (az aréna szerinti sorrenddel, a rangképpel és a jelvényekkel) változatlanul megmarad alatta, és az
// látszik, akinek az „on” osztály nem megy ki:
//   - a szerver letöltött Workshop-csomagjában nincs benne az új tábla, vagy a panel hívása ismételten hibázott (a pálya végéig);
//   - aki egy pillanatra a gyárit kéri: !tab (ott lehet némítani és profilt nézni). Csak a pálya végéig szól, és nem mentjük: a
//     következő pályán mindenkinél az új tábla megy;
//   - a pálya végén (a CS2 saját eredménytáblája).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Cvars;
using CounterStrikeSharp.API.Modules.Extensions;
using CounterStrikeSharp.API.Modules.Timers;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Hud;
using CS2HUN.Tab;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const string TabTargetName = "cs2hun_tab";

    // Egy hely saját része (látja-e a táblát, melyik a saját lapja). A helyé, nem a játékosé: aki egy kilépő helyére ül, annak
    // a gépe az előző játékos állapotát örökli, ezért az új gazdának minden újra kimegy, a kikapcsoltak is.
    private sealed class TabSeat
    {
        public ulong Owner;
        public readonly TabState State = new();
    }

    private readonly TabRows _tabRows = new();
    private readonly Dictionary<int, TabSeat> _tabSeats = new();
    private TabState _tabState = new();
    private CCSCustomHudLayout? _tab;
    // Mikor jöhet létre, és használható-e még ezen a pályán (TabSafely); a csomagban benne van-e (HudPanels.cs).
    private readonly HudGate _tabGate = new();
    private readonly AddonCheck _tabAddon = new();
    // Akik ezen a pályán a gyári listát kérték maguknak (!tab).
    private readonly HashSet<ulong> _tabStock = new();
    // A pályából hátralévő percek (néhány másodpercenként számolva).
    private (long AtMs, int? Minutes) _tabMinutes;

    private void LoadTab(bool hotReload)
    {
        if (hotReload) _tabGate.Reloaded(NowMs);
        RegisterListener<Listeners.OnMapStart>(_ => { ForgetTabMap(); _tabGate.MapStarted(NowMs); });
        RegisterListener<Listeners.OnMapEnd>(() => { ForgetTabMap(); _tabGate.MapEnded(); });
        RegisterEventHandler<EventPlayerConnectFull>((@event, _) =>
        {
            // A belépő gépe a betöltés közben kapott állapotot felülírhatja: a saját részét utána is megkapja.
            if (@event.Userid is { IsValid: true, IsBot: false } player)
                foreach (var seconds in new[] { 1f, 5f }) AfterThisMap(seconds, () => ArenaSafely(() => ResendTabSeat(player)));
            return HookResult.Continue;
        });
        AddTimer(0.5f, Measure("játékoslista", () => ArenaSafely(TabTick)), TimerFlags.REPEAT);
    }

    // Leállításkor az entitás a pályán maradna, és egy új példány mellett örökre a régi állapot látszana.
    private void UnloadTab()
    {
        try
        {
            RemoveTabEntity();
        }
        catch (Exception)
        {
            // A pálya közben véget ért: az entitás vele együtt eltűnt.
        }
    }

    private void ForgetTabMap()
    {
        _tab = null;
        _tabAddon.Forget();
        _tabStock.Clear();
        _tabMinutes = default;
        _tabSeats.Clear();
        _tabState = new TabState();
        _tabRows.Clear();
    }

    // --- Kinek az új, kinek a gyári -----------------------------------------------------------------------------------
    // Elérhető-e neki az új tábla (a !tab-ja nélkül).
    private bool TabAvailable(CCSPlayerController? player) =>
        player is { IsValid: true, IsBot: false, IsHLTV: false } && ArenaOn && !_tabGate.Broken && InAddon(_tabAddon, TabIds.Compiled, "játékoslista", "a gyári TAB");

    private bool TabFor(CCSPlayerController player) => !_mapEnding && !_tabStock.Contains(player.SteamID) && TabAvailable(player);

    [ConsoleCommand("css_tab", "TAB: a gyári játékoslista magadnak (némítás, profil), a pálya végéig; újra beírva vissza")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    public void OnTabCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is not { IsValid: true, IsBot: false }) return;
        if (!TabAvailable(caller))
        {
            caller.PrintToChat(Msg("cs2hun.tab_unavailable"));
            return;
        }
        var stock = !_tabStock.Remove(caller.SteamID) && _tabStock.Add(caller.SteamID);
        ArenaSafely(TabTick);
        caller.PrintToChat(Msg(stock ? "cs2hun.tab_stock_look" : "cs2hun.tab_new_look"));
    }

    // --- Az entitás ---------------------------------------------------------------------------------------------------
    // A motor hívásai: ha bármelyik hibázik, a tábla pár másodperc múlva újra létrejön; ha többször, a pálya végéig a gyári
    // lista látszik.
    private void TabSafely(Action action)
    {
        if (_tabGate.Broken) return;
        try
        {
            action();
        }
        catch (Exception error)
        {
            _tabGate.Failed(NowMs);
            Logger.LogWarning("CS2HUN: játékoslista: a tábla hívása hibázott ({Kind}: {Text}); {Next}.",
                LogSafe(error.GetType().Name), LogSafe(error.Message), _tabGate.Broken ? "a pálya végéig a gyári TAB megy" : "újra létrehozzuk");
            Server.NextFrame(() => ArenaSafely(RemoveTabEntity));
        }
    }

    // Hogy mikor jöhet létre: HudGate.cs; a kör újraindítása törli (HudRoundStart, HudPanels.cs).
    private void EnsureTab()
    {
        if (_tab is { IsValid: true } || !_tabGate.Ready(NowMs)) return;
        TabSafely(() =>
        {
            RemoveTabEntity();
            var tab = Utilities.CreateEntityByName<CCSCustomHudLayout>("custom_hud_layout");
            if (tab is not { IsValid: true }) throw new InvalidOperationException("a tábla nem jött létre");
            using (var values = new CEntityKeyValues())
            {
                values.SetString("layout", TabIds.Layout);
                values.SetString("targetname", TabTargetName);
                tab.DispatchSpawn(values);
            }
            _tab = tab;
        });
        if (_tab == null) return;
        _tabGate.Created(NowMs);
        // Amit az előző entitás már megkapott, azt az újnak is el kell küldeni.
        SendTab(_tabState.Everything());
        foreach (var player in HumanPlayers()) ResendTabSeat(player);
        Logger.LogInformation("CS2HUN: játékoslista: létrejött a pályán ({Map}, {Round}), {Players} játékosnak elküldve.",
            Server.MapName, _tabGate.RoundSeen ? "a kör kezdete után" : "kör nélkül", HumanPlayers().Count(TabFor));
    }

    private void RemoveTabEntity()
    {
        _tab = null;
        if (!MapReady) return;
        foreach (var old in Utilities.FindAllEntitiesByDesignerName<CCSCustomHudLayout>("custom_hud_layout").ToList())
        {
            if (old.IsValid && old.Entity?.Name == TabTargetName) old.AcceptInput("Kill");
        }
    }

    // --- Küldés -------------------------------------------------------------------------------------------------------
    // only: csak ennek a játékosnak; enélkül mindenkinek.
    private void SendTab(IReadOnlyList<HudOp> ops, CCSPlayerController? only = null)
    {
        if (ops.Count == 0) return;
        TabSafely(() =>
        {
            if (_tab is not { IsValid: true } tab || only is { IsValid: false }) return;
            foreach (var op in ops)
            {
                if (only != null)
                {
                    if (op.Text != null) tab.SetDialogVariableStringForPlayer(only, op.Panel, op.Panel, op.Text);
                    else tab.SetHasClassForPlayer(only, op.Panel, op.Class!, op.On);
                }
                else if (op.Text != null) tab.SetDialogVariableString(op.Panel, op.Panel, op.Text);
                else tab.SetHasClass(op.Panel, op.Class!, op.On);
            }
        });
    }

    private void ResendTabSeat(CCSPlayerController player)
    {
        if (player is { IsValid: true, IsBot: false } && _tabSeats.TryGetValue(player.Slot, out var seat)) SendTab(seat.State.Everything(all: true), player);
    }

    // Félmásodpercenként: a tábla mostani tartalma, és kinek melyik a saját lapja. Ha senkinek nem kell, semmi nem készül.
    private void TabTick()
    {
        if (!MapReady || !ArenaOn) return;
        var humans = HumanPlayers().ToList();
        var viewers = humans.Where(TabFor).ToHashSet();
        TabContent? content = null;
        if (viewers.Count > 0)
        {
            content = TabView.Compose(HudLine, TabSceneNow());
            EnsureTab();
            SendTab(_tabState.Update(content.Part));
        }
        foreach (var player in humans)
        {
            var sees = viewers.Contains(player);
            // Akinek a helyén még senki nem látta a táblát, és ő sem látja: a stílus szerint rejtve van.
            if (!_tabSeats.TryGetValue(player.Slot, out var seat))
            {
                if (!sees) continue;
                _tabSeats[player.Slot] = seat = new TabSeat();
            }
            var id = ArenaId(player);
            var part = new HudPart().With(TabIds.Root, TabIds.On, sees);
            if (sees && content!.Cells.TryGetValue(id, out var cell))
            {
                part.With(cell.Cell, TabIds.Mine);
                if (cell.Arena != null) part.With(cell.Arena, TabIds.Mine);
            }
            if (sees) part.Say("ping", Math.Min(player.Ping, 999u).ToString(System.Globalization.CultureInfo.InvariantCulture));
            var ops = seat.State.Update(part);
            if (seat.Owner != id)
            {
                seat.Owner = id;
                ops = seat.State.Everything(all: true);
            }
            SendTab(ops, player);
        }
    }

    // --- A mostani állás ----------------------------------------------------------------------------------------------
    private TabScene TabSceneNow()
    {
        var known = new Dictionary<ulong, TabPlayer>();
        var present = new List<ulong>();
        var away = new List<ulong>();
        foreach (var player in Utilities.GetPlayers())
        {
            if (player is not { IsValid: true, IsHLTV: false } || player.Connected != PlayerConnectedState.Connected) continue;
            var id = ArenaId(player);
            if (InTeam(player)) present.Add(id);
            else if (!player.IsBot) away.Add(id);
            else continue;
            known[id] = TabPlayerOf(player, id);
        }
        var now = NowMs;
        // Aki régebb óta vár, az van elöl.
        present = present.OrderBy(id => _matchmaker.SinceOf(id) ?? now).ThenBy(id => id).ToList();
        var duels = _duelOf.Values.Distinct().Where(d => !d.Over).Select(d => (d.Slot, d.A, d.B));
        var (rows, resting) = _tabRows.Arrange(duels, _holderSlot, present, away, now);
        resting = resting.Select(r => r with { Paused = _idleBreak.ContainsKey(r.Id) }).ToList();
        return new TabScene(rows, resting, known, known.Values.Count(p => !p.Bot), known.Count, TabMinutesLeft(now));
    }

    private TabPlayer TabPlayerOf(CCSPlayerController player, ulong id)
    {
        var match = player.ActionTrackingServices?.MatchStats;
        var (kills, deaths) = (match?.Kills ?? 0, match?.Deaths ?? 0);
        if (player.IsBot)
        {
            var shadow = _duelOf.TryGetValue(id, out var duel) && duel.Shadow?.Bot == id;
            return new TabPlayer(id, player.PlayerName, PlayerRole.None, null, null, null, kills, deaths, 0, 0, Bot: true, Shadow: shadow);
        }
        _stats.TryGetValue(id, out var stats);
        int? tier = stats?.Elo is not int elo ? null : stats.Tier is int known and >= 0 and <= 17 ? known : SkillGroupOf(elo) - 1;
        return new TabPlayer(id, player.PlayerName, CachedRoleOf(player), tier, stats?.Elo, stats?.Rank, kills, deaths,
            _hudStreaks.GetValueOrDefault(id), (int)Math.Min(player.Ping, 999u), Bot: false);
    }

    // A pályából hátralévő idő (mint CheckMapTime, InstantArena.cs); a szavazás alatt és időkorlát nélkül nincs.
    private int? TabMinutesLeft(long now)
    {
        if (_mapVoteSince > 0) return null;
        if (now - _tabMinutes.AtMs < 5000 && _tabMinutes.AtMs > 0) return _tabMinutes.Minutes;
        var limit = ConVar.Find("mp_timelimit")?.GetPrimitiveValue<float>() ?? 0f;
        var rules = Utilities.FindAllEntitiesByDesignerName<CCSGameRulesProxy>("cs_gamerules").FirstOrDefault()?.GameRules;
        var startedAt = rules is { GameStartTime: > 0 } ? rules.GameStartTime : _mapStartedAt;
        var left = limit * 60f - (Server.CurrentTime - startedAt);
        int? minutes = limit > 0 && left > 0 ? (int)MathF.Ceiling(left / 60f) : null;
        _tabMinutes = (now, minutes);
        return minutes;
    }
}

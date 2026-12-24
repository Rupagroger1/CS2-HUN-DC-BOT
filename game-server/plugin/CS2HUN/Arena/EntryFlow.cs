// Belépés, játék és nézés a szerveren (szabályok: EntryDesk.cs; a választó panel: Hud/HudEntryPanel.cs; leírás:
// docs/1v1-szerver.md, „Belépés: játék vagy nézés”).
//
// A belépő néző lesz, és a választó jelenik meg nála; a várakozók közé csak a döntése után kerül. Válthat később is, bármikor:
//   !play (!jatek, !játék)                 játék: a várakozók közé
//   !spec (!nezo, !néző)                   néző; párbaj közben a párbaj végén
//   a menü „Játék” / „Nézés” gombja ugyanezt teszi
//   !afk                                   szünet, mint eddig: párbaj közben is rögtön (ha már sérült, az feladás)
//
// A CS2 saját csapatválasztója ki van kapcsolva (cs2hun-arena.cfg: sv_disable_teamselect_menu): belépéskor magától kinyílna, a
// mi választónkkal együtt.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using CS2HUN.Hud;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // A belépés után ennyivel: a választó, és a már döntött játékos visszatétele.
    private const float EntryAskSeconds = EntryDesk.AskAfterMs / 1000f;
    private const float EntrySeatSeconds = 2.0f;
    // A néző kártyája ennyi ideig van kint, utána csak a pályát látja.
    private const float WatchingSeconds = 7f;

    private EntryDesk _entry = new();
    // Akik játékot kértek, mielőtt a pálya arénái elkészültek (BuildArenas veszi fel őket).
    private readonly HashSet<ulong> _joinWhenBuilt = new();
    // Akik először járnak itt, és még választanak: az üdvözlő a döntésük után jön (Chat.cs).
    private readonly HashSet<ulong> _welcomeAfterEntry = new();
    private string _entryReported = "";

    private void LoadEntry()
    {
        _entry = new EntryDesk(Config.Arena.AskOnJoin);
        RegisterListener<Listeners.OnMapStart>(_ => _entry.MapChanged(NowMs));
        foreach (var name in new[] { "css_play", "css_jatek", "css_játék" })
            AddCommand(name, "Játék: a várakozók közé kerülsz", (player, _) => ArenaSafely(() => OnPlayCommand(player)));
        foreach (var name in new[] { "css_spec", "css_nezo", "css_néző" })
            AddCommand(name, "Néző leszel (párbaj közben a párbaj végén)", (player, _) => ArenaSafely(() => OnSpecCommand(player)));
    }

    // --- Belépés ------------------------------------------------------------------------------------------------------
    private void EnterServer(CCSPlayerController player)
    {
        if (!player.IsValid) return;
        var id = ArenaId(player);
        var choice = _entry.Arrive(id, NowMs);
        AfterThisMap(choice == EntryChoice.Playing ? EntrySeatSeconds : EntryAskSeconds, () => ArenaSafely(() => SeatArrival(player, id)));
    }

    private void SeatArrival(CCSPlayerController player, ulong id)
    {
        if (!player.IsValid || player.IsBot || ArenaId(player) != id) return;
        var choice = _entry.Of(id);
        // Aki most nem játékos, annak az előző pályáról hozott szünete is véget ért.
        if (choice != EntryChoice.Playing && _idleBreak.TryGetValue(id, out var rest)) DropIdleBreak(id, rest, "néző lett");
        switch (choice)
        {
            case EntryChoice.Playing:
                // Az előző pályán is játszott (vagy nincs választó).
                if (!KeepsIdleBreak(player)) JoinArena(player, assignTeam: true);
                break;
            case EntryChoice.Watching:
                ToSpectators(player);
                ShowWatching(player);
                break;
            case EntryChoice.Deciding:
                ToSpectators(player);
                AskEntry(player);
                break;
        }
    }

    private static void ToSpectators(CCSPlayerController player)
    {
        if (player.Team != CsTeam.Spectator) player.ChangeTeam(CsTeam.Spectator);
    }

    // --- Döntés -------------------------------------------------------------------------------------------------------
    private void ChoosePlay(CCSPlayerController player, string how)
    {
        var id = ArenaId(player);
        LogChoice(player, id, "játszik", how);
        _entry.Play(id, NowMs);
        CloseEntry(player);
        JoinArena(player, assignTeam: true, how);
        WelcomeAfterEntry(player);
    }

    private void ChooseWatch(CCSPlayerController player, string how)
    {
        var id = ArenaId(player);
        LogChoice(player, id, "néző", how);
        _entry.Watch(id, NowMs);
        // Aki a tétlenség miatti szünetről választja a nézést, azt az első gombja már ne tegye vissza a játékba.
        if (_idleBreak.TryGetValue(id, out var rest)) DropIdleBreak(id, rest, "nézőnek ment");
        CloseEntry(player);
        ToSpectators(player);
        // A csapatváltás a várakozó paneljét is eltünteti: a néző kártyája utána jön.
        AfterThisMap(0.1f, () => ArenaSafely(() => ShowWatching(player)));
        WelcomeAfterEntry(player);
    }

    private void LogChoice(CCSPlayerController player, ulong id, string what, string how)
    {
        if (_entry.Of(id) == EntryChoice.Deciding)
            Logger.LogInformation("CS2HUN: belépés: {Name} választott: {What} ({How}, {Seconds:0.0} mp a belépése után).", player.PlayerName, what, how, _entry.SinceArrival(id, NowMs) / 1000.0);
        else Logger.LogInformation("CS2HUN: belépés: {Name} váltott: {What} ({How}).", player.PlayerName, what, how);
    }

    private void OnPlayCommand(CCSPlayerController? player)
    {
        if (player is not { IsValid: true, IsBot: false }) return;
        var id = ArenaId(player);
        if (InTeam(player))
        {
            // A párbaja után nézőnek ment volna: mégsem.
            var stays = _entry.WatchAfterDuel(id, on: false, NowMs);
            Reply(player, stays ? "cs2hun.entry_stay" : "cs2hun.entry_playing");
            return;
        }
        ChoosePlay(player, "!play");
    }

    private void OnSpecCommand(CCSPlayerController? player)
    {
        if (player is not { IsValid: true, IsBot: false }) return;
        if (_entry.Of(ArenaId(player)) == EntryChoice.Watching && !InTeam(player)) Reply(player, "cs2hun.entry_watching");
        else if (!WatchAfterThisDuel(player)) ChooseWatch(player, "!spec");
    }

    // Párbaj közben a nézés a párbaj végén jön: az ellenfele végigjátszhatja. Hamis: nincs párbajban, rögtön mehet.
    private bool WatchAfterThisDuel(CCSPlayerController player)
    {
        var id = ArenaId(player);
        if (!_duelOf.TryGetValue(id, out var duel) || duel.Over) return false;
        _entry.WatchAfterDuel(id, on: true, NowMs);
        if (HudFor(player)) ShowHud(player, HudIds.Note, HudViews.Note("i-watch", HudLine("cs2hun.hud_watch_next"), HudLine("cs2hun.hud_watch_next_sub")), 3.5f);
        else player.PrintToChat(Msg("cs2hun.entry_watch_next"));
        return true;
    }

    // --- Őrzés --------------------------------------------------------------------------------------------------------
    // Aki nem kért játékot, azt semmi nem teheti csapatba (admin parancs, másik plugin, a játék saját szabálya): vissza
    // nézőnek. Csapatváltás után egy képkockával, és biztosítéknak negyedmásodpercenként.
    private void KeepOut(CCSPlayerController player)
    {
        if (!InTeam(player) || player.IsBot || !MapReady || _entry.MayPlay(ArenaId(player))) return;
        Logger.LogInformation("CS2HUN: belépés: {Name} nem kért játékot, de csapatba került: vissza nézőnek.", player.PlayerName);
        player.ChangeTeam(CsTeam.Spectator);
    }

    // Negyedmásodpercenként (ArenaTick).
    private void EntryDeskTick(long now)
    {
        var present = HumanPlayers().ToList();
        _entry.Prune(present.Select(ArenaId).ToHashSet(), now);
        foreach (var player in present)
        {
            var id = ArenaId(player);
            KeepOut(player);
            // Egy admin tette nézőnek, vagy a !hide-ot használja: magától nem kerül vissza.
            if (_entry.LeftPlay(id, outside: !InTeam(player) && !_idleBreak.ContainsKey(id) && !_joinWhenBuilt.Contains(id), now))
            {
                Logger.LogInformation("CS2HUN: belépés: {Name} nincs csapatban, ezért néző.", player.PlayerName);
                if (player.Team == CsTeam.Spectator) ShowWatching(player);
            }
            if (_entry.TakeHint(id, now)) player.PrintToChat(Msg("cs2hun.entry_hint"));
        }
    }

    // Percenként, ha változott (ReportArena): a naplóból látszik, ha valaki a választónál ragadt.
    private void ReportEntry()
    {
        var humans = HumanPlayers().Where(p => p is { IsValid: true, IsHLTV: false }).ToList();
        var (deciding, watching) = _entry.Count(humans.Select(ArenaId));
        var line = $"{humans.Count(InTeam)} játszik, {watching} néző, {deciding} még választ";
        if (line == _entryReported || (humans.Count == 0 && _entryReported.Length == 0)) return;
        _entryReported = line;
        Logger.LogInformation("CS2HUN: belépés: most {Line}.", line);
    }

    // --- Mit lát ------------------------------------------------------------------------------------------------------
    // A választó panel magától jön ki, amint lehet (HudEntryTick); ahol az új panelek nem mennek, a régi középső doboz és a chat.
    private void AskEntry(CCSPlayerController player)
    {
        var id = ArenaId(player);
        var panel = HudFor(player) && EntryPanelInAddon();
        var where = panel ? "a választó panel" : "a régi doboz és a chat";
        Logger.LogInformation("CS2HUN: belépés: {Name} néző, amíg nem választ ({Where}).", player.PlayerName, where);
        if (panel)
        {
            SeatOf(player);
            return;
        }
        ShowCenter(player, new[] { new BannerFrame(0, ArenaBanner.Idle(Localizer["cs2hun.entry_center"].Value,
            Localizer["cs2hun.entry_center_play"].Value, Localizer["cs2hun.entry_center_watch"].Value), 120) }, () => _entry.Of(id) == EntryChoice.Deciding);
        player.PrintToChat(Msg("cs2hun.entry_hint"));
    }

    private void ShowWatching(CCSPlayerController player)
    {
        if (!player.IsValid) return;
        var id = ArenaId(player);
        if (_entry.Of(id) != EntryChoice.Watching || InTeam(player)) return;
        if (HudFor(player)) ShowHud(player, HudIds.Card, HudViews.Watching(HudLine), WatchingSeconds, () => _entry.Of(id) == EntryChoice.Watching && !InTeam(player));
        else player.PrintToChat(Msg("cs2hun.entry_watching"));
    }

    private void WelcomeAfterEntry(CCSPlayerController player)
    {
        var steamId = player.SteamID;
        if (_welcomeAfterEntry.Remove(steamId)) After(2f, () => WelcomeNewcomer(steamId));
    }
}

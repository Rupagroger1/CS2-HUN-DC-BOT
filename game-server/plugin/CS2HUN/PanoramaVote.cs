// Kattintható pályaszavazás (a tulajdonos kérése, 2026-12-09; game-server/configs/vote_panorama.json): ha a Workshop-
// csomag be van kapcsolva, a RockTheVote a pálya végi és az !rtv-szavazást egy kattintható panelen mutatja (MenuType
// „panorama”, a panel kinézete a game-server/workshop/cs2hun_vote csomag). A CS2HUN ehhez négy dolgot tesz hozzá
// (PanoramaVoteBridge.cs, a RockTheVote 2.4.0 belső neveivel):
//  - a panel sorai a pályalista (a Workshop-gyűjtemény) sorrendjébe kerülnek, ahogy a WASD-menüben (MenuGuard.cs);
//  - a „!3” / „3” a chatben és a css_3 gomb (bind 3 "slot3;css_3") ugyanúgy szavaz, mint a kattintás – annak is, akinél
//    a panel nem jelent meg (pl. még nem töltötte le a csomagot), és erről visszajelzést kap (a kattintásról a panel ad);
//  - a panelen élőben fut a szavazás (Hud/HudVote.cs): a szavazatok sávja, a fogyó idő, a végén a nyertes; aki már szavazott,
//    az is látja, de az egere felszabadul;
//  - a szavazás elején a chatben röviden: hogyan lehet szavazni, és a sorok számmal.
// Ha a RockTheVote nem panorámás menüt használ (WorkshopId üres), mindez nem csinál semmit.
using System.Collections;
using System.Reflection;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Extensions;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Hud;
using CS2HUN.Tab;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private RtvPanoramaVote? _panoramaVote;
    private bool _panoramaVoteLookedUp;
    // A menüőr már látta a mostani kattintható szavazást (a kezdés egyszeri dolgai lefutottak).
    private bool _panoramaVoteOpen;
    private bool _panoramaVoteLogged;
    // Az élő panel: melyik entitásnak mi ment már ki, a szavazás sorai és teljes ideje, és kinek engedtük már el az egerét.
    private object? _voteLivePanel;
    private TabState _voteLiveState = new();
    private IReadOnlyList<string> _voteLiveRows = Array.Empty<string>();
    private IReadOnlyList<int> _voteLiveCounts = Array.Empty<int>();
    private int _voteLiveSeconds;
    private readonly HashSet<int> _voteLiveReleased = new();
    private bool _voteLiveOff;
    // A „!3” a chat-figyelőn és parancsként (css_3) is ideér: a másodikat csendben elnyeli.
    private readonly Dictionary<int, (int Number, DateTime At)> _panoramaVoteRecent = new();

    private void ResetPanoramaVote()
    {
        _panoramaVote = null;
        _panoramaVoteLookedUp = false;
        _panoramaVoteOpen = false;
        _panoramaVoteRecent.Clear();
        ForgetVotePanel();
    }

    private void ForgetVotePanel()
    {
        _voteLivePanel = null;
        _voteLiveState = new TabState();
        _voteLiveRows = Array.Empty<string>();
        _voteLiveCounts = Array.Empty<int>();
        _voteLiveSeconds = 0;
        _voteLiveReleased.Clear();
    }

    // A RockTheVote EndMapVoteManager-e (pályánként egyszer keresi meg; a CounterStrikeSharp betöltött pluginjai közül).
    private RtvPanoramaVote? PanoramaVote()
    {
        if (_panoramaVoteLookedUp) return _panoramaVote;
        _panoramaVoteLookedUp = true;
        try
        {
            var vote = RtvEndMapVoteManager();
            _panoramaVote = vote == null ? null : RtvPanoramaVote.Create(vote);
        }
        catch (Exception)
        {
            _panoramaVote = null;
        }
        if (_panoramaVote == null && !_panoramaVoteLogged)
        {
            _panoramaVoteLogged = true;
            Logger.LogInformation("CS2HUN: kattintható szavazás: a RockTheVote szavazója nem érhető el (a számos szavazás a WASD-menüben megy).");
        }
        return _panoramaVote;
    }

    // A RockTheVote EndMapVoteManager-e a CounterStrikeSharp betöltött pluginjai közül; null, ha a RockTheVote nincs fent.
    // A kattintható szavazás hídja (fent) és a szavazás alatti aréna-szünet (Arena/MapVotePause.cs) is ezt használja.
    private static object? RtvEndMapVoteManager()
    {
        const BindingFlags members = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
        var app = typeof(BasePlugin).Assembly.GetType("CounterStrikeSharp.API.Core.Application")
            ?.GetProperty("Instance", BindingFlags.Public | BindingFlags.Static)?.GetValue(null);
        // A mező típusa az IPluginManager felület: a metódust onnan kérjük (a példány osztálya rejtve is megvalósíthatja).
        var field = app?.GetType().GetField("_pluginManager", members);
        var manager = field?.GetValue(app);
        var getLoaded = field?.FieldType.GetMethod("GetLoadedPlugins", members, Type.EmptyTypes)
            ?? manager?.GetType().GetMethod("GetLoadedPlugins", members, Type.EmptyTypes);
        if (manager == null || getLoaded?.Invoke(manager, null) is not IEnumerable contexts) return null;
        foreach (var context in contexts)
        {
            var plugin = context?.GetType().GetProperty("Plugin", members)?.GetValue(context);
            if (plugin?.GetType().FullName != "cs2_rockthevote.Plugin") continue;
            return plugin.GetType().GetField("_endMapVoteManager", members)?.GetValue(plugin);
        }
        return null;
    }

    // A menüőr tizedmásodperces ütemében (MenuGuard.cs): a kattintható szavazás kezdete.
    private void PanoramaVoteTick()
    {
        try
        {
            var vote = PanoramaVote();
            if (vote == null) return;
            if (!vote.Active)
            {
                _panoramaVoteOpen = false;
                VotePanelTick(vote, decided: true);
                return;
            }
            if (_panoramaVoteOpen)
            {
                VotePanelTick(vote, decided: false);
                return;
            }
            _panoramaVoteOpen = true;
            _panoramaVoteRecent.Clear();
            var order = MapOrder();
            if (order.Length > 0) vote.SortBy(order);
            VotePanelTick(vote, decided: false);
            var lines = PanoramaVoteRows.ChoiceLines(vote.Options, 4,
                (number, option) => $"{ChatColors.Gold}!{number}{ChatColors.Default} {option}");
            foreach (var player in HumanPlayers())
            {
                player.PrintToChat(Msg("cs2hun.vote_panorama_hint"));
                foreach (var line in lines) player.PrintToChat($" {line}");
            }
        }
        catch (Exception)
        {
            // A híd hibája a szavazást nem zavarhatja: ezen a pályán kikapcsol, a RockTheVote panelje megy tovább.
            _panoramaVote = null;
            _panoramaVoteLookedUp = true;
            if (_panoramaVoteLogged) return;
            _panoramaVoteLogged = true;
            Logger.LogWarning("CS2HUN: kattintható szavazás: a RockTheVote szavazója nem kérdezhető le.");
        }
    }

    // A panel élő része, mindenkinek ugyanaz; csak a változás megy ki. decided: a szavazás véget ért, a panel az eredménnyel
    // még kint van (utána a RockTheVote leveszi, vagy pályát vált).
    private void VotePanelTick(RtvPanoramaVote vote, bool decided)
    {
        if (_voteLiveOff) return;
        try
        {
            UpdateVotePanel(vote, decided);
        }
        catch (Exception)
        {
            // Csak a látvány marad el (sávok, óra lapja): a szavazás és a számos szavazás megy tovább.
            _voteLiveOff = true;
            Logger.LogWarning("CS2HUN: kattintható szavazás: a panel élő része nem frissíthető, a RockTheVote saját kiírása látszik.");
        }
    }

    private void UpdateVotePanel(RtvPanoramaVote vote, bool decided)
    {
        if (vote.Panel is not CCSCustomHudLayout { IsValid: true } panel)
        {
            if (_voteLivePanel != null) ForgetVotePanel();
            return;
        }
        if (!ReferenceEquals(panel, _voteLivePanel))
        {
            // A végeredmény csak annak a szavazásnak jár, amelyiket végigkövettük.
            if (decided) return;
            ForgetVotePanel();
            _voteLivePanel = panel;
        }
        if (!decided)
        {
            _voteLiveRows = vote.Options;
            _voteLiveCounts = vote.CountsOf(_voteLiveRows);
            _voteLiveSeconds = Math.Max(_voteLiveSeconds, vote.SecondsLeft ?? 0);
        }
        var scene = new VoteScene(_voteLiveRows, _voteLiveCounts, HumanPlayers().Count(), vote.SecondsLeft ?? 0, _voteLiveSeconds, decided);
        foreach (var op in _voteLiveState.Update(HudVote.Compose(HudLine, scene)))
        {
            if (op.Text != null) panel.SetDialogVariableString(op.Panel, op.Panel, op.Text);
            else panel.SetHasClass(op.Panel, op.Class!, op.On);
        }
        if (decided) return;
        // Aki szavazott, annak nem kell többé az egérmutató: a panelt tovább látja, de körül tud nézni.
        foreach (var slot in vote.VotedSlots)
        {
            if (_voteLiveReleased.Add(slot) && Utilities.GetPlayerFromSlot(slot) is { IsValid: true, IsBot: false } player) panel.SetInputCaptureEnabled(player, false);
        }
    }

    // Számos szavazás a kattintható szavazásban (VoteNumbers.cs). Null, ha most nincs ilyen szavazás; igaz, ha kezelte.
    private bool? PanoramaVoteByNumber(CCSPlayerController player, int number)
    {
        var vote = PanoramaVote();
        if (vote is not { Active: true }) return null;
        var now = DateTime.UtcNow;
        if (_panoramaVoteRecent.TryGetValue(player.Slot, out var recent) && recent.Number == number && now - recent.At < TimeSpan.FromSeconds(1))
            return true;
        var result = vote.Vote(player, player.Slot, number, out var option);
        if (result is PanoramaVoteResult.OutOfRange or PanoramaVoteResult.Failed) return false;
        _panoramaVoteRecent[player.Slot] = (number, now);
        _voteNumberAt[player.Slot] = now;
        // Aki az arénában áll, annak a megállításkor jön a visszajelzés (MapVotePause.cs, FreezeVoters): itt ne legyen kettő.
        if (result == PanoramaVoteResult.Voted && ArenaOn && InTeam(player) && player.PawnIsAlive && RtvVote() != null) return true;
        player.PrintToChat(Msg(result switch
        {
            PanoramaVoteResult.Voted => "cs2hun.vote_panorama_voted",
            PanoramaVoteResult.AlreadySame => "cs2hun.vote_panorama_same",
            _ => "cs2hun.vote_panorama_locked",
        }, option));
        return true;
    }
}

// A belépési választó panelje a játékban: megnyitás, frissítés, kattintás, bezárás (a tartalma: HudEntryView.cs; hogy mi
// következik a döntésből: Arena/EntryFlow.cs).
//
// Az állapotból következik, nem eseményekből: tizedmásodpercenként megnézzük, kint kell-e lennie (HudEntryTick). Így akkor is
// megjelenik, ha a panel csak később jöhet létre (a pálya eleje), és a szavazás idejére magától félreáll.
// A régebbi Workshop-csomagban nincs meg a saját panelje: addig a menü helyén jelenik meg ugyanez a két lehetőség.
using CounterStrikeSharp.API.Core;
using CS2HUN.Arena;
using CS2HUN.Hud;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private sealed class HudEntryState
    {
        public required string Section { get; init; }
        public required IReadOnlyDictionary<string, EntryPick> Clicks { get; init; }
        public long NextAt;
    }

    // Ennyi időnként frissül a két lehetőség alatti sor (hányan várnak, hány párbaj megy).
    private const long EntryRefreshMs = 1000;
    private readonly AddonCheck _entryAddon = new();

    private bool EntryPanelInAddon() => InAddon(_entryAddon, HudEntryView.Compiled, "belépési választó", "a menü helyén lévő választó");

    private void HudEntryTick(CCSPlayerController player, HudSeat seat, long now)
    {
        var open = _entry.Asks(seat.Owner, now) && !InTeam(player) && _mapVoteSince <= 0 && !_mapEnding && HudFor(player);
        if (!open)
        {
            CloseEntry(player);
            return;
        }
        if (seat.Entry is { } shown && now < shown.NextAt) return;
        var opens = seat.Entry == null;
        // Egy közben nyitott menü ne maradjon alatta.
        if (opens && seat.Menu != null) DropHudMenu(player, seat);
        var own = EntryPanelInAddon();
        var view = HudEntryView.Compose(HudLine, new HudEntryScene(EntryLine().Count, OpenArenas(), _duelOf.Values.Distinct().Count(d => !d.Over)), own);
        if (seat.Entry is { } old && old.Section != view.Section) SendHud(player, seat.State.Hide(old.Section));
        seat.Entry = new HudEntryState { Section = view.Section, Clicks = view.Clicks, NextAt = now + EntryRefreshMs };
        SendHud(player, seat.State.Show(view.Section, view.Part));
        if (opens) CaptureHud(player, true);
    }

    private void CloseEntry(CCSPlayerController player)
    {
        if (KnownSeat(player) is not { Entry: { } entry } seat) return;
        seat.Entry = null;
        SendHud(player, seat.State.Hide(entry.Section));
        CaptureHud(player, seat.Menu != null);
    }

    private void EntryClicked(CCSPlayerController player, HudEntryState entry, string button)
    {
        if (!entry.Clicks.TryGetValue(button, out var pick)) return;
        if (pick == EntryPick.Play) ChoosePlay(player, "a választón");
        else ChooseWatch(player, "a választón");
    }

    // A sorban álló emberek, és mióta várnak. Aki a menüt nézi, most nem kap ellenfelet: ő nem áll a sorban.
    private List<(ulong Id, long Since)> EntryLine()
    {
        var hold = HudMenuHold();
        return _matchmaker.Ids.Where(id => IsHumanId(id) && !hold.Contains(id)).Select(id => (id, _matchmaker.SinceOf(id) ?? 0)).ToList();
    }

    // Ennyi új párbaj indulhat most (a várakozó győztes arénája is szabad neki).
    private int OpenArenas() => FreeArenas().Count + _arenaHolder.Count;
}

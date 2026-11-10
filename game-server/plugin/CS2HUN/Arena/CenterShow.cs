// Saját aréna: a képernyő közepén kint maradó üzenet (a párbaj kártyája, „Várakozás ellenfélre…”, „Szünet”).
//
// A CS2 a középső dobozt (PrintToCenterHtml) magától hamar bezárja, akármennyi időt kérünk: a ritkán újraküldött
// üzenetnél a doboz összecsukódik egy fehér csíkká, kifehéredik, majd újra kinyílik (2026-11-10, a tulajdonos videója a
// késkör kártyájáról; előtte, 2026-11-09: „buggol, plusz hamar eltűnik”). Ezért, ahogy a CounterStrikeSharp saját középső
// menüje is, minden képkockán újraküldjük az éppen aktuális kockát (ArenaBanner.FrameAt), amíg az üzenet kint van.
// Csak annak megy, akinek épp üzenete van (egy párbaj elején 8–10 mp-ig), és nyitott menü (!ws, !guns) alatt kimarad.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CS2HUN.Arena;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private sealed record CenterShowState(ulong Owner, IReadOnlyList<BannerFrame> Frames, long StartMs, long EndMs, Func<bool>? StillValid);

    // Játékos-hely → a kint lévő üzenet.
    private readonly Dictionary<int, CenterShowState> _centerShows = new();

    // Kockák időrendben (ArenaBanner.Frames); stillValid: ha hamisat ad (pl. véget ért a párbaj), az üzenet megáll.
    private void ShowCenter(CCSPlayerController player, IReadOnlyList<BannerFrame> frames, Func<bool>? stillValid = null)
    {
        if (!player.IsValid || player.IsBot || frames.Count == 0) return;
        var state = new CenterShowState(ArenaId(player), frames, NowMs, ArenaBanner.EndMs(frames), stillValid);
        _centerShows[player.Slot] = state;
        player.PrintToCenterHtml(frames[0].Html, 1);
    }

    // Egyetlen szöveg ennyi másodpercig.
    private void HoldCenter(CCSPlayerController player, string html, int seconds) =>
        ShowCenter(player, new[] { new BannerFrame(0, html, Math.Max(1, seconds)) });

    // A játékos üzenete azonnal megáll (új kártya jön, vagy menüt nyit: a menü ugyanabban a dobozban jelenik meg).
    private void StopCenter(CCSPlayerController player)
    {
        if (player.IsValid) _centerShows.Remove(player.Slot);
    }

    // Minden képkockán (OnTick): a kint lévő üzenetek aktuális kockája.
    private void CenterTick()
    {
        if (_centerShows.Count == 0) return;
        var now = NowMs;
        List<int>? done = null;
        foreach (var (slot, show) in _centerShows)
        {
            var ended = now - show.StartMs >= show.EndMs;
            CCSPlayerController? player = null;
            try
            {
                player = Utilities.GetPlayerFromSlot(slot);
                if (!ended && player is { IsValid: true, IsBot: false } && ArenaId(player) == show.Owner && (show.StillValid?.Invoke() ?? true))
                {
                    // Nyitott menü alatt kimarad (a menü ugyanabban a dobozban van); ha bezárja, a kártya folytatódik.
                    if (!MenuOpen(player)) player.PrintToCenterHtml(ArenaBanner.FrameAt(show.Frames, now - show.StartMs), 1);
                    continue;
                }
            }
            catch (Exception)
            {
                // A kilépő játékosnál: az üzenet megáll.
            }
            (done ??= new List<int>()).Add(slot);
        }
        if (done == null) return;
        foreach (var slot in done) _centerShows.Remove(slot);
    }
}

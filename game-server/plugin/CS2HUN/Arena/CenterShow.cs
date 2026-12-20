// Saját aréna: a képernyő közepén kint maradó üzenet (a párbaj kártyája, „Várakozás ellenfélre…”, „Szünet”).
//
// A CS2 a középső dobozt (PrintToCenterHtml) magától hamar bezárja, akármennyi időt kérünk: a ritkán újraküldött
// üzenetnél a doboz összecsukódik egy fehér csíkká, kifehéredik, majd újra kinyílik (2026-11-10, a tulajdonos videója a
// késkör kártyájáról; előtte, 2026-11-09: „buggol, plusz hamar eltűnik”). Ezért, ahogy a CounterStrikeSharp saját középső
// menüje is, minden képkockán újraküldjük az éppen aktuális kockát (ArenaBanner.FrameAt), amíg az üzenet kint van.
// Csak annak megy, akinek épp üzenete van (egy párbaj elején 8–10 mp-ig), és nyitott menü (!ws, !guns) alatt kimarad.
//
// Elsőbbségi üzenet (ranglépés, 2026-12-04, RankUp.cs): ha közben más üzenet (pl. az ellenfélkeresés) jön, az megvárja;
// ha már kint volt, megáll, és a ranglépés után ott folytatódik, ahol abbahagyta.
//
// A ranglépés és a párbaj kártyája egy panel (2026-12-20, a tulajdonos: „két középső panelt küld a rendszer … jelenjenek meg
// … egymással harmonizáló, egységes formában”; ShowRankUpWithDuel): ha a ranglépés a párbaj kártyája alatt jön, vagy a kártya
// a ranglépés alatt, ugyanabban a dobozban előbb a ranglépés (RankUpBanner.MergedMs-ig), utána a kártya, a felső sorában
// az új ranggal. Eddig a kártya megállt, a 4 mp-es ranglépés után folytatódott: két külön panel egymás után.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CS2HUN.Arena;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private sealed record CenterShowState(ulong Owner, IReadOnlyList<BannerFrame> Frames, long StartMs, long EndMs, Func<bool>? StillValid,
        bool Priority = false, long PausedAt = 0, DuelCardShow? Duel = null, RankUpShow? RankUp = null);

    // A kint lévő párbaj kártyája (hogy a közben jövő ranglépés egy panelben folytathassa) és a ranglépés adatai.
    private sealed record DuelCardShow(DuelCard Card, DuelKind Kind, SpecialText? Special, int HoldSeconds, Func<bool> Valid);
    private sealed record RankUpShow(int OldTier, int NewTier, string Header);

    // Játékos-hely → a kint lévő üzenet; és az elsőbbségi üzenet alatt várakozó (vagy megállított) üzenet.
    private readonly Dictionary<int, CenterShowState> _centerShows = new();
    private readonly Dictionary<int, CenterShowState> _centerWaiting = new();

    // Kockák időrendben (ArenaBanner.Frames); stillValid: ha hamisat ad (pl. véget ért a párbaj), az üzenet megáll.
    // priority: elsőbbségi üzenet (ranglépés): a többi megvárja.
    private void ShowCenter(CCSPlayerController player, IReadOnlyList<BannerFrame> frames, Func<bool>? stillValid = null, bool priority = false,
        DuelCardShow? duel = null, RankUpShow? rankUp = null)
    {
        if (!player.IsValid || player.IsBot || frames.Count == 0) return;
        var now = NowMs;
        var state = new CenterShowState(ArenaId(player), frames, now, ArenaBanner.EndMs(frames), stillValid, priority, Duel: duel, RankUp: rankUp);
        if (_centerShows.TryGetValue(player.Slot, out var current) && now - current.StartMs < current.EndMs)
        {
            if (current.Priority && !priority)
            {
                // Az elsőbbségi üzenet után indul (elölről).
                _centerWaiting[player.Slot] = state with { PausedAt = -1 };
                return;
            }
            // A kint lévő (nem elsőbbségi) üzenet megáll, és utána folytatódik.
            if (priority && !current.Priority) _centerWaiting[player.Slot] = current with { PausedAt = now };
        }
        _centerShows[player.Slot] = state;
        player.PrintToCenterHtml(frames[0].Html, 1);
    }

    // A játékos kint lévő (még nem lejárt) üzenete, ha van.
    private CenterShowState? ActiveCenter(CCSPlayerController player) =>
        _centerShows.TryGetValue(player.Slot, out var show) && NowMs - show.StartMs < show.EndMs && ArenaId(player) == show.Owner ? show : null;

    // Ranglépés és párbaj kártyája egy panelben: startMs-tól a ranglépés (legalább RankUpBanner.MergedMs-ig, de ha már régebb
    // óta kint van, akkor csak mostanáig), utána ugyanabban a dobozban a kártya az új ranggal a felső sorában. A ranglépés
    // része a párbaj végétől függetlenül kint marad; utána a kártya addig, amíg a párbaj tart.
    private void ShowRankUpWithDuel(CCSPlayerController player, RankUpShow rank, long startMs, DuelCardShow duel)
    {
        var now = NowMs;
        var cut = Math.Max(now - startMs, RankUpBanner.MergedMs);
        var card = duel.Card with { Ribbon = RankUpBanner.Ribbon(rank.NewTier) };
        var cardFrames = ArenaBanner.Frames(card, duel.Kind, duel.Special, duel.HoldSeconds);
        // A ranglépés a kártya méreteivel (fő sor, alsó sor), hogy a doboz ne váltson méretet.
        var hero = duel.Kind != DuelKind.Normal && duel.Special != null ? duel.Special.Title : card.Weapon;
        var parts = ArenaBanner.MetaParts(card);
        var rankFrames = RankUpBanner.Frames(rank.OldTier, rank.NewTier, rank.Header, ArenaBanner.TitleSize(hero),
            parts.Count == 0 ? "fontSize-s" : ArenaBanner.MetaSize(parts));
        var frames = ArenaBanner.Merge(rankFrames, cut, cardFrames);
        bool StillValid() => NowMs - startMs < cut || duel.Valid();
        _centerShows[player.Slot] = new CenterShowState(ArenaId(player), frames, startMs, ArenaBanner.EndMs(frames), StillValid,
            Priority: true, Duel: duel with { Card = card }, RankUp: rank);
        // A régi kártya (vagy a ranglépés alatt várakozó üzenet) nem jön vissza: ez a panel a helyük.
        _centerWaiting.Remove(player.Slot);
        player.PrintToCenterHtml(ArenaBanner.FrameAt(frames, now - startMs), 1);
    }

    // Egyetlen szöveg ennyi másodpercig.
    private void HoldCenter(CCSPlayerController player, string html, int seconds) =>
        ShowCenter(player, new[] { new BannerFrame(0, html, Math.Max(1, seconds)) });

    // A játékos üzenete azonnal megáll (új kártya jön, vagy menüt nyit: a menü ugyanabban a dobozban jelenik meg).
    private void StopCenter(CCSPlayerController player)
    {
        if (!player.IsValid) return;
        _centerShows.Remove(player.Slot);
        _centerWaiting.Remove(player.Slot);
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
        foreach (var slot in done)
        {
            _centerShows.Remove(slot);
            // Az elsőbbségi üzenet alatt várakozó üzenet: elölről, vagy (ha megállt) ott folytatódik, ahol abbahagyta.
            if (!_centerWaiting.Remove(slot, out var waiting)) continue;
            var resumed = waiting.PausedAt < 0 ? waiting with { StartMs = now } : waiting with { StartMs = waiting.StartMs + (now - waiting.PausedAt) };
            if (now - resumed.StartMs < resumed.EndMs) _centerShows[slot] = resumed with { PausedAt = 0 };
        }
    }
}

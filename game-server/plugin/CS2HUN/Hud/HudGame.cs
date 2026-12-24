// Az új középső panelek (HUD) a játék eseményeinél: mikor mi jelenik meg, és meddig. A tartalom: HudViews.cs; a küldés:
// HudPanels.cs. Ezeket a hívó csak akkor kéri, ha a játékosnál megy az új panel (HudFor); különben a régi doboz és a
// chat-sor jön (InstantArena.cs, DuelWatch.cs, RankUp.cs, DuelFeed.cs, Chat.cs, DuelChallenge.cs).
//
//   esemény                       panel    meddig
//   a párbaj kezdete              card     InfoSeconds (különleges kör: +1 mp), legfeljebb a párbaj végéig
//   a párbaj vége                 card     ResultSeconds, vagy a következő párbaj kártyájáig
//   nincs ellenfél                card     amíg vár (ha minden aréna foglalt: a helye a sorban)
//   néző lett                     card     WatchingSeconds (Arena/EntryFlow.cs)
//   szünet                        card     amíg nézőként szünetel
//   az előző párbaj pontja        elo      PointsSeconds (a bot 1–2 mp múlva küldi: ekkor már a következő párbaj megy)
//   ranglépés                     rank     RankSeconds
//   a pálya vége                  tally    TallySeconds
//   kihívás                       note     NoteSeconds
//   az első belépés               hello    HelloSeconds, a választás után
//   belépés                       entry    amíg nem választ (HudEntryPanel.cs)
using CounterStrikeSharp.API.Core;
using CS2HUN.Arena;
using CS2HUN.Hud;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const float ResultSeconds = 2.5f;
    private const float PointsSeconds = 4f;
    private const float RankSeconds = 4f;
    private const float TallySeconds = 9f;
    private const float NoteSeconds = 8f;
    private const float HelloSeconds = 14f;
    // Amíg a feltétele igaz (a várakozás vagy a szünet végéig).
    private const float WhileValid = 24 * 3600f;
    // Ennyi várakozás után mondja meg, hogy mindenki játszik.
    private const long WaitingLongMs = 10_000;

    private enum DuelEnd
    {
        // Senki nem nyert (pályaszavazás, elmaradt kezdés), vagy az ellenfél sérülés nélkül kiszállt: nincs mit kiírni.
        Other,
        // Az ellenfél ölte meg.
        Kill,
        // Letelt a párbaj ideje.
        TimeUp,
    }

    private void ShowHudDuel(CCSPlayerController player, ArenaDuel duel, ulong opponent, DuelCard card, string? special)
    {
        var id = ArenaId(player);
        var part = HudViews.Duel(HudLine, new HudDuel(HudIds.WeaponIcon(duel.Loadout), card.Weapon, special, HudName(opponent), card.Elo, HudTierOf(opponent), card.Bot,
            duel.Shadow?.Bot == opponent, card.NewPlayer, card.Record, _hudStreaks.GetValueOrDefault(opponent)));
        SeatOf(player).ResultUntilMs = 0;
        ShowHud(player, HudIds.Card, part, Math.Clamp(Config.Arena.InfoSeconds, 2, 30) + (special != null ? ArenaBanner.SpecialExtraSeconds : 0),
            () => _duelOf.TryGetValue(id, out var current) && ReferenceEquals(current, duel) && !duel.Over);
    }

    private string HudName(ulong id) => ArenaPlayer(id)?.PlayerName is { Length: > 0 } name ? name : "?";

    // A párbaj végén rögtön (EndDuel). A pont a bottól jön, később (ShowHudPoints).
    private void ShowHudResult(ArenaDuel duel, ulong? winner, DuelEnd end)
    {
        if (!duel.Placed) return;
        if (winner is ulong won && (end == DuelEnd.Kill || duel.Forfeited) && IsHumanId(won) && IsHumanId(duel.Other(won)))
        {
            // A sorozat a bot szerint (DuelFeed.cs), ezzel a párbajjal együtt: a hírfolyam 1–2 mp múlva pontosítja.
            _hudStreaks[won] = _hudStreaks.GetValueOrDefault(won) + 1;
            _hudStreaks[duel.Other(won)] = 0;
        }
        foreach (var id in new[] { duel.A, duel.B })
        {
            if (!IsHumanId(id) || ArenaPlayer(id) is not { IsValid: true, IsBot: false } player || !HudFor(player)) continue;
            var other = duel.Other(id);
            var record = IsHumanId(other) ? _headToHead.Record(id, other, NowMs) : null;
            var part = end == DuelEnd.TimeUp && winner == null ? HudViews.Draw(HudLine, Math.Clamp(Config.Arena.DuelSeconds, 15, 600))
                : winner == null || (end != DuelEnd.Kill && !duel.Forfeited) ? null
                : winner == id ? HudViews.Won(HudLine, HudName(other), record, IsHumanId(other) ? _hudStreaks.GetValueOrDefault(id) : 0, duel.Forfeited)
                : HudViews.Lost(HudLine, HudName(other), record, duel.Forfeited);
            if (part == null) continue;
            SeatOf(player).ResultUntilMs = NowMs + (long)(ResultSeconds * 1000);
            ShowHud(player, HudIds.Card, part, ResultSeconds);
        }
    }

    // Nincs ellenfél. Az előző párbaj eredményét megvárja; WaitingLongMs után a szövege megmondja, miért tart sokáig. Ha minden
    // aréna foglalt, azt mutatja, hányadik a sorban. Másodpercenként megnézi, és csak akkor küldi újra, ha változott (shown).
    private void ShowHudWaiting(CCSPlayerController player, ulong id, string? shown = null)
    {
        if (_mapVoteSince > 0 || _mapEnding || _matchmaker.SinceOf(id) is not long since) return;
        void Again(long ms, string? what) => AfterThisMap(ms / 1000f, () => ArenaSafely(() =>
        {
            // Csak ugyanez a várakozás (egy újabbnak saját sora van).
            if (player.IsValid && ArenaId(player) == id && _matchmaker.SinceOf(id) == since && HudFor(player)) ShowHudWaiting(player, id, what);
        }));
        var now = NowMs;
        var result = SeatOf(player).ResultUntilMs - now;
        if (result > 0)
        {
            Again(result + 50, shown);
            return;
        }
        var line = EntryQueue.PlaceOf(id, EntryLine(), OpenArenas());
        var alone = now - since >= WaitingLongMs && _duelOf.Values.Any(d => !d.Over);
        var state = line is { } queue ? $"sor {queue.Place}/{queue.Waiting}" : alone ? "egyedül" : "keres";
        if (state != shown)
        {
            ShowHud(player, HudIds.Card, HudViews.Waiting(HudLine, HudMeOf(id), alone, line), WhileValid,
                () => _mapVoteSince <= 0 && !_mapEnding && (_matchmaker.Contains(id) || (_duelOf.TryGetValue(id, out var duel) && !duel.Placed)));
        }
        Again(1000, state);
    }

    // idle: a tétlenség miatt (gombnyomásra visszajön); különben ő kérte (!afk).
    private void ShowHudPaused(CCSPlayerController player, bool idle)
    {
        var id = ArenaId(player);
        HideHud(player, HudIds.Elo, HudIds.Rank);
        ShowHud(player, HudIds.Card, HudViews.Paused(HudLine, idle), WhileValid, () => !InTeam(player) && (!idle || _idleBreak.ContainsKey(id)));
    }

    private void ShowHudPoints(CCSPlayerController player, bool won, double points, int elo, string? note)
    {
        var shown = DuelPointsText.Format(points);
        SeatOf(player).LastPoints = (HudViews.Delta(won, shown), elo, NowMs);
        HideHud(player, HudIds.Rank);
        ShowHud(player, HudIds.Elo, HudViews.Points(HudLine, won, shown, elo, note, Config.SkillGroupElo), PointsSeconds);
    }

    // A ranglépés a pont helyén jelenik meg, ezért a pontot is kiírja (ugyanabból a hírből jön a kettő, a pont előbb).
    private void ShowHudRankUp(CCSPlayerController player, int tier)
    {
        var last = SeatOf(player).LastPoints is { } points && NowMs - points.AtMs < 1000 ? points : ((string Delta, int Elo, long AtMs)?)null;
        HideHud(player, HudIds.Elo);
        ShowHud(player, HudIds.Rank, HudViews.RankUp(HudLine, tier, last?.Delta, last?.Elo), RankSeconds);
    }

    // A pálya végi mérleg a kártya helyén: ami még kint van, eltűnik.
    private void ShowHudTally(CCSPlayerController player, int wins, int losses, double points, int bestStreak)
    {
        HideHud(player, HudIds.Card, HudIds.Hello);
        ShowHud(player, HudIds.Tally, HudViews.Tally(HudLine, wins, losses, points, bestStreak), TallySeconds);
    }

    // A bot szerinti sorozatok (a párbajok hírfolyamából); a nem számított párbaj nem változtat rajta.
    private void NoteHudStreak(DuelFeedItem duel)
    {
        if (duel.Streak > 0 && ulong.TryParse(duel.Winner, out var winner)) _hudStreaks[winner] = duel.Streak;
        if (duel.BrokenStreak > 0 && ulong.TryParse(duel.Loser, out var loser)) _hudStreaks[loser] = 0;
    }

    // --- Próba (!kartyak): minden panel egymás után, a valódi idejéig --------------------------------------------------
    private void ShowHudPreview(CCSPlayerController player)
    {
        var id = ArenaId(player);
        HudText text = HudLine;
        var duel = new HudDuel("i-ak47", "AK-47", null, "Kovács Bence", 1042, 17, false, false, false, (3, 1));
        var info = (float)Math.Clamp(Config.Arena.InfoSeconds, 2, 30);
        var special = info + ArenaBanner.SpecialExtraSeconds;
        var name = NameOf(player);
        var steps = new List<(string Section, HudPart Part, float Seconds, float Next)>
        {
            (HudIds.Card, HudViews.Duel(text, duel), info, info),
            (HudIds.Card, HudViews.Won(text, "Kovács Bence", (4, 1), 3, false), ResultSeconds, 1.5f),
            (HudIds.Elo, HudViews.Points(text, true, "12,4", 880, HudLine("cs2hun.duel_win_bonus", 1, HudLine("cs2hun.bonus_headshot")), Config.SkillGroupElo), PointsSeconds, 1f),
            (HudIds.Card, HudViews.Duel(text, duel with { Icon = "i-ssg08", Weapon = "SSG 08", Special = Special("noscope").Title, Opponent = "Matyi", Elo = 913, Tier = 14, Record = (0, 0), Streak = 4 }), special, special),
            (HudIds.Card, HudViews.Lost(text, "Matyi", (0, 1), false), ResultSeconds, 1.5f),
            (HudIds.Elo, HudViews.Points(text, false, "8,1", 872, null, Config.SkillGroupElo), PointsSeconds, 1f),
            (HudIds.Card, HudViews.Duel(text, duel with { Icon = "i-knife", Weapon = Special("knife").Title, Special = Special("knife").Title, Opponent = "Akani", Elo = null, Tier = null, Bot = true, Record = null }), special, special),
            (HudIds.Card, HudViews.Draw(text, Math.Clamp(Config.Arena.DuelSeconds, 15, 600)), ResultSeconds, ResultSeconds),
            (HudIds.Card, HudViews.Waiting(text, HudMeOf(id), false), 3f, 3f),
            (HudIds.Card, HudViews.Paused(text, true), 3f, 1f),
            (HudIds.Rank, HudViews.RankUp(text, 10, "+12,4", 664), RankSeconds, RankSeconds),
            (HudIds.Note, HudViews.Note("i-duel", HudLine("cs2hun.hud_invite", "Matyi"), HudLine("cs2hun.hud_invite_sub")), 4f, 4f),
            (HudIds.Tally, HudViews.Tally(text, 14, 6, 48.2, 5), 5f, 5f),
            (HudIds.Hello, HudViews.Hello(text, name, MenuKeyWorks(id)), 6f, 6f),
        };
        var at = 0f;
        foreach (var step in steps)
        {
            AfterThisMap(at, () => ArenaSafely(() =>
            {
                if (player.IsValid && ArenaId(player) == id && HudFor(player)) ShowHud(player, step.Section, step.Part, step.Seconds);
            }));
            at += step.Next;
        }
    }
}

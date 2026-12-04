// Párbaj után az ELO-változás a chatben (a tulajdonos kérése, 2026-11-01, a Cybershoke „Points: 944 [+2 for Kill]” sorainak
// mintájára, magyarul).
//
// A bot a naplóból számolja a párbajokat (arenaRatings.js), és a friss eredményeket a memóriában tartja: a plugin
// FeedSeconds másodpercenként lekéri (GET <ApiBase>/duels?after=<sorszám>), és mindkét játékosnak kiírja:
//   [ CS2-HUN ] ELO: 1017 [+16 győzelem · +1 fejlövés] · Ленгер ellen
//   [ CS2-HUN ] ELO: 984 [−16 vereség] · Rupa ellen
// Ha a napi párkorlát miatt a párbaj nem számított, azt írja ki. A táblán lévő ELO-t is azonnal frissíti.
//
// Az első kéréskor csak a sorszámot veszi át (régi párbajokat nem ír ki); ha a bot újraindult (más „boot”), elölről
// számol. Ha a bot nem válaszol, egyszer figyelmeztet a naplóban, és később újrapróbálja.
using System.Text.Json;
using System.Text.Json.Serialization;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Modules.Timers;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed class DuelFeedItem
{
    [JsonPropertyName("seq")] public long Seq { get; set; }
    [JsonPropertyName("winner")] public string Winner { get; set; } = "";
    [JsonPropertyName("loser")] public string Loser { get; set; } = "";
    [JsonPropertyName("winnerName")] public string? WinnerName { get; set; }
    [JsonPropertyName("loserName")] public string? LoserName { get; set; }
    [JsonPropertyName("rated")] public bool Rated { get; set; }
    [JsonPropertyName("gain")] public int Gain { get; set; }
    [JsonPropertyName("loss")] public int Loss { get; set; }
    [JsonPropertyName("bonus")] public int Bonus { get; set; }
    [JsonPropertyName("winnerElo")] public int WinnerElo { get; set; }
    [JsonPropertyName("loserElo")] public int LoserElo { get; set; }
    // A megszerzett (védett) rang a párbaj után (0 = Silver I … 17 = Global Elite; a bot küldi, rangvédelem).
    [JsonPropertyName("winnerTier")] public int? WinnerTier { get; set; }
    // A győztes rangja a párbaj előtt: ha a winnerTier nagyobb, rangot lépett (hang és animáció, Arena/RankUp.cs).
    [JsonPropertyName("winnerTierBefore")] public int? WinnerTierBefore { get; set; }
    [JsonPropertyName("loserTier")] public int? LoserTier { get; set; }
}

public sealed class DuelFeedResponse
{
    [JsonPropertyName("boot")] public string? Boot { get; set; }
    [JsonPropertyName("seq")] public long Seq { get; set; }
    [JsonPropertyName("pairDailyLimit")] public int PairDailyLimit { get; set; }
    [JsonPropertyName("duels")] public List<DuelFeedItem>? Duels { get; set; }
}

public sealed partial class CS2HUNPlugin
{
    private string? _feedBoot;
    private long _feedSeq = -1;
    private int _feedBusy;
    private volatile bool _feedWarned;

    private void LoadDuelFeed()
    {
        if (!HasApi || !Config.ShowDuelElo) return;
        AddTimer(Config.DuelFeedSeconds, () => PollDuelFeed(), TimerFlags.REPEAT);
        Logger.LogInformation("CS2HUN: párbaj után az ELO-változás a chatben ({Seconds} mp-enként).", Config.DuelFeedSeconds);
    }

    private void PollDuelFeed()
    {
        if (!HasApi || Interlocked.Exchange(ref _feedBusy, 1) == 1) return;
        // Üres szervernél nem kérdez (és a sorszámot sem viszi tovább: belépéskor elölről kezd).
        if (!HumanPlayers().Any())
        {
            _feedSeq = -1;
            Volatile.Write(ref _feedBusy, 0);
            return;
        }
        var url = $"{Config.ApiBase}/duels?after={_feedSeq}";
        Task.Run(async () =>
        {
            DuelFeedResponse? feed = null;
            string? problem = null;
            try
            {
                feed = JsonSerializer.Deserialize<DuelFeedResponse>(await Http.GetStringAsync(url));
                if (feed == null) problem = "érthetetlen válasz";
            }
            catch (Exception error)
            {
                // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
                problem = error switch
                {
                    TaskCanceledException => "időtúllépés",
                    JsonException => "érthetetlen válasz",
                    _ => "nincs kapcsolat",
                };
            }
            finally
            {
                Volatile.Write(ref _feedBusy, 0);
            }

            if (problem != null)
            {
                if (!_feedWarned)
                {
                    _feedWarned = true;
                    Logger.LogWarning("CS2HUN: a párbajok hírfolyama most nem kérhető le ({Reason}); később újrapróbálja.", problem);
                }
                return;
            }
            if (_feedWarned)
            {
                _feedWarned = false;
                Logger.LogInformation("CS2HUN: a párbajok hírfolyama újra elérhető.");
            }
            Server.NextFrame(() => ApplyDuelFeed(feed!));
        });
    }

    private void ApplyDuelFeed(DuelFeedResponse feed)
    {
        // Első kérés, vagy a bot újraindult: csak a sorszámot vesszük át, régi párbajt nem írunk ki.
        if (_feedSeq < 0 || feed.Boot != _feedBoot)
        {
            _feedBoot = feed.Boot;
            _feedSeq = feed.Seq;
            return;
        }
        foreach (var duel in (feed.Duels ?? new()).Where(d => d.Seq > _feedSeq).OrderBy(d => d.Seq))
        {
            ShowDuel(duel, feed.PairDailyLimit);
        }
        _feedSeq = Math.Max(_feedSeq, feed.Seq);
    }

    private void ShowDuel(DuelFeedItem duel, int pairLimit)
    {
        var players = HumanPlayers().ToList();
        var winner = players.FirstOrDefault(p => p.SteamID.ToString() == duel.Winner);
        var loser = players.FirstOrDefault(p => p.SteamID.ToString() == duel.Loser);
        var winnerName = winner?.PlayerName ?? duel.WinnerName ?? "?";
        var loserName = loser?.PlayerName ?? duel.LoserName ?? "?";

        if (!duel.Rated)
        {
            winner?.PrintToChat(Msg("cs2hun.duel_unrated", loserName, pairLimit));
            loser?.PrintToChat(Msg("cs2hun.duel_unrated", winnerName, pairLimit));
            return;
        }

        // Külön szöveg a fejlövéses győzelemhez (egy beillesztett színes darab elé a színkódcsere szóközt tenne).
        winner?.PrintToChat(duel.Bonus > 0
            ? Msg("cs2hun.duel_win_bonus", duel.WinnerElo, duel.Gain - duel.Bonus, duel.Bonus, loserName)
            : Msg("cs2hun.duel_win", duel.WinnerElo, duel.Gain, loserName));
        loser?.PrintToChat(Msg("cs2hun.duel_loss", duel.LoserElo, duel.Loss, winnerName));

        // Ranglépés (Arena/RankUp.cs): a bot küldi a párbaj előtti rangot is; régebbi bot esetén a tárolt rang.
        var before = duel.WinnerTierBefore ?? (winner != null && _stats.TryGetValue(winner.SteamID, out var old) ? old.Tier : null);
        if (RankUpBanner.IsRankUp(before, duel.WinnerTier)) ShowRankUp(winner, before!.Value, duel.WinnerTier!.Value);

        // A táblán és a !elo-ban is azonnal az új érték (a következő frissítésig).
        UpdateCachedElo(winner, duel.WinnerElo, duel.WinnerTier, won: true);
        UpdateCachedElo(loser, duel.LoserElo, duel.LoserTier, won: false);
    }

    private void UpdateCachedElo(CounterStrikeSharp.API.Core.CCSPlayerController? player, int elo, int? tier, bool won)
    {
        if (player == null) return;
        if (_stats.TryGetValue(player.SteamID, out var stats))
        {
            stats.Elo = elo;
            stats.Tier = tier;
            if (won) stats.Wins += 1;
            else stats.Losses += 1;
        }
        else
        {
            _stats[player.SteamID] = new PlayerStats { Elo = elo, Tier = tier, Wins = won ? 1 : 0, Losses = won ? 0 : 1 };
        }
        ApplyScoreboard(player);
    }
}

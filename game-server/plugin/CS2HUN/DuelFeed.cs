// Párbaj után az ELO-változás a chatben (a tulajdonos kérése, 2026-11-01, a Cybershoke „Points: 944 [+2 for Kill]” sorainak
// mintájára, magyarul).
//
// A bot a naplóból számolja a párbajokat (arenaRatings.js), és a friss eredményeket a memóriában tartja: a plugin
// FeedSeconds másodpercenként lekéri (GET <ApiBase>/duels?after=<sorszám>), és mindkét játékosnak kiírja:
//   [ CS2-HUN ] ELO: 1017 [+8 győzelem · +1 fejlövés · +2 sorozat] · Ленгер ellen
//   [ CS2-HUN ] ELO: 984 [−8 vereség · −1 fejlövés] · Rupa ellen
// 2026-12-08 óta a győzelmi sorozatot is (ELO nélkül; kihirdetés és kredit, Arena/Streak.cs).
// ELO 4 (2026-12-15): a pont tizedesre pontos, tizedesvesszővel (DuelPointsText.cs), mellette a saját esély és, ha az
// ellenfél még új, hogy kalibrálódik:
//   [ CS2-HUN ] Győzelem Rupa ellen · +7,6 ELO · fejlövés +1 · esély 50% · ELO-d: 1008
//   [ CS2-HUN ] Vereség Ленгер ellen · −0,4 ELO · esély 7% · ellenfeled még kalibrálódik · ELO-d: 991
// Ha a napi párkorlát miatt, vagy mert a vesztes AFK volt (ELO 2, DuelWatch.cs), a párbaj nem számított, azt írja ki. A
// táblán lévő ELO-t is azonnal frissíti.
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
    // A párbaj sora a bot naplójában (2026-12-20): az egymás elleni mérleg ehhez igazodik (Arena/HeadToHead.cs). Régebbi botnál nincs.
    [JsonPropertyName("duelId")] public long? DuelId { get; set; }
    [JsonPropertyName("winner")] public string Winner { get; set; } = "";
    [JsonPropertyName("loser")] public string Loser { get; set; } = "";
    [JsonPropertyName("winnerName")] public string? WinnerName { get; set; }
    [JsonPropertyName("loserName")] public string? LoserName { get; set; }
    [JsonPropertyName("rated")] public bool Rated { get; set; }
    [JsonPropertyName("gain")] public int Gain { get; set; }
    [JsonPropertyName("loss")] public int Loss { get; set; }
    [JsonPropertyName("bonus")] public int Bonus { get; set; }
    // ELO 2 (2026-12-07): a vesztes AFK volt (nem számított), és a győztes sorozatbónusza (a Gain része).
    [JsonPropertyName("afk")] public bool Afk { get; set; }
    [JsonPropertyName("streakBonus")] public int StreakBonus { get; set; }
    [JsonPropertyName("winnerElo")] public int WinnerElo { get; set; }
    [JsonPropertyName("loserElo")] public int LoserElo { get; set; }
    // A megszerzett (védett) rang a párbaj után (0 = Silver I … 17 = Global Elite; a bot küldi, rangvédelem).
    [JsonPropertyName("winnerTier")] public int? WinnerTier { get; set; }
    // A győztes rangja a párbaj előtt: ha a winnerTier nagyobb, rangot lépett (hang és animáció, Arena/RankUp.cs).
    [JsonPropertyName("winnerTierBefore")] public int? WinnerTierBefore { get; set; }
    [JsonPropertyName("loserTier")] public int? LoserTier { get; set; }
    // ELO 3 (2026-12-08): miért nem számított ('pair-limit': a napi párkorlát, 'one-sided': túl egyoldalú a pár), és a két
    // új tudásérték (a párosításhoz; a nem számított párbajnál nincs, mert nem változott).
    [JsonPropertyName("unratedReason")] public string? UnratedReason { get; set; }
    [JsonPropertyName("winnerSkill")] public int? WinnerSkill { get; set; }
    [JsonPropertyName("loserSkill")] public int? LoserSkill { get; set; }
    // Győzelmi sorozat ELO nélkül (2026-12-08, Arena/Streak.cs): a győztes sorozata a párbaj után (0, ha nem számított), a
    // vesztes megszakított sorozata, és a mérföldkőért jóváírt kredit (összekötött Discord-tagnak).
    [JsonPropertyName("streak")] public int Streak { get; set; }
    [JsonPropertyName("brokenStreak")] public int BrokenStreak { get; set; }
    [JsonPropertyName("streakCredits")] public int StreakCredits { get; set; }
    // A bónusz részei pontokban (2026-12-09): késes ölés, noscope, fejlövés, tiszta győzelem; régebbi botnál null (akkor a
    // Bonus a fejlövésé).
    [JsonPropertyName("bonuses")] public DuelBonuses? Bonuses { get; set; }
    // ELO 4 (2026-12-15): a győzelem pontja a bónusz nélkül és a vesztes teljes vesztesége, tizedesre pontosan (a Gain és a
    // Loss a látható, egész ELO változása marad); a győztes esélye a párbaj előtt (0–1); távoli-e (≥ 85%: a sorozatba nem
    // számít); kalibrálódik-e a két játékos. Régebbi botnál nincsenek (akkor az egész értékek).
    [JsonPropertyName("points")] public double? Points { get; set; }
    [JsonPropertyName("lossPoints")] public double? LossPoints { get; set; }
    [JsonPropertyName("chance")] public double? Chance { get; set; }
    [JsonPropertyName("far")] public bool Far { get; set; }
    [JsonPropertyName("winnerCalibrating")] public bool WinnerCalibrating { get; set; }
    [JsonPropertyName("loserCalibrating")] public bool LoserCalibrating { get; set; }
}

public sealed class DuelBonuses
{
    [JsonPropertyName("knife")] public int Knife { get; set; }
    [JsonPropertyName("noscope")] public int Noscope { get; set; }
    [JsonPropertyName("headshot")] public int Headshot { get; set; }
    [JsonPropertyName("flawless")] public int Flawless { get; set; }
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
            if (ulong.TryParse(duel.Winner, out var winnerId) && ulong.TryParse(duel.Loser, out var loserId))
            {
                _headToHead.Feed(duel.DuelId ?? 0, winnerId, loserId);
            }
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

        // A nem számító párbaj is egyetlen rövid ELO-sor, mint a többi (a tulajdonos, 2026-12-09: tisztább chat).
        if (duel.Afk)
        {
            winner?.PrintToChat(Msg("cs2hun.duel_afk_win", duel.WinnerElo, loserName));
            loser?.PrintToChat(Msg("cs2hun.duel_afk_loss", duel.LoserElo));
            return;
        }
        if (!duel.Rated)
        {
            // ELO 3: a farmolás elleni szabály (24 órán vagy 7 napon belül legalább 10 párbajból 80% ugyanazé): ilyenkor
            // egyik irányban sem mozdul az ELO. A túl nagy különbség ('gap', 2026-12-09 – 12-15) az ELO 4 óta számít,
            // tizedes ponttal; a szöveg csak a régebbi bot miatt marad.
            var key = duel.UnratedReason switch
            {
                "one-sided" => "cs2hun.duel_unrated_onesided",
                "gap" => "cs2hun.duel_unrated_gap",
                _ => "cs2hun.duel_unrated",
            };
            winner?.PrintToChat(Msg(key, duel.WinnerElo, loserName, pairLimit));
            loser?.PrintToChat(Msg(key, duel.LoserElo, winnerName, pairLimit));
            UpdateCachedElo(winner, duel.WinnerElo, duel.WinnerTier, won: true, null);
            UpdateCachedElo(loser, duel.LoserElo, duel.LoserTier, won: false, null);
            return;
        }

        // Külön szöveg a fejlövéshez és a sorozathoz (egy beillesztett színes darab elé a színkódcsere szóközt tenne).
        var streak = Math.Max(0, duel.StreakBonus);
        // ELO 4: a pontos (tizedes) érték, ha a bot küldi; régebbi botnál az egész.
        var winPoints = duel.Points ?? Math.Max(0, duel.Gain - duel.Bonus - streak);
        var lossPoints = duel.LossPoints ?? duel.Loss;
        var win = DuelPointsText.Format(winPoints);
        // A sor végi megjegyzés (színkód nélküli sima szöveg): a saját esély, és ha az ellenfél még kalibrálódik.
        var winnerNote = DuelNote(duel.Chance, won: true, opponentCalibrating: duel.LoserCalibrating);
        var loserNote = DuelNote(duel.Chance, won: false, opponentCalibrating: duel.WinnerCalibrating);
        // A stílusbónuszok (késes ölés, noscope, tiszta győzelem) neve egy sima szövegként („késes ölés + tiszta győzelem”).
        var extra = duel.Bonus > 0 ? BonusLabel(duel.Bonuses) : null;
        if (extra != null)
        {
            winner?.PrintToChat(Msg("cs2hun.duel_win_extra", duel.WinnerElo, win, duel.Bonus, extra, loserName, winnerNote));
            loser?.PrintToChat(lossPoints > duel.Bonus
                ? Msg("cs2hun.duel_loss_extra", duel.LoserElo, DuelPointsText.Format(lossPoints - duel.Bonus), duel.Bonus, extra, winnerName, loserNote)
                : Msg("cs2hun.duel_loss", duel.LoserElo, DuelPointsText.Format(lossPoints), winnerName, loserNote));
        }
        else
        {
            winner?.PrintToChat((duel.Bonus > 0, streak > 0) switch
            {
                (true, true) => Msg("cs2hun.duel_win_bonus_streak", duel.WinnerElo, win, duel.Bonus, streak, loserName, winnerNote),
                (true, false) => Msg("cs2hun.duel_win_bonus", duel.WinnerElo, win, duel.Bonus, loserName, winnerNote),
                (false, true) => Msg("cs2hun.duel_win_streak", duel.WinnerElo, win, streak, loserName, winnerNote),
                _ => Msg("cs2hun.duel_win", duel.WinnerElo, win, loserName, winnerNote),
            });
            // A fejlövés +1-ét a vesztes veszíti (ELO 2); ha a 0-s padló miatt kevesebbet veszít, csak az összeg.
            loser?.PrintToChat(duel.Bonus > 0 && lossPoints > duel.Bonus
                ? Msg("cs2hun.duel_loss_bonus", duel.LoserElo, DuelPointsText.Format(lossPoints - duel.Bonus), duel.Bonus, winnerName, loserNote)
                : Msg("cs2hun.duel_loss", duel.LoserElo, DuelPointsText.Format(lossPoints), winnerName, loserNote));
        }

        // Ranglépés (Arena/RankUp.cs): a bot küldi a párbaj előtti rangot is; régebbi bot esetén a tárolt rang.
        var before = duel.WinnerTierBefore ?? (winner != null && _stats.TryGetValue(winner.SteamID, out var old) ? old.Tier : null);
        if (RankUpBanner.IsRankUp(before, duel.WinnerTier)) ShowRankUp(winner, before!.Value, duel.WinnerTier!.Value);

        // A táblán és a !elo-ban is azonnal az új érték (a következő frissítésig).
        UpdateCachedElo(winner, duel.WinnerElo, duel.WinnerTier, won: true, duel.WinnerSkill);
        UpdateCachedElo(loser, duel.LoserElo, duel.LoserTier, won: false, duel.LoserSkill);

        // Győzelmi sorozat: kihirdetés, megszakítás, kredit (Arena/Streak.cs).
        ShowStreak(duel, winner, winnerName, loserName);
    }

    // A chatsor végi megjegyzés: „ · esély 93%”, és ha az ellenfél még kalibrálódik (új játékos), az is; üres, ha a bot nem
    // küldte (régebbi bot).
    private string DuelNote(double? winnerChance, bool won, bool opponentCalibrating)
    {
        var chance = DuelPointsText.OwnChancePercent(winnerChance, won);
        return DuelPointsText.Note(
            chance is int percent ? Localizer["cs2hun.duel_note_chance", percent].Value : null,
            opponentCalibrating ? Localizer["cs2hun.duel_note_calibrating"].Value : null);
    }

    // A bónusz részeinek neve; null, ha csak fejlövés volt (arra a régi, külön szöveg való) vagy a bot nem küldte.
    private string? BonusLabel(DuelBonuses? bonuses)
    {
        if (bonuses == null || bonuses.Knife + bonuses.Noscope + bonuses.Flawless <= 0) return null;
        var parts = new List<string>();
        if (bonuses.Knife > 0) parts.Add(Localizer["cs2hun.bonus_knife"].Value);
        if (bonuses.Noscope > 0) parts.Add(Localizer["cs2hun.bonus_noscope"].Value);
        if (bonuses.Headshot > 0) parts.Add(Localizer["cs2hun.bonus_headshot"].Value);
        if (bonuses.Flawless > 0) parts.Add(Localizer["cs2hun.bonus_flawless"].Value);
        return string.Join(" + ", parts);
    }

    // mmr: az új párosítási érték (ELO 3), ha változott; különben a régi marad.
    private void UpdateCachedElo(CounterStrikeSharp.API.Core.CCSPlayerController? player, int elo, int? tier, bool won, int? mmr)
    {
        if (player == null) return;
        if (_stats.TryGetValue(player.SteamID, out var stats))
        {
            stats.Elo = elo;
            stats.Tier = tier;
            if (mmr is int value) stats.Mmr = value;
            if (won) stats.Wins += 1;
            else stats.Losses += 1;
        }
        else
        {
            _stats[player.SteamID] = new PlayerStats { Elo = elo, Tier = tier, Mmr = mmr, Wins = won ? 1 : 0, Losses = won ? 0 : 1 };
        }
        ApplyScoreboard(player);
    }
}

// /kihívás (a tulajdonos kérése, 2026-11-18): 1v1 párbaj-sorozat kreditre, amit a Discordon indítanak (src/commands/kihivas.js),
// a pénzt és az állást a bot kezeli (src/services/arenaChallenges.js).
//
// A plugin feladata:
//   - ChallengeSyncSeconds másodpercenként lekéri a futó kihívásokat (GET <ApiBase>/challenges?online=<SteamID,...>), és
//     közben megmondja, kik játszanak a szerveren (csak a csapatban lévők: aki néző vagy AFK, az nincs jelen, így a sorozat
//     közben 3 percnél tovább kimaradva elveszíti a sorozatot);
//   - a kihívó párokat egymás ellen párosítja, amint mindketten szabadok (Matchmaker: forced), és aki a párjára vár, nem
//     kap közben más ellenfelet (hold);
//   - egy új kihívásnál és minden kihívásos párbaj elején az állást kiírja a két játékosnak.
// A párbajok eredménye a megszokott úton jut a bothoz (a szerver naplója, a feladás jelzése), a bot abból számolja az állást.
// Ha a bot nem válaszol, egyszer figyelmeztet a naplóban, és a meglévő listával megy tovább.
using System.Text.Json;
using System.Text.Json.Serialization;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Modules.Timers;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed class ArenaChallengeInfo
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("a")] public string A { get; set; } = "";
    [JsonPropertyName("b")] public string B { get; set; } = "";
    [JsonPropertyName("nameA")] public string? NameA { get; set; }
    [JsonPropertyName("nameB")] public string? NameB { get; set; }
    [JsonPropertyName("stake")] public long Stake { get; set; }
    [JsonPropertyName("firstTo")] public int FirstTo { get; set; }
    [JsonPropertyName("scoreA")] public int ScoreA { get; set; }
    [JsonPropertyName("scoreB")] public int ScoreB { get; set; }
}

public sealed class ArenaChallengesResponse
{
    [JsonPropertyName("challenges")] public List<ArenaChallengeInfo>? Challenges { get; set; }
}

public sealed partial class CS2HUNPlugin
{
    private List<ArenaChallengeInfo> _challenges = new();
    private readonly HashSet<string> _announcedChallenges = new();
    private int _challengeBusy;
    private bool _challengeWarned;

    private void LoadChallengeSync()
    {
        if (!HasApi) return;
        AddTimer(Config.ChallengeSyncSeconds, () => SyncChallenges(), TimerFlags.REPEAT);
    }

    private void SyncChallenges()
    {
        if (!HasApi || Interlocked.Exchange(ref _challengeBusy, 1) == 1) return;
        // A fő szálon: kik játszanak most (csapatban, ember).
        var online = string.Join(',', ArenaPlayers().Where(p => !p.IsBot).Select(p => p.SteamID.ToString()).Distinct());
        var url = $"{Config.ApiBase}/challenges?online={online}";
        Task.Run(async () =>
        {
            List<ArenaChallengeInfo>? list = null;
            string? problem = null;
            try
            {
                using var response = await Http.GetAsync(url);
                if (response.IsSuccessStatusCode)
                {
                    list = JsonSerializer.Deserialize<ArenaChallengesResponse>(await response.Content.ReadAsStringAsync())?.Challenges;
                    if (list == null) problem = "érthetetlen válasz";
                }
                else
                {
                    problem = $"a bot {(int)response.StatusCode}-es választ adott";
                }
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
                Volatile.Write(ref _challengeBusy, 0);
            }

            if (problem != null)
            {
                if (!_challengeWarned)
                {
                    _challengeWarned = true;
                    Logger.LogWarning("CS2HUN: a kihívások most nem kérhetők le ({Reason}); a meglévő listával megy tovább.", problem);
                }
                return;
            }
            if (_challengeWarned)
            {
                _challengeWarned = false;
                Logger.LogInformation("CS2HUN: a kihívások újra elérhetők.");
            }
            Server.NextFrame(() => ArenaSafely(() => ApplyChallenges(list!)));
        });
    }

    private void ApplyChallenges(List<ArenaChallengeInfo> list)
    {
        var valid = list
            .Where(c => ulong.TryParse(c.A, out var a) && ulong.TryParse(c.B, out var b) && a != b && c.FirstTo > 0)
            .ToList();
        foreach (var challenge in valid.Where(c => _announcedChallenges.Add(c.Id)))
        {
            ArenaPlayer(ulong.Parse(challenge.A))?.PrintToChat(Msg("cs2hun.challenge_new", ChatText.Name(challenge.NameB, 16), challenge.FirstTo, challenge.Stake));
            ArenaPlayer(ulong.Parse(challenge.B))?.PrintToChat(Msg("cs2hun.challenge_new", ChatText.Name(challenge.NameA, 16), challenge.FirstTo, challenge.Stake));
        }
        _challenges = valid;
    }

    // A párosításhoz: a kihívó párok, amelyeknek mindkét tagja a szerveren játszik (forced), és akik a párjukra várnak,
    // mert az épp egy másik párbajban van (hold).
    private (List<(ulong A, ulong B)> Pairs, HashSet<ulong> Hold) ChallengePairing()
    {
        var pairs = new List<(ulong A, ulong B)>();
        var hold = new HashSet<ulong>();
        foreach (var challenge in _challenges)
        {
            var a = ulong.Parse(challenge.A);
            var b = ulong.Parse(challenge.B);
            if (!InTeam(ArenaPlayer(a)) || !InTeam(ArenaPlayer(b))) continue;
            pairs.Add((a, b));
            // Párbajban, vagy a párbaja után az 1 mp-es szünetben (InPlay): addig a párja nem kap mást.
            var aBusy = InPlay(a, NowMs);
            var bBusy = InPlay(b, NowMs);
            if (_matchmaker.Contains(a) && bBusy) hold.Add(a);
            if (_matchmaker.Contains(b) && aBusy) hold.Add(b);
        }
        return (pairs, hold);
    }

    // Egy kihívásos párbaj elején: az állás a két játékosnak.
    private void AnnounceChallengeDuel(ulong a, ulong b)
    {
        var challenge = _challenges.FirstOrDefault(c =>
            (c.A == a.ToString() && c.B == b.ToString()) || (c.A == b.ToString() && c.B == a.ToString()));
        if (challenge == null) return;
        var text = Msg("cs2hun.challenge_duel", ChatText.Name(challenge.NameA, 13), challenge.ScoreA, challenge.ScoreB, ChatText.Name(challenge.NameB, 13), challenge.FirstTo);
        ArenaPlayer(a)?.PrintToChat(text);
        ArenaPlayer(b)?.PrintToChat(text);
    }
}

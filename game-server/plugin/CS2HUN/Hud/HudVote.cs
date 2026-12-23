// A kattintható pályaszavazás paneljének élő része (cs2hun_vote.xml, scripts/hud/build-vote.js): a szavazatok sávja, a
// fogyó idő, a vezető sor és az eredmény. A panelt a RockTheVote nyitja, ő írja ki a szavazatszámokat, és ő jelöli a saját
// szavazatot meg a nyertest; ez csak a többit teszi hozzá, mindenkinek ugyanazt (PanoramaVote.cs küldi).
// A CounterStrikeSharp-tól független (scripts/arena-core-test); a képek is ebből készülnek (--vote-scenes).
using CS2HUN.Arena;

namespace CS2HUN.Hud;

// Votes: a sorok szavazatai, az Options sorrendjében. Voters: hányan szavazhatnak. Decided: vége, a nyertes sor látszik.
internal sealed record VoteScene(IReadOnlyList<string> Options, IReadOnlyList<int> Votes, int Voters, int SecondsLeft, int SecondsAll, bool Decided);

internal static class HudVote
{
    public const string Dialog = "rtv_vote_dialog";
    // A sáv és az óra lépései (cs2hun_vote.css: s-1…s-20, t-1…t-30).
    public const int ShareSteps = 20;
    public const int TimeSteps = 30;
    // Ennél több sornál alacsonyabbak a sorok, hogy a panel a fegyverek fölött érjen véget.
    public const int RoomyRows = 7;
    public const int MaxRows = 10;
    // Az utolsó másodpercekben piros a szám.
    public const int LastSeconds = 5;

    public static HudPart Compose(HudText text, VoteScene scene)
    {
        var part = new HudPart();
        var rows = Math.Min(scene.Options.Count, MaxRows);
        var cast = scene.Votes.Take(rows).Sum();
        var voters = Math.Max(scene.Voters, cast);
        part.With(Dialog, "ours").With(Dialog, "many", rows > RoomyRows).With(Dialog, "decided", scene.Decided);
        part.Say("rtv_header", text(scene.Decided ? "cs2hun.hud_vote_done" : "cs2hun.hud_vote_title"));
        part.Say("vote_sub", text("cs2hun.hud_vote_sub", cast, voters));

        var most = scene.Votes.Take(rows).DefaultIfEmpty(0).Max();
        for (var i = 0; i < rows; i++)
        {
            var votes = i < scene.Votes.Count ? scene.Votes[i] : 0;
            part.Say($"vote_name_{i + 1}", scene.Options[i]);
            part.With($"rtv_vote_{i + 1}", "lead", votes > 0 && votes == most).With($"rtv_vote_{i + 1}", "none", votes == 0);
            var share = Step(votes, voters, ShareSteps);
            part.With($"vote_share_{i + 1}", $"s-{share}", share > 0);
        }

        var time = scene.Decided ? 0 : Step(scene.SecondsLeft, scene.SecondsAll, TimeSteps);
        part.With("vote_time", $"t-{time}", time > 0);
        part.With("vote_clock", "last", !scene.Decided && scene.SecondsLeft is > 0 and <= LastSeconds);
        return part;
    }

    // value az all-hoz képest hány lépés; ami nem nulla, az legalább egy.
    public static int Step(int value, int all, int steps) =>
        value <= 0 || all <= 0 ? 0 : Math.Clamp((int)Math.Round((double)value * steps / all, MidpointRounding.AwayFromZero), 1, steps);
}

// A pályaszavazás állapotának próbája kamu RockTheVote-tal (MapVoteState.cs; a kamu típusok: PanoramaVoteScenarios.cs):
// fut-e a szavazás, kik szavaztak (a szavazás után is, a pályaváltásig ők állnak), és van-e nyertes pálya.
using CS2HUN;

internal static class MapVoteStateScenarios
{
    public static void Run(Action<string, bool, string> check)
    {
        check("szavazás-szünet: az állapot a RockTheVote 2.4.0 neveivel létrejön, más objektumon nem",
            RtvVoteState.Create(new FakeRtv.EndMapVoteManager()) != null && RtvVoteState.Create(new object()) == null
            && RtvVoteState.Create(new FakeRtv.OtherManager()) == null, "");

        var manager = new FakeRtv.EndMapVoteManager();
        var state = RtvVoteState.Create(manager)!;
        check("szavazás-szünet: szavazás nélkül nem fut, nincs szavazó, nincs nyertes pálya",
            !state.Voting && state.VotedSlots.Count == 0 && state.NextMap == null, "");

        // !rtv-szavazás, kattintható menüvel (a fagyasztás a menü fajtájától független).
        manager.StartVote(new[] { "redline", "am_water", "am_banana" }, isRtv: true);
        check("szavazás-szünet: a szavazás alatt fut, még senki nem szavazott", state.Voting && state.VotedSlots.Count == 0, "");
        manager.MapVoted(new FakeRtv.FakePlayer(3), "am_water", isRtv: true);
        manager.MapVoted(new FakeRtv.FakePlayer(7), "redline", isRtv: true);
        check("szavazás-szünet: akik szavaztak (slot), és mire",
            state.VotedSlots.OrderBy(x => x).SequenceEqual(new[] { 3, 7 }) && state.VoteOf(3) == "am_water" && state.VoteOf(7) == "redline"
            && state.VoteOf(5) == null, string.Join(",", state.VotedSlots));

        // A szavazás vége: új pálya nyert. A szavazók listája a pályaváltásig megmarad (ők állnak tovább).
        manager.EndVote();
        manager.Changer.ScheduleMapChange("am_water");
        check("szavazás-szünet: a szavazás vége után nem fut, a nyertes pálya ismert, a szavazók megmaradnak",
            !state.Voting && state.NextMap == "am_water" && state.VotedSlots.Count == 2, $"{state.NextMap} {state.VotedSlots.Count}");
        manager.Changer.OnMapStart();
        check("szavazás-szünet: az új pálya indulása után nincs nyertes pálya", state.NextMap == null, "");

        // A pálya végi szavazás: a „Maradjon” nyert (nincs pályaváltás); az új szavazás üres szavazólistával indul.
        manager.StartVote(new[] { "redline", "Maradjon ez a pálya (+15 perc)" }, isRtv: false);
        check("szavazás-szünet: új szavazásnál a régi szavazók kikerülnek", state.Voting && state.VotedSlots.Count == 0, "");
        manager.MapVoted(new FakeRtv.FakePlayer(3), "Maradjon ez a pálya (+15 perc)", isRtv: false);
        manager.EndVote();
        check("szavazás-szünet: ha a „Maradjon” nyert, nincs következő pálya (az aréna indulhat)",
            !state.Voting && state.NextMap == null && state.VotedSlots.SequenceEqual(new[] { 3 }), "");

        // 2026-12-14: a pálya ideje lejárt, a RockTheVote nem indított szavazást; a plugin indítja (KickMapVote).
        var stuck = new FakeRtv.EndMapVoteManager();
        var stuckState = RtvVoteState.Create(stuck)!;
        stuck.State.MapChangeScheduled = true;
        check("szavazás-indítás: a RockTheVote StartVote-ja megvan, az állapotjelzők a naplóba kerülnek",
            stuckState.CanStart && stuckState.Describe().Contains("EofVoteHappening=False") && stuckState.Describe().Contains("MapChangeScheduled=True")
            && stuckState.Describe().Contains("NextMap=-"), stuckState.Describe());
        var startedNow = stuckState.StartEndOfMapVote();
        check("szavazás-indítás: a plugin indítására a pálya végi szavazás fut (nem !rtv-ként), a „Maradjon” is ott van",
            startedNow && stuckState.Voting && stuck.CurrentOptions.Contains("Maradjon ez a pálya (+15 perc)") && stuck.StartCalls == 1, "");
        check("szavazás-indítás: ha már fut, a második indítás nem kezdi újra (a szavazatok maradnak)",
            Act(() => { stuck.MapVoted(new FakeRtv.FakePlayer(2), "am_water", isRtv: false); stuckState.StartEndOfMapVote(); })
            && stuckState.VoteOf(2) == "am_water" && stuck.StartCalls == 2, "");
        var failing = new FakeRtv.EndMapVoteManager { FailStart = true };
        var failingState = RtvVoteState.Create(failing)!;
        var threw = false;
        try { failingState.StartEndOfMapVote(); } catch (System.Reflection.TargetInvocationException) { threw = true; }
        check("szavazás-indítás: a RockTheVote hibája kivételként jön vissza (a plugin elkapja és naplózza), a szavazás nem fut",
            threw && !failingState.Voting, "");
        check("szavazás-indítás: StartVote nélküli RockTheVote-nál az állapot megvan, de indítani nem tud",
            RtvVoteState.Create(new FakeRtv.NoStartManager()) is { CanStart: false } noStart && !noStart.StartEndOfMapVote(), "");
    }

    private static bool Act(Action action)
    {
        action();
        return true;
    }
}

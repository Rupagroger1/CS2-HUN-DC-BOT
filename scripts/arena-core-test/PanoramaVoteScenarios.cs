// A kattintható (panorámás) pályaszavazás hídjának próbája kamu szavazóval (PanoramaVoteBridge.cs). A kamu típusok a
// RockTheVote 2.4.0 felépítését követik (visszafejtve): EndMapVoteManager privát mezői, a MapVoted szabályai (újraszavazás
// alapból tiltva), a CustomHud _options listája és privát ApplyGlobalContent-je („N. pálya” sorok).
using CS2HUN;

namespace FakeRtv
{
    internal sealed class FakePlayer(int slot)
    {
        public int Slot { get; } = slot;
    }

    internal sealed class PluginState
    {
        public bool EofVoteHappening { get; set; }
        public bool MapChangeScheduled { get; set; }
        public bool RtvVoteHappening { get; set; }
    }

    // A RockTheVote pályaváltója: a nyertes pálya a pályaváltásig (az új pálya indulásakor üres).
    internal sealed class ChangeMapManager
    {
        public string? NextMap { get; private set; }
        public void ScheduleMapChange(string map) => NextMap = map;
        public void OnMapStart() => NextMap = null;
    }

    internal sealed class StringLocalizer
    {
        public string Localize(string key, params object[] args) => key == "emv.hud.menu-title" ? "Szavazz a következő pályára:" : key;
    }

    internal sealed class CustomHud
    {
        private readonly List<string> _options = new();
        private bool _clickVoting;
        private object? _hud;
        private string _timerText = "";
        public bool Spawned { get; set; }
        public bool IsActive => Spawned;
        public object? Entity => _hud;
        public bool FailApply { get; set; }
        public string? Title { get; private set; }
        public List<string> Rows { get; private set; } = new();
        public List<string> HudOptions => _options;

        public bool ClickVotingActive => _clickVoting && Spawned;

        public void Show(string title, IReadOnlyList<string> options, bool clickVoting)
        {
            _options.Clear();
            _options.AddRange(options.Take(10));
            _clickVoting = clickVoting;
            Spawned = true;
            _hud = new object();
            ApplyGlobalContent(title);
        }

        public void UpdateTimer(int secondsLeft) => _timerText = secondsLeft > 0 ? secondsLeft.ToString() : "";

        // A nyertes sor kiemelése: a kattintás már nem számít, a panel még kint van.
        public void ShowWinner() => (_clickVoting, _timerText) = (false, "");

        private void ApplyGlobalContent(string title)
        {
            if (FailApply) throw new InvalidOperationException("kamu hiba");
            Title = title;
            Rows = _options.Select((option, i) => $"{i + 1}. {option}").ToList();
        }
    }

    internal sealed class EndMapVoteManager
    {
        private readonly PluginState _pluginState = new();
        private readonly CustomHud _customHud = new();
        private readonly StringLocalizer _localizer = new();
        private readonly ChangeMapManager _changeMapManager = new();
        private readonly Dictionary<int, string> _playerVotes = new();
        private readonly List<string> _currentVoteOptions = new();
        private bool _activeVoteUsesPanorama;
        private bool _activeVoteIsRtv;
        private object? Timer;

        public bool EnableRevote { get; set; }
        public ISet<int> VotedPlayers { get; private set; } = new HashSet<int>();
        public ChangeMapManager Changer => _changeMapManager;
        public Dictionary<string, int> Votes { get; } = new();
        public CustomHud Hud => _customHud;
        public List<string> CurrentOptions => _currentVoteOptions;
        public bool? LastIsRtv { get; private set; }
        public PluginState State => _pluginState;
        // A valódi RockTheVote StartVote(isRtv)-je (a pálya végi szavazás indítása); ha fut már szavazás, nem csinál semmit.
        public bool FailStart { get; set; }
        public int StartCalls { get; private set; }

        public void StartVote(bool isRtv)
        {
            StartCalls += 1;
            if (FailStart) throw new InvalidOperationException("kamu hiba");
            if (_pluginState.EofVoteHappening) return;
            StartVote(new[] { "redline", "am_water", "Maradjon ez a pálya (+15 perc)" }, isRtv, panorama: false);
        }

        public void StartVote(IEnumerable<string> options, bool isRtv, bool panorama = true)
        {
            _playerVotes.Clear();
            VotedPlayers.Clear();
            _currentVoteOptions.Clear();
            Votes.Clear();
            _activeVoteIsRtv = isRtv;
            foreach (var option in options)
            {
                Votes[option] = 0;
                _currentVoteOptions.Add(option);
            }
            _pluginState.EofVoteHappening = true;
            _activeVoteUsesPanorama = panorama;
            if (panorama) _customHud.Show(_localizer.Localize("emv.hud.menu-title"), _currentVoteOptions, true);
            Timer = new object();
        }

        public void EndVote()
        {
            _pluginState.EofVoteHappening = false;
            Timer = null;
            _customHud.Spawned = false;
        }

        public void MapVoted(FakePlayer player, string mapName, bool isRtv, bool allowRevote = false)
        {
            LastIsRtv = isRtv;
            if (!_pluginState.EofVoteHappening || Timer == null || !Votes.ContainsKey(mapName)) return;
            var revote = EnableRevote && allowRevote;
            if (_playerVotes.TryGetValue(player.Slot, out var previous))
            {
                if (!revote || previous == mapName) return;
                Votes[previous] -= 1;
            }
            else
            {
                VotedPlayers.Add(player.Slot);
            }
            _playerVotes[player.Slot] = mapName;
            Votes[mapName] += 1;
        }
    }

    // A szavazás állapota megvan, de StartVote(bool) nincs (másik RockTheVote-változat).
    internal sealed class NoStartManager
    {
        private readonly PluginState _pluginState = new();
        private readonly ChangeMapManager _changeMapManager = new();
        private readonly Dictionary<int, string> _playerVotes = new();
        public ISet<int> VotedPlayers { get; } = new HashSet<int>();
        public bool Touch => _pluginState.EofVoteHappening || _changeMapManager.NextMap != null || _playerVotes.Count > 0;
    }

    internal sealed class OtherManager
    {
        private bool _activeVoteUsesPanorama;
        public bool Uses => _activeVoteUsesPanorama;
    }
}

internal static class PanoramaVoteScenarios
{
    public static void Run(Action<string, bool, string> check)
    {
        var order = new[] { "redline", "aim_map", "1v1_arena_mirage", "am_banana", "am_water" };
        const string Stay = "Maradjon ez a pálya (+15 perc)";

        check("kattintható szavazás: a híd a RockTheVote 2.4.0 neveivel létrejön, más objektumon nem",
            RtvPanoramaVote.Create(new FakeRtv.EndMapVoteManager()) is { CanSort: true } && RtvPanoramaVote.Create(new object()) == null
            && RtvPanoramaVote.Create(new FakeRtv.OtherManager()) == null, "");

        var manager = new FakeRtv.EndMapVoteManager();
        var vote = RtvPanoramaVote.Create(manager)!;
        check("kattintható szavazás: szavazás nélkül nem aktív, és a sorrendezés sem nyúl semmihez", !vote.Active && !vote.SortBy(order), "");

        manager.StartVote(new[] { "am_water", "redline", "AIM_MAP", "ismeretlen_palya", Stay, "am_banana" }, isRtv: false);
        check("kattintható szavazás: a szavazás alatt aktív, a sorok a RockTheVote (kevert) sorrendjében",
            vote.Active && vote.Options.SequenceEqual(manager.CurrentOptions) && vote.VoteCount == 0, string.Join(", ", vote.Options));

        var sorted = vote.SortBy(order);
        var expected = new[] { "redline", "AIM_MAP", "am_banana", "am_water", "ismeretlen_palya", Stay };
        check("kattintható szavazás: a sorok a pályalista sorrendjében (kis/nagybetű mindegy), az ismeretlen és a „Maradjon” a végén",
            sorted && manager.CurrentOptions.SequenceEqual(expected) && manager.Hud.HudOptions.SequenceEqual(expected)
            && manager.Hud.Rows.SequenceEqual(expected.Select((o, i) => $"{i + 1}. {o}")) && manager.Hud.Title == "Szavazz a következő pályára:",
            $"{string.Join(", ", manager.CurrentOptions)} | {string.Join(", ", manager.Hud.Rows)}");
        check("kattintható szavazás: másodszorra nincs mit rendezni", !vote.SortBy(order), "");

        var p1 = new FakeRtv.FakePlayer(1);
        var p2 = new FakeRtv.FakePlayer(2);
        var r1 = vote.Vote(p1, p1.Slot, 2, out var o1);
        check("kattintható szavazás: „!2” a panel 2. sorára szavaz (mint a kattintás, a pálya végi szavazás jelzésével)",
            r1 == PanoramaVoteResult.Voted && o1 == "AIM_MAP" && manager.Votes["AIM_MAP"] == 1 && vote.VoteOf(1) == "AIM_MAP"
            && manager.LastIsRtv == false && vote.VoteCount == 1, $"{r1} {o1}");
        var r2 = vote.Vote(p1, p1.Slot, 2, out var o2);
        check("kattintható szavazás: ugyanaz a szám újra: „már erre szavaztál”, a szavazat nem duplázódik",
            r2 == PanoramaVoteResult.AlreadySame && o2 == "AIM_MAP" && manager.Votes["AIM_MAP"] == 1, $"{r2} {o2}");
        var r3 = vote.Vote(p1, p1.Slot, 1, out var o3);
        check("kattintható szavazás: másik szám, ha a RockTheVote nem enged újraszavazást: a korábbi szavazat marad",
            r3 == PanoramaVoteResult.Locked && o3 == "AIM_MAP" && manager.Votes["AIM_MAP"] == 1 && manager.Votes["redline"] == 0, $"{r3} {o3}");
        var r4 = vote.Vote(p2, p2.Slot, 7, out _);
        var r5 = vote.Vote(p2, p2.Slot, 0, out _);
        check("kattintható szavazás: nem létező sor (7 sorból 6 van, 0): nem szavaz", r4 == PanoramaVoteResult.OutOfRange
            && r5 == PanoramaVoteResult.OutOfRange && vote.VoteOf(2) == null, $"{r4} {r5}");
        var r6 = vote.Vote("nem játékos", 3, 1, out _);
        check("kattintható szavazás: rossz típusú játékos: hiba nélkül „nem sikerült”", r6 == PanoramaVoteResult.Failed && vote.VoteOf(3) == null, $"{r6}");
        var r7 = vote.Vote(p2, p2.Slot, 6, out var o7);
        check("kattintható szavazás: a „Maradjon” sor is választható számmal", r7 == PanoramaVoteResult.Voted && o7 == Stay && manager.Votes[Stay] == 1, $"{r7} {o7}");

        manager.EnableRevote = true;
        var r8 = vote.Vote(p1, p1.Slot, 1, out var o8);
        check("kattintható szavazás: ha a RockTheVote engedi az újraszavazást, a szavazat átkerül",
            r8 == PanoramaVoteResult.Voted && o8 == "redline" && manager.Votes["redline"] == 1 && manager.Votes["AIM_MAP"] == 0, $"{r8} {o8}");

        // Az élő panel adatai: az entitás, a hátralévő idő, a sorok szavazatai, és ki szavazott már.
        manager.Hud.UpdateTimer(17);
        check("kattintható szavazás: az élő panel adatai (entitás, idő, szavazatok soronként, ki szavazott)",
            vote.Panel != null && ReferenceEquals(vote.Panel, manager.Hud.Entity) && vote.SecondsLeft == 17
            && vote.CountsOf(vote.Options).SequenceEqual(new[] { 1, 0, 0, 0, 0, 1 }) && vote.VotedSlots.Order().SequenceEqual(new[] { 1, 2 }),
            $"{vote.SecondsLeft} {string.Join(",", vote.CountsOf(vote.Options))} {string.Join(",", vote.VotedSlots)}");
        manager.Hud.ShowWinner();
        check("kattintható szavazás: az eredmény idején a panel még elérhető, de már nem aktív", !vote.Active && vote.Panel != null && vote.SecondsLeft == null, "");

        // Szavazat után már nem rendez (a játékos a kiírt sorra szavazott).
        manager.EnableRevote = false;
        manager.StartVote(new[] { "am_water", "redline" }, isRtv: true);
        vote.Vote(p1, p1.Slot, 1, out _);
        check("kattintható szavazás: ha már van szavazat, a sorrend marad (!rtv-szavazás jelzésével)",
            !vote.SortBy(order) && manager.CurrentOptions.SequenceEqual(new[] { "am_water", "redline" }) && manager.LastIsRtv == true, "");

        // A panel rajzolója hibát dob: a sorrend visszaáll, a szerver listája és a panelé egyezik.
        manager.StartVote(new[] { "am_water", "redline", Stay }, isRtv: false);
        manager.Hud.FailApply = true;
        var failed = vote.SortBy(order);
        manager.Hud.FailApply = false;
        check("kattintható szavazás: ha a panel frissítése hibát dob, minden a régi sorrendben marad",
            !failed && manager.CurrentOptions.SequenceEqual(new[] { "am_water", "redline", Stay })
            && manager.Hud.HudOptions.SequenceEqual(manager.CurrentOptions), string.Join(", ", manager.CurrentOptions));

        // A panel listája eltér a szerverétől (pl. másik RockTheVote-változat): nem nyúl hozzá.
        manager.Hud.HudOptions.Reverse();
        check("kattintható szavazás: ha a panel sorai mások, mint a szavazóé, nem rendez",
            !vote.SortBy(order) && manager.CurrentOptions.SequenceEqual(new[] { "am_water", "redline", Stay }), "");

        manager.EndVote();
        check("kattintható szavazás: a szavazás vége után nem aktív, nem szavaz, és panel sincs", !vote.Active && vote.Panel == null, "");

        // WASD-menüs szavazás (a panel nem jött létre): a híd nem aktív, a számos szavazás a WASD-menüé.
        manager.StartVote(new[] { "am_water", "redline" }, isRtv: false, panorama: false);
        check("kattintható szavazás: WASD-menüs szavazásnál nem aktív", !vote.Active, "");

        var lines = PanoramaVoteRows.ChoiceLines(Enumerable.Range(1, 10).Select(i => $"p{i}").ToList(), 4, (n, o) => $"!{n} {o}");
        check("kattintható szavazás: a chat-lista soronként 4 pálya, folytatólagos számmal",
            lines.Count == 3 && lines[0] == "!1 p1   !2 p2   !3 p3   !4 p4" && lines[2] == "!9 p9   !10 p10", string.Join(" | ", lines));
        check("kattintható szavazás: üres listából nincs chat-sor", PanoramaVoteRows.ChoiceLines(new List<string>(), 4, (n, o) => o).Count == 0, "");
    }
}

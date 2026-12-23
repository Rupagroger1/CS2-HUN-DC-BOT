// A RockTheVote kattintható (panorámás) pályaszavazásának elérése a CS2HUN-ból (PanoramaVote.cs), reflexióval: a
// RockTheVote ehhez nem ad felületet. A nevek a RockTheVote 2.4.0-éi (visszafejtve; a telepítő ezt a változatot teszi fel):
//   EndMapVoteManager: _activeVoteUsesPanorama, _pluginState.EofVoteHappening, Timer, _currentVoteOptions, _playerVotes,
//                      _activeVoteIsRtv, _customHud, _localizer, MapVoted(játékos, pálya, isRtv, allowRevote)
//   CustomHud:         ClickVotingActive, IsActive, _options, ApplyGlobalContent(cím) (a panel sorainak szövege),
//                      _hud (a panel entitása), _timerText (a hátralévő másodperc)
// Ha egy név hiányzik (másik RockTheVote-változat), a híd nem jön létre, és minden a RockTheVote saját útján megy.
// A CounterStrikeSharp-tól független, hogy kamu szavazóval kipróbálható legyen (scripts/arena-core-test).
using System.Collections;
using System.Reflection;

namespace CS2HUN;

internal enum PanoramaVoteResult
{
    Voted,
    AlreadySame,
    Locked,
    OutOfRange,
    Failed,
}

internal sealed class RtvPanoramaVote
{
    private const BindingFlags Members = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;

    private readonly object _manager;
    private readonly FieldInfo _usesPanorama;
    private readonly FieldInfo _pluginState;
    private readonly PropertyInfo _eofVote;
    private readonly FieldInfo _timer;
    private readonly FieldInfo _options;
    private readonly FieldInfo _playerVotes;
    private readonly FieldInfo _isRtv;
    private readonly FieldInfo _customHud;
    private readonly PropertyInfo _clickVoting;
    private readonly MethodInfo _mapVoted;
    // A sorrendezéshez (nélküle is szavaz a híd).
    private readonly FieldInfo? _hudOptions;
    private readonly MethodInfo? _hudApply;
    private readonly FieldInfo? _localizer;
    private readonly MethodInfo? _localize;
    // Az élő panelhez (szavazatsávok, óra; nélküle a RockTheVote saját kiírása látszik).
    private readonly FieldInfo? _hudEntity;
    private readonly FieldInfo? _hudTimer;
    private readonly PropertyInfo? _hudActive;

    private RtvPanoramaVote(object manager, FieldInfo usesPanorama, FieldInfo pluginState, PropertyInfo eofVote, FieldInfo timer,
        FieldInfo options, FieldInfo playerVotes, FieldInfo isRtv, FieldInfo customHud, PropertyInfo clickVoting, MethodInfo mapVoted)
    {
        _manager = manager;
        _usesPanorama = usesPanorama;
        _pluginState = pluginState;
        _eofVote = eofVote;
        _timer = timer;
        _options = options;
        _playerVotes = playerVotes;
        _isRtv = isRtv;
        _customHud = customHud;
        _clickVoting = clickVoting;
        _mapVoted = mapVoted;
        var hudType = customHud.FieldType;
        _hudOptions = hudType.GetField("_options", Members);
        _hudApply = hudType.GetMethod("ApplyGlobalContent", Members, null, new[] { typeof(string) }, null);
        _localizer = manager.GetType().GetField("_localizer", Members);
        _localize = _localizer?.FieldType.GetMethod("Localize", Members, null, new[] { typeof(string), typeof(object[]) }, null);
        _hudEntity = hudType.GetField("_hud", Members);
        _hudTimer = hudType.GetField("_timerText", Members);
        _hudActive = hudType.GetProperty("IsActive", Members);
    }

    public bool CanSort => _hudOptions != null && _hudApply != null && _localize != null;

    // A RockTheVote EndMapVoteManager-éből; null, ha valamelyik név nincs meg.
    public static RtvPanoramaVote? Create(object manager)
    {
        var type = manager.GetType();
        var usesPanorama = type.GetField("_activeVoteUsesPanorama", Members);
        var pluginState = type.GetField("_pluginState", Members);
        var eofVote = pluginState?.FieldType.GetProperty("EofVoteHappening", Members);
        var timer = type.GetField("Timer", Members);
        var options = type.GetField("_currentVoteOptions", Members);
        var playerVotes = type.GetField("_playerVotes", Members);
        var isRtv = type.GetField("_activeVoteIsRtv", Members);
        var customHud = type.GetField("_customHud", Members);
        var clickVoting = customHud?.FieldType.GetProperty("ClickVotingActive", Members);
        var mapVoted = type.GetMethods(Members).FirstOrDefault(method => method.Name == "MapVoted" && method.GetParameters() is var p
            && p.Length == 4 && p[1].ParameterType == typeof(string) && p[2].ParameterType == typeof(bool) && p[3].ParameterType == typeof(bool));
        if (usesPanorama?.FieldType != typeof(bool) || pluginState == null || eofVote?.PropertyType != typeof(bool) || timer == null
            || options == null || !typeof(IList<string>).IsAssignableFrom(options.FieldType)
            || playerVotes == null || !typeof(IDictionary).IsAssignableFrom(playerVotes.FieldType)
            || isRtv?.FieldType != typeof(bool) || customHud == null || clickVoting?.PropertyType != typeof(bool) || mapVoted == null)
            return null;
        return new RtvPanoramaVote(manager, usesPanorama, pluginState, eofVote!, timer, options, playerVotes, isRtv, customHud, clickVoting!, mapVoted);
    }

    // Fut-e most kattintható szavazás (a panel kint van, és a RockTheVote a kattintást várja).
    public bool Active
    {
        get
        {
            if (_usesPanorama.GetValue(_manager) is not true || _timer.GetValue(_manager) == null) return false;
            if (_pluginState.GetValue(_manager) is not { } state || _eofVote.GetValue(state) is not true) return false;
            return _customHud.GetValue(_manager) is { } hud && _clickVoting.GetValue(hud) is true;
        }
    }

    // A panel sorai (1-től számozva, ahogy a játékos látja: „1. redline”).
    public IReadOnlyList<string> Options => OptionList()?.ToList() ?? new List<string>();

    public int VoteCount => (_playerVotes.GetValue(_manager) as IDictionary)?.Count ?? 0;

    public string? VoteOf(int slot) =>
        _playerVotes.GetValue(_manager) is IDictionary votes && votes.Contains(slot) ? votes[slot] as string : null;

    // A panel entitása, amíg kint van (a szavazás alatt, és utána az eredménnyel még pár másodpercig); null: nincs, vagy ez a
    // RockTheVote-változat nem adja.
    public object? Panel => _customHud.GetValue(_manager) is { } hud && _hudActive?.GetValue(hud) is true ? _hudEntity?.GetValue(hud) : null;

    // A hátralévő másodperc, ahogy a panelen áll; null: nem olvasható.
    public int? SecondsLeft => _customHud.GetValue(_manager) is { } hud && int.TryParse(_hudTimer?.GetValue(hud) as string, out var left) ? left : null;

    // Hány szavazat van az egyes sorokon.
    public IReadOnlyList<int> CountsOf(IReadOnlyList<string> options)
    {
        var votes = (_playerVotes.GetValue(_manager) as IDictionary)?.Values.OfType<string>().ToList() ?? new List<string>();
        return options.Select(option => votes.Count(vote => vote == option)).ToList();
    }

    // Akik már szavaztak (helyek).
    public IReadOnlyList<int> VotedSlots => (_playerVotes.GetValue(_manager) as IDictionary)?.Keys.OfType<int>().ToList() ?? new List<int>();

    // A number. sorra szavaz a játékos (a RockTheVote saját MapVoted-jával, mint egy kattintás). Az option a szavazat
    // pályája; Locked esetén a korábbi szavazaté (a RockTheVote nem engedi az újraszavazást).
    public PanoramaVoteResult Vote(object player, int slot, int number, out string option)
    {
        option = "";
        var options = OptionList();
        if (options == null || number < 1 || number > options.Count) return PanoramaVoteResult.OutOfRange;
        option = options[number - 1];
        var before = VoteOf(slot);
        if (before == option) return PanoramaVoteResult.AlreadySame;
        try
        {
            _mapVoted.Invoke(_manager, new object?[] { player, option, _isRtv.GetValue(_manager) ?? false, true });
        }
        catch (Exception)
        {
            return PanoramaVoteResult.Failed;
        }
        var after = VoteOf(slot);
        if (after == option) return PanoramaVoteResult.Voted;
        if (before != null && after == before)
        {
            option = before;
            return PanoramaVoteResult.Locked;
        }
        return PanoramaVoteResult.Failed;
    }

    // A panel sorai a pályalista sorrendjébe (a RockTheVote véletlenszerűen keveri). Csak amíg senki nem szavazott, és a
    // szerver listája meg a panelé egyezik; a szöveg a RockTheVote saját rajzolójával frissül. Hiba esetén visszaáll.
    public bool SortBy(IReadOnlyList<string> order)
    {
        if (!CanSort || VoteCount > 0) return false;
        var options = OptionList();
        var hud = _customHud.GetValue(_manager);
        if (options == null || hud == null || _hudOptions!.GetValue(hud) is not IList<string> hudOptions) return false;
        if (!hudOptions.SequenceEqual(options)) return false;
        var sorted = PanoramaVoteRows.Sort(options.ToList(), order);
        if (sorted.SequenceEqual(options)) return false;
        if (_localizer!.GetValue(_manager) is not { } localizer
            || _localize!.Invoke(localizer, new object[] { "emv.hud.menu-title", Array.Empty<object>() }) is not string title)
            return false;
        var original = options.ToList();
        Replace(options, sorted);
        Replace(hudOptions, sorted);
        try
        {
            _hudApply!.Invoke(hud, new object[] { title });
            return true;
        }
        catch (Exception)
        {
            Replace(options, original);
            Replace(hudOptions, original);
            try
            {
                _hudApply!.Invoke(hud, new object[] { title });
            }
            catch (Exception)
            {
                // A panel a régi sorrendet mutatta; a listák a régiek, így a kattintás a kiírt pályára megy.
            }
            return false;
        }
    }

    private IList<string>? OptionList() => _options.GetValue(_manager) as IList<string>;

    private static void Replace(IList<string> list, IReadOnlyList<string> items)
    {
        list.Clear();
        foreach (var item in items) list.Add(item);
    }
}

internal static class PanoramaVoteRows
{
    // A pályalista sorrendje (kis- és nagybetű mindegy); a listában nem szereplő sor (a „Maradjon”) a végére, a sorrendjük
    // marad.
    public static List<string> Sort(IReadOnlyList<string> options, IReadOnlyList<string> order)
    {
        int Rank(string option)
        {
            for (var i = 0; i < order.Count; i++)
                if (string.Equals(order[i], option, StringComparison.OrdinalIgnoreCase)) return i;
            return int.MaxValue;
        }
        return options.Select((option, index) => (option, index)).OrderBy(x => Rank(x.option)).ThenBy(x => x.index)
            .Select(x => x.option).ToList();
    }

    // A választható sorok a chatbe, soronként perLine darab („!1 redline   !2 aim_map …”), azoknak, akiknél a panel nem
    // jelent meg.
    public static List<string> ChoiceLines(IReadOnlyList<string> options, int perLine, Func<int, string, string> item)
    {
        var lines = new List<string>();
        for (var start = 0; start < options.Count; start += perLine)
            lines.Add(string.Join("   ", options.Skip(start).Take(perLine).Select((option, i) => item(start + i + 1, option))));
        return lines;
    }
}

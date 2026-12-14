// A RockTheVote pályaszavazásának állapota a CS2HUN-ból (Arena/InstantArena.cs, CheckMapTime), reflexióval: a RockTheVote
// ehhez nem ad felületet. A nevek a RockTheVote 2.4.0-éi (visszafejtve; a telepítő ezt a változatot teszi fel):
//   EndMapVoteManager: _pluginState.EofVoteHappening (fut-e a pályaszavazás, !rtv-vel vagy a pálya idejének végén),
//                      VotedPlayers (akik már szavaztak, slot szerint), _playerVotes (slot → pálya),
//                      _changeMapManager.NextMap (a nyertes pálya a pályaváltásig; a „Maradjon” nyerésekor üres),
//                      StartVote(isRtv) (a pálya végi szavazás indítása, ha a RockTheVote maga nem indítja; nélküle is megy),
//                      _pluginState.MapChangeScheduled / RtvVoteHappening / ExtendTimeVoteHappening (csak a naplóhoz)
// Ha egy név hiányzik (másik RockTheVote-változat), az állapot nem jön létre, és az aréna a régi módon csak a pálya idejének
// végén áll meg. A CounterStrikeSharp-tól független, hogy kamu szavazóval kipróbálható legyen (scripts/arena-core-test).
using System.Collections;
using System.Reflection;

namespace CS2HUN;

internal sealed class RtvVoteState
{
    private const BindingFlags Members = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;

    private readonly object _manager;
    private readonly FieldInfo _pluginState;
    private readonly PropertyInfo _eofVote;
    private readonly PropertyInfo _votedPlayers;
    private readonly FieldInfo _playerVotes;
    private readonly FieldInfo _changeMapManager;
    private readonly PropertyInfo _nextMap;
    private readonly MethodInfo? _startVote;

    private RtvVoteState(object manager, FieldInfo pluginState, PropertyInfo eofVote, PropertyInfo votedPlayers, FieldInfo playerVotes,
        FieldInfo changeMapManager, PropertyInfo nextMap)
    {
        _manager = manager;
        _pluginState = pluginState;
        _eofVote = eofVote;
        _votedPlayers = votedPlayers;
        _playerVotes = playerVotes;
        _changeMapManager = changeMapManager;
        _nextMap = nextMap;
        _startVote = manager.GetType().GetMethod("StartVote", Members, null, new[] { typeof(bool) }, null);
    }

    // A RockTheVote EndMapVoteManager-éből; null, ha valamelyik név nincs meg.
    public static RtvVoteState? Create(object manager)
    {
        var type = manager.GetType();
        var pluginState = type.GetField("_pluginState", Members);
        var eofVote = pluginState?.FieldType.GetProperty("EofVoteHappening", Members);
        var votedPlayers = type.GetProperty("VotedPlayers", Members);
        var playerVotes = type.GetField("_playerVotes", Members);
        var changeMapManager = type.GetField("_changeMapManager", Members);
        var nextMap = changeMapManager?.FieldType.GetProperty("NextMap", Members);
        if (pluginState == null || eofVote?.PropertyType != typeof(bool)
            || votedPlayers == null || !typeof(IEnumerable<int>).IsAssignableFrom(votedPlayers.PropertyType)
            || playerVotes == null || !typeof(IDictionary).IsAssignableFrom(playerVotes.FieldType)
            || changeMapManager == null || nextMap?.PropertyType != typeof(string))
            return null;
        return new RtvVoteState(manager, pluginState, eofVote!, votedPlayers, playerVotes, changeMapManager, nextMap!);
    }

    // Fut-e most pályaszavazás (a menü vagy a panel kint van).
    public bool Voting => _pluginState.GetValue(_manager) is { } state && _eofVote.GetValue(state) is true;

    // Akik a mostani (vagy az utolsó) szavazásban már szavaztak. A RockTheVote csak a következő szavazás elején üríti.
    public IReadOnlyList<int> VotedSlots => (_votedPlayers.GetValue(_manager) as IEnumerable<int>)?.ToList() ?? new List<int>();

    public string? VoteOf(int slot) =>
        _playerVotes.GetValue(_manager) is IDictionary votes && votes.Contains(slot) ? votes[slot] as string : null;

    // A nyertes pálya, amíg a pályaváltás meg nem történt (a RockTheVote az új pálya indulásakor üríti); null: nincs
    // kijelölt következő pálya (pl. a „Maradjon ez a pálya” nyert).
    public string? NextMap => _changeMapManager.GetValue(_manager) is { } changer ? _nextMap.GetValue(changer) as string : null;

    public bool CanStart => _startVote != null;

    // A pálya végi szavazás indítása a RockTheVote saját StartVote-jával (ahogy az ő időzítője tenné; 2026-12-14: a pálya
    // ideje lejárt, és a RockTheVote órákon át nem indította el). Igaz, ha utána fut a szavazás.
    public bool StartEndOfMapVote()
    {
        if (_startVote == null) return false;
        _startVote.Invoke(_manager, new object[] { false });
        return Voting;
    }

    // A RockTheVote állapotjelzői a naplóhoz (amelyik nincs meg, az kimarad).
    public string Describe()
    {
        var state = _pluginState.GetValue(_manager);
        if (state == null) return "nincs állapot";
        var parts = new List<string>();
        foreach (var name in new[] { "EofVoteHappening", "MapChangeScheduled", "RtvVoteHappening", "ExtendTimeVoteHappening", "MapExtensionCount" })
        {
            if (state.GetType().GetProperty(name, Members) is { } property) parts.Add($"{name}={property.GetValue(state)}");
        }
        parts.Add($"NextMap={NextMap ?? "-"}");
        return string.Join(", ", parts);
    }
}

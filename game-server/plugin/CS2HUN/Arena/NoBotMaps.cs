// Saját aréna: egyedül lévő játékosnál pályaváltás, ha a pályán nem tud bot belépni (BotMaps.cs; a tulajdonos döntése,
// 2026-11-10: „automatikus pályaváltás”).
//
// - Ha bot kellene, de a bot_quota és a bot_add_t után sem jön (BotFiller.cs, kb. 1 perc), vagy a pályáról már tudjuk,
//   hogy nem jön (bot-maps.json), és egyetlen ember van a szerveren: a chatben szól, és Arena.NoBotSwitchSeconds (10) mp
//   múlva egy olyan pályára vált a szavazás listájából, ahol már volt bot (ha még nincs ilyen, bármelyik nem rossz pályára).
// - Ha közben más is belép, vagy mégis jön a bot, a váltás elmarad. Két vagy több játékosnál ezek a pályák is maradnak.
// - A megjegyzett pályák: plugins/CS2HUN/bot-maps.json (jó és rossz pályák; ha egy rossz pályán később mégis jön bot, jó lesz).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Timers;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private BotMaps _botMaps = new();
    private bool _botSeenThisMap;
    private bool _noBotTold;
    private long _noBotCheckAt = -1;
    private bool _noBotSwitching;
    // Az utolsó automatikus váltás célja a szavazás listájának nevével (ha a pálya játékbeli neve más, azt is megjegyezzük,
    // hogy ne vigyen vissza ugyanoda), és az ideje (két váltás között legalább 2 perc).
    private string? _lastSwitchTarget;
    private long _lastSwitchAt = -1;
    private const long SwitchCooldownMs = 120_000;

    private string BotMapsPath => Path.Combine(ModuleDirectory, "bot-maps.json");

    // Ahol biztosan nem jön bot (2026-11-10, a tulajdonos konzolnaplója: a bot_quota és nyolc próba után sem): ha még nincs
    // mentett fájl, ezzel indul, hogy az első alkalommal se kelljen kivárni a próbákat.
    private static readonly string[] KnownNoBotMaps = { "am_anubis_p" };

    private void LoadBotMaps()
    {
        try
        {
            if (File.Exists(BotMapsPath)) _botMaps = BotMaps.FromJson(File.ReadAllText(BotMapsPath));
            else foreach (var map in KnownNoBotMaps) _botMaps.MarkBad(map);
        }
        catch (Exception)
        {
            _botMaps = new BotMaps();
        }
    }

    private void SaveBotMaps()
    {
        try
        {
            var temp = BotMapsPath + ".tmp";
            File.WriteAllText(temp, _botMaps.ToJson());
            File.Move(temp, BotMapsPath, overwrite: true);
        }
        catch (Exception)
        {
            Logger.LogWarning("CS2HUN: aréna: a bot-maps.json nem írható (a következő változásnál újrapróbálja).");
        }
    }

    private void ResetNoBotMap()
    {
        _botSeenThisMap = false;
        _noBotTold = false;
        _noBotCheckAt = -1;
        _noBotSwitching = false;
    }

    // FillBot után, negyedmásodpercenként: a pálya megjegyzése, és ha kell, a pályaváltás előkészítése.
    private void WatchNoBotMap(int humansInTeams, int bots, int wanted, BotAction action, long now)
    {
        var map = Server.MapName;
        if (bots > 0)
        {
            _noBotCheckAt = -1;
            if (!_botSeenThisMap)
            {
                _botSeenThisMap = true;
                var changed = _botMaps.MarkGood(map);
                if (_lastSwitchTarget != null) changed |= _botMaps.MarkGood(_lastSwitchTarget);
                _lastSwitchTarget = null;
                if (changed) SaveBotMaps();
            }
            return;
        }
        if (wanted == 0)
        {
            _noBotCheckAt = -1;
            return;
        }
        // A bot_add_t (3. próba) után még 10 mp a botnak; ismert rossz pályán 5 mp után.
        if (action == BotAction.AddBot && _noBotCheckAt < 0) _noBotCheckAt = now + 10_000;
        if (_botMaps.IsBad(map) && _noBotCheckAt < 0 && !_noBotSwitching) _noBotCheckAt = now + 5_000;
        if (_noBotCheckAt < 0 || now < _noBotCheckAt) return;
        _noBotCheckAt = -1;
        var marked = _botMaps.MarkBad(map);
        if (_lastSwitchTarget != null) marked |= _botMaps.MarkBad(_lastSwitchTarget);
        _lastSwitchTarget = null;
        if (marked)
        {
            SaveBotMaps();
            Logger.LogWarning("CS2HUN: aréna: a(z) {Map} pályán nem tud bot belépni (megjegyezve).", map);
        }
        var alone = humansInTeams == 1 && HumanPlayers().Count() == 1;
        var cooled = _lastSwitchAt < 0 || now - _lastSwitchAt >= SwitchCooldownMs;
        if (alone && cooled && Config.Arena.NoBotSwitchSeconds > 0 && !_noBotSwitching && SwitchFromNoBotMap())
        {
            return;
        }
        if (_noBotTold) return;
        _noBotTold = true;
        // Nem egyedül (pl. hárman vannak) vagy nincs hová váltani: a várakozó megtudja, és rtv-vel válthat.
        foreach (var waiting in ArenaPlayers().Where(p => !p.IsBot && _matchmaker.Contains(ArenaId(p))))
        {
            waiting.PrintToChat(Msg("cs2hun.arena_no_bot"));
        }
    }

    private bool SwitchFromNoBotMap()
    {
        var current = Server.MapName;
        var target = _botMaps.PickTarget(VoteMaps(), current, Random.Shared);
        if (target == null)
        {
            Logger.LogWarning("CS2HUN: aréna: a(z) {Map} pályán nincs bot, de nincs hová váltani (a szavazás listája üres vagy minden pálya rossz).", current);
            return false;
        }
        _noBotSwitching = true;
        var seconds = Config.Arena.NoBotSwitchSeconds;
        Logger.LogInformation("CS2HUN: aréna: egy játékos, a(z) {Map} pályán nincs bot: {Seconds} mp múlva pályaváltás ({Target}).", current, seconds, target.Name);
        foreach (var player in HumanPlayers()) player.PrintToChat(Msg("cs2hun.arena_no_bot_switch", target.Name, seconds));
        AddTimer(seconds, () => ArenaSafely(() =>
        {
            _noBotSwitching = false;
            var bots = Utilities.GetPlayers().Count(p => p is { IsValid: true, IsBot: true, IsHLTV: false });
            if (Server.MapName != current || HumanPlayers().Count() != 1 || bots > 0)
            {
                Logger.LogInformation("CS2HUN: aréna: a pályaváltás elmarad (már nem egyedül van fent, vagy jött bot).");
                foreach (var player in HumanPlayers()) player.PrintToChat(Msg("cs2hun.arena_no_bot_switch_cancel"));
                return;
            }
            Logger.LogInformation("CS2HUN: aréna: pályaváltás bot nélküli pályáról: {Map} → {Target} ({Id}).", current, target.Name, target.Id);
            _lastSwitchTarget = target.Name;
            _lastSwitchAt = NowMs;
            Server.ExecuteCommand($"host_workshop_map {target.Id}");
        }), TimerFlags.STOP_ON_MAPCHANGE);
        return true;
    }

    // A pályaszavazás listája (a telepítő írja a Workshop-gyűjteményből): a RockTheVote mappájában.
    private List<VoteMap> VoteMaps()
    {
        foreach (var path in new[]
        {
            Path.Combine(ModuleDirectory, "..", "RockTheVote", "maplist.txt"),
            Path.Combine(ModuleDirectory, "..", "..", "configs", "plugins", "RockTheVote", "maplist.txt"),
        })
        {
            try
            {
                if (File.Exists(path) && BotMaps.ParseMapList(File.ReadAllText(path)) is { Count: > 0 } maps) return maps;
            }
            catch (Exception)
            {
                // A következő helyen.
            }
        }
        return new List<VoteMap>();
    }
}

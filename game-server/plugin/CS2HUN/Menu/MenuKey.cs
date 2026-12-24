// Az I billentyű: megnyitja és bezárja a menüt.
//
// A CS2-ben az I gyárilag a „show_loadout_toggle” parancs: a játékos gépén átkapcsol egy kijelzési beállítást (a jobb alsó
// felszereléslistát), más szerepe a játékban nincs. A szerver a billentyűt nem látja, de megkérdezheti a beállítás értékét,
// és ha megváltozott, a játékos lenyomta (ClientReplies.cs, MenuKeyWatch.cs). A menü bezárása után a beállítás visszaáll a
// játékos eredeti értékére.
//
// Nem kell hozzá semmit beállítani; aki az I-t másra tette át, annál a !menu marad. Ha egy CS2-frissítés után a motor
// megváltozott, vagy a szerver legutóbb ennek indításakor állt le (őrfájl, mint a ServerWebsite.cs-ben), csak ez kapcsol ki.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Memory;
using CounterStrikeSharp.API.Modules.UserMessages;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Menu;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const string MenuKeyCvar = "cl_showloadout";
    private const string MenuKeyCommand = "show_loadout_toggle";
    // svc_GetCvarValue: a szerver kérdése egy beállítás értékére.
    private const int GetCvarValueMessage = 58;
    private const int MenuKeyGuardVersion = 1;
    // Ennyi ideig marad kint az őrfájl az első kérdés után.
    private const float MenuKeyGuardSeconds = 10f;
    // Ennyi időnként nézi végig, kit kell megkérdezni (nem minden képkockában).
    private const long MenuKeyRoundMs = 30;

    private ClientReplies? _menuKeyReplies;
    private readonly Dictionary<ulong, MenuKeyWatch> _menuKeys = new();
    private bool _menuKeyAsked;
    private long _menuKeyRoundAt = long.MinValue / 2;
    private string _menuKeyReported = "";

    private string MenuKeyGuardPath => Path.Combine(ModuleDirectory, $"menu-key-v{MenuKeyGuardVersion}.guard");

    private bool MenuKeyWorks(ulong id) => _menuKeyReplies != null && _menuKeys.TryGetValue(id, out var watch) && watch.Answered;

    private void LoadMenuKey()
    {
        if (File.Exists(MenuKeyGuardPath))
        {
            Logger.LogWarning("CS2HUN: I billentyű: kikapcsolva, mert legutóbb az indításakor állt le a szerver ({File}); a !menu működik.", Path.GetFileName(MenuKeyGuardPath));
            return;
        }
        var reason = "";
        try
        {
            File.WriteAllText(MenuKeyGuardPath, DateTime.UtcNow.ToString("O"));
            var table = NativeAPI.FindVirtualTable(Addresses.EnginePath, "CServerSideClient");
            (_menuKeyReplies, reason) = table == nint.Zero ? (null, "a motor kliensosztálya nem található") : ClientReplies.Attach(table);
        }
        catch (Exception error)
        {
            reason = LogSafe(error.Message);
        }
        DropMenuKeyGuard();
        if (_menuKeyReplies == null)
        {
            Logger.LogWarning("CS2HUN: I billentyű: ezen a CS2-verzión nem használható ({Reason}); a !menu működik.", LogSafe(reason));
            return;
        }
        Logger.LogInformation("CS2HUN: I billentyű: bekapcsolva (a válaszok helye: {Slot}).", _menuKeyReplies.Slot);
        RegisterListener<Listeners.OnTick>(() => ArenaSafely(MenuKeyTick));
        RegisterListener<Listeners.OnMapStart>(_ =>
        {
            foreach (var watch in _menuKeys.Values) watch.Reset();
        });
    }

    private void UnloadMenuKey()
    {
        _menuKeyReplies?.Dispose();
        _menuKeyReplies = null;
        DropMenuKeyGuard();
    }

    private void DropMenuKeyGuard()
    {
        try
        {
            File.Delete(MenuKeyGuardPath);
        }
        catch (Exception)
        {
            // Legrosszabb esetben a következő indításkor az I kikapcsolva marad.
        }
    }

    private void MenuKeyTick()
    {
        if (_menuKeyReplies is not { } replies) return;
        var now = NowMs;
        while (replies.TryTake(out var reply))
        {
            if (reply.Name != MenuKeyCvar || reply.Status != 0) continue;
            foreach (var (id, watch) in _menuKeys)
            {
                if (!watch.Reply(reply.Cookie, reply.Value, now)) continue;
                if (HumanPlayers().FirstOrDefault(p => p.SteamID == id) is { } player && ArenaOn) ToggleMenu(player);
                break;
            }
        }
        if (!MapReady || now - _menuKeyRoundAt < MenuKeyRoundMs) return;
        _menuKeyRoundAt = now;
        foreach (var player in HumanPlayers())
        {
            if (player is not { IsValid: true, IsHLTV: false, Connected: PlayerConnectedState.Connected } || !IsHumanId(player.SteamID)) continue;
            var id = player.SteamID;
            if (!_menuKeys.TryGetValue(id, out var watch)) watch = _menuKeys[id] = new MenuKeyWatch();
            if (KnownSeat(player)?.Menu == null && watch.Restore(now)) player.ExecuteClientCommand(MenuKeyCommand);
            if (watch.Due(now)) AskMenuKey(player, watch, now);
            if (_menuKeyReplies == null) return;
        }
    }

    private void AskMenuKey(CCSPlayerController player, MenuKeyWatch watch, long now)
    {
        if (!_menuKeyAsked)
        {
            // Az első kérdés és az első válasz ideje: ha a szerver ebbe állna bele, a következő indításkor kimarad.
            _menuKeyAsked = true;
            File.WriteAllText(MenuKeyGuardPath, DateTime.UtcNow.ToString("O"));
            After(MenuKeyGuardSeconds, DropMenuKeyGuard);
        }
        var cookie = Random.Shared.Next(1, int.MaxValue);
        using var question = UserMessage.FromId(GetCvarValueMessage);
        if (!$"{question.Name} {question.Type}".Contains("GetCvarValue", StringComparison.OrdinalIgnoreCase))
        {
            // Egy CS2-frissítés átszámozta az üzeneteket: másfélét nem küldünk.
            Logger.LogWarning("CS2HUN: I billentyű: kikapcsolva, mert az {Id}. üzenet most más ({Name}); a !menu működik.", GetCvarValueMessage, question.Name);
            UnloadMenuKey();
            return;
        }
        question.SetInt("cookie", cookie);
        question.SetString("cvar_name", MenuKeyCvar);
        question.Send(new RecipientFilter(player));
        watch.Asked(cookie, now);
    }

    private void ForgetMenuKey(ulong id) => _menuKeys.Remove(id);

    // Percenként, ha változott (ReportHud).
    private void ReportMenuKey()
    {
        if (_menuKeyReplies == null) return;
        var line = $"{_menuKeys.Count} játékosnál figyelve, {_menuKeys.Values.Count(w => w.Answered)} gépe válaszol";
        if (line == _menuKeyReported || _menuKeys.Count == 0) return;
        _menuKeyReported = line;
        Logger.LogInformation("CS2HUN: I billentyű: {Line}.", line);
    }
}

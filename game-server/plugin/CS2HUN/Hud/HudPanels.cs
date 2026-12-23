// Az új középső panelek (HUD) a játékban: a CS2 saját paneljével (custom_hud_layout; elrendezés és stílus:
// workshop/cs2hun_vote/panorama/…/cs2hun_hud, tartalom: HudViews.cs, HudMenu.cs). Leírás: docs/kozepso-panelek.md.
//
// Tartalék: a régi középső doboz (CenterShow.cs, WASD-menük) változatlanul megmarad, és az jelenik meg, ha
//   - a szerver letöltött Workshop-csomagjában még nincs benne az új panel (a játékos ilyenkor nem látna semmit), vagy
//   - a mód „ki”, vagy „proba”, és a játékos nem root admin, vagy
//   - a panel hívása hibázik (pl. egy CS2-frissítés után): a pálya végéig a régi megy, a következő pályán újra próbáljuk.
// A mód: !panelek be | ki | proba (root admin; hud-mode.json, telepítéskor megmarad). Alapból „proba”: a panel képe csak a
// játékban látszik igazán, ezért előbb a tulajdonos nézi meg (!kartyak, !menu), és utána kapcsolja be mindenkinek.
//
// Egyetlen entitás van, játékosonként más tartalommal. A kör újraindítása törli, ilyenkor újra létrejön, és mindenki megkapja
// a mostani állapotát (HudState.cs). A pálya első köre előtt nem szabad létrehozni.
using System.Text.Json;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Extensions;
using CounterStrikeSharp.API.Modules.Timers;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Hud;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const string HudTargetName = "cs2hun_hud";

    // Egy kint lévő panel: meddig (UntilMs), és milyen feltétellel (Valid) marad.
    private sealed record HudShow(long UntilMs, Func<bool>? Valid);

    // Aki egy helyen ül: a kint lévő paneljei és a menüje. Ami a kliensnél van (HudSlot), az a helyé, nem a játékosé.
    private sealed class HudSeat
    {
        public required ulong Owner { get; init; }
        public required HudSlot State { get; init; }
        public Dictionary<string, HudShow> Shows { get; } = new();
        public HudMenuState? Menu;
        // A párbaj (vagy a szavazás) után nyíló menü oldala.
        public (HudPage Page, int Defindex)? MenuLater;
        // A párbaj eredménye eddig van kint: az ellenfélkeresés megvárja (HudGame.cs).
        public long ResultUntilMs;
        // A legutóbbi párbaj pontja: a ranglépés panelje is kiírja.
        public (string Delta, int Elo, long AtMs)? LastPoints;
        // Eddig a születéskor is újraküldünk mindent (a belépő kliense a betöltése közben kapott állapotot felülírhatja).
        public required long FreshUntilMs { get; init; }
    }

    private readonly Dictionary<int, HudSlot> _hudSlots = new();
    private readonly Dictionary<int, HudSeat> _hudSeats = new();
    private CCSCustomHudLayout? _hud;
    private HudMode _hudMode = HudMode.Trial;
    // A csomagban benne van-e a panel (pályánként egyszer nézi meg); a panel ezen a pályán hibázott (HudSafely).
    private string _hudCheckedMap = "";
    private bool _hudInAddon;
    private bool _hudBroken;
    // Volt már kör a pályán (előtte entitást nem hozunk létre), és a kör kezdete után ettől az időtől lehet létrehozni.
    private bool _hudRoundSeen;
    private long _hudNotBefore;
    // A győzelmi sorozatok a bot hírfolyamából (DuelFeed.cs): az ellenfél kártyáján és a győzelem csempéjén.
    private readonly Dictionary<ulong, int> _hudStreaks = new();

    private string HudModePath => Path.Combine(ModuleDirectory, "hud-mode.json");

    private string HudLine(string key, params object[] args) => Localizer[key, args].Value;

    private void LoadHud(bool hotReload)
    {
        LoadHudMode();
        _hudRoundSeen = hotReload;
        RegisterListener<Listeners.OnMapStart>(_ => ForgetHudMap());
        RegisterListener<Listeners.OnMapEnd>(ForgetHudMap);
        RegisterListener<Listeners.OnCustomHudClicked>((player, layout, button) =>
        {
            if (player is not { IsValid: true, IsBot: false } || layout == null) return;
            var (slot, id, handle) = (player.Slot, ArenaId(player), layout.Handle);
            // A kattintás feldolgozása a következő képkockán (a hívás közben az entitás állapota nem módosítható biztonsággal).
            Server.NextFrame(() => ArenaSafely(() => HudClicked(slot, id, handle, button)));
        });
        RegisterEventHandler<EventPlayerSpawn>((@event, _) =>
        {
            if (@event.Userid is { IsValid: true, IsBot: false } player) ArenaSafely(() => HudSpawned(player));
            return HookResult.Continue;
        });
        RegisterEventHandler<EventPlayerConnectFull>((@event, _) =>
        {
            if (@event.Userid is not { IsValid: true, IsBot: false } player) return HookResult.Continue;
            foreach (var seconds in new[] { 1f, 4f }) AfterThisMap(seconds, () => ArenaSafely(() => HudResend(player)));
            return HookResult.Continue;
        });
        RegisterEventHandler<EventPlayerDisconnect>((@event, _) =>
        {
            if (@event.Userid is { IsValid: true, IsBot: false } player)
            {
                _hudSeats.Remove(player.Slot);
                var id = ArenaId(player);
                _hudStreaks.Remove(id);
                foreach (var key in _hudSkins.Keys.Where(k => k.Player == id).ToList()) _hudSkins.Remove(key);
            }
            return HookResult.Continue;
        });
        LoadHudMenu();
        AddTimer(0.1f, Measure("panelek", () => ArenaSafely(HudTick)), TimerFlags.REPEAT);
    }

    // Leállításkor az entitás a pályán maradna, és egy új példány mellett örökre kint lenne a képe.
    private void UnloadHud()
    {
        try
        {
            RemoveHudEntity();
        }
        catch (Exception)
        {
            // A pálya közben véget ért: az entitás vele együtt eltűnt.
        }
    }

    private void ForgetHudMap()
    {
        _hud = null;
        _hudBroken = false;
        _hudRoundSeen = false;
        _hudCheckedMap = "";
        _hudSeats.Clear();
        _hudSlots.Clear();
    }

    // --- Kinek az új, kinek a régi ------------------------------------------------------------------------------------
    // Az új panelt kapja-e a játékos. Ha igen, a régi doboz és a chat megfelelő sora elmarad.
    private bool HudFor(CCSPlayerController? player) =>
        player is { IsValid: true, IsBot: false, IsHLTV: false } && ArenaOn && !_hudBroken && HudInAddon()
        && HudRules.Shows(_hudMode, () => AdminManager.PlayerHasPermissions(player, "@css/root"));

    // Benne van-e a panel a szerver letöltött Workshop-csomagjában (ugyanazt kapják a játékosok is).
    private bool HudInAddon()
    {
        if (!MapReady) return false;
        if (_hudCheckedMap == Server.MapName) return _hudInAddon;
        _hudCheckedMap = Server.MapName;
        var missing = MissingFromAddon(HudIds.Compiled, out var searched);
        _hudInAddon = missing.Count == 0;
        if (_hudInAddon) Logger.LogInformation("CS2HUN: új középső panelek: a Workshop-csomagban megvannak (mód: {Mode}).", HudRules.NameOf(_hudMode));
        else Logger.LogInformation("CS2HUN: új középső panelek: a szerver Workshop-csomagjaiban ({Searched}) még nincs benne: {Missing}. Addig a régi középső doboz megy.",
            searched, string.Join(", ", missing));
        return _hudInAddon;
    }

    private void LoadHudMode()
    {
        try
        {
            if (File.Exists(HudModePath)) _hudMode = HudRules.Parse(JsonDocument.Parse(File.ReadAllText(HudModePath)).RootElement.GetProperty("mode").GetString()) ?? _hudMode;
        }
        catch (Exception)
        {
            Logger.LogWarning("CS2HUN: új középső panelek: a hud-mode.json nem olvasható; a mód: {Mode}.", HudRules.NameOf(_hudMode));
        }
    }

    [ConsoleCommand("css_panelek", "Az új középső panelek: !panelek be | ki | proba")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_AND_SERVER)]
    [RequiresPermissions("@css/root")]
    public void OnHudModeCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (HudRules.Parse(command.ArgCount > 1 ? command.GetArg(1) : null) is { } mode && mode != _hudMode)
        {
            _hudMode = mode;
            ArenaSafely(HideHudEverywhere);
            try
            {
                File.WriteAllText(HudModePath, JsonSerializer.Serialize(new { mode = HudRules.NameOf(mode) }));
            }
            catch (Exception)
            {
                Logger.LogWarning("CS2HUN: új középső panelek: a mód mentése nem sikerült; a szerver újraindulásáig marad: {Mode}.", HudRules.NameOf(mode));
            }
            Logger.LogInformation("CS2HUN: új középső panelek: a mód mostantól: {Mode}.", HudRules.NameOf(mode));
        }
        var state = !ArenaOn ? "cs2hun.hud_state_off_arena" : !HudInAddon() ? "cs2hun.hud_state_no_addon" : _hudBroken ? "cs2hun.hud_state_broken" : $"cs2hun.hud_state_{HudRules.NameOf(_hudMode)}";
        command.ReplyToCommand(Msg(state));
    }

    // A motor hívásai: ha bármelyik hibázik, a pálya végéig mindenkinél a régi középső doboz megy. Az aréna menetét (párosítás,
    // a párbaj vége) egy kijelzési hiba nem akaszthatja meg.
    private void HudSafely(Action action)
    {
        if (_hudBroken) return;
        try
        {
            action();
        }
        catch (Exception error)
        {
            _hudBroken = true;
            Logger.LogWarning("CS2HUN: új középső panelek: a panel ezen a pályán nem használható ({Kind}: {Text}); a régi középső doboz megy.",
                LogSafe(error.GetType().Name), LogSafe(error.Message));
            // Ami kint maradt, vagy a kattintásokat fogja, az is tűnjön el.
            Server.NextFrame(() => ArenaSafely(RemoveHudEntity));
        }
    }

    // --- Az entitás ---------------------------------------------------------------------------------------------------
    // Csak akkor jön létre, ha van, akinek kell.
    private void EnsureHud()
    {
        if (_hud is { IsValid: true } || _hudBroken || !_hudRoundSeen || NowMs < _hudNotBefore || _hudMode == HudMode.Off || !MapReady) return;
        if (!HumanPlayers().Any(HudFor)) return;
        HudSafely(CreateHud);
        if (_hud == null) return;
        foreach (var player in HumanPlayers()) HudResend(player);
    }

    private void CreateHud()
    {
        RemoveHudEntity();
        var hud = Utilities.CreateEntityByName<CCSCustomHudLayout>("custom_hud_layout");
        if (hud is not { IsValid: true }) throw new InvalidOperationException("a panel nem jött létre");
        using (var values = new CEntityKeyValues())
        {
            values.SetString("layout", HudIds.Layout);
            values.SetString("targetname", HudTargetName);
            hud.DispatchSpawn(values);
        }
        _hud = hud;
    }

    // A saját paneljeink a pályáról (a pályaszavazásé, a RockTheVote-é marad).
    private void RemoveHudEntity()
    {
        _hud = null;
        if (!MapReady) return;
        foreach (var old in Utilities.FindAllEntitiesByDesignerName<CCSCustomHudLayout>("custom_hud_layout").ToList())
        {
            if (!old.IsValid || old.Entity?.Name != HudTargetName) continue;
            try
            {
                foreach (var player in HumanPlayers()) old.SetInputCaptureEnabled(player, false);
            }
            catch (Exception)
            {
                // Az eltűnő panel a kattintásokat is elengedi.
            }
            old.AcceptInput("Kill");
        }
    }

    // Új kör (OnArenaRoundStart): a kör újraindítása a plugin entitásait törli; a pálya entitásai egy pillanat múlva készek
    // (utána a HudTick hozza létre).
    private void HudRoundStart()
    {
        _hudRoundSeen = true;
        _hud = null;
        // A saját játékoslista entitása is eltűnt (Tab/TabPanels.cs).
        _tab = null;
        _hudNotBefore = NowMs + 500;
    }

    // --- Küldés -------------------------------------------------------------------------------------------------------
    private HudSeat SeatOf(CCSPlayerController player)
    {
        var id = ArenaId(player);
        if (_hudSeats.TryGetValue(player.Slot, out var seat) && seat.Owner == id) return seat;
        // Új játékos ezen a helyen: az előző panelei ne maradjanak kint nála.
        if (_hudSlots.TryGetValue(player.Slot, out var state)) state.Forget();
        else _hudSlots[player.Slot] = state = new HudSlot();
        return _hudSeats[player.Slot] = new HudSeat { Owner = id, State = state, FreshUntilMs = NowMs + 30_000 };
    }

    // A játékos helye, ha már van (nem hoz létre újat).
    private HudSeat? KnownSeat(CCSPlayerController? player) =>
        player is { IsValid: true, IsBot: false } && _hudSeats.TryGetValue(player.Slot, out var seat) && seat.Owner == ArenaId(player) ? seat : null;

    private void SendHud(CCSPlayerController player, IReadOnlyList<HudOp> ops)
    {
        // Amíg nincs entitás (új kör eleje), az állapot megjegyzi, és az entitás létrejöttekor megy ki.
        if (ops.Count > 0) HudSafely(() =>
        {
            if (_hud is not { IsValid: true } hud || !player.IsValid) return;
            foreach (var op in ops)
            {
                if (op.Text != null) hud.SetDialogVariableStringForPlayer(player, op.Panel, op.Panel, op.Text);
                else hud.SetHasClassForPlayer(player, op.Panel, op.Class!, op.On);
            }
        });
    }

    // A kattintások a panelnek mennek-e (ilyenkor a játékosnak egérmutatója van, és nem mozog).
    private void CaptureHud(CCSPlayerController player, bool on) => HudSafely(() =>
    {
        if (_hud is { IsValid: true } hud && player.IsValid) hud.SetInputCaptureEnabled(player, on);
    });

    // Minden panel újra (belépés, születés, új entitás). Akinek a helyén még senki nem kapott panelt, és ő sem kap, annak
    // semmi: a stílus szerint minden panel rejtve indul.
    private void HudResend(CCSPlayerController player)
    {
        if (player is not { IsValid: true, IsBot: false } || _hudMode == HudMode.Off || _hud is not { IsValid: true }) return;
        if (!HudFor(player) && !_hudSlots.ContainsKey(player.Slot)) return;
        var seat = SeatOf(player);
        SendHud(player, seat.State.Everything());
        CaptureHud(player, seat.Menu != null);
    }

    private void HudSpawned(CCSPlayerController player)
    {
        if (!HudFor(player) || NowMs > SeatOf(player).FreshUntilMs) return;
        HudResend(player);
        AfterThisMap(2f, () => ArenaSafely(() => HudResend(player)));
    }

    // Egy panel megjelenítése seconds ideig, vagy amíg a feltétele igaz.
    private void ShowHud(CCSPlayerController player, string section, HudPart part, float seconds, Func<bool>? valid = null)
    {
        var seat = SeatOf(player);
        seat.Shows[section] = new HudShow(NowMs + (long)(seconds * 1000), valid);
        SendHud(player, seat.State.Show(section, part, visible: !HudCovered(player, seat, section)));
    }

    private void HideHud(CCSPlayerController player, params string[] sections)
    {
        if (KnownSeat(player) is not { } seat) return;
        foreach (var section in sections)
        {
            if (seat.Shows.Remove(section)) SendHud(player, seat.State.Hide(section));
        }
    }

    // A nyitott menü alatt a többi panel elbújik (az idejük közben is telik); a másik pluginok középső menüje csak a kihívás
    // helyét takarja.
    private bool HudCovered(CCSPlayerController player, HudSeat seat, string section) =>
        section != HudIds.Menu && (seat.Menu != null || (section == HudIds.Note && MenuOpen(player)));

    private void HideHudEverywhere()
    {
        foreach (var player in HumanPlayers())
        {
            CloseHudMenu(player);
            HideHud(player, HudIds.Sections);
        }
    }

    // Tizedmásodpercenként: a lejárt panelek elrejtése, a várakozó menü megnyitása.
    private void HudTick()
    {
        if (!MapReady || _hudMode == HudMode.Off) return;
        if (_hud is not { IsValid: true }) EnsureHud();
        if (_hudSeats.Count == 0) return;
        var now = NowMs;
        foreach (var (slot, seat) in _hudSeats.ToList())
        {
            var player = Utilities.GetPlayerFromSlot(slot);
            if (player is not { IsValid: true, IsBot: false } || ArenaId(player) != seat.Owner)
            {
                _hudSeats.Remove(slot);
                continue;
            }
            foreach (var (section, show) in seat.Shows.ToList())
            {
                if (now >= show.UntilMs || show.Valid?.Invoke() == false) HideHud(player, section);
                else if (HudCovered(player, seat, section) == seat.State.IsShown(section))
                    SendHud(player, seat.State.IsShown(section) ? seat.State.Hide(section) : seat.State.Reveal(section));
            }
            HudMenuTick(player, seat, now);
        }
    }
}

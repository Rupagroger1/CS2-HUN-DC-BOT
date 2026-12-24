// Az új középső panelek (HUD) a játékban: a CS2 saját paneljével (custom_hud_layout; elrendezés és stílus:
// workshop/cs2hun_vote/panorama/…/cs2hun_hud, tartalom: HudViews.cs, HudMenu.cs). Leírás: docs/kozepso-panelek.md.
//
// Mindenkinél, minden pályán, magától megy: nincs hozzá parancs és mód (2026-12-24, a tulajdonos: „alapértelmezetten,
// automatikusan aktívak”; addig a !panelek be | ki | proba kapcsolta).
//
// Tartalék: a régi középső doboz (CenterShow.cs, WASD-menük) változatlanul megmarad, és az jelenik meg, ha
//   - a szerver letöltött Workshop-csomagjában nincs benne az új panel (a játékos ilyenkor nem látna semmit), vagy
//   - a panel hívása ismételten hibázik (pl. egy CS2-frissítés után): a pálya végéig a régi megy, a következőn újra próbáljuk.
//
// Egyetlen entitás van, játékosonként más tartalommal. A kör újraindítása törli, ilyenkor újra létrejön, és mindenki megkapja
// a mostani állapotát (HudState.cs). Hogy mikor jöhet létre: HudGate.cs.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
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
        // A belépési választó, amíg kint van (HudEntryPanel.cs).
        public HudEntryState? Entry;
        // Kattintható felület van nála nyitva: a kattintások a panelnek mennek.
        public bool Clickable => Menu != null || Entry != null;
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
    // Mikor jöhet létre a panel, és használható-e még ezen a pályán (HudSafely).
    private readonly HudGate _hudGate = new();
    // A csomagban benne van-e a panel.
    private readonly AddonCheck _hudAddon = new();
    // Akinek a gépén a panel bizonyítottan megjelent: rákattintott a menüjére (ReportHud).
    private readonly HashSet<ulong> _hudProven = new();
    private string _hudReported = "";
    // A győzelmi sorozatok a bot hírfolyamából (DuelFeed.cs): az ellenfél kártyáján és a győzelem csempéjén.
    private readonly Dictionary<ulong, int> _hudStreaks = new();

    private string HudLine(string key, params object[] args) => Localizer[key, args].Value;

    private void LoadHud(bool hotReload)
    {
        if (hotReload) _hudGate.Reloaded(NowMs);
        RegisterListener<Listeners.OnMapStart>(_ => { ForgetHudMap(); _hudGate.MapStarted(NowMs); });
        RegisterListener<Listeners.OnMapEnd>(() => { ForgetHudMap(); _hudGate.MapEnded(); });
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
                foreach (var key in _hudLooks.Keys.Where(k => k.Player == id).ToList()) _hudLooks.Remove(key);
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
        _hudAddon.Forget();
        _hudSeats.Clear();
        _hudSlots.Clear();
    }

    // --- Kinek az új, kinek a régi ------------------------------------------------------------------------------------
    // Az új panelt kapja-e a játékos. Ha igen, a régi doboz és a chat megfelelő sora elmarad.
    private bool HudFor(CCSPlayerController? player) =>
        player is { IsValid: true, IsBot: false, IsHLTV: false } && ArenaOn && !_hudGate.Broken && HudInAddon();

    // Benne van-e a panel a szerver letöltött Workshop-csomagjában (ugyanazt kapják a játékosok is).
    private bool HudInAddon() => InAddon(_hudAddon, HudIds.Compiled, "új középső panelek", "a régi középső doboz");

    // Egy felület fájljai a szerver Workshop-csomagjában. Ha megvannak, a pálya végéig nem nézi újra; ha nem (a csomag
    // letöltése még tarthat), fél percenként. A naplóba pályánként egyszer kerül.
    private sealed class AddonCheck
    {
        public bool Found;
        public bool Logged;
        public long NextAt;

        public void Forget() => (Found, Logged, NextAt) = (false, false, 0);
    }

    private bool InAddon(AddonCheck check, IReadOnlyList<string> files, string what, string instead)
    {
        if (!MapReady) return false;
        if (check.Found || NowMs < check.NextAt) return check.Found;
        check.NextAt = NowMs + 30_000;
        var missing = MissingFromAddon(files, out var searched);
        check.Found = missing.Count == 0;
        if (check.Found) Logger.LogInformation("CS2HUN: {What}: a Workshop-csomagban megvan ({Count} fájl).", what, files.Count);
        else if (!check.Logged)
            Logger.LogWarning("CS2HUN: {What}: a szerver Workshop-csomagjaiban ({Searched}) nincs benne ({Count} fájl hiányzik, pl. {Missing}). Addig {Instead} megy.",
                what, searched, missing.Count, missing[0], instead);
        check.Logged = true;
        return check.Found;
    }

    // Percenként megnézi, kihez jut el az új felület, és ha változott, a naplóba írja (a console művelet „Új felület” része).
    private void ReportHud()
    {
        var humans = HumanPlayers().Where(p => p is { IsValid: true, IsHLTV: false }).ToList();
        if (humans.Count == 0) return;
        var panels = _hud is { IsValid: true } ? humans.Count(p => HudFor(p) && _hudSlots.ContainsKey(p.Slot)) : 0;
        var tabs = _tab is { IsValid: true } ? humans.Count(p => TabFor(p) && _tabSeats.ContainsKey(p.Slot)) : 0;
        var line = $"{humans.Count} játékosból {panels} kapja a paneleket, {tabs} a TAB-ot; eddig {_hudProven.Count} játékos gépén bizonyított (kattintott a menüben)";
        if (line == _hudReported) return;
        _hudReported = line;
        Logger.LogInformation("CS2HUN: új felület: {Line}.", line);
    }

    // A motor hívásai: ha bármelyik hibázik, a panel pár másodperc múlva újra létrejön; ha többször, a pálya végéig mindenkinél a
    // régi középső doboz megy. Az aréna menetét (párosítás, a párbaj vége) egy kijelzési hiba nem akaszthatja meg.
    private void HudSafely(Action action)
    {
        if (_hudGate.Broken) return;
        try
        {
            action();
        }
        catch (Exception error)
        {
            _hudGate.Failed(NowMs);
            Logger.LogWarning("CS2HUN: új középső panelek: a panel hívása hibázott ({Kind}: {Text}); {Next}.",
                LogSafe(error.GetType().Name), LogSafe(error.Message), _hudGate.Broken ? "a pálya végéig a régi középső doboz megy" : "újra létrehozzuk");
            // Ami kint maradt, vagy a kattintásokat fogja, az is tűnjön el.
            Server.NextFrame(() => ArenaSafely(RemoveHudEntity));
        }
    }

    // --- Az entitás ---------------------------------------------------------------------------------------------------
    // Csak akkor jön létre, ha van, akinek kell.
    private void EnsureHud()
    {
        if (_hud is { IsValid: true } || !MapReady || !_hudGate.Ready(NowMs)) return;
        if (!HumanPlayers().Any(HudFor)) return;
        HudSafely(CreateHud);
        if (_hud == null) return;
        _hudGate.Created(NowMs);
        foreach (var player in HumanPlayers()) HudResend(player);
        Logger.LogInformation("CS2HUN: új középső panelek: létrejött a pályán ({Map}, {Round}), {Players} játékosnak elküldve.",
            Server.MapName, _hudGate.RoundSeen ? "a kör kezdete után" : "kör nélkül", HumanPlayers().Count(HudFor));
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
        _hud = null;
        _hudGate.RoundStarted(NowMs);
        // A saját játékoslista entitása is eltűnt (Tab/TabPanels.cs).
        _tab = null;
        _tabGate.RoundStarted(NowMs);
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
        if (player is not { IsValid: true, IsBot: false } || _hud is not { IsValid: true }) return;
        if (!HudFor(player) && !_hudSlots.ContainsKey(player.Slot)) return;
        var seat = SeatOf(player);
        SendHud(player, seat.State.Everything());
        CaptureHud(player, seat.Clickable);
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

    // A nyitott menü és a belépési választó alatt a többi panel elbújik (az idejük közben is telik); a másik pluginok középső
    // menüje csak a kihívás helyét takarja.
    private bool HudCovered(CCSPlayerController player, HudSeat seat, string section) =>
        section != HudIds.Menu && section != HudIds.Entry && (seat.Clickable || (section == HudIds.Note && MenuOpen(player)));

    // Tizedmásodpercenként: a lejárt panelek elrejtése, a várakozó menü megnyitása.
    private void HudTick()
    {
        if (!MapReady) return;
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
            HudEntryTick(player, seat, now);
            HudMenuTick(player, seat, now);
        }
    }
}

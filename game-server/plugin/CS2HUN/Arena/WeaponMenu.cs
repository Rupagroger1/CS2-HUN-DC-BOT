// !guns: a fegyverválasztó a saját arénában (a tulajdonos kérése, 2026-11-09: „a játékosok saját maguk választhassák ki,
// hogy az egyes kategóriákon belül mely fegyverekkel szeretnének játszani”; „átlátható, kategóriákra bontott és könnyen
// kezelhető menü”).
//
// - Menü: RIFLE / PISTOL (hány fegyver van bekapcsolva), alattuk a fegyverek egyenként ([BE] / [KI]), „Összes be”,
//   „Összes ki”, és a főmenüben „Alapértelmezés” (minden be). Minden változás után a menü frissül („mentve” a címben), és
//   a chatben egy sor mondja meg, mi lett a kategóriában. Ugyanaz a menü, mint a !ws-é (MenuManager, WASD + E; a
//   kategóriából Shift vagy a „Vissza” sor a főmenübe; lásd MenuGuard.cs).
// - Mentés: SteamID szerint a plugins/CS2HUN/weapon-prefs.json-ba (csak a kikapcsolt fegyverek), változáskor, 2 mp-es
//   késleltetéssel (több kattintás egy írás). Indításkor egyszer olvassa be; kilépés, visszalépés, pályaváltás után is
//   megmarad. Adatbázis nem kell.
// - A választás a következő párbajtól érvényes (StartDuel, ArenaLoadouts.ChooseRound): mindkét játékos ugyanazt a fegyvert
//   kapja, a közösen bekapcsoltak közül. 2026-12-09 óta (a tulajdonos: „ha kikapcsolnak adott köröket … tényleg ne dobjon
//   be olyan köröket”): a párosító a közös körrel rendelkező ellenfelet keresi; ha mégsincs közös kör, a kör az egyikük
//   bekapcsolt köreiből jön (sosem olyan, amit mindketten kikapcsoltak), és a másik egy chat-sorból megtudja, miért
//   (előtte ilyenkor bármelyik kör jöhetett, a kikapcsoltak is). Mindent kikapcsolni nem lehet: egy kör bekapcsolva marad.
// - Szerveroldali ellenőrzés: ha a párbajozóhoz bármilyen úton (felvétel, más plugin) a párbaj fegyverén kívüli lőfegyver
//   kerül, a következő képkockán elvesszük tőle (EnforceLoadout). A gránátok maradnak, a kés is (kés nélküli körben a
//   WeaponPaints újra adott kését is elvesszük); Zeust 2026-12-09 óta senki sem tarthat meg (nincs Zeus-kör).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Menu;
using CS2HUN.Arena;
using CS2HUN.Hud;
using CS2HUN.Menu;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // A !guns parancs nevei (a K4-Arenas megszokott nevei is, hogy a régi játékosok is megtalálják).
    private static readonly string[] GunsCommands = { "guns", "fegyver", "fegyverek", "weapons", "gunpref", "weaponpref", "rounds", "roundpref" };

    private WeaponPrefs _weaponPrefs = new();
    private bool _weaponPrefsSavePending;
    private readonly Dictionary<ulong, long> _loadoutLoggedAt = new();

    private string WeaponPrefsPath => Path.Combine(ModuleDirectory, "weapon-prefs.json");

    private IReadOnlyList<ArenaRoundConfig> ArenaRounds => Config.Arena.Rounds.Count > 0 ? Config.Arena.Rounds : ArenaConfig.DefaultRounds();

    private void LoadWeaponMenu()
    {
        LoadWeaponPrefs();
        foreach (var name in GunsCommands)
        {
            AddCommand($"css_{name}", "Fegyverválasztó: kategóriánként mely fegyverekkel játszol", (player, _) =>
            {
                if (player is not { IsValid: true, IsBot: false }) return;
                // A középső kártya ne írja felül a menüt (ugyanabban a dobozban jelenik meg).
                StopDuelCard(player);
                ArenaSafely(() =>
                {
                    if (!TryOpenHudMenu(player, MenuPage.Guns)) OpenGunsMenu(player, saved: false);
                });
            });
        }
        // Bármilyen chat-parancs (!knife, !gloves, !skins …) menüt nyithat: a középső kártya ne írja felül.
        AddCommandListener("say", OnSayStopCard, HookMode.Pre);
        AddCommandListener("say_team", OnSayStopCard, HookMode.Pre);
        RegisterEventHandler<EventItemPickup>((@event, _) =>
        {
            var player = @event.Userid;
            if (player is { IsValid: true } && _duelOf.ContainsKey(ArenaId(player)))
            {
                Server.NextFrame(() => ArenaSafely(() => EnforceLoadout(player)));
            }
            return HookResult.Continue;
        });
    }

    private HookResult OnSayStopCard(CCSPlayerController? player, CommandInfo info)
    {
        if (player is not { IsValid: true, IsBot: false } || info.ArgCount < 2) return HookResult.Continue;
        var text = info.GetArg(1).TrimStart();
        if (text.StartsWith('!') || text.StartsWith('/')) StopDuelCard(player);
        return HookResult.Continue;
    }

    // Egy játékos bekapcsolta-e a kört (a bot és aki nem állított semmit: mindent).
    private bool AllowsRound(ulong player, ArenaRoundConfig round) => _weaponPrefs.Enabled(player, ArenaWeapons.PrefKey(round));

    // Nincs közös bekapcsolt kör: a kör az egyikük választásából jött. Akinek a választása nem számított, annak egy sor a
    // chatben (ugyanazzal az ellenféllel 10 percenként legfeljebb egyszer, hogy ne ismétlődjön).
    private readonly Dictionary<(ulong, ulong), long> _compromiseToldAt = new();

    private void TellRoundCompromise(RoundChoice choice, CCSPlayerController a, CCSPlayerController b)
    {
        var (told, chooser) = choice.Agreement switch
        {
            RoundAgreement.OnlyA => (b, a),
            RoundAgreement.OnlyB => (a, b),
            _ => (null, null),
        };
        if (told is not { IsValid: true, IsBot: false } || chooser is not { IsValid: true }) return;
        var key = (ArenaId(told), ArenaId(chooser));
        var now = NowMs;
        if (_compromiseToldAt.TryGetValue(key, out var last) && now - last < 600_000) return;
        _compromiseToldAt[key] = now;
        told.PrintToChat(Msg("cs2hun.guns_no_common", NameOf(chooser)));
    }

    // --- Menü ---------------------------------------------------------------------------------------------------------
    private void OpenGunsMenu(CCSPlayerController player, bool saved)
    {
        if (!player.IsValid) return;
        var id = player.SteamID;
        var categories = ArenaWeapons.Categories(ArenaRounds);
        if (categories.Count == 0)
        {
            player.PrintToChat(Msg("cs2hun.guns_none"));
            return;
        }
        var menu = NewSkinMenu(Localizer[saved ? "cs2hun.guns_title_saved" : "cs2hun.guns_title"]);
        foreach (var category in categories)
        {
            var label = Localizer["cs2hun.guns_category", CategoryName(category.Id), _weaponPrefs.EnabledCount(id, category.Weapons), category.Weapons.Count];
            menu.AddMenuOption(label, (p, _) => Server.NextFrame(() => ArenaSafely(() => OpenGunsCategory(p, category.Id, saved: false))));
        }
        menu.AddMenuOption(Localizer["cs2hun.guns_reset"], (p, _) =>
        {
            ArenaSafely(() =>
            {
                if (_weaponPrefs.Reset(p.SteamID)) ScheduleWeaponPrefsSave();
                TellGunsSaved(p);
            });
            Server.NextFrame(() => ArenaSafely(() => OpenGunsMenu(p, saved: true)));
        });
        CloseAfterSelect(menu);
        menu.Open(player);
    }

    private void OpenGunsCategory(CCSPlayerController player, string categoryId, bool saved)
    {
        if (!player.IsValid) return;
        var category = ArenaWeapons.Categories(ArenaRounds).FirstOrDefault(c => c.Id == categoryId);
        if (category == null)
        {
            OpenGunsMenu(player, saved);
            return;
        }
        var id = player.SteamID;
        var name = CategoryName(category.Id);
        // Shift (vissza): a főmenübe, mint a „Vissza” sor.
        var menu = NewSkinMenu(Localizer[saved ? "cs2hun.guns_category_title_saved" : "cs2hun.guns_category_title", name],
            p => Server.NextFrame(() => ArenaSafely(() => OpenGunsMenu(p, saved: false))));
        menu.AddMenuOption(Localizer["cs2hun.guns_all_on"], (p, _) => ChangeGuns(p, category, category.Weapons, on: true));
        menu.AddMenuOption(Localizer["cs2hun.guns_all_off"], (p, _) => ChangeGuns(p, category, category.Weapons, on: false));
        foreach (var weapon in category.Weapons)
        {
            var on = _weaponPrefs.Enabled(id, weapon);
            var label = Localizer[on ? "cs2hun.guns_weapon_on" : "cs2hun.guns_weapon_off", ItemName(weapon)];
            menu.AddMenuOption(label, (p, _) => ChangeGuns(p, category, new[] { weapon }, on: !_weaponPrefs.Enabled(p.SteamID, weapon)));
        }
        menu.AddMenuOption(Localizer["cs2hun.guns_back"], (p, _) => Server.NextFrame(() => ArenaSafely(() => OpenGunsMenu(p, saved: false))));
        CloseAfterSelect(menu);
        menu.Open(player);
    }

    // Be- vagy kikapcsolás, mentés, visszajelzés, és a frissített menü (a következő képkockán, a régi bezárása után).
    private void ChangeGuns(CCSPlayerController player, WeaponCategory category, IEnumerable<string> weapons, bool on)
    {
        ArenaSafely(() =>
        {
            if (!player.IsValid) return;
            if (SetGuns(player.SteamID, weapons, on)) TellGunsSaved(player);
            else player.PrintToChat(Msg("cs2hun.guns_keep_one"));
        });
        Server.NextFrame(() => ArenaSafely(() => OpenGunsCategory(player, category.Id, saved: true)));
    }

    // Be- vagy kikapcsolás és mentés. Hamis, ha nem maradna bekapcsolt kör (2026-12-09): ilyenkor minden marad, ahogy volt.
    private bool SetGuns(ulong id, IEnumerable<string> weapons, bool on)
    {
        var list = weapons.ToList();
        var wereOn = list.Where(w => _weaponPrefs.Enabled(id, w)).ToList();
        var changed = _weaponPrefs.SetAll(id, list, on);
        if (!on && changed && !ArenaWeapons.ActiveRounds(ArenaRounds).Any(r => string.IsNullOrWhiteSpace(r.Category) || AllowsRound(id, r)))
        {
            _weaponPrefs.SetAll(id, wereOn, true);
            return false;
        }
        if (changed) ScheduleWeaponPrefsSave();
        return true;
    }

    // A mentés visszajelzése: a kattintások után egyetlen sor (2026-12-22-ig minden kapcsolás külön, hosszú sort írt; a menü
    // maga is mutatja, mi van bekapcsolva, és hogy mentve).
    private void TellGunsSaved(CCSPlayerController player)
    {
        UsedFeature(player, "guns");
        TellSettled(player, "guns", 2.5f, now =>
        {
            var weapons = ArenaWeapons.Categories(ArenaRounds).SelectMany(c => c.Weapons).Distinct().ToList();
            return Msg("cs2hun.guns_saved", _weaponPrefs.EnabledCount(now.SteamID, weapons), weapons.Count);
        });
    }

    // A választó egy sora: az egyéb köröknek saját neve van a nyelvi fájlban („Késkör”), a fegyvereknek a fegyver neve.
    private string ItemName(string key)
    {
        var text = Localizer[$"cs2hun.guns_item_{key}"];
        return text.ResourceNotFound ? ArenaWeapons.MenuName(key) : text.Value;
    }

    private string CategoryName(string id)
    {
        var key = $"cs2hun.guns_cat_{id}";
        var text = Localizer[key];
        return text.ResourceNotFound ? id.ToUpperInvariant() : text.Value;
    }

    private static void CloseAfterSelect(IMenu menu)
    {
        try
        {
            menu.PostSelectAction = PostSelectAction.Close;
        }
        catch (Exception)
        {
            // A régebbi menük nem ismerik ezt a beállítást (bezárulnak maguktól).
        }
    }

    // --- Mentés -------------------------------------------------------------------------------------------------------
    private void LoadWeaponPrefs()
    {
        try
        {
            if (!File.Exists(WeaponPrefsPath)) return;
            _weaponPrefs = WeaponPrefs.FromJson(File.ReadAllText(WeaponPrefsPath));
            Logger.LogInformation("CS2HUN: fegyverválasztó: {Count} játékos saját beállítása betöltve.", _weaponPrefs.Players);
        }
        catch (Exception)
        {
            // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
            Logger.LogWarning("CS2HUN: fegyverválasztó: a weapon-prefs.json nem olvasható; mindenkinél minden fegyver be.");
        }
    }

    private void ScheduleWeaponPrefsSave()
    {
        if (_weaponPrefsSavePending) return;
        _weaponPrefsSavePending = true;
        After(2.0f, SaveWeaponPrefs);
    }

    private void SaveWeaponPrefs()
    {
        _weaponPrefsSavePending = false;
        try
        {
            var temp = WeaponPrefsPath + ".tmp";
            File.WriteAllText(temp, _weaponPrefs.ToJson());
            File.Move(temp, WeaponPrefsPath, true);
        }
        catch (Exception)
        {
            Logger.LogWarning("CS2HUN: fegyverválasztó: a beállítások mentése nem sikerült (a következő változáskor újra).");
        }
    }

    // Leállításkor a még ki nem írt változás is mentésre kerül.
    private void SaveWeaponPrefsIfPending()
    {
        if (_weaponPrefsSavePending) SaveWeaponPrefs();
    }

    // --- Szerveroldali ellenőrzés --------------------------------------------------------------------------------------
    // A párbaj fegyverén kívüli lőfegyvert és a Zeust elveszi (a gránát marad; a kés is, kivéve a kés nélküli kört).
    // Percenként egyszer a naplóba írja.
    private void EnforceLoadout(CCSPlayerController player)
    {
        if (!player.IsValid || !_duelOf.TryGetValue(ArenaId(player), out var duel) || duel.Over) return;
        if (player.PlayerPawn.Value?.WeaponServices is not { } services) return;
        var allowed = ArenaWeapons.AllowedGuns(duel.Loadout);
        if (allowed == null) return;
        var removed = new List<string>();
        foreach (var handle in services.MyWeapons)
        {
            var weapon = handle.Value;
            if (weapon is not { IsValid: true }) continue;
            int defindex = weapon.AttributeManager.Item.ItemDefinitionIndex;
            var forbidden = ArenaWeapons.IsGun(defindex)
                ? !allowed.Contains(defindex)
                : ArenaWeapons.IsZeus(defindex, weapon.DesignerName) || (!duel.Loadout.Knife && ArenaWeapons.IsKnife(defindex, weapon.DesignerName));
            if (!forbidden) continue;
            weapon.AddEntityIOEvent("Kill", weapon, null, "", 0.1f);
            removed.Add(weapon.DesignerName);
        }
        if (removed.Count == 0) return;
        var id = ArenaId(player);
        var now = NowMs;
        if (_loadoutLoggedAt.TryGetValue(id, out var last) && now - last < 60_000) return;
        _loadoutLoggedAt[id] = now;
        Logger.LogInformation("CS2HUN: aréna: {Name} a párbajon kívüli fegyvert kapott ({Weapons}); elvéve.", player.PlayerName, string.Join(", ", removed));
    }
}

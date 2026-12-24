// !ws / !skin: a kézben lévő fegyver skinjei (a tulajdonos kérése, 2026-11-08: „csak annak a skinjét tudjad állítani, amit
// éppen a kezedben fogsz … ameddig kikeresed, hogy mire akarsz skint beállítani, az elég sok idő”).
//
// - A kézben lévő fegyver azonosítója (késnél a kés típusa) szerint a WeaponPaints skinlistájából (SkinCatalog.cs) egy
//   menü nyílik, ugyanaz a menü, mint a WeaponPaints-é (MenuManager, WASD + E). Ha az nem érhető el, a CounterStrikeSharp
//   saját menüje (!1–!9).
// - A választás a WeaponPaints adatbázisába kerül, mindkét oldalra (T és CT: a saját aréna párbajonként oldalt cserél), és
//   a WeaponPaints azonnal felteszi (egyetlen wp_refresh, WeaponPaintsBridge.cs; a fegyver tárában lévő lőszer megmarad).
//   „Alap” = gyári kinézet.
// - !knife, !gloves, !agents, !skins (a tulajdonos kérése, 2026-12-24: „A kés skin kiválasztásánál még a régi menü jön
//   vissza”): akinél az új kattintható menü megy, annál abban nyílnak (Hud/HudMenu.cs). A WeaponPaints saját WASD-menüi
//   tartaléknak maradnak, wp-előtaggal (css_wpknife …): a telepítő így írja a beállításába.
// A MenuManager felületét futás közben keresi meg (a szerveren fent van; a repóba nem kerül idegen bináris).
using System.Reflection;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Capabilities;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Menu;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Hud;
using CS2HUN.Menu;
using Microsoft.Extensions.Logging;
using MySqlConnector;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private List<SkinChoice>? _skinCatalog;
    private List<SkinChoice>? _gloveCatalog;
    private List<AgentChoice>? _agentCatalog;
    private object? _menuApi;
    private MethodInfo? _menuApiNewMenu;
    private MethodInfo? _menuApiHasOpened;
    // NewMenuForcetype(title, MenuType.ButtonMenu, back): mindig a WASD-menü, akkor is, ha a játékos a !menus-szal mást
    // választott (az egységes menüvezérlés, MenuGuard.cs). A CloseMenu a menüőré.
    private MethodInfo? _menuApiNewMenuForced;
    private object? _menuTypeButton;
    private MethodInfo? _menuApiClose;
    private bool _menuApiTried;

    private void LoadSkinMenu()
    {
        if (!Config.SkinMenu) return;
        foreach (var name in new[] { "ws", "skin" })
        {
            AddCommand($"css_{name}", "A kézben lévő fegyver skinjei (a többi: !skins)", OnSkinMenuCommand);
        }
        foreach (var (page, command) in LookCommands)
        {
            AddCommand($"css_{command}", "Skinek menüje", (player, _) => ArenaSafely(() => OnLookCommand(player, page)));
        }
    }

    private static readonly (MenuPage Page, string Command)[] LookCommands =
    {
        (MenuPage.Skins, "skins"), (MenuPage.Knives, "knife"), (MenuPage.Gloves, "gloves"), (MenuPage.Agents, "agents"),
    };

    private void OnLookCommand(CCSPlayerController? player, MenuPage page)
    {
        if (player is not { IsValid: true, IsBot: false }) return;
        if (ArenaOn) StopDuelCard(player);
        if (MenuFor(player) && HasLooks(page)) OpenHudMenu(player, page);
        else OpenOldLooks(player, page);
    }

    // A WeaponPaints saját menüje (WASD): ahol az új menü nem megy, vagy a tárgylista nem olvasható.
    private static void OpenOldLooks(CCSPlayerController player, MenuPage page) =>
        player.ExecuteClientCommandFromServer($"css_wp{LookCommands.First(c => c.Page == page).Command}");

    // Megvan-e az oldalhoz a WeaponPaints tárgylistája.
    private bool HasLooks(MenuPage page) => page switch
    {
        MenuPage.Knives => SkinCatalog.Knives(LoadSkinCatalog()).Count > 0,
        MenuPage.Gloves => LoadGloveCatalog().Count > 0,
        MenuPage.Agents => LoadAgentCatalog().Count > 0,
        _ => LoadSkinCatalog().Count > 0,
    };

    private void OnSkinMenuCommand(CCSPlayerController? player, CommandInfo info)
    {
        if (player is not { IsValid: true, IsBot: false }) return;
        // A párbaj középső kártyája ne írja felül a menüt (ugyanabban a dobozban jelenik meg).
        if (ArenaOn) StopDuelCard(player);
        if (MenuFor(player))
        {
            ArenaSafely(() => OpenHudSkins(player));
            return;
        }
        try
        {
            var weapon = player.PawnIsAlive ? player.PlayerPawn.Value?.WeaponServices?.ActiveWeapon.Value : null;
            if (weapon is not { IsValid: true })
            {
                player.PrintToChat(Msg("cs2hun.skin_need_weapon"));
                return;
            }
            int defindex = weapon.AttributeManager.Item.ItemDefinitionIndex;
            var skins = SkinCatalog.ForWeapon(LoadSkinCatalog(), defindex);
            if (skins.Count == 0)
            {
                // Az alap késnek (CT: 42, T: 59) nincs skinje: előbb kést kell választani (!knife).
                player.PrintToChat(Msg(defindex is 42 or 59 ? "cs2hun.skin_need_knife" : "cs2hun.skin_none"));
                return;
            }
            var menu = NewSkinMenu(Localizer["cs2hun.skin_menu_title", SkinCatalog.WeaponTitle(skins)]);
            var basic = Localizer["cs2hun.skin_default"].Value;
            menu.AddMenuOption(basic, (p, _) => ChooseSkin(p, defindex, 0, basic));
            foreach (var (skin, label) in skins.Zip(SkinCatalog.Labels(skins)))
            {
                menu.AddMenuOption(label, (p, _) => ChooseSkin(p, defindex, skin.Paint, label));
            }
            try
            {
                menu.PostSelectAction = PostSelectAction.Close;
            }
            catch (Exception)
            {
                // A menü bezárul magától is (a régebbi menük nem ismerik ezt a beállítást).
            }
            menu.Open(player);
        }
        catch (Exception)
        {
            // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
            Logger.LogWarning("CS2HUN: a skinmenü nem nyílt meg.");
            player.PrintToChat(Msg("cs2hun.skin_unavailable"));
        }
    }

    // A WeaponPaints tárgylistái (a beállításában megadott nyelven, különben magyarul vagy angolul); egyszer olvassa be.
    private List<SkinChoice> LoadSkinCatalog() => (_skinCatalog ??= ReadItemCatalog("skins", SkinCatalog.Parse)) ?? new();

    private List<SkinChoice> LoadGloveCatalog() => (_gloveCatalog ??= ReadItemCatalog("gloves", SkinCatalog.Parse)) ?? new();

    private List<AgentChoice> LoadAgentCatalog() => (_agentCatalog ??= ReadItemCatalog("agents", SkinCatalog.ParseAgents)) ?? new();

    // null: most nincs meg vagy üres (a következő kérésre újra megnézi).
    private List<T>? ReadItemCatalog<T>(string name, Func<string, List<T>> parse)
    {
        var dataDir = Path.GetFullPath(Path.Combine(ModuleDirectory, "..", "WeaponPaints", "data"));
        var languages = new List<string>();
        try
        {
            var configPath = Path.GetFullPath(Path.Combine(ModuleDirectory, "..", "..", "configs", "plugins", "WeaponPaints", "WeaponPaints.json"));
            if (File.Exists(configPath))
            {
                using var document = System.Text.Json.JsonDocument.Parse(File.ReadAllText(configPath), new System.Text.Json.JsonDocumentOptions
                {
                    CommentHandling = System.Text.Json.JsonCommentHandling.Skip,
                    AllowTrailingCommas = true,
                });
                if (document.RootElement.TryGetProperty("SkinsLanguage", out var language) && language.GetString() is { Length: > 0 } text)
                {
                    languages.Add(text);
                }
            }
        }
        catch (Exception)
        {
            // A beállítás nélkül is megy (magyar, angol).
        }
        languages.AddRange(new[] { "hu", "en" });
        foreach (var language in languages.Distinct())
        {
            var path = Path.Combine(dataDir, $"{name}_{language}.json");
            if (!File.Exists(path)) continue;
            try
            {
                var list = parse(File.ReadAllText(path));
                Logger.LogInformation("CS2HUN: skinmenü: {Count} tárgy ({File}).", list.Count, Path.GetFileName(path));
                if (list.Count > 0) return list;
            }
            catch (Exception)
            {
                Logger.LogWarning("CS2HUN: skinmenü: a {File} nem olvasható.", Path.GetFileName(path));
            }
        }
        return null;
    }

    // A WeaponPaints menüje (MenuManager, „menu:nfcore”, mindig a WASD-menü), ha fent van; különben a CounterStrikeSharp
    // sajátja. back: a Vissza gomb (Shift) ide visz (almenüből a főmenübe).
    private IMenu NewSkinMenu(string title, Action<CCSPlayerController>? back = null)
    {
        ResolveMenuApi();
        if (_menuApi != null)
        {
            try
            {
                var menu = _menuApiNewMenuForced != null && _menuTypeButton != null
                    ? _menuApiNewMenuForced.Invoke(_menuApi, new object?[] { title, _menuTypeButton, back })
                    : _menuApiNewMenu?.Invoke(_menuApi, new object?[] { title, back });
                if (menu is IMenu result) return result;
            }
            catch (Exception)
            {
                // A beépített menüvel folytatja.
            }
        }
        return new CenterHtmlMenu(title, this);
    }

    // Nyitva van-e a játékosnál menü (a mienk, a WeaponPaints-é vagy a CounterStrikeSharp-é): addig a középső kártya
    // nem küldi a képét, hogy a menüvel ne felváltva látszódjon (CenterShow.cs).
    private bool MenuOpen(CCSPlayerController player)
    {
        try
        {
            if (MenuManager.GetActiveMenu(player) != null) return true;
        }
        catch (Exception)
        {
            // A MenuManager-é alább.
        }
        ResolveMenuApi();
        if (_menuApi == null || _menuApiHasOpened == null) return false;
        try
        {
            return _menuApiHasOpened.Invoke(_menuApi, new object?[] { player }) is true;
        }
        catch (Exception)
        {
            return false;
        }
    }

    private void ResolveMenuApi()
    {
        if (!_menuApiTried)
        {
            _menuApiTried = true;
            try
            {
                foreach (var apiType in AppDomain.CurrentDomain.GetAssemblies()
                    .Select(assembly => assembly.GetType("MenuManager.IMenuApi", false))
                    .Where(type => type != null)
                    .Cast<Type>())
                {
                    var capabilityType = typeof(PluginCapability<>).MakeGenericType(apiType);
                    var capability = Activator.CreateInstance(capabilityType, "menu:nfcore");
                    var api = capabilityType.GetMethod("Get")?.Invoke(capability, null);
                    var newMenu = apiType.GetMethod("NewMenu");
                    if (api == null || newMenu == null) continue;
                    _menuApi = api;
                    _menuApiNewMenu = newMenu;
                    _menuApiHasOpened = apiType.GetMethod("HasOpenedMenu", new[] { typeof(CCSPlayerController) });
                    _menuApiClose = apiType.GetMethod("CloseMenu", new[] { typeof(CCSPlayerController) });
                    _menuApiNewMenuForced = apiType.GetMethods().FirstOrDefault(m => m.Name == "NewMenuForcetype" && m.GetParameters().Length == 3);
                    var typeEnum = _menuApiNewMenuForced?.GetParameters()[1].ParameterType;
                    if (typeEnum is { IsEnum: true } && Enum.GetNames(typeEnum).Contains("ButtonMenu")) _menuTypeButton = Enum.Parse(typeEnum, "ButtonMenu");
                    break;
                }
            }
            catch (Exception)
            {
                // Lásd lent: a beépített menü.
            }
            Logger.LogInformation("CS2HUN: skinmenü: {Menu}.", _menuApi != null
                ? $"a WeaponPaints menüje (MenuManager, {(_menuTypeButton != null ? "WASD-menü" : "a játékos választása szerint")}{(_menuApiHasOpened != null ? "" : ", nyitott menü nem kérdezhető le")})"
                : "a CounterStrikeSharp beépített menüje");
        }
    }

    // A választott skin a WeaponPaints adatbázisába (mindkét oldalra), majd a WeaponPaints felteszi.
    // Hamis, ha most nem menthető. quiet: chat-sor nélkül (az új menü maga mutatja, mi van kiválasztva).
    private bool ChooseSkin(CCSPlayerController player, int defindex, int paint, string label, bool quiet = false)
    {
        if (!SaveLook(player, (database, id) => WriteWeaponSkin(database, id, defindex, paint),
            paint == 0 ? slot => WeaponPaintsBridge.ForgetSkin(slot, defindex) : null)) return false;
        // Ha gyorsan többet is kipróbál, csak az utolsóról jön sor.
        if (!quiet) TellSettled(player, "skin", 1.2f, _ => Msg("cs2hun.skin_selected", ChatText.Name(label, 48)));
        return true;
    }

    // Kés: mindkét oldalra („weapon_knife” = gyári).
    private bool ChooseKnife(CCSPlayerController player, string weapon) =>
        SaveBothSides(player, new SkinSide { Knife = weapon });

    // Kesztyű a festésével, mindkét oldalra (0 = gyári).
    private bool ChooseGlove(CCSPlayerController player, int defindex, int paint) =>
        SaveBothSides(player, new SkinSide
        {
            Glove = defindex,
            Skins = defindex == 0 ? null : new Dictionary<string, SkinEntry> { [defindex.ToString()] = new() { Paint = paint, Wear = 0.01 } },
        });

    // Ügynök az egyik oldalra (null = gyári).
    private bool ChooseAgent(CCSPlayerController player, int team, string? model)
    {
        var side = new SkinSide { Agent = model ?? "" };
        return SaveLook(player, (database, id) => WriteLoadout(database, id, team == 2 ? new SkinLoadout { T = side } : new SkinLoadout { CT = side }),
            model == null ? slot => WeaponPaintsBridge.ForgetAgent(slot, (CsTeam)team) : null);
    }

    private bool SaveBothSides(CCSPlayerController player, SkinSide side) =>
        SaveLook(player, (database, id) => WriteLoadout(database, id, new SkinLoadout { T = side, CT = side }));

    // Egy játékos menüben kért mentései, sorban egymás után: ha gyorsan többet is kipróbál, az utolsó marad az adatbázisban,
    // és csak az utolsó után kér frissítést. Forget: amit a WeaponPaints memóriájából ki kell venni (a betöltés csak hozzáad).
    private sealed class LookSaves
    {
        public Task Last = Task.CompletedTask;
        public int Asked;
        public readonly List<Action<int>> Forget = new();
    }

    private readonly Dictionary<ulong, LookSaves> _lookSaves = new();

    // Hamis, ha most nem menthető (nincs adatbázis).
    private bool SaveLook(CCSPlayerController player, Func<string, string, Task> write, Action<int>? forget = null)
    {
        if (!player.IsValid) return false;
        var database = _skinDatabase ?? ReadSkinDatabase();
        if (database == null)
        {
            Reply(player, "cs2hun.skin_unavailable");
            return false;
        }
        var steamId = player.SteamID;
        UsedFeature(player, "ws");
        if (!_lookSaves.TryGetValue(steamId, out var saves)) saves = _lookSaves[steamId] = new LookSaves();
        if (forget != null) saves.Forget.Add(forget);
        var number = ++saves.Asked;
        var before = saves.Last;
        saves.Last = Task.Run(async () =>
        {
            await before;
            try
            {
                await write(database, steamId.ToString());
            }
            catch (Exception)
            {
                Server.NextFrame(() => Logger.LogWarning("CS2HUN: skinmenü: a választás mentése nem sikerült (adatbázis)."));
            }
            Server.NextFrame(() => ArenaSafely(() =>
            {
                if (saves.Asked != number) return;
                _lookSaves.Remove(steamId);
                RefreshChosenSkin(steamId, saves.Forget);
            }));
        });
        return true;
    }

    // A választott skin a fegyverre, egyetlen cserével (WeaponPaintsBridge.cs): előbb a WeaponPaints memóriájába töltjük,
    // utána egy wp_refresh. Ha a WeaponPaints belseje nem érhető el: a régi mód (a WeaponPaints a háttérben tölt be, és
    // rögtön újraadja a fegyvert, még a régivel; a második kérésre már az újjal).
    private void RefreshChosenSkin(ulong steamId, IReadOnlyList<Action<int>> forget)
    {
        var player = HumanPlayers().FirstOrDefault(p => p.SteamID == steamId);
        if (player == null) return;
        foreach (var drop in forget) drop(player.Slot);
        var load = WeaponPaintsBridge.LoadPlayer(player);
        if (load == null)
        {
            Server.ExecuteCommand($"wp_refresh {steamId}");
            After(1.0f, () => Server.ExecuteCommand($"wp_refresh {steamId}"));
            return;
        }
        Task.Run(async () =>
        {
            try
            {
                await load.WaitAsync(TimeSpan.FromSeconds(5));
            }
            catch (Exception)
            {
                // Lassú vagy hibás betöltés: a wp_refresh akkor is lefut (a WeaponPaints maga is újratölt).
            }
            Server.NextFrame(() =>
            {
                if (HumanPlayers().FirstOrDefault(p => p.SteamID == steamId) is { } again)
                {
                    foreach (var drop in forget) drop(again.Slot);
                }
                Server.ExecuteCommand($"wp_refresh {steamId}");
            });
        });
    }

    private static async Task WriteWeaponSkin(string database, string steamId, int defindex, int paint)
    {
        await using var connection = new MySqlConnection(database);
        await connection.OpenAsync();
        if (paint == 0)
        {
            await using var delete = new MySqlCommand(
                "DELETE FROM `wp_player_skins` WHERE `steamid` = @steamid AND `weapon_defindex` = @defindex", connection);
            delete.Parameters.AddWithValue("@steamid", steamId);
            delete.Parameters.AddWithValue("@defindex", defindex);
            await delete.ExecuteNonQueryAsync();
            return;
        }
        foreach (var team in new[] { 2, 3 })
        {
            await using var command = new MySqlCommand(
                "INSERT INTO `wp_player_skins` (`steamid`, `weapon_team`, `weapon_defindex`, `weapon_paint_id`, `weapon_wear`, `weapon_seed`) " +
                "VALUES (@steamid, @team, @defindex, @paint, 0.01, 0) " +
                "ON DUPLICATE KEY UPDATE `weapon_paint_id` = VALUES(`weapon_paint_id`), `weapon_wear` = VALUES(`weapon_wear`), `weapon_seed` = VALUES(`weapon_seed`)",
                connection);
            command.Parameters.AddWithValue("@steamid", steamId);
            command.Parameters.AddWithValue("@team", team);
            command.Parameters.AddWithValue("@defindex", defindex);
            command.Parameters.AddWithValue("@paint", paint);
            await command.ExecuteNonQueryAsync();
        }
    }
}

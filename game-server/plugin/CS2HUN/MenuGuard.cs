// Egységes menüvezérlés: a menüőr (a tulajdonos kérése, 2026-12-01: minden menü egyformán működjön, és választás közben
// a karakter ne mozogjon).
//
// A gombkiosztás és a fagyasztás a szerver beállítása (game-server/configs/menu_controls.json; a telepítő írja a
// MenuManagerCore és a CS2MenuManager beállításába, docs/1v1-szerver.md): W/S mozgás, A/D lapozás, E kiválasztás,
// Shift vissza, R kilépés. A CS2HUN saját menüi (!ws, !guns) mindig a WASD-menüt kérik (SkinMenu.cs, NewSkinMenu).
//
// Egy dolgot a beállítás nem old meg: két könyvtár menüje egyszerre is nyitva lehet (pl. valaki a !knife menüben van,
// amikor a pálya végi szavazás megnyílik). Ilyenkor mindkettő ugyanarra a gombra lépne, és felváltva rajzolnának a
// képernyő közepére. Az őr tizedmásodpercenként megnézi: ha a játékosnak szavazómenüje (CS2MenuManager) van nyitva, a
// másikat (MenuManagerCore) bezárja, és a chatben szól. A szavazás elsőbbséget kap, mert az időre megy.
//
// A pályák sorrendje (a tulajdonos kérése, 2026-12-01: „olyan sorrendben lehessen választani a pályákat, mint ahogy” a
// Workshop-gyűjteményben vannak): a RockTheVote a szavazás pályáit mindig véletlenszerűen keveri (ez nem állítható). Az
// őr a szavazó minden frissen nyílt menüjében a sorokat a pályalista (plugins/RockTheVote/maplist.txt, a gyűjtemény
// sorrendjében, install-addons) szerint rendezi, és újrarajzolja. Minden sor a saját választásával együtt mozog, így a
// szavazat a kiírt pályára megy; a listában nem szereplő sor (pl. „hosszabbítás”) a végére kerül.
// Rendezés után a sorok sorszámot kapnak, és számmal is lehet szavazni (VoteNumbers.cs, 2026-12-09).
using System.Reflection;
using System.Runtime.CompilerServices;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Timers;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // A CS2MenuManager.API.Class.MenuManager.GetActiveMenu(player) – minden betöltött példányban (pluginonként külön
    // töltődhet be, a szavazóé az egyik).
    private List<MethodInfo>? _voteMenuActive;
    private bool _menuGuardLogged;
    // A már rendezett menüpéldányok (egyszer rendez, utána a játékos görget benne).
    private readonly ConditionalWeakTable<object, object> _voteMenuSorted = new();
    private string[] _mapOrder = Array.Empty<string>();
    private DateTime _mapOrderStamp;

    private void LoadMenuGuard()
    {
        AddTimer(0.1f, Measure("menüőr", () =>
        {
            try
            {
                MenuGuardTick();
            }
            catch (Exception)
            {
                // Az őr hibája a játékot nem zavarhatja; egyszer a naplóba.
                if (_menuGuardLogged) return;
                _menuGuardLogged = true;
                Logger.LogWarning("CS2HUN: menüőr: a nyitott menük nem kérdezhetők le.");
            }
        }), TimerFlags.REPEAT);
    }

    private void MenuGuardTick()
    {
        if (!MapReady) return;
        PanoramaVoteTick();
        var voteMenu = VoteMenuMethods();
        if (voteMenu.Count == 0) return;
        ResolveMenuApi();
        foreach (var player in HumanPlayers())
        {
            var instance = ActiveVoteMenu(voteMenu, player);
            if (instance == null) continue;
            PrepareVoteMenu(instance, player);
            if (_menuApi == null || _menuApiHasOpened == null || _menuApiClose == null) continue;
            if (_menuApiHasOpened.Invoke(_menuApi, new object?[] { player }) is not true) continue;
            _menuApiClose.Invoke(_menuApi, new object?[] { player });
            player.PrintToChat(Msg("cs2hun.menu_closed_for_vote"));
        }
    }

    private static object? ActiveVoteMenu(List<MethodInfo> methods, CCSPlayerController player)
    {
        foreach (var method in methods)
        {
            try
            {
                if (method.Invoke(null, new object?[] { player }) is { } instance) return instance;
            }
            catch (Exception)
            {
                // A másik példány még válaszolhat.
            }
        }
        return null;
    }

    // Egyszer menüpéldányonként: a pályamenü sorai a pályalista sorrendjébe, majd sorszámot kapnak (VoteNumbers.cs), és
    // a menü újrarajzolódik.
    private void PrepareVoteMenu(object instance, CCSPlayerController player)
    {
        if (_voteMenuSorted.TryGetValue(instance, out _)) return;
        _voteMenuSorted.Add(instance, instance);
        var order = MapOrder();
        if (order.Length == 0) return;
        var menu = instance.GetType().GetProperty("Menu")?.GetValue(instance);
        if (menu?.GetType().GetProperty("ItemOptions")?.GetValue(menu) is not System.Collections.IList items || items.Count < 2) return;
        var rows = items.Cast<object>().ToList();
        int Rank(object row)
        {
            var text = MenuRowName(row.GetType().GetProperty("Text")?.GetValue(row) as string);
            var index = Array.FindIndex(order, name => string.Equals(name, text, StringComparison.OrdinalIgnoreCase));
            return index < 0 ? int.MaxValue : index;
        }
        // Csak a pályamenüket rendezi (legalább két sor a pályalistából); a LINQ-rendezés stabil.
        if (rows.Count(row => Rank(row) != int.MaxValue) < 2) return;
        var sorted = rows.OrderBy(Rank).ToList();
        if (!sorted.SequenceEqual(rows))
        {
            items.Clear();
            foreach (var row in sorted) items.Add(row);
        }
        var numbered = NumberVoteRows(instance, sorted);
        instance.GetType().GetMethod("Display", Type.EmptyTypes)?.Invoke(instance, null);
        if (numbered) ShowVoteNumberHint(player);
    }

    private static string MenuRowName(string? text) => VoteMenuRows.RowName(text);

    // A RockTheVote pályalistája (név:workshop-azonosító soronként, a gyűjtemény sorrendjében); változáskor újraolvassa.
    private string[] MapOrder()
    {
        try
        {
            var path = Path.GetFullPath(Path.Combine(ModuleDirectory, "..", "RockTheVote", "maplist.txt"));
            if (!File.Exists(path)) return _mapOrder;
            var stamp = File.GetLastWriteTimeUtc(path);
            if (stamp == _mapOrderStamp) return _mapOrder;
            _mapOrderStamp = stamp;
            _mapOrder = File.ReadAllLines(path)
                .Select(line => line.Trim())
                .Where(line => line.Length > 0 && !line.StartsWith("//"))
                .Select(line => line.Split(':')[0].Trim())
                .Where(name => name.Length > 0)
                .ToArray();
        }
        catch (Exception)
        {
            // A sorrend nélkül is megy (a szavazó sorrendjében).
        }
        return _mapOrder;
    }

    private List<MethodInfo> VoteMenuMethods()
    {
        if (_voteMenuActive is { Count: > 0 }) return _voteMenuActive;
        _voteMenuActive = AppDomain.CurrentDomain.GetAssemblies()
            .Select(assembly =>
            {
                try
                {
                    return assembly.GetType("CS2MenuManager.API.Class.MenuManager", false);
                }
                catch (Exception)
                {
                    return null;
                }
            })
            .Where(type => type != null)
            .Select(type => type!.GetMethod("GetActiveMenu", BindingFlags.Public | BindingFlags.Static, new[] { typeof(CCSPlayerController) }))
            .Where(method => method != null)
            .Cast<MethodInfo>()
            .ToList();
        return _voteMenuActive;
    }
}

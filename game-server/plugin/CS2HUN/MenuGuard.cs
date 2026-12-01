// Egységes menüvezérlés: a menüőr (a tulajdonos kérése, 2026-12-01: minden menü egyformán működjön, és választás közben
// a karakter ne mozogjon).
//
// A gombkiosztás és a fagyasztás a szerver beállítása (game-server/configs/menu_controls.json; a telepítő írja a
// MenuManagerCore és a CS2MenuManager beállításába, docs/1v1-szerver.md): W/S mozgás, A/D lapozás, E kiválasztás,
// Shift vissza, R kilépés. A CS2HUN saját menüi (!ws, !guns) mindig a WASD-menüt kérik (SkinMenu.cs, NewSkinMenu).
//
// Egy dolgot a beállítás nem old meg: két könyvtár menüje egyszerre is nyitva lehet (pl. valaki a !knife menüben van,
// amikor a pálya végi szavazás megnyílik). Ilyenkor mindkettő ugyanarra a gombra lépne, és felváltva rajzolnának a
// képernyő közepére. Az őr ötödmásodpercenként megnézi: ha a játékosnak szavazómenüje (CS2MenuManager) van nyitva, a
// másikat (MenuManagerCore) bezárja, és a chatben szól. A szavazás elsőbbséget kap, mert az időre megy.
using System.Reflection;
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

    private void LoadMenuGuard()
    {
        AddTimer(0.2f, () =>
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
        }, TimerFlags.REPEAT);
    }

    private void MenuGuardTick()
    {
        if (!MapReady) return;
        ResolveMenuApi();
        if (_menuApi == null || _menuApiHasOpened == null || _menuApiClose == null) return;
        var voteMenu = VoteMenuMethods();
        if (voteMenu.Count == 0) return;
        foreach (var player in HumanPlayers())
        {
            if (!VoteMenuOpen(voteMenu, player)) continue;
            if (_menuApiHasOpened.Invoke(_menuApi, new object?[] { player }) is not true) continue;
            _menuApiClose.Invoke(_menuApi, new object?[] { player });
            player.PrintToChat(Msg("cs2hun.menu_closed_for_vote"));
        }
    }

    private static bool VoteMenuOpen(List<MethodInfo> methods, CCSPlayerController player)
    {
        foreach (var method in methods)
        {
            try
            {
                if (method.Invoke(null, new object?[] { player }) != null) return true;
            }
            catch (Exception)
            {
                // A másik példány még válaszolhat.
            }
        }
        return false;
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

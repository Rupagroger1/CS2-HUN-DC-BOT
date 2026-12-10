// A WeaponPaints memóriája a !ws-hez (2026-12-04, a tulajdonos: „kétszer is kiírja a chatbe, hogy Skinek frissítve, és
// tényleg olyan, mintha kétszer cserélné a skint”).
//
// A WeaponPaints (build-466) wp_refresh parancsa a háttérben kezdi el betölteni az adatbázisból a játékos skinjeit, de a
// fegyvert rögtön, még a régi adattal adja újra; ezért kérte a !ws eddig kétszer (a második már az újjal), és ezért írta
// ki kétszer a „Skinek frissítve” sort. Itt a plugin maga tölti be a WeaponPaints memóriájába az új skint (a WeaponPaints
// saját GetPlayerData-jával), és csak utána kér egyetlen wp_refresh-t. „Alap” választásakor a WeaponPaints memóriájából
// is törli a fegyver skinjét (a betöltés csak hozzáad, nem töröl: eddig a régi skin a pálya végéig rajta maradt).
//
// A WeaponPaints belső részeit futás közben, név szerint keresi meg (a repóba nem kerül idegen bináris). Ha egy új
// WeaponPaints-változatban nincsenek meg, a !ws a régi, kétszeri frissítéssel működik tovább.
using System.Collections;
using System.Reflection;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Events;
using CounterStrikeSharp.API.Modules.Utils;

namespace CS2HUN;

internal static class WeaponPaintsBridge
{
    private const BindingFlags Any = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static | BindingFlags.Instance;

    // A betöltött WeaponPaints fő osztálya (újratöltés után a legutóbbi, amelyikben már van WeaponSync).
    private static Type? MainType()
    {
        foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies().Reverse())
        {
            if (assembly.GetName().Name != "WeaponPaints") continue;
            var type = assembly.GetType("WeaponPaints.WeaponPaints");
            if (type?.GetField("WeaponSync", Any)?.GetValue(null) != null) return type;
        }
        return null;
    }

    // A játékos skinjei az adatbázisból a WeaponPaints memóriájába; null, ha a WeaponPaints nem érhető el így.
    public static Task? LoadPlayer(CCSPlayerController player)
    {
        try
        {
            var main = MainType();
            var sync = main?.GetField("WeaponSync", Any)?.GetValue(null);
            var load = sync?.GetType().GetMethod("GetPlayerData", Any);
            var infoType = main?.Assembly.GetType("WeaponPaints.PlayerInfo");
            if (sync == null || load == null || infoType == null) return null;
            var info = Activator.CreateInstance(infoType)!;
            void Set(string name, object? value) => infoType.GetProperty(name, Any)?.SetValue(info, value);
            Set("UserId", player.UserId);
            Set("Slot", player.Slot);
            Set("Index", (int)player.Index);
            Set("SteamId", player.SteamID.ToString());
            Set("Name", player.PlayerName);
            Set("IpAddress", player.IpAddress?.Split(':')[0]);
            return load.Invoke(sync, new[] { info }) as Task;
        }
        catch (Exception)
        {
            return null;
        }
    }

    // Kettős fegyver-előhúzás (2026-12-06, a tulajdonos: „a játékos sok esetben kétszer veszi elő ugyanazt a fegyvert
    // spawnolás után … a fegyverelővétel minden esetben pontosan egyszer történjen meg”): a WeaponPaints (build-466) minden
    // kiosztott fegyverre KÉTSZER teszi rá a skint: egyszer rögtön (a GiveNamedItem utáni horogban, OnGiveNamedItemPost), és
    // egyszer egy szerverütemmel később is (OnEntitySpawned → NextWorldUpdate → GivePlayerWeaponSkin). Mindkétszer új
    // tárgy-azonosítót (ItemID) ad és újra beállítja a modellt (SetBodygroup); ha a második a fegyver kézbe kerülése után
    // ér a játékos gépére, a játék újra előveszi a fegyvert. A saját arénában minden fegyver GiveNamedItem-mel jön (a
    // CS2HUN-tól vagy a WeaponPaints-től), így az első rátétel elég: a késleltetett másodikat (az OnEntitySpawned-figyelőt)
    // kivesszük. true: kivéve (vagy már nem volt bent); false: a WeaponPaints nem érhető el így (akkor marad a régi).
    public static bool DisableDeferredSkin()
    {
        try
        {
            var main = MainType();
            var instance = main?.GetProperty("Instance", Any)?.GetValue(null) as BasePlugin;
            var method = main?.GetMethod("OnEntityCreated", Any, new[] { typeof(CEntityInstance) });
            if (instance == null || method == null) return false;
            var handler = Delegate.CreateDelegate(typeof(Listeners.OnEntitySpawned), instance, method);
            instance.RemoveListener((Listeners.OnEntitySpawned)handler);
            // Ellenőrzés: a CounterStrikeSharp a figyelőket a kezelő szerint tartja nyilván (BasePlugin.Listeners).
            if (typeof(BasePlugin).GetField("Listeners", Any)?.GetValue(instance) is IDictionary listeners) return !listeners.Contains(handler);
            return true;
        }
        catch (Exception)
        {
            return false;
        }
    }

    // Kés a kézben / kétszeri előhúzás (2026-12-06, a tulajdonos: „am_winterbound pályán ritkán még előfordul, hogy először a
    // kést veszi elő, vagy … kétszer veszi elő a fegyvert … azt szeretném, hogy ezeket 100% ne csinálja”): a WeaponPaints
    // minden kés felvételekor (item_pickup → GiveOnItemPickup) minden fegyverre újra ráteszi a skint, és ha a kés az egyetlen
    // tárgy (késkör, vagy a pálya adott kést születéskor), ad egy USP-t, a kést megöli és újat ad, majd a játékos gépének
    // „slot3”-at küld: ez a ping miatt a kör fegyvere után is odaérhet (kés kerül a kézbe), és a kés/pisztoly/fegyver többször
    // kerül elő. A saját arénában minden tárgy GiveNamedItem-mel jön, és a skint (a kés típusát is) a GiveNamedItem utáni
    // horog (OnGiveNamedItemPost) már rátette, mielőtt a gép látná: a felvételkori ismétlés felesleges, kivesszük.
    // true: kivéve (vagy már nem volt bent); false: a WeaponPaints nem érhető el így (akkor marad a régi).
    public static bool DisableKnifePickupRefresh()
    {
        try
        {
            var main = MainType();
            var instance = main?.GetProperty("Instance", Any)?.GetValue(null) as BasePlugin;
            var method = main?.GetMethod("OnItemPickup", Any, new[] { typeof(EventItemPickup), typeof(GameEventInfo) });
            if (instance == null || method == null) return false;
            var handler = (BasePlugin.GameEventHandler<EventItemPickup>)Delegate.CreateDelegate(typeof(BasePlugin.GameEventHandler<EventItemPickup>), instance, method);
            instance.DeregisterEventHandler(handler, HookMode.Post);
            // Ellenőrzés: a CounterStrikeSharp az eseménykezelőket a kezelő szerint tartja nyilván (BasePlugin.Handlers).
            return !instance.Handlers.ContainsKey(handler);
        }
        catch (Exception)
        {
            return false;
        }
    }

    // A játékos kesztyű-skinje a WeaponPaints memóriájában az adott oldalon (a tárgy azonosítója): 0, ha nincs; null, ha a
    // WeaponPaints nem olvasható így. A párbaj tárgyainak időzítéséhez (ArenaRules.LoadoutDelayFor).
    public static ushort? GloveOf(int slot, CsTeam team)
    {
        try
        {
            if (MainType()?.GetField("GPlayersGlove", Any)?.GetValue(null) is not IDictionary players) return null;
            if (players[slot] is not IDictionary teams) return 0;
            return teams[team] is ushort glove ? glove : (ushort)0;
        }
        catch (Exception)
        {
            return null;
        }
    }

    // A fegyver skinje kikerül a WeaponPaints memóriájából (mindkét oldalon): „Alap”.
    public static void ForgetSkin(int slot, int defindex)
    {
        try
        {
            if (MainType()?.GetField("GPlayerWeaponsInfo", Any)?.GetValue(null) is not IDictionary players || players[slot] is not IDictionary teams) return;
            foreach (var team in teams.Values)
            {
                (team as IDictionary)?.Remove(defindex);
            }
        }
        catch (Exception)
        {
            // Csak a memória: a pálya végén úgyis újratölt.
        }
    }
}

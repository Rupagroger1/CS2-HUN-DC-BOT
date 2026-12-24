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
using CounterStrikeSharp.API.Modules.Memory.DynamicFunctions;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;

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

    // Fent van-e (betöltve) a WeaponPaints. A próbaüzemben (test-mode csak-sajat, 2026-12-21) félre van téve.
    public static bool Loaded => MainType() != null;

    // A játékos skinjei az adatbázisból a WeaponPaints memóriájába; null, ha a WeaponPaints nem érhető el így. A játékos
    // adatai itt, a hívó (fő) szálon kerülnek ki; maga a betöltés háttérszálon fut: a WeaponPaints GetPlayerData-ja az
    // adatbázist szinkron lekérdezésekkel olvassa, a fő szálon a szerver képkockáit tartaná fel.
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
            var args = new[] { info };
            return Task.Run(() => load.Invoke(sync, args) as Task ?? Task.CompletedTask);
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

    // A játékos kesztyűje a WeaponPaints szerint az adott oldalon: típus és festés (a GPlayerWeaponsInfo-ból, ahonnan a
    // WeaponPaints is veszi). null: nincs kesztyűje ezen az oldalon. Ha a festése nem olvasható, Paint 0 (a döntés ekkor a
    // WeaponPaints-re hagyja, ArenaRules.GloveAtSpawn).
    public static ArenaRules.GloveLook? WantedGlove(int slot, CsTeam team)
    {
        if (GloveOf(slot, team) is not { } def || def == 0) return null;
        try
        {
            if (MainType()?.GetField("GPlayerWeaponsInfo", Any)?.GetValue(null) is IDictionary players
                && players[slot] is IDictionary teams && teams[team] is IDictionary weapons && weapons[(int)def] is { } info)
            {
                var type = info.GetType();
                return new ArenaRules.GloveLook(def,
                    type.GetProperty("Paint", Any)?.GetValue(info) is int paint ? paint : 0,
                    type.GetProperty("Seed", Any)?.GetValue(info) is int seed ? seed : 0,
                    type.GetProperty("Wear", Any)?.GetValue(info) is float wear ? wear : 0f);
            }
        }
        catch (Exception)
        {
            // Lent: festés nélkül.
        }
        return new ArenaRules.GloveLook(def, 0, 0, 0f);
    }

    // A játékos ügynökmodellje a WeaponPaints szerint az adott oldalon, ahogy a WeaponPaints beállítaná
    // („agents/models/….vmdl”, GivePlayerAgent); null: nincs (a játék adja a modellt).
    public static string? WantedAgent(int slot, CsTeam team) => AgentOf(slot, team) is { } model ? $"agents/models/{model}.vmdl" : null;

    // Ugyanez, ahogy az adatbázisban áll („tm_phoenix/tm_phoenix_variantg”).
    public static string? AgentOf(int slot, CsTeam team)
    {
        try
        {
            if (MainType()?.GetField("GPlayersAgent", Any)?.GetValue(null) is not IDictionary players || players[slot] is not { } agents) return null;
            var type = agents.GetType();
            // (string? CT, string? T): futás közben Item1 = CT, Item2 = T.
            var model = type.GetField(team == CsTeam.CounterTerrorist ? "Item1" : "Item2")?.GetValue(agents) as string;
            return string.IsNullOrEmpty(model) ? null : model;
        }
        catch (Exception)
        {
            return null;
        }
    }

    // Az ügynök kikerül a WeaponPaints memóriájából az adott oldalon („Gyári ügynök”): a betöltés az üreset nem írja felül.
    public static void ForgetAgent(int slot, CsTeam team)
    {
        try
        {
            if (MainType()?.GetField("GPlayersAgent", Any)?.GetValue(null) is not IDictionary players || players[slot] is not { } agents) return;
            agents.GetType().GetField(team == CsTeam.CounterTerrorist ? "Item1" : "Item2")?.SetValue(agents, null);
            players[slot] = agents;
        }
        catch (Exception)
        {
            // Csak a memória: újracsatlakozáskor úgyis újratölt.
        }
    }

    // A játékos kése a WeaponPaints memóriájából („weapon_knife_karambit”); null: gyári, vagy most nem olvasható.
    public static string? KnifeOf(int slot)
    {
        try
        {
            if (MainType()?.GetField("GPlayersKnife", Any)?.GetValue(null) is not IDictionary players || players[slot] is not IDictionary teams) return null;
            return teams.Values.OfType<string>().FirstOrDefault(knife => knife.Length > 0 && knife != SkinCatalog.DefaultKnife);
        }
        catch (Exception)
        {
            return null;
        }
    }

    // A WeaponPaints tulajdonság-író függvénye (CAttributeList_SetOrAddAttributeValueByName, a saját gamedata-jából): ezzel
    // írja a kesztyű festését („set item texture prefab / seed / wear”). null: nem érhető el így.
    public static Action<nint, string, float>? AttributeSetter()
    {
        try
        {
            var field = MainType()?.GetField("CAttributeListSetOrAddAttributeValueByName", Any);
            if (field?.GetValue(null) is not MemoryFunctionVoid<nint, string, float> function) return null;
            return (handle, name, value) => function.Invoke(handle, name, value);
        }
        catch (Exception)
        {
            return null;
        }
    }

    // A WeaponPaints születéskori lépései (OnPlayerSpawn: zenekészlet, ügynök, a következő képkockán kesztyű, kitűző), hogy
    // a CS2HUN hívhassa őket egyenként (SpawnLook.cs).
    public sealed class SpawnParts
    {
        public required BasePlugin Instance { get; init; }
        public required BasePlugin.GameEventHandler<EventPlayerSpawn> Handler { get; init; }
        public required Action<CCSPlayerController> MusicKit { get; init; }
        public required Action<CCSPlayerController> Agent { get; init; }
        public required Action<CCSPlayerController> Gloves { get; init; }
        public required Action<CCSPlayerController> Pin { get; init; }
        // A WeaponPaints OnPlayerSpawn-ja semmit nem csinál, ha a kés és a kesztyű is ki van kapcsolva a beállításában.
        public required Func<bool> Enabled { get; init; }
    }

    private static SpawnParts? ResolveSpawnParts()
    {
        var main = MainType();
        var instance = main?.GetProperty("Instance", Any)?.GetValue(null) as BasePlugin;
        var spawn = main?.GetMethod("OnPlayerSpawn", Any, new[] { typeof(EventPlayerSpawn), typeof(GameEventInfo) });
        var music = main?.GetMethod("GivePlayerMusicKit", Any, new[] { typeof(CCSPlayerController) });
        var agent = main?.GetMethod("GivePlayerAgent", Any, new[] { typeof(CCSPlayerController) });
        var gloves = main?.GetMethod("GivePlayerGloves", Any, new[] { typeof(CCSPlayerController) });
        var pin = main?.GetMethod("GivePlayerPin", Any, new[] { typeof(CCSPlayerController) });
        var config = main?.GetProperty("Config", Any);
        if (instance == null || spawn == null || music == null || agent == null || gloves == null || pin == null || config == null) return null;
        Action<CCSPlayerController> Bind(MethodInfo method) => method.IsStatic
            ? (Action<CCSPlayerController>)Delegate.CreateDelegate(typeof(Action<CCSPlayerController>), method)
            : (Action<CCSPlayerController>)Delegate.CreateDelegate(typeof(Action<CCSPlayerController>), instance, method);
        bool Enabled()
        {
            var additional = config.GetValue(instance) is { } cfg ? cfg.GetType().GetProperty("Additional", Any)?.GetValue(cfg) : null;
            if (additional == null) return true;
            var type = additional.GetType();
            return !(type.GetProperty("KnifeEnabled", Any)?.GetValue(additional) is false
                && type.GetProperty("GloveEnabled", Any)?.GetValue(additional) is false);
        }
        return new SpawnParts
        {
            Instance = instance,
            Handler = (BasePlugin.GameEventHandler<EventPlayerSpawn>)Delegate.CreateDelegate(
                typeof(BasePlugin.GameEventHandler<EventPlayerSpawn>), instance, spawn),
            MusicKit = Bind(music),
            Agent = Bind(agent),
            Gloves = Bind(gloves),
            Pin = Bind(pin),
            Enabled = Enabled,
        };
    }

    // A WeaponPaints születéskori eseménykezelője ki, a lépései a CS2HUN-hoz (SpawnLook.cs). null: a WeaponPaints nem
    // érhető el így (akkor a sajátja marad, a régi módon).
    public static SpawnParts? TakeOverSpawn()
    {
        try
        {
            var parts = ResolveSpawnParts();
            if (parts == null) return null;
            parts.Instance.DeregisterEventHandler(parts.Handler, HookMode.Post);
            // Ellenőrzés: a CounterStrikeSharp az eseménykezelőket a kezelő szerint tartja nyilván (BasePlugin.Handlers).
            return parts.Instance.Handlers.ContainsKey(parts.Handler) ? null : parts;
        }
        catch (Exception)
        {
            return null;
        }
    }

    // Még ugyanaz a WeaponPaints fut-e, amelyiktől átvettük (újratöltés után az új a sajátját futtatná, a régi már nem él).
    public static bool StillCurrent(SpawnParts parts)
    {
        try
        {
            return ReferenceEquals(MainType()?.GetProperty("Instance", Any)?.GetValue(null), parts.Instance);
        }
        catch (Exception)
        {
            return false;
        }
    }

    // A WeaponPaints születéskori eseménykezelője vissza (a CS2HUN leállásakor), ha a WeaponPaints még ugyanaz.
    public static void GiveBackSpawn(SpawnParts parts)
    {
        try
        {
            if (MainType()?.GetProperty("Instance", Any)?.GetValue(null) is not BasePlugin current || !ReferenceEquals(current, parts.Instance)) return;
            if (!parts.Instance.Handlers.ContainsKey(parts.Handler)) parts.Instance.RegisterEventHandler(parts.Handler, HookMode.Post);
        }
        catch (Exception)
        {
            // Leálláskor: nincs mit tenni.
        }
    }

    // A fegyver mostani skinje (festék) a WeaponPaints memóriájából; null: nincs, vagy most nem olvasható.
    public static int? SkinOf(int slot, int defindex)
    {
        try
        {
            if (MainType()?.GetField("GPlayerWeaponsInfo", Any)?.GetValue(null) is not IDictionary players || players[slot] is not IDictionary teams) return null;
            foreach (var team in teams.Values)
            {
                if ((team as IDictionary)?[defindex] is { } info && info.GetType().GetProperty("Paint", Any)?.GetValue(info) is int paint and > 0) return paint;
            }
        }
        catch (Exception)
        {
            // Csak kijelzés: a menüben ilyenkor nincs megjelölt skin.
        }
        return null;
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

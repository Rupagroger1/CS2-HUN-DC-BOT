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

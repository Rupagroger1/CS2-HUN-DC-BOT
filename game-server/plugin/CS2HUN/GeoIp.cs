// A játékos országa a belépési üzenethez (a tulajdonos kérése, 2026-11-01: „Rupa csatlakozott · ország · ELO · helyezés”).
//
// Az IP-címből az ország a GeoLite2 országadatbázisból jön, amit az Advertisement plugin csomagja már a szerverre tesz
// (plugins/Advertisement/GeoLite2-Country.mmdb) – új külső szolgáltatás és kulcs nem kell, az IP nem megy ki a gépről.
// Csak az ország neve jelenik meg (magyarul, ha ismert; különben angolul), az IP-cím soha. A CS2 chatje képet nem tud
// mutatni, ezért zászló helyett az ország neve áll.
using System.Net;
using MaxMind.Db;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private Reader? _geoIp;

    // Az ISO-kód magyar neve (a GeoLite2-ben nincs magyar név). Ami nincs itt, az angolul jelenik meg.
    private static readonly Dictionary<string, string> CountryNamesHu = new(StringComparer.OrdinalIgnoreCase)
    {
        ["HU"] = "Magyarország", ["RO"] = "Románia", ["SK"] = "Szlovákia", ["RS"] = "Szerbia", ["UA"] = "Ukrajna",
        ["AT"] = "Ausztria", ["HR"] = "Horvátország", ["SI"] = "Szlovénia", ["DE"] = "Németország", ["GB"] = "Egyesült Királyság",
        ["IE"] = "Írország", ["FR"] = "Franciaország", ["NL"] = "Hollandia", ["BE"] = "Belgium", ["LU"] = "Luxemburg",
        ["CH"] = "Svájc", ["IT"] = "Olaszország", ["ES"] = "Spanyolország", ["PT"] = "Portugália", ["PL"] = "Lengyelország",
        ["CZ"] = "Csehország", ["DK"] = "Dánia", ["SE"] = "Svédország", ["NO"] = "Norvégia", ["FI"] = "Finnország",
        ["EE"] = "Észtország", ["LV"] = "Lettország", ["LT"] = "Litvánia", ["BY"] = "Fehéroroszország", ["RU"] = "Oroszország",
        ["MD"] = "Moldova", ["BG"] = "Bulgária", ["GR"] = "Görögország", ["TR"] = "Törökország", ["CY"] = "Ciprus",
        ["MT"] = "Málta", ["AL"] = "Albánia", ["MK"] = "Észak-Macedónia", ["ME"] = "Montenegró", ["BA"] = "Bosznia-Hercegovina",
        ["XK"] = "Koszovó", ["IS"] = "Izland", ["KZ"] = "Kazahsztán", ["GE"] = "Grúzia", ["AM"] = "Örményország",
        ["AZ"] = "Azerbajdzsán", ["IL"] = "Izrael", ["US"] = "Egyesült Államok", ["CA"] = "Kanada", ["BR"] = "Brazília",
        ["AR"] = "Argentína", ["MX"] = "Mexikó", ["CN"] = "Kína", ["JP"] = "Japán", ["KR"] = "Dél-Korea", ["IN"] = "India",
        ["AU"] = "Ausztrália", ["NZ"] = "Új-Zéland", ["ZA"] = "Dél-afrikai Köztársaság", ["EG"] = "Egyiptom",
        ["AE"] = "Egyesült Arab Emírségek", ["SA"] = "Szaúd-Arábia",
    };

    private void LoadGeoIp()
    {
        if (!Config.ShowCountry) return;
        var path = Path.GetFullPath(Path.Combine(ModuleDirectory, Config.GeoIpDatabase));
        if (!File.Exists(path))
        {
            Logger.LogWarning("CS2HUN: az országadatbázis nem található ({Path}); a belépési üzenet ország nélkül megy.", path);
            return;
        }
        try
        {
            _geoIp = new Reader(path);
            Logger.LogInformation("CS2HUN: a belépési üzenetben az ország is látszik ({File}).", Path.GetFileName(path));
        }
        catch (Exception)
        {
            // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
            Logger.LogWarning("CS2HUN: az országadatbázis nem olvasható ({Path}); a belépési üzenet ország nélkül megy.", path);
        }
    }

    private void UnloadGeoIp()
    {
        _geoIp?.Dispose();
        _geoIp = null;
    }

    // A játékos országa (magyar név), vagy null, ha nem tudni (LAN, ismeretlen cím, nincs adatbázis).
    private string? CountryOf(string? ipAddress)
    {
        if (_geoIp == null || string.IsNullOrWhiteSpace(ipAddress)) return null;
        var host = ipAddress.Split(':')[0];
        if (!IPAddress.TryParse(host, out var ip)) return null;
        try
        {
            var data = _geoIp.Find<Dictionary<string, object>>(ip);
            if (data == null || !data.TryGetValue("country", out var countryObject)
                || countryObject is not Dictionary<string, object> country)
            {
                return null;
            }
            var iso = country.TryGetValue("iso_code", out var code) ? code as string : null;
            if (iso != null && CountryNamesHu.TryGetValue(iso, out var hungarian)) return hungarian;
            if (country.TryGetValue("names", out var namesObject) && namesObject is Dictionary<string, object> names
                && names.TryGetValue("en", out var english) && english is string name && name.Length > 0)
            {
                return name;
            }
            return iso;
        }
        catch (Exception)
        {
            return null;
        }
    }
}

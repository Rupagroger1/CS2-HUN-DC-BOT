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
    // Az olvasó (MaxMind.Db Reader) „object”-ként: a MaxMind-típusokat csak az OpenGeoIp és a LookupCountry használja,
    // mindkettő hibakezelés mögött – ha a könyvtárral bármi gond lenne, csak az ország marad el a belépési üzenetből.
    private object? _geoIp;
    private bool _geoIpTried;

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

    // Az első belépéskor nyitja meg (nem a plugin betöltésekor): az indulást semmi nem lassítja vagy zavarja.
    private void LoadGeoIp()
    {
        if (_geoIpTried || !Config.ShowCountry) return;
        _geoIpTried = true;
        string path;
        try
        {
            path = Path.GetFullPath(Path.Combine(ModuleDirectory, Config.GeoIpDatabase));
        }
        catch (Exception)
        {
            return;
        }
        if (!File.Exists(path))
        {
            Logger.LogWarning("CS2HUN: az országadatbázis nem található ({Path}); a belépési üzenet ország nélkül megy.", path);
            return;
        }
        try
        {
            _geoIp = OpenGeoIp(path);
            Logger.LogInformation("CS2HUN: a belépési üzenetben az ország is látszik ({File}).", Path.GetFileName(path));
        }
        catch (Exception)
        {
            // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
            Logger.LogWarning("CS2HUN: az országadatbázis nem olvasható ({Path}); a belépési üzenet ország nélkül megy.", path);
        }
    }

    // Külön metódusban, hogy a MaxMind-könyvtár csak itt (a hívó hibakezelése mögött) töltődjön be.
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    private static object OpenGeoIp(string path) => new Reader(path);

    private void UnloadGeoIp()
    {
        try
        {
            (_geoIp as IDisposable)?.Dispose();
        }
        catch (Exception)
        {
            // A leálláskor nem számít.
        }
        _geoIp = null;
        _geoIpTried = false;
    }

    // A játékos országa (magyar név), vagy null, ha nem tudni (LAN, ismeretlen cím, nincs adatbázis). Soha nem dob hibát.
    private string? CountryOf(string? ipAddress)
    {
        try
        {
            LoadGeoIp();
            if (_geoIp == null || string.IsNullOrWhiteSpace(ipAddress)) return null;
            var host = ipAddress.Split(':')[0];
            if (!IPAddress.TryParse(host, out var ip)) return null;
            var iso = LookupCountry(_geoIp, ip, out var english);
            if (iso != null && CountryNamesHu.TryGetValue(iso, out var hungarian)) return hungarian;
            return english ?? iso;
        }
        catch (Exception)
        {
            return null;
        }
    }

    // Az ISO-kód és az angol név az adatbázisból (külön metódus: a MaxMind-típusok csak itt kellenek).
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    private static string? LookupCountry(object reader, IPAddress ip, out string? english)
    {
        english = null;
        var data = ((Reader)reader).Find<Dictionary<string, object>>(ip);
        if (data == null || !data.TryGetValue("country", out var countryObject)
            || countryObject is not Dictionary<string, object> country)
        {
            return null;
        }
        if (country.TryGetValue("names", out var namesObject) && namesObject is Dictionary<string, object> names
            && names.TryGetValue("en", out var englishObject) && englishObject is string name && name.Length > 0)
        {
            english = name;
        }
        return country.TryGetValue("iso_code", out var code) ? code as string : null;
    }
}

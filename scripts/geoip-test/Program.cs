// A saját országadatbázis-olvasó (MmdbReader) próbája a valódi GeoLite2-Country.mmdb-n:
// 1. sok véletlen (és néhány ismert) IP-címre ugyanazt adja-e, mint a MaxMind hivatalos könyvtára;
// 2. sérült, levágott vagy szemét fájlnál csak közönséges kivételt dob (nem akad el, nem omlik össze).
using System.Diagnostics;
using System.Net;
using CS2HUN;
using MaxMind.Db;

if (args.Length < 1 || !File.Exists(args[0]))
{
    Console.Error.WriteLine("Használat: dotnet run --project scripts/geoip-test -- <GeoLite2-Country.mmdb>");
    return 2;
}
var bytes = File.ReadAllBytes(args[0]);
var failures = 0;
void Check(string name, bool ok, string detail = "")
{
    Console.WriteLine($"{(ok ? "PASS" : "FAIL")}  {name}{(ok || detail.Length == 0 ? "" : $"  -> {detail}")}");
    if (!ok) failures++;
}

var own = new MmdbReader(bytes);
using var reference = new Reader(new MemoryStream(bytes));

(string? Iso, string? English) Expected(IPAddress ip)
{
    var data = reference.Find<Dictionary<string, object>>(ip);
    if (data == null) return (null, null);
    var country = (data.GetValueOrDefault("country") ?? data.GetValueOrDefault("registered_country")) as Dictionary<string, object>;
    if (country == null) return (null, null);
    var names = country.GetValueOrDefault("names") as Dictionary<string, object>;
    return (country.GetValueOrDefault("iso_code") as string, names?.GetValueOrDefault("en") as string);
}

// Ismert címek: nyilvános DNS-ek, magyar szolgáltatói tartomány, belső és szélső címek, IPv6.
var known = new[] { "8.8.8.8", "1.1.1.1", "9.9.9.9", "195.228.240.1", "81.182.1.1", "136.243.151.176", "127.0.0.1",
    "10.0.0.1", "192.168.1.1", "0.0.0.0", "255.255.255.255", "2001:4860:4860::8888", "2a00:1450:4001::1", "::1", "::ffff:8.8.8.8" };
var mismatches = new List<string>();
foreach (var text in known)
{
    var ip = IPAddress.Parse(text);
    var got = own.Country(ip);
    var want = Expected(ip.IsIPv4MappedToIPv6 ? ip.MapToIPv4() : ip);
    if (got != want) mismatches.Add($"{text}: saját {got}, MaxMind {want}");
}
Check("ismert címek: ugyanaz, mint a MaxMind könyvtáráé", mismatches.Count == 0, string.Join("; ", mismatches));
Check("8.8.8.8 -> US", own.Country(IPAddress.Parse("8.8.8.8")).Iso == "US", own.Country(IPAddress.Parse("8.8.8.8")).ToString());
Check("belső cím (10.0.0.1, 127.0.0.1) -> nincs ország", own.Country(IPAddress.Parse("10.0.0.1")).Iso == null
    && own.Country(IPAddress.Parse("127.0.0.1")).Iso == null);

var random = new Random(20261102);
var sw = Stopwatch.StartNew();
var found = 0;
mismatches.Clear();
for (var i = 0; i < 20000; i++)
{
    var raw = new byte[i % 10 == 0 ? 16 : 4];
    random.NextBytes(raw);
    if (raw.Length == 16) { raw[0] = 0x2a; raw[1] = (byte)(raw[1] & 0x0f); }
    var ip = new IPAddress(raw);
    var got = own.Country(ip);
    var want = Expected(ip);
    if (got.Iso != null) found++;
    if (got != want && mismatches.Count < 5) mismatches.Add($"{ip}: saját {got}, MaxMind {want}");
}
sw.Stop();
Check($"20 000 véletlen cím (ebből {found} országgal): ugyanaz, mint a MaxMind könyvtáráé", mismatches.Count == 0 && found > 10000,
    string.Join("; ", mismatches));
Check($"gyors: 20 000 keresés {sw.ElapsedMilliseconds} ms alatt", sw.ElapsedMilliseconds < 10000);

// Sérült fájlok: csak közönséges kivétel jöhet (a plugin elkapja), és nem akadhat el.
bool OnlyManagedErrors(byte[] data)
{
    try
    {
        var reader = new MmdbReader(data);
        for (var i = 0; i < 2000; i++)
        {
            var raw = new byte[4];
            random.NextBytes(raw);
            try { reader.Country(new IPAddress(raw)); }
            catch (Exception) { }
        }
        return true;
    }
    catch (Exception)
    {
        return true;
    }
}
Check("üres fájl: kivétel, nem összeomlás", OnlyManagedErrors(Array.Empty<byte>()));
Check("szemét: kivétel, nem összeomlás", OnlyManagedErrors(Enumerable.Range(0, 100000).Select(_ => (byte)random.Next(256)).ToArray()));
Check("levágott fájl (csak a vége): kivétel vagy semmi", OnlyManagedErrors(bytes[^4000..]));
var corrupt = (byte[])bytes.Clone();
for (var i = 0; i < 20000; i++) corrupt[random.Next(corrupt.Length - 300)] = (byte)random.Next(256);
var corruptWatch = Stopwatch.StartNew();
Check("szétrongált fájl (20 000 véletlen bájt): csak kivétel, és nem akad el", OnlyManagedErrors(corrupt) && corruptWatch.ElapsedMilliseconds < 30000,
    $"{corruptWatch.ElapsedMilliseconds} ms");
var noMarker = (byte[])bytes.Clone();
for (var i = noMarker.Length - 300; i < noMarker.Length; i++) noMarker[i] = 0;
var noMarkerError = false;
try { _ = new MmdbReader(noMarker); } catch (InvalidDataException) { noMarkerError = true; }
Check("metaadat nélküli fájl: érthető hiba (InvalidDataException)", noMarkerError);

Console.WriteLine(failures == 0 ? "\nMinden próba rendben." : $"\n{failures} hiba");
return failures == 0 ? 0 : 1;

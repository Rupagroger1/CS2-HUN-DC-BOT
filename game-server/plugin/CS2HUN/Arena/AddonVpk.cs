// A Workshop-csomagok (VPK) tartalomjegyzékének olvasása, a CounterStrikeSharp-tól függetlenül (scripts/arena-core-test
// kamu VPK-val próbálja). A neon tábla (BrandModel.cs) csak akkor kerül ki, ha a szerver letöltött csomagjában tényleg
// benne van a modell: különben a játékosok a helyén egy piros „ERROR” modellt látnának.
//
// A VPK fejléce: 0x55AA1234, verzió (1 vagy 2), a tartalomjegyzék mérete; a jegyzék a fejléc után (v1: 12, v2: 28 bájt).
// A jegyzék: kiterjesztés\0, alatta mappák\0, alattuk fájlnevek\0 + 18 bájt (CRC 4, előtöltött bájtok száma 2, archívum 2,
// eltolás 4, hossz 4, lezáró 2) + az előtöltött bájtok; minden szint végén egy üres név. A gyökérmappa neve „ ” (szóköz).
using System.Text;
using System.Text.RegularExpressions;

namespace CS2HUN.Arena;

internal static class AddonVpk
{
    private const uint Signature = 0x55AA1234;

    // A tartalomjegyzék (fejléc + jegyzék) mérete a fejlécből; 0, ha ez nem VPK.
    public static int HeaderAndTreeSize(byte[] header)
    {
        if (header.Length < 12 || BitConverter.ToUInt32(header, 0) != Signature) return 0;
        var version = BitConverter.ToUInt32(header, 4);
        var tree = BitConverter.ToUInt32(header, 8);
        var start = version switch { 1 => 12, 2 => 28, _ => -1 };
        if (start < 0 || tree > 256 * 1024 * 1024) return 0;
        return start + (int)tree;
    }

    // A bekapcsolt Workshop-csomagok azonosítói a MultiAddonManager beállítófájljából (mm_extra_addons "123,456").
    public static IReadOnlyList<string> MountedIds(string config)
    {
        var line = Regex.Matches(config, @"^[ \t]*mm_extra_addons[ \t]+""?([0-9, \t]*)", RegexOptions.Multiline).LastOrDefault();
        return line == null ? [] : line.Groups[1].Value.Split([',', ' ', '\t'], StringSplitOptions.RemoveEmptyEntries).Distinct().ToList();
    }

    // Igaz, ha a jegyzékben megvan a fájl (pl. „models/cs2hun/neon_sign.vmdl_c”).
    public static bool Contains(byte[] data, string file)
    {
        var size = HeaderAndTreeSize(data);
        if (size == 0) return false;
        var pos = BitConverter.ToUInt32(data, 4) == 1 ? 12 : 28;
        var end = Math.Min(data.Length, size);

        var normalized = file.Replace('\\', '/').Trim().TrimStart('/').ToLowerInvariant();
        var slash = normalized.LastIndexOf('/');
        var dir = slash < 0 ? " " : normalized[..slash];
        var fileName = slash < 0 ? normalized : normalized[(slash + 1)..];
        var dot = fileName.LastIndexOf('.');
        if (dot <= 0) return false;
        var name = fileName[..dot];
        var ext = fileName[(dot + 1)..];

        string? Read()
        {
            var start = pos;
            while (pos < end && data[pos] != 0) pos++;
            if (pos >= end) return null;
            var text = Encoding.UTF8.GetString(data, start, pos - start);
            pos++;
            return text;
        }

        while (true)
        {
            var e = Read();
            if (string.IsNullOrEmpty(e)) return false;
            while (true)
            {
                var p = Read();
                if (p == null) return false;
                if (p.Length == 0) break;
                while (true)
                {
                    var n = Read();
                    if (n == null) return false;
                    if (n.Length == 0) break;
                    if (string.Equals(e, ext, StringComparison.OrdinalIgnoreCase)
                        && string.Equals(p, dir, StringComparison.OrdinalIgnoreCase)
                        && string.Equals(n, name, StringComparison.OrdinalIgnoreCase)) return true;
                    if (pos + 18 > end) return false;
                    var preload = BitConverter.ToUInt16(data, pos + 4);
                    pos += 18 + preload;
                }
            }
        }
    }
}

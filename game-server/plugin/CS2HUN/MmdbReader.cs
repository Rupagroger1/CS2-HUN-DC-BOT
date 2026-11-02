// Saját olvasó a MaxMind-féle országadatbázishoz (GeoLite2-Country.mmdb), külső könyvtár nélkül.
//
// Miért saját: 2026-11-01-én és 11-02-én a szerver mindkétszer pontosan akkor omlott össze, amikor a plugin a
// MaxMind.Db könyvtárral megnyitotta ezt a fájlt (először a plugin betöltésekor, másodszor az első belépéskor). A CS2
// folyamata omlott össze, nem egy elkapható kivétel jött; a szerveren az Advertisement plugin a könyvtár egy másik
// változatát (4.1.0) hozza. Ez az olvasó a fájlt egyszer a memóriába olvassa (nincs fájlleképezés), csak sima
// tömbindexelést használ, és minden hiba (sérült vagy ismeretlen fájl) közönséges kivétel, amit a hívó elkap.
//
// A formátum: https://maxmind.github.io/MaxMind-DB/ – a végén a metaadat, elöl a bináris keresőfa, utána az adatrész.
using System.Net;
using System.Net.Sockets;
using System.Text;

namespace CS2HUN;

internal sealed class MmdbReader
{
    private static readonly byte[] MetadataMarker = { 0xAB, 0xCD, 0xEF, (byte)'M', (byte)'a', (byte)'x', (byte)'M', (byte)'i', (byte)'n', (byte)'d', (byte)'.', (byte)'c', (byte)'o', (byte)'m' };
    private const int MaxDepth = 32;

    private readonly byte[] _data;
    private readonly long _nodeCount;
    private readonly int _recordSize;
    private readonly int _ipVersion;
    private readonly long _treeSize;
    private readonly long _dataStart;
    private readonly long _ipv4Start;

    public MmdbReader(byte[] data)
    {
        _data = data;
        var markerAt = LastIndexOf(data, MetadataMarker);
        if (markerAt < 0) throw new InvalidDataException("nincs metaadat");
        long metadataStart = markerAt + MetadataMarker.Length;
        var offset = metadataStart;
        if (Decode(ref offset, metadataStart, 0) is not Dictionary<string, object?> metadata)
        {
            throw new InvalidDataException("a metaadat nem térkép");
        }
        _nodeCount = Number(metadata, "node_count");
        _recordSize = (int)Number(metadata, "record_size");
        _ipVersion = (int)Number(metadata, "ip_version");
        if (_recordSize is not (24 or 28 or 32)) throw new InvalidDataException($"ismeretlen rekordméret: {_recordSize}");
        if (_ipVersion is not (4 or 6)) throw new InvalidDataException($"ismeretlen IP-változat: {_ipVersion}");
        _treeSize = _nodeCount * _recordSize * 2 / 8;
        _dataStart = _treeSize + 16;
        if (_nodeCount <= 0 || _dataStart > markerAt) throw new InvalidDataException("hibás fa-méret");

        // IPv6-os fában az IPv4-címek a ::/96 alatt vannak: 96 nulla bit után onnan indul a keresés.
        _ipv4Start = 0;
        if (_ipVersion == 6)
        {
            for (var i = 0; i < 96 && _ipv4Start < _nodeCount; i++) _ipv4Start = ReadRecord(_ipv4Start, 0);
        }
    }

    public static MmdbReader Open(string path) => new(File.ReadAllBytes(path));

    // A címhez tartozó adat (a gyökértérkép), vagy null, ha a cím nincs az adatbázisban (pl. LAN-cím).
    public Dictionary<string, object?>? Find(IPAddress address)
    {
        var bytes = address.GetAddressBytes();
        if (address.AddressFamily == AddressFamily.InterNetworkV6 && address.IsIPv4MappedToIPv6)
        {
            bytes = address.MapToIPv4().GetAddressBytes();
        }
        if (bytes.Length == 16 && _ipVersion == 4) return null;
        var node = bytes.Length == 4 ? _ipv4Start : 0;
        var bitCount = bytes.Length * 8;
        for (var i = 0; i < bitCount && node < _nodeCount; i++)
        {
            var bit = (bytes[i >> 3] >> (7 - (i & 7))) & 1;
            node = ReadRecord(node, bit);
        }
        if (node == _nodeCount) return null;
        if (node < _nodeCount) throw new InvalidDataException("a keresőfa nem ért véget");
        var offset = _treeSize + (node - _nodeCount);
        if (offset < _dataStart || offset >= _data.Length) throw new InvalidDataException("hibás adatmutató");
        return Decode(ref offset, _dataStart, 0) as Dictionary<string, object?>;
    }

    // Az ország ISO-kódja és angol neve (a „country”, ha nincs, a „registered_country” alól).
    public (string? Iso, string? English) Country(IPAddress address)
    {
        var record = Find(address);
        if (record == null) return (null, null);
        var country = (record.GetValueOrDefault("country") ?? record.GetValueOrDefault("registered_country")) as Dictionary<string, object?>;
        if (country == null) return (null, null);
        var iso = country.GetValueOrDefault("iso_code") as string;
        var english = (country.GetValueOrDefault("names") as Dictionary<string, object?>)?.GetValueOrDefault("en") as string;
        return (iso, english);
    }

    private long ReadRecord(long node, int side)
    {
        switch (_recordSize)
        {
            case 24:
            {
                var at = node * 6 + side * 3;
                return ((long)_data[at] << 16) | ((long)_data[at + 1] << 8) | _data[at + 2];
            }
            case 28:
            {
                var at = node * 7;
                return side == 0
                    ? ((long)(_data[at + 3] & 0xF0) << 20) | ((long)_data[at] << 16) | ((long)_data[at + 1] << 8) | _data[at + 2]
                    : ((long)(_data[at + 3] & 0x0F) << 24) | ((long)_data[at + 4] << 16) | ((long)_data[at + 5] << 8) | _data[at + 6];
            }
            default:
            {
                var at = node * 8 + side * 4;
                return ((long)_data[at] << 24) | ((long)_data[at + 1] << 16) | ((long)_data[at + 2] << 8) | _data[at + 3];
            }
        }
    }

    // Egy érték az adatrészből (a „pointerBase” a mutatók kezdőpontja: az adatrész, illetve a metaadat eleje).
    private object? Decode(ref long offset, long pointerBase, int depth)
    {
        if (depth > MaxDepth) throw new InvalidDataException("túl mély adat");
        var control = _data[offset++];
        var type = control >> 5;
        if (type == 1)
        {
            // Mutató: az értéket máshonnan olvassuk, utána a mutató utáni bájton folytatjuk.
            var size = (control >> 3) & 0x3;
            var value = control & 0x7;
            long pointer = size switch
            {
                0 => (value << 8) | _data[offset],
                1 => ((value << 16) | (_data[offset] << 8) | _data[offset + 1]) + 2048,
                2 => (((long)value << 24) | ((long)_data[offset] << 16) | ((long)_data[offset + 1] << 8) | _data[offset + 2]) + 526336,
                _ => ((long)_data[offset] << 24) | ((long)_data[offset + 1] << 16) | ((long)_data[offset + 2] << 8) | _data[offset + 3],
            };
            offset += size + 1;
            var target = pointerBase + pointer;
            if (target < 0 || target >= _data.Length) throw new InvalidDataException("hibás mutató");
            return Decode(ref target, pointerBase, depth + 1);
        }
        if (type == 0)
        {
            type = 7 + _data[offset++];
            if (type < 8) throw new InvalidDataException("hibás kiterjesztett típus");
        }
        long length = control & 0x1F;
        if (length >= 29)
        {
            length = length switch
            {
                29 => 29 + _data[offset],
                30 => 285 + ((_data[offset] << 8) | _data[offset + 1]),
                _ => 65821 + ((_data[offset] << 16) | (_data[offset + 1] << 8) | _data[offset + 2]),
            };
            offset += (control & 0x1F) - 28;
        }
        switch (type)
        {
            case 2: // UTF-8 szöveg
            {
                CheckRange(offset, length);
                var text = Encoding.UTF8.GetString(_data, (int)offset, (int)length);
                offset += length;
                return text;
            }
            case 3: // double
                CheckRange(offset, 8);
                var d = BitConverter.Int64BitsToDouble((long)ReadUnsigned(offset, 8));
                offset += 8;
                return d;
            case 4: // bájtok
            {
                CheckRange(offset, length);
                var bytes = new byte[length];
                Array.Copy(_data, offset, bytes, 0, length);
                offset += length;
                return bytes;
            }
            case 5: // uint16
            case 6: // uint32
            case 9: // uint64
            {
                if (length > 8) throw new InvalidDataException("túl hosszú szám");
                CheckRange(offset, length);
                var number = ReadUnsigned(offset, (int)length);
                offset += length;
                return number;
            }
            case 10: // uint128 (az országadatbázisban nincs; csak átlépjük)
                CheckRange(offset, length);
                offset += length;
                return null;
            case 8: // int32
            {
                if (length > 4) throw new InvalidDataException("túl hosszú szám");
                CheckRange(offset, length);
                var number = (int)(uint)ReadUnsigned(offset, (int)length);
                offset += length;
                return number;
            }
            case 7: // térkép
            {
                var map = new Dictionary<string, object?>((int)Math.Min(length, 64));
                for (var i = 0; i < length; i++)
                {
                    if (Decode(ref offset, pointerBase, depth + 1) is not string key) throw new InvalidDataException("a kulcs nem szöveg");
                    map[key] = Decode(ref offset, pointerBase, depth + 1);
                }
                return map;
            }
            case 11: // tömb
            {
                var list = new List<object?>((int)Math.Min(length, 64));
                for (var i = 0; i < length; i++) list.Add(Decode(ref offset, pointerBase, depth + 1));
                return list;
            }
            case 14: // logikai érték (a hossz maga az érték)
                return length != 0;
            case 15: // float
                CheckRange(offset, 4);
                var f = BitConverter.Int32BitsToSingle((int)(uint)ReadUnsigned(offset, 4));
                offset += 4;
                return f;
            default:
                throw new InvalidDataException($"ismeretlen adattípus: {type}");
        }
    }

    private void CheckRange(long offset, long length)
    {
        if (length < 0 || offset < 0 || offset + length > _data.Length) throw new InvalidDataException("az adat túlnyúlik a fájlon");
    }

    private ulong ReadUnsigned(long offset, int length)
    {
        ulong value = 0;
        for (var i = 0; i < length; i++) value = (value << 8) | _data[offset + i];
        return value;
    }

    private static long Number(Dictionary<string, object?> map, string key) => map.GetValueOrDefault(key) switch
    {
        ulong u => (long)u,
        int i => i,
        _ => throw new InvalidDataException($"hiányzik a metaadatból: {key}"),
    };

    private static int LastIndexOf(byte[] data, byte[] pattern)
    {
        for (var i = data.Length - pattern.Length; i >= 0; i--)
        {
            var match = true;
            for (var j = 0; j < pattern.Length && match; j++) match = data[i + j] == pattern[j];
            if (match) return i;
        }
        return -1;
    }
}

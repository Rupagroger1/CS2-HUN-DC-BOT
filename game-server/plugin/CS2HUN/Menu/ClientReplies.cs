// A játékos gépének válaszai a szerver kérdéseire („mennyi ez a beállításod?”) – ebből tudjuk, hogy lenyomta az I-t.
//
// A CS2-ben egy billentyű lenyomása nem jut el a szerverig, csak a parancsoké, amiket a szerver kezel. Az I gyári parancsa
// (show_loadout_toggle) a játékos gépén fut le, és ott átkapcsol egy beállítást (cl_showloadout). A szerver viszont
// megkérdezheti egy beállítás értékét (svc_GetCvarValue), és a gép válaszol (clc_RespondCvarValue). A kérdést a
// CounterStrikeSharp elküldi (MenuKey.cs), a választ viszont a motor eldobja: a fogadó függvénye üres. Ezért a motor
// függvénytáblájában ezt az egy üres függvényt cseréljük a sajátunkra; a sorszámát a ReplySlot.cs keresi meg.
//
// Egy CS2-frissítés után sem állhat le ettől a szerver:
//   - csak akkor írunk a táblába, ha a neve (RTTI) és az üzenet száma is egyezik, különben az I helyett a !menu marad;
//   - a játék memóriáját a /proc/self/mem fájlon át olvassuk: egy rossz címre hibát kapunk, nem leállást;
//   - a kezelő a játékhoz nem nyúl, csak egy sorba teszi a választ (OnTick dolgozza fel), és hibát nem enged ki.
namespace CS2HUN.Menu;

using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

internal readonly record struct ClientReply(int Cookie, int Status, string Name, string Value);

internal sealed class ClientReplies : IDisposable
{
    public const string EngineClass = "17CServerSideClient";
    private const int LongestTable = 160;
    private const int CodeWindow = 0x1800;
    private const int QueueLimit = 512;
    private const int LongestText = 128;

    // A CCLCMsg_RespondCvarValue helye az üzenetben: szövegek (name, value), utána a számok (cookie, status_code).
    private const int NameAt = 0x48, ValueAt = 0x50, CookieAt = 0x58, StatusAt = 0x5C;

    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private delegate byte ReplyHandler(nint client, nint message);

    private readonly ConcurrentQueue<ClientReply> _replies = new();
    private readonly ProcessMemory _memory;
    private readonly ReplyHandler _handler;
    private readonly GCHandle _alive;
    private readonly nint _entry;
    private readonly nint _original;
    private readonly ReplyHandler _forward;
    private readonly nint _ours;
    private bool _attached;

    public int Slot { get; }

    private ClientReplies(ProcessMemory memory, nint entry, nint original, int slot)
    {
        _memory = memory;
        _entry = entry;
        _original = original;
        _forward = Marshal.GetDelegateForFunctionPointer<ReplyHandler>(original);
        Slot = slot;
        _handler = OnReply;
        // Amíg a motor hívhatja, a kezelőnek élnie kell.
        _alive = GCHandle.Alloc(_handler);
        _ours = Marshal.GetFunctionPointerForDelegate(_handler);
    }

    // A tábla (a CounterStrikeSharp FindVirtualTable-je) ellenőrzése és a csere. Siker: a példány; különben az ok, ember nyelvén.
    public static (ClientReplies? Replies, string Reason) Attach(nint table, string className = EngineClass)
    {
        if (table == 0) return (null, "nincs meg a motor függvénytáblája");
        var memory = new ProcessMemory();
        try
        {
            var home = memory.RegionOf(table);
            if (home == null || memory.Pointer(table - 8) is not { } type || memory.Pointer(type + 8) is not { } label
                || memory.Text(label, className.Length + 1) != className + "\0") return Drop("a függvénytábla neve más");
            // A tábla ott ér véget, ahol a bejegyzés már nem függvényre mutat. Az nem a vége, ha egy bejegyzés nem a motor
            // kódjára mutat: ezt a táblát más bővítmény is használja (a MultiAddonManager a 16. helyet cseréli, 2026-12-24-én
            // a keresés ott megállt, és az I élesben kikapcsolva maradt). Keresni csak a motor saját függvényeiben érdemes.
            var functions = new List<nint>();
            while (functions.Count < LongestTable && memory.Pointer(table + functions.Count * 8) is { } f
                && memory.RegionOf(f) is { Execute: true }) functions.Add(f);
            var own = functions.Where(f => memory.RegionOf(f)!.Path == home.Path).ToList();
            var code = new byte[CodeWindow];
            foreach (var function in own)
            {
                var window = code.AsSpan(0, (int)Math.Min(CodeWindow, memory.CodeEnd(function) - function));
                if (!memory.Read(function, window)) continue;
                if (!ReplySlot.Bindings(window, function).TryGetValue(ReplySlot.RespondCvarValue, out var slot)) continue;
                if (slot >= functions.Count) return Drop("a válasz helye a táblán kívül esne");
                var replies = new ClientReplies(memory, table + slot * 8, functions[slot], slot);
                if (replies.Swap(functions[slot], replies._ours)) { replies._attached = true; return (replies, ""); }
                replies.Dispose();
                return (null, "a függvénytábla nem írható");
            }
            return Drop($"a motorban nem található a válaszok helye; {functions.Count} függvény, ebből {functions.Count - own.Count} más bővítményé");
        }
        catch (Exception)
        {
            return Drop("a motor memóriája nem olvasható");
        }

        (ClientReplies?, string) Drop(string reason)
        {
            memory.Dispose();
            return (null, reason);
        }
    }

    public bool TryTake(out ClientReply reply) => _replies.TryDequeue(out reply);

    private byte OnReply(nint client, nint message)
    {
        try
        {
            if (_replies.Count < QueueLimit && Parse(_memory, message) is { } reply) _replies.Enqueue(reply);
        }
        catch (Exception)
        {
            // A motorba hiba nem mehet vissza; a válasz elveszik, a következő kérdés pótolja.
        }
        return _forward(client, message);
    }

    internal static ClientReply? Parse(ProcessMemory memory, nint message)
    {
        Span<byte> numbers = stackalloc byte[8];
        if (!memory.Read(message + CookieAt, numbers)) return null;
        if (String(memory, message + NameAt) is not { } name || String(memory, message + ValueAt) is not { } value) return null;
        return new ClientReply(BinaryPrimitives.ReadInt32LittleEndian(numbers), BinaryPrimitives.ReadInt32LittleEndian(numbers[4..]), name, value);
    }

    // Protobuf-szöveg: megjelölt mutató (az alsó két bit) egy std::string-re, ami a szövegre mutat; a hossza előtte 0x18-cal áll.
    private static string? String(ProcessMemory memory, nint at)
    {
        if (memory.Pointer(at) is not { } tagged || memory.Pointer(tagged & ~3) is not { } text) return null;
        Span<byte> length = stackalloc byte[8];
        if (!memory.Read(text - 0x18, length)) return null;
        var size = BinaryPrimitives.ReadInt64LittleEndian(length);
        return size is < 0 or > LongestText ? null : memory.Text(text, (int)size);
    }

    // Egy függvénymutató cseréje a (csak olvasható) táblában. Csak akkor ír, ha a várt érték áll ott.
    private bool Swap(nint expected, nint value)
    {
        if (_memory.Pointer(_entry) != expected || _memory.RegionOf(_entry) is not { } region) return false;
        var page = _entry & ~(nint)(Environment.SystemPageSize - 1);
        if (!region.Write && Protect(page, Environment.SystemPageSize, 3) != 0) return false;
        Marshal.WriteIntPtr(_entry, value);
        if (!region.Write) Protect(page, Environment.SystemPageSize, 1);
        return _memory.Pointer(_entry) == value;
    }

    public void Dispose()
    {
        // Ha közben más is ráült a helyre, a mi kezelőnket még hívhatja: akkor élve hagyjuk (a _alive tartja).
        if (_attached && !Swap(_ours, _original)) return;
        _attached = false;
        if (_alive.IsAllocated) _alive.Free();
        _memory.Dispose();
    }

    [DllImport("libc", EntryPoint = "mprotect")]
    private static extern int Protect(nint address, nint length, int access);
}

// A saját folyamat memóriája fájlként: egy rossz cím olvasása hamis értéket ad, nem állítja le a szervert.
internal sealed class ProcessMemory : IDisposable
{
    public sealed record Region(nint Start, nint End, bool Write, bool Execute, string Path);

    private readonly SafeFileHandle _file = File.OpenHandle("/proc/self/mem", FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
    private readonly List<Region> _regions = File.ReadLines("/proc/self/maps").Select(Parse).ToList();

    private static Region Parse(string line)
    {
        // 7f0000000000-7f0000001000 r-xp 00000000 08:01 1234   /út/libengine2.so
        var parts = line.Split(' ', 6, StringSplitOptions.RemoveEmptyEntries);
        var range = parts[0].Split('-');
        return new Region((nint)Convert.ToUInt64(range[0], 16), (nint)Convert.ToUInt64(range[1], 16), parts[1][1] == 'w', parts[1][2] == 'x',
            parts.Length > 5 ? parts[5].Trim() : "");
    }

    public Region? RegionOf(nint address) => _regions.FirstOrDefault(r => (nuint)address >= (nuint)r.Start && (nuint)address < (nuint)r.End);

    // Meddig tart egyben a kód, amiben ez a cím van. Egy fájl kódja több darabban is állhat: ha egy bővítmény átír benne egy
    // függvényt, annak a lapja más jogot kap, és külön sor lesz.
    public nint CodeEnd(nint address)
    {
        var region = RegionOf(address);
        var end = region?.End ?? address;
        while (region != null && RegionOf(end) is { Execute: true } next && next.Path == region.Path) end = next.End;
        return end;
    }

    public bool Read(nint address, Span<byte> into)
    {
        if (address <= 0) return false;
        try
        {
            return RandomAccess.Read(_file, into, address) == into.Length;
        }
        catch (Exception e) when (e is IOException or ArgumentException or NotSupportedException or UnauthorizedAccessException or ObjectDisposedException)
        {
            return false;
        }
    }

    public nint? Pointer(nint address)
    {
        Span<byte> value = stackalloc byte[8];
        return Read(address, value) ? (nint)BinaryPrimitives.ReadInt64LittleEndian(value) : null;
    }

    public string? Text(nint address, int length)
    {
        var bytes = new byte[length];
        return length == 0 ? "" : Read(address, bytes) ? Encoding.UTF8.GetString(bytes) : null;
    }

    public void Dispose() => _file.Dispose();
}

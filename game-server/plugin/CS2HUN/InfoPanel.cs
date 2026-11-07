// A játék „InfoPanel” hálózati szövegtáblájának „motd” bejegyzése: innen olvassa a CS2 kliense a TAB-tábla SZERVERHONLAP
// gombjának címét (lásd ServerWebsite.cs). A CounterStrikeSharp-nak nincs szövegtábla-felülete, ezért a motor
// függvénytábláját közvetlenül hívjuk. A CounterStrikeSharp-tól független, hogy a próbája (scripts/website-button-test) egy
// kamu motoron önmagában lefordíthassa.
//
// A sorszámok a CS2 SDK-ból (alliedmodders/hl2sdk, cs2 ág), és egyeznek a cs2-gungame pluginéval (MotdSdk.cs):
//   - INetworkStringTableContainer (public/networkstringtabledefs.h) az IAppSystem-ből (public/appframework/IAppSystem.h,
//     11 függvény) származik; utána a destruktor, CreateStringTable, RemoveAllTables, így a FindTable a 14.;
//   - INetworkStringTable: destruktor, GetTableName (1.), GetTableId, GetNumStrings, SetTick, GetTick,
//     ChangedBetweenTicks, AddString (7.);
//   - Linuxon (Itanium ABI) a virtuális destruktor két helyet foglal, ezért ott minden utána lévő sorszám eggyel nagyobb.
// A bool paramétert bájtként, a szöveget UTF-8 bájtokként adjuk át (nincs .NET-es átalakítás a hívásban).
using System.Runtime.InteropServices;
using System.Text;

namespace CS2HUN;

internal static class InfoPanel
{
    private const string InfoPanelTable = "InfoPanel";
    private const string MotdKey = "motd";
    private const int FindTableSlot = 14;
    private const int GetTableNameSlot = 1;
    private const int AddStringSlot = 7;
    private static readonly int VtableShift = RuntimeInformation.IsOSPlatform(OSPlatform.Linux) ? 1 : 0;

    [StructLayout(LayoutKind.Sequential)]
    private unsafe struct SetStringUserDataRequest
    {
        public void* RawData;
        public uint DataSize;
    }

    // „ok”, vagy hogy miért nem írta be (a hívó naplózza).
    public static unsafe string WriteMotd(nint container, string url)
    {
        var containerVtable = *(nint**)container;
        if (containerVtable == null) return "üres függvénytábla";
        var findTable = (delegate* unmanaged<nint, byte*, nint>)containerVtable[FindTableSlot + VtableShift];
        nint table;
        fixed (byte* name = Utf8Z(InfoPanelTable)) table = findTable(container, name);
        if (table == nint.Zero) return "nincs InfoPanel tábla";

        var tableVtable = *(nint**)table;
        if (tableVtable == null) return "üres táblafüggvénytábla";
        // Ha a sorszámok elcsúsztak volna, a visszakapott név nem „InfoPanel”: akkor nem írunk bele.
        var getTableName = (delegate* unmanaged<nint, byte*>)tableVtable[GetTableNameSlot + VtableShift];
        var tableName = getTableName(table);
        if (tableName == null || Marshal.PtrToStringUTF8((nint)tableName) != InfoPanelTable) return "a tábla neve nem InfoPanel";

        var addString = (delegate* unmanaged<nint, byte, byte*, SetStringUserDataRequest*, int>)tableVtable[AddStringSlot + VtableShift];
        var data = Utf8Z(url);
        int index;
        fixed (byte* key = Utf8Z(MotdKey))
        fixed (byte* raw = data)
        {
            var request = new SetStringUserDataRequest { RawData = raw, DataSize = (uint)data.Length };
            index = addString(table, 1, key, &request);
        }
        return index < 0 || index == ushort.MaxValue ? $"a tábla nem fogadta el ({index})" : "ok";
    }

    private static byte[] Utf8Z(string text) => Encoding.UTF8.GetBytes(text + "\0");
}

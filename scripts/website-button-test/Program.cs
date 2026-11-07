// A SZERVERHONLAP gomb motorhívásainak próbája (InfoPanel.WriteMotd) a kamu motoron (fake-engine.cpp). Az első paraméter a
// lefordított kamu motor (libfake-engine.so) útvonala.
using System.Runtime.InteropServices;
using CS2HUN;

internal static unsafe class Program
{
    private static int Main(string[] args)
    {
        if (args.Length != 1) { Console.Error.WriteLine("Használat: dotnet run -- <libfake-engine.so>"); return 2; }
        var lib = NativeLibrary.Load(Path.GetFullPath(args[0]));
        nint Export(string name) => NativeLibrary.GetExport(lib, name);
        var container = ((delegate* unmanaged<nint>)Export("fake_container"))();
        var returnOther = (delegate* unmanaged<int, void>)Export("fake_return_other");
        var reset = (delegate* unmanaged<void>)Export("fake_reset");
        string Text(string name) => Marshal.PtrToStringUTF8(((delegate* unmanaged<nint>)Export(name))()) ?? "";
        var dataLength = (delegate* unmanaged<int>)Export("fake_data_len");
        var server = (delegate* unmanaged<int>)Export("fake_server");

        var fails = 0;
        void Check(string name, bool ok, string detail)
        {
            Console.WriteLine(ok ? $"PASS  {name}" : $"FAIL  {name}  -> {detail}");
            if (!ok) fails++;
        }

        reset();
        var result = InfoPanel.WriteMotd(container, "https://cs2hun.hu/");
        var calls = Text("fake_calls");
        var data = Marshal.PtrToStringUTF8(((delegate* unmanaged<nint>)Export("fake_data"))(), dataLength());
        Check("csak a FindTable(InfoPanel), a GetTableName és az AddString hívódott (jó sorszámok)",
            calls == "FindTable(InfoPanel);GetTableName;AddString;", calls);
        Check("az eredmény: ok", result == "ok", result);
        Check("a kulcs: motd", Text("fake_key") == "motd", Text("fake_key"));
        Check("az adat: a cím, záró nullával", data == "https://cs2hun.hu/\0", data ?? "");
        Check("szerveroldali beírás (bIsServer = true)", server() == 1, server().ToString());

        // Ha a FindTable más táblát adna vissza (pl. elcsúszott sorszámok), nem ír bele.
        reset();
        returnOther(1);
        result = InfoPanel.WriteMotd(container, "https://cs2hun.hu/");
        calls = Text("fake_calls");
        returnOther(0);
        Check("más nevű táblába nem ír", result == "a tábla neve nem InfoPanel" && calls == "FindTable(InfoPanel);GetTableName;", $"{result} / {calls}");

        Console.WriteLine(fails == 0 ? "Minden próba rendben." : $"{fails} hiba");
        return fails == 0 ? 0 : 1;
    }
}

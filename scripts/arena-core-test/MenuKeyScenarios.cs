// Az I billentyű: a motor válaszhelyének megkeresése, a függvénytábla cseréje (utánzott motorral, valódi memóriában), és
// hogy a válaszokból mikor lesz „lenyomta”. Menu/ReplySlot.cs, Menu/ClientReplies.cs, Menu/MenuKeyWatch.cs
using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Text;
using CS2HUN.Menu;

internal static class MenuKeyScenarios
{
    [DllImport("libc", EntryPoint = "mmap")] private static extern nint Map(nint at, nint length, int access, int flags, int fd, nint offset);
    [DllImport("libc", EntryPoint = "mprotect")] private static extern int Protect(nint at, nint length, int access);

    public static void Run(Action<string, bool, string> report)
    {
        void check(bool ok, string name) => report(name, ok, "");
        Watch(check);
        if (OperatingSystem.IsLinux() && RuntimeInformation.ProcessArchitecture == Architecture.X64) Engine(check);
    }

    private static void Watch(Action<bool, string> check)
    {
        long now = 10_000;
        var cookie = 0;
        var watch = new MenuKeyWatch();
        bool Answer(string value, long delay = 40)
        {
            watch.Asked(++cookie, now);
            now += delay;
            var pressed = watch.Reply(cookie, value, now);
            now += MenuKeyWatch.EveryMs;
            return pressed;
        }

        check(watch.Due(now), "I: az első kérdés azonnal mehet");
        check(!Answer("1"), "I: az első válasz csak a kiindulás, nem lenyomás");
        check(!Answer("1"), "I: változatlan beállítás: nincs lenyomás");
        check(Answer("0"), "I: megváltozott: lenyomta (nyitás)");
        check(!Answer("0"), "I: egy lenyomás egyszer számít");
        check(Answer("1"), "I: újra megváltozott: lenyomta (zárás)");
        check(!watch.Restore(now), "I: I-vel nyitva és zárva: nincs mit visszaállítani");

        check(Answer("0") && watch.Restore(now) && !watch.Restore(now), "I: ha nem az I-vel zárta, egyszer visszakapcsolja a beállítást");
        check(!Answer("0") && !Answer("1"), "I: a visszakapcsolás nem számít lenyomásnak");
        check(Answer("0"), "I: utána a következő lenyomás megint számít");
        check(watch.Restore(now), "I: visszakapcsolás kérve");
        now += MenuKeyWatch.RestoreMs;
        check(!Answer("0") && !watch.Restore(now), "I: ha a gépe nem kapcsolt vissza, a mostani érték lesz a kiindulás");
        check(Answer("1"), "I: és onnan is működik tovább");

        watch.Asked(++cookie, now);
        check(!watch.Due(now + MenuKeyWatch.EveryMs), "I: válasz nélkül nem kérdez sorozatban");
        check(watch.Due(now + MenuKeyWatch.AnswerMs), "I: elveszett válasz után újra kérdez");
        check(!watch.Reply(cookie + 7, "0", now), "I: idegen jelű választ nem fogad el");
        check(watch.Reply(cookie, "0", now) && !watch.Reply(cookie, "1", now), "I: egy kérdésre egy válasz jár");
        watch.Reset();
        check(!Answer("1") && !watch.Restore(now), "I: pályaváltás után az első válasz megint csak kiindulás");
    }

    // Egy utánzott motor: függvénytábla névvel (RTTI), 16 üres függvény, és egy, ami az üzeneteket a tábla helyeihez köti. Mint
    // élesben (2026-12-24): egy korábbi helyen már más bővítmény függvénye áll (itt a libc-é), és a kötő függvény két olyan
    // lapon fekszik, amelyek joga eltér (a másodikba egy bővítmény beleírt).
    private static void Engine(Action<bool, string> check)
    {
        const int page = 0x1000, count = 20, foreign = 3, binder = 18, expected = 9, binderAt = page - 0x100;
        var code = Map(0, 4 * page, 3, 0x22, -1, 0);
        var data = Map(0, page, 3, 0x22, -1, 0);
        var text = new byte[4 * page];
        for (var i = 0; i < count; i++) new byte[] { 0xB8, (byte)(i + 1), 0, 0, 0, 0xC3 }.CopyTo(text, i * 16);
        Bind(text.AsSpan(binderAt), Enumerable.Range(0, 16).Select(i => (Slot: i, Id: i == expected ? ReplySlot.RespondCvarValue : 100 + i)).ToList());
        Marshal.Copy(text, 0, code, text.Length);
        Protect(code, 4 * page, 5);
        Protect(code + page, page, 7);

        const string name = "17CServerSideClient";
        var (label, type, table) = (data + 0x800, data + 0x900, data + 0x110);
        Marshal.Copy(Encoding.ASCII.GetBytes(name + "\0"), 0, label, name.Length + 1);
        Marshal.WriteIntPtr(type + 8, label);
        Marshal.WriteIntPtr(table - 8, type);
        for (var i = 0; i < count; i++) Marshal.WriteIntPtr(table + i * 8, code + (i == binder ? binderAt : i * 16));
        Marshal.WriteIntPtr(table + foreign * 8, NativeLibrary.GetExport(NativeLibrary.Load("libc.so.6"), "getpid"));
        Protect(data, page, 1);

        unsafe byte Ask(int slot, nint message) => ((delegate* unmanaged[Cdecl]<nint, nint, byte>)Marshal.ReadIntPtr(table + slot * 8))(0, message);
        check(Ask(expected, 0) == expected + 1, "I: az utánzott motor hívható");

        var (wrong, why) = ClientReplies.Attach(table, "17CSomethingElse000");
        check(wrong == null && why.Contains("neve más"), "I: más nevű táblába nem ír");
        check(ClientReplies.Attach(0).Replies == null && ClientReplies.Attach(0x1234).Replies == null, "I: rossz címre nem áll le, csak kikapcsol");

        var (replies, reason) = ClientReplies.Attach(table);
        check(replies != null && replies.Slot == expected, $"I: megtalálja a válaszok helyét ({reason})");
        if (replies == null) return;

        var message = Message(12345, 0, "cl_showloadout", "1");
        check(Ask(expected, message) == expected + 1, "I: a csere után is az eredeti függvény felel");
        check(replies.TryTake(out var reply) && reply == new ClientReply(12345, 0, "cl_showloadout", "1"), "I: a válasz minden mezője megjön");
        check(Ask(expected - 1, message) == expected && !replies.TryTake(out _), "I: a szomszédos üzenetekhez nem nyúl");
        check(Ask(expected, 0x10) == expected + 1 && Ask(expected, data + page - 8) == expected + 1 && !replies.TryTake(out _), "I: hibás üzenetnél nincs válasz, és nincs leállás");
        Ask(expected, Message(1, 0, "cl_showloadout", new string('x', 500)));
        check(!replies.TryTake(out _), "I: túl hosszú választ nem vesz át");
        for (var i = 0; i < 2000; i++) Ask(expected, message);
        var kept = 0;
        while (replies.TryTake(out _)) kept++;
        check(kept is > 0 and <= 512, "I: áradatnál is véges a sor");
        replies.Dispose();
        check(Marshal.ReadIntPtr(table + expected * 8) == code + expected * 16 && Ask(expected, message) == expected + 1, "I: kikapcsoláskor az eredeti függvény visszakerül");

        // Egy átalakult motor, amelyikben a kötés nem ismerhető fel: semmihez nem nyúl.
        Protect(code, 4 * page, 3);
        Marshal.Copy(new byte[page], 0, code + binderAt, page);
        Protect(code, 4 * page, 5);
        var (none, unknown) = ClientReplies.Attach(table);
        check(none == null && unknown.Contains("nem található"), "I: ismeretlen motornál nem köt be semmit");
        check(unknown.Contains($"{count} függvény, ebből 1 más"), $"I: a napló megmondja, mit látott a táblában ({unknown})");
    }

    private static void Bind(Span<byte> code, List<(int Slot, int Id)> bindings)
    {
        var at = 0;
        var guards = 0x3000;
        var looks = bindings.Count * 24;
        for (var i = 0; i < bindings.Count; i++)
        {
            // mov qword [rbp-0x48], slot*8+1 ; mov qword [rbp-0x40], 0 ; movzx eax, byte [rip+őr]
            Put(code, ref at, [0x48, 0xC7, 0x45, 0xB8], bindings[i].Slot * 8 + 1);
            Put(code, ref at, [0x48, 0xC7, 0x45, 0xC0], 0);
            Put(code, ref at, [0x0F, 0xB6, 0x05], guards + i * 16 - (at + 7));
            at++;
        }
        at = looks;
        for (var i = 0; i < bindings.Count; i++)
        {
            Put(code, ref at, [0x48, 0x8D, 0x3D], guards + i * 16 - (at + 7));
            code[at++] = 0x90;
            Put(code, ref at, [0xBE], bindings[i].Id);
        }
    }

    private static void Put(Span<byte> code, ref int at, byte[] opcode, int value)
    {
        opcode.CopyTo(code[at..]);
        BinaryPrimitives.WriteInt32LittleEndian(code[(at + opcode.Length)..], value);
        at += opcode.Length + 4;
    }

    private static nint Message(int cookie, int status, string name, string value)
    {
        var message = Marshal.AllocHGlobal(0x80);
        Marshal.WriteIntPtr(message + 0x48, Text(name) | 1);
        Marshal.WriteIntPtr(message + 0x50, Text(value) | 2);
        Marshal.WriteInt32(message + 0x58, cookie);
        Marshal.WriteInt32(message + 0x5C, status);
        return message;
    }

    private static nint Text(string value)
    {
        var bytes = Encoding.UTF8.GetBytes(value);
        var rep = Marshal.AllocHGlobal(0x18 + bytes.Length + 1);
        Marshal.WriteInt64(rep, bytes.Length);
        Marshal.Copy(bytes, 0, rep + 0x18, bytes.Length);
        var text = Marshal.AllocHGlobal(8);
        Marshal.WriteIntPtr(text, rep + 0x18);
        return text;
    }
}

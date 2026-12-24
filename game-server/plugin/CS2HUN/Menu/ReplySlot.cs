// Melyik függvény kapja a játékos gépének válaszait? (Az I billentyűhöz, lásd Menu/ClientReplies.cs.)
//
// A motor (libengine2.so) minden bejövő üzenethez egy tagfüggvényt köt, a CServerSideClient virtuális táblájának sorszámával.
// Ezt a kötést keressük meg a motor saját kódjában, az üzenet száma alapján (clc_RespondCvarValue = 25), ezért nincs beégetett
// sorszám: egy CS2-frissítés után vagy megtaláljuk az újat, vagy nem kötünk be semmit, és az I billentyű helyett a !menu marad.
//
// Egy kötés a kódban (x86-64):
//     mov  qword ptr [rbp - x], sorszám * 8 + 1      48 C7 45 xx  imm32      a tagfüggvény-mutató
//     movzx eax, byte ptr [rip + őr]                 0F B6 05     rel32      az üzenet leírója megvan-e már
//   és a függvény végén, ugyanahhoz az őrhöz:
//     lea  rdi, [rip + őr]                           48 8D 3D     rel32
//     mov  esi, üzenetszám                           BE           imm32
namespace CS2HUN.Menu;

using System.Buffers.Binary;

internal static class ReplySlot
{
    public const int RespondCvarValue = 25;
    // Ennyi kötés alatt nem az üzeneteket bekötő függvényt nézzük (a mostani motorban 23 van benne).
    private const int FewestBindings = 12;
    private const int GuardReach = 0x40;
    private const int MessageReach = 0x60;

    // Az üzenet száma → a virtuális tábla sorszáma. A code a bekötő függvény (és ami utána jön), az address az első bájt címe.
    public static Dictionary<int, int> Bindings(ReadOnlySpan<byte> code, long address)
    {
        var slots = new List<(int Slot, long Guard)>();
        var messages = new Dictionary<long, int>();
        for (var i = 0; i + 8 <= code.Length; i++)
        {
            if (code[i] == 0x48 && code[i + 1] == 0xC7 && code[i + 2] == 0x45)
            {
                var value = BinaryPrimitives.ReadInt32LittleEndian(code[(i + 4)..]);
                if (value % 8 != 1 || value is < 8 or > 0x800) continue;
                var guard = Next(code, address, i + 8, GuardReach, [0x0F, 0xB6, 0x05]);
                if (guard != null) slots.Add((value / 8, guard.Value));
            }
            else if (code[i] == 0x48 && code[i + 1] == 0x8D && code[i + 2] == 0x3D)
            {
                var guard = Target(code, address, i + 3);
                var end = Math.Min(code.Length - 5, i + 7 + MessageReach);
                for (var k = i + 7; k < end; k++)
                {
                    if (code[k] != 0xBE) continue;
                    var id = BinaryPrimitives.ReadInt32LittleEndian(code[(k + 1)..]);
                    if (id is <= 0 or > 1000) continue;
                    messages.TryAdd(guard, id);
                    break;
                }
            }
        }
        var found = new Dictionary<int, int>();
        if (slots.Count < FewestBindings) return found;
        foreach (var (slot, guard) in slots)
            if (messages.TryGetValue(guard, out var id)) found.TryAdd(id, slot);
        return found;
    }

    private static long? Next(ReadOnlySpan<byte> code, long address, int from, int reach, ReadOnlySpan<byte> opcode)
    {
        var end = Math.Min(code.Length - opcode.Length - 4, from + reach);
        for (var i = from; i <= end; i++)
            if (code[i..].StartsWith(opcode)) return Target(code, address, i + opcode.Length);
        return null;
    }

    // Egy [rip + rel32] cél címe: a négy bájtos távolság az utasítás végétől számít.
    private static long Target(ReadOnlySpan<byte> code, long address, int at) =>
        address + at + 4 + BinaryPrimitives.ReadInt32LittleEndian(code[at..]);
}

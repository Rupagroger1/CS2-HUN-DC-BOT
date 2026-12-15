// Akik egy párbaj vége után az újraéledési szünetben vannak (ArenaConfig.RespawnDelaySeconds, 1 mp): már nem párbajoznak, de
// még nem is várakoznak – mindjárt visszajönnek. A CounterStrikeSharp nélkül, így a próba is futtatja (scripts/arena-core-test).
//
// 2026-12-15 (a tulajdonos: „már a 10+ párbajomat játszom ugyanazzal”, és „elfogadta a !párbaj kihívást, mégsem minket rakott
// össze”): a párosító eddig csak a futó párbajokat látta. Ha egy párbaj véget ért, az 1 mp alatt úgy tűnt, hogy senki más nincs
// a szerveren: (1) a várakozó két ember rögtön újra egymást kapta (a „harmadszor egymás után nem” szabály ilyenkor nem
// érvényes), így a két pár sosem keveredett; (2) a !párbaj párjára váró játékos nem várt tovább a párjára (a „hold” csak a
// párbajban lévő párra vonatkozott), és más ellenfelet kapott.
namespace CS2HUN.Arena;

internal sealed class ReturningPlayers
{
    // Ha a visszatérés valamiért elmarad (pl. közben pályaváltás), legfeljebb ennyivel a várt idő után már nem számít.
    public const long GraceMs = 3000;

    private readonly Dictionary<ulong, long> _due = new();

    public void Add(ulong id, long due) => _due[id] = due;

    public void Remove(ulong id) => _due.Remove(id);

    public void Clear() => _due.Clear();

    public bool Contains(ulong id, long now) => _due.TryGetValue(id, out var due) && now <= due + GraceMs;

    // Van-e visszatérő (a skip-beliek kivételével, pl. aki már a várakozók között van).
    public bool Any(long now, Func<ulong, bool>? skip = null) =>
        _due.Any(kv => now <= kv.Value + GraceMs && (skip == null || !skip(kv.Key)));
}

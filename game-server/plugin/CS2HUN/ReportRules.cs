// A /report szabályai: kire illik a beírt szöveg, ki lépett ki az imént, mikor jön az emlékeztető. A parancs és a küldés:
// Reports.cs. A CounterStrikeSharp-tól független (scripts/arena-core-test).
namespace CS2HUN;

// Left: az imént lépett ki (a csaló gyakran elmegy, mire jelentenék).
internal sealed record ReportTarget(ulong Id, string Name, bool Left = false);

internal enum ReportMatch
{
    // Nem írt nevet, vagy senkire nem illik: a teljes lista kell.
    None,
    // Pontosan egy játékos.
    One,
    // Több játékosra illik: közülük kell választani.
    Many,
}

internal static class ReportRules
{
    // A bot ugyanezeket ismeri (src/services/arenaReports.js, REASONS); a nevük a nyelvi fájlban „cs2hun.report_reason_<id>”.
    public static readonly string[] Reasons = { "cheat", "abuse", "rules", "other" };
    // Ennél az oknál a leírás a lényeg: ha nem írta oda, a plugin megkérdezi.
    public const string Other = "other";

    public const int NoteLimit = 200;

    // A leírás egy sorban, vezérlőkarakterek nélkül, legfeljebb NoteLimit betű; üresből null.
    public static string? CleanNote(string? text)
    {
        var clean = string.Join(' ', new string((text ?? "").Select(c => char.IsControl(c) ? ' ' : c).ToArray())
            .Split(' ', StringSplitOptions.RemoveEmptyEntries));
        if (clean.Length > NoteLimit) clean = clean[..(char.IsHighSurrogate(clean[NoteLimit - 1]) ? NoteLimit - 1 : NoteLimit)];
        return clean.Length == 0 ? null : clean;
    }

    // „/report <név> <leírás>”: a név több szó is lehet, ezért előbb az egész szöveg a név, aztán a végéről egyre több szó a
    // leírás. Pontos név előbb, utána névrészlet. Ha senkire nem illik, az egész szöveg a leírás.
    public static (ReportMatch Match, IReadOnlyList<ReportTarget> Targets, string? Note) Resolve(string? query, IReadOnlyList<ReportTarget> players)
    {
        var words = (CleanNote(query) ?? "").Trim('"').Split(' ', StringSplitOptions.RemoveEmptyEntries);
        for (var count = words.Length; count > 0; count--)
        {
            var name = string.Join(' ', words.Take(count));
            var found = players.Where(p => string.Equals(p.Name.Trim(), name, StringComparison.OrdinalIgnoreCase)).ToList();
            // Egybetűs részlet szinte mindenkire illik: abból nem találgat.
            if (found.Count == 0 && name.Length > 1) found = players.Where(p => p.Name.Contains(name, StringComparison.OrdinalIgnoreCase)).ToList();
            if (found.Count == 0) continue;
            return (found.Count == 1 ? ReportMatch.One : ReportMatch.Many, found, CleanNote(string.Join(' ', words.Skip(count))));
        }
        return (ReportMatch.None, players, CleanNote(string.Join(' ', words)));
    }
}

// Akik az utóbbi KeepMs-ban léptek ki: őket is lehet jelenteni.
internal sealed class RecentLeavers
{
    public const long KeepMs = 10 * 60_000;
    public const int Limit = 8;

    private readonly List<(ulong Id, string Name, long At)> _left = new();

    public void Left(ulong id, string name, long nowMs)
    {
        Returned(id);
        _left.Insert(0, (id, name, nowMs));
        if (_left.Count > Limit) _left.RemoveRange(Limit, _left.Count - Limit);
    }

    public void Returned(ulong id) => _left.RemoveAll(l => l.Id == id);

    // A legutóbb kilépett elöl.
    public IEnumerable<ReportTarget> List(long nowMs) => _left.Where(l => nowMs - l.At <= KeepMs).Select(l => new ReportTarget(l.Id, l.Name, Left: true));
}

// „Csalóval vagy szabályszegővel találkoztál? …”: játékosonként, két párbaj között; a belépés után FirstMs-mal először, utána
// EveryMs-onként. A tippektől (TipPicker) legalább GapMs választja el, hogy ne jöjjön egymás után két sor.
internal sealed class ReportReminder
{
    public const long FirstMs = 8 * 60_000;
    public const long EveryMs = 25 * 60_000;
    public const long GapMs = 3 * 60_000;

    private readonly Dictionary<ulong, long> _nextAt = new();

    // Belépett; aki pár perc múlva visszajön, annak a számlálója nem indul újra.
    public void Arrive(ulong id, long nowMs) => _nextAt[id] = Math.Max(nowMs + FirstMs, _nextAt.GetValueOrDefault(id));

    // Most kapott egy tippet: ez várjon.
    public void Delay(ulong id, long nowMs)
    {
        if (_nextAt.TryGetValue(id, out var at)) _nextAt[id] = Math.Max(at, nowMs + GapMs);
    }

    // Ideje-e most kiírni; ha igen, a következő EveryMs múlva jön.
    public bool Take(ulong id, long nowMs)
    {
        if (!_nextAt.TryGetValue(id, out var at))
        {
            _nextAt[id] = nowMs + FirstMs;
            return false;
        }
        if (nowMs < at) return false;
        _nextAt[id] = nowMs + EveryMs;
        return true;
    }
}

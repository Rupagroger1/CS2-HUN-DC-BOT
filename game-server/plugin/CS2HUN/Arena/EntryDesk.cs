// Belépési választás: ki játszik, ki nézi a párbajokat, és ki nem döntött még (2026-12-24, a tulajdonos: „mindenki maga
// dönthesse el, mikor szeretne játszani, és mikor szeretne csak nézőként jelen lenni a szerveren”).
//
//   belépés            Deciding: néző, és kint van nála a választó; ellenfelet nem kap
//   „Játék indítása”   Playing: a várakozók közé kerül (Matchmaker.cs), és amint van ellenfél és szabad aréna, játszik
//   „Nézőként”         Watching: néző marad, amíg ő maga nem indít játékot
//
// - A várakozók közé csak az kerülhet, aki ezt választotta (MayPlay): ha a játék, egy admin vagy egy másik plugin tenné
//   csapatba, a plugin visszateszi nézőnek (InstantArena.cs, KeepOut).
// - Pályaváltáskor a választás megmarad: aki játszott, az új pályán is játszik, aki nézett, nem kap új kérdést. Aki kilép, és
//   újra jön, az újra választ.
// - Párbaj közben nézőnek menni a párbaj végén lehet (WatchNext): így az ellenfele végigjátszhatja.
// - Akit a rendszer tett szünetre (ArenaIdle.cs), az továbbra is játékos: az első gombjára visszajön.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test, EntryScenarios.cs).
namespace CS2HUN.Arena;

internal enum EntryChoice
{
    Deciding,
    Playing,
    Watching,
}

// ask hamis: nincs választó (Arena.AskOnJoin), mindenki rögtön játékos, mint 2026-12-24 előtt.
internal sealed class EntryDesk(bool ask = true)
{
    // Pályaváltás után ennyi ideig emlékszik a még töltő játékosra (egy nagy Workshop-pálya letöltése percekig tarthat).
    public const long MapWaitMs = 10 * 60_000;
    // Aki ennyi ideje nincs a szerveren, az kilépett (a pályaváltáskor egy pillanatra mindenki eltűnik).
    public const long GoneMs = 3_000;
    // A belépő gépe a betöltéskor magától is küldhet csapatválasztást (2026-12-23): ennyi ideig az nem a játékos döntése.
    public const long SettleMs = 3_000;
    // A belépés után ennyivel jelenik meg a választó: a játékos gépe addigra a pályán van.
    public const long AskAfterMs = 1_000;
    // Aki játékot kért, de ennyi ideje nincs csapatban (egy admin nézőnek tette, vagy !hide), az néző.
    public const long OutMs = 1_500;
    // Aki eddig nem választott, annál lehet, hogy a panel nem látszik: a chat is megmondja, mit írhat be.
    private static readonly long[] HintAtMs = { 15_000, 60_000 };

    private sealed class Seat
    {
        public EntryChoice Choice;
        public long ArrivedAt;
        public long? LoadingSince;
        public long? MissingSince;
        public long? OutSince;
        public bool WatchNext;
        public int Hints;
    }

    private readonly Dictionary<ulong, Seat> _seats = new();

    // Belépett (EventPlayerConnectFull): mit tegyen vele a plugin.
    public EntryChoice Arrive(ulong id, long now)
    {
        _seats.TryGetValue(id, out var before);
        // Ugyanaz a belépés még egyszer: aki közben végig itt volt, annak a döntése marad.
        if (before is { LoadingSince: null, MissingSince: null }) return before.Choice;
        // A pályaváltás előtti választás: ha épp a párbaja végére várt, hogy nézőnek menjen, már néző.
        var kept = before?.LoadingSince is { } since && now - since <= MapWaitMs;
        var choice = kept ? before!.WatchNext ? EntryChoice.Watching : before.Choice : ask ? EntryChoice.Deciding : EntryChoice.Playing;
        _seats[id] = new Seat { Choice = choice, ArrivedAt = now };
        return choice;
    }

    // null: nem tudjuk (a plugin a pálya közben töltődött be, vagy bot): őt a csapata szerint kezeljük, mint régen.
    public EntryChoice? Of(ulong id) => _seats.TryGetValue(id, out var seat) ? seat.Choice : null;

    // A várakozók közé kerülhet-e.
    public bool MayPlay(ulong id) => Of(id) is null or EntryChoice.Playing;

    // Még tölti az új pályát, vagy épp most ért be: a csapatválasztása ekkor nem számít döntésnek.
    public bool Settling(ulong id, long now) => _seats.TryGetValue(id, out var seat) && (seat.LoadingSince != null || now - seat.ArrivedAt < SettleMs);

    // Most kint kell-e lennie nála a választónak.
    public bool Asks(ulong id, long now) =>
        _seats.TryGetValue(id, out var seat) && seat is { Choice: EntryChoice.Deciding, LoadingSince: null } && now - seat.ArrivedAt >= AskAfterMs;

    // Hány ezredmásodperce lépett be (a naplóhoz).
    public long SinceArrival(ulong id, long now) => _seats.TryGetValue(id, out var seat) ? now - seat.ArrivedAt : 0;

    public void Play(ulong id, long now) => Choose(id, EntryChoice.Playing, now);
    public void Watch(ulong id, long now) => Choose(id, EntryChoice.Watching, now);

    private void Choose(ulong id, EntryChoice choice, long now)
    {
        if (!_seats.TryGetValue(id, out var seat)) _seats[id] = seat = new Seat { ArrivedAt = now - SettleMs };
        seat.Choice = choice;
        seat.WatchNext = false;
        seat.OutSince = null;
    }

    // outside: játszania kellene, de nincs csapatban, és nem a tétlenség miatti szünetén van. OutMs után néző lesz: nem ragad a
    // kettő közé, és a pályaváltás sem teszi vissza. Igaz, ha most lett az.
    public bool LeftPlay(ulong id, bool outside, long now)
    {
        if (!_seats.TryGetValue(id, out var seat)) return false;
        if (!outside || seat.Choice != EntryChoice.Playing || Settling(id, now))
        {
            seat.OutSince = null;
            return false;
        }
        if (now - (seat.OutSince ??= now) < OutMs) return false;
        Watch(id, now);
        return true;
    }

    // A párbaja végén néző lesz; on hamis: mégsem. Igaz, ha változott.
    public bool WatchAfterDuel(ulong id, bool on, long now)
    {
        if (!_seats.TryGetValue(id, out var seat))
        {
            if (!on) return false;
            _seats[id] = seat = new Seat { Choice = EntryChoice.Playing, ArrivedAt = now - SettleMs };
        }
        if (seat.WatchNext == on) return false;
        seat.WatchNext = on;
        return true;
    }

    public bool WatchesNext(ulong id) => _seats.TryGetValue(id, out var seat) && seat.WatchNext;

    // Most kell-e a chatben is szólni neki (HintAtMs; mindegyik egyszer).
    public bool TakeHint(ulong id, long now)
    {
        if (!_seats.TryGetValue(id, out var seat) || seat.Choice != EntryChoice.Deciding || seat.LoadingSince != null) return false;
        if (seat.Hints >= HintAtMs.Length || now - seat.ArrivedAt < HintAtMs[seat.Hints]) return false;
        seat.Hints += 1;
        return true;
    }

    // Új pálya: mindenki tölt, a választása megmarad.
    public void MapChanged(long now)
    {
        foreach (var seat in _seats.Values)
        {
            seat.LoadingSince ??= now;
            seat.MissingSince = null;
            seat.OutSince = null;
        }
    }

    // Aki kilépett, azt elfelejti (ha visszajön, újra választ). present: akik most a szerveren vannak.
    public void Prune(IReadOnlySet<ulong> present, long now)
    {
        foreach (var (id, seat) in _seats.ToList())
        {
            if (seat.LoadingSince is { } loading)
            {
                if (now - loading > MapWaitMs) _seats.Remove(id);
            }
            else if (present.Contains(id)) seat.MissingSince = null;
            else if (now - (seat.MissingSince ??= now) >= GoneMs) _seats.Remove(id);
        }
    }

    // A percenkénti naplósorhoz.
    public (int Deciding, int Watching) Count(IEnumerable<ulong> present)
    {
        var choices = present.Select(Of).ToList();
        return (choices.Count(c => c == EntryChoice.Deciding), choices.Count(c => c == EntryChoice.Watching));
    }
}

// Hol áll a várakozó a sorban. Csak akkor van sor, ha nincs szabad aréna: különben pár másodpercen belül mindenkinek jut ellenfél.
internal static class EntryQueue
{
    // waiting: a várakozó emberek, és mióta várnak. null: nincs sor, vagy ő nem vár. A sorrend a Matchmaker-é: aki régebben vár, elöl.
    public static (int Place, int Waiting)? PlaceOf(ulong id, IEnumerable<(ulong Id, long Since)> waiting, int freeArenas)
    {
        if (freeArenas > 0) return null;
        var line = waiting.OrderBy(w => w.Since).ThenBy(w => w.Id).Select(w => w.Id).ToList();
        var place = line.IndexOf(id);
        return place < 0 || line.Count < 2 ? null : (place + 1, line.Count);
    }
}

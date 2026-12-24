// Saját aréna: a szabad játékosok párosítása (a tulajdonos döntése, 2026-11-08: „hasonló ELO-jú” ellenfél; 2026-12-05 óta
// pontozós párosító, a tulajdonos: „4-en játszottunk, és folyamatosan csak egy ember ellen dobott össze … a párosítás fair
// legyen, de mégis egy kicsit váltakozó”).
//
// Aki végzett egy párbajjal (vagy most lépett be), a várakozók közé kerül. A párosító a legrégebben várakozótól indul, és a
// többi várakozó közül a legjobb pontszámút választja:
//   - pontszám = ELO-különbség + büntetés a friss ellenfelekért (RecentPenalty: a legutóbbi 600, a 2–5. korábbi 300, 150,
//     100, 50 pont, mindkettejük listájából), így nem ismétlődik se A–B–A–B, se körbe hármasban ugyanaz;
//   - az előző ellenfél (visszavágó) csak akkor jöhet, ha mindketten legalább RematchWait ideje várnak (az elsőnél 2 mp,
//     ha már sorozatban játszottak egymás ellen, 4,5 mp; 2026-12-08 előtt az alap × a sorozat, legfeljebb 10 mp), és nincs
//     más: négy játékosnál a két párbaj szinte sosem ér véget egyszerre, és régen 2 mp után mindig a saját ellenfelét
//     kapta vissza mindenki. Ha senki más nem
//     játszik (nincs, aki közben felszabadulhatna, pl. ketten vannak a szerveren), rögtön (2026-12-04, a tulajdonos:
//     „gördülékenyebben”). Kamu adatos szimulációval (scripts/arena-core-test, 20 perc, 3–15 mp-es párbajok): 4 játékosnál a
//     visszavágók aránya 63%-ról ~23%-ra, a leghosszabb sorozat ugyanazzal 12-ről 4-re csökkent;
//   - fair párosítás: ha a legjobb szabad ellenfél is GapElo-nál messzebb van ELO-ban, de egy most párbajozó játékos
//     sokkal közelebb (feleakkora különbség), legfeljebb GapWait ideig megvárja (2026-12-08 óta a várakozással bővülő
//     ablak, lásd lent);
//   - elsőbbség (2026-12-07, a tulajdonos: „bizonyos esetekben indokolatlanul sokáig tart, mire a játékos megfelelő
//     ellenfelet kap”): aki már PriorityWaitMs (5, 2026-12-08 óta 3 mp) óta vár, azt a fair-szabály nem tartja vissza, a
//     legjobb szabadot kapja (a visszavágó-szabály marad). Az ok (szimulációval megtalálva): a fair-szabályt a később
//     érkező szemszögéből is nézte, így a régóta váró, eltérő ELO-jú játékost az újak rendre „átugrották”, és egymással
//     párosultak: szétszórt ELO-nál 10–14,5 mp várakozás, jóval a 3 mp-es fair-várakozás fölött. Emellett a visszavágó
//     előtti várakozás 5 mp-ről 4,5-re csökkent (FreshOpponentWaitSeconds; sorozatban 9, legfeljebb 10): a legrövidebb
//     párbaj (~3 mp) és az újraéledés (1 mp) után a vele együtt indult párbaj is épp véget érhet. Szimulációval (30 perc,
//     3–15 mp-es párbajok, 0–1200 és 150–1500 ELO, 4–12 játékos): a leghosszabb várakozás 10–14,5 → 9–10 mp, a játékosok
//     90%-a 5 helyett legfeljebb 4,5–4,8 mp-et vár, az átlag 3–8%-kal kevesebb; a párok ELO-különbsége legfeljebb 4%-kal
//     nagyobb, a visszavágók aránya 2–3 százalékponttal több (4 játékosnál 21 → 24%), a leghosszabb sorozat ugyanazzal
//     nem nőtt (4). Rövidebb elsőbbséggel (3 mp) a várakozás tovább csökkenne, de a párok ELO-különbsége 10–20%-kal nőne:
//     az a minőség rovására menne.
//   - felső határ (2026-12-08, a tulajdonos: „ne menjen 5 mp fölé, sőt jó lenne, ha mindig 1,5–2 mp lenne”): aki MaxWaitMs
//     (4,5 mp) óta vár, a legjobb szabad ellenfelet kapja, akkor is, ha az visszavágó, a bot vagy messze van ELO-ban. Az
//     első visszavágó 2 mp után jöhet (QuickRematchWaitMs), a sorozatban következő 4,5 mp után; az elsőbbség 3 mp, a
//     fair-várakozás 2 mp. Az ok a 2026-12-07-i naplóból: 1112 párosításból 127 várt 5 mp fölött, szinte mind 3–4
//     játékosnál (3 ember és a bot, vagy 4 ember), 9–10,2 mp-es csúccsal: a sorozatban kétszeresére, háromszorosára nőtt
//     visszavágó-várakozás (4,5 → 9 → 10 mp). Szimulációval (2–12 mp-es párbajok, 2–10 játékos, páratlan létszámnál a
//     bottal, 4 × 60 perc, szétszórt ELO): a leghosszabb várakozás 7,5–9,8 → 4,5 mp, 5 mp fölött 1,4–4,8% → 0, 2 mp fölött
//     43–52% → 17–23%, az átlag 1,9–2,2 → 1,4–1,7 mp. Az ára: több visszavágó (3–4 játékosnál 21–22 → 45%, 8–10 játékosnál
//     6–9 → 25–27%), és a harmadik egymás utáni ugyanazzal 3–4 játékosnál 1,5 → 12–14% (ez is csak 4,5 mp várakozás után).
//     Az elsőbbség 3 mp-ével a párok ELO-különbsége csak 3–6%-kal nagyobb, mint 4,5 mp-ével (a fenti 10–20%-os becslés még
//     a hosszú visszavágó-várakozással készült);
//   - ELO 3 (2026-12-08, a tulajdonos: „hasonló tudású ellenfél, a várakozás növelésével fokozatosan bővülő ELO-ablak,
//     több várakozó közül a legjobb párosítás, a kezdők ne a profikkal”): az „ELO” itt a párosítási érték (a bot
//     tudásértéke, src/services/arenaSkill.js: az új játékos 500, nem 0, így az első párbajaiban sem a legkezdőbbek
//     ellen; a látható ELO a nullázás után 0-ról indul, a tudásérték marad). A fair-szabály ablaka a várakozással nő
//     (GapBaseElo + GapGrowthEloPerSec × mp: 100, 1 mp után 200, 2 mp után 300; 3 mp után elsőbbség; eddig 2 mp-ig
//     250), és a várakozók közül nem érkezési sorrendben, mohón párosít, hanem a legjobb összpárosítást keresi
//     (BestPairs: a lehető legtöbb pár, a különbségek négyzetösszege a legkisebb, így egy nagyon egyenlőtlen pár helyett
//     két kicsit egyenlőtlen; akinek már elsőbbsége van, az kap párt). Szimulációval (2–12 mp-es párbajok, 550 ± 220-as
//     tudásértékek, 4/6/8/12 játékos, 6 × 60 perc): a párok átlagos különbsége 197/254/252/177 → 196/237/231/158, a
//     300 fölöttieké 27/33/32/17 → 26/30/27/15%, a kezdő (350 alatt) a profival (850 fölött) 0/4,9/3,6/3,0 →
//     0/3,9/3,2/2,3%; az átlagos várakozás 1,67/1,50/1,37/0,99 → 1,72/1,62/1,48/1,13 mp, a leghosszabb továbbra is 4,5 mp.
//     Szűkebb ablakkal tovább javulna a párok különbsége, de 2 mp fölé nőne az átlagos várakozás;
//   - !guns (2026-12-09, a tulajdonos: „ha kikapcsolnak adott köröket … tényleg ne dobjon be olyan köröket”): akinek nincs
//     közös bekapcsolt köre (pl. az egyik csak AK-47-et, a másik csak AWP-t hagyott), annak a párja IncompatiblePenalty-val
//     drágább, így ha van más szabad ellenfél, azt kapja. A várakozást ez nem növeli (a felső határ és a „minél több pár”
//     marad): ha nincs más, mégis összekerülnek, és a kör az egyikük választásából jön (ArenaLoadouts.ChooseRound);
//   - harmadszor egymás után nem (2026-12-15, a tulajdonos: „négy játékosnál … ugyanaz a két játékos kerül egymás ellen,
//     és a párok egyáltalán nem váltakoznak”): két ember, aki már kétszer egymás után játszott, csak akkor kerül harmadszor
//     össze, ha senki más nem játszik, vagy StreakBreakMaxWaitMs (20 mp) alatt sem szabadult fel senki más. Ez a felső
//     határ (4,5 mp) kivétele: így néha 5 mp-nél tovább is várnak (a tulajdonos döntése). A bottal játszott sorozatra
//     nem vonatkozik (páratlan létszámnál a bot a töltelék);
//   - legfeljebb annyi párt ad, ahány szabad aréna van (a régebben várakozók párjai előbb);
//   - a bot (páratlan létszámnál) csak végső eset: ember mindig emberrel párosul, ha van szabad, és a bot csak azt kapja,
//     akinek nem jutott ember (2026-11-10, átnézés).
// Kihívás (/kihívás a Discordon, 2026-11-18): a kihívó párok (forced) előre kerülnek, és egymás ellen kapnak arénát, amint
// mindketten várakoznak (az „előző ellenfél” szabály rájuk nem vonatkozik: a sorozatban újra és újra egymás ellen
// játszanak). Akinek a párja épp egy másik párbajban van (hold), nem kap más ellenfelet: megvárja.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal sealed class Matchmaker
{
    // Ennyi korábbi ellenfelet néz (a legutóbbi elöl); a plugin is ennyit tárol (InstantArena: _recentOpponents).
    public const int RecentDepth = 5;
    // Egy friss ellenfél „ára” ELO-pontban, aszerint, hány párbajjal korábban volt (a legutóbbi a legdrágább), mindkét
    // játékos listájából összeadva.
    public static readonly int[] RecentPenalty = { 600, 300, 150, 100, 50 };
    // A közös bekapcsolt kör nélküli pár ára (mint egy 500 ELO-s különbség).
    public const int IncompatiblePenalty = 500;
    // Senki sem vár ennél tovább, ha van szabad ellenfél: utána a legjobb szabadot kapja (visszavágó, bot, bármilyen ELO).
    // A sorozatban következő visszavágó is legfeljebb ennyit vár (lásd fent).
    public const long MaxWaitMs = 4500;
    // Az első visszavágó előtti várakozás (ha közben más is felszabadulhat).
    public const long QuickRematchWaitMs = 2000;
    // Harmadszor egymás után ugyanaz a két ember nem kerül össze, amíg más párbaj fut: megvárják, amíg valaki más felszabadul
    // (2026-12-15, a tulajdonos: „amikor négy játékos tartózkodik a szerveren … ugyanaz a két játékos kerül egymás ellen, és a
    // párok egyáltalán nem váltakoznak”; és a döntése: ezért néha 5 mp-nél tovább is várhatnak). Legfeljebb ennyi ideig.
    public const long StreakBreakMaxWaitMs = 20000;
    // Aki ennyi ideje vár, elsőbbséget kap: a fair-szabály (GapWindow) már nem tartja vissza (lásd fent).
    public const long PriorityWaitMs = 3000;
    // Fair párosítás: ekkora különbség fölött érdemes megvárni a közelebbi (most párbajozó) játékost; az ablak a várakozással
    // nő (másodpercenként GapGrowthEloPerSec), és PriorityWaitMs után már senkit sem tart vissza.
    public const int GapBaseElo = 100;
    public const int GapGrowthEloPerSec = 100;
    // A legjobb összpárosítás legfeljebb ennyi várakozó emberig (2^n állapot); fölötte a régi, mohó párosítás.
    public const int OptimalMax = 12;

    // A fair-ablak annak, aki waitMs óta vár.
    public static int GapWindow(long waitMs) => GapBaseElo + (int)(GapGrowthEloPerSec * Math.Max(0, waitMs) / 1000);

    private sealed record Waiting(ulong Id, int Elo, IReadOnlyList<ulong> Recent, long Since, bool Bot);

    private readonly Dictionary<ulong, Waiting> _waiting = new();
    // Az éppen futó TakePairs-hívás: van-e két játékosnak közös bekapcsolt köre (null: mindenki mindenkivel).
    private Func<ulong, ulong, bool>? _compatible;
    // Az éppen futó TakePairs-hívás: hány ember várakozik (a sorozat-tilalomhoz: van-e szabad harmadik).
    private int _humansWaiting;

    public Matchmaker(long rematchWaitMs = QuickRematchWaitMs) => RematchWaitMs = Math.Clamp(rematchWaitMs, 0, MaxWaitMs);

    // Az első visszavágó előtti várakozás (legfeljebb MaxWaitMs).
    public long RematchWaitMs { get; }

    // Mennyit vár a visszavágó előtt az, aki már ennyiszer játszott sorban ugyanazzal (1: az első visszavágó, utána a
    // felső határ).
    public long RematchWait(int streak) => streak <= 1 ? RematchWaitMs : MaxWaitMs;

    public int Count => _waiting.Count;

    public bool Contains(ulong id) => _waiting.ContainsKey(id);

    public IEnumerable<ulong> Ids => _waiting.Keys;

    // Mióta vár (a párosítás előtt); null, ha nem vár.
    public long? SinceOf(ulong id) => _waiting.TryGetValue(id, out var waiting) ? waiting.Since : null;

    // Várakozók közé (ha már ott van, a várakozás kezdete marad). recent: a korábbi ellenfelei, a legutóbbi elöl; ha nincs
    // megadva, a lastOpponent az egyetlen.
    public void Enqueue(ulong id, int elo, ulong? lastOpponent, long now, bool bot = false, IReadOnlyList<ulong>? recent = null)
    {
        var list = recent?.Take(RecentDepth).ToList()
            ?? (lastOpponent is ulong last ? new List<ulong> { last } : new List<ulong>());
        if (_waiting.TryGetValue(id, out var existing))
        {
            _waiting[id] = existing with { Elo = elo, Recent = list.Count > 0 ? list : existing.Recent, Bot = bot };
            return;
        }
        _waiting[id] = new Waiting(id, elo, list, now, bot);
    }

    public void Remove(ulong id) => _waiting.Remove(id);

    public void Clear() => _waiting.Clear();

    // A várakozás újraindul mindenkinek (a pályaszavazás után: amíg a szavazás tartott, nem volt párosítás, ezt nem a
    // párosító várakoztatta; különben a „4,5 mp után bárki” szabály és a napló is 30–60 mp-es várakozást látna).
    public void Restart(long now)
    {
        foreach (var id in _waiting.Keys.ToList()) _waiting[id] = _waiting[id] with { Since = now };
    }

    // A most induló párok (és kivéve őket a várakozók közül).
    // othersPlaying: játszik-e más (párbajban) a várakozókon kívül; ha nem, az előző ellenfél rögtön jöhet.
    // playingElos: a most párbajozó emberek ELO-ja (a fair párosításhoz: van-e közelebbi, aki hamarosan felszabadul).
    public List<(ulong A, ulong B)> TakePairs(int freeArenas, long now,
        IReadOnlyCollection<(ulong A, ulong B)>? forced = null, IReadOnlySet<ulong>? hold = null, bool othersPlaying = true,
        IReadOnlyCollection<int>? playingElos = null, Func<ulong, ulong, bool>? compatible = null)
    {
        _compatible = compatible;
        var pairs = new List<(ulong, ulong)>();
        var taken = new HashSet<ulong>();
        // Előbb a kihívó párok, ha mindketten várakoznak.
        foreach (var (x, y) in forced ?? Array.Empty<(ulong, ulong)>())
        {
            if (pairs.Count >= freeArenas) break;
            if (x == y || taken.Contains(x) || taken.Contains(y) || !_waiting.ContainsKey(x) || !_waiting.ContainsKey(y)) continue;
            taken.Add(x);
            taken.Add(y);
            pairs.Add((x, y));
        }
        // Utána mindenki más (a párjára váró kihívó kimarad). Előbb az emberek (a legrégebben várakozótól), a bot a végén:
        // így nem „veszi el” valakitől az emberi ellenfelet.
        var order = _waiting.Values
            .Where(w => !taken.Contains(w.Id) && (hold == null || !hold.Contains(w.Id)))
            .OrderBy(w => w.Bot).ThenBy(w => w.Since).ThenBy(w => w.Id).ToList();
        var humans = order.Where(w => !w.Bot).ToList();
        _humansWaiting = humans.Count;
        if (pairs.Count < freeArenas && humans.Count >= 2 && humans.Count <= OptimalMax)
        {
            // Az emberek legjobb összpárosítása; a szabad arénák a régebben várakozók párjainak jutnak.
            foreach (var (a, b) in BestPairs(humans, now, othersPlaying, playingElos))
            {
                if (pairs.Count >= freeArenas) break;
                taken.Add(a.Id);
                taken.Add(b.Id);
                pairs.Add((a.Id, b.Id));
            }
        }
        foreach (var a in order)
        {
            if (pairs.Count >= freeArenas) break;
            if (taken.Contains(a.Id)) continue;
            var pick = order
                .Where(b => b.Id != a.Id && !taken.Contains(b.Id) && Acceptable(a, b, now, othersPlaying, playingElos))
                .OrderBy(b => b.Bot).ThenBy(b => Score(a, b)).ThenBy(b => b.Since).ThenBy(b => b.Id)
                .FirstOrDefault();
            if (pick == null) continue;
            taken.Add(a.Id);
            taken.Add(pick.Id);
            pairs.Add((a.Id, pick.Id));
        }
        foreach (var (x, y) in pairs)
        {
            _waiting.Remove(x);
            _waiting.Remove(y);
        }
        return pairs;
    }

    // A várakozó emberek legjobb összpárosítása (a várakozás sorrendjében érkeznek; a pár régebben váró tagja elöl), a
    // régebben várakozók párjai elöl. Elsőbbség szerint: (1) a lehető legtöbb pár; (2) akinek már elsőbbsége van
    // (PriorityWaitMs), az kapjon párt, és ha valakinek mégis ki kell maradnia, ne a legrégebben váró legyen (LeftOutWeight); (3) a pontszámok (Score) négyzetösszege a legkisebb. Részhalmazonkénti dinamikus
    // programozás (legfeljebb 2^12 állapot), csak a megengedett (Acceptable) párokkal.
    private List<(Waiting A, Waiting B)> BestPairs(List<Waiting> people, long now, bool othersPlaying, IReadOnlyCollection<int>? playingElos)
    {
        var n = people.Count;
        var ok = new bool[n, n];
        var cost = new double[n, n];
        for (var i = 0; i < n; i++)
        {
            for (var j = i + 1; j < n; j++)
            {
                ok[i, j] = Acceptable(people[i], people[j], now, othersPlaying, playingElos);
                double score = Score(people[i], people[j]);
                cost[i, j] = score * score;
            }
        }
        var full = (1 << n) - 1;
        // best[mask]: a mask-beli játékosok legjobb párosítása: (párok, a kimaradók súlya, költség), és a döntés.
        var pairCount = new int[full + 1];
        var leftOut = new int[full + 1];
        var total = new double[full + 1];
        var partner = new int[full + 1];
        for (var mask = 1; mask <= full; mask++)
        {
            var i = System.Numerics.BitOperations.TrailingZeroCount(mask);
            var rest = mask & ~(1 << i);
            // i kimarad.
            var bestPairs = pairCount[rest];
            var bestLeft = leftOut[rest] + LeftOutWeight(now - people[i].Since);
            var bestCost = total[rest];
            var bestPartner = -1;
            for (var j = i + 1; j < n; j++)
            {
                if ((rest & (1 << j)) == 0 || !ok[i, j]) continue;
                var sub = rest & ~(1 << j);
                var p = pairCount[sub] + 1;
                var l = leftOut[sub];
                var c = total[sub] + cost[i, j];
                // Egyenlőségnél inkább párt kap a régebben váró (i), mint hogy kimaradjon.
                if (p > bestPairs || (p == bestPairs && (l < bestLeft || (l == bestLeft && (c < bestCost || (c == bestCost && bestPartner < 0))))))
                {
                    bestPairs = p;
                    bestLeft = l;
                    bestCost = c;
                    bestPartner = j;
                }
            }
            pairCount[mask] = bestPairs;
            leftOut[mask] = bestLeft;
            total[mask] = bestCost;
            partner[mask] = bestPartner;
        }
        var result = new List<(Waiting, Waiting)>();
        for (var mask = full; mask != 0;)
        {
            var i = System.Numerics.BitOperations.TrailingZeroCount(mask);
            var j = partner[mask];
            mask &= ~(1 << i);
            if (j < 0) continue;
            mask &= ~(1 << j);
            result.Add((people[i], people[j]));
        }
        return result;
    }

    // Mennyire „drága”, ha a waitMs óta váró most kimarad: PriorityWaitMs-ig semmi, utána LeftOutStepMs-onként eggyel több.
    // 2026-12-24 előtt mindenki egyformán számított: páratlan sornál, ha minden aréna foglalt volt, a kimaradót az ELO döntötte
    // el, így egy eltérő tudású játékos újra és újra kimaradhatott (scripts/arena-core-test, EntryScenarios.cs).
    public const long LeftOutStepMs = 5000;
    private static int LeftOutWeight(long waitMs) => waitMs < PriorityWaitMs ? 0 : 1 + (int)Math.Min(1000, (waitMs - PriorityWaitMs) / LeftOutStepMs);

    // A pár „ára”: ELO-különbség + a friss ellenfelek büntetése + a közös kör hiánya (kisebb a jobb).
    private int Score(Waiting a, Waiting b) => Math.Abs(a.Elo - b.Elo) + Penalty(a, b.Id) + Penalty(b, a.Id)
        + (_compatible != null && !_compatible(a.Id, b.Id) ? IncompatiblePenalty : 0);

    private static int Penalty(Waiting w, ulong other)
    {
        var sum = 0;
        for (var i = 0; i < w.Recent.Count && i < RecentPenalty.Length; i++)
        {
            if (w.Recent[i] == other) sum += RecentPenalty[i];
        }
        return sum;
    }

    private bool Acceptable(Waiting a, Waiting b, long now, bool othersPlaying, IReadOnlyCollection<int>? playingElos)
    {
        // Harmadszor egymás után (két ember): csak ha senki más nem játszik és nem is vár, vagy StreakBreakMaxWaitMs alatt
        // sem szabadult fel senki más. A felső határ előtt áll, mert a négy játékos két párja ritkán végez 4,5 mp-en belül
        // egymás után, és így mindig a saját ellenfelét kapta vissza mindenki (szimulációval: 4 játékosnál a párbajok 19%-a
        // volt legalább a harmadik egymás után ugyanazzal, leghosszabb sorozat 8 → 0%, 2; az átlagos várakozás 1,9 → 1,8 mp, a
        // 90%-a 4,5 → 3,6 mp alatt, mert a két pár ettől összehangolódik; az ára: a várakozások ~7%-a 5 mp fölött, legfeljebb
        // a másik párbaj végéig). Ha egy harmadik ember is szabad (pl. 3 ember és a bot, mindenki egyszerre végzett), vele
        // kapnak párt, várakozás nélkül.
        if (!a.Bot && !b.Bot && (othersPlaying || _humansWaiting > 2) && IsRematch(a, b) && Math.Max(Streak(a, b), Streak(b, a)) >= 2
            && (now - a.Since < StreakBreakMaxWaitMs || now - b.Since < StreakBreakMaxWaitMs)) return false;
        // Ha senki más nem játszik, nincs kire várni: bárki jöhet (ketten a szerveren: rögtön a visszavágó).
        if (!othersPlaying) return true;
        // Felső határ: aki már MaxWaitMs óta vár, a legjobb szabadot kapja (a pontszám szerint, tehát ha van friss ellenfél,
        // azt; ha nincs, a visszavágót vagy a botot).
        if (now - a.Since >= MaxWaitMs || now - b.Since >= MaxWaitMs) return true;
        if (IsRematch(a, b))
        {
            var wait = RematchWait(Math.Max(Streak(a, b), Streak(b, a)));
            if (now - a.Since < wait || now - b.Since < wait) return false;
        }
        // Elsőbbség: ha bármelyikük már PriorityWaitMs óta vár, a fair-szabály nem tartja tovább vissza (különben a régóta
        // váró, eltérő ELO-jú játékost az újonnan érkezők rendre „átugorhatnák”). A visszavágóra nem vonatkozik (arra a
        // felső határ).
        if (now - a.Since >= PriorityWaitMs || now - b.Since >= PriorityWaitMs) return true;
        // Fair párosítás (csak két ember között): ha a különbség nagyobb, mint a várakozással bővülő ablak (GapWindow), egy
        // ideig a közelebbi (feleakkora különbségű), épp párbajozó játékosra vár (bármelyikük, akinek van ilyen;
        // mindkettejük szemszögéből, különben a másik fél „elvinné”).
        var gap = Math.Abs(a.Elo - b.Elo);
        if (!a.Bot && !b.Bot && playingElos is { Count: > 0 })
        {
            foreach (var x in new[] { a, b })
            {
                if (gap > GapWindow(now - x.Since) && playingElos.Any(elo => Math.Abs(elo - x.Elo) * 2 <= gap)) return false;
            }
        }
        return true;
    }

    private static bool IsRematch(Waiting a, Waiting b) =>
        (a.Recent.Count > 0 && a.Recent[0] == b.Id) || (b.Recent.Count > 0 && b.Recent[0] == a.Id);

    // Hányszor játszott „a” sorban (a legutóbbitól visszafelé) „b” ellen.
    private static int Streak(Waiting a, Waiting b)
    {
        var count = 0;
        foreach (var id in a.Recent)
        {
            if (id != b.Id) break;
            count += 1;
        }
        return count;
    }
}

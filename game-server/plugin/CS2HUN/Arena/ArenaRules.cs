// Saját aréna: a csapata szerint ki kerül a várakozók közé, és ki kerül ki a párosításból.
//
// 2026-11-08 (a tulajdonos: „ha használom a !hide-ot … egy kis idő után mégis visszadob”): a SimpleAdmin !hide-ja
// (css_hide) megöli az admint, nézőnek, majd csapat nélkülire teszi. A párbaj vége után a rendszer mindkét felet
// visszatette a várakozók közé, és a csapat nélkülit T-be rakta: így az admin visszakerült egy arénába. Most csapatot
// csak az új belépő kap (ha még nem ment nézőnek), és az, aki maga kért csapatot; aki nézőnek vagy csapat nélkülire vált,
// kikerül a párosításból. A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen
// (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal enum ArenaJoin
{
    // Már T vagy CT: a várakozók közé.
    Queue,
    // Előbb T-be tesszük, aztán a várakozók közé.
    AssignTeamThenQueue,
    // Néző vagy csapat nélküli, és nem kért csapatot: kimarad.
    Skip,
}

internal static class ArenaRules
{
    // A CS2 csapatszámai: 0 = csapat nélkül, 1 = néző, 2 = T, 3 = CT.
    public const int NoTeam = 0;
    public const int Spectator = 1;

    public static bool Playing(int team) => team is 2 or 3;

    // assignTeam: most lépett be, vagy maga kért csapatot (jointeam).
    public static ArenaJoin Join(int team, bool assignTeam) =>
        Playing(team) ? ArenaJoin.Queue : assignTeam ? ArenaJoin.AssignTeamThenQueue : ArenaJoin.Skip;

    // Csapatváltáskor: aki nézőnek vagy csapat nélkülire vált (pl. !hide), kikerül a párosításból.
    public static bool LeavesOnTeamChange(int newTeam) => !Playing(newTeam);

    // Új belépő: csak akkor kap csapatot magától, ha még csapat nélküli (a belépés utáni 2 mp-ben nem ment nézőnek).
    public static bool AssignOnConnect(int team) => team == NoTeam;

    // A TAB-on a pontszám (ArenaScoreboard.cs): 1000 − aréna (aréna 1: 999), így az 1-es aréna van felül; aréna nélkül 0.
    public const int ScoreBase = 1000;
    // Az oldalak a párbajban (2026-12-11, a tulajdonos videója: győztesként az AK előkerül, majd ~0,45 mp múlva újra). A videón
    // az első előhúzás még a régi oldal kesztyűjével megy, a második már az újéval: az élve maradt győztes oldalváltásakor
    // (SwitchTeam, újraéledés nélkül) a játékos gépe a kéz modelljét később cseréli, és ezzel a fegyvert is újra előveszi.
    // Ezért aki élve marad, marad a saját oldalán (az ellenfele kerül a másikra); ha mindkettő él, vagy egyik sem, és már
    // különböző oldalon állnak, mindketten maradnak; különben véletlen. A csapat: 2 = T, 3 = CT. true: „A” lesz a T.
    public static bool ATerrorist(int teamA, bool aliveA, int teamB, bool aliveB, Random rng)
    {
        var keepA = aliveA && Playing(teamA);
        var keepB = aliveB && Playing(teamB);
        // Két élő ugyanazon az oldalon: egyiküknek váltania kell, véletlen, melyiknek.
        if (keepA && keepB && teamA == teamB) return rng.Next(2) == 0;
        if (keepA) return teamA == 2;
        if (keepB) return teamB != 2;
        if (Playing(teamA) && Playing(teamB) && teamA != teamB) return teamA == 2;
        return rng.Next(2) == 0;
    }

    public static int ScoreboardScore(int arena) => arena is >= 1 and < 100 ? ScoreBase - arena : 0;

    // Az új pár arénája: a legkisebb sorszámú, amelyben nem folyik párbaj, és nem vár benne más győztes (a pár saját
    // győztesének arénája szabadnak számít, de csak akkor marad ott, ha nincs kisebb szabad). null: nincs szabad.
    public static int? PairArena(IEnumerable<int> arenas, IEnumerable<int> dueling, IReadOnlyDictionary<int, ulong> holders, ulong a, ulong b)
    {
        var busy = dueling.ToHashSet();
        busy.UnionWith(holders.Where(h => h.Value != a && h.Value != b).Select(h => h.Key));
        var free = arenas.Where(n => !busy.Contains(n)).ToList();
        return free.Count == 0 ? null : free.Min();
    }

    // Váltakozó helyszín (2026-12-06, a tulajdonos: „mindig csak egy helyre dobja be az embereket, tudna ez váltakozni”):
    // a pár a pálya bármelyik szabad arénájába kerülhet, nem mindig a legkisebb sorszámúba. A kijelzett szám (TAB, „ARÉNA n”,
    // a kártya) ettől független: az PairSlot, így a TAB-on továbbra is az „aréna 1” van felül (a tulajdonos, 2026-12-04).
    //   - szabad: nem folyik benne párbaj, és nem vár benne más győztes (ugyanaz, mint PairArena);
    //   - ha lehet, egyikük sem játszott benne a legutóbbi párbajaiban (recentOfPair);
    //   - ezek közül a legrégebben használtak (lastUsed: a párbaj sorszáma, a sosem használt elöl) közül véletlenszerűen
    //     egy a legfeljebb `choice` darabból: körbejár az arénákon, de nem kiszámítható sorrendben.
    // null: nincs szabad.
    public static int? PickArena(IEnumerable<int> arenas, IEnumerable<int> dueling, IReadOnlyDictionary<int, ulong> holders, ulong a, ulong b,
        IReadOnlyDictionary<int, long> lastUsed, IReadOnlyCollection<int> recentOfPair, Random rng, int choice = 3)
    {
        var busy = dueling.ToHashSet();
        busy.UnionWith(holders.Where(h => h.Value != a && h.Value != b).Select(h => h.Key));
        var free = arenas.Where(n => !busy.Contains(n)).Distinct().ToList();
        if (free.Count == 0) return null;
        var fresh = free.Where(n => !recentOfPair.Contains(n)).ToList();
        if (fresh.Count == 0) fresh = free;
        var oldest = fresh.OrderBy(n => lastUsed.TryGetValue(n, out var at) ? at : long.MinValue).ThenBy(n => n)
            .Take(Math.Max(1, choice)).ToList();
        return oldest[rng.Next(oldest.Count)];
    }

    // A kijelzett aréna-szám: a legkisebb pozitív, amelyet nem használ folyó párbaj vagy egy másik várakozó győztes.
    public static int PairSlot(IEnumerable<int> usedSlots)
    {
        var used = usedSlots.ToHashSet();
        var slot = 1;
        while (used.Contains(slot)) slot += 1;
        return slot;
    }

    // Kés a kézben fegyveres körben (InstantArena.GuardAgainstKnife): mi a teendő a mostani kézben lévő tárgy alapján.
    // Remember: a fegyver van a kézben (a mostani kések megjegyezve); Stop: egy már látott kés, ezt a játékos vette elő;
    // Switch: újonnan kapott kés (a skinplugin cseréje), vissza a fegyverre.
    public enum KnifeGuardStep { Remember, Stop, Switch }

    public static KnifeGuardStep KnifeGuard(bool activeIsKnife, uint activeIndex, IReadOnlySet<uint> knownKnives) =>
        !activeIsKnife ? KnifeGuardStep.Remember : knownKnives.Contains(activeIndex) ? KnifeGuardStep.Stop : KnifeGuardStep.Switch;

    // A párbaj tárgyai ennyivel a helyére tevés (teleport) után jönnek, embernél és botnál egyformán (InstantArena.GiveLoadout).
    // A skinplugin (WeaponPaints) születéskor a következő képkockán „lastinv”-et küld a játékos gépének, kesztyű-skinnél még
    // egyet 0,08 mp-es időzítővel (64 tickes szerveren legfeljebb ~0,1 mp-cel a születés után). A tárgyaknak ezek után kell a
    // géphez érniük (a csatornán sorban érkeznek), különben a „lastinv” a kést veszi elő. 0,2 mp: a második „lastinv” után
    // még legalább ~6 képkocka tartalék; ennyi a teleport és az előhúzás kezdete közti üres kéz.
    public const float LoadoutDelay = 0.2f;

    // Ha a párbaj valamelyik játékosa kesztyű-skinnel éled újra (2026-12-10, a tulajdonos: „nem mindig de még mindig van
    // olyan hogy ugyanúgy duplán veszi elő a fegyvert”): a skinplugin a második „lastinv”-vel együtt a játékosmodell
    // „first_or_third_person” részét 0-ra állítja, és 0,2 mp-es időzítővel vissza 1-re (WeaponPaints GivePlayerGloves). Ez
    // a születés után legfeljebb ~0,33 mp-cel jön, 0,2 mp-es kiosztásnál már a fegyver előhúzása közben, és a játékos
    // gépén a kéz újraépül: a fegyver újra előkerül. Ilyenkor a tárgyak ez után jönnek, mindkét játékosnál egyszerre.
    public const float GloveLoadoutDelay = 0.4f;

    public static float LoadoutDelayFor(bool respawnWithGloves) => respawnWithGloves ? GloveLoadoutDelay : LoadoutDelay;

    // A kiosztás sorrendje (InstantArena.GiveLoadout): kés, pisztoly, elsődleges fegyver, egyszerre (az utoljára kapott kerül
    // kézbe). 2026-12-06 és 2026-12-10 között embernél fegyveres körben a kés 1 mp-cel később jött; azóta nem (LoadoutDelay).
    public static List<string> GiveOrder(string? primary, string? secondary, bool knife)
    {
        var order = new List<string>();
        if (knife) order.Add("weapon_knife");
        if (!string.IsNullOrWhiteSpace(secondary)) order.Add(secondary);
        if (!string.IsNullOrWhiteSpace(primary)) order.Add(primary);
        return order;
    }

    // Dupla előhúzás mérése (2026-12-06, a tulajdonos: „am_winterbound pályán ritkán még előfordul … hogy kétszer veszi elő
    // a fegyvert … ezeket tudnád figyelni, hogy hányszor, meg milyen pályán”): a kiosztás után a kézben lévő fegyvert
    // mintavételezzük. Az első, a körhöz illő tárgy a mérce (fegyveres körben lőfegyver, késkörben kés). Ha később ugyanaz a
    // fegyver (ugyanaz a név) van kézben, de másik entitás vagy másik tárgy-azonosító (ItemID), akkor a játék újra elővette:
    // ezt a játékos maga nem tudja előidézni (a saját váltása ugyanazt az entitást veszi elő). Ha másik fegyverre vált (pl.
    // pisztolyra), az az ő döntése, nem számít.
    public enum DrawStep { Wait, Baseline, Same, Redraw }

    public sealed class DrawWatch
    {
        private readonly bool _knifeRound;
        public string? Name { get; private set; }
        public uint Index { get; private set; }
        public ulong Item { get; private set; }

        public DrawWatch(bool knifeRound) => _knifeRound = knifeRound;

        public DrawStep Step(bool isKnife, string name, uint index, ulong item)
        {
            if (isKnife != _knifeRound) return Name == null ? DrawStep.Wait : DrawStep.Same;
            if (Name == null)
            {
                (Name, Index, Item) = (name, index, item);
                return DrawStep.Baseline;
            }
            // Késkörben a skinplugin másik késtípusra (névre) is cserélhet: ott minden kés ugyanannak számít.
            if (!_knifeRound && name != Name) return DrawStep.Same;
            if (index == Index && item == Item) return DrawStep.Same;
            (Name, Index, Item) = (name, index, item);
            return DrawStep.Redraw;
        }
    }

    // Az item_equip-sorrend a kiosztás után (Arena/DeployWatch.cs): ismétlés, ha egy tárgy kétszer került elő (ugyanaz a
    // fegyver újra, vagy váltás és vissza: a kéz a fegyverről máshova és vissza). A kiosztásban egyszer-egyszer előkerülő
    // kés, pisztoly és fegyver rendben van.
    public static bool DeployRepeats(IReadOnlyList<string> items) =>
        items.GroupBy(item => item, StringComparer.OrdinalIgnoreCase).Any(group => group.Count() > 1);

    // Korai ismétlés (2026-12-11, a mai napló): a kiosztás után 1–2,5 mp-cel a játékos maga veszi elő a kést (futáshoz),
    // majd vissza a fegyvert; ez nem hiba, de a fenti mérés ismétlésnek számolta. Hibának csak az számít, ha egy tárgy
    // DeployEarlyMs-en belül kerül elő másodszor (a korábbi elővétele után, ugyanabban a sorban).
    public const long DeployEarlyMs = 1000;

    public static bool DeployRepeatsEarly(IReadOnlyList<(long Ms, string Item)> items, long earlyMs = DeployEarlyMs)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (ms, item) in items)
        {
            if (!seen.Add(item) && ms < earlyMs) return true;
        }
        return false;
    }

    // Az élve maradt győztes régi fegyvereinek tűzzárja (InstantArena.Equip): a kiosztásig (késleltetés + tartalék), ütemben.
    public static int AttackLockTicks(float delaySeconds, int tickRate = 64) => (int)Math.Ceiling(delaySeconds * tickRate) + 8;

    // A kezdőpont az arénán belül: ha több is van az oldalon, nem ugyanaz, mint legutóbb (lastSpot), véletlenszerűen.
    public static int PickSpot(int count, int? lastIndex, Random rng)
    {
        if (count <= 1) return 0;
        if (lastIndex is not int last || last < 0 || last >= count) return rng.Next(count);
        var pick = rng.Next(count - 1);
        return pick >= last ? pick + 1 : pick;
    }
}

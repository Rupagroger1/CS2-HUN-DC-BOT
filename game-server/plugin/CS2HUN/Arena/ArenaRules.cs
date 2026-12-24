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

    // Akinek a klánjelét (az aréna számát) törölni kell: néző vagy csapat nélküli, és van neki. A most belépőé null, nem üres
    // szöveg (2026-12-24, az éles naplóban: „aréna-hiba (ClearArenaTag … NullReferenceException”).
    public static bool ClearsTag(int team, string? tag) => !Playing(team) && !string.IsNullOrEmpty(tag);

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

    // A születés képkockájában (2026-12-21, a tulajdonos: „ez a fegyveres duplikáció bugg végre el tünne … ezt mindenkinél
    // csinálja”). Eddig a tárgyak mindig a születés UTÁN jöttek (0,2 mp, ill. a 2026-12-16-i „azonnali” próbán egy képkockával
    // később), így a játékos gépe egy már élő, általa jósolt testen kapta a szerver elővételét, és a két idővonal (a szerveré
    // és a gép jóslása) néha kétszer játszotta le az előhúzást: a szerver mindig egyet látott, a gép kb. minden második
    // kiosztásnál kettőt, nagyobb pingnél gyakrabban, skin, kártya, kés és újraéledés nélkül is. A hivatalos játék és a
    // deathmatch pluginok a fegyvert a születés képkockájában adják: a gép a születést és a kézben lévő fegyvert egy
    // frissítésben kapja. Ha a születéskor a kesztyűhöz nem kell a WeaponPaints-nek nyúlnia (nincs „lastinv”), így megy.
    // Ez magában nem volt elég: az is számít, hogy a képkocka melyik pontján történik (2026-12-22, FrameStart.cs).
    public const float SpawnLoadoutDelay = 0f;

    // Kesztyű újraéledéskor (2026-12-14, a tulajdonos két videója: újraéledő vesztesként és újraéledő győztesként is
    // kétszer vette elő a fegyvert, a szerver ekkor is egy elővételt látott). A 21:34-es videón az első előhúzásnál még
    // sötét, alap kesztyű látszik, a másodiknál már a saját kesztyűje: a második előhúzást a játékos gépe csinálja, amikor
    // a kesztyűt (és vele a kezet) újraépíti. A WeaponPaints (build-466, OnPlayerSpawn → GivePlayerGloves) MINDEN
    // újraéledéskor törli a kesztyű festését, 0,08 mp múlva új tárgy-azonosítóval (ItemID) újraírja, és „lastinv”-et meg
    // testrész-váltást (first_or_third_person 0, majd 1) küld, akkor is, ha a játékoson már pontosan ez a kesztyű van (a
    // test újraéledéskor megtartja). A gép az új tárgy-azonosítójú kesztyűt újként kezeli, és a kezet a fegyver
    // előhúzása után épít újra. Ezért a születéskori kesztyűt a CS2HUN dönti el (SpawnLook.cs): ha a testen már a jó
    // kesztyű van, a kesztyűhöz nem nyúl senki, és a gépnek nincs mit újraépítenie.
    //
    // A kesztyű, ahogy a WeaponPaints szerint lennie kell: típus (tárgy-sorszám) és festés.
    public readonly record struct GloveLook(ushort Def, int Paint, int Seed, float Wear);

    // A testen lévő kesztyű (CCSPlayerPawn.m_EconGloves): típus, tárgy-azonosító, fiók (a játékos saját, Steames kesztyűjén
    // ott a fiókja; a WeaponPaints-é 0), kész-e, és hány festés-tulajdonsága van (NetworkedDynamicAttributes). A tulajdonságok
    // értékét a CounterStrikeSharp nem tudja kiolvasni (a NetworkedVector csak CHandle-t ad vissza, minden mást kivétellel
    // dob: 2026-12-14 este így lett minden újraéledés „nincs kesztyű” → újraírva), ezért csak a darabszámuk.
    public readonly record struct WornGlove(ushort Def, ulong ItemId, uint AccountId, bool Initialized, int Attributes);

    // Amit a WeaponPaints legutóbb ráírt, ahogy fél másodperccel utána a testen mértük: ez a tárgy (típus, tárgy-azonosító,
    // tulajdonságok száma) ezzel a kinézettel. Ha a következő születéskor ugyanez a tárgy van rajta, és ugyanez a kinézet
    // jár (a player_spawn idején mérve, az előző élet végén), akkor a kesztyű a jó. A játék a Respawn alatt, a player_spawn
    // után lenullázza: ezt a SpawnLookNow ugyanabban a képkockában erről a feljegyzésről írja vissza.
    public readonly record struct GloveRecord(ushort Def, ulong ItemId, int Attributes, GloveLook Look);

    // Mi változott a testen az előző újraéledés vége óta: semmi; csak a testrész-beállítás (a modell beépített kesztyűjét
    // rejtő first_or_third_person, a testrész-maszkban); vagy a modell (oldalváltás, ügynök), illetve nem tudjuk.
    public enum LookChange { None, Hands, Model }

    public static LookChange LookChangeAt(bool newAgent, bool known, bool sameModel, bool sameMask) =>
        newAgent || !known || !sameModel ? LookChange.Model : !sameMask ? LookChange.Hands : LookChange.None;

    // Mi történjen újraéledéskor: None: nincs kesztyű, nincs teendő. Keep: a jó kesztyű van rajta, ugyanazzal a modellel
    // és testrész-beállítással: nem nyúlunk hozzá. KeepHands: a jó kesztyű, ugyanaz a modell, de a testrész-beállítás
    // visszaállt: a beépített kesztyű újra rejtve (first_or_third_person 1), a kesztyű marad (ahogy a ready-up plugin teszi
    // a már rajta lévő kesztyűnél: „Already on: only the default-gloves bodygroup”). KeepNewModel: a jó kesztyű van rajta,
    // de a modell más lett (oldalváltás, ügynök): a kesztyű marad (ugyanaz a tárgy), a beépített rejtve. Apply: más kesztyű
    // jár, vagy nem tudjuk (első újraéledés, másik oldal más kesztyűvel, új választás): a WeaponPaints írja újra, a régi
    // módon. Strip: ezen az oldalon nincs kesztyűje, de a WeaponPaints festett kesztyűje van rajta: a WeaponPaints veszi le
    // a festést, a régi módon.
    public enum GloveStep { None, Keep, KeepHands, KeepNewModel, Apply, Strip }

    // A testen még az a tárgy van-e, amit a WeaponPaints legutóbb ráírt, és ugyanez a kinézet jár-e most is.
    public static bool StillWears(WornGlove worn, GloveRecord? record, GloveLook look) =>
        record is { } r && r.Look == look && look.Paint > 0 && worn.Def == look.Def && worn.Def == r.Def
        && worn.ItemId != 0 && worn.ItemId == r.ItemId && worn.Initialized && worn.Attributes > 0 && worn.Attributes == r.Attributes;

    // Fél másodperccel a WeaponPaints írása után: ha a testen a várt típusú, kész, festett kesztyű van, ez a feljegyzés
    // (különben nincs: a következő születéskor újraírja).
    public static GloveRecord? RecordAfterWrite(WornGlove worn, GloveLook? look) =>
        look is { } l && l.Paint > 0 && worn.Def == l.Def && worn.ItemId != 0 && worn.Initialized && worn.Attributes > 0
            ? new GloveRecord(worn.Def, worn.ItemId, worn.Attributes, l)
            : null;

    // A WeaponPaints-é a testen lévő kesztyű (típusa van, fiókja nincs); a játékos saját, Steames kesztyűjén ott a fiókja.
    public static bool PluginGlove(WornGlove worn) => worn.Def != 0 && worn.AccountId == 0;

    // A döntés újraéledéskor. wanted: a WeaponPaints szerint ezen az oldalon járó kesztyű (null: nincs). record: amit a
    // WeaponPaints legutóbb ráírt (null: nincs adat). change: mi változott a testen az előző újraéledés vége óta.
    public static GloveStep GloveAtSpawn(WornGlove worn, GloveLook? wanted, GloveRecord? record, LookChange change)
    {
        // A WeaponPaints (build-466) levételkor csak a festést törli: ha az már nincs rajta, nincs mit levenni.
        if (wanted is not { } look) return PluginGlove(worn) && worn.Attributes > 0 ? GloveStep.Strip : GloveStep.None;
        if (!StillWears(worn, record, look)) return GloveStep.Apply;
        return change switch
        {
            LookChange.Model => GloveStep.KeepNewModel,
            LookChange.Hands => GloveStep.KeepHands,
            _ => GloveStep.Keep,
        };
    }

    // A fegyverek várakozása a születéskori kesztyű-döntés szerint (SpawnLook.cs). A szerver lényege a pörgős, gyors kör
    // (2026-12-14, a tulajdonos: „ezt a lassú fegyver elővételt pedig kerüljük el … A szerver értelme és az egyedisége még
    // mindig a pörgős gyors körök”): sosem több, mint a #407 előtt volt. Ha a kesztyű marad, nincs, vagy csak a modell más
    // (Keep, KeepHands, None, KeepNewModel: a modellt a SpawnLookNow még a születés képkockájában visszaírja), a születés
    // képkockájában (SpawnLoadoutDelay, 2026-12-21; előtte 0,2, új modellnél 0,4 mp); ha a WeaponPaints írja újra vagy veszi
    // le (Apply, Strip), GloveLoadoutDelay: a WeaponPaints ilyenkor a következő képkockán és 0,08 mp múlva „lastinv”-et küld
    // a gépnek, és ha a fegyverek már ott vannak, az a kést venné elő. A #407 1 mp-es várakozása (Apply) visszavéve: a
    // tulajdonos szerint lassú lett, és a második előhúzás így is megmaradt.
    public static float LoadoutDelayAfter(GloveStep step) => step switch
    {
        GloveStep.Apply or GloveStep.Strip => GloveLoadoutDelay,
        _ => SpawnLoadoutDelay,
    };

    // Ugyanaz a modell-e: a „models/” mappa utáni rész szerint (a WeaponPaints „agents/models/…”-t ír, a játék régebben
    // „characters/models/…”-t), kis- és nagybetűtől, perjeltől és a lefordított „_c” végtől függetlenül; ha az egyik csak a
    // vége, az is egyezik. Üres vagy null: nem tudjuk (más).
    public static bool SameModel(string? a, string? b)
    {
        static string Norm(string s)
        {
            var n = s.Trim().Replace('\\', '/').ToLowerInvariant();
            if (n.EndsWith(".vmdl_c")) n = n[..^2];
            var parts = n.Split('/');
            var at = Array.LastIndexOf(parts, "models");
            return at >= 0 && at < parts.Length - 1 ? string.Join('/', parts[(at + 1)..]) : n;
        }
        if (string.IsNullOrWhiteSpace(a) || string.IsNullOrWhiteSpace(b)) return false;
        var (x, y) = (Norm(a), Norm(b));
        if (x == y) return true;
        var (longer, shorter) = x.Length >= y.Length ? (x, y) : (y, x);
        return longer.EndsWith("/" + shorter);
    }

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

    // A kezdőpont az arénán belül: ha több is van az oldalon, nem ugyanaz, mint legutóbb (lastSpot), véletlenszerűen.
    public static int PickSpot(int count, int? lastIndex, Random rng)
    {
        if (count <= 1) return 0;
        if (lastIndex is not int last || last < 0 || last >= count) return rng.Next(count);
        var pick = rng.Next(count - 1);
        return pick >= last ? pick + 1 : pick;
    }
}

// Ranglépés a képernyő közepén (a tulajdonos kérése, 2026-12-04: „mikor valaki rangot lép, akkor arra hívja fel a játékos
// figyelmét egy hanggal meg középen egy animációval is … menőn, profin”).
//
//   RANGLÉPÉS                         (nagy, arany: szürkéből aranyba, utána arany–borostyán csillogás)
//   Silver Elite Master               (nagy: az új rang a rangcsoport színében; két fehér villanás, utána lüktet)
//
// 2026-12-05 később (a tulajdonos: „A ranglépés lehetne nagyobb, kiemeltebb, mert most alig látszik”): a „RANGLÉPÉS” már nem
// a kis betűs első sor („R A N G L É P É S”), hanem a fő sor betűjével nagyban (fontSize-xxl, 40 px); fölötte és alatta az üres
// kis sor (ArenaBanner.Lead, Tail), mint a különleges köröknél: a CS2 csak így mutatja a nagy sorokat.
//
// Csak ez a két sor (2026-12-05, a tulajdonos: „alul nem kell kiírni, hogy melyik rangból melyikbe lépett, elég csak annyi,
// hogy ranglépés és a rang”; az „ÚJ RANGCSOPORT” fejléc is kikerült: „nagyon hülyén hangzik”). Mindkét sor az első kockától
// kint van (csak a színük változik), hogy a CS2 doboza ne változtasson méretet (a párbaj kártyájánál is így, ArenaBanner.cs).
// A kockákat a plugin minden képkockán újraküldi (CenterShow.cs). Új rangcsoportnál (pl. Silverből Gold Nova) a rang még
// egyszer felvillan.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal static class RankUpBanner
{
    public const int StepMs = 90;
    public const int ShimmerMs = 350;
    // 2026-12-05 óta 4 mp (eddig 5; a tulajdonos: „1 másodperccel rövidüljön a megjelenésük a középső kártyáknak”).
    public const int TotalMs = 4000;

    public static readonly string[] Names =
    {
        "Silver I", "Silver II", "Silver III", "Silver IV", "Silver Elite", "Silver Elite Master",
        "Gold Nova I", "Gold Nova II", "Gold Nova III", "Gold Nova Master",
        "Master Guardian I", "Master Guardian II", "Master Guardian Elite", "Distinguished Master Guardian",
        "Legendary Eagle", "Legendary Eagle Master", "Supreme Master First Class", "Global Elite",
    };

    private const string White = "#FFFFFF";
    private const string Grey = "#9AA0A6";
    private const string Dim = "#5C6370";
    private const string Amber = "#FFB000";
    private const string Gold = "#FFD24A";

    public static string NameOf(int tier) => Names[Math.Clamp(tier, 0, Names.Length - 1)];

    // A rangcsoport (0 Silver, 1 Gold Nova, 2 Master Guardian, 3 Legendary Eagle, 4 Supreme, 5 Global Elite).
    public static int GroupOf(int tier) => Math.Clamp(tier, 0, Names.Length - 1) switch
    {
        <= 5 => 0,
        <= 9 => 1,
        <= 13 => 2,
        <= 15 => 3,
        16 => 4,
        _ => 5,
    };

    // A rangcsoport színe és világosabb árnyalata (a weboldal arena.css --t-… színei, src/services/arenaTiers.js).
    public static (string Accent, string Light) Colors(int tier) => GroupOf(tier) switch
    {
        0 => ("#AAB5C5", "#E3E9F2"),
        1 => ("#E8BD54", "#FFE38F"),
        2 => ("#7FA8FF", "#BCD0FF"),
        3 => ("#B892FF", "#DCC6FF"),
        4 => ("#FF8A7A", "#FFC3BA"),
        _ => ("#FFD36A", "#FFF1B8"),
    };

    // Ranglépés-e: csak felfelé (a rangvédelem miatti esés vagy a változatlan rang nem az).
    public static bool IsRankUp(int? before, int? after) =>
        before is int b && after is int a && a > b && b >= 0 && a < Names.Length;

    // A kockák időrendben (BannerFrame, mint a párbaj kártyájánál).
    public static List<BannerFrame> Frames(int oldTier, int newTier, string headerText)
    {
        oldTier = Math.Clamp(oldTier, 0, Names.Length - 1);
        newTier = Math.Clamp(newTier, 0, Names.Length - 1);
        var (accent, light) = Colors(newTier);
        var newGroup = GroupOf(newTier) != GroupOf(oldTier);
        var header = headerText.ToUpperInvariant();
        var title = NameOf(newTier);
        // 2026-12-05: egy fokkal nagyobb, a párbaj kártyájának fő sorával azonos betűvel (ArenaBanner.Title): a keskenyebb
        // betűvel a hosszú rangnév is egy sorban marad.
        // Aznap később a mért szélességekhez igazítva (a 300 px-es dobozban kb. 250 px fér el): a „Master Guardian I” fontSize-xl
        // méretben a szélén volt, a „Supreme Master First Class” fontSize-m méretben feleslegesen kicsi.
        var size = title.Length <= 13 ? "fontSize-xxl" : title.Length <= 15 ? "fontSize-xl" : title.Length <= 21 ? "fontSize-l"
            : title.Length <= 26 ? "fontSize-ml" : "fontSize-m";

        var frames = new List<BannerFrame>();
        var at = 0;
        void Add(string headerColor, string titleColor, int stepMs)
        {
            frames.Add(new BannerFrame(at, Html(header, headerColor, title, size, titleColor), 2));
            at += stepMs;
        }

        // Belépő: a sötétből előtűnik, két fehér villanás (új rangcsoportnál három), utána a rang színe.
        Add(Dim, Dim, StepMs);
        Add(Grey, Grey, StepMs);
        Add(Gold, White, StepMs);
        Add(Gold, light, StepMs);
        Add(Amber, accent, StepMs);
        Add(Gold, White, StepMs);
        Add(Amber, accent, StepMs);
        if (newGroup)
        {
            Add(White, White, StepMs);
            Add(Gold, light, StepMs);
        }
        // Csillogás a kint maradás végéig: a fejléc arany–borostyán, a rang a csoport két árnyalata.
        var pulse = 0;
        while (at < TotalMs)
        {
            var even = pulse++ % 2 == 0;
            Add(even ? Amber : Gold, even ? light : accent, ShimmerMs);
        }
        frames[^1] = frames[^1] with { Seconds = 1 };
        return frames;
    }


    // „RANGLÉPÉS” → „R A N G L É P É S”, „1V1 PÁRBAJ” → „1 V 1 · P Á R B A J” (a HTML a több szóközt egynek
    // veszi, ezért a szavak közé pont kerül).
    public static string Spaced(string text) =>
        string.Join(" · ", text.ToUpperInvariant().Split(' ', StringSplitOptions.RemoveEmptyEntries).Select(word => string.Join(" ", word.ToCharArray())));

    private static string Html(string header, string headerColor, string title, string size, string titleColor) =>
        ArenaBanner.Lead + ArenaBanner.Title(header, "fontSize-xxl", headerColor) + "<br>"
        + ArenaBanner.Title(title, size, titleColor) + ArenaBanner.Tail;
}

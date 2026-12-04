// Ranglépés a képernyő közepén (a tulajdonos kérése, 2026-12-04: „mikor valaki rangot lép, akkor arra hívja fel a játékos
// figyelmét egy hanggal meg középen egy animációval is … menőn, profin”).
//
//   R A N G L É P É S                 (kis fejléc: szürkéből aranyba, utána arany–borostyán csillogás)
//   Silver Elite Master               (nagy: az új rang a rangcsoport színében; két fehér villanás, utána lüktet)
//   Silver Elite » Silver Elite Master   (kicsi: honnan hová)
//
// Mindhárom sor az első kockától kint van (csak a színük változik), hogy a CS2 doboza ne változtasson méretet (a párbaj
// kártyájánál is így, ArenaBanner.cs). A kockákat a plugin minden képkockán újraküldi (CenterShow.cs). Új rangcsoportnál
// (pl. Silverből Gold Nova) a fejléc más („Ú J · R A N G C S O P O R T”), és még egyszer felvillan.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

// A szövegek a nyelvi fájlból: „RANGLÉPÉS”, „ÚJ RANGCSOPORT”.
internal sealed record RankUpText(string Header, string GroupHeader);

internal static class RankUpBanner
{
    public const int StepMs = 90;
    public const int ShimmerMs = 350;
    public const int TotalMs = 5000;

    public static readonly string[] Names =
    {
        "Silver I", "Silver II", "Silver III", "Silver IV", "Silver Elite", "Silver Elite Master",
        "Gold Nova I", "Gold Nova II", "Gold Nova III", "Gold Nova Master",
        "Master Guardian I", "Master Guardian II", "Master Guardian Elite", "Distinguished Master Guardian",
        "Legendary Eagle", "Legendary Eagle Master", "Supreme Master First Class", "Global Elite",
    };

    // Rövid nevek az alsó sorba (a weboldal is így rövidít, site.js: SHORT).
    private static readonly Dictionary<string, string> Short = new()
    {
        ["Distinguished Master Guardian"] = "Distinguished MG",
        ["Master Guardian Elite"] = "MG Elite",
        ["Master Guardian I"] = "MG I",
        ["Master Guardian II"] = "MG II",
        ["Legendary Eagle Master"] = "LE Master",
        ["Supreme Master First Class"] = "Supreme",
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
    public static List<BannerFrame> Frames(int oldTier, int newTier, RankUpText text)
    {
        oldTier = Math.Clamp(oldTier, 0, Names.Length - 1);
        newTier = Math.Clamp(newTier, 0, Names.Length - 1);
        var (accent, light) = Colors(newTier);
        var newGroup = GroupOf(newTier) != GroupOf(oldTier);
        var header = Spaced(newGroup ? text.GroupHeader : text.Header);
        var title = NameOf(newTier);
        var size = title.Length <= 14 ? "fontSize-xl" : title.Length <= 22 ? "fontSize-l" : "fontSize-m";
        var path = $"{ShortOf(NameOf(oldTier))} » {ShortOf(title)}";

        var frames = new List<BannerFrame>();
        var at = 0;
        void Add(string headerColor, string titleColor, string pathColor, int stepMs)
        {
            frames.Add(new BannerFrame(at, Html(header, headerColor, title, size, titleColor, path, pathColor), 2));
            at += stepMs;
        }

        // Belépő: a sötétből előtűnik, két fehér villanás (új rangcsoportnál három), utána a rang színe.
        Add(Dim, Dim, Dim, StepMs);
        Add(Grey, Grey, Dim, StepMs);
        Add(Gold, White, Dim, StepMs);
        Add(Gold, light, Dim, StepMs);
        Add(Amber, accent, Dim, StepMs);
        Add(Gold, White, Grey, StepMs);
        Add(Amber, accent, Grey, StepMs);
        if (newGroup)
        {
            Add(White, White, Grey, StepMs);
            Add(Gold, light, Grey, StepMs);
        }
        // Csillogás a kint maradás végéig: a fejléc arany–borostyán, a rang a csoport két árnyalata.
        var pulse = 0;
        while (at < TotalMs)
        {
            var even = pulse++ % 2 == 0;
            Add(even ? Amber : Gold, even ? light : accent, Grey, ShimmerMs);
        }
        frames[^1] = frames[^1] with { Seconds = 1 };
        return frames;
    }

    public static string ShortOf(string name) => Short.TryGetValue(name, out var s) ? s : name;

    // „RANGLÉPÉS” → „R A N G L É P É S”, „ÚJ RANGCSOPORT” → „Ú J · R A N G C S O P O R T” (a HTML a több szóközt egynek
    // veszi, ezért a szavak közé pont kerül).
    public static string Spaced(string text) =>
        string.Join(" · ", text.ToUpperInvariant().Split(' ', StringSplitOptions.RemoveEmptyEntries).Select(word => string.Join(" ", word.ToCharArray())));

    private static string Html(string header, string headerColor, string title, string size, string titleColor, string path, string pathColor) =>
        $"<font class='fontSize-s' color='{headerColor}'>{header}</font><br>"
        + $"<font class='{size}' color='{titleColor}'><b>{title}</b></font><br>"
        + $"<font class='fontSize-s' color='{pathColor}'>{path}</font>";
}

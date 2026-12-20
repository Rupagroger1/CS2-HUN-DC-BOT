// Ranglépés a képernyő közepén (a tulajdonos kérése, 2026-12-04: „mikor valaki rangot lép, akkor arra hívja fel a játékos
// figyelmét egy hanggal meg középen egy animációval is … menőn, profin”).
//
//   (üres kis sor)
//   RANGLÉPÉS                         (nagy, arany; a sötétből előtűnik, fehéren villan, végigfut rajta a fénycsík)
//   Master Guardian I                 (az új rang a rangcsoport színében; utána rajta is végigfut a fénycsík)
//   (üres kis sor)
//
// Csak ez a két sor (2026-12-05, a tulajdonos: „elég csak annyi, hogy ranglépés és a rang”; „ÚJ RANGCSOPORT” fejléc nincs),
// a „RANGLÉPÉS” nagyban (2026-12-05: „lehetne nagyobb, kiemeltebb”). Új rangcsoportnál (pl. Silverből Gold Nova) a rang még
// egyszer felvillan.
//
// 2026-12-20 (a tulajdonos: „A ranglépésnél jelenleg két középső panelt küld a rendszer … jelenjenek meg egymás mellett vagy
// egymással harmonizáló, egységes formában”): a ranglépés ugyanaz a négysoros váz, mint a párbaj kártyája (ArenaBanner.cs:
// kis felső sor, nagy fő sor, a 24 px-es harmadik sor, kis alsó sor), ezért ugyanabban a dobozban, méretváltás nélkül
// mehet át a párbaj kártyájába. Ha a párbaj kártyája is kint van (vagy közben jön), a kettő egy panel (CenterShow.cs):
// MergedMs-ig a ranglépés, utána a kártya, a felső sorában az új ranggal (Ribbon: „▲ MASTER GUARDIAN I”). Egyedül 4 mp.
// Minden kocka ugyanakkora (csak a színek változnak); a kockákat a plugin minden képkockán újraküldi.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal static class RankUpBanner
{
    public const int StepMs = 90;
    public const int GlintEveryMs = 1200;
    // Egyedül ennyi ideig van kint (2026-12-05 óta 4 mp; a tulajdonos: „1 másodperccel rövidüljön”); a párbaj kártyájával
    // egy panelben ennyi a ranglépés része (utána a kártya jön).
    public const int TotalMs = 4000;
    public const int MergedMs = 1800;

    public static readonly string[] Names =
    {
        "Silver I", "Silver II", "Silver III", "Silver IV", "Silver Elite", "Silver Elite Master",
        "Gold Nova I", "Gold Nova II", "Gold Nova III", "Gold Nova Master",
        "Master Guardian I", "Master Guardian II", "Master Guardian Elite", "Distinguished Master Guardian",
        "Legendary Eagle", "Legendary Eagle Master", "Supreme Master First Class", "Global Elite",
    };

    private const string White = ArenaBanner.White;
    private const string Grey = ArenaBanner.Grey;
    private const string Dim = ArenaBanner.Dim;
    private const string Gold = ArenaBanner.Gold;
    private const string GoldLight = "#FFF1B8";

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

    // A kockák időrendben (BannerFrame, mint a párbaj kártyájánál). heroSize és tailSize: a fő sor és az alsó üres sor
    // mérete; a párbaj kártyájával egy panelben a kártyáéval egyezik, hogy a doboz ne váltson méretet.
    public static List<BannerFrame> Frames(int oldTier, int newTier, string headerText, string heroSize = "fontSize-xxl", string tailSize = "fontSize-m")
    {
        oldTier = Math.Clamp(oldTier, 0, Names.Length - 1);
        newTier = Math.Clamp(newTier, 0, Names.Length - 1);
        var (accent, light) = Colors(newTier);
        var newGroup = GroupOf(newTier) != GroupOf(oldTier);
        var header = headerText.ToUpperInvariant();
        var title = NameOf(newTier);
        var size = TitleSize(title);
        var tail = $"<br><font class='{tailSize}'>&nbsp;</font>";
        string Html(string top, string rank) => ArenaBanner.Lead + top + "<br>" + rank + tail;
        string Head(string color, int glint = int.MinValue) => ArenaBanner.Glint(header, heroSize, color, GoldLight, glint);
        string Rank(string color, int glint = int.MinValue) => ArenaBanner.Glint(title, size, color, light, glint);

        var frames = new List<BannerFrame>();
        var at = 0;
        void Add(string html, int stepMs)
        {
            frames.Add(new BannerFrame(at, html, 2));
            at += stepMs;
        }

        // Belépő: a sötétből előtűnik, fehéren villan, utána az arany fejlécen, majd a rangon végigfut a fénycsík.
        Add(Html(Head(Dim), Rank(Dim)), StepMs);
        Add(Html(Head(Grey), Rank(Grey)), StepMs);
        Add(Html(Head(White), Rank(White)), StepMs);
        Add(Html(Head(Gold), Rank(light)), StepMs);
        foreach (var position in ArenaBanner.GlintPositions(header)) Add(Html(Head(Gold, position), Rank(accent)), ArenaBanner.GlintStepMs);
        foreach (var position in ArenaBanner.GlintPositions(title)) Add(Html(Head(Gold), Rank(accent, position)), ArenaBanner.GlintStepMs);
        if (newGroup)
        {
            Add(Html(Head(Gold), Rank(White)), StepMs);
            Add(Html(Head(Gold), Rank(light)), StepMs);
        }
        // Kint maradás: arany fejléc, a rang a csoport színében; GlintEveryMs-onként a rangon újra végigfut a fénycsík.
        var steady = Html(Head(Gold), Rank(accent));
        var last = TotalMs - 1000;
        while (at < last)
        {
            Add(steady, GlintEveryMs);
            foreach (var position in ArenaBanner.GlintPositions(title))
            {
                if (at >= last) break;
                Add(Html(Head(Gold), Rank(accent, position)), ArenaBanner.GlintStepMs);
            }
        }
        frames.RemoveAll(frame => frame.AtMs >= last);
        frames.Add(new BannerFrame(last, steady, 1));
        return frames;
    }

    // Az új rang sora: 24 px (fontSize-l), ami nem fér el, kisebb (a párbaj kártyáján az ellenfél sora is 24 px).
    public static string TitleSize(string title) =>
        ArenaBanner.TextWidth(title, 24, ArenaBanner.Condensed) <= ArenaBanner.LineWidth ? "fontSize-l"
        : ArenaBanner.TextWidth(title, 20, ArenaBanner.Condensed) <= ArenaBanner.LineWidth ? "fontSize-ml" : "fontSize-m";

    // Ranglépés után a párbaj kártyájának felső sora: „▲ MASTER GUARDIAN I” (a háromszög arany, a rang a csoport színében).
    public static RankRibbon Ribbon(int tier) => new(NameOf(tier).ToUpperInvariant(), Colors(tier).Accent);

    public static string RibbonHtml(RankRibbon ribbon) =>
        ArenaBanner.Span("▲&nbsp;&nbsp;", "fontSize-s", Gold) + ArenaBanner.Span(ribbon.Name.Replace(" ", "&nbsp;"), "fontSize-s", ribbon.Color);

    // „RANGLÉPÉS” → „R A N G L É P É S”, „1V1 PÁRBAJ” → „1 V 1 · P Á R B A J” (a HTML a több szóközt egynek
    // veszi, ezért a szavak közé pont kerül).
    public static string Spaced(string text) =>
        string.Join(" · ", text.ToUpperInvariant().Split(' ', StringSplitOptions.RemoveEmptyEntries).Select(word => string.Join(" ", word.ToCharArray())));
}

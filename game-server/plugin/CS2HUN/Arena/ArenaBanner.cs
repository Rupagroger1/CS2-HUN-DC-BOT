// Különleges kör (noscope, csak fejlövés) felirata a képernyő közepén, animálva (a tulajdonos kérése, 2026-11-09: „az
// egyedi körök legyenek kiemelve középen valami menő animációval … amikor only noscope van, vagy only headshot”).
//
// A CS2 középső szövegdoboza (PrintToCenterHtml) nem tud mozgást, ezért képkockákat küldünk egymás után (ahogy egy
// felvillanó felirat): a felirat kicsiből nagyra nő, a két oldalán a jelek kifelé „robbannak”, a színe fehérből pirosra
// vált, egy fehér villanás után lüktet, alatta a szabály egy mondatban és a párbaj adatai (aréna, fegyver, ellenfél).
// Összesen ~2,6 másodperc, az utolsó kocka még 4 másodpercig látszik.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

// Mikor (a párbaj kezdetétől, ezredmásodperc), mit, és meddig maradjon kint (másodperc), ha nem jön újabb kocka.
internal sealed record BannerFrame(int AtMs, string Html, int Seconds);

internal static class ArenaBanner
{
    public const int IntroStepMs = 90;
    public const int PulseStepMs = 250;
    public const int PulseCount = 8;
    public const int FinalSeconds = 4;

    // Belépő: méret, szín, a jelek száma a két oldalon.
    private static readonly (string Size, string Color, int Marks)[] Intro =
    {
        ("fontSize-s", "#FFFFFF", 0),
        ("fontSize-m", "#FFE066", 1),
        ("fontSize-l", "#FFA040", 2),
        ("fontSize-xl", "#FF3030", 3),
        ("fontSize-xl", "#FFFFFF", 3),
        ("fontSize-xl", "#FF3030", 2),
    };

    private static readonly string[] PulseColors = { "#FF3030", "#FF7A45" };

    public static List<BannerFrame> Frames(string header, string title, string hint, string info)
    {
        var frames = new List<BannerFrame>();
        var at = 0;
        foreach (var (size, color, marks) in Intro)
        {
            frames.Add(new BannerFrame(at, Title(size, color, marks, title), 1));
            at += IntroStepMs;
        }
        for (var i = 0; i < PulseCount; i++)
        {
            var color = PulseColors[i % PulseColors.Length];
            frames.Add(new BannerFrame(at, Full(header, color, i % 2 == 0 ? 2 : 1, title, hint, info), 1));
            at += PulseStepMs;
        }
        frames.Add(new BannerFrame(at, Full(header, PulseColors[0], 2, title, hint, info), FinalSeconds));
        return frames;
    }

    // A játékosnév a feliratban: a < és > ne törje meg a HTML-t.
    public static string Safe(string text) => text.Replace("<", "‹").Replace(">", "›");

    private static string Title(string size, string color, int marks, string title)
    {
        var left = new string('»', marks);
        var right = new string('«', marks);
        var text = marks > 0 ? $"{left} {title} {right}" : title;
        return $"<font class='{size}' color='{color}'>{text}</font>";
    }

    private static string Full(string header, string color, int marks, string title, string hint, string info) =>
        $"<font class='fontSize-s' color='#C0C0C0'>{header}</font><br>"
        + Title("fontSize-xl", color, marks, title)
        + $"<br><font class='fontSize-m' color='#FFFFFF'>{hint}</font>"
        + (info.Length > 0 ? $"<br>{info}" : "");
}

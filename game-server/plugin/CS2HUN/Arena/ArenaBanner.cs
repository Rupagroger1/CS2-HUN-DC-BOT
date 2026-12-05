// A párbaj kártyája a képernyő közepén (a tulajdonos kérései, 2026-11-09: „az egyedi körök legyenek kiemelve középen valami
// menő animációval”; utána, képpel: „ez a dolog jelenleg buggol, plusz hamar eltűnik … legyen letisztult, komoly, de mégis
// egyedi … minden új kör elején legyen kiemelve: Aréna 1 – AWP, Ellenfél: Matyi … ne tűnjön el gyorsan … az egyedi köröket
// még jobban emeld ki … egyedi kör a kés- és a Zeus-kör is”).
//
// - Minden párbaj elején: „ARÉNA 3 · AWP”, alatta „Ellenfél: Matyi (1042 ELO)”. Rövid felvillanás (a fegyver neve fehérből
//   borostyánra vált), utána kint marad (InfoSeconds, alapból 3 mp; különleges körnél 4; 2026-12-05 előtt 4 és 6, a
//   tulajdonos: „1-2 másodperccel hamarabb tűnjenek el”).
// - Különleges kör (noscope, csak fejlövés, kés, Zeus, 2026-12-04 óta az R8 Revolver is): csak a kör neve nagyban, a kör
//   színében, alatta az ellenfél sora (2026-12-05 óta fejléc és aréna–fegyver sor nélkül). A név színe fehérből a kör színére vált, egyszer fehéren villan, utána fél másodpercenként lüktet (két
//   árnyalat), 1 mp-cel tovább marad kint, mint a sima kártya. A betűméret végig ugyanaz, hogy a doboz mérete ne
//   változzon (2026-11-10: a korábbi „kicsiből nagyra nő” belépőnél a doboz is méretet váltott).
// - Nincs a sor szélére tett jel (a „»» … ««” a CS2 dobozában új sorba tört, 2026-11-09, a tulajdonos képe), és minden sor
//   rövid (a hosszú név levágva), hogy ne törjön.
// - A kockákat a plugin minden képkockán újraküldi (CenterShow.cs, FrameAt): a CS2 a középső dobozt magától hamar
//   bezárja, és a ritkán (másodpercenként) újraküldött kártya ezért összecsukódott, kifehéredett és újra kinyílt
//   (2026-11-10, a tulajdonos videója).
// - FONTOS: minden középső kártya első sora kicsi (fontSize-s). Ha az első sor nagy betűs, a CS2 csak azt mutatja, a többi
//   sort levágja: 2026-11-10/11-én („ARÉNA 1 · USP-S”, ellenfél nélkül) és 2026-12-05-én is (a tulajdonos képei: „ARÉNA 1 ·
//   SSG 08”, „REVOLVER-KÖR”, „KÉSKÖR”, alattuk semmi). 2026-12-05 óta a szöveges fejléc („1V1 PÁRBAJ”, „KÜLÖNLEGES KÖR”)
//   helyett előbb egy rövid színes sáv, aznap később (a tulajdonos: „vegyük ki felülről azt a kicsi vízszintes vonalat …
//   maradjon ugyanilyen a mérete”) egy üres, kis betűs sor az első sor (Lead): nem látszik, de a doboz mérete ugyanaz, és
//   a CS2 a többi sort is mutatja.
// - 2026-12-05: a betűk egy fokkal nagyobbak (a tulajdonos: „valamivel lehetnek nagyobbak ezek a kártyák”).
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

// Mikor (a párbaj kezdetétől, ezredmásodperc), mit, és meddig maradjon kint (másodperc), ha nem jön újabb kocka.
internal sealed record BannerFrame(int AtMs, string Html, int Seconds);

internal enum DuelKind
{
    Normal,
    NoScope,
    HeadshotOnly,
    Knife,
    Zeus,
    Revolver,
}

// A kártya szövegei (a nyelvi fájlból): „ARÉNA 3”, „AWP”, „Ellenfél:”, „Matyi”, „1042 ELO” (bot ellen „bot”: a botnak
// nincs ELO-ja; 2026-11-10, átnézés: korábban „1000 ELO” állt).
// Rank, RankColor: az ellenfél rangja és a rangcsoport színe (2026-12-04; üres: nincs, pl. bot).
internal sealed record DuelCard(string Arena, string Weapon, string OpponentLabel, string Opponent, string Detail,
    string Rank = "", string RankColor = "");

// A különleges kör neve: „NOSCOPE KÖR”. Magyarázó mondat nincs (a tulajdonos, 2026-11-10: „A távcső nem nyílik – csípőből
// lőj! … meg az ehhez hasonló szövegeket töröld, felesleges”), és 2026-12-05 óta „KÜLÖNLEGES KÖR” fejléc és aréna–fegyver sor
// sincs (a tulajdonos: „elég csak annyi, hogy NOSCOPE KÖR, ELLENFÉL Matyi Silver II · 1042 ELO … nem kell a fölösleges írás”).
internal sealed record SpecialText(string Title);

internal static class ArenaBanner
{
    public const int IntroStepMs = 120;
    public const int HoldStepMs = 1000;
    public const int PulseStepMs = 500;
    public const int SpecialExtraSeconds = 1;
    // 2026-12-05 óta 16 (eddig 20): a nagyobb betűkkel a hosszú név ne törje két sorba az ellenfél sorát.
    public const int MaxNameLength = 16;

    private const string White = "#FFFFFF";
    private const string Grey = "#9AA0A6";
    private const string Dim = "#5C6370";
    private const string Amber = "#FFB000";
    private const string Gold = "#FFD24A";

    public static DuelKind KindOf(ArenaLoadout loadout) => loadout.Special switch
    {
        ArenaSpecial.NoScope => DuelKind.NoScope,
        ArenaSpecial.HeadshotOnly => DuelKind.HeadshotOnly,
        _ when loadout.Primary.Length == 0 && loadout.Secondary.Length == 0 => DuelKind.Knife,
        _ when loadout.Primary.Equals("weapon_taser", StringComparison.OrdinalIgnoreCase) => DuelKind.Zeus,
        _ when loadout.Primary.Length == 0 && loadout.Secondary.Equals("weapon_revolver", StringComparison.OrdinalIgnoreCase) => DuelKind.Revolver,
        _ => DuelKind.Normal,
    };

    // A különleges kör színe és világosabb árnyalata (a lüktetéshez).
    public static (string Accent, string Light) Colors(DuelKind kind) => kind switch
    {
        DuelKind.NoScope => ("#FF3B3B", "#FF9090"),
        DuelKind.HeadshotOnly => ("#FF7A1A", "#FFB47A"),
        DuelKind.Knife => ("#38BDF8", "#A5E4FF"),
        DuelKind.Zeus => ("#FFD600", "#FFF08A"),
        DuelKind.Revolver => ("#4ADE80", "#BBF7D0"),
        _ => (Amber, Gold),
    };

    // Sima kártya (special == null) vagy különleges kör. holdSeconds: ennyi ideig marad kint a sima kártya.
    public static List<BannerFrame> Frames(DuelCard card, DuelKind kind, SpecialText? special, int holdSeconds)
    {
        var frames = new List<BannerFrame>();
        holdSeconds = Math.Clamp(holdSeconds, 2, 30);
        if (kind == DuelKind.Normal || special == null)
        {
            // Az üres első sor, alatta „ARÉNA 2 · M4A1-S”, legalul az ellenfél (2026-12-05 óta „1V1 PÁRBAJ” fejléc nélkül).
            frames.Add(new BannerFrame(0, Card(card, White), 2));
            frames.Add(new BannerFrame(150, Card(card, Amber), 2));
            for (var at = HoldStepMs; at < holdSeconds * 1000; at += HoldStepMs)
            {
                frames.Add(new BannerFrame(at, Card(card, Amber), at + HoldStepMs >= holdSeconds * 1000 ? 1 : 2));
            }
            return frames;
        }
        var (accent, light) = Colors(kind);
        var big = special.Title.Length <= 11 ? "fontSize-xl" : "fontSize-l";
        // Belépő: a név színe fehérből a kör színére vált, egy fehér villanás (a méret végig ugyanaz).
        var intro = new[] { White, light, accent, White, accent };
        var at2 = 0;
        foreach (var color in intro)
        {
            frames.Add(new BannerFrame(at2, Special(card, special, accent, big, color), 2));
            at2 += IntroStepMs;
        }
        // Lüktetés a kör két árnyalatában, amíg kint van.
        var end = (holdSeconds + SpecialExtraSeconds) * 1000;
        var pulse = 0;
        for (var at = PulseStepMs; at < end; at += PulseStepMs, pulse++)
        {
            var color = pulse % 2 == 0 ? light : accent;
            frames.Add(new BannerFrame(at, Special(card, special, accent, big, color), at + PulseStepMs >= end ? 1 : 2));
        }
        return frames;
    }

    // A kártya képe az indulása után elapsedMs-mal: az utolsó kocka, aminek az ideje már eljött (a kockák időrendben).
    public static string FrameAt(IReadOnlyList<BannerFrame> frames, long elapsedMs)
    {
        var html = frames.Count > 0 ? frames[0].Html : "";
        foreach (var frame in frames)
        {
            if (frame.AtMs > elapsedMs) break;
            html = frame.Html;
        }
        return html;
    }

    // Meddig van kint a kártya (ezredmásodperc az indulásától): az utolsó kocka ideje + a kint maradása.
    public static long EndMs(IReadOnlyList<BannerFrame> frames) =>
        frames.Count == 0 ? 0 : frames[^1].AtMs + frames[^1].Seconds * 1000L;

    // A játékosnév a kártyán: a < és > ne törje meg a HTML-t, a túl hosszú név ne törje két sorba a dobozt.
    public static string Safe(string text)
    {
        var safe = text.Replace("<", "‹").Replace(">", "›").Trim();
        return safe.Length > MaxNameLength ? safe[..(MaxNameLength - 1)].TrimEnd() + "…" : safe;
    }

    // 2026-12-04, a tulajdonos képe: „középen ezek a dolgok nézhetnének ki jobban, komolyabban, kicsit élesebben,
    // profibban”. Tisztább rangsor: az aréna halványabb, a fegyver félkövér és a kártya egyetlen kiemelő színe; az ellenfél neve fehér, mellette a rangja a
    // rangcsoport színében és az ELO, zárójel nélkül. Kevesebb szín (eddig fehér, borostyán és arany is), mindenhol ugyanaz.
    private static string Card(DuelCard card, string weaponColor) =>
        Lead
        + $"<font class='fontSize-xl' color='{Grey}'>{card.Arena}</font><font class='fontSize-xl' color='{Dim}'>  ·  </font>"
        + $"<font class='fontSize-xl' color='{weaponColor}'><b>{card.Weapon}</b></font><br>"
        + OpponentLine(card) + Tail;

    // „ELLENFÉL Matyi Gold Nova II · 1042 ELO” (rang nélkül, pl. bot ellen: „ELLENFÉL Orin · BOT”).
    private static string OpponentLine(DuelCard card) =>
        $"<font class='fontSize-m' color='{Grey}'>{card.OpponentLabel}  </font><font class='fontSize-l' color='{White}'><b>{card.Opponent}</b></font>"
        + (card.Rank.Length > 0 ? $"<font class='fontSize-m' color='{(card.RankColor.Length > 0 ? card.RankColor : Grey)}'>  {card.Rank}</font>" : "")
        + $"<font class='fontSize-m' color='{Grey}'>  ·  {card.Detail}</font>";

    // Különleges kör: csak a kör neve (félkövér, a kör színében) és alatta az ellenfél sora (2026-12-05, a tulajdonos: „elég
    // csak annyi, hogy NOSCOPE KÖR, ELLENFÉL Matyi Silver II · 1042 ELO … nem kell a fölösleges írás”).
    private static string Special(DuelCard card, SpecialText special, string accent, string size, string titleColor) =>
        Lead
        + $"<font class='{size}' color='{titleColor}'><b>{special.Title}</b></font><br>"
        + OpponentLine(card) + Tail;

    // A kártya első sora: üres, kis betűs sor (a CS2 csak így mutatja a többi sort, lásd fent). Nem látszik, de ugyanakkora
    // helyet foglal, mint 2026-12-05-ig a rövid színes sáv, így a doboz mérete nem változott.
    public const string Lead = "<font class='fontSize-s'>&nbsp;</font><br>";

    // Az utolsó sor: ugyanilyen üres, kis betűs sor, hogy a szöveg függőlegesen is a doboz közepén legyen (2026-12-05, a
    // tulajdonos: „középre helyezd a szövegeket … fontos az összkép”; a fenti üres sor miatt a szöveg lejjebb ült).
    public const string Tail = "<br><font class='fontSize-s'>&nbsp;</font>";

    // Ellenfélkeresés (2026-12-04, a tulajdonos: „újítsd fel még az ellenfél keresése kártyát is”; 2026-12-05: „ott is elég
    // csak ennyi, nem kell az is, hogy 1v1 párbaj”): félkövéren „ELLENFÉL KERESÉSE”. Eddig fölötte három rövid sáv volt,
    // amelyeken egy borostyán fény futott végig; 2026-12-05 óta (a tulajdonos: „az összesből vegyük ki felülről azt a kicsi
    // vízszintes vonalat”) fölötte az üres első sor (Lead), és a felirat színe lüktet (fehér → arany → borostyán → arany).
    // A doboz mérete közben nem változik. Legfeljebb seconds másodpercig (a várakozás végén a plugin leállítja).
    public const int WaitingStepMs = 300;

    public static List<BannerFrame> Waiting(string title, int seconds)
    {
        var frames = new List<BannerFrame>();
        var end = Math.Clamp(seconds, 2, 600) * 1000;
        var colors = new[] { White, Gold, Amber, Gold };
        var step = 0;
        for (var at = 0; at < end; at += WaitingStepMs, step++)
        {
            var html = Lead + $"<font class='fontSize-xl' color='{colors[step % colors.Length]}'><b>{title}</b></font>" + Tail;
            frames.Add(new BannerFrame(at, html, at + WaitingStepMs >= end ? 1 : 2));
        }
        return frames;
    }
}

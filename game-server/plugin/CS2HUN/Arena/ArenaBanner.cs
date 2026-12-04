// A párbaj kártyája a képernyő közepén (a tulajdonos kérései, 2026-11-09: „az egyedi körök legyenek kiemelve középen valami
// menő animációval”; utána, képpel: „ez a dolog jelenleg buggol, plusz hamar eltűnik … legyen letisztult, komoly, de mégis
// egyedi … minden új kör elején legyen kiemelve: Aréna 1 – AWP, Ellenfél: Matyi … ne tűnjön el gyorsan … az egyedi köröket
// még jobban emeld ki … egyedi kör a kés- és a Zeus-kör is”).
//
// - Minden párbaj elején: „ARÉNA 3 · AWP”, alatta „Ellenfél: Matyi (1042 ELO)”. Rövid felvillanás (a fegyver neve fehérből
//   borostyánra vált), utána kint marad (InfoSeconds, alapból 4 mp; különleges körnél 6).
// - Különleges kör (noscope, csak fejlövés, kés, Zeus, 2026-12-04 óta az R8 Revolver is): csak a kör neve nagyban, a kör
//   színében, alatta az ellenfél sora (2026-12-05 óta fejléc és aréna–fegyver sor nélkül). A név színe fehérből a kör színére vált, egyszer fehéren villan, utána fél másodpercenként lüktet (két
//   árnyalat), 2 mp-cel tovább marad kint, mint a sima kártya. A betűméret végig ugyanaz, hogy a doboz mérete ne
//   változzon (2026-11-10: a korábbi „kicsiből nagyra nő” belépőnél a doboz is méretet váltott).
// - Nincs a sor szélére tett jel (a „»» … ««” a CS2 dobozában új sorba tört, 2026-11-09, a tulajdonos képe), és minden sor
//   rövid (a hosszú név levágva), hogy ne törjön.
// - A kockákat a plugin minden képkockán újraküldi (CenterShow.cs, FrameAt): a CS2 a középső dobozt magától hamar
//   bezárja, és a ritkán (másodpercenként) újraküldött kártya ezért összecsukódott, kifehéredett és újra kinyílt
//   (2026-11-10, a tulajdonos videója).
// - A sima kártya fölött is kis fejléc („1V1 PÁRBAJ”): fejléc nélkül a CS2 az „Ellenfél” sort nem mutatta (lásd Frames).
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
// Header: a sima kártya kis fejléce („1V1 PÁRBAJ”, lásd Frames); HeaderColor: a színe (üres: szürke; télen jégkék, Season.cs).
// Rank, RankColor: az ellenfél rangja és a rangcsoport színe (2026-12-04; üres: nincs, pl. bot).
internal sealed record DuelCard(string Arena, string Weapon, string OpponentLabel, string Opponent, string Detail, string Header = "", string HeaderColor = "",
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
    public const int SpecialExtraSeconds = 2;
    public const int MaxNameLength = 20;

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
            // Kis fejléc a kártya fölött, mint a különleges körnél („KÜLÖNLEGES KÖR”). Nélküle a CS2 csak az első sort
            // mutatta, az „Ellenfél” sor nem látszott (2026-11-10 és 11-11, a tulajdonos képei: „ARÉNA 1 · AWP”, ellenfél
            // nélkül), pedig a szerver elküldte; a fejléccel kezdődő különleges kártyán ugyanez a sor mindig látszott.
            frames.Add(new BannerFrame(0, Normal(card, White), 2));
            frames.Add(new BannerFrame(150, Normal(card, Amber), 2));
            for (var at = HoldStepMs; at < holdSeconds * 1000; at += HoldStepMs)
            {
                frames.Add(new BannerFrame(at, Normal(card, Amber), at + HoldStepMs >= holdSeconds * 1000 ? 1 : 2));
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
            frames.Add(new BannerFrame(at2, Special(card, special, big, color), 2));
            at2 += IntroStepMs;
        }
        // Lüktetés a kör két árnyalatában, amíg kint van.
        var end = (holdSeconds + SpecialExtraSeconds) * 1000;
        var pulse = 0;
        for (var at = PulseStepMs; at < end; at += PulseStepMs, pulse++)
        {
            var color = pulse % 2 == 0 ? light : accent;
            frames.Add(new BannerFrame(at, Special(card, special, big, color), at + PulseStepMs >= end ? 1 : 2));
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
    // profibban”. Tisztább rangsor: a fejléc ritkított, halvány nagybetű („1 V 1 · P Á R B A J”, mint a ranglépésnél); az
    // aréna halványabb, a fegyver félkövér és a kártya egyetlen kiemelő színe; az ellenfél neve fehér, mellette a rangja a
    // rangcsoport színében és az ELO, zárójel nélkül. Kevesebb szín (eddig fehér, borostyán és arany is), mindenhol ugyanaz.
    private static string Normal(DuelCard card, string weaponColor) =>
        (card.Header.Length > 0 ? $"<font class='fontSize-s' color='{(card.HeaderColor.Length > 0 ? card.HeaderColor : Grey)}'>{RankUpBanner.Spaced(card.Header)}</font><br>" : "") + Card(card, weaponColor);

    private static string Card(DuelCard card, string weaponColor) =>
        $"<font class='fontSize-l' color='{Grey}'>{card.Arena}</font><font class='fontSize-l' color='{Dim}'>  ·  </font>"
        + $"<font class='fontSize-l' color='{weaponColor}'><b>{card.Weapon}</b></font><br>"
        + OpponentLine(card);

    // „ELLENFÉL Matyi Gold Nova II · 1042 ELO” (rang nélkül, pl. bot ellen: „ELLENFÉL Orin · BOT”).
    private static string OpponentLine(DuelCard card) =>
        $"<font class='fontSize-s' color='{Grey}'>{card.OpponentLabel}  </font><font class='fontSize-m' color='{White}'><b>{card.Opponent}</b></font>"
        + (card.Rank.Length > 0 ? $"<font class='fontSize-s' color='{(card.RankColor.Length > 0 ? card.RankColor : Grey)}'>  {card.Rank}</font>" : "")
        + $"<font class='fontSize-s' color='{Grey}'>  ·  {card.Detail}</font>";

    // Különleges kör: csak a kör neve (félkövér, a kör színében) és alatta az ellenfél sora (2026-12-05, a tulajdonos: „elég
    // csak annyi, hogy NOSCOPE KÖR, ELLENFÉL Matyi Silver II · 1042 ELO … nem kell a fölösleges írás”).
    private static string Special(DuelCard card, SpecialText special, string size, string titleColor) =>
        $"<font class='{size}' color='{titleColor}'><b>{special.Title}</b></font><br>"
        + OpponentLine(card);

    // Ellenfélkeresés (2026-12-04, a tulajdonos: „újítsd fel még az ellenfél keresése kártyát is”; 2026-12-05: „ott is elég
    // csak ennyi, nem kell az is, hogy 1v1 párbaj”): félkövér „ELLENFÉL KERESÉSE”, alatta három rövid sáv, amelyeken egy
    // borostyán fény fut végig (a doboz mérete közben nem változik: mindig ugyanaz a három sáv, csak a színük más).
    // Legfeljebb seconds másodpercig (a várakozás végén a plugin leállítja).
    public const int WaitingStepMs = 300;

    public static List<BannerFrame> Waiting(string title, int seconds)
    {
        var frames = new List<BannerFrame>();
        var end = Math.Clamp(seconds, 2, 600) * 1000;
        var head = $"<font class='fontSize-l' color='{White}'><b>{title}</b></font><br>";
        // A fény útja: 1., 2., 3. sáv, utána egy üres ütem (mind halvány).
        var step = 0;
        for (var at = 0; at < end; at += WaitingStepMs, step++)
        {
            var lit = step % 4;
            // A „▬” jel a falfeliratban is biztosan megjelenik (a CS2 betűtípusában megvan).
            var dots = string.Join(" ", Enumerable.Range(0, 3).Select(i => $"<font class='fontSize-s' color='{(i == lit ? Amber : Dim)}'>▬</font>"));
            frames.Add(new BannerFrame(at, head + dots, at + WaitingStepMs >= end ? 1 : 2));
        }
        return frames;
    }
}

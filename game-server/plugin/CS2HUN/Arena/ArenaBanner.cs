// A középső panelek (a CS2 középső doboza, PrintToCenterHtml): a párbaj kártyája, a különleges körök, az ellenfélkeresés és
// a szünet (a ranglépés: RankUpBanner.cs). Mind egyben, magadon: !kartyak (CardPreview.cs).
//
// 2026-12-20, teljes megújítás (a tulajdonos: „sokkal prémiumabb, modernebb, profibb és letisztultabb megjelenést szeretnék.
// Ne legyenek zsúfoltak … egységes, igényes dizájn, de az egyes módokhoz és eseményekhez igazodó stílus … A párbajpaneleknél
// … az egymás elleni mérlegünk is megjelenne … ne foglaljon el túl sok helyet”). Egy közös váz, négy sor, mindegyiknek
// egyetlen dolga van:
//
//   (üres kis sor)                    felső sor: noscope és csak fejlövés körnél a fegyver a kör színében, ranglépés után
//                                     az új rang; különben üres (az aréna száma 2026-12-20 óta nincs kint, a tulajdonos:
//                                     „Az arénát vedd ki mindegyikből azt felesleges kiirni”)
//   AK-47                             fő sor: mi (a fegyver, a különleges kör neve), a CS2 körvégi betűjével, nagyban
//   VS  Kovács Bence                  kivel: a név fehéren, nagyban
//   1042 ELO  ·  MÉRLEG 3–1           az adatsor: az ellenfél ELO-ja és az egymás elleni mérleg (zöld győzelem, piros vereség;
//                                     első párbajnál „ELSŐ TALÁLKOZÁS”, bot ellen „NEM SZÁMÍT AZ ELO-BA”)
//
// - A mód a fő sor színe: sima párbaj borostyán, noscope piros, csak fejlövés narancs, kés jégkék, R8 zöld. Belépéskor egy
//   fénycsík fut végig a fő soron (Glint: a betűk színe változik, a méretük nem); különleges körnél kint maradás alatt is
//   újra és újra végigfut.
// - A ranglépés (RankUpBanner.cs) ugyanebben a vázban (üres felső sor, „RANGLÉPÉS”, az új rang, üres alsó sor): ha közben a
//   párbaj kártyája is jönne, a kettő egy panel (Merge): előbb a ranglépés, utána ugyanabban a dobozban a párbaj kártyája,
//   a felső sorában az új ranggal („▲ MASTER GUARDIAN I”; CenterShow.cs).
// - Ellenfélkeresés: fölül „PÁROSÍTÁS · 0:07” (mióta keres), alatta a lüktető „ELLENFÉL KERESÉSE”.
// - Szünet (AFK): „SZÜNET”, „NEM MOZDULTÁL”, alatta, hogy mit tegyen.
//
// A CS2 dobozának szabályai (a korábbi hibákból):
// - FONTOS: minden panel első sora kicsi (fontSize-s). Ha az első sor nagy betűs, a CS2 csak azt mutatja, a többit levágja
//   (2026-11-10/11-én és 2026-12-05-én, a tulajdonos képei). Ahol nincs mit kiírni, egy üres kis sor (Lead).
// - A doboz (CSGOHudAlerts) mindig 300 px széles (24-24 px belső margó: 248 px fér el egy sorban, LineWidth), a magassága a
//   szövegé. Egy panel kockái között a méret nem változhat (2026-11-10: a „kicsiből nagyra nő” belépőnél a doboz is
//   méretet váltott): az animáció csak színt vált, a sorok és a betűméretek végig ugyanazok.
// - Nincs a sor szélére tett jel (a „»» … ««” új sorba tört, 2026-11-09), minden sor rövid (a hosszú név levágva,
//   MaxNameLength), a sor betűmérete a becsült szélességéhez igazodik (Fit), hogy ne törjön.
// - A kockákat a plugin minden képkockán újraküldi (CenterShow.cs, FrameAt): a CS2 a középső dobozt magától hamar bezárja.
// - Kint: sima kártya InfoSeconds (alapból 2 mp), különleges kör 1 mp-cel tovább (2026-12-05, a tulajdonos: „rövidüljön”).
// - A HTML a több szóközt egynek veszi: a nagyobb közök &nbsp;-ből vannak.
// - A korábbi kérések, amelyek most is érvényesek: nincs „1V1 PÁRBAJ”, „KÜLÖNLEGES KÖR” fejléc és magyarázó mondat, az
//   ellenfél rangja nem kell (2026-12-05), a szöveg legyen nagy és jól olvasható („alig olvasható” kis betű csak hosszú
//   sornál).
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

// Mikor (a panel indulásától, ezredmásodperc), mit, és meddig maradjon kint (másodperc), ha nem jön újabb kocka.
internal sealed record BannerFrame(int AtMs, string Html, int Seconds);

internal enum DuelKind
{
    Normal,
    NoScope,
    HeadshotOnly,
    Knife,
    Revolver,
}

// A panelek feliratai (a nyelvi fájlból; a próbákhoz és az előnézethez a magyar alapértékek).
internal sealed record CardLabels(string Versus, string EloUnit, string Record, string First, string Bot, string BotNote, string NewPlayer)
{
    public static readonly CardLabels Hungarian = new("VS", "ELO", "MÉRLEG", "ELSŐ TALÁLKOZÁS", "BOT", "NEM SZÁMÍT AZ ELO-BA", "ÚJ JÁTÉKOS");
}

// A párbaj kártyájának adatai. Elo: az ellenfél ELO-ja (null: még nem tudjuk; NewPlayer: még nem játszott). Record: az
// egymás elleni mérleg a néző szemszögéből (null: nincs adat, pl. régebbi bot). Ribbon: ranglépés után a felső sorban az
// új rang (RankUpBanner.Ribbon).
internal sealed record DuelCard(string Weapon, string Opponent, int? Elo, bool Bot, (int Wins, int Losses)? Record,
    CardLabels Labels, bool NewPlayer = false, RankRibbon? Ribbon = null);

// A különleges kör neve: „NOSCOPE KÖR” (magyarázó mondat nélkül; a tulajdonos, 2026-11-10 és 2026-12-05).
internal sealed record SpecialText(string Title);

// Ranglépés után a párbaj kártyájának felső sora: „▲ MASTER GUARDIAN I” a rangcsoport színében.
internal sealed record RankRibbon(string Name, string Color);

internal static class ArenaBanner
{
    // A fénycsík lépése (egy betűnyit lép), és különleges körnél kint maradás alatt milyen sűrűn fut újra végig.
    public const int GlintStepMs = 40;
    public const int SpecialGlintEveryMs = 900;
    public const int HoldStepMs = 1000;
    public const int SpecialExtraSeconds = 1;
    // A nagy betűs név legfeljebb ennyi betű (a hosszabb levágva, „…”).
    public const int MaxNameLength = 14;

    public const string White = "#FFFFFF";
    // A számok (ELO, idő) a feliratoknál világosabbak, a fehér névnél halványabbak.
    public const string Light = "#E6E8EB";
    public const string Grey = "#9AA0A6";
    public const string Dim = "#5C6370";
    public const string Amber = "#FFB000";
    public const string Gold = "#FFD24A";
    public const string Win = "#4ADE80";
    public const string Loss = "#FF6B6B";

    public static DuelKind KindOf(ArenaLoadout loadout) => loadout.Special switch
    {
        ArenaSpecial.NoScope => DuelKind.NoScope,
        ArenaSpecial.HeadshotOnly => DuelKind.HeadshotOnly,
        _ when loadout.Primary.Length == 0 && loadout.Secondary.Length == 0 => DuelKind.Knife,
        _ when loadout.Primary.Length == 0 && loadout.Secondary.Equals("weapon_revolver", StringComparison.OrdinalIgnoreCase) => DuelKind.Revolver,
        _ => DuelKind.Normal,
    };

    // A mód színe és világosabb árnyalata (a fénycsík széle).
    public static (string Accent, string Light) Colors(DuelKind kind) => kind switch
    {
        DuelKind.NoScope => ("#FF3B3B", "#FF9090"),
        DuelKind.HeadshotOnly => ("#FF7A1A", "#FFB47A"),
        DuelKind.Knife => ("#38BDF8", "#A5E4FF"),
        DuelKind.Revolver => ("#4ADE80", "#BBF7D0"),
        _ => (Amber, Gold),
    };

    // A párbaj kártyája. special == null: sima kártya (a fegyver a fő sor), különben a kör neve. holdSeconds: ennyi ideig marad
    // kint a sima kártya (a különleges kör 1 mp-cel tovább).
    public static List<BannerFrame> Frames(DuelCard card, DuelKind kind, SpecialText? special, int holdSeconds)
    {
        holdSeconds = Math.Clamp(holdSeconds, 2, 30);
        var isSpecial = kind != DuelKind.Normal && special != null;
        var (accent, light) = isSpecial ? Colors(kind) : (Amber, Gold);
        var hero = isSpecial ? special!.Title : card.Weapon;
        var heroSize = TitleSize(hero);
        var top = Eyebrow(card, isSpecial ? kind : DuelKind.Normal, light);
        var bottom = "<br>" + VersusLine(card) + "<br>" + MetaLine(card);
        string Html(int glint) => top + "<br>" + Glint(hero, heroSize, accent, light, glint) + bottom;

        // Az utolsó kocka (a fő sor a mód színében) 1 mp-ig marad kint: a panel pontosan holdSeconds (különleges kör: +1) mp.
        var last = (holdSeconds + (isSpecial ? SpecialExtraSeconds : 0)) * 1000 - 1000;
        var steady = Html(int.MinValue);
        var frames = new List<BannerFrame>();
        // Belépő: a fénycsík egyszer végigfut a fő soron (a betűk színe változik, a méretük nem).
        var at = Glide(frames, 0, last, hero, Html);
        // Kint maradás: a mód színében; különleges körnél SpecialGlintEveryMs-onként újra végigfut a fénycsík.
        var hold = HoldStepMs;
        while (at < last)
        {
            frames.Add(new BannerFrame(at, steady, 2));
            if (!isSpecial)
            {
                at = Math.Max(at + 1, hold);
                hold += HoldStepMs;
                continue;
            }
            at = Glide(frames, at + SpecialGlintEveryMs, last, hero, Html);
        }
        frames.Add(new BannerFrame(last, steady, 1));
        return frames;
    }

    // Egy végigfutó fénycsík kockái from-tól (until előtt abbahagyja); a következő szabad időpont.
    private static int Glide(List<BannerFrame> frames, int from, int until, string hero, Func<int, string> html)
    {
        var at = from;
        foreach (var position in GlintPositions(hero))
        {
            if (at >= until) return until;
            frames.Add(new BannerFrame(at, html(position), 2));
            at += GlintStepMs;
        }
        return at;
    }

    // A fénycsík helyei: a szöveg előttől a szöveg utánig (a széle is kifusson).
    public static IEnumerable<int> GlintPositions(string text)
    {
        for (var position = -1; position <= text.Length; position++) yield return position;
    }

    // A fő sor a fénycsíkkal: a position-edik betű fehér, a két szomszédja a világos árnyalat, a többi az alapszín. A szóközök
    // &nbsp;-ként, hogy a betűnkénti színezés ne nyelje el őket (a szélesség minden kockán ugyanaz).
    public static string Glint(string text, string size, string color, string shine, int position)
    {
        if (position < -1 || position > text.Length) return Title(Nbsp(text), size, color);
        var html = new System.Text.StringBuilder();
        var start = 0;
        string? current = null;
        for (var i = 0; i <= text.Length; i++)
        {
            var colorAt = i == text.Length ? null : i == position ? White : Math.Abs(i - position) == 1 ? shine : color;
            if (colorAt == current && i < text.Length) continue;
            if (current != null && i > start) html.Append(Title(Nbsp(text[start..i]), size, current));
            start = i;
            current = colorAt;
        }
        return html.ToString();
    }

    private static string Nbsp(string text) => text.Replace(" ", "&nbsp;");

    // A felső kis sor: noscope és csak fejlövés körnél a fegyver a kör színében (a késnél és az R8-nál a kör neve úgyis
    // mondja); ranglépés után az új rang („▲ MASTER GUARDIAN I”); különben üres (Blank: a CS2 miatt kell egy kis első sor).
    private static string Eyebrow(DuelCard card, DuelKind kind, string accentLight)
    {
        if (card.Ribbon is { } ribbon) return RankUpBanner.RibbonHtml(ribbon);
        if (kind is DuelKind.NoScope or DuelKind.HeadshotOnly && card.Weapon.Length > 0)
        {
            return Span(Nbsp(card.Weapon.ToUpperInvariant()), "fontSize-s", accentLight);
        }
        return Blank;
    }

    private const string Gap = "&nbsp;&nbsp;";

    public static string Span(string text, string size, string color) => $"<font class='{size}' color='{color}'>{text}</font>";

    // „VS  Kovács Bence”: a VS kicsi és szürke, a név a fő sor betűjével, fehéren. A méret a sor becsült szélességéhez igazodik.
    public static string VersusLine(DuelCard card)
    {
        var (label, name) = VersusSizes(card.Labels.Versus, card.Opponent);
        return Span(card.Labels.Versus + Gap, label, Grey) + Title(Nbsp(card.Opponent), name, White);
    }

    // A legnagyobb méret, amivel a „VS  név” sor elfér (a név legfeljebb 14 betű).
    public static (string Label, string Name) VersusSizes(string versus, string name)
    {
        foreach (var (label, labelPx, size, px) in new[] { ("fontSize-m", 18, "fontSize-l", 24), ("fontSize-sm", 16, "fontSize-ml", 20), ("fontSize-s", 14, "fontSize-m", 18) })
        {
            if (TextWidth(versus + "  ", labelPx, Regular) + TextWidth(name, px, Condensed) <= LineWidth) return (label, size);
        }
        return ("fontSize-s", "fontSize-sm");
    }

    // Az adatsor: „1042 ELO  ·  MÉRLEG 3–1” (a szám világos, a felirat szürke, a győzelem zöld, a vereség piros), első
    // párbajnál „ELSŐ TALÁLKOZÁS”, bot ellen „BOT  ·  NEM SZÁMÍT AZ ELO-BA” (árnyéknál „ÁRNYÉK  ·  …”). Ha semmi nincs (az adat még úton), üres kis sor.
    public static string MetaLine(DuelCard card)
    {
        var parts = MetaParts(card);
        if (parts.Count == 0) return Tail[4..];
        var size = MetaSize(parts);
        var separator = Span(Gap + "·" + Gap, size, Dim);
        return string.Join(separator, parts.Select(part => string.Concat(part.Select(piece => Span(piece.Text, size, piece.Color)))));
    }

    // Az adatsor darabjai (szöveg és szín); a méretet a teljes hossz dönti el (MetaSize).
    public static List<List<(string Text, string Color)>> MetaParts(DuelCard card)
    {
        var labels = card.Labels;
        var parts = new List<List<(string, string)>>();
        if (card.Bot)
        {
            parts.Add(new() { (labels.Bot, Light) });
            parts.Add(new() { (Nbsp(labels.BotNote), Grey) });
            return parts;
        }
        if (card.Elo is int elo) parts.Add(new() { (elo.ToString(), Light), ("&nbsp;" + labels.EloUnit, Grey) });
        else if (card.NewPlayer) parts.Add(new() { (Nbsp(labels.NewPlayer), Light) });
        if (card.Record is { } record)
        {
            var (wins, losses) = record;
            parts.Add(wins + losses == 0
                ? new() { (Nbsp(labels.First), Grey) }
                : new() { (labels.Record + "&nbsp;", Grey), (wins.ToString(), Win), ("–", Dim), (losses.ToString(), Loss) });
        }
        return parts;
    }

    // A legnagyobb méret, amivel az adatsor elfér: 18 px, 16 px, 14 px.
    public static string MetaSize(List<List<(string Text, string Color)>> parts)
    {
        var text = string.Join("  ·  ", parts.Select(part => string.Concat(part.Select(piece => piece.Text)))).Replace("&nbsp;", " ");
        foreach (var (size, px) in new[] { ("fontSize-m", 18), ("fontSize-sm", 16) })
        {
            if (TextWidth(text, px, Regular) <= LineWidth) return size;
        }
        return "fontSize-s";
    }

    // A panel képe az indulása után elapsedMs-mal: az utolsó kocka, aminek az ideje már eljött (a kockák időrendben).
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

    // Több panel egymás után (a !kartyak próbája, CardPreview.cs): mindegyik a maga idejében, az előző vége után.
    public static List<BannerFrame> Sequence(IEnumerable<IReadOnlyList<BannerFrame>> parts)
    {
        var all = new List<BannerFrame>();
        var offset = 0;
        foreach (var part in parts)
        {
            if (part.Count == 0) continue;
            all.AddRange(part.Select(frame => frame with { AtMs = offset + frame.AtMs }));
            offset += (int)EndMs(part);
        }
        return all;
    }

    // Két panel egyben (ranglépés, utána a párbaj kártyája; CenterShow.cs): az első cutMs-ig, utána a második.
    public static List<BannerFrame> Merge(IReadOnlyList<BannerFrame> first, long cutMs, IReadOnlyList<BannerFrame> second)
    {
        var frames = first.Where(frame => frame.AtMs < cutMs).ToList();
        frames.AddRange(second.Select(frame => frame with { AtMs = (int)cutMs + frame.AtMs }));
        return frames;
    }

    // Meddig van kint a panel (ezredmásodperc az indulásától): az utolsó kocka ideje + a kint maradása.
    public static long EndMs(IReadOnlyList<BannerFrame> frames) =>
        frames.Count == 0 ? 0 : frames[^1].AtMs + frames[^1].Seconds * 1000L;

    // A játékosnév a kártyán: a < és > ne törje meg a HTML-t, a túl hosszú név ne törje két sorba a dobozt.
    public static string Safe(string text)
    {
        var safe = text.Replace("<", "‹").Replace(">", "›").Trim();
        return safe.Length > MaxNameLength ? safe[..(MaxNameLength - 1)].TrimEnd() + "…" : safe;
    }

    // A fő sor betűje: a CS2 körvégi feliratáé (Stratum2 Medium Condensed, félkövér; a játék stílusfájljában
    // „stratum-medium-condensed”). Egy font-címke egy osztály: a betűtípus kívül, a méret és a szín belül.
    public const string TitleFont = "stratum-medium-condensed";

    // A fő sor mérete: 40 px (fontSize-xxl), a 12 betűnél hosszabb 32 px (fontSize-xl), hogy a 300 px-es dobozban egy sorban maradjon.
    public static string TitleSize(string text) => text.Length <= 12 ? "fontSize-xxl" : "fontSize-xl";

    public static string Title(string text, string size, string color) =>
        $"<font class='{TitleFont}'><font class='{size}' color='{color}'><b>{text}</b></font></font>";

    // A CS2 dobozában (300 px, 24-24 px belső margó) ennyi fér el egy sorban.
    public const double LineWidth = 248;

    // Becsült szélesség (px): a betűk átlagos szélessége a betűméret arányában, a szóköz keskenyebb. Mérve a tulajdonos
    // képein: „ELLENFÉL” 18 px-en 72 px (0,5), a félkövér keskeny betűs név kb. 0,34 (itt 0,38, hogy biztosan elférjen).
    public const double Regular = 0.5;
    public const double Condensed = 0.38;

    public static double TextWidth(string text, int px, double perChar) =>
        text.Sum(c => c == ' ' ? 0.3 : perChar) * px;

    // Az üres első sor (ahol nincs mit fölé írni): a CS2 csak így mutatja a többi sort (lásd fent).
    public const string Blank = "<font class='fontSize-s'>&nbsp;</font>";
    public const string Lead = Blank + "<br>";

    // Az üres utolsó sor, hogy a szöveg függőlegesen a doboz közepén legyen.
    public const string Tail = "<br><font class='fontSize-s'>&nbsp;</font>";

    // Ellenfélkeresés (2026-12-04, 2026-12-05, 2026-12-20): fölül kicsiben „PÁROSÍTÁS · 0:07” (mióta keres), alatta félkövéren
    // a lüktető „ELLENFÉL KERESÉSE” (fehér → arany → borostyán → arany). A doboz mérete közben nem változik. Legfeljebb seconds
    // másodpercig (a várakozás végén a plugin leállítja).
    public const int WaitingStepMs = 300;

    public static List<BannerFrame> Waiting(string eyebrow, string title, int seconds)
    {
        var frames = new List<BannerFrame>();
        var end = Math.Clamp(seconds, 2, 600) * 1000;
        var colors = new[] { White, Gold, Amber, Gold };
        var step = 0;
        for (var at = 0; at < end; at += WaitingStepMs, step++)
        {
            var html = Span(RankUpBanner.Spaced(eyebrow), "fontSize-s", Grey) + Span(Gap + "·" + Gap, "fontSize-s", Dim)
                + Span(Clock(at / 1000), "fontSize-s", Light) + "<br>"
                + Title(Nbsp(title), "fontSize-xl", colors[step % colors.Length]) + Tail;
            frames.Add(new BannerFrame(at, html, at + WaitingStepMs >= end ? 1 : 2));
        }
        return frames;
    }

    // 7 → „0:07”, 75 → „1:15”.
    public static string Clock(int seconds) => $"{seconds / 60}:{seconds % 60:00}";

    // Szünet (AFK, DuelWatch.cs): „SZÜNET”, nagyban „NEM MOZDULTÁL”, alatta, hogy mit tegyen. Egyetlen kocka.
    public static string Idle(string eyebrow, string title, string hint) =>
        Span(RankUpBanner.Spaced(eyebrow), "fontSize-s", Grey) + "<br>"
        + Title(Nbsp(title), "fontSize-xl", Amber) + "<br>"
        + Span(Nbsp(hint), "fontSize-sm", Light);
}

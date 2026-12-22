// A középső panelek (Arena/ArenaBanner.cs, Arena/RankUpBanner.cs) és az egymás elleni mérleg (Arena/HeadToHead.cs) kamu
// adatokkal. 2026-12-20, a tulajdonos: „sokkal prémiumabb, modernebb, profibb és letisztultabb megjelenést szeretnék … az
// egymás elleni mérlegünk is megjelenne … a ranglépésről szóló és az adott párbajhoz tartozó [panel] … egységes formában”.
using System.Text.RegularExpressions;
using CS2HUN;
using CS2HUN.Arena;

internal static class CenterPanelScenarios
{
    private static readonly Dictionary<string, int> Px = new()
    {
        ["fontSize-xs"] = 12, ["fontSize-s"] = 14, ["fontSize-sm"] = 16, ["fontSize-m"] = 18, ["fontSize-ml"] = 20,
        ["fontSize-l"] = 24, ["fontSize-xl"] = 32, ["fontSize-xxl"] = 40,
    };

    private static string[] Lines(string html) => html.Split("<br>");

    // A sor szövege a címkék nélkül.
    private static string Plain(string html) => Regex.Replace(html, "<[^>]+>", "").Replace("&nbsp;", " ");

    // Soronként a legnagyobb betű (px): ez adja a doboz magasságát.
    private static string Heights(string html) =>
        string.Join("|", Lines(html).Select(line => Regex.Matches(line, "fontSize-[a-z]+").Select(m => Px[m.Value]).DefaultIfEmpty(0).Max()));

    // Soronként a betűméretek (a doboz mérete ezektől függ, a színektől nem).
    private static string Sizes(string html) =>
        string.Join("|", Lines(html).Select(line => string.Join(",", Regex.Matches(line, "fontSize-[a-z]+").Select(m => m.Value).Distinct())));

    private static bool Ordered(IReadOnlyList<BannerFrame> frames) =>
        frames.Count > 0 && frames[0].AtMs == 0 && frames.Zip(frames.Skip(1)).All(p => p.Second.AtMs > p.First.AtMs && p.Second.AtMs - p.First.AtMs <= p.First.Seconds * 1000)
        && frames[^1].Seconds == 1;

    // Egy panel minden kockája ugyanakkora (csak a színek változnak) és ugyanazt a szöveget mutatja.
    private static bool Steady(IReadOnlyList<BannerFrame> frames) =>
        frames.Select(f => Sizes(f.Html)).Distinct().Count() == 1 && frames.Select(f => Plain(f.Html)).Distinct().Count() == 1;

    public static void Run(Action<string, bool, string> report, string langDir)
    {
        void check(string name, bool ok, string detail = "") => report(name, ok, detail);
        var labels = CardLabels.Hungarian;
        var card = new DuelCard("AWP", "Matyi", 1042, false, (3, 1), labels);

        // --- A párbaj kártyája ---------------------------------------------------------------------------------------
        var normal = ArenaBanner.Frames(card, DuelKind.Normal, null, 8);
        var last = Lines(normal[^1].Html);
        check("kártya: négy sor: fölül üres kis sor (az aréna nincs kint), nagyban az AWP, „VS Matyi”, alul „1042 ELO · MÉRLEG 3–1”",
            normal.All(f => Lines(f.Html).Length == 4 && f.Html.StartsWith(ArenaBanner.Lead))
            && Plain(last[1]) == "AWP" && Plain(last[2]) == "VS  Matyi" && Plain(last[3]) == "1042 ELO  ·  MÉRLEG 3–1", normal[^1].Html);
        check("kártya: az ELO-szám világos, a felirat szürke, a mérleg győzelme zöld, a vesztesége piros",
            last[3].Contains($"color='{ArenaBanner.Light}'>1042</font>") && last[3].Contains($"color='{ArenaBanner.Grey}'>MÉRLEG&nbsp;</font>")
            && last[3].Contains($"color='{ArenaBanner.Win}'>3</font>") && last[3].Contains($"color='{ArenaBanner.Loss}'>1</font>"), last[3]);
        check("kártya: 8 mp-ig kint, az első kocka azonnal, időrendben, a kockák között nincs rés", Ordered(normal) && ArenaBanner.EndMs(normal) == 8000,
            ArenaBanner.EndMs(normal).ToString());
        check("kártya: a doboz mérete és a szöveg minden kockán ugyanaz (csak a színek változnak)", Steady(normal), string.Join(" / ", normal.Select(f => Sizes(f.Html)).Distinct()));
        var whites = normal.Select(f => Lines(f.Html)[1]).Where(line => line.Contains($"color='{ArenaBanner.White}'")).Select(Plain).ToList();
        check("belépő: a fénycsík végigfut a fegyveren (a fehér betű vándorol), utána borostyán",
            normal.Take(5).Select(f => Regex.Match(Lines(f.Html)[1], $"color='{ArenaBanner.White}'><b>([^<]+)</b>").Groups[1].Value).Where(s => s.Length > 0).SequenceEqual(new[] { "A", "W", "P" })
            && Lines(normal[^1].Html)[1] == ArenaBanner.Title("AWP", "fontSize-xxl", ArenaBanner.Amber) && normal.Skip(6).All(f => !Lines(f.Html)[1].Contains(ArenaBanner.White)),
            string.Join(",", whites));
        check("kocka az időben: azonnal az első, a végén az utolsó, üres listánál üres", ArenaBanner.FrameAt(normal, 0) == normal[0].Html
            && ArenaBanner.FrameAt(normal, 7999) == normal[^1].Html && ArenaBanner.FrameAt(new List<BannerFrame>(), 5) == "");
        check("a kártya alapból 2 mp-ig kint (különleges körnél 3)", new ArenaConfig().InfoSeconds == 2
            && ArenaBanner.EndMs(ArenaBanner.Frames(card, DuelKind.Normal, null, new ArenaConfig().InfoSeconds)) == 2000
            && ArenaBanner.EndMs(ArenaBanner.Frames(card, DuelKind.Knife, new SpecialText("KÉSKÖR"), new ArenaConfig().InfoSeconds)) == 3000);

        // --- Különleges körök -----------------------------------------------------------------------------------------
        var noscope = ArenaBanner.Frames(card with { Weapon = "SSG 08" }, DuelKind.NoScope, new SpecialText("NOSCOPE KÖR"), 8);
        var (red, redLight) = ArenaBanner.Colors(DuelKind.NoScope);
        check("noscope: fölül kicsiben csak a fegyver a kör színében, nagyban a kör neve pirosan, alatta ugyanaz, mint a sima kártyán",
            noscope.All(f => Lines(f.Html).Length == 4) && Lines(noscope[^1].Html)[0] == $"<font class='fontSize-s' color='{redLight}'>SSG&nbsp;08</font>" && Lines(noscope[^1].Html)[1] == ArenaBanner.Title("NOSCOPE&nbsp;KÖR", "fontSize-xxl", red)
            && Plain(Lines(noscope[^1].Html)[3]) == "1042 ELO  ·  MÉRLEG 3–1", noscope[^1].Html);
        check("noscope: 9 mp (1 mp-cel tovább), a doboz mérete végig ugyanaz, kint maradás alatt is újra végigfut a fénycsík",
            Ordered(noscope) && ArenaBanner.EndMs(noscope) == 9000 && Steady(noscope)
            && noscope.Count(f => f.AtMs > 2000 && Lines(f.Html)[1].Contains(ArenaBanner.White)) >= 10, ArenaBanner.EndMs(noscope).ToString());
        var knife = ArenaBanner.Frames(card, DuelKind.Knife, new SpecialText("KÉSKÖR"), 3)[^1].Html;
        check("kés és R8: fölül üres kis sor (a kör neve úgyis mondja a fegyvert)", Lines(knife)[0] == ArenaBanner.Blank
            && Lines(ArenaBanner.Frames(card with { Weapon = "R8 Revolver" }, DuelKind.Revolver, new SpecialText("REVOLVER-KÖR"), 3)[^1].Html)[0] == ArenaBanner.Blank);
        var colors = new[] { DuelKind.NoScope, DuelKind.HeadshotOnly, DuelKind.Knife, DuelKind.Revolver }.Select(k => ArenaBanner.Colors(k).Accent).ToList();
        check("különleges körök saját színnel (noscope, fejlövés, kés, R8 mind más, és nem a sima borostyán)", colors.Distinct().Count() == 4 && !colors.Contains(ArenaBanner.Amber));
        var longTitle = ArenaBanner.Frames(card, DuelKind.HeadshotOnly, new SpecialText("CSAK FEJLÖVÉS"), 8);
        check("hosszabb név (CSAK FEJLÖVÉS) egy fokkal kisebb, hogy ne törjön", longTitle.All(f => Sizes(f.Html).Split('|')[1] == "fontSize-xl"));
        check("a fő sor mérete: 12 betűig fontSize-xxl (40 px), fölötte fontSize-xl (32 px)", ArenaBanner.TitleSize("REVOLVER-KÖR") == "fontSize-xxl"
            && ArenaBanner.TitleSize("Desert Eagle") == "fontSize-xxl" && ArenaBanner.TitleSize("AWP") == "fontSize-xxl" && ArenaBanner.TitleSize("CSAK FEJLÖVÉS") == "fontSize-xl");
        var all = normal.Concat(noscope).Concat(longTitle).ToList();
        check("nincs fölösleges felirat: magyarázó mondat, „KÜLÖNLEGES KÖR”, „1V1”, a sor szélére tett jel, a régi sáv",
            all.All(f => !f.Html.Contains("csípőből") && !f.Html.Contains("K Ü L Ö N") && !f.Html.Contains("1V1") && !f.Html.Contains("1 V 1")
                && !f.Html.Contains('»') && !f.Html.Contains('«') && !f.Html.Contains('▬') && !f.Html.Contains("ELLENFÉL")));

        // --- Az adatsor: ELO, mérleg, bot, új játékos -----------------------------------------------------------------
        string Meta(DuelCard c) => Plain(Lines(ArenaBanner.Frames(c, DuelKind.Normal, null, 2)[^1].Html)[3]);
        check("első párbaj egymás ellen: „ELSŐ TALÁLKOZÁS”", Meta(card with { Record = (0, 0) }) == "1042 ELO  ·  ELSŐ TALÁLKOZÁS", Meta(card with { Record = (0, 0) }));
        var behind = Lines(ArenaBanner.Frames(card with { Record = (0, 2) }, DuelKind.Normal, null, 2)[^1].Html)[3];
        check("vesztes mérleg: „MÉRLEG 0–2” (a 0 zöld, a 2 piros)", Plain(behind) == "1042 ELO  ·  MÉRLEG 0–2"
            && behind.Contains($"color='{ArenaBanner.Win}'>0</font>") && behind.Contains($"color='{ArenaBanner.Loss}'>2</font>"), behind);
        check("nincs mérleg-adat (régebbi bot): csak az ELO", Meta(card with { Record = null }) == "1042 ELO", Meta(card with { Record = null }));
        check("még nem játszott ellenfél: „ÚJ JÁTÉKOS”", Meta(card with { Elo = null, NewPlayer = true, Record = (0, 0) }) == "ÚJ JÁTÉKOS  ·  ELSŐ TALÁLKOZÁS");
        var empty = ArenaBanner.Frames(card with { Elo = null, Record = null }, DuelKind.Normal, null, 2)[^1].Html;
        check("ha az adat még úton van: az alsó sor üres, de a kártya ugyanúgy négy sor", Lines(empty).Length == 4 && Plain(Lines(empty)[3]).Trim().Length == 0, empty);
        var bot = card with { Opponent = "Orin", Elo = null, Bot = true, Record = null };
        check("bot ellen: „VS Orin”, alul „BOT · NEM SZÁMÍT AZ ELO-BA” (ELO-szám és mérleg nélkül)", Meta(bot) == "BOT  ·  NEM SZÁMÍT AZ ELO-BA"
            && Plain(Lines(ArenaBanner.Frames(bot, DuelKind.Normal, null, 2)[^1].Html)[2]) == "VS  Orin", Meta(bot));
        // Az árnyék-próbában (Arena/Shadow.cs) a kártya mondja meg, hogy árnyék az ellenfél (a chat nem ír párbajonként).
        var shadow = bot with { Opponent = ArenaBanner.Safe("Kovács Bence árnyéka"), Labels = labels with { Bot = "ÁRNYÉK" } };
        check("árnyék ellen: alul „ÁRNYÉK · NEM SZÁMÍT AZ ELO-BA”, akkor is, ha a hosszú név végéről az „árnyéka” lemarad",
            Meta(shadow) == "ÁRNYÉK  ·  NEM SZÁMÍT AZ ELO-BA", Meta(shadow));
        var worst = new[]
        {
            card with { Elo = 2999, Record = (0, 0) }, card with { Elo = 2999, Record = (123, 99) }, card with { Elo = null, NewPlayer = true, Record = (0, 0) }, bot, shadow,
        };
        check("az adatsor a leghosszabb esetben is elfér egy sorban (a méret a hosszhoz igazodik)", worst.All(c =>
        {
            var parts = ArenaBanner.MetaParts(c);
            var size = ArenaBanner.MetaSize(parts);
            return ArenaBanner.TextWidth(Meta(c), Px[size], ArenaBanner.Regular) <= ArenaBanner.LineWidth;
        }), string.Join(" | ", worst.Select(Meta)));
        check("a rövid adatsor rendes méretben (18 px), nem apró", ArenaBanner.MetaSize(ArenaBanner.MetaParts(card)) == "fontSize-m");
        check("a „VS név” sor: rövid és 14 betűs névnél is nagyban (VS 18 px, név 24 px), a leghosszabb is elfér",
            ArenaBanner.VersusSizes("VS", "Doc") == ("fontSize-m", "fontSize-l") && ArenaBanner.VersusSizes("VS", "Szabó Kriszti…") == ("fontSize-m", "fontSize-l")
            && ArenaBanner.TextWidth("VS  ", 18, ArenaBanner.Regular) + ArenaBanner.TextWidth("WWWWWWWWWWWWW…", 24, ArenaBanner.Condensed) <= ArenaBanner.LineWidth);
        check("a játékosnévben a < > nem töri meg a HTML-t, a hosszú név levágva", ArenaBanner.Safe("<b>Rupa</b>") == "‹b›Rupa‹/b›"
            && ArenaBanner.Safe(new string('x', 40)).Length == ArenaBanner.MaxNameLength && ArenaBanner.Safe(new string('x', 40)).EndsWith('…')
            && ArenaBanner.Safe("Szabó Krisztián") == "Szabó Kriszti…");

        // --- Ranglépés --------------------------------------------------------------------------------------------------
        var text = "Ranglépés";
        check("ranglépés: csak felfelé", RankUpBanner.IsRankUp(4, 5) && !RankUpBanner.IsRankUp(5, 5) && !RankUpBanner.IsRankUp(5, 4)
            && !RankUpBanner.IsRankUp(null, 5) && !RankUpBanner.IsRankUp(4, null) && !RankUpBanner.IsRankUp(-1, 3) && !RankUpBanner.IsRankUp(16, 18));
        check("18 rang, Silver Elite Master az 5., Global Elite a 17.", RankUpBanner.Names.Length == 18
            && RankUpBanner.NameOf(5) == "Silver Elite Master" && RankUpBanner.NameOf(17) == "Global Elite");
        check("a fejléc betűnként, a szavak között pont", RankUpBanner.Spaced("Ranglépés") == "R A N G L É P É S"
            && RankUpBanner.Spaced("1V1 párbaj") == "1 V 1 · P Á R B A J");
        var silver = RankUpBanner.Frames(4, 5, text);
        var gold = RankUpBanner.Frames(5, 6, text);
        check("ranglépés: 4 mp, a kockák időrendben, rés nélkül, az utolsó után eltűnik", silver.Count > 10 && Ordered(silver) && ArenaBanner.EndMs(silver) == 4000,
            ArenaBanner.EndMs(silver).ToString());
        check("ranglépés: négy sor (üres kis sor, nagyban RANGLÉPÉS, az új rang, üres sor); honnan hová nincs; a doboz mérete végig ugyanaz",
            silver.All(f => Lines(f.Html).Length == 4 && f.Html.StartsWith(ArenaBanner.Lead) && Plain(Lines(f.Html)[1]) == "RANGLÉPÉS"
                && Plain(Lines(f.Html)[2]) == "Silver Elite Master" && Lines(f.Html)[1].Contains("fontSize-xxl") && Lines(f.Html)[1].Contains(ArenaBanner.TitleFont))
            && Steady(silver), silver[^1].Html);
        check("a rang a csoport színében (Silver szürkéskék, Gold Nova arany)", silver.Any(f => f.Html.Contains("#AAB5C5"))
            && gold.Any(f => f.Html.Contains("#E8BD54")) && !silver.Any(f => f.Html.Contains("#E8BD54")));
        // Hány kockán teljesen fehér a rang sora (a villanás).
        static int FullWhite(IEnumerable<BannerFrame> frames) => frames.Count(f =>
            Regex.Matches(Lines(f.Html)[2], "color='([^']+)'").Select(m => m.Groups[1].Value).Distinct().SequenceEqual(new[] { ArenaBanner.White }));
        check("belépő: a sötétből előtűnik, fehéren villan, a fénycsík a fejlécen és a rangon is végigfut",
            silver[0].Html.Contains(ArenaBanner.Dim) && FullWhite(silver) >= 1 && silver.Count(f => Lines(f.Html)[1].Contains(ArenaBanner.White) && !Lines(f.Html)[2].Contains(ArenaBanner.White)) >= 5
            && silver.Count(f => Lines(f.Html)[2].Contains(ArenaBanner.White) && !Lines(f.Html)[1].Contains(ArenaBanner.White)) >= 5);
        check("új rangcsoportnál is RANGLÉPÉS a fejléc, csak a rang villan még egyszer", gold.All(f => Plain(Lines(f.Html)[1]) == "RANGLÉPÉS" && !f.Html.Contains("CSOPORT"))
            && FullWhite(gold) > FullWhite(silver), $"{FullWhite(gold)} {FullWhite(silver)}");
        check("a rang sora 24 px (mint a párbaj kártyáján a név), a leghosszabb is elfér", RankUpBanner.TitleSize("Master Guardian I") == "fontSize-l"
            && RankUpBanner.TitleSize("Supreme Master First Class") == "fontSize-l" && RankUpBanner.TitleSize("Distinguished Master Guardian") == "fontSize-ml"
            && RankUpBanner.Names.All(n => ArenaBanner.TextWidth(n, Px[RankUpBanner.TitleSize(n)], ArenaBanner.Condensed) <= ArenaBanner.LineWidth));

        // --- Ranglépés és párbaj egy panelben ---------------------------------------------------------------------------
        var ribbonCard = card with { Ribbon = RankUpBanner.Ribbon(10) };
        var cardPart = ArenaBanner.Frames(ribbonCard, DuelKind.Normal, null, 2);
        var rankPart = RankUpBanner.Frames(9, 10, text, ArenaBanner.TitleSize("AWP"), ArenaBanner.MetaSize(ArenaBanner.MetaParts(ribbonCard)));
        var merged = ArenaBanner.Merge(rankPart, RankUpBanner.MergedMs, cardPart);
        check("egy panel: előbb a ranglépés, MergedMs-tól a párbaj kártyája, a végén a kártya ideje", Ordered(merged)
            && Plain(Lines(ArenaBanner.FrameAt(merged, RankUpBanner.MergedMs - 1))[1]) == "RANGLÉPÉS" && ArenaBanner.FrameAt(merged, RankUpBanner.MergedMs) == cardPart[0].Html
            && ArenaBanner.EndMs(merged) == RankUpBanner.MergedMs + ArenaBanner.EndMs(cardPart), ArenaBanner.EndMs(merged).ToString());
        check("egy panel: a doboz magassága a ranglépésből a kártyába váltáskor sem változik (soronként ugyanaz a legnagyobb betű)",
            merged.Select(f => Heights(f.Html)).Distinct().Count() == 1, string.Join(" / ", merged.Select(f => Heights(f.Html)).Distinct()));
        check("ranglépés után a kártya felső sorában az új rang: „▲ MASTER GUARDIAN I” a csoport színében (az aréna helyén)",
            cardPart.All(f => Plain(Lines(f.Html)[0]) == "▲  MASTER GUARDIAN I" && Lines(f.Html)[0].Contains(RankUpBanner.Colors(10).Accent) && Lines(f.Html)[0].Contains("fontSize-s'")),
            cardPart[0].Html);
        check("a szalag a leghosszabb rangnévvel is elfér", ArenaBanner.TextWidth("▲  DISTINGUISHED MASTER GUARDIAN", 14, ArenaBanner.Regular) <= ArenaBanner.LineWidth);

        // --- Ellenfélkeresés, szünet ------------------------------------------------------------------------------------
        var waiting = ArenaBanner.Waiting("PÁROSÍTÁS", "ELLENFÉL KERESÉSE", 120);
        check("ellenfélkeresés: fölül kicsiben „P Á R O S Í T Á S · 0:07” (mióta keres), alatta nagyban a cím, alul üres sor; 2 perc",
            Plain(Lines(ArenaBanner.FrameAt(waiting, 7300))[0]) == "P Á R O S Í T Á S  ·  0:07" && Plain(Lines(waiting[0].Html)[0]).EndsWith("0:00")
            && waiting.All(f => Lines(f.Html).Length == 3 && Plain(Lines(f.Html)[1]) == "ELLENFÉL KERESÉSE" && f.Html.EndsWith(ArenaBanner.Tail))
            && ArenaBanner.EndMs(waiting) is >= 120_000 and <= 121_000 && Ordered(waiting), ArenaBanner.FrameAt(waiting, 7300));
        check("ellenfélkeresés: a cím színe lüktet (fehér, arany, borostyán, arany), a doboz mérete nem változik",
            waiting[0].Html.Contains("#FFFFFF'><b>") && waiting[1].Html.Contains("#FFD24A'><b>") && waiting[2].Html.Contains("#FFB000'><b>")
            && waiting[3].Html.Contains("#FFD24A'><b>") && waiting.Select(f => Sizes(f.Html)).Distinct().Count() == 1);
        check("az idő: 0:07, 1:15, 2:00", ArenaBanner.Clock(7) == "0:07" && ArenaBanner.Clock(75) == "1:15" && ArenaBanner.Clock(120) == "2:00");
        var idle = ArenaBanner.Idle("SZÜNET", "NEM MOZDULTÁL", "Mozdulj a folytatáshoz");
        check("szünet: „S Z Ü N E T”, nagyban „NEM MOZDULTÁL”, alatta „Mozdulj a folytatáshoz”", Lines(idle).Length == 3
            && Plain(Lines(idle)[0]) == "S Z Ü N E T" && Plain(Lines(idle)[1]) == "NEM MOZDULTÁL" && Plain(Lines(idle)[2]) == "Mozdulj a folytatáshoz", idle);

        // --- Közös szabályok --------------------------------------------------------------------------------------------
        // 2026-11-10/11 és 2026-12-05 (a tulajdonos képei): ha a középső kártya első sora nagy betűs, a CS2 a többi sort levágja.
        var panels = new List<(string Name, string Html)>();
        foreach (var k in new[] { DuelKind.Normal, DuelKind.NoScope, DuelKind.HeadshotOnly, DuelKind.Knife, DuelKind.Revolver })
        {
            panels.AddRange(ArenaBanner.Frames(card, k, k == DuelKind.Normal ? null : new SpecialText("X"), 4).Select(f => (k.ToString(), f.Html)));
        }
        panels.AddRange(ArenaBanner.Frames(bot, DuelKind.Normal, null, 2).Select(f => ("bot", f.Html)));
        panels.AddRange(waiting.Take(40).Select(f => ("keresés", f.Html)));
        panels.AddRange(silver.Concat(gold).Select(f => ("ranglépés", f.Html)));
        panels.AddRange(merged.Select(f => ("ranglépés + párbaj", f.Html)));
        var lang = System.Text.Json.JsonDocument.Parse(File.ReadAllText(Path.Combine(langDir, "hu.json"))).RootElement;
        panels.Add(("szünet", ArenaBanner.Idle(lang.GetProperty("cs2hun.arena_idle_eyebrow").GetString()!, lang.GetProperty("cs2hun.arena_idle_title").GetString()!,
            lang.GetProperty("cs2hun.arena_idle_hint").GetString()!)));
        var bigFirst = panels.Where(x => !x.Html.StartsWith("<font class='fontSize-s'") || !x.Html.Contains("<br>")
            || Regex.IsMatch(x.Html[..x.Html.IndexOf("<br>")], "fontSize-(?!s')")).Select(x => x.Name).Distinct().ToList();
        check("minden középső panel első sora kicsi betűs (különben a CS2 a többi sort levágja)", bigFirst.Count == 0, string.Join(", ", bigFirst));
        check("minden panel fő sora a CS2 körvégi feliratának betűjével (egy font-címkében egy osztály)",
            panels.All(x => x.Html.Contains($"<font class='{ArenaBanner.TitleFont}'><font class='fontSize-") && !x.Html.Contains("class='fontSize-xxl stratum")));
        check("minden sor elfér: a sorok becsült szélessége legfeljebb 248 px", panels.All(x => Lines(x.Html).All(line =>
            Regex.Matches(line, "<font class='(fontSize-[a-z]+)'[^>]*>(?:<b>)?([^<]*)").Sum(m => ArenaBanner.TextWidth(m.Groups[2].Value.Replace("&nbsp;", " "), Px[m.Groups[1].Value],
                line.Contains(ArenaBanner.TitleFont) && m.Value.Contains("<b>") ? ArenaBanner.Condensed : ArenaBanner.Regular)) <= ArenaBanner.LineWidth)));
        // A szöveg a nyelvi fájlból: mindkét nyelvben megvan minden új felirat.
        var keys = new[] { "cs2hun.duel_card_vs", "cs2hun.duel_card_elo_unit", "cs2hun.duel_card_record", "cs2hun.duel_card_first", "cs2hun.duel_card_new",
            "cs2hun.duel_card_bot", "cs2hun.duel_card_bot_note", "cs2hun.arena_waiting_eyebrow", "cs2hun.arena_idle_eyebrow", "cs2hun.arena_idle_title", "cs2hun.arena_idle_hint" };
        var en = System.Text.Json.JsonDocument.Parse(File.ReadAllText(Path.Combine(langDir, "en.json"))).RootElement;
        check("nyelvi fájl: a panelek feliratai magyarul és angolul is megvannak, a régi HTML-es szünet-szöveg nincs",
            keys.All(k => lang.TryGetProperty(k, out _) && en.TryGetProperty(k, out _)) && !lang.TryGetProperty("cs2hun.arena_idle_center", out _)
            && lang.GetProperty("cs2hun.duel_card_record").GetString() == labels.Record && lang.GetProperty("cs2hun.duel_card_first").GetString() == labels.First);
        // 2026-12-20, a tulajdonos: „Az arénát vedd ki mindegyikből azt felesleges kiirni”.
        var arenaShown = panels.Where(x => Regex.IsMatch(Plain(x.Html).Replace(" ", ""), "ARÉNA|ARENA", RegexOptions.IgnoreCase)).Select(x => x.Name).Distinct().ToList();
        check("egyik panelen sincs kint az aréna (és a nyelvi fájlban sincs már a felirata)", arenaShown.Count == 0
            && !lang.TryGetProperty("cs2hun.duel_card_arena", out _) && !en.TryGetProperty("cs2hun.duel_card_arena", out _), string.Join(", ", arenaShown));

        // !kartyak (CardPreview.cs): a panelek egymás után, mindegyik a maga idejében.
        var first = ArenaBanner.Frames(card, DuelKind.Normal, null, 2);
        var second = ArenaBanner.Frames(card, DuelKind.Knife, new SpecialText("KÉSKÖR"), 2);
        var seq = ArenaBanner.Sequence(new List<IReadOnlyList<BannerFrame>> { first, new List<BannerFrame>(), second });
        check("!kartyak: a panelek egymás után, rés nélkül, a második az első vége után indul", seq.Count == first.Count + second.Count
            && ArenaBanner.EndMs(seq) == ArenaBanner.EndMs(first) + ArenaBanner.EndMs(second)
            && ArenaBanner.FrameAt(seq, ArenaBanner.EndMs(first) - 1) == first[^1].Html && ArenaBanner.FrameAt(seq, ArenaBanner.EndMs(first)) == second[0].Html
            && seq.Zip(seq.Skip(1)).All(p => p.Second.AtMs >= p.First.AtMs && p.Second.AtMs - p.First.AtMs <= p.First.Seconds * 1000));

        // --- Az egymás elleni mérleg (HeadToHead.cs) ---------------------------------------------------------------------
        const ulong a = 76561197960265729, b = 76561197960265730, c = 76561197960265731;
        var h2h = new HeadToHead();
        check("mérleg: amíg a bottól nincs adat, nincs mérleg (a kártyán sem)", h2h.Record(a, b, 0) == null && !h2h.Known);
        h2h.SetBase(100, new[] { (a, b, 3), (b, a, 1), (a, c, 2) }, 0);
        check("mérleg: az alap a bottól, mindkét szemszögből (3–1 és 1–3), más párok nem keverednek",
            h2h.Record(a, b, 0) == (3, 1) && h2h.Record(b, a, 0) == (1, 3) && h2h.Record(b, c, 0) == (0, 0) && h2h.Record(a, a, 0) == null);
        h2h.Local(a, b, 1_000);
        check("mérleg: a párbaj végén azonnal (a következő kártya már 4–1), a bot hírfolyama előtt", h2h.Record(a, b, 1_500) == (4, 1));
        h2h.Feed(101, a, b);
        h2h.Feed(101, a, b);
        check("mérleg: a hírfolyam tétele a helyi feljegyzés helyére lép, kétszer nem számít", h2h.Record(a, b, 3_000) == (4, 1) && h2h.Record(b, a, 3_000) == (1, 4));
        h2h.SetBase(101, new[] { (a, b, 4), (b, a, 1), (a, c, 2) }, 5_000);
        check("mérleg: az új alap már tartalmazza (upTo 101): a hírfolyam tétele kikerül, nincs kétszeres számolás", h2h.Record(a, b, 5_000) == (4, 1));
        h2h.Feed(99, b, a);
        check("mérleg: a már beszámolt (upTo alatti) tétel nem számít újra", h2h.Record(a, b, 5_000) == (4, 1));
        h2h.Local(b, a, 6_000);
        check("mérleg: a bot által nem rögzített helyi feljegyzés 60 mp után elévül", h2h.Record(a, b, 6_000 + HeadToHead.PendingMs) == (4, 2)
            && h2h.Record(a, b, 6_001 + HeadToHead.PendingMs) == (4, 1));
        h2h.Local(a, b, 10_000);
        h2h.SetBase(102, new[] { (a, b, 5), (b, a, 1) }, 30_000);
        check("mérleg: a kérésnél 10 mp-cel régebbi helyi feljegyzés már az alapban van (nincs kétszer)", h2h.Record(a, b, 30_000) == (5, 1));
        h2h.Local(a, b, 40_000);
        h2h.Feed(0, a, b);
        check("mérleg: azonosító nélküli tétel (régebbi bot) csak a helyi feljegyzést váltja ki, nem számít külön", h2h.Record(a, b, 40_000) == (5, 1));
    }
}

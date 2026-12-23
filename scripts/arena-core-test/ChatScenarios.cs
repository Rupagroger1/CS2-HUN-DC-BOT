// A chat szabályai (ChatRules.cs, 2026-12-22): ismétlés elleni védőháló, be- és kilépés pályaváltáskor, tippek, összevonás, a
// belépő büntetései; és a nyelvi fájlok: minden chatsor kifér egy sorban hosszú névvel is, és a kódban használt minden kulcs
// megvan mindkét nyelven (fölösleges sincs).
using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.RegularExpressions;
using CS2HUN;

// Kamu CS2-SimpleAdmin: ugyanazok a nevek, mint a build-1.9.1-ben.
internal sealed class FakePenaltyInfo
{
    public int TotalBans { get; set; }
    public int TotalMutes { get; set; }
    public int TotalGags { get; set; }
    public int TotalSilences { get; set; }
    public int TotalWarns { get; set; }
    public List<(ulong SteamId, string PlayerName)> AccountsAssociated { get; set; } = new();
}

internal static class FakeSimpleAdmin
{
    internal static readonly ConcurrentDictionary<ulong, FakePenaltyInfo> PlayersInfo = new();
}

internal static class ChatScenarios
{
    private const ulong A = 76561190000000001, B = 76561190000000002;

    public static void Run(Action<string, bool, string> check)
    {
        Text(check);
        Repeats(check);
        Visits(check);
        Tips(check);
        Small(check);
        Penalties(check);
        LanguageFiles(check);
    }

    private static void Text(Action<string, bool, string> check)
    {
        check("chat: a színkód és a láthatatlan jel nem számít a hosszba (a silver és a lightblue sem)",
            ChatText.Visible(" \u000A[ \u0006CS2-HUN \u000A]\u0001") == 11 && ChatText.Visible("\u200B\u2060a\u000Bb") == 2,
            ChatText.Visible(" \u000A[ \u0006CS2-HUN \u000A]\u0001").ToString());
        check("chat: hosszú név vágva, a színkódok nélkül, fél emoji nélkül",
            ChatText.Name("\u0002Nagyon hosszú játékosnév") == "Nagyon hosszú játék…" && ChatText.Name("  Rupa ") == "Rupa"
            && ChatText.Name(null) == "?" && ChatText.Name("\u0001") == "?"
            && ChatText.Name("1234567890123456789😀😀") == "1234567890123456789…" && ChatText.Name("123456789012345678😀😀") == "123456789012345678…",
            ChatText.Name("\u0002Nagyon hosszú játékosnév"));
        check("chat: a sor eleji silver és lightblue szín megmarad", ChatText.Style(" \u000Aa · b ") == "\u000Aa\u0008 · \u0001b"
            && ChatText.Fit(" \u000Ba ", 0) == "\u000Ba", "");
        var fitted = ChatText.Fit(new string('x', 50), 12, "hosszú kiegészítés", null, " ", "rövid", "még egy");
        check("chat: ami nem fér ki egy sorba, kimarad, a rövidebb későbbi bekerül", ChatText.Visible(fitted) + 12 <= ChatText.LineLimit
            && !fitted.Contains("hosszú") && fitted.EndsWith("· \u0001rövid"), fitted);
        check("chat: a naplóba név és színkód nélkül", ChatText.Anonymous(" \u0010Rupa\u0001 csatlakozott Nagyon hosszú játék…", new[] { "Rupa", "Nagyon hosszú játékosnév" })
            == "<név> csatlakozott <név>", ChatText.Anonymous(" \u0010Rupa\u0001 csatlakozott Nagyon hosszú játék…", new[] { "Rupa", "Nagyon hosszú játékosnév" }));
    }

    private static void Repeats(Action<string, bool, string> check)
    {
        // A 2026-12-22-i kép: a SimpleAdmin ugyanazt a sort kétszer küldte ugyanannak az adminnak.
        var guard = new ChatRepeatGuard();
        var first = guard.IsRepeat("X büntetései: 0", 0b1, 0);
        var second = guard.IsRepeat("X büntetései: 0", 0b1, 40);
        check("ismétlés: ugyanaz a sor ugyanannak 1 mp-en belül egyszer megy ki", !first && second && guard.Swallowed == 1 && guard.Passed == 1, "");
        check("ismétlés: 1 mp után újra kimehet (pl. a játékos újra beírta a parancsot)", !guard.IsRepeat("X büntetései: 0", 0b1, 1_100), "");
        check("ismétlés: egymás után több játékosnak külön küldve mindenki megkapja",
            !guard.IsRepeat("Szavazás", 0b001, 5_000) && !guard.IsRepeat("Szavazás", 0b010, 5_000) && !guard.IsRepeat("Szavazás", 0b100, 5_010)
            && guard.IsRepeat("Szavazás", 0b010, 5_020), "");
        check("ismétlés: ha mindenkinek megy, és csak egy részük kapta meg, kimegy", !guard.IsRepeat("Közös", 0b01, 9_000) && !guard.IsRepeat("Közös", 0b11, 9_100)
            && guard.IsRepeat("Közös", 0b11, 9_200), "");
        check("ismétlés: a játék saját üzenete, az üres sor és a címzett nélküli nem számít",
            !guard.IsRepeat("#Cstrike_X", 1, 20_000) && !guard.IsRepeat("#Cstrike_X", 1, 20_001) && !guard.IsRepeat(" ", 1, 20_000)
            && !guard.IsRepeat(" ", 1, 20_001) && !guard.IsRepeat("senkinek", 0, 20_000) && !guard.IsRepeat("senkinek", 0, 20_001), "");
        var report = guard.TakeReport();
        var after = guard.TakeReport();
        check("ismétlés: az összesítő a naplóba, utána elölről számol", report.Swallowed == 3 && report.Passed == 7 && report.Text == "Közös"
            && after is { Passed: 0, Swallowed: 0, Text: null }, report.ToString());
        var busy = new ChatRepeatGuard();
        for (var i = 0; i < 5_000; i++) busy.IsRepeat($"sor {i}", 1, i * 10);
        check("ismétlés: sok sor után is csak a frisseket tartja", busy.Passed == 5_000 && busy.IsRepeat("sor 4999", 1, 50_000), "");
    }

    private static void Visits(Action<string, bool, string> check)
    {
        var log = new VisitLog();
        check("belépés: az első mindig új", log.Arrive(A, 0) == VisitKind.New && log.IsHere(A), "");
        check("belépés: a másodszor jelzett belépésből nincs sor", log.Arrive(A, 500) == VisitKind.Silent, "");
        // Pályaváltás: kilépés, és 20 mp múlva belépés; a kilépési sor elmaradt (a pálya váltott, a hívó nem erősítette meg).
        var token = log.Leave(A, 60_000);
        check("pályaváltás: se kilépési, se belépési sor", token != 0 && log.Arrive(A, 80_000) == VisitKind.Silent && !log.LeaveConfirmed(A, token), "");
        var left = log.Leave(A, 100_000);
        check("kilépés: egy sor, és csak egyszer", log.LeaveConfirmed(A, left) && !log.LeaveConfirmed(A, left) && !log.IsHere(A), "");
        check("kilépés: aki nem volt itt, vagy kétszer jelzik, arról nincs sor", log.Leave(A, 101_000) == 0 && log.Leave(B, 101_000) == 0, "");
        check("visszajött 5 percen belül: rövid „visszajött”", log.Arrive(A, 200_000) == VisitKind.Back, "");
        var again = log.Leave(A, 300_000);
        log.LeaveConfirmed(A, again);
        check("5 percnél később: újra a teljes belépési sor", log.Arrive(A, 300_000 + VisitLog.ReturnMs + 1) == VisitKind.New, "");
        // Pályaváltás közben lépett ki, és a játék nem jelezte: 5 percnél később az új belépése újra teljes sor.
        log.Seen(new[] { A, B }, 700_000);
        check("jelzetlen kilépés után sem marad ki az új belépés sora", !log.IsHere(B) && log.Arrive(A, 700_000 + VisitLog.ReturnMs) == VisitKind.Silent
            && log.Arrive(A, 700_000 + 2 * VisitLog.ReturnMs + 1) == VisitKind.New, "");
        log.Seen(new[] { A }, 2_000_000);
        var blink = log.Leave(A, 2_000_000);
        check("pillanatnyi szakadás (a kilépési sor előtt visszajött): semmi", log.Arrive(A, 2_001_000) == VisitKind.Silent && !log.LeaveConfirmed(A, blink), "");
    }

    private static void Tips(Action<string, bool, string> check)
    {
        var picker = new TipPicker();
        var tips = new[] { new ChatTip("unnep", true), new ChatTip("skin", false), new ChatTip("guns", true), new ChatTip("elo", true) };
        picker.Arrive(A, 0);
        check("tipp: a belépés után nem rögtön", picker.Next(A, tips, 60_000) == null && picker.Next(A, tips, TipPicker.FirstMs - 1) == null, "");
        var at = TipPicker.FirstMs;
        var one = picker.Next(A, tips, at);
        check("tipp: a párbajok között ritkán (a következő " + TipPicker.EveryMs / 60_000 + " perc múlva)", one == "unnep" && picker.Next(A, tips, at + 1_000) == null
            && picker.Next(A, tips, at + TipPicker.EveryMs - 1) == null, one ?? "null");
        var got = new List<string>();
        for (long now = at; now < at + 24 * 3_600_000L; now += 60_000)
        {
            if (picker.Next(A, tips, now) is { } tip) got.Add(tip);
        }
        check("tipp: amelyik nem érdekli, kimarad, és ugyanaz soha kétszer (egy nap alatt sem)", string.Join(",", got) == "guns,elo", string.Join(",", got));
        check("tipp: másik játékosnak külön számol", picker.Next(B, tips, at) == null && picker.Next(B, tips, at + TipPicker.FirstMs) == "unnep", "");
        // Pályaváltás vagy visszajövés: nem kezdi elölről, és nem is hozza előre.
        picker.Arrive(B, at + TipPicker.FirstMs + 1_000);
        check("tipp: a visszajövés nem hozza előre a következőt", picker.Next(B, tips, at + 2 * TipPicker.FirstMs + 2_000) == null, "");
    }

    private static void Small(Action<string, bool, string> check)
    {
        var once = new ChatOnce();
        check("egyszer: az admin sora a szerver indulása óta egyszer", once.Try("admin:1:fo", 0) && !once.Try("admin:1:fo", 999_999_999) && once.Try("admin:1:mas", 0), "");
        check("időnként: ennyi időnként egyszer", once.Try("pár", 0, 1_000) && !once.Try("pár", 999, 1_000) && once.Try("pár", 1_000, 1_000), "");
        var settle = new ChatSettle();
        var clicks = Enumerable.Range(0, 10).Select(_ => settle.Touch("guns:1")).ToList();
        var other = settle.Touch("guns:2");
        check("összevonás: tíz kattintásból egy sor (az utolsóé)", clicks.Count(token => settle.Settled("guns:1", token)) == 1
            && settle.Settled("guns:2", other) && !settle.Settled("guns:2", other), "");
        var tally = new MapTally();
        tally.Add(A, true, 7.6);
        tally.Add(A, false, 5.1);
        check("mérleg: 3 párbajig nincs sor", tally.Take(A) == null && tally.Take(B) == null, "");
        tally.Add(A, true, 8);
        var shown = tally.Take(A);
        check("mérleg: győzelem, vereség, ELO az egész pályán; ugyanaz kétszer nem", shown is { Wins: 2, Losses: 1 } && Math.Abs(shown.Value.Points - 10.5) < 1e-9
            && tally.Take(A) == null, shown.ToString() ?? "");
        for (var i = 0; i < 3; i++) tally.Add(A, false, 10);
        check("mérleg: a pálya meghosszabbítása után az egész, új párbajokkal", tally.Take(A) is { Wins: 2, Losses: 4 }, "");
        tally.Clear();
        check("mérleg: új pályán elölről", tally.Take(A) == null, "");
    }

    private static void Penalties(Action<string, bool, string> check)
    {
        FakeSimpleAdmin.PlayersInfo[A] = new FakePenaltyInfo { TotalBans = 1, TotalWarns = 2, AccountsAssociated = { (A, "Rupa"), (B, "Másik") } };
        FakeSimpleAdmin.PlayersInfo[B] = new FakePenaltyInfo { AccountsAssociated = { (B, "Másik") } };
        var record = PenaltyRecord.Read(typeof(FakeSimpleAdmin), A);
        check("büntetések: a SimpleAdmin memóriájából, a másik fiók nevével", record is { Bans: 1, Warns: 2, Mutes: 0, Interesting: true }
            && record.OtherNames.SequenceEqual(new[] { "Másik" }), record?.ToString() ?? "null");
        check("büntetések: aki tiszta, arról nincs sor", PenaltyRecord.Read(typeof(FakeSimpleAdmin), B) is { Interesting: false }, "");
        check("büntetések: ha a SimpleAdmin nincs fent, vagy más a neve, nincs sor és nincs hiba",
            PenaltyRecord.Read(null, A) == null && PenaltyRecord.Read(typeof(string), A) == null && PenaltyRecord.Read(typeof(FakeSimpleAdmin), 5) == null, "");
    }

    // --- Nyelvi fájlok ------------------------------------------------------------------------------------------------
    private const string LongName = "HosszúNevűJátékos ab", Map = "am_forgotten_yard", Rank = "Distinguished Master Guardian";

    // A chatsorok a leghosszabb szokásos értékekkel. Egy új, helyőrzős chatsor mintája is ide kerül (különben a próba piros).
    private static readonly Dictionary<string, object[]> Samples = new()
    {
        ["join"] = [LongName], ["join_first"] = [LongName], ["join_back"] = [LongName], ["leave"] = [LongName], ["welcome"] = [LongName],
        ["join_elo"] = [1500], ["rank_place"] = [120], ["penalties"] = [LongName], ["penalties_ban"] = [3], ["penalties_silence"] = [3], ["penalties_gag"] = [3],
        ["penalties_mute"] = [3], ["penalties_warn"] = [3], ["penalties_accounts"] = [LongName], ["new_leader"] = [LongName],
        ["elo"] = [LongName, 1500], ["rank_unranked"] = [1], ["elo_none"] = [LongName], ["not_found"] = [LongName], ["top_line"] = [10, LongName, 1500],
        ["duel_win"] = [LongName, 1008, "11,6"], ["duel_loss"] = [LongName, 1008, "11,6"], ["duel_win_bonus"] = [3, "noscope + fejlövés"],
        ["duel_loss_bonus"] = [3, "noscope + fejlövés"], ["duel_note_chance"] = [99], ["duel_afk"] = [LongName], ["duel_unrated"] = [LongName, 10],
        ["duel_unrated_onesided"] = [LongName], ["map_tally"] = [38, 22, "+128,4"], ["map_tally_minus"] = [22, 38, "−128,4"],
        ["rankup_chat"] = [Rank], ["rankup_all"] = [LongName[..15] + "…", Rank], ["streak_announce"] = [LongName, 25], ["streak_progress"] = [12, 15],
        ["streak_credits"] = [500, 25], ["streak_broken"] = [LongName[..15] + "…", LongName[..15] + "…", 25], ["admin_granted"] = ["Tulajdonos"],
        ["pd_sent"] = [LongName, 60], ["pd_received"] = [LongName], ["pd_accepted"] = [LongName], ["pd_start"] = [LongName], ["pd_declined"] = [LongName],
        ["pd_declined_ok"] = [LongName], ["pd_expired"] = [LongName], ["pd_pair_expired"] = [LongName], ["pd_cancelled"] = [LongName],
        ["pd_not_found"] = [LongName], ["pd_ambiguous"] = [LongName], ["pd_already"] = [LongName], ["pd_busy_self"] = [LongName],
        ["pd_busy_target"] = [LongName], ["pd_target_away"] = [LongName], ["pd_target_challenge"] = [LongName],
        ["challenge_new"] = [LongName[..15] + "…", 10, 5000], ["challenge_duel"] = [LongName[..13], 9, 9, LongName[..13], 10],
        ["arena_vote_frozen"] = [Map], ["arena_map_vote_fallback"] = [Map], ["arena_idle_opponent"] = [LongName], ["arena_forfeit_win"] = [LongName],
        ["arena_no_bot_switch"] = [Map, 12], ["guns_saved"] = [18, 19], ["guns_no_common"] = [LongName], ["skin_selected"] = ["AK-47 | Head Shot (Souvenir)"],
        ["vote_panorama_voted"] = ["Maradjon ez a pálya (+15 perc)"], ["vote_panorama_same"] = ["Maradjon ez a pálya (+15 perc)"], ["vote_panorama_locked"] = [Map],
        ["report_sent"] = [LongName], ["report_wait"] = [3], ["report_duplicate"] = [LongName], ["report_admin"] = [LongName, "Más szabályszegés"],
        ["report_admin_by"] = [LongName],
    };

    // Ezek nem chatsorok (menük, a képernyő közepe, TAB, konzol, belépéskor elutasító ablak), vagy csak szavak egy sorhoz.
    // (hud_: az új középső panelek és a menü szövege; csak a !panelek válasza chatsor.)
    private static bool NotChat(string key) => (key.StartsWith("hud_") && !key.StartsWith("hud_state_"))
        || key is "tab_title" or "tab_kd" or "tab_elo" or "tab_players" or "tab_minutes" or "tab_ping" or "tab_new" or "tab_bot" or "tab_shadow" || key is "prefix" or "vote_numbers_console" or "reserved_full" or "skin_menu_title" or "skin_default"
        || new[] { "duel_card_", "guns_title", "guns_cat", "guns_all", "guns_weapon", "guns_back", "guns_reset", "guns_item", "role_", "arena_special",
            "arena_waiting", "arena_tag", "arena_idle_eyebrow", "arena_idle_title", "arena_idle_hint", "rankup_header", "bonus_", "report_reason_" }.Any(key.StartsWith);

    private static readonly string[] Colors = { "default", "white", "darkred", "green", "lightyellow", "lightblue", "olive", "lime", "red", "lightpurple",
        "purple", "grey", "yellow", "gold", "silver", "blue", "darkblue", "bluegrey", "magenta", "lightred", "orange" };

    private static string Plain(string text) => Regex.Replace(text, @"\{([a-z]+)\}", m => Colors.Contains(m.Groups[1].Value) ? "" : m.Value);

    private static void LanguageFiles(Action<string, bool, string> check)
    {
        var plugin = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "..", "game-server", "plugin", "CS2HUN"));
        Dictionary<string, string> Load(string lang) =>
            JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(Path.Combine(plugin, "lang", $"{lang}.json")))!
                .ToDictionary(p => p.Key["cs2hun.".Length..], p => p.Value);
        var hu = Load("hu");
        var en = Load("en");
        check("szövegek: a magyar és az angol fájl kulcsai azonosak", hu.Keys.ToHashSet().SetEquals(en.Keys), string.Join(", ", hu.Keys.Except(en.Keys).Concat(en.Keys.Except(hu.Keys))));
        string Places(string text) => string.Join(",", Regex.Matches(text, @"\{(\d+)").Select(m => m.Groups[1].Value).Distinct().Order());
        var different = hu.Where(p => en.TryGetValue(p.Key, out var other) && Places(p.Value) != Places(other)).Select(p => p.Key).ToList();
        check("szövegek: a két nyelv ugyanazokat az értékeket írja ki", different.Count == 0, string.Join(", ", different));

        var prefix = ChatText.Visible(Plain(hu["prefix"])) + 1;
        var tooLong = new List<string>();
        var noSample = new List<string>();
        foreach (var (key, value) in hu.Where(p => !NotChat(p.Key)))
        {
            var holes = Places(value).Length > 0;
            if (holes && !Samples.ContainsKey(key))
            {
                noSample.Add(key);
                continue;
            }
            var text = Plain(value);
            var line = holes ? string.Format(text, Samples[key]) : text;
            // A súgó, a toplista és az üdvözlés 2–3. sora előtag nélkül megy ki.
            var length = ChatText.Visible(line) + (key.StartsWith("help.") || key is "top_line" or "top_more" or "welcome_how" or "welcome_commands" ? 0 : prefix);
            if (length > ChatText.LineLimit) tooLong.Add($"{key} ({length}): {line}");
        }
        check($"szövegek: minden chatsor kifér egy sorba ({ChatText.LineLimit} betű), hosszú névvel is", tooLong.Count == 0, "\n    " + string.Join("\n    ", tooLong));
        check("szövegek: minden értékes chatsorhoz van minta", noSample.Count == 0, string.Join(", ", noSample));

        // A kód és a nyelvi fájl: ami a kódban kell, megvan; ami a fájlban van, kell is.
        var code = string.Concat(Directory.EnumerateFiles(plugin, "*.cs", SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}") && !f.Contains($"{Path.DirectorySeparatorChar}bin{Path.DirectorySeparatorChar}"))
            .Select(File.ReadAllText));
        var used = Regex.Matches(code, "\"cs2hun\\.([a-z0-9_.]+)\"").Select(m => m.Groups[1].Value).ToHashSet();
        // Összerakott kulcsok: tippek és ünnepek (Chat.cs, Season.cs), a !guns menü sorai, a különleges körök címe.
        foreach (Match m in Regex.Matches(code, "ChatTip\\(\"([a-z]+)\"")) used.Add($"tip_{m.Groups[1].Value}");
        foreach (Match m in Regex.Matches(code, "\"(season_[a-z]+)\"")) used.Add(m.Groups[1].Value);
        // Az új panelek összerakott kulcsai ($"cs2hun.hud_nav_{…}"): az elejük szerint.
        var hudPrefixes = Regex.Matches(code, "\\$\"cs2hun\\.((?:hud|tab|report)_[a-z_]+)\\{").Select(m => m.Groups[1].Value).Distinct().ToList();
        check("szövegek: a kódban használt minden kulcs megvan", used.All(hu.ContainsKey), string.Join(", ", used.Where(key => !hu.ContainsKey(key))));
        var unused = hu.Keys.Where(key => !used.Contains(key) && !key.StartsWith("guns_cat_") && !key.StartsWith("guns_item_") && !key.StartsWith("arena_special_")
            && !hudPrefixes.Any(key.StartsWith)).ToList();
        check("szövegek: fölösleges (nem használt) kulcs nincs", unused.Count == 0, string.Join(", ", unused));
    }
}

// A chat szabályai (a tulajdonos kérése, 2026-12-22: „minden eseményhez csak a szükséges üzenet jelenjen meg … csak a valóban
// fontos és hasznos információk, megfelelő időben, igényes és egységes formában”). Az összes chatüzenet leltára, kiváltója és
// a döntés: docs/chat-uzenetek.md.
//
// Itt a CounterStrikeSharp nélküli, tiszta részek vannak (a scripts/arena-core-test is lefuttatja: ChatScenarios.cs); a
// küldés: Chat.cs.
//   ChatText         egy sor hossza, a hosszú nevek vágása, a sor végére csak annyi kerül, ami még kifér
//   ChatRepeatGuard  ugyanaz a sor ugyanannak rövid időn belül nem megy ki még egyszer
//   ChatOnce         valami legfeljebb egyszer (vagy ennyi időnként egyszer)
//   ChatSettle       több gyors kattintás után egyetlen összesítő sor
//   VisitLog         ki lépett be tényleg, és kinek csak pályaváltása vagy pillanatnyi szakadása volt
//   TipPicker        személyes tippek: ritkán, ismétlés nélkül
//   MapTally         a játékos mérlege ezen a pályán
//   PenaltyRecord    egy belépő korábbi büntetései a CS2-SimpleAdmin memóriájából (az adminok egyetlen sorához)
using System.Collections;
using System.Reflection;
using System.Text;

namespace CS2HUN;

internal static class ChatText
{
    // Ennyi látható betű fér ki egy sorban (az előtaggal együtt; a tulajdonos 2026-12-22-i képe alapján).
    public const int LineLimit = 72;
    public const int NameLimit = 20;
    // Az elválasztó mindenhol halvány, utána a szöveg alapszínnel folytatódik.
    public const string Separator = "\u0008 · \u0001";

    // A színkódok (0x01–0x1F) és a nulla szélességű jelek nem látszanak.
    private static bool IsVisible(char c) => c >= ' ' && c is not ('\u200B' or '\u2060' or '\uFEFF');

    // A látható betűk száma, a sor eleji és végi szóközök nélkül. (Trim() helyett: egyes színkódok, pl. a silver és a
    // lightblue, a .NET szerint szóköz-jellegű jelek.)
    public static int Visible(string text) => new string(text.Where(IsVisible).ToArray()).Trim(' ').Length;

    // Egy kész szöveg egységes elválasztóval, a széleken szóköz nélkül (a színkódok maradnak).
    public static string Style(string text) => text.Trim(' ').Replace(" · ", Separator);

    // A játékos neve egy sorhoz: színkódok és sortörés nélkül, legfeljebb limit betűvel.
    public static string Name(string? name, int limit = NameLimit)
    {
        var clean = new string((name ?? "").Where(IsVisible).ToArray()).Trim();
        if (clean.Length == 0) return "?";
        if (clean.Length <= limit) return clean;
        var cut = limit - 1;
        // Egy emoji két char: a felét nem hagyjuk ott.
        if (char.IsHighSurrogate(clean[cut - 1])) cut -= 1;
        return clean[..cut].TrimEnd() + "…";
    }

    // A fő szöveg, utána fontossági sorrendben a kiegészítések „ · ”-tal, amíg egy sorba kifér (a prefix látható hosszával
    // együtt). Ami nem fér ki, kimarad, a rövidebb későbbi még bekerülhet.
    public static string Fit(string main, int prefixLength, params string?[] extras)
    {
        var line = new StringBuilder(main.Trim(' '));
        var length = prefixLength + Visible(main);
        foreach (var extra in extras)
        {
            var piece = extra?.Trim(' ') ?? "";
            if (Visible(piece) == 0) continue;
            var needed = 3 + Visible(piece);
            if (length + needed > LineLimit) continue;
            line.Append(Separator).Append(piece);
            length += needed;
        }
        return line.ToString();
    }

    // A naplóba (a GitHub naplója nyilvános): színkódok és játékosnevek nélkül.
    public static string Anonymous(string text, IEnumerable<string> names)
    {
        var clean = new string(text.Where(IsVisible).ToArray()).Trim();
        foreach (var name in names.Where(n => !string.IsNullOrWhiteSpace(n)).OrderByDescending(n => n.Length))
        {
            clean = clean.Replace(name, "<név>", StringComparison.Ordinal);
            clean = clean.Replace(Name(name), "<név>", StringComparison.Ordinal);
        }
        return clean;
    }
}

// Védőháló: ugyanaz a chatsor ugyanannak a címzettnek WindowMs-on belül csak egyszer megy ki, bármelyik plugin küldi. Ez nem az
// okok javítása helyett van (azok a docs/chat-uzenetek.md-ben), hanem hogy egy új plugin vagy frissítés se tudjon duplázni, és
// a számlálójából élesben is látszódjon, ha valami mégis kétszer jönne.
internal sealed class ChatRepeatGuard
{
    public const long WindowMs = 1_000;

    private readonly Dictionary<string, (long At, ulong Mask)> _recent = new(StringComparer.Ordinal);

    public int Swallowed { get; private set; }
    public int Passed { get; private set; }
    public string? LastText { get; private set; }

    // Igaz, ha ezt a sort minden címzett (bitmaszk, hely szerint) az imént már megkapta: akkor nem kell kiküldeni.
    public bool IsRepeat(string text, ulong recipients, long nowMs)
    {
        // A játék saját üzenetei („#…”) és az üres sorok nem számítanak ismétlésnek.
        var visible = text.TrimStart();
        if (recipients == 0 || visible.Length == 0 || visible[0] == '#') return false;
        if (_recent.Count > 64)
        {
            foreach (var old in _recent.Where(e => nowMs - e.Value.At >= WindowMs).Select(e => e.Key).ToList()) _recent.Remove(old);
        }
        if (_recent.TryGetValue(text, out var seen) && nowMs - seen.At < WindowMs)
        {
            if ((recipients & ~seen.Mask) == 0)
            {
                Swallowed += 1;
                LastText = text;
                return true;
            }
            _recent[text] = (nowMs, seen.Mask | recipients);
            Passed += 1;
            return false;
        }
        _recent[text] = (nowMs, recipients);
        Passed += 1;
        return false;
    }

    // Az összesítő a naplóba: hány sor ment ki, hány ismétlés maradt vissza, és mi volt az utolsó (utána elölről számol).
    public (int Passed, int Swallowed, string? Text) TakeReport()
    {
        var report = (Passed, Swallowed, LastText);
        Passed = 0;
        Swallowed = 0;
        LastText = null;
        return report;
    }
}

// Valami legfeljebb egyszer, vagy ennyi időnként egyszer (kulcsonként).
internal sealed class ChatOnce
{
    private readonly Dictionary<string, long> _at = new(StringComparer.Ordinal);

    public bool Try(string key, long nowMs, long everyMs = long.MaxValue)
    {
        if (_at.TryGetValue(key, out var last) && (everyMs == long.MaxValue || nowMs - last < everyMs)) return false;
        _at[key] = nowMs;
        return true;
    }
}

// Több gyors változás (pl. a !guns menüben tíz kattintás) után egyetlen sor: minden változás új jelet kap, és csak az utolsó
// jelhez tartozó késleltetett feladat írhat.
internal sealed class ChatSettle
{
    private readonly Dictionary<string, long> _latest = new(StringComparer.Ordinal);
    private long _next;

    public long Touch(string key) => _latest[key] = ++_next;

    // Igaz (egyszer), ha a jel óta nem jött újabb változás.
    public bool Settled(string key, long token)
    {
        if (!_latest.TryGetValue(key, out var latest) || latest != token) return false;
        _latest.Remove(key);
        return true;
    }
}

internal enum VisitKind
{
    // Most jött: belépési sor mindenkinek.
    New,
    // Az imént (ReturnMs-on belül) kilépett, és a kilépését ki is írtuk: rövid „visszajött”.
    Back,
    // Végig itt volt (pályaváltás, kétszer jelzett belépés): nincs sor.
    Silent,
}

// Ki van itt. A CS2 pályaváltáskor is küldhet kilépést és belépést: korábban ettől mindenki „kilépett” és „csatlakozott” minden
// pálya elején. A kilépés sora ezért ConfirmSeconds-ot vár, és ha közben pálya váltott vagy a játékos visszajött, elmarad.
// Aki a pályaváltás közben lépett ki, annak a kilépését nem mindig jelzi a játék: ezért számít az is, mikor láttuk (Seen).
internal sealed class VisitLog
{
    public const long ReturnMs = 5 * 60_000;
    public const float ConfirmSeconds = 2.5f;

    private sealed class Visit
    {
        public bool Here;
        public bool LeaveShown;
        public long LeftAt;
        public long SeenAt;
        public long Token;
    }

    private readonly Dictionary<ulong, Visit> _visits = new();
    private long _next;

    public bool IsHere(ulong id) => _visits.TryGetValue(id, out var visit) && visit.Here;

    public VisitKind Arrive(ulong id, long nowMs)
    {
        if (!_visits.TryGetValue(id, out var visit))
        {
            _visits[id] = new Visit { Here = true, SeenAt = nowMs };
            return VisitKind.New;
        }
        var was = visit.Here && nowMs - visit.SeenAt <= ReturnMs;
        var recent = !visit.Here && nowMs - visit.LeftAt <= ReturnMs;
        var shown = visit.LeaveShown;
        visit.Here = true;
        visit.SeenAt = nowMs;
        visit.LeaveShown = false;
        visit.Token = 0;
        if (was) return VisitKind.Silent;
        if (!recent) return VisitKind.New;
        return shown ? VisitKind.Back : VisitKind.Silent;
    }

    // Percenként: akik most fent vannak.
    public void Seen(IEnumerable<ulong> ids, long nowMs)
    {
        foreach (var id in ids)
        {
            if (_visits.TryGetValue(id, out var visit) && visit.Here) visit.SeenAt = nowMs;
        }
    }

    // Kilépett: a jel, amivel ConfirmSeconds múlva a kilépési sor kiírható (LeaveConfirmed); 0, ha nem is volt itt.
    public long Leave(ulong id, long nowMs)
    {
        if (!_visits.TryGetValue(id, out var visit) || !visit.Here) return 0;
        visit.Here = false;
        visit.LeaveShown = false;
        visit.LeftAt = nowMs;
        visit.Token = ++_next;
        return visit.Token;
    }

    // Tényleg elment-e: azóta nem jött vissza (a pályaváltást a hívó nézi: AfterThisMap). Egyszer igaz.
    public bool LeaveConfirmed(ulong id, long token)
    {
        if (token == 0 || !_visits.TryGetValue(id, out var visit) || visit.Here || visit.Token != token) return false;
        visit.Token = 0;
        visit.LeaveShown = true;
        return true;
    }
}

// Egy tipp: az azonosítója a nyelvi fájlban „cs2hun.tip_<id>”, és hogy a játékosnak most érdekes-e.
internal readonly record struct ChatTip(string Id, bool Fits);

// Személyes tippek a mindenkinek szóló, 5 percenkénti hirdetések helyett: csak az kapja, akinek érdekes, FirstMs-mal a
// belépése után először, utána EveryMs-onként legfeljebb egyet, és ugyanazt a tippet soha kétszer (a plugin futása alatt).
internal sealed class TipPicker
{
    public const long FirstMs = 4 * 60_000;
    public const long EveryMs = 10 * 60_000;

    private readonly Dictionary<ulong, long> _nextAt = new();
    private readonly Dictionary<ulong, HashSet<string>> _shown = new();

    // Belépett (vagy a tipp-számláló még nem indult el).
    public void Arrive(ulong id, long nowMs) => _nextAt[id] = Math.Max(nowMs + FirstMs, _nextAt.GetValueOrDefault(id));

    // Most más sort kapott (ReportReminder): a tipp várjon.
    public void Delay(ulong id, long nowMs)
    {
        if (_nextAt.TryGetValue(id, out var at)) _nextAt[id] = Math.Max(at, nowMs + ReportReminder.GapMs);
    }

    // A következő tipp (a lista sorrendjében), vagy null.
    public string? Next(ulong id, IEnumerable<ChatTip> tips, long nowMs)
    {
        if (!_nextAt.TryGetValue(id, out var at))
        {
            _nextAt[id] = nowMs + FirstMs;
            return null;
        }
        if (nowMs < at) return null;
        var shown = _shown.TryGetValue(id, out var set) ? set : _shown[id] = new HashSet<string>(StringComparer.Ordinal);
        foreach (var tip in tips)
        {
            if (!tip.Fits || shown.Contains(tip.Id)) continue;
            shown.Add(tip.Id);
            _nextAt[id] = nowMs + EveryMs;
            return tip.Id;
        }
        return null;
    }
}

// A játékos mérlege ezen a pályán (a pályaszavazás elején egy saját sor).
internal sealed class MapTally
{
    // Ennyi új számított párbajtól érdemes (újra) kiírni.
    public const int MinDuels = 3;

    private sealed record Entry(int Wins, int Losses, double Points, int Streak, int BestStreak, int Shown);

    private readonly Dictionary<ulong, Entry> _tally = new();

    public void Add(ulong id, bool won, double points)
    {
        var old = _tally.GetValueOrDefault(id) ?? new Entry(0, 0, 0, 0, 0, 0);
        var streak = won ? old.Streak + 1 : 0;
        _tally[id] = new Entry(old.Wins + (won ? 1 : 0), old.Losses + (won ? 0 : 1), old.Points + (won ? points : -points),
            streak, Math.Max(old.BestStreak, streak), old.Shown);
    }

    // Az egész pálya mérlege, ha a legutóbbi kiírás óta volt legalább MinDuels párbaj (különben null).
    // BestStreak: a leghosszabb győzelmi sorozata ezen a pályán.
    public (int Wins, int Losses, double Points, int BestStreak)? Take(ulong id)
    {
        if (!_tally.TryGetValue(id, out var tally)) return null;
        var duels = tally.Wins + tally.Losses;
        if (duels - tally.Shown < MinDuels) return null;
        _tally[id] = tally with { Shown = duels };
        return (tally.Wins, tally.Losses, tally.Points, tally.BestStreak);
    }

    public void Clear() => _tally.Clear();
}

// A CS2-SimpleAdmin belépéskor kétszer is kiírta az adminoknak a belépő büntetéseit (nullákkal is): a játékos betöltése
// (PlayerManager.LoadPlayerData) belépéskor többször fut, és a párhuzamos futások mind kiírták. Azt a kiírást a telepítő
// kikapcsolja (OtherSettings.NotifyPenaltiesToAdminOnConnect = false), és a CS2HUN írja ki egyszer, csak ha van mit.
// Az adat a SimpleAdmin már betöltött memóriájából jön (belső név: CS2_SimpleAdmin.PlayersInfo), reflexióval; ha a nevek egy
// frissítésben változnak, null, és nincs sor (a !who és a !penalties ugyanúgy megy).
internal sealed record PenaltyRecord(int Bans, int Gags, int Mutes, int Silences, int Warns, IReadOnlyList<string> OtherNames)
{
    private const BindingFlags Members = BindingFlags.Static | BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;

    public bool Interesting => Bans + Gags + Mutes + Silences + Warns > 0 || OtherNames.Count > 0;

    // pluginType: a CS2_SimpleAdmin.CS2_SimpleAdmin osztály; null, ha a játékos még nincs betöltve vagy a név nincs meg.
    public static PenaltyRecord? Read(Type? pluginType, ulong steamId)
    {
        if (pluginType?.GetField("PlayersInfo", Members)?.GetValue(null) is not IDictionary players) return null;
        if (!players.Contains(steamId) || players[steamId] is not { } info) return null;
        int Number(string name) => info.GetType().GetProperty(name, Members)?.GetValue(info) is int value ? Math.Max(0, value) : 0;
        var others = new List<string>();
        if (info.GetType().GetProperty("AccountsAssociated", Members)?.GetValue(info) is IEnumerable accounts)
        {
            // (ulong SteamId, string PlayerName) párok; a saját fiókja is köztük van. A SteamID nem kerül a chatbe.
            foreach (var account in accounts)
            {
                if (account is not (ulong id, string name) || id == steamId) continue;
                var clean = ChatText.Name(name);
                if (!others.Contains(clean)) others.Add(clean);
            }
        }
        return new PenaltyRecord(Number("TotalBans"), Number("TotalGags"), Number("TotalMutes"), Number("TotalSilences"), Number("TotalWarns"), others);
    }
}

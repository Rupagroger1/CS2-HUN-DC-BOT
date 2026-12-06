// Mikor menjen ki a „rangok felfedése” üzenet (CCSUsrMsg_ServerRankRevealAll) annak, aki a TAB-ot nyomja.
//
// 2026-11-08 (a tulajdonos: „Ha ESC-et nyomok, úgy nem váltakoznak … de ha már TAB-ot nyomok, úgy igen!”): a plugin
// addig minden képkockán (másodpercenként 64-szer) elküldte az üzenetet, amíg a TAB nyomva volt, és a kliens minden
// alkalommal újrarajzolta a rangképeket: ettől villogtak és váltakoztak. Az ESC-es táblán (felfedő üzenet nélkül) nem
// villogtak. Most a TAB lenyomásakor egyszer, és fél másodperc múlva még egyszer (ha a tábla az elsőnél még nem nyílt
// meg), utána az elengedésig nem. A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen
// (scripts/arena-core-test).
//
// 2026-12-04 (a tulajdonos: „ha hirtelen megnyomom a TAB-ot, még most is egy kicsit megvillannak a rangok”): a CS2 táblája
// (scoreboard.js, „skillgroup”) a rangképet csak akkor mutatja, ha a játék a rangot „felfedettnek” tudja; enélkül elrejti.
// A TAB lenyomásakor a tábla azonnal kinyílik, a felfedő üzenet viszont csak egy oda-vissza út (ping) múlva ér oda: addig a
// rangképek rejtve vannak, utána előugranak – ez a villanás. (A szerver által küldött rangérték közben végig jó: a mérés
// szerint „a küldés után is átírva: senkinél”.) Ezért most a TAB nélkül is megy egy felfedő üzenet másodpercenként: a
// csukott táblán ez semmit nem rajzol (a rangkép csak értékváltozáskor rajzolódik újra), de a felfedés így már ott van,
// mire a TAB-ot lenyomja. Lenyomva tartva marad a régi (lenyomáskor és fél mp múlva), mert a minden képkockás küldés idején
// villogtak.
//
// 2026-12-06 (a tulajdonos: „ha csak egy kicsit nyomom meg a TAB-ot, megvillannak a rangok; ha hosszan tartom, nincs baj”):
// a fenti előre felfedés nem segített. Kétféle ok lehet, és csak a játékban látszik, melyik: (a) a lenyomáskor küldött
// felfedés maga rajzolja újra a rangképeket (akkor az „előre” mód javít), vagy (b) a kliens csak az adott TAB-nyomás alatt
// érkezett felfedést veszi figyelembe (akkor az „előre” módban nem látszik rang, és a késés a pingből jön). Ezért
// játékosonként választható mód (!rangfelfedes 1/2/3, csak tulajdonos/admin, kipróbáláshoz): 1 = alap (lenyomáskor, fél mp
// múlva, és TAB nélkül másodpercenként), 2 = csak előre (TAB nélkül fél másodpercenként, lenyomáskor nem), 3 = csak
// lenyomáskor (egyszer, előre nem).
namespace CS2HUN;

internal sealed class RankRevealGate
{
    // 2026-12-06 óta az alap a 2-es (a tulajdonos kipróbálta: „!rangfelfedes 2 jól működik”): a lenyomáskori felfedés
    // rajzolta újra a rangokat, ettől villantak rövid TAB-nyomásra.
    public const int ModeClassic = 1;
    public const int ModeIdleOnly = 2;
    public const int ModePressOnly = 3;
    // 4 = csak játék közben (2026-12-06, a tulajdonos: „a TAB jól működik, de ha ESC-et nyomok, azzal már nem”): az ESC-es
    // menüben is ott a tábla, a 2-es mód pedig közben is fél másodpercenként küld, és minden érkező felfedés újrarajzolja a
    // rangokat. A szerver nem látja, hogy nyitva van-e az ESC-menü, de azt igen, hogy a játékos nyom-e mozgás- vagy
    // lőgombot: menüben nem nyom. Ezért csak akkor megy előre felfedés, ha épp játszik (és nem a TAB-ot nyomja).
    public const int ModeWhilePlaying = 4;
    // 2026-12-06 este óta a 4-es az alap (a tulajdonos kipróbálta: „a !rangfelfedes 4 is működött”, TAB-bal és ESC-cel).
    public const int ModeDefault = ModeWhilePlaying;
    public const long IdleOnlyRevealMs = 500;
    private readonly Dictionary<ulong, int> _mode = new();

    public void SetMode(ulong id, int mode)
    {
        if (mode == ModeDefault) _mode.Remove(id);
        else _mode[id] = mode;
    }

    public int ModeOf(ulong id) => _mode.TryGetValue(id, out var mode) ? mode : ModeDefault;
    public const long ResendAfterMs = 500;
    // TAB nélkül ennyi időnként (a felfedés előre, hogy lenyomáskor ne ugorjanak elő a rangképek).
    public const long IdleRevealMs = 1000;

    private readonly Dictionary<ulong, (long Since, bool Resent)> _held = new();
    private readonly Dictionary<ulong, long> _lastSent = new();

    // true: most kell elküldeni ennek a játékosnak a felfedő üzenetet.
    public bool ShouldReveal(ulong id, bool holdsTab, long nowMs, bool playing = true)
    {
        var mode = ModeOf(id);
        if (mode == ModeWhilePlaying)
        {
            if (holdsTab || !playing) return false;
            if (_lastSent.TryGetValue(id, out var lastPlay) && nowMs - lastPlay < IdleOnlyRevealMs) return false;
            return Sent(id, nowMs);
        }
        if (mode == ModeIdleOnly)
        {
            if (holdsTab) return false;
            if (_lastSent.TryGetValue(id, out var lastIdle) && nowMs - lastIdle < IdleOnlyRevealMs) return false;
            return Sent(id, nowMs);
        }
        if (mode == ModePressOnly)
        {
            if (!holdsTab)
            {
                _held.Remove(id);
                return false;
            }
            if (_held.ContainsKey(id)) return false;
            _held[id] = (nowMs, true);
            return Sent(id, nowMs);
        }
        if (!holdsTab)
        {
            _held.Remove(id);
            if (_lastSent.TryGetValue(id, out var last) && nowMs - last < IdleRevealMs) return false;
            return Sent(id, nowMs);
        }
        if (!_held.TryGetValue(id, out var hold))
        {
            _held[id] = (nowMs, false);
            return Sent(id, nowMs);
        }
        if (!hold.Resent && nowMs - hold.Since >= ResendAfterMs)
        {
            _held[id] = (hold.Since, true);
            return Sent(id, nowMs);
        }
        return false;
    }

    private bool Sent(ulong id, long nowMs)
    {
        _lastSent[id] = nowMs;
        return true;
    }

    public void Forget(ulong id)
    {
        _held.Remove(id);
        _lastSent.Remove(id);
        _mode.Remove(id);
    }
}

// Mi kerüljön a táblára rangként (CS2HUN.cs, ApplyScoreboard). 2026-12-04, a tulajdonos: „sokszor a botra is akar adni
// rangot”: a CS2 a kilépett játékos helyét (a játékos-entitást) újra kiosztja, és a bot vagy az új belépő az előző rangját
// örökölhette, mert ezeket a mezőket a plugin nem írta. Most a botnál és a még ELO nélküli játékosnál is írja: 0 (a tábla
// 0-nál nem mutat rangképet).
internal static class ScoreboardRanks
{
    public const int Wins = 10;

    // (rang 1–18, győzelmek); (0, 0) = nincs rangkép.
    public static (int Ranking, int Wins) For(bool isBot, int? tier) =>
        isBot || tier is not int t ? (0, 0) : (Math.Clamp(t, 0, 17) + 1, Wins);
}

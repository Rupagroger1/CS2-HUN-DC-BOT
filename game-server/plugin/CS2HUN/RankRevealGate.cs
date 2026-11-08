// Mikor menjen ki a „rangok felfedése” üzenet (CCSUsrMsg_ServerRankRevealAll) annak, aki a TAB-ot nyomja.
//
// 2026-11-08 (a tulajdonos: „Ha ESC-et nyomok, úgy nem váltakoznak … de ha már TAB-ot nyomok, úgy igen!”): a plugin
// addig minden képkockán (másodpercenként 64-szer) elküldte az üzenetet, amíg a TAB nyomva volt, és a kliens minden
// alkalommal újrarajzolta a rangképeket: ettől villogtak és váltakoztak. Az ESC-es táblán (felfedő üzenet nélkül) nem
// villogtak. Most a TAB lenyomásakor egyszer, és fél másodperc múlva még egyszer (ha a tábla az elsőnél még nem nyílt
// meg), utána az elengedésig nem. A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen
// (scripts/arena-core-test).
namespace CS2HUN;

internal sealed class RankRevealGate
{
    public const long ResendAfterMs = 500;

    private readonly Dictionary<ulong, (long Since, bool Resent)> _held = new();

    // true: most kell elküldeni ennek a játékosnak a felfedő üzenetet.
    public bool ShouldReveal(ulong id, bool holdsTab, long nowMs)
    {
        if (!holdsTab)
        {
            _held.Remove(id);
            return false;
        }
        if (!_held.TryGetValue(id, out var hold))
        {
            _held[id] = (nowMs, false);
            return true;
        }
        if (!hold.Resent && nowMs - hold.Since >= ResendAfterMs)
        {
            _held[id] = (hold.Since, true);
            return true;
        }
        return false;
    }

    public void Forget(ulong id) => _held.Remove(id);
}

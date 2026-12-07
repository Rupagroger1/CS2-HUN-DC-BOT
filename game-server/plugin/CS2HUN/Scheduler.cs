// Saját időzítő a CounterStrikeSharp egyszeri AddTimer-e helyett (2026-12-07, a tulajdonos: „memóriaszivárgás … indokolatlan
// CPU-terhelés … ne csak tüneti kezelés”).
//
// Az ok: a CounterStrikeSharp (1.0.378 és a legfrissebb 1.0.381 is) minden AddTimer-t a plugin Timers listájába tesz, és
// onnan sosem veszi ki, a visszahívást pedig „örökre” bejegyzi (FunctionReference, Permanent: két statikus szótár és egy
// natív belépési pont). Az egyszeri időzítő lefutása után így megmarad minden, amit a visszahívás elér (a játékos, a párbaj,
// a kés-őr halmaza) – a szerver újraindításáig. Nálunk egy párbaj elején játékosonként ~85 egyszeri időzítő indult (a kés-őr
// 0,05 mp-enként 2,8 mp-ig, a fegyverelőhúzás mérése 0,1 mp-enként 2,5 mp-ig, a késleltetett kés), forgalmas estén
// percenként ~4–5 ezer: óránként több százezer elem, ami a memóriát és a szemétgyűjtés idejét (akadás) folyamatosan növelte.
//
// Ehelyett egy saját sor: a késleltetett feladat (mikor, mit) ide kerül, és a plugin egyetlen, a játék képkockáin futó
// figyelője (OnTick) futtatja le, amikor eljött az ideje; utána nem marad belőle semmi. Pontossága egy képkocka (15,6 ms),
// mint az AddTimer-é. Az ismétlődő (REPEAT) időzítők maradnak: azokból csak néhány van, egyszer bejegyezve.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN;

internal sealed class Scheduler
{
    // A sorrend: az esedékesség, azonos időnél a bejegyzés sorrendje.
    private readonly PriorityQueue<Action, (long Due, long Seq)> _queue = new();
    private long _seq;

    // A még le nem futott feladatok száma (a teljesítmény-naplóba: ha folyamatosan nőne, szivárgás lenne).
    public int Count => _queue.Count;

    // Összesen hány feladat futott le (a teljesítmény-naplóba).
    public long Ran { get; private set; }

    public void At(long dueMs, Action action) => _queue.Enqueue(action, (dueMs, _seq++));

    // Lefuttatja, aminek eljött az ideje. Ami futás közben kerül a sorba, az legkorábban a következő hívásban fut (így egy
    // önmagát 0 késleltetéssel újra beütemező feladat sem akaszthatja meg a képkockát). Egy feladat hibája a többit nem
    // állítja meg.
    public int RunDue(long nowMs, Action<Exception>? onError = null)
    {
        var limit = _seq;
        var ran = 0;
        while (_queue.TryPeek(out var action, out var key) && key.Due <= nowMs && key.Seq < limit)
        {
            _queue.Dequeue();
            ran += 1;
            try
            {
                action();
            }
            catch (Exception error)
            {
                onError?.Invoke(error);
            }
        }
        Ran += ran;
        return ran;
    }

    public void Clear() => _queue.Clear();
}

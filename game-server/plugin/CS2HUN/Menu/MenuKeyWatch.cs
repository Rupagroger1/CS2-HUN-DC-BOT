// Egy játékos I billentyűje a szerver szemével: mikor kérdezzük meg a beállítását, és mit jelent a válasz.
//
// Az I a játékos gépén átkapcsolja a cl_showloadout beállítást. Ha a válasz más, mint az előző, lenyomta. A beállítás a
// játékosé: ha a menüt végül nem az I-vel zárta (X, választás, pályaváltás), a szerver visszakapcsolja, és ez nem számít
// lenyomásnak.
namespace CS2HUN.Menu;

internal sealed class MenuKeyWatch
{
    // Sűrűbben nem kérdez, és amíg nincs válasz, legfeljebb ennyi idő után kérdez újra.
    public const long EveryMs = 100;
    public const long AnswerMs = 2000;
    // Ennyi idő alatt a visszakapcsolásnak látszania kell; ha nem, a mostani értékről indul tovább.
    public const long RestoreMs = 1500;

    private string? _value;
    private string? _own;
    private long _askedAt = long.MinValue / 2;
    private int _cookie;
    private bool _waiting;
    private long _restoreUntil;

    public bool Answered { get; private set; }

    public bool Due(long now) => now - _askedAt >= (_waiting ? AnswerMs : EveryMs);

    public void Asked(int cookie, long now)
    {
        _cookie = cookie;
        _askedAt = now;
        _waiting = true;
    }

    // Igaz, ha a játékos lenyomta az I-t.
    public bool Reply(int cookie, string value, long now)
    {
        // Elkésett vagy nem hozzá tartozó válasz.
        if (!_waiting || cookie != _cookie) return false;
        _waiting = false;
        Answered = true;
        var before = _value;
        if (_restoreUntil > 0)
        {
            if (value == _own) _restoreUntil = 0;
            else if (now < _restoreUntil) return false;
            else { _restoreUntil = 0; _own = value; }
            _value = value;
            return false;
        }
        _value = value;
        if (before == null) _own = value;
        return before != null && before != value;
    }

    // A menü bezárult, de a beállítás nem a játékos eredetije: ilyenkor kell a játékos gépén még egy átkapcsolás.
    public bool Restore(long now)
    {
        if (_value == null || _own == null || _value == _own || _restoreUntil > 0) return false;
        _restoreUntil = now + RestoreMs;
        return true;
    }

    // Pályaváltás vagy kilépés: a következő válasz lesz az új kiindulás.
    public void Reset()
    {
        (_value, _own, _waiting, _restoreUntil, _askedAt) = (null, null, false, 0, long.MinValue / 2);
    }
}

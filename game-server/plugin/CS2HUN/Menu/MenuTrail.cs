// Merre járt a menüben: a mostani hely, és hova visz a vissza gomb.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Menu;

internal sealed class MenuTrail
{
    // Ennél mélyebbre a menü nem ágazik; biztosíték, hogy egy nyitva hagyott menüben se gyűljön.
    private const int Deepest = 12;

    private readonly List<MenuPlace> _before = new();

    public MenuPlace Now { get; private set; }
    public bool HasBack => _before.Count > 0;

    public MenuTrail(MenuPlace start) => Now = start;

    // Új kiindulás (az oldalsáv és a szakaszok).
    public void Open(MenuPlace place)
    {
        _before.Clear();
        Now = Fresh(place);
    }

    // Egy szinttel beljebb.
    public void Go(MenuPlace place)
    {
        _before.Add(Now);
        if (_before.Count > Deepest) _before.RemoveAt(0);
        Now = Fresh(place);
    }

    // Vissza oda, ahol a lista is ugyanott áll.
    public void Back()
    {
        if (_before.Count == 0) return;
        Now = _before[^1];
        _before.RemoveAt(_before.Count - 1);
    }

    // Kilépés egy befejezett lépéssorból (ok, megerősítés): vissza az első olyan helyre, amelyik nem tartozik bele.
    public void Leave(params MenuPage[] pages)
    {
        while (pages.Contains(Now.Page) && HasBack) Back();
        if (pages.Contains(Now.Page)) Now = new MenuPlace(MenuPage.Home);
        _before.RemoveAll(place => pages.Contains(place.Page));
    }

    // A gombokhoz tartozó hely közös; a lapozás a sajátunk.
    private static MenuPlace Fresh(MenuPlace place) => new(place.Page, place.Item, place.Player);
}

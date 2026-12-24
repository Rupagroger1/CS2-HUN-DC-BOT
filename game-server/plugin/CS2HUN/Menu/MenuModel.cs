// Az új menü (I billentyű vagy !menu) szókincse: az oldalak, a gombok jelentése, és egy oldal tartalma.
//
// A menü egy nagy lap a képernyő bal szélén: balra a saját adatok és az oldalak listája, jobbra az oldal. Egy oldalt
// (MenuScreen) néhány kész darabból rakunk össze: fejléc (cím, szakaszok, lapozó, két gomb), adatlap (jelvény, ELO, út),
// toplista, csempék, sorok, tények, műveletgombok, súgó, megerősítés. Hogy ebből mi megy ki a kliensnek: MenuView.cs.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
using CS2HUN.Hud;

namespace CS2HUN.Menu;

internal enum MenuPage
{
    Home,
    Players,
    Profile,
    Guns,
    Skins,
    SkinList,
    Knives,
    Gloves,
    GloveList,
    Agents,
    Help,
    // /report (Reports.cs): kit, és miért.
    Report,
    ReportReason,
    // Az adminpanel: ezek csak annak nyílnak meg, akinek a szerveren adminjoga van (AdminRules.cs).
    AdminPlayers,
    AdminLeft,
    AdminBans,
    AdminMutes,
    AdminMaps,
    AdminLog,
    AdminPlayer,
    // Egy büntetés részletei.
    AdminPenalty,
    // Az ok és az időtartam választása, utána a megerősítés.
    AdminTerms,
    AdminConfirm,
}

// Hol jár a menüben. Item: melyik fegyver, kés vagy kesztyű listája, az ügynököknél az oldal (2 = T, 3 = CT), az adminnál a
// büntetés sorszáma; Player: kinek a lapja. Index: melyik lapon állt a lista (visszalépéskor ugyanott folytatja).
internal sealed record MenuPlace(MenuPage Page, int Item = 0, ulong Player = 0)
{
    // Lapszám helyett: az a lap, amelyiken a kiválasztott sor van.
    public const int AtChosen = -1;

    public int Index { get; set; } = AtChosen;

    public static bool IsAdmin(MenuPage page) => page >= MenuPage.AdminPlayers;
}

internal abstract record MenuAction
{
    // Az oldalsáv és a szakaszok: új kiindulás, a visszalépés elfelejtve. A Go egy szinttel beljebb visz.
    public sealed record Open(MenuPlace Place) : MenuAction;
    public sealed record Go(MenuPlace Place) : MenuAction;
    public sealed record Back : MenuAction;
    public sealed record Turn(int By) : MenuAction;
    public sealed record Close : MenuAction;
    // Játékosból néző, nézőből játékos.
    public sealed record Switch : MenuAction;

    // Egy kör be- vagy kikapcsolása (WeaponPrefs kulcsa).
    public sealed record Toggle(string Key) : MenuAction;
    public sealed record AllRounds : MenuAction;
    public sealed record PickSkin(int Defindex, int Paint, string Label) : MenuAction;
    // Kés: a gyári a SkinCatalog.DefaultKnife (akkor nincs skinlistája, Defindex 0).
    public sealed record PickKnife(string Weapon, int Defindex) : MenuAction;
    // Defindex 0: a gyári kesztyű.
    public sealed record PickGlove(int Defindex, int Paint) : MenuAction;
    // Team: 2 = T, 3 = CT; Model null: a gyári.
    public sealed record PickAgent(int Team, string? Model) : MenuAction;

    public sealed record Challenge(ulong Player) : MenuAction;
    public sealed record Answer(bool Accept) : MenuAction;
    public sealed record Reported(ulong Player) : MenuAction;
    public sealed record Reason(string Id) : MenuAction;

    // Adminművelet. Mindegyiket a szerver a kattintás pillanatában újra ellenőrzi (AdminDesk.cs); a gomb megléte nem jog.
    public sealed record Deed(AdminDeed Kind) : MenuAction;
    public sealed record DeedReason(string Id) : MenuAction;
    public sealed record DeedMinutes(int Minutes) : MenuAction;
    public sealed record DeedReview : MenuAction;
    public sealed record DeedDo : MenuAction;
    public sealed record DeedMap(string Map) : MenuAction;
}

internal enum MenuTone
{
    Plain,
    // A fő lehetőség az oldalon.
    Main,
    // Büntet vagy megszakít valamit.
    Danger,
}

internal sealed record MenuButton(string Text, MenuAction Action, MenuTone Tone = MenuTone.Plain);

// Egy szakasz a fejlécben (pl. Fegyver, Kés, Kesztyű).
internal sealed record MenuSegment(string Text, bool Active, MenuAction Action);

// On: kapcsoló be vagy ki; null: nem kapcsoló, hanem továbbvisz.
internal sealed record MenuTile(string Icon, string Text, bool? On, MenuAction Action);

// Icon: a sor elején álló jelvény vagy ikon osztálya; Tone: a név színe (tone-owner, tone-admin, tone-vip). Action null: csak olvasni való.
internal sealed record MenuRow(string Text, string Side, bool On, MenuAction? Action, string? Icon = null, string? Tone = null);

// Egy játékos adatlapja. A saját lapon az út látszik a következő rangig; másén (Other) az egymás elleni mérleg, a megnyitó
// szemszögéből.
internal sealed record MenuHero(string Badge, string Rank, string Elo, string Place, string Next, HudRoad? Road = null, bool Other = false, string Vs = "", string VsLabel = "");

internal sealed record MenuTop(string Place, string Icon, string Name, string Elo, bool Mine);

internal sealed record MenuAct(string Icon, string Text, MenuAction Action, MenuTone Tone = MenuTone.Plain);

internal sealed record MenuConfirm(string Icon, string Title, string Line, string More, MenuButton Yes, MenuButton No);

// Egy oldal tartalma. Csak az jelenik meg, ami nem null.
internal sealed record MenuScreen(MenuPage Page, string Title = "", string Sub = "")
{
    // Válasz arra, amit épp tett: a fejléc fölött, pár másodpercig.
    public string? Notice { get; init; }
    public IReadOnlyList<MenuSegment>? Segments { get; init; }
    public MenuButton? Main { get; init; }
    public MenuButton? Second { get; init; }
    public MenuHero? Hero { get; init; }
    public IReadOnlyList<MenuTop>? Top { get; init; }
    // Soronként egy fajta.
    public IReadOnlyList<IReadOnlyList<MenuTile>>? Tiles { get; init; }
    public IReadOnlyList<MenuRow>? Rows { get; init; }
    // Két külön lista egymás mellett (lapozás nélkül): a Rows a bal, ez a jobb hasáb.
    public IReadOnlyList<MenuRow>? RowsRight { get; init; }
    // Mit írjon a lista helyére, ha üres.
    public string Empty { get; init; } = "";
    public IReadOnlyList<(string Label, string Value)>? Facts { get; init; }
    public IReadOnlyList<MenuAct>? Acts { get; init; }
    public IReadOnlyList<(string Command, string Text)>? Help { get; init; }
    public MenuConfirm? Confirm { get; init; }
}

// Az oldalsáv. Admin: látszik-e az adminpanel; Others: hányan vannak még fent; Invited: kihívás vár válaszra; Key: működik-e
// nála az I billentyű (a bezárás gombján ez látszik).
internal sealed record MenuSide(string Name, string Line, string Badge, bool Watching, bool Admin, int Others, bool Invited, bool Key);

internal sealed record MenuShown(HudPart Part, IReadOnlyDictionary<string, MenuAction> Clicks, int Index, int Pages);

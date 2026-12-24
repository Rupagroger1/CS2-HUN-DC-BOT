// Az új középső panelek (HUD) állapota: melyik játékosnál mi van kint, és mit kell ehhez elküldeni.
//
// A CS2 saját panelje (custom_hud_layout, a Workshop-csomagból: workshop/cs2hun_vote/…/cs2hun_hud.xml) nem képernyőképet
// kap, mint a régi középső doboz, hanem változásokat: egy felirat szövege (a felirat neve a változó neve is) és egy elem
// osztálya (be/ki). A régi dobozt minden képkockán újra kellett küldeni; itt csak az megy ki, ami változott.
//
// Az állapot a játékos helyéhez (slot) kötődik, nem a játékoshoz: aki egy kilépő helyére ül, az ő paneljeit örökli. Ezért a
// HudSlot a helyé (nem a játékosé), és a belépőnél minden ismert elemet újraküldünk (Forget, Everything), a kikapcsoltakat is.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Hud;

// Egy küldendő változás: osztály (Class: Name be vagy ki) vagy szöveg (Text: a Panel felirata).
internal readonly record struct HudOp(string Panel, string? Class, bool On, string? Text)
{
    public static HudOp ForClass(string panel, string name, bool on) => new(panel, name, on, null);
    public static HudOp ForText(string label, string text) => new(label, null, false, text);
}

// Egy panel tartalma: a feliratai és az osztályai. Ami nincs benne, az a panel előző tartalmából kikapcsol.
internal sealed class HudPart
{
    // Ennél hosszabb szöveg egyik feliratba sem fér.
    public const int MaxText = 96;

    public Dictionary<string, string> Texts { get; } = new();
    public HashSet<(string Panel, string Class)> Classes { get; } = new();

    public HudPart Say(string label, string? text)
    {
        Texts[label] = Clean(text);
        return this;
    }

    public HudPart With(string panel, string name, bool on = true)
    {
        if (on) Classes.Add((panel, name));
        return this;
    }

    // Vezérlőkarakter és sortörés nélkül, legfeljebb MaxText betű.
    public static string Clean(string? text)
    {
        var clean = new string((text ?? "").Where(c => !char.IsControl(c)).ToArray()).Trim();
        return clean.Length <= MaxText ? clean : clean[..(MaxText - 1)].TrimEnd() + "…";
    }
}

// Egy játékos helyének panelei: mi ment ki eddig, és ehhez képest mi változik.
internal sealed class HudSlot
{
    private readonly Dictionary<(string Panel, string Class), bool> _classes = new();
    private readonly Dictionary<string, string> _texts = new();
    // A panel (HudIds.Sections) legutóbbi tartalmának osztályai: a következő tartalom ezekből kapcsolja ki, ami már nem kell.
    private readonly Dictionary<string, HashSet<(string Panel, string Class)>> _content = new();
    private readonly HashSet<string> _shown = new();

    public bool IsShown(string section) => _shown.Contains(section);

    // A panel új tartalommal: előbb a tartalom, a végén a megjelenés. visible hamis: most takarva van (pl. nyitott menü),
    // csak a tartalma cserélődik; később a Reveal hozza elő.
    public List<HudOp> Show(string section, HudPart part, bool visible = true)
    {
        var ops = new List<HudOp>();
        foreach (var (label, text) in part.Texts) SetText(ops, label, text);
        if (_content.TryGetValue(section, out var old))
        {
            foreach (var (panel, name) in old.Where(c => !part.Classes.Contains(c))) SetClass(ops, panel, name, false);
        }
        foreach (var (panel, name) in part.Classes) SetClass(ops, panel, name, true);
        _content[section] = part.Classes.ToHashSet();
        ops.AddRange(visible ? Reveal(section) : Hide(section));
        return ops;
    }

    // A panel a mostani tartalmával újra megjelenik.
    public List<HudOp> Reveal(string section)
    {
        var ops = new List<HudOp>();
        _shown.Add(section);
        SetClass(ops, section, HudIds.Shown, true);
        return ops;
    }

    // Csak a megjelenés kapcsol ki: a tartalom a helyén marad, így a panel a szövegével együtt halványul el.
    public List<HudOp> Hide(string section)
    {
        var ops = new List<HudOp>();
        _shown.Remove(section);
        SetClass(ops, section, HudIds.Shown, false);
        return ops;
    }

    // Más játékos ült ide: minden panel eltűnik (az előző játékosé ne maradjon kint).
    public void Forget()
    {
        _shown.Clear();
        foreach (var section in HudIds.Sections) _classes[(section, HudIds.Shown)] = false;
    }

    // Minden, amit valaha küldtünk, a mostani értékével (belépés és születés után, vagy ha a panel újra létrejött).
    public List<HudOp> Everything()
    {
        foreach (var section in HudIds.Sections) _classes.TryAdd((section, HudIds.Shown), false);
        var ops = _texts.Select(t => HudOp.ForText(t.Key, t.Value)).ToList();
        ops.AddRange(_classes.OrderBy(c => c.Value).ThenBy(c => c.Key.Class == HudIds.Shown)
            .Select(c => HudOp.ForClass(c.Key.Panel, c.Key.Class, c.Value)));
        return ops;
    }

    private void SetClass(List<HudOp> ops, string panel, string name, bool on)
    {
        if (_classes.TryGetValue((panel, name), out var now) && now == on) return;
        _classes[(panel, name)] = on;
        ops.Add(HudOp.ForClass(panel, name, on));
    }

    private void SetText(List<HudOp> ops, string label, string text)
    {
        if (_texts.TryGetValue(label, out var now) && now == text) return;
        _texts[label] = text;
        ops.Add(HudOp.ForText(label, text));
    }
}

// Egy közös (mindenkinek egyszerre kimenő) tábla állapota: mi ment már ki, és ehhez képest mi változott (a pályaszavazás).
internal sealed class HudShared
{
    private readonly Dictionary<string, string> _texts = new();
    private readonly Dictionary<(string Panel, string Class), bool> _classes = new();

    // Ami az új tartalomban nincs benne, az kikapcsol; előbb a szöveg, utána a kikapcsolás, a végén a bekapcsolás.
    public List<HudOp> Update(HudPart part)
    {
        var ops = new List<HudOp>();
        foreach (var (label, value) in part.Texts)
        {
            if (_texts.TryGetValue(label, out var now) && now == value) continue;
            _texts[label] = value;
            ops.Add(HudOp.ForText(label, value));
        }
        foreach (var key in _classes.Where(c => c.Value && !part.Classes.Contains(c.Key)).Select(c => c.Key).ToList())
        {
            _classes[key] = false;
            ops.Add(HudOp.ForClass(key.Panel, key.Class, false));
        }
        foreach (var key in part.Classes)
        {
            if (_classes.TryGetValue(key, out var on) && on) continue;
            _classes[key] = true;
            ops.Add(HudOp.ForClass(key.Panel, key.Class, true));
        }
        return ops;
    }

    // Az új entitásnak: minden, ami most érvényes. all: a kikapcsoltak is (a játékos helyén egy korábbi játékosé maradhatott).
    public List<HudOp> Everything(bool all = false) =>
        _texts.Select(t => HudOp.ForText(t.Key, t.Value))
            .Concat(_classes.Where(c => all || c.Value).OrderBy(c => c.Value).Select(c => HudOp.ForClass(c.Key.Panel, c.Key.Class, c.Value))).ToList();
}

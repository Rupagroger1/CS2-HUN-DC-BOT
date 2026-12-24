// A saját játékoslista (TAB) tartalma: a sorokból (TabRows.cs) és a játékosok adataiból a feliratok és az osztályok.
//
// Mindenki ugyanazt a táblát látja: a tartalom egyszer megy ki, mindenkinek (a belépő is megkapja). Játékosonként csak két
// dolog más: látja-e egyáltalán (on), és melyik a saját lapja (mine).
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test); a képek is ebből
// készülnek (--tab-scenes, scripts/hud/preview.js --panel cs2hun_tab).
using System.Globalization;
using CS2HUN.Arena;
using CS2HUN.Hud;

namespace CS2HUN.Tab;

// Tier: a rang (0 = Silver I … 17 = Global Elite), null: még nincs. Place: a helyezése a szezon ranglistáján.
internal sealed record TabPlayer(ulong Id, string Name, PlayerRole Role, int? Tier, int? Elo, int? Place, int Kills, int Deaths,
    int Streak, int Ping, bool Bot, bool Shadow = false);

// MinutesLeft: a pályából hátralévő idő (null: nem látszik). Players: a szerveren lévő emberek; Listed: mindenki, akit a
// gyári lista is mutat (a botok és a nézők is): a tábla ekkora gyári listát takar el.
internal sealed record TabScene(IReadOnlyList<TabRow> Rows, IReadOnlyList<TabRest> Rest, IReadOnlyDictionary<ulong, TabPlayer> Known, int Players,
    int Listed, int? MinutesLeft);

// Cells: kinek melyik a saját lapja, és melyik az arénája sora (a várakozónak nincs).
internal sealed record TabContent(HudPart Part, IReadOnlyDictionary<ulong, (string Cell, string? Arena)> Cells, int Size);

internal static class TabView
{
    // Ennyi sor mindig látszik: kevés játékosnál a szabad arénák üres kerettel.
    public const int MinRows = 4;
    // Ettől a győzelmi sorozattól ég a láng a név mellett.
    public const int StreakFrom = 3;
    // Ettől a pingtől jelzi a név mellett, hogy gyenge a kapcsolata.
    public const int WeakPing = 120;
    private const int ChipsPerLine = 4;

    // A tábla méretei (cs2hun_tab.css, d1–d3): fejléc, egy sor, a várakozók egy sora, és ameddig a tábla legfeljebb nőhet.
    // MaxListed: ennyi embernél a legkisebb magassága még biztosan eltakarja alatta a gyári listát. NameEm: ennyi hely van a
    // névnek a betűméretében mérve, ha nincs mellette jel; MarkEm: a jelek helye ugyanígy.
    internal readonly record struct Size(int Head, int Row, int ChipLine, int Bottom, int MaxHeight, int MaxListed, float NameEm, float MarkEm);
    internal static readonly Size[] Sizes =
    {
        new(110, 100, 58, 34, 860, 14, 9.1f, 1.35f),
        new(110, 80, 58, 34, 980, 20, 10.3f, 1.45f),
        new(96, 57, 45, 26, 1080, int.MaxValue, 12.8f, 1.65f),
    };
    // Ettől a létszámtól a gyári lista a képernyő tetejétől az aljáig ér: a tábla is. Eddig pedig kicsi: a tábla is lehet az.
    private const int TallFrom = 27;
    private const int FewUpTo = 8;
    // A várakozók csempéjén a névnek jutó hely (22 képpontos betűvel).
    private const float ChipNameEm = 8.1f;
    private const float ChipMarkEm = 1.1f;

    public static int HeightOf(Size size, int rows, int chips) =>
        size.Head + rows * size.Row + (chips + ChipsPerLine - 1) / ChipsPerLine * size.ChipLine + size.Bottom;

    // A legnagyobb méret, amelyben minden elfér, és amely a gyári listát is eltakarja (1–3).
    public static int SizeFor(int rows, int chips, int listed)
    {
        for (var i = 0; i < Sizes.Length; i++)
        {
            if (listed <= Sizes[i].MaxListed && HeightOf(Sizes[i], rows, chips) <= Sizes[i].MaxHeight) return i + 1;
        }
        return Sizes.Length;
    }

    public static TabContent Compose(HudText text, TabScene scene)
    {
        var part = new HudPart();
        var cells = new Dictionary<ulong, (string, string?)>();
        var bySlot = scene.Rows.ToDictionary(r => r.Slot);
        var rows = Math.Clamp(Math.Max(MinRows, bySlot.Keys.DefaultIfEmpty(0).Max()), MinRows, TabIds.Arenas);
        var chips = Math.Min(scene.Rest.Count, TabIds.Waiting);
        var size = SizeFor(rows, chips, scene.Listed);
        part.With(TabIds.Root, $"d{size}").With(TabIds.Root, "tall", scene.Listed >= TallFrom)
            .With(TabIds.Root, "few", scene.Listed <= FewUpTo && size == 1);

        part.Say("title", text("cs2hun.tab_title"));
        part.Say("col_kd", text("cs2hun.tab_kd")).Say("col_elo", text("cs2hun.tab_elo"));
        part.With("legend", TabIds.Shown, scene.Rows.Count > 0);
        part.Say("players", Number(scene.Players)).Say("players_unit", text("cs2hun.tab_players")).With("players_box", TabIds.Shown);
        part.With("time_box", TabIds.Shown, scene.MinutesLeft != null);
        if (scene.MinutesLeft is int minutes) part.Say("time", Number(Math.Max(1, minutes))).Say("time_unit", text("cs2hun.tab_minutes"));
        part.Say("ping_unit", text("cs2hun.tab_ping")).With("ping_box", TabIds.Shown);

        for (var slot = 1; slot <= rows; slot++)
        {
            var arena = TabIds.Arena(slot);
            part.With(arena, TabIds.Shown).Say($"{arena}_num", Number(slot));
            var row = bySlot.GetValueOrDefault(slot);
            part.With(arena, "free", row == null);
            Side(row?.Left, left: true);
            Side(row?.Right, left: false);

            void Side(ulong? id, bool left)
            {
                var cell = TabIds.Side(slot, left);
                if (id is not ulong known || !scene.Known.TryGetValue(known, out var player))
                {
                    part.With(cell, "empty");
                    return;
                }
                cells[known] = (cell, arena);
                Card(text, part, cell, player, Sizes[size - 1]);
                if (row!.Winner is ulong winner) part.With(cell, winner == known ? "winner" : "loser");
            }
        }

        part.With("waiting", TabIds.Shown, chips > 0);
        for (var i = 0; i < chips; i++)
        {
            var rest = scene.Rest[i];
            if (!scene.Known.TryGetValue(rest.Id, out var player)) continue;
            var chip = TabIds.Chip(i + 1);
            var role = TabIds.RoleClass(player.Role);
            var name = TabText.Fit(player.Name, ChipNameEm - (role != null ? ChipMarkEm : 0) - (rest.Away ? ChipMarkEm : 0));
            cells[rest.Id] = (chip, null);
            part.With(chip, TabIds.Shown).With(chip, "resting", rest.Away).With($"{chip}_away", TabIds.Shown, rest.Away)
                .With($"{chip}_away", "watching", rest is { Away: true, Paused: false })
                .With($"{chip}_rank", TabIds.RankClass(player)).Say($"{chip}_name", name).Say($"{chip}_elo", EloOf(player));
            if (role != null) part.With(chip, role).With($"{chip}_role", role);
        }
        return new TabContent(part, cells, size);
    }

    private static void Card(HudText text, HudPart part, string cell, TabPlayer player, Size size)
    {
        var role = TabIds.RoleClass(player.Role);
        var streak = player.Streak >= StreakFrom ? Number(player.Streak) : "";
        var weak = !player.Bot && player.Ping >= WeakPing;
        // A név annyi helyet kap, amennyit a mellette lévő jelek hagynak.
        var room = size.NameEm - (role != null ? size.MarkEm : 0) - (weak ? size.MarkEm : 0)
            - (streak.Length > 0 ? size.MarkEm + 0.45f * streak.Length + 0.25f : 0);
        part.With($"{cell}_rank", TabIds.RankClass(player)).Say($"{cell}_name", TabText.Fit(player.Name, room)).Say($"{cell}_elo", EloOf(player))
            .Say($"{cell}_kd", $"{Number(player.Kills)}–{Number(player.Deaths)}")
            .With(cell, "bot", player.Bot);
        if (role != null) part.With(cell, role).With($"{cell}_role", role);
        part.Say($"{cell}_sub", player.Bot ? text(player.Shadow ? "cs2hun.tab_shadow" : "cs2hun.tab_bot")
            : player.Tier is int tier ? RankUpBanner.NameOf(tier) : text("cs2hun.tab_new"));
        if (TabIds.Family(player) is { } family) part.With($"{cell}_sub", family);
        // A szezon ranglistájának első három helyezettje érmet visel.
        if (player.Place is int place and >= 1 and <= 3) part.With($"{cell}_medal", $"m-{Number(place)}").Say($"{cell}_place", Number(place));
        if (streak.Length > 0) part.With($"{cell}_fire", TabIds.Shown).Say($"{cell}_streak", streak);
        part.With($"{cell}_net", TabIds.Shown, weak);
    }

    private static string EloOf(TabPlayer player) => !player.Bot && player.Elo is int elo ? Number(elo) : "";

    private static string Number(int value) => value.ToString(CultureInfo.InvariantCulture);
}

// A hosszú név levágása a helyéhez. A kliens is levágná, de a jelek (láng, korona) így biztosan a név mellett maradnak.
internal static class TabText
{
    // A betű becsült szélessége a betűmérethez képest (félkövér, keskeny betűtípus, bőven számolva).
    private static float WidthOf(char c) => c switch
    {
        'i' or 'l' or 'j' or 'í' or 'I' or 'Í' or '.' or ',' or ':' or ';' or '!' or '|' or '\'' or '`' or ' ' => 0.3f,
        't' or 'f' or 'r' or '(' or ')' or '[' or ']' or '-' or '1' => 0.42f,
        'm' or 'w' or 'M' or 'W' or '@' or '%' or '…' => 0.92f,
        >= 'a' and <= 'z' or 'á' or 'é' or 'ó' or 'ö' or 'ő' or 'ú' or 'ü' or 'ű' => 0.55f,
        >= '0' and <= '9' or '_' => 0.58f,
        >= '\u1100' => 1.1f,
        _ => 0.66f,
    };

    public static float Width(string text) => text.Sum(WidthOf);

    public static string Fit(string? name, float em)
    {
        var clean = HudPart.Clean(name);
        if (Width(clean) <= em) return clean;
        var width = WidthOf('…');
        var length = 0;
        while (length < clean.Length && width + WidthOf(clean[length]) <= em) width += WidthOf(clean[length++]);
        // Fél jelet (pl. egy emoji első felét) nem hagyunk ott.
        if (length > 0 && char.IsHighSurrogate(clean[length - 1])) length--;
        return clean[..Math.Max(1, length)].TrimEnd() + "…";
    }
}

// Mi ment már ki, és ehhez képest mi változott. Egy példány a közös táblának, és játékosonként egy a sajátjának.
internal sealed class TabState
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

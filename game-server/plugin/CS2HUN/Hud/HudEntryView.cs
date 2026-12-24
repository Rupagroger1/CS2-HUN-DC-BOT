// A belépési választó tartalma: két lehetőség, alattuk egy-egy élő sor (hányan várnak, hány párbaj megy most).
//
// A panel a párbaj kártyájának nagy testvére (cs2hun_hud.xml, entry): a vágás két oldala a két lehetőség, középen a logó.
// Bal, zöld: játék; jobb, sötét: nézés. Mindkét fél egyetlen nagy gomb.
// Amíg a szerver Workshop-csomagja régebbi, ugyanez a menü helyén jelenik meg, a menü fülei nélkül, két soros gombbal (Plain).
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Hud;

internal enum EntryPick
{
    Play,
    Watch,
}

// Waiting: hány ember vár ellenfélre; FreeArenas: hány aréna szabad; Duels: hány párbaj megy.
internal sealed record HudEntryScene(int Waiting, int FreeArenas, int Duels);

internal sealed record HudEntry(string Section, HudPart Part, IReadOnlyDictionary<string, EntryPick> Clicks);

internal static class HudEntryView
{
    // Ezekből tudjuk, hogy a csomagban már benne van a saját panelje (a többi fájlt a HudIds.Compiled nézi).
    public static readonly string[] Compiled = new[] { "entry_play", "entry_watch", "entry_hover_l", "entry_hover_r", "entry_hex", "sign_watch", "icon_watch" }
        .Select(image => $"panorama/images/custom_game/cs2hun/{image}.vsvg_c").ToArray();

    // Sor csak akkor van, ha minden aréna foglalt; különben pár másodpercen belül jön az ellenfél (páratlan létszámnál a bot).
    public static string PlaySub(HudText text, HudEntryScene scene) =>
        scene.FreeArenas > 0 || scene.Waiting == 0 ? text("cs2hun.hud_entry_play_now") : text("cs2hun.hud_entry_play_queue", scene.Waiting);

    public static string WatchSub(HudText text, HudEntryScene scene) =>
        scene.Duels == 0 ? text("cs2hun.hud_entry_watch_none") : text("cs2hun.hud_entry_watch_duels", scene.Duels);

    public static HudEntry Compose(HudText text, HudEntryScene scene, bool own) => own ? Own(text, scene) : Plain(text, scene);

    private static HudEntry Own(HudText text, HudEntryScene scene) => new(HudIds.Entry,
        new HudPart().Say("entry_play_t", text("cs2hun.hud_entry_play")).Say("entry_play_s", PlaySub(text, scene))
            .Say("entry_watch_t", text("cs2hun.hud_entry_watch")).Say("entry_watch_s", WatchSub(text, scene)),
        new Dictionary<string, EntryPick> { ["entry_play"] = EntryPick.Play, ["entry_watch"] = EntryPick.Watch });

    // A lista két hasábjának első sora (row_1, row_7) egymás mellett van.
    private static HudEntry Plain(HudText text, HudEntryScene scene)
    {
        var part = new HudPart().Say("page_title", text("cs2hun.hud_entry_title")).With("page_title", HudIds.Shown).Say("page_sub", "");
        // A menü füleire itt nincs szükség: a „button” osztály a „shown” nélkül elrejti őket.
        foreach (var tab in new[] { "guns", "skins", "duel", "me", "help", "pause", "close" }) part.With($"nav_{tab}", "button");
        part.With("rows", HudIds.Shown).Say("rows_empty", "");
        var watchRow = HudIds.Rows / 2 + 1;
        Row(1, "i-duel", text("cs2hun.hud_entry_play"), PlaySub(text, scene), on: true);
        Row(watchRow, "i-search", text("cs2hun.hud_entry_watch"), WatchSub(text, scene), on: false);
        return new HudEntry(HudIds.Menu, part, new Dictionary<string, EntryPick> { ["row_1"] = EntryPick.Play, [$"row_{watchRow}"] = EntryPick.Watch });

        void Row(int n, string icon, string title, string side, bool on) =>
            part.With($"row_{n}", HudIds.Shown).With($"row_{n}", "on", on).With($"row_{n}_i", HudIds.Shown).With($"row_{n}_i", icon).Say($"row_{n}_t", title).Say($"row_{n}_s", side);
    }
}

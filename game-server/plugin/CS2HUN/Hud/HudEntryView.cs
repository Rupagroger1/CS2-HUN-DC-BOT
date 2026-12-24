// A belépési választó tartalma: két lehetőség, alattuk egy-egy élő sor (hányan várnak, hány párbaj megy most).
//
// A panel a párbaj kártyájának nagy testvére (cs2hun_hud.xml, entry): a vágás két oldala a két lehetőség, középen a logó.
// Bal, zöld: játék; jobb, sötét: nézés. Mindkét fél egyetlen nagy gomb.
// Ha a szerver Workshop-csomagjában nincs benne, a chat írja ki ugyanezt a két lehetőséget (Arena/EntryFlow.cs).
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Hud;

internal enum EntryPick
{
    Play,
    Watch,
}

// Waiting: hány ember vár ellenfélre; FreeArenas: hány aréna szabad; Duels: hány párbaj megy.
internal sealed record HudEntryScene(int Waiting, int FreeArenas, int Duels);

internal sealed record HudEntry(HudPart Part, IReadOnlyDictionary<string, EntryPick> Clicks);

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

    public static HudEntry Compose(HudText text, HudEntryScene scene) => new(
        new HudPart().Say("entry_play_t", text("cs2hun.hud_entry_play")).Say("entry_play_s", PlaySub(text, scene))
            .Say("entry_watch_t", text("cs2hun.hud_entry_watch")).Say("entry_watch_s", WatchSub(text, scene)),
        new Dictionary<string, EntryPick> { ["entry_play"] = EntryPick.Play, ["entry_watch"] = EntryPick.Watch });
}

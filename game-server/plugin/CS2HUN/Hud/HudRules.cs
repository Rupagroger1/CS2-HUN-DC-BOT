// Az új középső panelek (HUD) módja: ki látja. A CounterStrikeSharp-tól független (scripts/arena-core-test).
namespace CS2HUN.Hud;

internal enum HudMode
{
    // Senki: mindenkinek a régi középső doboz.
    Off,
    // Csak a root admin (kipróbálás), mindenki másnak a régi.
    Trial,
    On,
}

internal static class HudRules
{
    public static bool Shows(HudMode mode, Func<bool> root) => mode == HudMode.On || (mode == HudMode.Trial && root());

    public static string NameOf(HudMode mode) => mode switch { HudMode.Off => "ki", HudMode.On => "be", _ => "proba" };

    // „be”, „ki”, „proba” (és a megszokott változataik); ismeretlen szó: null.
    public static HudMode? Parse(string? word) => (word ?? "").Trim().ToLowerInvariant() switch
    {
        "be" or "on" or "1" or "mindenki" => HudMode.On,
        "ki" or "off" or "0" => HudMode.Off,
        "proba" or "próba" or "test" => HudMode.Trial,
        _ => null,
    };
}

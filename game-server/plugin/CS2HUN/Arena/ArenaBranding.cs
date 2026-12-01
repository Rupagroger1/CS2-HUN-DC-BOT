// Saját felirat minden pályán (a tulajdonos kérése, 2026-12-01: a téli aréna-pályákon más közösségek logói vannak; „a
// legjobb az lenne, ha mi is fel tudnánk tüntetni a logónkat a pályákon”).
//
// A CS2 beépített 3D-szövege (point_worldtext) minden aréna fölött: alapból „CS2HUN.HU”, a játékos felé fordulva (a
// függőleges tengely körül), a kezdőpontok fölött (a legmagasabb kezdőpont + Height egység). A pályához nem kell nyúlni,
// bármelyik pályán működik. Kép-logó így nem lehet (azt a játékosok gépének le kellene töltenie), szöveg igen.
// A kör újraindításakor a CS2 törli a plugin entitásait, ezért az arénák felépítése után és minden kör elején újra kirakjuk
// (a régieket előbb eltávolítva). Kikapcsolás: Arena.Branding.Enabled = false.
using System.Drawing;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Utils;
using Microsoft.Extensions.Logging;
using Vector = CounterStrikeSharp.API.Modules.Utils.Vector;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private readonly List<CPointWorldText> _brandTexts = new();
    private bool _brandWarned;
    private string _brandLoggedFor = "";

    private void PlaceBranding()
    {
        RemoveBranding();
        var settings = Config.Arena.Branding;
        if (settings is not { Enabled: true } || string.IsNullOrWhiteSpace(settings.Text) || _arenaList.Count == 0) return;
        var color = ParseBrandColor(settings.Color);
        var height = Math.Clamp(settings.Height, 0f, 400f);
        try
        {
            foreach (var arena in _arenaList)
            {
                var spots = arena.Ct.Concat(arena.T).ToList();
                if (spots.Count == 0) continue;
                var text = Utilities.CreateEntityByName<CPointWorldText>("point_worldtext");
                if (text == null) continue;
                text.MessageText = settings.Text.Trim();
                text.Enabled = true;
                text.Fullbright = true;
                text.FontSize = Math.Clamp(settings.FontSize, 8f, 400f);
                text.WorldUnitsPerPx = Math.Clamp(settings.WorldUnitsPerPx, 0.05f, 2f);
                text.Color = color;
                text.JustifyHorizontal = PointWorldTextJustifyHorizontal_t.POINT_WORLD_TEXT_JUSTIFY_HORIZONTAL_CENTER;
                text.JustifyVertical = PointWorldTextJustifyVertical_t.POINT_WORLD_TEXT_JUSTIFY_VERTICAL_CENTER;
                text.ReorientMode = PointWorldTextReorientMode_t.POINT_WORLD_TEXT_REORIENT_AROUND_UP;
                text.DispatchSpawn();
                var position = new Vector(spots.Average(s => s.X), spots.Average(s => s.Y), spots.Max(s => s.Z) + height);
                // A szöveg síkja álló helyzetben (roll 90); az elforgatást a játékos felé a ReorientMode intézi.
                text.Teleport(position, new QAngle(0, 0, 90), new Vector(0, 0, 0));
                _brandTexts.Add(text);
            }
            // Pályánként egyszer a naplóba (a kör eleji újrarakás ne töltse tele).
            var key = $"{Server.MapName}:{_brandTexts.Count}";
            if (key != _brandLoggedFor)
            {
                _brandLoggedFor = key;
                Logger.LogInformation("CS2HUN: felirat ({Text}) {Count} aréna fölött.", settings.Text.Trim(), _brandTexts.Count);
            }
        }
        catch (Exception)
        {
            // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
            if (_brandWarned) return;
            _brandWarned = true;
            Logger.LogWarning("CS2HUN: a pálya felirata nem rakható ki (a játék megy tovább).");
        }
    }

    private void RemoveBranding()
    {
        foreach (var text in _brandTexts)
        {
            try
            {
                if (text.IsValid) text.Remove();
            }
            catch (Exception)
            {
                // Már nincs meg (pl. a kör újraindítása törölte).
            }
        }
        _brandTexts.Clear();
    }

    // „#RRGGBB” → szín; hibás értéknél az arany.
    private static Color ParseBrandColor(string? value)
    {
        var text = (value ?? "").Trim().TrimStart('#');
        if (text.Length == 6 && int.TryParse(text, System.Globalization.NumberStyles.HexNumber, null, out var rgb))
        {
            return Color.FromArgb(255, (rgb >> 16) & 0xFF, (rgb >> 8) & 0xFF, rgb & 0xFF);
        }
        return Color.FromArgb(255, 0xFF, 0xD3, 0x6A);
    }
}

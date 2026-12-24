// A neon CS2HUN.HU tábla (a tulajdonos választása, 2026-12-10: „3 · Neon”): a falfelirat helyén egy saját fényű modell
// (Arena.Branding.Model, a Workshop-csomagból: game-server/workshop/cs2hun_vote/models/cs2hun/neon_sign.vmdl). A helyét
// ugyanaz a falkereső adja, mint a szövegnek (BrandGeometry.cs), a tábla méretével (ModelWidth × ModelHeight).
//
// Csak akkor kerül ki, ha
//   - a modell a pálya betöltésekor elő lett töltve (OnServerPrecacheResources; ha a plugin a pálya után indult, csak a
//     következő pályától), és
//   - a szerver letöltött Workshop-csomagjai közül valamelyikben tényleg benne van (AddonVpk.cs).
// Különben a régi felirat marad (és a napló megírja, miért): a játékos sose lásson „ERROR” modellt.
using System.Drawing;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;
using Vector = CounterStrikeSharp.API.Modules.Utils.Vector;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private readonly List<CDynamicProp> _brandProps = new();
    private bool _brandModelPrecached;
    private string _brandModelCheckedFor = "";
    private bool _brandModelOk;
    // A Workshop-csomagok jegyzékéből: fájl → (méret, módosítás ideje, benne van-e); a változatlan csomagot nem olvassa újra.
    private readonly Dictionary<string, (long Size, DateTime Changed, bool Has)> _brandAddonCache = new();

    private void LoadBrandModel()
    {
        RegisterListener<Listeners.OnServerPrecacheResources>(manifest =>
        {
            var model = BrandModelPath();
            if (model.Length == 0) return;
            manifest.AddResource(model);
            _brandModelPrecached = true;
        });
        // Az előtöltés pályánként: a régi pálya végén törölve, a következő pálya betöltése előtt újra.
        RegisterListener<Listeners.OnMapEnd>(() => _brandModelPrecached = false);
        ScheduleBrandFlicker();
    }

    // A neonvillanás: a tábla színét (m_clrRender, a modell színszorzója) állítja pár lépésben, mint egy akadozó neoncső,
    // majd vissza fehérre. Villanásonként 6 apró változás táblánként (a játékos csak a saját arénájáét látja): a
    // szervernek és a hálózatnak elhanyagolható. A lépések: (ezredmásodperc a villanás kezdetétől, fényerő 0–255).
    private static readonly (int Ms, int Level)[] BrandFlickerSteps = [(0, 30), (50, 255), (120, 20), (200, 200), (260, 40), (380, 255)];

    private void ScheduleBrandFlicker()
    {
        var seconds = Config.Arena.Branding.ModelFlickerSeconds;
        var wait = seconds > 0 ? Math.Max(3f, seconds * (0.7f + 0.6f * Random.Shared.NextSingle())) : 30f;
        After(wait, () =>
        {
            if (Config.Arena.Branding.ModelFlickerSeconds > 0 && _brandProps.Count > 0)
            {
                foreach (var (ms, level) in BrandFlickerSteps)
                    After(ms / 1000f, () => SetBrandBrightness(level));
            }
            ScheduleBrandFlicker();
        });
    }

    private void SetBrandBrightness(int level)
    {
        foreach (var prop in _brandProps)
        {
            try
            {
                if (!prop.IsValid) continue;
                prop.Render = Color.FromArgb(255, level, level, level);
                Utilities.SetStateChanged(prop, "CBaseModelEntity", "m_clrRender");
            }
            catch (Exception)
            {
                // Közben törölték (pályaváltás, a tábla újrarakása).
            }
        }
    }

    private string BrandModelPath() => (Config.Arena.Branding?.Model ?? "").Trim().Replace('\\', '/');

    // Kirakható-e most a modell (pályánként egyszer nézi meg, és egyszer írja a naplóba).
    private bool BrandModelReady(string model)
    {
        var key = $"{Server.MapName}|{model}|{_brandModelPrecached}";
        if (key == _brandModelCheckedFor) return _brandModelOk;
        _brandModelCheckedFor = key;
        string why;
        if (!model.StartsWith("models/", StringComparison.OrdinalIgnoreCase) || !model.EndsWith(".vmdl", StringComparison.OrdinalIgnoreCase))
        {
            why = "a Model egy models/….vmdl útvonal legyen";
        }
        else if (!_brandModelPrecached)
        {
            why = "a pálya betöltésekor még nem volt előtöltve (a plugin a pálya után indult); a következő pályától megy";
        }
        else if (FindAddonWith(model + "_c", out var searched) is { } found)
        {
            _brandModelOk = true;
            Logger.LogInformation("CS2HUN: neon tábla: {Model} ({Found}).", model, found);
            return true;
        }
        else
        {
            why = $"nincs benne a szerver letöltött Workshop-csomagjaiban ({searched}); a csomag frissítése után megy";
        }
        _brandModelOk = false;
        Logger.LogWarning("CS2HUN: neon tábla: {Model} nem rakható ki: {Why}. Helyette a régi felirat.", model, why);
        return false;
    }

    // Egy panel fájljai közül mi hiányzik (üres: minden megvan). Mind egy csomagban van: az elsőt (az elrendezést) megkeresi, a
    // többit ugyanannak a tartalomjegyzékében nézi, így egy pályakezdéskor nem kell minden pályacsomagot rajzonként átolvasni.
    private List<string> MissingFromAddon(IReadOnlyList<string> files, out string searched)
    {
        if (FindAddonWith(files[0], out searched) is not { } found) return files.ToList();
        foreach (var root in WorkshopRoots())
        {
            var file = Path.Combine(root, found);
            if (!File.Exists(file)) continue;
            try
            {
                if (ReadVpkTree(file) is { } tree) return files.Where(f => !AddonVpk.Contains(tree, f)).ToList();
            }
            catch (IOException)
            {
                // Épp frissül: a következő pályán újra megnézzük.
            }
        }
        return files.ToList();
    }

    private List<string> WorkshopRoots()
    {
        var csgo = Path.GetFullPath(Path.Combine(ModuleDirectory, "..", "..", "..", ".."));
        return new[]
        {
            Path.Combine(csgo, "..", "bin", "linuxsteamrt64", "steamapps", "workshop", "content", "730"),
            Path.Combine(Server.GameDirectory, "bin", "linuxsteamrt64", "steamapps", "workshop", "content", "730"),
            Path.Combine(Server.GameDirectory, "..", "bin", "linuxsteamrt64", "steamapps", "workshop", "content", "730"),
        }.Select(Path.GetFullPath).Distinct().Where(Directory.Exists).ToList();
    }

    // Egy VPK fejléce és tartalomjegyzéke; null: nem VPK.
    private static byte[]? ReadVpkTree(string file)
    {
        using var stream = File.OpenRead(file);
        var header = new byte[28];
        if (stream.Read(header, 0, header.Length) < 12) return null;
        var size = AddonVpk.HeaderAndTreeSize(header);
        if (size == 0 || size > stream.Length) return null;
        var data = new byte[size];
        stream.Position = 0;
        stream.ReadExactly(data, 0, size);
        return data;
    }

    // A bekapcsolt csomag azonosítója (a telepítő írja a MultiAddonManager beállítófájljába). Üres, ha nem olvasható.
    private IReadOnlyList<string> MountedAddons()
    {
        var file = Path.GetFullPath(Path.Combine(ModuleDirectory, "..", "..", "..", "..", "cfg", "multiaddonmanager", "multiaddonmanager.cfg"));
        try
        {
            return File.Exists(file) ? AddonVpk.MountedIds(File.ReadAllText(file)) : [];
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return [];
        }
    }

    // A szerver Workshop-letöltései (game/bin/linuxsteamrt64/steamapps/workshop/content/730/<azonosító>/*.vpk): melyikben
    // van meg a fájl. Csak a bekapcsolt csomagot nézi: egy frissítés után (mindig új tétel) a régi is a lemezen marad, és ha
    // azt találná meg előbb, az új panelt hiányzónak venné. Csak a fejlécet és a tartalomjegyzéket olvassa.
    private string? FindAddonWith(string compiledFile, out string searched)
    {
        var roots = WorkshopRoots();
        var mounted = MountedAddons();
        var count = 0;
        foreach (var root in roots)
        {
            var folders = mounted.Count == 0 ? [root] : mounted.Select(id => Path.Combine(root, id)).Where(Directory.Exists).ToList();
            foreach (var file in folders.SelectMany(folder => Directory.EnumerateFiles(folder, "*.vpk", SearchOption.AllDirectories)))
            {
                // A több részes VPK-k számozott darabjaiban (…_000.vpk) nincs tartalomjegyzék.
                var name = Path.GetFileNameWithoutExtension(file);
                if (name.Length > 4 && name[^4] == '_' && name[^3..].All(char.IsDigit)) continue;
                count++;
                try
                {
                    var info = new FileInfo(file);
                    var cacheKey = file + "|" + compiledFile;
                    if (_brandAddonCache.TryGetValue(cacheKey, out var cached) && cached.Size == info.Length && cached.Changed == info.LastWriteTimeUtc)
                    {
                        if (!cached.Has) continue;
                        searched = $"{count} csomag";
                        return Path.GetRelativePath(root, file);
                    }
                    _brandAddonCache[cacheKey] = (info.Length, info.LastWriteTimeUtc, false);
                    if (ReadVpkTree(file) is { } tree && AddonVpk.Contains(tree, compiledFile))
                    {
                        _brandAddonCache[cacheKey] = (info.Length, info.LastWriteTimeUtc, true);
                        searched = $"{count} csomag";
                        return Path.GetRelativePath(root, file);
                    }
                }
                catch (IOException)
                {
                    // Olvashatatlan fájl: a következő.
                }
                catch (UnauthorizedAccessException)
                {
                }
            }
        }
        searched = roots.Count == 0 ? "nincs Workshop-mappa"
            : count == 0 && mounted.Count > 0 ? $"a bekapcsolt {string.Join(", ", mounted)} még nincs letöltve" : $"{count} csomag";
        return null;
    }

    // A neon táblák a falon: a hely ugyanaz a falkereső, mint a feliraté, a tábla magjának méretével.
    private int PlaceWallModels(ArenaBrandingConfig settings, string model)
    {
        var scale = Math.Clamp(settings.ModelScale, 0.25f, 4f);
        var width = Math.Clamp(settings.ModelWidth * scale, 10f, 1000f);
        var height = Math.Clamp(settings.ModelHeight * scale, 5f, 500f);
        PlanWallSigns(settings, width, height, $"modell:{model}|{width}|{height}");
        var forward = Math.Clamp(settings.ModelForward, 0f, 20f);
        var rotation = settings.ModelRotation ?? [];
        float Turn(int i) => i < rotation.Length && float.IsFinite(rotation[i]) ? rotation[i] : 0f;
        foreach (var sign in _brandSigns)
        {
            var (pitch, yaw, roll) = sign.ModelAngles(Turn(0), Turn(1), Turn(2));
            SpawnBrandModel(model, ToVector(sign.At(0f, 0f, forward)), new QAngle(pitch, yaw, roll), scale);
        }
        return _brandSigns.Count;
    }

    private void SpawnBrandModel(string model, Vector position, QAngle angles, float scale)
    {
        var prop = Utilities.CreateEntityByName<CDynamicProp>("prop_dynamic");
        if (prop == null) return;
        if (prop.Entity != null) prop.Entity.Name = "cs2hun_neon";
        // Nem akad meg rajta semmi (a modellnek nincs is ütközési alakja), és árnyékot sem vet a falra.
        prop.Collision.SolidType = SolidType_t.SOLID_NONE;
        prop.ShadowStrength = 0f;
        prop.SetModel(model);
        prop.DispatchSpawn();
        prop.Teleport(position, angles, new Vector(0, 0, 0));
        if (MathF.Abs(scale - 1f) > 0.001f && prop.CBodyComponent?.SceneNode?.GetSkeletonInstance() is { } skeleton)
        {
            skeleton.Scale = scale;
            Utilities.SetStateChanged(prop, "CBaseEntity", "m_CBodyComponent");
        }
        _brandProps.Add(prop);
    }

    // A csapatlogó (mp_teamlogo_1/2 a cs2hun-arena.cfg-ben) a csapat entitásán (CCSTeam.m_szTeamLogoImage): a játékos gépe
    // ebből rakja össze a Tab-tábla logójának útvonalát (/tournaments/teams/<név>.svg). Pályánként egy naplósor, hogy
    // kiderüljön, a szerver beállította-e (2026-12-10: a tulajdonos nem látta a logót).
    private void LogTeamLogos()
    {
        string Describe(byte team)
        {
            var entity = Utilities.FindAllEntitiesByDesignerName<CCSTeam>("cs_team_manager")
                .FirstOrDefault(t => t.IsValid && t.TeamNum == team);
            if (entity == null) return "nincs csapat";
            var logo = entity.TeamLogoImage ?? "";
            return $"„{logo}” ({entity.ClanTeamname})";
        }
        Logger.LogInformation("CS2HUN: csapatlogó: CT {Ct}, T {T}.", Describe(3), Describe(2));
    }

    private void RemoveBrandModels()
    {
        foreach (var prop in _brandProps)
        {
            try
            {
                if (prop.IsValid) prop.Remove();
            }
            catch (Exception)
            {
                // Már nincs meg (pl. a kör újraindítása törölte).
            }
        }
        _brandProps.Clear();
    }
}

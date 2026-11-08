// A saját aréna beállításai (a CS2HUN.json „Arena” része). Alapból „k4”: a K4-Arenas fut, a saját aréna ki van kapcsolva.
using System.Text.Json.Serialization;

namespace CS2HUN;

public sealed class ArenaConfig
{
    // „k4” = a K4-Arenas (körönként párosít); „instant” = saját aréna, azonnali új ellenféllel (InstantArena.cs).
    [JsonPropertyName("Mode")] public string Mode { get; set; } = "k4";

    // A párbaj vége után ennyi másodperccel jön az új ellenfél.
    [JsonPropertyName("RespawnDelaySeconds")] public float RespawnDelaySeconds { get; set; } = 1.5f;

    // Az előző ellenfelet csak ennyi várakozás után kapja vissza valaki, ha közben senki más nem szabadult fel.
    [JsonPropertyName("RematchWaitSeconds")] public float RematchWaitSeconds { get; set; } = 4f;

    // Egy párbaj legfeljebb ennyi másodperc; utána döntetlen, és mindketten új ellenfelet kapnak.
    [JsonPropertyName("DuelSeconds")] public int DuelSeconds { get; set; } = 60;

    // Páratlan létszámnál egy bot lép be (bot_quota 1), hogy mindenkinek legyen ellenfele; páros létszámnál kilép.
    [JsonPropertyName("FillBot")] public bool FillBot { get; set; } = true;

    // „ARÉNA 3” a név előtt (a CS2 szögletes zárójelbe teszi: „[ARÉNA 3] Rupa”).
    [JsonPropertyName("ClanTags")] public bool ClanTags { get; set; } = true;

    // Különleges kör (ArenaLoadout.cs): mesterlövész-fegyvernél (AWP, Scout) ennyi eséllyel noscope, bármelyik körben ennyi
    // eséllyel „csak fejlövés”. 0 = soha.
    [JsonPropertyName("NoScopeChance")] public double NoScopeChance { get; set; } = 0.2;
    [JsonPropertyName("HeadshotOnlyChance")] public double HeadshotOnlyChance { get; set; } = 0.07;

    // A kör T és CT fegyvere közül (és a két pisztoly közül) véletlenül egy, mindkét játékosnak ugyanaz (ArenaLoadout.cs).
    [JsonPropertyName("Rounds")] public List<ArenaRoundConfig> Rounds { get; set; } = DefaultRounds();

    // A K4-es választás szerint (puska, AWP, pisztoly, Scout).
    public static List<ArenaRoundConfig> DefaultRounds() => new()
    {
        new() { Name = "Puska", T = "weapon_ak47", Ct = "weapon_m4a1_silencer" },
        new() { Name = "AWP", T = "weapon_awp", Ct = "weapon_awp" },
        new() { Name = "Pisztoly", T = "", Ct = "" },
        new() { Name = "Scout", T = "weapon_ssg08", Ct = "weapon_ssg08" },
    };
}

public sealed class ArenaRoundConfig
{
    [JsonPropertyName("Name")] public string Name { get; set; } = "";
    // A kör két elsődleges fegyvere (üres: nincs, pl. pisztolykör); a párbajban mindketten ugyanazt kapják, a kettő közül
    // véletlenül.
    [JsonPropertyName("T")] public string T { get; set; } = "";
    [JsonPropertyName("Ct")] public string Ct { get; set; } = "";
    [JsonPropertyName("TSecondary")] public string TSecondary { get; set; } = "weapon_glock";
    [JsonPropertyName("CtSecondary")] public string CtSecondary { get; set; } = "weapon_usp_silencer";
    [JsonPropertyName("Armor")] public bool Armor { get; set; } = true;
    [JsonPropertyName("Helmet")] public bool Helmet { get; set; } = true;
}

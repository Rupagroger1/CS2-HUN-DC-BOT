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

    // Különleges körnél a középső felirat mellé egy rövid hang (a CS2 hangeseménye; üres = csendben).
    [JsonPropertyName("SpecialSound")] public string SpecialSound { get; set; } = "UIPanorama.popup_accept_match_beep";

    // Minden párbaj elején tiszta fal (a tulajdonos, 2026-11-09: a vérfolt és a golyónyom „mindig ott marad … régebben mindig
    // új kör indult, és ezek resetelődtek”): a régi foltok a párbajozó gépén letörlődnek, ahogy a kör elején (ArenaDecals.cs).
    [JsonPropertyName("ClearDecals")] public bool ClearDecals { get; set; } = true;

    // A kör T és CT fegyvere közül (és a két pisztoly közül) véletlenül egy, mindkét játékosnak ugyanaz (ArenaLoadout.cs).
    // A kör a súlya (Weight) szerinti eséllyel jön.
    [JsonPropertyName("Rounds")] public List<ArenaRoundConfig> Rounds { get; set; } = DefaultRounds();

    // A tulajdonos javaslata (2026-11-08): „csak a népszerű fegyverekkel … ak, m4, ssg, awp, deagle, párszor kés kör, ritkán
    // zeus … mindig azonos fegyverek ellen”. A puskák, az AWP és a Scout mellé Desert Eagle jár.
    public static List<ArenaRoundConfig> DefaultRounds() => new()
    {
        new() { Name = "AK-47", T = "weapon_ak47", Ct = "weapon_ak47", TSecondary = "weapon_deagle", CtSecondary = "weapon_deagle", Weight = 22 },
        new() { Name = "M4", T = "weapon_m4a1_silencer", Ct = "weapon_m4a1", TSecondary = "weapon_deagle", CtSecondary = "weapon_deagle", Weight = 22 },
        new() { Name = "AWP", T = "weapon_awp", Ct = "weapon_awp", TSecondary = "weapon_deagle", CtSecondary = "weapon_deagle", Weight = 17 },
        new() { Name = "Scout", T = "weapon_ssg08", Ct = "weapon_ssg08", TSecondary = "weapon_deagle", CtSecondary = "weapon_deagle", Weight = 17 },
        new() { Name = "Deagle", T = "", Ct = "", TSecondary = "weapon_deagle", CtSecondary = "weapon_deagle", Weight = 14 },
        new() { Name = "Kés", T = "", Ct = "", TSecondary = "", CtSecondary = "", Weight = 5 },
        new() { Name = "Zeus", T = "weapon_taser", Ct = "weapon_taser", TSecondary = "", CtSecondary = "", Weight = 3 },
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
    // A kör esélye a többihez képest (0 = kimarad; ha mind 0, egyenlő eséllyel).
    [JsonPropertyName("Weight")] public int Weight { get; set; } = 1;
    [JsonPropertyName("Armor")] public bool Armor { get; set; } = true;
    [JsonPropertyName("Helmet")] public bool Helmet { get; set; } = true;
}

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

    // A párbaj kártyája (Aréna · fegyver, Ellenfél) ennyi másodpercig marad középen; különleges körnél 2 mp-cel tovább.
    [JsonPropertyName("InfoSeconds")] public int InfoSeconds { get; set; } = 8;

    // Különleges körnél a középső felirat mellé egy rövid hang (a CS2 hangeseménye; üres = csendben).
    [JsonPropertyName("SpecialSound")] public string SpecialSound { get; set; } = "UIPanorama.popup_accept_match_beep";

    // Minden párbaj elején tiszta fal (a tulajdonos, 2026-11-09: a vérfolt és a golyónyom „mindig ott marad … régebben mindig
    // új kör indult, és ezek resetelődtek”): a régi foltok a párbajozó gépén letörlődnek, ahogy a kör elején (ArenaDecals.cs).
    [JsonPropertyName("ClearDecals")] public bool ClearDecals { get; set; } = true;

    // A kör T és CT fegyvere közül (és a két pisztoly közül) véletlenül egy, mindkét játékosnak ugyanaz (ArenaLoadout.cs).
    // Előbb a kategória jön a súlya (a köreinek összesített Weight-je) szerint, utána a kategórián belül egy kör a két
    // játékos fegyverválasztása (!guns) szerint (ArenaLoadouts.PickRound).
    [JsonPropertyName("Rounds")] public List<ArenaRoundConfig> Rounds { get; set; } = DefaultRounds();

    // A tulajdonos javaslata (2026-11-08): „csak a népszerű fegyverekkel … ak, m4, ssg, awp, deagle, párszor kés kör, ritkán
    // zeus … mindig azonos fegyverek ellen”. 2026-11-09: a Rifle körökben nincs Deagle (különben a Deagle-kör értelmét
    // veszti), új Pistol kör (USP-S, Desert Eagle, Glock-18), a Deagle-kör önálló marad; a játékos kategóriánként
    // kiválaszthatja a fegyvereit (!guns). Rifle 78 (AK-47 22, M4A1-S 11, M4A4 11, AWP 17, SSG 08 17, ahogy eddig),
    // Pistol 12, Deagle 10 (a Pistol körök Deagle-jével együtt a Deagle ugyanannyiszor jön, mint eddig), kés 5, Zeus 3.
    public static List<ArenaRoundConfig> DefaultRounds() => new()
    {
        Rifle("AK-47", "weapon_ak47", 22),
        Rifle("M4A1-S", "weapon_m4a1_silencer", 11),
        Rifle("M4A4", "weapon_m4a1", 11),
        Rifle("AWP", "weapon_awp", 17),
        Rifle("Scout", "weapon_ssg08", 17),
        Pistol("weapon_usp_silencer", 4),
        Pistol("weapon_deagle", 4),
        Pistol("weapon_glock", 4),
        new() { Name = "Deagle", T = "", Ct = "", TSecondary = "weapon_deagle", CtSecondary = "weapon_deagle", Weight = 10 },
        new() { Name = "Kés", T = "", Ct = "", TSecondary = "", CtSecondary = "", Weight = 5 },
        new() { Name = "Zeus", T = "weapon_taser", Ct = "weapon_taser", TSecondary = "", CtSecondary = "", Weight = 3, Knife = false },
    };

    private static ArenaRoundConfig Rifle(string name, string weapon, int weight) =>
        new() { Name = name, Category = "rifle", T = weapon, Ct = weapon, TSecondary = "", CtSecondary = "", Weight = weight };

    private static ArenaRoundConfig Pistol(string weapon, int weight) =>
        new() { Name = "Pisztoly", Category = "pistol", T = "", Ct = "", TSecondary = weapon, CtSecondary = weapon, Weight = weight };
}

public sealed class ArenaRoundConfig
{
    [JsonPropertyName("Name")] public string Name { get; set; } = "";
    // A fegyverválasztó kategóriája (pl. „rifle”, „pistol”): a játékos ezen belül kapcsolhatja ki a kör fegyverét (!guns).
    // Üres: a kör mindig jöhet (Deagle, kés, Zeus).
    [JsonPropertyName("Category")] public string Category { get; set; } = "";
    // A kör két elsődleges fegyvere (üres: nincs, pl. pisztolykör); a párbajban mindketten ugyanazt kapják, a kettő közül
    // véletlenül.
    [JsonPropertyName("T")] public string T { get; set; } = "";
    [JsonPropertyName("Ct")] public string Ct { get; set; } = "";
    [JsonPropertyName("TSecondary")] public string TSecondary { get; set; } = "weapon_glock";
    [JsonPropertyName("CtSecondary")] public string CtSecondary { get; set; } = "weapon_usp_silencer";
    // A kör esélye a többihez képest (0 = kimarad; ha mind 0, egyenlő eséllyel).
    [JsonPropertyName("Weight")] public int Weight { get; set; } = 1;
    // Kés a kör fegyvere mellé (a Zeus-körben nincs: csak a Zeus).
    [JsonPropertyName("Knife")] public bool Knife { get; set; } = true;
    [JsonPropertyName("Armor")] public bool Armor { get; set; } = true;
    [JsonPropertyName("Helmet")] public bool Helmet { get; set; } = true;
}

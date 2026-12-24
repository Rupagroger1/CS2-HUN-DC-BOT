// A saját aréna beállításai (a CS2HUN.json „Arena” része). Alapból „k4”: a K4-Arenas fut, a saját aréna ki van kapcsolva.
using System.Text.Json.Serialization;

namespace CS2HUN;

public sealed class ArenaConfig
{
    // „k4” = a K4-Arenas (körönként párosít); „instant” = saját aréna, azonnali új ellenféllel (InstantArena.cs).
    [JsonPropertyName("Mode")] public string Mode { get; set; } = "k4";

    // A párbaj vége után ennyi másodperccel jön az új ellenfél (2026-12-04 óta 1 mp, előtte 1,5: a tulajdonos kérése,
    // „gyorsabb, gördülékenyebb játékostalálás”).
    [JsonPropertyName("RespawnDelaySeconds")] public float RespawnDelaySeconds { get; set; } = 1f;

    // Régi beállítás (2026-12-05 óta nem használt; a szerver CS2HUN.json-jában maradhat): a visszavágó előtti várakozás
    // 2 mp volt, ezért négy játékosnál mindig ugyanazok kerültek össze. Helyette: FreshOpponentWaitSeconds.
    [JsonPropertyName("RematchWaitSeconds")] public float RematchWaitSeconds { get; set; } = 2f;

    // Régi beállítás (2026-12-08 óta nem használt; a szerver CS2HUN.json-jában maradhat): a visszavágó előtti várakozás
    // (2026-12-05-től 5, 12-07-től 4,5 mp, sorozatban a kétszerese, legfeljebb 10 mp). Helyette a Matchmaker.cs állandói:
    // az első visszavágó előtt 2 mp, és senki sem vár 4,5 mp-nél tovább (a tulajdonos: „ne menjen 5 mp fölé”). Állandó,
    // nem beállítás, hogy a szerver CS2HUN.json-jában maradt régi érték ne írja felül.
    [JsonPropertyName("FreshOpponentWaitSeconds")] public float FreshOpponentWaitSeconds { get; set; } = 4.5f;

    // Váltakozó helyszín (2026-12-06, a tulajdonos kérése): a pár a pálya bármelyik szabad arénájába kerülhet, nem mindig a
    // legkisebb sorszámúba (ArenaRules.PickArena); a TAB-on a kijelzett szám továbbra is 1-től számol. false: a régi mód.
    [JsonPropertyName("RotateArenas")] public bool RotateArenas { get; set; } = true;

    // Egy párbaj legfeljebb ennyi másodperc; utána döntetlen, és mindketten új ellenfelet kapnak.
    [JsonPropertyName("DuelSeconds")] public int DuelSeconds { get; set; } = 60;

    // Páratlan létszámnál egy bot lép be (bot_quota 1), hogy mindenkinek legyen ellenfele; páros létszámnál kilép.
    [JsonPropertyName("FillBot")] public bool FillBot { get; set; } = true;

    // Árnyék mindenkinek (Arena/Shadow.cs, docs/arnyek-proba.md; a tulajdonos, 2026-12-22): ettől az időponttól a bot a játékos
    // saját korábbi párbaját játssza. A verseny december 26-án 23:59-ig tart, addig senkinek. Üres = csak a root admin próbája.
    [JsonPropertyName("ShadowsFrom")] public string ShadowsFrom { get; set; } = "2026-12-27T00:00:00+01:00";

    // „ARÉNA 3” a név előtt (a CS2 szögletes zárójelbe teszi: „[ARÉNA 3] Rupa”).
    [JsonPropertyName("ClanTags")] public bool ClanTags { get; set; } = true;

    // A TAB aréna szerint rendezve: a pontszám 1000 − aréna (ArenaScoreboard.cs; a tulajdonos kérése, 2026-12-04).
    [JsonPropertyName("ScoreboardByArena")] public bool ScoreboardByArena { get; set; } = true;

    // Különleges kör (ArenaLoadout.cs): mesterlövész-fegyvernél (AWP, Scout) ennyi eséllyel noscope, bármelyik körben ennyi
    // eséllyel „csak fejlövés”. 0 = soha.
    [JsonPropertyName("NoScopeChance")] public double NoScopeChance { get; set; } = 0.2;
    [JsonPropertyName("HeadshotOnlyChance")] public double HeadshotOnlyChance { get; set; } = 0.07;

    // A párbaj kártyája (Aréna · fegyver, Ellenfél) ennyi másodpercig marad középen; különleges körnél 1 mp-cel tovább
    // (2026-11-10: 8 helyett 4, a tulajdonos szerint „túl hosszúnak tűnik”; 2026-12-05: 3, különleges körnél 6 helyett 4, a
    // tulajdonos: „1-2 másodperccel hamarabb tűnjenek el”; aznap később 2, különleges körnél 3: „1 másodperccel rövidüljön a
    // megjelenésük”). Ha a párbaj előbb véget ér, a kártya is.
    [JsonPropertyName("InfoSeconds")] public int InfoSeconds { get; set; } = 2;

    // Tétlen játékos (2026-11-10, a tulajdonos kérése): aki a párbajaiban összesen ennyi másodpercig semmit nem csinál
    // (nem nyúl a gombokhoz és az egérhez), szünetre kerül (néző, mint az !afk). A párbajok közti várakozás nem számít, és
    // bármilyen bevitel nulláról indítja. 0 = kikapcsolva.
    [JsonPropertyName("AfkSeconds")] public int AfkSeconds { get; set; } = 30;

    // Belépéskor a játékos választ: játszik vagy néz (2026-12-24, a tulajdonos: „ne kerüljön automatikusan azonnal játékba”;
    // Arena/EntryDesk.cs). false = mindenki rögtön a várakozók közé kerül, mint addig.
    [JsonPropertyName("AskOnJoin")] public bool AskOnJoin { get; set; } = true;

    // Feladás (2026-11-10, a tulajdonos kérése): aki párbaj közben, már sérülten kilép, nézőnek megy vagy megöli magát,
    // vereséget kap az ELO-ban (a bot rögzíti). false = kikapcsolva.
    [JsonPropertyName("ForfeitCounts")] public bool ForfeitCounts { get; set; } = true;

    // Bot nélküli pálya (2026-11-10, a tulajdonos döntése): ha egyetlen ember van fent, és a pályán nem tud bot belépni,
    // ennyi mp múlva (a chatben szól előtte) egy olyan pályára vált, ahol már volt bot. 0 = kikapcsolva (csak szól).
    [JsonPropertyName("NoBotSwitchSeconds")] public int NoBotSwitchSeconds { get; set; } = 10;

    // A pálya ideje (mp_timelimit, 15 perc) végén pályaszavazás (2026-12-04, a tulajdonos: „egy pálya max. 15 percig
    // tartson, és a végén minden felhasználó válasszon a pályák közül, mintha csak egy rtv lett volna; a mostani pályát is
    // vissza lehessen választani”). A szavazást a RockTheVote tartja (a telepítő beállítja: ForceMapChange false, így a
    // pálya idejének végén indul); a plugin addig megállítja az arénát (a párbajok döntetlenül véget érnek, új nem indul).
    // Ha a „Maradjon ez a pálya” nyer, a RockTheVote 15 perccel megnöveli a pálya idejét, és az aréna megy tovább. Ha
    // ennyi mp alatt sem jön pályaváltás (pl. nincs fent a RockTheVote), a plugin vált egy másik pályára a szavazás listájából
    // (2026-12-14 előtt csak lezárta a kört, és a CS2 ugyanazt a pályát töltötte be újra); ha nincs lista, lezárja a kört.
    [JsonPropertyName("MapVoteWaitSeconds")] public int MapVoteWaitSeconds { get; set; } = 60;

    // Ha a pálya ideje lejárt, de a RockTheVote ennyi mp alatt sem indította el a szavazást, a plugin indítja (a RockTheVote
    // saját StartVote-jával; Arena/MapVotePause.cs, KickMapVote). 2026-12-14: a RockTheVote időzítője órákon át nem indított
    // szavazást, és ugyanaz a pálya ment újra és újra („nem sikerült pályát választaniuk a játékosoknak”). 0 = azonnal.
    [JsonPropertyName("MapVoteStartSeconds")] public int MapVoteStartSeconds { get; set; } = 5;

    // Ha a szavazáson új pálya nyert (az !rtv-n vagy a pálya idejének végén), az aréna a pályaváltásig áll, és aki szavazott,
    // nem mozoghat (2026-12-10, a tulajdonos: „aki hamarább választ az pedig ne tudjon mozogni a pályaválasztásig”; a
    // RockTheVote 3 mp-cel a szavazás vége után vált). Ha ennyi mp alatt sem jön a váltás, az aréna megy tovább.
    [JsonPropertyName("MapChangeWaitSeconds")] public int MapChangeWaitSeconds { get; set; } = 30;

    // Különleges körnél a középső felirat mellé egy rövid hang (a CS2 hangeseménye; üres = csendben).
    [JsonPropertyName("SpecialSound")] public string SpecialSound { get; set; } = "UIPanorama.popup_accept_match_beep";

    // Minden párbaj elején tiszta fal (a tulajdonos, 2026-11-09: a vérfolt és a golyónyom „mindig ott marad … régebben mindig
    // új kör indult, és ezek resetelődtek”): a régi foltok a párbajozó gépén letörlődnek, ahogy a kör elején (ArenaDecals.cs).
    [JsonPropertyName("ClearDecals")] public bool ClearDecals { get; set; } = true;

    // Saját felirat minden aréna fölött (ArenaBranding.cs; a tulajdonos kérése, 2026-12-01).
    [JsonPropertyName("Branding")] public ArenaBrandingConfig Branding { get; set; } = new();

    // A kör T és CT fegyvere közül (és a két pisztoly közül) véletlenül egy, mindkét játékosnak ugyanaz (ArenaLoadout.cs).
    // Előbb a kategória jön a súlya (a köreinek összesített Weight-je) szerint, utána a kategórián belül egy kör a két
    // játékos fegyverválasztása (!guns) szerint (ArenaLoadouts.PickRound).
    [JsonPropertyName("Rounds")] public List<ArenaRoundConfig> Rounds { get; set; } = DefaultRounds();

    // A tulajdonos javaslata (2026-11-08): „csak a népszerű fegyverekkel … ak, m4, ssg, awp, deagle, párszor kés kör, ritkán
    // zeus … mindig azonos fegyverek ellen”. 2026-11-09: a Rifle körökben nincs Deagle (különben a Deagle-kör értelmét
    // veszti), új Pistol kör (USP-S, Desert Eagle, Glock-18), a Deagle-kör önálló marad; a játékos kategóriánként
    // kiválaszthatja a fegyvereit (!guns). Rifle 78 (AK-47 22, M4A1-S 11, M4A4 11, AWP 17, SSG 08 17, ahogy eddig),
    // Pistol 12, Deagle 10 (a Pistol körök Deagle-jével együtt a Deagle ugyanannyiszor jön, mint eddig), kés 5, Zeus 3.
    // 2026-12-04, a tulajdonos: „Kevesebb legyen a különleges zeus kör és add hozzá különleges körként a R8 Revolver
    // köröket is”: Zeus 1 (~1%), új R8 Revolver-kör 3 (~3%, csak R8, mint a Desert Eagle-kör; különleges kártyával).
    // 2026-12-09, a tulajdonos: „a zeus köröket vedd ki teljesen nem kell zeus mostantól”: nincs Zeus-kör.
    public static List<ArenaRoundConfig> DefaultRounds() => new()
    {
        Rifle("AK-47", "weapon_ak47", 22),
        Rifle("M4A1-S", "weapon_m4a1_silencer", 11),
        Rifle("M4A4", "weapon_m4a1", 11),
        Rifle("AWP", "weapon_awp", 17),
        Rifle("SSG 08", "weapon_ssg08", 17),
        Pistol("weapon_usp_silencer", 4),
        Pistol("weapon_deagle", 4),
        Pistol("weapon_glock", 4),
        // EGYÉB KÖRÖK (2026-11-10, a tulajdonos: a Desert Eagle- és a késkör is kikapcsolható legyen a !guns-ban;
        // 2026-12-04 óta az R8 Revolver-kör is; a Zeus-kör 2026-12-09 óta nincs):
        // saját kulccsal, hogy a Pistol kör Desert Eagle-jétől külön kapcsolható legyen.
        new() { Name = "Desert Eagle", Category = "egyeb", Key = "round_deagle", T = "", Ct = "", TSecondary = "weapon_deagle", CtSecondary = "weapon_deagle", Weight = 10 },
        new() { Name = "Kés", Category = "egyeb", Key = "round_knife", T = "", Ct = "", TSecondary = "", CtSecondary = "", Weight = 5 },
        new() { Name = "R8 Revolver", Category = "egyeb", Key = "round_revolver", T = "", Ct = "", TSecondary = "weapon_revolver", CtSecondary = "weapon_revolver", Weight = 3 },
    };

    private static ArenaRoundConfig Rifle(string name, string weapon, int weight) =>
        new() { Name = name, Category = "rifle", T = weapon, Ct = weapon, TSecondary = "", CtSecondary = "", Weight = weight };

    // 2026-12-05, a tulajdonos: „A pisztoly körökben ne legyen pajzs, tehát egy fejlövés legyen elég”: a Pistol körökben
    // (USP-S, Desert Eagle, Glock-18) nincs páncél és sisak, így a USP-S és a Glock-18 fejlövése is egy lövésből öl (sisakkal
    // nem ölt). Aznap korábban (#307) a kérés félreértésével épp az ellenkezője ment ki (az első fejlövés nem ölt); az
    // visszavonva. A külön Desert Eagle- és R8-kör marad páncéllal (ott a fejlövés sisakon át is öl).
    private static ArenaRoundConfig Pistol(string weapon, int weight) =>
        new() { Name = "Pisztoly", Category = "pistol", T = "", Ct = "", TSecondary = weapon, CtSecondary = weapon, Weight = weight, Armor = false, Helmet = false };
}

public sealed class ArenaBrandingConfig
{
    [JsonPropertyName("Enabled")] public bool Enabled { get; set; } = true;

    // A felirat szövege (egy sor).
    [JsonPropertyName("Text")] public string Text { get; set; } = "CS2HUN.HU";

    // Neon tábla (a tulajdonos választása, 2026-12-10: „3 · Neon”, alsó sor nélkül): ha meg van adva, a falon a szöveg
    // helyett ez a modell (a Workshop-csomag része, game-server/workshop/cs2hun_vote; a játékosok gépére a
    // MultiAddonManager tölti le). A repó állítja (game-server/configs/arena.json → BrandModel), csak a csomag frissítése
    // után; üresen a régi felirat. Csak „wall” elhelyezésnél.
    [JsonPropertyName("Model")] public string Model { get; set; } = "";

    // A tábla mérete egységben: ekkora sík falat keres neki. 2026-12-10 óta a modell lapja maga a sötét tábla (160 × 40,
    // scripts/render-neon-sign.js); előtte 204,8 × 51,2-es fekete lap volt, amelyből csak a 136 × 30-as felirat látszott.
    [JsonPropertyName("ModelWidth")] public float ModelWidth { get; set; } = 160f;
    [JsonPropertyName("ModelHeight")] public float ModelHeight { get; set; } = 40f;

    // A tábla ennyivel a fal előtt (egység), hogy ne olvadjon bele.
    [JsonPropertyName("ModelForward")] public float ModelForward { get; set; } = 1.5f;

    // Utólagos igazítás, ha a ModelDoc másképp fordítja be a modellt, mint várjuk (a Workshop-csomag újrafordítása nélkül;
    // a repó állítja: arena.json → BrandModelRotation, BrandModelScale). Rotation: [pitch, yaw, roll] fokban a tábla
    // saját tengelyei körül (pl. [0, 90, 0], ha élével áll a fal felé; [180, 0, 0], ha fejjel lefelé van); Scale: a méret
    // szorzója (a falkeresés is ezzel számol).
    [JsonPropertyName("ModelRotation")] public float[] ModelRotation { get; set; } = [0f, 0f, 0f];
    [JsonPropertyName("ModelScale")] public float ModelScale { get; set; } = 1f;

    // Neonvillanás (a tulajdonos kérése, 2026-12-10: „egy megvillanás vagy valami effekt”, ha nem lassítja a szervert):
    // átlagosan ennyi másodpercenként (±30%) a tábla egy pillanatra megremeg, mint egy neoncső. 0 = nincs.
    [JsonPropertyName("ModelFlickerSeconds")] public float ModelFlickerSeconds { get; set; } = 20f;

    // Hol: „wall” (alap; a tulajdonos, 2026-12-01: „a falon, ahol semmi fontosat nem takar el, de mégis látható helyen”) =
    // az aréna oldalfalán, fejmagasság fölött (Height); „floor” = a padlón a kezdőhelyek előtt (a ládák alá kerülhet);
    // „above” = az aréna közepe fölött lebegve (zavaró volt).
    [JsonPropertyName("Placement")] public string Placement { get; set; } = "wall";

    // „floor”: a kezdőhely előtt ennyi egységgel (a játékos nézési irányában), a padló fölött 1,5 egységgel.
    [JsonPropertyName("Forward")] public float Forward { get; set; } = 64f;

    // „wall” és „above”: a legmagasabb kezdőpont fölött ennyi egységgel (egy játékos kb. 72 egység magas; a falon a
    // szöveg közepe ennyire van, a zászló sávjai fölötte és alatta).
    [JsonPropertyName("Height")] public float Height { get; set; } = 110f;

    // Betűméret (px) és méretarány (egység/px): 112 × 0,16 ≈ 18 egység magas betűk. A nagyobb px-méret élesebb betű
    // (2026-12-04, a tulajdonos: „legyen éles”; előtte 64 × 0,25).
    [JsonPropertyName("FontSize")] public float FontSize { get; set; } = 112f;
    [JsonPropertyName("WorldUnitsPerPx")] public float WorldUnitsPerPx { get; set; } = 0.16f;

    // A felirat (nem a sávok) betűtípusa; ha a játékos gépén nincs meg, a játék alapbetűje. Üres: az alapbetű.
    [JsonPropertyName("FontName")] public string FontName { get; set; } = "Arial Black";

    // Árnyék a felirat mögött (mélység): szín és átlátszatlanság (0–255).
    [JsonPropertyName("Shadow")] public bool Shadow { get; set; } = true;
    [JsonPropertyName("ShadowColor")] public string ShadowColor { get; set; } = "#000000";
    [JsonPropertyName("ShadowAlpha")] public int ShadowAlpha { get; set; } = 170;

    // Csillanás (2026-12-04, a tulajdonos: „legyen benne valami csillogás”): egy fénylő jel pár másodpercenként végigfut a
    // betűkön, majd egy betűn felvillan.
    [JsonPropertyName("Sparkle")] public bool Sparkle { get; set; } = true;
    [JsonPropertyName("SparkleText")] public string SparkleText { get; set; } = "+";
    [JsonPropertyName("SparkleColor")] public string SparkleColor { get; set; } = "#FFF4C2";

    // A magyar zászló színei (a tulajdonos kérése, 2026-12-01: „felülről piros, utána fehér, alul zöld”): egy felirat csak
    // egyszínű lehet, ezért a fehér szöveg fölé egy piros, alá egy zöld sáv kerül (BarText). Flag: false = egyszínű (Color).
    [JsonPropertyName("Flag")] public bool Flag { get; set; } = true;
    [JsonPropertyName("BarText")] public string BarText { get; set; } = "\u25AC\u25AC\u25AC\u25AC\u25AC\u25AC\u25AC";
    [JsonPropertyName("TopColor")] public string TopColor { get; set; } = "#CD2A3E";
    [JsonPropertyName("TextColor")] public string TextColor { get; set; } = "#FFFFFF";
    [JsonPropertyName("BottomColor")] public string BottomColor { get; set; } = "#436F4D";

    // Egyszínű feliratnál (Flag: false) a szín.
    [JsonPropertyName("Color")] public string Color { get; set; } = "#FFD36A";

    // Pályánként a felirat helye, ha ott a szokásos sorrend rossz helyet ad: „oldalfal+ közép N” vagy „oldalfal- közép N”,
    // 2026-12-10 óta „végfal+ N” vagy „végfal- N” is (a kezdőhely mögötti fal; a napló „jelöltek:” sorának nevei; N a padló
    // fölötti magasság). Ezt próbálja először, és az oldalfal előtt álló
    // keskeny tárgy (pl. középső fedezék) mögé is néz. 2026-12-05, am_winterbound (a tulajdonos képe: „ez még mindig rossz
    // helyen van, kerüljön lentebb középre”): az ablakos fal az „−” oldal, a falon kb. 115 és 235 között ablak van, és a
    // felirat 170-re, az ablakra került; a 80 az ablak alatt van (a fal alján 75-ig lábazat).
    // 2026-12-10, am_banana_kat (a tulajdonos képe): a neon tábla a kezdőhely mögötti fehér falra, „végfal+ 170” (a „+” a CT→T
    // irányban, a hosszú alacsony fal ott jobb kéz felől van; a fal előtti zsákrakás fölé). 170-en és 250-en is minden
    // nézőpontból takarta valami (a T melletti láda, a ¼-nél egy tárgy, középen a fedezék), ezért a beállított helyen nincs
    // láthatósági feltétel (BrandGeometry.cs). 200-on a falon egy ferde rész van („ferde fal”), ezért 170.
    [JsonPropertyName("MapSigns")] public Dictionary<string, string> MapSigns { get; set; } = new()
    {
        ["am_winterbound"] = "oldalfal- közép 80",
        ["am_banana_kat"] = "végfal+ 170",
    };

    // Legfeljebb ennyi feliratsor egy pályán (nagyon sok arénánál csak arénánként egy kezdőhely kap feliratot).
    [JsonPropertyName("MaxEntities")] public int MaxEntities { get; set; } = 300;
}

public sealed class ArenaRoundConfig
{
    [JsonPropertyName("Name")] public string Name { get; set; } = "";
    // A fegyverválasztó kategóriája (pl. „rifle”, „pistol”, „egyeb”): a játékos ezen belül kapcsolhatja ki a kört (!guns).
    // Üres: a kör mindig jöhet.
    [JsonPropertyName("Category")] public string Category { get; set; } = "";
    // A kör kulcsa a választóban (üres: a kör fegyvere, pl. „weapon_ak47”). Az egyéb köröknél saját („round_deagle”), hogy
    // a Pistol kör Desert Eagle-jétől külön kapcsolható legyen.
    [JsonPropertyName("Key")] public string Key { get; set; } = "";
    // A kör két elsődleges fegyvere (üres: nincs, pl. pisztolykör); a párbajban mindketten ugyanazt kapják, a kettő közül
    // véletlenül.
    [JsonPropertyName("T")] public string T { get; set; } = "";
    [JsonPropertyName("Ct")] public string Ct { get; set; } = "";
    [JsonPropertyName("TSecondary")] public string TSecondary { get; set; } = "weapon_glock";
    [JsonPropertyName("CtSecondary")] public string CtSecondary { get; set; } = "weapon_usp_silencer";
    // A kör esélye a többihez képest (0 = kimarad; ha mind 0, egyenlő eséllyel).
    [JsonPropertyName("Weight")] public int Weight { get; set; } = 1;
    // Kés a kör fegyvere mellé (false: kés nélkül).
    [JsonPropertyName("Knife")] public bool Knife { get; set; } = true;
    [JsonPropertyName("Armor")] public bool Armor { get; set; } = true;
    [JsonPropertyName("Helmet")] public bool Helmet { get; set; } = true;
}

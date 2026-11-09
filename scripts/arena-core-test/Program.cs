// A saját aréna arénakeresésének és párosításának próbája kamu pályákkal és kamu játékosokkal.
using CS2HUN;
using CS2HUN.Arena;

var fails = 0;
void Check(string name, bool ok, string detail = "")
{
    Console.WriteLine(ok ? $"PASS  {name}" : $"FAIL  {name}  -> {detail}");
    if (!ok) fails++;
}

// --- Arénakeresés ---------------------------------------------------------------------------------------------------
// Kamu aréna-pálya: N aréna egymás mellett (2000 egységenként), mindegyikben 1–2 T és 1–2 CT kezdőpont 900 egységre
// egymással szemben (mint az am_* pályákon).
List<SpawnSpot> Map(int arenas, int perSide, float gap = 2000f, float across = 900f, float jitter = 0f)
{
    var spots = new List<SpawnSpot>();
    var id = 0;
    var random = new Random(7);
    for (var a = 0; a < arenas; a++)
    {
        for (var s = 0; s < perSide; s++)
        {
            float J() => jitter == 0 ? 0 : (float)(random.NextDouble() * 2 - 1) * jitter;
            spots.Add(new SpawnSpot(id++, false, a * gap + s * 120 + J(), J(), 64, 90));
            spots.Add(new SpawnSpot(id++, true, a * gap + s * 120 + J(), across + J(), 64, 270));
        }
    }
    return spots;
}

var one = ArenaLayout.Build(Map(16, 1));
Check("16 aréna, oldalanként 1 kezdőpont: 16 aréna", one.Count == 16, one.Count.ToString());
Check("minden arénában 1 T és 1 CT", one.All(a => a.T.Count == 1 && a.Ct.Count == 1));
Check("az arénák sorszáma 1..16, a pályán elfoglalt hely szerint", one.Select(a => a.Number).SequenceEqual(Enumerable.Range(1, 16))
    && one.Zip(one.Skip(1)).All(p => p.First.T[0].X < p.Second.T[0].X));
var two = ArenaLayout.Build(Map(12, 2));
Check("12 aréna, oldalanként 2 kezdőpont: 12 aréna, mindegyikben 2–2", two.Count == 12 && two.All(a => a.T.Count == 2 && a.Ct.Count == 2), two.Count.ToString());
var noisy = ArenaLayout.Build(Map(20, 2, jitter: 60));
Check("szórt kezdőpontokkal is 20 aréna", noisy.Count == 20 && noisy.All(a => a.T.Count == 2 && a.Ct.Count == 2), noisy.Count.ToString());
Check("egy kezdőpont sem kerül két arénába", noisy.SelectMany(a => a.T.Concat(a.Ct)).Select(s => s.Id).Distinct().Count() == 80);
var onlyCt = ArenaLayout.Build(Map(4, 1).Where(s => s.Ct).ToList());
Check("csak CT kezdőpontok: nincs aréna", onlyCt.Count == 0);
// Egy nagy közös tér (pl. sima pálya): minden kezdőpont egy helyen → legalább egy aréna, minden kezdőponttal.
var single = ArenaLayout.Build(new List<SpawnSpot> { new(0, false, 0, 0, 0, 0), new(1, true, 50, 0, 0, 0), new(2, false, 10, 30, 0, 0), new(3, true, 60, 30, 0, 0) });
Check("egy közös tér: egy aréna, minden kezdőponttal", single.Count == 1 && single[0].T.Count == 2 && single[0].Ct.Count == 2, single.Count.ToString());

// --- Párosítás ------------------------------------------------------------------------------------------------------
var mm = new Matchmaker(rematchWaitMs: 4000);
mm.Enqueue(1, 1000, null, 0);
mm.Enqueue(2, 1500, null, 10);
mm.Enqueue(3, 1020, null, 20);
mm.Enqueue(4, 1480, null, 30);
var pairs = mm.TakePairs(freeArenas: 10, now: 100);
Check("4 várakozó: 2 pár, a hasonló ELO-júak együtt (1000–1020, 1500–1480)",
    pairs.Count == 2 && pairs.Contains((1UL, 3UL)) && pairs.Contains((2UL, 4UL)), string.Join(" ", pairs));
Check("a párba állítottak már nem várakoznak", mm.Count == 0);

mm.Enqueue(1, 1000, null, 0);
mm.Enqueue(2, 1010, null, 0);
mm.Enqueue(3, 1020, null, 0);
mm.Enqueue(4, 1030, null, 0);
pairs = mm.TakePairs(freeArenas: 1, now: 10);
Check("csak 1 szabad aréna: 1 pár, a többiek várnak", pairs.Count == 1 && mm.Count == 2, string.Join(" ", pairs));
mm.Clear();

// Visszavágó: aki most végzett, ne a saját ellenfelét kapja vissza rögtön, ha jön más.
mm.Enqueue(1, 1000, lastOpponent: 2, now: 0);
mm.Enqueue(2, 1000, lastOpponent: 1, now: 0);
pairs = mm.TakePairs(10, now: 1000);
Check("csak az előző ellenfél szabad: 4 mp-ig nem párosítja őket újra", pairs.Count == 0 && mm.Count == 2, string.Join(" ", pairs));
mm.Enqueue(3, 1300, lastOpponent: 4, now: 1500);
mm.Enqueue(4, 1350, lastOpponent: 3, now: 1500);
pairs = mm.TakePairs(10, now: 2000);
Check("ha közben más is végez, új ellenfeleket kapnak (1–3 vagy 1–4, 2–4 vagy 2–3), nem visszavágót",
    pairs.Count == 2 && pairs.All(p => !(p.A + p.B == 3 && Math.Min(p.A, p.B) == 1) && !(Math.Min(p.A, p.B) == 3 && Math.Max(p.A, p.B) == 4)), string.Join(" ", pairs));
mm.Clear();
mm.Enqueue(1, 1000, lastOpponent: 2, now: 0);
mm.Enqueue(2, 1000, lastOpponent: 1, now: 0);
pairs = mm.TakePairs(10, now: 4000);
Check("ha senki más nincs, 4 mp után visszavágó (két játékos is folyamatosan játszhat)", pairs.Count == 1, string.Join(" ", pairs));

// Egy várakozó: nincs pár.
mm.Clear();
mm.Enqueue(9, 1000, null, 0);
Check("egyedül: nincs pár, vár", mm.TakePairs(10, 99999).Count == 0 && mm.Count == 1);
mm.Enqueue(9, 1111, null, 50);
Check("újra beállva a várakozás kezdete marad", mm.TakePairs(10, 0).Count == 0 && mm.Count == 1);

// --- Ki kerül a várakozók közé (ArenaRules.cs) ---
// Az admin !hide-ja (SimpleAdmin css_hide): megöli (a párbaj véget ér), nézőnek (1), majd csapat nélkülire (0) teszi.
const int none = ArenaRules.NoTeam, spec = ArenaRules.Spectator, tTeam = 2, ctTeam = 3;
Check("!hide: nézőnek váltva kikerül a párosításból", ArenaRules.LeavesOnTeamChange(spec));
Check("!hide: csapat nélkülire váltva is kikerül", ArenaRules.LeavesOnTeamChange(none));
Check("!hide: a párbaj vége után (csapat nélkül) nem kerül vissza magától", ArenaRules.Join(none, assignTeam: false) == ArenaJoin.Skip);
Check("néző a párbaj vége után sem kerül vissza magától", ArenaRules.Join(spec, assignTeam: false) == ArenaJoin.Skip);
Check("T↔CT váltás (a párbaj oldala) nem veszi ki a párosításból", !ArenaRules.LeavesOnTeamChange(tTeam) && !ArenaRules.LeavesOnTeamChange(ctTeam));
Check("T-ben vagy CT-ben: a várakozók közé", ArenaRules.Join(tTeam, false) == ArenaJoin.Queue && ArenaRules.Join(ctTeam, false) == ArenaJoin.Queue);
Check("új belépő (még csapat nélkül): csapatot kap és beáll", ArenaRules.AssignOnConnect(none) && ArenaRules.Join(none, true) == ArenaJoin.AssignTeamThenQueue);
Check("új belépő, aki 2 mp-en belül nézőnek ment: nem kap csapatot", !ArenaRules.AssignOnConnect(spec) && ArenaRules.Join(spec, ArenaRules.AssignOnConnect(spec)) == ArenaJoin.Skip);
Check("nézőből maga kér csapatot (jointeam, pl. a !hide vége): beáll", ArenaRules.Join(spec, assignTeam: true) == ArenaJoin.AssignTeamThenQueue);
Check("csak T és CT játszik", ArenaRules.Playing(tTeam) && ArenaRules.Playing(ctTeam) && !ArenaRules.Playing(spec) && !ArenaRules.Playing(none));

// --- A rangok felfedése TAB-ra (RankRevealGate.cs): lenyomáskor és fél mp múlva, nem minden képkockán ---
var gate = new RankRevealGate();
const ulong rupa = 76561198272568412, kopy = 76561198151118618;
Check("nem nyomja a TAB-ot: nincs üzenet", !gate.ShouldReveal(rupa, false, 0));
Check("TAB lenyomva: azonnal megy", gate.ShouldReveal(rupa, true, 1000));
var sentWhileHeld = 0;
for (var t = 1016; t < 1500; t += 16) if (gate.ShouldReveal(rupa, true, t)) sentWhileHeld++;
Check("az első fél mp-ben (30 képkocka) nem megy újra", sentWhileHeld == 0, sentWhileHeld.ToString());
Check("fél mp múlva még egyszer", gate.ShouldReveal(rupa, true, 1500));
sentWhileHeld = 0;
for (var t = 1516; t < 11000; t += 16) if (gate.ShouldReveal(rupa, true, t)) sentWhileHeld++;
Check("utána 10 mp-ig nyomva tartva sem (régen ~600 üzenet)", sentWhileHeld == 0, sentWhileHeld.ToString());
Check("elengedve nincs üzenet", !gate.ShouldReveal(rupa, false, 11016));
Check("újra lenyomva: megint azonnal", gate.ShouldReveal(rupa, true, 11032));
Check("két játékos egymástól függetlenül", gate.ShouldReveal(kopy, true, 11032) && !gate.ShouldReveal(rupa, true, 11048));
gate.Forget(kopy);
Check("kilépés után újra belépve: lenyomáskor megy", gate.ShouldReveal(kopy, true, 20000));

// --- Egy párbaj fegyverei (ArenaLoadout.cs): mindkét játékosnak ugyanaz; csak népszerű fegyverek (a tulajdonos, 2026-11-08) ---
var rounds = ArenaConfig.DefaultRounds();
ArenaRoundConfig R(string name) => rounds.Single(r => r.Name == name);
var rng = new Random(2026);
Check("körök: AK-47, M4, AWP, Scout, Deagle, Kés, Zeus", rounds.Select(r => r.Name).SequenceEqual(new[] { "AK-47", "M4", "AWP", "Scout", "Deagle", "Kés", "Zeus" }));
var allowed = new HashSet<string> { "", "weapon_ak47", "weapon_m4a1_silencer", "weapon_m4a1", "weapon_awp", "weapon_ssg08", "weapon_deagle", "weapon_taser" };
var picks = Enumerable.Range(0, 20000).Select(_ => ArenaLoadouts.PickRound(rounds, rng)).ToList();
var loadouts = picks.Select(r => ArenaLoadouts.Pick(r, 0, 0, rng)).ToList();
Check("csak népszerű fegyverek (AK, M4, AWP, Scout, Deagle, Zeus, kés)", loadouts.All(l => allowed.Contains(l.Primary) && allowed.Contains(l.Secondary)));
double Share(string name) => picks.Count(r => r.Name == name) / 20000.0;
Check("gyakoriság: AK-47 és M4 ~22%, AWP és Scout ~17%, Deagle ~14%", Share("AK-47") is > 0.20 and < 0.24 && Share("M4") is > 0.20 and < 0.24
    && Share("AWP") is > 0.15 and < 0.19 && Share("Scout") is > 0.15 and < 0.19 && Share("Deagle") is > 0.12 and < 0.16,
    string.Join(" ", rounds.Select(r => $"{r.Name}:{Share(r.Name):P1}")));
Check("kés néha (~5%), Zeus ritkán (~3%)", Share("Kés") is > 0.04 and < 0.06 && Share("Zeus") is > 0.02 and < 0.04, $"Kés:{Share("Kés"):P1} Zeus:{Share("Zeus"):P1}");
var m4 = Enumerable.Range(0, 400).Select(_ => ArenaLoadouts.Pick(R("M4"), 0, 0, rng)).ToList();
Check("M4-kör: M4A1-S vagy M4A4 (egy párbajban egy, mindkét félnek), mindkettő előfordul",
    m4.All(l => l.Primary is "weapon_m4a1_silencer" or "weapon_m4a1") && m4.Any(l => l.Primary == "weapon_m4a1") && m4.Any(l => l.Primary == "weapon_m4a1_silencer"));
Check("a puska, az AWP és a Scout mellé Deagle", new[] { "AK-47", "M4", "AWP", "Scout" }.All(n => ArenaLoadouts.Pick(R(n), 0, 0, rng).Secondary == "weapon_deagle"));
Check("Deagle-kör: csak Deagle", ArenaLoadouts.Pick(R("Deagle"), 0, 0, rng) is { Primary: "", Secondary: "weapon_deagle" });
Check("késkör: se elsődleges, se pisztoly (csak a kés)", ArenaLoadouts.Pick(R("Kés"), 0, 0, rng) is { Primary: "", Secondary: "" });
Check("Zeus-kör: Zeus, pisztoly nélkül", ArenaLoadouts.Pick(R("Zeus"), 0, 0, rng) is { Primary: "weapon_taser", Secondary: "" });
Check("nevek: AK-47, M4A1-S, M4A4, Scout, Deagle, Zeus; késkörben üres (a kör neve: Kés)",
    ArenaLoadouts.WeaponName(new("weapon_ak47", "weapon_deagle", ArenaSpecial.None)) == "AK-47"
    && ArenaLoadouts.WeaponName(new("weapon_m4a1_silencer", "", ArenaSpecial.None)) == "M4A1-S"
    && ArenaLoadouts.WeaponName(new("weapon_m4a1", "", ArenaSpecial.None)) == "M4A4"
    && ArenaLoadouts.WeaponName(new("weapon_ssg08", "", ArenaSpecial.None)) == "Scout"
    && ArenaLoadouts.WeaponName(new("", "weapon_deagle", ArenaSpecial.None)) == "Deagle"
    && ArenaLoadouts.WeaponName(new("weapon_taser", "", ArenaSpecial.None)) == "Zeus"
    && ArenaLoadouts.WeaponName(new("", "", ArenaSpecial.None)) == "");
Check("0 súly kimarad, ha mind 0: egyenlő eséllyel", Enumerable.Range(0, 200).All(_ => ArenaLoadouts.PickRound(new List<ArenaRoundConfig>
    { new() { Name = "a", Weight = 0 }, new() { Name = "b", Weight = 3 } }, rng).Name == "b")
    && Enumerable.Range(0, 200).Select(_ => ArenaLoadouts.PickRound(new List<ArenaRoundConfig> { new() { Name = "a", Weight = 0 }, new() { Name = "b", Weight = 0 } }, rng).Name).Distinct().Count() == 2);

// --- Különleges kör: noscope csak mesterlövész-fegyvernél, csak fejlövés csak lőfegyveres körben; ritkán ---
Check("noscope 100%-kal: AWP- és Scout-körben mindig", Enumerable.Range(0, 50).All(_ => ArenaLoadouts.Pick(R("AWP"), 1, 0, rng).Special == ArenaSpecial.NoScope
    && ArenaLoadouts.Pick(R("Scout"), 1, 0, rng).Special == ArenaSpecial.NoScope));
Check("noscope 100%-kal sem puskánál, Deagle-nél", Enumerable.Range(0, 200).All(_ => ArenaLoadouts.Pick(R("AK-47"), 1, 0, rng).Special != ArenaSpecial.NoScope
    && ArenaLoadouts.Pick(R("Deagle"), 1, 0, rng).Special != ArenaSpecial.NoScope));
Check("0 eséllyel nincs különleges kör", Enumerable.Range(0, 200).All(_ => ArenaLoadouts.Pick(R("AWP"), 0, 0, rng).Special == ArenaSpecial.None
    && ArenaLoadouts.Pick(R("AK-47"), 0, 0, rng).Special == ArenaSpecial.None));
Check("csak fejlövés 100%-kal: puskánál és Deagle-nél mindig", Enumerable.Range(0, 50).All(_ => ArenaLoadouts.Pick(R("AK-47"), 0, 1, rng).Special == ArenaSpecial.HeadshotOnly
    && ArenaLoadouts.Pick(R("Deagle"), 0, 1, rng).Special == ArenaSpecial.HeadshotOnly));
Check("csak fejlövés 100%-kal sem kés- és Zeus-körben", Enumerable.Range(0, 50).All(_ => ArenaLoadouts.Pick(R("Kés"), 0, 1, rng).Special == ArenaSpecial.None
    && ArenaLoadouts.Pick(R("Zeus"), 0, 1, rng).Special == ArenaSpecial.None));
var defaults = new ArenaConfig();
var awpSpecials = Enumerable.Range(0, 10000).Select(_ => ArenaLoadouts.Pick(R("AWP"), defaults.NoScopeChance, defaults.HeadshotOnlyChance, rng).Special).ToList();
var noScopeShare = awpSpecials.Count(s => s == ArenaSpecial.NoScope) / 10000.0;
Check("alapbeállítással az AWP-párbajok ~20%-a noscope (ritkán)", noScopeShare is > 0.17 and < 0.23, noScopeShare.ToString("P1"));
var rifleSpecials = Enumerable.Range(0, 10000).Select(_ => ArenaLoadouts.Pick(R("AK-47"), defaults.NoScopeChance, defaults.HeadshotOnlyChance, rng).Special).ToList();
var headshotShare = rifleSpecials.Count(s => s == ArenaSpecial.HeadshotOnly) / 10000.0;
Check("alapbeállítással a puska-párbajok ~7%-a csak fejlövés", headshotShare is > 0.05 and < 0.09, headshotShare.ToString("P1"));
Check("hibás esély (2, -1): 0 és 1 közé vágva", ArenaLoadouts.Pick(R("AWP"), 2, -1, rng).Special == ArenaSpecial.NoScope
    && ArenaLoadouts.Pick(R("AK-47"), -1, -1, rng).Special == ArenaSpecial.None);
Check("a régi foltok törlése párbajonként alapból be (ClearDecals)", defaults.ClearDecals);

// --- Admin és VIP kiemelése (PlayerRoles.cs) ---
Check("Discord-tulajdonos: TULAJ", PlayerRoles.Resolve("tulajdonos", false, false, false) == PlayerRole.Owner);
Check("Discord-admin (FőAdmin, Admin, Próbaidős): ADMIN, akkor is, ha VIP-rangja is van", new[] { "foadmin", "admin", "probaidos" }.All(r => PlayerRoles.Resolve(r, false, false, true) == PlayerRole.Admin));
Check("admins.json-tulajdonos (@css/root): TULAJ", PlayerRoles.Resolve(null, true, true, false) == PlayerRole.Owner);
Check("SimpleAdmin-admin (@css/generic): ADMIN", PlayerRoles.Resolve(null, false, true, false) == PlayerRole.Admin);
Check("VIP-rangú, nem admin: VIP", PlayerRoles.Resolve(null, false, false, true) == PlayerRole.Vip);
Check("se admin, se VIP: nincs kiemelés", PlayerRoles.Resolve(null, false, false, false) == PlayerRole.None);

// --- !ws: a kézben lévő fegyver skinjei (SkinCatalog.cs, a WeaponPaints skins_hu.json-jának alakjában) ---
var skinJson = """
[
  { "weapon_defindex": 7, "weapon_name": "weapon_ak47", "paint": 0, "paint_name": "AK-47 | Alap" },
  { "weapon_defindex": 7, "weapon_name": "weapon_ak47", "paint": 180, "image": "x", "paint_name": "AK-47 | Tűzkígyó" },
  { "weapon_defindex": 7, "weapon_name": "weapon_ak47", "paint": "282", "paint_name": "AK-47 | Redline" },
  { "weapon_defindex": 7, "weapon_name": "weapon_ak47", "paint": 180, "paint_name": "AK-47 | Tűzkígyó (másodszor)" },
  { "weapon_defindex": 9, "weapon_name": "weapon_awp", "paint": 344, "paint_name": "AWP | Dragon Lore" },
  { "weapon_defindex": 507, "weapon_name": "weapon_knife_karambit", "paint": 38, "paint_name": "★ Karambit | Fade" },
  { "weapon_defindex": 61, "weapon_name": "weapon_usp_silencer", "paint": 0, "paint_name": "" },
  { "weapon_name": "hibás sor" }
]
""";
var catalog = SkinCatalog.Parse(skinJson);
Check("skinlista: a hibás, üres és 0-s (gyári) sorok kimaradnak", catalog.Count == 5 && catalog.All(s => s.Paint > 0), catalog.Count.ToString());
var ak = SkinCatalog.ForWeapon(catalog, 7);
Check("AK-47 a kézben: csak az AK skinjei, egy festék egyszer, a fájl sorrendjében", ak.Select(s => s.Paint).SequenceEqual(new[] { 180, 282 }), string.Join(",", ak.Select(s => s.Paint)));
Check("a menü címe a fegyver neve (AK-47), a sorokban csak a skin neve", SkinCatalog.WeaponTitle(ak) == "AK-47" && SkinCatalog.ShortName(ak[0].PaintName) == "Tűzkígyó");
var knife = SkinCatalog.ForWeapon(catalog, 507);
Check("kés a kézben: a kés típusának (Karambit) skinjei", knife.Count == 1 && SkinCatalog.WeaponTitle(knife) == "★ Karambit" && SkinCatalog.ShortName(knife[0].PaintName) == "Fade");
Check("fegyver, amihez nincs skin: üres lista (a játékos a !skins-t kapja)", SkinCatalog.ForWeapon(catalog, 31).Count == 0);
Check("nem tömb vagy üres fájl: üres lista", SkinCatalog.Parse("{}").Count == 0 && SkinCatalog.Parse("[]").Count == 0);

// --- Különleges kör felirata (ArenaBanner.cs): animált képkockák középen (a tulajdonos, 2026-11-09) ---
var banner = ArenaBanner.Frames("KÜLÖNLEGES KÖR", "NOSCOPE KÖR", "A távcső nem nyílik – csípőből lőj!", "Aréna 3 · AWP");
Check("felirat: a belépő, a lüktetés és a záró kocka (6 + 8 + 1)", banner.Count == 15, banner.Count.ToString());
Check("felirat: az első kocka azonnal, utána egyre később (időrendben)", banner[0].AtMs == 0 && banner.Zip(banner.Skip(1)).All(p => p.Second.AtMs > p.First.AtMs));
Check("felirat: kb. 2,6 mp alatt fut le", banner[^1].AtMs is >= 2400 and <= 3000, banner[^1].AtMs.ToString());
Check("felirat: kicsiből nagyra nő (fontSize-s → fontSize-xl)", banner[0].Html.Contains("fontSize-s") && banner[3].Html.Contains("fontSize-xl"));
Check("felirat: minden kockán ott a kör neve", banner.All(f => f.Html.Contains("NOSCOPE KÖR")));
Check("felirat: a lüktetésben a szabály és a párbaj adatai is", banner.Skip(6).All(f => f.Html.Contains("csípőből") && f.Html.Contains("Aréna 3")));
Check("felirat: a köztes kockák 1 mp-ig, az utolsó 4 mp-ig marad kint", banner.Take(banner.Count - 1).All(f => f.Seconds == 1) && banner[^1].Seconds == 4);
Check("felirat: a játékosnévben a < > nem töri meg a HTML-t", ArenaBanner.Safe("<b>Rupa</b>") == "‹b›Rupa‹/b›");

Console.WriteLine(fails == 0 ? "Minden próba rendben." : $"{fails} hiba");
return fails == 0 ? 0 : 1;

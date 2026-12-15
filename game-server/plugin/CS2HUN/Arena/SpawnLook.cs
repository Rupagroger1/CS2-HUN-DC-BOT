// Kesztyű és modell újraéledéskor (2026-12-14, a tulajdonos: „újraéledéskor a fegyver kétszer kerül előhúzásra … a
// szerver indulása óta jelen van … keresd meg a probléma valódi kiváltó okát … szüntesd meg a hiba forrását”).
//
// A tulajdonos 21:34-es videóján (újraéledő győztes, SSG 08) az első előhúzásnál sötét, alap kesztyű látszik, a
// másodiknál már a saját fehér-türkiz kesztyűje; a szerver mindkét videón egy elővételt látott (item_equip). A második
// előhúzást a játékos gépe csinálja, amikor a kesztyűt, és vele a kezet újraépíti. Ennek az oka a WeaponPaints
// születéskori kesztyű-rátétele (build-466, OnPlayerSpawn → GivePlayerGloves): minden újraéledéskor törli a kesztyű
// festését, 0,08 mp múlva új tárgy-azonosítóval (ItemID) újraírja, „lastinv”-et küld, és a testrészt (first_or_third_person)
// 0-ra, 0,2 mp múlva 1-re állítja, akkor is, ha a játékoson az előző életben már pontosan ez a kesztyű volt (a játék a
// Respawn alatt lenullázza, lásd SpawnLookNow). Az új azonosítójú kesztyűt a
// gép új tárgyként kezeli, és a kezet a fegyver előhúzása után építi újra. A WeaponPaints legújabb kiadása is így csinálja,
// ezért a frissítése nem segítene. A korábbi javítások (#380–#402) a fegyverek időzítését és a győztes kezelését
// változtatták; a kesztyű újraírása mindvégig megmaradt.
//
// Ezért a WeaponPaints születéskori eseménykezelője helyett ez fut (WeaponPaintsBridge.TakeOverSpawn): a zenekészlet, az
// ügynökmodell és a kitűző ugyanúgy, minden születéskor (a WeaponPaints saját függvényeivel; a játék a születés után a
// csapat alapmodelljét teszi a testre, ezért az ügynököt mindig újra kell adni: 2026-12-14 este, amikor csak „más modell”
// esetén adtuk, minden második életben az alapmodell maradt), a kesztyű pedig (ArenaRules.GloveAtSpawn):
//   - megtartva: a testen még az a tárgy van (típus, tárgy-azonosító), amit a WeaponPaints legutóbb ráírt, és ugyanaz a
//     kinézet jár (feljegyzés: _gloveRecord, fél másodperccel az írás után): a kesztyűhöz senki nem nyúl; ha csak a modell
//     beépített kesztyűjét rejtő testrész-beállítás (first_or_third_person) állt vissza, az újra 1 lesz (ahogy a ready-up
//     plugin teszi a már rajta lévő kesztyűnél); ha a modell más lett (oldalváltás, ügynök), a beépített kesztyű rejtve;
//   - újraírva: más kesztyű jár, vagy nincs feljegyzés (első újraéledés, másik oldalon más kesztyű, új választás), vagy a
//     festést le kell venni: a WeaponPaints a régi módon.
// A #407 (2026-12-14 délután) ugyanezt a festés-tulajdonságok kiolvasásával próbálta, de a CounterStrikeSharp azokat nem
// tudja kiolvasni (kivételt dob), így minden újraéledés „újraírva” lett, és a fegyverek 1 mp-cel később jöttek. Most a
// tulajdonságoknak csak a darabszáma kell, a többi a saját feljegyzésünk; a várakozás sosem több, mint a #407 előtt.
// A döntés, a modell és a testrész-maszk fél másodperc múlva a naplóba kerül („a WeaponPaints kesztyűje újraéledéskor: …”,
// a console Fegyverkiosztás része mutatja; döntésfajtánként a pálya első 8-a, és minden, ahol a megtartott kesztyű közben
// mégis megváltozott); percenként az összesítő. A születéstől a kiosztás utánig képkockánként: DrawTimeline.cs.
// 2026-12-15: a tulajdonos szerint a dupla előhúzás kesztyű nélkül is előjön (a weboldalon levett kesztyűvel – bár a
// weboldali változás akkor még nem mindig jutott be, SkinSync.cs), így a kesztyű nem az egyetlen ok: a többi feltevést a
// !huzas próba választja szét (DrawProbe.cs).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // Nem null: a WeaponPaints születéskori eseménykezelője helyett a CS2HUN dönt (TuneWeaponPaints).
    private WeaponPaintsBridge.SpawnParts? _spawnLook;
    private bool _spawnLookWarned;
    // A test modellje és testrész-maszkja az előző újraéledés végén (fél másodperccel utána), játékosonként.
    private readonly Dictionary<ulong, (string Model, ulong? Mask)> _lookEnd = new();
    // Amit a WeaponPaints legutóbb ráírt (fél másodperccel az írás után mérve), játékosonként (ArenaRules.GloveRecord).
    private readonly Dictionary<ulong, ArenaRules.GloveRecord> _gloveRecord = new();
    // A legutóbbi döntés játékosonként (az elővételek naplósorába, DeployWatch.cs).
    private readonly Dictionary<ulong, ArenaRules.GloveStep> _lookStep = new();
    // Hányadik újraéledés (a fél másodperces ellenőrzés csak a sajátját nézi).
    private readonly Dictionary<ulong, long> _lookSerial = new();
    private long _lookSerials;
    // A percenkénti összesítőbe (ReportArena).
    private int _gloveKept, _gloveNewModel, _gloveApplied, _gloveRestored;
    // Döntésfajtánként (megtartva; testrész vissza; új modellel; újraírva vagy levéve) a pálya első pár újraéledése kerül a
    // naplóba, meg minden, ahol a megtartott kesztyű közben mégis megváltozott: a console csak a nap utolsó 40 sorát
    // mutatja, a „dupla előhúzás” sorok ne szoruljanak ki. A darabszámok a percenkénti sorban (ReportArena).
    private const int LookSamples = 8;
    private readonly Dictionary<ArenaRules.GloveStep, int> _lookSamplesLogged = new();
    private long _lookLogMinute;
    private int _lookLogCount;

    // A TuneWeaponPaints hívja (betöltés után és minden pálya elején).
    private void TakeOverSpawnLook()
    {
        var parts = WeaponPaintsBridge.TakeOverSpawn();
        if (parts != null)
        {
            if (_spawnLook == null || !ReferenceEquals(_spawnLook.Instance, parts.Instance))
                Logger.LogInformation("CS2HUN: a WeaponPaints születéskori kesztyű-újraírása kivéve: a kesztyűhöz csak akkor nyúl, ha más jár (a fegyver egyszer kerül elő).");
            _spawnLook = parts;
            _spawnLookWarned = false;
            return;
        }
        // Nem sikerült (a WeaponPaints nem érhető el így, vagy a kezelője bent maradt): a WeaponPaints a sajátját futtatja,
        // a CS2HUN-é nem csinál semmit (különben kétszer történne).
        _spawnLook = null;
        if (_spawnLookWarned) return;
        _spawnLookWarned = true;
        Logger.LogWarning("CS2HUN: a WeaponPaints születéskori kesztyű-újraírását nem sikerült átvenni; minden újraéledéskor újraírja a kesztyűt (a fegyver kétszer kerülhet elő).");
    }

    // A CS2HUN leállásakor a WeaponPaints visszakapja a sajátját.
    private void GiveBackSpawnLook()
    {
        if (_spawnLook is { } parts) WeaponPaintsBridge.GiveBackSpawn(parts);
        _spawnLook = null;
    }

    // Pálya elején: új testek, a régi adatok nem érvényesek.
    private void ResetSpawnLook()
    {
        _lookEnd.Clear();
        _gloveRecord.Clear();
        _timelines.Clear();
        _lookStep.Clear();
        _lookSerial.Clear();
        _lookSamplesLogged.Clear();
    }

    private void ForgetSpawnLook(ulong id)
    {
        _lookEnd.Remove(id);
        _gloveRecord.Remove(id);
        _lookStep.Remove(id);
        _lookSerial.Remove(id);
    }

    // A WeaponPaints OnPlayerSpawn-ja helyett (ugyanabban a sorrendben: zenekészlet, ügynök, a következő képkockán kesztyű,
    // kitűző). A döntés itt, születéskor; a párbaj fegyvereinek ideje (Duel.LoadoutDelay) is itt nő, ha kell: az Equip a
    // következő képkockán olvassa, mindkét játékos születése után.
    private void OnSpawnLook(EventPlayerSpawn @event)
    {
        var parts = _spawnLook;
        if (parts == null) return;
        if (!WeaponPaintsBridge.StillCurrent(parts))
        {
            // A WeaponPaints újratöltődött: az új példánytól is átvesszük (ha nem sikerül, az új a sajátját futtatja).
            TakeOverSpawnLook();
            if ((parts = _spawnLook) == null) return;
        }
        var player = @event.Userid;
        if (player is not { IsValid: true } || !parts.Enabled()) return;
        if (player.PlayerPawn.Value is not { IsValid: true } pawn) return;
        var id = ArenaId(player);
        var team = player.Team;
        parts.MusicKit(player);
        var modelAtSpawn = ModelOf(pawn);
        var maskAtSpawn = MaskOf(pawn);
        var agent = WeaponPaintsBridge.WantedAgent(player.Slot, team);
        var newAgent = agent != null && !ArenaRules.SameModel(agent, modelAtSpawn);
        // A WeaponPaints a következő képkockán állítja be (SetModel), minden születéskor: a játék a születés után a csapat
        // alapmodelljét teszi a testre (a születés pillanatában még az előző élet modellje látszik).
        parts.Agent(player);
        var worn = WornGloveOf(pawn);
        var wanted = WeaponPaintsBridge.WantedGlove(player.Slot, team);
        var known = _lookEnd.TryGetValue(id, out var end);
        var sameModel = known && ArenaRules.SameModel(end.Model, modelAtSpawn);
        var sameMask = known && end.Mask is not null && end.Mask == maskAtSpawn;
        var change = ArenaRules.LookChangeAt(newAgent, known, sameModel, sameMask);
        ArenaRules.GloveRecord? record = _gloveRecord.TryGetValue(id, out var r) ? r : null;
        var step = ArenaRules.GloveAtSpawn(worn, wanted, record, change);
        _lookStep[id] = step;
        // A párbaj, amelyikbe most kerül (Place); ha a születés valamiért a helyére tevés után jönne, a folyamatban lévő.
        var duel = _placeOnSpawn.TryGetValue(id, out var place) ? place.Duel : _duelOf.TryGetValue(id, out var current) && !current.Over ? current : null;
        if (duel != null) duel.LoadoutDelay = Math.Max(duel.LoadoutDelay, ArenaRules.LoadoutDelayAfter(step));
        var serial = ++_lookSerials;
        _lookSerial[id] = serial;
        var why = newAgent ? "ügynök" : !known ? "nincs előző adat" : !sameModel ? "oldalváltás vagy más modell"
            : !sameMask ? "a testrész-beállítás visszaállt" : "";
        Server.NextFrame(() => ArenaSafely(() => ApplySpawnLook(player, id, serial, step, worn, wanted, why, modelAtSpawn, maskAtSpawn)));
        parts.Pin(player);
    }

    // A test állapota közvetlenül az újraélesztés előtt (Place): a kesztyű, a kesztyű-váltás számlálója
    // (m_nEconGlovesChanged), és hányadik születési döntésnél tartunk (ebből látszik, hogy a Respawn alatt lefutott-e).
    private readonly record struct PriorLook(ArenaRules.WornGlove Glove, byte GlovesChanged, long Serial, bool Known);

    private PriorLook PriorLookOf(CCSPlayerController player, ulong id)
    {
        var serial = _lookSerial.TryGetValue(id, out var s) ? s : 0;
        if (!player.IsValid || player.PlayerPawn.Value is not { IsValid: true } pawn) return new PriorLook(default, 0, serial, false);
        return new PriorLook(WornGloveOf(pawn), pawn.EconGlovesChanged, serial, true);
    }

    // Rögtön az újraélesztés után, ugyanabban a szerver-képkockában (Place, a Respawn után). A képkockánkénti idővonal
    // (2026-12-15, a tulajdonos próbája, am_winterbound és am_nuke_kat) szerint a játék a Respawn alatt, a player_spawn
    // esemény UTÁN a testre a csapat alapmodelljét teszi (ctm_sas), a kesztyűt lenullázza (típus, tárgy-azonosító 0), és a
    // kesztyű-váltás számlálóját (m_nEconGlovesChanged) eggyel lépteti. A WeaponPaints újabb változatának állítása („the
    // pawn keeps it across respawns”) nálunk nem igaz: a „megtartott” életekben így nem volt saját kesztyű, és a játékos
    // gépe minden életben modell- és kesztyűváltást kapott (ebből építi a kezet). Ezért itt, mielőtt a képkocka a gépre
    // menne, minden visszakerül, ami az előző életben volt: az ügynök (SetModel), a beépített kesztyű rejtése, a megtartott
    // kesztyű ugyanazzal a tárgy-azonosítóval és festéssel (a WeaponPaints tulajdonság-írójával), és a számláló az előző
    // értékére. A gép így nem lát változást. Ha a kesztyű más lesz (Apply), azt a WeaponPaints írja, a régi módon.
    private void SpawnLookNow(CCSPlayerController player, ulong id, PriorLook prior)
    {
        if (_spawnLook is not { } parts || !player.IsValid || player.IsBot || !player.PawnIsAlive || !parts.Enabled()) return;
        if (player.PlayerPawn.Value is not { IsValid: true } pawn) return;
        var team = player.Team;
        var agent = WeaponPaintsBridge.WantedAgent(player.Slot, team);
        var wanted = WeaponPaintsBridge.WantedGlove(player.Slot, team);
        if (agent != null && !ArenaRules.SameModel(agent, ModelOf(pawn)))
        {
            pawn.SetModel(agent);
            MarkTimeline(id, "ügynök rögtön");
        }
        // A születési döntés ennél a Respawn-nál futott-e (OnSpawnLook, a player_spawn alatt).
        var decided = _lookSerial.TryGetValue(id, out var serial) && serial != prior.Serial && _lookStep.TryGetValue(id, out _);
        var step = decided ? _lookStep[id] : ArenaRules.GloveStep.Apply;
        var now = WornGloveOf(pawn);
        if (decided && prior.Known && (step is ArenaRules.GloveStep.Keep or ArenaRules.GloveStep.KeepHands or ArenaRules.GloveStep.KeepNewModel)
            && _gloveRecord.TryGetValue(id, out var record) && prior.Glove.Def == record.Def && prior.Glove.ItemId == record.ItemId)
        {
            if (!ArenaRules.StillWears(now, record, record.Look))
            {
                if (!RestoreGlove(pawn, record, prior.Glove.AccountId))
                {
                    // Nem sikerült visszaírni: a WeaponPaints írja újra (a régi mód), a következő születéskor újra feljegyezzük.
                    _lookStep[id] = ArenaRules.GloveStep.Apply;
                    _gloveRecord.Remove(id);
                    parts.Gloves(player);
                    MarkTimeline(id, "kesztyű: visszaírás nem sikerült, WeaponPaints");
                    return;
                }
                _gloveRestored += 1;
            }
            pawn.EconGlovesChanged = prior.GlovesChanged;
            HideModelGloves(pawn);
            MarkTimeline(id, "kesztyű vissza");
            return;
        }
        if (wanted is null && prior.Known && prior.Glove.Def == 0 && now.Def == 0 && pawn.EconGlovesChanged != prior.GlovesChanged)
        {
            // Nincs kesztyű-skinje, és nem is volt rajta: a számláló léptetése csak a kéz fölösleges újraépítése lenne.
            pawn.EconGlovesChanged = prior.GlovesChanged;
            MarkTimeline(id, "számláló vissza");
            return;
        }
        if (wanted != null) HideModelGloves(pawn);
    }

    // A megtartott kesztyű vissza a testre, ahogy a WeaponPaints írta (GivePlayerGloves): típus, tárgy-azonosító, festés,
    // minta, kopás (a hálózati és a belső tulajdonságlistába is), kész. false: a WeaponPaints tulajdonság-írója nem érhető el.
    private static bool RestoreGlove(CCSPlayerPawn pawn, ArenaRules.GloveRecord record, uint accountId)
    {
        if (WeaponPaintsBridge.AttributeSetter() is not { } set) return false;
        var item = pawn.EconGloves;
        item.ItemDefinitionIndex = record.Def;
        item.ItemID = record.ItemId;
        item.ItemIDLow = (uint)(record.ItemId & 0xFFFFFFFF);
        item.ItemIDHigh = (uint)(record.ItemId >> 32);
        item.AccountID = accountId;
        item.NetworkedDynamicAttributes.Attributes.RemoveAll();
        set(item.NetworkedDynamicAttributes.Handle, "set item texture prefab", record.Look.Paint);
        set(item.NetworkedDynamicAttributes.Handle, "set item texture seed", record.Look.Seed);
        set(item.NetworkedDynamicAttributes.Handle, "set item texture wear", record.Look.Wear);
        item.AttributeList.Attributes.RemoveAll();
        set(item.AttributeList.Handle, "set item texture prefab", record.Look.Paint);
        set(item.AttributeList.Handle, "set item texture seed", record.Look.Seed);
        set(item.AttributeList.Handle, "set item texture wear", record.Look.Wear);
        item.Initialized = true;
        return true;
    }

    private void ApplySpawnLook(CCSPlayerController player, ulong id, long serial, ArenaRules.GloveStep step,
        ArenaRules.WornGlove worn, ArenaRules.GloveLook? wanted, string why, string modelAtSpawn, ulong? maskAtSpawn)
    {
        if (!player.IsValid || !player.PawnIsAlive || player.PlayerPawn.Value is not { IsValid: true } pawn) return;
        if (!_lookSerial.TryGetValue(id, out var current) || current != serial) return;
        switch (step)
        {
            case ArenaRules.GloveStep.Keep:
            case ArenaRules.GloveStep.KeepHands:
            case ArenaRules.GloveStep.KeepNewModel:
                // A kesztyű marad; a modell beépített kesztyűje rejtve. A játék a születés után a csapat alapmodelljét teszi
                // a testre, a WeaponPaints a következő képkockán az ügynököt: a modellcsere a testrész-beállítást is
                // visszaállíthatja, ezért a megtartott kesztyűnél is (Keep). Ha az új modell ebben a képkockában még nem
                // töltődött be, a beállítás elmaradhat: 0,15 mp múlva még egyszer (ugyanarra az értékre már nem küld semmit).
                HideModelGloves(pawn);
                After(0.15f, () => ArenaSafely(() =>
                {
                    if (player.IsValid && player.PawnIsAlive && _lookSerial.TryGetValue(id, out var again) && again == serial
                        && player.PlayerPawn.Value is { IsValid: true } later)
                        HideModelGloves(later);
                }));
                break;
            case ArenaRules.GloveStep.Apply:
            case ArenaRules.GloveStep.Strip:
                // A régi mód: a WeaponPaints írja újra (vagy veszi le).
                _spawnLook?.Gloves(player);
                break;
        }
        if (player.IsBot) return;
        switch (step)
        {
            case ArenaRules.GloveStep.Keep:
            case ArenaRules.GloveStep.KeepHands: _gloveKept += 1; break;
            case ArenaRules.GloveStep.KeepNewModel: _gloveNewModel += 1; break;
            case ArenaRules.GloveStep.Apply:
            case ArenaRules.GloveStep.Strip: _gloveApplied += 1; break;
        }
        // Fél másodperc múlva (a WeaponPaints időzítői, 0,08 + 0,2 mp, ekkor már lefutottak): a modell és a maszk feljegyezve,
        // és a naplóba.
        After(0.5f, () => ArenaSafely(() => FinishSpawnLook(player, id, serial, step, worn, wanted, why, modelAtSpawn, maskAtSpawn)));
    }

    private void FinishSpawnLook(CCSPlayerController player, ulong id, long serial, ArenaRules.GloveStep step,
        ArenaRules.WornGlove worn, ArenaRules.GloveLook? wanted, string why, string modelAtSpawn, ulong? maskAtSpawn)
    {
        if (!player.IsValid || !player.PawnIsAlive || player.PlayerPawn.Value is not { IsValid: true } pawn) return;
        if (!_lookSerial.TryGetValue(id, out var current) || current != serial) return;
        var model = ModelOf(pawn);
        var mask = MaskOf(pawn);
        _lookEnd[id] = (model, mask);
        var now = WornGloveOf(pawn);
        // Megtartott kesztyűnél: ugyanaz maradt-e (típus, tárgy-azonosító). Ha nem, valami más is írja: a feljegyzés törölve
        // (a következő születéskor újraírja). Újraírásnál: ez az új feljegyzés.
        var kept = step is ArenaRules.GloveStep.Keep or ArenaRules.GloveStep.KeepHands or ArenaRules.GloveStep.KeepNewModel;
        ArenaRules.GloveRecord? before = _gloveRecord.TryGetValue(id, out var r) ? r : null;
        var changed = kept && (wanted is not { } look || !ArenaRules.StillWears(now, before, look));
        var after = step switch
        {
            ArenaRules.GloveStep.Apply => ArenaRules.RecordAfterWrite(now, wanted),
            _ when kept && !changed => before,
            _ => null,
        };
        if (after is { } keep) _gloveRecord[id] = keep;
        else _gloveRecord.Remove(id);
        if (step == ArenaRules.GloveStep.None) return;
        var kind = step == ArenaRules.GloveStep.Strip ? ArenaRules.GloveStep.Apply : step;
        var logged = _lookSamplesLogged.GetValueOrDefault(kind);
        if (!changed && logged >= LookSamples) return;
        if (!LookLogBudget()) return;
        if (!changed) _lookSamplesLogged[kind] = logged + 1;
        var what = step switch
        {
            ArenaRules.GloveStep.Keep => "megtartva, a testen már ez volt, a modell sem változott",
            ArenaRules.GloveStep.KeepHands => $"megtartva ({why}): a kesztyű ugyanaz, a beépített kesztyű újra rejtve",
            ArenaRules.GloveStep.KeepNewModel => $"megtartva, új modellel ({why}): a kesztyű ugyanaz, a beépített kesztyű rejtve",
            ArenaRules.GloveStep.Apply => before is null ? "újraírja a WeaponPaints (nincs feljegyzés: első újraéledés vagy előtte más volt)" : "újraírja a WeaponPaints (más kesztyű jár, vagy közben más tárgy került rá)",
            _ => "leveszi a WeaponPaints (ezen az oldalon nincs kesztyűje)",
        };
        Logger.LogInformation("CS2HUN: a WeaponPaints kesztyűje újraéledéskor: {Name} ({Map}, {Team}): {What}; volt: {Worn}, kell: {Wanted}, most: {Now}{Changed}; modell: {Model}{ModelChange}; testrész-maszk születéskor {MaskSpawn}, utána {Mask}.",
            player.PlayerName, Server.MapName, player.Team == CsTeam.CounterTerrorist ? "CT" : "T", what, Describe(worn), Describe(wanted), Describe(now),
            changed ? " – A KESZTYŰ KÖZBEN MEGVÁLTOZOTT" : after is null && step == ArenaRules.GloveStep.Apply ? " (nem jegyezhető fel: a következő születéskor is újraírja)" : "", model, ArenaRules.SameModel(model, modelAtSpawn) ? "" : $" (születéskor: {modelAtSpawn})",
            Hex(maskAtSpawn), Hex(mask));
    }

    // A modell beépített kesztyűje rejtve (first_or_third_person 1: thirdperson_hide_default_gloves), ahogy a WeaponPaints is
    // állítja (SetBodygroup bemenet: a CT-modelleken a testrész-maszk bitjei mások).
    private static void HideModelGloves(CCSPlayerPawn pawn) => pawn.AcceptInput("SetBodygroup", value: "first_or_third_person,1");

    // Percenként legfeljebb 15 sor (mint a többi előhúzás-sor).
    private bool LookLogBudget()
    {
        var minute = NowMs / 60_000;
        if (minute != _lookLogMinute)
        {
            _lookLogMinute = minute;
            _lookLogCount = 0;
        }
        return ++_lookLogCount <= 15;
    }

    private static ArenaRules.WornGlove WornGloveOf(CCSPlayerPawn pawn)
    {
        try
        {
            var item = pawn.EconGloves;
            // Csak a darabszám: a NetworkedVector elemeit a CounterStrikeSharp nem adja ki (ArenaRules.WornGlove).
            return new ArenaRules.WornGlove(item.ItemDefinitionIndex, item.ItemID, item.AccountID, item.Initialized,
                item.NetworkedDynamicAttributes.Attributes.Count);
        }
        catch (Exception)
        {
            // Nem olvasható: mintha nem lenne rajta (a döntés a WeaponPaints-re hagyja).
            return new ArenaRules.WornGlove(0, 0, 0, false, 0);
        }
    }

    private static string ModelOf(CCSPlayerPawn pawn)
    {
        try
        {
            return pawn.CBodyComponent?.SceneNode?.GetSkeletonInstance()?.ModelState.ModelName ?? "";
        }
        catch (Exception)
        {
            return "";
        }
    }

    private static ulong? MaskOf(CCSPlayerPawn pawn)
    {
        try
        {
            return pawn.CBodyComponent?.SceneNode?.GetSkeletonInstance()?.ModelState.MeshGroupMask;
        }
        catch (Exception)
        {
            return null;
        }
    }

    private static string Hex(ulong? mask) => mask is { } m ? $"0x{m:X}" : "?";

    private static string Describe(ArenaRules.WornGlove glove)
    {
        if (glove.Def == 0) return "nincs kesztyű";
        return $"kesztyű {glove.Def} [{(glove.Attributes == 0 ? "festés nélkül" : $"{glove.Attributes} tulajdonság")}] ItemID {glove.ItemId}{(glove.AccountId != 0 ? ", saját (Steam)" : "")}{(glove.Initialized ? "" : ", nem kész")}";
    }

    private static string Describe(ArenaRules.GloveLook? look) =>
        look is { } l ? $"kesztyű {l.Def} [festés {l.Paint}, minta {l.Seed}, kopás {l.Wear:0.###}]" : "nincs kesztyű";

    // Az elővételek naplósorába: mi történt a kesztyűvel ennél az újraéledésnél.
    private string SpawnLookName(ulong id) =>
        _spawnLook == null ? "a WeaponPaints újraírta (régi mód)"
        : !_lookStep.TryGetValue(id, out var step) ? "-"
        : step switch
        {
            ArenaRules.GloveStep.None => "nincs",
            ArenaRules.GloveStep.Keep => "megtartva",
            ArenaRules.GloveStep.KeepHands => "megtartva, testrész vissza",
            ArenaRules.GloveStep.KeepNewModel => "megtartva, új modellel",
            ArenaRules.GloveStep.Apply => "újraírva",
            _ => "levéve",
        };
}

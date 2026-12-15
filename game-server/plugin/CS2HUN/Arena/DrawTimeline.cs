// Idővonal újraéledéskor, képkockánként (2026-12-14 este, a tulajdonos: „Most sokkal lassabban veszi elő a fegyvereket ami
// nem oldotta meg a problémát … addig csináld ameddig jó lesz”). A második előhúzást a játékos gépe csinálja (a szerver egy
// elővételt lát: item_equip, DeployWatch.cs), de a gép csak abból dolgozhat, amit a szerver küld neki. Ezért a helyére
// tevéstől (Place, az újraélesztés előtt) a kiosztás utáni 1,5 mp-ig minden szerver-képkockán feljegyezzük mindazt, amiből a
// gép a kezet és a fegyvert építi: a test modellje és testrész-maszkja, a kesztyű (típus, tárgy-azonosító, festés-
// tulajdonságok száma, kész-e), a kesztyű-váltás számlálója (m_nEconGlovesChanged), a fegyverek száma, a kézben lévő
// fegyver (név, entitás, tárgy-azonosító) és az elővételi állapota (m_iWeaponGameplayAnimState és az időbélyege: ebből
// játssza le a gép az előhúzást). Csak a változások kerülnek a sorba, ms-mal a helyére tevéstől; ha a kézben lévő fegyver
// a kiosztás után kétszer kerül elővételi (DEPLOY) állapotba, azt külön jelzi („SZERVER: N elővétel”).
// A sor „dupla előhúzás – idővonal” kezdetű: a „console” lekérdezés Fegyverkiosztás része kiírja. Percenként legfeljebb
// TimelinePerMinute ember és TimelineBotsPerMinute bot (a botokkal a szerveroldali menet a tulajdonos nélkül is látszik).
using System.Text;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Utils;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const long TimelineAfterGiveMs = 1500;
    private const long TimelineMaxMs = 5000;
    private const int TimelinePerMinute = 10;
    private const int TimelineBotsPerMinute = 3;
    private const int TimelineMaxText = 1800;

    private sealed class DrawTimeline
    {
        public required CCSPlayerController Player { get; init; }
        public required ulong Id { get; init; }
        public required long Start { get; init; }
        public required bool Alive { get; init; }
        public required string Team { get; init; }
        public long GiveAt = -1;
        public string Model = "";
        public string Mask = "";
        public string Glove = "";
        public int GlovesChanged = -1;
        public int Weapons = -1;
        public string Weapon = "";
        public string Anim = "";
        public uint DeployWeapon;
        public float DeployStamp = float.NaN;
        public int Deploys;
        // A játékos órájának késése a szerverétől (tick; ClockLagOf), ahogy legutóbb a sorba került.
        public int Clock = int.MinValue;
        // A dupla előhúzás próbájának változata ennél a kiosztásnál ('-': nincs próba; DrawProbe.cs).
        public char Variant = '-';
        public readonly StringBuilder Text = new();
    }

    private readonly Dictionary<ulong, DrawTimeline> _timelines = new();
    private long _timelineMinute;
    private int _timelineHumans;
    private int _timelineBots;

    // A Place hívja, az újraélesztés előtt.
    private void StartTimeline(CCSPlayerController player, ulong id, bool alive)
    {
        var minute = NowMs / 60_000;
        if (minute != _timelineMinute)
        {
            _timelineMinute = minute;
            _timelineHumans = 0;
            _timelineBots = 0;
        }
        // A próbázó játékos (!huzas) minden párbaja bekerül, a perces korlát nélkül.
        var probing = !player.IsBot && InDrawProbe(id);
        if (!probing && (player.IsBot ? _timelineBots >= TimelineBotsPerMinute : _timelineHumans >= TimelinePerMinute)) return;
        if (player.IsBot) _timelineBots += 1;
        else if (!probing) _timelineHumans += 1;
        var line = new DrawTimeline
        {
            Player = player,
            Id = id,
            Start = NowMs,
            Alive = alive,
            Team = player.Team == CsTeam.CounterTerrorist ? "CT" : "T",
        };
        _timelines[id] = line;
        SampleTimeline(line, "előtte");
    }

    // Egy pillanat a sorba (pl. „Respawn után”, „player_spawn”, „kiosztás”); a többit képkockánként a TimelineTick.
    private void MarkTimeline(ulong id, string label, bool give = false)
    {
        if (!_timelines.TryGetValue(id, out var line)) return;
        if (give && line.GiveAt < 0) line.GiveAt = NowMs;
        SampleTimeline(line, label);
    }

    // Minden szerver-képkockán (az aréna OnTick-je).
    private void TimelineTick()
    {
        if (_timelines.Count == 0) return;
        foreach (var line in _timelines.Values.ToList())
        {
            var age = NowMs - line.Start;
            var done = age > TimelineMaxMs || (line.GiveAt >= 0 && NowMs - line.GiveAt > TimelineAfterGiveMs);
            if (!done && !SampleTimeline(line, "")) done = true;
            if (done) FinishTimeline(line);
        }
    }

    // false: a játékos már nincs (kilépett, meghalt): a sor lezárul.
    private bool SampleTimeline(DrawTimeline line, string label)
    {
        try
        {
            var player = line.Player;
            if (!player.IsValid) return false;
            var parts = new List<string>();
            if (label.Length > 0) parts.Add(label);
            if (player.PlayerPawn.Value is not { IsValid: true } pawn)
            {
                if (line.Model != "-")
                {
                    line.Model = "-";
                    parts.Add("nincs test");
                }
                return Note(line, parts);
            }
            if (label.Length == 0 && line.GiveAt >= 0 && !player.PawnIsAlive) return false;
            // A játékos órája (2026-12-15 este, DrawProbe.cs): csak ha legalább 2 tickkel változott.
            var clock = ClockLagOf(player);
            if (clock is int lag && (line.Clock == int.MinValue || Math.Abs(lag - line.Clock) >= 2))
            {
                line.Clock = lag;
                parts.Add($"óra-késés {lag}");
            }
            var model = ShortModel(ModelOf(pawn));
            if (model != line.Model)
            {
                line.Model = model;
                parts.Add($"modell {model}");
            }
            var mask = Hex(MaskOf(pawn));
            if (mask != line.Mask)
            {
                line.Mask = mask;
                parts.Add($"maszk {mask}");
            }
            var worn = WornGloveOf(pawn);
            var glove = worn.Def == 0 && worn.ItemId == 0
                ? "nincs"
                : $"{worn.Def}/{worn.ItemId}/{worn.Attributes}t{(worn.Initialized ? "" : "/nem kész")}{(worn.AccountId != 0 ? "/saját" : "")}";
            if (glove != line.Glove)
            {
                line.Glove = glove;
                parts.Add($"kesztyű {glove}");
            }
            int changed = pawn.EconGlovesChanged;
            if (changed != line.GlovesChanged)
            {
                if (line.GlovesChanged >= 0 || label.Length > 0) parts.Add($"kesztyű-váltás {changed}");
                line.GlovesChanged = changed;
            }
            var services = pawn.WeaponServices;
            var weapons = services?.MyWeapons.Count ?? 0;
            if (weapons != line.Weapons)
            {
                line.Weapons = weapons;
                parts.Add($"{weapons} tárgy");
            }
            var active = services?.ActiveWeapon.Value;
            if (active is { IsValid: true })
            {
                var item = active.AttributeManager.Item;
                var name = active.DesignerName.Replace("weapon_", "");
                var weapon = $"{name}#{active.Index}/{item.ItemID}";
                if (weapon != line.Weapon)
                {
                    line.Weapon = weapon;
                    parts.Add($"kézben {weapon}");
                }
                var gun = active.As<CCSWeaponBase>();
                var state = gun.WeaponGameplayAnimState;
                var stamp = gun.WeaponGameplayAnimStateTimestamp;
                // Elővételnél a fegyver elővételi tickje (m_nDeployTick) is, és hogy a játékos órájához (tickbase) képest hol van.
                var deploy = state == WeaponGameplayAnimState.WPN_ANIMSTATE_DEPLOY;
                var anim = deploy ? $"{AnimName(state)}@{stamp:0.000} t{DeployTickOf(gun)}" : $"{AnimName(state)}@{stamp:0.000}";
                if (anim != line.Anim)
                {
                    line.Anim = anim;
                    parts.Add(deploy ? $"{anim} (szerver t{Server.TickCount}, játékos óra t{player.TickBase})" : anim);
                    // Elővétel: DEPLOY állapot új időbélyeggel (vagy új fegyveren), a kiosztástól számolva.
                    if (state == WeaponGameplayAnimState.WPN_ANIMSTATE_DEPLOY && line.GiveAt >= 0
                        && (active.Index != line.DeployWeapon || stamp != line.DeployStamp))
                    {
                        line.Deploys += 1;
                        line.DeployWeapon = active.Index;
                        line.DeployStamp = stamp;
                    }
                }
            }
            else if (line.Weapon != "-")
            {
                line.Weapon = "-";
                line.Anim = "";
                parts.Add("üres kéz");
            }
            return Note(line, parts);
        }
        catch (Exception exception)
        {
            line.Text.Append($" | hiba: {exception.GetType().Name}");
            return false;
        }
    }

    private bool Note(DrawTimeline line, List<string> parts)
    {
        if (parts.Count == 0 || line.Text.Length > TimelineMaxText) return true;
        var ms = NowMs - line.Start;
        line.Text.Append(line.Text.Length == 0 ? "" : " | ").Append('+').Append(ms).Append(' ').Append(string.Join(", ", parts));
        return true;
    }

    private void FinishTimeline(DrawTimeline line)
    {
        _timelines.Remove(line.Id);
        var name = line.Player.IsValid ? line.Player.PlayerName : line.Id.ToString();
        var giveMs = line.GiveAt >= 0 ? (line.GiveAt - line.Start).ToString() : "-";
        Logger.LogInformation("CS2HUN: dupla előhúzás – idővonal: {Name} ({Map}, {Team}, {How}{Bot}, kesztyű: {Glove}, kiosztás +{Give} ms{Variant}{Server}): {Text}",
            name, Server.MapName, line.Team, line.Alive ? "élve maradt győztes" : "újraéledő", line.Player.IsValid && line.Player.IsBot ? ", bot" : "",
            SpawnLookName(line.Id), giveMs, line.Variant == '-' ? "" : $", próba: {line.Variant}", line.Deploys > 1 ? $", SZERVER: {line.Deploys} elővétel" : "",
            line.Text.Length > TimelineMaxText ? line.Text.ToString(0, TimelineMaxText) + " …" : line.Text.ToString());
    }

    private void ForgetTimeline(ulong id) => _timelines.Remove(id);

    private static string DeployTickOf(CCSWeaponBase gun)
    {
        try
        {
            return gun.DeployTick.ToString();
        }
        catch (Exception)
        {
            return "?";
        }
    }

    private static string ShortModel(string model)
    {
        if (model.Length == 0) return "?";
        var name = model.Replace('\\', '/');
        name = name[(name.LastIndexOf('/') + 1)..];
        return name.EndsWith(".vmdl") ? name[..^5] : name;
    }

    private static string AnimName(WeaponGameplayAnimState state) => state switch
    {
        WeaponGameplayAnimState.WPN_ANIMSTATE_UNINITIALIZED => "UNINIT",
        WeaponGameplayAnimState.WPN_ANIMSTATE_DROPPED => "DROPPED",
        WeaponGameplayAnimState.WPN_ANIMSTATE_HOLSTERED => "HOLSTERED",
        WeaponGameplayAnimState.WPN_ANIMSTATE_DEPLOY => "DEPLOY",
        WeaponGameplayAnimState.WPN_ANIMSTATE_IDLE => "IDLE",
        _ => ((int)state).ToString(),
    };
}

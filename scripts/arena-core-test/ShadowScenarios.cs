// Az árnyék-próba felvevője és vezetője (game-server/plugin/CS2HUN/Arena/ShadowRecording.cs, ShadowPilot.cs) egy kamu
// játékmotorral: a CS2 talajmozgása (súrlódás, gyorsulás, képkockánként 1/64 mp), egy fal, és egy kamu „ember”, akinek
// ismerjük a reakcióidejét és a célzási hibáját.
using System.Numerics;
using CS2HUN;
using CS2HUN.Arena;

internal static class ShadowScenarios
{
    private const float Tick = 1f / 64f;
    private static readonly ArenaLoadout Rifle = new("weapon_ak47", "", ArenaSpecial.None);
    private static readonly ArenaRoundConfig Round = new() { Name = "AK-47", T = "weapon_ak47", Ct = "weapon_ak47" };

    // Egy test a kamu motorban: a kért sebességgel indul, a súrlódás lassítja, a bot saját mozgása (wish) gyorsítja.
    private sealed class Body
    {
        public Vector3 Position;
        public Vector3 Velocity;
        public float Pitch, Yaw;
        public bool Ground = true;
        // Fal: ezen az X-en és Y-on nem mehet túl.
        public float WallX = float.MaxValue;
        public float WallY = float.MaxValue;
        // Létra: ezen az Y-on, minden magasságban. Mint a CS2-ben: aki itt mozgásgombot nyom, rákapaszkodik, és onnantól csak a
        // gombok számítanak, a kért sebesség nem; leszállni ugrással lehet, vagy ha a játék leveszi róla.
        public float LadderY = float.MaxValue;
        public bool Hangs;
        public float ClimbSpeed = 130f;

        public bool Climb(ShadowKeys keys)
        {
            var move = keys & ShadowKeys.Move;
            if (MathF.Abs(Position.Y - LadderY) > 4f || Position.Z > 200f) Hangs = false;
            else if (move != 0) Hangs = true;
            if (Hangs && (keys & ShadowKeys.Jump) != 0) Hangs = false;
            if (!Hangs) return false;
            Ground = false;
            Velocity = new Vector3(0, 0, (keys & ShadowKeys.Forward) != 0 ? ClimbSpeed : (keys & ShadowKeys.Back) != 0 ? -ClimbSpeed : 0f);
            Position += Velocity * Tick;
            return true;
        }

        public void Simulate(Vector2 wish)
        {
            var flat = new Vector2(Velocity.X, Velocity.Y);
            if (Ground)
            {
                var speed = flat.Length();
                if (speed > 0.1f) flat *= MathF.Max(0f, speed - MathF.Max(speed, 80f) * 5.2f * Tick) / speed;
                var wishSpeed = MathF.Min(wish.Length(), 250f);
                if (wishSpeed > 1f)
                {
                    var dir = Vector2.Normalize(wish);
                    var add = wishSpeed - Vector2.Dot(flat, dir);
                    if (add > 0) flat += dir * MathF.Min(add, 5.5f * Tick * wishSpeed);
                }
                Velocity = new Vector3(flat, 0f);
            }
            else Velocity = new Vector3(flat, Velocity.Z - 800f * Tick);
            Position += Velocity * Tick;
            if (Position.X > WallX) { Position.X = WallX; Velocity.X = 0; }
            if (Position.Y > WallY) { Position.Y = WallY; Velocity.Y = 0; }
            if (!Ground && Position.Z <= 0f && Velocity.Z < 0f) { Position.Z = 0f; Velocity.Z = 0f; Ground = true; }
        }
    }

    private static Vector3 Eye(Vector3 at) => at + new Vector3(0, 0, ShadowMath.StandEye);

    // Kamu emberi párbaj: 2 mp kerülő (közben egy ugrás), utána meglátja az ellenfelet, reactionTicks múlva lő, közben
    // jobbra-balra lép és lövéshez megáll. errorRight, errorUp: minden lövése ennyivel megy a fej mellé.
    private static ShadowRecorder Human(int reactionTicks, float errorRight, float errorUp, int ticks = 64 * 6, float hitWithin = 12f)
    {
        var recorder = new ShadowRecorder();
        var body = new Body { Position = Vector3.Zero, Yaw = 90f };
        var enemy = new Vector3(0, 1100, 0);
        const int contact = 128;
        for (var t = 0; t < ticks; t++)
        {
            var sees = t >= contact;
            var fight = t - contact;
            var head = Eye(enemy) - new Vector3(0, 0, 1);
            var shooting = sees && fight >= reactionTicks && (fight - reactionTicks) % 64 < 30;
            var shot = shooting && (fight - reactionTicks) % 64 % 7 == 0;
            Vector2 wish;
            if (!sees) wish = t < 60 ? new Vector2(0, 220) : t < 100 ? new Vector2(200, 120) : new Vector2(-180, 60);
            else wish = shooting ? Vector2.Zero : new Vector2(fight / 64 % 2 == 0 ? 220 : -220, 0);
            if (t == 40) { body.Ground = false; body.Velocity.Z = 301f; }
            if (sees) (body.Pitch, body.Yaw) = ShadowMath.AimAngles(Eye(body.Position), head, errorRight, errorUp);
            else body.Yaw = 90f + 25f * MathF.Sin(t / 20f);
            // Mint a játékban: a találat a lövés képkockájában jön, a lövést a következő elején látjuk.
            if (shot && MathF.Abs(errorRight) < hitWithin) recorder.Hit();
            recorder.Add(new ShadowFrame(body.Position, body.Pitch, body.Yaw, shooting ? ShadowKeys.Attack : ShadowKeys.None,
                body.Ground, 0f, false, head, sees), shot, 0f, 0f);
            body.Simulate(wish);
        }
        return recorder;
    }

    private sealed record Outcome(ShadowPilot Pilot, float DriftMax, int ContactTick, int FirstFire, List<(float Right, float Up)> Shots,
        float MaxTurn, float MaxStep, List<ShadowPhase> Phases, float SpeedAtShots, Body Body);

    // Az árnyék a kamu motorban. enemyAt: az ellenfél helye képkockánként, null: takarásban van.
    private static Outcome Play(ShadowRecording recording, ShadowSkill skill, Func<int, Vector3?> enemyAt, int ticks, int seed = 5,
        Func<int, bool>? hurt = null, float wallX = float.MaxValue, float wallY = float.MaxValue, Vector3 push = default, int pushAt = -1)
    {
        var pilot = new ShadowPilot(recording, skill, new Random(seed));
        var body = new Body { Position = recording.Frames[0].Position, Pitch = recording.Frames[0].Pitch, Yaw = recording.Frames[0].Yaw, WallX = wallX, WallY = wallY };
        int contact = -1, fire = -1, lastShot = -100;
        var shots = new List<(float, float)>();
        var phases = new List<ShadowPhase>();
        float maxTurn = 0, maxStep = 0, speedSum = 0;
        var shotNow = false;
        var hidden = new Vector3(0, 5000, 0);
        for (var t = 0; t < ticks; t++)
        {
            var enemy = enemyAt(t);
            var head = Eye(enemy ?? hidden) - new Vector3(0, 0, 1);
            if (t == pushAt) body.Position += push;
            var order = pilot.Tick(new ShadowSense(body.Position, body.Velocity, body.Pitch, body.Yaw, 0f, body.Ground, false, enemy != null, head,
                shotNow, hurt?.Invoke(t) ?? false, 0f, 0f));
            if (phases.Count == 0 || phases[^1] != pilot.Phase) phases.Add(pilot.Phase);
            if (contact < 0 && pilot.Contacts > 0) contact = t;
            shotNow = false;
            var before = body.Position;
            if (order.Control)
            {
                maxTurn = MathF.Max(maxTurn, ShadowMath.AngleBetween(body.Pitch, body.Yaw, order.Pitch, order.Yaw));
                (body.Pitch, body.Yaw) = (order.Pitch, order.Yaw);
                body.Velocity = new Vector3(order.Velocity, order.Vertical ?? body.Velocity.Z);
                if (order.Vertical is > 100f) body.Ground = false;
                if ((order.Keys & ShadowKeys.Attack) != 0 && t - lastShot >= 6)
                {
                    lastShot = t;
                    shotNow = true;
                    if (fire < 0) fire = t;
                    shots.Add(ShadowMath.AimError(Eye(body.Position), body.Pitch, body.Yaw, head));
                    speedSum += ShadowMath.Flat(body.Velocity);
                }
                body.Simulate(order.Velocity);
            }
            else body.Simulate(Vector2.Zero);
            maxStep = MathF.Max(maxStep, Vector3.Distance(before, body.Position));
        }
        return new Outcome(pilot, pilot.DriftMax, contact, fire, shots, maxTurn, maxStep, phases, shots.Count > 0 ? speedSum / shots.Count : 0f, body);
    }

    // Kamu ember a létrán: odafut (128 egység), 1,5 mp-ig mászik, közben fél másodpercre megáll, fent előrelép.
    private static ShadowRecording Climber()
    {
        var recorder = new ShadowRecorder();
        var body = new Body { Position = Vector3.Zero, Yaw = 90f, LadderY = 128f };
        for (var t = 0; t < 260; t++)
        {
            var hung = body.Hangs;
            var keys = hung && t is >= 90 and < 122 ? ShadowKeys.None : ShadowKeys.Forward;
            recorder.Add(new ShadowFrame(body.Position, 0f, 90f, hung ? keys | ShadowKeys.Ladder : keys, body.Ground, 0f, false, Vector3.Zero, false), false, 0f, 0f);
            // Fent a létra vége után a talajon megy tovább.
            if (body.Position.Z > 200f) { body.Ground = true; body.Velocity.Z = 0f; }
            if (!body.Climb(keys)) body.Simulate(new Vector2(0, 220));
        }
        return Finish(recorder);
    }

    // Az árnyék a létrán; a játékba kötés dolgát (Shadow.cs, OnLadder) is utánozza. climbSpeed: a játék a felvételnél lassabban
    // vagy gyorsabban mászatja; keysWork: ha nem, a régi hiba (létrán nincsenek gombok).
    private static (ShadowPilot Pilot, Body Body) PlayLadder(ShadowRecording recording, float climbSpeed, bool keysWork = true)
    {
        var pilot = new ShadowPilot(recording, new ShadowSkill(new[] { recording }, ShadowWeapon.Rifle), new Random(4));
        var body = new Body { Position = recording.Frames[0].Position, Yaw = 90f, LadderY = 128f, ClimbSpeed = climbSpeed };
        var free = 0;
        for (var t = 0; t < recording.Frames.Count - 1; t++)
        {
            var order = pilot.Tick(new ShadowSense(body.Position, body.Velocity, body.Pitch, body.Yaw, 0f, body.Ground, false, false, new Vector3(0, 5000, 0), false, false, 0f, 0f));
            if (!order.Control) break;
            body.Velocity = new Vector3(order.Velocity, order.Vertical ?? body.Velocity.Z);
            var keys = order.Keys;
            if ((keys & ShadowKeys.Ladder) != 0) 
            {
                free = 0;
                // Rákapaszkodott, de nem mozdul.
                if (!keysWork) (body.Hangs, keys) = (true, keys & ~ShadowKeys.Move);
            }
            else
            {
                if (body.Hangs || (keys & ShadowKeys.Detach) != 0) { body.Hangs = false; free = 16; }
                keys = free > 0 ? ShadowKeys.None : ShadowKeys.Forward;
                free = Math.Max(0, free - 1);
            }
            if (body.Climb(keys)) continue;
            // A levegőben a kért sebességgel megy, a talajon a kért irányba.
            body.Ground = order.Vertical == 0f;
            if (body.Ground) body.Simulate(order.Velocity);
            else body.Position += body.Velocity * Tick;
        }
        return (pilot, body);
    }

    private static ShadowRecording Finish(ShadowRecorder recorder, int arena = 3, bool ct = true) => recorder.Finish(arena, ct, 0, Round, Rifle)!;

    public static void Run(Action<string, bool, string> check)
    {
        // --- Számítások ---
        var eye = new Vector3(10, -20, 64);
        var target = new Vector3(700, 480, 90);
        var worst = 0f;
        foreach (var (right, up) in new[] { (0f, 0f), (12f, -7f), (-40f, 25f) })
        {
            var (pitch, yaw) = ShadowMath.AimAngles(eye, target, right, up);
            var back = ShadowMath.AimError(eye, pitch, yaw, target);
            worst = MathF.Max(worst, MathF.Max(MathF.Abs(back.Right - right), MathF.Abs(back.Up - up)));
        }
        check("árnyék: a célzási hiba és a nézési irány oda-vissza ugyanaz", worst < 0.05f, worst.ToString("0.000"));
        // Kelet felé nézve a jobb kéz dél (−Y), és a feljebb a kisebb pitch.
        var (p, y) = ShadowMath.AimAngles(Vector3.Zero, new Vector3(1000, 0, 0), 100f, 100f);
        check("árnyék: jobbra = csökkenő yaw, felfelé = negatív pitch", y < 0 && p < 0, $"{p:0.0} {y:0.0}");
        check("árnyék: a látómező előre lát, hátra nem", ShadowMath.InView(0, 0, Vector3.Zero, new Vector3(100, 60, 0))
            && !ShadowMath.InView(0, 0, Vector3.Zero, new Vector3(-100, 0, 0)) && ShadowMath.InView(0, 179, Vector3.Zero, new Vector3(-100, -5, 0)), "");

        // --- Felvétel ---
        var recorder = Human(reactionTicks: 22, errorRight: 6f, errorUp: -8f);
        var recording = Finish(recorder);
        check("árnyék-felvétel: a reakcióidő a feltűnéstől az első lövésig", recording.Reaction == 22, $"{recording.Reaction}");
        check("árnyék-felvétel: egy tűzharc, a végéig", recording.Fights.Count == 1 && recording.Fights[0].Start == 128 && recording.Fights[0].End == recording.Frames.Count,
            string.Join(",", recording.Fights));
        check("árnyék-felvétel: a lövések helye a fejhez képest", recording.Shots.Count > 10
            && recording.Shots.All(s => MathF.Abs(s.Right - 6f) < 0.1f && MathF.Abs(s.Up + 8f) < 0.1f && s.Hit), $"{recording.Shots.Count} {recording.Shots[0]}");
        check("árnyék-felvétel: a szünet után a sorozat elölről számol", recording.Shots.Count(s => s.Index == 0) == 4 && recording.Shots.Max(s => s.Index) == 4,
            string.Join(",", recording.Shots.Select(s => s.Index)));
        var last = Human(22, 0f, 0f, ticks: 170);
        var before = last.Finish(1, true, 0, Round, Rifle)!.Shots.Count;
        last.Hit();
        var after = last.Finish(1, true, 0, Round, Rifle)!.Shots;
        check("árnyék-felvétel: a párbajt eldöntő lövés is megvan, találatként", after.Count == before + 1 && after[^1].Hit, $"{before} → {after.Count}");
        var kick = new ShadowRecorder();
        for (var i = 0; i < 120; i++)
        {
            // A 100. képkockában 2 fok visszarúgás volt; a 101. elején látszik a lövés, a 110. lövésnél már nincs visszarúgás.
            var (kp, ky) = ShadowMath.AnglesTo(Eye(new Vector3(0, i * 3, 0)), Eye(new Vector3(0, 1100, 0)));
            kick.Add(new ShadowFrame(new Vector3(0, i * 3, 0), kp, ky, ShadowKeys.Attack, true, 0, false, Eye(new Vector3(0, 1100, 0)), true), i is 101 or 110, i == 100 ? -2f : 0f, 0f);
        }
        var kicked = kick.Finish(1, true, 0, Round, Rifle)!.Shots;
        check("árnyék-felvétel: a lövés a kilövéskori visszarúgással számol", kicked.Count == 2 && kicked[0].Up > 20f && MathF.Abs(kicked[1].Up) < 0.1f, string.Join(" ", kicked.Select(s => $"{s.Up:0.0}")));
        var idle = new ShadowRecorder();
        for (var i = 0; i < 300; i++) idle.Add(new ShadowFrame(Vector3.Zero, 0, 0, ShadowKeys.None, true, 0, false, Vector3.Zero, false), false, 0, 0);
        check("árnyék-felvétel: az álló játékosé eldobva", idle.Finish(1, true, 0, Round, Rifle) == null, "");
        var brief = Human(22, 0, 0, ticks: 60);
        check("árnyék-felvétel: a túl rövid eldobva", brief.Finish(1, true, 0, Round, Rifle) == null, "");
        var jumped = Human(22, 0, 0, ticks: 200);
        jumped.Add(new ShadowFrame(new Vector3(900, 0, 0), 0, 0, ShadowKeys.None, true, 0, false, Vector3.Zero, false), false, 0, 0);
        check("árnyék-felvétel: az áthelyezett játékosé eldobva", jumped.Finish(1, true, 0, Round, Rifle) == null, "");
        var broken = Human(22, 0, 0, ticks: 200);
        broken.Add(new ShadowFrame(new Vector3(float.NaN, 0, 0), 0, 0, ShadowKeys.None, true, 0, false, Vector3.Zero, false), false, 0, 0);
        check("árnyék-felvétel: a hibás számot tartalmazó eldobva", broken.Finish(1, true, 0, Round, Rifle) == null, "");

        // --- Követés ---
        var skill = new ShadowSkill(new[] { recording }, ShadowWeapon.Rifle);
        var alone = Play(recording, skill, _ => null, recording.Frames.Count + 40);
        check("árnyék: ellenfél nélkül végig a felvételen megy (ugrással is), 3 egységen belül", alone.DriftMax < 3f && alone.Pilot.FollowTicks == recording.Frames.Count - 1,
            $"legnagyobb eltérés {alone.DriftMax:0.00}, {alone.Pilot.FollowTicks} képkocka");
        check("árnyék: nem ugrik (egy képkocka alatt nem mozdul többet egy embernél)", alone.MaxStep < 7f, $"{alone.MaxStep:0.0}");
        check("árnyék: a felvétel végén a játék botja veszi át", alone.Phases.SequenceEqual(new[] { ShadowPhase.Follow, ShadowPhase.Search })
            && alone.Pilot.LeftBecause == "vége a felvételnek", string.Join(",", alone.Phases));
        var pushed = Play(recording, skill, _ => null, 120, push: new Vector3(20, 0, 0), pushAt: 30);
        check("árnyék: kis lökés után visszatalál a felvételre", pushed.Pilot.Phase == ShadowPhase.Follow && pushed.Pilot.LeftBecause == "", pushed.Pilot.LeftBecause);
        var ahead = Play(recording, skill, _ => null, 120, push: new Vector3(0, 150, 0), pushAt: 10);
        check("árnyék: ha messzebb lökik a felvétel útján, onnan folytatja, nem fordul vissza", ahead.Pilot.Phase == ShadowPhase.Follow && ahead.Pilot.Rejoined == 1
            && ahead.Pilot.LostAt < 0, $"{ahead.Pilot.Rejoined}, {ahead.Pilot.LeftBecause}");
        var stuck = Play(recording, skill, _ => null, 128, wallY: 30f);
        check("árnyék: ha elállják az útját, a játék botja veszi át", stuck.Pilot.Phase == ShadowPhase.Search && stuck.Pilot.LeftBecause.StartsWith("leszakadt") && stuck.Pilot.LostAt > 0, stuck.Pilot.LeftBecause);

        // --- Létra (2026-12-22, a tulajdonos próbájának 18. párbaja: a létrán megállt) ---
        var climb = Climber();
        var top = climb.Frames.Max(f => f.Position.Z);
        check("árnyék-felvétel: a létra és a gombok is megvannak", climb.Frames.Count(f => (f.Keys & ShadowKeys.Ladder) != 0) > 90 && top > 190f, $"{climb.Frames.Count(f => (f.Keys & ShadowKeys.Ladder) != 0)}, {top:0}");
        var ladder = PlayLadder(climb, 130f);
        check("árnyék: a létrán a felvétel gombjaival mászik fel, 8 egységen belül", ladder.Pilot.DriftMax < 8f && ladder.Pilot.LadderDropped == 0 && ladder.Pilot.LadderTicks > 90
            && ladder.Body.Position.Z > 190f, $"eltérés {ladder.Pilot.DriftMax:0.0}, elengedve {ladder.Pilot.LadderDropped}, magasság {ladder.Body.Position.Z:0}");
        foreach (var (name, slow) in new[] { ("ha a játék lassabban mászatja", PlayLadder(climb, 70f)), ("ha a gombok nem hatnak", PlayLadder(climb, 130f, keysWork: false)) })
        {
            check($"árnyék: {name}, elengedi a létrát, és a felvételen marad", slow.Pilot.LadderDropped == 1 && slow.Pilot.DriftMax < 20f && slow.Pilot.LostAt < 0
                && slow.Body.Position.Z > 190f, $"eltérés {slow.Pilot.DriftMax:0.0}, elengedve {slow.Pilot.LadderDropped}, magasság {slow.Body.Position.Z:0}");
        }

        // --- Észlelés és harc ---
        var foe = new Vector3(150, 1200, 0);
        var many = Enumerable.Range(0, 5).Select(_ => Finish(Human(22, 6f, -8f))).ToList();
        var known = new ShadowSkill(many, ShadowWeapon.Rifle);
        check("árnyék: a mért adatok összegyűlnek", known.Reactions == 5 && known.Fights == 5 && known.Shots > 50 && known.Hits == known.Shots, $"{known.Reactions} {known.Fights} {known.Shots}");
        var runs = Enumerable.Range(0, 40).Select(seed => Play(recording, known, t => t >= 90 ? foe : null, 500, seed)).ToList();
        check("árnyék: amint meglátja, észreveszi", runs.All(r => r.ContactTick is >= 90 and <= 93), string.Join(",", runs.Select(r => r.ContactTick).Distinct()));
        var delays = runs.Select(r => r.FirstFire - r.ContactTick).ToList();
        check("árnyék: sosem lő emberfelettien gyorsan (legalább 0,2 mp)", delays.Min() >= 13, $"{delays.Min()}–{delays.Max()} képkocka");
        check("árnyék: a reakciója a játékosé (22 képkocka) körül, 0,8 mp-en belül", delays.Average() is > 18 and < 40 && delays.Max() < 52, $"átlag {delays.Average():0.0}, {delays.Min()}–{delays.Max()}");
        var hits = runs.SelectMany(r => r.Shots).ToList();
        check("árnyék: a lövései oda mennek, ahová a játékosé", hits.Count > 200 && MathF.Abs(hits.Average(h => h.Right) - 6f) < 3f && MathF.Abs(hits.Average(h => h.Up) + 8f) < 3f,
            $"{hits.Count} lövés, átlag {hits.Average(h => h.Right):0.0}, {hits.Average(h => h.Up):0.0}");
        check("árnyék: álltában lő (a pontos lövés sebessége alatt)", runs.All(r => r.SpeedAtShots < 90f), $"{runs.Max(r => r.SpeedAtShots):0}");
        check("árnyék: nem fordul egy képkocka alatt nagyot", runs.Max(r => r.MaxTurn) < 14f, $"{runs.Max(r => r.MaxTurn):0.0} fok");
        check("árnyék: harc közben mozog is", runs.Average(r => Vector3.Distance(r.Body.Position, recording.Frames[90].Position)) > 20f, "");
        var behind = Play(recording, known, t => new Vector3(0, -900, 0), 60);
        check("árnyék: a háta mögött álló ellenfelet nem látja", behind.Pilot.Contacts == 0, $"{behind.Pilot.Contacts}");
        var shotInBack = Play(recording, known, t => new Vector3(0, -900, 0), 200, hurt: t => t == 20);
        check("árnyék: ha hátba lövik, megfordul és visszalő", shotInBack.Pilot.Contacts > 0 && shotInBack.FirstFire > 33 && shotInBack.FirstFire < 90, $"{shotInBack.FirstFire}");
        var glimpse = Play(recording, known, t => t is >= 60 and < 63 ? foe : null, 128);
        check("árnyék: egy pillanatnyi feltűnés után nem lő a semmibe", glimpse.Shots.Count == 0 && glimpse.Pilot.Phase != ShadowPhase.Released, $"{glimpse.Shots.Count}");
        var lost = Play(recording, known, t => t is >= 90 and < 200 ? foe : null, 400);
        check("árnyék: ha elveszti, a játék botja keresi meg", lost.Phases[^1] == ShadowPhase.Search && lost.Pilot.LeftBecause.StartsWith("elvesztette"), string.Join(",", lost.Phases));
        var found = Play(recording, known, t => t is >= 90 and < 200 or > 330 ? new Vector3(150, 1200, 0) : null, 600);
        check("árnyék: ha újra meglátja, újra harcol", found.Phases.Count(x => x == ShadowPhase.Fight) >= 2, string.Join(",", found.Phases));
        var walled = Play(recording, known, t => t >= 90 ? foe : null, 500, wallX: 60f);
        check("árnyék: falnál a másik irányba lép, nem ragad oda", walled.Body.Position.X < 55f && walled.Shots.Count > 5, $"{walled.Body.Position.X:0}");

        // --- Kevés adat, hibák ---
        var fresh = new ShadowSkill(Array.Empty<ShadowRecording>(), ShadowWeapon.Rifle);
        var defaults = Enumerable.Range(0, 30).Select(seed => Play(recording, fresh, t => t >= 90 ? foe : null, 400, seed)).ToList();
        check("árnyék: mért adat nélkül is harcol, emberi reakcióval", defaults.All(r => r.Shots.Count > 0 && r.FirstFire - r.ContactTick >= 13), $"{defaults.Min(r => r.FirstFire - r.ContactTick)}");
        var spread = defaults.SelectMany(r => r.Shots).ToList();
        var inside = spread.Count(s => MathF.Abs(s.Right) < 7f && s.Up is > -45f and < 7f) / (double)spread.Count;
        check("árnyék: mért adat nélkül sem tévedhetetlen (30–80% menne testre)", inside is > 0.3 and < 0.8, $"{inside:P0}");
        var knife = new ShadowSkill(Array.Empty<ShadowRecording>(), ShadowWeapon.Knife);
        var stab = Play(recording, knife, t => t >= 90 ? foe : null, 200);
        check("árnyék: késes körben a játék botja támad", stab.Pilot.Phase == ShadowPhase.Released && stab.Shots.Count == 0, stab.Pilot.Phase.ToString());
        var pilot = new ShadowPilot(recording, known, new Random(1));
        var bad = pilot.Tick(new ShadowSense(new Vector3(float.NaN, 0, 0), default, 0, 0, 0, true, false, false, default, false, false, 0, 0));
        check("árnyék: hibás helynél elengedi a botot", !bad.Control && !bad.HoldFire && pilot.Phase == ShadowPhase.Released, pilot.Phase.ToString());

        // Mesterlövész: előbb távcső, utána lövés; noscope körben nincs távcső.
        foreach (var (special, wants) in new[] { (ArenaSpecial.None, true), (ArenaSpecial.NoScope, false) })
        {
            var awp = Human(22, 0, 0).Finish(3, true, 0, Round, new ArenaLoadout("weapon_awp", "", special))!;
            var sniper = new ShadowPilot(awp, new ShadowSkill(Array.Empty<ShadowRecording>(), ShadowWeapon.Sniper), new Random(3));
            bool scoped = false, zoomed = false, early = false, fired = false;
            var at = awp.Frames[0].Position;
            var velocity = Vector3.Zero;
            float pitch = 0, yaw = 90;
            for (var t = 0; t < 200; t++)
            {
                var order = sniper.Tick(new ShadowSense(at, velocity, pitch, yaw, 0, true, scoped, true, Eye(foe), false, false, 0, 0));
                if ((order.Keys & ShadowKeys.Attack2) != 0) { scoped = !scoped; zoomed = true; }
                if ((order.Keys & ShadowKeys.Attack) != 0) { fired = true; early |= !scoped; }
                (pitch, yaw) = (order.Pitch, order.Yaw);
                velocity = new Vector3(order.Velocity, 0);
                at += velocity * Tick;
            }
            check(wants ? "árnyék: AWP-vel távcsővel lő" : "árnyék: noscope körben távcső nélkül lő", fired && zoomed == wants && early != wants, $"lőtt {fired}, távcső {zoomed}");
        }

        // --- A felvételek tárolása ---
        var store = new ShadowStore();
        var rng = new Random(2);
        check("árnyék-tár: üresen nincs árnyék", store.Pick(_ => true, _ => true, null, rng) == null, "");
        for (var i = 0; i < 5; i++) store.Add(Finish(Human(22, 0, 0), arena: 1, ct: true));
        store.Add(Finish(Human(22, 0, 0), arena: 2, ct: false));
        check("árnyék-tár: oldalanként a legutóbbi 3 marad", store.All.Count == 4 && store.All.Where(r => r.Arena == 1).Min(r => r.Number) == 3, $"{store.All.Count}");
        check("árnyék-tár: az élve maradt CT-nek T-árnyék jut (nem kell oldalt váltania)", store.Pick(_ => true, _ => true, true, rng)!.Arena == 2, "");
        check("árnyék-tár: ha nincs ilyen, váltani kell", store.Pick(n => n == 1, _ => true, true, rng)!.Arena == 1, "");
        check("árnyék-tár: foglalt arénából nem ad", store.Pick(n => n == 9, _ => true, null, rng) == null, "");
        check("árnyék-tár: kikapcsolt körből nem ad", store.Pick(_ => true, _ => false, null, rng) == null, "");
        var used = Enumerable.Range(0, 3).Select(_ => store.Pick(n => n == 1, _ => true, null, rng)!.Number).ToList();
        check("árnyék-tár: sorban a legrégebben használtat adja", used.Distinct().Count() == 3 || used.Distinct().Count() == 2, string.Join(",", used));
        check("árnyék-tár: ha van másik aréna, nem ugyanott kétszer egymás után", Enumerable.Range(0, 8).Select(_ => store.Pick(_ => true, _ => true, null, rng)!.Arena)
            .Chunk(2).All(p => p[0] != p[1]), "");
        check("árnyék-tár: kevés arénánál minden második sima párbaj (új felvételért)", store.Wants(false, rng) && !Enumerable.Range(0, 30).Any(_ => store.Wants(true, rng)), "");
        for (var i = 0; i < 60; i++) store.Add(Finish(Human(22, 0, 0, ticks: 140), arena: 10 + i, ct: true));
        var often = Enumerable.Range(0, 1000).Count(_ => store.Wants(true, rng));
        check("árnyék-tár: elég arénánál csak minden ötödik sima", often is > 750 and < 850, $"{often}");
        check("árnyék-tár: a memóriában legfeljebb 48 felvétel", store.All.Count == ShadowStore.Max, $"{store.All.Count}");
        for (var i = 0; i < 12; i++) store.Add(Finish(Human(22, 0, 0, ticks: 64 * 50), arena: 80 + i, ct: true));
        check("árnyék-tár: hosszú párbajokból is legfeljebb 5 percnyi", store.All.Sum(r => r.Frames.Count) is <= ShadowStore.MaxFrames and > ShadowStore.MaxFrames * 3 / 4,
            $"{store.All.Sum(r => r.Frames.Count) / 64} mp, {store.All.Count} felvétel");

        // --- Mindenkinek ---
        const string from = "2026-12-27T00:00:00+01:00";
        check("árnyék mindenkinek: a beállítás alapértéke december 27., 0 óra (magyar idő)", new ArenaConfig().ShadowsFrom == from, new ArenaConfig().ShadowsFrom);
        check("árnyék mindenkinek: a verseny végéig (dec. 26. 23:59) nem, utána igen", !ShadowRules.Started(from, DateTimeOffset.Parse("2026-12-26T23:59:59+01:00"))
            && !ShadowRules.Started(from, DateTimeOffset.Parse("2026-12-26T22:59:59Z")) && ShadowRules.Started(from, DateTimeOffset.Parse("2026-12-26T23:00:00Z")), "");
        check("árnyék mindenkinek: üres vagy hibás időpontnál senkinek", !ShadowRules.Started("", DateTimeOffset.MaxValue) && !ShadowRules.Started("holnap", DateTimeOffset.MaxValue), "");
        var starter = new ShadowStore();
        check("árnyék mindenkinek: az új játékost akkor is felveszi, ha már 8 párbaj felvétele megy, 12-nél már nem",
            ShadowRules.Record(starter, 8, rng) && ShadowRules.Record(starter, 11, rng) && !ShadowRules.Record(starter, 12, rng), "");
        for (var i = 0; i < 12; i++) starter.Add(Finish(Human(22, 0, 0, ticks: 140), arena: i % 6, ct: i < 6));
        var kept = Enumerable.Range(0, 1000).Count(_ => ShadowRules.Record(starter, 0, rng));
        check("árnyék mindenkinek: akiről már elég felvétel van, annak csak minden negyedik párbaja", kept is > 200 and < 300 && !ShadowRules.Record(starter, 8, rng), $"{kept}");
    }
}

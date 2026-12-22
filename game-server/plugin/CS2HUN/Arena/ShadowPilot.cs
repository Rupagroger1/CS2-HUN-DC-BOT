// Árnyék-próba: mit tegyen az árnyék ebben a képkockában (2026-12-22, docs/arnyek-proba.md).
//
//   Follow  – a felvétel szerint megy és néz: minden képkockában akkora sebességet kap, amekkorával a következő felvett helyre
//             ér. Nem áthelyezzük: a játék saját mozgása viszi, így falon nem megy át, és az ellenfél gépén is folyamatos.
//   React   – meglátta az ellenfelét (rálát, és a látómezejében van), vagy eltalálták: a játékos saját reakcióidejéig még a
//             felvételt követi.
//   Fight   – ráfordul és lő. A mozgása a játékos egy korábbi tűzharcának mozgása, a mostani ellenfél felé fordítva; a lövései
//             oda mennek, ahová a játékos szokott lőni a fejhez képest. Áll, ha lő, mint a felvételen; ha ott nem állna meg,
//             ő maga fékez.
//   Search  – elvesztette, vagy vége a felvételnek: a játék saját botja keresi meg az ellenfelet, és ha meglátta, megint React.
//   Released – hiba: a párbaj végéig a sima bot játszik.
// A CounterStrikeSharp-tól független (scripts/arena-core-test); a játékba a Shadow.cs köti be.
using System.Numerics;

namespace CS2HUN.Arena;

internal enum ShadowPhase
{
    Follow,
    React,
    Fight,
    Search,
    Released,
}

// Amit az árnyék a képkocka elején tud. Shot: az előző képkockában elment egy lövése; Hurt: az ellenfele eltalálta.
internal readonly record struct ShadowSense(Vector3 Position, Vector3 Velocity, float Pitch, float Yaw, float Duck, bool Ground,
    bool Scoped, bool LineOfSight, Vector3 EnemyHead, bool Shot, bool Hurt, float PunchPitch, float PunchYaw);

// Control: a mozgás és a nézés tőlünk jön (különben a játék botjáé). HoldFire: a játék botja ne lőjön magától.
// Vertical null: a függőleges sebesség marad, ami volt (esés, ugrás).
internal readonly record struct ShadowOrder(bool Control, bool HoldFire, Vector2 Velocity, float? Vertical, float Pitch, float Yaw, ShadowKeys Keys)
{
    public static readonly ShadowOrder Release = new(false, false, Vector2.Zero, null, 0f, 0f, ShadowKeys.None);
    public static readonly ShadowOrder Look = new(false, true, Vector2.Zero, null, 0f, 0f, ShadowKeys.None);
}

internal sealed class ShadowPilot
{
    // A felvételtől ennyire (egység) és ennyi képkockáig térhet el, mielőtt a játék botja átveszi (elállták az útját).
    public const float MaxDrift = 48f;
    public const int MaxDriftTicks = 16;
    // Ha előbb rátalál a felvétel egy későbbi (legfeljebb 2,5 mp-cel arrébb lévő) helyére, onnan folytatja.
    private const int RejoinAfter = 6;
    private const int RejoinAhead = 160;
    private const float RejoinWithin = 40f;
    // Létrán a felvétel gombjait nyomja; ha így ennyire (egység) eltér, elengedi a létrát, és a felvétel íve szerint megy.
    private const float LadderDrift = 14f;
    // Ennyi képkockáig nem látja, és elveszettnek veszi.
    private const int LostTicks = 72;
    // Ennyit változhat a sebesség egy képkocka alatt (ennyit tud egy ember fékezéssel és ellentartással).
    private const float MaxAccel = 34f;
    private const float MaxSpeed = 380f;
    // Ennyi képkocka után, ha a felvett mozgás közben nem tudott pontosan lőni, megáll.
    private const int StopAfter = 34;

    private readonly IReadOnlyList<ShadowFrame> _frames;
    private readonly ShadowSkill _skill;
    private readonly bool _noScope;
    private readonly Random _rng;

    private int _index;
    private int _driftTicks;
    private bool _offLadder;
    private int _seenTicks;
    private int _reactLeft;
    private bool _reactFromSearch;
    private int _unseenTicks;

    // Harc.
    private int _fightTicks;
    private int _flickTicks;
    private float _fromPitch, _fromYaw;
    private float _pitch, _yaw;
    private (float Right, float Up) _error;
    private int _shotIndex;
    private int _sinceShot;
    private int _burstLeft;
    private int _pause;
    private int _press;
    private int _sinceSlow;
    private int _stopLeft;
    private int _sinceZoom = 100;
    private int _scopedTicks;
    private (ShadowRecording Recording, ShadowFight Fight)? _clip;
    private int _clipIndex;
    private float _mirror = 1f;
    private int _blocked;
    private Vector3 _lastPosition;
    private Vector2 _lastVelocity;
    private Vector3 _lastSeenHead;
    // Felvett harc nélkül: jobbra-balra lép.
    private int _strafeLeft;
    private float _strafe;

    public ShadowPhase Phase { get; private set; } = ShadowPhase.Follow;
    // A naplóba: miért hagyta el a felvételt, és a mért adatok.
    public string LeftBecause { get; private set; } = "";
    public int FollowTicks { get; private set; }
    public int FightTicks { get; private set; }
    public int SearchTicks { get; private set; }
    public int FireTicks { get; private set; }
    public int Contacts { get; private set; }
    public int FirstReaction { get; private set; } = -1;
    public int Rejoined { get; private set; }
    // Melyik képkockánál szakadt le a felvételről (−1: nem).
    public int LostAt { get; private set; } = -1;
    // Létrán töltött képkockák, ott a legnagyobb eltérés, és hányszor kellett elengedni a létrát.
    public int LadderTicks { get; private set; }
    public float LadderDriftMax { get; private set; }
    public int LadderDropped { get; private set; }
    public double DriftSum { get; private set; }
    public float DriftMax { get; private set; }

    public ShadowPilot(ShadowRecording recording, ShadowSkill skill, Random rng)
    {
        _frames = recording.Frames;
        _skill = skill;
        _noScope = recording.Loadout.Special == ArenaSpecial.NoScope;
        _rng = rng;
    }

    public void Release(string why)
    {
        Phase = ShadowPhase.Released;
        LeftBecause = why;
    }

    public ShadowOrder Tick(in ShadowSense sense)
    {
        if (Phase != ShadowPhase.Released && (!ShadowMath.Finite(sense.Position) || !ShadowMath.Finite(sense.EnemyHead))) Release("hibás hely");
        return Phase switch
        {
            ShadowPhase.Follow => Follow(sense),
            ShadowPhase.React => React(sense),
            ShadowPhase.Fight => Fight(sense),
            ShadowPhase.Search => Search(sense),
            _ => ShadowOrder.Release,
        };
    }

    private static Vector3 Eye(in ShadowSense sense) => sense.Position + new Vector3(0, 0, ShadowMath.EyeHeight(sense.Duck));

    // Két egymás utáni képkocka kell, hogy egy pillanatnyi átlátás ne számítson.
    private bool Noticed(in ShadowSense sense)
    {
        if (sense.Hurt) return true;
        var sees = sense.LineOfSight && ShadowMath.InView(sense.Pitch, sense.Yaw, Eye(sense), sense.EnemyHead);
        _seenTicks = sees ? _seenTicks + 1 : 0;
        return _seenTicks >= 2;
    }

    private void StartReact(in ShadowSense sense, bool fromSearch)
    {
        Phase = ShadowPhase.React;
        _reactFromSearch = fromSearch;
        // A mért reakcióidő a feltűnéstől az első lövésig tart: a ráfordulás ideje is benne van.
        var (pitch, yaw) = ShadowMath.AnglesTo(Eye(sense), sense.EnemyHead);
        var angle = ShadowMath.AngleBetween(sense.Pitch, sense.Yaw, pitch, yaw);
        var reaction = _skill.SampleReaction(_rng);
        // Ami a szeme sarkában tűnik fel, azt később veszi észre.
        if (angle > 30f) reaction += 4;
        _reactLeft = Math.Max(5, reaction - (int)FlickTicks(angle));
        Contacts += 1;
        if (FirstReaction < 0) FirstReaction = reaction;
        _seenTicks = 0;
        _unseenTicks = 0;
        _lastSeenHead = sense.EnemyHead;
    }

    private void StartSearch(string why)
    {
        Phase = ShadowPhase.Search;
        if (LeftBecause.Length == 0) LeftBecause = why;
        _seenTicks = 0;
    }

    // --- A felvétel követése ---------------------------------------------------------------------------------------------
    private ShadowOrder Follow(in ShadowSense sense)
    {
        if (Noticed(sense))
        {
            StartReact(sense, fromSearch: false);
            return React(sense);
        }
        return Step(sense) ?? Search(sense);
    }

    // Egy lépés a felvételen; null, ha vége, vagy leszakadt róla.
    private ShadowOrder? Step(in ShadowSense sense)
    {
        if (_index + 1 >= _frames.Count)
        {
            StartSearch("vége a felvételnek");
            return null;
        }
        var here = _frames[_index];
        var next = _frames[_index + 1];
        var drift = Vector3.Distance(sense.Position, here.Position);
        FollowTicks += 1;
        DriftSum += drift;
        if (drift > DriftMax) DriftMax = drift;
        _driftTicks = drift > MaxDrift ? _driftTicks + 1 : 0;
        if (_driftTicks > RejoinAfter && Rejoin(sense)) return Step(sense);
        if (_driftTicks > MaxDriftTicks)
        {
            LostAt = _index;
            StartSearch("leszakadt a felvételről");
            return null;
        }
        _index += 1;
        var toNext = (next.Position - sense.Position) * ShadowMath.TickRate;
        var flat = Limit(new Vector2(toNext.X, toNext.Y), MaxSpeed);
        // A talajon a lépcsőt és a lejtőt a játék intézi; a levegőben a felvétel íve szerint.
        var walking = here.Ground && next.Ground && sense.Ground;
        float? vertical = walking ? 0f : Math.Clamp(toNext.Z, -1500f, 600f);
        var keys = next.Keys & ShadowKeys.Duck;
        if (here.Ground && sense.Ground && !next.Ground && next.Position.Z > here.Position.Z + 2f) keys |= ShadowKeys.Jump;
        if (WantsZoom(sense, next.Scoped)) keys |= ShadowKeys.Attack2;
        keys |= OnLadder(here, next, drift);
        return new ShadowOrder(true, true, flat, vertical, next.Pitch, next.Yaw, keys);
    }

    // Létrán a játék a kért sebességet nem veszi figyelembe, a gombokból és a nézésből számol (2026-12-22, a tulajdonos
    // próbája: gombok nélkül az árnyék megállt a létrán, átlag 23 egységre a felvételtől).
    private ShadowKeys OnLadder(in ShadowFrame here, in ShadowFrame next, float drift)
    {
        if (((here.Keys | next.Keys) & ShadowKeys.Ladder) == 0)
        {
            _offLadder = false;
            return ShadowKeys.None;
        }
        LadderTicks += 1;
        if (drift > LadderDriftMax) LadderDriftMax = drift;
        if (!_offLadder && drift > LadderDrift)
        {
            _offLadder = true;
            LadderDropped += 1;
        }
        return _offLadder ? ShadowKeys.Detach : ShadowKeys.Ladder | (next.Keys & (ShadowKeys.Move | ShadowKeys.Jump));
    }

    // Elakadt vagy arrébb lökték: a felvétel következő szakaszán a hozzá legközelebbi hely, ha elérhető közel van.
    private bool Rejoin(in ShadowSense sense)
    {
        var best = -1;
        var near = RejoinWithin;
        for (var i = _index + 1; i < Math.Min(_frames.Count - 1, _index + RejoinAhead); i++)
        {
            if (MathF.Abs(_frames[i].Position.Z - sense.Position.Z) > 18f) continue;
            var distance = Vector3.Distance(_frames[i].Position, sense.Position);
            if (distance >= near) continue;
            near = distance;
            best = i;
        }
        if (best < 0) return false;
        _index = best;
        _driftTicks = 0;
        Rejoined += 1;
        return true;
    }

    private ShadowOrder React(in ShadowSense sense)
    {
        _reactLeft -= 1;
        if (sense.LineOfSight)
        {
            _unseenTicks = 0;
            _lastSeenHead = sense.EnemyHead;
        }
        else _unseenTicks += 1;
        if (_reactLeft <= 0)
        {
            if (_unseenTicks > 32)
            {
                // Csak egy pillanatra tűnt fel: megy tovább.
                Phase = _reactFromSearch ? ShadowPhase.Search : ShadowPhase.Follow;
                return Tick(sense);
            }
            StartFight(sense);
            return Fight(sense);
        }
        if (_reactFromSearch) { SearchTicks += 1; return ShadowOrder.Look; }
        if (Step(sense) is { } order) return order;
        // Reakció közben ért véget a felvétel: a hátralévő időben a játék botja viszi.
        Phase = ShadowPhase.React;
        _reactFromSearch = true;
        return ShadowOrder.Look;
    }

    private ShadowOrder Search(in ShadowSense sense)
    {
        SearchTicks += 1;
        if (Noticed(sense)) StartReact(sense, fromSearch: true);
        return ShadowOrder.Look;
    }

    // --- Harc ------------------------------------------------------------------------------------------------------------
    private void StartFight(in ShadowSense sense)
    {
        if (_skill.Weapon == ShadowWeapon.Knife)
        {
            // Késsel a játék botja támad.
            Release("késes kör");
            return;
        }
        Phase = ShadowPhase.Fight;
        _fightTicks = 0;
        _fromPitch = _pitch = sense.Pitch;
        _fromYaw = _yaw = sense.Yaw;
        _shotIndex = 0;
        _sinceShot = 100;
        _error = _skill.SampleError(0, _rng);
        var (pitch, yaw) = Aim(sense);
        _flickTicks = (int)MathF.Round(FlickTicks(ShadowMath.AngleBetween(_pitch, _yaw, pitch, yaw)) * (0.85f + 0.3f * _rng.NextSingle()));
        NewBurst(sense);
        _pause = 0;
        _press = 0;
        _sinceSlow = 0;
        _stopLeft = 0;
        _lastPosition = sense.Position;
        _lastVelocity = new Vector2(sense.Velocity.X, sense.Velocity.Y);
        NewClip();
    }

    // A ráfordulás ideje: nagyobb szögnél több, de nem egyenesen arányosan (10 fok kb. 0,17 mp, 90 fok kb. 0,27).
    private static float FlickTicks(float angle) => 5f + 2.2f * MathF.Log2(1f + angle / 2f);

    private ShadowOrder Fight(in ShadowSense sense)
    {
        if (Phase == ShadowPhase.Released) return ShadowOrder.Release;
        _fightTicks += 1;
        FightTicks += 1;
        _unseenTicks = sense.LineOfSight ? 0 : _unseenTicks + 1;
        if (sense.LineOfSight) _lastSeenHead = sense.EnemyHead;
        if (_unseenTicks > LostTicks)
        {
            StartSearch("elvesztette az ellenfelet");
            return Search(sense);
        }
        if (sense.Shot) AfterShot(sense);
        else _sinceShot += 1;
        if (_sinceShot > ShadowRecorder.BurstGap) _shotIndex = 0;

        TurnToAim(sense);
        var speed = ShadowMath.Flat(sense.Velocity);
        var (velocity, recorded) = FightMove(sense, speed);
        var keys = recorded & (ShadowKeys.Duck | ShadowKeys.Jump);
        var snipes = _skill.Weapon == ShadowWeapon.Sniper;
        _scopedTicks = sense.Scoped ? _scopedTicks + 1 : 0;
        if (snipes && WantsZoom(sense, !_noScope)) keys |= ShadowKeys.Attack2;
        // Lövés: kész a ráfordulás, látja, és áll (vagy a felvételen is mozgás közben lőtt).
        var steady = speed < (snipes ? 50f : 85f);
        _sinceSlow = steady ? 0 : _sinceSlow + 1;
        var ready = _fightTicks > _flickTicks && sense.LineOfSight && (steady || (!snipes && (recorded & ShadowKeys.Attack) != 0))
            && (!snipes || _noScope || _scopedTicks > 8);
        if (_pause > 0) _pause -= 1;
        else if (ready && Trigger())
        {
            keys |= ShadowKeys.Attack;
            FireTicks += 1;
        }
        return new ShadowOrder(true, true, velocity, null, _pitch, _yaw, keys);
    }

    // A sorozatlövő fegyvert nyomva tartja, a többit kattintja.
    private bool Trigger()
    {
        if (_skill.Weapon == ShadowWeapon.Rifle) return true;
        _press = (_press + 1) % 5;
        return _press is 1 or 2;
    }

    private void AfterShot(in ShadowSense sense)
    {
        _sinceShot = 0;
        _shotIndex += 1;
        _burstLeft -= 1;
        if (_burstLeft <= 0)
        {
            _pause = 9 + _rng.Next(12);
            NewBurst(sense);
        }
        _error = _skill.SampleError(_shotIndex, _rng);
    }

    private void NewBurst(in ShadowSense sense) => _burstLeft = _skill.SampleBurst(Vector3.Distance(sense.Position, sense.EnemyHead), _rng);

    // Hová nézzen, hogy a lövés a kiválasztott helyre menjen (a visszarúgást leveszi).
    private (float Pitch, float Yaw) Aim(in ShadowSense sense)
    {
        var (pitch, yaw) = ShadowMath.AimAngles(Eye(sense) + sense.Velocity / ShadowMath.TickRate, _lastSeenHead, _error.Right, _error.Up);
        return (Math.Clamp(pitch - sense.PunchPitch, -89f, 89f), ShadowMath.Normalize(yaw - sense.PunchYaw));
    }

    private void TurnToAim(in ShadowSense sense)
    {
        var (pitch, yaw) = Aim(sense);
        if (_fightTicks <= _flickTicks)
        {
            // Ráfordulás: lassan indul, a közepén a leggyorsabb, a végén lefékez.
            var t = Math.Clamp(_fightTicks / (float)_flickTicks, 0f, 1f);
            var s = t * t * t * (10f + t * (6f * t - 15f));
            _pitch = _fromPitch + (pitch - _fromPitch) * s;
            _yaw = ShadowMath.Normalize(_fromYaw + ShadowMath.Normalize(yaw - _fromYaw) * s);
            return;
        }
        _pitch += Math.Clamp((pitch - _pitch) * 0.35f, -8f, 8f);
        _yaw = ShadowMath.Normalize(_yaw + Math.Clamp(ShadowMath.Normalize(yaw - _yaw) * 0.35f, -8f, 8f));
    }

    private void NewClip()
    {
        _clip = _skill.PickFight(_rng);
        _clipIndex = _clip?.Fight.Start ?? 0;
        _mirror = _rng.Next(2) == 0 ? 1f : -1f;
        _blocked = 0;
    }

    // A mozgás harc közben, és a felvétel ehhez tartozó gombjai.
    private (Vector2 Velocity, ShadowKeys Keys) FightMove(in ShadowSense sense, float speed)
    {
        // Falnak ment: a másik irányba.
        var moved = ShadowMath.Flat(sense.Position - _lastPosition) * ShadowMath.TickRate;
        _lastPosition = sense.Position;
        _blocked = _lastVelocity.Length() > 80f && moved < _lastVelocity.Length() * 0.35f ? _blocked + 1 : 0;
        if (_blocked > 5)
        {
            _mirror = -_mirror;
            _strafe = -_strafe;
            _blocked = 0;
        }
        var wish = Vector2.Zero;
        var keys = ShadowKeys.None;
        if (_clip is { } clip)
        {
            var frames = clip.Recording.Frames;
            if (_clipIndex + 1 >= Math.Min(clip.Fight.End, frames.Count))
            {
                NewClip();
                clip = _clip!.Value;
                frames = clip.Recording.Frames;
            }
            var (forward, right) = LocalMove(frames, _clipIndex);
            wish = Turn(sense, forward, right * _mirror);
            keys = frames[_clipIndex].Keys;
            // Ugrás csak onnan, ahol ő is a talajról indult.
            if (!frames[_clipIndex].Ground || frames[_clipIndex + 1].Ground) keys &= ~ShadowKeys.Jump;
            _clipIndex += 1;
        }
        else
        {
            if (--_strafeLeft <= 0)
            {
                _strafe = _strafe > 0 ? -1f : 1f;
                _strafeLeft = 20 + _rng.Next(26);
            }
            wish = Turn(sense, 0f, _strafe * 210f);
        }
        // Rég nem tudott pontosan lőni: megáll egy sorozatra.
        if (_stopLeft == 0 && _fightTicks > _flickTicks && _pause == 0 && _sinceSlow > StopAfter) _stopLeft = 30;
        if (_stopLeft > 0)
        {
            _stopLeft -= 1;
            wish = Vector2.Zero;
            keys &= ~ShadowKeys.Jump;
        }
        var current = new Vector2(sense.Velocity.X, sense.Velocity.Y);
        var velocity = Limit(current + Limit(wish - current, MaxAccel), MaxSpeed);
        // A levegőben nem fékezhet.
        if (!sense.Ground) velocity = current;
        _lastVelocity = velocity;
        return (velocity, keys);
    }

    // A felvett sebesség az akkori ellenfélhez képest: előre (felé) és jobbra.
    internal static (float Forward, float Right) LocalMove(IReadOnlyList<ShadowFrame> frames, int index)
    {
        var here = frames[index];
        var next = frames[Math.Min(index + 1, frames.Count - 1)];
        var v = (next.Position - here.Position) * ShadowMath.TickRate;
        var d = new Vector2(here.EnemyHead.X - here.Position.X, here.EnemyHead.Y - here.Position.Y);
        if (d.LengthSquared() < 1f) return (0f, 0f);
        d = Vector2.Normalize(d);
        return (v.X * d.X + v.Y * d.Y, v.X * d.Y - v.Y * d.X);
    }

    private Vector2 Turn(in ShadowSense sense, float forward, float right)
    {
        var d = new Vector2(_lastSeenHead.X - sense.Position.X, _lastSeenHead.Y - sense.Position.Y);
        if (d.LengthSquared() < 1f) return Vector2.Zero;
        d = Vector2.Normalize(d);
        return new Vector2(d.X * forward + d.Y * right, d.Y * forward - d.X * right);
    }

    // Kattintson-e a távcsőre, hogy a kívánt állapotba kerüljön (0,3 mp-enként legfeljebb egyszer).
    private bool WantsZoom(in ShadowSense sense, bool scoped)
    {
        _sinceZoom += 1;
        if (_noScope || _skill.Weapon != ShadowWeapon.Sniper || sense.Scoped == scoped || _sinceZoom < 20) return false;
        _sinceZoom = 0;
        return true;
    }

    private static Vector2 Limit(Vector2 v, float max) => v.LengthSquared() > max * max ? Vector2.Normalize(v) * max : v;
}

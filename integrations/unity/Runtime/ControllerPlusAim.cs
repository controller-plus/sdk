using System;
using System.Collections.Generic;
using UnityEngine;

namespace ControllerPlus
{
    /// <summary>The line of the phone that points at the screen: its top, bottom, right or left edge, its back, or its front (the glass).</summary>
    public enum AimLine { Top, Bottom, Back, Front, Right, Left }

    /// <summary>How the phone is turned: from its own axes (x to the right of its screen, y to its top edge, z out of the glass)
    /// to the room's (x right, y forward, z up). A MotionSample converts to it.</summary>
    [Serializable]
    public struct PhonePose
    {
        public double x, y, z, w;
        public PhonePose(double x, double y, double z, double w) { this.x = x; this.y = y; this.z = z; this.w = w; }
        public static implicit operator PhonePose(MotionSample sample) { return new PhonePose(sample.qx, sample.qy, sample.qz, sample.qw); }
        /// <summary>The same turn for a Unity object whose forward (z) is the phone's top edge and whose up (y) comes out of its glass.
        /// Unity's room is x right, y up, z forward.</summary>
        public Quaternion ToUnity() { return new Quaternion((float)-x, (float)-z, (float)-y, (float)w); }
        internal double Length { get { return Math.Sqrt(x * x + y * y + z * z + w * w); } }
        internal bool Unit(out PhonePose unit)
        {
            double n = Length;
            if (!(Math.Abs(n - 1) <= .01)) { unit = default(PhonePose); return false; }
            unit = new PhonePose(x / n, y / n, z / n, w / n); return true;
        }
        internal Axis Turn(double a, double b, double c)
        {
            return new Axis((1 - 2 * (y * y + z * z)) * a + 2 * (x * y - w * z) * b + 2 * (x * z + w * y) * c,
                2 * (x * y + w * z) * a + (1 - 2 * (x * x + z * z)) * b + 2 * (y * z - w * x) * c,
                2 * (x * z - w * y) * a + 2 * (y * z + w * x) * b + (1 - 2 * (x * x + y * y)) * c);
        }
        internal readonly struct Axis { internal readonly double x, y, z; internal Axis(double x, double y, double z) { this.x = x; this.y = y; this.z = z; } }
    }

    /// <summary>Where the phone points, in radians: yaw to the right, pitch upward.</summary>
    [Serializable]
    public struct AimAngles
    {
        public double yaw, pitch;
        public AimAngles(double yaw, double pitch) { this.yaw = yaw; this.pitch = pitch; }
        internal bool Finite { get { return !double.IsNaN(yaw + pitch) && !double.IsInfinity(yaw) && !double.IsInfinity(pitch); } }
    }

    /// <summary>Yaw to the right, pitch upward and roll about the phone's long side, in radians.</summary>
    [Serializable]
    public struct PhoneAngles { public double yaw, pitch, roll; }

    /// <summary>A spot of the game's screen as fractions: x from its left edge, y down from its top edge. Outside 0 to 1 is off the screen.</summary>
    [Serializable]
    public struct AimSpot
    {
        public double x, y;
        public AimSpot(double x, double y) { this.x = x; this.y = y; }
        public static implicit operator Vector2(AimSpot spot) { return new Vector2((float)spot.x, (float)spot.y); }
    }

    /// <summary>How large something looks from where the player stands, in radians.</summary>
    [Serializable]
    public struct AimSize
    {
        public double width, height;
        public AimSize(double width, double height) { this.width = width; this.height = height; }
        public static AimSize Degrees(double width, double height) { return new AimSize(width * Math.PI / 180, height * Math.PI / 180); }
    }

    /// <summary>Where the screen is for one player and how large it looks from there: the result of a line-up. Plain numbers, so a game can save it.</summary>
    [Serializable]
    public struct AimScreen
    {
        /// <summary>The heading of straight ahead, and the middle of the screen on a wall one unit away: right and up of straight ahead.</summary>
        public double yaw, right, up;
        /// <summary>Screen widths (x) and heights (y) for each unit of that wall.</summary>
        public double x, y;
        /// <summary>True after a line-up with four corners: each half of the screen then has its own size.</summary>
        public bool halves;
        public double leftHalf, rightHalf, topHalf, bottomHalf;
        /// <summary>True where the shots were too close together and the size came from the other side or the least size.</summary>
        public bool shortX, shortY;
    }

    /// <summary>An aim that SteadyAim keeps calm. Pass it back on the next call; it can be used as AimAngles. Rates are radians a second.</summary>
    [Serializable]
    public struct SteadyPointing
    {
        public double yaw, pitch, rawYaw, rawPitch, yawRate, pitchRate;
        public static implicit operator AimAngles(SteadyPointing steady) { return new AimAngles(steady.yaw, steady.pitch); }
    }

    /// <summary>Aiming a Remote at the screen like a light gun. The same sums as the web SDK's remote-aim.mjs, explained in
    /// https://controller.plus/docs/remote.html (Aim at the screen). No scene objects and no garbage; null means there is no answer.</summary>
    public static class ControllerPlusAim
    {
        private const double Deg = Math.PI / 180;
        private static readonly AimSpot[] FourSpots = { new AimSpot(.1, .14), new AimSpot(.9, .14), new AimSpot(.9, .86), new AimSpot(.1, .86) }, TwoSpots = { new AimSpot(.1, .14), new AimSpot(.9, .86) };
        /// <summary>Where to draw the four corner targets of a line-up, clockwise from the top left. With the shot at the middle first, five shots.</summary>
        public static IReadOnlyList<AimSpot> AimCorners { get { return FourSpots; } }
        /// <summary>The quicker line-up's two corners, top left and bottom right. With the shot at the middle first, three shots.</summary>
        public static IReadOnlyList<AimSpot> AimTargets { get { return TwoSpots; } }
        /// <summary>The smallest screen a hand can hold a phone steady enough for: 16 by 9 degrees. Use it as `least`.</summary>
        public static readonly AimSize LeastScreen = AimSize.Degrees(16, 9);

        private static double Wrap(double a) { return Math.Atan2(Math.Sin(a), Math.Cos(a)); }
        private static PhonePose.Axis Line(PhonePose q, AimLine line)
        {
            switch (line)
            {
                case AimLine.Top: return q.Turn(0, 1, 0);
                case AimLine.Bottom: return q.Turn(0, -1, 0);
                case AimLine.Front: return q.Turn(0, 0, 1);
                case AimLine.Right: return q.Turn(1, 0, 0);
                case AimLine.Left: return q.Turn(-1, 0, 0);
                default: return q.Turn(0, 0, -1);
            }
        }

        /// <summary>A first guess from one pose: Top while the top edge is within 60 degrees of level, else Back. One pose cannot tell which
        /// end leads, so read the line from a line-up's shots with AimBarrel. Null without a valid pose.</summary>
        public static AimLine? AimAxis(PhonePose pose)
        {
            PhonePose q; if (!pose.Unit(out q)) return null;
            return Math.Abs(Line(q, AimLine.Top).z) <= Math.Sin(60 * Deg) ? AimLine.Top : AimLine.Back;
        }

        /// <summary>The line of the phone that points, read from the poses of three shots: the middle of the screen, the top left target and the
        /// bottom right one. It is the line that stayed near level and tipped down between the two corners, however the phone is held.
        /// Null without three valid poses.</summary>
        public static AimLine? AimBarrel(PhonePose centre, PhonePose first, PhonePose second)
        {
            PhonePose middle, one, two; if (!centre.Unit(out middle) || !first.Unit(out one) || !second.Unit(out two)) return null;
            bool found = false; AimLine best = AimLine.Top; double bestRank = 0, bestTipped = 0;
            for (AimLine line = AimLine.Top; line <= AimLine.Left; line++)
            {
                PhonePose.Axis a = Line(one, line), b = Line(two, line);
                double pitchA = Pitch(a), pitchB = Pitch(b);
                // A line that points up or down has no heading to aim with.
                if (Math.Abs(Pitch(Line(middle, line))) > 60 * Deg || Math.Abs(pitchA) > 60 * Deg || Math.Abs(pitchB) > 60 * Deg) continue;
                // A phone that clearly turned left between the two corners took them the wrong way round: the barrel then tipped up, not down.
                double turn = Wrap(Math.Atan2(b.x, b.y) - Math.Atan2(a.x, a.y));
                double tipped = (pitchA - pitchB) * (turn < -2 * Deg ? -1 : 1), rank = tipped * (line == AimLine.Top || line == AimLine.Bottom ? 1.25 : 1);
                if (!found || rank > bestRank) { found = true; best = line; bestRank = rank; bestTipped = tipped; }
            }
            if (found && bestTipped >= 2 * Deg) return best;
            // The phone did not tip. One pose says which line; of its two ends, the one that tipped the right way at all.
            AimLine? guess = AimAxis(centre);
            if (guess != AimLine.Top) return guess;
            return Line(one, AimLine.Top).z >= Line(two, AimLine.Top).z ? AimLine.Top : AimLine.Bottom;
        }
        private static double Pitch(PhonePose.Axis v) { return Math.Asin(Math.Max(-1, Math.Min(1, v.z))); }

        /// <summary>Where that line of the phone points. Rolling the phone about it changes nothing. Null without a valid pose, and when the line
        /// points straight up or down.</summary>
        public static AimAngles? RemoteAim(PhonePose pose, AimLine axis = AimLine.Back)
        {
            PhonePose q; if (!pose.Unit(out q)) return null;
            return Heading(Line(q, axis));
        }
        public static AimAngles? RemoteAim(PhonePose? pose, AimLine axis = AimLine.Back) { return pose.HasValue ? RemoteAim(pose.Value, axis) : null; }
        /// <summary>The same for any direction in the phone's own axes.</summary>
        public static AimAngles? RemoteAim(PhonePose pose, double x, double y, double z)
        {
            PhonePose q; if (!pose.Unit(out q)) return null;
            return Heading(q.Turn(x, y, z));
        }
        private static AimAngles? Heading(PhonePose.Axis b)
        {
            double flat = Math.Sqrt(b.x * b.x + b.y * b.y);
            if (!(flat >= 1e-6)) return null;
            return new AimAngles(Math.Atan2(b.x, b.y), Math.Atan2(b.z, flat));
        }

        // Where a pointing meets the wall the player faces, one unit away. False beyond 80 degrees to a side: it no longer meets that wall in front.
        private static bool OnWall(double yaw, AimAngles pointing, out double right, out double up)
        {
            double turn = Wrap(pointing.yaw - yaw); right = up = 0;
            if (!(Math.Abs(turn) <= 80 * Deg)) return false;
            right = Math.Tan(turn); up = Math.Tan(pointing.pitch) / Math.Cos(turn); return true;
        }

        /// <summary>The screen from the shots at two opposite corners: `first` at the top left target, `second` at the bottom right one.
        /// `centre` is the shot at the middle of the screen; without it straight ahead is halfway between the two. `least` is the smallest size
        /// the screen is taken to be (LeastScreen): with it shots that are too close together still give a screen, marked in shortX and shortY.
        /// `aspect` is the picture's width over height; a side measured far too small is then taken from the other one. Null when there is no
        /// answer: a shot missing or more than 80 degrees to a side, or, without `least`, shots that are not those two corners.</summary>
        public static AimScreen? AimMap(AimAngles? first, AimAngles? second, AimAngles? centre = null, AimSize? least = null, double aspect = 0, IReadOnlyList<AimSpot> targets = null)
        {
            if (targets == null) targets = AimTargets;
            if (!first.HasValue || !second.HasValue || !first.Value.Finite || !second.Value.Finite || centre.HasValue && !centre.Value.Finite || targets.Count < 2) return null;
            AimAngles one = first.Value, two = second.Value; double u1 = targets[0].x, v1 = targets[0].y, u2 = targets[1].x, v2 = targets[1].y;
            double right = Wrap(two.yaw - one.yaw), down = one.pitch - two.pitch;
            if (!least.HasValue && !(right >= 4 * Deg && right <= 120 * Deg && down >= 2.5 * Deg && down <= 100 * Deg)) return null;
            var map = new AimScreen { yaw = centre.HasValue ? centre.Value.yaw : Wrap(one.yaw + right * (.5 - u1) / (u2 - u1)) };
            double ax, ay, bx, by, cx = 0, cy = 0;
            if (!OnWall(map.yaw, one, out ax, out ay) || !OnWall(map.yaw, two, out bx, out by) || centre.HasValue && !OnWall(map.yaw, centre.Value, out cx, out cy)) return null;
            double wide = bx - ax, tall = ay - by;
            if (aspect > 0)
            {
                double fullWide = wide / (u2 - u1), fullTall = tall / (v2 - v1);
                if (fullWide > 0 && !(fullTall >= .6 * fullWide / aspect)) { tall = fullWide / aspect * (v2 - v1); map.shortY = true; }
                else if (fullTall > 0 && !(fullWide >= .6 * fullTall * aspect)) { wide = fullTall * aspect * (u2 - u1); map.shortX = true; }
            }
            if (least.HasValue)
            {
                double leastWide = (u2 - u1) * 2 * Math.Tan(least.Value.width / 2), leastTall = (v2 - v1) * 2 * Math.Tan(least.Value.height / 2);
                if (!(wide >= leastWide)) { wide = leastWide; map.shortX = true; }
                if (!(tall >= leastTall)) { tall = leastTall; map.shortY = true; }
            }
            else if (!(wide > 1e-6) || !(tall > 1e-6)) return null;
            map.x = (u2 - u1) / wide; map.y = (v2 - v1) / tall;
            // The spot of the wall that is the middle of the screen: what each shot says it is, averaged.
            double middleRight = ax + (.5 - u1) / map.x + bx + (.5 - u2) / map.x, middleUp = ay + (v1 - .5) / map.y + by + (v2 - .5) / map.y;
            map.right = centre.HasValue ? (middleRight + cx) / 3 : middleRight / 2; map.up = centre.HasValue ? (middleUp + cy) / 3 : middleUp / 2;
            return map;
        }

        /// <summary>The screen from a list of corner shots in the order of AimCorners (four) or AimTargets (two). Four corners need `centre` and give
        /// each half of the screen its own size, so a player who stands to one side still aims true.</summary>
        public static AimScreen? AimMap(IReadOnlyList<AimAngles?> shots, AimAngles? centre = null, AimSize? least = null, double aspect = 0, IReadOnlyList<AimSpot> targets = null)
        {
            if (shots == null) return null;
            if (shots.Count == 2) return AimMap(shots[0], shots[1], centre, least, aspect, targets);
            if (targets == null) targets = AimCorners;
            double cx, cy;
            if (shots.Count != 4 || targets.Count != 4 || !centre.HasValue || !centre.Value.Finite || !OnWall(centre.Value.yaw, centre.Value, out cx, out cy)) return null;
            double left = 0, right = 0, top = 0, bottom = 0, leftSpan = 0, rightSpan = 0, topSpan = 0, bottomSpan = 0;
            for (int i = 0; i < 4; i++)
            {
                double x, y, u = targets[i].x, v = targets[i].y;
                if (!shots[i].HasValue || !shots[i].Value.Finite || !OnWall(centre.Value.yaw, shots[i].Value, out x, out y)) return null;
                if (u < .5) { left -= x - cx; leftSpan += .5 - u; }
                if (u > .5) { right += x - cx; rightSpan += u - .5; }
                if (v < .5) { top += y - cy; topSpan += .5 - v; }
                if (v > .5) { bottom -= y - cy; bottomSpan += v - .5; }
            }
            var map = new AimScreen { yaw = centre.Value.yaw, right = cx, up = cy, halves = true,
                leftHalf = left > 1e-6 ? leftSpan / left : double.NaN, rightHalf = right > 1e-6 ? rightSpan / right : double.NaN,
                topHalf = top > 1e-6 ? topSpan / top : double.NaN, bottomHalf = bottom > 1e-6 ? bottomSpan / bottom : double.NaN };
            if (!Halves(ref map.leftHalf, ref map.rightHalf, ref map.shortX, least.HasValue) || !Halves(ref map.topHalf, ref map.bottomHalf, ref map.shortY, least.HasValue)) return null;
            double leastWide = least.HasValue ? 2 * Math.Tan(least.Value.width / 2) : 0, leastTall = least.HasValue ? 2 * Math.Tan(least.Value.height / 2) : 0;
            if (least.HasValue)
            {
                if (!(map.leftHalf > 0)) map.leftHalf = map.rightHalf = 1 / leastWide;
                if (!(map.topHalf > 0)) map.topHalf = map.bottomHalf = 1 / leastTall;
            }
            if (aspect > 0)
            {
                double wide = Whole(map.leftHalf, map.rightHalf), tall = Whole(map.topHalf, map.bottomHalf);
                if (!(tall >= .6 * wide / aspect)) { Resize(ref map.topHalf, ref map.bottomHalf, wide / aspect, tall); map.shortY = true; }
                else if (!(wide >= .6 * tall * aspect)) { Resize(ref map.leftHalf, ref map.rightHalf, tall * aspect, wide); map.shortX = true; }
            }
            if (least.HasValue)
            {
                double wide = Whole(map.leftHalf, map.rightHalf), tall = Whole(map.topHalf, map.bottomHalf);
                if (!(wide >= leastWide)) { Resize(ref map.leftHalf, ref map.rightHalf, leastWide, wide); map.shortX = true; }
                if (!(tall >= leastTall)) { Resize(ref map.topHalf, ref map.bottomHalf, leastTall, tall); map.shortY = true; }
            }
            map.x = (map.leftHalf + map.rightHalf) / 2; map.y = (map.topHalf + map.bottomHalf) / 2;
            return map;
        }
        // A half that the shots measured the wrong way round, or not at all, is taken from the other half.
        private static bool Halves(ref double a, ref double b, ref bool shortened, bool least)
        {
            if (a > 0 && b > 0) return true;
            shortened = true;
            if (a > 0) b = a; else if (b > 0) a = b; else { a = b = double.NaN; return least; }
            return true;
        }
        private static double Whole(double a, double b) { return .5 / a + .5 / b; }
        private static void Resize(ref double a, ref double b, double size, double now) { double k = now / size; a *= k; b *= k; }

        /// <summary>The spot of the screen the phone points at. Values outside 0 to 1 are off the screen. Null without a screen or a pointing, and when
        /// the phone points more than 80 degrees to a side of the screen.</summary>
        public static AimSpot? AimPoint(AimScreen? map, AimAngles? pointing)
        {
            double x, y; if (!map.HasValue || !pointing.HasValue || !pointing.Value.Finite || !OnWall(map.Value.yaw, pointing.Value, out x, out y)) return null;
            AimScreen m = map.Value; double dx = x - m.right, dy = y - m.up;
            return new AimSpot(.5 + (m.halves ? dx < 0 ? m.leftHalf : m.rightHalf : m.x) * dx, .5 - (m.halves ? dy > 0 ? m.topHalf : m.bottomHalf : m.y) * dy);
        }

        /// <summary>The same screen with `pointing` as its middle: after the player pressed CENTER, or to follow the slow creep of a phone's heading.</summary>
        public static AimScreen? AimCentre(AimScreen? map, AimAngles? pointing)
        {
            if (!map.HasValue || !pointing.HasValue || !pointing.Value.Finite) return map;
            AimScreen m = map.Value; double turn = Math.Atan(m.right);
            m.yaw = Wrap(pointing.Value.yaw - turn); m.up = Math.Tan(pointing.Value.pitch) / Math.Cos(turn);
            return m;
        }

        /// <summary>Calms a hand without making the aim lag: light smoothing while the phone is almost still, none to speak of while it turns. Call it
        /// once for each new aim with the seconds since the last one and pass the result back as `previous`. A first aim, or a gap of more than a
        /// quarter of a second, starts again. `calm` is the cut-off in hertz at rest (5: about 30 ms behind a still hand), `quick` adds hertz for each
        /// radian a second of turning, `sense` is the cut-off of the turning speed itself.</summary>
        public static SteadyPointing? SteadyAim(SteadyPointing? previous, AimAngles? pointing, double dt, double calm = 5, double quick = 60, double sense = 8)
        {
            if (!pointing.HasValue || !pointing.Value.Finite) return previous;
            AimAngles now = pointing.Value; var next = new SteadyPointing { yaw = now.yaw, pitch = now.pitch, rawYaw = now.yaw, rawPitch = now.pitch };
            if (!previous.HasValue || !((AimAngles)previous.Value).Finite || !(dt > 0) || dt > .25) return next;
            SteadyPointing last = previous.Value;
            next.yawRate = last.yawRate + (Wrap(now.yaw - last.rawYaw) / dt - last.yawRate) * Blend(sense, dt);
            next.pitchRate = last.pitchRate + ((now.pitch - last.rawPitch) / dt - last.pitchRate) * Blend(sense, dt);
            next.yaw = Wrap(last.yaw + Wrap(now.yaw - last.yaw) * Blend(calm + quick * Math.Abs(next.yawRate), dt));
            next.pitch = last.pitch + (now.pitch - last.pitch) * Blend(calm + quick * Math.Abs(next.pitchRate), dt);
            return next;
        }
        private static double Blend(double hertz, double dt) { return 1 - Math.Exp(-2 * Math.PI * hertz * dt); }

        /// <summary>The phone's own yaw, pitch and roll, for a phone held like a pointer or a racket. Null without a valid pose.</summary>
        public static PhoneAngles? RemoteAngles(PhonePose pose)
        {
            PhonePose q; if (!(Math.Abs(pose.x) <= 1 && Math.Abs(pose.y) <= 1 && Math.Abs(pose.z) <= 1 && Math.Abs(pose.w) <= 1) || !pose.Unit(out q)) return null;
            PhonePose.Axis forward = q.Turn(0, 1, 0), right = q.Turn(1, 0, 0), normal = q.Turn(0, 0, 1);
            double flat = Math.Sqrt(forward.x * forward.x + forward.y * forward.y); bool pole = flat < 1e-7;
            // Straight up or down, yaw and roll are one turn. Roll is then 0.
            return new PhoneAngles { yaw = pole ? Math.Atan2(-right.y, right.x) : Math.Atan2(forward.x, forward.y), pitch = Math.Atan2(forward.z, flat), roll = pole ? 0 : Math.Atan2(-right.z, normal.z) };
        }

        /// <summary>The Remote's own pointer from an input's axes 2 and 3: -1 to 1, x to the right and y down. It follows the phone, or the thumb without motion.</summary>
        public static Vector2 RemotePointer(ControllerPlusInput.Controls controls)
        {
            float[] axes = controls == null ? null : controls.axes;
            return new Vector2(PointerAxis(axes, 2), PointerAxis(axes, 3));
        }
        private static float PointerAxis(float[] axes, int index)
        {
            float value = axes != null && axes.Length > index ? axes[index] : 0;
            return float.IsNaN(value) || float.IsInfinity(value) ? 0 : Mathf.Clamp(value, -1, 1);
        }
    }
}

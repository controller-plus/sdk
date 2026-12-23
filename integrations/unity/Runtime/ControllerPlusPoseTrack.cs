using System;
using UnityEngine;

namespace ControllerPlus
{
    /// <summary>
    /// One phone's last half second of poses on the game's own clock, so a game can ask where the phone was when its trigger went down and
    /// where it is now. Feed it every sample from MotionReceived and ask it each frame. It is the pose pipeline of the web SDK's Shooter,
    /// Run and Gun and Racket demos, number for number.
    ///
    /// Every time is in seconds on one clock of the game's choice, the same one in every call: Time.timeAsDouble, or
    /// Time.unscaledTimeAsDouble for a game that aims while paused. `now` is that clock in the frame that makes the call.
    ///
    /// The delay it adds: samples are placed as early as the quickest one lately arrived, so they carry only the network's own delay.
    /// PoseNow reads a little behind that, as far as samples have lately been late plus 6 ms and never more than 40 ms, which is what keeps a
    /// crosshair smooth when Wi-Fi delivers in bursts. Lag tells how far. At 100 samples and 60 frames a second it reads 12 ms back on a steady
    /// link of 20 ms, so the crosshair is 33 ms behind the hand; with samples that come together every 60 or every 100 ms it reads 40 ms back,
    /// 63 and 110 ms behind the hand. Past the newest sample it carries the pose on by the turning of the last samples for at most 50 ms, then
    /// lets it come back. PoseAt adds nothing.
    /// </summary>
    public sealed class ControllerPlusPoseTrack
    {
        /// <summary>A fixed delay that is enough on a steady link: PoseAt(now - PoseDelay). PoseNow finds its own.</summary>
        public const double PoseDelay = .025;
        /// <summary>A player presses when they see the crosshair on the target, which is this long after the phone pointed there.</summary>
        public const double Sight = .07;
        /// <summary>How long a stretch of aiming AimPointAt averages, around the moment asked for.</summary>
        public const double Steady = .1;

        private const int Capacity = 64;
        private readonly double[] times = new double[Capacity];
        private readonly PhonePose[] poses = new PhonePose[Capacity];
        private readonly double[] pressed = new double[16];
        private int first, count, down;
        private double clock = double.NaN, lastSource = double.NaN, need = double.NaN, delay = double.NaN, askedAt = double.NaN;

        public ControllerPlusPoseTrack() { Reset(); }
        /// <summary>How many poses it holds now.</summary>
        public int Count { get { return count; } }
        /// <summary>The time of the newest pose, or NaN without one.</summary>
        public double Newest { get { return count > 0 ? At(count - 1) : double.NaN; } }
        /// <summary>How far behind `now` PoseNow read last time, in seconds.</summary>
        public double Lag { get { return double.IsNaN(delay) ? 0 : delay; } }

        /// <summary>Forget everything: when the phone leaves, when TryGetMotion turns false, when the player picks another control mode.</summary>
        public void Reset() { count = first = down = 0; clock = lastSource = need = delay = askedAt = double.NaN; for (int i = 0; i < 16; i++) pressed[i] = double.NaN; }
        /// <summary>Forget the poses but keep the clock: on RemoteCentred. The phone turned its whole frame with the key, so older poses point elsewhere.
        /// Read the new middle about 0.3 seconds later with RecentPose.</summary>
        public void DropPoses() { count = first = 0; for (int i = 0; i < 16; i++) pressed[i] = double.NaN; }

        /// <summary>Add a sample in the order it came. False when it carries no pose.</summary>
        public bool Record(in MotionSample sample, double now)
        {
            double source = sample.Time / 1000, candidate = now - source;
            if (!sample.HasPose || double.IsNaN(candidate) || double.IsInfinity(candidate)) return false;
            if (!(Math.Abs(candidate - clock) <= .25)) { DropPoses(); clock = candidate; }
            else
            {
                // Follow a lower delay at once, and a game clock that runs ahead of the phone's slowly: at most 5% of the phone's time since the last sample.
                double creep = Math.Max(0, Math.Min(.25, source - lastSource)) * .05, next = Math.Min(candidate, clock + creep);
                if (next != clock)
                {
                    double shift = next - clock; clock = next;
                    for (int i = 0; i < count; i++) times[(first + i) % Capacity] += shift;
                    for (int i = 0; i < 16; i++) pressed[i] += shift;
                }
            }
            lastSource = source;
            double time = source + clock;
            if (count > 0 && (time <= At(count - 1) || time - At(count - 1) > .25)) count = first = 0;
            if (count == Capacity) { first = (first + 1) % Capacity; count--; }
            int slot = (first + count++) % Capacity; times[slot] = time; poses[slot] = sample;
            // The first sample with a button down is the moment of the press.
            int fresh = sample.Buttons & ~down; down = sample.Buttons;
            if (fresh != 0) for (int i = 0; i < 16; i++) if ((fresh & 1 << i) != 0) pressed[i] = time;
            while (count > 1 && time - At(0) > .45) { first = (first + 1) % Capacity; count--; }
            return true;
        }

        /// <summary>The moment a phone button last went down, by the phone's own clock and not the frame that noticed it. `now` when there was no
        /// press in the last 0.3 seconds.</summary>
        public double PressTime(double now, int button = 0) { double at = button >= 0 && button < 16 ? pressed[button] : double.NaN; return Math.Abs(now - at) <= .3 ? at : now; }

        /// <summary>Where the phone was at a time: between the two samples around it. Beyond the samples it holds the oldest or the newest one.
        /// Null without a pose.</summary>
        public PhonePose? PoseAt(double time) { Vector3 turning; return PoseAt(time, out turning); }
        /// <summary>`turning` is how fast it turned then: an axis of the room (as PhonePose has them) times radians a second.</summary>
        public PhonePose? PoseAt(double time, out Vector3 turning)
        {
            PhonePose pose; Spin spin; bool found = Read(time, out pose, out spin); turning = spin.Vector;
            return found ? pose : (PhonePose?)null;
        }

        /// <summary>Where the phone is now, to draw a crosshair, a gun or a racket with: smooth between the samples and carried on past the newest one.
        /// Ask in LateUpdate: by then this frame's samples are in. See the class for the delay. Null without a pose.</summary>
        public PhonePose? PoseNow(double now) { Vector3 turning; return PoseNow(now, out turning); }
        public PhonePose? PoseNow(double now, out Vector3 turning)
        {
            turning = Vector3.zero; if (count == 0) return null;
            const double cap = .04, most = .05;
            double newest = At(count - 1), stale = Math.Max(0, now - newest), step = double.IsNaN(askedAt) ? 0 : Math.Max(0, Math.Min(.25, now - askedAt)); askedAt = now;
            // How late the newest sample has been lately: the latest it was, fading over a second and a half.
            need = Math.Max(stale, (double.IsNaN(need) ? stale : need) * Math.Exp(-step / 1.5));
            // Read that far back: quickly further back when samples come later, slowly forward again when they come sooner, so the view never jumps in time.
            double want = Math.Min(cap, need + .006);
            delay = double.IsNaN(delay) ? want : delay + (want - delay) * (1 - Math.Exp(-step / (want > delay ? .02 : .5)));
            double back = now - delay; PhonePose pose; Spin spin;
            if (back <= newest) { Read(back, out pose, out spin); turning = spin.Vector; return pose; }
            // Past the newest sample: carried on while the gap is short, and back to that sample as it grows, so a pause never leaves it beyond where the phone was.
            double gap = back - newest, carry = gap <= most ? gap : Math.Max(0, 2 * most - gap);
            spin = Prediction(); pose = Turned(poses[Slot(count - 1)], spin, carry);
            if (carry > 0) turning = spin.Vector;
            return pose;
        }

        /// <summary>The steady pose just before a button went down, for the shots of a line-up. Pressing the glass pushes the phone, so it is the mean of
        /// the poses from 120 to 30 ms before the press.</summary>
        public PhonePose? HeldPose(double now, int button = 0)
        {
            double at = PressTime(now, button); PhonePose? mean = Mean(at - .12, at - .03);
            return mean.HasValue ? mean : PoseAt(at - .04);
        }
        /// <summary>The mean pose of the last moments: the new middle of the screen, 0.3 seconds after CENTER.</summary>
        public PhonePose? RecentPose(double now, double seconds = .12) { return Mean(now - seconds, double.PositiveInfinity); }

        /// <summary>The spot of the screen the phone pointed at around a time, averaged over Steady. Judge a shot with
        /// AimPointAt(PressTime(now) - Sight, screen, line), against where the targets were at that time. Null without a pose or a screen.</summary>
        public AimSpot? AimPointAt(double time, AimScreen? screen, AimLine line)
        {
            double x = 0, y = 0; int spots = 0;
            for (double t = time - Steady / 2; t <= time + Steady / 2 + 1e-9; t += .01)
            {
                AimSpot? spot = ControllerPlusAim.AimPoint(screen, ControllerPlusAim.RemoteAim(PoseAt(t), line));
                if (spot.HasValue) { x += spot.Value.x; y += spot.Value.y; spots++; }
            }
            return spots == 0 ? (AimSpot?)null : new AimSpot(x / spots, y / spots);
        }

        private int Slot(int index) { return (first + index) % Capacity; }
        private double At(int index) { return times[Slot(index)]; }

        // An axis times radians a second.
        private struct Spin
        {
            internal double x, y, z;
            internal double Rate { get { return Math.Sqrt(x * x + y * y + z * z); } }
            internal Vector3 Vector { get { return new Vector3((float)x, (float)y, (float)z); } }
        }
        private static PhonePose Multiply(PhonePose p, PhonePose q)
        {
            return new PhonePose(p.w * q.x + p.x * q.w + p.y * q.z - p.z * q.y, p.w * q.y - p.x * q.z + p.y * q.w + p.z * q.x,
                p.w * q.z + p.x * q.y - p.y * q.x + p.z * q.w, p.w * q.w - p.x * q.x - p.y * q.y - p.z * q.z);
        }
        private static PhonePose Step(PhonePose from, PhonePose to) { return Multiply(to, new PhonePose(-from.x, -from.y, -from.z, from.w)); }
        private static double Dot(PhonePose a, PhonePose b) { return a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w; }
        private static PhonePose Mix(PhonePose a, double k, PhonePose b, double m) { return new PhonePose(a.x * k + b.x * m, a.y * k + b.y * m, a.z * k + b.z * m, a.w * k + b.w * m); }
        private static PhonePose Unit(PhonePose q) { double n = q.Length; return new PhonePose(q.x / n, q.y / n, q.z / n, q.w / n); }

        private bool Read(double time, out PhonePose pose, out Spin spin)
        {
            pose = default(PhonePose); spin = default(Spin); if (count == 0) return false;
            for (int i = 1; i < count; i++) if (time <= At(i) && time >= At(i - 1)) { Between(i - 1, i, (time - At(i - 1)) / (At(i) - At(i - 1)), out pose, out spin); return true; }
            double newest = At(count - 1);
            // Just past the newest sample, hold it but keep the turning the last two measured: never make a moving phone a still one.
            if (time > newest && time - newest <= .05 && count > 1) Between(count - 2, count - 1, 1, out pose, out spin);
            pose = poses[time < At(0) ? Slot(0) : Slot(count - 1)]; return true;
        }
        private void Between(int from, int to, double t, out PhonePose pose, out Spin spin)
        {
            PhonePose a = poses[Slot(from)], b = poses[Slot(to)]; double cosine = Dot(a, b);
            if (cosine < 0) { b = new PhonePose(-b.x, -b.y, -b.z, -b.w); cosine = -cosine; }
            double angle = Math.Acos(Math.Min(1, cosine)), sine = Math.Sin(angle);
            pose = Unit(sine < 1e-6 ? Mix(a, 1 - t, b, t) : Mix(a, Math.Sin((1 - t) * angle) / sine, b, Math.Sin(t * angle) / sine));
            PhonePose d = Step(a, b); double length = Math.Sqrt(d.x * d.x + d.y * d.y + d.z * d.z); spin = default(Spin);
            if (length < 1e-8) return;
            double rate = Math.Min(40, 2 * Math.Atan2(length, Math.Max(0, d.w)) / Math.Max(.001, At(to) - At(from))) / length;
            spin.x = d.x * rate; spin.y = d.y * rate; spin.z = d.z * rate;
        }
        // How fast the phone turned over about `span` seconds before the sample at end - 1, reading back no further than `start`.
        private Spin Turning(int start, int end, double span)
        {
            Spin spin = default(Spin); if (end - start < 2) return spin;
            int from = end - 2; double newest = At(end - 1);
            for (int i = end - 2; i >= start; i--) { from = i; if (newest - At(i) >= span) break; }
            double dt = newest - At(from); if (!(dt > 1e-4) || dt > .12) return spin;
            PhonePose d = Step(poses[Slot(from)], poses[Slot(end - 1)]); if (d.w < 0) d = new PhonePose(-d.x, -d.y, -d.z, -d.w);
            double s = Math.Sqrt(d.x * d.x + d.y * d.y + d.z * d.z); if (s < 1e-9) return spin;
            double rate = Math.Min(12, 2 * Math.Atan2(s, d.w) / dt) / s;
            spin.x = d.x * rate; spin.y = d.y * rate; spin.z = d.z * rate; return spin;
        }
        // The turning to carry on with. A clearly slowing turn is carried with some of its braking, never past a stop.
        private Spin Prediction()
        {
            Spin mean = Turning(0, count, .03); if (count < 4 || mean.Rate < .12) return mean;
            double dt = At(count - 1) - At(count - 2); if (dt < .006 || dt > .022) return mean;
            Spin recent = Turning(0, count, .006), earlier = Turning(count - 3, count - 1, .006); double speed = recent.Rate;
            if (speed >= earlier.Rate || speed >= mean.Rate) return mean;
            double gain = speed > .001 && mean.x * recent.x + mean.y * recent.y + mean.z * recent.z > 0 ? Math.Max(0, 1 - .6 * (earlier.Rate / speed - 1)) : 0;
            recent.x *= gain; recent.y *= gain; recent.z *= gain; return recent;
        }
        private static PhonePose Turned(PhonePose q, Spin spin, double seconds)
        {
            double rate = spin.Rate, angle = rate * seconds; if (!(angle > 1e-9)) return q;
            double h = Math.Sin(angle / 2) / rate; return Multiply(new PhonePose(spin.x * h, spin.y * h, spin.z * h, Math.Cos(angle / 2)), q);
        }
        private PhonePose? Mean(double from, double to)
        {
            PhonePose sum = default(PhonePose), lead = default(PhonePose); int used = 0;
            for (int i = 0; i < count; i++)
            {
                double t = At(i); if (t < from || t > to) continue;
                PhonePose q = poses[Slot(i)]; if (used++ == 0) lead = q;
                sum = Mix(sum, 1, q, Dot(q, lead) < 0 ? -1 : 1);
            }
            if (used == 0) return null;
            return sum.Length > 1e-9 ? Unit(sum) : lead;
        }
    }
}

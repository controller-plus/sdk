using System;
using UnityEngine;

namespace ControllerPlus
{
    /// <summary>One motion reading of a phone, with the buttons it was sent with. The units are defined while the phone is a Remote (see
    /// https://controller.plus/docs/remote.html): the wheel and the flight stick turn tilt into ordinary axes instead.</summary>
    public readonly struct MotionSample
    {
        /// <summary>When the phone took it, in milliseconds of ControllerPlusInput.NowMilliseconds. The same time as InputReceived gives.</summary>
        public readonly double Time;
        /// <summary>How the phone is turned, from its own axes (x to the right of its screen, y to its top edge, z out of the glass) to the room's
        /// (x right, y forward, z up; yaw 0 where CENTER was pressed). All zeros when the phone sent no orientation: see HasPose.</summary>
        public readonly float qx, qy, qz, qw;
        /// <summary>Turning in radians a second and acceleration without gravity in g, in the phone's own axes.</summary>
        public readonly Vector3 gyro, accel;
        /// <summary>The phone's buttons with this reading: bit i is button i (0 is A or the Remote's first button). A button held through a silence
        /// counts as up until it is let go, as on the Gamepad. Remap does not change them.</summary>
        public readonly int Buttons;
        public MotionSample(double time, float qx, float qy, float qz, float qw, Vector3 gyro, Vector3 accel, int buttons = 0)
        { Time = time; this.qx = qx; this.qy = qy; this.qz = qz; this.qw = qw; this.gyro = gyro; this.accel = accel; Buttons = buttons; }
        public bool Pressed(int button) { return (uint)button < 16 && (Buttons & 1 << button) != 0; }
        /// <summary>False when the phone sent turning and acceleration without an orientation.</summary>
        public bool HasPose { get { return qx != 0 || qy != 0 || qz != 0 || qw != 0; } }
    }

    public sealed partial class ControllerPlusInput
    {
        /// <summary>Every motion reading a phone sends, in order, up to about 120 a second for each phone. It comes just before InputReceived for the
        /// same input, never before ControllerJoined for that phone, and makes no garbage. Give it to a ControllerPlusPoseTrack to aim with.</summary>
        public event Action<string, MotionSample> MotionReceived;
        /// <summary>The newest motion reading of a phone. False when the phone sends none now: motion is off, or the phone went silent or left.</summary>
        public bool TryGetMotion(string playerId, out MotionSample latest)
        {
            Phone phone; latest = default(MotionSample);
            if (playerId == null || !phones.TryGetValue(playerId, out phone) || !phone.moving) return false;
            latest = phone.motion; return true;
        }
        private readonly InputFrame arriving = new InputFrame();
        // The player ID of the input just read, as the string the phone is already known by.
        private string KnownId(char[] text, InputFrame input)
        {
            foreach (var pair in phones) if (input.IsFrom(text, pair.Key)) return pair.Key;
            return new string(text, input.idStart, input.idLength);
        }
    }
}

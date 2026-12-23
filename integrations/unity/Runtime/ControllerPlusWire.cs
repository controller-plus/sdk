using System;
using UnityEngine;

namespace ControllerPlus
{
    /// One input of one phone. The same object is filled again for every input, so samples make no garbage.
    internal sealed class InputFrame
    {
        internal string playerId;
        internal int idStart, idLength;
        internal readonly float[] axes = new float[4], buttons = new float[16];
        /// `moving`: motion came with this input. The orientation is all zeros when it had none, or one that is not a rotation.
        internal bool moving, recovered;
        internal float qx, qy, qz, qw;
        internal Vector3 gyro, accel;
        internal double at, time, seq;
        internal int wire;
        internal long receivedAt;
        private readonly float[] scratch = new float[4];

        internal void Clear()
        {
            playerId = null; idStart = idLength = wire = 0; moving = recovered = false; qx = qy = qz = qw = 0; gyro = accel = Vector3.zero;
            at = time = seq = double.NaN; receivedAt = 0; Array.Clear(axes, 0, 4); Array.Clear(buttons, 0, 16);
        }
        internal InputFrame Copy()
        {
            var copy = new InputFrame { playerId = playerId, moving = moving, recovered = recovered, qx = qx, qy = qy, qz = qz, qw = qw, gyro = gyro, accel = accel, at = at, time = time, seq = seq, wire = wire, receivedAt = receivedAt };
            Array.Copy(axes, copy.axes, 4); Array.Copy(buttons, copy.buttons, 16); return copy;
        }
        private void Turn(float x, float y, float z, float w)
        {
            if (!(Math.Abs(Math.Sqrt((double)x * x + (double)y * y + (double)z * z + (double)w * w) - 1) <= .01)) return;
            qx = x; qy = y; qz = z; qw = w;
        }
        // A phone that stops sending motion says so once, on a route that repeats whole states: zero gyro and accel, no orientation.
        private void Moved() { moving = gyro != Vector3.zero || accel != Vector3.zero || qx != 0 || qy != 0 || qz != 0 || qw != 0; }

        /// Wire format 1, as src/wire.mjs of the web SDK writes it. Everything is little-endian.
        internal bool Decode(byte[] b, bool timing)
        {
            Clear();
            if (b == null || b.Length < 6 || b[0] != 1) return false;
            int flags = b[3]; bool sticks = (flags & 1) != 0, triggers = (flags & 2) != 0, turning = (flags & 4) != 0, pushed = (flags & 8) != 0, turned = (flags & 16) != 0, timed = (flags & 32) != 0;
            if ((flags & 192) != 0 || timed && !timing || b.Length != 6 + (sticks ? 4 : 0) + (triggers ? 2 : 0) + (turning ? 6 : 0) + (pushed ? 6 : 0) + (turned ? 8 : 0) + (timed ? 4 : 0)) return false;
            wire = 1; seq = b[1] | b[2] << 8; int offset = 6, mask = b[4] | b[5] << 8;
            for (int i = 0; i < 16; i++) buttons[i] = mask >> i & 1;
            if (sticks) for (int i = 0; i < 4; i++) { int value = unchecked((sbyte)b[offset++]); if (value == -128) return false; axes[i] = value / 127f; }
            if (triggers) { buttons[6] = b[offset++] / 255f; buttons[7] = b[offset++] / 255f; }
            if (turning) { if (!Vector(b, ref offset, 3, 327, 32700)) return false; gyro = new Vector3(scratch[0], scratch[1], scratch[2]); }
            if (pushed) { if (!Vector(b, ref offset, 3, 327, 32700)) return false; accel = new Vector3(scratch[0], scratch[1], scratch[2]); }
            if (turned) { if (!Vector(b, ref offset, 4, 32767, 32767)) return false; Turn(scratch[0], scratch[1], scratch[2], scratch[3]); }
            if (timed) at = (uint)(b[offset] | b[offset + 1] << 8 | b[offset + 2] << 16 | b[offset + 3] << 24);
            Moved(); return true;
        }
        private bool Vector(byte[] b, ref int offset, int count, float scale, int most)
        {
            for (int i = 0; i < count; i++, offset += 2)
            {
                int value = unchecked((short)(b[offset] | b[offset + 1] << 8));
                if (Math.Abs(value) > most) return false;
                scratch[i] = value / scale;
            }
            return true;
        }

        /// The same input as a JSON frame. False when the text is another kind of frame; `usable` is false for a broken input.
        internal bool Read(char[] text, int length, out bool usable)
        {
            usable = false; var json = new JsonCursor(text, length); double number = 0; bool input = false, held = false, pushed = false, version = false, escaped = false;
            Clear(); if (!json.Open('{')) return false;
            while (json.Next())
            {
                if (json.Is("type")) { string type; if (json.Peek != '"' || !json.Choice(InputType, out type) || type == null) return false; input = true; }
                else if (json.Is("v")) version = json.Peek != 'n' && json.Number(out number) && number == 1;
                else if (json.Is("playerId")) { if (json.Peek != '"' || !json.Slice(out idStart, out idLength, out escaped)) return input; }
                else if (json.Is("at")) Stamp(ref json, ref at);
                else if (json.Is("time")) Stamp(ref json, ref time);
                else if (json.Is("seq")) Stamp(ref json, ref seq);
                else if (json.Is("wire")) { if (json.Peek == 'n') json.Skip(); else if (json.Number(out number)) wire = number == 1 ? 1 : 0; }
                else if (json.Is("recovered")) { if (json.Peek == 't') json.Flag(out recovered); else json.Skip(); }
                else if (json.Is("input") && json.Peek == '{')
                {
                    json.Open('{');
                    while (json.Next())
                    {
                        if (json.Is("axes")) held = json.Numbers(axes, 4, -1, 1);
                        else if (json.Is("buttons")) pushed = json.Numbers(buttons, 16, 0, 1);
                        else if (json.Is("motion") && json.Peek != 'n') Motion(ref json);
                        else json.Skip();
                    }
                }
                else json.Skip();
            }
            if (!input) return false;
            if (escaped) return true; // no relay writes a player ID that needs escapes
            Moved(); usable = json.Done && version && held && pushed && idLength > 0; return true;
        }
        private static readonly string[] InputType = { "device-input" };
        private static void Stamp(ref JsonCursor json, ref double into) { if (json.Peek == 'n') json.Skip(); else if (!json.Number(out into)) into = double.NaN; }
        private void Motion(ref JsonCursor json)
        {
            if (!json.Open('{')) return;
            while (json.Next())
            {
                if (json.Is("gyro")) { if (json.Numbers(scratch, 3, -100, 100)) gyro = new Vector3(scratch[0], scratch[1], scratch[2]); }
                else if (json.Is("accel")) { if (json.Numbers(scratch, 3, -100, 100)) accel = new Vector3(scratch[0], scratch[1], scratch[2]); }
                else if (json.Is("orientation")) { if (json.Numbers(scratch, 4, -1, 1)) Turn(scratch[0], scratch[1], scratch[2], scratch[3]); }
                else json.Skip();
            }
        }
        internal bool IsFrom(char[] text, string id)
        {
            if (id.Length != idLength) return false;
            for (int i = 0; i < idLength; i++) if (text[idStart + i] != id[i]) return false;
            return true;
        }
    }
}

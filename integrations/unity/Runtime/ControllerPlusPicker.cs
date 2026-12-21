using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.InputSystem;

namespace ControllerPlus
{
    /// Optional two-sided local lobby. Phones are already Input System gamepads.
    /// This class never pairs, unpairs or enables any physical device globally.
    public sealed partial class ControllerPlusPicker : IDisposable
    {
        public sealed class Choice
        {
            public string Id { get; internal set; }
            public string Name { get; internal set; }
            public string PhoneId { get; internal set; }
            public Gamepad Pad { get; internal set; }
            public bool IsKeyboard { get { return Id == LeftKeys || Id == RightKeys; } }
            public bool Online { get { return IsKeyboard ? Keyboard.current != null : Pad != null && Pad.added && Pad.enabled; } }
            internal bool sideHeld;
            internal float litUntil;
        }
        public const string LeftKeys = "keys:wasd", RightKeys = "keys:arrows";
        private readonly ControllerPlusInput hub;
        private readonly List<Choice> devices = new List<Choice>();
        private readonly Choice[] seats = new Choice[2];
        private readonly bool[] pinned = new bool[2];
        private readonly Dictionary<Gamepad, Choice> pads = new Dictionary<Gamepad, Choice>();
        private bool disposed;
        private bool changed = true;
        private bool picking = true;
        public bool SharedKeyboard { get; }
        public event Action Changed;
        public IReadOnlyList<Choice> Choices { get { return devices; } }
        public Choice Left { get { return seats[0]; } }
        public Choice Right { get { return seats[1]; } }
        /// An unused keyboard is a fallback, not a reservation. The first press claims it.
        public bool IsOpen(int side)
        {
            var seat = seats[side];
            return seat == null || !seat.Online || (seat.IsKeyboard && !pinned[side]);
        }

        private bool Down(Choice d, Keyboard k)
        {
            return d.Id == LeftKeys
                ? k.wKey.isPressed || k.aKey.isPressed || k.sKey.isPressed || k.dKey.isPressed
                : k.upArrowKey.isPressed || k.leftArrowKey.isPressed || k.downArrowKey.isPressed || k.rightArrowKey.isPressed;
        }
        /// Opt in only if the game can drive a bot on the empty side. No virtual input device is created.
        public bool AllowSolo { get; set; }
        public bool IsBot(int side) { return AllowSolo && IsOpen(side) && !IsOpen(1-side); }
        public bool Ready {
            get {
                if (Left != null && Right != null) return Left != Right && Left.Online && Right.Online;
                // A disconnected device keeps its seat until the picker reopens.
                return AllowSolo && (Left == null ? IsBot(0) : IsBot(1));
            }
        }

        public ControllerPlusPicker(ControllerPlusInput phones = null, bool sharedKeyboard = true)
        {
            hub = phones;
            SharedKeyboard = sharedKeyboard;
            if (hub != null) {
                hub.ControllerJoined += Joined;
                hub.ControllerLeft += LeftRoom;
                hub.ControllerRemoved += Removed;
                foreach (var entry in hub.PhoneGamepads) Joined(entry.Key, entry.Value);
            }
            if (SharedKeyboard) {
                devices.Add(new Choice { Id = LeftKeys, Name = "W A S D" });
                devices.Add(new Choice { Id = RightKeys, Name = "Arrow keys" });
            }
            Refresh(true);
        }

        private void Joined(string id, Gamepad pad)
        {
            Choice choice = devices.Find(x => x.PhoneId == id);
            if (choice == null) {
                choice = new Choice { Id = "phone:" + id, PhoneId = id, Name = "Phone" };
                devices.Add(choice);
            }
            foreach (var p in hub.Roster) if (p.Id == id) { choice.Name = p.Name; break; }
            if (choice.Pad != null) pads.Remove(choice.Pad);
            choice.Pad = pad; choice.sideHeld = false; choice.litUntil = Time.unscaledTime + 1.3f;
            pads[pad] = choice;
            changed = true;
        }
        private void LeftRoom(string id)
        {
            var c = devices.Find(x => x.PhoneId == id);
            if (c == null) return;
            if (c.Pad != null) pads.Remove(c.Pad);
            c.Pad = null; changed = true;
        }
        private void Removed(string id)
        {
            var c = devices.Find(x => x.PhoneId == id);
            if (c == null) return;
            LeftRoom(id);
            if (Left != c && Right != c) devices.Remove(c);
        }

        private void Refresh(bool canFill)
        {
            // A connection must never replace a live player's choice during a match.
            for (int i = devices.Count - 1; i >= 0; --i) {
                var c = devices[i];
                if (c.IsKeyboard || c.PhoneId != null || c.Online) continue;
                if (c != Left && c != Right) {
                    if (c.Pad != null) pads.Remove(c.Pad);
                    devices.RemoveAt(i); changed = true;
                }
            }
            foreach (var pad in Gamepad.all) {
                if (!pad.enabled || pads.ContainsKey(pad)) continue;
                var device = new Choice { Id = "pad:" + pad.deviceId, Name = pad.displayName, Pad = pad };
                pads[pad] = device; devices.Add(device); changed = true;
            }
            // A late phone can join a running match without taking over an active keyboard.
            // Claim keys before matching devices, including when both happen in the same frame.
            var keyboard = Keyboard.current;
            for (int side = 0; side < 2; side++) {
                if (keyboard != null && seats[side] != null && seats[side].IsKeyboard &&
                    !pinned[side] && Down(seats[side], keyboard)) {
                    pinned[side] = true; changed = true;
                }
            }
            for (int i = 0; i < 2; i++) {
                if (!IsOpen(i)) continue;
                // Loss of an actual controller pauses the match first. Never substitute a new
                // device for someone who was playing without returning to the picker.
                if (!canFill && (seats[i] == null ? !AllowSolo : !seats[i].Online)) continue;
                Choice pick = null;
                foreach (var d in devices) {
                    if (!d.Online || d == seats[1-i] || d.IsKeyboard) continue;
                    pick = d; break;
                }
                if (pick == null && seats[i] != null && seats[i].Online) continue;
                if (pick == null) foreach (var d in devices) {
                    if (d.Online && d.IsKeyboard && d != seats[1-i]) { pick = d; if (d.Id == (i == 0 ? LeftKeys : RightKeys)) break; }
                }
                if (seats[i] != pick && (pick != null || (AllowSolo && canFill))) {
                    seats[i] = pick; pinned[i] = false; changed = true;
                }
            }
        }
        private void Publish()
        {
            if (!changed) return;
            changed = false;
            Changed?.Invoke();
        }
        /// Choose a device for one side. Taking the other side's device exchanges the two.
        public bool Pick(int side, string id)
        {
            if (side < 0 || side > 1 || disposed) return false;
            var d = devices.Find(x => x.Id == id && x.Online);
            if (d == null) return false;
            if (seats[1-side] == d) { seats[1-side] = seats[side]; pinned[1-side] = pinned[side]; }
            seats[side] = d; pinned[side] = true; changed = true; Publish(); return true;
        }
        public void Swap()
        {
            var old = seats[0]; seats[0] = seats[1]; seats[1] = old;
            bool claimed = pinned[0]; pinned[0] = pinned[1]; pinned[1] = claimed;
            changed = true; Publish();
        }
        public void Cycle(int side, int direction = 1)
        {
            if (side < 0 || side > 1) return;
            int index = devices.IndexOf(seats[side]);
            for (int i = 0; i < devices.Count; ++i) {
                index = (index + (direction < 0 ? -1 : 1) + devices.Count) % devices.Count;
                if (devices[index].Online) { Pick(side, devices[index].Id); return; }
            }
        }
        public Vector2 Move(int side)
        {
            var d = seats[side];
            if (d == null || !d.Online) return Vector2.zero;
            if (!d.IsKeyboard) {
                Vector2 a = d.Pad.leftStick.ReadValue(), b = d.Pad.dpad.ReadValue();
                return Vector2.ClampMagnitude(a.sqrMagnitude > b.sqrMagnitude ? a : b, 1);
            }
            var k = Keyboard.current;
            return (d.Id == LeftKeys ?
                new Vector2(k.dKey.ReadValue()-k.aKey.ReadValue(), k.wKey.ReadValue()-k.sKey.ReadValue()) :
                new Vector2(k.rightArrowKey.ReadValue()-k.leftArrowKey.ReadValue(), k.upArrowKey.ReadValue()-k.downArrowKey.ReadValue())).normalized;
        }

        /// Call once from Update. True means start (in the picker) or pause (in play).
        public bool Poll(bool choosing)
        {
            if (disposed) return false;
            if (choosing != picking) { picking = choosing; changed = true; }
            Refresh(choosing);
            var k = Keyboard.current;
            bool go = k != null && (k.enterKey.wasPressedThisFrame || (choosing && k.spaceKey.wasPressedThisFrame));
            if (choosing && k != null && k.tabKey.wasPressedThisFrame) Swap();
            foreach (var d in devices) {
                if (!d.Online) continue;
                if (d.IsKeyboard) {
                    if (!choosing) continue;
                    bool hit = d.Id == LeftKeys ? k.aKey.wasPressedThisFrame || k.dKey.wasPressedThisFrame ||
                        k.wKey.wasPressedThisFrame || k.sKey.wasPressedThisFrame :
                        k.leftArrowKey.wasPressedThisFrame || k.rightArrowKey.wasPressedThisFrame ||
                        k.upArrowKey.wasPressedThisFrame || k.downArrowKey.wasPressedThisFrame;
                    if (hit) {
                        d.litUntil = Time.unscaledTime + .45f;
                        if (d != Left && d != Right) {
                            int wanted = d.Id == LeftKeys ? 0 : 1;
                            Pick(!IsOpen(wanted) && IsOpen(1-wanted) ? 1-wanted : wanted, d.Id);
                        }
                    }
                    continue;
                }
                var pad = d.Pad;
                bool confirm = pad.buttonSouth.wasPressedThisFrame || pad.startButton.wasPressedThisFrame;
                int side = pad.dpad.left.isPressed || pad.leftStick.x.ReadValue() < -.7f ? 0 :
                    pad.dpad.right.isPressed || pad.leftStick.x.ReadValue() > .7f ? 1 : -1;
                if (choosing) {
                    if (confirm || side != -1 || pad.leftStick.ReadValue().sqrMagnitude > .16f) d.litUntil = Time.unscaledTime + .45f;
                    if (side != -1 && !d.sideHeld) Pick(side, d.Id);
                    if (confirm) {
                        if (d == Left || d == Right) go = true;
                        else Pick(IsOpen(0) ? 0 : 1, d.Id);
                    }
                } else if ((d == Left || d == Right) && pad.startButton.wasPressedThisFrame) go = true;
                d.sideHeld = side != -1;
            }
            Publish();
            return go && (!choosing || Ready);
        }
        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            if (hub != null) {
                hub.ControllerJoined -= Joined;
                hub.ControllerLeft -= LeftRoom;
                hub.ControllerRemoved -= Removed;
            }
            pads.Clear(); devices.Clear(); seats[0] = seats[1] = null;
            Changed = null; RetryRequested = null;
        }
    }
}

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
            public bool Vibration { get; internal set; } = true;
            internal bool parked, navHeld;
            internal float pulseEnd, pulseReady;
            internal float pulsePower;
            internal float litUntil;
        }
        public const string LeftKeys = "keys:wasd", RightKeys = "keys:arrows";
        private readonly ControllerPlusInput hub;
        private readonly List<Choice> devices = new List<Choice>();
        private readonly Choice[] seats = new Choice[2];
        private readonly bool[] keepBot = new bool[2];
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
        /// The first press claims a keyboard fallback. An explicit bot keeps its place.
        public bool IsOpen(int side)
        {
            var seat = seats[side];
            return !BotLocked(side) && (seat == null || !seat.Online || (seat.IsKeyboard && !pinned[side]));
        }

        private bool Down(Choice d, Keyboard k)
        {
            return d.Id == LeftKeys
                ? k.wKey.wasPressedThisFrame || k.aKey.wasPressedThisFrame || k.sKey.wasPressedThisFrame || k.dKey.wasPressedThisFrame
                : k.upArrowKey.wasPressedThisFrame || k.leftArrowKey.wasPressedThisFrame || k.downArrowKey.wasPressedThisFrame || k.rightArrowKey.wasPressedThisFrame;
        }
        /// Opt in only if the game can drive a bot on the empty side. No virtual input device is created.
        public bool AllowSolo { get; set; }
        public bool BotLocked(int side) { return AllowSolo && keepBot[side]; }
        public bool IsBot(int side)
        {
            return BotLocked(side) || (AllowSolo && IsOpen(side) && Human(1-side));
        }
        private bool Human(int side) { return !IsOpen(side) && !BotLocked(side); }
        public int SideOf(Choice d)
        {
            if (d == null) return -1;
            return Left == d && Human(0) ? 0 : Right == d && Human(1) ? 1 : -1;
        }
        public bool Ready {
            get {
                if (BotLocked(0) || BotLocked(1)) {
                    var partner=seats[BotLocked(0) ? 1 : 0];
                    return partner!=null && partner.Online;
                }
                if (Left!=null && Right!=null) return Left!=Right && Left.Online && Right.Online;
                return AllowSolo && (Left==null ? IsBot(0) : IsBot(1));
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
            choice.Pad = pad; choice.navHeld = false; choice.litUntil = Time.unscaledTime + 1.3f;
            pads[pad] = choice;
            changed = true;
        }
        private void LeftRoom(string id)
        {
            var c = devices.Find(x => x.PhoneId == id);
            if (c == null) return;
            if (c.Pad != null) pads.Remove(c.Pad);
            c.pulseEnd = 0; c.Pad = null; changed = true;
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
                if (EditingSide < 0 && keyboard != null && seats[side] != null && seats[side].IsKeyboard &&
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
                    if (!d.Online || d == seats[1-i] || d.IsKeyboard || d.parked) continue;
                    pick = d; break;
                }
                if (pick == null && seats[i] != null && seats[i].Online) continue;
                if (pick == null) foreach (var d in devices) {
                    if (d.Online && d.IsKeyboard && d != seats[1-i] && !d.parked) { pick = d; if (d.Id == (i == 0 ? LeftKeys : RightKeys)) break; }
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
        /// Filter the list and validate again on commit. Only Swap may exchange occupied sides.
        public bool CanPick(int side, Choice d)
        {
            return !disposed && side>=0 && side<2 && d!=null && d.Online && devices.Contains(d)
                && (seats[1-side]!=d || IsOpen(1-side));
        }
        private void Release(int side)
        {
            var d=seats[side];
            if (d!=null) {
                Stop(d);
                // A deliberately displaced pad waits in the list until chosen again.
                if (!d.IsKeyboard) d.parked=true;
            }
            seats[side]=null; pinned[side]=false;
        }
        public bool PickBot(int side)
        {
            if (disposed || !AllowSolo || side<0 || side>1 || !Human(1-side)) return false;
            Release(side);
            keepBot[side]=true; changed=true; Publish(); return true;
        }
        public void OpenToJoin(int side)
        {
            if (disposed || side<0 || side>1 || !BotLocked(side)) return;
            keepBot[side]=false;
            foreach (var d in devices) if (d.Online && SideOf(d)<0) d.parked=false;
            Refresh(true); changed=true; Publish();
        }
        /// Choose only an available device. A rejected pick leaves both players unchanged.
        public bool Pick(int side, string id)
        {
            if (side < 0 || side > 1 || disposed) return false;
            var d = devices.Find(x => x.Id == id && x.Online);
            if (!CanPick(side,d)) return false;
            if (seats[1-side]==d) Release(1-side); // unused keyboard fallback
            if (seats[side]!=d) Release(side);
            keepBot[side]=false; d.parked=false;
            seats[side]=d; pinned[side]=true; changed=true; Publish(); return true;
        }
        public void Swap()
        {
            if (disposed) return;
            StopFeedback();
            bool bot=keepBot[0];keepBot[0]=keepBot[1];keepBot[1]=bot;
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
                if (CanPick(side,devices[index])) { Pick(side,devices[index].Id); return; }
            }
        }
        /// Physical and desktop virtual pads use Unity's stick processor by default.
        /// Set a value in [0, 1) to use one radial dead zone in this picker only.
        /// Phones paired directly have already shaped the touch input on the device.
        public float? GamepadDeadzone { get; set; }

        private Vector2 Stick(Choice device)
        {
            var stick = device.Pad.leftStick;
            if (device.PhoneId != null) return stick.ReadUnprocessedValue();
            if (!GamepadDeadzone.HasValue) return stick.ReadValue();
            float zone = GamepadDeadzone.Value;
            if (!(zone >= 0 && zone < 1)) return stick.ReadValue();
            Vector2 raw = stick.ReadUnprocessedValue();
            float length = raw.magnitude;
            if (length <= zone) return Vector2.zero;
            return raw * (Mathf.Clamp01((length - zone) / (1 - zone)) / length);
        }

        public Vector2 Move(int side)
        {
            var d = seats[side];
            if (d == null || !d.Online || IsBot(side)) return Vector2.zero;
            if (!d.IsKeyboard) {
                Vector2 a = Stick(d), b = d.Pad.dpad.ReadValue();
                return Vector2.ClampMagnitude(a.sqrMagnitude > b.sqrMagnitude ? a : b, 1);
            }
            var k = Keyboard.current;
            return (d.Id == LeftKeys ?
                new Vector2(k.dKey.ReadValue()-k.aKey.ReadValue(), k.wKey.ReadValue()-k.sKey.ReadValue()) :
                new Vector2(k.rightArrowKey.ReadValue()-k.leftArrowKey.ReadValue(), k.upArrowKey.ReadValue()-k.downArrowKey.ReadValue())).normalized;
        }

        /// Keep device and motor lifetimes current while the game displays its control guide.
        public void RefreshDevices()
        {
            if (disposed) return;
            TickFeedback(); Refresh(true); Publish();
        }

        /// Call once from Update, including when the application is paused at its picker.
        public bool Poll(bool choosing)
        {
            if (disposed) return false;
            TickFeedback();
            if (choosing!=picking) {
                picking=choosing;
                if (!choosing) CloseOptions();
                // A stick held through pause must return to neutral before moving the menu.
                else foreach (var pad in devices) if (pad.Online && !pad.IsKeyboard)
                    pad.navHeld=pad.Pad.leftStick.ReadValue().sqrMagnitude>.16f || pad.Pad.dpad.ReadValue().sqrMagnitude>.16f;
                changed=true;
            }
            Refresh(choosing);
            if (owner!=null && (!owner.Online || SideOf(owner)<0)) CloseOptions();
            bool go=PollControls(choosing);
            Publish();
            return go && (!choosing || Ready);
        }

        public void Dispose()
        {
            if (disposed) return;
            StopFeedback();
            disposed = true;
            if (hub != null) {
                hub.ControllerJoined -= Joined;
                hub.ControllerLeft -= LeftRoom;
                hub.ControllerRemoved -= Removed;
            }
            pads.Clear(); devices.Clear(); seats[0] = seats[1] = null;
            Changed = null; RetryRequested = null; MenuChanged = null; HelpRequested = null;
        }
    }
}

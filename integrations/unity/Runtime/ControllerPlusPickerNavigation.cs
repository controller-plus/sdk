using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.InputSystem;

namespace ControllerPlus
{
    public sealed partial class ControllerPlusPicker
    {
        // Keep focus, the controller driving the menu, and the seat being edited independent.
        const int SwitchSides=2, PlayButton=3;
        const string BotOption="picker:bot", JoinOption="picker:open";
        private Choice owner;
        private bool padEditing;
        private int focus=PlayButton;
        private string highlighted;
        private readonly List<string> options=new List<string>();
        public int EditingSide { get; private set; } = -1;
        public int FocusedSide { get { return focus<2 ? focus : -1; } }
        public int OwnerSide { get { return SideOf(owner); } }
        public Choice MenuOwner { get { return owner; } }
        public bool IsChoosingDevice { get { return EditingSide>=0; } }
        public bool SwapFocused { get { return focus==SwitchSides; } }
        public event Action MenuChanged;
        public event Action HelpRequested;

        private void MenuChange() { MenuChanged?.Invoke(); }
        private Choice Find(string id)
        {
            foreach(var d in devices) if(d.Id==id) return d;
            return null;
        }
        private Choice DefaultOwner(int target)
        {
            if (owner!=null && SideOf(owner)>=0) return owner;
            if (Human(target)) return seats[target];
            return Human(1-target) ? seats[1-target] : null;
        }
        public void OpenOptions(int side,Choice actor=null)
        {
            if (disposed || side<0 || side>1) return;
            owner=actor!=null && SideOf(actor)>=0 ? actor : DefaultOwner(side);
            padEditing=actor!=null && !actor.IsKeyboard;
            focus=EditingSide=side;
            highlighted=BotLocked(side) ? BotOption : IsBot(side) ? JoinOption : seats[side]?.Id;
            UpdateOptions();
            MenuChange();
        }
        public void CloseOptions()
        {
            bool wasOpen=IsChoosingDevice || focus!=PlayButton || owner!=null;
            EditingSide=-1; owner=null; padEditing=false; focus=PlayButton; highlighted=null;
            if (wasOpen) MenuChange();
        }
        private void UpdateOptions()
        {
            options.Clear();
            if (!IsChoosingDevice) return;
            int i=EditingSide;
            if (AllowSolo && Human(1-i)) {
                options.Add(BotOption);
                if (BotLocked(i) || IsBot(i)) options.Add(JoinOption);
            }
            // Use stable device IDs so a hot-plug cannot redirect an outstanding selection.
            foreach(var d in devices) if (CanPick(i,d)) options.Add(d.Id);
            if (!options.Contains(highlighted)) highlighted=null;
        }
        private void ScrollOptions(int step)
        {
            UpdateOptions();
            if (options.Count==0) return;
            int index=options.IndexOf(highlighted);
            if (index<0) index=step<0 ? 0 : -1;
            highlighted=options[(index+step+options.Count)%options.Count];
        }
        private void SelectOption(string id)
        {
            UpdateOptions();
            if (id==null || !options.Contains(id)) return;
            int side=EditingSide;
            if (id==BotOption) { if (!PickBot(side)) return; }
            else if (id==JoinOption) OpenToJoin(side);
            else if (!Pick(side,id)) return;
            CloseOptions();
        }
        private void Focus(Choice actor,int target)
        {
            if (owner==actor && focus==target) return;
            owner=actor; focus=target; MenuChange();
        }
        private bool Activate(Choice actor)
        {
            if (IsChoosingDevice) { SelectOption(highlighted); return false; }
            if (focus==PlayButton) return true;
            if (focus==SwitchSides) { Swap(); CloseOptions(); return false; }
            OpenOptions(focus,actor);
            return false;
        }
        private void Navigate(Choice actor,int x,int y)
        {
            if (IsChoosingDevice) {
                if (x!=0) OpenOptions(x<0 ? 0 : 1,actor);
                else if (y!=0) ScrollOptions(y>0 ? -1 : 1);
                return;
            }
            if (x!=0) Focus(actor,x<0 ? 0 : 1);
            else if (y<0) Focus(actor,PlayButton);
            else if (y>0) Focus(actor,focus<2 ? SwitchSides : Mathf.Max(0,SideOf(actor)));
        }

        private bool PollControls(bool choosing)
        {
            var k=Keyboard.current;
            if (!choosing) {
                foreach (var p in devices) if (SideOf(p)>=0 && !p.IsKeyboard && p.Online &&
                    p.Pad.startButton.wasPressedThisFrame) return true;
                return k!=null && k.enterKey.wasPressedThisFrame;
            }
            if (k!=null && !padEditing) {
                if (k.escapeKey.wasPressedThisFrame && (IsChoosingDevice || focus!=PlayButton)) { CloseOptions(); return false; }
                if (k.digit1Key.wasPressedThisFrame || k.digit2Key.wasPressedThisFrame) {
                    Choice keyboard=Human(0) && Left!=null && Left.IsKeyboard ? Left :
                        Human(1) && Right!=null && Right.IsKeyboard ? Right : null;
                    OpenOptions(k.digit1Key.wasPressedThisFrame ? 0 : 1,keyboard); return false;
                }
                if (!IsChoosingDevice && k.tabKey.wasPressedThisFrame) { Swap(); CloseOptions(); return false; }
                if (k.enterKey.wasPressedThisFrame || k.spaceKey.wasPressedThisFrame) return Activate(owner);
                if (IsChoosingDevice) {
                    if (k.upArrowKey.wasPressedThisFrame || k.wKey.wasPressedThisFrame) ScrollOptions(-1);
                    if (k.downArrowKey.wasPressedThisFrame || k.sKey.wasPressedThisFrame) ScrollOptions(1);
                    if (k.leftArrowKey.wasPressedThisFrame || k.aKey.wasPressedThisFrame) OpenOptions(0);
                    if (k.rightArrowKey.wasPressedThisFrame || k.dKey.wasPressedThisFrame) OpenOptions(1);
                    if (k.tKey.wasPressedThisFrame) TestChoice();
                    if (k.vKey.wasPressedThisFrame) ToggleChoice();
                }
            }
            foreach (var d in devices) {
                if (!d.Online) continue;
                if (d.IsKeyboard) {
                    if (IsChoosingDevice || !Down(d,k)) continue;
                    d.litUntil=Time.unscaledTime+.35f;
                    if (d!=Left && d!=Right) {
                        int wanted=d.Id==LeftKeys ? 0 : 1;
                        if (IsOpen(wanted)) Pick(wanted,d.Id);
                        else if (IsOpen(1-wanted)) Pick(1-wanted,d.Id);
                    }
                    continue;
                }
                var pad=d.Pad;
                bool confirm=pad.buttonSouth.wasPressedThisFrame;
                bool start=pad.startButton.wasPressedThisFrame;
                bool west=pad.buttonWest.wasPressedThisFrame;
                bool north=pad.buttonNorth.wasPressedThisFrame;
                bool back=pad.buttonEast.wasPressedThisFrame;
                Vector2 stick=pad.dpad.ReadValue();
                if (stick.sqrMagnitude<.1f) stick=pad.leftStick.ReadValue();
                bool edge=!d.navHeld && stick.sqrMagnitude>.49f;
                if (edge) d.navHeld=true;
                if (stick.sqrMagnitude<.16f) d.navHeld=false;
                if (!edge && !confirm && !west && !north && !back && !start) continue;
                d.litUntil=Time.unscaledTime+.38f;
                if (IsChoosingDevice && owner!=null && owner!=d) continue;
                int assigned=SideOf(d);
                if (assigned<0) {
                    if (!IsChoosingDevice && confirm && !d.parked && (IsOpen(0)||IsOpen(1)))
                        Pick(IsOpen(0)?0:1,d.Id);
                    continue;
                }
                if (IsChoosingDevice) {
                    if (back || start) CloseOptions();
                    else if (confirm) SelectOption(highlighted);
                    else if (west) TestChoice();
                    else if (north) ToggleChoice();
                    else if (edge) ReadDirection(d,stick);
                    return false;
                }
                if (start) return true;
                if (back) { if (focus==PlayButton) HelpRequested?.Invoke(); else CloseOptions(); return false; }
                if (west && d.PhoneId!=null) { Swap(); CloseOptions(); return false; }
                if (west || north) { OpenOptions(owner==d && focus<2 ? focus : assigned,d); return false; }
                if (confirm) {
                    if (owner!=null && d!=owner) { Focus(d,assigned); return false; }
                    return Activate(d);
                }
                if (edge) { ReadDirection(d,stick);return false; }
            }
            return false;
        }
        private void ReadDirection(Choice d,Vector2 v)
        {
            bool horizontal=Mathf.Abs(v.x)>=Mathf.Abs(v.y);
            Navigate(d,horizontal ? (v.x<0 ? -1 : 1) : 0,horizontal ? 0 : (v.y>0 ? 1 : -1));
        }
        private void ToggleChoice()
        {
            var d=Find(highlighted);
            if (d!=null && CanPick(EditingSide,d)) SetVibration(d,!d.Vibration);
        }
        private void TestChoice()
        {
            var d=Find(highlighted);
            if (d!=null && CanPick(EditingSide,d)) Pulse(d,.55f,.8f,200);
        }
    }
}

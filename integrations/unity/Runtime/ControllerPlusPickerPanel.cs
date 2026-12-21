using System;
using UnityEngine;

namespace ControllerPlus
{
    public sealed partial class ControllerPlusPicker
    {
        private GUIStyle label;
        private Font titleFont, bodyFont;
        private static readonly Color Ink = new Color32(17, 34, 51, 255);
        private static readonly Color Paper = new Color32(250, 248, 227, 255);
        private static readonly Color Aqua = new Color32(92, 229, 211, 255);
        private static readonly Color Coral = new Color32(255, 133, 96, 255);
        private static readonly Color Lime = new Color32(213, 251, 99, 255);

        private static void Block(float x, float y, float w, float h, Color c, float radius = 0)
        {
            GUI.DrawTexture(new Rect(x, y, w, h), Texture2D.whiteTexture, ScaleMode.StretchToFill, true, 0f, c, 0f, radius);
        }
        private void Text(Rect r, string text, Color c, int size, bool bold = false, TextAnchor align = TextAnchor.MiddleCenter)
        {
            if (label == null) label = new GUIStyle(GUI.skin.label) { padding = new RectOffset(), richText = false, wordWrap = false, clipping = TextClipping.Clip };
            label.font = bold ? titleFont : bodyFont;
            label.fontStyle = bold && !titleFont ? FontStyle.Bold : FontStyle.Normal;
            label.normal.textColor = c; label.alignment = align; label.fontSize = size;
            var content = new GUIContent(text);
            float width = label.CalcSize(content).x;
            if (width > r.width) label.fontSize = Mathf.Max(13, Mathf.FloorToInt(size * (r.width - 2) / width));
            GUI.Label(r, content, label);
        }
        private static bool Click(Rect r)
        {
            return GUI.Button(r, GUIContent.none, GUIStyle.none);
        }
        private static void Arrow(float x, float y, bool right, Color c, int width)
        {
            int s = right ? 1 : -1;
            Block(right ? x - width : x, y-2, width, 4, c, 2);
            for (int i=0; i<11; ++i) {
                Block(x-i*s-2,y-2-i,4,4,c,2); Block(x-i*s-2,y-2+i,4,4,c,2);
            }
        }
        private void DeviceIcon(Choice choice, float x, float y, Color body)
        {
            if (choice == null || !choice.Online) { Block(x-20,y-3,40,6,Ink,3); return; }
            if (choice.IsKeyboard) {
                Block(x-55,y-30,110,61,Ink,10);
                for(int row=0;row<3;row++) for(int i=0;i<8;i++) Block(x-46+i*12, y-21+row*11, 9, 8,body,2);
                Block(x-29,y+13,58,8,body,3);
            } else {
                bool phone = choice.PhoneId != null;
                if (phone) { Block(x-60,y-32,120,64,Ink,13); Block(x-53,y-25,106,50,body,8); }
                else {
                    Block(x-57,y-27,114,54,Ink,29);
                    Block(x-57,y-17,34,53,Ink,17); Block(x+23,y-17,34,53,Ink,17);
                }
                Color ink = phone ? Ink : body;
                Block(x-42,y-4,24,8,ink,2); Block(x-34,y-12,8,24,ink,2);
                for(int n=0;n<4;n++) Block(x+26+Mathf.Sin(n*1.5708f)*10,y-4+Mathf.Cos(n*1.5708f)*10,8,8,ink,4);
                if (phone) Block(x-10,y+16,20,3,Ink,2);
            }
        }
        private static void BotIcon(float x, float y, Color color)
        {
            Block(x-3,y-32,6,15,Ink,3); Block(x-7,y-42,14,14,Ink,7);
            Block(x-54,y-6,108,26,Ink,8);
            Block(x-45,y-22,90,59,Ink,17);
            Block(x-36,y-14,72,34,color,12);
            Block(x-21,y-6,10,18,Ink,5); Block(x+11,y-6,10,18,Ink,5);
            Block(x-13,y+25,26,5,color,2);
        }
        public static Color SideColor(int side) { return side==0 ? Aqua : side==1 ? Coral : Paper; }
        private static string SideLabel(int side) { return side==0 ? "Left" : side==1 ? "Right" : "Mouse"; }
        private static string DeviceName(Choice d)
        {
            if (d==null) return "Choose input";
            if (d.IsKeyboard) return d.Id==LeftKeys ? "WASD" : "Arrow keys";
            return (d.Name??"Player").Replace("\n"," ").Replace("\r"," ").Trim();
        }
        private static string Kind(Choice d)
        {
            if (d==null) return "";
            if (d.IsKeyboard) return "Keyboard";
            return d.PhoneId!=null ? "Phone" : "Pad "+d.Pad.deviceId;
        }

        private void Card(int i, int x, Color color)
        {
            var device=seats[i];
            var r=new Rect(x,0,342,252);
            bool bot=IsBot(i), open=IsOpen(i), focused=focus==i;
            Color cursor=SideColor(OwnerSide);
            if (focused) {
                Block(x-10,-10,362,272,cursor,33);
                Block(x-4,-4,350,260,Ink,29);
            }
            Block(x,0,342,252,color,25);
            bool mine=OwnerSide==i;
            Block(x+17,16,mine ? 112 : 60,32,Ink,16);
            Text(new Rect(x+17,15,mine ? 112 : 60,33),"P"+(i+1)+(mine ? "  YOU" : ""),color,19,true);
            Text(new Rect(x+143,13,180,36),(i==0 ? "LEFT" : "RIGHT")+(BotLocked(i) ? "  /  BOT" : open ? "  /  OPEN" : ""),Ink,17,true,TextAnchor.MiddleRight);
            if (!bot && device!=null && device.litUntil>Time.unscaledTime) Block(x+99,52,144,83,Paper,42);
            if (bot) BotIcon(x+171,93,color); else DeviceIcon(device,x+171,93,color);
            string name=bot ? "Bot" : open ? "Join here" : DeviceName(device);
            Text(new Rect(x+13,129,316,42),name,Ink,31,true);
            string info=bot ? (BotLocked(i)?"Stays until changed":"A player can join") : open ?
                (device!=null && device.IsKeyboard ? "Or use "+DeviceName(device) : "Connect a controller") : Kind(device);
            Text(new Rect(x+14,165,314,27),info,Ink,16);
            Block(x+17,198,308,41,Ink,14);
            Text(new Rect(x+20,197,302,41),focused && IsChoosingDevice ? "Choosing…" : "Choose controller",color,18,true);
            if (Click(r)) {
                if (IsChoosingDevice && focused) CloseOptions();
                else OpenOptions(i);
            }
        }

        private void OptionsPanel()
        {
            UpdateOptions();
            int side=EditingSide, index=options.IndexOf(highlighted);
            Color actor=SideColor(OwnerSide), target=SideColor(side);
            Block(780,-4,282,420,actor,25); Block(785,1,272,410,Ink,20);
            Text(new Rect(797,9,248,41),SideLabel(side)+" controller",target,22,true);
            const int visible=5;
            int first=index<0 ? 0 : Mathf.Clamp(index-2,0,Mathf.Max(0,options.Count-visible));
            int count=Mathf.Min(visible,options.Count);
            for (int j=0;j<count;j++) {
                string id=options[first+j];
                Choice d=Find(id);
                string label=id==BotOption ? (IsBot(side) ? "Keep bot" : "Play vs bot") : id==JoinOption ? "Open to join" :
                    d.IsKeyboard ? DeviceName(d) : (d.PhoneId!=null ? "Phone · "+DeviceName(d) : Kind(d)+" · "+DeviceName(d));
                bool current=id==BotOption ? BotLocked(side) : id==JoinOption ? IsBot(side)&&IsOpen(side) :
                    d==seats[side]&&!IsBot(side);
                float y=58+j*55;
                var row=new Rect(798,y,246,49);
                bool selected=highlighted==id;
                Color bg=selected ? actor : row.Contains(Event.current.mousePosition) ? (Color)new Color32(65,86,105,255) : new Color32(38,57,75,255);
                Block(row.x,row.y,row.width,row.height,bg,12);
                Text(new Rect(811,y,197,48),label,selected?Ink:Paper,18,true,TextAnchor.MiddleLeft);
                if (current) {
                    Block(1019,y+16,17,17,selected ? Ink : target,9);
                    Block(1024,y+21,7,7,bg,4);
                }
                if (Click(row)) { SelectOption(id);return; }
            }
            if (options.Count>visible) {
                Text(new Rect(845,348,152,40),(first+1)+"–"+(first+count)+" of "+options.Count,Paper,17);
                Arrow(819,368,false,Paper,17); Arrow(1022,368,true,Paper,17);
                if (Click(new Rect(795,339,60,56))) ScrollOptions(-1);
                if (Click(new Rect(980,339,64,56))) ScrollOptions(1);
            } else Text(new Rect(790,338,263,53),"Current and free inputs",Paper,16);
            string who=SideLabel(OwnerSide)+" is choosing for "+SideLabel(side);
            if (OwnerSide<0) who="Choosing for "+SideLabel(side);
            Text(new Rect(0,263,750,39),who,actor,23,true);
            var choice=Find(highlighted);
            bool motors=choice!=null && !choice.IsKeyboard;
            if (motors) {
                Rect vibration=new Rect(0,319,255,78),test=new Rect(270,319,249,78);
                Block(0,319,255,78,actor,19);
                Text(vibration,choice.Vibration?"Vibration on":"Vibration off",Ink,21,true);
                if (Click(vibration)) ToggleChoice();
                Block(270,319,249,78,choice.Vibration ? Paper : Color.gray,19);
                Text(test,choice.pulseEnd>Time.realtimeSinceStartup ? "Testing…" : "Test rumble",Ink,21,true);
                if (Click(test) && choice.Vibration) TestChoice();
            } else {
                Text(new Rect(0,312,516,80),highlighted==BotOption ? "Keep this seat for the bot." :
                    highlighted==JoinOption ? "Let the next controller join." :
                    choice!=null ? "Keyboard  /  "+DeviceName(choice) : "Choose a controller on the right.",Paper,21,true);
            }
            Block(535,319,215,78,Ink,19);
            Text(new Rect(535,319,215,78),"Back",Paper,21,true);
            if (Click(new Rect(535,319,215,78))) CloseOptions();
        }

        /// Draw the optional lobby in OnGUI. Returns true on a local click of the play button.
        /// Poll the picker once per Update for keys and pads. Supply a 1060 by 414 area or a scaled equivalent.
        public bool Draw(Rect area, ControllerPlusLobby lobby = null, Font heading = null, Font body = null, string action = "Play")
        {
            titleFont = heading; bodyFont = body;
            Matrix4x4 previous = GUI.matrix;
            float s = Mathf.Min(area.width/1060f, area.height/414f);
            if (s <= 0) return false;
            GUI.matrix = previous * Matrix4x4.TRS(new Vector3(area.center.x - 530*s,area.center.y - 207*s,0), Quaternion.identity, new Vector3(s,s,1));
            try {
                Card(0,0,Aqua); Card(1,408,Coral);
                if (IsChoosingDevice) { OptionsPanel(); return false; }
                var swap = new Rect(336,91,78,78);
                if (SwapFocused) Block(330,82,90,90,SideColor(OwnerSide),45);
                Block(334,89,82,86,Ink,41); Block(338,89,74,74,swap.Contains(Event.current.mousePosition)?Lime:Paper,37);
                Arrow(392,118,true,Ink,34); Arrow(358,135,false,Ink,34);
                if (Click(swap)) { Swap(); CloseOptions(); }
                string hint=focus<2 ? SideLabel(OwnerSide)+" is choosing for "+SideLabel(focus)+"   /   Confirm to open" :
                    SwapFocused ? "Confirm to swap both sides" :
                    BotLocked(0) || BotLocked(1) ? "Bot locked. Choose Open to join for a friend." :
                    IsBot(0) || IsBot(1) ? "A friend can join the bot’s side. Choose Keep bot to stay solo." :
                    IsOpen(0) && IsOpen(1) ? "Scan to join, connect a gamepad or use the keyboard." :
                    "Choose a controller to see its options. Use Swap to exchange sides.";
                Text(new Rect(0,264,750,41),hint,focus!=PlayButton?SideColor(OwnerSide):Paper,19);
                Rect play=new Rect(0,317,750,85);
                if (focus==PlayButton && OwnerSide>=0) Block(-6,311,762,97,SideColor(OwnerSide),25);
                Block(0,325,750,85,new Color32(88,114,50,255),22);
                Block(0,317,750,85,!Ready ? Color.gray : play.Contains(Event.current.mousePosition)? Color.white : Lime,22);
                Text(new Rect(24,315,704,84),Ready ? action : "Waiting for players",Ink,38,true);
                if (Click(play) && Ready) { CloseOptions();return true; }
                Block(782,6,278,404,Ink,24); Block(782,0,278,404,Paper,24);
                Text(new Rect(794,8,254,50),"Join by phone",Ink,29,true);
                bool up = lobby != null && lobby.IsReady && lobby.QRTexture != null;
                if (up) {
                    Block(800,64,242,242,Color.white,12);
                    GUI.DrawTexture(new Rect(809,73,224,224),lobby.QRTexture,ScaleMode.ScaleToFit,false);
                    Text(new Rect(793,311,256,31),string.IsNullOrEmpty(lobby.JoinCode)?"Scan the QR code":"Scan or enter code",Ink,19);
                    Text(new Rect(793,335,256,57),lobby.JoinCode,Ink,37,true);
                } else {
                    DeviceIconOffline();
                    bool retry = lobby != null && (lobby.State == LobbyState.Failed || lobby.State == LobbyState.Idle);
                    Text(new Rect(794,239,254,41),lobby == null ? "Local play" : retry ? "Phone link offline" : "Opening room...",Ink,23,true);
                    Text(new Rect(798,276,246,39),"Keys and pads work offline.",Ink,17);
                    if(retry) {
                        var box = new Rect(807,327,228,54);
                        Block(box.x,box.y,box.width,box.height,Ink,13);
                        Text(box,"Try again",Paper,21,true);
                        if(Click(box)) RetryRequested?.Invoke();
                    }
                }
                return false;
            } finally { GUI.matrix = previous; }
        }
        public event Action RetryRequested;
        private static void DeviceIconOffline()
        {
            Block(879,92,84,132,Ink,16);Block(885,99,72,118,Aqua,10);Block(904,97,34,9,Ink,4);
            Block(901,153,40,10,Ink,3);Block(916,138,10,40,Ink,3);Block(909,206,24,4,Ink,2);
        }
    }
}

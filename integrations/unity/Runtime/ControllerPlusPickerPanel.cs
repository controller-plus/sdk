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
        private void Card(int i, int x, Color color)
        {
            var device = seats[i];
            var r = new Rect(x,0,342,252);
            bool lit = device != null && device.litUntil > Time.unscaledTime;
            Block(x,5,342,252,Ink,25);
            Block(x,0,342,252,color,25);
            Block(x+20,18,73,34,Ink,17);
            Text(new Rect(x+20,17,73,34),i==0?"P1":"P2",color,23,true);
            bool open = IsOpen(i), bot = IsBot(i);
            Text(new Rect(x+104,16,215,37),(i==0?"LEFT":"RIGHT")+(open?"   /   OPEN":""),Ink,18,true,TextAnchor.MiddleRight);
            if (lit) Block(x+99,57,144,84,Paper,42);
            if (bot) BotIcon(x+171,99,color); else DeviceIcon(device,x+171,99,color);
            string deviceName = bot ? "Bot" : open ? "Join here" : device.Name;
            string kind = device == null || !device.Online ? "Press a button" : device.IsKeyboard ? (open ? "Or use " + (device.Id==LeftKeys ? "WASD" : "arrow keys") : "KEYBOARD") :
                device.PhoneId != null ? "PHONE" : "GAMEPAD  " + (device.Pad.deviceId);
            Text(new Rect(x+16,138,310,45),deviceName,Ink,32,true);
            Block(x+17,190,308,46,Ink,15);
            Text(new Rect(x+64,189,214,46),kind,color,17,true);
            Arrow(x+45,213,false,color,15); Arrow(x+296,213,true,color,15);
            if (Click(r)) {
                if (bot && device != null && device.IsKeyboard && device.Online) Pick(i,device.Id);
                else Cycle(i,Event.current.mousePosition.x < x+85 ? -1 : 1);
            }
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
                var swap = new Rect(336,91,78,78);
                Block(334,89,82,86,Ink,41); Block(338,89,74,74,swap.Contains(Event.current.mousePosition)?Lime:Paper,37);
                Arrow(392,118,true,Ink,34); Arrow(358,135,false,Ink,34);
                if (Click(swap)) Swap();
                string hint = IsBot(0) || IsBot(1) ? "Play against the bot, or join its side with a second controller."
                    : IsOpen(0) && IsOpen(1) ? (lobby != null && lobby.IsReady
                    ? "Scan to join a side, press a gamepad button or share the keyboard."
                    : "Press a gamepad button or use WASD and the arrow keys.")
                    : IsOpen(0) || IsOpen(1) ? "The next controller joins the open side. Tilt the stick to swap."
                    : "Move the stick left or right to switch sides, or click a card to change devices.";
                Text(new Rect(0,267,750,35),hint,Paper,20);
                Rect play = new Rect(0,317,750,85);
                Block(0,325,750,85,new Color32(88,114,50,255),22);
                Block(0,317,750,85,!Ready ? Color.gray : play.Contains(Event.current.mousePosition) ? Color.white : Lime,22);
                Text(new Rect(24,315,704,84),Ready ? action : "Waiting for players",Ink,38,true);
                if (Click(play) && Ready) return true;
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

using ControllerPlus;
using UnityEngine;
using UnityEngine.InputSystem;

// Puck Duel uses the same two sides for a split keyboard, USB/Bluetooth gamepads and QR phones.
[RequireComponent(typeof(ControllerPlusInput))]
public sealed class PuckDuel : MonoBehaviour
{
    const float W = 1200, H = 700, MinX = 75, MaxX = 1125, MinY = 122, MaxY = 617, MidY = 369.5f;
    const float PadR = 47, DiscR = 23, Mouth = 108;
    public ControllerPlusPicker Picker { get; private set; }
    public ControllerPlusLobby Lobby { get; private set; }
    public bool Choosing { get; private set; } = true;
    public int LeftScore { get; private set; }
    public int RightScore { get; private set; }
    public Vector2 Puck { get; private set; }
    public Vector2 Mallet(int i) { return pos[i]; }
    readonly Vector2[] pos = new Vector2[2], vel = new Vector2[2];
    readonly Vector2[] tail = new Vector2[12];
    struct Spark { public Vector2 p, v; public float life; public Color c; }
    readonly Spark[] sparks = new Spark[56];
    int cursor, scoring = -1;
    Vector2 speed;
    Color blue = new Color32(72,224,212,255), red = new Color32(255,120,83,255);
    Color paper = new Color32(250,248,228,255), night = new Color32(14,29,49,255);
    Color line = new Color32(53,83,105,255), green = new Color32(213,251,99,255);
    Font title, body;
    GUIStyle type;
    AudioSource speaker;
    AudioClip wallHit, strike, chime;
    float timer, flash, lastSound, accumulated;
    bool begun, muted;
    string leftId, rightId, joinedNotice;
    float noticeUntil;
    // The analog stick is requested for this game. No saved phone preference is rewritten.
    static ControllerPlusInput.PrivateView ControlsFor(string side, bool selecting, bool over)
    {
        string action = selecting ? "Play" : over ? "Again" : "Sides";
        return new ControllerPlusInput.PrivateView {
            kind = "gamepad", id = "puck-duel", title = "Puck Duel", playerLabel = side,
            layout = "compact", move = "stick", start = true,
            buttons = new[] { new ControllerPlusInput.CompactButton { id = "face.south", label = action } },
            captions = new System.Collections.Generic.Dictionary<string, string> { {"stick.left","Move"}, {"face.south",action} },
            hint = selecting ? side + " / Tilt to choose your side" : side + " / Move with the stick"
        };
    }
    bool Won { get { return LeftScore == 5 || RightScore == 5; } }
    static Color Alpha(Color c, float a) { c.a = a; return c; }

    void Start()
    {
        Application.targetFrameRate = 60;
        Application.runInBackground = true;
        title = Resources.Load<Font>("bricolage-800");
        body = Resources.Load<Font>("dm-sans-600");
        speaker = gameObject.AddComponent<AudioSource>();
        speaker.playOnAwake = false;
        strike = Tone(380,.09f); wallHit = Tone(206,.06f); chime = Tone(780,.34f);
        var hub = GetComponent<ControllerPlusInput>();
        Picker = new ControllerPlusPicker(hub);
        Picker.Changed += TellPhones;
        Picker.RetryRequested += Connect;
        if (System.Array.IndexOf(System.Environment.GetCommandLineArgs(),"--offline") < 0) {
            Lobby = gameObject.AddComponent<ControllerPlusLobby>();
            Lobby.ShowPairing = false; Connect();
        }
        Place();
    }
    void Connect()
    {
        if (Lobby == null) return;
        string origin = System.Environment.GetEnvironmentVariable("CONTROLLER_PLUS_RELAY_ORIGIN");
        Lobby.OpenRoom("puck-duel", "Puck Duel", 2, string.IsNullOrWhiteSpace(origin) ? null : origin);
    }
    void TellPhones()
    {
        var hub = GetComponent<ControllerPlusInput>();
        string left = Picker.Left?.Id, right = Picker.Right?.Id;
        if (!Choosing && begun && !Won && leftId != null && rightId != null &&
            (leftId != left || rightId != right) && Picker.Ready) {
            bool newLeft = left != leftId;
            var player = newLeft ? Picker.Left : Picker.Right;
            joinedNotice = (player.PhoneId != null ? DisplayName(player) : Identity(player)) + (newLeft ? " joined left" : " joined right");
            noticeUntil = Time.unscaledTime + 2.4f;
            // Keep the score. Give the new player time to find the paddle before serving.
            Place(); timer = 1.75f; scoring = -1;
        }
        leftId = left; rightId = right;
        foreach (var c in Picker.Choices) {
            if (!c.Online || c.PhoneId == null) continue;
            var side = c == Picker.Left ? "Left" : c == Picker.Right ? "Right" : "Choose a side";
            hub.SetPrivateView(c.PhoneId, ControlsFor(side, Choosing, Won));
        }
    }
    static AudioClip Tone(float f, float t)
    {
        int n = Mathf.CeilToInt(24000*t);
        float[] data = new float[n];
        for (int i=0; i<n; ++i) {
            float x = (float)i/n, a = 2*Mathf.PI*f*i/24000;
            data[i]=Mathf.Min(x*120,1)*Mathf.Pow(1-x,3)*(.55f*Mathf.Sin(a*(1-.11f*x))+.3f*Mathf.Sin(a*2.06f));
        }
        var clip=AudioClip.Create("Ice",n,1,24000,false);clip.SetData(data,0);return clip;
    }
    void Sound(AudioClip clip, float volume)
    {
        if (muted || (Time.unscaledTime-lastSound < .045f && clip != chime)) return;
        lastSound = Time.unscaledTime; speaker.PlayOneShot(clip,volume);
    }
    void Place()
    {
        pos[0]=new Vector2(246,MidY);pos[1]=new Vector2(W-246,MidY);
        vel[0]=vel[1]=speed=Vector2.zero;Puck=new Vector2(600,MidY);
        for (int i=0;i<tail.Length;i++) tail[i]=Puck;
    }
    public void Play()
    {
        if (!Choosing || !Picker.Ready) return;
        Choosing = false;
        if (!begun || Won) { begun = true; LeftScore=RightScore=0; scoring=-1; Place();timer=1.15f; }
        else if (timer <= 0) timer = .65f;
        TellPhones();
    }
    public void ChangeSides() { Choosing = true; TellPhones(); }
    void Update()
    {
        var k=Keyboard.current;
        bool back = k != null && (k.escapeKey.wasPressedThisFrame || k.cKey.wasPressedThisFrame);
        if (k != null && k.mKey.wasPressedThisFrame) muted=!muted;
        bool start=Picker.Poll(Choosing);
        if (Choosing) { if (start) Play(); return; }
        bool phoneSides = !Won && ((Picker.Left?.PhoneId != null && Picker.Left.Online && Picker.Left.Pad.buttonSouth.wasPressedThisFrame) ||
            (Picker.Right?.PhoneId != null && Picker.Right.Online && Picker.Right.Pad.buttonSouth.wasPressedThisFrame));
        if (back || !Picker.Ready || phoneSides || (start && !Won)) { ChangeSides(); return; }
        if (Won) {
            bool replay = start || (k != null && k.spaceKey.wasPressedThisFrame);
            foreach(var d in Picker.Choices) if ((d == Picker.Left || d == Picker.Right) && d.Online && !d.IsKeyboard && d.Pad.buttonSouth.wasPressedThisFrame) replay=true;
            if(replay){Choosing=true;Play();}
            return;
        }
        accumulated += Mathf.Min(.05f,Time.unscaledDeltaTime);
        for(int j=tail.Length-1;j>0;--j)tail[j]=tail[j-1];tail[0]=Puck;
        const float step=1f/180;
        while(accumulated >= step && !Won) { Tick(step); accumulated-=step; }
    }
    void OnApplicationFocus(bool focus) { if (!focus && Picker!=null && !Choosing && !Won) ChangeSides(); }
    void Burst(Vector2 at,Color color,int count)
    {
        for(int n=0;n<count;n++) {
            var v=Random.insideUnitCircle;
            sparks[cursor]=new Spark{ p=at,v=v*Random.Range(180f,490f),life=Random.Range(.15f,.42f),c=color };
            cursor=(cursor+1)%sparks.Length;
        }
    }
    void Tick(float dt)
    {
        for(int n=0;n<sparks.Length;n++)if(sparks[n].life>0) {sparks[n].p+=sparks[n].v*dt;sparks[n].life-=dt;}
        flash = Mathf.Max(0,flash-dt*3);
        for (int i=0;i<2;i++) {
            Vector2 m=Picker.Move(i);m.y=-m.y;
            vel[i]=Vector2.MoveTowards(vel[i],m*730,dt*(m.sqrMagnitude>.01f?5700:8200));
            Vector2 next=pos[i]+vel[i]*dt;
            next.x=Mathf.Clamp(next.x,i==0?MinX+PadR:600+PadR,i==0?600-PadR:MaxX-PadR);
            next.y=Mathf.Clamp(next.y,MinY+PadR,MaxY-PadR);
            vel[i]=(next-pos[i])/dt;pos[i]=next;
        }
        if(timer>0) {
            timer-=dt;
            if(timer<=0) {
                if(speed.sqrMagnitude<1) speed=new Vector2((scoring==0 || (scoring<0 && Random.value>.5f))?438:-438,Random.Range(-194f,194f));
                scoring=-1;Sound(wallHit,.3f);
            }
            return;
        }
        speed *= Mathf.Exp(-.13f*dt);
        if(speed.magnitude<180) speed = speed.sqrMagnitude>.1f ? speed.normalized*180 : new Vector2(180,8);
        var p = Puck + speed*dt;
        for(int i=0;i<2;i++) {
            var delta=p-pos[i]; if(delta.sqrMagnitude >= (PadR+DiscR)*(PadR+DiscR)) continue;
            var normal=delta.sqrMagnitude<.01f ? new Vector2(i==0?1:-1,0) : delta.normalized;
            p=pos[i]+normal*(PadR+DiscR+.1f);
            var relative=Vector2.Dot(speed-vel[i],normal);
            if(relative<0) {
                speed-=1.90f*relative*normal;
                speed+=.12f*(vel[i]-Vector2.Dot(vel[i],normal)*normal);
                speed=Vector2.ClampMagnitude(speed,1530);
                Burst(p-normal*DiscR,i==0?blue:red,12);Sound(strike,.47f);
                var phone=i==0?Picker.Left.PhoneId:Picker.Right.PhoneId;
                if(phone!=null && !muted) GetComponent<ControllerPlusInput>().Rumble(phone,.18f,.35f,55);
            }
        }
        if(p.y<MinY+DiscR || p.y>MaxY-DiscR){
            p.y=Mathf.Clamp(p.y,MinY+DiscR,MaxY-DiscR);speed.y=(p.y<MidY?1:-1)*Mathf.Abs(speed.y)*.97f;
            Burst(p,paper,3);Sound(wallHit,.18f);
        }
        if(p.x<MinX+DiscR || p.x>MaxX-DiscR){
            if(Mathf.Abs(p.y-MidY)<Mouth-DiscR) {
                if(p.x<=MinX || p.x>=MaxX){
                    scoring=p.x<600?1:0;
                    if(scoring==0)LeftScore++;else RightScore++;
                    Burst(p,scoring==0?blue:red,36);flash=1;Sound(chime,.55f);Place();timer=1.4f;if(Won)TellPhones();return;
                }
            } else {
                p.x=Mathf.Clamp(p.x,MinX+DiscR,MaxX-DiscR);speed.x=(p.x<600?1:-1)*Mathf.Abs(speed.x)*.97f;
                Burst(p,paper,4);Sound(wallHit,.22f);
            }
        }
        Puck=p;
    }

    static void Box(float x,float y,float w,float h,Color c,float radius=0)
    {
        if(Event.current.type==EventType.Repaint)GUI.DrawTexture(new Rect(x,y,w,h),Texture2D.whiteTexture,ScaleMode.StretchToFill,true,0,c,0,radius);
    }
    static void Circle(float x,float y,float radius,Color c) {Box(x-radius,y-radius,2*radius,2*radius,c,radius);}
    static void Ring(float x,float y,float r,float t,Color c)
    {
        if(Event.current.type==EventType.Repaint) GUI.DrawTexture(new Rect(x-r,y-r,2*r,2*r),Texture2D.whiteTexture,ScaleMode.StretchToFill,true,0,c,t,r);
    }
    void Txt(float x,float y,float w,float h,string txt,Color c,int size,bool big=false,TextAnchor align=TextAnchor.MiddleCenter)
    {
        if(type==null)type=new GUIStyle(GUI.skin.label){padding=new RectOffset(),richText=false,clipping=TextClipping.Clip,wordWrap=false};
        type.font=big?title:body;type.normal.textColor=c;type.fontSize=size;type.alignment=align;
        GUI.Label(new Rect(x,y,w,h),txt,type);
    }
    void MalletArt(Vector2 p,Color c)
    {
        Circle(p.x,p.y+9,PadR+2,Alpha(Color.black,.35f));Circle(p.x,p.y+5,PadR,c*.58f+new Color(0,0,0,.42f));
        Circle(p.x,p.y,PadR,c); Ring(p.x,p.y,PadR-2,2,Alpha(Color.white,.56f));
        Circle(p.x,p.y,34,night);Circle(p.x,p.y,30,c);Circle(p.x,p.y+1,22,Alpha(night,.42f));Circle(p.x,p.y-5,22,c);
        Ring(p.x,p.y-5,21,2,Alpha(Color.white,.4f));Box(p.x-10,p.y-7,20,4,Alpha(night,.6f),2);
    }
    void Disc(float x,float y,float r)
    {
        Circle(x,y+6,r+1,Alpha(Color.black,.5f));Circle(x,y+3,r,green*.6f+new Color(0,0,0,.4f));Circle(x,y,r,green);
        Ring(x,y,r-4,2,night);Circle(x,y,4,night);
    }
    void Rink()
    {
        Box(45,95,1110,558,new Color32(5,14,26,255),68);
        Box(45,91,1110,551,line,68);
        Box(53,99,1094,535,night,59);
        Box(MinX,MinY,MaxX-MinX,MaxY-MinY,new Color32(28,54,79,255),42);
        for(int i=0;i<2;i++) {
            Color c=i==0?blue:red;
            Box(i==0?75:600,MinY,525,MaxY-MinY,Alpha(c,.046f),42);
            Box(i==0?62:1117,MidY-Mouth,21,Mouth*2,c,9);
            Box(i==0?44:1138,MidY-Mouth+16,18,Mouth*2-32,Alpha(c,.43f),7);
            Box(i==0?85:1111,MidY-Mouth+5,4,Mouth*2-10,Alpha(c,.67f),2);
            Box(i==0?116:741,106,344,6,c,3);Box(i==0?116:741,626,344,6,c,3);
            for (int j=0;j<4;j++) {
                float sx=i==0?105+j*124:1095-j*124;
                Circle(sx,110,2,paper);Circle(sx,629,2,paper);
            }
            Box(i==0?125:918,MinY+38,157,5,Alpha(c,.42f),2);Box(i==0?125:918,MaxY-43,157,5,Alpha(c,.42f),2);
            float mark=i==0?352:848;
            Ring(mark,228,51,3,Alpha(c,.3f)); Ring(mark,511,51,3,Alpha(c,.3f));
            Circle(mark,228,6,Alpha(c,.65f));Circle(mark,511,6,Alpha(c,.65f));
            Box(i==0?194:1001,MinY+2,4,MaxY-MinY-4,Alpha(c,.16f));
        }
        for(int n=0;n<25;n++)Box(598,MinY+6+n*19.5f,4,10,Alpha(paper,.35f),2);
        Ring(600,MidY,108,5,Alpha(paper,.25f));Ring(600,MidY,97,1,Alpha(paper,.16f));
        Box(597,MidY-28,6,56,Alpha(paper,.18f));Box(572,MidY-3,56,6,Alpha(paper,.18f));
        for(int i=tail.Length-1;i>=0;i--)Circle(tail[i].x,tail[i].y,DiscR-i*1.45f,Alpha(green,.19f-.014f*i));
        MalletArt(pos[0],blue);MalletArt(pos[1],red);
        Disc(Puck.x,Puck.y,DiscR);
        foreach(var a in sparks)if(a.life>0)Circle(a.p.x,a.p.y,a.life*12,a.c);
        if(flash>0)Box(45,91,1110,551,Alpha(scoring==0?blue:red,.32f*flash),68);
    }
    static string DisplayName(ControllerPlusPicker.Choice device)
    {
        var name = (device.Name ?? "").Replace("\n", " ").Replace("\r", " ").Trim();
        if (name.Length == 0) return "Player";
        return name.Length <= 18 ? name : name.Substring(0, 17) + "…";
    }
    static string Identity(ControllerPlusPicker.Choice device)
    {
        if (device == null) return "Choose controller";
        if (device.IsKeyboard) return device.Id == ControllerPlusPicker.LeftKeys ? "WASD" : "Arrow keys";
        string id = device.PhoneId != null ? "Phone" : "Pad " + device.Pad.deviceId;
        return id + "  /  " + DisplayName(device);
    }
    void OnGUI()
    {
        if(Picker==null)return;
        var old=GUI.matrix;
        float s=Mathf.Min(Screen.width/W,Screen.height/H);
        GUI.matrix=Matrix4x4.TRS(new Vector3((Screen.width-W*s)/2,(Screen.height-H*s)/2,0),Quaternion.identity,new Vector3(s,s,1));
        Box(-W,-H,3*W,3*H,night);
        if(Choosing) {
            for(int i=0;i<35;i++)for(int j=0;j<20;j++)Box(15+35*i,12+j*35,2,2,Alpha(line,.6f));
            for(int i=0;i<3;i++)Box(71+i*11,81+i*16,79-i*11,8,paper,4);
            Disc(173,101,34);
            Txt(226,40,660,113,"PUCK DUEL",paper,91,true,TextAnchor.MiddleLeft);
            Txt(833,54,293,42,"CONTROLLER+",green,27,true,TextAnchor.MiddleRight);
            Txt(833,96,293,28,"AIR HOCKEY   /   FIRST TO 5",paper,17,false,TextAnchor.MiddleRight);
            if(Picker.Draw(new Rect(70,177,1060,414),Lobby,title,body,begun&&!Won?"Resume":"Play")) Play();
            Txt(65,610,1070,44,"TAB  Swap sides                  SPACE  Play                  C  Change controllers",paper,18,true);
        } else {
            Txt(56,10,340,38,"LEFT",blue,28,true,TextAnchor.MiddleLeft);
            Txt(57,45,340,31,Picker.IsOpen(0) ? "Join here  /  "+Identity(Picker.Left) : Identity(Picker.Left),paper,18,false,TextAnchor.MiddleLeft);
            Txt(801,10,340,38,"RIGHT",red,28,true,TextAnchor.MiddleRight);
            Txt(800,45,340,31,Picker.IsOpen(1) ? "Join here  /  "+Identity(Picker.Right) : Identity(Picker.Right),paper,18,false,TextAnchor.MiddleRight);
            if ((Picker.IsOpen(0)&&GUI.Button(new Rect(45,4,355,80),GUIContent.none,GUIStyle.none)) ||
                (Picker.IsOpen(1)&&GUI.Button(new Rect(800,4,355,80),GUIContent.none,GUIStyle.none))) ChangeSides();
            Txt(418,-4,140,94,LeftScore.ToString(),blue,74,true);
            Txt(640,-4,140,94,RightScore.ToString(),red,74,true);
            Txt(549,17,102,49,"TO 5",paper,21,true);
            Rink();
            if(!Won && Time.unscaledTime < noticeUntil) {
                Box(330,186,540,58,night,23);
                Txt(342,186,516,58,joinedNotice,green,22,true);
            } else if (timer>0 && !Won) {
                Box(463,201,274,54,night,27);
                Txt(463,200,274,54,scoring==0?"LEFT SCORES":scoring==1?"RIGHT SCORES":"GET READY",scoring==0?blue:scoring==1?red:green,25,true);
            }
            var controls=new Rect(45,652,235,42);
            Txt(48,652,246,42,"C    Controllers",paper,20,true,TextAnchor.MiddleLeft);
            if(GUI.Button(controls,GUIContent.none,GUIStyle.none))ChangeSides();
            Txt(354,652,492,42,"PUCK DUEL",Alpha(paper,.75f),19,true);
            Txt(915,652,235,42,muted?"M    Sound off":"M    Sound on",paper,19,true,TextAnchor.MiddleRight);
            if(GUI.Button(new Rect(915,652,235,42),GUIContent.none,GUIStyle.none))muted=!muted;
            if (Won) {
                Box(263,221,674,281,night,37);Txt(265,240,670,98,LeftScore==5?"LEFT WINS!":"RIGHT WINS!",LeftScore==5?blue:red,74,true);
                var rematch=new Rect(354,375,492,79);
                Box(354,375,492,79,green,22);Txt(354,375,492,79,"Rematch    /    SPACE",night,31,true);
                if(GUI.Button(rematch,GUIContent.none,GUIStyle.none)){Choosing=true;Play();}
            }
        }
        GUI.matrix=old;
    }
    void OnDestroy()
    {
        Picker?.Dispose();
        if(Lobby!=null)Lobby.CloseRoom();
        foreach(var sound in new[]{strike,wallHit,chime})if(sound!=null)Destroy(sound);
    }
}

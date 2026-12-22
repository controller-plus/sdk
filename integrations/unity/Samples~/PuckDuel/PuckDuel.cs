using ControllerPlus;
using UnityEngine;
using UnityEngine.InputSystem;

// Puck Duel uses the same two sides for a split keyboard, USB/Bluetooth gamepads and QR phones.
[RequireComponent(typeof(ControllerPlusInput))]
public sealed class PuckDuel : MonoBehaviour
{
    // Keep the sample version visible even when imported into another game.
    public const string SampleVersion = "1.4.3";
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
    Color blue = ControllerPlusPicker.SideColor(0), red = ControllerPlusPicker.SideColor(1);
    Color paper = new Color32(250,248,228,255), night = new Color32(14,29,49,255);
    Color line = new Color32(53,83,105,255), green = new Color32(213,251,99,255);
    Font title, body;
    GUIStyle type;
    AudioSource speaker;
    AudioClip wallHit, strike, chime;
    float timer, flash, lastSound, accumulated;
    bool begun, muted;
    string joinedNotice;
    float noticeUntil;
    const float DashTime = .265f, Recharge = .72f;
    const float Reach = PadR + DiscR + 32;
    readonly float[] queued = new float[2], surge = new float[2], botDelay = new float[2];
    bool help;
    readonly float[] dash = new float[2], cooldown = new float[2];
    // Treat a sustained touch as one contact, even if the solver alternates
    // between just touching and just clear on successive physics steps.
    readonly bool[] touching = new bool[2];
    readonly float[] separated = new float[2];
    int yieldingPaddle = -1;
    Vector2 pinOrigin;
    float botThink, streak;
    int lastBot = -1, lastSmash = -1;
    Vector2 botTarget;
    public int BotSide { get { return Picker.IsBot(0) ? 0 : Picker.IsBot(1) ? 1 : -1; } }
    public float Charge(int side) { return 1f - cooldown[side] / Recharge; }

    // Request a compact left stick without changing saved phone preferences.
    static ControllerPlusInput.CompactButton Key(string id,string label)
    {
        return new ControllerPlusInput.CompactButton { id="face."+id, label=label };
    }

    ControllerPlusInput.PrivateView ControlsFor(ControllerPlusPicker.Choice device)
    {
        int i=Picker.SideOf(device);
        bool editing=Choosing && Picker.IsChoosingDevice, waiting=i<0 || (editing && Picker.MenuOwner!=null && Picker.MenuOwner!=device);
        string side=i==0 ? "Left" : i==1 ? "Right" : "Standby";
        string hint=Choosing ? "Pick a side" : Won ? "Rematch" : "Tap to burst";
        var buttons=new[]{ Key("south",Won?"Again":"Burst") };
        if (waiting) {
            buttons=new[]{Key("south","Wait")};
            hint=editing?"Menu in use":"Not seated";
        } else if (help) {
            buttons=new[]{Key("south","Back")};
            hint="Controls";
        } else if (editing) {
            hint=Picker.EditingSide==0 ? "Edit left" : "Edit right";
            buttons=new[]{Key("south","Choose"),Key("east","Back"),Key("west","Test"),Key("north","Buzz")};
        } else if (Choosing) {
            string action=Picker.FocusedSide>=0 ? "Choose" : Picker.SwapFocused ? "Swap" : begun&&!Won ? "Resume" : "Play";
            buttons=new[]{Key("south",action),Key("west","Swap"),Key("north","Change"),Key("east","Help")};
        }
        var captions=new System.Collections.Generic.Dictionary<string,string> { {"stick.left",Choosing?"Select":"Move"} };
        foreach(var button in buttons) captions[button.id]=button.label;
        return new ControllerPlusInput.PrivateView {
            kind="gamepad",id="puck-duel",title="Puck Duel",playerLabel=side,layout="compact",
            move="stick",start=!Choosing && !Won && !waiting,buttons=buttons,captions=captions,hint=hint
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
        hub.EnablePeerInput=true;
        hub.InputSilenceSeconds=.68f;
        Picker = new ControllerPlusPicker(hub) { AllowSolo = true, GamepadDeadzone = .04f };
        Picker.Changed += TellPhones;
        Picker.MenuChanged += TellPhones;
        Picker.HelpRequested += ToggleHelp;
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
        int bot = BotSide;
        // A keyboard player can replace a bot without changing the keyboard device ID.
        if (!Choosing && begun && !Won && Picker.Ready && lastBot >= 0 && bot < 0) {
            bool newLeft = lastBot == 0;
            var player = newLeft ? Picker.Left : Picker.Right;
            joinedNotice = (player.PhoneId != null ? DisplayName(player) : Identity(player)) + (newLeft ? " joined left" : " joined right");
            noticeUntil = Time.unscaledTime + 2.4f;
            // Keep the score. Give the new player time to find the paddle before serving.
            Place(); timer = 1.75f; scoring = -1;
        }
        lastBot = bot;
        foreach (var c in Picker.Choices) {
            if (!c.Online || c.PhoneId == null) continue;
            hub.SetPrivateView(c.PhoneId, ControlsFor(c));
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
        dash[0]=dash[1]=cooldown[0]=cooldown[1]=0;
        botThink=streak=0; lastSmash=-1; yieldingPaddle=-1;
        for(int i=0;i<2;i++) { queued[i]=surge[i]=botDelay[i]=separated[i]=0; touching[i]=false; }
        vel[0]=vel[1]=speed=Vector2.zero;Puck=new Vector2(600,MidY);
        for (int i=0;i<tail.Length;i++) tail[i]=Puck;
    }
    public void Play()
    {
        if (!Choosing || !Picker.Ready) return;
        // Space or a click with no device chosen starts a solo keyboard game.
        if (Picker.IsOpen(0) && Picker.IsOpen(1)) Picker.Pick(0, Picker.Left.Id);
        help=false;
        Picker.CloseOptions();
        Choosing = false;
        if (!begun || Won) { begun = true; LeftScore=RightScore=0; scoring=-1; Place();timer=1.15f; }
        else if (timer <= 0) timer = .65f;
        TellPhones();
    }
    public void ChangeSides()
    {
        Choosing = true; noticeUntil = 0;
        Picker.StopFeedback();
        dash[0]=dash[1]=queued[0]=queued[1]=botThink=0;
        TellPhones();
    }

    ControllerPlusPicker.Choice Seat(int i) { return i==0 ? Picker.Left : Picker.Right; }

    void ToggleHelp()
    {
        if(!Choosing) ChangeSides();
        help=!help;
        Picker.CloseOptions();
        TellPhones();
    }

    void Pulse(int i,float low,float high,int duration)
    {
        if (!Picker.IsBot(i)) Picker.Pulse(Seat(i),low,high,duration);
    }

    // X is west on Xbox, north on a classic Controller+ pad and south on a PlayStation pad.
    static bool ShotButton(Gamepad pad)
    {
        return pad.buttonWest.wasPressedThisFrame || pad.buttonSouth.wasPressedThisFrame || pad.buttonNorth.wasPressedThisFrame;
    }

    void ReadShots(Keyboard k)
    {
        for (int i=0; i<2; i++) {
            var d = Seat(i);
            if (d == null || !d.Online) continue;
            if (!d.IsKeyboard) {
                if (ShotButton(d.Pad)) Smash(i);
                continue;
            }
            bool pressed = k != null && (d.Id == ControllerPlusPicker.LeftKeys ?
                (k.fKey.wasPressedThisFrame || k.xKey.wasPressedThisFrame) : k.rightShiftKey.wasPressedThisFrame);
            if (!pressed) continue;
            if (Picker.IsOpen(i)) Picker.Pick(i,d.Id);
            else Smash(i);
        }
    }
    void Update()
    {
        var k=Keyboard.current;
        bool back = k != null && (k.escapeKey.wasPressedThisFrame || k.cKey.wasPressedThisFrame);
        if (k != null && k.mKey.wasPressedThisFrame) muted=!muted;
        if (help) {
            bool close=back || (k!=null && (k.f1Key.wasPressedThisFrame || k.spaceKey.wasPressedThisFrame || k.enterKey.wasPressedThisFrame));
            foreach(var d in Picker.Choices)
                if (d.Online && !d.IsKeyboard && (d.Pad.buttonEast.wasPressedThisFrame || d.Pad.buttonSouth.wasPressedThisFrame || d.Pad.startButton.wasPressedThisFrame)) close=true;
            Picker.RefreshDevices();
            if (close) ToggleHelp();
            return;
        }
        if (k!=null && k.f1Key.wasPressedThisFrame) { ToggleHelp(); return; }
        bool start=Picker.Poll(Choosing);
        if (Choosing) {
            if (start) Play();
            return;
        }
        if (back || !Picker.Ready || (start && !Won)) { ChangeSides(); return; }
        if (Won) {
            bool replay = start || (k != null && k.spaceKey.wasPressedThisFrame);
            foreach(var d in Picker.Choices) if ((d == Picker.Left || d == Picker.Right) && d.Online && !d.IsKeyboard && ShotButton(d.Pad)) replay=true;
            if(replay){Choosing=true;Play();}
            return;
        }
        ReadShots(k);
        accumulated += Mathf.Min(.05f,Time.unscaledDeltaTime);
        for(int j=tail.Length-1;j>0;--j)tail[j]=tail[j-1];tail[0]=Puck;
        const float step=1f/180;
        while(accumulated >= step && !Won) { Tick(step); accumulated-=step; }
    }
    void OnApplicationFocus(bool focus)
    {
        if (focus || Picker==null) return;
        Picker.StopFeedback();
        if (!Choosing && !Won) ChangeSides();
    }
    void OnApplicationPause(bool paused) { if (paused) OnApplicationFocus(false); }
    void OnDisable() { Picker?.StopFeedback(); }
    void Burst(Vector2 at,Color color,int count)
    {
        for(int n=0;n<count;n++) {
            var v=Random.insideUnitCircle;
            sparks[cursor]=new Spark{ p=at,v=v*Random.Range(180f,490f),life=Random.Range(.15f,.42f),c=color };
            cursor=(cursor+1)%sparks.Length;
        }
    }
    // Buffer a slightly early tap at the end of a serve or recharge. Holding cannot auto-fire.
    void Smash(int i)
    {
        if (Choosing || Won) return;
        if (timer>0 || cooldown[i]>0) {
            if (Mathf.Max(timer,cooldown[i])<=.19f) queued[i]=.21f;
            return;
        }
        queued[i]=0;
        dash[i]=DashTime; cooldown[i]=Recharge; surge[i]=.24f;
        Pulse(i,.29f,.58f,95);
        Burst(pos[i],i==0?blue:red,10);
        Sound(wallHit,.32f);
    }

    static Vector2 OnHalf(int side, Vector2 p)
    {
        p.x=Mathf.Clamp(p.x,side==0 ? MinX+PadR : W/2+PadR, side==0 ? W/2-PadR : MaxX-PadR);
        p.y=Mathf.Clamp(p.y,MinY+PadR,MaxY-PadR);
        return p;
    }

    // Think at human intervals, guard the goal, then intercept on the bot's own half.
    // It sees the puck, never the other player's input. Both paddles use the same walls.
    Vector2 BotMove(int i,float dt)
    {
        botThink -= dt;
        if (botThink <= 0) {
            botThink=.18f;
            float direction = i==0 ? 1 : -1;
            float ahead = direction*(Puck.x-pos[i].x);
            bool inReach = (Puck.x-W/2)*direction < 45 && timer <= 0;
            bool incoming = speed.x*direction < -45;
            float home = i==0 ? 185 : W-185;
            float lead = incoming ? Mathf.Clamp((home-Puck.x)/speed.x,0,.35f) : 0;
            float y = Puck.y + speed.y*lead;
            if (y<MinY+DiscR) y=2*(MinY+DiscR)-y;
            if (y>MaxY-DiscR) y=2*(MaxY-DiscR)-y;
            botTarget = new Vector2(home,MidY+Mathf.Clamp((y-MidY)*.75f,-117,117));
            if (inReach && ahead > 0 && (!incoming || ahead<205)) {
                botTarget = Puck + speed*.07f;
                if (botDelay[i]<=0 && ahead>85 && ahead<184 && Mathf.Abs(pos[i].y-Puck.y)<63 && speed.magnitude<730) {
                    Smash(i); botDelay[i]=2.1f;
                }
            } else if (inReach && ahead<=0) {
                botTarget = new Vector2(home-58*direction,Puck.y);
            }
            botTarget = OnHalf(i,botTarget);
        }
        return Vector2.ClampMagnitude((botTarget-pos[i])/78,1);
    }

    void Drive(int i,float dt)
    {
        cooldown[i]=Mathf.Max(0,cooldown[i]-dt);
        botDelay[i]=Mathf.Max(0,botDelay[i]-dt);
        surge[i]=Mathf.Max(0,surge[i]-dt);
        if (queued[i]>0) {
            queued[i]=Mathf.Max(0,queued[i]-dt);
            if (cooldown[i]<=0 && timer<=0) Smash(i);
        }
        bool bot = Picker.IsBot(i);
        var move = bot ? BotMove(i,dt) : Picker.Move(i);
        if (!bot) move.y=-move.y;
        Vector2 targetVelocity = move*(bot ? 430 : 735);
        // Keep thumb distance in the velocity and the launch. A small push
        // should be a small first step, even if it lasts just one frame.
        float acceleration = move.sqrMagnitude>.01f ? 12400 : 17200;
        if (!bot) {
            float amount = Mathf.Clamp01(move.magnitude);
            bool slowing = targetVelocity.sqrMagnitude < vel[i].sqrMagnitude ||
                Vector2.Dot(vel[i],targetVelocity) < 0;
            acceleration = slowing ? 22400 : Mathf.Lerp(1800,16800,amount);
        }
        if (dash[i]>0) {
            // Lead a moving disc, but never cross the center line or teleport to it.
            float lead=Mathf.Clamp(((Puck-pos[i]).magnitude-Reach)/1900,0,.115f);
            var target=OnHalf(i,Puck+speed*lead);
            targetVelocity=Vector2.ClampMagnitude((target-pos[i])/.015f,1820);
            acceleration=38500;
        }
        vel[i]=Vector2.MoveTowards(vel[i],targetVelocity,dt*acceleration);
        var next=OnHalf(i,pos[i]+vel[i]*dt);
        vel[i]=(next-pos[i])/dt;
        pos[i]=next;
    }

    void Hit(int i,Vector2 point,Vector2 normal,float relative)
    {
        // Aim at the less guarded part of the goal. Backward contacts still bounce
        // naturally, so a dash cannot pull a puck through the mallet from behind.
        var target = new Vector2(i==0 ? MaxX : MinX, MidY+(pos[1-i].y>MidY ? -53 : 53));
        var aim = (target-point).normalized;
        bool power = dash[i]>0 && normal.x*(i==0 ? 1 : -1)>=0;
        if (power) {
            speed=aim*(Picker.IsBot(i)?830:1180);
            lastSmash=i; streak=.34f;
        } else {
            speed-=1.90f*relative*normal;
            speed+=.12f*(vel[i]-Vector2.Dot(vel[i],normal)*normal);
            speed=Vector2.ClampMagnitude(speed,Picker.IsBot(i)?745:940);
            streak=0;
        }
        if (dash[i]>0) vel[i]=Vector2.ClampMagnitude(vel[i],520);
        dash[i]=0;
        Burst(point-normal*DiscR,i==0 ? blue : red,power ? 30 : 12);
        Sound(strike,power ? .87f : .47f);
        Pulse(i,power ? .89f : .45f,power ? 1f : .68f,power ? 170 : 115);
    }

    // Give a pinched puck a path back into the rink. A purely tangential
    // release can run the length of the rail forever, including past a goal.
    void ReleasePin(int i,ref Vector2 point,bool sideRail)
    {
        point.y=Mathf.Clamp(point.y,MinY+DiscR,MaxY-DiscR);
        if (sideRail) point.x=Mathf.Clamp(point.x,MinX+DiscR,MaxX-DiscR);
        Vector2 inward = sideRail ? (point.x<W/2 ? Vector2.right : Vector2.left)
                                  : (point.y<MidY ? Vector2.up : Vector2.down);
        Vector2 along = sideRail ? Vector2.up : Vector2.right;
        float edge = sideRail ? point.y-MidY : point.x-W/2;
        float room = (sideRail ? (MaxY-MinY)/2 : (MaxX-MinX)/2)-DiscR-Mathf.Abs(edge);
        float offset = Vector2.Dot(pos[i]-point,along);
        // Take the clear side of the paddle, except next to a corner.
        if (room<PadR+2*DiscR) along *= edge>0 ? -1 : 1;
        else if (Mathf.Abs(offset)>1) along *= offset>0 ? -1 : 1;
        else if (Vector2.Dot(speed,along)<0) along = -along;

        Vector2 exit=(along+.42f*inward).normalized;
        speed=exit*Mathf.Clamp(speed.magnitude,420,710);
        // Yield only enough to resolve the overlap. On subsequent steps the
        // separating puck has priority over a paddle still pushing into it.
        float lead=Vector2.Dot(pos[i]-point,along);
        float clearance=Mathf.Sqrt(Mathf.Max(0,(PadR+DiscR+.1f)*(PadR+DiscR+.1f)-lead*lead));
        pos[i]=OnHalf(i,point+along*lead+inward*clearance);
        yieldingPaddle=i;
        pinOrigin=point;
        vel[i]=Vector2.zero;
    }

    // A grazing rebound or a saved straight shot may also leave almost no
    // motion across a rail. Redirect that glide without increasing its speed.
    void ClearRail(Vector2 point)
    {
        const float strip=4, minCrossSpeed=32;
        float inwardX=point.x<W/2 ? 1 : -1;
        float inwardY=point.y<MidY ? 1 : -1;
        bool side=point.x<=MinX+DiscR+strip || point.x>=MaxX-DiscR-strip;
        bool end=point.y<=MinY+DiscR+strip || point.y>=MaxY-DiscR-strip;
        if (!side && !end) return;
        float magnitude=speed.magnitude;
        bool enteringGoal=Mathf.Abs(point.y-MidY)<Mouth-DiscR && speed.x*inwardX<0;
        if (side && !enteringGoal && Mathf.Abs(speed.x)<minCrossSpeed)
            speed=new Vector2(inwardX*.35f,Mathf.Sign(speed.y)).normalized*magnitude;
        else if (end && Mathf.Abs(speed.y)<minCrossSpeed)
            speed=new Vector2(Mathf.Sign(speed.x),inwardY*.35f).normalized*magnitude;
    }

    void Tick(float dt)
    {
        for(int n=0;n<sparks.Length;n++)if(sparks[n].life>0) {sparks[n].p+=sparks[n].v*dt;sparks[n].life-=dt;}
        flash = Mathf.Max(0,flash-dt*3);
        streak=Mathf.Max(0,streak-dt);
        for (int i=0;i<2;i++) Drive(i,dt);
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
        // Once the puck has travelled past the mallet, the next contact
        // belongs to normal play even if the player has followed it.
        if (yieldingPaddle>=0 && (p-pinOrigin).sqrMagnitude>Reach*Reach) yieldingPaddle=-1;
        for(int i=0;i<2;i++) {
            var delta=p-pos[i];
            bool contact=delta.sqrMagnitude<=(PadR+DiscR)*(PadR+DiscR);
            // The visible pulse catches a close, even just-rebounding puck in front.
            // A miss on the far half still moves the paddle but cannot bend the puck.
            bool pulse=dash[i]>0 && delta.sqrMagnitude<=Reach*Reach && delta.x*(i==0?1:-1)>=0
                && (p.x-W/2)*(i==0?1:-1)<=DiscR;
            if(!contact && !pulse) {
                float rearmDistance=PadR+DiscR+(yieldingPaddle==i ? DiscR : 7);
                if (delta.sqrMagnitude>rearmDistance*rearmDistance) separated[i]+=dt;
                else separated[i]=0;
                if (separated[i]>=.055f) {
                    touching[i]=false;
                    if (yieldingPaddle==i) yieldingPaddle=-1;
                }
                continue;
            }
            separated[i]=0;
            var normal=delta.sqrMagnitude<.01f ? new Vector2(i==0?1:-1,0) : delta.normalized;
            // While the same squeeze continues, let the mallet yield instead
            // of feeding this puck back into the wall on the next step.
            if (yieldingPaddle==i && contact && !pulse) {
                Vector2 retreat=OnHalf(i,p-normal*(PadR+DiscR+.1f));
                if ((p-retreat).sqrMagnitude >= (PadR+DiscR)*(PadR+DiscR)) {
                    pos[i]=retreat;
                    vel[i]=Vector2.zero;
                    continue;
                }
            }
            if (yieldingPaddle==i) yieldingPaddle=-1;
            if (contact) p=pos[i]+normal*(PadR+DiscR+.1f);
            var relative=Vector2.Dot(speed-vel[i],normal);
            bool newHit=(relative<0 && !touching[i]) || pulse;
            if (newHit) {
                Hit(i,p,normal,relative);
                touching[i]=true;
            }
            // If the paddle squeezes the puck into a solid rail, give it a
            // clear angle off the rail. Leave a shot through the open goal alone.
            bool sideRail=(p.x<MinX+DiscR || p.x>MaxX-DiscR) && Mathf.Abs(p.y-MidY)>=Mouth-DiscR;
            bool endRail=p.y<MinY+DiscR || p.y>MaxY-DiscR;
            if (contact && (sideRail || endRail)) ReleasePin(i,ref p,sideRail);
            else if (contact && !newHit && relative<0) speed=Vector2.ClampMagnitude(speed-relative*normal,940);
        }
        for(int i=0;i<2;i++) dash[i]=Mathf.Max(0,dash[i]-dt);
        if(p.y<MinY+DiscR || p.y>MaxY-DiscR){
            p.y=Mathf.Clamp(p.y,MinY+DiscR,MaxY-DiscR);speed.y=(p.y<MidY?1:-1)*Mathf.Abs(speed.y)*.97f;
            Burst(p,paper,3);Sound(wallHit,.18f);
        }
        if(p.x<MinX+DiscR || p.x>MaxX-DiscR){
            if(Mathf.Abs(p.y-MidY)<Mouth-DiscR) {
                if(p.x<=MinX || p.x>=MaxX){
                    scoring=p.x<600?1:0;
                    if(scoring==0)LeftScore++;else RightScore++;
                    Pulse(scoring,.76f,.38f,210);
                    Pulse(1-scoring,.28f,.26f,100);
                    Burst(p,scoring==0?blue:red,36);flash=1;Sound(chime,.55f);Place();timer=1.4f;if(Won)TellPhones();return;
                }
            } else {
                p.x=Mathf.Clamp(p.x,MinX+DiscR,MaxX-DiscR);speed.x=(p.x<600?1:-1)*Mathf.Abs(speed.x)*.97f;
                Burst(p,paper,4);Sound(wallHit,.22f);
            }
        }
        ClearRail(p);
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
    void MalletArt(int i,Color c)
    {
        var p=pos[i];
        if (surge[i]>0) {
            float k=surge[i]/.24f;
            Ring(p.x,p.y,Reach-18*k,3+3*k,Alpha(c,k*.85f));
            Ring(p.x,p.y,Reach-34*k,2,Alpha(paper,k*.6f));
        }
        if(dash[i]>0) {
            for(int n=3;n>0;n--){
                var trail=p-vel[i]*(.014f*n);
                Circle(trail.x,trail.y,PadR-3*n,Alpha(c,.18f-.035f*n));
            }
            Ring(p.x,p.y,PadR+6,4,paper);
        }
        Circle(p.x,p.y+9,PadR+2,Alpha(Color.black,.35f));Circle(p.x,p.y+5,PadR,c*.58f+new Color(0,0,0,.42f));
        Circle(p.x,p.y,PadR,c); Ring(p.x,p.y,PadR-2,2,Alpha(Color.white,.56f));
        Circle(p.x,p.y,34,night);Circle(p.x,p.y,30,c);Circle(p.x,p.y+1,22,Alpha(night,.42f));Circle(p.x,p.y-5,22,c);
        Ring(p.x,p.y-5,21,2,Alpha(Color.white,.4f));
        if(Picker.IsBot(i)) {
            Box(p.x-15,p.y-14,30,18,night,7);
            Box(p.x-9,p.y-9,5,8,paper,2); Box(p.x+4,p.y-9,5,8,paper,2);
        } else Box(p.x-10,p.y-7,20,4,Alpha(night,.6f),2);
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
        Color trail=streak>0 ? (lastSmash==0 ? blue : red) : green;
        for(int i=tail.Length-1;i>=0;i--)Circle(tail[i].x,tail[i].y,DiscR-i*1.45f,Alpha(trail,(.19f-.014f*i)*(streak>0?2.9f:1)));
        MalletArt(0,blue);MalletArt(1,red);
        if(streak>0)Ring(Puck.x,Puck.y,DiscR+6,4,trail);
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
    void PlayerHeader(int i, Color color)
    {
        bool bot=Picker.IsBot(i);
        var player=Seat(i);
        var align = i==0 ? TextAnchor.MiddleLeft : TextAnchor.MiddleRight;
        float x=i==0 ? 56 : 901;
        string label=bot ? (Picker.BotLocked(i) ? "Bot   /   Locked" : "Bot   /   Join here") : Identity(player);
        Txt(x,10,243,38,i==0 ? "LEFT" : "RIGHT",color,28,true,align);
        if (!bot && player?.PhoneId!=null) {
            var hub=Lobby!=null ? Lobby.Input : GetComponent<ControllerPlusInput>();
            bool linked=hub.HasPeerInput(player.PhoneId);
            string route=linked ? "WebRTC" : "Relay";
            float badge=i==0 ? x+83 : x+51;
            Box(badge,17,90,26,Alpha(linked?green:paper,.16f),12);
            Txt(badge,16,90,26,route,linked?green:paper,15,true);
        }
        Txt(x,45,243,31,label,paper,label.Length>22 ? 15 : 18,false,align);
        float sx=i==0 ? 312 : 784;
        float charge=Charge(i);
        string caption=dash[i]>0 || (lastSmash==i && streak>0) ? "BURST!" : "BURST";
        Color tint=charge>=1 || dash[i]>0 ? green : color;
        Txt(sx,14,104,31,caption,tint,18,true);
        Box(sx,51,104,9,line,5); Box(sx,51,104*charge,9,tint,5);
        if (!Won && GUI.Button(new Rect(x,3,242,79),GUIContent.none,GUIStyle.none)) {
            ChangeSides();
            if (!bot || Picker.BotLocked(i)) Picker.OpenOptions(i);
        }
    }

    string ShotHint()
    {
        bool wasd=false, arrows=false, phone=false, pad=false;
        for(int i=0;i<2;i++) {
            if (Picker.IsBot(i)) continue;
            var d=Seat(i);
            wasd |= d?.Id==ControllerPlusPicker.LeftKeys;
            arrows |= d?.Id==ControllerPlusPicker.RightKeys;
            phone |= d?.PhoneId!=null;
            pad |= d!=null && !d.IsKeyboard && d.PhoneId==null;
        }
        if (wasd && arrows) return "BURST    /    F   or   RIGHT SHIFT";
        if (wasd) return "F    Burst";
        if (arrows) return "RIGHT SHIFT    Burst";
        if (phone && !pad) return "TAP BURST TO ATTACK";
        if (phone) return "BURST    /    TAP OR PRESS X";
        return "BURST    /    X OR BOTTOM BUTTON";
    }

    void ControlGuide()
    {
        for (int i=0;i<2;i++) {
            float x=i==0 ? 70 : 612;
            Color c=ControllerPlusPicker.SideColor(i);
            var d=Seat(i);
            bool bot=Picker.IsBot(i),keys=d!=null && d.IsKeyboard,phone=d?.PhoneId!=null;
            Box(x,170,518,353,c,24);
            string name=bot ? "Bot" : Identity(d);
            Txt(x+22,184,475,46,(i==0?"LEFT   /   ":"RIGHT   /   ")+name,night,name.Length>18?19:24,true);
            string[] controls=bot ?
                new[]{"Move", "Automatic", "Burst","Automatic", "Replace","Choose controller", "Stay solo","Keep bot"} :
                new[]{"Move", keys?Identity(d):"Stick or D-pad",
                    "Burst",keys?(d.Id==ControllerPlusPicker.LeftKeys?"F or X":"Right Shift"):phone?"Tap Burst":"X or bottom button",
                    "Change",keys?(i==0?"1":"2"):phone?"Tap Change":"Top or left face button",
                    "Pause",keys?"C or Esc":"Start"};
            for (int j=0; j<4; j++) {
                float y=240+j*53;
                Box(x+22,y,474,46,Alpha(night,.14f),12);
                Txt(x+38,y,136,46,controls[j*2],night,18,true,TextAnchor.MiddleLeft);
                Txt(x+163,y,316,46,controls[j*2+1],night,20,true,TextAnchor.MiddleRight);
            }
            string foot=bot ? "Choose Open to join for a friend." : keys ? "Use Tab to swap sides." : "Test vibration in Choose controller.";
            Txt(x+12,455,494,55,foot,night,17);
        }
        Txt(55,534,1090,55,"Tap to dash toward the puck. Get close for an aimed shot. Green means ready.",paper,21,true);
        Box(365,601,470,60,green,20);
        Txt(365,600,470,60,"Back to controllers",night,24,true);
        if (GUI.Button(new Rect(365,601,470,60),GUIContent.none,GUIStyle.none)) ToggleHelp();
    }

    static bool HasPad(ControllerPlusPicker.Choice d) { return d!=null && !d.IsKeyboard && d.PhoneId==null; }
    void VersionBadge(float x, float y)
    {
        Box(x,y,101,32,Alpha(line,.82f),16);
        Txt(x,y-1,101,32,"v" + SampleVersion,paper,19,true);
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
            VersionBadge(751,91);
            Txt(833,54,293,42,"CONTROLLER+",green,27,true,TextAnchor.MiddleRight);
            Txt(833,96,293,28,"AIR HOCKEY   /   FIRST TO 5",paper,17,false,TextAnchor.MiddleRight);
            string action=begun&&!Won ? "Resume" : "Play";
            if (BotSide>=0) action+=" vs Bot";
            if (help) { ControlGuide(); GUI.matrix=old; return; }
            if(Picker.Draw(new Rect(70,177,1060,414),Lobby,title,body,action)) Play();
            bool pad=HasPad(Picker.Left) || HasPad(Picker.Right);
            string hint=Picker.IsChoosingDevice ?
                (pad ? "Up / down   Browse      Bottom   Choose      Right   Back      Left   Test" : "Up / down   Browse      Enter   Choose      Esc   Back") :
                (pad ? "Stick   Focus      Bottom   Choose      Top   Options      Right   Help" :
                    "1 / 2   Controllers      Tab   Swap      Space   Play");
            Txt(70,612,823,43,hint,paper,18,true,TextAnchor.MiddleLeft);
            Box(890,609,240,49,line,14);
            Txt(890,608,240,49,"F1    Controls",paper,19,true);
            if (GUI.Button(new Rect(890,609,240,49),GUIContent.none,GUIStyle.none)) ToggleHelp();
        } else {
            PlayerHeader(0,blue); PlayerHeader(1,red);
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
            VersionBadge(241,657);
            var controls=new Rect(45,652,189,42);
            Txt(48,652,246,42,"C    Controllers",paper,20,true,TextAnchor.MiddleLeft);
            if(GUI.Button(controls,GUIContent.none,GUIStyle.none))ChangeSides();
            Txt(354,652,492,42,ShotHint(),Alpha(paper,.84f),18,true);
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

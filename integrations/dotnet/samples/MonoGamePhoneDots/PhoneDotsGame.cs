using ControllerPlus;
using ControllerPlus.Xna;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using Microsoft.Xna.Framework.Input;

namespace PhoneDots;

/// <summary>
/// Each phone steers a dot with its stick or D-pad. South dashes and buzzes that phone. The join code is
/// drawn as a QR in the corner. Host credentials come from the file named by CONTROLLER_PLUS_SESSION_FILE.
/// </summary>
public sealed class PhoneDotsGame : Game
{
    private static readonly Color[] Colors = { Color.OrangeRed, Color.DeepSkyBlue, Color.LimeGreen, Color.Gold };
    private readonly GraphicsDeviceManager graphics;
    private readonly HostSession session;
    private readonly PhoneGamePadSlots slots;
    private readonly Vector2[] dots = new Vector2[4];
    private readonly float[] dash = new float[4];
    private GamePadState[] previous = new GamePadState[4];
    private SpriteBatch? batch;
    private Texture2D? pixel;
    private QrCode qr;

    public PhoneDotsGame(HostCredentials credentials)
    {
        graphics = new GraphicsDeviceManager(this) { PreferredBackBufferWidth = 960, PreferredBackBufferHeight = 600 };
        IsMouseVisible = true;
        InactiveSleepTime = TimeSpan.Zero; // phones keep playing while another window has focus
        Array.Fill(dots, new Vector2(480, 300));
        session = new HostSession(credentials);
        slots = new PhoneGamePadSlots(session);
        qr = QrCode.Encode(session.JoinUrl);
        session.InvitationChanged += url => qr = QrCode.Encode(url);
        session.Ready += () => Window.Title = "Phone dots: scan the code";
        session.Disconnected += () => Window.Title = "Phone dots: reconnecting to the host";
        session.PlayerJoined += p => { dots[(int)(slots.Slot(p.Id) ?? 0)] = new Vector2(480, 300); session.SetView(p.Id, new System.Text.Json.Nodes.JsonObject { ["kind"] = "gamepad", ["title"] = "Phone dots" }); };
        session.PlayerResumed += p => session.SetView(p.Id, new System.Text.Json.Nodes.JsonObject { ["kind"] = "gamepad", ["title"] = "Phone dots" });
        session.Error += e => Window.Title = "Phone dots: " + e.Message;
    }

    protected override void Initialize() { base.Initialize(); session.Start(); }

    protected override void LoadContent()
    {
        batch = new SpriteBatch(GraphicsDevice);
        pixel = new Texture2D(GraphicsDevice, 1, 1);
        pixel.SetData(new[] { Color.White });
    }

    protected override void Update(GameTime time)
    {
        session.Poll(); // phones are read here, on the game thread
        float dt = (float)time.ElapsedGameTime.TotalSeconds;
        for (int i = 0; i < 4; i++)
        {
            var index = (PlayerIndex)i;
            var pad = slots.GetState(index);
            if (!pad.IsConnected) { previous[i] = pad; continue; }
            var move = new Vector2(pad.ThumbSticks.Left.X, -pad.ThumbSticks.Left.Y);
            if (pad.DPad.Left == ButtonState.Pressed) move.X -= 1;
            if (pad.DPad.Right == ButtonState.Pressed) move.X += 1;
            if (pad.DPad.Up == ButtonState.Pressed) move.Y -= 1;
            if (pad.DPad.Down == ButtonState.Pressed) move.Y += 1;
            if (move.LengthSquared() > 1) move.Normalize();
            if (pad.Buttons.A == ButtonState.Pressed && previous[i].Buttons.A == ButtonState.Released)
            {
                dash[i] = 0.25f;
                string? id = slots.PlayerId(index);
                if (id != null) session.Rumble(id, 0.5f, 0.2f, 120);
            }
            dash[i] = Math.Max(0, dash[i] - dt);
            dots[i] += move * (dash[i] > 0 ? 900 : 260) * dt;
            dots[i] = Vector2.Clamp(dots[i], new Vector2(20, 20), new Vector2(940, 580));
            previous[i] = pad;
        }
        base.Update(time);
    }

    protected override void Draw(GameTime time)
    {
        GraphicsDevice.Clear(new Color(36, 37, 43));
        batch!.Begin();
        for (int i = 0; i < 4; i++)
            if (slots.GetState((PlayerIndex)i).IsConnected)
                batch.Draw(pixel, new Rectangle((int)dots[i].X - 16, (int)dots[i].Y - 16, 32, 32), Colors[i]);
        const int module = 4, border = 2;
        batch.Draw(pixel, new Rectangle(8, 8, (qr.Size + border * 2) * module, (qr.Size + border * 2) * module), Color.White);
        for (int y = 0; y < qr.Size; y++)
            for (int x = 0; x < qr.Size; x++)
                if (qr[x, y]) batch.Draw(pixel, new Rectangle(8 + (x + border) * module, 8 + (y + border) * module, module, module), Color.Black);
        batch.End();
        base.Draw(time);
    }

    protected override void Dispose(bool disposing) { if (disposing) session.Dispose(); base.Dispose(disposing); }
}

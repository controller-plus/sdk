using ControllerPlus;

// Uses only the packed library: proves the package restores and its public API works.
var credentials = new HostCredentials("ws://127.0.0.1:49050/ws", "ABC123", "placeholder-token", "http://127.0.0.1:49050/join#v=1&room=ABC123&token=placeholder");
var qr = QrCode.Encode(credentials.JoinUrl);
var input = PlayerInput.FromState(new PadState(0, 0, 0, 0, 0, 0, 1));
Console.WriteLine($"package ok: QR version {qr.Version}, South down {input.IsDown(Button.South)}, {credentials}");

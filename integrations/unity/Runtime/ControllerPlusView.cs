using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using UnityEngine;

namespace ControllerPlus
{
    /// <summary>Game readouts on a phone's screen. Leave out what the game does not show. A view that breaks these limits is refused.</summary>
    public sealed class ViewInstruments
    {
        /// <summary>Up to three lines of at most 20 printable ASCII characters. ControllerPlusView.Ascii turns any name into one.</summary>
        public IReadOnlyList<string> Lcd;
        /// <summary>0 to 1: the wheel's engine lights. `Shift` flashes them, `Stall` blinks the flight stick's lamp.</summary>
        public double? Rpm;
        public bool? Shift, Stall;
        /// <summary>The flight stick's horizon in degrees: roll -180 to 180 (positive to the right), pitch -90 to 90 (positive nose up). Give both.</summary>
        public double? Roll, Pitch;
    }

    /// <summary>What a phone shows, written as the JSON that ControllerPlusInput.SetView sends. Gamepad (also the steering wheel and the flight stick), Remote
    /// (also a gun or a racket) and Surface (keypads, quizzes, drawing, secrets) match the views in https://controller.plus/docs. Something a phone could not
    /// draw throws an ArgumentException that names it. Surface text that is too long is cut, with a warning in the Console.</summary>
    public static class ControllerPlusView
    {
        private static readonly string[] Faces = { "face.south", "face.east", "face.west", "face.north" };
        private static readonly string[] CaptionKeys = { "face.south", "face.east", "face.west", "face.north", "stick.left", "stick.right", "dpad", "dpad.up", "dpad.down", "dpad.left", "dpad.right", "stick.left.press", "stick.right.press", "shoulder.left", "shoulder.right", "trigger.left", "trigger.right", "menu.select", "menu.start" };
        private static readonly string[] Tones = { "normal", "good", "bad", "alert", "dim" }, Shapes = { "round", "square", "tile", "screen", "paddle" }, Charsets = { "letters", "text", "digits" }, Tools = { "color", "width", "undo", "clear" };
        private static readonly string[] Icons = { "undo", "clear", "check", "cross", "back", "next", "play", "pause", "up", "down", "left", "right", "star", "heart", "eye", "lock", "bell", "mic", "mic-off", "speaker", "speaker-off", "volume-up", "volume-down", "plus", "minus",
            "skip-next", "skip-prev", "refresh", "gamepad", "tab", "home", "camera", "chat", "dot", "keyboard", "trackpad" };
        private static readonly string[] LaterIcons = { "search", "screenshot", "copy", "paste", "cut", "save", "folder", "windows", "desktop", "code", "slides", "hand", "share", "call-end", "globe", "settings", "trash", "music" };
        /// <summary>Icons that only a phone whose Player.Supports("surface-icons-2") is true draws. The others show the key's label.</summary>
        public static IReadOnlyList<string> NewerIcons { get { return LaterIcons; } }
        private static readonly string[] RemoteFirst = { "remote", "gamepad" };
        private static readonly string[] Parts = { "dpad", "stick", "stick-dpad", "buttons-2", "buttons-4", "buttons-6", "buttons-9", "stick-buttons", "none", "dpad-over-stick", "buttons-2-over-stick", "buttons-2-over-dpad", "buttons-4-over-dpad", "buttons-6-over-stick", "buttons-6-over-dpad", "buttons-9-over-stick", "buttons-9-over-dpad" };
        private static readonly string[] VolumeButtons = { "face.south", "face.east", "face.west", "face.north", "shoulder.left", "shoulder.right", "trigger.left", "trigger.right", "menu.select", "menu.start" };
        private static readonly string[] Taken = { "swing", "flick", "remote-center", "controller-mode", "feedback-result", "sdk-path-drain", "sdk-path-return" };

        /// <summary>A named face button of a small gamepad: id is face.south, face.east, face.west or face.north, the label at most 12 characters.</summary>
        public static ControllerPlusInput.CompactButton Button(string id, string label) { return new ControllerPlusInput.CompactButton { id = id, label = label }; }

        /// <summary>The phone's gamepad. `layout` is compact (a stick or `move` "dpad", one to four named `buttons`, and START with `start`), full or classic.
        /// `modes` lists what the player may use, the first one first: "wheel" (with `motion` "steering"), "flight" (`motion` "flight"), "remote" (`motion`
        /// "remote") and "gamepad". Wheel: steering on the left stick's x, gas on the right trigger, brake on the left. Flight: roll and pitch on the left
        /// stick, throttle on the right stick's y or the right trigger. A phone keeps the mode it is in when a view has no `modes`: a game that goes from a gun
        /// or a wheel back to a gamepad sends "gamepad". `completeControls` asks for every control, `labels` for standard, classic or playstation lettering.
        /// `faceLabels` names the four face buttons (capitals, digits, spaces and dashes, up to 8). `captions` prints names beside controls: stick.left, dpad,
        /// shoulder.right, trigger.left, face.south, menu.start and so on. When `phase` changes, the phone lets go of everything the player holds: a menu's
        /// button does not reach the match. `viewId` asks for a ViewResult. `playerColor` ("#25b8a9", or "#" + ColorUtility.ToHtmlStringRGB(color)) lights the
        /// edge around the controller, so everybody sees whose phone is whose: send it with a `playerLabel` that names the player in words.
        /// `parts` picks what lies under each thumb and on top: ("stick", "stick", "lr") is two sticks with L and R. Left and right are stick, dpad, buttons-2,
        /// -4, -6 or -9, none, or two of them such as stick-dpad. On top: lr, lr-triggers or none. Send `completeControls` with it: a phone that does not know
        /// parts then shows the whole gamepad, with the same captions. Players can choose another layout in their phone's menu.
        /// `volumeKeys` lets an Android phone's volume buttons press two buttons too: ("face.south", "face.east") is the bottom and the right face button.
        /// Each is a face button, shoulder.left, shoulder.right, trigger.left, trigger.right, menu.select or menu.start, or null.</summary>
        public static string Gamepad(string title = null, string hint = null, string layout = null, string move = null, IReadOnlyList<ControllerPlusInput.CompactButton> buttons = null, bool start = false,
            IReadOnlyDictionary<string, string> captions = null, (string south, string east, string west, string north)? faceLabels = null, string labels = null, bool completeControls = false,
            IReadOnlyList<string> modes = null, string motion = null, string playerLabel = null, ViewInstruments instruments = null, IReadOnlyList<string> feedback = null, string phase = null, string viewId = null, string playerColor = null,
            (string left, string right, string shoulders)? parts = null, (string up, string down)? volumeKeys = null)
        {
            var view = Common("gamepad", title, hint, modes, captions, labels, playerLabel, instruments, feedback, phase, viewId, playerColor).Raw("volumeKeys", Volume(volumeKeys, VolumeButtons));
            view.Text("layout", One(layout, "layout", "compact", "full", "classic")).Text("move", One(move, "move", "stick", "dpad")).Text("motion", One(motion, "motion", "steering", "flight", "remote")).Flag("start", start).Flag("completeControls", completeControls);
            if (buttons != null)
            {
                if (buttons.Count < 1 || buttons.Count > 4) throw Wrong("buttons", "give one to four");
                var used = new HashSet<string>(); var list = new List<string>();
                foreach (var button in buttons)
                {
                    if (button == null || !Contains(Faces, button.id) || !used.Add(button.id)) throw Wrong("buttons", "each id must be a different one of " + string.Join(", ", Faces));
                    if (button.label == null || button.label.Length > 12) throw Wrong("buttons", "a label has at most 12 characters: " + button.label);
                    list.Add(new Fields().Text("id", button.id).Text("label", button.label).End());
                }
                view.Raw("buttons", List(list));
            }
            if (faceLabels.HasValue)
            {
                var f = faceLabels.Value; string[] names = { f.south, f.east, f.west, f.north }; var faces = new Fields();
                for (int i = 0; i < 4; i++) { if (!FaceLabel(names[i])) throw Wrong("faceLabels", "each is one to eight capitals, digits, spaces or dashes: " + names[i]); faces.Text(Faces[i], names[i]); }
                view.Raw("faceLabels", faces.End());
            }
            if (parts.HasValue)
            {
                var p = parts.Value; if (p.left == null || p.right == null) throw Wrong("parts", "name what is on the left and on the right");
                view.Raw("parts", new Fields().Text("left", One(p.left, "parts", Parts)).Text("right", One(p.right, "parts", Parts)).Text("shoulders", One(p.shoulders, "parts", "none", "lr", "lr-triggers")).End());
            }
            return view.End();
        }

        /// <summary>The phone as a motion Remote: a gun, a racket, a wand, a pointer. `buttons` names its one or two keys (at most 12 characters each); they are
        /// buttons 0 and 1. `hold` is "point" for a phone aimed at the screen like a gun, or "upright". `aimAt` tells the player to point at a spot of the
        /// screen while they line up. `stick` adds a small stick, for the "same" or the "other" hand's thumb. `autoCentre` keeps straight ahead straight ahead
        /// for a racket that rests upright, and `centre` is the prompt for that (at most 48 characters). `hand` is only a suggestion: the player's own choice
        /// wins and comes as the controller-mode event. Without `modes` a player may use the Remote or, from the phone's menu, a gamepad: its South and East
        /// buttons are the same two, its sticks are the stick and the pointer, and `captions` and `labels` are for it. `volumeKeys` as for Gamepad.</summary>
        public static string Remote(IReadOnlyList<string> buttons, string title = null, string hint = null, bool stick = false, string stickHand = null, string hold = null, string hand = null,
            AimSpot? aimAt = null, bool autoCentre = false, string centre = null, IReadOnlyList<string> modes = null, IReadOnlyDictionary<string, string> captions = null, string labels = null,
            string playerLabel = null, ViewInstruments instruments = null, IReadOnlyList<string> feedback = null, string phase = null, string viewId = null, string playerColor = null, (string up, string down)? volumeKeys = null)
        {
            if (buttons == null || buttons.Count < 1 || buttons.Count > 2) throw Wrong("buttons", "a Remote has one or two");
            var view = Common("remote", title, hint, modes ?? RemoteFirst, captions, labels, playerLabel, instruments, feedback, phase, viewId, playerColor).Raw("volumeKeys", Volume(volumeKeys, VolumeButtons)); var list = new List<string>();
            for (int i = 0; i < buttons.Count; i++) list.Add(new Fields().Text("id", Faces[i]).Text("label", Spoken(buttons[i], "buttons", 12)).End());
            view.Raw("buttons", List(list)).Raw("stick", stick ? "true" : "false").Text("stickHand", One(stickHand, "stickHand", "same", "other")).Text("hold", One(hold, "hold", "upright", "point")).Text("hand", One(hand, "hand", "left", "right")).Flag("autoCentre", autoCentre);
            if (aimAt.HasValue)
            {
                AimSpot at = aimAt.Value; if (!(at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1)) throw Wrong("aimAt", "both numbers are 0 to 1");
                view.Raw("aimAt", "[" + Digits(at.x) + "," + Digits(at.y) + "]");
            }
            if (centre != null) view.Raw("centre", new Fields().Text("prompt", Spoken(centre, "centre", 48)).End());
            return view.End();
        }

        /// <summary>A controller of the game's own: screens, keys, paper, a keyboard, a trackpad. Everything lands in PlayerEvent under the names given here.
        /// Keep `id` the same while only words, scores or timers change, so that typing and drawing stay; change it for a new question. `turn` lights the
        /// phone whose turn it is. `accent` and every other colour is #RRGGBB or #RRGGBBAA. `legacy` is a view for apps too old to draw surfaces. `playerColor`
        /// (#RRGGBB) lights the edge around the phone's controller, as in Gamepad: the player's own colour, on every screen of the game. `volumeKeys` names two
        /// of the surface's keys by their `id`: an Android phone's volume buttons press them too.</summary>
        public static string Surface(string id, Part root, (bool you, string name, string color)? turn = null, string accent = null, string legacy = null, IReadOnlyList<string> feedback = null, string viewId = null, string playerColor = null, (string up, string down)? volumeKeys = null)
        {
            if (string.IsNullOrEmpty(id)) throw Wrong("id", "name the surface");
            if (root == null) throw Wrong("root", "give a part");
            if (root.Count > 160) throw Wrong("root", "a surface has at most 160 parts and keys, not " + root.Count);
            if (root.Depth > 6) throw Wrong("root", "rows and columns nest at most 6 deep");
            var surface = new Fields().Raw("v", "1").Text("id", Cut(id, 60, "surface id")).Raw("root", root.Json).Text("accent", Colour(accent, "accent"));
            if (turn.HasValue) surface.Raw("turn", new Fields().Raw("you", turn.Value.you ? "true" : "false").Text("name", Cut(turn.Value.name, 24, "turn name")).Text("color", Colour(turn.Value.color, "turn")).End());
            var view = new Fields().Text("kind", "surface").Text("id", ViewId(viewId)).Raw("surface", surface.End()).Text("playerColor", Own(playerColor)).Raw("feedback", Feedback(feedback)).Raw("volumeKeys", Volume(volumeKeys, root.Ids));
            if (legacy != null) { string problem = Problem(legacy); if (problem != null) throw Wrong("legacy", problem); view.Raw("legacy", legacy); }
            return view.End();
        }

        /// <summary>A piece of a surface.</summary>
        public sealed class Part
        {
            internal readonly string Json; internal readonly int Count, Depth; internal readonly string[] Ids; // of its keys
            internal Part(string json, int count, int depth, string[] ids = null) { Json = json; Count = count; Depth = depth; Ids = ids ?? new string[0]; }
        }
        /// <summary>A key of a surface.</summary>
        public sealed class KeyCap { internal readonly string Json, Id; internal KeyCap(string json, string id) { Json = json; Id = id; } }

        // Every part can have an `id` for PatchSurface (at most 40 characters), and either a fixed `size` along its row or column (8 to 2000, a screen is 450 tall)
        // or a `weight`: its share of the room that is left (0 to 50, 1 without it).

        /// <summary>Parts side by side: 1 to 12.</summary>
        public static Part Row(params Part[] children) { return Group("row", children, null, null, null, null); }
        public static Part Row(IReadOnlyList<Part> children, double? gap = null, string id = null, double? weight = null, double? size = null) { return Group("row", children, gap, id, weight, size); }
        /// <summary>Parts under each other: 1 to 12.</summary>
        public static Part Column(params Part[] children) { return Group("column", children, null, null, null, null); }
        public static Part Column(IReadOnlyList<Part> children, double? gap = null, string id = null, double? weight = null, double? size = null) { return Group("column", children, gap, id, weight, size); }
        private static Part Group(string type, IReadOnlyList<Part> children, double? gap, string id, double? weight, double? size)
        {
            if (children == null || children.Count < 1 || children.Count > 12) throw Wrong(type, "give 1 to 12 parts");
            int count = 1, depth = 0; List<string> list = new List<string>(), ids = new List<string>();
            foreach (Part child in children) { if (child == null) throw Wrong(type, "a part is missing"); count += child.Count; depth = Math.Max(depth, child.Depth + 1); list.Add(child.Json); ids.AddRange(child.Ids); }
            return new Part(Base(type, id, weight, size).Number("gap", gap).Raw("children", List(list)).End(), count, depth, ids.ToArray());
        }
        /// <summary>Empty room.</summary>
        public static Part Spacer(double? size = null, double? weight = null, string id = null) { return new Part(Base("spacer", id, weight, size).End(), 1, 0); }

        /// <summary>The controller's screen. `timer` counts down on the phone from `left` seconds of `total`. `tips` take turns. `flash` shows once for each new id.
        /// `entry` shows what the keyboard is typing. `secret` covers the screen with `cover` until the player holds it. `pages` draws page dots.
        /// `tone` is normal, good, bad, alert or dim. `quick` adds a round key (id, label, icon, event name, payload) on a phone whose
        /// Player.Supports("surface-quick") is true. The topmost screen also carries the phone's MENU key, so give a surface at least one.</summary>
        public static Part Lcd(string title = null, string text = null, string sub = null, (double left, double total)? timer = null, (string label, double value, double max)? meter = null, IReadOnlyList<string> tips = null,
            (string text, string tone, string id)? flash = null, bool entry = false, bool secret = false, string cover = null, (int index, int count)? pages = null, string tone = null,
            (string id, string label, string icon, string eventName, string payload)? quick = null, string id = null, double? weight = null, double? size = null)
        {
            var part = Base("lcd", id, weight, size).Text("title", Cut(title, 80, "title")).Text("text", Cut(text, 512, "text")).Text("sub", Cut(sub, 256, "sub")).Flag("entry", entry).Flag("secret", secret).Text("cover", Cut(cover, 80, "cover")).Text("tone", One(tone, "tone", Tones));
            if (timer.HasValue) part.Raw("timer", new Fields().Number("left", timer.Value.left).Number("total", timer.Value.total).End());
            if (meter.HasValue) part.Raw("meter", new Fields().Text("label", Cut(meter.Value.label, 24, "meter label")).Number("value", meter.Value.value).Number("max", meter.Value.max).End());
            if (pages.HasValue) part.Raw("pages", new Fields().Number("index", pages.Value.index).Number("count", pages.Value.count).End());
            if (flash.HasValue) part.Raw("flash", new Fields().Text("text", Cut(flash.Value.text, 120, "flash")).Text("tone", One(flash.Value.tone, "flash tone", Tones)).Text("id", Cut(flash.Value.id, 40, "flash id")).End());
            if (tips != null)
            {
                if (tips.Count > 12) throw Wrong("tips", "give at most 12");
                var list = new List<string>(); foreach (string tip in tips) list.Add(ControllerPlusInput.Quote(Cut(tip, 256, "tip") ?? "")); part.Raw("tips", List(list));
            }
            if (quick.HasValue)
            {
                var q = quick.Value; if (string.IsNullOrEmpty(q.id) || q.label == null) throw Wrong("quick", "give an id and a label");
                part.Raw("quick", new Fields().Text("id", Cut(q.id, 40, "quick id")).Text("label", Cut(q.label, 80, "quick label")).Text("icon", Icon(q.icon ?? "")).Text("event", Event(q.eventName ?? "", 48)).Raw("payload", Object(q.payload, "quick")).End());
            }
            return new Part(part.End(), 1, 0);
        }

        /// <summary>A key. It sends `eventName` with `payload` (see Payload), or holds down a gamepad `button` (0 to 15). `toggle` names a group of which one key
        /// is picked; a key with `send` set to that name sends its event with the picked key's `value` (or id) as `target`. `hold` and `doubleTap` are sent
        /// as the payload's `gesture`. `repeat` sends again while held. `badge` is a short live value (12 characters), `badgeTone` alert or good.
        /// `fill` colours a whole screen key. `tool` works the canvas: "color" and "width" with their `value`, "undo", "clear"; `size` is the
        /// dot drawn for a width (1 to 24).</summary>
        public static KeyCap Key(string label = null, string eventName = null, string payload = null, string icon = null, string color = null, string id = null, int? button = null, string toggle = null, string value = null, string send = null,
            bool selected = false, bool disabled = false, bool fill = false, string badge = null, string badgeTone = null, bool hold = false, bool doubleTap = false, bool repeat = false, string tool = null, double? size = null, string image = null)
        {
            if (button.HasValue && (button.Value < 0 || button.Value > 15)) throw Wrong("button", "a key holds button 0 to 15");
            if (payload != null && eventName == null) throw Wrong("payload", "it goes with an eventName");
            if (fill && color == null) throw Wrong("fill", "it needs a color");
            if (send != null && eventName == null) throw Wrong("send", "it needs an eventName");
            if (badge != null && badge.Trim().Length > 12) Warn("Controller+: the badge \"" + badge + "\" is longer than 12 characters and was cut.");
            var key = new Fields().Text("id", Cut(id, 40, "key id")).Text("label", Cut(label, 96, "key label")).Text("icon", icon == null ? null : Icon(icon)).Text("color", Colour(color, "color")).Text("event", eventName == null ? null : Event(eventName, 48)).Raw("payload", Object(payload, "payload"))
                .Number("button", button).Text("toggle", Cut(toggle, 20, "toggle")).Text("send", Cut(send, 20, "send")).Flag("selected", selected).Flag("disabled", disabled).Flag("fill", fill).Flag("repeat", repeat)
                .Text("badge", badge == null ? null : Trimmed(badge.Trim(), 12)).Text("badgeTone", One(badgeTone, "badgeTone", "alert", "good")).Raw("gestures", hold || doubleTap ? "[" + (hold ? "\"hold\"" : "") + (hold && doubleTap ? "," : "") + (doubleTap ? "\"double\"" : "") + "]" : null)
                .Text("tool", One(tool, "tool", Tools)).Number("size", size).Text("image", Picture(image));
            if (tool == "width") { double width; if (!double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out width)) throw Wrong("value", "a width is a number from 1 to 24"); key.Number("value", width); }
            else if (tool == "color") key.Text("value", Colour(value ?? color ?? "", "value"));
            else if (tool == null) key.Text("value", Cut(value, 40, "key value"));
            return new KeyCap(key.End(), id);
        }
        /// <summary>A tray of 1 to 32 keys. `shape` is round, square, tile, screen or paddle; `columns` 1 to 8, or as many as fit.</summary>
        public static Part Keys(params KeyCap[] keys) { return Keys(keys, null); }
        public static Part Keys(IReadOnlyList<KeyCap> keys, string shape = null, int? columns = null, string id = null, double? weight = null, double? size = null)
        {
            if (keys == null || keys.Count < 1 || keys.Count > 32) throw Wrong("keys", "give 1 to 32");
            if (columns.HasValue && (columns.Value < 1 || columns.Value > 8)) throw Wrong("columns", "give 1 to 8");
            // A phone names a key without an id by its place: key-0, key-1.
            List<string> list = new List<string>(), ids = new List<string>(); foreach (KeyCap key in keys) { if (key == null) throw Wrong("keys", "a key is missing"); ids.Add(key.Id ?? "key-" + list.Count); list.Add(key.Json); }
            return new Part(Base("keys", id, weight, size).Text("shape", One(shape, "shape", Shapes)).Number("columns", columns).Raw("keys", List(list)).End(), 1 + keys.Count, 0, ids.ToArray());
        }
        /// <summary>Keys for a canvas: one for each ink, one for each brush width (1 to 24), undo and clear. The first ink and the middle width start picked.</summary>
        public static KeyCap[] DrawingTools(IReadOnlyList<string> colors = null, IReadOnlyList<double> widths = null, bool undo = true, bool clear = true)
        {
            var keys = new List<KeyCap>();
            for (int i = 0; colors != null && i < colors.Count; i++) keys.Add(Key("", id: "ink-" + i, tool: "color", value: colors[i], color: colors[i], toggle: "ink", selected: i == 0));
            for (int i = 0; widths != null && i < widths.Count; i++) keys.Add(Key(id: "width-" + Digits(widths[i]), tool: "width", value: Digits(widths[i]), toggle: "width", selected: i == widths.Count / 2, icon: "dot", size: widths[i]));
            if (undo) keys.Add(Key(id: "undo", tool: "undo", icon: "undo"));
            if (clear) keys.Add(Key(id: "clear", tool: "clear", icon: "clear", color: "#d93a3f"));
            return keys.ToArray();
        }

        /// <summary>Paper to draw on. Pieces of a line come as `eventName` (SurfaceStroke), undo as `undoEvent` or "undo" (SurfaceUndo), clear as `clearEvent` or
        /// "clear". `aspect` is width over height (0.5 to 3). Drawing stops when `ink` has no value left; the game keeps the real count.</summary>
        public static Part Canvas(string eventName = "stroke", double aspect = 1.5, bool enabled = true, string clearEvent = null, string undoEvent = null, (double value, double max)? ink = null, string id = null, double? weight = null, double? size = null)
        {
            var part = Base("canvas", id, weight, size).Text("event", Event(eventName, 32)).Number("aspect", aspect).Text("clearEvent", clearEvent == null ? null : Event(clearEvent, 32)).Text("undoEvent", undoEvent == null ? null : Event(undoEvent, 32));
            if (!enabled) part.Raw("enabled", "false");
            if (ink.HasValue) part.Raw("ink", new Fields().Number("value", ink.Value.value).Number("max", ink.Value.max).End());
            return new Part(part.End(), 1, 0);
        }
        /// <summary>Keys to type with, in the player's own language. Pair it with an Lcd that has `entry`. `charset` is letters, text (with spaces and
        /// punctuation) or digits; `slots` draws that many letter boxes (1 to 24); the text comes as `submitEvent` (SurfaceText). With `liveEvent` every edit
        /// comes at once too (SurfaceTyping), on a phone whose Player.Supports("surface-keyboard-live") is true.</summary>
        public static Part Keyboard(string charset = "letters", int maxLength = 24, int? slots = null, string submitEvent = "submit", string submitLabel = "ENTER", string language = null, bool enabled = true, string liveEvent = null, string id = null, double? weight = null, double? size = null)
        {
            var part = Base("keyboard", id, weight, size).Text("charset", One(charset, "charset", Charsets)).Number("maxLength", maxLength).Number("slots", slots).Text("language", Cut(language, 20, "language"))
                .Raw("submit", new Fields().Text("event", Event(submitEvent, 32)).Text("label", Cut(submitLabel, 10, "submitLabel")).End());
            if (!enabled) part.Raw("enabled", "false");
            if (liveEvent != null) part.Raw("input", new Fields().Text("event", Event(liveEvent, 48)).End());
            return new Part(part.End(), 1, 0);
        }
        /// <summary>A trackpad: moving and scrolling (SurfaceMove), clicks (SurfaceClick) and, with `touchEvent`, how many fingers are down (SurfaceTouch).</summary>
        public static Part Trackpad(string moveEvent = "pointer", string clickEvent = "click", string scrollEvent = "scroll", string touchEvent = null, bool enabled = true, string id = null, double? weight = null, double? size = null)
        {
            var part = Base("trackpad", id, weight, size).Text("event", Event(moveEvent, 32)).Text("clickEvent", Event(clickEvent, 32)).Text("scrollEvent", Event(scrollEvent, 32)).Text("touchEvent", touchEvent == null ? null : Event(touchEvent, 32));
            if (!enabled) part.Raw("enabled", "false");
            return new Part(part.End(), 1, 0);
        }

        /// <summary>A key's payload: Payload(("target", "rock"), ("round", 3)). Values are strings, numbers, true and false, or null.</summary>
        public static string Payload(params (string name, object value)[] fields)
        {
            var json = new Fields();
            foreach (var field in fields)
            {
                object value = field.value; string text = value as string;
                if (string.IsNullOrEmpty(field.name)) throw Wrong("payload", "a field needs a name");
                if (value == null) json.Raw(ControllerPlusInput.Quote(field.name), "null", true);
                else if (text != null) json.Raw(ControllerPlusInput.Quote(field.name), ControllerPlusInput.Quote(text), true);
                else if (value is bool) json.Raw(ControllerPlusInput.Quote(field.name), (bool)value ? "true" : "false", true);
                else if (value is IConvertible && !(value is char || value is DateTime || value is Enum)) json.Raw(ControllerPlusInput.Quote(field.name), Digits(Convert.ToDouble(value, CultureInfo.InvariantCulture)), true);
                else throw Wrong("payload", field.name + " is not a string, a number, true or false");
            }
            return json.End();
        }
        /// <summary>Any name in the plain ASCII that playerLabel and the LCD lines take: accents are dropped, "Ayşe" gives "Ayse". Characters without a plain
        /// form are left out, so the result can be empty.</summary>
        public static string Ascii(string text, int limit)
        {
            // Emoji have no plain form, and half of one, from a name cut by length, would stop Normalize.
            var letters = new StringBuilder(); foreach (char c in text ?? "") if (!char.IsSurrogate(c)) letters.Append(c);
            text = letters.ToString(); try { text = text.Normalize(NormalizationForm.FormD); } catch (Exception) { }
            const string odd = "ıłŁøØđĐðÐßæÆœŒþÞ‘’“”"; string[] plain = { "i", "l", "L", "o", "O", "d", "D", "d", "D", "ss", "ae", "AE", "oe", "OE", "th", "Th", "'", "'", "\"", "\"" };
            var result = new StringBuilder();
            foreach (char c in text)
            {
                int at = c < 127 ? -1 : odd.IndexOf(c);
                if (c >= 32 && c < 127) result.Append(c); else if (at >= 0) result.Append(plain[at]); else if (char.GetUnicodeCategory(c) == UnicodeCategory.DashPunctuation) result.Append('-');
            }
            return Trimmed(result.ToString().Trim(), limit).Trim();
        }

        internal static void Warn(string message) { Debug.LogWarning(message); }
        /// What is wrong with a view, or null.
        internal static string Problem(string view)
        {
            if (string.IsNullOrEmpty(view)) return "it is empty";
            var json = new JsonCursor(view, true); if (json.Peek != '{') return "it is not a JSON object";
            string kind = null; json.Open('{');
            while (json.Next()) if (json.Is("kind") && json.Peek == '"') json.Text(out kind); else json.Skip();
            if (!json.Done) return "it is not valid JSON on one line (no line breaks or tabs between the values)";
            if (string.IsNullOrEmpty(kind)) return "it has no `kind`";
            return Encoding.UTF8.GetByteCount(view) > 14000 ? "it is larger than 14,000 bytes" : null;
        }
        internal static string Unfit(string value)
        {
            if (string.IsNullOrEmpty(value)) return "it is empty";
            var json = new JsonCursor(value, true); if (json.Peek != '{') return "it is not a JSON object";
            json.Open('{'); while (json.Next()) json.Skip();
            return !json.Done ? "it is not valid JSON on one line (no line breaks or tabs between the values)" : Encoding.UTF8.GetByteCount(value) > 14000 ? "it is larger than 14,000 bytes" : null;
        }
        internal static bool IsColor(string color)
        {
            if (color == null || color.Length != 7 && color.Length != 9 || color[0] != '#') return false;
            for (int i = 1; i < color.Length; i++) if (!Uri.IsHexDigit(color[i])) return false;
            return true;
        }

        private sealed class Fields
        {
            private readonly StringBuilder json = new StringBuilder("{");
            internal Fields Raw(string name, string value, bool quoted = false)
            {
                if (value == null) return this;
                if (json.Length > 1) json.Append(',');
                if (quoted) json.Append(name); else json.Append('"').Append(name).Append('"');
                json.Append(':').Append(value); return this;
            }
            internal Fields Text(string name, string value) { return Raw(name, value == null ? null : ControllerPlusInput.Quote(value)); }
            internal Fields Flag(string name, bool value) { return Raw(name, value ? "true" : null); }
            internal Fields Number(string name, double? value) { return Raw(name, value.HasValue ? Digits(value.Value) : null); }
            internal string End() { return json.Append('}').ToString(); }
        }
        private static string List(List<string> items) { return "[" + string.Join(",", items) + "]"; }
        private static string Digits(double value)
        {
            if (double.IsNaN(value) || double.IsInfinity(value)) throw new ArgumentException("Controller+ view: a number is not finite.");
            return value.ToString("R", CultureInfo.InvariantCulture);
        }
        private static string Volume((string up, string down)? keys, string[] names)
        {
            if (!keys.HasValue || keys.Value.up == null && keys.Value.down == null) return null;
            return new Fields().Text("up", One(keys.Value.up, "volumeKeys", names)).Text("down", One(keys.Value.down, "volumeKeys", names)).End();
        }
        private static ArgumentException Wrong(string field, string reason) { return new ArgumentException("Controller+ view, " + field + ": " + reason + "."); }
        private static bool Contains(string[] list, string value) { return value != null && Array.IndexOf(list, value) >= 0; }
        private static string One(string value, string field, params string[] choices) { if (value != null && !Contains(choices, value)) throw Wrong(field, "\"" + value + "\" is not one of " + string.Join(", ", choices)); return value; }
        private static string Trimmed(string text, int limit) { return text.Length <= limit ? text : text.Substring(0, char.IsHighSurrogate(text[limit - 1]) ? limit - 1 : limit); }
        private static string Cut(string text, int limit, string field)
        {
            if (text == null || text.Length <= limit) return text;
            Warn("Controller+: a surface's " + field + " has " + text.Length + " characters and was cut to " + limit + ". Shorten it or split it across parts."); return Trimmed(text, limit);
        }
        // Words a phone reads out: no blanks, no control or invisible formatting characters.
        private static string Spoken(string text, string field, int limit)
        {
            if (string.IsNullOrWhiteSpace(text) || text.Length > limit) throw Wrong(field, "give 1 to " + limit + " characters, not \"" + text + "\"");
            for (int i = 0; i < text.Length; i++) { UnicodeCategory kind = CharUnicodeInfo.GetUnicodeCategory(text, i); if (kind == UnicodeCategory.Control || kind == UnicodeCategory.Format) throw Wrong(field, "it has a character that cannot be seen"); }
            return text;
        }
        private static bool Plain(string text, int limit) { if (text == null || text.Length > limit) return false; foreach (char c in text) if (c < 32 || c > 126) return false; return true; }
        private static bool FaceLabel(string text)
        {
            if (string.IsNullOrEmpty(text) || text.Length > 8 || text[0] == ' ' || text[0] == '-') return false;
            foreach (char c in text) if (!(c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == ' ' || c == '-')) return false;
            return true;
        }
        private static string Own(string color) { if (color != null && (color.Length != 7 || !IsColor(color))) throw Wrong("playerColor", "\"" + color + "\" is not #RRGGBB"); return color; }
        private static string Colour(string color, string field) { if (color != null && !IsColor(color)) throw Wrong(field, "\"" + color + "\" is not #RRGGBB or #RRGGBBAA"); return color; }
        private static string Icon(string icon) { if (!Contains(Icons, icon) && !Contains(LaterIcons, icon)) throw Wrong("icon", "there is no \"" + icon + "\""); return icon; }
        private static string Event(string name, int limit)
        {
            if (!PhonePayload.EventName(name) || name.Length > limit) throw Wrong("event", "\"" + name + "\" is not a name of 1 to " + limit + " small letters, digits, dots, dashes and underscores that starts with a letter");
            if (Contains(Taken, name)) throw Wrong("event", name + " is one of the phone's own events");
            return name;
        }
        private static string Object(string json, string field)
        {
            if (json == null) return null;
            var cursor = new JsonCursor(json, true); if (cursor.Peek != '{' || !cursor.Skip() || !cursor.Done) throw Wrong(field, "it is not a JSON object on one line");
            return json;
        }
        private static string Picture(string image)
        {
            if (image == null) return null;
            int comma = image.IndexOf(','); string head = comma < 0 ? "" : image.Substring(0, comma); bool fine = image.Length <= 90000 && image.Length > comma + 1 && (head == "data:image/png;base64" || head == "data:image/gif;base64" || head == "data:image/jpeg;base64" || head == "data:image/webp;base64");
            for (int i = comma + 1; fine && i < image.Length; i++) { char c = image[i]; fine = c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '+' || c == '/' || c == '='; }
            if (!fine) throw Wrong("image", "give a PNG, GIF, JPEG or WebP as a base64 data URL of at most 90,000 characters"); return image;
        }
        private static string ViewId(string id) { if (id != null && (id.Length < 1 || id.Length > 64)) throw Wrong("viewId", "it has 1 to 64 characters"); return id; }
        private static string Feedback(IReadOnlyList<string> feedback)
        {
            if (feedback == null) return null;
            var list = new List<string>(); foreach (string kind in feedback) list.Add(ControllerPlusInput.Quote(One(kind ?? "", "feedback", "rumble", "sound"))); return List(list);
        }
        private static Fields Base(string type, string id, double? weight, double? size) { return new Fields().Text("type", type).Text("id", Cut(id, 40, "part id")).Number("weight", weight).Number("size", size); }
        private static Fields Common(string kind, string title, string hint, IReadOnlyList<string> modes, IReadOnlyDictionary<string, string> captions, string labels, string playerLabel, ViewInstruments instruments, IReadOnlyList<string> feedback, string phase, string viewId, string playerColor)
        {
            if (playerLabel != null && (playerLabel.Length == 0 || !Plain(playerLabel, 16))) throw Wrong("playerLabel", "1 to 16 printable ASCII characters (see ControllerPlusView.Ascii), not \"" + playerLabel + "\"");
            var view = new Fields().Text("kind", kind).Text("id", ViewId(viewId)).Text("title", title).Text("hint", hint).Text("phase", phase).Text("playerLabel", playerLabel).Text("playerColor", Own(playerColor)).Text("labels", One(labels, "labels", "classic", "standard", "playstation")).Raw("feedback", Feedback(feedback));
            if (captions != null)
            {
                var names = new Fields();
                foreach (var caption in captions) { if (!Contains(CaptionKeys, caption.Key)) throw Wrong("captions", caption.Key + " is not one of " + string.Join(", ", CaptionKeys)); names.Text(caption.Key, caption.Value ?? ""); }
                view.Raw("captions", names.End());
            }
            if (modes != null)
            {
                if (modes.Count < 1 || modes.Count > 4) throw Wrong("modes", "give 1 to 4");
                var used = new HashSet<string>(); var list = new List<string>();
                foreach (string mode in modes) { if (!used.Add(One(mode ?? "", "modes", ControllerMode.Modes))) throw Wrong("modes", mode + " is there twice"); list.Add(ControllerPlusInput.Quote(mode)); }
                view.Raw("modes", List(list));
            }
            return instruments == null ? view : view.Raw("instruments", Readouts(instruments));
        }
        private static string Readouts(ViewInstruments shown)
        {
            var fields = new Fields();
            if (shown.Lcd != null)
            {
                if (shown.Lcd.Count > 3) throw Wrong("instruments", "the LCD has three lines");
                var lines = new List<string>(); foreach (string line in shown.Lcd) { if (!Plain(line, 20)) throw Wrong("instruments", "an LCD line has at most 20 printable ASCII characters (see ControllerPlusView.Ascii), not \"" + line + "\""); lines.Add(ControllerPlusInput.Quote(line)); }
                fields.Raw("lcd", List(lines));
            }
            if (shown.Rpm.HasValue) { if (!(shown.Rpm.Value >= 0 && shown.Rpm.Value <= 1)) throw Wrong("instruments", "rpm is 0 to 1"); fields.Number("rpm", shown.Rpm); }
            if (shown.Shift.HasValue) fields.Raw("shift", shown.Shift.Value ? "true" : "false");
            if (shown.Stall.HasValue) fields.Raw("stall", shown.Stall.Value ? "true" : "false");
            if (shown.Roll.HasValue != shown.Pitch.HasValue) throw Wrong("instruments", "give both roll and pitch");
            if (shown.Roll.HasValue)
            {
                if (!(Math.Abs(shown.Roll.Value) <= 180 && Math.Abs(shown.Pitch.Value) <= 90)) throw Wrong("instruments", "roll is -180 to 180 and pitch -90 to 90");
                fields.Raw("attitude", new Fields().Number("roll", shown.Roll).Number("pitch", shown.Pitch).End());
            }
            return fields.End();
        }
    }

    public sealed partial class ControllerPlusInput
    {
        /// <summary>Show a phone any view as JSON: one from ControllerPlusView, or your own object with a `kind`, on one line and within 14,000 bytes. True means
        /// queued. False means the view is not that (the Console says what is wrong), the host is not ready or the queue is full. It replaces the whole view and any
        /// Instruments patch that was still waiting.</summary>
        public bool SetView(string playerId, string viewJson)
        {
            if (string.IsNullOrEmpty(playerId)) return false;
            string problem = ControllerPlusView.Problem(viewJson);
            if (problem != null) { ControllerPlusView.Warn("Controller+: SetView did not send the view: " + problem + "."); return false; }
            if (!Enqueue("{\"v\":1,\"type\":\"command\",\"command\":\"view\",\"payload\":{\"playerId\":" + Quote(playerId) + ",\"view\":" + viewJson + "}}")) return false;
            readouts.Remove(playerId); return true;
        }
        /// <summary>Tell every phone something all of them may know, as a JSON object. Phones use one part of it by themselves: the strokes of a drawing that several people
        /// work on, {"canvas":[{"points":[[0.1,0.2],[0.3,0.4]],"color":"#22c7b8","width":4}]}. A Canvas nobody has drawn on yet shows them, so give a surface a new id
        /// for every turn; {"canvas":[]} wipes every canvas. Everybody in the room can read this: never put a secret in it. One line, within 14,000 bytes. True means queued.</summary>
        public bool SetState(string stateJson)
        {
            string problem = ControllerPlusView.Unfit(stateJson);
            if (problem != null) { ControllerPlusView.Warn("Controller+: SetState did not send the state: " + problem + "."); return false; }
            return Enqueue("{\"v\":1,\"type\":\"command\",\"command\":\"state\",\"payload\":{\"state\":" + stateJson + "}}");
        }
    }
}

"""Run with unittest; CONTROLLER_PLUS_LIBRARY points at a fresh native build."""
import ctypes as C
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from controller_plus import (Button, ButtonEdges, Commands, Hub, InputEvent, Invitation,
                             NativeLibrary, PlayerEvent, Roster, State, decode_event, MotionEvent, ViewResult)
from controller_plus import _abi as A


def frame(kind, **fields):
    return json.dumps({"v": 1, "type": kind, **fields})


def roster(*players):
    return frame("state", room={"players": [dict(id=key, name=name, connected=online)
                                           for key, name, online in players]})


class NativeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.native = NativeLibrary()

    def test_recovery_restores_the_held_button_without_an_extra_press(self):
        hub = Hub(library=self.native)
        def sample(down, **extra):
            event = decode_event(frame("device-input", playerId="p1", input={
                "axes": [0] * 4, "buttons": [down] + [0] * 15
            }, **extra), library=self.native)
            hub.apply(event)
            return event
        sample(1)
        sample(0)
        restored = sample(1, recovered=True)
        self.assertTrue(restored.recovered)
        self.assertEqual(hub.state("p1").buttons[0], 1)
        self.assertEqual(hub.presses("p1", Button.SOUTH), 1)
        sample(0)
        sample(1)
        self.assertEqual(hub.presses("p1", Button.SOUTH), 1)

    def test_layout_matches_compiled_header(self):
        header = Path(__file__).resolve().parents[2] / "native" / "include"
        structures = {"tr_clock_estimate": A.ClockEstimate, "tr_input_clock": A.InputClock,
                      "tr_motion": A.Motion, "tr_motion_event": A.MotionEvent, "tr_view_result": A.ViewResult,
                      "tr_state": A.State, "tr_packet": A.Packet, "tr_device": A.Device,
                      "tr_hub": A.Hub, "tr_player": A.Player, "tr_roster": A.Roster,
                      "tr_invitation": A.Invitation, "tr_feedback_receipt": A.Receipt,
                      "tr_player_event": A.PlayerEvent, "tr_host_event": A.HostEvent,
                      "tr_button_edges": A.Edges, "tr_feedback": A.Feedback}
        checks = []
        for name, structure in structures.items():
            checks.append(f'printf("{name} %zu\\n", sizeof({name}));')
            for member, *_ in structure._fields_:
                checks.append(f'printf("{name}.{member} %zu\\n", offsetof({name}, {member}));')
        source = '#include "controller_plus.h"\n#include <stdio.h>\nint main(void){' + "".join(checks) + 'return 0;}\n'
        with tempfile.TemporaryDirectory(prefix="python-abi-") as folder:
            code, executable = Path(folder) / "sizes.c", Path(folder) / "sizes"
            code.write_text(source)
            subprocess.run(["cc", "-I", str(header), str(code), "-o", str(executable)], check=True, capture_output=True)
            actual = dict(line.split() for line in subprocess.check_output([str(executable)], text=True).splitlines())
        for name, structure in structures.items():
            self.assertEqual(C.sizeof(structure), int(actual[name]), name)
            for member, *_ in structure._fields_:
                self.assertEqual(getattr(structure, member).offset, int(actual[f"{name}.{member}"]), f"{name}.{member}")

    def test_event_decode_and_rejection(self):
        event = decode_event(frame("device-input", playerId="p1", input={"axes": [0.5, 0, 0, 0],
                             "buttons": [1] + [0] * 15}), library=self.native)
        self.assertIsInstance(event, InputEvent)
        self.assertEqual(event.state.axes[0], 0.5)
        self.assertEqual(event.state.buttons[0], 1)
        self.assertIsNone(self.native.decode_event(frame("welcome", role="host")))
        for raw in ('{}', '{"v":2,"type":"welcome"}', frame("device-input", playerId="p1", input={}), " " * 262145):
            with self.subTest(raw=raw[:70]), self.assertRaises(ValueError):
                self.native.decode_event(raw)
        with self.assertRaises(UnicodeDecodeError):
            self.native.decode_event(b'{"v":1,"type":"player-event","playerId":"p1","event":"guess","payload":{"text":"\xff"}}')
        left = self.native.decode_event(frame("device-left", playerId="p1"))
        self.assertEqual((left.kind, left.state), ("device-left", State()))

    def test_payload_is_owned_and_feedback_receipts(self):
        raw = frame("player-event", playerId="p1", event="guess", payload={"text": "İzmir 🎮", "nested": {"x": [1, 2]}})
        event = self.native.decode_event(raw)
        self.assertIsInstance(event, PlayerEvent)
        del raw
        for _ in range(100):
            self.native.decode_event(frame("player-event", playerId="p2", event="vote", payload={"other": "x" * 300}))
        self.assertEqual(event.payload, {"text": "İzmir 🎮", "nested": {"x": [1, 2]}})
        for status in ("played", "fallback", "unavailable", "rate_limited"):
            receipt = self.native.decode_event(frame("player-event", playerId="p1", event="feedback-result",
                                                    payload={"id": "hit-1", "status": status}))
            self.assertEqual(receipt.receipt.status, status)
            self.assertEqual(receipt.kind, "feedback-result")
        invalid = self.native.decode_event(frame("player-event", playerId="p1", event="feedback-result", payload={"status": "bad"}))
        self.assertIsNone(invalid.receipt)
        self.assertEqual(invalid.kind, "player-event")

    def test_invitations(self):
        event = self.native.decode_event(frame("join-token", token="placeholder", joinURL="http://example.test/join#v=1"))
        self.assertIsInstance(event, Invitation)
        self.assertEqual(event.join_url, "http://example.test/join#v=1")
        self.assertEqual(self.native.decode_event(frame("join-token", token="placeholder")).join_url, "")

    def test_hub_detached_states_movement_and_stale_release(self):
        hub = Hub(library=self.native, timeout=1)
        hub.update("p1", State(axes=(1, 1, 0, 0)), at=10)
        previous = hub.state("p1", at=10)
        x, y = self.native.movement(previous)
        self.assertAlmostEqual(x, 2 ** -0.5, places=6)
        self.assertAlmostEqual(y, x)
        self.assertEqual(hub.state("p1", at=11.1), State())
        self.assertEqual(previous.axes, (1, 1, 0, 0))
        hub.apply(InputEvent("input", "p1", State(buttons=(1,) + (0,) * 15)))
        hub.apply(InputEvent("device-left", "p1", State()))
        self.assertEqual(hub.state("p1"), State())
        self.assertEqual(hub.presses("p1", Button.SOUTH), 0)

    def test_short_taps_and_timeouts(self):
        edges = ButtonEdges(library=self.native)
        down = State(buttons=(1,) + (0,) * 15)
        for _ in range(3):
            edges.update(down)
            edges.update(down)  # Held refresh is not a second press.
            edges.update(State())
        self.assertEqual(edges.take(Button.SOUTH), 3)
        self.assertEqual(edges.take(Button.SOUTH), 0)
        hub = Hub(library=self.native)
        hub.update("p1", down, at=10)
        hub.state("p1", at=12)  # A stale release must also release the edge mask.
        hub.update("p1", down, at=13)
        self.assertEqual(hub.presses("p1", Button.SOUTH), 2)
        hub.neutralize()
        self.assertEqual(hub.presses("p1", Button.SOUTH), 0)

    def test_capacity_and_forget(self):
        hub = Hub(library=self.native)
        for i in range(32):
            hub.update(f"p{i}", State())
        with self.assertRaises(ValueError):
            hub.update("full", State())
        hub.disconnect("p0")
        hub.update("replacement", State())
        hub.forget("p1")
        hub.update("next", State())
        hub.disconnect_all()
        for i in range(70):
            hub.update(f"history{i}", State())
            hub.disconnect(f"history{i}")

    def test_roster_lifecycle_and_empty_snapshot(self):
        seats = Roster(library=self.native)
        self.assertIsNone(seats.apply(frame("welcome", role="host")))
        self.assertEqual([e.kind for e in seats.apply(roster(("p1", "Ada 🎮", True)))], ["join"])
        detached = seats.find("p1")
        self.assertEqual([e.kind for e in seats.apply(roster(("p1", "Ada", False)))], ["leave"])
        self.assertTrue(seats.find("p1").reserved)
        self.assertTrue(detached.connected)
        self.assertEqual([e.kind for e in seats.apply(roster(("p1", "Ada", True)))], ["resumed"])
        self.assertEqual([e.kind for e in seats.apply(roster())], ["leave", "removed"])
        self.assertEqual(seats.players, {})
        seats.apply(roster(("p2", "Bob", True)))
        self.assertEqual([e.kind for e in seats.disconnect()], ["leave"])
        self.assertEqual([e.kind for e in seats.apply(roster(("p2", "Bob", True)))], ["resumed"])
        with self.assertRaises(ValueError):
            seats.apply(roster(*[(f"p{i}", "Player", True) for i in range(33)]))
        self.assertEqual(list(seats.players), ["p2"])

    def test_command_builders(self):
        commands = Commands(library=self.native)
        view = {"kind": "gamepad", "title": 'A "quote" 🎮'}
        self.assertEqual(json.loads(commands.view("p1", view))["payload"]["view"], view)
        self.assertEqual(json.loads(commands.state({"public": [1, 2]}))["payload"]["state"], {"public": [1, 2]})
        self.assertEqual(json.loads(commands.remove("p1"))["payload"], {"playerId": "p1"})
        self.assertEqual(json.loads(commands.cue("p1", "game.hit", request_id="hit-1"))["payload"]["id"], "hit-1")
        self.assertEqual(json.loads(commands.rumble("p1", low=.5, high=.2, duration_ms=120))["payload"]["durationMs"], 120)
        self.assertEqual(json.loads(commands.stop("p1", channel="sound"))["payload"]["channel"], "sound")
        patch = {"lcd": ["LAP 2/3"], "shift": None, "rpm": .8, "attitude": {"roll": 30, "pitch": -5}}
        self.assertEqual(json.loads(commands.instruments("p1", patch))["payload"]["patch"], patch)
        for ring in ({"charge": {"face.south": .65}}, {"charge": None}):
            self.assertEqual(json.loads(commands.instruments("p1", ring))["payload"]["patch"], ring)

    def test_bad_arguments_never_reach_unsafe_ffi(self):
        commands = Commands(library=self.native)
        cases = [lambda: State(axes=(float("nan"), 0, 0, 0)), lambda: State(buttons=(0,)),
                 lambda: commands.remove("p\0ignored"), lambda: commands.remove("x" * 64),
                 lambda: commands.rumble("p1", low=1, high=1, duration_ms=2**40),
                 lambda: commands.cue("p1", "bad cue"), lambda: commands.cue("p1", "game.hit", volume=float("inf")),
                 lambda: commands.view("p1", {"kind": "gamepad", "text": "x" * 17000}),
                 lambda: commands.view("p1", {"kind": "gamepad", "x": float("nan")}),
                 lambda: commands.instruments("p1", {"unknown": True}),
                 lambda: commands.instruments("p1", {"lcd": ["x" * 21]}),
                 lambda: commands.instruments("p1", {"attitude": {"roll": 181, "pitch": 0}}),
                 lambda: commands.instruments("p1", {"charge": {"trigger.left": .5}}),
                 lambda: Hub(library=self.native).state("p1", at=float("nan")),
                 lambda: ButtonEdges(library=self.native).take(16)]
        for operation in cases:
            with self.subTest(operation=operation), self.assertRaises(ValueError):
                operation()

    def test_new_events_timing_and_patch_validation(self):
        for tilt in ("on", "off", "needs-permission", "denied", "unavailable"):
            event = self.native.decode_event(frame("status", playerId="p1", motion=dict(tilt=tilt, receiving=False)))
            self.assertIsInstance(event, MotionEvent)
            self.assertEqual((event.motion.tilt, event.motion.receiving), (tilt, False))
        for status in ("shown", "fallback", "unsupported"):
            event = self.native.decode_event(frame("view-result", playerId="p1", id="round-1", status=status))
            self.assertIsInstance(event, ViewResult)
            self.assertEqual(event.status, status)
        with self.assertRaises(ValueError):
            self.native.decode_event(frame("view-result", playerId="p1", id="x" * 65, status="shown"))
        hub = Hub(library=self.native)
        for seq, stamp, arrival in ((1, 100, 1), (2, 110, 1.015), (2, 110, 1.020)):
            event = self.native.decode_event(frame("device-input", playerId="p1", at=stamp, seq=seq,
                                                   input=dict(axes=[0]*4, buttons=[0]*16)))
            self.assertEqual(event.source_time, stamp)
            hub.apply(event, at=arrival)
        estimate = hub.clock("p1")
        self.assertEqual((estimate.samples, estimate.offset_ms, round(estimate.jitter_ms)), (2, 900, 5))
        self.assertEqual(hub.input_time("p1"), 1020)
        hub.disconnect_all()
        self.assertIsNone(hub.clock("p1"))
        commands = Commands(library=self.native)
        patch = dict(surface="round", parts={"score": {"title": None, "text": "Perfect"}},
                     keys={"hit": {"badge": "100", "selected": True, "disabled": False, "badgeTone": "good", "color": "#22aa55"}})
        self.assertEqual(json.loads(commands.patch_surface("p1", patch))["payload"]["patch"], patch)
        self.assertIn("layout", commands.view("p1", dict(kind="gamepad", id="round", layout="compact", move="dpad",
                                                       buttons=[dict(id="face.south", label="Jump")], captions={"stick.left": "Move"}, start=True)))
        for patch in ({}, {"surface": "round", "keys": {"hit": {"event": "bad"}}},
                      {"surface": "round", "parts": {str(i): {} for i in range(161)}},
                      {"surface": "round", "keys": {"hit": {"label": "🎮" * 49}}},
                      {"surface": "round", "keys": {"hit": {"disabled": 1}}}):
            with self.subTest(patch=str(patch)[:50]), self.assertRaises(ValueError):
                commands.patch_surface("p1", patch)
        # JavaScript limits count UTF-16 units, not UTF-8 bytes.
        commands.patch_surface("p1", {"surface": "round", "keys": {"hit": {"label": "🎮" * 48}}})
        commands.view("p1", dict(kind="waiting", id="🎮" * 32))
        with self.assertRaises(ValueError):
            commands.view("p1", dict(kind="waiting", id="🎮" * 33))

    def test_surface_display_limits_and_nested_validation(self):
        commands = Commands(library=self.native)
        fields = (("title", 80), ("text", 512), ("sub", 256), ("label", 96),
                  ("meter.label", 24), ("flash.text", 120), ("flash.id", 40), ("badge", 12))

        def patch_for(field, value):
            if "." in field:
                outer, inner = field.split(".")
                return dict(surface="round", parts={"score": {outer: {inner: value}}})
            group, target = ("keys", "hit") if field in ("label", "badge") else ("parts", "score")
            return {"surface": "round", group: {target: {field: value}}}

        for field, maximum in fields:
            for symbol, units in (("x", 1), ("界", 1), ("🎮", 2)):
                text = symbol * (maximum // units)
                with self.subTest(field=field, symbol=symbol):
                    patch = patch_for(field, text)
                    self.assertEqual(json.loads(commands.patch_surface("p1", patch))["payload"]["patch"], patch)
                    with self.assertRaises(ValueError):
                        commands.patch_surface("p1", patch_for(field, text + "x"))
        for fields in ({"meter": {}, "flash": {}}, {"meter": {"max": 1e9, "value": 0}},
                       {"meter": {"value": 1e9}}, {"sub": None, "meter": None, "flash": None},
                       *({"flash": {"tone": tone, "id": ""}} for tone in ("normal", "good", "bad", "alert", "dim"))):
            patch = dict(surface="round", parts={"score": fields})
            self.assertEqual(json.loads(commands.patch_surface("p1", patch))["payload"]["patch"], patch)
        for fields in ({"meter": []}, {"flash": "bad"}, {"meter": {"value": -1}},
                       {"meter": {"value": 1000000001}}, {"meter": {"value": True}},
                       {"meter": {"max": 0}}, {"meter": {"max": float("inf")}},
                       {"meter": {"label": None}}, {"meter": {"extra": None}},
                       {"flash": {"tone": "unknown"}}, {"flash": {"text": None}},
                       {"flash": {"id": 1}}, {"flash": {"extra": None}}, {"timer": None}):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                commands.patch_surface("p1", dict(surface="round", parts={"score": fields}))
        lcd = dict(type="lcd", title="t"*80, text="q"*512, sub="s"*256, tips=["i"*256],
                   meter=dict(label="m"*24, value=0, max=1), flash=dict(text="f"*120), secret=True, cover="c"*80)
        view = dict(kind="surface", surface=dict(v=1, id="round", root=lcd))
        self.assertEqual(json.loads(commands.view("p1", view))["payload"]["view"], view)

    def test_library_path_and_missing_library(self):
        path = Path(os.environ["CONTROLLER_PLUS_LIBRARY"])
        NativeLibrary(path)
        NativeLibrary(path.parent)
        with self.assertRaisesRegex(OSError, "CONTROLLER_PLUS_BUILD_SHARED=ON"):
            NativeLibrary(path.parent / "missing-library")


if __name__ == "__main__":
    unittest.main()

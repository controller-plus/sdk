"""Real Node host and JSON phones, without Chrome or pygame."""
import json
import os
from pathlib import Path
import queue
import selectors
import signal
import subprocess
import time
import unittest
from urllib.parse import parse_qs, urlsplit

import websocket
from controller_plus import Button, HostConnection, HostEvent, Lifecycle, State, InputEvent, MotionEvent, ViewResult
from controller_plus.host import MAX_WAITING, _Message


class TransportTests(unittest.TestCase):
    def setUp(self):
        self.start_host()
        self.addCleanup(self.stop_host)
        self.events = []

    def start_host(self, *, legacy=False):
        source = Path(__file__).with_name("host.mjs")
        port = os.environ.get("CONTROLLER_PLUS_PYTHON_TEST_PORT", "49632")
        self.host = subprocess.Popen(["node", str(source)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     text=True, env={**os.environ, "CONTROLLER_PLUS_PYTHON_TEST_PORT": port,
                                                     "CONTROLLER_PLUS_TEST_FEATURES": "none" if legacy else "all"})
        with selectors.DefaultSelector() as selector:
            selector.register(self.host.stdout, selectors.EVENT_READ)
            self.assertTrue(selector.select(timeout=10), "host startup")
            self.credentials = json.loads(self.host.stdout.readline())

    def stop_host(self):
        if not self.host.stdin.closed:
            self.host.stdin.close()
        try:
            self.host.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.host.kill()
            self.host.wait()
        self.host.stdout.close()

    def connect(self, **options):
        room = HostConnection(self.credentials, **options)
        self.addCleanup(room.close)
        self.until(room, lambda: room.ready)
        return room

    def until(self, room, check, seconds=5):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            self.events.extend(room.poll())
            value = check()
            if value:
                return value
            time.sleep(.01)
        self.fail("Timed out waiting for host observation")

    def phone(self, resume=None, features=()):
        token = parse_qs(urlsplit(self.credentials["joinURL"]).fragment)["token"][0]
        phone = websocket.create_connection(self.credentials["endpoint"], timeout=2, http_no_proxy=["127.0.0.1"])
        self.addCleanup(phone.close)
        phone.send(json.dumps(dict(v=1, type="hello", role="player", room=self.credentials["room"], token=token,
                                   name="Ada", features=list(features), **({"resume": resume} if resume else {}))))
        while True:
            frame = json.loads(phone.recv())
            if frame["type"] == "welcome":
                return phone, frame

    @staticmethod
    def input(phone, seq, down):
        phone.send(json.dumps(dict(v=1, type="input", seq=seq, axes=[.5 if down else 0, 0, 0, 0],
                                   buttons=[1 if down else 0] + [0] * 15)))

    def test_empty_readiness_and_error_delivery(self):
        room = self.connect()
        self.assertEqual(room.players, {})
        self.assertTrue(any(isinstance(e, HostEvent) and e.kind == "ready" for e in self.events))
        bad = HostConnection({**self.credentials, "hostToken": "invalid-placeholder"}, reconnect=False)
        self.addCleanup(bad.close)
        errors = []
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and not errors:
            errors.extend(e for e in bad.poll() if isinstance(e, HostEvent) and e.kind == "error")
            time.sleep(.01)
        self.assertEqual(errors[0].data["code"], "unauthorized")
        self.assertFalse(bad.ready)

    def test_short_taps_leave_resume_remove_and_invitation(self):
        room = self.connect()
        phone, seat = self.phone()
        key = seat["playerId"]
        self.until(room, lambda: key in room.players)
        self.input(phone, 1, True)
        self.input(phone, 2, False)
        time.sleep(.08)  # Both samples arrive before the next game poll.
        room.poll()
        self.assertEqual(room.state(key), State())
        self.assertEqual(room.presses(key, Button.SOUTH), 1)
        self.assertEqual(room.presses(key, Button.SOUTH), 0)
        self.input(phone, 3, True)
        self.until(room, lambda: room.state(key).buttons[0] == 1)
        phone.close()
        self.until(room, lambda: not room.players[key].connected)
        self.assertEqual(room.state(key), State())
        self.assertEqual(room.presses(key, Button.SOUTH), 0)
        resumed, new_seat = self.phone(seat["resume"])
        self.assertEqual(new_seat["playerId"], key)
        self.until(room, lambda: room.players[key].connected)
        self.assertTrue(any(isinstance(e, Lifecycle) and e.kind == "resumed" for e in self.events))
        self.assertTrue(room.remove(key))
        previous_url = room.join_url
        self.until(room, lambda: key not in room.players and room.join_url != previous_url)
        self.assertEqual([e.kind for e in self.events if isinstance(e, Lifecycle)][-2:], ["leave", "removed"])
        self.assertNotIn(key, room.hub._edges)

    def test_a_level_load_keeps_every_phone(self):
        room = self.connect()
        phones = [self.phone() for _ in range(4)]
        keys = [seat["playerId"] for _, seat in phones]
        self.until(room, lambda: all(key in room.players and room.players[key].connected for key in keys))
        self.events.clear()
        # The game reads nothing while four players move their sticks. Each taps once early in the load.
        for seq in range(1, 201):
            for phone, _ in phones:
                phone.send(json.dumps(dict(v=1, type="input", seq=seq, axes=[seq / 200, 0, 0, 0], buttons=[int(seq == 2)] + [0] * 15)))
            time.sleep(.008)
        self.input(phones[0][0], 201, True)
        time.sleep(.2)
        self.assertGreater(room._queue.qsize(), 512)
        self.until(room, lambda: room.state(keys[0]).buttons[0] == 1)
        self.assertEqual([e for e in self.events if isinstance(e, (HostEvent, Lifecycle)) and e.kind in ("leave", "resumed", "disconnected", "error")], [])
        self.assertTrue(all(room.players[key].connected for key in keys))
        self.assertEqual([room.presses(key, Button.SOUTH) for key in keys], [1, 0, 0, 0])

    def test_waiting_messages_are_limited_by_size(self):
        room = self.connect()
        frame = _Message(-1, time.monotonic(), "frame", "x" * 262144)
        with self.assertRaises(queue.Full):
            for _ in range(MAX_WAITING // len(frame.raw) + 1):
                room._put(frame)
        room.poll()
        self.assertLess(room._waiting, len(frame.raw))

    def test_host_loss_reconnect_and_initial_input_replay(self):
        phone, seat = self.phone()
        self.input(phone, 1, True)
        room = self.connect(retry_delay=.15)
        key = seat["playerId"]
        self.until(room, lambda: room.state(key).buttons[0] == 1)
        self.assertEqual(room.presses(key, Button.SOUTH), 1)
        # Close the game-host transport only; phones remain seated on Node.
        room._socket.shutdown()
        self.until(room, lambda: any(e.kind == "disconnected" for e in self.events))
        self.assertEqual(room.state(key), State())
        self.assertEqual(room.presses(key, Button.SOUTH), 0)
        self.until(room, lambda: room.ready)
        self.until(room, lambda: room.state(key).buttons[0] == 1)
        self.assertTrue(any(isinstance(e, Lifecycle) and e.kind == "resumed" for e in self.events))
        room.close()
        self.assertFalse(room.ready)
        self.assertFalse(room._thread.is_alive())
        self.assertFalse(room.publish({"offline": True}))

    def test_negotiated_events_surface_patch_and_motion_replay(self):
        phone, seat = self.phone(features=("input-time", "surface-patch", "motion-state", "view-result"))
        key = seat["playerId"]
        phone.send(json.dumps(dict(v=1, type="status", motion=dict(tilt="on", receiving=True))))
        time.sleep(.05)  # Report is saved before the host connection's initial replay.
        room = self.connect()
        self.until(room, lambda: room.players[key].motion is not None)
        self.assertEqual(room.players[key].motion.tilt, "on")
        self.assertTrue(any(isinstance(e, MotionEvent) for e in self.events))
        self.assertEqual(len(room.features), 4)
        phone.send(json.dumps(dict(v=1, type="input", at=123, seq=1, axes=[0]*4, buttons=[1]+[0]*15)))
        self.until(room, lambda: room.state(key).buttons[0] == 1)
        sample = next(e for e in reversed(self.events) if isinstance(e, InputEvent) and e.state.buttons[0])
        self.assertIsNotNone(sample.time)
        self.assertLessEqual(sample.time, time.monotonic()*1000)
        self.assertAlmostEqual(sample.time, time.monotonic()*1000, delta=100)
        view = dict(kind="surface", id="receipt-1", surface=dict(v=1, id="round", root=dict(type="column", children=[
            dict(type="lcd", id="score", title="t"*80, text="q"*512, sub="s"*256, tips=["i"*256],
                 secret=True, cover="c"*80), dict(type="keys", keys=[dict(id="hit", label="a"*96, button=0)])])))
        self.assertTrue(room.set_view(key, view))
        patch = dict(surface="round", parts={"score": {"title": "t"*80, "text": "q"*512, "sub": "s"*256,
                     "meter": {"label": "m"*24, "value": 0, "max": 1e9},
                     "flash": {"text": "f"*120, "tone": "bad", "id": "i"*40}}},
                     keys={"hit": {"label": "a"*96, "badge": "100"}})
        self.assertTrue(room.patch_surface(key, patch))
        seen = []
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            item = json.loads(phone.recv()); seen.append(item)
            if item["type"] == "surface-patch":
                self.assertEqual(item["patch"], patch)
                break
        else:
            self.fail("No negotiated surface patch")
        self.assertEqual(next(item["view"] for item in seen if item["type"] == "view" and item["view"].get("id") == "receipt-1"), view)
        for fields in ({"meter": {"value": 7}, "flash": {"text": "Partial"}},
                       {"sub": None, "meter": None, "flash": None}):
            update = dict(surface="round", parts={"score": fields})
            self.assertTrue(room.patch_surface(key, update))
            while True:
                item = json.loads(phone.recv())
                if item["type"] == "surface-patch":
                    self.assertEqual(item["patch"], update)
                    break
        self.assertEqual(room.state(key).buttons[0], 1)
        phone.send(json.dumps(dict(v=1, type="view-result", id="receipt-1", status="shown")))
        self.until(room, lambda: any(isinstance(e, ViewResult) for e in self.events))
        phone.close()
        self.until(room, lambda: not room.players[key].connected)
        resumed, new_seat = self.phone(seat["resume"], features=("surface-patch",))
        self.assertEqual(new_seat["playerId"], key)
        while True:
            item = json.loads(resumed.recv())
            if item["type"] == "view":
                display = item["view"]["surface"]["root"]["children"][0]
                self.assertEqual(display["text"], "q"*512)
                for field in ("sub", "meter", "flash"):
                    self.assertNotIn(field, display)
                break
        self.until(room, lambda: room.players[key].connected)
        room._socket.shutdown()
        self.until(room, lambda: not room.ready)
        self.assertIsNone(room.clock(key))
        self.assertIsNone(room.players[key].motion)

    def test_older_host_uses_arrival_and_full_views(self):
        self.stop_host()
        self.start_host(legacy=True)
        room = self.connect()
        phone, seat = self.phone(features=("input-time", "surface-patch", "motion-state", "view-result"))
        key = seat["playerId"]
        self.until(room, lambda: key in room.players)
        self.assertEqual(room.features, frozenset())
        self.input(phone, 1, True)
        self.until(room, lambda: room.state(key).buttons[0] == 1)
        self.assertIsNone(room.clock(key))
        self.assertIsNone(room.players[key].motion)
        self.assertFalse(room.patch_surface(key, {"surface": "round"}))
        self.assertTrue(room.set_view(key, {"kind": "gamepad", "title": "Current view"}))
        sample = next(e for e in reversed(self.events) if isinstance(e, InputEvent) and e.state.buttons[0])
        self.assertIsNotNone(sample.time)
        self.assertEqual(sample.time_kind, "none")

    @unittest.skipUnless(hasattr(signal, "SIGSTOP"), "requires a pausable local host process")
    def test_silent_host_times_out(self):
        room = self.connect(reconnect=False)
        self.host.send_signal(signal.SIGSTOP)
        try:
            self.until(room, lambda: any(isinstance(e, HostEvent) and e.kind == "disconnected" for e in self.events), seconds=11)
            self.assertFalse(room.ready)
            self.assertTrue(any(isinstance(e, HostEvent) and e.kind == "error" and
                                e.data.get("message") == "Host stopped answering pings" for e in self.events))
        finally:
            self.host.send_signal(signal.SIGCONT)


if __name__ == "__main__":
    unittest.main()

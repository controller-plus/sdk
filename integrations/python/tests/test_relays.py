"""create_relay_room without a relay: real HTTP servers of different speed stand in for Controller+'s relays."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
import time
import unittest
from unittest import mock

from controller_plus import RelayRoomError, create_relay_room, relays


class Relay:
    """One relay: answers health checks after `delay` seconds and opens rooms unless it is told not to."""

    def __init__(self, delay=0.0, rooms=201, health=200):
        self.delay, self.rooms, self.health, self.directory = delay, rooms, health, None
        self.seen = []
        relay = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"  # keeps the connection, as the real relays do

            def answer(self, status, value):
                body = json.dumps(value).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                relay.seen.append(self.path)
                if self.path == "/api/relays":
                    return self.answer(200 if relay.directory else 404, relay.directory)
                time.sleep(relay.delay)
                self.answer(relay.health, {"ok": True})

            def do_POST(self):
                self.rfile.read(int(self.headers["Content-Length"]))
                relay.seen.append(self.path)
                if relay.rooms != 201:
                    return self.answer(relay.rooms, {"error": "room_limit" if relay.rooms < 500 else "relay_error"})
                port = self.server.server_address[1]
                self.answer(201, {"endpoint": f"ws://127.0.0.1:{port}/relay/ws", "room": "ROOM", "hostToken": "test-token",
                                  "joinURL": relay.origin, "joinCode": "ABC234", "qrSVG": "<svg/>", "expires": "2026-12-24T21:43:19.332Z"})

            def log_message(self, *_):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.origin = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    def count(self, path):
        return self.seen.count(path)


class NearestRelayTests(unittest.TestCase):
    def relays(self, *made, default=0, entries=None):
        for relay in made:
            self.addCleanup(relay.close)
        made[0].directory = {"v": 1, "default": f"r{default}", "maxAgeSeconds": 21600, "relays": entries if entries is not None else
                             [{"id": f"r{i}", "region": "eu", "origin": relay.origin} for i, relay in enumerate(made)]}
        relays._order.clear()
        self.addCleanup(relays._order.clear)
        for patch in (mock.patch.object(relays, "DIRECTORY", made[0].origin + "/api/relays"),
                      mock.patch.object(relays, "BUILT_IN", made[0].origin),
                      mock.patch("urllib.request.getproxies", return_value={})):
            patch.start()
            self.addCleanup(patch.stop)
        return made

    def opened(self, **options):
        return create_relay_room("my-game", "My Game", **options).credentials.join_url

    def test_the_fastest_relay_gets_the_room_and_later_rooms_go_there_at_once(self):
        far, near, middle = self.relays(Relay(.12), Relay(.01), Relay(.06))
        started = time.monotonic()
        self.assertEqual(self.opened(), near.origin)
        self.assertLess(time.monotonic() - started, 1.5, "the far relays are not waited for")
        checks = near.count("/relay/health")
        self.assertEqual(self.opened(), near.origin)
        self.assertEqual([near.count("/relay/health"), far.count("/api/relays")], [checks, 1], "measured once per program")

    def test_a_near_tie_goes_to_the_default_relay(self):
        with mock.patch.object(relays, "TIE_SECONDS", .05):
            for default in (0, 1):
                made = self.relays(Relay(.02), Relay(.03), default=default)
                self.assertEqual(self.opened(), made[default].origin)

    def test_a_relay_that_does_not_answer_or_refuses_health_checks_is_left_out(self):
        gone = Relay()
        gone.close()
        far, sick = self.relays(Relay(.05), Relay(health=503), entries=[])
        far.directory["relays"] = [{"id": f"r{i}", "region": "eu", "origin": r.origin} for i, r in enumerate((far, sick, gone))]
        self.assertEqual(self.opened(), far.origin)

    def test_the_next_relay_takes_the_room_when_the_nearest_is_down_but_a_refusal_is_final(self):
        for delay in (.05, .4):  # the other one answered too, or had not answered yet
            far, near = self.relays(Relay(delay), Relay(rooms=503))
            self.assertEqual(self.opened(), far.origin)
            self.assertEqual(self.opened(), far.origin)
            self.assertEqual(near.count("/relay/api/rooms"), 1, "not asked again")
        far, near = self.relays(Relay(.08), Relay(rooms=429))
        with self.assertRaises(RelayRoomError) as refused:
            self.opened()
        self.assertEqual([refused.exception.code, far.count("/relay/api/rooms")], ["room_limit", 0])

    def test_two_relays_in_a_row_that_are_down_are_measured_again_for_the_next_room(self):
        far, near, third = self.relays(Relay(.05, rooms=503), Relay(rooms=503), Relay(.1))
        with self.assertRaises(RelayRoomError):
            self.opened()
        self.assertEqual(third.count("/relay/api/rooms"), 0, "a lost connection does not end on a far relay")
        near.rooms = 201
        self.assertEqual([self.opened(), near.count("/relay/health")], [near.origin, 6])

    def test_controller_plus_takes_the_room_when_there_is_no_list(self):
        for directory in (None, {"v": 2, "relays": []}, {"v": 1, "relays": [{"id": "x", "origin": "ftp://127.0.0.1"}]}):
            home, = self.relays(Relay())
            home.directory = directory
            self.assertEqual([self.opened(), home.count("/relay/health")], [home.origin, 0])

    def test_a_named_relay_is_used_as_it_is(self):
        home, near = self.relays(Relay(.05), Relay())
        self.assertEqual(self.opened(relay=home.origin + "/"), home.origin)
        self.assertEqual([home.seen, near.seen], [["/relay/api/rooms"], []])

    def test_only_plain_https_origins_of_the_list_count(self):
        for value, origin in (("https://na1.controller.plus", "https://na1.controller.plus"), ("https://NA1.controller.plus:8443/", "https://na1.controller.plus:8443"),
                              ("http://na1.controller.plus", None), ("https://user@na1.controller.plus", None), ("https://na1.controller.plus/x", None),
                              ("https://na1.controller.plus?x", None), ("https://na1.controller.plus:x", None), ("https://", None), (7, None), ("https://" + "a" * 200, None)):
            self.assertEqual(relays._origin(value, "https"), origin, value)


if __name__ == "__main__":
    unittest.main()

"""Star Run: a small two-to-four-phone game using the supported Python package."""
from __future__ import annotations

import argparse
import io
import json
import math
import os
from pathlib import Path
import selectors
import signal
import subprocess
import time
import urllib.request

os.environ.setdefault("PYGAME_HIDE_SUPPORT_PROMPT", "1")
import pygame as pg
from controller_plus import Button, HostConnection, HostEvent, Invitation, Lifecycle, PlayerEvent

HERE = Path(__file__).resolve().parent
COLORS = [(109, 228, 173), (255, 164, 114), (155, 173, 255), (249, 214, 111)]
LABELS = ["MINT", "CORAL", "BLUE", "GOLD"]
ARENA = pg.Rect(24, 136, 688, 448)


class LocalHost:
    def __init__(self, port: int, origin: str | None):
        env = {**os.environ, "PORT": str(port)}
        if origin:
            env["PUBLIC_ORIGIN"] = origin
        self.process = subprocess.Popen(["node", str(HERE / "host.mjs")], env=env,
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        try:
            with selectors.DefaultSelector() as selector:
                selector.register(self.process.stdout, selectors.EVENT_READ)
                if not selector.select(timeout=15):
                    raise TimeoutError("The local Node host did not start")
                self.credentials = json.loads(self.process.stdout.readline())
        except BaseException:
            self.close()
            raise

    def close(self) -> None:
        if self.process.stdin:
            self.process.stdin.close()  # EOF asks Node to await host/server cleanup.
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.terminate()
            try:
                self.process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
        if self.process.stdout:
            self.process.stdout.close()


class Game:
    def __init__(self, room: HostConnection, credentials: dict, args: argparse.Namespace):
        self.room, self.args = room, args
        self.players: dict[str, dict] = {}
        self.running, self.phase = True, "waiting"
        self.feedback_results = 0
        self.qr_updates = 0
        self.qr = None
        self.last_publish = 0.0
        self.readouts: dict[str, tuple[str, ...]] = {}
        self.captured: set[str] = set()
        self.qr_url = f"http://127.0.0.1:{args.port}/qr.png"
        pg.display.init()
        pg.font.init()
        self.screen = pg.display.set_mode((1024, 640))
        pg.display.set_caption("Star Run · Controller+")
        self.load_qr()
        # This contains player authority only. The host token stays in memory.
        print(json.dumps({"event": "ready", "joinURL": credentials["joinURL"]}), flush=True)

    def load_qr(self) -> None:
        with urllib.request.urlopen(self.qr_url, timeout=3) as response:
            self.qr = pg.transform.scale(pg.image.load(io.BytesIO(response.read())), (240, 240))
        self.qr_updates += 1

    def add(self, player_id: str, name: str) -> dict:
        occupied = {p["slot"] for p in self.players.values()}
        slot = next(i for i in range(4) if i not in occupied)
        x, y = 120.0 + (slot // 2) * 320, 250.0 + (slot % 2) * 180
        player = dict(id=player_id, name=name, slot=slot, x=x, y=y, score=0,
                      target=[x + 80, y], dashes=0, dash_until=0.0, connected=True,
                      resumes=0, leaves=0)
        self.players[player_id] = player
        return player

    def show(self, player: dict) -> None:
        self.room.set_view(player["id"], {"kind": "gamepad", "completeControls": True,
            "title": "Star Run", "hint": "Move to your star. The bottom button dashes.",
            "instruments": {"lcd": ["STAR RUN", LABELS[player["slot"]], f"STARS {player['score']}"]}})
        self.readouts.pop(player["id"], None)

    def events(self) -> None:
        for event in self.room.poll():
            if isinstance(event, Lifecycle):
                key = event.player.id
                if event.kind == "removed":
                    self.players.pop(key, None)
                    self.readouts.pop(key, None)
                    continue
                player = self.players.get(key) or self.add(key, event.player.name)
                player["connected"] = event.player.connected
                if event.kind == "leave":
                    player["leaves"] += 1
                    player["dash_until"] = 0
                elif event.kind == "resumed":
                    player["resumes"] += 1
                if event.kind in ("join", "resumed"):
                    self.show(player)
            elif isinstance(event, HostEvent) and event.kind == "ready":
                # Restore views after a game-host reconnect, without replaying feedback.
                for player in self.players.values():
                    self.show(player)
            elif isinstance(event, HostEvent) and event.kind == "error":
                print(json.dumps({"event": "host-error", "code": event.data.get("code")}), flush=True)
                if event.data.get("code") in ("unauthorized", "room_expired", "protocol_error"):
                    self.running = False
            elif isinstance(event, Invitation):
                self.load_qr()
            elif isinstance(event, PlayerEvent) and event.receipt:
                self.feedback_results += 1
        for key, seat in self.room.players.items():
            player = self.players.get(key) or self.add(key, seat.name)
            player.update(name=seat.name, connected=seat.connected)

    def update(self, dt: float, now: float) -> None:
        active = [p for p in self.players.values() if p["connected"]]
        self.phase = "playing" if len(active) >= 2 and self.room.ready else "paused" if self.players else "waiting"
        for player in self.players.values():
            presses = self.room.presses(player["id"], Button.SOUTH)
            if self.phase != "playing" or not player["connected"]:
                continue
            if presses:
                player["dashes"] += presses
                player["dash_until"] = now + 0.35
                request = f"dash-{player['id']}-{player['dashes']}"
                self.room.cue(player["id"], "ui.confirm", volume=0.5, request_id=request)
                self.room.rumble(player["id"], low=0.45, high=0.2, duration_ms=120, request_id=f"rumble-{request}")
            dx, dy = self.room.movement(player["id"])
            speed = 340 if now < player["dash_until"] else 180
            player["x"] = max(ARENA.left + 16, min(ARENA.right - 16, player["x"] + dx * speed * dt))
            player["y"] = max(ARENA.top + 16, min(ARENA.bottom - 16, player["y"] + dy * speed * dt))
            if math.hypot(player["x"] - player["target"][0], player["y"] - player["target"][1]) < 25:
                player["score"] += 1
                # A short rectangular route, independent for each seat.
                offsets = [(150, 0), (150, 70), (0, 70), (0, 0)]
                dx, dy = offsets[player["score"] % 4]
                player["target"] = [120 + (player["slot"] // 2) * 320 + dx,
                                    250 + (player["slot"] % 2) * 180 + dy]
                self.room.cue(player["id"], "game.pickup", request_id=f"star-{player['id']}-{player['score']}")
        if self.room.ready and now - self.last_publish >= 0.1:
            self.last_publish = now
            for player in self.players.values():
                lines = ("STAR RUN", f"STARS {player['score']}", "DASH: BOTTOM BUTTON")
                if player["connected"] and self.readouts.get(player["id"]) != lines:
                    if self.room.instruments(player["id"], {"lcd": list(lines)}):
                        self.readouts[player["id"]] = lines
            self.room.publish({"phase": self.phase, "qrReady": self.qr is not None,
                "feedbackResults": self.feedback_results, "players": [
                    {k: p[k] for k in ("id", "name", "connected", "x", "y", "score", "dashes", "resumes", "leaves")}
                    for p in self.players.values()]})

    def text(self, value: str, rectangle: tuple[int, int, int, int], size: int = 26,
             color: tuple[int, int, int] = (235, 241, 246)) -> None:
        box = pg.Rect(rectangle)
        font = pg.font.Font(None, size)
        while size > 10 and font.size(value)[0] > box.width:
            size -= 1
            font = pg.font.Font(None, size)
        image = font.render(value, True, color)
        self.screen.blit(image, image.get_rect(midleft=box.midleft))

    def draw(self, now: float) -> None:
        self.screen.fill((17, 23, 33))
        self.text("STAR RUN", (24, 18, 680, 44), 48)
        self.text("Move to your star. Tap the bottom button to dash.", (24, 72, 688, 28))
        pg.draw.rect(self.screen, (29, 39, 53), ARENA, border_radius=16)
        for player in self.players.values():
            color = COLORS[player["slot"]]
            tx, ty = map(int, player["target"])
            pg.draw.circle(self.screen, color, (tx, ty), 12, 3)
            pg.draw.line(self.screen, color, (tx - 17, ty), (tx + 17, ty), 2)
            pg.draw.line(self.screen, color, (tx, ty - 17), (tx, ty + 17), 2)
            pos = (int(player["x"]), int(player["y"]))
            pg.draw.circle(self.screen, color if player["connected"] else (98, 103, 114), pos, 15)
            if now < player["dash_until"]:
                pg.draw.circle(self.screen, color, pos, 26, 2)
        if self.phase != "playing":
            self.text("Two phones needed. Scan to join or return.", (48, 148, 640, 40), 28)
        self.text("SCAN TO JOIN", (744, 20, 256, 40), 32)
        if self.qr is not None:
            self.screen.blit(self.qr, (752, 72))
        self.text("2–4 phones · same Wi-Fi", (744, 324, 256, 28), 24)
        for slot in range(4):
            player = next((p for p in self.players.values() if p["slot"] == slot), None)
            y = 368 + slot * 48
            label = (f"{player['name']} · {player['score']} " + ("star" if player['score'] == 1 else "stars")) if player else "Open seat"
            self.text(label, (744, y, 256, 24), 24, COLORS[slot])
            if player and not player["connected"]:
                self.text("Offline · score saved", (744, y + 22, 256, 20), 18)
        self.text("Esc quits · Backspace frees offline seats", (24, 600, 688, 24), 22)
        pg.display.flip()
        if self.args.capture_dir and self.phase not in self.captured:
            folder = Path(self.args.capture_dir)
            folder.mkdir(parents=True, exist_ok=True)
            pg.image.save(self.screen, str(folder / f"game-{self.phase}.png"))
            self.captured.add(self.phase)

    def run(self) -> None:
        started = last = time.monotonic()
        clock = pg.time.Clock()
        while self.running:
            now = time.monotonic()
            for event in pg.event.get():
                if event.type == pg.QUIT or (event.type == pg.KEYDOWN and event.key == pg.K_ESCAPE):
                    self.running = False
                elif event.type == pg.KEYDOWN and event.key == pg.K_BACKSPACE:
                    for player in self.players.values():
                        if not player["connected"]:
                            self.room.remove(player["id"])
                elif event.type == pg.WINDOWFOCUSLOST:
                    self.room.hub.neutralize()
            self.events()
            self.update(min(now - last, 0.1), now)
            self.draw(now)
            last = now
            if self.args.max_seconds and now - started >= self.args.max_seconds:
                self.running = False
            clock.tick(60)


def main() -> None:
    parser = argparse.ArgumentParser(description="Star Run: two to four phone controllers")
    parser.add_argument("--port", type=int, default=49230)
    parser.add_argument("--origin", help="Phone-reachable HTTP(S) origin, including port")
    parser.add_argument("--headless", action="store_true")
    parser.add_argument("--max-seconds", type=float, default=0)
    parser.add_argument("--capture-dir", help="Optional directory for game screenshots")
    args = parser.parse_args()
    if not 49200 <= args.port <= 49299:
        parser.error("--port must be in 49200–49299")
    if args.headless:
        os.environ.update(SDL_VIDEODRIVER="dummy", SDL_AUDIODRIVER="dummy")
    host = room = game = None
    try:
        host = LocalHost(args.port, args.origin)
        room = HostConnection(host.credentials)
        game = Game(room, host.credentials, args)
        def stop(*_args: object) -> None:
            game.running = False
        signal.signal(signal.SIGINT, stop)
        signal.signal(signal.SIGTERM, stop)
        game.run()
    finally:
        try:
            if room:
                for player in room.players.values():
                    room.stop_feedback(player.id)
                room.close()
        finally:
            pg.quit()
            if host:
                host.close()
        print(json.dumps({"event": "stopped"}), flush=True)


if __name__ == "__main__":
    main()

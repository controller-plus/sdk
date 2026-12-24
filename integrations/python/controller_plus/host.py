"""JSON WebSocket host client. Only the receive queue crosses threads."""
from __future__ import annotations

from dataclasses import dataclass, field, replace
from datetime import datetime
import json
import math
import queue
import random
import threading
import time
from typing import Any, Literal, TypedDict
import urllib.error
import urllib.request
from urllib.parse import urlsplit

try:
    import websocket  # websocket-client: only HostConnection (the transport) needs it
except ImportError:  # Hub, Roster, ButtonEdges and Commands work without it
    websocket = None

from . import relays as _relays
from .native import (Button, Commands, Hub, InputEvent, Invitation, LibraryPath, Lifecycle,
                     NativeLibrary, Player, PlayerEvent, Roster, State, MotionEvent, ViewResult, ClockEstimate, Motion, _json, _library, _text)


@dataclass(frozen=True)
class Credentials:
    endpoint: str
    room: str
    host_token: str = field(repr=False)
    join_url: str = field(default="", repr=False)

    def __post_init__(self) -> None:
        url = urlsplit(self.endpoint)
        if url.scheme not in ("ws", "wss") or not url.hostname or url.username or url.password:
            raise ValueError("endpoint must be a ws:// or wss:// URL without user credentials")
        _text(self.room)
        _text(self.host_token)

    @classmethod
    def from_dict(cls, value: dict[str, Any]) -> Credentials:
        """Accept ControllerHost.credentials(); never print or persist the full object."""
        return cls(value["endpoint"], value["room"], value["hostToken"], value.get("joinURL", ""))


class RelayRoomError(RuntimeError):
    """The relay could not open a room. code is its error code ("room_limit", "invalid_game",
    "unreachable"); retry_after is how many seconds to wait, when the relay says."""

    def __init__(self, code: str, message: str, retry_after: int | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.retry_after = retry_after


class _RelayDown(RelayRoomError):
    """No answer, or a server error: another relay may take the room."""


@dataclass(frozen=True)
class RelayRoom:
    """A room on a Controller+ relay, so the game needs no server of its own. Connect with
    HostConnection(room.credentials); show room.qr_svg or room.join_code to the players."""
    credentials: Credentials
    join_code: str | None  # six characters a phone types under ENTER CODE
    qr_svg: str  # SVG of the join QR code
    expires: float  # Unix time (seconds) when the relay ends the room at the latest


class ControllerRequirements(TypedDict, total=False):
    controller: str | dict[Literal["ios", "android"], str]


def create_relay_room(game_id: str, game_name: str, *, max_players: int = 8, requires: ControllerRequirements | None = None,
                      relay: str | None = None, timeout: float = 10.0) -> RelayRoom:
    """Open a room on the hosted relay (the Room API on controller.plus/docs/protocol.html). Standard
    library only. game_id: lowercase letters, digits and dashes. Without relay, the room opens on the
    Controller+ relay that answers this computer fastest; the first room of a program takes up to a
    second longer for that. relay: an origin such as "https://controller.plus", used as it is.
    Blocks, so call it while loading. Raises RelayRoomError."""
    game: dict[str, Any] = {"id": game_id, "name": game_name}
    if requires:
        game["requires"] = requires
    body = json.dumps({"game": game, "maxPlayers": max_players}).encode()
    if relay:
        return _open_room(relay.rstrip("/"), body, timeout)
    first, *others = _relays.order()
    try:
        return _open_room(first, body, timeout)
    except _RelayDown:
        _relays.failed(first)
        if not others:
            raise
    try:
        return _open_room(others[0], body, timeout)
    except _RelayDown:
        _relays.forget()
        raise


def _open_room(relay: str, body: bytes, timeout: float) -> RelayRoom:
    request = urllib.request.Request(relay + "/relay/api/rooms", method="POST", data=body,
                                     headers={"Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            value = json.loads(response.read())
    except urllib.error.HTTPError as error:
        with error:
            try:
                answer = json.loads(error.read() or b"{}")
            except ValueError:
                answer = {}
        if not isinstance(answer, dict):
            answer = {}
        retry = error.headers.get("Retry-After", "")
        refused = _RelayDown if error.code >= 500 else RelayRoomError
        raise refused(str(answer.get("error") or error.code), str(answer.get("message") or f"The relay answered {error.code}."),
                      int(retry) if retry.isdigit() else None) from None
    except (urllib.error.URLError, OSError, ValueError) as error:
        raise _RelayDown("unreachable", f"Could not reach the relay: {error}") from None
    code, expires = value.get("joinCode"), value.get("expires")
    try:  # an ISO time ("2026-11-16T21:43:19.332Z")
        ends = datetime.fromisoformat(str(expires).replace("Z", "+00:00")).timestamp()
    except ValueError:
        ends = 0.0
    return RelayRoom(Credentials.from_dict(value), code if isinstance(code, str) else None, str(value.get("qrSVG") or ""), ends)


@dataclass(frozen=True)
class HostEvent:
    kind: Literal["welcome", "ready", "roster", "disconnected", "error"]
    data: dict[str, Any] = field(default_factory=dict)


Event = HostEvent | Lifecycle | InputEvent | Invitation | PlayerEvent | MotionEvent | ViewResult
FEATURES = frozenset(("input-time", "surface-patch", "motion-state", "view-result"))
# A game that loads a level reads nothing for a while and the phones keep sending: four moving sticks are about
# 250 messages a second. The messages wait, limited by their size.
MAX_WAITING = 4 * 1024 * 1024
# Input that waited longer than this many seconds still sets the controls, but its presses are not counted.
OLD_INPUT = 1.0


@dataclass(frozen=True)
class _Message:
    generation: int
    at: float
    kind: str
    raw: str = ""
    data: dict[str, Any] = field(default_factory=dict)


class HostConnection:
    """Connect a Python game to a Node ControllerHost or JSON-compatible relay.

    Call poll() every game frame, then read players, state(), movement() and
    presses(). All C calls and game events run on that calling thread. A small
    background thread handles WebSocket I/O and pings. The client negotiates
    JSON v1 only; it never asks old servers to understand new binary features.
    """

    def __init__(self, credentials: Credentials | dict[str, Any], *,
                 library: NativeLibrary | LibraryPath = None, timeout: float = 1.0,
                 reconnect: bool = True, retry_delay: float = 0.5):
        if websocket is None:
            raise ImportError("HostConnection needs the websocket-client package: pip install websocket-client")
        if not math.isfinite(retry_delay) or retry_delay <= 0:
            raise ValueError("retry_delay must be positive seconds")
        self.credentials = Credentials.from_dict(credentials) if isinstance(credentials, dict) else credentials
        native = _library(library)
        self.hub, self.roster, self.commands = Hub(library=native, timeout=timeout), Roster(library=native), Commands(library=native)
        self.join_url = self.credentials.join_url
        self._reconnect, self._retry_delay = reconnect, retry_delay
        self._queue: queue.Queue[_Message] = queue.Queue()
        self._waiting, self._waiting_lock = 0, threading.Lock()
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._socket: websocket.WebSocket | None = None
        self._active: int | None = None
        self._welcomed: int | None = None
        self._ready: int | None = None
        self.features: frozenset[str] = frozenset()
        self._motion: dict[str, Motion] = {}
        self._pending_motion: dict[str, MotionEvent] = {}
        self._pending: list[tuple[InputEvent, float]] = []
        self._thread = threading.Thread(target=self._run, name="controller-plus-websocket", daemon=True)
        self._thread.start()

    @property
    def ready(self) -> bool:
        """True after welcome AND the first authoritative roster of this connection."""
        return self._ready is not None and self._ready == self._active and not self._stop.is_set()

    @property
    def players(self) -> dict[str, Player]:
        players = self.roster.players
        if not self.ready:
            return {key: Player(p.id, p.name, False) for key, p in players.items()}
        return {key: replace(p, motion=self._motion.get(key)) for key, p in players.items()}

    def _put(self, message: _Message) -> None:
        with self._waiting_lock:
            if self._waiting + len(message.raw) > MAX_WAITING:
                raise queue.Full
            self._waiting += len(message.raw)
        self._queue.put_nowait(message)

    def _take(self) -> _Message:
        message = self._queue.get_nowait()
        with self._waiting_lock:
            self._waiting -= len(message.raw)
        return message

    def _run(self) -> None:
        generation = attempt = 0
        while not self._stop.is_set():
            generation += 1
            socket = None
            fatal = welcomed = False
            try:
                socket = websocket.create_connection(self.credentials.endpoint, timeout=3,
                                                      enable_multithread=True,
                                                      http_no_proxy=["localhost", "127.0.0.1", "::1"])
                socket.settimeout(0.2)
                with self._lock:
                    self._socket, self._active = socket, generation
                socket.send(_json({"v": 1, "type": "hello", "role": "host", "room": self.credentials.room,
                                   "token": self.credentials.host_token, "features": sorted(FEATURES)}).decode())
                opened, ping_at = time.monotonic(), 0.0
                received_at = opened
                while not self._stop.is_set():
                    now = time.monotonic()
                    if not welcomed and now - opened > 5:
                        raise TimeoutError("Host welcome timed out")
                    if welcomed and now - received_at > 8:
                        raise TimeoutError("Host stopped answering pings")
                    if welcomed and now - ping_at >= 2:
                        socket.send(_json({"v": 1, "type": "ping", "at": int(now * 1000)}).decode())
                        ping_at = now
                    try:
                        raw = socket.recv()
                    except websocket.WebSocketTimeoutException:
                        continue
                    if raw == "":
                        break
                    received_at = time.monotonic()
                    if not isinstance(raw, str) or len(raw.encode("utf-8")) > 262144:
                        raise ValueError("Expected a bounded JSON host frame")
                    frame = json.loads(raw)
                    if not isinstance(frame, dict) or frame.get("v") != 1 or not isinstance(frame.get("type"), str):
                        raise ValueError("Invalid JSON host envelope")
                    kind = frame["type"]
                    if kind == "ping":
                        socket.send(_json({"v": 1, "type": "pong", "at": frame.get("at")}).decode())
                    elif kind == "pong":
                        continue
                    elif kind == "error":
                        self._put(_Message(generation, time.monotonic(), "error", data=frame))
                        if frame.get("code") in ("unauthorized", "invalid_resume", "room_expired", "version_mismatch"):
                            fatal = True
                            break
                    else:
                        if kind == "welcome":
                            if frame.get("role") != "host":
                                raise ValueError("Expected host authority in welcome")
                            welcomed = True
                        elif not welcomed:
                            raise ValueError("Host frame arrived before welcome")
                        self._put(_Message(generation, time.monotonic(), "frame", raw))
            except queue.Full:
                # Lost transitions cannot be guessed. Drop this generation and
                # reconcile a new roster; never keep an old held control.
                while True:
                    try:
                        self._take()
                    except queue.Empty:
                        break
                self._put(_Message(generation, time.monotonic(), "error", data={"code": "queue_overflow"}))
            except (OSError, websocket.WebSocketException, TimeoutError) as error:
                if not self._stop.is_set():
                    self._put_error(generation, "transport_error", str(error))
            except (ValueError, TypeError) as error:
                fatal = True
                self._put_error(generation, "protocol_error", str(error))
            finally:
                with self._lock:
                    self._socket, self._active = None, None
                if socket is not None:
                    socket.close(timeout=0.2)
                # poll() also detects generation loss even if this queue is full.
                try:
                    self._put(_Message(generation, time.monotonic(), "lost"))
                except queue.Full:
                    pass
            if welcomed:
                attempt = 0  # the wait starts short again after a connection that worked
            # Quick at first, so a relay update is a short pause, then slower up to five seconds. Half
            # of the wait is random: every game comes back, but not in the same instant.
            wait = min(max(5.0, self._retry_delay), self._retry_delay * 1.5 ** min(attempt, 10)) * random.uniform(0.5, 1.0)
            attempt += 1
            if fatal or not self._reconnect or self._stop.wait(wait):
                break

    def _put_error(self, generation: int, code: str, message: str) -> None:
        try:
            self._put(_Message(generation, time.monotonic(), "error", data={"code": code, "message": message}))
        except queue.Full:
            pass

    def _disconnect(self) -> list[Event]:
        self.hub.disconnect_all()
        self._pending.clear()
        self.features = frozenset()
        self._motion.clear()
        self._pending_motion.clear()
        self._ready = None
        if self._welcomed is None:
            return []
        self._welcomed = None
        return [*self.roster.disconnect(), HostEvent("disconnected")]

    def _input(self, event: InputEvent, at: float) -> InputEvent | None:
        player = self.roster.find(event.player_id)
        if not player or not player.connected:
            return None
        if "input-time" not in self.features:
            event = replace(event, source_time=None, time_kind="none", sequence=None, wire_sequence=False)
        old = event.kind == "input" and time.monotonic() - at > OLD_INPUT
        self.hub.apply(replace(event, recovered=True) if old else event, at=at)
        return replace(event, time=self.hub.input_time(event.player_id) if event.kind == "input" else at * 1000)

    def poll(self) -> list[Event]:
        """Drain up to 512 messages, reconcile seats and preserve every input edge.

        Invalid C frames raise ValueError. Host errors arrive as HostEvent('error').
        A transport drop clears input and pending presses before a new generation.
        """
        events: list[Event] = []
        if self._welcomed is not None and self._welcomed != self._active:
            events.extend(self._disconnect())
        for _ in range(512):
            try:
                message = self._take()
            except queue.Empty:
                break
            if message.kind == "error":
                events.append(HostEvent("error", message.data))
                continue
            if message.kind == "lost":
                if message.generation == self._welcomed:
                    events.extend(self._disconnect())
                continue
            if message.generation != self._active:
                continue
            frame = json.loads(message.raw)
            kind = frame["type"]
            if kind == "welcome":
                events.extend(self._disconnect())
                self._welcomed = message.generation
                offered = frame.get("features", [])
                self.features = FEATURES.intersection(x for x in offered if isinstance(x, str)) if isinstance(offered, list) else frozenset()
                events.append(HostEvent("welcome", frame))
            elif kind == "state":
                changes = self.roster.apply(message.raw)
                assert changes is not None
                for change in changes:
                    if change.kind == "leave":
                        self._motion.pop(change.player.id, None)
                        self.hub.disconnect(change.player.id)
                    elif change.kind == "removed":
                        self._motion.pop(change.player.id, None)
                        self.hub.forget(change.player.id)
                for key in list(self._motion):
                    player = self.roster.find(key)
                    if not player or not player.connected:
                        self._motion.pop(key, None)
                for key, report in self._pending_motion.items():
                    player = self.roster.find(key)
                    if player and player.connected:
                        self._motion[key] = report.motion
                        events.append(report)
                self._pending_motion.clear()
                events.extend(changes)
                events.append(HostEvent("roster", frame))
                if self._ready != message.generation:
                    self._ready = message.generation
                    events.append(HostEvent("ready", frame))
                    for sample, at in self._pending:
                        converted = self._input(sample, at)
                        if converted:
                            events.append(converted)
                    self._pending.clear()
            else:
                event = self.hub.native.decode_event(message.raw)
                if isinstance(event, InputEvent):
                    if self._ready != message.generation:
                        if len(self._pending) >= 512:
                            raise ValueError("Too many input samples before the first roster")
                        self._pending.append((event, message.at))
                    else:
                        converted = self._input(event, message.at)
                        if converted:
                            events.append(converted)
                elif isinstance(event, Invitation):
                    self.join_url = event.join_url
                    events.append(event)
                elif isinstance(event, (MotionEvent, ViewResult)):
                    feature = "motion-state" if isinstance(event, MotionEvent) else "view-result"
                    player = self.roster.find(event.player_id)
                    if isinstance(event, MotionEvent) and feature in self.features and self._ready != message.generation:
                        if len(self._pending_motion) < 32:
                            self._pending_motion[event.player_id] = event
                    elif feature in self.features and player and player.connected:
                        if isinstance(event, MotionEvent):
                            self._motion[event.player_id] = event.motion
                        events.append(event)
                elif isinstance(event, PlayerEvent):
                    player = self.roster.find(event.player_id)
                    if player and player.connected:
                        events.append(event)
        if self._welcomed is not None and self._welcomed != self._active:
            events.extend(self._disconnect())
        return events

    def clock(self, player_id: str) -> ClockEstimate | None:
        return self.hub.clock(player_id) if self.ready else None

    def state(self, player_id: str) -> State:
        return self.hub.state(player_id) if self.ready else State()

    def movement(self, player_id: str, deadzone: float = 0.0) -> tuple[float, float]:
        return self.hub.native.movement(self.state(player_id), deadzone)

    def presses(self, player_id: str, button: Button | int) -> int:
        return self.hub.presses(player_id, button) if self.ready else 0

    def _send(self, command: str) -> bool:
        with self._lock:
            if not self.ready or self._socket is None:
                return False
            try:
                self._socket.send(command)
                return True
            except (OSError, websocket.WebSocketException):
                self._socket.shutdown()
                self._active = None
                return False

    def set_view(self, player_id: str, view: dict[str, Any]) -> bool:
        return self._send(self.commands.view(player_id, view))

    def instruments(self, player_id: str, patch: dict[str, Any]) -> bool:
        return self._send(self.commands.instruments(player_id, patch))

    def patch_surface(self, player_id: str, patch: dict[str, Any]) -> bool:
        """Send a validated display patch when surface-patch was negotiated."""
        command = self.commands.patch_surface(player_id, patch)
        return "surface-patch" in self.features and self._send(command)

    def publish(self, public_state: Any) -> bool:
        return self._send(self.commands.state(public_state))

    def remove(self, player_id: str) -> bool:
        return self._send(self.commands.remove(player_id))

    def cue(self, player_id: str, cue: str, *, volume: float = 1.0, request_id: str | None = None) -> bool:
        return self._send(self.commands.cue(player_id, cue, volume=volume, request_id=request_id))

    def rumble(self, player_id: str, *, low: float, high: float, duration_ms: int,
               request_id: str | None = None) -> bool:
        return self._send(self.commands.rumble(player_id, low=low, high=high, duration_ms=duration_ms, request_id=request_id))

    def stop_feedback(self, player_id: str, *, channel: Literal["all", "sound", "vibration"] = "all",
                      request_id: str | None = None) -> bool:
        return self._send(self.commands.stop(player_id, channel=channel, request_id=request_id))

    def close(self, *, keep: bool = False) -> None:
        """Stop retries, interrupt recv, join the I/O thread and release all input. On a relay the room
        ends too, so it stops counting against your network; keep=True leaves it open for the same
        credentials to connect again (a game restarting)."""
        if not keep:
            self._send(_json({"v": 1, "type": "command", "command": "end", "payload": {}}).decode())
        self._stop.set()
        with self._lock:
            if self._socket is not None:
                self._socket.shutdown()
        self._thread.join(timeout=5)
        self._disconnect()
        if self._thread.is_alive():
            raise RuntimeError("Controller+ WebSocket thread did not stop")

    def __enter__(self) -> HostConnection:
        return self

    def __exit__(self, *_args: Any) -> None:
        self.close()

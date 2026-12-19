"""Detached Python values over the C input, roster, event and command APIs."""
from __future__ import annotations

import ctypes as C
from dataclasses import dataclass, field
from enum import IntEnum
import json
import math
import os
import time
from typing import Any, Literal

from . import _abi as A


class Button(IntEnum):
    SOUTH = 0
    EAST = 1
    WEST = 2
    NORTH = 3
    L1 = 4
    R1 = 5
    L2 = 6
    R2 = 7
    SELECT = 8
    START = 9
    L3 = 10
    R3 = 11
    UP = 12
    DOWN = 13
    LEFT = 14
    RIGHT = 15


@dataclass(frozen=True)
class State:
    axes: tuple[float, ...] = (0.0,) * 4
    buttons: tuple[float, ...] = (0.0,) * 16

    def __post_init__(self) -> None:
        for name, size, low in (("axes", 4, -1), ("buttons", 16, 0)):
            values = tuple(float(v) for v in getattr(self, name))
            if len(values) != size or any(not math.isfinite(v) or not low <= v <= 1 for v in values):
                raise ValueError(f"{name} needs {size} finite values in {low}..1")
            object.__setattr__(self, name, values)


@dataclass(frozen=True)
class Player:
    id: str
    name: str
    connected: bool
    motion: Motion | None = None

    @property
    def reserved(self) -> bool:
        return not self.connected


@dataclass(frozen=True)
class Lifecycle:
    kind: Literal["join", "leave", "resumed", "removed"]
    player: Player


@dataclass(frozen=True)
class InputEvent:
    kind: Literal["input", "device-left"]
    player_id: str
    state: State
    time: float | None = None  # Converted local monotonic milliseconds after Hub.apply.
    source_time: float | None = None
    time_kind: Literal["none", "host", "source"] = "none"
    sequence: int | None = None
    wire_sequence: bool = False
    recovered: bool = False


@dataclass(frozen=True)
class ClockEstimate:
    offset_ms: float
    jitter_ms: float
    samples: int


@dataclass(frozen=True)
class Motion:
    tilt: Literal["on", "off", "needs-permission", "denied", "unavailable"]
    receiving: bool


@dataclass(frozen=True)
class MotionEvent:
    player_id: str
    motion: Motion
    kind: Literal["status"] = field(default="status", init=False)


@dataclass(frozen=True)
class ViewResult:
    player_id: str
    id: str
    status: Literal["shown", "fallback", "unsupported"]
    kind: Literal["view-result"] = field(default="view-result", init=False)


@dataclass(frozen=True)
class Invitation:
    token: str
    join_url: str
    kind: Literal["invitation"] = field(default="invitation", init=False)


@dataclass(frozen=True)
class FeedbackReceipt:
    id: str
    status: Literal["played", "fallback", "unavailable", "rate_limited"]


@dataclass(frozen=True)
class PlayerEvent:
    player_id: str
    name: str
    payload: dict[str, Any]
    receipt: FeedbackReceipt | None = None

    @property
    def kind(self) -> str:
        return "feedback-result" if self.receipt else "player-event"


DecodedEvent = InputEvent | Invitation | PlayerEvent | MotionEvent | ViewResult
LibraryPath = str | os.PathLike[str] | None


def _text(value: str, max_bytes: int | None = None) -> bytes:
    if not isinstance(value, str) or not value or "\0" in value:
        raise ValueError("Expected a nonempty string without NUL")
    data = value.encode("utf-8")
    if max_bytes is not None and len(data) > max_bytes:
        raise ValueError(f"String exceeds {max_bytes} UTF-8 bytes")
    return data


def _json(value: Any) -> bytes:
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")


def _raw(value: str | bytes) -> bytes:
    if isinstance(value, str):
        return value.encode("utf-8")
    if not isinstance(value, bytes):
        raise TypeError("A host frame must be str or bytes")
    value.decode("utf-8")  # Reject bad UTF-8 before invoking a C roster callback.
    return value


def _state(value: A.State) -> State:
    return State(tuple(value.axes), tuple(value.buttons))


def _cstate(value: State) -> A.State:
    return A.State((C.c_float * 4)(*value.axes), (C.c_float * 16)(*value.buttons))


def _player(value: A.Player) -> Player:
    return Player(value.id.decode("utf-8"), value.name.decode("utf-8"), bool(value.connected))


class NativeLibrary:
    """Load a shared library from a path, the environment, or beside this package.

    Use the shared library built from the same SDK source as these bindings.
    Native objects and the host client's poll/send API belong to one game thread.
    """

    def __init__(self, library: LibraryPath = None):
        self._lib = A.load(library)

    def decode_event(self, raw: str | bytes) -> DecodedEvent | None:
        data, event = _raw(raw), A.HostEvent()
        recovered = C.c_int()
        result = self._lib.tr_decode_event_with_recovery(data, len(data), C.byref(event), C.byref(recovered))
        if result < 0:
            raise ValueError("Malformed or oversized Controller+ host frame")
        if result == 0:
            return None
        if event.type in (0, 1):
            value = event.data.device
            return InputEvent("input" if event.type == 0 else "device-left", value.id.decode(), _state(value.state),
                              source_time=value.time if value.time_kind else None,
                              time_kind=("none", "host", "source")[value.time_kind],
                              sequence=int(value.sequence) if value.has_sequence else None,
                              wire_sequence=bool(value.wire_sequence), recovered=bool(recovered.value))
        if event.type == 2:
            value = event.data.invitation
            return Invitation(value.token.decode(), value.join_url.decode())
        if event.type == 5:
            value = event.data.motion
            return MotionEvent(value.player_id.decode(), Motion(
                ("on", "off", "needs-permission", "denied", "unavailable")[value.motion.tilt], bool(value.motion.receiving)))
        if event.type == 6:
            value = event.data.view
            return ViewResult(value.player_id.decode(), value.id.decode(),
                              ("shown", "fallback", "unsupported")[value.status])
        value = event.data.player
        # The C payload borrows data. Copy and parse it before data leaves scope.
        payload = json.loads(C.string_at(value.payload_json, value.payload_length))
        receipt = None
        if event.type == 4:
            receipt = FeedbackReceipt(value.receipt.id.decode(),
                                      ("played", "fallback", "unavailable", "rate_limited")[value.receipt.status])
        return PlayerEvent(value.player_id.decode(), value.event.decode(), payload, receipt)

    def movement(self, state: State, deadzone: float = 0.0) -> tuple[float, float]:
        """C-normalized left stick plus D-pad; phones default to no extra deadzone."""
        if not math.isfinite(deadzone) or not 0 <= deadzone <= 0.8:
            raise ValueError("deadzone must be in 0..0.8")
        source, output = _cstate(state), (C.c_float * 2)()
        self._lib.tr_move_vector(C.byref(source), deadzone, output)
        return float(output[0]), float(output[1])


def _library(value: NativeLibrary | LibraryPath) -> NativeLibrary:
    return value if isinstance(value, NativeLibrary) else NativeLibrary(value)


def decode_event(raw: str | bytes, *, library: NativeLibrary | LibraryPath = None) -> DecodedEvent | None:
    """Decode through tr_decode_event; unknown frames return None, invalid frames raise ValueError."""
    return _library(library).decode_event(raw)


class ButtonEdges:
    """Count every press, including full taps between render frames."""

    def __init__(self, *, library: NativeLibrary | LibraryPath = None):
        self.native, self._edges = _library(library), A.Edges()

    def update(self, state: State, *, recovered: bool = False) -> None:
        value = _cstate(state)
        if self.native._lib.tr_button_edges_apply(C.byref(self._edges), C.byref(value), int(recovered)) < 0:
            raise ValueError("Invalid button sample")

    def take(self, button: Button | int) -> int:
        if not isinstance(button, int) or not 0 <= button < 16:
            raise ValueError("button must be in 0..15")
        return int(self.native._lib.tr_button_edges_take(C.byref(self._edges), button))


class Hub:
    """C input cache with automatic per-player press counters and stale releases."""

    def __init__(self, *, library: NativeLibrary | LibraryPath = None, timeout: float = 1.0):
        if not math.isfinite(timeout) or timeout <= 0:
            raise ValueError("timeout must be positive seconds")
        self.native, self._hub = _library(library), A.Hub()
        self._edges: dict[str, ButtonEdges] = {}
        self.native._lib.tr_hub_init(C.byref(self._hub), timeout)

    def update(self, player_id: str, state: State, *, at: float | None = None) -> None:
        now = time.monotonic() if at is None else at
        key, value = _text(player_id, 63), _cstate(state)
        # Reading before the new sample releases the edge mask after a timeout.
        self.state(player_id, at=now)
        if self.native._lib.tr_hub_update(C.byref(self._hub), key, C.byref(value), now) < 0:
            raise ValueError("Invalid input/time or all 32 native device slots are connected")
        if player_id not in self._edges:
            self._edges[player_id] = ButtonEdges(library=self.native)
        self._edges[player_id].update(state)

    def apply(self, event: InputEvent, *, at: float | None = None) -> None:
        if event.kind == "device-left":
            self.disconnect(event.player_id)
            return
        now = time.monotonic() if at is None else at
        self.state(event.player_id, at=now)
        packet = A.Packet(id=_text(event.player_id, 63), state=_cstate(event.state),
                          time=event.source_time if event.source_time is not None else 0,
                          time_kind=("none", "host", "source").index(event.time_kind),
                          sequence=event.sequence if event.sequence is not None else 0,
                          has_sequence=event.sequence is not None, wire_sequence=event.wire_sequence)
        if event.time_kind != "none" and event.source_time is None:
            raise ValueError("Timed input needs source_time")
        if self.native._lib.tr_hub_apply(C.byref(self._hub), C.byref(packet), now) < 0:
            raise ValueError("Invalid input/time or all 32 native device slots are connected")
        if event.player_id not in self._edges:
            self._edges[event.player_id] = ButtonEdges(library=self.native)
        self._edges[event.player_id].update(event.state, recovered=event.recovered)

    def input_time(self, player_id: str) -> float | None:
        value = C.c_double()
        return value.value if self.native._lib.tr_hub_input_time(C.byref(self._hub), _text(player_id, 63), C.byref(value)) else None

    def clock(self, player_id: str) -> ClockEstimate | None:
        value = A.ClockEstimate()
        if not self.native._lib.tr_hub_clock(C.byref(self._hub), _text(player_id, 63), C.byref(value)):
            return None
        return ClockEstimate(value.offset_ms, value.jitter_ms, value.samples)

    def state(self, player_id: str, *, at: float | None = None) -> State:
        now = time.monotonic() if at is None else at
        if not math.isfinite(now):
            raise ValueError("at must be finite monotonic seconds")
        pointer = self.native._lib.tr_hub_state(C.byref(self._hub), _text(player_id, 63), now)
        result = _state(pointer.contents) if pointer else State()
        if player_id in self._edges:
            self._edges[player_id].update(result)
        return result

    def presses(self, player_id: str, button: Button | int) -> int:
        self.state(player_id)
        edges = self._edges.get(player_id)
        return edges.take(button) if edges else ButtonEdges(library=self.native).take(button)

    def movement(self, player_id: str, deadzone: float = 0.0) -> tuple[float, float]:
        return self.native.movement(self.state(player_id), deadzone)

    def disconnect(self, player_id: str) -> None:
        self.native._lib.tr_hub_disconnect(C.byref(self._hub), _text(player_id, 63))
        # Pending actions must never fire after a leave or transport loss.
        self._edges.pop(player_id, None)

    def forget(self, player_id: str) -> None:
        self.native._lib.tr_hub_forget(C.byref(self._hub), _text(player_id, 63))
        self._edges.pop(player_id, None)

    def disconnect_all(self) -> None:
        self.native._lib.tr_hub_disconnect_all(C.byref(self._hub))
        self._edges.clear()

    def neutralize(self) -> None:
        self.native._lib.tr_hub_neutralize(C.byref(self._hub))
        self._edges.clear()


class Roster:
    """Authoritative C roster; returned values survive the next update."""

    def __init__(self, *, library: NativeLibrary | LibraryPath = None):
        self.native, self._roster = _library(library), A.Roster()

    @property
    def players(self) -> dict[str, Player]:
        return {p.id: p for p in (_player(self._roster.players[i]) for i in range(self._roster.count))}

    def find(self, player_id: str) -> Player | None:
        pointer = self.native._lib.tr_roster_find(C.byref(self._roster), _text(player_id, 63))
        return _player(pointer.contents) if pointer else None

    def apply(self, raw: str | bytes) -> list[Lifecycle] | None:
        data, snapshot = _raw(raw), A.Roster()
        result = self.native._lib.tr_decode_roster(data, len(data), C.byref(snapshot))
        if result < 0:
            raise ValueError("Malformed or oversized Controller+ roster")
        if not result:
            return None
        events: list[Lifecycle] = []

        @A.LifecycleCallback
        def changed(_context: Any, kind: int, pointer: Any) -> None:
            events.append(Lifecycle(("join", "leave", "resumed", "removed")[kind], _player(pointer.contents)))

        if self.native._lib.tr_roster_apply(C.byref(self._roster), C.byref(snapshot), changed, None) < 0:
            raise ValueError("Native roster reconciliation failed")
        return events

    def disconnect(self) -> list[Lifecycle]:
        events: list[Lifecycle] = []

        @A.LifecycleCallback
        def changed(_context: Any, kind: int, pointer: Any) -> None:
            events.append(Lifecycle("leave", _player(pointer.contents)))

        self.native._lib.tr_roster_disconnect(C.byref(self._roster), changed, None)
        return events


class Commands:
    """C command builders. Results are bounded JSON strings, ready for WebSocket.send."""

    def __init__(self, *, library: NativeLibrary | LibraryPath = None):
        self.native = _library(library)

    def _build(self, name: str, *args: Any) -> str:
        output = C.create_string_buffer(16385)
        length = getattr(self.native._lib, name)(output, len(output), *args)
        if length < 0:
            raise ValueError(f"Invalid or oversized {name.removeprefix('tr_command_')} command")
        return output.raw[:length].decode("utf-8")

    def view(self, player_id: str, view: dict[str, Any]) -> str:
        data = _json(view)
        return self._build("tr_command_view", _text(player_id, 63), data, len(data))

    def instruments(self, player_id: str, patch: dict[str, Any]) -> str:
        data = _json(patch)
        return self._build("tr_command_instruments", _text(player_id, 63), data, len(data))

    def patch_surface(self, player_id: str, patch: dict[str, Any]) -> str:
        """Build a surface-patch command, including LCD sub/meter/flash replacements.

        Text limits count UTF-16 units: title 80, text 512, sub 256, key label 96,
        meter label 24, flash text 120 and flash id 40. None clears a field.
        """
        data = _json(patch)
        return self._build("tr_command_patch_surface", _text(player_id, 63), data, len(data))

    def state(self, public_state: Any) -> str:
        data = _json(public_state)
        return self._build("tr_command_state", data, len(data))

    def remove(self, player_id: str) -> str:
        return self._build("tr_command_remove", _text(player_id, 63))

    def cue(self, player_id: str, cue: str, *, volume: float = 1.0, request_id: str | None = None) -> str:
        value = A.Feedback(mode=0, cue=_text(cue), volume=volume,
                           id=_text(request_id) if request_id is not None else None)
        return self._build("tr_command_feedback", _text(player_id, 63), C.byref(value))

    def rumble(self, player_id: str, *, low: float, high: float, duration_ms: int,
               request_id: str | None = None) -> str:
        if not isinstance(duration_ms, int) or not 0 <= duration_ms <= 5000:
            raise ValueError("duration_ms must be an integer in 0..5000")
        value = A.Feedback(mode=1, low=low, high=high, duration_ms=duration_ms,
                           id=_text(request_id) if request_id is not None else None)
        return self._build("tr_command_feedback", _text(player_id, 63), C.byref(value))

    def stop(self, player_id: str, *, channel: Literal["all", "sound", "vibration"] = "all",
             request_id: str | None = None) -> str:
        value = A.Feedback(mode=2, channel=("all", "sound", "vibration").index(channel),
                           id=_text(request_id) if request_id is not None else None)
        return self._build("tr_command_feedback", _text(player_id, 63), C.byref(value))

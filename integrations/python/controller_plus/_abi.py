"""Private ctypes layouts. Keep in step with native/include/controller_plus.h."""
from __future__ import annotations

import ctypes as C
import os
from pathlib import Path
import sys


class State(C.Structure):
    _fields_ = [("axes", C.c_float * 4), ("buttons", C.c_float * 16)]


class ClockEstimate(C.Structure):
    _fields_ = [("offset_ms", C.c_double), ("jitter_ms", C.c_double), ("samples", C.c_size_t)]


class InputClock(C.Structure):
    _fields_ = [("received", C.c_double * 128), ("offsets", C.c_double * 128),
                ("raw", C.c_double), ("source", C.c_double), ("arrival", C.c_double),
                ("count", C.c_size_t), ("sequence", C.c_double),
                ("has_sequence", C.c_int), ("wire_sequence", C.c_int)]


class Packet(C.Structure):
    _fields_ = [("id", C.c_char * 64), ("state", State), ("removed", C.c_int),
                ("time", C.c_double), ("sequence", C.c_double), ("time_kind", C.c_int),
                ("has_sequence", C.c_int), ("wire_sequence", C.c_int)]


class Device(C.Structure):
    _fields_ = [("id", C.c_char * 64), ("state", State), ("last_seen", C.c_double),
                ("connected", C.c_int), ("disconnected_order", C.c_uint64),
                ("input_time_ms", C.c_double), ("clock", InputClock), ("time_kind", C.c_int)]


class Hub(C.Structure):
    _fields_ = [("devices", Device * 32), ("timeout", C.c_double), ("disconnect_order", C.c_uint64)]


class Player(C.Structure):
    _fields_ = [("id", C.c_char * 64), ("name", C.c_char * 128), ("connected", C.c_int)]


class Roster(C.Structure):
    _fields_ = [("players", Player * 32), ("count", C.c_size_t)]


class Invitation(C.Structure):
    _fields_ = [("token", C.c_char * 257), ("join_url", C.c_char * 2049)]


class Receipt(C.Structure):
    _fields_ = [("id", C.c_char * 65), ("status", C.c_int)]


class PlayerEvent(C.Structure):
    # c_void_p preserves the borrowed address; c_char_p would truncate at NUL.
    _fields_ = [("player_id", C.c_char * 64), ("event", C.c_char * 49),
                ("payload_json", C.c_void_p), ("payload_length", C.c_size_t), ("receipt", Receipt)]


class Motion(C.Structure):
    _fields_ = [("tilt", C.c_int), ("receiving", C.c_int)]


class MotionEvent(C.Structure):
    _fields_ = [("player_id", C.c_char * 64), ("motion", Motion)]


class ViewResult(C.Structure):
    _fields_ = [("player_id", C.c_char * 64), ("id", C.c_char * 257), ("status", C.c_int)]


class EventData(C.Union):
    _fields_ = [("device", Packet), ("invitation", Invitation), ("player", PlayerEvent),
                ("motion", MotionEvent), ("view", ViewResult)]


class HostEvent(C.Structure):
    _fields_ = [("type", C.c_int), ("data", EventData)]


class Edges(C.Structure):
    _fields_ = [("pending", C.c_uint32 * 16), ("held", C.c_uint16)]


class Feedback(C.Structure):
    _fields_ = [("mode", C.c_int), ("id", C.c_char_p), ("cue", C.c_char_p),
                ("volume", C.c_float), ("low", C.c_float), ("high", C.c_float),
                ("duration_ms", C.c_uint), ("channel", C.c_int)]


LifecycleCallback = C.CFUNCTYPE(None, C.c_void_p, C.c_int, C.POINTER(Player))


def load(path: str | os.PathLike[str] | None) -> C.CDLL:
    name = ("controller_plus.dll" if sys.platform == "win32" else
            "libcontroller_plus.dylib" if sys.platform == "darwin" else "libcontroller_plus.so")
    location = Path(path or os.environ.get("CONTROLLER_PLUS_LIBRARY") or Path(__file__).parent / name)
    if location.is_dir():
        location /= name
    try:
        lib = C.CDLL(str(location.expanduser().resolve()))
    except OSError as error:
        raise OSError(f"Cannot load Controller+ shared library at {location}. Build integrations/native "
                      "with CONTROLLER_PLUS_BUILD_SHARED=ON and pass library= or set "
                      "CONTROLLER_PLUS_LIBRARY.") from error
    p = C.POINTER
    signatures = {
        "tr_decode_event": ([C.c_char_p, C.c_size_t, p(HostEvent)], C.c_int),
        "tr_decode_event_with_recovery": ([C.c_char_p, C.c_size_t, p(HostEvent), p(C.c_int)], C.c_int),
        "tr_hub_init": ([p(Hub), C.c_double], None),
        "tr_hub_apply": ([p(Hub), p(Packet), C.c_double], C.c_int),
        "tr_hub_update": ([p(Hub), C.c_char_p, p(State), C.c_double], C.c_int),
        "tr_hub_input_time": ([p(Hub), C.c_char_p, p(C.c_double)], C.c_int),
        "tr_hub_clock": ([p(Hub), C.c_char_p, p(ClockEstimate)], C.c_int),
        "tr_hub_state": ([p(Hub), C.c_char_p, C.c_double], p(State)),
        "tr_hub_disconnect": ([p(Hub), C.c_char_p], None),
        "tr_hub_forget": ([p(Hub), C.c_char_p], None),
        "tr_hub_disconnect_all": ([p(Hub)], None),
        "tr_hub_neutralize": ([p(Hub)], None),
        "tr_decode_roster": ([C.c_char_p, C.c_size_t, p(Roster)], C.c_int),
        "tr_roster_apply": ([p(Roster), p(Roster), LifecycleCallback, C.c_void_p], C.c_int),
        "tr_roster_disconnect": ([p(Roster), LifecycleCallback, C.c_void_p], None),
        "tr_roster_find": ([p(Roster), C.c_char_p], p(Player)),
        "tr_button_edges_update": ([p(Edges), p(State)], C.c_int),
        "tr_button_edges_apply": ([p(Edges), p(State), C.c_int], C.c_int),
        "tr_button_edges_take": ([p(Edges), C.c_int], C.c_uint32),
        "tr_move_vector": ([p(State), C.c_float, p(C.c_float)], None),
        "tr_command_feedback": ([p(C.c_char), C.c_size_t, C.c_char_p, p(Feedback)], C.c_int),
        "tr_command_view": ([p(C.c_char), C.c_size_t, C.c_char_p, C.c_char_p, C.c_size_t], C.c_int),
        "tr_command_instruments": ([p(C.c_char), C.c_size_t, C.c_char_p, C.c_char_p, C.c_size_t], C.c_int),
        "tr_command_patch_surface": ([p(C.c_char), C.c_size_t, C.c_char_p, C.c_char_p, C.c_size_t], C.c_int),
        "tr_command_state": ([p(C.c_char), C.c_size_t, C.c_char_p, C.c_size_t], C.c_int),
        "tr_command_remove": ([p(C.c_char), C.c_size_t, C.c_char_p], C.c_int),
    }
    try:
        for symbol, (args, result) in signatures.items():
            function = getattr(lib, symbol)
            function.argtypes, function.restype = args, result
    except AttributeError as error:
        raise RuntimeError("Controller+ native ABI is too old. Rebuild the shared library from this SDK.") from error
    return lib

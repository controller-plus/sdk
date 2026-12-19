"""A minimal desktop game for the launcher test. It loads the extension library, reads the
launcher environment the way GML does, waits for a player's button press, then exits.
Usage: launcher-game.py <library>. It prints no credential."""
import ctypes, json, os, sys, time
lib = ctypes.CDLL(sys.argv[1])
lib.cpgm_credential.argtypes = [ctypes.c_char_p]; lib.cpgm_credential.restype = ctypes.c_char_p
lib.cpgm_create.argtypes = [ctypes.c_char_p] * 3; lib.cpgm_create.restype = ctypes.c_double
for name in ("cpgm_update", "cpgm_status", "cpgm_player_count"):
    getattr(lib, name).argtypes = [ctypes.c_double]; getattr(lib, name).restype = ctypes.c_double
lib.cpgm_player_at_slot.argtypes = [ctypes.c_double, ctypes.c_double]; lib.cpgm_player_at_slot.restype = ctypes.c_char_p
lib.cpgm_pressed.argtypes = [ctypes.c_double, ctypes.c_char_p, ctypes.c_double]; lib.cpgm_pressed.restype = ctypes.c_double
get = lambda n: lib.cpgm_credential(n.encode())
handle = lib.cpgm_create(get("CONTROLLER_PLUS_ENDPOINT"), get("CONTROLLER_PLUS_ROOM"), get("CONTROLLER_PLUS_HOST_TOKEN"))
print("created", str(handle > 0).lower(), "origin", get("CONTROLLER_PLUS_ORIGIN").decode(), flush=True)
seen = False
deadline = time.time() + 30
while time.time() < deadline:
    lib.cpgm_update(handle)
    if lib.cpgm_player_count(handle) >= 1:
        who = lib.cpgm_player_at_slot(handle, 0)
        if not seen: seen = True; print("joined", who.decode(), flush=True)
        if lib.cpgm_pressed(handle, who, 0) >= 1:
            print("pressed", who.decode(), flush=True); sys.exit(0)
    time.sleep(0.01)
sys.exit(3)

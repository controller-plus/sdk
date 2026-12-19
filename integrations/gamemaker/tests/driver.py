"""Stands in for the GameMaker runner: loads the extension library and calls its exports
the way GML does. Only doubles and UTF-8 strings cross the boundary, and the call
signatures come from the same functions.json that generates the extension descriptor.

Protocol: one JSON object per line on stdin {"id":1,"fn":"cpgm_axis","args":[1,"p1",0]},
one JSON object per line on stdout {"id":1,"result":0.8}. No other tool is needed."""
import ctypes
import json
import os
import sys

library_path, functions_path = sys.argv[1], sys.argv[2]
library = ctypes.CDLL(library_path)
table = {}
for entry in json.load(open(functions_path))["functions"]:
    function = getattr(library, entry["name"])
    function.argtypes = [ctypes.c_double if kind == "d" else ctypes.c_char_p for kind in entry["args"]]
    function.restype = ctypes.c_double if entry["returns"] == "d" else ctypes.c_char_p
    table[entry["name"]] = (function, entry)

for line in sys.stdin:
    request = json.loads(line)
    function, entry = table[request["fn"]]
    args = [float(a) if kind == "d" else str(a).encode() for a, kind in zip(request["args"], entry["args"])]
    result = function(*args)
    if entry["returns"] == "s":
        result = (result or b"").decode()
    sys.stdout.write(json.dumps({"id": request["id"], "result": result}) + "\n")
    sys.stdout.flush()

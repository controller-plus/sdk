"""Which relay a new room opens on: the one that answers this computer fastest.

controller.plus lists its relays at https://controller.plus/api/relays. create_relay_room asks all of
them at once and opens the room on the nearest, like createRoom in the JavaScript SDK."""
from __future__ import annotations

import http.client
import json
import queue
import re
import threading
import time
from urllib.parse import urlsplit
import urllib.request

BUILT_IN = "https://controller.plus"
DIRECTORY = BUILT_IN + "/api/relays"
LIST_SECONDS = 5.0
TRIES, TRY_SECONDS = 3, 2.0  # health checks per relay (the fastest counts) and the longest wait for one
MEASURE_SECONDS = 3.0        # the longest wait for all of them
LATE_SECONDS = 0.1           # how long the others have left once one relay has answered every check
TIE_SECONDS = 0.005          # this close to the fastest is a tie, and a tie goes to the default relay
MOST_RELAYS = 64
_ID = re.compile(r"[a-z0-9-]{1,32}")

_lock = threading.Lock()
_order: list[str] = []       # the relays measured once per program, nearest first


def _origin(value: object, scheme: str) -> str | None:
    """https://host[:port], the one form a listed relay may have."""
    if not isinstance(value, str) or len(value) > 200:
        return None
    try:
        url = urlsplit(value)
        port = url.port
    except ValueError:
        return None
    if url.scheme != scheme or not url.hostname or "@" in url.netloc or url.query or url.fragment or url.path not in ("", "/"):
        return None
    return f"{scheme}://{url.netloc.lower()}" if port is None or port > 0 else None


def _connect(origin: str, seconds: float) -> http.client.HTTPConnection:
    url = urlsplit(origin)
    kind = http.client.HTTPSConnection if url.scheme == "https" else http.client.HTTPConnection
    return kind(url.hostname or "", url.port, timeout=seconds)


def _get(connection: http.client.HTTPConnection, path: str) -> tuple[int, bytes]:
    connection.request("GET", path, headers={"Accept": "application/json", "User-Agent": "controller-plus-python"})
    response = connection.getresponse()
    return response.status, response.read(65537)


def _directory() -> tuple[list[str], str]:
    """The listed relays and the default one. Redirects are not followed."""
    url = urlsplit(DIRECTORY)
    connection = _connect(f"{url.scheme}://{url.netloc}", LIST_SECONDS)
    try:
        status, body = _get(connection, url.path)
    finally:
        connection.close()
    value = json.loads(body) if status == 200 and len(body) <= 65536 else None
    if not isinstance(value, dict) or value.get("v") != 1 or not isinstance(value.get("relays"), list):
        raise ValueError("not a relay list")
    listed: dict[str, str] = {}
    for entry in value["relays"][:MOST_RELAYS]:
        if isinstance(entry, dict) and isinstance(entry.get("id"), str) and _ID.fullmatch(entry["id"]):
            origin = _origin(entry.get("origin"), url.scheme)
            if origin and entry["id"] not in listed and origin not in listed.values():
                listed[entry["id"]] = origin
    if not listed:
        raise ValueError("no relay in the list")
    origins = list(listed.values())
    return origins, listed.get(str(value.get("default"))) or (BUILT_IN if BUILT_IN in origins else origins[0])


def _time(origin: str, answers: queue.SimpleQueue[tuple[str, float | None]], over: threading.Event) -> None:
    connection = _connect(origin, TRY_SECONDS)
    try:
        connection.connect()  # the handshake does not count
        for _ in range(TRIES):
            if over.is_set():
                break
            started = time.perf_counter()
            status, _body = _get(connection, "/relay/health")
            if status == 200:
                answers.put((origin, time.perf_counter() - started))
    except (OSError, ValueError, http.client.HTTPException):
        pass
    finally:
        connection.close()
        answers.put((origin, None))


def _measure() -> list[str]:
    """Every relay, nearest first and those that did not answer in time last. None when nothing answered."""
    if urllib.request.getproxies().get("https"):
        return []  # behind a proxy the times say nothing about the game's own connection
    try:
        listed, default = _directory()
    except (OSError, ValueError, http.client.HTTPException):
        return []
    if len(listed) == 1:
        return listed
    answers: queue.SimpleQueue[tuple[str, float | None]] = queue.SimpleQueue()
    over = threading.Event()
    for origin in listed:
        threading.Thread(target=_time, args=(origin, answers, over), daemon=True, name="controller-plus-relay").start()
    best: dict[str, float] = {}
    count = dict.fromkeys(listed, 0)
    running, until = len(listed), time.monotonic() + MEASURE_SECONDS
    while running:
        try:
            origin, seconds = answers.get(timeout=max(0.0, until - time.monotonic()))
        except queue.Empty:
            break
        if seconds is None:
            running -= 1
            continue
        best[origin] = min(seconds, best.get(origin, seconds))
        count[origin] += 1
        if count[origin] == TRIES:
            until = min(until, time.monotonic() + LATE_SECONDS)
    over.set()
    order = sorted(best, key=best.__getitem__)
    if not order:
        return []
    if default in best and best[default] - best[order[0]] <= TIE_SECONDS:
        order.remove(default)
        order.insert(0, default)
    return order + sorted((origin for origin in listed if origin not in best), key=lambda origin: origin != default)


def order() -> list[str]:
    """Relays for a new room, nearest first. Measured once per program; controller.plus when nothing answers."""
    with _lock:
        if not _order:
            _order.extend(_measure())
        return list(_order) or [BUILT_IN]


def failed(origin: str) -> None:
    """This relay did not take a room: the next room goes to another one."""
    with _lock:
        if origin in _order:
            _order.remove(origin)


def forget() -> None:
    """Two relays in a row did not answer, so it is probably this computer's connection: the next room measures again."""
    with _lock:
        _order.clear()

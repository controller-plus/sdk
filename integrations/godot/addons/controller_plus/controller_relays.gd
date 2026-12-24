extends Node
## Which relay a new room opens on. controller.plus lists its relays at https://controller.plus/api/relays. All of them
## are asked at once and the one that answers this computer fastest takes the room. The hub adds this node while it looks.

## Every relay, nearest first. Empty when nothing answered.
signal finished(order: PackedStringArray)

const LIST_TIME := 5.0         # seconds: the longest wait for the list,
const TRY_TIME := 2000         # milliseconds: for one health check,
const MEASURE_TIME := 3000     # and for all relays
const LATE_TIME := 100         # how long the others have left once one has answered every check
const TIE := 20                # answers are read once a frame: this close to the fastest is a tie, and a tie goes to the default relay
const TRIES := 3               # health checks per relay; the fastest counts
const MOST_RELAYS := 64

## Controller+ itself. Tests point it at this computer.
static var home: String = "https://controller.plus"
static var _known: PackedStringArray = []

var _probes: Array[Probe] = []
var _standard: String = ""
var _ends: int = 0

## The order found earlier in this run of the game, or empty. A copy: failed() changes the original.
static func known() -> PackedStringArray:
	return _known.duplicate()

## This relay did not take a room: the next room goes to another one.
static func failed(origin: String) -> void:
	var at: int = _known.find(origin)
	if at >= 0:
		_known.remove_at(at)

## Two relays in a row did not answer, so it is probably this computer's connection: the next room measures again.
static func forget() -> void:
	_known = PackedStringArray()

# One relay and the connection that is kept while it is asked. The connection is made before the clock starts.
class Probe:
	var origin: String
	var best: int = -1
	var answers: int = 0
	var over: bool = false
	var _client := HTTPClient.new()
	var _sent: int = 0
	var _began: int = Time.get_ticks_msec()
	var _asked: bool = false

	func start(url: String) -> void:
		origin = url
		var tls: bool = url.begins_with("https://")
		var authority: String = url.get_slice("://", 1)
		var port: int = 443 if tls else 80
		var colon: int = authority.rfind(":")
		if colon > authority.rfind("]"):
			port = authority.substr(colon + 1).to_int()
			authority = authority.substr(0, colon)
		over = _client.connect_to_host(authority.trim_prefix("[").trim_suffix("]"), port, TLSOptions.client() if tls else null) != OK

	func poll() -> void:
		if over:
			return
		_client.poll()
		var state: HTTPClient.Status = _client.get_status()
		if state == HTTPClient.STATUS_BODY or (_asked and state == HTTPClient.STATUS_CONNECTED):
			if _asked:
				_asked = false
				var took: int = Time.get_ticks_msec() - _sent
				if _client.get_response_code() != 200:
					over = true
					return
				best = took if best < 0 else mini(best, took)
				answers += 1
				over = answers == TRIES
			while _client.get_status() == HTTPClient.STATUS_BODY and not _client.read_response_body_chunk().is_empty():
				pass
		elif state == HTTPClient.STATUS_CONNECTED:
			_sent = Time.get_ticks_msec()
			_began = _sent
			_asked = _client.request(HTTPClient.METHOD_GET, "/relay/health", PackedStringArray(["Accept: application/json"])) == OK
			over = not _asked
		elif state not in [HTTPClient.STATUS_RESOLVING, HTTPClient.STATUS_CONNECTING, HTTPClient.STATUS_REQUESTING] or Time.get_ticks_msec() - _began > TRY_TIME:
			over = true

func _ready() -> void:
	set_process(false)
	process_mode = Node.PROCESS_MODE_ALWAYS
	var request := HTTPRequest.new()
	request.timeout = LIST_TIME
	request.max_redirects = 0
	request.body_size_limit = 65536
	add_child(request)
	request.request_completed.connect(_listed)
	if request.request(home + "/api/relays", PackedStringArray(["Accept: application/json"])) != OK:
		_finish.call_deferred(PackedStringArray())

func _listed(result: int, code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	var listed: PackedStringArray = _read_list(body.get_string_from_utf8()) if result == HTTPRequest.RESULT_SUCCESS and code == 200 else PackedStringArray()
	if listed.size() < 2:
		_finish(listed)
		return
	for origin: String in listed:
		var probe := Probe.new()
		probe.start(origin)
		_probes.append(probe)
	_ends = Time.get_ticks_msec() + MEASURE_TIME
	set_process(true)

# The relays with a plain origin of the same kind as home, and which of them is the default one.
func _read_list(text: String) -> PackedStringArray:
	var origins: PackedStringArray = []
	var ids: PackedStringArray = []
	var reader := JSON.new()
	if reader.parse(text) != OK or not reader.data is Dictionary:
		return origins
	var list: Dictionary = reader.data
	if not (list.get("v") is float or list.get("v") is int) or list.v != 1 or not list.get("relays") is Array:
		return origins
	var plain := RegEx.create_from_string("^" + home.get_slice("://", 0) + "://([a-z0-9.-]+|\\[[0-9a-f:]+\\])(:[0-9]{1,5})?$")
	var plain_id := RegEx.create_from_string("^[a-z0-9-]{1,32}$")
	for entry: Variant in list.relays:
		if not (entry is Dictionary and entry.get("id") is String and entry.get("origin") is String):
			continue
		if origins.size() == MOST_RELAYS or plain_id.search(entry.id) == null or plain.search(entry.origin) == null or entry.id in ids or entry.origin in origins:
			continue
		ids.append(entry.id)
		origins.append(entry.origin)
	if not origins.is_empty():
		_standard = home if home in origins else origins[0]
		if list.get("default") is String and list.default in ids:
			_standard = origins[ids.find(list.default)]
	return origins

func _process(_delta: float) -> void:
	var now: int = Time.get_ticks_msec()
	var waiting: bool = false
	for probe: Probe in _probes:
		probe.poll()
		waiting = waiting or not probe.over
		if probe.answers == TRIES:
			_ends = mini(_ends, now + LATE_TIME)
	if waiting and now < _ends:
		return
	set_process(false)
	var fastest: int = -1
	for probe: Probe in _probes:
		if probe.best >= 0 and (fastest < 0 or probe.best < fastest):
			fastest = probe.best
	if fastest < 0:
		_finish(PackedStringArray())
		return
	# The default relay first among those that did not answer in time, and in a tie.
	_probes.sort_custom(func(a: Probe, b: Probe) -> bool: return _rank(a, fastest) < _rank(b, fastest))
	var order: PackedStringArray = []
	for probe: Probe in _probes:
		order.append(probe.origin)
	_finish(order)

func _rank(probe: Probe, fastest: int) -> int:
	if probe.best < 0:
		return 1000000 if probe.origin == _standard else 1000001
	return -1 if probe.origin == _standard and probe.best - fastest <= TIE else probe.best

func _finish(order: PackedStringArray) -> void:
	_known = order
	finished.emit(order)

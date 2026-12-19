extends RefCounted
# Milliseconds in the receiving game's monotonic clock. The minimum still includes
# the fastest delivery delay; rhythm games should calibrate that remaining bias.
var points: Array[Dictionary] = []
var raw: float = 0
var source: float = 0
var arrival: float = 0
var sequence: float = 0
var has_sequence: bool = false
var wire_sequence: bool = false

func sample(at: float, received: float, seq: Variant = null, wire: bool = false) -> float:
	if seq != null and has_sequence and wire == wire_sequence:
		var difference: float = float(seq) - sequence
		if wire:
			difference = fposmod(difference, 65536.0)
			if difference >= 32768:
				difference = -1
		if difference <= 0:
			return received
	var next_raw: float = fposmod(at, 4294967296.0)
	var next_source: float = at
	if not points.is_empty():
		var delta: float = next_raw - raw
		if delta < -2147483648.0:
			delta += 4294967296.0
		elif delta > 2147483648.0:
			delta -= 4294967296.0
		next_source = source + delta
		if delta < 0 or received < arrival or absf(received - arrival - delta) > 1000:
			points.clear()
			next_source = at
	raw = next_raw
	source = next_source
	arrival = received
	sequence = float(seq) if seq != null else 0.0
	has_sequence = seq != null
	wire_sequence = wire
	while not points.is_empty() and received - float(points[0].received) > 10000:
		points.pop_front()
	points.append({"received": received, "offset": received - source})
	if points.size() > 128:
		points.pop_front()
	return minf(received, source + float(read().offsetMs))

func read() -> Dictionary:
	if points.is_empty():
		return {}
	var offsets: Array[float] = []
	for point: Dictionary in points:
		offsets.append(point.offset)
	offsets.sort()
	return {"offsetMs": offsets[0], "jitterMs": offsets[int(ceil((offsets.size() - 1) * 0.9))] - offsets[0], "samples": offsets.size()}

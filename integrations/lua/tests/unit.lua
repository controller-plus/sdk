-- Offline checks of the Lua layer with a FAKE native backend (synthetic: no network, no
-- native library). Real wire behaviour is covered by session.test.mjs.
-- usage: luajit tests/unit.lua   (any Lua 5.1+ also runs the JSON part)
local root = (arg and arg[0] or ""):gsub("tests/unit.lua$", "")
package.path = root .. "?.lua;" .. root .. "?/init.lua;" .. package.path
local cp = require("controller_plus")
local json = cp.json
local passed, failed = 0, 0
local function check(name, ok, detail)
  if ok then passed = passed + 1 else failed = failed + 1; print("FAIL " .. name .. (detail and (": " .. tostring(detail)) or "")) end
end
local function raises(fn, pattern) local ok, err = pcall(fn); return not ok and tostring(err):find(pattern, 1, true) ~= nil, err end

-- json
check("json object keys sorted", json.encode({ b = 1, a = { 1, 2 } }) == '{"a":[1,2],"b":1}')
check("json empty array marker", json.encode(json.array()) == "[]")
check("json null", json.encode({ a = json.null }) == '{"a":null}')
check("json escapes", json.encode("a\"\n\1") == '"a\\"\\n\\u0001"')
check("json unicode kept", json.encode("é") == '"é"')
check("json rejects bad utf8", json.encode("\255") == nil)
check("json rejects nan", json.encode(0 / 0) == nil)
check("json rejects inf", json.encode({ x = math.huge }) == nil)
check("json rejects function", json.encode({ x = print }) == nil)
check("json rejects mixed table", json.encode({ 1, 2, x = 3 }) == nil)
check("json rejects sparse array", json.encode({ [1] = 1, [3] = 3 }) == nil)
local deep = {}; local cur = deep; for _ = 1, 40 do cur.a = {}; cur = cur.a end
check("json depth bound", json.encode(deep) == nil)
check("json size bound", json.encode(string.rep("x", 300000)) == nil)
check("json integers", json.encode({ 3, 1.5, -2 }) == "[3,1.5,-2]")

-- actions
check("action unknown button", raises(function() cp.actions{ a = "turbo" } end, "unknown button"))
check("action needs a button", raises(function() cp.actions{ a = {} } end, "needs a button"))

-- a fake backend with scripted events
local sent, script, live = {}, {}, { ready = false, roster = {}, state = {}, presses = {} }
local Raw = {}; Raw.__index = Raw
function Raw:poll() return table.remove(script, 1) end
function Raw:ready() return live.ready end
function Raw:roster() return live.roster end
function Raw:state(id, into)
  local s = live.state[id]
  for i = 1, 20 do into[i] = s and s[i] or 0 end
  return s ~= nil
end
function Raw:presses(id, b) local n = (live.presses[id] or {})[b] or 0; if live.presses[id] then live.presses[id][b] = nil end; return n end
function Raw:movement(id) local s = live.state[id]; return s and s[1] or 0, s and s[2] or 0 end
function Raw:join_url() return "https://example.invalid/join" end
function Raw:close() sent[#sent + 1] = "close" end
for _, m in ipairs({ "cue", "rumble", "stop_feedback", "view", "instruments", "patch_surface", "state_public", "remove", "end_room" }) do
  Raw[m] = function(_, ...) sent[#sent + 1] = { m, ... }; return true end
end
cp.use({ name = "fake", open_credentials = function() return setmetatable({}, Raw) end })
local session = assert(cp.open{ credentials = { endpoint = "ws://127.0.0.1:1/ws", room = "R", hostToken = "t" },
  actions = cp.actions{ jump = { "south", "east" }, start = "start" } })
check("starts connecting", session.status == "connecting")

local function frame(events) for _, e in ipairs(events) do script[#script + 1] = e end return session:poll() end
live.ready = true
live.roster = { { id = "p1", name = "Ada", connected = true }, { id = "p2", name = "Bo", connected = false } }
live.state.p1 = { 0.5, -0.25, 0, 0, [5] = 0, [6] = 0 }
live.presses.p1 = { [0] = 1, [1] = 2 }
local events = frame({ { type = "welcome" }, { type = "ready" }, { type = "join", id = "p1", name = "Ada" } })
check("ready status", session.status == "ready")
check("event carries the player", events[3].player and events[3].player.id == "p1")
check("reserved seat listed", #session:seats() == 2 and #session:connected() == 1)
check("action sums its buttons", session:pressed("p1", "jump") == 3)
check("button name works too", session:pressed("p1", "south") == 1)
check("pressed is stable within a frame", session:pressed("p1", "jump") == 3)
check("next poll has fresh counts", (frame({}) and session:pressed("p1", "jump")) == 0)
check("move", select(1, session:move("p1")) == 0.5 and select(2, session:move("p1")) == -0.25)
check("away seat is neutral", session:pressed("p2", "jump") == 0 and not session:down("p2", "jump") and select(1, session:move("p2")) == 0)
live.state.p1[5 + 1] = 0.7
frame({})
check("down uses half way", session:down("p1", "jump") and not session:down("p1", "start"))
check("unknown action raises", raises(function() session:pressed("p1", "dodge") end, "unknown action"))
check("bad id raises", raises(function() session:pressed(nil, "jump") end, "player id"))
check("bad axis raises", raises(function() session:axis("p1", "zz") end, "unknown axis"))

frame({ { type = "leave", id = "p1" } })
live.state.p1 = nil
frame({})
check("leave keeps the seat, not connected", session:player("p1") and not session:player("p1").connected)
check("away seat reads neutral", not session:down("p1", "jump"))
frame({ { type = "resumed", id = "p1", name = "Ada" } })
check("resumed reconnects the same record", session:player("p1").connected and #session:seats() == 2)
frame({ { type = "removed", id = "p2" } })
check("removed drops the seat", session:player("p2") == nil and #session:seats() == 1)
frame({ { type = "disconnected" } })
check("disconnect marks everyone away and reconnecting", session.status == "reconnecting" and #session:connected() == 0)
frame({ { type = "error", code = "unauthorized", message = "no", fatal = true } })
check("fatal error is final", session.status == "failed" and session.last_error.code == "unauthorized")

-- command validation (nothing invalid reaches the backend)
sent = {}
check("cue ok", session:cue("p1", "ui.confirm", { volume = 0.5 }) == true and #sent == 1)
check("cue volume range", select(2, session:cue("p1", "x", { volume = 2 })) == "invalid")
check("cue nan", select(2, session:cue("p1", "x", { volume = 0 / 0 })) == "invalid")
check("rumble range", select(2, session:rumble("p1", 2, 0, 100)) == "invalid")
check("rumble duration", select(2, session:rumble("p1", 0.5, 0.5, 60000)) == "invalid")
check("stop channel", select(2, session:stop_feedback("p1", "taste")) == "invalid")
check("view encodes a table", session:view("p1", { kind = "gamepad" }) == true and sent[#sent][3] == '{"kind":"gamepad"}')
check("view rejects unencodable", select(2, session:view("p1", { f = print })) == "invalid")
check("player record accepted as id", session:rumble(session:player("p1"), 0.1, 0.1, 50) == true)
session:close(); session:close()
check("close once", #(function() local n = {} for _, x in ipairs(sent) do if x == "close" then n[#n + 1] = x end end return n end)() == 1)
check("commands after close", select(2, session:cue("p1", "ui.confirm")) == "closed")
check("poll after close is empty", #session:poll() == 0 and session.status == "closed")

-- credentials guard
cp.use({ open_credentials = function() error("must not be reached") end })
check("credentials required", select(2, cp.open{ credentials = "" }) ~= nil)

print(string.format("unit: %d passed, %d failed", passed, failed))
os.exit(failed == 0 and 0 or 1)

-- A minimal game loop over the public Lua API, used by session.test.mjs against a real
-- ControllerHost. Credentials: one JSON line on stdin. Output: one JSON line per observation.
-- usage: luajit probe.lua <stop file> [max seconds]
-- The module is also exercised in stock Lua, which has no LuaJIT FFI.
local has_ffi, ffi = pcall(require, "ffi")
local function wait_for_frame()
  if has_ffi then ffi.C.usleep(8000)
  else os.execute("sleep 0.02") end
end
if has_ffi then ffi.cdef("int usleep(unsigned usec);") end
local root = arg[0]:gsub("tests/probe.lua$", "")
package.path = root .. "?.lua;" .. root .. "?/init.lua;" .. package.path
if os.getenv("CP_MODULE_DIR") then package.cpath = os.getenv("CP_MODULE_DIR") .. "/?.so;" .. package.cpath end
local cp = require("controller_plus")
local stop_file, max_seconds = arg[1], tonumber(arg[2] or 60)

local function out(t) io.stdout:write(assert(cp.json.encode(t)), "\n"); io.stdout:flush() end
local line = assert(cp.read_credentials(io.stdin))
local actions = cp.actions{ fire = { "south" }, alt = "east" }
local session, why = cp.open{ credentials = line, actions = actions, retry_ms = 200, backend = os.getenv("CP_BACKEND") }
if not session then out({ event = "open-failed", message = why }); os.exit(3) end
out({ event = "opened", backend = cp.backend_name() })

local held = {}
local started, frames = os.time(), 0
while os.time() - started < max_seconds do
  for _, e in ipairs(session:poll()) do
    if e.type == "input" then
      if e.recovered then out({ event = "input-recovered", id = e.id }) end
    elseif e.type == "player-event" then out({ event = e.type, id = e.id, name = e.event, payload = e.payload })
    elseif e.type ~= "roster" then
      out({ event = e.type, id = e.id, name = e.name, status = e.status, feedback_id = e.feedback_id,
        code = e.code, message = e.message, fatal = e.fatal, seat_count = #session:seats(),
        connected = #session:connected() })
    end
  end
  for _, p in ipairs(session:seats()) do
    local n = session:pressed(p.id, "fire")
    if n > 0 then
      out({ event = "press", id = p.id, count = n })
      session:cue(p.id, "ui.confirm", { volume = 0.5, request_id = "cue-" .. p.id .. "-" .. frames })
      session:rumble(p.id, 0.4, 0.2, 100, "rumble-" .. p.id .. "-" .. frames)
    end
    if session:pressed(p.id, "alt") > 0 then out({ event = "press-alt", id = p.id }) end
    local v = session:down(p.id, "fire")
    if v ~= (held[p.id] or false) then held[p.id] = v; out({ event = "held", id = p.id, down = v }) end
    if not p.connected and held[p.id] then held[p.id] = false; out({ event = "held", id = p.id, down = false }) end
  end
  frames = frames + 1
  if frames % 30 == 0 then
    local f = io.open(stop_file, "r")
    if f then f:close(); break end
  end
  wait_for_frame()
end
local last_error = session.last_error
session:close()
-- After close nothing is held and commands refuse.
local ok, reason = session:cue("x", "ui.confirm")
out({ event = "stopped", status = session.status, command_after_close = reason, last_error_code = last_error and last_error.code })

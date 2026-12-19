-- LuaJIT backend: calls the shared native session through the FFI. No network code here.
local ffi = require("ffi")
local BASE = (...):gsub("ffi_backend$", "")
local B = {}
B.name = "luajit-ffi"
local ABI = 1
local lib, C
local declared = false

local EVENT_NAMES = { "welcome", "ready", "roster", "join", "resumed", "leave", "removed", "input",
  "invitation", "player-event", "feedback-result", "motion", "view-result", "disconnected", "error" }
local FEEDBACK = { [0] = "played", "fallback", "unavailable", "rate_limited" }
local TILT = { [0] = "on", "off", "needs-permission", "denied", "unavailable" }
local VIEW = { [0] = "shown", "fallback", "unsupported" }
local RESULT = { [3] = "busy", [2] = "not_negotiated" }
local CHANNEL = { all = 0, sound = 1, vibration = 2 }
local EXT = ffi.os == "Windows" and ".dll" or ffi.os == "OSX" and ".dylib" or ".so"
local PREFIX = ffi.os == "Windows" and "" or "lib"

local function candidates(path)
  local list = {}
  if path then list[#list + 1] = path end
  local env = os.getenv("CONTROLLER_PLUS_LIBRARY")
  if env and env ~= "" then list[#list + 1] = env end
  -- Next to the game (the folder you run from) or the system's normal library path.
  list[#list + 1] = "./" .. PREFIX .. "controller_plus_session" .. EXT
  list[#list + 1] = "controller_plus_session"
  return list
end

--- Load the native session library. Returns true or false, reason.
function B.load(path)
  if lib then return true end
  local cdef = require(BASE .. "cdef")
  if not declared then ffi.cdef(cdef); declared = true end
  local errors = {}
  for _, name in ipairs(candidates(path)) do
    local ok, loaded = pcall(ffi.load, name)
    if ok then
      local version = loaded.cp_abi_version()
      if version ~= ABI then
        errors[#errors + 1] = name .. ": ABI " .. version .. " (this wrapper needs " .. ABI .. ")"
      else lib, C = loaded, loaded; return true end
    else errors[#errors + 1] = tostring(loaded):match("^[^\n]*") end
  end
  return false, "Could not load the Controller+ native session library. Build it (see the README) and set CONTROLLER_PLUS_LIBRARY.\n  "
    .. table.concat(errors, "\n  ")
end

function B.abi_version() return tonumber(C.cp_abi_version()) end

local function result(code)
  code = tonumber(code)
  if code == 1 then return true end
  return false, RESULT[code] or code == 0 and "not_ready" or "invalid"
end

local function str(array) return ffi.string(array) end

local ERRSIZE = 256
local Raw = {}
Raw.__index = Raw

--- options: ca_file, input_timeout, retry_ms, reconnect (bool), features (bitmask)
function B.open_credentials(json, options)
  options = options or {}
  local base = ffi.new("cp_options[1]")
  C.cp_options_init(base)
  if options.ca_file then base[0].ca_file = options.ca_file end
  if options.input_timeout then base[0].input_timeout_seconds = options.input_timeout end
  if options.retry_ms then base[0].retry_delay_ms = options.retry_ms end
  if options.reconnect ~= nil then base[0].reconnect = options.reconnect and 1 or 0 end
  if options.features then base[0].features = options.features end
  local err = ffi.new("char[?]", ERRSIZE)
  local handle = C.cp_session_open_credentials(json, #json, base, err, ERRSIZE)
  if handle == nil then return nil, str(err) end
  local self = setmetatable({ keep = options, h = handle, event = ffi.new("cp_event[1]"), state_buf = ffi.new("tr_state[1]"),
    move_buf = ffi.new("float[2]"), url_buf = ffi.new("char[?]", 2049) }, Raw)
  -- Safety net only: call close() so the thread stops at a known point.
  self.guard = ffi.gc(ffi.new("char[1]"), function() if self.h ~= nil then C.cp_session_close(self.h); self.h = nil end end)
  return self
end

function Raw:close()
  if self.h ~= nil then
    local handle = self.h
    self.h = nil
    C.cp_session_close(handle)
  end
end

function Raw:poll()
  if self.h == nil then return nil end
  local ev = self.event
  if C.cp_session_poll(self.h, ev) ~= 1 then return nil end
  local e, t = ev[0], tonumber(ev[0].type)
  local out = { type = EVENT_NAMES[t] or "unknown" }
  if t == 4 or t == 5 or t == 6 or t == 7 or t == 8 or t == 10 or t == 11 or t == 12 or t == 13 then
    out.id = str(e.player_id)
  end
  if t == 4 or t == 5 then out.name = str(e.name) end
  if t == 8 then out.recovered = e.recovered ~= 0; out.time_ms = tonumber(e.time_ms) end
  if t == 10 then
    out.event, out.name = str(e.event), str(e.name)
    out.payload = e.payload_json ~= nil and ffi.string(e.payload_json, e.payload_length) or "{}"
  elseif t == 11 then out.feedback_id, out.status = str(e.feedback_id), FEEDBACK[tonumber(e.feedback_status)]
  elseif t == 12 then out.tilt, out.receiving = TILT[tonumber(e.tilt)], e.receiving ~= 0
  elseif t == 13 then out.view_id, out.status = str(e.view_id), VIEW[tonumber(e.view_status)]
  elseif t == 15 then out.code, out.message, out.fatal = str(e.code), str(e.message), e.fatal ~= 0 end
  return out
end

function Raw:ready() return self.h ~= nil and C.cp_session_ready(self.h) ~= 0 end
function Raw:features() return self.h ~= nil and tonumber(C.cp_session_features(self.h)) or 0 end

--- Array of { id, name, connected } copied out of the native roster.
function Raw:roster()
  local out = {}
  if self.h == nil then return out end
  local roster = C.cp_session_roster(self.h)
  if roster == nil then return out end
  for i = 0, tonumber(roster.count) - 1 do
    local p = roster.players[i]
    out[#out + 1] = { id = str(p.id), name = str(p.name), connected = p.connected ~= 0 }
  end
  return out
end

--- Fills `into` (20 numbers: 4 axes then 16 buttons) and returns true when the seat is live.
function Raw:state(id, into)
  local s = self.state_buf
  local live = self.h ~= nil and C.cp_session_state(self.h, id, s) == 1
  for i = 0, 3 do into[i + 1] = live and s[0].axes[i] or 0 end
  for i = 0, 15 do into[i + 5] = live and s[0].buttons[i] or 0 end
  return live
end

function Raw:presses(id, button)
  return self.h ~= nil and tonumber(C.cp_session_presses(self.h, id, button)) or 0
end

function Raw:movement(id)
  if self.h == nil or C.cp_session_movement(self.h, id, self.move_buf) ~= 1 then return 0, 0 end
  return self.move_buf[0], self.move_buf[1]
end

function Raw:clock(id)
  local e = ffi.new("tr_clock_estimate[1]")
  if self.h == nil or C.cp_session_clock(self.h, id, e) ~= 1 then return nil end
  return { offset_ms = e[0].offset_ms, jitter_ms = e[0].jitter_ms, samples = tonumber(e[0].samples) }
end

function Raw:join_url()
  if self.h == nil then return nil end
  local n = C.cp_session_join_url(self.h, self.url_buf, 2049)
  if n <= 0 then return nil end
  return ffi.string(self.url_buf, n)
end

function Raw:cue(id, cue, volume, request_id) return result(C.cp_session_cue(self.h, id, cue, volume, request_id)) end
function Raw:rumble(id, low, high, ms, request_id) return result(C.cp_session_rumble(self.h, id, low, high, ms, request_id)) end
function Raw:stop_feedback(id, channel) return result(C.cp_session_stop_feedback(self.h, id, CHANNEL[channel])) end
function Raw:view(id, json) return result(C.cp_session_view(self.h, id, json, #json)) end
function Raw:instruments(id, json) return result(C.cp_session_instruments(self.h, id, json, #json)) end
function Raw:patch_surface(id, json) return result(C.cp_session_patch_surface(self.h, id, json, #json)) end
function Raw:state_public(json) return result(C.cp_session_state_public(self.h, json, #json)) end
function Raw:remove(id) return result(C.cp_session_remove(self.h, id)) end
function Raw:end_room() return result(C.cp_session_end_room(self.h)) end

--- Relay room: blocking HTTPS call. Returns a room table (token inside is private) or nil, reason.
function B.create_room(options)
  local o = ffi.new("cp_room_options[1]")
  C.cp_room_options_init(o)
  if options.relay then o[0].relay = options.relay end
  o[0].game_id, o[0].game_name = options.game_id, options.game_name
  if options.max_players then o[0].max_players = options.max_players end
  if options.ca_file then o[0].ca_file = options.ca_file end
  local room = ffi.new("cp_room[1]")
  local err = ffi.new("char[?]", ERRSIZE)
  if C.cp_room_create(o, room, err, ERRSIZE) ~= 1 then return nil, str(err) end
  local json = require(BASE .. "json")
  local credentials = json.encode({ endpoint = str(room[0].endpoint), room = str(room[0].room),
    hostToken = str(room[0].host_token), joinURL = str(room[0].join_url) })
  local result_table = { join_url = str(room[0].join_url), join_code = str(room[0].join_code),
    expires = str(room[0].expires), qr_svg = room[0].qr_svg ~= nil and ffi.string(room[0].qr_svg) or nil,
    credentials = credentials }
  C.cp_room_free(room)
  return result_table
end

return B

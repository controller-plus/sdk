-- Controller+ for Lua games: phones as game controllers, owned by stable player ID.
--
--   local cp = require("controller_plus")
--   local session = assert(cp.open{ credentials = json_text })
--   -- once per frame:
--   for _, event in ipairs(session:poll()) do ... end
--   if session:pressed(id, "jump") > 0 then ... end
--
-- The native session library owns the WebSocket, TLS, the handshake, reconnects, the
-- roster and the press counting. This file is only the Lua face of it.
local NAME = ...
local json = require(NAME .. ".json")

local M = { json = json, version = "0.40.7" }

M.buttons = { south = 0, east = 1, west = 2, north = 3, l1 = 4, r1 = 5, l2 = 6, r2 = 7, select = 8,
  start = 9, l3 = 10, r3 = 11, up = 12, down = 13, left = 14, right = 15 }
local AXES = { lx = 1, ly = 2, rx = 3, ry = 4 }
local HELD = 0.5
-- Extension bits for the optional features argument (same as the C header).
M.features = { input_time = 1, surface_patch = 2, motion_state = 4, view_result = 8 }

local backend, backend_error

--- Plug in your own native binding instead of loading one. `raw` must provide the same
-- functions as controller_plus/ffi_backend.lua (open_credentials, and on its handle: poll,
-- ready, roster, state, presses, movement, join_url, cue, rumble, ..., close). Used by the
-- C module, by engines that embed the native session themselves, and by offline tests.
function M.use(raw)
  backend = raw
  return true
end

--- Name of the loaded runtime: "luajit-ffi", "lua-c-module" or nil.
function M.backend_name() return backend and backend.name end

--- Choose and load the native runtime. open() calls this for you.
-- opts.backend: "ffi" (LuaJIT) or "module" (the C module for other Lua versions).
function M.load(opts)
  opts = opts or {}
  if backend then return true end
  local ok_ffi = false
  if opts.backend ~= "module" then
    local ok, ffi_backend = pcall(require, NAME .. ".ffi_backend")
    if ok then
      local loaded, why = ffi_backend.load(opts.library)
      if loaded then backend = ffi_backend; return true end
      backend_error = why
    else backend_error = "LuaJIT ffi is not available in this Lua." end
    ok_ffi = true
  end
  if opts.backend ~= "ffi" then
    local ok, core = pcall(require, "controller_plus_core")
    if ok then
      local loaded, why = core.load(opts.library)
      if loaded then
        backend = core
        -- The module returns the room's raw fields; shape them like the FFI backend does.
        if core.create_room_raw and not core.create_room then
          core.create_room = function(options)
            local raw, why = core.create_room_raw(options)
            if not raw then return nil, why end
            local credentials = json.encode({ endpoint = raw.endpoint, room = raw.room, hostToken = raw.host_token, joinURL = raw.join_url })
            return { join_url = raw.join_url, join_code = raw.join_code, expires = raw.expires, qr_svg = raw.qr_svg, credentials = credentials }
          end
        end
        return true
      end
      backend_error = why
    elseif not ok_ffi then backend_error = "The controller_plus_core C module is not installed: " .. tostring(core) end
  end
  return false, backend_error
end

-- ---------------------------------------------------------------- actions

local Actions = {}
Actions.__index = Actions

--- Name what the player does, not which button does it: cp.actions{ jump = "south", fire = {"west", "r2"} }
function M.actions(map)
  local out = setmetatable({ map = {} }, Actions)
  for action, buttons in pairs(map) do
    if type(action) ~= "string" then error("action names must be strings", 2) end
    if type(buttons) == "string" then buttons = { buttons } end
    local list = {}
    for _, name in ipairs(buttons) do
      if M.buttons[name] == nil then error("unknown button '" .. tostring(name) .. "' for action '" .. action .. "'", 2) end
      list[#list + 1] = M.buttons[name]
    end
    if #list == 0 then error("action '" .. action .. "' needs a button", 2) end
    out.map[action] = list
  end
  return out
end

-- ---------------------------------------------------------------- session

local Session = {}
Session.__index = Session

local function id_of(self, who)
  if type(who) == "table" then who = who.id end
  if type(who) ~= "string" or who == "" then error("expected a player id (string) or a player", 3) end
  return who
end

local function new_player(id, order)
  return { id = id, name = "", connected = false, order = order }
end

local function neutral_frame()
  return { s = {}, move = { 0, 0 }, presses = {} }
end

--- Open a host session. opts.credentials is the JSON text of ControllerHost.credentials()
-- (a string) or a table { endpoint, room, hostToken, joinURL }.
-- Other options: actions, library, backend, ca_file (extra PEM trust file for wss),
-- input_timeout (seconds), retry_ms, reconnect (default true), features (bit mask).
-- Returns the session, or nil and a message that never contains the host token.
function M.open(opts)
  if type(opts) ~= "table" then error("cp.open expects an options table", 2) end
  local ok, why = M.load(opts)
  if not ok then return nil, why end
  local credentials = opts.credentials
  if type(credentials) == "table" then
    local text, err = json.encode({ endpoint = credentials.endpoint, room = credentials.room,
      hostToken = credentials.hostToken or credentials.host_token,
      joinURL = credentials.joinURL or credentials.join_url })
    if not text then return nil, "credentials: " .. tostring(err) end
    credentials = text
  end
  if type(credentials) ~= "string" or #credentials == 0 or #credentials > 16384 then
    return nil, "credentials must be the JSON text of ControllerHost.credentials()"
  end
  local raw, err = backend.open_credentials(credentials, opts)
  if not raw then return nil, err end
  return setmetatable({ raw = raw, players = {}, by_id = {}, order = 0, actions = opts.actions,
    status = "connecting", frame = {}, closed = false, last_error = nil }, Session)
end

--- Create a relay room (a blocking HTTPS call) and open the host session on it.
-- Returns session, room where room.join_url and room.qr_svg are for players.
function M.open_room(opts)
  local ok, why = M.load(opts)
  if not ok then return nil, why end
  local room, err = backend.create_room(opts)
  if not room then return nil, err end
  local o = {}
  for k, v in pairs(opts) do o[k] = v end
  o.credentials = room.credentials
  local session, open_err = M.open(o)
  room.credentials = nil
  if not session then return nil, open_err end
  return session, room
end

--- Read one credentials line (as the example launcher writes it) from a file such as io.stdin.
function M.read_credentials(file)
  local line = file:read("*l")
  if not line or #line == 0 or #line > 16384 then return nil, "no credentials received" end
  return line
end

function Session:player(who)
  return self.by_id[id_of(self, who)]
end

--- Seats in join order. A seat whose phone is away stays listed with connected = false.
function Session:seats() return self.players end

--- Only the seats whose phone is connected now.
function Session:connected()
  local out = {}
  for _, p in ipairs(self.players) do if p.connected then out[#out + 1] = p end end
  return out
end

function Session:_ensure(id)
  local p = self.by_id[id]
  if not p then
    self.order = self.order + 1
    p = new_player(id, self.order)
    self.by_id[id] = p
    self.players[#self.players + 1] = p
  end
  return p
end

function Session:_drop(id)
  local p = self.by_id[id]
  if not p then return end
  self.by_id[id] = nil
  for i, q in ipairs(self.players) do if q == p then table.remove(self.players, i) break end end
  self.frame[id] = nil
end

function Session:_sync_roster()
  local seen = {}
  for _, r in ipairs(self.raw:roster()) do
    local p = self:_ensure(r.id)
    p.name, p.connected = r.name, r.connected
    seen[r.id] = true
  end
  if self.status == "ready" or self.raw:ready() then
    for id in pairs(self.by_id) do if not seen[id] then self:_drop(id) end end
  end
end

--- Call once per frame (love.update). Returns a list of events, each { type = ..., player = ...}:
-- ready, join, resumed, leave, removed, input, invitation, player-event, feedback-result,
-- motion, view-result, disconnected, error. Press counts and held state are read AFTER the
-- events are applied; they describe the time since the previous poll.
function Session:poll()
  local events = {}
  if self.closed then return events end
  local roster_changed = false
  while true do
    local e = self.raw:poll()
    if not e then break end
    if e.type == "ready" then self.status = "ready"; roster_changed = true
    elseif e.type == "roster" then roster_changed = true
    elseif e.type == "join" or e.type == "resumed" then
      local p = self:_ensure(e.id)
      p.connected = true
      if e.name and e.name ~= "" then p.name = e.name end
      e.player = p
    elseif e.type == "leave" then
      local p = self.by_id[e.id]
      if p then p.connected = false; self.frame[e.id] = nil end
      e.player = p
    elseif e.type == "removed" then
      e.player = self.by_id[e.id]
      self:_drop(e.id)
    elseif e.type == "disconnected" then
      self.status = self.status == "failed" and "failed" or "reconnecting"
      for _, p in ipairs(self.players) do p.connected = false end
      self.frame = {}
    elseif e.type == "error" then
      self.last_error = { code = e.code, message = e.message, fatal = e.fatal }
      if e.fatal then self.status = "failed" end
    elseif e.id then e.player = self.by_id[e.id] end
    events[#events + 1] = e
  end
  if roster_changed then self:_sync_roster() end
  self:_snapshot()
  return events
end

function Session:_snapshot()
  self.frame = {}
  if not self.raw:ready() then return end
  for _, p in ipairs(self.players) do
    if p.connected then
      local f = neutral_frame()
      if self.raw:state(p.id, f.s) then
        f.move[1], f.move[2] = self.raw:movement(p.id)
        for b = 0, 15 do
          local n = self.raw:presses(p.id, b)
          if n > 0 then f.presses[b] = n end
        end
        self.frame[p.id] = f
      end
    end
  end
end

local function buttons_for(self, name)
  local direct = M.buttons[name]
  if direct then return { direct } end
  local map = self.actions and self.actions.map[name]
  if not map then error("unknown action or button '" .. tostring(name) .. "'", 3) end
  return map
end

--- Presses since the last poll. `name` is an action (from cp.actions) or a button name.
-- Holding a button never counts again, and neither does a button already held when the
-- game's host connection came back. (A phone that rejoins its seat starts neutral on the wire,
-- so pressing after it returns is an ordinary press.)
function Session:pressed(who, name)
  local f = self.frame[id_of(self, who)]
  local total = 0
  for _, b in ipairs(buttons_for(self, name)) do
    if f then total = total + (f.presses[b] or 0) end
  end
  return total
end

--- True while any button of the action is held (analog triggers count past half way).
function Session:down(who, name)
  local f = self.frame[id_of(self, who)]
  if not f then return false end
  for _, b in ipairs(buttons_for(self, name)) do
    if f.s[5 + b] >= HELD then return true end
  end
  return false
end

--- Raw button value 0..1 (0 when the seat is away).
function Session:button(who, name)
  local b = M.buttons[name]
  if not b then error("unknown button '" .. tostring(name) .. "'", 2) end
  local f = self.frame[id_of(self, who)]
  return f and f.s[5 + b] or 0
end

--- Stick value -1..1: "lx", "ly", "rx", "ry". Neutral (0) when the seat is away.
function Session:axis(who, name)
  local a = AXES[name]
  if not a then error("unknown axis '" .. tostring(name) .. "' (lx, ly, rx, ry)", 2) end
  local f = self.frame[id_of(self, who)]
  return f and f.s[a] or 0
end

--- Left stick plus d-pad as a movement vector in -1..1 (x right, y down). 0, 0 when away.
function Session:move(who)
  local f = self.frame[id_of(self, who)]
  if not f then return 0, 0 end
  return f.move[1], f.move[2]
end

--- The invitation to show players (a link or QR source). Never the host token.
function Session:join_url() return self.raw:join_url() end
function Session:ready() return not self.closed and self.raw:ready() end
function Session:clock(who) return self.raw:clock(id_of(self, who)) end

-- ---------------------------------------------------------------- commands
-- Every command returns true, or false and a reason: not_ready, invalid, not_negotiated,
-- busy, closed. true means the frame left the socket, not that the phone obeyed it.

local function finite(n) return type(n) == "number" and n == n and n > -math.huge and n < math.huge end

local function guard(self, who)
  if self.closed then return nil, "closed" end
  return id_of(self, who)
end

function Session:cue(who, cue, opts)
  opts = opts or {}
  local id, why = guard(self, who)
  if not id then return false, why end
  local volume = opts.volume == nil and 1 or opts.volume
  if type(cue) ~= "string" or cue == "" or not finite(volume) or volume < 0 or volume > 1 then return false, "invalid" end
  return self.raw:cue(id, cue, volume, opts.request_id)
end

function Session:rumble(who, low, high, duration_ms, request_id)
  local id, why = guard(self, who)
  if not id then return false, why end
  if not (finite(low) and finite(high) and finite(duration_ms)) or low < 0 or low > 1 or high < 0 or high > 1
    or duration_ms < 0 or duration_ms > 5000 then return false, "invalid" end
  return self.raw:rumble(id, low, high, math.floor(duration_ms), request_id)
end

function Session:stop_feedback(who, channel)
  local id, why = guard(self, who)
  if not id then return false, why end
  channel = channel or "all"
  if channel ~= "all" and channel ~= "sound" and channel ~= "vibration" then return false, "invalid" end
  return self.raw:stop_feedback(id, channel)
end

local function with_json(self, who, value, method)
  local id, why = guard(self, who)
  if not id then return false, why end
  local text = value
  if type(value) ~= "string" then
    local err
    text, err = json.encode(value)
    if not text then return false, "invalid" end
  end
  return self.raw[method](self.raw, id, text)
end

--- Replace a phone's private view (a table, or JSON text).
function Session:view(who, view) return with_json(self, who, view, "view") end
--- Patch the phone's game readout: { lcd = {"TITLE", "line"}, rpm = 0.5, ... }; json.null deletes a field.
function Session:instruments(who, patch) return with_json(self, who, patch, "instruments") end
function Session:patch_surface(who, patch) return with_json(self, who, patch, "patch_surface") end

--- Publish public game state to every phone (a table, or JSON text).
function Session:publish(value)
  if self.closed then return false, "closed" end
  local text = value
  if type(value) ~= "string" then
    local err
    text, err = json.encode(value)
    if not text then return false, "invalid" end
  end
  return self.raw:state_public(text)
end

--- Free a seat for good (the player's progress should be dropped on the removed event).
function Session:remove(who)
  local id, why = guard(self, who)
  if not id then return false, why end
  return self.raw:remove(id)
end

--- Relay rooms: end the room now.
function Session:end_room()
  if self.closed then return false, "closed" end
  return self.raw:end_room()
end

--- Release all input, stop the connection thread. Safe to call twice (love.quit calls it).
function Session:close()
  if self.closed then return end
  self.closed = true
  self.status = "closed"
  self.frame = {}
  for _, p in ipairs(self.players) do p.connected = false end
  self.raw:close()
end

return M

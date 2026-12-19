-- LuaJIT FFI check of the plain C ABI. Usage: luajit probe.lua <include dir of core> <include dir of session> <library>
-- Credentials JSON arrives on stdin (first line). Prints what the C session reports.
local ffi = require("ffi")
local core_dir, session_dir, library = arg[1], arg[2], arg[3]
local function cdef(path)
  local f = assert(io.open(path, "rb")); local text = f:read("*a"); f:close()
  -- ffi.cdef has no preprocessor: substitute the header's #define sizes, then drop the # lines.
  for name, value in pairs({ TR_MAX_DEVICES = 32, TR_ID_SIZE = 64, TR_NAME_SIZE = 128, CP_CODE_SIZE = 48, CP_MESSAGE_SIZE = 192, CP_URL_SIZE = 2049 }) do
    text = text:gsub("%f[%w_]" .. name .. "%f[^%w_]", tostring(value))
  end
  text = text:gsub("#[^\n]*", ""):gsub('extern "C" {', ""):gsub("CP_API ", ""):gsub("\n}\n", "\n")
  ffi.cdef(text)
end
cdef(core_dir .. "/controller_plus.h")
cdef(session_dir .. "/controller_plus_session.h")
local lib = ffi.load(library)
assert(lib.cp_abi_version() == 1)
local credentials = io.read("*l")
local options = ffi.new("cp_options[1]"); lib.cp_options_init(options)
options[0].retry_delay_ms = 200
local err = ffi.new("char[256]")
local s = lib.cp_session_open_credentials(credentials, #credentials, options, err, 256)
credentials = nil
if s == nil then print("LUA_OPEN_FAILED " .. ffi.string(err)); os.exit(2) end
print("LUA_OPENED")
local event, state = ffi.new("cp_event[1]"), ffi.new("tr_state[1]")
local names = { [4] = "JOIN", [2] = "READY", [6] = "LEAVE", [7] = "REMOVED", [5] = "RESUMED" }
local running = true
local pending_line = nil
local stdin_ok = io.stdin:setvbuf("no")
local clock = os.clock
local deadline = nil
while running do
  while lib.cp_session_poll(s, event) == 1 do
    local e = event[0]
    if names[tonumber(e.type)] then print("LUA_" .. names[tonumber(e.type)] .. " " .. ffi.string(e.player_id)) end
    if tonumber(e.type) == 4 and lib.cp_session_cue(s, e.player_id, "game.hit", 0.5, "lua-1") == 1 then print("LUA_CUE_SENT") end
  end
  for _, id in ipairs({ "p1", "p2" }) do
    local n = lib.cp_session_presses(s, id, 0)
    if n > 0 then print("LUA_PRESS " .. id .. " " .. tonumber(n)) end
    if lib.cp_session_state(s, id, state) == 1 and state[0].axes[0] > 0.5 then print("LUA_RIGHT " .. id) end
  end
  io.stdout:flush()
  os.execute("sleep 0.005")
  if io.open(arg[4] or "/nonexistent", "r") then running = false end -- stop file written by the test
end
lib.cp_session_close(s)
print("LUA_CLOSED")

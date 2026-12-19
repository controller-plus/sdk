-- Compares the hand-copied ffi.cdef with the real headers: compiles a tiny C program that
-- prints sizeof/offsetof and checks LuaJIT sees the same numbers.
-- usage: luajit tests/check_layout.lua <include dir with controller_plus.h> <include dir with controller_plus_session.h> <scratch dir>
local ffi = require("ffi")
local root = arg[0]:gsub("tests/check_layout.lua$", "")
package.path = root .. "?.lua;" .. root .. "?/init.lua;" .. package.path
local core_inc, session_inc, scratch = arg[1], arg[2], arg[3]
assert(core_inc and session_inc and scratch, "usage: check_layout.lua <core include> <session include> <scratch dir>")
ffi.cdef(require("controller_plus.cdef"))

local checks = {
  { "tr_state", {"axes", "buttons"} }, { "tr_player", {"id", "name", "connected"} }, { "tr_roster", {"players", "count"} },
  { "tr_clock_estimate", {"offset_ms", "jitter_ms", "samples"} },
  { "cp_options", {"struct_size", "endpoint", "room", "host_token", "join_url", "ca_file", "input_timeout_seconds", "retry_delay_ms", "reconnect", "features"} },
  { "cp_event", {"type", "player_id", "name", "code", "message", "fatal", "recovered", "time_ms", "event", "payload_json", "payload_length", "feedback_id", "feedback_status", "tilt", "receiving", "view_id", "view_status"} },
  { "cp_room_options", {"struct_size", "relay", "game_id", "game_name", "max_players", "ca_file", "timeout_ms"} },
  { "cp_room", {"endpoint", "room", "host_token", "join_url", "join_code", "expires", "qr_svg"} },
}
local c = { '#include <stdio.h>', '#include <stddef.h>', '#include "controller_plus_session.h"', 'int main(void){' }
for _, item in ipairs(checks) do
  c[#c + 1] = string.format('printf("%s size %%zu\\n", sizeof(%s));', item[1], item[1])
  for _, field in ipairs(item[2]) do
    c[#c + 1] = string.format('printf("%s.%s %%zu\\n", offsetof(%s,%s));', item[1], field, item[1], field)
  end
end
c[#c + 1] = 'printf("enum CP_EVENT_ERROR %d\\n",(int)CP_EVENT_ERROR);printf("enum TR_RIGHT %d\\n",(int)TR_RIGHT);'
c[#c + 1] = 'printf("abi %u\\n",(unsigned)CP_ABI_VERSION);return 0;}'
local src, exe = scratch .. "/layout.c", scratch .. "/layout"
local f = assert(io.open(src, "w")); f:write(table.concat(c, "\n")); f:close()
assert(os.execute(string.format('cc -std=c99 -I"%s" -I"%s" "%s" -o "%s"', core_inc, session_inc, src, exe)) == 0, "compile failed")
local p = assert(io.popen('"' .. exe .. '"'))
local bad, count = 0, 0
for line in p:lines() do
  local name, value = line:match("^(%S+)%s+(.+)$")
  local mine
  if name == "enum" then
    local what, v = value:match("^(%S+) (%d+)$")
    mine = what == "CP_EVENT_ERROR" and ffi.new("cp_event_type", "CP_EVENT_ERROR") or ffi.new("tr_button", "TR_RIGHT")
    name, value = "enum " .. what, v; mine = tonumber(mine)
  elseif name == "abi" then mine = 1
  else
    local tname, field = name:match("^([%w_]+)%.([%w_]+)$")
    if tname then mine = ffi.offsetof(tname, field)
    else mine = ffi.sizeof(name:match("^([%w_]+)")) end
  end
  value = value:match("^size (%d+)$") or value
  count = count + 1
  if tonumber(value) ~= tonumber(mine) then bad = bad + 1; print("MISMATCH", name, "header", value, "cdef", mine) end
end
p:close()
os.remove(src); os.remove(exe)
print(string.format("layout: %d values compared, %d mismatches", count, bad))
os.exit(bad == 0 and count > 0 and 0 or 1)

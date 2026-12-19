-- Runs main.lua's love.load/update/draw/quit under LuaJIT with a recording stub of the few
-- `love` calls it uses. THIS IS NOT A LÖVE ENGINE RUN: it proves the game code and the native
-- session, not LÖVE's window, audio or image loading.
-- usage: luajit headless.lua <stop file> [max seconds]
-- Credentials: one JSON line on stdin. Output: JSON lines on stdout.
local ffi = require("ffi")
ffi.cdef([[int usleep(unsigned usec); typedef struct { long tv_sec; int tv_usec; } cp_timeval; int gettimeofday(cp_timeval *tv, void *tz);]])
local tv = ffi.new("cp_timeval[1]")
local function now() ffi.C.gettimeofday(tv, nil); return tonumber(tv[0].tv_sec) + tonumber(tv[0].tv_usec) / 1e6 end
local here = arg[0]:gsub("tests/headless.lua$", "")
local root = here .. "../../integrations/lua/"
package.path = here .. "?.lua;" .. root .. "?.lua;" .. root .. "?/init.lua;" .. package.path
local json = require("controller_plus.json")
local stop_file, max_seconds = arg[1], tonumber(arg[2] or 60)

local drawn = { calls = 0 }
local noop = function(...) drawn.calls = drawn.calls + 1 end
local gfx = setmetatable({}, { __index = function() return noop end })
local quit_requested = false
love = { filesystem = { getSource = function() return here:gsub("/$", "") end },
  graphics = gfx, event = { quit = function() quit_requested = true end } }
local api = dofile(here .. "main.lua")

local function out(value) io.stdout:write(assert(json.encode(value)), "\n"); io.stdout:flush() end
local ok, err = pcall(love.load)
if not ok then out({ fatal = tostring(err):gsub("hostToken\"?:%s*\"[^\"]*\"", "hostToken:<hidden>") }); os.exit(2) end
out({ event = "started" })
local frames, last, before = 0, "", now()
local started = os.time()
while not quit_requested and os.time() - started < max_seconds do
  local t = now()
  love.update(t - before)  -- real elapsed seconds, as LÖVE passes
  before = t
  love.draw()
  frames = frames + 1
  if frames % 3 == 0 then
    local text = json.encode(api.snapshot())
    if text ~= last then last = text; io.stdout:write(text, "\n"); io.stdout:flush() end
  end
  if frames % 30 == 0 then
    local f = io.open(stop_file, "r")
    if f then f:close(); break end
  end
  ffi.C.usleep(16000)
end
love.quit()
out({ event = "stopped", frames = frames, draw_calls = drawn.calls })

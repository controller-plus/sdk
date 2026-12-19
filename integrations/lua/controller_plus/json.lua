-- Strict JSON encoder for the views and patches a game sends. Encoding only: this
-- package never parses network JSON itself (the native session does that).
local M = {}
M.null = setmetatable({}, { __tostring = function() return "null" end })
local ARRAY = {}
local MAX_DEPTH, MAX_BYTES = 32, 262144

--- Mark a table as a JSON array even when empty.
function M.array(t) return setmetatable(t or {}, ARRAY) end

local escapes = { ['"'] = '\\"', ['\\'] = '\\\\', ['\b'] = '\\b', ['\f'] = '\\f',
  ['\n'] = '\\n', ['\r'] = '\\r', ['\t'] = '\\t' }

local function valid_utf8(s)
  local i, n = 1, #s
  while i <= n do
    local c = s:byte(i)
    local need = c < 0x80 and 0 or (c >= 0xC2 and c <= 0xDF) and 1 or (c >= 0xE0 and c <= 0xEF) and 2 or (c >= 0xF0 and c <= 0xF4) and 3 or nil
    if not need or i + need > n then return false end
    for j = 1, need do
      local d = s:byte(i + j)
      if d < 0x80 or d > 0xBF then return false end
    end
    if c == 0xE0 and s:byte(i + 1) < 0xA0 or c == 0xED and s:byte(i + 1) > 0x9F
      or c == 0xF0 and s:byte(i + 1) < 0x90 or c == 0xF4 and s:byte(i + 1) > 0x8F then return false end
    i = i + need + 1
  end
  return true
end

local function quote(s)
  if not valid_utf8(s) then error("string is not valid UTF-8", 0) end
  return '"' .. s:gsub('[%z\1-\31"\\\127]', function(c)
    return escapes[c] or string.format("\\u%04x", c:byte())
  end) .. '"'
end

local function number(n)
  if n ~= n or n == math.huge or n == -math.huge then error("NaN and infinity cannot be sent", 0) end
  if n == math.floor(n) and math.abs(n) < 2 ^ 53 then return string.format("%d", n) end
  return string.format("%.14g", n)
end

local function encode(v, depth, out)
  local t = type(v)
  if v == M.null then out[#out + 1] = "null"
  elseif t == "string" then out[#out + 1] = quote(v)
  elseif t == "number" then out[#out + 1] = number(v)
  elseif t == "boolean" then out[#out + 1] = v and "true" or "false"
  elseif t == "table" then
    if depth > MAX_DEPTH then error("JSON nests deeper than " .. MAX_DEPTH, 0) end
    local n, count = #v, 0
    for _ in pairs(v) do count = count + 1 end
    if getmetatable(v) == ARRAY or (n > 0 and n == count) then
      if count ~= n then error("an array cannot have holes or named keys", 0) end
      out[#out + 1] = "["
      for i = 1, n do
        if i > 1 then out[#out + 1] = "," end
        encode(v[i], depth + 1, out)
      end
      out[#out + 1] = "]"
    else
      local keys = {}
      for k in pairs(v) do
        if type(k) ~= "string" then error("object keys must be strings", 0) end
        keys[#keys + 1] = k
      end
      table.sort(keys)
      out[#out + 1] = "{"
      for i, k in ipairs(keys) do
        if i > 1 then out[#out + 1] = "," end
        out[#out + 1] = quote(k) .. ":"
        encode(v[k], depth + 1, out)
      end
      out[#out + 1] = "}"
    end
  else error("cannot send a " .. t, 0) end
end

--- Returns the JSON text, or nil and a reason.
function M.encode(value)
  local out = {}
  local ok, err = pcall(encode, value, 1, out)
  if not ok then return nil, err end
  local text = table.concat(out)
  if #text > MAX_BYTES then return nil, "JSON is larger than " .. MAX_BYTES .. " bytes" end
  return text
end

return M

-- Dot Dash for LÖVE 11.x. The launcher (launch.mjs) starts the local host, then runs
-- `love .` with the host credentials on this process's standard input, one JSON line.
-- Nothing secret is written to disk, argv or the environment.
local here = (love.filesystem.getSource() or ".") .. "/"
local cp, Game, session, game

local function load_modules()
  -- Developers copy controller_plus/ next to main.lua; this fallback finds the SDK checkout.
  local ok, module = pcall(require, "controller_plus")
  if not ok then
    package.path = here .. "../../integrations/lua/?.lua;" .. here .. "../../integrations/lua/?/init.lua;" .. package.path
    module = require("controller_plus")
  end
  return module, require("game")
end

local function fetch_qr(credentials)
  -- Only for a loopback host: LÖVE bundles luasocket. The launcher's local server answers /qr.png.
  local host, port = credentials.endpoint:match("^ws://([%w%.]+):(%d+)/")
  if host ~= "127.0.0.1" and host ~= "localhost" then return end
  local ok, http = pcall(require, "socket.http")
  if not ok then return end
  http.TIMEOUT = 0.5
  local body, code = http.request("http://" .. host .. ":" .. port .. "/qr.png")
  if code ~= 200 or not body or #body > 200000 then return end
  local ok_image, image = pcall(function()
    return love.graphics.newImage(love.image.newImageData(love.filesystem.newFileData(body, "qr.png")))
  end)
  return ok_image and image or nil
end

function love.load()
  cp, Game = load_modules()
  io.stderr:write("Dot Dash: waiting for the host credentials from launch.mjs on standard input...\n")
  local line = cp.read_credentials(io.stdin)
  if not line then error("Start this game with: node examples/love-dots/launch.mjs") end
  session = assert(cp.open{ credentials = line })
  game = Game.new(cp, session)
  local endpoint = line:match('"endpoint":"([^"]+)"')
  local function refresh() if endpoint then game.qr = fetch_qr({ endpoint = endpoint }) or game.qr end end
  game.on_invitation = refresh
  refresh()
end

function love.update(dt)
  for _, event in ipairs(session:poll()) do game:on_event(event) end
  game:update(dt)
end

function love.draw() game:draw(love.graphics) end

function love.quit()
  if session then session:close() end  -- releases input and stops the connection thread
  return false
end

function love.keypressed(key) if key == "escape" then love.event.quit() end end

-- LÖVE ignores a return value; the offline test reads the game's public state through it.
return { snapshot = function() return game and game:snapshot() end }

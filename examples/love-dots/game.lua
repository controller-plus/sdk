-- Dot Dash: the game rules. Knows nothing about LÖVE except the small `g` drawing object
-- (love.graphics) that draw() receives, so the same code runs in LÖVE and in offline tests.
-- Every phone owns one dot, keyed by the player id the host gives it, never by name.
local Game = {}
Game.__index = Game

local W, H, TOP = 720, 480, 60
local SPEED, DASH_SPEED, DASH_TIME, DASH_COOLDOWN = 200, 520, 0.16, 0.7
local PICKUP = 26
local COLORS = { { 0.43, 0.89, 0.68 }, { 1, 0.64, 0.45 }, { 0.61, 0.68, 1 }, { 0.98, 0.84, 0.44 } }

--- cp: the controller_plus module; session: an open session. opts.seed makes star positions repeat.
function Game.new(cp, session, opts)
  opts = opts or {}
  local self = setmetatable({ cp = cp, session = session, players = {}, order = {}, star = nil,
    seed = opts.seed or os.time(), qr = nil, time = 0, notes = {} }, Game)
  session.actions = cp.actions{ dash = { "south", "west" }, remove_offline = "select" }
  self:_new_star()
  return self
end

local function random(self)  -- small deterministic generator, so tests can predict nothing but repeat everything
  self.seed = (self.seed * 1103515245 + 12345) % 2147483648
  return self.seed / 2147483648
end

function Game:_new_star()
  self.star = { x = 40 + random(self) * (W - 80), y = TOP + 40 + random(self) * (H - TOP - 80) }
end

function Game:_seat(player)
  local g = self.players[player.id]
  if not g then
    local slot = #self.order % #COLORS
    g = { id = player.id, slot = slot, x = W / 2 + (slot - 1.5) * 80, y = TOP + (H - TOP) / 2,
      score = 0, dashes = 0, dash_left = 0, cooldown = 0, vx = 0, vy = 0, resumes = 0 }
    self.players[player.id] = g
    self.order[#self.order + 1] = player.id
  end
  return g
end

function Game:_show(g)
  local p = self.session:player(g.id)
  if not p or not p.connected then return end
  self.session:view(g.id, { kind = "gamepad", completeControls = true,
    hint = "Left stick moves. Bottom button dashes.",
    instruments = { lcd = { "DOT DASH", p.name ~= "" and p.name or "PLAYER", "STARS " .. g.score } } })
end

--- Handle one session event. Call for every event poll() returns.
function Game:on_event(e)
  if e.type == "join" or e.type == "resumed" then
    local g = self:_seat(e.player)
    if e.type == "resumed" then g.resumes = g.resumes + 1 end
    self:_show(g)
  elseif e.type == "ready" then
    for _, p in ipairs(self.session:connected()) do self:_show(self:_seat(p)) end
  elseif e.type == "removed" then
    -- The seat is gone for good: drop its progress. (A leave only pauses the dot.)
    self.players[e.id] = nil
    for i, id in ipairs(self.order) do if id == e.id then table.remove(self.order, i) break end end
  elseif e.type == "invitation" and self.on_invitation then
    self.on_invitation(self.session:join_url())
  end
end

local function clamp(v, lo, hi) return v < lo and lo or v > hi and hi or v end

--- Advance the game by dt seconds. Call after session:poll() and on_event for each event.
function Game:update(dt)
  dt = clamp(dt, 0, 0.1)
  self.time = self.time + dt
  local s = self.session
  for _, p in ipairs(s:connected()) do
    local g = self:_seat(p)
    g.cooldown = math.max(0, g.cooldown - dt)
    -- pressed() counts only fresh presses since the last poll. Holding the button, or holding
    -- it across a host reconnect, never dashes again.
    if s:pressed(p.id, "dash") > 0 and g.cooldown == 0 then
      g.dashes, g.cooldown, g.dash_left = g.dashes + 1, DASH_COOLDOWN, DASH_TIME
      s:cue(p.id, "ui.confirm", { volume = 0.5, request_id = "dash-" .. p.id .. "-" .. g.dashes })
      s:rumble(p.id, 0.45, 0.2, 120, "rumble-dash-" .. p.id .. "-" .. g.dashes)
    end
    if s:pressed(p.id, "remove_offline") > 0 then
      for _, q in ipairs(s:seats()) do if not q.connected then s:remove(q.id) end end
    end
    local mx, my = s:move(p.id)
    local speed = SPEED
    if g.dash_left > 0 then g.dash_left = g.dash_left - dt; speed = DASH_SPEED end
    g.x, g.y = clamp(g.x + mx * speed * dt, 16, W - 16), clamp(g.y + my * speed * dt, TOP + 16, H - 16)
    g.vx, g.vy = mx, my
    if (g.x - self.star.x) ^ 2 + (g.y - self.star.y) ^ 2 < PICKUP ^ 2 then
      g.score = g.score + 1
      s:cue(p.id, "game.pickup", { request_id = "star-" .. p.id .. "-" .. g.score })
      s:instruments(p.id, { lcd = { "DOT DASH", p.name ~= "" and p.name or "PLAYER", "STARS " .. g.score } })
      self:_new_star()
    end
  end
end

--- Plain table for logs and tests (no tokens).
function Game:snapshot()
  local out = { status = self.session.status, players = self.cp.json.array({}), star = { x = self.star.x, y = self.star.y } }
  for _, id in ipairs(self.order) do
    local g, p = self.players[id], self.session:player(id)
    out.players[#out.players + 1] = { id = id, name = p and p.name or "", connected = p and p.connected or false,
      x = g.x, y = g.y, score = g.score, dashes = g.dashes, resumes = g.resumes }
  end
  return out
end

--- g is love.graphics (or any object with the same few calls).
function Game:draw(g)
  g.clear(0.07, 0.08, 0.11)
  g.setColor(0.14, 0.16, 0.22); g.rectangle("fill", 0, TOP, W, H - TOP)
  g.setColor(1, 0.9, 0.35); g.circle("fill", self.star.x, self.star.y, 10)
  for _, id in ipairs(self.order) do
    local p, d = self.session:player(id), self.players[id]
    local c = COLORS[d.slot + 1]
    local on = p and p.connected
    g.setColor(c[1], c[2], c[3], on and 1 or 0.3)
    g.circle(on and "fill" or "line", d.x, d.y, 16)
    g.setColor(1, 1, 1, on and 1 or 0.5)
    g.print((p and p.name ~= "" and p.name or id) .. "  " .. d.score .. (on and "" or "  (away)"), d.x - 24, d.y - 36)
  end
  g.setColor(1, 1, 1)
  local s = self.session
  local line = s.status == "ready" and (#s:connected() == 0 and "Scan the code to join" or "Left stick moves, bottom button dashes")
    or s.status == "failed" and ("Stopped: " .. tostring(s.last_error and s.last_error.message or "host rejected the connection"))
    or "Connecting to the game host..."
  g.print("DOT DASH   " .. line, 12, 12)
  local url = s:join_url()
  if url then g.print("Join: " .. (#url > 70 and url:sub(1, 67) .. "..." or url), 12, 34) end
  if self.qr then g.draw(self.qr, W - 150, 4, 0, 0.14, 0.14) end
end

return Game

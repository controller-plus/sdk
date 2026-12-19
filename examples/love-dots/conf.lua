function love.conf(t)
  t.identity = "controller-plus-dot-dash"
  t.window.title = "Dot Dash (Controller+)"
  t.window.width, t.window.height = 720, 480
  t.modules.joystick = false
  t.modules.physics = false
  t.modules.video = false
end

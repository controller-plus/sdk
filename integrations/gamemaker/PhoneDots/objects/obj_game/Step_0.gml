if (keyboard_check_pressed(vk_escape)) game_end();
if (is_undefined(host)) exit;
host.update();

var dt = delta_time / 1000000;
var list = host.players();
for (var i = 0; i < array_length(list); i++) {
    var player = list[i];
    var dot = dots[$ player.id];
    if (!is_struct(dot)) continue;

    // An away player's controls read as neutral, so there is nothing to special-case.
    var stick = host.move(player.id);
    dot.x = clamp(dot.x + stick.x * speed_per_second * dt, 24, room_width - 24);
    dot.y = clamp(dot.y + stick.y * speed_per_second * dt, 24, room_height - 24);

    // presses() counts every tap since the last Step, even a tap shorter than one frame.
    var taps = host.presses(player.id, CP_SOUTH);
    if (taps > 0) {
        dot.score += taps;
        dot.taps = taps;
        host.cue(player.id, "game.hit", 0.7);
        host.rumble(player.id, 0.45, 0.2, 100);
    }
}

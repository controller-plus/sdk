draw_set_color(c_white);
draw_set_font(-1);
if (is_undefined(host)) {
    draw_set_halign(fa_left);
    draw_text_ext(40, 40, message, 22, room_width - 80);
    exit;
}

var list = host.players();
for (var i = 0; i < array_length(list); i++) {
    var player = list[i];
    var dot = dots[$ player.id];
    if (!is_struct(dot)) continue;
    var alpha = player.connected ? 1 : 0.25;   // a reserved seat stays visible but dim
    draw_set_alpha(alpha);
    draw_set_color(dot.colour);
    draw_circle(dot.x, dot.y, 22, false);
    if (player.connected) {
        var aim = host.aim(player.id);
        draw_line_width(dot.x, dot.y, dot.x + aim.x * 60, dot.y + aim.y * 60, 3);
    }
    draw_set_color(c_white);
    draw_set_halign(fa_center);
    draw_text(dot.x, dot.y - 52, player.name + ": " + string(dot.score));
    draw_set_alpha(1);
}

draw_set_halign(fa_left);
var state = host.status();
var text = "Connecting to the Controller+ host...";
if (state == CP_STATUS_READY) {
    text = "Scan the code with a phone to play";
} else if (state == CP_STATUS_FAILED) {
    text = "The host refused this game: " + host.error;
}
draw_text(20, 20, text);
if (sprite_exists(qr)) draw_sprite_ext(qr, 0, room_width - 260, 20, 240 / sprite_get_width(qr), 240 / sprite_get_width(qr), 0, c_white, 1);
if (message != "") draw_text(20, room_height - 40, message);

// Phone Dots: every phone is a dot. Left stick moves, right stick aims, the bottom
// face button scores and sends a cue and a short rumble to that phone only.
dots = {};                 // player id -> { x, y, score, taps, colour }
palette = [c_aqua, c_yellow, c_lime, c_fuchsia, c_orange, c_red, c_white, c_ltgray];
qr = -1;
qr_request = -1;
qr_count = 0;
message = "";
speed_per_second = 360;

host = cp_connect_from_environment();
if (is_undefined(host)) {
    message = "Start this game from the launcher: it sets CONTROLLER_PLUS_ENDPOINT, CONTROLLER_PLUS_ROOM and CONTROLLER_PLUS_HOST_TOKEN.";
} else {
    host.on_join = function(player) {
        // A new seat: start at a spread-out place for this slot.
        dots[$ player.id] = { x: 200 + (player.slot mod 6) * 180, y: 360, score: 0, taps: 0, colour: palette[player.slot mod array_length(palette)] };
    };
    // The same player returning keeps their dot and score: the seat is the stable player ID.
    host.on_resumed = function(player) { if (!variable_struct_exists(dots, player.id)) host.on_join(player); };
    host.on_removed = function(player) { variable_struct_remove(dots, player.id); };
    host.on_invitation = function(url) { load_qr(); };
    host.on_ready = function() { load_qr(); };
    host.on_error = function(code, text, fatal) { message = text; };
}

function load_qr() {
    var origin = cpgm_credential("CONTROLLER_PLUS_ORIGIN");
    if (origin == "") return;
    qr_count++;
    if (os_browser != browser_not_a_browser) {
        // HTML5: the browser fetches the image; the Async - Image Loaded event fires when it is ready.
        qr_request = sprite_add(origin + "/qr.png?r=" + string(qr_count), 1, false, false, 0, 0);
    } else {
        qr_request = http_get_file(origin + "/qr.png", working_directory + "qr_" + string(qr_count) + ".png");
    }
}

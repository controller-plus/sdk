// Async - HTTP: the invitation QR picture finished downloading (Desktop).
if (async_load[? "id"] == qr_request && async_load[? "status"] == 0) {
    var file = async_load[? "result"];
    if (is_string(file) && file_exists(file)) {
        var fresh = sprite_add(file, 1, false, false, 0, 0);
        if (sprite_exists(fresh)) { if (sprite_exists(qr)) sprite_delete(qr); qr = fresh; }
    }
}

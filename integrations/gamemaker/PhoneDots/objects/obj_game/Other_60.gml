// Async - Image Loaded: the invitation QR picture finished loading (HTML5).
if (async_load[? "id"] == qr_request && async_load[? "status"] >= 0) {
    if (sprite_exists(qr) && qr != qr_request) sprite_delete(qr);
    qr = qr_request;
}

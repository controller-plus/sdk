// Release every phone control and close the host connection.
if (!is_undefined(host)) host.close();
if (sprite_exists(qr)) sprite_delete(qr);

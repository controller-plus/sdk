/// Controller+ for GameMaker (2024 and newer: structs, json_parse, static).
///
/// Phones are players. Create one ControllerPlus, call update() once per Step, then
/// read players by their stable ID. Everything else is a plain function or method.
///
///   host = cp_connect_from_environment();     // Create event
///   host.on_join = function(player) { ... };  // callbacks are optional
///   host.update();                            // Step event
///   if (host.pressed(id, CP_SOUTH)) { ... }   // short taps are never missed
///
/// Works on Desktop (the native library) and HTML5 (the JavaScript file) with the
/// same code. The host token is read at runtime and is never part of an event or error.

#macro CP_SOUTH 0
#macro CP_EAST 1
#macro CP_WEST 2
#macro CP_NORTH 3
#macro CP_L1 4
#macro CP_R1 5
#macro CP_L2 6
#macro CP_R2 7
#macro CP_SELECT 8
#macro CP_START 9
#macro CP_L3 10
#macro CP_R3 11
#macro CP_UP 12
#macro CP_DOWN 13
#macro CP_LEFT 14
#macro CP_RIGHT 15

#macro CP_STATUS_FAILED -1
#macro CP_STATUS_CLOSED 0
#macro CP_STATUS_CONNECTING 1
#macro CP_STATUS_CONNECTED 2
#macro CP_STATUS_READY 3

/// @func cp_connect_from_environment()
/// @desc Reads CONTROLLER_PLUS_ENDPOINT, _ROOM and _HOST_TOKEN (Desktop: environment,
///       HTML5: the page address fragment) and connects. Returns undefined when one is missing.
function cp_connect_from_environment() {
    var endpoint = cpgm_credential("CONTROLLER_PLUS_ENDPOINT");
    var room_name = cpgm_credential("CONTROLLER_PLUS_ROOM");
    var token = cpgm_credential("CONTROLLER_PLUS_HOST_TOKEN");
    if (endpoint == "" || room_name == "" || token == "") return undefined;
    return new ControllerPlus(endpoint, room_name, token);
}

/// @func ControllerPlus(endpoint, room, host_token)
/// @desc One connection to a Controller+ host. Check .error after creating it.
function ControllerPlus(_endpoint, _room, _token) constructor {
    handle = cpgm_create(_endpoint, _room, _token);
    error = (handle == 0) ? cpgm_last_error(0) : "";
    join_url = "";
    players_by_id = {};          // id -> player struct, while the seat exists
    feedback_receipts = {};      // "gm-N" -> status, for the last receipts

    // Optional callbacks. Each gets a player struct: { id, name, slot, connected }.
    on_join = undefined;         // a new player took a seat
    on_resumed = undefined;      // a known player came back to the same seat
    on_leave = undefined;        // the phone went away; the seat is kept and input is neutral
    on_removed = undefined;      // the seat is gone for good
    on_ready = undefined;        // connected and the first roster arrived
    on_disconnected = undefined; // the host connection dropped; every control is released
    on_invitation = undefined;   // function(join_url)
    on_event = undefined;        // function(player, name, payload) for game events from a phone
    on_feedback = undefined;     // function(player, request_number, status)
    on_error = undefined;        // function(code, message, fatal)

    /// @func update()
    /// @desc Call once per Step. Reads the network and runs callbacks.
    static update = function() {
        if (handle == 0) return;
        var waiting = cpgm_update(handle);
        var guard = 0;
        while (waiting > 0 && guard < 256) {
            var text = cpgm_next_event(handle);
            if (text == "") break;
            guard++;
            var event = undefined;
            try { event = json_parse(text); } catch (_e) { event = undefined; }
            if (is_struct(event)) __dispatch(event);
            waiting--;
        }
    };

    static __player = function(event) {
        var player = variable_struct_get(players_by_id, event.id);
        if (is_undefined(player)) {
            player = { id: event.id, name: event.name, slot: event.slot, connected: false };
            variable_struct_set(players_by_id, event.id, player);
        }
        player.name = event.name;
        player.slot = event.slot;
        return player;
    };

    static __dispatch = function(event) {
        var player;
        switch (event.type) {
            case "join":
                player = __player(event); player.connected = true;
                if (is_callable(on_join)) on_join(player);
                break;
            case "resumed":
                player = __player(event); player.connected = true;
                if (is_callable(on_resumed)) on_resumed(player);
                break;
            case "leave":
                player = __player(event); player.connected = false;
                if (is_callable(on_leave)) on_leave(player);
                break;
            case "removed":
                player = __player(event); player.connected = false;
                variable_struct_remove(players_by_id, event.id);
                if (is_callable(on_removed)) on_removed(player);
                break;
            case "ready":
                if (is_callable(on_ready)) on_ready();
                break;
            case "disconnected":
                var ids = variable_struct_get_names(players_by_id);
                for (var i = 0; i < array_length(ids); i++) players_by_id[$ ids[i]].connected = false;
                if (is_callable(on_disconnected)) on_disconnected();
                break;
            case "invitation":
                join_url = event.joinURL;
                if (is_callable(on_invitation)) on_invitation(join_url);
                break;
            case "event":
                player = variable_struct_get(players_by_id, event.id);
                if (is_struct(player)) {
                    if (variable_struct_exists(event, "receipt")) {
                        // receipt is "gm-N": N is the number cue() or rumble() returned.
                        var number = real(string_delete(event.receipt, 1, 3));
                        variable_struct_set(feedback_receipts, event.receipt, event.status);
                        if (is_callable(on_feedback)) on_feedback(player, number, event.status);
                    } else if (is_callable(on_event)) on_event(player, event.name, event.payload);
                }
                break;
            case "error":
                error = event.message;
                if (is_callable(on_error)) on_error(event.code, event.message, event.fatal);
                break;
        }
    };

    /// @func status()
    /// @desc CP_STATUS_READY once seats are known. CP_STATUS_FAILED means a bad token or a closed room.
    static status = function() { return handle == 0 ? CP_STATUS_FAILED : cpgm_status(handle); };

    /// @func players()
    /// @desc Array of player structs for every seat in slot order, including players who are away.
    static players = function() {
        var list = [];
        if (handle == 0) return list;
        for (var slot = 0; slot < 32; slot++) {
            var player_id = cpgm_player_at_slot(handle, slot);
            if (player_id == "") continue;
            array_push(list, { id: player_id, name: cpgm_player_name(handle, player_id), slot: slot, connected: cpgm_player_connected(handle, player_id) == 1 });
        }
        return list;
    };

    static player = function(_id) {
        var found = variable_struct_get(players_by_id, _id);
        return is_struct(found) ? found : undefined;
    };

    /// @func axis(id, index) 0 left x, 1 left y, 2 right x, 3 right y. Down is positive on y.
    static axis = function(_id, _index) { return handle == 0 ? 0 : cpgm_axis(handle, _id, _index); };
    /// @func move(id) {x, y} from the left stick
    static move = function(_id) { return { x: axis(_id, 0), y: axis(_id, 1) }; };
    /// @func aim(id) {x, y} from the right stick
    static aim = function(_id) { return { x: axis(_id, 2), y: axis(_id, 3) }; };
    static value = function(_id, _button) { return handle == 0 ? 0 : cpgm_button_value(handle, _id, _button); };
    /// @func held(id, button) true while the button is down
    static held = function(_id, _button) { return handle != 0 && cpgm_button_held(handle, _id, _button) == 1; };
    /// @func presses(id, button) How many presses happened since you last asked. Clears the count.
    static presses = function(_id, _button) { return handle == 0 ? 0 : cpgm_pressed(handle, _id, _button); };
    /// @func releases(id, button) How many releases happened since you last asked. Clears the count.
    static releases = function(_id, _button) { return handle == 0 ? 0 : cpgm_released(handle, _id, _button); };
    /// @func pressed(id, button) true when at least one press happened since you last asked
    static pressed = function(_id, _button) { return presses(_id, _button) > 0; };
    static released = function(_id, _button) { return releases(_id, _button) > 0; };

    /// @func cue(id, name, volume) Play a named sound cue on the phone. Returns the request number or 0.
    static cue = function(_id, _name, _volume = 1) { return handle == 0 ? 0 : cpgm_cue(handle, _id, _name, _volume); };
    /// @func rumble(id, low, high, milliseconds) low and high 0 to 1, up to 5000 ms. Returns the request number or 0.
    static rumble = function(_id, _low, _high, _ms) {
        if (handle == 0) return 0;
        return cpgm_rumble(handle, _id, string(floor(clamp(_low, 0, 1) * 1000)) + "," + string(floor(clamp(_high, 0, 1) * 1000)) + "," + string(floor(clamp(_ms, 0, 5000))));
    };
    /// @func stop_feedback(id, channel) channel is "all", "sound" or "vibration"
    static stop_feedback = function(_id, _channel = "all") { return handle != 0 && cpgm_stop_feedback(handle, _id, _channel) == 1; };

    /// @func set_view(id, struct) Show a phone view: { kind: "gamepad", ... }
    static set_view = function(_id, _view) { return handle != 0 && cpgm_set_view(handle, _id, json_stringify(_view)) == 1; };
    /// @func patch_surface(id, struct) Update display-only text on a negotiated view
    static patch_surface = function(_id, _patch) { return handle != 0 && cpgm_patch_surface(handle, _id, json_stringify(_patch)) == 1; };
    /// @func instruments(id, struct) Update a gamepad readout: rpm, shift, stall, lcd, attitude, charge
    static instruments = function(_id, _patch) { return handle != 0 && cpgm_instruments(handle, _id, json_stringify(_patch)) == 1; };
    /// @func publish(struct) Share public room state (never put secrets here)
    static publish = function(_state) { return handle != 0 && cpgm_publish(handle, json_stringify(_state)) == 1; };
    /// @func remove(id) Free a seat for good
    static remove = function(_id) { return handle != 0 && cpgm_remove(handle, _id) == 1; };
    static supports = function(_feature) { return handle != 0 && cpgm_supports(handle, _feature) == 1; };

    /// @func close() Release every control and disconnect. Call in the Clean Up and Game End events.
    static close = function() {
        if (handle != 0) cpgm_close(handle);
        handle = 0;
    };
}

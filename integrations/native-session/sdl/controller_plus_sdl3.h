#ifndef CONTROLLER_PLUS_SDL3_H
#define CONTROLLER_PLUS_SDL3_H
/* Optional SDL3 adapter: every connected phone shows up as a standard SDL gamepad (a virtual joystick
 * that SDL maps as a normal controller), so SDL_Gamepad code, Dear ImGui backends and engines built on
 * SDL see Controller+ players without knowing about them. Rumble sent to the gamepad reaches the phone.
 * Single game thread: call these from the thread that calls cp_session_poll.
 *
 *   cp_sdl_pads pads; cp_sdl_pads_init(&pads, session);
 *   each frame:  while (cp_session_poll(session,&e)) { cp_sdl_pads_handle(&pads,&e); ... }
 *                cp_sdl_pads_update(&pads);   then SDL_UpdateGamepads() / SDL events as usual
 *   shutdown:    cp_sdl_pads_close(&pads);
 * Initialize SDL with SDL_INIT_GAMEPAD first. */
#include <SDL3/SDL.h>
#include "controller_plus_session.h"
#include <math.h>
#include <string.h>

typedef struct {
    int used;
    char id[TR_ID_SIZE];
    SDL_JoystickID instance;
    SDL_Joystick *joystick;
    cp_session *session;
    int rumbling;
} cp_sdl_pad;
typedef struct { cp_sdl_pad pads[TR_MAX_DEVICES]; cp_session *session; } cp_sdl_pads;

static inline void cp_sdl_pads_init(cp_sdl_pads *p, cp_session *session) { memset(p, 0, sizeof *p); p->session = session; }

/* SDL joystick instance ID for a Controller+ player id, or 0 when that seat has no gamepad now. */
static inline SDL_JoystickID cp_sdl_pad_instance(const cp_sdl_pads *p, const char *player_id) {
    for (int i = 0; i < TR_MAX_DEVICES; i++) if (p->pads[i].used && !strcmp(p->pads[i].id, player_id)) return p->pads[i].instance;
    return 0;
}
/* The Controller+ player id behind an SDL gamepad instance, or NULL. */
static inline const char *cp_sdl_pad_player(const cp_sdl_pads *p, SDL_JoystickID instance) {
    for (int i = 0; i < TR_MAX_DEVICES; i++) if (p->pads[i].used && p->pads[i].instance == instance) return p->pads[i].id;
    return NULL;
}
static inline bool SDLCALL cp_sdl_rumble(void *userdata, Uint16 low, Uint16 high) {
    cp_sdl_pad *pad = (cp_sdl_pad *)userdata;
    if (!low && !high) { pad->rumbling = 0; return cp_session_stop_feedback(pad->session, pad->id, TR_CHANNEL_VIBRATION) == CP_SENT; }
    pad->rumbling = 1; /* SDL ends a timed rumble itself with (0, 0) */
    return cp_session_rumble(pad->session, pad->id, low / 65535.0f, high / 65535.0f, 5000, NULL) == CP_SENT;
}
static inline void cp_sdl_pad_detach(cp_sdl_pad *pad) {
    if (!pad->used) return;
    if (pad->joystick) SDL_CloseJoystick(pad->joystick);
    SDL_DetachVirtualJoystick(pad->instance);
    memset(pad, 0, sizeof *pad);
}
static inline void cp_sdl_pad_attach(cp_sdl_pads *p, const cp_event *e) {
    if (cp_sdl_pad_instance(p, e->player_id)) return;
    for (int i = 0; i < TR_MAX_DEVICES; i++) if (!p->pads[i].used) {
        cp_sdl_pad *pad = &p->pads[i];
        SDL_VirtualJoystickDesc desc;
        SDL_INIT_INTERFACE(&desc);
        desc.type = SDL_JOYSTICK_TYPE_GAMEPAD;
        desc.naxes = SDL_GAMEPAD_AXIS_COUNT; desc.nbuttons = SDL_GAMEPAD_BUTTON_COUNT;
        desc.name = e->name[0] ? e->name : "Controller+ phone";
        desc.userdata = pad; desc.Rumble = cp_sdl_rumble;
        memset(pad, 0, sizeof *pad);
        pad->session = p->session;
        snprintf(pad->id, sizeof pad->id, "%s", e->player_id);
        pad->instance = SDL_AttachVirtualJoystick(&desc);
        if (!pad->instance) { memset(pad, 0, sizeof *pad); return; }
        pad->joystick = SDL_OpenJoystick(pad->instance);
        pad->used = 1;
        return;
    }
}
/* Feed every event from cp_session_poll. A seat gets a gamepad when it joins or returns and loses it
 * (like an unplugged pad) when it leaves, is removed, or the host connection drops. */
static inline void cp_sdl_pads_handle(cp_sdl_pads *p, const cp_event *e) {
    switch (e->type) {
    case CP_EVENT_JOIN: case CP_EVENT_RESUMED: cp_sdl_pad_attach(p, e); break;
    case CP_EVENT_LEAVE: case CP_EVENT_REMOVED:
        for (int i = 0; i < TR_MAX_DEVICES; i++) if (p->pads[i].used && !strcmp(p->pads[i].id, e->player_id)) cp_sdl_pad_detach(&p->pads[i]);
        break;
    case CP_EVENT_DISCONNECTED:
        for (int i = 0; i < TR_MAX_DEVICES; i++) cp_sdl_pad_detach(&p->pads[i]);
        break;
    default: break;
    }
}
static inline Sint16 cp_sdl_axis(float v) { v = v < -1 ? -1 : v > 1 ? 1 : v; return (Sint16)lrintf(v < 0 ? v * 32768.0f : v * 32767.0f); }
static inline void cp_sdl_pad_write(const cp_sdl_pad *pad, const tr_state *s) {
    static const struct { int tr; SDL_GamepadButton sdl; } map[] = {
        {TR_SOUTH, SDL_GAMEPAD_BUTTON_SOUTH}, {TR_EAST, SDL_GAMEPAD_BUTTON_EAST}, {TR_WEST, SDL_GAMEPAD_BUTTON_WEST}, {TR_NORTH, SDL_GAMEPAD_BUTTON_NORTH},
        {TR_L1, SDL_GAMEPAD_BUTTON_LEFT_SHOULDER}, {TR_R1, SDL_GAMEPAD_BUTTON_RIGHT_SHOULDER}, {TR_SELECT, SDL_GAMEPAD_BUTTON_BACK}, {TR_START, SDL_GAMEPAD_BUTTON_START},
        {TR_L3, SDL_GAMEPAD_BUTTON_LEFT_STICK}, {TR_R3, SDL_GAMEPAD_BUTTON_RIGHT_STICK}, {TR_UP, SDL_GAMEPAD_BUTTON_DPAD_UP}, {TR_DOWN, SDL_GAMEPAD_BUTTON_DPAD_DOWN},
        {TR_LEFT, SDL_GAMEPAD_BUTTON_DPAD_LEFT}, {TR_RIGHT, SDL_GAMEPAD_BUTTON_DPAD_RIGHT}};
    for (size_t i = 0; i < sizeof map / sizeof *map; i++) SDL_SetJoystickVirtualButton(pad->joystick, map[i].sdl, s->buttons[map[i].tr] >= 0.5f);
    SDL_SetJoystickVirtualAxis(pad->joystick, SDL_GAMEPAD_AXIS_LEFTX, cp_sdl_axis(s->axes[0]));
    SDL_SetJoystickVirtualAxis(pad->joystick, SDL_GAMEPAD_AXIS_LEFTY, cp_sdl_axis(s->axes[1]));
    SDL_SetJoystickVirtualAxis(pad->joystick, SDL_GAMEPAD_AXIS_RIGHTX, cp_sdl_axis(s->axes[2]));
    SDL_SetJoystickVirtualAxis(pad->joystick, SDL_GAMEPAD_AXIS_RIGHTY, cp_sdl_axis(s->axes[3]));
    float l2 = s->buttons[TR_L2], r2 = s->buttons[TR_R2];
    SDL_SetJoystickVirtualAxis(pad->joystick, SDL_GAMEPAD_AXIS_LEFT_TRIGGER, (Sint16)lrintf((l2 < 0 ? 0 : l2 > 1 ? 1 : l2) * 32767.0f));
    SDL_SetJoystickVirtualAxis(pad->joystick, SDL_GAMEPAD_AXIS_RIGHT_TRIGGER, (Sint16)lrintf((r2 < 0 ? 0 : r2 > 1 ? 1 : r2) * 32767.0f));
}
/* Once per frame after polling: copy each phone's current state into its virtual gamepad. */
static inline void cp_sdl_pads_update(cp_sdl_pads *p) {
    for (int i = 0; i < TR_MAX_DEVICES; i++) if (p->pads[i].used && p->pads[i].joystick) {
        tr_state s;
        cp_session_state(p->session, p->pads[i].id, &s); /* neutral when the seat is not live */
        cp_sdl_pad_write(&p->pads[i], &s);
    }
}
static inline void cp_sdl_pads_close(cp_sdl_pads *p) { for (int i = 0; i < TR_MAX_DEVICES; i++) cp_sdl_pad_detach(&p->pads[i]); }
#endif

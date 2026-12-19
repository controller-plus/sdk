/* SDL3 adapter check: phones appear as SDL gamepads; reads them back through the SDL_Gamepad API. */
#define _POSIX_C_SOURCE 200809L
#include "controller_plus_sdl3.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <unistd.h>

int main(void) {
    setvbuf(stdout, NULL, _IOLBF, 0);
    char *credentials = malloc(65537); size_t used = 0; int c;
    while (used < 65536 && (c = getchar()) != EOF && c != '\n') credentials[used++] = (char)c;
    credentials[used] = 0;
    char error[256];
    cp_options options; cp_options_init(&options);
    cp_session *session = cp_session_open_credentials(credentials, used, &options, error, sizeof error);
    memset(credentials, 0, 65537); free(credentials);
    if (!session) { printf("OPEN_FAILED %s\n", error); return 2; }
    if (!SDL_Init(SDL_INIT_GAMEPAD)) { printf("SDL_FAILED %s\n", SDL_GetError()); return 3; }
    printf("SDL_OPENED %s\n", SDL_GetVersion() >= SDL_VERSIONNUM(3, 0, 0) ? "3" : "?");
    cp_sdl_pads pads; cp_sdl_pads_init(&pads, session);
    SDL_Gamepad *open[TR_MAX_DEVICES] = {0}; SDL_JoystickID ids[TR_MAX_DEVICES] = {0};
    int running = 1, last_count = -1; char line[128]; size_t fill = 0;
    char last[TR_MAX_DEVICES][96] = {{0}};
    while (running) {
        cp_event e;
        while (cp_session_poll(session, &e)) cp_sdl_pads_handle(&pads, &e);
        cp_sdl_pads_update(&pads);
        SDL_UpdateGamepads();
        int count = 0; SDL_JoystickID *list = SDL_GetGamepads(&count);
        if (count != last_count) { printf("PADS %d\n", count); last_count = count; }
        for (int i = 0; i < TR_MAX_DEVICES; i++) { /* open newly attached, close vanished */
            if (ids[i]) { int still = 0; for (int k = 0; k < count; k++) if (list[k] == ids[i]) still = 1; if (!still) { SDL_CloseGamepad(open[i]); open[i] = NULL; ids[i] = 0; last[i][0] = 0; } }
        }
        for (int k = 0; k < count; k++) {
            int have = 0, slot = -1;
            for (int i = 0; i < TR_MAX_DEVICES; i++) { if (ids[i] == list[k]) have = 1; if (!ids[i] && slot < 0) slot = i; }
            if (!have && slot >= 0) { open[slot] = SDL_OpenGamepad(list[k]); ids[slot] = list[k]; }
        }
        for (int i = 0; i < TR_MAX_DEVICES; i++) if (ids[i] && open[i]) {
            const char *player = cp_sdl_pad_player(&pads, ids[i]);
            char now[96];
            snprintf(now, sizeof now, "PAD %s south=%d east=%d lx=%d ry=%d rt=%d", player ? player : "?", SDL_GetGamepadButton(open[i], SDL_GAMEPAD_BUTTON_SOUTH), SDL_GetGamepadButton(open[i], SDL_GAMEPAD_BUTTON_EAST),
                     SDL_GetGamepadAxis(open[i], SDL_GAMEPAD_AXIS_LEFTX), SDL_GetGamepadAxis(open[i], SDL_GAMEPAD_AXIS_RIGHTY), SDL_GetGamepadAxis(open[i], SDL_GAMEPAD_AXIS_RIGHT_TRIGGER));
            if (strcmp(now, last[i])) { puts(now); strcpy(last[i], now); }
        }
        SDL_free(list);
        fd_set set; FD_ZERO(&set); FD_SET(STDIN_FILENO, &set); struct timeval wait = {0, 5000};
        if (select(STDIN_FILENO + 1, &set, NULL, NULL, &wait) > 0) {
            char ch; if (read(STDIN_FILENO, &ch, 1) <= 0) break;
            if (ch == '\n') {
                line[fill] = 0; fill = 0;
                if (!strcmp(line, "quit")) running = 0;
                else if (!strncmp(line, "rumble ", 7)) {
                    SDL_JoystickID id = cp_sdl_pad_instance(&pads, line + 7);
                    for (int i = 0; i < TR_MAX_DEVICES; i++) if (id && ids[i] == id) printf("RUMBLE %d\n", SDL_RumbleGamepad(open[i], 0x8000, 0x4000, 300));
                }
            } else if (fill + 1 < sizeof line) line[fill++] = ch;
        }
    }
    for (int i = 0; i < TR_MAX_DEVICES; i++) if (open[i]) SDL_CloseGamepad(open[i]);
    cp_sdl_pads_close(&pads);
    cp_session_close(session);
    SDL_Quit();
    printf("CLOSED\n");
    return 0;
}

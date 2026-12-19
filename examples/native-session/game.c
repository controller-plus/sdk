/* Dot Catch: a small terminal game on cp_session.
 * Left stick moves, bottom button (south) grabs the dot, right button (east) dashes.
 * Players are keyed by Controller+ player id, so a phone that drops and returns keeps its score.
 *
 * Credentials: the ControllerHost.credentials() JSON on the first line of stdin (see host.mjs),
 * or run with --relay [origin] to open a relay room yourself. The host token is never printed. */
#define _POSIX_C_SOURCE 200809L
#include "controller_plus_session.h"
#include <math.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#define W 40
#define H 12
#define MAX_PLAYERS 8
typedef struct { int used; char id[TR_ID_SIZE]; char name[TR_NAME_SIZE]; float x, y; unsigned score, misses; double dash_until; int online; } player;
static player players[MAX_PLAYERS];
static float dot_x = 20, dot_y = 6;
static volatile sig_atomic_t running = 1;
static int host_lost;

static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }
static void stop(int s) { (void)s; running = 0; }
static float clampf(float v, float lo, float hi) { return fmaxf(lo, fminf(hi, v)); }
static player *find(const char *id) { for (int i = 0; i < MAX_PLAYERS; i++) if (players[i].used && !strcmp(players[i].id, id)) return &players[i]; return NULL; }
static player *seat(const char *id, const char *name) {
    player *p = find(id);
    if (p) return p;
    for (int i = 0; i < MAX_PLAYERS; i++) if (!players[i].used) {
        p = &players[i]; memset(p, 0, sizeof *p); p->used = 1;
        snprintf(p->id, sizeof p->id, "%s", id); snprintf(p->name, sizeof p->name, "%s", name);
        p->x = 5.0f + (float)i * 4; p->y = 6; return p;
    }
    return NULL;
}
static void respawn_dot(void) { dot_x = 2 + (float)(rand() % (W - 4)); dot_y = 2 + (float)(rand() % (H - 4)); }
static void send_view(cp_session *s, const char *id) {
    const char *view = "{\"kind\":\"gamepad\",\"id\":\"dot-catch\",\"title\":\"Dot Catch\",\"completeControls\":true,"
        "\"captions\":{\"stick.left\":\"Move\",\"face.south\":\"Grab\",\"face.east\":\"Dash\"},\"hint\":\"Move to the dot, then press the bottom button\"}";
    cp_session_view(s, id, view, strlen(view));
}
/* Actions come from press counts, so a tap shorter than one frame is never lost. */
static void actions(cp_session *s, player *p) {
    for (uint32_t n = cp_session_presses(s, p->id, TR_SOUTH); n; n--) {
        if (hypotf(p->x - dot_x, p->y - dot_y) <= 3.0f) { p->score++; respawn_dot(); cp_session_cue(s, p->id, "game.pickup", 0.8f, NULL); }
        else { p->misses++; cp_session_cue(s, p->id, "ui.cancel", 0.5f, NULL); }
    }
    for (uint32_t n = cp_session_presses(s, p->id, TR_EAST); n; n--) {
        p->dash_until = now() + 0.3; cp_session_rumble(s, p->id, 0.4f, 0.2f, 120, NULL);
    }
}
static void publish(cp_session *s) {
    char json[4096]; size_t used = (size_t)snprintf(json, sizeof json, "{\"dot\":{\"x\":%.1f,\"y\":%.1f},\"players\":[", dot_x, dot_y); int comma = 0;
    for (int i = 0; i < MAX_PLAYERS; i++) if (players[i].used)
        used += (size_t)snprintf(json + used, sizeof json - used, "%s{\"id\":\"%s\",\"x\":%.2f,\"y\":%.2f,\"score\":%u,\"online\":%d}", comma++ ? "," : "", players[i].id, players[i].x, players[i].y, players[i].score, players[i].online);
    used += (size_t)snprintf(json + used, sizeof json - used, "]}");
    cp_session_state_public(s, json, used);
}
static void draw(const char *join_url) {
    if (!isatty(STDOUT_FILENO)) return;
    char grid[H][W + 1];
    for (int y = 0; y < H; y++) { for (int x = 0; x < W; x++) grid[y][x] = (y == 0 || y == H - 1) ? '-' : (x == 0 || x == W - 1) ? '|' : ' '; grid[y][W] = 0; }
    grid[(int)dot_y][(int)dot_x] = '*';
    for (int i = 0; i < MAX_PLAYERS; i++) if (players[i].used && players[i].online) grid[(int)players[i].y][(int)players[i].x] = (char)('1' + i);
    printf("\x1b[2J\x1b[H");
    for (int y = 0; y < H; y++) puts(grid[y]);
    for (int i = 0; i < MAX_PLAYERS; i++) if (players[i].used) printf("%d %-10s %3u points%s\n", i + 1, players[i].name, players[i].score, players[i].online ? "" : "  (away)");
    if (host_lost) puts("Connection to the host lost. Reconnecting...");
    printf("Join: %s\nCtrl+C quits.\n", join_url);
    fflush(stdout);
}

int main(int argc, char **argv) {
    signal(SIGINT, stop); signal(SIGTERM, stop); setvbuf(stdout, NULL, _IOLBF, 0);
    srand((unsigned)time(NULL));
    char error[256] = "";
    cp_session *session = NULL;
    cp_options options; cp_options_init(&options);
    if (argc >= 2 && !strcmp(argv[1], "--relay")) {
        cp_room_options ro; cp_room_options_init(&ro);
        ro.relay = argc >= 3 ? argv[2] : NULL; /* default: the Controller+ relay */
        ro.game_id = "dot-catch"; ro.game_name = "Dot Catch"; ro.max_players = MAX_PLAYERS;
        cp_room room;
        if (!cp_room_create(&ro, &room, error, sizeof error)) { fprintf(stderr, "Could not open a room: %s\n", error); return 1; }
        printf("Room code: %s\nJoin link: %s\n", room.join_code[0] ? room.join_code : "(none)", room.join_url);
        if (room.qr_svg) { FILE *f = fopen("dot-catch-invite.svg", "w"); if (f) { fputs(room.qr_svg, f); fclose(f); puts("QR image: dot-catch-invite.svg"); } }
        session = cp_session_open_room(&room, &options, error, sizeof error);
        cp_room_free(&room);
    } else {
        static char credentials[65537]; size_t used = 0; int c;
        while (used < 65536 && (c = getchar()) != EOF && c != '\n') credentials[used++] = (char)c;
        session = cp_session_open_credentials(credentials, used, &options, error, sizeof error);
        memset(credentials, 0, sizeof credentials); /* the token only lives inside the session now */
    }
    if (!session) { fprintf(stderr, "Could not start: %s\n", error); return 1; }
    double last = now(), published = 0, drawn = 0; char url[CP_URL_SIZE] = "";
    cp_session_join_url(session, url, sizeof url);
    while (running) {
        cp_event e;
        while (cp_session_poll(session, &e)) switch (e.type) {
            case CP_EVENT_JOIN: case CP_EVENT_RESUMED: { player *p = seat(e.player_id, e.name); if (p) p->online = 1; send_view(session, e.player_id); break; }
            case CP_EVENT_LEAVE: { player *p = find(e.player_id); if (p) { p->online = 0; p->dash_until = 0; } break; } /* score is kept */
            case CP_EVENT_REMOVED: { player *p = find(e.player_id); if (p) memset(p, 0, sizeof *p); break; }
            case CP_EVENT_DISCONNECTED: host_lost = 1; break;
            case CP_EVENT_READY: host_lost = 0; break;
            case CP_EVENT_INVITATION: cp_session_join_url(session, url, sizeof url); break;
            case CP_EVENT_ERROR: fprintf(stderr, "%s: %s\n", e.code, e.message); if (e.fatal) running = 0; break;
            default: break;
        }
        double t = now(), dt = fmin(0.1, t - last); last = t;
        for (int i = 0; i < MAX_PLAYERS; i++) if (players[i].used && players[i].online) {
            player *p = &players[i]; float move[2];
            cp_session_movement(session, p->id, move);
            float speed = t < p->dash_until ? 24.0f : 8.0f;
            p->x = clampf(p->x + move[0] * (float)dt * speed, 1, W - 2); p->y = clampf(p->y + move[1] * (float)dt * speed * 0.5f, 1, H - 2);
            actions(session, p);
        }
        if (t - published >= 0.1) { publish(session); published = t; }
        if (t - drawn >= 0.2) { draw(url); drawn = t; }
        usleep(8000);
    }
    cp_session_close(session); /* releases input and closes the WebSocket */
    return 0;
}

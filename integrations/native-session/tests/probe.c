/* Test probe: a tiny game loop around cp_session that reports what the C session sees as text lines.
 * First stdin line: ControllerHost.credentials() JSON (optionally with "caFile") or
 * {"createRoom":{"relay":..,"gameId":..,"gameName":..,"caFile":..}}. Later lines are commands.
 * The host token is never printed. */
#define _POSIX_C_SOURCE 200809L
#include "controller_plus_session.h"
#include <math.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <unistd.h>

static const char *name_of(cp_event_type t) {
    static const char *names[] = {"NONE","WELCOME","READY","ROSTER","JOIN","RESUMED","LEAVE","REMOVED","INPUT","INVITATION","PLAYER_EVENT","FEEDBACK_RESULT","MOTION","VIEW_RESULT","DISCONNECTED","ERROR"};
    return names[t];
}
static const char *json_string(const char *json, const char *key, char *out, size_t size) {
    char pattern[64]; snprintf(pattern, sizeof pattern, "\"%s\":\"", key);
    const char *at = strstr(json, pattern); out[0] = 0;
    if (!at) return NULL;
    at += strlen(pattern);
    size_t i = 0; while (*at && *at != '"' && i + 1 < size) out[i++] = *at++;
    out[i] = 0; return out;
}
static void print_state(cp_session *s, const char *id) {
    tr_state st; int ok = cp_session_state(s, id, &st);
    printf("STATE id=%s ok=%d lx=%.2f ly=%.2f rx=%.2f ry=%.2f south=%.0f east=%.0f\n", id, ok, st.axes[0], st.axes[1], st.axes[2], st.axes[3], st.buttons[TR_SOUTH], st.buttons[TR_EAST]);
}
static void command(cp_session *s, char *line, int *running) {
    char verb[32] = {0}, id[TR_ID_SIZE] = {0}, arg[64] = {0};
    sscanf(line, "%31s %63s %63s", verb, id, arg);
    cp_result r = CP_INVALID;
    if (!strcmp(verb, "quit")) { *running = 0; return; }
    if (!strcmp(verb, "state")) { print_state(s, id); return; }
    if (!strcmp(verb, "url")) { char url[CP_URL_SIZE]; int n = cp_session_join_url(s, url, sizeof url); printf("URL n=%d %s\n", n, n > 0 ? url : ""); return; }
    if (!strcmp(verb, "features")) { printf("FEATURES %u ready=%d\n", cp_session_features(s), cp_session_ready(s)); return; }
    if (!strcmp(verb, "cue")) r = cp_session_cue(s, id, "game.hit", 0.7f, arg[0] ? arg : NULL);
    else if (!strcmp(verb, "rumble")) r = cp_session_rumble(s, id, 0.4f, 0.2f, 100, arg[0] ? arg : NULL);
    else if (!strcmp(verb, "stop")) r = cp_session_stop_feedback(s, id, TR_CHANNEL_ALL);
    else if (!strcmp(verb, "view")) { const char *v = "{\"kind\":\"gamepad\",\"id\":\"probe-view\",\"title\":\"Probe\"}"; r = cp_session_view(s, id, v, strlen(v)); }
    else if (!strcmp(verb, "patch")) { const char *p = "{\"surface\":\"probe-view\",\"parts\":{\"score\":{\"text\":\"1\"}}}"; r = cp_session_patch_surface(s, id, p, strlen(p)); }
    else if (!strcmp(verb, "instruments")) { const char *p = "{\"rpm\":0.5}"; r = cp_session_instruments(s, id, p, strlen(p)); }
    else if (!strcmp(verb, "public")) { const char *p = "{\"round\":3}"; r = cp_session_state_public(s, p, strlen(p)); }
    else if (!strcmp(verb, "remove")) r = cp_session_remove(s, id);
    else if (!strcmp(verb, "end")) r = cp_session_end_room(s);
    else if (!strcmp(verb, "bigview")) {
        size_t n = 20000; char *v = malloc(n + 64); strcpy(v, "{\"kind\":\"gamepad\",\"title\":\"");
        size_t k = strlen(v); memset(v + k, 'a', n); strcpy(v + k + n, "\"}");
        r = cp_session_view(s, id, v, strlen(v)); free(v);
    }
    printf("CMD %s result=%d\n", verb, (int)r);
}
int main(int argc, char **argv) {
    (void)argc; (void)argv;
    setvbuf(stdout, NULL, _IOLBF, 0);
    char *credentials = malloc(65537); size_t used = 0;
    int c; while (used < 65536 && (c = getchar()) != EOF && c != '\n') credentials[used++] = (char)c;
    credentials[used] = 0;
    char error[256] = "", ca[512];
    cp_options options; cp_options_init(&options);
    if (json_string(credentials, "caFile", ca, sizeof ca)) options.ca_file = ca;
    options.retry_delay_ms = 200;
    cp_session *session = NULL;
    if (strstr(credentials, "\"createRoom\"")) {
        cp_room_options ro; cp_room_options_init(&ro);
        char relay[256], gid[64], gname[96]; json_string(credentials, "relay", relay, sizeof relay);
        json_string(credentials, "gameId", gid, sizeof gid); json_string(credentials, "gameName", gname, sizeof gname);
        ro.relay = relay; ro.game_id = gid; ro.game_name = gname; ro.max_players = 4; ro.ca_file = options.ca_file;
        cp_room room;
        if (!cp_room_create(&ro, &room, error, sizeof error)) { printf("ROOM_FAILED %s\n", error); return 3; }
        printf("ROOM_CREATED code=%s url=%s svg=%d\n", room.join_code, room.join_url, room.qr_svg != NULL);
        session = cp_session_open_room(&room, &options, error, sizeof error);
        cp_room_free(&room);
    } else session = cp_session_open_credentials(credentials, used, &options, error, sizeof error);
    memset(credentials, 0, 65537); free(credentials);
    if (!session) { printf("OPEN_FAILED %s\n", error); return 2; }
    printf("OPENED abi=%u\n", cp_abi_version());
    int running = 1; char line[512]; size_t fill = 0;
    unsigned busy = 0; /* "busy <milliseconds>": a level load, nothing is read */
    while (running) {
        cp_event e;
        while (cp_session_poll(session, &e)) {
            switch (e.type) {
            case CP_EVENT_ERROR: printf("ERROR code=%s fatal=%d message=%s\n", e.code, e.fatal, e.message); break;
            case CP_EVENT_INPUT: printf("INPUT id=%s recovered=%d time=%.0f\n", e.player_id, e.recovered, e.time_ms); print_state(session, e.player_id); break;
            case CP_EVENT_PLAYER_EVENT: printf("PLAYER_EVENT id=%s event=%s payload=%.*s\n", e.player_id, e.event, (int)e.payload_length, e.payload_json); break;
            case CP_EVENT_FEEDBACK_RESULT: printf("FEEDBACK_RESULT id=%s request=%s status=%d\n", e.player_id, e.feedback_id, (int)e.feedback_status); break;
            case CP_EVENT_VIEW_RESULT: printf("VIEW_RESULT id=%s view=%s status=%d\n", e.player_id, e.view_id, (int)e.view_status); break;
            case CP_EVENT_MOTION: printf("MOTION id=%s tilt=%d receiving=%d\n", e.player_id, (int)e.tilt, e.receiving); break;
            case CP_EVENT_JOIN: case CP_EVENT_RESUMED: case CP_EVENT_LEAVE: case CP_EVENT_REMOVED: printf("%s id=%s name=%s\n", name_of(e.type), e.player_id, e.name); break;
            default: printf("%s\n", name_of(e.type)); break;
            }
        }
        const tr_roster *roster = cp_session_roster(session);
        for (size_t i = 0; roster && i < roster->count; i++) {
            const tr_player *p = &roster->players[i];
            for (int b = TR_SOUTH; b <= TR_EAST; b++) {
                uint32_t n = cp_session_presses(session, p->id, (enum tr_button)b);
                if (n) printf("PRESS id=%s button=%d count=%u\n", p->id, b, n);
            }
        }
        fd_set set; FD_ZERO(&set); FD_SET(STDIN_FILENO, &set); struct timeval wait = {0, 5000};
        if (select(STDIN_FILENO + 1, &set, NULL, NULL, &wait) > 0) {
            char ch; ssize_t n = read(STDIN_FILENO, &ch, 1);
            if (n <= 0) break;
            if (ch == '\n') { line[fill] = 0; fill = 0; if (sscanf(line, "busy %u", &busy) == 1) { printf("BUSY\n"); usleep(busy * 1000); printf("BACK\n"); } else command(session, line, &running); }
            else if (fill + 1 < sizeof line) line[fill++] = ch;
        }
    }
    cp_session_close(session);
    printf("CLOSED\n");
    return 0;
}

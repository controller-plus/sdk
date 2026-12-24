#ifndef CONTROLLER_PLUS_SESSION_H
#define CONTROLLER_PLUS_SESSION_H
/* Optional Controller+ host session for C and C++ games (and LuaJIT ffi.cdef).
 * It connects to a developer-hosted ws/wss ControllerHost or a relay room, runs the
 * JSON v1 host handshake and reconnects. All input, roster and press logic is the
 * unchanged C core in controller_plus.h. One background thread does network I/O;
 * every cp_session_* call below is meant for ONE game thread (the one that polls).
 * ABI notes: plain C structs, fixed-size char arrays, no bitfields, no callbacks.
 * For ffi.cdef strip the #include/#if lines and include controller_plus.h's cdef first. */
#include "controller_plus.h"
#ifdef __cplusplus
extern "C" {
#endif
#if defined(_WIN32)
#define CP_API __declspec(dllexport)
#else
#define CP_API __attribute__((visibility("default")))
#endif

#define CP_ABI_VERSION 1
#define CP_CODE_SIZE 48
#define CP_MESSAGE_SIZE 192
#define CP_URL_SIZE 2049
/* Extension bits for cp_options.features; the server grants only the intersection. */
#define CP_FEATURE_INPUT_TIME 1u
#define CP_FEATURE_SURFACE_PATCH 2u
#define CP_FEATURE_MOTION_STATE 4u
#define CP_FEATURE_VIEW_RESULT 8u

/* Result of every command. Only CP_SENT means the frame was handed to the socket;
 * it never means the phone received or obeyed it. */
typedef enum { CP_BUSY=-3, CP_NOT_NEGOTIATED=-2, CP_INVALID=-1, CP_NOT_READY=0, CP_SENT=1 } cp_result;

typedef struct cp_session cp_session;

typedef struct {
    unsigned struct_size;        /* set by cp_options_init; keep it when you copy the struct */
    const char *endpoint;        /* ws:// or wss:// URL without user info */
    const char *room;
    const char *host_token;      /* PRIVATE host authority. Never log it or send it to players. */
    const char *join_url;        /* optional initial invitation for players (not secret) */
    const char *ca_file;         /* optional extra PEM trust file for wss (private CA). NULL: system roots. */
    double input_timeout_seconds;/* hub stale-sample timeout; default 1.0 */
    unsigned retry_delay_ms;     /* first wait before connecting again, default 500; grows up to 5000 */
    int reconnect;               /* default 1 */
    unsigned features;           /* default: all CP_FEATURE_* bits */
} cp_options;

typedef enum {
    CP_EVENT_NONE=0,
    CP_EVENT_WELCOME,       /* connected and authenticated; roster not yet known */
    CP_EVENT_READY,         /* first authoritative roster of this connection: input is trusted now */
    CP_EVENT_ROSTER,        /* roster changed; read cp_session_roster() */
    CP_EVENT_JOIN,          /* new seat. player_id, name */
    CP_EVENT_RESUMED,       /* known seat returned. Its held buttons are re-learned without presses. */
    CP_EVENT_LEAVE,         /* seat offline; input already neutral. Keep game progress. */
    CP_EVENT_REMOVED,       /* seat is gone for good (removed or expired). Drop game progress. */
    CP_EVENT_INPUT,         /* sample applied to the hub. time_ms is game-clock milliseconds */
    CP_EVENT_INVITATION,    /* join link changed: read cp_session_join_url() */
    CP_EVENT_PLAYER_EVENT,  /* custom phone event: event, payload_json (validate it!) */
    CP_EVENT_FEEDBACK_RESULT,/* feedback_id, feedback_status. Not proof of physical output. */
    CP_EVENT_MOTION,        /* tilt, receiving */
    CP_EVENT_VIEW_RESULT,   /* view_id, view_status. Diagnostic only. */
    CP_EVENT_DISCONNECTED,  /* host connection lost: everything is neutral, seats show offline */
    CP_EVENT_ERROR          /* code, message, fatal. Never contains tokens. */
} cp_event_type;

typedef struct {
    cp_event_type type;
    char player_id[TR_ID_SIZE];
    char name[TR_NAME_SIZE];
    char code[CP_CODE_SIZE];       /* ERROR: e.g. unauthorized, transport_error, protocol_error */
    char message[CP_MESSAGE_SIZE]; /* ERROR */
    int fatal;                     /* ERROR: the session stopped retrying */
    int recovered;                 /* INPUT: host healed a stale release; no press was counted */
    double time_ms;                /* INPUT: tr_hub_input_time */
    char event[49];                /* PLAYER_EVENT */
    const char *payload_json;      /* PLAYER_EVENT: borrowed, valid until the next poll */
    size_t payload_length;
    char feedback_id[65];          /* FEEDBACK_RESULT */
    tr_feedback_status feedback_status;
    tr_tilt tilt; int receiving;   /* MOTION */
    char view_id[257]; tr_view_status view_status; /* VIEW_RESULT */
} cp_event;

CP_API unsigned cp_abi_version(void);
CP_API void cp_options_init(cp_options *options);
/* error may be NULL. Returns NULL on invalid options (error says why; it never holds the token). */
CP_API cp_session *cp_session_open(const cp_options *options,char *error,size_t error_capacity);
/* Accepts the JSON of ControllerHost.credentials(): endpoint, room, hostToken, joinURL.
 * base may be NULL (defaults) or supply ca_file, timeouts, features; its string fields are ignored. */
CP_API cp_session *cp_session_open_credentials(const char *json,size_t length,const cp_options *base,char *error,size_t error_capacity);
/* Releases input, stops the thread, closes the WebSocket and zeroizes the token. NULL is allowed. */
CP_API void cp_session_close(cp_session *session);

/* Drain one event (pumps the network queue, reconciles seats). Returns 1 with *event filled, 0 when idle.
 * Call in a loop each game frame until it returns 0. */
CP_API int cp_session_poll(cp_session *session,cp_event *event);
CP_API int cp_session_ready(const cp_session *session);
CP_API unsigned cp_session_features(const cp_session *session); /* granted CP_FEATURE_* bits */
/* Valid until the next poll. Seats offline or unknown while not ready. */
CP_API const tr_roster *cp_session_roster(const cp_session *session);
/* 1 and the held state if the seat is connected and ready (neutral until it sends input); otherwise 0 and neutral. Players are keyed by player id, never by name. */
CP_API int cp_session_state(cp_session *session,const char *player_id,tr_state *state);
/* Press count since the last take (0 when not ready). Held state at (re)connect never counts. */
CP_API uint32_t cp_session_presses(cp_session *session,const char *player_id,enum tr_button button);
CP_API int cp_session_movement(cp_session *session,const char *player_id,float output[2]);
CP_API int cp_session_clock(cp_session *session,const char *player_id,tr_clock_estimate *estimate);
/* Copies the current invitation for players (NOT the host token). Returns its length, 0 if none, -1 if too small. */
CP_API int cp_session_join_url(const cp_session *session,char *output,size_t capacity);

/* Commands. Player ids are strings from the roster. request_id may be NULL. */
CP_API cp_result cp_session_cue(cp_session *session,const char *player_id,const char *cue,float volume,const char *request_id);
CP_API cp_result cp_session_rumble(cp_session *session,const char *player_id,float low,float high,unsigned duration_ms,const char *request_id);
CP_API cp_result cp_session_stop_feedback(cp_session *session,const char *player_id,tr_feedback_channel channel);
CP_API cp_result cp_session_view(cp_session *session,const char *player_id,const char *view_json,size_t length);
CP_API cp_result cp_session_instruments(cp_session *session,const char *player_id,const char *patch_json,size_t length);
CP_API cp_result cp_session_patch_surface(cp_session *session,const char *player_id,const char *patch_json,size_t length); /* needs CP_FEATURE_SURFACE_PATCH */
CP_API cp_result cp_session_state_public(cp_session *session,const char *public_json,size_t length);
CP_API cp_result cp_session_remove(cp_session *session,const char *player_id);
/* Relay rooms: ends the room on the relay now (phones leave, the code is freed). */
CP_API cp_result cp_session_end_room(cp_session *session);
/* Escape hatch for a frame you built with the tr_command_* builders. */
CP_API cp_result cp_session_send(cp_session *session,const char *frame,size_t length);

/* Relay room creation (POST <relay>/relay/api/rooms). https only, except loopback. Blocking: call it while your game loads. */
typedef struct {
    unsigned struct_size;
    const char *relay;        /* origin, e.g. https://controller.plus; NULL: the Controller+ relay that answers this computer fastest */
    const char *game_id;      /* 1-48 lowercase letters, digits, dashes */
    const char *game_name;    /* 1-80 characters */
    unsigned max_players;     /* 0: relay default */
    const char *ca_file;      /* optional extra PEM trust file */
    unsigned timeout_ms;      /* default 8000 */
} cp_room_options;
typedef struct {
    char endpoint[512];
    char room[64];
    char host_token[257];     /* PRIVATE */
    char join_url[CP_URL_SIZE];/* show to players */
    char join_code[16];       /* six characters players can type; may be empty */
    char expires[48];
    char *qr_svg;             /* malloc'd SVG of the invitation, or NULL. Free with cp_room_free. */
} cp_room;
CP_API void cp_room_options_init(cp_room_options *options);
CP_API int cp_room_create(const cp_room_options *options,cp_room *room,char *error,size_t error_capacity); /* 1 ok, 0 failed */
CP_API cp_session *cp_session_open_room(const cp_room *room,const cp_options *base,char *error,size_t error_capacity);
CP_API void cp_room_free(cp_room *room); /* zeroizes the token */
#ifdef __cplusplus
}
#endif
#endif

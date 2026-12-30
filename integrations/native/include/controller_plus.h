#ifndef CONTROLLER_PLUS_H
#define CONTROLLER_PLUS_H
#include <stddef.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
#define TR_MAX_DEVICES 32
#define TR_ID_SIZE 64
#define TR_NAME_SIZE 128
/* Positional controls; glyphs and controller brands do not change these IDs. */
enum tr_button { TR_SOUTH,TR_EAST,TR_WEST,TR_NORTH,TR_L1,TR_R1,TR_L2,TR_R2,TR_SELECT,TR_START,TR_L3,TR_R3,TR_UP,TR_DOWN,TR_LEFT,TR_RIGHT };
typedef struct { float axes[4];float buttons[16]; } tr_state;
typedef enum { TR_TIME_NONE,TR_TIME_HOST,TR_TIME_SOURCE } tr_time_kind;
typedef struct { double offset_ms,jitter_ms;size_t samples; } tr_clock_estimate;
/* Zero-initialize; milliseconds throughout. Reset on resume and host reconnect. */
typedef struct {
    double received[128],offsets[128],raw,source,arrival;
    size_t count;
    double sequence;
    int has_sequence,wire_sequence;
} tr_input_clock;
/* Legacy packet.removed means device-left, not permanent seat removal. */
typedef struct {
    char id[TR_ID_SIZE];tr_state state;int removed;
    double time,sequence;tr_time_kind time_kind;int has_sequence,wire_sequence;
} tr_packet;
typedef struct {
    char id[TR_ID_SIZE];tr_state state;double last_seen;int connected;uint64_t disconnected_order;
    double input_time_ms;tr_input_clock clock;tr_time_kind time_kind;
} tr_device;
typedef struct { tr_device devices[TR_MAX_DEVICES];double timeout;uint64_t disconnect_order; } tr_hub;
typedef struct { int buttons[16];int axes[4];float deadzone;int invert_y; } tr_profile;
typedef struct { char id[TR_ID_SIZE];char name[TR_NAME_SIZE];int connected; } tr_player;
typedef struct { tr_player players[TR_MAX_DEVICES];size_t count; } tr_roster;
typedef enum { TR_JOIN,TR_LEAVE,TR_RESUMED,TR_REMOVED } tr_lifecycle;
typedef void (*tr_lifecycle_callback)(void *context,tr_lifecycle event,const tr_player *player);
typedef struct { char token[257];char join_url[2049]; } tr_invitation;
/* JSON joinURL is decoded into the C member join_url. A token-only link leaves it empty. */
typedef enum { TR_FEEDBACK_PLAYED,TR_FEEDBACK_FALLBACK,TR_FEEDBACK_UNAVAILABLE,TR_FEEDBACK_RATE_LIMITED } tr_feedback_status;
typedef struct { char id[65];tr_feedback_status status; } tr_feedback_receipt;
typedef enum { TR_TILT_ON,TR_TILT_OFF,TR_TILT_NEEDS_PERMISSION,TR_TILT_DENIED,TR_TILT_UNAVAILABLE } tr_tilt;
typedef struct { tr_tilt tilt;int receiving; } tr_motion;
typedef struct { char player_id[TR_ID_SIZE];tr_motion motion; } tr_motion_event;
typedef enum { TR_VIEW_SHOWN,TR_VIEW_FALLBACK,TR_VIEW_UNSUPPORTED } tr_view_status;
typedef struct { char player_id[TR_ID_SIZE];char id[257];tr_view_status status; } tr_view_result;
typedef struct {
    char player_id[TR_ID_SIZE];
    char event[49];
    /* Borrowed JSON object: valid only while the original input buffer is unchanged. */
    const char *payload_json;
    size_t payload_length;
    tr_feedback_receipt receipt; /* Set only for TR_HOST_FEEDBACK_RESULT. */
} tr_player_event;
typedef enum { TR_HOST_DEVICE_INPUT,TR_HOST_DEVICE_LEFT,TR_HOST_INVITATION,TR_HOST_PLAYER_EVENT,TR_HOST_FEEDBACK_RESULT,TR_HOST_MOTION_STATE,TR_HOST_VIEW_RESULT } tr_host_event_type;
typedef struct {
    tr_host_event_type type;
    union { tr_packet device;tr_invitation invitation;tr_player_event player;tr_motion_event motion;tr_view_result view; } data;
} tr_host_event;
/* Zero-initialize one accumulator per player. Counts saturate at UINT32_MAX. */
typedef struct { uint32_t pending[16];uint16_t held; } tr_button_edges;
typedef enum { TR_FEEDBACK_CUE,TR_FEEDBACK_RUMBLE,TR_FEEDBACK_STOP } tr_feedback_mode;
typedef enum { TR_CHANNEL_ALL,TR_CHANNEL_SOUND,TR_CHANNEL_VIBRATION } tr_feedback_channel;
typedef struct {
    tr_feedback_mode mode;
    const char *id; /* Optional request ID; NULL omits it. */
    const char *cue;
    float volume,low,high;
    unsigned duration_ms;
    tr_feedback_channel channel;
} tr_feedback;
/* Returns 1 for an input/left frame, 0 for another frame type, -1 for malformed data. */
int tr_decode_host_frame(const char *json,size_t length,tr_packet *output);
/* Input, left, invitation, player-event (including feedback receipts),
   motion status and view results. Negotiation remains transport-owned.
   Returns 1 when decoded, 0 for other frame types, -1 for malformed/oversize data.
   Output is unchanged on 0/-1. Transport and the input buffer remain caller-owned. */
int tr_decode_event(const char *json,size_t length,tr_host_event *output);
/* Also returns whether the input restores a previously received held state after a stall. */
int tr_decode_event_with_recovery(const char *json,size_t length,tr_host_event *output,int *recovered);
void tr_hub_init(tr_hub *hub,double timeout_seconds);
/* Both return 0 on success, -1 for invalid arguments or no available device slot. */
int tr_hub_apply(tr_hub *hub,const tr_packet *packet,double monotonic_seconds);
int tr_hub_update(tr_hub *hub,const char *id,const tr_state *state,double monotonic_seconds);
/* Arrival uses the caller's monotonic seconds; input time is in that clock's milliseconds.
   Direct-host time is mapped from Node's clock; relay at is mapped from the phone's clock. */
int tr_hub_input_time(const tr_hub *hub,const char *id,double *time_ms);
int tr_hub_clock(const tr_hub *hub,const char *id,tr_clock_estimate *estimate);
/* Sample returns converted milliseconds, or NAN for invalid input. Repeated/stale
   sequences return arrival without adding a point. has_sequence=0 accepts every stamp. */
double tr_input_clock_sample(tr_input_clock *clock,double at_ms,double arrival_ms,int has_sequence,double sequence,int wire_sequence);
int tr_input_clock_read(const tr_input_clock *clock,tr_clock_estimate *estimate);
/* Feed EVERY sample, including neutral on leave, before polling from the game loop.
   update returns 0 on success, -1 on invalid input. take returns and clears a count. */
int tr_button_edges_update(tr_button_edges *edges,const tr_state *state);
/* A recovered sample restores the held mask and preserves previously queued presses. */
int tr_button_edges_apply(tr_button_edges *edges,const tr_state *state,int recovered);
uint32_t tr_button_edges_take(tr_button_edges *edges,enum tr_button button);
void tr_hub_disconnect(tr_hub *hub,const char *id);
/* A disconnect keeps the ID until space is needed. Forget permanently releases it. */
void tr_hub_forget(tr_hub *hub,const char *id);
void tr_hub_disconnect_all(tr_hub *hub);
void tr_hub_neutralize(tr_hub *hub);
const tr_state *tr_hub_state(tr_hub *hub,const char *id,double monotonic_seconds);
/* Decoders return 1 for their frame, 0 for another type, -1 for malformed/oversize data.
   Output is unchanged on failure. Rosters over TR_MAX_DEVICES are rejected in full. */
int tr_decode_roster(const char *json,size_t length,tr_roster *output);
int tr_decode_invitation(const char *json,size_t length,tr_invitation *output);
/* Returned player belongs to the roster and lasts until its next update. */
const tr_player *tr_roster_find(const tr_roster *roster,const char *id);
/* Reconcile an authoritative roster. Callbacks run after the roster is updated.
   TR_RESUMED replaces TR_JOIN for a known seat. Removing a connected seat emits
   TR_LEAVE followed by TR_REMOVED. Callback player pointers are temporary. */
int tr_roster_apply(tr_roster *roster,const tr_roster *snapshot,tr_lifecycle_callback callback,void *context);
void tr_roster_disconnect(tr_roster *roster,tr_lifecycle_callback callback,void *context);
/* Builders return UTF-8 bytes excluding NUL, or -1. On failure output is empty.
   They build commands only; the caller owns readiness, sending and server errors. */
int tr_command_feedback(char *output,size_t capacity,const char *player_id,const tr_feedback *feedback);
int tr_command_view(char *output,size_t capacity,const char *player_id,const char *view_json,size_t length);
/* Strict game-readout patch: rpm, shift, stall, lcd, attitude, charge; null deletes a field. */
int tr_command_instruments(char *output,size_t capacity,const char *player_id,const char *patch_json,size_t length);
/* Strict display-only patch. The transport must negotiate surface-patch before sending.
   LCD title/text/sub allow 80/512/256 UTF-16 units; keys allow 96-unit labels.
   LCD meter/flash objects replace the whole field; null clears it.
   Target existence, merging, 20 Hz coalescing and old-phone fallback belong to the host. */
int tr_command_patch_surface(char *output,size_t capacity,const char *player_id,const char *patch_json,size_t length);
int tr_command_state(char *output,size_t capacity,const char *public_json,size_t length);
int tr_command_remove(char *output,size_t capacity,const char *player_id);
void tr_profile_default(tr_profile *profile);
int tr_profile_apply(const tr_profile *profile,const tr_state *input,tr_state *output);
void tr_move_vector(const tr_state *state,float deadzone,float output[2]);
/* Optional 32-byte input codec: TR, version, type, LE sequence, four i16 axes, sixteen u8 buttons. */
int tr_encode_input32(const tr_state *state,uint32_t sequence,uint8_t output[32]);
int tr_decode_input32(const uint8_t *data,size_t length,tr_state *state,uint32_t *sequence);
#ifdef __cplusplus
}
#endif
#endif

-- Hand copy of the declarations from controller_plus.h and controller_plus_session.h
-- (ABI version 1). tests/check_layout.lua compiles the real headers and compares sizes
-- and offsets, so a drift fails the test. Do not edit one side without the other.
return [[
typedef enum { TR_SOUTH,TR_EAST,TR_WEST,TR_NORTH,TR_L1,TR_R1,TR_L2,TR_R2,TR_SELECT,TR_START,TR_L3,TR_R3,TR_UP,TR_DOWN,TR_LEFT,TR_RIGHT } tr_button;
typedef struct { float axes[4]; float buttons[16]; } tr_state;
typedef struct { double offset_ms,jitter_ms; size_t samples; } tr_clock_estimate;
typedef struct { char id[64]; char name[128]; int connected; } tr_player;
typedef struct { tr_player players[32]; size_t count; } tr_roster;
typedef enum { TR_FEEDBACK_PLAYED,TR_FEEDBACK_FALLBACK,TR_FEEDBACK_UNAVAILABLE,TR_FEEDBACK_RATE_LIMITED } tr_feedback_status;
typedef enum { TR_TILT_ON,TR_TILT_OFF,TR_TILT_NEEDS_PERMISSION,TR_TILT_DENIED,TR_TILT_UNAVAILABLE } tr_tilt;
typedef enum { TR_VIEW_SHOWN,TR_VIEW_FALLBACK,TR_VIEW_UNSUPPORTED } tr_view_status;
typedef enum { TR_CHANNEL_ALL,TR_CHANNEL_SOUND,TR_CHANNEL_VIBRATION } tr_feedback_channel;

typedef enum { CP_BUSY=-3, CP_NOT_NEGOTIATED=-2, CP_INVALID=-1, CP_NOT_READY=0, CP_SENT=1 } cp_result;
typedef struct cp_session cp_session;
typedef struct {
    unsigned struct_size;
    const char *endpoint;
    const char *room;
    const char *host_token;
    const char *join_url;
    const char *ca_file;
    double input_timeout_seconds;
    unsigned retry_delay_ms;
    int reconnect;
    unsigned features;
} cp_options;
typedef enum {
    CP_EVENT_NONE=0, CP_EVENT_WELCOME, CP_EVENT_READY, CP_EVENT_ROSTER, CP_EVENT_JOIN, CP_EVENT_RESUMED,
    CP_EVENT_LEAVE, CP_EVENT_REMOVED, CP_EVENT_INPUT, CP_EVENT_INVITATION, CP_EVENT_PLAYER_EVENT,
    CP_EVENT_FEEDBACK_RESULT, CP_EVENT_MOTION, CP_EVENT_VIEW_RESULT, CP_EVENT_DISCONNECTED, CP_EVENT_ERROR
} cp_event_type;
typedef struct {
    cp_event_type type;
    char player_id[64];
    char name[128];
    char code[48];
    char message[192];
    int fatal;
    int recovered;
    double time_ms;
    char event[49];
    const char *payload_json;
    size_t payload_length;
    char feedback_id[65];
    tr_feedback_status feedback_status;
    tr_tilt tilt; int receiving;
    char view_id[257]; tr_view_status view_status;
} cp_event;

unsigned cp_abi_version(void);
void cp_options_init(cp_options *options);
cp_session *cp_session_open(const cp_options *options,char *error,size_t error_capacity);
cp_session *cp_session_open_credentials(const char *json,size_t length,const cp_options *base,char *error,size_t error_capacity);
void cp_session_close(cp_session *session);
int cp_session_poll(cp_session *session,cp_event *event);
int cp_session_ready(const cp_session *session);
unsigned cp_session_features(const cp_session *session);
const tr_roster *cp_session_roster(const cp_session *session);
int cp_session_state(cp_session *session,const char *player_id,tr_state *state);
uint32_t cp_session_presses(cp_session *session,const char *player_id,tr_button button);
int cp_session_movement(cp_session *session,const char *player_id,float output[2]);
int cp_session_clock(cp_session *session,const char *player_id,tr_clock_estimate *estimate);
int cp_session_join_url(const cp_session *session,char *output,size_t capacity);
cp_result cp_session_cue(cp_session *session,const char *player_id,const char *cue,float volume,const char *request_id);
cp_result cp_session_rumble(cp_session *session,const char *player_id,float low,float high,unsigned duration_ms,const char *request_id);
cp_result cp_session_stop_feedback(cp_session *session,const char *player_id,tr_feedback_channel channel);
cp_result cp_session_view(cp_session *session,const char *player_id,const char *view_json,size_t length);
cp_result cp_session_instruments(cp_session *session,const char *player_id,const char *patch_json,size_t length);
cp_result cp_session_patch_surface(cp_session *session,const char *player_id,const char *patch_json,size_t length);
cp_result cp_session_state_public(cp_session *session,const char *public_json,size_t length);
cp_result cp_session_remove(cp_session *session,const char *player_id);
cp_result cp_session_end_room(cp_session *session);
cp_result cp_session_send(cp_session *session,const char *frame,size_t length);

typedef struct {
    unsigned struct_size;
    const char *relay;
    const char *game_id;
    const char *game_name;
    unsigned max_players;
    const char *ca_file;
    unsigned timeout_ms;
} cp_room_options;
typedef struct {
    char endpoint[512];
    char room[64];
    char host_token[257];
    char join_url[2049];
    char join_code[16];
    char expires[48];
    char *qr_svg;
} cp_room;
void cp_room_options_init(cp_room_options *options);
int cp_room_create(const cp_room_options *options,cp_room *room,char *error,size_t error_capacity);
cp_session *cp_session_open_room(const cp_room *room,const cp_options *base,char *error,size_t error_capacity);
void cp_room_free(cp_room *room);
]]

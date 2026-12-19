/* controller_plus_core: the same small interface as controller_plus/ffi_backend.lua, for
 * runtimes without the LuaJIT FFI (Lua 5.1 to 5.4 and LuaJIT as a plain C module).
 * It only wraps the native session library; there is no network code here.
 * Build with CMakeLists.txt in this folder. */
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <lua.h>
#include <lauxlib.h>
#include "controller_plus_session.h"

#if LUA_VERSION_NUM >= 502
#define LEN(L, i) ((size_t)lua_rawlen((L), (i)))
#else
#define LEN(L, i) ((size_t)lua_objlen((L), (i)))
#endif

#define META "controller_plus.session"
typedef struct { cp_session *session; } handle;

static const char *const EVENT_NAMES[] = { "none", "welcome", "ready", "roster", "join", "resumed", "leave",
  "removed", "input", "invitation", "player-event", "feedback-result", "motion", "view-result", "disconnected", "error" };
static const char *const FEEDBACK[] = { "played", "fallback", "unavailable", "rate_limited" };
static const char *const TILT[] = { "on", "off", "needs-permission", "denied", "unavailable" };
static const char *const VIEW[] = { "shown", "fallback", "unsupported" };

static handle *self(lua_State *L) {
  handle *h = (handle *)luaL_checkudata(L, 1, META);
  return h;
}
static cp_session *live(lua_State *L) { return self(L)->session; }

static int push_result(lua_State *L, cp_result r) {
  if (r == CP_SENT) { lua_pushboolean(L, 1); return 1; }
  lua_pushboolean(L, 0);
  lua_pushstring(L, r == CP_BUSY ? "busy" : r == CP_NOT_NEGOTIATED ? "not_negotiated" : r == CP_NOT_READY ? "not_ready" : "invalid");
  return 2;
}

static int core_load(lua_State *L) {
  (void)L;
  if (cp_abi_version() != CP_ABI_VERSION) {
    lua_pushboolean(L, 0);
    lua_pushstring(L, "controller_plus_core was built for another native session ABI");
    return 2;
  }
  lua_pushboolean(L, 1);
  return 1;
}

static const char *opt_string(lua_State *L, int table, const char *key) {
  const char *v = NULL;
  lua_getfield(L, table, key);
  if (lua_isstring(L, -1)) v = lua_tostring(L, -1);
  lua_pop(L, 1);
  return v;
}

static int core_open_credentials(lua_State *L) {
  size_t length;
  const char *json = luaL_checklstring(L, 1, &length);
  cp_options base;
  char error[256] = "";
  handle *h;
  cp_options_init(&base);
  if (lua_istable(L, 2)) {
    /* The strings stay alive on the Lua stack until the call returns. */
    base.ca_file = opt_string(L, 2, "ca_file");
    lua_getfield(L, 2, "input_timeout"); if (lua_isnumber(L, -1)) base.input_timeout_seconds = lua_tonumber(L, -1);
    lua_getfield(L, 2, "retry_ms"); if (lua_isnumber(L, -1)) base.retry_delay_ms = (unsigned)lua_tonumber(L, -1);
    lua_getfield(L, 2, "reconnect"); if (!lua_isnil(L, -1)) base.reconnect = lua_toboolean(L, -1);
    lua_getfield(L, 2, "features"); if (lua_isnumber(L, -1)) base.features = (unsigned)lua_tonumber(L, -1);
    lua_pop(L, 4);
  }
  h = (handle *)lua_newuserdata(L, sizeof(handle));
  h->session = cp_session_open_credentials(json, length, &base, error, sizeof error);
  if (!h->session) { lua_pushnil(L); lua_pushstring(L, error); return 2; }
  luaL_getmetatable(L, META); lua_setmetatable(L, -2);
  return 1;
}

static int m_close(lua_State *L) {
  handle *h = self(L);
  if (h->session) { cp_session_close(h->session); h->session = NULL; }
  return 0;
}

static void set_str(lua_State *L, const char *key, const char *value) { lua_pushstring(L, value); lua_setfield(L, -2, key); }

static int m_poll(lua_State *L) {
  cp_session *s = live(L);
  cp_event e;
  if (!s || cp_session_poll(s, &e) != 1) { lua_pushnil(L); return 1; }
  lua_newtable(L);
  set_str(L, "type", (unsigned)e.type < 16 ? EVENT_NAMES[e.type] : "unknown");
  switch (e.type) {
    case CP_EVENT_JOIN: case CP_EVENT_RESUMED: set_str(L, "id", e.player_id); set_str(L, "name", e.name); break;
    case CP_EVENT_LEAVE: case CP_EVENT_REMOVED: case CP_EVENT_MOTION: set_str(L, "id", e.player_id); break;
    case CP_EVENT_INPUT:
      set_str(L, "id", e.player_id);
      lua_pushboolean(L, e.recovered != 0); lua_setfield(L, -2, "recovered");
      lua_pushnumber(L, e.time_ms); lua_setfield(L, -2, "time_ms");
      break;
    case CP_EVENT_PLAYER_EVENT:
      set_str(L, "id", e.player_id); set_str(L, "name", e.name); set_str(L, "event", e.event);
      if (e.payload_json) lua_pushlstring(L, e.payload_json, e.payload_length); else lua_pushstring(L, "{}");
      lua_setfield(L, -2, "payload");
      break;
    case CP_EVENT_FEEDBACK_RESULT:
      set_str(L, "id", e.player_id); set_str(L, "feedback_id", e.feedback_id);
      set_str(L, "status", (unsigned)e.feedback_status < 4 ? FEEDBACK[e.feedback_status] : "unavailable");
      break;
    case CP_EVENT_VIEW_RESULT:
      set_str(L, "id", e.player_id); set_str(L, "view_id", e.view_id);
      set_str(L, "status", (unsigned)e.view_status < 3 ? VIEW[e.view_status] : "unsupported");
      break;
    case CP_EVENT_ERROR:
      set_str(L, "code", e.code); set_str(L, "message", e.message);
      lua_pushboolean(L, e.fatal != 0); lua_setfield(L, -2, "fatal");
      break;
    default: break;
  }
  if (e.type == CP_EVENT_MOTION) {
    set_str(L, "tilt", (unsigned)e.tilt < 5 ? TILT[e.tilt] : "unavailable");
    lua_pushboolean(L, e.receiving != 0); lua_setfield(L, -2, "receiving");
  }
  return 1;
}

static int m_ready(lua_State *L) { cp_session *s = live(L); lua_pushboolean(L, s && cp_session_ready(s)); return 1; }
static int m_features(lua_State *L) { cp_session *s = live(L); lua_pushnumber(L, s ? cp_session_features(s) : 0); return 1; }

static int m_roster(lua_State *L) {
  cp_session *s = live(L);
  const tr_roster *r = s ? cp_session_roster(s) : NULL;
  size_t i;
  lua_newtable(L);
  if (!r) return 1;
  for (i = 0; i < r->count && i < TR_MAX_DEVICES; i++) {
    lua_newtable(L);
    set_str(L, "id", r->players[i].id); set_str(L, "name", r->players[i].name);
    lua_pushboolean(L, r->players[i].connected != 0); lua_setfield(L, -2, "connected");
    lua_rawseti(L, -2, (int)i + 1);
  }
  return 1;
}

static int m_state(lua_State *L) {
  cp_session *s = live(L);
  const char *id = luaL_checkstring(L, 2);
  tr_state st;
  int i, ok = 0;
  luaL_checktype(L, 3, LUA_TTABLE);
  memset(&st, 0, sizeof st);
  if (s) ok = cp_session_state(s, id, &st) == 1;
  for (i = 0; i < 4; i++) { lua_pushnumber(L, ok ? st.axes[i] : 0); lua_rawseti(L, 3, i + 1); }
  for (i = 0; i < 16; i++) { lua_pushnumber(L, ok ? st.buttons[i] : 0); lua_rawseti(L, 3, i + 5); }
  lua_pushboolean(L, ok);
  return 1;
}

static int m_presses(lua_State *L) {
  cp_session *s = live(L);
  const char *id = luaL_checkstring(L, 2);
  lua_Integer b = luaL_checkinteger(L, 3);
  lua_pushnumber(L, s && b >= 0 && b < 16 ? (lua_Number)cp_session_presses(s, id, (enum tr_button)b) : 0);
  return 1;
}

static int m_movement(lua_State *L) {
  cp_session *s = live(L);
  float v[2] = { 0, 0 };
  if (!s || cp_session_movement(s, luaL_checkstring(L, 2), v) != 1) v[0] = v[1] = 0;
  lua_pushnumber(L, v[0]); lua_pushnumber(L, v[1]);
  return 2;
}

static int m_clock(lua_State *L) {
  cp_session *s = live(L);
  tr_clock_estimate e;
  if (!s || cp_session_clock(s, luaL_checkstring(L, 2), &e) != 1) { lua_pushnil(L); return 1; }
  lua_newtable(L);
  lua_pushnumber(L, e.offset_ms); lua_setfield(L, -2, "offset_ms");
  lua_pushnumber(L, e.jitter_ms); lua_setfield(L, -2, "jitter_ms");
  lua_pushnumber(L, (lua_Number)e.samples); lua_setfield(L, -2, "samples");
  return 1;
}

static int m_join_url(lua_State *L) {
  cp_session *s = live(L);
  char url[CP_URL_SIZE];
  int n = s ? cp_session_join_url(s, url, sizeof url) : 0;
  if (n <= 0) { lua_pushnil(L); return 1; }
  lua_pushlstring(L, url, (size_t)n);
  return 1;
}

static const char *opt_arg(lua_State *L, int i) { return lua_isnoneornil(L, i) ? NULL : luaL_checkstring(L, i); }

static int m_cue(lua_State *L) {
  cp_session *s = live(L);
  if (!s) return push_result(L, CP_NOT_READY);
  return push_result(L, cp_session_cue(s, luaL_checkstring(L, 2), luaL_checkstring(L, 3), (float)luaL_checknumber(L, 4), opt_arg(L, 5)));
}
static int m_rumble(lua_State *L) {
  cp_session *s = live(L);
  if (!s) return push_result(L, CP_NOT_READY);
  return push_result(L, cp_session_rumble(s, luaL_checkstring(L, 2), (float)luaL_checknumber(L, 3), (float)luaL_checknumber(L, 4),
    (unsigned)luaL_checknumber(L, 5), opt_arg(L, 6)));
}
static int m_stop_feedback(lua_State *L) {
  cp_session *s = live(L);
  const char *c = luaL_checkstring(L, 3);
  if (!s) return push_result(L, CP_NOT_READY);
  return push_result(L, cp_session_stop_feedback(s, luaL_checkstring(L, 2),
    strcmp(c, "sound") == 0 ? TR_CHANNEL_SOUND : strcmp(c, "vibration") == 0 ? TR_CHANNEL_VIBRATION : TR_CHANNEL_ALL));
}

#define JSON_COMMAND(name, call) \
  static int name(lua_State *L) { \
    cp_session *s = live(L); size_t n; const char *id = luaL_checkstring(L, 2), *json = luaL_checklstring(L, 3, &n); \
    if (!s) return push_result(L, CP_NOT_READY); \
    return push_result(L, call); }
JSON_COMMAND(m_view, cp_session_view(s, id, json, n))
JSON_COMMAND(m_instruments, cp_session_instruments(s, id, json, n))
JSON_COMMAND(m_patch_surface, cp_session_patch_surface(s, id, json, n))

static int m_state_public(lua_State *L) {
  cp_session *s = live(L); size_t n; const char *json = luaL_checklstring(L, 2, &n);
  if (!s) return push_result(L, CP_NOT_READY);
  return push_result(L, cp_session_state_public(s, json, n));
}
static int m_remove(lua_State *L) {
  cp_session *s = live(L);
  if (!s) return push_result(L, CP_NOT_READY);
  return push_result(L, cp_session_remove(s, luaL_checkstring(L, 2)));
}
static int m_end_room(lua_State *L) {
  cp_session *s = live(L);
  if (!s) return push_result(L, CP_NOT_READY);
  return push_result(L, cp_session_end_room(s));
}

static int core_create_room(lua_State *L) {
  cp_room_options o;
  cp_room room;
  char error[256] = "";
  luaL_checktype(L, 1, LUA_TTABLE);
  cp_room_options_init(&o);
  o.relay = opt_string(L, 1, "relay"); o.game_id = opt_string(L, 1, "game_id"); o.game_name = opt_string(L, 1, "game_name");
  o.ca_file = opt_string(L, 1, "ca_file");
  lua_getfield(L, 1, "max_players"); if (lua_isnumber(L, -1)) o.max_players = (unsigned)lua_tonumber(L, -1);
  lua_pop(L, 1);
  memset(&room, 0, sizeof room);
  if (cp_room_create(&o, &room, error, sizeof error) != 1) { lua_pushnil(L); lua_pushstring(L, error); return 2; }
  lua_newtable(L);
  set_str(L, "endpoint", room.endpoint); set_str(L, "room", room.room); set_str(L, "host_token", room.host_token);
  set_str(L, "join_url", room.join_url); set_str(L, "join_code", room.join_code); set_str(L, "expires", room.expires);
  if (room.qr_svg) set_str(L, "qr_svg", room.qr_svg);
  cp_room_free(&room);
  return 1;
}

static const luaL_Reg methods[] = {
  { "close", m_close }, { "poll", m_poll }, { "ready", m_ready }, { "features", m_features }, { "roster", m_roster },
  { "state", m_state }, { "presses", m_presses }, { "movement", m_movement }, { "clock", m_clock }, { "join_url", m_join_url },
  { "cue", m_cue }, { "rumble", m_rumble }, { "stop_feedback", m_stop_feedback }, { "view", m_view },
  { "instruments", m_instruments }, { "patch_surface", m_patch_surface }, { "state_public", m_state_public },
  { "remove", m_remove }, { "end_room", m_end_room }, { NULL, NULL } };

static void register_into(lua_State *L, const luaL_Reg *list) {
  for (; list->name; list++) { lua_pushcfunction(L, list->func); lua_setfield(L, -2, list->name); }
}

int luaopen_controller_plus_core(lua_State *L) {
  luaL_newmetatable(L, META);
  lua_pushvalue(L, -1); lua_setfield(L, -2, "__index");
  lua_pushcfunction(L, m_close); lua_setfield(L, -2, "__gc");
  register_into(L, methods);
  lua_pop(L, 1);
  lua_newtable(L);
  lua_pushcfunction(L, core_load); lua_setfield(L, -2, "load");
  lua_pushcfunction(L, core_open_credentials); lua_setfield(L, -2, "open_credentials");
  lua_pushcfunction(L, core_create_room); lua_setfield(L, -2, "create_room_raw");
  lua_pushstring(L, "lua-c-module"); lua_setfield(L, -2, "name");
  return 1;
}

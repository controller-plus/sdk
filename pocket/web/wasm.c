// The browser's door to the Pocket core. No libc in there, so the four memory functions a compiler may ask for are here.
#include "../pocket.h"
#define OUT(name) __attribute__((export_name(#name)))
typedef __SIZE_TYPE__ size_t;
void *memset(void *d, int c, size_t n) { unsigned char *p = d; while (n--) *p++ = (unsigned char)c; return d; }
void *memcpy(void *restrict d, const void *restrict s, size_t n) { unsigned char *p = d; const unsigned char *q = s; while (n--) *p++ = *q++; return d; }
void *memmove(void *d, const void *s, size_t n) { unsigned char *p = d; const unsigned char *q = s; if (p < q) while (n--) *p++ = *q++; else while (n--) p[n] = q[n]; return d; }
int memcmp(const void *a, const void *b, size_t n) { const unsigned char *p = a, *q = b; for (; n--; p++, q++) if (*p != *q) return *p - *q; return 0; }
static float sound[48000];
OUT(boot) void w_boot(int mode, uint32_t seed) { pk_boot(mode, seed); }
OUT(pad) PkPad *w_pad(void) { return pk_pad(); }
OUT(tick) void w_tick(void) { pk_tick(); }
OUT(rgba) const uint32_t *w_rgba(void) { return pk_rgba(); }
OUT(width) int w_width(void) { return pk_width(); }
OUT(height) int w_height(void) { return pk_height(); }
OUT(phase) int w_phase(void) { return pk_phase(); }
OUT(choice) int w_choice(void) { return pk_choice(); }
OUT(count) int w_count(void) { return pk_count(); }
OUT(choose) void w_choose(int i) { pk_choose(i); }
OUT(begin) void w_begin(void) { pk_begin(); }
OUT(leave) void w_leave(void) { pk_leave(); }
OUT(pause) void w_pause(void) { pk_pause(); }
OUT(shapes) void w_shapes(int on) { pk_shapes(on); }
OUT(button) void w_button(int i, uint32_t rgb) { pk_button(i, rgb); }
OUT(wants_sticks) int w_wants_sticks(void) { return pk_wants_sticks(); }
OUT(words) int w_words(void) { return pk_words(); }
OUT(word_at) const PkWordAt *w_word_at(int i) { return pk_word_at(i); }
OUT(word) const char *w_word(int id) { return pk_word(id); }
OUT(game_id) const char *w_game_id(int i) { return pk_game_id(i); }
OUT(game_name) const char *w_game_name(int i) { return pk_game_name(i); }
OUT(game_how) const char *w_game_how(int i) { return pk_game_how(i); }
OUT(key_code) int w_key_code(int i) { return pk_key_code(i); }
OUT(key_label) const char *w_key_label(int i) { return pk_key_label(i); }
OUT(key_look) const char *w_key_look(int i) { return pk_key_look(i); }
OUT(key_needs) float w_key_needs(int i) { return pk_key_needs(i); }
OUT(charge) float w_charge(void) { return pk_charge(); }
OUT(best) int w_best(int i) { return pk_best(i); }
OUT(score) int w_score(void) { return pk_score(); }
OUT(set_best) void w_set_best(int i, int b) { pk_set_best(i, b); }
OUT(next_sound) int w_next_sound(void) { return pk_next_sound(); }
OUT(next_buzz) int w_next_buzz(void) { return pk_next_buzz(); }
OUT(sound_render) int w_sound_render(int id, int rate) { return pk_sound_render(id, sound, 48000, rate); }
OUT(sound_data) const float *w_sound_data(void) { return sound; }

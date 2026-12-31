// run.c: plays one game without a phone. run <game.id> <player> <seconds> <seed> <every n steps, 0: none> <frames file> [screen: play|shelf|result] [skip steps]
// player: bot (the game's own), idle (nothing held), mash (random controls). Prints how the rounds went.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../pocket.h"
extern const PkGame *const pk_catalog[]; extern const int pk_catalog_count;
int main(int n, char **v) {
  if (n < 7) { fprintf(stderr, "run <id> <bot|idle|mash> <seconds> <seed> <every> <file> [play|shelf|result] [skip]\n"); return 2; }
  const PkGame *g = 0; for (int i = 0; i < pk_catalog_count; i++) if (!strcmp(pk_catalog[i]->id, v[1])) g = pk_catalog[i]; if (!g) { fprintf(stderr, "no game %s\n", v[1]); return 2; }
  int steps = (int)(atof(v[3]) * 60), every = atoi(v[5]), skip = n > 8 ? atoi(v[8]) : 0; const char *show = n > 7 ? v[7] : "play"; FILE *out = every ? fopen(v[6], "wb") : 0; uint32_t r = (uint32_t)atoi(v[4]) * 2654435761u + 1;
  if (getenv("POCKET_SHAPES")) { pk_shapes(1); pk_button(0, 0xF5B31A); pk_button(1, 0xE0383E); pk_button(2, 0x228B46); pk_button(3, 0x2F62D0); }
  pk_boot((int)g->mode, r); for (int i = 0; i < pk_count(); i++) if (!strcmp(pk_game_id(i), v[1])) pk_choose(i); if (strcmp(show, "shelf")) pk_begin();
  int rounds = 0, began = 0, total = 0, best = 0, shortest = 1 << 30, sounds = 0; PkPad m = {0};
  for (int t = 0; t < steps; t++) {
    PkPad *p = pk_pad(); PkPad none = {0}; *p = none;
    if (pk_phase() == PK_PLAY) {
      if (!strcmp(v[2], "bot")) g->bot(p);
      else if (!strcmp(v[2], "mash")) { r ^= r << 13; r ^= r >> 17; r ^= r << 5; if (t % 9 == 0) { m.keys = r & (r >> 11) & 0x3FF; m.lx = (float)((int)(r >> 3 & 255) - 128) / 128; m.ly = (float)((int)(r >> 9 & 255) - 128) / 128; m.rx = (float)((int)(r >> 5 & 255) - 128) / 128; m.ry = (float)((int)(r >> 13 & 255) - 128) / 128; m.steer = m.roll = m.tilt_x = m.lx; m.pitch = m.tilt_y = m.ly; m.gas = m.throttle = (float)(r >> 7 & 255) / 255; m.brake = (r >> 21 & 7) == 0; m.swing = (r >> 24 & 31) == 0 ? 1 : 0; } *p = m; }
    } else if (pk_phase() == PK_RESULT) {
      if (began >= 0) { int len = t - began; rounds++; total += len; if (len < shortest) shortest = len; if (pk.score > best) best = pk.score; printf("round %d: %d points in %.1f s\n", rounds, pk.score, (double)len / 60); began = -1; }
      if (strcmp(show, "result") && (t % 50) == 0) p->keys = PK_A;
    }
    int before = pk_phase(); pk_tick(); if (before == PK_RESULT && pk_phase() == PK_PLAY) began = t;
    while (pk_next_sound() >= 0) sounds++; pk_next_buzz();
    if (out && t >= skip && (t - skip) % every == 0 && (strcmp(show, "result") || pk_phase() == PK_RESULT)) {
      int32_t h[4] = {pk_width(), pk_height(), pk_words(), t}; fwrite(h, 4, 4, out); fwrite(pk_rgba(), 4, (size_t)(h[0] * h[1]), out);
      for (int i = 0; i < h[2]; i++) { const PkWordAt *w = pk_word_at(i); int32_t q[7] = {w->x, w->y, w->width, w->size, w->align, w->color, w->number}; char text[80] = {0}; strncpy(text, pk_word(w->id), 79); fwrite(q, 4, 7, out); fwrite(text, 1, 80, out); }
    }
  }
  if (rounds) printf("%d rounds, on average %.1f s, shortest %.1f s, best %d points", rounds, (double)total / rounds / 60, (double)shortest / 60, best); else printf("no round ended in %d s, %d points so far", steps / 60, pk.score);
  printf(", %d sounds\n", sounds); if (out) fclose(out); return 0;
}

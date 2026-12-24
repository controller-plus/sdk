// Internal: which relay a new room opens on, the one that answers this computer fastest.
#pragma once
#include <string>
#include <vector>

namespace cps {
// Controller+ itself. Its /api/relays lists every relay. Tests point it at this computer.
extern std::string relay_home;
// Relays for a new room, nearest first; relay_home alone when nothing answers. Blocks for up to about a second
// the first time (eight at the very most) and remembers the order for the life of the program.
std::vector<std::string> relay_order(const std::string &ca_file);
// This relay did not take a room: the next room goes to another one.
void relay_failed(const std::string &origin);
// Two relays in a row did not answer, so it is probably this computer's connection: the next room measures again.
void relay_forget();
}

// Opens rooms without a relay address. argv: the stand-in for https://controller.plus, how many rooms to open.
// Prints where each one opened, the time it took, and how the program sees a refusal.
#include "../src/relays.hpp"
#include "controller_plus_session.h"
#include <chrono>
#include <cstdio>
#include <cstdlib>

int main(int argc, char **argv) {
    if (argc > 1) cps::relay_home = argv[1];
    for (int i = 0; i < (argc > 2 ? std::atoi(argv[2]) : 1); i++) {
        cp_room_options options;
        cp_room_options_init(&options);
        options.game_id = "my-game"; options.game_name = "My Game";
        cp_room room;
        char error[256] = "";
        auto started = std::chrono::steady_clock::now();
        int opened = cp_room_create(&options, &room, error, sizeof error);
        long long ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - started).count();
        std::printf("%s %lld\n", opened ? room.join_url : error, ms);
        if (opened) cp_room_free(&room);
    }
}

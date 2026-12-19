// C++ wrapper smoke: credentials on the first stdin line, prints seats and presses, quits on stdin EOF.
#include "controller_plus_session.hpp"
#include <cstdio>
#include <iostream>
#include <string>
#include <thread>
#include <atomic>
int main() {
    std::string credentials;
    std::getline(std::cin, credentials);
    try {
        auto session = controller_plus::Session::from_credentials(credentials);
        std::fill(credentials.begin(), credentials.end(), '\0');
        std::atomic<bool> running{true};
        std::thread([&] { std::string line; while (std::getline(std::cin, line)) {} running = false; }).detach();
        std::printf("CPP_OPENED\n"); std::fflush(stdout);
        while (running) {
            session.poll_each([&](const cp_event &e) {
                if (e.type == CP_EVENT_JOIN) std::printf("CPP_JOIN %s\n", e.player_id);
                if (e.type == CP_EVENT_READY) std::printf("CPP_READY\n");
            });
            for (const char *id : {"p1", "p2"}) if (auto n = session.presses(id, TR_SOUTH)) std::printf("CPP_PRESS %s %u\n", id, n);
            if (auto s = session.state("p1"); s && s->axes[0] > 0.5f) std::printf("CPP_RIGHT\n");
            std::fflush(stdout);
            std::this_thread::sleep_for(std::chrono::milliseconds(5));
        }
    } catch (const std::exception &e) { std::printf("CPP_FAILED %s\n", e.what()); return 2; }
    std::printf("CPP_CLOSED\n");
}

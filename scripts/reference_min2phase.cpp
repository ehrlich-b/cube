// Benchmark protocol adapter; the solver is built separately from pinned sources.
#include <chrono>
#include <iostream>
#include <string>
#include <min2phase/min2phase.h>
#include "coords.h"

int main() {
    min2phase::init();
    std::cout << "READY\t" << sizeof(min2phase::coords::coords) << std::endl;
    std::string state;
    while (std::getline(std::cin, state)) {
        auto started = std::chrono::steady_clock::now();
        auto answer = min2phase::solve(state, 20, 100000000, 0, 0);
        auto ns = std::chrono::duration_cast<std::chrono::nanoseconds>(
            std::chrono::steady_clock::now() - started).count();
        std::cout << ns << '\t' << answer << std::endl;
    }
}

// Prints the world's state hash once per simulated second for a scripted 60 s scene.
// Usage: shunt_hashes [seconds] [part]. The same program is built for x64, ARM64 and WebAssembly; ./dev.sh hashes compares them.
#include <shunt/shunt.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include "hash_scene.h"

int main(int argc, char** argv) {
  int seconds = argc > 1 ? std::atoi(argv[1]) : 60, only = argc > 2 ? std::atoi(argv[2]) : -1;
  for (int part = 0; part < HashScene::kParts; ++part) if (only < 0 || only == part) {
    HashScene s; if (!s.create(part)) return 1;
    for (int t = 0; t < seconds; ++t) { s.second(t); std::printf("%d %2d %016llx\n", part, t + 1, (unsigned long long)sh_world_hash(s.w)); }
    s.destroy();
  }
  return 0;
}

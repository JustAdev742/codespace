// Part benchmark, see frames.cpp.
#pragma once
struct PartResult {
  bool ran = false, broke = false;                         // broke: the solver lost the part
  double msPerSecond = 0, hz = 0, freqErr = 0, ampErr = 0, damping = 0;      // CPU time per simulated second; exact frequency; relative errors; damping made by the solver [% of critical]
  int nodes = 0, elements = 0;
};
// part: tube | rail | ladder. pieces: elements per member (engine) or lattice bays per member (baseline).
PartResult ringPart(const char* part, bool engine, float hz, int pieces, double radius, double seconds, int reps);

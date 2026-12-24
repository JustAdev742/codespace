// Body surface generated from the vehicle file: painted panels, glass, lights,
// trim, interior and wheels. Engines without their own car model render this;
// the crash structure deforms it (or the host's own mesh) the same way.
#pragma once
#include "spec.h"

namespace sh {

enum BodyMaterial : int32_t { kPaint, kTrim, kGlass, kChrome, kHeadlight, kTaillight, kGrille, kInterior, kUnderbody, kPlate, kIndicator, kFrameTube, kStructure, kEngineBlock, kCargo, kSuit, kMaterialCount };
enum PanelId : int32_t { kShell, kBonnet, kBoot, kDoorFL, kDoorFR, kDoorRL, kDoorRR, kBumperF, kBumperR, kFenderL, kFenderR, kQuarterL, kQuarterR, kRoof, kWindscreen, kRearGlass, kGlassFL, kGlassFR, kGlassRL, kGlassRR,
  kHeadlightL, kHeadlightR, kTaillightL, kTaillightR, kMirrorL, kMirrorR, kCabin, kBed, kPanelCount };

struct Bone { int16_t a, b; float t; };                     // vertex carried by frame nodes a and b in the proportion 1 - t : t; a = -1: by its panel
// Mirrors go with their door, and so does its glass.
constexpr int panelCarrier(int panel) {
  switch (panel) { case kMirrorL: case kGlassFL: return kDoorFL; case kMirrorR: case kGlassFR: return kDoorFR; case kGlassRL: return kDoorRL; case kGlassRR: return kDoorRR; default: return panel; }
}
constexpr float kKartSeat = 0.12f;             // the seat of a kart stands to the left of the middle [m], to balance the engine on the right
struct Kin { int32_t lead = -1, a = -1, b = -1; };          // the vertex this one moves with; the two it was put halfway between; below 0: none
struct BodyPart { char name[20]; int32_t panel, material, v0, nv, i0, ni; };
struct BodyMesh {
  Array<v3> pos, nrm; Array<float> uv; Array<int32_t> idx; Array<BodyPart> part; Array<Bone> bone; Array<Kin> kin;
  Array<int32_t> adjStart, adj;                              // triangles that shape each vertex normal (across shut lines too)
  explicit BodyMesh(const Allocator* al) : pos(al), nrm(al), uv(al), idx(al), part(al), bone(al), kin(al), adjStart(al), adj(al) {}
  void begin(const char* name, int panel, int mat);
};

// The main lines of the generated body, for placing the structure behind it.
struct BodyLines { float xf, xr, W, H, c, xCowl, xHeadF, xHeadR, xDeck, wBelt, wRoof; float door[4]; int doors; bool bed, tall; float belt[12]; float beltAt(float x) const { float t = clampf((xf - x) / (xf - xr), 0, 1) * 11; int i = mini((int)t, 10); return belt[i] + (belt[i + 1] - belt[i]) * (t - (float)i); } };
BodyLines bodyLines(const Spec&);

void generateBody(const Spec&, const Model&, BodyMesh& out);  // with the members and the engine inside, once the model has a structure
void finishBody(BodyMesh& m);                               // normals and who shares them
// Tire and rim for one wheel; axle along local y, +y is the outside face. Parts called "fork" and "arm" (motorcycles) carry the
// wheel: they go where the hub goes but do not turn with it.
void generateWheel(const Spec&, const TireDef&, int axle, BodyMesh& out);

}  // namespace sh

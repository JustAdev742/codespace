// Body surface generated from the vehicle file: painted panels, glass, lights,
// trim, interior and wheels. Engines without their own car model render this;
// the crash structure deforms it (or the host's own mesh) the same way.
#pragma once
#include "spec.h"

namespace sh {

enum BodyMaterial : int32_t { kPaint, kTrim, kGlass, kChrome, kHeadlight, kTaillight, kGrille, kInterior, kUnderbody, kPlate, kIndicator, kFrameTube, kMaterialCount };
enum PanelId : int32_t { kShell, kBonnet, kBoot, kDoorFL, kDoorFR, kDoorRL, kDoorRR, kBumperF, kBumperR, kFenderL, kFenderR, kQuarterL, kQuarterR, kRoof, kWindscreen, kRearGlass, kGlassFL, kGlassFR, kGlassRL, kGlassRR,
  kHeadlightL, kHeadlightR, kTaillightL, kTaillightR, kMirrorL, kMirrorR, kCabin, kBed, kPanelCount };

struct BodyPart { char name[20]; int32_t panel, material, v0, nv, i0, ni; };
struct BodyMesh {
  Array<v3> pos, nrm; Array<float> uv; Array<int32_t> idx; Array<BodyPart> part;
  Array<int32_t> adjStart, adj;                              // triangles that shape each vertex normal (across shut lines too)
  explicit BodyMesh(const Allocator* al) : pos(al), nrm(al), uv(al), idx(al), part(al), adjStart(al), adj(al) {}
  void normals(const v3* p, v3* n, v3* faceScratch) const;   // recompute after deformation
};

void generateBody(const Spec&, const Model&, BodyMesh& out);
// Tire and rim for one wheel; axle along local y, +y is the outside face.
void generateWheel(const Spec&, const TireDef&, bool driven, BodyMesh& out);

}  // namespace sh

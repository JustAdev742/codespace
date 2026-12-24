// Tracked vehicles, see tracks.cpp.
#pragma once
#include "spec.h"
#include "vehicle.h"

namespace sh {

void tracksRead(Doc&, int object, Spec&);
void layTracks(Spec&);                       // fills s.axle from s.tracks
float beltThick(const TrackSpec&);           // of a shoe with its pad [m]
float beltLength(const Spec&);               // of one track [m]
float beltMass(const Spec&);                 // of one track [kg]
// Outline of the hull: ends and top of the slanted nose along x, inner side of the tracks, bottom, floor over the tracks, top [m].
struct HullLines { float nose, brow, back, tub, floor, shelf, roof; };
HullLines hullLines(const Spec&);
struct Out;
void hullBody(const Spec&, const Model&, Out&); void beltWheel(const Spec&, int axle, Out&); void shoeMesh(const Spec&, Out&);      // what it looks like
TireDef trackTire(const Spec&, int axle);
// The belts as a renderer sees them. Every shoe has the same mesh; its place follows from the wheels.
BeltDef beltDef(const Spec&);
struct ShoePose { v3 p; quat q; };           // in the vehicle's axes: x forward and z away from the ground for one that lies on it
int layShoes(const BeltDef&, const v3* hub, int wheels, float turned, ShoePose* out, int room);      // hubs of one side from front to rear; how far its sprocket has turned [rad]

}  // namespace sh

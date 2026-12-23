// Between the core (metres, x forward, y left, z up, right-handed) and Unreal (centimetres, x forward, y right, z up, left-handed).
// The two are mirror images. A mirror turns the sense of every rotation round, so what rotates about an axis in the plane
// of the mirror changes its sign: x and z of angular velocities, torques and quaternions.
#pragma once

#include "CoreMinimal.h"
#include "shunt/shunt.h"

namespace ShuntAxes
{
	constexpr double ToCentimetres = 100.0, ToMetres = 0.01;

	inline FVector Point(const double P[3]) { return FVector(P[0], -P[1], P[2]) * ToCentimetres; }
	inline FVector Vector(const float V[3], double Scale = ToCentimetres) { return FVector(V[0], -V[1], V[2]) * Scale; }
	inline FVector Spin(const float W[3], double Scale = 1.0) { return FVector(-W[0], W[1], -W[2]) * Scale; }
	inline FQuat Rotation(const float Q[4]) { return FQuat(-Q[0], Q[1], -Q[2], Q[3]); }
	inline FTransform Pose(const sh_transform& T) { return FTransform(Rotation(T.rotation), Point(T.position)); }

	inline void Point(const FVector& P, double Out[3]) { Out[0] = P.X * ToMetres; Out[1] = -P.Y * ToMetres; Out[2] = P.Z * ToMetres; }
	inline void Vector(const FVector& V, float Out[3], double Scale = ToMetres) { Out[0] = float(V.X * Scale); Out[1] = float(-V.Y * Scale); Out[2] = float(V.Z * Scale); }
	inline void Spin(const FVector& W, float Out[3], double Scale = 1.0) { Out[0] = float(-W.X * Scale); Out[1] = float(W.Y * Scale); Out[2] = float(-W.Z * Scale); }
	inline void Rotation(const FQuat& Q, float Out[4]) { Out[0] = float(-Q.X); Out[1] = float(Q.Y); Out[2] = float(-Q.Z); Out[3] = float(Q.W); }
}

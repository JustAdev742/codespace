// Between the core (x forward, y left, z up, right-handed) and Unity (z forward, x right, y up, left-handed). Turning senses change with the handedness.
using UnityEngine;

namespace Shunt
{
    static unsafe class ShuntAxes
    {
        public static Vector3 Vector(float* v) => new Vector3(-v[1], v[2], v[0]);
        public static Vector3 Point(double* p) => new Vector3((float)-p[1], (float)p[2], (float)p[0]);
        public static Quaternion Rotation(float* q) => new Quaternion(q[1], -q[2], -q[0], q[3]);
        public static Vector3 Spin(float* w) => new Vector3(w[1], -w[2], -w[0]);      // an angular velocity, a torque

        public static void Vector(Vector3 v, float* to) { to[0] = v.z; to[1] = -v.x; to[2] = v.y; }
        public static void Point(Vector3 p, double* to) { to[0] = p.z; to[1] = -(double)p.x; to[2] = p.y; }
        public static void Rotation(Quaternion q, float* to) { to[0] = -q.z; to[1] = q.x; to[2] = -q.y; to[3] = q.w; }
        public static void Spin(Vector3 w, float* to) { to[0] = -w.z; to[1] = w.x; to[2] = -w.y; }
    }
}

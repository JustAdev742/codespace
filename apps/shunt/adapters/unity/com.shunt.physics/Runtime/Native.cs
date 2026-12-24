// The physics core's C interface (core/include/shunt/shunt.h) as C# sees it. Same names, same order. Everything here is in the core's units and
// axes; ShuntAxes turns them into Unity's. Use ShuntWorld and ShuntVehicle unless you need something they do not offer.
using System;
using System.Runtime.InteropServices;

namespace Shunt
{
    public static unsafe class Native
    {
#if UNITY_IOS && !UNITY_EDITOR
        const string Library = "__Internal";
#else
        const string Library = "shunt";
#endif
        public const int MaxWheels = 18, Panels = 28;
        public const uint AbiVersion = 5;
        public const int UnityAxes = 4;

        [StructLayout(LayoutKind.Sequential)] public struct WorldDesc { public IntPtr alloc, free, allocUser, run, runUser; public float stepHz; public int maxStepsPerFrame, maxVehicles, rutArea; }
        [StructLayout(LayoutKind.Sequential)] public struct Surface { public float grip, slide, rolling, roughness, roughnessLength, waterDepth, kc, kphi, n, cohesion, tanPhi, shearK, density, depth; }
        [StructLayout(LayoutKind.Sequential)] public struct Shoe { public fixed float position[3]; public fixed float rotation[4]; }
        [StructLayout(LayoutKind.Sequential)] public struct Jobs { public IntPtr run, user; }
        [StructLayout(LayoutKind.Sequential)] public struct BodyDesc { public int shape; public fixed float half[3]; public float mass, friction; public int surface; }

        [StructLayout(LayoutKind.Sequential)]
        public struct VehicleInfo
        {
            public fixed byte name[48];
            public int wheels, steeredAxles, gears;
            public float mass, wheelbase, length, width, height;
            public fixed float boundsMin[3];
            public fixed float boundsMax[3];
            public fixed float centreOfMass[3];
            public float redline, idle, steerLock, steeringRatio;
            public fixed float wheelRadius[MaxWheels];
            public fixed float wheelWidth[MaxWheels];
            public fixed float rimRadius[MaxWheels];
            public fixed float wheelPosition[3 * MaxWheels];
            public int engineKind, gearboxKind, style;
        }

        [StructLayout(LayoutKind.Sequential)] public struct MeshPart { public fixed byte name[20]; public int panel, material, firstVertex, vertexCount, firstIndex, indexCount; }
        [StructLayout(LayoutKind.Sequential)] public struct Mesh { public float* positions, normals, uvs; public int* indices; public MeshPart* parts; public int vertexCount, indexCount, partCount; }

        [StructLayout(LayoutKind.Sequential)] public struct Controls { public float steer, throttle, brake, handbrake, clutch; public int gear, device, ignition; }
        [StructLayout(LayoutKind.Sequential)] public struct Assists { public float abs, traction, stability, steering, countersteer; public int autoGears, autoClutch, autoReverse; }

        [StructLayout(LayoutKind.Sequential)] public struct Pose { public fixed double position[3]; public fixed float rotation[4]; }

        [StructLayout(LayoutKind.Sequential)]
        public struct WheelState
        {
            public Pose pose;
            public float load, forceLong, forceLat, aligningTorque, slipRatio, slipAngle, slideSpeed, slidePower, spin, suspension;
            public fixed float contact[3];
            public fixed float normal[3];
            public float treadTemp, coreTemp, pressure, wear, brakeTemp;
            public int onGround, surface, flat;
            public fixed float mount[4];
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct VehicleState
        {
            public Pose pose;
            public fixed float velocity[3];
            public fixed float angularVelocity[3];
            public float speed;
            public fixed float acceleration[3];
            public float steer, steeringTorque, engineSpeed, engineTorque, enginePower, throttle, brake, clutch, boost, coolantTemp, engineHealth, battery;
            public int gear, absActive, tractionActive, stabilityActive, engineRunning;
            public float contactForce;
            public fixed float contactPoint[3];
            public uint shape;
            public int movingParts, asleep, towing, towedBy;
            public fixed float hitchForce[3];
            public float landingGear;
            public int wheels;
            public WheelState wheel0, wheel1, wheel2, wheel3, wheel4, wheel5, wheel6, wheel7, wheel8, wheel9, wheel10, wheel11, wheel12, wheel13, wheel14, wheel15, wheel16, wheel17;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct Damage
        {
            public fixed byte panel[Panels];
            public float energy, radiator, coolant, engine;
            public uint shafts, wheels, tires;
            public float dragArea;
        }

        [DllImport(Library)] public static extern uint sh_abi_version();
        [DllImport(Library)] public static extern IntPtr sh_threads_create(int helpers);
        [DllImport(Library)] public static extern void sh_threads_destroy(IntPtr pool);
        [DllImport(Library)] public static extern void sh_threads_jobs(IntPtr pool, Jobs* jobs);

        [DllImport(Library)] public static extern IntPtr sh_world_create(WorldDesc* desc);
        [DllImport(Library)] public static extern void sh_world_destroy(IntPtr world);
        [DllImport(Library)] public static extern void sh_world_set_gravity(IntPtr world, float x, float y, float z);
        [DllImport(Library)] public static extern void sh_world_set_air(IntPtr world, float windX, float windY, float windZ, float density, float temperature);
        [DllImport(Library)] public static extern int sh_world_get_surface(IntPtr world, int id, Surface* values);
        [DllImport(Library)] public static extern int sh_world_set_surface(IntPtr world, int id, Surface* values);
        [DllImport(Library)] public static extern int sh_world_get_ruts(IntPtr world, ulong since, int* next, void* tiles, int max);
        [DllImport(Library)] public static extern int sh_world_read_ruts(IntPtr world, int i, int j, int nx, int ny, float* depths);
        [DllImport(Library)] public static extern float sh_world_rut_depth(IntPtr world, double x, double y);
        [DllImport(Library)] public static extern void sh_world_clear_ruts(IntPtr world);
        [DllImport(Library)] public static extern int sh_world_add_mesh(IntPtr world, double* origin, float* vertices, int vertexCount, int* indices, int triangleCount, byte* surfaces, int defaultSurface);
        [DllImport(Library)] public static extern int sh_world_add_heightfield(IntPtr world, double* origin, int nx, int ny, float cell, float* heights, byte* surfaces, int defaultSurface);
        [DllImport(Library)] public static extern int sh_world_remove_mesh(IntPtr world, int mesh);
        [DllImport(Library)] public static extern int sh_world_remove_heightfield(IntPtr world, int heightfield);
        [DllImport(Library)] public static extern int sh_world_add_body(IntPtr world, BodyDesc* desc);
        [DllImport(Library)] public static extern void sh_world_remove_body(IntPtr world, int body);
        [DllImport(Library)] public static extern void sh_world_set_body(IntPtr world, int body, double* position, float* rotation, float* velocity, float* angularVelocity);
        [DllImport(Library)] public static extern void sh_world_take_body_impulse(IntPtr world, int body, float* impulse, float* angularImpulse);
        [DllImport(Library)] public static extern int sh_world_step(IntPtr world, float frameSeconds);
        [DllImport(Library)] public static extern ulong sh_world_steps(IntPtr world);
        [DllImport(Library)] public static extern ulong sh_world_hash(IntPtr world);
        [DllImport(Library)] public static extern UIntPtr sh_world_snapshot_size(IntPtr world);
        [DllImport(Library)] public static extern void sh_world_save(IntPtr world, void* buffer);
        [DllImport(Library)] public static extern int sh_world_restore(IntPtr world, void* buffer, UIntPtr size);

        [DllImport(Library)] public static extern IntPtr sh_vehicle_type_create(IntPtr world, byte* json, UIntPtr length, byte* errors, UIntPtr errorsSize);
        [DllImport(Library)] public static extern UIntPtr sh_vehicle_describe(IntPtr world, byte* json, UIntPtr length, byte* text, UIntPtr textSize, byte* errors, UIntPtr errorsSize);
        [DllImport(Library)] public static extern void sh_vehicle_type_destroy(IntPtr world, IntPtr type);
        [DllImport(Library)] public static extern void sh_vehicle_type_info(IntPtr type, VehicleInfo* info);
        [DllImport(Library)] public static extern void sh_vehicle_type_body_mesh(IntPtr type, Mesh* mesh);
        [DllImport(Library)] public static extern void sh_vehicle_type_wheel_mesh(IntPtr type, int wheel, Mesh* mesh);
        [DllImport(Library)] public static extern void sh_vehicle_type_shoe_mesh(IntPtr type, Mesh* mesh);
        [DllImport(Library)] public static extern IntPtr sh_fit_mesh(IntPtr world, IntPtr type, int axes, float* positions, int vertexCount, int* indices, int triangleCount, int* panels);
        [DllImport(Library)] public static extern void sh_fit_destroy(IntPtr world, IntPtr fit);

        [DllImport(Library)] public static extern int sh_vehicle_create(IntPtr world, IntPtr type, double* position, float* rotation);
        [DllImport(Library)] public static extern void sh_vehicle_destroy(IntPtr world, int vehicle);
        [DllImport(Library)] public static extern void sh_vehicle_place(IntPtr world, int vehicle, double* position, float* rotation, float* velocity);
        [DllImport(Library)] public static extern int sh_vehicle_hitch(IntPtr world, int front, int rear, int bring);
        [DllImport(Library)] public static extern void sh_vehicle_unhitch(IntPtr world, int vehicle, int now);
        [DllImport(Library)] public static extern int sh_vehicle_get_shoes(IntPtr world, int vehicle, int side, float blend, Shoe* shoes, int capacity);
        [DllImport(Library)] public static extern void sh_vehicle_cut_tire(IntPtr world, int vehicle, int wheel);
        [DllImport(Library)] public static extern void sh_vehicle_add_force(IntPtr world, int vehicle, float* force, double* point);
        [DllImport(Library)] public static extern void sh_vehicle_set_controls(IntPtr world, int vehicle, Controls* controls);
        [DllImport(Library)] public static extern void sh_vehicle_set_assists(IntPtr world, int vehicle, Assists* assists);
        [DllImport(Library)] public static extern void sh_vehicle_set_detail(IntPtr world, int vehicle, int level);
        [DllImport(Library)] public static extern void sh_vehicle_get_state(IntPtr world, int vehicle, VehicleState* state);
        [DllImport(Library)] public static extern int sh_vehicle_deform(IntPtr world, int vehicle, IntPtr fit, float blend, float* positions, float* normals, int* indices);
        [DllImport(Library)] public static extern void sh_vehicle_get_damage(IntPtr world, int vehicle, Damage* damage);
    }
}

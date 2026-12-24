/* Shunt vehicle physics - C interface.
 *
 * Units are metres, kilograms, seconds, newtons and radians. Vehicle and world
 * axes: x forward (east), y left (north), z up, right-handed. Quaternions are
 * x, y, z, w. World positions are double, everything else float.
 *
 * There is no global state. A world and everything in it must be used from one
 * thread at a time; different worlds are independent. No function here throws,
 * and none allocates while stepping. */
#ifndef SHUNT_H
#define SHUNT_H
#include <stddef.h>
#include <stdint.h>

#if defined(__EMSCRIPTEN__)
#include <emscripten/emscripten.h>
#define SH_API EMSCRIPTEN_KEEPALIVE
#elif defined(SHUNTCORE_API) /* a module of Unreal's build tool */
#define SH_API SHUNTCORE_API
#elif defined(_WIN32) && defined(SHUNT_BUILD_SHARED)
#define SH_API __declspec(dllexport)
#elif defined(_WIN32) && defined(SHUNT_USE_SHARED)
#define SH_API __declspec(dllimport)
#elif defined(__GNUC__) && defined(SHUNT_BUILD_SHARED)
#define SH_API __attribute__((visibility("default")))
#else
#define SH_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

#define SH_MAX_WHEELS 18
#define SH_ABI_VERSION 5

typedef struct sh_world sh_world;
typedef struct sh_vehicle_type sh_vehicle_type; /* one car design, shared by all its instances */

/* ---- host services ------------------------------------------------------------ */
typedef struct sh_allocator {
  void* (*alloc)(size_t size, size_t align, void* user);
  void (*free)(void* ptr, void* user);
  void* user;
} sh_allocator;
/* Must run job(ctx, i) once for every i in [0, count) and return when all are done.
 * Results do not depend on the order or the number of threads. */
typedef struct sh_job_system {
  void (*run)(void (*job)(void* ctx, int index), void* ctx, int count, void* user);
  void* user;
} sh_job_system;

typedef struct sh_world_desc {
  sh_allocator allocator;   /* leave zero for malloc/free */
  sh_job_system jobs;       /* leave zero to run on the calling thread */
  float step_hz;            /* fixed internal rate; 0 means 400 */
  int max_steps_per_frame;  /* slow frames drop time beyond this; 0 means 40 */
  int max_vehicles;         /* 0 means 64 */
  int rut_area;             /* soft ground that keeps its ruts [m^2], 2 KB each, taken once there is a soft surface; 0 means 4096 */
} sh_world_desc;

SH_API uint32_t sh_abi_version(void);
SH_API sh_world* sh_world_create(const sh_world_desc* desc); /* desc may be NULL */
SH_API void sh_world_destroy(sh_world* w);
SH_API void sh_world_set_gravity(sh_world* w, float x, float y, float z);
SH_API void sh_world_set_air(sh_world* w, float wind_x, float wind_y, float wind_z, float density, float temperature_c);

/* ---- surfaces --------------------------------------------------------------------- */
enum {
  SH_ASPHALT, SH_ASPHALT_WET, SH_CONCRETE, SH_GRAVEL, SH_DIRT, SH_MUD, SH_SAND, SH_GRASS, SH_SNOW, SH_ICE, SH_METAL, SH_RUMBLE,
  SH_USER_SURFACE, SH_SURFACE_COUNT = 32
};
typedef struct sh_surface {
  float grip;               /* peak friction relative to dry asphalt */
  float slide;              /* sliding friction / peak friction */
  float rolling;            /* extra rolling resistance coefficient */
  float roughness, roughness_length; /* height amplitude and wavelength felt by tires [m] */
  float water_depth;        /* [m] */
  /* Soft ground; zero stiffness means rigid. Bekker pressure-sinkage and Mohr-Coulomb shear. */
  float kc, kphi, n, cohesion, tan_phi, shear_k, density;
  float depth;              /* of the soft layer, with hard ground below it [m]; 0: no bottom */
} sh_surface;
SH_API int sh_world_get_surface(const sh_world* w, int id, sh_surface* out);
SH_API int sh_world_set_surface(sh_world* w, int id, const sh_surface* in); /* 0 if a value makes no sense: below zero, or soft ground without n, shear_k or density */

/* ---- static world: copied into the core ------------------------------------------------ */
/* indices: 3 per triangle, counter-clockwise seen from outside. surfaces: one id per triangle, or NULL. Returns an id or -1. */
SH_API int sh_world_add_mesh(sh_world* w, const double origin[3], const float* vertices, int vertex_count, const int32_t* indices, int triangle_count,
                             const uint8_t* surfaces, int default_surface);
/* nx*ny heights, x fastest; surfaces: one id per cell, or NULL. */
SH_API int sh_world_add_heightfield(sh_world* w, const double origin[3], int nx, int ny, float cell, const float* heights, const uint8_t* surfaces, int default_surface);
/* Take ground away again, when a part of the level is unloaded for example. Returns 1, or 0 if there is none with this id. Ids are used again. */
SH_API int sh_world_remove_mesh(sh_world* w, int mesh);
SH_API int sh_world_remove_heightfield(sh_world* w, int heightfield);

/* Ruts, holes and heaps that wheels leave in soft ground, for drawing them. They come in tiles of one square metre with 16 x 16 cells; tile
 * (x, y) reaches from x to x + 1 and from y to y + 1 metres, cells with x fastest. When more than rut_area of them are in use, the one that
 * has not been marked for the longest time is even ground again. */
typedef struct sh_rut_tile {
  int32_t x, y;
  float depth[256];         /* how far the ground lies below where it was made; heaps are below zero [m] */
} sh_rut_tile;
/* Copies up to `max` tiles that were marked after the world had taken `since` steps. *next is where to look, 0 at first; it is set to where
 * to go on, or to -1 when there are no more. Returns the number of tiles. With `out` NULL they are only counted. */
SH_API int sh_world_get_ruts(const sh_world* w, uint64_t since, int* next, sh_rut_tile* out, int max);
/* The same depths for a rectangle of nx x ny cells, x fastest, to be put into a texture for example. Cell (i, j) reaches from i / 16 to
 * (i + 1) / 16 metres along x, and from j / 16 to (j + 1) / 16 along y. Returns the number of tiles with ruts in it. */
SH_API int sh_world_read_ruts(const sh_world* w, int i, int j, int nx, int ny, float* out);
SH_API float sh_world_rut_depth(const sh_world* w, double x, double y);
SH_API void sh_world_clear_ruts(sh_world* w); /* makes all ground even again */

/* ---- moving bodies owned by the host ------------------------------------------------------ */
enum { SH_BOX, SH_SPHERE, SH_CYLINDER };
typedef struct sh_body_desc {
  int shape;                /* SH_BOX... */
  float half[3];            /* box half extents; sphere radius in [0]; cylinder radius [0] and half height [2] (axis z) */
  float mass;               /* 0 means the host moves it and nothing pushes it */
  float friction;           /* of bodywork that scrapes along it; 0: by its surface, 0.45 on dry concrete. Tires go by the surface. */
  int surface;
} sh_body_desc;
SH_API int sh_world_add_body(sh_world* w, const sh_body_desc* desc);
SH_API void sh_world_remove_body(sh_world* w, int body);
SH_API void sh_world_set_body(sh_world* w, int body, const double position[3], const float rotation[4], const float velocity[3], const float angular_velocity[3]);
/* Impulse [N s] and angular impulse about the body's centre [N m s] since the last call. Add them to the host body. */
SH_API void sh_world_take_body_impulse(sh_world* w, int body, float impulse[3], float angular_impulse[3]);

/* ---- vehicles -------------------------------------------------------------------------------- */
/* Reads a vehicle file (schema/vehicle.schema.json) and builds the car. On failure returns NULL and
 * writes one line per problem, each naming the field, to `errors`. */
SH_API sh_vehicle_type* sh_vehicle_type_create(sh_world* w, const char* json, size_t length, char* errors, size_t errors_size);
/* Writes the vehicle file back with every value filled in: defaults, and under "overrides" everything that is generated - hardpoints, bushings,
 * tire and engine parameters, nodes and members of the crash structure. Copy what you want to change into your own file. Returns the length of
 * the text (call with out = NULL to learn it; a terminating zero comes on top), or 0 with the errors if the file cannot be used. */
SH_API size_t sh_vehicle_describe(sh_world* w, const char* json, size_t length, char* out, size_t out_size, char* errors, size_t errors_size);
SH_API void sh_vehicle_type_destroy(sh_world* w, sh_vehicle_type* t); /* after its vehicles are removed */

typedef struct sh_vehicle_info {
  char name[48];
  int wheels, steered_axles, gears;
  float mass, wheelbase, length, width, height;
  float bounds_min[3], bounds_max[3];   /* relative to the vehicle origin: on the ground under the front axle */
  float centre_of_mass[3];
  float redline, idle;                  /* rad/s */
  float steer_lock;                     /* rad at the road wheel */
  float steering_ratio;
  float wheel_radius[SH_MAX_WHEELS], wheel_width[SH_MAX_WHEELS], rim_radius[SH_MAX_WHEELS];
  float wheel_position[SH_MAX_WHEELS][3];
  int engine_kind, gearbox_kind, style;
} sh_vehicle_info;
SH_API void sh_vehicle_type_info(const sh_vehicle_type* t, sh_vehicle_info* out);

/* Generated visuals: a body and wheels to render when you have no model of your own. The body is in vehicle
 * axes; a wheel's axle is its local y with the outside face towards +y (turn it round for right-hand wheels). Parts of a
 * wheel mesh called "fork" and "arm" (motorcycles) carry the wheel and do not spin: draw them with sh_wheel_state.mount.
 * The pointers stay valid until the type is destroyed. */
enum { SH_MAT_PAINT, SH_MAT_TRIM, SH_MAT_GLASS, SH_MAT_CHROME, SH_MAT_HEADLIGHT, SH_MAT_TAILLIGHT, SH_MAT_GRILLE, SH_MAT_INTERIOR, SH_MAT_UNDERBODY, SH_MAT_PLATE, SH_MAT_INDICATOR, SH_MAT_FRAME, SH_MAT_STRUCTURE, SH_MAT_ENGINE, SH_MAT_CARGO, SH_MAT_SUIT };
enum { SH_PANEL_SHELL, SH_PANEL_BONNET, SH_PANEL_BOOT, SH_PANEL_DOOR_FL, SH_PANEL_DOOR_FR, SH_PANEL_DOOR_RL, SH_PANEL_DOOR_RR, SH_PANEL_BUMPER_F, SH_PANEL_BUMPER_R, SH_PANEL_FENDER_L, SH_PANEL_FENDER_R,
  SH_PANEL_QUARTER_L, SH_PANEL_QUARTER_R, SH_PANEL_ROOF, SH_PANEL_WINDSCREEN, SH_PANEL_REAR_GLASS, SH_PANEL_GLASS_FL, SH_PANEL_GLASS_FR, SH_PANEL_GLASS_RL, SH_PANEL_GLASS_RR, SH_PANEL_HEADLIGHT_L, SH_PANEL_HEADLIGHT_R,
  SH_PANEL_TAILLIGHT_L, SH_PANEL_TAILLIGHT_R, SH_PANEL_MIRROR_L, SH_PANEL_MIRROR_R, SH_PANEL_CABIN, SH_PANEL_BED, SH_PANEL_COUNT };
typedef struct sh_mesh_part { char name[20]; int panel, material, first_vertex, vertex_count, first_index, index_count; } sh_mesh_part;
typedef struct sh_mesh { const float *positions, *normals, *uvs; const int32_t* indices; const sh_mesh_part* parts; int vertex_count, index_count, part_count; } sh_mesh;
SH_API void sh_vehicle_type_body_mesh(const sh_vehicle_type* t, sh_mesh* out);
SH_API void sh_vehicle_type_wheel_mesh(const sh_vehicle_type* t, int wheel, sh_mesh* out);
SH_API void sh_vehicle_type_shoe_mesh(const sh_vehicle_type* t, sh_mesh* out); /* one shoe of the belts of a tracked vehicle, see sh_vehicle_get_shoes(); empty for all others */

/* Render meshes that bend with the car: the generated body, or your own model. Positions are in vehicle axes, in the
 * convention of your engine: where the core's forward x, left y and up z go, and which side of a triangle is its front. */
enum {
  SH_AXES_Z_UP,          /* the core's own: ( x,  y,  z), counter-clockwise fronts */
  SH_AXES_Y_UP,          /* three.js:       ( x,  z, -y), right-handed */
  SH_AXES_Y_UP_LEFT,     /* Babylon.js:     ( x,  z,  y), left-handed */
  SH_AXES_UNREAL,        /* Unreal:         ( x, -y,  z), left-handed, centimetres */
  SH_AXES_UNITY,         /* Unity:          (-y,  z,  x), left-handed, a car looks along z */
  SH_AXES_GODOT          /* Godot:          ( y,  z,  x), right-handed, a car looks along z as models do there */
};
typedef struct sh_fit sh_fit;
SH_API sh_fit* sh_fit_body(sh_world* w, const sh_vehicle_type* t, int axes);
/* panels: one SH_PANEL_* per vertex, -1 or NULL to have them found from the generated body. */
SH_API sh_fit* sh_fit_mesh(sh_world* w, const sh_vehicle_type* t, int axes, const float* positions, int vertex_count, const int32_t* indices, int triangle_count, const int32_t* panels);
SH_API void sh_fit_destroy(sh_world* w, sh_fit* f);

SH_API int sh_vehicle_create(sh_world* w, const sh_vehicle_type* t, const double position[3], const float rotation[4]); /* id or -1 */
SH_API void sh_vehicle_destroy(sh_world* w, int vehicle);
SH_API void sh_vehicle_place(sh_world* w, int vehicle, const double position[3], const float rotation[4], const float velocity[3]); /* also repairs it */

/* Trailers. Couples `rear` to `front` if their halves fit ("hitch" and "drawbar" in the vehicle files). bring: 1 puts it in line
 * behind the front vehicle, 0 couples it where it stands, which has to be within 0.35 m. Returns 1 on success. A towed vehicle
 * brakes with the one in front and ignores its own controls. The coupling breaks when it is overloaded. */
SH_API int sh_vehicle_hitch(sh_world* w, int front, int rear, int bring);
/* Uncouples the trailer that this vehicle is or, if nothing pulls it, that it pulls. now: 0 lowers the legs first, 1 lets go at once. */
SH_API void sh_vehicle_unhitch(sh_world* w, int vehicle, int now);
/* Cuts a tire, as a spike strip or a shot does: its air is gone within seconds. */
SH_API void sh_vehicle_cut_tire(sh_world* w, int vehicle, int wheel);

/* A force from the game on the car: a push, a rocket, a magnet, a winch. Newtons at a point in the world, for the time of the
 * next sh_world_step or sh_world_step_fixed. Forces add up. */
SH_API void sh_vehicle_add_force(sh_world* w, int vehicle, const float force[3], const double point[3]);

enum { SH_KEYBOARD, SH_GAMEPAD, SH_WHEEL };
typedef struct sh_controls {
  float steer;              /* -1 right .. +1 left */
  float throttle, brake, handbrake, clutch; /* 0..1 */
  int gear;                 /* automatic: 1 drive, 0 neutral, -1 reverse; manual shifting: the gear wanted */
  int device;               /* SH_KEYBOARD, SH_GAMEPAD or SH_WHEEL: how the input is shaped */
  int ignition;
} sh_controls;
typedef struct sh_assists {
  float abs, traction, stability;   /* 0..1 */
  float steering;                   /* limits key and stick steering to what the tires can use */
  float countersteer;               /* steers into a slide for key and stick players */
  int auto_gears, auto_clutch, auto_reverse;
} sh_assists;
SH_API void sh_vehicle_set_controls(sh_world* w, int vehicle, const sh_controls* c);
SH_API void sh_vehicle_set_assists(sh_world* w, int vehicle, const sh_assists* a);

/* How closely a vehicle is simulated. All levels share one state, so you can switch at any time, by distance for example.
 * FULL: everything. STANDARD: a stiff frame, and two steps at a time while nothing is near. TRAFFIC: four steps at a time.
 * A crash, or anything close enough to touch, is always simulated in full. */
enum { SH_DETAIL_FULL = 0, SH_DETAIL_STANDARD = 1, SH_DETAIL_TRAFFIC = 2 };
SH_API void sh_vehicle_set_detail(sh_world* w, int vehicle, int level);

typedef struct sh_transform { double position[3]; float rotation[4]; } sh_transform;
typedef struct sh_wheel_state {
  sh_transform pose;        /* interpolated, includes spin; the wheel's axle is its local y */
  float load, force_long, force_lat, aligning_torque;   /* N, N, N, N m at the contact patch */
  float slip_ratio, slip_angle;
  float slide_speed, slide_power;                       /* m/s, W: drive tire smoke and squeal from these */
  float spin;               /* rad/s */
  float suspension;         /* compression from design height, m */
  float contact[3], normal[3];                          /* contact relative to the vehicle origin transform's position, world axes */
  float tread_temp, core_temp, pressure, wear, brake_temp;  /* C, C, Pa gauge, 0..1, C */
  int on_ground, surface;
  int flat;                 /* 1: without air, on its rim; 2: off its bead as well */
  float mount[4];           /* rotation of what the wheel turns on: the pose without the spin */
} sh_wheel_state;
typedef struct sh_vehicle_state {
  sh_transform pose;        /* interpolated; vehicle origin on the ground under the front axle */
  float velocity[3], angular_velocity[3];               /* world axes, of the centre of mass */
  float speed;              /* forward, m/s */
  float acceleration[3];    /* body axes, as felt by the driver, m/s^2 */
  float steer;              /* steering wheel position -1..1 */
  float steering_torque;    /* what the driver has to hold at the steering wheel, N m, positive to the left and without any assistance; a force feedback wheel pushes back with as much */
  float engine_speed, engine_torque, engine_power;      /* rad/s, N m, W */
  float throttle, brake, clutch, boost;
  float coolant_temp, engine_health, battery;
  int gear, abs_active, traction_active, stability_active, engine_running;
  float contact_force; float contact_point[3];          /* body contact, for sparks and sound */
  uint32_t shape;           /* changes whenever the car is bent, dented, torn or repaired; 0 as built */
  int moving_parts;         /* parts of the body are moving on their own: pose its mesh every frame */
  int asleep;               /* at rest and not simulated until something touches or drives it */
  int towing, towed_by;     /* vehicles behind and in front of it, -1 for none */
  float hitch_force[3];     /* of the towing vehicle on this one, N */
  float landing_gear;       /* legs of a trailer: 0 raised .. 1 down */
  int wheels; sh_wheel_state wheel[SH_MAX_WHEELS];
} sh_vehicle_state;
SH_API void sh_vehicle_get_state(const sh_world* w, int vehicle, sh_vehicle_state* out);

/* Where the shoes of a belt are: draw sh_vehicle_type_shoe_mesh() at each of them. Side 0 is the left one, 1 the right one. In the
 * vehicle's own axes, relative to sh_vehicle_state.pose; blend as for sh_vehicle_deform(). Returns how many shoes there are: none on
 * wheels, and none once the track has come off (sh_vehicle_cut_tire(), or a sprocket torn out). `out` may be NULL. */
typedef struct sh_shoe { float position[3], rotation[4]; } sh_shoe;
SH_API int sh_vehicle_get_shoes(const sh_world* w, int vehicle, int side, float blend, sh_shoe* out, int capacity);

/* Bends a mesh to the present shape of the car. blend is the moment between the last two steps (sh_world_step) or between the
 * start and the end of the last sh_world_step_fixed; pass a negative number to use the one the poses use. Writes 3 floats per
 * vertex; triangles across a tear or of a broken window are written with three equal indices. Any output may be NULL.
 * Returns 1 if the indices differ from the last call for this mesh. */
SH_API int sh_vehicle_deform(const sh_world* w, int vehicle, sh_fit* f, float blend, float* positions, float* normals, int32_t* indices);
/* How badly the last sh_vehicle_deform left each vertex, 0 (as built) to 1 (crushed): for scratched paint and bare metal. One float per vertex. */
SH_API void sh_fit_get_wear(const sh_fit* f, float* wear);
/* Goes up whenever sh_vehicle_deform changed any vertex. If it is as it was, there is nothing new to hand to the graphics card. */
SH_API uint32_t sh_fit_moves(const sh_fit* f);

typedef struct sh_damage {
  uint8_t panel[SH_PANEL_COUNT]; /* SH_PANEL_*: 0 as built, 1 hanging loose or broken glass, 2 torn off */
  float energy;             /* absorbed by bending and tearing, J */
  float radiator, coolant;  /* hole 0..1; what is left of the coolant, 0..1 */
  float engine;             /* 1 sound .. 0 dead */
  uint32_t shafts, wheels, tires; /* one bit per wheel: driveshaft broken, wheel torn off, tire punctured */
  float drag_area;          /* m^2 */
} sh_damage;
SH_API void sh_vehicle_get_damage(const sh_world* w, int vehicle, sh_damage* out);

/* What holds the car together: for drawing its suspension, and for seeing where it is loaded. */
enum { SH_MEMBER_FRAME = 0, SH_MEMBER_ARM = 1, SH_MEMBER_SPRING = 2, SH_MEMBER_BAR = 3 }; /* body, suspension arm or axle, spring with damper, anti-roll bar and its links */
typedef struct sh_member {
  float from[3], to[3];     /* in the vehicle's own axes, from its origin */
  float width, height;      /* of its section, m */
  float load;               /* share of what it carries before it bends for good, 0..1 and a little more */
  int kind, wheel;          /* SH_MEMBER_*; the first wheel it carries, -1 for the body */
  int broken;
} sh_member;
SH_API int sh_vehicle_get_members(const sh_world* w, int vehicle, sh_member* out, int capacity); /* returns how many there are; out may be NULL */

/* Cumulative energy flows [J], and what the vehicle holds now. */
typedef struct sh_energy {
  double kinetic, potential, engine, tire_slip, brakes, dampers, bushings, aero, contact_friction, contact_damping, plastic, fracture;
} sh_energy;
SH_API void sh_vehicle_get_energy(const sh_world* w, int vehicle, sh_energy* out);

/* ---- time -------------------------------------------------------------------------------------- */
/* Advances by a frame of any length in whole fixed steps and keeps the remainder; poses are
 * interpolated to the exact frame time. Returns the number of steps taken. */
SH_API int sh_world_step(sh_world* w, float frame_seconds);
SH_API void sh_world_step_fixed(sh_world* w, int steps);
SH_API double sh_world_time(const sh_world* w);
SH_API uint64_t sh_world_steps(const sh_world* w); /* taken since the beginning */

/* ---- determinism and rollback -------------------------------------------------------------------- */
SH_API uint64_t sh_world_hash(const sh_world* w);        /* same inputs, same hash on every platform */
SH_API size_t sh_world_snapshot_size(const sh_world* w);
SH_API void sh_world_save(const sh_world* w, void* buffer);
SH_API int sh_world_restore(sh_world* w, const void* buffer, size_t size); /* size: as saved. 1 on success; the same vehicles must exist */

/* Ray against the core's world; returns 1 on a hit and writes fraction, normal and surface. */
SH_API int sh_world_raycast(const sh_world* w, const double from[3], const float direction[3], float* fraction, float normal[3], int* surface);

#ifdef __cplusplus
}
#endif
#endif

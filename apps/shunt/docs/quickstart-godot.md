# Quick start: Godot

A crashable car in your Godot scene in about ten minutes.

> **Tested in Godot 4.8** (built from source, Linux): driving, steering, crashing, pushing crates, ground of every shape, own meshes and
> trailers are checked in the engine by [`adapters/godot/test/check.gd`](../adapters/godot/test/check.gd). It is built for Godot 4.3 and later.
> The Windows library is cross-compiled and has not been run. There is no macOS library in the package: build it as shown at the end.

## 1. Add the add-on

Unzip [`release/shunt-godot-0.1.0.zip`](../release/shunt-godot-0.1.0.zip). It is a complete project: open `shunt-godot/project.godot` and press
*Play* to drive at once (W A S D or a gamepad, space for the handbrake, R to start again).

For your own project, copy `shunt-godot/addons/shunt` into its `addons` folder and open the project again. There is nothing to switch on.

## 2. Put a car in your scene

1. Add a node of the type **ShuntVehicle**. It appears in the editor as the car it will be. Its origin is on the ground, below the middle of the
   front axle, and it looks along +z, like Godot's own VehicleBody3D.
2. Choose its *Vehicle File*: `hatch`, `sedan`, `coupe`, `pickup`, `buggy`, `kart`, `bike`, `bus`, `truck`, `crawler` and two trailers are in
   `addons/shunt/vehicles`.
3. Press *Play*.

Every **StaticBody3D** in the scene is ground, with shapes of any kind. A **RigidBody3D** near a car is pushed by it and pushes back, and an
AnimatableBody3D pushes the car.

A chase camera is in `demo/chase_camera.gd`. Give your own camera script a *Process Priority* above 100, so that it runs after the cars have moved.

## 3. Your own car

Copy a vehicle file, change it, and select the copy. [`schema/vehicle.schema.json`](../schema/vehicle.schema.json) describes every field, and a
mistake is reported in the output with the name of the field and what to do about it:

```
mass: -5 kg is outside the usable range 50 to 80000 (line 1)
```

To use your own meshes, add them as children of the ShuntVehicle:

- The body, one MeshInstance3D or several, sits where the car is. It bends, dents and tears with the structure and keeps its materials.
- A mesh that belongs to one part goes into a group with that part's name, for example `shunt_door_front_left` or `shunt_bonnet`, and comes off with it.
- Wheels go into the groups `shunt_wheel_0` (front left), `shunt_wheel_1` (front right), `shunt_wheel_2` and so on. Centre each on its axle, which
  runs along x.
- The shoe of a tracked vehicle goes into the group `shunt_shoe`. It lies on the ground at the origin of the ShuntVehicle, and is drawn all along both belts.

Without own meshes the car is drawn from its file, in the colour *Paint*. *Materials* takes your own by name: `paint`, `glass`, `trim`, `chrome` ...

## 4. From a script

```gdscript
extends Node3D

@onready var car: ShuntVehicle = $ShuntVehicle

func _ready() -> void:
	car.player_input = false          # drive it from here instead of the keyboard
	car.impact.connect(func(force, position): print("hit with ", force, " N at ", position))
	car.panel_torn_off.connect(func(panel): print("lost its ", panel))

func _process(_delta: float) -> void:
	car.throttle = 0.6
	car.steer = 0.2                   # left is positive
	print(car.get_speed_kmh(), " km/h, ", car.get_damage().torn_off)
```

| To | Use |
|---|---|
| drive it (AI, network) | `player_input = false`, then `steer`, `throttle`, `brake`, `handbrake`, `gear`, `clutch` |
| hear about it | signals `impact`, `panel_torn_off`, `wheel_lost`, `tire_flat` |
| read it | `get_state()`, `get_wheels()` (slip, load, temperatures, contact points), `get_damage()` |
| repair or move it | `repair()` (needs free space around it), `place(transform, speed)` |
| cut a tire | `cut_tire(wheel)`, for spike strips and shots |
| tow | `hitch(trailer)`, `unhitch()` on either of the two |
| set the aids | `abs_assist`, `traction_assist`, `stability_assist`, `steering_assist`, `countersteer_assist`, `auto_gears` |

**The world.** A node of the type **ShuntWorld** appears by itself with the first car. Add one yourself to change its settings: the default surface, the
layers that count as ground, the distances for less detail, the step rate. It also has `save_state()` and `restore_state()`, `set_wind()`, and
`get_step_milliseconds()`, which says what the physics cost in this frame.

**Surfaces.** Put a body, or a node above it, into the group `shunt_mud` (or `gravel`, `dirt`, `sand`, `grass`, `snow`, `ice`, `wet_asphalt`,
`concrete`, `metal`, `rumble`). `ShuntWorld.set_surface()` changes their values or adds one of your own.

**Soft ground.** Tires sink into mud, sand and snow, push it ahead and leave ruts that the next wheel follows. Add a **ShuntSoftGround** for a patch that also shows them: set
its size, surface and material. For ground of your own, `ShuntWorld.read_ruts()` gives the depths to draw, `get_rut_depth()` the one at a place, and `clear_ruts()` makes all even again. A car on soft
ground costs three to four times as much as on asphalt.

**Many cars.** Cars further than 60 m from the camera are simulated in less detail, and beyond 150 m in still less. Steps run on Godot's worker
threads.

## If something is wrong

| You see | It is |
|---|---|
| `... cannot be used:` in the output | a mistake in the vehicle file; the next lines name the field |
| a warning about more than 128 points | a convex shape too fine to turn into triangles: use a simpler one, or a concave one |
| a body of yours does not feel the car | only bodies on a layer of *Ground Mask* in ShuntWorld are handed over |
| the car falls through a floor | the floor is not a StaticBody3D, or it is not on a layer of *Ground Mask* in ShuntWorld |
| the camera shakes at speed | its script runs before the cars move: set its *Process Priority* above 100 |
| no ShuntVehicle in the list of nodes | there is no library for your system in `addons/shunt/bin`: build it as below |

## Building it yourself

With [godot-cpp](https://github.com/godotengine/godot-cpp), [SCons](https://scons.org) and a C++20 compiler:

```bash
cd adapters/godot && GODOT_CPP=path/to/godot-cpp scons target=template_debug && GODOT_CPP=path/to/godot-cpp scons target=template_release
```

The libraries land in `build/godot/addons/shunt/bin`. `node adapters/godot/package.mjs --check` makes the package and runs the checks in the editor that
the environment variable `GODOT` points to.

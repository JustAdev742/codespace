# Quick start: Unreal Engine

A crashable car in your Unreal level, in about ten minutes plus the time Unreal takes to compile the plugin.

> **Not yet compiled in engine.** Unreal is not installed on the machine this was written on. The plugin was written against Epic's 5.9 API
> reference, and it is compiled and driven against stand-ins for Unreal's classes (`./dev.sh unreal`): driving, steering, crashing, pushing
> crates, ground of every shape, landscapes, own meshes and imports pass there. The first real build may still need small fixes.

You need Unreal Engine 5.4 or later, a **C++** project (a Blueprint project becomes one with *Tools, New C++ Class*), and the compiler that
Unreal asks for on your system.

## 1. Add the plugin

Unzip [`release/shunt-unreal-0.1.0.zip`](../release/shunt-unreal-0.1.0.zip) into the `Plugins` folder of your project, so that you have
`YourProject/Plugins/Shunt/Shunt.uplugin`. Open the project and let it build. The physics core is in the plugin as source, so there is nothing
else to install.

## 2. Drive

**In an empty level:** open *Place Actors*, search for **Shunt Proving Ground**, drop it at the origin and press *Play*. You sit in a hatchback
with a crash wall ahead, a ramp, a rough road, a mud pit and a stack of crates.

**In your own level:** open *World Settings* and set *GameMode Override* to **ShuntGameMode**. Press *Play*: you get the car at the player start.

| | Keyboard | Gamepad |
|---|---|---|
| Throttle, brake, reverse | W, S | right and left trigger |
| Steer | A, D | left stick |
| Handbrake | space | A |
| Start again | R | Y |

Anything static that blocks the *Vehicle* channel is ground: static meshes, instances and landscapes. Unreal's own simulated bodies near a car
are pushed by it and push back.

## 3. Your own car

1. Make a Blueprint from *Pawn* and add a **Shunt Vehicle** component. Its origin is on the ground, below the middle of the front axle, and it
   looks along x.
2. Pick a car: type a name into *Built In Vehicle* (`sedan`, `hatch`, `coupe`, `pickup`, `buggy`, `kart`, `bike`, `bus`, `truck`, `crawler`), or drag a vehicle
   file (`.json`) into the content browser and choose it as *Vehicle File*. [`vehicles/`](../vehicles) has the built-in ones to copy from, and
   [`schema/vehicle.schema.json`](../schema/vehicle.schema.json) describes every field. A mistake in the file is reported with the name of the field.
3. Add your camera, and possess the pawn.

To use your own meshes, attach static meshes to the Shunt Vehicle component:

- The body mesh, or several, sits where the car is. It bends, dents and tears with the structure. Tick **Allow CPU Access** in the static mesh.
- A mesh that belongs to one part gets that part's name as a component tag, for example `DoorFrontLeft` or `Bonnet`, and comes off with it.
- Wheels get the tags `ShuntWheel0` (front left), `ShuntWheel1` (front right), `ShuntWheel2` and so on. Centre each mesh on its axle, which runs along y.
- The shoe of a tracked vehicle gets the tag `ShuntShoe`. It lies on the ground at the origin of the component, and is drawn all along both belts. Its materials need
  *Used with Instanced Static Meshes*.

Without own meshes the car is drawn from its file.

## 4. From Blueprint

| To | Use |
|---|---|
| drive it yourself (AI, network, replays) | switch *Player Input* off and set *Controls* |
| hear about it | events *On Impact*, *On Panel Torn Off*, *On Wheel Lost*, *On Tire Flat* |
| read it | *Get State*, *Get Wheels* (slip, load, temperatures, contact points), *Get Damage* |
| repair or move it | *Repair*, *Place* |
| cut a tire | *Cut Tire*, for spike strips and shots |
| tow | *Hitch*, *Unhitch* on either of the two |
| set the aids | *Assists*: ABS, traction and stability control, steering help |
| go back in time | *Save State* and *Restore State* of the *Shunt World Subsystem* |
| add ground while playing | *Add Ground* of the same subsystem |
| make wind | *Set Air* of the same subsystem |

**Surfaces.** Give a component the tag `Shunt.Mud` (or `Gravel`, `Dirt`, `Sand`, `Grass`, `Snow`, `Ice`, `WetAsphalt`, `Concrete`, `Metal`, `Rumble`), or
assign surfaces to the surface types of your physical materials under *Project Settings, Plugins, Shunt*. Landscapes use the physical materials
of their layers. *Set Surface* of the subsystem changes the values of a surface.

**Soft ground.** Tires sink into mud, sand and snow, push it ahead and leave ruts that the next wheel follows. Place a **Shunt Soft Ground** actor for a patch that also shows them:
set its size, surface and material. For a landscape, *Read Ruts* gives the depths to draw, *Get Rut Depth* the one at a place, and *Clear Ruts* makes all even again. A car on soft ground costs three
to four times as much as on asphalt.

**Many cars.** Cars further than 60 m from the camera are simulated in less detail, and beyond 150 m in still less; both distances are in the same
settings. Steps run on Unreal's task threads.

## If something is wrong

| You see | It is |
|---|---|
| `the vehicle file cannot be used:` in the log | a mistake in the vehicle file; the next lines name the field and suggest a fix |
| `the vertices of ... cannot be read` | *Allow CPU Access* is off for that static mesh |
| the car falls through a floor | the floor is movable, spawned while playing (call *Add Ground*), or does not block the *Vehicle* channel |
| a map with the proving ground to keep | run `Plugins/Shunt/Content/Python/make_shunt_map.py` with *Tools, Execute Python Script* |

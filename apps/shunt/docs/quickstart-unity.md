# Quick start: Unity

A crashable car in your Unity scene in about ten minutes.

> **Not yet compiled in engine.** Unity is not installed on the machine this was written on. The scripts compile against Unity 2021.3's own reference
> assemblies, and they drive, crash, push crates and stand on every kind of collider with the real physics library in a stand-in for the engine
> (`node adapters/unity/package.mjs --check`). What only the editor can show, such as import settings and how the materials look, has not been seen.

You need Unity 2021.3 or later on Windows or Linux, 64-bit. The Windows library is cross-compiled and has not been run. There is no macOS library in
the package: build it as shown at the end.

## 1. Add the package

*Window, Package Manager, +, Add package from tarball ...* and choose
[`release/com.shunt.physics-0.1.0.tgz`](../release/com.shunt.physics-0.1.0.tgz).

## 2. Drive

**In an empty scene:** *GameObject, Shunt, Proving Ground*, then *Play*. You sit in a hatchback with a crash wall ahead, a ramp, a rough road, a mud pit
and a stack of crates.

| | Keyboard | Gamepad (Input System package) |
|---|---|---|
| Throttle, brake, reverse | W, S | right and left trigger |
| Steer | A, D | left stick |
| Handbrake | space | A |
| Start again (proving ground) | R | Y |

**In your own scene:** *GameObject, Shunt, Vehicle*. Its origin is on the ground, below the middle of the front axle, and it looks along z. Add
*Shunt Camera* to your camera and give it the vehicle as its target.

Every collider without a Rigidbody is ground: boxes, spheres, capsules, meshes (tick *Read/Write* in the model's import settings) and terrains. A
Rigidbody near a car is pushed by it and pushes back; a kinematic one pushes the car.

## 3. Your own car

Choose another car by its name in *Built In Vehicle*: `hatch`, `sedan`, `coupe`, `pickup`, `buggy`, `kart`, `bike`, `bus`, `truck`, `crawler`, and the trailers
`semitrailer` and `caravan`. For your own, press *Copy the vehicle file with every value filled in* in the inspector, or start from one in
[`vehicles/`](../vehicles), save it as a `.json` file in your project and choose it as *Vehicle File*.
[`schema/vehicle.schema.json`](../schema/vehicle.schema.json) describes every field, and a mistake is reported in the console with the name of the field
and what to do about it.

To use your own meshes, put them below the vehicle:

- The body, one mesh or several, sits where the car is. It bends, dents and tears with the structure and keeps its materials.
- A mesh that belongs to one part gets a *Shunt Part* with that part, for example *Door Front Left*, and comes off with it.
- A wheel gets a *Shunt Part* of the kind *Wheel* and its number: 0 front left, 1 front right, 2 rear left and so on. Centre it on its axle, which runs
  along x.
- The shoe of a tracked vehicle gets a *Shunt Part* of the kind *Shoe*. It lies on the ground at the origin of the vehicle, and is drawn all along both belts. Tick
  *Enable GPU Instancing* in its materials.

Without own meshes the car is drawn from its file. In a build, fill in *Materials* or add your pipeline's lit shader to *Project Settings, Graphics, Always
Included Shaders*, because Unity leaves out shaders that no asset uses.

## 4. From a script

```csharp
using Shunt;
using UnityEngine;

public class Driver : MonoBehaviour
{
    public ShuntVehicle car;

    void Start()
    {
        car.playerInput = false;      // drive it from here instead of the keyboard
        car.onImpact.AddListener((force, position) => Debug.Log($"hit with {force:0} N at {position}"));
        car.onPanelTornOff.AddListener(panel => Debug.Log($"lost its {panel}"));
    }

    void Update()
    {
        car.controls.throttle = 0.6f;
        car.controls.steer = 0.2f;      // left is positive
    }
}
```

| To | Use |
|---|---|
| drive it (AI, network) | `playerInput = false`, then `controls` |
| hear about it | `onImpact`, `onPanelTornOff`, `onWheelLost`, `onTireFlat` |
| read it | `Speed`, `EngineRpm`, `Gear`, ... `GetWheel(i)` (slip, load, temperatures, contact), `GetDamage()` |
| repair or move it | `Repair()` (needs free space around it), `Place(position, rotation, speed)` |
| cut a tire | `CutTire(wheel)`, for spike strips and shots |
| tow | `Hitch(trailer)`, `Unhitch()` on either of the two |
| set the aids | `assists`: ABS, traction and stability control, steering help |
| go back in time | `ShuntWorld.Instance.SaveState()` and `RestoreState(state)` |
| add ground while playing | `ShuntWorld.Instance.AddGround(gameObject)`; colliders that are destroyed are noticed |
| make wind | `ShuntWorld.Instance.SetWind(wind)` |

Vehicles move in `Update`, after your scripts. Move cameras in `LateUpdate`.

**Surfaces.** Put a *Shunt Surface* on an object: it holds for its colliders and those below it. For terrains, list their layers in the *Shunt World* (*GameObject,
Shunt, World*). `SetSurface()` of the world changes the values of a surface.

**Soft ground.** Tires sink into mud, sand and snow, push it ahead and leave ruts that the next wheel follows. *GameObject, Shunt, Soft Ground* makes a patch that also shows them: set its size, surface and
material. For ground of your own, `ReadRuts()` gives the depths to draw, `RutDepth()` the one at a place, and `ClearRuts()` makes all even again. A car on soft ground costs three to four times as much as
on asphalt.

**Many cars.** Cars further than 60 m from the main camera are simulated in less detail, and beyond 150 m in still less; both distances are in the *Shunt
World*, and so is the number of threads.

## If something is wrong

| You see | It is |
|---|---|
| `the vehicle file ... cannot be used:` | a mistake in the vehicle file; the next lines name the field |
| `vehicles fall through ...`, `... does not bend` | *Read/Write* is off in the import settings of that model |
| the car falls through a floor | the floor came while the game was running: call `AddGround` |
| `DllNotFoundException: shunt` | there is no library for your system in the package: build it as below |
| the camera shakes | it moves in `Update`: use `LateUpdate` |

## Building it yourself

With CMake, Ninja, Node and a C++20 compiler, on the system you want the library for:

```bash
node adapters/unity/package.mjs
```

This writes the package with a library for your system. On Linux with `mingw-w64` installed it makes the one for Windows too.

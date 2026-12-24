// Drives and crashes vehicles through the package's own scripts, with the real physics library, in the stand-in for Unity.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Shunt;
using UnityEngine;
using UnityEngine.InputSystem;

static unsafe class Check
{
    static int failures;
    static string part = "";

    static void Is(bool good, string what) { if (!good) { ++failures; Console.WriteLine($"FAIL {part}: {what}"); } }

    static GameObject Solid<T>(Vector3 at, Action<T> with = null, Quaternion? turn = null) where T : Collider
    {
        GameObject o = new GameObject(typeof(T).Name);
        o.transform.SetPositionAndRotation(at, turn ?? Quaternion.identity);
        with?.Invoke(o.AddComponent<T>());
        return o;
    }
    static GameObject Floor(float size = 1000) => Solid<BoxCollider>(new Vector3(0, -0.5f, 0), b => b.size = new Vector3(size, 1, size));

    static ShuntVehicle Car(string file, Vector3 at = default, Quaternion? turn = null, Action<GameObject> dress = null)
    {
        GameObject o = new GameObject(file);
        o.SetActive(false);
        o.transform.SetPositionAndRotation(at, turn ?? Quaternion.identity);
        ShuntVehicle v = o.AddComponent<ShuntVehicle>();
        v.builtInVehicle = file;
        v.playerInput = false;
        dress?.Invoke(o);
        o.SetActive(true);
        return v;
    }

    static List<MeshFilter> Drawn(ShuntVehicle v, string prefix) => v.GetComponentsInChildren<MeshFilter>().Where(f => f.gameObject.name.StartsWith(prefix) || f.transform.parent.gameObject.name.StartsWith(prefix)).ToList();

    static float Fronts(Mesh m)      // share of the triangles whose front, by Unity's rule (clockwise), is where the normals point
    {
        int good = 0, count = 0;
        int[] t = m.triangles;
        for (int i = 0; i < t.Length; i += 3)
        {
            Vector3 cross = Vector3.Cross(m.vertices[t[i + 1]] - m.vertices[t[i]], m.vertices[t[i + 2]] - m.vertices[t[i]]);
            if (cross.magnitude < 1e-10f) continue;
            ++count;
            if (Vector3.Dot(cross, m.normals[t[i]] + m.normals[t[i + 1]] + m.normals[t[i + 2]]) > 0) ++good;
        }
        return (float)good / count;
    }

    static int Main(string[] args)
    {
        Resources.folder = args[0];
        if (args.Length > 1 && args[1] == "sizes")
        {
            Console.WriteLine(string.Join(" ", sizeof(Native.WorldDesc), sizeof(Native.Surface), sizeof(Native.BodyDesc), sizeof(Native.VehicleInfo), sizeof(Native.MeshPart), sizeof(Native.Mesh), sizeof(Native.Controls), sizeof(Native.Assists), sizeof(Native.WheelState), sizeof(Native.VehicleState), sizeof(Native.Damage), sizeof(Native.Shoe)));
            return 0;
        }
        foreach (Action test in new Action[] { Driving, Crash, Pushing, Ground, SoftGround, OwnMesh, Trailers, ProvingGround })
        {
            int before = failures;
            Engine.Clear();
            Engine.log.Clear();
            test();
            foreach (string line in Engine.log) Is(false, "in the log: " + line);
            Console.WriteLine((failures == before ? "ok   " : "FAIL ") + part);
        }
        Engine.Clear();
        return failures > 0 ? 1 : 0;
    }

    static void Driving()
    {
        part = "driving";
        Floor();
        Vector3 at = new Vector3(20, 0, 10);
        Quaternion turn = Quaternion.Euler(0, 90, 0);      // looks along x
        ShuntVehicle v = Car("hatch", at, turn);
        Engine.Run(2);
        Is(v.Exists && (v.transform.position - at).magnitude < 0.03f, $"stands at {v.transform.position}");
        Vector3 fl = v.transform.InverseTransformPoint(v.GetWheel(0).position), rr = v.transform.InverseTransformPoint(v.GetWheel(3).position);
        Is(v.WheelCount == 4 && v.GetWheel(0).onGround && v.GetWheel(0).surface == GroundSurface.Asphalt, "wheels");
        Is(fl.x < -0.6f && Mathf.Abs(fl.z) < 0.1f && rr.x > 0.6f && rr.z < -2, $"front left {fl}, rear right {rr}");
        float load = 0;
        for (int i = 0; i < 4; ++i) load += v.GetWheel(i).load;
        Is(load > 9000 && load < 16000, $"wheels carry {load} N");
        v.controls.throttle = 1;
        Engine.Run(4);
        Vector3 moved = v.transform.position - at;
        Is(moved.x > 10 && Mathf.Abs(moved.z) < 1 && v.Speed > 10 && v.Velocity.x > 10, $"drove {moved} at {v.Speed}");
        v.controls.throttle = 0.2f;
        v.controls.steer = 0.5f;      // to the left: seen from above against the clock, which is negative in Unity
        Engine.Run(1.5f);
        Is(v.AngularVelocity.y < -0.05f && v.transform.forward.z > 0.05f, $"turns at {v.AngularVelocity}, looks along {v.transform.forward}");
        List<MeshFilter> wheels = Drawn(v, "Shunt Wheel"), body = Drawn(v, "Shunt Body");
        Is(wheels.Count == 4 && body.Count == 1, $"{wheels.Count} wheels and {body.Count} bodies are drawn");
        for (int i = 0; i < wheels.Count; ++i)
        {
            Is((wheels[i].transform.position - v.GetWheel(i).position).magnitude < 0.001f, $"wheel {i} is drawn elsewhere");
            Is(Fronts(wheels[i].sharedMesh) > 0.97f, $"{Fronts(wheels[i].sharedMesh)} of the faces of wheel {i} look outwards");
        }
        Bounds b = body[0].sharedMesh.bounds;
        float top = b.center.y + b.extents.y, front = b.center.z + b.extents.z;
        Is(Fronts(body[0].sharedMesh) > 0.97f && top > 1.3f && top < 1.8f && front > 0.6f && front < 1.1f, $"body {b.center} {b.extents}, {Fronts(body[0].sharedMesh)} of its faces look outwards");
        // Keyboard and gamepad.
        v.playerInput = true;
        Keyboard.current = new Keyboard();
        Keyboard.current.aKey.isPressed = Keyboard.current.wKey.isPressed = true;
        Engine.Run(0.1f);
        Is(v.controls.steer == 1 && v.controls.throttle == 1 && v.controls.device == ShuntDevice.Keyboard, "keyboard");
        Keyboard.current = null;
        Gamepad.current = new Gamepad();
        Gamepad.current.leftStick.x.value = 0.5f;
        Gamepad.current.leftTrigger.value = 0.7f;
        Engine.Run(0.1f);
        Is(v.controls.steer == -0.5f && v.controls.brake == 0.7f && v.controls.device == ShuntDevice.Gamepad, "gamepad");
        Gamepad.current = null;
        v.playerInput = false;
        // Going back in time.
        v.Place(at, turn, 5);
        Is((v.transform.position - at).magnitude < 0.01f && Mathf.Abs(v.Velocity.x - 5) < 0.1f, $"placed with {v.Velocity}");
        ShuntWorld world = ShuntWorld.Instance;
        byte[] saved = world.SaveState();
        Engine.Run(1);
        ulong first = Native.sh_world_hash(world.Core());
        Is(world.RestoreState(saved), "restore");
        Engine.Run(1);
        Is(first == Native.sh_world_hash(world.Core()) && world.StepMilliseconds > 0, "a second run from the saved state differs");
        Is(v.Describe().Contains("\"mass\"") && v.EngineRpm > 500, "describe");
    }
    static IntPtr Core(this ShuntWorld w) => (IntPtr)typeof(ShuntWorld).GetProperty("Core", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic).GetValue(w);

    static void Crash()
    {
        part = "crash";
        Floor();
        Solid<BoxCollider>(new Vector3(0, 1.5f, 20), b => b.size = new Vector3(20, 3, 2));
        ShuntVehicle v = Car("sedan", new Vector3(1, 0, 0));
        float most = 0; Vector3 where = default; List<ShuntPanel> gone = new List<ShuntPanel>();
        v.onImpact.AddListener((force, p) => { if (force > most) { most = force; where = p; } });
        v.onPanelTornOff.AddListener(p => gone.Add(p));
        Engine.Run(0.2f);
        Mesh mesh = Drawn(v, "Shunt Body")[0].sharedMesh;
        float before = mesh.bounds.center.z + mesh.bounds.extents.z;
        v.Place(v.transform.position, v.transform.rotation, 25);
        Engine.Run(3);
        ShuntDamage d = v.GetDamage();
        float after = mesh.bounds.center.z + mesh.bounds.extents.z;
        Is(most > 1e5f && Mathf.Abs(where.z - 19) < 0.6f && Mathf.Abs(where.x - 1) < 1.2f, $"{most} N at {where}");
        Is(d.energy > 1e5f && v.transform.position.z < 19 && (before - after > 0.2f || d.tornOff.Count > 0), $"{d.energy} J, front from {before} to {after}");
        Is(gone.Count == d.tornOff.Count, $"announced {gone.Count}, gone {d.tornOff.Count}");
        v.Place(new Vector3(-30, 0, 0), Quaternion.identity);
        Engine.Run(0.1f);
        Is(v.GetDamage().energy == 0 && Mathf.Abs(mesh.bounds.center.z + mesh.bounds.extents.z - before) < 0.02f, "repaired");
        // A tire that loses its air without any change to the body is heard of all the same, once.
        List<int> flat = new List<int>();
        v.onTireFlat.AddListener(w => flat.Add(w));
        v.CutTire(2);
        Engine.Run(8);
        Is(flat.Count == 1 && flat[0] == 2 && v.GetDamage().flatTires.Count == 1 && v.GetWheel(2).flat, $"{flat.Count} flat tires");
    }

    static void Pushing()
    {
        part = "pushing bodies";
        Floor();
        Rigidbody b = null;
        Solid<BoxCollider>(new Vector3(0.4f, 0.5f, 5), c => { b = c.gameObject.AddComponent<Rigidbody>(); b.mass = 200; b.inertiaTensor = Vector3.one * 200 / 6; });
        ShuntVehicle v = Car("hatch");
        Engine.Run(0.6f);
        v.controls.gear = 0;
        float mass = 0;
        for (int i = 0; i < 4; ++i) mass += v.GetWheel(i).load / 9.81f;
        v.Place(default, Quaternion.identity, 10);
        float before = v.Velocity.z;
        Engine.Run(1, 1 / 144f);      // more frames than physics ticks
        float got = b.linearVelocity.z * b.mass, lost = (before - v.Velocity.z - 0.17f) * mass;      // it loses 0.17 m/s by itself in this time
        Is(b.linearVelocity.z > 5 && Mathf.Abs(got / lost - 1) < 0.06f, $"the crate got {got} N s, the car lost {lost}");
        Is(b.angularVelocity.y != 0 && Engine.ignored.Count == 1, "off centre");
        // Something that a script moves pushes the parked car.
        v.Place(default, Quaternion.identity);
        GameObject mover = Solid<BoxCollider>(new Vector3(0, 0.6f, -8), c => c.gameObject.AddComponent<Rigidbody>().isKinematic = true);
        for (int i = 0; i < 180; ++i) { mover.transform.position += new Vector3(0, 0, 3 / 60f); Engine.Frame(); }
        Is(v.transform.position.z > 0.5f, $"pushed to {v.transform.position}");
    }

    static float Slope(float x, float z) => 0.05f * x + 0.02f * z;

    static void Ground()
    {
        part = "ground";
        GameObject bridge = null;
        Solid<BoxCollider>(new Vector3(0, -0.5f, 0), b => { b.size = new Vector3(20, 1, 20); b.gameObject.AddComponent<ShuntSurface>().surface = GroundSurface.Mud; });
        ShuntVehicle mud = Car("kart", new Vector3(0, 0.05f, 0));
        Solid<MeshCollider>(new Vector3(100, 0, 0), m => { m.sharedMesh = Mesh.Box(new Vector3(6, 1, 6), 2); m.transform.localScale = new Vector3(-1, 2, 1); });      // mirrored: 1 m high
        ShuntVehicle onMesh = Car("kart", new Vector3(100, 1.05f, 0.5f));
        Solid<SphereCollider>(new Vector3(200, -49, 0), s => s.radius = 50);
        ShuntVehicle onBall = Car("kart", new Vector3(200, 1.1f, 0.5f));
        Solid<CapsuleCollider>(new Vector3(300, 0, 0), c => { c.radius = 4; c.height = 30; c.direction = 2; });
        ShuntVehicle onPipe = Car("kart", new Vector3(300, 4.05f, 0.5f));
        TerrainLayer grass = new TerrainLayer(), ice = new TerrainLayer();
        foreach (bool square in new[] { true, false })
        {
            TerrainData data = new TerrainData { heightmapResolution = 33, size = new Vector3(32, 10, square ? 32 : 64), alphamapLayers = 2, alphamapWidth = 16, alphamapHeight = 16, terrainLayers = new[] { grass, ice }, heights = new float[33, 33], mix = new float[16, 16, 2] };
            for (int z = 0; z < 33; ++z) for (int x = 0; x < 33; ++x) data.heights[z, x] = Slope(x, z * data.size.z / 32) / 10;
            for (int z = 0; z < 16; ++z) for (int x = 0; x < 16; ++x) data.mix[z, x, x < 8 ? 0 : 1] = 1;
            Solid<TerrainCollider>(new Vector3(400, 3, square ? 0 : 100), t => t.terrainData = data);
        }
        ShuntVehicle onGrass = Car("kart", new Vector3(406, 3 + Slope(6, 20) + 0.1f, 20)), onIce = Car("kart", new Vector3(425, 3 + Slope(25, 20) + 0.1f, 20)), onLong = Car("kart", new Vector3(406, 3 + Slope(6, 40) + 0.1f, 140));
        foreach (ShuntVehicle v in new[] { mud, onMesh, onBall, onPipe, onGrass, onIce, onLong }) v.controls.handbrake = 1;
        ShuntWorld.Instance.terrainLayers = new[] { new ShuntTerrainLayer { layer = grass, surface = GroundSurface.Grass }, new ShuntTerrainLayer { layer = ice, surface = GroundSurface.Ice } };
        Engine.Run(1.5f);
        Is(mud.GetWheel(0).surface == GroundSurface.Mud && mud.transform.position.y > -0.15f && mud.transform.position.y < 0.01f, $"mud: {mud.transform.position}");
        Is(Mathf.Abs(onMesh.transform.position.y - 1) < 0.02f, $"mesh: {onMesh.transform.position}");
        Is(Mathf.Abs(onBall.transform.position.y - 1) < 0.15f && Mathf.Abs(onPipe.transform.position.y - 4) < 0.2f, $"ball: {onBall.transform.position}, capsule: {onPipe.transform.position}");
        Vector3 p = onGrass.transform.position, q = onIce.transform.position, r = onLong.transform.position;
        Is(onGrass.GetWheel(0).surface == GroundSurface.Grass && Mathf.Abs(p.y - 3 - Slope(p.x - 400, p.z)) < 0.08f, $"grass: {p}, {onGrass.GetWheel(0).surface}");
        Is(onIce.GetWheel(0).surface == GroundSurface.Ice && Mathf.Abs(q.y - 3 - Slope(q.x - 400, q.z)) < 0.05f, $"ice: {q}, {onIce.GetWheel(0).surface}");
        Is(Mathf.Abs(r.y - 3 - Slope(r.x - 400, r.z - 100)) < 0.08f, $"terrain with long cells: {r}");
        // Ground that comes while the game runs, and goes.
        ShuntVehicle late = Car("kart", new Vector3(0, 10.05f, 60));
        bridge = Solid<BoxCollider>(new Vector3(0, 9.5f, 60), b => b.size = new Vector3(10, 1, 10));
        UnityEngine.SceneManagement.SceneManager.Load(bridge);
        Engine.Run(1);
        Is(Mathf.Abs(late.transform.position.y - 10) < 0.05f, $"bridge: {late.transform.position}");
        UnityEngine.Object.Destroy(bridge);
        Engine.Run(0.6f);
        Is(late.transform.position.y < 9.6f, $"still on the bridge: {late.transform.position}");
        Mesh closed = new Mesh { name = "closed", isReadable = false };
        ShuntWorld.Instance.AddGround(Solid<MeshCollider>(default, m => m.sharedMesh = closed));
        Is(Engine.log.Count == 1 && Engine.log[0].Contains("Read/Write"), "a mesh that cannot be read");
        Engine.log.Clear();
    }

    static void SoftGround()
    {
        part = "soft ground";
        Floor();
        ShuntWorld world = ShuntWorld.Instance;
        ShuntSurfaceValues clay = world.GetSurface(GroundSurface.Mud);
        Is(clay.density > 1000 && clay.depth > 0.2f && clay.kphi > 0, "values of mud");
        clay.depth = 0.12f;
        world.SetSurface(GroundSurface.Own3, clay);
        Vector3 middle = new Vector3(3.02f, 0, 12.01f);      // between two cells
        GameObject o = new GameObject("Pit");
        o.SetActive(false);
        o.transform.position = middle;
        ShuntSoftGround pit = o.AddComponent<ShuntSoftGround>();
        pit.surface = GroundSurface.Own3; pit.size = new Vector2(9, 21);
        o.SetActive(true);
        ShuntVehicle v = Car("sedan", new Vector3(3, 0, 0));
        v.Place(new Vector3(3, 0, 0), Quaternion.identity, 9);
        int version = world.RutVersion;
        v.controls.throttle = 0.4f;
        Engine.Run(1.2f);
        Is(v.GetWheel(3).surface == GroundSurface.Own3 && world.RutVersion > version, $"on {v.GetWheel(3).surface}, ruts {world.RutVersion}");
        Vector3 wheel = v.GetWheel(3).position;
        float deep = world.RutDepth(wheel);
        Is(deep > 0.02f && deep < 0.15f, $"{deep} m deep under a wheel");
        // Both ways to read them agree, and the mesh follows.
        const int across = 200, along = 400;
        float[] all = new float[across * along];
        int x0 = -20, z0 = 10, wrong = 0, seen = 0;
        world.ReadRuts(x0, z0, across, along, all);
        for (int k = 0; k < along; k += 3) for (int i = 0; i < across; i += 3)
        {
            float d = world.RutDepth(new Vector3((x0 + i + 0.5f) / 16, 0, (z0 + k + 0.5f) / 16));
            if (Mathf.Abs(d - all[k * across + i]) > 1e-5f) ++wrong;
            if (d != 0) ++seen;
        }
        Is(wrong == 0 && seen > 100, $"{wrong} cells wrong, {seen} pressed");
        float lowest = 0, highest = 0, off = 0; int pieces = 0;
        foreach (MeshFilter f in pit.GetComponentsInChildren<MeshFilter>())
        {
            ++pieces;
            Is(Fronts(f.sharedMesh) == 1, "faces look up");
            for (int i = 0; i < f.sharedMesh.vertices.Length; i += 7)
            {
                Vector3 p = f.transform.TransformPoint(f.sharedMesh.vertices[i]);
                lowest = Mathf.Min(lowest, p.y); highest = Mathf.Max(highest, p.y);
                Is(Mathf.Abs(f.sharedMesh.uv2[i].x + p.y) < 1e-6f, "depth in the second UV set");
                if ((p - wheel).magnitude < 0.6f && Mathf.Abs(p.x - wheel.x) < 0.04f) off = Mathf.Max(off, Mathf.Abs(world.RutDepth(p) + p.y));
            }
        }
        Is(pieces == 3 * 6 && lowest < -0.02f && highest > 0.004f && off < 0.03f, $"{pieces} pieces from {lowest} to {highest}, off by {off}");
        byte[] state = world.SaveState();
        world.ClearRuts();
        Engine.Run(0.02f);
        Is(world.RutDepth(new Vector3(wheel.x, 0, wheel.z - 1)) == 0, "ruts are gone");
        Is(world.RestoreState(state) && Mathf.Abs(world.RutDepth(wheel) - deep) < 1e-6f, "and back");
        Is(!world.RestoreState(new byte[state.Length / 2]), "half a state is refused");
    }

    static void OwnMesh()
    {
        part = "own mesh";
        Floor();
        Solid<BoxCollider>(new Vector3(0, 1.5f, 20), b => b.size = new Vector3(20, 3, 2));
        Material red = new Material(Shader.Find("Standard"));
        MeshFilter shell = null; Transform wheel = null;
        ShuntVehicle v = Car("sedan", default, null, o =>
        {
            GameObject Piece(string name, Vector3 at, Mesh mesh)
            {
                GameObject p = new GameObject(name);
                p.transform.SetParent(o.transform, false);
                p.transform.localPosition = at;
                p.AddComponent<MeshFilter>().sharedMesh = mesh;
                p.AddComponent<MeshRenderer>().sharedMaterials = new[] { red };
                return p;
            }
            GameObject s = Piece("Shell", new Vector3(0, 0.8f, -1.3f), Mesh.Box(new Vector3(1.8f, 1.1f, 4.3f), 20));
            s.transform.localScale = new Vector3(-1, 1, 1);      // mirrored, as left halves of cars often are
            shell = s.GetComponent<MeshFilter>();
            ShuntPart door = Piece("Door", new Vector3(-0.93f, 0.7f, -1.3f), Mesh.Box(new Vector3(0.06f, 0.6f, 1), 1)).AddComponent<ShuntPart>();
            door.panel = ShuntPanel.DoorFrontLeft;
            ShuntPart w = Piece("Wheel", default, Mesh.Box(Vector3.one * 0.6f, 1)).AddComponent<ShuntPart>();
            w.kind = ShuntPart.Kind.Wheel;
            w.wheel = 1;
            wheel = w.transform;
        });
        Engine.Run(0.3f);
        List<MeshFilter> shown = Drawn(v, "Shunt Shell"), doors = Drawn(v, "Shunt Door");
        Is(shown.Count == 1 && doors.Count == 1 && Drawn(v, "Shunt Body").Count == 0 && Drawn(v, "Shunt Wheel").Count == 3 && !shell.GetComponent<MeshRenderer>().enabled, "what is drawn");
        Mesh mesh = shown[0].sharedMesh;
        Is(shown[0].GetComponent<MeshRenderer>().sharedMaterials[0] == red && Fronts(mesh) > 0.98f && mesh.tangents.Length == mesh.vertices.Length, $"material, tangents, {Fronts(mesh)} of the faces look outwards");
        Is(Mathf.Abs(mesh.bounds.size.z - 4.3f) < 0.03f && Mathf.Abs(doors[0].sharedMesh.bounds.size.z - 1) < 0.01f && doors[0].sharedMesh.bounds.center.x < -0.8f, $"shell {mesh.bounds.size}, door {doors[0].sharedMesh.bounds.center}");
        Is((wheel.position - v.GetWheel(1).position).magnitude < 0.01f, $"own wheel at {wheel.position}");
        v.Place(default, Quaternion.identity, 25);
        Engine.Run(2);
        Is(mesh.bounds.size.z < 4.05f || v.GetDamage().tornOff.Count > 0, $"{mesh.bounds.size} after the crash");
        v.enabled = false;
        Engine.Sweep();
        Is(shell.GetComponent<MeshRenderer>().enabled && Drawn(v, "Shunt Shell").Count == 0 && !v.Exists, "switched off");
        v.enabled = true;
        Engine.Run(0.1f);
        Is(v.Exists && Drawn(v, "Shunt Shell").Count == 1, "switched on again");
    }

    static void Trailers()
    {
        part = "trailers, motorcycle, bad file";
        Floor();
        ShuntVehicle truck = Car("truck"), trailer = Car("semitrailer", new Vector3(30, 0, 0)), bike = Car("bike", new Vector3(-20, 0, 0));
        Engine.Run(0.5f);
        Is(truck.Hitch(trailer), "cannot hitch");
        truck.controls.throttle = 1;
        Engine.Run(6);
        Is(truck.transform.position.z > 5 && Mathf.Abs(trailer.transform.position.x) < 1, $"truck at {truck.transform.position}, trailer at {trailer.transform.position}");
        Is(bike.WheelCount == 2 && bike.transform.up.y > 0.98f && Drawn(bike, "Shunt Fork").Count > 0, $"bike {bike.transform.up}");
        ShuntVehicle tracked = Car("crawler", new Vector3(-40, 0, 0));
        tracked.controls.throttle = 1;
        Engine.Run(2);
        int looks = Graphics.Instanced.Count / 2;
        Is(looks > 0 && Graphics.Instanced.Count == 2 * looks && Graphics.Instanced.TrueForAll(d => d.count == 68), $"{Graphics.Instanced.Count} draws of shoes");
        float low = 9, high = 0, side = 0;
        for (int i = 0; i < 68; ++i) { Vector3 at = Graphics.Instanced[0].at[i].MultiplyPoint3x4(Vector3.zero); low = Mathf.Min(low, at.y); high = Mathf.Max(high, at.y); side += (at.x + 40) / 68; }
        Is(tracked.transform.position.z > 3 && low > 0 && low < 0.08f && high > 0.6f && high < 1.1f && Mathf.Abs(side + 1.08f) < 0.05f, $"shoes between {low} and {high} m, {side} m to the right");
        tracked.CutTire(4);
        Engine.Run(0.2f);
        Is(Graphics.Instanced.Count == looks && Graphics.Instanced[0].at[0].MultiplyPoint3x4(Vector3.zero).x > -40, "the left track is off");
        trailer.Unhitch(true);
        UnityEngine.Object.Destroy(truck.gameObject);      // a vehicle that goes while others stay
        Engine.Run(0.3f);
        Is(trailer.Exists, "after the truck has gone");
        GameObject o = new GameObject("bad");
        o.SetActive(false);
        ShuntVehicle bad = o.AddComponent<ShuntVehicle>();
        bad.vehicleFile = new TextAsset("{ \"format\": \"shunt-vehicle/1\", \"mass\": -5 }");
        o.SetActive(true);
        Is(!bad.Exists && Engine.log.Count == 1 && Engine.log[0].Contains("mass: -5 kg"), "a bad file: " + string.Join("; ", Engine.log));
        Engine.log.Clear();
        Engine.Run(0.1f);
    }

    static void ProvingGround()
    {
        part = "proving ground";
        ShuntProvingGround place = new GameObject("Proving Ground").AddComponent<ShuntProvingGround>();
        Keyboard.current = new Keyboard();
        Keyboard.current.wKey.isPressed = true;
        Engine.Run(8);
        Is(place.car.transform.position.z > 55 && Camera.main != null && (Camera.main.transform.position - place.car.transform.position).magnitude < 12, $"car at {place.car.transform.position}, camera at {Camera.main.transform.position}");
        Is(place.car.GetDamage().energy > 1000, "drove through crates into a wall without a scratch");
        Keyboard.current = new Keyboard();
        Keyboard.current.rKey.isPressed = true;
        Engine.Run(0.5f);
        Is(place.car.transform.position.magnitude < 0.1f && place.car.GetDamage().energy == 0, $"R puts it at {place.car.transform.position}");
        Keyboard.current = null;
    }
}

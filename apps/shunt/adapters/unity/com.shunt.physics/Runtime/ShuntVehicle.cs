using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Events;
using UnityEngine.Rendering;
#if ENABLE_INPUT_SYSTEM && SHUNT_INPUT_SYSTEM
using UnityEngine.InputSystem;
#endif

namespace Shunt
{
    /// <summary>The parts that a body is made of, for own meshes and for what has come off.</summary>
    public enum ShuntPanel
    {
        Shell, Bonnet, Boot, DoorFrontLeft, DoorFrontRight, DoorRearLeft, DoorRearRight, BumperFront, BumperRear, FenderLeft, FenderRight, QuarterLeft, QuarterRight, Roof, Windscreen, RearGlass,
        GlassFrontLeft, GlassFrontRight, GlassRearLeft, GlassRearRight, HeadlightLeft, HeadlightRight, TaillightLeft, TaillightRight, MirrorLeft, MirrorRight, Cabin, Bed
    }

    /// <summary>The materials of the generated body.</summary>
    public enum ShuntMaterial { Paint, Trim, Glass, Chrome, Headlight, Taillight, Grille, Interior, Underbody, Plate, Indicator, Frame, Structure, Engine, Cargo, Suit }

    public enum ShuntDevice { Keyboard, Gamepad, Wheel }

    /// <summary>What the driver does.</summary>
    [Serializable]
    public struct ShuntControls
    {
        [Tooltip("-1 right .. 1 left")] [Range(-1, 1)] public float steer;
        [Range(0, 1)] public float throttle, brake, handbrake, clutch;
        [Tooltip("Automatic: 1 drive, 0 neutral, -1 reverse. Manual: the gear wanted.")] public int gear;
        [Tooltip("How the steering is shaped: keys and sticks need help that a wheel does not.")] public ShuntDevice device;
        public bool ignition;
    }

    /// <summary>What helps the driver, each from 0 (off) to 1 (full).</summary>
    [Serializable]
    public struct ShuntAssists
    {
        [Range(0, 1)] public float abs, traction, stability;
        [Tooltip("Limits key and stick steering to what the tires can use.")] [Range(0, 1)] public float steering;
        [Tooltip("Steers into a slide.")] [Range(0, 1)] public float countersteer;
        public bool autoGears, autoClutch, autoReverse;
        public static ShuntAssists Default => new ShuntAssists { abs = 1, traction = 0.5f, stability = 0.5f, steering = 0.7f, countersteer = 0.5f, autoGears = true, autoClutch = true, autoReverse = true };
    }

    /// <summary>A wheel after the last frame, in world axes. slidePower [W] is what tire smoke and squeal can follow.</summary>
    public struct ShuntWheel
    {
        public Vector3 position, contact, normal; public Quaternion rotation;
        public float load, slipRatio, slipAngle, slideSpeed, slidePower, spin, suspension, treadTemperature, brakeTemperature, wear;
        public bool onGround, flat, debeaded; public GroundSurface surface;
    }

    /// <summary>What is broken. Lists of wheels count from the front left.</summary>
    public struct ShuntDamage
    {
        public List<ShuntPanel> loose, tornOff; public List<int> flatTires, lostWheels, brokenDriveshafts;
        [Tooltip("What bending and tearing took [J]")] public float energy;
        public float radiatorHole, coolant, engineHealth;
    }

    /// <summary>
    /// A vehicle that drives, flexes, crumples and breaks. Its origin is on the ground below the middle of the front axle, and it looks along z.
    /// The object goes where the physics says. Without meshes of your own below it, the vehicle is drawn from its file.
    /// </summary>
    [DisallowMultipleComponent]
    [AddComponentMenu("Shunt/Shunt Vehicle")]
    public sealed unsafe class ShuntVehicle : MonoBehaviour
    {
        [Tooltip("Your own vehicle file (.json).")] public TextAsset vehicleFile;
        [Tooltip("Used without a file: hatch, sedan, coupe, pickup, buggy, kart, bike, bus, truck, semitrailer, caravan.")] public string builtInVehicle = "hatch";
        [Tooltip("Keyboard and gamepad drive it. Switch it off to set the controls from a script.")] public bool playerInput = true;
        public ShuntControls controls = new ShuntControls { gear = 1, ignition = true };
        public ShuntAssists assists = ShuntAssists.Default;
        [Tooltip("Simulate it in less detail when it is far from the main camera.")] public bool detailByDistance = true;
        [Tooltip("onImpact is called for contacts of the body that are harder than this [N].")] public float impactThreshold = 5000;
        [Tooltip("A box that rays and characters can hit.")] public bool makeCollider = true;
        [Header("Look of the generated body")]
        public Color paint = new Color(0.03f, 0.18f, 0.5f);
        [Tooltip("In the order of ShuntMaterial: Paint, Trim, Glass, Chrome ... Empty ones are made.")] public Material[] materials = new Material[0];

        [Serializable] public class ImpactEvent : UnityEvent<float, Vector3> { }
        [Serializable] public class PanelEvent : UnityEvent<ShuntPanel> { }
        [Serializable] public class WheelEvent : UnityEvent<int> { }
        [Header("Events")]
        [Tooltip("Force [N] and place.")] public ImpactEvent onImpact = new ImpactEvent();
        public PanelEvent onPanelTornOff = new PanelEvent();
        public WheelEvent onWheelLost = new WheelEvent();
        public WheelEvent onTireFlat = new WheelEvent();

        /// <summary>Forward speed [m/s].</summary>
        public float Speed => state.speed;
        public Vector3 Velocity { get { fixed (float* v = state.velocity) return ShuntAxes.Vector(v); } }
        public Vector3 AngularVelocity { get { fixed (float* v = state.angularVelocity) return ShuntAxes.Spin(v); } }
        /// <summary>As the driver feels it, in the vehicle's axes [m/s^2].</summary>
        public Vector3 Acceleration { get { fixed (float* v = state.acceleration) return ShuntAxes.Vector(v); } }
        public float EngineRpm => state.engineSpeed * 9.5493f;
        public float EngineTorque => state.engineTorque;
        public float EnginePower => state.enginePower;
        public float Boost => state.boost;
        public float CoolantTemperature => state.coolantTemp;
        public float Battery => state.battery;
        public int Gear => state.gear;
        /// <summary>What the driver holds at the steering wheel [N m], positive to the left: a force feedback wheel pushes back with as much.</summary>
        public float SteeringTorque => state.steeringTorque;
        public bool EngineRunning => state.engineRunning != 0;
        public bool AbsActive => state.absActive != 0;
        public bool TractionActive => state.tractionActive != 0;
        public bool StabilityActive => state.stabilityActive != 0;
        public bool Asleep => state.asleep != 0;
        /// <summary>True when the vehicle is in the world: false for a file with mistakes.</summary>
        public bool Exists => id >= 0;
        public int WheelCount => state.wheels;

        // A mesh that bends with the vehicle.
        sealed class Skin { public IntPtr fit; public UnityEngine.Mesh mesh; public Vector3[] at, normal; public int[] index; public int[] first; public Vector4[] tangent; }

        ShuntWorld world;
        IntPtr type;
        int id = -1;
        Native.VehicleState state;
        readonly List<Skin> skins = new List<Skin>();
        readonly List<UnityEngine.Object> made = new List<UnityEngine.Object>();
        Transform[] wheels = new Transform[0], mounts = new Transform[0];
        readonly Material[] kinds = new Material[16];
        UnityEngine.Mesh shoe;                         // of a tracked vehicle, drawn many times along the way around the wheels
        RenderParams[] shoeLooks;
        readonly Matrix4x4[][] belts = new Matrix4x4[2][];
        readonly int[] shoes = new int[2];
        Collider box;
        uint drawn, flat, lost, torn;
        bool moving;

        // ---- life --------------------------------------------------------------------------------------------------------------

        string Json()
        {
            TextAsset file = vehicleFile != null ? vehicleFile : Resources.Load<TextAsset>("Shunt/" + builtInVehicle);
            if (file == null) Debug.LogError($"Shunt: there is no vehicle '{builtInVehicle}'", this);
            return file != null ? file.text : null;
        }

        void OnEnable()
        {
            string json = Json();
            if (json == null) return;
            world = ShuntWorld.Instance;
            type = world.TypeOf(json, out string errors);
            if (type == IntPtr.Zero) { Debug.LogError($"Shunt: the vehicle file of '{name}' cannot be used:\n{errors}", this); return; }
            double* p = stackalloc double[3];
            float* q = stackalloc float[4];
            ShuntAxes.Point(transform.position, p);
            ShuntAxes.Rotation(transform.rotation, q);
            id = Native.sh_vehicle_create(world.Core, type, p, q);
            if (id < 0) { Debug.LogError("Shunt: there are too many vehicles", this); return; }
            world.Add(this);
            fixed (Native.VehicleState* s = &state) Native.sh_vehicle_get_state(world.Core, id, s);
            flat = lost = torn = drawn = 0;
            Draw();
            if (makeCollider) MakeBox();
            ReadState();
        }

        void OnDisable() => Leave();

        internal void Leave()
        {
            if (id >= 0 && world != null && world.Core != IntPtr.Zero)
            {
                foreach (Skin s in skins) Native.sh_fit_destroy(world.Core, s.fit);
                Native.sh_vehicle_destroy(world.Core, id);
                world.Remove(this);
            }
            foreach (UnityEngine.Object o in made) if (o != null) Destroy(o);
            foreach (Renderer r in hidden) if (r != null) r.enabled = true;
            hidden.Clear(); made.Clear(); skins.Clear();
            wheels = mounts = new Transform[0];
            shoe = null; shoes[0] = shoes[1] = 0;
            box = null; id = -1; type = IntPtr.Zero;
        }

        // Rays, characters and triggers need something to hit. Bodies that the core pushes are taken out of it: see LeaveToCore.
        void MakeBox()
        {
            Native.VehicleInfo info;
            Native.sh_vehicle_type_info(type, &info);
            Vector3 a = ShuntAxes.Vector(info.boundsMin), b = ShuntAxes.Vector(info.boundsMax);
            GameObject o = Child("Shunt Box", transform);
            o.layer = gameObject.layer;
            Rigidbody still = o.AddComponent<Rigidbody>();
            still.isKinematic = true;
            BoxCollider c = o.AddComponent<BoxCollider>();
            c.center = (a + b) / 2;
            Vector3 size = b - a;
            c.size = new Vector3(Mathf.Abs(size.x), Mathf.Abs(size.y), Mathf.Abs(size.z));
            box = c;
        }

        internal void LeaveToCore(Collider other) { if (box != null && other != null) Physics.IgnoreCollision(box, other); }

        // ---- driving --------------------------------------------------------------------------------------------------------------

        void ReadPlayer()
        {
            float left = 0, up = 0, down = 0, stick = 0, right = 0, back = 0;
            bool hand = false, padHand = false;
#if ENABLE_INPUT_SYSTEM && SHUNT_INPUT_SYSTEM
            Keyboard k = Keyboard.current;
            if (k != null)
            {
                left = (k.aKey.isPressed || k.leftArrowKey.isPressed ? 1 : 0) - (k.dKey.isPressed || k.rightArrowKey.isPressed ? 1 : 0);
                up = k.wKey.isPressed || k.upArrowKey.isPressed ? 1 : 0;
                down = k.sKey.isPressed || k.downArrowKey.isPressed ? 1 : 0;
                hand = k.spaceKey.isPressed;
            }
            Gamepad g = Gamepad.current;
            if (g != null) { stick = -g.leftStick.x.ReadValue(); right = g.rightTrigger.ReadValue(); back = g.leftTrigger.ReadValue(); padHand = g.buttonSouth.isPressed; }
#else
            left = (Input.GetKey(KeyCode.A) || Input.GetKey(KeyCode.LeftArrow) ? 1 : 0) - (Input.GetKey(KeyCode.D) || Input.GetKey(KeyCode.RightArrow) ? 1 : 0);
            up = Input.GetKey(KeyCode.W) || Input.GetKey(KeyCode.UpArrow) ? 1 : 0;
            down = Input.GetKey(KeyCode.S) || Input.GetKey(KeyCode.DownArrow) ? 1 : 0;
            hand = Input.GetKey(KeyCode.Space);
#endif
            // Whatever was touched last is in charge, and holds on when it is let go.
            if (left != 0 || up != 0 || down != 0 || hand) controls.device = ShuntDevice.Keyboard;
            else if (Mathf.Abs(stick) > 0.05f || right > 0.05f || back > 0.05f || padHand) controls.device = ShuntDevice.Gamepad;
            bool pad = controls.device == ShuntDevice.Gamepad;
            controls.steer = pad ? stick : left;
            controls.throttle = pad ? right : up;
            controls.brake = pad ? back : down;
            controls.handbrake = (pad ? padHand : hand) ? 1 : 0;
        }

        internal void BeforeStep(int level)
        {
            if (playerInput) ReadPlayer();
            Native.Controls c = new Native.Controls { steer = controls.steer, throttle = controls.throttle, brake = controls.brake, handbrake = controls.handbrake, clutch = controls.clutch, gear = controls.gear, device = (int)controls.device, ignition = controls.ignition ? 1 : 0 };
            Native.Assists a = new Native.Assists { abs = assists.abs, traction = assists.traction, stability = assists.stability, steering = assists.steering, countersteer = assists.countersteer, autoGears = assists.autoGears ? 1 : 0, autoClutch = assists.autoClutch ? 1 : 0, autoReverse = assists.autoReverse ? 1 : 0 };
            Native.sh_vehicle_set_controls(world.Core, id, &c);
            Native.sh_vehicle_set_assists(world.Core, id, &a);
            Native.sh_vehicle_set_detail(world.Core, id, detailByDistance ? level : 0);
        }

        /// <summary>Puts it somewhere else, repaired, at this forward speed [m/s]. The place has to be free.</summary>
        public void Place(Vector3 position, Quaternion rotation, float speed = 0)
        {
            if (!Exists) return;
            double* p = stackalloc double[3];
            float* q = stackalloc float[4], v = stackalloc float[3];
            ShuntAxes.Point(position, p); ShuntAxes.Rotation(rotation, q); ShuntAxes.Vector(rotation * Vector3.forward * speed, v);
            Native.sh_vehicle_place(world.Core, id, p, q, v);
            flat = lost = torn = 0;
            ReadState();
            foreach (Skin s in skins) Bend(s);
            drawn = state.shape;
        }

        /// <summary>Repairs it where it is. It needs its full length again, so there has to be room.</summary>
        public void Repair() => Place(transform.position, transform.rotation, Speed);

        /// <summary>A push from the game [N] at a point in the world, during the next frame.</summary>
        public void AddForce(Vector3 force, Vector3 point)
        {
            if (!Exists) return;
            float* f = stackalloc float[3];
            double* p = stackalloc double[3];
            ShuntAxes.Vector(force, f); ShuntAxes.Point(point, p);
            Native.sh_vehicle_add_force(world.Core, id, f, p);
        }

        /// <summary>Couples a trailer whose hitch fits. bring puts it in line behind; otherwise the halves have to be within 0.35 m.</summary>
        public bool Hitch(ShuntVehicle trailer, bool bring = true) => Exists && trailer != null && trailer.Exists && Native.sh_vehicle_hitch(world.Core, id, trailer.id, bring ? 1 : 0) == 1;
        /// <summary>Lets this trailer go, or the one this vehicle pulls: lowers its legs first, or at once.</summary>
        public void Unhitch(bool atOnce = false) { if (Exists) Native.sh_vehicle_unhitch(world.Core, id, atOnce ? 1 : 0); }

        /// <summary>Cuts a tire, as a spike strip or a shot does: its air is gone within seconds.</summary>
        public void CutTire(int wheel) { if (Exists) Native.sh_vehicle_cut_tire(world.Core, id, wheel); }

        /// <summary>The vehicle file with every value filled in, those that are generated too. Copy what you want to change into your own file.</summary>
        public string Describe()
        {
            byte[] json = System.Text.Encoding.UTF8.GetBytes(Json() ?? "");
            IntPtr core = Native.sh_world_create(null);      // works in the editor as well, where there is no ShuntWorld
            fixed (byte* p = json)
            {
                int length = (int)Native.sh_vehicle_describe(core, p, (UIntPtr)json.Length, null, UIntPtr.Zero, null, UIntPtr.Zero);
                byte[] text = new byte[length + 1];
                fixed (byte* t = text) Native.sh_vehicle_describe(core, p, (UIntPtr)json.Length, t, (UIntPtr)text.Length, null, UIntPtr.Zero);
                Native.sh_world_destroy(core);
                return System.Text.Encoding.UTF8.GetString(text, 0, length);
            }
        }

        // ---- what comes back -----------------------------------------------------------------------------------------------------------

        void ReadState()
        {
            fixed (Native.VehicleState* s = &state)
            {
                Native.sh_vehicle_get_state(world.Core, id, s);
                Put(transform, &s->pose);
                Native.WheelState* w = &s->wheel0;
                for (int i = 0; i < wheels.Length; ++i)
                {
                    if (wheels[i] != null) Put(wheels[i], &w[i].pose);
                    if (mounts[i] != null) mounts[i].SetPositionAndRotation(ShuntAxes.Point(w[i].pose.position), ShuntAxes.Rotation(w[i].mount));
                }
            }
            if (shoe != null) LayBelts();
        }

        static void Put(Transform t, Native.Pose* p) => t.SetPositionAndRotation(ShuntAxes.Point(p->position), ShuntAxes.Rotation(p->rotation));

        internal void AfterStep()
        {
            ReadState();
            // A tire may lose its air long after what cut it, and without any change to the body.
            uint before = flat;
            flat = 0;
            fixed (Native.WheelState* w = &state.wheel0) for (int i = 0; i < state.wheels; ++i) if (w[i].flat != 0) flat |= 1u << i;
            for (int i = 0; i < state.wheels; ++i) if (((flat & ~before) >> i & 1) != 0) onTireFlat.Invoke(i);
            if (state.shape != drawn || moving) { foreach (Skin s in skins) Bend(s); Announce(); }
            drawn = state.shape;
            moving = state.movingParts != 0;
            if (state.contactForce > impactThreshold) fixed (float* c = state.contactPoint) onImpact.Invoke(state.contactForce, transform.position + ShuntAxes.Vector(c));
        }

        void Announce()
        {
            Native.Damage d;
            Native.sh_vehicle_get_damage(world.Core, id, &d);
            uint gone = 0;
            for (int i = 0; i < Native.Panels; ++i) if (d.panel[i] == 2) gone |= 1u << i;
            uint newLost = d.wheels & ~lost, newTorn = gone & ~torn;
            lost = d.wheels; torn = gone;
            for (int i = 0; i < 32; ++i)
            {
                if ((newLost >> i & 1) != 0) onWheelLost.Invoke(i);
                if ((newTorn >> i & 1) != 0) onPanelTornOff.Invoke((ShuntPanel)i);
            }
        }

        public ShuntWheel GetWheel(int index)
        {
            if (index < 0 || index >= state.wheels) throw new ArgumentOutOfRangeException(nameof(index));
            fixed (Native.WheelState* all = &state.wheel0)
            {
                Native.WheelState* w = all + index;
                return new ShuntWheel
                {
                    position = ShuntAxes.Point(w->pose.position), rotation = ShuntAxes.Rotation(w->pose.rotation), contact = transform.position + ShuntAxes.Vector(w->contact), normal = ShuntAxes.Vector(w->normal), load = w->load,
                    slipRatio = w->slipRatio, slipAngle = w->slipAngle, slideSpeed = w->slideSpeed, slidePower = w->slidePower, spin = w->spin, suspension = w->suspension, treadTemperature = w->treadTemp, brakeTemperature = w->brakeTemp,
                    wear = w->wear, onGround = w->onGround != 0, flat = w->flat != 0, debeaded = w->flat == 2, surface = (GroundSurface)w->surface
                };
            }
        }

        public ShuntDamage GetDamage()
        {
            Native.Damage d = default;
            if (Exists) Native.sh_vehicle_get_damage(world.Core, id, &d);
            ShuntDamage o = new ShuntDamage { loose = new List<ShuntPanel>(), tornOff = new List<ShuntPanel>(), flatTires = new List<int>(), lostWheels = new List<int>(), brokenDriveshafts = new List<int>(), energy = d.energy, radiatorHole = d.radiator, coolant = d.coolant, engineHealth = d.engine };
            for (int i = 0; i < Native.Panels; ++i) { if (d.panel[i] == 1) o.loose.Add((ShuntPanel)i); if (d.panel[i] == 2) o.tornOff.Add((ShuntPanel)i); }
            for (int i = 0; i < state.wheels; ++i) { if ((flat >> i & 1) != 0) o.flatTires.Add(i); if ((d.wheels >> i & 1) != 0) o.lostWheels.Add(i); if ((d.shafts >> i & 1) != 0) o.brokenDriveshafts.Add(i); }
            return o;
        }

        // ---- meshes -----------------------------------------------------------------------------------------------------------------------

        static readonly Color[] looks =
        {
            default, new Color(0.03f, 0.03f, 0.03f), new Color(0.05f, 0.08f, 0.09f, 0.45f), new Color(0.75f, 0.75f, 0.78f), new Color(0.9f, 0.93f, 0.95f), new Color(0.5f, 0.02f, 0.02f), new Color(0.02f, 0.02f, 0.02f), new Color(0.06f, 0.06f, 0.06f),
            new Color(0.04f, 0.04f, 0.04f), new Color(0.85f, 0.85f, 0.8f), new Color(0.85f, 0.35f, 0.03f), new Color(0.1f, 0.1f, 0.11f), new Color(0.15f, 0.15f, 0.16f), new Color(0.2f, 0.2f, 0.21f), new Color(0.4f, 0.28f, 0.15f), new Color(0.12f, 0.14f, 0.24f)
        };
        static readonly Vector2[] finish =      // metallic, smoothness
        {
            new Vector2(0.4f, 0.75f), new Vector2(0, 0.3f), new Vector2(0, 0.95f), new Vector2(1, 0.85f), new Vector2(0.2f, 0.9f), new Vector2(0, 0.8f), new Vector2(0.3f, 0.4f), new Vector2(0, 0.1f),
            new Vector2(0.2f, 0.2f), new Vector2(0, 0.5f), new Vector2(0, 0.7f), new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), new Vector2(0.7f, 0.6f), new Vector2(0, 0.2f), new Vector2(0, 0.2f)
        };

        Material MaterialOf(int kind)
        {
            if (kind < materials.Length && materials[kind] != null) return materials[kind];
            if (kinds[kind] != null) return kinds[kind];
            bool built = GraphicsSettings.currentRenderPipeline == null;
            Shader lit = Shader.Find(built ? "Standard" : "Universal Render Pipeline/Lit");
            if (lit == null) lit = Shader.Find("HDRP/Lit");
            if (lit == null) { Debug.LogWarning("Shunt: the build has no lit shader for the generated body. Fill in Materials, or add the shader under Project Settings, Graphics, Always Included Shaders.", this); return null; }
            Material m = new Material(lit) { name = "Shunt " + (ShuntMaterial)kind, hideFlags = HideFlags.DontSave };
            Color colour = kind == 0 ? paint : looks[kind];
            m.color = colour;
            m.SetFloat("_Metallic", finish[kind].x);
            m.SetFloat(built ? "_Glossiness" : "_Smoothness", finish[kind].y);
            if (colour.a < 1)      // transparent, as the inspectors of the two shaders would set it
            {
                m.SetFloat("_Surface", 1);
                m.SetFloat("_Mode", 3);
                m.SetInt("_SrcBlend", (int)BlendMode.One);
                m.SetInt("_DstBlend", (int)BlendMode.OneMinusSrcAlpha);
                m.SetInt("_ZWrite", 0);
                m.SetOverrideTag("RenderType", "Transparent");
                m.EnableKeyword(built ? "_ALPHAPREMULTIPLY_ON" : "_SURFACE_TYPE_TRANSPARENT");
                m.renderQueue = (int)RenderQueue.Transparent;
            }
            made.Add(m);
            return kinds[kind] = m;
        }

        readonly List<Renderer> hidden = new List<Renderer>();

        GameObject Child(string title, Transform parent)
        {
            GameObject o = new GameObject(title) { hideFlags = HideFlags.DontSave };
            o.transform.SetParent(parent, false);
            made.Add(o);
            return o;
        }

        GameObject Show(string title, Transform parent, UnityEngine.Mesh mesh, Material[] with)
        {
            GameObject o = Child(title, parent);
            o.layer = gameObject.layer;
            made.Add(mesh);
            o.AddComponent<MeshFilter>().sharedMesh = mesh;
            o.AddComponent<MeshRenderer>().sharedMaterials = with;
            return o;
        }

        void Draw()
        {
            wheels = new Transform[state.wheels];
            mounts = new Transform[state.wheels];
            foreach (ShuntPart part in GetComponentsInChildren<ShuntPart>(true)) if (part.kind == ShuntPart.Kind.Wheel && part.wheel >= 0 && part.wheel < wheels.Length) wheels[part.wheel] = part.transform;
            List<MeshFilter> own = new List<MeshFilter>();
            foreach (MeshFilter f in GetComponentsInChildren<MeshFilter>())
            {
                ShuntPart part = f.GetComponentInParent<ShuntPart>();
                MeshRenderer r = f.GetComponent<MeshRenderer>();
                if (f.sharedMesh == null || r == null || !r.enabled || (part != null && part.kind != ShuntPart.Kind.Body)) continue;
                if (f.sharedMesh.isReadable) own.Add(f);
                else Debug.LogWarning($"Shunt: '{f.name}' does not bend, because its mesh cannot be read. Tick Read/Write in the import settings of the model.", f);
            }
            if (own.Count > 0) foreach (MeshFilter f in own) DrawOwn(f);
            else DrawGenerated();
            for (int i = 0; i < wheels.Length; ++i) if (wheels[i] == null) DrawWheel(i);
            DrawBelts();
        }

        static string NameOf(byte* p) => ShuntWorld.Text(p);

        // The parts of a generated mesh, those with the same material together. Their corners are turned round for Unity.
        static void Split(Native.Mesh from, Func<string, bool> wanted, List<int> kindsOut, out int[] index, out int[] first)
        {
            List<int> all = new List<int>(), starts = new List<int> { 0 };
            for (int kind = 0; kind < 16; ++kind)
            {
                for (int p = 0; p < from.partCount; ++p)
                {
                    Native.MeshPart* part = from.parts + p;
                    if (part->material != kind || !wanted(NameOf(part->name))) continue;
                    for (int i = part->firstIndex; i < part->firstIndex + part->indexCount; i += 3) { all.Add(from.indices[i]); all.Add(from.indices[i + 2]); all.Add(from.indices[i + 1]); }
                }
                if (all.Count == starts[starts.Count - 1]) continue;
                starts.Add(all.Count);
                kindsOut.Add(kind);
            }
            index = all.ToArray();
            first = starts.ToArray();
        }

        static void Read(Native.Mesh from, out Vector3[] at, out Vector3[] normal, out Vector2[] uv)
        {
            at = new Vector3[from.vertexCount]; normal = new Vector3[from.vertexCount]; uv = new Vector2[from.vertexCount];
            for (int i = 0; i < from.vertexCount; ++i)
            {
                at[i] = ShuntAxes.Vector(from.positions + 3 * i);
                normal[i] = ShuntAxes.Vector(from.normals + 3 * i);
                uv[i] = new Vector2(from.uvs[2 * i], from.uvs[2 * i + 1]);
            }
        }

        Material[] MaterialsOf(List<int> all) { Material[] m = new Material[all.Count]; for (int i = 0; i < m.Length; ++i) m[i] = MaterialOf(all[i]); return m; }

        static UnityEngine.Mesh Make(string title, Vector3[] at, Vector3[] normal, Vector2[] uv, int[] index, int[] first)
        {
            UnityEngine.Mesh mesh = new UnityEngine.Mesh { name = title, hideFlags = HideFlags.DontSave, indexFormat = at.Length > 65535 ? IndexFormat.UInt32 : IndexFormat.UInt16 };
            mesh.SetVertices(at);
            mesh.SetNormals(normal);
            mesh.SetUVs(0, uv);
            mesh.subMeshCount = first.Length - 1;
            for (int i = 0; i + 1 < first.Length; ++i) mesh.SetTriangles(index, first[i], first[i + 1] - first[i], i);
            return mesh;
        }

        IntPtr Fit(Vector3[] at, int[] index, int[] panels)
        {
            fixed (Vector3* p = at) fixed (int* i = index) fixed (int* n = panels)
                return Native.sh_fit_mesh(world.Core, type, Native.UnityAxes, (float*)p, at.Length, i, index.Length / 3, n);
        }

        void DrawGenerated()
        {
            Native.Mesh from;
            Native.sh_vehicle_type_body_mesh(type, &from);
            List<int> with = new List<int>();
            Skin s = new Skin();
            Read(from, out s.at, out s.normal, out Vector2[] uv);
            Split(from, _ => true, with, out s.index, out s.first);
            int[] panels = new int[s.at.Length];
            for (int p = 0; p < from.partCount; ++p) for (int v = 0; v < from.parts[p].vertexCount; ++v) panels[from.parts[p].firstVertex + v] = from.parts[p].panel;
            s.mesh = Make("Shunt Body", s.at, s.normal, uv, s.index, s.first);
            s.mesh.MarkDynamic();
            s.fit = Fit(s.at, s.index, panels);
            Bend(s);
            Show("Shunt Body", transform, s.mesh, MaterialsOf(with));
            skins.Add(s);
        }

        // Bends a copy of an own mesh; the original is hidden for as long.
        void DrawOwn(MeshFilter f)
        {
            UnityEngine.Mesh from = f.sharedMesh;
            ShuntPart part = f.GetComponentInParent<ShuntPart>();
            Matrix4x4 to = transform.worldToLocalMatrix * f.transform.localToWorldMatrix, turn = to.inverse.transpose;
            bool mirrored = to.determinant < 0;
            Skin s = new Skin { at = from.vertices, normal = from.normals, tangent = from.tangents };
            if (s.normal.Length == 0) s.normal = new Vector3[s.at.Length];
            for (int i = 0; i < s.at.Length; ++i) { s.at[i] = to.MultiplyPoint3x4(s.at[i]); s.normal[i] = turn.MultiplyVector(s.normal[i]).normalized; }
            for (int i = 0; i < s.tangent.Length; ++i) { Vector4 t = s.tangent[i]; Vector3 along = to.MultiplyVector(t).normalized; s.tangent[i] = new Vector4(along.x, along.y, along.z, mirrored ? -t.w : t.w); }
            List<int> all = new List<int>();
            List<int> starts = new List<int> { 0 };
            for (int i = 0; i < from.subMeshCount; ++i) { if (from.GetTopology(i) == MeshTopology.Triangles) all.AddRange(from.GetTriangles(i)); starts.Add(all.Count); }
            s.index = all.ToArray();
            s.first = starts.ToArray();
            if (mirrored) for (int i = 0; i < s.index.Length; i += 3) (s.index[i + 1], s.index[i + 2]) = (s.index[i + 2], s.index[i + 1]);
            int[] panels = null;
            if (part != null) { panels = new int[s.at.Length]; for (int i = 0; i < panels.Length; ++i) panels[i] = (int)part.panel; }
            s.mesh = Instantiate(from);
            s.mesh.name = "Shunt " + from.name;
            s.mesh.hideFlags = HideFlags.DontSave;
            s.mesh.bindposes = null;
            s.mesh.MarkDynamic();
            s.fit = Fit(s.at, s.index, panels);
            Bend(s);
            for (int i = 0; i + 1 < s.first.Length; ++i) s.mesh.SetTriangles(s.index, s.first[i], s.first[i + 1] - s.first[i], i);
            MeshRenderer r = f.GetComponent<MeshRenderer>();
            Show("Shunt " + f.name, transform, s.mesh, r.sharedMaterials);
            r.enabled = false;
            hidden.Add(r);
            skins.Add(s);
        }

        // Asks the core for the present shape. When the metal has torn, the triangles across the tear come back with three equal corners.
        void Bend(Skin s)
        {
            bool tornNow;
            fixed (Vector3* p = s.at) fixed (Vector3* n = s.normal) fixed (int* i = s.index) tornNow = Native.sh_vehicle_deform(world.Core, id, s.fit, -1, (float*)p, (float*)n, i) == 1;
            s.mesh.SetVertices(s.at);
            s.mesh.SetNormals(s.normal);
            if (s.tangent != null && s.tangent.Length > 0)      // stays along the texture, in the bent surface
            {
                for (int i = 0; i < s.tangent.Length; ++i) { Vector4 t = s.tangent[i]; Vector3 along = Vector3.ProjectOnPlane(t, s.normal[i]).normalized; s.tangent[i] = new Vector4(along.x, along.y, along.z, t.w); }
                s.mesh.SetTangents(s.tangent);
            }
            if (tornNow) for (int i = 0; i + 1 < s.first.Length; ++i) s.mesh.SetTriangles(s.index, s.first[i], s.first[i + 1] - s.first[i], i, false);
            s.mesh.RecalculateBounds();
        }

        // Tire and rim turn with the wheel; the fork or arm of a motorcycle only follows what the wheel turns on.
        void DrawWheel(int wheel)
        {
            Native.Mesh from;
            Native.sh_vehicle_type_wheel_mesh(type, wheel, &from);
            Native.VehicleInfo info;
            Native.sh_vehicle_type_info(type, &info);
            Read(from, out Vector3[] at, out Vector3[] normal, out Vector2[] uv);
            foreach (bool mount in new[] { false, true })
            {
                List<int> with = new List<int>();
                Split(from, part => (part == "fork" || part == "arm") == mount, with, out int[] index, out int[] first);
                if (with.Count == 0) continue;
                GameObject turns = Child((mount ? "Shunt Fork " : "Shunt Wheel ") + wheel, transform);
                GameObject shown = Show("Mesh", turns.transform, Make("Shunt Wheel", at, normal, uv, index, first), MaterialsOf(with));
                if (!mount && info.wheelPosition[3 * wheel + 1] < 0) shown.transform.localRotation = Quaternion.Euler(0, 0, 180);      // its outside faces left: turned round on the right
                (mount ? mounts : wheels)[wheel] = turns.transform;
            }
        }

        void DrawBelts()
        {
            Native.Mesh from;
            Native.sh_vehicle_type_shoe_mesh(type, &from);
            if (from.indexCount == 0) return;
            Material[] looks = null;
            foreach (ShuntPart part in GetComponentsInChildren<ShuntPart>())
                if (part.kind == ShuntPart.Kind.Shoe && part.TryGetComponent(out MeshFilter own) && part.TryGetComponent(out MeshRenderer r) && own.sharedMesh != null)
                {
                    shoe = own.sharedMesh;
                    looks = r.sharedMaterials;
                    r.enabled = false;
                    hidden.Add(r);
                }
            if (shoe == null)
            {
                Read(from, out Vector3[] at, out Vector3[] normal, out Vector2[] uv);
                List<int> with = new List<int>();
                Split(from, _ => true, with, out int[] index, out int[] first);
                shoe = Make("Shunt Shoe", at, normal, uv, index, first);
                made.Add(shoe);
                looks = MaterialsOf(with);
            }
            for (int i = 0; i < looks.Length; ++i)
                if (looks[i] != null && !looks[i].enableInstancing) { looks[i] = new Material(looks[i]) { enableInstancing = true }; made.Add(looks[i]); }
            shoeLooks = new RenderParams[Mathf.Min(looks.Length, shoe.subMeshCount)];
            for (int i = 0; i < shoeLooks.Length; ++i) shoeLooks[i] = new RenderParams(looks[i]) { layer = gameObject.layer, shadowCastingMode = ShadowCastingMode.On, receiveShadows = true };
            for (int side = 0; side < 2; ++side) belts[side] = new Matrix4x4[Native.sh_vehicle_get_shoes(world.Core, id, side, -1, null, 0)];
        }

        void LayBelts()
        {
            const int most = 128;
            Native.Shoe* at = stackalloc Native.Shoe[most];
            Matrix4x4 vehicle = transform.localToWorldMatrix;
            for (int side = 0; side < 2; ++side)
            {
                shoes[side] = Native.sh_vehicle_get_shoes(world.Core, id, side, -1, at, Mathf.Min(most, belts[side].Length));      // none once it has come off
                for (int i = 0; i < shoes[side]; ++i) belts[side][i] = vehicle * Matrix4x4.TRS(ShuntAxes.Vector(at[i].position), ShuntAxes.Rotation(at[i].rotation), Vector3.one);
            }
        }

        void LateUpdate()
        {
            if (shoe == null) return;
            for (int side = 0; side < 2; ++side) for (int i = 0; shoes[side] > 0 && i < shoeLooks.Length; ++i) Graphics.RenderMeshInstanced(shoeLooks[i], shoe, i, belts[side], shoes[side]);
        }

#if UNITY_EDITOR
        // In the scene view the car can be seen where it will stand, without anything being added to the scene.
        static readonly Dictionary<string, UnityEngine.Mesh> previews = new Dictionary<string, UnityEngine.Mesh>();
        void OnDrawGizmos()
        {
            if (Application.isPlaying || GetComponentInChildren<MeshFilter>() != null) return;
            TextAsset file = vehicleFile != null ? vehicleFile : Resources.Load<TextAsset>("Shunt/" + builtInVehicle);
            if (file == null) return;
            if (!previews.TryGetValue(file.text, out UnityEngine.Mesh mesh) || mesh == null) previews[file.text] = mesh = Preview(file.text);
            if (mesh == null) return;
            Gizmos.color = paint;
            Gizmos.DrawMesh(mesh, transform.position, transform.rotation);
        }

        static UnityEngine.Mesh Preview(string json)
        {
            IntPtr core = Native.sh_world_create(null);
            byte[] text = System.Text.Encoding.UTF8.GetBytes(json);
            byte* problems = stackalloc byte[4096];
            problems[0] = 0;
            IntPtr type;
            fixed (byte* p = text) type = Native.sh_vehicle_type_create(core, p, (UIntPtr)text.Length, problems, (UIntPtr)4096);
            UnityEngine.Mesh mesh = null;
            if (type != IntPtr.Zero)
            {
                Native.Mesh from;
                Native.sh_vehicle_type_body_mesh(type, &from);
                Read(from, out Vector3[] at, out Vector3[] normal, out Vector2[] uv);
                Split(from, _ => true, new List<int>(), out int[] index, out int[] _);
                mesh = Make("Shunt Preview", at, normal, uv, index, new[] { 0, index.Length });
                Native.sh_vehicle_type_destroy(core, type);
            }
            else Debug.LogError("Shunt: a vehicle file cannot be used:\n" + ShuntWorld.Text(problems));
            Native.sh_world_destroy(core);
            return mesh;
        }
#endif
    }
}

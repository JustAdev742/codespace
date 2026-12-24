using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.SceneManagement;
using Debug = UnityEngine.Debug;

namespace Shunt
{
    /// <summary>
    /// The physics world behind a game: it copies the static colliders into the core, steps all vehicles once per frame, and passes pushes between
    /// vehicles and Unity's rigid bodies both ways. The first ShuntVehicle makes one if there is none. It runs in Update after other scripts,
    /// so set controls in Update and move cameras in LateUpdate.
    /// </summary>
    [DefaultExecutionOrder(1000)]
    [AddComponentMenu("Shunt/Shunt World")]
    public sealed unsafe class ShuntWorld : MonoBehaviour
    {
        [Tooltip("Physics steps per second.")] [Range(100, 2000)] public int stepRate = 400;
        [Tooltip("Threads that help with many vehicles. -1 chooses by the processor.")] public int helperThreads = -1;
        [Tooltip("Colliders on these layers are ground, or bodies that vehicles push.")] public LayerMask collideWith = ~0;
        [Tooltip("What ground without a ShuntSurface is made of.")] public GroundSurface defaultSurface = GroundSurface.Asphalt;
        [Tooltip("Soft ground that keeps its ruts [square metres]. The oldest are forgotten when there are more.")] public int rutArea = 4096;
        [Tooltip("What the layers of terrains are made of.")] public ShuntTerrainLayer[] terrainLayers = new ShuntTerrainLayer[0];
        [Tooltip("Vehicles further than this from the main camera are simulated in less detail [m].")] public float standardDistance = 60;
        [Tooltip("And those further than this in still less [m].")] public float trafficDistance = 150;

        static ShuntWorld instance;

        /// <summary>The world. Made when there is none.</summary>
        public static ShuntWorld Instance
        {
            get
            {
                if (instance == null) instance = Find();
                if (instance == null) instance = new GameObject("Shunt World").AddComponent<ShuntWorld>();
                instance.Begin();
                return instance;
            }
        }

#if UNITY_2022_2_OR_NEWER
        static ShuntWorld Find() => FindFirstObjectByType<ShuntWorld>();
        static Collider[] AllColliders() => FindObjectsByType<Collider>(FindObjectsSortMode.None);
#else
        static ShuntWorld Find() => FindObjectOfType<ShuntWorld>();
        static Collider[] AllColliders() => FindObjectsOfType<Collider>();
#endif

        /// <summary>What the physics cost in the last frame [ms].</summary>
        public double StepMilliseconds { get; private set; }

        internal IntPtr Core { get; private set; }

        sealed class Patch { public int mesh = -1, heightfield = -1; }                       // ground in the core
        sealed class Moving
        {
            public Collider collider; public Rigidbody body; public CharacterController walker;
            public int id; public Vector3 middle; public Quaternion turn; public bool pushed, seen;
            public Vector3 push, twist;                                                      // given since the last physics tick
            public Vector3 lastPosition, velocity, spin; public Quaternion lastRotation; public bool followed;   // of a body that a script moves
        }

        IntPtr threads;
        Patch level;                                                                         // the colliders that were there from the start, as one mesh
        readonly List<Collider> inLevel = new List<Collider>();
        readonly Dictionary<Collider, Patch> patches = new Dictionary<Collider, Patch>();    // terrains, and what came later
        readonly List<Collider> gone = new List<Collider>();
        readonly List<Moving> bodies = new List<Moving>();
        readonly List<ShuntVehicle> vehicles = new List<ShuntVehicle>(), stepped = new List<ShuntVehicle>();
        readonly Dictionary<string, IntPtr> types = new Dictionary<string, IntPtr>();
        readonly System.Diagnostics.Stopwatch watch = new System.Diagnostics.Stopwatch();
        Collider[] near = new Collider[128];
        float lastTick = -1, nextSearch;
        bool grounded;

        // ---- life -----------------------------------------------------------------------------------------------------------

        void Awake()
        {
            if (instance != null && instance != this) { Debug.LogWarning("Shunt: there is more than one ShuntWorld, this one is switched off", this); enabled = false; return; }
            instance = this;
            Begin();
        }

        void Begin()
        {
            if (Core != IntPtr.Zero) return;
            if (Native.sh_abi_version() != Native.AbiVersion) Debug.LogError("Shunt: the native library and the scripts are not of the same version. Restart the editor after an update.");
            Native.WorldDesc desc = default;
            int helpers = helperThreads >= 0 ? helperThreads : Mathf.Clamp(SystemInfo.processorCount / 2 - 1, 0, 7);
            threads = Native.sh_threads_create(helpers);
            Native.Jobs jobs = default;
            Native.sh_threads_jobs(threads, &jobs);
            desc.run = jobs.run; desc.runUser = jobs.user;
            desc.stepHz = stepRate;
            desc.maxVehicles = 256;
            desc.rutArea = rutArea;
            Core = Native.sh_world_create(&desc);
            float* g = stackalloc float[3];
            ShuntAxes.Vector(Physics.gravity, g);
            Native.sh_world_set_gravity(Core, g[0], g[1], g[2]);
            SceneManager.sceneLoaded += SceneLoaded;
        }

        void OnDestroy()
        {
            if (Core == IntPtr.Zero) return;
            SceneManager.sceneLoaded -= SceneLoaded;
            foreach (ShuntVehicle v in vehicles.ToArray()) v.Leave();
            foreach (IntPtr type in types.Values) Native.sh_vehicle_type_destroy(Core, type);
            Native.sh_world_destroy(Core);
            Native.sh_threads_destroy(threads);
            Core = threads = IntPtr.Zero;
            types.Clear();
            if (instance == this) instance = null;
        }

        /// <summary>Vehicles made from the same file share one design. Zero, with the reasons, if the file cannot be used.</summary>
        internal IntPtr TypeOf(string json, out string errors)
        {
            errors = "";
            if (types.TryGetValue(json, out IntPtr type)) return type;
            byte[] text = System.Text.Encoding.UTF8.GetBytes(json);
            byte* problems = stackalloc byte[4096];
            problems[0] = 0;
            fixed (byte* p = text) type = Native.sh_vehicle_type_create(Core, p, (UIntPtr)text.Length, problems, (UIntPtr)4096);
            errors = Text(problems);
            if (type != IntPtr.Zero) types[json] = type;
            return type;
        }

        internal static string Text(byte* p) { int n = 0; while (p[n] != 0) ++n; return System.Text.Encoding.UTF8.GetString(p, n); }

        internal void Add(ShuntVehicle v) => vehicles.Add(v);
        internal void Remove(ShuntVehicle v) => vehicles.Remove(v);

        // ---- a frame ---------------------------------------------------------------------------------------------------------

        void Update() => Step(Time.deltaTime);

        /// <summary>Advances all vehicles. Update does this; call it yourself only with this component switched off.</summary>
        public void Step(float seconds)
        {
            Begin();
            if (!grounded) BuildGround();
            if (Time.time >= nextSearch || Time.time < nextSearch - 1) { FindBodies(); CheckGround(); nextSearch = Time.time + 0.1f; }
            watch.Restart();
            Camera eye = Camera.main;
            foreach (ShuntVehicle v in vehicles)
            {
                float far = eye != null ? Vector3.Distance(eye.transform.position, v.transform.position) : 0;
                v.BeforeStep(far > trafficDistance ? 2 : far > standardDistance ? 1 : 0);
            }
            SendBodies();
            ulong before = Native.sh_world_steps(Core);
            Native.sh_world_step(Core, seconds);
            if (Native.sh_world_get_ruts(Core, before, null, null, 1) > 0) ++RutVersion;
            TakePushes();
            StepMilliseconds = watch.Elapsed.TotalMilliseconds;
            stepped.Clear();
            stepped.AddRange(vehicles);      // a script may take a vehicle away when it hears about its crash
            foreach (ShuntVehicle v in stepped) if (vehicles.Contains(v)) v.AfterStep();
        }

        public void SetWind(Vector3 wind) { float* v = stackalloc float[3]; ShuntAxes.Vector(wind, v); Native.sh_world_set_air(Core, v[0], v[1], v[2], 1.204f, 20); }

        /// <summary>Everything about all vehicles, to go back to with RestoreState while the same vehicles exist: for replays and rollback.</summary>
        public byte[] SaveState() { byte[] state = new byte[(int)Native.sh_world_snapshot_size(Core)]; fixed (byte* p = state) Native.sh_world_save(Core, p); return state; }
        public bool RestoreState(byte[] state) { ++RutVersion; fixed (byte* p = state) return Native.sh_world_restore(Core, p, (UIntPtr)state.Length) == 1; }

        // ---- what the ground is made of, and what wheels leave in it --------------------------------------------------------------

        /// <summary>The values of a kind of ground, to change some of them and hand them back to SetSurface.</summary>
        public ShuntSurfaceValues GetSurface(GroundSurface surface) { Begin(); ShuntSurfaceValues v; Native.sh_world_get_surface(Core, (int)surface, (Native.Surface*)&v); return v; }
        public void SetSurface(GroundSurface surface, ShuntSurfaceValues values) { Begin(); if (Native.sh_world_set_surface(Core, (int)surface, (Native.Surface*)&values) != 1) Debug.LogError($"Shunt: these values for {surface} cannot be used"); }

        public const int RutCellsPerMetre = 16;
        /// <summary>Changes whenever ruts change.</summary>
        public int RutVersion { get; private set; }
        /// <summary>How far the ground lies below where it was made [m], under or over this point. Heaps are below zero.</summary>
        public float RutDepth(Vector3 at) { double* p = stackalloc double[3]; ShuntAxes.Point(at, p); return Native.sh_world_rut_depth(Core, p[0], p[1]); }
        public void ClearRuts() { ++RutVersion; Native.sh_world_clear_ruts(Core); }

        /// <summary>
        /// The same for a rectangle of cells, to draw them or to put them in a texture. Cell (i, k) reaches from i / 16 to (i + 1) / 16 metres along
        /// the world's x axis and likewise along z; x and z name the first, and depths gets the row along x first.
        /// </summary>
        public void ReadRuts(int x, int z, int countX, int countZ, float[] depths)
        {
            if (countX < 1 || countZ < 1 || depths.Length < countX * countZ) throw new ArgumentException("depths needs countX * countZ values");
            if (rutCells.Length < countX * countZ) rutCells = new float[countX * countZ];
            fixed (float* p = rutCells) Native.sh_world_read_ruts(Core, z, -x - countX, countZ, countX, p);      // the core's x is our z, its y our -x
            for (int k = 0; k < countZ; ++k) for (int i = 0; i < countX; ++i) depths[k * countX + i] = rutCells[(countX - 1 - i) * countZ + k];
        }
        float[] rutCells = new float[0];

        // ---- Unity's rigid bodies ----------------------------------------------------------------------------------------------

#if UNITY_6000_0_OR_NEWER
        static Vector3 VelocityOf(Rigidbody b) => b.linearVelocity;
#else
        static Vector3 VelocityOf(Rigidbody b) => b.velocity;
#endif

        // Rigid bodies move at physics ticks, vehicles at every frame. A body is taken to where it is by now, and pushes that Unity has not used
        // yet are counted as if it had.
        void SendBodies()
        {
            float sinceTick = Time.time - Time.fixedTime;
            bool ticked = Time.fixedTime != lastTick;
            lastTick = Time.fixedTime;
            double* p = stackalloc double[3];
            float* q = stackalloc float[4], v = stackalloc float[3], o = stackalloc float[3];
            foreach (Moving m in bodies)
            {
                if (m.collider == null) continue;
                if (ticked) m.push = m.twist = Vector3.zero;
                Vector3 position, velocity, spin; Quaternion rotation;
                float since = m.body != null ? sinceTick : 0;
                if (m.body != null)
                {
                    position = m.body.position; rotation = m.body.rotation;
                    velocity = m.pushed ? VelocityOf(m.body) + m.push / m.body.mass : m.velocity;
                    spin = m.pushed ? m.body.angularVelocity + Turned(m.body, m.twist) : m.spin;
                    velocity += Vector3.Cross(spin, position + rotation * m.middle - m.body.worldCenterOfMass);
                }
                else { position = m.collider.transform.position; rotation = m.collider.transform.rotation; velocity = m.walker != null ? m.walker.velocity : Vector3.zero; spin = Vector3.zero; }
                ShuntAxes.Point(position + rotation * m.middle + velocity * since, p);
                ShuntAxes.Rotation(rotation * m.turn, q);
                ShuntAxes.Vector(velocity, v);
                ShuntAxes.Spin(spin, o);
                Native.sh_world_set_body(Core, m.id, p, q, v, o);
            }
        }

        static Vector3 Turned(Rigidbody b, Vector3 twist)      // the turning that an angular impulse gives
        {
            Quaternion axes = b.rotation * b.inertiaTensorRotation;
            Vector3 l = Quaternion.Inverse(axes) * twist, i = b.inertiaTensor;
            return axes * new Vector3(i.x > 0 ? l.x / i.x : 0, i.y > 0 ? l.y / i.y : 0, i.z > 0 ? l.z / i.z : 0);
        }

        void TakePushes()
        {
            float* j = stackalloc float[3], l = stackalloc float[3];
            foreach (Moving m in bodies)
            {
                Native.sh_world_take_body_impulse(Core, m.id, j, l);
                if (m.body == null || !m.pushed) continue;
                Vector3 push = ShuntAxes.Vector(j);
                if (push == Vector3.zero) continue;
                Vector3 twist = ShuntAxes.Spin(l) + Vector3.Cross(m.body.position + m.body.rotation * m.middle - m.body.worldCenterOfMass, push);
                m.body.AddForce(push, ForceMode.Impulse);
                m.body.AddTorque(twist, ForceMode.Impulse);
                m.push += push;
                m.twist += twist;
            }
        }

        // How fast the bodies move that scripts and animations move.
        void FixedUpdate()
        {
            foreach (Moving m in bodies)
            {
                if (m.body == null || m.pushed) continue;
                Vector3 now = m.body.worldCenterOfMass; Quaternion turned = m.body.rotation;
                m.velocity = m.spin = Vector3.zero;
                if (m.followed && (now - m.lastPosition).magnitude < 150 * Time.fixedDeltaTime)      // else it was put somewhere else
                {
                    m.velocity = (now - m.lastPosition) / Time.fixedDeltaTime;
                    (turned * Quaternion.Inverse(m.lastRotation)).ToAngleAxis(out float angle, out Vector3 axis);
                    if (angle > 180) angle -= 360;
                    if (Mathf.Abs(angle) > 1e-3f) m.spin = axis * (angle * Mathf.Deg2Rad / Time.fixedDeltaTime);
                }
                m.lastPosition = now; m.lastRotation = turned; m.followed = true;
            }
        }

        // Looks for bodies near the vehicles ten times a second. A box, a ball or a cylinder stands in for each.
        void FindBodies()
        {
            foreach (Moving m in bodies) m.seen = false;
            foreach (ShuntVehicle v in vehicles)
            {
                int count = Physics.OverlapSphereNonAlloc(v.transform.position, 15, near, collideWith, QueryTriggerInteraction.Ignore);
                if (count == near.Length) near = new Collider[2 * count];
                for (int i = 0; i < count; ++i)
                {
                    Collider c = near[i];
                    CharacterController walker = c as CharacterController;
                    if ((c.attachedRigidbody == null && walker == null) || c.GetComponentInParent<ShuntVehicle>() != null) continue;
                    Moving known = bodies.Find(b => b.collider == c);
                    if (known != null) { known.seen = true; continue; }
                    Moving m = new Moving { collider = c, body = c.attachedRigidbody, walker = walker, turn = Quaternion.identity, seen = true };
                    if (!Describe(m)) continue;
                    bodies.Add(m);
                    foreach (ShuntVehicle other in vehicles) other.LeaveToCore(c);
                }
            }
            for (int i = bodies.Count - 1; i >= 0; --i)
                if (!bodies[i].seen || bodies[i].collider == null) { Native.sh_world_remove_body(Core, bodies[i].id); bodies.RemoveAt(i); }
        }

        bool Describe(Moving m)
        {
            Transform at = m.collider.transform;
            Vector3 scale = Abs(at.lossyScale), centre, half;
            Native.BodyDesc desc = default;      // its cylinder stands along the core's z, which is Unity's y
            switch (m.collider)
            {
                case BoxCollider box: centre = box.center; half = Vector3.Scale(box.size, scale) / 2; break;
                case SphereCollider ball: desc.shape = 1; centre = ball.center; half = Vector3.one * (ball.radius * Mathf.Max(scale.x, scale.y, scale.z)); break;
                case CapsuleCollider pill:
                    desc.shape = 2; centre = pill.center;
                    int along = pill.direction;
                    float r = pill.radius * Mathf.Max(scale[(along + 1) % 3], scale[(along + 2) % 3]);
                    half = new Vector3(r, Mathf.Max(pill.height * scale[along] / 2, r), r);
                    m.turn = along == 0 ? Quaternion.Euler(0, 0, 90) : along == 2 ? Quaternion.Euler(90, 0, 0) : Quaternion.identity;
                    break;
                case CharacterController walker: desc.shape = 2; centre = walker.center; half = new Vector3(walker.radius * scale.x, walker.height * scale.y / 2, walker.radius * scale.x); break;
                case MeshCollider mesh when mesh.sharedMesh != null: centre = mesh.sharedMesh.bounds.center; half = Vector3.Scale(mesh.sharedMesh.bounds.extents, scale); break;
                default: return false;
            }
            Vector3 middle = at.TransformPoint(centre);
            if (m.body != null) { Quaternion back = Quaternion.Inverse(m.body.rotation); m.middle = back * (middle - m.body.position); m.turn = back * at.rotation * m.turn; }
            else m.middle = Quaternion.Inverse(at.rotation) * (middle - at.position);
            m.pushed = m.body != null && !m.body.isKinematic;
            desc.half[0] = desc.shape == 0 ? half.z : half.x; desc.half[1] = half.x; desc.half[2] = half.y;
            desc.mass = m.pushed ? m.body.mass : 0;
            desc.friction = m.collider.sharedMaterial != null ? m.collider.sharedMaterial.dynamicFriction : 0;      // of bodywork that rubs on it; 0 goes by the surface
            desc.surface = SurfaceOf(m.collider);
            m.id = Native.sh_world_add_body(Core, &desc);
            return m.id >= 0;
        }

        static Vector3 Abs(Vector3 v) => new Vector3(Mathf.Abs(v.x), Mathf.Abs(v.y), Mathf.Abs(v.z));

        // ---- ground ----------------------------------------------------------------------------------------------------------------

        sealed class Triangles
        {
            public readonly List<float> at = new List<float>();
            public readonly List<int> index = new List<int>();
            public readonly List<byte> surface = new List<byte>();
            public Vector3 origin;

            public int Point(Vector3 p)
            {
                if (at.Count == 0) origin = p;
                float* v = stackalloc float[3];
                ShuntAxes.Vector(p - origin, v);
                at.Add(v[0]); at.Add(v[1]); at.Add(v[2]);
                return at.Count / 3 - 1;
            }
            // Corners in Unity's order. The core's axes are the other-handed ones, where the same front needs the other order.
            public void Add(int a, int b, int c, int kind) { index.Add(a); index.Add(c); index.Add(b); surface.Add((byte)kind); }
            public void Outward(Vector3 a, Vector3 b, Vector3 c, Vector3 away, int kind)      // whichever way round they are
            {
                bool turn = Vector3.Dot(Vector3.Cross(b - a, c - a), away) < 0;
                Add(Point(a), Point(turn ? c : b), Point(turn ? b : c), kind);
            }
        }

        int SurfaceOf(Component c) { ShuntSurface s = c.GetComponentInParent<ShuntSurface>(); return (int)(s != null ? s.surface : defaultSurface); }

        bool IsGround(Collider c) => c != null && c.enabled && !c.isTrigger && c.attachedRigidbody == null && !(c is CharacterController) && !(c is WheelCollider)
                                     && (collideWith.value >> c.gameObject.layer & 1) != 0 && c.GetComponentInParent<ShuntVehicle>() == null;

        void SceneLoaded(Scene scene, LoadSceneMode mode)
        {
            if (!grounded) return;
            foreach (GameObject root in scene.GetRootGameObjects()) AddGround(root);
        }

        void BuildGround()
        {
            grounded = true;
            Forget(level);
            level = null;
            inLevel.Clear();
            Triangles t = new Triangles();
            foreach (Collider c in AllColliders())
            {
                if (!IsGround(c) || patches.ContainsKey(c)) continue;
                if (c is TerrainCollider terrain) { patches[c] = Terrain(terrain); continue; }
                Collect(c, t);
                inLevel.Add(c);
            }
            level = Send(t);
        }

        /// <summary>Tells the vehicles about static colliders that came while the game runs: those of this object and all below it. What is there at the
        /// start, and what comes with a scene, is known already.</summary>
        public void AddGround(GameObject root)
        {
            Begin();
            if (!grounded) return;
            foreach (Collider c in root.GetComponentsInChildren<Collider>())
            {
                if (!IsGround(c) || patches.ContainsKey(c) || inLevel.Contains(c)) continue;
                if (c is TerrainCollider terrain) { patches[c] = Terrain(terrain); continue; }
                Triangles t = new Triangles();
                Collect(c, t);
                patches[c] = Send(t);
            }
        }

        /// <summary>Takes ground away again. Colliders that are destroyed or switched off are noticed without this; call it for one that has moved, and AddGround after it.</summary>
        public void RemoveGround(GameObject root) { foreach (Collider c in root.GetComponentsInChildren<Collider>(true)) Drop(c); }

        void Drop(Collider c)
        {
            if (patches.TryGetValue(c, out Patch patch)) { Forget(patch); patches.Remove(c); }
            else if (inLevel.Contains(c)) grounded = false;      // made again without it before the next step
        }

        void CheckGround()
        {
            gone.Clear();
            foreach (Collider c in inLevel) if (c == null || !c.enabled || !c.gameObject.activeInHierarchy) { grounded = false; break; }
            foreach (Collider c in patches.Keys) if (c == null || !c.enabled || !c.gameObject.activeInHierarchy) gone.Add(c);
            foreach (Collider c in gone) Drop(c);
            if (!grounded) BuildGround();
        }

        Patch Send(Triangles t)
        {
            Patch patch = new Patch();
            if (t.surface.Count == 0) return patch;
            double* origin = stackalloc double[3];
            ShuntAxes.Point(t.origin, origin);
            fixed (float* at = t.at.ToArray()) fixed (int* index = t.index.ToArray()) fixed (byte* surface = t.surface.ToArray())
                patch.mesh = Native.sh_world_add_mesh(Core, origin, at, t.at.Count / 3, index, t.surface.Count, surface, 0);
            return patch;
        }

        void Forget(Patch patch)
        {
            if (patch == null) return;
            if (patch.mesh >= 0) Native.sh_world_remove_mesh(Core, patch.mesh);
            if (patch.heightfield >= 0) Native.sh_world_remove_heightfield(Core, patch.heightfield);
        }

        // The heights of a terrain as a heightfield, which soft ground needs to keep its ruts. Unity's samples run along x, then z, the core's along its x (z) first.
        Patch Terrain(TerrainCollider c)
        {
            Patch patch = new Patch();
            TerrainData data = c.terrainData;
            if (data == null) return patch;
            int n = data.heightmapResolution, kinds = data.alphamapLayers;
            float[,] heights = data.GetHeights(0, 0, n, n);      // [z, x], 0..1
            Vector3 step = data.heightmapScale;
            bool square = Mathf.Abs(step.x - step.z) < 1e-3f * step.x;
            int[] layers = new int[kinds];
            for (int k = 0; k < kinds; ++k)
            {
                layers[k] = SurfaceOf(c);
                foreach (ShuntTerrainLayer l in terrainLayers) if (l.layer != null && l.layer == data.terrainLayers[k]) layers[k] = (int)l.surface;
            }
            float[,,] mix = kinds > 1 ? data.GetAlphamaps(0, 0, data.alphamapWidth, data.alphamapHeight) : null;
            int Kind(int x, int z)
            {
                if (kinds < 2) return kinds == 1 ? layers[0] : SurfaceOf(c);
                int u = x * data.alphamapWidth / (n - 1), w = z * data.alphamapHeight / (n - 1), most = 0;
                for (int k = 1; k < kinds; ++k) if (mix[w, u, k] > mix[w, u, most]) most = k;
                return layers[most];
            }
            Vector3 corner = c.transform.position;
            if (!square)      // the core's cells are square
            {
                Triangles t = new Triangles();
                for (int z = 0; z < n; ++z) for (int x = 0; x < n; ++x) t.Point(corner + new Vector3(x * step.x, heights[z, x] * data.size.y, z * step.z));
                for (int z = 0; z + 1 < n; ++z) for (int x = 0; x + 1 < n; ++x)
                {
                    int a = z * n + x, kind = Kind(x, z);
                    t.Add(a, a + n, a + 1, kind);
                    t.Add(a + 1, a + n, a + n + 1, kind);
                }
                return Send(t);
            }
            float[] h = new float[n * n];
            byte[] surfaces = new byte[(n - 1) * (n - 1)];
            for (int z = 0; z < n; ++z) for (int x = 0; x < n; ++x)      // the core's y is Unity's -x, so the last column comes first
            {
                h[(n - 1 - x) * n + z] = heights[z, x] * data.size.y;
                if (x > 0 && z + 1 < n) surfaces[(n - 1 - x) * (n - 1) + z] = (byte)Kind(x - 1, z);
            }
            double* origin = stackalloc double[3];
            ShuntAxes.Point(corner + new Vector3((n - 1) * step.x, 0, 0), origin);
            fixed (float* p = h) fixed (byte* s = surfaces) patch.heightfield = Native.sh_world_add_heightfield(Core, origin, n, n, step.x, p, s, SurfaceOf(c));
            return patch;
        }

        void Collect(Collider c, Triangles t)
        {
            int kind = SurfaceOf(c);
            Transform at = c.transform;
            switch (c)
            {
                case MeshCollider m when m.sharedMesh != null:
                {
                    UnityEngine.Mesh mesh = m.sharedMesh;
                    if (!mesh.isReadable) { Debug.LogWarning($"Shunt: vehicles fall through '{c.name}', because its mesh '{mesh.name}' cannot be read. Tick Read/Write in the import settings of the model.", c); return; }
                    Vector3[] p = mesh.vertices;
                    int[] f = mesh.triangles;
                    if (p.Length == 0) return;
                    bool mirrored = at.localToWorldMatrix.determinant < 0;
                    int first = t.at.Count / 3;
                    foreach (Vector3 v in p) t.Point(at.TransformPoint(v));
                    for (int i = 0; i + 2 < f.Length; i += 3) t.Add(first + f[i], first + f[mirrored ? i + 2 : i + 1], first + f[mirrored ? i + 1 : i + 2], kind);
                    return;
                }
                case BoxCollider box:
                {
                    Vector3 h = box.size / 2, middle = at.TransformPoint(box.center);
                    for (int axis = 0; axis < 3; ++axis) for (int side = -1; side <= 1; side += 2)
                    {
                        Vector3 o = box.center, u = Vector3.zero, v = Vector3.zero;
                        o[axis] += side * h[axis]; u[(axis + 1) % 3] = h[(axis + 1) % 3]; v[(axis + 2) % 3] = h[(axis + 2) % 3];
                        Vector3 p = at.TransformPoint(o - u - v), q = at.TransformPoint(o + u - v), r = at.TransformPoint(o + u + v), s = at.TransformPoint(o - u + v), away = (p + r) / 2 - middle;
                        t.Outward(p, q, r, away, kind);
                        t.Outward(p, r, s, away, kind);
                    }
                    return;
                }
                case SphereCollider ball: Round(t, at.TransformPoint(ball.center), Quaternion.identity, ball.radius * Largest(at.lossyScale), 0, kind); return;
                case CapsuleCollider pill:
                {
                    Vector3 scale = Abs(at.lossyScale);
                    int along = pill.direction;
                    float r = pill.radius * Mathf.Max(scale[(along + 1) % 3], scale[(along + 2) % 3]);
                    Quaternion turn = along == 0 ? Quaternion.Euler(0, 0, 90) : along == 2 ? Quaternion.Euler(90, 0, 0) : Quaternion.identity;
                    Round(t, at.TransformPoint(pill.center), at.rotation * turn, r, Mathf.Max(pill.height * scale[along] / 2 - r, 0), kind);
                    return;
                }
            }
        }

        static float Largest(Vector3 v) { v = Abs(v); return Mathf.Max(v.x, v.y, v.z); }

        static void Round(Triangles t, Vector3 middle, Quaternion turn, float r, float straight, int kind)      // a ball, or a capsule along y
        {
            Vector3 On(int i, int k)
            {
                bool upper = i <= 4;
                float a = Mathf.PI * (upper ? i : i - 1) / 8, b = 2 * Mathf.PI * k / 16;
                return middle + turn * new Vector3(r * Mathf.Sin(a) * Mathf.Cos(b), r * Mathf.Cos(a) + (upper ? straight : -straight), r * Mathf.Sin(a) * Mathf.Sin(b));
            }
            for (int i = 0; i < 9; ++i)
            {
                if (i == 4 && straight <= 0) continue;
                for (int k = 0; k < 16; ++k)
                {
                    Vector3 a = On(i, k), b = On(i, k + 1), c = On(i + 1, k + 1), d = On(i + 1, k), away = (a + c) / 2 - middle;
                    if (i > 0) t.Outward(a, b, c, away, kind);
                    if (i < 8) t.Outward(a, c, d, away, kind);
                }
            }
        }
    }
}

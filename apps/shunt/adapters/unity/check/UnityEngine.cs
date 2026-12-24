// Stand-ins for the parts of Unity that the package uses, so that it can run without Unity: a scene of objects, colliders and rigid bodies in free flight,
// and Unity's order of events. The maths follows Unity's documentation. That the real engine has these classes with these signatures is what
// Reference.csproj proves.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;

namespace UnityEngine
{
    [AttributeUsage(AttributeTargets.All)] public class TooltipAttribute : Attribute { public TooltipAttribute(string s) { } }
    [AttributeUsage(AttributeTargets.All)] public class HeaderAttribute : Attribute { public HeaderAttribute(string s) { } }
    [AttributeUsage(AttributeTargets.All)] public class RangeAttribute : Attribute { public RangeAttribute(float a, float b) { } }
    public class AddComponentMenu : Attribute { public AddComponentMenu(string s) { } }
    public class DisallowMultipleComponent : Attribute { }
    public class DefaultExecutionOrder : Attribute { public int order; public DefaultExecutionOrder(int o) { order = o; } }

    public struct Vector2 { public float x, y; public Vector2(float x, float y) { this.x = x; this.y = y; } }
    public struct Vector4 { public float x, y, z, w; public Vector4(float x, float y, float z, float w) { this.x = x; this.y = y; this.z = z; this.w = w; } public static implicit operator Vector3(Vector4 v) => new Vector3(v.x, v.y, v.z); }
    public struct Vector3
    {
        public float x, y, z;
        public Vector3(float x, float y, float z) { this.x = x; this.y = y; this.z = z; }
        public float this[int i] { get => i == 0 ? x : i == 1 ? y : z; set { if (i == 0) x = value; else if (i == 1) y = value; else z = value; } }
        public static Vector3 zero => default; public static Vector3 one => new Vector3(1, 1, 1); public static Vector3 forward => new Vector3(0, 0, 1); public static Vector3 up => new Vector3(0, 1, 0);
        public static Vector3 operator +(Vector3 a, Vector3 b) => new Vector3(a.x + b.x, a.y + b.y, a.z + b.z);
        public static Vector3 operator -(Vector3 a, Vector3 b) => new Vector3(a.x - b.x, a.y - b.y, a.z - b.z);
        public static Vector3 operator -(Vector3 a) => new Vector3(-a.x, -a.y, -a.z);
        public static Vector3 operator *(Vector3 a, float s) => new Vector3(a.x * s, a.y * s, a.z * s);
        public static Vector3 operator *(float s, Vector3 a) => a * s;
        public static Vector3 operator /(Vector3 a, float s) => a * (1 / s);
        public static bool operator ==(Vector3 a, Vector3 b) => (a - b).magnitude < 1e-5f;
        public static bool operator !=(Vector3 a, Vector3 b) => !(a == b);
        public float magnitude => MathF.Sqrt(Dot(this, this));
        public Vector3 normalized => magnitude > 1e-5f ? this / magnitude : zero;
        public static float Dot(Vector3 a, Vector3 b) => a.x * b.x + a.y * b.y + a.z * b.z;
        public static Vector3 Cross(Vector3 a, Vector3 b) => new Vector3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
        public static Vector3 Scale(Vector3 a, Vector3 b) => new Vector3(a.x * b.x, a.y * b.y, a.z * b.z);
        public static float Distance(Vector3 a, Vector3 b) => (a - b).magnitude;
        public static Vector3 ProjectOnPlane(Vector3 v, Vector3 n) => v - n * (Dot(v, n) / Dot(n, n));
        public static Vector3 Slerp(Vector3 a, Vector3 b, float t) => a + (b - a) * t;
        public override string ToString() => $"({x:0.###}, {y:0.###}, {z:0.###})";
    }
    public struct Quaternion
    {
        public float x, y, z, w;
        public Quaternion(float x, float y, float z, float w) { this.x = x; this.y = y; this.z = z; this.w = w; }
        public static Quaternion identity => new Quaternion(0, 0, 0, 1);
        public static Quaternion operator *(Quaternion a, Quaternion b) => new Quaternion(a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, a.w * b.y + a.y * b.w + a.z * b.x - a.x * b.z, a.w * b.z + a.z * b.w + a.x * b.y - a.y * b.x, a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z);
        public static Vector3 operator *(Quaternion q, Vector3 v) { Vector3 u = new Vector3(q.x, q.y, q.z), t = 2 * Vector3.Cross(u, v); return v + q.w * t + Vector3.Cross(u, t); }
        public static Quaternion Inverse(Quaternion q) => new Quaternion(-q.x, -q.y, -q.z, q.w);
        public static Quaternion AngleAxis(float degrees, Vector3 axis) { float a = degrees * Mathf.Deg2Rad / 2; Vector3 v = axis.normalized * MathF.Sin(a); return new Quaternion(v.x, v.y, v.z, MathF.Cos(a)); }
        public static Quaternion Euler(float x, float y, float z) => AngleAxis(y, Vector3.up) * AngleAxis(x, new Vector3(1, 0, 0)) * AngleAxis(z, Vector3.forward);      // z, then x, then y
        public void ToAngleAxis(out float angle, out Vector3 axis) { float s = MathF.Sqrt(x * x + y * y + z * z); angle = 2 * MathF.Atan2(s, w) * 180 / MathF.PI; axis = s > 1e-6f ? new Vector3(x, y, z) / s : new Vector3(1, 0, 0); }
    }
    public struct Matrix4x4
    {
        public Vector3 a, b, c, o;      // columns
        public static Matrix4x4 TRS(Vector3 p, Quaternion q, Vector3 s) => new Matrix4x4 { a = q * new Vector3(s.x, 0, 0), b = q * new Vector3(0, s.y, 0), c = q * new Vector3(0, 0, s.z), o = p };
        public Vector3 MultiplyVector(Vector3 v) => a * v.x + b * v.y + c * v.z;
        public Vector3 MultiplyPoint3x4(Vector3 v) => MultiplyVector(v) + o;
        public static Matrix4x4 operator *(Matrix4x4 m, Matrix4x4 n) => new Matrix4x4 { a = m.MultiplyVector(n.a), b = m.MultiplyVector(n.b), c = m.MultiplyVector(n.c), o = m.MultiplyPoint3x4(n.o) };
        public float determinant => Vector3.Dot(a, Vector3.Cross(b, c));
        public Matrix4x4 transpose => new Matrix4x4 { a = new Vector3(a.x, b.x, c.x), b = new Vector3(a.y, b.y, c.y), c = new Vector3(a.z, b.z, c.z) };
        public Matrix4x4 inverse { get { float d = 1 / determinant; Matrix4x4 m = new Matrix4x4 { a = Vector3.Cross(b, c) * d, b = Vector3.Cross(c, a) * d, c = Vector3.Cross(a, b) * d }.transpose; m.o = -m.MultiplyVector(o); return m; } }
    }
    public struct Color { public float r, g, b, a; public Color(float r, float g, float b, float a = 1) { this.r = r; this.g = g; this.b = b; this.a = a; } }
    public struct Bounds { public Vector3 center, extents; public Vector3 size => extents * 2; }
    public static class Mathf
    {
        public const float PI = MathF.PI, Deg2Rad = PI / 180;
        public static float Abs(float v) => MathF.Abs(v); public static float Max(float a, float b) => MathF.Max(a, b); public static float Max(params float[] v) => v.Max(); public static int Max(int a, int b) => Math.Max(a, b); public static int Min(int a, int b) => Math.Min(a, b); public static float Min(float a, float b) => MathF.Min(a, b); public static int FloorToInt(float v) => (int)MathF.Floor(v); public static int CeilToInt(float v) => (int)MathF.Ceiling(v); public static float Sin(float v) => MathF.Sin(v); public static float Cos(float v) => MathF.Cos(v); public static float Exp(float v) => MathF.Exp(v);
        public static int Clamp(int v, int a, int b) => Math.Clamp(v, a, b);
    }

    [Flags] public enum HideFlags { None = 0, DontSave = 52 }
    public enum QueryTriggerInteraction { UseGlobal, Ignore, Collide }
    public enum ForceMode { Force = 0, Impulse = 1 }
    public enum MeshTopology { Triangles = 0, Quads = 2, Lines = 3 }
    public enum PrimitiveType { Sphere, Capsule, Cylinder, Cube, Plane, Quad }
    public struct LayerMask { public int value; public static implicit operator LayerMask(int v) => new LayerMask { value = v }; public static implicit operator int(LayerMask m) => m.value; }

    public class Object
    {
        internal bool dead; public string name = ""; public HideFlags hideFlags;
        public static bool operator ==(Object a, Object b) => (a is null || a.dead) ? (b is null || b.dead) : ReferenceEquals(a, b);
        public static bool operator !=(Object a, Object b) => !(a == b);
        public override bool Equals(object o) => ReferenceEquals(this, o);
        public override int GetHashCode() => System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(this);
        public static T Instantiate<T>(T from) where T : Object => (T)(Object)((Mesh)(Object)from).Copy();
        public static void Destroy(Object o) { if (o != null) Engine.doomed.Add(o); }
        public static T FindFirstObjectByType<T>() where T : Object => Engine.All<T>().FirstOrDefault();
        public static T[] FindObjectsByType<T>(FindObjectsSortMode mode) where T : Object => Engine.All<T>().ToArray();
    }
    public enum FindObjectsSortMode { None, InstanceID }

    // What Unity does each frame, and what the check looks at.
    public static class Engine
    {
        public static readonly List<GameObject> objects = new List<GameObject>();
        internal static readonly List<Object> doomed = new List<Object>();
        public static readonly List<string> log = new List<string>();
        public static readonly HashSet<(Collider, Collider)> ignored = new HashSet<(Collider, Collider)>();
        internal static IEnumerable<T> All<T>() where T : Object => objects.Where(o => !o.dead && o.activeInHierarchy).SelectMany(o => o.parts).OfType<T>().Where(c => !((Object)c).dead);
        static void Tell(MonoBehaviour b, string message) => b.GetType().GetMethod(message, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic, null, Type.EmptyTypes, null)?.Invoke(b, null);
        internal static void Wake(MonoBehaviour b) { b.awake = true; Tell(b, "Awake"); if (b.enabled) { b.on = true; Tell(b, "OnEnable"); } }
        internal static void Switch(MonoBehaviour b, bool to) { if (!b.awake) { if (to) Wake(b); return; } if (b.on == to) return; b.on = to; Tell(b, to ? "OnEnable" : "OnDisable"); }
        static void Everyone(string message) { foreach (MonoBehaviour b in All<MonoBehaviour>().OrderBy(b => b.GetType().GetCustomAttribute<DefaultExecutionOrder>()?.order ?? 0).ToArray()) if (b.enabled && !b.dead) Tell(b, message); }
        public static void Frame(float seconds = 1 / 60f)
        {
            Time.time += seconds; Time.deltaTime = seconds; Graphics.Instanced.Clear();
            while (Time.fixedTime + Time.fixedDeltaTime <= Time.time + 1e-6f)
            {
                Time.fixedTime += Time.fixedDeltaTime;
                Everyone("FixedUpdate");
                foreach (Rigidbody r in All<Rigidbody>().ToArray()) r.Tick(Time.fixedDeltaTime);
            }
            Everyone("Update");
            Everyone("LateUpdate");
            Sweep();
        }
        public static void Run(float seconds, float frame = 1 / 60f) { for (int i = (int)MathF.Round(seconds / frame); i > 0; --i) Frame(frame); }
        public static void Sweep() { foreach (Object o in doomed.ToArray()) Kill(o); doomed.Clear(); }
        static void Kill(Object o)
        {
            if (o.dead) return;
            if (o is GameObject g) { foreach (Transform t in g.transform.children.ToArray()) Kill(t.gameObject); foreach (Component c in g.parts.ToArray()) Kill(c); g.transform.parent?.children.Remove(g.transform); objects.Remove(g); }
            if (o is MonoBehaviour b && b.awake) { Switch(b, false); Tell(b, "OnDestroy"); }
            if (o is Component p) p.gameObject.parts.Remove(p);
            o.dead = true;
        }
        public static void Clear() { foreach (GameObject g in objects.ToArray()) Kill(g); objects.Clear(); ignored.Clear(); }
    }

    public class GameObject : Object
    {
        internal readonly List<Component> parts = new List<Component>(); public readonly Transform transform; public int layer; public string tag = "Untagged"; bool active = true;
        public GameObject(string name = "GameObject", params Type[] with) { this.name = name; transform = new Transform(); transform.Join(this); Engine.objects.Add(this); foreach (Type t in with) typeof(GameObject).GetMethod("AddComponent").MakeGenericMethod(t).Invoke(this, null); }
        public bool activeInHierarchy => active && (transform.parent is null || transform.parent.gameObject.activeInHierarchy);
        public void SetActive(bool to) { active = to; foreach (MonoBehaviour b in GetComponentsInChildren<MonoBehaviour>(true)) Engine.Switch(b, activeInHierarchy && b.enabled); }
        public T AddComponent<T>() where T : Component { T c = (T)Activator.CreateInstance(typeof(T)); c.Join(this); if (c is MonoBehaviour b && activeInHierarchy) Engine.Wake(b); return c; }
        public T GetComponent<T>() where T : class => parts.OfType<T>().FirstOrDefault();
        public T GetComponentInParent<T>() where T : class { for (Transform t = transform; !(t is null); t = t.parent) if (t.gameObject.GetComponent<T>() is T c) return c; return null; }
        public T[] GetComponentsInChildren<T>(bool inactive = false) where T : class { List<T> all = new List<T>(); Walk(transform, all, inactive); return all.ToArray(); }
        static void Walk<T>(Transform t, List<T> all, bool inactive) where T : class { if (!inactive && !t.gameObject.activeInHierarchy) return; all.AddRange(t.gameObject.parts.OfType<T>()); foreach (Transform c in t.children) Walk(c, all, inactive); }
        public static GameObject CreatePrimitive(PrimitiveType kind) { GameObject o = new GameObject(kind.ToString()); if (kind != PrimitiveType.Cube) throw new NotImplementedException(); o.AddComponent<BoxCollider>(); o.AddComponent<MeshFilter>().sharedMesh = Mesh.Box(Vector3.one, 1); o.AddComponent<MeshRenderer>(); return o; }
    }
    public class Component : Object
    {
        public GameObject gameObject { get; private set; }
        internal void Join(GameObject g) { gameObject = g; name = g.name; g.parts.Add(this); }
        public Transform transform => gameObject.transform; public string tag { get => gameObject.tag; set => gameObject.tag = value; }
        public T GetComponent<T>() where T : class => gameObject.GetComponent<T>();
        public bool TryGetComponent<T>(out T found) where T : class { found = GetComponent<T>(); return found != null; }
        public T GetComponentInParent<T>() where T : class => gameObject.GetComponentInParent<T>();
        public T GetComponentInChildren<T>() where T : class => gameObject.GetComponentsInChildren<T>().FirstOrDefault();
        public T[] GetComponentsInChildren<T>(bool inactive = false) where T : class => gameObject.GetComponentsInChildren<T>(inactive);
    }
    public class Behaviour : Component { bool want = true; public bool enabled { get => want; set { want = value; if (this is MonoBehaviour b) Engine.Switch(b, value && gameObject.activeInHierarchy); } } }
    public class MonoBehaviour : Behaviour { internal bool awake, on; }

    public class Transform : Component
    {
        internal readonly List<Transform> children = new List<Transform>();
        public Transform parent { get; private set; }
        public Vector3 localPosition, localScale = Vector3.one; public Quaternion localRotation = Quaternion.identity;
        public void SetParent(Transform to, bool stay = true) { Vector3 p = position; Quaternion q = rotation; parent?.children.Remove(this); parent = to; to?.children.Add(this); if (stay) { position = p; rotation = q; } }
        public Matrix4x4 localToWorldMatrix { get { Matrix4x4 m = Matrix4x4.TRS(localPosition, localRotation, localScale); return parent is null ? m : parent.localToWorldMatrix * m; } }
        public Matrix4x4 worldToLocalMatrix => localToWorldMatrix.inverse;
        public Vector3 position { get => parent is null ? localPosition : parent.localToWorldMatrix.MultiplyPoint3x4(localPosition); set => localPosition = parent is null ? value : parent.worldToLocalMatrix.MultiplyPoint3x4(value); }
        public Quaternion rotation { get => parent is null ? localRotation : parent.rotation * localRotation; set => localRotation = parent is null ? value : Quaternion.Inverse(parent.rotation) * value; }
        public Vector3 lossyScale => parent is null ? localScale : Vector3.Scale(parent.lossyScale, localScale);
        public Vector3 forward => rotation * Vector3.forward; public Vector3 up => rotation * Vector3.up;
        public Vector3 TransformPoint(Vector3 p) => localToWorldMatrix.MultiplyPoint3x4(p);
        public Vector3 InverseTransformPoint(Vector3 p) => worldToLocalMatrix.MultiplyPoint3x4(p);
        public void SetPositionAndRotation(Vector3 p, Quaternion q) { position = p; rotation = q; }
        public void LookAt(Vector3 at) { Vector3 f = (at - position).normalized, r = Vector3.Cross(Vector3.up, f).normalized, u = Vector3.Cross(f, r); float w = MathF.Sqrt(MathF.Max(0, 1 + r.x + u.y + f.z)) / 2; rotation = w > 1e-3f ? new Quaternion((u.z - f.y) / (4 * w), (f.x - r.z) / (4 * w), (r.y - u.x) / (4 * w), w) : new Quaternion(0, 1, 0, 0); }
    }

    public class Mesh : Object
    {
        public Vector3[] vertices = new Vector3[0], normals = new Vector3[0]; public Vector2[] uv = new Vector2[0]; public Vector4[] tangents = new Vector4[0]; public Rendering.IndexFormat indexFormat; public Matrix4x4[] bindposes; public bool isReadable = true;
        int[][] parts = { new int[0] };
        public int subMeshCount { get => parts.Length; set => Array.Resize(ref parts, value); }
        public int[] triangles { get => parts.SelectMany(p => p).ToArray(); set => parts = new[] { value }; }
        public int[] GetTriangles(int part) => (int[])parts[part].Clone();
        public MeshTopology GetTopology(int part) => MeshTopology.Triangles;
        public void SetVertices(Vector3[] v) => vertices = (Vector3[])v.Clone();
        public void SetNormals(Vector3[] v) => normals = Same(v);
        public void SetTangents(Vector4[] v) => tangents = Same(v);
        public Vector2[] uv2 = new Vector2[0]; public void SetUVs(int channel, Vector2[] v) { if (channel == 0) uv = Same(v); else uv2 = Same(v); }
        T[] Same<T>(T[] v) => v.Length == vertices.Length ? (T[])v.Clone() : throw new ArgumentException("not one per vertex");
        public void SetTriangles(int[] all, int start, int count, int part, bool bounds = true, int first = 0) { int[] p = all.AsSpan(start, count).ToArray(); if (count % 3 != 0 || p.Any(i => i < 0 || i >= vertices.Length) || (indexFormat == Rendering.IndexFormat.UInt16 && vertices.Length > 65536)) throw new ArgumentException("bad triangles"); parts[part] = p; if (bounds) RecalculateBounds(); }
        public void MarkDynamic() { }
        public Bounds bounds { get; private set; }
        public void RecalculateBounds() { Vector3 a = vertices.Length > 0 ? vertices[0] : default, b = a; foreach (Vector3 v in vertices) for (int k = 0; k < 3; ++k) { a[k] = MathF.Min(a[k], v[k]); b[k] = MathF.Max(b[k], v[k]); } bounds = new Bounds { center = (a + b) / 2, extents = (b - a) / 2 }; }
        internal Mesh Copy() => new Mesh { name = name, vertices = (Vector3[])vertices.Clone(), normals = (Vector3[])normals.Clone(), uv = (Vector2[])uv.Clone(), tangents = (Vector4[])tangents.Clone(), indexFormat = indexFormat, parts = parts.Select(p => (int[])p.Clone()).ToArray(), bounds = bounds };
        public static Mesh Box(Vector3 size, int cuts)      // six faces of cuts x cuts squares, clockwise from outside as Unity wants
        {
            List<Vector3> p = new List<Vector3>(), n = new List<Vector3>(); List<Vector4> t = new List<Vector4>(); List<int> f = new List<int>();
            for (int axis = 0; axis < 3; ++axis) for (int side = -1; side <= 1; side += 2)
            {
                Vector3 o = default, u = default, v = default; o[axis] = side; u[(axis + 1) % 3] = 1; v[(axis + 2) % 3] = 1;
                int first = p.Count;
                for (int j = 0; j <= cuts; ++j) for (int i = 0; i <= cuts; ++i) { p.Add(Vector3.Scale(o + u * (2f * i / cuts - 1) + v * (2f * j / cuts - 1), size / 2)); n.Add(o); t.Add(new Vector4(u.x, u.y, u.z, 1)); }
                for (int j = 0; j < cuts; ++j) for (int i = 0; i < cuts; ++i) { int a = first + j * (cuts + 1) + i, b = a + 1, c = a + cuts + 2, d = a + cuts + 1; f.AddRange(side > 0 ? new[] { a, b, c, a, c, d } : new[] { a, c, b, a, d, c }); }
            }
            Mesh m = new Mesh { name = "Box", vertices = p.ToArray(), normals = n.ToArray(), tangents = t.ToArray(), triangles = f.ToArray() }; m.RecalculateBounds(); return m;
        }
    }
    public class MeshFilter : Component { public Mesh sharedMesh; }
    public struct RenderParams { public RenderParams(Material m) { material = m; layer = 0; shadowCastingMode = default; receiveShadows = false; } public Material material { get; set; } public int layer { get; set; } public Rendering.ShadowCastingMode shadowCastingMode { get; set; } public bool receiveShadows { get; set; } }
    public static class Graphics      // remembers what one frame drew
    {
        public static readonly List<(Mesh mesh, int part, Matrix4x4[] at, int count)> Instanced = new List<(Mesh, int, Matrix4x4[], int)>();
        public static void RenderMeshInstanced<T>(in RenderParams p, Mesh mesh, int part, T[] data, int count = -1, int start = 0) where T : unmanaged
        {
            if (!p.material.enableInstancing) throw new InvalidOperationException("GPU Instancing is off");
            if (part >= mesh.subMeshCount || count > 511) throw new ArgumentException();
            Instanced.Add((mesh, part, (Matrix4x4[])(object)data.Clone(), count));
        }
    }
    public class Renderer : Component { public bool enabled = true; public Material[] sharedMaterials = { new Material(Shader.Find("Standard")) }; public Material material { get => sharedMaterials[0]; set => sharedMaterials[0] = value; } public Material sharedMaterial { get => sharedMaterials[0]; set => sharedMaterials[0] = value; } }
    public class MeshRenderer : Renderer { }
    public class Shader : Object { public static Shader Find(string name) => name == "Standard" ? new Shader { name = name } : null; }
    public class Material : Object { public Color color; public int renderQueue; public bool enableInstancing; public Material(Shader s) { if (s == null) throw new ArgumentNullException(); } public Material(Material m) { color = m.color; } public void SetFloat(string n, float v) { } public void SetInt(string n, int v) { } public void SetOverrideTag(string n, string v) { } public void EnableKeyword(string n) { } }

    public class Rigidbody : Component
    {
        public float mass = 1; public bool isKinematic; public Vector3 inertiaTensor = Vector3.one; public Quaternion inertiaTensorRotation = Quaternion.identity; public Vector3 linearVelocity, angularVelocity; Vector3 push, twist;
        public Vector3 position { get => transform.position; set => transform.position = value; } public Quaternion rotation => transform.rotation; public Vector3 worldCenterOfMass => transform.position;
        public void AddForce(Vector3 f, ForceMode m) { if (m != ForceMode.Impulse) throw new NotImplementedException(); push += f; }
        public void AddTorque(Vector3 f, ForceMode m) { if (m != ForceMode.Impulse) throw new NotImplementedException(); twist += f; }
        internal void Tick(float dt)      // no gravity and no contacts: only what the vehicles do to it
        {
            if (isKinematic) return;
            linearVelocity += push / mass; push = default;
            Vector3 l = Quaternion.Inverse(rotation) * twist; twist = default;
            angularVelocity += rotation * new Vector3(l.x / inertiaTensor.x, l.y / inertiaTensor.y, l.z / inertiaTensor.z);
            transform.position += linearVelocity * dt;
            if (angularVelocity.magnitude > 0) transform.rotation = Quaternion.AngleAxis(angularVelocity.magnitude * dt * 180 / MathF.PI, angularVelocity) * rotation;
        }
    }
    public class PhysicsMaterial : Object { public float dynamicFriction = 0.6f; }
    public class Collider : Component { public bool enabled = true, isTrigger; public PhysicsMaterial sharedMaterial; public Rigidbody attachedRigidbody => GetComponentInParent<Rigidbody>(); }
    public class BoxCollider : Collider { public Vector3 center, size = Vector3.one; }
    public class SphereCollider : Collider { public Vector3 center; public float radius = 0.5f; }
    public class CapsuleCollider : Collider { public Vector3 center; public float radius = 0.5f, height = 2; public int direction = 1; }
    public class MeshCollider : Collider { public Mesh sharedMesh; }
    public class CharacterController : Collider { public Vector3 center, velocity; public float radius = 0.5f, height = 2; }
    public class WheelCollider : Collider { }
    public class TerrainCollider : Collider { public TerrainData terrainData; }
    public class TerrainLayer : Object { }
    public class TerrainData : Object
    {
        public int heightmapResolution, alphamapLayers, alphamapWidth, alphamapHeight; public Vector3 size; public TerrainLayer[] terrainLayers = new TerrainLayer[0]; public float[,] heights; public float[,,] mix;
        public Vector3 heightmapScale => new Vector3(size.x / (heightmapResolution - 1), size.y, size.z / (heightmapResolution - 1));
        public float[,] GetHeights(int x, int z, int w, int h) => heights; public float[,,] GetAlphamaps(int x, int z, int w, int h) => mix;
    }
    public static class Physics
    {
        public static Vector3 gravity = new Vector3(0, -9.81f, 0);
        public static int OverlapSphereNonAlloc(Vector3 at, float radius, Collider[] into, int mask, QueryTriggerInteraction t) { int n = 0; foreach (Collider c in Engine.All<Collider>()) if (c.enabled && n < into.Length && (c.transform.position - at).magnitude < radius + 300) into[n++] = c; return n; }
        public static void IgnoreCollision(Collider a, Collider b) => Engine.ignored.Add((a, b));
    }
    public class Camera : Behaviour { public static Camera main => Engine.All<Camera>().FirstOrDefault(c => c.gameObject.tag == "MainCamera"); }
    public static class Time { public static float time, deltaTime, fixedTime, fixedDeltaTime = 0.02f; }
    public static class SystemInfo { public static int processorCount => Environment.ProcessorCount; }
    public class TextAsset : Object { public string text { get; } public TextAsset(string t) { text = t; } }
    public static class Resources { public static string folder; public static T Load<T>(string path) where T : Object { string file = System.IO.Path.Combine(folder, path + ".json"); return System.IO.File.Exists(file) ? (T)(Object)new TextAsset(System.IO.File.ReadAllText(file)) : null; } }
    public static class Debug { public static void Log(object o) => Engine.log.Add("log " + o); public static void LogWarning(object o, Object at = null) => Engine.log.Add("warning " + o); public static void LogError(object o, Object at = null) => Engine.log.Add("error " + o); }
    public static class Application { public static bool isPlaying = true; }
    public static class Gizmos { public static Color color; public static int drawn; public static void DrawMesh(Mesh m, Vector3 p, Quaternion q) => ++drawn; }
    public static class GUILayout { public static bool Button(string s) => false; }
}
namespace UnityEngine.Events
{
    public class UnityEvent<A> { Action<A> all; public void AddListener(Action<A> a) => all += a; public void Invoke(A a) => all?.Invoke(a); }
    public class UnityEvent<A, B> { Action<A, B> all; public void AddListener(Action<A, B> a) => all += a; public void Invoke(A a, B b) => all?.Invoke(a, b); }
}
namespace UnityEngine.Rendering
{
    public enum IndexFormat { UInt16, UInt32 }
    public enum ShadowCastingMode { Off, On }
    public enum BlendMode { One = 1, OneMinusSrcAlpha = 10 }
    public enum RenderQueue { Transparent = 3000 }
    public static class GraphicsSettings { public static object currentRenderPipeline => null; }
}
namespace UnityEngine.SceneManagement
{
    public enum LoadSceneMode { Single, Additive }
    public struct Scene { public GameObject[] roots; public GameObject[] GetRootGameObjects() => roots; }
    public static class SceneManager { public static event Action<Scene, LoadSceneMode> sceneLoaded; public static void Load(params GameObject[] roots) => sceneLoaded?.Invoke(new Scene { roots = roots }, LoadSceneMode.Additive); }
}
namespace UnityEngine.InputSystem
{
    public class ButtonControl { public bool isPressed; public bool wasPressedThisFrame => isPressed; public float ReadValue() => isPressed ? 1 : 0; }
    public class AxisControl { public float value; public float ReadValue() => value; }
    public class Stick { public AxisControl x = new AxisControl(); }
    public class Keyboard { public static Keyboard current; public ButtonControl aKey = new ButtonControl(), dKey = new ButtonControl(), wKey = new ButtonControl(), sKey = new ButtonControl(), rKey = new ButtonControl(), spaceKey = new ButtonControl(), leftArrowKey = new ButtonControl(), rightArrowKey = new ButtonControl(), upArrowKey = new ButtonControl(), downArrowKey = new ButtonControl(); }
    public class Gamepad { public static Gamepad current; public Stick leftStick = new Stick(); public AxisControl leftTrigger = new AxisControl(), rightTrigger = new AxisControl(); public ButtonControl buttonSouth = new ButtonControl(), buttonNorth = new ButtonControl(); }
}
namespace UnityEditor
{
    using UnityEngine;
    [AttributeUsage(AttributeTargets.Method)] public class MenuItem : Attribute { public MenuItem(string path, bool validate, int priority) { } }
    public class MenuCommand { public Object context; }
    public class CustomEditor : Attribute { public CustomEditor(Type t) { } }
    public enum MessageType { None }
    public class Editor : Object { public Object target; public virtual void OnInspectorGUI() { } public virtual bool RequiresConstantRepaint() => false; public void DrawDefaultInspector() { } }
    public static class GameObjectUtility { public static void SetParentAndAlign(GameObject a, GameObject b) { } }
    public static class Undo { public static void RegisterCreatedObjectUndo(Object o, string s) { } }
    public static class Selection { public static Object activeObject; }
    public static class EditorGUIUtility { public static string systemCopyBuffer; }
    public static class EditorGUILayout { public static void HelpBox(string s, MessageType t) { } }
}

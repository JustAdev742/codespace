using System;
using UnityEngine;

namespace Shunt
{
    /// <summary>
    /// A level patch of soft ground whose surface sinks where wheels have been: a mud pit, a beach, a snow field. Its origin is the middle of its
    /// top. It brings its collider and its mesh, sixteen squares per metre, and must not be turned. Leave an opening
    /// for it in the mesh of the ground around, or its ruts are hidden below that; colliders may go on underneath. The mesh's second UV set holds how deep the ground was pressed there [m], for materials that show wet ruts.
    /// </summary>
    [AddComponentMenu("Shunt/Shunt Soft Ground")]
    [DefaultExecutionOrder(1100)]
    public class ShuntSoftGround : MonoBehaviour
    {
        const int PieceCells = 64;

        public GroundSurface surface = GroundSurface.Mud;
        [Tooltip("Along x and z [m].")] public Vector2 size = new Vector2(20, 20);
        [Tooltip("Plain brown when it is empty. Textures repeat every metre.")] public Material material;

        sealed class Piece { public Mesh mesh; public int x, z, nx, nz; public Vector3[] at, normal; public Vector2[] deep; }

        Piece[] pieces;
        float[] cells = new float[0], now, drawn;      // as read; at the corners of the mesh, now and as it was drawn last
        int nx, nz, seen = -1;
        float dx, dz;

        void Awake()
        {
            size = new Vector2(Mathf.Max(size.x, 1), Mathf.Max(size.y, 1));
            nx = Mathf.CeilToInt(size.x * ShuntWorld.RutCellsPerMetre); nz = Mathf.CeilToInt(size.y * ShuntWorld.RutCellsPerMetre);
            dx = size.x / nx; dz = size.y / nz;
            now = new float[(nx + 1) * (nz + 1)]; drawn = new float[now.Length];

            BoxCollider box = gameObject.AddComponent<BoxCollider>();
            box.size = new Vector3(size.x, 1, size.y); box.center = new Vector3(0, -0.5f, 0);
            gameObject.AddComponent<ShuntSurface>().surface = surface;
            if (material == null)
            {
                GameObject like = GameObject.CreatePrimitive(PrimitiveType.Cube);      // has the default material of whichever render pipeline this is
                material = new Material(like.GetComponent<Renderer>().sharedMaterial) { color = new Color(0.2f, 0.13f, 0.08f) };
                Destroy(like);
            }
            int across = (nx + PieceCells - 1) / PieceCells, along = (nz + PieceCells - 1) / PieceCells;
            pieces = new Piece[across * along];
            for (int k = 0; k < pieces.Length; ++k) pieces[k] = Make(k % across * PieceCells, k / across * PieceCells);
        }

        Piece Make(int x, int z)
        {
            Piece p = new Piece { x = x, z = z, nx = Mathf.Min(PieceCells, nx - x), nz = Mathf.Min(PieceCells, nz - z), mesh = new Mesh { name = "Soft ground" } };
            int row = p.nx + 1, count = row * (p.nz + 1);
            p.at = new Vector3[count]; p.normal = new Vector3[count]; p.deep = new Vector2[count];
            Vector2[] uv = new Vector2[count];
            for (int i = 0; i < count; ++i) uv[i] = new Vector2((x + i % row) * dx, (z + i / row) * dz);
            int[] index = new int[6 * p.nx * p.nz];
            for (int j = 0, n = 0; j < p.nz; ++j) for (int i = 0; i < p.nx; ++i)
            {
                int a = j * row + i;
                index[n++] = a; index[n++] = a + row; index[n++] = a + row + 1;
                index[n++] = a; index[n++] = a + row + 1; index[n++] = a + 1;
            }
            p.mesh.MarkDynamic();
            Shape(p);
            p.mesh.SetUVs(0, uv);
            p.mesh.SetTriangles(index, 0, index.Length, 0);
            GameObject o = new GameObject("Soft ground");
            o.transform.SetParent(transform, false);
            o.AddComponent<MeshFilter>().sharedMesh = p.mesh;
            o.AddComponent<MeshRenderer>().sharedMaterial = material;
            return p;
        }

        float Deep(int x, int z) => now[Mathf.Clamp(z, 0, nz) * (nx + 1) + Mathf.Clamp(x, 0, nx)];

        void Shape(Piece p)
        {
            int row = p.nx + 1;
            for (int j = 0; j <= p.nz; ++j) for (int i = 0; i <= p.nx; ++i)
            {
                int x = p.x + i, z = p.z + j, k = j * row + i;
                float d = Deep(x, z);
                p.at[k] = new Vector3(x * dx - size.x / 2, -d, z * dz - size.y / 2);
                p.normal[k] = new Vector3((Deep(x + 1, z) - Deep(x - 1, z)) / (2 * dx), 1, (Deep(x, z + 1) - Deep(x, z - 1)) / (2 * dz)).normalized;
                p.deep[k] = new Vector2(d, 0);
            }
            p.mesh.SetVertices(p.at);
            p.mesh.SetNormals(p.normal);
            p.mesh.SetUVs(1, p.deep);
            p.mesh.RecalculateBounds();
        }

        void LateUpdate()
        {
            ShuntWorld world = ShuntWorld.Instance;
            if (world.RutVersion == seen) return;
            seen = world.RutVersion;

            // The corners of the mesh lie anywhere between the cells of the ground: read one more cell all round, and blend.
            const float per = ShuntWorld.RutCellsPerMetre;
            Vector3 corner = transform.position - new Vector3(size.x / 2, 0, size.y / 2);
            int x0 = Mathf.FloorToInt(corner.x * per - 0.5f), z0 = Mathf.FloorToInt(corner.z * per - 0.5f), wide = nx + 3, high = nz + 3;
            if (cells.Length < wide * high) cells = new float[wide * high];
            world.ReadRuts(x0, z0, wide, high, cells);
            for (int j = 1; j < nz; ++j) for (int i = 1; i < nx; ++i)      // the rim stays level, to meet the ground around
            {
                float u = (corner.x + i * dx) * per - 0.5f - x0, v = (corner.z + j * dz) * per - 0.5f - z0;
                int a = Mathf.Clamp((int)u, 0, wide - 2), b = Mathf.Clamp((int)v, 0, high - 2), k = b * wide + a;
                u -= a; v -= b;
                now[j * (nx + 1) + i] = (cells[k] * (1 - u) + cells[k + 1] * u) * (1 - v) + (cells[k + wide] * (1 - u) + cells[k + wide + 1] * u) * v;
            }
            foreach (Piece p in pieces) if (Changed(p)) Shape(p);
            Array.Copy(now, drawn, now.Length);
        }

        bool Changed(Piece p)      // with one corner more all round, because normals look at their neighbours
        {
            int x0 = Mathf.Max(p.x - 1, 0), count = Mathf.Min(p.x + p.nx + 1, nx) - x0 + 1;
            for (int z = Mathf.Max(p.z - 1, 0); z <= Mathf.Min(p.z + p.nz + 1, nz); ++z)
                if (!now.AsSpan(z * (nx + 1) + x0, count).SequenceEqual(drawn.AsSpan(z * (nx + 1) + x0, count))) return true;
            return false;
        }
    }
}

# External assets

Every file under `public/assets/` that was not made in this repository is listed here with its
source, author and licence. Only CC0 / public-domain assets are allowed (docs/CONVENTIONS.md).

## Textures (`public/assets/textures/`)

All from [Poly Haven](https://polyhaven.com) — every Poly Haven asset is released under
**CC0 1.0 Universal** (public domain dedication, https://polyhaven.com/license). Downloaded at
1k (1024 × 1024) from the URLs below on 2026-12-16 and re-encoded with ImageMagick to save space
(`-strip`; diffuse maps JPEG quality 88, OpenGL normal maps quality 85 with 4:4:4 chroma so the
normal channels are not subsampled). Pixel content and size are otherwise unchanged. Total on
disk: 9.2 MB for 20 files (the originals were 19.4 MB).

| File prefix | Used for | Real size | Author(s) | Source |
|---|---|---|---|---|
| `leafy_grass` | terrain layer 0, grass (parks, lawns, irrigated land) | 2 m | Charlotte Baglioni | https://polyhaven.com/a/leafy_grass |
| `aerial_grass_rock` | terrain layer 1, dry grass (hills, chaparral) | 15 m | Rob Tuytel | https://polyhaven.com/a/aerial_grass_rock |
| `dry_ground_rocks` | terrain layer 2, dirt | 4 m | Rob Tuytel | https://polyhaven.com/a/dry_ground_rocks |
| `rock_ground_02` | terrain layer 3, rocky ground on steep slopes and peaks | 3 m | Rob Tuytel | https://polyhaven.com/a/rock_ground_02 |
| `rock_face_03` | terrain layer 4, cliffs (triplanar) | 2.7 m | Dario Barresi, Rico Cilliers | https://polyhaven.com/a/rock_face_03 |
| `coast_sand_01` | terrain layer 5, sand (beaches, seabed) | 15 m | Rob Tuytel | https://polyhaven.com/a/coast_sand_01 |
| `brown_mud_02` | terrain layer 6, mud (wetlands, lake beds) | 1.3 m | Rob Tuytel | https://polyhaven.com/a/brown_mud_02 |
| `dirty_concrete` | terrain layer 7, urban ground (lots, yards, paved areas) | 3 m | Rob Tuytel | https://polyhaven.com/a/dirty_concrete |
| `asphalt_02` | road carriageways, runways | 3 m | Rob Tuytel | https://polyhaven.com/a/asphalt_02 |
| `concrete_pavement` | sidewalks, curbs, aprons | 1.8 m | Charlotte Baglioni | https://polyhaven.com/a/concrete_pavement |

Each prefix has two files: `<prefix>_diff_1k.jpg` (albedo, sRGB) and `<prefix>_nor_gl_1k.jpg`
(tangent-space normal map, OpenGL convention: +Y up). Direct download URLs follow the pattern
`https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/<prefix>/<prefix>_diff_1k.jpg` (and
`_nor_gl_1k.jpg`), as listed by `https://api.polyhaven.com/files/<prefix>`.

Everything else the world draws (water normals, lane markings, rail, structures, sky) is
procedural.

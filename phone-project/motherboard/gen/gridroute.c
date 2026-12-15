/* gridroute.c - a negotiated-congestion grid router for the Strata One main board.
 *
 * Why it exists. Freerouting 2.1.0 changes layer only where a hole would be clear on every copper layer (its drill
 * pages take out the items of all layers, whatever span the via has), so on this board, with parts on both sides,
 * it cannot bring a signal out of a ball grid with a blind via: after two passes it left half the connections
 * open. Any-layer HDI joins any two layers with stacked microvias wherever those layers are clear. This router
 * searches with exactly that rule.
 *
 * Method. A square grid on the four signal layers (F.Cu, In2.Cu, In7.Cu, B.Cu; the six plane layers are not
 * routed). A track moves in eight directions on one layer; a via joins any two signal layers at a grid point.
 * One A* search per connection, from the part of the net already joined to the nearest pad not yet joined.
 * Between nets, negotiated congestion (PathFinder; McMurchie and Ebeling, FPGA 1995): nets may overlap at first,
 * every round each net in conflict is taken up and routed again at a cost that grows with the other nets
 * crowding a grid point now (present, its factor growing each round up to a cap) and in earlier rounds (history),
 * until no two nets conflict, the time runs out, or 40 rounds pass without a new fewest-conflicts count. What
 * still conflicts then is taken out net by net and tried once more with conflicts forbidden; what cannot be
 * placed then is reported open. Nothing is ever written that breaks a rule this program knows.
 * Delay-critical nets. A net given a criticality c (0 to 0.99) pays c x (length) + (1 - c) x (length + history) x
 * (1 + present factor x sharing) for each step: the timing-driven cost of VPR (Betz, Rose and Marquardt,
 * "Architecture and CAD for Deep-Submicron FPGAs", 1999), with the length of a step standing for its delay. Such a
 * net feels crowding (1 - c) times as much as the others do, so they make way and it keeps near its shortest
 * path; with c = 0 the cost is the one above, unchanged. Critical nets are routed first, and when conflicts are
 * taken out at the end the net taken is the one with the most conflicts weighted by (1 - c). The NAND byte lanes
 * get c from route.py, so that a lane's members stay near their straight length and the serpentines tune.py adds
 * have only the ball map's differences left to make up.
 *
 * Rules, checked exactly rather than by cell: a grid point is closed to a track centre if copper of another net is
 * nearer than half the track width plus the clearance (distance to the pad outline, a polygon that contains the
 * pad, or a circle); a step between two grid points is checked as a segment against fixed copper; a via needs
 * via-pad clearance on every signal layer it spans and hole-to-hole spacing from every other hole; copper keeps
 * its distance from the board edge. Between routed nets, grid points are enough: on a square grid with steps to
 * the eight neighbours, no grid point lies nearer the inside of a step than the distances used here allow
 * unless it is also too near one of the step's ends (checked for 2, 3, 3.5, 4, 4.5 and 5 grid units).
 * Not modelled: impedance, length and skew (beyond the criticality above), differential pairs, return paths,
 * current density.
 *
 * Input, one item per line, lengths in nm from the outline's top-left corner, y down, layers 0-3 as above:
 *   GRID pitch nx ny
 *   RULES clearance edge_clearance via_radius hole_radius hole_clearance hole_to_hole
 *   OUTLINE n x0 y0 ...
 *   NET code width routable name          (code: the board's net code)
 *   PAD id code layer n x0 y0 ...          a pad, as a polygon containing it; also copper in the way of others
 *   PADC id code layer x y r              a round pad
 *   CIRC code layer x y r                 other fixed copper (the pad of a planned via to a plane)
 *   HOLE x y r                            a planned via's drill
 *   KEEP layer what n x0 y0 ...          a keep-out area on one layer: what = 1 no tracks, 2 no vias, 3 neither
 *   SEGC code layer x0 y0 x1 y1 half     a track already on the board (fixed copper)
 *   GROUP pad group                      pads (and round pads) of one net already joined by copper: reaching one
 *                                        reaches all, so the net is complete when its groups are joined
 *   CRIT code c                          the net's criticality, 0 (the default) to 0.99
 * Options: --seconds S (negotiation time; a safety net: negotiation normally ends by the stall rule, and STAT
 *   stopped_by_time_limit says when it did not), --outer-vias-only (vias only between F.Cu and In2.Cu or In7.Cu and
 *   B.Cu, so they cross no power layer), --iterations, --pf, --pf-growth, --history.
 * Output: SEG code layer x0 y0 x1 y1 width / VIA code x y top bottom / OPEN code count / STAT key value
 *
 * Build: cc -O2 -o gridroute gridroute.c -lm      Run: gridroute < input > output   (progress on stderr)
 */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define NL 4
#define SQ2 1.41421356f
#define SRC 100                      /* "came from" mark of a start point */

typedef struct { double x, y; } P2;
typedef struct { int kind, net, layer, n, keep; P2 *p; double cx, cy, r, x0, y0, x1, y1, ax, ay, bx, by; } Shape;
/* kind 0 polygon, 1 circle (cx, cy, r), 2 track from (ax, ay) to (bx, by) with half width r */
typedef struct { int id, net, layer, nterm, *term, bx0, by0, bx1, by1, grp; Shape s; } Pad;
typedef struct {
    int code, width, routable, npads, cpads, *pads;
    int *st, nst, cst;               /* the route: states (layer * NN + node), one path after another, -1 after each */
    int open, conflicts, failed;
    float crit;                      /* 0 to 0.99: how much the net's own length counts against crowding */
    char name[128];
} Net;

static int NX, NY;
static long NN;
static double PITCH, CLR, EDGE, VIA_R, HOLE_R, HOLE_CLR, H2H;
static const double THIN = 25000.0;  /* half of the narrowest track */
static double WIDE = 25000.0;        /* half of the widest track */
static const double SAG = 6000.0;    /* how much nearer than its ends a step can pass a corner, for the wide check */

static Net *nets; static int nnets, cnets;
static int *code2net, maxcode;
static Pad *pads; static int npads, cpads;
static Shape *shapes; static int nshapes, cshapes;
static Shape outline;
static double *holes; static int nholes, choles;

/* fixed copper: owner of what closes a grid point (0 nobody, k net k only, -1 more than one net or the edge) */
static int16_t *fx_t, *fx_w, *fx_v, *fx_e[4];
static uint8_t *fx_h;
/* routed copper: how many nets close a grid point to a narrow track centre, a wide one, a via; and to a hole */
static uint16_t *oc_t, *oc_w, *oc_v, *oc_h;
static uint32_t *gs_t, *gs_w, *gs_v, *gs_h, gstamp;
static float *hist;

/* search */
static float *G; static uint32_t *VS, vgen; static uint8_t *CAME;
static uint32_t *TS, tgen; static int *TPAD;
typedef struct { float f, g; int s; } HE;
static HE *heap; static long hn, hcap;

static const int DX[8] = {1, -1, 0, 0, 1, -1, -1, 1};
static const int DY[8] = {0, 0, 1, -1, 1, -1, 1, -1};
static const float DL[8] = {1, 1, 1, 1, SQ2, SQ2, SQ2, SQ2};
static const int EDX[4] = {1, 0, 1, -1}, EDY[4] = {0, 1, 1, 1};   /* the four step kinds stored per grid point */

/* cost, in grid steps */
static const float LCOST[NL] = {1.25f, 1.0f, 1.0f, 1.25f};       /* the outer layers carry the pads: keep them free */
static const float VIA_COST = 12.0f, VIA_LAYER = 2.0f, BEND = 0.25f, HWEIGHT = 1.15f;
static float PF0 = 0.6f, PFM = 1.45f, HF = 0.6f;
static const float PF_MAX = 1e5f;  /* past this a shared point already costs more than any detour on the board; growing it
                                      further only loses float precision, and overflows to inf (inf * 0 = NaN) near 1e38 */
static const int STALL = 40;       /* rounds without a new fewest-conflicts count before negotiation stops */
static int MAXIT = 400;
static double TLIMIT = 1500.0;
static int OUTER_VIAS = 0;     /* only F.Cu-In2.Cu and In7.Cu-B.Cu */

static void *xmalloc(size_t n) { void *p = calloc(1, n ? n : 1); if (!p) { fprintf(stderr, "out of memory\n"); exit(2); } return p; }
#define GROW(a, n, c) do { if ((n) >= (c)) { (c) = (c) ? 2 * (c) : 64; (a) = realloc((a), sizeof(*(a)) * (c)); if (!(a)) exit(2); } } while (0)
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + 1e-9 * t.tv_nsec; }

/* ------------------------------------------------------------------ geometry */
static double pt_seg(double px, double py, double ax, double ay, double bx, double by)
{
    double dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = 0;
    if (l2 > 0) { t = ((px - ax) * dx + (py - ay) * dy) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t; }
    double qx = ax + t * dx - px, qy = ay + t * dy - py;
    return sqrt(qx * qx + qy * qy);
}
static double crs(P2 a, P2 b, P2 c) { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); }
static double seg_seg(P2 a, P2 b, P2 c, P2 d)
{
    double d1 = crs(c, d, a), d2 = crs(c, d, b), d3 = crs(a, b, c), d4 = crs(a, b, d);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
    double m = pt_seg(a.x, a.y, c.x, c.y, d.x, d.y);
    m = fmin(m, pt_seg(b.x, b.y, c.x, c.y, d.x, d.y));
    m = fmin(m, pt_seg(c.x, c.y, a.x, a.y, b.x, b.y));
    return fmin(m, pt_seg(d.x, d.y, a.x, a.y, b.x, b.y));
}
static int in_poly(const Shape *s, double x, double y)
{
    int c = 0;
    for (int i = 0, j = s->n - 1; i < s->n; j = i++) {
        P2 a = s->p[i], b = s->p[j];
        if (((a.y > y) != (b.y > y)) && (x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x)) c = !c;
    }
    return c;
}
static double edge_dist(const Shape *s, double x, double y)
{
    double m = 1e18;
    for (int i = 0, j = s->n - 1; i < s->n; j = i++) m = fmin(m, pt_seg(x, y, s->p[j].x, s->p[j].y, s->p[i].x, s->p[i].y));
    return m;
}
static double shape_pt(const Shape *s, double x, double y)
{
    if (s->kind == 1) { double d = hypot(x - s->cx, y - s->cy) - s->r; return d > 0 ? d : 0; }
    if (s->kind == 2) { double d = pt_seg(x, y, s->ax, s->ay, s->bx, s->by) - s->r; return d > 0 ? d : 0; }
    return in_poly(s, x, y) ? 0 : edge_dist(s, x, y);
}
static double shape_seg(const Shape *s, P2 a, P2 b)
{
    if (s->kind == 1) { double d = pt_seg(s->cx, s->cy, a.x, a.y, b.x, b.y) - s->r; return d > 0 ? d : 0; }
    if (s->kind == 2) { P2 c = {s->ax, s->ay}, e = {s->bx, s->by}; double d = seg_seg(a, b, c, e) - s->r; return d > 0 ? d : 0; }
    if (in_poly(s, a.x, a.y) || in_poly(s, b.x, b.y)) return 0;
    double m = 1e18;
    for (int i = 0, j = s->n - 1; i < s->n; j = i++) m = fmin(m, seg_seg(a, b, s->p[j], s->p[i]));
    return m;
}
static void bbox(Shape *s)
{
    if (s->kind == 1) { s->x0 = s->cx - s->r; s->x1 = s->cx + s->r; s->y0 = s->cy - s->r; s->y1 = s->cy + s->r; return; }
    if (s->kind == 2) {
        s->x0 = fmin(s->ax, s->bx) - s->r; s->x1 = fmax(s->ax, s->bx) + s->r;
        s->y0 = fmin(s->ay, s->by) - s->r; s->y1 = fmax(s->ay, s->by) + s->r;
        return;
    }
    s->x0 = s->y0 = 1e18; s->x1 = s->y1 = -1e18;
    for (int i = 0; i < s->n; i++) {
        s->x0 = fmin(s->x0, s->p[i].x); s->x1 = fmax(s->x1, s->p[i].x);
        s->y0 = fmin(s->y0, s->p[i].y); s->y1 = fmax(s->y1, s->p[i].y);
    }
}

/* ------------------------------------------------------------------ input */
static int net_of(int code)
{
    if (code < 0 || code > maxcode || code2net[code] < 0) { fprintf(stderr, "unknown net code %d\n", code); exit(1); }
    return code2net[code];
}
static void read_poly(Shape *s, FILE *f)
{
    if (fscanf(f, "%d", &s->n) != 1 || s->n < 3) { fprintf(stderr, "bad polygon\n"); exit(1); }
    s->p = xmalloc(sizeof(P2) * s->n);
    for (int i = 0; i < s->n; i++)
        if (fscanf(f, "%lf %lf", &s->p[i].x, &s->p[i].y) != 2) { fprintf(stderr, "bad polygon point\n"); exit(1); }
    bbox(s);
}
static void read_input(FILE *f)
{
    char key[32];
    maxcode = 0;
    while (fscanf(f, "%31s", key) == 1) {
        if (!strcmp(key, "GRID")) {
            if (fscanf(f, "%lf %d %d", &PITCH, &NX, &NY) != 3) exit(1);
            NN = (long)NX * NY;
        } else if (!strcmp(key, "RULES")) {
            if (fscanf(f, "%lf %lf %lf %lf %lf %lf", &CLR, &EDGE, &VIA_R, &HOLE_R, &HOLE_CLR, &H2H) != 6) exit(1);
        } else if (!strcmp(key, "OUTLINE")) {
            outline.kind = 0; outline.net = -1; read_poly(&outline, f);
        } else if (!strcmp(key, "NET")) {
            GROW(nets, nnets, cnets);
            Net *n = &nets[nnets];
            memset(n, 0, sizeof *n);
            if (fscanf(f, "%d %d %d %127s", &n->code, &n->width, &n->routable, n->name) != 4) exit(1);
            if (n->width / 2.0 > WIDE) WIDE = n->width / 2.0;
            if (!code2net || n->code > maxcode) {
                int from = code2net ? maxcode + 1 : 0, to = n->code > maxcode ? n->code : maxcode;
                code2net = realloc(code2net, sizeof(int) * (to + 1));
                if (!code2net) exit(2);
                for (int k = from; k <= to; k++) code2net[k] = -1;
                maxcode = to;
            }
            code2net[n->code] = nnets++;
        } else if (!strcmp(key, "PAD") || !strcmp(key, "PADC")) {
            GROW(pads, npads, cpads);
            Pad *p = &pads[npads];
            memset(p, 0, sizeof *p);
            int code;
            if (fscanf(f, "%d %d %d", &p->id, &code, &p->layer) != 3) exit(1);
            p->net = net_of(code); p->s.net = p->net; p->s.layer = p->layer; p->grp = -1;
            if (key[3] == 'C') {
                p->s.kind = 1;
                if (fscanf(f, "%lf %lf %lf", &p->s.cx, &p->s.cy, &p->s.r) != 3) exit(1);
                bbox(&p->s);
            } else read_poly(&p->s, f);
            Net *n = &nets[p->net];
            GROW(n->pads, n->npads, n->cpads);
            n->pads[n->npads++] = npads++;
        } else if (!strcmp(key, "CIRC")) {
            GROW(shapes, nshapes, cshapes);
            Shape *s = &shapes[nshapes++];
            memset(s, 0, sizeof *s);
            int code;
            s->kind = 1;
            if (fscanf(f, "%d %d %lf %lf %lf", &code, &s->layer, &s->cx, &s->cy, &s->r) != 5) exit(1);
            s->net = net_of(code);
            bbox(s);
        } else if (!strcmp(key, "SEGC")) {
            GROW(shapes, nshapes, cshapes);
            Shape *s = &shapes[nshapes++];
            memset(s, 0, sizeof *s);
            int code;
            s->kind = 2;
            if (fscanf(f, "%d %d %lf %lf %lf %lf %lf", &code, &s->layer, &s->ax, &s->ay, &s->bx, &s->by, &s->r) != 7) exit(1);
            s->net = net_of(code);
            bbox(s);
        } else if (!strcmp(key, "CRIT")) {
            int code; float c;
            if (fscanf(f, "%d %f", &code, &c) != 2) exit(1);
            int k = net_of(code);
            if (k < 0) exit(1);
            nets[k].crit = c < 0 ? 0 : c > 0.99f ? 0.99f : c;
        } else if (!strcmp(key, "GROUP")) {
            int id, g;
            if (fscanf(f, "%d %d", &id, &g) != 2) exit(1);
            for (int k = npads - 1; k >= 0; k--) if (pads[k].id == id) { pads[k].grp = g; break; }
        } else if (!strcmp(key, "KEEP")) {
            GROW(shapes, nshapes, cshapes);
            Shape *s = &shapes[nshapes++];
            memset(s, 0, sizeof *s);
            s->kind = 0; s->net = -2;                       /* owner -1: closed to every net */
            if (fscanf(f, "%d %d", &s->layer, &s->keep) != 2) exit(1);
            read_poly(s, f);
        } else if (!strcmp(key, "HOLE")) {
            GROW(holes, 3 * nholes + 2, choles);
            if (fscanf(f, "%lf %lf %lf", &holes[3 * nholes], &holes[3 * nholes + 1], &holes[3 * nholes + 2]) != 3) exit(1);
            nholes++;
        } else { fprintf(stderr, "unknown item %s\n", key); exit(1); }
    }
}

/* ------------------------------------------------------------------ fixed copper */
static inline void mark(int16_t *a, long i, int k)
{
    int v = a[i];
    if (v == 0) a[i] = (int16_t)k; else if (v != k) a[i] = -1;
}
static double R_T, R_W, R_V;         /* track centre (narrow, wide) and via centre to fixed copper */

static void raster_shape(const Shape *s, int owner)
{
    double reach = fmax(fmax(R_T, R_W), R_V) + 1.5 * PITCH;
    int i0 = (int)floor((s->x0 - reach) / PITCH), i1 = (int)ceil((s->x1 + reach) / PITCH);
    int j0 = (int)floor((s->y0 - reach) / PITCH), j1 = (int)ceil((s->y1 + reach) / PITCH);
    if (i0 < 0) i0 = 0;
    if (j0 < 0) j0 = 0;
    if (i1 > NX - 1) i1 = NX - 1;
    if (j1 > NY - 1) j1 = NY - 1;
    long base = (long)s->layer * NN;
    for (int j = j0; j <= j1; j++)
        for (int i = i0; i <= i1; i++) {
            double x = i * PITCH, y = j * PITCH, d = shape_pt(s, x, y);
            long q = base + (long)j * NX + i;
            int tracks = !s->keep || (s->keep & 1), vias = !s->keep || (s->keep & 2);
            if (tracks && d < R_T) mark(fx_t, q, owner);
            if (tracks && d < R_W) mark(fx_w, q, owner);
            if (vias && d < R_V) mark(fx_v, q, owner);
            if (tracks && d < R_T + 1.5 * PITCH)
                for (int e = 0; e < 4; e++) {
                    int i2 = i + EDX[e], j2 = j + EDY[e];
                    if (i2 < 0 || i2 >= NX || j2 >= NY) continue;
                    P2 a = {x, y}, b = {i2 * PITCH, j2 * PITCH};
                    if (shape_seg(s, a, b) < R_T) mark(fx_e[e], q, owner);
                }
        }
}

static void raster_fixed(void)
{
    long T = NL * NN;
    fx_t = xmalloc(2 * T); fx_w = xmalloc(2 * T); fx_v = xmalloc(2 * T);
    for (int e = 0; e < 4; e++) fx_e[e] = xmalloc(2 * T);
    fx_h = xmalloc(NN);
    R_T = THIN + CLR;
    R_W = WIDE + CLR + SAG;
    R_V = fmax(VIA_R + CLR, HOLE_R + HOLE_CLR);
    /* the board edge: outside, or nearer than the edge clearance plus half the copper */
    double et = EDGE + THIN, ew = EDGE + WIDE + SAG, ev = EDGE + VIA_R;
    for (int j = 0; j < NY; j++)
        for (int i = 0; i < NX; i++) {
            double x = i * PITCH, y = j * PITCH;
            int in = in_poly(&outline, x, y);
            double d = in ? edge_dist(&outline, x, y) : 0;
            int bad[4] = {0, 0, 0, 0};
            if (d < et + 1.5 * PITCH)
                for (int e = 0; e < 4; e++) {
                    int i2 = i + EDX[e], j2 = j + EDY[e];
                    if (i2 < 0 || i2 >= NX || j2 >= NY) { bad[e] = 1; continue; }
                    double x2 = i2 * PITCH, y2 = j2 * PITCH;
                    bad[e] = !in || !in_poly(&outline, x2, y2);
                    for (int a = 0, b = outline.n - 1; !bad[e] && a < outline.n; b = a++) {
                        P2 p = {x, y}, p2 = {x2, y2};
                        if (seg_seg(p, p2, outline.p[b], outline.p[a]) < et) bad[e] = 1;
                    }
                }
            for (int L = 0; L < NL; L++) {
                long q = L * NN + (long)j * NX + i;
                if (d < et) fx_t[q] = -1;
                if (d < ew) fx_w[q] = -1;
                if (d < ev) fx_v[q] = -1;
                for (int e = 0; e < 4; e++) if (bad[e]) fx_e[e][q] = -1;
            }
        }
    for (int k = 0; k < npads; k++) raster_shape(&pads[k].s, pads[k].net + 1);
    for (int k = 0; k < nshapes; k++) raster_shape(&shapes[k], shapes[k].net + 1);
    /* a new via's hole keeps the hole-to-hole distance from every planned hole */
    for (int k = 0; k < nholes; k++) {
        double hx = holes[3 * k], hy = holes[3 * k + 1], need = holes[3 * k + 2] + H2H + HOLE_R;
        int i0 = (int)floor((hx - need) / PITCH), i1 = (int)ceil((hx + need) / PITCH);
        int j0 = (int)floor((hy - need) / PITCH), j1 = (int)ceil((hy + need) / PITCH);
        for (int j = j0 < 0 ? 0 : j0; j <= j1 && j < NY; j++)
            for (int i = i0 < 0 ? 0 : i0; i <= i1 && i < NX; i++)
                if (hypot(i * PITCH - hx, j * PITCH - hy) < need) fx_h[(long)j * NX + i] = 1;
    }
}

/* the grid points inside a pad where a track of its own net may start */
static void terminals(void)
{
    for (int k = 0; k < npads; k++) {
        Pad *p = &pads[k];
        Net *n = &nets[p->net];
        int own = p->net + 1, wide = n->width / 2.0 > THIN;
        int i0 = (int)ceil(p->s.x0 / PITCH), i1 = (int)floor(p->s.x1 / PITCH);
        int j0 = (int)ceil(p->s.y0 / PITCH), j1 = (int)floor(p->s.y1 / PITCH);
        p->term = xmalloc(sizeof(int) * (size_t)((i1 - i0 + 2) * (j1 - j0 + 2)));
        p->bx0 = i0; p->bx1 = i1; p->by0 = j0; p->by1 = j1;
        for (int j = j0; j <= j1; j++)
            for (int i = i0; i <= i1; i++) {
                if (i < 0 || j < 0 || i >= NX || j >= NY) continue;
                if (shape_pt(&p->s, i * PITCH, j * PITCH) > 0) continue;
                long q = p->layer * NN + (long)j * NX + i;
                int o = wide ? fx_w[q] : fx_t[q];
                if (o == 0 || o == own) p->term[p->nterm++] = (int)q;
            }
    }
}

/* ------------------------------------------------------------------ routed copper */
static inline void stamp(uint16_t *a, uint32_t *g, long q, int d)
{
    if (g[q] == gstamp) return;
    g[q] = gstamp;
    a[q] = (uint16_t)(a[q] + d);
}
static double half_of(const Net *n) { return n->width / 2.0; }

/* mark (d = +1) or clear (d = -1) everything one net's route closes to others */
static void stamp_net(Net *n, int d)
{
    if (!n->nst) return;
    gstamp++;
    double hw = half_of(n);
    double rt = hw + CLR + THIN, rw = hw + CLR + WIDE, rv = fmax(hw + CLR + VIA_R, hw + HOLE_CLR + HOLE_R);
    double vrp = fmax(VIA_R + CLR, HOLE_R + HOLE_CLR);
    double vt = vrp + THIN, vw = vrp + WIDE, vv = fmax(2 * VIA_R + CLR, 2 * HOLE_R + H2H), vh = 2 * HOLE_R + H2H;
    for (int k = 0; k + 1 < n->nst; k++) {
        int a = n->st[k], b = n->st[k + 1];
        if (a < 0 || b < 0) continue;
        int La = (int)(a / NN), Lb = (int)(b / NN);
        long na = a % NN, nb = b % NN;
        double ax = (na % NX) * PITCH, ay = (na / NX) * PITCH, bx = (nb % NX) * PITCH, by = (nb / NX) * PITCH;
        if (La == Lb) {
            double R = fmax(fmax(rt, rw), rv);
            int i0 = (int)floor((fmin(ax, bx) - R) / PITCH), i1 = (int)ceil((fmax(ax, bx) + R) / PITCH);
            int j0 = (int)floor((fmin(ay, by) - R) / PITCH), j1 = (int)ceil((fmax(ay, by) + R) / PITCH);
            for (int j = j0 < 0 ? 0 : j0; j <= j1 && j < NY; j++)
                for (int i = i0 < 0 ? 0 : i0; i <= i1 && i < NX; i++) {
                    double dd = pt_seg(i * PITCH, j * PITCH, ax, ay, bx, by);
                    long q = La * NN + (long)j * NX + i;
                    if (dd < rt) stamp(oc_t, gs_t, q, d);
                    if (dd < rw) stamp(oc_w, gs_w, q, d);
                    if (dd < rv) stamp(oc_v, gs_v, q, d);
                }
        } else {
            int lo = La < Lb ? La : Lb, hi = La < Lb ? Lb : La;
            double R = fmax(fmax(vt, vw), fmax(vv, vh));
            int i0 = (int)floor((ax - R) / PITCH), i1 = (int)ceil((ax + R) / PITCH);
            int j0 = (int)floor((ay - R) / PITCH), j1 = (int)ceil((ay + R) / PITCH);
            for (int j = j0 < 0 ? 0 : j0; j <= j1 && j < NY; j++)
                for (int i = i0 < 0 ? 0 : i0; i <= i1 && i < NX; i++) {
                    double dd = hypot(i * PITCH - ax, j * PITCH - ay);
                    long m = (long)j * NX + i;
                    for (int L = lo; L <= hi; L++) {
                        long q = L * NN + m;
                        if (dd < vt) stamp(oc_t, gs_t, q, d);
                        if (dd < vw) stamp(oc_w, gs_w, q, d);
                        if (dd < vv) stamp(oc_v, gs_v, q, d);
                    }
                    if (dd < vh) stamp(oc_h, gs_h, m, d);
                }
        }
    }
}

/* ------------------------------------------------------------------ search */
static void hpush(float f, float g, int s)
{
    if (hn == hcap) { hcap = hcap ? 2 * hcap : 1 << 16; heap = realloc(heap, sizeof(HE) * hcap); if (!heap) exit(2); }
    long i = hn++;
    while (i > 0) {
        long p = (i - 1) / 2;
        if (heap[p].f <= f) break;
        heap[i] = heap[p]; i = p;
    }
    heap[i].f = f; heap[i].g = g; heap[i].s = s;
}
static HE hpop(void)
{
    HE top = heap[0], last = heap[--hn];
    long i = 0;
    for (;;) {
        long c = 2 * i + 1;
        if (c >= hn) break;
        if (c + 1 < hn && heap[c + 1].f < heap[c].f) c++;
        if (heap[c].f >= last.f) break;
        heap[i] = heap[c]; i = c;
    }
    if (hn) heap[i] = last;
    return top;
}

typedef struct { int x0, y0, x1, y1, layer; } Tgt;
static Tgt tg[64]; static int ntg;
static int need_via_to_target[NL];

static inline float heur(long s)
{
    int L = (int)(s / NN); long m = s % NN;
    int i = (int)(m % NX), j = (int)(m / NX);
    float best = 1e30f;
    for (int k = 0; k < ntg; k++) {
        int dx = i < tg[k].x0 ? tg[k].x0 - i : i > tg[k].x1 ? i - tg[k].x1 : 0;
        int dy = j < tg[k].y0 ? tg[k].y0 - j : j > tg[k].y1 ? j - tg[k].y1 : 0;
        int a = dx < dy ? dx : dy, b = dx < dy ? dy : dx;
        float h = a * SQ2 + (b - a);
        if (h < best) best = h;
    }
    return HWEIGHT * (best + (need_via_to_target[L] ? VIA_COST : 0));
}

/* own-net vias: a new one keeps the hole-to-hole distance from them unless it is stacked on one */
static int *ownv, nownv, cownv;
static int *tabu, ntabu, ctabu;
static int own_ok(long m)
{
    double x = (m % NX) * PITCH, y = (m / NX) * PITCH, need = 2 * HOLE_R + H2H;
    for (int k = 0; k < nownv; k++) {
        long o = ownv[k];
        if (o == m) continue;
        if (hypot((o % NX) * PITCH - x, (o / NX) * PITCH - y) < need) return 0;
    }
    for (int k = 0; k < ntabu; k++) if (tabu[k] == m) return 0;
    return 1;
}

static int *path, npath, cpath;
static long expansions;

/* one connection: from every state in `src` to the nearest terminal of a pad in `rem`; returns the pad's index */
static int astar(Net *n, const int *src, int nsrc, const int *rem, int nrem, int margin, float pf, int hard)
{
    int k = (int)(n - nets), own = k + 1, wide = half_of(n) > THIN;
    const float cr = n->crit, ncr = 1.0f - n->crit;   /* c = 0: cost (length + history) x (1 + pf x sharing), as before */
    vgen++; tgen++; hn = 0; ntg = 0;
    int bx0 = NX, by0 = NY, bx1 = 0, by1 = 0, layers = 0;
    for (int r = 0; r < nrem; r++) {
        Pad *p = &pads[rem[r]];
        if (ntg < 64) { tg[ntg].x0 = p->bx0; tg[ntg].y0 = p->by0; tg[ntg].x1 = p->bx1; tg[ntg].y1 = p->by1; tg[ntg].layer = p->layer; ntg++; }
        layers |= 1 << p->layer;
        for (int t = 0; t < p->nterm; t++) { TS[p->term[t]] = tgen; TPAD[p->term[t]] = rem[r]; }
        if (p->bx0 < bx0) bx0 = p->bx0;
        if (p->by0 < by0) by0 = p->by0;
        if (p->bx1 > bx1) bx1 = p->bx1;
        if (p->by1 > by1) by1 = p->by1;
    }
    for (int L = 0; L < NL; L++) need_via_to_target[L] = !(layers >> L & 1);
    for (int q = 0; q < nsrc; q++) {
        long m = src[q] % NN;
        int i = (int)(m % NX), j = (int)(m / NX);
        if (i < bx0) bx0 = i;
        if (j < by0) by0 = j;
        if (i > bx1) bx1 = i;
        if (j > by1) by1 = j;
    }
    bx0 -= margin; by0 -= margin; bx1 += margin; by1 += margin;
    if (bx0 < 0) bx0 = 0;
    if (by0 < 0) by0 = 0;
    if (bx1 > NX - 1) bx1 = NX - 1;
    if (by1 > NY - 1) by1 = NY - 1;
    for (int q = 0; q < nsrc; q++) {
        int s = src[q];
        VS[s] = vgen; G[s] = 0; CAME[s] = SRC;
        hpush(heur(s), 0, s);
    }
    int found = -1;
    while (hn) {
        HE e = hpop();
        int s = e.s;
        if (e.g > G[s]) continue;
        expansions++;
        if (TS[s] == tgen) { found = s; break; }
        int L = s / (int)NN; long m = s % NN;
        int i = (int)(m % NX), j = (int)(m / NX), came = CAME[s];
        for (int dI = 0; dI < 8; dI++) {
            int i2 = i + DX[dI], j2 = j + DY[dI];
            if (i2 < bx0 || i2 > bx1 || j2 < by0 || j2 > by1) continue;
            long m2 = (long)j2 * NX + i2, t = L * NN + m2;
            int o, occ;
            if (wide) {
                o = fx_w[t]; if (o != 0 && o != own) continue;
                occ = oc_w[t];
            } else {
                o = fx_t[t]; if (o != 0 && o != own) continue;
                long eq; int ek;
                switch (dI) {
                case 0: ek = 0; eq = s; break;
                case 1: ek = 0; eq = t; break;
                case 2: ek = 1; eq = s; break;
                case 3: ek = 1; eq = t; break;
                case 4: ek = 2; eq = s; break;
                case 5: ek = 2; eq = t; break;
                case 6: ek = 3; eq = s; break;
                default: ek = 3; eq = t; break;
                }
                o = fx_e[ek][eq]; if (o != 0 && o != own) continue;
                occ = oc_t[t];
            }
            if (hard && occ) continue;
            float base = DL[dI] * LCOST[L];
            float c = cr * base + ncr * (base + hist[t]) * (1.0f + pf * occ);
            if (came < 8 && came != dI) c += BEND;
            float ng = e.g + c;
            if (VS[t] != vgen || ng < G[t]) { VS[t] = vgen; G[t] = ng; CAME[t] = (uint8_t)dI; hpush(ng + heur(t), ng, (int)t); }
        }
        if (came >= 8 && came != SRC) continue;            /* no via straight after a via: one via spans any layers */
        if (fx_h[m] || !own_ok(m)) continue;
        int occh = oc_h[m];
        if (hard && occh) continue;
        for (int b = 0; b < NL; b++) {
            if (b == L) continue;
            if (OUTER_VIAS && (L + b != 1 && L + b != 5)) continue;
            int lo = L < b ? L : b, hi = L < b ? b : L, ok = 1, occ = occh;
            float hs = 0;
            for (int l2 = lo; l2 <= hi && ok; l2++) {
                long q = l2 * NN + m;
                int o = fx_v[q];
                if (o != 0 && o != own) ok = 0;
                occ += oc_v[q]; hs += hist[q];
            }
            if (!ok || (hard && occ)) continue;
            long t = b * NN + m;
            float base = VIA_COST + VIA_LAYER * (hi - lo - 1);
            float c = cr * base + ncr * (base + hs) * (1.0f + pf * occ);
            float ng = e.g + c;
            if (VS[t] != vgen || ng < G[t]) { VS[t] = vgen; G[t] = ng; CAME[t] = (uint8_t)(8 + L); hpush(ng + heur(t), ng, (int)t); }
        }
    }
    if (found < 0) return -1;
    npath = 0;
    for (int s = found;;) {
        GROW(path, npath, cpath);
        path[npath++] = s;
        int c = CAME[s];
        if (c == SRC) break;
        long m = s % NN;
        if (c >= 8) s = (int)((c - 8) * NN + m);
        else s = (int)((s / NN) * NN + (m / NX - DY[c]) * NX + (m % NX - DX[c]));
    }
    for (int a = 0, b = npath - 1; a < b; a++, b--) { int t = path[a]; path[a] = path[b]; path[b] = t; }
    return TPAD[found];
}

/* hole-to-hole between vias of the same path: the later of two that come too near is forbidden and the search
 * repeated */
static int path_vias_ok(void)
{
    double need = 2 * HOLE_R + H2H;
    for (int a = 0; a + 1 < npath; a++) {
        if (path[a] / NN == path[a + 1] / NN) continue;
        long m = path[a] % NN;
        for (int b = a + 1; b + 1 < npath; b++) {
            if (path[b] / NN == path[b + 1] / NN) continue;
            long m2 = path[b] % NN;
            if (m2 == m) continue;
            if (hypot((m2 % NX - m % NX) * PITCH, (m2 / NX - m / NX) * PITCH) < need) {
                GROW(tabu, ntabu, ctabu);
                tabu[ntabu++] = (int)m2;
                return 0;
            }
        }
    }
    return 1;
}

static int *tree, ntree, ctree, *rem, nrem, crem;
static int same_group(const Pad *a, const Pad *b) { return a == b || a->id == b->id || (a->grp >= 0 && a->grp == b->grp); }

static void route_net(Net *n, float pf, int hard)
{
    n->nst = 0; n->open = 0; nownv = 0; ntabu = 0;
    if (n->npads < 2) return;
    /* Pads in one group are joined already; every other pad is a group of its own. A group with no grid point free
     * of other nets cannot be reached: it stays open. Without groups, start from the pad with the fewest free points
     * (the tightest place to leave); with groups, from the largest group, so the others join it. */
    int ngroups = 0, usable = 0, first = -1, best = 0;
    for (int k = 0; k < n->npads; k++) {
        Pad *p = &pads[n->pads[k]];
        int seen = 0, seen_usable = 0, size = 0;
        for (int q = 0; q < k; q++) if (same_group(&pads[n->pads[q]], p)) { seen = 1; if (pads[n->pads[q]].nterm) seen_usable = 1; }
        if (!seen) ngroups++;
        if (p->nterm && !seen_usable) usable++;
        if (!p->nterm) continue;
        for (int q = 0; q < n->npads; q++) if (same_group(&pads[n->pads[q]], p)) size += pads[n->pads[q]].nterm;
        int score = p->grp >= 0 ? size : -p->nterm;
        if (first < 0 || score > best) { first = k; best = score; }
    }
    n->open = ngroups - 1 - (usable > 1 ? usable - 1 : 0);
    if (usable < 2) return;
    ntree = 0; nrem = 0;
    Pad *p0 = &pads[n->pads[first]];
    for (int k = 0; k < n->npads; k++) {
        Pad *p = &pads[n->pads[k]];
        if (!p->nterm) continue;
        if (same_group(p, p0)) { for (int t = 0; t < p->nterm; t++) { GROW(tree, ntree, ctree); tree[ntree++] = p->term[t]; } }
        else { GROW(rem, nrem, crem); rem[nrem++] = n->pads[k]; }
    }
    while (nrem) {
        int got = -1;
        static const int margins[2] = {60, 100000};        /* a box 3 mm round the ends first, then the whole board */
        for (int stage = 0; stage < 2 && got < 0; stage++)
            for (int tries = 0; tries < 8; tries++) {
                got = astar(n, tree, ntree, rem, nrem, margins[stage], pf, hard);
                if (got < 0 || path_vias_ok()) break;
                got = -1;                                   /* two vias of the path too near: the later one is forbidden */
            }
        if (got < 0) {
            for (int r = 0; r < nrem; r++) {                /* each group still waiting is one connection open */
                int seen = 0;
                for (int q = 0; q < r; q++) if (same_group(&pads[rem[q]], &pads[rem[r]])) seen = 1;
                n->open += !seen;
            }
            break;
        }
        for (int a = 0; a < npath; a++) {
            GROW(n->st, n->nst, n->cst);
            n->st[n->nst++] = path[a];
            GROW(tree, ntree, ctree);
            tree[ntree++] = path[a];
            if (a + 1 < npath && path[a] / NN != path[a + 1] / NN) { GROW(ownv, nownv, cownv); ownv[nownv++] = (int)(path[a] % NN); }
        }
        GROW(n->st, n->nst, n->cst);
        n->st[n->nst++] = -1;
        Pad pg = pads[got];                                 /* the whole group it belongs to is joined now */
        for (int r = 0; r < nrem;) {
            Pad *p = &pads[rem[r]];
            if (same_group(p, &pg)) {
                for (int t = 0; t < p->nterm; t++) { GROW(tree, ntree, ctree); tree[ntree++] = p->term[t]; }
                rem[r] = rem[--nrem];
            } else r++;
        }
    }
}

/* conflicts of one net with the others now on the board; with `learn`, the history cost grows where they are */
static int conflicts_of(Net *n, int learn)
{
    int c = 0, wide = half_of(n) > THIN;
    for (int k = 0; k < n->nst; k++) {
        int s = n->st[k];
        if (s < 0) continue;
        int bad = (wide ? oc_w[s] : oc_t[s]) > 1;
        int s2 = k + 1 < n->nst ? n->st[k + 1] : -1;
        if (s2 >= 0 && s2 / NN != s / NN) {
            long m = s % NN;
            int lo = (int)(s / NN), hi = (int)(s2 / NN);
            if (lo > hi) { int t = lo; lo = hi; hi = t; }
            if (oc_h[m] > 1) bad = 1;
            for (int L = lo; L <= hi; L++) if (oc_v[L * NN + m] > 1) { bad = 1; if (learn) hist[L * NN + m] += HF; }
        }
        if (bad) { c++; if (learn) hist[s] += HF; }
    }
    return c;
}

static int *span_of;
static int cmp_size(const void *a, const void *b)
{
    float ca = nets[*(const int *)a].crit, cb = nets[*(const int *)b].crit;
    if (ca != cb) return ca > cb ? -1 : 1;             /* delay-critical nets first */
    int x = span_of[*(const int *)a], y = span_of[*(const int *)b];
    return x < y ? -1 : x > y;
}

/* ------------------------------------------------------------------ output */
static void emit_net(Net *n, FILE *out, long *segs, long *vias)
{
    double hw = half_of(n);
    /* vias: one per grid point, spanning every layer any path joins there */
    int nv = 0, *vm = NULL, *vlo = NULL, *vhi = NULL, cv = 0, cv2 = 0, cv3 = 0;
    for (int k = 0; k + 1 < n->nst; k++) {
        int a = n->st[k], b = n->st[k + 1];
        if (a < 0 || b < 0 || a / NN == b / NN) continue;
        int m = (int)(a % NN), lo = (int)(a / NN), hi = (int)(b / NN);
        if (lo > hi) { int t = lo; lo = hi; hi = t; }
        int f = -1;
        for (int v = 0; v < nv; v++) if (vm[v] == m) f = v;
        if (f < 0) {
            GROW(vm, nv, cv); GROW(vlo, nv, cv2); GROW(vhi, nv, cv3);
            vm[nv] = m; vlo[nv] = lo; vhi[nv] = hi; nv++;
        } else { if (lo < vlo[f]) vlo[f] = lo; if (hi > vhi[f]) vhi[f] = hi; }
    }
    for (int v = 0; v < nv; v++) {
        fprintf(out, "VIA %d %.0f %.0f %d %d\n", n->code, (vm[v] % NX) * PITCH, (vm[v] / NX) * PITCH, vlo[v], vhi[v]);
        (*vias)++;
    }
    /* tracks: straight runs, broken where another path of the net starts (so every joint is a segment end) */
    int *joint = NULL, nj = 0, cj = 0, start = 1;
    for (int k = 0; k < n->nst; k++) {
        if (n->st[k] < 0) { start = 1; continue; }
        if (start) { GROW(joint, nj, cj); joint[nj++] = n->st[k]; start = 0; }
    }
    for (int k = 0; k < n->nst; k++) {
        if (n->st[k] < 0) continue;
        int a = n->st[k];
        if (k + 1 >= n->nst || n->st[k + 1] < 0 || n->st[k + 1] / NN != a / NN) continue;
        /* a run starts here if the step before is not a straight continuation on the same layer */
        int b = n->st[k + 1];
        long ma = a % NN, mb = b % NN;
        int dx = (int)(mb % NX - ma % NX), dy = (int)(mb / NX - ma / NX);
        if (k > 0 && n->st[k - 1] >= 0 && n->st[k - 1] / NN == a / NN) {
            long mp = n->st[k - 1] % NN;
            int px = (int)(ma % NX - mp % NX), py = (int)(ma / NX - mp / NX), isj = 0;
            for (int q = 0; q < nj; q++) if (joint[q] == a) isj = 1;
            if (px == dx && py == dy && !isj) continue;     /* inside a run */
        }
        int e = k + 1;
        while (e + 1 < n->nst && n->st[e + 1] >= 0 && n->st[e + 1] / NN == a / NN) {
            long m1 = n->st[e] % NN, m2 = n->st[e + 1] % NN;
            int ex = (int)(m2 % NX - m1 % NX), ey = (int)(m2 / NX - m1 / NX), isj = 0;
            for (int q = 0; q < nj; q++) if (joint[q] == n->st[e]) isj = 1;
            if (ex != dx || ey != dy || isj) break;
            e++;
        }
        long me = n->st[e] % NN;
        fprintf(out, "SEG %d %d %.0f %.0f %.0f %.0f %.0f\n", n->code, (int)(a / NN), (ma % NX) * PITCH, (ma / NX) * PITCH,
                (me % NX) * PITCH, (me / NX) * PITCH, 2 * hw);
        (*segs)++;
    }
    free(vm); free(vlo); free(vhi); free(joint);
}

int main(int argc, char **argv)
{
    for (int a = 1; a + 1 < argc; a += 2) {
        if (!strcmp(argv[a], "--iterations")) MAXIT = atoi(argv[a + 1]);
        else if (!strcmp(argv[a], "--seconds")) TLIMIT = atof(argv[a + 1]);
        else if (!strcmp(argv[a], "--pf")) PF0 = (float)atof(argv[a + 1]);
        else if (!strcmp(argv[a], "--pf-growth")) PFM = (float)atof(argv[a + 1]);
        else if (!strcmp(argv[a], "--history")) HF = (float)atof(argv[a + 1]);
    }
    for (int a = 1; a < argc; a++) if (!strcmp(argv[a], "--outer-vias-only")) OUTER_VIAS = 1;
    double t0 = now();
    read_input(stdin);
    if (!NN || !outline.n) { fprintf(stderr, "no grid or outline\n"); return 1; }
    raster_fixed();
    terminals();
    long T = NL * NN;
    oc_t = xmalloc(2 * T); oc_w = xmalloc(2 * T); oc_v = xmalloc(2 * T); oc_h = xmalloc(2 * NN);
    gs_t = xmalloc(4 * T); gs_w = xmalloc(4 * T); gs_v = xmalloc(4 * T); gs_h = xmalloc(4 * NN);
    hist = xmalloc(sizeof(float) * T);
    G = xmalloc(sizeof(float) * T); VS = xmalloc(4 * T); CAME = xmalloc(T); TS = xmalloc(4 * T); TPAD = xmalloc(sizeof(int) * T);
    int *order = xmalloc(sizeof(int) * nnets), norder = 0, noterm = 0;
    for (int k = 0; k < nnets; k++)
        if (nets[k].routable && nets[k].npads > 1) order[norder++] = k;
    for (int k = 0; k < npads; k++) if (nets[pads[k].net].routable && !pads[k].nterm) noterm++;
    span_of = xmalloc(sizeof(int) * nnets);
    for (int q = 0; q < norder; q++) {
        Net *n = &nets[order[q]];
        int x0 = NX, y0 = NY, x1 = 0, y1 = 0;
        for (int k = 0; k < n->npads; k++) {
            Pad *p = &pads[n->pads[k]];
            if (p->bx0 < x0) x0 = p->bx0;
            if (p->by0 < y0) y0 = p->by0;
            if (p->bx1 > x1) x1 = p->bx1;
            if (p->by1 > y1) y1 = p->by1;
        }
        span_of[order[q]] = (x1 - x0) + (y1 - y0);
    }
    qsort(order, norder, sizeof(int), cmp_size);
    fprintf(stderr, "grid %dx%d x %d layers, %d nets to route, %d pads, %d fixed shapes, %d holes, %d pads with no free grid point; set up in %.1f s\n",
            NX, NY, NL, norder, npads, nshapes, nholes, noterm, now() - t0);

    int it, total = 0, best = -1, best_it = 0, timed_out = 0;
    float pf = PF0;
    for (it = 0; it < MAXIT; it++) {
        int rerouted = 0;
        for (int q = 0; q < norder; q++) {
            Net *n = &nets[order[q]];
            if (it > 0 && !n->conflicts && !n->open) continue;
            stamp_net(n, -1);
            route_net(n, pf, 0);
            stamp_net(n, +1);
            rerouted++;
        }
        total = 0;
        int nconf = 0, open = 0;
        for (int q = 0; q < norder; q++) {
            Net *n = &nets[order[q]];
            n->conflicts = conflicts_of(n, 1);
            total += n->conflicts;
            nconf += n->conflicts > 0;
            open += n->open;
        }
        fprintf(stderr, "round %2d  pf %8.0f  rerouted %3d  nets in conflict %3d  conflicting points %6d  open %3d  %.0f s, %ld expansions\n",
                it, pf, rerouted, nconf, total, open, now() - t0, expansions);
        if (best < 0 || total < best) { best = total; best_it = it; }
        if (!total || it - best_it >= STALL) break;
        if (now() - t0 > TLIMIT) { timed_out = 1; break; }   /* reported: a result the clock ended depends on the machine */
        pf = pf * PFM < PF_MAX ? pf * PFM : PF_MAX;
    }
    /* what still conflicts: take out the worst net until none does, then try those again with conflicts forbidden */
    int taken = 0, back = 0;
    for (;;) {
        int worst = -1;
        float wc = 0;
        for (int q = 0; q < norder; q++) {
            Net *n = &nets[order[q]];
            if (n->failed) continue;
            n->conflicts = conflicts_of(n, 0);
            float w = n->conflicts * (1.0f - n->crit);      /* a delay-critical net is taken out last */
            if (w > wc) { wc = w; worst = order[q]; }
        }
        if (worst < 0) break;
        stamp_net(&nets[worst], -1);
        nets[worst].nst = 0;
        nets[worst].failed = 1;
        taken++;
    }
    for (int q = 0; q < norder; q++) {
        Net *n = &nets[order[q]];
        if (!n->failed) continue;
        route_net(n, 1.0f, 1);
        stamp_net(n, +1);
        if (n->open < n->npads - 1) back++;
    }
    int final = 0, open = 0, ncrit = 0;
    for (int q = 0; q < norder; q++) { final += conflicts_of(&nets[order[q]], 0); open += nets[order[q]].open; ncrit += nets[order[q]].crit > 0; }
    long segs = 0, vias = 0;
    for (int q = 0; q < norder; q++) {
        Net *n = &nets[order[q]];
        emit_net(n, stdout, &segs, &vias);
        if (n->open) printf("OPEN %d %d\n", n->code, n->open);
    }
    int conns = 0;
    for (int q = 0; q < norder; q++) {
        Net *n = &nets[order[q]];
        int g = 0;
        for (int k = 0; k < n->npads; k++) {
            int seen = 0;
            for (int j = 0; j < k; j++) if (same_group(&pads[n->pads[j]], &pads[n->pads[k]])) seen = 1;
            g += !seen;
        }
        conns += g - 1;
    }
    printf("STAT nets %d\nSTAT connections %d\nSTAT open %d\nSTAT rounds %d\nSTAT conflicts_left %d\n"
           "STAT nets_taken_out %d\nSTAT nets_put_back %d\nSTAT segments %ld\nSTAT vias %ld\nSTAT seconds %.0f\nSTAT pads_with_no_free_grid_point %d\n"
           "STAT stopped_by_time_limit %d\nSTAT critical_nets %d\n",
           norder, conns, open, it + 1, final, taken, back, segs, vias, now() - t0, noterm, timed_out, ncrit);
    fprintf(stderr, "done: %d of %d connections open, %d conflicts left, %d nets taken out and %d partly put back, %.0f s\n",
            open, conns, final, taken, back, now() - t0);
    return final ? 3 : 0;
}

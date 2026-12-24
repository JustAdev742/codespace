// The impact solver: a step of a car, or of several cars in contact, cut into short explicit substeps.
//
// While something is being crushed nearly every member yields, flips between tension and compression and touches something
// new within a fraction of a millisecond. An implicit step has to find its way through all of that by iteration. Short
// explicit substeps simply follow it, at the cost of one iteration for the whole step, and they add no damping of their own.
//
// Scheme: leapfrog in the form drift - kick - drift (Hairer, Lubich & Wanner, Geometric Numerical Integration, 2006, I.1.4).
// It is symplectic and reversible: the energy error stays bounded and falls with the square of the substep. Forces act in
// pairs on the momenta, so linear momentum is kept to rounding; rotating parts carry their angular momentum, which keeps
// that exact as well. Substeps must resolve the fastest vibration, which Structure::limit() takes care of.
//
// Work is booked with the mean of the velocities before and after each kick, which is exactly what the kick does to the
// kinetic energy.
#include "solve.h"
#include "hitch.h"

namespace sh {

namespace {

// ---- four elements at once ------------------------------------------------------------------------------------

SH_INLINE f4q operator*(const f4q& a, const f4q& b) {
  return {a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w, a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z};
}
SH_INLINE f4q conj(const f4q& q) { return {-q.x, -q.y, -q.z, q.w}; }
SH_INLINE f4q unit(const f4q& q) { const f4 i = splat(1) / sqrt4(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w); return {q.x * i, q.y * i, q.z * i, q.w * i}; }
SH_INLINE f4q pick(f4 m, const f4q& a, const f4q& b) { return {select4(m, a.x, b.x), select4(m, a.y, b.y), select4(m, a.z, b.z), select4(m, a.w, b.w)}; }
SH_INLINE f4v3 axisY(const f4q& q) { const f4 t = splat(2); return {t * (q.x * q.y - q.w * q.z), splat(1) - t * (q.x * q.x + q.z * q.z), t * (q.y * q.z + q.w * q.x)}; }
SH_INLINE f4v3 axisZ(const f4q& q) { const f4 t = splat(2); return {t * (q.x * q.z + q.w * q.y), t * (q.y * q.z - q.w * q.x), splat(1) - t * (q.x * q.x + q.y * q.y)}; }

using RowField = float (NodeRow::*)[4];
SH_INLINE f4q gather(const NodeRow* r, const int16_t* i, RowField f) {
  f4 a = load4(r[i[0]].*f), b = load4(r[i[1]].*f), c = load4(r[i[2]].*f), d = load4(r[i[3]].*f); transpose4(a, b, c, d); return {a, b, c, d};
}
SH_INLINE f4v3 xyz(const f4q& q) { return {q.x, q.y, q.z}; }
SH_INLINE void scatter(NodeRow* r, const int16_t* i, RowField f, const f4v3& v) {
  f4 a = v.x, b = v.y, c = v.z, d = zero4(); transpose4(a, b, c, d);
  store4(r[i[0]].*f, load4(r[i[0]].*f) + a); store4(r[i[1]].*f, load4(r[i[1]].*f) + b); store4(r[i[2]].*f, load4(r[i[2]].*f) + c); store4(r[i[3]].*f, load4(r[i[3]].*f) + d);
}

// Turns a section frame by `twist`, then by the smallest rotation after which the chord e has the elastic part (ez, ey) of the
// bending measures. The same as beamFlow(), for four elements. Returns the hinge angle.
SH_INLINE f4 flowEnd(f4q& out, const f4q& sec, const f4v3& X, const f4v3& Y, const f4v3& Z, const f4v3& e, f4 ez, f4 ey, const f4v3& twist, f4 mask) {
  const f4 l2 = ey * ey + ez * ez, over = lt(splat(0.81f), l2), c0 = select4(over, splat(0.9f) / sqrt4(max4(l2, splat(1e-12f))), splat(1)); ey = ey * c0; ez = ez * c0;
  const f4v3 h = twist * splat(0.5f), t0 = X * sqrt4(splat(1) - ey * ey - ez * ez) + Y * ey + Z * ez, t = t0 + cross(h, t0 + cross(h, t0)) * (splat(2) / (splat(1) + dot(h, h))), x = cross(t, e); const f4 c = max4(splat(1) + dot(t, e), splat(1e-3f));
  const f4q turn = f4q{x.x, x.y, x.z, c} * f4q{h.x, h.y, h.z, splat(1)};
  out = unit(turn * sec);
  return select4(mask, splat(2) * sqrt4(dot(x, x)) / max4(c, splat(0.5f)), zero4());
}

// Deformation, stress, flow and end forces of four elements. Kinematics as in beamDeform(), strength as in beamReturn().
// Spring and damper of the material sit side by side, in series with the part that flows: s = C (d - p) + beta C (r - p / h).
// The work of the damping in one substep is known at the next, when both velocities are; `last` asks for that alone.
constexpr float kThinnest = 0.01f;             // a member is never crushed to less than this [m]
constexpr float kFrameSpring = 1.2e6f, kOwnSpring = 2.5e6f;     // between members of two cars, and between parts of one, for a car of 1300 kg [N/m]
constexpr float kBlockSpring = 0.25f, kBlockDamper = 0.35f;      // of a block, over what would stop its ends within a substep
SH_INLINE f4 sq4(f4 a) { return a * a; }
// exp(-x) for x >= 0, within 0.3 % as long as it is more than 0.02.
SH_INLINE f4 fall4(f4 x) { const f4 z = x * splat(1 / 16.0f), p = splat(1) + z * (splat(1) + z * (splat(0.5f) + z * splat(1 / 6.0f))); return splat(1) / sq4(sq4(sq4(sq4(p)))); }

// A short member resists its ends moving sideways with 12 EI / L^3, more than an explicit step can follow once it has folded up.
// The share of the bending stiffness it may keep for (w h)^2 < 1, or for no more than it had in full length.
// iR, iR0: 1 / length now and unfolded, soft: share left so far, iM: inverse mass of both ends.
SH_INLINE f4 bendRoom(f4 ya, f4 yb, f4 yc, f4 za, f4 zb, f4 zc, f4 soft, f4 iR, f4 iR0, f4 iM, f4 jA, f4 jB, float h) {
  const f4 side = max4(ya + yb + yc + yc, za + zb + zc + zc) * iM, turn = max4(ya, za) * jA + max4(yb, zb) * jB, most = max4(splat(1 / (h * h)), (side * iR0 * iR0 + turn) / soft);
  return min4(splat(1), most / max4(side * iR * iR + turn, splat(1e-6f)));
}

void beamsForce(BeamBatch& B, NodeRow* nr, float beta_, float h_, bool first, bool last) {
  const f4 one = splat(1), half = splat(0.5f), beta = splat(beta_), h = splat(h_);
  const f4v3 pa = xyz(gather(nr, B.a, &NodeRow::p)), pb = xyz(gather(nr, B.b, &NodeRow::p)); const f4q na = gather(nr, B.a, &NodeRow::q), nb = gather(nr, B.b, &NodeRow::q), fa = na * B.qa, fb = nb * B.qb;
  const f4v3 va = xyz(gather(nr, B.a, &NodeRow::v)), vb = xyz(gather(nr, B.b, &NodeRow::v)), wa = xyz(gather(nr, B.a, &NodeRow::w)), wb = xyz(gather(nr, B.b, &NodeRow::w));
  const f4v3 Ay = axisY(fa), Az = axisZ(fa), By = axisY(fb), Bz = axisZ(fb), c = pb - pa;
  // Ends that moved past each other change side; ends that swept round each other at a distance do not.
  const f4v3 went = c - B.c, past = cross(c, B.c); const f4 through = lt(dot(past, past), splat(0.1f) * min4(dot(c, c), dot(B.c, B.c)) * dot(went, went));
  B.side = select4(and4(lt(dot(c, B.c), zero4()), through), -B.side, B.side); B.c = c;
  const f4 L = B.side * sqrt4(max4(dot(c, c), splat(1e-10f))), iL = one / L; const f4v3 e = c * iL, dv = vb - va, dw = wb - wa;
  const f4 full = B.L0 + B.fold, stub = max4(splat(0.3f) * full - B.L0, zero4()), iR = B.side / sqrt4(L * L + stub * stub); const f4v3 er = c * iR;      // see beamDeform()
  const f4 ay = dot(er, Ay), az = dot(er, Az), by = dot(er, By), bz = dot(er, Bz);
  const f4v3 t = (cross(By, Az) - cross(Bz, Ay)) * half, p2 = (Az - er * az) * iR, p3 = (er * ay - Ay) * iR, p4 = (Bz - er * bz) * iR, p5 = (er * by - By) * iR;
  const f4v3 t2 = cross(Az, er), t3 = cross(er, Ay), t4 = cross(Bz, er), t5 = cross(er, By);
  const f4 d[6] = {L - B.L0, half * (dot(Az, By) - dot(Ay, Bz)), az, -ay, bz, -by};
  const f4 r[6] = {dot(e, dv), dot(t, dw), dot(p2, dv) + dot(t2, wa), dot(p3, dv) + dot(t3, wa), dot(p4, dv) + dot(t4, wb), dot(p5, dv) + dot(t5, wb)};
  auto law = [&](const f4* x, f4* o) { o[0] = B.ka * x[0]; o[1] = B.kt * x[1]; o[2] = B.ya * x[2] + B.yc * x[4]; o[4] = B.yc * x[2] + B.yb * x[4]; o[3] = B.za * x[3] + B.zc * x[5]; o[5] = B.zc * x[3] + B.zb * x[5]; };
  f4 heat = zero4(); for (int i = 0; i < 6; ++i) heat = heat + B.damp[i] * ((B.rate[i] + r[i]) * half * h - B.flow[i]);
  B.heat = B.heat + heat; if (last) return;
  f4 s[6], was[6], *damp = B.damp; for (int i = 0; i < 6; ++i) was[i] = B.s[i] - damp[i];
  law(d, s); law(r, damp); for (int i = 0; i < 6; ++i) { damp[i] = damp[i] * (i ? beta : B.beta); s[i] = s[i] + damp[i]; B.rate[i] = r[i]; B.flow[i] = zero4(); }

  // Folded shut, a member is a block of the same metal with a thicker section, as in beamLimits(). It is too stiff for an
  // explicit step, so it gets the stiffest spring that the step allows and a damper that takes the bounce out of it.
  const f4 open = lt(zero4(), B.room), stuck = and4(andnot4(open, lt(d[0], zero4())), lt(zero4(), s[0])); s[0] = andnot4(stuck, s[0]); damp[0] = select4(stuck, zero4() - B.ka * d[0], damp[0]);
  const f4 floor = splat(kThinnest), thin = (B.L0 + max4(min4(L, B.L0), floor)) * half, block = select4(le(B.L0, floor), splat(1e12f), B.Nt * full / thin);
  const f4 solid = select4(open, max4(B.Nc, min4(block, max4(-B.s[0], zero4()) + B.stop * max4(-r[0], zero4()))), block);      // in the substep in which it shuts: no more than stops its ends
  const f4 N = select4(lt(s[0], zero4()), select4(open, B.Nc, solid), B.Nt), wN = one / (N * N);
  auto use = [&](f4& f0, f4& f1) { const f4 both = s[0] * s[0] * wN + s[1] * s[1] * B.wT; f0 = both + s[2] * s[2] * B.wYa + s[3] * s[3] * B.wZa; f1 = both + s[4] * s[4] * B.wYb + s[5] * s[5] * B.wZb; };
  f4 f0, f1; use(f0, f1); const f4 yields = lt(one, max4(f0, f1));
  if (any(yields)) {
    // Cutting planes: each pass brings the end that is worst off back to its surface along the normal (Simo & Hughes 1998,
    // section 3.6). One pass is exact when a single force acts.
    f4 dp[6], x[6]; for (int i = 0; i < 6; ++i) { dp[i] = zero4(); x[i] = d[i] + r[i] * (i ? beta : B.beta); }      // plastic and elastic part of the deformation
    for (int pass = 0; pass < 6; ++pass) {
      const f4 first = le(f1, f0), g = max4(f0, f1), over = lt(splat(1.0005f), g); if (!any(over)) break;
      const f4 n[6] = {s[0] * wN, s[1] * B.wT, and4(first, s[2] * B.wYa), and4(first, s[3] * B.wZa), andnot4(first, s[4] * B.wYb), andnot4(first, s[5] * B.wZb)};
      f4 q[6], nq = zero4(); law(n, q); for (int i = 0; i < 6; ++i) nq = nq + n[i] * q[i];
      const f4 lam = and4(over, (g - sqrt4(g)) / max4(nq, splat(1e-30f)));
      for (int i = 0; i < 6; ++i) { s[i] = s[i] - lam * q[i]; x[i] = x[i] - lam * n[i]; dp[i] = dp[i] + lam * n[i]; }
      use(f0, f1);
    }
    const f4 fit = one / sqrt4(max4(max4(f0, f1), one)), share = h / (h + beta), share0 = h / (h + B.beta); f4 work = zero4();
    for (int i = 0; i < 6; ++i) { s[i] = s[i] * fit; dp[i] = (dp[i] + x[i] * (one - fit)) * (i ? share : share0); }
    // Shut on the way: the mean force over the path, the last part of which presses on the block.
    const f4 rest = and4(open, max4(-B.room - dp[0], zero4())); s[0] = s[0] * (one + rest / max4(-dp[0], splat(1e-9f)) * (solid / B.Nc - one));
    for (int i = 0; i < 6; ++i) x[i] = d[i] - dp[i];
    // A short member whose ends swing past each other turns by more in a substep than its rate tells. No spring keeps more
    // than it can hold: what is over flows as well.
    f4 el[6]; law(x, el); const f4 g0 = el[2] * el[2] * B.wYa + el[3] * el[3] * B.wZa, g1 = el[4] * el[4] * B.wYb + el[5] * el[5] * B.wZb, most = one / sqrt4(max4(max4(g0, g1), one));
    x[0] = min4(max4(x[0], zero4() - N / B.ka), N / B.ka); dp[0] = d[0] - x[0]; for (int i = 2; i < 6; ++i) { x[i] = x[i] * most; dp[i] = d[i] - x[i]; }
    // The flow happened between the last evaluation and this one, against the mean of the two elastic stresses.
    law(x, damp); for (int i = 0; i < 6; ++i) { B.flow[i] = dp[i]; work = work + (first ? s[i] : s[i] + half * (was[i] - damp[i])) * dp[i]; damp[i] = s[i] - damp[i]; }
    const f4v3 tw = t * (half * dp[1] / max4(dot(t, t), splat(0.1f))); const f4 longer = iL / iR; const f4v3 Ax = cross(Ay, Az), Bx = cross(By, Bz);
    f4q ga, gb; B.turnA = B.turnA + flowEnd(ga, fa, Ax, Ay, Az, e, x[2] * longer, zero4() - x[3] * longer, tw, yields);
    B.turnB = B.turnB + flowEnd(gb, fb, Bx, By, Bz, e, x[4] * longer, zero4() - x[5] * longer, f4v3{} - tw, yields);
    // What the two turns have twisted the sections against each other is taken back, half each about the chord.
    const f4v3 Gy = axisY(ga), Gz = axisZ(ga), Hy = axisY(gb), Hz = axisZ(gb); f4 sn = half * (dot(Gz, Hy) - dot(Gy, Hz)), cs = half * (dot(Gy, Hy) + dot(Gz, Hz)); const f4 size = sqrt4(sn * sn + cs * cs), fine = lt(splat(1e-3f), size);
    const f4 il = one / max4(size, splat(1e-3f)), want = max4(min4(x[1] * il, splat(0.9f)), splat(-0.9f)), cw = sqrt4(one - want * want); { const f4 s0 = sn * il, c0 = cs * il; sn = s0 * cw - c0 * want; cs = c0 * cw + s0 * want; }
    for (int k = 0; k < 2; ++k) { const f4 r = one / sqrt4(max4((one + cs) * (one + cs) + sn * sn, splat(1e-12f))); cs = select4(fine, (one + cs) * r, one); sn = and4(fine, sn * r); }
    B.qa = pick(yields, unit(conj(na) * (f4q{e.x * sn, e.y * sn, e.z * sn, cs} * ga)), B.qa); B.qb = pick(yields, unit(conj(nb) * (f4q{zero4() - e.x * sn, zero4() - e.y * sn, zero4() - e.z * sn, cs} * gb)), B.qb);
    B.L0 = max4(B.L0 + dp[0], floor); B.fold = max4(B.fold - dp[0], zero4()); B.room = max4(B.room + min4(dp[0], zero4()), zero4());
    const f4 shut = andnot4(lt(zero4(), B.room), lt(zero4(), B.fold)); if (any(shut)) {
      const f4 k = select4(shut, max4(B.k0, min4(B.k0 * sq4((B.L0 + B.fold) / B.L0), splat(kBlockSpring) * B.stop / h)), B.ka), el0 = L - B.L0, q0 = one - B.ka / k;      // the same force, held by the stiffer spring
      B.heat = B.heat + half * B.ka * el0 * el0 * q0; B.L0 = B.L0 + el0 * q0; B.fold = B.fold - el0 * q0; B.ka = k; B.beta = select4(shut, splat(kBlockDamper) * B.stop / k, B.beta);
    }
    // Folds and hinges give way as they form, over a few millimetres and degrees: see beamLimits(). Not once a step, in which a
    // fast crash folds a member by several centimetres at the force of its first peak.
    const auto hinge = [&](f4 turn) { const f4 k = (B.left + (one - B.left) * fall4(turn * B.fades)) * (one + B.hard * turn / (turn + splat(0.02f))); return one / (k * k); };
    const f4 ha = hinge(B.turnA), hb = hinge(B.turnB); B.wYa = select4(yields, B.iMy2 * ha, B.wYa); B.wYb = select4(yields, B.iMy2 * hb, B.wYb); B.wZa = select4(yields, B.iMz2 * ha, B.wZa); B.wZb = select4(yields, B.iMz2 * hb, B.wZb);
    B.Nc = select4(yields, B.Nm * (one + B.peak * fall4(splat(kUnpeak) * B.fold / (B.L0 + B.fold))), B.Nc);
    // The folded section loses bending stiffness, and what it held with it: see BeamState::soft.
    const f4 left = B.L0 / (B.L0 + B.fold), down = min4(B.soft, max4(left * left, splat(0.09f))), q0 = down / B.soft, q = select4(yields, q0 * bendRoom(B.ya * q0, B.yb * q0, B.yc * q0, B.za * q0, B.zb * q0, B.zc * q0, down, iR, one / (B.L0 + B.fold), one / (h * B.stop), B.jA, B.jB, h_), one); B.soft = B.soft * q;
    B.ya = B.ya * q; B.yb = B.yb * q; B.yc = B.yc * q; B.za = B.za * q; B.zb = B.zb * q; B.zc = B.zc * q;
    B.work = B.work + work + (one - q) * half * most * (x[2] * el[2] + x[3] * el[3] + x[4] * el[4] + x[5] * el[5]);
  }
  const f4v3 f = e * s[0] + p2 * s[2] + p3 * s[3] + p4 * s[4] + p5 * s[5], tw = t * s[1]; const f4v3 none{zero4(), zero4(), zero4()};
  scatter(nr, B.a, &NodeRow::f, f); scatter(nr, B.b, &NodeRow::f, none - f); scatter(nr, B.a, &NodeRow::t, tw - t2 * s[2] - t3 * s[3]); scatter(nr, B.b, &NodeRow::t, none - tw - t4 * s[4] - t5 * s[5]);
  B.f = B.f + f; for (int i = 0; i < 6; ++i) B.s[i] = s[i];
}

SH_INLINE void put(f4& x, int lane, float v) { std::memcpy((char*)&x + 4 * lane, &v, 4); }      // one lane in memory: writing all four back would make the processor wait
SH_INLINE float lane(const f4& x, int i) { float v; std::memcpy(&v, (const char*)&x + 4 * i, 4); return v; }

// ---- contacts ---------------------------------------------------------------------------------------------------

}  // namespace
// A moving body of the world that cars touch in this step. It gives way to them from substep to substep; the host learns the whole
// impulse afterwards and moves the body by it.
struct HostBody {
  int32_t id = -1, busy = 0, now = 0; float im = 0; m3 W; v3 v, w, dv, dw, f, t;      // inverse mass and inertia; change of velocity since the step began and in the last substep; force and torque in this one
  v3 at(v3 arm) const { return v + cross(w, arm); }
  v3 mean(v3 arm) const { return at(arm) - (dv + cross(dw, arm)) * 0.5f; }       // over the last kick
};
namespace {

// Inverse of the mass that one side of a contact feels, an upper bound. Contacts that share a body share
// its mass as well, or together they would do more than stop it.
struct Light { float n = 0, any = 0; };                        // against a push along n, and in any direction
Light operator+(Light a, Light b) { return {a.n + b.n, a.any + b.any}; }
Light lightness(const ContactSide& s, ImpactBody* b, v3 n) {
  Light o; for (int i = 0; i < s.n; ++i) { ImpactBody& q = b[s.blk[i]]; ++q.now; const float w = absf(s.w[i]) * (float)maxi(q.busy, 1); const v3 a = cross(s.r[i], n); o.n += w * (q.im + (q.round ? len2(a) * q.ij : dot(a, q.W * a))); o.any += w * (q.im + len2(s.r[i]) * q.ij); }
  return o;
}

void sideBusy(const ContactSide& s, ImpactBody* b) { for (int i = 0; i < s.n; ++i) ++b[s.blk[i]].busy; }      // one more than in the last substep
Light lightness(HostBody& q, v3 r, v3 n) {
  const v3 a = cross(r, n); ++q.now; const float share = (float)maxi(q.busy, 1), tr = q.W.c0.x + q.W.c1.y + q.W.c2.z; return {share * (q.im + dot(a, q.W * a)), share * (q.im + len2(r) * tr)};
}

// Force of a contact pressed in by -x0 whose sides part at v. light: inverse mass of the pair. Damper and friction can at
// most bring the two sides to rest within a few substeps.
void pushApart(Contact& c, v3 v, Light light, float h) {
  c.el = c.fn = c.give = c.set = 0; c.F = {0, 0, 0}; float e = -c.x0; if (e <= 0) return;
  const float most = 0.4f / (h * h * light.n), k = minf(c.k, most), hard = minf(c.hard, most - k), stop = 0.4f / (h * light.n), grab = 0.4f / (h * light.any), vn = dot(v, c.n);
  // A spring of another stiffness holds the same energy at another depth. Energies belong to the moment of the velocities, half a
  // substep ago: seen from here, every change of stiffness while a blow comes in would leave a little more in the spring than went into it.
  if (const float half = 0.5f * h * vn, then = e + half; c.was > 0 && then > 0 && (k != c.was || hard != c.wasHard)) { e = Contact::depthOf(Contact::energyAt(then, c.was, c.wasHard, c.from), k, hard, c.from) - half; c.x0 = -e; }
  c.was = k; c.wasHard = hard; if (e <= 0) return;
  if (k * e > c.Fy && c.room > 0) { c.give = minf(e - c.Fy / k, c.room); c.room -= c.give; c.x0 += c.give; e -= c.give; }
  // Metal that has been pressed together yields under its surface and does not hand the blow back: on the way out the load falls
  // kSpring times as fast as it came (Walton & Braun 1986, https://doi.org/10.1122/1.549893), down to what a part bears without yielding.
  if (const float end = k * e + hard * maxf(e - c.from, 0.0f); vn > 0 && end > c.firm) {
    float back = minf((kSpring - 1) * vn * h, e); if (k * (e - back) + hard * maxf(e - back - c.from, 0.0f) < c.firm) back = maxf(e - (hard > 0 && c.firm > k * c.from ? (c.firm + hard * c.from) / (k + hard) : c.firm / k), 0.0f);
    c.set = Contact::energyAt(e, k, hard, c.from) - Contact::energyAt(e - back, k, hard, c.from); e -= back; c.x0 += back;
  }
  float damp = c.damp; c.el = k * e; if (e > c.from) { c.el += hard * (e - c.from); damp += 0.8f * std::sqrt(hard / light.n); }      // such a blow is mostly inelastic
  // The force acts over half the travel before and half the travel after this moment. Where a side only touches down or lets go on
  // the way, the spring works over the part in touch alone, or it would give more than it held.
  if (const float way = absf(vn) * h; way > e) c.el *= 0.5f + 0.5f * e / way;
  c.fn = maxf(c.el - minf(damp, stop) * vn, 0.0f);
  const v3 vt = v - c.n * vn; const float vs = len(vt);
  c.F = c.n * c.fn; if (vs > 1e-6f) c.F -= vt * (minf(c.mu * c.fn, grab * vs) / vs);
}
void book(Ledger& led, const Contact& c, v3 v, float h) {      // v: mean relative velocity over the kick
  const float vn = dot(v, c.n), e = c.Fy * c.give;
  led.contactDamping -= (double)(c.fn - c.el) * vn * h; led.contactSpring -= (double)c.el * vn * h + e + c.set; led.contactFriction -= (double)dot(c.F - c.n * c.fn, v) * h; led.plastic += e + c.set;
}
void spread(Vec6* g, const ContactSide& s, v3 f) {
  for (int i = 0; i < s.n; ++i) { float* o = g[s.blk[i]].v; const v3 q = f * s.w[i], t = cross(s.r[i], q); o[0] += q.x; o[1] += q.y; o[2] += q.z; o[3] += t.x; o[4] += t.y; o[5] += t.z; }
}
SH_INLINE float rowRate(const Row& r, const Vec6* u) { float q = 0; for (int i = 0; i < r.n; ++i) q += hsum(load4(r.J[i].v) * load4(u[r.blk[i]].v) + load4(r.J[i].v + 4) * load4(u[r.blk[i]].v + 4)); return q; }
SH_INLINE void rowPush(const Row& r, float f, Vec6* g) { const f4 k = splat(f); for (int i = 0; i < r.n; ++i) { float* x = g[r.blk[i]].v; store4(x, load4(x) + load4(r.J[i].v) * k); store4(x + 4, load4(x + 4) + load4(r.J[i].v + 4) * k); } }

}  // namespace

// ---- one car -----------------------------------------------------------------------------------------------------------

void Vehicle::beamsLoad() {
  const Structure& F = m->frame; nTouched = 0; for (int i = 0; i < F.nodes.n; ++i) rowIx[i] = -1;
  auto row = [&](int n) { if (rowIx[n] < 0) { rowIx[n] = (int16_t)nTouched; touched[nTouched++] = (int16_t)n; } return rowIx[n]; };
  batch.n = (nLive + 3) / 4; rows.n = F.nodes.n + 2; const int16_t idle = (int16_t)F.nodes.n;       // two more rows for empty places
  // Structure::limit() fits the members to the substep as they are built. A crash may bring them into line, so that they add up
  // in one direction, or fold them up, and a short member resists its ends moving sideways far more than a long one: see pull.h.
  std::memset((void*)pull.d, 0, sizeof(Pull) * (size_t)ib.n); v3 at[BlockSys::kMaxN]; for (int i = 0; i < F.nodes.n; ++i) { const NodeState& N = node[i]; at[i] = N.cluster < 0 ? N.b.p : nodeWorld(i).p; }
  for (int q = 0; q < nLive; ++q) {
    const BeamDef& D = F.beams[live[q]]; const BeamState& S = beam[live[q]]; const BeamStiffness& k = D.k; const v3 c = at[D.b] - at[D.a]; const float l2 = maxf(len2(c), 1e-6f), iL = 1 / std::sqrt(l2), iR = 1 / std::sqrt(l2 + sq(stubOf(S)));
    addPulls(pull[nodeBlk[D.a]], pull[nodeBlk[D.b]], k, S.soft, c * iL, iR);
  }
  for (const SuspRow& a : ap) for (int i = 0; i < a.r.n; ++i) if (const int b = a.r.blk[i]; ib[b].round && b != flexBlk) addSpring(pull[b], a.r.J[i].lin(), a.r.J[i].ang(), a.kh / wk.h, ib[b].im, ib[b].ij, len2(a.r.J[i].ang()) * ib[b].ij);
  for (int b = 0; b < ib.n; ++b) pull[b].t[0] = ib[b].round ? topOf(pull[b], ib[b].im, ib[b].ij) : topOf(pull[b], 1);
  auto pulled = [&](int n) { const int b = nodeBlk[n]; const float r2 = node[n].cluster < 0 ? 0.0f : len2(node[n].b.p - s->cl[node[n].cluster].ref); return ib[b].round ? pull[b].t[0] : pull[b].t[0] * (ib[b].im + r2 * ib[b].ij); };
  NodeRow blank{}; blank.q[3] = 1; rows[idle] = rows[idle + 1] = blank; rows[idle + 1].p[0] = 1;
  for (int k = 0; k < batch.n; ++k) {
    BeamBatch& B = batch[k]; std::memset((void*)&B, 0, sizeof B); B.n = mini(4, nLive - 4 * k);
    for (int l = 0; l < 4; ++l) {
      if (l >= B.n) { B.a[l] = idle; B.b[l] = (int16_t)(idle + 1); B.id[l] = -1; put(B.qa.w, l, 1); put(B.qb.w, l, 1); put(B.L0, l, 1); put(B.soft, l, 1); put(B.side, l, 1); put(B.c.x, l, 1); put(B.room, l, 1); put(B.Nt, l, 1); put(B.Nc, l, 1); continue; }
      const int id = live[4 * k + l]; const BeamDef& D = F.beams[id]; BeamState& S = beam[id]; B.id[l] = (int16_t)id; B.a[l] = row(D.a); B.b[l] = row(D.b);
      const v3 c = at[D.b] - at[D.a]; const ImpactBody &ba = ib[nodeBlk[D.a]], &bb = ib[nodeBlk[D.b]]; BeamStiffness K = stiffnessOf(D, S);
      if (S.fold > 0) {                                                        // its ends may have been part of something heavier before
        const float keep = lane(bendRoom(splat(K.ya), splat(K.yb), splat(K.yc), splat(K.za), splat(K.zb), splat(K.zc), splat(S.soft), splat(1 / std::sqrt(len2(c) + sq(stubOf(S)))), splat(1 / (S.L0 + S.fold)), splat(ba.im + bb.im), splat(ba.ij), splat(bb.ij), wk.sub), 0);
        if (keep < 1) { const double was = beamStored(id); S.soft *= keep; s->led.material += was - beamStored(id); K = stiffnessOf(D, S); }
      }
      const BeamLimits q = beamLimits(D, S); float share;
      { // A member in line with too many others gets a softer spring, which takes over what the stiffer one held. So does one that has folds,
        // until they are shut: a block does not spring.
        const float most = sq(kStable / wk.sub), springy = 1 / (1 + D.springs * S.fold * D.k.a / D.Nc); share = minf(1.0f, most / (pulled(D.a) + pulled(D.b))); const float hard = S.fold > 0 && S.hard > 1 ? S.hard : S.fold > 0 && q.room <= 0 ? minf(S.hard, share) : minf(share, springy);
        const float bends = maxf(K.ya + K.yb + 2 * K.yc, K.za + K.zb + 2 * K.zc) * (ba.im + bb.im) / (len2(c) + sq(stubOf(S))) + maxf(K.ya, K.za) * ba.ij + maxf(K.yb, K.zb) * bb.ij;
        if (S.fold > 0 && share < 1 && bends > 0.1f * most) { const double was = beamStored(id); S.soft *= maxf(share, 0.1f * most / bends); s->led.material += was - beamStored(id); K = stiffnessOf(D, S); }
        if (hard != S.hard) { const float x = len(c) - S.L0, to = x * std::sqrt(S.hard / hard); S.L0 += x - to; S.fold = maxf(S.fold - (x - to), 0.0f); S.hard = hard; K = stiffnessOf(D, S); }
      }
      // A block that is too stiff for this substep gets a softer spring, pressed in until it pushes as hard.
      const float stop = 1 / (wk.sub * (ba.im + bb.im)), k0 = maxf(minf(D.k.a, K.a), minf(K.a, kBlockSpring * stop / wk.sub)), x = len(c) - S.L0, N = K.a * x, shift = x * (1 - K.a / k0); s->led.material += 0.5 * (double)(N * x) * (1 - K.a / k0);
      put(B.qa.x, l, S.qa.x); put(B.qa.y, l, S.qa.y); put(B.qa.z, l, S.qa.z); put(B.qa.w, l, S.qa.w); put(B.qb.x, l, S.qb.x); put(B.qb.y, l, S.qb.y); put(B.qb.z, l, S.qb.z); put(B.qb.w, l, S.qb.w);
      put(B.c.x, l, c.x); put(B.c.y, l, c.y); put(B.c.z, l, c.z); put(B.side, l, 1); put(B.L0, l, S.L0 + shift); put(B.fold, l, S.fold - shift); put(B.soft, l, S.soft); put(B.room, l, q.room); put(B.turnA, l, S.turnA); put(B.turnB, l, S.turnB);
      put(B.ka, l, k0); put(B.k0, l, minf(D.k.a, maxf(K.a, D.k.a * share))); put(B.beta, l, q.room > 0 ? F.beta : kBlockDamper * stop / k0); put(B.kt, l, K.t); put(B.ya, l, K.ya); put(B.yb, l, K.yb); put(B.yc, l, K.yc); put(B.za, l, K.za); put(B.zb, l, K.zb); put(B.zc, l, K.zc);
      put(B.Nt, l, q.Nt); put(B.Nc, l, q.room > 0 ? q.Nc : D.Nc); put(B.Nm, l, D.Nc); put(B.peak, l, D.peak - 1); put(B.iMy2, l, 1 / sq(D.My)); put(B.iMz2, l, 1 / sq(D.Mz)); put(B.left, l, D.soften); put(B.fades, l, D.fades); put(B.hard, l, D.bends * D.harden); put(B.s[0], l, minf(N, 0.0f)); put(B.stop, l, stop); put(B.jA, l, ba.ij); put(B.jB, l, bb.ij); put(B.wT, l, 1 / sq(q.T)); put(B.wYa, l, 1 / sq(q.My[0])); put(B.wYb, l, 1 / sq(q.My[1])); put(B.wZa, l, 1 / sq(q.Mz[0])); put(B.wZb, l, 1 / sq(q.Mz[1]));
    }
  }
}

// Takes the elements back, books what they have absorbed, wakes structure that is about to be loaded and tears what is due.
void Vehicle::beamsStore() {
  const Structure& F = m->frame; const float dt = wk.dt;
  for (BeamBatch& B : batch) for (int l = 0; l < B.n; ++l) {
    const int id = B.id[l]; const BeamDef& D = F.beams[id]; BeamState& S = beam[id];
    S.qa = {lane(B.qa.x, l), lane(B.qa.y, l), lane(B.qa.z, l), lane(B.qa.w, l)}; S.qb = {lane(B.qb.x, l), lane(B.qb.y, l), lane(B.qb.z, l), lane(B.qb.w, l)};
    S.L0 = lane(B.L0, l); S.fold = lane(B.fold, l); 
    // The ends have moved on by half a substep since the last force; a member at its limit has flowed on with them.
    const float ka = lane(B.ka, l), side = lane(B.side, l), now = len(nodeWorld(D.b).p - nodeWorld(D.a).p); float x = side * now - S.L0, late = 0;
    { const float most = (x > 0 ? lane(B.Nt, l) : lane(B.room, l) > 0 ? lane(B.Nc, l) : lane(B.Nt, l) * (S.L0 + S.fold) / S.L0) / ka, dp = x - clampf(x, -most, most); if (S.L0 + dp > kThinnest) { late = absf(dp) * most * ka; x -= dp; S.L0 += dp; S.fold = maxf(S.fold - dp, 0.0f); } }
    S.hard = D.k.a > 0 ? ka / D.k.a : 1.0f;
    if (side < 0) { S.qa = S.qa * quat{0, 1, 0, 0}; S.qb = S.qb * quat{0, 1, 0, 0}; for (int i : {1, 3, 5}) S.rest[i] = -S.rest[i];      // the chord points the other way from now on
      const float to = maxf(now, kThinnest), y = now - to; s->led.material += 0.5 * (double)(ka * (x * x - y * y)); S.fold += S.L0 - to; S.L0 = to; }      // pressed right through itself: a flat piece now
    S.soft = lane(B.soft, l); S.turnA = lane(B.turnA, l); S.turnB = lane(B.turnB, l); s->led.material += lane(B.heat, l);
    const float work = lane(B.work, l) + late; if (work > 0) yielded(D, work);
    if (node[D.a].cluster >= 0 || node[D.b].cluster >= 0) { float more[6]; for (int i = 0; i < 6; ++i) more[i] = lane(B.s[i], l) - S.rest[i]; if (beamUse(beamLimits(D, S), more) > kWakeUse) { rouse(D.a); rouse(D.b); } }
    const v3 f = v3{lane(B.f.x, l), lane(B.f.y, l), lane(B.f.z, l)} * (wk.sub / dt); const float full = len(F.nodes[D.b].x - F.nodes[D.a].x);
    if (S.L0 > full * (1 + D.breakStrain) + 0.01f || maxf(S.turnA, S.turnB) > D.breakTurn || (D.breakForce > 0 && len2(f) > sq(D.breakForce))) {
      const double left = beamStored(id); S.broken = 1; s->led.fracture += left; s->crashEnergy += left; topoWanted = true; node[D.a].calm = node[D.b].calm = 0; ++s->shape;
    }
  }
}

void Vehicle::impactBegin(float h) {
  VehicleState& S = *s; const Model& M = *m; const Structure& F = M.frame; const int nc = M.carriers.n, nb = sys.n; wk.impact = true; wk.along = 1; wk.sub = h;
  ib.n = iu.n = iu0.n = ig.n = im.n = nb; kicks = 0;
  auto body = [&](int b, const BodyState& q, float mass, const m3& I, v3 spin) {
    ImpactBody& o = ib[b]; o.p = q.p; o.q = q.q; o.im = 1 / mass; o.round = false; o.busy = o.now = 0; o.R = tomat(q.q); o.iI = inverse(I); o.W = o.R * o.iI * transpose(o.R); o.ij = maxf(o.iI.c0.x, maxf(o.iI.c1.y, o.iI.c2.z)); o.spin = spin; o.L = o.R * (I * tmul(o.R, q.w) + spin); iu[b].set(q.v, q.w);
  };
  for (int c = 0; c < kMaxClusters; ++c) if (S.cl[c].alive) body(clBlk[c], S.cl[c].b, S.cl[c].mass, S.cl[c].I, {0, 0, 0});
  for (int c = 0; c < nc; ++c) {
    v3 spin{0, 0, 0}, gyro{0, 0, 0};
    for (int i = 0; i < M.wheels.n; ++i) if (M.wheels[i].carrier == c) { const float H = M.wheels[i].J * 0.5f * (wk.w0[i] + S.pt.w[i]); spin += S.steered[i] * H; gyro += cross(wk.P[c].w, wk.axis[i]) * H; }
    const CarrierDef& D = M.carriers[c]; body(c, carrier[c], D.mass, mdiag(D.inertia.x, D.inertia.y, D.inertia.z), spin);
    ext[c].v[3] += gyro.x; ext[c].v[4] += gyro.y; ext[c].v[5] += gyro.z;       // begin() counts the gyroscopic torque as a load; here it is part of L
  }
  for (int k = 0; k < nAwake; ++k) { const NodeState& N = node[awake[k]]; const NodeDef& D = F.nodes[awake[k]]; ImpactBody& o = ib[nc + k]; o.p = N.b.p; o.q = N.b.q; o.im = 1 / D.m; o.ij = 1 / D.J; o.round = true; o.busy = o.now = 0; iu[nc + k].set(N.b.v, N.b.w); }
  if (flexBlk >= 0) { ImpactBody& o = ib[flexBlk]; o = ImpactBody{}; o.q = quat{}; o.im = o.ij = 1; o.round = true; iu[flexBlk] = S.fv; fnow = S.fq; }      // six more bodies of unit mass, as it were
  std::memcpy((void*)iu0.d, iu.d, sizeof(Vec6) * (size_t)nb); std::memset((void*)im.d, 0, sizeof(Vec6) * (size_t)nb);
  beamsLoad();
  rowsBegin(h); swung = swing() * wk.ahead;      // the rows belong to where the bodies were expected half a step later
  for (int i = 0; i < M.wheels.n; ++i) { wheelWork[i] = 0; brakeEase[i] = {}; wheelPush[i] = {0, 0, 0}; hubArm[i] = wk.P[M.wheels[i].carrier].R * M.wheels[i].r; tireF[i] = tireV[i] = {0, 0, 0}; tireW[i] = tireR[i] = tireS[i] = 0; }
  for (Contact& c : con) {
    if (c.pressed && *c.pressed > 0 && c.x0 < 0) { c.was = c.k; c.wasHard = c.hard; }
    c.other = c.a.velocity(iu0.d) - c.v0; c.moved = 0.5f * h; c.sum = {0, 0, 0}; c.all = c.push = 0;
    if (c.x0 + dot(c.v0, c.n) * c.moved < 0) for (int i = 0; i < c.a.n; ++i) ++ib[c.a.blk[i]].now;       // those that push in the first substep, see lightness(); impactMove() makes it `busy`
  }
  // Parts of the car that could meet within this step.
  pairNear.n = pairDepth.n = 0; own.n = 0;
  if (nAwake) {
    int known = 0;                                                             // the list of what is pressed in is in the order of the pairs
    f4 x[BlockSys::kMaxN + kMaxWheels], v[BlockSys::kMaxN + kMaxWheels]; const int nn = F.nodes.n;      // the nodes, then the carriers
    for (int i = 0; i < nn; ++i) { const Body3 b = bodyOf(i); const v3 at = nodeAt(i); x[i] = wide(at); v[i] = wide(b.v + cross(b.w, at - b.p)); }
    for (int c = 0; c < nc; ++c) { x[nn + c] = wide(wk.P[c].p); v[nn + c] = wide(wk.P[c].v); }
    for (const int16_t i : pairOpen) {
      const NodePair& q = F.pairs[i]; const int a = q.a < 0 ? nn - 1 - q.a : q.a; f4 d = x[q.b] - x[a], u = v[q.b] - v[a];
      if (q.c >= 0) { if (beam[q.beam].broken) continue; const f4 e = x[q.c] - x[q.b], t = splat(clampf(-hsum(d * e) / maxf(hsum(e * e), 1e-9f), 0, 1)); d = d + e * t; u = u + (v[q.c] - v[q.b]) * t; }
      if (hsum(d * d) < sq((q.flat != 0 ? std::sqrt(sq(q.gap) + sq(q.flat)) : q.gap) + 0.03f + std::sqrt(hsum(u * u)) * wk.dt)) {
        while (known < S.ownPresses && S.ownPress[known].pair < i) ++known;
        pairNear.d[pairNear.n++] = (int16_t)i; pairDepth.d[pairDepth.n++] = {known < S.ownPresses && S.ownPress[known].pair == i ? S.ownPress[known].depth : 0.0f, 0};
      }
    }
  }
}

// Moves every body on by h.
void Vehicle::impactMove(float h) {
  const f4 k = splat(h);
  for (int b = 0; b < ib.n; ++b) {
    ImpactBody& o = ib[b]; o.busy = o.now; o.now = 0; Vec6& u = iu[b]; store4(im[b].v, load4(im[b].v) + load4(u.v) * k); store4(im[b].v + 4, load4(im[b].v + 4) + load4(u.v + 4) * k);
    o.p += u.lin() * h; if (o.round) { o.q = integrate(o.q, u.ang() * h); continue; }
    const int n = mini(1 + (int)(len(u.ang()) * h / 0.1f), 64); for (int i = 0; i < n; ++i) turnFree(o.q, o.L, o.spin, o.iI, h / n);
    o.R = tomat(o.q); o.W = o.R * o.iI * transpose(o.R); const v3 w = o.W * (o.L - o.R * o.spin); u.v[3] = w.x; u.v[4] = w.y; u.v[5] = w.z;
  }
  if (flexBlk >= 0) for (int j = 0; j < 8; j += 4) store4(fnow.v + j, load4(fnow.v + j) + load4(iu[flexBlk].v + j) * k);
  for (int i = 0; i < nTouched; ++i) {
    const int n = touched[i]; const NodeState& N = node[n]; const ImpactBody& o = ib[nodeBlk[n]]; const Vec6& u = iu[nodeBlk[n]]; NodeRow& r = rows[i]; v3 p = o.p, v = u.lin(); quat q = o.q;
    if (N.cluster >= 0) { const v3 a = o.R * (N.b.p - s->cl[N.cluster].ref); p += a; v += cross(u.ang(), a); q = q * N.b.q; }
    r.p[0] = p.x; r.p[1] = p.y; r.p[2] = p.z; r.q[0] = q.x; r.q[1] = q.y; r.q[2] = q.z; r.q[3] = q.w; r.v[0] = v.x; r.v[1] = v.y; r.v[2] = v.z; r.w[0] = u.v[3]; r.w[1] = u.v[4]; r.w[2] = u.v[5]; store4(r.f, zero4()); store4(r.t, zero4());
  }
}

// Suspension rows keep their direction until the parts have moved by more than a few millimetres; meanwhile their stretch
// follows from how far the bodies have moved.
void Vehicle::rowsBegin(float h) {
  const auto lightness = [](const Vec6& J, const ImpactBody& b) { if (b.round) return len2(J.lin()) * b.im + len2(J.ang()) * b.ij; const v3 t = tmul(b.R, J.ang()); return len2(J.lin()) * b.im + dot(t, b.iI * t); };
  // Dampers that share a body may together do no more in a substep than bring it to rest. The shock absorbers come first: the ride
  // depends on them, and they are weak. The bushings, whose damping only matters for vibrations, share what is left.
  float shock[BlockSys::kMaxN], joints[BlockSys::kMaxN]; for (int b = 0; b < ib.n; ++b) shock[b] = joints[b] = 0;
  for (const SuspRow& a : ap) for (int i = 0; i < a.r.n; ++i) { const int j = a.r.blk[i]; const ImpactBody& b = ib[j]; (a.kind == kRowStrut ? shock : joints)[j] += 2 * (a.c + absf(a.cx)) * h * lightness(a.r.J[i], b); }
  for (SuspRow& a : ap) {
    a.x = a.x0 = rowRate(a.r, im.d); a.bent = a.flow = a.plastic = a.damped = a.fd = a.give = 0;
    a.soft = 1; for (int i = 0; i < a.r.n; ++i) { const float first = shock[a.r.blk[i]], rest = joints[a.r.blk[i]]; a.soft = minf(a.soft, a.kind == kRowStrut ? 1 / maxf(first, 1.0f) : maxf(1 - first, 0.1f) / maxf(rest, 0.1f)); }
  }
}
void Vehicle::rowsEnd() {
  for (SuspRow& a : ap) { (a.kind == kRowStrut ? s->led.damper : s->led.bushing) += a.damped; if (a.bent != 0) giveWay(a, a.bent, a.plastic); }
}
void Vehicle::bodiesBack() {
  const int nc = m->carriers.n; auto back = [&](BodyState& q, int b) { q.p = ib[b].p; q.q = ib[b].q; q.v = iu[b].lin(); q.w = iu[b].ang(); };
  for (int c = 0; c < kMaxClusters; ++c) if (s->cl[c].alive) back(s->cl[c].b, clBlk[c]);
  for (int c = 0; c < nc; ++c) back(carrier[c], c);
  for (int k = 0; k < nAwake; ++k) back(node[awake[k]].b, nc + k);
  if (flexBlk >= 0) { s->fq = fnow; s->fv = iu[flexBlk]; }
}
// How fast the ends of the suspension move about the chassis [m/s]; a metre of arm is counted as 0.3.
float Vehicle::swing() const {
  const ImpactBody& C = ib[clBlk[0]]; const v3 v = iu[clBlk[0]].lin(), w = iu[clBlk[0]].ang(); float most = 0; uint64_t seen[BlockSys::kWords] = {};
  for (const SuspRow& a : ap) for (int i = 0; i < a.r.n; ++i) {
    const int b = a.r.blk[i]; if (b == flexBlk || seen[b >> 6] >> (b & 63) & 1) continue;
    seen[b >> 6] |= 1ull << (b & 63); most = maxf(most, len(iu[b].lin() - v - cross(w, ib[b].p - C.p)) + 0.3f * len(iu[b].ang() - w));
  }
  return most;
}
// Sets the rows up again where the bodies are now, half a substep after the last kick.
void Vehicle::relink(float h) {
  rowsForce(h, true); rowsEnd(); bodiesBack(); tearSuspension();
  auto now = [](const BodyState& b) { Pose o; o.p = b.p; o.q = b.q; o.R = tomat(b.q); o.v = b.v; o.w = b.w; return o; };
  for (int i = 0; i < m->carriers.n; ++i) wk.P[i] = now(carrier[i]);
  for (int c = 0; c < kMaxClusters; ++c) if (s->cl[c].alive) wk.CP[c] = now(s->cl[c].b);
  wk.ahead = 0; wk.fq = s->fq; wk.up = wk.CP[0].R.c2; beginSuspension(); rowsBegin(h); for (SuspRow& a : ap) a.q = a.rate;
}

// `last`: only book the last substep.
void Vehicle::rowsForce(float h, bool last) {
  const float ahead = wk.ahead;                                                // el and d belong to the poses in wk
  for (SuspRow& a : ap) { const float q = rowRate(a.r, iu.d); a.damped -= a.fd * 0.5f * (a.q + q) * h; a.q = q; a.x = rowRate(a.r, im.d); }
  if (last) return;
  auto stretch = [&](const SuspRow& a) { return a.rate * ahead - (a.x - a.x0) + a.bent; };
  for (int i = 0; i < ap.n; ++i) {
    SuspRow& a = ap[i]; const float k = a.kh / wk.h; float el = a.el + k * stretch(a); a.fd = a.d - a.c * (a.q - a.rate);
    if (a.pair) { const SuspRow& b = ap[i + a.pair]; el += a.kx / wk.h * stretch(b); a.fd -= a.cx * (b.q - b.rate); }
    // The spring holds no more than the part can take, the rest is bending. A part that bends at a steady rate leaves the damper
    // nothing to do, so the damper gets what room the spring leaves.
    a.flow = 0; if (k > 0 && absf(el) > a.cap) { const float sg = signf(el), over = (absf(el) - a.cap) / k; a.flow = -sg * over; a.bent += a.flow; el = sg * a.cap; a.plastic += a.cap * over; }
    const float f = clampf(el + a.fd * a.soft, -a.cap, a.cap); a.fd = f - el;
    rowPush(a.r, f, ig.d);
  }
}

// Tire forces were found for the first velocity; they fall as the wheel speeds up, as in begin().
void Vehicle::tiresForce(float h, bool last) {
  for (int i = 0; i < m->wheels.n; ++i) {
    const TireWork& t = tw[i]; if (!t.contact) continue;
    const int c = m->wheels[i].carrier; const v3 rh = hubArm[i], ax = wk.axis[i]; const PatchMotion now = patchMotion(i, rh, iu.d), then = patchMotion(i, rh, iu0.d); const float power = dot(t.force, now.hub) + dot(t.moment, iu[c].ang()) + t.lever * now.pitch, rock = dot(iu[c].ang(), t.fwd);
    if (kicks) wheelWork[i] += 0.5f * h * (power + tireW[i] + dot(tireF[i], now.patch + tireV[i]) - tireR[i] * (rock + tireS[i])); if (last) continue;
    const v3 dv = now.patch - then.patch, dir[3] = {t.n, t.fwd, t.lat}; const float vis[3] = {t.visN, t.visX, t.visY};
    // Each may at most bring the part of the carrier that it meets to rest within a substep or two.
    v3 f{0, 0, 0}; for (int k = 0; k < 3; ++k) { const v3 a = cross(rh, dir[k]) + across(cross(t.arm, dir[k]), ax); f -= dir[k] * (minf(vis[k], 0.6f / (h * (ib[c].im + dot(a, ib[c].W * a)))) * dot(dir[k], dv)); }
    wheelPush[i] += f * h; tireF[i] = f; tireV[i] = now.patch; tireW[i] = power; tireS[i] = rock;
    const auto push = [&](int b, v3 g, v3 tq) { float* x = ig[b].v; x[0] += g.x; x[1] += g.y; x[2] += g.z; x[3] += tq.x; x[4] += tq.y; x[5] += tq.z; }; const v3 own = f * (1 - t.share); push(c, own, cross(rh, own) + across(cross(t.arm, f), ax));
    if (t.visRock > 0) { tireR[i] = minf(t.visRock, 0.6f / (h * dot(t.fwd, ib[c].W * t.fwd))) * (rock - dot(iu0[c].ang(), t.fwd)); push(c, {0, 0, 0}, t.fwd * -tireR[i]); }
    if (t.spread) { const v3 other = f * t.share; if (t.share > 0) push(m->wheels[nextOnBelt(i)].carrier, other, cross(wk.nextHub[i], other)); push(clBlk[0], {0, 0, 0}, ax * dot(ax, cross(t.shift, f))); }
  }
}

// Brakes follow their hub through the substeps, since a light hub on stiff arms may swing back and forth within one step. Everything
// else that acts on the wheel is taken as the driveline has found it, but for the tire, which pulls less the faster the wheel turns.
// Backward Euler as there, and the hub gives way as well:
//     t = k (twist + h r) + c r,   r = spin' - w - h (t - what it was) / I_hub,   J (spin' - spin) / h = T - D spin' - t,   |t| <= what the pads hold
void Vehicle::brakesForce(float h, bool last) {
  const Housings& H = wk.house;
  for (int i = 0; i < m->wheels.n; ++i) if (H.hold[i] > 0) {
    const int c = m->wheels[i].carrier; const v3 ax = wk.axis[i]; const float w = dot(iu[c].ang(), ax); BrakeEase& e = brakeEase[i];
    if (kicks) { e.sum += e.now * h; e.work += e.now * 0.5f * (w + e.w) * h; } if (last) continue;
    const Powertrain& P = m->power; const Coupling& K = P.coup[P.cBrake[i]]; const float J = P.inertia(s->pt, i), on = K.k * h + K.c;
    if (!kicks) { e.spin = wk.w0[i]; e.twist = H.start[i]; }
    const float all = 1 / H.light[i], D = maxf(all - J / wk.dt, 0.0f), light = 1 / (J / h + D), T = all * (s->pt.w[i] - wk.w0[i]) + H.brake[i], free = e.spin + light * (T - D * (e.spin - wk.w0[i]));
    const float Y = h * dot(ax, ib[c].W * ax), was = kicks ? H.brake[i] - e.now : K.k * e.twist;            // all else that acts on the hub held it against that
    float t = (K.k * e.twist + on * (free - w + Y * was)) / (1 + on * (light + Y)); e.slips = absf(t) > H.most[i]; t = clampf(t, -H.most[i], H.most[i]);
    e.spin = free - light * t; e.faster += (e.spin - wk.w0[i]) * (h / wk.dt); e.twist = e.slips ? t / K.k : e.twist + h * (t - K.k * e.twist) / on; e.w = w; e.now = H.brake[i] - t;
    float* x = ig[c].v; x[3] -= ax.x * e.now; x[4] -= ax.y * e.now; x[5] -= ax.z * e.now;
  }
}

void Vehicle::impactForces(float h, HostBody* hosts) {
  const Structure& F = m->frame; const float strong = wk.strong; std::memcpy((void*)ig.d, ext.d, sizeof(Vec6) * (size_t)ig.n);
  if (flexBlk >= 0) { float* g = ig[flexBlk].v; for (int k = 0; k < kModes; ++k) g[k] -= m->flex.k[k] * fnow[k] + m->flex.c[k] * iu[flexBlk][k]; }
  for (BeamBatch& B : batch) beamsForce(B, rows.d, F.beta, h, kicks == 0, false);
  for (int i = 0; i < nTouched; ++i) {
    const NodeRow& r = rows[i]; const int n = touched[i], b = nodeBlk[n]; const v3 f{r.f[0], r.f[1], r.f[2]}; v3 t{r.t[0], r.t[1], r.t[2]}; if (node[n].cluster >= 0) t += cross(v3{r.p[0], r.p[1], r.p[2]} - ib[b].p, f);
    float* x = ig[b].v; x[0] += f.x; x[1] += f.y; x[2] += f.z; x[3] += t.x; x[4] += t.y; x[5] += t.z;
  }
  rowsForce(h, false); brakesForce(h, false); tiresForce(h, false);
  for (Contact& c : con) {
    HostBody* H = c.host >= 0 ? hosts + c.host : nullptr; c.rel = c.a.velocity(iu.d) - c.other; if (H) c.rel -= H->at(c.arm);
    const bool late = kicks && c.x0 >= 0; c.x0 += dot(c.rel, c.n) * c.moved; if (c.x0 >= 0) { c.fn = c.give = 0; continue; }
    if (late) { sideBusy(c.a, ib.d); if (H) ++H->busy; }                         // the edge of a panel may come down all at once: each point has to know of the others
  }
  for (Contact& c : con) if (c.x0 < 0) {
    HostBody* H = c.host >= 0 ? hosts + c.host : nullptr; Light light = lightness(c.a, ib.d, c.n); if (H) light = light + lightness(*H, c.arm, c.n);
    pushApart(c, c.rel, light, h); spread(ig.d, c.a, c.F); if (H) { H->f -= c.F; H->t -= cross(c.arm, c.F); }
  }
  own.n = 0;
  auto place = [&](int n) { return n < 0 ? ib[-1 - n].p : impactAt(nodeBlk[n], node[n].cluster < 0 ? v3{0, 0, 0} : node[n].b.p - s->cl[node[n].cluster].ref); };
  const v3 fwd = rotate(ib[clBlk[0]].q, {1, 0, 0});
  for (int k = 0; k < pairNear.n; ++k) {
    const int i = pairNear[k]; PairPress& pp = pairDepth[k]; float& pressed = pp.depth; const NodePair& q = F.pairs[i]; const v3 xa = place(q.a); v3 xb = place(q.b);
    float t = 0; if (q.c >= 0) { const v3 e = place(q.c) - xb; t = clampf(dot(xa - xb, e) / maxf(len2(e), 1e-9f), 0, 1); if (t <= 0 || t >= 1 || beam[q.beam].broken) { pressed = 0; continue; } xb += e * t; }      // at its ends the nodes meet
    const v3 d = xb - xa; const float gap = q.gap - (q.a >= 0 ? node[q.a].crush : 0.0f) - (q.c >= 0 ? lerpf(node[q.b].crush, node[q.c].crush, t) : node[q.b].crush);
    const v3 along = q.flat != 0 ? fwd * signf(q.flat) : v3{0, 0, 0}; const float l = q.flat != 0 ? dot(d, along) : len(d); const bool apart = l >= gap || (q.flat != 0 && len2(d - along * l) > sq(q.flat));
    if (apart) pressed = 0; if (apart || own.n >= own.cap) continue;
    Contact& c = own.d[own.n++]; c = Contact{}; c.kind = kOwnParts; c.id = (int16_t)i; c.n = q.flat != 0 ? along : d * (1 / maxf(l, 1e-4f)); c.at = (xa + xb) * 0.5f; c.mu = 0.3f;
    const int ba = q.a < 0 ? -1 - q.a : nodeBlk[q.a], bb = nodeBlk[q.b], bc = q.c >= 0 ? nodeBlk[q.c] : -1;
    if (q.flat == 0) {
      // Between two nodes a member carries its load to both, as if each were met at the same offset from its centre. That gives the
      // force and the moment of a push at `at`, and only what changes l does work: nodes that turn under the member do not.
      const v3 off = c.at - xb; c.a.more(bb, place(q.b) + off - ib[bb].p, 1 - t); if (bc >= 0) c.a.more(bc, place(q.c) + off - ib[bc].p, t); c.a.more(ba, c.at - ib[ba].p, -1);
    }
    else {
      // l = d . along, and along turns with the body: dl/dt = (vb - va - w x d) . along. So the two are pushed at their centres, and the body takes the moment.
      c.a.more(bb, place(q.b) - ib[bb].p, 1 - t); if (bc >= 0) c.a.more(bc, place(q.c) - ib[bc].p, t); c.a.more(ba, xa - ib[ba].p, -1); c.a.more(clBlk[0], d, -1); c.a.more(clBlk[0], {0, 0, 0}, 1);
    }
    const auto left = [&](int n) { return n < 0 || (q.sheet > 0 && F.nodes[n].kind == kNodeEngine) ? 0.0f : q.sheet > 0 ? maxf(0.4f * F.nodes[n].r + q.sheet - node[n].crush, 0.0f) : crushRoom(n); }; const float ra = left(q.a), rb = left(q.b) * (1 - t), rc = left(q.c) * t; c.k = kOwnSpring * strong; c.Fy = (q.sheet > 0 ? kThinCrush : kNodeCrush) * strong; c.firm = kFirm * strong; c.room = ra + rb + rc; c.damp = c.k * 0.0006f;
    // As between two cars, the spring only holds what was pressed into it. Parts that have ended up inside each other while
    // nothing kept them apart (between two blows, or inside one cluster that has just come to pieces) push nobody.
    if (pressed > 0) c.was = pp.k > 0 ? pp.k : c.k;
    c.rel = c.a.velocity(iu.d); c.x0 = maxf(l - gap, minf(dot(c.rel, c.n) * h - pressed, 0.0f));
    pushApart(c, c.rel, lightness(c.a, ib.d, c.n), h); pressed = maxf(-c.x0, 0.0f); pp.k = c.was; spread(ig.d, c.a, c.F);
    if (c.give > 0) { const float part = c.give / (ra + rb + rc); if (q.a >= 0) node[q.a].crush += part * ra; node[q.b].crush += part * rb; if (q.c >= 0) node[q.c].crush += part * rc; }
    if (c.give > 0 || (c.fn > 9000 * strong && dot(c.rel, c.n) < -0.3f)) { if (q.a >= 0) rouse(q.a); rouse(q.b); if (q.c >= 0) rouse(q.c); }       // parts that merely lie jammed against each other may sleep
    if (q.a < 0 && c.fn > 3e4f * strong) for (int j = 0; j < m->wheels.n; ++j) if (m->wheels[j].carrier == -1 - q.a) cutTire(j);     // jammed against torn metal
  }
}

void Vehicle::impactKick(float h) {
  ++kicks; if (flexBlk >= 0) for (int k = 0; k < kModes; ++k) { const float u = iu[flexBlk][k]; s->led.material += (double)(m->flex.c[k] * u) * (u + 0.5f * h * ig[flexBlk][k]) * h; }
  for (int b = 0; b < ib.n; ++b) {
    ImpactBody& o = ib[b]; float* u = iu[b].v; const Vec6& g = ig[b]; const float k = h * o.im; u[0] += g.v[0] * k; u[1] += g.v[1] * k; u[2] += g.v[2] * k;
    v3 w; if (o.round) w = iu[b].ang() + g.ang() * (h * o.ij); else { o.L += g.ang() * h; w = o.W * (o.L - o.R * o.spin); }
    u[3] = w.x; u[4] = w.y; u[5] = w.z;
  }
}

void Vehicle::impactBook(float h, const HostBody* hosts) {
  Ledger& led = s->led;
  for (Contact& c : con) {
    c.moved = h; if (c.fn <= 0 && c.give <= 0) continue;
    const v3 mine = c.a.velocity(iu.d), other = c.host >= 0 ? c.other + hosts[c.host].at(c.arm) : c.other, rel = (c.rel + mine - other) * 0.5f;
    book(led, c, rel, h); c.sum += c.F * h; c.push += c.fn * h; c.all += c.give; s->crashEnergy += c.Fy * c.give;
    if (c.body >= 0) led.host -= (double)dot(c.F, c.host >= 0 ? c.other + hosts[c.host].mean(c.arm) : other) * h;
  }
  for (Contact& c : own) { book(led, c, (c.rel + c.a.velocity(iu.d)) * 0.5f, h); s->crashEnergy += c.Fy * c.give; if (c.give > 0) ++s->shape; }
}

// Hands the car back to the rest of the step. h: the substep.
void Vehicle::impactEnd(float h) {
  const int nc = m->carriers.n; const float dt = wk.dt;
  impactMove(0.5f * h); rowsForce(h, true); brakesForce(h, true); tiresForce(h, true); for (BeamBatch& B : batch) beamsForce(B, rows.d, m->frame.beta, h, false, true);
  bodiesBack();
  for (int k = 0; k < nAwake; ++k) { NodeState& N = node[awake[k]]; N.u = im[nc + k].lin() * (1 / dt); N.o = im[nc + k].ang() * (1 / dt); }
  for (int b = 0; b < ib.n; ++b) sys.x[b].set(im[b].lin() * (1 / dt) - iu0[b].lin(), im[b].ang() * (1 / dt) - iu0[b].ang());      // mean change of velocity, as the implicit solver leaves it
  beamsStore(); rowsEnd();
  s->ownPresses = 0; for (int k = 0; k < pairNear.n; ++k) if (const PairPress& p = pairDepth[k]; p.depth > 0 && s->ownPresses < kMaxOwnPresses) s->ownPress[s->ownPresses++] = {pairNear[k], p.depth * (p.k > 0 ? std::sqrt(p.k / (kOwnSpring * wk.strong)) : 1.0f)};
}

// ---- several cars ---------------------------------------------------------------------------------------------------------

// Closest points of two segments (Ericson, Real-Time Collision Detection, 2005, section 5.1.9).
void closestOf(v3 a0, v3 a1, v3 b0, v3 b1, float& s, float& t) {
  const v3 d1 = a1 - a0, d2 = b1 - b0, r = a0 - b0; const float aa = maxf(dot(d1, d1), 1e-9f), ee = maxf(dot(d2, d2), 1e-9f), f = dot(d2, r), c = dot(d1, r), bb = dot(d1, d2), den = aa * ee - bb * bb;
  s = den > 1e-6f * aa * ee ? clampf((bb * f - c * ee) / den, 0, 1) : 0.5f; t = (bb * s + f) / ee;
  if (t < 0) { t = 0; s = clampf(-c / aa, 0, 1); } else if (t > 1) { t = 1; s = clampf((bb - c) / aa, 0, 1); }
}

namespace {

// All members of a car as they are in the middle of the step: every frame member that still holds, and two bars across each wheel.
void members(Vehicle& c) {
  const Structure& F = c.m->frame; c.caps.n = c.capUsed.n = 0;
  auto add = [&](Capsule& q) { const float r = maxf(q.r0, q.r1); q.lo = vmin(q.p0, q.p1) - v3{r, r, r}; q.hi = vmax(q.p0, q.p1) + v3{r, r, r}; q.used = false; c.caps.d[c.caps.n++] = q; };
  auto end = [&](int n, v3& p, v3& l, int16_t& b) { const NodeState& N = c.node[n]; b = c.nodeBlk[n]; p = c.nodeAt(n); l = N.cluster < 0 ? v3{0, 0, 0} : N.b.p - c.s->cl[N.cluster].ref; return maxf(F.nodes[n].r - N.crush, 0.0f); };
  for (int i = 0; i < F.beams.n; ++i) if (!c.beam[i].broken) { Capsule q; q.id = (int16_t)i; q.n0 = F.beams[i].a; q.n1 = F.beams[i].b; q.r0 = end(q.n0, q.p0, q.l0, q.b0); q.r1 = end(q.n1, q.p1, q.l1, q.b1); add(q); }
  for (int i = 0; i < c.m->wheels.n; ++i) {
    const WheelDef& W = c.m->wheels[i]; const TireDef& t = c.m->tires[W.tire]; const Vehicle::Pose& P = c.wk.P[W.carrier]; const v3 up = P.R.c2, fwd = cross(up, c.wk.axis[i]), hub = P.R * W.r; const float r = t.width * 0.45f, l = t.R0 - r;
    for (int k = 0; k < 2; ++k) {
      const v3 d = k ? fwd * l : up * l; Capsule q; q.id = (int16_t)(F.beams.n + 2 * i + k); q.n0 = q.n1 = -1; q.b0 = q.b1 = (int16_t)W.carrier; q.r0 = q.r1 = r;
      q.p0 = P.p + hub - d; q.p1 = P.p + hub + d; q.l0 = tmul(P.R, hub - d); q.l1 = tmul(P.R, hub + d); add(q);
    }
  }
}
uint64_t pairKey(const Vehicle& b, const Capsule& A, const Capsule& B) { return (uint64_t)b.slot << 32 | (uint64_t)A.id << 16 | (uint64_t)B.id; }

struct Meeting { Vehicle *a, *b; v3 shift; int first, count; };   // two cars, from b's origin to a's, and their share of a's near_

// Lists the members of a and b that could meet in this step, and wakes those about to.
bool nearFrames(Vehicle& a, Vehicle& b, v3 shift, const Pin* pin) {
  if (!a.caps.n) members(a);
  if (!b.caps.n) members(b);
  const v3 rel = a.s->chassis().v - b.s->chassis().v; const float dt = a.wk.dt, sp = len(rel) + 6, reach = 0.02f + 0.75f * dt * sp, look = 0.02f + 3 * dt * sp; const v3 e{look, look, look};
  const v3 lo = vmax(a.s->boxLo, b.s->boxLo + shift) - e, hi = vmin(a.s->boxHi, b.s->boxHi + shift) + e; constexpr int kMost = 512; int16_t ia[kMost], ib[kMost]; int na = 0, nb = 0; const int had = a.near_.n;
  auto meets = [](v3 l0, v3 h0, v3 l1, v3 h1) { return l0.x < h1.x && h0.x > l1.x && l0.y < h1.y && h0.y > l1.y && l0.z < h1.z && h0.z > l1.z; };
  for (int i = 0; i < a.caps.n && na < kMost; ++i) if (meets(a.caps[i].lo, a.caps[i].hi, lo, hi)) ia[na++] = (int16_t)i;
  if (na) for (int i = 0; i < b.caps.n && nb < kMost; ++i) if (meets(b.caps[i].lo, b.caps[i].hi, lo - shift, hi - shift)) ib[nb++] = (int16_t)i;
  alignas(16) float box[6][kMost + 4]; for (int y = 0; y < nb; ++y) { const v3 l = b.caps[ib[y]].lo + shift, h = b.caps[ib[y]].hi + shift; box[0][y] = l.x; box[1][y] = l.y; box[2][y] = l.z; box[3][y] = h.x; box[4][y] = h.y; box[5][y] = h.z; }
  for (int y = nb; y < nb + 4; ++y) for (int k = 0; k < 6; ++k) box[k][y] = k < 3 ? 1e18f : -1e18f;
  for (int x = 0; x < na; ++x) for (int y4 = 0; y4 < nb; y4 += 4) {
    const v3 l = a.caps[ia[x]].lo - e, h = a.caps[ia[x]].hi + e; const auto side = [&](int k, float low, float high) { return and4(lt(load4(box[k] + y4), splat(high)), lt(splat(low), load4(box[k + 3] + y4))); };
    for (uint32_t m = (uint32_t)movemask(and4(and4(side(0, l.x, h.x), side(1, l.y, h.y)), side(2, l.z, h.z))); m; m &= m - 1) {
    const int y = y4 + lowBit(m); Capsule &p = a.caps[ia[x]], &q = b.caps[ib[y]];
    float s, t; closestOf(p.p0, p.p1, q.p0 + shift, q.p1 + shift, s, t); const v3 d = lerp(p.p0, p.p1, s) - lerp(q.p0, q.p1, t) - shift; const float gap = len(d) - lerpf(p.r0, p.r1, s) - lerpf(q.r0, q.r1, t);
    if (gap > look || (pin && pin->holds(lerp(p.p0, p.p1, s) - d * 0.5f))) continue;
    if (dot(d, rel) < -1.2f * len(d)) { if (p.n0 >= 0) { a.rouse(p.n0); a.rouse(p.n1); } if (q.n0 >= 0) { b.rouse(q.n0); b.rouse(q.n1); } }
    if (gap > reach || a.near_.n >= a.near_.cap) continue;
    FramePair& f = a.near_.d[a.near_.n++]; f = FramePair{ia[x], ib[y], 0, 0, {0, 0, 0}, 0, false}; const uint64_t key = pairKey(b, p, q); for (const MemberPress& m : a.pressOld) if (m.key == key) { f.pressed = m.depth; break; }
    if (!p.used) { p.used = true; a.capUsed.d[a.capUsed.n++] = ia[x]; }
    if (!q.used) { q.used = true; b.capUsed.d[b.capUsed.n++] = ib[y]; }
    }
  }
  return a.near_.n > had;
}
void placeMembers(Vehicle& c) { for (int16_t i : c.capUsed) { Capsule& q = c.caps[i]; q.p0 = c.impactAt(q.b0, q.l0); q.p1 = c.impactAt(q.b1, q.l1); } }

// Where two members come closest, seen from a's origin.
struct Closest { v3 pa, pb, d; float s, t, ra, rb, l, gap; };
Closest closest(const Meeting& g, const Capsule& p, const Capsule& q) {
  Closest o; closestOf(p.p0, p.p1, q.p0 + g.shift, q.p1 + g.shift, o.s, o.t);
  const auto radius = [](const Vehicle& v, const Capsule& c, float x) { return c.n0 < 0 ? c.r0 : lerpf(maxf(v.m->frame.nodes[c.n0].r - v.node[c.n0].crush, 0.0f), maxf(v.m->frame.nodes[c.n1].r - v.node[c.n1].crush, 0.0f), x); };
  o.pa = lerp(p.p0, p.p1, o.s); o.pb = lerp(q.p0, q.p1, o.t) + g.shift; o.d = o.pa - o.pb; o.ra = radius(*g.a, p, o.s); o.rb = radius(*g.b, q, o.t); o.l = len(o.d); o.gap = o.l - o.ra - o.rb; return o;
}

// How many contacts share each body in the first substep; later ones go by the one before. See lightness().
void carsCount(const Meeting& g, float moved) {
  Vehicle &a = *g.a, &b = *g.b;
  for (const CarContact& k : a.bumps) if ((k.a == &b || k.b == &b) && k.c.kind == kSkinCar && k.c.x0 + dot(k.c.v0, k.c.n) * moved < 0) { for (int i = 0; i < k.c.a.n; ++i) ++k.a->ib[k.c.a.blk[i]].busy; for (int i = 0; i < k.other.n; ++i) ++k.b->ib[k.other.blk[i]].busy; }
  for (int i = g.first; i < g.first + g.count; ++i) { const Capsule &p = a.caps[a.near_[i].i], &q = b.caps[a.near_[i].j]; if (closest(g, p, q).gap < 0) { ++a.ib[p.b0].busy; ++a.ib[p.b1].busy; ++b.ib[q.b0].busy; ++b.ib[q.b1].busy; } }
}

// Everything between two cars in one substep. Contacts of the frames stay in a.bumps behind those of the skins until they are booked.
void carsForce(const Meeting& g, float h, float moved) {
  Vehicle &a = *g.a, &b = *g.b; const float strong = minf(a.wk.strong, b.wk.strong);
  auto act = [](CarContact& k) { spread(k.a->ig.d, k.c.a, k.c.F); spread(k.b->ig.d, k.other, -k.c.F); };
  for (CarContact& k : a.bumps) if ((k.a == &b || k.b == &b) && k.c.kind == kSkinCar) {   // points of either car
    Contact& c = k.c; const bool late = a.kicks && c.x0 >= 0; c.rel = c.a.velocity(k.a->iu.d) - k.other.velocity(k.b->iu.d); c.x0 += dot(c.rel, c.n) * moved;
    if (c.x0 >= 0) c.fn = c.give = 0; else if (late) { sideBusy(c.a, k.a->ib.d); sideBusy(k.other, k.b->ib.d); }
  }
  for (CarContact& k : a.bumps) if ((k.a == &b || k.b == &b) && k.c.kind == kSkinCar && k.c.x0 < 0) { pushApart(k.c, k.c.rel, lightness(k.c.a, k.a->ib.d, k.c.n) + lightness(k.other, k.b->ib.d, k.c.n), h); act(k); }
  for (int i = g.first; i < g.first + g.count; ++i) {
    FramePair& f = a.near_[i]; const Capsule &p = a.caps[f.i], &q = b.caps[f.j]; const Closest near = closest(g, p, q); const float s = near.s, t = near.t, ra = near.ra, rb = near.rb, l = near.l, gap = near.gap; const v3 pa = near.pa, pb = near.pb, d = near.d;
    if (gap >= 0) { f.pressed = 0; continue; }
    if (a.bumps.n >= a.bumps.cap) return;
    CarContact& k = a.bumps.d[a.bumps.n]; k = CarContact{}; k.a = &a; k.b = &b; Contact& c = k.c; c.kind = kFrameCar; c.id = (int16_t)i; c.n = l > 1e-4f ? d * (1 / l) : v3{0, 0, 1};
    c.at = (pa - c.n * ra + pb + c.n * rb) * 0.5f; const v3 at = c.at - g.shift;
    const v3 oa = c.at - pa, ob = c.at - pb;                                     // as in impactForces(): the same offset from each end of the member
    if (p.b0 == p.b1) c.a.add(p.b0, c.at - a.ib[p.b0].p, 1); else { c.a.more(p.b0, p.p0 + oa - a.ib[p.b0].p, 1 - s); c.a.more(p.b1, p.p1 + oa - a.ib[p.b1].p, s); }
    if (q.b0 == q.b1) k.other.add(q.b0, at - b.ib[q.b0].p, 1); else { k.other.more(q.b0, q.p0 + ob - b.ib[q.b0].p, 1 - t); k.other.more(q.b1, q.p1 + ob - b.ib[q.b1].p, t); }
    c.rel = c.a.velocity(a.iu.d) - k.other.velocity(b.iu.d);
    // The spring only holds what was pressed into it: overlap that appears because members turn or wake up inside each other pushes nobody.
    c.x0 = maxf(gap, minf(dot(c.rel, c.n) * h - f.pressed, 0.0f)); if (f.pressed > 0) c.was = f.k > 0 ? f.k : kFrameSpring * strong;
    const float r0 = p.n0 < 0 ? 0 : a.crushRoom(p.n0) * (1 - s), r1 = p.n0 < 0 ? 0 : a.crushRoom(p.n1) * s, r2 = q.n0 < 0 ? 0 : b.crushRoom(q.n0) * (1 - t), r3 = q.n0 < 0 ? 0 : b.crushRoom(q.n1) * t;
    c.k = kFrameSpring * strong; c.Fy = kNodeCrush * strong; c.firm = kFirm * strong; c.room = r0 + r1 + r2 + r3; c.damp = c.k * 0.0006f; c.mu = 0.4f; const float room = c.room;
    pushApart(c, c.rel, lightness(c.a, a.ib.d, c.n) + lightness(k.other, b.ib.d, c.n), h); f.pressed = -c.x0; f.k = c.was; f.push += c.fn * h; f.at = c.at;
    if (c.give > 0) { const float q0 = c.give / room; if (p.n0 >= 0) { a.node[p.n0].crush += q0 * r0; a.node[p.n1].crush += q0 * r1; } if (q.n0 >= 0) { b.node[q.n0].crush += q0 * r2; b.node[q.n1].crush += q0 * r3; } }
    f.blow |= c.give > 0 || (c.fn > 9000 * strong && dot(c.rel, c.n) < -0.3f);       // wrecks that merely lie jammed against each other may sleep
    act(k); ++a.bumps.n;
  }
}
void carsBook(Vehicle& a, float h) {
  int keep = 0;
  for (CarContact& k : a.bumps) {
    Contact& c = k.c; if (c.fn > 0 || c.give > 0) { book(a.s->led, c, (c.rel + c.a.velocity(k.a->iu.d) - k.other.velocity(k.b->iu.d)) * 0.5f, h); a.s->crashEnergy += c.Fy * c.give; c.sum += c.F * h; c.push += c.fn * h; c.all += c.give; }
    if (c.kind == kSkinCar) a.bumps.d[keep++] = k;
  }
  a.bumps.n = keep;
}

void feel(Vehicle& v, float force, v3 at) { Telemetry& T = v.s->tel; T.contactForce += force; ++T.contacts; T.contactPoint = at; }

// Takes `n` cars through one step.
void impact(const World& w, Vehicle* const* car, int n, const Meeting* met, int nMet, Hitched* hitch, int hitches, float dt) {
  float sub = minf(5e-4f, 0.2f * dt); for (int k = 0; k < n; ++k) if (car[k]->m->frame.substep > 0) sub = minf(sub, car[k]->m->frame.substep);
  // Nothing may run more than 15 mm into anything else in one substep, down to a third of the usual length.
  float fast = 0; for (int k = 0; k < nMet; ++k) fast = maxf(fast, len(met[k].a->s->chassis().v - met[k].b->s->chassis().v));
  for (int k = 0; k < n; ++k) for (const Contact& c : car[k]->con) fast = maxf(fast, -dot(c.v0, c.n));
  sub = maxf(sub / 3, minf(sub, 0.015f / maxf(fast, 1.0f)));
  const int count = maxi(1, (int)std::ceil(dt / sub - 1e-3f)); const float h = dt / count;
  for (int k = 0; k < n; ++k) { car[k]->impactBegin(h); car[k]->newton = 0; }
  constexpr int kMaxHosts = 48; HostBody host[kMaxHosts]; int hosts = 0;       // any more are as good as immovable within a step
  for (int k = 0; k < n; ++k) for (Contact& c : car[k]->con) if (c.light) {
    int i = 0; while (i < hosts && host[i].id != c.body) ++i; if (i == kMaxHosts) continue; c.host = (int16_t)i; HostBody& H = host[i];
    if (i == hosts) { ++hosts; H = HostBody{}; H.id = c.body; const Body& B = w.bodies[c.body]; H.im = B.invMass; const m3 R = tomat(B.rot); H.W = R * mdiag(B.invInertia.x, B.invInertia.y, B.invInertia.z) * transpose(R); }
    H.busy += c.x0 + dot(c.v0, c.n) * 0.5f * h < 0;
  }
  for (int k = 0; k < n; ++k) for (CarContact& t : car[k]->bumps) { Contact& c = t.c; c.sum = {0, 0, 0}; c.push = c.all = 0; if (c.pressed && *c.pressed > 0 && c.x0 < 0) { c.was = c.k; c.wasHard = c.hard; } }
  for (int k = 0; k < hitches; ++k) { hitch[k].worst = 0; for (double& p : hitch[k].impulse) p = 0; }
  for (int i = 0; i < count; ++i) {
    const float moved = i ? h : 0.5f * h;
    for (int k = 0; k < n; ++k) {
      Vehicle& v = *car[k]; v.impactMove(moved); v.swung += v.swing() * moved;
      if (v.swung > 0.008f) { v.relink(h); v.swung = 0; }
      v.impactForces(h, host); placeMembers(v);
    }
    if (i == 0) for (int k = 0; k < nMet; ++k) carsCount(met[k], moved);
    for (int k = 0; k < nMet; ++k) carsForce(met[k], h, moved);
    for (int k = 0; k < hitches; ++k) hitchForce(hitch[k], h);
    for (int k = 0; k < n; ++k) car[k]->impactKick(h);
    for (int k = 0; k < hosts; ++k) { HostBody& H = host[k]; H.dv = H.f * (h * H.im); H.dw = H.W * (H.t * h); H.v += H.dv; H.w += H.dw; H.f = H.t = {0, 0, 0}; H.busy = H.now; H.now = 0; }
    for (int k = 0; k < hitches; ++k) hitchBook(hitch[k], h);
    for (int k = 0; k < n; ++k) { car[k]->impactBook(h, host); carsBook(*car[k], h); }
  }
  for (int k = 0; k < n; ++k) car[k]->impactEnd(h);
  // What the contacts leave behind.
  for (int k = 0; k < nMet; ++k) {
    Vehicle &a = *met[k].a, &b = *met[k].b;
    for (int i = met[k].first; i < met[k].first + met[k].count; ++i) {
      const FramePair& f = a.near_[i]; const Capsule &p = a.caps[f.i], &q = b.caps[f.j]; if (f.pressed > 0 && a.s->presses < kMaxPresses) a.s->press[a.s->presses++] = {pairKey(b, p, q), f.pressed * (f.k > 0 ? std::sqrt(f.k / (kFrameSpring * minf(a.wk.strong, b.wk.strong))) : 1.0f)};
      if (f.push > 0) { feel(a, f.push / dt, f.at); feel(b, f.push / dt, f.at - met[k].shift); if (p.n0 < 0) a.wk.shoved |= 1u << p.b0; if (q.n0 < 0) b.wk.shoved |= 1u << q.b0; }
      if (f.blow) { if (p.n0 >= 0) { a.rouse(p.n0); a.rouse(p.n1); } if (q.n0 >= 0) { b.rouse(q.n0); b.rouse(q.n1); } }
    }
  }
  for (int k = 0; k < n; ++k) {
    Vehicle& v = *car[k]; v.shiftSkinMarks();
    for (Contact& c : v.con) { const float vn = dot(c.a.velocity(v.iu.d) - (c.host >= 0 ? c.other + host[c.host].at(c.arm) : c.other), c.n); if (c.pressed) *c.pressed = maxf(c.nominal(-(c.x0 + vn * 0.5f * h)), c.second ? *c.pressed : 0.0f); if (c.push > 0) v.applyContact(c, c.push / dt, c.all, c.sum, vn, &w); }
    for (CarContact& t : v.bumps) {
      Contact& c = t.c; const float vn = dot(c.a.velocity(t.a->iu.d) - t.other.velocity(t.b->iu.d), c.n); if (c.pressed) *c.pressed = maxf(c.nominal(-(c.x0 + vn * 0.5f * h)), 0.0f);
      if (c.push > 0) { t.a->applyContact(c, c.push / dt, c.all, c.sum, vn, nullptr); feel(*t.b, c.push / dt, c.at - tof(t.b->s->origin - t.a->s->origin)); }
    }
  }
}

}  // namespace

// ---- which solver -----------------------------------------------------------------------------------------------------------

// Whether this step is one for the impact solver from the start.
bool Vehicle::rough() const {
  if (wk.impact || crashSolver) return true;
  for (const Contact& c : con) if (c.light) return true;
  if (m->frame.substep > 0) for (const Contact& c : con) if (dot(c.v0, c.n) < -1.0f) return true;
  return false;
}

void stepGroup(const World& w, Vehicle** car, int n, float dt) {
  constexpr int kMaxMeet = 256; Meeting met[kMaxMeet]; int nMet = 0;
  // Contacts between a and b are kept by the one that comes first, so that the result does not depend on who asks.
  for (int i = 0; i < n; ++i) {
    Vehicle& v = *car[i]; v.bumps.n = v.near_.n = v.caps.n = v.capUsed.n = 0; v.group = i; v.pressOld.n = v.s->presses; std::memcpy(v.pressOld.d, v.s->press, sizeof(MemberPress) * (size_t)v.s->presses); v.s->presses = 0;
  }
  auto root = [&](int i) { while (car[i]->group != i) i = car[i]->group; return i; };
  const auto join = [&](int i, int j) { const int p = root(i), q = root(j); car[maxi(p, q)]->group = mini(p, q); };
  for (int i = 0; i < n; ++i) if (car[i]->s->towedBy) for (int j = 0; j < n; ++j) if (car[j]->slot + 1 == car[i]->s->towedBy) join(i, j);
  for (int i = 0; i < n; ++i) for (int j = i + 1; j < n && nMet < kMaxMeet; ++j) if (carsNear(*car[i], *car[j])) {
    Vehicle &a = *car[i], &b = *car[j]; Pin at; const Fits how = fits(a, b, at); if (how == kFree) continue; const Pin* pin = how == kPinned ? &at : nullptr;
    const int skins = a.bumps.n, first = a.near_.n; const v3 shift = tof(b.s->origin - a.s->origin); const bool frames = nearFrames(a, b, shift, pin); touchSkins(a, b, a, pin); if (pin) at.at -= shift; touchSkins(b, a, a, pin);
    if (!frames && a.bumps.n == skins) continue;
    met[nMet++] = {&a, &b, shift, first, a.near_.n - first}; join(i, j);
  }
  // Cars that hang together become neighbours in the list (a stable insertion sort by the first of them).
  for (int i = n - 1; i >= 0; --i) car[i]->first = root(i);
  for (int i = 1; i < n; ++i) { Vehicle* v = car[i]; int j = i; for (; j > 0 && car[j - 1]->first > v->first; --j) car[j] = car[j - 1]; car[j] = v; }
  for (int i = 0, j; i < n; i = j) {
    for (j = i + 1; j < n && car[j]->first == car[i]->first; ++j) {}
    if (j == i + 1 && !car[i]->rough() && car[i]->solve()) continue;
    Hitched hitch[kMaxTrain]; const int hitches = j > i + 1 ? findHitches(car + i, j - i, hitch) : 0; bool alone = hitches > 0; for (int q = 0; q < nMet; ++q) for (int c = i; c < j; ++c) alone &= met[q].a != car[c];
    if (alone && solveTrain(car + i, j - i, hitch, hitches)) { for (int q = 0; q < hitches; ++q) hitchEnd(hitch[q], dt, false); continue; }
    Meeting mine[kMaxMeet]; int k = 0; for (int q = 0; q < nMet; ++q) for (int c = i; c < j; ++c) if (met[q].a == car[c]) mine[k++] = met[q];
    impact(w, car + i, j - i, mine, k, hitch, hitches, dt); for (int q = 0; q < hitches; ++q) hitchEnd(hitch[q], dt, true);
  }
  for (int i = 0; i < n; ++i) car[i]->finish(w);
}

void Vehicle::step(const World& w, float dt) { begin(w, dt); Vehicle* self = this; stepGroup(w, &self, 1, dt); }

}  // namespace sh

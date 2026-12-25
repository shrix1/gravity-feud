// Small XPBD cloth solver for dressing the rider. Build: clang -O3 -o cloth cloth.c
// The garment is carried along by its own skinned "guide" while the body moves from the rest pose to the riding pose,
// so it can never be tunnelled by a fast limb; what remains for the solver is draping, buckling, contact and friction.
//
// usage: cloth in.bin out.bin key=value...
// in.bin : int32 nv ne nb nt K, then
//   float x[nv][3]           start positions
//   float guide[K][nv][3]    skinned garment at every key
//   float pin[nv]            1 = follows the guide exactly
//   float mass[nv]
//   int32 vmask[nv]          collider groups this vertex may touch
//   int32 e[ne][2]; float rest[ne]; int32 type[ne]   0 stretch, 1 shear, 2 bend
//   float body[K][nb][3]; int32 tri[nt][3]; int32 tmask[nt]; float gap[nv]
// out.bin: float x[K+1][nv][3]  (state at every key, then the settled state)
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
typedef struct { float x, y, z; } V;
static inline V v(float x, float y, float z) { V r = {x, y, z}; return r; }
static inline V add(V a, V b) { return v(a.x + b.x, a.y + b.y, a.z + b.z); }
static inline V sub(V a, V b) { return v(a.x - b.x, a.y - b.y, a.z - b.z); }
static inline V mul(V a, float s) { return v(a.x * s, a.y * s, a.z * s); }
static inline float dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline V cross(V a, V b) { return v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
static inline float len(V a) { return sqrtf(dot(a, a)); }
static inline V lerp(V a, V b, float t) { return add(mul(a, 1 - t), mul(b, t)); }

static int nv, ne, nb, nt, K;
static V *X, *G, *B;
static float *pin, *mass, *rest, *gap;
static int *vmask, *E, *type, *T, *tmask;
static V *body, *bn;

// ---- BVH over the collider triangles, topology fixed, boxes refitted every step
typedef struct { V lo, hi; int l, r, first, n, mask; } Node;
static Node *N; static int nn; static int *ord; static V *cen;
static int axis_cmp;
static int cmp(const void *a, const void *b) {
  float *p = (float *)&cen[*(int *)a], *q = (float *)&cen[*(int *)b];
  return (p[axis_cmp] > q[axis_cmp]) - (p[axis_cmp] < q[axis_cmp]);
}
static int build(int first, int n) {
  int id = nn++; N[id].first = first; N[id].n = n; N[id].l = -1;
  if (n > 4) {
    V lo = cen[ord[first]], hi = lo;
    for (int i = 1; i < n; i++) { V c = cen[ord[first + i]]; lo.x = fminf(lo.x, c.x); lo.y = fminf(lo.y, c.y); lo.z = fminf(lo.z, c.z); hi.x = fmaxf(hi.x, c.x); hi.y = fmaxf(hi.y, c.y); hi.z = fmaxf(hi.z, c.z); }
    V d = sub(hi, lo); axis_cmp = d.x > d.y ? (d.x > d.z ? 0 : 2) : (d.y > d.z ? 1 : 2);
    qsort(ord + first, n, sizeof(int), cmp);
    int m = n / 2; int l = build(first, m); int r = build(first + m, n - m); N[id].l = l; N[id].r = r;
  }
  return id;
}
static void refit(void) {
  for (int i = nn - 1; i >= 0; i--) {
    Node *a = &N[i];
    if (a->l < 0) {
      V lo = v(1e9, 1e9, 1e9), hi = v(-1e9, -1e9, -1e9); int m = 0;
      for (int k = 0; k < a->n; k++) { int t = ord[a->first + k]; m |= tmask[t];
        for (int j = 0; j < 3; j++) { V p = body[T[3 * t + j]]; lo.x = fminf(lo.x, p.x); lo.y = fminf(lo.y, p.y); lo.z = fminf(lo.z, p.z); hi.x = fmaxf(hi.x, p.x); hi.y = fmaxf(hi.y, p.y); hi.z = fmaxf(hi.z, p.z); } }
      a->lo = lo; a->hi = hi; a->mask = m;
    } else {
      Node *l = &N[a->l], *r = &N[a->r];
      a->lo = v(fminf(l->lo.x, r->lo.x), fminf(l->lo.y, r->lo.y), fminf(l->lo.z, r->lo.z));
      a->hi = v(fmaxf(l->hi.x, r->hi.x), fmaxf(l->hi.y, r->hi.y), fmaxf(l->hi.z, r->hi.z));
      a->mask = l->mask | r->mask;
    }
  }
}
static V closest(V p, V a, V b, V c, float *u, float *w) {  // Ericson
  V ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  float d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) { *u = 0; *w = 0; return a; }
  V bp = sub(p, b); float d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) { *u = 1; *w = 0; return b; }
  float vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { float t = d1 / (d1 - d3); *u = t; *w = 0; return add(a, mul(ab, t)); }
  V cp = sub(p, c); float d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) { *u = 0; *w = 1; return c; }
  float vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { float t = d2 / (d2 - d6); *u = 0; *w = t; return add(a, mul(ac, t)); }
  float va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) { float t = (d4 - d3) / ((d4 - d3) + (d5 - d6)); *u = 1 - t; *w = t; return add(b, mul(sub(c, b), t)); }
  float dn = 1 / (va + vb + vc); *u = vb * dn; *w = vc * dn;
  return add(a, add(mul(ab, *u), mul(ac, *w)));
}
static inline float boxd(Node *a, V p) {
  float x = fmaxf(fmaxf(a->lo.x - p.x, p.x - a->hi.x), 0), y = fmaxf(fmaxf(a->lo.y - p.y, p.y - a->hi.y), 0), z = fmaxf(fmaxf(a->lo.z - p.z, p.z - a->hi.z), 0);
  return x * x + y * y + z * z;
}
static float tritest(int t, V p, V *c, V *n) {
  float u, w; V a = body[T[3 * t]], b = body[T[3 * t + 1]], d = body[T[3 * t + 2]];
  *c = closest(p, a, b, d, &u, &w);
  V m = add(add(mul(bn[T[3 * t]], 1 - u - w), mul(bn[T[3 * t + 1]], u)), mul(bn[T[3 * t + 2]], w));
  float l = len(m); *n = l > 1e-9f ? mul(m, 1 / l) : v(0, 1, 0);
  V q = sub(p, *c); return dot(q, q);
}
static int nearest(V p, int mask, int guess, V *c, V *n, float *d2) {
  int best = -1; float bd = 0.06f * 0.06f; V cc, cn;
  if (guess >= 0) { float d = tritest(guess, p, &cc, &cn); if (d < bd) { bd = d; best = guess; *c = cc; *n = cn; } }
  int st[96], sp = 0; st[sp++] = 0;
  while (sp) {
    Node *a = &N[st[--sp]];
    if (!(a->mask & mask) || boxd(a, p) >= bd) continue;
    if (a->l < 0) {
      for (int k = 0; k < a->n; k++) { int t = ord[a->first + k]; if (!(tmask[t] & mask)) continue;
        float d = tritest(t, p, &cc, &cn); if (d < bd) { bd = d; best = t; *c = cc; *n = cn; } }
    } else {
      float dl = boxd(&N[a->l], p), dr = boxd(&N[a->r], p);
      if (dl < dr) { st[sp++] = a->r; st[sp++] = a->l; } else { st[sp++] = a->l; st[sp++] = a->r; }
    }
  }
  *d2 = bd; return best;
}

static float par(int c, char **a, const char *k, float d) {
  size_t n = strlen(k);
  for (int i = 3; i < c; i++) if (!strncmp(a[i], k, n) && a[i][n] == '=') return atof(a[i] + n + 1);
  return d;
}
static void rd(void *p, size_t s, FILE *f) { if (fread(p, 1, s, f) != s) { fprintf(stderr, "short read\n"); exit(2); } }

int main(int argc, char **argv) {
  FILE *f = fopen(argv[1], "rb"); int h[5]; rd(h, 20, f); nv = h[0]; ne = h[1]; nb = h[2]; nt = h[3]; K = h[4];
  X = malloc(nv * 12); G = malloc((size_t)K * nv * 12); pin = malloc(nv * 4); mass = malloc(nv * 4); vmask = malloc(nv * 4);
  E = malloc(ne * 8); rest = malloc(ne * 4); type = malloc(ne * 4); B = malloc((size_t)K * nb * 12); T = malloc(nt * 12); tmask = malloc(nt * 4); gap = malloc(nv * 4);
  rd(X, nv * 12, f); rd(G, (size_t)K * nv * 12, f); rd(pin, nv * 4, f); rd(mass, nv * 4, f); rd(vmask, nv * 4, f);
  rd(E, ne * 8, f); rd(rest, ne * 4, f); rd(type, ne * 4, f); rd(B, (size_t)K * nb * 12, f); rd(T, nt * 12, f); rd(tmask, nt * 4, f); rd(gap, nv * 4, f); fclose(f);
  int moves = par(argc, argv, "move", 400), settle = par(argc, argv, "settle", 200), nsub = par(argc, argv, "sub", 8);
  float dt = par(argc, argv, "dt", 1.0f / 240), damp = par(argc, argv, "damp", 4), g = par(argc, argv, "g", 9.81f), mu = par(argc, argv, "mu", 0.35f);
  float cs = par(argc, argv, "stretch", 2e-4f), cc = par(argc, argv, "compress", 2e-3f), csh = par(argc, argv, "shear", 6e-3f), cb = par(argc, argv, "bend", 4);
  float sr = par(argc, argv, "selfr", 0.006f), wz = par(argc, argv, "wind", 0), wy = par(argc, argv, "windup", 0), puff = par(argc, argv, "puff", 0);
  float turb = par(argc, argv, "turb", 0), tl = par(argc, argv, "turbl", 0.13f), tsym = par(argc, argv, "turbsym", 0);   // turbsym: 1 = mirrored left-right
  float carry = par(argc, argv, "carry", 1.0f), advh = par(argc, argv, "vmax", 0.004f);
  int nf4 = 0; (void)nf4;
  // shuffle the constraints: no directional bias
  srand(7);
  for (int i = ne - 1; i > 0; i--) { int j = (int)(((double)rand() / RAND_MAX) * i); int a = E[2 * i], b = E[2 * i + 1]; float r = rest[i]; int t = type[i];
    E[2 * i] = E[2 * j]; E[2 * i + 1] = E[2 * j + 1]; rest[i] = rest[j]; type[i] = type[j]; E[2 * j] = a; E[2 * j + 1] = b; rest[j] = r; type[j] = t; }
  V *vel = calloc(nv, 12), *P = malloc(nv * 12), *S0 = malloc(nv * 12), *cp = malloc(nv * 12), *cn = malloc(nv * 12), *X0 = malloc(nv * 12);
  memcpy(X0, X, nv * 12);
  float *w = malloc(nv * 4); V *force = calloc(nv, 12); int maxp = nv * 24, np = 0, *pairs = malloc((size_t)maxp * 8); int *hit = malloc(nv * 4), *near_ = malloc(nv * 4);
  for (int i = 0; i < nv; i++) { w[i] = pin[i] > 0.999f ? 0 : 1 / mass[i]; near_[i] = -1; }
  body = malloc(nb * 12); bn = malloc(nb * 12); memcpy(body, B, nb * 12);
  cen = malloc(nt * 12); ord = malloc(nt * 4); N = malloc(sizeof(Node) * (2 * nt + 8));
  for (int t = 0; t < nt; t++) { ord[t] = t; cen[t] = mul(add(add(body[T[3 * t]], body[T[3 * t + 1]]), body[T[3 * t + 2]]), 1.f / 3); }
  build(0, nt);
  // neighbour ring for normals (from stretch edges is not enough: use shear quads -> triangles)
  // per-vertex normals are rebuilt from the shear diagonals: each quad owns two (type 1), stored consecutively before the shuffle; use edge fans instead
  int hs = 1; while (hs < nv * 2) hs <<= 1;
  int *head = malloc(hs * 4), *nxt = malloc(nv * 4);
  FILE *o = fopen(argv[2], "wb"); fwrite(X, 12, nv, o);
  int total = moves + settle, wrote = 1;
  // quad faces come after the main block (optional) for normals
  for (int s = 1; s <= total; s++) {
    float t0 = fminf(1, (float)(s - 1) / moves) * (K - 1), t1 = fminf(1, (float)s / moves) * (K - 1);
    int k0 = (int)fminf(t0, K - 2), k1 = (int)fminf(t1, K - 2); float a0 = t0 - k0, a1 = t1 - k1;
    for (int i = 0; i < nb; i++) { body[i] = lerp(B[(size_t)k1 * nb + i], B[(size_t)(k1 + 1) * nb + i], a1); bn[i] = v(0, 0, 0); }
    for (int t = 0; t < nt; t++) { V a = body[T[3 * t]], b = body[T[3 * t + 1]], c = body[T[3 * t + 2]]; V n = cross(sub(b, a), sub(c, a)); for (int j = 0; j < 3; j++) bn[T[3 * t + j]] = add(bn[T[3 * t + j]], n); }
    for (int i = 0; i < nb; i++) { float l = len(bn[i]); if (l > 0) bn[i] = mul(bn[i], 1 / l); }
    refit();
    // carried start state
    for (int i = 0; i < nv; i++) {
      V ga = lerp(G[(size_t)k0 * nv + i], G[(size_t)(k0 + 1) * nv + i], a0), gb = lerp(G[(size_t)k1 * nv + i], G[(size_t)(k1 + 1) * nv + i], a1);
      if (w[i] == 0) { X[i] = P[i] = S0[i] = gb; vel[i] = v(0, 0, 0); continue; }
      X[i] = add(X[i], mul(sub(gb, ga), carry));
      if (pin[i] > 0.001f) X[i] = lerp(X[i], gb, pin[i] * 0.5f);
      S0[i] = X[i];
    }
    // contacts against the body: closest point as a plane for this step
    for (int i = 0; i < nv; i++) {
      hit[i] = 0; if (w[i] == 0) continue;
      V pp = add(X[i], mul(vel[i], dt * 0.5f));
      V c, n; float d2; int t = nearest(pp, vmask[i], near_[i], &c, &n, &d2); near_[i] = t;
      if (t < 0) { cn[i] = v(0, 0, 0); continue; }
      V q = sub(pp, c); float d = sqrtf(d2), sg = dot(q, n) >= 0 ? 1 : -1;
      if (d > 0.0015f) { V r = mul(q, sg / d); if (dot(r, n) > 0.35f) n = r; }
      cp[i] = c; cn[i] = n; if (sg * d < gap[i] + 0.012f) hit[i] = 1;
      // airflow, as an acceleration for the mean cloth mass
      force[i] = v(0, -g, 0);
      float nd = n.z * wz + n.y * wy, pr = (nd < 0 ? nd : nd * 0.45f) + puff;
      if (turb != 0) { V q = X[i]; q.x = tsym * fabsf(q.x) + (1 - tsym) * q.x; float k = 6.2832f / tl;               // standing ripples, mostly across the wind
        float a = sinf(k * (0.95f * q.z + 0.35f * q.y + 0.25f * q.x) + 1.7f * sinf(9 * q.x + 2) + 0.8f * sinf(13 * q.y)) * 0.6f
                + sinf(k * 1.7f * (0.7f * q.z - 0.5f * q.x + 0.55f * q.y) + 2.1f * sinf(7 * q.x - 5 * q.y)) * 0.4f;
        pr += turb * a; }
      force[i] = add(force[i], mul(n, pr));
    }
    if (sr > 0) {                                                           // self collision pairs through a hash grid
      np = 0; memset(head, -1, hs * 4); float R_ = sr * 1.5f, ic = 1 / R_;
      for (int i = 0; i < nv; i++) { int x = (int)floorf(X[i].x * ic), y = (int)floorf(X[i].y * ic), z = (int)floorf(X[i].z * ic); unsigned q = ((unsigned)x * 73856093u ^ (unsigned)y * 19349663u ^ (unsigned)z * 83492791u) & (hs - 1); nxt[i] = head[q]; head[q] = i; }
      for (int i = 0; i < nv; i++) { int x = (int)floorf(X[i].x * ic), y = (int)floorf(X[i].y * ic), z = (int)floorf(X[i].z * ic);
        for (int dx = -1; dx <= 1; dx++) for (int dy = -1; dy <= 1; dy++) for (int dz = -1; dz <= 1; dz++) {
          unsigned q = ((unsigned)(x + dx) * 73856093u ^ (unsigned)(y + dy) * 19349663u ^ (unsigned)(z + dz) * 83492791u) & (hs - 1);
          for (int j = head[q]; j >= 0; j = nxt[j]) { if (j <= i || np >= maxp) continue; V d = sub(X[i], X[j]); float l2 = dot(d, d); if (l2 >= R_ * R_ || l2 < 1e-14f) continue;
            V r = sub(X0[i], X0[j]); if (dot(r, r) < 4 * sr * sr) continue; pairs[2 * np] = i; pairs[2 * np + 1] = j; np++; } } }
    }
    float h_ = dt / nsub, kd = expf(-damp * h_ * (s > moves ? 1.0f + 2.0f * (s - moves) / (float)(settle + 1) : 1)), idt2 = 1 / (h_ * h_);
    float A[5] = {cs * idt2, csh * idt2, cb * idt2, cc * idt2, 0}, muS = 1 - powf(1 - mu, 1.0f / nsub);
    for (int ss = 0; ss < nsub; ss++) {
      for (int i = 0; i < nv; i++) { if (w[i] == 0) continue;
        V fv = near_[i] >= 0 ? force[i] : v(0, -g, 0); fv = mul(add(vel[i], mul(fv, h_)), kd);
        float l = len(fv) * dt; if (l > advh) fv = mul(fv, advh / l);
        S0[i] = X[i]; P[i] = add(X[i], mul(fv, h_)); }
      for (int k = 0; k < ne; k++) { int i = E[2 * k], j = E[2 * k + 1]; float ws = w[i] + w[j]; if (ws == 0) continue;
        V d = sub(P[i], P[j]); float l = len(d); if (l < 1e-9f) continue; float C = l - rest[k]; int t = type[k];
        if (t == 2 && C > 0) continue;
        float al = t == 0 ? (C > 0 ? A[0] : A[3]) : A[t];
        float dl = -C / (ws + al); V c = mul(d, dl / l); P[i] = add(P[i], mul(c, w[i])); P[j] = sub(P[j], mul(c, w[j])); }
      for (int k = 0; k < np; k++) { int i = pairs[2 * k], j = pairs[2 * k + 1]; V d = sub(P[i], P[j]); float l2 = dot(d, d), ws = w[i] + w[j]; if (l2 >= sr * sr || l2 < 1e-14f || ws == 0) continue;
        float l = sqrtf(l2), c = 0.5f * (sr - l) / l / ws; P[i] = add(P[i], mul(d, c * w[i])); P[j] = sub(P[j], mul(d, c * w[j])); }
      for (int i = 0; i < nv; i++) { if (w[i] == 0) continue;
        if (hit[i]) { float d = dot(sub(P[i], cp[i]), cn[i]) - gap[i];
          if (d < 0) { P[i] = sub(P[i], mul(cn[i], fmaxf(d, -0.0008f))); V m = sub(P[i], S0[i]); V tn = sub(m, mul(cn[i], dot(m, cn[i]))); P[i] = sub(P[i], mul(tn, muS)); } }
        vel[i] = mul(sub(P[i], S0[i]), 1 / h_); X[i] = P[i]; }
    }
    if (s <= moves) { int kk = (int)floorf((float)s / moves * (K - 1) + 1e-4f); while (wrote <= kk) { fwrite(X, 12, nv, o); wrote++; } }
    if (s % 100 == 0) { double e = 0; for (int i = 0; i < nv; i++) e += len(vel[i]); fprintf(stderr, "step %d mean speed %.4f\n", s, e / nv); }
  }
  while (wrote < K) { fwrite(X, 12, nv, o); wrote++; }
  fwrite(X, 12, nv, o); fclose(o); return 0;
}

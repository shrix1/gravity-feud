// Texture baking helpers. Build: clang -O3 -o bake bake.c -lpthread
//   bake raster in.bin out.bin         in : int32 n res; float uv[n][3][2]
//                                      out: int32 tri[res*res] (-1 empty); float bary[res*res][2]; uint8 inside[res*res]
//   bake ray in.bin out.bin            in : int32 nv nt nq; float v[nv][3], n[nv][3]; int32 t[nt][3]; float p[nq][3], d[nq][3], maxd
//                                      out: float dist[nq] (1e9 = miss, signed along d); float n[nq][3]; int32 tri[nq]
//   bake edt in.bin out.bin            in : int32 res; uint8 inside[res*res]   out: float distance to the nearest outside texel
//   bake ao in.bin out.bin             in : int32 nv nt nq rays; float v; int32 t; float p[nq][3], n[nq][3], maxd
//                                      out: float ao[nq]
#include <math.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
typedef struct { float x, y, z; } V;
static inline V sub(V a, V b) { V r = {a.x - b.x, a.y - b.y, a.z - b.z}; return r; }
static inline V add(V a, V b) { V r = {a.x + b.x, a.y + b.y, a.z + b.z}; return r; }
static inline V mul(V a, float s) { V r = {a.x * s, a.y * s, a.z * s}; return r; }
static inline float dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline V cross(V a, V b) { V r = {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; return r; }
static inline V norm(V a) { float l = sqrtf(dot(a, a)); return l > 1e-12f ? mul(a, 1 / l) : a; }
typedef struct { float lo[3], hi[3]; int l, first, n; } Node;
static int nv, nt, nq, nn = 0, rays = 32; static V *P, *Nn, *Q, *D; static int *T, *ord; static float *C, maxd, *od; static int *oi; static V *on; static Node *N;
static void rd(void *p, size_t s, FILE *f) { if (fread(p, 1, s, f) != s) { fprintf(stderr, "short read\n"); exit(2); } }
static void nth(int *a, int n, int k, int ax) {
  int lo = 0, hi = n - 1;
  while (lo < hi) { float p = C[3 * a[(lo + hi) / 2] + ax]; int i = lo, j = hi;
    while (i <= j) { while (C[3 * a[i] + ax] < p) i++; while (C[3 * a[j] + ax] > p) j--; if (i <= j) { int t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; } }
    if (k <= j) hi = j; else if (k >= i) lo = i; else return; }
}
static void build(int id, int first, int n) {
  Node *a = &N[id]; a->first = first; a->n = n; a->l = -1;
  for (int k = 0; k < 3; k++) { a->lo[k] = 1e9; a->hi[k] = -1e9; }
  for (int i = 0; i < n; i++) for (int j = 0; j < 3; j++) { float *p = (float *)&P[T[3 * ord[first + i] + j]]; for (int k = 0; k < 3; k++) { if (p[k] < a->lo[k]) a->lo[k] = p[k]; if (p[k] > a->hi[k]) a->hi[k] = p[k]; } }
  if (n <= 4) return;
  int ax = 0; float b = 0; for (int k = 0; k < 3; k++) if (a->hi[k] - a->lo[k] > b) { b = a->hi[k] - a->lo[k]; ax = k; }
  nth(ord + first, n, n / 2, ax); int l = nn; nn += 2; a->l = l; build(l, first, n / 2); build(l + 1, first + n / 2, n - n / 2);
}
static inline int box(const Node *a, V o, V inv, float tm) {
  float t0 = 0, t1 = tm; const float *op = (float *)&o, *ip = (float *)&inv;
  for (int k = 0; k < 3; k++) { float x = (a->lo[k] - op[k]) * ip[k], y = (a->hi[k] - op[k]) * ip[k]; if (x > y) { float t = x; x = y; y = t; } if (x > t0) t0 = x; if (y < t1) t1 = y; if (t0 > t1) return 0; }
  return 1;
}
static int cast(V o, V d, float tm, float *th, float *bu, float *bv, int any) {
  V inv = {1 / (fabsf(d.x) > 1e-9f ? d.x : 1e-9f), 1 / (fabsf(d.y) > 1e-9f ? d.y : 1e-9f), 1 / (fabsf(d.z) > 1e-9f ? d.z : 1e-9f)};
  int st[64], sp = 0, best = -1; st[sp++] = 0;
  while (sp) { Node *a = &N[st[--sp]]; if (!box(a, o, inv, tm)) continue;
    if (a->l < 0) { for (int i = 0; i < a->n; i++) { int t = ord[a->first + i]; V p0 = P[T[3 * t]], e1 = sub(P[T[3 * t + 1]], p0), e2 = sub(P[T[3 * t + 2]], p0), h = cross(d, e2); float de = dot(e1, h);
        if (fabsf(de) < 1e-14f) continue; float f = 1 / de; V s = sub(o, p0); float u = f * dot(s, h); if (u < 0 || u > 1) continue; V q = cross(s, e1); float w = f * dot(d, q); if (w < 0 || u + w > 1) continue;
        float tt = f * dot(e2, q); if (tt > 0 && tt < tm) { tm = tt; best = t; *th = tt; *bu = u; *bv = w; if (any) return t; } } }
    else { st[sp++] = a->l; st[sp++] = a->l + 1; } }
  return best;
}
static int mode;
static void *work(void *arg) {
  int id = (int)(size_t)arg;
  for (int i = id; i < nq; i += 4) {
    if (mode == 0) {
      float t1 = 1e9, t2 = 1e9, u1, v1, u2, v2; V d = norm(D[i]); V o = Q[i];
      V oo = sub(o, mul(d, 2e-5f)); int a = cast(oo, d, maxd, &t1, &u1, &v1, 0); V m = mul(d, -1); V o2 = add(o, mul(d, 2e-5f)); int b = cast(o2, m, maxd, &t2, &u2, &v2, 0);
      // prefer hits whose surface faces the same way
      V na = {0, 0, 0}, nb = na;
      if (a >= 0) na = norm(add(add(mul(Nn[T[3 * a]], 1 - u1 - v1), mul(Nn[T[3 * a + 1]], u1)), mul(Nn[T[3 * a + 2]], v1)));
      if (b >= 0) nb = norm(add(add(mul(Nn[T[3 * b]], 1 - u2 - v2), mul(Nn[T[3 * b + 1]], u2)), mul(Nn[T[3 * b + 2]], v2)));
      float ca = a >= 0 ? t1 + (dot(na, d) < 0.05f ? 10 : 0) : 1e9, cb = b >= 0 ? t2 + (dot(nb, d) < 0.05f ? 10 : 0) : 1e9;
      if (ca >= 10 && cb >= 10) { od[i] = 1e9; on[i] = d; oi[i] = -1; } else if (ca < cb) { od[i] = t1; on[i] = na; oi[i] = a; } else { od[i] = -t2; on[i] = nb; oi[i] = b; }
    } else {
      V n = norm(D[i]); V t = fabsf(n.y) < 0.9f ? (V){0, 1, 0} : (V){1, 0, 0}; V a = norm(cross(t, n)), b = cross(n, a); V o = add(Q[i], mul(n, 6e-4f)); float s = 0;
      unsigned h = (unsigned)i * 2654435761u; float r0 = (h & 0xffff) / 65536.f, r1 = (h >> 16) / 65536.f;
      for (int k = 0; k < rays; k++) { float u = fmodf((k + 0.5f) / rays + r0, 1), w = fmodf(k * 0.61803399f + r1, 1) * 6.2831853f, r = sqrtf(u), z = sqrtf(1 - u);
        V d = add(add(mul(a, r * cosf(w)), mul(b, r * sinf(w))), mul(n, z)); float th, bu, bv; int c = cast(o, d, maxd, &th, &bu, &bv, 0); if (c >= 0) { float f = 1 - th / maxd; s += f; } }
      od[i] = 1 - s / rays; }
  }
  return 0;
}
static void raster(FILE *f, FILE *o) {
  int h[2]; rd(h, 8, f); int n = h[0], R = h[1]; float *uv = malloc((size_t)n * 24); rd(uv, (size_t)n * 24, f);
  int *tri = malloc((size_t)R * R * 4); float *ba = calloc((size_t)R * R, 8), *ds = malloc((size_t)R * R * 4); unsigned char *in = calloc((size_t)R * R, 1);
  for (int i = 0; i < R * R; i++) { tri[i] = -1; ds[i] = 1e9; }
  for (int t = 0; t < n; t++) { float x[3], y[3]; for (int k = 0; k < 3; k++) { x[k] = uv[6 * t + 2 * k] * R - 0.5f; y[k] = uv[6 * t + 2 * k + 1] * R - 0.5f; }
    float A = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]); if (fabsf(A) < 1e-9f) continue; const float M = 1.6f;
    int x0 = fmaxf(0, floorf(fminf(fminf(x[0], x[1]), x[2]) - M)), x1 = fminf(R - 1, ceilf(fmaxf(fmaxf(x[0], x[1]), x[2]) + M)), y0 = fmaxf(0, floorf(fminf(fminf(y[0], y[1]), y[2]) - M)), y1 = fminf(R - 1, ceilf(fmaxf(fmaxf(y[0], y[1]), y[2]) + M));
    for (int j = y0; j <= y1; j++) for (int i = x0; i <= x1; i++) { size_t q = (size_t)j * R + i; if (in[q]) continue;
      float b1 = ((i - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (j - y[0])) / A, b2 = ((x[1] - x[0]) * (j - y[0]) - (i - x[0]) * (y[1] - y[0])) / A;
      if (b1 >= -1e-5f && b2 >= -1e-5f && b1 + b2 <= 1 + 1e-5f) { in[q] = 1; tri[q] = t; ba[2 * q] = b1; ba[2 * q + 1] = b2; ds[q] = 0; continue; }
      float bd = 1e9, c1 = 0, c2 = 0; for (int k = 0; k < 3; k++) { int m = (k + 1) % 3; float ex = x[m] - x[k], ey = y[m] - y[k], s = ((i - x[k]) * ex + (j - y[k]) * ey) / fmaxf(ex * ex + ey * ey, 1e-12f); s = s < 0 ? 0 : s > 1 ? 1 : s;
        float dx = i - x[k] - s * ex, dy = j - y[k] - s * ey, dd = dx * dx + dy * dy; if (dd < bd) { bd = dd; float w[3] = {0, 0, 0}; w[k] = 1 - s; w[m] = s; c1 = w[1]; c2 = w[2]; } }
      if (bd < M * M && bd < ds[q]) { ds[q] = bd; tri[q] = t; ba[2 * q] = c1; ba[2 * q + 1] = c2; } } }
  fwrite(tri, 4, (size_t)R * R, o); fwrite(ba, 8, (size_t)R * R, o); fwrite(in, 1, (size_t)R * R, o);
}
static void edt1(float *f, int n, float *d, int *v, float *z) {
  int k = 0; v[0] = 0; z[0] = -1e20f; z[1] = 1e20f;
  for (int q = 1; q < n; q++) { float s; do { int p = v[k]; s = ((f[q] + (float)q * q) - (f[p] + (float)p * p)) / (2.f * q - 2.f * p); } while (s <= z[k] && --k >= 0); k++; v[k] = q; z[k] = s; z[k + 1] = 1e20f; }
  k = 0; for (int q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (float)(q - v[k]) * (q - v[k]) + f[v[k]]; }
}
static void edt(FILE *f, FILE *o) {
  int R; rd(&R, 4, f); unsigned char *m = malloc((size_t)R * R); rd(m, (size_t)R * R, f); float *g = malloc((size_t)R * R * 4), *a = malloc(R * 4), *d = malloc(R * 4), *z = malloc((R + 1) * 4); int *v = malloc(R * 4);
  for (size_t i = 0; i < (size_t)R * R; i++) g[i] = m[i] ? 1e9f : 0;
  for (int x = 0; x < R; x++) { for (int y = 0; y < R; y++) a[y] = g[(size_t)y * R + x]; edt1(a, R, d, v, z); for (int y = 0; y < R; y++) g[(size_t)y * R + x] = d[y]; }
  for (int y = 0; y < R; y++) { edt1(g + (size_t)y * R, R, d, v, z); for (int x = 0; x < R; x++) g[(size_t)y * R + x] = sqrtf(d[x]); }
  fwrite(g, 4, (size_t)R * R, o);
}
int main(int c, char **a) {
  FILE *f = fopen(a[2], "rb"), *o = fopen(a[3], "wb");
  if (!strcmp(a[1], "raster")) { raster(f, o); fclose(o); return 0; }
  if (!strcmp(a[1], "edt")) { edt(f, o); fclose(o); return 0; }
  mode = !strcmp(a[1], "ao"); int h[4]; rd(h, mode ? 16 : 12, f); nv = h[0]; nt = h[1]; nq = h[2]; if (mode) rays = h[3];
  P = malloc((size_t)nv * 12); rd(P, (size_t)nv * 12, f); if (!mode) { Nn = malloc((size_t)nv * 12); rd(Nn, (size_t)nv * 12, f); }
  T = malloc((size_t)nt * 12); rd(T, (size_t)nt * 12, f); Q = malloc((size_t)nq * 12); D = malloc((size_t)nq * 12); rd(Q, (size_t)nq * 12, f); rd(D, (size_t)nq * 12, f); rd(&maxd, 4, f);
  C = malloc((size_t)nt * 12); ord = malloc((size_t)nt * 4); N = malloc(sizeof(Node) * (size_t)(2 * nt + 2));
  for (int t = 0; t < nt; t++) { ord[t] = t; V m = add(add(P[T[3 * t]], P[T[3 * t + 1]]), P[T[3 * t + 2]]); C[3 * t] = m.x; C[3 * t + 1] = m.y; C[3 * t + 2] = m.z; }
  nn = 1; build(0, 0, nt); od = malloc((size_t)nq * 4); on = mode ? 0 : malloc((size_t)nq * 12); oi = malloc((size_t)nq * 4);
  pthread_t th[4]; for (size_t i = 0; i < 4; i++) pthread_create(&th[i], 0, work, (void *)i); for (int i = 0; i < 4; i++) pthread_join(th[i], 0);
  fwrite(od, 4, nq, o); if (!mode) { fwrite(on, 12, nq, o); fwrite(oi, 4, nq, o); } fclose(o); return 0;
}

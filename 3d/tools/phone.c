/* The slow parts of phone.py: making a shape simpler, and filling the gaps of a picture.
   phone.py compiles it by itself. */
#include <math.h>
#include <stdlib.h>
#include <string.h>

/* ------------------------------------------------------------ simpler shapes
   Edges are folded away one at a time, the least noticeable first: a corner moves onto its neighbour and is gone.
   Nothing new is made, so every corner that stays keeps its own normal, its places in the pictures and its light.
   How noticeable a fold is is measured the usual way (Garland and Heckbert): the mean square distance from all the
   faces that used to meet there, and how far off the normal, the pictures and the light are from what they were.
   All of it comes in units of what may go unnoticed, so 1 is the most that is allowed.

   A corner is a place, and at seams and hard edges several of them share a place (a piece each side). Those only fold
   along the seam, all sides together; the rim of an open surface only folds along the rim. */

typedef struct { double a[6], b[3], c, w; } Q; /* x'Ax + 2bx + c */

static void q_add(Q *q, const Q *r) { for (int i = 0; i < 6; i++) q->a[i] += r->a[i]; for (int i = 0; i < 3; i++) q->b[i] += r->b[i]; q->c += r->c; q->w += r->w; }
static void q_plane(Q *q, const double *n, double d, double w) {
  q->a[0] += w * n[0] * n[0]; q->a[1] += w * n[1] * n[1]; q->a[2] += w * n[2] * n[2]; q->a[3] += w * n[0] * n[1]; q->a[4] += w * n[0] * n[2]; q->a[5] += w * n[1] * n[2];
  for (int i = 0; i < 3; i++) q->b[i] += w * n[i] * d; q->c += w * d * d;
}
static double q_at(const Q *q, const double *p) {
  double x = p[0], y = p[1], z = p[2];
  return q->a[0] * x * x + q->a[1] * y * y + q->a[2] * z * z + 2 * (q->a[3] * x * y + q->a[4] * x * z + q->a[5] * y * z) + 2 * (q->b[0] * x + q->b[1] * y + q->b[2] * z) + q->c;
}
static void sub(const double *a, const double *b, double *o) { for (int i = 0; i < 3; i++) o[i] = a[i] - b[i]; }
static double dot(const double *a, const double *b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
static void cross(const double *a, const double *b, double *o) { o[0] = a[1] * b[2] - a[2] * b[1]; o[1] = a[2] * b[0] - a[0] * b[2]; o[2] = a[0] * b[1] - a[1] * b[0]; }

typedef struct { int *v, n, m; } List;
static void push(List *l, int x) { if (l->n == l->m) l->v = realloc(l->v, sizeof(int) * (l->m = l->m ? l->m * 2 : 8)); l->v[l->n++] = x; }

typedef struct { double e; int p, q, stamp; } Fold;
typedef struct {
  int nv, np, na, nt; const double *pos; const int *pid; const float *at; const int *cls; int *tri; char *dead;
  List *tris; Q *qp, *qa; double *g; /* for each corner and each thing it carries: how that changes from place to place (3), and its value at the origin */
  double *err; int *stamp; Fold *heap; int hn, hm; const double *place; double small;
} Mesh;

static void heap_push(Mesh *m, Fold f) {
  if (m->hn == m->hm) m->heap = realloc(m->heap, sizeof(Fold) * (m->hm = m->hm ? m->hm * 2 : 1024));
  int i = m->hn++;
  while (i && m->heap[(i - 1) / 2].e > f.e) { m->heap[i] = m->heap[(i - 1) / 2]; i = (i - 1) / 2; }
  m->heap[i] = f;
}
static Fold heap_pop(Mesh *m) {
  Fold top = m->heap[0], f = m->heap[--m->hn]; int i = 0;
  for (;;) { int c = 2 * i + 1; if (c >= m->hn) break; if (c + 1 < m->hn && m->heap[c + 1].e < m->heap[c].e) c++; if (m->heap[c].e >= f.e) break; m->heap[i] = m->heap[c]; i = c; }
  if (m->hn) m->heap[i] = f;
  return top;
}
static int has(const Mesh *m, int t, int p) { for (int k = 0; k < 3; k++) if (m->pid[m->tri[t * 3 + k]] == p) return k; return -1; }
static void tidy(Mesh *m, int p) { List *l = &m->tris[p]; int n = 0; for (int i = 0; i < l->n; i++) if (!m->dead[l->v[i]]) l->v[n++] = l->v[i]; l->n = n; }

/* How many faces meet along the edge from p to r */
static int along(const Mesh *m, int p, int r) { int n = 0; const List *l = &m->tris[p]; for (int i = 0; i < l->n; i++) if (has(m, l->v[i], r) >= 0) n++; return n; }

#define MOST 24
/* Whether p may move onto q, which piece of q each piece of p becomes, and what that costs (below 0: it may not) */
static double fold(const Mesh *m, int p, int q, int *from, int *to, int *pieces) {
  const List *l = &m->tris[p]; int n = 0, shared = 0, opp[8];
  for (int i = 0; i < l->n; i++) {
    int t = l->v[i], kq = has(m, t, q); if (kq < 0) continue;
    int a = m->tri[t * 3 + has(m, t, p)], b = m->tri[t * 3 + kq], known = 0;
    if (shared >= 2) return -1; /* more than two faces on one edge */
    opp[shared++] = m->pid[m->tri[t * 3 + 3 - kq - has(m, t, p)]];
    for (int j = 0; j < n; j++) if (from[j] == a) { if (to[j] != b) return -1; known = 1; }
    if (!known) { if (m->cls[a] != m->cls[b]) return -1; from[n] = a; to[n++] = b; }
  }
  if (!shared) return -1;
  int rims = 0;
  for (int i = 0; i < l->n; i++) {
    int t = l->v[i], kp = has(m, t, p), a = m->tri[t * 3 + kp], ok = 0;
    for (int j = 0; j < n; j++) ok |= from[j] == a;
    if (!ok) return -1; /* a piece that does not reach q */
    for (int k = 1; k < 3; k++) {
      int r = m->pid[m->tri[t * 3 + (kp + k) % 3]], c = along(m, p, r);
      if (c > 2) return -1;
      if (c == 1) rims++;
      /* a neighbour of both must be one of the corners opposite, or the surface would fold onto itself */
      if (r != q && r != opp[0] && (shared < 2 || r != opp[1]) && along(m, q, r)) return -1;
    }
  }
  if (rims && (shared != 1 || rims > 2)) return -1;
  /* no face may turn over, or go thin */
  const double *P = m->place + p * 3, *N = m->place + q * 3;
  for (int i = 0; i < l->n; i++) {
    int t = l->v[i]; if (has(m, t, q) >= 0) continue;
    int kp = has(m, t, p); const double *A = m->place + m->pid[m->tri[t * 3 + (kp + 1) % 3]] * 3, *B = m->place + m->pid[m->tri[t * 3 + (kp + 2) % 3]] * 3;
    double e[3], f[3], g[3], n0[3], n1[3]; sub(B, A, e); sub(P, A, f); sub(N, A, g); cross(e, f, n0); cross(e, g, n1);
    double d = dot(n0, n1), l0 = dot(n0, n0), l1 = dot(n1, n1); if (d <= 0 || d * d < .0625 * l0 * l1 || l1 < 1e-9 * dot(e, e) * dot(e, e)) return -1;
  }
  const Q *qp = m->qp + p; double e = qp->w > 0 ? fabs(q_at(qp, N)) / qp->w : 0;
  for (int j = 0; j < n && m->na; j++) {
    const Q *qa = m->qa + from[j]; if (qa->w <= 0) continue;
    const double *g = m->g + (size_t)from[j] * m->na * 4; const float *s = m->at + (size_t)to[j] * m->na; double x = q_at(qa, N);
    for (int k = 0; k < m->na; k++) x += s[k] * s[k] * qa->w - 2 * s[k] * (g[k * 4] * N[0] + g[k * 4 + 1] * N[1] + g[k * 4 + 2] * N[2] + g[k * 4 + 3]);
    e += fabs(x) / (qa->w > m->small ? qa->w : m->small); /* (off by as much, but in fewer points of the picture than that, it shows less) */
  }
  *pieces = n;
  return sqrt(e) + m->err[p];
}
static void offer(Mesh *m, int p) {
  int from[MOST], to[MOST], n; tidy(m, p); const List *l = &m->tris[p]; Fold best = { 1e30, p, -1, ++m->stamp[p] };
  if (l->n > 60) return;
  for (int i = 0; i < l->n; i++) for (int k = 0; k < 3; k++) {
    int q = m->pid[m->tri[l->v[i] * 3 + k]]; if (q == p || q == best.q) continue;
    double e = fold(m, p, q, from, to, &n); if (e >= 0 && e < best.e) { best.e = e; best.q = q; }
  }
  if (best.q >= 0) heap_push(m, best);
}

/* place: np places (scaled so that 1 is as far as anything may move); pid: which place each corner is in; at: na numbers for each
   corner (scaled alike); cls: corners of different kinds never become one another; small: the area below which what a corner carries matters less. tri is changed. Gives how many triangles are left. */
int simplify(int nv, int np, const double *place, const int *pid, int na, const float *at, const int *cls, int nt, int *tri, double most, int least, double rim, double seam, double small) {
  Mesh m = { nv, np, na, nt }; m.place = place; m.pid = pid; m.at = at; m.cls = cls; m.tri = tri; m.small = small;
  m.dead = calloc(nt, 1); m.tris = calloc(np, sizeof(List)); m.qp = calloc(np, sizeof(Q)); m.qa = calloc(nv, sizeof(Q)); m.g = calloc((size_t)nv * (na ? na : 1) * 4, sizeof(double)); m.err = calloc(np, sizeof(double)); m.stamp = calloc(np, sizeof(int));
  int left = 0;
  for (int t = 0; t < nt; t++) {
    int *v = tri + t * 3, p[3]; for (int k = 0; k < 3; k++) p[k] = pid[v[k]];
    if (p[0] == p[1] || p[1] == p[2] || p[2] == p[0]) { m.dead[t] = 1; continue; }
    left++; for (int k = 0; k < 3; k++) push(&m.tris[p[k]], t);
    const double *A = place + p[0] * 3, *B = place + p[1] * 3, *C = place + p[2] * 3; double e[3], f[3], n[3]; sub(B, A, e); sub(C, A, f); cross(e, f, n);
    double l = sqrt(dot(n, n)), w = l / 2; if (l < 1e-12) continue;
    for (int k = 0; k < 3; k++) n[k] /= l;
    for (int k = 0; k < 3; k++) { q_plane(m.qp + p[k], n, -dot(n, A), w); m.qp[p[k]].w += w; }
    /* how each thing changes along this face */
    double ee = dot(e, e), ff = dot(f, f), ef = dot(e, f), det = ee * ff - ef * ef; if (na && det < 1e-18) continue;
    for (int j = 0; j < na; j++) {
      double s0 = at[(size_t)v[0] * na + j], s1 = at[(size_t)v[1] * na + j] - s0, s2 = at[(size_t)v[2] * na + j] - s0, u = (s1 * ff - s2 * ef) / det, z = (s2 * ee - s1 * ef) / det, g[3];
      for (int k = 0; k < 3; k++) g[k] = e[k] * u + f[k] * z;
      double d = s0 - dot(g, A);
      for (int k = 0; k < 3; k++) { q_plane(m.qa + v[k], g, d, w); double *o = m.g + ((size_t)v[k] * na + j) * 4; o[0] += g[0] * w; o[1] += g[1] * w; o[2] += g[2] * w; o[3] += d * w; }
    }
    for (int k = 0; k < 3; k++) m.qa[v[k]].w += w;
  }
  /* rims and seams hold their own line: a face standing on each of their edges */
  for (int t = 0; t < nt; t++) { if (m.dead[t]) continue;
    const double *A = place + pid[tri[t * 3]] * 3, *B = place + pid[tri[t * 3 + 1]] * 3, *C = place + pid[tri[t * 3 + 2]] * 3; double e[3], f[3], n[3]; sub(B, A, e); sub(C, A, f); cross(e, f, n);
    for (int k = 0; k < 3; k++) {
      int a = tri[t * 3 + k], b = tri[t * 3 + (k + 1) % 3], p = pid[a], q = pid[b], c = along(&m, p, q), split = 0;
      if (c == 2) { const List *l = &m.tris[p]; for (int i = 0; i < l->n; i++) { int s = l->v[i]; if (s == t || has(&m, s, q) < 0) continue; split = tri[s * 3 + has(&m, s, p)] != a || tri[s * 3 + has(&m, s, q)] != b; } }
      double w = c == 1 ? rim : split ? seam : 0; if (!w) continue;
      double d[3], s[3]; sub(place + q * 3, place + p * 3, d); cross(d, n, s); double l = sqrt(dot(s, s)); if (l < 1e-12) continue; for (int j = 0; j < 3; j++) s[j] /= l;
      w *= dot(d, d); q_plane(m.qp + p, s, -dot(s, place + p * 3), w); q_plane(m.qp + q, s, -dot(s, place + p * 3), w);
    }
  }
  for (int p = 0; p < np; p++) offer(&m, p);
  while (m.hn && left > least) {
    Fold f = heap_pop(&m); if (f.stamp != m.stamp[f.p] || f.e > most) { if (f.stamp == m.stamp[f.p]) break; continue; }
    int from[MOST], to[MOST], n; double e = fold(&m, f.p, f.q, from, to, &n); if (e < 0 || e > f.e * 1.0001 + 1e-9) { offer(&m, f.p); continue; }
    List *l = &m.tris[f.p];
    for (int i = 0; i < l->n; i++) {
      int t = l->v[i]; if (has(&m, t, f.q) >= 0) { m.dead[t] = 1; left--; continue; }
      int k = has(&m, t, f.p); for (int j = 0; j < n; j++) if (from[j] == tri[t * 3 + k]) { tri[t * 3 + k] = to[j]; break; }
      push(&m.tris[f.q], t);
    }
    l->n = 0; m.stamp[f.p]++; q_add(m.qp + f.q, m.qp + f.p); if (e > m.err[f.q]) m.err[f.q] = e;
    for (int j = 0; j < n; j++) { q_add(m.qa + to[j], m.qa + from[j]); for (int k = 0; k < na * 4; k++) m.g[(size_t)to[j] * na * 4 + k] += m.g[(size_t)from[j] * na * 4 + k]; }
    /* everyone round about thinks again */
    tidy(&m, f.q); List near = { 0 }; for (int i = 0; i < m.tris[f.q].n; i++) for (int k = 0; k < 3; k++) { int p = pid[tri[m.tris[f.q].v[i] * 3 + k]], known = 0; for (int j = 0; j < near.n; j++) known |= near.v[j] == p; if (!known) push(&near, p); }
    for (int i = 0; i < near.n; i++) tidy(&m, near.v[i]); for (int i = 0; i < near.n; i++) offer(&m, near.v[i]);
    free(near.v);
  }
  int n = 0; for (int t = 0; t < nt; t++) if (!m.dead[t]) { if (n != t) memcpy(tri + n * 3, tri + t * 3, sizeof(int) * 3); n++; }
  for (int p = 0; p < np; p++) free(m.tris[p].v);
  free(m.dead); free(m.tris); free(m.qp); free(m.qa); free(m.g); free(m.err); free(m.stamp); free(m.heap);
  return n;
}

/* Fill what is empty in a picture (w by h, n numbers a point, `full` 0..1 says how much is there) from what is round it, smoothly:
   averaged into ever smaller copies, and back from the smallest. */
void fill(int w, int h, int n, float *pic, float *full) {
  if (w <= 1 && h <= 1) return;
  int W = (w + 1) / 2, H = (h + 1) / 2; float *p = calloc((size_t)W * H * n, sizeof(float)), *f = calloc((size_t)W * H, sizeof(float));
  for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) { float a = full[y * w + x]; if (a <= 0) continue; size_t o = (size_t)(y / 2) * W + x / 2; f[o] += a; for (int k = 0; k < n; k++) p[o * n + k] += a * pic[((size_t)y * w + x) * n + k]; }
  for (int i = 0; i < W * H; i++) if (f[i] > 0) { for (int k = 0; k < n; k++) p[(size_t)i * n + k] /= f[i]; f[i] = f[i] > 1 ? 1 : f[i]; }
  fill(W, H, n, p, f);
  for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
    size_t o = (size_t)y * w + x; float a = full[o]; if (a >= 1) continue;
    float u = x * .5f - .25f, v = y * .5f - .25f; int i = (int)floorf(u), j = (int)floorf(v); float fx = u - i, fy = v - j; int i1 = i + 1 < W ? i + 1 : W - 1, j1 = j + 1 < H ? j + 1 : H - 1; if (i < 0) i = 0; if (j < 0) j = 0;
    for (int k = 0; k < n; k++) {
      float s = (p[((size_t)j * W + i) * n + k] * (1 - fx) + p[((size_t)j * W + i1) * n + k] * fx) * (1 - fy) + (p[((size_t)j1 * W + i) * n + k] * (1 - fx) + p[((size_t)j1 * W + i1) * n + k] * fx) * fy;
      pic[o * n + k] = a * pic[o * n + k] + (1 - a) * s;
    }
    full[o] = 1;
  }
  free(p); free(f);
}

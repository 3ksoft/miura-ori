import { buildOrigamiMesh } from "./build";
import type { BuiltOrigamiMesh, CreaseKind, CreaseSpec, OrigamiMaterialConfig, Vec2, Vec3 } from "./types";

export type SymmetryMode = "none" | "mirrorX" | "mirrorZ" | "quad" | "d4" | "radial4";

export interface DrawnCrease {
  id: number;
  /** Optional stroke group id so a single 3D fold-through stroke undoes cleanly across all layers. */
  groupId?: number;
  a: Vec2;
  b: Vec2;
  /** True extends the line through [a, b] all the way to the sheet boundary; false keeps segment [a, b]. */
  fullLine: boolean;
  kind: "valley" | "mountain";
  /** Target fold magnitude in degrees (15..180). Sign comes from `kind`. */
  angleDeg: number;
  /** 1-based sequential stage index (creases with the same `step` fold simultaneously). */
  step: number;
  symmetry: SymmetryMode;
}

export interface SlicePlane3DOptions {
  /** Point on the 3D cutting plane. */
  planeOrigin: Vec3;
  /** Unit normal of the 3D cutting plane. */
  planeNormal: Vec3;
  /** Unit vector pointing toward the viewer / "up" side of the sheet (determines automatic M/V parity per layer). */
  viewUp: Vec3;
  /** Desired fold direction as viewed from `viewUp`. Upside-down layers automatically flip Valley <-> Mountain! */
  kind: "valley" | "mountain";
  angleDeg: number;
  step: number;
  /** Optional finite segment clip along the cutting line in 3D. */
  segmentClip?: {
    axisDir: Vec3;
    minProj: number;
    maxProj: number;
  };
  size?: number;
  groupId?: number;
}

export interface ExpandedCreaseSegment {
  a: Vec2;
  b: Vec2;
  kind: "valley" | "mountain";
  angleDeg: number;
  step: number;
  sourceId: number;
}

export interface CustomOrigamiOptions {
  size?: number;
  pinBase?: boolean;
  material?: Partial<OrigamiMaterialConfig>;
}

const EPS = 1e-6;
const WELD_EPS = 1e-4;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function dist2(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function cross2(a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** Clip an infinite 2D line passing through `p0` and `p1` to the square `[-half, half]^2`. */
export function clipLineToSquare(p0: Vec2, p1: Vec2, half = 0.5): [Vec2, Vec2] | null {
  const dx = p1[0] - p0[0];
  const dz = p1[1] - p0[1];
  if (Math.hypot(dx, dz) < EPS) return null;

  let tMin = -Infinity;
  let tMax = Infinity;
  const clipAxis = (p: number, d: number): boolean => {
    if (Math.abs(d) < 1e-12) {
      return p >= -half - EPS && p <= half + EPS;
    }
    let t0 = (-half - p) / d;
    let t1 = (half - p) / d;
    if (t0 > t1) [t0, t1] = [t1, t0];
    tMin = Math.max(tMin, t0);
    tMax = Math.min(tMax, t1);
    return tMin <= tMax + EPS;
  };

  if (!clipAxis(p0[0], dx) || !clipAxis(p0[1], dz)) return null;
  if (!Number.isFinite(tMin) || !Number.isFinite(tMax) || tMax - tMin < 1e-4) return null;

  const a: Vec2 = [clamp(p0[0] + dx * tMin, -half, half), clamp(p0[1] + dz * tMin, -half, half)];
  const b: Vec2 = [clamp(p0[0] + dx * tMax, -half, half), clamp(p0[1] + dz * tMax, -half, half)];
  if (dist2(a, b) < 1e-4) return null;
  return [a, b];
}

/** Clip a finite 2D segment `[p0, p1]` to the square `[-half, half]^2` (Liang-Barsky). */
export function clipSegmentToSquare(p0: Vec2, p1: Vec2, half = 0.5): [Vec2, Vec2] | null {
  const dx = p1[0] - p0[0];
  const dz = p1[1] - p0[1];
  let tMin = 0;
  let tMax = 1;
  const clipAxis = (p: number, d: number): boolean => {
    if (Math.abs(d) < 1e-12) return p >= -half - EPS && p <= half + EPS;
    let t0 = (-half - p) / d;
    let t1 = (half - p) / d;
    if (t0 > t1) [t0, t1] = [t1, t0];
    tMin = Math.max(tMin, t0);
    tMax = Math.min(tMax, t1);
    return tMin <= tMax + EPS;
  };
  if (!clipAxis(p0[0], dx) || !clipAxis(p0[1], dz)) return null;
  const a: Vec2 = [clamp(p0[0] + dx * tMin, -half, half), clamp(p0[1] + dz * tMin, -half, half)];
  const b: Vec2 = [clamp(p0[0] + dx * tMax, -half, half), clamp(p0[1] + dz * tMax, -half, half)];
  if (dist2(a, b) < 1e-4) return null;
  return [a, b];
}

/**
 * Huzita-Hatori Axiom 2 ("Fold point A onto point B"):
 * returns the exact perpendicular bisector crease axis clipped to the square.
 */
export function foldPointToPointCrease(a: Vec2, b: Vec2, half = 0.5): [Vec2, Vec2] | null {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  if (Math.hypot(dx, dz) < 1e-4) return null;
  const mid: Vec2 = [0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1])];
  const p1: Vec2 = [mid[0] - dz, mid[1] + dx];
  return clipLineToSquare(mid, p1, half);
}

/**
 * Huzita-Hatori Axiom 3 ("Fold edge 1 onto edge 2"):
 * returns the exact angle bisector (or midline if parallel) clipped to the square.
 * When two edges intersect, chooses the bisector closer to `hintPoint` (or the sheet center).
 */
export function angleBisectorCrease(
  e1a: Vec2,
  e1b: Vec2,
  e2a: Vec2,
  e2b: Vec2,
  hintPoint: Vec2 = [0, 0],
  half = 0.5,
): [Vec2, Vec2] | null {
  const d1x = e1b[0] - e1a[0];
  const d1z = e1b[1] - e1a[1];
  const l1 = Math.hypot(d1x, d1z);
  const d2x = e2b[0] - e2a[0];
  const d2z = e2b[1] - e2a[1];
  const l2 = Math.hypot(d2x, d2z);
  if (l1 < EPS || l2 < EPS) return null;

  const u1: Vec2 = [d1x / l1, d1z / l1];
  const u2: Vec2 = [d2x / l2, d2z / l2];
  const denom = u1[0] * u2[1] - u1[1] * u2[0];

  // Parallel lines -> midline halfway between them.
  if (Math.abs(denom) < 1e-6) {
    const mid1: Vec2 = [0.5 * (e1a[0] + e1b[0]), 0.5 * (e1a[1] + e1b[1])];
    const mid2: Vec2 = [0.5 * (e2a[0] + e2b[0]), 0.5 * (e2a[1] + e2b[1])];
    const mid: Vec2 = [0.5 * (mid1[0] + mid2[0]), 0.5 * (mid1[1] + mid2[1])];
    return clipLineToSquare(mid, [mid[0] + u1[0], mid[1] + u1[1]], half);
  }

  // Exact intersection point of the two supporting lines.
  const rx = e2a[0] - e1a[0];
  const rz = e2a[1] - e1a[1];
  const t = (rx * u2[1] - rz * u2[0]) / denom;
  const inter: Vec2 = [e1a[0] + u1[0] * t, e1a[1] + u1[1] * t];

  // Two orthogonal candidate bisectors: u1 + u2 and u1 - u2.
  const candDirs: Vec2[] = [
    [u1[0] + u2[0], u1[1] + u2[1]],
    [u1[0] - u2[0], u1[1] - u2[1]],
  ];

  // Pick the bisector that actually crosses the square and passes closest to hintPoint
  // (preferring the interior angle between the two segments' midpoints).
  const segMid1: Vec2 = [0.5 * (e1a[0] + e1b[0]), 0.5 * (e1a[1] + e1b[1])];
  const segMid2: Vec2 = [0.5 * (e2a[0] + e2b[0]), 0.5 * (e2a[1] + e2b[1])];
  const v1x = segMid1[0] - inter[0];
  const v1z = segMid1[1] - inter[1];
  const v2x = segMid2[0] - inter[0];
  const v2z = segMid2[1] - inter[1];
  const lv1 = Math.hypot(v1x, v1z);
  const lv2 = Math.hypot(v2x, v2z);
  const targetDir: Vec2 =
    lv1 > EPS && lv2 > EPS
      ? [v1x / lv1 + v2x / lv2, v1z / lv1 + v2z / lv2]
      : [hintPoint[0] - inter[0], hintPoint[1] - inter[1]];
  const tLen = Math.hypot(targetDir[0], targetDir[1]);

  let bestSeg: [Vec2, Vec2] | null = null;
  let bestScore = -Infinity;
  for (const dir of candDirs) {
    const dl = Math.hypot(dir[0], dir[1]);
    if (dl < EPS) continue;
    const clipped = clipLineToSquare(inter, [inter[0] + dir[0], inter[1] + dir[1]], half);
    if (!clipped) continue;
    const align = tLen > EPS ? Math.abs((dir[0] * targetDir[0] + dir[1] * targetDir[1]) / (dl * tLen)) : 1;
    // Slight preference for longer interior segments when alignment ties.
    const score = align * 10 + dist2(clipped[0], clipped[1]);
    if (score > bestScore) {
      bestScore = score;
      bestSeg = clipped;
    }
  }
  return bestSeg;
}

function symmetryTransforms(mode: SymmetryMode): ((p: Vec2) => Vec2)[] {
  switch (mode) {
    case "none":
      return [(p) => [p[0], p[1]]];
    case "mirrorX":
      return [(p) => [p[0], p[1]], (p) => [-p[0], p[1]]];
    case "mirrorZ":
      return [(p) => [p[0], p[1]], (p) => [p[0], -p[1]]];
    case "quad":
      return [
        (p) => [p[0], p[1]],
        (p) => [-p[0], p[1]],
        (p) => [p[0], -p[1]],
        (p) => [-p[0], -p[1]],
      ];
    case "radial4":
      return [
        (p) => [p[0], p[1]],
        (p) => [-p[1], p[0]],
        (p) => [-p[0], -p[1]],
        (p) => [p[1], -p[0]],
      ];
    case "d4":
      return [
        (p) => [p[0], p[1]],
        (p) => [-p[0], p[1]],
        (p) => [p[0], -p[1]],
        (p) => [-p[0], -p[1]],
        (p) => [p[1], p[0]],
        (p) => [-p[1], p[0]],
        (p) => [p[1], -p[0]],
        (p) => [-p[1], -p[0]],
      ];
  }
}

function isSameSegment(a1: Vec2, b1: Vec2, a2: Vec2, b2: Vec2, tol = 5e-4): boolean {
  return (
    (dist2(a1, a2) < tol && dist2(b1, b2) < tol) ||
    (dist2(a1, b2) < tol && dist2(b1, a2) < tol)
  );
}

/** Expand a single drawn crease via its symmetry group, clipping to `[-half, half]^2` and deduplicating. */
export function expandCreaseWithSymmetry(crease: DrawnCrease, half = 0.5): ExpandedCreaseSegment[] {
  const base = crease.fullLine
    ? clipLineToSquare(crease.a, crease.b, half)
    : clipSegmentToSquare(crease.a, crease.b, half);
  if (!base) return [];

  const out: ExpandedCreaseSegment[] = [];
  for (const tf of symmetryTransforms(crease.symmetry)) {
    const rawA = tf(base[0]);
    const rawB = tf(base[1]);
    const clipped = crease.fullLine
      ? clipLineToSquare(rawA, rawB, half)
      : clipSegmentToSquare(rawA, rawB, half);
    if (!clipped) continue;
    const [ca, cb] = clipped;
    // Skip segments lying strictly on the sheet perimeter border.
    const onSameBorder =
      (Math.abs(ca[0] + half) < 1e-4 && Math.abs(cb[0] + half) < 1e-4) ||
      (Math.abs(ca[0] - half) < 1e-4 && Math.abs(cb[0] - half) < 1e-4) ||
      (Math.abs(ca[1] + half) < 1e-4 && Math.abs(cb[1] + half) < 1e-4) ||
      (Math.abs(ca[1] - half) < 1e-4 && Math.abs(cb[1] - half) < 1e-4);
    if (onSameBorder) continue;
    if (out.some((s) => isSameSegment(s.a, s.b, ca, cb))) continue;
    out.push({
      a: ca,
      b: cb,
      kind: crease.kind,
      angleDeg: crease.angleDeg,
      step: crease.step,
      sourceId: crease.id,
    });
  }
  return out;
}

export function expandAllCreases(creases: readonly DrawnCrease[], half = 0.5): ExpandedCreaseSegment[] {
  const all: ExpandedCreaseSegment[] = [];
  for (const c of creases) {
    for (const seg of expandCreaseWithSymmetry(c, half)) {
      all.push(seg);
    }
  }
  return all;
}

/** Collect magnetic snap points: corners, 1/4 & 1/2 edge marks, center, crease endpoints, and intersections. */
export function extractSnapPoints(creases: readonly DrawnCrease[], half = 0.5): Vec2[] {
  const pts: Vec2[] = [];
  const add = (p: Vec2) => {
    if (!pts.some((q) => dist2(p, q) < 1e-4)) pts.push(p);
  };
  const marks = [-half, -half * 0.5, 0, half * 0.5, half];
  for (const x of marks) {
    add([x, -half]);
    add([x, half]);
    add([-half, x]);
    add([half, x]);
  }
  add([0, 0]);

  const segs = expandAllCreases(creases, half);
  for (const s of segs) {
    add(s.a);
    add(s.b);
    add([0.5 * (s.a[0] + s.b[0]), 0.5 * (s.a[1] + s.b[1])]);
  }
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const hit = segmentIntersection2D(segs[i]!.a, segs[i]!.b, segs[j]!.a, segs[j]!.b);
      if (hit) add(hit.point);
    }
  }
  return pts;
}

function segmentIntersection2D(
  a: Vec2,
  b: Vec2,
  c: Vec2,
  d: Vec2,
): { point: Vec2; t: number; u: number } | null {
  const rX = b[0] - a[0];
  const rZ = b[1] - a[1];
  const sX = d[0] - c[0];
  const sZ = d[1] - c[1];
  const denom = rX * sZ - rZ * sX;
  if (Math.abs(denom) < 1e-10) return null;
  const qpX = c[0] - a[0];
  const qpZ = c[1] - a[1];
  const t = (qpX * sZ - qpZ * sX) / denom;
  const u = (qpX * rZ - qpZ * rX) / denom;
  if (t < -1e-5 || t > 1 + 1e-5 || u < -1e-5 || u > 1 + 1e-5) return null;
  const tc = clamp(t, 0, 1);
  return { point: [a[0] + rX * tc, a[1] + rZ * tc], t: tc, u: clamp(u, 0, 1) };
}

function projectPointOnSegmentT(p: Vec2, a: Vec2, b: Vec2, tol = 2e-4): number | null {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-12) return null;
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / lenSq;
  if (t < -1e-4 || t > 1 + 1e-4) return null;
  const qx = a[0] + dx * t;
  const qz = a[1] + dz * t;
  if (Math.hypot(p[0] - qx, p[1] - qz) > tol) return null;
  return clamp(t, 0, 1);
}

interface AtomicSeg {
  a: number;
  b: number;
  crease?: {
    kind: "valley" | "mountain";
    angleDeg: number;
    step: number;
  };
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/**
 * Exact Bowyer-Watson Delaunay triangulation of 2D points inside `[-half, half]^2`,
 * followed by Sloan constrained-edge recovery + Delaunay optimization of interior unconstrained edges.
 * Handles arbitrary PSLGs: crossings, dangling internal endpoints, degree-8+ vertices, zero T-junctions!
 */
function constrainedDelaunay2D(pts: Vec2[], constrainedEdges: [number, number][], half: number): [number, number, number][] {
  const n = pts.length;
  // Super-triangle comfortably containing [-half, half]^2.
  const S = half * 20;
  const allPts: Vec2[] = [
    ...pts,
    [-S, -S],
    [3 * S, -S],
    [-S, 3 * S],
  ];
  const s0 = n;
  const s1 = n + 1;
  const s2 = n + 2;

  type Tri = [number, number, number];
  let tris: Tri[] = [[s0, s1, s2]];

  const inCircumcircle = (tri: Tri, p: Vec2): boolean => {
    const a = allPts[tri[0]]!;
    const b = allPts[tri[1]]!;
    const c = allPts[tri[2]]!;
    // Ensure CCW orientation for determinant sign.
    const orient = cross2(a, b, c);
    const ax = a[0] - p[0];
    const ay = a[1] - p[1];
    const bx = b[0] - p[0];
    const by = b[1] - p[1];
    const cx = c[0] - p[0];
    const cy = c[1] - p[1];
    const det =
      (ax * ax + ay * ay) * (bx * cy - cx * by) -
      (bx * bx + by * by) * (ax * cy - cx * ay) +
      (cx * cx + cy * cy) * (ax * by - bx * ay);
    return orient > 0 ? det > 1e-12 : det < -1e-12;
  };

  // 1. Bowyer-Watson incremental insertion.
  for (let pi = 0; pi < n; pi++) {
    const p = allPts[pi]!;
    const bad: Tri[] = [];
    const good: Tri[] = [];
    for (const tri of tris) {
      if (inCircumcircle(tri, p)) bad.push(tri);
      else good.push(tri);
    }
    const edgeCount = new Map<string, { a: number; b: number; count: number }>();
    for (const [ta, tb, tc] of bad) {
      for (const [ea, eb] of [
        [ta, tb],
        [tb, tc],
        [tc, ta],
      ] as [number, number][]) {
        const k = edgeKey(ea, eb);
        const entry = edgeCount.get(k);
        if (entry) entry.count++;
        else edgeCount.set(k, { a: ea, b: eb, count: 1 });
      }
    }
    tris = good;
    for (const { a, b, count } of edgeCount.values()) {
      if (count !== 1) continue;
      const cr = cross2(allPts[a]!, allPts[b]!, p);
      if (cr > 0) tris.push([a, b, pi]);
      else tris.push([b, a, pi]);
    }
  }

  // Remove triangles referencing super-triangle vertices or near-zero area slivers.
  tris = tris.filter(([a, b, c]) => {
    if (a >= n || b >= n || c >= n) return false;
    return Math.abs(cross2(pts[a]!, pts[b]!, pts[c]!)) > 1e-10;
  });

  // 2. Sloan constrained-edge recovery: flip crossing diagonals until every constrained edge exists.
  const strictCross = (a: number, b: number, c: number, d: number): boolean => {
    if (a === c || a === d || b === c || b === d) return false;
    const pa = pts[a]!;
    const pb = pts[b]!;
    const pc = pts[c]!;
    const pd = pts[d]!;
    const o1 = cross2(pa, pb, pc);
    const o2 = cross2(pa, pb, pd);
    const o3 = cross2(pc, pd, pa);
    const o4 = cross2(pc, pd, pb);
    return o1 * o2 < -1e-12 && o3 * o4 < -1e-12;
  };

  const findEdgeTris = (u: number, v: number): { ti: number; opp: number }[] => {
    const res: { ti: number; opp: number }[] = [];
    for (let ti = 0; ti < tris.length; ti++) {
      const [a, b, c] = tris[ti]!;
      const hasU = a === u || b === u || c === u;
      const hasV = a === v || b === v || c === v;
      if (hasU && hasV) {
        const opp = a !== u && a !== v ? a : b !== u && b !== v ? b : c;
        res.push({ ti, opp });
      }
    }
    return res;
  };

  const tryFlipEdge = (u: number, v: number): [number, number] | null => {
    const adj = findEdgeTris(u, v);
    if (adj.length !== 2) return null;
    const t0 = adj[0]!;
    const t1 = adj[1]!;
    const p = t0.opp;
    const q = t1.opp;
    if (p === q) return null;
    // Strictly convex quad check: p and q must lie on opposite sides of (u, v) AND u, v on opposite sides of (p, q).
    const c1 = cross2(pts[p]!, pts[q]!, pts[u]!);
    const c2 = cross2(pts[p]!, pts[q]!, pts[v]!);
    const c3 = cross2(pts[u]!, pts[v]!, pts[p]!);
    const c4 = cross2(pts[u]!, pts[v]!, pts[q]!);
    if (c1 * c2 >= -1e-12 || c3 * c4 >= -1e-12) return null;

    // Replace both triangles with CCW-oriented (p, q, u) and (q, p, v).
    tris[t0.ti] = cross2(pts[p]!, pts[q]!, pts[u]!) > 0 ? [p, q, u] : [q, p, u];
    tris[t1.ti] = cross2(pts[q]!, pts[p]!, pts[v]!) > 0 ? [q, p, v] : [p, q, v];
    return [p, q];
  };

  const constrainedSet = new Set<string>(constrainedEdges.map(([a, b]) => edgeKey(a, b)));

  for (const [cu, cv] of constrainedEdges) {
    if (findEdgeTris(cu, cv).length > 0) continue;
    // Gather all unique triangulation edges strictly crossing (cu, cv).
    const queue: [number, number][] = [];
    const seen = new Set<string>();
    for (const [a, b, c] of tris) {
      for (const [ea, eb] of [
        [a, b],
        [b, c],
        [c, a],
      ] as [number, number][]) {
        const k = edgeKey(ea, eb);
        if (seen.has(k)) continue;
        if (strictCross(ea, eb, cu, cv)) {
          seen.add(k);
          queue.push([ea, eb]);
        }
      }
    }
    let guard = 0;
    while (queue.length > 0 && guard < 2000) {
      guard++;
      const [ea, eb] = queue.shift()!;
      const flipped = tryFlipEdge(ea, eb);
      if (!flipped) {
        queue.push([ea, eb]);
        continue;
      }
      const [na, nb] = flipped;
      if (strictCross(na, nb, cu, cv)) {
        queue.push([na, nb]);
      }
    }
  }

  // 3. Local Delaunay flip optimization on unconstrained edges (improves aspect ratio cleanly).
  for (let pass = 0; pass < 6; pass++) {
    let flippedAny = false;
    const edgeSeen = new Set<string>();
    for (let ti = 0; ti < tris.length; ti++) {
      const [a, b, c] = tris[ti]!;
      for (const [ea, eb] of [
        [a, b],
        [b, c],
        [c, a],
      ] as [number, number][]) {
        const k = edgeKey(ea, eb);
        if (edgeSeen.has(k) || constrainedSet.has(k)) continue;
        edgeSeen.add(k);
        const adj = findEdgeTris(ea, eb);
        if (adj.length !== 2) continue;
        const p = adj[0]!.opp;
        const q = adj[1]!.opp;
        if (inCircumcircle(tris[adj[0]!.ti]!, pts[q]!)) {
          if (tryFlipEdge(ea, eb)) flippedAny = true;
        }
      }
    }
    if (!flippedAny) break;
  }

  // Filter out any exterior or degenerate triangles.
  return tris.filter(([a, b, c]) => {
    const cx = (pts[a]![0] + pts[b]![0] + pts[c]![0]) / 3;
    const cz = (pts[a]![1] + pts[b]![1] + pts[c]![1]) / 3;
    return (
      Math.abs(cx) <= half + 1e-4 &&
      Math.abs(cz) <= half + 1e-4 &&
      Math.abs(cross2(pts[a]!, pts[b]!, pts[c]!)) > 1e-9
    );
  });
}

/**
 * Compile an arbitrary list of user-drawn creases (with symmetry, sequential stages, full lines or segments)
 * into a watertight, manifold `BuiltOrigamiMesh` ready for GPU XPBD + VT+EE+FT simulation!
 */
export function buildCustomOrigamiMesh(
  creases: readonly DrawnCrease[],
  opts: CustomOrigamiOptions = {},
): BuiltOrigamiMesh {
  const size = opts.size ?? 1.0;
  const half = size * 0.5;
  const pinBase = opts.pinBase ?? false;

  const expanded = expandAllCreases(creases, half);

  // Blank sheet fallback: clean 2x2 quad grid so the empty canvas is immediately interactive.
  if (expanded.length === 0) {
    const xs = [-half, 0, half];
    const zs = [-half, 0, half];
    const positions: Vec3[] = [];
    const uvs: Vec2[] = [];
    for (const z of zs) {
      for (const x of xs) {
        positions.push([x, 0, z]);
        uvs.push([(x + half) / size, (z + half) / size]);
      }
    }
    const triangles: [number, number, number][] = [];
    for (let iz = 0; iz < 2; iz++) {
      for (let ix = 0; ix < 2; ix++) {
        const v00 = iz * 3 + ix;
        const v10 = v00 + 1;
        const v01 = v00 + 3;
        const v11 = v01 + 1;
        if ((ix + iz) % 2 === 0) {
          triangles.push([v00, v01, v11], [v00, v11, v10]);
        } else {
          triangles.push([v00, v01, v10], [v10, v01, v11]);
        }
      }
    }
    const pinned = pinBase ? [0, 1, 3, 4] : [];
    return buildOrigamiMesh({
      name: "Custom Crease Studio (blank)",
      positions,
      uvs,
      triangles,
      creases: [],
      pinned,
      ...(opts.material ? { material: opts.material } : {}),
    });
  }

  // Build PSLG segments: 4 outer border edges + all expanded crease segments.
  interface RawSeg {
    a: Vec2;
    b: Vec2;
    crease?: { kind: "valley" | "mountain"; angleDeg: number; step: number };
  }
  const rawSegs: RawSeg[] = [
    { a: [-half, -half], b: [half, -half] },
    { a: [half, -half], b: [half, half] },
    { a: [half, half], b: [-half, half] },
    { a: [-half, half], b: [-half, -half] },
    ...expanded.map((s) => ({
      a: s.a,
      b: s.b,
      crease: { kind: s.kind, angleDeg: s.angleDeg, step: s.step },
    })),
  ];

  // Collect split parameters t in [0, 1] for every raw segment from all pairwise intersections & endpoints.
  const splitTs: number[][] = rawSegs.map(() => [0, 1]);
  for (let i = 0; i < rawSegs.length; i++) {
    const si = rawSegs[i]!;
    for (let j = i + 1; j < rawSegs.length; j++) {
      const sj = rawSegs[j]!;
      const hit = segmentIntersection2D(si.a, si.b, sj.a, sj.b);
      if (hit) {
        splitTs[i]!.push(hit.t);
        splitTs[j]!.push(hit.u);
      } else {
        // Check collinear / endpoint-on-segment touches.
        for (const p of [sj.a, sj.b]) {
          const t = projectPointOnSegmentT(p, si.a, si.b);
          if (t !== null) splitTs[i]!.push(t);
        }
        for (const p of [si.a, si.b]) {
          const u = projectPointOnSegmentT(p, sj.a, sj.b);
          if (u !== null) splitTs[j]!.push(u);
        }
      }
    }
  }

  // Weld 2D vertices and build unique atomic segments.
  const pts2D: Vec2[] = [];
  const weldVertex = (p: Vec2): number => {
    for (let i = 0; i < pts2D.length; i++) {
      if (dist2(pts2D[i]!, p) < WELD_EPS) return i;
    }
    const idx = pts2D.length;
    pts2D.push([clamp(p[0], -half, half), clamp(p[1], -half, half)]);
    return idx;
  };

  const atomicMap = new Map<string, AtomicSeg>();
  for (let i = 0; i < rawSegs.length; i++) {
    const seg = rawSegs[i]!;
    const ts = splitTs[i]!.sort((x, y) => x - y);
    const uniqTs: number[] = [];
    for (const t of ts) {
      if (uniqTs.length === 0 || t - uniqTs[uniqTs.length - 1]! > 1e-4) {
        uniqTs.push(t);
      }
    }
    for (let k = 0; k < uniqTs.length - 1; k++) {
      const t0 = uniqTs[k]!;
      const t1 = uniqTs[k + 1]!;
      const p0: Vec2 = [seg.a[0] + (seg.b[0] - seg.a[0]) * t0, seg.a[1] + (seg.b[1] - seg.a[1]) * t0];
      const p1: Vec2 = [seg.a[0] + (seg.b[0] - seg.a[0]) * t1, seg.a[1] + (seg.b[1] - seg.a[1]) * t1];
      const va = weldVertex(p0);
      const vb = weldVertex(p1);
      if (va === vb) continue;
      const key = edgeKey(va, vb);
      const existing = atomicMap.get(key);
      // Later crease definitions override earlier ones; border edges never override creases.
      if (!existing || seg.crease) {
        atomicMap.set(key, { a: va, b: vb, ...(seg.crease ? { crease: seg.crease } : {}) });
      }
    }
  }

  const constrainedEdges: [number, number][] = [];
  for (const s of atomicMap.values()) {
    constrainedEdges.push([s.a, s.b]);
  }

  // Triangulate with Constrained Delaunay.
  const tris2D = constrainedDelaunay2D(pts2D, constrainedEdges, half);

  // Convert to 3D flat sheet (y = 0) with consistent +Y normal winding.
  // In 3D (x, 0, z), cross(pb - pa, pc - pa).y = (bz - az)*(cx - ax) - (bx - ax)*(cz - az) = -cross2(a, b, c).
  // So flipping [a, c, b] when cross2(a, b, c) > 0 guarantees +Y normal!
  const triangles: [number, number, number][] = tris2D.map(([a, b, c]) =>
    cross2(pts2D[a]!, pts2D[b]!, pts2D[c]!) > 0 ? [a, c, b] : [a, b, c],
  );

  const positions: Vec3[] = pts2D.map(([x, z]) => [x, 0, z]);
  const uvs: Vec2[] = pts2D.map(([x, z]) => [(x + half) / size, (z + half) / size]);

  // Compute sequential [tStart, tEnd] windows from distinct sorted step indices.
  const uniqueSteps = Array.from(
    new Set(
      Array.from(atomicMap.values())
        .map((s) => s.crease?.step)
        .filter((s): s is number => s !== undefined),
    ),
  ).sort((a, b) => a - b);
  const stepRank = new Map<number, number>();
  uniqueSteps.forEach((s, idx) => stepRank.set(s, idx));
  const numSteps = Math.max(1, uniqueSteps.length);

  const creaseSpecs: CreaseSpec[] = [];
  for (const s of atomicMap.values()) {
    if (!s.crease) continue;
    const rank = stepRank.get(s.crease.step) ?? 0;
    const gap = numSteps > 1 ? 0.04 : 0;
    const slot = (1 - gap * (numSteps - 1)) / numSteps;
    const tStart = rank * (slot + gap);
    const tEnd = Math.min(1, tStart + slot);
    const rad = (clamp(s.crease.angleDeg, 1, 180) * Math.PI) / 180;
    const kind: CreaseKind = s.crease.kind;
    creaseSpecs.push({
      a: s.a,
      b: s.b,
      kind,
      targetAngle: kind === "valley" ? rad : -rad,
      tStart,
      tEnd,
    });
  }

  // Optional base pin: pick the largest-area triangle (tie-broken by proximity to bottom-center)
  // so small folding corner flaps (like an airplane's nose) are never accidentally pinned!
  const pinned: number[] = [];
  if (pinBase && triangles.length > 0) {
    let bestTri = triangles[0]!;
    let bestScore = -Infinity;
    for (const tri of triangles) {
      const cx = (pts2D[tri[0]]![0] + pts2D[tri[1]]![0] + pts2D[tri[2]]![0]) / 3;
      const cz = (pts2D[tri[0]]![1] + pts2D[tri[1]]![1] + pts2D[tri[2]]![1]) / 3;
      const area = 0.5 * Math.abs(cross2(pts2D[tri[0]]!, pts2D[tri[1]]!, pts2D[tri[2]]!));
      const score = area * 10 - Math.hypot(cx, cz - half) * 0.2;
      if (score > bestScore) {
        bestScore = score;
        bestTri = tri;
      }
    }
    pinned.push(bestTri[0], bestTri[1], bestTri[2]);
  }

  return buildOrigamiMesh({
    name: `Custom Crease Studio (${creases.length} strokes)`,
    positions,
    uvs,
    triangles,
    creases: creaseSpecs,
    pinned,
    ...(opts.material ? { material: opts.material } : {}),
  });
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function len3(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

function mergeCollinear2DSegments(
  segs: { a: Vec2; b: Vec2; kind: "valley" | "mountain" }[],
): { a: Vec2; b: Vec2; kind: "valley" | "mountain" }[] {
  const result = segs.map((s) => ({ a: [s.a[0], s.a[1]] as Vec2, b: [s.b[0], s.b[1]] as Vec2, kind: s.kind }));
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < result.length && !changed; i++) {
      const si = result[i]!;
      const diX = si.b[0] - si.a[0];
      const diZ = si.b[1] - si.a[1];
      const li = Math.hypot(diX, diZ);
      if (li < 1e-6) continue;
      const ux = diX / li;
      const uz = diZ / li;
      for (let j = i + 1; j < result.length; j++) {
        const sj = result[j]!;
        if (sj.kind !== si.kind) continue;
        const djX = sj.b[0] - sj.a[0];
        const djZ = sj.b[1] - sj.a[1];
        const lj = Math.hypot(djX, djZ);
        if (lj < 1e-6) continue;
        // Parallel check (cross product ~ 0)
        if (Math.abs(ux * (djZ / lj) - uz * (djX / lj)) > 0.025) continue;
        // Collinear distance from sj.a to line of si
        const perp = Math.abs((sj.a[0] - si.a[0]) * (-uz) + (sj.a[1] - si.a[1]) * ux);
        if (perp > 3e-3) continue;
        // Project endpoints onto si's axis and check overlap / touching
        const pA0 = 0;
        const pA1 = li;
        let pB0 = (sj.a[0] - si.a[0]) * ux + (sj.a[1] - si.a[1]) * uz;
        let pB1 = (sj.b[0] - si.a[0]) * ux + (sj.b[1] - si.a[1]) * uz;
        if (pB0 > pB1) [pB0, pB1] = [pB1, pB0];
        if (pB1 < pA0 - 4e-3 || pB0 > pA1 + 4e-3) continue;
        const tMin = Math.min(pA0, pB0);
        const tMax = Math.max(pA1, pB1);
        si.a = [si.a[0] + ux * tMin, si.a[1] + uz * tMin];
        si.b = [si.a[0] + ux * (tMax - tMin), si.a[1] + uz * (tMax - tMin)];
        result.splice(j, 1);
        changed = true;
        break;
      }
    }
  }
  return result;
}

/**
 * 3D Fold-Through-Layers slicer:
 * Intersects a 3D cutting plane with EVERY triangle of the currently folded 3D mesh,
 * maps each layer's cut back to 2D rest coordinates via barycentric UV interpolation,
 * and automatically flips Valley <-> Mountain parity for upside-down layers!
 */
export function sliceFoldedMesh3D(
  verts: readonly { pos: Vec3; uv: Vec2 }[],
  tris: readonly { a: number; b: number; c: number }[],
  opts: SlicePlane3DOptions,
): Omit<DrawnCrease, "id">[] {
  const size = opts.size ?? 1.0;
  const half = size * 0.5;
  const nLen = len3(opts.planeNormal);
  const uLen = len3(opts.viewUp);
  if (nLen < 1e-8 || uLen < 1e-8) return [];
  const pN: Vec3 = [opts.planeNormal[0] / nLen, opts.planeNormal[1] / nLen, opts.planeNormal[2] / nLen];
  const vUp: Vec3 = [opts.viewUp[0] / uLen, opts.viewUp[1] / uLen, opts.viewUp[2] / uLen];

  const rawCuts: { a: Vec2; b: Vec2; kind: "valley" | "mountain" }[] = [];

  for (const tri of tris) {
    const va = verts[tri.a];
    const vb = verts[tri.b];
    const vc = verts[tri.c];
    if (!va || !vb || !vc) continue;

    const faceN = cross3(sub3(vb.pos, va.pos), sub3(vc.pos, va.pos));
    const fl = len3(faceN);
    if (fl < 1e-9) continue;
    const triN: Vec3 = [faceN[0] / fl, faceN[1] / fl, faceN[2] / fl];
    // Skip triangles nearly coplanar with the cutting plane itself.
    if (Math.abs(dot3(triN, pN)) > 0.96) continue;

    const triV = [va, vb, vc] as const;
    const d = [
      dot3(sub3(va.pos, opts.planeOrigin), pN),
      dot3(sub3(vb.pos, opts.planeOrigin), pN),
      dot3(sub3(vc.pos, opts.planeOrigin), pN),
    ] as const;

    const hits: { pos: Vec3; uv: Vec2 }[] = [];
    const pushHit = (pos: Vec3, uv: Vec2) => {
      for (const h of hits) {
        if (len3(sub3(h.pos, pos)) < 1e-4) return;
      }
      hits.push({ pos, uv });
    };

    for (let e = 0; e < 3; e++) {
      const i0 = e;
      const i1 = (e + 1) % 3;
      const d0 = d[i0]!;
      const d1 = d[i1]!;
      if (Math.abs(d0) <= 1e-5) {
        pushHit(triV[i0]!.pos, triV[i0]!.uv);
      } else if (d0 * d1 < 0) {
        const t = d0 / (d0 - d1);
        const p0 = triV[i0]!.pos;
        const p1 = triV[i1]!.pos;
        const uv0 = triV[i0]!.uv;
        const uv1 = triV[i1]!.uv;
        pushHit(
          [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t, p0[2] + (p1[2] - p0[2]) * t],
          [uv0[0] + (uv1[0] - uv0[0]) * t, uv0[1] + (uv1[1] - uv0[1]) * t],
        );
      }
    }

    if (hits.length !== 2) continue;
    let h0 = hits[0]!;
    let h1 = hits[1]!;

    // Optional finite segment clip along the cutting line in 3D.
    if (opts.segmentClip) {
      const { axisDir, minProj, maxProj } = opts.segmentClip;
      let s0 = dot3(sub3(h0.pos, opts.planeOrigin), axisDir);
      let s1 = dot3(sub3(h1.pos, opts.planeOrigin), axisDir);
      if (s0 > s1) {
        [s0, s1] = [s1, s0];
        [h0, h1] = [h1, h0];
      }
      if (s1 < minProj - 1e-4 || s0 > maxProj + 1e-4) continue;
      const span = s1 - s0;
      if (span > 1e-6) {
        const c0 = clamp((Math.max(s0, minProj) - s0) / span, 0, 1);
        const c1 = clamp((Math.min(s1, maxProj) - s0) / span, 0, 1);
        if (c1 - c0 < 1e-4) continue;
        const lerpUv = (u: number): Vec2 => [
          h0.uv[0] + (h1.uv[0] - h0.uv[0]) * u,
          h0.uv[1] + (h1.uv[1] - h0.uv[1]) * u,
        ];
        h0 = { pos: h0.pos, uv: lerpUv(c0) };
        h1 = { pos: h1.pos, uv: lerpUv(c1) };
      }
    }

    const r0Raw: Vec2 = [clamp((h0.uv[0] - 0.5) * size, -half, half), clamp((h0.uv[1] - 0.5) * size, -half, half)];
    const r1Raw: Vec2 = [clamp((h1.uv[0] - 0.5) * size, -half, half), clamp((h1.uv[1] - 0.5) * size, -half, half)];
    // Snap endpoints close to an existing mesh vertex (e.g. a slightly open 175° fold nose tip)
    // so multi-layer cuts share exact vertices with zero micro-sliver triangles!
    const snapToRestVert = (p: Vec2): Vec2 => {
      let best: Vec2 = p;
      let bestD = 0.012 * size;
      for (const v of verts) {
        const vx = (v.uv[0] - 0.5) * size;
        const vz = (v.uv[1] - 0.5) * size;
        const d = Math.hypot(p[0] - vx, p[1] - vz);
        if (d < bestD) {
          bestD = d;
          best = [vx, vz];
        }
      }
      return best;
    };
    const r0 = snapToRestVert(r0Raw);
    const r1 = snapToRestVert(r1Raw);
    if (dist2(r0, r1) < 2e-3) continue;

    // Skip cuts lying strictly on the sheet perimeter border.
    const onBorder =
      (Math.abs(r0[0] + half) < 1e-3 && Math.abs(r1[0] + half) < 1e-3) ||
      (Math.abs(r0[0] - half) < 1e-3 && Math.abs(r1[0] - half) < 1e-3) ||
      (Math.abs(r0[1] + half) < 1e-3 && Math.abs(r1[1] + half) < 1e-3) ||
      (Math.abs(r0[1] - half) < 1e-3 && Math.abs(r1[1] - half) < 1e-3);
    if (onBorder) continue;

    // Automatic Maekawa parity: right-side-up faces keep `kind`; upside-down folded layers flip M <-> V!
    const upsideDown = dot3(triN, vUp) < 0;
    const layerKind: "valley" | "mountain" = upsideDown
      ? opts.kind === "valley"
        ? "mountain"
        : "valley"
      : opts.kind;

    rawCuts.push({ a: r0, b: r1, kind: layerKind });
  }

  const merged = mergeCollinear2DSegments(rawCuts);
  return merged.map((seg) => ({
    ...(opts.groupId !== undefined ? { groupId: opts.groupId } : {}),
    a: seg.a,
    b: seg.b,
    fullLine: false,
    kind: seg.kind,
    angleDeg: opts.angleDeg,
    step: opts.step,
    symmetry: "none" as SymmetryMode,
  }));
}

/** Ready-to-edit starter origami blueprints for the Crease Studio! */
export const CUSTOM_BLUEPRINTS: Record<string, { label: string; creases: DrawnCrease[] }> = {
  airplane: {
    label: "Paper Airplane (Dart)",
    creases: [
      // Step 1: fold top corners to center line (45 deg nose flaps, Mirror X)
      {
        id: 1,
        groupId: 1,
        a: [-0.5, 0.0],
        b: [0.0, -0.5],
        fullLine: false,
        kind: "valley",
        angleDeg: 175,
        step: 1,
        symmetry: "mirrorX",
      },
      // Step 2: fold BOTH bottom layer (22.5 deg Valley) AND upside-down white nose flap (22.5 deg Mountain)!
      {
        id: 2,
        groupId: 2,
        a: [0.0, -0.5],
        b: [-0.41421356, 0.5],
        fullLine: false,
        kind: "valley",
        angleDeg: 175,
        step: 2,
        symmetry: "mirrorX",
      },
      {
        id: 3,
        groupId: 2,
        a: [0.0, -0.5],
        b: [-0.5, -0.29289322],
        fullLine: false,
        kind: "mountain",
        angleDeg: 175,
        step: 2,
        symmetry: "mirrorX",
      },
      // Step 3: fold body in half down (Mountain along center spine)
      {
        id: 4,
        groupId: 3,
        a: [0.0, -0.5],
        b: [0.0, 0.5],
        fullLine: true,
        kind: "mountain",
        angleDeg: 170,
        step: 3,
        symmetry: "none",
      },
      // Step 4: fold wings back out horizontally through ALL four layers of each half.
      // Wing line sits at phi = atan(0.18) from the spine in the folded state; unfolded, it appears at
      // phi (base, up -> V), 45-phi (base strip, down -> M), 45+phi (nose flap, up -> V), 90-phi (nose flap, down -> M).
      {
        id: 5,
        groupId: 4,
        a: [0.0, -0.5],
        b: [-0.18, 0.5],
        fullLine: false,
        kind: "valley",
        angleDeg: 95,
        step: 4,
        symmetry: "mirrorX",
      },
      {
        id: 6,
        groupId: 4,
        a: [0.0, -0.5],
        b: [-0.5, 0.21951],
        fullLine: false,
        kind: "mountain",
        angleDeg: 95,
        step: 4,
        symmetry: "mirrorX",
      },
      {
        id: 7,
        groupId: 4,
        a: [0.0, -0.5],
        b: [-0.5, -0.15254],
        fullLine: false,
        kind: "valley",
        angleDeg: 95,
        step: 4,
        symmetry: "mirrorX",
      },
      {
        id: 8,
        groupId: 4,
        a: [0.0, -0.5],
        b: [-0.5, -0.41],
        fullLine: false,
        kind: "mountain",
        angleDeg: 95,
        step: 4,
        symmetry: "mirrorX",
      },
    ],
  },
  cup: {
    label: "Paper Cup",
    // Compiled from the flat-fold sequence: diagonal -> right corner to left edge -> left corner to right edge
    // -> front point up over the flaps, back point up behind. Multi-layer creases are exact reflections.
    creases: [
      { id: 1, groupId: 1, a: [0.5, -0.5], b: [-0.5, 0.5], fullLine: false, kind: "valley", angleDeg: 178, step: 1, symmetry: "none" },
      { id: 2, groupId: 2, a: [0.5, 0.085786], b: [0.085786, -0.085786], fullLine: false, kind: "valley", angleDeg: 176, step: 2, symmetry: "none" },
      { id: 3, groupId: 2, a: [-0.085786, -0.5], b: [0.085786, -0.085786], fullLine: false, kind: "mountain", angleDeg: 176, step: 2, symmetry: "none" },
      { id: 4, groupId: 3, a: [0.085786, 0.5], b: [-0.085786, 0.085786], fullLine: false, kind: "valley", angleDeg: 176, step: 3, symmetry: "none" },
      { id: 5, groupId: 3, a: [-0.085786, 0.085786], b: [-0.5, -0.085786], fullLine: false, kind: "mountain", angleDeg: 176, step: 3, symmetry: "none" },
      { id: 6, groupId: 4, a: [-0.085786, -0.5], b: [-0.5, -0.085786], fullLine: false, kind: "mountain", angleDeg: 176, step: 4, symmetry: "none" },
      { id: 7, groupId: 4, a: [0.5, 0.085786], b: [0.085786, 0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 4, symmetry: "none" },
    ],
  },
  crane: {
    label: "Crane (experimental)",
    // Traditional crane CP from Origami Simulator (MIT, assets/Origami/traditionalCrane.svg): red = mountain,
    // blue = valley, opacity = fraction of 180 deg; endpoints welded to 3e-3. Folds all at once (one step) and
    // does NOT reach the crane yet: the simultaneous collapse from flat tangles (meanCreaseErr ~60-90 deg).
    creases: [
      { id: 1, a: [0.3652364, -0.1746492], b: [0.5, 0.5], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 2, a: [0, -0.292887], b: [0.292895, 0], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 3, a: [0.165917, 0], b: [0.2167775, -0.0761155], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 4, a: [-0.1746549, 0.3652382], b: [0.5, 0.5], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 5, a: [-0.292896, 0], b: [0, 0.292894], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 6, a: [0, 0.165916], b: [-0.0761203, 0.2167743], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 7, a: [0.1746508, -0.3652319], b: [-0.5, -0.5], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 8, a: [-0.3652418, 0.1746606], b: [-0.5, -0.5], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 9, a: [0, -0.165907], b: [0.076118, -0.216771], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 10, a: [0.4084926, 0.0418984], b: [0.292895, 0], fullLine: false, kind: "valley", angleDeg: 135, step: 1, symmetry: "none" },
      { id: 11, a: [0.2404651, 0.1115712], b: [0.146443, 0.146445], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 12, a: [0.0418984, 0.4084946], b: [0, 0.292894], fullLine: false, kind: "valley", angleDeg: 135, step: 1, symmetry: "none" },
      { id: 13, a: [0.1115741, 0.2404663], b: [0.146443, 0.146445], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 14, a: [-0.0419043, -0.4084909], b: [0, -0.292887], fullLine: false, kind: "valley", angleDeg: 135, step: 1, symmetry: "none" },
      { id: 15, a: [-0.1115813, -0.2404641], b: [-0.146452, -0.14645], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 16, a: [-0.4084986, -0.0419028], b: [-0.292896, 0], fullLine: false, kind: "valley", angleDeg: 135, step: 1, symmetry: "none" },
      { id: 17, a: [-0.2404683, -0.1115818], b: [-0.146452, -0.14645], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 18, a: [-0.165912, 0], b: [-0.2167702, 0.0761252], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 19, a: [-0.0946594, 0.3321031], b: [-0.1404591, 0.3137148], fullLine: false, kind: "valley", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 20, a: [-0.114248, 0.5], b: [-0.1141947, 0.3773151], fullLine: false, kind: "valley", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 21, a: [-0.3322006, 0.094891], b: [-0.3137421, 0.140482], fullLine: false, kind: "valley", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 22, a: [-0.5, 0.11452], b: [-0.3772669, 0.1144577], fullLine: false, kind: "valley", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 23, a: [0.3321036, -0.0946588], b: [0.3137151, -0.140454], fullLine: false, kind: "valley", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 24, a: [0.5, -0.114248], b: [0.3773124, -0.1141946], fullLine: false, kind: "valley", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 25, a: [0.0948932, -0.3321942], b: [0.1404782, -0.3137436], fullLine: false, kind: "valley", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 26, a: [0.114518, -0.5], b: [0.1144537, -0.3772569], fullLine: false, kind: "valley", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 27, a: [-0.346691, -0.5], b: [-0.3595446, -0.4719427], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 28, a: [-0.3458156, -0.4361328], b: [-0.3804057, -0.4200888], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 29, a: [-0.4716233, -0.3579333], b: [-0.5, -0.344956], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 30, a: [0.146443, 0.146445], b: [0.5, 0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 31, a: [-0.39084, -0.390923], b: [-0.146452, -0.14645], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 32, a: [-0.165912, 0], b: [0.165917, 0], fullLine: false, kind: "mountain", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 33, a: [0, -0.165907], b: [0, 0.165916], fullLine: false, kind: "mountain", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 34, a: [0.292895, 0], b: [0.5, 0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 35, a: [0.165917, 0], b: [0.5, 0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 36, a: [0.292895, 0], b: [0.5, -0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 37, a: [0, -0.292887], b: [0.5, -0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 38, a: [0.2167775, -0.0761155], b: [0.3652364, -0.1746492], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 39, a: [0, 0.292894], b: [0.5, 0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 40, a: [0, 0.165916], b: [0.5, 0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 41, a: [0, 0.292894], b: [-0.5, 0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 42, a: [-0.292896, 0], b: [-0.5, 0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 43, a: [-0.0761203, 0.2167743], b: [-0.1746549, 0.3652382], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 44, a: [0, -0.292887], b: [-0.5, -0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 45, a: [0, -0.165907], b: [-0.5, -0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 46, a: [-0.292896, 0], b: [-0.5, -0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 47, a: [-0.165912, 0], b: [-0.5, -0.5], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 48, a: [0.076118, -0.216771], b: [0.1746508, -0.3652319], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 49, a: [0.5, 0], b: [0.4084926, 0.0418984], fullLine: false, kind: "mountain", angleDeg: 135, step: 1, symmetry: "none" },
      { id: 50, a: [0.292895, 0], b: [0.2404651, 0.1115712], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 51, a: [0, 0.5], b: [0.0418984, 0.4084946], fullLine: false, kind: "mountain", angleDeg: 135, step: 1, symmetry: "none" },
      { id: 52, a: [0, 0.292894], b: [0.1115741, 0.2404663], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 53, a: [0, -0.5], b: [-0.0419043, -0.4084909], fullLine: false, kind: "mountain", angleDeg: 135, step: 1, symmetry: "none" },
      { id: 54, a: [0, -0.292887], b: [-0.1115813, -0.2404641], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 55, a: [-0.5, 0], b: [-0.4084986, -0.0419028], fullLine: false, kind: "mountain", angleDeg: 135, step: 1, symmetry: "none" },
      { id: 56, a: [-0.292896, 0], b: [-0.2404683, -0.1115818], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 57, a: [-0.2167702, 0.0761252], b: [-0.3652418, 0.1746606], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 58, a: [-0.3137421, 0.140482], b: [-0.1404591, 0.3137148], fullLine: false, kind: "mountain", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 59, a: [-0.0946594, 0.3321031], b: [-0.1141947, 0.3773151], fullLine: false, kind: "mountain", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 60, a: [-0.3322006, 0.094891], b: [-0.3772669, 0.1144577], fullLine: false, kind: "mountain", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 61, a: [0.1404782, -0.3137436], b: [0.3137151, -0.140454], fullLine: false, kind: "mountain", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 62, a: [0.3321036, -0.0946588], b: [0.3773124, -0.1141946], fullLine: false, kind: "mountain", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 63, a: [0.0948932, -0.3321942], b: [0.1144537, -0.3772569], fullLine: false, kind: "mountain", angleDeg: 45, step: 1, symmetry: "none" },
      { id: 64, a: [-0.3595446, -0.4719427], b: [-0.3458156, -0.4361328], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 65, a: [-0.3804057, -0.4200888], b: [-0.39084, -0.390923], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 66, a: [-0.419713, -0.3798416], b: [-0.39084, -0.390923], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 67, a: [-0.4359757, -0.3454296], b: [-0.4716233, -0.3579333], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 68, a: [-0.419713, -0.3798416], b: [-0.4359757, -0.3454296], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 69, a: [-0.39084, -0.390923], b: [-0.5, -0.5], fullLine: false, kind: "valley", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 70, a: [0, -0.165907], b: [0, -0.292887], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 71, a: [-0.146452, -0.14645], b: [0.146443, 0.146445], fullLine: false, kind: "valley", angleDeg: 90, step: 1, symmetry: "none" },
      { id: 72, a: [-0.165912, 0], b: [-0.292896, 0], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 73, a: [0.165917, 0], b: [0.292895, 0], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
      { id: 74, a: [0, 0.165916], b: [0, 0.292894], fullLine: false, kind: "mountain", angleDeg: 176, step: 1, symmetry: "none" },
    ],
  },
  waterbomb: {
    label: "Waterbomb Base",
    creases: [
      // True 6-crease Waterbomb Base (exact Maekawa |4M - 2V| = 2!):
      // Horizontal midline = Valley (+165 deg), both diagonals = Mountain (-165 deg).
      {
        id: 1,
        a: [-0.5, 0.0],
        b: [0.5, 0.0],
        fullLine: true,
        kind: "valley",
        angleDeg: 165,
        step: 1,
        symmetry: "none",
      },
      {
        id: 2,
        a: [-0.5, -0.5],
        b: [0.5, 0.5],
        fullLine: true,
        kind: "mountain",
        angleDeg: 165,
        step: 1,
        symmetry: "mirrorX",
      },
    ],
  },
  masu: {
    label: "Masu Box",
    creases: [
      // Exact rigid-foldable 3D corner-tuck open box:
      // 1) 4 floor walls fold up +90 deg Valley (radial4)
      {
        id: 1,
        a: [-0.25, -0.25],
        b: [0.25, -0.25],
        fullLine: false,
        kind: "valley",
        angleDeg: 90,
        step: 1,
        symmetry: "radial4",
      },
      // 2) Corner flap swings +90 deg Valley onto adjacent wall (radial4)
      {
        id: 2,
        a: [-0.25, -0.25],
        b: [-0.5, -0.25],
        fullLine: false,
        kind: "valley",
        angleDeg: 90,
        step: 1,
        symmetry: "radial4",
      },
      // 3) Corner diagonal folds -170 deg Mountain (quad)
      {
        id: 3,
        a: [-0.25, -0.25],
        b: [-0.5, -0.5],
        fullLine: false,
        kind: "mountain",
        angleDeg: 170,
        step: 1,
        symmetry: "quad",
      },
      // 4) Corner tuck edge folds +170 deg Valley flat against the wall (radial4)
      {
        id: 4,
        a: [-0.25, -0.25],
        b: [-0.25, -0.5],
        fullLine: false,
        kind: "valley",
        angleDeg: 170,
        step: 1,
        symmetry: "radial4",
      },
    ],
  },
};

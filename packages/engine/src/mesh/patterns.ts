import { EDGE_KIND, LIMITS } from "../layout";
import { buildOrigamiMesh } from "./build";
import type { BuiltOrigamiMesh, CreaseSpec, OrigamiMaterialConfig, Vec2, Vec3 } from "./types";

function perpDistFromLine(p: Vec3, p0: Vec3, p1: Vec3): number {
  const ex = p1[0] - p0[0];
  const ey = p1[1] - p0[1];
  const ez = p1[2] - p0[2];
  const eLen = Math.hypot(ex, ey, ez);
  if (eLen < 1e-9) return 0;
  const rx = p[0] - p0[0];
  const ry = p[1] - p0[1];
  const rz = p[2] - p0[2];
  const cx = ey * rz - ez * ry;
  const cy = ez * rx - ex * rz;
  const cz = ex * ry - ey * rx;
  return Math.hypot(cx, cy, cz) / eLen;
}

/**
 * Exact dihedral angle formed by wide panel vertices (panelA, panelB) around the center axis
 * of a |._._.| 3-hinge bevel when all 3 micro-hinges reach `totalFoldAngle / 3`.
 * Guarantees zero conflict between the 2-level macro-hinge and the 3 bevel micro-hinges!
 */
function exactMacroBevelAngle(totalFoldAngle: number, wA: number, lA: number, wB: number, lB: number): number {
  const absT = Math.abs(totalFoldAngle);
  if (absT < 1e-9) return 0;
  const sign = totalFoldAngle >= 0 ? 1 : -1;
  const s6 = Math.sin(absT / 6);
  const c6 = Math.cos(absT / 6);
  const s2 = Math.sin(absT / 2);
  const c2 = Math.cos(absT / 2);
  const psiA = Math.atan2(wA * s6 + lA * s2, wA * c6 + lA * c2);
  const psiB = Math.atan2(wB * s6 + lB * s2, wB * c6 + lB * c2);
  return sign * (psiA + psiB);
}

/**
 * Appends a coarse-level multigrid Bridson hinge spanning across a |._._.| bevel directly
 * between the two wide adjacent panels. Preserves exact SPD + Newton's 3rd law and makes
 * folding speed completely invariant to bevelWidth even for crossing creases.
 */
function appendMacroBevelHinge(
  built: BuiltOrigamiMesh,
  e0: number,
  e1: number,
  bevelA: number,
  bevelB: number,
  panelA: number,
  panelB: number,
  totalFoldAngle: number,
  tStart: number,
  tEnd: number,
  compliance: number,
  damping: number,
  maxTorque = 0,
  breakAngle = 0,
): void {
  if (built.hinges.length >= LIMITS.MAX_HINGES) return;
  const p0 = built.verts[e0]!.pos;
  const p1 = built.verts[e1]!.pos;
  const pA = built.verts[panelA]!.pos;
  const pB = built.verts[panelB]!.pos;
  const bA = built.verts[bevelA]!.pos;
  const bB = built.verts[bevelB]!.pos;

  // Match build.ts winding: cross(e1 - e0, oppA - e0).y > 0 so +angle = valley, -angle = mountain.
  const ex = p1[0] - p0[0];
  const ez = p1[2] - p0[2];
  const crossAy = ez * (pA[0] - p0[0]) - ex * (pA[2] - p0[2]);
  let oppA = panelA;
  let oppB = panelB;
  let b1 = bA;
  let b2 = bB;
  let q1 = pA;
  let q2 = pB;
  if (crossAy < 0) {
    oppA = panelB;
    oppB = panelA;
    b1 = bB;
    b2 = bA;
    q1 = pB;
    q2 = pA;
  }

  const wA = perpDistFromLine(b1, p0, p1);
  const wB = perpDistFromLine(b2, p0, p1);
  const lA = Math.max(0, perpDistFromLine(q1, p0, p1) - wA);
  const lB = Math.max(0, perpDistFromLine(q2, p0, p1) - wB);
  if (lA < 1e-5 || lB < 1e-5) return;

  const targetAngle = exactMacroBevelAngle(totalFoldAngle, wA, lA, wB, lB);
  const kind = totalFoldAngle >= 0 ? EDGE_KIND.valley : EDGE_KIND.mountain;

  // Macro-hinges act as smooth coarse-level multigrid accelerators (no hard compliance=0 wall,
  // softer compliance so wide panels fold fast while the 3 micro-hinges & 2x2 domes win locally without strain).
  built.hinges.push({
    e0,
    e1,
    oppA,
    oppB,
    restAngle: 0,
    targetAngle,
    tStart,
    tEnd,
    minAngle: -Math.PI,
    maxAngle: Math.PI,
    compliance: compliance * 80.0,
    damping,
    maxTorque,
    breakAngle,
    lambda: 0,
    limitLambda: 0,
    prevAngle: 0,
    kind,
    broken: 0,
    pad0: 0,
  });
}

function recomputeHingeDegrees(built: BuiltOrigamiMesh): void {
  for (const v of built.verts) v.hingeDegree = 0;
  for (const h of built.hinges) {
    built.verts[h.e0]!.hingeDegree += 1;
    built.verts[h.e1]!.hingeDegree += 1;
    built.verts[h.oppA]!.hingeDegree += 1;
    built.verts[h.oppB]!.hingeDegree += 1;
  }
}

/**
 * Builds a 1D coordinate axis from `lo` to `hi` containing crease locations `creaseCenters`.
 * When `bevel > 0`, each crease expands into `[c - bevel, c, c + bevel]` (the |._._.| 3-hinge ribbon).
 * Panels between creases keep minimal subdivision (`panelSubdivs`, default 1) so Jacobi bending
 * reaches each panel in a single hop without O(N^4) cantilever lag.
 */
function buildCreaseAxis(
  lo: number,
  hi: number,
  creaseCenters: readonly number[],
  bevel: number,
  panelSubdivs: number,
): { vals: number[]; creaseGroups: number[][] } {
  const sorted = [...creaseCenters].sort((a, b) => a - b);
  const raw: number[] = [lo];

  const appendSpan = (a: number, b: number) => {
    const span = b - a;
    if (span <= 1e-7) return;
    const divs = Math.max(1, panelSubdivs);
    for (let i = 1; i <= divs; i++) {
      raw.push(a + (span * i) / divs);
    }
  };

  let cursor = lo;
  const creaseCoords: number[][] = [];
  for (const c of sorted) {
    if (bevel > 0) {
      appendSpan(cursor, c - bevel);
      creaseCoords.push([c - bevel, c, c + bevel]);
      raw.push(c, c + bevel);
      cursor = c + bevel;
    } else {
      appendSpan(cursor, c);
      creaseCoords.push([c]);
      cursor = c;
    }
  }
  appendSpan(cursor, hi);

  const vals: number[] = [];
  for (const x of raw) {
    if (vals.length === 0 || Math.abs(x - vals[vals.length - 1]!) > 1e-7) {
      vals.push(x);
    }
  }

  const findIndex = (target: number): number => {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < vals.length; i++) {
      const d = Math.abs(vals[i]! - target);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const creaseGroups = creaseCoords.map((group) => group.map(findIndex));
  return { vals, creaseGroups };
}

export interface SingleFoldOptions {
  /** Sheet side length in world units. Default 1.0. */
  size?: number;
  /** Signed total fold angle in radians (+ valley, - mountain). Default +175 deg. */
  foldAngle?: number;
  /** Bevel half-width (0 = sharp 1-hinge; >0 = |._._.| 3-hinge graded ribbon). Paper-thin default: 0.005. */
  bevelWidth?: number;
  /** Number of segments along the crease line (Z axis). Default 8. */
  segsAlongCrease?: number;
  /** Number of panel subdivisions on each side of the crease. Default 2. */
  panelSubdivs?: number;
  /** Pin one triangle on the left panel to anchor rigid-body drift. Default true. */
  pinBase?: boolean;
  material?: Partial<OrigamiMaterialConfig>;
}

/**
 * Square sheet folded along X = 0 (Z axis).
 * Supports both sharp single-hinge (bevelWidth = 0) and graded paper-thin |._._.| 3-hinge bevels.
 */
export function createSingleFoldMesh(opts: SingleFoldOptions = {}): BuiltOrigamiMesh {
  const size = opts.size ?? 1.0;
  const half = size * 0.5;
  const foldAngle = opts.foldAngle ?? (175 * Math.PI) / 180;
  const bevel = Math.max(0, Math.min(half * 0.25, opts.bevelWidth ?? 0));
  const segsZ = Math.max(1, opts.segsAlongCrease ?? 8);
  const panelSubdivs = Math.max(1, opts.panelSubdivs ?? 1);
  const pinBase = opts.pinBase ?? true;

  const { vals: xs, creaseGroups } = buildCreaseAxis(-half, half, [0], bevel, panelSubdivs);
  const creaseCols = creaseGroups[0]!;

  const nx = xs.length;
  const nz = segsZ + 1;
  const positions: Vec3[] = [];
  const uvs: Vec2[] = [];
  const idx = (ix: number, iz: number) => iz * nx + ix;

  for (let iz = 0; iz < nz; iz++) {
    const v = iz / segsZ;
    const z = -half + size * v;
    for (let ix = 0; ix < nx; ix++) {
      const x = xs[ix]!;
      const u = (x + half) / size;
      positions.push([x, 0, z]);
      uvs.push([u, v]);
    }
  }

  // Consistent CCW winding viewed from +Y (normal = +Y).
  const triangles: [number, number, number][] = [];
  for (let iz = 0; iz < segsZ; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const v00 = idx(ix, iz);
      const v10 = idx(ix + 1, iz);
      const v01 = idx(ix, iz + 1);
      const v11 = idx(ix + 1, iz + 1);
      if ((ix + iz) % 2 === 0) {
        triangles.push([v00, v01, v11]);
        triangles.push([v00, v11, v10]);
      } else {
        triangles.push([v00, v01, v10]);
        triangles.push([v10, v01, v11]);
      }
    }
  }

  const creases: CreaseSpec[] = [];
  const kind = foldAngle >= 0 ? "valley" : "mountain";
  const perHingeAngle = foldAngle / creaseCols.length;
  const creaseCompliance = (opts.material?.creaseCompliance ?? 2e-5) / creaseCols.length;
  for (const col of creaseCols) {
    for (let iz = 0; iz < segsZ; iz++) {
      creases.push({
        a: idx(col, iz),
        b: idx(col, iz + 1),
        kind,
        targetAngle: perHingeAngle,
        tStart: 0,
        tEnd: 1,
        compliance: creaseCompliance,
      });
    }
  }

  const pinned: number[] = [];
  if (pinBase) {
    const midZ = Math.floor(segsZ / 2);
    pinned.push(idx(0, midZ), idx(0, midZ + 1), idx(1, midZ), idx(1, midZ + 1));
  }

  const name = bevel > 0 ? `Single Fold (|._._.| w=${bevel.toFixed(3)})` : "Single Fold (sharp)";
  const built = buildOrigamiMesh({
    name,
    positions,
    uvs,
    triangles,
    creases,
    pinned,
    ...(opts.material ? { material: opts.material } : {}),
  });

  if (bevel > 0 && creaseCols.length === 3) {
    const colC = creaseCols[1]!;
    const macroComp = opts.material?.creaseCompliance ?? 2e-5;
    const macroDamp = opts.material?.creaseDamping ?? 1.2;
    const macroMaxTorque = opts.material?.creaseMaxTorque ?? 0;
    const macroBreak = opts.material?.hingeBreakAngle ?? 0;
    if (colC >= 2 && colC + 2 < nx) {
      for (let iz = 0; iz < segsZ; iz++) {
        appendMacroBevelHinge(
          built,
          idx(colC, iz),
          idx(colC, iz + 1),
          idx(colC - 1, iz),
          idx(colC + 1, iz + 1),
          idx(colC - 2, iz),
          idx(colC + 2, iz + 1),
          foldAngle,
          0,
          1,
          macroComp,
          macroDamp,
          macroMaxTorque,
          macroBreak,
        );
      }
      recomputeHingeDegrees(built);
    }
  }

  return built;
}

/**
 * Exact kinematic relation for a rigid 1-DOF Miura-ori tessellation with acute sector angle `gammaRad`.
 * Given `closure` in [0, 1] (0 = flat, 1 = completely flat-folded), returns the exact compatible
 * dihedral fold magnitudes (in [0, pi]) for the zigzag creases and straight creases.
 */
export function miuraCompatibleAngles(
  gammaRad: number,
  closure: number,
): { zigzagAngle: number; straightAngle: number } {
  const c = Math.max(0, Math.min(1, closure));
  if (c <= 0) return { zigzagAngle: 0, straightAngle: 0 };
  if (c >= 1) return { zigzagAngle: Math.PI, straightAngle: Math.PI };

  const lambda = gammaRad * (1 - c);
  const cosG = Math.cos(gammaRad);
  const sinG2 = Math.sin(gammaRad) ** 2;
  const cosL = Math.cos(lambda);
  const sinL2 = Math.sin(lambda) ** 2;
  const cosPsi = Math.max(-1, Math.min(1, cosG / cosL));
  const cosPsi2 = cosPsi * cosPsi;
  const sinPsi2 = Math.max(0, 1 - cosPsi2);

  const cosZig = Math.max(-1, Math.min(1, (-sinPsi2 + sinL2 * cosPsi2) / sinG2));
  const cosStr = Math.max(-1, Math.min(1, (sinL2 - cosL * cosL * sinPsi2) / sinG2));
  return {
    zigzagAngle: Math.acos(cosZig),
    straightAngle: Math.acos(cosStr),
  };
}

export interface MiuraOriOptions {
  /** Number of parallelogram columns along X (zigzag direction). Default 4. */
  cols?: number;
  /** Number of parallelogram rows along Z (straight direction). Default 4. */
  rows?: number;
  /** Total sheet width along X. Default 1.4. */
  width?: number;
  /** Total sheet height along Z. Default 1.2. */
  height?: number;
  /** Acute parallelogram sector angle in degrees (typical: 65..82). Default 75. */
  gammaDeg?: number;
  /** Target kinematic closure in (0, 1) (0 = flat, 1 = fully folded). Default 0.72. */
  closure?: number;
  /** Bevel fraction of cell size (0 = sharp; e.g. 0.02 = paper-thin graded |._._.| bevel). Default 0. */
  bevelFrac?: number;
  /** Pin the center vertex to prevent rigid drift. Default true. */
  pinCenter?: boolean;
  material?: Partial<OrigamiMaterialConfig>;
}

/**
 * Exact Miura-ori tessellation with verified Maekawa/Kawasaki mountain-valley parity
 * and kinematically compatible dihedral angles.
 * When `bevelFrac > 0`, every interior crease expands into a graded |._._.| 3-hinge ribbon
 * and every degree-4 crease intersection forms a 2x2 micro-quad dome.
 */
export function createMiuraOriMesh(opts: MiuraOriOptions = {}): BuiltOrigamiMesh {
  const cols = Math.max(2, opts.cols ?? 4);
  const rows = Math.max(2, opts.rows ?? 4);
  const width = opts.width ?? 1.4;
  const height = opts.height ?? 1.2;
  const gammaRad = ((opts.gammaDeg ?? 75) * Math.PI) / 180;
  const closure = opts.closure ?? 0.72;
  const bevelFrac = Math.max(0, Math.min(0.15, opts.bevelFrac ?? 0));
  const pinCenter = opts.pinCenter ?? true;

  const { zigzagAngle, straightAngle } = miuraCompatibleAngles(gammaRad, closure);

  const cellW = width / cols;
  const cellH = height / rows;
  const zigOffset = cellW / Math.tan(gammaRad);

  const buildCellAxis = (count: number, f: number): { coords: number[]; lineGroups: Map<number, number[]> } => {
    const centers: number[] = [];
    for (let k = 1; k < count; k++) centers.push(k);
    const { vals, creaseGroups } = buildCreaseAxis(0, count, centers, f, 1);
    const lineGroups = new Map<number, number[]>();
    for (let k = 1; k < count; k++) {
      lineGroups.set(k, creaseGroups[k - 1]!);
    }
    return { coords: vals, lineGroups };
  };

  const uAxis = buildCellAxis(cols, bevelFrac);
  const vAxis = buildCellAxis(rows, bevelFrac);

  const evalMiuraXZ = (u: number, v: number): [number, number] => {
    const ci = Math.min(cols - 1, Math.max(0, Math.floor(u)));
    const t = u - ci;
    const z0 = (ci % 2) * zigOffset;
    const z1 = ((ci + 1) % 2) * zigOffset;
    const x = u * cellW - width * 0.5;
    const z = v * cellH + (z0 + (z1 - z0) * t) - (height + zigOffset) * 0.5;
    return [x, z];
  };

  const nu = uAxis.coords.length;
  const nv = vAxis.coords.length;
  const positions: Vec3[] = [];
  const uvs: Vec2[] = [];
  const idx = (iu: number, iv: number) => iv * nu + iu;

  for (let iv = 0; iv < nv; iv++) {
    const v = vAxis.coords[iv]!;
    for (let iu = 0; iu < nu; iu++) {
      const u = uAxis.coords[iu]!;
      const [x, z] = evalMiuraXZ(u, v);
      positions.push([x, 0, z]);
      uvs.push([u / cols, v / rows]);
    }
  }

  const triangles: [number, number, number][] = [];
  for (let iv = 0; iv < nv - 1; iv++) {
    for (let iu = 0; iu < nu - 1; iu++) {
      const v00 = idx(iu, iv);
      const v10 = idx(iu + 1, iv);
      const v01 = idx(iu, iv + 1);
      const v11 = idx(iu + 1, iv + 1);
      const p00 = positions[v00]!;
      const p10 = positions[v10]!;
      const p01 = positions[v01]!;
      const p11 = positions[v11]!;
      const d01 = (p11[0] - p00[0]) ** 2 + (p11[2] - p00[2]) ** 2;
      const d10 = (p01[0] - p10[0]) ** 2 + (p01[2] - p10[2]) ** 2;
      if (d01 <= d10) {
        triangles.push([v00, v01, v11]);
        triangles.push([v00, v11, v10]);
      } else {
        triangles.push([v00, v01, v10]);
        triangles.push([v10, v01, v11]);
      }
    }
  }

  const creases: CreaseSpec[] = [];
  const baseCreaseComp = opts.material?.creaseCompliance ?? 2e-5;

  const isInsideBevelU = (iu: number): boolean => {
    if (bevelFrac <= 0) return false;
    const mid = 0.5 * (uAxis.coords[iu]! + uAxis.coords[iu + 1]!);
    const nearest = Math.round(mid);
    return nearest >= 1 && nearest < cols && Math.abs(mid - nearest) < bevelFrac + 1e-6;
  };
  const isInsideBevelV = (iv: number): boolean => {
    if (bevelFrac <= 0) return false;
    const mid = 0.5 * (vAxis.coords[iv]! + vAxis.coords[iv + 1]!);
    const nearest = Math.round(mid);
    return nearest >= 1 && nearest < rows && Math.abs(mid - nearest) < bevelFrac + 1e-6;
  };
  const vSegCell = (iv: number): number => Math.floor(0.5 * (vAxis.coords[iv]! + vAxis.coords[iv + 1]!));

  for (let j = 1; j < rows; j++) {
    const sign = j % 2 === 1 ? -1 : 1;
    const kind = sign < 0 ? "mountain" : "valley";
    const vLines = vAxis.lineGroups.get(j)!;
    const centerIdx = Math.floor(vLines.length / 2);
    const perAngle = (sign * zigzagAngle) / vLines.length;
    const comp = baseCreaseComp / vLines.length;
    for (let li = 0; li < vLines.length; li++) {
      const iv = vLines[li]!;
      const isCenter = li === centerIdx;
      for (let iu = 0; iu < nu - 1; iu++) {
        const insideU = isInsideBevelU(iu);
        if (!isCenter && insideU) continue;
        creases.push({
          a: idx(iu, iv),
          b: idx(iu + 1, iv),
          kind,
          targetAngle: perAngle,
          tStart: 0,
          tEnd: 1,
          compliance: insideU ? baseCreaseComp * 8 : comp,
        });
      }
    }
  }

  for (let i = 1; i < cols; i++) {
    const uLines = uAxis.lineGroups.get(i)!;
    const centerIdx = Math.floor(uLines.length / 2);
    const comp = baseCreaseComp / uLines.length;
    for (let iv = 0; iv < nv - 1; iv++) {
      const insideV = isInsideBevelV(iv);
      const j = vSegCell(iv);
      const sign = (i + j) % 2 === 0 ? -1 : 1;
      const kind = sign < 0 ? "mountain" : "valley";
      const perAngle = (sign * straightAngle) / uLines.length;
      for (let li = 0; li < uLines.length; li++) {
        if (li !== centerIdx && insideV) continue;
        const iu = uLines[li]!;
        creases.push({
          a: idx(iu, iv),
          b: idx(iu, iv + 1),
          kind,
          targetAngle: perAngle,
          tStart: 0,
          tEnd: 1,
          compliance: insideV ? baseCreaseComp * 8 : comp,
        });
      }
    }
  }

  const pinned: number[] = [];
  if (pinCenter) {
    const cu = Math.floor(nu / 2);
    const cv = Math.floor(nv / 2);
    pinned.push(idx(cu, cv));
  }

  const name =
    bevelFrac > 0
      ? `Miura-ori ${cols}x${rows} (|._._.| bevel)`
      : `Miura-ori ${cols}x${rows} (sharp)`;

  const built = buildOrigamiMesh({
    name,
    positions,
    uvs,
    triangles,
    creases,
    pinned,
    ...(opts.material ? { material: opts.material } : {}),
  });

  if (bevelFrac > 0) {
    const domeCellOf = (vi: number): [number, number] | null => {
      const iu = vi % nu;
      const iv = Math.floor(vi / nu);
      const u = uAxis.coords[iu]!;
      const v = vAxis.coords[iv]!;
      const nuInt = Math.round(u);
      const nvInt = Math.round(v);
      const inU = nuInt >= 1 && nuInt < cols && Math.abs(u - nuInt) <= bevelFrac + 1e-6;
      const inV = nvInt >= 1 && nvInt < rows && Math.abs(v - nvInt) <= bevelFrac + 1e-6;
      return inU && inV ? [nuInt, nvInt] : null;
    };
    const isSameDomeEdge = (a: number, b: number): boolean => {
      const ca = domeCellOf(a);
      const cb = domeCellOf(b);
      return ca !== null && cb !== null && ca[0] === cb[0] && ca[1] === cb[1];
    };
    // On Miura-ori all 4 creases around every 2x2 dome fold simultaneously from t=0,
    // so removing interior dome flat hinges avoids inflating dome vertex hingeDegree.
    built.hinges = built.hinges.filter((h) => !(h.kind === 0 && isSameDomeEdge(h.e0, h.e1)));
    recomputeHingeDegrees(built);
  }

  return built;
}

export interface StagedFoldOptions {
  size?: number;
  bevelWidth?: number;
  segs?: number;
  /** Final fold angle of stage 2 in radians. Default 175 deg. */
  stage2Angle?: number;
  /** Pin the stationary bottom-left base quad (default true). Set false for symmetric free-floating or table folding. */
  pinBase?: boolean;
  material?: Partial<OrigamiMaterialConfig>;
}

/**
 * Two-stage cross fold (4 layers) with concentric progressive |._._.| bevels:
 * - Stage 1 (t in [0, 0.45]): folds in half along X = 0 to 180 deg (bevel w).
 * - Stage 2 (t in [0.55, 1.0]): folds the doubled sheet along Z = 0 with exact Maekawa parity.
 *   The inner layer (x > 0, lifted by Stage 1) uses bevel 1w while the outer layer (x < 0)
 *   uses concentric bevel 3w centered at +2w so all 4 stacked layers nest cleanly at 0g, 1g, 2g, 3g!
 */
export function createStagedCrossFoldMesh(opts: StagedFoldOptions = {}): BuiltOrigamiMesh {
  const size = opts.size ?? 1.0;
  const half = size * 0.5;
  const bevel = Math.max(0, Math.min(half * 0.2, opts.bevelWidth ?? 0.006));
  const panelSubdivs = Math.max(2, opts.segs ?? 2);

  const ax = buildCreaseAxis(-half, half, [0], bevel, panelSubdivs);
  const az = buildCreaseAxis(-half, half, [0], bevel, panelSubdivs);
  const creaseX = ax.creaseGroups[0]!;
  const creaseZ = az.creaseGroups[0]!;
  const nx = ax.vals.length;
  const nz = az.vals.length;
  const idx = (ix: number, iz: number) => iz * nx + ix;

  // Concentric thick-paper nesting for Stage 2:
  // All layers share the stationary bevel start z = -w while outer layer (x < 0, k=1) uses
  // [-w, +2w, +5w] vs inner layer [-w, 0, +w], so outer wraps outside inner during folding
  // and all 4 stacked panels separate cleanly at 0g, 1g, 2g, 3g with zero Z-fighting.
  const s2 = bevel > 0 ? Math.min(bevel, half * 0.06) : 0;
  const xMin = creaseX[0]!;
  const xMax = creaseX[creaseX.length - 1]!;
  const zMin = creaseZ[0]!;
  const zMax = creaseZ[creaseZ.length - 1]!;
  const colCenterX = creaseX[Math.floor(creaseX.length / 2)]!;
  const rowCenterZ = creaseZ[Math.floor(creaseZ.length / 2)]!;

  const positions: Vec3[] = [];
  const uvs: Vec2[] = [];
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const x = ax.vals[ix]!;
      let z = az.vals[iz]!;
      if (bevel > 0 && creaseZ.length === 3) {
        const k = ix < colCenterX ? 1.0 : ix > colCenterX ? 0.0 : 0.5;
        if (iz === zMin) {
          z = -bevel;
        } else if (iz === rowCenterZ) {
          z = 2 * k * s2;
        } else if (iz === zMax) {
          z = bevel + 4 * k * s2;
        } else if (iz > zMax && iz < nz - 1) {
          const zStart = bevel + 4 * s2;
          const frac = (iz - zMax) / (nz - 1 - zMax);
          z = zStart + (half - zStart) * frac;
        }
      }
      positions.push([x, 0, z]);
      uvs.push([(x + half) / size, (z + half) / size]);
    }
  }

  const triangles: [number, number, number][] = [];
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const v00 = idx(ix, iz);
      const v10 = idx(ix + 1, iz);
      const v01 = idx(ix, iz + 1);
      const v11 = idx(ix + 1, iz + 1);
      if ((ix + iz) % 2 === 0) {
        triangles.push([v00, v01, v11]);
        triangles.push([v00, v11, v10]);
      } else {
        triangles.push([v00, v01, v10]);
        triangles.push([v10, v01, v11]);
      }
    }
  }

  const creases: CreaseSpec[] = [];
  const fold1 = Math.PI;
  const fold2 = opts.stage2Angle ?? Math.PI;
  const baseCreaseComp = opts.material?.creaseCompliance ?? 2e-5;
  const inBevelX = (ix: number) => bevel > 0 && ix >= xMin && ix < xMax;
  const inBevelZ = (iz: number) => bevel > 0 && iz >= zMin && iz < zMax;

  const centerX = Math.floor(creaseX.length / 2);
  for (let li = 0; li < creaseX.length; li++) {
    const col = creaseX[li]!;
    for (let iz = 0; iz < nz - 1; iz++) {
      const insideZ = inBevelZ(iz);
      if (li !== centerX && insideZ) continue;
      creases.push({
        a: idx(col, iz),
        b: idx(col, iz + 1),
        kind: "valley",
        targetAngle: fold1 / creaseX.length,
        tStart: 0.0,
        tEnd: 0.45,
        compliance: insideZ ? baseCreaseComp * 8 : baseCreaseComp / creaseX.length,
      });
    }
  }

  const centerZ = Math.floor(creaseZ.length / 2);
  for (let li = 0; li < creaseZ.length; li++) {
    const row = creaseZ[li]!;
    for (let ix = 0; ix < nx - 1; ix++) {
      const insideX = inBevelX(ix);
      if (li !== centerZ && insideX) continue;
      const isRightHalf = ix >= colCenterX;
      const signedFold2 = isRightHalf ? -fold2 : fold2;
      creases.push({
        a: idx(ix, row),
        b: idx(ix + 1, row),
        kind: isRightHalf ? "mountain" : "valley",
        targetAngle: signedFold2 / creaseZ.length,
        tStart: 0.55,
        tEnd: 1.0,
        compliance: insideX ? baseCreaseComp * 8 : baseCreaseComp / creaseZ.length,
      });
    }
  }

  const pinBase = opts.pinBase ?? true;
  const pinned = pinBase ? [idx(0, 0), idx(1, 0), idx(0, 1), idx(1, 1)] : [];

  const built = buildOrigamiMesh({
    name: bevel > 0 ? `Staged Cross Fold (|._._.| w=${bevel.toFixed(3)})` : "Staged Cross Fold (sharp)",
    positions,
    uvs,
    triangles,
    creases,
    pinned,
    ...(opts.material ? { material: opts.material } : {}),
  });

  if (bevel > 0) {
    const isInteriorDomeEdge = (a: number, b: number) => {
      const ixa = a % nx;
      const iza = Math.floor(a / nx);
      const ixb = b % nx;
      const izb = Math.floor(b / nx);
      return (
        ixa >= xMin && ixa <= xMax &&
        iza >= zMin && iza <= zMax &&
        ixb >= xMin && ixb <= xMax &&
        izb >= zMin && izb <= zMax
      );
    };
    const domeFlatComp = (opts.material?.flatCompliance ?? 1e-5) * 300;
    for (const h of built.hinges) {
      if (h.kind === 0 && isInteriorDomeEdge(h.e0, h.e1)) {
        h.compliance = domeFlatComp;
      }
    }
    const macroDamp = opts.material?.creaseDamping ?? 1.2;
    const macroMaxTorque = opts.material?.creaseMaxTorque ?? 0;
    const macroBreak = opts.material?.hingeBreakAngle ?? 0;
    if (creaseX.length === 3) {
      const colC = creaseX[1]!;
      if (colC >= 2 && colC + 2 < nx) {
        for (let iz = 0; iz < nz - 1; iz++) {
          if (inBevelZ(iz)) continue;
          // Skip segments touching the 2x2 intersection dome so macro torque never stretches micro dome edges.
          if ((iz >= zMin && iz <= zMax) || (iz + 1 >= zMin && iz + 1 <= zMax)) continue;
          appendMacroBevelHinge(
            built,
            idx(colC, iz),
            idx(colC, iz + 1),
            idx(colC - 1, iz),
            idx(colC + 1, iz + 1),
            idx(colC - 2, iz),
            idx(colC + 2, iz + 1),
            fold1,
            0.0,
            0.45,
            baseCreaseComp,
            macroDamp,
            macroMaxTorque,
            macroBreak,
          );
        }
      }
    }
    if (creaseZ.length === 3) {
      const rowC = creaseZ[1]!;
      if (rowC >= 2 && rowC + 2 < nz) {
        for (let ix = 0; ix < nx - 1; ix++) {
          if (inBevelX(ix)) continue;
          if ((ix >= xMin && ix <= xMax) || (ix + 1 >= xMin && ix + 1 <= xMax)) continue;
          const isRightHalf = ix >= colCenterX;
          const signedFold2 = isRightHalf ? -fold2 : fold2;
          appendMacroBevelHinge(
            built,
            idx(ix, rowC),
            idx(ix + 1, rowC),
            idx(ix, rowC - 1),
            idx(ix + 1, rowC + 1),
            idx(ix, rowC - 2),
            idx(ix + 1, rowC + 2),
            signedFold2,
            0.55,
            1.0,
            baseCreaseComp,
            macroDamp,
            macroMaxTorque,
            macroBreak,
          );
        }
      }
    }
    recomputeHingeDegrees(built);
  }

  return built;
}

export interface TripleFoldOptions {
  size?: number;
  bevelWidth?: number;
  /** Pin the stationary bottom-left base quad (default true). Set false for symmetric free-floating or table folding. */
  pinBase?: boolean;
  material?: Partial<OrigamiMaterialConfig>;
}

/**
 * Three-stage fold (8 stacked layers!) with concentric progressive |._._.| bevels:
 * - Stage 1 (t in [0.00, 0.30]): half fold along X = 0 (+180 deg, bevel 1w -> layers 0g, 1g)
 * - Stage 2 (t in [0.35, 0.65]): quarter fold along Z = 0 (±180 deg, bevel 1w inner / 3w outer -> layers 0g..3g)
 * - Stage 3 (t in [0.70, 1.00]): eighth fold along X = -q & +q (±165 deg, concentric bevels 1w, 3w, 5w, 7w -> layers 0g..7g!)
 */
export function createTripleFoldMesh(opts: TripleFoldOptions = {}): BuiltOrigamiMesh {
  const size = opts.size ?? 1.0;
  const half = size * 0.5;
  const q = size * 0.25;
  const bevel = Math.max(0, Math.min(q * 0.12, opts.bevelWidth ?? 0.005));

  const ax = buildCreaseAxis(-half, half, [-q, 0, q], bevel, 1);
  const az = buildCreaseAxis(-half, half, [0], bevel, 1);
  // Insert a single anchor point in the stationary bottom-left octant (strictly off any crease)
  // so the pinned base triangle never touches a Stage 2 or Stage 3 bevel hinge.
  const insertAnchor = (axis: { vals: number[]; creaseGroups: number[][] }, pos: number) => {
    const idxPos = axis.vals.findIndex((v) => v > pos);
    if (idxPos <= 0) return;
    if (Math.abs(axis.vals[idxPos]! - pos) < 1e-4 || Math.abs(axis.vals[idxPos - 1]! - pos) < 1e-4) return;
    axis.vals.splice(idxPos, 0, pos);
    for (const g of axis.creaseGroups) {
      for (let k = 0; k < g.length; k++) {
        if (g[k]! >= idxPos) g[k]! += 1;
      }
    }
  };
  insertAnchor(ax, -half + q * 0.5);
  insertAnchor(az, -half * 0.5);
  const nx = ax.vals.length;
  const nz = az.vals.length;
  const idx = (ix: number, iz: number) => iz * nx + ix;

  const gLeft = ax.creaseGroups[0]!;
  const gCenter = ax.creaseGroups[1]!;
  const gRight = ax.creaseGroups[2]!;
  const gZ = az.creaseGroups[0]!;
  const colCenter = gCenter[Math.floor(gCenter.length / 2)]!;
  const rowCenter = gZ[Math.floor(gZ.length / 2)]!;
  const s2 = bevel > 0 ? Math.min(bevel, half * 0.045) : 0;
  const s3 = bevel > 0 ? Math.min(bevel, q * 0.035) : 0;

  const positions: Vec3[] = [];
  const uvs: Vec2[] = [];
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      let x = ax.vals[ix]!;
      let z = az.vals[iz]!;
      if (bevel > 0 && gZ.length === 3) {
        // Concentric Stage 2 nesting: stationary start z=-w, outer wraps strictly outside inner nose!
        const k2 = ix < colCenter ? 1.0 : ix > colCenter ? 0.0 : 0.5;
        if (iz === rowCenter) {
          z = 2 * k2 * s2;
        } else if (iz === gZ[2]!) {
          z = bevel + 4 * k2 * s2;
        }
      }
      if (bevel > 0 && gLeft.length === 3 && gRight.length === 3) {
        // Concentric Stage 3 nesting (1w, 3w, 5w, 7w): outer layers wrap strictly outside inner noses
        // (apices at -0.5w, +0.5w, +1.5w, +2.5w) AND stack at 0g..7g!
        if (ix === gLeft[1] || ix === gLeft[2]) {
          const k3 = iz < rowCenter ? 3.0 : iz > rowCenter ? 0.0 : 1.5;
          x = ix === gLeft[1] ? -q + 2 * k3 * s3 : -q + bevel + 4 * k3 * s3;
        } else if (ix === gRight[0] || ix === gRight[1]) {
          const k3 = iz < rowCenter ? 2.0 : iz > rowCenter ? 1.0 : 1.5;
          x = ix === gRight[1] ? q - 2 * k3 * s3 : q - bevel - 4 * k3 * s3;
        }
      }
      positions.push([x, 0, z]);
      uvs.push([(x + half) / size, (z + half) / size]);
    }
  }

  const triangles: [number, number, number][] = [];
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const v00 = idx(ix, iz);
      const v10 = idx(ix + 1, iz);
      const v01 = idx(ix, iz + 1);
      const v11 = idx(ix + 1, iz + 1);
      if ((ix + iz) % 2 === 0) {
        triangles.push([v00, v01, v11]);
        triangles.push([v00, v11, v10]);
      } else {
        triangles.push([v00, v01, v10]);
        triangles.push([v10, v01, v11]);
      }
    }
  }

  const creases: CreaseSpec[] = [];
  const baseCreaseComp = opts.material?.creaseCompliance ?? 2e-5;
  const xGroups = [gLeft, gCenter, gRight];
  const inBevelX = (ix: number) =>
    bevel > 0 && xGroups.some((g) => ix >= g[0]! && ix < g[g.length - 1]!);
  const inBevelZ = (iz: number) =>
    bevel > 0 && iz >= gZ[0]! && iz < gZ[gZ.length - 1]!;

  // Stage 1: X = 0 (valley +180 deg)
  const midC = Math.floor(gCenter.length / 2);
  for (let li = 0; li < gCenter.length; li++) {
    const col = gCenter[li]!;
    for (let iz = 0; iz < nz - 1; iz++) {
      const insideZ = inBevelZ(iz);
      if (li !== midC && insideZ) continue;
      creases.push({
        a: idx(col, iz),
        b: idx(col, iz + 1),
        kind: "valley",
        targetAngle: Math.PI / gCenter.length,
        tStart: 0.0,
        tEnd: 0.3,
        compliance: insideZ ? baseCreaseComp * 8 : baseCreaseComp / gCenter.length,
      });
    }
  }

  // Stage 2: Z = 0 (left x<0 valley +180, right x>0 mountain -180)
  const midZ = Math.floor(gZ.length / 2);
  for (let li = 0; li < gZ.length; li++) {
    const row = gZ[li]!;
    for (let ix = 0; ix < nx - 1; ix++) {
      const insideX = inBevelX(ix);
      if (li !== midZ && insideX) continue;
      const isRight = ix >= colCenter;
      creases.push({
        a: idx(ix, row),
        b: idx(ix + 1, row),
        kind: isRight ? "mountain" : "valley",
        targetAngle: (isRight ? -Math.PI : Math.PI) / gZ.length,
        tStart: 0.35,
        tEnd: 0.65,
        compliance: insideX ? baseCreaseComp * 8 : baseCreaseComp / gZ.length,
      });
    }
  }

  // Stage 3: fold the 4-layer rectangle along X = -q (and its stacked twin X = +q) all the way to 180 deg.
  const fold3 = Math.PI;
  for (const [groupIdx, isRightSide] of [
    [0, false],
    [2, true],
  ] as const) {
    const g = ax.creaseGroups[groupIdx]!;
    const midG = Math.floor(g.length / 2);
    for (let li = 0; li < g.length; li++) {
      const col = g[li]!;
      for (let iz = 0; iz < nz - 1; iz++) {
        const insideZ = inBevelZ(iz);
        if (li !== midG && insideZ) continue;
        const isPosZ = iz >= rowCenter;
        // Normal flips once if isRightSide XOR isPosZ -> Mountain (-), else Valley (+).
        const flipped = isRightSide !== isPosZ;
        const signed = flipped ? -fold3 : fold3;
        creases.push({
          a: idx(col, iz),
          b: idx(col, iz + 1),
          kind: flipped ? "mountain" : "valley",
          targetAngle: signed / g.length,
          tStart: 0.7,
          tEnd: 1.0,
          compliance: insideZ ? baseCreaseComp * 8 : baseCreaseComp / g.length,
        });
      }
    }
  }

  // Pin full base quad in the stationary bottom-left eighth (x in [-half, -q], z in [-half, 0]).
  const pinBase = opts.pinBase ?? true;
  const pinned = pinBase ? [idx(0, 0), idx(1, 0), idx(0, 1), idx(1, 1)] : [];

  const built = buildOrigamiMesh({
    name: bevel > 0 ? `Triple Fold 8-Layer (|._._.| w=${bevel.toFixed(3)})` : "Triple Fold 8-Layer (sharp)",
    positions,
    uvs,
    triangles,
    creases,
    pinned,
    ...(opts.material ? { material: opts.material } : {}),
  });

  if (bevel > 0) {
    const domeGroupX = (ix: number): number => {
      for (let gi = 0; gi < xGroups.length; gi++) {
        const g = xGroups[gi]!;
        if (ix >= g[0]! && ix <= g[g.length - 1]!) return gi;
      }
      return -1;
    };
    const zMin = gZ[0]!;
    const zMax = gZ[gZ.length - 1]!;
    const isSameDome = (a: number, b: number) => {
      const ixa = a % nx;
      const iza = Math.floor(a / nx);
      const ixb = b % nx;
      const izb = Math.floor(b / nx);
      const ga = domeGroupX(ixa);
      const gb = domeGroupX(ixb);
      return ga >= 0 && ga === gb && iza >= zMin && iza <= zMax && izb >= zMin && izb <= zMax;
    };
    const domeFlatComp = (opts.material?.flatCompliance ?? 1e-5) * 300;
    for (const h of built.hinges) {
      if (h.kind === 0 && isSameDome(h.e0, h.e1)) {
        h.compliance = domeFlatComp;
      }
    }
    const macroDamp = opts.material?.creaseDamping ?? 1.2;
    const macroMaxTorque = opts.material?.creaseMaxTorque ?? 0;
    const macroBreak = opts.material?.hingeBreakAngle ?? 0;
    // Stage 1 macro-hinges along X = 0
    if (gCenter.length === 3) {
      const colC = gCenter[1]!;
      if (colC >= 2 && colC + 2 < nx) {
        for (let iz = 0; iz < nz - 1; iz++) {
          if (inBevelZ(iz)) continue;
          appendMacroBevelHinge(
            built,
            idx(colC, iz),
            idx(colC, iz + 1),
            idx(colC - 1, iz),
            idx(colC + 1, iz + 1),
            idx(colC - 2, iz),
            idx(colC + 2, iz + 1),
            Math.PI,
            0.0,
            0.3,
            baseCreaseComp,
            macroDamp,
            macroMaxTorque,
            macroBreak,
          );
        }
      }
    }
    // Stage 2 macro-hinges along Z = 0
    if (gZ.length === 3) {
      const rowC = gZ[1]!;
      if (rowC >= 2 && rowC + 2 < nz) {
        for (let ix = 0; ix < nx - 1; ix++) {
          if (inBevelX(ix)) continue;
          const isRight = ix >= colCenter;
          const signed2 = isRight ? -Math.PI : Math.PI;
          appendMacroBevelHinge(
            built,
            idx(ix, rowC),
            idx(ix + 1, rowC),
            idx(ix, rowC - 1),
            idx(ix + 1, rowC + 1),
            idx(ix, rowC - 2),
            idx(ix + 1, rowC + 2),
            signed2,
            0.35,
            0.65,
            baseCreaseComp,
            macroDamp,
            macroMaxTorque,
            macroBreak,
          );
        }
      }
    }
    // Stage 3 macro-hinges along X = -q and X = +q
    for (const [groupIdx, isRightSide] of [
      [0, false],
      [2, true],
    ] as const) {
      const g = ax.creaseGroups[groupIdx]!;
      if (g.length !== 3) continue;
      const colC = g[1]!;
      if (colC < 2 || colC + 2 >= nx) continue;
      for (let iz = 0; iz < nz - 1; iz++) {
        if (inBevelZ(iz)) continue;
        const flipped = isRightSide !== (iz >= rowCenter);
        const signed3 = flipped ? -fold3 : fold3;
        appendMacroBevelHinge(
          built,
          idx(colC, iz),
          idx(colC, iz + 1),
          idx(colC - 1, iz),
          idx(colC + 1, iz + 1),
          idx(colC - 2, iz),
          idx(colC + 2, iz + 1),
          signed3,
          0.7,
          1.0,
          baseCreaseComp,
          macroDamp,
          macroMaxTorque,
          macroBreak,
        );
      }
    }
    recomputeHingeDegrees(built);
  }

  return built;
}

export interface QuadrupleFoldOptions {
  size?: number;
  bevelWidth?: number;
  /** Pin the stationary bottom-left base quad (default true). Set false for symmetric free-floating or table folding. */
  pinBase?: boolean;
  material?: Partial<OrigamiMaterialConfig>;
}

/**
 * Four-stage fold (16 stacked layers!) with concentric progressive |._._.| bevels:
 * - Stage 1 (t in [0.00, 0.22]): half fold along X = 0 (+180 deg, 1w -> layers 0g..1g)
 * - Stage 2 (t in [0.26, 0.48]): quarter fold along Z = 0 (±180 deg, 1w/3w -> layers 0g..3g)
 * - Stage 3 (t in [0.52, 0.74]): eighth fold along X = ±q (±180 deg, 1w..7w -> layers 0g..7g)
 * - Stage 4 (t in [0.78, 1.00]): sixteenth fold along Z = ±q (±180 deg, 1w..15w -> layers 0g..15g!)
 */
export function createQuadrupleFoldMesh(opts: QuadrupleFoldOptions = {}): BuiltOrigamiMesh {
  const size = opts.size ?? 1.0;
  const half = size * 0.5;
  const q = size * 0.25;
  const bevel = Math.max(0, Math.min(q * 0.12, opts.bevelWidth ?? 0.003));

  const ax = buildCreaseAxis(-half, half, [-q, 0, q], bevel, 1);
  const az = buildCreaseAxis(-half, half, [-q, 0, q], bevel, 1);
  const insertAnchor = (axis: { vals: number[]; creaseGroups: number[][] }, pos: number) => {
    const idxPos = axis.vals.findIndex((v) => v > pos);
    if (idxPos <= 0) return;
    if (Math.abs(axis.vals[idxPos]! - pos) < 1e-4 || Math.abs(axis.vals[idxPos - 1]! - pos) < 1e-4) return;
    axis.vals.splice(idxPos, 0, pos);
    for (const g of axis.creaseGroups) {
      for (let k = 0; k < g.length; k++) {
        if (g[k]! >= idxPos) g[k]! += 1;
      }
    }
  };
  insertAnchor(ax, -half + q * 0.5);
  insertAnchor(az, -half + q * 0.5);

  const nx = ax.vals.length;
  const nz = az.vals.length;
  const idx = (ix: number, iz: number) => iz * nx + ix;

  const gLeft = ax.creaseGroups[0]!;
  const gCenter = ax.creaseGroups[1]!;
  const gRight = ax.creaseGroups[2]!;
  const gZNeg = az.creaseGroups[0]!;
  const gZCenter = az.creaseGroups[1]!;
  const gZPos = az.creaseGroups[2]!;

  const colLeft = gLeft[Math.floor(gLeft.length / 2)]!;
  const colCenter = gCenter[Math.floor(gCenter.length / 2)]!;
  const colRight = gRight[Math.floor(gRight.length / 2)]!;
  const rowCenter = gZCenter[Math.floor(gZCenter.length / 2)]!;

  const s2 = bevel > 0 ? Math.min(bevel, half * 0.045) : 0;
  const s3 = bevel > 0 ? Math.min(bevel, q * 0.035) : 0;
  const s4 = bevel > 0 ? Math.min(bevel, q * 0.022) : 0;

  const k4ForCol = (ix: number, k0: number, k1: number, k2: number, k3: number): number => {
    if (ix < colLeft) return k0;
    if (ix === colLeft) return 0.5 * (k0 + k1);
    if (ix < colCenter) return k1;
    if (ix === colCenter) return 0.5 * (k1 + k2);
    if (ix < colRight) return k2;
    if (ix === colRight) return 0.5 * (k2 + k3);
    return k3;
  };

  const positions: Vec3[] = [];
  const uvs: Vec2[] = [];
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      let x = ax.vals[ix]!;
      let z = az.vals[iz]!;
      // Stage 2 concentric nesting along Z = 0 (1w, 3w)
      if (bevel > 0 && gZCenter.length === 3) {
        const k2 = ix < colCenter ? 1.0 : ix > colCenter ? 0.0 : 0.5;
        if (iz === rowCenter) {
          z = 2 * k2 * s2;
        } else if (iz === gZCenter[2]!) {
          z = bevel + 4 * k2 * s2;
        }
      }
      // Stage 3 concentric nesting along X = ±q (1w, 3w, 5w, 7w)
      if (bevel > 0 && gLeft.length === 3 && gRight.length === 3) {
        if (ix === gLeft[1] || ix === gLeft[2]) {
          const k3 = iz < rowCenter ? 3.0 : iz > rowCenter ? 0.0 : 1.5;
          x = ix === gLeft[1] ? -q + 2 * k3 * s3 : -q + bevel + 4 * k3 * s3;
        } else if (ix === gRight[0] || ix === gRight[1]) {
          const k3 = iz < rowCenter ? 2.0 : iz > rowCenter ? 1.0 : 1.5;
          x = ix === gRight[1] ? q - 2 * k3 * s3 : q - bevel - 4 * k3 * s3;
        }
      }
      // Stage 4 concentric nesting along Z = ±q (1w, 3w, 5w, 7w, 9w, 11w, 13w, 15w)
      if (bevel > 0 && gZNeg.length === 3 && gZPos.length === 3) {
        if (iz === gZNeg[1] || iz === gZNeg[2]) {
          // Stationary base is z < -q (gZNeg[0] = -q - w), moving side expands toward +Z.
          // Layers at Z = -q: sx=0 -> L3=0 (15w, k4=7), sx=1 -> L3=7 (1w, k4=0), sx=2 -> L3=6 (3w, k4=1), sx=3 -> L3=1 (13w, k4=6).
          const k4 = k4ForCol(ix, 7, 0, 1, 6);
          z = iz === gZNeg[1] ? -q + 2 * k4 * s4 : -q + bevel + 4 * k4 * s4;
        } else if (iz === gZPos[0] || iz === gZPos[1]) {
          // Stationary base is z > +q (gZPos[2] = +q + w), moving side expands toward -Z.
          // Layers at Z = +q: sx=0 -> L3=3 (9w, k4=4), sx=1 -> L3=4 (7w, k4=3), sx=2 -> L3=5 (5w, k4=2), sx=3 -> L3=2 (11w, k4=5).
          const k4 = k4ForCol(ix, 4, 3, 2, 5);
          z = iz === gZPos[1] ? q - 2 * k4 * s4 : q - bevel - 4 * k4 * s4;
        }
      }
      positions.push([x, 0, z]);
      uvs.push([(x + half) / size, (z + half) / size]);
    }
  }

  const triangles: [number, number, number][] = [];
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const v00 = idx(ix, iz);
      const v10 = idx(ix + 1, iz);
      const v01 = idx(ix, iz + 1);
      const v11 = idx(ix + 1, iz + 1);
      if ((ix + iz) % 2 === 0) {
        triangles.push([v00, v01, v11]);
        triangles.push([v00, v11, v10]);
      } else {
        triangles.push([v00, v01, v10]);
        triangles.push([v10, v01, v11]);
      }
    }
  }

  const creases: CreaseSpec[] = [];
  const baseCreaseComp = opts.material?.creaseCompliance ?? 2e-5;
  const xGroups = [gLeft, gCenter, gRight];
  const zGroups = [gZNeg, gZCenter, gZPos];
  const inGroup = (i: number, g: number[]) => bevel > 0 && i >= g[0]! && i < g[g.length - 1]!;
  const inBevelX = (ix: number) =>
    bevel > 0 && xGroups.some((g) => ix >= g[0]! && ix < g[g.length - 1]!);
  const inBevelZ = (iz: number) =>
    bevel > 0 && zGroups.some((g) => iz >= g[0]! && iz < g[g.length - 1]!);

  // Stage 1: X = 0 (valley +180 deg) — skip outer bevel lines inside Z = 0 dome, keep full bevel across Stage 4 Z = ±q!
  const midC = Math.floor(gCenter.length / 2);
  for (let li = 0; li < gCenter.length; li++) {
    const col = gCenter[li]!;
    for (let iz = 0; iz < nz - 1; iz++) {
      const insideZCenter = inGroup(iz, gZCenter);
      if (li !== midC && insideZCenter) continue;
      creases.push({
        a: idx(col, iz),
        b: idx(col, iz + 1),
        kind: "valley",
        targetAngle: Math.PI / gCenter.length,
        tStart: 0.0,
        tEnd: 0.22,
        compliance: insideZCenter ? baseCreaseComp * 8 : baseCreaseComp / gCenter.length,
      });
    }
  }

  // Stage 2: Z = 0 (left x<0 valley +180, right x>0 mountain -180) — skip outer bevel lines only inside X = 0!
  const midZC = Math.floor(gZCenter.length / 2);
  for (let li = 0; li < gZCenter.length; li++) {
    const row = gZCenter[li]!;
    for (let ix = 0; ix < nx - 1; ix++) {
      const insideCenter = inGroup(ix, gCenter);
      if (li !== midZC && insideCenter) continue;
      const isRight = ix >= colCenter;
      creases.push({
        a: idx(ix, row),
        b: idx(ix + 1, row),
        kind: isRight ? "mountain" : "valley",
        targetAngle: (isRight ? -Math.PI : Math.PI) / gZCenter.length,
        tStart: 0.26,
        tEnd: 0.48,
        compliance: insideCenter ? baseCreaseComp * 8 : baseCreaseComp / gZCenter.length,
      });
    }
  }

  // Stage 3: X = -q and X = +q (±180 deg) — skip outer bevel lines only inside Z = 0 (Stage 2)!
  for (const [groupIdx, isRightSide] of [
    [0, false],
    [2, true],
  ] as const) {
    const g = ax.creaseGroups[groupIdx]!;
    const midG = Math.floor(g.length / 2);
    for (let li = 0; li < g.length; li++) {
      const col = g[li]!;
      for (let iz = 0; iz < nz - 1; iz++) {
        const insideZCenter = inGroup(iz, gZCenter);
        if (li !== midG && insideZCenter) continue;
        const isPosZ = iz >= rowCenter;
        const flipped = isRightSide !== isPosZ;
        const signed = flipped ? -Math.PI : Math.PI;
        creases.push({
          a: idx(col, iz),
          b: idx(col, iz + 1),
          kind: flipped ? "mountain" : "valley",
          targetAngle: signed / g.length,
          tStart: 0.52,
          tEnd: 0.74,
          compliance: insideZCenter ? baseCreaseComp * 8 : baseCreaseComp / g.length,
        });
      }
    }
  }

  // Stage 4: Z = -q and Z = +q (±180 deg, folding the 8-layer rectangle into 16 stacked layers!)
  const stripX = (ix: number): number =>
    ix < colLeft ? 0 : ix < colCenter ? 1 : ix < colRight ? 2 : 3;
  for (const [groupIdx, isPosZ] of [
    [0, false],
    [2, true],
  ] as const) {
    const g = az.creaseGroups[groupIdx]!;
    const midG = Math.floor(g.length / 2);
    for (let li = 0; li < g.length; li++) {
      const row = g[li]!;
      for (let ix = 0; ix < nx - 1; ix++) {
        const insideX = inBevelX(ix);
        if (li !== midG && insideX) continue;
        const sx = stripX(ix);
        // After Stage 3, normal parity alternates across every X-crease and flips across Z = 0.
        const flipped = isPosZ ? sx % 2 === 0 : sx % 2 === 1;
        const signed = flipped ? -Math.PI : Math.PI;
        creases.push({
          a: idx(ix, row),
          b: idx(ix + 1, row),
          kind: flipped ? "mountain" : "valley",
          targetAngle: signed / g.length,
          tStart: 0.78,
          tEnd: 1.0,
          compliance: insideX ? baseCreaseComp * 8 : baseCreaseComp / g.length,
        });
      }
    }
  }

  // Pin full base quad strictly inside the stationary bottom-left sixteenth.
  const pinBase = opts.pinBase ?? true;
  const pinned = pinBase ? [idx(0, 0), idx(1, 0), idx(0, 1), idx(1, 1)] : [];

  const built = buildOrigamiMesh({
    name: bevel > 0 ? `Quadruple Fold 16-Layer (|._._.| w=${bevel.toFixed(3)})` : "Quadruple Fold 16-Layer (sharp)",
    positions,
    uvs,
    triangles,
    creases,
    pinned,
    ...(opts.material ? { material: opts.material } : {}),
  });

  if (bevel > 0) {
    const groupOf = (i: number, groups: number[][]): number => {
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi]!;
        if (i >= g[0]! && i <= g[g.length - 1]!) return gi;
      }
      return -1;
    };
    const isSameDome = (a: number, b: number) => {
      const gaX = groupOf(a % nx, xGroups);
      const gbX = groupOf(b % nx, xGroups);
      const gaZ = groupOf(Math.floor(a / nx), zGroups);
      const gbZ = groupOf(Math.floor(b / nx), zGroups);
      return gaX >= 0 && gaX === gbX && gaZ >= 0 && gaZ === gbZ;
    };
    const domeFlatComp = (opts.material?.flatCompliance ?? 1e-5) * 300;
    for (const h of built.hinges) {
      if (h.kind === 0 && isSameDome(h.e0, h.e1)) {
        h.compliance = domeFlatComp;
      }
    }
    const macroDamp = opts.material?.creaseDamping ?? 1.2;
    const macroMaxTorque = opts.material?.creaseMaxTorque ?? 0;
    const macroBreak = opts.material?.hingeBreakAngle ?? 0;

    // Stage 1 macro-hinges along X = 0
    if (gCenter.length === 3 && colCenter >= 2 && colCenter + 2 < nx) {
      for (let iz = 0; iz < nz - 1; iz++) {
        if (inBevelZ(iz)) continue;
        appendMacroBevelHinge(
          built,
          idx(colCenter, iz),
          idx(colCenter, iz + 1),
          idx(colCenter - 1, iz),
          idx(colCenter + 1, iz + 1),
          idx(colCenter - 2, iz),
          idx(colCenter + 2, iz + 1),
          Math.PI,
          0.0,
          0.22,
          baseCreaseComp,
          macroDamp,
          macroMaxTorque,
          macroBreak,
        );
      }
    }
    // Stage 2 macro-hinges along Z = 0
    if (gZCenter.length === 3 && rowCenter >= 2 && rowCenter + 2 < nz) {
      for (let ix = 0; ix < nx - 1; ix++) {
        if (inBevelX(ix)) continue;
        const signed2 = ix >= colCenter ? -Math.PI : Math.PI;
        appendMacroBevelHinge(
          built,
          idx(ix, rowCenter),
          idx(ix + 1, rowCenter),
          idx(ix, rowCenter - 1),
          idx(ix + 1, rowCenter + 1),
          idx(ix, rowCenter - 2),
          idx(ix + 1, rowCenter + 2),
          signed2,
          0.26,
          0.48,
          baseCreaseComp,
          macroDamp,
          macroMaxTorque,
          macroBreak,
        );
      }
    }
    // Stage 3 macro-hinges along X = ±q
    for (const [groupIdx, isRightSide] of [
      [0, false],
      [2, true],
    ] as const) {
      const g = ax.creaseGroups[groupIdx]!;
      if (g.length !== 3) continue;
      const colC = g[1]!;
      if (colC < 2 || colC + 2 >= nx) continue;
      for (let iz = 0; iz < nz - 1; iz++) {
        if (inBevelZ(iz)) continue;
        const flipped = isRightSide !== (iz >= rowCenter);
        const signed3 = flipped ? -Math.PI : Math.PI;
        appendMacroBevelHinge(
          built,
          idx(colC, iz),
          idx(colC, iz + 1),
          idx(colC - 1, iz),
          idx(colC + 1, iz + 1),
          idx(colC - 2, iz),
          idx(colC + 2, iz + 1),
          signed3,
          0.52,
          0.74,
          baseCreaseComp,
          macroDamp,
          macroMaxTorque,
          macroBreak,
        );
      }
    }
    // Stage 4 macro-hinges along Z = ±q
    for (const [groupIdx, isPosZ] of [
      [0, false],
      [2, true],
    ] as const) {
      const g = az.creaseGroups[groupIdx]!;
      if (g.length !== 3) continue;
      const rowC = g[1]!;
      if (rowC < 2 || rowC + 2 >= nz) continue;
      for (let ix = 0; ix < nx - 1; ix++) {
        if (inBevelX(ix)) continue;
        const sx = stripX(ix);
        const flipped = isPosZ ? sx % 2 === 0 : sx % 2 === 1;
        const signed4 = flipped ? -Math.PI : Math.PI;
        appendMacroBevelHinge(
          built,
          idx(ix, rowC),
          idx(ix + 1, rowC),
          idx(ix, rowC - 1),
          idx(ix + 1, rowC + 1),
          idx(ix, rowC - 2),
          idx(ix + 1, rowC + 2),
          signed4,
          0.78,
          1.0,
          baseCreaseComp,
          macroDamp,
          macroMaxTorque,
          macroBreak,
        );
      }
    }
    recomputeHingeDegrees(built);
  }

  return built;
}

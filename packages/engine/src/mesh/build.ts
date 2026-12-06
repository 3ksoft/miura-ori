import { EDGE_KIND, LIMITS, type EdgeKind } from "../layout";
import {
  DEFAULT_PAPER_MATERIAL,
  type BuiltEdge,
  type BuiltHinge,
  type BuiltOrigamiMesh,
  type BuiltTri,
  type BuiltVertex,
  type CreaseSpec,
  type OrigamiMeshInput,
  type Vec3,
} from "./types";

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function dihedralAngleCpu(p1: Vec3, p2: Vec3, p3: Vec3, p4: Vec3): number {
  const e = sub(p2, p1);
  const eLen = len(e);
  if (eLen < 1e-12) return 0;
  const eHat: Vec3 = [e[0] / eLen, e[1] / eLen, e[2] / eLen];
  const n1 = cross(e, sub(p3, p1));
  const n2 = cross(sub(p4, p1), e);
  const l1 = len(n1);
  const l2 = len(n2);
  if (l1 < 1e-12 || l2 < 1e-12) return 0;
  const n1Hat: Vec3 = [n1[0] / l1, n1[1] / l1, n1[2] / l1];
  const n2Hat: Vec3 = [n2[0] / l2, n2[1] / l2, n2[2] / l2];
  const sinT = dot(cross(n2Hat, n1Hat), eHat);
  const cosT = Math.max(-1, Math.min(1, dot(n1Hat, n2Hat)));
  return Math.atan2(sinT, cosT);
}

export function buildOrigamiMesh(input: OrigamiMeshInput): BuiltOrigamiMesh {
  const mat = { ...DEFAULT_PAPER_MATERIAL, ...input.material };
  const vertCount = input.positions.length;
  if (vertCount === 0 || vertCount > LIMITS.MAX_VERTS) {
    throw new Error(`Invalid vertex count ${vertCount} (limit ${LIMITS.MAX_VERTS})`);
  }
  if (input.triangles.length === 0 || input.triangles.length > LIMITS.MAX_TRIS) {
    throw new Error(`Invalid triangle count ${input.triangles.length} (limit ${LIMITS.MAX_TRIS})`);
  }

  const creaseMap = new Map<string, CreaseSpec>();
  for (const c of input.creases) {
    creaseMap.set(edgeKey(c.a, c.b), c);
  }

  const pinnedSet = new Set(input.pinned ?? []);

  // Build triangles, orienting each to have consistent +Y normal if flat, and accumulate vertex area.
  const vertAreas = new Float64Array(vertCount);
  const tris: BuiltTri[] = [];
  let restTotalArea = 0;

  interface HalfEdgeSide {
    e0: number;
    e1: number;
    opp: number;
  }
  const edgeSides = new Map<string, HalfEdgeSide[]>();

  for (const rawTri of input.triangles) {
    const [ia, ib, ic] = rawTri;
    const pa = input.positions[ia]!;
    const pb = input.positions[ib]!;
    const pc = input.positions[ic]!;
    const n = cross(sub(pb, pa), sub(pc, pa));
    const area = 0.5 * len(n);
    if (area < 1e-12) {
      throw new Error(`Degenerate triangle (${ia}, ${ib}, ${ic})`);
    }
    tris.push({ a: ia, b: ib, c: ic, restArea: area });
    restTotalArea += area;
    vertAreas[ia]! += area / 3;
    vertAreas[ib]! += area / 3;
    vertAreas[ic]! += area / 3;

    const triEdges: [number, number, number][] = [
      [ia, ib, ic],
      [ib, ic, ia],
      [ic, ia, ib],
    ];
    for (const [e0, e1, opp] of triEdges) {
      const key = edgeKey(e0, e1);
      let sides = edgeSides.get(key);
      if (!sides) {
        sides = [];
        edgeSides.set(key, sides);
      }
      if (sides.length >= 2) {
        throw new Error(`Non-manifold edge (${e0}, ${e1}) shared by > 2 triangles`);
      }
      sides.push({ e0, e1, opp });
    }
  }

  // Compute clamped area-weighted masses (total sheet mass = 1.0) so narrow bevel strips keep good mass ratio.
  const meanArea = restTotalArea / vertCount;
  const maxRatio = Math.max(1, mat.maxMassRatio);
  const minA = meanArea / maxRatio;
  const maxA = meanArea * maxRatio;
  const clampedAreas = new Float64Array(vertCount);
  let clampedSum = 0;
  for (let i = 0; i < vertCount; i++) {
    const a = Math.max(minA, Math.min(maxA, vertAreas[i] || meanArea));
    clampedAreas[i] = a;
    clampedSum += a;
  }

  // Identify crease-incident vertices so transverse bevel-gusset ("zakładka") edges
  // can get softer distance compliance while panel edges and crease spines stay crisp.
  const isCreaseVert = new Uint8Array(vertCount);
  for (const c of input.creases) {
    isCreaseVert[c.a] = 1;
    isCreaseVert[c.b] = 1;
  }

  let totalEdgeLen = 0;
  for (const [, sides] of edgeSides) {
    const first = sides[0]!;
    totalEdgeLen += len(sub(input.positions[first.e1]!, input.positions[first.e0]!));
  }
  const meanEdgeLen = edgeSides.size > 0 ? totalEdgeLen / edgeSides.size : 1.0;

  const edgeDegrees = new Uint32Array(vertCount);
  const hingeDegrees = new Uint32Array(vertCount);
  const maxGradSq = new Float64Array(vertCount);
  const edges: BuiltEdge[] = [];
  const hinges: BuiltHinge[] = [];

  for (const [key, sides] of edgeSides) {
    const first = sides[0]!;
    const a = Math.min(first.e0, first.e1);
    const b = Math.max(first.e0, first.e1);
    const restLength = len(sub(input.positions[b]!, input.positions[a]!));
    const crease = creaseMap.get(key);

    let kind: EdgeKind;
    if (sides.length === 1) {
      kind = EDGE_KIND.border;
    } else if (crease) {
      kind = crease.kind === "mountain" ? EDGE_KIND.mountain : EDGE_KIND.valley;
    } else {
      kind = EDGE_KIND.flat;
    }

    // Transverse bevel-gusset edge: connects two crease-ribbon vertices without being a crease spine itself,
    // and is noticeably shorter than typical panel spans.
    const isBevelGusset =
      crease === undefined &&
      isCreaseVert[a] === 1 &&
      isCreaseVert[b] === 1 &&
      restLength < meanEdgeLen * 0.6;

    edges.push({
      a,
      b,
      restLength,
      compliance: isBevelGusset ? mat.bevelEdgeCompliance : mat.edgeCompliance,
      damping: mat.edgeDamping,
      lambda: 0,
      breakStrain: mat.edgeBreakStrain,
      kind,
      broken: 0,
      pad0: 0,
    });
    edgeDegrees[a]! += 1;
    edgeDegrees[b]! += 1;

    if (sides.length === 2) {
      const s1 = sides[0]!;
      const s2 = sides[1]!;
      // Verify consistent manifold orientation: s2 must traverse the shared edge in the opposite direction.
      if (s1.e0 === s2.e0 && s1.e1 === s2.e1) {
        throw new Error(`Inconsistent triangle winding across edge (${s1.e0}, ${s1.e1})`);
      }
      const e0 = s1.e0;
      const e1 = s1.e1;
      const oppA = s1.opp;
      const oppB = s2.opp;
      const p0 = input.positions[e0]!;
      const p1 = input.positions[e1]!;
      const pA = input.positions[oppA]!;
      const pB = input.positions[oppB]!;
      const restAngle = dihedralAngleCpu(p0, p1, pA, pB);
      const isCrease = crease !== undefined;
      if (isCrease && restLength > 1e-9) {
        // Track rest Bridson gradient^2 = 1 / altitude^2 for SPD diagonal mass preconditioning on thin bevels.
        const eVec = sub(p1, p0);
        const hA = len(cross(eVec, sub(pA, p0))) / restLength;
        const hB = len(cross(sub(pB, p0), eVec)) / restLength;
        const gA2 = hA > 1e-9 ? 1 / (hA * hA) : 0;
        const gB2 = hB > 1e-9 ? 1 / (hB * hB) : 0;
        const gEdge2 = Math.max(gA2, gB2);
        if (gEdge2 > maxGradSq[e0]!) maxGradSq[e0] = gEdge2;
        if (gEdge2 > maxGradSq[e1]!) maxGradSq[e1] = gEdge2;
        if (gA2 > maxGradSq[oppA]!) maxGradSq[oppA] = gA2;
        if (gB2 > maxGradSq[oppB]!) maxGradSq[oppB] = gB2;
      }
      const lenScale = meanEdgeLen / Math.max(restLength, meanEdgeLen * 0.05);
      const baseCompliance = isCrease ? (crease.compliance ?? mat.creaseCompliance) : mat.flatCompliance;
      const goal = isCrease ? crease.targetAngle : restAngle;
      // Default maxBend hard-stop: prevents a crease from folding past its target side (no fold-through!).
      const defaultMin = isCrease && goal < 0 ? Math.max(-Math.PI, goal * 1.02 - 0.01) : -Math.PI;
      const defaultMax = isCrease && goal > 0 ? Math.min(Math.PI, goal * 1.02 + 0.01) : Math.PI;
      hinges.push({
        e0,
        e1,
        oppA,
        oppB,
        restAngle,
        targetAngle: goal,
        tStart: isCrease ? (crease.tStart ?? 0) : 0,
        tEnd: isCrease ? (crease.tEnd ?? 1) : 1,
        minAngle: isCrease ? (crease.minAngle ?? defaultMin) : -Math.PI,
        maxAngle: isCrease ? (crease.maxAngle ?? defaultMax) : Math.PI,
        compliance: baseCompliance * lenScale,
        damping: isCrease ? (crease.damping ?? mat.creaseDamping) : mat.flatDamping,
        maxTorque: isCrease ? (crease.maxTorque ?? mat.creaseMaxTorque) : 0,
        breakAngle: isCrease ? (crease.breakAngle ?? mat.hingeBreakAngle) : mat.hingeBreakAngle,
        lambda: 0,
        limitLambda: 0,
        prevAngle: restAngle,
        kind,
        broken: 0,
        pad0: 0,
      });
      hingeDegrees[e0]! += 1;
      hingeDegrees[e1]! += 1;
      hingeDegrees[oppA]! += 1;
      hingeDegrees[oppB]! += 1;
    }
  }

  // Mild global SPD mass preconditioning (capped gently so crossing bevels never become heavy bars;
  // long-range bevel folding speed is handled by 2-level macro-hinges in patterns.ts).
  let refGradSq = Infinity;
  for (let i = 0; i < vertCount; i++) {
    const g2 = maxGradSq[i]!;
    if (g2 > 0 && g2 < refGradSq) refGradSq = g2;
  }
  const massWeights = new Float64Array(vertCount);
  let totalWeight = 0;
  for (let i = 0; i < vertCount; i++) {
    let boost = 1.0;
    if (Number.isFinite(refGradSq) && maxGradSq[i]! > refGradSq * 4.0) {
      const ratio = maxGradSq[i]! / refGradSq;
      boost = Math.min(6.0, Math.pow(ratio / 4.0, 0.25));
    }
    const w = clampedAreas[i]! * boost;
    massWeights[i] = w;
    totalWeight += w;
  }

  if (edges.length > LIMITS.MAX_EDGES) {
    throw new Error(`Edge count ${edges.length} exceeds limit ${LIMITS.MAX_EDGES}`);
  }
  if (hinges.length > LIMITS.MAX_HINGES) {
    throw new Error(`Hinge count ${hinges.length} exceeds limit ${LIMITS.MAX_HINGES}`);
  }

  const verts: BuiltVertex[] = [];
  for (let i = 0; i < vertCount; i++) {
    const p = input.positions[i]!;
    const uv = input.uvs[i]!;
    const pinned = pinnedSet.has(i);
    const mass = massWeights[i]! / totalWeight;
    verts.push({
      pos: [p[0], p[1], p[2]],
      invMass: pinned ? 0 : 1 / mass,
      prevPos: [p[0], p[1], p[2]],
      edgeDegree: edgeDegrees[i]!,
      vel: [0, 0, 0],
      hingeDegree: hingeDegrees[i]!,
      iterPos: [p[0], p[1], p[2]],
      flags: pinned ? 1 : 0,
      uv: [uv[0], uv[1]],
      restArea: vertAreas[i]!,
      pad0: 0,
    });
  }

  return {
    name: input.name,
    verts,
    edges,
    hinges,
    tris,
    restTotalArea,
  };
}

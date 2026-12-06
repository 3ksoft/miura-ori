import type { EdgeKind } from "../layout";

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type CreaseKind = "flat" | "border" | "mountain" | "valley";

export interface CreaseSpec {
  a: number;
  b: number;
  kind: "mountain" | "valley";
  /** Signed target dihedral angle in radians (+ for valley, - for mountain). */
  targetAngle: number;
  /** Normalized fold schedule start in [0, 1]. Default 0. */
  tStart?: number;
  /** Normalized fold schedule end in [0, 1]. Default 1. */
  tEnd?: number;
  /** Hard unilateral lower angle bound in radians. */
  minAngle?: number;
  /** Hard unilateral upper angle bound in radians. */
  maxAngle?: number;
  compliance?: number;
  /** Dimensionless damping ratio zeta (0 = springy, 1 = critically damped, >1 = overdamped). */
  damping?: number;
  maxTorque?: number;
  /** Break angle threshold in radians (0 = unbreakable). */
  breakAngle?: number;
}

export interface OrigamiMaterialConfig {
  edgeCompliance: number;
  /** Softer distance compliance for transverse bevel-gusset ("zakładka") edges so outer layers wrap smoothly. */
  bevelEdgeCompliance: number;
  /** Dimensionless damping ratio zeta for edges. */
  edgeDamping: number;
  /** Edge tear strain threshold (e.g. 0.35 = 35% stretch; 0 = unbreakable). */
  edgeBreakStrain: number;
  flatCompliance: number;
  /** Dimensionless damping ratio zeta for flat panel hinges. */
  flatDamping: number;
  creaseCompliance: number;
  /** Dimensionless damping ratio zeta for active crease hinges. */
  creaseDamping: number;
  creaseMaxTorque: number;
  /** Hinge tear angle threshold in radians (0 = unbreakable). */
  hingeBreakAngle: number;
  /** Clamps area-weighted vertex mass ratio to [1/maxMassRatio, maxMassRatio] around mean for Jacobi stability. */
  maxMassRatio: number;
}

export const DEFAULT_PAPER_MATERIAL: OrigamiMaterialConfig = {
  edgeCompliance: 2e-7,
  bevelEdgeCompliance: 4e-6,
  edgeDamping: 0.8,
  edgeBreakStrain: 0,
  flatCompliance: 1e-5,
  flatDamping: 1.2,
  creaseCompliance: 2e-5,
  creaseDamping: 1.2,
  creaseMaxTorque: 0,
  hingeBreakAngle: 0,
  maxMassRatio: 2.5,
};

export interface OrigamiMeshInput {
  name: string;
  positions: Vec3[];
  uvs: Vec2[];
  triangles: [number, number, number][];
  creases: CreaseSpec[];
  pinned?: number[];
  material?: Partial<OrigamiMaterialConfig>;
}

export interface BuiltVertex {
  pos: Vec3;
  invMass: number;
  prevPos: Vec3;
  edgeDegree: number;
  vel: Vec3;
  hingeDegree: number;
  iterPos: Vec3;
  flags: number;
  uv: Vec2;
  restArea: number;
  pad0: number;
}

export interface BuiltEdge {
  a: number;
  b: number;
  restLength: number;
  compliance: number;
  damping: number;
  lambda: number;
  breakStrain: number;
  kind: EdgeKind;
  broken: number;
  pad0: number;
}

export interface BuiltHinge {
  e0: number;
  e1: number;
  oppA: number;
  oppB: number;
  restAngle: number;
  targetAngle: number;
  tStart: number;
  tEnd: number;
  minAngle: number;
  maxAngle: number;
  compliance: number;
  damping: number;
  maxTorque: number;
  breakAngle: number;
  lambda: number;
  limitLambda: number;
  prevAngle: number;
  kind: EdgeKind;
  broken: number;
  pad0: number;
}

export interface BuiltTri {
  a: number;
  b: number;
  c: number;
  restArea: number;
}

export interface BuiltOrigamiMesh {
  name: string;
  verts: BuiltVertex[];
  edges: BuiltEdge[];
  hinges: BuiltHinge[];
  tris: BuiltTri[];
  restTotalArea: number;
}

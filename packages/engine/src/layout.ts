export const LIMITS = {
  MAX_VERTS: 16_384,
  MAX_EDGES: 65_536,
  MAX_HINGES: 65_536,
  MAX_TRIS: 32_768,
  MAX_ITERATIONS: 64,
} as const;

export const UNIFORM_STRIDE = 256;
export const ITERATION_BYTES = 16;

export const BUFFER_LABELS = {
  verts: "verts",
  edges: "edges",
  hinges: "hinges",
  tris: "tris",
  params: "params",
  iteration: "iteration",
  jacobiDx: "jacobiDx",
  jacobiDy: "jacobiDy",
  jacobiDz: "jacobiDz",
  jacobiCount: "jacobiCount",
  rigid: "rigid",
  metrics: "metrics",
} as const;

export const INCLUDE_NAMES = ["math"] as const;
export type IncludeName = (typeof INCLUDE_NAMES)[number];

export const SHADER_NAMES = [
  "integrate",
  "resetLambdas",
  "solveDistance",
  "solveBending",
  "solveCollision",
  "solveEdgeCollision",
  "solveFaceCollision",
  "applyJacobi",
  "updateVelocity",
  "dampHinges",
  "dampAirDrag",
  "dampCollision",
  "applyVelocityDamp",
  "clearRigid",
  "accumCom",
  "accumInertia",
  "applyAngularDamping",
  "clearMetrics",
  "computeMetrics",
] as const;
export type ShaderName = (typeof SHADER_NAMES)[number];

export const EDGE_KIND = {
  flat: 0,
  border: 1,
  mountain: 2,
  valley: 3,
} as const;
export type EdgeKind = (typeof EDGE_KIND)[keyof typeof EDGE_KIND];

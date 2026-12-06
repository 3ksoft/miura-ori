export { defineOrigami, emptyShaderBundle, type ShaderBundle } from "./definition";
export { defineOrigamiFromArtifact, type OrigamiDefinition } from "./artifact";
export {
  BUFFER_LABELS,
  EDGE_KIND,
  INCLUDE_NAMES,
  ITERATION_BYTES,
  LIMITS,
  SHADER_NAMES,
  UNIFORM_STRIDE,
  type EdgeKind,
  type IncludeName,
  type ShaderName,
} from "./layout";
export { buildOrigamiMesh } from "./mesh/build";
export {
  angleBisectorCrease,
  buildCustomOrigamiMesh,
  clipLineToSquare,
  clipSegmentToSquare,
  CUSTOM_BLUEPRINTS,
  expandAllCreases,
  expandCreaseWithSymmetry,
  extractSnapPoints,
  foldPointToPointCrease,
  sliceFoldedMesh3D,
  type CustomOrigamiOptions,
  type DrawnCrease,
  type ExpandedCreaseSegment,
  type SlicePlane3DOptions,
  type SymmetryMode,
} from "./mesh/creaseEditor";
export {
  createMiuraOriMesh,
  createQuadrupleFoldMesh,
  createSingleFoldMesh,
  createStagedCrossFoldMesh,
  createTripleFoldMesh,
  miuraCompatibleAngles,
  type MiuraOriOptions,
  type QuadrupleFoldOptions,
  type SingleFoldOptions,
  type StagedFoldOptions,
  type TripleFoldOptions,
} from "./mesh/patterns";
export {
  DEFAULT_PAPER_MATERIAL,
  type BuiltEdge,
  type BuiltHinge,
  type BuiltOrigamiMesh,
  type BuiltTri,
  type BuiltVertex,
  type CreaseKind,
  type CreaseSpec,
  type OrigamiMaterialConfig,
  type OrigamiMeshInput,
  type Vec2,
  type Vec3,
} from "./mesh/types";
export {
  chebyshevOmega,
  DEFAULT_SOLVER_CONFIG,
  OrigamiEngine,
  type OrigamiMetrics,
  type SolverConfig,
} from "./simulation";

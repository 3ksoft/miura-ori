import { Sandblaster, type BufferResource, type BufferResourceUse } from "@sandblaster/core";
import { $ } from "@miura/schema";
import {
  BUFFER_LABELS,
  INCLUDE_NAMES,
  ITERATION_BYTES,
  LIMITS,
  SHADER_NAMES,
  UNIFORM_STRIDE,
  type IncludeName,
  type ShaderName,
} from "./layout";

export interface ShaderBundle {
  readonly sources: Record<ShaderName, string>;
  readonly includes: Record<IncludeName, string>;
}

const emptyRecord = <const K extends readonly string[]>(keys: K) =>
  Object.fromEntries(keys.map((key) => [key, ""])) as Record<K[number], string>;

export const emptyShaderBundle = (): ShaderBundle => ({
  sources: emptyRecord(SHADER_NAMES),
  includes: emptyRecord(INCLUDE_NAMES),
});

export function defineOrigami(bundle: ShaderBundle = emptyShaderBundle()) {
  const engine = Sandblaster.create($, { codec: "jit" });
  const { sources, includes } = bundle;

  const verts = engine.buffer(engine.type("Vertex"), {
    label: BUFFER_LABELS.verts,
    count: LIMITS.MAX_VERTS,
    readback: true,
  });
  const edges = engine.buffer(engine.type("Edge"), {
    label: BUFFER_LABELS.edges,
    count: LIMITS.MAX_EDGES,
  });
  const hinges = engine.buffer(engine.type("Hinge"), {
    label: BUFFER_LABELS.hinges,
    count: LIMITS.MAX_HINGES,
    readback: true,
  });
  const tris = engine.buffer(engine.type("Tri"), {
    label: BUFFER_LABELS.tris,
    count: LIMITS.MAX_TRIS,
  });
  const params = engine.buffer(engine.type("Params"), {
    label: BUFFER_LABELS.params,
  });
  const iteration = engine.buffer(engine.type("Iteration"), {
    label: BUFFER_LABELS.iteration,
    size: LIMITS.MAX_ITERATIONS * UNIFORM_STRIDE,
  });
  const jacobiDx = engine.buffer(engine.type("au32"), {
    label: BUFFER_LABELS.jacobiDx,
    count: LIMITS.MAX_VERTS,
  });
  const jacobiDy = engine.buffer(engine.type("au32"), {
    label: BUFFER_LABELS.jacobiDy,
    count: LIMITS.MAX_VERTS,
  });
  const jacobiDz = engine.buffer(engine.type("au32"), {
    label: BUFFER_LABELS.jacobiDz,
    count: LIMITS.MAX_VERTS,
  });
  const jacobiCount = engine.buffer(engine.type("au32"), {
    label: BUFFER_LABELS.jacobiCount,
    count: LIMITS.MAX_VERTS,
  });
  const rigid = engine.buffer(engine.type("RigidMotion"), {
    label: BUFFER_LABELS.rigid,
    readback: true,
  });
  const metrics = engine.buffer(engine.type("Metrics"), {
    label: BUFFER_LABELS.metrics,
    readback: true,
  });

  const read = (resource: BufferResource<any>): BufferResourceUse => ({
    resource,
    buffer: { type: "read-only-storage" },
  });
  const uniform = (resource: BufferResource<any>): BufferResourceUse => ({
    resource,
    buffer: { type: "uniform" },
  });
  const dynamic = (resource: BufferResource<any>, bytes: number) =>
    ({
      resource,
      buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: bytes },
      offset: 0,
      size: bytes,
    }) satisfies BufferResourceUse;

  const gid = engine.type({ gid: "global_invocation_id" });

  const program = (
    name: ShaderName,
    resources: Record<string, unknown>,
    options: { size?: number; includes?: readonly IncludeName[] } = {},
  ) =>
    engine.compute({
      label: name,
      resources: resources as never,
      includes: (options.includes ?? []).map((include) => includes[include]),
      compute: {
        entryPoint: name,
        params: gid as never,
        workgroupSize: options.size ?? 64,
        code: sources[name],
      },
    });

  const programs = {
    integrate: program("integrate", {
      params: uniform(params),
      verts,
      jacobiDx,
      jacobiDy,
      jacobiDz,
      jacobiCount,
    }),
    resetLambdas: program("resetLambdas", {
      params: uniform(params),
      edges,
      hinges,
    }),
    solveDistance: program(
      "solveDistance",
      {
        params: uniform(params),
        verts: read(verts),
        edges,
        jacobiDx,
        jacobiDy,
        jacobiDz,
        jacobiCount,
      },
      { includes: ["math"] },
    ),
    solveBending: program(
      "solveBending",
      {
        params: uniform(params),
        verts: read(verts),
        hinges,
        jacobiDx,
        jacobiDy,
        jacobiDz,
        jacobiCount,
      },
      { includes: ["math"] },
    ),
    solveCollision: program(
      "solveCollision",
      {
        params: uniform(params),
        verts: read(verts),
        tris: read(tris),
        jacobiDx,
        jacobiDy,
        jacobiDz,
        jacobiCount,
      },
      { includes: ["math"] },
    ),
    solveEdgeCollision: program(
      "solveEdgeCollision",
      {
        params: uniform(params),
        verts: read(verts),
        edges: read(edges),
        tris: read(tris),
        jacobiDx,
        jacobiDy,
        jacobiDz,
        jacobiCount,
      },
      { includes: ["math"] },
    ),
    solveFaceCollision: program(
      "solveFaceCollision",
      {
        params: uniform(params),
        verts: read(verts),
        tris: read(tris),
        jacobiDx,
        jacobiDy,
        jacobiDz,
        jacobiCount,
      },
      { includes: ["math"] },
    ),
    applyJacobi: program(
      "applyJacobi",
      {
        params: uniform(params),
        iteration: dynamic(iteration, ITERATION_BYTES),
        verts,
        jacobiDx,
        jacobiDy,
        jacobiDz,
        jacobiCount,
      },
      { includes: ["math"] },
    ),
    updateVelocity: program(
      "updateVelocity",
      {
        params: uniform(params),
        verts,
        hinges,
      },
      { includes: ["math"] },
    ),
    dampHinges: program(
      "dampHinges",
      {
        params: uniform(params),
        verts: read(verts),
        hinges: read(hinges),
        jacobiDx,
        jacobiDy,
        jacobiDz,
      },
      { includes: ["math"] },
    ),
    dampAirDrag: program("dampAirDrag", {
      params: uniform(params),
      verts: read(verts),
      tris: read(tris),
      jacobiDx,
      jacobiDy,
      jacobiDz,
    }),
    dampCollision: program(
      "dampCollision",
      {
        params: uniform(params),
        verts: read(verts),
        tris: read(tris),
        jacobiDx,
        jacobiDy,
        jacobiDz,
      },
      { includes: ["math"] },
    ),
    applyVelocityDamp: program("applyVelocityDamp", {
      params: uniform(params),
      verts,
      jacobiDx,
      jacobiDy,
      jacobiDz,
      jacobiCount,
    }),
    clearRigid: program("clearRigid", { rigid }, { size: 1 }),
    accumCom: program(
      "accumCom",
      {
        params: uniform(params),
        verts: read(verts),
        rigid,
      },
      { includes: ["math"] },
    ),
    accumInertia: program(
      "accumInertia",
      {
        params: uniform(params),
        verts: read(verts),
        rigid,
      },
      { includes: ["math"] },
    ),
    applyAngularDamping: program(
      "applyAngularDamping",
      {
        params: uniform(params),
        verts,
        rigid,
      },
      { includes: ["math"] },
    ),
    clearMetrics: program("clearMetrics", { metrics }, { size: 1 }),
    computeMetrics: program(
      "computeMetrics",
      {
        params: uniform(params),
        verts: read(verts),
        edges: read(edges),
        hinges: read(hinges),
        tris: read(tris),
        metrics,
      },
      { includes: ["math"] },
    ),
  } as const;

  const resources = {
    verts,
    edges,
    hinges,
    tris,
    params,
    iteration,
    jacobiDx,
    jacobiDy,
    jacobiDz,
    jacobiCount,
    rigid,
    metrics,
  } as const;

  return { engine, resources, programs } as const;
}

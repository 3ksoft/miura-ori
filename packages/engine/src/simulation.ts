import type { BufferResource } from "@sandblaster/core";
import { defineOrigamiFromArtifact, type OrigamiDefinition } from "./artifact";
import { LIMITS, UNIFORM_STRIDE } from "./layout";
import type { BuiltHinge, BuiltOrigamiMesh, BuiltVertex, Vec3 } from "./mesh/types";

export interface SolverConfig {
  /** Number of XPBD substeps per frame/call. Default 8. */
  substeps: number;
  /** Number of Jacobi+Chebyshev iterations per substep. Default 10. */
  iterations: number;
  /** Spectral radius rho for Chebyshev acceleration (0 = pure Jacobi, typical 0.85..0.95). Default 0.88. */
  chebyshevRho: number;
  /** Delay iterations before Chebyshev starts (omega = 1 for k <= delay). Default 2. */
  chebyshevDelay: number;
  /** Jacobi relaxation gamma (typical 0.8..1.25). Default 1.2. */
  jacobiRelaxation: number;
  /** Runtime multiplier on constraint compliance (0 = infinitely stiff, 1 = paper default, >1 = softer). */
  complianceScale: number;
  /** Optional override for edge distance (stretch) compliance multiplier; falls back to complianceScale. */
  stretchComplianceScale?: number;
  /** Optional override for flat panel hinge compliance multiplier; falls back to complianceScale. */
  flatComplianceScale?: number;
  /** Optional override for active crease (M/V) hinge compliance multiplier; falls back to complianceScale. */
  creaseComplianceScale?: number;
  /** Runtime multiplier on dimensionless damping ratio zeta (0 = bouncy spring, 1 = critically damped, >1 = overdamped). */
  dampingScale: number;
  /** Gravity vector. Default [0, 0, 0]. */
  gravity: Vec3;
  /** Gentle global linear velocity drag (1/s). Default 1.0. */
  globalDrag: number;
  /** Rigid-body angular velocity drag (1/s) — damps global spin without fighting internal folds. Default 10.0. */
  angularDrag: number;
  /** Max rigid-body angular acceleration (rad/s^2); < 0 disables limit, 0 freezes angular accel. Default 2.0. */
  maxAngularAccel: number;
  /** Max foldProgress slew rate (1/s) to prevent instantaneous slider jumps from tangling staged folds; <= 0 disables. Default 1.8. */
  maxFoldRate: number;
  /** Max live hinge targetAngle slew rate (rad/s) for smooth Fold Angle / Flip M<->V transitions; <= 0 disables. Default ~150 deg/s. */
  maxAngleRate: number;
  /** Enable GPU Vertex-Triangle self-collision. Default false (enable with collisionThickness > 0). */
  selfCollision: boolean;
  /** Contact thickness between folded paper layers in world units. Default 0.004. */
  collisionThickness: number;
  /** Rest-pose UV exclusion radius (skips neighboring bevel triangles). Default 0.02. */
  collisionExclusionUv: number;
  /** Paper-on-paper contact tangential friction [0, 1]. Default 0.35. */
  collisionFriction: number;
  /** Table floor enabled. Default false. */
  floorEnabled: boolean;
  /** Table floor Y plane. Default -0.35. */
  floorY: number;
  /** Tangential velocity damping on floor contact [0, 1]. Default 0.3. */
  floorFriction: number;
}

export const DEFAULT_SOLVER_CONFIG: SolverConfig = {
  substeps: 8,
  iterations: 14,
  chebyshevRho: 0.72,
  chebyshevDelay: 3,
  jacobiRelaxation: 1.2,
  complianceScale: 1.0,
  dampingScale: 1.0,
  gravity: [0, 0, 0],
  globalDrag: 1.0,
  angularDrag: 10.0,
  maxAngularAccel: 2.0,
  maxFoldRate: 1.8,
  maxAngleRate: (150 * Math.PI) / 180,
  selfCollision: false,
  collisionThickness: 0.004,
  collisionExclusionUv: 0.02,
  collisionFriction: 0.35,
  floorEnabled: false,
  floorY: -0.35,
  floorFriction: 0.3,
};

export interface OrigamiMetrics {
  maxEdgeStrain: number;
  meanEdgeStrain: number;
  maxCreaseErrorRad: number;
  meanCreaseErrorRad: number;
  maxCreaseErrorDeg: number;
  meanCreaseErrorDeg: number;
  maxFlatErrorRad: number;
  meanFlatErrorRad: number;
  maxFlatErrorDeg: number;
  meanFlatErrorDeg: number;
  creaseCount: number;
  flatCount: number;
  totalArea: number;
  restTotalArea: number;
  areaRatio: number;
  angularSpeed: number;
  omega: Vec3;
  brokenCount: number;
  nanCount: number;
}

const METRIC_SCALE = 1_000_000;
const RAD2DEG = 180 / Math.PI;
// Byte offsets inside Hinge struct (all 20 fields are 4-byte u32/f32 in packages/schema/src/schema.ts):
const HINGE_TARGET_ANGLE_OFFSET = 20;
const HINGE_SCHEDULE_OFFSET = 24; // 8 f32s: tStart..breakAngle (leaves lambda/limitLambda/prevAngle untouched!)
const HINGE_KIND_OFFSET = 68;

export function chebyshevOmega(k: number, rho: number, delay: number): number {
  if (rho <= 0 || k <= delay) return 1.0;
  let omega = 1.0;
  for (let j = delay + 1; j <= k; j++) {
    if (j === delay + 1) {
      omega = 2.0 / (2.0 - rho * rho);
    } else {
      omega = 4.0 / (4.0 - rho * rho * omega);
    }
  }
  return omega;
}

export class OrigamiEngine {
  readonly def: OrigamiDefinition;
  private device!: GPUDevice;
  private mesh: BuiltOrigamiMesh | null = null;
  private pinnedCount = 0;
  private config: SolverConfig = { ...DEFAULT_SOLVER_CONFIG };
  private _foldProgress = 0;
  private _stepCount = 0;
  private _chebyshevDirty = true;
  private currentHingeAngles: number[] = [];
  private goalHingeAngles: number[] = [];
  private readonly singleF32 = new Float32Array(1);
  private readonly singleU32 = new Uint32Array(1);
  private readonly hingeScheduleF32 = new Float32Array(8);

  constructor(config?: Partial<SolverConfig>) {
    this.def = defineOrigamiFromArtifact();
    if (config) {
      this.config = { ...this.config, ...config };
    }
  }

  get gpuDevice(): GPUDevice {
    return this.device;
  }

  get currentMesh(): BuiltOrigamiMesh | null {
    return this.mesh;
  }

  get foldProgress(): number {
    return this._foldProgress;
  }

  get stepCount(): number {
    return this._stepCount;
  }

  get solverConfig(): Readonly<SolverConfig> {
    return this.config;
  }

  get counts() {
    return {
      vertCount: this.mesh?.verts.length ?? 0,
      edgeCount: this.mesh?.edges.length ?? 0,
      hingeCount: this.mesh?.hinges.length ?? 0,
      triCount: this.mesh?.tris.length ?? 0,
    };
  }

  get buffers() {
    return this.def.resources;
  }

  async init(device?: GPUDevice): Promise<void> {
    if (device) {
      this.device = device;
      await this.def.engine.compile({ device });
    } else {
      await this.def.engine.compile();
      this.device = this.def.engine.device;
    }
    this.uploadIterationTable();
  }

  updateConfig(patch: Partial<SolverConfig>): void {
    const chebChanged =
      (patch.chebyshevRho !== undefined && patch.chebyshevRho !== this.config.chebyshevRho) ||
      (patch.chebyshevDelay !== undefined && patch.chebyshevDelay !== this.config.chebyshevDelay) ||
      (patch.jacobiRelaxation !== undefined && patch.jacobiRelaxation !== this.config.jacobiRelaxation);
    this.config = { ...this.config, ...patch };
    if (chebChanged && this.device) {
      this.uploadIterationTable();
    }
  }

  private uploadIterationTable(): void {
    const res = this.def.resources.iteration;
    // Slot 0: pure Jacobi without updating iterPos (used for Bending pass).
    // Slots 1..MAX_ITERATIONS-2: Chebyshev iteration k = slot - 1 (used for Distance pass).
    // Slot MAX_ITERATIONS-1: collision Jacobi pass with adaptive averaging (pad0 = 1).
    const totalBytes = LIMITS.MAX_ITERATIONS * UNIFORM_STRIDE;
    const buf = new ArrayBuffer(totalBytes);
    const view = new DataView(buf);
    res.encodeInto({ omega: 1.0, gamma: 1.0, useChebyshev: 0, pad0: 0 }, view, 0);
    for (let k = 0; k < LIMITS.MAX_ITERATIONS - 2; k++) {
      const omega = chebyshevOmega(k, this.config.chebyshevRho, this.config.chebyshevDelay);
      res.encodeInto(
        {
          omega,
          gamma: 1.0,
          useChebyshev: 1,
          pad0: 0,
        },
        view,
        (k + 1) * UNIFORM_STRIDE,
      );
    }
    res.encodeInto(
      { omega: 1.0, gamma: 1.0, useChebyshev: 0, pad0: 1 },
      view,
      (LIMITS.MAX_ITERATIONS - 1) * UNIFORM_STRIDE,
    );
    this.device.queue.writeBuffer(res.gpu, 0, buf);
    this._chebyshevDirty = false;
  }

  private writeArray<T>(res: BufferResource<any>, items: readonly T[]): void {
    if (items.length === 0) return;
    const stride = res.compiledInfo.physicalStride;
    const buf = new ArrayBuffer(items.length * stride);
    const view = new DataView(buf);
    for (let i = 0; i < items.length; i++) {
      res.encodeInto(items[i], view, i * stride);
    }
    this.device.queue.writeBuffer(res.gpu, 0, buf);
  }

  loadMesh(mesh: BuiltOrigamiMesh): void {
    this.mesh = mesh;
    this.pinnedCount = mesh.verts.reduce((n, v) => n + ((v.flags & 1) !== 0 || v.invMass <= 0 ? 1 : 0), 0);
    this._foldProgress = 0;
    this._stepCount = 0;
    this.currentHingeAngles = mesh.hinges.map((h) => h.targetAngle);
    this.goalHingeAngles = [...this.currentHingeAngles];
    this.writeArray(this.def.resources.verts, mesh.verts);
    this.writeArray(this.def.resources.edges, mesh.edges);
    this.writeArray(this.def.resources.hinges, mesh.hinges);
    this.writeArray(this.def.resources.tris, mesh.tris);
    this.resetRigidState();
    this.writeParams(1 / 60 / this.config.substeps, 0, 0);
  }

  /**
   * Smoothly live-update hinge targets/schedules and edge M/V kinds on GPU without resetting
   * vertex positions, velocities, or `prevAngle`! Target angles ease smoothly toward the new
   * goals inside `step()` bounded by `config.maxAngleRate`.
   * Returns false if topology changed and a full `loadMesh()` is required.
   */
  updateMeshTargets(nextMesh: BuiltOrigamiMesh): boolean {
    if (!this.mesh) return false;
    if (
      nextMesh.verts.length !== this.mesh.verts.length ||
      nextMesh.edges.length !== this.mesh.edges.length ||
      nextMesh.hinges.length !== this.mesh.hinges.length ||
      nextMesh.tris.length !== this.mesh.tris.length
    ) {
      return false;
    }
    for (let i = 0; i < nextMesh.hinges.length; i++) {
      const a = this.mesh.hinges[i]!;
      const b = nextMesh.hinges[i]!;
      if (a.e0 !== b.e0 || a.e1 !== b.e1 || a.oppA !== b.oppA || a.oppB !== b.oppB) {
        return false;
      }
    }
    for (let i = 0; i < nextMesh.edges.length; i++) {
      const a = this.mesh.edges[i]!;
      const b = nextMesh.edges[i]!;
      if (a.a !== b.a || a.b !== b.b) {
        return false;
      }
    }

    const hingeRes = this.def.resources.hinges;
    const stride = hingeRes.compiledInfo.physicalStride;
    const immediate = this.config.maxAngleRate <= 0;

    for (let i = 0; i < nextMesh.hinges.length; i++) {
      const nh = nextMesh.hinges[i]!;
      this.goalHingeAngles[i] = nh.targetAngle;
      if (immediate) {
        this.currentHingeAngles[i] = nh.targetAngle;
        this.singleF32[0] = nh.targetAngle;
        this.device.queue.writeBuffer(hingeRes.gpu, i * stride + HINGE_TARGET_ANGLE_OFFSET, this.singleF32);
      }
      // Update schedule & bounds [tStart..breakAngle] and kind without disturbing GPU prevAngle/lambda!
      this.hingeScheduleF32[0] = nh.tStart;
      this.hingeScheduleF32[1] = nh.tEnd;
      this.hingeScheduleF32[2] = nh.minAngle;
      this.hingeScheduleF32[3] = nh.maxAngle;
      this.hingeScheduleF32[4] = nh.compliance;
      this.hingeScheduleF32[5] = nh.damping;
      this.hingeScheduleF32[6] = nh.maxTorque;
      this.hingeScheduleF32[7] = nh.breakAngle;
      this.device.queue.writeBuffer(hingeRes.gpu, i * stride + HINGE_SCHEDULE_OFFSET, this.hingeScheduleF32);
      this.singleU32[0] = nh.kind;
      this.device.queue.writeBuffer(hingeRes.gpu, i * stride + HINGE_KIND_OFFSET, this.singleU32);
    }

    // Update edge kinds so renderer M/V colors reflect changes immediately.
    this.writeArray(this.def.resources.edges, nextMesh.edges);
    this.mesh = {
      ...this.mesh,
      edges: nextMesh.edges,
      hinges: nextMesh.hinges,
    };
    return true;
  }

  private advanceSmoothedAngles(subDt: number): void {
    const count = this.goalHingeAngles.length;
    if (count === 0 || subDt <= 0) return;
    const maxRate = this.config.maxAngleRate;
    const hingeRes = this.def.resources.hinges;
    const stride = hingeRes.compiledInfo.physicalStride;
    for (let i = 0; i < count; i++) {
      const curr = this.currentHingeAngles[i]!;
      const goal = this.goalHingeAngles[i]!;
      const diff = goal - curr;
      if (Math.abs(diff) < 1e-5) continue;
      let next: number;
      if (maxRate <= 0) {
        next = goal;
      } else {
        // Slew-rate limited exponential ease-out: never exceeds maxAngleRate, gently settles at the target.
        const rate = Math.min(maxRate, Math.abs(diff) * 7.5 + 0.18);
        const maxDelta = rate * subDt;
        next = Math.abs(diff) <= maxDelta ? goal : curr + Math.sign(diff) * maxDelta;
      }
      this.currentHingeAngles[i] = next;
      this.singleF32[0] = next;
      this.device.queue.writeBuffer(hingeRes.gpu, i * stride + HINGE_TARGET_ANGLE_OFFSET, this.singleF32);
    }
  }

  private resetRigidState(): void {
    this.def.resources.rigid.write({
      massSum: 0,
      mx: 0,
      my: 0,
      mz: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      lx: 0,
      ly: 0,
      lz: 0,
      ixx: 0,
      iyy: 0,
      izz: 0,
      ixy: 0,
      ixz: 0,
      iyz: 0,
      prevOmegaX: 0,
      prevOmegaY: 0,
      prevOmegaZ: 0,
      omegaX: 0,
      omegaY: 0,
      omegaZ: 0,
      omegaMag: 0,
      pad0: 0,
    });
  }

  reset(): void {
    if (!this.mesh) return;
    this.loadMesh(this.mesh);
  }

  private writeParams(subDt: number, prevProgress: number, nextProgress: number): void {
    const c = this.counts;
    // When 3+ vertices are pinned (e.g. a base triangle), global rigid orientation is already fixed,
    // so disabling rigid spin damping avoids braking the flapping wings of the fold.
    const freeToSpin = this.pinnedCount < 3;
    this.def.resources.params.write({
      gravity: this.config.gravity,
      dt: subDt,
      foldProgress: nextProgress,
      prevFoldProgress: prevProgress,
      globalDrag: this.config.globalDrag,
      floorY: this.config.floorY,
      floorEnabled: this.config.floorEnabled ? 1 : 0,
      floorFriction: this.config.floorFriction,
      jacobiRelaxation: this.config.jacobiRelaxation,
      complianceScale: this.config.stretchComplianceScale ?? this.config.complianceScale,
      dampingScale: this.config.dampingScale,
      vertCount: c.vertCount,
      edgeCount: c.edgeCount,
      hingeCount: c.hingeCount,
      triCount: c.triCount,
      angularDrag: freeToSpin ? this.config.angularDrag : 0,
      maxAngularAccel: freeToSpin ? this.config.maxAngularAccel : -1,
      collisionThickness: this.config.selfCollision ? this.config.collisionThickness : 0,
      collisionExclusionUv: this.config.collisionExclusionUv,
      collisionFriction: this.config.collisionFriction,
      flatComplianceScale: this.config.flatComplianceScale ?? this.config.complianceScale,
      creaseComplianceScale: this.config.creaseComplianceScale ?? this.config.complianceScale,
    });
  }

  /**
   * Advance the simulation by `dt` seconds while moving `foldProgress` linearly
   * toward `targetFoldProgress` across `config.substeps` XPBD substeps.
   */
  step(dt: number, targetFoldProgress = this._foldProgress): void {
    if (!this.mesh) return;
    if (this._chebyshevDirty) this.uploadIterationTable();

    const { vertCount, edgeCount, hingeCount } = this.counts;
    if (vertCount === 0) return;

    const substeps = Math.max(1, this.config.substeps);
    const iterations = Math.max(1, Math.min(LIMITS.MAX_ITERATIONS - 2, this.config.iterations));
    const subDt = dt / substeps;
    const startP = this._foldProgress;
    const clampedTarget = Math.max(0, Math.min(1, targetFoldProgress));
    let endP = clampedTarget;
    if (this.config.maxFoldRate > 0 && dt > 0) {
      const maxDelta = this.config.maxFoldRate * dt;
      const diff = clampedTarget - startP;
      if (Math.abs(diff) > maxDelta) {
        endP = startP + Math.sign(diff) * maxDelta;
      }
    }
    const { engine, programs } = this.def;
    const maxConstraintItems = Math.max(edgeCount, hingeCount);
    const maxVelItems = Math.max(vertCount, hingeCount);
    const runCollision =
      this.config.selfCollision && this.config.collisionThickness > 0 && this.counts.triCount > 0;

    for (let s = 0; s < substeps; s++) {
      const p0 = startP + ((endP - startP) * s) / substeps;
      const p1 = startP + ((endP - startP) * (s + 1)) / substeps;
      this.advanceSmoothedAngles(subDt);
      this.writeParams(subDt, p0, p1);

      engine.computePass((pass) => {
        pass.run(programs.integrate, { items: vertCount });
        if (maxConstraintItems > 0) {
          pass.run(programs.resetLambdas, { items: maxConstraintItems });
        }
        for (let k = 0; k < iterations; k++) {
          if (hingeCount > 0) {
            pass.run(programs.solveBending, { items: hingeCount });
            pass.run(
              programs.applyJacobi,
              { items: vertCount },
              { dynamicOffsets: { iteration: 0 } },
            );
          }
          if (edgeCount > 0) {
            pass.run(programs.solveDistance, { items: edgeCount });
            pass.run(
              programs.applyJacobi,
              { items: vertCount },
              { dynamicOffsets: { iteration: (k + 1) * UNIFORM_STRIDE } },
            );
          }
          if (runCollision) {
            pass.run(programs.solveCollision, { items: vertCount });
            pass.run(
              programs.applyJacobi,
              { items: vertCount },
              { dynamicOffsets: { iteration: 0 } },
            );
            if (edgeCount > 0) {
              pass.run(programs.solveEdgeCollision, { items: edgeCount });
              pass.run(
                programs.applyJacobi,
                { items: vertCount },
                { dynamicOffsets: { iteration: 0 } },
              );
            }
            if (this.counts.triCount > 0) {
              pass.run(programs.solveFaceCollision, { items: this.counts.triCount });
              pass.run(
                programs.applyJacobi,
                { items: vertCount },
                { dynamicOffsets: { iteration: 0 } },
              );
            }
          }
        }
        pass.run(programs.updateVelocity, { items: maxVelItems });
        if (this.config.dampingScale > 0 || runCollision) {
          if (this.config.dampingScale > 0) {
            if (hingeCount > 0) {
              pass.run(programs.dampHinges, { items: hingeCount });
            }
            if (this.counts.triCount > 0) {
              pass.run(programs.dampAirDrag, { items: this.counts.triCount });
            }
          }
          if (runCollision) {
            pass.run(programs.dampCollision, { items: vertCount });
          }
          pass.run(programs.applyVelocityDamp, { items: vertCount });
        }
        pass.run(programs.clearRigid, { workgroups: [1] });
        pass.run(programs.accumCom, { items: vertCount });
        pass.run(programs.accumInertia, { items: vertCount });
        pass.run(programs.applyAngularDamping, { items: vertCount });
        // Split-Impulse final non-penetration projection AFTER updateVelocity:
        // guarantees non-penetrating positions before next substep's prevPos without injecting
        // artificial elastic bounce velocity (v = dx / dt) that causes Nyquist tunneling!
        // Run solveDistance BEFORE collision inside passes 1..2 so collision always gets the last word.
        if (runCollision) {
          for (let c = 0; c < 3; c++) {
            if (edgeCount > 0) {
              pass.run(programs.solveDistance, { items: edgeCount });
              pass.run(
                programs.applyJacobi,
                { items: vertCount },
                { dynamicOffsets: { iteration: 0 } },
              );
            }
            pass.run(programs.solveCollision, { items: vertCount });
            pass.run(
              programs.applyJacobi,
              { items: vertCount },
              { dynamicOffsets: { iteration: 0 } },
            );
            if (edgeCount > 0) {
              pass.run(programs.solveEdgeCollision, { items: edgeCount });
              pass.run(
                programs.applyJacobi,
                { items: vertCount },
                { dynamicOffsets: { iteration: 0 } },
              );
            }
            if (this.counts.triCount > 0) {
              pass.run(programs.solveFaceCollision, { items: this.counts.triCount });
              pass.run(
                programs.applyJacobi,
                { items: vertCount },
                { dynamicOffsets: { iteration: 0 } },
              );
            }
          }
        }
      });
    }

    this._foldProgress = endP;
    this._stepCount += 1;
  }

  async measureMetrics(): Promise<OrigamiMetrics> {
    if (!this.mesh) {
      return {
        maxEdgeStrain: 0,
        meanEdgeStrain: 0,
        maxCreaseErrorRad: 0,
        meanCreaseErrorRad: 0,
        maxCreaseErrorDeg: 0,
        meanCreaseErrorDeg: 0,
        maxFlatErrorRad: 0,
        meanFlatErrorRad: 0,
        maxFlatErrorDeg: 0,
        meanFlatErrorDeg: 0,
        creaseCount: 0,
        flatCount: 0,
        totalArea: 0,
        restTotalArea: 0,
        areaRatio: 1,
        angularSpeed: 0,
        omega: [0, 0, 0],
        brokenCount: 0,
        nanCount: 0,
      };
    }

    const { vertCount, edgeCount, hingeCount, triCount } = this.counts;
    const maxItems = Math.max(vertCount, edgeCount, hingeCount, triCount);
    const { engine, programs, resources } = this.def;

    engine.computePass((pass) => {
      pass.run(programs.clearMetrics, { workgroups: [1] });
      if (maxItems > 0) {
        pass.run(programs.computeMetrics, { items: maxItems });
      }
    });

    const [raw, rigidRaw] = (await Promise.all([
      resources.metrics.readback({ dropIfBusy: false }),
      resources.rigid.readback({ dropIfBusy: false }),
    ])) as [
      {
        maxEdgeStrain: number;
        sumEdgeStrain: number;
        maxCreaseError: number;
        sumCreaseError: number;
        maxFlatError: number;
        sumFlatError: number;
        creaseCount: number;
        flatCount: number;
        totalArea: number;
        restTotalArea: number;
        brokenCount: number;
        nanCount: number;
      },
      {
        omegaX: number;
        omegaY: number;
        omegaZ: number;
        omegaMag: number;
      },
    ];

    const maxEdgeStrain = raw.maxEdgeStrain / METRIC_SCALE;
    const meanEdgeStrain = edgeCount > 0 ? raw.sumEdgeStrain / METRIC_SCALE / edgeCount : 0;
    const maxCreaseErrorRad = raw.maxCreaseError / METRIC_SCALE;
    const meanCreaseErrorRad = raw.creaseCount > 0 ? raw.sumCreaseError / METRIC_SCALE / raw.creaseCount : 0;
    const maxFlatErrorRad = raw.maxFlatError / METRIC_SCALE;
    const meanFlatErrorRad = raw.flatCount > 0 ? raw.sumFlatError / METRIC_SCALE / raw.flatCount : 0;
    const totalArea = raw.totalArea / METRIC_SCALE;
    const restTotalArea = raw.restTotalArea / METRIC_SCALE;

    return {
      maxEdgeStrain,
      meanEdgeStrain,
      maxCreaseErrorRad,
      meanCreaseErrorRad,
      maxCreaseErrorDeg: maxCreaseErrorRad * RAD2DEG,
      meanCreaseErrorDeg: meanCreaseErrorRad * RAD2DEG,
      maxFlatErrorRad,
      meanFlatErrorRad,
      maxFlatErrorDeg: maxFlatErrorRad * RAD2DEG,
      meanFlatErrorDeg: meanFlatErrorRad * RAD2DEG,
      creaseCount: raw.creaseCount,
      flatCount: raw.flatCount,
      totalArea,
      restTotalArea,
      areaRatio: restTotalArea > 0 ? totalArea / restTotalArea : 1,
      angularSpeed: rigidRaw?.omegaMag ?? 0,
      omega: rigidRaw ? [rigidRaw.omegaX, rigidRaw.omegaY, rigidRaw.omegaZ] : [0, 0, 0],
      brokenCount: raw.brokenCount,
      nanCount: raw.nanCount,
    };
  }

  async readVertices(): Promise<BuiltVertex[]> {
    const count = this.counts.vertCount;
    if (count === 0) return [];
    const data = await this.def.resources.verts.readback({ index: 0, count, dropIfBusy: false });
    return (Array.isArray(data) ? data : data ? [data] : []) as BuiltVertex[];
  }

  async readHinges(): Promise<BuiltHinge[]> {
    const count = this.counts.hingeCount;
    if (count === 0) return [];
    const data = await this.def.resources.hinges.readback({ index: 0, count, dropIfBusy: false });
    return (Array.isArray(data) ? data : data ? [data] : []) as BuiltHinge[];
  }

  destroy(): void {
    this.def.engine.destroy();
  }
}

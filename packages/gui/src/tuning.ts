// Central physics & engine tuning parameters for miura-ori (edited live via F2 TuningPanel).
// Comments directly above sections and keys are parsed automatically as hover tooltips!
import { applyStoredTuning } from "./tuningStore";

const DEFAULTS = {
  // XPBD solver schedule & iteration counts.
  solver: {
    // XPBD substeps per 60 Hz frame (more = finer dt, higher GPU cost).
    substeps: 8,
    // Jacobi + Chebyshev constraint iterations per substep.
    iterations: 14,
    // Jacobi relaxation multiplier gamma (typical 0.8..1.25).
    jacobiRelaxation: 1.2,
    // Chebyshev spectral radius rho (0 = pure Jacobi, 0.85..0.95 = accelerated).
    chebyshevRho: 0.88,
    // Delay iterations before Chebyshev acceleration starts.
    chebyshevDelay: 2,
    // Maximum foldProgress slew rate per second (prevents violent jumps tangling folds).
    maxFoldRate: 0.5,
    // Maximum live Fold Angle / M<->V flip speed in deg/s (smooths abrupt step angle edits).
    maxAngleRateDeg: 140,
  },
  // Paper stiffness, bevel width, damping and rigid-spin control.
  paper: {
    // Bevel width |._._.| for beveled demo presets (in meters, 0.0005 = 0.5 per-mille).
    bevelWidth: 0.0005,
    // Edge stretch compliance multiplier (0 = inextensible paper, >1 = stretchy).
    stretchCompliance: 12.0,
    // Flat panel bending compliance multiplier (0 = stiff sheet, >1 = soft cloth).
    flatCompliance: 12.0,
    // Active crease (M/V) hinge compliance multiplier (0 = crisp fold, >1 = springy).
    creaseCompliance: 16.0,
    // Dimensionless hinge + air damping ratio zeta (higher = calmer, less overshoot).
    damping: 30.0,
    // Rigid-body angular velocity drag (1/s) in Free mode (0 = off).
    angularDrag: 0.0,
    // Max rigid-body angular acceleration in rad/s^2 (500 = unlimited / off).
    maxAngularAccel: 500,
  },
  // GPU self-collision (VT + EE + FT + ET) and tabletop contact.
  collision: {
    // Master toggle for GPU self-collision (VT + EE + FT + ET).
    enabled: true,
    // Paper layer thickness h in meters (0 = auto per preset: 0.004 custom, 1.55*bevel).
    thicknessOverride: 0.02,
    // Rest-UV exclusion radius (0 = auto per preset).
    exclusionUvOverride: 0.0,
    // Paper-on-paper tangential friction coefficient [0..1].
    friction: 0.35,
  },
  // Gravity and tabletop floor behavior.
  world: {
    // Downward gravity in m/s^2 when Table support is enabled (0 in Free/Pin unless changed).
    tableGravity: 0.0,
    // Downward gravity in m/s^2 when Free/Pin support is enabled.
    freeGravity: 0.0,
    // Height of the tabletop collision plane in meters.
    floorY: -0.002,
    // Tangential friction on the tabletop [0..1].
    floorFriction: 0.65,
  },
  // Debug visualization overlays and GPU telemetry.
  debug: {
    // Render triangle wireframe overlay on the paper.
    showWireframe: false,
    // Show compact live GPU solver telemetry HUD (crease err, strain, area, spin).
    showMetrics: false,
  },
};

export type Tuning = typeof DEFAULTS;
export const TUNING_DEFAULTS: Tuning = structuredClone(DEFAULTS);
export const TUNING: Tuning = structuredClone(DEFAULTS);

applyStoredTuning(TUNING as unknown as Record<string, unknown>, TUNING_DEFAULTS as unknown as Record<string, unknown>);
(window as unknown as Record<string, unknown>).tuning = TUNING;

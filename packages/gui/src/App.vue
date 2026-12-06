<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import {
  angleBisectorCrease,
  buildCustomOrigamiMesh,
  CUSTOM_BLUEPRINTS,
  createMiuraOriMesh,
  createQuadrupleFoldMesh,
  createSingleFoldMesh,
  createStagedCrossFoldMesh,
  createTripleFoldMesh,
  expandAllCreases,
  expandCreaseWithSymmetry,
  extractSnapPoints,
  foldPointToPointCrease,
  OrigamiEngine,
  sliceFoldedMesh3D,
  type BuiltOrigamiMesh,
  type DrawnCrease,
  type OrigamiMetrics,
  type SymmetryMode,
  type Vec2,
} from "@miura/engine";
import { OrbitCamera } from "./camera";
import CreaseOverlay, { type OverlayArrow, type OverlayLine, type OverlayPoint } from "./CreaseOverlay.vue";
import StepsPanel, { type StepSummary } from "./components/StepsPanel.vue";
import ToolDock, { type DrawTool } from "./components/ToolDock.vue";
import TopBar, { type PresetOption } from "./components/TopBar.vue";
import { OrigamiRenderer } from "./renderer";
import { TUNING } from "./tuning";
import { TuningPanel } from "./tuningPanel";

type SupportMode = "free" | "table" | "pin" | "table-pin";

interface DemoPreset {
  id: string;
  label: string;
  hasBevel: boolean;
  build: (bevelWidth: number, pinBase: boolean) => BuiltOrigamiMesh;
}

const DEMO_PRESETS: readonly DemoPreset[] = [
  {
    id: "miura-4x4-sharp",
    label: "Miura-ori 4×4 (sharp)",
    hasBevel: false,
    build: (_, pin) => createMiuraOriMesh({ cols: 4, rows: 4, gammaDeg: 75, closure: 0.72, bevelFrac: 0, pinCenter: pin }),
  },
  {
    id: "miura-4x4-bevel",
    label: "Miura-ori 4×4 (|._._.| bevel)",
    hasBevel: true,
    build: (w, pin) => createMiuraOriMesh({ cols: 4, rows: 4, gammaDeg: 75, closure: 0.62, bevelFrac: Math.min(0.08, w * 3.0), pinCenter: pin }),
  },
  {
    id: "miura-6x6-sharp",
    label: "Miura-ori 6×6 (sharp)",
    hasBevel: false,
    build: (_, pin) => createMiuraOriMesh({ cols: 6, rows: 6, gammaDeg: 75, closure: 0.72, bevelFrac: 0, pinCenter: pin }),
  },
  {
    id: "single-sharp",
    label: "Single Fold (+175° sharp)",
    hasBevel: false,
    build: (_, pin) => createSingleFoldMesh({ foldAngle: (175 * Math.PI) / 180, bevelWidth: 0, segsAlongCrease: 8, pinBase: pin }),
  },
  {
    id: "single-bevel",
    label: "Single Fold (+180° bevel)",
    hasBevel: true,
    build: (w, pin) => createSingleFoldMesh({ foldAngle: Math.PI, bevelWidth: w, segsAlongCrease: 8, panelSubdivs: 1, pinBase: pin }),
  },
  {
    id: "staged-sharp",
    label: "Staged Cross Fold (4 layers)",
    hasBevel: false,
    build: (_, pin) => createStagedCrossFoldMesh({ bevelWidth: 0, segs: 2, pinBase: pin }),
  },
  {
    id: "staged-bevel",
    label: "Staged Cross Fold (4 layers, bevel)",
    hasBevel: true,
    build: (w, pin) => createStagedCrossFoldMesh({ bevelWidth: w, segs: 2, pinBase: pin }),
  },
  {
    id: "triple-sharp",
    label: "Triple Fold (8 layers, sharp)",
    hasBevel: false,
    build: (_, pin) => createTripleFoldMesh({ bevelWidth: 0, pinBase: pin }),
  },
  {
    id: "triple-bevel",
    label: "Triple Fold (8 layers, bevel)",
    hasBevel: true,
    build: (w, pin) => createTripleFoldMesh({ bevelWidth: w, pinBase: pin }),
  },
  {
    id: "quadruple-sharp",
    label: "Quadruple Fold (16 layers, sharp)",
    hasBevel: false,
    build: (_, pin) => createQuadrupleFoldMesh({ bevelWidth: 0, pinBase: pin }),
  },
  {
    id: "quadruple-bevel",
    label: "Quadruple Fold (16 layers, bevel)",
    hasBevel: true,
    build: (w, pin) => createQuadrupleFoldMesh({ bevelWidth: w, pinBase: pin }),
  },
];

const SOURCE_OPTIONS: readonly PresetOption[] = [
  { id: "studio:blank", label: "Studio — Blank Sheet", group: "studio" },
  { id: "studio:airplane", label: "Blueprint — Paper Airplane", group: "studio" },
  { id: "studio:cup", label: "Blueprint — Paper Cup", group: "studio" },
  { id: "studio:crane", label: "Blueprint — Crane (experimental)", group: "studio" },
  { id: "studio:waterbomb", label: "Blueprint — Waterbomb Base", group: "studio" },
  { id: "studio:masu", label: "Blueprint — Masu Box", group: "studio" },
  ...DEMO_PRESETS.map((p) => ({ id: `demo:${p.id}`, label: p.label, group: "demo" as const })),
];

const drawnCreases = ref<DrawnCrease[]>([]);
let nextCreaseId = 1;
let nextGroupId = 1;
let currentBuiltMesh: BuiltOrigamiMesh | null = null;

const canvasRef = ref<HTMLCanvasElement | null>(null);
const errorMsg = ref<string | null>(null);
const toastText = ref("");
const toastVisible = ref(false);
let toastTimer = 0;

function showToast(msg: string): void {
  toastText.value = msg;
  toastVisible.value = true;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastVisible.value = false;
  }, 2100);
}

const state = reactive({
  selectedSource: "studio:blank",
  presetId: "custom-draw",
  isPaused: false,
  autoFold: false,
  foldTarget: 0,
  foldActual: 0,
  foldSpeed: 0.32,
  supportMode: "table" as SupportMode,
  showCreases: true,
  showWireframe: TUNING.debug.showWireframe,
  showMetrics: TUNING.debug.showMetrics,
  theme: 0 as 0 | 1 | 2,
  vertCount: 0,
  triCount: 0,
  hingeCount: 0,
  metrics: null as OrigamiMetrics | null,
  // Studio drafting state
  drawTool: "axis" as DrawTool,
  drawKind: "valley" as "valley" | "mountain",
  drawFullLine: true,
  drawAngleDeg: 170,
  drawSymmetry: "mirrorX" as SymmetryMode,
  drawStep: 1,
  drawAutoNextStep: true,
  autoFoldOnDraw: true,
  playbackStep: 0,
  selectedCreaseId: null as number | null,
});

const isCustom = computed(() => state.presetId === "custom-draw");

const stepSummaries = computed<StepSummary[]>(() => {
  const map = new Map<number, DrawnCrease[]>();
  for (const c of drawnCreases.value) {
    const arr = map.get(c.step);
    if (arr) arr.push(c);
    else map.set(c.step, [c]);
  }
  const ordered = [...map.entries()].sort((a, b) => a[0] - b[0]);
  return ordered.map(([stepNumber, creases], idx) => {
    const kinds = new Set(creases.map((c) => c.kind));
    const kind = kinds.size === 1 ? creases[0]!.kind : "mixed";
    const angles = new Set(creases.map((c) => c.angleDeg));
    const angleDeg = Math.round(creases.reduce((s, c) => s + c.angleDeg, 0) / creases.length);
    const syms = new Set(creases.map((c) => c.symmetry));
    const symmetry = syms.size === 1 ? creases[0]!.symmetry : "mixed";
    const canEditSymmetry = creases.length === 1;
    return {
      stepNumber,
      rankIndex: idx + 1,
      creases,
      kind,
      angleDeg,
      mixedAngles: angles.size > 1,
      symmetry,
      canEditSymmetry,
    };
  });
});

const activeStepNumber = computed<number | null>(() => {
  if (state.playbackStep <= 0) return null;
  return stepSummaries.value[state.playbackStep - 1]?.stepNumber ?? null;
});

const overlay = reactive({
  width: 0,
  height: 0,
  visible: false,
  symmetryGuides: [] as { x1: number; y1: number; x2: number; y2: number }[],
  committedLines: [] as OverlayLine[],
  previewLines: [] as OverlayLine[],
  foldArrow: null as OverlayArrow | null,
  snapPoints: [] as OverlayPoint[],
  cursorPoint: null as OverlayPoint | null,
  selectedEdgeLine: null as { x1: number; y1: number; x2: number; y2: number } | null,
});

interface PickEdge {
  a: Vec2;
  b: Vec2;
  sourceId?: number;
}

const drawSession = {
  dragging: false,
  startPt: null as Vec2 | null,
  currPt: null as Vec2 | null,
  currSnapped: false,
  altKey: false,
  selectedEdge1: null as PickEdge | null,
  hoveredEdge: null as PickEdge | null,
};

// Live 2D Kabsch rigid-frame tracker so flat SVG crease guides stay locked to the sheet even after moving/flipping.
const paperFrame = {
  ox: 0,
  oy: 0,
  oz: 0,
  cos: 1,
  sin: 0,
  flipX: 1,
};

function resetPaperFrame(): void {
  paperFrame.ox = 0;
  paperFrame.oy = 0;
  paperFrame.oz = 0;
  paperFrame.cos = 1;
  paperFrame.sin = 0;
  paperFrame.flipX = 1;
}

function localToWorld(p: Vec2, yOffset = 0.002): [number, number, number] {
  const fx = p[0] * paperFrame.flipX;
  const fz = p[1];
  return [
    paperFrame.ox + paperFrame.cos * fx - paperFrame.sin * fz,
    paperFrame.oy + yOffset,
    paperFrame.oz + paperFrame.sin * fx + paperFrame.cos * fz,
  ];
}

function worldToLocal(w: Vec2): Vec2 {
  const dx = w[0] - paperFrame.ox;
  const dz = w[1] - paperFrame.oz;
  const fx = paperFrame.cos * dx + paperFrame.sin * dz;
  const fz = -paperFrame.sin * dx + paperFrame.cos * dz;
  return [fx * paperFrame.flipX, fz];
}

function fitPaperFrameFromVerts(verts: readonly { pos: [number, number, number]; uv: [number, number] }[]): void {
  if (verts.length < 3) return;
  let cmRx = 0, cmRz = 0, cmPx = 0, cmPy = 0, cmPz = 0;
  for (const v of verts) {
    cmRx += v.uv[0] - 0.5;
    cmRz += v.uv[1] - 0.5;
    cmPx += v.pos[0];
    cmPy += v.pos[1];
    cmPz += v.pos[2];
  }
  const invN = 1 / verts.length;
  cmRx *= invN; cmRz *= invN; cmPx *= invN; cmPy *= invN; cmPz *= invN;

  let c1 = 0, s1 = 0, c2 = 0, s2 = 0;
  for (const v of verts) {
    const drx = v.uv[0] - 0.5 - cmRx;
    const drz = v.uv[1] - 0.5 - cmRz;
    const dpx = v.pos[0] - cmPx;
    const dpz = v.pos[2] - cmPz;
    c1 += drx * dpx + drz * dpz;
    s1 += drx * dpz - drz * dpx;
    c2 += -drx * dpx + drz * dpz;
    s2 += -drx * dpz - drz * dpx;
  }
  const m1 = Math.hypot(c1, s1);
  const m2 = Math.hypot(c2, s2);
  if (Math.max(m1, m2) < 1e-4) return;
  const flipped = m2 > m1 * 1.05;
  const flipX = flipped ? -1 : 1;
  const theta = flipped ? Math.atan2(s2, c2) : Math.atan2(s1, c1);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const fCmRx = cmRx * flipX;
  paperFrame.flipX = flipX;
  paperFrame.cos = cos;
  paperFrame.sin = sin;
  paperFrame.ox = cmPx - (cos * fCmRx - sin * cmRz);
  paperFrame.oy = cmPy;
  paperFrame.oz = cmPz - (sin * fCmRx + cos * cmRz);
}

const camera = new OrbitCamera();
let origami: OrigamiEngine | null = null;
let renderer: OrigamiRenderer | null = null;
let tuningPanel: TuningPanel | null = null;
let rafId = 0;
let frameCounter = 0;
let metricsBusy = false;
let pendingFlatReset = false;
let flatSettleFrames = 0;

let dragMode: "none" | "orbit" | "pan" = "none";
let lastX = 0;
let lastY = 0;

function applyTuningToEngine(): void {
  state.showWireframe = TUNING.debug.showWireframe;
  state.showMetrics = TUNING.debug.showMetrics;
  if (!origami) return;
  const demo = DEMO_PRESETS.find((p) => p.id === state.presetId);
  const w = demo?.hasBevel ? TUNING.paper.bevelWidth : 0;
  const custom = state.presetId === "custom-draw";
  const autoThickness = w > 0 ? w * 1.55 : custom ? 0.004 : 0.003;
  const autoExclusion = w > 0 ? w * 2.2 : custom ? 0.025 : 0.035;
  const thickness = TUNING.collision.thicknessOverride > 0 ? TUNING.collision.thicknessOverride : autoThickness;
  const exclusionUv = TUNING.collision.exclusionUvOverride > 0 ? TUNING.collision.exclusionUvOverride : autoExclusion;
  const isTable = state.supportMode === "table" || state.supportMode === "table-pin";
  const gravityY = isTable ? TUNING.world.tableGravity : TUNING.world.freeGravity;

  origami.updateConfig({
    substeps: Math.max(1, Math.round(TUNING.solver.substeps)),
    iterations: Math.max(2, Math.round(TUNING.solver.iterations)),
    jacobiRelaxation: TUNING.solver.jacobiRelaxation,
    chebyshevRho: TUNING.solver.chebyshevRho,
    chebyshevDelay: Math.max(0, Math.round(TUNING.solver.chebyshevDelay)),
    maxFoldRate: TUNING.solver.maxFoldRate,
    maxAngleRate: (TUNING.solver.maxAngleRateDeg * Math.PI) / 180,
    stretchComplianceScale: TUNING.paper.stretchCompliance,
    flatComplianceScale: TUNING.paper.flatCompliance,
    creaseComplianceScale: TUNING.paper.creaseCompliance,
    dampingScale: TUNING.paper.damping,
    angularDrag: TUNING.paper.angularDrag,
    maxAngularAccel: TUNING.paper.maxAngularAccel >= 500 ? -1 : TUNING.paper.maxAngularAccel,
    selfCollision: TUNING.collision.enabled && ((demo?.hasBevel ?? false) || custom),
    collisionThickness: thickness,
    collisionExclusionUv: exclusionUv,
    collisionFriction: TUNING.collision.friction,
    gravity: [0, -gravityY, 0],
    floorEnabled: isTable,
    floorY: TUNING.world.floorY,
    floorFriction: TUNING.world.floorFriction,
  });
}

function buildActiveMesh(): BuiltOrigamiMesh {
  const pinBase = state.supportMode === "pin" || state.supportMode === "table-pin";
  if (state.presetId === "custom-draw") {
    return buildCustomOrigamiMesh(drawnCreases.value, { pinBase });
  }
  const demo = DEMO_PRESETS.find((p) => p.id === state.presetId) ?? DEMO_PRESETS[0]!;
  return demo.build(TUNING.paper.bevelWidth, pinBase);
}

function loadPreset(id: string): void {
  const wasCustom = state.presetId === "custom-draw";
  state.presetId = id;
  if (!origami) return;
  const mesh = buildActiveMesh();
  currentBuiltMesh = mesh;
  resetPaperFrame();
  origami.loadMesh(mesh);
  applyTuningToEngine();
  state.foldTarget = 0;
  state.foldActual = 0;
  pendingFlatReset = false;
  flatSettleFrames = 0;
  state.vertCount = mesh.verts.length;
  state.triCount = mesh.tris.length;
  state.hingeCount = mesh.hinges.length;
  state.metrics = null;
  drawSession.dragging = false;
  drawSession.selectedEdge1 = null;
  drawSession.hoveredEdge = null;
  if (id === "custom-draw" && !wasCustom) {
    camera.topView();
  }
}

function onSelectSource(sourceId: string): void {
  state.selectedSource = sourceId;
  if (sourceId === "studio:blank") {
    drawnCreases.value = [];
    state.drawStep = 1;
    state.drawAutoNextStep = true;
    state.playbackStep = 0;
    state.selectedCreaseId = null;
    loadPreset("custom-draw");
    camera.topView();
  } else if (sourceId.startsWith("studio:")) {
    const bpKey = sourceId.slice("studio:".length) as keyof typeof CUSTOM_BLUEPRINTS;
    loadBlueprint(bpKey);
  } else if (sourceId.startsWith("demo:")) {
    const demoId = sourceId.slice("demo:".length);
    state.autoFold = false;
    loadPreset(demoId);
    camera.reset();
  }
}

function getDistinctSteps(): number[] {
  return stepSummaries.value.map((s) => s.stepNumber);
}

function tEndForStepIndex(rankIdx: number): number {
  const numSteps = stepSummaries.value.length;
  if (numSteps === 0 || rankIdx <= 0) return 0;
  const clamped = Math.min(rankIdx, numSteps);
  if (clamped >= numSteps) return 1.0;
  const rank = clamped - 1;
  const gap = numSteps > 1 ? 0.04 : 0;
  const slot = (1 - gap * (numSteps - 1)) / numSteps;
  return Math.min(1, rank * (slot + gap) + slot);
}

function goToStep(rankIdx: number): void {
  const maxStep = stepSummaries.value.length;
  const clamped = Math.max(0, Math.min(maxStep, rankIdx));
  // Clicking Flat Sheet while already targeting 0 snaps immediately back to the flat table pose.
  if (clamped === 0 && state.playbackStep === 0 && (pendingFlatReset || state.foldActual > 1e-4)) {
    resetFold();
    return;
  }
  state.playbackStep = clamped;
  state.autoFold = false;
  state.foldTarget = tEndForStepIndex(clamped);
}

function prevStep(): void {
  goToStep(state.playbackStep - 1);
}

function nextStep(): void {
  goToStep(state.playbackStep + 1);
}

function rebuildCustomMesh(targetRank?: number): void {
  loadPreset("custom-draw");
  if (targetRank !== undefined) {
    const clamped = Math.max(0, Math.min(stepSummaries.value.length, targetRank));
    goToStep(clamped);
  }
}

/**
 * Smoothly live-apply edits (Fold Angle, M<->V flip, step reorder) directly to GPU hinge targets
 * without resetting the folded 3D sheet (eased per-substep via `maxAngleRate`).
 * Falls back to a clean mesh rebuild if topology changed.
 */
function liveApplyCreaseEdits(): void {
  if (!origami || state.presetId !== "custom-draw") return;
  const nextMesh = buildActiveMesh();
  const updated = origami.updateMeshTargets(nextMesh);
  if (updated) {
    currentBuiltMesh = origami.currentMesh ?? nextMesh;
    if (state.playbackStep > 0) {
      state.foldTarget = tEndForStepIndex(state.playbackStep);
    }
  } else {
    rebuildCustomMesh(state.playbackStep);
  }
}

function renumberStepsContiguously(): void {
  const distinct = Array.from(new Set(drawnCreases.value.map((c) => c.step))).sort((a, b) => a - b);
  const remap = new Map<number, number>();
  distinct.forEach((s, idx) => remap.set(s, idx + 1));
  for (const c of drawnCreases.value) {
    c.step = remap.get(c.step) ?? 1;
  }
  state.drawStep = Math.max(1, distinct.length + 1);
}

function onAddNewStep(): void {
  const maxStep = drawnCreases.value.reduce((m, c) => Math.max(m, c.step), 0);
  state.drawStep = maxStep + 1;
  state.drawAutoNextStep = true;
  if (state.drawTool === "orbit" || state.drawTool === "flip") {
    state.drawTool = "axis";
  }
  showToast(`Next stroke will create Step ${state.drawStep}`);
}

function onSetDrawIntoStep(stepNumber: number): void {
  if (!state.drawAutoNextStep && state.drawStep === stepNumber) {
    state.drawAutoNextStep = true;
    const maxStep = drawnCreases.value.reduce((m, c) => Math.max(m, c.step), 0);
    state.drawStep = maxStep + 1;
    showToast("Switched back to new step per stroke");
    return;
  }
  state.drawStep = stepNumber;
  state.drawAutoNextStep = false;
  if (state.drawTool === "orbit" || state.drawTool === "flip") {
    state.drawTool = "axis";
  }
  showToast(`Drawing new strokes into Step ${stepNumber}`);
}

function onUpdateStepAngle(stepNumber: number, angleDeg: number, creaseId: number | null): void {
  const clamped = Math.max(15, Math.min(180, Math.round(angleDeg)));
  state.drawAngleDeg = clamped;
  let changed = false;
  for (const c of drawnCreases.value) {
    if (c.step !== stepNumber) continue;
    if (creaseId !== null && c.id !== creaseId) continue;
    if (c.angleDeg !== clamped) {
      c.angleDeg = clamped;
      changed = true;
    }
  }
  if (changed) {
    void liveApplyCreaseEdits();
  }
}

function onSetStepKind(stepNumber: number, kind: "valley" | "mountain", creaseId: number | null): void {
  state.drawKind = kind;
  let changed = false;
  for (const c of drawnCreases.value) {
    if (c.step !== stepNumber) continue;
    if (creaseId !== null && c.id !== creaseId) continue;
    if (c.kind !== kind) {
      c.kind = kind;
      changed = true;
    }
  }
  if (changed) {
    void liveApplyCreaseEdits();
  }
}

function onFlipStepKind(stepNumber: number, creaseId: number | null): void {
  let changed = false;
  for (const c of drawnCreases.value) {
    if (c.step !== stepNumber) continue;
    if (creaseId !== null && c.id !== creaseId) continue;
    c.kind = c.kind === "valley" ? "mountain" : "valley";
    changed = true;
  }
  if (changed) {
    void liveApplyCreaseEdits();
  }
}

function onSetStepSymmetry(stepNumber: number, sym: SymmetryMode): void {
  let changed = false;
  for (const c of drawnCreases.value) {
    if (c.step !== stepNumber) continue;
    if (c.symmetry !== sym) {
      c.symmetry = sym;
      changed = true;
    }
  }
  if (changed) {
    rebuildCustomMesh(state.playbackStep);
  }
}

function onMoveStep(stepNumber: number, dir: -1 | 1): void {
  const distinct = getDistinctSteps();
  const idx = distinct.indexOf(stepNumber);
  const swapIdx = idx + dir;
  if (idx < 0 || swapIdx < 0 || swapIdx >= distinct.length) return;
  const otherStep = distinct[swapIdx]!;
  for (const c of drawnCreases.value) {
    if (c.step === stepNumber) c.step = -999;
    else if (c.step === otherStep) c.step = stepNumber;
  }
  for (const c of drawnCreases.value) {
    if (c.step === -999) c.step = otherStep;
  }
  if (state.playbackStep === idx + 1) {
    state.playbackStep = swapIdx + 1;
  } else if (state.playbackStep === swapIdx + 1) {
    state.playbackStep = idx + 1;
  }
  void liveApplyCreaseEdits();
}

function onDeleteStep(stepNumber: number): void {
  const rankBefore = getDistinctSteps().indexOf(stepNumber) + 1;
  drawnCreases.value = drawnCreases.value.filter((c) => c.step !== stepNumber);
  renumberStepsContiguously();
  state.selectedCreaseId = null;
  const nextRank = Math.min(
    stepSummaries.value.length,
    state.playbackStep >= rankBefore ? Math.max(0, state.playbackStep - 1) : state.playbackStep,
  );
  rebuildCustomMesh(nextRank);
}

function onDeleteCrease(creaseId: number): void {
  drawnCreases.value = drawnCreases.value.filter((c) => c.id !== creaseId);
  if (state.selectedCreaseId === creaseId) state.selectedCreaseId = null;
  renumberStepsContiguously();
  const clamped = Math.min(state.playbackStep, stepSummaries.value.length);
  rebuildCustomMesh(clamped);
}

function undoCrease(): void {
  if (drawnCreases.value.length === 0) return;
  const last = drawnCreases.value[drawnCreases.value.length - 1]!;
  if (last.groupId !== undefined) {
    const gid = last.groupId;
    drawnCreases.value = drawnCreases.value.filter((c) => c.groupId !== gid);
  } else {
    drawnCreases.value.pop();
  }
  renumberStepsContiguously();
  drawSession.selectedEdge1 = null;
  state.selectedCreaseId = null;
  const clamped = Math.min(state.playbackStep, stepSummaries.value.length);
  rebuildCustomMesh(clamped);
}

function clearCreases(): void {
  drawnCreases.value = [];
  state.drawStep = 1;
  state.drawAutoNextStep = true;
  state.playbackStep = 0;
  state.selectedCreaseId = null;
  drawSession.selectedEdge1 = null;
  state.selectedSource = "studio:blank";
  rebuildCustomMesh(0);
}

function loadBlueprint(key: keyof typeof CUSTOM_BLUEPRINTS): void {
  const bp = CUSTOM_BLUEPRINTS[key];
  if (!bp) return;
  state.selectedSource = `studio:${key}`;
  drawnCreases.value = bp.creases.map((c) => ({
    ...c,
    id: nextCreaseId++,
    a: [c.a[0], c.a[1]] as Vec2,
    b: [c.b[0], c.b[1]] as Vec2,
  }));
  const maxStep = drawnCreases.value.reduce((m, c) => Math.max(m, c.step), 0);
  state.drawStep = maxStep + 1;
  state.drawAutoNextStep = true;
  state.playbackStep = 0;
  state.selectedCreaseId = null;
  drawSession.selectedEdge1 = null;
  loadPreset("custom-draw");
  camera.reset();
}

function enterTopDraftingView(): void {
  if (state.presetId === "custom-draw") {
    if (state.foldActual > 0.02) {
      goToStep(0);
    } else if (origami) {
      origami.reset();
      resetPaperFrame();
      state.playbackStep = 0;
    }
  }
  camera.topView();
}

function setSupportMode(mode: SupportMode): void {
  if (state.supportMode === mode) return;
  const prevPin = state.supportMode === "pin" || state.supportMode === "table-pin";
  const nextPin = mode === "pin" || mode === "table-pin";
  state.supportMode = mode;
  if (prevPin !== nextPin) {
    loadPreset(state.presetId);
  } else {
    applyTuningToEngine();
  }
}

function stepOnce(dt = 1 / 60): void {
  if (!origami) return;
  if (state.autoFold) {
    state.foldTarget = Math.min(1, state.foldTarget + dt * state.foldSpeed);
    if (state.foldTarget >= 1) state.autoFold = false;
  }
  origami.step(dt, state.foldTarget);
  state.foldActual = origami.foldProgress;

  if (state.foldActual > 0.02) {
    pendingFlatReset = true;
    flatSettleFrames = 0;
  } else if (
    state.presetId === "custom-draw" &&
    pendingFlatReset &&
    state.foldTarget <= 1e-4 &&
    state.foldActual <= 1e-4
  ) {
    // Let the unfolding animation finish straightening out, then snap cleanly back onto y = 0
    // so a tilted/airborne 0-G sheet never mismatches the flat SVG drafting overlay.
    flatSettleFrames++;
    if (flatSettleFrames >= 24) {
      origami.reset();
      resetPaperFrame();
      pendingFlatReset = false;
      flatSettleFrames = 0;
    }
  }
}

function resetFold(): void {
  if (!origami) return;
  origami.reset();
  resetPaperFrame();
  state.foldTarget = 0;
  state.foldActual = 0;
  state.playbackStep = 0;
  state.autoFold = false;
  pendingFlatReset = false;
  flatSettleFrames = 0;
}

function isDraftingActive(): boolean {
  return state.presetId === "custom-draw" && state.drawTool !== "orbit";
}

function pointToSegDist2D(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-12) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / lenSq));
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t));
}

function getAllPickableEdges(includeBorders: boolean): PickEdge[] {
  const edges: PickEdge[] = [];
  if (includeBorders) {
    edges.push(
      { a: [-0.5, -0.5], b: [0.5, -0.5] },
      { a: [0.5, -0.5], b: [0.5, 0.5] },
      { a: [0.5, 0.5], b: [-0.5, 0.5] },
      { a: [-0.5, 0.5], b: [-0.5, -0.5] },
    );
  }
  for (const s of expandAllCreases(drawnCreases.value, 0.5)) {
    edges.push({ a: s.a, b: s.b, sourceId: s.sourceId });
  }
  return edges;
}

function findNearestEdge(pt: Vec2, includeBorders: boolean, maxDist = 0.045): PickEdge | null {
  let best: PickEdge | null = null;
  let bestD = maxDist;
  for (const e of getAllPickableEdges(includeBorders)) {
    const d = pointToSegDist2D(pt, e.a, e.b);
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

function snapPaperPoint(raw: Vec2, disableSnap: boolean, angleAnchor: Vec2 | null): { pt: Vec2; snapped: boolean } {
  const clamped: Vec2 = [Math.max(-0.5, Math.min(0.5, raw[0])), Math.max(-0.5, Math.min(0.5, raw[1]))];
  if (disableSnap) return { pt: clamped, snapped: false };

  const snaps = extractSnapPoints(drawnCreases.value, 0.5);
  let bestPt: Vec2 | null = null;
  let bestD = 0.038;
  for (const sp of snaps) {
    const d = Math.hypot(clamped[0] - sp[0], clamped[1] - sp[1]);
    if (d < bestD) {
      bestD = d;
      bestPt = sp;
    }
  }
  if (bestPt) return { pt: [bestPt[0], bestPt[1]], snapped: true };

  if (angleAnchor) {
    const dx = clamped[0] - angleAnchor[0];
    const dz = clamped[1] - angleAnchor[1];
    const r = Math.hypot(dx, dz);
    if (r > 0.03) {
      const ang = Math.atan2(dz, dx);
      const stepRad = Math.PI / 12;
      const snappedAng = Math.round(ang / stepRad) * stepRad;
      if (Math.abs(ang - snappedAng) < 0.09) {
        return {
          pt: [
            Math.max(-0.5, Math.min(0.5, angleAnchor[0] + Math.cos(snappedAng) * r)),
            Math.max(-0.5, Math.min(0.5, angleAnchor[1] + Math.sin(snappedAng) * r)),
          ],
          snapped: true,
        };
      }
    }
  }

  let bestEdgePt: Vec2 | null = null;
  let bestED = 0.022;
  for (const e of getAllPickableEdges(true)) {
    const dx = e.b[0] - e.a[0];
    const dz = e.b[1] - e.a[1];
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-12) continue;
    const t = Math.max(0, Math.min(1, ((clamped[0] - e.a[0]) * dx + (clamped[1] - e.a[1]) * dz) / lenSq));
    const q: Vec2 = [e.a[0] + dx * t, e.a[1] + dz * t];
    const d = Math.hypot(clamped[0] - q[0], clamped[1] - q[1]);
    if (d < bestED) {
      bestED = d;
      bestEdgePt = q;
    }
  }
  if (bestEdgePt) return { pt: bestEdgePt, snapped: true };

  return { pt: clamped, snapped: false };
}

function resolveDrawStepNumber(): number {
  if (state.drawAutoNextStep) {
    const maxStep = drawnCreases.value.reduce((m, c) => Math.max(m, c.step), 0);
    return maxStep + 1;
  }
  return Math.max(1, state.drawStep);
}

function buildPreviewCandidate(): { crease: DrawnCrease; arrow?: { a: Vec2; b: Vec2; curved: boolean } } | null {
  const stepNum = resolveDrawStepNumber();
  if (state.drawTool === "axis" && drawSession.dragging && drawSession.startPt && drawSession.currPt) {
    const a = drawSession.startPt;
    const b = drawSession.currPt;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.02) return null;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const mid: Vec2 = [0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1])];
    const nx = -dz / len;
    const nz = dx / len;
    return {
      crease: {
        id: -1,
        a,
        b,
        fullLine: state.drawFullLine,
        kind: state.drawKind,
        angleDeg: state.drawAngleDeg,
        step: stepNum,
        symmetry: state.drawSymmetry,
      },
      arrow: {
        a: [mid[0] - nx * 0.09, mid[1] - nz * 0.09],
        b: [mid[0] + nx * 0.09, mid[1] + nz * 0.09],
        curved: true,
      },
    };
  }
  if (state.drawTool === "fold" && drawSession.dragging && drawSession.startPt && drawSession.currPt) {
    const a = drawSession.startPt;
    const b = drawSession.currPt;
    const axis = foldPointToPointCrease(a, b, 0.5);
    if (!axis) return null;
    return {
      crease: {
        id: -1,
        a: axis[0],
        b: axis[1],
        fullLine: true,
        kind: state.drawKind,
        angleDeg: state.drawAngleDeg,
        step: stepNum,
        symmetry: state.drawSymmetry,
      },
      arrow: { a, b, curved: true },
    };
  }
  if (state.drawTool === "bisector" && drawSession.selectedEdge1 && drawSession.hoveredEdge) {
    const e1 = drawSession.selectedEdge1;
    const e2 = drawSession.hoveredEdge;
    const same =
      (Math.hypot(e1.a[0] - e2.a[0], e1.a[1] - e2.a[1]) < 1e-3 &&
        Math.hypot(e1.b[0] - e2.b[0], e1.b[1] - e2.b[1]) < 1e-3) ||
      (Math.hypot(e1.a[0] - e2.b[0], e1.a[1] - e2.b[1]) < 1e-3 &&
        Math.hypot(e1.b[0] - e2.a[0], e1.b[1] - e2.a[1]) < 1e-3);
    if (same) return null;
    const bis = angleBisectorCrease(e1.a, e1.b, e2.a, e2.b, drawSession.currPt ?? [0, 0], 0.5);
    if (!bis) return null;
    const m1: Vec2 = [0.5 * (e1.a[0] + e1.b[0]), 0.5 * (e1.a[1] + e1.b[1])];
    const m2: Vec2 = [0.5 * (e2.a[0] + e2.b[0]), 0.5 * (e2.a[1] + e2.b[1])];
    return {
      crease: {
        id: -1,
        a: bis[0],
        b: bis[1],
        fullLine: true,
        kind: state.drawKind,
        angleDeg: state.drawAngleDeg,
        step: stepNum,
        symmetry: state.drawSymmetry,
      },
      arrow: { a: m1, b: m2, curved: true },
    };
  }
  return null;
}

async function commitCrease(c: DrawnCrease): Promise<void> {
  const gid = nextGroupId++;
  // If sheet is already folded in 3D, slice THROUGH ALL stacked 3D layers with automatic M/V parity.
  if (state.foldActual >= 0.03 && origami && currentBuiltMesh) {
    const liveVerts = await origami.readVertices();
    const expanded = expandCreaseWithSymmetry(c, 0.5);
    const viewUp: [number, number, number] = camera.eye()[1] >= 0 ? [0, 1, 0] : [0, -1, 0];
    const sliced: DrawnCrease[] = [];
    for (const seg of expanded) {
      const wa = localToWorld(seg.a, 0);
      const wb = localToWorld(seg.b, 0);
      const dx = wb[0] - wa[0];
      const dz = wb[2] - wa[2];
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) continue;
      const ux = dx / len;
      const uz = dz / len;
      const cuts = sliceFoldedMesh3D(liveVerts, currentBuiltMesh.tris, {
        planeOrigin: [wa[0], paperFrame.oy, wa[2]],
        planeNormal: [-uz, 0, ux],
        viewUp,
        kind: c.kind,
        angleDeg: c.angleDeg,
        step: c.step,
        groupId: gid,
        ...(!c.fullLine
          ? { segmentClip: { axisDir: [ux, 0, uz] as [number, number, number], minProj: 0, maxProj: len } }
          : {}),
      });
      for (const cut of cuts) {
        sliced.push({ ...cut, id: nextCreaseId++ });
      }
    }
    if (sliced.length === 0) return;
    drawnCreases.value.push(...sliced);
    const addedStep = c.step;
    if (state.drawAutoNextStep) state.drawStep = addedStep + 1;
    const stepRank = getDistinctSteps().indexOf(addedStep) + 1;
    rebuildCustomMesh(stepRank > 0 ? stepRank : stepSummaries.value.length);
    return;
  }

  drawnCreases.value.push({ ...c, id: nextCreaseId++, groupId: gid });
  const addedStep = c.step;
  if (state.drawAutoNextStep) state.drawStep = addedStep + 1;
  const stepRank = getDistinctSteps().indexOf(addedStep) + 1;
  if (state.autoFoldOnDraw) {
    rebuildCustomMesh(stepRank > 0 ? stepRank : stepSummaries.value.length);
  } else {
    rebuildCustomMesh(state.playbackStep);
  }
}

function onPointerDown(e: PointerEvent): void {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;

  if (e.button === 2 || e.button === 1 || !isDraftingActive()) {
    dragMode = e.button === 2 && e.shiftKey ? "pan" : e.button === 2 && !isDraftingActive() ? "pan" : e.shiftKey ? "pan" : "orbit";
    lastX = e.clientX;
    lastY = e.clientY;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    return;
  }

  const rawWorld = camera.screenToPaperPlane(sx, sy, rect.width, rect.height, paperFrame.oy);
  const raw = rawWorld ? worldToLocal(rawWorld) : null;
  const insideSheet = raw !== null && Math.abs(raw[0]) <= 0.56 && Math.abs(raw[1]) <= 0.56;
  if (!raw || !insideSheet) {
    dragMode = e.shiftKey ? "pan" : "orbit";
    lastX = e.clientX;
    lastY = e.clientY;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    return;
  }

  if (state.drawTool === "flip") {
    const hit = findNearestEdge(raw, false, 0.05);
    if (hit?.sourceId !== undefined) {
      const idx = drawnCreases.value.findIndex((c) => c.id === hit.sourceId);
      if (idx >= 0) {
        if (e.shiftKey) {
          onDeleteCrease(hit.sourceId);
        } else {
          const item = drawnCreases.value[idx]!;
          item.kind = item.kind === "valley" ? "mountain" : "valley";
          void liveApplyCreaseEdits();
        }
      }
    }
    return;
  }

  if (state.drawTool === "bisector") {
    const hit = findNearestEdge(raw, true, 0.055);
    if (!hit) {
      drawSession.selectedEdge1 = null;
      return;
    }
    if (!drawSession.selectedEdge1) {
      drawSession.selectedEdge1 = hit;
      drawSession.hoveredEdge = null;
    } else {
      drawSession.hoveredEdge = hit;
      const preview = buildPreviewCandidate();
      if (preview) void commitCrease(preview.crease);
      drawSession.selectedEdge1 = null;
      drawSession.hoveredEdge = null;
    }
    return;
  }

  const snapped = snapPaperPoint(raw, e.altKey, null);
  drawSession.dragging = true;
  drawSession.startPt = snapped.pt;
  drawSession.currPt = snapped.pt;
  drawSession.currSnapped = snapped.snapped;
  drawSession.altKey = e.altKey;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}

function onPointerMove(e: PointerEvent): void {
  const canvas = canvasRef.value;
  if (dragMode !== "none") {
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    if (dragMode === "orbit") camera.orbit(dx, dy);
    else camera.pan(dx, dy);
    return;
  }

  if (!canvas || !isDraftingActive()) {
    drawSession.currPt = null;
    drawSession.hoveredEdge = null;
    return;
  }

  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const rawWorld = camera.screenToPaperPlane(sx, sy, rect.width, rect.height, paperFrame.oy);
  const raw = rawWorld ? worldToLocal(rawWorld) : null;
  if (!raw || Math.abs(raw[0]) > 0.65 || Math.abs(raw[1]) > 0.65) {
    if (!drawSession.dragging) {
      drawSession.currPt = null;
      drawSession.hoveredEdge = null;
    }
    return;
  }

  drawSession.altKey = e.altKey;
  if (state.drawTool === "flip") {
    drawSession.currPt = raw;
    drawSession.currSnapped = false;
    drawSession.hoveredEdge = findNearestEdge(raw, false, 0.05);
    return;
  }
  if (state.drawTool === "bisector") {
    drawSession.currPt = raw;
    drawSession.currSnapped = false;
    drawSession.hoveredEdge = findNearestEdge(raw, true, 0.055);
    return;
  }

  const angleAnchor = state.drawTool === "axis" && drawSession.dragging ? drawSession.startPt : null;
  const snapped = snapPaperPoint(raw, e.altKey, angleAnchor);
  drawSession.currPt = snapped.pt;
  drawSession.currSnapped = snapped.snapped;
}

function onPointerUp(): void {
  if (dragMode !== "none") {
    dragMode = "none";
    return;
  }
  if (drawSession.dragging) {
    const preview = buildPreviewCandidate();
    drawSession.dragging = false;
    drawSession.startPt = null;
    if (preview) {
      void commitCrease(preview.crease);
    }
  }
}

function updateOverlay(canvas: HTMLCanvasElement): void {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  overlay.width = w;
  overlay.height = h;
  const custom = state.presetId === "custom-draw";
  // Only show the flat 2D SVG drafting lines once the sheet has settled back onto the flat y = 0 pose
  // (while actively unfolding in 3D, native WebGPU M/V crease lines on the mesh stay perfectly aligned).
  const isFlat = state.foldActual < 0.03 && !pendingFlatReset;
  overlay.visible = custom && (isFlat || (state.drawTool !== "orbit" && drawSession.dragging));
  if (!overlay.visible || w <= 0 || h <= 0) return;

  const proj = (p: Vec2) => camera.projectToScreen(localToWorld(p, 0.002), w, h);

  // 1. Symmetry axis guides.
  const guidePairs: [Vec2, Vec2][] = [];
  if (state.drawSymmetry === "mirrorX" || state.drawSymmetry === "quad" || state.drawSymmetry === "d4") {
    guidePairs.push([[0, -0.5], [0, 0.5]]);
  }
  if (state.drawSymmetry === "mirrorZ" || state.drawSymmetry === "quad" || state.drawSymmetry === "d4") {
    guidePairs.push([[-0.5, 0], [0.5, 0]]);
  }
  if (state.drawSymmetry === "d4") {
    guidePairs.push([[-0.5, -0.5], [0.5, 0.5]], [[-0.5, 0.5], [0.5, -0.5]]);
  }
  if (state.drawSymmetry === "radial4") {
    guidePairs.push([[0, -0.5], [0, 0.5]], [[-0.5, 0], [0.5, 0]]);
  }
  const guides: { x1: number; y1: number; x2: number; y2: number }[] = [];
  for (const [ga, gb] of guidePairs) {
    const pa = proj(ga);
    const pb = proj(gb);
    if (pa && pb) guides.push({ x1: pa[0], y1: pa[1], x2: pb[0], y2: pb[1] });
  }
  overlay.symmetryGuides = guides;

  // 2. Committed flat-sheet creases with active-step highlighting & dimming.
  const committed: OverlayLine[] = [];
  if (isFlat) {
    const activeNum = activeStepNumber.value;
    const stepRankByNum = new Map<number, number>();
    for (const s of stepSummaries.value) stepRankByNum.set(s.stepNumber, s.rankIndex);
    const seenStepBadges = new Set<number>();
    for (const seg of expandAllCreases(drawnCreases.value, 0.5)) {
      const pa = proj(seg.a);
      const pb = proj(seg.b);
      if (!pa || !pb) continue;
      const isPrimary = !seenStepBadges.has(seg.step);
      seenStepBadges.add(seg.step);
      const isHovered =
        drawSession.hoveredEdge?.sourceId !== undefined && drawSession.hoveredEdge.sourceId === seg.sourceId;
      const isLineSelected = state.selectedCreaseId !== null && seg.sourceId === state.selectedCreaseId;
      const isStepSelected = activeNum !== null && seg.step === activeNum;
      const selected = state.selectedCreaseId !== null ? isLineSelected : isStepSelected;
      const dimmed = activeNum !== null && !selected;
      committed.push({
        x1: pa[0],
        y1: pa[1],
        x2: pb[0],
        y2: pb[1],
        kind: seg.kind,
        step: stepRankByNum.get(seg.step) ?? seg.step,
        primary: isPrimary,
        hovered: isHovered,
        selected,
        dimmed,
      });
    }
  }
  overlay.committedLines = committed;

  // 3. Selected first edge for Bisector tool.
  if (drawSession.selectedEdge1) {
    const pa = proj(drawSession.selectedEdge1.a);
    const pb = proj(drawSession.selectedEdge1.b);
    overlay.selectedEdgeLine = pa && pb ? { x1: pa[0], y1: pa[1], x2: pb[0], y2: pb[1] } : null;
  } else if (state.drawTool === "bisector" && drawSession.hoveredEdge) {
    const pa = proj(drawSession.hoveredEdge.a);
    const pb = proj(drawSession.hoveredEdge.b);
    overlay.selectedEdgeLine = pa && pb ? { x1: pa[0], y1: pa[1], x2: pb[0], y2: pb[1] } : null;
  } else {
    overlay.selectedEdgeLine = null;
  }

  // 4. Live preview crease + symmetry ghosts + origami fold arrow.
  const preview = buildPreviewCandidate();
  if (preview) {
    const pvLines: OverlayLine[] = [];
    const expanded = expandCreaseWithSymmetry(preview.crease, 0.5);
    expanded.forEach((seg, idx) => {
      const pa = proj(seg.a);
      const pb = proj(seg.b);
      if (pa && pb) {
        pvLines.push({
          x1: pa[0],
          y1: pa[1],
          x2: pb[0],
          y2: pb[1],
          kind: seg.kind,
          primary: idx === 0,
        });
      }
    });
    overlay.previewLines = pvLines;
    if (preview.arrow) {
      const pa = proj(preview.arrow.a);
      const pb = proj(preview.arrow.b);
      if (pa && pb) {
        const mx = 0.5 * (pa[0] + pb[0]);
        const my = 0.5 * (pa[1] + pb[1]);
        const dx = pb[0] - pa[0];
        const dy = pb[1] - pa[1];
        const bow = Math.min(36, Math.hypot(dx, dy) * 0.22);
        const len = Math.hypot(dx, dy) || 1;
        overlay.foldArrow = {
          x1: pa[0],
          y1: pa[1],
          cx: mx - (dy / len) * bow,
          cy: my + (dx / len) * bow,
          x2: pb[0],
          y2: pb[1],
          kind: preview.crease.kind,
        };
      } else {
        overlay.foldArrow = null;
      }
    } else {
      overlay.foldArrow = null;
    }
  } else {
    overlay.previewLines = [];
    overlay.foldArrow = null;
  }

  // 5. Snap dots & active cursor reticle.
  if ((state.drawTool === "axis" || state.drawTool === "fold") && (isFlat || drawSession.dragging)) {
    const sPts: OverlayPoint[] = [];
    if (isFlat) {
      for (const sp of extractSnapPoints(drawnCreases.value, 0.5)) {
        const p = proj(sp);
        if (p) sPts.push({ x: p[0], y: p[1] });
      }
    }
    overlay.snapPoints = sPts;
    if (drawSession.currPt) {
      const cp = proj(drawSession.currPt);
      overlay.cursorPoint = cp ? { x: cp[0], y: cp[1], snapped: drawSession.currSnapped } : null;
    } else {
      overlay.cursorPoint = null;
    }
  } else {
    overlay.snapPoints = [];
    overlay.cursorPoint = null;
  }
}

function onKeyDown(e: KeyboardEvent): void {
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
  if (state.presetId !== "custom-draw") return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    undoCrease();
  } else if (e.key === "Escape") {
    drawSession.dragging = false;
    drawSession.startPt = null;
    drawSession.selectedEdge1 = null;
    state.selectedCreaseId = null;
  } else if (e.key === "ArrowLeft") {
    e.preventDefault();
    prevStep();
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    nextStep();
  } else if (e.key.toLowerCase() === "v") {
    state.drawKind = "valley";
  } else if (e.key.toLowerCase() === "m") {
    state.drawKind = "mountain";
  }
}

function onWheel(e: WheelEvent): void {
  e.preventDefault();
  camera.zoom(e.deltaY);
}

function syncCanvasSize(canvas: HTMLCanvasElement): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

async function pollMetrics(): Promise<void> {
  if (!origami || metricsBusy) return;
  metricsBusy = true;
  try {
    if (state.showMetrics) {
      state.metrics = await origami.measureMetrics();
    }
    if (state.presetId === "custom-draw") {
      const liveVerts = await origami.readVertices();
      fitPaperFrameFromVerts(liveVerts);
    }
  } finally {
    metricsBusy = false;
  }
}

onMounted(async () => {
  const canvas = canvasRef.value;
  if (!canvas) return;
  try {
    origami = new OrigamiEngine({
      substeps: Math.round(TUNING.solver.substeps),
      iterations: Math.round(TUNING.solver.iterations),
      jacobiRelaxation: TUNING.solver.jacobiRelaxation,
      chebyshevRho: TUNING.solver.chebyshevRho,
      chebyshevDelay: Math.round(TUNING.solver.chebyshevDelay),
      stretchComplianceScale: TUNING.paper.stretchCompliance,
      flatComplianceScale: TUNING.paper.flatCompliance,
      creaseComplianceScale: TUNING.paper.creaseCompliance,
      dampingScale: TUNING.paper.damping,
      maxAngularAccel: TUNING.paper.maxAngularAccel >= 500 ? -1 : TUNING.paper.maxAngularAccel,
      angularDrag: TUNING.paper.angularDrag,
      maxFoldRate: TUNING.solver.maxFoldRate,
      maxAngleRate: (TUNING.solver.maxAngleRateDeg * Math.PI) / 180,
    });
    await origami.init();
    renderer = new OrigamiRenderer(origami);
    await renderer.init(canvas);
    loadPreset(state.presetId);
    if (state.presetId === "custom-draw") {
      camera.topView();
    }

    tuningPanel = new TuningPanel({
      engine: () => applyTuningToEngine(),
      rebuild: () => {
        const demo = DEMO_PRESETS.find((p) => p.id === state.presetId);
        if (demo?.hasBevel) loadPreset(state.presetId);
        else applyTuningToEngine();
      },
      reset: () => resetFold(),
      toast: (msg) => showToast(msg),
    });

    window.addEventListener("keydown", onKeyDown);

    // Deterministic debug handle for sandblaster/tools/frames.ts & DevTools.
    const handle = {
      get isPaused() {
        return state.isPaused;
      },
      set isPaused(v: boolean) {
        state.isPaused = v;
      },
      get foldTarget() {
        return state.foldTarget;
      },
      set foldTarget(v: number) {
        state.autoFold = false;
        state.foldTarget = Math.max(0, Math.min(1, v));
      },
      get autoFold() {
        return state.autoFold;
      },
      set autoFold(v: boolean) {
        state.autoFold = v;
      },
      selectPattern: loadPreset,
      selectSource: onSelectSource,
      goToStep,
      reset: resetFold,
      stepOnce,
      measureMetrics: () => origami!.measureMetrics(),
      /** Point the camera at the live mesh's bounding-box center (frames.ts: models drift off-screen as they fold). */
      async frameModel(): Promise<[number, number, number]> {
        const verts = await origami!.readVertices();
        const lo = [Infinity, Infinity, Infinity];
        const hi = [-Infinity, -Infinity, -Infinity];
        for (const v of verts) {
          for (let k = 0; k < 3; k++) {
            lo[k] = Math.min(lo[k]!, v.pos[k]!);
            hi[k] = Math.max(hi[k]!, v.pos[k]!);
          }
        }
        camera.target = [0.5 * (lo[0]! + hi[0]!), 0.5 * (lo[1]! + hi[1]!), 0.5 * (lo[2]! + hi[2]!)];
        return camera.target;
      },
      camera,
      state,
    };
    (window as unknown as Record<string, unknown>).engine = handle;

    const tick = () => {
      syncCanvasSize(canvas);
      if (!state.isPaused) {
        stepOnce(1 / 60);
      }
      renderer!.render(canvas, camera, {
        showCreases: state.showCreases,
        showWireframe: state.showWireframe,
        theme: state.theme,
        tableFloor: state.supportMode === "table" || state.supportMode === "table-pin",
      });
      updateOverlay(canvas);
      frameCounter++;
      const pollPeriod = state.presetId === "custom-draw" ? 6 : 15;
      if (frameCounter % pollPeriod === 0) {
        void pollMetrics();
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err);
  }
});

onBeforeUnmount(() => {
  cancelAnimationFrame(rafId);
  clearTimeout(toastTimer);
  window.removeEventListener("keydown", onKeyDown);
  tuningPanel?.destroy();
  tuningPanel = null;
  origami?.destroy();
});
</script>

<template>
  <div class="viewport">
    <canvas
      ref="canvasRef"
      class="canvas"
      :class="{ drafting: isDraftingActive() }"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @wheel="onWheel"
      @contextmenu.prevent
    />

    <CreaseOverlay
      :width="overlay.width"
      :height="overlay.height"
      :visible="overlay.visible"
      :symmetry-guides="overlay.symmetryGuides"
      :committed-lines="overlay.committedLines"
      :preview-lines="overlay.previewLines"
      :fold-arrow="overlay.foldArrow"
      :snap-points="overlay.snapPoints"
      :cursor-point="overlay.cursorPoint"
      :selected-edge-line="overlay.selectedEdgeLine"
    />

    <div v-if="errorMsg" class="error-banner">
      <strong>WebGPU error:</strong> {{ errorMsg }}
    </div>

    <!-- Clean floating top bar (source, camera, support, look, playback) -->
    <TopBar
      :selected-source="state.selectedSource"
      :presets="SOURCE_OPTIONS"
      :support-mode="state.supportMode"
      :theme="state.theme"
      :show-creases="state.showCreases"
      :is-paused="state.isPaused"
      @select-source="onSelectSource"
      @set-support="setSupportMode"
      @set-theme="state.theme = $event"
      @toggle-creases="state.showCreases = !state.showCreases"
      @toggle-pause="state.isPaused = !state.isPaused"
      @reset="resetFold()"
      @view-top="enterTopDraftingView()"
      @view-3d="camera.reset()"
    />

    <!-- Interactive Steps Timeline + Live Active Step Editor (left) -->
    <StepsPanel
      :is-custom="isCustom"
      :steps="stepSummaries"
      :active-rank="state.playbackStep"
      :draw-target-step="state.drawStep"
      :auto-next-step="state.drawAutoNextStep"
      :auto-fold-on-draw="state.autoFoldOnDraw"
      :fold-target="state.foldTarget"
      :fold-actual="state.foldActual"
      :auto-fold-demo="state.autoFold"
      :selected-crease-id="state.selectedCreaseId"
      @select-rank="goToStep"
      @prev-step="prevStep"
      @next-step="nextStep"
      @add-new-step="onAddNewStep"
      @move-step="onMoveStep"
      @delete-step="onDeleteStep"
      @update-step-angle="onUpdateStepAngle"
      @set-step-kind="onSetStepKind"
      @flip-step-kind="onFlipStepKind"
      @set-step-symmetry="onSetStepSymmetry"
      @delete-crease="onDeleteCrease"
      @select-crease="state.selectedCreaseId = $event"
      @set-draw-into-step="onSetDrawIntoStep"
      @set-auto-next-step="state.drawAutoNextStep = $event"
      @set-auto-fold-on-draw="state.autoFoldOnDraw = $event"
      @load-blueprint="loadBlueprint"
      @set-demo-fold="(v) => { state.autoFold = false; state.foldTarget = v; }"
      @toggle-demo-autofold="state.autoFold = $event"
    />

    <!-- Compact floating drafting dock (bottom center, Studio mode) -->
    <ToolDock
      v-if="isCustom"
      :draw-tool="state.drawTool"
      :draw-kind="state.drawKind"
      :draw-full-line="state.drawFullLine"
      :draw-symmetry="state.drawSymmetry"
      :draw-angle-deg="state.drawAngleDeg"
      :has-creases="drawnCreases.length > 0"
      :fold-through-active="state.foldActual >= 0.03"
      :fold-actual-pct="Math.round(state.foldActual * 100)"
      @set-tool="state.drawTool = $event"
      @set-kind="state.drawKind = $event"
      @set-full-line="state.drawFullLine = $event"
      @set-symmetry="state.drawSymmetry = $event"
      @undo="undoCrease"
      @clear="clearCreases"
    />

    <!-- Optional compact GPU telemetry pill (toggled via F2 Tuning -> debug.showMetrics) -->
    <div v-if="state.showMetrics && state.metrics" class="metrics-pill" data-ui>
      <span>{{ state.vertCount }}v/{{ state.triCount }}t</span>
      <span>err {{ state.metrics.meanCreaseErrorDeg.toFixed(1) }}°</span>
      <span>flat {{ state.metrics.meanFlatErrorDeg.toFixed(1) }}°</span>
      <span>strain {{ (state.metrics.maxEdgeStrain * 100).toFixed(2) }}%</span>
      <span>area {{ state.metrics.areaRatio.toFixed(3) }}</span>
    </div>

    <div id="tuning-toast" :class="{ show: toastVisible }">{{ toastText }}</div>
  </div>
</template>

<style scoped>
.viewport {
  position: relative;
  width: 100%;
  height: 100%;
}

.canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
}

.canvas:active {
  cursor: grabbing;
}

.canvas.drafting {
  cursor: crosshair;
}

.error-banner {
  position: fixed;
  top: 64px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 60;
  background: rgba(153, 27, 27, 0.94);
  color: #fecaca;
  padding: 10px 16px;
  border-radius: 8px;
  font-size: 13px;
}

.metrics-pill {
  position: fixed;
  left: 14px;
  bottom: 14px;
  z-index: 25;
  display: flex;
  gap: 10px;
  padding: 5px 11px;
  border-radius: 999px;
  background: rgba(15, 20, 31, 0.82);
  backdrop-filter: blur(8px);
  border: 1px solid rgba(148, 163, 184, 0.18);
  color: #94a3b8;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  user-select: none;
}
</style>

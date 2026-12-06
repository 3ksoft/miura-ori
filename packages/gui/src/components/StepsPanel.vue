<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { DrawnCrease, SymmetryMode } from "@miura/engine";

export interface StepSummary {
  stepNumber: number;
  rankIndex: number; // 1-based playback index
  creases: DrawnCrease[];
  kind: "valley" | "mountain" | "mixed";
  angleDeg: number;
  mixedAngles: boolean;
  symmetry: SymmetryMode | "mixed";
  canEditSymmetry: boolean;
}

const props = defineProps<{
  isCustom: boolean;
  steps: readonly StepSummary[];
  /** 0 = Flat Sheet, 1..steps.length = rank index of active step */
  activeRank: number;
  /** Which step number newly drawn lines go into */
  drawTargetStep: number;
  autoNextStep: boolean;
  autoFoldOnDraw: boolean;
  foldTarget: number;
  foldActual: number;
  autoFoldDemo: boolean;
  selectedCreaseId: number | null;
}>();

const emit = defineEmits<{
  (e: "select-rank", rank: number): void;
  (e: "prev-step"): void;
  (e: "next-step"): void;
  (e: "add-new-step"): void;
  (e: "move-step", stepNumber: number, dir: -1 | 1): void;
  (e: "delete-step", stepNumber: number): void;
  (e: "update-step-angle", stepNumber: number, angleDeg: number, creaseId: number | null): void;
  (e: "set-step-kind", stepNumber: number, kind: "valley" | "mountain", creaseId: number | null): void;
  (e: "flip-step-kind", stepNumber: number, creaseId: number | null): void;
  (e: "set-step-symmetry", stepNumber: number, sym: SymmetryMode): void;
  (e: "delete-crease", creaseId: number): void;
  (e: "select-crease", creaseId: number | null): void;
  (e: "set-draw-into-step", stepNumber: number): void;
  (e: "set-auto-next-step", v: boolean): void;
  (e: "set-auto-fold-on-draw", v: boolean): void;
  (e: "load-blueprint", key: "airplane" | "waterbomb" | "masu"): void;
  (e: "set-demo-fold", progress: number): void;
  (e: "toggle-demo-autofold", v: boolean): void;
}>();

const expandedSteps = ref<Record<number, boolean>>({});

const activeStep = computed<StepSummary | null>(() => {
  if (props.activeRank <= 0) return null;
  return props.steps[props.activeRank - 1] ?? null;
});

const selectedCrease = computed<DrawnCrease | null>(() => {
  if (!activeStep.value || props.selectedCreaseId === null) return null;
  return activeStep.value.creases.find((c) => c.id === props.selectedCreaseId) ?? null;
});

const inspectorAngle = computed<number>(() => {
  if (selectedCrease.value) return selectedCrease.value.angleDeg;
  return activeStep.value?.angleDeg ?? 170;
});

const inspectorKind = computed<"valley" | "mountain" | "mixed">(() => {
  if (selectedCrease.value) return selectedCrease.value.kind;
  return activeStep.value?.kind ?? "valley";
});

function isStepExpanded(s: StepSummary): boolean {
  if (s.creases.length <= 1) return false;
  const explicit = expandedSteps.value[s.stepNumber];
  if (explicit !== undefined) return explicit;
  return props.activeRank === s.rankIndex;
}

function toggleStepExpand(s: StepSummary): void {
  expandedSteps.value[s.stepNumber] = !isStepExpanded(s);
}

function onClickStep(s: StepSummary): void {
  emit("select-rank", s.rankIndex);
  emit("select-crease", null);
}

function onClickLine(s: StepSummary, creaseId: number): void {
  if (props.activeRank !== s.rankIndex) {
    emit("select-rank", s.rankIndex);
    emit("select-crease", creaseId);
    return;
  }
  emit("select-crease", props.selectedCreaseId === creaseId ? null : creaseId);
}

watch(
  () => props.activeRank,
  (nextRank, prevRank) => {
    if (nextRank !== prevRank && props.selectedCreaseId !== null) {
      const nextStep = nextRank > 0 ? props.steps[nextRank - 1] : null;
      const stillInStep = nextStep?.creases.some((c) => c.id === props.selectedCreaseId) ?? false;
      if (!stillInStep) emit("select-crease", null);
    }
  },
);

const SYM_LABELS: Record<SymmetryMode, string> = {
  none: "Off",
  mirrorX: "Mir X",
  mirrorZ: "Mir Z",
  quad: "Quad",
  d4: "8-Way",
  radial4: "Rad 4",
};

const SYM_OPTIONS: readonly SymmetryMode[] = ["none", "mirrorX", "mirrorZ", "quad", "d4", "radial4"];
const QUICK_ANGLES = [45, 90, 135, 170, 180] as const;

function onAngleInput(e: Event): void {
  if (!activeStep.value) return;
  const deg = Number((e.target as HTMLInputElement).value);
  emit("update-step-angle", activeStep.value.stepNumber, deg, selectedCrease.value?.id ?? null);
}
</script>

<template>
  <aside class="steps-panel" data-ui>
    <!-- Studio Mode: Interactive Steps Timeline + Active Step Inspector -->
    <template v-if="isCustom">
      <div class="sp-head">
        <div class="sp-title-row">
          <span class="sp-title">Steps</span>
          <span class="sp-counter mono">{{ activeRank }} / {{ steps.length }}</span>
        </div>
        <div class="sp-nav">
          <button :disabled="activeRank <= 0" title="Previous step (←)" @click="emit('prev-step')">◀ Prev</button>
          <button :disabled="activeRank >= steps.length" title="Next step (→)" @click="emit('next-step')">Next ▶</button>
          <button class="sp-add" title="Prepare drawing into a new step" @click="emit('add-new-step')">+ Step</button>
        </div>
      </div>

      <!-- Scrollable Step List -->
      <div class="sp-list">
        <button
          class="step-item step-flat"
          :class="{ active: activeRank === 0 }"
          @click="emit('select-rank', 0)"
        >
          <span class="step-num flat-num">0</span>
          <span class="step-info">
            <span class="step-name">Flat Sheet</span>
            <span class="step-meta">Unfolded base</span>
          </span>
        </button>

        <div v-for="s in steps" :key="s.stepNumber" class="step-branch">
          <div
            class="step-item"
            :class="{
              active: activeRank === s.rankIndex && selectedCreaseId === null,
              'active-parent': activeRank === s.rankIndex && selectedCreaseId !== null,
              done: activeRank > s.rankIndex,
              future: activeRank < s.rankIndex,
              'draw-target': !autoNextStep && drawTargetStep === s.stepNumber,
            }"
            @click="onClickStep(s)"
          >
            <span class="step-num" :class="`kind-${s.kind}`">
              {{ s.rankIndex }}
            </span>
            <span class="step-info">
              <span class="step-name">
                <span class="kind-tag" :class="`kind-${s.kind}`">
                  {{ s.kind === "valley" ? "V" : s.kind === "mountain" ? "M" : "V+M" }}
                </span>
                <span class="mono">{{ s.mixedAngles ? `${s.angleDeg}°*` : `${s.angleDeg}°` }}</span>
                <span v-if="s.symmetry !== 'none' && s.symmetry !== 'mixed'" class="sym-pill">
                  {{ SYM_LABELS[s.symmetry] }}
                </span>
              </span>
              <span class="step-meta">
                {{ s.creases.length }} {{ s.creases.length === 1 ? "line" : "lines" }}
                <template v-if="!autoNextStep && drawTargetStep === s.stepNumber"> · drawing here</template>
              </span>
            </span>
            <span class="step-actions" @click.stop>
              <button
                v-if="s.creases.length > 1"
                class="icon-btn expand-btn"
                :title="isStepExpanded(s) ? 'Collapse lines' : 'Show lines in step'"
                @click="toggleStepExpand(s)"
              >
                {{ isStepExpanded(s) ? "▾" : "▸" }}
              </button>
              <button
                class="icon-btn"
                :disabled="s.rankIndex <= 1"
                title="Move step earlier"
                @click="emit('move-step', s.stepNumber, -1)"
              >
                ↑
              </button>
              <button
                class="icon-btn"
                :disabled="s.rankIndex >= steps.length"
                title="Move step later"
                @click="emit('move-step', s.stepNumber, 1)"
              >
                ↓
              </button>
              <button
                class="icon-btn danger"
                title="Delete entire step"
                @click="emit('delete-step', s.stepNumber)"
              >
                ×
              </button>
            </span>
          </div>

          <!-- Nested lines directly under the step (click any line to edit it individually) -->
          <div v-if="isStepExpanded(s)" class="step-children">
            <div
              v-for="(c, idx) in s.creases"
              :key="c.id"
              class="line-row"
              :class="{ selected: activeRank === s.rankIndex && selectedCreaseId === c.id }"
              @click="onClickLine(s, c.id)"
            >
              <span class="kind-tag" :class="`kind-${c.kind}`">{{ c.kind === "valley" ? "V" : "M" }}</span>
              <span class="line-label">Line {{ idx + 1 }}</span>
              <span class="mono">{{ c.angleDeg }}°</span>
              <button
                class="icon-btn"
                title="Flip line M↔V"
                @click.stop="emit('flip-step-kind', s.stepNumber, c.id)"
              >
                ↔
              </button>
              <button
                class="icon-btn danger"
                title="Delete line"
                @click.stop="emit('delete-crease', c.id)"
              >
                ×
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Selected Step Live Editor -->
      <div v-if="activeStep" class="sp-inspector">
        <div class="insp-head">
          <span class="insp-title">
            Step {{ activeStep.rankIndex }}
            <span v-if="selectedCrease" class="insp-sub">· Line #{{ activeStep.creases.indexOf(selectedCrease) + 1 }}</span>
          </span>
          <button
            v-if="selectedCrease"
            class="link-btn"
            @click="emit('select-crease', null)"
          >
            All lines
          </button>
          <button
            v-else
            class="link-btn"
            :class="{ active: !autoNextStep && drawTargetStep === activeStep.stepNumber }"
            title="Append newly drawn lines into this step"
            @click="emit('set-draw-into-step', activeStep.stepNumber)"
          >
            + Draw here
          </button>
        </div>

        <!-- Live Fold Angle slider -->
        <div class="insp-field">
          <div class="row-between">
            <span class="label">Fold Angle (live)</span>
            <span class="mono angle-val">{{ inspectorAngle }}°</span>
          </div>
          <input
            type="range"
            min="15"
            max="180"
            step="5"
            :value="inspectorAngle"
            @input="onAngleInput"
          />
          <div class="quick-angles">
            <button
              v-for="ang in QUICK_ANGLES"
              :key="ang"
              :class="{ active: inspectorAngle === ang }"
              @click="emit('update-step-angle', activeStep.stepNumber, ang, selectedCrease?.id ?? null)"
            >
              {{ ang }}°
            </button>
          </div>
        </div>

        <!-- Kind (Valley / Mountain / Flip) -->
        <div class="insp-field">
          <span class="label">Direction</span>
          <div class="btn-row-3">
            <button
              class="btn-valley"
              :class="{ active: inspectorKind === 'valley' }"
              @click="emit('set-step-kind', activeStep.stepNumber, 'valley', selectedCrease?.id ?? null)"
            >
              Valley
            </button>
            <button
              class="btn-mountain"
              :class="{ active: inspectorKind === 'mountain' }"
              @click="emit('set-step-kind', activeStep.stepNumber, 'mountain', selectedCrease?.id ?? null)"
            >
              Mountain
            </button>
            <button
              title="Invert all M↔V in this step"
              @click="emit('flip-step-kind', activeStep.stepNumber, selectedCrease?.id ?? null)"
            >
              Flip ↔
            </button>
          </div>
        </div>

        <!-- Step Symmetry (when editable) -->
        <div v-if="activeStep.canEditSymmetry && !selectedCrease" class="insp-field">
          <span class="label">Symmetry</span>
          <div class="btn-row-3">
            <button
              v-for="sym in SYM_OPTIONS"
              :key="sym"
              :class="{ active: activeStep.symmetry === sym }"
              @click="emit('set-step-symmetry', activeStep.stepNumber, sym)"
            >
              {{ SYM_LABELS[sym] }}
            </button>
          </div>
        </div>
      </div>

      <!-- Empty / Flat starter card -->
      <div v-else class="sp-empty">
        <p v-if="steps.length === 0" class="empty-msg">
          Draw a crease on the sheet to create <strong>Step 1</strong>, or start from a blueprint:
        </p>
        <p v-else class="empty-msg">
          Sheet is unfolded. Click any step above to fold &amp; edit, or press <kbd>→</kbd>.
        </p>
        <div v-if="steps.length === 0" class="btn-row-3">
          <button @click="emit('load-blueprint', 'airplane')">Airplane</button>
          <button @click="emit('load-blueprint', 'waterbomb')">Waterbomb</button>
          <button @click="emit('load-blueprint', 'masu')">Masu Box</button>
        </div>
      </div>

      <!-- Compact workflow toggles -->
      <div class="sp-footer">
        <label class="check" title="Automatically advance to a new step after drawing">
          <input
            type="checkbox"
            :checked="autoNextStep"
            @change="emit('set-auto-next-step', ($event.target as HTMLInputElement).checked)"
          />
          <span>New step per stroke</span>
        </label>
        <label class="check" title="Fold immediately to the step you just drew">
          <input
            type="checkbox"
            :checked="autoFoldOnDraw"
            @change="emit('set-auto-fold-on-draw', ($event.target as HTMLInputElement).checked)"
          />
          <span>Fold on draw</span>
        </label>
      </div>
    </template>

    <!-- Physics Demo Mode (Miura, Triple, Quadruple, Single, Staged) -->
    <template v-else>
      <div class="sp-head">
        <div class="sp-title-row">
          <span class="sp-title">Demo Fold</span>
          <span class="sp-counter mono">
            {{
              Math.abs(foldActual - foldTarget) > 0.015
                ? `${Math.round(foldActual * 100)}% → ${Math.round(foldTarget * 100)}%`
                : `${Math.round(foldTarget * 100)}%`
            }}
          </span>
        </div>
      </div>
      <div class="sp-demo-body">
        <input
          type="range"
          min="0"
          max="1"
          step="0.005"
          :value="foldTarget"
          @input="emit('set-demo-fold', Number(($event.target as HTMLInputElement).value))"
        />
        <div class="btn-row-3">
          <button @click="emit('set-demo-fold', 0)">0%</button>
          <button @click="emit('set-demo-fold', 0.5)">50%</button>
          <button @click="emit('set-demo-fold', 1)">100%</button>
        </div>
        <label class="check">
          <input
            type="checkbox"
            :checked="autoFoldDemo"
            @change="emit('toggle-demo-autofold', ($event.target as HTMLInputElement).checked)"
          />
          <span>Auto-fold loop</span>
        </label>
      </div>
    </template>
  </aside>
</template>

<style scoped>
.steps-panel {
  position: fixed;
  top: 64px;
  left: 14px;
  z-index: 25;
  width: 274px;
  max-height: calc(100vh - 100px);
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  background: rgba(15, 20, 31, 0.86);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(148, 163, 184, 0.2);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
  font-size: 12px;
  user-select: none;
  overflow: hidden;
}

.sp-head {
  flex-shrink: 0;
  padding: 10px 12px 8px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.14);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.sp-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.sp-title {
  font-weight: 700;
  font-size: 13px;
  color: #f8fafc;
}

.sp-counter {
  font-size: 11px;
  color: #7dd3fc;
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.28);
  padding: 1px 7px;
  border-radius: 999px;
}

.sp-nav {
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  gap: 5px;
}

.sp-add {
  background: rgba(56, 189, 248, 0.16) !important;
  border-color: rgba(56, 189, 248, 0.4) !important;
  color: #bae6fd !important;
}

.sp-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.step-branch {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.step-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  text-align: left;
  padding: 6px 8px;
  border-radius: 8px;
  background: rgba(30, 41, 59, 0.42);
  border: 1px solid transparent;
  cursor: pointer;
  transition: background 0.12s, border-color 0.12s;
  color: #e2e8f0;
}

.step-item:hover {
  background: rgba(51, 65, 85, 0.6);
}

.step-item.active {
  background: rgba(56, 189, 248, 0.16);
  border-color: rgba(56, 189, 248, 0.55);
}

.step-item.active-parent {
  background: rgba(56, 189, 248, 0.09);
  border-color: rgba(56, 189, 248, 0.3);
}

.step-children {
  margin-left: 17px;
  padding-left: 9px;
  border-left: 1.5px solid rgba(148, 163, 184, 0.24);
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 2px;
  padding-bottom: 3px;
}

.expand-btn {
  opacity: 0.9;
}

.step-item.future {
  opacity: 0.62;
}

.step-item.draw-target {
  box-shadow: inset 2px 0 0 #fbbf24;
}

.step-num {
  width: 21px;
  height: 21px;
  border-radius: 999px;
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
  flex-shrink: 0;
  background: rgba(15, 23, 42, 0.9);
  border: 1.5px solid rgba(148, 163, 184, 0.4);
  color: #e2e8f0;
}

.step-num.kind-valley {
  border-color: #38bdf8;
  color: #7dd3fc;
}

.step-num.kind-mountain {
  border-color: #ff4d6d;
  color: #fda4af;
}

.step-num.kind-mixed {
  border-color: #c084fc;
  color: #e9d5ff;
}

.step-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.step-name {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
}

.step-meta {
  font-size: 10.5px;
  color: #94a3b8;
}

.kind-tag {
  font-size: 10px;
  font-weight: 700;
  padding: 0 4px;
  border-radius: 4px;
}

.kind-tag.kind-valley {
  background: rgba(56, 189, 248, 0.2);
  color: #7dd3fc;
}

.kind-tag.kind-mountain {
  background: rgba(255, 77, 109, 0.2);
  color: #fda4af;
}

.kind-tag.kind-mixed {
  background: rgba(192, 132, 252, 0.2);
  color: #e9d5ff;
}

.sym-pill {
  font-size: 10px;
  font-weight: 500;
  padding: 0 5px;
  border-radius: 4px;
  background: rgba(251, 191, 36, 0.14);
  color: #fde68a;
}

.step-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  opacity: 0;
  transition: opacity 0.12s;
}

.step-item:hover .step-actions,
.step-item.active .step-actions {
  opacity: 1;
}

.icon-btn {
  width: 20px;
  height: 20px;
  padding: 0;
  display: grid;
  place-items: center;
  font-size: 11px;
  border-radius: 5px;
  background: rgba(15, 23, 42, 0.7);
  border: 1px solid rgba(148, 163, 184, 0.2);
  color: #cbd5e1;
  cursor: pointer;
}

.icon-btn:hover:not(:disabled) {
  background: rgba(51, 65, 85, 0.95);
  color: #fff;
}

.icon-btn.danger:hover:not(:disabled) {
  background: rgba(220, 38, 38, 0.45);
  border-color: rgba(248, 113, 113, 0.6);
  color: #fecaca;
}

.sp-inspector {
  flex-shrink: 0;
  border-top: 1px solid rgba(148, 163, 184, 0.18);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  background: rgba(10, 15, 25, 0.45);
}

.insp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.insp-title {
  font-weight: 700;
  font-size: 12px;
  color: #f8fafc;
}

.insp-sub {
  font-weight: 500;
  color: #fbbf24;
}

.link-btn {
  background: none;
  border: 1px solid rgba(148, 163, 184, 0.22);
  color: #94a3b8;
  font-size: 10.5px;
  padding: 2px 6px;
  border-radius: 5px;
  cursor: pointer;
}

.link-btn:hover,
.link-btn.active {
  color: #fde68a;
  border-color: rgba(251, 191, 36, 0.5);
  background: rgba(251, 191, 36, 0.12);
}

.insp-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.row-between {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.label {
  color: #94a3b8;
  font-size: 10.5px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.angle-val {
  font-size: 12.5px;
  font-weight: 700;
  color: #7dd3fc;
}

input[type="range"] {
  width: 100%;
  accent-color: #38bdf8;
}

.quick-angles {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 4px;
}

.btn-row-3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 5px;
}

button {
  background: rgba(30, 41, 59, 0.85);
  color: #e2e8f0;
  border: 1px solid rgba(148, 163, 184, 0.22);
  border-radius: 6px;
  padding: 4px 6px;
  font-size: 11px;
  cursor: pointer;
}

button:hover:not(:disabled) {
  background: rgba(51, 65, 85, 0.95);
}

button.active {
  background: rgba(56, 189, 248, 0.22);
  border-color: rgba(56, 189, 248, 0.55);
  color: #e0f2fe;
}

button:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.btn-valley.active {
  background: rgba(56, 189, 248, 0.25);
  border-color: rgba(56, 189, 248, 0.65);
  color: #e0f2fe;
}

.btn-mountain.active {
  background: rgba(255, 77, 109, 0.25);
  border-color: rgba(255, 77, 109, 0.65);
  color: #ffe4e6;
}

.insp-lines {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.lines-toggle {
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: rgba(30, 41, 59, 0.5);
  font-size: 11px;
  color: #cbd5e1;
}

.lines-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-height: 110px;
  overflow-y: auto;
}

.line-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 6px;
  border-radius: 6px;
  background: rgba(30, 41, 59, 0.45);
  border: 1px solid transparent;
  cursor: pointer;
  font-size: 11px;
}

.line-row:hover {
  background: rgba(51, 65, 85, 0.6);
}

.line-row.selected {
  border-color: rgba(251, 191, 36, 0.6);
  background: rgba(251, 191, 36, 0.12);
}

.line-label {
  flex: 1;
  color: #cbd5e1;
}

.sp-empty {
  flex-shrink: 0;
  border-top: 1px solid rgba(148, 163, 184, 0.14);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.empty-msg {
  font-size: 11.5px;
  line-height: 1.45;
  color: #94a3b8;
}

.empty-msg strong {
  color: #e2e8f0;
}

.empty-msg kbd {
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(30, 41, 59, 0.9);
  border: 1px solid rgba(148, 163, 184, 0.3);
  color: #e2e8f0;
  font-size: 10.5px;
}

.sp-footer {
  flex-shrink: 0;
  border-top: 1px solid rgba(148, 163, 184, 0.14);
  padding: 7px 12px;
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
}

.sp-demo-body {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.check {
  display: flex;
  align-items: center;
  gap: 5px;
  color: #94a3b8;
  cursor: pointer;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
</style>

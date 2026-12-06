<script setup lang="ts">
import type { SymmetryMode } from "@miura/engine";

export type DrawTool = "axis" | "fold" | "bisector" | "flip" | "orbit";

defineProps<{
  drawTool: DrawTool;
  drawKind: "valley" | "mountain";
  drawFullLine: boolean;
  drawSymmetry: SymmetryMode;
  drawAngleDeg: number;
  hasCreases: boolean;
  foldThroughActive: boolean;
  foldActualPct: number;
}>();

const emit = defineEmits<{
  (e: "set-tool", tool: DrawTool): void;
  (e: "set-kind", kind: "valley" | "mountain"): void;
  (e: "set-full-line", full: boolean): void;
  (e: "set-symmetry", sym: SymmetryMode): void;
  (e: "undo"): void;
  (e: "clear"): void;
}>();

const SYM_OPTIONS: readonly { id: SymmetryMode; label: string }[] = [
  { id: "none", label: "Off" },
  { id: "mirrorX", label: "Mir X" },
  { id: "mirrorZ", label: "Mir Z" },
  { id: "quad", label: "Quad" },
  { id: "d4", label: "8-Way" },
  { id: "radial4", label: "Rad 4" },
];

const TOOL_HINTS: Record<DrawTool, string> = {
  axis: "Drag crease axis · Alt = free angle · Right-drag = orbit",
  fold: "Drag point A → target B to fold onto it (Axiom 2)",
  bisector: "Click 2 edges to construct their angle bisector (Axiom 3)",
  flip: "Click any crease to flip M↔V · Shift+click deletes",
  orbit: "Left-drag to orbit 3D camera · Shift+drag to pan",
};
</script>

<template>
  <div class="dock-wrap" data-ui>
    <div v-if="foldThroughActive" class="dock-pill info">
      3D Fold-Through active ({{ foldActualPct }}%) — drawing slices all stacked layers with automatic M/V parity
    </div>
    <div v-else class="dock-pill">
      {{ TOOL_HINTS[drawTool] }}
    </div>

    <div class="dock">
      <div class="dock-seg">
        <button :class="{ active: drawTool === 'axis' }" @click="emit('set-tool', 'axis')">Axis</button>
        <button :class="{ active: drawTool === 'fold' }" @click="emit('set-tool', 'fold')">Fold A→B</button>
        <button :class="{ active: drawTool === 'bisector' }" @click="emit('set-tool', 'bisector')">Bisector</button>
        <button :class="{ active: drawTool === 'flip' }" @click="emit('set-tool', 'flip')">Flip</button>
        <button :class="{ active: drawTool === 'orbit' }" @click="emit('set-tool', 'orbit')">Orbit</button>
      </div>

      <div class="dock-sep" />

      <div class="dock-seg">
        <button
          class="btn-valley"
          :class="{ active: drawKind === 'valley' }"
          title="Valley fold (V)"
          @click="emit('set-kind', 'valley')"
        >
          Valley
        </button>
        <button
          class="btn-mountain"
          :class="{ active: drawKind === 'mountain' }"
          title="Mountain fold (M)"
          @click="emit('set-kind', 'mountain')"
        >
          Mountain
        </button>
      </div>

      <template v-if="drawTool === 'axis'">
        <div class="dock-sep" />
        <div class="dock-seg">
          <button :class="{ active: drawFullLine }" @click="emit('set-full-line', true)">Full</button>
          <button :class="{ active: !drawFullLine }" @click="emit('set-full-line', false)">Seg</button>
        </div>
      </template>

      <div class="dock-sep" />

      <select
        class="dock-select"
        :value="drawSymmetry"
        title="Symmetry mode for new strokes"
        @change="emit('set-symmetry', ($event.target as HTMLSelectElement).value as SymmetryMode)"
      >
        <option v-for="s in SYM_OPTIONS" :key="s.id" :value="s.id">Sym: {{ s.label }}</option>
      </select>

      <div class="dock-sep" />

      <div class="dock-group">
        <button class="dock-btn" :disabled="!hasCreases" title="Undo last stroke (Ctrl+Z)" @click="emit('undo')">Undo</button>
        <button class="dock-btn danger" :disabled="!hasCreases" title="Clear all creases" @click="emit('clear')">Clear</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dock-wrap {
  position: fixed;
  bottom: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 25;
  width: max-content;
  max-width: calc(100vw - 220px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  user-select: none;
}

.dock-pill {
  font-size: 11px;
  color: #94a3b8;
  background: rgba(15, 20, 31, 0.78);
  backdrop-filter: blur(8px);
  border: 1px solid rgba(148, 163, 184, 0.16);
  border-radius: 999px;
  padding: 3px 12px;
  white-space: nowrap;
}

.dock-pill.info {
  color: #bae6fd;
  background: rgba(14, 116, 144, 0.35);
  border-color: rgba(56, 189, 248, 0.45);
}

.dock {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 9px;
  border-radius: 12px;
  background: rgba(15, 20, 31, 0.88);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(148, 163, 184, 0.22);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.42);
  font-size: 12px;
}

.dock-seg {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.65);
  border: 1px solid rgba(148, 163, 184, 0.14);
}

.dock-group {
  display: flex;
  align-items: center;
  gap: 4px;
}

.dock-sep {
  width: 1px;
  height: 18px;
  background: rgba(148, 163, 184, 0.2);
}

.dock-seg button,
.dock-btn {
  background: transparent;
  color: #cbd5e1;
  border: 0;
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 11.5px;
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}

.dock-btn {
  background: rgba(30, 41, 59, 0.78);
  border: 1px solid rgba(148, 163, 184, 0.18);
}

.dock-seg button:hover:not(:disabled),
.dock-btn:hover:not(:disabled) {
  background: rgba(51, 65, 85, 0.9);
  color: #f8fafc;
}

.dock-seg button.active {
  background: rgba(56, 189, 248, 0.24);
  color: #e0f2fe;
}

.dock-seg .btn-valley.active {
  background: rgba(56, 189, 248, 0.28);
  color: #e0f2fe;
}

.dock-seg .btn-mountain.active {
  background: rgba(255, 77, 109, 0.28);
  color: #ffe4e6;
}

.dock-btn.danger:hover:not(:disabled) {
  background: rgba(220, 38, 38, 0.4);
  border-color: rgba(248, 113, 113, 0.5);
  color: #fecaca;
}

button:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.dock-select {
  background: rgba(30, 41, 59, 0.9);
  color: #f1f5f9;
  border: 1px solid rgba(148, 163, 184, 0.22);
  border-radius: 7px;
  padding: 4px 7px;
  font-size: 11.5px;
  cursor: pointer;
}
</style>

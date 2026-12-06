<script setup lang="ts">
export interface OverlayLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: "valley" | "mountain";
  step?: number;
  primary?: boolean;
  hovered?: boolean;
  selected?: boolean;
  dimmed?: boolean;
}

export interface OverlayArrow {
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  x2: number;
  y2: number;
  kind: "valley" | "mountain";
}

export interface OverlayPoint {
  x: number;
  y: number;
  snapped?: boolean;
}

defineProps<{
  width: number;
  height: number;
  visible: boolean;
  symmetryGuides: readonly { x1: number; y1: number; x2: number; y2: number }[];
  committedLines: readonly OverlayLine[];
  previewLines: readonly OverlayLine[];
  foldArrow: OverlayArrow | null;
  snapPoints: readonly OverlayPoint[];
  cursorPoint: OverlayPoint | null;
  selectedEdgeLine: { x1: number; y1: number; x2: number; y2: number } | null;
}>();
</script>

<template>
  <svg
    v-if="visible && width > 0 && height > 0"
    class="crease-overlay"
    :viewBox="`0 0 ${width} ${height}`"
    :width="width"
    :height="height"
  >
    <defs>
      <marker id="arrow-valley" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#38bdf8" />
      </marker>
      <marker id="arrow-mountain" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#fb7185" />
      </marker>
    </defs>

    <!-- Subtle symmetry axis hairlines -->
    <g v-if="symmetryGuides.length > 0" opacity="0.32">
      <line
        v-for="(g, i) in symmetryGuides"
        :key="`sym-${i}`"
        :x1="g.x1"
        :y1="g.y1"
        :x2="g.x2"
        :y2="g.y2"
        stroke="#fbbf24"
        stroke-width="1"
        stroke-dasharray="3 4"
      />
    </g>

    <!-- Snap anchor dots -->
    <g v-if="snapPoints.length > 0" opacity="0.45">
      <circle
        v-for="(pt, i) in snapPoints"
        :key="`sp-${i}`"
        :cx="pt.x"
        :cy="pt.y"
        r="2.4"
        fill="#cbd5e1"
      />
    </g>

    <!-- Committed Yoshizawa-Randlett crease lines (blue dashed Valley, red dash-dot-dot Mountain) -->
    <g>
      <template v-for="(ln, i) in committedLines" :key="`cl-${i}`">
        <line
          v-if="ln.hovered || ln.selected"
          :x1="ln.x1"
          :y1="ln.y1"
          :x2="ln.x2"
          :y2="ln.y2"
          :stroke="ln.hovered ? '#fbbf24' : ln.kind === 'valley' ? '#38bdf8' : '#ff4d6d'"
          :stroke-width="ln.hovered ? 8.5 : 7.5"
          stroke-linecap="round"
          :opacity="ln.hovered ? 0.55 : 0.38"
        />
        <!-- Crisp dark halo under every crease so lines pop on Vermilion, Indigo & white -->
        <line
          :x1="ln.x1"
          :y1="ln.y1"
          :x2="ln.x2"
          :y2="ln.y2"
          stroke="rgba(15, 23, 42, 0.78)"
          :stroke-width="ln.hovered || ln.selected ? 5.2 : 4.2"
          :stroke-dasharray="ln.kind === 'valley' ? '8 5' : '10 3 2.5 3 2.5 3'"
          :opacity="ln.dimmed ? 0.42 : 1"
          stroke-linecap="round"
        />
        <line
          :x1="ln.x1"
          :y1="ln.y1"
          :x2="ln.x2"
          :y2="ln.y2"
          :stroke="ln.kind === 'valley' ? '#38bdf8' : '#ff4d6d'"
          :stroke-width="ln.hovered || ln.selected ? 3.4 : 2.5"
          :stroke-dasharray="ln.kind === 'valley' ? '8 5' : '10 3 2.5 3 2.5 3'"
          :opacity="ln.dimmed ? 0.48 : 1"
          stroke-linecap="round"
        />
        <!-- Step number badge on primary stroke -->
        <g
          v-if="ln.primary && ln.step !== undefined"
          :transform="`translate(${(ln.x1 + ln.x2) * 0.5}, ${(ln.y1 + ln.y2) * 0.5})`"
          :opacity="ln.dimmed ? 0.52 : 1"
        >
          <circle
            :r="ln.selected ? 10 : 8.5"
            :fill="ln.selected ? (ln.kind === 'valley' ? '#0284c7' : '#e11d48') : 'rgba(15, 23, 42, 0.92)'"
            :stroke="ln.selected ? '#f8fafc' : ln.kind === 'valley' ? '#38bdf8' : '#ff4d6d'"
            :stroke-width="ln.selected ? 1.8 : 1.4"
          />
          <text text-anchor="middle" dominant-baseline="central" font-size="10" font-weight="700" fill="#f8fafc">
            {{ ln.step }}
          </text>
        </g>
      </template>
    </g>

    <!-- Selected first edge for Angle Bisector tool -->
    <line
      v-if="selectedEdgeLine"
      :x1="selectedEdgeLine.x1"
      :y1="selectedEdgeLine.y1"
      :x2="selectedEdgeLine.x2"
      :y2="selectedEdgeLine.y2"
      stroke="#fbbf24"
      stroke-width="4.5"
      stroke-linecap="round"
    />

    <!-- Live preview crease lines (including symmetry ghosts!) -->
    <g v-if="previewLines.length > 0">
      <template v-for="(ln, i) in previewLines" :key="`pv-${i}`">
        <line
          :x1="ln.x1"
          :y1="ln.y1"
          :x2="ln.x2"
          :y2="ln.y2"
          stroke="rgba(15, 23, 42, 0.75)"
          :stroke-width="ln.primary ? 5.5 : 4"
          :stroke-dasharray="ln.kind === 'valley' ? '8 5' : '10 3 2.5 3 2.5 3'"
          :opacity="ln.primary ? 0.9 : 0.6"
          stroke-linecap="round"
        />
        <line
          :x1="ln.x1"
          :y1="ln.y1"
          :x2="ln.x2"
          :y2="ln.y2"
          :stroke="ln.kind === 'valley' ? '#7dd3fc' : '#fda4af'"
          :stroke-width="ln.primary ? 3.4 : 2.4"
          :stroke-dasharray="ln.kind === 'valley' ? '8 5' : '10 3 2.5 3 2.5 3'"
          :opacity="ln.primary ? 1.0 : 0.78"
          stroke-linecap="round"
        />
      </template>
    </g>

    <!-- Yoshizawa-Randlett origami fold arrow (A -> B or perpendicular axis arrow) -->
    <path
      v-if="foldArrow"
      :d="`M ${foldArrow.x1} ${foldArrow.y1} Q ${foldArrow.cx} ${foldArrow.cy} ${foldArrow.x2} ${foldArrow.y2}`"
      fill="none"
      :stroke="foldArrow.kind === 'valley' ? '#38bdf8' : '#fb7185'"
      stroke-width="2.4"
      stroke-linecap="round"
      :marker-end="foldArrow.kind === 'valley' ? 'url(#arrow-valley)' : 'url(#arrow-mountain)'"
    />

    <!-- Active cursor / magnetic snap reticle -->
    <g v-if="cursorPoint">
      <circle
        :cx="cursorPoint.x"
        :cy="cursorPoint.y"
        :r="cursorPoint.snapped ? 7 : 4.5"
        fill="none"
        :stroke="cursorPoint.snapped ? '#38bdf8' : '#e2e8f0'"
        stroke-width="1.8"
      />
      <circle
        :cx="cursorPoint.x"
        :cy="cursorPoint.y"
        r="2"
        :fill="cursorPoint.snapped ? '#38bdf8' : '#f8fafc'"
      />
    </g>
  </svg>
</template>

<style scoped>
.crease-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 5;
}
</style>

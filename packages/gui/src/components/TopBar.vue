<script setup lang="ts">
export interface PresetOption {
  id: string;
  label: string;
  group: "studio" | "demo";
}

defineProps<{
  selectedSource: string;
  presets: readonly PresetOption[];
  supportMode: "free" | "table" | "pin" | "table-pin";
  theme: 0 | 1 | 2;
  showCreases: boolean;
  isPaused: boolean;
}>();

const emit = defineEmits<{
  (e: "select-source", id: string): void;
  (e: "set-support", mode: "free" | "table" | "pin" | "table-pin"): void;
  (e: "set-theme", theme: 0 | 1 | 2): void;
  (e: "toggle-creases"): void;
  (e: "toggle-pause"): void;
  (e: "reset"): void;
  (e: "view-top"): void;
  (e: "view-3d"): void;
}>();
</script>

<template>
  <header class="topbar" data-ui>
    <div class="tb-group tb-brand">
      <span class="tb-logo">miura-ori</span>
      <select
        class="tb-select"
        :value="selectedSource"
        title="Choose Origami Studio blueprint or physics demo"
        @change="emit('select-source', ($event.target as HTMLSelectElement).value)"
      >
        <optgroup label="Origami Studio">
          <option v-for="p in presets.filter((x) => x.group === 'studio')" :key="p.id" :value="p.id">
            {{ p.label }}
          </option>
        </optgroup>
        <optgroup label="Physics Demos">
          <option v-for="p in presets.filter((x) => x.group === 'demo')" :key="p.id" :value="p.id">
            {{ p.label }}
          </option>
        </optgroup>
      </select>
    </div>

    <div class="tb-sep" />

    <div class="tb-group" title="Camera view">
      <button class="tb-btn" @click="emit('view-top')">Top</button>
      <button class="tb-btn" @click="emit('view-3d')">3D</button>
    </div>

    <div class="tb-sep" />

    <div class="tb-group tb-seg" title="Support & gravity mode">
      <button :class="{ active: supportMode === 'table' }" @click="emit('set-support', 'table')">Table</button>
      <button :class="{ active: supportMode === 'free' }" @click="emit('set-support', 'free')">Free</button>
      <button :class="{ active: supportMode === 'pin' }" @click="emit('set-support', 'pin')">Pin</button>
      <button :class="{ active: supportMode === 'table-pin' }" @click="emit('set-support', 'table-pin')">Table+Pin</button>
    </div>

    <div class="tb-sep" />

    <div class="tb-group">
      <button class="tb-btn" :class="{ active: showCreases }" title="Toggle M/V crease lines" @click="emit('toggle-creases')">
        M/V
      </button>
      <div class="tb-swatches" title="Paper color theme">
        <button class="swatch s-indigo" :class="{ active: theme === 0 }" title="Indigo" @click="emit('set-theme', 0)" />
        <button class="swatch s-vermilion" :class="{ active: theme === 1 }" title="Vermilion" @click="emit('set-theme', 1)" />
        <button class="swatch s-sage" :class="{ active: theme === 2 }" title="Sage" @click="emit('set-theme', 2)" />
      </div>
    </div>

    <div class="tb-sep" />

    <div class="tb-group">
      <button class="tb-btn" :class="{ active: isPaused }" @click="emit('toggle-pause')">
        {{ isPaused ? "▶ Play" : "❚❚ Pause" }}
      </button>
      <button class="tb-btn" title="Reset sheet to flat" @click="emit('reset')">Reset</button>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  position: fixed;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 30;
  width: max-content;
  max-width: calc(100vw - 24px);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 12px;
  background: rgba(15, 20, 31, 0.86);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(148, 163, 184, 0.2);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.38);
  font-size: 12px;
  user-select: none;
}

.tb-group {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.tb-brand {
  gap: 8px;
}

.tb-logo {
  font-weight: 700;
  font-size: 13px;
  letter-spacing: 0.03em;
  color: #f8fafc;
  padding-left: 2px;
}

.tb-select {
  background: rgba(30, 41, 59, 0.92);
  color: #f1f5f9;
  border: 1px solid rgba(148, 163, 184, 0.25);
  border-radius: 7px;
  padding: 4px 8px;
  font-size: 12px;
  cursor: pointer;
}

.tb-sep {
  width: 1px;
  height: 18px;
  background: rgba(148, 163, 184, 0.2);
  flex-shrink: 0;
}

.tb-btn,
.tb-seg button {
  background: rgba(30, 41, 59, 0.72);
  color: #cbd5e1;
  border: 1px solid rgba(148, 163, 184, 0.18);
  border-radius: 7px;
  padding: 4px 8px;
  font-size: 11.5px;
  cursor: pointer;
  transition: background 0.12s, border-color 0.12s, color 0.12s;
}

.tb-btn:hover,
.tb-seg button:hover {
  background: rgba(51, 65, 85, 0.9);
  color: #f8fafc;
}

.tb-btn.active,
.tb-seg button.active {
  background: rgba(56, 189, 248, 0.22);
  border-color: rgba(56, 189, 248, 0.55);
  color: #e0f2fe;
}

.tb-seg {
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.65);
  border: 1px solid rgba(148, 163, 184, 0.14);
}

.tb-seg button {
  border: 0;
  background: transparent;
  padding: 3px 7px;
  border-radius: 6px;
}

.tb-swatches {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0 3px;
}

.swatch {
  width: 15px;
  height: 15px;
  border-radius: 999px;
  border: 2px solid rgba(255, 255, 255, 0.22);
  cursor: pointer;
  padding: 0;
  transition: transform 0.12s, border-color 0.12s;
}

.swatch:hover {
  transform: scale(1.15);
}

.swatch.active {
  border-color: #f8fafc;
  box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.45);
}

.s-indigo {
  background: #4f7ec9;
}

.s-vermilion {
  background: #e1654c;
}

.s-sage {
  background: #5ba382;
}
</style>

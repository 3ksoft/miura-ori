import { after, before, test } from "node:test";
import { OrigamiEngine } from "../simulation";

const filters = (process.env.MIURA_TEST_FILTER ?? "").split("\n").filter(Boolean);

/** Must stay referenced for the entire run so GC does not free Dawn's native GPU instance. */
let gpu: GPU | undefined;

async function createDawnDevice(): Promise<GPUDevice> {
  const { create, globals } = await import("webgpu");
  Object.assign(globalThis, globals);
  gpu ??= create([]);
  const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) {
    throw new Error("Dawn returned no WebGPU adapter — missing libvulkan.so.1 on LD_LIBRARY_PATH?");
  }
  const requiredFeatures: GPUFeatureName[] = adapter.features.has("timestamp-query") ? ["timestamp-query"] : [];
  return adapter.requestDevice({ requiredFeatures });
}

export interface PhysicsTest {
  name: string;
  fn: (engine: OrigamiEngine, device: GPUDevice) => Promise<void>;
}

export function registerSuite(tests: readonly PhysicsTest[]): void {
  const selected = filters.length ? tests.filter((t) => filters.some((f) => t.name.includes(f))) : tests;
  if (selected.length === 0) return;

  let device: GPUDevice;
  let engine: OrigamiEngine;
  const gpuErrors: string[] = [];

  before(async () => {
    device = await createDawnDevice();
    device.addEventListener("uncapturederror", (event) => {
      gpuErrors.push((event as GPUUncapturedErrorEvent).error.message);
    });
    engine = new OrigamiEngine();
    await engine.init(device);
  });

  after(() => {
    engine?.destroy();
    device?.destroy();
  });

  for (const t of selected) {
    test(t.name, async () => {
      gpuErrors.length = 0;
      await t.fn(engine, device);
      await device.queue.onSubmittedWorkDone();
      if (gpuErrors.length > 0) {
        throw new Error(`WebGPU validation errors (${gpuErrors.length}):\n${[...new Set(gpuErrors)].join("\n")}`);
      }
    });
  }
}

import path from "node:path";
import { gpuEnv } from "./gpuEnv";

const ENGINE_ROOT = path.resolve(import.meta.dir, "..");
const OUT_DIR = path.resolve(ENGINE_ROOT, "node_modules/.cache/miura-tests");
const SUITE_ENTRY = path.join(ENGINE_ROOT, "src/testing/physics.suite.ts");

const filters = process.argv.slice(2);

const built = await Bun.build({
  entrypoints: [SUITE_ENTRY],
  outdir: OUT_DIR,
  naming: "physics.[ext]",
  target: "node",
  format: "esm",
  external: ["webgpu"],
});

if (!built.success) {
  for (const log of built.logs) console.error(log);
  process.exit(1);
}

const env = { ...gpuEnv(), MIURA_TEST_FILTER: filters.join("\n") };
const nodeBin = process.env.NODE_BIN ?? "node";

const run = Bun.spawn([nodeBin, "--test-force-exit", built.outputs[0]!.path], {
  env,
  stdout: "inherit",
  stderr: "inherit",
});

process.exit(await run.exited);

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { artifactReport } from "@sandblaster/core/report";
import { defineOrigami } from "../src/definition";
import { INCLUDE_NAMES, SHADER_NAMES } from "../src/layout";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const shaderDir = resolve(root, "src/shaders");
const output = resolve(root, "src/miura.artifact.generated.ts");

const readNamed = async <K extends string>(dir: string, names: readonly K[]) =>
  Object.fromEntries(
    await Promise.all(
      names.map(async (name) => [name, await readFile(resolve(dir, `${name}.wgsl`), "utf8")] as const),
    ),
  ) as Record<K, string>;

const sources = await readNamed(shaderDir, SHADER_NAMES);
const includes = await readNamed(resolve(shaderDir, "includes"), INCLUDE_NAMES);
const { engine } = defineOrigami({ sources, includes });
const artifact = engine.serialize(engine.link());

await writeFile(
  output,
  `// THIS FILE IS AUTO-GENERATED - DO NOT EDIT\n\nexport const miuraArtifact = ${JSON.stringify(artifact)} as const;\n`,
);
console.log(`[miura/engine] artifact ${artifact.length} B -> ${output}`);

const reportDir = resolve(root, "report");
await mkdir(reportDir, { recursive: true });
await writeFile(resolve(reportDir, "artifact.json"), JSON.stringify(JSON.parse(artifact), null, 2));
await writeFile(resolve(reportDir, "artifact.html"), artifactReport(artifact, { title: "miura-ori" }));
console.log(`[miura/engine] report -> ${reportDir}/artifact.{html,json}`);

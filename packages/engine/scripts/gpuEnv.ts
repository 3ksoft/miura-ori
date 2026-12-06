import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const OPENGL_DRIVER_LIB = "/run/opengl-driver/lib";
const NVIDIA_ICD = "/run/opengl-driver/share/vulkan/icd.d/nvidia_icd.json";
const CACHE_FILE = path.resolve(import.meta.dir, "../node_modules/.cache/miura-gpu/vulkan-loader");

const hasLoader = (dir: string) => existsSync(path.join(dir, "libvulkan.so.1"));

function nixVulkanLoaderLib(): string | undefined {
  try {
    const cached = readFileSync(CACHE_FILE, "utf8").trim();
    if (hasLoader(cached)) return cached;
  } catch {}
  const built = Bun.spawnSync(["nix", "build", "--no-link", "--print-out-paths", "nixpkgs#vulkan-loader"], {
    stderr: "pipe",
  });
  const lib = path.join(built.stdout.toString().trim(), "lib");
  if (built.exitCode !== 0 || !hasLoader(lib)) return undefined;
  mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
  writeFileSync(CACHE_FILE, lib);
  return lib;
}

/**
 * On NixOS, after `nixos-rebuild switch` without a reboot, `/run/opengl-driver` can point to
 * a newer NVIDIA userspace than the running kernel module in `/proc/driver/nvidia/version`.
 * If so, look up the matching booted `nvidia-x11-<version>` ICD in `/nix/store`.
 */
function resolveNvidiaDriver(): { icd: string; lib: string } | undefined {
  if (!existsSync(NVIDIA_ICD)) return undefined;
  try {
    const procVer = readFileSync("/proc/driver/nvidia/version", "utf8");
    const match = procVer.match(/Kernel Module\s+([0-9.]+)/);
    const kernelVer = match?.[1];
    if (kernelVer) {
      const currentIcd = readFileSync(NVIDIA_ICD, "utf8");
      if (!currentIcd.includes(`nvidia-x11-${kernelVer}`)) {
        const suffix = `-nvidia-x11-${kernelVer}`;
        for (const entry of readdirSync("/nix/store")) {
          if (!entry.endsWith(suffix)) continue;
          const base = path.join("/nix/store", entry);
          const icd = path.join(base, "share/vulkan/icd.d/nvidia_icd.json");
          const lib = path.join(base, "lib");
          if (existsSync(icd) && existsSync(lib)) {
            return { icd, lib };
          }
        }
      }
    }
  } catch {}
  return { icd: NVIDIA_ICD, lib: OPENGL_DRIVER_LIB };
}

export function gpuEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...base };
  const dirs = (env.LD_LIBRARY_PATH ?? "").split(":").filter(Boolean);
  if (!dirs.some(hasLoader)) {
    const lib = nixVulkanLoaderLib();
    if (!lib) {
      console.warn("[gpu] libvulkan.so.1 not found — run inside `nix develop` or set LD_LIBRARY_PATH");
    } else {
      dirs.push(lib);
    }
  }
  const nvidia = resolveNvidiaDriver();
  const driverLib = nvidia?.lib ?? OPENGL_DRIVER_LIB;
  if (existsSync(driverLib) && !dirs.includes(driverLib)) {
    dirs.unshift(driverLib);
  }
  env.LD_LIBRARY_PATH = dirs.join(":");
  if (!env.VK_ICD_FILENAMES && !env.VK_DRIVER_FILES && nvidia) {
    env.VK_ICD_FILENAMES = nvidia.icd;
    env.VK_DRIVER_FILES = nvidia.icd;
  }
  return env;
}

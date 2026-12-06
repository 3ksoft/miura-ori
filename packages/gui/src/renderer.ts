import { Sandblaster } from "@sandblaster/core";
import { LIMITS, type OrigamiEngine } from "@miura/engine";
import { $ } from "@miura/schema";
import type { OrbitCamera } from "./camera";

export interface RenderOptions {
  showCreases: boolean;
  showWireframe: boolean;
  theme: 0 | 1 | 2;
  tableFloor?: boolean;
}

/**
 * Zero-copy WebGPU 3D renderer built with Sandblaster on the same `@miura/schema` scope.
 * Adopts the physics engine's live `verts`, `tris`, and `edges` GPUBuffers directly —
 * no CPU readback needed to render each frame.
 */
export class OrigamiRenderer {
  private readonly engine = Sandblaster.create($, { codec: "jit" });
  private device!: GPUDevice;
  private context!: GPUCanvasContext;
  private format!: GPUTextureFormat;
  private depthTex: GPUTexture | null = null;
  private depthW = 0;
  private depthH = 0;

  private cameraBuf: any;
  private paperProgram: any;
  private edgeProgram: any;
  private gridProgram: any;

  constructor(private readonly origami: OrigamiEngine) {}

  async init(canvas: HTMLCanvasElement): Promise<void> {
    this.device = this.origami.gpuDevice;
    const ctx = canvas.getContext("webgpu");
    if (!ctx) {
      throw new Error("Could not acquire WebGPU canvas context");
    }
    this.context = ctx;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({
      device: this.device,
      format: this.format,
      alphaMode: "opaque",
    });

    const verts = this.engine.buffer(this.engine.type("Vertex"), {
      label: "render-verts",
      count: LIMITS.MAX_VERTS,
      buffer: this.origami.buffers.verts.gpu,
    });
    const tris = this.engine.buffer(this.engine.type("Tri"), {
      label: "render-tris",
      count: LIMITS.MAX_TRIS,
      buffer: this.origami.buffers.tris.gpu,
    });
    const edges = this.engine.buffer(this.engine.type("Edge"), {
      label: "render-edges",
      count: LIMITS.MAX_EDGES,
      buffer: this.origami.buffers.edges.gpu,
    });
    this.cameraBuf = this.engine.buffer(this.engine.type("RenderCamera"), {
      label: "render-camera",
    });

    const read = (resource: any) => ({ resource, buffer: { type: "read-only-storage" as const } });
    const uniform = (resource: any) => ({ resource, buffer: { type: "uniform" as const } });

    this.paperProgram = this.engine.render({
      label: "paper",
      resources: {
        camera: uniform(this.cameraBuf),
        verts: read(verts),
        tris: read(tris),
      },
      vertex: {
        params: this.engine.type({ vertexIndex: "vertex_index" }),
        returns: this.engine.type({
          position: "builtin_position",
          worldPos: "location0_vec3f",
          normal: "location1_vec3f",
          uv: "location2_vec2f",
        }),
        code: /* wgsl */ `
          let tri = tris[vertexIndex / 3u];
          let k = vertexIndex % 3u;
          let va = verts[tri.a];
          let vb = verts[tri.b];
          let vc = verts[tri.c];
          let n = normalize(cross(vb.pos - va.pos, vc.pos - va.pos));
          var pos = va.pos;
          var uv = va.uv;
          if (k == 1u) {
            pos = vb.pos;
            uv = vb.uv;
          } else if (k == 2u) {
            pos = vc.pos;
            uv = vc.uv;
          }
          let vp = mat4x4f(camera.viewProj[0], camera.viewProj[1], camera.viewProj[2], camera.viewProj[3]);
          out.position = vp * vec4f(pos, 1.0);
          out.worldPos = pos;
          out.normal = n;
          out.uv = uv;
        `,
      },
      fragment: {
        params: this.engine.type({
          worldPos: "location0_vec3f",
          normal: "location1_vec3f",
          uv: "location2_vec2f",
          frontFacing: "front_facing",
        }),
        returns: this.engine.type({ color: "location0_vec4f" }),
        code: /* wgsl */ `
          var n = normalize(normal);
          if (!frontFacing) {
            n = -n;
          }
          let viewDir = normalize(camera.eye - worldPos);
          let keyDir = normalize(camera.lightDir);
          let fillDir = normalize(vec3f(-0.65, 0.35, -0.55));
          let halfVec = normalize(keyDir + viewDir);

          // Subtle paper fiber grain from 2D sheet UV.
          let grain = sin(uv.x * 190.0) * sin(uv.y * 190.0) * 0.014;

          // Front (colored kami) vs back (warm ivory cream).
          let theme = camera.mode & 3u;
          var frontCol = vec3f(0.19, 0.36, 0.68); // Indigo
          if (theme == 1u) {
            frontCol = vec3f(0.82, 0.27, 0.22);   // Vermilion
          } else if (theme == 2u) {
            frontCol = vec3f(0.20, 0.56, 0.44);   // Sage
          }
          let backCol = vec3f(0.93, 0.90, 0.84);
          let baseCol = select(backCol, frontCol, frontFacing) + vec3f(grain);

          let diffKey = max(dot(n, keyDir), 0.0);
          let diffFill = max(dot(n, fillDir), 0.0);
          let hemi = 0.5 + 0.5 * n.y;
          let spec = pow(max(dot(n, halfVec), 0.0), 28.0) * 0.08;
          let rim = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0) * 0.12;

          let ambient = mix(vec3f(0.16, 0.19, 0.25), vec3f(0.32, 0.35, 0.42), hemi);
          let lit = baseCol * (ambient + diffKey * vec3f(0.86, 0.84, 0.80) + diffFill * vec3f(0.26, 0.30, 0.38))
                  + vec3f(spec + rim);

          // Gentle gamma-aware tone map.
          let mapped = lit / (lit + vec3f(0.22)) * 1.16;
          out.color = vec4f(clamp(mapped, vec3f(0.0), vec3f(1.0)), 1.0);
        `,
        targets: [{ format: this.format }],
      },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: true,
        depthCompare: "less",
      },
    });

    this.edgeProgram = this.engine.render({
      label: "edges",
      resources: {
        camera: uniform(this.cameraBuf),
        verts: read(verts),
        edges: read(edges),
      },
      vertex: {
        params: this.engine.type({ vertexIndex: "vertex_index" }),
        returns: this.engine.type({
          position: "builtin_position",
          edgeKind: "flat3_u32",
        }),
        code: /* wgsl */ `
          let e = edges[vertexIndex / 2u];
          let k = vertexIndex % 2u;
          let pos = select(verts[e.b].pos, verts[e.a].pos, k == 0u);
          let showFlat = camera.creaseOpacity > 1.5;
          let showCreases = camera.creaseOpacity > 0.5;
          var visible = false;
          if (e.broken == 0u) {
            if (e.kind == 2u || e.kind == 3u) {
              visible = showCreases;
            } else if (e.kind == 1u) {
              visible = showCreases || showFlat;
            } else {
              visible = showFlat;
            }
          }
          let vp = mat4x4f(camera.viewProj[0], camera.viewProj[1], camera.viewProj[2], camera.viewProj[3]);
          var clip = vp * vec4f(pos, 1.0);
          clip.z = clip.z - 0.00003 * clip.w;
          out.position = select(vec4f(2.0, 2.0, 2.0, 1.0), clip, visible);
          out.edgeKind = e.kind;
        `,
      },
      fragment: {
        params: this.engine.type({ edgeKind: "flat3_u32" }),
        returns: this.engine.type({ color: "location0_vec4f" }),
        code: /* wgsl */ `
          let theme = camera.mode & 3u;
          if (edgeKind == 2u) {
            // Mountain: high-contrast deep crimson on Vermilion red paper, vibrant coral-red otherwise.
            if (theme == 1u) {
              out.color = vec4f(0.55, 0.02, 0.08, 1.0);
            } else {
              out.color = vec4f(1.0, 0.24, 0.30, 1.0);
            }
          } else if (edgeKind == 3u) {
            // Valley: electric cyan (pops cleanly on Indigo, Vermilion, Sage & white).
            out.color = vec4f(0.08, 0.86, 1.0, 1.0);
          } else if (edgeKind == 1u) {
            out.color = vec4f(0.08, 0.12, 0.18, 0.92); // Sheet border
          } else {
            out.color = vec4f(0.65, 0.72, 0.82, 0.36); // Flat wireframe
          }
        `,
        targets: [
          {
            format: this.format,
            blend: {
              color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
              alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
            },
          },
        ],
      },
      primitive: { topology: "line-list" },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: false,
        depthCompare: "less-equal",
      },
    });

    this.gridProgram = this.engine.render({
      label: "grid",
      resources: {
        camera: uniform(this.cameraBuf),
      },
      vertex: {
        params: this.engine.type({ vertexIndex: "vertex_index" }),
        returns: this.engine.type({
          position: "builtin_position",
          fade: "location0_vec3f",
        }),
        code: /* wgsl */ `
          // 21 lines along X + 21 lines along Z = 42 lines = 84 vertices.
          let lineIdx = vertexIndex / 2u;
          let endIdx = vertexIndex % 2u;
          let isZ = lineIdx >= 21u;
          let n = f32(select(lineIdx, lineIdx - 21u, isZ)) - 10.0;
          let coord = n * 0.2;
          let span = select(-2.0, 2.0, endIdx == 1u);
          let gridY = select(-0.45, -0.004, (camera.mode & 8u) != 0u);
          let p = select(vec3f(span, gridY, coord), vec3f(coord, gridY, span), isZ);
          let isAxis = select(0.0, 1.0, abs(n) < 0.5);
          let vp = mat4x4f(camera.viewProj[0], camera.viewProj[1], camera.viewProj[2], camera.viewProj[3]);
          out.position = vp * vec4f(p, 1.0);
          out.fade = vec3f(isAxis, length(p.xz) / 2.6, 0.0);
        `,
      },
      fragment: {
        params: this.engine.type({ fade: "location0_vec3f" }),
        returns: this.engine.type({ color: "location0_vec4f" }),
        code: /* wgsl */ `
          let a = clamp(1.0 - fade.y, 0.0, 1.0) * mix(0.18, 0.42, fade.x);
          out.color = vec4f(0.45, 0.56, 0.72, a);
        `,
        targets: [
          {
            format: this.format,
            blend: {
              color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
              alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
            },
          },
        ],
      },
      primitive: { topology: "line-list" },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: false,
        depthCompare: "less",
      },
    });

    await this.engine.compile({ device: this.device });
  }

  private ensureDepth(w: number, h: number): GPUTextureView {
    if (!this.depthTex || this.depthW !== w || this.depthH !== h) {
      this.depthTex?.destroy();
      this.depthTex = this.device.createTexture({
        label: "depth",
        size: [w, h],
        format: "depth32float",
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      this.depthW = w;
      this.depthH = h;
    }
    return this.depthTex.createView();
  }

  render(canvas: HTMLCanvasElement, camera: OrbitCamera, opts: RenderOptions): void {
    const w = Math.max(1, canvas.width);
    const h = Math.max(1, canvas.height);
    const depthView = this.ensureDepth(w, h);
    const colorView = this.context.getCurrentTexture().createView();

    const overlayFlag = opts.showWireframe ? 2.0 : opts.showCreases ? 1.0 : 0.0;
    const modeBits = opts.theme | (opts.tableFloor ? 8 : 0);
    this.cameraBuf.write({
      viewProj: camera.viewProj(w / h),
      eye: camera.eye(),
      mode: modeBits,
      lightDir: [0.55, 0.85, 0.45],
      creaseOpacity: overlayFlag,
    });

    const { triCount, edgeCount } = this.origami.counts;

    this.engine.submit((encoder) => {
      encoder.render(
        {
          colorAttachments: [
            {
              view: colorView,
              clearValue: { r: 0.06, g: 0.08, b: 0.12, a: 1 },
              loadOp: "clear",
              storeOp: "store",
            },
          ],
          depthStencilAttachment: {
            view: depthView,
            depthClearValue: 1.0,
            depthLoadOp: "clear",
            depthStoreOp: "store",
          },
        },
        (pass) => {
          pass.setPipeline(this.gridProgram);
          pass.draw(84);

          if (triCount > 0) {
            pass.setPipeline(this.paperProgram);
            pass.draw(triCount * 3);
          }

          if (edgeCount > 0 && (opts.showCreases || opts.showWireframe)) {
            pass.setPipeline(this.edgeProgram);
            pass.draw(edgeCount * 2);
          }
        },
      );
    });
  }

  destroy(): void {
    this.depthTex?.destroy();
    this.engine.destroy();
  }
}

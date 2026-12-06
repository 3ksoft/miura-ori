export type Vec3 = [number, number, number];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export class OrbitCamera {
  yaw = 0.65;
  pitch = 0.58;
  distance = 2.15;
  target: Vec3 = [0, 0.08, 0];
  readonly fovY = (45 * Math.PI) / 180;

  reset(): void {
    this.yaw = 0.65;
    this.pitch = 0.58;
    this.distance = 2.15;
    this.target = [0, 0.08, 0];
  }

  /** Overhead orthographic-style drafting view for drawing creases cleanly on the flat sheet. */
  topView(): void {
    this.yaw = 0;
    this.pitch = Math.PI / 2 - 0.015;
    this.distance = 1.65;
    this.target = [0, 0, 0];
  }

  /** Project a 3D world point to CSS pixel coordinates inside a `width x height` viewport. */
  projectToScreen(p: Vec3, width: number, height: number): [number, number] | null {
    if (width <= 0 || height <= 0) return null;
    const vp = this.viewProj(width / height);
    const c0 = vp[0]!;
    const c1 = vp[1]!;
    const c2 = vp[2]!;
    const c3 = vp[3]!;
    const cx = c0[0]! * p[0] + c1[0]! * p[1] + c2[0]! * p[2] + c3[0]!;
    const cy = c0[1]! * p[0] + c1[1]! * p[1] + c2[1]! * p[2] + c3[1]!;
    const cw = c0[3]! * p[0] + c1[3]! * p[1] + c2[3]! * p[2] + c3[3]!;
    if (cw <= 1e-5) return null;
    const ndcX = cx / cw;
    const ndcY = cy / cw;
    return [(ndcX * 0.5 + 0.5) * width, (0.5 - ndcY * 0.5) * height];
  }

  /** Intersect the camera ray through CSS pixel `(sx, sy)` with the horizontal drafting plane `y = planeY`. */
  screenToPaperPlane(sx: number, sy: number, width: number, height: number, planeY = 0): [number, number] | null {
    if (width <= 0 || height <= 0) return null;
    const ndcX = (sx / width) * 2 - 1;
    const ndcY = 1 - (sy / height) * 2;
    const tanY = Math.tan(this.fovY / 2);
    const tanX = tanY * (width / height);
    const eye = this.eye();
    const { right, up, forward } = this.basis();
    const dir: Vec3 = [
      forward[0] + right[0] * (ndcX * tanX) + up[0] * (ndcY * tanY),
      forward[1] + right[1] * (ndcX * tanX) + up[1] * (ndcY * tanY),
      forward[2] + right[2] * (ndcX * tanX) + up[2] * (ndcY * tanY),
    ];
    if (Math.abs(dir[1]) < 1e-6) return null;
    const t = (planeY - eye[1]) / dir[1];
    if (t <= 0) return null;
    return [eye[0] + dir[0] * t, eye[2] + dir[2] * t];
  }

  eye(): Vec3 {
    const c = Math.cos(this.pitch);
    return [
      this.target[0] + this.distance * c * Math.sin(this.yaw),
      this.target[1] + this.distance * Math.sin(this.pitch),
      this.target[2] + this.distance * c * Math.cos(this.yaw),
    ];
  }

  basis(): { right: Vec3; up: Vec3; forward: Vec3 } {
    const forward = normalize(sub(this.target, this.eye()));
    const right = normalize(cross(forward, [0, 1, 0]));
    return { right, up: cross(right, forward), forward };
  }

  orbit(dx: number, dy: number): void {
    this.yaw -= dx * 0.0065;
    const limit = Math.PI / 2 - 0.03;
    this.pitch = Math.max(-limit, Math.min(limit, this.pitch + dy * 0.0065));
  }

  pan(dx: number, dy: number): void {
    const { right, up } = this.basis();
    const scale = this.distance * 0.0014;
    this.target = [
      this.target[0] - right[0] * dx * scale + up[0] * dy * scale,
      this.target[1] - right[1] * dx * scale + up[1] * dy * scale,
      this.target[2] - right[2] * dx * scale + up[2] * dy * scale,
    ];
  }

  zoom(delta: number): void {
    this.distance = Math.max(0.05, Math.min(10, this.distance * Math.exp(delta * 0.001)));
  }

  /** Four column vectors matching schema-pop `mat4x4f` (`array<vec4f, 4>`). */
  viewProj(aspect: number): number[][] {
    const eye = this.eye();
    const { right: r, up: u, forward: f } = this.basis();
    const view = [
      [r[0], u[0], -f[0], 0],
      [r[1], u[1], -f[1], 0],
      [r[2], u[2], -f[2], 0],
      [-dot(r, eye), -dot(u, eye), dot(f, eye), 1],
    ];
    const near = Math.max(0.001, this.distance * 0.05);
    const far = Math.max(20, this.distance * 25);
    const t = 1 / Math.tan(this.fovY / 2);
    const proj = [
      [t / aspect, 0, 0, 0],
      [0, t, 0, 0],
      [0, 0, far / (near - far), -1],
      [0, 0, (near * far) / (near - far), 0],
    ];
    return view.map((col) =>
      [0, 1, 2, 3].map((row) => proj.reduce((sum, pcol, k) => sum + pcol[row]! * col[k]!, 0)),
    );
  }
}

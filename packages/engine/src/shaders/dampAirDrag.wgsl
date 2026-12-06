  // Per-triangle aerodynamic normal damping (paper moving through air):
  // Damps out-of-plane flapping velocity (dot(vel, faceNormal)) weighted by (triArea / 3) / vertRestArea,
  // so weights across triangles incident to each vertex sum to 1.0 (tessellation-independent!).
  // In-plane motion (dot(vel, n) == 0) is completely untouched.
  let tIdx = gid.x;
  if (tIdx >= params.triCount) { return; }

  let scaleDamp = params.dampingScale;
  if (scaleDamp <= 0.0) { return; }

  let tri = tris[tIdx];
  let va = verts[tri.a];
  let vb = verts[tri.b];
  let vc = verts[tri.c];

  let crossN = cross(vb.pos - va.pos, vc.pos - va.pos);
  let lenSq = dot(crossN, crossN);
  if (lenSq < 1e-14) { return; }
  let n = crossN * inverseSqrt(lenSq);

  // Quadratic + mild linear aerodynamic drag: crushes high-speed whipping/overshoot while
  // letting gentle / thin-bevel folds close smoothly without viscous molasses slowdown.
  let share = tri.restArea / 3.0;
  let scale = 16384.0;

  if (va.invMass > 0.0 && (va.flags & 1u) == 0u) {
    let vn = dot(va.vel, n);
    let drag = (2.5 + 18.0 * abs(vn)) * scaleDamp;
    let dampFrac = 1.0 - exp(-drag * params.dt);
    let w = clamp(share / max(va.restArea, 1e-6), 0.0, 1.0);
    let dv = -n * (vn * dampFrac * w);
    atomicAdd(&jacobiDx[tri.a], bitcast<u32>(i32(round(clamp(dv.x, -50.0, 50.0) * scale))));
    atomicAdd(&jacobiDy[tri.a], bitcast<u32>(i32(round(clamp(dv.y, -50.0, 50.0) * scale))));
    atomicAdd(&jacobiDz[tri.a], bitcast<u32>(i32(round(clamp(dv.z, -50.0, 50.0) * scale))));
  }
  if (vb.invMass > 0.0 && (vb.flags & 1u) == 0u) {
    let vn = dot(vb.vel, n);
    let drag = (2.5 + 18.0 * abs(vn)) * scaleDamp;
    let dampFrac = 1.0 - exp(-drag * params.dt);
    let w = clamp(share / max(vb.restArea, 1e-6), 0.0, 1.0);
    let dv = -n * (vn * dampFrac * w);
    atomicAdd(&jacobiDx[tri.b], bitcast<u32>(i32(round(clamp(dv.x, -50.0, 50.0) * scale))));
    atomicAdd(&jacobiDy[tri.b], bitcast<u32>(i32(round(clamp(dv.y, -50.0, 50.0) * scale))));
    atomicAdd(&jacobiDz[tri.b], bitcast<u32>(i32(round(clamp(dv.z, -50.0, 50.0) * scale))));
  }
  if (vc.invMass > 0.0 && (vc.flags & 1u) == 0u) {
    let vn = dot(vc.vel, n);
    let drag = (2.5 + 18.0 * abs(vn)) * scaleDamp;
    let dampFrac = 1.0 - exp(-drag * params.dt);
    let w = clamp(share / max(vc.restArea, 1e-6), 0.0, 1.0);
    let dv = -n * (vn * dampFrac * w);
    atomicAdd(&jacobiDx[tri.c], bitcast<u32>(i32(round(clamp(dv.x, -50.0, 50.0) * scale))));
    atomicAdd(&jacobiDy[tri.c], bitcast<u32>(i32(round(clamp(dv.y, -50.0, 50.0) * scale))));
    atomicAdd(&jacobiDz[tri.c], bitcast<u32>(i32(round(clamp(dv.z, -50.0, 50.0) * scale))));
  }

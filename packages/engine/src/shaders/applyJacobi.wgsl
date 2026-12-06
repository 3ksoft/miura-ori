  let i = gid.x;
  if (i >= params.vertCount) { return; }

  let n = atomicExchange(&jacobiCount[i], 0u);
  let dx = bitcast<i32>(atomicExchange(&jacobiDx[i], 0u));
  let dy = bitcast<i32>(atomicExchange(&jacobiDy[i], 0u));
  let dz = bitcast<i32>(atomicExchange(&jacobiDz[i], 0u));

  var v = verts[i];
  let q = v.pos;
  let prev = v.iterPos;

  var next = q;
  if (n > 0u && v.invMass > 0.0 && (v.flags & 1u) == 0u) {
    // Constraints already scaled by symmetric 1 / maxDeg, so we sum directly (preserving Newton's 3rd law).
    let sum = vec3f(f32(dx), f32(dy), f32(dz)) / JACOBI_SCALE;
    let step = sum * (iteration.gamma * params.jacobiRelaxation);
    next = q + step;
    if (iteration.useChebyshev != 0u && iteration.omega != 1.0) {
      next = iteration.omega * (next - prev) + prev;
    }
    if (params.floorEnabled != 0u && next.y < params.floorY) {
      next.y = params.floorY;
    }
  }

  if (iteration.useChebyshev != 0u) {
    v.iterPos = q;
  }
  v.pos = next;
  verts[i] = v;

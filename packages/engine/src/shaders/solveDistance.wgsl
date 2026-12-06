  let i = gid.x;
  if (i >= params.edgeCount) { return; }

  let e = edges[i];
  if (e.broken != 0u) { return; }

  let va = verts[e.a];
  let vb = verts[e.b];
  let wA = select(0.0, va.invMass, (va.flags & 1u) == 0u);
  let wB = select(0.0, vb.invMass, (vb.flags & 1u) == 0u);
  let wSum = wA + wB;
  if (wSum <= 0.0) { return; }

  let d = va.pos - vb.pos;
  let dist = length(d);
  if (dist < 1e-7) { return; }

  let C = dist - e.restLength;
  if (e.breakStrain > 0.0 && abs(C) / max(e.restLength, 1e-6) > e.breakStrain) {
    edges[i].broken = 1u;
    return;
  }

  let n = d / dist;
  let dt = params.dt;
  let alpha = (e.compliance * params.complianceScale) / (dt * dt);
  // Critical-damping ratio scaling for XPBD position damping (prevents springing even at high compliance).
  let zeta = e.damping * params.dampingScale;
  let gamma = select(0.0, 2.0 * zeta * sqrt(max(alpha, 0.0) / max(wSum, 1e-12)), zeta > 0.0 && alpha > 0.0);
  let relMove = dot(n, (va.pos - va.prevPos) - (vb.pos - vb.prevPos));
  let denom = (1.0 + gamma) * wSum + alpha;
  if (denom < 1e-12) { return; }

  // Symmetric Jacobi weight (1 / max degree across endpoints): preserves exact Newton's 3rd law and unconditional Jacobi stability.
  let cDeg = max(1.0, f32(max(va.edgeDegree, vb.edgeDegree)));
  let dLambda = ((-C - alpha * e.lambda - gamma * relMove) / denom) / cDeg;
  edges[i].lambda = e.lambda + dLambda;

  let corr = n * dLambda;
  if (wA > 0.0) {
    let da = corr * wA;
    atomicAdd(&jacobiDx[e.a], toFixedDelta(da.x));
    atomicAdd(&jacobiDy[e.a], toFixedDelta(da.y));
    atomicAdd(&jacobiDz[e.a], toFixedDelta(da.z));
    atomicAdd(&jacobiCount[e.a], 1u);
  }
  if (wB > 0.0) {
    let db = -corr * wB;
    atomicAdd(&jacobiDx[e.b], toFixedDelta(db.x));
    atomicAdd(&jacobiDy[e.b], toFixedDelta(db.y));
    atomicAdd(&jacobiDz[e.b], toFixedDelta(db.z));
    atomicAdd(&jacobiCount[e.b], 1u);
  }

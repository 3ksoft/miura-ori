  let i = gid.x;
  if (i >= params.hingeCount) { return; }

  let h = hinges[i];
  if (h.broken != 0u) { return; }

  let v1 = verts[h.e0];
  let v2 = verts[h.e1];
  let v3 = verts[h.oppA];
  let v4 = verts[h.oppB];

  let w1 = select(0.0, v1.invMass, (v1.flags & 1u) == 0u);
  let w2 = select(0.0, v2.invMass, (v2.flags & 1u) == 0u);
  let w3 = select(0.0, v3.invMass, (v3.flags & 1u) == 0u);
  let w4 = select(0.0, v4.invMass, (v4.flags & 1u) == 0u);
  if (w1 + w2 + w3 + w4 <= 0.0) { return; }

  let info = computeDihedral(v1.pos, v2.pos, v3.pos, v4.pos);
  if (!info.valid) { return; }

  let angle = unwrapHingeAngle(info.angle, h.prevAngle, h.kind);
  if (h.breakAngle > 0.0 && abs(angle - h.restAngle) > h.breakAngle) {
    hinges[i].broken = 1u;
    return;
  }

  let goalAngle = evalTargetAngle(h.restAngle, h.targetAngle, h.tStart, h.tEnd, params.foldProgress);
  let C = angle - goalAngle;

  let sumGradW = w1 * dot(info.g1, info.g1)
               + w2 * dot(info.g2, info.g2)
               + w3 * dot(info.g3, info.g3)
               + w4 * dot(info.g4, info.g4);
  if (sumGradW < 1e-12) { return; }

  let dt = params.dt;
  let dt2 = dt * dt;
  // Macro-hinge helpers (compliance >= 5e-4) stay soft even if the user dials compliance to 0,
  // preventing rigid-dome lockup / explosions while still letting real creases get razor-stiff.
  let minScale = select(0.05, 1.0, h.compliance >= 5e-4);
  let bendScale = select(params.creaseComplianceScale, params.flatComplianceScale, h.kind == EDGE_KIND_FLAT);
  let alpha = (h.compliance * max(bendScale, minScale)) / dt2;
  let denom = sumGradW + alpha;
  if (denom < 1e-12) { return; }

  // Symmetric Jacobi weight (1 / max degree across all 4 stencil vertices):
  // preserves exact Newton's 3rd law AND guarantees sum_{c ni v} (1/cDeg_c) <= 1 for unconditional stability.
  let maxDeg = max(max(v1.hingeDegree, v2.hingeDegree), max(v3.hingeDegree, v4.hingeDegree));
  let cDeg = max(1.0, f32(maxDeg));
  // Cap per-iteration angle residual so sudden target jumps can never invert thin bevel triangles in one step.
  let cEff = clamp(C, -1.2, 1.2);
  let want = ((-cEff - alpha * h.lambda) / denom) / cDeg;
  var dLambda = want;
  if (h.maxTorque > 0.0) {
    let maxLambda = h.maxTorque * dt2;
    let capped = clamp(h.lambda + want, -maxLambda, maxLambda);
    dLambda = capped - h.lambda;
  }
  hinges[i].lambda = h.lambda + dLambda;

  // Hard unilateral maxBend angle limit [minAngle, maxAngle] (compliance = 0 wall, prevents fold-through!).
  var dLim = 0.0;
  if (h.maxAngle > h.minAngle) {
    if (angle > h.maxAngle) {
      let cLim = min(angle - h.maxAngle, 1.2);
      let stepLim = (-cLim / sumGradW) / cDeg;
      let nextLim = min(0.0, h.limitLambda + stepLim);
      dLim = nextLim - h.limitLambda;
      hinges[i].limitLambda = nextLim;
    } else if (angle < h.minAngle) {
      let cLim = max(angle - h.minAngle, -1.2);
      let stepLim = (-cLim / sumGradW) / cDeg;
      let nextLim = max(0.0, h.limitLambda + stepLim);
      dLim = nextLim - h.limitLambda;
      hinges[i].limitLambda = nextLim;
    } else {
      hinges[i].limitLambda = 0.0;
    }
  }

  let totalDl = dLambda + dLim;
  if (w1 > 0.0) {
    let d1 = info.g1 * (w1 * totalDl);
    atomicAdd(&jacobiDx[h.e0], toFixedDelta(d1.x));
    atomicAdd(&jacobiDy[h.e0], toFixedDelta(d1.y));
    atomicAdd(&jacobiDz[h.e0], toFixedDelta(d1.z));
    atomicAdd(&jacobiCount[h.e0], 1u);
  }
  if (w2 > 0.0) {
    let d2 = info.g2 * (w2 * totalDl);
    atomicAdd(&jacobiDx[h.e1], toFixedDelta(d2.x));
    atomicAdd(&jacobiDy[h.e1], toFixedDelta(d2.y));
    atomicAdd(&jacobiDz[h.e1], toFixedDelta(d2.z));
    atomicAdd(&jacobiCount[h.e1], 1u);
  }
  if (w3 > 0.0) {
    let d3 = info.g3 * (w3 * totalDl);
    atomicAdd(&jacobiDx[h.oppA], toFixedDelta(d3.x));
    atomicAdd(&jacobiDy[h.oppA], toFixedDelta(d3.y));
    atomicAdd(&jacobiDz[h.oppA], toFixedDelta(d3.z));
    atomicAdd(&jacobiCount[h.oppA], 1u);
  }
  if (w4 > 0.0) {
    let d4 = info.g4 * (w4 * totalDl);
    atomicAdd(&jacobiDx[h.oppB], toFixedDelta(d4.x));
    atomicAdd(&jacobiDy[h.oppB], toFixedDelta(d4.y));
    atomicAdd(&jacobiDz[h.oppB], toFixedDelta(d4.z));
    atomicAdd(&jacobiCount[h.oppB], 1u);
  }

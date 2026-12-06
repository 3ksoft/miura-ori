  // Pure passive velocity-space hinge damping (post-solve XPBD velocity pass):
  // - NEVER injects energy (only dissipates excess or oscillating angular velocity).
  // - Works identically at compliance = 0 or high compliance, without slowing position convergence.
  // - Flat hinges: always damp wobble/whipping so panels stay crisp.
  // - Crease hinges: kill 100% of bounce/overshoot (C * thetaDot > 0) and cap excess closing speed.
  let i = gid.x;
  if (i >= params.hingeCount) { return; }

  let h = hinges[i];
  if (h.broken != 0u) { return; }

  let zeta = h.damping * params.dampingScale;
  if (zeta <= 0.0) { return; }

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

  let sumGradW = w1 * dot(info.g1, info.g1)
               + w2 * dot(info.g2, info.g2)
               + w3 * dot(info.g3, info.g3)
               + w4 * dot(info.g4, info.g4);
  if (sumGradW < 1e-12) { return; }

  let angle = unwrapHingeAngle(info.angle, h.prevAngle, h.kind);
  let goalAngle = evalTargetAngle(h.restAngle, h.targetAngle, h.tStart, h.tEnd, params.foldProgress);
  let prevGoal = evalTargetAngle(h.restAngle, h.targetAngle, h.tStart, h.tEnd, params.prevFoldProgress);
  let targetRate = (goalAngle - prevGoal) / max(params.dt, 1e-6);
  let C = angle - goalAngle;

  let thetaDot = dot(info.g1, v1.vel) + dot(info.g2, v2.vel) + dot(info.g3, v3.vel) + dot(info.g4, v4.vel);
  if (abs(thetaDot) < 1e-7) { return; }

  // Passive damping: compute only the dissipative velocity component to remove (never accelerates!).
  var dampRate = 0.0;
  if (h.kind == EDGE_KIND_FLAT) {
    // Flat panel hinge: damp all flexural oscillation aggressively so panels never whip.
    let frac = 1.0 - exp(-zeta * 0.85);
    dampRate = thetaDot * frac;
  } else {
    let movingAway = (C * thetaDot) > 0.0;
    if (movingAway) {
      // Overshooting or bouncing back from goalAngle: kill bounce cleanly.
      let frac = 1.0 - exp(-zeta * 0.9);
      dampRate = thetaDot * frac;
    } else {
      // Closing toward goalAngle: only damp speed exceeding a smooth approach envelope
      // (max(abs(targetRate), abs(C) * 6.0)), so it never stalls before reaching the target
      // yet decelerates smoothly as C -> 0 with zero overshoot!
      let allowSpeed = max(abs(targetRate) * 1.15, abs(C) * 8.0);
      let speed = abs(thetaDot);
      if (speed > allowSpeed) {
        let excess = speed - allowSpeed;
        let frac = 1.0 - exp(-zeta * 0.75);
        dampRate = sign(thetaDot) * excess * frac;
      }
    }
  }

  if (abs(dampRate) < 1e-7) { return; }

  let maxDeg = max(max(v1.hingeDegree, v2.hingeDegree), max(v3.hingeDegree, v4.hingeDegree));
  let cDeg = max(1.0, f32(maxDeg));
  let imp = (-dampRate / sumGradW) / cDeg;

  let scale = 16384.0;
  if (w1 > 0.0) {
    let dv = clamp(info.g1 * (w1 * imp), vec3f(-50.0), vec3f(50.0));
    atomicAdd(&jacobiDx[h.e0], bitcast<u32>(i32(round(dv.x * scale))));
    atomicAdd(&jacobiDy[h.e0], bitcast<u32>(i32(round(dv.y * scale))));
    atomicAdd(&jacobiDz[h.e0], bitcast<u32>(i32(round(dv.z * scale))));
  }
  if (w2 > 0.0) {
    let dv = clamp(info.g2 * (w2 * imp), vec3f(-50.0), vec3f(50.0));
    atomicAdd(&jacobiDx[h.e1], bitcast<u32>(i32(round(dv.x * scale))));
    atomicAdd(&jacobiDy[h.e1], bitcast<u32>(i32(round(dv.y * scale))));
    atomicAdd(&jacobiDz[h.e1], bitcast<u32>(i32(round(dv.z * scale))));
  }
  if (w3 > 0.0) {
    let dv = clamp(info.g3 * (w3 * imp), vec3f(-50.0), vec3f(50.0));
    atomicAdd(&jacobiDx[h.oppA], bitcast<u32>(i32(round(dv.x * scale))));
    atomicAdd(&jacobiDy[h.oppA], bitcast<u32>(i32(round(dv.y * scale))));
    atomicAdd(&jacobiDz[h.oppA], bitcast<u32>(i32(round(dv.z * scale))));
  }
  if (w4 > 0.0) {
    let dv = clamp(info.g4 * (w4 * imp), vec3f(-50.0), vec3f(50.0));
    atomicAdd(&jacobiDx[h.oppB], bitcast<u32>(i32(round(dv.x * scale))));
    atomicAdd(&jacobiDy[h.oppB], bitcast<u32>(i32(round(dv.y * scale))));
    atomicAdd(&jacobiDz[h.oppB], bitcast<u32>(i32(round(dv.z * scale))));
  }

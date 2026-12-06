  let i = gid.x;
  if (i >= params.vertCount) { return; }

  let massSum = fromFixedRigid(atomicLoad(&rigid.massSum));
  if (massSum <= 1e-6) {
    if (i == 0u) {
      rigid.omegaX = 0.0;
      rigid.omegaY = 0.0;
      rigid.omegaZ = 0.0;
      rigid.omegaMag = 0.0;
    }
    return;
  }

  let cm = vec3f(
    fromFixedRigid(atomicLoad(&rigid.mx)),
    fromFixedRigid(atomicLoad(&rigid.my)),
    fromFixedRigid(atomicLoad(&rigid.mz)),
  ) / massSum;

  let L = vec3f(
    fromFixedRigid(atomicLoad(&rigid.lx)),
    fromFixedRigid(atomicLoad(&rigid.ly)),
    fromFixedRigid(atomicLoad(&rigid.lz)),
  );

  let rawIxx = fromFixedRigid(atomicLoad(&rigid.ixx));
  let rawIyy = fromFixedRigid(atomicLoad(&rigid.iyy));
  let rawIzz = fromFixedRigid(atomicLoad(&rigid.izz));
  let ixy = fromFixedRigid(atomicLoad(&rigid.ixy));
  let ixz = fromFixedRigid(atomicLoad(&rigid.ixz));
  let iyz = fromFixedRigid(atomicLoad(&rigid.iyz));

  // Regularize the 3x3 symmetric inertia tensor so flat or 1D-folded sheets never become singular.
  let trace = max(rawIxx + rawIyy + rawIzz, 1e-6);
  let eps = trace * 1e-4 + 1e-6;
  let a = rawIxx + eps;
  let b = rawIyy + eps;
  let c = rawIzz + eps;

  // Exact symmetric 3x3 cofactor inverse: I^{-1} * L.
  let c00 = b * c - iyz * iyz;
  let c01 = ixz * iyz - ixy * c;
  let c02 = ixy * iyz - b * ixz;
  let c11 = a * c - ixz * ixz;
  let c12 = ixy * ixz - a * iyz;
  let c22 = a * b - ixy * ixy;
  let det = a * c00 + ixy * c01 + ixz * c02;

  var omega = vec3f(0.0);
  if (abs(det) > 1e-12) {
    let invDet = 1.0 / det;
    omega = vec3f(
      c00 * L.x + c01 * L.y + c02 * L.z,
      c01 * L.x + c11 * L.y + c12 * L.z,
      c02 * L.x + c12 * L.y + c22 * L.z,
    ) * invDet;
  }

  // 1. Limit angular acceleration |omega - prevOmega| <= maxAngularAccel * dt
  //    (prevents ice-skater spin-up when moment of inertia shrinks during folding).
  let prevOmega = vec3f(rigid.prevOmegaX, rigid.prevOmegaY, rigid.prevOmegaZ);
  var limitedOmega = omega;
  if (params.maxAngularAccel >= 0.0) {
    let dOmega = omega - prevOmega;
    let dMag = length(dOmega);
    let maxStep = params.maxAngularAccel * params.dt;
    if (dMag > maxStep && dMag > 1e-8) {
      limitedOmega = prevOmega + dOmega * (maxStep / dMag);
    }
  }

  // 2. Smooth angular damping on residual rigid-body spin (preserves internal folding).
  let decay = exp(-max(params.angularDrag, 0.0) * params.dt);
  let targetOmega = limitedOmega * decay;
  let removeOmega = omega - targetOmega;

  if (i == 0u) {
    rigid.omegaX = targetOmega.x;
    rigid.omegaY = targetOmega.y;
    rigid.omegaZ = targetOmega.z;
    rigid.omegaMag = length(targetOmega);
  }

  if (dot(removeOmega, removeOmega) <= 1e-16) { return; }
  let v = verts[i];
  if (v.invMass <= 0.0 || (v.flags & 1u) != 0u) { return; }

  let r = v.pos - cm;
  verts[i].vel = v.vel - cross(removeOmega, r);

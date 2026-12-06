  let i = gid.x;
  if (i < params.vertCount) {
    var v = verts[i];
    if (v.invMass > 0.0 && (v.flags & 1u) == 0u) {
      var vel = (v.pos - v.prevPos) / params.dt;
      if (params.floorEnabled != 0u && v.pos.y <= params.floorY + 1e-5) {
        let keep = clamp(1.0 - params.floorFriction, 0.0, 1.0);
        vel.x *= keep;
        vel.z *= keep;
        vel.y = max(vel.y, 0.0);
      }
      verts[i].vel = vel;
    }
  }
  if (i < params.hingeCount) {
    let h = hinges[i];
    let info = computeDihedral(verts[h.e0].pos, verts[h.e1].pos, verts[h.oppA].pos, verts[h.oppB].pos);
    if (info.valid) {
      hinges[i].prevAngle = unwrapHingeAngle(info.angle, h.prevAngle, h.kind);
    }
  }

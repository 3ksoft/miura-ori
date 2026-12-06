  let i = gid.x;
  if (i >= params.vertCount) { return; }

  atomicStore(&jacobiDx[i], 0u);
  atomicStore(&jacobiDy[i], 0u);
  atomicStore(&jacobiDz[i], 0u);
  atomicStore(&jacobiCount[i], 0u);

  var v = verts[i];
  v.prevPos = v.pos;
  v.iterPos = v.pos;

  if (v.invMass > 0.0 && (v.flags & 1u) == 0u) {
    let drag = exp(-params.globalDrag * params.dt);
    v.vel = v.vel * drag + params.gravity * params.dt;
    v.pos = v.pos + v.vel * params.dt;
    if (params.floorEnabled != 0u && v.pos.y < params.floorY) {
      v.pos.y = params.floorY;
    }
  }

  verts[i] = v;

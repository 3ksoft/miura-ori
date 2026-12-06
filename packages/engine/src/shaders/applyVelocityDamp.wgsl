  let i = gid.x;
  if (i >= params.vertCount) { return; }

  let dx = bitcast<i32>(atomicExchange(&jacobiDx[i], 0u));
  let dy = bitcast<i32>(atomicExchange(&jacobiDy[i], 0u));
  let dz = bitcast<i32>(atomicExchange(&jacobiDz[i], 0u));
  atomicStore(&jacobiCount[i], 0u);

  let v = verts[i];
  if (v.invMass <= 0.0 || (v.flags & 1u) != 0u) { return; }

  let dv = vec3f(f32(dx), f32(dy), f32(dz)) / 16384.0;
  verts[i].vel = v.vel + dv;

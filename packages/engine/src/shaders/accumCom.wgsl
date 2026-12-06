  let i = gid.x;
  if (i >= params.vertCount) { return; }

  let v = verts[i];
  if (v.invMass <= 0.0 || (v.flags & 1u) != 0u) { return; }
  let m = 1.0 / v.invMass;

  atomicAdd(&rigid.massSum, toFixedRigid(m));
  atomicAdd(&rigid.mx, toFixedRigid(m * v.pos.x));
  atomicAdd(&rigid.my, toFixedRigid(m * v.pos.y));
  atomicAdd(&rigid.mz, toFixedRigid(m * v.pos.z));
  atomicAdd(&rigid.vx, toFixedRigid(m * v.vel.x));
  atomicAdd(&rigid.vy, toFixedRigid(m * v.vel.y));
  atomicAdd(&rigid.vz, toFixedRigid(m * v.vel.z));

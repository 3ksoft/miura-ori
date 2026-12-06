  let i = gid.x;
  if (i >= params.vertCount) { return; }

  let massSum = fromFixedRigid(atomicLoad(&rigid.massSum));
  if (massSum <= 1e-6) { return; }

  let v = verts[i];
  if (v.invMass <= 0.0 || (v.flags & 1u) != 0u) { return; }
  let m = 1.0 / v.invMass;

  let cm = vec3f(
    fromFixedRigid(atomicLoad(&rigid.mx)),
    fromFixedRigid(atomicLoad(&rigid.my)),
    fromFixedRigid(atomicLoad(&rigid.mz)),
  ) / massSum;
  let vcm = vec3f(
    fromFixedRigid(atomicLoad(&rigid.vx)),
    fromFixedRigid(atomicLoad(&rigid.vy)),
    fromFixedRigid(atomicLoad(&rigid.vz)),
  ) / massSum;

  let r = v.pos - cm;
  let dv = v.vel - vcm;
  let L = cross(r, dv) * m;

  let r2 = dot(r, r);
  let ixx = m * (r2 - r.x * r.x);
  let iyy = m * (r2 - r.y * r.y);
  let izz = m * (r2 - r.z * r.z);
  let ixy = -m * r.x * r.y;
  let ixz = -m * r.x * r.z;
  let iyz = -m * r.y * r.z;

  atomicAdd(&rigid.lx, toFixedRigid(L.x));
  atomicAdd(&rigid.ly, toFixedRigid(L.y));
  atomicAdd(&rigid.lz, toFixedRigid(L.z));
  atomicAdd(&rigid.ixx, toFixedRigid(ixx));
  atomicAdd(&rigid.iyy, toFixedRigid(iyy));
  atomicAdd(&rigid.izz, toFixedRigid(izz));
  atomicAdd(&rigid.ixy, toFixedRigid(ixy));
  atomicAdd(&rigid.ixz, toFixedRigid(ixz));
  atomicAdd(&rigid.iyz, toFixedRigid(iyz));

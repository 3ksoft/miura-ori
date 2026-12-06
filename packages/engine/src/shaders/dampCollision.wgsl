  // Velocity-space VT contact damping (kills approaching bounce + applies paper-on-paper friction).
  let vi = gid.x;
  if (vi >= params.vertCount) { return; }

  let h = params.collisionThickness;
  if (h <= 0.0 || params.triCount == 0u) { return; }

  let hDamp = h * 1.15;
  let hSq = hDamp * hDamp;
  let exclSq = params.collisionExclusionUv * params.collisionExclusionUv;
  let vp = verts[vi];
  let p = vp.pos;
  let wp = select(0.0, vp.invMass, (vp.flags & 1u) == 0u);

  var found1 = false;
  var bestDistSq1 = hSq;
  var bestTri1 = 0u;
  var bestBary1 = vec3f(0.0);
  var bestN1 = vec3f(0.0, 1.0, 0.0);

  var found2 = false;
  var bestDistSq2 = hSq;
  var bestTri2 = 0u;
  var bestBary2 = vec3f(0.0);
  var bestN2 = vec3f(0.0, -1.0, 0.0);

  for (var t: u32 = 0u; t < params.triCount; t = t + 1u) {
    let tri = tris[t];
    if (vi == tri.a || vi == tri.b || vi == tri.c) { continue; }

    let va = verts[tri.a];
    let vb = verts[tri.b];
    let vc = verts[tri.c];
    let pa = va.pos;
    let pb = vb.pos;
    let pc = vc.pos;

    let minT = min(min(pa, pb), pc) - vec3f(hDamp);
    let maxT = max(max(pa, pb), pc) + vec3f(hDamp);
    if (p.x < minT.x || p.x > maxT.x || p.y < minT.y || p.y > maxT.y || p.z < minT.z || p.z > maxT.z) {
      continue;
    }

    let bary = closestPointTriBary(p, pa, pb, pc);
    let q = bary.x * pa + bary.y * pb + bary.z * pc;
    let diff = p - q;
    let dSq = dot(diff, diff);
    if (dSq >= hSq) { continue; }

    let uvQ = bary.x * va.uv + bary.y * vb.uv + bary.z * vc.uv;
    let duv = vp.uv - uvQ;
    if (dot(duv, duv) < exclSq) { continue; }

    var n: vec3f;
    if (dSq > 1e-14) {
      n = diff * inverseSqrt(dSq);
    } else {
      let fnRaw = cross(pb - pa, pc - pa);
      let fnLenSq = dot(fnRaw, fnRaw);
      if (fnLenSq < 1e-16) { continue; }
      n = fnRaw * inverseSqrt(fnLenSq);
    }

    if (!found1) {
      found1 = true;
      bestDistSq1 = dSq;
      bestTri1 = t;
      bestBary1 = bary;
      bestN1 = n;
    } else if (dot(n, bestN1) >= -0.25) {
      if (dSq < bestDistSq1) {
        bestDistSq1 = dSq;
        bestTri1 = t;
        bestBary1 = bary;
        bestN1 = n;
      }
    } else {
      if (!found2 || dSq < bestDistSq2) {
        found2 = true;
        bestDistSq2 = dSq;
        bestTri2 = t;
        bestBary2 = bary;
        bestN2 = n;
      }
    }
  }

  let fric = clamp(params.collisionFriction, 0.0, 1.0) * 0.35;
  let scale = 16384.0;

  if (found1) {
    let tri = tris[bestTri1];
    let va = verts[tri.a];
    let vb = verts[tri.b];
    let vc = verts[tri.c];
    let wa = select(0.0, va.invMass, (va.flags & 1u) == 0u);
    let wb = select(0.0, vb.invMass, (vb.flags & 1u) == 0u);
    let wc = select(0.0, vc.invMass, (vc.flags & 1u) == 0u);
    let wSum = wp + bestBary1.x * bestBary1.x * wa + bestBary1.y * bestBary1.y * wb + bestBary1.z * bestBary1.z * wc;
    if (wSum > 0.0) {
      let vq = bestBary1.x * va.vel + bestBary1.y * vb.vel + bestBary1.z * vc.vel;
      let vRel = vp.vel - vq;
      let vn = dot(vRel, bestN1);
      let dvN = select(vec3f(0.0), -bestN1 * (vn * 0.45), vn < 0.0);
      let vt = vRel - bestN1 * vn;
      let dvT = -vt * fric;
      let imp = (dvN + dvT) / wSum;
      if (wp > 0.0) {
        let dv = clamp(imp * wp, vec3f(-20.0), vec3f(20.0));
        atomicAdd(&jacobiDx[vi], bitcast<u32>(i32(round(dv.x * scale))));
        atomicAdd(&jacobiDy[vi], bitcast<u32>(i32(round(dv.y * scale))));
        atomicAdd(&jacobiDz[vi], bitcast<u32>(i32(round(dv.z * scale))));
      }
      if (wa > 0.0 && bestBary1.x > 0.0) {
        let dv = clamp(-imp * (bestBary1.x * wa), vec3f(-20.0), vec3f(20.0));
        atomicAdd(&jacobiDx[tri.a], bitcast<u32>(i32(round(dv.x * scale))));
        atomicAdd(&jacobiDy[tri.a], bitcast<u32>(i32(round(dv.y * scale))));
        atomicAdd(&jacobiDz[tri.a], bitcast<u32>(i32(round(dv.z * scale))));
      }
      if (wb > 0.0 && bestBary1.y > 0.0) {
        let dv = clamp(-imp * (bestBary1.y * wb), vec3f(-20.0), vec3f(20.0));
        atomicAdd(&jacobiDx[tri.b], bitcast<u32>(i32(round(dv.x * scale))));
        atomicAdd(&jacobiDy[tri.b], bitcast<u32>(i32(round(dv.y * scale))));
        atomicAdd(&jacobiDz[tri.b], bitcast<u32>(i32(round(dv.z * scale))));
      }
      if (wc > 0.0 && bestBary1.z > 0.0) {
        let dv = clamp(-imp * (bestBary1.z * wc), vec3f(-20.0), vec3f(20.0));
        atomicAdd(&jacobiDx[tri.c], bitcast<u32>(i32(round(dv.x * scale))));
        atomicAdd(&jacobiDy[tri.c], bitcast<u32>(i32(round(dv.y * scale))));
        atomicAdd(&jacobiDz[tri.c], bitcast<u32>(i32(round(dv.z * scale))));
      }
    }
  }

  if (found2) {
    let tri = tris[bestTri2];
    let va = verts[tri.a];
    let vb = verts[tri.b];
    let vc = verts[tri.c];
    let wa = select(0.0, va.invMass, (va.flags & 1u) == 0u);
    let wb = select(0.0, vb.invMass, (vb.flags & 1u) == 0u);
    let wc = select(0.0, vc.invMass, (vc.flags & 1u) == 0u);
    let wSum = wp + bestBary2.x * bestBary2.x * wa + bestBary2.y * bestBary2.y * wb + bestBary2.z * bestBary2.z * wc;
    if (wSum > 0.0) {
      let vq = bestBary2.x * va.vel + bestBary2.y * vb.vel + bestBary2.z * vc.vel;
      let vRel = vp.vel - vq;
      let vn = dot(vRel, bestN2);
      let dvN = select(vec3f(0.0), -bestN2 * (vn * 0.45), vn < 0.0);
      let vt = vRel - bestN2 * vn;
      let dvT = -vt * fric;
      let imp = (dvN + dvT) / wSum;
      if (wp > 0.0) {
        let dv = clamp(imp * wp, vec3f(-20.0), vec3f(20.0));
        atomicAdd(&jacobiDx[vi], bitcast<u32>(i32(round(dv.x * scale))));
        atomicAdd(&jacobiDy[vi], bitcast<u32>(i32(round(dv.y * scale))));
        atomicAdd(&jacobiDz[vi], bitcast<u32>(i32(round(dv.z * scale))));
      }
      if (wa > 0.0 && bestBary2.x > 0.0) {
        let dv = clamp(-imp * (bestBary2.x * wa), vec3f(-20.0), vec3f(20.0));
        atomicAdd(&jacobiDx[tri.a], bitcast<u32>(i32(round(dv.x * scale))));
        atomicAdd(&jacobiDy[tri.a], bitcast<u32>(i32(round(dv.y * scale))));
        atomicAdd(&jacobiDz[tri.a], bitcast<u32>(i32(round(dv.z * scale))));
      }
      if (wb > 0.0 && bestBary2.y > 0.0) {
        let dv = clamp(-imp * (bestBary2.y * wb), vec3f(-20.0), vec3f(20.0));
        atomicAdd(&jacobiDx[tri.b], bitcast<u32>(i32(round(dv.x * scale))));
        atomicAdd(&jacobiDy[tri.b], bitcast<u32>(i32(round(dv.y * scale))));
        atomicAdd(&jacobiDz[tri.b], bitcast<u32>(i32(round(dv.z * scale))));
      }
      if (wc > 0.0 && bestBary2.z > 0.0) {
        let dv = clamp(-imp * (bestBary2.z * wc), vec3f(-20.0), vec3f(20.0));
        atomicAdd(&jacobiDx[tri.c], bitcast<u32>(i32(round(dv.x * scale))));
        atomicAdd(&jacobiDy[tri.c], bitcast<u32>(i32(round(dv.y * scale))));
        atomicAdd(&jacobiDz[tri.c], bitcast<u32>(i32(round(dv.z * scale))));
      }
    }
  }

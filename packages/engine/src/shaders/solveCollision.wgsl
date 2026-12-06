  // GPU XPBD Vertex-Triangle (VT) self-collision with exact Newton's 3rd law & 2-sided sandwich support.
  // Tracks the deepest penetrating triangle on each opposing side of the vertex (eliminates multi-triangle
  // edge overcounting while resolving sandwiched middle layers simultaneously without jitter).
  let vi = gid.x;
  if (vi >= params.vertCount) { return; }

  let h = params.collisionThickness;
  if (h <= 0.0 || params.triCount == 0u) { return; }

  let hSq = h * h;
  let exclSq = params.collisionExclusionUv * params.collisionExclusionUv;
  let vp = verts[vi];
  let p = vp.pos;
  let stepLen = length(p - vp.prevPos);
  // Expand AABB by substep travel so continuous plane-crossing capture catches fast-layer tunneling.
  let pad = h + stepLen * 1.5;
  let wp = select(0.0, vp.invMass, (vp.flags & 1u) == 0u);

  var found1 = false;
  var bestPen1 = 0.0;
  var bestTri1 = 0u;
  var bestBary1 = vec3f(0.0);
  var bestN1 = vec3f(0.0, 1.0, 0.0);

  var found2 = false;
  var bestPen2 = 0.0;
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

    let minT = min(min(pa, pb), pc) - vec3f(pad);
    let maxT = max(max(pa, pb), pc) + vec3f(pad);
    if (p.x < minT.x || p.x > maxT.x || p.y < minT.y || p.y > maxT.y || p.z < minT.z || p.z > maxT.z) {
      continue;
    }

    let bary = closestPointTriBary(p, pa, pb, pc);
    let q = bary.x * pa + bary.y * pb + bary.z * pc;
    let diff = p - q;
    let dSq = dot(diff, diff);

    // Check whether vertex crossed through this interior triangle face during the substep (anti-tunneling CCD!).
    let fnRaw = cross(pb - pa, pc - pa);
    let fnLenSq = dot(fnRaw, fnRaw);
    var crossed = false;
    var triN = vec3f(0.0, 1.0, 0.0);
    var prevSigned = 0.0;
    var currSigned = 0.0;
    let insideTri = bary.x > 0.01 && bary.y > 0.01 && bary.z > 0.01;
    if (fnLenSq >= 1e-16) {
      triN = fnRaw * inverseSqrt(fnLenSq);
      if (insideTri && dSq < pad * pad) {
        let prevQ = bary.x * va.prevPos + bary.y * vb.prevPos + bary.z * vc.prevPos;
        prevSigned = dot(vp.prevPos - prevQ, triN);
        currSigned = dot(diff, triN);
        crossed = (prevSigned * currSigned < 0.0) && (abs(prevSigned) > 1e-6);
      }
    }

    if (!crossed && dSq >= hSq) { continue; }

    // Rest-pose UV exclusion: skip neighboring triangles on the same sheet/bevel strip.
    let uvQ = bary.x * va.uv + bary.y * vb.uv + bary.z * vc.uv;
    let duv = vp.uv - uvQ;
    if (dot(duv, duv) < exclSq) { continue; }

    var n: vec3f;
    var pen: f32;
    if (crossed) {
      // Vertex tunneled through triangle plane: push back to the prevPos side + thickness h!
      n = select(-triN, triN, prevSigned >= 0.0);
      pen = h + abs(currSigned);
    } else if (dSq > 1e-14) {
      let dist = sqrt(dSq);
      n = diff / dist;
      pen = h - dist;
    } else {
      if (fnLenSq < 1e-16) { continue; }
      let prevQ = bary.x * va.prevPos + bary.y * vb.prevPos + bary.z * vc.prevPos;
      n = select(-triN, triN, dot(vp.prevPos - prevQ, triN) >= 0.0);
      pen = h;
    }
    if (pen <= 0.0) { continue; }
    pen = min(pen, h * 5.0);

    if (!found1) {
      found1 = true;
      bestPen1 = pen;
      bestTri1 = t;
      bestBary1 = bary;
      bestN1 = n;
    } else if (dot(n, bestN1) >= -0.25) {
      if (pen > bestPen1) {
        bestPen1 = pen;
        bestTri1 = t;
        bestBary1 = bary;
        bestN1 = n;
      }
    } else {
      if (!found2 || pen > bestPen2) {
        found2 = true;
        bestPen2 = pen;
        bestTri2 = t;
        bestBary2 = bary;
        bestN2 = n;
      }
    }
  }

  let baseRelax = 0.36 / max(params.jacobiRelaxation, 1.0);
  let crossRelax = 0.65 / max(params.jacobiRelaxation, 1.0);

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
      let relax = select(baseRelax, crossRelax, bestPen1 > h);
      let dl = (bestPen1 / wSum) * relax;
      if (wp > 0.0) {
        let dp = bestN1 * (wp * dl);
        atomicAdd(&jacobiDx[vi], toFixedDelta(dp.x));
        atomicAdd(&jacobiDy[vi], toFixedDelta(dp.y));
        atomicAdd(&jacobiDz[vi], toFixedDelta(dp.z));
        atomicAdd(&jacobiCount[vi], 1u);
      }
      if (wa > 0.0 && bestBary1.x > 0.0) {
        let da = -bestN1 * (bestBary1.x * wa * dl);
        atomicAdd(&jacobiDx[tri.a], toFixedDelta(da.x));
        atomicAdd(&jacobiDy[tri.a], toFixedDelta(da.y));
        atomicAdd(&jacobiDz[tri.a], toFixedDelta(da.z));
        atomicAdd(&jacobiCount[tri.a], 1u);
      }
      if (wb > 0.0 && bestBary1.y > 0.0) {
        let db = -bestN1 * (bestBary1.y * wb * dl);
        atomicAdd(&jacobiDx[tri.b], toFixedDelta(db.x));
        atomicAdd(&jacobiDy[tri.b], toFixedDelta(db.y));
        atomicAdd(&jacobiDz[tri.b], toFixedDelta(db.z));
        atomicAdd(&jacobiCount[tri.b], 1u);
      }
      if (wc > 0.0 && bestBary1.z > 0.0) {
        let dc = -bestN1 * (bestBary1.z * wc * dl);
        atomicAdd(&jacobiDx[tri.c], toFixedDelta(dc.x));
        atomicAdd(&jacobiDy[tri.c], toFixedDelta(dc.y));
        atomicAdd(&jacobiDz[tri.c], toFixedDelta(dc.z));
        atomicAdd(&jacobiCount[tri.c], 1u);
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
      let relax = select(baseRelax, crossRelax, bestPen2 > h);
      let dl = (bestPen2 / wSum) * relax;
      if (wp > 0.0) {
        let dp = bestN2 * (wp * dl);
        atomicAdd(&jacobiDx[vi], toFixedDelta(dp.x));
        atomicAdd(&jacobiDy[vi], toFixedDelta(dp.y));
        atomicAdd(&jacobiDz[vi], toFixedDelta(dp.z));
        atomicAdd(&jacobiCount[vi], 1u);
      }
      if (wa > 0.0 && bestBary2.x > 0.0) {
        let da = -bestN2 * (bestBary2.x * wa * dl);
        atomicAdd(&jacobiDx[tri.a], toFixedDelta(da.x));
        atomicAdd(&jacobiDy[tri.a], toFixedDelta(da.y));
        atomicAdd(&jacobiDz[tri.a], toFixedDelta(da.z));
        atomicAdd(&jacobiCount[tri.a], 1u);
      }
      if (wb > 0.0 && bestBary2.y > 0.0) {
        let db = -bestN2 * (bestBary2.y * wb * dl);
        atomicAdd(&jacobiDx[tri.b], toFixedDelta(db.x));
        atomicAdd(&jacobiDy[tri.b], toFixedDelta(db.y));
        atomicAdd(&jacobiDz[tri.b], toFixedDelta(db.z));
        atomicAdd(&jacobiCount[tri.b], 1u);
      }
      if (wc > 0.0 && bestBary2.z > 0.0) {
        let dc = -bestN2 * (bestBary2.z * wc * dl);
        atomicAdd(&jacobiDx[tri.c], toFixedDelta(dc.x));
        atomicAdd(&jacobiDy[tri.c], toFixedDelta(dc.y));
        atomicAdd(&jacobiDz[tri.c], toFixedDelta(dc.z));
        atomicAdd(&jacobiCount[tri.c], 1u);
      }
    }
  }

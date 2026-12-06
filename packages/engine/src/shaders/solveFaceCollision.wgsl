  // GPU XPBD Face-Centroid vs Triangle (FT) self-collision with exact Newton's 3rd law,
  // 2-sided sandwich tracking, and previous-substep anti-tunneling plane-crossing guard.
  // Catches bowed panel interiors (where corners & diagonals still pass VT/EE) and pushes
  // the entire face (1/3, 1/3, 1/3) cleanly along the opposing triangle normal!
  let ti = gid.x;
  if (ti >= params.triCount) { return; }

  let h = params.collisionThickness;
  if (h <= 0.0) { return; }

  let t1 = tris[ti];
  let va1 = verts[t1.a];
  let vb1 = verts[t1.b];
  let vc1 = verts[t1.c];
  let wa1 = select(0.0, va1.invMass, (va1.flags & 1u) == 0u);
  let wb1 = select(0.0, vb1.invMass, (vb1.flags & 1u) == 0u);
  let wc1 = select(0.0, vc1.invMass, (vc1.flags & 1u) == 0u);

  let p = (va1.pos + vb1.pos + vc1.pos) / 3.0;
  let prevP = (va1.prevPos + vb1.prevPos + vc1.prevPos) / 3.0;
  let uvP = (va1.uv + vb1.uv + vc1.uv) / 3.0;
  let stepLen = length(p - prevP);
  let pad = h + stepLen * 1.5;
  let hSq = h * h;
  let exclSq = params.collisionExclusionUv * params.collisionExclusionUv;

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

  for (var tj: u32 = 0u; tj < params.triCount; tj = tj + 1u) {
    if (tj == ti) { continue; }
    let t2 = tris[tj];
    // Topological exclusion: skip triangles sharing an EDGE (2+ vertices).
    // For triangles sharing 1 corner vertex (e.g. airplane nose fan or 4-way corner flaps),
    // only activate FT on actual plane-crossing (anti-tunneling CCD) so legitimately flat-folded
    // sharp cone fans aren't crushed while piercing diagonal flaps are still stopped cold!
    let shA = t1.a == t2.a || t1.a == t2.b || t1.a == t2.c;
    let shB = t1.b == t2.a || t1.b == t2.b || t1.b == t2.c;
    let shC = t1.c == t2.a || t1.c == t2.b || t1.c == t2.c;
    let sharedCount = u32(shA) + u32(shB) + u32(shC);
    if (sharedCount >= 2u) {
      continue;
    }

    let va2 = verts[t2.a];
    let vb2 = verts[t2.b];
    let vc2 = verts[t2.c];
    let a = va2.pos;
    let b = vb2.pos;
    let c = vc2.pos;

    let minB = min(min(a, b), c) - vec3f(pad);
    let maxB = max(max(a, b), c) + vec3f(pad);
    if (p.x < minB.x || p.x > maxB.x || p.y < minB.y || p.y > maxB.y || p.z < minB.z || p.z > maxB.z) {
      continue;
    }

    let bary = closestPointTriBary(p, a, b, c);
    // Focus FT on interior face overlap (perimeter edges/corners are handled by VT/EE).
    if (bary.x < 0.01 || bary.y < 0.01 || bary.z < 0.01) { continue; }

    let q = bary.x * a + bary.y * b + bary.z * c;
    let diff = p - q;
    let dSq = dot(diff, diff);

    let faceN = cross(b - a, c - a);
    let fnLenSq = dot(faceN, faceN);
    if (fnLenSq < 1e-16) { continue; }
    let triN = faceN * inverseSqrt(fnLenSq);

    let prevQ = bary.x * va2.prevPos + bary.y * vb2.prevPos + bary.z * vc2.prevPos;
    let prevSigned = dot(prevP - prevQ, triN);
    let currSigned = dot(diff, triN);
    let crossed = (dSq < pad * pad) && (prevSigned * currSigned < 0.0);
    // For triangles sharing 1 sharp corner vertex, a linear wedge from 0 at the shared vertex
    // to thickness h at the opposite edge has exact geometric height ~(2/3)*h at the centroid!
    // Keep FULL thickness h + crossing CCD if they actually cross.
    let hEff = select(h, h * 0.85, sharedCount == 1u && !crossed);
    let hEffSq = hEff * hEff;
    if (!crossed && dSq >= hEffSq) { continue; }

    let uvQ = bary.x * va2.uv + bary.y * vb2.uv + bary.z * vc2.uv;
    let duv = uvP - uvQ;
    if (dot(duv, duv) < exclSq) { continue; }

    var n: vec3f;
    var pen: f32;
    if (crossed) {
      n = select(-triN, triN, prevSigned >= 0.0);
      pen = h + abs(currSigned);
    } else if (dSq > 1e-14) {
      let dist = sqrt(dSq);
      n = diff / dist;
      pen = hEff - dist;
    } else {
      n = select(-triN, triN, prevSigned >= 0.0);
      pen = hEff;
    }
    if (pen <= 0.0) { continue; }
    pen = min(pen, h * 5.0);

    if (!found1) {
      found1 = true;
      bestPen1 = pen;
      bestTri1 = tj;
      bestBary1 = bary;
      bestN1 = n;
    } else if (dot(n, bestN1) >= -0.25) {
      if (pen > bestPen1) {
        bestPen1 = pen;
        bestTri1 = tj;
        bestBary1 = bary;
        bestN1 = n;
      }
    } else {
      if (!found2 || pen > bestPen2) {
        found2 = true;
        bestPen2 = pen;
        bestTri2 = tj;
        bestBary2 = bary;
        bestN2 = n;
      }
    }
  }

  let baseRelax = 0.30 / max(params.jacobiRelaxation, 1.0);
  let crossRelax = 0.55 / max(params.jacobiRelaxation, 1.0);
  let k = 1.0 / 3.0;
  let k2 = k * k;

  if (found1) {
    let t2 = tris[bestTri1];
    let va2 = verts[t2.a];
    let vb2 = verts[t2.b];
    let vc2 = verts[t2.c];
    let wa2 = select(0.0, va2.invMass, (va2.flags & 1u) == 0u);
    let wb2 = select(0.0, vb2.invMass, (vb2.flags & 1u) == 0u);
    let wc2 = select(0.0, vc2.invMass, (vc2.flags & 1u) == 0u);
    let wSum = k2 * (wa1 + wb1 + wc1)
      + bestBary1.x * bestBary1.x * wa2
      + bestBary1.y * bestBary1.y * wb2
      + bestBary1.z * bestBary1.z * wc2;
    if (wSum > 0.0) {
      let relax = select(baseRelax, crossRelax, bestPen1 > h);
      let dl = (bestPen1 / wSum) * relax;
      if (wa1 > 0.0) {
        let d = bestN1 * (k * wa1 * dl);
        atomicAdd(&jacobiDx[t1.a], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[t1.a], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[t1.a], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[t1.a], 1u);
      }
      if (wb1 > 0.0) {
        let d = bestN1 * (k * wb1 * dl);
        atomicAdd(&jacobiDx[t1.b], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[t1.b], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[t1.b], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[t1.b], 1u);
      }
      if (wc1 > 0.0) {
        let d = bestN1 * (k * wc1 * dl);
        atomicAdd(&jacobiDx[t1.c], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[t1.c], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[t1.c], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[t1.c], 1u);
      }
      if (wa2 > 0.0) {
        let d = -bestN1 * (bestBary1.x * wa2 * dl);
        atomicAdd(&jacobiDx[t2.a], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[t2.a], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[t2.a], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[t2.a], 1u);
      }
      if (wb2 > 0.0) {
        let d = -bestN1 * (bestBary1.y * wb2 * dl);
        atomicAdd(&jacobiDx[t2.b], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[t2.b], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[t2.b], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[t2.b], 1u);
      }
      if (wc2 > 0.0) {
        let d = -bestN1 * (bestBary1.z * wc2 * dl);
        atomicAdd(&jacobiDx[t2.c], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[t2.c], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[t2.c], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[t2.c], 1u);
      }
    }
  }

  if (found2) {
    let t2 = tris[bestTri2];
    let va2 = verts[t2.a];
    let vb2 = verts[t2.b];
    let vc2 = verts[t2.c];
    let wa2 = select(0.0, va2.invMass, (va2.flags & 1u) == 0u);
    let wb2 = select(0.0, vb2.invMass, (vb2.flags & 1u) == 0u);
    let wc2 = select(0.0, vc2.invMass, (vc2.flags & 1u) == 0u);
    let wSum = k2 * (wa1 + wb1 + wc1)
      + bestBary2.x * bestBary2.x * wa2
      + bestBary2.y * bestBary2.y * wb2
      + bestBary2.z * bestBary2.z * wc2;
    if (wSum > 0.0) {
      let relax = select(baseRelax, crossRelax, bestPen2 > h);
      let dl = (bestPen2 / wSum) * relax;
      if (wa1 > 0.0) {
        let d = bestN2 * (k * wa1 * dl);
        atomicAdd(&jacobiDx[t1.a], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[t1.a], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[t1.a], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[t1.a], 1u);
      }
      if (wb1 > 0.0) {
        let d = bestN2 * (k * wb1 * dl);
        atomicAdd(&jacobiDx[t1.b], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[t1.b], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[t1.b], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[t1.b], 1u);
      }
      if (wc1 > 0.0) {
        let d = bestN2 * (k * wc1 * dl);
        atomicAdd(&jacobiDx[t1.c], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[t1.c], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[t1.c], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[t1.c], 1u);
      }
      if (wa2 > 0.0) {
        let d = -bestN2 * (bestBary2.x * wa2 * dl);
        atomicAdd(&jacobiDx[t2.a], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[t2.a], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[t2.a], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[t2.a], 1u);
      }
      if (wb2 > 0.0) {
        let d = -bestN2 * (bestBary2.y * wb2 * dl);
        atomicAdd(&jacobiDx[t2.b], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[t2.b], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[t2.b], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[t2.b], 1u);
      }
      if (wc2 > 0.0) {
        let d = -bestN2 * (bestBary2.z * wc2 * dl);
        atomicAdd(&jacobiDx[t2.c], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[t2.c], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[t2.c], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[t2.c], 1u);
      }
    }
  }

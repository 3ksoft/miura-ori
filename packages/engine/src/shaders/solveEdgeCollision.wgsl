  // GPU XPBD Edge-Triangle (ET) anti-piercing + Edge-Edge (EE) self-collision with exact Newton's 3rd law.
  // Run Moller-Trumbore ET FIRST: if an edge is currently piercing a triangle, resolve the exact geometric
  // un-piercing (Case A: tip stab -> normal push, Case B: scissors border-edge cross -> shortest exit back
  // across the crossed border edge) and skip EE for this edge so EE cannot push a crossed edge deeper in!
  let ei = gid.x;
  if (ei >= params.edgeCount) { return; }

  let h = params.collisionThickness;
  if (h <= 0.0) { return; }

  let e1 = edges[ei];
  if (e1.broken != 0u) { return; }

  let va1 = verts[e1.a];
  let vb1 = verts[e1.b];
  let p1 = va1.pos;
  let q1 = vb1.pos;
  let wa1 = select(0.0, va1.invMass, (va1.flags & 1u) == 0u);
  let wb1 = select(0.0, vb1.invMass, (vb1.flags & 1u) == 0u);

  let exclSq = params.collisionExclusionUv * params.collisionExclusionUv;

  // --- Phase 1: Coarse-mesh Edge-Triangle (ET) Moller-Trumbore anti-piercing ---
  let dir = q1 - p1;
  let edgeMin = min(p1, q1) - vec3f(h);
  let edgeMax = max(p1, q1) + vec3f(h);
  var pierceFound = false;
  var bestPiercePen = 0.0;
  var bestPierceMode = 0u; // 0 = Case A (endpoint vs tri face), 1 = Case B (edge vs border edge)
  var bestPierceTri = 0u;
  var bestPierceBary = vec3f(0.0);
  var bestPierceN = vec3f(0.0, 1.0, 0.0);
  var bestPierceEnd = 0u; // Case A: 0 = e1.a, 1 = e1.b; Case B: border edge idx (0=bc, 1=ca, 2=ab)
  var bestPierceSt = vec2f(0.5, 0.5); // Case B: (s along e1, t along border edge)

  for (var ti: u32 = 0u; ti < params.triCount; ti = ti + 1u) {
    let tri = tris[ti];
    if (tri.a == e1.a || tri.b == e1.a || tri.c == e1.a ||
        tri.a == e1.b || tri.b == e1.b || tri.c == e1.b) {
      continue;
    }
    let ta = verts[tri.a];
    let tb = verts[tri.b];
    let tc = verts[tri.c];
    let a = ta.pos;
    let b = tb.pos;
    let c = tc.pos;

    let tMin = min(min(a, b), c);
    let tMax = max(max(a, b), c);
    if (edgeMax.x < tMin.x || edgeMin.x > tMax.x || edgeMax.y < tMin.y || edgeMin.y > tMax.y || edgeMax.z < tMin.z || edgeMin.z > tMax.z) {
      continue;
    }

    let ab = b - a;
    let ac = c - a;
    let pvec = cross(dir, ac);
    let det = dot(ab, pvec);
    if (abs(det) < 1e-10) { continue; }
    let invDet = 1.0 / det;
    let tvec = p1 - a;
    let u = dot(tvec, pvec) * invDet;
    if (u <= 0.0002 || u >= 0.9998) { continue; }
    let qvec = cross(tvec, ab);
    let v = dot(dir, qvec) * invDet;
    if (v <= 0.0002 || u + v >= 0.9998) { continue; }
    let s = dot(ac, qvec) * invDet;
    if (s <= 0.0002 || s >= 0.9998) { continue; }

    let w0 = 1.0 - u - v;
    let uvEdge = mix(va1.uv, vb1.uv, s);
    let uvTri = w0 * ta.uv + u * tb.uv + v * tc.uv;
    let duv = uvEdge - uvTri;
    if (dot(duv, duv) < exclSq) { continue; }

    let faceN = cross(ab, ac);
    let fnLenSq = dot(faceN, faceN);
    if (fnLenSq < 1e-16) { continue; }
    let triN = faceN * inverseSqrt(fnLenSq);

    let d0 = dot(p1 - a, triN);
    let d1 = dot(q1 - a, triN);
    let prevTriN = cross(tb.prevPos - ta.prevPos, tc.prevPos - ta.prevPos);
    let ptnLenSq = dot(prevTriN, prevTriN);
    let pN = select(triN, prevTriN * inverseSqrt(ptnLenSq), ptnLenSq > 1e-16);
    let pd0 = dot(va1.prevPos - ta.prevPos, pN);
    let pd1 = dot(vb1.prevPos - ta.prevPos, pN);

    let hitP = p1 + dir * s;
    let bc = c - b;
    let tBc = clamp(dot(hitP - b, bc) / max(dot(bc, bc), 1e-16), 0.0, 1.0);
    let qBc = b + bc * tBc;
    let dBcSq = dot(qBc - hitP, qBc - hitP);

    let ca = a - c;
    let tCa = clamp(dot(hitP - c, ca) / max(dot(ca, ca), 1e-16), 0.0, 1.0);
    let qCa = c + ca * tCa;
    let dCaSq = dot(qCa - hitP, qCa - hitP);

    let tAb = clamp(dot(hitP - a, ab) / max(dot(ab, ab), 1e-16), 0.0, 1.0);
    let qAb = a + ab * tAb;
    let dAbSq = dot(qAb - hitP, qAb - hitP);

    var borderIdx = 0u;
    var borderT = tBc;
    var borderQ = qBc;
    var borderDistSq = dBcSq;
    if (dCaSq < borderDistSq) {
      borderIdx = 1u;
      borderT = tCa;
      borderQ = qCa;
      borderDistSq = dCaSq;
    }
    if (dAbSq < borderDistSq) {
      borderIdx = 2u;
      borderT = tAb;
      borderQ = qAb;
      borderDistSq = dAbSq;
    }
    let borderDist = sqrt(max(borderDistSq, 0.0));
    let minEndDist = min(abs(d0), abs(d1));

    var mode = 0u;
    var pushEnd = select(1u, 0u, abs(d0) < abs(d1));
    var pushN = triN;
    var pen = 0.0;

    if (pd0 * pd1 >= 0.0) {
      let side = select(-1.0, 1.0, (pd0 + pd1) >= 0.0);
      if (d0 * side < 0.0) {
        pushEnd = 0u;
      } else if (d1 * side < 0.0) {
        pushEnd = 1u;
      }
      let dCross = select(d1, d0, pushEnd == 0u);
      pushN = triN * side;
      pen = min(abs(dCross) + h, h * 6.0);
    } else if (borderDist < minEndDist && borderDist > 1e-8) {
      mode = 1u;
      pushEnd = borderIdx;
      pushN = (borderQ - hitP) / borderDist;
      pen = min(borderDist + h, h * 6.0);
    } else {
      let dCross = select(d1, d0, pushEnd == 0u);
      let pushSign = select(1.0, -1.0, dCross >= 0.0);
      pushN = triN * pushSign;
      pen = min(abs(dCross) + h, h * 6.0);
    }

    if (pen > bestPiercePen) {
      pierceFound = true;
      bestPiercePen = pen;
      bestPierceMode = mode;
      bestPierceTri = ti;
      bestPierceBary = vec3f(w0, u, v);
      bestPierceN = pushN;
      bestPierceEnd = pushEnd;
      bestPierceSt = vec2f(s, borderT);
    }
  }

  if (pierceFound) {
    let tri = tris[bestPierceTri];
    if (bestPierceMode == 0u) {
      let ta = verts[tri.a];
      let tb = verts[tri.b];
      let tc = verts[tri.c];
      let wa = select(0.0, ta.invMass, (ta.flags & 1u) == 0u);
      let wb = select(0.0, tb.invMass, (tb.flags & 1u) == 0u);
      let wc = select(0.0, tc.invMass, (tc.flags & 1u) == 0u);
      let endIdx = select(e1.b, e1.a, bestPierceEnd == 0u);
      let wEnd = select(wb1, wa1, bestPierceEnd == 0u);
      let endDeg = max(1.0, f32(select(vb1.edgeDegree, va1.edgeDegree, bestPierceEnd == 0u)));
      let wSum = wEnd
        + bestPierceBary.x * bestPierceBary.x * wa
        + bestPierceBary.y * bestPierceBary.y * wb
        + bestPierceBary.z * bestPierceBary.z * wc;
      if (wSum > 0.0) {
        // Divide by endDeg so multiple incident edges of a poking vertex cannot sum past 1.0x and explode!
        let dl = (bestPiercePen / wSum) * (0.65 / (endDeg * max(params.jacobiRelaxation, 1.0)));
        if (wEnd > 0.0) {
          let d = bestPierceN * (wEnd * dl);
          atomicAdd(&jacobiDx[endIdx], toFixedDelta(d.x));
          atomicAdd(&jacobiDy[endIdx], toFixedDelta(d.y));
          atomicAdd(&jacobiDz[endIdx], toFixedDelta(d.z));
          atomicAdd(&jacobiCount[endIdx], 1u);
        }
        if (wa > 0.0) {
          let d = -bestPierceN * (bestPierceBary.x * wa * dl);
          atomicAdd(&jacobiDx[tri.a], toFixedDelta(d.x));
          atomicAdd(&jacobiDy[tri.a], toFixedDelta(d.y));
          atomicAdd(&jacobiDz[tri.a], toFixedDelta(d.z));
          atomicAdd(&jacobiCount[tri.a], 1u);
        }
        if (wb > 0.0) {
          let d = -bestPierceN * (bestPierceBary.y * wb * dl);
          atomicAdd(&jacobiDx[tri.b], toFixedDelta(d.x));
          atomicAdd(&jacobiDy[tri.b], toFixedDelta(d.y));
          atomicAdd(&jacobiDz[tri.b], toFixedDelta(d.z));
          atomicAdd(&jacobiCount[tri.b], 1u);
        }
        if (wc > 0.0) {
          let d = -bestPierceN * (bestPierceBary.z * wc * dl);
          atomicAdd(&jacobiDx[tri.c], toFixedDelta(d.x));
          atomicAdd(&jacobiDy[tri.c], toFixedDelta(d.y));
          atomicAdd(&jacobiDz[tri.c], toFixedDelta(d.z));
          atomicAdd(&jacobiCount[tri.c], 1u);
        }
      }
    } else {
      var ba = tri.b;
      var bb = tri.c;
      if (bestPierceEnd == 1u) {
        ba = tri.c;
        bb = tri.a;
      } else if (bestPierceEnd == 2u) {
        ba = tri.a;
        bb = tri.b;
      }
      let vba = verts[ba];
      let vbb = verts[bb];
      let wba = select(0.0, vba.invMass, (vba.flags & 1u) == 0u);
      let wbb = select(0.0, vbb.invMass, (vbb.flags & 1u) == 0u);
      let s = bestPierceSt.x;
      let t = bestPierceSt.y;
      let u1 = 1.0 - s;
      let u2 = 1.0 - t;
      let wSum = u1 * u1 * wa1 + s * s * wb1 + u2 * u2 * wba + t * t * wbb;
      if (wSum > 0.0) {
        let dl = (bestPiercePen / wSum) * (0.34 / max(params.jacobiRelaxation, 1.0));
        if (wa1 > 0.0) {
          let d = bestPierceN * (u1 * wa1 * dl);
          atomicAdd(&jacobiDx[e1.a], toFixedDelta(d.x));
          atomicAdd(&jacobiDy[e1.a], toFixedDelta(d.y));
          atomicAdd(&jacobiDz[e1.a], toFixedDelta(d.z));
          atomicAdd(&jacobiCount[e1.a], 1u);
        }
        if (wb1 > 0.0) {
          let d = bestPierceN * (s * wb1 * dl);
          atomicAdd(&jacobiDx[e1.b], toFixedDelta(d.x));
          atomicAdd(&jacobiDy[e1.b], toFixedDelta(d.y));
          atomicAdd(&jacobiDz[e1.b], toFixedDelta(d.z));
          atomicAdd(&jacobiCount[e1.b], 1u);
        }
        if (wba > 0.0) {
          let d = -bestPierceN * (u2 * wba * dl);
          atomicAdd(&jacobiDx[ba], toFixedDelta(d.x));
          atomicAdd(&jacobiDy[ba], toFixedDelta(d.y));
          atomicAdd(&jacobiDz[ba], toFixedDelta(d.z));
          atomicAdd(&jacobiCount[ba], 1u);
        }
        if (wbb > 0.0) {
          let d = -bestPierceN * (t * wbb * dl);
          atomicAdd(&jacobiDx[bb], toFixedDelta(d.x));
          atomicAdd(&jacobiDy[bb], toFixedDelta(d.y));
          atomicAdd(&jacobiDz[bb], toFixedDelta(d.z));
          atomicAdd(&jacobiCount[bb], 1u);
        }
      }
    }
  }

  // --- Phase 2: Edge-Edge (EE) proximity repulsion ---
  let pierceTriA = select(0xffffffffu, tris[bestPierceTri].a, pierceFound);
  let pierceTriB = select(0xffffffffu, tris[bestPierceTri].b, pierceFound);
  let pierceTriC = select(0xffffffffu, tris[bestPierceTri].c, pierceFound);
  let step1 = max(length(p1 - va1.prevPos), length(q1 - vb1.prevPos));
  let pad = h + step1 * 1.5;
  let min1 = min(p1, q1) - vec3f(pad);
  let max1 = max(p1, q1) + vec3f(pad);
  let hSq = h * h;

  var found1 = false;
  var bestPen1 = 0.0;
  var bestEdge1 = 0u;
  var bestSt1 = vec2f(0.5, 0.5);
  var bestN1 = vec3f(0.0, 1.0, 0.0);

  var found2 = false;
  var bestPen2 = 0.0;
  var bestEdge2 = 0u;
  var bestSt2 = vec2f(0.5, 0.5);
  var bestN2 = vec3f(0.0, -1.0, 0.0);

  for (var ej: u32 = 0u; ej < params.edgeCount; ej = ej + 1u) {
    if (ej == ei) { continue; }
    let e2 = edges[ej];
    if (e2.broken != 0u) { continue; }
    // Exact topological exclusion: skip edges sharing any vertex.
    if (e1.a == e2.a || e1.a == e2.b || e1.b == e2.a || e1.b == e2.b) { continue; }
    // If Phase 1 ET is already pushing e1 out of bestPierceTri, don't let EE against bestPierceTri's
    // border edges push e1 back in the opposite (deeper-in) direction!
    if (pierceFound) {
      let aIn = e2.a == pierceTriA || e2.a == pierceTriB || e2.a == pierceTriC;
      let bIn = e2.b == pierceTriA || e2.b == pierceTriB || e2.b == pierceTriC;
      if (aIn && bIn) { continue; }
    }

    let va2 = verts[e2.a];
    let vb2 = verts[e2.b];
    let p2 = va2.pos;
    let q2 = vb2.pos;

    let min2 = min(p2, q2);
    let max2 = max(p2, q2);
    if (max1.x < min2.x || min1.x > max2.x || max1.y < min2.y || min1.y > max2.y || max1.z < min2.z || min1.z > max2.z) {
      continue;
    }

    let st = closestSegmentSegment(p1, q1, p2, q2);
    // Focus EE strictly on interior edge crossings (endpoints are handled cleanly by VT).
    if (st.x < 0.02 || st.x > 0.98 || st.y < 0.02 || st.y > 0.98) { continue; }

    let c1 = mix(p1, q1, st.x);
    let c2 = mix(p2, q2, st.y);
    let diff = c1 - c2;
    let dSq = dot(diff, diff);

    let prevC1 = mix(va1.prevPos, vb1.prevPos, st.x);
    let prevC2 = mix(va2.prevPos, vb2.prevPos, st.y);
    let prevDiff = prevC1 - prevC2;
    let prevLenSq = dot(prevDiff, prevDiff);
    let crossed = (dSq < pad * pad) && (prevLenSq > 1e-12) && (dot(diff, prevDiff) < 0.0);
    if (!crossed && dSq >= hSq) { continue; }

    let uv1 = mix(va1.uv, vb1.uv, st.x);
    let uv2 = mix(va2.uv, vb2.uv, st.y);
    let duv = uv1 - uv2;
    if (dot(duv, duv) < exclSq) { continue; }

    var n: vec3f;
    var pen: f32;
    if (crossed) {
      let prevDist = sqrt(prevLenSq);
      n = prevDiff / prevDist;
      pen = h + sqrt(max(dSq, 0.0));
    } else if (dSq > 1e-14) {
      let dist = sqrt(dSq);
      n = diff / dist;
      pen = h - dist;
    } else if (prevLenSq > 1e-14) {
      n = prevDiff * inverseSqrt(prevLenSq);
      pen = h;
    } else {
      continue;
    }
    if (pen <= 0.0) { continue; }
    pen = min(pen, h * 5.0);

    if (!found1) {
      found1 = true;
      bestPen1 = pen;
      bestEdge1 = ej;
      bestSt1 = st;
      bestN1 = n;
    } else if (dot(n, bestN1) >= -0.25) {
      if (pen > bestPen1) {
        bestPen1 = pen;
        bestEdge1 = ej;
        bestSt1 = st;
        bestN1 = n;
      }
    } else {
      if (!found2 || pen > bestPen2) {
        found2 = true;
        bestPen2 = pen;
        bestEdge2 = ej;
        bestSt2 = st;
        bestN2 = n;
      }
    }
  }

  // Symmetric under-relaxation: both e1->e2 and e2->e1 run; stronger push when crossed (pen > h).
  let baseRelax = 0.22 / max(params.jacobiRelaxation, 1.0);
  let crossRelax = 0.42 / max(params.jacobiRelaxation, 1.0);

  if (found1) {
    let e2 = edges[bestEdge1];
    let va2 = verts[e2.a];
    let vb2 = verts[e2.b];
    let wa2 = select(0.0, va2.invMass, (va2.flags & 1u) == 0u);
    let wb2 = select(0.0, vb2.invMass, (vb2.flags & 1u) == 0u);
    let s = bestSt1.x;
    let t = bestSt1.y;
    let u1 = 1.0 - s;
    let u2 = 1.0 - t;
    let wSum = u1 * u1 * wa1 + s * s * wb1 + u2 * u2 * wa2 + t * t * wb2;
    if (wSum > 0.0) {
      let relax = select(baseRelax, crossRelax, bestPen1 > h);
      let dl = (bestPen1 / wSum) * relax;
      if (wa1 > 0.0) {
        let d = bestN1 * (u1 * wa1 * dl);
        atomicAdd(&jacobiDx[e1.a], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[e1.a], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[e1.a], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[e1.a], 1u);
      }
      if (wb1 > 0.0) {
        let d = bestN1 * (s * wb1 * dl);
        atomicAdd(&jacobiDx[e1.b], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[e1.b], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[e1.b], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[e1.b], 1u);
      }
      if (wa2 > 0.0) {
        let d = -bestN1 * (u2 * wa2 * dl);
        atomicAdd(&jacobiDx[e2.a], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[e2.a], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[e2.a], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[e2.a], 1u);
      }
      if (wb2 > 0.0) {
        let d = -bestN1 * (t * wb2 * dl);
        atomicAdd(&jacobiDx[e2.b], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[e2.b], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[e2.b], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[e2.b], 1u);
      }
    }
  }

  if (found2) {
    let e2 = edges[bestEdge2];
    let va2 = verts[e2.a];
    let vb2 = verts[e2.b];
    let wa2 = select(0.0, va2.invMass, (va2.flags & 1u) == 0u);
    let wb2 = select(0.0, vb2.invMass, (vb2.flags & 1u) == 0u);
    let s = bestSt2.x;
    let t = bestSt2.y;
    let u1 = 1.0 - s;
    let u2 = 1.0 - t;
    let wSum = u1 * u1 * wa1 + s * s * wb1 + u2 * u2 * wa2 + t * t * wb2;
    if (wSum > 0.0) {
      let relax = select(baseRelax, crossRelax, bestPen2 > h);
      let dl = (bestPen2 / wSum) * relax;
      if (wa1 > 0.0) {
        let d = bestN2 * (u1 * wa1 * dl);
        atomicAdd(&jacobiDx[e1.a], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[e1.a], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[e1.a], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[e1.a], 1u);
      }
      if (wb1 > 0.0) {
        let d = bestN2 * (s * wb1 * dl);
        atomicAdd(&jacobiDx[e1.b], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[e1.b], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[e1.b], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[e1.b], 1u);
      }
      if (wa2 > 0.0) {
        let d = -bestN2 * (u2 * wa2 * dl);
        atomicAdd(&jacobiDx[e2.a], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[e2.a], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[e2.a], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[e2.a], 1u);
      }
      if (wb2 > 0.0) {
        let d = -bestN2 * (t * wb2 * dl);
        atomicAdd(&jacobiDx[e2.b], toFixedDelta(d.x));
        atomicAdd(&jacobiDy[e2.b], toFixedDelta(d.y));
        atomicAdd(&jacobiDz[e2.b], toFixedDelta(d.z));
        atomicAdd(&jacobiCount[e2.b], 1u);
      }
    }
  }

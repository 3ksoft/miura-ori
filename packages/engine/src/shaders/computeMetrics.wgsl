  let i = gid.x;

  if (i < params.vertCount) {
    let p = verts[i].pos;
    if (isBadFloat(p.x) || isBadFloat(p.y) || isBadFloat(p.z)) {
      atomicAdd(&metrics.nanCount, 1u);
    }
  }

  if (i < params.edgeCount) {
    let e = edges[i];
    if (e.broken != 0u) {
      atomicAdd(&metrics.brokenCount, 1u);
    } else {
      let dist = length(verts[e.a].pos - verts[e.b].pos);
      let strain = abs(dist - e.restLength) / max(e.restLength, 1e-6);
      let q = u32(clamp(round(strain * METRIC_SCALE), 0.0, 1e9));
      atomicMax(&metrics.maxEdgeStrain, q);
      atomicAdd(&metrics.sumEdgeStrain, q);
    }
  }

  if (i < params.hingeCount) {
    let h = hinges[i];
    if (h.broken != 0u) {
      atomicAdd(&metrics.brokenCount, 1u);
    } else {
      let info = computeDihedral(verts[h.e0].pos, verts[h.e1].pos, verts[h.oppA].pos, verts[h.oppB].pos);
      if (info.valid) {
        let angle = unwrapHingeAngle(info.angle, h.prevAngle, h.kind);
        let goalAngle = evalTargetAngle(h.restAngle, h.targetAngle, h.tStart, h.tEnd, params.foldProgress);
        let err = abs(angle - goalAngle);
        let q = u32(clamp(round(err * METRIC_SCALE), 0.0, 1e9));
        if (h.kind == EDGE_KIND_MOUNTAIN || h.kind == EDGE_KIND_VALLEY) {
          atomicMax(&metrics.maxCreaseError, q);
          atomicAdd(&metrics.sumCreaseError, q);
          atomicAdd(&metrics.creaseCount, 1u);
        } else {
          atomicMax(&metrics.maxFlatError, q);
          atomicAdd(&metrics.sumFlatError, q);
          atomicAdd(&metrics.flatCount, 1u);
        }
      }
    }
  }

  if (i < params.triCount) {
    let t = tris[i];
    let a = verts[t.a].pos;
    let b = verts[t.b].pos;
    let c = verts[t.c].pos;
    let area = 0.5 * length(cross(b - a, c - a));
    atomicAdd(&metrics.totalArea, u32(clamp(round(area * METRIC_SCALE), 0.0, 1e9)));
    atomicAdd(&metrics.restTotalArea, u32(clamp(round(t.restArea * METRIC_SCALE), 0.0, 1e9)));
  }

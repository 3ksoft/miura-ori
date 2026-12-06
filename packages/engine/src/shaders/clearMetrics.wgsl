  if (gid.x != 0u) { return; }
  atomicStore(&metrics.maxEdgeStrain, 0u);
  atomicStore(&metrics.sumEdgeStrain, 0u);
  atomicStore(&metrics.maxCreaseError, 0u);
  atomicStore(&metrics.sumCreaseError, 0u);
  atomicStore(&metrics.maxFlatError, 0u);
  atomicStore(&metrics.sumFlatError, 0u);
  atomicStore(&metrics.creaseCount, 0u);
  atomicStore(&metrics.flatCount, 0u);
  atomicStore(&metrics.totalArea, 0u);
  atomicStore(&metrics.restTotalArea, 0u);
  atomicStore(&metrics.brokenCount, 0u);
  atomicStore(&metrics.nanCount, 0u);

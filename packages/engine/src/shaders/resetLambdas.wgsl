  let i = gid.x;
  if (i < params.edgeCount) {
    edges[i].lambda = 0.0;
  }
  if (i < params.hingeCount) {
    hinges[i].lambda = 0.0;
    hinges[i].limitLambda = 0.0;
  }

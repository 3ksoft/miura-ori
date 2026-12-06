const PI: f32 = 3.14159265359;
const TWO_PI: f32 = 6.28318530718;
const JACOBI_SCALE: f32 = 16777216.0;
const RIGID_SCALE: f32 = 65536.0;
const METRIC_SCALE: f32 = 1000000.0;

const EDGE_KIND_FLAT: u32 = 0u;
const EDGE_KIND_BORDER: u32 = 1u;
const EDGE_KIND_MOUNTAIN: u32 = 2u;
const EDGE_KIND_VALLEY: u32 = 3u;

struct DihedralInfo {
  angle: f32,
  valid: bool,
  g1: vec3f,
  g2: vec3f,
  g3: vec3f,
  g4: vec3f,
}

fn smoothstep01(t: f32) -> f32 {
  let u = clamp(t, 0.0, 1.0);
  return u * u * (3.0 - 2.0 * u);
}

fn evalTargetAngle(restAngle: f32, targetAngle: f32, tStart: f32, tEnd: f32, progress: f32) -> f32 {
  if (tEnd <= tStart) {
    return select(restAngle, targetAngle, progress >= tEnd);
  }
  let u = (progress - tStart) / (tEnd - tStart);
  return mix(restAngle, targetAngle, smoothstep01(u));
}

fn unwrapAngle(raw: f32, prev: f32) -> f32 {
  return raw + round((prev - raw) / TWO_PI) * TWO_PI;
}

fn unwrapHingeAngle(raw: f32, prev: f32, kind: u32) -> f32 {
  if (kind == EDGE_KIND_FLAT) {
    return raw;
  }
  let u = raw + round((prev - raw) / TWO_PI) * TWO_PI;
  if (abs(u) > 4.25) {
    return raw;
  }
  return u;
}

fn computeDihedral(p1: vec3f, p2: vec3f, p3: vec3f, p4: vec3f) -> DihedralInfo {
  var out: DihedralInfo;
  out.valid = false;
  out.angle = 0.0;
  out.g1 = vec3f(0.0);
  out.g2 = vec3f(0.0);
  out.g3 = vec3f(0.0);
  out.g4 = vec3f(0.0);

  let e = p2 - p1;
  let lenSq = dot(e, e);
  if (lenSq < 1e-12) {
    return out;
  }
  let L = sqrt(lenSq);
  let eHat = e / L;

  let u1 = p3 - p1;
  let u2 = p4 - p1;
  let n1 = cross(e, u1);
  let n2 = cross(u2, e);
  let n1LenSq = dot(n1, n1);
  let n2LenSq = dot(n2, n2);
  // Supports paper-thin 0.5‰ 2x2 dome triangles (|n|^2 ~ 6.25e-14) while cleanly rejecting pinched triangles.
  if (n1LenSq < 1e-14 || n2LenSq < 1e-14) {
    return out;
  }

  let n1Hat = n1 * inverseSqrt(n1LenSq);
  let n2Hat = n2 * inverseSqrt(n2LenSq);
  let sinT = dot(cross(n2Hat, n1Hat), eHat);
  let cosT = clamp(dot(n1Hat, n2Hat), -1.0, 1.0);

  let g3 = n1 * (L / n1LenSq);
  let g4 = n2 * (L / n2LenSq);
  let a1 = dot(u1, e) / lenSq;
  let a2 = dot(u2, e) / lenSq;
  let g1 = -(1.0 - a1) * g3 - (1.0 - a2) * g4;
  let g2 = -a1 * g3 - a2 * g4;

  out.angle = atan2(sinT, cosT);
  out.valid = true;
  out.g1 = g1;
  out.g2 = g2;
  out.g3 = g3;
  out.g4 = g4;
  return out;
}

fn lambdaShare(full: f32, applied: f32) -> f32 {
  if (full <= 1e-18) {
    return 1.0;
  }
  return applied / full;
}

fn toFixedDelta(v: f32) -> u32 {
  let clamped = clamp(v, -0.5, 0.5);
  return bitcast<u32>(i32(round(clamped * JACOBI_SCALE)));
}

fn toFixedRigid(v: f32) -> u32 {
  let clamped = clamp(v, -500.0, 500.0);
  return bitcast<u32>(i32(round(clamped * RIGID_SCALE)));
}

fn fromFixedRigid(bits: u32) -> f32 {
  return f32(bitcast<i32>(bits)) / RIGID_SCALE;
}

fn isBadFloat(v: f32) -> bool {
  return (v != v) || (abs(v) > 1e12);
}

// Exact closest point on triangle (a, b, c) to query point p, returned as barycentric weights (u, v, w).
// Based on Christer Ericson, Real-Time Collision Detection §5.1.5 (branch-clean Voronoi regions).
fn closestPointTriBary(p: vec3f, a: vec3f, b: vec3f, c: vec3f) -> vec3f {
  let ab = b - a;
  let ac = c - a;
  let ap = p - a;
  let d1 = dot(ab, ap);
  let d2 = dot(ac, ap);
  if (d1 <= 0.0 && d2 <= 0.0) {
    return vec3f(1.0, 0.0, 0.0);
  }

  let bp = p - b;
  let d3 = dot(ab, bp);
  let d4 = dot(ac, bp);
  if (d3 >= 0.0 && d4 <= d3) {
    return vec3f(0.0, 1.0, 0.0);
  }

  let vc = d1 * d4 - d3 * d2;
  if (vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0) {
    let v = d1 / max(d1 - d3, 1e-12);
    return vec3f(1.0 - v, v, 0.0);
  }

  let cp = p - c;
  let d5 = dot(ab, cp);
  let d6 = dot(ac, cp);
  if (d6 >= 0.0 && d5 <= d6) {
    return vec3f(0.0, 0.0, 1.0);
  }

  let vb = d5 * d2 - d1 * d6;
  if (vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0) {
    let w = d2 / max(d2 - d6, 1e-12);
    return vec3f(1.0 - w, 0.0, w);
  }

  let va = d3 * d6 - d5 * d4;
  if (va <= 0.0 && (d4 - d3) >= 0.0 && (d5 - d6) >= 0.0) {
    let w = (d4 - d3) / max((d4 - d3) + (d5 - d6), 1e-12);
    return vec3f(0.0, 1.0 - w, w);
  }

  let denom = 1.0 / max(va + vb + vc, 1e-12);
  let v = vb * denom;
  let w = vc * denom;
  return vec3f(1.0 - v - w, v, w);
}

// Exact closest-point parameters (s, t) in [0, 1]^2 between 3D segments (p1, q1) and (p2, q2).
// Based on Christer Ericson, Real-Time Collision Detection §5.1.9.
fn closestSegmentSegment(p1: vec3f, q1: vec3f, p2: vec3f, q2: vec3f) -> vec2f {
  let d1 = q1 - p1;
  let d2 = q2 - p2;
  let r = p1 - p2;
  let a = dot(d1, d1);
  let e = dot(d2, d2);
  let f = dot(d2, r);

  var s = 0.0;
  var t = 0.0;
  if (a <= 1e-14 && e <= 1e-14) {
    return vec2f(0.0, 0.0);
  }
  if (a <= 1e-14) {
    t = clamp(f / e, 0.0, 1.0);
    return vec2f(0.0, t);
  }
  let c = dot(d1, r);
  if (e <= 1e-14) {
    s = clamp(-c / a, 0.0, 1.0);
    return vec2f(s, 0.0);
  }

  let b = dot(d1, d2);
  let denom = a * e - b * b;
  if (denom > 1e-8 * a * e) {
    s = clamp((b * f - c * e) / denom, 0.0, 1.0);
  } else {
    // Parallel or nearly-parallel segments (e.g. stacked panel diagonals): pick the midpoint
    // of the overlapping projection interval instead of s = 0 so EE detects face-interior bows!
    let s0 = clamp(dot(p2 - p1, d1) / a, 0.0, 1.0);
    let s1 = clamp(dot(q2 - p1, d1) / a, 0.0, 1.0);
    s = 0.5 * (s0 + s1);
  }

  t = (b * s + f) / e;
  if (t < 0.0) {
    t = 0.0;
    s = clamp(-c / a, 0.0, 1.0);
  } else if (t > 1.0) {
    t = 1.0;
    s = clamp((b - c) / a, 0.0, 1.0);
  }
  return vec2f(s, t);
}

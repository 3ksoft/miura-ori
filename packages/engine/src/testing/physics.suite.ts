import assert from "node:assert/strict";
import { buildOrigamiMesh } from "../mesh/build";
import {
  angleBisectorCrease,
  buildCustomOrigamiMesh,
  CUSTOM_BLUEPRINTS,
  foldPointToPointCrease,
  sliceFoldedMesh3D,
  type DrawnCrease,
} from "../mesh/creaseEditor";
import {
  createMiuraOriMesh,
  createQuadrupleFoldMesh,
  createSingleFoldMesh,
  createStagedCrossFoldMesh,
  createTripleFoldMesh,
} from "../mesh/patterns";
import { DEFAULT_SOLVER_CONFIG, type OrigamiEngine } from "../simulation";
import { registerSuite } from "./node";

function runFoldRamp(engine: OrigamiEngine, rampFrames: number, settleFrames: number, dt = 1 / 60): void {
  for (let f = 1; f <= rampFrames; f++) {
    engine.step(dt, f / rampFrames);
  }
  for (let f = 0; f < settleFrames; f++) {
    engine.step(dt, 1.0);
  }
}

function bboxXZ(verts: readonly { pos: [number, number, number] }[]) {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (const v of verts) {
    minX = Math.min(minX, v.pos[0]);
    maxX = Math.max(maxX, v.pos[0]);
    minY = Math.min(minY, v.pos[1]);
    maxY = Math.max(maxY, v.pos[1]);
    minZ = Math.min(minZ, v.pos[2]);
    maxZ = Math.max(maxZ, v.pos[2]);
  }
  return { spanX: maxX - minX, spanY: maxY - minY, spanZ: maxZ - minZ, minY, maxY };
}

registerSuite([
  {
    name: "1. Single fold sharp (+90 deg valley): exact angle, sign, area and zero stretch",
    async fn(engine) {
      engine.updateConfig({ ...DEFAULT_SOLVER_CONFIG, substeps: 8, iterations: 12 });
      const mesh = createSingleFoldMesh({ foldAngle: Math.PI / 2, bevelWidth: 0, segsAlongCrease: 6, panelSubdivs: 2 });
      engine.loadMesh(mesh);
      runFoldRamp(engine, 45, 45);

      const m = await engine.measureMetrics();
      const verts = await engine.readVertices();
      // Right-most vertices (uv.x === 1) must have lifted UP into +Y for a valley fold (+90 deg).
      const rightVerts = verts.filter((v) => v.uv[0] > 0.99);
      const meanRightY = rightVerts.reduce((s, v) => s + v.pos[1], 0) / rightVerts.length;

      console.log(
        `  [sharp +90] creaseErr=${m.maxCreaseErrorDeg.toFixed(2)}deg flatErr=${m.maxFlatErrorDeg.toFixed(2)}deg ` +
          `maxStrain=${(m.maxEdgeStrain * 100).toFixed(3)}% areaRatio=${m.areaRatio.toFixed(4)} rightY=${meanRightY.toFixed(3)}`,
      );

      assert.equal(m.nanCount, 0, "must have no NaNs");
      assert.ok(m.maxCreaseErrorDeg < 2.0, `crease error too high: ${m.maxCreaseErrorDeg} deg`);
      assert.ok(m.maxFlatErrorDeg < 2.0, `flat panel warped: ${m.maxFlatErrorDeg} deg`);
      assert.ok(m.maxEdgeStrain < 0.005, `edge strain too high: ${m.maxEdgeStrain}`);
      assert.ok(Math.abs(m.areaRatio - 1.0) < 0.005, `area drifted: ${m.areaRatio}`);
      assert.ok(meanRightY > 0.45 && meanRightY < 0.55, `valley fold right wing Y should be ~0.5, got ${meanRightY}`);
    },
  },
  {
    name: "2. Single fold sharp (-90 deg mountain): opposite sign (-Y wing)",
    async fn(engine) {
      engine.updateConfig({ ...DEFAULT_SOLVER_CONFIG, substeps: 8, iterations: 12 });
      const mesh = createSingleFoldMesh({ foldAngle: -Math.PI / 2, bevelWidth: 0, segsAlongCrease: 6, panelSubdivs: 2 });
      engine.loadMesh(mesh);
      runFoldRamp(engine, 45, 45);

      const m = await engine.measureMetrics();
      const verts = await engine.readVertices();
      const rightVerts = verts.filter((v) => v.uv[0] > 0.99);
      const meanRightY = rightVerts.reduce((s, v) => s + v.pos[1], 0) / rightVerts.length;

      console.log(
        `  [sharp -90] creaseErr=${m.maxCreaseErrorDeg.toFixed(2)}deg rightY=${meanRightY.toFixed(3)}`,
      );

      assert.equal(m.nanCount, 0);
      assert.ok(m.maxCreaseErrorDeg < 2.0, `crease error too high: ${m.maxCreaseErrorDeg} deg`);
      assert.ok(meanRightY < -0.45 && meanRightY > -0.55, `mountain fold right wing Y should be ~-0.5, got ${meanRightY}`);
    },
  },
  {
    name: "3. Single fold |._._.| ultra-thin bevel (w=0.002, +180 deg = 3 x 60 deg): real-paper speed & gap",
    async fn(engine) {
      engine.updateConfig({ ...DEFAULT_SOLVER_CONFIG, substeps: 8, iterations: 18 });
      const bevelWidth = 0.002;
      const mesh = createSingleFoldMesh({
        foldAngle: Math.PI,
        bevelWidth,
        segsAlongCrease: 6,
        panelSubdivs: 1,
      });
      engine.loadMesh(mesh);
      runFoldRamp(engine, 60, 60);

      const m = await engine.measureMetrics();
      const verts = await engine.readVertices();
      const rightVerts = verts.filter((v) => v.uv[0] > 0.99);
      const leftVerts = verts.filter((v) => v.uv[0] < 0.01);
      const meanRightX = rightVerts.reduce((s, v) => s + v.pos[0], 0) / rightVerts.length;
      const meanRightY = rightVerts.reduce((s, v) => s + v.pos[1], 0) / rightVerts.length;
      const meanLeftX = leftVerts.reduce((s, v) => s + v.pos[0], 0) / leftVerts.length;
      const expectedGap = bevelWidth * Math.sqrt(3);

      console.log(
        `  [ultra-thin w=0.002] verts=${mesh.verts.length} creaseErr=${m.maxCreaseErrorDeg.toFixed(2)}deg flatErr=${m.maxFlatErrorDeg.toFixed(2)}deg ` +
          `maxStrain=${(m.maxEdgeStrain * 100).toFixed(3)}% areaRatio=${m.areaRatio.toFixed(4)} ` +
          `gapY=${meanRightY.toFixed(4)} (expected ~${expectedGap.toFixed(4)}) xAlign=${Math.abs(meanRightX - meanLeftX).toFixed(4)}`,
      );

      assert.equal(m.nanCount, 0);
      assert.ok(m.maxCreaseErrorDeg < 2.0, `crease error too high: ${m.maxCreaseErrorDeg} deg`);
      assert.ok(m.maxEdgeStrain < 0.01, `edge strain too high: ${m.maxEdgeStrain}`);
      assert.ok(Math.abs(m.areaRatio - 1.0) < 0.01, `area drifted: ${m.areaRatio}`);
      assert.ok(
        meanRightY > 0.001 && Math.abs(meanRightY - expectedGap) < 0.02,
        `expected real-paper bevel gap ~${expectedGap.toFixed(4)}, got ${meanRightY.toFixed(4)}`,
      );
      assert.ok(Math.abs(meanRightX - meanLeftX) < 0.02, `folded halves did not align in X`);
    },
  },
  {
    name: "4. Miura-ori 4x4 (sharp): simultaneous 1-DOF folding, auxetic XZ contraction, exact kinematics",
    async fn(engine) {
      engine.updateConfig({ ...DEFAULT_SOLVER_CONFIG, substeps: 8, iterations: 14 });
      const mesh = createMiuraOriMesh({ cols: 4, rows: 4, gammaDeg: 75, closure: 0.72, bevelFrac: 0 });
      const flatBox = bboxXZ(mesh.verts);
      engine.loadMesh(mesh);
      runFoldRamp(engine, 80, 60);

      const m = await engine.measureMetrics();
      const foldedBox = bboxXZ(await engine.readVertices());
      const ratioX = foldedBox.spanX / flatBox.spanX;
      const ratioZ = foldedBox.spanZ / flatBox.spanZ;

      console.log(
        `  [miura sharp] creaseErr=${m.meanCreaseErrorDeg.toFixed(2)}deg (max ${m.maxCreaseErrorDeg.toFixed(2)}deg) ` +
          `flatErr=${m.meanFlatErrorDeg.toFixed(2)}deg maxStrain=${(m.maxEdgeStrain * 100).toFixed(3)}% ` +
          `areaRatio=${m.areaRatio.toFixed(4)} contractX=${ratioX.toFixed(3)} contractZ=${ratioZ.toFixed(3)} spanY=${foldedBox.spanY.toFixed(3)}`,
      );

      assert.equal(m.nanCount, 0);
      assert.ok(m.meanCreaseErrorDeg < 5.0, `mean crease error too high: ${m.meanCreaseErrorDeg} deg`);
      assert.ok(m.meanFlatErrorDeg < 5.0, `mean flat panel error too high: ${m.meanFlatErrorDeg} deg`);
      assert.ok(m.maxEdgeStrain < 0.02, `max edge strain too high: ${m.maxEdgeStrain}`);
      assert.ok(Math.abs(m.areaRatio - 1.0) < 0.02, `area ratio drifted: ${m.areaRatio}`);
      // Negative Poisson ratio: Miura-ori must contract simultaneously in BOTH X and Z!
      assert.ok(ratioX < 0.65, `Miura-ori did not contract enough in X: ${ratioX}`);
      assert.ok(ratioZ < 0.85, `Miura-ori did not contract enough in Z: ${ratioZ}`);
      assert.ok(foldedBox.spanY > 0.12, `Miura-ori did not pop into 3D: spanY=${foldedBox.spanY}`);
    },
  },
  {
    name: "5. Miura-ori 4x4 (|._._.| bevel + 2x2 vertex domes): auxetic 3D folding with beveled creases",
    async fn(engine) {
      engine.updateConfig({ ...DEFAULT_SOLVER_CONFIG, substeps: 8, iterations: 16 });
      const mesh = createMiuraOriMesh({ cols: 4, rows: 4, gammaDeg: 75, closure: 0.62, bevelFrac: 0.05 });
      const flatBox = bboxXZ(mesh.verts);
      engine.loadMesh(mesh);
      runFoldRamp(engine, 90, 60);

      const m = await engine.measureMetrics();
      const foldedBox = bboxXZ(await engine.readVertices());
      const ratioX = foldedBox.spanX / flatBox.spanX;
      const ratioZ = foldedBox.spanZ / flatBox.spanZ;

      console.log(
        `  [miura bevel] verts=${mesh.verts.length} hinges=${mesh.hinges.length} ` +
          `creaseErr=${m.meanCreaseErrorDeg.toFixed(2)}deg flatErr=${m.meanFlatErrorDeg.toFixed(2)}deg ` +
          `meanStrain=${(m.meanEdgeStrain * 100).toFixed(3)}% maxStrain=${(m.maxEdgeStrain * 100).toFixed(3)}% areaRatio=${m.areaRatio.toFixed(4)} ` +
          `contractX=${ratioX.toFixed(3)} contractZ=${ratioZ.toFixed(3)} spanY=${foldedBox.spanY.toFixed(3)}`,
      );

      assert.equal(m.nanCount, 0);
      assert.ok(m.meanCreaseErrorDeg < 12.0, `beveled Miura crease error too high: ${m.meanCreaseErrorDeg} deg`);
      assert.ok(Math.abs(m.areaRatio - 1.0) < 0.03, `area ratio drifted: ${m.areaRatio}`);
      assert.ok(ratioX < 0.72, `beveled Miura did not contract in X: ${ratioX}`);
      assert.ok(ratioZ < 0.65, `beveled Miura did not contract in Z: ${ratioZ}`);
      assert.ok(foldedBox.spanY > 0.15, `beveled Miura did not pop into 3D: ${foldedBox.spanY}`);
    },
  },
  {
    name: "6. Staged cross fold (sharp): stage 1 holds while stage 2 folds with Maekawa parity",
    async fn(engine) {
      engine.updateConfig({ ...DEFAULT_SOLVER_CONFIG, substeps: 8, iterations: 16 });
      const mesh = createStagedCrossFoldMesh({ bevelWidth: 0, segs: 2 });
      engine.loadMesh(mesh);
      runFoldRamp(engine, 90, 60);

      const m = await engine.measureMetrics();
      console.log(
        `  [staged sharp] creaseErr=${m.meanCreaseErrorDeg.toFixed(2)}deg flatErr=${m.meanFlatErrorDeg.toFixed(2)}deg ` +
          `meanStrain=${(m.meanEdgeStrain * 100).toFixed(3)}% maxStrain=${(m.maxEdgeStrain * 100).toFixed(3)}% areaRatio=${m.areaRatio.toFixed(4)}`,
      );

      assert.equal(m.nanCount, 0);
      assert.ok(m.meanCreaseErrorDeg < 2.0, `staged sharp crease error too high: ${m.meanCreaseErrorDeg} deg`);
      assert.ok(m.maxEdgeStrain < 0.01, `staged sharp edge strain too high: ${m.maxEdgeStrain}`);
      assert.ok(Math.abs(m.areaRatio - 1.0) < 0.01, `area drifted: ${m.areaRatio}`);
    },
  },
  {
    name: "7. Staged cross fold (|._._.| bevel): two-stage fold with 2x2 intersection dome",
    async fn(engine) {
      engine.updateConfig({ ...DEFAULT_SOLVER_CONFIG, substeps: 8, iterations: 16 });
      const mesh = createStagedCrossFoldMesh({ bevelWidth: 0.006, segs: 2 });
      engine.loadMesh(mesh);
      runFoldRamp(engine, 90, 60);

      const m = await engine.measureMetrics();
      console.log(
        `  [staged bevel] creaseErr=${m.meanCreaseErrorDeg.toFixed(2)}deg flatErr=${m.meanFlatErrorDeg.toFixed(2)}deg ` +
          `meanStrain=${(m.meanEdgeStrain * 100).toFixed(3)}% maxStrain=${(m.maxEdgeStrain * 100).toFixed(3)}% areaRatio=${m.areaRatio.toFixed(4)}`,
      );

      assert.equal(m.nanCount, 0);
      assert.ok(m.meanCreaseErrorDeg < 15.0, `staged bevel crease error too high: ${m.meanCreaseErrorDeg} deg`);
      assert.ok(m.meanEdgeStrain < 0.03, `mean edge strain too high: ${m.meanEdgeStrain}`);
      assert.ok(Math.abs(m.areaRatio - 1.0) < 0.01, `area drifted: ${m.areaRatio}`);
    },
  },
  {
    name: "8. Angular damping analytical decay: free spinning flat sheet follows w(t) = w0 * exp(-drag*t)",
    async fn(engine) {
      const w0 = 6.0;
      const drag = 4.0;
      const totalT = 0.5;
      const frames = 30;
      const dt = totalT / frames;
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 8,
        globalDrag: 0,
        angularDrag: drag,
        maxAngularAccel: -1,
      });

      const mesh = createSingleFoldMesh({ foldAngle: 0, bevelWidth: 0, segsAlongCrease: 4, panelSubdivs: 2, pinBase: false });
      for (const v of mesh.verts) {
        // Pure rigid rotation around Y: v = (0, w0, 0) x (x, y, z) = (w0*z, 0, -w0*x).
        v.vel = [w0 * v.pos[2], 0, -w0 * v.pos[0]];
      }
      engine.loadMesh(mesh);

      for (let f = 0; f < frames; f++) {
        engine.step(dt, 0);
      }

      const m = await engine.measureMetrics();
      const expected = w0 * Math.exp(-drag * totalT);
      console.log(
        `  [spin decay] omega=${m.angularSpeed.toFixed(3)} rad/s (expected ~${expected.toFixed(3)}) ` +
          `maxStrain=${(m.maxEdgeStrain * 100).toFixed(3)}%`,
      );

      assert.equal(m.nanCount, 0);
      assert.ok(
        Math.abs(m.angularSpeed - expected) < 0.35,
        `angular speed ${m.angularSpeed.toFixed(3)} diverged from analytical ${expected.toFixed(3)}`,
      );
      assert.ok(m.maxEdgeStrain < 0.01, `spinning sheet stretched: ${m.maxEdgeStrain}`);
    },
  },
  {
    name: "9. Ice-skater spin-up suppression: Miura-ori angular acceleration limiter prevents spin-up",
    async fn(engine) {
      const makeSpinningMiura = () => {
        const mesh = createMiuraOriMesh({ cols: 4, rows: 4, gammaDeg: 75, closure: 0.72, bevelFrac: 0, pinCenter: true });
        const w0 = 2.5;
        for (const v of mesh.verts) {
          if (v.invMass > 0) {
            v.vel = [w0 * v.pos[2], 0, -w0 * v.pos[0]];
          }
        }
        return mesh;
      };

      // A) Uncontrolled vacuum: inertia shrinks as Miura-ori folds -> ice-skater effect spins it up!
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 14,
        globalDrag: 0.1,
        dampingScale: 0,
        angularDrag: 0,
        maxAngularAccel: -1,
      });
      engine.loadMesh(makeSpinningMiura());
      runFoldRamp(engine, 60, 20);
      const rawMetrics = await engine.measureMetrics();

      // B) Controlled: angular acceleration limiter + angular drag suppresses spin-up without hurting fold accuracy.
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 14,
        globalDrag: 1.0,
        angularDrag: 10.0,
        maxAngularAccel: 2.0,
      });
      engine.loadMesh(makeSpinningMiura());
      runFoldRamp(engine, 60, 20);
      const dampedMetrics = await engine.measureMetrics();

      console.log(
        `  [ice-skater] uncontrolled omega=${rawMetrics.angularSpeed.toFixed(2)} rad/s | ` +
          `limited omega=${dampedMetrics.angularSpeed.toFixed(4)} rad/s creaseErr=${dampedMetrics.meanCreaseErrorDeg.toFixed(2)}deg`,
      );

      assert.equal(dampedMetrics.nanCount, 0);
      assert.ok(rawMetrics.angularSpeed > 3.0, `expected ice-skater spin-up > 3 rad/s without limiter, got ${rawMetrics.angularSpeed}`);
      assert.ok(dampedMetrics.angularSpeed < 0.05, `limited angular speed still too high: ${dampedMetrics.angularSpeed}`);
      assert.ok(dampedMetrics.meanCreaseErrorDeg < 1.0, `angular limiter hurt fold accuracy: ${dampedMetrics.meanCreaseErrorDeg} deg`);
    },
  },
  {
    name: "10. Zero phantom torque: unpinned zero-drag Miura-ori folds with ~0 rigid spin (Newton's 3rd law)",
    async fn(engine) {
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 14,
        globalDrag: 0,
        angularDrag: 0,
        maxAngularAccel: -1,
      });
      const mesh = createMiuraOriMesh({ cols: 4, rows: 4, gammaDeg: 75, closure: 0.72, bevelFrac: 0, pinCenter: false });
      engine.loadMesh(mesh);
      runFoldRamp(engine, 80, 60);

      const m = await engine.measureMetrics();
      console.log(
        `  [zero-torque] unpinned, zero-drag omega=${m.angularSpeed.toFixed(5)} rad/s ` +
          `creaseErr=${m.meanCreaseErrorDeg.toFixed(2)}deg maxStrain=${(m.maxEdgeStrain * 100).toFixed(3)}%`,
      );

      assert.equal(m.nanCount, 0);
      assert.ok(m.angularSpeed < 0.4, `constraints injected large phantom spin: ${m.angularSpeed} rad/s`);
      assert.ok(m.meanCreaseErrorDeg < 0.5, `crease error too high: ${m.meanCreaseErrorDeg} deg`);
    },
  },
  {
    name: "11. Zero-overshoot step-jump on |._._.| bevel (+180 deg): never penetrates bottom sheet, no bounce",
    async fn(engine) {
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 16,
        dampingScale: 1.5,
      });
      const bevelWidth = 0.025;
      const mesh = createSingleFoldMesh({
        foldAngle: Math.PI,
        bevelWidth,
        segsAlongCrease: 6,
        panelSubdivs: 2,
      });
      engine.loadMesh(mesh);

      // Fast 0.6s ramp + settle, sampling tip Y every 10 frames to ensure it NEVER plunges below y = 0!
      let minRightY = Infinity;
      const tipSamples: number[] = [];
      for (let f = 1; f <= 160; f++) {
        const goal = Math.min(1, f / 35);
        engine.step(1 / 60, goal);
        if (f % 16 === 0) {
          const verts = await engine.readVertices();
          const rightVerts = verts.filter((v) => v.uv[0] > 0.99);
          const meanRightY = rightVerts.reduce((s, v) => s + v.pos[1], 0) / rightVerts.length;
          minRightY = Math.min(minRightY, meanRightY);
          tipSamples.push(meanRightY);
        }
      }

      const m = await engine.measureMetrics();
      const finalY = tipSamples[tipSamples.length - 1]!;
      const expectedGap = bevelWidth * Math.sqrt(3);
      console.log(
        `  [no-overshoot] samples=[${tipSamples.map((y) => y.toFixed(3)).join(", ")}] ` +
          `minRightY=${minRightY.toFixed(4)} finalY=${finalY.toFixed(4)} (expected ~${expectedGap.toFixed(4)}) ` +
          `creaseErr=${m.maxCreaseErrorDeg.toFixed(2)}deg`,
      );

      assert.equal(m.nanCount, 0);
      assert.ok(minRightY > 0.0, `top flap penetrated through bottom sheet! minRightY=${minRightY.toFixed(4)}`);
      assert.ok(m.maxCreaseErrorDeg < 3.5, `crease error too high: ${m.maxCreaseErrorDeg} deg`);
      assert.ok(
        finalY > 0.02 && Math.abs(finalY - expectedGap) < 0.07,
        `final gap ${finalY.toFixed(4)} far from expected ${expectedGap.toFixed(4)}`,
      );
    },
  },
  {
    name: "12. Break limit: hinge breaks cleanly once angle exceeds breakAngle",
    async fn(engine) {
      engine.updateConfig({ ...DEFAULT_SOLVER_CONFIG, substeps: 8, iterations: 12 });
      const mesh = createSingleFoldMesh({
        foldAngle: (150 * Math.PI) / 180,
        bevelWidth: 0,
        segsAlongCrease: 4,
        panelSubdivs: 2,
        material: { hingeBreakAngle: (60 * Math.PI) / 180 },
      });
      engine.loadMesh(mesh);
      runFoldRamp(engine, 40, 10);

      const m = await engine.measureMetrics();
      console.log(`  [break] brokenCount=${m.brokenCount} nanCount=${m.nanCount}`);
      assert.equal(m.nanCount, 0);
      assert.ok(m.brokenCount >= 4, `expected crease hinges to break past 60 deg, got ${m.brokenCount}`);
    },
  },
  {
    name: "13. Triple fold 8-layer (sharp): 3 sequential stages fold into 8 stacked layers",
    async fn(engine) {
      engine.updateConfig({ ...DEFAULT_SOLVER_CONFIG, substeps: 8, iterations: 16 });
      const mesh = createTripleFoldMesh({ bevelWidth: 0 });
      const flatBox = bboxXZ(mesh.verts);
      engine.loadMesh(mesh);
      runFoldRamp(engine, 120, 60);

      const m = await engine.measureMetrics();
      const foldedBox = bboxXZ(await engine.readVertices());
      const ratioX = foldedBox.spanX / flatBox.spanX;
      const ratioZ = foldedBox.spanZ / flatBox.spanZ;
      console.log(
        `  [triple sharp] verts=${mesh.verts.length} creaseErr=${m.meanCreaseErrorDeg.toFixed(2)}deg ` +
          `flatErr=${m.meanFlatErrorDeg.toFixed(2)}deg maxStrain=${(m.maxEdgeStrain * 100).toFixed(3)}% ` +
          `areaRatio=${m.areaRatio.toFixed(4)} spanX=${ratioX.toFixed(3)} spanZ=${ratioZ.toFixed(3)}`,
      );

      assert.equal(m.nanCount, 0);
      assert.ok(m.meanCreaseErrorDeg < 1.0, `triple sharp crease error too high: ${m.meanCreaseErrorDeg} deg`);
      assert.ok(Math.abs(m.areaRatio - 1.0) < 0.01, `area drifted: ${m.areaRatio}`);
      assert.ok(ratioX < 0.35, `triple fold did not fold to ~1/4 width in X: ${ratioX}`);
      assert.ok(ratioZ < 0.55, `triple fold did not fold to ~1/2 height in Z: ${ratioZ}`);
    },
  },
  {
    name: "14. Bevel-width speed invariance: w=0.003 folds as fast as w=0.025 (Single, Staged 4-layer, Triple 8-layer)",
    async fn(engine) {
      engine.updateConfig({ ...DEFAULT_SOLVER_CONFIG, substeps: 8, iterations: 14, dampingScale: 1.2 });

      // A) Single fold speed comparison: 60-frame ramp + only 20 settle frames at w=0.025 vs w=0.003.
      engine.loadMesh(createSingleFoldMesh({ foldAngle: Math.PI, bevelWidth: 0.025, segsAlongCrease: 8, panelSubdivs: 1 }));
      runFoldRamp(engine, 60, 20);
      const mWide = await engine.measureMetrics();

      engine.loadMesh(createSingleFoldMesh({ foldAngle: Math.PI, bevelWidth: 0.003, segsAlongCrease: 8, panelSubdivs: 1 }));
      runFoldRamp(engine, 60, 20);
      const mThin = await engine.measureMetrics();

      // B) Staged cross fold 4-layer at w=0.003.
      engine.loadMesh(createStagedCrossFoldMesh({ bevelWidth: 0.003, segs: 2 }));
      runFoldRamp(engine, 120, 60);
      const mStaged = await engine.measureMetrics();

      // C) Triple fold 8-layer at w=0.004.
      const tripleMesh = createTripleFoldMesh({ bevelWidth: 0.004 });
      const flatBox = bboxXZ(tripleMesh.verts);
      engine.loadMesh(tripleMesh);
      runFoldRamp(engine, 180, 60);
      const mTriple = await engine.measureMetrics();
      const foldedBox = bboxXZ(await engine.readVertices());
      const rx = foldedBox.spanX / flatBox.spanX;
      const rz = foldedBox.spanZ / flatBox.spanZ;

      console.log(
        `  [bevel speed] single w=0.025 err=${mWide.meanCreaseErrorDeg.toFixed(2)}deg | w=0.003 err=${mThin.meanCreaseErrorDeg.toFixed(2)}deg\n` +
          `  [staged w=0.003] creaseErr=${mStaged.meanCreaseErrorDeg.toFixed(2)}deg flatErr=${mStaged.meanFlatErrorDeg.toFixed(2)}deg area=${mStaged.areaRatio.toFixed(4)}\n` +
          `  [triple w=0.004] creaseErr=${mTriple.meanCreaseErrorDeg.toFixed(2)}deg flatErr=${mTriple.meanFlatErrorDeg.toFixed(2)}deg spanX=${rx.toFixed(3)} spanZ=${rz.toFixed(3)} area=${mTriple.areaRatio.toFixed(4)}`,
      );

      assert.equal(mWide.nanCount + mThin.nanCount + mStaged.nanCount + mTriple.nanCount, 0);
      assert.ok(mThin.meanCreaseErrorDeg < 1.0, `w=0.003 single fold too slow: ${mThin.meanCreaseErrorDeg} deg`);
      assert.ok(mStaged.meanCreaseErrorDeg < 18.0, `w=0.003 staged cross fold error too high: ${mStaged.meanCreaseErrorDeg} deg`);
      assert.ok(mTriple.meanCreaseErrorDeg < 25.0, `w=0.004 triple fold error too high: ${mTriple.meanCreaseErrorDeg} deg`);
      assert.ok(rx < 0.35 && rz < 0.55, `w=0.004 triple fold did not collapse into 8-layer stack: spanX=${rx}, spanZ=${rz}`);
      assert.ok(Math.abs(mTriple.areaRatio - 1.0) < 0.01, `w=0.004 triple fold area drifted: ${mTriple.areaRatio}`);
    },
  },
  {
    name: "15. Concentric 4-layer nesting (zero Z-fighting) + Compliance=0x bevel stress test",
    async fn(engine) {
      // A) Concentric nesting: all 4 stacked layers of Staged Cross Fold must separate cleanly in Y (y0 < y1 < y2 < y3).
      engine.updateConfig({ ...DEFAULT_SOLVER_CONFIG, substeps: 8, iterations: 16, complianceScale: 1.0, dampingScale: 1.2 });
      const w = 0.005;
      const staged = createStagedCrossFoldMesh({ bevelWidth: w, segs: 2, stage2Angle: Math.PI });
      engine.loadMesh(staged);
      runFoldRamp(engine, 120, 60);
      const verts = await engine.readVertices();
      const corner = (uTarget: number, vTarget: number) =>
        verts.reduce((best, v) => {
          const d = Math.hypot(v.uv[0] - uTarget, v.uv[1] - vTarget);
          const db = Math.hypot(best.uv[0] - uTarget, best.uv[1] - vTarget);
          return d < db ? v : best;
        });
      // The 4 outer corners stack vertically above (-0.5, -0.5) in order: BL (0,0) < BR (1,0) < TR (1,1) < TL (0,1).
      const y0 = corner(0, 0).pos[1];
      const y1 = corner(1, 0).pos[1];
      const y2 = corner(1, 1).pos[1];
      const y3 = corner(0, 1).pos[1];
      // Check that the inner apex does not poke significantly past the outer apex in +Z.
      const outerApex = verts[3 * 7 + 0]!;
      const innerApex = verts[3 * 7 + 6]!;
      const g = w * Math.sqrt(3);
      console.log(
        `  [concentric 4-layer] y=[${y0.toFixed(4)}, ${y1.toFixed(4)}, ${y2.toFixed(4)}, ${y3.toFixed(4)}] (unit g=${g.toFixed(4)}) ` +
          `zApex outer=${outerApex.pos[2].toFixed(4)} inner=${innerApex.pos[2].toFixed(4)}`,
      );
      assert.ok(y1 - y0 > g * 0.5, `layer 1 did not clear layer 0: y0=${y0}, y1=${y1}`);
      assert.ok(y2 - y1 > g * 0.5, `layer 2 did not clear layer 1 (Z-fighting!): y1=${y1}, y2=${y2}`);
      assert.ok(y3 - y2 > g * 0.5, `layer 3 did not clear layer 2 (Z-fighting!): y2=${y2}, y3=${y3}`);
      assert.ok(
        innerApex.pos[2] - outerApex.pos[2] < w * 0.3,
        `inner bevel nose poked far past outer bevel! zOuter=${outerApex.pos[2]}, zInner=${innerApex.pos[2]}`,
      );

      // B) Stress test across GUI beveled presets at both compliance=1.0x and compliance=0.0x!
      const cases = [
        { name: "miura-w006-1x", comp: 1.0, damp: 1.2, goal: 1.0, mesh: createMiuraOriMesh({ cols: 4, rows: 4, gammaDeg: 75, closure: 0.62, bevelFrac: 0.018 }), ramp: 100 },
        { name: "miura-w003-1x", comp: 1.0, damp: 1.2, goal: 1.0, mesh: createMiuraOriMesh({ cols: 4, rows: 4, gammaDeg: 75, closure: 0.62, bevelFrac: 0.009 }), ramp: 100 },
        { name: "miura-w006-0x", comp: 0.0, damp: 1.2, goal: 1.0, mesh: createMiuraOriMesh({ cols: 4, rows: 4, gammaDeg: 75, closure: 0.62, bevelFrac: 0.018 }), ramp: 100 },
        { name: "triple-w006-1x", comp: 1.0, damp: 1.2, goal: 1.0, mesh: createTripleFoldMesh({ bevelWidth: 0.006 }), ramp: 160 },
        { name: "triple-w003-1x", comp: 1.0, damp: 1.2, goal: 1.0, mesh: createTripleFoldMesh({ bevelWidth: 0.003 }), ramp: 160 },
        { name: "triple-w006-0x", comp: 0.0, damp: 1.2, goal: 1.0, mesh: createTripleFoldMesh({ bevelWidth: 0.006 }), ramp: 160 },
        { name: "triple-1.5pm-24%-10x", comp: 10.0, damp: 3.0, goal: 0.24, mesh: createTripleFoldMesh({ bevelWidth: 0.0015 }), ramp: 50 },
        { name: "staged-w004-0x", comp: 0.0, damp: 1.2, goal: 1.0, mesh: createStagedCrossFoldMesh({ bevelWidth: 0.004, segs: 2 }), ramp: 120 },
        { name: "single-w003-0x", comp: 0.0, damp: 1.2, goal: 1.0, mesh: createSingleFoldMesh({ foldAngle: Math.PI, bevelWidth: 0.003, segsAlongCrease: 8, panelSubdivs: 1 }), ramp: 60 },
      ];
      let failures = 0;
      for (const c of cases) {
        engine.updateConfig({ ...DEFAULT_SOLVER_CONFIG, substeps: 8, iterations: 14, complianceScale: c.comp, dampingScale: c.damp });
        engine.loadMesh(c.mesh);
        for (let f = 1; f <= c.ramp; f++) engine.step(1 / 60, (c.goal * f) / c.ramp);
        for (let f = 0; f < 30; f++) engine.step(1 / 60, c.goal);
        const m = await engine.measureMetrics();
        const ok = m.nanCount === 0 && Math.abs(m.areaRatio - 1.0) < 0.06 && m.meanCreaseErrorDeg < 30 && m.meanFlatErrorDeg < 30;
        if (!ok) failures++;
        console.log(
          `  [${c.name}] ${ok ? "OK" : "FAIL"} creaseErr=${m.meanCreaseErrorDeg.toFixed(2)}deg flatErr=${m.meanFlatErrorDeg.toFixed(2)}deg ` +
            `maxStrain=${(m.maxEdgeStrain * 100).toFixed(1)}% area=${m.areaRatio.toFixed(4)} nan=${m.nanCount}`,
        );
      }
      assert.equal(failures, 0, `${failures} GUI bevel stress cases failed/exploded`);
    },
  },
  {
    name: "16. Violent slider scrubbing (instant 0%->100%->0%->100% jumps): slew-rate limiter prevents tangling/explosions",
    async fn(engine) {
      const cases = [
        { name: "scrub-miura-bevel", mesh: createMiuraOriMesh({ cols: 4, rows: 4, gammaDeg: 75, closure: 0.62, bevelFrac: 0.018 }) },
        { name: "scrub-staged-bevel", mesh: createStagedCrossFoldMesh({ bevelWidth: 0.004, segs: 2 }) },
        { name: "scrub-triple-bevel", mesh: createTripleFoldMesh({ bevelWidth: 0.004 }) },
      ];
      for (const c of cases) {
        engine.updateConfig({
          ...DEFAULT_SOLVER_CONFIG,
          substeps: 8,
          iterations: 14,
          dampingScale: 1.2,
          maxFoldRate: 0.5,
        });
        engine.loadMesh(c.mesh);
        // Simulate clicking directly to 100%, then snapping to 0% halfway, then slamming back to 100%!
        for (let f = 0; f < 70; f++) engine.step(1 / 60, 1.0);
        for (let f = 0; f < 55; f++) engine.step(1 / 60, 0.0);
        for (let f = 0; f < 170; f++) engine.step(1 / 60, 1.0);
        const m = await engine.measureMetrics();
        console.log(
          `  [${c.name}] progress=${(engine.foldProgress * 100).toFixed(0)}% creaseErr=${m.meanCreaseErrorDeg.toFixed(2)}deg ` +
            `flatErr=${m.meanFlatErrorDeg.toFixed(2)}deg area=${m.areaRatio.toFixed(4)} nan=${m.nanCount}`,
        );
        assert.equal(m.nanCount, 0, `${c.name} produced NaNs during scrubbing`);
        assert.ok(Math.abs(m.areaRatio - 1.0) < 0.05, `${c.name} exploded during scrubbing: area=${m.areaRatio}`);
        assert.ok(m.meanCreaseErrorDeg < 28, `${c.name} tangled during scrubbing: creaseErr=${m.meanCreaseErrorDeg}`);
      }
    },
  },
  {
    name: "17. Self-collision analytical drop: free sheet falling under gravity lands cleanly at exact thickness h",
    async fn(engine) {
      const h = 0.015;
      // Build 2 disjoint flat 2x2 sheets: bottom pinned at y=0 (uv in [0,1]), top free at y=0.07 (uv in [10,11]).
      const positions: [number, number, number][] = [];
      const uvs: [number, number][] = [];
      const triangles: [number, number, number][] = [];
      const pinned: number[] = [];
      const addSheet = (y: number, uvOffX: number, pinAll: boolean, size: number) => {
        const base = positions.length;
        const n = 3;
        for (let iz = 0; iz < n; iz++) {
          for (let ix = 0; ix < n; ix++) {
            const u = ix / (n - 1);
            const v = iz / (n - 1);
            positions.push([(u - 0.5) * size, y, (v - 0.5) * size]);
            uvs.push([u + uvOffX, v]);
            if (pinAll) pinned.push(base + iz * n + ix);
          }
        }
        for (let iz = 0; iz < n - 1; iz++) {
          for (let ix = 0; ix < n - 1; ix++) {
            const v00 = base + iz * n + ix;
            const v10 = v00 + 1;
            const v01 = v00 + n;
            const v11 = v01 + 1;
            triangles.push([v00, v01, v11], [v00, v11, v10]);
          }
        }
      };
      addSheet(0.0, 0.0, true, 1.0);
      addSheet(0.07, 10.0, false, 0.7);

      const mesh = buildOrigamiMesh({
        name: "Two-Sheet Drop",
        positions,
        uvs,
        triangles,
        creases: [],
        pinned,
      });

      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 12,
        gravity: [0, -4.0, 0],
        globalDrag: 1.5,
        dampingScale: 1.0,
        selfCollision: true,
        collisionThickness: h,
        collisionExclusionUv: 0.05,
        collisionFriction: 0.4,
      });
      engine.loadMesh(mesh);
      for (let f = 0; f < 100; f++) {
        engine.step(1 / 60, 0);
      }

      const m = await engine.measureMetrics();
      const verts = await engine.readVertices();
      const topVerts = verts.slice(9);
      const minY = Math.min(...topVerts.map((v) => v.pos[1]));
      const meanY = topVerts.reduce((s, v) => s + v.pos[1], 0) / topVerts.length;
      const maxVy = Math.max(...topVerts.map((v) => Math.abs(v.vel[1])));

      console.log(
        `  [vt drop] minY=${minY.toFixed(5)} meanY=${meanY.toFixed(5)} (expected h=${h.toFixed(5)}) max|vy|=${maxVy.toFixed(4)} nan=${m.nanCount}`,
      );

      assert.equal(m.nanCount, 0);
      assert.ok(minY > h * 0.85, `top sheet penetrated bottom sheet! minY=${minY} vs h=${h}`);
      assert.ok(Math.abs(meanY - h) < 0.0025, `resting height ${meanY} diverged from thickness ${h}`);
      assert.ok(maxVy < 0.15, `top sheet still bouncing: max|vy|=${maxVy}`);
    },
  },
  {
    name: "18. Self-collision on folded origami: enforces thickness on Single Fold & stabilizes 4/8-layer stacks",
    async fn(engine) {
      // A) Single fold with thin bevel w=0.002 (natural gap 0.0035), but physical contact thickness h=0.012:
      // VT self-collision must hold the top flap up near y ~ 0.012 instead of collapsing to 0.0035!
      const hSingle = 0.012;
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 14,
        dampingScale: 1.2,
        selfCollision: true,
        collisionThickness: hSingle,
        collisionExclusionUv: 0.04,
        collisionFriction: 0.35,
      });
      engine.loadMesh(createSingleFoldMesh({ foldAngle: Math.PI, bevelWidth: 0.002, segsAlongCrease: 6, panelSubdivs: 1 }));
      runFoldRamp(engine, 60, 40);
      const vertsA = await engine.readVertices();
      const rightA = vertsA.filter((v) => v.uv[0] > 0.99);
      const gapA = rightA.reduce((s, v) => s + v.pos[1], 0) / rightA.length;
      const mA = await engine.measureMetrics();

      // B) Staged cross fold 4-layer (w=0.004, 180 deg) with self-collision ON.
      const wB = 0.004;
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 14,
        dampingScale: 1.2,
        selfCollision: true,
        collisionThickness: wB * 1.55,
        collisionExclusionUv: wB * 2.2,
        collisionFriction: 0.35,
      });
      engine.loadMesh(createStagedCrossFoldMesh({ bevelWidth: wB, segs: 2, stage2Angle: Math.PI }));
      runFoldRamp(engine, 120, 50);
      const mB = await engine.measureMetrics();
      const vertsB = await engine.readVertices();
      const cornerB = (u: number, v: number) =>
        vertsB.reduce((b, x) => (Math.hypot(x.uv[0] - u, x.uv[1] - v) < Math.hypot(b.uv[0] - u, b.uv[1] - v) ? x : b));
      const ysB = [cornerB(0, 0).pos[1], cornerB(1, 0).pos[1], cornerB(1, 1).pos[1], cornerB(0, 1).pos[1]];

      // C) Triple fold 8-layer (w=0.005, full 180 deg!) with self-collision ON: all 8 layers strictly ordered!
      const wC = 0.005;
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 14,
        dampingScale: 1.2,
        selfCollision: true,
        collisionThickness: wC * 1.55,
        collisionExclusionUv: wC * 2.2,
        collisionFriction: 0.35,
      });
      engine.loadMesh(createTripleFoldMesh({ bevelWidth: wC }));
      runFoldRamp(engine, 180, 60);
      const mC = await engine.measureMetrics();
      const vertsC = await engine.readVertices();
      const cornerC = (u: number, v: number) =>
        vertsC.reduce((b, x) => (Math.hypot(x.uv[0] - u, x.uv[1] - v) < Math.hypot(b.uv[0] - u, b.uv[1] - v) ? x : b));
      const ysC = [
        cornerC(0, 0).pos[1],
        cornerC(1, 0).pos[1],
        cornerC(1, 1).pos[1],
        cornerC(0, 1).pos[1],
        cornerC(0.49, 1).pos[1],
        cornerC(0.51, 1).pos[1],
        cornerC(0.51, 0).pos[1],
        cornerC(0.49, 0).pos[1],
      ];
      let ordered8 = true;
      for (let i = 1; i < 8; i++) if (ysC[i]! <= ysC[i - 1]!) ordered8 = false;

      console.log(
        `  [vt single h=0.012] gapY=${gapA.toFixed(4)} (bevel alone ~0.0035) area=${mA.areaRatio.toFixed(4)} nan=${mA.nanCount}\n` +
          `  [vt staged 4-layer] y=[${ysB.map((y) => y.toFixed(4)).join(", ")}] creaseErr=${mB.meanCreaseErrorDeg.toFixed(2)}deg area=${mB.areaRatio.toFixed(4)} nan=${mB.nanCount}\n` +
          `  [vt triple 8-layer] ordered8=${ordered8} y8=[${ysC.map((y) => y.toFixed(4)).join(", ")}] creaseErr=${mC.meanCreaseErrorDeg.toFixed(2)}deg area=${mC.areaRatio.toFixed(4)} nan=${mC.nanCount}`,
      );

      assert.equal(mA.nanCount + mB.nanCount + mC.nanCount, 0);
      assert.ok(gapA > 0.009, `self-collision did not hold single-fold gap above bevel: gapY=${gapA}`);
      assert.ok(ysB[1]! > ysB[0]! + 0.003 && ysB[2]! > ysB[1]! + 0.003 && ysB[3]! > ysB[2]! + 0.003, `4-layer stack collapsed: ${ysB}`);
      assert.ok(ordered8, `8-layer triple fold layers not strictly ordered: ${ysC}`);
      assert.ok(Math.abs(mB.areaRatio - 1.0) < 0.02 && Math.abs(mC.areaRatio - 1.0) < 0.02, `area drifted with self-collision`);
      assert.ok(mC.meanCreaseErrorDeg < 25, `triple fold diverged with self-collision: ${mC.meanCreaseErrorDeg}`);
    },
  },
  {
    name: "19. Edge-Edge (EE) X-crossing self-collision: perpendicular narrow strips stop at exact thickness h with zero vertex overlap",
    async fn(engine) {
      const h = 0.02;
      // Bottom strip lies along X (length 1.0, width 0.08, pinned at y=0).
      // Top strip lies perpendicular along Z (length 1.0, width 0.08, free at y=0.07):
      // Its vertices sit at z = ±0.5, FAR outside the bottom strip's triangles (|z| <= 0.04),
      // so VT sees ZERO contacts — ONLY Edge-Edge (EE) collision can stop the crossing strips!
      const positions: [number, number, number][] = [
        // Bottom strip along X (pinned)
        [-0.5, 0.0, -0.04],
        [0.5, 0.0, -0.04],
        [-0.5, 0.0, 0.04],
        [0.5, 0.0, 0.04],
        // Top strip along Z (free, uv shifted by +10)
        [-0.04, 0.07, -0.5],
        [0.04, 0.07, -0.5],
        [-0.04, 0.07, 0.5],
        [0.04, 0.07, 0.5],
      ];
      const uvs: [number, number][] = [
        [0, 0],
        [1, 0],
        [0, 0.08],
        [1, 0.08],
        [10, 0],
        [10.08, 0],
        [10, 1],
        [10.08, 1],
      ];
      const triangles: [number, number, number][] = [
        [0, 2, 3],
        [0, 3, 1],
        [4, 6, 7],
        [4, 7, 5],
      ];
      const mesh = buildOrigamiMesh({
        name: "Crossed Strips EE",
        positions,
        uvs,
        triangles,
        creases: [],
        pinned: [0, 1, 2, 3],
      });

      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 14,
        gravity: [0, -3.0, 0],
        globalDrag: 2.0,
        dampingScale: 1.0,
        selfCollision: true,
        collisionThickness: h,
        collisionExclusionUv: 0.05,
        collisionFriction: 0.35,
      });
      engine.loadMesh(mesh);
      for (let f = 0; f < 100; f++) {
        engine.step(1 / 60, 0);
      }

      const m = await engine.measureMetrics();
      const verts = await engine.readVertices();
      const topVerts = verts.slice(4);
      const meanY = topVerts.reduce((s, v) => s + v.pos[1], 0) / topVerts.length;
      const minY = Math.min(...topVerts.map((v) => v.pos[1]));
      console.log(
        `  [ee x-cross] minY=${minY.toFixed(5)} meanY=${meanY.toFixed(5)} (expected h=${h.toFixed(5)}) nan=${m.nanCount}`,
      );

      assert.equal(m.nanCount, 0);
      assert.ok(minY > h * 0.85, `crossing strips sliced through each other! minY=${minY} vs h=${h}`);
      assert.ok(Math.abs(meanY - h) < 0.003, `EE resting height ${meanY} diverged from thickness ${h}`);
    },
  },
  {
    name: "20. Quadruple fold 16-layer (sharp & concentric |._._.| with VT+EE): 4 sequential stages stack 16 ordered layers",
    async fn(engine) {
      // A) Sharp 16-layer fold: exact 0.25 x 0.25 footprint & zero stretch.
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 16,
        dampingScale: 1.2,
        selfCollision: false,
      });
      const sharp = createQuadrupleFoldMesh({ bevelWidth: 0 });
      engine.loadMesh(sharp);
      runFoldRamp(engine, 220, 60);
      const mS = await engine.measureMetrics();
      const vertsS = await engine.readVertices();
      const boxS = bboxXZ(vertsS);
      console.log(
        `  [quad sharp] verts=${sharp.verts.length} creaseErr=${mS.meanCreaseErrorDeg.toFixed(2)}deg ` +
          `flatErr=${mS.meanFlatErrorDeg.toFixed(2)}deg maxStrain=${(mS.maxEdgeStrain * 100).toFixed(3)}% ` +
          `area=${mS.areaRatio.toFixed(4)} spanX=${boxS.spanX.toFixed(3)} spanZ=${boxS.spanZ.toFixed(3)}`,
      );
      assert.equal(mS.nanCount, 0);
      assert.ok(mS.meanCreaseErrorDeg < 1.5, `quad sharp creaseErr=${mS.meanCreaseErrorDeg}`);
      assert.ok(Math.abs(mS.areaRatio - 1.0) < 0.005, `quad sharp area=${mS.areaRatio}`);
      assert.ok(Math.abs(boxS.spanX - 0.25) < 0.02 && Math.abs(boxS.spanZ - 0.25) < 0.02, `quad sharp footprint ${boxS.spanX}x${boxS.spanZ}`);

      // B) Beveled 16-layer fold (w=0.002, concentric 1w..15w) with VT+EE self-collision ON.
      const w = 0.002;
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 14,
        dampingScale: 1.2,
        selfCollision: true,
        collisionThickness: w * 1.55,
        collisionExclusionUv: w * 2.2,
        collisionFriction: 0.35,
      });
      const bev = createQuadrupleFoldMesh({ bevelWidth: w });
      engine.loadMesh(bev);
      runFoldRamp(engine, 240, 80);
      const mB = await engine.measureMetrics();
      const vertsB = await engine.readVertices();
      const boxB = bboxXZ(vertsB);
      // Sample all 16 layers at their exact grid corners (nx=12, nz=12):
      // sx cols: 0->0, 1->5, 2->7, 3->11; sz rows: 0->0, 1->5, 2->7, 3->11.
      const nx = 12;
      const sxCol = [0, 5, 7, 11] as const;
      const szRow = [0, 5, 7, 11] as const;
      const layerOrder: readonly [number, number][] = [
        [0, 0], [3, 0], [3, 3], [0, 3], [1, 3], [2, 3], [2, 0], [1, 0],
        [1, 1], [2, 1], [2, 2], [1, 2], [0, 2], [3, 2], [3, 1], [0, 1],
      ];
      const y16 = layerOrder.map(([sx, sz]) => vertsB[szRow[sz]! * nx + sxCol[sx]!]!.pos[1]);
      let ordered16 = true;
      for (let i = 1; i < 16; i++) if (y16[i]! <= y16[i - 1]!) ordered16 = false;
      console.log(
        `  [quad bevel w=2‰] verts=${bev.verts.length} ordered16=${ordered16} ` +
          `creaseErr=${mB.meanCreaseErrorDeg.toFixed(2)}deg area=${mB.areaRatio.toFixed(4)} ` +
          `span=${boxB.spanX.toFixed(3)}x${boxB.spanZ.toFixed(3)} y=[${y16[0]!.toFixed(4)}..${y16[15]!.toFixed(4)}]`,
      );
      assert.equal(mB.nanCount, 0);
      assert.ok(ordered16, `16 layers not strictly ordered: ${y16.map((y) => y.toFixed(4)).join(", ")}`);
      assert.ok(Math.abs(mB.areaRatio - 1.0) < 0.04, `quad bevel area=${mB.areaRatio}`);
      assert.ok(mB.meanCreaseErrorDeg < 50, `quad bevel creaseErr=${mB.meanCreaseErrorDeg}`);
    },
  },
  {
    name: "21. Unpinned symmetric 0-G fold + full unfold recovery (zero corner clamp & zero 360-deg dome wind-up)",
    async fn(engine) {
      // A) Unpinned Triple Fold 3‰: fold 0 -> 1 then unfold 1 -> 0 must recover dead-flat (< 1 deg)!
      const w3 = 0.003;
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 14,
        dampingScale: 1.2,
        angularDrag: 10.0,
        maxAngularAccel: 2.0,
        selfCollision: true,
        collisionThickness: w3 * 1.55,
        collisionExclusionUv: w3 * 2.2,
        collisionFriction: 0.35,
      });
      engine.loadMesh(createTripleFoldMesh({ bevelWidth: w3, pinBase: false }));
      runFoldRamp(engine, 180, 50);
      const mTriFold = await engine.measureMetrics();
      for (let f = 1; f <= 180; f++) engine.step(1 / 60, 1.0 - f / 180);
      for (let f = 0; f < 50; f++) engine.step(1 / 60, 0.0);
      const mTriUnfold = await engine.measureMetrics();

      // B) Quadruple Fold 2‰ (full base-quad pin): fold 0 -> 1 then unfold 1 -> 0 must never wind up > 180 deg!
      const w4 = 0.002;
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 14,
        dampingScale: 1.2,
        selfCollision: true,
        collisionThickness: w4 * 1.55,
        collisionExclusionUv: w4 * 2.2,
        collisionFriction: 0.35,
      });
      engine.loadMesh(createQuadrupleFoldMesh({ bevelWidth: w4, pinBase: true }));
      runFoldRamp(engine, 240, 60);
      for (let f = 1; f <= 240; f++) engine.step(1 / 60, 1.0 - f / 240);
      for (let f = 0; f < 60; f++) engine.step(1 / 60, 0.0);
      const mQuadUnfold = await engine.measureMetrics();

      console.log(
        `  [free triple 3‰] foldErr=${mTriFold.meanCreaseErrorDeg.toFixed(2)}deg | ` +
          `unfold err=${mTriUnfold.meanCreaseErrorDeg.toFixed(2)}deg flat=${mTriUnfold.meanFlatErrorDeg.toFixed(2)}deg maxFlat=${mTriUnfold.maxFlatErrorDeg.toFixed(2)}deg\n` +
          `  [quad 2‰ unfold] err=${mQuadUnfold.meanCreaseErrorDeg.toFixed(2)}deg flat=${mQuadUnfold.meanFlatErrorDeg.toFixed(2)}deg maxFlat=${mQuadUnfold.maxFlatErrorDeg.toFixed(2)}deg`,
      );

      assert.equal(mTriFold.nanCount + mTriUnfold.nanCount + mQuadUnfold.nanCount, 0);
      assert.ok(mTriFold.meanCreaseErrorDeg < 24, `free triple foldErr=${mTriFold.meanCreaseErrorDeg}`);
      assert.ok(
        mTriUnfold.meanCreaseErrorDeg < 1.5 && mTriUnfold.meanFlatErrorDeg < 1.5,
        `free triple did not unfold flat: err=${mTriUnfold.meanCreaseErrorDeg} flat=${mTriUnfold.meanFlatErrorDeg}`,
      );
      assert.ok(
        mQuadUnfold.maxFlatErrorDeg < 185,
        `quad unfold wound up > 180 deg! maxFlat=${mQuadUnfold.maxFlatErrorDeg}`,
      );
      assert.ok(
        mQuadUnfold.meanFlatErrorDeg < 10 && mQuadUnfold.meanCreaseErrorDeg < 10,
        `quad did not unfold cleanly: err=${mQuadUnfold.meanCreaseErrorDeg} flat=${mQuadUnfold.meanFlatErrorDeg}`,
      );
    },
  },
  {
    name: "22. Custom Crease Studio (PSLG + Constrained Delaunay + Symmetry + Axioms 2 & 3): Waterbomb, Masu Box, Airplane & dangling segments",
    async fn(engine) {
      // 1. Verify Huzita-Hatori Axiom 2 (fold corner to opposite corner = exact diagonal) & Axiom 3 (angle bisector).
      const diag = foldPointToPointCrease([-0.5, -0.5], [0.5, 0.5], 0.5);
      assert.ok(diag !== null, "Axiom 2 diagonal failed");
      assert.ok(
        Math.abs(diag[0][0] + diag[0][1]) < 1e-4 && Math.abs(diag[1][0] + diag[1][1]) < 1e-4,
        `Axiom 2 perpendicular bisector wrong: ${JSON.stringify(diag)}`,
      );
      const bis = angleBisectorCrease([0, -0.5], [-0.5, 0], [0, -0.5], [0, 0.5], [-0.1, 0], 0.5);
      assert.ok(bis !== null, "Axiom 3 angle bisector failed");
      // 22.5 deg ray from (0, -0.5) hits z = +0.5 at x = -tan(22.5 deg) = -0.41421356.
      const xAtPosHalf = Math.abs(bis[0][1] - 0.5) < 1e-3 ? bis[0][0] : bis[1][0];
      assert.ok(Math.abs(xAtPosHalf + (Math.SQRT2 - 1)) < 1e-3, `Axiom 3 bisector x=${xAtPosHalf}`);

      // 2. Test all 3 starter blueprints (Waterbomb, Masu Box, Airplane) + an arbitrary dangling segment on GPU!
      const dangling: DrawnCrease[] = [
        { id: 1, a: [-0.5, 0], b: [0.15, 0], fullLine: false, kind: "valley", angleDeg: 110, step: 1, symmetry: "none" },
        { id: 2, a: [-0.5, -0.5], b: [0.5, 0.5], fullLine: true, kind: "mountain", angleDeg: 90, step: 1, symmetry: "none" },
      ];

      for (const [label, creases, frames, developable] of [
        ["waterbomb", CUSTOM_BLUEPRINTS.waterbomb!.creases, 90, true],
        ["masu-box", CUSTOM_BLUEPRINTS.masu!.creases, 100, true],
        ["airplane", CUSTOM_BLUEPRINTS.airplane!.creases, 180, true],
        ["cup", CUSTOM_BLUEPRINTS.cup!.creases, 240, true],
        ["dangling-cdt", dangling, 70, false],
      ] as const) {
        engine.updateConfig({
          ...DEFAULT_SOLVER_CONFIG,
          substeps: 8,
          iterations: 16,
          dampingScale: 1.5,
          angularDrag: 10.0,
          maxAngularAccel: 5.0,
          selfCollision: true,
          collisionThickness: 0.004,
          collisionExclusionUv: 0.025,
          collisionFriction: 0.35,
        });
        const mesh = buildCustomOrigamiMesh(creases, { pinBase: false });
        engine.loadMesh(mesh);
        runFoldRamp(engine, frames, 40);
        const m = await engine.measureMetrics();
        console.log(
          `  [custom ${label.padEnd(12)}] verts=${mesh.verts.length} tris=${mesh.tris.length} ` +
            `err=${m.meanCreaseErrorDeg.toFixed(2)}deg flat=${m.meanFlatErrorDeg.toFixed(2)}deg ` +
            `area=${m.areaRatio.toFixed(4)} nan=${m.nanCount}`,
        );
        assert.equal(m.nanCount, 0, `${label} produced NaN`);
        if (developable) {
          assert.ok(Math.abs(m.areaRatio - 1.0) < 0.015, `${label} area drifted: ${m.areaRatio}`);
          assert.ok(m.meanCreaseErrorDeg < 10, `${label} creaseErr too high: ${m.meanCreaseErrorDeg}`);
        } else {
          // Non-developable dangling endpoint must still triangulate cleanly and fold elastically without NaN.
          assert.ok(m.areaRatio > 0.85 && m.areaRatio < 1.15, `${label} elastic area out of bounds: ${m.areaRatio}`);
          assert.ok(m.meanCreaseErrorDeg < 45, `${label} diverged: ${m.meanCreaseErrorDeg}`);
        }
      }
    },
  },
  {
    name: "23. 3D Fold-Through-Layers slicer: slicing a folded sheet creates opposite M/V creases across all layers and folds together",
    async fn(engine) {
      // 1. Fold Paper Airplane Step 1 (45-deg nose flaps) on GPU using Pin Base so the base stays in y = 0.
      const step1: DrawnCrease[] = [
        {
          id: 1,
          a: [-0.5, 0.0],
          b: [0.0, -0.5],
          fullLine: false,
          kind: "valley",
          angleDeg: 175,
          step: 1,
          symmetry: "mirrorX",
        },
      ];
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 16,
        dampingScale: 1.5,
        selfCollision: true,
        collisionThickness: 0.004,
        collisionExclusionUv: 0.025,
        collisionFriction: 0.35,
      });
      const mesh1 = buildCustomOrigamiMesh(step1, { pinBase: true });
      engine.loadMesh(mesh1);
      runFoldRamp(engine, 80, 40);

      // 2. Slice the LIVE folded 3D mesh along the 22.5-deg dart line (0, -0.5) -> (-0.4142, +0.5) on both sides!
      const liveVerts = await engine.readVertices();
      const cuts: DrawnCrease[] = [];
      let cid = 10;
      for (const signX of [-1, 1] as const) {
        const dx = signX * (Math.SQRT2 - 1);
        const dz = 1.0;
        const len = Math.hypot(dx, dz);
        const ux = dx / len;
        const uz = dz / len;
        const sliced = sliceFoldedMesh3D(liveVerts, mesh1.tris, {
          planeOrigin: [0, 0, -0.5],
          planeNormal: [-uz, 0, ux],
          viewUp: [0, 1, 0],
          kind: "valley",
          angleDeg: 175,
          step: 2,
        });
        for (const s of sliced) cuts.push({ ...s, id: cid++ });
      }

      const valleys = cuts.filter((c) => c.kind === "valley");
      const mountains = cuts.filter((c) => c.kind === "mountain");
      console.log(
        `  [3D fold-through] sliced=${cuts.length} segments (valleys=${valleys.length} bottom, mountains=${mountains.length} upside-down flaps)`,
      );
      assert.ok(valleys.length >= 2, `expected valley cuts on bottom layer, got ${valleys.length}`);
      assert.ok(mountains.length >= 2, `expected auto-flipped mountain cuts on upside-down nose flaps, got ${mountains.length}`);

      // 3. Rebuild combined Step 1 + auto-sliced Step 2 mesh and fold both stages together cleanly on GPU!
      const combined = buildCustomOrigamiMesh([...step1, ...cuts], { pinBase: true });
      engine.loadMesh(combined);
      runFoldRamp(engine, 140, 50);
      const m2 = await engine.measureMetrics();
      console.log(
        `  [3D fold-through fold] verts=${combined.verts.length} tris=${combined.tris.length} ` +
          `err=${m2.meanCreaseErrorDeg.toFixed(2)}deg flat=${m2.meanFlatErrorDeg.toFixed(2)}deg ` +
          `area=${m2.areaRatio.toFixed(4)} nan=${m2.nanCount}`,
      );
      assert.equal(m2.nanCount, 0);
      assert.ok(Math.abs(m2.areaRatio - 1.0) < 0.02, `3D fold-through area drifted: ${m2.areaRatio}`);
      assert.ok(m2.meanCreaseErrorDeg < 12, `3D fold-through creaseErr too high: ${m2.meanCreaseErrorDeg}`);
    },
  },
  {
    name: "24. Coarse-mesh ET anti-piercing + Split-Impulse: impossible 4V # pinwheel stops cleanly instead of slicing through itself",
    async fn(engine) {
      const sub3 = (a: readonly number[], b: readonly number[]) => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
      const dot3 = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
      const cross3 = (a: readonly number[], b: readonly number[]) => [
        a[1]! * b[2]! - a[2]! * b[1]!,
        a[2]! * b[0]! - a[0]! * b[2]!,
        a[0]! * b[1]! - a[1]! * b[0]!,
      ];
      const segTriHit = (
        p0: readonly number[],
        p1: readonly number[],
        a: readonly number[],
        b: readonly number[],
        c: readonly number[],
      ): boolean => {
        const dir = sub3(p1, p0);
        const e1 = sub3(b, a);
        const e2 = sub3(c, a);
        const h = cross3(dir, e2);
        const det = dot3(e1, h);
        if (Math.abs(det) < 1e-12) return false;
        const inv = 1 / det;
        const s = sub3(p0, a);
        const u = inv * dot3(s, h);
        if (u <= 1e-3 || u >= 1 - 1e-3) return false;
        const q = cross3(s, e1);
        const v = inv * dot3(dir, q);
        if (v <= 1e-3 || u + v >= 1 - 1e-3) return false;
        const t = inv * dot3(e2, q);
        return t > 1e-3 && t < 1 - 1e-3;
      };

      // Radial-4 all-valley 170 deg # pinwheel (4V+0M at all 4 interior vertices: mathematically impossible
      // to fold flat, so flaps collide head-on with coarse long edges trying to stab through opposite faces).
      const pinwheel: DrawnCrease[] = [
        { id: 1, a: [-0.5, -0.5], b: [0.15, 0.5], fullLine: true, kind: "valley", angleDeg: 170, step: 1, symmetry: "radial4" },
      ];
      const mesh = buildCustomOrigamiMesh(pinwheel, { pinBase: false });
      engine.updateConfig({
        ...DEFAULT_SOLVER_CONFIG,
        substeps: 8,
        iterations: 14,
        stretchComplianceScale: 0,
        flatComplianceScale: 0,
        creaseComplianceScale: 0,
        dampingScale: 30,
        angularDrag: 0,
        maxAngularAccel: -1,
        selfCollision: true,
        collisionThickness: 0.004,
        collisionExclusionUv: 0.025,
        collisionFriction: 0.35,
      });
      engine.loadMesh(mesh);
      runFoldRamp(engine, 120, 0);

      const vs = await engine.readVertices();
      const m = await engine.measureMetrics();
      let disjointHits = 0;
      let share1Hits = 0;
      for (let i = 0; i < mesh.tris.length; i++) {
        const t1 = mesh.tris[i]!;
        const v1 = [t1.a, t1.b, t1.c];
        for (let j = i + 1; j < mesh.tris.length; j++) {
          const t2 = mesh.tris[j]!;
          const v2 = [t2.a, t2.b, t2.c];
          const sh = v1.filter((x) => v2.includes(x)).length;
          if (sh >= 2) continue;
          const p = [vs[t1.a]!.pos, vs[t1.b]!.pos, vs[t1.c]!.pos];
          const q = [vs[t2.a]!.pos, vs[t2.b]!.pos, vs[t2.c]!.pos];
          let hit = false;
          for (let e = 0; e < 3 && !hit; e++) {
            if (
              segTriHit(p[e]!, p[(e + 1) % 3]!, q[0]!, q[1]!, q[2]!) ||
              segTriHit(q[e]!, q[(e + 1) % 3]!, p[0]!, p[1]!, p[2]!)
            ) {
              hit = true;
            }
          }
          if (hit) {
            if (sh === 0) disjointHits++;
            else share1Hits++;
          }
        }
      }

      console.log(
        `  [et pinwheel 0.0x] disjoint=${disjointHits} share1=${share1Hits} ` +
          `err=${m.meanCreaseErrorDeg.toFixed(1)}deg area=${m.areaRatio.toFixed(4)} nan=${m.nanCount}`,
      );
      assert.equal(m.nanCount, 0);
      assert.ok(disjointHits <= 3 && share1Hits <= 2, `pinwheel pierced through itself: disjoint=${disjointHits}, share1=${share1Hits}`);
      assert.ok(m.meanCreaseErrorDeg > 25, `impossible 4V pinwheel folded through itself instead of blocking: err=${m.meanCreaseErrorDeg}`);
    },
  },
]);

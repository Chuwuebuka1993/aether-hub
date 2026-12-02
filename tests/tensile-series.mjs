import assert from 'node:assert/strict';
import { analyzeTensileSeries, tensileSeriesToCsv, tensileSeriesChartGeometry } from '../services/engineering/tensile.mjs';

const measurements = [
  { forceN: 0, extensionMm: 0 },
  { forceN: 1000, extensionMm: 0.1 },
  { forceN: 2000, extensionMm: 0.2 },
  { forceN: 3000, extensionMm: 0.3 }
];
const result = analyzeTensileSeries({
  areaMm2: 50,
  gaugeLengthMm: 100,
  measurements,
  elasticPointCount: 3
});
assert.equal(result.points.length, 4);
assert.equal(result.points[1].stressMPa, 20);
assert.equal(result.points[1].strain, 0.001);
assert.equal(result.maxStressMPa, 60);
assert.equal(result.maxStrain, 0.003);
assert.ok(Math.abs(result.elasticFit.modulusMPa - 20000) < 1e-8);
assert.ok(Math.abs(result.elasticFit.interceptMPa) < 1e-8);
assert.ok(Math.abs(result.elasticFit.rSquared - 1) < 1e-12);
assert.equal(measurements[1].forceN, 1000, 'analysis does not mutate input measurements');

const chart = tensileSeriesChartGeometry(result, { width: 640, height: 320, padding: 40 });
assert.deepEqual(chart.plot, { left: 40, top: 40, right: 600, bottom: 280 });
assert.equal(chart.points[0].x, 40);
assert.equal(chart.points[0].y, 280);
assert.equal(chart.points.at(-1).x, 600);
assert.equal(chart.points.at(-1).y, 40);
assert.equal(chart.maxStressMPa, 60);
assert.equal(chart.maxStrain, 0.003);
assert.throws(() => tensileSeriesChartGeometry(result, { width: 80, height: 320, padding: 40 }), /plot area/);
assert.throws(() => tensileSeriesChartGeometry(result, { width: Infinity, height: 320 }), /dimensions/);


const csv = tensileSeriesToCsv(result);
assert.equal(csv.split('\n')[0], 'point,force_N,extension_mm,engineering_stress_MPa,engineering_strain');
assert.match(csv, /2,1000,0\.1,20,0\.001/);
assert.equal(csv.split('\n').length, 5);

assert.throws(() => analyzeTensileSeries({ areaMm2: 0, gaugeLengthMm: 100, measurements, elasticPointCount: 3 }), /area/);
assert.throws(() => analyzeTensileSeries({ areaMm2: 50, gaugeLengthMm: 0, measurements, elasticPointCount: 3 }), /gauge length/i);
assert.throws(() => analyzeTensileSeries({ areaMm2: 50, gaugeLengthMm: 100, measurements: [{ forceN: 1, extensionMm: 0 }], elasticPointCount: 2 }), /at least 2/i);
assert.throws(() => analyzeTensileSeries({ areaMm2: 50, gaugeLengthMm: 100, measurements: Array.from({ length: 1001 }, () => ({ forceN: 1, extensionMm: 1 })), elasticPointCount: 2 }), /1000/);
assert.throws(() => analyzeTensileSeries({ areaMm2: 50, gaugeLengthMm: 100, measurements: [{ forceN: -1, extensionMm: 0 }, { forceN: 2, extensionMm: 1 }], elasticPointCount: 2 }), /non-negative/);
assert.throws(() => analyzeTensileSeries({ areaMm2: 50, gaugeLengthMm: 100, measurements: [{ forceN: 1, extensionMm: 0 }, { forceN: 2, extensionMm: Infinity }], elasticPointCount: 2 }), /finite/);
assert.throws(() => analyzeTensileSeries({ areaMm2: 50, gaugeLengthMm: 100, measurements, elasticPointCount: 1 }), /elastic point count/i);
assert.throws(() => analyzeTensileSeries({ areaMm2: 50, gaugeLengthMm: 100, measurements: [{ forceN: 0, extensionMm: 0 }, { forceN: 1, extensionMm: 0 }, { forceN: 2, extensionMm: 0.1 }], elasticPointCount: 2 }), /distinct strain/);
console.log('AFA tensile series analysis tests passed');

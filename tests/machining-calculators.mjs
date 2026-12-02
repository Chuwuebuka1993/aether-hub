import assert from 'node:assert/strict';
import {
  calculateSpindleSpeedRPM,
  calculateTurningFeedRate,
  calculateMillingFeedRate,
  calculateMetricTapDrill,
  calculateMillingMaterialRemovalRate
} from '../services/engineering/machining.mjs';

assert.ok(Math.abs(calculateSpindleSpeedRPM(120, 20) - 1909.859317) < 0.001);
assert.equal(calculateTurningFeedRate(0.2, 1000), 200);
assert.equal(calculateMillingFeedRate(0.05, 4, 2000), 400);
assert.equal(calculateMetricTapDrill(10, 1.5), 8.5);
assert.equal(calculateMillingMaterialRemovalRate(2, 10, 400), 8000);

for (const args of [[0, 20], [120, 0], [-10, 20], [120, Infinity]]) {
  assert.throws(() => calculateSpindleSpeedRPM(...args), /positive finite/);
}
assert.throws(() => calculateTurningFeedRate(0, 1000), /positive finite/);
assert.throws(() => calculateMillingFeedRate(0.05, 0, 2000), /positive integer/);
assert.throws(() => calculateMillingFeedRate(0.05, 4, -1), /positive finite/);
assert.throws(() => calculateMetricTapDrill(10, 10), /smaller than/);
assert.throws(() => calculateMillingMaterialRemovalRate(2, 0, 400), /positive finite/);
console.log('AFA machining calculation unit tests passed');

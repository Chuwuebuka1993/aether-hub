function requirePositiveFinite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(name + ' must be a positive finite number.');
  }
}

export function calculateSpindleSpeedRPM(cuttingSpeedMMin, diameterMm) {
  requirePositiveFinite(cuttingSpeedMMin, 'Cutting speed');
  requirePositiveFinite(diameterMm, 'Diameter');
  return (1000 * cuttingSpeedMMin) / (Math.PI * diameterMm);
}

export function calculateTurningFeedRate(feedMmPerRev, rpm) {
  requirePositiveFinite(feedMmPerRev, 'Feed per revolution');
  requirePositiveFinite(rpm, 'Spindle speed');
  return feedMmPerRev * rpm;
}

export function calculateMillingFeedRate(feedMmPerTooth, toothCount, rpm) {
  requirePositiveFinite(feedMmPerTooth, 'Feed per tooth');
  if (!Number.isSafeInteger(toothCount) || toothCount <= 0) {
    throw new RangeError('Tooth count must be a positive integer.');
  }
  requirePositiveFinite(rpm, 'Spindle speed');
  return feedMmPerTooth * toothCount * rpm;
}

export function calculateMetricTapDrill(majorDiameterMm, pitchMm) {
  requirePositiveFinite(majorDiameterMm, 'Thread major diameter');
  requirePositiveFinite(pitchMm, 'Thread pitch');
  if (pitchMm >= majorDiameterMm) {
    throw new RangeError('Thread pitch must be smaller than the major diameter.');
  }
  return majorDiameterMm - pitchMm;
}

export function calculateMillingMaterialRemovalRate(axialDepthMm, radialWidthMm, feedRateMmMin) {
  requirePositiveFinite(axialDepthMm, 'Axial depth of cut');
  requirePositiveFinite(radialWidthMm, 'Radial width of cut');
  requirePositiveFinite(feedRateMmMin, 'Table feed');
  return axialDepthMm * radialWidthMm * feedRateMmMin;
}

export const AFA_MACHINING_FORMULAS = Object.freeze({
  spindleSpeed: 'n = (1000 × Vc) / (π × D)',
  turningFeed: 'Vf = f × n',
  millingFeed: 'Vf = fz × z × n',
  metricTapDrill: 'Dtap ≈ Dmajor − pitch',
  millingMRR: 'Q = ap × ae × Vf'
});

if (typeof window !== 'undefined') {
  window.AFAEngineeringMachining = Object.freeze({
    calculateSpindleSpeedRPM,
    calculateTurningFeedRate,
    calculateMillingFeedRate,
    calculateMetricTapDrill,
    calculateMillingMaterialRemovalRate,
    formulas: AFA_MACHINING_FORMULAS
  });
}

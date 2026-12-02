function positiveFinite(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(label + ' must be a positive finite number.');
  }
}

export function analyzeTensileSeries(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Tensile analysis input must be an object.');
  }
  positiveFinite(input.areaMm2, 'Specimen area');
  positiveFinite(input.gaugeLengthMm, 'Gauge length');
  if (!Array.isArray(input.measurements) || input.measurements.length < 2) {
    throw new RangeError('At least 2 tensile measurements are required.');
  }
  if (input.measurements.length > 1000) {
    throw new RangeError('A tensile series is limited to 1000 measurements.');
  }
  const elasticPointCount = input.elasticPointCount;
  if (!Number.isSafeInteger(elasticPointCount) ||
      elasticPointCount < 2 || elasticPointCount > input.measurements.length) {
    throw new RangeError('Elastic point count must be an integer from 2 through the number of measurements.');
  }

  const points = input.measurements.map((measurement, index) => {
    if (!measurement || typeof measurement !== 'object' || Array.isArray(measurement)) {
      throw new TypeError('Measurement ' + (index + 1) + ' must be an object.');
    }
    const { forceN, extensionMm } = measurement;
    if (typeof forceN !== 'number' || !Number.isFinite(forceN) ||
        typeof extensionMm !== 'number' || !Number.isFinite(extensionMm)) {
      throw new RangeError('Measurement values must be finite numbers.');
    }
    if (forceN < 0 || extensionMm < 0) {
      throw new RangeError('Force and extension must be non-negative.');
    }
    return Object.freeze({
      point: index + 1,
      forceN,
      extensionMm,
      stressMPa: forceN / input.areaMm2,
      strain: extensionMm / input.gaugeLengthMm
    });
  });

  const fit = points.slice(0, elasticPointCount);
  const meanStrain = fit.reduce((sum, point) => sum + point.strain, 0) / fit.length;
  const meanStress = fit.reduce((sum, point) => sum + point.stressMPa, 0) / fit.length;
  const variance = fit.reduce((sum, point) => sum + (point.strain - meanStrain) ** 2, 0);
  if (!(variance > 0) || !Number.isFinite(variance)) {
    throw new RangeError('Elastic fit requires at least two distinct strain values.');
  }
  const covariance = fit.reduce(
    (sum, point) => sum + (point.strain - meanStrain) * (point.stressMPa - meanStress), 0
  );
  const modulusMPa = covariance / variance;
  const interceptMPa = meanStress - modulusMPa * meanStrain;
  const totalVariation = fit.reduce((sum, point) => sum + (point.stressMPa - meanStress) ** 2, 0);
  const residual = fit.reduce(
    (sum, point) => sum + (point.stressMPa - (modulusMPa * point.strain + interceptMPa)) ** 2, 0
  );
  const rSquared = totalVariation === 0 ? (residual === 0 ? 1 : 0) : 1 - residual / totalVariation;

  if (![modulusMPa, interceptMPa, rSquared].every(Number.isFinite)) {
    throw new RangeError('Tensile regression produced a non-finite result.');
  }

  return Object.freeze({
    points: Object.freeze(points),
    maxStressMPa: Math.max(...points.map(point => point.stressMPa)),
    maxStrain: Math.max(...points.map(point => point.strain)),
    elasticFit: Object.freeze({
      pointCount: elasticPointCount,
      modulusMPa,
      interceptMPa,
      rSquared: Math.max(0, Math.min(1, rSquared))
    })
  });
}

export function tensileSeriesToCsv(result) {
  if (!result || !Array.isArray(result.points) || result.points.length < 2 || result.points.length > 1000) {
    throw new TypeError('A valid tensile series result is required.');
  }
  const rows = ['point,force_N,extension_mm,engineering_stress_MPa,engineering_strain'];
  for (const point of result.points) {
    if (!point || ![point.point, point.forceN, point.extensionMm, point.stressMPa, point.strain].every(Number.isFinite)) {
      throw new TypeError('Tensile series contains an invalid data point.');
    }
    rows.push([
      point.point,
      point.forceN,
      point.extensionMm,
      point.stressMPa,
      point.strain
    ].join(','));
  }
  return rows.join('\n');
}

export function tensileSeriesChartGeometry(result, options = {}) {
  if (!result || !Array.isArray(result.points) || result.points.length < 2 || result.points.length > 1000) {
    throw new TypeError('A valid tensile series is required for charting.');
  }
  const width = options.width ?? 640;
  const height = options.height ?? 320;
  const padding = options.padding ?? 48;
  if (![width, height, padding].every(Number.isFinite) || width <= 0 || height <= 0 || padding < 0) {
    throw new RangeError('Chart dimensions must be finite and positive.');
  }
  if (width - 2 * padding <= 0 || height - 2 * padding <= 0) {
    throw new RangeError('Chart dimensions must leave a positive plot area.');
  }
  for (const point of result.points) {
    if (!point || !Number.isFinite(point.strain) || !Number.isFinite(point.stressMPa) ||
        point.strain < 0 || point.stressMPa < 0) {
      throw new TypeError('Tensile chart points must contain finite, non-negative strain and stress.');
    }
  }
  const maxStrain = Math.max(...result.points.map(point => point.strain));
  const maxStressMPa = Math.max(...result.points.map(point => point.stressMPa));
  const plot = Object.freeze({
    left: padding,
    top: padding,
    right: width - padding,
    bottom: height - padding
  });
  const strainScale = maxStrain > 0 ? maxStrain : 1;
  const stressScale = maxStressMPa > 0 ? maxStressMPa : 1;
  const points = result.points.map(point => Object.freeze({
    x: plot.left + (point.strain / strainScale) * (plot.right - plot.left),
    y: plot.bottom - (point.stressMPa / stressScale) * (plot.bottom - plot.top),
    strain: point.strain,
    stressMPa: point.stressMPa
  }));
  return Object.freeze({ width, height, plot, maxStrain, maxStressMPa, points: Object.freeze(points) });
}

if (typeof window !== 'undefined') {
  window.AFAEngineeringTensile = Object.freeze({
    analyzeTensileSeries,
    tensileSeriesToCsv,
    tensileSeriesChartGeometry
  });
}

export type DistanceThresholdKind = 'integer' | 'continuous';

export interface DistanceThresholdPolicy {
  kind: DistanceThresholdKind;
  inputStep: 1 | 'any';
  increment: number;
}

const INTEGER_DISTANCE_FIELDS = new Set(['snp', 'snps', 'mlst']);
const CONTINUOUS_DISTANCE_FIELDS = new Set([
  'tn93',
  'mean_genetic_distance',
  'heatmap-distance',
]);

function normalizeField(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

function finiteValues(values: Iterable<unknown>): number[] {
  const numericValues: number[] = [];

  for (const value of values) {
    if (value === null || value === undefined || value === '') {
      continue;
    }

    const numericValue = Number(value);
    if (Number.isFinite(numericValue)) {
      numericValues.push(numericValue);
    }
  }

  return numericValues;
}

export function resolveDistanceThresholdPolicy(
  field: unknown,
  defaultMetric: unknown,
  values: Iterable<unknown> = [],
): DistanceThresholdPolicy {
  const normalizedField = normalizeField(field) || 'distance';
  const normalizedMetric = normalizeField(defaultMetric) || 'snps';
  const numericValues = finiteValues(values);
  const containsFractionalValue = numericValues.some((value) => !Number.isInteger(value));

  let kind: DistanceThresholdKind;

  if (INTEGER_DISTANCE_FIELDS.has(normalizedField)) {
    kind = 'integer';
  } else if (CONTINUOUS_DISTANCE_FIELDS.has(normalizedField)) {
    kind = 'continuous';
  } else if (normalizedField === 'distance') {
    // Uploaded distance columns are sometimes fractional even when the launch
    // metric was left at SNPs. Preserve what the data actually contains.
    kind = containsFractionalValue || normalizedMetric === 'tn93'
      ? 'continuous'
      : 'integer';
  } else if (numericValues.length > 0) {
    // Alternate numeric filtering fields derive their behavior from their data
    // instead of inheriting an unrelated default genetic metric.
    kind = containsFractionalValue ? 'continuous' : 'integer';
  } else {
    kind = normalizedMetric === 'tn93' ? 'continuous' : 'integer';
  }

  return kind === 'integer'
    ? { kind, inputStep: 1, increment: 1 }
    : { kind, inputStep: 'any', increment: 0.001 };
}

export function normalizeDistanceThreshold(
  value: unknown,
  policy: DistanceThresholdPolicy,
): number {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    return numericValue;
  }

  return policy.kind === 'integer' ? Math.round(numericValue) : numericValue;
}

export function chooseDistanceThresholdMidpoint(
  thresholds: readonly number[],
  startIndex: number,
  endIndex: number,
  policy: DistanceThresholdPolicy,
): number {
  const startThreshold = Number(thresholds[startIndex]);
  const endThreshold = Number(thresholds[endIndex]);

  if (!Number.isFinite(startThreshold) || !Number.isFinite(endThreshold)) {
    return Number.NaN;
  }

  if (policy.kind === 'integer') {
    return Number(thresholds[Math.floor((startIndex + endIndex) / 2)]);
  }

  return startThreshold + (endThreshold - startThreshold) / 2;
}

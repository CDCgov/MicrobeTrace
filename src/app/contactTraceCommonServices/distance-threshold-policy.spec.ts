import {
  chooseDistanceThresholdMidpoint,
  normalizeDistanceThreshold,
  resolveDistanceThresholdPolicy,
} from './distance-threshold-policy';

describe('distance threshold policy', () => {
  it('uses integer thresholds for SNP and MLST distances', () => {
    expect(resolveDistanceThresholdPolicy('distance', 'snps', [0, 1, 2])).toEqual({
      kind: 'integer',
      inputStep: 1,
      increment: 1,
    });
    expect(resolveDistanceThresholdPolicy('mlst', 'tn93', [0, 1])).toEqual({
      kind: 'integer',
      inputStep: 1,
      increment: 1,
    });
  });

  it('preserves arbitrary TN93 precision without a fixed step constraint', () => {
    expect(resolveDistanceThresholdPolicy('distance', 'tn93', [0.00071, 0.000711])).toEqual({
      kind: 'continuous',
      inputStep: 'any',
      increment: 0.001,
    });
  });

  it('derives generic uploaded distance behavior from the observed values', () => {
    expect(resolveDistanceThresholdPolicy('distance', 'snps', [0.1, 0.2])).toEqual({
      kind: 'continuous',
      inputStep: 'any',
      increment: 0.001,
    });
    expect(resolveDistanceThresholdPolicy('index', 'tn93', [0, 1, 2]).kind).toBe('integer');
  });

  it('snaps only integer-distance thresholds', () => {
    expect(normalizeDistanceThreshold(2.6, resolveDistanceThresholdPolicy('snps', 'snps'))).toBe(3);
    expect(normalizeDistanceThreshold(0.000711, resolveDistanceThresholdPolicy('tn93', 'tn93'))).toBe(0.000711);
  });

  it('uses an observed integer threshold instead of inventing a fractional midpoint', () => {
    const thresholds = [1, 2, 5, 6];

    expect(chooseDistanceThresholdMidpoint(
      thresholds,
      0,
      3,
      resolveDistanceThresholdPolicy('distance', 'snps', thresholds),
    )).toBe(2);
    expect(chooseDistanceThresholdMidpoint(
      thresholds,
      0,
      3,
      resolveDistanceThresholdPolicy('distance', 'tn93', thresholds),
    )).toBe(3.5);
  });
});

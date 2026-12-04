import {
  decideTn93PairwiseMode,
  getTn93PairwiseDiagnostics,
  normalizeTn93MinimumOverlap,
  TN93_DISPOSITION,
} from './tn93-pairwise-policy';

describe('TN93 pairwise policy', () => {
  it('resolves when pairwise ambiguity is exactly equal to the threshold', () => {
    const sequence1 = new Uint8Array(100).fill(0);
    const sequence2 = new Uint8Array(100).fill(0);
    sequence1[0] = 5; // R paired with A is resolvable.

    const diagnostics = getTn93PairwiseDiagnostics(sequence1, sequence2);
    const decision = decideTn93PairwiseMode('RESOLVE', 0.01, diagnostics, 100);

    expect(diagnostics).toEqual({
      overlap: 100,
      resolvableAmbiguities: 1,
      resolvableAmbiguityFraction: 0.01,
    });
    expect(decision.mode).toBe('RESOLVE');
    expect(decision.disposition).toBe(TN93_DISPOSITION.resolve);
  });

  it('falls back to Average only when pairwise ambiguity exceeds the threshold', () => {
    const sequence1 = new Uint8Array([5, 5, 0, 0]);
    const sequence2 = new Uint8Array([0, 0, 0, 0]);
    const diagnostics = getTn93PairwiseDiagnostics(sequence1, sequence2);

    expect(decideTn93PairwiseMode('RESOLVE', 0.49, diagnostics, 0).mode).toBe('AVERAGE');
    expect(decideTn93PairwiseMode('RESOLVE', 0.5, diagnostics, 0).mode).toBe('RESOLVE');
  });

  it('excludes gaps from overlap and the ambiguity denominator', () => {
    const diagnostics = getTn93PairwiseDiagnostics(
      new Uint8Array([5, 5, 17, 0]),
      new Uint8Array([0, 17, 0, 0]),
    );

    expect(diagnostics.overlap).toBe(2);
    expect(diagnostics.resolvableAmbiguities).toBe(1);
    expect(diagnostics.resolvableAmbiguityFraction).toBe(0.5);
  });

  it('marks pairs below the configured minimum overlap as excluded', () => {
    const diagnostics = getTn93PairwiseDiagnostics(
      new Uint8Array([0, 0, 17]),
      new Uint8Array([0, 0, 0]),
    );
    const decision = decideTn93PairwiseMode('AVERAGE', 0.015, diagnostics, 3);

    expect(decision.passesMinimumOverlap).toBeFalse();
    expect(decision.disposition).toBe(TN93_DISPOSITION.excludedMinimumOverlap);
  });

  it('uses inclusive thresholds for HIV-TRACE -g sequence eligibility', () => {
    const diagnostics = getTn93PairwiseDiagnostics(
      new Uint8Array([0]),
      new Uint8Array([0]),
    );
    const decision = decideTn93PairwiseMode('HIVTRACE-G', 0.015, diagnostics, 1, 0.015, 0.015);

    expect(decision.mode).toBe('RESOLVE');
  });

  it('normalizes minimum overlap to a non-negative integer', () => {
    expect(normalizeTn93MinimumOverlap('500.9')).toBe(500);
    expect(normalizeTn93MinimumOverlap(-1)).toBe(0);
    expect(normalizeTn93MinimumOverlap('not-a-number')).toBe(100);
  });
});

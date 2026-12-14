export const DEFAULT_TN93_MINIMUM_OVERLAP = 100;

export const TN93_DISPOSITION = {
  average: 0,
  resolve: 1,
  skip: 2,
  gapMismatch: 3,
  excludedMinimumOverlap: 4,
} as const;

export type Tn93DispositionCode = typeof TN93_DISPOSITION[keyof typeof TN93_DISPOSITION];

export interface Tn93PairwiseDiagnostics {
  overlap: number;
  resolvableAmbiguities: number;
  resolvableAmbiguityFraction: number;
}

export interface Tn93PairwiseDecision extends Tn93PairwiseDiagnostics {
  mode: 'AVERAGE' | 'RESOLVE' | 'SKIP' | 'GAPMM';
  disposition: Tn93DispositionCode;
  passesMinimumOverlap: boolean;
}

// Mirrors the integer encoding exported by tn93.js. Each bit identifies one
// canonical base represented by the encoded symbol (A, C, G, T).
const RESOLUTION_MASKS = [
  0b0001, // A
  0b0010, // C
  0b0100, // G
  0b1000, // T
  0b1000, // U
  0b0101, // R
  0b1010, // Y
  0b0110, // S
  0b1001, // W
  0b1100, // K
  0b0011, // M
  0b1110, // B
  0b1101, // D
  0b1011, // H
  0b0111, // V
  0b1111, // N
  0b1111, // unknown / ?
  0b0000, // gap
] as const;

function isResolvablePair(c1: number, c2: number): boolean {
  if (c1 === 17 || c2 === 17 || (c1 < 4 && c2 < 4)) {
    return false;
  }

  const mask1 = RESOLUTION_MASKS[c1] ?? 0;
  const mask2 = RESOLUTION_MASKS[c2] ?? 0;
  if (mask1 === 0 || mask2 === 0) {
    return false;
  }

  // tn93 only counts an ambiguity paired with a canonical base when that base
  // is one of its resolutions. Two valid ambiguity symbols are resolvable by
  // the library even when their possible base sets do not overlap.
  if (c1 < 4) {
    return (mask2 & mask1) !== 0;
  }
  if (c2 < 4) {
    return (mask1 & mask2) !== 0;
  }
  return true;
}

export function getTn93PairwiseDiagnostics(
  sequence1: Uint8Array,
  sequence2: Uint8Array,
): Tn93PairwiseDiagnostics {
  const scanLength = Math.min(sequence1.length, sequence2.length);
  let overlap = 0;
  let resolvableAmbiguities = 0;

  for (let i = 0; i < scanLength; i++) {
    const c1 = sequence1[i];
    const c2 = sequence2[i];
    if (c1 !== 17 && c2 !== 17) {
      overlap++;
    }
    if (isResolvablePair(c1, c2)) {
      resolvableAmbiguities++;
    }
  }

  return {
    overlap,
    resolvableAmbiguities,
    resolvableAmbiguityFraction: overlap === 0 ? 0 : resolvableAmbiguities / overlap,
  };
}

export function normalizeTn93MinimumOverlap(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_TN93_MINIMUM_OVERLAP;
  }
  return Math.max(0, Math.floor(parsed));
}

export function decideTn93PairwiseMode(
  strategy: string,
  threshold: number,
  diagnostics: Tn93PairwiseDiagnostics,
  minimumOverlap: number,
  sourceAmbiguityFraction = 0,
  targetAmbiguityFraction = 0,
): Tn93PairwiseDecision {
  const normalizedStrategy = String(strategy || 'AVERAGE').toUpperCase();
  const normalizedThreshold = Number.isFinite(threshold) ? Math.max(0, threshold) : 0.015;
  const passesMinimumOverlap = diagnostics.overlap >= normalizeTn93MinimumOverlap(minimumOverlap);

  if (!passesMinimumOverlap) {
    return {
      ...diagnostics,
      mode: 'AVERAGE',
      disposition: TN93_DISPOSITION.excludedMinimumOverlap,
      passesMinimumOverlap: false,
    };
  }

  if (normalizedStrategy === 'RESOLVE') {
    const shouldResolve = diagnostics.resolvableAmbiguityFraction <= normalizedThreshold;
    return {
      ...diagnostics,
      mode: shouldResolve ? 'RESOLVE' : 'AVERAGE',
      disposition: shouldResolve ? TN93_DISPOSITION.resolve : TN93_DISPOSITION.average,
      passesMinimumOverlap: true,
    };
  }

  if (normalizedStrategy === 'HIVTRACE-G') {
    const shouldResolve = sourceAmbiguityFraction <= normalizedThreshold
      && targetAmbiguityFraction <= normalizedThreshold;
    return {
      ...diagnostics,
      mode: shouldResolve ? 'RESOLVE' : 'AVERAGE',
      disposition: shouldResolve ? TN93_DISPOSITION.resolve : TN93_DISPOSITION.average,
      passesMinimumOverlap: true,
    };
  }

  if (normalizedStrategy === 'SKIP') {
    return {
      ...diagnostics,
      mode: 'SKIP',
      disposition: TN93_DISPOSITION.skip,
      passesMinimumOverlap: true,
    };
  }

  if (normalizedStrategy === 'GAPMM') {
    return {
      ...diagnostics,
      mode: 'GAPMM',
      disposition: TN93_DISPOSITION.gapMismatch,
      passesMinimumOverlap: true,
    };
  }

  return {
    ...diagnostics,
    mode: 'AVERAGE',
    disposition: TN93_DISPOSITION.average,
    passesMinimumOverlap: true,
  };
}

export function tn93DispositionLabel(code: number): string {
  switch (code) {
    case TN93_DISPOSITION.resolve:
      return 'RESOLVE';
    case TN93_DISPOSITION.skip:
      return 'SKIP';
    case TN93_DISPOSITION.gapMismatch:
      return 'GAPMM';
    case TN93_DISPOSITION.excludedMinimumOverlap:
      return 'EXCLUDED_MINIMUM_OVERLAP';
    default:
      return 'AVERAGE';
  }
}

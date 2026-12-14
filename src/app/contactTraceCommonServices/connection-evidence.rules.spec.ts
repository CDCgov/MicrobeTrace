import { DEFAULT_CONNECTION_EVIDENCE_CONFIG } from './connection-evidence.model';
import { assessConnectionEvidence } from './connection-evidence.rules';

describe('connection evidence rules', () => {
  const nodes = new Map<string, any>([
    ['A', { _id: 'A', county: 'Alpha', date: '2025-01-01', lat: 38.9, lon: -77.0 }],
    ['B', { _id: 'B', county: 'Alpha', date: '2025-01-05', lat: 38.91, lon: -77.01 }],
    ['C', { _id: 'C', county: 'Beta', date: '2025-04-20', lat: 41.0, lon: -74.0 }],
  ]);

  const context = (overrides: any = {}) => ({
    config: {
      ...DEFAULT_CONNECTION_EVIDENCE_CONFIG,
      contactField: 'contact',
      geographyField: 'county',
      temporalField: 'date',
      maxTemporalGapDays: 30,
      ...overrides.config,
    },
    nodesById: nodes,
    metric: 'distance',
    threshold: 5,
    ...overrides,
  });

  it('classifies corroborated compatible evidence as supported', () => {
    const result = assessConnectionEvidence({
      source: 'A', target: 'B', distance: 2, hasDistance: true, contact: 'Household', visible: true,
    }, context());

    expect(result.classification).toBe('supported');
    expect(result.confidence).toBe('high');
    expect(result.confidenceScore).toBe(100);
    expect(result.conflictingDimensions).toEqual([]);
  });

  it('classifies genetic-only support as plausible rather than proven', () => {
    const result = assessConnectionEvidence({
      source: 'A', target: 'B', distance: 2, hasDistance: true,
    }, context({ config: { contactField: 'None', geographyField: 'None', temporalField: 'None' } }));

    expect(result.classification).toBe('plausible');
    expect(result.confidence).toBe('low');
    expect(result.missingDimensions).toEqual(['contact', 'geographic', 'temporal']);
  });

  it('gives explicit contradictions precedence over supporting signals', () => {
    const result = assessConnectionEvidence({
      source: 'A', target: 'C', distance: 2, hasDistance: true, contact: 'Workplace',
    }, context());

    expect(result.classification).toBe('conflicting');
    expect(result.conflictingDimensions).toEqual(['geographic', 'temporal']);
    expect(result.reason).toContain('Conflicting evidence');
  });

  it('does not treat missing contact evidence as a contradiction', () => {
    const result = assessConnectionEvidence({
      source: 'A', target: 'B', distance: 2, hasDistance: true, contact: '',
    }, context());

    expect(result.classification).toBe('supported');
    expect(result.missingDimensions).toContain('contact');
    expect(result.conflictingDimensions).not.toContain('contact');
  });

  it('classifies a connection with no strong evidence as incomplete', () => {
    const result = assessConnectionEvidence({ source: 'A', target: 'B', visible: true }, context({
      config: { contactField: 'None', geographyField: 'None', temporalField: 'None' },
    }));

    expect(result.classification).toBe('incomplete');
    expect(result.confidence).toBe('low');
  });

  it('uses raw configured coordinates and never map jitter coordinates', () => {
    const result = assessConnectionEvidence({ source: 'A', target: 'B' }, context({
      config: { contactField: 'None', geographyField: 'None', temporalField: 'None', maxGeographicDistanceKm: 5 },
      latitudeField: 'lat',
      longitudeField: 'lon',
    }));

    expect(result.dimensions.find(dimension => dimension.dimension === 'geographic')?.state).toBe('supporting');
  });
});

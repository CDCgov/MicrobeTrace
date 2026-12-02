import {
  buildUncertaintyMissingnessLayer,
  canonicalizeEvidenceValueState,
  describeEvidenceValueState,
  discoverEvidenceFieldMappings,
  getEvidenceFieldState
} from './uncertainty-missingness.model';

describe('uncertainty and missingness model', () => {
  it('does not treat a blank value as a confirmed negative finding', () => {
    expect(canonicalizeEvidenceValueState('', '').valueState).toBe('unknown');
    expect(canonicalizeEvidenceValueState(undefined, null).valueState).toBe('unknown');
    expect(canonicalizeEvidenceValueState('', 'No').valueState).toBe('observed');
  });

  it('recognizes a confirmed negative only from an explicit status', () => {
    expect(canonicalizeEvidenceValueState('confirmed negative', '').valueState).toBe('confirmed_negative');
    expect(canonicalizeEvidenceValueState('No', '').valueState).toBe('confirmed_negative');
    expect(describeEvidenceValueState('confirmed_negative')).toBe('Confirmed negative');
  });

  it('keeps unknown, not collected, not applicable, and withheld distinct', () => {
    expect(canonicalizeEvidenceValueState('unknown', '').valueState).toBe('unknown');
    expect(canonicalizeEvidenceValueState('not collected', '').valueState).toBe('not_collected');
    expect(canonicalizeEvidenceValueState('n/a', '').valueState).toBe('not_applicable');
    expect(canonicalizeEvidenceValueState('withheld', '').valueState).toBe('withheld');
  });

  it('discovers supported companion columns without requiring literal header names', () => {
    const mappings = discoverEvidenceFieldMappings([
      'exposure_date',
      'exposure_date_status',
      'exposure_date_lower',
      'exposure_date_upper',
      'exposure_date_source',
      'link probability',
      'unrelated_source'
    ]);

    expect(mappings).toEqual([
      {
        baseField: 'exposure_date',
        statusField: 'exposure_date_status',
        lowerField: 'exposure_date_lower',
        upperField: 'exposure_date_upper',
        sourceField: 'exposure_date_source'
      },
      {
        baseField: 'link',
        probabilityField: 'link probability'
      }
    ]);
  });

  it('builds a non-destructive sidecar summary for mapped node evidence', () => {
    const nodes = [
      {
        index: 0,
        _id: 'case-1',
        contact: 'No contact identified',
        contact_status: 'confirmed negative'
      },
      {
        index: 1,
        _id: 'case-2',
        contact: '',
        contact_status: 'not collected'
      },
      {
        index: 2,
        _id: 'case-3',
        contact: '',
        contact_status: 'unknown'
      },
      {
        index: 3,
        _id: 'case-4',
        contact: 'case-9',
        contact_status: 'observed'
      }
    ];

    const layer = buildUncertaintyMissingnessLayer(
      nodes,
      ['_id', 'contact', 'contact_status'],
      [],
      []
    );

    expect(nodes[0].contact).toBe('No contact identified');
    expect(layer.node.summary.stateCounts).toEqual({
      observed: 1,
      confirmed_negative: 1,
      unknown: 1,
      not_collected: 1,
      not_applicable: 0,
      withheld: 0
    });
    expect(getEvidenceFieldState(layer, 'node', nodes[0], 'contact')?.valueState).toBe('confirmed_negative');
    expect(getEvidenceFieldState(layer, 'node', nodes[1], 'contact')?.valueState).toBe('not_collected');
  });

  it('records ranges, probability, quality, and validation issues', () => {
    const links = [{
      index: 0,
      source: 'a',
      target: 'b',
      exposure: '',
      exposure_status: 'observed',
      exposure_lower: '2026-10-20',
      exposure_upper: '2026-10-10',
      exposure_probability: '1.2',
      exposure_quality: 'review'
    }];

    const layer = buildUncertaintyMissingnessLayer(
      [],
      [],
      links,
      Object.keys(links[0])
    );
    const evidence = getEvidenceFieldState(layer, 'link', links[0], 'exposure');

    expect(evidence?.valueState).toBe('observed');
    expect(evidence?.uncertainty?.some(value => value.kind === 'range')).toBeTrue();
    expect(evidence?.uncertainty?.some(value => value.kind === 'quality' && value.quality === 'warning')).toBeTrue();
    expect(evidence?.issues).toContain('Observed status has no source value.');
    expect(evidence?.issues).toContain('Lower bound is greater than upper bound.');
    expect(evidence?.issues).toContain('Probability must be a number from 0 to 1.');
    expect(layer.link.summary.issueCount).toBe(3);
    expect(layer.link.summary.attentionCount).toBe(1);
  });

  it('flags unrecognized status values instead of guessing their meaning', () => {
    const nodes = [{ index: 0, finding: '', finding_status: 'probably no' }];
    const layer = buildUncertaintyMissingnessLayer(nodes, Object.keys(nodes[0]), [], []);
    const evidence = getEvidenceFieldState(layer, 'node', nodes[0], 'finding');

    expect(evidence?.valueState).toBe('unknown');
    expect(evidence?.issues).toEqual(['Unrecognized value state "probably no".']);
  });
});


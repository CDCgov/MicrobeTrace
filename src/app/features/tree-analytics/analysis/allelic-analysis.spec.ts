import { buildAllelicTreeAnalysis, buildAllelicTreeLayouts } from './allelic-analysis';
import { AllelicTreeEdgeV1 } from '../models/allelic-analysis.models';

function layoutEdge(sourceProfileId: string, targetProfileId: string, mismatches = 1): AllelicTreeEdgeV1 {
  return {
    edgeId: `${sourceProfileId}-${targetProfileId}`,
    sourceProfileId,
    targetProfileId,
    weight: mismatches,
    mismatches,
    comparableLoci: 10,
    comparableFraction: 1,
  };
}

describe('allelic analysis', () => {
  it('collapses exact profiles while preserving original sample membership', () => {
    const analysis = buildAllelicTreeAnalysis([
      'sample,locus_a,locus_b,locus_c',
      'A,1,2,3',
      'B,1,2,3',
      'C,1,2,4',
    ].join('\n'), {
      sourceFileName: 'profiles.csv',
      sampleIdColumn: 'sample',
      generatedAt: '2026-11-06T00:00:00.000Z',
      distancePolicy: { minimumComparableFraction: 1 },
    });

    expect(analysis.qc.sampleCount).toBe(3);
    expect(analysis.qc.profileCount).toBe(2);
    const collapsed = analysis.profiles.find(profile => profile.memberSampleIds.length === 2);
    expect(collapsed?.memberSampleIds).toEqual(['A', 'B']);
    expect(analysis.sampleToProfileId.A).toBe(analysis.sampleToProfileId.B);
    expect(analysis.edges.length).toBe(1);
    expect(analysis.edges[0].mismatches).toBe(1);
  });

  it('preserves allele zero and treats configured tokens as missing', () => {
    const analysis = buildAllelicTreeAnalysis([
      'sample,locus_a,locus_b',
      'A,0,NA',
      'B,1,NA',
    ].join('\n'), {
      sourceFileName: 'profiles.csv',
      sampleIdColumn: 'sample',
      missingTokens: ['', 'NA'],
      distancePolicy: { minimumComparableFraction: 0.5 },
    });

    expect(analysis.samples[0].alleles).toEqual(['0', null]);
    expect(analysis.qc.missingCellCount).toBe(2);
    expect(analysis.edges[0].comparableLoci).toBe(1);
    expect(analysis.edges[0].mismatches).toBe(1);
  });

  it('returns a forest instead of fabricating edges for incomparable profiles', () => {
    const analysis = buildAllelicTreeAnalysis([
      'sample,locus_a,locus_b',
      'A,1,',
      'B,,2',
      'C,1,',
    ].join('\n'), {
      sourceFileName: 'profiles.csv',
      sampleIdColumn: 'sample',
      distancePolicy: { minimumComparableFraction: 0.5 },
    });

    expect(analysis.qc.profileCount).toBe(2);
    expect(analysis.edges).toEqual([]);
    expect(analysis.componentCount).toBe(2);
    expect(analysis.qc.noOverlapPairCount).toBe(1);
  });

  it('is deterministic when equal-weight edges are available', () => {
    const text = [
      'sample,locus_a,locus_b',
      'A,1,1',
      'B,1,2',
      'C,2,1',
      'D,2,2',
    ].join('\n');
    const options = {
      sourceFileName: 'profiles.csv',
      sampleIdColumn: 'sample',
      generatedAt: '2026-11-06T00:00:00.000Z',
      distancePolicy: { minimumComparableFraction: 1 },
    } as const;

    const first = buildAllelicTreeAnalysis(text, options);
    const second = buildAllelicTreeAnalysis(text, options);
    expect(first.analysisId).toBe(second.analysisId);
    expect(first.edges).toEqual(second.edges);
    expect(first.layouts).toEqual(second.layouts);
  });

  it('reorients both layouts from a requested display root without changing topology', () => {
    const analysis = buildAllelicTreeAnalysis([
      'sample,locus_a,locus_b',
      'A,1,1',
      'B,1,2',
      'C,2,2',
      'D,3,2',
    ].join('\n'), {
      sourceFileName: 'profiles.csv',
      sampleIdColumn: 'sample',
      distancePolicy: { minimumComparableFraction: 1 },
    });
    const originalRoot = analysis.layouts.rectangular.displayRoots[0];
    const requestedRoot = analysis.profiles.map(profile => profile.profileId)
      .find(profileId => profileId !== originalRoot)!;
    const rerooted = buildAllelicTreeLayouts(
      analysis.profiles.map(profile => profile.profileId),
      analysis.edges,
      [requestedRoot],
    );

    expect(rerooted.rectangular.displayRoots).toEqual([requestedRoot]);
    expect(rerooted.radial.displayRoots).toEqual([requestedRoot]);
    expect(rerooted.rectangular.positions[requestedRoot]).toEqual(jasmine.objectContaining({ x: 0, depth: 0 }));
    expect(rerooted.radial.positions[requestedRoot]).toEqual(jasmine.objectContaining({ depth: 0 }));
    analysis.edges.forEach(edge => {
      const sourceDepth = rerooted.rectangular.positions[edge.sourceProfileId].depth;
      const targetDepth = rerooted.rectangular.positions[edge.targetProfileId].depth;
      expect(Math.abs(sourceDepth - targetDepth)).toBe(1);
    });
    expect(analysis.edges).toHaveSize(analysis.profiles.length - 1);
  });

  it('centers a path and expands its radial branches on both sides of the display root', () => {
    const profileIds = ['A', 'B', 'C', 'D', 'E'];
    const layouts = buildAllelicTreeLayouts(profileIds, [
      layoutEdge('A', 'B'),
      layoutEdge('B', 'C'),
      layoutEdge('C', 'D'),
      layoutEdge('D', 'E'),
    ]);

    expect(layouts.radial.displayRoots).toEqual(['C']);
    const root = layouts.radial.positions.C;
    const leftEnd = layouts.radial.positions.A;
    const rightEnd = layouts.radial.positions.E;
    const crossProduct = (leftEnd.x - root.x) * (rightEnd.x - root.x)
      + (leftEnd.y - root.y) * (rightEnd.y - root.y);
    expect(crossProduct).toBeLessThan(0);
  });

  it('fans radial children around their parent and preserves longer genetic branches', () => {
    const profileIds = ['ROOT', 'A', 'B', 'C', 'D', 'E'];
    const layouts = buildAllelicTreeLayouts(profileIds, [
      layoutEdge('ROOT', 'A'),
      layoutEdge('ROOT', 'B', 8),
      layoutEdge('ROOT', 'C'),
      layoutEdge('ROOT', 'D'),
      layoutEdge('ROOT', 'E'),
    ], ['ROOT']);
    const root = layouts.radial.positions.ROOT;
    const childAngles = profileIds.slice(1).map(profileId => {
      const position = layouts.radial.positions[profileId];
      return Math.atan2(position.y - root.y, position.x - root.x);
    });
    const quadrants = new Set(childAngles.map(angle => Math.floor((angle + Math.PI) / (Math.PI / 2)) % 4));
    const distance = (profileId: string) => {
      const position = layouts.radial.positions[profileId];
      return Math.hypot(position.x - root.x, position.y - root.y);
    };

    expect(quadrants.size).toBeGreaterThanOrEqual(3);
    expect(distance('B')).toBeGreaterThan(distance('A'));
  });

  it('rejects duplicate sample identifiers', () => {
    expect(() => buildAllelicTreeAnalysis([
      'sample,locus_a',
      'A,1',
      'A,2',
    ].join('\n'), {
      sourceFileName: 'profiles.csv',
      sampleIdColumn: 'sample',
    })).toThrowError(/Duplicate sample ID/);
  });
});

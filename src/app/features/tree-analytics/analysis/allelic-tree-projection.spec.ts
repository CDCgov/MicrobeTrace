import { findMinimalConnectingSubtree, summarizeAllelicMetadata } from './allelic-tree-projection';
import { AllelicSampleProfileV1, AllelicTreeEdgeV1 } from '../models/allelic-analysis.models';

describe('allelic tree projection', () => {
  const edge = (sourceProfileId: string, targetProfileId: string): AllelicTreeEdgeV1 => ({
    edgeId: `${sourceProfileId}-${targetProfileId}`,
    sourceProfileId,
    targetProfileId,
    weight: 1,
    mismatches: 1,
    comparableLoci: 4,
    comparableFraction: 1,
  });

  it('returns the minimal connecting subtree across selected profiles', () => {
    const result = findMinimalConnectingSubtree(
      ['A', 'B', 'C', 'D', 'E'],
      [edge('A', 'B'), edge('B', 'C'), edge('B', 'D'), edge('D', 'E')],
      ['C', 'E'],
    );
    expect(Array.from(result).sort()).toEqual(['B', 'C', 'D', 'E']);
  });

  it('keeps selections in disconnected components without fabricating a path', () => {
    const result = findMinimalConnectingSubtree(
      ['A', 'B', 'X', 'Y'],
      [edge('A', 'B'), edge('X', 'Y')],
      ['A', 'Y'],
    );
    expect(Array.from(result).sort()).toEqual(['A', 'Y']);
  });

  it('summarizes unanimous, heterogeneous, and missing member metadata', () => {
    const samples: AllelicSampleProfileV1[] = [
      { sampleId: 'S1', alleles: ['1'], calledLoci: 1, missingLoci: 0, metadata: { region: 'North', ward: 'A' } },
      { sampleId: 'S2', alleles: ['1'], calledLoci: 1, missingLoci: 0, metadata: { region: 'South', ward: 'A' } },
      { sampleId: 'S3', alleles: ['2'], calledLoci: 1, missingLoci: 0, metadata: { region: '', ward: 'B' } },
    ];
    const summaries = summarizeAllelicMetadata(samples, ['S1', 'S2']);
    expect(summaries.find(summary => summary.field === 'ward')?.unanimousValue).toBe('A');
    expect(summaries.find(summary => summary.field === 'region')?.values).toEqual([
      { value: 'North', count: 1 },
      { value: 'South', count: 1 },
    ]);
    expect(summarizeAllelicMetadata(samples, ['S2', 'S3']).find(summary => summary.field === 'region')?.missingCount).toBe(1);
  });
});

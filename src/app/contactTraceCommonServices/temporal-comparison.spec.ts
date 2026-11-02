import { buildTemporalComparison } from './temporal-comparison';

describe('temporal comparison', () => {
    const rangeStart = new Date('2024-01-01T00:00:00Z');

    it('compares the current state with the previous observed date', () => {
        const result = buildTemporalComparison({
            nodes: [
                { _id: 'A', diagnosisDate: '2024-01-01T00:00:00Z' },
                { _id: 'B', diagnosisDate: '2024-01-02T00:00:00Z' },
                { _id: 'C', diagnosisDate: '2024-01-03T00:00:00Z' }
            ],
            links: [
                { id: 'AB', source: 'A', target: 'B' },
                { id: 'BC', source: 'B', target: 'C' }
            ],
            dateField: 'diagnosisDate',
            rangeStart,
            currentDate: new Date('2024-01-03T00:00:00Z'),
            baselineMode: 'previous'
        });

        expect(result.baselineDate.toISOString()).toBe('2024-01-02T00:00:00.000Z');
        expect(result.summary.newCases).toBe(1);
        expect(result.summary.newLinks).toBe(1);
        expect(result.nodeStatusById.C).toBe('new');
        expect(result.nodeStatusById.B).toBe('changed');
    });

    it('uses the checkpoint before the latest included event when the playhead is between dates', () => {
        const result = buildTemporalComparison({
            nodes: [
                { _id: 'A', diagnosisDate: '2024-01-01T00:00:00Z' },
                { _id: 'B', diagnosisDate: '2024-01-04T00:00:00Z' }
            ],
            links: [{ id: 'AB', source: 'A', target: 'B' }],
            dateField: 'diagnosisDate',
            rangeStart,
            currentDate: new Date('2024-01-06T00:00:00Z')
        });

        expect(result.baselineDate.toISOString()).toBe('2024-01-01T00:00:00.000Z');
        expect(result.summary.newCases).toBe(1);
        expect(result.summary.newLinks).toBe(1);
    });

    it('identifies a new case that merges two baseline clusters and creates bridges', () => {
        const result = buildTemporalComparison({
            nodes: [
                { _id: 'A', diagnosisDate: '2024-01-01T00:00:00Z' },
                { _id: 'B', diagnosisDate: '2024-01-01T00:00:00Z' },
                { _id: 'C', diagnosisDate: '2024-01-02T00:00:00Z' }
            ],
            links: [
                { id: 'AC', source: 'A', target: 'C' },
                { id: 'BC', source: 'B', target: 'C' }
            ],
            dateField: 'diagnosisDate',
            rangeStart,
            currentDate: new Date('2024-01-02T00:00:00Z')
        });

        expect(result.summary).toEqual({
            newCases: 1,
            newLinks: 2,
            expandedClusters: 0,
            mergedClusters: 1,
            createdBridges: 2
        });
        expect(result.clusterChanges[0].baselineClusterCount).toBe(2);
        expect(result.linkStatusById.AC).toBe('bridge');
        expect(result.linkStatusById.BC).toBe('bridge');
    });

    it('identifies cluster expansion without classifying it as a merge', () => {
        const result = buildTemporalComparison({
            nodes: [
                { _id: 'A', diagnosisDate: '2024-01-01T00:00:00Z' },
                { _id: 'B', diagnosisDate: '2024-01-02T00:00:00Z' }
            ],
            links: [{ id: 'AB', source: 'A', target: 'B' }],
            dateField: 'diagnosisDate',
            rangeStart,
            currentDate: new Date('2024-01-02T00:00:00Z')
        });

        expect(result.summary.expandedClusters).toBe(1);
        expect(result.summary.mergedClusters).toBe(0);
        expect(result.clusterChanges[0].type).toBe('expansion');
    });

    it('keeps undated records in both snapshots to match Timeline visibility', () => {
        const result = buildTemporalComparison({
            nodes: [
                { _id: 'undated', diagnosisDate: '' },
                { _id: 'future', diagnosisDate: '2024-01-03T00:00:00Z' }
            ],
            links: [],
            dateField: 'diagnosisDate',
            rangeStart,
            currentDate: new Date('2024-01-02T00:00:00Z')
        });

        expect(result.baselineNodeIds).toContain('undated');
        expect(result.currentNodeIds).toContain('undated');
        expect(result.currentNodeIds).not.toContain('future');
        expect(result.nodeStatusById.undated).toBe('historical');
    });

    it('can preserve normal opacity for unchanged context', () => {
        const result = buildTemporalComparison({
            nodes: [{ _id: 'A', diagnosisDate: '2024-01-01T00:00:00Z' }],
            links: [],
            dateField: 'diagnosisDate',
            rangeStart,
            currentDate: new Date('2024-01-02T00:00:00Z'),
            fadeUnchangedContext: false
        });

        expect(result.nodeStatusById.A).toBe('unchanged');
    });
});

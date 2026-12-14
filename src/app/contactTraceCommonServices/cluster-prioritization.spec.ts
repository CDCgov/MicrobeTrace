import {
  buildClusterPriorityExportSections,
  computeClusterPriorities,
  normalizeClusterPriorityProfile,
  serializeClusterPriorityCsv,
  validateClusterPriorityProfile,
} from './cluster-prioritization';
import {
  ClusterPriorityProfile,
  ClusterPriorityRequest,
  createDefaultClusterPriorityProfile,
} from './cluster-prioritization.model';

function profile(): ClusterPriorityProfile {
  const value = createDefaultClusterPriorityProfile();
  value.configured = true;
  value.asOf = { policy: 'fixed', fixedDate: '2026-01-10T00:00:00.000Z' };
  value.minimumClusterSize = 2;
  value.minimumEvidenceWeightFraction = 0.7;
  value.measures.recentGrowth.dateField = 'eventDate';
  value.measures.recentGrowth.windowDays = 30;
  value.measures.recentGrowth.low = 0;
  value.measures.recentGrowth.high = 4;
  value.measures.recency.dateField = 'eventDate';
  value.measures.recency.low = 0;
  value.measures.recency.high = 100;
  value.measures.geographicSpread.geographyField = 'county';
  value.measures.geographicSpread.low = 1;
  value.measures.geographicSpread.high = 3;
  value.measures.bridging.groupField = 'serviceRegion';
  value.measures.bridging.minimumEligibleLinks = 2;
  value.measures.bridging.low = 0;
  value.measures.bridging.high = 1;
  value.measures.investigationGap.statusField = 'investigation';
  return value;
}

function request(profileValue = profile()): ClusterPriorityRequest {
  return {
    profile: profileValue,
    scope: {
      metricLabel: 'tn93',
      threshold: 0.015,
      nearestNeighborIncluded: true,
      minimumVisibleClusterSize: 1,
      subsetDescription: 'None',
      timelinePolicy: 'ignored',
    },
    nodes: [
      { id: 'a1', clusterId: 1, values: { eventDate: '2026-01-10', county: 'North', serviceRegion: 'A', investigation: 'complete' } },
      { id: 'a2', clusterId: 1, values: { eventDate: '2026-01-08', county: 'South', serviceRegion: 'B', investigation: 'complete' } },
      { id: 'a3', clusterId: 1, values: { eventDate: '2025-12-20', county: 'North', serviceRegion: 'A', investigation: 'in progress' } },
      { id: 'a4', clusterId: 1, values: { eventDate: '2025-08-01', county: 'South', serviceRegion: 'B', investigation: 'not started' } },
      { id: 'b1', clusterId: 2, values: { eventDate: '2026-01-01', county: 'West', serviceRegion: 'C', investigation: 'complete' } },
      { id: 'b2', clusterId: 2, values: { eventDate: '2025-09-01', county: 'West', serviceRegion: 'C', investigation: 'complete' } },
      { id: 'b3', clusterId: 2, values: { eventDate: '2025-08-01', county: 'West', serviceRegion: 'C', investigation: 'complete' } },
      { id: 'b4', clusterId: 2, values: { eventDate: '2025-07-01', county: 'West', serviceRegion: 'C', investigation: 'complete' } },
    ],
    links: [
      { source: 'a1', target: 'a2', visible: true },
      { source: 'a2', target: 'a3', visible: true },
      { source: 'a3', target: 'a4', visible: true },
      { source: 'b1', target: 'b2', visible: true },
      { source: 'b2', target: 'b3', visible: true },
      { source: 'b3', target: 'b4', visible: true },
      { source: 'a1', target: 'b1', visible: true },
    ],
  };
}

describe('cluster prioritization', () => {
  it('computes explainable cluster-level measures and ranks the stronger cluster first', () => {
    const snapshot = computeClusterPriorities(request());
    expect(snapshot.warnings).toEqual([]);
    expect(snapshot.results.length).toBe(2);
    const first = snapshot.results[0];
    expect(first.displayClusterId).toBe('Cluster 1');
    expect(first.rank).toBe(1);
    expect(first.scoreStatus).toBe('scored');
    expect(first.evidenceCoverage).toBe(1);

    const growth = first.measures.find(measure => measure.key === 'recentGrowth');
    expect(growth.rawValue).toBe(3);
    expect(growth.signal).toBeCloseTo(0.75, 8);
    expect(growth.context.previousCount).toBe(0);
    expect(growth.equation).toContain('(3 - 0) / (4 - 0)');

    const spread = first.measures.find(measure => measure.key === 'geographicSpread');
    expect(spread.rawValue).toBe(2);
    expect(spread.signal).toBeCloseTo(0.5, 8);

    const bridging = first.measures.find(measure => measure.key === 'bridging');
    expect(bridging.numerator).toBe(3);
    expect(bridging.denominator).toBe(3);
    expect(bridging.explanation).not.toContain('a1');

    const investigation = first.measures.find(measure => measure.key === 'investigationGap');
    expect(investigation.rawValue).toBeCloseTo(0.5, 8);
    expect(investigation.rawDisplay).toBe('50% complete');
    expect(investigation.explanation).toContain('complementary 50% investigation gap');

    const contributionSum = first.measures.reduce((sum, measure) => sum + (measure.pointContribution || 0), 0);
    expect(contributionSum).toBeCloseTo(first.score, 8);
  });

  it('leaves missing measures unavailable and unranks clusters below the evidence floor', () => {
    const value = request();
    value.nodes = value.nodes.map(node => node.clusterId === 2
      ? { ...node, values: { eventDate: null, county: null, serviceRegion: null, investigation: null } }
      : node);
    const snapshot = computeClusterPriorities(value);
    const cluster = snapshot.results.find(result => result.displayClusterId === 'Cluster 2');
    expect(cluster.scoreStatus).toBe('insufficient_data');
    expect(cluster.rank).toBeNull();
    expect(cluster.score).toBeNull();
    expect(cluster.measures.every(measure => measure.availability === 'unavailable')).toBeTrue();
  });

  it('renormalizes available weights without treating an unavailable measure as zero', () => {
    const value = request();
    value.profile.minimumEvidenceWeightFraction = 0.5;
    value.nodes = value.nodes.map(node => node.clusterId === 1
      ? { ...node, values: { ...node.values, county: null } }
      : node);
    const cluster = computeClusterPriorities(value).results.find(result => result.displayClusterId === 'Cluster 1');
    expect(cluster.scoreStatus).toBe('scored');
    expect(cluster.evidenceCoverage).toBeCloseTo(0.8, 8);
    const geography = cluster.measures.find(measure => measure.key === 'geographicSpread');
    expect(geography.availability).toBe('unavailable');
    expect(geography.pointContribution).toBeNull();
    expect(cluster.measures.filter(measure => measure.availability === 'available')[0].normalizedAvailableWeight).toBeCloseTo(0.25, 8);
  });

  it('treats semantic missing values as missing evidence rather than categories', () => {
    const value = request();
    value.nodes = value.nodes.map(node => node.clusterId === 1
      ? { ...node, values: { ...node.values, county: 'Unknown', serviceRegion: 'Withheld', investigation: 'not collected' } }
      : node);
    const cluster = computeClusterPriorities(value).results.find(result => result.displayClusterId === 'Cluster 1');
    expect(cluster.measures.find(measure => measure.key === 'geographicSpread').availability).toBe('unavailable');
    expect(cluster.measures.find(measure => measure.key === 'bridging').availability).toBe('unavailable');
    expect(cluster.measures.find(measure => measure.key === 'investigationGap').availability).toBe('unavailable');
  });

  it('is invariant when every enabled weight is multiplied by the same constant', () => {
    const baseline = computeClusterPriorities(request()).results.map(result => result.score);
    const scaledProfile = profile();
    Object.values(scaledProfile.measures).forEach(measure => measure.weight *= 7);
    const scaled = computeClusterPriorities(request(scaledProfile)).results.map(result => result.score);
    expect(scaled).toEqual(baseline);
  });

  it('uses displayed-score ties and stable membership fingerprints deterministically', () => {
    const value = request();
    value.nodes = value.nodes.filter(node => node.clusterId === 1);
    value.links = value.links.filter(link => String(link.source).startsWith('a') && String(link.target).startsWith('a'));
    value.nodes.push(
      ...value.nodes.map(node => ({
        ...node,
        id: node.id.replace('a', 'c'),
        clusterId: 3,
      })),
    );
    value.links.push(
      { source: 'c1', target: 'c2', visible: true },
      { source: 'c2', target: 'c3', visible: true },
      { source: 'c3', target: 'c4', visible: true },
    );
    const first = computeClusterPriorities(value);
    const second = computeClusterPriorities(value);
    expect(first.results.map(result => result.rank)).toEqual([1, 1]);
    expect(first.results.map(result => result.membershipFingerprint))
      .toEqual(second.results.map(result => result.membershipFingerprint));
  });

  it('validates mappings and transform anchors', () => {
    const invalid = createDefaultClusterPriorityProfile();
    invalid.measures.recentGrowth.low = 10;
    invalid.measures.recentGrowth.high = 10;
    const errors = validateClusterPriorityProfile(invalid);
    expect(errors).toContain('Recent growth high anchor must be greater than its low anchor.');
    expect(errors).toContain('Recent growth requires an event-date field.');
    expect(errors).toContain('Recency requires an event-date field.');
  });

  it('migrates a partial legacy profile onto current defaults', () => {
    const migrated = normalizeClusterPriorityProfile({
      name: 'Restored profile',
      measures: {
        recentGrowth: { dateField: 'diagnosis_date' },
      } as any,
    });
    expect(migrated.name).toBe('Restored profile');
    expect(migrated.measures.recentGrowth.dateField).toBe('diagnosis_date');
    expect(migrated.measures.bridging.minimumEligibleLinks).toBe(2);
  });

  it('exports score explanations and methodology without member identifiers', () => {
    const snapshot = computeClusterPriorities(request());
    const annotations = {
      [snapshot.results[0].membershipFingerprint]: {
        membershipFingerprint: snapshot.results[0].membershipFingerprint,
        status: 'review_planned' as const,
        note: 'Review with the regional team.',
        updatedAtIso: '2026-01-10T12:00:00.000Z',
      },
    };
    const sections = buildClusterPriorityExportSections(snapshot, annotations);
    expect(sections.map(section => section.sheetName)).toEqual([
      'Cluster priorities',
      'Score explanations',
      'Methodology',
    ]);
    const csv = serializeClusterPriorityCsv(snapshot, annotations);
    expect(csv).toContain('Responsible-use statement');
    expect(csv).toContain('Does not establish direct transmission');
    expect(csv).toContain('review_planned');
    expect(csv).toContain('Review with the regional team.');
    expect(csv).not.toContain('a1');
    expect(csv).not.toContain('b1');
  });
});

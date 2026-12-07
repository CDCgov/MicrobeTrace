export type ClusterPriorityMeasureKey =
  | 'recentGrowth'
  | 'recency'
  | 'geographicSpread'
  | 'bridging'
  | 'investigationGap';

export type ClusterPriorityAsOfPolicy = 'max_eligible_event_date' | 'fixed';

export interface ClusterPriorityBaseMeasureConfig {
  enabled: boolean;
  weight: number;
  low: number;
  high: number;
  minimumCoverage: number;
}

export interface RecentGrowthMeasureConfig extends ClusterPriorityBaseMeasureConfig {
  dateField: string;
  windowDays: number;
  mode: 'count' | 'share';
}

export interface RecencyMeasureConfig extends ClusterPriorityBaseMeasureConfig {
  dateField: string;
}

export interface GeographicSpreadMeasureConfig extends ClusterPriorityBaseMeasureConfig {
  geographyField: string;
}

export interface BridgingMeasureConfig extends ClusterPriorityBaseMeasureConfig {
  groupField: string;
  minimumEligibleLinks: number;
}

export interface InvestigationGapMeasureConfig extends ClusterPriorityBaseMeasureConfig {
  statusField: string;
  completeValues: string[];
  inProgressValues: string[];
  notStartedValues: string[];
  reopenedValues: string[];
}

export interface ClusterPriorityProfile {
  schemaVersion: number;
  profileId: string;
  profileVersion: number;
  name: string;
  description: string;
  configured: boolean;
  asOf: {
    policy: ClusterPriorityAsOfPolicy;
    fixedDate?: string;
  };
  minimumClusterSize: number;
  minimumEvidenceWeightFraction: number;
  measures: {
    recentGrowth: RecentGrowthMeasureConfig;
    recency: RecencyMeasureConfig;
    geographicSpread: GeographicSpreadMeasureConfig;
    bridging: BridgingMeasureConfig;
    investigationGap: InvestigationGapMeasureConfig;
  };
}

export interface ClusterPriorityWorkflowAnnotation {
  membershipFingerprint: string;
  status: 'not_reviewed' | 'monitoring' | 'review_planned' | 'response_underway' | 'closed';
  note: string;
  updatedAtIso: string;
}

export interface ClusterPrioritySessionState {
  profile: ClusterPriorityProfile;
  annotations: Record<string, ClusterPriorityWorkflowAnnotation>;
}

export interface ClusterPriorityNodeInput {
  id: string;
  clusterId: string | number;
  values: Record<string, unknown>;
}

export interface ClusterPriorityLinkInput {
  source: string;
  target: string;
  visible?: boolean;
}

export interface ClusterPriorityScopeSnapshot {
  metricLabel: string;
  threshold: number | string | null;
  nearestNeighborIncluded: boolean;
  minimumVisibleClusterSize: number;
  subsetDescription: string;
  timelinePolicy: 'ignored' | 'included';
}

export interface ClusterPriorityRequest {
  nodes: ClusterPriorityNodeInput[];
  links: ClusterPriorityLinkInput[];
  profile: ClusterPriorityProfile;
  scope: ClusterPriorityScopeSnapshot;
}

export interface ClusterPriorityMeasureResult {
  key: ClusterPriorityMeasureKey;
  label: string;
  availability: 'available' | 'unavailable';
  rawValue: number | null;
  rawDisplay: string;
  numerator: number | null;
  denominator: number | null;
  coverage: number | null;
  signal: number | null;
  configuredWeight: number;
  normalizedAvailableWeight: number | null;
  pointContribution: number | null;
  equation: string;
  explanation: string;
  context: Record<string, number | string | null>;
  warnings: string[];
}

export interface ClusterPriorityResult {
  displayClusterId: string;
  membershipFingerprint: string;
  rank: number | null;
  score: number | null;
  scoreStatus: 'scored' | 'insufficient_data';
  evidenceCoverage: number;
  measures: ClusterPriorityMeasureResult[];
  topDrivers: ClusterPriorityMeasureKey[];
  memberCount: number;
  linkCount: number;
}

export interface ClusterPrioritySnapshot {
  profile: ClusterPriorityProfile;
  scope: ClusterPriorityScopeSnapshot;
  results: ClusterPriorityResult[];
  asOfDateIso: string | null;
  inputFingerprint: string;
  generatedAtIso: string;
  warnings: string[];
}

export const CLUSTER_PRIORITY_MEASURE_LABELS: Record<ClusterPriorityMeasureKey, string> = {
  recentGrowth: 'Recent growth',
  recency: 'Recency',
  geographicSpread: 'Geographic spread',
  bridging: 'Bridging (cross-group links)',
  investigationGap: 'Investigation gap',
};

export function createDefaultClusterPriorityProfile(): ClusterPriorityProfile {
  return {
    schemaVersion: 1,
    profileId: 'local-balanced-review',
    profileVersion: 1,
    name: 'Balanced local review',
    description: 'Example profile. Confirm local field mappings, anchors, and weights before operational use.',
    configured: false,
    asOf: { policy: 'max_eligible_event_date' },
    minimumClusterSize: 2,
    minimumEvidenceWeightFraction: 0.7,
    measures: {
      recentGrowth: {
        enabled: true,
        weight: 20,
        low: 0,
        high: 10,
        minimumCoverage: 0.5,
        dateField: '',
        windowDays: 90,
        mode: 'count',
      },
      recency: {
        enabled: true,
        weight: 20,
        low: 0,
        high: 180,
        minimumCoverage: 0.5,
        dateField: '',
      },
      geographicSpread: {
        enabled: true,
        weight: 20,
        low: 1,
        high: 5,
        minimumCoverage: 0.5,
        geographyField: '',
      },
      bridging: {
        enabled: true,
        weight: 20,
        low: 0,
        high: 0.5,
        minimumCoverage: 0.5,
        groupField: '',
        minimumEligibleLinks: 2,
      },
      investigationGap: {
        enabled: true,
        weight: 20,
        low: 0,
        high: 1,
        minimumCoverage: 0.5,
        statusField: '',
        completeValues: ['complete', 'completed'],
        inProgressValues: ['in progress', 'in_progress'],
        notStartedValues: ['not started', 'not_started'],
        reopenedValues: ['reopened'],
      },
    },
  };
}

export function createDefaultClusterPrioritySessionState(): ClusterPrioritySessionState {
  return {
    profile: createDefaultClusterPriorityProfile(),
    annotations: {},
  };
}

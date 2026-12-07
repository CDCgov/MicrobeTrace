export type ConnectionClassification = 'supported' | 'plausible' | 'conflicting' | 'incomplete';

export type ConnectionConfidenceBand = 'high' | 'medium' | 'low';

export type ConnectionEvidenceState = 'supporting' | 'conflicting' | 'missing' | 'not-applicable';

export type ConnectionEvidenceDimension = 'genetic' | 'contact' | 'geographic' | 'temporal';

export interface ConnectionEvidenceConfig {
  schemaVersion: 1;
  ruleSetId: 'microbetrace-balanced-v1';
  contactField: string;
  geographyField: string;
  maxGeographicDistanceKm: number;
  temporalField: string;
  maxTemporalGapDays: number;
}

export interface ConnectionEvidenceDimensionResult {
  dimension: ConnectionEvidenceDimension;
  label: string;
  state: ConnectionEvidenceState;
  summary: string;
  observed?: string;
  expected?: string;
  sourceFields: string[];
}

export interface ConnectionEvidenceProvenance {
  algorithm: string;
  algorithmVersion?: string;
  metric?: string;
  threshold?: number;
  sourceNames: string[];
  ruleSetId: string;
  ruleSetVersion: string;
}

export interface ConnectionEvidenceSummary {
  classification: ConnectionClassification;
  confidence: ConnectionConfidenceBand;
  confidenceScore: number;
  reason: string;
  supportingDimensions: ConnectionEvidenceDimension[];
  conflictingDimensions: ConnectionEvidenceDimension[];
  missingDimensions: ConnectionEvidenceDimension[];
  ruleSetVersion: string;
}

export interface ConnectionEvidenceExplanation extends ConnectionEvidenceSummary {
  sourceId: string;
  targetId: string;
  directed: boolean;
  visible: boolean;
  dimensions: ConnectionEvidenceDimensionResult[];
  provenance: ConnectionEvidenceProvenance;
}

export interface ConnectionEvidenceAssessmentContext {
  config: ConnectionEvidenceConfig;
  nodesById: ReadonlyMap<string, any>;
  metric: string;
  threshold: number;
  latitudeField?: string;
  longitudeField?: string;
}

export const CONNECTION_EVIDENCE_RULE_SET_VERSION = '1.0.0';

export const DEFAULT_CONNECTION_EVIDENCE_CONFIG: ConnectionEvidenceConfig = {
  schemaVersion: 1,
  ruleSetId: 'microbetrace-balanced-v1',
  contactField: 'None',
  geographyField: 'None',
  maxGeographicDistanceKm: 50,
  temporalField: 'None',
  maxTemporalGapDays: 30,
};

export const CONNECTION_EVIDENCE_LINK_FIELDS = [
  'evidence_classification',
  'evidence_confidence',
  'evidence_confidence_score',
  'evidence_rule_version',
] as const;

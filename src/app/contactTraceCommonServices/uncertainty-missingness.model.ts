export const UNCERTAINTY_LAYER_VERSION = 1;

export const EVIDENCE_VALUE_STATES = [
  'observed',
  'confirmed_negative',
  'unknown',
  'not_collected',
  'not_applicable',
  'withheld'
] as const;

export type EvidenceValueState = typeof EVIDENCE_VALUE_STATES[number];
export type EvidenceScope = 'node' | 'link';
export type EvidenceQualityState = 'pass' | 'warning' | 'fail' | 'not_assessed' | 'unknown';
export type EvidenceCompanionRole =
  | 'status'
  | 'lower'
  | 'upper'
  | 'precision'
  | 'probability'
  | 'quality'
  | 'source'
  | 'method';

export interface EvidenceFieldMapping {
  baseField: string;
  statusField?: string;
  lowerField?: string;
  upperField?: string;
  precisionField?: string;
  probabilityField?: string;
  qualityField?: string;
  sourceField?: string;
  methodField?: string;
}

export interface EvidenceUncertainty {
  kind: 'range' | 'precision' | 'probability' | 'quality';
  lower?: any;
  upper?: any;
  precision?: string;
  probability?: number;
  quality?: EvidenceQualityState;
  rawQuality?: any;
}

export interface EvidenceFieldState {
  valueState: EvidenceValueState;
  rawValue: any;
  rawStatus?: any;
  source?: any;
  method?: any;
  uncertainty?: EvidenceUncertainty[];
  issues?: string[];
}

export interface EvidenceRecordState {
  recordKey: string;
  fields: Record<string, EvidenceFieldState>;
}

export type EvidenceStateCounts = Record<EvidenceValueState, number>;

export interface EvidenceScopeSummary {
  recordCount: number;
  mappedFieldCount: number;
  observationCount: number;
  uncertainCount: number;
  attentionCount: number;
  issueCount: number;
  stateCounts: EvidenceStateCounts;
}

export interface EvidenceScopeState {
  mappings: EvidenceFieldMapping[];
  records: Record<string, EvidenceRecordState>;
  summary: EvidenceScopeSummary;
}

export interface UncertaintyMissingnessLayerState {
  version: number;
  node: EvidenceScopeState;
  link: EvidenceScopeState;
}

const ROLE_PROPERTY: Record<EvidenceCompanionRole, keyof EvidenceFieldMapping> = {
  status: 'statusField',
  lower: 'lowerField',
  upper: 'upperField',
  precision: 'precisionField',
  probability: 'probabilityField',
  quality: 'qualityField',
  source: 'sourceField',
  method: 'methodField'
};

const MATERIAL_MAPPING_PROPERTIES: Array<keyof EvidenceFieldMapping> = [
  'statusField',
  'lowerField',
  'upperField',
  'precisionField',
  'probabilityField',
  'qualityField'
];

function emptyStateCounts(): EvidenceStateCounts {
  return {
    observed: 0,
    confirmed_negative: 0,
    unknown: 0,
    not_collected: 0,
    not_applicable: 0,
    withheld: 0
  };
}

function emptyScopeSummary(): EvidenceScopeSummary {
  return {
    recordCount: 0,
    mappedFieldCount: 0,
    observationCount: 0,
    uncertainCount: 0,
    attentionCount: 0,
    issueCount: 0,
    stateCounts: emptyStateCounts()
  };
}

function emptyScopeState(): EvidenceScopeState {
  return {
    mappings: [],
    records: {},
    summary: emptyScopeSummary()
  };
}

export function createEmptyUncertaintyMissingnessLayer(): UncertaintyMissingnessLayerState {
  return {
    version: UNCERTAINTY_LAYER_VERSION,
    node: emptyScopeState(),
    link: emptyScopeState()
  };
}

function normalizeToken(value: any): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function isBlank(value: any): boolean {
  return value === null || value === undefined || String(value).trim() === '';
}

function classifyRawValue(value: any): EvidenceValueState {
  if (isBlank(value)) {
    return 'unknown';
  }

  const token = normalizeToken(value);
  if (['unknown', 'unk', '?', 'null', 'nan', 'na', 'n/a'].includes(token)) {
    return 'unknown';
  }
  if (['not_collected', 'not_recorded', 'not_obtained'].includes(token)) {
    return 'not_collected';
  }
  if (['not_applicable'].includes(token)) {
    return 'not_applicable';
  }
  if (['withheld', 'redacted', 'suppressed'].includes(token)) {
    return 'withheld';
  }

  return 'observed';
}

export function canonicalizeEvidenceValueState(
  rawStatus: any,
  rawValue: any
): { valueState: EvidenceValueState; recognized: boolean; explicit: boolean } {
  if (isBlank(rawStatus)) {
    return {
      valueState: classifyRawValue(rawValue),
      recognized: true,
      explicit: false
    };
  }

  const token = normalizeToken(rawStatus);
  const observedTokens = ['observed', 'present', 'positive', 'yes', 'true', 'recorded', 'complete_with_finding'];
  const negativeTokens = [
    'confirmed_negative',
    'negative',
    'no',
    'false',
    'absent',
    'none_found',
    'no_contact_identified',
    'complete_with_no_finding'
  ];
  const unknownTokens = ['unknown', 'unk', '?', 'null', 'nan', 'pending', 'in_progress'];
  const notCollectedTokens = ['not_collected', 'not_recorded', 'not_obtained', 'not_started'];
  const notApplicableTokens = ['not_applicable', 'na', 'n/a'];
  const withheldTokens = ['withheld', 'redacted', 'suppressed'];

  if (observedTokens.includes(token)) {
    return { valueState: 'observed', recognized: true, explicit: true };
  }
  if (negativeTokens.includes(token)) {
    return { valueState: 'confirmed_negative', recognized: true, explicit: true };
  }
  if (unknownTokens.includes(token)) {
    return { valueState: 'unknown', recognized: true, explicit: true };
  }
  if (notCollectedTokens.includes(token)) {
    return { valueState: 'not_collected', recognized: true, explicit: true };
  }
  if (notApplicableTokens.includes(token)) {
    return { valueState: 'not_applicable', recognized: true, explicit: true };
  }
  if (withheldTokens.includes(token)) {
    return { valueState: 'withheld', recognized: true, explicit: true };
  }

  return { valueState: 'unknown', recognized: false, explicit: true };
}

export function describeEvidenceValueState(valueState: EvidenceValueState): string {
  const labels: Record<EvidenceValueState, string> = {
    observed: 'Observed',
    confirmed_negative: 'Confirmed negative',
    unknown: 'Unknown',
    not_collected: 'Not collected',
    not_applicable: 'Not applicable',
    withheld: 'Withheld'
  };

  return labels[valueState] ?? 'Unknown';
}

function parseCompanionField(field: string): { baseField: string; role: EvidenceCompanionRole } | null {
  const match = String(field).match(/^(.*?)(?:__|[_\s-]+)(status|lower|upper|precision|probability|quality|source|method)$/i);
  if (!match || !match[1]?.trim()) {
    return null;
  }

  return {
    baseField: match[1].trim(),
    role: match[2].toLowerCase() as EvidenceCompanionRole
  };
}

export function discoverEvidenceFieldMappings(fields: string[] = []): EvidenceFieldMapping[] {
  const mappings = new Map<string, EvidenceFieldMapping>();

  fields.forEach(field => {
    const companion = parseCompanionField(field);
    if (!companion) {
      return;
    }

    const key = companion.baseField.toLowerCase();
    const mapping = mappings.get(key) ?? { baseField: companion.baseField };
    mapping[ROLE_PROPERTY[companion.role]] = field;
    mappings.set(key, mapping);
  });

  return Array.from(mappings.values())
    .filter(mapping => MATERIAL_MAPPING_PROPERTIES.some(property => !!mapping[property]))
    .sort((left, right) => left.baseField.localeCompare(right.baseField));
}

function normalizeQuality(value: any): { state: EvidenceQualityState; recognized: boolean } | null {
  if (isBlank(value)) {
    return null;
  }

  const token = normalizeToken(value);
  if (['pass', 'passed', 'good', 'high'].includes(token)) {
    return { state: 'pass', recognized: true };
  }
  if (['warning', 'warn', 'low_quality', 'review'].includes(token)) {
    return { state: 'warning', recognized: true };
  }
  if (['fail', 'failed', 'invalid', 'rejected'].includes(token)) {
    return { state: 'fail', recognized: true };
  }
  if (['not_assessed', 'not_tested', 'not_run'].includes(token)) {
    return { state: 'not_assessed', recognized: true };
  }
  if (['unknown', 'unk', '?', 'null'].includes(token)) {
    return { state: 'unknown', recognized: true };
  }

  return { state: 'unknown', recognized: false };
}

function comparableBound(value: any): number | null {
  if (isBlank(value)) {
    return null;
  }

  const numericValue = Number(value);
  if (Number.isFinite(numericValue)) {
    return numericValue;
  }

  const stringValue = String(value).trim();
  if (!/^\d{4}[-/]\d{1,2}([-/]\d{1,2})?/.test(stringValue)) {
    return null;
  }

  const dateValue = Date.parse(stringValue);
  return Number.isFinite(dateValue) ? dateValue : null;
}

function normalizeFieldState(record: any, mapping: EvidenceFieldMapping): EvidenceFieldState {
  const rawValue = record?.[mapping.baseField];
  const rawStatus = mapping.statusField ? record?.[mapping.statusField] : undefined;
  const canonicalState = canonicalizeEvidenceValueState(rawStatus, rawValue);
  const issues: string[] = [];
  const uncertainty: EvidenceUncertainty[] = [];

  if (!canonicalState.recognized) {
    issues.push(`Unrecognized value state "${String(rawStatus)}".`);
  }

  if (canonicalState.valueState === 'observed' && isBlank(rawValue)) {
    issues.push('Observed status has no source value.');
  }

  const lower = mapping.lowerField ? record?.[mapping.lowerField] : undefined;
  const upper = mapping.upperField ? record?.[mapping.upperField] : undefined;
  if (!isBlank(lower) || !isBlank(upper)) {
    uncertainty.push({ kind: 'range', lower, upper });
    const comparableLower = comparableBound(lower);
    const comparableUpper = comparableBound(upper);
    if (comparableLower !== null && comparableUpper !== null && comparableLower > comparableUpper) {
      issues.push('Lower bound is greater than upper bound.');
    }
  }

  const precision = mapping.precisionField ? record?.[mapping.precisionField] : undefined;
  const normalizedPrecision = normalizeToken(precision);
  if (!isBlank(precision) && !['exact', 'point', 'day', 'timestamp', 'full'].includes(normalizedPrecision)) {
    uncertainty.push({ kind: 'precision', precision: String(precision).trim() });
  }

  const rawProbability = mapping.probabilityField ? record?.[mapping.probabilityField] : undefined;
  if (!isBlank(rawProbability)) {
    const probability = Number(rawProbability);
    if (Number.isFinite(probability) && probability >= 0 && probability <= 1) {
      uncertainty.push({ kind: 'probability', probability });
    } else {
      issues.push('Probability must be a number from 0 to 1.');
    }
  }

  const rawQuality = mapping.qualityField ? record?.[mapping.qualityField] : undefined;
  const quality = normalizeQuality(rawQuality);
  if (quality) {
    uncertainty.push({ kind: 'quality', quality: quality.state, rawQuality });
    if (!quality.recognized) {
      issues.push(`Unrecognized quality state "${String(rawQuality)}".`);
    }
  }

  return {
    valueState: canonicalState.valueState,
    rawValue,
    rawStatus,
    source: mapping.sourceField ? record?.[mapping.sourceField] : undefined,
    method: mapping.methodField ? record?.[mapping.methodField] : undefined,
    uncertainty: uncertainty.length ? uncertainty : undefined,
    issues: issues.length ? issues : undefined
  };
}

function buildEvidenceScope(records: any[] = [], fields: string[] = []): EvidenceScopeState {
  const mappings = discoverEvidenceFieldMappings(fields);
  const state: EvidenceScopeState = {
    mappings,
    records: {},
    summary: {
      ...emptyScopeSummary(),
      recordCount: records.length,
      mappedFieldCount: mappings.length
    }
  };

  records.forEach((record, recordIndex) => {
    const recordKey = String(record?.index ?? recordIndex);
    const recordState: EvidenceRecordState = { recordKey, fields: {} };

    mappings.forEach(mapping => {
      const fieldState = normalizeFieldState(record, mapping);
      recordState.fields[mapping.baseField] = fieldState;
      state.summary.observationCount++;
      state.summary.stateCounts[fieldState.valueState]++;

      const isUncertain = !!fieldState.uncertainty?.length;
      const hasIssues = !!fieldState.issues?.length;
      if (isUncertain) {
        state.summary.uncertainCount++;
      }
      if (fieldState.valueState !== 'observed' || isUncertain || hasIssues) {
        state.summary.attentionCount++;
      }
      state.summary.issueCount += fieldState.issues?.length ?? 0;
    });

    if (mappings.length) {
      state.records[recordKey] = recordState;
    }
  });

  return state;
}

export function buildUncertaintyMissingnessLayer(
  nodes: any[] = [],
  nodeFields: string[] = [],
  links: any[] = [],
  linkFields: string[] = []
): UncertaintyMissingnessLayerState {
  return {
    version: UNCERTAINTY_LAYER_VERSION,
    node: buildEvidenceScope(nodes, nodeFields),
    link: buildEvidenceScope(links, linkFields)
  };
}

export function getEvidenceFieldState(
  layer: UncertaintyMissingnessLayerState,
  scope: EvidenceScope,
  record: any,
  baseField: string
): EvidenceFieldState | null {
  const recordKey = String(record?.index ?? '');
  return layer?.[scope]?.records?.[recordKey]?.fields?.[baseField] ?? null;
}

export function evidenceStateColumnField(baseField: string): string {
  return `__mt_evidence_state__${baseField}`;
}


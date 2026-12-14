import {
  CONNECTION_EVIDENCE_RULE_SET_VERSION,
  ConnectionClassification,
  ConnectionConfidenceBand,
  ConnectionEvidenceAssessmentContext,
  ConnectionEvidenceDimension,
  ConnectionEvidenceDimensionResult,
  ConnectionEvidenceExplanation,
  ConnectionEvidenceProvenance,
} from './connection-evidence.model';

const DAY_MS = 24 * 60 * 60 * 1000;
const MISSING_TOKENS = new Set(['', 'na', 'n/a', 'nan', 'none', 'null', 'undefined', 'unknown', 'not available']);
const NEGATIVE_CONTACT_TOKENS = new Set(['0', 'false', 'no', 'no contact', 'negative']);

const resolveEndpointId = (endpoint: any): string => {
  const value = endpoint?._id ?? endpoint?.id ?? endpoint?.data?.id ?? endpoint;
  return value === undefined || value === null ? '' : String(value);
};

const isConfiguredField = (field: unknown): field is string => {
  const normalized = String(field ?? '').trim();
  return normalized.length > 0 && normalized.toLowerCase() !== 'none';
};

const normalizedValue = (value: unknown): string => String(value ?? '').trim();

const isMissingValue = (value: unknown): boolean => MISSING_TOKENS.has(normalizedValue(value).toLowerCase());

const finiteNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || normalizedValue(value) === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

const metricLabel = (metric: string): string => {
  const normalized = String(metric || 'distance').toLowerCase();
  if (normalized === 'snps' || normalized === 'snp') return 'SNPs';
  if (normalized === 'tn93') return 'TN93';
  return normalized === 'distance' ? 'genetic distance' : metric;
};

const formatNumber = (value: number): string => {
  if (Number.isInteger(value)) return String(value);
  return Number(value.toPrecision(6)).toString();
};

const getCanonicalOrigins = (link: any): string[] => {
  const candidates = [
    ...(Array.isArray(link?._originAll) ? link._originAll : []),
    ...(Array.isArray(link?.origin) ? link.origin : [link?.origin]),
    ...(Array.isArray(link?.distanceOrigins) ? link.distanceOrigins : [link?.distanceOrigin]),
  ];
  return [...new Set(candidates
    .filter(value => value !== undefined && value !== null)
    .map(value => String(value).trim())
    .filter(Boolean))];
};

const assessGenetic = (link: any, context: ConnectionEvidenceAssessmentContext): ConnectionEvidenceDimensionResult => {
  const requestedMetric = String(context.metric || 'distance');
  const requestedValue = finiteNumber(link?.[requestedMetric]);
  const fallbackValue = finiteNumber(link?.distance);
  const value = requestedValue ?? fallbackValue;
  const field = requestedValue !== null ? requestedMetric : 'distance';
  const label = metricLabel(requestedMetric);

  if (link?.hasDistance !== true || value === null || !Number.isFinite(context.threshold)) {
    return {
      dimension: 'genetic',
      label: 'Genetic distance',
      state: 'missing',
      summary: 'No usable genetic distance and threshold are available for this connection.',
      sourceFields: [field],
    };
  }

  const supporting = value <= context.threshold;
  return {
    dimension: 'genetic',
    label: 'Genetic distance',
    state: supporting ? 'supporting' : 'conflicting',
    summary: supporting
      ? `${formatNumber(value)} ${label} is within the threshold of ${formatNumber(context.threshold)}.`
      : `${formatNumber(value)} ${label} exceeds the threshold of ${formatNumber(context.threshold)}.`,
    observed: `${formatNumber(value)} ${label}`,
    expected: `At or below ${formatNumber(context.threshold)} ${label}`,
    sourceFields: [field],
  };
};

const assessContact = (link: any, context: ConnectionEvidenceAssessmentContext): ConnectionEvidenceDimensionResult => {
  const field = context.config.contactField;
  if (!isConfiguredField(field)) {
    return {
      dimension: 'contact',
      label: 'Contact evidence',
      state: 'missing',
      summary: 'No link field is mapped to documented contact evidence.',
      sourceFields: [],
    };
  }

  const value = link?.[field];
  if (isMissingValue(value)) {
    return {
      dimension: 'contact',
      label: 'Contact evidence',
      state: 'missing',
      summary: `The mapped contact field “${field}” is empty or unknown.`,
      sourceFields: [field],
    };
  }

  const displayValue = normalizedValue(value);
  const conflicting = NEGATIVE_CONTACT_TOKENS.has(displayValue.toLowerCase());
  return {
    dimension: 'contact',
    label: 'Contact evidence',
    state: conflicting ? 'conflicting' : 'supporting',
    summary: conflicting
      ? `The mapped field explicitly reports no documented contact.`
      : `Documented contact is reported as “${displayValue}”.`,
    observed: displayValue,
    expected: 'Documented contact',
    sourceFields: [field],
  };
};

const toRadians = (degrees: number): number => degrees * Math.PI / 180;

const haversineKm = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
  const radiusKm = 6371.0088;
  const deltaLat = toRadians(lat2 - lat1);
  const deltaLon = toRadians(lon2 - lon1);
  const a = Math.sin(deltaLat / 2) ** 2
    + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(deltaLon / 2) ** 2;
  return 2 * radiusKm * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const assessGeography = (
  sourceNode: any,
  targetNode: any,
  context: ConnectionEvidenceAssessmentContext,
): ConnectionEvidenceDimensionResult => {
  const field = context.config.geographyField;
  if (isConfiguredField(field)) {
    const sourceValue = sourceNode?.[field];
    const targetValue = targetNode?.[field];
    if (isMissingValue(sourceValue) || isMissingValue(targetValue)) {
      return {
        dimension: 'geographic',
        label: 'Geographic overlap',
        state: 'missing',
        summary: `One or both endpoints lack the mapped geography field “${field}”.`,
        sourceFields: [field],
      };
    }
    const sameArea = normalizedValue(sourceValue).toLowerCase() === normalizedValue(targetValue).toLowerCase();
    return {
      dimension: 'geographic',
      label: 'Geographic overlap',
      state: sameArea ? 'supporting' : 'conflicting',
      summary: sameArea
        ? `Both endpoints share ${field}: “${normalizedValue(sourceValue)}”.`
        : `The endpoints have different ${field} values.`,
      observed: sameArea
        ? normalizedValue(sourceValue)
        : `${normalizedValue(sourceValue)} / ${normalizedValue(targetValue)}`,
      expected: `Matching ${field}`,
      sourceFields: [field],
    };
  }

  const latField = context.latitudeField;
  const lonField = context.longitudeField;
  if (!isConfiguredField(latField) || !isConfiguredField(lonField)) {
    return {
      dimension: 'geographic',
      label: 'Geographic overlap',
      state: 'missing',
      summary: 'No geography field or map coordinate fields are configured.',
      sourceFields: [],
    };
  }

  const sourceLat = finiteNumber(sourceNode?.[latField]);
  const sourceLon = finiteNumber(sourceNode?.[lonField]);
  const targetLat = finiteNumber(targetNode?.[latField]);
  const targetLon = finiteNumber(targetNode?.[lonField]);
  if ([sourceLat, sourceLon, targetLat, targetLon].some(value => value === null)) {
    return {
      dimension: 'geographic',
      label: 'Geographic overlap',
      state: 'missing',
      summary: 'One or both endpoints lack valid coordinates in the configured map fields.',
      sourceFields: [latField, lonField],
    };
  }

  const distanceKm = haversineKm(sourceLat!, sourceLon!, targetLat!, targetLon!);
  const maxDistanceKm = Math.max(0, Number(context.config.maxGeographicDistanceKm) || 0);
  const overlapping = distanceKm <= maxDistanceKm;
  return {
    dimension: 'geographic',
    label: 'Geographic overlap',
    state: overlapping ? 'supporting' : 'conflicting',
    summary: overlapping
      ? `Endpoint locations are ${formatNumber(distanceKm)} km apart, within ${formatNumber(maxDistanceKm)} km.`
      : `Endpoint locations are ${formatNumber(distanceKm)} km apart, beyond ${formatNumber(maxDistanceKm)} km.`,
    observed: `${formatNumber(distanceKm)} km apart`,
    expected: `At or below ${formatNumber(maxDistanceKm)} km`,
    sourceFields: [latField, lonField],
  };
};

const parseDate = (value: unknown): number | null => {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : null;
  }
  if (isMissingValue(value)) return null;
  const time = Date.parse(normalizedValue(value));
  return Number.isFinite(time) ? time : null;
};

const assessTemporal = (
  sourceNode: any,
  targetNode: any,
  context: ConnectionEvidenceAssessmentContext,
): ConnectionEvidenceDimensionResult => {
  const field = context.config.temporalField;
  if (!isConfiguredField(field)) {
    return {
      dimension: 'temporal',
      label: 'Temporal compatibility',
      state: 'missing',
      summary: 'No node date field is mapped to temporal evidence.',
      sourceFields: [],
    };
  }

  const sourceTime = parseDate(sourceNode?.[field]);
  const targetTime = parseDate(targetNode?.[field]);
  if (sourceTime === null || targetTime === null) {
    return {
      dimension: 'temporal',
      label: 'Temporal compatibility',
      state: 'missing',
      summary: `One or both endpoints lack a valid date in “${field}”.`,
      sourceFields: [field],
    };
  }

  const gapDays = Math.abs(sourceTime - targetTime) / DAY_MS;
  const maxGapDays = Math.max(0, Number(context.config.maxTemporalGapDays) || 0);
  const compatible = gapDays <= maxGapDays;
  return {
    dimension: 'temporal',
    label: 'Temporal compatibility',
    state: compatible ? 'supporting' : 'conflicting',
    summary: compatible
      ? `Endpoint dates are ${formatNumber(gapDays)} days apart, within ${formatNumber(maxGapDays)} days.`
      : `Endpoint dates are ${formatNumber(gapDays)} days apart, beyond ${formatNumber(maxGapDays)} days.`,
    observed: `${formatNumber(gapDays)} days apart`,
    expected: `At or below ${formatNumber(maxGapDays)} days`,
    sourceFields: [field],
  };
};

const confidenceForDimensions = (dimensions: ConnectionEvidenceDimensionResult[]): { score: number; band: ConnectionConfidenceBand } => {
  const weights: Record<ConnectionEvidenceDimension, number> = {
    genetic: 0.35,
    contact: 0.25,
    geographic: 0.20,
    temporal: 0.20,
  };
  const score = Math.round(dimensions.reduce((total, dimension) => (
    dimension.state === 'supporting' || dimension.state === 'conflicting'
      ? total + weights[dimension.dimension]
      : total
  ), 0) * 100);
  return {
    score,
    band: score >= 75 ? 'high' : score >= 45 ? 'medium' : 'low',
  };
};

const classify = (dimensions: ConnectionEvidenceDimensionResult[]): ConnectionClassification => {
  if (dimensions.some(dimension => dimension.state === 'conflicting')) return 'conflicting';
  const supporting = dimensions.filter(dimension => dimension.state === 'supporting');
  const strongSupport = supporting.some(dimension => dimension.dimension === 'genetic' || dimension.dimension === 'contact');
  if (strongSupport && supporting.length >= 2) return 'supported';
  if (strongSupport) return 'plausible';
  return 'incomplete';
};

const buildReason = (
  classification: ConnectionClassification,
  dimensions: ConnectionEvidenceDimensionResult[],
): string => {
  const supporting = dimensions.filter(dimension => dimension.state === 'supporting');
  const conflicting = dimensions.filter(dimension => dimension.state === 'conflicting');
  const missing = dimensions.filter(dimension => dimension.state === 'missing');
  if (classification === 'conflicting') {
    return `Conflicting evidence: ${conflicting.map(dimension => dimension.summary).join(' ')}`;
  }
  if (classification === 'supported') {
    return `Supported by ${supporting.map(dimension => dimension.label.toLowerCase()).join(' and ')}; no evaluated evidence conflicts.`;
  }
  if (classification === 'plausible') {
    return `Plausible based on ${supporting.map(dimension => dimension.label.toLowerCase()).join(' and ')}, but independent corroboration is incomplete.`;
  }
  return missing.length > 0
    ? `Incomplete: ${missing.map(dimension => dimension.label.toLowerCase()).join(', ')} ${missing.length === 1 ? 'is' : 'are'} unavailable.`
    : 'Incomplete: the available evidence does not establish a supported connection.';
};

const buildProvenance = (link: any, context: ConnectionEvidenceAssessmentContext): ConnectionEvidenceProvenance => {
  const sources = getCanonicalOrigins(link);
  const normalizedMetric = String(context.metric || 'distance').toLowerCase();
  const sourceText = sources.join(' ').toLowerCase();
  const algorithm = sourceText.includes('newick') || sourceText.includes('tree')
    ? 'Patristic distance'
    : normalizedMetric === 'tn93'
      ? 'TN93'
      : normalizedMetric === 'snps' || normalizedMetric === 'snp'
        ? 'SNP distance'
        : link?.hasDistance === true
          ? 'Imported genetic distance'
          : 'Imported connection';
  return {
    algorithm,
    metric: link?.hasDistance === true ? context.metric : undefined,
    threshold: link?.hasDistance === true && Number.isFinite(context.threshold) ? context.threshold : undefined,
    sourceNames: sources,
    ruleSetId: context.config.ruleSetId,
    ruleSetVersion: CONNECTION_EVIDENCE_RULE_SET_VERSION,
  };
};

export const assessConnectionEvidence = (
  link: any,
  context: ConnectionEvidenceAssessmentContext,
): ConnectionEvidenceExplanation => {
  const sourceId = resolveEndpointId(link?.source);
  const targetId = resolveEndpointId(link?.target);
  const sourceNode = context.nodesById.get(sourceId);
  const targetNode = context.nodesById.get(targetId);
  const dimensions = [
    assessGenetic(link, context),
    assessContact(link, context),
    assessGeography(sourceNode, targetNode, context),
    assessTemporal(sourceNode, targetNode, context),
  ];
  const classification = classify(dimensions);
  const confidence = confidenceForDimensions(dimensions);
  const supportingDimensions = dimensions.filter(d => d.state === 'supporting').map(d => d.dimension);
  const conflictingDimensions = dimensions.filter(d => d.state === 'conflicting').map(d => d.dimension);
  const missingDimensions = dimensions.filter(d => d.state === 'missing').map(d => d.dimension);
  return {
    sourceId,
    targetId,
    directed: link?.directed === true || String(link?.directed).toLowerCase() === 'true',
    visible: link?.visible !== false,
    classification,
    confidence: confidence.band,
    confidenceScore: confidence.score,
    reason: buildReason(classification, dimensions),
    supportingDimensions,
    conflictingDimensions,
    missingDimensions,
    ruleSetVersion: CONNECTION_EVIDENCE_RULE_SET_VERSION,
    dimensions,
    provenance: buildProvenance(link, context),
  };
};

import {
  CLUSTER_PRIORITY_MEASURE_LABELS,
  ClusterPriorityBaseMeasureConfig,
  ClusterPriorityLinkInput,
  ClusterPriorityMeasureKey,
  ClusterPriorityMeasureResult,
  ClusterPriorityNodeInput,
  ClusterPriorityProfile,
  ClusterPriorityRequest,
  ClusterPriorityResult,
  ClusterPrioritySnapshot,
  ClusterPriorityWorkflowAnnotation,
  createDefaultClusterPriorityProfile,
} from './cluster-prioritization.model';

const DAY_MS = 24 * 60 * 60 * 1000;
const SCORE_PRECISION = 1;

interface ClusterBucket {
  displayClusterId: string;
  nodes: ClusterPriorityNodeInput[];
  links: ClusterPriorityLinkInput[];
  membershipFingerprint: string;
}

interface MeasureComputation {
  rawValue: number | null;
  rawDisplay: string;
  numerator?: number | null;
  denominator?: number | null;
  coverage: number | null;
  signal: number | null;
  equation: string;
  explanation: string;
  context?: Record<string, number | string | null>;
  warnings?: string[];
}

export interface ClusterPriorityExportSection {
  sheetName: string;
  rows: Array<Array<string | number | null>>;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function safeRatio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

function round(value: number, digits = 1): number {
  const factor = Math.pow(10, digits);
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function normalizeToken(value: unknown): string {
  if (value === undefined || value === null) return '';
  return String(value).trim().toLowerCase();
}

function displayToken(value: unknown): string {
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

const SEMANTIC_MISSING_TOKENS = new Set([
  '', 'unknown', 'not known', 'not collected', 'not available', 'unavailable', 'withheld',
  'missing', 'none', 'null', 'n/a', 'na', 'prefer not to answer',
]);

function isSemanticMissingToken(value: unknown): boolean {
  return SEMANTIC_MISSING_TOKENS.has(normalizeToken(value));
}

function getEndpointId(endpoint: unknown): string {
  if (endpoint && typeof endpoint === 'object') {
    const value = endpoint as Record<string, unknown>;
    return String(value._id ?? value.id ?? '');
  }
  return endpoint === undefined || endpoint === null ? '' : String(endpoint);
}

function parseDateValue(value: unknown): number | null {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : null;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function fnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function fingerprint(values: unknown): string {
  return fnv1a(stableStringify(values));
}

function normalizeHigherIsMore(value: number, config: ClusterPriorityBaseMeasureConfig): number {
  if (config.high <= config.low) return 0;
  return clampUnit((value - config.low) / (config.high - config.low));
}

function normalizeLowerIsMore(value: number, config: ClusterPriorityBaseMeasureConfig): number {
  return 1 - normalizeHigherIsMore(value, config);
}

function enabledMeasureEntries(profile: ClusterPriorityProfile): Array<[ClusterPriorityMeasureKey, ClusterPriorityBaseMeasureConfig]> {
  return (Object.keys(profile.measures) as ClusterPriorityMeasureKey[])
    .map(key => [key, profile.measures[key]] as [ClusterPriorityMeasureKey, ClusterPriorityBaseMeasureConfig])
    .filter(([, config]) => config.enabled && config.weight > 0);
}

export function validateClusterPriorityProfile(profile: ClusterPriorityProfile): string[] {
  const errors: string[] = [];
  if (!profile.name?.trim()) errors.push('Profile name is required.');
  if (!Number.isFinite(profile.minimumClusterSize) || profile.minimumClusterSize < 2) {
    errors.push('Minimum cluster size must be at least 2.');
  }
  if (!Number.isFinite(profile.minimumEvidenceWeightFraction)
    || profile.minimumEvidenceWeightFraction < 0
    || profile.minimumEvidenceWeightFraction > 1) {
    errors.push('Minimum evidence coverage must be between 0 and 1.');
  }
  if (profile.asOf.policy === 'fixed' && parseDateValue(profile.asOf.fixedDate) === null) {
    errors.push('A valid fixed as-of date is required.');
  }

  enabledMeasureEntries(profile).forEach(([key, config]) => {
    const label = CLUSTER_PRIORITY_MEASURE_LABELS[key];
    if (!Number.isFinite(config.weight) || config.weight < 0) errors.push(`${label} weight cannot be negative.`);
    if (!Number.isFinite(config.low) || !Number.isFinite(config.high) || config.high <= config.low) {
      errors.push(`${label} high anchor must be greater than its low anchor.`);
    }
    if (!Number.isFinite(config.minimumCoverage) || config.minimumCoverage < 0 || config.minimumCoverage > 1) {
      errors.push(`${label} minimum coverage must be between 0 and 1.`);
    }
  });

  const growth = profile.measures.recentGrowth;
  const recency = profile.measures.recency;
  const geography = profile.measures.geographicSpread;
  const bridging = profile.measures.bridging;
  const investigation = profile.measures.investigationGap;
  if (growth.enabled && !growth.dateField.trim()) errors.push('Recent growth requires an event-date field.');
  if (growth.enabled && (!Number.isFinite(growth.windowDays) || growth.windowDays < 1)) errors.push('Recent growth window must be at least one day.');
  if (recency.enabled && !recency.dateField.trim()) errors.push('Recency requires an event-date field.');
  if (geography.enabled && !geography.geographyField.trim()) errors.push('Geographic spread requires a geography field.');
  if (bridging.enabled && !bridging.groupField.trim()) errors.push('Bridging requires a grouping field.');
  if (bridging.enabled && (!Number.isFinite(bridging.minimumEligibleLinks) || bridging.minimumEligibleLinks < 1)) {
    errors.push('Bridging minimum eligible links must be at least 1.');
  }
  if (investigation.enabled && !investigation.statusField.trim()) errors.push('Investigation gap requires a status field.');
  if (investigation.enabled && investigation.completeValues.map(normalizeToken).filter(Boolean).length === 0) {
    errors.push('Investigation gap requires at least one completed-status value.');
  }
  if (enabledMeasureEntries(profile).length === 0) errors.push('Enable at least one measure with a positive weight.');
  return errors;
}

export function normalizeClusterPriorityProfile(profile: Partial<ClusterPriorityProfile> | null | undefined): ClusterPriorityProfile {
  const defaults = createDefaultClusterPriorityProfile();
  if (!profile) return defaults;
  return {
    ...defaults,
    ...profile,
    asOf: { ...defaults.asOf, ...(profile.asOf || {}) },
    measures: {
      recentGrowth: { ...defaults.measures.recentGrowth, ...(profile.measures?.recentGrowth || {}) },
      recency: { ...defaults.measures.recency, ...(profile.measures?.recency || {}) },
      geographicSpread: { ...defaults.measures.geographicSpread, ...(profile.measures?.geographicSpread || {}) },
      bridging: { ...defaults.measures.bridging, ...(profile.measures?.bridging || {}) },
      investigationGap: { ...defaults.measures.investigationGap, ...(profile.measures?.investigationGap || {}) },
    },
  };
}

function resolveAsOfTime(request: ClusterPriorityRequest): number | null {
  if (request.profile.asOf.policy === 'fixed') {
    return parseDateValue(request.profile.asOf.fixedDate);
  }

  const fields = new Set<string>();
  if (request.profile.measures.recentGrowth.enabled) fields.add(request.profile.measures.recentGrowth.dateField);
  if (request.profile.measures.recency.enabled) fields.add(request.profile.measures.recency.dateField);

  let latest: number | null = null;
  request.nodes.forEach(node => {
    fields.forEach(field => {
      const parsed = parseDateValue(node.values[field]);
      if (parsed !== null && (latest === null || parsed > latest)) latest = parsed;
    });
  });
  return latest;
}

function buildClusters(request: ClusterPriorityRequest): ClusterBucket[] {
  const byId = new Map<string, ClusterPriorityNodeInput[]>();
  request.nodes.forEach(node => {
    const clusterId = String(node.clusterId);
    const values = byId.get(clusterId) || [];
    values.push(node);
    byId.set(clusterId, values);
  });

  const nodeCluster = new Map<string, string>();
  byId.forEach((nodes, clusterId) => nodes.forEach(node => nodeCluster.set(node.id, clusterId)));
  const linksByCluster = new Map<string, ClusterPriorityLinkInput[]>();
  request.links.forEach(link => {
    if (link.visible === false) return;
    const sourceCluster = nodeCluster.get(getEndpointId(link.source));
    const targetCluster = nodeCluster.get(getEndpointId(link.target));
    if (!sourceCluster || sourceCluster !== targetCluster) return;
    const links = linksByCluster.get(sourceCluster) || [];
    links.push(link);
    linksByCluster.set(sourceCluster, links);
  });

  return Array.from(byId.entries())
    .filter(([, nodes]) => nodes.length >= request.profile.minimumClusterSize)
    .map(([clusterId, nodes]) => ({
      displayClusterId: `Cluster ${clusterId}`,
      nodes: nodes.slice().sort((left, right) => left.id.localeCompare(right.id)),
      links: linksByCluster.get(clusterId) || [],
      membershipFingerprint: fingerprint({
        members: nodes.map(node => node.id).sort(),
        scope: request.scope,
      }),
    }));
}

function unavailableMeasure(
  key: ClusterPriorityMeasureKey,
  weight: number,
  explanation: string,
  coverage: number | null = null,
  warnings: string[] = [],
): ClusterPriorityMeasureResult {
  return {
    key,
    label: CLUSTER_PRIORITY_MEASURE_LABELS[key],
    availability: 'unavailable',
    rawValue: null,
    rawDisplay: 'Unavailable',
    numerator: null,
    denominator: null,
    coverage,
    signal: null,
    configuredWeight: weight,
    normalizedAvailableWeight: null,
    pointContribution: null,
    equation: '',
    explanation,
    context: {},
    warnings,
  };
}

function availableMeasure(
  key: ClusterPriorityMeasureKey,
  config: ClusterPriorityBaseMeasureConfig,
  computation: MeasureComputation,
): ClusterPriorityMeasureResult {
  return {
    key,
    label: CLUSTER_PRIORITY_MEASURE_LABELS[key],
    availability: 'available',
    rawValue: computation.rawValue,
    rawDisplay: computation.rawDisplay,
    numerator: computation.numerator ?? null,
    denominator: computation.denominator ?? null,
    coverage: computation.coverage,
    signal: computation.signal,
    configuredWeight: config.weight,
    normalizedAvailableWeight: null,
    pointContribution: null,
    equation: computation.equation,
    explanation: computation.explanation,
    context: computation.context || {},
    warnings: computation.warnings || [],
  };
}

function computeGrowth(cluster: ClusterBucket, profile: ClusterPriorityProfile, asOf: number | null): ClusterPriorityMeasureResult {
  const config = profile.measures.recentGrowth;
  if (!config.enabled || config.weight <= 0) return unavailableMeasure('recentGrowth', config.weight, 'Measure is disabled.');
  if (!config.dateField || asOf === null) return unavailableMeasure('recentGrowth', config.weight, 'No valid event-date field or common as-of date is available.');

  const validDates = cluster.nodes
    .map(node => parseDateValue(node.values[config.dateField]))
    .filter((value): value is number => value !== null && value <= asOf);
  const coverage = safeRatio(validDates.length, cluster.nodes.length);
  if (coverage < config.minimumCoverage) {
    return unavailableMeasure('recentGrowth', config.weight, `Date coverage ${round(coverage * 100)}% is below the configured ${round(config.minimumCoverage * 100)}% minimum.`, coverage);
  }

  const windowMs = config.windowDays * DAY_MS;
  const recentCount = validDates.filter(value => value > asOf - windowMs && value <= asOf).length;
  const previousCount = validDates.filter(value => value > asOf - 2 * windowMs && value <= asOf - windowMs).length;
  const recentShare = safeRatio(recentCount, cluster.nodes.length);
  const rawValue = config.mode === 'share' ? recentShare : recentCount;
  const signal = normalizeHigherIsMore(rawValue, config);
  return availableMeasure('recentGrowth', config, {
    rawValue,
    rawDisplay: config.mode === 'share' ? `${round(recentShare * 100)}%` : `${recentCount}`,
    numerator: recentCount,
    denominator: cluster.nodes.length,
    coverage,
    signal,
    equation: `clamp((${round(rawValue, 3)} - ${config.low}) / (${config.high} - ${config.low}), 0, 1) = ${round(signal, 3)}`,
    explanation: `${recentCount} of ${cluster.nodes.length} members had a qualifying date in the last ${config.windowDays} days; the previous equal window contained ${previousCount}.`,
    context: { recentCount, previousCount, recentShare, windowDays: config.windowDays },
    warnings: validDates.length < cluster.nodes.length ? [`${cluster.nodes.length - validDates.length} member(s) had no usable date.`] : [],
  });
}

function computeRecency(cluster: ClusterBucket, profile: ClusterPriorityProfile, asOf: number | null): ClusterPriorityMeasureResult {
  const config = profile.measures.recency;
  if (!config.enabled || config.weight <= 0) return unavailableMeasure('recency', config.weight, 'Measure is disabled.');
  if (!config.dateField || asOf === null) return unavailableMeasure('recency', config.weight, 'No valid event-date field or common as-of date is available.');

  const validDates = cluster.nodes
    .map(node => parseDateValue(node.values[config.dateField]))
    .filter((value): value is number => value !== null && value <= asOf);
  const coverage = safeRatio(validDates.length, cluster.nodes.length);
  if (!validDates.length || coverage < config.minimumCoverage) {
    return unavailableMeasure('recency', config.weight, `Date coverage ${round(coverage * 100)}% is below the configured ${round(config.minimumCoverage * 100)}% minimum or no usable date exists.`, coverage);
  }

  const latest = Math.max(...validDates);
  const daysSinceLatest = Math.max(0, (asOf - latest) / DAY_MS);
  const signal = normalizeLowerIsMore(daysSinceLatest, config);
  return availableMeasure('recency', config, {
    rawValue: daysSinceLatest,
    rawDisplay: `${round(daysSinceLatest)} days`,
    numerator: validDates.length,
    denominator: cluster.nodes.length,
    coverage,
    signal,
    equation: `1 - clamp((${round(daysSinceLatest, 3)} - ${config.low}) / (${config.high} - ${config.low}), 0, 1) = ${round(signal, 3)}`,
    explanation: `The latest qualifying event was ${round(daysSinceLatest)} days before the common as-of date.`,
    context: { daysSinceLatest, latestEventDateIso: new Date(latest).toISOString() },
  });
}

function computeGeographicSpread(cluster: ClusterBucket, profile: ClusterPriorityProfile): ClusterPriorityMeasureResult {
  const config = profile.measures.geographicSpread;
  if (!config.enabled || config.weight <= 0) return unavailableMeasure('geographicSpread', config.weight, 'Measure is disabled.');
  if (!config.geographyField) return unavailableMeasure('geographicSpread', config.weight, 'No geography field is configured.');
  const known = cluster.nodes
    .map(node => node.values[config.geographyField])
    .filter(value => !isSemanticMissingToken(value))
    .map(displayToken);
  const coverage = safeRatio(known.length, cluster.nodes.length);
  if (coverage < config.minimumCoverage) {
    return unavailableMeasure('geographicSpread', config.weight, `Geography coverage ${round(coverage * 100)}% is below the configured ${round(config.minimumCoverage * 100)}% minimum.`, coverage);
  }
  const distinctCount = new Set(known.map(value => value.toLowerCase())).size;
  const signal = normalizeHigherIsMore(distinctCount, config);
  return availableMeasure('geographicSpread', config, {
    rawValue: distinctCount,
    rawDisplay: `${distinctCount} jurisdiction${distinctCount === 1 ? '' : 's'}`,
    numerator: known.length,
    denominator: cluster.nodes.length,
    coverage,
    signal,
    equation: `clamp((${distinctCount} - ${config.low}) / (${config.high} - ${config.low}), 0, 1) = ${round(signal, 3)}`,
    explanation: `${distinctCount} distinct mapped value(s) were represented among ${known.length} of ${cluster.nodes.length} members with known geography.`,
    context: { distinctCount, knownCount: known.length },
  });
}

function computeBridging(cluster: ClusterBucket, profile: ClusterPriorityProfile): ClusterPriorityMeasureResult {
  const config = profile.measures.bridging;
  if (!config.enabled || config.weight <= 0) return unavailableMeasure('bridging', config.weight, 'Measure is disabled.');
  if (!config.groupField) return unavailableMeasure('bridging', config.weight, 'No aggregate grouping field is configured.');
  const groupByNode = new Map(cluster.nodes.map(node => {
    const value = node.values[config.groupField];
    return [node.id, isSemanticMissingToken(value) ? '' : normalizeToken(value)];
  }));
  let eligibleLinks = 0;
  let crossGroupLinks = 0;
  cluster.links.forEach(link => {
    const sourceGroup = groupByNode.get(getEndpointId(link.source)) || '';
    const targetGroup = groupByNode.get(getEndpointId(link.target)) || '';
    if (!sourceGroup || !targetGroup) return;
    eligibleLinks++;
    if (sourceGroup !== targetGroup) crossGroupLinks++;
  });
  const coverage = safeRatio(eligibleLinks, cluster.links.length);
  if (eligibleLinks < config.minimumEligibleLinks || coverage < config.minimumCoverage) {
    return unavailableMeasure(
      'bridging',
      config.weight,
      `${eligibleLinks} eligible link(s) and ${round(coverage * 100)}% link coverage do not meet the configured minimums.`,
      coverage,
    );
  }
  const crossGroupFraction = safeRatio(crossGroupLinks, eligibleLinks);
  const signal = normalizeHigherIsMore(crossGroupFraction, config);
  return availableMeasure('bridging', config, {
    rawValue: crossGroupFraction,
    rawDisplay: `${round(crossGroupFraction * 100)}%`,
    numerator: crossGroupLinks,
    denominator: eligibleLinks,
    coverage,
    signal,
    equation: `${crossGroupLinks} / ${eligibleLinks} = ${round(crossGroupFraction, 3)}; clamp((${round(crossGroupFraction, 3)} - ${config.low}) / (${config.high} - ${config.low}), 0, 1) = ${round(signal, 3)}`,
    explanation: `${crossGroupLinks} of ${eligibleLinks} eligible within-cluster links connected different mapped groups. Endpoint identities are not part of this result.`,
    context: { crossGroupLinks, eligibleLinks },
  });
}

function computeInvestigationGap(cluster: ClusterBucket, profile: ClusterPriorityProfile): ClusterPriorityMeasureResult {
  const config = profile.measures.investigationGap;
  if (!config.enabled || config.weight <= 0) return unavailableMeasure('investigationGap', config.weight, 'Measure is disabled.');
  if (!config.statusField) return unavailableMeasure('investigationGap', config.weight, 'No investigation-status field is configured.');
  const completeTokens = new Set(config.completeValues.map(normalizeToken).filter(Boolean));
  const inProgressTokens = new Set(config.inProgressValues.map(normalizeToken).filter(Boolean));
  const notStartedTokens = new Set(config.notStartedValues.map(normalizeToken).filter(Boolean));
  const reopenedTokens = new Set(config.reopenedValues.map(normalizeToken).filter(Boolean));
  let complete = 0;
  let inProgress = 0;
  let notStarted = 0;
  let reopened = 0;
  let known = 0;
  cluster.nodes.forEach(node => {
    const token = normalizeToken(node.values[config.statusField]);
    if (isSemanticMissingToken(token)) return;
    if (completeTokens.has(token)) complete++;
    else if (inProgressTokens.has(token)) inProgress++;
    else if (notStartedTokens.has(token)) notStarted++;
    else if (reopenedTokens.has(token)) reopened++;
    else return;
    known++;
  });
  const coverage = safeRatio(known, cluster.nodes.length);
  if (coverage < config.minimumCoverage) {
    return unavailableMeasure('investigationGap', config.weight, `Investigation-status coverage ${round(coverage * 100)}% is below the configured ${round(config.minimumCoverage * 100)}% minimum.`, coverage);
  }
  const completeness = safeRatio(complete, cluster.nodes.length);
  const gap = 1 - completeness;
  const signal = normalizeHigherIsMore(gap, config);
  const unknown = cluster.nodes.length - complete - inProgress - notStarted - reopened;
  return availableMeasure('investigationGap', config, {
    rawValue: gap,
    rawDisplay: `${round(completeness * 100)}% complete`,
    numerator: complete,
    denominator: cluster.nodes.length,
    coverage,
    signal,
    equation: `1 - (${complete} / ${cluster.nodes.length}) = ${round(gap, 3)}; clamp((${round(gap, 3)} - ${config.low}) / (${config.high} - ${config.low}), 0, 1) = ${round(signal, 3)}`,
    explanation: `${complete} of ${cluster.nodes.length} eligible investigations were complete. The score uses the complementary ${round(gap * 100)}% investigation gap.`,
    context: { complete, inProgress, notStarted, reopened, unknown, completeness, gap },
    warnings: unknown > 0 ? [`${unknown} status value(s) were missing or not mapped to a known workflow state.`] : [],
  });
}

function computeMeasures(cluster: ClusterBucket, profile: ClusterPriorityProfile, asOf: number | null): ClusterPriorityMeasureResult[] {
  return [
    computeGrowth(cluster, profile, asOf),
    computeRecency(cluster, profile, asOf),
    computeGeographicSpread(cluster, profile),
    computeBridging(cluster, profile),
    computeInvestigationGap(cluster, profile),
  ];
}

function scoreCluster(cluster: ClusterBucket, profile: ClusterPriorityProfile, asOf: number | null): ClusterPriorityResult {
  const measures = computeMeasures(cluster, profile, asOf);
  const configuredWeight = enabledMeasureEntries(profile).reduce((sum, [, config]) => sum + config.weight, 0);
  const availableWeight = measures
    .filter(measure => measure.availability === 'available')
    .reduce((sum, measure) => sum + measure.configuredWeight, 0);
  const evidenceCoverage = safeRatio(availableWeight, configuredWeight);
  const isScored = configuredWeight > 0
    && availableWeight > 0
    && evidenceCoverage >= profile.minimumEvidenceWeightFraction;

  let score: number | null = null;
  if (isScored) {
    measures.forEach(measure => {
      if (measure.availability !== 'available' || measure.signal === null) return;
      measure.normalizedAvailableWeight = measure.configuredWeight / availableWeight;
      measure.pointContribution = 100 * measure.normalizedAvailableWeight * measure.signal;
    });
    score = measures.reduce((sum, measure) => sum + (measure.pointContribution || 0), 0);
  }

  const topDrivers = measures
    .filter(measure => measure.pointContribution !== null && measure.pointContribution > 0)
    .sort((left, right) => (right.pointContribution || 0) - (left.pointContribution || 0) || left.key.localeCompare(right.key))
    .slice(0, 2)
    .map(measure => measure.key);

  return {
    displayClusterId: cluster.displayClusterId,
    membershipFingerprint: cluster.membershipFingerprint,
    rank: null,
    score,
    scoreStatus: isScored ? 'scored' : 'insufficient_data',
    evidenceCoverage,
    measures,
    topDrivers,
    memberCount: cluster.nodes.length,
    linkCount: cluster.links.length,
  };
}

function rankResults(results: ClusterPriorityResult[]): ClusterPriorityResult[] {
  const growthValue = (result: ClusterPriorityResult) => result.measures.find(measure => measure.key === 'recentGrowth')?.rawValue ?? -Infinity;
  results.sort((left, right) => {
    if (left.scoreStatus !== right.scoreStatus) return left.scoreStatus === 'scored' ? -1 : 1;
    if (left.scoreStatus === 'insufficient_data') {
      return right.evidenceCoverage - left.evidenceCoverage || left.membershipFingerprint.localeCompare(right.membershipFingerprint);
    }
    const leftDisplayScore = round(left.score || 0, SCORE_PRECISION);
    const rightDisplayScore = round(right.score || 0, SCORE_PRECISION);
    return rightDisplayScore - leftDisplayScore
      || right.evidenceCoverage - left.evidenceCoverage
      || growthValue(right) - growthValue(left)
      || left.membershipFingerprint.localeCompare(right.membershipFingerprint);
  });

  let previousDisplayScore: number | null = null;
  let previousRank = 0;
  results.forEach((result, index) => {
    if (result.scoreStatus !== 'scored') {
      result.rank = null;
      return;
    }
    const displayScore = round(result.score || 0, SCORE_PRECISION);
    if (previousDisplayScore === null || displayScore !== previousDisplayScore) {
      previousRank = index + 1;
      previousDisplayScore = displayScore;
    }
    result.rank = previousRank;
  });
  return results;
}

export function computeClusterPriorities(request: ClusterPriorityRequest): ClusterPrioritySnapshot {
  const profile = normalizeClusterPriorityProfile(request.profile);
  const validationErrors = validateClusterPriorityProfile(profile);
  const asOf = resolveAsOfTime({ ...request, profile });
  const clusters = validationErrors.length ? [] : buildClusters({ ...request, profile });
  const results = rankResults(clusters.map(cluster => scoreCluster(cluster, profile, asOf)));
  const inputFingerprint = fingerprint({
    profile,
    scope: request.scope,
    nodes: request.nodes.map(node => [node.id, node.clusterId, node.values]),
    links: request.links.map(link => [getEndpointId(link.source), getEndpointId(link.target), link.visible !== false]),
  });

  return {
    profile,
    scope: { ...request.scope },
    results,
    asOfDateIso: asOf === null ? null : new Date(asOf).toISOString(),
    inputFingerprint,
    generatedAtIso: new Date().toISOString(),
    warnings: validationErrors,
  };
}

function exportValue(value: number | null): number | string {
  return value === null ? '' : value;
}

export function buildClusterPriorityExportSections(
  snapshot: ClusterPrioritySnapshot,
  annotations: Record<string, ClusterPriorityWorkflowAnnotation> = {},
): ClusterPriorityExportSection[] {
  const measureKeys = Object.keys(snapshot.profile.measures) as ClusterPriorityMeasureKey[];
  const priorities: Array<Array<string | number | null>> = [[
    'Rank', 'Cluster', 'Priority score', 'Score status', 'Members', 'Links', 'Evidence coverage', 'Top drivers',
    'Review status', 'Analyst note', 'Annotation updated',
    ...measureKeys.flatMap(key => [`${CLUSTER_PRIORITY_MEASURE_LABELS[key]} raw`, `${CLUSTER_PRIORITY_MEASURE_LABELS[key]} points`]),
  ]];
  snapshot.results.forEach(result => {
    const annotation = annotations[result.membershipFingerprint];
    priorities.push([
      result.rank ?? '', result.displayClusterId, exportValue(result.score), result.scoreStatus,
      result.memberCount, result.linkCount, result.evidenceCoverage,
      result.topDrivers.map(key => CLUSTER_PRIORITY_MEASURE_LABELS[key]).join(' + '),
      annotation?.status || 'not_reviewed', annotation?.note || '', annotation?.updatedAtIso || '',
      ...measureKeys.flatMap(key => {
        const measure = result.measures.find(candidate => candidate.key === key);
        return [measure?.rawDisplay || 'Unavailable', exportValue(measure?.pointContribution ?? null)];
      }),
    ]);
  });

  const explanations: Array<Array<string | number | null>> = [[
    'Cluster', 'Measure', 'Availability', 'Raw value', 'Numerator', 'Denominator', 'Coverage', 'Signal',
    'Configured weight', 'Normalized available weight', 'Point contribution', 'Equation', 'Explanation', 'Warnings',
  ]];
  snapshot.results.forEach(result => result.measures.forEach(measure => explanations.push([
    result.displayClusterId, measure.label, measure.availability, measure.rawDisplay,
    exportValue(measure.numerator), exportValue(measure.denominator), exportValue(measure.coverage),
    exportValue(measure.signal), measure.configuredWeight, exportValue(measure.normalizedAvailableWeight),
    exportValue(measure.pointContribution), measure.equation, measure.explanation, measure.warnings.join(' | '),
  ])));

  const methodology: Array<Array<string | number | null>> = [
    ['Methodology field', 'Value'],
    ['Profile ID', snapshot.profile.profileId],
    ['Profile version', snapshot.profile.profileVersion],
    ['Profile name', snapshot.profile.name],
    ['Profile description', snapshot.profile.description],
    ['Formula', '100 * sum(weight * signal for available measures) / available weight'],
    ['Minimum evidence coverage', snapshot.profile.minimumEvidenceWeightFraction],
    ['As-of policy', snapshot.profile.asOf.policy],
    ['As-of date', snapshot.asOfDateIso || 'Unavailable'],
    ['Distance metric', snapshot.scope.metricLabel],
    ['Threshold', snapshot.scope.threshold === null ? '' : String(snapshot.scope.threshold)],
    ['Nearest-neighbor links included', snapshot.scope.nearestNeighborIncluded ? 'Yes' : 'No'],
    ['Minimum visible cluster size', snapshot.scope.minimumVisibleClusterSize],
    ['Subset', snapshot.scope.subsetDescription || 'None'],
    ['Timeline policy', snapshot.scope.timelinePolicy],
    ['Input fingerprint', snapshot.inputFingerprint],
    ['Generated at', snapshot.generatedAtIso],
    ['Responsible-use statement', 'Cluster-level review priority only. Does not establish direct transmission, direction, source, or responsibility for any person.'],
  ];
  measureKeys.forEach(key => {
    const config = snapshot.profile.measures[key];
    methodology.push([`${CLUSTER_PRIORITY_MEASURE_LABELS[key]} configuration`, stableStringify(config)]);
  });

  return [
    { sheetName: 'Cluster priorities', rows: priorities },
    { sheetName: 'Score explanations', rows: explanations },
    { sheetName: 'Methodology', rows: methodology },
  ];
}

function csvEscape(value: string | number | null): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function serializeClusterPriorityCsv(
  snapshot: ClusterPrioritySnapshot,
  annotations: Record<string, ClusterPriorityWorkflowAnnotation> = {},
): string {
  return buildClusterPriorityExportSections(snapshot, annotations)
    .map(section => [section.sheetName, ...section.rows.map(row => row.map(csvEscape).join(','))].join('\r\n'))
    .join('\r\n\r\n');
}

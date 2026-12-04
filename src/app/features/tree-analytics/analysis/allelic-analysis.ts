import * as Papa from 'papaparse';
import {
  AllelicDistancePolicyV1,
  AllelicSampleProfileV1,
  AllelicTreeAnalysisV1,
  AllelicTreeBuildOptions,
  AllelicTreeEdgeV1,
  AllelicTreeLayoutKind,
  AllelicTreeLayoutV1,
  AllelicTreePositionV1,
  CollapsedAllelicProfileV1,
} from '../models/allelic-analysis.models';

export const DEFAULT_ALLELIC_MISSING_TOKENS = ['', '-', 'NA', 'N/A', 'NULL', '?'];

const DEFAULT_DISTANCE_POLICY: AllelicDistancePolicyV1 = {
  version: 1,
  method: 'mismatch-count',
  minimumComparableFraction: 0.8,
  noOverlap: 'exclude',
};

interface PairCandidate extends AllelicTreeEdgeV1 {}

export type AllelicTreeBuildStage = 'collapsing' | 'distances' | 'topology' | 'layout';

interface RootedComponent {
  rootId: string;
  nodeIds: string[];
  parentById: Map<string, string | null>;
  childrenById: Map<string, string[]>;
  depthById: Map<string, number>;
}

interface RadialSpan {
  radius: number;
  angle: number;
}

interface RadialLayoutNode {
  profileId: string;
  size: number;
  branchLength: number;
  descendantSpan: RadialSpan;
  childSpan: RadialSpan;
  descendantAngle: number;
  spacing: number;
  heading: number;
  x: number;
  y: number;
}

function stableHash(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function normalizeHeader(value: unknown): string {
  return String(value ?? '').replace(/^\uFEFF/, '').trim();
}

function canonicalAlleleKey(alleles: Array<string | null>): string {
  return alleles.map(value => value === null ? 'M' : `V${value.length}:${value}`).join('|');
}

function normalizeMissingTokens(tokens: string[] | undefined): { display: string[]; normalized: Set<string> } {
  const display = Array.from(new Set((tokens?.length ? tokens : DEFAULT_ALLELIC_MISSING_TOKENS)
    .map(token => String(token).trim())));
  return {
    display,
    normalized: new Set(display.map(token => token.toLocaleLowerCase())),
  };
}

function normalizeAllele(value: unknown, missingTokens: Set<string>): string | null {
  if (value === null || value === undefined) return null;
  const normalized = String(value).trim();
  return missingTokens.has(normalized.toLocaleLowerCase()) ? null : normalized;
}

function resolveDistancePolicy(policy: Partial<AllelicDistancePolicyV1> | undefined): AllelicDistancePolicyV1 {
  const minimumComparableLoci = Number(policy?.minimumComparableLoci);
  const minimumComparableFraction = Number(policy?.minimumComparableFraction);
  return {
    version: 1,
    method: policy?.method === 'normalized-mismatch' ? 'normalized-mismatch' : 'mismatch-count',
    minimumComparableLoci: Number.isFinite(minimumComparableLoci) && minimumComparableLoci > 0
      ? Math.floor(minimumComparableLoci)
      : undefined,
    minimumComparableFraction: Number.isFinite(minimumComparableFraction)
      ? Math.max(0, Math.min(1, minimumComparableFraction))
      : DEFAULT_DISTANCE_POLICY.minimumComparableFraction,
    noOverlap: 'exclude',
  };
}

function parseSamples(text: string, options: AllelicTreeBuildOptions): {
  headers: string[];
  locusColumns: string[];
  samples: AllelicSampleProfileV1[];
  missingTokens: string[];
  missingCellCount: number;
} {
  const parsed = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: normalizeHeader,
  });

  const blockingParseError = parsed.errors.find(error => error.type === 'Quotes' || error.type === 'Delimiter');
  if (blockingParseError) {
    throw new Error(`Unable to parse the allele profile: ${blockingParseError.message}`);
  }

  const headers = (parsed.meta.fields ?? []).map(normalizeHeader).filter(Boolean);
  const sampleIdColumn = normalizeHeader(options.sampleIdColumn);
  if (!sampleIdColumn || !headers.includes(sampleIdColumn)) {
    throw new Error(`Sample ID column "${sampleIdColumn || '(none)'}" was not found in the file.`);
  }

  const requestedLoci = options.locusColumns?.map(normalizeHeader).filter(Boolean);
  const locusColumns = (requestedLoci?.length ? requestedLoci : headers.filter(header => header !== sampleIdColumn))
    .filter((header, index, values) => values.indexOf(header) === index);
  const unknownLocus = locusColumns.find(column => !headers.includes(column));
  if (unknownLocus) throw new Error(`Locus column "${unknownLocus}" was not found in the file.`);
  if (locusColumns.length === 0) throw new Error('Select at least one allele locus.');

  const { display: missingTokenDisplay, normalized: missingTokens } = normalizeMissingTokens(options.missingTokens);
  const seenSampleIds = new Set<string>();
  let missingCellCount = 0;
  const samples = parsed.data.map((row, rowIndex) => {
    const sampleId = String(row[sampleIdColumn] ?? '').trim();
    if (!sampleId) throw new Error(`Row ${rowIndex + 2} is missing a sample ID.`);
    if (seenSampleIds.has(sampleId)) throw new Error(`Duplicate sample ID "${sampleId}" was found.`);
    seenSampleIds.add(sampleId);

    const alleles = locusColumns.map(column => normalizeAllele(row[column], missingTokens));
    const missingLoci = alleles.filter(value => value === null).length;
    missingCellCount += missingLoci;
    const metadata: Record<string, string> = {};
    headers.filter(header => header !== sampleIdColumn && !locusColumns.includes(header)).forEach(header => {
      metadata[header] = String(row[header] ?? '');
    });
    return {
      sampleId,
      alleles,
      calledLoci: alleles.length - missingLoci,
      missingLoci,
      metadata,
    };
  });

  if (samples.length === 0) throw new Error('The allele profile contains no data rows.');
  return { headers, locusColumns, samples, missingTokens: missingTokenDisplay, missingCellCount };
}

function collapseProfiles(samples: AllelicSampleProfileV1[]): {
  profiles: CollapsedAllelicProfileV1[];
  sampleToProfileId: Record<string, string>;
} {
  const groups = new Map<string, AllelicSampleProfileV1[]>();
  samples.forEach(sample => {
    const key = canonicalAlleleKey(sample.alleles);
    const members = groups.get(key) ?? [];
    members.push(sample);
    groups.set(key, members);
  });

  const sampleToProfileId: Record<string, string> = {};
  const usedProfileIds = new Set<string>();
  const profiles = Array.from(groups.entries())
    .sort(([keyA], [keyB]) => keyA.localeCompare(keyB))
    .map(([key, members]) => {
      const sortedMembers = [...members].sort((a, b) => a.sampleId.localeCompare(b.sampleId));
      const baseId = `P-${stableHash(key)}`;
      let profileId = baseId;
      let collisionIndex = 2;
      while (usedProfileIds.has(profileId)) profileId = `${baseId}-${collisionIndex++}`;
      usedProfileIds.add(profileId);
      sortedMembers.forEach(member => { sampleToProfileId[member.sampleId] = profileId; });
      return {
        profileId,
        memberSampleIds: sortedMembers.map(member => member.sampleId),
        alleles: [...sortedMembers[0].alleles],
        calledLoci: sortedMembers[0].calledLoci,
        missingLoci: sortedMembers[0].missingLoci,
      };
    })
    .sort((a, b) => a.profileId.localeCompare(b.profileId));

  return { profiles, sampleToProfileId };
}

function buildPairCandidates(
  profiles: CollapsedAllelicProfileV1[],
  locusCount: number,
  policy: AllelicDistancePolicyV1,
): { candidates: PairCandidate[]; excludedPairCount: number; noOverlapPairCount: number } {
  const candidates: PairCandidate[] = [];
  let excludedPairCount = 0;
  let noOverlapPairCount = 0;

  for (let leftIndex = 0; leftIndex < profiles.length; leftIndex++) {
    for (let rightIndex = leftIndex + 1; rightIndex < profiles.length; rightIndex++) {
      const left = profiles[leftIndex];
      const right = profiles[rightIndex];
      let comparableLoci = 0;
      let mismatches = 0;
      for (let locusIndex = 0; locusIndex < locusCount; locusIndex++) {
        const leftAllele = left.alleles[locusIndex];
        const rightAllele = right.alleles[locusIndex];
        if (leftAllele === null || rightAllele === null) continue;
        comparableLoci++;
        if (leftAllele !== rightAllele) mismatches++;
      }
      const comparableFraction = locusCount > 0 ? comparableLoci / locusCount : 0;
      const valid = comparableLoci > 0
        && (policy.minimumComparableLoci === undefined || comparableLoci >= policy.minimumComparableLoci)
        && (policy.minimumComparableFraction === undefined || comparableFraction >= policy.minimumComparableFraction);
      if (!valid) {
        excludedPairCount++;
        if (comparableLoci === 0) noOverlapPairCount++;
        continue;
      }

      const sourceProfileId = left.profileId < right.profileId ? left.profileId : right.profileId;
      const targetProfileId = left.profileId < right.profileId ? right.profileId : left.profileId;
      const weight = policy.method === 'normalized-mismatch' ? mismatches / comparableLoci : mismatches;
      candidates.push({
        edgeId: `E-${sourceProfileId}-${targetProfileId}`,
        sourceProfileId,
        targetProfileId,
        weight,
        mismatches,
        comparableLoci,
        comparableFraction,
      });
    }
  }

  return { candidates, excludedPairCount, noOverlapPairCount };
}

class UnionFind {
  private readonly parent = new Map<string, string>();
  private readonly rank = new Map<string, number>();

  constructor(ids: string[]) {
    ids.forEach(id => {
      this.parent.set(id, id);
      this.rank.set(id, 0);
    });
  }

  find(id: string): string {
    const parent = this.parent.get(id);
    if (!parent) throw new Error(`Unknown profile ${id}.`);
    if (parent === id) return id;
    const root = this.find(parent);
    this.parent.set(id, root);
    return root;
  }

  union(left: string, right: string): boolean {
    const leftRoot = this.find(left);
    const rightRoot = this.find(right);
    if (leftRoot === rightRoot) return false;
    const leftRank = this.rank.get(leftRoot) ?? 0;
    const rightRank = this.rank.get(rightRoot) ?? 0;
    if (leftRank < rightRank) this.parent.set(leftRoot, rightRoot);
    else if (leftRank > rightRank) this.parent.set(rightRoot, leftRoot);
    else {
      const [parent, child] = leftRoot < rightRoot ? [leftRoot, rightRoot] : [rightRoot, leftRoot];
      this.parent.set(child, parent);
      this.rank.set(parent, leftRank + 1);
    }
    return true;
  }
}

function buildMinimumSpanningForest(
  profiles: CollapsedAllelicProfileV1[],
  candidates: PairCandidate[],
): { edges: AllelicTreeEdgeV1[]; componentCount: number } {
  const ids = profiles.map(profile => profile.profileId).sort();
  const unionFind = new UnionFind(ids);
  const edges = [...candidates]
    .sort((a, b) => a.weight - b.weight
      || a.sourceProfileId.localeCompare(b.sourceProfileId)
      || a.targetProfileId.localeCompare(b.targetProfileId))
    .filter(candidate => unionFind.union(candidate.sourceProfileId, candidate.targetProfileId));
  const componentCount = new Set(ids.map(id => unionFind.find(id))).size;
  return { edges, componentCount };
}

function rootComponents(
  profileIds: string[],
  edges: AllelicTreeEdgeV1[],
  preferredRootIds: string[] = [],
): RootedComponent[] {
  const adjacency = new Map<string, string[]>();
  profileIds.forEach(id => adjacency.set(id, []));
  edges.forEach(edge => {
    adjacency.get(edge.sourceProfileId)?.push(edge.targetProfileId);
    adjacency.get(edge.targetProfileId)?.push(edge.sourceProfileId);
  });
  adjacency.forEach(neighbors => neighbors.sort());

  const unvisited = new Set(profileIds);
  const components: RootedComponent[] = [];
  while (unvisited.size > 0) {
    const seedId = Array.from(unvisited).sort()[0];
    const componentNodeIds: string[] = [];
    const discoverQueue = [seedId];
    unvisited.delete(seedId);
    while (discoverQueue.length > 0) {
      const nodeId = discoverQueue.shift()!;
      componentNodeIds.push(nodeId);
      (adjacency.get(nodeId) ?? []).forEach(neighborId => {
        if (!unvisited.has(neighborId)) return;
        unvisited.delete(neighborId);
        discoverQueue.push(neighborId);
      });
    }
    componentNodeIds.sort();
    const componentNodeSet = new Set(componentNodeIds);
    const preferredRootId = preferredRootIds.find(profileId => componentNodeSet.has(profileId));
    const rootId = preferredRootId ?? chooseTreeCenter(componentNodeIds, adjacency);
    const parentById = new Map<string, string | null>([[rootId, null]]);
    const childrenById = new Map(componentNodeIds.map(nodeId => [nodeId, [] as string[]]));
    const depthById = new Map<string, number>([[rootId, 0]]);
    const nodeIds: string[] = [];
    const queue = [rootId];
    while (queue.length > 0) {
      const nodeId = queue.shift()!;
      nodeIds.push(nodeId);
      (adjacency.get(nodeId) ?? []).forEach(neighborId => {
        if (!componentNodeSet.has(neighborId) || parentById.has(neighborId)) return;
        parentById.set(neighborId, nodeId);
        depthById.set(neighborId, (depthById.get(nodeId) ?? 0) + 1);
        childrenById.get(nodeId)!.push(neighborId);
        queue.push(neighborId);
      });
    }
    childrenById.forEach(children => children.sort());
    components.push({ rootId, nodeIds, parentById, childrenById, depthById });
  }
  return components;
}

function chooseTreeCenter(nodeIds: string[], adjacency: Map<string, string[]>): string {
  if (nodeIds.length <= 2) return [...nodeIds].sort()[0];

  const degreeById = new Map(nodeIds.map(nodeId => [nodeId, adjacency.get(nodeId)?.length ?? 0]));
  let remaining = nodeIds.length;
  let leaves = nodeIds.filter(nodeId => (degreeById.get(nodeId) ?? 0) <= 1).sort();
  while (remaining > 2 && leaves.length > 0) {
    const currentLeaves = leaves;
    leaves = [];
    remaining -= currentLeaves.length;
    currentLeaves.forEach(leafId => {
      degreeById.set(leafId, 0);
      (adjacency.get(leafId) ?? []).forEach(neighborId => {
        const degree = degreeById.get(neighborId) ?? 0;
        if (degree <= 0) return;
        const nextDegree = degree - 1;
        degreeById.set(neighborId, nextDegree);
        if (nextDegree === 1) leaves.push(neighborId);
      });
    });
    leaves.sort();
  }

  const centers = nodeIds.filter(nodeId => (degreeById.get(nodeId) ?? 0) > 0).sort();
  return centers[0] ?? leaves[0] ?? [...nodeIds].sort()[0];
}

function buildRectangularLayout(components: RootedComponent[]): AllelicTreeLayoutV1 {
  const positions: Record<string, AllelicTreePositionV1> = {};
  let nextY = 0;
  components.forEach((component, componentIndex) => {
    const visit = (nodeId: string): number => {
      const children = component.childrenById.get(nodeId) ?? [];
      let y: number;
      if (children.length === 0) {
        y = nextY++ * 68;
      } else {
        const childPositions = children.map(visit);
        y = childPositions.reduce((sum, value) => sum + value, 0) / childPositions.length;
      }
      positions[nodeId] = {
        x: (component.depthById.get(nodeId) ?? 0) * 180,
        y,
        depth: component.depthById.get(nodeId) ?? 0,
        component: componentIndex,
      };
      return y;
    };
    visit(component.rootId);
    nextY += 1;
  });
  return { kind: 'rectangular', positions, displayRoots: components.map(component => component.rootId) };
}

function radialEdgeKey(leftId: string, rightId: string): string {
  return leftId < rightId ? `${leftId}\u0000${rightId}` : `${rightId}\u0000${leftId}`;
}

function radialBranchLength(edge: AllelicTreeEdgeV1 | undefined): number {
  const distance = Math.max(0, Number(edge?.mismatches ?? edge?.weight ?? 0));
  return 88 + Math.min(150, Math.log2(distance + 1) * 34);
}

function toCartesian(span: RadialSpan): [number, number] {
  return [span.radius * Math.cos(span.angle), span.radius * Math.sin(span.angle)];
}

function measureRadialSpans(
  component: RootedComponent,
  nodesById: Map<string, RadialLayoutNode>,
  minimumRadial: number,
  minimumArc: number,
): number {
  let maximumAngle = 0;
  [...component.nodeIds].reverse().forEach(profileId => {
    const node = nodesById.get(profileId)!;
    const sizeRadius = Math.sqrt(node.size);
    const ownRadius = minimumRadial * sizeRadius;
    const ownAngle = Math.asin(Math.min(0.98, minimumArc * sizeRadius / minimumRadial));
    let radialExtent = 0;
    let descendantAngle = 0;

    (component.childrenById.get(profileId) ?? []).forEach(childId => {
      const child = nodesById.get(childId)!;
      const childOffset = ownRadius + child.branchLength;
      let childSpan: RadialSpan;
      if (child.descendantSpan.radius < childOffset
        && Math.cos(Math.PI - child.descendantSpan.angle) > child.descendantSpan.radius / childOffset) {
        childSpan = {
          radius: childOffset,
          angle: Math.asin(Math.min(0.98, child.descendantSpan.radius / childOffset)),
        };
      } else {
        const [childX, childY] = toCartesian(child.descendantSpan);
        const x = childX + childOffset;
        childSpan = {
          radius: Math.max(Math.hypot(x, childY), childOffset, child.descendantSpan.radius),
          angle: Math.abs(Math.atan2(childY, x)),
        };
      }
      child.childSpan = childSpan;
      descendantAngle += childSpan.angle + minimumArc / Math.max(1, childSpan.radius);
      radialExtent = Math.max(radialExtent, childSpan.radius);
    });

    node.descendantSpan = {
      radius: Math.max(ownRadius, radialExtent),
      angle: descendantAngle,
    };
    if (ownRadius * ownAngle > node.descendantSpan.radius * node.descendantSpan.angle) {
      node.descendantSpan.angle = ownRadius * ownAngle / node.descendantSpan.radius;
    }
    node.descendantAngle = descendantAngle;
    maximumAngle = Math.max(maximumAngle, node.descendantSpan.angle);
  });
  return maximumAngle;
}

function buildRadialComponent(
  component: RootedComponent,
  edgeByKey: Map<string, AllelicTreeEdgeV1>,
  profileMemberCounts: ReadonlyMap<string, number>,
): Record<string, { x: number; y: number }> {
  const minimumRadial = 24;
  let minimumArc = 18;
  const nodesById = new Map<string, RadialLayoutNode>();
  component.nodeIds.forEach(profileId => {
    const parentId = component.parentById.get(profileId);
    nodesById.set(profileId, {
      profileId,
      size: Math.max(1, profileMemberCounts.get(profileId) ?? 1),
      branchLength: parentId
        ? radialBranchLength(edgeByKey.get(radialEdgeKey(profileId, parentId)))
        : 0,
      descendantSpan: { radius: minimumRadial, angle: 0 },
      childSpan: { radius: minimumRadial, angle: 0 },
      descendantAngle: 0,
      spacing: minimumArc,
      heading: 0,
      x: 0,
      y: 0,
    });
  });

  for (let iteration = 0; iteration < 12; iteration++) {
    const maximumAngle = measureRadialSpans(component, nodesById, minimumRadial, minimumArc);
    if (maximumAngle <= Math.PI) break;
    minimumArc *= Math.PI / maximumAngle * 0.98;
  }
  nodesById.forEach(node => node.spacing = minimumArc);

  const root = nodesById.get(component.rootId)!;
  root.x = 0;
  root.y = 0;
  root.heading = 0;
  component.nodeIds.forEach(profileId => {
    const node = nodesById.get(profileId)!;
    const children = [...(component.childrenById.get(profileId) ?? [])];
    if (children.length > 2) {
      children.sort((leftId, rightId) => stableHash(leftId).localeCompare(stableHash(rightId)));
    }
    if (children.length === 0) return;

    let angleCursor = profileId === component.rootId ? 0 : -node.descendantAngle;
    const rootGap = profileId === component.rootId
      ? Math.max(0, (Math.PI - node.descendantAngle) / children.length)
      : 0;
    const parentRadius = minimumRadial * Math.sqrt(node.size);
    children.forEach(childId => {
      const child = nodesById.get(childId)!;
      const clearanceAngle = node.spacing / Math.max(1, child.childSpan.radius);
      const heading = node.heading + angleCursor + child.childSpan.angle + clearanceAngle;
      const radius = parentRadius + child.branchLength;
      child.heading = heading;
      child.x = node.x + Math.cos(heading) * radius;
      child.y = node.y + Math.sin(heading) * radius;
      angleCursor += 2 * (child.childSpan.angle + clearanceAngle + rootGap);
    });
  });

  return Object.fromEntries(Array.from(nodesById.values()).map(node => [node.profileId, { x: node.x, y: node.y }]));
}

function buildRadialLayout(
  components: RootedComponent[],
  edges: AllelicTreeEdgeV1[],
  profileMemberCounts: ReadonlyMap<string, number>,
): AllelicTreeLayoutV1 {
  const positions: Record<string, AllelicTreePositionV1> = {};
  const edgeByKey = new Map(edges.map(edge => [radialEdgeKey(edge.sourceProfileId, edge.targetProfileId), edge]));
  const componentLayouts = components.map(component => buildRadialComponent(component, edgeByKey, profileMemberCounts));
  const bounds = componentLayouts.map(layout => {
    const values = Object.values(layout);
    const xs = values.map(position => position.x);
    const ys = values.map(position => position.y);
    return {
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minY: Math.min(...ys),
      maxY: Math.max(...ys),
    };
  });
  const componentGap = 180;
  const totalArea = bounds.reduce((sum, bound) =>
    sum + Math.max(1, bound.maxX - bound.minX + componentGap)
      * Math.max(1, bound.maxY - bound.minY + componentGap), 0);
  // A small forest is easier to compare when its trees share the available
  // height. Stacking two or three radial components made each tree shrink to a
  // narrow strip after `Fit`, even though their internal geometry was sound.
  const targetRowWidth = components.length <= 3
    ? bounds.reduce((sum, bound) => sum + Math.max(1, bound.maxX - bound.minX) + componentGap, 0)
    : Math.sqrt(totalArea * 1.6);
  let cursorX = 0;
  let cursorY = 0;
  let rowHeight = 0;

  components.forEach((component, componentIndex) => {
    const layout = componentLayouts[componentIndex];
    const bound = bounds[componentIndex];
    const width = Math.max(1, bound.maxX - bound.minX);
    const height = Math.max(1, bound.maxY - bound.minY);
    if (cursorX > 0 && cursorX + width > targetRowWidth) {
      cursorX = 0;
      cursorY += rowHeight + componentGap;
      rowHeight = 0;
    }
    component.nodeIds.forEach(profileId => {
      positions[profileId] = {
        x: layout[profileId].x - bound.minX + cursorX,
        y: layout[profileId].y - bound.minY + cursorY,
        depth: component.depthById.get(profileId) ?? 0,
        component: componentIndex,
      };
    });
    cursorX += width + componentGap;
    rowHeight = Math.max(rowHeight, height);
  });

  return { kind: 'radial', positions, displayRoots: components.map(component => component.rootId) };
}

export function buildAllelicTreeLayouts(
  profileIds: string[],
  edges: AllelicTreeEdgeV1[],
  preferredRootIds: string[] = [],
  profileMemberCounts: ReadonlyMap<string, number> = new Map<string, number>(),
): Record<AllelicTreeLayoutKind, AllelicTreeLayoutV1> {
  const components = rootComponents(profileIds, edges, preferredRootIds);
  return {
    rectangular: buildRectangularLayout(components),
    radial: buildRadialLayout(components, edges, profileMemberCounts),
  };
}

export function buildAllelicTreeAnalysis(
  text: string,
  options: AllelicTreeBuildOptions,
  onStage?: (stage: AllelicTreeBuildStage, message: string) => void,
): AllelicTreeAnalysisV1 {
  const parsed = parseSamples(text, options);
  const distancePolicy = resolveDistancePolicy(options.distancePolicy);
  onStage?.('collapsing', 'Collapsing identical allele profiles');
  const collapsed = collapseProfiles(parsed.samples);
  onStage?.('distances', `Calculating distances across ${collapsed.profiles.length.toLocaleString()} profiles`);
  const pairs = buildPairCandidates(collapsed.profiles, parsed.locusColumns.length, distancePolicy);
  onStage?.('topology', 'Building the deterministic minimum spanning forest');
  const forest = buildMinimumSpanningForest(collapsed.profiles, pairs.candidates);
  const profileIds = collapsed.profiles.map(profile => profile.profileId);
  onStage?.('layout', 'Laying out rectangular and radial tree views');
  const layouts = buildAllelicTreeLayouts(
    profileIds,
    forest.edges,
    [],
    new Map(collapsed.profiles.map(profile => [profile.profileId, profile.memberSampleIds.length])),
  );
  const sampleIds = parsed.samples.map(sample => sample.sampleId).sort();
  const totalCellCount = parsed.samples.length * parsed.locusColumns.length;
  const warnings: string[] = [];
  if (forest.componentCount > 1) {
    warnings.push(`${forest.componentCount} disconnected components remain under the current overlap policy.`);
  }
  if (pairs.excludedPairCount > 0) {
    warnings.push(`${pairs.excludedPairCount} profile pairs were excluded because they did not meet the overlap requirement.`);
  }
  const analysisSignature = JSON.stringify({
    source: options.sourceFileName,
    sampleIds,
    loci: parsed.locusColumns,
    policy: distancePolicy,
    profiles: collapsed.profiles.map(profile => [profile.profileId, profile.memberSampleIds]),
  });

  return {
    version: 1,
    analysisId: `allelic-${stableHash(analysisSignature)}`,
    importConfiguration: {
      version: 1,
      sourceFileName: options.sourceFileName,
      sampleIdColumn: normalizeHeader(options.sampleIdColumn),
      locusColumns: parsed.locusColumns,
      missingTokens: parsed.missingTokens,
    },
    distancePolicy,
    sampleIds,
    locusIds: parsed.locusColumns,
    samples: parsed.samples,
    profiles: collapsed.profiles,
    sampleToProfileId: collapsed.sampleToProfileId,
    edges: forest.edges,
    componentCount: forest.componentCount,
    layouts,
    qc: {
      sampleCount: parsed.samples.length,
      locusCount: parsed.locusColumns.length,
      profileCount: collapsed.profiles.length,
      missingCellCount: parsed.missingCellCount,
      missingCellFraction: totalCellCount > 0 ? parsed.missingCellCount / totalCellCount : 0,
      comparablePairCount: pairs.candidates.length,
      excludedPairCount: pairs.excludedPairCount,
      noOverlapPairCount: pairs.noOverlapPairCount,
      componentCount: forest.componentCount,
      warnings,
    },
    provenance: {
      sourceFileName: options.sourceFileName,
      generatedAt: options.generatedAt ?? new Date().toISOString(),
      algorithmName: 'Allelic MST',
      algorithmVersion: '1.0.0',
      collapseRule: 'exact-alleles-and-missingness',
    },
  };
}

import Graph from 'graphology';
import Sigma from 'sigma';
import { extremityArrow, layerFill, layerPlain, pathLine, pathLoop } from 'sigma/rendering';
import type { EdgePrimitives } from 'sigma/primitives';
import {
  EMPTY_NETWORK_NODE_VISUAL_FEATURES,
  hasNetworkNodeVisualFeatures,
  type NetworkNodeVisualFeatures,
} from '@app/contactTraceCommonServices/network-node-features';
import {
  drawNetworkNodeFeatureGlyph,
  prepareNetworkFeatureCanvas,
} from './network-node-feature-overlay';
import type { NetworkRendererViewState } from './network-renderer-view-state';
import {
  buildSigmaNetworkFeatureAttributes,
  MICROBETRACE_SIGMA_NODE_PRIMITIVES,
  type SigmaNetworkFeatureAttributes,
} from './sigma-network-node-program';
import { sigmaPolygonBoundaryDistance, traceSigmaNodeOutline, type SigmaNodeShape } from './sigma-network-node-shapes';

export type SigmaEdgeDetailMode = 'overview' | 'detail' | 'all';
export type { SigmaNodeShape } from './sigma-network-node-shapes';

export interface SigmaEdgeClipEndpoint {
  x: number;
  y: number;
  radius: number;
  shape: SigmaNodeShape;
}

const sigmaNodeBoundaryDistance = (
  shape: SigmaNodeShape,
  radius: number,
  directionX: number,
  directionY: number,
): number => {
  const safeRadius = Math.max(0, Number(radius) || 0);
  if (safeRadius === 0) return 0;
  const absX = Math.abs(directionX);
  const absY = Math.abs(directionY);
  if (shape === 'square') return safeRadius / Math.max(absX, absY, Number.EPSILON);
  if (shape === 'diamond') return safeRadius / Math.max(absX + absY, Number.EPSILON);
  const polygonDistance = sigmaPolygonBoundaryDistance(shape, directionX, directionY);
  if (polygonDistance !== null) return safeRadius * polygonDistance;
  // Sigma's triangle is not radially symmetric. Its circumradius is the safe
  // clipping boundary for every approach angle and prevents an upper overlay
  // stroke from entering the glyph.
  return safeRadius;
};

/**
 * Clips a straight overlay edge to the visible source and target glyphs.
 * Sigma's primary WebGL edges are naturally below its nodes, but supplemental
 * Canvas strokes (such as MicrobeTrace's second, dashed origin color) need
 * their endpoints clipped explicitly because their layer is above WebGL.
 */
export function clipSigmaEdgeSegment(
  source: SigmaEdgeClipEndpoint,
  target: SigmaEdgeClipEndpoint,
  strokeWidth = 0,
): { source: SigmaViewportPoint; target: SigmaViewportPoint } | null {
  const deltaX = target.x - source.x;
  const deltaY = target.y - source.y;
  const length = Math.hypot(deltaX, deltaY);
  if (!Number.isFinite(length) || length <= Number.EPSILON) return null;
  const directionX = deltaX / length;
  const directionY = deltaY / length;
  // The path is clipped by its center line. Leave another half stroke width
  // beyond each glyph boundary so a thick dashed stroke cannot bleed back
  // over the node even with a butt line cap.
  const strokeClearance = Math.max(0, Number(strokeWidth) || 0) / 2;
  const sourceOffset = sigmaNodeBoundaryDistance(
    source.shape,
    source.radius,
    directionX,
    directionY,
  ) + strokeClearance;
  const targetOffset = sigmaNodeBoundaryDistance(
    target.shape,
    target.radius,
    -directionX,
    -directionY,
  ) + strokeClearance;
  if (sourceOffset + targetOffset >= length) return null;
  return {
    source: {
      x: source.x + directionX * sourceOffset,
      y: source.y + directionY * sourceOffset,
    },
    target: {
      x: target.x - directionX * targetOffset,
      y: target.y - directionY * targetOffset,
    },
  };
}

/**
 * Builds a compact right-angle route between two screen-space node centers.
 * The first and last segments stay horizontal so labels and dense tree rows
 * remain easy to scan, while the centered vertical segment avoids crowding
 * either endpoint.
 */
export function buildOrthogonalEdgePolyline(
  source: SigmaViewportPoint,
  target: SigmaViewportPoint,
  sourceRadius = 0,
  targetRadius = 0,
  strokeWidth = 0,
): SigmaViewportPoint[] | null {
  const deltaX = target.x - source.x;
  if (!Number.isFinite(deltaX) || Math.abs(deltaX) <= Number.EPSILON) return null;
  const directionX = Math.sign(deltaX);
  const strokeClearance = Math.max(0, Number(strokeWidth) || 0) / 2;
  const startX = source.x + directionX * (Math.max(0, sourceRadius) + strokeClearance);
  const endX = target.x - directionX * (Math.max(0, targetRadius) + strokeClearance);
  if ((endX - startX) * directionX <= 0) return null;
  const elbowX = (startX + endX) / 2;
  return [
    { x: startX, y: source.y },
    { x: elbowX, y: source.y },
    { x: elbowX, y: target.y },
    { x: endX, y: target.y },
  ];
}

export interface SigmaNodeIconVectorData {
  width: number;
  height: number;
  path: string;
  fillPath: string;
}

/**
 * Positions icon-font SVG paths on Sigma's screen-space canvas. The custom
 * paths use an upward-positive Y axis, so the canvas Y scale must be inverted
 * to match their SVG previews and Cytoscape rendering.
 */
export function applySigmaIconCanvasTransform(
  context: Pick<CanvasRenderingContext2D, 'translate' | 'scale'>,
  point: { x: number; y: number },
  iconScale: number,
  icon: Pick<SigmaNodeIconVectorData, 'width' | 'height'>,
): void {
  context.translate(point.x, point.y);
  context.scale(iconScale, -iconScale);
  context.translate(-icon.width / 2, -icon.height / 2);
}

const MICROBETRACE_SIGMA_EDGE_PRIMITIVES: EdgePrimitives = {
  paths: [pathLine(), pathLoop()],
  extremities: [extremityArrow({ lengthRatio: 2.5, widthRatio: 2.2, margin: 2 })],
  layers: [layerPlain()],
  defaultHead: 'none',
  defaultTail: 'none',
};

export interface SigmaPocNode {
  id: string;
  x: number;
  y: number;
  label: string;
  labelSize?: number;
  labelPosition?: 'left' | 'right' | 'above' | 'below' | 'over';
  shape?: SigmaNodeShape;
  shapeKey?: string;
  iconVectorData?: SigmaNodeIconVectorData | null;
  imageDataUri?: string | null;
  borderColor?: string;
  borderWidth?: number;
  color: string;
  opacity: number;
  size: number;
  selected: boolean;
  group?: string | null;
  groupColor?: string;
  groupOpacity?: number;
  features?: NetworkNodeVisualFeatures;
  raw: any;
}

export interface SigmaPocLink {
  id: string;
  source: string;
  target: string;
  color: string;
  opacity: number;
  size: number;
  distance?: number;
  label?: string;
  labelSize?: number;
  overlayDashColor?: string;
  overlayDashOpacity?: number;
  routing?: 'straight' | 'orthogonal';
  changeOverlayColor?: string;
  changeOverlayOpacity?: number;
  changeOverlayDashed?: boolean;
  head?: 'arrow' | 'none';
  tail?: 'arrow' | 'none';
  raw: any;
}

export interface SigmaPocGraphData {
  nodes: SigmaPocNode[];
  links: SigmaPocLink[];
  showGroupHulls: boolean;
  showGroupLabels?: boolean;
  nodeLabelDensity?: number;
  nodeLabelGridCellSize?: number;
  nodeLabelRenderedSizeThreshold?: number;
  hideNodeLabelsOnMove?: boolean;
  alwaysShowNodeLabels?: boolean;
  groupLabelSize?: number;
  groupLabelPosition?: 'left' | 'right' | 'above' | 'below' | 'over';
  edgeLabelSize?: number;
}

export interface SigmaPocRenderSummary {
  residentNodeCount: number;
  residentLinkCount: number;
  drawnLinkCount: number;
  groupHullCount: number;
  edgeDetailMode: SigmaEdgeDetailMode;
  edgeStride: number;
}

export interface NetworkThresholdSensitivityOverlayEdge {
  id: string;
  sourceId: string;
  targetId: string;
  kind: 'added' | 'removed';
  structural: boolean;
  preserveContext?: boolean;
}

export const THRESHOLD_SENSITIVITY_ADDED_COLOR = '#087f5b';
export const THRESHOLD_SENSITIVITY_REMOVED_COLOR = '#c92a2a';
export const THRESHOLD_SENSITIVITY_CHANGED_COLOR = '#b45309';

export interface NetworkThresholdSensitivityOverlay {
  baselineThreshold: number;
  previewThreshold: number;
  edges: NetworkThresholdSensitivityOverlayEdge[];
  changedNodeIds: string[];
  mergeNodeIds: string[];
  splitNodeIds: string[];
  truncated?: boolean;
}

export interface SigmaPocCallbacks {
  onNodeSelectionChange?: (
    selectedNodeIds: ReadonlySet<string>,
    changedNodeIds: ReadonlySet<string>,
  ) => void;
  onNodeHover?: (node: SigmaPocNode | null, event?: MouseEvent | TouchEvent) => void;
  onEdgeHover?: (link: SigmaPocLink | null, event?: MouseEvent | TouchEvent) => void;
  onEdgeClick?: (link: SigmaPocLink, event?: MouseEvent | TouchEvent) => void;
  onNodeContextMenu?: (node: SigmaPocNode, event: MouseEvent) => void;
  onNodePositionChange?: (nodeId: string, position: { x: number; y: number }) => void;
  onGroupToggle?: (groupIdOrLabel: string) => void;
  onViewStateChange?: (state: NetworkRendererViewState) => void;
  onSummaryChange?: (summary: SigmaPocRenderSummary) => void;
  onWebglContextLost?: () => void;
}

interface SigmaNodeAttributes extends Record<string, unknown>, SigmaNetworkFeatureAttributes {
  x: number;
  y: number;
  label: string;
  labelSize: number;
  labelPosition: 'left' | 'right' | 'above' | 'below' | 'over';
  shape: SigmaNodeShape;
  shapeKey: string;
  iconVectorData: SigmaNodeIconVectorData | null;
  imageDataUri: string | null;
  borderColor: string;
  borderWidth: number;
  color: string;
  opacity: number;
  size: number;
  selected: boolean;
  group: string | null;
  groupColor: string;
  groupOpacity: number;
  features: NetworkNodeVisualFeatures;
  raw: SigmaPocNode;
}

interface SigmaEdgeAttributes extends Record<string, unknown> {
  label: string;
  labelSize: number;
  head: 'arrow' | 'none';
  tail: 'arrow' | 'none';
  color: string;
  opacity: number;
  size: number;
  overlayDashColor: string | null;
  overlayDashOpacity: number;
  routing: 'straight' | 'orthogonal';
  changeOverlayColor: string | null;
  changeOverlayOpacity: number;
  changeOverlayDashed: boolean;
  sourceId: string;
  targetId: string;
  stableBucket: number;
  isBackbone: boolean;
  raw: SigmaPocLink;
}

interface SigmaGroupHull {
  label: string;
  color: string;
  opacity: number;
  nodeIds: string[];
  points: Array<{ x: number; y: number }>;
  center: { x: number; y: number };
}

interface SigmaHullDragState {
  nodeIds: string[];
  startPointer: { x: number; y: number };
  startPositions: Map<string, { x: number; y: number }>;
}

interface SigmaViewportPoint {
  x: number;
  y: number;
}

interface SigmaGraphBounds {
  x: [number, number];
  y: [number, number];
}

interface SigmaRankedEdge {
  id: string;
  sourceId: string;
  targetId: string;
  distance: number;
  isBackbone: boolean;
}

const GROUP_PALETTE = [
  '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#16a34a',
  '#0891b2', '#ca8a04', '#4f46e5', '#be123c', '#0f766e',
];

const normalizeEndpoint = (endpoint: any): string => String(
  endpoint && typeof endpoint === 'object'
    ? endpoint._id ?? endpoint.id ?? ''
    : endpoint ?? '',
);

const finiteDistance = (link: any): number => {
  const distance = Number(link?.distance);
  return Number.isFinite(distance) ? distance : Number.POSITIVE_INFINITY;
};

const stableHash = (value: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

/**
 * Picks a small, distance-ranked layout backbone without removing anything
 * from the analytical graph. The returned links are copies because d3-force
 * replaces source/target IDs with node objects while it runs.
 */
export function selectSigmaLayoutBackbone<T extends Record<string, any>>(
  links: T[],
  neighborsPerNode = 3,
): T[] {
  if (links.length <= 2500) return links.map(link => ({ ...link }));

  const ranked = [...links].sort((left, right) => {
    const distanceDelta = finiteDistance(left) - finiteDistance(right);
    if (distanceDelta !== 0) return distanceDelta;
    const leftKey = `${normalizeEndpoint(left.source)}\u0000${normalizeEndpoint(left.target)}\u0000${left.id ?? ''}`;
    const rightKey = `${normalizeEndpoint(right.source)}\u0000${normalizeEndpoint(right.target)}\u0000${right.id ?? ''}`;
    return stableHash(leftKey) - stableHash(rightKey) || leftKey.localeCompare(rightKey);
  });
  const degree = new Map<string, number>();
  const selected: T[] = [];
  const selectedKeys = new Set<string>();

  for (const link of ranked) {
    const source = normalizeEndpoint(link.source);
    const target = normalizeEndpoint(link.target);
    if (!source || !target || source === target) continue;

    const sourceDegree = degree.get(source) || 0;
    const targetDegree = degree.get(target) || 0;
    if (sourceDegree >= neighborsPerNode || targetDegree >= neighborsPerNode) continue;

    selected.push({ ...link, source, target });
    selectedKeys.add(String(link.id ?? `${source}\u0000${target}`));
    degree.set(source, sourceDegree + 1);
    degree.set(target, targetDegree + 1);
  }

  // A balanced greedy pass can strand a node in irregular graphs. Add only the
  // best missing ties needed for coverage, with a hard cap that prevents hubs.
  const hardDegreeCap = Math.max(2, neighborsPerNode * 2);
  for (const link of ranked) {
    const source = normalizeEndpoint(link.source);
    const target = normalizeEndpoint(link.target);
    const key = String(link.id ?? `${source}\u0000${target}`);
    if (selectedKeys.has(key)) continue;
    const sourceDegree = degree.get(source) || 0;
    const targetDegree = degree.get(target) || 0;
    if (sourceDegree > 0 && targetDegree > 0) continue;
    if (sourceDegree >= hardDegreeCap || targetDegree >= hardDegreeCap) continue;
    selected.push({ ...link, source, target });
    selectedKeys.add(key);
    degree.set(source, sourceDegree + 1);
    degree.set(target, targetDegree + 1);
  }

  return selected;
}

export interface SigmaOverviewLayoutResult {
  applied: boolean;
  cohortCount: number;
  method: 'group-by' | 'distance-cohorts' | 'unchanged';
}

export function shouldComputeSigmaInitialLayout(
  rendererInitialized: boolean,
  layoutUsedNoLinkGrid: boolean,
  linkCount: number,
  hasUnpositionedNodes: boolean,
): boolean {
  return !rendererInitialized
    || (layoutUsedNoLinkGrid && linkCount > 0)
    || hasUnpositionedNodes;
}

/**
 * Places dense networks into readable cohort islands. An explicit Group By
 * field wins when it yields meaningful groups; otherwise the layout derives
 * only its geometry from the strongest (lowest-distance) decile of links.
 * No derived cohort is written back to session data or used by analytics.
 */
export function assignSigmaOverviewPositions<TNode extends Record<string, any>, TLink extends Record<string, any>>(
  nodes: TNode[],
  links: TLink[],
  groupField?: string | null,
  linkLength = 50,
): SigmaOverviewLayoutResult {
  if (nodes.length < 40 || links.length < 2500) {
    return { applied: false, cohortCount: 0, method: 'unchanged' };
  }

  const nodeById = new Map(nodes.map(node => [String(node._id ?? node.id ?? ''), node]));
  let method: SigmaOverviewLayoutResult['method'] = 'unchanged';
  let buckets = new Map<string, TNode[]>();

  if (groupField && groupField !== 'None') {
    for (const node of nodes) {
      const rawGroup = Array.isArray(node[groupField]) ? node[groupField][0] : node[groupField];
      const group = rawGroup == null ? '' : String(rawGroup).trim();
      if (!group || group.toLowerCase() === 'null') continue;
      const values = buckets.get(group) || [];
      values.push(node);
      buckets.set(group, values);
    }
    const groupedCount = Array.from(buckets.values()).reduce((sum, values) => sum + values.length, 0);
    if (buckets.size >= 2 && buckets.size <= 80 && groupedCount >= nodes.length * 0.6) {
      method = 'group-by';
      const ungrouped = nodes.filter(node => {
        const rawGroup = Array.isArray(node[groupField]) ? node[groupField][0] : node[groupField];
        const group = rawGroup == null ? '' : String(rawGroup).trim();
        return !group || group.toLowerCase() === 'null';
      });
      if (ungrouped.length) buckets.set('__ungrouped__', ungrouped);
    } else {
      buckets = new Map();
    }
  }

  if (method === 'unchanged') {
    const finiteDistances = links
      .map(link => finiteDistance(link))
      .filter(Number.isFinite)
      .sort((left, right) => left - right);
    if (finiteDistances.length === 0) {
      return { applied: false, cohortCount: 0, method: 'unchanged' };
    }
    const strongTieDistance = finiteDistances[Math.floor((finiteDistances.length - 1) * 0.1)];
    const parent = new Map<string, string>();
    const find = (nodeId: string): string => {
      const current = parent.get(nodeId) || nodeId;
      if (current === nodeId) return current;
      const root = find(current);
      parent.set(nodeId, root);
      return root;
    };
    const union = (left: string, right: string) => {
      const leftRoot = find(left);
      const rightRoot = find(right);
      if (leftRoot !== rightRoot) parent.set(rightRoot, leftRoot);
    };
    nodeById.forEach((_node, nodeId) => parent.set(nodeId, nodeId));
    for (const link of links) {
      if (finiteDistance(link) > strongTieDistance) continue;
      const source = normalizeEndpoint(link.source);
      const target = normalizeEndpoint(link.target);
      if (nodeById.has(source) && nodeById.has(target)) union(source, target);
    }

    const components = new Map<string, TNode[]>();
    nodeById.forEach((node, nodeId) => {
      const root = find(nodeId);
      const values = components.get(root) || [];
      values.push(node);
      components.set(root, values);
    });
    const minimumCohortSize = Math.max(3, Math.ceil(nodes.length * 0.01));
    const unclustered: TNode[] = [];
    components.forEach((values, key) => {
      if (values.length >= minimumCohortSize) buckets.set(key, values);
      else unclustered.push(...values);
    });
    if (unclustered.length) buckets.set('__other_samples__', unclustered);
    if (buckets.size < 2 || buckets.size > 80) {
      return { applied: false, cohortCount: buckets.size, method: 'unchanged' };
    }
    method = 'distance-cohorts';
  }

  const linkLengthScale = Math.max(0.4, Math.min(3.4, Number(linkLength) / 50 || 1));
  const spacing = Math.max(12, Math.min(22, 360 / Math.sqrt(nodes.length))) * linkLengthScale;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const layouts = Array.from(buckets.entries())
    .map(([key, values]) => {
      const radius = Math.max(spacing * 3, spacing * Math.sqrt(values.length) * 0.72);
      const keyHash = stableHash(key);
      return {
        key,
        values: [...values].sort((left, right) =>
          String(left._id ?? left.id).localeCompare(String(right._id ?? right.id))),
        radius,
        rotation: (keyHash % 6283) / 1000,
        stretchX: 0.82 + ((keyHash >>> 8) % 31) / 100,
        stretchY: 0.82 + ((keyHash >>> 16) % 31) / 100,
      };
    })
    .sort((left, right) => right.values.length - left.values.length || left.key.localeCompare(right.key));
  const placedCohorts: Array<{ x: number; y: number; radius: number }> = [];
  const searchStep = spacing * 2.2;

  for (let layoutIndex = 0; layoutIndex < layouts.length; layoutIndex++) {
    const layout = layouts[layoutIndex];
    let centerX = 0;
    let centerY = 0;
    if (layoutIndex > 0) {
      const phase = layout.rotation + layoutIndex * 0.73;
      for (let attempt = 1; attempt <= 10000; attempt++) {
        const orbit = searchStep * Math.sqrt(attempt);
        const angle = phase + attempt * goldenAngle;
        const candidateX = Math.cos(angle) * orbit * 1.08;
        const candidateY = Math.sin(angle) * orbit * 0.9;
        const overlaps = placedCohorts.some(placed =>
          Math.hypot(candidateX - placed.x, candidateY - placed.y) <
            layout.radius + placed.radius + spacing * 2.2,
        );
        if (!overlaps) {
          centerX = candidateX;
          centerY = candidateY;
          break;
        }
      }
    }
    placedCohorts.push({ x: centerX, y: centerY, radius: layout.radius });

    layout.values.forEach((node, index) => {
      const positionedNode = node as Record<string, any>;
      const nodeHash = stableHash(String(node._id ?? node.id));
      const hashNoise = (nodeHash % 1000) / 1000;
      const angle = layout.rotation + index * goldenAngle + (hashNoise - 0.5) * 0.34;
      const normalizedRadius = Math.sqrt((index + 0.65) / Math.max(1, layout.values.length));
      const ripple = 0.86 + hashNoise * 0.27 + Math.sin(angle * 3 + layout.rotation) * 0.06;
      const radialDistance = layout.radius * normalizedRadius * ripple;
      const organicWarp = Math.sin(angle * 2.3 + hashNoise * Math.PI) * spacing * 0.22;
      positionedNode.x = centerX +
        Math.cos(angle) * radialDistance * layout.stretchX +
        Math.sin(angle * 1.7) * organicWarp;
      positionedNode.y = centerY +
        Math.sin(angle) * radialDistance * layout.stretchY +
        Math.cos(angle * 1.4) * organicWarp;
      positionedNode.vx = 0;
      positionedNode.vy = 0;
      positionedNode._sigmaLayoutAnchorX = centerX;
      positionedNode._sigmaLayoutAnchorY = centerY;
      positionedNode._sigmaLayoutGroup = method === 'group-by'
        ? (layout.key === '__ungrouped__' ? 'Ungrouped' : layout.key)
        : (layout.key === '__other_samples__' ? 'Other samples' : `Distance cohort ${layoutIndex + 1}`);
    });
  }

  const offsetX = nodes.reduce((sum, node) => sum + Number(node.x), 0) / nodes.length;
  const offsetY = nodes.reduce((sum, node) => sum + Number(node.y), 0) / nodes.length;
  nodes.forEach(node => {
    const positionedNode = node as Record<string, any>;
    positionedNode.x -= offsetX;
    positionedNode.y -= offsetY;
    positionedNode._sigmaLayoutAnchorX -= offsetX;
    positionedNode._sigmaLayoutAnchorY -= offsetY;
  });
  return { applied: true, cohortCount: layouts.length, method };
}

function markBackboneEdges(links: SigmaPocLink[], neighborsPerNode = 1): Set<string> {
  const ranked = [...links].sort((left, right) => {
    const distanceDelta = finiteDistance(left) - finiteDistance(right);
    return distanceDelta || stableHash(left.id) - stableHash(right.id) || left.id.localeCompare(right.id);
  });
  const degree = new Map<string, number>();
  const selected = new Set<string>();

  for (const link of ranked) {
    if (link.source === link.target) continue;
    const sourceDegree = degree.get(link.source) || 0;
    const targetDegree = degree.get(link.target) || 0;
    if (sourceDegree >= neighborsPerNode || targetDegree >= neighborsPerNode) continue;
    selected.add(link.id);
    degree.set(link.source, sourceDegree + 1);
    degree.set(link.target, targetDegree + 1);
  }
  return selected;
}

function convexHull(points: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  if (points.length <= 2) return points;
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (origin: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) =>
    (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
  const lower: Array<{ x: number; y: number }> = [];
  const upper: Array<{ x: number; y: number }> = [];

  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) {
      lower.pop();
    }
    lower.push(point);
  }
  for (let index = sorted.length - 1; index >= 0; index--) {
    const point = sorted[index];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) {
      upper.pop();
    }
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function pointInPolygon(
  point: SigmaViewportPoint,
  polygon: SigmaViewportPoint[],
): boolean {
  let inside = false;
  for (let current = 0, previous = polygon.length - 1; current < polygon.length; previous = current++) {
    const a = polygon[current];
    const b = polygon[previous];
    const crossesRay = (a.y > point.y) !== (b.y > point.y) &&
      point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x;
    if (crossesRay) inside = !inside;
  }
  return inside;
}

function polygonArea(points: SigmaViewportPoint[]): number {
  let twiceArea = 0;
  for (let index = 0; index < points.length; index++) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    twiceArea += current.x * next.y - next.x * current.y;
  }
  return Math.abs(twiceArea) / 2;
}

export class SigmaNetworkRendererAdapter {
  /** Complete client-side graph used by statistics and interactions. */
  private graph: Graph<SigmaNodeAttributes, SigmaEdgeAttributes> = new Graph({
    multi: true,
    type: 'mixed',
    allowSelfLoops: true,
  });
  /** Sigma-facing projection containing every node and only the edges currently drawn. */
  private displayGraph: Graph<SigmaNodeAttributes, SigmaEdgeAttributes> = new Graph({
    multi: true,
    type: 'mixed',
    allowSelfLoops: true,
  });
  private renderer: Sigma<SigmaNodeAttributes, SigmaEdgeAttributes> | null = null;
  private groupLayer: HTMLCanvasElement | null = null;
  private edgeOverlayLayer: HTMLCanvasElement | null = null;
  private thresholdSensitivityLayer: HTMLCanvasElement | null = null;
  private edgeLabelLayer: HTMLCanvasElement | null = null;
  private featureLayer: HTMLCanvasElement | null = null;
  private selectionLayer: HTMLCanvasElement | null = null;
  private groupHulls: SigmaGroupHull[] = [];
  private selectedNodeIds = new Set<string>();
  private hoveredNodeId: string | null = null;
  private keyboardFocusedNodeId: string | null = null;
  private hoveredNeighborhood = new Set<string>();
  private edgeDetailMode: SigmaEdgeDetailMode = 'overview';
  private baseEdgeStride = 1;
  private effectiveEdgeStride = 1;
  private showGroupHulls = false;
  private showGroupLabels = true;
  private nodeLabelDensity = 0.55;
  private nodeLabelGridCellSize = 140;
  private nodeLabelRenderedSizeThreshold = 6;
  private hideNodeLabelsOnMove = true;
  private alwaysShowNodeLabels = false;
  private groupLabelSize = 12;
  private groupLabelPosition: 'left' | 'right' | 'above' | 'below' | 'over' = 'above';
  private rankedEdges: SigmaRankedEdge[] = [];
  private incidentEdgeIdsByNode = new Map<string, string[]>();
  private projectionTimer: ReturnType<typeof setTimeout> | null = null;
  private hullRefreshFrame: number | null = null;
  private selectionStart: SigmaViewportPoint | null = null;
  private selectionEnd: SigmaViewportPoint | null = null;
  private selectionPointerId: number | null = null;
  private selectionMouseLayer: HTMLElement | null = null;
  private nodeDragStartPointer: { x: number; y: number } | null = null;
  private nodeDragStartPositions = new Map<string, { x: number; y: number }>();
  private hullDragState: SigmaHullDragState | null = null;
  private suppressStageClick = false;
  private suppressStageClickTimer: ReturnType<typeof setTimeout> | null = null;
  private webglLayers: HTMLCanvasElement[] = [];
  private customWebglNodeFeaturesActive = false;
  private nodeDraggingEnabled = true;
  private renderEdgeLabels = false;
  private edgeLabelSize = 12;
  private highlightNeighbors = false;
  private hoveredEdgeId: string | null = null;
  private selectedEdgeId: string | null = null;
  private iconPathCache = new Map<string, Path2D>();
  private nodeImageCache = new Map<string, HTMLImageElement>();
  private thresholdSensitivityOverlay: NetworkThresholdSensitivityOverlay | null = null;
  private thresholdSensitivityRemovedEdgeIds = new Set<string>();

  private readonly handleWebglContextLost = (event: Event): void => {
    event.preventDefault();
    this.callbacks.onWebglContextLost?.();
  };

  private readonly handleSelectionPointerDown = (event: PointerEvent): void => {
    if (!event.shiftKey || event.button !== 0 || !this.renderer) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.selectionPointerId = event.pointerId;
    this.selectionStart = this.viewportPointFromPointer(event);
    this.selectionEnd = this.selectionStart;
    try {
      this.selectionMouseLayer?.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic test events and older browsers may not register an active
      // pointer for setPointerCapture. Document-level listeners still complete
      // the gesture in that case.
    }
    document.addEventListener('pointermove', this.handleSelectionPointerMove, true);
    document.addEventListener('pointerup', this.handleSelectionPointerUp, true);
    document.addEventListener('pointercancel', this.handleSelectionPointerUp, true);
    this.drawSelectionBox();
  };

  private readonly handleSelectionPointerMove = (event: PointerEvent): void => {
    if (this.selectionPointerId !== event.pointerId || !this.selectionStart) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.selectionEnd = this.viewportPointFromPointer(event);
    this.drawSelectionBox();
  };

  private readonly handleSelectionPointerUp = (event: PointerEvent): void => {
    if (this.selectionPointerId !== event.pointerId || !this.selectionStart) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.selectionEnd = this.viewportPointFromPointer(event);
    try {
      this.selectionMouseLayer?.releasePointerCapture?.(event.pointerId);
    } catch {
      // The document listeners are sufficient if capture was not established.
    }
    document.removeEventListener('pointermove', this.handleSelectionPointerMove, true);
    document.removeEventListener('pointerup', this.handleSelectionPointerUp, true);
    document.removeEventListener('pointercancel', this.handleSelectionPointerUp, true);
    this.finishBoxSelection();
  };

  constructor(
    private container: HTMLElement,
    private selectedColor: string,
    private callbacks: SigmaPocCallbacks = {},
  ) {}

  render(data: SigmaPocGraphData, preserveCamera = false): void {
    const priorCamera = preserveCamera ? this.renderer?.getCamera().getState() : null;
    const graph = new Graph<SigmaNodeAttributes, SigmaEdgeAttributes>({
      multi: true,
      type: 'mixed',
      allowSelfLoops: true,
    });
    const backboneEdges = markBackboneEdges(data.links);
    this.selectedNodeIds.clear();

    for (const node of data.nodes) {
      if (node.selected) this.selectedNodeIds.add(node.id);
      const features = node.features || EMPTY_NETWORK_NODE_VISUAL_FEATURES;
      const featureAttributes = buildSigmaNetworkFeatureAttributes(features);
      if (node.imageDataUri) {
        // Mixed/custom glyphs and collapsed aggregates are drawn from the
        // renderer-neutral SVG on the feature canvas. Do not draw the legacy
        // WebGL donut underneath that image.
        featureAttributes.mtDonutCount = 0;
        featureAttributes.mtFeatureScale = 1;
      }
      graph.addNode(node.id, {
        x: Number.isFinite(node.x) ? node.x : 0,
        y: Number.isFinite(node.y) ? node.y : 0,
        label: node.label ?? node.id,
        labelSize: Math.max(6, Number(node.labelSize) || 12),
        labelPosition: node.labelPosition || 'right',
        shape: node.shape || 'circle',
        shapeKey: node.shapeKey || node.shape || 'ellipse',
        iconVectorData: node.iconVectorData || null,
        imageDataUri: node.imageDataUri || null,
        borderColor: node.borderColor || '#000000',
        borderWidth: Math.max(0, Number(node.borderWidth) || 0),
        color: node.color || '#2563eb',
        opacity: Number.isFinite(node.opacity) ? node.opacity : 1,
        size: Math.max(2, Number(node.size) || 6),
        selected: node.selected,
        group: node.group || null,
        groupColor: node.groupColor || GROUP_PALETTE[stableHash(node.group || node.id) % GROUP_PALETTE.length],
        groupOpacity: Number.isFinite(Number(node.groupOpacity)) ? Number(node.groupOpacity) : 1,
        features,
        ...featureAttributes,
        raw: node,
      });
    }

    const activeImageDataUris = new Set(
      data.nodes.map(node => node.imageDataUri).filter((value): value is string => Boolean(value)),
    );
    this.nodeImageCache.forEach((image, dataUri) => {
      if (activeImageDataUris.has(dataUri)) return;
      image.onload = null;
      image.onerror = null;
      this.nodeImageCache.delete(dataUri);
    });

    for (const link of data.links) {
      if (!graph.hasNode(link.source) || !graph.hasNode(link.target)) continue;
      let edgeId = link.id;
      let duplicate = 1;
      while (graph.hasEdge(edgeId)) edgeId = `${link.id}--${duplicate++}`;
      graph.addEdgeWithKey(edgeId, link.source, link.target, {
        label: link.label || '',
        labelSize: Math.max(6, Number(link.labelSize) || 12),
        head: link.head || 'none',
        tail: link.tail || 'none',
        color: link.color || '#94a3b8',
        opacity: Number.isFinite(link.opacity) ? link.opacity : 0.35,
        size: Math.max(0.25, Number(link.size) || 0.75),
        overlayDashColor: link.overlayDashColor || null,
        overlayDashOpacity: Number.isFinite(Number(link.overlayDashOpacity))
          ? Math.max(0, Math.min(1, Number(link.overlayDashOpacity)))
          : 1,
        routing: link.routing === 'orthogonal' ? 'orthogonal' : 'straight',
        changeOverlayColor: link.changeOverlayColor || null,
        changeOverlayOpacity: Number.isFinite(Number(link.changeOverlayOpacity))
          ? Math.max(0, Math.min(1, Number(link.changeOverlayOpacity)))
          : 0.82,
        changeOverlayDashed: link.changeOverlayDashed === true,
        sourceId: link.source,
        targetId: link.target,
        stableBucket: stableHash(edgeId),
        isBackbone: backboneEdges.has(link.id),
        raw: link,
      });
    }

    this.graph = graph;
    this.renderEdgeLabels = data.links.some(link => Boolean(link.label));
    if (this.keyboardFocusedNodeId && !this.graph.hasNode(this.keyboardFocusedNodeId)) {
      this.keyboardFocusedNodeId = null;
    }
    this.rebuildActiveNeighborhood();
    this.showGroupHulls = data.showGroupHulls;
    this.showGroupLabels = data.showGroupLabels !== false;
    this.nodeLabelDensity = Math.max(0, Number(data.nodeLabelDensity ?? 0.55));
    this.nodeLabelGridCellSize = Math.max(20, Number(data.nodeLabelGridCellSize ?? 140));
    this.nodeLabelRenderedSizeThreshold = Math.max(0, Number(data.nodeLabelRenderedSizeThreshold ?? 6));
    this.hideNodeLabelsOnMove = data.hideNodeLabelsOnMove !== false;
    this.alwaysShowNodeLabels = data.alwaysShowNodeLabels === true;
    this.groupLabelSize = Math.max(6, Number(data.groupLabelSize) || 12);
    this.groupLabelPosition = data.groupLabelPosition || 'above';
    this.edgeLabelSize = Math.max(6, Number(data.edgeLabelSize) || 12);
    this.baseEdgeStride = this.resolveBaseEdgeStride(graph.size);
    this.updateEffectiveEdgeStride(this.renderer?.getCamera().getState().ratio || 1);
    this.rebuildEdgeIndexes();
    this.displayGraph = this.createDisplayGraph();
    this.rebuildGroupHulls();
    const stableGraphBounds = this.resolveGraphBounds();

    const existingRenderer = Boolean(this.renderer);
    if (!this.renderer) {
      this.createRenderer();
    }
    if (existingRenderer) {
      this.renderer.setGraph(this.displayGraph);
      this.renderer.setSetting('renderEdgeLabels', false);
      this.renderer.setSetting('labelDensity', this.nodeLabelDensity);
      this.renderer.setSetting('labelGridCellSize', this.nodeLabelGridCellSize);
      this.renderer.setSetting('labelRenderedSizeThreshold', this.nodeLabelRenderedSizeThreshold);
      this.renderer.setSetting('hideLabelsOnMove', this.hideNodeLabelsOnMove);
    }

    this.renderer.setCustomBBox(stableGraphBounds);

    if (priorCamera) this.renderer.getCamera().setState(priorCamera);
    else void this.renderer.getCamera().reset({ duration: 0 });
    this.renderer.refresh();
    this.drawGroupHulls();
    this.drawEdgeOverlays();
    this.drawThresholdSensitivityOverlay();
    this.drawNodeFeatures();
    this.drawEdgeLabels();
    this.emitSummary();
  }

  setSelectedColor(color: string): void {
    const selectedColor = color || '#ff2d55';
    if (this.selectedColor === selectedColor) return;
    this.selectedColor = selectedColor;
    this.renderer?.refresh();
  }

  setSelectedEdge(edgeId: string | null): void {
    this.selectedEdgeId = edgeId;
    this.rebuildDisplayGraph();
  }

  setEdgeDetailMode(mode: SigmaEdgeDetailMode): void {
    if (this.edgeDetailMode === mode) return;
    this.edgeDetailMode = mode;
    this.updateEffectiveEdgeStride(this.renderer?.getCamera().getState().ratio || 1);
    this.rebuildDisplayGraph();
    this.emitSummary();
  }

  async fit(): Promise<void> {
    if (!this.renderer) return;
    this.renderer.resize();
    await this.renderer.getCamera().reset({ duration: 250 });
  }

  resize(): void {
    if (!this.renderer) return;

    this.renderer.resize();
    // Sigma clears its WebGL drawing buffer while resizing. Golden Layout can
    // finish a dock removal without another camera or graph event, leaving the
    // WebGL stage blank while Canvas overlays remain visible. Repaint in the
    // same task so the node and primary-edge layers survive that resize.
    this.renderer.refresh({
      partialGraph: { nodes: [], edges: [] },
      skipIndexation: true,
      schedule: false,
    });
    this.drawGroupHulls();
    this.drawEdgeOverlays();
    this.drawThresholdSensitivityOverlay();
    this.drawNodeFeatures();
    this.drawEdgeLabels();
    this.drawSelectionBox();
    this.scheduleProjectionRefresh();
  }

  setNodeDraggingEnabled(enabled: boolean): void {
    if (this.nodeDraggingEnabled === enabled) return;
    this.nodeDraggingEnabled = enabled;
    this.renderer?.setSetting('enableNodeDrag', enabled);
  }

  setNeighborHighlighting(enabled: boolean): void {
    if (this.highlightNeighbors === Boolean(enabled)) return;
    const changed = this.highlightNeighbors !== Boolean(enabled);
    this.highlightNeighbors = Boolean(enabled);
    this.rebuildActiveNeighborhood();
    if (changed && this.renderer && this.rebuildDisplayGraph()) return;
    this.renderer?.refresh();
  }

  setThresholdSensitivityOverlay(overlay: NetworkThresholdSensitivityOverlay | null): void {
    this.thresholdSensitivityOverlay = overlay;
    this.thresholdSensitivityRemovedEdgeIds = new Set(
      overlay?.edges
        .filter(edge => edge.kind === 'removed' && !edge.preserveContext)
        .map(edge => edge.id) || [],
    );
    this.renderer?.refresh();
    this.drawThresholdSensitivityOverlay();
  }

  getGraph(): Graph<SigmaNodeAttributes, SigmaEdgeAttributes> {
    return this.graph;
  }

  getRenderer(): Sigma<SigmaNodeAttributes, SigmaEdgeAttributes> | null {
    return this.renderer;
  }

  refreshForExport(): void {
    // WebGL uses preserveDrawingBuffer=false for normal rendering efficiency.
    // Repaint synchronously so the drawing buffer is populated in the same
    // task that copies Sigma's canvases into the export composite.
    this.renderer?.refresh({
      partialGraph: { nodes: [], edges: [] },
      skipIndexation: true,
      schedule: false,
    });
  }

  usesCustomWebglNodeFeatures(): boolean {
    return this.customWebglNodeFeaturesActive;
  }

  getDisplayGraph(): Graph<SigmaNodeAttributes, SigmaEdgeAttributes> {
    return this.displayGraph;
  }

  getSummary(): SigmaPocRenderSummary {
    return {
      residentNodeCount: this.graph.order,
      residentLinkCount: this.graph.size,
      drawnLinkCount: this.displayGraph.size,
      groupHullCount: this.groupHulls.length,
      edgeDetailMode: this.edgeDetailMode,
      edgeStride: this.effectiveEdgeStride,
    };
  }

  getSelectedNodeIds(): string[] {
    return Array.from(this.selectedNodeIds);
  }

  getNodeIds(): string[] {
    return this.graph.nodes();
  }

  getKeyboardFocusedNodeId(): string | null {
    return this.keyboardFocusedNodeId;
  }

  setKeyboardFocusedNode(nodeId: string | null): void {
    const normalizedId = nodeId === null ? null : String(nodeId);
    const nextNodeId = normalizedId && this.graph.hasNode(normalizedId) ? normalizedId : null;
    if (nextNodeId === this.keyboardFocusedNodeId) return;
    this.keyboardFocusedNodeId = nextNodeId;
    this.rebuildActiveNeighborhood();
    this.rebuildDisplayGraph(true);
    this.drawNodeFeatures();
  }

  getViewState(): NetworkRendererViewState | null {
    if (!this.renderer) return null;
    const dimensions = this.renderer.getDimensions();
    const center = this.renderer.viewportToGraph({
      x: dimensions.width / 2,
      y: dimensions.height / 2,
    });
    const graphToViewportRatio = this.renderer.getGraphToViewportRatio();
    if (!Number.isFinite(graphToViewportRatio) || graphToViewportRatio <= 0) return null;
    return {
      centerX: center.x,
      centerY: center.y,
      graphUnitsPerPixel: 1 / graphToViewportRatio,
      edgeDetailMode: this.edgeDetailMode,
    };
  }

  setViewState(state: NetworkRendererViewState): void {
    if (!this.renderer || state.graphUnitsPerPixel <= 0) return;
    const camera = this.renderer.getCamera();
    const current = camera.getState();
    const currentGraphToViewportRatio = this.renderer.getGraphToViewportRatio();
    if (!Number.isFinite(currentGraphToViewportRatio) || currentGraphToViewportRatio <= 0) return;
    const currentGraphUnitsPerPixel = 1 / currentGraphToViewportRatio;
    const framedCenter = this.renderer.graphToFramedGraph({ x: state.centerX, y: state.centerY });
    // Camera updates synchronously emit a view-state callback. Apply the edge
    // detail mode first so that callback cannot persist a mixed old/new state.
    this.setEdgeDetailMode(state.edgeDetailMode);
    camera.setState({
      ...current,
      x: framedCenter.x,
      y: framedCenter.y,
      ratio: current.ratio * state.graphUnitsPerPixel / currentGraphUnitsPerPixel,
    });
  }

  hasActiveWebglContext(): boolean {
    // Constructing Sigma successfully means its WebGL programs and canvases are
    // live. Do not probe every canvas with getContext(): Sigma also owns 2D
    // interaction layers, and asking one of those for WebGL can permanently
    // claim the canvas and break pointer-based selection.
    return Boolean(this.renderer && this.webglLayers.length > 0);
  }

  recoverWebglContext(): boolean {
    if (!this.renderer) return false;
    const priorCamera = this.renderer.getCamera().getState();
    this.container.removeEventListener('pointerdown', this.handleSelectionPointerDown, true);
    this.detachWebglFailureMonitor();
    this.renderer.kill();
    this.renderer = null;
    this.groupLayer = null;
    this.edgeOverlayLayer = null;
    this.thresholdSensitivityLayer = null;
    this.edgeLabelLayer = null;
    this.featureLayer = null;
    this.selectionLayer = null;
    this.selectionMouseLayer = null;

    try {
      this.createRenderer();
      this.renderer.setCustomBBox(this.resolveGraphBounds());
      this.renderer.getCamera().setState(priorCamera);
      this.renderer.refresh();
      this.drawGroupHulls();
      this.drawEdgeOverlays();
      this.drawThresholdSensitivityOverlay();
      this.drawNodeFeatures();
      this.drawEdgeLabels();
      return this.hasActiveWebglContext();
    } catch (error) {
      console.error('Unable to recreate the Sigma WebGL renderer.', error);
      return false;
    }
  }

  selectNodes(nodeIds: Iterable<string>): void {
    const nextSelection = new Set<string>();
    for (const nodeId of nodeIds) {
      const normalizedId = String(nodeId);
      if (this.graph.hasNode(normalizedId)) nextSelection.add(normalizedId);
    }
    if (
      nextSelection.size === this.selectedNodeIds.size
      && Array.from(nextSelection).every(nodeId => this.selectedNodeIds.has(nodeId))
    ) return;

    const previousSelection = new Set(this.selectedNodeIds);
    this.selectedNodeIds = nextSelection;
    this.syncSelectionAttributes(previousSelection);
  }

  destroy(): void {
    if (this.projectionTimer) clearTimeout(this.projectionTimer);
    this.projectionTimer = null;
    if (this.hullRefreshFrame !== null) cancelAnimationFrame(this.hullRefreshFrame);
    this.hullRefreshFrame = null;
    this.container.removeEventListener('pointerdown', this.handleSelectionPointerDown, true);
    this.detachWebglFailureMonitor();
    document.removeEventListener('pointermove', this.handleSelectionPointerMove, true);
    document.removeEventListener('pointerup', this.handleSelectionPointerUp, true);
    document.removeEventListener('pointercancel', this.handleSelectionPointerUp, true);
    this.renderer?.kill();
    this.renderer = null;
    this.groupLayer = null;
    this.edgeOverlayLayer = null;
    this.thresholdSensitivityLayer = null;
    this.edgeLabelLayer = null;
    this.featureLayer = null;
    this.selectionLayer = null;
    this.selectionMouseLayer = null;
    this.selectionStart = null;
    this.selectionEnd = null;
    this.selectionPointerId = null;
    this.nodeDragStartPointer = null;
    this.keyboardFocusedNodeId = null;
    this.nodeDragStartPositions.clear();
    this.hullDragState = null;
    if (this.suppressStageClickTimer) clearTimeout(this.suppressStageClickTimer);
    this.suppressStageClickTimer = null;
    this.suppressStageClick = false;
    this.groupHulls = [];
    this.selectedNodeIds.clear();
    this.hoveredNodeId = null;
    this.hoveredNeighborhood.clear();
    this.rankedEdges = [];
    this.incidentEdgeIdsByNode.clear();
    this.iconPathCache.clear();
    this.nodeImageCache.forEach(image => {
      image.onload = null;
      image.onerror = null;
    });
    this.nodeImageCache.clear();
    this.webglLayers = [];
    this.customWebglNodeFeaturesActive = false;
    this.graph.clear();
    this.displayGraph.clear();
    this.callbacks = {};
    this.container.replaceChildren();
    // A retired adapter can remain reachable briefly from browser tooling or
    // lifecycle assertions. Do not let that reference retain the former view's
    // DOM tree after Sigma has been destroyed.
    this.container = document.createElement('div');
  }

  private createRenderer(): void {
    const rendererOptions = {
      settings: {
        // Docked views can receive shared selection updates while their tab is hidden.
        allowInvalidContainer: true,
        autoRescaleContent: 'nodes' as const,
        enableNodeDrag: this.nodeDraggingEnabled,
        // Sigma v4's drag manager retains the graph supplied at construction.
        // Graph refreshes can introduce collapsed IDs absent from that graph.
        // Keep Sigma's pointer session, but let the adapter handle node state
        // and positions using the current graph and the event's primary node.
        getDraggedNodes: () => [],
        dragPositionToAttributes: () => ({}),
        enableEdgeEvents: true,
        hideEdgesOnMove: false,
        hideLabelsOnMove: this.hideNodeLabelsOnMove,
        zoomToSizeRatioFunction: (ratio: number) => ratio,
        labelDensity: this.nodeLabelDensity,
        labelGridCellSize: this.nodeLabelGridCellSize,
        labelRenderedSizeThreshold: this.nodeLabelRenderedSizeThreshold,
        // Sigma 4 beta currently hard-codes edge-label size. MicrobeTrace uses
        // a dedicated overlay so the existing label-size control remains exact.
        renderEdgeLabels: false,
        minEdgeThickness: 0.35,
        nodePickingPadding: 6,
        stagePadding: 48,
      },
      nodeReducer: (_key, displayData, attributes, state) => {
        const focused = this.keyboardFocusedNodeId === String(attributes.raw.id);
        const inActiveNeighborhood = this.isInActiveNeighborhood(String(attributes.raw.id));
        const selected = this.selectedNodeIds.has(String(attributes.raw.id));
        const borderWidth = Math.max(0, Number(attributes.borderWidth) || 0);
        const canvasGlyph = Boolean(attributes.iconVectorData || attributes.imageDataUri);
        const fillOpacity = inActiveNeighborhood ? Number(attributes.opacity) : 0.12;
        const nativeOutline = this.customWebglNodeFeaturesActive && !canvasGlyph;
        return {
          ...displayData,
          color: attributes.iconVectorData || attributes.imageDataUri
            ? 'rgba(0,0,0,0)'
            : String(attributes.color),
          // The feature shader applies opacity only to the fill, keeping the
          // border opaque and the same thickness throughout neighbor emphasis.
          opacity: nativeOutline ? 1 : fillOpacity,
          mtFillOpacity: fillOpacity,
          mtBorderWidth: nativeOutline ? borderWidth : 0,
          mtBorderColor: selected ? this.selectedColor : '#000000',
          size: Number(attributes.size) * Number(attributes.mtFeatureScale || 1) *
            (selected || state.isHovered || focused ? 1.35 : 1),
          shape: attributes.shape,
          label: inActiveNeighborhood ? String(attributes.label) : null,
          labelSize: attributes.labelSize,
          labelPosition: attributes.labelPosition,
          // Some purpose-built views keep every label visible. In that mode,
          // do not promote only the hovered label: changing collision priority
          // on every pointer transition makes neighboring labels flicker.
          labelVisibility: this.alwaysShowNodeLabels || selected || state.isHovered || focused
            ? 'visible'
            : 'auto',
          backdropVisibility: 'hidden',
          backdropArea: 'node',
          backdropColor: 'rgba(0,0,0,0)',
          // Outlines belong to the node shader or glyph canvas. Disable the
          // generic backdrop, including its default shadow and border.
          backdropShadowColor: 'rgba(0,0,0,0)',
          backdropShadowBlur: 0,
          backdropPadding: 0,
          backdropBorderColor: selected ? this.selectedColor : '#000000',
          backdropBorderWidth: 0,
          highlighted: selected || state.isHovered || focused,
          zIndex: selected || state.isHovered || focused ? 20 : 1,
        };
      },
      edgeReducer: (_key, displayData, attributes, state) => {
        const activeNodeId = this.keyboardFocusedNodeId || (this.highlightNeighbors ? this.hoveredNodeId : null);
        const incidentToHover = Boolean(
          activeNodeId &&
          (attributes.sourceId === activeNodeId || attributes.targetId === activeNodeId),
        );
        const incidentToSelection = (
          this.selectedNodeIds.has(String(attributes.sourceId)) ||
          this.selectedNodeIds.has(String(attributes.targetId))
        );
        const selectedEdge = _key === this.selectedEdgeId;
        const routedOnCanvas = attributes.routing === 'orthogonal';
        const removedBySensitivity = this.thresholdSensitivityRemovedEdgeIds.has(String(attributes.raw.id));
        return {
          ...displayData,
          visibility: 'visible',
          color: routedOnCanvas
            ? 'rgba(0, 0, 0, 0)'
            : selectedEdge || incidentToHover || incidentToSelection ? this.selectedColor : String(attributes.color),
          opacity: routedOnCanvas
            ? 0
            : removedBySensitivity
              ? 0.04
              : selectedEdge
                ? 1
                : incidentToHover || incidentToSelection ? 0.9 : Number(attributes.opacity),
          size: Number(attributes.size) * (selectedEdge ? 2.25 : incidentToHover || incidentToSelection || state.isHovered ? 1.75 : 1),
          head: attributes.head,
          tail: attributes.tail,
          zIndex: selectedEdge ? 20 : incidentToHover || incidentToSelection ? 10 : 0,
        };
      },
    };

    try {
      this.renderer = new Sigma(this.displayGraph, this.container, {
        ...rendererOptions,
        primitives: {
          nodes: MICROBETRACE_SIGMA_NODE_PRIMITIVES,
          edges: MICROBETRACE_SIGMA_EDGE_PRIMITIVES,
        },
      });
      this.customWebglNodeFeaturesActive = true;
    } catch (error) {
      // A custom shader can fail on an older/limited GPU even when WebGL2 is
      // available. Keep Sigma usable and preserve feature semantics through
      // the existing Canvas glyph layer in that case.
      console.warn('Sigma custom renderer programs unavailable; using the base renderer.', error);
      this.container.replaceChildren();
      this.renderer = new Sigma(this.displayGraph, this.container, {
        ...rendererOptions,
        primitives: {
          nodes: { shapes: MICROBETRACE_SIGMA_NODE_PRIMITIVES.shapes, layers: [layerFill()] },
          edges: MICROBETRACE_SIGMA_EDGE_PRIMITIVES,
        },
      });
      this.customWebglNodeFeaturesActive = false;
    }

    this.groupLayer = this.renderer.createCanvas('microbetrace-groups', {
      beforeLayer: 'stage',
      style: { pointerEvents: 'none' },
    });
    this.groupLayer.dataset.testid = 'network-group-hull-overlay';
    this.groupLayer.dataset.renderer = 'sigma';
    // Two-origin links need a second, dashed stroke above the primary WebGL
    // edge. Its endpoints are clipped to node boundaries when drawn, and the
    // Canvas glyph layer remains above it for custom and mixed-value nodes.
    this.edgeOverlayLayer = this.renderer.createCanvas('microbetrace-edge-overlays', {
      afterLayer: 'stage',
      style: { pointerEvents: 'none' },
    });
    this.edgeOverlayLayer.dataset.testid = 'network-edge-overlay';
    this.edgeOverlayLayer.dataset.renderer = 'sigma';
    this.edgeOverlayLayer.setAttribute('aria-hidden', 'true');
    this.thresholdSensitivityLayer = this.renderer.createCanvas('microbetrace-threshold-sensitivity', {
      afterLayer: 'microbetrace-edge-overlays',
      style: { pointerEvents: 'none' },
    });
    this.thresholdSensitivityLayer.dataset.testid = 'network-threshold-sensitivity-overlay';
    this.thresholdSensitivityLayer.dataset.renderer = 'sigma';
    this.thresholdSensitivityLayer.setAttribute('aria-hidden', 'true');
    this.edgeLabelLayer = this.renderer.createCanvas('microbetrace-edge-labels', {
      afterLayer: 'microbetrace-threshold-sensitivity',
      style: { pointerEvents: 'none' },
    });
    this.edgeLabelLayer.dataset.testid = 'network-edge-label-overlay';
    this.edgeLabelLayer.dataset.renderer = 'sigma';
    this.edgeLabelLayer.setAttribute('aria-hidden', 'true');
    this.featureLayer = this.renderer.createCanvas('microbetrace-node-features', {
      afterLayer: 'microbetrace-edge-labels',
      style: { pointerEvents: 'none' },
    });
    this.featureLayer.dataset.testid = 'network-node-feature-overlay';
    this.featureLayer.dataset.renderer = 'sigma';
    this.featureLayer.dataset.renderMode = this.customWebglNodeFeaturesActive
      ? 'webgl-program'
      : 'canvas-overlay';
    this.selectionLayer = this.renderer.createCanvas('microbetrace-selection', {
      afterLayer: 'microbetrace-node-features',
      style: { pointerEvents: 'none' },
    });
    this.selectionMouseLayer = this.renderer.getMouseLayer();
    // Listen on the stable container because Sigma may recreate or reorder its
    // internal mouse layer while rebuilding the display graph.
    this.container.addEventListener('pointerdown', this.handleSelectionPointerDown, true);
    this.renderer.on('afterRender', () => {
      this.drawGroupHulls();
      this.drawEdgeOverlays();
      this.drawThresholdSensitivityOverlay();
      this.drawNodeFeatures();
      this.drawEdgeLabels();
    });
    this.renderer.on('enterNode', payload => this.handleNodeHover(payload.node, payload.event.original));
    this.renderer.on('leaveNode', payload => this.handleNodeHover(null, payload.event.original));
    this.renderer.on('enterEdge', payload => this.handleEdgeHover(payload.edge, payload.event.original));
    this.renderer.on('leaveEdge', payload => this.handleEdgeHover(null, payload.event.original));
    this.renderer.on('clickEdge', payload => {
      this.selectedEdgeId = payload.edge;
      this.renderer?.refresh();
      const link = this.graph.getEdgeAttribute(payload.edge, 'raw');
      this.callbacks.onEdgeClick?.(link, payload.event.original);
    });
    this.renderer.on('clickNode', payload => this.handleNodeClick(payload.node, payload.event.original));
    this.renderer.on('doubleClickNode', payload => {
      const raw = this.graph.getNodeAttribute(payload.node, 'raw')?.raw;
      if (!raw?.rendererGroupAggregate) return;
      payload.preventSigmaDefault();
      this.callbacks.onGroupToggle?.(String(raw.rendererGroupId || payload.node));
    });
    this.renderer.on('doubleClickStage', payload => {
      const group = this.hullAtViewportPoint(payload.event);
      if (!group) return;
      payload.preventSigmaDefault();
      this.callbacks.onGroupToggle?.(group.label);
    });
    this.renderer.on('clickStage', () => {
      // Pointer transitions can miss leaveNode when the cursor moves directly
      // from a node into a stage click. Treat whitespace as an explicit end to
      // the hover interaction so neighbor emphasis can never become sticky.
      this.handleNodeHover(null);
      if (this.suppressStageClick) {
        this.suppressStageClick = false;
        return;
      }
      this.clearSelection();
    });
    this.renderer.on('downStage', payload => this.startHullDrag(payload));
    this.renderer.on('moveBody', payload => {
      this.moveHullDrag(payload);
      this.updateInteractiveCursor(payload.event);
    });
    this.renderer.on('upStage', payload => this.finishHullDrag(payload));
    this.renderer.on('upNode', payload => this.finishHullDrag(payload));
    this.renderer.on('rightClickNode', payload => {
      const event = payload.event.original;
      if (!(event instanceof MouseEvent)) return;
      payload.preventSigmaDefault();
      const node = this.graph.getNodeAttribute(payload.node, 'raw');
      this.callbacks.onNodeContextMenu?.(node, event);
    });
    this.renderer.on('nodeDragStart', payload => {
      const nodeIds = payload.allDraggedNodes.length ? payload.allDraggedNodes : [payload.node];
      this.startNodeDrag(nodeIds, payload.event);
      this.renderer?.setNodesState(nodeIds, { isDragged: true });
    });
    this.renderer.on('nodeDrag', payload => {
      const nodeIds = payload.allDraggedNodes.length ? payload.allDraggedNodes : [payload.node];
      this.applyNodeDrag(nodeIds, payload.event);
      this.syncDraggedNodePositions(nodeIds, false);
    });
    this.renderer.on('nodeDragEnd', payload => {
      const nodeIds = payload.allDraggedNodes.length ? payload.allDraggedNodes : [payload.node];
      this.applyNodeDrag(nodeIds, payload.event);
      this.syncDraggedNodePositions(nodeIds, true);
      this.renderer?.setNodesState(nodeIds, { isDragged: false });
      this.nodeDragStartPointer = null;
      this.nodeDragStartPositions.clear();
      this.rebuildGroupHulls();
      this.drawGroupHulls();
      this.scheduleProjectionRefresh();
    });
    this.renderer.getCamera().on('updated', camera => {
      this.updateEffectiveEdgeStride(camera.ratio);
      this.scheduleProjectionRefresh();
      const viewState = this.getViewState();
      if (viewState) this.callbacks.onViewStateChange?.(viewState);
    });
    this.attachWebglFailureMonitor();
  }

  private attachWebglFailureMonitor(): void {
    this.detachWebglFailureMonitor();
    // webglcontextlost is harmless on non-WebGL canvases, so listening on all
    // Sigma layers avoids calling getContext() and changing a layer's context
    // type as a side effect.
    this.webglLayers = Array.from(this.container.querySelectorAll('canvas')) as HTMLCanvasElement[];
    this.webglLayers.forEach(layer => {
      layer.addEventListener('webglcontextlost', this.handleWebglContextLost);
    });
  }

  private detachWebglFailureMonitor(): void {
    this.webglLayers.forEach(layer => {
      layer.removeEventListener('webglcontextlost', this.handleWebglContextLost);
    });
    this.webglLayers = [];
  }

  private resolveGraphBounds(): SigmaGraphBounds {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    this.graph.forEachNode((_nodeId, attributes) => {
      const x = Number(attributes.x);
      const y = Number(attributes.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    });
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) return { x: [0, 1], y: [0, 1] };
    if (minX === maxX) {
      minX -= 0.5;
      maxX += 0.5;
    }
    if (minY === maxY) {
      minY -= 0.5;
      maxY += 0.5;
    }
    return { x: [minX, maxX], y: [minY, maxY] };
  }

  private viewportPointFromPointer(event: PointerEvent): SigmaViewportPoint {
    const bounds = this.container.getBoundingClientRect();
    const width = this.renderer?.getDimensions().width || bounds.width;
    const height = this.renderer?.getDimensions().height || bounds.height;
    return {
      x: Math.max(0, Math.min(width, event.clientX - bounds.left)),
      y: Math.max(0, Math.min(height, event.clientY - bounds.top)),
    };
  }

  private prepareOverlayCanvas(layer: HTMLCanvasElement): {
    context: CanvasRenderingContext2D;
    width: number;
    height: number;
  } | null {
    if (!this.renderer) return null;
    const { width, height } = this.renderer.getDimensions();
    const pixelRatio = window.devicePixelRatio || 1;
    const renderWidth = Math.max(1, Math.round(width * pixelRatio));
    const renderHeight = Math.max(1, Math.round(height * pixelRatio));
    if (layer.width !== renderWidth || layer.height !== renderHeight) {
      layer.width = renderWidth;
      layer.height = renderHeight;
    }
    layer.style.width = `${width}px`;
    layer.style.height = `${height}px`;
    const context = layer.getContext('2d');
    if (!context) return null;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    return { context, width, height };
  }

  private drawSelectionBox(): void {
    if (!this.selectionLayer) return;
    const prepared = this.prepareOverlayCanvas(this.selectionLayer);
    if (!prepared || !this.selectionStart || !this.selectionEnd) return;
    const { context } = prepared;
    const x = Math.min(this.selectionStart.x, this.selectionEnd.x);
    const y = Math.min(this.selectionStart.y, this.selectionEnd.y);
    const width = Math.abs(this.selectionEnd.x - this.selectionStart.x);
    const height = Math.abs(this.selectionEnd.y - this.selectionStart.y);
    context.save();
    context.fillStyle = 'rgba(37, 99, 235, 0.12)';
    context.strokeStyle = '#2563eb';
    context.lineWidth = 1.5;
    context.setLineDash([6, 4]);
    context.fillRect(x, y, width, height);
    context.strokeRect(x, y, width, height);
    context.restore();
  }

  private finishBoxSelection(): void {
    const start = this.selectionStart;
    const end = this.selectionEnd;
    this.selectionStart = null;
    this.selectionEnd = null;
    this.selectionPointerId = null;
    this.drawSelectionBox();
    if (!this.renderer || !start || !end) return;
    if (Math.abs(end.x - start.x) < 4 || Math.abs(end.y - start.y) < 4) return;
    const minX = Math.min(start.x, end.x);
    const maxX = Math.max(start.x, end.x);
    const minY = Math.min(start.y, end.y);
    const maxY = Math.max(start.y, end.y);
    const previousSelection = new Set(this.selectedNodeIds);
    this.graph.forEachNode((nodeId, attributes) => {
      const displayedAttributes = this.displayGraph.hasNode(nodeId)
        ? this.displayGraph.getNodeAttributes(nodeId)
        : attributes;
      const point = this.renderer!.graphToViewport({
        x: Number(displayedAttributes.x),
        y: Number(displayedAttributes.y),
      });
      if (point.x >= minX && point.x <= maxX && point.y >= minY && point.y <= maxY) {
        this.selectedNodeIds.add(nodeId);
      }
    });
    this.syncSelectionAttributes(previousSelection);
  }

  private syncDraggedNodePositions(nodeIds: string[], notify: boolean): void {
    for (const nodeId of nodeIds) {
      if (!this.displayGraph.hasNode(nodeId)) continue;
      const x = Number(this.displayGraph.getNodeAttribute(nodeId, 'x'));
      const y = Number(this.displayGraph.getNodeAttribute(nodeId, 'y'));
      if (this.graph.hasNode(nodeId)) {
        this.graph.setNodeAttribute(nodeId, 'x', x);
        this.graph.setNodeAttribute(nodeId, 'y', y);
      }
      if (notify) this.callbacks.onNodePositionChange?.(nodeId, { x, y });
    }
    if (notify && this.hullRefreshFrame !== null) {
      cancelAnimationFrame(this.hullRefreshFrame);
      this.hullRefreshFrame = null;
    }
    if (!this.showGroupHulls || notify || this.hullRefreshFrame !== null) return;
    this.hullRefreshFrame = requestAnimationFrame(() => {
      this.hullRefreshFrame = null;
      this.rebuildGroupHulls();
      this.drawGroupHulls();
    });
  }

  private startNodeDrag(nodeIds: string[], pointer: { x: number; y: number }): void {
    if (!this.renderer) return;
    this.nodeDragStartPointer = this.renderer.viewportToGraph(pointer);
    this.nodeDragStartPositions.clear();
    for (const nodeId of nodeIds) {
      if (!this.displayGraph.hasNode(nodeId)) continue;
      this.nodeDragStartPositions.set(nodeId, {
        x: Number(this.displayGraph.getNodeAttribute(nodeId, 'x')),
        y: Number(this.displayGraph.getNodeAttribute(nodeId, 'y')),
      });
    }
  }

  private applyNodeDrag(nodeIds: string[], pointer: { x: number; y: number }): void {
    if (!this.renderer || !this.nodeDragStartPointer) return;
    const currentPointer = this.renderer.viewportToGraph(pointer);
    const deltaX = currentPointer.x - this.nodeDragStartPointer.x;
    const deltaY = currentPointer.y - this.nodeDragStartPointer.y;
    for (const nodeId of nodeIds) {
      const start = this.nodeDragStartPositions.get(nodeId);
      if (!start || !this.displayGraph.hasNode(nodeId)) continue;
      this.displayGraph.mergeNodeAttributes(nodeId, {
        x: start.x + deltaX,
        y: start.y + deltaY,
      });
    }
  }

  private viewportHullPolygon(group: SigmaGroupHull): SigmaViewportPoint[] {
    if (!this.renderer) return [];
    const center = this.renderer.graphToViewport(group.center);
    const viewportPoints = group.points.map(graphPoint => this.renderer!.graphToViewport(graphPoint));
    const largestNodeRadius = group.nodeIds.reduce((largest, nodeId) => {
      if (!this.displayGraph.hasNode(nodeId)) return largest;
      return Math.max(largest, this.renderer!.scaleSize(
        Number(this.displayGraph.getNodeAttribute(nodeId, 'size')),
      ));
    }, 0);
    // Keep the margin in graph space so overview hulls do not swallow nearby clusters.
    const padding = largestNodeRadius + Math.min(8, 8 * this.renderer.getGraphToViewportRatio());

    if (viewportPoints.length === 1) {
      const point = viewportPoints[0];
      return Array.from({ length: 12 }, (_value, index) => {
        const angle = index / 12 * Math.PI * 2;
        return {
          x: point.x + Math.cos(angle) * padding,
          y: point.y + Math.sin(angle) * padding,
        };
      });
    }

    if (viewportPoints.length === 2) {
      const [start, end] = viewportPoints;
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const length = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / length;
      const uy = dy / length;
      const px = -uy;
      const py = ux;
      return [
        { x: start.x - ux * padding + px * padding, y: start.y - uy * padding + py * padding },
        { x: end.x + ux * padding + px * padding, y: end.y + uy * padding + py * padding },
        { x: end.x + ux * padding, y: end.y + uy * padding },
        { x: end.x + ux * padding - px * padding, y: end.y + uy * padding - py * padding },
        { x: start.x - ux * padding - px * padding, y: start.y - uy * padding - py * padding },
        { x: start.x - ux * padding, y: start.y - uy * padding },
      ];
    }

    return viewportPoints.map(point => {
      const dx = point.x - center.x;
      const dy = point.y - center.y;
      const length = Math.max(1, Math.hypot(dx, dy));
      return { x: point.x + dx / length * padding, y: point.y + dy / length * padding };
    });
  }

  private hullAtViewportPoint(point: SigmaViewportPoint): SigmaGroupHull | null {
    const matches = this.groupHulls
      .map(group => ({ group, polygon: this.viewportHullPolygon(group) }))
      .filter(candidate => pointInPolygon(point, candidate.polygon))
      .sort((left, right) => polygonArea(left.polygon) - polygonArea(right.polygon));
    return matches[0]?.group || null;
  }

  private updateInteractiveCursor(point?: SigmaViewportPoint): void {
    const overSelectableTarget = Boolean(
      this.hoveredNodeId
      || this.hoveredEdgeId
      || (point && this.hullAtViewportPoint(point))
    );
    this.container.style.cursor = this.hullDragState
      ? 'grabbing'
      : overSelectableTarget
        ? 'pointer'
        : '';
  }

  private startHullDrag(payload: {
    event: { x: number; y: number; original: MouseEvent | TouchEvent };
    preventSigmaDefault(): void;
  }): void {
    if (!this.renderer || !(payload.event.original instanceof MouseEvent)) return;
    if (payload.event.original.button !== 0 || payload.event.original.shiftKey) return;
    const group = this.hullAtViewportPoint(payload.event);
    if (!group) return;

    // This only runs for downStage. A pointer over a node produces downNode,
    // allowing Sigma's node selection and drag behavior to take precedence.
    payload.preventSigmaDefault();
    const previousSelection = new Set(this.selectedNodeIds);
    this.selectedNodeIds.clear();
    this.syncSelectionAttributes(previousSelection);

    const startPositions = new Map<string, { x: number; y: number }>();
    group.nodeIds.forEach(nodeId => {
      if (!this.displayGraph.hasNode(nodeId)) return;
      startPositions.set(nodeId, {
        x: Number(this.displayGraph.getNodeAttribute(nodeId, 'x')),
        y: Number(this.displayGraph.getNodeAttribute(nodeId, 'y')),
      });
    });
    this.hullDragState = {
      nodeIds: [...startPositions.keys()],
      startPointer: this.renderer.viewportToGraph(payload.event),
      startPositions,
    };
    this.updateInteractiveCursor(payload.event);
  }

  private moveHullDrag(payload: {
    event: { x: number; y: number };
    preventSigmaDefault(): void;
  }): void {
    if (!this.renderer || !this.hullDragState) return;
    payload.preventSigmaDefault();
    const currentPointer = this.renderer.viewportToGraph(payload.event);
    const deltaX = currentPointer.x - this.hullDragState.startPointer.x;
    const deltaY = currentPointer.y - this.hullDragState.startPointer.y;
    for (const nodeId of this.hullDragState.nodeIds) {
      const start = this.hullDragState.startPositions.get(nodeId);
      if (!start || !this.displayGraph.hasNode(nodeId)) continue;
      this.displayGraph.mergeNodeAttributes(nodeId, {
        x: start.x + deltaX,
        y: start.y + deltaY,
      });
    }
    this.syncDraggedNodePositions(this.hullDragState.nodeIds, false);
  }

  private finishHullDrag(payload: {
    event: { x: number; y: number };
    preventSigmaDefault(): void;
  }): void {
    if (!this.hullDragState) return;
    payload.preventSigmaDefault();
    this.moveHullDrag(payload);
    const nodeIds = this.hullDragState.nodeIds;
    this.hullDragState = null;
    this.syncDraggedNodePositions(nodeIds, true);
    this.rebuildGroupHulls();
    this.drawGroupHulls();
    this.scheduleProjectionRefresh();
    this.updateInteractiveCursor(payload.event);

    // A no-movement hull click emits clickStage after upStage. The hull gesture
    // has already cleared selection, so suppress the redundant stage click.
    this.suppressStageClick = true;
    if (this.suppressStageClickTimer) clearTimeout(this.suppressStageClickTimer);
    this.suppressStageClickTimer = setTimeout(() => {
      this.suppressStageClick = false;
      this.suppressStageClickTimer = null;
    }, 0);
  }

  private handleNodeHover(nodeId: string | null, event?: MouseEvent | TouchEvent): void {
    this.hoveredNodeId = nodeId;
    this.updateInteractiveCursor();
    if (nodeId && this.graph.hasNode(nodeId)) {
      this.callbacks.onNodeHover?.(this.graph.getNodeAttribute(nodeId, 'raw'), event);
    } else {
      this.callbacks.onNodeHover?.(null, event);
    }
    this.rebuildActiveNeighborhood();
    if (this.highlightNeighbors) this.rebuildDisplayGraph(true);
    this.emitSummary();
  }

  private handleEdgeHover(edgeId: string | null, event?: MouseEvent | TouchEvent): void {
    this.hoveredEdgeId = edgeId;
    this.updateInteractiveCursor();
    if (edgeId && this.graph.hasEdge(edgeId)) {
      this.callbacks.onEdgeHover?.(this.graph.getEdgeAttribute(edgeId, 'raw'), event);
    } else {
      this.callbacks.onEdgeHover?.(null, event);
    }
  }

  private rebuildActiveNeighborhood(): void {
    this.hoveredNeighborhood.clear();
    const activeNodeId = this.keyboardFocusedNodeId || (this.highlightNeighbors ? this.hoveredNodeId : null);
    const seeds = new Set(this.selectedNodeIds);
    if (activeNodeId) seeds.add(activeNodeId);
    seeds.forEach(nodeId => {
      if (!this.graph.hasNode(nodeId)) return;
      this.hoveredNeighborhood.add(nodeId);
      this.graph.forEachNeighbor(nodeId, neighbor => this.hoveredNeighborhood.add(neighbor));
    });
  }

  private isInActiveNeighborhood(nodeId: string): boolean {
    const active = this.keyboardFocusedNodeId || (
      this.highlightNeighbors && (this.hoveredNodeId || this.selectedNodeIds.size > 0)
    );
    return !active || this.hoveredNeighborhood.has(nodeId);
  }

  private handleNodeClick(nodeId: string, event: MouseEvent | TouchEvent): void {
    const mouseEvent = event instanceof MouseEvent ? event : null;
    const additive = Boolean(mouseEvent?.ctrlKey || mouseEvent?.metaKey || mouseEvent?.shiftKey);
    const wasSelected = this.selectedNodeIds.has(nodeId);
    const previousSelection = new Set(this.selectedNodeIds);
    if (!additive) this.selectedNodeIds.clear();
    if (!wasSelected || !additive) this.selectedNodeIds.add(nodeId);
    else this.selectedNodeIds.delete(nodeId);
    this.syncSelectionAttributes(previousSelection);
  }

  clearSelection(): void {
    if (this.selectedNodeIds.size === 0) return;
    const previousSelection = new Set(this.selectedNodeIds);
    this.selectedNodeIds.clear();
    this.syncSelectionAttributes(previousSelection);
  }

  private syncSelectionAttributes(previousSelection: ReadonlySet<string>): void {
    const changedNodeIds = new Set<string>();
    previousSelection.forEach(nodeId => {
      if (!this.selectedNodeIds.has(nodeId)) changedNodeIds.add(nodeId);
    });
    this.selectedNodeIds.forEach(nodeId => {
      if (!previousSelection.has(nodeId)) changedNodeIds.add(nodeId);
    });

    changedNodeIds.forEach(nodeId => {
      if (this.graph.hasNode(nodeId)) {
        this.graph.setNodeAttribute(nodeId, 'selected', this.selectedNodeIds.has(nodeId));
      }
      if (this.displayGraph.hasNode(nodeId)) {
        this.displayGraph.setNodeAttribute(nodeId, 'selected', this.selectedNodeIds.has(nodeId));
      }
    });
    this.callbacks.onNodeSelectionChange?.(
      new Set(this.selectedNodeIds),
      changedNodeIds,
    );

    this.rebuildActiveNeighborhood();
    if (changedNodeIds.size > 0 && !this.rebuildDisplayGraph()) {
      // Neighbors can gain or lose emphasis even when the displayed edge set
      // stays the same (including All links). Reapply both node and edge styles.
      this.renderer?.refresh();
    }
    this.emitSummary();
  }

  private rebuildEdgeIndexes(): void {
    this.rankedEdges = [];
    this.incidentEdgeIdsByNode.clear();
    this.graph.forEachEdge((edgeId, attributes, source, target) => {
      this.rankedEdges.push({
        id: edgeId,
        sourceId: source,
        targetId: target,
        distance: finiteDistance(attributes.raw),
        isBackbone: Boolean(attributes.isBackbone),
      });
      const sourceEdges = this.incidentEdgeIdsByNode.get(source) || [];
      sourceEdges.push(edgeId);
      this.incidentEdgeIdsByNode.set(source, sourceEdges);
      if (source !== target) {
        const targetEdges = this.incidentEdgeIdsByNode.get(target) || [];
        targetEdges.push(edgeId);
        this.incidentEdgeIdsByNode.set(target, targetEdges);
      }
    });
    this.rankedEdges.sort((left, right) =>
      left.distance - right.distance ||
      stableHash(left.id) - stableHash(right.id) ||
      left.id.localeCompare(right.id));
  }

  private resolveViewportNodes(): { core: Set<string>; overscan: Set<string> } {
    const allNodes = new Set(this.graph.nodes());
    if (!this.renderer) return { core: allNodes, overscan: allNodes };
    const { width, height } = this.renderer.getDimensions();
    if (width <= 0 || height <= 0) return { core: allNodes, overscan: allNodes };
    const core = new Set<string>();
    const overscan = new Set<string>();
    const marginX = width * 0.3;
    const marginY = height * 0.3;
    this.graph.forEachNode((nodeId, attributes) => {
      const point = this.renderer!.graphToViewport({ x: Number(attributes.x), y: Number(attributes.y) });
      if (point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height) core.add(nodeId);
      if (
        point.x >= -marginX && point.x <= width + marginX &&
        point.y >= -marginY && point.y <= height + marginY
      ) {
        overscan.add(nodeId);
      }
    });
    if (core.size === 0) {
      const fallback = overscan.size ? overscan : allNodes;
      return { core: fallback, overscan: fallback };
    }
    return { core, overscan: overscan.size ? overscan : core };
  }

  private resolveDisplayEdgeBudget(): number {
    if (this.edgeDetailMode === 'all') return this.graph.size;
    const sampledBudget = Math.ceil(this.graph.size / Math.max(1, this.effectiveEdgeStride));
    return Math.min(this.graph.size, sampledBudget + Math.min(this.graph.order, 1000));
  }

  private resolveNearestNeighborQuota(): number {
    const ratio = this.renderer?.getCamera().getState().ratio || 1;
    const zoomQuota = ratio <= 0.25 ? 12 : ratio <= 0.45 ? 8 : ratio <= 0.75 ? 5 : 2;
    return this.edgeDetailMode === 'detail' ? Math.max(5, zoomQuota) : zoomQuota;
  }

  private selectDisplayEdgeIds(): Set<string> {
    if (this.edgeDetailMode === 'all') return new Set(this.rankedEdges.map(edge => edge.id));
    const hoveredNodeId = this.highlightNeighbors ? this.hoveredNodeId : null;
    if (this.selectedNodeIds.size > 0 || hoveredNodeId) {
      const selectedIncidentEdges = new Set<string>();
      const seeds = new Set(this.selectedNodeIds);
      if (hoveredNodeId) seeds.add(hoveredNodeId);
      seeds.forEach(nodeId => {
        for (const edgeId of this.incidentEdgeIdsByNode.get(nodeId) || []) selectedIncidentEdges.add(edgeId);
      });
      if (this.selectedEdgeId && this.graph.hasEdge(this.selectedEdgeId)) selectedIncidentEdges.add(this.selectedEdgeId);
      return selectedIncidentEdges;
    }

    const { core, overscan } = this.resolveViewportNodes();
    const focus = core.size > 1 ? core : overscan;
    const budget = this.resolveDisplayEdgeBudget();
    const selected = new Set<string>();

    // Stable global context skeleton retained while the camera is moving.
    for (const edge of this.rankedEdges) {
      if (edge.isBackbone) selected.add(edge.id);
    }

    // Shortest-distance spanning forest keeps the visible samples connected without redundant ties.
    const parent = new Map<string, string>();
    focus.forEach(nodeId => parent.set(nodeId, nodeId));
    const find = (nodeId: string): string => {
      const current = parent.get(nodeId) || nodeId;
      if (current === nodeId) return current;
      const root = find(current);
      parent.set(nodeId, root);
      return root;
    };
    for (const edge of this.rankedEdges) {
      if (!focus.has(edge.sourceId) || !focus.has(edge.targetId)) continue;
      const sourceRoot = find(edge.sourceId);
      const targetRoot = find(edge.targetId);
      if (sourceRoot === targetRoot) continue;
      parent.set(targetRoot, sourceRoot);
      selected.add(edge.id);
    }

    // Strongest bridge for each cohort pair preserves important between-cohort context.
    const bridgedGroupPairs = new Set<string>();
    for (const edge of this.rankedEdges) {
      if (!focus.has(edge.sourceId) || !focus.has(edge.targetId)) continue;
      const sourceGroup = String(this.graph.getNodeAttribute(edge.sourceId, 'group') || '');
      const targetGroup = String(this.graph.getNodeAttribute(edge.targetId, 'group') || '');
      if (!sourceGroup || !targetGroup || sourceGroup === targetGroup) continue;
      const groupPair = [sourceGroup, targetGroup].sort().join('\u0000');
      if (bridgedGroupPairs.has(groupPair)) continue;
      bridgedGroupPairs.add(groupPair);
      selected.add(edge.id);
    }

    // Nearest-neighbor coverage prevents high-degree areas from consuming the whole budget.
    const neighborQuota = this.resolveNearestNeighborQuota();
    const degree = new Map<string, number>();
    for (const edge of this.rankedEdges) {
      if (selected.size >= budget) break;
      if (!focus.has(edge.sourceId) || !focus.has(edge.targetId)) continue;
      const sourceDegree = degree.get(edge.sourceId) || 0;
      const targetDegree = degree.get(edge.targetId) || 0;
      if (sourceDegree >= neighborQuota && targetDegree >= neighborQuota) continue;
      selected.add(edge.id);
      degree.set(edge.sourceId, sourceDegree + 1);
      degree.set(edge.targetId, targetDegree + 1);
    }

    // Fill remaining capacity with shortest links in the viewport and its overscan margin.
    for (const nodeSet of [core, overscan]) {
      for (const edge of this.rankedEdges) {
        if (selected.size >= budget) break;
        if (nodeSet.has(edge.sourceId) && nodeSet.has(edge.targetId)) selected.add(edge.id);
      }
      if (selected.size >= budget) break;
    }

    // One strong outbound link per visible node supplies boundary context without a hairball.
    const outboundCovered = new Set<string>();
    for (const edge of this.rankedEdges) {
      if (selected.size >= budget) break;
      const sourceInCore = core.has(edge.sourceId);
      const targetInCore = core.has(edge.targetId);
      if (sourceInCore === targetInCore) continue;
      const coreNode = sourceInCore ? edge.sourceId : edge.targetId;
      if (outboundCovered.has(coreNode)) continue;
      outboundCovered.add(coreNode);
      selected.add(edge.id);
    }

    if (this.selectedEdgeId && this.graph.hasEdge(this.selectedEdgeId)) selected.add(this.selectedEdgeId);
    return selected;
  }

  private createDisplayGraph(
    edgeIds: Set<string> = this.selectDisplayEdgeIds(),
  ): Graph<SigmaNodeAttributes, SigmaEdgeAttributes> {
    const displayGraph = new Graph<SigmaNodeAttributes, SigmaEdgeAttributes>({
      multi: true,
      type: 'mixed',
      allowSelfLoops: true,
    });
    this.graph.forEachNode((nodeId, attributes) => {
      displayGraph.addNode(nodeId, { ...attributes });
    });
    edgeIds.forEach(edgeId => {
      if (!this.graph.hasEdge(edgeId)) return;
      const [source, target] = this.graph.extremities(edgeId);
      displayGraph.addEdgeWithKey(edgeId, source, target, { ...this.graph.getEdgeAttributes(edgeId) });
    });
    return displayGraph;
  }

  private rebuildDisplayGraph(force = false): boolean {
    const edgeIds = this.selectDisplayEdgeIds();
    const projectionChanged = edgeIds.size !== this.displayGraph.size ||
      Array.from(edgeIds).some(edgeId => !this.displayGraph.hasEdge(edgeId));
    if (!force && !projectionChanged) return false;
    this.displayGraph = this.createDisplayGraph(edgeIds);
    if (!this.renderer) return true;
    const settledCameraState = this.renderer.getCamera().getState();
    this.renderer.setGraph(this.displayGraph);
    this.renderer.setCustomBBox(this.resolveGraphBounds());
    this.renderer.getCamera().setState(settledCameraState);
    this.renderer.refresh();
    return true;
  }

  private resolveBaseEdgeStride(edgeCount: number): number {
    if (edgeCount > 100000) return 256;
    if (edgeCount > 50000) return 128;
    if (edgeCount > 20000) return 64;
    if (edgeCount > 8000) return 32;
    if (edgeCount > 3000) return 8;
    return 1;
  }

  private updateEffectiveEdgeStride(cameraRatio: number): boolean {
    const prior = this.effectiveEdgeStride;
    if (this.edgeDetailMode === 'all') {
      this.effectiveEdgeStride = 1;
    } else {
      const detailFactor = this.edgeDetailMode === 'detail' ? 0.25 : 1;
      const zoomFactor = cameraRatio <= 0.25 ? 0.125
        : cameraRatio <= 0.45 ? 0.25
        : cameraRatio <= 0.75 ? 0.5
        : cameraRatio >= 1.75 ? 2
        : 1;
      this.effectiveEdgeStride = Math.max(1, Math.round(this.baseEdgeStride * detailFactor * zoomFactor));
    }
    return prior !== this.effectiveEdgeStride;
  }

  private scheduleProjectionRefresh(): void {
    if (this.projectionTimer) clearTimeout(this.projectionTimer);
    this.projectionTimer = setTimeout(() => {
      this.projectionTimer = null;
      const graphState = this.renderer?.getGraphState();
      const cameraIsAnimating = this.renderer?.getCamera().isAnimating() || false;
      if (cameraIsAnimating || graphState?.isPanning || graphState?.isZooming || graphState?.isDragging) {
        this.scheduleProjectionRefresh();
        return;
      }
      if (this.rebuildDisplayGraph()) this.emitSummary();
    }, 140);
  }

  private emitSummary(): void {
    this.callbacks.onSummaryChange?.(this.getSummary());
  }

  private rebuildGroupHulls(): void {
    if (!this.showGroupHulls) {
      this.groupHulls = [];
      return;
    }
    const groups = new Map<string, {
      color: string;
      opacity: number;
      nodeIds: string[];
      points: Array<{ x: number; y: number }>;
    }>();
    this.graph.forEachNode((nodeId, attributes) => {
      if (!attributes.group) return;
      const group = groups.get(attributes.group) || {
        color: attributes.groupColor,
        opacity: attributes.groupOpacity,
        nodeIds: [],
        points: [],
      };
      group.nodeIds.push(nodeId);
      group.points.push({ x: Number(attributes.x), y: Number(attributes.y) });
      groups.set(attributes.group, group);
    });
    if (groups.size < 1) {
      this.groupHulls = [];
      return;
    }
    this.groupHulls = [];
    groups.forEach((group, label) => {
      const points = convexHull(group.points);
      if (points.length < 1) return;
      const center = points.reduce(
        (acc, point) => ({ x: acc.x + point.x, y: acc.y + point.y }),
        { x: 0, y: 0 },
      );
      center.x /= points.length;
      center.y /= points.length;
      this.groupHulls.push({
        label,
        color: group.color,
        opacity: group.opacity,
        nodeIds: group.nodeIds,
        points,
        center,
      });
    });
  }

  private drawNodeFeatures(): void {
    if (!this.renderer || !this.featureLayer) return;
    const { width, height } = this.renderer.getDimensions();
    const context = prepareNetworkFeatureCanvas(this.featureLayer, width, height);
    if (!context) return;
    let loadedImageCount = 0;
    let pendingImageCount = 0;

    this.graph.forEachNode((nodeId, attributes) => {
      const focused = nodeId === this.keyboardFocusedNodeId;
      if (
        !focused
        && !attributes.iconVectorData
        && !attributes.imageDataUri
        && !hasNetworkNodeVisualFeatures(attributes.features)
        && (this.customWebglNodeFeaturesActive || Number(attributes.borderWidth) <= 0)
      ) return;
      const point = this.renderer!.graphToViewport({
        x: Number(attributes.x),
        y: Number(attributes.y),
      });
      const selected = this.selectedNodeIds.has(nodeId);
      const emphasized = selected || this.hoveredNodeId === nodeId || focused;
      const emphasisScale = emphasized ? 1.35 : 1;
      const baseRadius = this.renderer!.scaleSize(Number(attributes.size)) * emphasisScale;
      const radius = this.renderer!.scaleSize(
        Number(attributes.size) * Number(attributes.mtFeatureScale || 1),
      ) * emphasisScale;
      const margin = radius + 16;
      if (
        point.x < -margin || point.x > width + margin ||
        point.y < -margin || point.y > height + margin
      ) return;
      const inActiveNeighborhood = this.isInActiveNeighborhood(nodeId);

      if (attributes.imageDataUri) {
        const image = this.getNodeImage(attributes.imageDataUri);
        if (image.complete && image.naturalWidth > 0 && image.naturalHeight > 0) {
          context.save();
          // Segment alpha is already encoded in the renderer-neutral SVG.
          context.globalAlpha = inActiveNeighborhood ? 1 : 0.12;
          context.drawImage(
            image,
            point.x - baseRadius,
            point.y - baseRadius,
            baseRadius * 2,
            baseRadius * 2,
          );
          context.restore();
          loadedImageCount += 1;
        } else {
          pendingImageCount += 1;
        }

        // Draw custom silhouettes separately from their fills, just as native
        // nodes draw their border separately. Neighbor dimming must not fade it.
        if (attributes.iconVectorData) {
          const icon = attributes.iconVectorData;
          const outlinePath = this.getIconPath(icon.path);
          const iconScale = Math.min(
            (baseRadius * 2) / Math.max(1, icon.width),
            (baseRadius * 2) / Math.max(1, icon.height),
          );
          context.save();
          context.globalAlpha = 1;
          applySigmaIconCanvasTransform(context, point, iconScale, icon);
          const outlineWidth = Math.max(0, Number(attributes.borderWidth) || 0);
          context.strokeStyle = selected ? this.selectedColor : '#000000';
          context.lineWidth = outlineWidth / Math.max(iconScale, 0.001);
          if (outlineWidth > 0) context.stroke(outlinePath);
          context.restore();
        }
      } else if (attributes.iconVectorData) {
        const icon = attributes.iconVectorData;
        const fillPath = this.getIconPath(icon.fillPath);
        const outlinePath = icon.path === icon.fillPath ? fillPath : this.getIconPath(icon.path);
        const iconScale = Math.min(
          (baseRadius * 2) / Math.max(1, icon.width),
          (baseRadius * 2) / Math.max(1, icon.height),
        );
        const outlineWidth = Math.max(0, Number(attributes.borderWidth) || 0);
        context.save();
        context.globalAlpha = inActiveNeighborhood ? Number(attributes.opacity) : 0.12;
        applySigmaIconCanvasTransform(context, point, iconScale, icon);
        context.fillStyle = String(attributes.color);
        context.fill(fillPath);
        if (outlineWidth > 0) {
          context.globalAlpha = 1;
          context.strokeStyle = selected ? this.selectedColor : '#000000';
          context.lineWidth = outlineWidth / Math.max(iconScale, 0.001);
          context.stroke(outlinePath);
        }
        context.restore();
      }
      if (
        !attributes.iconVectorData && Number(attributes.borderWidth) > 0
        && (attributes.imageDataUri || !this.customWebglNodeFeaturesActive)
      ) {
        context.save();
        context.globalAlpha = 1;
        traceSigmaNodeOutline(context, attributes.shape, point.x, point.y, Math.max(0.5, baseRadius - 0.5));
        context.strokeStyle = selected ? this.selectedColor : '#000000';
        context.lineWidth = Number(attributes.borderWidth);
        context.lineJoin = 'round';
        context.stroke();
        context.restore();
      }
      if (
        !attributes.imageDataUri
        && !this.customWebglNodeFeaturesActive
        && hasNetworkNodeVisualFeatures(attributes.features)
      ) {
        drawNetworkNodeFeatureGlyph(context, {
          x: point.x,
          y: point.y,
          radius,
          features: attributes.features,
        });
      }
      if (focused) {
        context.save();
        context.beginPath();
        context.arc(point.x, point.y, radius + 6, 0, Math.PI * 2);
        context.strokeStyle = '#0ea5e9';
        context.lineWidth = 3;
        context.setLineDash([5, 3]);
        context.stroke();
        context.restore();
      }
    });
    this.featureLayer.dataset.loadedImageCount = String(loadedImageCount);
    this.featureLayer.dataset.pendingImageCount = String(pendingImageCount);
  }

  private drawEdgeOverlays(): void {
    if (!this.renderer || !this.edgeOverlayLayer) return;
    const prepared = this.prepareOverlayCanvas(this.edgeOverlayLayer);
    if (!prepared) return;
    const { context, width, height } = prepared;
    const routedEdges = this.displayGraph.edges().filter(edgeId => (
      this.displayGraph.getEdgeAttribute(edgeId, 'routing') === 'orthogonal'
    ));
    const overlayEdges = this.displayGraph.edges().filter(edgeId => (
      Boolean(this.displayGraph.getEdgeAttribute(edgeId, 'overlayDashColor'))
      || Boolean(this.displayGraph.getEdgeAttribute(edgeId, 'changeOverlayColor'))
    ));
    this.edgeOverlayLayer.dataset.orthogonalLinkCount = String(routedEdges.length);
    this.edgeOverlayLayer.dataset.duoLinkCount = String(overlayEdges.filter(edgeId => (
      Boolean(this.displayGraph.getEdgeAttribute(edgeId, 'overlayDashColor'))
    )).length);
    this.edgeOverlayLayer.dataset.changeLinkCount = String(overlayEdges.filter(edgeId => (
      Boolean(this.displayGraph.getEdgeAttribute(edgeId, 'changeOverlayColor'))
    )).length);
    if (routedEdges.length === 0 && overlayEdges.length === 0) return;
    let maxOverlayStrokeWidth = 0;

    routedEdges.forEach(edgeId => {
      const [sourceId, targetId] = this.displayGraph.extremities(edgeId);
      const source = this.displayGraph.getNodeAttributes(sourceId);
      const target = this.displayGraph.getNodeAttributes(targetId);
      const sourcePoint = this.renderer!.graphToViewport({ x: Number(source.x), y: Number(source.y) });
      const targetPoint = this.renderer!.graphToViewport({ x: Number(target.x), y: Number(target.y) });
      if (
        (sourcePoint.x < 0 && targetPoint.x < 0) ||
        (sourcePoint.x > width && targetPoint.x > width) ||
        (sourcePoint.y < 0 && targetPoint.y < 0) ||
        (sourcePoint.y > height && targetPoint.y > height)
      ) return;
      const incidentToHover = Boolean(this.hoveredNodeId
        && (sourceId === this.hoveredNodeId || targetId === this.hoveredNodeId));
      const incidentToSelection = this.selectedNodeIds.has(sourceId) || this.selectedNodeIds.has(targetId);
      const emphasized = incidentToHover || incidentToSelection;
      const edgeSize = Number(this.displayGraph.getEdgeAttribute(edgeId, 'size')) * (emphasized ? 1.75 : 1);
      const lineWidth = Math.max(
        this.renderer!.getSetting('minEdgeThickness'),
        this.renderer!.scaleSize(edgeSize),
      ) / 2;
      const points = buildOrthogonalEdgePolyline(
        sourcePoint,
        targetPoint,
        this.getOverlayNodeRadius(sourceId, source),
        this.getOverlayNodeRadius(targetId, target),
        lineWidth,
      );
      if (!points) return;

      context.save();
      context.strokeStyle = emphasized
        ? this.selectedColor
        : String(this.displayGraph.getEdgeAttribute(edgeId, 'color'));
      context.globalAlpha = emphasized
        ? 0.9
        : Number(this.displayGraph.getEdgeAttribute(edgeId, 'opacity'));
      context.lineWidth = lineWidth;
      context.lineCap = 'butt';
      context.lineJoin = 'miter';
      context.beginPath();
      context.moveTo(points[0].x, points[0].y);
      points.slice(1).forEach(point => context.lineTo(point.x, point.y));
      context.stroke();
      context.restore();
      maxOverlayStrokeWidth = Math.max(maxOverlayStrokeWidth, lineWidth);
    });

    // Cytoscape represented a two-origin link as a solid edge for the first
    // origin with a dashed edge for the second. Keep one resident Sigma edge
    // and reproduce the second source as a lightweight Canvas overlay. Change
    // highlighting uses a separate halo so it does not replace either origin.
    overlayEdges.forEach(edgeId => {
      const [sourceId, targetId] = this.displayGraph.extremities(edgeId);
      const source = this.displayGraph.getNodeAttributes(sourceId);
      const target = this.displayGraph.getNodeAttributes(targetId);
      const sourcePoint = this.renderer!.graphToViewport({ x: Number(source.x), y: Number(source.y) });
      const targetPoint = this.renderer!.graphToViewport({ x: Number(target.x), y: Number(target.y) });
      if (
        (sourcePoint.x < 0 && targetPoint.x < 0) ||
        (sourcePoint.x > width && targetPoint.x > width) ||
        (sourcePoint.y < 0 && targetPoint.y < 0) ||
        (sourcePoint.y > height && targetPoint.y > height)
      ) return;

      const changeColor = this.displayGraph.getEdgeAttribute(edgeId, 'changeOverlayColor');
      const duoColor = this.displayGraph.getEdgeAttribute(edgeId, 'overlayDashColor');
      // Match the primary edge's zoom scaling and minimum rendered width.
      const edgeSize = this.renderer!.getEdgeDisplayData(edgeId)?.size
        ?? Number(this.displayGraph.getEdgeAttribute(edgeId, 'size'));
      const edgeWidth = Math.max(
        this.renderer!.getSetting('minEdgeThickness'),
        this.renderer!.scaleSize(edgeSize),
      ) / 2;
      const overlaySpecs = [
        changeColor ? {
          color: String(changeColor),
          opacity: Number(this.displayGraph.getEdgeAttribute(edgeId, 'changeOverlayOpacity')),
          width: Math.max(2.5, edgeWidth + 4),
          dash: this.displayGraph.getEdgeAttribute(edgeId, 'changeOverlayDashed') ? [7, 5] : []
        } : null,
        changeColor ? {
          color: String(this.displayGraph.getEdgeAttribute(edgeId, 'color')),
          opacity: Number(this.displayGraph.getEdgeAttribute(edgeId, 'opacity')),
          width: edgeWidth,
          dash: []
        } : null,
        duoColor ? {
          color: String(duoColor),
          opacity: Number(this.displayGraph.getEdgeAttribute(edgeId, 'overlayDashOpacity')),
          width: edgeWidth,
          dash: [10, 10]
        } : null
      ].filter(Boolean) as Array<{ color: string; opacity: number; width: number; dash: number[] }>;

      overlaySpecs.forEach(spec => {
        maxOverlayStrokeWidth = Math.max(maxOverlayStrokeWidth, spec.width);
        context.save();
        context.strokeStyle = spec.color;
        context.globalAlpha = spec.opacity;
        context.lineWidth = spec.width;
        context.lineCap = spec.dash.length ? 'butt' : 'round';
        context.setLineDash(spec.dash);
        context.lineDashOffset = spec.dash.length ? 5 : 0;
        context.beginPath();
        if (sourceId === targetId) {
          const radius = this.renderer!.scaleSize(Number(source.size)) + context.lineWidth * 2 + 6;
          context.arc(sourcePoint.x + radius * 0.45, sourcePoint.y - radius * 0.45, radius, 0.35, Math.PI * 1.85);
        } else {
          const clipped = clipSigmaEdgeSegment(
            {
              ...sourcePoint,
              radius: this.getOverlayNodeRadius(sourceId, source),
              shape: source.shape,
            },
            {
              ...targetPoint,
              radius: this.getOverlayNodeRadius(targetId, target),
              shape: target.shape,
            },
            context.lineWidth,
          );
          if (!clipped) {
            context.restore();
            return;
          }
          context.moveTo(clipped.source.x, clipped.source.y);
          context.lineTo(clipped.target.x, clipped.target.y);
        }
        context.stroke();
        context.restore();
      });
    });

    // This Canvas must stay above the WebGL stage so the second origin is
    // visible over the primary edge. Punch every rendered node out of the
    // transparent layer so crossings are occluded exactly like solid links.
    this.maskEdgeOverlayUnderNodes(context, width, height, maxOverlayStrokeWidth / 2);
  }

  private maskEdgeOverlayUnderNodes(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    strokeClearance: number,
  ): void {
    if (!this.renderer) return;
    context.save();
    context.globalCompositeOperation = 'destination-out';
    context.globalAlpha = 1;
    context.fillStyle = '#000000';
    this.displayGraph.forEachNode((nodeId, attributes: SigmaNodeAttributes) => {
      const displayData = this.renderer!.getNodeDisplayData(nodeId);
      if (!displayData || displayData.visibility === 'hidden') return;
      const point = this.renderer!.graphToViewport({
        x: Number(attributes.x),
        y: Number(attributes.y),
      });
      const radius = this.getOverlayNodeRadius(nodeId, attributes) + strokeClearance;
      if (
        point.x + radius < 0 || point.x - radius > width ||
        point.y + radius < 0 || point.y - radius > height
      ) return;

      traceSigmaNodeOutline(context, attributes.shape, point.x, point.y, radius);
      context.fill();
    });
    context.restore();
  }

  private drawThresholdSensitivityOverlay(): void {
    if (!this.renderer || !this.thresholdSensitivityLayer) return;
    const prepared = this.prepareOverlayCanvas(this.thresholdSensitivityLayer);
    if (!prepared) return;
    const { context, width, height } = prepared;
    const overlay = this.thresholdSensitivityOverlay;
    this.thresholdSensitivityLayer.dataset.active = String(Boolean(overlay));
    this.thresholdSensitivityLayer.dataset.changedEdgeCount = String(overlay?.edges.length || 0);
    this.thresholdSensitivityLayer.dataset.changedNodeCount = String(overlay?.changedNodeIds.length || 0);
    this.thresholdSensitivityLayer.dataset.truncated = String(Boolean(overlay?.truncated));
    if (!overlay) return;

    const drawEdge = (edge: NetworkThresholdSensitivityOverlayEdge) => {
      if (!this.graph.hasNode(edge.sourceId) || !this.graph.hasNode(edge.targetId)) return;
      const source = this.graph.getNodeAttributes(edge.sourceId);
      const target = this.graph.getNodeAttributes(edge.targetId);
      const sourcePoint = this.renderer!.graphToViewport({ x: Number(source.x), y: Number(source.y) });
      const targetPoint = this.renderer!.graphToViewport({ x: Number(target.x), y: Number(target.y) });
      if (
        (sourcePoint.x < 0 && targetPoint.x < 0) ||
        (sourcePoint.x > width && targetPoint.x > width) ||
        (sourcePoint.y < 0 && targetPoint.y < 0) ||
        (sourcePoint.y > height && targetPoint.y > height)
      ) return;
      const clipped = clipSigmaEdgeSegment(
        {
          ...sourcePoint,
          radius: this.getOverlayNodeRadius(edge.sourceId, source),
          shape: source.shape,
        },
        {
          ...targetPoint,
          radius: this.getOverlayNodeRadius(edge.targetId, target),
          shape: target.shape,
        },
      );
      if (!clipped) return;
      context.save();
      context.strokeStyle = edge.kind === 'added'
        ? THRESHOLD_SENSITIVITY_ADDED_COLOR
        : THRESHOLD_SENSITIVITY_REMOVED_COLOR;
      context.globalAlpha = edge.structural ? 0.96 : 0.72;
      context.lineWidth = edge.structural ? 3.5 : 2;
      context.lineCap = 'round';
      context.setLineDash(edge.kind === 'removed' ? [8, 6] : []);
      context.beginPath();
      context.moveTo(clipped.source.x, clipped.source.y);
      context.lineTo(clipped.target.x, clipped.target.y);
      context.stroke();
      context.restore();
    };
    overlay.edges.forEach(drawEdge);

    const mergeNodes = new Set(overlay.mergeNodeIds);
    const splitNodes = new Set(overlay.splitNodeIds);
    overlay.changedNodeIds.forEach(nodeId => {
      if (!this.graph.hasNode(nodeId)) return;
      const node = this.graph.getNodeAttributes(nodeId);
      const point = this.renderer!.graphToViewport({ x: Number(node.x), y: Number(node.y) });
      const radius = this.getOverlayNodeRadius(nodeId, node) + 5;
      context.save();
      context.beginPath();
      context.arc(point.x, point.y, radius, 0, Math.PI * 2);
      const isMerge = mergeNodes.has(nodeId);
      const isSplit = splitNodes.has(nodeId);
      context.strokeStyle = isMerge
        ? THRESHOLD_SENSITIVITY_ADDED_COLOR
        : isSplit ? THRESHOLD_SENSITIVITY_REMOVED_COLOR : THRESHOLD_SENSITIVITY_CHANGED_COLOR;
      context.globalAlpha = 0.88;
      context.lineWidth = isMerge || isSplit ? 3 : 2.5;
      context.setLineDash(isMerge ? [] : isSplit ? [7, 4] : [2, 3]);
      context.stroke();
      context.restore();
    });
  }

  private getOverlayNodeRadius(nodeId: string, attributes: SigmaNodeAttributes): number {
    if (!this.renderer) return 0;
    // Read the post-reducer display size so clipping stays aligned with the
    // node Sigma actually paints (including feature and interaction scaling).
    const displaySize = this.renderer.getNodeDisplayData(nodeId)?.size;
    const radius = this.renderer.scaleSize(Number(displaySize ?? attributes.size));
    return radius + Math.max(0, Number(attributes.borderWidth) || 0) / 2;
  }

  private drawEdgeLabels(): void {
    if (!this.renderer || !this.edgeLabelLayer) return;
    const prepared = this.prepareOverlayCanvas(this.edgeLabelLayer);
    if (!prepared) return;
    this.edgeLabelLayer.dataset.labelSize = String(this.edgeLabelSize);
    const { context, width, height } = prepared;

    if (!this.renderEdgeLabels) return;

    const labeledEdges = this.displayGraph.edges().filter(edgeId => (
      Boolean(this.displayGraph.getEdgeAttribute(edgeId, 'label'))
    ));
    const labelLimit = this.edgeDetailMode === 'all' ? 2400 : this.edgeDetailMode === 'detail' ? 1200 : 500;
    const labelStride = Math.max(1, Math.ceil(labeledEdges.length / labelLimit));
    context.save();
    context.font = `${this.edgeLabelSize}px sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.lineJoin = 'round';
    context.lineWidth = Math.max(2, this.edgeLabelSize / 4);
    context.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    context.fillStyle = '#111827';

    labeledEdges.forEach((edgeId, index) => {
      if (index % labelStride !== 0) return;
      const [sourceId, targetId] = this.displayGraph.extremities(edgeId);
      const source = this.displayGraph.getNodeAttributes(sourceId);
      const target = this.displayGraph.getNodeAttributes(targetId);
      const sourcePoint = this.renderer!.graphToViewport({ x: Number(source.x), y: Number(source.y) });
      const targetPoint = this.renderer!.graphToViewport({ x: Number(target.x), y: Number(target.y) });
      const orthogonal = this.displayGraph.getEdgeAttribute(edgeId, 'routing') === 'orthogonal';
      const elbowX = (sourcePoint.x + targetPoint.x) / 2;
      const x = orthogonal ? (elbowX + targetPoint.x) / 2 : elbowX;
      const y = orthogonal ? targetPoint.y : (sourcePoint.y + targetPoint.y) / 2;
      const margin = this.edgeLabelSize * 2;
      if (x < -margin || x > width + margin || y < -margin || y > height + margin) return;
      const label = String(this.displayGraph.getEdgeAttribute(edgeId, 'label'));
      context.strokeText(label, x, y);
      context.fillText(label, x, y);
    });
    context.restore();
  }

  private getIconPath(pathData: string): Path2D {
    let path = this.iconPathCache.get(pathData);
    if (!path) {
      path = new Path2D(pathData);
      this.iconPathCache.set(pathData, path);
    }
    return path;
  }

  private getNodeImage(dataUri: string): HTMLImageElement {
    let image = this.nodeImageCache.get(dataUri);
    if (image) return image;

    const ImageConstructor = this.container.ownerDocument?.defaultView?.Image || Image;
    image = new ImageConstructor();
    image.decoding = 'async';
    image.onload = () => {
      if (this.nodeImageCache.get(dataUri) === image) this.drawNodeFeatures();
    };
    image.onerror = () => {
      if (this.featureLayer) this.featureLayer.dataset.imageError = 'true';
    };
    this.nodeImageCache.set(dataUri, image);
    image.src = dataUri;
    return image;
  }

  private drawGroupHulls(): void {
    if (!this.renderer || !this.groupLayer) return;
    const prepared = this.prepareOverlayCanvas(this.groupLayer);
    if (!prepared) return;
    const { context } = prepared;
    if (!this.showGroupHulls) return;

    for (const group of this.groupHulls) {
      const center = this.renderer.graphToViewport(group.center);
      const expanded = this.viewportHullPolygon(group);

      context.beginPath();
      context.moveTo(expanded[0].x, expanded[0].y);
      for (let index = 1; index < expanded.length; index++) context.lineTo(expanded[index].x, expanded[index].y);
      context.closePath();
      const groupOpacity = Math.max(0, Math.min(1, Number(group.opacity)));
      // The color table already supplies the fill alpha; do not dim it again.
      context.globalAlpha = groupOpacity;
      context.fillStyle = group.color;
      context.fill();
      context.globalAlpha = 1;
      context.strokeStyle = group.color;
      context.lineWidth = 1.5;
      context.stroke();

      if (this.showGroupLabels) {
        const xs = expanded.map(point => point.x);
        const ys = expanded.map(point => point.y);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        let labelX = center.x;
        let labelY = center.y;
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        if (this.groupLabelPosition === 'above') {
          labelY = minY - 6;
          context.textBaseline = 'bottom';
        } else if (this.groupLabelPosition === 'below') {
          labelY = maxY + 6;
          context.textBaseline = 'top';
        } else if (this.groupLabelPosition === 'left') {
          labelX = minX - 6;
          context.textAlign = 'right';
        } else if (this.groupLabelPosition === 'right') {
          labelX = maxX + 6;
          context.textAlign = 'left';
        }
        context.globalAlpha = groupOpacity;
        context.fillStyle = group.color;
        context.font = `600 ${this.groupLabelSize}px sans-serif`;
        context.fillText(group.label, labelX, labelY);
      }
    }
    context.globalAlpha = 1;
  }
}

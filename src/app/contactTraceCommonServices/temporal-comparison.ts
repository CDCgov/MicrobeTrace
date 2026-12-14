import moment from 'moment';

export type TemporalComparisonBaselineMode = 'previous' | 'range-start' | 'custom';
export type TemporalNodeChangeStatus = 'new' | 'changed' | 'historical' | 'unchanged';
export type TemporalLinkChangeStatus = 'new' | 'bridge' | 'historical' | 'unchanged';
export type TemporalClusterChangeType = 'merge' | 'expansion';

export interface TemporalClusterChange {
    id: string;
    type: TemporalClusterChangeType;
    nodeIds: string[];
    baselineClusterCount: number;
    currentNodeCount: number;
    newNodeCount: number;
    newLinkCount: number;
}

export interface TemporalComparisonSummary {
    newCases: number;
    newLinks: number;
    expandedClusters: number;
    mergedClusters: number;
    createdBridges: number;
}

export interface TemporalComparisonResult {
    baselineDate: Date;
    currentDate: Date;
    baselineNodeIds: string[];
    currentNodeIds: string[];
    baselineLinkIds: string[];
    currentLinkIds: string[];
    nodeStatusById: Record<string, TemporalNodeChangeStatus>;
    linkStatusById: Record<string, TemporalLinkChangeStatus>;
    clusterChanges: TemporalClusterChange[];
    summary: TemporalComparisonSummary;
}

export interface TemporalComparisonInput {
    nodes: any[];
    links: any[];
    dateField: string;
    rangeStart: Date;
    currentDate: Date;
    baselineMode?: TemporalComparisonBaselineMode;
    customBaselineDate?: Date | string | null;
    fadeUnchangedContext?: boolean;
}

interface TemporalGraphSnapshot {
    nodeIds: Set<string>;
    links: Array<{ id: string; source: string; target: string }>;
    components: string[][];
    componentByNodeId: Map<string, number>;
}

export function getTemporalNodeId(node: any): string {
    return String(node?._id ?? node?.id ?? '');
}

export function getTemporalLinkEndpointId(endpoint: any): string {
    return String(endpoint?._id ?? endpoint?.id ?? endpoint ?? '');
}

export function getTemporalLinkKey(link: any, index = 0): string {
    if (link?.id !== undefined && link?.id !== null && String(link.id) !== '') {
        return String(link.id);
    }

    const source = getTemporalLinkEndpointId(link?.source);
    const target = getTemporalLinkEndpointId(link?.target);
    return `${source}--${target}--${index}`;
}

function parseDate(value: any): Date | null {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const parsed = moment(value);
    return parsed.isValid() ? parsed.toDate() : null;
}

function clampDate(value: Date, minimum: Date, maximum: Date): Date {
    return new Date(Math.min(Math.max(value.getTime(), minimum.getTime()), maximum.getTime()));
}

function resolveBaselineDate(input: TemporalComparisonInput): Date {
    const rangeStart = new Date(input.rangeStart);
    const currentDate = new Date(input.currentDate);
    const mode = input.baselineMode ?? 'previous';

    if (mode === 'range-start') {
        return clampDate(rangeStart, rangeStart, currentDate);
    }

    if (mode === 'custom') {
        const customDate = parseDate(input.customBaselineDate);
        return customDate
            ? clampDate(customDate, rangeStart, currentDate)
            : clampDate(rangeStart, rangeStart, currentDate);
    }

    const observedDates = input.nodes
        .map(node => parseDate(node?.[input.dateField]))
        .filter((date): date is Date => !!date)
        .filter(date => date.getTime() >= rangeStart.getTime() && date.getTime() <= currentDate.getTime())
        .map(date => date.getTime())
        .filter((time, index, values) => values.indexOf(time) === index)
        .sort((left, right) => left - right);

    const activeCheckpoint = observedDates.length
        ? observedDates[observedDates.length - 1]
        : undefined;
    const earlierDates = activeCheckpoint === undefined
        ? []
        : observedDates.filter(time => time < activeCheckpoint);
    const previousCheckpoint = earlierDates.length
        ? earlierDates[earlierDates.length - 1]
        : undefined;

    return previousCheckpoint !== undefined
        ? new Date(previousCheckpoint)
        : clampDate(rangeStart, rangeStart, currentDate);
}

function buildSnapshot(
    input: TemporalComparisonInput,
    endDate: Date,
    linkIds: Map<any, string>
): TemporalGraphSnapshot {
    const startTime = input.rangeStart.getTime();
    const endTime = endDate.getTime();
    const nodeIds = new Set<string>();

    input.nodes.forEach(node => {
        const id = getTemporalNodeId(node);
        if (!id) return;
        const date = parseDate(node?.[input.dateField]);
        // Timeline intentionally keeps records with missing dates visible.
        if (!date || (date.getTime() >= startTime && date.getTime() <= endTime)) {
            nodeIds.add(id);
        }
    });

    const links = input.links
        .map((link, index) => ({
            id: linkIds.get(link) ?? getTemporalLinkKey(link, index),
            source: getTemporalLinkEndpointId(link?.source),
            target: getTemporalLinkEndpointId(link?.target)
        }))
        .filter(link => nodeIds.has(link.source) && nodeIds.has(link.target));

    const adjacency = new Map<string, Set<string>>();
    nodeIds.forEach(id => adjacency.set(id, new Set()));
    links.forEach(link => {
        adjacency.get(link.source)?.add(link.target);
        adjacency.get(link.target)?.add(link.source);
    });

    const components: string[][] = [];
    const componentByNodeId = new Map<string, number>();
    nodeIds.forEach(nodeId => {
        if (componentByNodeId.has(nodeId)) return;
        const componentIndex = components.length;
        const component: string[] = [];
        const pending = [nodeId];
        componentByNodeId.set(nodeId, componentIndex);
        while (pending.length) {
            const nextId = pending.pop() as string;
            component.push(nextId);
            adjacency.get(nextId)?.forEach(neighborId => {
                if (!componentByNodeId.has(neighborId)) {
                    componentByNodeId.set(neighborId, componentIndex);
                    pending.push(neighborId);
                }
            });
        }
        components.push(component.sort());
    });

    return { nodeIds, links, components, componentByNodeId };
}

/**
 * Finds the stable, causal links that first join groups which were separate in
 * the baseline snapshot. New links are processed by the first date on which
 * both endpoints can be visible, then by id for deterministic same-day data.
 * Unlike graph-theoretic bridges, these classifications do not disappear when
 * later links add an alternate path.
 */
function findMergeFormingLinkIds(
    input: TemporalComparisonInput,
    baseline: TemporalGraphSnapshot,
    current: TemporalGraphSnapshot,
    newLinkIds: Set<string>
): Set<string> {
    const parent = new Map<string, string>();
    const baselineComponents = new Map<string, Set<number>>();
    const nodeObservedAt = new Map<string, number>();
    const rangeStartTime = input.rangeStart.getTime();

    current.nodeIds.forEach(nodeId => {
        parent.set(nodeId, nodeId);
        baselineComponents.set(nodeId, new Set());
    });
    input.nodes.forEach(node => {
        const nodeId = getTemporalNodeId(node);
        if (!current.nodeIds.has(nodeId)) return;
        const observedDate = parseDate(node?.[input.dateField]);
        nodeObservedAt.set(nodeId, observedDate?.getTime() ?? rangeStartTime);
    });

    const find = (nodeId: string): string => {
        const currentParent = parent.get(nodeId) ?? nodeId;
        if (currentParent === nodeId) return nodeId;
        const root = find(currentParent);
        parent.set(nodeId, root);
        return root;
    };

    const union = (source: string, target: string): string => {
        const sourceRoot = find(source);
        const targetRoot = find(target);
        if (sourceRoot === targetRoot) return sourceRoot;

        const root = sourceRoot < targetRoot ? sourceRoot : targetRoot;
        const mergedRoot = root === sourceRoot ? targetRoot : sourceRoot;
        parent.set(mergedRoot, root);
        const componentIds = baselineComponents.get(root) ?? new Set<number>();
        (baselineComponents.get(mergedRoot) ?? new Set<number>())
            .forEach(componentId => componentIds.add(componentId));
        baselineComponents.set(root, componentIds);
        baselineComponents.delete(mergedRoot);
        return root;
    };

    baseline.links.forEach(link => union(link.source, link.target));
    baseline.nodeIds.forEach(nodeId => {
        const componentId = baseline.componentByNodeId.get(nodeId);
        if (componentId === undefined) return;
        const root = find(nodeId);
        const componentIds = baselineComponents.get(root) ?? new Set<number>();
        componentIds.add(componentId);
        baselineComponents.set(root, componentIds);
    });

    const mergeFormingLinkIds = new Set<string>();
    current.links
        .filter(link => newLinkIds.has(link.id))
        .map(link => ({
            ...link,
            observedAt: Math.max(
                nodeObservedAt.get(link.source) ?? rangeStartTime,
                nodeObservedAt.get(link.target) ?? rangeStartTime
            )
        }))
        .sort((left, right) => left.observedAt - right.observedAt || left.id.localeCompare(right.id))
        .forEach(link => {
            const sourceRoot = find(link.source);
            const targetRoot = find(link.target);
            if (sourceRoot === targetRoot) return;

            const sourceComponents = baselineComponents.get(sourceRoot) ?? new Set<number>();
            const targetComponents = baselineComponents.get(targetRoot) ?? new Set<number>();
            if (sourceComponents.size > 0 && targetComponents.size > 0) {
                mergeFormingLinkIds.add(link.id);
            }
            union(link.source, link.target);
        });

    return mergeFormingLinkIds;
}

export function buildTemporalComparison(input: TemporalComparisonInput): TemporalComparisonResult {
    const rangeStart = new Date(input.rangeStart);
    const currentDate = new Date(input.currentDate);
    const normalizedInput = { ...input, rangeStart, currentDate };
    const baselineDate = resolveBaselineDate(normalizedInput);
    const linkIds = new Map<any, string>();
    input.links.forEach((link, index) => linkIds.set(link, getTemporalLinkKey(link, index)));

    const baseline = buildSnapshot(normalizedInput, baselineDate, linkIds);
    const current = buildSnapshot(normalizedInput, currentDate, linkIds);
    const baselineLinkIds = new Set(baseline.links.map(link => link.id));
    const newNodeIds = new Set(Array.from(current.nodeIds).filter(id => !baseline.nodeIds.has(id)));
    const newLinkIds = new Set(current.links.filter(link => !baselineLinkIds.has(link.id)).map(link => link.id));

    const clusterChanges: TemporalClusterChange[] = [];
    current.components.forEach((nodeIds, currentComponentIndex) => {
        const baselineComponentIds = new Set<number>();
        nodeIds.forEach(nodeId => {
            const componentId = baseline.componentByNodeId.get(nodeId);
            if (componentId !== undefined) baselineComponentIds.add(componentId);
        });
        const componentNodeIds = new Set(nodeIds);
        const componentNewLinks = current.links.filter(link => (
            newLinkIds.has(link.id)
            && componentNodeIds.has(link.source)
            && componentNodeIds.has(link.target)
        ));
        const componentNewNodes = nodeIds.filter(nodeId => newNodeIds.has(nodeId));
        const type: TemporalClusterChangeType | null = baselineComponentIds.size >= 2
            ? 'merge'
            : (baselineComponentIds.size === 1 && (componentNewNodes.length > 0 || componentNewLinks.length > 0))
                ? 'expansion'
                : null;

        if (type) {
            clusterChanges.push({
                id: `temporal-cluster-${currentComponentIndex}`,
                type,
                nodeIds,
                baselineClusterCount: baselineComponentIds.size,
                currentNodeCount: nodeIds.length,
                newNodeCount: componentNewNodes.length,
                newLinkCount: componentNewLinks.length
            });
        }
    });

    const createdBridgeIds = findMergeFormingLinkIds(normalizedInput, baseline, current, newLinkIds);

    const incidentToNewLink = new Set<string>();
    current.links.forEach(link => {
        if (!newLinkIds.has(link.id)) return;
        incidentToNewLink.add(link.source);
        incidentToNewLink.add(link.target);
    });

    const fadeContext = input.fadeUnchangedContext !== false;
    const nodeStatusById: Record<string, TemporalNodeChangeStatus> = {};
    current.nodeIds.forEach(nodeId => {
        nodeStatusById[nodeId] = newNodeIds.has(nodeId)
            ? 'new'
            : incidentToNewLink.has(nodeId)
                ? 'changed'
                : fadeContext ? 'historical' : 'unchanged';
    });

    const linkStatusById: Record<string, TemporalLinkChangeStatus> = {};
    current.links.forEach(link => {
        linkStatusById[link.id] = createdBridgeIds.has(link.id)
            ? 'bridge'
            : newLinkIds.has(link.id)
                ? 'new'
                : fadeContext ? 'historical' : 'unchanged';
    });

    return {
        baselineDate,
        currentDate,
        baselineNodeIds: Array.from(baseline.nodeIds),
        currentNodeIds: Array.from(current.nodeIds),
        baselineLinkIds: Array.from(baselineLinkIds),
        currentLinkIds: current.links.map(link => link.id),
        nodeStatusById,
        linkStatusById,
        clusterChanges,
        summary: {
            newCases: newNodeIds.size,
            newLinks: newLinkIds.size,
            expandedClusters: clusterChanges.filter(change => change.type === 'expansion').length,
            mergedClusters: clusterChanges.filter(change => change.type === 'merge').length,
            createdBridges: createdBridgeIds.size
        }
    };
}

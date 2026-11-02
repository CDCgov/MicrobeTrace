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

function findBridgeLinkIds(snapshot: TemporalGraphSnapshot): Set<string> {
    const adjacency = new Map<string, Array<{ nodeId: string; linkId: string }>>();
    snapshot.nodeIds.forEach(nodeId => adjacency.set(nodeId, []));
    snapshot.links.forEach(link => {
        adjacency.get(link.source)?.push({ nodeId: link.target, linkId: link.id });
        adjacency.get(link.target)?.push({ nodeId: link.source, linkId: link.id });
    });

    const discovery = new Map<string, number>();
    const low = new Map<string, number>();
    const bridges = new Set<string>();
    let sequence = 0;

    const visit = (nodeId: string, parentLinkId: string | null) => {
        sequence += 1;
        discovery.set(nodeId, sequence);
        low.set(nodeId, sequence);

        adjacency.get(nodeId)?.forEach(neighbor => {
            if (neighbor.linkId === parentLinkId) return;
            if (!discovery.has(neighbor.nodeId)) {
                visit(neighbor.nodeId, neighbor.linkId);
                low.set(nodeId, Math.min(low.get(nodeId) as number, low.get(neighbor.nodeId) as number));
                if ((low.get(neighbor.nodeId) as number) > (discovery.get(nodeId) as number)) {
                    bridges.add(neighbor.linkId);
                }
            } else {
                low.set(nodeId, Math.min(low.get(nodeId) as number, discovery.get(neighbor.nodeId) as number));
            }
        });
    };

    snapshot.nodeIds.forEach(nodeId => {
        if (!discovery.has(nodeId)) visit(nodeId, null);
    });
    return bridges;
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
    const graphBridgeIds = findBridgeLinkIds(current);

    const clusterChanges: TemporalClusterChange[] = [];
    const mergedComponentIds = new Set<number>();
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

        if (type === 'merge') mergedComponentIds.add(currentComponentIndex);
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

    const createdBridgeIds = new Set(current.links
        .filter(link => newLinkIds.has(link.id) && graphBridgeIds.has(link.id))
        .filter(link => {
            const componentId = current.componentByNodeId.get(link.source);
            return componentId !== undefined && mergedComponentIds.has(componentId);
        })
        .map(link => link.id));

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

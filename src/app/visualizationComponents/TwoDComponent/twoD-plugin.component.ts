import { createNetworkCytoscapeStyles } from '../shared/network-cytoscape-styles';
import { setNetworkNeighborHover } from '../shared/network-neighbor-hover';
import { getNetworkNodeImage } from '@app/contactTraceCommonServices/network-node-appearance';
import { Injector, Component, Output, OnChanges, SimpleChange, EventEmitter, OnInit, AfterViewInit, ViewChild, ElementRef, ChangeDetectorRef, OnDestroy, Inject, ChangeDetectionStrategy } from '@angular/core';
import { AppComponentBase } from '@shared/common/app-component-base';
import { EventManager } from '@angular/platform-browser';
import { CommonService, DISTANCE_CONTROLS_UNAVAILABLE_MESSAGE } from '../../contactTraceCommonServices/common.service';
import { getNetworkLinkExtremities, hasVisibleNetworkLinkDistance, scaleNetworkValue } from '@app/contactTraceCommonServices/network-link-presentation';
import * as d3 from 'd3';
import { Clipboard } from '@angular/cdk/clipboard';
import { SelectItem } from 'primeng/api';
import { DialogSettings } from '../../helperClasses/dialogSettings';
import { MicobeTraceNextPluginEvents } from '../../helperClasses/interfaces';
import * as _ from 'lodash';
//import { CustomShapes } from '@app/helperClasses/customShapes';
import { BaseComponentDirective } from '@app/base-component.directive';
import { saveSvgAsPng } from 'save-svg-as-png';
import { ComponentContainer } from 'golden-layout';
import { GraphData } from './data';
import { getCustomNodeShapeData, getCustomNodeShapeVectorData, getMixedNodeShapeDataUri, isCustomNodeShape as isCustomNodeIconShape, resolveNodeShapeCytoscapeShape as resolveCustomNodeIconCytoscapeShape, resolveNodeShapeForNode, resolveNodeShapeKey } from '@app/contactTraceCommonServices/node-shapes';
import type cytoscape from 'cytoscape';
import type { Core, Style } from 'cytoscape';
import { layoutClustersBySize } from './cluster-size-layout';
import { layoutSparseDisconnectedComponents } from './sparse-component-layout';
import { layoutClusterForces, type ClusterMemberLayout } from './cluster-force-layout';
import { Subject, Subscription, takeUntil } from 'rxjs';
//import fcose from 'cytoscape-fcose';
import * as d3f from 'd3-force';
import { CommonStoreService } from '@app/contactTraceCommonServices/common-store.services';
import { ExportService, ExportOptions } from '@app/contactTraceCommonServices/export.service';
import { NgZone } from '@angular/core'; 
import {
    StyleKeyTableAlphaRequest,
    StyleKeyTableColorChange,
    StyleKeyTableColumnNameChange,
    StyleKeyTableRow,
    StyleKeyTableRowNameChange,
    StyleKeyTableSortColumn
} from '../KeyTablesComponent/style-key-table.component';
import { showColorTransparencyPicker } from '../KeyTablesComponent/color-transparency-picker';
import { buildThresholdConnectedComponents } from '@app/contactTraceCommonServices/threshold-analysis';
import {
    buildThresholdSensitivityModel,
    buildThresholdStabilityReport,
    compareThresholds,
    nearestThresholdOptionIndex,
    type ThresholdSensitivityComparison,
    type ThresholdSensitivityModel,
    type ThresholdStabilityReport
} from '@app/contactTraceCommonServices/threshold-sensitivity';
import {
    getTemporalLinkKey,
    type TemporalNodeChangeStatus
} from '@app/contactTraceCommonServices/temporal-comparison';
import { buildPieChartPathSlices, buildPieChartSlicesWithSegmentedFills, buildPieChartSvgDataUri, getCollapsedAggregateBorderWidth, getCollapsedAggregateMinimumRenderedSize, PieChartSlice } from '@app/contactTraceCommonServices/pie-chart-utils';
import { buildCanonicalNodeColorCounts } from '@app/contactTraceCommonServices/color-mapping.service';
import {
    applyNetworkNodeCompositionSegments,
    buildNetworkNodeVisualFeatures,
    hasMixedValueDonut,
    hasNetworkNodeVisualFeatures,
    type NetworkNodeFeatureFields,
    type NetworkNodeVisualFeatures
} from '@app/contactTraceCommonServices/network-node-features';
import { createGlobalSettingsDialogRequest, GlobalSettingsDialogRequest } from '@app/helperClasses/globalSettingsDialogRequest';
import {
    canCreateWebGL2Context,
    resolveNetworkRendererMode,
    shouldUseTableOnlyCanvasFallback,
    type NetworkRendererMode
} from './network-renderer-comparison';
import {
    assignSigmaOverviewPositions,
    selectSigmaLayoutBackbone,
    shouldComputeSigmaInitialLayout,
    SigmaNetworkRendererAdapter,
    THRESHOLD_SENSITIVITY_ADDED_COLOR,
    THRESHOLD_SENSITIVITY_CHANGED_COLOR,
    THRESHOLD_SENSITIVITY_REMOVED_COLOR,
    type NetworkThresholdSensitivityOverlay,
    type SigmaEdgeDetailMode,
    type SigmaNodeShape,
    type SigmaPocRenderSummary
} from './sigma-network-renderer.adapter';
import {
    normalizeNetworkRendererViewState,
    type NetworkRendererViewState
} from './network-renderer-view-state';
import {
    captureNetworkRendererComposite,
    type NetworkRendererCompositeExport
} from './network-renderer-export';
import { ConnectionEvidenceService } from '@app/contactTraceCommonServices/connection-evidence.service';
import {
    ConnectionEvidenceConfig,
    ConnectionEvidenceExplanation
} from '@app/contactTraceCommonServices/connection-evidence.model';

interface CustomNodeSvgExportReplacement {
    exportHeight: number;
    exportWidth: number;
    exportX: number;
    exportY: number;
    fillColor: string;
    fillPath: string;
    path: string;
    strokeColor: string;
    strokeWidth: number;
    width: number;
    height: number;
}

type PolygonColorTableDisplayMode = 'Show' | 'Dock' | 'Hide';
type TwoDNetworkLayout = 'force-directed' | 'order-by-size';

interface CollapsedAggregatePositionAnchor {
    id: string;
    memberIds: Set<string>;
    position: { x: number; y: number };
}

interface TwoDViewportBoundingBox {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
}

interface CollapsedPieSvgExportReplacement {
    borderColor: string;
    borderOpacity: number;
    borderWidth: number;
    exportHeight: number;
    exportWidth: number;
    exportX: number;
    exportY: number;
    slices: PieChartSlice[];
}

@Component({
    selector: 'TwoDComponent',
    templateUrl: './twoD-plugin.component.html',
    styleUrls: ['./twoD-plugin.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: false
})
export class TwoDComponent extends BaseComponentDirective implements OnInit, AfterViewInit, MicobeTraceNextPluginEvents, OnDestroy {
    @Output() DisplayGlobalSettingsDialogEvent = new EventEmitter<GlobalSettingsDialogRequest>();

    // Reference to the Cytoscape container
    @ViewChild('cy', { static: false }) cyContainer: ElementRef;
    @ViewChild('sigmaNetwork', { static: false }) sigmaContainer: ElementRef;
    @ViewChild('exportContainer') exportContainer: ElementRef;
    @ViewChild('polygonColorTable') polygonColorTable!: ElementRef;
    @ViewChild('networkStats') networkStatisticsTable!: ElementRef;

    // Cytoscape core instance
    cy: Core;
    readonly requestedRendererMode: NetworkRendererMode = typeof window !== 'undefined'
        ? resolveNetworkRendererMode(window.location.href)
        : 'sigma';
    readonly sigmaRequested = this.requestedRendererMode === 'sigma';
    sigmaActive = this.sigmaRequested
        && typeof document !== 'undefined'
        && canCreateWebGL2Context(document);
    sigmaFallbackReason: string | null = this.sigmaRequested && !this.sigmaActive
        ? 'The accelerated network display is unavailable; using compatibility mode.'
        : null;
    canvasFallbackSuppressed = false;
    sigmaRecoveryMessage: string | null = null;
    sigmaLoading = false;
    sigmaLoadingMessage = 'Preparing the network';
    showAllLinksConfirmation = false;
    pendingSigmaEdgeDetailMode: SigmaEdgeDetailMode | null = null;
    private sigmaAllLinksPreviousMode: SigmaEdgeDetailMode = 'detail';
    private confirmedAllLinksSignature: string | null = null;
    sigmaClusterLayoutSummary: Awaited<ReturnType<typeof layoutClusterForces>> | null = null;
    rendererAccessibleFeatureSummary = 'No renderer feature data is available.';
    rendererAccessibleFeatureItems: Array<{
        id: string;
        description: string;
        selected: boolean;
    }> = [];
    rendererKeyboardFocusedNodeId: string | null = null;
    rendererKeyboardLiveStatus = 'Use the arrow keys to move through network nodes. Press Enter to select a node and Escape to clear selection.';
    sigmaSummary: SigmaPocRenderSummary = {
        residentNodeCount: 0,
        residentLinkCount: 0,
        drawnLinkCount: 0,
        groupHullCount: 0,
        edgeDetailMode: 'overview',
        edgeStride: 1
    };
    private sigmaRenderer: SigmaNetworkRendererAdapter | null = null;
    private sigmaRendering = false;
    private sigmaRenderQueued = false;
    private sigmaRenderTimer: ReturnType<typeof setTimeout> | null = null;
    private sigmaViewInitialized = false;
    private sigmaSettingsReady = false;
    private sigmaViewSettingsGeneration = -1;
    private sigmaLayoutRequested = false;
    private sigmaViewFitting = false;
    private sigmaViewFitGeneration = 0;
    private sigmaStyleRefreshQueued = false;
    private sigmaStylesCaptured = false;
    private sigmaMemberLayouts = new Map<string, ClusterMemberLayout>();
    sigmaLayoutDiagnostics: { simulatedClusters: number; reusedClusters: number; simulatedNodes: number; memberTicks: number } | null = null;
    private sigmaRecoveryInProgress = false;
    private readonly sigmaLayoutGroupByNodeId = new Map<string, string>();
    private readonly sigmaManuallyPositionedNodeIds = new Set<string>();
    private sigmaLayoutDataGeneration = -1;
    private cytoscapeFactoryPromise: Promise<typeof cytoscape> | null = null;
    private rendererViewStateTimer: ReturnType<typeof setTimeout> | null = null;
    private containerResizeTimer: ReturnType<typeof setTimeout> | null = null;
    private containerShowTimer: ReturnType<typeof setTimeout> | null = null;
    vizLoaded = true;
    nodePositions: Map<string, { x: number; y: number }> = new Map();
    private forceDirectedLayoutSnapshot: Map<string, { x: number; y: number }> = new Map();
    private nodeDataById: Map<string, any> = new Map();
    data;
    pendingPartialUpdate = false;
    private partialUpdateGeneration = 0;
    rerenderTimeout: any;
    private isDestroyed = false;
    layoutParallelNodesPerColumn = 4;
    debugMode = false;
    overideTransparency = false;
    containerHeight = 800; // or any other number you want
    graphData: GraphData = {
        nodes: [],
        links: []
    };
    selectedNodeId = undefined;
    private readonly collapsedNodeIdPrefix = 'twod-collapse-';
    private collapsedAggregatePositionAnchors: CollapsedAggregatePositionAnchor[] = [];
    private timelineFinalCollapsedAggregatePositionAnchors: CollapsedAggregatePositionAnchor[] = [];
    private timelineFinalCollapsedLayoutReady = false;
    private timelineCompleteFitBoundingBox: TwoDViewportBoundingBox | null = null;
    private nodeCollapseShapeWarningConfirmed = false;
    private nodeCollapseShapeWarningPending = false;
    private nodeCollapseRefreshPending = false;
    private nodeCollapseRefreshScheduled = false;

    private readonly handleContainerResize = (): void => {
        if (this.containerResizeTimer) clearTimeout(this.containerResizeTimer);
        this.containerResizeTimer = setTimeout(() => {
            this.containerResizeTimer = null;
            if (this.isDestroyed) return;
            if (
                this.getNetworkLayout() === 'order-by-size'
                && !this.isTimelineFilteringActive()
                && !this.commonService.session.network.allPinned
            ) {
                this.applyOrderByClusterSizeLayout();
            } else {
                this.resizeActiveRenderer();
            }
        }, 200);
    };

    private readonly handleContainerHide = (): void => {
        if (this.isDestroyed) return;
        this.viewActive = false;
        this.cdref.detectChanges();
    };

    private readonly handleContainerShow = (): void => {
        if (this.isDestroyed) return;
        this.viewActive = true;
        this.cdref.detectChanges();
        if (this.containerShowTimer) clearTimeout(this.containerShowTimer);
        this.containerShowTimer = setTimeout(() => {
            this.containerShowTimer = null;
            if (this.isDestroyed) return;
            if (this.rerenderOnActive) {
                this._rerender();
                this.rerenderOnActive = false;
            }
            this.resizeActiveRenderer();
            this.commonService.onStatisticsChanged("Show");
            this.syncPolygonColorTableVisibility();
        }, 50);
    };

    private getPerformanceNow(): number {
        return typeof performance !== 'undefined' && performance.now
            ? performance.now()
            : Date.now();
    }

    private recordTwoDRenderTiming(name: string, startedAt: number, extra: Record<string, any> = {}) {
        this.commonService.recordPerformanceDuration(
            'render',
            name,
            this.getPerformanceNow() - startedAt,
            {
                view: '2D Network',
                ...extra
            }
        );
    }

    private hasFinitePosition(node: any): boolean {
        return Number.isFinite(Number(node?.x)) && Number.isFinite(Number(node?.y));
    }

    private getNodeLayoutSpacing(): number {
        return Math.max(48, Number(this.widgets?.['node-radius'] || 20) * 3);
    }

    private getNodeCollisionRadius(node: any): number {
        const aggregateRenderedSize = Number(node?.aggregateRenderedSize);
        const configuredNodeSize = Number(node?.nodeSize ?? this.widgets?.['node-radius']);
        const fallbackNodeSize = Number.isFinite(configuredNodeSize) && configuredNodeSize > 0
            ? configuredNodeSize
            : 20;
        const renderedDiameter = node?.isCollapsedAggregate === true
            && Number.isFinite(aggregateRenderedSize)
            && aggregateRenderedSize > 0
                ? aggregateRenderedSize
                : this.mapNodeSize(fallbackNodeSize);

        return (renderedDiameter / 2) + 6;
    }

    private applySparseDisconnectedComponentLayout(nodes: any[], links: any[]): void {
        const container = this.sigmaActive
            ? this.sigmaContainer?.nativeElement
            : this.cyContainer?.nativeElement;
        const bounds = container?.getBoundingClientRect?.();
        const result = layoutSparseDisconnectedComponents(
            nodes.map(node => {
                const radius = this.getNodeCollisionRadius(node);
                const x = Number(node.x);
                const y = Number(node.y);
                return {
                    id: this.getNodeId(node),
                    x,
                    y,
                    minX: x - radius,
                    minY: y - radius,
                    maxX: x + radius,
                    maxY: y + radius,
                };
            }),
            links.map(link => ({
                source: this.getLinkEndpointId(link.source),
                target: this.getLinkEndpointId(link.target),
            })),
            this.getNodeLayoutSpacing(),
            Number(bounds?.width) || 1280,
            Number(bounds?.height) || 720,
        );
        if (!result.applied) return;

        nodes.forEach(node => {
            const position = result.positions.get(this.getNodeId(node));
            if (!position) return;
            Object.assign(node, position, { vx: 0, vy: 0 });
        });
    }

    private assignNoLinkGridPositions(nodes: any[], force: boolean = false): void {
        if (!nodes || nodes.length === 0) return;

        const largestCollisionDiameter = nodes.reduce(
            (largest, node) => Math.max(largest, this.getNodeCollisionRadius(node) * 2),
            0
        );
        const spacing = Math.max(this.getNodeLayoutSpacing(), largestCollisionDiameter);
        const columns = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));

        nodes.forEach((node, index) => {
            if (!force && this.hasFinitePosition(node)) return;

            node.x = (index % columns) * spacing;
            node.y = Math.floor(index / columns) * spacing;
            node.vx = 0;
            node.vy = 0;
        });
    }

    private getCytoscapeNodeById(): Map<string, cytoscape.NodeSingular> {
        const nodesById = new Map<string, cytoscape.NodeSingular>();
        if (!this.cy) return nodesById;

        this.cy.nodes().forEach(node => {
            nodesById.set(node.id(), node);
        });

        return nodesById;
    }

    private syncVisibleNodePositionsFromCy(nodes: any[] = this.commonService.getVisibleNodes()): void {
        const nodesById = this.getCytoscapeNodeById();

        nodes.forEach(node => {
            const id = node.id || node._id;
            const currentNode = nodesById.get(id);
            if (currentNode) {
                node.x = currentNode.position('x');
                node.y = currentNode.position('y');
            }
        });
    }

    private cacheNodeDataById(nodes: any[]): void {
        this.nodeDataById = new Map();
        (nodes || []).forEach(node => {
            const id = `${node.id || node._id}`;
            if (id) this.nodeDataById.set(id, node);
        });
    }

    private getFullNodeDataForCyNode(node: cytoscape.NodeSingular): any {
        const cachedNode = this.nodeDataById.get(node.id());
        if (!cachedNode) return node.data();

        return {
            ...cachedNode,
            ...node.data()
        };
    }

    private getCyNodeDataValue(node: cytoscape.NodeSingular, field: string): any {
        const cyValue = node.data(field);
        if (cyValue !== undefined) return cyValue;

        const fullNode = this.getFullNodeDataForCyNode(node);
        return fullNode ? fullNode[field] : undefined;
    }

    private normalizeGroupingValue(value: any): string | null {
        const groupValue = Array.isArray(value) ? value[0] : value;

        if (groupValue === undefined || groupValue === null) {
            return null;
        }

        const normalizedGroup = `${groupValue}`.trim();
        if (!normalizedGroup) {
            return null;
        }

        if (normalizedGroup.toLowerCase() === 'null') {
            return null;
        }

        return normalizedGroup;
    }

    private getCyNodeGroupingKey(node: cytoscape.NodeSingular, field: string): string | null {
        return this.normalizeGroupingValue(this.getCyNodeDataValue(node, field));
    }

    private getActiveNodeGroupingField(): string | null {
        if (this.widgets?.['polygons-show'] !== true) {
            return null;
        }

        const groupingField = String(this.widgets?.['polygons-foci'] || '').trim();
        return groupingField && groupingField !== 'None' ? groupingField : null;
    }

    private syncSigmaPolygonGroups(nodes: any[], groupingField: string | null): void {
        if (!groupingField) {
            this.commonService.temp.polygonGroups = [];
            return;
        }

        const groupMap = new Map<string, string[]>();
        (nodes || []).forEach(node => {
            const group = this.normalizeGroupingValue(node?.[groupingField]);
            if (group === null) return;

            if (!groupMap.has(group)) {
                groupMap.set(group, []);
            }
            groupMap.get(group)?.push(this.getNodeId(node));
        });

        const groupedNodeCount = Array.from(groupMap.values())
            .reduce((sum, nodeIds) => sum + nodeIds.length, 0);
        if (this.shouldSkipSingletonClusterGroups(groupingField, groupMap.size, groupedNodeCount)) {
            this.commonService.temp.polygonGroups = [];
            return;
        }

        this.commonService.temp.polygonGroups = Array.from(groupMap.entries())
            .map(([key, values], index) => ({ key, index, values }));
        this.commonService.createPolygonColorMap();
    }

    private isRenderedLayoutNode(node: cytoscape.NodeSingular): boolean {
        return !node.hasClass('parent')
            && node.children().length === 0
            && !node.hasClass('hidden');
    }

    private getRenderedLayoutLinks(): Array<{ source: string; target: string }> {
        if (!this.cy) return [];

        const renderedNodeIds = new Set(
            this.cy.nodes()
                .filter((node: any) => this.isRenderedLayoutNode(node as cytoscape.NodeSingular))
                .map(node => node.id())
        );

        return this.cy.edges()
            .filter((edge: any) => (
                !edge.hasClass('hidden')
                && renderedNodeIds.has(edge.source().id())
                && renderedNodeIds.has(edge.target().id())
            ))
            .map((edge: any) => ({
                source: edge.source().id(),
                target: edge.target().id()
            }));
    }

    private cacheCollapsedAggregatePositions(): void {
        if (!this.cy) return;

        const positionAnchors: CollapsedAggregatePositionAnchor[] = [];
        this.cy.nodes()
            .filter((node: any) => (
                this.isRenderedLayoutNode(node as cytoscape.NodeSingular)
                && node.data('isCollapsedAggregate') === true
            ))
            .forEach((node: any) => {
                const currentPosition = node.position();
                const position = {
                    x: Number(currentPosition?.x),
                    y: Number(currentPosition?.y)
                };
                if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
                    return;
                }

                this.nodePositions.set(node.id(), position);
                const memberIds = new Set<string>(
                    (node.data('collapsedMemberIds') || []).map((memberId: any) => String(memberId))
                );
                if (memberIds.size > 0) {
                    positionAnchors.push({
                        id: node.id(),
                        memberIds,
                        position
                    });
                }
            });

        this.collapsedAggregatePositionAnchors = positionAnchors;
    }

    private getCollapsedAggregatePosition(
        memberIds: any[],
        anchors: CollapsedAggregatePositionAnchor[]
    ): { x: number; y: number } | undefined {
        if (!memberIds?.length || anchors.length === 0) {
            return undefined;
        }

        const normalizedMemberIds = new Set(memberIds.map(memberId => String(memberId)));
        let bestAnchor: CollapsedAggregatePositionAnchor | undefined;
        let bestOverlap = 0;

        anchors.forEach(anchor => {
            let overlap = 0;
            anchor.memberIds.forEach(memberId => {
                if (normalizedMemberIds.has(memberId)) overlap++;
            });

            if (
                overlap > bestOverlap
                || (overlap === bestOverlap && overlap > 0 && anchor.id < (bestAnchor?.id || ''))
            ) {
                bestAnchor = anchor;
                bestOverlap = overlap;
            }
        });

        return bestAnchor && bestOverlap > 0
            ? { ...bestAnchor.position }
            : undefined;
    }

    private buildCollapsedAggregatePositionAnchors(nodes: any[]): CollapsedAggregatePositionAnchor[] {
        return (nodes || []).reduce((anchors, node) => {
            if (node?.isCollapsedAggregate !== true) {
                return anchors;
            }

            const x = Number(node.x);
            const y = Number(node.y);
            const memberIds = new Set<string>(
                (node.collapsedMemberIds || []).map((memberId: any) => String(memberId))
            );
            if (!Number.isFinite(x) || !Number.isFinite(y) || memberIds.size === 0) {
                return anchors;
            }

            anchors.push({
                id: this.getNodeId(node),
                memberIds,
                position: { x, y }
            });
            return anchors;
        }, [] as CollapsedAggregatePositionAnchor[]);
    }

    private clearTimelineFinalCollapsedAggregatePositions(): void {
        this.timelineFinalCollapsedAggregatePositionAnchors = [];
        this.timelineFinalCollapsedLayoutReady = false;
    }

    private isCytoscapeNodeMetadataValue(value: any): boolean {
        if (value === undefined) return false;
        if (value === null) return true;

        const valueType = typeof value;
        if (valueType === 'string' || valueType === 'number' || valueType === 'boolean') {
            return true;
        }

        return Array.isArray(value) && value.length <= 25 && value.every(item => {
            const itemType = typeof item;
            return item == null || itemType === 'string' || itemType === 'number' || itemType === 'boolean';
        });
    }

    private getCytoscapeNodeMetadata(node: any): Record<string, any> {
        const metadata: Record<string, any> = {};

        this.commonService.getStyleableNodeFields().forEach(field => {
            const value = node?.[field];
            if (this.isCytoscapeNodeMetadataValue(value)) {
                metadata[field] = value;
            }
        });

        return metadata;
    }

    private buildCytoscapeNodeData(node: any, shapeKey: string, parent: any): any {
        const mixedColorImageCoversShape = !!node.mixedColorImage
            && this.mixedColorImageShouldCoverShape(shapeKey);
        return {
            ...this.getCytoscapeNodeMetadata(node),
            id: node.id,
            _id: node._id,
            index: node.index,
            cluster: node.cluster,
            group: node.group,
            parent,
            x: node.x,
            y: node.y,
            visible: node.visible,
            selected: node.selected,
            temporalChangeStatus: node.temporalChangeStatus,
            degree: node.degree,
            label: node.label,
            isCollapsedAggregate: node.isCollapsedAggregate,
            collapsedMemberIds: node.collapsedMemberIds,
            totalCount: node.totalCount,
            counts: node.counts,
            meanInternalDistance: node.meanInternalDistance,
            internalDistancePairCount: node.internalDistancePairCount,
            nodeSize: node.nodeSize,
            aggregateRenderedSize: node.aggregateRenderedSize,
            nodeColor: node.nodeColor,
            bgOpacity: node.bgOpacity,
            mixedColorImage: node.mixedColorImage,
            mixedColorImageCoversShape,
            pieBackgroundImage: node.pieBackgroundImage,
            borderWidth: node.borderWidth,
            borderColor: '#000000',
            selectedBorderColor: this.widgets['selected-color'],
            fontSize: this.getNodeFontSize(node),
            shape: resolveCustomNodeIconCytoscapeShape(shapeKey),
            shapeKey,
            ...getCustomNodeShapeData(shapeKey, node.nodeColor)
        };
    }

    private mixedColorImageShouldCoverShape(shapeKey: string): boolean {
        const normalizedShapeKey = resolveNodeShapeKey(shapeKey);
        return normalizedShapeKey === 'star' || normalizedShapeKey === 'vee';
    }

    private getMixedColorNodeImage(
        node: any, shapeKey: string, fillColor: string, fillOpacity: number,
        renderedSize?: number, strokeColor = '#000000',
        strokeWidth = Number(this.widgets['node-border-width'])
    ): string | undefined {
        return getNetworkNodeImage(
            shapeKey, fillColor, fillOpacity, strokeColor, strokeWidth,
            renderedSize ?? this.mapNodeSize(Number(node?.nodeSize ?? this.widgets['node-radius'])),
            this.commonService.getNodeFillStyle(node).segments, !this.sigmaActive
        );
    }

    private setMixedColorNodeImageData(
        node: cytoscape.NodeSingular,
        fullNode: any,
        shapeKey: string,
        fillColor: string,
        fillOpacity: number,
        renderedSize?: number
    ): void {
        const mixedColorImage = this.getMixedColorNodeImage(fullNode, shapeKey, fillColor, fillOpacity, renderedSize);
        if (mixedColorImage) {
            node.data('mixedColorImage', mixedColorImage);
            node.data('mixedColorImageCoversShape', this.mixedColorImageShouldCoverShape(shapeKey));
        } else {
            node.removeData('mixedColorImage');
            node.removeData('mixedColorImageCoversShape');
        }
    }

    private yieldToBrowser(): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, 0));
    }

    private shouldChunkLargeNoLinkLayout(): boolean {
        return this.isNoLinkGraph() && !!this.cy && this.cy.nodes().length > 5000;
    }

    private isNoLinkGraph(): boolean {
        return (this.commonService.session.data.links || []).length === 0;
    }

    private shouldSkipSingletonClusterGroups(foci: string, groupCount: number, childCount: number): boolean {
        return this.isNoLinkGraph()
            && foci === 'cluster'
            && childCount > 1000
            && groupCount === childCount;
    }

    private async applyNoLinkGroupedLayout(foci: string): Promise<void> {
        if (!this.cy) return;

        const layoutStart = this.getPerformanceNow();
        const childNodes = this.cy.nodes()
            .filter((node: any) => this.isRenderedLayoutNode(node as cytoscape.NodeSingular))
            .toArray();

        if (childNodes.length === 0) return;

        const groupMap = new Map<string, cytoscape.NodeSingular[]>();
        childNodes.forEach((node: cytoscape.NodeSingular) => {
            const group = this.getCyNodeGroupingKey(node as cytoscape.NodeSingular, foci) ?? '__ungrouped__';

            if (!groupMap.has(group)) groupMap.set(group, []);
            groupMap.get(group).push(node);
        });

        const groups = Array.from(groupMap.entries()).map(([key, values]) => ({ key, values }));
        const spacing = Math.max(
            this.getNodeLayoutSpacing(),
            childNodes.reduce(
                (largest, node) => Math.max(largest, this.getNodeCollisionRadius(node.data()) * 2),
                0
            )
        );
        const groupColumns = Math.max(1, Math.ceil(Math.sqrt(groups.length)));
        const groupLayouts = groups.map(group => {
            const columns = Math.max(1, Math.ceil(Math.sqrt(group.values.length)));
            return {
                columns,
                rows: Math.max(1, Math.ceil(group.values.length / columns))
            };
        });
        const cellWidth = (Math.max(...groupLayouts.map(layout => layout.columns), 1) + 3) * spacing;
        const cellHeight = (Math.max(...groupLayouts.map(layout => layout.rows), 1) + 3) * spacing;

        const positionUpdates: Array<{ node: cytoscape.NodeSingular; x: number; y: number }> = [];
        groups.forEach((group, groupIndex) => {
            const layout = groupLayouts[groupIndex];
            const groupColumn = groupIndex % groupColumns;
            const groupRow = Math.floor(groupIndex / groupColumns);
            const originX = groupColumn * cellWidth;
            const originY = groupRow * cellHeight;
            const offsetX = ((cellWidth - (layout.columns - 1) * spacing) / 2);
            const offsetY = ((cellHeight - (layout.rows - 1) * spacing) / 2);

            group.values.forEach((node, nodeIndex) => {
                positionUpdates.push({
                    node,
                    x: originX + offsetX + (nodeIndex % layout.columns) * spacing,
                    y: originY + offsetY + Math.floor(nodeIndex / layout.columns) * spacing
                });
            });
        });

        const chunkSize = positionUpdates.length;
        for (let i = 0; i < positionUpdates.length; i += chunkSize) {
            const chunk = positionUpdates.slice(i, i + chunkSize);
            this.cy.batch(() => {
                chunk.forEach(update => {
                    update.node.position({ x: update.x, y: update.y });
                });
            });
            if (i + chunkSize < positionUpdates.length) {
                await this.yieldToBrowser();
            }
        }

        this.syncVisibleNodePositionsFromCy();
        this.fit();
        this.recordTwoDRenderTiming('twoDNoLinkGroupedLayout', layoutStart, {
            groups: groups.length,
            nodes: childNodes.length,
            foci
        });
    }

    linkMin: number = 3;
    linkMax: number = 27;
    linkScale: any;
    visLinks: any;
    linkMid: number = 1

    nodeMin: number = 3;
    nodeMax: number = 27;
    nodeScale: d3.ScaleLinear<number, number> = d3.scaleLinear().domain([0, 1]).range([0, 1]);    
    visNodes: any;
    nodeMid: number = 1;

    // TODO determine if this is needed anymore after transition to cytoscape
    autoFit: boolean = true;

    ShowNetworkAttributes: boolean = false;
    ShowStatistics: boolean = true;
    Show2DExportPane: boolean = false;
    Show2DSettingsPane: boolean = false;
    IsDataAvailable: boolean = false;

    widgets: object;
    halfWidth: any = null;
    halfHeight: any = null;
    transform: any = null;
    force: any = null;
    radToDeg: any = (180 / Math.PI);
    selected: any = null;
    zoom: any = null;
    FieldList: SelectItem[] = [];
    ToolTipFieldList: SelectItem[] = [];
    LinkToolTipList: SelectItem[] = [];
    EvidenceLinkFieldList: SelectItem[] = [];
    EvidenceNodeFieldList: SelectItem[] = [];
    connectionEvidenceConfig: ConnectionEvidenceConfig;
    selectedConnectionEvidence: ConnectionEvidenceExplanation | null = null;
    private selectedConnectionLink: any = null;

    ctrlPressed: boolean = false;
    dragging: boolean = false;

    isLoading: boolean = true;
    viewActive: boolean = true;

    //Polygon Tab
    SelectedPolygonLabelVariable: string = "None";
    SelectedPolygonColorVariable: string = "None";
    SelectedPolygonLabelOrientationVariable: 'Right' | 'Left' | 'Top' | 'Bottom' | 'Middle' = 'Top';
    SelectedPolygonLabelSizeVariable: number = 0.0;
    SelectedPolygonGatherValue: number = 0.0;
    CenterPolygonVariable: string = "None";
    SelectedPolygonLabelShowVariable: string = "Hide";
    SelectedPolygonColorShowVariable: string = "Hide";
    SelectedPolygonColorTableShowVariable: string = "Hide";

    OrientationOptions: object = [
        { label: 'Middle', value: 'Middle'},
        { label: 'Top', value: 'Top'},
        { label: 'Bottom', value: 'Bottom'},
        { label: 'Left', value: 'Left'},
        { label: 'Right', value: 'Right'},
    ]
    // Node Tab    
    SelectedNodeLabelOrientationVariable: 'Right' | 'Left' | 'Top' | 'Bottom' | 'Middle' = 'Middle';
    SelectedNodeLabelVariable: string = "None";
    SelectedNodeTooltipVariable: any = "None";
    SelectedNodeRadiusVariable: string = "None";
    SelectedNodeRadiusSizeVariable: number = 50;
    SelectedNodeCollapseTypeVariable: boolean = false;
    SelectedNodeCollapseThresholdDisplayedVariable: number = 0;
    SelectedNodeCollapseMetricLabel: string = 'TN93';
    NodeCollapseThresholdMinDisplayed: number = 0;
    NodeCollapseThresholdMaxDisplayed: number = 1;
    NodeCollapseThresholdStepDisplayed: number | 'any' = 'any';
    NodeCollapseThresholdIncrementDisplayed: number = 0.001;

    SelectedNetworkTableTypeVariable: PolygonColorTableDisplayMode = "Dock";
    polygonColorRows: StyleKeyTableRow[] = [];
    polygonColorTableHeaders = { value: '', count: 'Count', frequency: 'Frequency' };

    // Link Tab
    SelectedLinkTooltipVariable: any = "None";
    SelectedLinkLabelVariable: string = "None";
    SelectedLinkDecimalVariable: number = 3;
    SelectedLinkTransparencyVariable: any = 1;
    SelectedLinkWidthByVariable: string = "None";
    SelectedLinkWidthMax: number = 27;
    SelectedLinkWidthMin: number = 3;

    ReciprocalTypes: any = [
        { label: 'Reciprocal', value: 'Reciprocal' },
        { label: 'Non-Reciprocal', value: 'Non-Reciprocal' }
    ];
    SelectedLinkReciprocalTypeVariable: string = "Reciprocal";

    SelectedLinkWidthVariable: any = 0;
    SelectedLinkLengthVariable: any = 50;
    ArrowTypes: any = [
        { label: 'Hide', value: 'Hide' },
        { label: 'Show', value: 'Show' }
    ];

    hideShowOptions: any = [
        { label: 'Show', value: true },
        { label: 'Hide', value: false }
    ];

    readonly polygonColorTableOptions: { label: string; value: PolygonColorTableDisplayMode }[] = [
        { label: 'Show', value: 'Show' },
        { label: 'Dock', value: 'Dock' },
        { label: 'Hide', value: 'Hide' }
    ];

    hideShowOptionsString: any = [
        { label: 'Show', value: 'Show' },
        { label: 'Hide', value: 'Hide' }
    ];
    SelectedLinkArrowTypeVariable: string = "Hide";

    SelectedLinkBidirectionalTypeVariable: string = "Hide";

    // Network 
    NeighborTypes: any = [
        { label: 'Normal', value: 'Normal' },
        { label: 'Highlighted', value: 'Highlighted' }
    ];
    SelectedNetworkNeighborTypeVariable: string = "Normal";

    SelectedNetworkGridLineTypeVariable: string = "Hide";

    get NetworkLayoutOptions(): { label: string; value: TwoDNetworkLayout }[] {
        return [
            { label: 'Force directed', value: 'force-directed' },
            { label: 'Order clusters by size', value: 'order-by-size' },
        ];
    }
    SelectedNetworkLayoutVariable: TwoDNetworkLayout = 'force-directed';

    SelecetedNetworkLinkStrengthVariable: any = 0.123;
    SelectedNetworkExportFilenameVariable: string = "";

    NetworkExportFileTypeList: any = [
        { label: 'png', value: 'png' },
        { label: 'jpeg', value: 'jpeg' },
        { label: 'webp', value: 'webp' },
        { label: 'svg', value: 'svg' }
    ];

    rerenderOnActive: boolean = false;

    SelectedNetworkExportFileTypeListVariable: string = "png";
    SelectedNetworkExportScaleVariable: any = 1;
    SelectedNetworkExportQualityVariable: any = 0.92;
    CalculatedResolution: string;

    SelectedNodeLabelSizeVariable: any = 16;

    public nodeBorderWidth = 2.0;

    ShowAdvancedExport: boolean = true;
    isPolygonColorTableDocked: boolean = false;

    PolygonColorTableWrapperDialogSettings: DialogSettings = new DialogSettings('#polygon-color-table-wrapper', false);

    Node2DNetworkExportDialogSettings: DialogSettings = new DialogSettings('#network-settings-pane', false);

    ContextSelectedNodeAttributes: { attribute: string, value: string }[] = [];
    private contextMenuNodeId: string | null = null;

    // TODO see if needed after transition to cytoscape
    // zoomScaleExtent: [number, number] = [0.005, 5]; // Minimum zoom of 0.1 and maximum zoom of 2

    //private customShapes: CustomShapes = new CustomShapes();
    //private symbolTableWrapper: HTMLElement | null = null;
    //private linkColorTableWrapper: HTMLElement | null = null;
    //private nodeColorTableWrapper: HTMLElement | null = null;

    private isExportClosed: boolean = false;
    /* XXXXXnot sure if this boolean is necessary; currently exportWork2 is used and does not use isExporting XXXXX */
    public isExporting: boolean = false;

    isMac: boolean = navigator.userAgent.toUpperCase().indexOf('MAC') >= 0;
    thresholdSubscription: any;
    threshold: number;
    private pendingThresholdIncreaseRelayout = false;
    private preserveLayoutForNextThresholdUpdate = false;
    hasDistanceDataAvailable = false;
    readonly distanceControlsUnavailableMessage = DISTANCE_CONTROLS_UNAVAILABLE_MESSAGE;
    thresholdSensitivityActive = false;
    thresholdSensitivityApplying = false;
    thresholdSensitivityOptions: number[] = [];
    thresholdSensitivityPreviewIndex = 0;
    thresholdSensitivityRangeStartIndex = 0;
    thresholdSensitivityRangeEndIndex = 0;
    thresholdSensitivityBaseline = 0;
    thresholdSensitivityMetric = 'distance';
    thresholdSensitivityDistanceMetric = 'snps';
    thresholdSensitivityCohortSize = 0;
    thresholdSensitivityComparison: ThresholdSensitivityComparison | null = null;
    thresholdSensitivityReport: ThresholdStabilityReport | null = null;
    thresholdSensitivityOverlayTruncated = false;
    private thresholdSensitivityModel: ThresholdSensitivityModel | null = null;
    private thresholdSensitivityFrame: number | null = null;
    private thresholdSensitivityRequestedPreviewIndex = 0;
    private thresholdSensitivityFrozenPositions = new Map<string, { x: number; y: number }>();
    private thresholdSensitivityFrozenViewState: NetworkRendererViewState | null = null;
    /** The current layout is only the placeholder grid used while no links exist. */
    private layoutUsedNoLinkGrid = false;
    networkUpdatedSubscription: any;
    settingsLoadedSubscription: any;
    private styleFileSub: any;
    constructor(injector: Injector,
        private eventManager: EventManager,
        public commonService: CommonService,
        @Inject(BaseComponentDirective.GoldenLayoutContainerInjectionToken) private container: ComponentContainer,
        elRef: ElementRef,
        private cdref: ChangeDetectorRef,
        private clipboard: Clipboard,
        private store: CommonStoreService,
        private exportService: ExportService,
        private zone: NgZone,
        private connectionEvidenceService: ConnectionEvidenceService
    ) {

        super(elRef.nativeElement);

        // this.setExpanded(this.mainSite);

        this.widgets = this.commonService.session.style.widgets;
        this.connectionEvidenceConfig = this.connectionEvidenceService.ensureSessionConfig(this.commonService.session);
        this.ensureNodeCollapseWidgetDefaults();
        this.ensureNetworkLayoutWidgetDefault();

        this.container.on('resize', this.handleContainerResize);
        this.container.on('hide', this.handleContainerHide);
        this.container.on('show', this.handleContainerShow);

        this.widgets['node-symbol'] = this.mapPreviousShapeNameToCurrent(this.widgets['node-symbol']);

    }

    private destroy$ = new Subject<void>();

    private loadCytoscapeRenderer(): Promise<typeof cytoscape> {
        if (!this.cytoscapeFactoryPromise) {
            this.cytoscapeFactoryPromise = Promise.all([
                import('cytoscape'),
                import('cytoscape-svg')
            ]).then(([cytoscapeModule, svgModule]) => {
                const cytoscapeFactory = (cytoscapeModule as any).default || cytoscapeModule;
                const svgExtension = (svgModule as any).default || svgModule;
                cytoscapeFactory.use(svgExtension);
                return cytoscapeFactory;
            });
        }

        return this.cytoscapeFactoryPromise;
    }

    public getRendererViewState(): NetworkRendererViewState | null {
        if (this.sigmaActive) return this.sigmaRenderer?.getViewState() || null;
        if (!this.cy || !this.cyContainer?.nativeElement) return null;

        const bounds = this.cyContainer.nativeElement.getBoundingClientRect();
        const zoom = this.cy.zoom();
        const pan = this.cy.pan();
        if (!Number.isFinite(zoom) || zoom <= 0 || bounds.width <= 0 || bounds.height <= 0) {
            return null;
        }

        return {
            centerX: (bounds.width / 2 - pan.x) / zoom,
            centerY: (bounds.height / 2 - pan.y) / zoom,
            graphUnitsPerPixel: 1 / zoom,
            edgeDetailMode: this.resolveSavedSigmaEdgeDetailMode()
        };
    }

    public isRendererReady(): boolean {
        if (this.sigmaActive) {
            return Boolean(this.sigmaRenderer && this.sigmaSettingsReady && !this.sigmaLoading && !this.sigmaRendering
                && !this.sigmaRenderQueued && !this.sigmaLayoutRequested && !this.sigmaViewFitting
                && !this.sigmaStyleRefreshQueued);
        }
        return Boolean(this.cy && !(typeof this.cy.destroyed === 'function' && this.cy.destroyed()));
    }

    public setRendererViewState(stateValue: NetworkRendererViewState, persist = true): void {
        const state = normalizeNetworkRendererViewState(stateValue);
        if (!state) return;

        if (this.sigmaActive) {
            this.sigmaRenderer?.setViewState(state);
        } else if (this.cy && this.cyContainer?.nativeElement) {
            const bounds = this.cyContainer.nativeElement.getBoundingClientRect();
            const zoom = 1 / state.graphUnitsPerPixel;
            this.cy.zoom(zoom);
            this.cy.pan({
                x: bounds.width / 2 - state.centerX * zoom,
                y: bounds.height / 2 - state.centerY * zoom
            });
        }

        this.widgets['network-edge-detail-mode'] = state.edgeDetailMode;
        if (persist) this.persistRendererViewState(state);
    }

    private resolveSavedSigmaEdgeDetailMode(): SigmaEdgeDetailMode {
        const mode = this.widgets?.['network-edge-detail-mode'];
        return mode === 'detail' || mode === 'all' ? mode : 'overview';
    }

    private restoreRendererViewState(): boolean {
        const state = normalizeNetworkRendererViewState(
            (this.commonService.session?.meta as any)?.rendererViewState
        );
        if (!state) return false;
        if (this.sigmaActive ? !this.sigmaRenderer : !this.cy) return false;
        this.setRendererViewState(state, false);
        return true;
    }

    private cancelRendererViewStatePersistence(): void {
        if (this.rendererViewStateTimer) clearTimeout(this.rendererViewStateTimer);
        this.rendererViewStateTimer = null;
    }

    private persistRendererViewState(stateValue?: NetworkRendererViewState | null): void {
        // An explicit change supersedes camera updates still waiting to save.
        this.cancelRendererViewStatePersistence();
        const state = normalizeNetworkRendererViewState(stateValue || this.getRendererViewState());
        if (!state) return;
        const sessionMeta = this.commonService.session.meta as any;
        sessionMeta.rendererViewState = state;
        this.widgets['network-edge-detail-mode'] = state.edgeDetailMode;
    }

    public flushRendererViewStatePersistence(): void {
        this.persistRendererViewState();
    }

    private scheduleRendererViewStatePersistence(): void {
        this.cancelRendererViewStatePersistence();
        this.rendererViewStateTimer = setTimeout(() => {
            this.rendererViewStateTimer = null;
            // Camera bounds can continue changing after the event that scheduled
            // this debounce. Persist the live final view, not that earlier snapshot.
            this.persistRendererViewState();
        }, 100);
    }

    private getNetworkNodeFeatureFields(): NetworkNodeFeatureFields {
        return {
            compositionField: String(this.widgets?.['node-color-variable'] || 'None')
        };
    }

    private buildRendererNodeFeatures(node: any): NetworkNodeVisualFeatures {
        const fields = this.getNetworkNodeFeatureFields();
        const features = buildNetworkNodeVisualFeatures(node, fields);
        const fillStyle = this.commonService.getNodeFillStyle(node);
        return applyNetworkNodeCompositionSegments(
            features,
            fields.compositionField,
            fillStyle.segments
        );
    }

    private summarizeRendererNodeFeatures(features: NetworkNodeVisualFeatures[]): {
        mixedValueDonutNodeCount: number;
    } {
        return {
            mixedValueDonutNodeCount: features.filter(feature => hasMixedValueDonut(feature)).length
        };
    }

    private updateRendererAccessibleFeatures(nodes: any[]): void {
        const featureRows = nodes.map(node => ({
            id: this.getNodeId(node),
            selected: node.selected === true,
            features: this.buildRendererNodeFeatures(node)
        }));
        const summary = this.summarizeRendererNodeFeatures(featureRows.map(row => row.features));
        this.rendererAccessibleFeatureSummary = [
            `${nodes.length} network nodes`,
            `${summary.mixedValueDonutNodeCount} mixed-value nodes`
        ].join('; ');
        this.rendererAccessibleFeatureItems = featureRows
            .filter(row => hasNetworkNodeVisualFeatures(row.features))
            .slice(0, 200)
            .map(row => ({
                id: row.id,
                description: row.features.accessibleLabel,
                selected: row.selected
            }));
    }

    private syncRendererAccessibleSelection(selectedIds: ReadonlySet<string>): void {
        this.rendererAccessibleFeatureItems = this.rendererAccessibleFeatureItems.map(item => ({
            ...item,
            selected: selectedIds.has(item.id)
        }));
    }

    private getRendererKeyboardNodeIds(): string[] {
        const ids = this.sigmaActive
            ? this.sigmaRenderer?.getNodeIds() || []
            : this.cy?.nodes(':visible')
                .filter(node => !node.isParent())
                .map(node => node.id()) || [];
        return ids.map(String).sort((left, right) => left.localeCompare(right));
    }

    private isRendererNodeSelected(nodeId: string): boolean {
        return this.sigmaActive
            ? Boolean(this.sigmaRenderer?.getSelectedNodeIds().includes(nodeId))
            : Boolean(this.cy?.getElementById(nodeId).selected());
    }

    private describeRendererKeyboardNode(nodeId: string): string {
        if (this.sigmaActive && this.sigmaRenderer?.getGraph().hasNode(nodeId)) {
            const attributes: any = this.sigmaRenderer.getGraph().getNodeAttributes(nodeId);
            const featureDescription = attributes.features?.accessibleLabel;
            return featureDescription
                ? `${attributes.label || nodeId}; ${featureDescription}`
                : String(attributes.label || nodeId);
        }
        const node = this.cy?.getElementById(nodeId);
        return node && !node.empty() ? String(node.data('label') || nodeId) : nodeId;
    }

    private focusRendererKeyboardNode(nodeId: string, announce = true): void {
        const nodeIds = this.getRendererKeyboardNodeIds();
        if (!nodeIds.includes(nodeId)) return;
        this.rendererKeyboardFocusedNodeId = nodeId;
        if (this.sigmaActive) {
            this.sigmaRenderer?.setKeyboardFocusedNode(nodeId);
        } else if (this.cy) {
            this.cy.elements().removeClass('renderer-keyboard-focus');
            this.cy.getElementById(nodeId).addClass('renderer-keyboard-focus');
        }
        if (announce) {
            const position = nodeIds.indexOf(nodeId) + 1;
            const selected = this.isRendererNodeSelected(nodeId) ? '; selected' : '';
            this.rendererKeyboardLiveStatus = `Node ${position} of ${nodeIds.length}: ${nodeId}; ${this.describeRendererKeyboardNode(nodeId)}${selected}.`;
        }
        this.cdref.markForCheck();
    }

    private clearRendererKeyboardFocus(): void {
        this.rendererKeyboardFocusedNodeId = null;
        this.rendererKeyboardLiveStatus = '';
        if (this.sigmaActive) {
            this.sigmaRenderer?.setKeyboardFocusedNode(null);
        } else if (this.cy) {
            this.cy.elements().removeClass('renderer-keyboard-focus');
        }
        this.cdref.markForCheck();
    }

    onRendererPointerInteraction(): void {
        // A pointer click can focus the tabindex-enabled network container.
        // Clear on both pointerdown and the resulting click so a renderer that
        // focuses its container during either phase cannot leave node 1 active.
        this.clearRendererKeyboardFocus();
    }

    onRendererKeyboardFocus(event?: FocusEvent): void {
        const target = event?.currentTarget;
        if (target instanceof HTMLElement && !target.matches(':focus-visible')) {
            this.clearRendererKeyboardFocus();
            return;
        }
        const nodeIds = this.getRendererKeyboardNodeIds();
        if (!nodeIds.length) return;
        this.focusRendererKeyboardNode(
            this.rendererKeyboardFocusedNodeId && nodeIds.includes(this.rendererKeyboardFocusedNodeId)
                ? this.rendererKeyboardFocusedNodeId
                : nodeIds[0]
        );
    }

    onRendererKeydown(event: KeyboardEvent): void {
        const nodeIds = this.getRendererKeyboardNodeIds();
        if (!nodeIds.length) return;
        const currentIndex = this.rendererKeyboardFocusedNodeId
            ? nodeIds.indexOf(this.rendererKeyboardFocusedNodeId)
            : -1;
        let targetIndex: number | null = null;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
            targetIndex = (Math.max(0, currentIndex) + 1) % nodeIds.length;
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
            targetIndex = (currentIndex <= 0 ? nodeIds.length : currentIndex) - 1;
        } else if (event.key === 'Home') {
            targetIndex = 0;
        } else if (event.key === 'End') {
            targetIndex = nodeIds.length - 1;
        }

        if (targetIndex !== null) {
            event.preventDefault();
            this.focusRendererKeyboardNode(nodeIds[targetIndex]);
            return;
        }

        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            const nodeId = this.rendererKeyboardFocusedNodeId || nodeIds[0];
            const shouldSelect = !this.isRendererNodeSelected(nodeId);
            if (this.sigmaActive) {
                const selectedIds = new Set(this.sigmaRenderer?.getSelectedNodeIds() || []);
                if (shouldSelect) selectedIds.add(nodeId);
                else selectedIds.delete(nodeId);
                this.sigmaRenderer?.selectNodes(selectedIds);
            } else {
                const node = this.cy?.getElementById(nodeId);
                if (shouldSelect) node?.select();
                else node?.unselect();
            }
            this.rendererKeyboardLiveStatus = `${nodeId} ${shouldSelect ? 'selected' : 'deselected'}.`;
            this.cdref.markForCheck();
            return;
        }

        if (event.key === 'Escape') {
            event.preventDefault();
            if (this.sigmaActive) this.sigmaRenderer?.clearSelection();
            else this.cy?.elements().unselect();
            this.rendererKeyboardLiveStatus = 'Network selection cleared.';
            this.cdref.markForCheck();
        }
    }

    public async exportRendererComposite(
        pixelRatio?: number,
        encodePng: boolean = true
    ): Promise<NetworkRendererCompositeExport> {
        const host = (this.sigmaActive
            ? this.sigmaContainer?.nativeElement
            : this.cyContainer?.nativeElement) as HTMLElement | undefined;
        if (!host) throw new Error('The active network renderer is not available for export.');

        let residentNodeCount = 0;
        let residentEdgeCount = 0;
        let drawnNodeCount = 0;
        let drawnEdgeCount = 0;
        let collapsedGroupIds: string[] = [];
        let featureSummary = {
            mixedValueDonutNodeCount: 0
        };

        if (this.sigmaActive && this.sigmaRenderer) {
            this.sigmaRenderer.refreshForExport();
            const graph = this.sigmaRenderer.getGraph();
            const displayGraph = this.sigmaRenderer.getDisplayGraph();
            const features: NetworkNodeVisualFeatures[] = [];
            graph.forEachNode((nodeId, attributes: any) => {
                features.push(attributes.features);
                if (attributes.raw?.raw?.isCollapsedAggregate === true) {
                    collapsedGroupIds.push(nodeId);
                }
            });
            featureSummary = this.summarizeRendererNodeFeatures(features);
            residentNodeCount = graph.order;
            residentEdgeCount = graph.size;
            drawnNodeCount = displayGraph.order;
            drawnEdgeCount = displayGraph.size;
        } else if (this.cy) {
            residentNodeCount = this.cy.nodes().length;
            residentEdgeCount = this.cy.edges().length;
            drawnNodeCount = this.cy.nodes(':visible').length;
            drawnEdgeCount = this.cy.edges(':visible').length;
            collapsedGroupIds = this.cy.nodes('[isCollapsedAggregate]').map(node => node.id());
        }

        return captureNetworkRendererComposite(host, {
            renderer: this.sigmaActive ? 'sigma' : 'cytoscape-canvas',
            residentNodeCount,
            residentEdgeCount,
            drawnNodeCount,
            drawnEdgeCount,
            collapsedGroupIds,
            ...featureSummary
        }, String(this.widgets?.['background-color'] || '#ffffff'), pixelRatio, encodePng);
    }

    private isCytoscapeContainerReady(): boolean {
        const element = (
            this.sigmaActive
                ? this.sigmaContainer?.nativeElement
                : this.cyContainer?.nativeElement
        ) as HTMLElement | undefined;
        if (!element) return false;

        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    }

    private isTimelineFilteringActive(): boolean {
        return this.commonService.session.style.widgets["timeline-date-field"] !== 'None';
    }

    private captureTimelineCompleteFitBoundingBox(): void {
        if (!this.cy || this.timelineCompleteFitBoundingBox || !this.isTimelineFilteringActive()) {
            return;
        }

        // The first timeline visibility event arrives while Cytoscape still contains
        // the complete, laid-out network. Preserve those bounds before the event
        // replaces the elements with the initial-date subset.
        const boundingBox = this.cy.nodes().boundingBox();
        const coordinates = [boundingBox.x1, boundingBox.y1, boundingBox.x2, boundingBox.y2];
        if (
            coordinates.every(coordinate => Number.isFinite(coordinate))
            && boundingBox.x2 > boundingBox.x1
            && boundingBox.y2 > boundingBox.y1
        ) {
            this.timelineCompleteFitBoundingBox = {
                x1: boundingBox.x1,
                y1: boundingBox.y1,
                x2: boundingBox.x2,
                y2: boundingBox.y2
            };
        }
    }

    private getLinkEndpointId(endpoint: any): string {
        if (endpoint && typeof endpoint === 'object') {
            return String(endpoint._id ?? endpoint.id ?? '');
        }

        return String(endpoint ?? '');
    }

    private getNodeId(node: any): string {
        const id = node?._id ?? node?.id ?? '';
        return typeof id === 'string' ? id : String(id);
    }

    private getCollapsedAggregateId(memberNodes: any[]): string {
        const memberSignature = JSON.stringify(
            memberNodes
                .map(node => this.getNodeId(node))
                .sort()
        );
        let primaryHash = 2166136261;
        let secondaryHash = 2246822507;

        for (let index = 0; index < memberSignature.length; index++) {
            const code = memberSignature.charCodeAt(index);
            primaryHash = Math.imul(primaryHash ^ code, 16777619);
            secondaryHash = Math.imul(secondaryHash ^ code, 1597334677);
        }

        return `${this.collapsedNodeIdPrefix}${memberNodes.length}-${(primaryHash >>> 0).toString(36)}-${(secondaryHash >>> 0).toString(36)}`;
    }

    private getTimelineCollapsedAggregatePosition(memberNodes: any[]): { x: number; y: number } | undefined {
        if (!this.isTimelineFilteringActive()) {
            return undefined;
        }

        const memberIds = memberNodes.map(node => this.getNodeId(node));
        return this.getCollapsedAggregatePosition(
            memberIds,
            this.timelineFinalCollapsedAggregatePositionAnchors
        ) || this.getCollapsedAggregatePosition(memberIds, this.collapsedAggregatePositionAnchors);
    }

    private getFinalTimelineNetworkDataForLayout(): { nodes: any[]; links: any[] } {
        const nodes = this.commonService.getVisibleNodesIgnoringTimeline(true) || [];
        const nodeIds = new Set(nodes.map(node => this.getNodeId(node)));
        const links = (this.commonService.getVisibleLinksIgnoringTimeline(true) || [])
            .filter(link => (
                nodeIds.has(this.getLinkEndpointId(link.source))
                && nodeIds.has(this.getLinkEndpointId(link.target))
            ));

        return { nodes, links };
    }

    private async refreshTimelineFinalCollapsedAggregatePositions(
        reuseCurrentLayoutIfFinal: boolean
    ): Promise<void> {
        this.clearTimelineFinalCollapsedAggregatePositions();
        if (!this.isTimelineFilteringActive() || !this.isNodeCollapseEnabled()) {
            return;
        }

        const layoutStart = this.getPerformanceNow();
        let finalNetworkData = this.getFinalTimelineNetworkDataForLayout();
        this.updateMinMaxNode(finalNetworkData.nodes);
        finalNetworkData.nodes.forEach(node => {
            node.nodeSize = Number(this.getNodeSize(node));
        });
        this.normalizeNetworkDataForCytoscape(finalNetworkData, false);
        finalNetworkData = this.applyNodeCollapseToNetworkData(finalNetworkData);
        this.normalizeNetworkDataForCytoscape(finalNetworkData, false);

        const finalAggregateIds = new Set(
            finalNetworkData.nodes
                .filter(node => node?.isCollapsedAggregate === true)
                .map(node => this.getNodeId(node))
        );
        const currentAnchorById = new Map(
            this.collapsedAggregatePositionAnchors.map(anchor => [anchor.id, anchor])
        );
        const currentLayoutIsFinal = reuseCurrentLayoutIfFinal
            && finalAggregateIds.size === this.collapsedAggregatePositionAnchors.length
            && Array.from(finalAggregateIds).every(aggregateId => currentAnchorById.has(aggregateId));

        if (currentLayoutIsFinal) {
            this.timelineFinalCollapsedAggregatePositionAnchors = Array.from(finalAggregateIds)
                .map(aggregateId => currentAnchorById.get(aggregateId))
                .filter((anchor): anchor is CollapsedAggregatePositionAnchor => !!anchor)
                .map(anchor => ({
                    id: anchor.id,
                    memberIds: new Set(anchor.memberIds),
                    position: { ...anchor.position }
                }));
            this.timelineFinalCollapsedLayoutReady = true;
            this.recordTwoDRenderTiming('twoDTimelineFinalCollapseLayout', layoutStart, {
                aggregates: this.timelineFinalCollapsedAggregatePositionAnchors.length,
                mode: 'reuse-current-final-layout'
            });
            return;
        }

        const finalLayout = await this.precomputePositionsWithD3(
            finalNetworkData.nodes,
            finalNetworkData.links,
            60,
            false
        );
        this.timelineFinalCollapsedAggregatePositionAnchors =
            this.buildCollapsedAggregatePositionAnchors(finalLayout.nodes);
        this.timelineFinalCollapsedAggregatePositionAnchors.forEach(anchor => {
            this.nodePositions.set(anchor.id, { ...anchor.position });
        });
        this.timelineFinalCollapsedLayoutReady = true;
        this.recordTwoDRenderTiming('twoDTimelineFinalCollapseLayout', layoutStart, {
            aggregates: this.timelineFinalCollapsedAggregatePositionAnchors.length,
            nodes: finalLayout.nodes.length,
            links: finalLayout.links.length,
            mode: 'precomputed-final-layout',
            ticks: 60,
            tickBatches: finalLayout.tickBatches,
            ticksPerYield: finalLayout.ticksPerYield
        });
    }

    private applyTimelineFinalCollapsedAggregatePositions(nodes: any[]): void {
        if (!this.isTimelineFilteringActive() || !this.timelineFinalCollapsedLayoutReady) {
            return;
        }

        (nodes || []).forEach(node => {
            if (node?.isCollapsedAggregate !== true) {
                return;
            }

            const position = this.getCollapsedAggregatePosition(
                node.collapsedMemberIds || [],
                this.timelineFinalCollapsedAggregatePositionAnchors
            );
            if (!position) {
                return;
            }

            node.x = position.x;
            node.y = position.y;
            node.vx = 0;
            node.vy = 0;
        });
    }

    private restoreTimelineFinalCollapsedAggregateCyPositions(): void {
        if (
            !this.cy
            || !this.isTimelineFilteringActive()
            || !this.timelineFinalCollapsedLayoutReady
        ) {
            return;
        }

        this.cy.batch(() => {
            this.cy.nodes()
                .filter((node: any) => node.data('isCollapsedAggregate') === true)
                .forEach((node: any) => {
                    const position = this.getCollapsedAggregatePosition(
                        node.data('collapsedMemberIds') || [],
                        this.timelineFinalCollapsedAggregatePositionAnchors
                    );
                    if (position) {
                        node.position(position);
                    }
                });
        });
        this.cacheCollapsedAggregatePositions();
    }

    private getNodeRenderPosition(node: any): { x: number; y: number } {
        const cachedPosition = this.nodePositions.get(this.getNodeId(node));
        const resolveCoordinate = (value: any, cachedValue: any): number => {
            const numericValue = Number(value);
            if (value !== null && value !== undefined && value !== '' && Number.isFinite(numericValue)) {
                return numericValue;
            }

            const numericCachedValue = Number(cachedValue);
            return Number.isFinite(numericCachedValue)
                ? numericCachedValue
                : Math.random() * 500;
        };

        return {
            x: resolveCoordinate(node?.x, cachedPosition?.x),
            y: resolveCoordinate(node?.y, cachedPosition?.y)
        };
    }

    private getSessionNetworkNodes(): any[] {
        const networkNodes = this.commonService.session?.network?.nodes;
        if (Array.isArray(networkNodes) && networkNodes.length > 0) {
            return networkNodes;
        }

        const filteredNodes = this.commonService.session?.data?.nodeFilteredValues;
        if (Array.isArray(filteredNodes) && filteredNodes.length > 0) {
            return filteredNodes;
        }

        const dataNodes = this.commonService.session?.data?.nodes;
        return Array.isArray(dataNodes) ? dataNodes : [];
    }

    private getSessionNetworkNodeByEndpoint(nodes: any[], endpoint: any): any {
        const endpointId = this.getLinkEndpointId(endpoint);
        return nodes.find(node => this.getNodeId(node) === endpointId);
    }

    private isNetworkRendering(): boolean {
        return this.commonService.session?.network?.rendering === true;
    }

    private setNetworkRendering(rendering: boolean): void {
        const network = this.commonService.session?.network;
        if (network) {
            network.rendering = rendering;
        }
    }

    private normalizeNetworkDataForCytoscape(
        networkData: { nodes: any[]; links: any[] },
        warnInvalidLinks = true
    ): Set<string> {
        networkData.nodes.forEach(node => {
            node.id = this.getNodeId(node);
        });

        const nodeIds = new Set(networkData.nodes.map(node => this.getNodeId(node)));

        networkData.links.forEach(link => {
            link.source = this.getLinkEndpointId(link.source);
            link.target = this.getLinkEndpointId(link.target);
        });

        if (warnInvalidLinks) {
            networkData.links.forEach(link => {
                if (!nodeIds.has(link.source)) {
                    console.warn('Link source not found in nodes:', link.source, link);
                }
                if (!nodeIds.has(link.target)) {
                    console.warn('Link target not found in nodes:', link.target, link);
                }
            });
        }

        return nodeIds;
    }

    private getVisibleNetworkDataForRender(filterLinksByVisibleNodes = this.isTimelineFilteringActive()) {
        const nodes = this.commonService.getVisibleNodes();
        let links = this.commonService.getVisibleLinks(true);

        if (filterLinksByVisibleNodes) {
            const visibleNodeIds = new Set(nodes.map(node => String(node._id ?? node.id ?? '')));
            links = links.filter(link =>
                visibleNodeIds.has(this.getLinkEndpointId(link.source)) &&
                visibleNodeIds.has(this.getLinkEndpointId(link.target))
            );
        }

        return { nodes, links };
    }

    private applyTemporalComparisonStatus(networkData: { nodes: any[]; links: any[] }): void {
        const comparison = this.commonService.getTemporalComparisonResult();
        if (!comparison || comparison.baselineDate.getTime() === comparison.currentDate.getTime()) {
            networkData.nodes.forEach(node => delete node.temporalChangeStatus);
            networkData.links.forEach(link => delete link.temporalChangeStatus);
            return;
        }

        const statusPriority: Record<TemporalNodeChangeStatus, number> = {
            unchanged: 0,
            historical: 1,
            changed: 2,
            new: 3
        };
        networkData.nodes.forEach(node => {
            const memberIds = node?.isCollapsedAggregate === true
                ? (node.collapsedMemberIds || []).map((memberId: any) => String(memberId))
                : [this.getNodeId(node)];
            node.temporalChangeStatus = memberIds
                .map((memberId: string) => comparison.nodeStatusById[memberId])
                .filter(Boolean)
                .sort((left, right) => statusPriority[right] - statusPriority[left])[0];
        });

        networkData.links.forEach((link, index) => {
            const comparisonKey = String(link?.temporalComparisonKey || getTemporalLinkKey(link, index));
            link.temporalComparisonKey = comparisonKey;
            link.temporalChangeStatus = comparison.linkStatusById[comparisonKey];
        });
    }

    private getSigmaGroupColor(group: string): string {
        try {
            return this.widgets['polygons-color-show']
                ? this.commonService.temp.style.polygonColorMap(group)
                : this.widgets['polygon-color'];
        } catch {
            return '#2563eb';
        }
    }

    private getSigmaGroupOpacity(group: string): number {
        try {
            const opacity = Number(this.commonService.temp.style.polygonAlphaMap(group));
            return Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
        } catch {
            return 1;
        }
    }

    private getSigmaGroupLabelPosition(): 'left' | 'right' | 'above' | 'below' | 'over' {
        switch (String(this.widgets['polygon-label-orientation'] || 'Top').toLowerCase()) {
            case 'left': return 'left';
            case 'right': return 'right';
            case 'bottom': return 'below';
            case 'middle':
            case 'center': return 'over';
            default: return 'above';
        }
    }

    private getSigmaNodeRadius(node: any): number {
        const aggregateDiameter = Number(node?.aggregateRenderedSize);
        const configuredSize = Number(node?.nodeSize ?? this.widgets['node-radius']);
        const renderedDiameter = node?.isCollapsedAggregate === true && Number.isFinite(aggregateDiameter)
            ? aggregateDiameter
            : this.mapNodeSize(Math.max(0, Math.min(100, Number.isFinite(configuredSize) ? configuredSize : 20)));
        return Math.max(2.5, renderedDiameter / 2);
    }

    private getSigmaLabelPosition(): 'left' | 'right' | 'above' | 'below' | 'over' {
        switch (String(this.widgets['node-label-orientation'] || 'Right').toLowerCase()) {
            case 'left': return 'left';
            case 'top': return 'above';
            case 'bottom': return 'below';
            case 'middle':
            case 'center': return 'over';
            default: return 'right';
        }
    }

    private getSigmaNodeShape(shapeKey: string): SigmaNodeShape {
        const resolvedShape = resolveNodeShapeKey(shapeKey);
        switch (resolvedShape) {
            case 'triangle':
                return 'triangle';
            case 'rectangle':
                return 'square';
            case 'diamond':
                return 'diamond';
            case 'rhomboid':
            case 'pentagon':
            case 'hexagon':
            case 'heptagon':
            case 'octagon':
            case 'star':
            case 'barrel':
            case 'tag':
            case 'vee':
                return resolvedShape;
            default: {
                const cytoscapeShape = resolveCustomNodeIconCytoscapeShape(shapeKey);
                if (cytoscapeShape.includes('triangle')) return 'triangle';
                if (cytoscapeShape.includes('diamond') || cytoscapeShape.includes('rhomboid')) return 'diamond';
                if (cytoscapeShape.includes('rectangle') || cytoscapeShape.includes('square') || cytoscapeShape === 'barrel') {
                    return 'square';
                }
                return 'circle';
            }
        }
    }

    private getSigmaLinkExtremities(link: any): { head: 'arrow' | 'none'; tail: 'arrow' | 'none' } {
        return getNetworkLinkExtremities(link, this.widgets['link-directed'], this.widgets['link-bidirectional']);
    }

    private syncSigmaSelection(selectedIds: ReadonlySet<string>): void {
        let selectionChanged = false;
        const syncNodes = (nodes: any[]) => {
            (nodes || []).forEach(node => {
                const selected = selectedIds.has(this.getNodeId(node));
                if (node.selected !== selected) {
                    node.selected = selected;
                    selectionChanged = true;
                }
            });
        };

        syncNodes(this.commonService.session.data.nodes);
        syncNodes(this.commonService.session.data.nodeFilteredValues);
        this.syncRendererAccessibleSelection(selectedIds);
        if (selectionChanged) {
            $(document).trigger('node-selected');
        }
    }

    private fallbackFromSigma(reason: string): void {
        if (!this.sigmaActive || this.isDestroyed) return;

        this.sigmaRenderer?.destroy();
        this.sigmaRenderer = null;
        this.sigmaActive = false;
        this.sigmaFallbackReason = reason;
        this.sigmaLoading = false;
        this.sigmaRendering = false;
        this.sigmaRenderQueued = false;
        this.setNetworkRendering(false);
        this.store.setNetworkRendered(false);
        this.cdref.detectChanges();
        setTimeout(() => this.onLoadNewData(), 0);
    }

    private suppressUnsafeCanvasFallbackIfNeeded(): boolean {
        if (!this.sigmaRequested || this.sigmaActive) {
            this.canvasFallbackSuppressed = false;
            return false;
        }

        const nodeCount = this.commonService.getVisibleNodes().length;
        const edgeCount = this.commonService.getVisibleLinks(true).length;
        const shouldSuppress = shouldUseTableOnlyCanvasFallback(nodeCount, edgeCount);
        this.canvasFallbackSuppressed = shouldSuppress;
        if (!shouldSuppress) return false;

        this.sigmaFallbackReason = [
            'The interactive network display could not be started.',
            `The ${nodeCount.toLocaleString()}-node, ${edgeCount.toLocaleString()}-link network is above the safe compatibility-display limit,`,
            'so the graph remains available through the data tables to protect browser stability.'
        ].join(' ');
        this.rendererAccessibleFeatureSummary = [
            `${nodeCount.toLocaleString()} network nodes`,
            `${edgeCount.toLocaleString()} network links`,
            'table-only Canvas safety mode'
        ].join('; ');
        this.setNetworkRendering(false);
        this.store.setNetworkRendered(true);
        this.cdref.markForCheck();
        return true;
    }

    private recoverSigmaWebglContext(): void {
        if (!this.sigmaRenderer || this.sigmaRecoveryInProgress || this.isDestroyed) return;
        this.sigmaRecoveryInProgress = true;
        const viewState = this.sigmaRenderer.getViewState();
        this.sigmaRecoveryMessage = 'Restoring the network display';
        this.cdref.markForCheck();

        setTimeout(() => {
            const recovered = this.sigmaRenderer?.recoverWebglContext() || false;
            if (recovered) {
                if (viewState) this.sigmaRenderer?.setViewState(viewState);
                this.sigmaRecoveryMessage = 'Network display restored.';
                this.sigmaSummary = this.sigmaRenderer?.getSummary() || this.sigmaSummary;
                this.sigmaRecoveryInProgress = false;
                this.cdref.markForCheck();
                return;
            }

            this.sigmaRecoveryInProgress = false;
            this.sigmaRecoveryMessage = null;
            this.fallbackFromSigma(
                'The accelerated network display could not be restored; continuing in compatibility mode.'
            );
        }, 0);
    }

    private scheduleSigmaRenderAfterSettings(): void {
        if (!this.sigmaActive || this.isDestroyed || !this.sigmaRenderQueued
            || !this.sigmaViewInitialized || !this.store.settingsLoadedValue
            || this.sigmaViewSettingsGeneration !== this.commonService.getDataLoadGeneration()
            || this.sigmaRenderTimer !== null) return;

        // Settings notifications and view initialization can request rendering in
        // the same turn. Start once they have all restored their saved values.
        this.sigmaRenderTimer = setTimeout(() => {
            this.sigmaRenderTimer = null;
            if (this.isDestroyed || !this.store.settingsLoadedValue
                || this.sigmaViewSettingsGeneration !== this.commonService.getDataLoadGeneration()) return;
            this.sigmaSettingsReady = true;
            void this.renderSigma(false);
        }, 0);
    }

    private async renderSigma(timelineTick = false): Promise<void> {
        if (!this.sigmaActive || this.isDestroyed) return;
        if (!this.sigmaSettingsReady || !this.store.settingsLoadedValue) {
            this.sigmaRenderQueued = true;
            this.scheduleSigmaRenderAfterSettings();
            return;
        }
        if (this.sigmaRendering) {
            this.sigmaRenderQueued = true;
            return;
        }
        if (!this.isCytoscapeContainerReady()) {
            if (this.viewActive) {
                setTimeout(() => void this.renderSigma(timelineTick), 50);
            } else {
                this.rerenderOnActive = true;
            }
            return;
        }

        const renderStartedAt = this.getPerformanceNow();
        if (this.sigmaRenderTimer !== null) clearTimeout(this.sigmaRenderTimer);
        this.sigmaRenderTimer = null;
        this.sigmaRenderQueued = false;
        this.sigmaRendering = true;
        this.sigmaStylesCaptured = false;
        this.sigmaLoading = true;
        this.sigmaLoadingMessage = 'Preparing the complete client-side graph';
        this.setNetworkRendering(true);
        this.store.setNetworkRendered(false);
        this.cdref.markForCheck();

        try {
            const dataGeneration = this.commonService.getDataLoadGeneration();
            if (dataGeneration !== this.sigmaLayoutDataGeneration) {
                this.sigmaManuallyPositionedNodeIds.clear();
                this.sigmaMemberLayouts.clear();
                this.sigmaLayoutDataGeneration = dataGeneration;
            }
            let networkData = this.getVisibleNetworkDataForRender(
                timelineTick || this.isTimelineFilteringActive()
            );
            this.normalizeNetworkDataForCytoscape(networkData, false);
            this.applyTemporalComparisonStatus(networkData);
            const sigmaGroupingNodes = networkData.nodes;
            networkData = this.applyNodeCollapseToNetworkData(networkData);
            this.normalizeNetworkDataForCytoscape(networkData, false);
            const nextAllLinksSignature = this.buildAllLinksConfirmationSignature(
                networkData.nodes.length,
                networkData.links.length
            );
            if (
                networkData.links.length > this.sigmaRecommendedAllLinksLimit
                && this.confirmedAllLinksSignature !== nextAllLinksSignature
                && this.sigmaRenderer?.getSummary().edgeDetailMode === 'all'
            ) {
                // A threshold, filter, or collapse change produced a new large
                // graph. Return to Detailed until the user confirms the new cost.
                this.sigmaRenderer.setEdgeDetailMode('detail');
                this.widgets['network-edge-detail-mode'] = 'detail';
            }
            this.applyTemporalComparisonStatus(networkData);

            networkData.nodes.forEach(node => {
                node.nodeSize = Number(this.getNodeSize(node));
                const currentPosition = this.nodePositions.get(this.getNodeId(node));
                if (currentPosition) {
                    Object.assign(node, currentPosition, { vx: 0, vy: 0 });
                }
            });

            const groupField = this.getActiveNodeGroupingField();
            const showGroupHulls = Boolean(groupField);
            this.syncSigmaPolygonGroups(sigmaGroupingNodes, groupField);
            const layoutBackbone = selectSigmaLayoutBackbone(networkData.links, 3);
            const preserveCommittedThresholdLayout = this.preserveLayoutForNextThresholdUpdate;
            const settleMergedClusters = !preserveCommittedThresholdLayout
                && this.pendingThresholdIncreaseRelayout
                && this.getNetworkLayout() === 'order-by-size'
                && !this.isTimelineFilteringActive();
            this.pendingThresholdIncreaseRelayout = false;
            const requestedLayout = this.sigmaLayoutRequested;
            const needsInitialLayout = requestedLayout || shouldComputeSigmaInitialLayout(
                Boolean(this.sigmaRenderer),
                this.layoutUsedNoLinkGrid,
                networkData.links.length,
                networkData.nodes.some(node => !this.hasFinitePosition(node))
            );
            this.sigmaLayoutRequested = false;
            const previousGraph = this.sigmaRenderer?.getGraph();
            const topologyChanged = previousGraph && !this.isTimelineFilteringActive() && (
                previousGraph.order !== networkData.nodes.length
                || previousGraph.size !== networkData.links.length
                || networkData.nodes.some(node => !previousGraph.hasNode(this.getNodeId(node)))
            );

            if ((needsInitialLayout || settleMergedClusters || (topologyChanged && !preserveCommittedThresholdLayout))
                && !this.commonService.session.network.allPinned) {
                this.sigmaLoadingMessage = 'Computing the network layout';
                if (networkData.links.length > 0) this.layoutUsedNoLinkGrid = false;
                this.cdref.markForCheck();
                const preserveCenters = networkData.nodes.every(node => this.nodePositions.has(this.getNodeId(node)));
                const ticks = networkData.nodes.length > 2500 ? 90 : 180;
                const geneticEdges = this.getNetworkLayout() === 'force-directed' && (!groupField || groupField === 'cluster')
                    ? await this.commonService.getClusterMergeLayoutEdges(sigmaGroupingNodes.map(node => this.getNodeId(node)))
                    : [];
                if (this.isDestroyed || !this.sigmaActive || !this.commonService.isCurrentDataLoad(dataGeneration)) return;
                const clusteredLayout = await layoutClusterForces(
                    networkData.nodes,
                    networkData.links,
                    layoutBackbone,
                    {
                        linkLength: Number(this.SelectedLinkLengthVariable) || 50,
                        nodeRadius: node => this.getNodeCollisionRadius(node),
                        groupBy: showGroupHulls ? node => this.normalizeGroupingValue(node[groupField]) : undefined,
                        preserveCenters,
                        geneticEdges,
                        anchoredNodeIds: this.sigmaManuallyPositionedNodeIds,
                        memberLayouts: this.sigmaMemberLayouts,
                        reuseMembers: !needsInitialLayout,
                        onSettled: diagnostics => { this.sigmaLayoutDiagnostics = diagnostics; },
                        ticks,
                        runTicks: (simulation, count) => this.runStoppedD3Ticks(
                            simulation, count, this.getD3TicksPerYield(networkData.nodes, layoutBackbone)
                        ),
                    }
                );
                this.sigmaClusterLayoutSummary = clusteredLayout;
                const overviewLayout = !clusteredLayout.applied && !preserveCenters
                    ? assignSigmaOverviewPositions(
                        networkData.nodes, networkData.links, showGroupHulls ? groupField : null,
                        Number(this.SelectedLinkLengthVariable) || 50
                    ) : { applied: false };
                if (!clusteredLayout.applied && !overviewLayout.applied) {
                    const layout = await this.precomputePositionsWithD3(
                        networkData.nodes,
                        layoutBackbone,
                        ticks,
                        !preserveCenters && !settleMergedClusters
                    );
                    networkData.nodes = layout.nodes;
                }
            }

            if (this.isDestroyed || !this.sigmaActive) return;

            this.applyTimelineFinalCollapsedAggregatePositions(networkData.nodes);
            networkData.nodes.forEach(node => {
                const nodeId = this.getNodeId(node);
                const position = this.getNodeRenderPosition(node);
                node.x = position.x;
                node.y = position.y;
                this.nodePositions.set(nodeId, position);
                if (node._sigmaLayoutGroup) {
                    this.sigmaLayoutGroupByNodeId.set(nodeId, String(node._sigmaLayoutGroup));
                }
            });
            this.setSigmaNodePositions(new Map(networkData.nodes.map(node => [
                this.getNodeId(node), { x: Number(node.x), y: Number(node.y) }
            ])));
            if (this.getNetworkLayout() === 'order-by-size'
                && !this.isTimelineFilteringActive()
                && !this.commonService.session.network.allPinned
                && !preserveCommittedThresholdLayout) {
                this.layoutSigmaClusters(networkData.nodes, networkData.links);
            }
            this.updateRendererAccessibleFeatures(networkData.nodes);

            this.sigmaStylesCaptured = true;
            const sigmaNodes = networkData.nodes.map(node => {
                const [color, opacity] = this.getNodeColor(node);
                const nodeId = this.getNodeId(node);
                const shapeKey = this.getNodeShape(node);
                const temporalChangeStatus = String(node.temporalChangeStatus || '');
                const borderColor = temporalChangeStatus === 'new'
                    ? '#f97316'
                    : temporalChangeStatus === 'changed' ? '#7c3aed' : String(node.borderColor || '#000000');
                const borderWidth = temporalChangeStatus === 'new'
                    ? Math.max(5, this.getNodeBorderWidth(node))
                    : temporalChangeStatus === 'changed'
                        ? Math.max(4, this.getNodeBorderWidth(node))
                        : this.getNodeBorderWidth(node);
                const size = this.getSigmaNodeRadius(node);
                const imageDataUri = node.pieBackgroundImage || this.getMixedColorNodeImage(
                    node,
                    shapeKey,
                    color,
                    opacity,
                    size * 2,
                    borderColor,
                    borderWidth
                );
                const group = groupField
                    ? this.normalizeGroupingValue(node[groupField])
                    : this.sigmaLayoutGroupByNodeId.get(nodeId) || null;
                return {
                    id: nodeId,
                    x: Number(node.x) || 0,
                    y: Number(node.y) || 0,
                    label: String(this.getNodeLabel(node)),
                    labelSize: Math.max(6, Number(this.widgets['node-label-size']) || 12),
                    labelPosition: this.getSigmaLabelPosition(),
                    shape: this.getSigmaNodeShape(shapeKey),
                    shapeKey,
                    iconVectorData: getCustomNodeShapeVectorData(shapeKey),
                    imageDataUri,
                    borderColor,
                    borderWidth,
                    color: String(color || '#2563eb'),
                    opacity: temporalChangeStatus === 'historical'
                        ? Math.min(0.2, Number.isFinite(Number(opacity)) ? Number(opacity) : 1)
                        : Number.isFinite(Number(opacity)) ? Number(opacity) : 1,
                    size,
                    selected: node.selected === true,
                    group,
                    groupColor: group ? this.getSigmaGroupColor(group) : undefined,
                    groupOpacity: group ? this.getSigmaGroupOpacity(group) : undefined,
                    features: this.buildRendererNodeFeatures(node),
                    raw: node
                };
            });
            const sigmaLinks = networkData.links.map((link, index) => {
                const originValues = Array.isArray(link?.origin) ? link.origin : [];
                const splitOriginLink = String(this.widgets['link-color-variable'] || '').toLowerCase() === 'origin'
                    && originValues.length > 1;
                const firstOriginLink = splitOriginLink
                    ? { ...link, origin: [originValues[0]], Origin: [originValues[0]] }
                    : link;
                const secondOriginLink = splitOriginLink
                    ? { ...link, origin: [originValues[1]], Origin: [originValues[1]] }
                    : null;
                const linkColor = this.getLinkColor(firstOriginLink);
                const overlayDashColor = secondOriginLink ? this.getLinkColor(secondOriginLink) : null;
                const temporalChangeStatus = String(link.temporalChangeStatus || '');
                const temporalOverlayColor = temporalChangeStatus === 'bridge'
                    ? '#7c3aed'
                    : temporalChangeStatus === 'new' ? '#0ea5e9' : null;
                const extremities = this.getSigmaLinkExtremities(link);
                return {
                    id: String(link.id ?? `${this.getLinkEndpointId(link.source)}--${this.getLinkEndpointId(link.target)}--${index}`),
                    source: this.getLinkEndpointId(link.source),
                    target: this.getLinkEndpointId(link.target),
                    color: String(linkColor.color || '#94a3b8'),
                    opacity: temporalChangeStatus === 'historical'
                        ? Math.min(0.14, Number.isFinite(Number(linkColor.opacity)) ? Number(linkColor.opacity) : 0.25)
                        : Number.isFinite(Number(linkColor.opacity))
                            ? Math.max(0, Math.min(1, Number(linkColor.opacity)))
                            : 0.25,
                    size: Math.max(0.25, Number(this.getLinkWidth(link)) || 0.75),
                    distance: Number.isFinite(Number(link.distance)) ? Number(link.distance) : undefined,
                    label: String(this.getLinkLabel(link).text || ''),
                    labelSize: Math.max(6, Number(this.widgets['link-label-size']) || 12),
                    overlayDashColor: overlayDashColor?.color,
                    overlayDashOpacity: overlayDashColor?.opacity,
                    changeOverlayColor: temporalOverlayColor || undefined,
                    changeOverlayOpacity: temporalOverlayColor ? 0.82 : undefined,
                    changeOverlayDashed: temporalChangeStatus === 'bridge',
                    ...extremities,
                    raw: link
                };
            });

            const creatingSigmaRenderer = !this.sigmaRenderer;
            if (!this.sigmaRenderer) {
                this.sigmaRenderer = new SigmaNetworkRendererAdapter(
                    this.sigmaContainer.nativeElement,
                    String(this.widgets['selected-color'] || '#ff2d55'),
                    {
                        onNodeSelectionChange: selectedIds => this.zone.run(() => {
                            this.syncSigmaSelection(selectedIds);
                        }),
                        onNodeHover: (node, event) => this.zone.run(() => {
                            if (node && event) this.showNodeTooltip(node.raw, event);
                            else this.hideTooltip();
                        }),
                        onEdgeHover: (link, event) => this.zone.run(() => {
                            if (link && event) this.showLinkTooltip(link.raw, event);
                            else this.hideTooltip();
                        }),
                        onEdgeClick: link => this.zone.run(() => {
                            this.openConnectionEvidence(link.raw);
                        }),
                        onNodeContextMenu: (node, event) => this.zone.run(() => {
                            if (node.raw?.isCollapsedAggregate === true) return;
                            this.showContextMenu(node.raw, event);
                        }),
                        onNodePositionChange: (nodeId, position) => this.zone.run(() => {
                            this.sigmaManuallyPositionedNodeIds.add(nodeId);
                            this.nodePositions.set(nodeId, position);
                            this.commonService.updateNodePosition(nodeId, position);
                        }),
                        onSummaryChange: summary => this.zone.run(() => {
                            this.sigmaSummary = summary;
                            this.cdref.markForCheck();
                        }),
                        onViewStateChange: () => this.zone.run(() => {
                            this.scheduleRendererViewStatePersistence();
                        }),
                        onWebglContextLost: () => this.zone.run(() => {
                            this.recoverSigmaWebglContext();
                        })
                    }
                );
            }

            this.sigmaRenderer.setSelectedColor(String(this.widgets['selected-color'] || '#ff2d55'));
            this.sigmaRenderer.render({
                nodes: sigmaNodes,
                links: sigmaLinks,
                showGroupHulls,
                showGroupLabels: this.widgets['polygons-label-show'] !== false,
                groupLabelSize: Number(this.widgets['polygons-label-size']) || 12,
                groupLabelPosition: this.getSigmaGroupLabelPosition(),
                edgeLabelSize: Number(this.widgets['link-label-size']) || 12
            }, Boolean(this.sigmaRenderer.getRenderer()));
            this.sigmaRenderer.setNodeDraggingEnabled(!this.commonService.session.network.allPinned);
            this.sigmaRenderer.setNeighborHighlighting(Boolean(this.widgets['node-highlight']));
            if (creatingSigmaRenderer) {
                if (
                    sigmaLinks.length > this.sigmaRecommendedAllLinksLimit
                    && this.confirmedAllLinksSignature !== nextAllLinksSignature
                ) {
                    this.widgets['network-edge-detail-mode'] = 'detail';
                    const rendererViewState = (this.commonService.session?.meta as any)?.rendererViewState;
                    if (rendererViewState?.edgeDetailMode === 'all') {
                        (this.commonService.session.meta as any).rendererViewState = {
                            ...rendererViewState,
                            edgeDetailMode: 'detail',
                        };
                    }
                }
                if (!this.restoreRendererViewState()) {
                    this.sigmaRenderer.setEdgeDetailMode(this.resolveSavedSigmaEdgeDetailMode());
                }
            }
            this.sigmaSummary = this.sigmaRenderer.getSummary();
            this.store.setNetworkRendered(true);
            this.store.setNetworkUpdated(false);
            this.setNetworkRendering(false);
            this.commonService.demoNetworkRendered = true;
            if (preserveCommittedThresholdLayout) this.preserveLayoutForNextThresholdUpdate = false;
            this.recordTwoDRenderTiming('twoDSigmaRender', renderStartedAt, {
                nodes: this.sigmaSummary.residentNodeCount,
                edges: this.sigmaSummary.residentLinkCount,
                drawnEdges: this.sigmaSummary.drawnLinkCount,
                layoutEdges: layoutBackbone.length
            });
        } catch (error) {
            console.error('Unable to render the network with Sigma.', error);
            this.fallbackFromSigma(
                'The accelerated network display could not start; using compatibility mode.'
            );
        } finally {
            this.sigmaLoading = false;
            this.sigmaRendering = false;
            this.cdref.markForCheck();
            if (this.sigmaRenderQueued && !this.isDestroyed && this.sigmaActive) {
                // Keep readiness false until the queued render actually starts.
                this.sigmaRenderTimer = setTimeout(() => {
                    this.sigmaRenderTimer = null;
                    this.sigmaRenderQueued = false;
                    void this.renderSigma(false);
                }, 0);
            }
        }
    }

    get sigmaRecommendedAllLinksLimit(): number {
        const guardrails = (this.commonService.session?.meta as any)?.guardrails || {};
        const configured = Number(
            guardrails.newickAllLinksRecommendedLimit ?? guardrails.newickVisibleLinkHardLimit
        );
        return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 100000;
    }

    get sigmaAllLinksExceedsRecommendedLimit(): boolean {
        return this.sigmaSummary.residentLinkCount > this.sigmaRecommendedAllLinksLimit;
    }

    get sigmaAllLinksLabel(): string {
        return this.isNodeCollapseEnabled() ? 'All group links' : 'All links';
    }

    get sigmaPriorDetailModeLabel(): string {
        return this.sigmaSummary.edgeDetailMode === 'overview' ? 'Overview' : 'Detailed';
    }

    private buildAllLinksConfirmationSignature(nodeCount: number, linkCount: number): string {
        return [
            nodeCount,
            linkCount,
            this.commonService.session?.style?.widgets?.['link-threshold'],
            this.isNodeCollapseEnabled(),
            this.getNodeCollapseThresholdRaw(),
        ].join('|');
    }

    private getAllLinksConfirmationSignature(): string {
        return this.buildAllLinksConfirmationSignature(
            this.sigmaSummary.residentNodeCount,
            this.sigmaSummary.residentLinkCount
        );
    }

    setSigmaEdgeDetailMode(mode: SigmaEdgeDetailMode): void {
        if (
            mode === 'all'
            && this.sigmaAllLinksExceedsRecommendedLimit
            && this.confirmedAllLinksSignature !== this.getAllLinksConfirmationSignature()
        ) {
            this.sigmaAllLinksPreviousMode = this.sigmaSummary.edgeDetailMode;
            this.pendingSigmaEdgeDetailMode = mode;
            this.showAllLinksConfirmation = true;
            this.cdref.markForCheck();
            return;
        }

        this.applySigmaEdgeDetailMode(mode);
    }

    confirmSigmaAllLinks(): void {
        if (this.pendingSigmaEdgeDetailMode !== 'all') return;
        this.showAllLinksConfirmation = false;
        this.pendingSigmaEdgeDetailMode = null;
        this.confirmedAllLinksSignature = this.getAllLinksConfirmationSignature();
        this.sigmaLoading = true;
        this.sigmaLoadingMessage = `Preparing ${this.sigmaSummary.residentLinkCount.toLocaleString()} links`;
        this.cdref.markForCheck();

        // Yield once so the warning dialog closes and the preparation state is
        // painted before Graphology builds the complete display projection.
        setTimeout(() => {
            if (this.isDestroyed || !this.sigmaActive) {
                this.sigmaLoading = false;
                this.cdref.markForCheck();
                return;
            }
            try {
                this.applySigmaEdgeDetailMode('all');
            } catch (error) {
                console.error('Unable to show all network links.', error);
                this.confirmedAllLinksSignature = null;
                try {
                    this.applySigmaEdgeDetailMode(this.sigmaAllLinksPreviousMode);
                } catch (recoveryError) {
                    console.error('Unable to restore the prior link detail level.', recoveryError);
                }
                this.sigmaRecoveryMessage = 'All links could not be displayed; keeping the prior link detail level.';
            } finally {
                this.sigmaLoading = false;
                this.cdref.markForCheck();
            }
        }, 0);
    }

    cancelSigmaAllLinks(): void {
        this.showAllLinksConfirmation = false;
        this.pendingSigmaEdgeDetailMode = null;
        this.cdref.markForCheck();
    }

    private applySigmaEdgeDetailMode(mode: SigmaEdgeDetailMode): void {
        this.sigmaRenderer?.setEdgeDetailMode(mode);
        this.sigmaSummary = this.sigmaRenderer?.getSummary() || this.sigmaSummary;
        this.sigmaRecoveryMessage = null;
        this.widgets['network-edge-detail-mode'] = mode;
        this.persistRendererViewState();
        this.cdref.markForCheck();
    }

    private refreshSigmaForStyleChange(recomputeLayout = false): boolean {
        if (!this.sigmaActive) return false;
        if (recomputeLayout) {
            this.captureSigmaNodePositions();
            this.sigmaRenderer?.destroy();
            this.sigmaRenderer = null;
            this.sigmaLayoutGroupByNodeId.clear();
        }
        // Color-domain updates and networkUpdated$ can arrive in the same turn.
        // Let the full network update start first; its final style pass then
        // includes these changes without building the same graph twice.
        if (recomputeLayout) {
            void this.renderSigma(false);
        } else if (!this.sigmaRendering) {
            // Start an idle style refresh immediately. Most style-only renders
            // complete synchronously, keeping the public settings handlers and
            // renderer attributes in lockstep for exports and accessibility.
            void this.renderSigma(false);
        } else if (!this.sigmaStyleRefreshQueued) {
            this.sigmaStyleRefreshQueued = true;
            queueMicrotask(() => {
                this.sigmaStyleRefreshQueued = false;
                if (!this.sigmaRendering || this.sigmaStylesCaptured) void this.renderSigma(false);
            });
        }
        return true;
    }

    private ensureNodeCollapseWidgetDefaults(): void {
        const sessionWidgets = this.commonService.session?.style?.widgets;
        if (sessionWidgets) {
            this.widgets = sessionWidgets;
        }
        if (!this.widgets) return;
        if (this.widgets['network-node-collapse-enabled'] === undefined || this.widgets['network-node-collapse-enabled'] === null) {
            this.widgets['network-node-collapse-enabled'] = false;
        }
        if (!Number.isFinite(Number(this.widgets['network-node-collapse-threshold']))) {
            this.widgets['network-node-collapse-threshold'] = 0;
        }
        if (!['overview', 'detail', 'all'].includes(this.widgets['network-edge-detail-mode'])) {
            this.widgets['network-edge-detail-mode'] = 'overview';
        }
    }

    private ensureNetworkLayoutWidgetDefault(): void {
        const sessionWidgets = this.commonService.session?.style?.widgets;
        if (sessionWidgets) {
            this.widgets = sessionWidgets;
        }
        if (!this.widgets) return;

        const layout = this.widgets['network-layout'];
        if (layout !== 'force-directed' && layout !== 'order-by-size') {
            this.widgets['network-layout'] = 'force-directed';
        }
    }

    private getNetworkLayout(): TwoDNetworkLayout {
        return this.widgets?.['network-layout'] === 'order-by-size'
            ? 'order-by-size'
            : 'force-directed';
    }

    private getNodeCollapseMetric(): string {
        return String(this.widgets?.['link-sort-variable'] || this.widgets?.['default-distance-metric'] || 'distance');
    }

    private getNodeCollapseMetricLabel(metric: string): string {
        const normalizedMetric = String(metric || 'distance').toLowerCase();
        const effectiveMetric = normalizedMetric === 'distance'
            ? String(this.widgets?.['default-distance-metric'] || 'distance').toLowerCase()
            : normalizedMetric;

        if (
            effectiveMetric === 'tn93'
            && String(this.widgets?.['tn93-distance-display-format'] || 'decimal').toLowerCase() === 'percentage'
        ) {
            return 'TN93 (%)';
        }

        return this.commonService.titleize(effectiveMetric);
    }

    private getNodeCollapseThresholdRaw(): number {
        this.ensureNodeCollapseWidgetDefaults();
        return Number(this.widgets['network-node-collapse-threshold']);
    }

    private isNodeCollapseEnabled(): boolean {
        this.ensureNodeCollapseWidgetDefaults();
        return this.widgets['network-node-collapse-enabled'] === true;
    }

    private getNumericMetricValue(link: any, metric: string): number | null {
        const raw = link?.[metric];
        if (typeof raw === 'number') {
            return Number.isFinite(raw) ? raw : null;
        }

        if (typeof raw === 'string' && raw.trim().length > 0) {
            const parsed = Number(raw);
            return Number.isFinite(parsed) ? parsed : null;
        }

        return null;
    }

    private getNumericNodeCollapseDistanceValue(link: any, metric: string): number | null {
        const primaryValue = this.getNumericMetricValue(link, metric);
        if (primaryValue !== null) {
            return primaryValue;
        }

        const selectedMetric = String(this.widgets?.['default-distance-metric'] || '').toLowerCase();
        return selectedMetric !== metric
            ? this.getNumericMetricValue(link, selectedMetric)
            : null;
    }

    private isNodeCollapseDistanceLink(link: any, metric: string): boolean {
        if (link?.hasDistance !== true || this.getNumericNodeCollapseDistanceValue(link, metric) === null) {
            return false;
        }

        const distanceOrigins = this.commonService.getLinkDistanceOrigins?.(link) || [];
        if (distanceOrigins.length > 0) {
            return true;
        }

        const origins = Array.isArray(link?.origin) ? link.origin : [];
        return origins.some((origin: any) => String(origin || '').toLowerCase().includes('distance'));
    }

    private getNodeCollapseDistanceLinks(nodeIds: Set<string>, metric: string): any[] {
        return (this.commonService.session.data.links || []).reduce((acc, link) => {
            const source = this.getLinkEndpointId(link.source);
            const target = this.getLinkEndpointId(link.target);
            const value = this.getNumericNodeCollapseDistanceValue(link, metric);

            if (
                nodeIds.has(source)
                && nodeIds.has(target)
                && this.isNodeCollapseDistanceLink(link, metric)
                && value !== null
            ) {
                acc.push(link[metric] === value ? link : { ...link, [metric]: value });
            }

            return acc;
        }, [] as any[]);
    }

    private updateNodeCollapseThresholdDisplayBounds(): void {
        this.ensureNodeCollapseWidgetDefaults();
        const metric = this.getNodeCollapseMetric();
        const nodeIds = new Set((this.commonService.session.data.nodes || []).map(node => this.getNodeId(node)));
        const values = this.getNodeCollapseDistanceLinks(nodeIds, metric)
            .map(link => this.getNumericNodeCollapseDistanceValue(link, metric))
            .filter((value): value is number => value !== null)
            .sort((a, b) => a - b);

        const storedThreshold = this.getNodeCollapseThresholdRaw();
        const thresholdPolicy = this.commonService.getDistanceThresholdPolicy(metric, values);
        const rawIncrement = thresholdPolicy.increment;
        const rawMin = values.length ? Math.min(0, values[0]) : 0;
        const linkThreshold = Number(this.widgets?.['link-threshold']);
        const rawMax = Number.isFinite(linkThreshold)
            ? Math.max(rawMin, linkThreshold)
            : Math.max(rawMin, rawIncrement);
        const clampedStoredThreshold = Math.min(Math.max(storedThreshold, rawMin), rawMax);

        if (clampedStoredThreshold !== storedThreshold) {
            this.widgets['network-node-collapse-threshold'] = clampedStoredThreshold;
        }

        this.SelectedNodeCollapseMetricLabel = this.getNodeCollapseMetricLabel(metric);
        this.NodeCollapseThresholdMinDisplayed = this.commonService.toDisplayedDistanceValue(rawMin, metric);
        this.NodeCollapseThresholdMaxDisplayed = this.commonService.toDisplayedDistanceValue(rawMax, metric);
        this.NodeCollapseThresholdStepDisplayed = thresholdPolicy.inputStep === 'any'
            ? 'any'
            : this.commonService.toDisplayedDistanceValue(thresholdPolicy.inputStep, metric);
        this.NodeCollapseThresholdIncrementDisplayed = this.commonService.toDisplayedDistanceValue(rawIncrement, metric);
        this.SelectedNodeCollapseThresholdDisplayedVariable = this.commonService.toDisplayedDistanceValue(clampedStoredThreshold, metric);
        this.syncNodeCollapseThresholdDomControls();
    }

    private syncNodeCollapseThresholdDomControls(): void {
        const control = $('#network-node-collapse-threshold-input');
        control
            .attr('min', this.NodeCollapseThresholdMinDisplayed)
            .attr('max', this.NodeCollapseThresholdMaxDisplayed)
            .attr('step', this.NodeCollapseThresholdStepDisplayed)
            .prop('disabled', this.commonService.session.style.widgets['network-node-collapse-enabled'] !== true)
            .val(this.SelectedNodeCollapseThresholdDisplayedVariable);
    }

    private syncNodeCollapseControlsFromWidgets(): void {
        this.widgets = this.commonService.session.style.widgets;
        this.ensureNodeCollapseWidgetDefaults();
        this.SelectedNodeCollapseTypeVariable = this.widgets['network-node-collapse-enabled'] === true;
        this.updateNodeCollapseThresholdDisplayBounds();
    }

    private refreshNodeCollapseRender(): void {
        this.nodeCollapseRefreshPending = true;

        if (!this.viewActive) {
            this.nodeCollapseRefreshPending = false;
            this.rerenderOnActive = true;
            return;
        }

        this.scheduleNodeCollapseRefresh();
    }

    private scheduleNodeCollapseRefresh(delayMs: number = 0): void {
        if (this.nodeCollapseRefreshScheduled || this.isDestroyed) {
            return;
        }

        this.nodeCollapseRefreshScheduled = true;
        setTimeout(() => {
            this.nodeCollapseRefreshScheduled = false;

            if (this.isDestroyed || !this.nodeCollapseRefreshPending) {
                return;
            }

            if (!this.viewActive) {
                this.nodeCollapseRefreshPending = false;
                this.rerenderOnActive = true;
                return;
            }

            if (this.isNetworkRendering()) {
                this.scheduleNodeCollapseRefresh(25);
                return;
            }

            this.nodeCollapseRefreshPending = false;
            void this._rerender(false)
                .finally(() => {
                    if (!this.isDestroyed) {
                        this.setNetworkRendering(false);
                        if (this.nodeCollapseRefreshPending) {
                            this.scheduleNodeCollapseRefresh();
                        }
                    }
                });
        }, delayMs);
    }

    private isNonCircleNodeShape(shapeKey: any): boolean {
        const rawShape = String(shapeKey ?? '').trim();
        if (!rawShape) {
            return false;
        }

        return resolveNodeShapeKey(rawShape, rawShape) !== 'ellipse';
    }

    private hasActiveNonCircleNodeShapes(): boolean {
        if (this.cy) {
            const renderedNodes = this.cy.nodes(':visible')
                .filter((node: any) => !this.isGroupNode(node) && !node.data('isCollapsedAggregate'));

            if (renderedNodes.toArray().some((node: any) => (
                this.isNonCircleNodeShape(node.data('shapeKey') || node.data('shape') || node.style('shape'))
            ))) {
                return true;
            }
        }

        const visibleNodes = this.getVisibleNetworkDataForRender().nodes || [];
        return visibleNodes.some((node: any) => (
            !node?.isCollapsedAggregate && this.isNonCircleNodeShape(this.getNodeShape(node))
        ));
    }

    private setNodeCollapseEnabled(enabled: boolean, refreshRender = true): void {
        this.ensureNodeCollapseWidgetDefaults();
        this.widgets['network-node-collapse-enabled'] = enabled === true;
        this.SelectedNodeCollapseTypeVariable = this.widgets['network-node-collapse-enabled'];
        this.updateNodeCollapseThresholdDisplayBounds();
        this.cdref.markForCheck();
        this.cdref.detectChanges();

        if (refreshRender) {
            this.refreshNodeCollapseRender();
        }
    }

    private syncNodeCollapseDisabledControlState(): void {
        this.ensureNodeCollapseWidgetDefaults();
        this.widgets['network-node-collapse-enabled'] = false;
        this.SelectedNodeCollapseTypeVariable = null as any;
        this.updateNodeCollapseThresholdDisplayBounds();
        this.cdref.markForCheck();
        this.cdref.detectChanges();

        setTimeout(() => {
            if (!this.isDestroyed && this.widgets['network-node-collapse-enabled'] !== true) {
                this.setNodeCollapseEnabled(false, false);
            }
        }, 0);
    }

    public onNodeCollapseEnabledChange(enabled: boolean, warnOnNonCircleShapes = false): void {
        this.ensureNodeCollapseWidgetDefaults();
        const shouldCheckShapeWarning = enabled === true
            && warnOnNonCircleShapes
            && !this.nodeCollapseShapeWarningConfirmed;
        const shouldWarnForNonCircleShapes = shouldCheckShapeWarning
            && (this.nodeCollapseShapeWarningPending || this.hasActiveNonCircleNodeShapes());

        if (shouldWarnForNonCircleShapes) {
            this.nodeCollapseShapeWarningPending = true;
            this.syncNodeCollapseDisabledControlState();

            const confirmationHost = this.commonService.visuals.microbeTrace;
            if (confirmationHost?.openNodeCollapseShapeConfirmation) {
                confirmationHost.openNodeCollapseShapeConfirmation(
                    () => {
                        this.nodeCollapseShapeWarningConfirmed = true;
                        this.nodeCollapseShapeWarningPending = false;
                        this.setNodeCollapseEnabled(true);
                    },
                    () => this.syncNodeCollapseDisabledControlState()
                );
                return;
            }
        }

        if (shouldCheckShapeWarning && !shouldWarnForNonCircleShapes) {
            this.nodeCollapseShapeWarningPending = false;
        }

        this.setNodeCollapseEnabled(enabled);
    }

    public onNodeCollapseThresholdDisplayedChange(value: any, syncControl = true): void {
        this.ensureNodeCollapseWidgetDefaults();
        const metric = this.getNodeCollapseMetric();
        const rawDisplayedValue = value && typeof value === 'object' && 'target' in value
            ? (value.target as HTMLInputElement)?.value
            : value;

        if (rawDisplayedValue === null || rawDisplayedValue === undefined || rawDisplayedValue === '') {
            return;
        }

        const displayedValue = Number(rawDisplayedValue);

        if (!Number.isFinite(displayedValue)) {
            return;
        }

        const clampedDisplayedValue = Math.min(
            Math.max(displayedValue, this.NodeCollapseThresholdMinDisplayed),
            this.NodeCollapseThresholdMaxDisplayed
        );
        const convertedThreshold = this.commonService.fromDisplayedDistanceValue(clampedDisplayedValue, metric);
        const rawThreshold = this.commonService.normalizeDistanceThresholdValue(convertedThreshold, metric);

        if (!Number.isFinite(rawThreshold)) {
            return;
        }

        this.widgets['network-node-collapse-threshold'] = rawThreshold;
        this.SelectedNodeCollapseThresholdDisplayedVariable = this.commonService.toDisplayedDistanceValue(rawThreshold, metric);
        if (syncControl) {
            this.syncNodeCollapseThresholdDomControls();
        }

        if (this.isNodeCollapseEnabled()) {
            this.refreshNodeCollapseRender();
        }
    }

    public onNodeCollapseThresholdKeydown(event: KeyboardEvent, direction: -1 | 1): void {
        const input = event.target as HTMLInputElement | null;
        const inputValue = Number(input?.value);
        const currentValue = Number.isFinite(inputValue)
            ? inputValue
            : this.SelectedNodeCollapseThresholdDisplayedVariable;
        const step = Number(this.NodeCollapseThresholdIncrementDisplayed);

        if (!Number.isFinite(currentValue) || !Number.isFinite(step) || step <= 0) {
            return;
        }

        event.preventDefault();
        const nextValue = Number((currentValue + (direction * step)).toPrecision(12));
        this.onNodeCollapseThresholdDisplayedChange(nextValue, true);
    }

    public onNodeCollapseThresholdInputBlur(): void {
        const metric = this.getNodeCollapseMetric();
        this.SelectedNodeCollapseThresholdDisplayedVariable = this.commonService.toDisplayedDistanceValue(
            this.getNodeCollapseThresholdRaw(),
            metric
        );
        this.syncNodeCollapseThresholdDomControls();
    }

    private getCollapsedNodeBaseSize(): number {
        const rawSize = Number(this.widgets?.['node-radius']);
        return Number.isFinite(rawSize) && rawSize > 0 ? rawSize : 20;
    }

    private getCollapsedNodeRenderedSize(totalCount: number): number {
        const scaledSize = this.mapNodeSize(this.getCollapsedNodeBaseSize())
            * Math.sqrt(Math.max(1, Number(totalCount) || 1));
        return Math.max(
            scaledSize,
            getCollapsedAggregateMinimumRenderedSize(this.widgets?.['node-border-width'])
        );
    }

    private buildCollapsedNodeCounts(memberNodes: any[]): Array<{ label: string; count: number }> {
        const colorVariable = this.widgets['node-color-variable'];

        if (colorVariable === 'None') {
            return [{ label: 'All Nodes', count: memberNodes.length }];
        }

        return buildCanonicalNodeColorCounts(
            memberNodes.map(node => node?.[colorVariable]),
            this.commonService.session.style.nodeColorsTableKeys?.[colorVariable] || [],
            this.widgets['node-mixed-colors-enabled'] === true
        );
    }

    private getCollapsedPieSlices(counts: Array<{ label: string; count: number }>): PieChartSlice[] {
        const colorVariable = this.widgets['node-color-variable'];
        const fixedColor = this.widgets['node-color'];

        return buildPieChartSlicesWithSegmentedFills(counts, label => {
            if (colorVariable === 'None') {
                return {
                    color: fixedColor,
                    alpha: 1 - Number(this.widgets['node-opacity'] || 0)
                };
            }

            const syntheticNode = { [colorVariable]: label };
            return this.commonService.getNodeFillStyle(syntheticNode);
        });
    }

    private getCollapsedSolidNodeColor(counts: Array<{ label: string; count: number }>): [string, number] {
        const colorVariable = this.widgets['node-color-variable'];

        if (colorVariable === 'None') {
            return [this.widgets['node-color'], 1 - Number(this.widgets['node-opacity'] || 0)];
        }

        const label = counts[0]?.label ?? '';
        const nodeStyle = this.commonService.getNodeFillStyle({ [colorVariable]: label });
        return [nodeStyle.color, nodeStyle.alpha];
    }

    private getCollapsedNodeDistanceSummary(
        memberNodes: any[],
        metric: string
    ): { meanInternalDistance: number | null; internalDistancePairCount: number } {
        const memberIds = new Set(memberNodes.map(node => this.getNodeId(node)));
        // Collapse membership is threshold-driven; this summary uses every available member-pair distance.
        const distanceLinks = this.getNodeCollapseDistanceLinks(memberIds, metric);
        const pairValues = new Map<string, number[]>();

        distanceLinks.forEach(link => {
            const source = this.getLinkEndpointId(link.source);
            const target = this.getLinkEndpointId(link.target);

            if (
                source === target ||
                !memberIds.has(source) ||
                !memberIds.has(target)
            ) {
                return;
            }

            const value = this.getNumericNodeCollapseDistanceValue(link, metric);
            if (value === null) {
                return;
            }

            const pairKey = JSON.stringify(source < target ? [source, target] : [target, source]);
            const values = pairValues.get(pairKey) || [];
            values.push(value);
            pairValues.set(pairKey, values);
        });

        const pairMeans = Array.from(pairValues.values())
            .map(values => values.reduce((sum, value) => sum + value, 0) / values.length);

        if (pairMeans.length === 0) {
            return {
                meanInternalDistance: null,
                internalDistancePairCount: 0
            };
        }

        return {
            meanInternalDistance: pairMeans.reduce((sum, value) => sum + value, 0) / pairMeans.length,
            internalDistancePairCount: pairMeans.length
        };
    }

    private createCollapsedAggregateNode(
        memberNodes: any[],
        componentIndex: number,
        metric: string
    ): any {
        const aggregateId = this.getCollapsedAggregateId(memberNodes);
        const firstMember = memberNodes[0] || {};
        const finiteX = memberNodes.map(node => Number(node.x)).filter(value => Number.isFinite(value));
        const finiteY = memberNodes.map(node => Number(node.y)).filter(value => Number.isFinite(value));
        const cachedPosition = this.getTimelineCollapsedAggregatePosition(memberNodes)
            || this.nodePositions.get(aggregateId);
        const cachedX = Number(cachedPosition?.x);
        const cachedY = Number(cachedPosition?.y);
        const x = Number.isFinite(cachedX)
            ? cachedX
            : finiteX.length
                ? finiteX.reduce((sum, value) => sum + value, 0) / finiteX.length
                : 0;
        const y = Number.isFinite(cachedY)
            ? cachedY
            : finiteY.length
                ? finiteY.reduce((sum, value) => sum + value, 0) / finiteY.length
                : 0;
        const totalCount = memberNodes.length;
        const nodeSize = this.getCollapsedNodeBaseSize() * Math.sqrt(totalCount);
        const aggregateRenderedSize = this.getCollapsedNodeRenderedSize(totalCount);
        const counts = this.buildCollapsedNodeCounts(memberNodes);
        const slices = this.getCollapsedPieSlices(counts);
        const hasPie = slices.length > 0;
        const [solidColor, solidOpacity] = this.getCollapsedSolidNodeColor(counts);
        const distanceSummary = this.getCollapsedNodeDistanceSummary(memberNodes, metric);

        return {
            ...firstMember,
            id: aggregateId,
            _id: aggregateId,
            index: firstMember.index,
            cluster: undefined,
            group: undefined,
            x,
            y,
            vx: 0,
            vy: 0,
            visible: true,
            selected: false,
            isCollapsedAggregate: true,
            collapsedMemberIds: memberNodes.map(node => this.getNodeId(node)),
            totalCount,
            counts,
            meanInternalDistance: distanceSummary.meanInternalDistance,
            internalDistancePairCount: distanceSummary.internalDistancePairCount,
            label: `${totalCount} nodes`,
            nodeSize,
            aggregateRenderedSize,
            nodeColor: hasPie ? 'transparent' : solidColor,
            bgOpacity: hasPie ? 0 : solidOpacity,
            borderWidth: this.getNodeBorderWidth({ isCollapsedAggregate: true }),
            pieBackgroundImage: hasPie
                ? buildPieChartSvgDataUri(`twod-collapse-pie-${componentIndex}`, aggregateRenderedSize, slices)
                : undefined
        };
    }

    private applyNodeCollapseToNetworkData(networkData: { nodes: any[]; links: any[] }): { nodes: any[]; links: any[] } {
        if (!this.isNodeCollapseEnabled()) {
            return networkData;
        }

        const nodes = networkData.nodes || [];
        if (nodes.length === 0) {
            return networkData;
        }

        const metric = this.getNodeCollapseMetric();
        const threshold = this.getNodeCollapseThresholdRaw();
        if (!Number.isFinite(threshold)) {
            return networkData;
        }

        const nodeById = new Map<string, any>();
        nodes.forEach(node => {
            const nodeId = this.getNodeId(node);
            node.id = nodeId;
            nodeById.set(nodeId, node);
        });

        const nodeIds = new Set(nodeById.keys());
        const groupingField = this.getActiveNodeGroupingField();
        const distanceLinks = this.getNodeCollapseDistanceLinks(nodeIds, metric)
            .filter(link => {
                if (!groupingField) {
                    return true;
                }

                const sourceNode = nodeById.get(this.getLinkEndpointId(link.source));
                const targetNode = nodeById.get(this.getLinkEndpointId(link.target));
                const sourceGroup = this.normalizeGroupingValue(sourceNode?.[groupingField]);
                const targetGroup = this.normalizeGroupingValue(targetNode?.[groupingField]);

                return sourceGroup === targetGroup;
            });
        const summary = buildThresholdConnectedComponents(nodes, distanceLinks, metric, threshold);
        const collapsedComponentIds = new Set<number>();

        summary.components.forEach((component, componentIndex) => {
            if (component.nodeIds.length > 1) {
                collapsedComponentIds.add(componentIndex);
            }
        });

        if (collapsedComponentIds.size === 0) {
            return networkData;
        }

        const renderedNodeIdByOriginalId = new Map<string, string>();
        const renderedNodes: any[] = [];
        const renderedNodeIds = new Set<string>();

        summary.components.forEach((component, componentIndex) => {
            if (!collapsedComponentIds.has(componentIndex)) {
                const node = nodeById.get(component.nodeIds[0]);
                if (node) {
                    renderedNodes.push(node);
                    renderedNodeIds.add(this.getNodeId(node));
                    renderedNodeIdByOriginalId.set(this.getNodeId(node), this.getNodeId(node));
                }
                return;
            }

            const memberNodes = component.nodeIds
                .map(nodeId => nodeById.get(nodeId))
                .filter(Boolean);
            const aggregateNode = this.createCollapsedAggregateNode(memberNodes, componentIndex, metric);
            if (groupingField) {
                aggregateNode[groupingField] = memberNodes[0]?.[groupingField];
            }
            renderedNodes.push(aggregateNode);
            renderedNodeIds.add(aggregateNode.id);
            component.nodeIds.forEach(nodeId => renderedNodeIdByOriginalId.set(nodeId, aggregateNode.id));
        });

        const directedLinks = Boolean(this.widgets?.['link-directed'] || this.widgets?.['link-bidirected']);
        const renderedLinkByEndpoints = new Map<string, any>();
        const normalizeOrigins = (origin: unknown): string[] => {
            if (Array.isArray(origin)) {
                return origin
                    .filter(value => value !== null && value !== undefined && String(value).length > 0)
                    .map(String);
            }
            return origin === null || origin === undefined || String(origin).length === 0
                ? []
                : [String(origin)];
        };

        (networkData.links || []).forEach((link, index) => {
            const source = this.getLinkEndpointId(link.source);
            const target = this.getLinkEndpointId(link.target);
            const collapsedSource = renderedNodeIdByOriginalId.get(source) || source;
            const collapsedTarget = renderedNodeIdByOriginalId.get(target) || target;

            if (
                collapsedSource === collapsedTarget ||
                !renderedNodeIds.has(collapsedSource) ||
                !renderedNodeIds.has(collapsedTarget)
            ) {
                return;
            }

            const endpointKey = directedLinks
                ? `${collapsedSource}\u0000${collapsedTarget}`
                : [collapsedSource, collapsedTarget].sort().join('\u0000');
            const numericDistance = this.getNumericNodeCollapseDistanceValue(link, metric);
            const existing = renderedLinkByEndpoints.get(endpointKey);

            if (!existing) {
                renderedLinkByEndpoints.set(endpointKey, {
                    ...link,
                    id: `collapsed-link-${index}`,
                    source: collapsedSource,
                    target: collapsedTarget,
                    collapsedLinkCount: 1,
                    collapsedLinkMinimumDistance: numericDistance,
                    collapsedLinkMaximumDistance: numericDistance,
                    collapsedLinkDistanceTotal: numericDistance ?? 0,
                    collapsedLinkDistanceCount: numericDistance === null ? 0 : 1,
                });
                return;
            }

            existing.collapsedLinkCount += 1;
            if (numericDistance !== null) {
                existing.collapsedLinkMinimumDistance = existing.collapsedLinkMinimumDistance === null
                    ? numericDistance
                    : Math.min(existing.collapsedLinkMinimumDistance, numericDistance);
                existing.collapsedLinkMaximumDistance = existing.collapsedLinkMaximumDistance === null
                    ? numericDistance
                    : Math.max(existing.collapsedLinkMaximumDistance, numericDistance);
                existing.collapsedLinkDistanceTotal += numericDistance;
                existing.collapsedLinkDistanceCount += 1;
                // The shortest constituent link is the most useful representative
                // for layout, labels, and threshold-aware styling.
                existing[metric] = existing.collapsedLinkMinimumDistance;
            }

            const origins = new Set<string>([
                ...normalizeOrigins(existing.origin),
                ...normalizeOrigins(link.origin),
            ]);
            if (origins.size) existing.origin = Array.from(origins);
        });

        const renderedLinks = Array.from(renderedLinkByEndpoints.values()).map(link => ({
            ...link,
            collapsedLinkMeanDistance: link.collapsedLinkDistanceCount > 0
                ? link.collapsedLinkDistanceTotal / link.collapsedLinkDistanceCount
                : null,
        }));

        return {
            nodes: renderedNodes,
            links: renderedLinks
        };
    }


    ngOnInit() {
        this.commonService.visuals.twoD = this;

        // Console log this out to see what the window objetc has like temp
        // const windowKeys = Reflect.ownKeys(window);

        // this.commonService.updateNetwork();

        console.log('--- TwoD ngOnInit called');

        if (this.debugMode) {
            console.log(this.cyContainer);
        }
        this.networkUpdatedSubscription = this.store.networkUpdated$
        .pipe(takeUntil(this.destroy$))
        .subscribe(newPruned => {
            console.log('--- TwoD DATA network updated', newPruned);
            const hasDistanceDataAvailable = this.commonService.hasDistanceDataAvailable();
            if (this.hasDistanceDataAvailable !== hasDistanceDataAvailable) {
                this.hasDistanceDataAvailable = hasDistanceDataAvailable;
                this.cdref.markForCheck();
            }
            this.refreshSelectedConnectionEvidence();
            // Sigma renders directly from visible session data and does not populate
            // the legacy Cytoscape `data` cache. Treat either renderer as initialized
            // so visibility-only changes (such as Minimum Cluster Size) are rendered.
            const rendererInitialized = this.sigmaActive
                ? Boolean(this.sigmaRenderer)
                : Boolean(this.data);
            if (newPruned && this.thresholdSensitivityActive && !this.thresholdSensitivityApplying) {
                this.closeThresholdSensitivity();
            }
            if (rendererInitialized && this.store.settingsLoadedValue && newPruned) {
                console.log(`TwoD view to be rerendered.  ${this.viewActive ? 'Updating Now' : 'Updating when view is active'}`);
                if (this.viewActive){
                    this._rerender(false);
                } else {
                    this.rerenderOnActive = true;
                }
                //this.loadSettings();
            }
        });

        this.settingsLoadedSubscription = this.store.settingsLoaded$
        .pipe(takeUntil(this.destroy$))
        .subscribe(loaded => {
            if (!loaded) this.sigmaSettingsReady = false;
            if (loaded && (this.commonService.activeTab === '2D Network'
                || (this.sigmaActive && this.sigmaRenderQueued))) {

                 this._rerender();

            }
        });

    this.thresholdSubscription = this.store.linkThreshold$
        .pipe(takeUntil(this.destroy$))
        .subscribe(newThreshold => {
            const previousThreshold = Number(this.threshold);
            const nextThreshold = Number(newThreshold);
            if (
                Number.isFinite(previousThreshold)
                && Number.isFinite(nextThreshold)
                && nextThreshold !== previousThreshold
            ) {
                this.pendingThresholdIncreaseRelayout = !this.preserveLayoutForNextThresholdUpdate
                    && nextThreshold > previousThreshold;
            }
            this.threshold = newThreshold;
            this.syncNodeCollapseControlsFromWidgets();
            this.cdref.markForCheck();

            // linkThreshold$ is emitted before link visibility and cluster membership
            // are recalculated. The subsequent networkUpdated$ event renders the
            // completed graph once; rendering here races that update and lays out the
            // old components immediately before newly merged components arrive.
        });
        this.InitView();

    }

    openThresholdSensitivity(): void {
        if (this.thresholdSensitivityActive) {
            this.closeThresholdSensitivity();
            return;
        }
        if (!this.hasDistanceDataAvailable) return;

        const cohort = this.commonService.getThresholdSensitivityCohort(false);
        const metric = String(this.widgets['link-sort-variable'] || 'distance');
        const baseline = Number(this.widgets['link-threshold']);
        if (!Number.isFinite(baseline) || cohort.nodes.length === 0) return;

        const model = buildThresholdSensitivityModel(cohort.nodes, cohort.links, metric);
        if (!this.sigmaActive && this.isCytoscapeUsable(this.cy)) {
            const frozenPositions = new Map(
                this.cy.nodes().map(node => [node.id(), { ...node.position() }]),
            );
            this.cy.elements().stop();
            this.cy.batch(() => frozenPositions.forEach((position, nodeId) => {
                const node = this.cy.getElementById(nodeId);
                if (node.length) node.position(position);
            }));
            this.thresholdSensitivityFrozenPositions = frozenPositions;
        } else {
            this.thresholdSensitivityFrozenPositions.clear();
        }
        this.thresholdSensitivityFrozenViewState = this.getRendererViewState();
        const options = Array.from(new Set([...model.thresholds, baseline])).sort((left, right) => left - right);
        this.thresholdSensitivityModel = model;
        this.thresholdSensitivityOptions = options.length ? options : [baseline];
        this.thresholdSensitivityBaseline = baseline;
        this.thresholdSensitivityMetric = metric;
        this.thresholdSensitivityDistanceMetric = String(this.widgets['default-distance-metric'] || 'snps');
        this.thresholdSensitivityCohortSize = model.nodeIds.length;
        this.thresholdSensitivityPreviewIndex = nearestThresholdOptionIndex(this.thresholdSensitivityOptions, baseline);
        this.thresholdSensitivityRequestedPreviewIndex = this.thresholdSensitivityPreviewIndex;
        this.thresholdSensitivityRangeStartIndex = 0;
        this.thresholdSensitivityRangeEndIndex = this.thresholdSensitivityOptions.length - 1;
        this.thresholdSensitivityActive = true;
        this.refreshThresholdSensitivityReport();
        this.applyThresholdSensitivityPreview();
        this.cdref.markForCheck();
    }

    onThresholdSensitivityPreviewIndexChange(index: number): void {
        this.thresholdSensitivityRequestedPreviewIndex = Math.max(
            0,
            Math.min(this.thresholdSensitivityOptions.length - 1, Number(index) || 0),
        );
        if (this.thresholdSensitivityFrame !== null) return;
        this.thresholdSensitivityFrame = requestAnimationFrame(() => {
            this.thresholdSensitivityFrame = null;
            this.thresholdSensitivityPreviewIndex = this.thresholdSensitivityRequestedPreviewIndex;
            this.applyThresholdSensitivityPreview();
            this.cdref.markForCheck();
        });
    }

    onThresholdSensitivityRangeStartIndexChange(index: number): void {
        this.thresholdSensitivityRangeStartIndex = Math.max(
            0,
            Math.min(Number(index) || 0, this.thresholdSensitivityRangeEndIndex),
        );
        this.refreshThresholdSensitivityReport();
        this.cdref.markForCheck();
    }

    onThresholdSensitivityRangeEndIndexChange(index: number): void {
        this.thresholdSensitivityRangeEndIndex = Math.min(
            this.thresholdSensitivityOptions.length - 1,
            Math.max(Number(index) || 0, this.thresholdSensitivityRangeStartIndex),
        );
        this.refreshThresholdSensitivityReport();
        this.cdref.markForCheck();
    }

    private refreshThresholdSensitivityReport(): void {
        if (!this.thresholdSensitivityModel) return;
        const rangeMin = this.thresholdSensitivityOptions[this.thresholdSensitivityRangeStartIndex]
            ?? this.thresholdSensitivityBaseline;
        const rangeMax = this.thresholdSensitivityOptions[this.thresholdSensitivityRangeEndIndex]
            ?? this.thresholdSensitivityBaseline;
        this.thresholdSensitivityReport = buildThresholdStabilityReport(
            this.thresholdSensitivityModel,
            this.thresholdSensitivityBaseline,
            rangeMin,
            rangeMax,
        );
    }

    private applyThresholdSensitivityPreview(): void {
        const model = this.thresholdSensitivityModel;
        if (!model || !this.thresholdSensitivityActive) return;
        const preview = this.thresholdSensitivityOptions[this.thresholdSensitivityPreviewIndex]
            ?? this.thresholdSensitivityBaseline;
        const comparison = compareThresholds(model, this.thresholdSensitivityBaseline, preview);
        this.thresholdSensitivityComparison = comparison;
        const structural = new Set(comparison.structuralEdgeIds);
        const changedIds = [
            ...comparison.structuralEdgeIds,
            ...comparison.nonStructuralEdgeIds,
        ];
        const overlayLimit = 5000;
        this.thresholdSensitivityOverlayTruncated = changedIds.length > overlayLimit;
        const added = new Set(comparison.addedEdgeIds);
        const mergeNodeIds = comparison.transitions
            .filter(transition => transition.kind === 'merge')
            .flatMap(transition => transition.affectedNodeIds);
        const splitNodeIds = comparison.transitions
            .filter(transition => transition.kind === 'split')
            .flatMap(transition => transition.affectedNodeIds);
        const overlay: NetworkThresholdSensitivityOverlay = {
            baselineThreshold: this.thresholdSensitivityBaseline,
            previewThreshold: preview,
            edges: changedIds.slice(0, overlayLimit).flatMap(id => {
                const edge = model.edgeById.get(id);
                return edge ? [{
                    id: edge.id,
                    sourceId: edge.sourceId,
                    targetId: edge.targetId,
                    kind: added.has(id) ? 'added' as const : 'removed' as const,
                    structural: structural.has(id),
                    preserveContext: !added.has(id) && this.hasNonGeneticLinkContext(edge.raw),
                }] : [];
            }),
            changedNodeIds: comparison.changedNodeIds,
            mergeNodeIds: Array.from(new Set(mergeNodeIds)),
            splitNodeIds: Array.from(new Set(splitNodeIds)),
            truncated: this.thresholdSensitivityOverlayTruncated,
        };

        if (this.sigmaActive) this.sigmaRenderer?.setThresholdSensitivityOverlay(overlay);
        else this.applyCytoscapeThresholdSensitivityOverlay(overlay);
    }

    private hasNonGeneticLinkContext(link: any): boolean {
        const origins = (Array.isArray(link?.origin) ? link.origin : [link?.origin])
            .filter(Boolean)
            .map(String);
        const distanceOrigins = this.commonService.getLinkDistanceOrigins(link).map(String);
        return origins.some(origin => !distanceOrigins.some(distanceOrigin => origin.includes(distanceOrigin)));
    }

    private clearCytoscapeThresholdSensitivityOverlay(): void {
        if (!this.isCytoscapeUsable(this.cy)) return;
        this.cy.batch(() => {
            this.cy.edges('[thresholdSensitivityTemporary]').remove();
            this.cy.elements().removeClass(
                'threshold-sensitivity-added threshold-sensitivity-removed threshold-sensitivity-structural ' +
                'threshold-sensitivity-changed threshold-sensitivity-merge threshold-sensitivity-split',
            );
        });
    }

    private applyCytoscapeThresholdSensitivityOverlay(overlay: NetworkThresholdSensitivityOverlay): void {
        if (!this.isCytoscapeUsable(this.cy)) return;
        this.clearCytoscapeThresholdSensitivityOverlay();
        const mergeNodes = new Set(overlay.mergeNodeIds);
        const splitNodes = new Set(overlay.splitNodeIds);
        this.cy.batch(() => {
            overlay.edges.forEach(edge => {
                let cyEdge = this.cy.getElementById(edge.id);
                if (((!cyEdge || !cyEdge.length) && edge.kind === 'added') || edge.preserveContext) {
                    const source = this.cy.getElementById(edge.sourceId);
                    const target = this.cy.getElementById(edge.targetId);
                    if (!source.length || !target.length) return;
                    cyEdge = this.cy.add({
                        group: 'edges',
                        data: {
                            id: `threshold-sensitivity-${edge.kind}-${edge.id}`,
                            source: edge.sourceId,
                            target: edge.targetId,
                            thresholdSensitivityTemporary: true,
                        },
                    });
                }
                if (!cyEdge?.length) return;
                cyEdge.addClass(edge.kind === 'added'
                    ? 'threshold-sensitivity-added'
                    : 'threshold-sensitivity-removed');
                if (edge.structural) cyEdge.addClass('threshold-sensitivity-structural');
            });
            overlay.changedNodeIds.forEach(nodeId => {
                const node = this.cy.getElementById(nodeId);
                if (!node.length) return;
                node.addClass('threshold-sensitivity-changed');
                if (mergeNodes.has(nodeId)) node.addClass('threshold-sensitivity-merge');
                if (splitNodes.has(nodeId)) node.addClass('threshold-sensitivity-split');
            });
            this.thresholdSensitivityFrozenPositions.forEach((position, nodeId) => {
                const node = this.cy.getElementById(nodeId);
                if (node.length) node.position(position);
            });
        });
        if (this.thresholdSensitivityFrozenViewState) {
            this.setRendererViewState(this.thresholdSensitivityFrozenViewState, false);
        }
    }

    closeThresholdSensitivity(): void {
        if (this.thresholdSensitivityFrame !== null) cancelAnimationFrame(this.thresholdSensitivityFrame);
        this.thresholdSensitivityFrame = null;
        this.sigmaRenderer?.setThresholdSensitivityOverlay(null);
        this.clearCytoscapeThresholdSensitivityOverlay();
        if (!this.sigmaActive && this.isCytoscapeUsable(this.cy)) {
            this.cy.batch(() => this.thresholdSensitivityFrozenPositions.forEach((position, nodeId) => {
                const node = this.cy.getElementById(nodeId);
                if (node.length) node.position(position);
            }));
        }
        if (this.thresholdSensitivityFrozenViewState) {
            this.setRendererViewState(this.thresholdSensitivityFrozenViewState, false);
        }
        this.thresholdSensitivityActive = false;
        this.thresholdSensitivityModel = null;
        this.thresholdSensitivityComparison = null;
        this.thresholdSensitivityReport = null;
        this.thresholdSensitivityOverlayTruncated = false;
        this.thresholdSensitivityFrozenPositions.clear();
        this.thresholdSensitivityFrozenViewState = null;
        this.cdref.markForCheck();
    }

    async applyThresholdSensitivityThreshold(): Promise<void> {
        const threshold = this.thresholdSensitivityOptions[this.thresholdSensitivityPreviewIndex];
        if (!Number.isFinite(threshold) || this.thresholdSensitivityApplying) return;
        this.thresholdSensitivityApplying = true;
        this.preserveLayoutForNextThresholdUpdate = true;
        this.closeThresholdSensitivity();
        try {
            await this.commonService.applyLinkThreshold(threshold);
        } catch (error) {
            this.preserveLayoutForNextThresholdUpdate = false;
            console.error('Unable to apply threshold sensitivity preview.', error);
        } finally {
            this.thresholdSensitivityApplying = false;
            this.cdref.markForCheck();
        }
    }

    ngAfterViewInit(): void {
        console.log('--- TwoD ngAfterViewInit called');
        this.sigmaViewInitialized = true;

        if (
            this.commonService.session.data.nodes.length > 0
            && (this.sigmaActive ? !this.sigmaRenderer : !this.cy)
        ) {
            this.onLoadNewData();
        }
      }

  mapDataToCytoscapeElements(data: any, timelineTick=false): cytoscape.ElementsDefinition {

    const mapStart = this.getPerformanceNow();
    console.log('--- TwoD mapDataToCytoscapeElements called');
        // Create a set to track unique parent nodes
    const parentNodes = new Set();

    const edges = data.links.flatMap((link: any) => {
        if ((this.widgets['link-color-variable'] == 'Origin' || this.widgets['link-color-variable'] == 'origin') && link.origin.length > 1) {
            return link.origin.map((originItem: any, index) => ({
                data: {
                    // Include any additional edge-specific data properties
                    ...link,
                    id: index > 0 ? `${link.id}-2`: link.id,
                    source: link.source,
                    target: link.target,
                    lineSelectedColor: this.widgets['selected-color'],
                    mtRawLinkLabel: this.getRawLinkLabel(link),
                    label: this.getLinkLabel(link).text, // Existing link label
                    lineColor: this.getLinkColor({origin: originItem}).color, // Default to black if not specified
                    lineOpacity: this.getLinkColor({origin: originItem}).opacity, // Default to fully opaque if not specified
                    width: this.getLinkWidth(link),
                    origin: [originItem],
                    secondLink: index > 0 ? true: false
                }
            }));
        }
        return [{ data: {
            // Include any additional edge-specific data properties
            ...link,
            id: link.id,
            source: link.source,
            target: link.target,
            lineSelectedColor: this.widgets['selected-color'],
            mtRawLinkLabel: this.getRawLinkLabel(link),
            label: this.getLinkLabel(link).text, // Existing link label
            lineColor: this.getLinkColor(link).color, // Default to black if not specified
            lineOpacity: this.getLinkColor(link).opacity, // Default to fully opaque if not specified
            width: this.getLinkWidth(link),
            secondLink: false,
        }}]
    });

    console.log('--- TwoD mapDataToCytoscapeElements Links Done');


	    const nodes = data.nodes.map((node: any) => {
	         // If the node has a parentId, add it to the parentNodes set
	        if (node.group && this.widgets['polygons-show']) {
	            parentNodes.add(node.group);
	        }

        if (timelineTick) {
            // otherwise data: label gets overridden to be undefined
	            node.label = this.getNodeLabel(node);
	            node.nodeSize = Number(this.getNodeSize(node));
	            [node.nodeColor, node.bgOpacity] = this.getNodeColor(node);
	            node.borderWidth = this.getNodeBorderWidth(node);
	            const shapeKey = this.getNodeShape(node);
	            node.mixedColorImage = this.getMixedColorNodeImage(node, shapeKey, node.nodeColor, node.bgOpacity);
	            const parent = (node.group && this.widgets['polygons-show']) || undefined;
	            return {
	                data: this.buildCytoscapeNodeData(node, shapeKey, parent),
	                position: this.getNodeRenderPosition(node)
	            }
        } else {
	            node.label = this.getNodeLabel(node);
	            node.nodeSize = Number(this.getNodeSize(node));
	            [node.nodeColor, node.bgOpacity] = this.getNodeColor(node); // <-- Added for dynamic node color
	            node.borderWidth = this.getNodeBorderWidth(node);
	            const shapeKey = this.getNodeShape(node);
	            node.mixedColorImage = this.getMixedColorNodeImage(node, shapeKey, node.nodeColor, node.bgOpacity);
	            const parent = (node.group && this.widgets['polygons-show']) || undefined;
	            return {
	                data: this.buildCytoscapeNodeData(node, shapeKey, parent),
	                position: this.getNodeRenderPosition(node)

            };
        }
    });

    console.log('--- TwoD mapDataToCytoscapeElements nodes done');


    this.recordTwoDRenderTiming('twoDMapElements', mapStart, {
        timelineTick,
        nodes: nodes.length,
        edges: edges.length,
        parentNodes: parentNodes.size
    });

    return {
        edges: edges,
        nodes: nodes
        };
    }

    getCytoscapeStyles(): cytoscape.StylesheetCSS[] {
        const baseStyles = createNetworkCytoscapeStyles(this.widgets, {
            explorer: false,
            linkWidth: edge => Number(edge.data('width')),
            edgeRouting: { 'curve-style': 'straight' }
        });
        const sensitivityStyles: cytoscape.StylesheetCSS[] = [
            {
                selector: 'edge.threshold-sensitivity-added',
                css: {
                    'line-color': THRESHOLD_SENSITIVITY_ADDED_COLOR,
                    'opacity': 0.85,
                    'width': 2.5,
                    'line-style': 'solid',
                    'z-index': 40
                }
            },
            {
                selector: 'edge.threshold-sensitivity-removed',
                css: {
                    'line-color': THRESHOLD_SENSITIVITY_REMOVED_COLOR,
                    'opacity': 0.85,
                    'width': 2.5,
                    'line-style': 'dashed',
                    'line-dash-pattern': [8, 6],
                    'z-index': 40
                }
            },
            {
                selector: 'edge.threshold-sensitivity-structural',
                css: {
                    'width': 4,
                    'opacity': 1
                }
            },
            {
                selector: 'node.threshold-sensitivity-changed',
                css: {
                    // @ts-ignore Cytoscape supports node underlays; the bundled typings omit them.
                    'underlay-color': THRESHOLD_SENSITIVITY_CHANGED_COLOR,
                    'underlay-opacity': 0.3,
                    'underlay-padding': 6
                }
            },
            {
                selector: 'node.threshold-sensitivity-merge',
                css: {
                    // @ts-ignore Cytoscape supports node underlays; the bundled typings omit them.
                    'underlay-color': THRESHOLD_SENSITIVITY_ADDED_COLOR,
                    'border-color': THRESHOLD_SENSITIVITY_ADDED_COLOR,
                    'border-width': 4,
                    'border-style': 'solid'
                }
            },
            {
                selector: 'node.threshold-sensitivity-split',
                css: {
                    // @ts-ignore Cytoscape supports node underlays; the bundled typings omit them.
                    'underlay-color': THRESHOLD_SENSITIVITY_REMOVED_COLOR,
                    'border-color': THRESHOLD_SENSITIVITY_REMOVED_COLOR,
                    'border-width': 4,
                    'border-style': 'dashed'
                }
            }
        ];
        const temporalStyles: cytoscape.StylesheetCSS[] = [
            {
                selector: 'node[temporalChangeStatus = "historical"]',
                css: { opacity: 0.2 }
            },
            {
                selector: 'node[temporalChangeStatus = "changed"]',
                css: {
                    'border-color': '#7c3aed',
                    'border-width': 4,
                    'overlay-color': '#7c3aed',
                    'overlay-opacity': 0.08,
                    'overlay-padding': 4
                }
            },
            {
                selector: 'node[temporalChangeStatus = "new"]',
                css: {
                    'border-color': '#f97316',
                    'border-width': 5,
                    'overlay-color': '#f97316',
                    'overlay-opacity': 0.16,
                    'overlay-padding': 6
                }
            },
            {
                selector: 'edge[temporalChangeStatus = "historical"]',
                css: { 'line-opacity': 0.14 }
            },
            {
                selector: 'edge[temporalChangeStatus = "new"]',
                css: {
                    // @ts-ignore Cytoscape supports edge underlays; the bundled typings omit them.
                    'underlay-color': '#0ea5e9',
                    'underlay-opacity': 0.82,
                    'underlay-padding': 3
                }
            },
            {
                selector: 'edge[temporalChangeStatus = "bridge"]',
                css: {
                    'line-style': 'dashed',
                    // @ts-ignore Cytoscape supports edge underlays; the bundled typings omit them.
                    'underlay-color': '#7c3aed',
                    'underlay-opacity': 0.9,
                    'underlay-padding': 4
                }
            },
            {
                selector: 'node[temporalChangeStatus]:selected',
                css: {
                    'border-color': 'data(selectedBorderColor)',
                    'border-width': 6,
                    opacity: 1
                }
            }
        ];
        return [...baseStyles, ...sensitivityStyles, ...temporalStyles];
    }

    attachCytoscapeEvents() {
        console.log('--- TwoD attachCytoscapeEvents called');
        $('#cy').off('contextmenu.twod').on('contextmenu.twod', (e) => e.preventDefault());

        // Debounced function to sync Cytoscape selections with the common service.
        const syncCySelectionToService = _.debounce(() => {
            if (this.isDestroyed || !this.cy) return;
            const selectedNodes = this.cy.nodes(':selected').filter((node: any) => !node.data('isCollapsedAggregate'));
            const selectedIds = new Set(selectedNodes.map(node => node.id()));

            if (this.isNodeCollapseEnabled() && selectedIds.size === 0) {
                return;
            }

            let selectionChanged = false;
            // Sync with the main nodes array
            this.commonService.session.data.nodes.forEach(n => {
                const shouldBeSelected = selectedIds.has(n._id || n.id);
                if (n.selected !== shouldBeSelected) {
                    n.selected = shouldBeSelected;
                    selectionChanged = true;
                }
            });

            // Sync with the filtered nodes array
            this.commonService.session.data.nodeFilteredValues.forEach(n => {
                const shouldBeSelected = selectedIds.has(n._id || n.id);
                if (n.selected !== shouldBeSelected) {
                    n.selected = shouldBeSelected;
                    selectionChanged = true;
                }
            });

            // If the selection state was changed, notify other components.
            if (selectionChanged) {
                $(document).trigger('node-selected');
            }
        }, 100); // Debounce for 100ms to handle rapid events efficiently.

        // Listen for all selection events to trigger the sync.
        this.cy.on('select unselect', 'node', syncCySelectionToService);
        
	        this.cy.on('tap', 'node', (evt) => {
	            const node = evt.target;
	            if (this.debugMode) {
	                console.log('Selected node:', this.getFullNodeDataForCyNode(node));
	            }
            this.hideContextMenu();
    
            // Update selectedNodeId and trigger change detection or re-render if necessary
            this.selectedNodeId = node.id();

            // Update with selected color set in global settings
            node.data('selectedBorderColor', this.widgets['selected-color']);

            this.cy.style().update();
    
        });

	        this.cy.on('cxttap', 'node', (evt) => {
            const node = evt.target;
            if (node.data('isParent') || node.data('isCollapsedAggregate')) {
                return;
            }

            let originalEvent;
            if (evt.originalEvent == undefined) {
                let {x, y} = node.renderedPosition();
                originalEvent = new MouseEvent('cxttap', {clientX: x, clientY: y})
            } else {
                originalEvent= evt.originalEvent as MouseEvent;
            } 

	            this.zone.run(() => {
	                this.showContextMenu(this.getFullNodeDataForCyNode(node), originalEvent, node);
	            });
	        });

        this.cy.on('tap', (evt) => {
            if (evt.target === this.cy) {
                this.hideContextMenu();
            }
        });
    
        this.cy.on('mouseover', 'node', (evt) => {
            // Run UI updates inside Angular's zone
	            this.zone.run(() => {
	                const node = evt.target;
	                this.showNodeTooltip(this.getFullNodeDataForCyNode(node), evt.originalEvent);
                $('html,body').css('cursor', 'pointer');
    
                if (this.widgets['node-highlight']) {
                    setNetworkNeighborHover(this.cy, node, true, false);
                }
            });
        });
    
        this.cy.on('mouseout', 'node', (evt) => {
            // Run UI updates inside Angular's zone
            this.zone.run(() => {
                const node = evt.target;
                this.hideTooltip();
                $('html,body').css('cursor', 'default');
    
                if (this.widgets['node-highlight']) {
                    setNetworkNeighborHover(this.cy, null, false, false);
                }
            });
        });
    
        // Edge events
        this.cy.on('mouseover', 'edge', (evt) => {
            this.zone.run(() => {
                const edge = evt.target;
                this.showLinkTooltip(edge.data(), evt.originalEvent);
            });
        });
    
        this.cy.on('mouseout', 'edge', () => {
            this.zone.run(() => {
                this.hideTooltip();
            });  
        });

        this.cy.on('tap', 'edge', (evt) => {
            this.zone.run(() => {
                this.cy.edges().unselect();
                evt.target.select();
                this.openConnectionEvidence(evt.target.data());
            });
        });
    
        this.cy.on('dragfree', 'node', (evt) => {
            const node = evt.target;
            let skip = (node.children().length > 0 || node.classes().includes('hidden')) // no need to update position of parent or hidden nodes

            if (!skip) {
                this.updateNodePos(node);
            }

            // Handle node drag logic
        });
    }

    /**
     * Used to gather nodes within a group and separate them from other groups
     * @param initial - if true runs iterations of gather force first, then run second simulation that both gathers nodes within a group and separates them from other groups
     * @returns 
     */
    async gatherGroups(initial: boolean = true): Promise<{ nodes: any[]; links: any[] }> { 
        if (this.commonService.session.network.allPinned) {
            // If nodes are pinned, skip running the force simulation
            return { nodes: [], links: []};
        }
        let visNodes = this.commonService.getVisibleNodes();
        if (initial) {
            const { nodes: laidOutNodes, links: laidOutLinks} = await this.applyGatherForce(10);
            const laidOutNodeById = new Map(laidOutNodes.map(n => [n.id, n]));
            
            this.cy.nodes().forEach(node => {
                const cNode = laidOutNodeById.get(node.id());
                if (cNode) {
                    node.position({ x: cNode.x, y: cNode.y });
                }
            });

            // second iteration leads to better layout, skip if number of nodes > 500
            if (this.commonService.session.data.nodeFilteredValues.length < 500) {
                const { nodes: laidOutNodes3, links: laidOutLinks3} = await this.applyGatherForce(10);
                const laidOutNodeById3 = new Map(laidOutNodes3.map(n => [n.id, n]));
                
                this.cy.nodes().forEach(node => {
                    const cNode = laidOutNodeById3.get(node.id());
                    if (cNode) {
                        node.position({ x: cNode.x, y: cNode.y });
                    }
                });
            }
        }
        
        const { nodes: laidOutNodes2, links: laidOutLinks2, parentNodes: pNodes2 } = await this.applySeparationForce();
        const cyNodeById = this.getCytoscapeNodeById();

        // moves individual (child and independent) nodes
        laidOutNodes2.forEach(node => {
            let cyNode = cyNodeById.get(node.id);
            if (cyNode) {
                cyNode.position({ x: node.x, y: node.y });
            }
        })

        // moves parent (parent and indepent) nodes
        if (this.widgets['polygons-foci'] != 'None') {
            pNodes2.forEach(node => {
                let cyNode = cyNodeById.get(node.id);
                if (cyNode) {
                    cyNode.position({ x: node.x, y: node.y });
                }
            })
        }

        // updates node position values (x, y) stored in commonService 
        this.syncVisibleNodePositionsFromCy(visNodes);
        this.cacheCollapsedAggregatePositions();

        this.fit();

        return { nodes: [], links: [] };

    }

    /**
     * Applies force to gather nodes within a group
     * @param ticks - number of ticks to run the simulation for
     */
    async applyGatherForce(ticks: number = 10): Promise<{ nodes: any[]; links: any[] }> {
                //let nodes = this.commonService.getVisibleNodes()
        const links = this.getRenderedLayoutLinks();
        
        let tickCount = 0;
        
        let childNodes: {id: string, parentX: any, parentY: any,  x: number, y: number, vx?:number, vy?:number, size: number}[] = [];

        this.cy.nodes().forEach(node => {
            if (!this.isRenderedLayoutNode(node)) {
                return;
            }

            if (node.children().length > 0) {
                return;
            } else if (node.parent().length > 0) {
                childNodes.push({ 
                    id: node.id(),
                    parentX: node.parent()[0].position('x'),
                    parentY: node.parent()[0].position('y'),
                    x: node.position('x'),
                    y: node.position('y'),
                    size: node.width(),
                })
            } else {
                childNodes.push({
                    id: node.id(),
                    parentX: 0,
                    parentY: 0,
                    x: node.position('x'),
                    y: node.position('y'),
                    size: node.width(),
                })

            }
        })

        let gatherSimulation = d3.forceSimulation(childNodes)
            .force('charge', d3.forceManyBody().strength(-10))
            .force('link', d3.forceLink(links).id((d: any) => d.id).distance(30))
            .force('center', d3.forceCenter(0, 0))
            .force('collide', d3.forceCollide().radius(d => d.size)) // don't need to use mapNodeSize here since we are using the size of the node from cytoscape instead of from nodeSize
            .force('x', d3.forceX(d => d.parentX).strength(d => d.parentX == 0 ? .005 : .35))
            .force('y', d3.forceY(d => d.parentY).strength(d => d.parentY == 0 ? .005 : .35))
            .stop();
      
        return new Promise((resolve) => {
          function tick() {
            
            gatherSimulation.tick();
  
            tickCount++;

            if (tickCount < ticks) {
              // Use setTimeout to yield control to the browser between ticks
              setTimeout(tick, 0);
            } else {
              // After all ticks, resolve the promise with the updated nodes and links.
              resolve({ nodes: childNodes, links});
            }
          }
          tick();
        });
    }


    /**
     * Applies force to gather nodes within a group and separate them from other groups
     */
    async applySeparationForce(): Promise<{ nodes: any[]; links: any[], parentNodes: any[] }> {
        const links = this.getRenderedLayoutLinks();
        let ticks = 20;
        let tickCount = 0;

        let parentNodes: {id: string, max_dim: number, x: number, y: number, vx?:number, vy?:number, group: boolean}[] = [];
        let childNodes: {id: string, parent: any, x: number, y: number, vx?:number, vy?:number, size: number}[] = [];

        this.cy.nodes().forEach(node => {
            if (node.hasClass('hidden')) {
                return;
            }

            if (node.children().length > 0) {
                const renderedChildren = node.children()
                    .filter((child: any) => this.isRenderedLayoutNode(child as cytoscape.NodeSingular));
                if (renderedChildren.length === 0) {
                    return;
                }

                //console.log(node);
                parentNodes.push({
                    id: node.id(),
                    max_dim: Math.max(node.boundingBox().w, node.boundingBox().h),
                    x: node.position('x'),
                    y: node.position('y'),
                    group: true,
                })
            } else if (node.parent().length > 0) {
                childNodes.push({ 
                    id: node.id(),
                    parent: node.parent()[0].data('id'),
                    x: node.position('x'),
                    y: node.position('y'),
                    size: node.width(),
                })
            } else {
                parentNodes.push({
                    id: node.id(),
                    max_dim: Math.max(node.width(), node.height()),
                    x: node.position('x'),
                    y: node.position('y'),
                    group: false,
                })
                childNodes.push({
                    id: node.id(),
                    parent: null,
                    x: node.position('x'),
                    y: node.position('y'),
                    size: node.width(),
                })

            }

        })
        if (this.commonService.session.network.allPinned) {
            // If nodes are pinned, skip running the force simulation
            return { nodes: childNodes, links, parentNodes };
        }
        let separationSimulation = await d3.forceSimulation(parentNodes)
            .force('charge', d3.forceManyBody().strength(-30))
            .force('collide', d3.forceCollide().radius(d => d.max_dim/1.5))
            .force('x', d3.forceX().strength(.005))
            .force('y', d3.forceY().strength(.005))
            .stop();

        const parentNodeById = new Map(parentNodes.map(parentNode => [parentNode.id, parentNode]));
                
        let gatherSimulation = d3.forceSimulation(childNodes)
            .force('charge', d3.forceManyBody().strength(-30))
            .force('link', d3.forceLink(links).id((d: any) => d.id).distance(this.SelectedLinkLengthVariable))
            .force('center', d3.forceCenter(0, 0))
            .force('collide', d3.forceCollide().radius(d => d.size)) // don't need to use mapNodeSize here since we are using the size of the node from cytoscape instead of from nodeSize
            .force('x', d3.forceX(d => d.parent == null ? 0 : (parentNodeById.get(d.parent)?.x ?? 0)).strength(d => d.parent == null ? .005 : .1))
            .force('y', d3.forceY(d => d.parent == null ? 0 : (parentNodeById.get(d.parent)?.y ?? 0)).strength(d => d.parent == null ? .005 : .1))
            .stop(); 
      
        return new Promise((resolve) => {
          function tick() {
            gatherSimulation.tick();
            separationSimulation.tick();
                        
            tickCount++;
            if (tickCount == ticks) {
                separationSimulation.tick();
            }

            if (tickCount < ticks) {
              // Use setTimeout to yield control to the browser between ticks
              setTimeout(tick, 0);
            } else {
              // After all ticks, resolve the promise with the updated nodes and links.
              resolve({ nodes: childNodes, links, parentNodes});
            }
          }
          tick();
        });
    }

    private runStoppedD3Ticks(simulation: any, ticks: number, ticksPerYield: number): Promise<number> {
        const totalTicks = Math.max(0, Math.floor(ticks));
        const batchSize = Math.max(1, Math.floor(ticksPerYield));
        let remainingTicks = totalTicks;
        let batches = 0;

        return new Promise((resolve) => {
            const tickBatch = () => {
                const batchTicks = Math.min(batchSize, remainingTicks);
                if (batchTicks > 0) {
                    simulation.tick(batchTicks);
                    remainingTicks -= batchTicks;
                    batches++;
                }

                if (remainingTicks > 0) {
                    setTimeout(tickBatch, 0);
                } else {
                    resolve(batches);
                }
            };

            tickBatch();
        });
    }

    private getD3TicksPerYield(nodes: any[], links: any[]): number {
        const workUnits = nodes.length + links.length;
        return workUnits >= 12000 ? 1 : 5;
    }

    async precomputePositionsWithD3(nodes: any[], links: any[], ticks:number = 300, initial: boolean = true): Promise<{ nodes: any[]; links: any[]; tickBatches: number; ticksPerYield: number }> {
        if (this.commonService.session.network.allPinned) {
            // If nodes are pinned, skip running the force simulation
            return { nodes, links, tickBatches: 0, ticksPerYield: 0 };
        }
        if (!links || links.length === 0) {
            this.layoutUsedNoLinkGrid = true;
            this.assignNoLinkGridPositions(nodes, initial || nodes.some(node => !this.hasFinitePosition(node)));

            if (!nodes.some(node => node?.isCollapsedAggregate === true)) {
                return { nodes, links, tickBatches: 0, ticksPerYield: 0 };
            }

            const layoutOrigins = new Map<any, { x: number; y: number }>(
                nodes.map(node => [node, { x: Number(node.x), y: Number(node.y) }])
            );
            const collisionSimulation = d3.forceSimulation(nodes)
                .force(
                    'x',
                    d3.forceX((node: any) => layoutOrigins.get(node)?.x ?? 0).strength(0.05)
                )
                .force(
                    'y',
                    d3.forceY((node: any) => layoutOrigins.get(node)?.y ?? 0).strength(0.05)
                )
                .force(
                    'collide',
                    d3.forceCollide()
                        .radius((node: any) => this.getNodeCollisionRadius(node))
                        .strength(1)
                        .iterations(3)
                )
                .stop();
            const collisionTicks = Math.min(ticks, 60);
            const ticksPerYield = this.getD3TicksPerYield(nodes, links);
            const tickBatches = await this.runStoppedD3Ticks(
                collisionSimulation,
                collisionTicks,
                ticksPerYield
            );

            return { nodes, links, tickBatches, ticksPerYield };
        }
        let simulation;
        if (initial) {
            simulation = d3.forceSimulation(nodes)
                .force('charge', d3.forceManyBody().strength(-30))
                .force('link', d3.forceLink(links).id((d: any) => d.id).distance(this.SelectedLinkLengthVariable))
                .force('center', d3.forceCenter(0, 0))
                .stop(); // Stop auto-stepping so we can control the ticks manually
        } else {
            simulation = d3.forceSimulation(nodes)
                .force('charge', d3.forceManyBody().strength(-30))
                .force('link', d3.forceLink(links).id((d: any) => d.id).distance(this.SelectedLinkLengthVariable))
                .force('center', d3.forceCenter(0, 0))
                .force(
                    'collide',
                    d3.forceCollide()
                        .radius((node: any) => this.getNodeCollisionRadius(node))
                        .strength(1)
                        .iterations(2)
                )
                .force('x', d3.forceX().strength(.005))
                .force('y', d3.forceY().strength(.005))
                .stop(); 
        } 
        const ticksPerYield = this.getD3TicksPerYield(nodes, links);
        const tickBatches = await this.runStoppedD3Ticks(simulation, ticks, ticksPerYield);
        if (initial) this.applySparseDisconnectedComponentLayout(nodes, links);
        return { nodes, links, tickBatches, ticksPerYield };
      }

      /**
       * Replicates the mapData function from cytoscape so that I can use it outside of cytoscape to know the size of the node
       */
      mapNodeSize(size: number): number {
        // mapData(nodeSize, 0, 100, 10, 50)
        let out = size / 100 * 40 + 10;
        return out;
    }

    /**
     * Updates the saved postion of a node when it is dragged by the user
     * @param node
     */
    // updateNodePos(node) {
    //   let globalNode = this.commonService.getVisibleNodes().find(x => x._id == node.data('id')) // need to update so it works with grouped nodes/polygons
    //   globalNode['x'] = node.position().x;
    //   globalNode['y'] = node.position().y;

    // }

    updateNodePos(node: cytoscape.NodeSingular): void {
        const nodeId = node.id();
        // This is for REAL user events. It reads the now-updated position from Cytoscape.
        const newPosition = node.position();
        if (this.thresholdSensitivityActive) {
            this.thresholdSensitivityFrozenPositions.set(nodeId, { ...newPosition });
        }
        if (node.data('isCollapsedAggregate')) {
            this.nodePositions.set(nodeId, newPosition);
            return;
        }
        this.commonService.updateNodePosition(nodeId, newPosition);
    }
    /** Initializes the view.
     * 
     * Defines the structure of the svg of twoD network and adds functionalities such as click, zoom, forces, etc...
     * 
     * Populates various field lists used by labels, sizing, polygons, and shared/global shape controls.
     * ToolTipFieldList (options for link-width-variable, link-label-variable), and LinkToolTipList (link-toolitp-variable)
     * 
     */
    InitView() {

        console.log('--- TwoD InitView called');

        this.IsDataAvailable = (this.commonService.session.data.nodes.length === 0 ? false : true);
        if (!this.widgets['default-distance-metric']) {
            this.widgets['default-distance-metric'] =
                this.commonService.GlobalSettingsModel.SelectedDistanceMetricVariable;
            this.widgets['link-threshold'] =
                this.commonService.GlobalSettingsModel.SelectedLinkThresholdVariable;
        }
        this.ensureNodeCollapseWidgetDefaults();
        this.ensureNetworkLayoutWidgetDefault();
        this.connectionEvidenceConfig = this.connectionEvidenceService.ensureSessionConfig(this.commonService.session);

        // Subscribe to style file applied event
        this.styleFileSub = this.store.styleFileApplied$.subscribe(() => {
            console.log('--- TwoD InitView stylefile sub');

            void this.applyStyleFileSettings();
        });


        // Use this method to prepare your variables before they're used in the template
        this.commonService.session.style.widgets['node-tooltip-variable'] = this.ensureArray(this.commonService.session.style.widgets['node-tooltip-variable']);
        this.commonService.session.style.widgets['link-tooltip-variable'] = this.ensureArray(this.commonService.session.style.widgets['link-tooltip-variable']);
        let that = this;

        if (this.IsDataAvailable === true && this.zoom === null) {

            console.log('--- TwoD InitView IsDataAvailable true');
            // populate this.twoD.FieldList with [None, ...nodeFields]
            this.FieldList = [];
            this.FieldList.push({ label: "None", value: "None" });
            this.commonService.getStyleableNodeFields().forEach(d => {
                this.FieldList.push(
                    {
                        label: this.commonService.capitalize(d.replace("_", "")),
                        value: d
                    });
            });

            // populate this.ToolTipFieldList and this.LinkToolTipList
            this.ToolTipFieldList = [];
            this.LinkToolTipList = [];
            this.ToolTipFieldList.push({ label: "None", value: "None" });
            this.commonService.session.data['linkFields'].map((d, i) => {
                if (d == 'source') {
                    let data = [
                        {
                            label: 'Source ID',
                            value: 'source_id'
                        },
                        // {
                        //     label: 'Source Index',
                        //     value: 'source_index'
                        // }
                    ]
                    this.ToolTipFieldList = this.ToolTipFieldList.concat(data);
                    this.LinkToolTipList = this.LinkToolTipList.concat(data)
                } else if (d == 'target') {
                    let data = [
                        {
                            label: 'Target ID',
                            value: 'target_id'
                        },
                        // {
                        //     label: 'Target Index',
                        //     value: 'target_index'
                        // }
                    ]
                    this.ToolTipFieldList = this.ToolTipFieldList.concat(data);
                    this.LinkToolTipList = this.LinkToolTipList.concat(data)
                } else {
                    this.LinkToolTipList.push(
                        {
                            label: this.commonService.capitalize(d.replace("_", "")),
                            value: d
                        });
                    this.ToolTipFieldList.push(
                        {
                            label: this.commonService.capitalize(d.replace("_", "")),
                            value: d
                        });
                }
            });

            this.EvidenceLinkFieldList = [{ label: 'None', value: 'None' }].concat(
                this.commonService.session.data.linkFields
                    .filter((field: string) => (
                        String(field).trim().length > 0
                        && !String(field).startsWith('evidence_')
                        && !['index', 'source', 'target', 'visible', 'cluster', 'origin', 'nn', 'directed'].includes(field)
                    ))
                    .map((field: string) => ({ label: this.commonService.titleize(field), value: field }))
            );
            this.EvidenceNodeFieldList = [{ label: 'None', value: 'None' }].concat(
                this.commonService.session.data.nodeFields
                    .filter((field: string) => (
                        String(field).trim().length > 0
                        && !['index', 'selected', 'cluster', 'visible', 'degree', 'origin'].includes(field)
                    ))
                    .map((field: string) => ({ label: this.commonService.titleize(field), value: field }))
            );


            this.halfWidth = $('#network').parent().width() / 2;
            this.halfHeight = $('#network').parent().parent().parent().height() / 2;

            // let networkData = {
            //     nodes: this.commonService.getVisibleNodes(),
            //     links: this.commonService.getVisibleLinks()
            // }

            // this.data = this.commonService.convertToGraphDataArray(networkData);

            // if (this.debugMode) {
            //     console.log('data: ', this.data);
            // }

            // this._rerender();

            // Used for timeline mode, TODO: update to use an RxJS Observable
            $(document).off("node-visibility.twoD").on("node-visibility.twoD", function () {
                console.log('node-visibility called');
                that._rerender(true);
            });

            // $(document).on("link-visibility", async function () {

            // });

            // $(document).on("cluster-visibility", function () {

            // });

            $(document).off("node-selected.twoD").on("node-selected.twoD", function () {
                const mtSelectedNodes = that.commonService.getVisibleNodes().filter(n => n.selected);
                const mtSelectedNodeIds = mtSelectedNodes.map(n => n._id || n.id);

                if (that.sigmaActive) {
                  that.sigmaRenderer?.selectNodes(mtSelectedNodeIds);
                } else if (that.cy) {
                  // Clear Cytoscape selection and apply the renderer-neutral
                  // selection stored by search, tables, maps, and other views.
                  that.cy.elements().unselect();
                  if (mtSelectedNodeIds.length > 0) {
                    const selector = mtSelectedNodeIds.map(id => `#${id}`).join(', ');
                    that.cy.nodes(selector).select();
                  }
                }

                if (mtSelectedNodeIds.length > 0) {
                  that.selectedNodeId = mtSelectedNodeIds[mtSelectedNodeIds.length - 1]; // keep last-selected for UI logic only
                } else {
                  that.selectedNodeId = undefined;
                }

                that.commonService.updateStatistics();
              
                if (that.debugMode) {
                  console.log('node-selected in 2d ids: ', mtSelectedNodeIds);
                }
              });
              

            if (this.widgets['background-color']) $('#cy').css('background-color', this.widgets['background-color']);
            
            console.log('--- TwoD InitView onStatisticsChanged');
            this.commonService.onStatisticsChanged();

            console.log('--- TwoD InitView loadSettings');
            this.loadSettings();

            console.log('--- TwoD InitView End');
        } else {
            console.log('--- TwoD InitView DATA NOTE AVAILABLE');
        }


    }

    // Method to ensure the value is an array
    ensureArray(value: any): any[] {
        if (Array.isArray(value)) {
            return value; // It's already an array, return as is
        } else if (value !== null && value !== undefined) {
            return [value]; // Not an array, but has a value, wrap it in an array
        } else {
            return []; // No value, return an empty array
        }
    }

    /**
     * @returns an array [X, Y] of the position of mouse relative to twodcomponent. Global position (i.e. d3.event.pageX) doesn't work for a dashboard
     */
    getRelativeMousePosition(event) {
        // Get position based on the active renderer container. Sigma does not
        // create the legacy #cy element, so tooltip placement must not depend
        // on that element being present.
        const rendererContainer = (this.sigmaActive
            ? this.sigmaContainer?.nativeElement
            : this.cyContainer?.nativeElement) as HTMLElement | undefined;
        const rect = rendererContainer?.getBoundingClientRect();
        if (!rect) return [0, 0];
        const X = event['clientX'] - rect.left;
        const Y = event['clientY'] - rect.top;
        return [X, Y];
    }


    /**
     * Updates calculated resolution based on scale
     * @param event Event from scale input
     */
    updateCalculatedResolution(): void {
        const rendererContainer = this.sigmaActive ? this.sigmaContainer : this.cyContainer;
        if (!rendererContainer?.nativeElement) return;
        let height = Math.floor(rendererContainer.nativeElement.offsetHeight * this.SelectedNetworkExportScaleVariable);
        let width  = Math.floor(rendererContainer.nativeElement.offsetWidth  * this.SelectedNetworkExportScaleVariable);

        this.CalculatedResolution = `${width} x ${height}`;
    }

    /**
     * Opens Global Setting Dialog
     */
    showGlobalSettings(event?: MouseEvent) {
        //console.log("threshold: ",  this.commonService.GlobalSettingsModel.SelectedLinkThresholdVariable);
        this.DisplayGlobalSettingsDialogEvent.emit(createGlobalSettingsDialogRequest('Styling', event));
    }


    /**
     * Debounced version of the _rerender function.
     * Delays the execution until after 1000ms have elapsed since the last call.
     */
    debouncedRerender() {
        const debounceDelay = 1000; // 1 second
    
        if (this.rerenderTimeout) {
            clearTimeout(this.rerenderTimeout);
        }
    
        this.rerenderTimeout = setTimeout(() => {
            this._rerender(); // Call the actual rerender method
            this.rerenderTimeout = null; // Clear the timeout reference
        }, debounceDelay);
    }

    private getCustomNodeSvgExportReplacementList(): CustomNodeSvgExportReplacement[] {
        const replacements: CustomNodeSvgExportReplacement[] = [];
        if (!this.cy) {
            return replacements;
        }

        const graphBounds = this.cy.elements().boundingBox();
        this.cy.nodes().forEach(node => {
            const shapeKey = node.data('shapeKey');
            if (!isCustomNodeIconShape(shapeKey)) {
                return;
            }
            if (node.data('mixedColorImage')) {
                return;
            }

            const vectorData = getCustomNodeShapeVectorData(shapeKey);
            if (!vectorData) {
                return;
            }

            const position = node.position();
            const padding = Number(node.numericStyle('padding')) || 0;
            const paddingX2 = padding * 2;
            const nodeTotalWidth = node.width() + paddingX2;
            const nodeTotalHeight = node.height() + paddingX2;
            const containScale = Math.min(nodeTotalWidth / vectorData.width, nodeTotalHeight / vectorData.height);
            const exportWidth = vectorData.width * containScale;
            const exportHeight = vectorData.height * containScale;
            const nodeColor = node.data('nodeColor') || this.getNodeColor(node.data())[0];
            replacements.push({
                exportHeight,
                exportWidth,
                exportX: (position.x - graphBounds.x1 - (nodeTotalWidth / 2)) + ((nodeTotalWidth - exportWidth) / 2),
                exportY: (position.y - graphBounds.y1 - (nodeTotalHeight / 2)) + ((nodeTotalHeight - exportHeight) / 2),
                fillColor: nodeColor,
                fillPath: vectorData.fillPath,
                path: vectorData.path,
                strokeColor: nodeColor,
                strokeWidth: 4,
                width: vectorData.width,
                height: vectorData.height
            });
        });

        return replacements;
    }

    private getSvgLengthAttribute(element: Element, attributeName: string): number | null {
        const attributeValue = element.getAttribute(attributeName);
        if (!attributeValue) {
            return null;
        }

        const numericValue = parseFloat(attributeValue);
        return Number.isFinite(numericValue) ? numericValue : null;
    }

    private getSvgImageHref(image: Element): string | null {
        const xlinkNamespace = 'http://www.w3.org/1999/xlink';
        return image.getAttribute('href')
            || image.getAttributeNS(xlinkNamespace, 'href')
            || image.getAttribute('xlink:href');
    }

    private hasClipPathAncestor(element: Node | null): boolean {
        let current: Node | null = element?.parentNode ?? null;
        while (current) {
            if (current.nodeType === Node.ELEMENT_NODE) {
                const currentElement = current as Element;
                if (currentElement.tagName.toLowerCase() === 'g' && !!currentElement.getAttribute('clip-path')) {
                    return true;
                }
            }

            current = current.parentNode;
        }

        return false;
    }

    private getSvgTranslateTransform(element: Element): { x: number; y: number } | null {
        const transformValue = element.getAttribute('transform');
        if (!transformValue) {
            return null;
        }

        const translateMatch = transformValue.match(/translate\(\s*([-+]?\d*\.?\d+(?:e[-+]?\d+)?)\s*,?\s*([-+]?\d*\.?\d+(?:e[-+]?\d+)?)\s*\)/i);
        if (!translateMatch) {
            return null;
        }

        const x = parseFloat(translateMatch[1]);
        const y = parseFloat(translateMatch[2]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
            return null;
        }

        return { x, y };
    }

    private findMatchingCustomNodeSvgExportReplacement(
        image: Element,
        replacements: CustomNodeSvgExportReplacement[],
        usedReplacements: Set<CustomNodeSvgExportReplacement>
    ): CustomNodeSvgExportReplacement | null {
        const imageWidth = this.getSvgLengthAttribute(image, 'width');
        const imageHeight = this.getSvgLengthAttribute(image, 'height');
        const imageTranslate = this.getSvgTranslateTransform(image);
        if (imageWidth === null || imageHeight === null || !imageTranslate) {
            return null;
        }

        let bestMatch: CustomNodeSvgExportReplacement | null = null;
        let bestScore = Number.POSITIVE_INFINITY;
        for (const replacement of replacements) {
            if (usedReplacements.has(replacement)) {
                continue;
            }

            const score =
                Math.abs(replacement.exportX - imageTranslate.x)
                + Math.abs(replacement.exportY - imageTranslate.y)
                + Math.abs(replacement.exportWidth - imageWidth)
                + Math.abs(replacement.exportHeight - imageHeight);
            if (score < bestScore) {
                bestScore = score;
                bestMatch = replacement;
            }
        }

        return bestMatch;
    }

    private createCustomNodeVectorExportElement(
        doc: XMLDocument,
        sourceImage: SVGImageElement,
        replacement: CustomNodeSvgExportReplacement
    ): SVGGElement {
        const svgNamespace = 'http://www.w3.org/2000/svg';
        const vectorGroup = doc.createElementNS(svgNamespace, 'g');
        const attributesToCopy = ['opacity', 'style', 'clip-path'];

        for (const attributeName of attributesToCopy) {
            const attributeValue = sourceImage.getAttribute(attributeName);
            if (attributeValue) {
                vectorGroup.setAttribute(attributeName, attributeValue);
            }
        }

        const imageWidth = this.getSvgLengthAttribute(sourceImage, 'width') ?? replacement.exportWidth;
        const imageHeight = this.getSvgLengthAttribute(sourceImage, 'height') ?? replacement.exportHeight;
        const imageX = this.getSvgLengthAttribute(sourceImage, 'x') ?? 0;
        const imageY = this.getSvgLengthAttribute(sourceImage, 'y') ?? 0;
        const imageTransform = sourceImage.getAttribute('transform') || '';
        const transforms: string[] = [];
        if (imageX !== 0 || imageY !== 0) {
            transforms.push(`translate(${imageX}, ${imageY})`);
        }
        if (imageTransform) {
            transforms.push(imageTransform);
        }
        if (transforms.length) {
            vectorGroup.setAttribute('transform', transforms.join(' '));
        }
        vectorGroup.setAttribute('aria-hidden', 'true');

        const scaleGroup = doc.createElementNS(svgNamespace, 'g');
        scaleGroup.setAttribute('transform', `scale(${imageWidth / replacement.width}, ${imageHeight / replacement.height})`);

        const group = doc.createElementNS(svgNamespace, 'g');
        group.setAttribute('transform', `translate(0, ${replacement.height}) scale(1,-1)`);

        const fillPath = doc.createElementNS(svgNamespace, 'path');
        fillPath.setAttribute('d', replacement.fillPath);
        fillPath.setAttribute('fill', replacement.fillColor);
        fillPath.setAttribute('stroke', 'none');
        group.appendChild(fillPath);

        const outlinePath = doc.createElementNS(svgNamespace, 'path');
        outlinePath.setAttribute('d', replacement.path);
        outlinePath.setAttribute('fill', 'none');
        outlinePath.setAttribute('stroke', replacement.strokeColor);
        outlinePath.setAttribute('stroke-width', `${replacement.strokeWidth}`);
        outlinePath.setAttribute('stroke-linecap', 'round');
        outlinePath.setAttribute('stroke-linejoin', 'round');
        group.appendChild(outlinePath);

        scaleGroup.appendChild(group);
        vectorGroup.appendChild(scaleGroup);
        return vectorGroup;
    }

    private replaceExportedCustomNodeImagesWithVectorShapes(doc: XMLDocument): void {
        const replacementList = this.getCustomNodeSvgExportReplacementList();
        if (replacementList.length === 0) {
            return;
        }

        const images = Array.from(doc.getElementsByTagName('image'))
            .filter(image => {
                const href = this.getSvgImageHref(image);
                return !!href
                    && href.startsWith('data:image/png;base64,')
                    && this.hasClipPathAncestor(image);
            });
        const usedReplacements = new Set<CustomNodeSvgExportReplacement>();

        images.forEach(image => {
            const replacement = this.findMatchingCustomNodeSvgExportReplacement(image, replacementList, usedReplacements);
            if (!replacement || !image.parentNode) {
                return;
            }

            usedReplacements.add(replacement);
            const vectorElement = this.createCustomNodeVectorExportElement(doc, image as SVGImageElement, replacement);
            image.parentNode.replaceChild(vectorElement, image);
        });
    }

    private addCollapsedPieSvgExportImages(doc: XMLDocument): void {
        if (!this.cy) {
            return;
        }

        const svgNamespace = 'http://www.w3.org/2000/svg';
        const xlinkNamespace = 'http://www.w3.org/1999/xlink';
        const svgRoot = doc.documentElement;
        let definitions = doc.getElementsByTagName('defs')[0];
        if (!definitions) {
            definitions = doc.createElementNS(svgNamespace, 'defs') as SVGDefsElement;
            svgRoot.insertBefore(definitions, svgRoot.firstChild);
        }

        const rootGroup = Array.from(svgRoot.children)
            .find(element => element.tagName.toLowerCase() === 'g');
        const graphGroup = rootGroup
            ? Array.from(rootGroup.children).find(element => (
                element.tagName.toLowerCase() === 'g'
                && element.hasAttribute('transform')
            ))
            : null;

        if (!graphGroup) {
            return;
        }

        const trailingTransformReset = Array.from(graphGroup.children)
            .find(element => element.tagName.toLowerCase() === 'g' && element.childElementCount === 0) || null;

        this.cy.nodes(':visible')
            .filter((node: any) => (
                node.data('isCollapsedAggregate') === true
                && String(node.data('pieBackgroundImage') || '').startsWith('data:image/')
            ))
            .forEach((node: any, index: number) => {
                const href = String(node.data('pieBackgroundImage'));
                const width = Number(node.width());
                const height = Number(node.height());
                const position = node.position();
                if (
                    !Number.isFinite(width)
                    || !Number.isFinite(height)
                    || width <= 0
                    || height <= 0
                    || !Number.isFinite(position?.x)
                    || !Number.isFinite(position?.y)
                ) {
                    return;
                }

                const x = position.x - (width / 2);
                const y = position.y - (height / 2);
                const matchTolerance = Math.max(4, (width + height) * 0.1);
                const existingImage = Array.from(doc.getElementsByTagName('image'))
                    .find(image => {
                        const imageHref = this.getSvgImageHref(image);
                        if (
                            !imageHref
                            || !imageHref.startsWith('data:image/')
                            || image.getAttribute('data-microbetrace-collapsed-pie-image') === 'true'
                            || !this.hasClipPathAncestor(image)
                        ) {
                            return false;
                        }

                        if (imageHref === href) {
                            return true;
                        }

                        const imageTranslate = this.getSvgTranslateTransform(image);
                        const imageX = imageTranslate?.x ?? this.getSvgLengthAttribute(image, 'x');
                        const imageY = imageTranslate?.y ?? this.getSvgLengthAttribute(image, 'y');
                        const imageWidth = this.getSvgLengthAttribute(image, 'width');
                        const imageHeight = this.getSvgLengthAttribute(image, 'height');
                        if (imageX === null || imageY === null || imageWidth === null || imageHeight === null) {
                            return false;
                        }

                        const score = Math.abs(imageX - x)
                            + Math.abs(imageY - y)
                            + Math.abs(imageWidth - width)
                            + Math.abs(imageHeight - height);
                        return score <= matchTolerance;
                    });
                if (existingImage) {
                    existingImage.setAttribute('data-microbetrace-collapsed-pie-image', 'true');
                    return;
                }

                const clipId = `microbetrace-collapsed-pie-clip-${index}`;
                const clipPath = doc.createElementNS(svgNamespace, 'clipPath');
                clipPath.setAttribute('id', clipId);
                clipPath.setAttribute('clipPathUnits', 'userSpaceOnUse');

                const clipCircle = doc.createElementNS(svgNamespace, 'circle');
                clipCircle.setAttribute('cx', `${position.x}`);
                clipCircle.setAttribute('cy', `${position.y}`);
                clipCircle.setAttribute('r', `${Math.min(width, height) / 2}`);
                clipPath.appendChild(clipCircle);
                definitions.appendChild(clipPath);

                const clippedGroup = doc.createElementNS(svgNamespace, 'g');
                clippedGroup.setAttribute('clip-path', `url(#${clipId})`);

                const image = doc.createElementNS(svgNamespace, 'image');
                image.setAttribute('x', `${x}`);
                image.setAttribute('y', `${y}`);
                image.setAttribute('width', `${width}`);
                image.setAttribute('height', `${height}`);
                image.setAttribute('preserveAspectRatio', 'xMidYMid slice');
                image.setAttribute('data-microbetrace-collapsed-pie-image', 'true');
                image.setAttribute('href', href);
                image.setAttributeNS(xlinkNamespace, 'xlink:href', href);
                clippedGroup.appendChild(image);
                graphGroup.insertBefore(clippedGroup, trailingTransformReset);
            });
    }

    private addCollapsedPieSvgExportOutlines(doc: XMLDocument): void {
        const svgNamespace = 'http://www.w3.org/2000/svg';
        const borderWidth = getCollapsedAggregateBorderWidth(this.widgets?.['node-border-width']);
        if (borderWidth <= 0) {
            return;
        }

        const images = Array.from(doc.getElementsByTagName('image'))
            .filter(image => {
                const href = this.getSvgImageHref(image);
                return !!href
                    && href.startsWith('data:image/')
                    && image.getAttribute('data-microbetrace-collapsed-pie-image') === 'true'
                    && this.hasClipPathAncestor(image);
            });

        images.forEach(image => {
            if (!image.parentNode) {
                return;
            }

            const imageWidth = this.getSvgLengthAttribute(image, 'width');
            const imageHeight = this.getSvgLengthAttribute(image, 'height');
            if (imageWidth === null || imageHeight === null || imageWidth <= 0 || imageHeight <= 0) {
                return;
            }

            const imageX = this.getSvgLengthAttribute(image, 'x') ?? 0;
            const imageY = this.getSvgLengthAttribute(image, 'y') ?? 0;
            const radius = Math.max(0.1, Math.min(imageWidth, imageHeight) / 2);
            const outline = doc.createElementNS(svgNamespace, 'circle');
            outline.setAttribute('cx', `${imageX + (imageWidth / 2)}`);
            outline.setAttribute('cy', `${imageY + (imageHeight / 2)}`);
            outline.setAttribute('r', `${radius}`);
            outline.setAttribute('fill', 'none');
            outline.setAttribute('stroke', '#000000');
            outline.setAttribute('stroke-width', `${borderWidth}`);
            outline.setAttribute('stroke-opacity', '1');
            outline.setAttribute('data-microbetrace-collapsed-pie-outline', 'true');

            const imageTransform = image.getAttribute('transform');
            if (imageTransform) {
                outline.setAttribute('transform', imageTransform);
            }

            image.parentNode.insertBefore(outline, image.nextSibling);
        });
    }

    /**
     * Hides export pane, sets isExporting variable to true and calls exportWork2 to export the twoD network image
     */
    async exportVisualization(event): Promise<void> {

        // Prepare export options
        const exportOptions: ExportOptions = {
            filename: this.SelectedNetworkExportFilenameVariable,
            filetype: this.SelectedNetworkExportFileTypeListVariable,
            scale: this.SelectedNetworkExportScaleVariable,
            quality: this.SelectedNetworkExportQualityVariable,
        };
    
        // Set export options in the service and allow the global progress
        // overlay to paint before any canvas readback work begins.
        this.exportService.setExportOptions(exportOptions);
        this.Show2DExportPane = false;
        this.exportService.beginExport('Preparing network image', 5);
        await this.exportService.waitForUiPaint();
        const polygonColorTableElement = this.getPolygonColorTableElementForExport();
        const shouldExportPolygonColorTable = this.shouldDisplayPolygonColorTable();

        try {
            if (this.sigmaActive) {
                this.exportService.updateExportProgress('Capturing visible network layers', 15);
                const composite = await this.exportRendererComposite(
                    this.SelectedNetworkExportScaleVariable,
                    this.SelectedNetworkExportFileTypeListVariable === 'svg'
                );
                const elementsToExport: HTMLTableElement[] = [];
                if (shouldExportPolygonColorTable && polygonColorTableElement) {
                    elementsToExport.push(polygonColorTableElement);
                }
                if (window.getComputedStyle(this.networkStatisticsTable.nativeElement.parentElement).display === 'block') {
                    elementsToExport.push(this.networkStatisticsTable.nativeElement);
                }
                this.exportService.updateExportProgress('Composing network and key tables', 45);
                if (this.SelectedNetworkExportFileTypeListVariable === 'svg') {
                    this.exportService.requestSVGExport(elementsToExport, composite.svg, true, true, true);
                } else {
                    // Raster exports compose the captured renderer canvas directly.
                    // This avoids both a full DOM clone and a nested SVG/PNG decode.
                    this.exportService.requestRendererRasterExport(
                        composite.canvas,
                        composite.width,
                        composite.height,
                        elementsToExport,
                        true,
                        true,
                        true
                    );
                }
                return;
            }

            if (this.SelectedNetworkExportFileTypeListVariable == 'svg') {

                this.exportService.updateExportProgress('Building network SVG', 20);
                let options = { scale: 1, full: true, bg: this.commonService.session.style.widgets['background-color'] || '#ffffff'};
                let content = (this.cy as any).svg(options);

                // Add 10px of padding around network
                const parser = new DOMParser();
                const doc = parser.parseFromString(content, 'image/svg+xml');
                this.addCollapsedPieSvgExportImages(doc);
                this.replaceExportedCustomNodeImagesWithVectorShapes(doc);
                this.addCollapsedPieSvgExportOutlines(doc);
                const svg1 = doc.documentElement;
                svg1.setAttribute('height', (parseFloat(svg1.getAttribute('height'))+20).toString());
                svg1.setAttribute('width', (parseFloat(svg1.getAttribute('width'))+20).toString());
                let svgString = new XMLSerializer().serializeToString(svg1);
                content = svgString.replace('<g>', `<g transform="translate(10, 10)">`)

                let elementsToExport: HTMLTableElement[] = [];
                if (shouldExportPolygonColorTable && polygonColorTableElement) {
                    elementsToExport.push(polygonColorTableElement);
                }
                if (window.getComputedStyle(this.networkStatisticsTable.nativeElement.parentElement).display == 'block') {
                    elementsToExport.push(this.networkStatisticsTable.nativeElement)
                }
                this.exportService.requestSVGExport(elementsToExport, content, true, true, true);

            } else {
                // Request export
                let elementsToExport: HTMLElement[] = [this.exportContainer.nativeElement];
                if (shouldExportPolygonColorTable && polygonColorTableElement) {
                    elementsToExport.push(polygonColorTableElement);
                }
                if (window.getComputedStyle(this.networkStatisticsTable.nativeElement.parentElement).display == 'block') {
                    elementsToExport.push(this.networkStatisticsTable.nativeElement);
                }
                this.exportService.requestExport(elementsToExport, true, true, true);
            }
        } catch (error) {
            this.exportService.failExport('Export could not be completed');
            console.error('Error preparing network export:', error);
        }
    }

    /**
     * Sets this.isExportClosed to true
     */
    onCloseExport() {
        this.isExportClosed = true;
    }

    /**
     * Handles file type change
     * @param event New file type value
     */
    onNetworkExportFiletypeChange(event: any): void {
        this.SelectedNetworkExportFileTypeListVariable = event;

        if (event == "svg") {
                this.ShowAdvancedExport = false;
            }
            else {
                this.ShowAdvancedExport = true;
        }
    }

    /**
     * Toggles advanced export options visibility
     */
    toggleAdvancedExport(): void {
        this.ShowAdvancedExport = !this.ShowAdvancedExport;
    }

    /**
     * Handles filename change
     * @param event New filename value
     */
    onDataChange(event: any): void {
        this.SelectedNetworkExportFilenameVariable = event;
    }

    /**
     * When the svg is clicked, this function is called and it removes color transparency slider that appears when updating color transparency in node/link color tables
     */
    networkWhitespaceClicked(): void {

        // The color transparency slider should dissapear if clicked out
        $("#color-transparency-wrapper").css({
            display: "none"
        });

        this.getSessionNetworkNodes().forEach(node => {
            node.selected = false;
        });
    }

  
    /**
     * Generates Polygon Color Selection Table, updates polygonColorMap and polygonAlphaMap functions, and then calls render to show/update network
     * 
     */
    updatePolygonColors(tableSelector: string = this.getActivePolygonColorTableSelector()) {
        const microbeTrace = this.commonService.visuals.microbeTrace;
        const legacyPolygonHeader = this.commonService.session.style.overwrite?.['polygonColorHeaderVariable'] === this.widgets['polygons-foci']
            ? this.commonService.session.style.overwrite?.['polygonColorHeaderTitle']
            : undefined;
        const valueColumnName = microbeTrace?.getKeyTableColumnDisplayName(
            'polygon-color',
            'value',
            legacyPolygonHeader ?? 'Group ' + this.commonService.titleize(this.widgets['polygons-foci'])
        ) ?? (legacyPolygonHeader ?? 'Group ' + this.commonService.titleize(this.widgets['polygons-foci']));
        const countColumnName = microbeTrace?.getKeyTableColumnDisplayName('polygon-color', 'count', 'Count') ?? 'Count';
        const frequencyColumnName = microbeTrace?.getKeyTableColumnDisplayName('polygon-color', 'frequency', 'Frequency') ?? 'Frequency';

        this.polygonColorTableHeaders = {
            value: valueColumnName,
            count: countColumnName,
            frequency: frequencyColumnName
        };

        if (!this.commonService.session.style['polygonValueNames']) this.commonService.session.style['polygonValueNames'] = {};
        const aggregates = this.commonService.createPolygonColorMap().reduce((acc, item) => {
            acc[item.key] = item.values.length;
            return acc;
        }, {} as Record<string, number>)
        const values = Object.keys(aggregates);

        if (this.widgets["polygon-color-table-counts-sort"] == "ASC") {
            values.sort((a, b) => aggregates[a] - aggregates[b]);
        } else if (this.widgets["polygon-color-table-name-sort"] == "ASC") {
            values.sort((a, b) => String(a).localeCompare(String(b)));
        } else if (this.widgets["polygon-color-table-counts-sort"] == "DESC") {
            values.sort((a, b) => aggregates[b] - aggregates[a]);
        } else {
            values.sort((a, b) => String(b).localeCompare(String(a)));
        }

        let total = 0;
        values.forEach(d => total += aggregates[d]);

        this.polygonColorRows = values.map(value => {
            const polygonValueNames = this.commonService.session.style['polygonValueNames'];
            const displayName = Object.prototype.hasOwnProperty.call(polygonValueNames, value)
                ? polygonValueNames[value]
                : this.commonService.titleize(String(value));
            const polygonGroup = this.commonService.temp.polygonGroups.find(x => x.key == value);

            return {
                rawValue: value,
                trackKey: `polygon-color-${String(value)}`,
                displayName,
                count: aggregates[value],
                frequency: total === 0 ? '' : (aggregates[value] / total).toLocaleString(),
                color: this.commonService.temp.style.polygonColorMap(value),
                alpha: this.commonService.temp.style.polygonAlphaMap(value),
                index: polygonGroup?.index
            };
        });

        this.cdref.markForCheck();
    }

    onPolygonKeyTableColumnNameChange(change: StyleKeyTableColumnNameChange): void {
        this.commonService.visuals.microbeTrace?.setKeyTableColumnDisplayName(
            change.table,
            change.column,
            change.displayName
        );
        this.cdref.markForCheck();
    }

    onPolygonColorRowNameChange(change: StyleKeyTableRowNameChange): void {
        if (!this.commonService.session.style['polygonValueNames']) {
            this.commonService.session.style['polygonValueNames'] = {};
        }

        this.commonService.session.style['polygonValueNames'][String(change.value)] = change.displayName;
        this.cdref.markForCheck();
    }

    onPolygonColorTableColorChange(change: StyleKeyTableColorChange): void {
        const polygonGroup = this.commonService.temp.polygonGroups.find(x => x.key == change.value);
        const locInPolygonColors = polygonGroup?.index ?? change.row.index;
        if (locInPolygonColors === undefined || locInPolygonColors === null) {
            return;
        }

        this.commonService.session.style['polygonColors'].splice(locInPolygonColors, 1, change.color);
        this.commonService.createPolygonColorMap();
        this.updatePolygonColors();
        this.updateGroupNodeColors();
    }

    onPolygonColorAlphaRequested(request: StyleKeyTableAlphaRequest): void {
        const input = showColorTransparencyPicker(
            request.event,
            this.commonService.temp.style.polygonAlphaMap(request.value)
        );
        if (!input) {
            return;
        }

        $(input)
            .off("change")
            .one("change", event => {
                const polygonGroup = this.commonService.temp.polygonGroups.find(x => x.key == request.value);
                const locInPolygonAlphas = polygonGroup?.index ?? request.row.index;
                if (locInPolygonAlphas === undefined || locInPolygonAlphas === null) {
                    return;
                }

                this.commonService.session.style['polygonAlphas'].splice(
                    locInPolygonAlphas,
                    1,
                    parseFloat((event.target['value'] as string))
                );
                this.commonService.temp.style.polygonAlphaMap = d3
                    .scaleOrdinal(this.commonService.session.style['polygonAlphas'])
                    .domain(this.commonService.temp.polygonGroups.map(d => d.key));
                $("#color-transparency-wrapper").fadeOut();
                this.updatePolygonColors();
                this.updateGroupNodeColors();
            });
    }

    onPolygonColorSort(column: StyleKeyTableSortColumn): void {
        if (column === 'value') {
            const isAscending = this.widgets["polygon-color-table-name-sort"] === "DESC";
            this.widgets["polygon-color-table-name-sort"] = isAscending ? "ASC" : "DESC";
            this.widgets["polygon-color-table-counts-sort"] = "";
        } else {
            const isAscending = this.widgets["polygon-color-table-counts-sort"] === "DESC";
            this.widgets["polygon-color-table-counts-sort"] = isAscending ? "ASC" : "DESC";
            this.widgets["polygon-color-table-name-sort"] = "";
        }

        this.updatePolygonColors();
    }

    private getDockedPolygonColorTableSelector(): string {
        return '#key-tables-polygon-color-table';
    }

    private getActivePolygonColorTableSelector(): string {
        return this.isPolygonColorTableDocked
            ? this.getDockedPolygonColorTableSelector()
            : '#polygon-color-table';
    }

    private clearPolygonColorTables(): void {
        this.polygonColorRows = [];
        this.cdref.markForCheck();
    }

    public getPolygonColorTableElementForExport(): HTMLTableElement | undefined {
        const selector = this.isPolygonColorTableDocked
            ? this.getDockedPolygonColorTableSelector()
            : '#polygon-color-table';
        return document.querySelector(selector) as HTMLTableElement | undefined;
    }

    private normalizePolygonColorTableDisplayMode(value: any): PolygonColorTableDisplayMode {
        if (value === 'Show' || value === true) {
            return 'Show';
        }

        if (value === 'Hide' || value === false) {
            return 'Hide';
        }

        return 'Dock';
    }

    private setPolygonColorTableDisplayMode(value: any): PolygonColorTableDisplayMode {
        const mode = this.normalizePolygonColorTableDisplayMode(value);
        this.widgets["polygon-color-table-visible"] = mode;
        this.SelectedNetworkTableTypeVariable = mode;
        return mode;
    }

    private getPolygonColorTableDisplayMode(): PolygonColorTableDisplayMode {
        return this.setPolygonColorTableDisplayMode(this.widgets?.["polygon-color-table-visible"]);
    }

    private canDisplayPolygonColorTable(): boolean {
        return !!this.widgets?.['polygons-show']
            && !!this.widgets?.['polygons-color-show'];
    }

    private shouldDisplayPolygonColorTable(): boolean {
        return this.canDisplayPolygonColorTable()
            && this.getPolygonColorTableDisplayMode() !== 'Hide';
    }

    public hasVisibleDockedPolygonColorTable(): boolean {
        return !!this.isPolygonColorTableDocked
            && this.shouldDisplayPolygonColorTable();
    }

    public renderDockedPolygonColorTable(): void {
        this.updatePolygonColors(this.getDockedPolygonColorTableSelector());
        this.updateCountFreqTable('polygon-color');
    }

    public clearDockedPolygonColorTable(): void {
        this.cdref.markForCheck();
    }

    public dockPolygonColorTableIfVisible(): boolean {
        const isVisible = this.shouldDisplayPolygonColorTable();

        if (!isVisible) {
            return false;
        }

        this.setPolygonColorTableDisplayMode('Dock');
        this.closeSettingsPane('polygonColorTableSettings');

        this.syncPolygonColorTableVisibility();
        return true;
    }

    getPolygonColorTableDockButtonTitle(): string {
        return this.isPolygonColorTableDocked ? 'Float table' : 'Dock table';
    }

    private resetPolygonColorTableFloatingPosition(): void {
        const viewportMargin = 16;
        const dialogWidth = Math.min(window.innerWidth * 0.45, 500);
        const dialogHeight = Math.min(window.innerHeight * 0.5, 420);
        const hostElement = this.exportContainer?.nativeElement as HTMLElement | undefined;
        const hostRect = hostElement?.getBoundingClientRect?.();

        let left = hostRect
            ? hostRect.right - dialogWidth - 24
            : window.innerWidth - dialogWidth - viewportMargin;
        let top = hostRect ? hostRect.top + 72 : viewportMargin + 60;

        left = Math.max(viewportMargin, Math.min(left, window.innerWidth - dialogWidth - viewportMargin));
        top = Math.max(viewportMargin, Math.min(top, window.innerHeight - dialogHeight - viewportMargin));

        if (hostRect) {
            const minLeft = Math.max(viewportMargin, hostRect.left + 16);
            const maxLeft = Math.max(minLeft, Math.min(window.innerWidth - dialogWidth - viewportMargin, hostRect.right - dialogWidth - 16));
            const minTop = Math.max(viewportMargin, hostRect.top + 16);
            const maxTop = Math.max(minTop, Math.min(window.innerHeight - dialogHeight - viewportMargin, hostRect.bottom - dialogHeight - 16));

            left = Math.max(minLeft, Math.min(left, maxLeft));
            top = Math.max(minTop, Math.min(top, maxTop));
        }

        this.PolygonColorTableWrapperDialogSettings.setPosition(Math.round(top), Math.round(left));
    }

    private syncPolygonColorTableVisibility(shouldRefresh: boolean = true): void {
        const mode = this.getPolygonColorTableDisplayMode();
        const isVisible = this.shouldDisplayPolygonColorTable();
        const shouldDockTable = isVisible && mode === 'Dock';
        const shouldShowFloatingDialog = isVisible && mode === 'Show';

        this.isPolygonColorTableDocked = shouldDockTable;

        if (this.PolygonColorTableWrapperDialogSettings.isVisible !== shouldShowFloatingDialog) {
            this.PolygonColorTableWrapperDialogSettings.setVisibility(shouldShowFloatingDialog);
        }

        this.cdref.markForCheck();

        if (!isVisible) {
            this.clearPolygonColorTables();
            this.commonService.visuals.microbeTrace?.refreshDockedKeyTablesView();
            this.commonService.visuals.microbeTrace?.closeDockedKeyTablesViewIfUnused();
            return;
        }

        if (shouldDockTable) {
            this.commonService.visuals.microbeTrace?.ensureDockedKeyTablesViewVisible(false);

            if (!shouldRefresh) {
                this.commonService.visuals.microbeTrace?.refreshDockedKeyTablesView();
                return;
            }

            setTimeout(() => {
                this.updateGroupNodeColors();
                this.commonService.visuals.microbeTrace?.refreshDockedKeyTablesView();
            }, 0);
            return;
        }

        this.commonService.visuals.microbeTrace?.refreshDockedKeyTablesView();
        this.commonService.visuals.microbeTrace?.closeDockedKeyTablesViewIfUnused();

        if (!shouldRefresh) {
            return;
        }

        setTimeout(() => {
            this.updatePolygonColors();
            this.updateGroupNodeColors();
            this.updateCountFreqTable('polygon-color');
        }, 0);
    }

    togglePolygonColorTableDocking(event?: Event): void {
        event?.stopPropagation();
        const nextMode: PolygonColorTableDisplayMode = this.isPolygonColorTableDocked ? 'Show' : 'Dock';
        this.setPolygonColorTableDisplayMode(nextMode);

        if (nextMode === 'Show') {
            this.resetPolygonColorTableFloatingPosition();
        }

        this.closeSettingsPane('polygonColorTableSettings');
        this.syncPolygonColorTableVisibility();
    }

    onPolygonColorTableDialogHide(): void {
        if (
            this.isPolygonColorTableDocked
            || this.getPolygonColorTableDisplayMode() !== 'Show'
            || !this.canDisplayPolygonColorTable()
            || !this.viewActive
        ) {
            return;
        }

        this.onPolygonColorTableChange('Hide');
    }

    public handleKeyTablesViewClosed(): void {
        if (!this.isPolygonColorTableDocked) {
            return;
        }

        this.setPolygonColorTableDisplayMode('Hide');
        this.resetPolygonColorTableFloatingPosition();
        this.syncPolygonColorTableVisibility();
    }

    /**
     * This function is called when polygon-show widget is updated from the template.
     * That widget controls whether polygons are shown or not
     * 
     */
    polygonsToggle(flag: boolean, refreshCollapse: boolean = true) {

        this.widgets['polygons-show'] = flag;

        if (!flag) {
            this.updateNodeGrouping(false);
        }

        if (refreshCollapse && this.isNodeCollapseEnabled()) {
            this.refreshNodeCollapseRender();
        } else if (flag) {
            this.updateNodeGrouping(flag);
        }
        this.cdref.markForCheck();

        if (flag) {
            this.applyPolygonLabelStyle();
        } else {
            $(".polygons-settings-row").slideUp();
            //$('.polygons-label-row').slideUp();
            $("#polygon-color-table-row").slideUp();
            $("#polygon-color-value-row").slideUp();
            this.polygonColorRows = [];
            this.cdref.markForCheck();
        }

        this.syncPolygonColorTableVisibility();
        this.refreshSigmaForStyleChange(true);
    }

    /**
     * Updates node grouping based on the polygons-show flag.
     * @param flag boolean indicating whether to show polygons/groups
     */
    private updateNodeGrouping(flag: boolean): void {
        if (!this.cy) {
            return;
        }

        const cy = this.cy; // Reference to Cytoscape instance

        cy.batch(() => {
            if (flag) {
                this.addParentNodesAndGroupChildren(cy);
            } else {
                this.removeParentNodesAndUngroupChildren(cy);
            }
        });

        // Trigger layout after grouping
        // this.applyLayout();
    }

    /**
     * Adds parent nodes for each group and assigns child nodes to these parents.
     * @param cy Cytoscape instance
     */
    private addParentNodesAndGroupChildren(cy: cytoscape.Core): void {
        // Rebuild compound parents from the currently rendered children. Reusing
        // the previous parents leaves groups missing when filters reveal nodes
        // that were hidden during the prior grouping pass.
        this.removeParentNodesAndUngroupChildren(cy);

        const groupMap: Map<string, cytoscape.NodeSingular[]> = new Map();
        let foci = this.commonService.session.style.widgets['polygons-foci'];
        const includeHiddenNodes = !this.isNodeCollapseEnabled();
        cy.nodes().forEach(node => {
            if (node.hasClass('parent') || (!includeHiddenNodes && node.hasClass('hidden'))) {
                return;
            }

            const groupKey = this.getCyNodeGroupingKey(node, foci);
            if (groupKey !== null) {
                if (!groupMap.has(groupKey)) {
                    groupMap.set(groupKey, []);
                }
                groupMap.get(groupKey)?.push(node);
            }
        });

        const groupedChildCount = Array.from(groupMap.values()).reduce((sum, nodesInGroup) => sum + nodesInGroup.length, 0);
        if (this.shouldSkipSingletonClusterGroups(foci, groupMap.size, groupedChildCount)) {
            this.commonService.temp.polygonGroups = [];
            return;
        }

        const polygonGroups = Array.from(groupMap.entries()).map(([key, values], index) => ({
            key,
            index,
            values: values.map(node => node.data('id'))
        }));

        this.commonService.temp.polygonGroups = polygonGroups;

        groupMap.forEach((nodesInGroup, group) => {
            const parentId = `group-${group}`;
            if (cy.getElementById(parentId).length === 0) {
                let color = this.commonService.session.style.widgets['polygons-color-show'] ? this.commonService.temp.style.polygonColorMap(group) : this.commonService.session.style.widgets['polygon-color'];
                const alphaVal = this.commonService.temp.style.polygonAlphaMap(group) ?? 1;
                cy.add({
                    group: 'nodes',
                    data: { 
                        id: parentId, 
                        label: `${group}`,
                        isParent: true, 
                        nodeColor: color,
                        borderWidth: 1,
                        shape: 'rectangle', 
                        bgOpacity: alphaVal,
                    },
                    classes: 'parent' // Assigning the 'parent' class
                });
            }

            const parent = cy.getElementById(parentId);
            const hasVisibleChild = nodesInGroup.some(node => !node.hasClass('hidden'));
            parent.toggleClass('hidden', !hasVisibleChild);
        });

        groupMap.forEach((nodesInGroup, group) => {
            const parentId = `group-${group}`;
            nodesInGroup.forEach(node => node.move({ parent: parentId }));
        });

          // **Step 6:** Create and Assign the `groups` Object for polygonGroups
          const groups = Array.from(groupMap.entries()).map(([key, values], index) => ({
            key,
            index,
            values: values.map(node => node.data('id'))
        }));


        // Assign the groups to polygonGroups in commonService.temp
        this.commonService.temp.polygonGroups = groups;
    }
    /**
     * Removes all parent (group) nodes and unassigns child nodes from any parents.
     * @param cy Cytoscape instance
     */
    private removeParentNodesAndUngroupChildren(cy: cytoscape.Core): void {
        // Identify all parent nodes by class
        const parentNodes = cy.nodes('.parent');

        // Unassign child nodes from parents
        parentNodes.forEach(parent => {
            cy.nodes(`[parent = "${parent.id()}"]`).forEach(child => {
                child.move({ parent: null });
            });
        });

        // Remove parent nodes
        cy.remove(parentNodes);
    }

    private updateGroupNodeColors(): void {
        if (this.sigmaActive) {
            this.refreshSigmaForStyleChange();
            return;
        }
        const cy = this.cy;
        if (!cy) {
            return;
        }

        cy.nodes('.parent').forEach(parentNode => {
            const groupName = parentNode.data('label'); // Assuming 'label' holds the group name
            let color = this.commonService.session.style.widgets['polygons-color-show'] ? this.commonService.temp.style.polygonColorMap(groupName) : this.commonService.session.style.widgets['polygon-color'];
            // Determine the new color based on the groupColorMap
            const newColor = color || '#000'; // Default to black
            const alphaVal = this.commonService.temp.style.polygonAlphaMap(groupName) ?? 1;  // fallback = 1

            // Update the nodeColor data attribute
            parentNode.data('nodeColor', newColor);
            parentNode.data('bgOpacity', alphaVal);  // <--- The crucial piece!

            // Optionally, update the node's color style if not data-driven
            // parentNode.style('background-color', newColor);
        });

        // Refresh Cytoscape styles to apply changes
        cy.style().update();

        console.log('Group node colors updated.');
    }
    /**
     * This function is called when polygon-color-show widget is updated from the template.
     * This widget controls whether polygon should be colored the same or different.
     */
    polygonColorsToggle(e, syncTableVisibility: boolean = true) {

        console.log('polygonColorsToggle: ', e);

        if (e) {
            this.widgets['polygons-color-show'] = true;
            $("#polygon-color-value-row").slideUp();
            $("#polygon-color-table-row").slideDown();
            if (syncTableVisibility) {
                this.onPolygonColorTableChange(this.widgets["polygon-color-table-visible"]);
            } else {
                this.syncPolygonColorTableVisibility(false);
            }

        }
        else {
            this.widgets['polygons-color-show'] = false;
            $("#polygon-color-value-row").slideDown();
            $("#polygon-color-table-row").slideUp();
            this.polygonColorRows = [];
            this.cdref.markForCheck();
            this.syncPolygonColorTableVisibility();
            setTimeout(() => {
                // first removes polygons, if needed second call add them back
                this.updateNodeGrouping(false);
                if (this.commonService.session.style.widgets['polygons-show']) this.updateNodeGrouping(true);
            }, 200);
        }
        this.refreshSigmaForStyleChange();
    }

    /**
     * This function is called when polygon-color widget is updated from the template. 
     * It is only available when polygon-color-show is false/hide
     * This widget control polygon color when they are all colored the same.
     * 
     * XXXXX I think this function wasn't updated with the move to Angular. 
     * Evaluate whether function can be reduce/eliminated. XXXXX
     */
    onPolygonColorChanged(e) {
        this.widgets["polygon-color"] = e;
        if (this.refreshSigmaForStyleChange()) return;
        this.updateGroupNodeColors();
    }

    /**
     * This function is called when polygon-color-table-visible widget is updated from the template.
     * It is only available when polygon-color-show is true/show
     * This widget controls whether the polygon color table is shown floating, docked, or hidden.
     * 
     */
    polygonColorsTableToggle(e: PolygonColorTableDisplayMode) {

        console.log('polygonColorsTableToggle: ', e);

        this.onPolygonColorTableChange(e);
    }


    /**
     * Gets a list of all visible links objects; Similar to getLlinks(), and commonService.getVisibleLinks()
     * 
     * Each link object has a single origin, so any links that have more than one origin are stored as separed link objects
     * 
     * Each link's source and target are node object
     * @returns a array of link objects; each link's source and target are node object
     */
    getVLinks() {
        let vlinks = this.commonService.getVisibleLinks(true);
        let output = [];
        let n = vlinks.length;
        let nodes = this.getSessionNetworkNodes();
        for (let i = 0; i < n; i++) {
            if (vlinks[i].origin) {
                if (typeof vlinks[i].origin === 'object') {
                    if (vlinks[i].origin.length > 0) {
                        // 0 = current, j = index, l = array
                        vlinks[i].origin.forEach((o, j, l) => {
                            const holder = Object.assign({}, vlinks[i], {
                                origin: o,
                                oNum: j,
                                origins: l.length,
                                source: this.getSessionNetworkNodeByEndpoint(nodes, vlinks[i].source),
                                target: this.getSessionNetworkNodeByEndpoint(nodes, vlinks[i].target)
                            });
                            output.push(holder);
                        });
                    } else {
                        const holder = Object.assign({}, vlinks[i], {
                            oNum: 0,
                            origins: 1,
                            source: this.getSessionNetworkNodeByEndpoint(nodes, vlinks[i].source),
                            target: this.getSessionNetworkNodeByEndpoint(nodes, vlinks[i].target)
                        });
                        output.push(holder);
                    }
                } else {
                    const holder = Object.assign({}, vlinks[i], {
                        oNum: 0,
                        origins: 1,
                        source: this.getSessionNetworkNodeByEndpoint(nodes, vlinks[i].source),
                        target: this.getSessionNetworkNodeByEndpoint(nodes, vlinks[i].target)
                    });
                    //console.log(holder);
                    output.push(holder);
                }
            } else {
                const holder = Object.assign({}, vlinks[i], {
                    origin: 'Unknown',
                    oNum: 0,
                    origins: 1,
                    source: this.getSessionNetworkNodeByEndpoint(nodes, vlinks[i].source),
                    target: this.getSessionNetworkNodeByEndpoint(nodes, vlinks[i].target)
                });
                output.push(holder);
            }
        }

        output = output.filter(x => x.source != undefined && x.target != undefined);
        return output;
    };

    /**
     * Gets a list of all visible links objects; Similar to getVlinks(), and commonService.getVisibleLinks()
     * 
     * A link that has multiple origins is stored as a single object
     * 
     * Each link's source and target are node object
     * @returns a array of link objects; each link's source and target are node object
     */
    getLLinks() {
        let vlinks = this.commonService.getVisibleLinks(true);
        let n = vlinks.length;
        const nodes = this.getSessionNetworkNodes();
        for (let i = 0; i < n; i++) {
            vlinks[i].source = this.getSessionNetworkNodeByEndpoint(nodes, vlinks[i].source);
            vlinks[i].target = this.getSessionNetworkNodeByEndpoint(nodes, vlinks[i].target);
        }
        return vlinks;
    };

    /**
     * Used to calculate the angle between two nodes. It is used when setting link label
     * @param source source node
     * @param target target node
     */
    calcAngle(source, target) {
        return Math.atan((source.y - target.y) / (source.x - target.x)) * this.radToDeg;
    };


    copyID() {
        const id = ($('#copyID').attr('data-clipboard-text') || '').toString();
        if (id) {
            this.clipboard.copy(id);
        }
        this.hideContextMenu();
    }

    /**
     * Used from Context Menu and copy node's sequence to the user's clipboard
     */
    copySeq() {
        const seq = ($('#copySeq').attr('data-clipboard-text') || '').toString();
        if (seq) {
            this.clipboard.copy(seq);
        }
        this.hideContextMenu()
    }

    /**
     * Upon right clicking a node, d, the context menu will appear, which allows the user to option to copy id, copy sequence, or view attributes
     * @param d the node right clicked
     */
    showContextMenu(d, event: MouseEvent, node?) {
        if (!event) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        this.hideTooltip();

        const nodeId = (d?._id ?? d?.id ?? node?.id?.()) as string;
        this.contextMenuNodeId = nodeId || null;
        // if (node && node.select) {
        //     node.select();
        // }

        const idText = (d?._id ?? d?.id ?? '').toString();
        const seqText = (d?.sequence ?? d?.seq ?? '').toString();
        const hasSequence = seqText.trim().length > 0;
        $('#copyID').attr('data-clipboard-text', idText);
        $('#copySeq')
            .attr('data-clipboard-text', seqText)
            .prop('disabled', !hasSequence);

        const x = event.clientX ?? 0;
        const y = event.clientY ?? 0;
        const menu = $('#context-menu');
        const menuWidth = (menu.outerWidth() as number) || 170;
        const menuHeight = (menu.outerHeight() as number) || 140;
        const maxX = Math.max(8, window.innerWidth - menuWidth - 8);
        const maxY = Math.max(8, window.innerHeight - menuHeight - 8);
        const left = Math.max(8, Math.min(x + 8, maxX));
        const top = Math.max(8, Math.min(y + 8, maxY));

        menu
            .stop(true, true)
            .css({
                display: 'block',
                position: 'fixed',
                left: `${left}px`,
                top: `${top}px`,
                opacity: 1,
                'z-index': 1200
            });
    };

    /**
     * Hides the Context Menu
     */
    hideContextMenu() {
        $('#context-menu').stop(true, true).animate({ 'opacity': 0 }, 80, function () {
            $(this).css({ 'z-index': -1, display: 'none' });
        });
    };

    private getContextMenuNodeData() {
        if (!this.contextMenuNodeId) {
            return null;
        }
        const nodeId = this.contextMenuNodeId;
        const allNodes = [
            ...(this.commonService.session.data.nodes || []),
            ...(this.commonService.session.data.nodeFilteredValues || [])
        ];
        return allNodes.find(n => (n?._id ?? n?.id) === nodeId || (n?.id ?? n?._id) === nodeId) || null;
    }

    viewSelectedNodeAttributes() {
        const node = this.getContextMenuNodeData();
        if (!node) {
            this.hideContextMenu();
            return;
        }

        const excludedKeys = new Set(['_id', 'seq', 'data', 'hasDistance', 'x', 'y', 'vx', 'vy', 'selected', 'nodeSize', 'visible', 'index']);
        this.ContextSelectedNodeAttributes = Object.keys(node)
            .filter(key => !excludedKeys.has(key) && !key.startsWith('_'))
            .sort((a, b) => {
                const aIsId = a === 'ID';
                const bIsId = b === 'ID';
                if (aIsId && !bIsId) return -1;
                if (!aIsId && bIsId) return 1;
                return a.localeCompare(b);
            })
            .map(key => {
                const rawValue = node[key];
                let value = '';

                if (rawValue === null || rawValue === undefined) {
                    value = '';
                } else if (Array.isArray(rawValue)) {
                    value = rawValue.join(', ');
                } else if (typeof rawValue === 'object') {
                    value = JSON.stringify(rawValue);
                } else {
                    value = String(rawValue);
                }

                return { attribute: key, value };
            });
        this.ShowNetworkAttributes = true;
        this.hideContextMenu();
        this.cdref.detectChanges();
    }

    /**
     * This function capitalizes the first letter of each word in a string.
     * @param str input string
     * @returns input string with first letter capitalized
     */
    titleize(str: string) {
        return str.replace(/\b\w/g, l => l.toUpperCase());
    }

    /**
     * Generate a tabular HTML string from the data array
     * @param data [ [Col1, ...], ...] - An Array of arrays where arrays within outer array represent different rows and
     *  values within inner array represent the cells within that row
     * @param headers Optional table header cells
     * @returns an HTML string with a table representation of the data
     */
    tabulate(data: any[], headers: any[] = []) {

        let tableHtml = `
            <style>
            div:has(> table#tooltip-table) {
              padding: 0px;
            }

            #tooltip-table {
                border-spacing: 0;
                width: 100%;
                border: 1px solid #ddd;
                z-index: 1000;
            }
            
            #tooltip-table td, #tooltip-table th {
                text-align: left;
                padding: 10px;
                border: 1px solid #ddd;
            }
            
            #tooltip-table tr:nth-child(even) {
                background-color: #f2f2f2;
            }
            
            #tooltip-table tr:nth-child(odd) {
                background-color: #fff;
            }
            </style>
            <table id="tooltip-table">`;

        if (headers.length > 0) {
            tableHtml += '<thead><tr>';
            for (let header of headers) {
                tableHtml += '<th>' + header + '</th>';
            }
            tableHtml += '</tr></thead>';
        }

        tableHtml += '<tbody>';

        for (let row of data) {
            tableHtml += '<tr>';
            for (let cell of row) {
                tableHtml += '<td>' + cell + '</td>';
            }
            tableHtml += '</tr>';
        }
        tableHtml += '</tbody></table>';

        return tableHtml;
    }

    /**
     * Gets data from current node needed for tooltip and displays it in the tooltip also hightlights neighbors if that option is selected
     * @param d a node
     */
    showNodeTooltip(d, event) {
        const tooltipElement = this.tooltipElement?.nativeElement;
        if (!tooltipElement) {
            return;
        }

        // Only show tooltip for nodes, not parent/group nodes
        if(d.isParent) {
            return;
        }

        if (this.widgets['node-highlight']) {
          this.selectedNodeId = d.id;
        }

        let tooltipHtml: string;

        if (d.isCollapsedAggregate) {
          const totalCount = Number(d.totalCount || 0);
          const colorVariable = this.commonService.capitalize(this.widgets['node-color-variable']);
          const collapseMetric = this.getNodeCollapseMetric();
          const meanDistanceLabel = `Mean Distance (${this.getNodeCollapseMetricLabel(collapseMetric)})`;
          const meanDistanceValue = this.formatNodeCollapseDistanceForDisplay(d.meanInternalDistance, collapseMetric);
          const countRows = (d.counts || []).map(count => {
            const countValue = Number(count.count || 0);
            const percent = totalCount > 0 ? (countValue / totalCount * 100).toFixed(1) + '%' : '0.0%';
            return [this.commonService.titleize(count.label), countValue, percent];
          });

          tooltipHtml = this.tabulate([
            ...countRows,
            ['Total', totalCount, ''],
            [meanDistanceLabel, meanDistanceValue, '']
          ], [colorVariable, 'Count', '%']);
        } else {
          let tt_var_len = this.widgets['node-tooltip-variable'].length

          if (tt_var_len == 0) {
            return null;
          } else if (tt_var_len == 1) {
           tooltipHtml =  `${d[this.widgets['node-tooltip-variable'][0]]}`
          } else {
            tooltipHtml =  this.tabulate(this.widgets['node-tooltip-variable'].map(variable => [this.titleize(variable), d[variable]]))
          }
        }

        let [X, Y] = this.getRelativeMousePosition(event);
        d3.select(tooltipElement)
            .html(tooltipHtml)
            .style('position', 'absolute')
            .style('left', (X+ 10) + 'px')
            .style('top', (Y - 10) + 'px')
            .style('z-index', 1000)
            .transition().duration(100)
            .style('opacity', 1);
    }

    /**
     * Gets data from current link needed for tooltip and displays it in the tooltip
     * @param d link
     */
    openConnectionEvidence(link: any): void {
        if (!link) return;
        this.hideTooltip();
        this.commonService.refreshConnectionEvidence();
        this.connectionEvidenceConfig = this.connectionEvidenceService.ensureSessionConfig(this.commonService.session);
        const canonicalLink = this.findCanonicalConnectionLink(link) || link;
        this.selectedConnectionLink = canonicalLink;
        this.selectedConnectionEvidence = this.connectionEvidenceService.assessLink(
            canonicalLink,
            this.commonService.session.data.nodes,
            this.widgets,
            this.connectionEvidenceConfig
        );
        if (this.sigmaActive && canonicalLink?.id !== undefined) {
            this.sigmaRenderer?.setSelectedEdge(String(canonicalLink.id));
        }
        this.cdref.markForCheck();
    }

    closeConnectionEvidence(): void {
        this.selectedConnectionEvidence = null;
        this.selectedConnectionLink = null;
        this.sigmaRenderer?.setSelectedEdge(null);
        this.cy?.edges().unselect();
        this.cdref.markForCheck();
        setTimeout(() => {
            const canvas = this.sigmaActive ? this.sigmaContainer?.nativeElement : this.cyContainer?.nativeElement;
            canvas?.focus?.();
        }, 0);
    }

    onEvidenceConfigurationChange(): void {
        this.connectionEvidenceConfig = this.connectionEvidenceService.ensureSessionConfig(this.commonService.session);
        this.commonService.refreshConnectionEvidence();
        this.refreshSelectedConnectionEvidence();
        if (
            this.commonService.session.data.nodes.length > 0
            && String(this.widgets?.['link-color-variable'] || '').startsWith('evidence_')
        ) {
            this._rerender(false);
        }
        this.cdref.markForCheck();
    }

    private refreshSelectedConnectionEvidence(): void {
        if (!this.selectedConnectionLink) return;
        const canonicalLink = this.findCanonicalConnectionLink(this.selectedConnectionLink) || this.selectedConnectionLink;
        this.selectedConnectionLink = canonicalLink;
        this.selectedConnectionEvidence = this.connectionEvidenceService.assessLink(
            canonicalLink,
            this.commonService.session.data.nodes,
            this.widgets,
            this.connectionEvidenceService.ensureSessionConfig(this.commonService.session)
        );
        this.cdref.markForCheck();
    }

    private findCanonicalConnectionLink(link: any): any {
        const source = this.getLinkEndpointId(link?.source);
        const target = this.getLinkEndpointId(link?.target);
        const requestedId = link?.id === undefined || link?.id === null ? null : String(link.id);
        const links = this.commonService.session.data.links || [];
        return links.find(candidate => requestedId !== null && String(candidate?.id) === requestedId)
            || links.find(candidate => {
                const candidateSource = this.getLinkEndpointId(candidate?.source);
                const candidateTarget = this.getLinkEndpointId(candidate?.target);
                return (candidateSource === source && candidateTarget === target)
                    || (candidateSource === target && candidateTarget === source);
            });
    }

    showLinkTooltip(d, event) {
        const tooltipElement = this.tooltipElement?.nativeElement;
        if (!tooltipElement) {
            return;
        }

        let v: any = this.SelectedLinkTooltipVariable;

        if (v == 'None') return;


        // Tooltip variables can be a single string or an array
        let tooltipVariables = this.SelectedLinkTooltipVariable;
        if (!Array.isArray(tooltipVariables)) {
            tooltipVariables = [tooltipVariables];
            this.SelectedLinkTooltipVariable = tooltipVariables;  // Update SelectedLinkTooltipVariable to be an array
        }

        // If no tooltip variable is selected, we shouldn't show a tooltip
        if (tooltipVariables.length > 0 && tooltipVariables[0] == 'None')
            return;

        /**
         * @param data link
         * @param varName name of variable
         * @returns the value of the link for the variable
         */
        let getData = (data, varName) => {
            if (varName == 'source_id') {
                return data['source']//._id
            // } else if (varName == 'source_index') {
            //     return data['source'].index
            } else if (varName == 'target_id') {
                return data['target']//._id
            // } else if (varName == 'target_index') {
            //     return data['target'].index
            } else if (varName == 'distance') {
                if (data.hasDistance && data.distanceOrigin.includes(data.origin)) {
                    return this.formatLinkDistanceForDisplay(data['distance']);
                } else {
                    return 'N/A';
                }
            } else {
                return data[varName];
            }
        }

        // Generate the HTML for the tooltip
        let tooltipHtml = '';
        if (tooltipVariables.length > 1) {
            tooltipHtml = this.tabulate(tooltipVariables.map(variable => [this.titleize(variable), getData(d, variable)]));
        } else {
            tooltipHtml = getData(d, tooltipVariables[0])
        }

        const canonicalLink = this.findCanonicalConnectionLink(d) || d;
        const evidence = this.connectionEvidenceService.assessLink(
            canonicalLink,
            this.commonService.session.data.nodes,
            this.widgets,
            this.connectionEvidenceService.ensureSessionConfig(this.commonService.session)
        );
        const classificationLabel = evidence.classification.charAt(0).toUpperCase() + evidence.classification.slice(1);
        const confidenceLabel = evidence.confidence.charAt(0).toUpperCase() + evidence.confidence.slice(1);
        tooltipHtml += `<div class="connection-evidence-tooltip-summary"><strong>${classificationLabel}</strong> · ${confidenceLabel} confidence<br><span>Click for full evidence</span></div>`;

        let [X, Y] = this.getRelativeMousePosition(event);
        d3.select(tooltipElement)
            .html(tooltipHtml)
            .style('position', 'absolute')
            .style('left', (X + 10) + 'px')
            .style('top', (Y - 10) + 'px')
            .style('z-index', 1000)
            .transition().duration(100)
            .style('opacity', 1);
    };

    /**
     * Hides the Tooltip
     */
    hideTooltip() {
        if (this.widgets['node-highlight']) {
            this.selectedNodeId = undefined;
        }
        const tooltipElement = this.tooltipElement?.nativeElement;
        if (!tooltipElement) {
            return;
        }
        let tooltip = d3.select(tooltipElement);
        tooltip
            .transition().duration(100)
            .style('opacity', 0)
            .on('end', () => tooltip.style('z-index', -1));
    };


    /**
     * @returns {boolean} if a is a number
     */
    isNumber(a): boolean {
        return typeof a == "number";
    };


    /**
     * This is called when the variable used to grouped by/created polygons is changed
     * 
     */
    async centerPolygons(e, updateLayout: boolean = true, refreshCollapse: boolean = true) {

        this.widgets['polygons-foci'] = e;
        if (this.sigmaActive) {
            this.refreshSigmaForStyleChange(updateLayout);
            return;
        }
        if (refreshCollapse && this.isNodeCollapseEnabled()) {
            this.refreshNodeCollapseRender();
            return;
        }

        if (this.shouldChunkLargeNoLinkLayout()) {
            this.updateGroupAssignmentsNoLinkFast(e);
            if (this.widgets['polygons-color-show'] == true) {
                console.log('centerPolygons: show ');
                this.updatePolygonColors();
                this.updateGroupNodeColors();
            }
            return;
        }

        if (this.widgets['polygons-color-show'] == true) {
            console.log('centerPolygons: show ');
            this.updateGroupAssignments(e);
            this.updatePolygonColors();
            this.updateGroupNodeColors();
        // Just update group assignments since not showing different colors
        } else {
            this.updateGroupAssignments(e);
        }
        if (updateLayout) await this.updateLayout();
    }

    private applyOrderByClusterSizeLayout(): void {
        if (this.commonService.session.network.allPinned) return;
        if (this.sigmaActive) {
            void this.renderSigma().then(() => this.fit());
            return;
        }
        if (!this.cy) return;

        const layoutStart = this.getPerformanceNow();
        const renderedNodes = this.cy.nodes()
            .filter((node: any) => this.isRenderedLayoutNode(node as cytoscape.NodeSingular))
            .toArray() as cytoscape.NodeSingular[];
        if (!renderedNodes.length) return;
        const links = this.getRenderedLayoutLinks();
        const result = layoutClustersBySize(renderedNodes.map(node => {
            const position = node.position();
            const bounds = node.boundingBox({ includeLabels: false, includeOverlays: false });
            return {
                id: node.id(), ...position,
                minX: bounds.x1, minY: bounds.y1, maxX: bounds.x2, maxY: bounds.y2,
                count: this.getRepresentedLayoutNodeCount(node.data()),
            };
        }), links, this.getNodeLayoutSpacing(), this.cyContainer.nativeElement.getBoundingClientRect().width);
        this.cy.batch(() => renderedNodes.forEach(node => node.position(result.positions.get(node.id())!)));
        renderedNodes.forEach(node => this.nodePositions.set(node.id(), { ...node.position() }));
        this.syncVisibleNodePositionsFromCy();
        this.cacheCollapsedAggregatePositions();
        this.fit();
        this.recordClusterSizeLayout(layoutStart, renderedNodes.length, links.length, result);
    }

    private getRepresentedLayoutNodeCount(node: any): number {
        const count = Number(node.totalCount);
        return node.isCollapsedAggregate === true && Number.isFinite(count) && count > 0 ? count : 1;
    }

    private recordClusterSizeLayout(start: number, nodes: number, edges: number, result: ReturnType<typeof layoutClustersBySize>): void {
        const { positions, ...details } = result;
        this.recordTwoDRenderTiming('twoDOrderClustersBySizeLayout', start, { nodes, edges, ...details });
    }

    private layoutSigmaClusters(nodes: any[], links: any[]): void {
        const layoutStart = this.getPerformanceNow();
        // Sigma's graph Y axis points up. Pack in screen order, then convert back.
        const result = layoutClustersBySize(nodes.map(node => {
            const radius = this.getSigmaNodeRadius(node) + this.getNodeBorderWidth(node);
            const x = Number(node.x);
            const y = -Number(node.y);
            return {
                id: this.getNodeId(node), x, y,
                minX: x - radius, minY: y - radius, maxX: x + radius, maxY: y + radius,
                count: this.getRepresentedLayoutNodeCount(node),
            };
        }), links.map(link => ({
            source: this.getLinkEndpointId(link.source), target: this.getLinkEndpointId(link.target),
        })), this.getNodeLayoutSpacing(), this.sigmaContainer.nativeElement.getBoundingClientRect().width);
        const positions = new Map(Array.from(result.positions, ([id, position]) => [id, { x: position.x, y: -position.y }]));
        nodes.forEach(node => Object.assign(node, positions.get(this.getNodeId(node))));
        this.setSigmaNodePositions(positions);
        this.recordClusterSizeLayout(layoutStart, nodes.length, links.length, result);
    }

    private setSigmaNodePositions(positions: Map<string, { x: number; y: number }>): void {
        positions.forEach((position, id) => this.nodePositions.set(id, { ...position }));
        const data = this.commonService.session.data;
        const collections = new Set([
            data.nodes, data.nodeFilteredValues, this.commonService.session.network.nodes,
        ]);
        collections.forEach(nodes => (nodes || []).forEach(node => {
            const position = positions.get(this.getNodeId(node));
            if (position) Object.assign(node, position, { vx: 0, vy: 0 });
        }));
    }

    private captureSigmaNodePositions(): void {
        const positions = new Map<string, { x: number; y: number }>();
        this.sigmaRenderer?.getGraph().forEachNode((id, attributes) => {
            positions.set(id, { x: Number(attributes.x), y: Number(attributes.y) });
        });
        this.setSigmaNodePositions(positions);
    }

    private captureForceDirectedLayout(): void {
        const cy = this.cy;
        this.forceDirectedLayoutSnapshot.clear();
        if (this.sigmaActive) {
            this.sigmaRenderer?.getGraph().forEachNode((id, attributes) => {
                this.forceDirectedLayoutSnapshot.set(id, { x: attributes.x, y: attributes.y });
            });
            return;
        }
        if (!this.isCytoscapeUsable(cy)) return;

        cy.nodes()
            .filter((node: any) => this.isRenderedLayoutNode(node as cytoscape.NodeSingular))
            .forEach((node: any) => {
                this.forceDirectedLayoutSnapshot.set(node.id(), { ...node.position() });
            });
    }

    private restoreForceDirectedLayout(): boolean {
        if (this.sigmaActive) {
            const ids = this.sigmaRenderer?.getGraph().nodes() || [];
            if (!ids.length || ids.some(id => !this.forceDirectedLayoutSnapshot.has(id))) {
                this.forceDirectedLayoutSnapshot.clear();
                return false;
            }
            this.setSigmaNodePositions(this.forceDirectedLayoutSnapshot);
            this.forceDirectedLayoutSnapshot.clear();
            return true;
        }
        const cy = this.cy;
        if (!this.isCytoscapeUsable(cy) || this.forceDirectedLayoutSnapshot.size === 0) {
            return false;
        }

        const renderedNodes = cy.nodes()
            .filter((node: any) => this.isRenderedLayoutNode(node as cytoscape.NodeSingular))
            .toArray() as cytoscape.NodeSingular[];
        if (
            renderedNodes.length === 0
            || renderedNodes.some(node => !this.forceDirectedLayoutSnapshot.has(node.id()))
        ) {
            this.forceDirectedLayoutSnapshot.clear();
            return false;
        }

        cy.batch(() => {
            renderedNodes.forEach(node => {
                const position = this.forceDirectedLayoutSnapshot.get(node.id());
                if (position) node.position(position);
            });
        });
        renderedNodes.forEach(node => this.nodePositions.set(node.id(), { ...node.position() }));
        this.syncVisibleNodePositionsFromCy();
        this.cacheCollapsedAggregatePositions();
        this.forceDirectedLayoutSnapshot.clear();
        this.fit();
        return true;
    }

    async onNetworkLayoutChange(layout: TwoDNetworkLayout): Promise<void> {
        this.ensureNetworkLayoutWidgetDefault();
        const previousLayout = this.getNetworkLayout();
        const selectedLayout: TwoDNetworkLayout = layout === 'order-by-size'
            ? 'order-by-size'
            : 'force-directed';

        if (previousLayout === 'force-directed' && selectedLayout === 'order-by-size') {
            this.captureForceDirectedLayout();
        }

        this.widgets['network-layout'] = selectedLayout;
        this.SelectedNetworkLayoutVariable = selectedLayout;

        if ((this.cy || this.sigmaActive) && !this.commonService.session.network.allPinned) {
            if (
                previousLayout === 'order-by-size'
                && selectedLayout === 'force-directed'
                && this.restoreForceDirectedLayout()
            ) {
                if (this.sigmaActive) {
                    await this.renderSigma();
                    this.fit();
                }
                return;
            }
            if (this.sigmaActive && selectedLayout === 'order-by-size') {
                await this.renderSigma();
                this.fit();
            } else {
                await this.updateLayout();
            }
        }
    }

    pinNodes() {
        this.commonService.session.network.allPinned = !this.commonService.session.network.allPinned;
        if (this.sigmaActive) {
            this.sigmaRenderer?.setNodeDraggingEnabled(!this.commonService.session.network.allPinned);
        }
    }

    async updateLayout(): Promise<void> {
        if (this.commonService.session.network.allPinned) return;

        if (this.sigmaActive) {
            const fitGeneration = ++this.sigmaViewFitGeneration;
            this.sigmaViewFitting = true;
            this.cancelRendererViewStatePersistence();
            this.cdref.markForCheck();
            this.captureSigmaNodePositions();
            this.sigmaLayoutRequested = true;
            this.sigmaLayoutGroupByNodeId.clear();
            try {
                await this.renderSigma(false);
                // Recalculation changes the graph bounds, so wait for the fitted
                // camera to finish before treating the renderer as ready or saved.
                const renderer = this.sigmaRenderer;
                await renderer?.fit();
                if (!this.isDestroyed && renderer === this.sigmaRenderer
                    && fitGeneration === this.sigmaViewFitGeneration) {
                    this.persistRendererViewState();
                }
            } finally {
                if (fitGeneration === this.sigmaViewFitGeneration) {
                    this.sigmaViewFitting = false;
                    this.cdref.markForCheck();
                }
            }
            return;
        }
        if (this.getNetworkLayout() === 'order-by-size') {
            await this._partialUpdate();
            return;
        }

        if (this.commonService.session.style.widgets['polygons-show'] == false || this.commonService.session.style.widgets['polygons-foci'] == 'None') {
            await this._partialUpdate();
        } else if (this.getRenderedLayoutLinks().length === 0) {
            await this.applyNoLinkGroupedLayout(this.commonService.session.style.widgets['polygons-foci']);
        } else {
            await this.gatherGroups();
        }
    }

    private async settleMergedComponentsAfterThresholdIncrease(
        timelineTick: boolean,
        hadCytoscapeAtStart: boolean
    ): Promise<void> {
        if (!this.pendingThresholdIncreaseRelayout) return;

        // Consume the request only after the networkUpdated$ render has applied
        // the new link visibility and component membership.
        this.pendingThresholdIncreaseRelayout = false;

        if (
            !hadCytoscapeAtStart
            || timelineTick
            || this.isTimelineFilteringActive()
            || this.commonService.session.network.allPinned
            || !this.isCytoscapeUsable(this.cy)
        ) {
            return;
        }

        // A threshold increase can join components that were laid out far apart.
        // Repeat the same settle used by the Recalculate Layout button now that
        // the merged graph is complete. Threshold decreases intentionally keep
        // the normal single update because split components already look correct.
        await this.updateLayout();
    }

    /**
     * 
     * @param foci 
     * @param change boolean, representing if foci has change (timeline mode foci doesn't change). If true, updates commonService.temp.polyggonGroups
     * @returns 
     */
    updateGroupAssignments(foci: string, change: boolean=true): void {
        const cy = this.cy; // Reference to Cytoscape instance
        if (!cy) {
            return;
        }
    
        cy.batch(() => {
            // Identify existing parent nodes and remove them if necessary
            const existingParents = cy.nodes('.parent');
            if (this.debugMode) {
                console.log('Removing existing parent nodes:', existingParents.map(p => p.id()));
            }
            existingParents.forEach(parent => {
                // **Step 1:** Ungroup child nodes by setting their parent to null
                parent.children().forEach(child => {
                    child.move({ parent: null });
                });
    
                // **Step 2:** Remove the parent node without affecting child nodes
                cy.remove(parent);
            });
    
            // Determine new groups based on foci
            const groupMap: Map<string, cytoscape.NodeSingular[]> = new Map();
            const includeHiddenNodes = !this.isNodeCollapseEnabled();
    
            cy.nodes().forEach(node => {
                if (node.hasClass('parent') || (!includeHiddenNodes && node.hasClass('hidden'))) {
                    return;
                }

                // if(node.data('id') === '30578_KF773488_D99cl05') {
                //     console.log('nodeee1: ', node.data());
                //     console.log('nodeee2: ', node.data(foci));
                // }
                
                const group = this.getCyNodeGroupingKey(node, foci);
                if (group !== null) {
                    if (!groupMap.has(group)) {
                        groupMap.set(group, []);
                    }
                    groupMap.get(group)?.push(node);
                }
            });

            const groupedChildCount = Array.from(groupMap.values()).reduce((sum, nodesInGroup) => sum + nodesInGroup.length, 0);
            if (this.shouldSkipSingletonClusterGroups(foci, groupMap.size, groupedChildCount)) {
                this.commonService.temp.polygonGroups = [];
                return;
            }

            // Create new parent nodes and assign child nodes
            groupMap.forEach((nodesInGroup, groupName) => {
                const parentId = `group-${groupName}`;
                let color = this.commonService.session.style.widgets['polygons-color-show'] ? this.commonService.temp.style.polygonColorMap(groupName) : this.commonService.session.style.widgets['polygon-color'];
                const alphaVal = this.commonService.temp.style.polygonAlphaMap(groupName) ?? 1;  // fallback = 1
                // Add a new parent node
                const parentNode = cy.add({
                    group: 'nodes',
                    data: {
                        id: parentId,
                        label: `${groupName}`, // Use group name as label
                        isParent: true,
                        nodeColor: color|| '#000', // Default to black if not found
                        borderWidth: 1,
                        shape: 'rectangle',
                        bgOpacity: alphaVal, // Use the alpha value for background opacity
                    },
                    classes: 'parent' // Assigning the 'parent' class
                });
        
                // Assign child nodes to the new parent
                nodesInGroup.forEach(childNode => {
                    childNode.move({ parent: parentId });
                });
                parentNode.toggleClass(
                    'hidden',
                    !nodesInGroup.some(childNode => !childNode.hasClass('hidden'))
                );
            });
    
            // Handle nodes without a group (optional)
            cy.nodes().forEach(node => {
                if (
                    !node.hasClass('parent')
                    && !node.parent().length
                    && this.getCyNodeGroupingKey(node, foci) !== null
                ) {
                    node.move({ parent: null });
                }
            });

            this.applyPolygonLabelStyle();

             // **Step 6:** Create and Assign the `groups` Object for polygonGroups
             if (change) {
                const groups = Array.from(groupMap.entries()).map(([key, values], index) => ({
                    key,
                    index,
                    values: values.map(node => node.data('id'))
                }));

                // Assign the groups to polygonGroups in commonService.temp
                this.commonService.temp.polygonGroups = groups;
            }
        });
    
    }

    private updateGroupAssignmentsNoLinkFast(foci: string, change: boolean=true): void {
        const cy = this.cy;
        if (!cy) {
            return;
        }

        const layoutStart = this.getPerformanceNow();
        const groupMap: Map<string, cytoscape.NodeSingular[]> = new Map();
        const includeHiddenNodes = !this.isNodeCollapseEnabled();

        cy.nodes().forEach(node => {
            if (node.hasClass('parent') || (!includeHiddenNodes && node.hasClass('hidden'))) return;

            const group = this.getCyNodeGroupingKey(node, foci);
            if (group !== null) {
                if (!groupMap.has(group)) {
                    groupMap.set(group, []);
                }
                groupMap.get(group)?.push(node);
            }
        });

        const groupedChildCount = Array.from(groupMap.values()).reduce((sum, nodesInGroup) => sum + nodesInGroup.length, 0);
        if (this.shouldSkipSingletonClusterGroups(foci, groupMap.size, groupedChildCount)) {
            this.commonService.temp.polygonGroups = [];
            return;
        }

        const groups = Array.from(groupMap.entries()).map(([key, values]) => ({
            key,
            values,
            visibleValues: values.filter(node => !node.hasClass('hidden'))
        }));
        const renderedNodes = groups.flatMap(group => group.visibleValues);
        const spacing = Math.max(
            this.getNodeLayoutSpacing(),
            renderedNodes.reduce(
                (largest, node) => Math.max(largest, this.getNodeCollisionRadius(node.data()) * 2),
                0
            )
        );
        const groupColumns = Math.max(1, Math.ceil(Math.sqrt(groups.length)));
        const groupLayouts = groups.map(group => {
            const columns = Math.max(1, Math.ceil(Math.sqrt(group.visibleValues.length)));
            return {
                columns,
                rows: Math.max(1, Math.ceil(group.visibleValues.length / columns))
            };
        });
        const cellWidth = (Math.max(...groupLayouts.map(layout => layout.columns), 1) + 3) * spacing;
        const cellHeight = (Math.max(...groupLayouts.map(layout => layout.rows), 1) + 3) * spacing;

        cy.batch(() => {
            cy.nodes('.parent').forEach(parent => {
                parent.children().move({ parent: null });
                cy.remove(parent);
            });

            groups.forEach((group, groupIndex) => {
                const parentId = `group-${group.key}`;
                let color = this.commonService.session.style.widgets['polygons-color-show'] ? this.commonService.temp.style.polygonColorMap(group.key) : this.commonService.session.style.widgets['polygon-color'];
                const alphaVal = this.commonService.temp.style.polygonAlphaMap(group.key) ?? 1;
                const layout = groupLayouts[groupIndex];
                const groupColumn = groupIndex % groupColumns;
                const groupRow = Math.floor(groupIndex / groupColumns);
                const originX = groupColumn * cellWidth;
                const originY = groupRow * cellHeight;
                const offsetX = ((cellWidth - (layout.columns - 1) * spacing) / 2);
                const offsetY = ((cellHeight - (layout.rows - 1) * spacing) / 2);

                cy.add({
                    group: 'nodes',
                    data: {
                        id: parentId,
                        label: `${group.key}`,
                        isParent: true,
                        nodeColor: color || '#000',
                        borderWidth: 1,
                        shape: 'rectangle',
                        bgOpacity: alphaVal,
                    },
                    classes: group.visibleValues.length > 0 ? 'parent' : 'parent hidden'
                });

                group.visibleValues.forEach((node, nodeIndex) => {
                    node.position({
                        x: originX + offsetX + (nodeIndex % layout.columns) * spacing,
                        y: originY + offsetY + Math.floor(nodeIndex / layout.columns) * spacing
                    });
                });

                cy.collection().union(group.values).move({ parent: parentId });
            });

            this.applyPolygonLabelStyle();
        });

        if (change) {
            this.commonService.temp.polygonGroups = groups.map((group, index) => ({
                key: group.key,
                index,
                values: group.values.map(node => node.data('id'))
            }));
        }

        this.syncVisibleNodePositionsFromCy();
        this.fit();
        this.recordTwoDRenderTiming('twoDNoLinkGroupedLayout', layoutStart, {
            groups: groups.length,
            nodes: groupedChildCount,
            foci
        });
    }

    private async updateGroupAssignmentsChunked(foci: string, change: boolean=true): Promise<void> {
        const cy = this.cy;
        if (!cy) {
            return;
        }

        const existingParents = cy.nodes('.parent').toArray();
        if (existingParents.length > 0) {
            cy.batch(() => {
                existingParents.forEach(parent => {
                    parent.children().forEach(child => {
                        child.move({ parent: null });
                    });
                    cy.remove(parent);
                });
            });
            await this.yieldToBrowser();
        }

        const groupMap: Map<string, cytoscape.NodeSingular[]> = new Map();
        cy.nodes().forEach(node => {
            if (node.hasClass('parent')) return;

            const group = this.getCyNodeGroupingKey(node, foci);
            if (group !== null) {
                if (!groupMap.has(group)) {
                    groupMap.set(group, []);
                }
                groupMap.get(group)?.push(node);
            }
        });

        const groupedChildCount = Array.from(groupMap.values()).reduce((sum, nodesInGroup) => sum + nodesInGroup.length, 0);
        if (this.shouldSkipSingletonClusterGroups(foci, groupMap.size, groupedChildCount)) {
            this.commonService.temp.polygonGroups = [];
            return;
        }

        cy.batch(() => {
            groupMap.forEach((nodesInGroup, groupName) => {
                const parentId = `group-${groupName}`;
                let color = this.commonService.session.style.widgets['polygons-color-show'] ? this.commonService.temp.style.polygonColorMap(groupName) : this.commonService.session.style.widgets['polygon-color'];
                const alphaVal = this.commonService.temp.style.polygonAlphaMap(groupName) ?? 1;

                if (cy.getElementById(parentId).length === 0) {
                    cy.add({
                        group: 'nodes',
                        data: {
                            id: parentId,
                            label: `${groupName}`,
                            isParent: true,
                            nodeColor: color || '#000',
                            borderWidth: 1,
                            shape: 'rectangle',
                            bgOpacity: alphaVal,
                        },
                        classes: 'parent'
                    });
                }
            });
        });

        const moves: Array<{ node: cytoscape.NodeSingular; parentId: string }> = [];
        groupMap.forEach((nodesInGroup, groupName) => {
            const parentId = `group-${groupName}`;
            nodesInGroup.forEach(childNode => {
                moves.push({ node: childNode, parentId });
            });
        });

        const chunkSize = 500;
        for (let i = 0; i < moves.length; i += chunkSize) {
            const chunk = moves.slice(i, i + chunkSize);
            cy.batch(() => {
                chunk.forEach(move => {
                    move.node.move({ parent: move.parentId });
                });
            });

            if (i + chunkSize < moves.length) {
                await this.yieldToBrowser();
            }
        }

        this.applyPolygonLabelStyle();

        if (change) {
            const groups = Array.from(groupMap.entries()).map(([key, values], index) => ({
                key,
                index,
                values: values.map(node => node.data('id'))
            }));

            this.commonService.temp.polygonGroups = groups;
        }
    }

    private getPolygonLabelTextStyle(): Record<string, any> {
        const orientationValue = String(
            this.widgets['polygon-label-orientation'] || this.SelectedPolygonLabelOrientationVariable || 'top'
        ).toLowerCase();
        let textValign: 'top' | 'bottom' | 'center' = 'center';
        let textHalign: 'left' | 'center' | 'right' = 'center';

        switch (orientationValue) {
            case 'top':
                textValign = 'top';
                break;
            case 'bottom':
                textValign = 'bottom';
                break;
            case 'left':
                textHalign = 'left';
                break;
            case 'right':
                textHalign = 'right';
                break;
            case 'middle':
            default:
                textValign = 'center';
                break;
        }

        return {
            'label': 'data(label)',
            'text-valign': textValign,
            'text-halign': textHalign,
            'font-size': `${this.commonService.session.style.widgets['polygons-label-size']}px`,
            'background-color': 'data(nodeColor)',
            'background-opacity': 'data(bgOpacity)',
            'text-background-opacity': 0
        };
    }

    private applyPolygonLabelStyle(): void {
        if (!this.cy) {
            return;
        }

        const labelStyle = this.commonService.session.style.widgets['polygons-label-show']
            ? this.getPolygonLabelTextStyle()
            : {
                'label': '',
                'text-background-opacity': 0
            };

        this.cy.style()
            .selector('node.parent')
            .style(labelStyle)
            .update();
    }

    /**
     * Calls setPolygonLabelSize to update polygon-label-size widget and then redraws polygon labels
     */
    onPolygonLabelSizeChange(e) {
        this.widgets['polygons-label-size'] = parseFloat(e);
        if (this.refreshSigmaForStyleChange()) return;
        this.applyPolygonLabelStyle();
    }

    /**
     * Updates polygon-label-orientation widget and then redraws polygon labels
     */
    onPolygonLabelOrientationChange(e) {
        if (e=='top') e = 'Top'
        else if (e == 'middle') e = 'Middle'
        else if (e == 'bottom') e = 'Bottom'
        this.widgets['polygon-label-orientation'] = e;
        if (this.refreshSigmaForStyleChange()) return;
        this.applyPolygonLabelStyle();
    }

    /**
     * Updates polygons-label-show widget and the renders the network again
     */
    onPolygonLabelShowChange(e) {
        if (e) {
            this.widgets['polygons-label-show'] = true;
        }
        else {
            this.widgets['polygons-label-show'] = false;
        }
        this.SelectedPolygonLabelShowVariable = this.widgets['polygons-label-show'] ? 'Show' : 'Hide';

        if (this.refreshSigmaForStyleChange()) return;
        this.applyPolygonLabelStyle();
        
    }


    /**
     * Handles direct changes to the polygon color table display mode. Also normalizes older
     * boolean values from saved sessions.
     */
    onPolygonColorTableChange(e: any) {
        console.log('onPolygonColorTableChange: ', e);

        this.setPolygonColorTableDisplayMode(e);
        this.syncPolygonColorTableVisibility();
    }


    /*/
        Node Events
    /*/

    /**
     * updates the value of the appropriate widget, add/removes rows from dialog menu, and calls redrawLabels to update labels on svg/view
     * @param e the name of variable to change labels to
     */
    onNodeLabelVaribleChange(e) {

        this.widgets['node-label-variable'] = e;
        if (!this.refreshSigmaForStyleChange()) this.updateNodeLabels();
        
    }

    mapPreviousShapeNameToCurrent(name: string): string {
        return resolveNodeShapeKey(name);
    }

    getNodeSize(node: any) {

        if (node?.isCollapsedAggregate) {
            return Number(node.nodeSize);
        }

        let sizeVariable = this.widgets['node-radius-variable'];

        if (sizeVariable == 'None') {
            return Number(this.widgets['node-radius']);
        } else {

            let v = Number(node[sizeVariable]);

            if (!this.isNumber(v) || Number.isNaN(v) ) v = this.nodeMid;

            // Check the type of v before calling linkScale

            // Ensure v is a number before using linkScale
            if (typeof v === 'number') {
                let scaleValue = this.nodeScale(v);
                if (this.debugMode) {
                    console.log('link scale', scaleValue);
                }
                return scaleValue;
            } else {
                if (this.debugMode) {
                    console.error('v is not a number:', v);
                }
                return this.nodeScale; // Default to scalar if v is not a number
            }
        }

    }

    getNodeColor(node: any): [string, number] {
        if (node?.isCollapsedAggregate) {
            return [
                node.nodeColor || this.widgets['node-color'],
                Number.isFinite(Number(node.bgOpacity)) ? Number(node.bgOpacity) : 1
            ];
        }

        // If this node is a parent (polygon/group), keep using polygonColorMap
        if (node.isParent) {
            if (!this.commonService.session.style.widgets['polygons-color-show']) {
                return [this.commonService.session.style.widgets['polygon-color'], 0.5]
            } else {
                return [this.commonService.temp.style.polygonColorMap(node.label), this.commonService.temp.style.polygonAlphaMap(node.label)];
            }
        }

        const nodeStyle = this.commonService.getNodeFillStyle(node);
        return [nodeStyle.color, nodeStyle.alpha];
      }

    getLinkWidth(link: any) {
        let scalar = this.widgets['link-width'];
        let variable = this.widgets['link-width-variable'];

        // console.log('--- TwoD getLinkWidth link1: ', scalar, variable);
        if (variable == 'None') return scalar;

        const rawValue = link[variable];
        const numericValue = this.isNumber(rawValue) ? rawValue : Number(rawValue);

        if (!Number.isFinite(numericValue)) {
            return scalar;
        }

        const minWidth = this.widgets['link-width-min'];
        const maxWidth = this.widgets['link-width-max'];
        const reciprocal = this.widgets['link-width-reciprocal'];

        return this.linearScale(numericValue, this.linkMin, this.linkMax, minWidth, maxWidth, reciprocal);
    }


    getLinkColor(link: any) {
        let variable = this.widgets['link-color-variable'];
        let color = this.widgets['link-color'];
        let finalColor;
        let alphaValue;
        const linkColorValue = (() => {
            const value = this.commonService.getLinkColorValue(link, variable);
            if (String(variable).toLowerCase() === 'origin' && Array.isArray(value)) {
                return value.length > 1 ? 'Duo-Link' : this.commonService.normalizeStyleCategoryValue(value[0]);
            }
            return this.commonService.normalizeStyleCategoryValue(value);
        })();

        //if ((variable == 'Origin' || variable == 'origin') && link.origin.length > 1) {
            //finalColor = this.commonService.temp.style.linkColorMap("Duo-Link");
            //alphaValue = this.commonService.temp.style.linkAlphaMap("Duo-Link");
        //} else {
        finalColor = (variable == 'None') ? color : this.commonService.temp.style.linkColorMap(linkColorValue);
        alphaValue = this.commonService.temp.style.linkAlphaMap(linkColorValue)
        //}

        if (this.overideTransparency || this.widgets['link-opacity-override-enabled'] === true) {
            // Keep the established Cytoscape contract: despite the historical
            // "Transparency" label, this slider value is the rendered alpha.
            alphaValue = Number(this.widgets['link-opacity']);
        }

        return {
            color: finalColor,
            opacity: alphaValue
        };

    }

    private shouldRenderSplitOriginLinks(): boolean {
        const linkColorVariable = String(this.widgets?.['link-color-variable'] ?? 'None').toLowerCase();
        if (linkColorVariable !== 'origin') {
            return false;
        }

        return this.commonService.getVisibleLinks().some((link: any) =>
            Array.isArray(link?.origin) && link.origin.length > 1,
        );
    }

    private renderedHasSplitOriginLinks(): boolean {
        if (!this.cy) {
            return false;
        }

        return this.cy
            .edges(':visible')
            .toArray()
            .some((edge: any) => Boolean(edge.data('secondLink')));
    }

    /**
     * Gets the label for a node based on node label variable
     * @param node the node retrieve to get the value of the variable
     */
    getNodeLabel(node: any) {

        // If no label variable then should be none
        if (node?.isCollapsedAggregate) {
            return '';
        }
        return (this.widgets['node-label-variable'] == 'None') ? '' : (String(node[this.widgets['node-label-variable']]) || '');

    }

    private formatLinkDistanceForDisplay(value: any, decimalLength?: number): string {
        const numericValue = Number(value);
        if (!Number.isFinite(numericValue)) {
            return `${value ?? ''}`;
        }

        if (decimalLength === undefined || decimalLength === null || Number.isNaN(Number(decimalLength))) {
            return this.commonService.formatDisplayedDistanceValue(numericValue, 'distance');
        }

        const decimals = Math.max(0, Math.floor(Number(decimalLength)));
        return this.commonService.formatDisplayedDistanceValue(numericValue, 'distance', {
            decimals,
            trimTrailingZeros: false
        });
    }

    private formatNodeCollapseDistanceForDisplay(value: any, metric: string): string {
        if (String(metric || '').toLowerCase() === 'snps') {
            return this.commonService.formatDisplayedDistanceValue(value, 'distance', { decimals: 0 });
        }

        return this.commonService.formatDisplayedDistanceValue(value, metric);
    }

    /**
     * Gets the label for a link based on link label variable
     * @param link the link we retrieve to get the value of the variable
     */
    getLinkLabel(link: any) {

        // console.log('link variable: ',this.widgets['link-label-variable'] );
        let labelVariable = this.widgets['link-label-variable'];
        // If no label variable then should be none
        if (labelVariable == 'None') {
            return { text: '' };
        } else {
            // console.log('link variable2: ',this.commonService.session.data.links[index]);

            if (labelVariable == 'source_id') {
                return { text: link['source'] }
            } else if (labelVariable == 'source_index') {
                return { text: link['source'] } // currently doesn't work; previous link.source and link.target were object now they are just a string of the id
                //return link['source']['index']
            } else if (labelVariable == 'target_id') {
                return { text: link['target'] }
            } else if (labelVariable == 'target_index') { // currently doesn't work; previous link.source and link.target were object now they are just a string of the id
                return { text: link['target'] }
                //return link['target']['index']
            } else if (labelVariable == 'label') {
                const labelValue = this.getRawLinkLabel(link);
                return { text: labelValue === undefined || labelValue === null ? '' : `${labelValue}` };
            } else if (labelVariable != 'distance') {
                return { text: `${link[labelVariable]}`  || '' };
            }
            if (this.debugMode) {
                console.log('cluster link: ', link);
            }
            if (!hasVisibleNetworkLinkDistance(link)) {
                return { text: '' };
            }
            const value = link.distance;
            if (typeof value !== 'number' && Number.isNaN(parseFloat(value))) {
                return { text: String(value ?? '') };
            }
            if (String(this.widgets['default-distance-metric'] || '').toLowerCase() === 'snps') {
                return { text: this.formatLinkDistanceForDisplay(value) };
            }
            return { text: Number(value) === 0 ? '' : this.formatLinkDistanceForDisplay(value, this.widgets['link-label-decimal-length']) };

        }
    }

    private getRawLinkLabel(link: any): any {
        return link?.mtRawLinkLabel ?? link?.label;
    }


    /**
     * Calls setNodeLabelSize to update label-size and redraw labels
     */
    onNodeLabelSizeChange(e) {
        this.setNodeLabelSize(e.target.value);
    }

    /**
     * Updates node-label-size and then redraws labels
     */
    setNodeLabelSize(size) {
        this.widgets['node-label-size'] = parseFloat(size);
        if (this.refreshSigmaForStyleChange()) return;
        this.updateNodeLabelSizes(); // Update label sizes without rerendering the entire network
        // document.documentElement.style.setProperty('--vis-graph-node-label-font-size', `${this.SelectedNodeLabelSizeVariable}pt`);
    }
    
    /**
     * Calls setLinkLabelSize to update label-size and redraw labels
     */
    onLinkLabelSizeChange(e) {
        this.setLinkLabelSize(e.target.value);
    }

    /**
     * Updates link-label-size and then redraws labels
     */
    setLinkLabelSize(size) {
        this.widgets['link-label-size'] = parseFloat(size);
        if (this.refreshSigmaForStyleChange()) return;
        this.updateLinkLabelSizes(); // Update label sizes without rerendering the entire network
        // document.documentElement.style.setProperty('--vis-graph-node-label-font-size', `${this.SelectedNodeLabelSizeVariable}pt`);
    }


    /**
     * Updates node-label-orientation and then redraws labels
     * @param e orientation such as Right, Left, Top, Bottom, Middle
     */
    onNodeLabelOrientationChange(e) {
        this.widgets['node-label-orientation'] = e;
        if (this.refreshSigmaForStyleChange()) return;
        if (this.cy) {
            type TextAlignment = 'left' | 'center' | 'right';
            type VerticalAlignment = 'top' | 'bottom' | 'center';

            let textValign: VerticalAlignment = 'center';
            let textHalign: TextAlignment = 'center';

            switch (e.toLowerCase()) {
                case 'top':
                    textValign = 'top';
                    break;
                case 'bottom':
                    textValign = 'bottom';
                    break;
                case 'left':
                    textHalign = 'left';
                    break;
                case 'right':
                    textHalign = 'right';
                    break;
                case 'middle':
                case 'center':
                default:
                    textValign = 'center';
                    textHalign = 'center';
                    break;
            }

            this.cy.style()
                .selector('node[!isParent]')
                .style({
                    'text-valign': textValign,
                    'text-halign': textHalign
                })
                .update();
        }
    }

    /**
     * updates node-tooltip-variable
     */
    onNodeTooltipVariableChange(e) {

        let selectedValue = e;

        if (!Array.isArray(selectedValue)) {
            selectedValue = [selectedValue];
        }

        this.widgets['node-tooltip-variable'] = selectedValue;

    }

    svgDefs = `
    <path id="blob" d="M 19.415 1.0564 C 20.585 2.47 20.225 5.89 21.665 8.2612 C 23.06 10.678 26.345 12.046 28.325 14.554 C 30.305 17.1076 31.025 20.8012 28.865 21.9412 C 26.75 23.1268 21.755 21.7588 18.605 23.3092 C 15.455 24.8596 14.105 29.3284 12.485 29.8756 C 10.865 30.3772 8.93 27.0028 6.41 25.042 C 3.89 23.1268 0.83 22.6708 0.38 20.9836 C -0.07 19.2964 2.135 16.378 2.54 13.642 C 2.945 10.9516 1.55 8.4892 2.135 7.03 C 2.72 5.5708 5.285 5.1148 7.355 4.294 C 9.47 3.4276 11.135 2.1964 13.34 1.2388 C 15.545 0.3268 18.245 -0.3116 19.415 1.0564 Z"/>
    <path id="cloud" d="M 14 -1 A 9 9 90 0 0 5 8 A 9 9 90 0 0 5.1055 9.3125 A 6 6 90 0 0 1 15 A 6 6 90 0 0 7 21 L 22 21 A 7 7 90 0 0 29 14 A 7 7 90 0 0 22.9414 7.0703 A 9 9 90 0 0 14 -1 z"/>
    <polygon id="diamond" points="0,15 15,0 30,15 15,30"/>
    <polygon id="house" points="4,18 4,30 13,30 13,24 17,24 17,30 26,30 26,18 30,18 15,0 0,18"/>
    `;

    public onNodeRadiusVariableChange(e) {

        this.widgets['node-radius-variable'] = e;

        if (e == 'None') {
            $('#node-max-radius-row').slideUp();
            $('#node-min-radius-row').slideUp();
            $('#node-radius-row').slideDown();
        } else {
            this.updateMinMaxNode()
            $('#node-max-radius-row').css('display', 'flex');
            $('#node-min-radius-row').css('display', 'flex');
            $('#node-radius-row').slideUp();
        }

        if (!this.refreshSigmaForStyleChange()) this.updateNodeSizes();
        

    }

    closeSettingsPane(id: string) {
        $(`#${id}`).delay(500).css('display', 'none')
    }

    /**
     * Updates node-radius-max widget and redraws nodes
     */
    public onNodeRadiusMaxChange(e) {
        //this.widgets['node-radius-max'] = e;
        this.updateMinMaxNode();
        if (!this.refreshSigmaForStyleChange()) this.updateNodeSizes();
        
    }

    /**
     * Updates node-radius-min widget and redraws nodes
     */
    public onNodeRadiusMinChange(e) {
        //this.widgets['node-radius-min'] = e;
        this.updateMinMaxNode();
        if (!this.refreshSigmaForStyleChange()) this.updateNodeSizes();
        
    }

    /**
     * Updates node-border-width widget and redraws nodes
     */
    public onNodeBorderWidthChange(e) {
        this.widgets['node-border-width'] = e;
        this.updateMinMaxNode()
        if (this.refreshSigmaForStyleChange()) return;
        if (this.isNodeCollapseEnabled() && this.cy) {
            this.refreshNodeCollapseRender();
            return;
        }
        this.updateNodeBorders(); // Update border widths without rerendering the entire network
    }

    /**
     * Updates node-radius widget and redraws nodes
     */
    public onNodeRadiusChange(e) {

        this.widgets['node-radius'] = this.SelectedNodeRadiusSizeVariable;
        if (this.refreshSigmaForStyleChange()) return;
        if (this.isNodeCollapseEnabled() && this.cy) {
            this.refreshNodeCollapseRender();
            return;
        }
        this.updateNodeSizes(); // Update node sizes without rerendering the entire network

    }

    /**
     * Rerenders whole data set by resetting data object
     */
    private async _rerender(timelineTick=false) {

        if (this.isDestroyed) return;

        this.ensureNetworkLayoutWidgetDefault();

        if (this.sigmaActive) {
            await this.renderSigma(timelineTick);
            return;
        }

        console.log('--- TwoD DATA network rerender');
        const rerenderStart = this.getPerformanceNow();
        const hadCytoscapeAtStart = !!this.cy;

        if (!this.isCytoscapeContainerReady()) {
            if (this.viewActive) {
                setTimeout(() => void this._rerender(timelineTick), 50);
            } else {
                this.rerenderOnActive = true;
            }
            return;
        }

        if (this.isTimelineFilteringActive()) {
            this.captureTimelineCompleteFitBoundingBox();
        } else {
            this.timelineCompleteFitBoundingBox = null;
        }

        if (!timelineTick) {
            // If the network is in the middle of rendering, don't rerender
            if(this.isNetworkRendering()) {
                this.recordTwoDRenderTiming('twoDRerenderSkipped', rerenderStart, {
                    reason: 'already-rendering',
                    timelineTick
                });
                return;
            }

            // Set rendering to true to prevent actions during rerendering
            this.setNetworkRendering(true);

            // Set rendered to false so to prevent other changes.  Needed to check to differentiate network has rendered for the first time vs checking if rendering is false
            this.store.setNetworkRendered(false);
        }

        if (timelineTick && this.cy) {
            this.cacheCollapsedAggregatePositions();
        }

        const useTimelineFinalCollapseLayout = this.isTimelineFilteringActive()
            && this.isNodeCollapseEnabled();
        if (!useTimelineFinalCollapseLayout) {
            this.clearTimelineFinalCollapsedAggregatePositions();
        } else if (!timelineTick || !this.timelineFinalCollapsedLayoutReady) {
            await this.refreshTimelineFinalCollapsedAggregatePositions(timelineTick);
            if (this.isDestroyed) {
                this.setNetworkRendering(false);
                return;
            }
        }

        const collectDataStart = this.getPerformanceNow();
        let networkData = this.getVisibleNetworkDataForRender(timelineTick || this.isTimelineFilteringActive());
        this.updateMinMaxNode(networkData.nodes);
        this.normalizeNetworkDataForCytoscape(networkData, false);
        this.applyTemporalComparisonStatus(networkData);
        networkData = this.applyNodeCollapseToNetworkData(networkData);
        this.normalizeNetworkDataForCytoscape(networkData, false);
        this.applyTemporalComparisonStatus(networkData);
        this.recordTwoDRenderTiming('twoDCollectVisibleGraphData', collectDataStart, {
            timelineTick,
            nodes: networkData.nodes.length,
            links: networkData.links.length
        });

       // Instead of calling synchronously, await the precomputation:
       if (!this.cy) {
        const precomputeStart = this.getPerformanceNow();
        const initialLayout = await this.precomputePositionsWithD3(networkData.nodes, networkData.links, 300);
        const refinementTicks = this.isNodeCollapseEnabled() ? 60 : 5;
        const refinementLayout = await this.precomputePositionsWithD3(initialLayout.nodes, initialLayout.links, refinementTicks, false);
        const { nodes: laidOutNodes, links: laidOutLinks } = refinementLayout;
        this.recordTwoDRenderTiming('twoDPrecomputePositions', precomputeStart, {
            nodes: laidOutNodes.length,
            links: laidOutLinks.length,
            ticks: 300 + refinementTicks,
            tickBatches: initialLayout.tickBatches + refinementLayout.tickBatches,
            initialTicksPerYield: initialLayout.ticksPerYield,
            refinementTicksPerYield: refinementLayout.ticksPerYield
        });

        if (this.isDestroyed || !this.cyContainer?.nativeElement) {
            this.setNetworkRendering(false);
            return;
        }

        if (this.debugMode) {
            console.log('--- TwoD networkData after precompute0: ', _.cloneDeep(networkData.links));
        }

        // Update networkData with the precomputed positions
        networkData.nodes = laidOutNodes;
        networkData.links = laidOutLinks;
        this.applyTimelineFinalCollapsedAggregatePositions(networkData.nodes);
       }

        this.normalizeNetworkDataForCytoscape(networkData);


        // Update Cytoscape visualization if it exists
        if (this.cy && !timelineTick) {
        
            await this._partialUpdate();
            if (!this.cy || this.isDestroyed || !this.isCytoscapeUsable(this.cy)) {
                this.setNetworkRendering(false);
                return;
            }
            await this.ensurePolygon();
            this.restoreTimelineFinalCollapsedAggregateCyPositions();
            this.recordTwoDRenderTiming('twoDRerender', rerenderStart, {
                mode: 'partial',
                timelineTick,
                hadCytoscapeAtStart,
                nodes: this.cy.nodes().length,
                edges: this.cy.edges().length
            });

	        } else if (this.cy && timelineTick) {
	            this.data = this.commonService.convertToGraphDataArray(networkData);
	            this.cacheNodeDataById(this.data.nodes);

	            // Add new nodes and edges
            const timelineUpdateStart = this.getPerformanceNow();
            this.cy.elements().remove();
            const newElements = this.mapDataToCytoscapeElements(this.data, true);
            this.cy.add(newElements);
            this.recordTwoDRenderTiming('twoDTimelineUpdate', timelineUpdateStart, {
                nodes: newElements.nodes.length,
                edges: newElements.edges.length
            });

            // Apply the Cose layout to arrange the nodes
            // const layout = this.cy.layout({
            //     name: 'preset',
            //     fit: true, // Fit the graph within the viewport
            //     padding: 30, // Padding around the graph
                
            // });

            // layout.run();
            if (this.commonService.session.style.widgets['polygons-show']) {
                this.updateGroupAssignments(this.widgets['polygons-foci'], false);
            }
            this.restoreTimelineFinalCollapsedAggregateCyPositions();
            this.recordTwoDRenderTiming('twoDRerender', rerenderStart, {
                mode: 'timeline',
                timelineTick,
                hadCytoscapeAtStart,
                nodes: this.cy.nodes().length,
                edges: this.cy.edges().length
            });


        } else{
	            const convertStart = this.getPerformanceNow();
	            this.data = this.commonService.convertToGraphDataArray(networkData);
	            this.cacheNodeDataById(this.data.nodes);
	            this.recordTwoDRenderTiming('twoDConvertGraphData', convertStart, {
                nodes: this.data.nodes.length,
                links: this.data.links.length
            });

            if (this.debugMode) {
                // 1) Log raw incoming data
                console.log("🚀 Debug: raw networkData links:", networkData.links);
                console.log("🚀 Debug: raw networkData nodes:", networkData.nodes);

                // 2) Log the “converted” data
                console.log("🚀 Debug: data from convertToGraphDataArray:", this.data);
            }
            
            // Destroy old instance if any
            if (this.cy) {
              this.cy.destroy();
            }
            
            // 3) Build Cytoscape “elements”
            const el = this.mapDataToCytoscapeElements(this.data);
            if (this.debugMode) {
                console.log("🚀 Debug: mapDataToCytoscapeElements output:", _.cloneDeep(el));
            }
            
            // Optional: check for duplicates & invalid references
            const validateElementsStart = this.getPerformanceNow();
            const seenIds = new Set();
            const elementNodeIds = new Set(el.nodes.map(node => node.data.id));
            el.edges.forEach(edge => {
              const { id, source, target } = edge.data;
            
              // 3A) Check for duplicate edge IDs
              if (seenIds.has(id)) {
                console.warn("❌ Duplicate edge ID:", id, edge);
              } else {
                seenIds.add(id);
              }
            
              // 3B) Check for missing node references
              const hasSource = elementNodeIds.has(source);
              const hasTarget = elementNodeIds.has(target);
              if (!hasSource || !hasTarget) {
                console.warn("❌ Edge references invalid node:", edge.data);
                }
            });
            this.recordTwoDRenderTiming('twoDValidateElements', validateElementsStart, {
                nodes: el.nodes.length,
                edges: el.edges.length,
                uniqueEdges: seenIds.size
            });
            
            // 4) Actually create Cytoscape
            const cytoscapeCreateStart = this.getPerformanceNow();
            if (this.debugMode) {
                console.log(this.cyContainer);
            }
            const cytoscapeFactory = await this.loadCytoscapeRenderer();
            if (this.isDestroyed || this.sigmaActive) return;
            this.cy = cytoscapeFactory({
              container: this.cyContainer.nativeElement,
              elements: el,
              style: this.getCytoscapeStyles(),
              layout: {
                name: 'preset',
                fit: true,
                padding: 100
              },
              zoomingEnabled: true,
              userZoomingEnabled: true,
              panningEnabled: true,
              userPanningEnabled: true
            });
            this.cy.resize();
            this.recordTwoDRenderTiming('twoDCreateCytoscape', cytoscapeCreateStart, {
                nodes: el.nodes.length,
                edges: el.edges.length
            });
            
            if ((window as any).Cypress) {
              (window as any).cytoscapeInstance = this.cy;
              
              // Create a dedicated namespace for all test functions
              (window as any).Cypress.test = {
                // Interaction helpers
                dragNodeDelta: (nodeId: string, dx: number, dy: number) => {
                    return this.zone.run(() => {
                    const node = this.cy.getElementById(nodeId);
                    if (!node || node.empty()) {
                        console.warn('[Cypress.dragNodeDelta] node not found', nodeId);
                        return null;
                    }

                    if (node.locked && node.locked()) {
                        node.unlock();
                    }

                    const current = node.position();
                    const newPos = {
                        x: current.x + dx,
                        y: current.y + dy
                    };

                    node.position(newPos);

                    // ✅ keep app model in sync, like a real dragfree event
                    this.updateNodePos(node);

                    return newPos;  // so the test can assert directly
                    });
                },
                selectNodesInRenderedBox: (x1: number, y1: number, x2: number, y2: number) => {
                    return this.zone.run(() => {
                        const left = Math.min(x1, x2);
                        const right = Math.max(x1, x2);
                        const top = Math.min(y1, y2);
                        const bottom = Math.max(y1, y2);

                        const nodesToSelect = this.cy
                            .nodes(':visible')
                            .filter((node: any) => !node.hasClass('parent') && node.children().length === 0)
                            .filter((node: any) => {
                                const position = node.renderedPosition();
                                return (
                                    position.x >= left &&
                                    position.x <= right &&
                                    position.y >= top &&
                                    position.y <= bottom
                                );
                            });

                        this.cy.elements().unselect();
                        nodesToSelect.select();

                        return nodesToSelect.map((node: any) => node.id());
                    });
                },
                tooltip: (action: 'show' | 'hide', nodeId: string) => {
                  this.zone.run(() => {
                      const node = this.cy.getElementById(nodeId);
	                      if (node) {
	                          if (action === 'show') {
	                              const mockEvent = { clientX: 100, clientY: 100 };
	                              this.showNodeTooltip(this.getFullNodeDataForCyNode(node), mockEvent);
	                          } else {
                              this.hideTooltip();
                          }
                      }
                  });
              },
                hoverNode: (action: 'show' | 'hide', nodeId: string) => {
                    this.zone.run(() => {
                        const node = this.cy.getElementById(nodeId);
                        if (!node || node.empty()) return;

	                        if (action === 'show') {
	                            const mockEvent = { clientX: 120, clientY: 120 };
	                            this.showNodeTooltip(this.getFullNodeDataForCyNode(node), mockEvent);
                            if (this.widgets['node-highlight']) {
                                node.connectedEdges().addClass('highlighted');
                            }
                            return;
                        }

                        this.hideTooltip();
                        if (this.widgets['node-highlight']) {
                            node.connectedEdges().removeClass('highlighted');
                        }
                    });
                },
                linkTooltip: (action: 'show' | 'hide', edgeId: string) => {
                    this.zone.run(() => {
                      const edge = this.cy.getElementById(edgeId);
                      if (edge) {
                          if (action === 'show') {
                                const mockEvent = { clientX: 300, clientY: 300 };
                                this.showLinkTooltip(edge.data(), mockEvent);
                            } else {
                                this.hideTooltip();
                            }
                        }
                    });
                },
                connectionEvidence: (action: 'show' | 'hide', linkId: string) => {
                    this.zone.run(() => {
                        if (action === 'hide') {
                            this.closeConnectionEvidence();
                            return;
                        }
                        const link = (this.commonService.session.data.links || [])
                            .find(candidate => String(candidate?.id) === String(linkId));
                        if (link) this.openConnectionEvidence(link);
                    });
                },
    
                // New settings helpers
                setNodeSize: (size: number) => {
                    this.zone.run(() => {
                        this.SelectedNodeRadiusSizeVariable = size;
                        this.onNodeRadiusChange(size);
                    });
                },
                setLinkWidth: (width: number) => {
                    this.zone.run(() => {
                        this.SelectedLinkWidthVariable = width;
                        this.onLinkWidthChange(width);
                    });
                },
                togglePolygons: (show: boolean) => {
                    this.zone.run(() => this.polygonsToggle(show));
                },
                setNodeLabel: (variable: string) => {
                    this.zone.run(() => {
                        this.SelectedNodeLabelVariable = variable;
                        this.onNodeLabelVaribleChange(variable);
                    });
                },
                setNodeBorderWidth: (width: number) => {
                    this.zone.run(() => {
                        this.nodeBorderWidth = width;
                        this.onNodeBorderWidthChange(width);
                    });
                },
                toggleLinkArrows: (show: boolean) => {
                    this.zone.run(() => {
                        const value = show ? 'Show' : 'Hide';
                        this.SelectedLinkArrowTypeVariable = value;
                        this.onLinkDirectedUndirectedChange(value);
                    });
                },
                toggleGridlines: (show: boolean) => {
                     this.zone.run(() => {
                        const value = show ? 'Show' : 'Hide';
                        this.SelectedNetworkGridLineTypeVariable = value;
                        this.onNetworkGridlinesShowHideChange(value);
                    });
                },
                setNodeLabelSizeAndOrientation: (size: number, orientation: string) => {
                    this.zone.run(() => {
                        this.SelectedNodeLabelSizeVariable = size;
                        this.setNodeLabelSize(size);
                        this.SelectedNodeLabelOrientationVariable = orientation as any;
                        this.onNodeLabelOrientationChange(orientation);
                    });
                },
                setNodeSizeByVariable: (variable: string) => {
                    this.zone.run(() => {
                        this.SelectedNodeRadiusVariable = variable;
                        this.onNodeRadiusVariableChange(variable);
                    });
                },
                setLinkOpacity: (opacity: number) => {
                    this.zone.run(() => {
                        this.SelectedLinkTransparencyVariable = opacity;
                        this.onLinkOpacityChange(opacity);
                    });
                },
                toggleGroupLabels: (show: boolean) => {
                    this.zone.run(() => {
                        this.widgets['polygons-label-show'] = show;
                        this.onPolygonLabelShowChange(show);
                    });
                },
                setLinkWidthByVariable: (variable: string) => {
                    this.zone.run(() => {
                        this.SelectedLinkWidthByVariable = variable;
                        this.onLinkWidthVariableChange(variable);
                    });
                },
                setLinkLength: (length: number) => {
                    this.zone.run(() => {
                        this.SelectedLinkLengthVariable = length;
                        this.onLinkLengthChange(length);
                    });
                },
                toggleNeighborHighlighting: (highlight: boolean) => {
                    this.zone.run(() => {
                        const value = highlight ? 'Highlighted' : 'Normal';
                        this.SelectedNetworkNeighborTypeVariable = value;
                        this.onDontHighlightNeighborsHighlightNeighborsChange(value);
                    });
                },
                setGroupByVariable: (variable: string) => {
                    this.zone.run(() => {
                         this.centerPolygons(variable);
                    });
                },
                setGroupLabelSizeAndOrientation: (size: number, orientation: string) => {
                     this.zone.run(() => {
                        this.SelectedPolygonLabelSizeVariable = size;
                        this.onPolygonLabelSizeChange(size);
                        this.SelectedPolygonLabelOrientationVariable = orientation as any;
                        this.onPolygonLabelOrientationChange(orientation);
                    });
                }
              };
            }
            // Attach events
            this.attachCytoscapeEvents();
            this.cy.on('pan zoom', () => this.scheduleRendererViewStatePersistence());
            
            const initialReadyStart = this.getPerformanceNow();
            let initialRenderFinished = false;
            const finishInitialRender = (source: string) => {
              if (initialRenderFinished || !this.cy) {
                return;
              }
              initialRenderFinished = true;
              const endTime = this.getPerformanceNow();
              const readyDurationMs = endTime - initialReadyStart;
              if (this.debugMode) {
                console.log(`✅ Cytoscape initial ready in ${readyDurationMs.toFixed(2)}ms via ${source}`);
              }
              this.commonService.recordPerformanceDuration('render', 'twoDInitialReady', readyDurationMs, {
                view: '2D Network',
                nodes: this.cy.nodes().length,
                edges: this.cy.edges().length,
                timelineTick,
                source
              });
              this.commonService.recordPerformanceDuration('render', 'twoDLayout', readyDurationMs, {
                view: '2D Network',
                nodes: this.cy.nodes().length,
                edges: this.cy.edges().length,
                timelineTick,
                explicitLayoutRun: false,
                source: 'constructor-preset-ready'
              });
            
              if (this.debugMode) {
                console.log('twod 1 polygons show: ', this.widgets['polygons-show']);
              }
              // Update polygons to show if they should be
              if (this.commonService.session.style.widgets['polygons-show']) {
                const polygonsStart = this.getPerformanceNow();
                if (this.debugMode) {
                    console.log('twod 2323 polygons color show: ', this.commonService.session.style.widgets['polygons-color-show']);
                }

                this.polygonsToggle(true, false)
                this.centerPolygons(this.commonService.session.style.widgets['polygons-foci'], true, false);
                if (this.debugMode) {
                    console.log('twod 11 polygons color show: ', this.commonService.session.style.widgets['polygons-color-show']);
                }

                if (this.commonService.session.style.widgets['polygons-color-show']) {
                    this.onPolygonColorTableChange(this.commonService.session.style.widgets['polygon-color-table-visible']);
                    this.updateGroupNodeColors();
                    // this.polygonColorsToggle(this.widgets['polygon-color-table-visible'])
                    // this.updateGroupNodeColors();
                    if (this.debugMode) {
                        console.log('twod 2polygons show: ', this.commonService.session.style.widgets['polygon-color-table-visible']);
                    }
                }
                this.recordTwoDRenderTiming('twoDPostLayoutPolygons', polygonsStart, {
                    nodes: this.cy.nodes().length,
                    edges: this.cy.edges().length
                });
               }

              this.restoreRendererViewState();

              // Mark as rendered
              this.store.setNetworkRendered(true);
              this.store.setNetworkUpdated(false);
              this.setNetworkRendering(false);
              this.commonService.demoNetworkRendered = true;

              if (this.pendingPartialUpdate) {
                void this._partialUpdate();
              }

              this.recordTwoDRenderTiming('twoDRerender', rerenderStart, {
                mode: 'initial',
                timelineTick,
                hadCytoscapeAtStart,
                nodes: this.cy.nodes().length,
                edges: this.cy.edges().length
              });
            };

            this.cy.ready(() => {
                if (typeof requestAnimationFrame === 'function') {
                    requestAnimationFrame(() => finishInitialRender('cy-ready-animation-frame'));
                } else {
                    setTimeout(() => finishInitialRender('cy-ready-timeout-frame'), 0);
                }
            });
            setTimeout(() => finishInitialRender('timeout'), 500);
            

         }
            await this.settleMergedComponentsAfterThresholdIncrease(timelineTick, hadCytoscapeAtStart);
            if (
                this.cy
                && this.getNetworkLayout() === 'order-by-size'
                && !this.isTimelineFilteringActive()
                && (!hadCytoscapeAtStart || timelineTick)
            ) {
                this.applyOrderByClusterSizeLayout();
            }
            console.log('--- TwoD DATA network rerender complete');
    }

    async ensurePolygon(updateLayout: boolean = true): Promise<void> {
            
        if (this.commonService.session.style.widgets['polygons-show']) {

            this.polygonsToggle(true, false)
            await this.centerPolygons(
                this.commonService.session.style.widgets['polygons-foci'],
                updateLayout,
                false
            );
            this.cy.nodes().forEach(node => {
                if (node.classes().includes('parent')) {
                    let numVisibleChildren = node.children().filter(child => child.visible()).length;
                    if (numVisibleChildren === 0) {
                        node.addClass('hidden'); // Hide parent nodes if needed
                    } 
                }
            });

            this.openCenter();
        }
    }

    public getNodeShape(node: any) {
        if (node?.isCollapsedAggregate) {
            return 'ellipse';
        }

        return resolveNodeShapeForNode(
            node,
            this.commonService.session.style.widgets,
            this.commonService.session.style,
            this.commonService.temp.style.nodeSymbolMap
        );
    }

    /**
     * Updates polygon color table count/frequency column visibility.
     */
    toggleTableColumns(table: string, column: string) {
        if (table == 'polygon-color' && column == 'tableCounts') {
            this.widgets['polygon-color-table-counts'] = !this.widgets['polygon-color-table-counts']
        } else if (table == 'polygon-color' && column == 'tableFreq') {
            this.widgets['polygon-color-table-frequencies'] = !this.widgets['polygon-color-table-frequencies']
        } else {
            return;
        }
        if (table == 'polygon-color') {
            this.updateCountFreqTable(table);
        }
        this.cdref.markForCheck();
    }

    /**
     * Toggles the polygon color table settings menu.
     */
    toggleColorTableSettings(tableName: string) {
        if (tableName != 'polygon-color') {
            return;
        }
        const settingsPane = $('#polygonColorTableSettings');
        
        if (settingsPane.css('display') == 'none') {
            settingsPane.css('display', 'block')
        } else {
            settingsPane.css('display', 'none')
        }
    }

        /**
     * Updates the polygon-color-table based on value of widgets; it doesn't recalculate anything; just shows/hide columns (No longer need for node shape table)
     * @param tableName 'polygon-color'
     */
    updateCountFreqTable(tableName) {
        let showCount, showFreq;
        if (tableName == 'polygon-color') {
            showCount = this.widgets['polygon-color-table-counts'];
            showFreq = this.widgets['polygon-color-table-frequencies'];
            this.cdref.markForCheck();
        }
        const tableSelector = tableName == 'polygon-color'
            ? this.getActivePolygonColorTableSelector()
            : '#polygon-color-table';
        const countColumn = $(tableSelector + ' .tableCount');
        const freqColumn = $(tableSelector + ' .tableFrequency');
        console.log(showCount, showFreq, countColumn, freqColumn);
        (showCount) ? countColumn.slideDown() : countColumn.slideUp();
        (showFreq) ? freqColumn.slideDown() : freqColumn.slideUp();
    }

    /**
     * Updates link-tooltip-variable and SelectedLinkTooltipVariable to update what tooltip displays for links
     */
    onLinkTooltipVariableChange(e) {
        if (!Array.isArray(e)) {
            e = [e];
        }
        e = e.filter(item => item !== 'None')

        this.widgets['link-tooltip-variable'] = e;
        this.SelectedLinkTooltipVariable = this.widgets['link-tooltip-variable'];
    }

    /**
     * Updates link-label-variable widget and link labels
     */
    onLinkLabelVariableChange(e) {
        let label: any = e;
        this.widgets['link-label-variable'] = label;
        if (this.refreshSigmaForStyleChange()) return;
        this.updateLinkLabels();
    }

    private updateLinkLabels(): void {
        if (!this.cy) return;
        this.cy.edges().forEach(edge => {
            const newLabel = this.getLinkLabel(edge.data()).text;
            edge.data('label', newLabel);
        });
    }

    public refreshDistanceMetricSettings(): void {
        this.ensureNodeCollapseWidgetDefaults();
        this.updateLinkLabels();
        this.syncNodeCollapseControlsFromWidgets();
        this.cdref.detectChanges();

        if (this.isNodeCollapseEnabled()) {
            this.refreshNodeCollapseRender();
        }
    }

    refreshDistanceDisplayFormat(): void {
        this.updateLinkLabels();
        this.syncNodeCollapseControlsFromWidgets();
        this.cdref.detectChanges();
    }

    /**
     * Updates link-label-decimal-length widget and updates label with updated number of decimal points
     */
    onLinkDecimalVariableChange(e) {
        this.widgets['link-label-decimal-length'] = e;
        if (this.refreshSigmaForStyleChange()) return;
        this.updateLinkLabels();
        
    }

    /**
     * Updates link-opacity widget and the opacity for all links
     */
    onLinkOpacityChange(e, enableOverride: boolean = true) {
        this.widgets['link-opacity'] = e;
        if (enableOverride) {
            this.widgets['link-opacity-override-enabled'] = true;
        }
        this.overideTransparency = enableOverride;
        if (this.refreshSigmaForStyleChange()) {
            this.overideTransparency = false;
            return;
        }
        this.updateLinkColor();
        this.overideTransparency = false;
        
    }

    updateLinkWidthRows(e) {
        if (e == 'None') {
            setTimeout(() => {
                $('#link-reciprocalthickness-row').slideUp();
                $('#link-max-width-row').slideUp();
                $('#link-min-width-row').slideUp();
                $('#link-width-row').slideDown();
            }, 5)
        } else {
            setTimeout(() => {
                $('#link-reciprocalthickness-row').css('display', 'flex');
                $('#link-max-width-row').css('display', 'flex');
                $('#link-min-width-row').css('display', 'flex');
                $('#link-width-row').slideUp();
            }, 5)
        }
    }

    /**
     * Updates link-width-variable widget and updates link width; Also cause min, max and reciprocal link width row to appear/disappear
     */
    onLinkWidthVariableChange(e) {
        this.updateLinkWidthRows(e);
        this.widgets['link-width-variable'] = e;
        this.updateMinMaxLink();

        if (this.refreshSigmaForStyleChange()) return;

        if (e === 'None') {
            this.scaleLinkWidth();
            return;
        }

        this.onLinkWidthReciprocalNonReciprocalChange(this.getSelectedLinkReciprocalType());
        
    }

    private getSelectedLinkReciprocalType(): string {
        const selectedLabel = $('#link-width-reciprocal-non-reciprocal .p-highlight')
            .text()
            .trim();

        if (selectedLabel.includes('Non-Reciprocal')) {
            return 'Non-Reciprocal';
        }

        if (selectedLabel.includes('Reciprocal')) {
            return 'Reciprocal';
        }

        return this.SelectedLinkReciprocalTypeVariable;
    }

    /**
     * Updates the values for this.nodeMin, this.nodeMax, this.nodeMid and uses that info to update this.nodeScale() to set the size of the nodes
     */
    updateMinMaxNode(nodes: any[] = this.commonService.getVisibleNodes()) {
        this.visNodes = nodes ?? [];
        let sizeVariable = this.widgets['node-radius-variable'];
    
        this.nodeMin = Infinity;
        this.nodeMax = -Infinity;
        for (const node of this.visNodes) {
            let size = Number(node[sizeVariable]);
            if (!Number.isFinite(size)) continue;
            if (size < this.nodeMin) this.nodeMin = size;
            if (size > this.nodeMax) this.nodeMax = size;
        }
    
        // Normalize legacy values to fit within 0-100 range
        if (this.widgets['node-radius-max'] > 100 || this.widgets['node-radius-min'] > 100) {
            // Calculate the ratio between the current range and desired range
            const currentRange = this.widgets['node-radius-max'] - this.widgets['node-radius-min'];
            const targetRange = 100;
            const scaleFactor = targetRange / currentRange;

            // Scale the values proportionally
            this.widgets['node-radius-max'] = Math.round(this.widgets['node-radius-max'] * scaleFactor);
            this.widgets['node-radius-min'] = Math.round(this.widgets['node-radius-min'] * scaleFactor);

            // Ensure values stay within bounds
            this.widgets['node-radius-max'] = Math.min(100, this.widgets['node-radius-max']);
            this.widgets['node-radius-min'] = Math.max(0, this.widgets['node-radius-min']);
        }

        // console.log('nodeMin: ', this.nodeMin);
        // console.log('nodeMax: ', this.nodeMax);
        // console.log('noderad Max: ', this.widgets['node-radius-max']);
        // console.log('noderad Min ', this.widgets['node-radius-min']);

        const maxWidth = Number(this.widgets['node-radius-max']);
        const minWidth = Number(this.widgets['node-radius-min']);

        if (!Number.isFinite(this.nodeMin) || !Number.isFinite(this.nodeMax)) {
            this.nodeMin = 0;
            this.nodeMax = 0;
            this.nodeMid = 0;
            this.nodeScale = d3.scaleLinear()
                .domain([0, 1])
                .range([minWidth, minWidth]);
            return;
        }

        this.nodeMid = this.nodeMin + (this.nodeMax - this.nodeMin) / 2;
    
        this.nodeScale = d3.scaleLinear()
            .domain([this.nodeMin, this.nodeMax])
            .range([minWidth, maxWidth]);
    }

    updateMinMaxLink() {
        let maxWidth = this.widgets['link-width-max'];
        if (maxWidth == 'None') {
            this.widgets['link-width-max'] = 15;
            maxWidth = 15;
        }
        let minWidth = this.widgets['link-width-min'];
        if (minWidth == 'None') {
            this.widgets['link-width-min'] = 0;
            minWidth = 0;
        }
        let variable = this.widgets['link-width-variable'];

        this.visLinks = this.getVLinks();
        this.linkMax = -Infinity;
        this.linkMin = Infinity;
        for (const link of this.visLinks) {
            if (
                variable === 'distance' &&
                link.distanceOrigin &&
                Array.isArray(link.origin) &&
                !link.origin.includes(link.distanceOrigin)
            ) {
                continue;
            }
            const value = Number(link[variable]);
            if (!Number.isFinite(value)) continue;
            if (value > this.linkMax) this.linkMax = value;
            if (value < this.linkMin) this.linkMin = value;
        }
        if (!Number.isFinite(this.linkMin) || !Number.isFinite(this.linkMax)) {
            this.linkMin = 0;
            this.linkMax = 1;
        }
        this.linkScale = d3.scaleLinear()
            .domain([this.linkMin, this.linkMax])
            .range([minWidth, maxWidth]);

    }

    /**
     * Updates link-width-reciprocal widget and updates link width
     * This widget controls whether to set width smallest -> largest or largest -> smallest
     */
    onLinkWidthReciprocalNonReciprocalChange(e) {
        this.SelectedLinkReciprocalTypeVariable = e;
        if (e == "Reciprocal") {
            this.widgets['link-width-reciprocal'] = true;
            if (this.refreshSigmaForStyleChange()) return;
            this.scaleLinkWidth();
        }
        else {
            this.widgets['link-width-reciprocal'] = false;
            if (this.refreshSigmaForStyleChange()) return;
            this.scaleLinkWidth();
        }
    }

    /**
     * Updates link-width widget and link width
     */
    onLinkWidthChange(e) {
        this.widgets['link-width'] = e;
        if (this.refreshSigmaForStyleChange()) return;
        this.scaleLinkWidth();        
    }

    /**
     * Updates link-width-max widget and link width
     */
    onLinkWidthMaxChange(e) {
        this.widgets['link-width-max'] = e;
        this.updateMinMaxLink();
        if (this.refreshSigmaForStyleChange()) return;
        this.scaleLinkWidth();
    }

    /**
     * Updates link-width-min widget and link width
     */
    onLinkWidthMinChange(e) {
        this.widgets['link-width-min'] = e;
        this.updateMinMaxLink();
        if (this.refreshSigmaForStyleChange()) return;
        this.scaleLinkWidth();
        
    }

    /**
     * Updates link-length widget and link force distance
     */
    async onLinkLengthChange(e): Promise<void> {
        if (this.commonService.session.network.allPinned) {
            // updating link length results in recaculcating node positions, if nodes are pinned prevent this
            this.SelectedLinkLengthVariable = this.widgets['link-length'];
            return;
        }
        this.widgets['link-length'] = this.SelectedLinkLengthVariable;
        await this.updateLayout();
    }

   /**
 * Applies arrow styling to edges based on:
 * - Global arrow toggle (widgets['link-directed'])
 * - Per-edge directionality (edge.data().directed)
 * - Optional bidirectional toggle + per-edge flag (widgets['link-bidirectional'] + edge.data().bidirectional)
 */
private updateArrowStyles(): void {
    if (!this.cy) return;
  
    const isTruthy = (v: any): boolean => {
      if (v === true) return true;
      if (v === false || v === null || v === undefined) return false;
      if (typeof v === 'number') return v !== 0;
      if (typeof v === 'string') {
        const s = v.trim().toLowerCase();
        return s === 'true' || s === '1' || s === 'yes' || s === 'y';
      }
      return false;
    };
  
    const shouldShowDirected = (data: any): boolean => {
      if (!this.widgets['link-directed']) return false;
      return isTruthy(data?.directed);
    };
  
    const shouldShowSource = (data: any): boolean => {
      if (!shouldShowDirected(data)) return false;
      if (!this.widgets['link-bidirectional']) return false;
      return isTruthy(data?.bidirectional);
    };
  
    this.cy.style()
      .selector('edge')
      .style({
        'target-arrow-shape': (ele) => {
          const data = ele.data();
          return shouldShowDirected(data) ? 'triangle' : 'none';
        },
        'source-arrow-shape': (ele) => {
          const data = ele.data();
          return shouldShowSource(data) ? 'triangle' : 'none';
        },
        'target-arrow-color': 'data(lineColor)',
        'source-arrow-color': 'data(lineColor)',
        'curve-style': 'straight'
      })
      .update();
  }


    /**
     * Updates link-directed widget. When directed, links have an arrow added; when undirected, links have no arrow
     */
    onLinkDirectedUndirectedChange(e: string) {
        if (e === "Show") {
          $('#link-bidirectional-row').slideDown().css('display', 'flex');
          this.widgets['link-directed'] = true;
        } else {
          this.widgets['link-directed'] = false;
          $("#link-bidirectional-row").slideUp();
        }
        if (this.refreshSigmaForStyleChange()) return;
        this.updateArrowStyles();
      }



      onLinkBidirectionalChange(e: string) {
        this.widgets['link-bidirectional'] = (e === "Show");
        if (this.refreshSigmaForStyleChange()) return;
        this.updateArrowStyles();
      }

    /**
     * Updates node-highlight widget. When true and a node is mouseoved current node, all it of links, and neighbor nodes will be highlighted
     */
    onDontHighlightNeighborsHighlightNeighborsChange(e) {
        if (e == "Normal") {
            this.widgets['node-highlight'] = false;
        }
        else {
            this.widgets['node-highlight'] = true;
        }
        if (this.sigmaActive) {
            this.sigmaRenderer?.setNeighborHighlighting(Boolean(this.widgets['node-highlight']));
        } else if (!this.widgets['node-highlight']) {
            setNetworkNeighborHover(this.cy, null, false, false);
        }
    }

    /**
     * Calculates the minimum and maximum values for the selected link-width variable.
     */
    calculateLinkWidthScale() {
        const variable = this.widgets['link-width-variable'];
        if (variable === 'None') {
            // No scaling needed
            return null;
        }

        const vlinks = this.commonService.getVisibleLinks(true).filter(link => {
            console.log("link", link);
            console.log("variable", variable);
            console.log("value", link[variable]);
            const value = link[variable];
            if (variable == 'distance' && link.distanceOrigin && !link.origin.includes(link.distanceOrigin)) {
                return false;
            }
            return this.isNumber(value) || (!this.isNumber(value) && !isNaN(Number(value)));
        });

        if (vlinks.length === 0) {
            console.warn('No valid link-width data available for scaling.');
            return null;
        }

        const values = vlinks.map(link => link[variable]);
        const min = Math.min(...values);
        const max = Math.max(...values);

        return { min, max };
    }

    /**
     * Creates a linear scale based on the widget settings and data range.
     * @param value The value to scale.
     * @param dataMin Minimum value of the data.
     * @param dataMax Maximum value of the data.
     * @param minWidth Minimum width for links.
     * @param maxWidth Maximum width for links.
     * @param reciprocal Whether to invert the scale.
     * @returns The scaled width.
     */
    linearScale(value: number, dataMin: number, dataMax: number, minWidth: number, maxWidth: number, reciprocal: boolean): number {
        return scaleNetworkValue(value, dataMin, dataMax, minWidth, maxWidth, reciprocal);
    }

    /**
     * Take input from 2D Networks settings dialog box from template and update the widget and show/hides gridlines
     * @param e string either 'Show' or 'Hide'
     */
    onNetworkGridlinesShowHideChange(e: string): void {
        if (e === "Show") {
            this.widgets['network-gridlines-show'] = true;
        } else {
            this.widgets['network-gridlines-show'] = false;
        }
    }

    /**
     * Changes value of charge force (d3.many-body-force). Sets charge to -e meaning each node will repell every other node
     * @param {number} e value from 0-400
     */
    onNodeChargeChange(e: number) {

        // this.force.force('charge').strength(-e);
        // this.force.alpha(0.3).alphaTarget(0).restart();
        this.widgets['node-charge'] = e;
    }

    /**
     * Changes value of gravity force (d3-force-attract) which pulls nodes to the center. Sets strength e
     * @param {number} e value from 0.025-1
     */
    onNetworkGravityChange(e: number) {

        // this.force.force('gravity').strength(e);
        // this.force.alpha(0.3).alphaTarget(0).restart();
        this.widgets['network-gravity'] = e;
    }

    /**
     * Changes value of velocityDecay (d3 velocityDecay). Sets too low causing network to oscillate
     * @param {number} e value from 0-1 (default 0.4)
     */
    onNetworkFrictionChange(e) {

        // this.force.velocityDecay(e);
        // this.force.alpha(0.3).alphaTarget(0).restart();
        this.widgets['network-friction'] = e;
    }

    /**
     * Changes value of network-link-strength (d3.forceLink) which pulls the pair of nodes together
     * @param {number} e value from 0-1 (default 0.4)
     */
    onNetworkLinkStrengthVariableChange(e) {

        //console.log('st change: ', e);
        let v = parseFloat(e);
        // this.force.force('link').strength(v);
        // this.force.alpha(0.3).alphaTarget(0).restart();
        this.widgets['network-link-strength'] = e;
    }

    /**
     * Updates the color of nodes and transparency based on node-color-variable, the value from nodeColorMap and nodeAlphaMap, and whether the node is selected
     */
    updateNodeColors() {

        if (this.sigmaActive) {
            this.refreshSigmaForStyleChange();
            return;
        }
        if(!this.cy) return;

        if (this.isNodeCollapseEnabled()) {
            this.refreshNodeCollapseRender();
            return;
        }

        let variable = this.widgets['node-color-variable'];
        let color = this.widgets['node-color']

        let stroke = this.widgets['selected-node-stroke-color'];
        let stroke_width = parseInt(this.widgets['selected-node-stroke-width']);

        if (variable == 'None') {

            this.data.nodes.forEach(x => {

                x.color = color;

            })

        } else {

            this.data.nodes.forEach((x, index) => {

                x.color = this.commonService.temp.style.nodeColorMap(this.commonService.session.data.nodes[index][variable]);

            })
        }

	        this.cy.nodes().forEach(node => {
	            const fullNode = this.getFullNodeDataForCyNode(node);
	            const [newColor, opacity] = this.getNodeColor(fullNode);
            node.data('nodeColor', newColor);
            node.data('bgOpacity', opacity);
            node.data('borderColor', newColor);

            const shapeKey = node.data('shapeKey') || this.getNodeShape(fullNode);
            this.setMixedColorNodeImageData(node, fullNode, shapeKey, newColor, opacity);
            if (isCustomNodeIconShape(shapeKey)) {
                const customShapeData = getCustomNodeShapeData(shapeKey, newColor);
                node.data('iconBackgroundImage', customShapeData.iconBackgroundImage);
            }
        });
        this.cy.style().update(); // Refresh Cytoscape styles to apply changes


    };


    /**
     * Updates the width of the links using link-width, link-width-variable, link-width-max, link-width-min, and link-width-reciprocal
     */
    /**
 * Scales link widths based on the selected variable and updates Cytoscape styles.
 */
scaleLinkWidth() {
    const variable = this.widgets['link-width-variable'];
    if (!this.cy) return;
    if (variable === 'None') {
        // Apply a default width to all links
        this.cy.style().selector('edge').style({
            'width': this.widgets['link-width']
        }).update();
        return;
    }

    const scaleValues = this.calculateLinkWidthScale();
    if (!scaleValues) {
        // If scaling isn't applicable, set a default width
        this.cy.style().selector('edge').style({
            'width': this.widgets['link-width']
        }).update();
        return;
    }

    const { min, max } = scaleValues;

    //     let vlinks = this.getVLinks();
    //     if (variable == 'None') return  scalar;
    //     let n = vlinks.length;
    const maxWidth = this.widgets['link-width-max'];
    const minWidth = this.widgets['link-width-min'];
    const reciprocal = this.widgets['link-width-reciprocal'];

    // Iterate over each edge and set the scaled width
    this.cy.edges().forEach(edge => {
        let dataValue = edge.data(variable) as unknown as number;
        if (variable == 'distance' && edge.data('distanceOrigin') && !edge.data('origin').includes(edge.data('distanceOrigin'))) {
            dataValue = 0;
        }
        if (this.isNumber(dataValue)) {
            const width = this.linearScale(dataValue, min, max, minWidth, maxWidth, reciprocal);
            edge.data('width', width);
        } else {
            // Handle non-numeric values if necessary
            edge.data('width', minWidth);
        }
    });

    // Update Cytoscape stylesheet to use the scaledWidth data
    this.cy.style().selector('edge').style({
        'width': 'data(width)'
    }).update();
}
    /**
     * centers the view
     */
    private resizeActiveRenderer(): void {
        if (this.sigmaActive) {
            this.sigmaRenderer?.resize();
            return;
        }
        this.fit();
    }

    fit() {
        if (this.sigmaActive) {
            this.sigmaRenderer?.fit();
            return;
        }
        if (this.cy) {
            this.cy.resize();
            if (this.isTimelineFilteringActive() && this.timelineCompleteFitBoundingBox) {
                // Cytoscape accepts a bounding box at runtime, although its public
                // TypeScript signature only advertises an element collection here.
                (this.cy as any).fit(this.timelineCompleteFitBoundingBox, 30);
            } else {
                this.cy.fit(this.cy.nodes(), 30);
            }
        }
    };

    /**
     * XXXXX Function is never called; Review if necessary XXXXX
     * @param nodeData 
     * @returns 
     */
    isFiltered(nodeData: any): boolean {
        if (nodeData) {
            return this.commonService.session.data.nodeFilteredValues.find(x => x.index === nodeData.index) !== undefined;
        }
        return true
    }

    /**
     * On click of settings button, show/hide settings dialog
     */
    openSettings() {
        (this.Node2DNetworkExportDialogSettings.isVisible) ? this.Node2DNetworkExportDialogSettings.setVisibility(false) : this.Node2DNetworkExportDialogSettings.setVisibility(true);
        this.ShowStatistics = !this.Show2DSettingsPane;
        this.updateLinkWidthRows(this.SelectedLinkWidthByVariable);
        this.syncNodeCollapseControlsFromWidgets();
    }

    /**
     * Updates ShowStatistics variables to opposite of current value
     * 
     * XXXXX Not currently executed; reevaluate if this function is needed XXXXX
     */
    enableSettings() {
        this.ShowStatistics = !this.ShowStatistics;
        this.cdref.detectChanges();
    }

    /**
     * On click of export button, show export dialog
     */
    openExport() {
        this.isExportClosed = false;
        this.Show2DExportPane = true;
        this.updateCalculatedResolution();
    }

    /**
     * On click of center button, show centers the view
     */
    openCenter() {
        this.fit();
    }

    /**
     * XXXXX empty function; may be added later XXXXX
     */
    onRecallSession() {
        //this.loadSettings();
    }

    openRefreshScreen() {
        this.loadSettings();
        setTimeout(this.fit, 2000);
    }

    /**
     * renders the network
     */
    updateVisualization() {
        console.log('updateVisualization');
        this._rerender();
        
        if (this.SelectedNodeLabelVariable != 'None') { this.updateNodeLabels(); }
    }

    /**
     * Synchronizes current Cytoscape instance with new data (adds/removes/updates
     * nodes and links) instead of completely rerendering.
     */
    private isCytoscapeUsable(cy: Core | null | undefined = this.cy): cy is Core {
        if (!cy) return false;

        try {
            if (cy.destroyed()) return false;

            return !!(cy as any).renderer?.();
        } catch {
            return false;
        }
    }

    private async _partialUpdate() {
        if (this.sigmaActive) {
            await this.renderSigma(false);
            return;
        }

        const updateGeneration = ++this.partialUpdateGeneration;
        const partialUpdateStart = this.getPerformanceNow();
        console.log('--- TwoD _partialUpdate called');
        const cy = this.cy;
        if (!this.isCytoscapeUsable(cy)) {
            // Initial settings sync can request updates before Cytoscape is ready.
            if (!this.isDestroyed) {
                this.pendingPartialUpdate = true;
            }
            this.recordTwoDRenderTiming('twoDPartialUpdateSkipped', partialUpdateStart, {
                reason: 'cytoscape-not-ready'
            });
            return;
        }

    this.pendingPartialUpdate = false;

    // Cache positions BEFORE making changes to the graph
    if (!this.nodePositions) {
        this.nodePositions = new Map<string, { x: number; y: number }>();
    }
    cy.nodes().forEach(node => {
        const currentPosition = node.position();
        if (!this.nodePositions.has(node.id())) {
            this.nodePositions.set(node.id(), currentPosition); // Cache position
        }
    });

    // Retrieve fresh node/link data. Timeline renders only links whose
    // endpoints are currently timeline-visible, matching the statistics panel.
    const collectDataStart = this.getPerformanceNow();
    let networkData = this.getVisibleNetworkDataForRender();
    this.recordTwoDRenderTiming('twoDPartialCollectVisibleGraphData', collectDataStart, {
        nodes: networkData.nodes.length,
        links: networkData.links.length
    });

    // Keep layout collision sizing in sync with current style widgets.
    this.updateMinMaxNode(networkData.nodes);
    networkData.nodes.forEach(node => {
        node.nodeSize = Number(this.getNodeSize(node));
    });
    this.normalizeNetworkDataForCytoscape(networkData, false);
    networkData = this.applyNodeCollapseToNetworkData(networkData);
    this.normalizeNetworkDataForCytoscape(networkData);

    const precomputeStart = this.getPerformanceNow();
    const preserveCommittedThresholdLayout = this.preserveLayoutForNextThresholdUpdate;
    const partialLayout = preserveCommittedThresholdLayout
        ? {
            nodes: networkData.nodes.map(node => {
                const id = this.getNodeId(node);
                const position = this.nodePositions.get(id) || this.getNodeRenderPosition(node);
                return { ...node, x: position.x, y: position.y };
            }),
            links: networkData.links,
            tickBatches: 0,
            ticksPerYield: 0
        }
        : await this.precomputePositionsWithD3(networkData.nodes, networkData.links, 30, false);
    const { nodes: laidOutNodes, links: laidOutLinks } = partialLayout;

    if (
        this.isDestroyed
        || this.cy !== cy
        || !this.isCytoscapeUsable(cy)
        || updateGeneration !== this.partialUpdateGeneration
    ) {
        if (updateGeneration !== this.partialUpdateGeneration) {
            this.recordTwoDRenderTiming('twoDPartialUpdateSkipped', partialUpdateStart, {
                reason: 'superseded'
            });
        }
        return;
    }

    networkData.nodes = laidOutNodes;
    networkData.links = laidOutLinks;
    this.applyTimelineFinalCollapsedAggregatePositions(networkData.nodes);
    this.normalizeNetworkDataForCytoscape(networkData);
    this.recordTwoDRenderTiming('twoDPartialPrecomputePositions', precomputeStart, {
        nodes: laidOutNodes.length,
        links: laidOutLinks.length,
        ticks: 30,
        tickBatches: partialLayout.tickBatches,
        ticksPerYield: partialLayout.ticksPerYield
    });

    // Use batch mode to disable auto-panning during updates
    const batchStart = this.getPerformanceNow();
    cy.batch(() => {
        if (this.debugMode) {
            console.log('--- TwoDComponent _partialUpdate called:  ', networkData.links);
        }

	        this.data = this.commonService.convertToGraphDataArray(networkData);
	        this.cacheNodeDataById(this.data.nodes);
	        const newElements = this.mapDataToCytoscapeElements(this.data);

        // Collect new IDs for membership checks
        const newNodeIds = new Set(newElements.nodes.map(n => n.data.id));
        const newNodeById = new Map(newElements.nodes.map(n => [n.data.id, n]));
        // @ts-ignore
        const newLinkIds = new Set(newElements.edges.map(l => l.data.id));

        // Update node visibility and restore positions
        cy.nodes().forEach(node => {
            if (!newNodeIds.has(node.id()) && node.data('isCollapsedAggregate') === true) {
                this.nodePositions.delete(node.id());
                cy.remove(node);
                return;
            }

            if (!newNodeIds.has(node.id()) && !node.hasClass('parent')) {
                // Hide node but keep its cached position
                node.addClass('hidden');
            } else {
                // Ensure node is visible
                node.removeClass('hidden');

                // Restore position from cache
                const newNode = newNodeById.get(node.id());
                if (newNode) {
                    node.data({ ...node.data(), ...newNode.data, });
                    node.position({x: newNode.data.x, y: newNode.data.y}); // Restore position
                }
            }
        });

        // Always add missing render IDs. Collapse can reduce total nodes while
        // introducing new aggregate IDs, so count-based checks are insufficient.
        newElements.nodes.forEach(n => {
            const cyNode = cy.getElementById(n.data.id);
            if (!cyNode || !cyNode.length) {
                cy.add(n);
            }
        });

        // Remove old edges
        cy.edges().forEach(edge => {
            if (!newLinkIds.has(edge.id())) {
                cy.remove(edge);
            }
        });

        const linkMap = new Map(networkData.links.map(l => [l.id, l]));


        // Add/Update new edges
        newElements.edges.forEach(e => {
            let cyEdge = cy.getElementById(e.data.id);
            if (!cyEdge || !cyEdge.length) {
                cyEdge = cy.add(e); // Add edge
            } else if (cyEdge.source().id() !== e.data.source || cyEdge.target().id() !== e.data.target) {
                // Cytoscape edge endpoints are not retargeted by mutating data.
                cy.remove(cyEdge);
                cyEdge = cy.add(e);
            } else {
                cyEdge.data({ ...cyEdge.data(), ...e.data }); // Update edge data
            }

            // Ensure label is updated based on filtered link data
            const data = linkMap.get(cyEdge.id());
            if (data == undefined) return;
            const labelVal = this.getLinkLabel(data).text;
            cyEdge.data('label', labelVal ?? "");

        });

        if (this.debugMode) {
            console.log('----DUo Edge2: ', newElements.edges.filter(edge => (edge.data.source === 'MZ745515' && edge.data.target === 'MZ712879') || (edge.data.source === 'MZ712879' && edge.data.target === 'MZ745515')));
        }

        // console.log('----newedges: ', _.cloneDeep(newElements.edges));

    });
    this.recordTwoDRenderTiming('twoDPartialBatchSync', batchStart, {
        nodes: cy.nodes().length,
        edges: cy.edges().length
    });

        this.cacheCollapsedAggregatePositions();

        if (this.isDestroyed || this.cy !== cy || !this.isCytoscapeUsable(cy)) {
            return;
        }

        // Restore positions for all visible nodes explicitly
        // this.cy.nodes(':visible').forEach(node => {
        //     const position = this.nodePositions.get(node.id());
        //     if (position) {
        //         node.position({x: position.x, y: position.y });
        //     }
        // });

        if (preserveCommittedThresholdLayout) {
            this.resizeActiveRenderer();
            this.preserveLayoutForNextThresholdUpdate = false;
        } else if (
            this.getNetworkLayout() === 'order-by-size'
            && !this.isTimelineFilteringActive()
        ) {
            this.applyOrderByClusterSizeLayout();
        } else {
            this.fit();
        }

           // Set rendered to true now that network has rendered
           this.store.setNetworkRendered(true); 
           // Now we can set network update to false after its been updated fully
           this.store.setNetworkUpdated(false); 
           this.setNetworkRendering(false);
           this.recordTwoDRenderTiming('twoDPartialUpdate', partialUpdateStart, {
            nodes: cy.nodes().length,
            edges: cy.edges().length
           });

    }

    async applyStyleFileSettings(): Promise<void> {
        this.widgets = this.commonService.session.style.widgets;
        this.ensureNodeCollapseWidgetDefaults();
        this.ensureNetworkLayoutWidgetDefault();
        this.loadSettings();
        await this._partialUpdate();

        if (this.isDestroyed) {
            return;
        }

        // Global style settings can trigger an asynchronous network refresh.
        // Rebuild grouping after the graph update so the group color table uses
        // the final parent nodes rather than the graph from before the import.
        const showGroups = this.widgets['polygons-show'] === true;
        this.polygonsToggle(showGroups, false);
        if (!showGroups) {
            return;
        }

        await this.centerPolygons(this.widgets['polygons-foci'], false, false);
        const showGroupColors = this.widgets['polygons-color-show'] === true;
        this.polygonColorsToggle(showGroupColors, false);
        if (showGroupColors) {
            this.onPolygonColorTableChange(this.widgets['polygon-color-table-visible']);
            this.updatePolygonColors();
            this.updateGroupNodeColors();
        }
    }

    ngOnDestroy(): void {

        console.log("calling destroy");
        this.isDestroyed = true;
        this.container.off('resize', this.handleContainerResize);
        this.container.off('hide', this.handleContainerHide);
        this.container.off('show', this.handleContainerShow);
        this.cancelRendererViewStatePersistence();
        if (this.containerResizeTimer) clearTimeout(this.containerResizeTimer);
        this.containerResizeTimer = null;
        if (this.containerShowTimer) clearTimeout(this.containerShowTimer);
        this.containerShowTimer = null;
        if (this.rerenderTimeout) clearTimeout(this.rerenderTimeout);
        this.rerenderTimeout = null;
        if (this.sigmaRenderTimer !== null) clearTimeout(this.sigmaRenderTimer);
        this.sigmaRenderTimer = null;
        this.sigmaMemberLayouts.clear();
        if (this.thresholdSensitivityFrame !== null) cancelAnimationFrame(this.thresholdSensitivityFrame);
        this.thresholdSensitivityFrame = null;
        this.pendingPartialUpdate = false;
        this.destroy$.next();
        this.destroy$.complete();
        this.setNetworkRendering(false);

        this.styleFileSub?.unsubscribe();

        this.settingsLoadedSubscription?.unsubscribe();

        $(document).off('node-visibility.twoD');
        $(document).off('node-selected.twoD');

        this.sigmaRenderer?.destroy();
        this.sigmaRenderer = null;

        if (this.cy){
            this.cy.removeAllListeners();
            if ((window as any).cytoscapeInstance === this.cy) {
                delete (window as any).cytoscapeInstance;
            }
            this.cy.destroy();
            this.cy = null;
        }
        if (this.commonService.visuals.twoD === this) {
            (this.commonService.visuals as any).twoD = null;
        }
        $('#cy').off('contextmenu.twod');
        this.nodePositions.clear();
        this.sigmaManuallyPositionedNodeIds.clear();
        this.nodeDataById.clear();
        this.sigmaLayoutGroupByNodeId.clear();
        this.collapsedAggregatePositionAnchors = [];
        this.timelineFinalCollapsedAggregatePositionAnchors = [];
        this.rendererAccessibleFeatureItems = [];
        this.ContextSelectedNodeAttributes = [];
        this.selectedConnectionEvidence = null;
        this.selectedConnectionLink = null;
        this.graphData = { nodes: [], links: [] };
        this.cyContainer = null;
        this.sigmaContainer = null;


    }

    /**
     * renders the network
     */
    onLoadNewData() {
        if (this.isDestroyed) return;

        if (this.debugMode) {
            console.log('render new data');
        }

        console.log('onLoadNewData');
        this.widgets = this.commonService.session.style.widgets;
        this.ensureNodeCollapseWidgetDefaults();
        this.ensureNetworkLayoutWidgetDefault();
        this.IsDataAvailable = (this.commonService.session.data.nodes.length > 0);

        if (!this.IsDataAvailable) {
            return;
        }

        if (this.sigmaActive
            && this.sigmaViewSettingsGeneration !== this.commonService.getDataLoadGeneration()) {
            this.loadSettings();
        }

        if (this.suppressUnsafeCanvasFallbackIfNeeded()) {
            return;
        }

        if (this.isDestroyed) {
            return;
        }

        const activeContainer = this.sigmaActive ? this.sigmaContainer : this.cyContainer;
        if (!activeContainer?.nativeElement) {
            setTimeout(() => this.onLoadNewData(), 0);
            return;
        }

        if (!this.isCytoscapeContainerReady()) {
            if (this.viewActive) {
                setTimeout(() => this.onLoadNewData(), 50);
            } else {
                this.rerenderOnActive = true;
            }
            return;
        }

        if (this.sigmaActive ? this.sigmaRenderer : this.cy) {
            this.debouncedRerender();
            return;
        }

        void this._rerender();
    }

    /**
     * renders the network;
     */
    onFilterDataChange() {
        if (this.debugMode) {
            console.log('render filter change');
        }

        console.log('onFilterDataChange');
        // render doesn't do anything unless this.isLoading == true; so need to ensure that before call render
        this.debouncedRerender();
    }

    /**
     * Sets twoD component variable based on the value in the appropriate widget and then calls appropriate function to update the view
     * 
     * XXXXX this function should probably be reevaluated/refacted as well because sections of code are being evaluated multiple times 
     * (ie. onPolygonLabelVariableChange, onPolygonLabelVariableChange, onPolygonLabelOrientationChange all call redrawPolygonLabels) XXXXX
     */
    loadSettings() {
        this.sigmaSettingsReady = false;
        try {
            this.applyViewSettings();
            this.sigmaViewSettingsGeneration = this.commonService.getDataLoadGeneration();
        } finally {
            this.scheduleSigmaRenderAfterSettings();
        }
    }

    private applyViewSettings(): void {
        this.ensureNodeCollapseWidgetDefaults();
        this.ensureNetworkLayoutWidgetDefault();

        //Polygons|Label Size
        this.SelectedPolygonLabelSizeVariable = this.widgets['polygons-label-size'];
        this.onPolygonLabelSizeChange(this.SelectedPolygonLabelSizeVariable);

        //Polygon Orientation
        let widgetPolygonOrientation = this.widgets['polygon-label-orientation']
        this.SelectedPolygonLabelOrientationVariable = widgetPolygonOrientation == 'top' ? 'Top' : widgetPolygonOrientation == 'bottom' ? 'Bottom': widgetPolygonOrientation == 'middle'? 'Middle': widgetPolygonOrientation;
        this.onPolygonLabelOrientationChange(this.SelectedPolygonLabelOrientationVariable);

        this.polygonsToggle(this.widgets['polygons-show'], false);
        if (this.commonService.session.style.widgets['polygons-show']) {
            this.polygonColorsToggle(this.commonService.session.style.widgets['polygons-color-show'], false);
            this.onPolygonColorTableChange(this.commonService.session.style.widgets['polygon-color-table-visible']);
            this.updatePolygonColors();
            this.updateGroupNodeColors();
        }

        //Nodes|Label
        this.SelectedNodeLabelVariable = this.widgets['node-label-variable'];
        console.log('----TWOD SelectedNodeLabelVariable: ', this.SelectedNodeLabelVariable);
        this.onNodeLabelVaribleChange(this.SelectedNodeLabelVariable);

        //Node|Orientation
        this.SelectedNodeLabelOrientationVariable = this.widgets['node-label-orientation'];
        this.onNodeLabelOrientationChange(this.SelectedNodeLabelOrientationVariable);

        //Node|Label Size
        this.SelectedNodeLabelSizeVariable = this.widgets['node-label-size'];
        this.setNodeLabelSize(this.SelectedNodeLabelSizeVariable);

        if (!Array.isArray(this.widgets['node-tooltip-variable'])) {
            this.widgets['node-tooltip-variable'] = [this.widgets['node-tooltip-variable']];
        }
        this.SelectedNodeTooltipVariable = this.widgets['node-tooltip-variable'];
        this.onNodeTooltipVariableChange(this.SelectedNodeTooltipVariable);

        //Nodes|Shape
        this.widgets['node-symbol'] = this.mapPreviousShapeNameToCurrent(this.widgets['node-symbol']);
        this.updateNodeShapes();

        //Nodes|Size By
        this.SelectedNodeRadiusVariable = this.widgets['node-radius-variable'];
        this.onNodeRadiusVariableChange(this.SelectedNodeRadiusVariable);

        //Nodes|Size
        if (Number(this.widgets['node-radius']) > 100 || Number(this.widgets['node-radius']) < 0) {
            this.widgets['node-radius'] = 20;
        }
        this.SelectedNodeRadiusSizeVariable = Number(this.widgets['node-radius']);
        this.onNodeRadiusChange(this.SelectedNodeRadiusSizeVariable);

        this.nodeBorderWidth = this.widgets['node-border-width']
        this.syncNodeCollapseControlsFromWidgets();

        //Links|Tooltip
        this.SelectedLinkTooltipVariable = this.widgets['link-tooltip-variable'];
        this.onLinkTooltipVariableChange(this.SelectedLinkTooltipVariable);

        //Links|Label
        this.SelectedLinkLabelVariable = this.widgets['link-label-variable'];
        this.onLinkLabelVariableChange(this.SelectedLinkLabelVariable);

        //Links|Decimal Length
        this.SelectedLinkDecimalVariable = this.widgets['link-label-decimal-length'];
        this.onLinkDecimalVariableChange(this.SelectedLinkDecimalVariable);

        //Links|Transparency
        this.SelectedLinkTransparencyVariable = this.widgets['link-opacity'];
        // Restoring settings must not turn the global transparency slider into
        // an override unless that override was actually persisted. Otherwise
        // category-specific link alpha values are lost on every view load.
        this.onLinkOpacityChange(this.SelectedLinkTransparencyVariable, false);

        //Links|Width By
        this.SelectedLinkWidthByVariable = this.widgets['link-width-variable'];
        this.onLinkWidthVariableChange(this.SelectedLinkWidthByVariable);

        //Links|Reciprical
        this.SelectedLinkReciprocalTypeVariable = this.widgets['link-width-reciprocal'] ? "Reciprocal" : "Non-Reciprocal"
        this.onLinkWidthReciprocalNonReciprocalChange(this.SelectedLinkReciprocalTypeVariable);

        //Links|Width
        this.SelectedLinkWidthVariable = this.widgets['link-width'];
        this.onLinkWidthChange(this.SelectedLinkWidthVariable);

        //Links|Width Max
        this.SelectedLinkWidthMax = this.widgets['link-width-max'];
        this.onLinkWidthMaxChange(this.SelectedLinkWidthMax);

        //Links|Width Min
        this.SelectedLinkWidthMin = this.widgets['link-width-min'];
        this.onLinkWidthMinChange(this.SelectedLinkWidthMin);

        //Links|Length
        if (this.widgets['link-length'] < 1) {
            this.widgets['link-length'] = 50;
        }
        this.SelectedLinkLengthVariable = this.widgets['link-length'];
        this.onLinkLengthChange(this.SelectedLinkLengthVariable);

       //Links|Arrows
        this.SelectedLinkArrowTypeVariable = this.widgets['link-directed'] ? "Show" : "Hide";
        this.onLinkDirectedUndirectedChange(this.SelectedLinkArrowTypeVariable);

        //Links|Bidirectional
        this.SelectedLinkBidirectionalTypeVariable = this.widgets['link-bidirectional'] ? "Show" : "Hide";
        this.onLinkBidirectionalChange(this.SelectedLinkBidirectionalTypeVariable);


        //Network|Neighbors
        this.SelectedNetworkNeighborTypeVariable = this.widgets['node-highlight'] ? "Highlighted" : "Normal";
        this.onDontHighlightNeighborsHighlightNeighborsChange(this.SelectedNetworkNeighborTypeVariable);

        //Network|Gridlines
        this.SelectedNetworkGridLineTypeVariable = this.widgets['network-gridlines-show'] ? "Show" : "Hide";
        this.onNetworkGridlinesShowHideChange(this.SelectedNetworkGridLineTypeVariable);

        // Network|Layout
        this.SelectedNetworkLayoutVariable = this.getNetworkLayout();

        //Network|Link Strength
        this.SelecetedNetworkLinkStrengthVariable = this.widgets['network-link-strength'];
        this.onNetworkFrictionChange(this.SelecetedNetworkLinkStrengthVariable);

        // Ensure proper orientation is set
        let polygonOrientations = ['Top', 'Bottom', 'Center', 'Left', 'Right']
        if ( !polygonOrientations.includes(this.widgets['polygon-label-orientation'])) {
            this.widgets['polygon-label-orientation'] = 'Top';
        }

        //Network|Polygon Orientation
        this.SelectedPolygonLabelOrientationVariable = this.widgets['polygon-label-orientation'];
        this.onPolygonLabelOrientationChange(this.SelectedPolygonLabelOrientationVariable);
    }

    private isGroupNode(node: cytoscape.NodeSingular): boolean {
        return node.hasClass('parent') || node.data('isParent') === true || node.children().length > 0;
    }

    private resetGroupNodeShapeData(node: cytoscape.NodeSingular): void {
        node.data('shape', 'rectangle');
        node.removeData('shapeKey');
        node.removeData('iconBackgroundImage');
        node.removeData('customIconKey');
        node.removeData('mixedColorImageCoversShape');
    }

    /**
     * Updates the sizes of all nodes based on the current widget settings.
     */
    updateLinkColor() {
        console.log('----TWOD updateLinkColor called');
        if (this.sigmaActive) {
            this.refreshSigmaForStyleChange();
            return;
        }
        if (!this.cy) return;
        this.widgets = this.commonService.session.style.widgets;

        // Origin coloring in 2D adds or removes duplicate dashed edges for
        // mixed-origin links, so a recolor-only update is unsafe whenever the
        // rendered topology no longer matches the active mode.
        if (this.shouldRenderSplitOriginLinks() !== this.renderedHasSplitOriginLinks()) {
            void this._rerender();
            return;
        }

        this.cy.edges().forEach(link => {
            const { color, opacity } = this.getLinkColor(link.data());
            link.data('lineColor', color);
            link.data('lineOpacity', opacity); // Ensure transparency is explicitly set
          });
        this.cy.style().update();
    }

    /**
     * Updates the sizes of all nodes based on the current widget settings.
     */
	    updateNodeSizes() {
	        if (!this.cy) return;
	        this.cy.nodes().forEach(node => {
            if (this.isGroupNode(node)) return;
	            const fullNode = this.getFullNodeDataForCyNode(node);
	            const newSize = Number(this.getNodeSize(fullNode));
	            node.data('nodeSize', newSize);
	            const shapeKey = node.data('shapeKey') || this.getNodeShape(fullNode);
	            this.setMixedColorNodeImageData(
                    node,
                    fullNode,
                    shapeKey,
                    node.data('nodeColor'),
                    Number(node.data('bgOpacity')),
                    this.mapNodeSize(newSize)
                );
	        });
        this.cy.style().update(); // Refresh Cytoscape styles to apply changes
    }

     /**
     * Updates the border widths of all nodes based on the current widget settings.
     */
	     updateNodeBorders() {
	        if (!this.cy) return;
	        this.cy.nodes().forEach(node => {
            if (this.isGroupNode(node)) return;
	            const fullNode = this.getFullNodeDataForCyNode(node);
	            const newBorderWidth = this.getNodeBorderWidth(fullNode);
	            node.data('borderWidth', newBorderWidth);
            const shapeKey = node.data('shapeKey') || this.getNodeShape(fullNode);
            this.setMixedColorNodeImageData(node, fullNode, shapeKey, node.data('nodeColor'), Number(node.data('bgOpacity')), this.mapNodeSize(Number(node.data('nodeSize'))));
	        });
        this.cy.style().update(); // Refresh Cytoscape styles to apply changes
    }

    /**
     * Updates the labels of all nodes based on the current widget settings.
     */
    updateNodeLabels() {
        console.log('----TWOD updateNodeLabels called');
        if (!this.cy) return;
	        this.cy.nodes().forEach(node => {
	            if (this.isGroupNode(node)) return;
	                const newLabel = this.getNodeLabel(this.getFullNodeDataForCyNode(node));
	                node.data('label', newLabel);
        });

        console.log('--- TwoDComponent updateNodeLabels ended ');

        this.cy.style().update(); // Refresh Cytoscape styles to apply changes
    }


    /**
     * Updates the labels of all nodes based on the current widget settings.
     */
    updateLinkWidths() {
        this.cy.edges().forEach(edge => {
            const newWidth = this.getLinkWidth(edge.data());
            edge.data('width', newWidth);
        });
        this.cy.style().update();
    }


    /**
     * Updates the font sizes of all node labels based on the current widget settings.
     */
    updateNodeLabelSizes() {
	        if (!this.cy) return;
	        this.cy.nodes().forEach(node => {
            if (this.isGroupNode(node)) return;
	            const newFontSize = this.getNodeFontSize(this.getFullNodeDataForCyNode(node));
	            node.data('fontSize', newFontSize);
	        });
        this.cy.style().update(); // Refresh Cytoscape styles to apply changes
    }

    /**
     * Updates the font sizes of all edge labels based on the current widget settings.
     */
    updateLinkLabelSizes() {
        if (!this.cy) return;
        this.cy.edges().forEach(edge => {
            const newFontSize = this.getLinkFontSize(edge.data());
            edge.data('fontSize', newFontSize);
        });
        this.cy.style().update(); // Refresh Cytoscape styles to apply changes
    }

	    updateNodeShapes() {
	        if (this.sigmaActive) {
	            this.refreshSigmaForStyleChange();
	            return;
	        }
	        if (!this.cy) return;
	        this.cy.nodes().forEach(node => {
            if (this.isGroupNode(node)) {
                this.resetGroupNodeShapeData(node);
                return;
            }
	            const fullNode = this.getFullNodeDataForCyNode(node);
            if (fullNode?.isCollapsedAggregate) {
                node.data('shapeKey', 'ellipse');
                node.data('shape', 'ellipse');
                node.removeData('iconBackgroundImage');
                node.removeData('customIconKey');
                return;
            }
	            const shapeKey = this.getNodeShape(fullNode);
            node.data('shapeKey', shapeKey);
            node.data('shape', resolveCustomNodeIconCytoscapeShape(shapeKey));
            const [nodeColor, nodeOpacity] = this.getNodeColor(fullNode);
            this.setMixedColorNodeImageData(node, fullNode, shapeKey, nodeColor, nodeOpacity);

	            if (isCustomNodeIconShape(shapeKey)) {
                const customShapeData = getCustomNodeShapeData(shapeKey, nodeColor);
                node.data('iconBackgroundImage', customShapeData.iconBackgroundImage);
                node.data('customIconKey', customShapeData.customIconKey);
            } else {
                node.removeData('iconBackgroundImage');
                node.removeData('customIconKey');
            }
        });
        this.cy.style().update(); // Refresh Cytoscape styles to apply changes
    }



    /**
     * Handles changes to the node label widget.
     * @param e New label value from the widget.
     */
    onNodeLabelChange(e: string) {
        this.widgets['node-label'] = e;
        this.updateNodeLabels(); // Update labels without rerendering the entire network
    }

    /**
     * Handles changes to the node color widget.
     * @param e New color value from the widget.
     */
    onNodeColorChange(e: string) {
        console.log('node color changeddd');
        this.widgets['node-color'] = e;
        this.updateNodeColors(); // Update node colors without rerendering the entire network
    }

    /**
     * Retrieves the border width for a node based on current widget settings.
     * @param node The node data object.
     * @returns The border width.
     */
    getNodeBorderWidth(node: any): number {
        const borderWidth = Number(this.widgets['node-border-width']);
        const normalBorderWidth = Number.isFinite(borderWidth) ? Math.max(0, borderWidth) : 2;
        return node?.isCollapsedAggregate === true
            ? getCollapsedAggregateBorderWidth(normalBorderWidth)
            : normalBorderWidth;
    }


    /**
     * Retrieves the font size for a node label based on current widget settings.
     * @param node The node data object.
     * @returns The font size in pixels.
     */
    getNodeFontSize(node: any): number {
        return this.widgets['node-label-size'] || 12; // Default to 12px if not set
    }

    /**
     * Retrieves the font size for a edge label based on current widget settings.
     * @param link The edge data object.
     * @returns The font size in pixels.
     */
    getLinkFontSize(link: any): number {
        return this.widgets['link-label-size'] || 12; // Default to 12px if not set
    }


@ViewChild('tooltipElement', { static: false }) tooltipElement: ElementRef<HTMLElement>;
}

export namespace TwoDComponent {
    export const componentTypeName = '2D Network';
}

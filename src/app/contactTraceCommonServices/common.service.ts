import { Injectable, OnInit, Output, EventEmitter, Injector, Directive } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import * as d3 from 'd3';
import * as patristic from 'patristic';
import * as Papa from 'papaparse';
import * as _ from 'lodash';
import moment from 'moment';
import { WorkerModule } from '../workers/workModule';
import { LocalStorageService } from '@shared/utils/local-storage.service';
import AuspiceHandler from '@app/helperClasses/auspiceHandler';
import { AppComponentBase } from '@shared/common/app-component-base';
import { DashboardRestoreState, HomePageTabItem, StashObjects, StashObject } from '../helperClasses/interfaces';
import { MicrobeTraceNextVisuals } from '../microbe-trace-next-plugin-visuals';
import { HttpClient } from '@angular/common/http';
import { GraphData } from '@app/visualizationComponents/TwoDComponent/data';
import { CommonStoreService } from './common-store.services';
import { LayoutConfig } from 'golden-layout';
import { REFERENCE, HBX2, WATERMARK } from '@app/constants/longStrings.constants';
import {
    ColorMappingService,
    getMixedNodeColorSegments,
    NodeFillStyle,
    normalizeNodeStyleCategoryValue
} from './color-mapping.service';
import {
    buildContinuousGradientCss,
    ColorScaleMode,
    ContinuousColorStop,
    createDefaultVariableColorScaleConfig,
    createVariableColorScaleState,
    inspectContinuousValues,
    normalizeVariableColorScaleConfig,
    normalizeVariableColorScaleState,
    parseContinuousNumber,
    ResolvedVariableColorScale,
    VariableColorScaleConfig,
    VariableColorScaleState,
    VariableColorTarget
} from './variable-color-scale';
import { WorkerComputeService } from './worker-compute.service';
import {
    buildStoredDistanceEdgeCache,
    buildThresholdSweepSummary,
    buildVisibleClusterSummary,
    isThresholdControlledGeneticLink,
    type ThresholdAnalysisPairEdge,
    type StoredDistanceEdgeCache,
    type ThresholdSweepSummary
} from './threshold-analysis';
import {
    buildTemporalComparison,
    type TemporalComparisonBaselineMode,
    type TemporalComparisonResult
} from './temporal-comparison';
import * as tn93 from 'tn93';
import { normalizeThreeDViewState } from '@app/visualizationComponents/ThreeDComponent/three-d-network.model';
import { normalizeHIVTraceNetwork } from './hivtrace-import';
import type { ClusterGeneticEdge } from '../visualizationComponents/TwoDComponent/cluster-merge-layout';
import {
    buildUncertaintyMissingnessLayer,
    createEmptyUncertaintyMissingnessLayer,
    describeEvidenceValueState,
    getEvidenceFieldState,
    UNCERTAINTY_LAYER_VERSION,
    type EvidenceFieldState,
    type EvidenceScope
} from './uncertainty-missingness.model';
import { createDefaultClusterPrioritySessionState } from './cluster-prioritization.model';
import {
    type DistanceThresholdPolicy,
    normalizeDistanceThreshold,
    resolveDistanceThresholdPolicy
} from './distance-threshold-policy';
import { tn93DispositionLabel } from '../workers/tn93-pairwise-policy';
import { ConnectionEvidenceService } from './connection-evidence.service';
import { DEFAULT_CONNECTION_EVIDENCE_CONFIG } from './connection-evidence.model';

interface SequencePairwiseLinkGuardrails {
    warningThreshold: number;
    hardLimit: number;
}

export interface AppliedVariableColorAssignments {
    mode: 'categorical' | 'continuous';
    assignments: Record<string, string>;
    stops?: ContinuousColorStop[];
}

interface SequencePairwiseLinkGuardrailResult {
    warningThreshold: number;
    hardLimit: number;
    pairCount: number;
    sequenceCount: number;
    warningHit: boolean;
    hardLimitHit: boolean;
    metric: string;
    message: string;
}

const DEFAULT_SEQUENCE_PAIRWISE_LINK_WARNING_THRESHOLD = 1000000;
const DEFAULT_SEQUENCE_PAIRWISE_LINK_HARD_LIMIT = 2000000;

export const DISTANCE_CONTROLS_UNAVAILABLE_MESSAGE = 'Unavailable because this network has no molecular-distance data.';

export type NetworkSubsetFilterOperator =
    'contains'
    | 'equals'
    | 'notEquals'
    | 'startsWith'
    | 'endsWith'
    | 'in'
    | 'lt'
    | 'lte'
    | 'gt'
    | 'gte';

export interface NetworkSubsetFilterRule {
    enabled?: boolean;
    field?: string;
    operator?: NetworkSubsetFilterOperator | string;
    value?: any;
}

export interface NetworkSubsetFilterState {
    node?: NetworkSubsetFilterRule;
    link?: NetworkSubsetFilterRule;
}

interface ResolvedNetworkSubsetFilter {
    active: boolean;
    nodeRuleActive: boolean;
    linkRuleActive: boolean;
    visibleNodeIds: Set<string>;
    visibleLinkKeys: Set<string>;
}

const NETWORK_SUBSET_DERIVED_NODE_FIELDS = new Set([
    'selected',
    'cluster',
    'visible',
    'degree',
    'hasdistance',
    'x',
    'y',
    'vx',
    'vy',
    'foci'
]);

const NETWORK_SUBSET_DERIVED_LINK_FIELDS = new Set([
    'visible',
    'cluster',
    'nn'
]);
@Directive()
@Injectable({
    providedIn: 'root',
})
export class CommonService extends AppComponentBase implements OnInit {

    @Output() LoadViewEvent = new EventEmitter();

    decoder: any = new TextDecoder('utf-8');
    r01: any = Math.random;

    thresholdHistogram: any;

    computer: WorkerModule;

    activeTab: string = 'Files';
    pendingDashboardRestore: DashboardRestoreState | null = null;

    private readonly restorableDashboardViews = new Set<string>([
        '2D Network',
        '3D Network',
        'Transmission Chain Explorer',
        'Allelic Tree',
        'Map',
        'Table',
        'Network Statistics',
        'Cluster Priorities',
        'Epi Curve',
        'Phylogenetic Tree',
        'Alignment View',
        'Crosstab',
        'Aggregate',
        'Gantt Chart',
        'Heatmap',
        'Bubble',
        'Sankey',
        'Waterfall'
    ]);

    private readonly missingTimelineDateTokens = new Set([
        '',
        '0',
        '0.0',
        'na',
        'n/a',
        'nan',
        'none',
        'null',
        'undefined',
        'unknown',
        'not available',
        'invalid date'
    ]);

    private readonly legacyViewNameMap: { [key: string]: string } = {
        '2d_network': '2D Network',
        '2dnetwork': '2D Network',
        '3d_network': '3D Network',
        '3dnetwork': '3D Network',
        'network': '2D Network',
        'geo_map': 'Map',
        'geomap': 'Map',
        'map': 'Map',
        'table': 'Table',
        'network_statistics': 'Network Statistics',
        'networkstatistics': 'Network Statistics',
        'statistics': 'Network Statistics',
        'cluster_priorities': 'Cluster Priorities',
        'clusterpriorities': 'Cluster Priorities',
        'cluster_priority': 'Cluster Priorities',
        'timeline': 'Epi Curve',
        'epi_curve': 'Epi Curve',
        'epicurve': 'Epi Curve',
        'phylogenetic_tree': 'Phylogenetic Tree',
        'phylogenetictree': 'Phylogenetic Tree',
        'tree': 'Phylogenetic Tree',
        'sequences': 'Alignment View',
        'sequence': 'Alignment View',
        'alignment': 'Alignment View',
        'alignment_view': 'Alignment View',
        'crosstab': 'Crosstab',
        'cross_tab': 'Crosstab',
        'aggregate': 'Aggregate',
        'gantt': 'Gantt Chart',
        'gantt_chart': 'Gantt Chart',
        'heatmap': 'Heatmap',
        'bubble': 'Bubble',
        'sankey': 'Sankey',
        'waterfall': 'Waterfall',
        'files': 'Files'
    };

    private readonly nonStyleableNodeFields = new Set<string>([
        'seq',
        'sequence',
        '_seq',
        '_seqint',
        '_cigar',
        'data'
    ]);

    private readonly lowPriorityStyleableNodeFields = new Set<string>([
        'index',
        '_id',
        'id',
        'selected',
        'cluster',
        'visible',
        'degree',
        'origin',
        'hasdistance',
        'x',
        'y',
        'vx',
        'vy',
        'foci'
    ]);

    thirtyColorPalette: string[] = [
        "#3998f5", "#f22020", "#b732cc", "#f47a22", "#0ec434", "#96341c", 
        "#8ad8e8", "#f07cab", "#235b54", "#ffcba5", "#772b9d", "#29bdab", 
        "#ffc413", "#d30b94", "#201923", "#7dfc00", "#3750db", "#946aa2",
        "#edeff3", "#fcff5d", "#632819", "#228c68",  "#277da7", "#37294f",
        "#991919", "#e68f66", "#c3a5b4", "#2f2aa0", "#c56133", "#5d4c86"]
    polygonPalette: string[] = ['#353cac', '#fdbe3d', '#41ba97', '#9e0f1e', '#303030', '#62a5e4', '#a13eda', '#f4e41c', '#75d054', '#f22020'] ;

    // Set this to true to enable the debug mode/console logs to appear
    public debugMode: boolean = false;

    // Using lodash's debounce, for example
    public _debouncedUpdateNetworkVisuals = _.debounce(() => {
        const threshold = Number(this.session.style.widgets["link-threshold"]);
        this.ensurePatristicEdgesForThreshold(threshold)
            .catch(error => {
                console.error('Patristic threshold re-query failed:', error);
            })
            .finally(() => {
                this.updateNetworkVisuals();
            });
    }, 300);

    GlobalSettingsModel: any = {
        SelectedColorNodesByVariable: 'None',
        SelectedNodeMixedColorsEnabledVariable: false,
        SelectedColorLinksByVariable: 'origin',
        SelectedNodeSymbolVariable: 'None',
        SelectedNodeColorVariable: 'None',
        SelectedNodeMixedColorsEnabled: false,
        SelectedLinkColorVariable: '#a6cee3',
        SelectedPruneWithTypesVariable: 'None',
        SelectedStatisticsTypesVariable: 'Hide',
        SelectedClusterMinimumSizeVariable: 0,
        SelectedLinkSortVariable: 'Distance',
        SelectedLinkThresholdVariable: 16,
        SelectedDistanceMetricVariable: 'snps',
        SelectedLinkColorTableTypesVariable: 'Dock',
        SelectedNodeColorTableTypesVariable: 'Dock',
        SelectedNodeShapeTableTypesVariable: 'Dock',

        SelectedColorVariable: '#ff8300',
        SelectedBackgroundColorVariable: '#ffffff',
        SelectedApplyStyleVariable: '',
        SelectedRevealTypesVariable: 'Everything'
    };

    // Resolve display aliases to the calculation metrics supported by the data pipeline.
    normalizeDistanceMetric(metric: unknown): 'snps' | 'tn93' {
        return String(metric || 'snps').toLowerCase() === 'tn93' ? 'tn93' : 'snps';
    }

    getDistanceThresholdPolicy(
        linkField: string = this.session?.style?.widgets?.['link-sort-variable'] || 'distance',
        values?: Iterable<unknown>,
        defaultMetric: unknown = this.session?.style?.widgets?.['default-distance-metric'] || 'snps'
    ): DistanceThresholdPolicy {
        const observedValues = values ?? (this.session?.data?.links || []).map(link => link?.[linkField]);
        return resolveDistanceThresholdPolicy(linkField, defaultMetric, observedValues);
    }

    getDistanceThresholdInputStep(
        linkField: string = this.session?.style?.widgets?.['link-sort-variable'] || 'distance',
        values?: Iterable<unknown>,
        defaultMetric?: unknown
    ): 1 | 'any' {
        return this.getDistanceThresholdPolicy(linkField, values, defaultMetric).inputStep;
    }

    getDistanceThresholdIncrement(
        linkField: string = this.session?.style?.widgets?.['link-sort-variable'] || 'distance',
        values?: Iterable<unknown>,
        defaultMetric?: unknown
    ): number {
        return this.getDistanceThresholdPolicy(linkField, values, defaultMetric).increment;
    }

    normalizeDistanceThresholdValue(
        value: unknown,
        linkField: string = this.session?.style?.widgets?.['link-sort-variable'] || 'distance',
        values?: Iterable<unknown>,
        defaultMetric?: unknown
    ): number {
        return normalizeDistanceThreshold(
            value,
            this.getDistanceThresholdPolicy(linkField, values, defaultMetric)
        );
    }

    // Helper functions for TN93 distance display values
    private normalizeDisplayedDistanceField(linkField: string = 'distance'): string {
        return String(linkField || 'distance').toLowerCase();
    }

    private isTN93DisplayField(linkField: string = 'distance'): boolean {
        const normalizedField = this.normalizeDisplayedDistanceField(linkField);
        return normalizedField === 'distance'
            || normalizedField === 'tn93'
            || normalizedField === 'mean_genetic_distance'
            || normalizedField === 'heatmap-distance';
    }

    tn93PercentageDisplayEnabled(linkField: string = 'distance'): boolean {
        return this.isTN93DisplayField(linkField)
            && String(this.session?.style?.widgets?.['default-distance-metric'] || '').toLowerCase() === 'tn93'
            && String(this.session?.style?.widgets?.['tn93-distance-display-format'] || 'decimal').toLowerCase() === 'percentage';
    }

    toDisplayedDistanceValue(value: number, linkField: string = 'distance'): number {
        const numericValue = Number(value);

        if (!Number.isFinite(numericValue)) {
            return numericValue;
        }

        return this.tn93PercentageDisplayEnabled(linkField)
            ? numericValue * 100
            : numericValue;
    }

    fromDisplayedDistanceValue(value: number, linkField: string = 'distance'): number {
        const numericValue = Number(value);

        if (!Number.isFinite(numericValue)) {
            return numericValue;
        }

        return this.tn93PercentageDisplayEnabled(linkField)
            ? numericValue / 100
            : numericValue;
    }

    formatDisplayedDistanceValue(
        value: number | null | undefined,
        linkField: string = 'distance',
        options: {
            decimals?: number;
            trimTrailingZeros?: boolean;
            includeSuffix?: boolean;
        } = {}
    ): string {
        if (value === null || value === undefined) {
            return 'N/A';
        }

        const numericValue = Number(value);

        if (!Number.isFinite(numericValue)) {
            return 'N/A';
        }

        const displayedValue = this.toDisplayedDistanceValue(numericValue, linkField);
        const usePercentageDisplay = this.tn93PercentageDisplayEnabled(linkField);
        const includeSuffix = options.includeSuffix !== false;
        const isWholeDisplayedValue = Math.abs(displayedValue - Math.round(displayedValue)) < 1e-9;
        const thresholdPolicy = this.getDistanceThresholdPolicy(linkField);
        const smallValueDecimals = displayedValue !== 0 && Math.abs(displayedValue) < 0.01
            ? Math.min(12, Math.max(3, 2 - Math.floor(Math.log10(Math.abs(displayedValue)))))
            : 3;
        const decimals = options.decimals !== undefined && Number.isFinite(Number(options.decimals))
            ? Math.max(0, Math.floor(Number(options.decimals)))
            : thresholdPolicy.kind === 'integer' && isWholeDisplayedValue
                ? 0
                : smallValueDecimals;

        if (decimals === 0) {
            const formattedValue = Math.round(displayedValue).toLocaleString();
            return usePercentageDisplay && includeSuffix
                ? `${formattedValue}%`
                : formattedValue;
        }

        let formattedValue = displayedValue.toFixed(decimals);
        if (options.trimTrailingZeros !== false) {
            formattedValue = formattedValue.replace(/\.?0+$/, '');
        }

        return usePercentageDisplay && includeSuffix
            ? `${formattedValue}%`
            : formattedValue;
    }

    // check for not interfering with networks outside of inital demo
    demoNetworkRendered: boolean = false;

    /**
     * Returns an object that will eventually be filled with data. It is accessed throught commonService.session.data
     * It will store a list of nodes, links, and clusters as well as fields that can be used for each
     */
    dataSkeleton = () => {
        return {
            nodes: [],
            links: [],
            unoNodes: [],
            unoLinks: [],
            clusters: [],
            nodeFields: [
                'index',
                '_id',
                'selected',
                'cluster',
                'visible',
                'degree',
                'origin'
            ],
            nodeExclusions: [],
            linkFields: [
                'index',
                'source',
                'target',
                'distance',
                'visible',
                'cluster',
                'origin',
                'nn',
                'directed'
            ],
            clusterFields: [
                'id',
                'nodes',
                'links',
                'sum_distances',
                'links_per_node',
                'mean_genetic_distance',
                'visible'
            ],
            nodeFilter: {},
            linkFilter: {},
            clusterFilter: {},
            nodeFilteredValues: [],
            linkFilteredValues: [],
            clusterFilteredValues: [],
            nodeTableColumns: [],
            linkTableColumns: [],
            clusterTableColumns: [],
            uncertainty: createEmptyUncertaintyMissingnessLayer(),
            geoJSON: null,
            geoJSONLayerName: '',
            floorplanImage: null,
            floorplanImageLayerName: '',
            floorplanImageBounds: null,
            floorplanImageWidth: null,
            floorplanImageHeight: null,
            floorplanBackgroundBaseLayerState: null as any,
            floorplanBoundaryField: 'None',
            floorplanBoundaries: [],
            tree: {},
            newickString: '',
            phylogeneticBootstrap: null,
            newickSource: '',
            auspiceMapData: {
                countries: {
                    type: 'FeatureCollection',
                    features: []
                },
                states: {
                    type: 'FeatureCollection',
                    features: []
                }
            },
            reference: REFERENCE
        };

    };

    watermark: any = WATERMARK;
    HXB2: any = HBX2
    /**
     * @returns an object that stores the common widgets/settings used throughout MicrobeTrace
     */
    defaultWidgets = () => {
        return {
            '3DNet-link-tooltip-variable': 'None',
            '3DNet-link-transparency': 0,
            '3DNet-link-width': 1.6,
            '3DNet-node-tooltip-variable': '_id',
            '3DNet-node-radius': 4,
            '3DNet-node-radius-variable': 'None',
            'align-sw': false,
            'align-none': true,
            'alignView-charSetting': 'hide',
            'alignView-colorSchemeName': 'n',
            'alignView-customColorScheme': {
                'A': '#ccff00',
                'C': '#ffff00',
                'G': '#ff9900',
                'T': '#ff6600',
                'ambig': '#ffffff',
            },
            'alignView-labelField': '_id',
            'alignView-rulerMinorInterval': 50,
            'alignView-selectedSize': 's',
            'alignView-showMiniMap': true,
            'alignView-sortField': 'index',
            'alignView-spanWidth': 10,
            'alignView-spanHeight': 16,
            'alignView-topDisplay': 'barplot',
            'allelic-tree-layout': 'rectangular',
            'ambiguity-resolution-strategy': 'AVERAGE',
            'ambiguity-threshold': 0.015,
            'tn93-minimum-overlap': 100,
            'background-color': '#ffffff',
            'background-color-contrast': '#000000',
            'bubble-x': 'cluster',
            'bubble-y': 'None',
            'bubble-charge': 0.05,
            'bubble-size': 20,
            'bubble-collapsed': false,
            'choropleth-aggregate-as': 'states',
            'choropleth-aggregate-on': 'None',
            'choropleth-basemap-show': false,
            'choropleth-color-high': '#800026',
            'choropleth-color-low': '#ffffcc',
            'choropleth-color-medium': '#fd8d3c',
            'choropleth-satellite-show': false,
            'choropleth-transparency': 0.3,
            'cluster-minimum-size': 1,
            'default-view': '2D Network', // 'Phylogenetic Tree' 'Alignment View'
            'default-distance-metric': 'snps',
            'filtering-epsilon': -8,
            'flow-showNodes': 'selected',
            'gantt-date-list': '',
            'globe-countries-show': false,
            'globe-field-lat': 'None',
            'globe-field-lon': 'None',
            'globe-field-tract': 'None',
            'globe-field-zipcode': 'None',
            'globe-field-county': 'None',
            'globe-field-state': 'None',
            'globe-field-country': 'None',
            'globe-link-show': true,
            'globe-link-transparency': 0,
            'globe-node-jitter': -2,
            'globe-node-show': true,
            'globe-node-transparency': 0,
            'globe-stars-show': true,
            'heatmap-invertX': false,
            'heatmap-invertY': false,
            'heatmap-color-high': '#a50026',
            'heatmap-color-medium': '#ffffbf',
            'heatmap-color-low': '#313695',
            'heatmap-color-missing': '#d9d9d9',
            'heatmap-color-scales': {},
            'heatmap-axislabels-show': false,
            'heatmap-axislabels-size': 12,
            'heatmap-x-variable': '_id',
            'heatmap-y-variable': '_id',
            'heatmap-data-layout': 'distance',
            'heatmap-value-source': 'distance',
            'heatmap-value-variable': 'Distance',
            'heatmap-column-variables': [],
            'heatmap-sort-by': 'None',
            'heatmap-summary-statistic': 'None',
            'histogram-axis-x': true,
            'histogram-scale-log': false,
            'histogram-variable': 'links-distance',
            'infer-directionality-false': true,
            'link-color': '#a6cee3',
            'link-color-table-counts': true,
            'link-color-table-frequencies': false,
            'link-color-variable': 'origin',
            'link-directed': false,
            'link-bidirectional': false,
            'link-label-variable': 'None',
            'link-label-decimal-length' : 3,
            'link-label-size': 16,
            'link-length': 50,
            'link-opacity': 1,
            'link-opacity-override-enabled': false,
            'link-show-nn': false,
            'link-sort-variable': 'distance',
            'link-threshold': 16,
            'tn93-distance-display-format': 'decimal',
            'link-tooltip-variable': ['None'],
            'link-width': 3,
            "link-width-max":27,
            "link-width-min":3,
            'link-width-variable': 'None',
            'link-width-reciprocal': false,
            'link-origin-array-order': [],
            'map-basemap-show': true,
            'map-auto-expand-selected': true,
            'map-collapsing-on': true,
            'map-counties-show': false,
            'map-countries-show': true,
            'map-field-lat': 'None',
            'map-field-lon': 'None',
            'map-field-tract': 'None',
            'map-field-zipcode': 'None',
            'map-field-county': 'None',
            'map-field-state': 'None',
            'map-field-country': 'None',
            'map-user-geojson-show': false,
            'map-user-geojson-color': '#3388ff',
            'map-user-geojson-transparency': 0.25,
            'map-user-geojson-label-field': 'None',
            'map-floorplan-image-show': false,
            'map-floorplan-boundaries-show': true,
            'map-link-show': true,
            'map-link-tooltip-variable': 'None',
            'map-link-transparency': 0,
            'map-node-jitter': -2,
            'map-node-show': true,
            'map-node-size': 24,
            'map-node-tooltip-variable': '_id',
            'map-node-transparency': 0,
            'map-satellite-show': false,
            'map-states-show': true,
            "mst-computed": false,
            'network-friction': 0.4,
            'network-gravity': 0.05,
            'network-link-strength': 0.124,
            'network-node-collapse-enabled': false,
            'network-node-collapse-threshold': 0,
            'network-layout': 'force-directed',
            'network-edge-detail-mode': 'overview',
            'node-charge': 200,
            'node-border-width' : 2.0,
            'node-color': '#1f77b4',
            'node-mixed-colors-enabled': false,
            'node-color-table-counts': true,
            'node-color-table-frequencies': false,
            'node-color-variable': 'None',
            'node-highlight': false,
            'node-label-size': 16,
            'node-label-variable': 'None',
            'node-label-orientation': 'Right',
            'node-opacity' : 0,
            'node-radius': 20,
            'node-radius-variable': 'None',
            "node-radius-min": 15,
            "node-radius-max": 85,
            'node-symbol': 'ellipse',
            'node-symbol-table-counts': true,
            'node-symbol-table-frequencies': false,
            'node-symbol-variable': 'None',
            'node-symbol-table-visible': 'Dock',
            'node-timeline-variable' : 'None',
            'node-tooltip-variable': ['_id'],
            'physics-tree-branch-type': 'Straight',
            'physics-tree-charge': 30,
            'physics-tree-friction': 0.05,
            'physics-tree-gravity': 0.05,
            'physics-tree-lateral-strength': 0.025,
            'physics-tree-layout': 'Horizontal',
            'physics-tree-node-label-variable': 'None',
            'physics-tree-tooltip': 'id',
            'physics-tree-type': 'tree',
            'polygon-color': '#bbccee',
            'polygon-color-table-name-sort': 'DESC',
            'polygon-color-table-counts-sort': 'DESC',
            'polygon-color-table-counts': true,
            'polygon-color-table-frequencies': false,
            'polygons-color-show': false,
            'polygons-foci': 'None',
            'polygons-gather-force': 0,
            'polygons-label-show' : false,
            'polygon-label-orientation' : 'top',
            'polygons-label-size' : 16,
            'polygons-show' : false,
            'polygon-color-table-visible': 'Dock',
            'reference-source-file': true,
            'reference-source-first': false,
            'reference-source-consensus': false,
            'scatterplot-xVar': 'index',
            'scatterplot-yVar': 'distance',
            'scatterplot-logScale': false,
            'scatterplot-showNodes': false,
            'search-field': '_id',
            'selected-color': '#ff8300',
            'selected-color-contrast': '#000000',
            'selected-node-stroke-color': '#ff8300',
            'selected-node-stroke-width': '4px',
            'timeline-date-field': 'None',
            'timeline-change-baseline-mode': 'previous',
            'timeline-change-custom-baseline': '',
            'timeline-change-fade-context': true,
            'timeline-change-highlight': false,
            'timeline-noncumulative': true,
            'tree-animation-on': true,
            'tree-bootstrap-custom-replicates': 100,
            'tree-bootstrap-decimal-length': 1,
            'tree-bootstrap-label-show': true,
            'tree-bootstrap-label-size': 12,
            'tree-bootstrap-support-threshold': 0,
            'tree-bootstrap-stop-when-stable': false,
            'tree-branch-distances-hide': true,
            'tree-branch-distance-size': 12,
            'tree-branch-label-show': false,
            'tree-branch-nodes-show': false,
            'tree-horizontal-stretch': 1,
            'tree-layout-vertical': false,
            'tree-layout-horizontal': true,
            'tree-layout-circular': false,
            'tree-labels-align': false,
            'tree-labels-show': false,
            'tree-leaf-label-show': false,
            'tree-leaf-label-size': 12,
            'tree-leaf-node-use-global-shapes': false,
            'tree-leaf-node-radius-variable': 'None',
            'tree-leaf-node-show': true,
            'tree-leaf-node-size': 5,
            'tree-mode-square': true,
            'tree-mode-smooth': false,
            'tree-mode-straight': false,
            'tree-round-true': false,
            'tree-ruler-show': true,
            'tree-tooltip-show': true,
            'tree-type': 'weighted',
            'tree-vertical-stretch': 1,
            'triangulate-false': true,
            'twoD-settings-visible': 'Hide'
        };
    }

    /**
     * @returns a session object. It has the data object, information on goldenLayout layout, widgets, as well as other settings
     */   
    sessionSkeleton = () => {
        return {
            analysis: {
                allelicTree: null,
                allelicTreeViewState: null
            },
            data: this.dataSkeleton(),
            files: [],
            layout: {
                content: [
                    {
                        type: 'files'
                    }
                ],
                type: 'stack'
            },
            messages: [],
            tabLoaded: false,
            meta: {
                loadTime: 0,
                readyTime: Date.now(),
                startTime: 0,
                anySequences: false,
                smartLaunchRecommendation: null as {
                    generation: number;
                    metric: string;
                    threshold: number;
                    hardLimit: number;
                } | null,
                performance: {}
            },
            network: {
                allPinned: false,
                timelinePinned : false,
                nodes: [],
                timelineNodes: [],
                initialLoad: false,
                launched : false,
                isFullyLoaded: false,
                rendered: false,
                rendering: false,
                settingsLoaded: false,
            },
            state: {
                timeStart: null as Date | number | string | null,
                timeEnd: new Date() as Date | number | string | null,
                timeTarget: null as Date | number | string | null,
                networkSubsetFilter: this.createDefaultNetworkSubsetFilterState(),
                clusterPrioritization: createDefaultClusterPrioritySessionState(),
                connectionEvidence: { ...DEFAULT_CONNECTION_EVIDENCE_CONFIG }
            },
            style: {
                linkAlphas: [1],
                linkColors: d3.schemePaired,
                linkValueNames: {},
                keyTableColumnNames: {},
                nodeAlphas: [1],
                nodeColors: this.thirtyColorPalette,
                nodeColorAssignments: {},
                linkColorAssignments: {},
                nodeColorsTable: {},
                nodeColorsTableHistory: {},
                nodeColorsTableKeys: {},
                linkColorsTable: {},
                linkColorsTableHistory: {},
                linkColorsTableKeys: {},
                nodeSymbols: [
                    'ellipse',
                    'triangle',
                    'rectangle',
                    'barrel',
                    'rhomboid',
                    'diamond',
                    'pentagon',
                    'hexagon',
                    'heptagon',
                    'octagon',
                    'star',
                    'tag',
                    'vee'
                ],
                nodeSymbolsTable: {},
                nodeSymbolsTableKeys: {},
                nodeValueNames: {},
                polygonAlphas: [0.5],
                polygonColors: this.polygonPalette,
                polygonValueNames: {},
                variableColorScales: createVariableColorScaleState(),
                overwrite: {},
                widgets: this.defaultWidgets()
            },
            timeline: 0 as any,
            warnings: []
        };
    }
    /**
     * 
     * @returns object found at commonService.temp  which include a matrix for links between nodes and color/alpha mapping functions
     */
    tempSkeleton = () => {
        return {
            componentCache: {},
            mapData: {},
            matrix: {},
            messageTimeout: null,
            allelicTreeCancel: null as null | (() => void),
            analysis: {
                version: 0,
                storedDistanceCache: {},
                thresholdSweepCache: {},
                patristicDistanceCache: {}
            },
            /* functions in style object get replaced If user decides to color a node, link, or polygon variable.
             * these functions are replaced with one from the d3 package usind d3.scaleOrdinal(...).domain(...)
             */
            style: {
                linkAlphaMap: () => Number(this.session.style.linkAlphas?.[0] ?? 1),
                linkColorMap: () => this.session.style.widgets['link-color'],
                nodeMixedColorInvalidWeightCount: 0,
                nodeAlphaMap: () => 1,
                nodeColorMap: () => this.session.style.widgets['node-color'],
                nodeColorScale: null as ResolvedVariableColorScale | null,
                nodeSymbolMap: () => this.session.style.widgets['node-symbol'],
                polygonAlphaMap: () => 0.5,
                polygonColorMap: () => this.session.style.widgets['polygon-color'],
                linkColorScale: null as ResolvedVariableColorScale | null
            },
            trees: {}
        };
    }
    temp: any = this.tempSkeleton();
    session = this.sessionSkeleton();
    private dataLoadGeneration = 0;
    private clusterMergeTreeCache: {
        generation: number;
        newick: string;
        edges: Promise<ClusterGeneticEdge[]>;
    } | null = null;

    public clampStyleAlpha(value: any, fallback = 1): number {
        const numericValue = Number(value);
        if (!Number.isFinite(numericValue)) {
            return fallback;
        }

        return Math.min(1, Math.max(0, numericValue));
    }

    public ensureVariableColorScaleState(
        style: any = this.session?.style,
        preserveLegacySelections = false
    ): VariableColorScaleState {
        if (!style || typeof style !== 'object') {
            return createVariableColorScaleState();
        }

        const existingState = style.variableColorScales;
        const hasVersionedState = existingState
            && typeof existingState === 'object'
            && !Array.isArray(existingState)
            && existingState.version === 1;
        const normalizedState = normalizeVariableColorScaleState(existingState);

        if (!hasVersionedState && preserveLegacySelections) {
            const nodeField = style.widgets?.['node-color-variable'];
            const linkField = style.widgets?.['link-color-variable'];
            if (nodeField && nodeField !== 'None' && !normalizedState.node[nodeField]) {
                normalizedState.node[nodeField] = createDefaultVariableColorScaleConfig('categorical');
            }
            if (linkField && linkField !== 'None' && !normalizedState.link[linkField]) {
                normalizedState.link[linkField] = createDefaultVariableColorScaleConfig('categorical');
            }
        }

        style.variableColorScales = normalizedState;
        return normalizedState;
    }

    /**
     * Returns a detached, normalized style-file payload. Legacy styles did not
     * record a color-scale mode, so active legacy selections are pinned to
     * categorical before export rather than changing behavior on the next load.
     */
    public createStyleFilePayload(): any {
        const style = _.cloneDeep(this.session?.style || {});
        this.ensureVariableColorAssignmentState('node', style);
        this.ensureVariableColorAssignmentState('link', style);
        this.ensureVariableColorScaleState(style, true);
        return style;
    }

    public serializeStyleFile(): string {
        return JSON.stringify(this.createStyleFilePayload());
    }

    public getVariableColorScaleConfig(
        target: VariableColorTarget,
        field: string,
        create = true
    ): VariableColorScaleConfig {
        const state = this.ensureVariableColorScaleState();
        const existingConfig = state[target]?.[field];
        if (existingConfig || !create) {
            return normalizeVariableColorScaleConfig(existingConfig);
        }

        const config = createDefaultVariableColorScaleConfig();
        state[target][field] = config;
        return config;
    }

    public setVariableColorScaleConfig(
        target: VariableColorTarget,
        field: string,
        config: VariableColorScaleConfig
    ): VariableColorScaleConfig {
        const state = this.ensureVariableColorScaleState();
        const normalizedConfig = normalizeVariableColorScaleConfig(config);
        state[target][field] = normalizedConfig;
        return normalizedConfig;
    }

    public setVariableColorScaleMode(
        target: VariableColorTarget,
        field: string,
        mode: ColorScaleMode
    ): VariableColorScaleConfig {
        const currentConfig = this.getVariableColorScaleConfig(target, field);
        return this.setVariableColorScaleConfig(target, field, { ...currentConfig, mode });
    }

    public resolveVariableColorScale(
        target: VariableColorTarget,
        field: string
    ): ResolvedVariableColorScale {
        const items = target === 'node'
            ? this.session?.data?.nodes || []
            : this.session?.data?.links || [];
        return this.colorMappingService.resolveVariableColorScale(
            items,
            field,
            this.getVariableColorScaleConfig(target, field)
        );
    }

    public buildVariableColorGradient(target: VariableColorTarget, field: string): string {
        return buildContinuousGradientCss(this.resolveVariableColorScale(target, field));
    }

    public normalizeNodeStyleCategoryValue(value: any): string {
        return normalizeNodeStyleCategoryValue(value);
    }

    private ensureVariableColorAssignmentState(
        target: VariableColorTarget,
        style: any = this.session?.style
    ): Record<string, Record<string, string>> {
        if (!style || typeof style !== 'object') {
            return {};
        }

        const stateKey = target === 'node' ? 'nodeColorAssignments' : 'linkColorAssignments';
        if (!style[stateKey] || typeof style[stateKey] !== 'object' || Array.isArray(style[stateKey])) {
            style[stateKey] = {};
        }

        return style[stateKey] as Record<string, Record<string, string>>;
    }

    public applyVariableColorAssignments(
        target: VariableColorTarget,
        field: string,
        assignments: Record<string, string>,
        mode: 'categorical' | 'continuous'
    ): AppliedVariableColorAssignments {
        const selectedField = String(field ?? '').trim();
        if (!selectedField || selectedField === 'None') {
            throw new Error(`Select a ${target} color variable before applying color assignments.`);
        }

        const incomingEntries = Object.entries(assignments || {});
        const invalidEntry = incomingEntries.find(([value, color]) =>
            !String(value).trim() || !/^#[0-9a-f]{6}$/i.test(String(color))
        );
        if (invalidEntry) {
            throw new Error(`Invalid color assignment for value "${invalidEntry[0]}".`);
        }

        if (mode === 'continuous') {
            const items = target === 'node'
                ? this.session?.data?.nodes || []
                : this.session?.data?.links || [];
            const summary = inspectContinuousValues(items, selectedField);
            if (!summary.canUseContinuous) {
                throw new Error(`The ${target} field "${selectedField}" does not contain numeric values for a continuous color ramp.`);
            }

            const colorsByStop = new Map<number, string>();
            incomingEntries.forEach(([value, color]) => {
                const parsedValue = parseContinuousNumber(value);
                if (parsedValue.kind !== 'number') {
                    throw new Error(`Continuous color-stop value "${value}" is not a finite number.`);
                }

                const normalizedColor = String(color).toLowerCase();
                const existingColor = colorsByStop.get(parsedValue.value);
                if (existingColor && existingColor !== normalizedColor) {
                    throw new Error(`Continuous color-stop value "${value}" is assigned both ${existingColor} and ${normalizedColor}.`);
                }
                colorsByStop.set(parsedValue.value, normalizedColor);
            });

            const stops = Array.from(colorsByStop.entries())
                .map(([value, color]) => ({ value, color }))
                .sort((left, right) => left.value - right.value);
            if (stops.length < 2 || stops[0].value === stops[stops.length - 1].value) {
                throw new Error('A continuous color ramp requires at least two distinct numeric stops.');
            }

            const currentConfig = this.getVariableColorScaleConfig(target, selectedField);
            this.setVariableColorScaleConfig(target, selectedField, {
                ...currentConfig,
                mode: 'continuous',
                domain: {
                    kind: 'custom',
                    min: stops[0].value,
                    max: stops[stops.length - 1].value
                },
                stops
            });
            if (target === 'node') {
                this.createNodeColorMap();
            } else {
                this.createLinkColorMap();
            }

            return {
                mode,
                assignments: Object.fromEntries(stops.map(stop => [String(stop.value), stop.color])),
                stops
            };
        }

        const assignmentState = this.ensureVariableColorAssignmentState(target);
        const mergedAssignments = Object.create(null) as Record<string, string>;
        const existingAssignments = assignmentState[selectedField];

        if (existingAssignments && typeof existingAssignments === 'object' && !Array.isArray(existingAssignments)) {
            Object.keys(existingAssignments).forEach(value => {
                const color = existingAssignments[value];
                if (typeof color === 'string') {
                    mergedAssignments[value] = color;
                }
            });
        }
        incomingEntries.forEach(([value, color]) => {
            mergedAssignments[String(value).trim()] = String(color).toLowerCase();
        });

        assignmentState[selectedField] = mergedAssignments;
        this.setVariableColorScaleMode(target, selectedField, 'categorical');
        if (target === 'node') {
            this.createNodeColorMap();
        } else {
            this.createLinkColorMap();
        }
        return { mode, assignments: mergedAssignments };
    }

    public applyNodeColorAssignments(
        field: string,
        assignments: Record<string, string>,
        mode: 'categorical' | 'continuous' = 'categorical'
    ): Record<string, string> {
        return this.applyVariableColorAssignments('node', field, assignments, mode).assignments;
    }

    public applyLinkColorAssignments(
        field: string,
        assignments: Record<string, string>,
        mode: 'categorical' | 'continuous' = 'categorical'
    ): Record<string, string> {
        return this.applyVariableColorAssignments('link', field, assignments, mode).assignments;
    }

    public getNodeFillStyle(node: any): NodeFillStyle {
        const widgets = this.session.style.widgets;
        const variable = widgets['node-color-variable'];
        const fallbackColor = widgets['node-color'] || '#1f77b4';

        if (variable === 'None' || !variable || !node) {
            return {
                color: fallbackColor,
                alpha: this.clampStyleAlpha(1 - Number(widgets['node-opacity'] ?? 0), 1)
            };
        }

        const value = node[variable];
        const normalizedValue = this.normalizeNodeStyleCategoryValue(value);
        const colorHistory = this.session.style.nodeColorsTableHistory?.[variable];
        const historicalColor = colorHistory?.[normalizedValue];
        const useContinuousScale = this.temp.style.nodeColorScale?.mode === 'continuous';
        const mixedColorsEnabled = widgets['node-mixed-colors-enabled'] === true;
        if (!useContinuousScale && mixedColorsEnabled) {
            const segments = getMixedNodeColorSegments(
                value,
                category => colorHistory?.[String(category)] || this.temp.style.nodeColorMap?.(category),
                this.temp.style.nodeAlphaMap,
                fallbackColor,
                1,
                this.session.style.nodeColorsTableKeys?.[variable] || []
            ).map(segment => ({
                ...segment,
                alpha: this.clampStyleAlpha(segment.alpha, 1)
            }));

            if (segments.length > 1) {
                return {
                    color: segments[0].color,
                    alpha: segments[0].alpha,
                    segments
                };
            }

            if (segments.length === 1) {
                return {
                    color: segments[0].color,
                    alpha: segments[0].alpha
                };
            }
        }
        let color = fallbackColor;
        let alpha = 1;

        if (!useContinuousScale && typeof historicalColor === 'string' && historicalColor) {
            // Timeline color tables only contain currently visible categories. Keep
            // hidden/newly visible nodes on their persisted category color instead
            // of letting d3 assign a temporary color for a missing scale-domain key.
            color = historicalColor;
        } else {
            try {
                color = this.temp.style.nodeColorMap?.(normalizedValue) || fallbackColor;
            } catch {
                color = fallbackColor;
            }
        }

        try {
            alpha = this.temp.style.nodeAlphaMap?.(normalizedValue) ?? 1;
        } catch {
            alpha = 1;
        }

        return {
            color,
            alpha: this.clampStyleAlpha(alpha, 1)
        };
    }

    beginDataLoad(): number {
        this.dataLoadGeneration += 1;
        return this.dataLoadGeneration;
    }

    getDataLoadGeneration(): number {
        return this.dataLoadGeneration;
    }

    isCurrentDataLoad(loadGeneration: number): boolean {
        return loadGeneration === this.dataLoadGeneration;
    }

    recordPerformanceTiming(category: string, name: string, startedAt: number, extra: Record<string, any> = {}) {
        this.recordPerformanceDuration(category, name, Date.now() - startedAt, extra);
    }

    private readPerformanceMemorySnapshot(): Record<string, number> | null {
        const memory = typeof window !== 'undefined'
            ? (window.performance as any)?.memory
            : null;

        if (!memory) return null;

        const usedJSHeapSize = Number(memory.usedJSHeapSize);
        const totalJSHeapSize = Number(memory.totalJSHeapSize);
        const jsHeapSizeLimit = Number(memory.jsHeapSizeLimit);

        if (
            !Number.isFinite(usedJSHeapSize) &&
            !Number.isFinite(totalJSHeapSize) &&
            !Number.isFinite(jsHeapSizeLimit)
        ) {
            return null;
        }

        return {
            usedJSHeapSize: Number.isFinite(usedJSHeapSize) ? usedJSHeapSize : null,
            totalJSHeapSize: Number.isFinite(totalJSHeapSize) ? totalJSHeapSize : null,
            jsHeapSizeLimit: Number.isFinite(jsHeapSizeLimit) ? jsHeapSizeLimit : null
        };
    }

    private toFinitePerformanceNumber(value: any): number | null {
        const numericValue = Number(value);
        return Number.isFinite(numericValue) ? numericValue : null;
    }

    private buildWorkerTimingExtra(
        responseData: any,
        requestStartedAt: number,
        responseReceivedAt: number
    ): Record<string, number | null> {
        const workerFinishedAt = this.toFinitePerformanceNumber(responseData?.start);

        return {
            workerComputeDurationMs: this.toFinitePerformanceNumber(responseData?.computeDurationMs),
            roundTripDurationMs: responseReceivedAt - requestStartedAt,
            responseTransitDurationMs: workerFinishedAt !== null
                ? responseReceivedAt - workerFinishedAt
                : null
        };
    }

    private buildGraphDensitySnapshot(extra: Record<string, any>): Record<string, number> | null {
        const nodeCount = this.toFinitePerformanceNumber(extra.visibleNodes ?? extra.nodes);
        const edgeCount = this.toFinitePerformanceNumber(extra.visibleLinks ?? extra.edges ?? extra.links);

        if (nodeCount === null || edgeCount === null) return null;

        const maxUndirectedEdges = nodeCount > 1 ? (nodeCount * (nodeCount - 1)) / 2 : 0;

        return {
            nodeCount,
            edgeCount,
            maxUndirectedEdges,
            edgeDensity: maxUndirectedEdges > 0 ? edgeCount / maxUndirectedEdges : 0
        };
    }

    private enrichPerformanceExtra(extra: Record<string, any>): Record<string, any> {
        const memory = extra.memory !== undefined ? extra.memory : this.readPerformanceMemorySnapshot();
        const graphDensity = extra.graphDensity !== undefined
            ? extra.graphDensity
            : this.buildGraphDensitySnapshot(extra);

        return {
            ...extra,
            ...(memory ? { memory } : {}),
            ...(graphDensity ? { graphDensity } : {})
        };
    }

    recordPerformanceDuration(category: string, name: string, durationMs: number, extra: Record<string, any> = {}) {
        if (!this.session?.meta || !Number.isFinite(durationMs)) return;

        const meta = this.session.meta as any;
        if (!meta.performance) meta.performance = {};
        if (!meta.performance[category]) meta.performance[category] = {};

        meta.performance[category][name] = {
            durationMs,
            recordedAt: Date.now(),
            ...this.enrichPerformanceExtra(extra)
        };
    }

    private getAnalysisCache() {
        if (!this.temp.analysis) {
            this.temp.analysis = {
                version: 0,
                storedDistanceCache: {},
                thresholdSweepCache: {},
                patristicDistanceCache: {}
            };
        }

        if (!this.temp.analysis.storedDistanceCache) {
            this.temp.analysis.storedDistanceCache = {};
        }

        if (!this.temp.analysis.thresholdSweepCache) {
            this.temp.analysis.thresholdSweepCache = {};
        }

        if (!this.temp.analysis.patristicDistanceCache) {
            this.temp.analysis.patristicDistanceCache = {};
        }

        return this.temp.analysis;
    }

    private invalidateThresholdAnalysisCache() {
        const analysis = this.getAnalysisCache();
        analysis.version++;
        analysis.storedDistanceCache = {};
        analysis.thresholdSweepCache = {};
    }

    private storedDistanceCacheMatchesCurrentNodes(cache: StoredDistanceEdgeCache): boolean {
        const nodes = this.session.data.nodes || [];
        if (cache.nodeIds.length !== nodes.length) {
            return false;
        }

        return nodes.every((node, index) => {
            const nodeId = String(node?._id ?? node?.id ?? '');
            return cache.nodeIds[index] === nodeId;
        });
    }

    private getStoredDistanceEdgeCache(metric = this.session.style.widgets["link-sort-variable"]): StoredDistanceEdgeCache {
        const analysis = this.getAnalysisCache();
        const patristicCache = analysis.patristicDistanceCache[metric] as StoredDistanceEdgeCache | undefined;

        if (patristicCache) {
            if (!this.storedDistanceCacheMatchesCurrentNodes(patristicCache)) {
                delete analysis.patristicDistanceCache[metric];
                delete analysis.storedDistanceCache[metric];
            } else {
                patristicCache.version = analysis.version;
                analysis.storedDistanceCache[metric] = patristicCache;
                return patristicCache;
            }
        }

        const cached = analysis.storedDistanceCache[metric] as StoredDistanceEdgeCache | undefined;

        if (cached && cached.version === analysis.version) {
            return cached;
        }

        const rebuilt = buildStoredDistanceEdgeCache(
            this.session.data.nodes,
            this.session.data.links,
            metric,
            analysis.version,
            (link) => this.isThresholdAnalysisGeneticLink(link, metric)
        );

        analysis.storedDistanceCache[metric] = rebuilt;
        return rebuilt;
    }

    private getNewickBackedSourceFile(): any {
        return this.session.files?.find(file =>
            file?.format === 'newick' || file?.format === 'auspice' ||
            file?.datatype === 'newick' || file?.datatype === 'auspice'
        );
    }

    private usesNewickForNetworkDistances(): boolean {
        const source = (this.session.meta as any)?.partnerEmbed?.networkDistanceSource;
        return source !== 'sequences' && source !== 'links';
    }

    private hasNewickBackedDistanceSource(newickString: any): boolean {
        if (!this.usesNewickForNetworkDistances()) {
            return false;
        }

        if (typeof newickString !== 'string' || newickString.trim().length === 0) {
            return false;
        }

        if (this.getNewickBackedSourceFile()) {
            return true;
        }

        const newickSource = String(this.session.data?.newickSource || '').toLowerCase();
        if (newickSource === 'newick' || newickSource === 'auspice') {
            return true;
        }

        const tree = this.session.data?.tree;
        return tree && typeof tree === 'object' && Object.keys(tree).length > 0;
    }

    public hasDistanceLinks(): boolean {
        return (this.session.data?.links || []).some(link => link?.hasDistance === true);
    }

    public hasDistanceDataAvailable(): boolean {
        if (this.hasDistanceLinks()) {
            return true;
        }

        // Inspect the loaded nodes directly instead of relying on meta.anySequences.
        // Older/restored sessions may not repopulate that metadata flag even though
        // their node records still contain usable sequences.
        const hasSequenceData = (this.session.data?.nodes || []).some(node => this.hasSeq(node));

        return hasSequenceData || this.hasNewickBackedDistanceSource(this.session.data?.newickString);
    }

    public setPatristicThresholdAnalysisEdges(
        metric: string,
        leafNames: string[],
        edges: ThresholdAnalysisPairEdge[]
    ): void {
        const analysis = this.getAnalysisCache();
        const nodeIds = this.session.data.nodes.map((node) => String(node?._id ?? node?.id ?? ''));
        const nodeIndexById: Record<string, number> = Object.create(null);

        nodeIds.forEach((nodeId, index) => {
            nodeIndexById[nodeId] = index;
        });

        const leafIndexToNodeIndex = leafNames.map((leafName) => nodeIndexById[String(leafName)]);
        const sortedEdges = edges
            .map((edge, linkIndex) => {
                const sourceIndex = leafIndexToNodeIndex[edge.sourceIndex];
                const targetIndex = leafIndexToNodeIndex[edge.targetIndex];

                if (
                    sourceIndex === undefined ||
                    targetIndex === undefined ||
                    sourceIndex === targetIndex ||
                    !Number.isFinite(edge.value)
                ) {
                    return null;
                }

                return {
                    linkIndex,
                    sourceId: nodeIds[sourceIndex],
                    targetId: nodeIds[targetIndex],
                    sourceIndex,
                    targetIndex,
                    value: edge.value
                };
            })
            .filter((edge): edge is StoredDistanceEdgeCache['sortedEdges'][number] => edge !== null);

        sortedEdges.sort((a, b) => {
            if (a.value !== b.value) {
                return a.value - b.value;
            }

            if (a.sourceId !== b.sourceId) {
                return a.sourceId.localeCompare(b.sourceId);
            }

            return a.targetId.localeCompare(b.targetId);
        });

        analysis.patristicDistanceCache[metric] = {
            metric,
            version: analysis.version,
            nodeIds,
            nodeIndexById,
            sortedEdges,
            sortedValues: sortedEdges.map((edge) => edge.value)
        };
        analysis.storedDistanceCache[metric] = analysis.patristicDistanceCache[metric];
        analysis.thresholdSweepCache = {};
    }

    private getThresholdAnalysisScopedDistanceCache(metric: string): {
        cache: StoredDistanceEdgeCache;
        subsetActive: boolean;
        subsetLabel: string;
    } {
        const cache = this.getStoredDistanceEdgeCache(metric);
        const resolvedFilter = this.resolveNetworkSubsetFilter();

        if (!resolvedFilter.active) {
            return {
                cache,
                subsetActive: false,
                subsetLabel: ''
            };
        }

        const nodeIds = cache.nodeIds.filter(nodeId => resolvedFilter.visibleNodeIds.has(nodeId));
        const nodeIndexById: Record<string, number> = Object.create(null);
        nodeIds.forEach((nodeId, index) => {
            nodeIndexById[nodeId] = index;
        });

        const analysis = this.getAnalysisCache();
        const isPatristicCache = analysis.patristicDistanceCache[metric] === cache;
        const sortedEdges = cache.sortedEdges
            .filter(edge => {
                if (nodeIndexById[edge.sourceId] === undefined || nodeIndexById[edge.targetId] === undefined) {
                    return false;
                }

                if (!resolvedFilter.linkRuleActive || isPatristicCache) {
                    return true;
                }

                const link = this.session.data.links[edge.linkIndex];
                return Boolean(link) && this.linkPassesNetworkSubset(link, edge.linkIndex, resolvedFilter);
            })
            .map(edge => ({
                ...edge,
                sourceIndex: nodeIndexById[edge.sourceId],
                targetIndex: nodeIndexById[edge.targetId]
            }));

        return {
            cache: {
                metric: cache.metric,
                version: cache.version,
                nodeIds,
                nodeIndexById,
                sortedEdges,
                sortedValues: sortedEdges.map(edge => edge.value)
            },
            subsetActive: true,
            subsetLabel: this.getNetworkSubsetFilterLabel()
        };
    }

    public getThresholdSweepSummary(metric = this.session.style.widgets["link-sort-variable"]): ThresholdSweepSummary {
        const analysis = this.getAnalysisCache();
        const showNN = Boolean(this.session.style.widgets["link-show-nn"]);
        const subsetKey = JSON.stringify(this.ensureNetworkSubsetFilterState());
        const cacheKey = `${metric}|policy:genetic|nn:${showNN ? 1 : 0}|subset:${subsetKey}`;
        const cached = analysis.thresholdSweepCache[cacheKey] as ThresholdSweepSummary | undefined;

        if (cached && cached.version === analysis.version) {
            return cached;
        }

        const scopedDistanceCache = this.getThresholdAnalysisScopedDistanceCache(metric);
        const summary = buildThresholdSweepSummary(
            scopedDistanceCache.cache,
            [],
            this.getThresholdAnalysisExcludedLinkIndexes(metric),
            undefined,
            {
                subsetActive: scopedDistanceCache.subsetActive,
                subsetLabel: scopedDistanceCache.subsetLabel
            }
        );
        analysis.thresholdSweepCache[cacheKey] = summary;
        return summary;
    }

    private isThresholdAnalysisGeneticLink(link: any, metric: string): boolean {
        return isThresholdControlledGeneticLink(link, metric);
    }

    private getThresholdAnalysisExcludedLinkIndexes(metric: string): Set<number> {
        if (!this.session.style.widgets["link-show-nn"]) {
            return new Set<number>();
        }

        const excludedIndexes = new Set<number>();

        this.session.data.links.forEach((link, linkIndex) => {
            if (this.isThresholdAnalysisGeneticLink(link, metric) && !link.nn) {
                excludedIndexes.add(linkIndex);
            }
        });

        return excludedIndexes;
    }


    /**
     * @param injector 
     * @param localStorageService 
     * @param visuals - this injection allows users to access all the views from commonService (ie. commonService.visuals.twoD)
     * @param http 
     */
    constructor(injector: Injector,
        public localStorageService: LocalStorageService,
        public visuals: MicrobeTraceNextVisuals,
        private http: HttpClient,
        private store: CommonStoreService,
        private colorMappingService: ColorMappingService,
        private workerComputeService: WorkerComputeService,
        public connectionEvidenceService: ConnectionEvidenceService
        // private srv: GoldenLayoutService
    ) {

        super(injector);

        //debugger;

         // (window as any).context = ((window as any).context == undefined ? {} : (window as any).context);
         this.computer = new WorkerModule();
         this.resetData();
                console.log('Constructor: Temp initialized:', this.temp);

        // this.initialize();
    }

    ngOnInit() {
        this.initialize();
    }

    refreshConnectionEvidence(): void {
        const data = this.session?.data;
        if (!data?.links || !data?.nodes || !this.session?.style?.widgets) return;
        const config = this.connectionEvidenceService.ensureSessionConfig(this.session);
        if (!Array.isArray(data.linkFields)) data.linkFields = [];
        this.connectionEvidenceService.ensureLinkFields(data.linkFields);
        this.connectionEvidenceService.assessLinks(
            data.links,
            data.nodes,
            this.session.style.widgets,
            config
        );
    }


    /**
     * Sets (window as any).context.commonSerive = this; and also calls reset() which sets commonService.temp and commonService.session back to default values (except 
     * temp.mapData, session.files, session.meta)
     */
    initialize() {
       
        this.reset();
    }

    /**
     * Capitalizes the first letter of a string
     * @param s - Expects a string
     * @returns - the string with first letter capitalized. If typeof s != string returns empty string
     */
    capitalize(s) {
        if (typeof s !== 'string') return ''
        return s.charAt(0).toUpperCase() + s.slice(1)
    }

    isStyleableNodeField(field: string): boolean {
        const normalizedField = `${field ?? ''}`.trim();
        return normalizedField.length > 0 && !this.nonStyleableNodeFields.has(normalizedField.toLowerCase());
    }

    getStyleableNodeFields(): string[] {
        const seenFields = new Set<string>();
        const fields = this.session?.data?.nodeFields || [];
        const styleableFields = fields.filter(field => {
            const normalizedField = `${field ?? ''}`;
            const normalizedKey = normalizedField.toLowerCase();

            if (!this.isStyleableNodeField(normalizedField) || seenFields.has(normalizedKey)) {
                return false;
            }

            seenFields.add(normalizedKey);
            return true;
        });

        const metadataFields = styleableFields.filter(field => !this.lowPriorityStyleableNodeFields.has(`${field}`.toLowerCase()));
        const builtInFields = styleableFields.filter(field => this.lowPriorityStyleableNodeFields.has(`${field}`.toLowerCase()));

        return metadataFields.concat(builtInFields);
    }

    hasValidTimelineDateValue(value: any): boolean {
        if (value == null) {
            return false;
        }

        if (typeof value === 'number' && value === 0) {
            return false;
        }

        if (typeof value === 'string') {
            const trimmed = value.trim();
            const normalized = trimmed.toLowerCase();
            if (this.missingTimelineDateTokens.has(normalized)) {
                return false;
            }
        }

        return moment(value).isValid();
    }


    /**
     * Set commonService.session and commonService.temp back to default values
     */
    clearData() {
        this.session = this.sessionSkeleton();

        this.temp = this.tempSkeleton();
    }

    /**
     * Update Legacy Node Symbols if loading new files
     */
    updateLegacyNodeSymbols() {
        this.session.style.nodeSymbols = [
            'ellipse',
            'square',
            'triangle',
            'hexagon',
            'diamond',
            'barrel',
            'pentagon',
            'octagon',
            'star',
            'tag',
            'vee'
        ]
    }


    /**
     * @returns a default node object
     */
    defaultNode(): any {

        return {
            index: this.session.data.nodes.length,
            _id: '',
            selected: false,
            cluster: 1,
            visible: true,
            degree: 0,
            data: {},
            origin: [],
            hasDistance: false
        }
    }

    public normalizeViewName(value: any): string | null {
        if (value === null || value === undefined) {
            return null;
        }

        const rawValue = String(value).trim();
        if (!rawValue) {
            return null;
        }

        const lookupKey = rawValue.toLowerCase().replace(/[\s-]+/g, '_');
        return this.legacyViewNameMap[lookupKey] ?? rawValue;
    }

    private normalizeRestorableDashboardViewName(value: any): string | null {
        const viewName = this.normalizeViewName(value);

        if (!viewName || !this.restorableDashboardViews.has(viewName)) {
            return null;
        }

        return viewName;
    }

    private normalizeRegisteredDashboardViewName(value: any): string | null {
        const viewName = this.normalizeViewName(value);

        if (!viewName || (viewName !== 'Files' && !this.restorableDashboardViews.has(viewName))) {
            return null;
        }

        return viewName;
    }

    private getLegacyLayoutViewName(layoutItem: any, includeFiles: boolean = false): string | null {
        const normalizeViewName = includeFiles
            ? (value: any) => this.normalizeRegisteredDashboardViewName(value)
            : (value: any) => this.normalizeRestorableDashboardViewName(value);

        if (!layoutItem || typeof layoutItem !== 'object') {
            return normalizeViewName(layoutItem);
        }

        if (layoutItem.type === 'component') {
            return normalizeViewName(
                layoutItem.componentType ??
                layoutItem.componentName ??
                layoutItem.title
            );
        }

        return normalizeViewName(
            layoutItem.componentType ??
            layoutItem.componentName ??
            (
                ['row', 'column', 'stack'].includes(String(layoutItem.type).toLowerCase())
                    ? null
                    : layoutItem.type
            )
        );
    }

    private collectLegacyLayoutViewNames(layoutItem: any, viewNames: string[] = []): string[] {
        const viewName = this.getLegacyLayoutViewName(layoutItem);

        if (viewName && !viewNames.includes(viewName)) {
            viewNames.push(viewName);
        }

        const childItems = Array.isArray(layoutItem?.content)
            ? layoutItem.content
            : layoutItem?.root
                ? [layoutItem.root]
                : [];

        childItems.forEach(child => this.collectLegacyLayoutViewNames(child, viewNames));

        return viewNames;
    }

    private buildDashboardTabStackLayout(viewNames: string[], activeLabel?: string): any {
        const activeItemIndex = Math.max(viewNames.findIndex(viewName => viewName === activeLabel), 0);

        return {
            root: {
                type: 'stack',
                activeItemIndex,
                content: viewNames.map(viewName => ({
                    type: 'component',
                    componentType: viewName,
                    title: viewName
                }))
            }
        };
    }

    private formatGoldenLayoutSize(value: any, unit: any, fallbackUnit: string): string | undefined {
        if (value === null || value === undefined) {
            return undefined;
        }

        if (typeof value === 'string') {
            return value;
        }

        const numericValue = Number(value);
        if (!Number.isFinite(numericValue)) {
            return undefined;
        }

        const sizeUnit = typeof unit === 'string' && unit.trim() ? unit.trim() : fallbackUnit;
        return `${numericValue}${sizeUnit}`;
    }

    private normalizeGoldenLayoutSizeFields(layoutItem: any): void {
        if (!layoutItem || typeof layoutItem !== 'object') {
            return;
        }

        const formattedSize = this.formatGoldenLayoutSize(layoutItem.size, layoutItem.sizeUnit, 'fr');
        if (formattedSize !== undefined) {
            layoutItem.size = formattedSize;
        } else {
            delete layoutItem.size;
        }

        const formattedMinSize = this.formatGoldenLayoutSize(layoutItem.minSize, layoutItem.minSizeUnit, 'px');
        if (formattedMinSize !== undefined) {
            layoutItem.minSize = formattedMinSize;
        } else {
            delete layoutItem.minSize;
        }

        delete layoutItem.sizeUnit;
        delete layoutItem.minSizeUnit;
    }

    private normalizeGoldenLayoutDimensionFields(layoutConfig: any): void {
        const dimensions = layoutConfig?.dimensions;
        if (!dimensions || typeof dimensions !== 'object') {
            return;
        }

        const minHeight = this.formatGoldenLayoutSize(dimensions.defaultMinItemHeight, dimensions.defaultMinItemHeightUnit, 'px');
        if (minHeight !== undefined) {
            dimensions.defaultMinItemHeight = minHeight;
        }

        const minWidth = this.formatGoldenLayoutSize(dimensions.defaultMinItemWidth, dimensions.defaultMinItemWidthUnit, 'px');
        if (minWidth !== undefined) {
            dimensions.defaultMinItemWidth = minWidth;
        }

        delete dimensions.defaultMinItemHeightUnit;
        delete dimensions.defaultMinItemWidthUnit;
    }

    private toLoadableDashboardLayoutConfig(layoutConfig: any): any {
        if (!layoutConfig || typeof layoutConfig !== 'object') {
            return null;
        }

        if (layoutConfig.resolved === true) {
            try {
                return LayoutConfig.fromResolved(layoutConfig as any);
            } catch {
                const fallbackLayout = { ...layoutConfig };
                delete fallbackLayout.resolved;
                this.normalizeGoldenLayoutDimensionFields(fallbackLayout);
                return fallbackLayout;
            }
        }

        const loadableLayout = { ...layoutConfig };
        delete loadableLayout.resolved;
        this.normalizeGoldenLayoutDimensionFields(loadableLayout);
        return loadableLayout;
    }

    public normalizeDashboardLayout(layoutConfig: any): any {
        const loadableLayout = this.toLoadableDashboardLayoutConfig(layoutConfig);
        const normalizedLayout = loadableLayout?.root
            ? this.normalizeDashboardLayoutViewNames(loadableLayout)
            : null;

        return normalizedLayout?.root ? normalizedLayout : null;
    }

    private normalizeDashboardLayoutViewNames(layoutItem: any): any {
        if (!layoutItem || typeof layoutItem !== 'object') {
            const componentName = this.normalizeRegisteredDashboardViewName(layoutItem);
            return componentName
                ? {
                    type: 'component',
                    componentType: componentName,
                    title: componentName
                }
                : null;
        }

        if (Array.isArray(layoutItem)) {
            return layoutItem.map(child => this.normalizeDashboardLayoutViewNames(child));
        }

        const normalizedItem = { ...layoutItem };
        this.normalizeGoldenLayoutSizeFields(normalizedItem);
        const componentName = this.getLegacyLayoutViewName(normalizedItem, true);

        if (componentName) {
            return {
                ...normalizedItem,
                type: 'component',
                componentType: componentName,
                title: componentName
            };
        }

        const itemType = String(normalizedItem.type ?? '').toLowerCase();
        const isContainerItem = ['row', 'column', 'stack'].includes(itemType);
        if (normalizedItem.type && !isContainerItem && itemType !== 'component' && !normalizedItem.root) {
            return null;
        }

        if (normalizedItem.root) {
            normalizedItem.root = this.normalizeDashboardLayoutViewNames(normalizedItem.root);
        }

        if (Array.isArray(normalizedItem.openPopouts)) {
            normalizedItem.openPopouts = normalizedItem.openPopouts
                .map(child => this.normalizeDashboardLayoutViewNames(child))
                .filter(Boolean);
        }

        if (Array.isArray(normalizedItem.content)) {
            normalizedItem.content = normalizedItem.content
                .map(child => this.normalizeDashboardLayoutViewNames(child))
                .filter(Boolean);
        }

        if (isContainerItem && (!Array.isArray(normalizedItem.content) || normalizedItem.content.length === 0)) {
            return null;
        }

        return normalizedItem;
    }

    private buildLegacyDashboardRestoreState(oldSession: any, savedTabs: HomePageTabItem[]): DashboardRestoreState | null {
        const layoutViewNames = this.collectLegacyLayoutViewNames(oldSession?.layout);
        const defaultView = this.normalizeRestorableDashboardViewName(oldSession?.style?.widgets?.['default-view']);
        const savedViewNames = [...new Set(savedTabs
            .map(tab => this.normalizeRestorableDashboardViewName(tab?.label))
            .filter((viewName): viewName is string => !!viewName))];

        // The legacy layout may contain only the launch view, even if the
        // saved tabs show that the user closed it before saving.
        const viewNames = savedViewNames.length ? savedViewNames : layoutViewNames.slice();
        if (!savedViewNames.length && defaultView && !viewNames.includes(defaultView)) {
            viewNames.unshift(defaultView);
        }
        if (!savedViewNames.length && viewNames.length <= 1) {
            return null;
        }

        const legacyLayoutMatchesViews = layoutViewNames.length === viewNames.length
            && layoutViewNames.every(viewName => viewNames.includes(viewName));
        const normalizedLegacyLayout = oldSession?.layout
            ? this.normalizeDashboardLayoutViewNames(
                oldSession.layout.root
                    ? oldSession.layout
                    : { root: oldSession.layout }
            )
            : null;

        const savedActiveLabel = savedTabs
            .filter(tab => tab?.isActive)
            .map(tab => this.normalizeRestorableDashboardViewName(tab.label))
            .find((viewName): viewName is string => !!viewName && viewNames.includes(viewName));
        const activeLabel = savedActiveLabel ?? (viewNames.includes(defaultView) ? defaultView : viewNames[0]);

        return {
            dashboardLayout: normalizedLegacyLayout?.root && legacyLayoutMatchesViews
                ? normalizedLegacyLayout
                : this.buildDashboardTabStackLayout(viewNames, activeLabel),
            tabs: viewNames.map(viewName => ({
                label: viewName,
                tabTitle: viewName,
                isActive: viewName === activeLabel,
                componentRef: null,
                templateRef: null
            }))
        };
    }

    public cleanupData(): void {
    
        this.session.data = this.sessionSkeleton().data;
        this.temp = this.tempSkeleton();
    
        // Clear node and link storage if they are no longer needed
        this.session.data.nodes = [];
        this.session.data.links = [];
        this.temp.matrix = {}; 
    
        // Reset visualization states
        this.session.network.isFullyLoaded = false;
        this.session.warnings = [];
    }

    // public cleanupWorkers(): void {
    //     console.log("Terminating Web Workers...");
    //     if (this.computer) {
    //         if (this.computer.compute_linksWorker) this.computer.compute_linksWorker.terminate();
    //         if (this.computer.compute_mstWorker) this.computer.compute_mstWorker.terminate();
    //         if (this.computer.compute_nnWorker) this.computer.compute_nnWorker.terminate();
    //         if (this.computer.compute_directionalityWorker) this.computer.compute_directionalityWorker.terminate();
    //         if (this.computer.compute_treeWorker) this.computer.compute_treeWorker.terminate();
    //         if (this.computer.compute_triangulationWorker) this.computer.compute_triangulationWorker.terminate();
    //         if (this.computer.compute_parse_csv_matrixWorker) this.computer.compute_parse_csv_matrixWorker.terminate();
    //         if (this.computer.compute_parse_fastaWorker) this.computer.compute_parse_fastaWorker.terminate();
    //     }
    // }
    

    onNewSession() {
        this.store.setNewSession(true);
        this.reset();
    }

    onSessionDestroyed() {
        this.reset();
        this.store.setSessionDestroyed(true);
    }

    onStyleFileApplied() {
        this.store.setStyleFileApplied();
        
    }

    onTableCleared(tableId: string) {
        this.store.setTableCleared(tableId);
    }

    onStatisticsChanged(statisticsType?: string) {
        this.store.setStatisticsChanged(statisticsType);
    }


    /** 
     * XXXXX Not currently used; not sure of future use XXXXX
     * @returns boolean
     */
    onlyUnique(value, index, self) {
        return self.indexOf(value) === index;
    }

    /**
     * Checks if an array or string contains a specified value.
     * @param container - Where to search such as a []
     * @param {any} value - The value to search for.
     * @returns {boolean} - `true` if the `container` parameter contains the `value` parameter, and `false` otherwise.
     */
    includes(container: any, value: any) {
        let returnValue = false;
        const pos = container.indexOf(value);
        if (pos >= 0) {
            returnValue = true;
        }

        return returnValue;
    };

    /**
     * Sanitizes user input to prevent cross-site scripting (XSS) attacks.
     * @param {string|number|boolean} t - The user input to be sanitized.
     * @param {boolean} [e=0 | false] - An optional parameter that specifies whether to encode the sanitized output as HTML entities.
     * @returns {string} - The sanitized output.
     */
    filterXSS(t, e: any = 0) {
        const argType: any = typeof t;
        if(argType==='object'){
            return JSON.stringify(t);
        }
        else if (argType === 'number' || argType === 'boolean') {
            const tempT = t.toString();
            t = tempT;
        }
        else if (argType != 'string' && argType != 'number')
            t = '';

        const i = t.replace(/javascript/gi, 'j&#97;vascript').replace(/expression/gi, 'expr&#101;ssion').replace(/onload/gi, 'onlo&#97;d').replace(/script/gi, '&#115;cript').replace(/onerror/gi, 'on&#101;rror');
        return e === !0 ? i : i.replace(/>/g, '&gt;').replace(/</g, '&lt;')
    };

    /**
     * @param {any} a an input value
     * @returns {boolean} whether a is a number
     */
    isNumber(a: any): boolean {
        return typeof a == 'number';
    };

    public updateNodePosition(nodeId: string, newPosition: { x: number; y: number }): void {
        const nodeToUpdate = this.session.data.nodes.find(n => n._id === nodeId);
    
        if (nodeToUpdate) {
            console.log(`[Cypress Debug] Found node ${nodeId}. Current X: ${nodeToUpdate.x}`);
            
            // Use the passed-in position directly
            nodeToUpdate.x = newPosition.x;
            nodeToUpdate.y = newPosition.y;
    
            console.log(`[Cypress Debug] Updated node ${nodeId}. New X: ${nodeToUpdate.x}`);
        } else {
            console.warn(`[Cypress Debug] Could not find node ${nodeId} to update position.`);
        }
    }

    /**
     * Adds a new node to an array of nodes.
     * @param {Node} newNode - The new node to be added to the array.
     * @param {boolean | null} [check=null] - An optional parameter that specifies whether to check for duplicates before adding the new node.
     * @returns {number} - `1` if a new node was added to the array, `0` otherwise.
     */
    addNode(newNode: any, check: any = null): number {

        //  If _id, set id to _id 
        if(newNode._id) {
            if (typeof newNode._id !== 'string') {
                newNode._id = newNode._id.toString();  
            }  
            newNode._id = newNode._id.trim();
            newNode.id = newNode._id;

        } else if (newNode.id) {
            if (typeof newNode.id !== 'string') {
                newNode.id = newNode.id.toString();  
            }  
            newNode.id = newNode.id.trim();
            newNode._id = newNode.id;
        }


        if (this.session.data.nodeExclusions.indexOf(newNode._id) > -1) {
            return 0;
        }

        if (check) {
            let nodes = this.session.data.nodes;

            const n = nodes.length;
            for (let i = 0; i < n; i++) {
                const node = nodes[i];
                if (node._id == newNode._id) {
                    newNode.origin = this.uniq(newNode.origin.concat(node.origin));
                    Object.assign(node, newNode);
                    return 0;
                }
            }
        }



        let newElement = Object.assign(this.defaultNode(), newNode);

        if (Object.prototype.hasOwnProperty.call(newNode, 'data') && Object.prototype.hasOwnProperty.call(newNode.data, 'data')) {
          newElement.data = newNode.data.data;
        }
        this.session.data.nodes.push(newElement);
        this.invalidateThresholdAnalysisCache();

        return 1;
    };

    /**
     * Adds a new link to an array of links.
     * @param {Object} newLink- The new link to be added to the array.
     * @param {boolean | null} [check=null] - An optional parameter that specifies whether to check for duplicates before adding the new link.
     * @returns {number} - `1` if a new link was added to the array, `0` otherwise.
     */
    addLink(newLink: any, check: any = true): number {


    
        const serv = this;
        const matrix = serv.temp.matrix;

        if((newLink.source === "MZ798055" && newLink.target === "MZ375596") || (newLink.source === "MZ7375596" && newLink.target === "MZ798055")){
            console.log('new link 111: ', JSON.stringify(newLink));
        }
    
        // Trim ids to remove whitespace
        if (typeof newLink.source == 'number') {
            newLink.source = newLink.source.toString().trim();
        } else {
            newLink.source = newLink.source.trim();
        }
        if (typeof newLink.target == 'number') {
            newLink.target = newLink.target.toString().trim();
        } else {
            newLink.target = newLink.target.trim();
        }

        newLink.origin = this.normalizeLinkOrigins(newLink.origin);
        this.setLinkAllOrigins(newLink, this.getLinkAllOrigins(newLink));
    
        if (!matrix[newLink.source]) {
            matrix[newLink.source] = {};
        }
        if (!matrix[newLink.target]) {
            matrix[newLink.target] = {};
        }

        // If source and target are the same, don't add the link
        if (newLink.source == newLink.target) return 0;

        const ids = [newLink.source, newLink.target].sort();
        const id = `${ids[0]}-${ids[1]}`;
        let linkIsNew = 1;

        const sdlinks = serv.session.data.links;

        if (matrix[newLink.source][newLink.target]) {

            const oldLink = matrix[newLink.source][newLink.target];
            const oldDistanceOrigins = this.getLinkDistanceOrigins(oldLink);
            const newDistanceOrigins = this.getLinkDistanceOrigins(newLink);
            const mergedDistanceOrigins = this.uniq(oldDistanceOrigins.concat(newDistanceOrigins));

             // Ensure id is consistent during merge ---
             newLink.id = oldLink.id || id; // Prefer existing ID

            let myorigin = this.uniq(this.getLinkAllOrigins(newLink).concat(this.getLinkAllOrigins(oldLink)));
            // console.log(JSON.stringify(myorigin));

            // Ensure no empty origins
            myorigin = myorigin.filter(origin => origin != '');
            this.setLinkAllOrigins(oldLink, myorigin);
            this.setLinkAllOrigins(newLink, myorigin);

             // --- Start: Logic to manage global origin order ---
            if (myorigin.length > 1) {
                let globalOrder = this.session.style.widgets['link-origin-array-order'];

                // If the global order hasn't been established yet OR if the current combination has more origins
                // than the currently stored global order (indicating a new origin was added to this combo),
                // establish/update the global order based on this link's final merged origins.
                // This assumes the first time a multi-origin link is fully formed defines the order.
                if (globalOrder.length === 0 || myorigin.length > globalOrder.length) {
                    // Simple update: just use the current merged order.
                    // If more complex order logic is needed (e.g., specific file types first), implement here.
                    this.session.style.widgets['link-origin-array-order'] = [...myorigin]; // Use spread to create a new array reference
                    console.log('UPDATED Global link-origin-array-order:', this.session.style.widgets['link-origin-array-order']);
                }
                // Ensure this link's origin uses the established global order if it matches the length
                // (setLinkVisibility will handle applying it finally)
                else if (myorigin.length === globalOrder.length) {
                    // If lengths match, we assume it's the same combination.
                    // No action needed here, setLinkVisibility will apply the global order.
                } else {
                    // This case (myorigin.length < globalOrder.length) might indicate an issue
                    // or a different combination. Log it for debugging if needed.
                    console.warn("Mismatched origin lengths during merge, global order might be incorrect.", myorigin, globalOrder);
                }
            }

            // Ensure new link keeps distance if already defined previously
            if (oldLink.hasDistance) {
                newLink.hasDistance = true;
                newLink['distance'] = oldLink['distance'];
                newLink.distanceOrigin = oldLink.distanceOrigin;
            }

            if (mergedDistanceOrigins.length > 0) {
                oldLink.distanceOrigins = mergedDistanceOrigins;
                newLink.distanceOrigins = mergedDistanceOrigins;
            }

            oldLink["origin"] = myorigin;
            newLink["origin"] = myorigin;
            // console.log("old link isL " + `${JSON.stringify(oldLink)} ${JSON.stringify(newLink)}`);

            // Only override if new isn't directed and old may be, and ensure its in the right direction
            if(oldLink.directed) {
                newLink.directed = true;
                newLink.source = oldLink.source;
                newLink.target = oldLink.target;
            }
            

            _.merge(oldLink, newLink);

            oldLink.origin = myorigin;
            this.setLinkAllOrigins(oldLink, myorigin);


            if(newLink["bidirectional"]){
                oldLink["bidirectional"] = true;
            }

            linkIsNew = 0;

        } else if (serv.temp.matrix[newLink.target][newLink.source]) {
            console.warn("This scope should be unreachable. If you're using this code, something's wrong.");
            const oldLink = matrix[newLink.target][newLink.source];
             // Ensure id is consistent during merge ---
             newLink.id = oldLink.id || id; // Prefer existing ID

            const origin = this.uniq(this.getLinkAllOrigins(newLink).concat(this.getLinkAllOrigins(oldLink)));
            if(origin.length > 1) {
                newLink.hasDistance = true;
            }
            Object.assign(oldLink, newLink, { origin: origin });
            this.setLinkAllOrigins(oldLink, origin);
            linkIsNew = 0;

        } else {

             // Assign stableId to the new link object ---
             newLink.id =  id; 

             if (newLink.hasDistance || newLink.origin.length > 1) {
                newLink = Object.assign({
                index: sdlinks.length,
                source: "",
                target: "",
                visible: false,
                cluster: 1,
                origin: [],
                hasDistance: true
                }, newLink);
            } else {
                newLink = Object.assign({
                index: sdlinks.length,
                source: "",
                target: "",
                visible: false,
                cluster: 1,
                origin: [],
                hasDistance: false
                }, newLink);
    
            }

               newLink.origin = this.getLinkAllOrigins(newLink);
               this.setLinkAllOrigins(newLink, newLink.origin);
               this.syncLinkDistanceOrigins(newLink);
               // Always add the new link without merging
               sdlinks.push(newLink);
               matrix[newLink.source][newLink.target] = newLink;
               matrix[newLink.target][newLink.source] = newLink;

               linkIsNew = 1;

        }


        if(!this.session.style.widgets['link-origin-array-order']){
            this.session.style.widgets['link-origin-array-order'] = [];
        }
        const newLinkAllOrigins = this.getLinkAllOrigins(newLink);
        if (newLinkAllOrigins.length > 1 && this.session.style.widgets['link-origin-array-order'].length === 0) {
            this.session.style.widgets['link-origin-array-order'] = [...newLinkAllOrigins];
        }

        const normalizedLink = matrix[newLink.source]?.[newLink.target] ?? matrix[newLink.target]?.[newLink.source];
        if (normalizedLink) {
            this.setLinkAllOrigins(normalizedLink, this.getLinkAllOrigins(normalizedLink));
            this.syncLinkDistanceOrigins(normalizedLink);
        }
        
        if((newLink.source === "MZ798055" && newLink.target === "MZ375596") || (newLink.source === "MZ375596" && newLink.target === "MZ798055")){
            console.log('new link 222: ', JSON.stringify(newLink));
        }

        this.invalidateThresholdAnalysisCache();

        return linkIsNew;

        // TODO Remove when not needed
        // this.session.data.linkFilteredValues = [...this.session.data.links];
        // return linkIsNew;
    };

    /**
     * Removes duplicate elements from an array.
     * @param {Array} a - The array to be processed.
     * @returns {Array} - The array containing only the unique elements of the input array `a`.
     */
    uniq(a: any) {
        const seen = {};
        const out = [];
        const len = a.length;
        let j = 0;
        for (let i = 0; i < len; i++) {
            const item = a[i];
            if (seen[item] !== 1) {
                seen[item] = 1;
                out[j++] = item;
            }
        }
        return out;
    }

    private normalizeLinkOrigins(origins: any): string[] {
        const originArray = Array.isArray(origins)
            ? origins
            : (origins === undefined || origins === null ? [] : [origins]);

        return this.uniq(
            originArray
                .map((origin: any) => typeof origin === 'string' ? origin : String(origin))
                .filter((origin: string) => origin.length > 0)
        );
    }

    private getLinkAllOrigins(link: any): string[] {
        const canonicalOrigins = this.normalizeLinkOrigins(link?._originAll);

        if (canonicalOrigins.length > 0) {
            return canonicalOrigins;
        }

        return this.normalizeLinkOrigins(link?.origin);
    }

    private setLinkAllOrigins(link: any, origins: any): string[] {
        const normalizedOrigins = this.normalizeLinkOrigins(origins);
        link._originAll = normalizedOrigins;
        return normalizedOrigins;
    }

    private orderLinkOriginsForDisplay(origins: any, globalOrder: any): string[] {
        const normalizedOrigins = this.normalizeLinkOrigins(origins);
        const normalizedOrder = this.normalizeLinkOrigins(globalOrder);

        if (normalizedOrigins.length < 2 || normalizedOrder.length < 2) {
            return normalizedOrigins;
        }

        const originSet = new Set(normalizedOrigins);
        const orderedOrigins = normalizedOrder.filter(origin => originSet.has(origin));
        const remainingOrigins = normalizedOrigins.filter(origin => !normalizedOrder.includes(origin));

        return orderedOrigins.concat(remainingOrigins);
    }

    getLinkDistanceOrigins(link: any): string[] {
        const explicitOrigins = Array.isArray(link?.distanceOrigins)
            ? link.distanceOrigins.filter((origin: any) => typeof origin === 'string' && origin.length > 0)
            : [];

        if (explicitOrigins.length > 0) {
            return this.uniq(explicitOrigins);
        }

        if (typeof link?.distanceOrigin === 'string' && link.distanceOrigin.length > 0) {
            return [link.distanceOrigin];
        }

        return [];
    }

    /**
     * Returns the value that should drive link coloring in the current view.
     * A stored genetic distance is not visually applicable when the link is
     * currently shown only because of a non-distance (for example,
     * epidemiological) origin. Importers also use distance 0 as a placeholder
     * for links that have no genetic distance at all, so those links must use
     * the missing-value color rather than the bottom of a continuous ramp.
     */
    getLinkColorValue(link: any, field: string): any {
        const value = link?.[field];
        if (String(field).toLowerCase() !== 'distance') {
            return value;
        }

        if (link?.hasDistance !== true) {
            return null;
        }

        const distanceOrigins = this.getLinkDistanceOrigins(link);
        if (distanceOrigins.length === 0) {
            // Preserve legacy distance links that predate explicit origin metadata.
            return value;
        }

        const visibleOrigins = this.normalizeLinkOrigins(link?.origin);
        const hasVisibleDistanceOrigin = visibleOrigins.some(origin =>
            this.isDistanceBackedOrigin(origin, distanceOrigins)
        );

        return hasVisibleDistanceOrigin ? value : null;
    }

    syncLinkDistanceOrigins(link: any): void {
        const distanceOrigins = this.getLinkDistanceOrigins(link);

        if (distanceOrigins.length > 0) {
            link.distanceOrigins = distanceOrigins;
            if (!link.distanceOrigin || !distanceOrigins.includes(link.distanceOrigin)) {
                link.distanceOrigin = distanceOrigins[0];
            }
            return;
        }

        delete link.distanceOrigins;
        if (!link.hasDistance) {
            delete link.distanceOrigin;
        }
    }

    private createDefaultNetworkSubsetFilterRule(): NetworkSubsetFilterRule {
        return {
            enabled: false,
            field: 'None',
            operator: 'equals',
            value: ''
        };
    }

    private createDefaultNetworkSubsetFilterState(): NetworkSubsetFilterState {
        return {
            node: this.createDefaultNetworkSubsetFilterRule(),
            link: this.createDefaultNetworkSubsetFilterRule()
        };
    }

    private normalizeNetworkSubsetFilterRule(
        rule?: NetworkSubsetFilterRule,
        target: 'node' | 'link' = 'node'
    ): NetworkSubsetFilterRule {
        const normalized = {
            ...this.createDefaultNetworkSubsetFilterRule(),
            ...(rule || {})
        };

        return this.isNetworkSubsetFilterFieldAllowed(target, normalized.field)
            ? normalized
            : this.createDefaultNetworkSubsetFilterRule();
    }

    isNetworkSubsetFilterFieldAllowed(target: 'node' | 'link', field: any): boolean {
        const normalizedField = String(field ?? '').trim().toLowerCase();
        const derivedFields = target === 'node'
            ? NETWORK_SUBSET_DERIVED_NODE_FIELDS
            : NETWORK_SUBSET_DERIVED_LINK_FIELDS;

        return !derivedFields.has(normalizedField);
    }

    ensureNetworkSubsetFilterState(): NetworkSubsetFilterState {
        if (!this.session.state) {
            (this.session as any).state = {
                timeStart: 0,
                timeEnd: new Date(),
                timeTarget: null
            };
        }

        const state = this.session.state as any;
        const existing = state.networkSubsetFilter || {};
        const normalized = {
            node: this.normalizeNetworkSubsetFilterRule(existing.node, 'node'),
            link: this.normalizeNetworkSubsetFilterRule(existing.link, 'link')
        };

        state.networkSubsetFilter = normalized;
        return normalized;
    }

    setNetworkSubsetFilterState(filter: NetworkSubsetFilterState, updateNetwork: boolean = true): void {
        if (!this.session.state) {
            (this.session as any).state = {
                timeStart: 0,
                timeEnd: new Date(),
                timeTarget: null
            };
        }

        (this.session.state as any).networkSubsetFilter = {
            node: this.normalizeNetworkSubsetFilterRule(filter?.node, 'node'),
            link: this.normalizeNetworkSubsetFilterRule(filter?.link, 'link')
        };

        if (updateNetwork) {
            this.updateNetworkAfterSubsetFilterChange();
        }
    }

    clearNetworkSubsetFilter(updateNetwork: boolean = true): void {
        this.setNetworkSubsetFilterState(this.createDefaultNetworkSubsetFilterState(), updateNetwork);
    }

    isNetworkSubsetFilterActive(): boolean {
        const filter = this.ensureNetworkSubsetFilterState();
        return this.isNetworkSubsetRuleActive(filter.node) || this.isNetworkSubsetRuleActive(filter.link);
    }

    getNetworkSubsetFilterLabel(): string {
        const filter = this.ensureNetworkSubsetFilterState();
        const parts = [];

        if (this.isNetworkSubsetRuleActive(filter.node)) {
            parts.push(`Nodes: ${filter.node.field} ${this.getNetworkSubsetOperatorLabel(filter.node.operator)} ${filter.node.value}`);
        }

        if (this.isNetworkSubsetRuleActive(filter.link)) {
            parts.push(`Links: ${filter.link.field} ${this.getNetworkSubsetOperatorLabel(filter.link.operator)} ${filter.link.value}`);
        }

        return parts.join('; ');
    }

    private getNetworkSubsetOperatorLabel(operator: string): string {
        switch (operator) {
            case 'notEquals':
                return 'does not equal';
            case 'startsWith':
                return 'starts with';
            case 'endsWith':
                return 'ends with';
            case 'lt':
                return '<';
            case 'lte':
                return '<=';
            case 'gt':
                return '>';
            case 'gte':
                return '>=';
            case 'in':
                return 'is in';
            case 'equals':
                return 'equals';
            case 'contains':
            default:
                return 'contains';
        }
    }

    private updateNetworkAfterSubsetFilterChange(): void {
        if (!this.session.data.nodes.length) {
            return;
        }

        this.updateNetworkVisuals(false, true);
    }

    private isNetworkSubsetRuleActive(rule?: NetworkSubsetFilterRule): boolean {
        const field = `${rule?.field ?? ''}`.trim();
        const value = rule?.value;
        const hasValue = value !== undefined && value !== null && `${value}`.trim() !== '';

        return Boolean(rule?.enabled) && field.length > 0 && field !== 'None' && hasValue;
    }

    private getNetworkSubsetNodeId(node: any): string {
        return String(node?._id ?? node?.id ?? '');
    }

    private getNetworkSubsetEndpointId(endpoint: any): string {
        if (endpoint && typeof endpoint === 'object') {
            return this.getNetworkSubsetEndpointId(
                endpoint._id ?? endpoint.id ?? endpoint.data?.id
            );
        }

        return endpoint === undefined || endpoint === null ? '' : String(endpoint);
    }
    private getNetworkSubsetLinkKey(link: any, index: number): string {
        return String(link?.id ?? link?.index ?? index);
    }

    private normalizeNetworkSubsetValue(value: any): string {
        if (value === undefined || value === null) {
            return '';
        }

        return String(value).trim();
    }

    private getNetworkSubsetFieldValues(value: any): string[] {
        if (Array.isArray(value)) {
            return value.map(item => this.normalizeNetworkSubsetValue(item));
        }

        return [this.normalizeNetworkSubsetValue(value)];
    }

    private networkSubsetValueMatches(rawValue: any, operator: string = 'contains', expectedValue: any): boolean {
        const expected = this.normalizeNetworkSubsetValue(expectedValue);
        const expectedLower = expected.toLowerCase();
        const rawValues = this.getNetworkSubsetFieldValues(rawValue);
        const rawLowerValues = rawValues.map(value => value.toLowerCase());

        switch (operator) {
            case 'equals':
                return rawLowerValues.some(value => value === expectedLower);
            case 'notEquals':
                return rawLowerValues.every(value => value !== expectedLower);
            case 'startsWith':
                return rawLowerValues.some(value => value.startsWith(expectedLower));
            case 'endsWith':
                return rawLowerValues.some(value => value.endsWith(expectedLower));
            case 'in': {
                const expectedValues = expectedLower
                    .split(',')
                    .map(value => value.trim())
                    .filter(value => value.length > 0);
                return rawLowerValues.some(value => expectedValues.includes(value));
            }
            case 'lt':
            case 'lte':
            case 'gt':
            case 'gte': {
                const expectedNumber = Number(expected);
                if (!Number.isFinite(expectedNumber)) {
                    return false;
                }

                return rawValues.some(value => {
                    if (value.trim().length === 0) {
                        return false;
                    }
                    const rawNumber = Number(value);
                    if (!Number.isFinite(rawNumber)) {
                        return false;
                    }

                    if (operator === 'lt') return rawNumber < expectedNumber;
                    if (operator === 'lte') return rawNumber <= expectedNumber;
                    if (operator === 'gt') return rawNumber > expectedNumber;
                    return rawNumber >= expectedNumber;
                });
            }
            case 'contains':
            default:
                return rawLowerValues.some(value => value.includes(expectedLower));
        }
    }

    getNetworkSubsetFieldValue(record: any, target: 'node' | 'link', field: string): any {
        if (target === 'link' && field === 'origin') {
            return this.getLinkAllOrigins(record);
        }

        return record?.[field];
    }

    private objectMatchesNetworkSubsetRule(
        record: any,
        rule?: NetworkSubsetFilterRule,
        target: 'node' | 'link' = 'node'
    ): boolean {
        if (!this.isNetworkSubsetRuleActive(rule)) {
            return true;
        }

        return this.networkSubsetValueMatches(
            this.getNetworkSubsetFieldValue(record, target, rule.field),
            rule.operator,
            rule.value
        );
    }

    private resolveNetworkSubsetFilter(): ResolvedNetworkSubsetFilter {
        const filter = this.ensureNetworkSubsetFilterState();
        const nodeRuleActive = this.isNetworkSubsetRuleActive(filter.node);
        const linkRuleActive = this.isNetworkSubsetRuleActive(filter.link);
        const active = nodeRuleActive || linkRuleActive;
        const nodes = this.session.data.nodes || [];
        const links = this.session.data.links || [];
        const visibleNodeIds = new Set<string>();
        const visibleLinkKeys = new Set<string>();
        const candidateNodeIds = new Set<string>();

        if (!active) {
            return {
                active: false,
                nodeRuleActive,
                linkRuleActive,
                visibleNodeIds,
                visibleLinkKeys
            };
        }

        nodes.forEach(node => {
            if (!nodeRuleActive || this.objectMatchesNetworkSubsetRule(node, filter.node, 'node')) {
                candidateNodeIds.add(this.getNetworkSubsetNodeId(node));
            }
        });

        links.forEach((link, index) => {
            const sourceId = this.getNetworkSubsetEndpointId(link.source);
            const targetId = this.getNetworkSubsetEndpointId(link.target);

            if (!candidateNodeIds.has(sourceId) || !candidateNodeIds.has(targetId)) {
                return;
            }

            if (linkRuleActive && !this.objectMatchesNetworkSubsetRule(link, filter.link, 'link')) {
                return;
            }

            visibleLinkKeys.add(this.getNetworkSubsetLinkKey(link, index));

            if (linkRuleActive) {
                visibleNodeIds.add(sourceId);
                visibleNodeIds.add(targetId);
            }
        });

        if (!linkRuleActive) {
            candidateNodeIds.forEach(nodeId => visibleNodeIds.add(nodeId));
        }

        return {
            active,
            nodeRuleActive,
            linkRuleActive,
            visibleNodeIds,
            visibleLinkKeys
        };
    }

    private nodePassesNetworkSubset(node: any, resolvedFilter: ResolvedNetworkSubsetFilter): boolean {
        return !resolvedFilter.active || resolvedFilter.visibleNodeIds.has(this.getNetworkSubsetNodeId(node));
    }

    private linkPassesNetworkSubset(link: any, index: number, resolvedFilter: ResolvedNetworkSubsetFilter): boolean {
        return !resolvedFilter.active || resolvedFilter.visibleLinkKeys.has(this.getNetworkSubsetLinkKey(link, index));
    }

    private getNetworkSubsetBaseNodes(nodes: any[] = this.session.data.nodeFilteredValues || []): any[] {
        const resolvedFilter = this.resolveNetworkSubsetFilter();

        if (!resolvedFilter.active) {
            return nodes;
        }

        return nodes.filter(node => this.nodePassesNetworkSubset(node, resolvedFilter));
    }

    private isDistanceBackedOrigin(originName: string, distanceOrigins: string[]): boolean {
        return distanceOrigins.some(distanceOrigin => {
            return Boolean(originName) && Boolean(distanceOrigin) && originName.includes(distanceOrigin);
        });
    }

    private rebuildLinkMatrix(): void {
        this.temp.matrix = [];

        this.session.data.links.forEach((link, index) => {
            link.index = index;

            if (!this.temp.matrix[link.source]) {
                this.temp.matrix[link.source] = {};
            }

            if (!this.temp.matrix[link.target]) {
                this.temp.matrix[link.target] = {};
            }

            this.temp.matrix[link.source][link.target] = link;
            this.temp.matrix[link.target][link.source] = link;
        });
    }

    private removeGeneticDistanceLinks(): void {
        const retainedLinks = this.session.data.links.filter((link) => {
            const distanceOrigins = this.getLinkDistanceOrigins(link);
            const hasGeneticDistance = distanceOrigins.includes('Genetic Distance');

            if (!hasGeneticDistance) {
                this.syncLinkDistanceOrigins(link);
                return true;
            }

            const remainingOrigins = Array.isArray(link.origin)
                ? link.origin.filter((origin: string) => origin !== 'Genetic Distance')
                : [];
            const remainingDistanceOrigins = distanceOrigins.filter(origin => origin !== 'Genetic Distance');

            if (remainingOrigins.length === 0) {
                return false;
            }

            link.origin = remainingOrigins;
            this.setLinkAllOrigins(link, remainingOrigins);

            if (remainingDistanceOrigins.length > 0) {
                link.distanceOrigins = remainingDistanceOrigins;
                link.distanceOrigin = remainingDistanceOrigins[0];
                link.hasDistance = true;
            } else {
                link.hasDistance = false;
                delete link.distanceOrigins;
                delete link.distanceOrigin;
                delete link.distance;
            }

            return true;
        });

        this.session.data.links = retainedLinks;
        this.rebuildLinkMatrix();
    }

    async recomputeSequenceDerivedLinksForCurrentMetric(): Promise<boolean> {
        if (!this.session.meta.anySequences) {
            return false;
        }

        const subset = this.session.data.nodes.filter(this.hasSeq);
        if (subset.length === 0) {
            return false;
        }

        subset.forEach((node: any) => {
            if (!node._seqInt && node.seq) {
                node._seqInt = tn93.toInts(node.seq);
            }
        });

        this.removeGeneticDistanceLinks();
        await this.computeLinks(subset);
        this.rebuildLinkMatrix();

        return true;
    }

    public getSelectedNode(nodes: any[]): any {
        return nodes.find(node => node.selected);
    }
    

    getColorByIndex( index : number ) {

        let variable = this.session.style.widgets['node-color-variable'];
        let color = this.session.style.widgets['node-color'];


        if (variable == 'None') {

            return color;

        } else {

            return this.temp.style.nodeColorMap( this.session.data.nodes[index][variable]);

        }
    }

    public convertToGraphDataArray(microbeData: any): GraphData {

        console.log('--- TWOD convertToGraphDataArray called');
        const nodes = microbeData.nodes.map((node) => ({
          ...node, // Spread existing properties
          id: node._id, // Ensure the id property is set correctly
          group: node.isCollapsedAggregate ? node.group : node.cluster,
          color: node.color ?? (Number.isInteger(node.index) && node.index >= 0
            ? this.getColorByIndex(node.index)
            : this.session.style.widgets['node-color']), // Add or override the color property
          label: (this.session.style.widgets['node-label-variable'] === 'None') ? '' : node.label, // Ensure label is defined
            nodeSize: node.nodeSize ?? 20, // Default node size
            borderWidth: node.borderWidth ?? this.session.style.widgets['node-border-width'] ?? 1 // Default border width
        }));
      
        const links = microbeData.links.map((link, i) => ({
          ...link, // Spread existing properties
          id : link.id, //'edge-' + i, // If 
          source: link.source, // Ensure source is correctly set
          target: link.target, // Ensure target is correctly set
          group: link.cluster ?? null, // Ensure group is set, default to null if undefined
          chapter: link.distance ? link.distance.toString() : null, // Convert distance to string for chapter
          linkWidth: 1,
          label: link.label ?? '', // Ensure label is defined
          borderWidth: link.borderWidth ?? 1 // Default border width for links
        }));

        if (this.debugMode) {
            console.log('--- TWOD convertToGraphDataArray end, ', links);
        }

      
        return {
          nodes,
          links
        };
      }
      

    /**
     * I think this function allows users to import an svg image into MT. Not sure if it currently works.
     * @param svg 
     */
    processSVG(svg: any) {
        const nodes = [];

        const $xml: any = document.getElementById(svg);
        if ($xml.find('#edges').length) {
            $xml.find('#nodes circle').each((i, node) => {
                const $node: any = document.getElementById(node);
                const gephid = $node.attr('class');
                nodes.push(gephid);
                this.addNode(
                    {
                        id: gephid + '',
                        color: $node.attr('fill'),
                        size: parseFloat($node.attr('r')),
                        origin: ['Scraped Gephi SVG']
                    },
                    false
                );
            });
            this.session.data.nodeFields.push('color');
            this.session.data.nodeFields.push('size');
            $xml.find('#edges path').each((i, link) => {
                const $link = $(link);
                const coords = $link.attr('class').split(' ');
                const base = {
                    source: coords[0] + '',
                    target: coords[1] + '',
                    color: $link.attr('stroke'),
                    origin: ['Scraped MicrobeTrace SVG']
                };
                base[this.session.style.widgets['default-distance-metric']] = 0;
                this.addLink(base, true);
            });
            this.session.data.linkFields.push('color');
        } else {
            $xml.find('.nodes g').each((i, node) => {
                nodes.push(
                    $(node)
                        .attr('transform')
                        .slice(10, -1)
                        .split(',')
                        .map(parseFloat)
                );
                this.addNode(
                    {
                        id: i + '',
                        origin: ['Scraped SVG']
                    },
                    false
                );
            });
            $xml.find('line').each((i, link) => {
                const $l: any = document.getElementById(link);
                const source = nodes.findIndex(d => {
                    return (
                        Math.abs(d[0] - parseFloat($l.attr('x1'))) < 0.0001 &&
                        Math.abs(d[1] - parseFloat($l.attr('y1'))) < 0.0001
                    );
                });
                const target = nodes.findIndex(d => {
                    return (
                        Math.abs(d[0] - parseFloat($l.attr('x2'))) < 0.0001 &&
                        Math.abs(d[1] - parseFloat($l.attr('y2'))) < 0.0001
                    );
                });
                if (source < 0 || target < 0) return;
                const base = {
                    source: source + '',
                    target: target + '',
                    origin: ['Scraped SVG']
                };
                base[this.session.style.widgets['default-distance-metric']] = 0;
                this.addLink(base, true);
            });
        }
        this.runHamsters();
    };

    /**
     * Loads JSON, MicrobeTrace, or HivTrace files into MicrobeTrace
     * @param json 
     * @param {string} extension file extension such as json, hivtrace, or microbetrace
     */
    processJSON(json: any, extension: string) {
        if(this.debugMode) {
            console.log("Trying to process JSON file");
        }
        let data;
        try {
            if(json.result) {
                data = JSON.parse(json.result);
            } else {
                data = JSON.parse(json);
            }
        } catch (error) {

            // abp.notify.error(
            //     'File Not Recognized! Are you certain this is a MicrobeTrace Session or HIV-TRACE Output File?'
            // );
            console.error(error);
            return;
        }
        if (extension == 'microbetrace') {
            this.session = this.sessionSkeleton();

            return this.applySession(data);
        } else {
            if (data.meta && data.tree) {
              // this.applyAuspice(data);
            } else {
              if (data.version) {
                  this.applyGHOST(data);
              } else {
                console.log("Trying to load HIVTrace file");
                  this.applyHIVTrace(data);
              }
           }
        }

    };

    /**
     * Updates commonService.session with information from stashObject. Variables updated include data, files, state, style, and layout.
     */
    async applySession(stashObject: StashObjects) {
        //If anything here seems eccentric, assume it's to maintain compatibility with
        //session files from older versions of MicrobeTrace.
        this.beginDataLoad();
        $(".files-launch-action, #launch").prop("disabled", true);

         // Set to false to indicate that the network is not fully loaded  as new network is launching
        this.session.network.isFullyLoaded = false;

        // launching new network, so set network rendered to false to start loading modal
        this.store.setNetworkRendered(false);
        this.store.setSettingsLoaded(false);

        console.log('applySession - temp:', this.temp);

        // $(document).trigger("stop-force-simulation"); // stop previous network ticks so previous polygon won't show up
        // $(document).off('.2d');

        if(this.debugMode) {
            console.log('applying session:', stashObject);
        }

        if(stashObject.session) {

        } else {
            stashObject = {
                tabs : [{
                    label: 'Files',
                    templateRef: null,
                    tabTitle: 'Files',
                    isActive: true,
                    componentRef: null
                }],
                session: stashObject
            }
        }

        const oldSession = stashObject.session;
        const savedTabs = Array.isArray(stashObject.tabs) ? stashObject.tabs : [];

        const normalizedDefaultView = this.normalizeViewName(oldSession?.style?.widgets?.['default-view']);
        if (normalizedDefaultView && oldSession?.style?.widgets) {
            oldSession.style.widgets['default-view'] = normalizedDefaultView;
        }

        const savedDashboardLayout = stashObject.dashboardLayout ?? oldSession?.dashboardLayout;
        const normalizedDashboardLayout = this.normalizeDashboardLayout(savedDashboardLayout);

        this.pendingDashboardRestore = normalizedDashboardLayout?.root
            ? {
                dashboardLayout: normalizedDashboardLayout,
                tabs: savedTabs,
                dashboardState: stashObject.dashboardState ?? oldSession?.dashboardState,
            }
            : this.buildLegacyDashboardRestoreState(oldSession, savedTabs);

        console.log('this.temp: ', this.temp);
        this.temp.matrix = [];
        this.session.files = oldSession.files;
        this.session.analysis = Object.assign(
            {},
            this.sessionSkeleton().analysis,
            oldSession.analysis || {}
        );
        this.session.state = Object.assign({},
            this.sessionSkeleton().state,
            oldSession.state || {}
        );
        this.ensureNetworkSubsetFilterState();
        this.session.style = oldSession.style;
        this.ensureVariableColorAssignmentState('node', this.session.style);
        this.ensureVariableColorAssignmentState('link', this.session.style);
        this.ensureVariableColorScaleState(this.session.style, true);

        if (oldSession.meta?.rendererViewState) {
            (this.session.meta as any).rendererViewState = oldSession.meta.rendererViewState;
        }
        (this.session.meta as any).threeDViewState = normalizeThreeDViewState(oldSession.meta?.threeDViewState);
        this.session.meta.startTime = Date.now();


        if(oldSession.layout) {
            this.session.layout = oldSession.layout;
        }

        console.log('applySession called 2');
        // layout.root.removeChild(layout.root.contentItems[0]);

        const nodes = oldSession.data.nodes,
            links = oldSession.data.links,
            n = nodes.length,
            m = links.length;

        for (let i = 0; i < n; i++) this.addNode(nodes[i]);
        for (let j = 0; j < m; j++) {
            // Add distance property for files saved prior to distance visibility fix
            if ((links[j].origin).includes('Genetic Distance')) {
                links[j].hasDistance = true;
                links[j].distanceOrigin = 'Genetic Distance';
            } else if (links[j].distance && links[j].distance > 0) {
                links[j].hasDistance = true;
            }
            this.addLink(links[j]);
        }
        // for (let j = 0; j < m; j++) this.addLink(links[j]);
        ['nodeFields', 'linkFields', 'clusterFields', 'nodeExclusions'].forEach(v => {
            if (oldSession.data[v]) this.session.data[v] = this.uniq(this.session.data[v].concat(oldSession.data[v]));
        });

        if (typeof oldSession.data?.newickString === 'string') {
            this.session.data.newickString = oldSession.data.newickString;
        }
        if (oldSession.data?.phylogeneticBootstrap) {
            this.session.data.phylogeneticBootstrap = oldSession.data.phylogeneticBootstrap;
        }
        if (typeof oldSession.data?.newickSource === 'string') {
            this.session.data.newickSource = oldSession.data.newickSource;
        }
        if (oldSession.data?.tree) {
            this.session.data.tree = oldSession.data.tree;
        }
        if (oldSession.data?.auspiceMapData) {
            this.setAuspiceMapData(oldSession.data.auspiceMapData);
        }

        // TODO: See about this process data functionality.  DO we need this?
        const savedUncertaintyLayer = oldSession.data?.uncertainty;
        this.processData();

        if (oldSession.network) this.session.network = oldSession.network;

        this.session.network.initialLoad = true;
        this.session.network.launched = true;

        // Set to false to indicate that the network is not fully loaded  as new network is launching
        this.session.network.isFullyLoaded = false;

        if (oldSession.data?.geoJSONLayerName || oldSession.data?.geoJSON) {
            this.session.data['geoJSON'] = oldSession.data.geoJSON;
            this.session.data['geoJSONLayerName'] = oldSession.data.geoJSONLayerName || '';
        }

        if (oldSession.data?.floorplanImageLayerName || oldSession.data?.floorplanImage) {
            this.session.data['floorplanImage'] = oldSession.data.floorplanImage;
            this.session.data['floorplanImageLayerName'] = oldSession.data.floorplanImageLayerName || '';
            this.session.data['floorplanImageBounds'] = oldSession.data.floorplanImageBounds || null;
            this.session.data['floorplanImageWidth'] = oldSession.data.floorplanImageWidth || null;
            this.session.data['floorplanImageHeight'] = oldSession.data.floorplanImageHeight || null;
        }

        this.session.data['floorplanBackgroundBaseLayerState'] = oldSession.data?.floorplanBackgroundBaseLayerState || null;

        this.session.data['floorplanBoundaryField'] = oldSession.data.floorplanBoundaryField || 'None';
        this.session.data['floorplanBoundaries'] = Array.isArray(oldSession.data.floorplanBoundaries)
            ? oldSession.data.floorplanBoundaries
            : [];

        // Previous versions of MT could store jQuery events instead of color strings.
        // Node color history is now nested by variable, so sanitize its leaf values.
        if (!this.session.style.nodeColorsTableHistory
            || typeof this.session.style.nodeColorsTableHistory !== 'object'
            || Array.isArray(this.session.style.nodeColorsTableHistory)) {
            this.session.style.nodeColorsTableHistory = {};
        }
        Object.keys(this.session.style.nodeColorsTableHistory).forEach(key => {
            const historyEntry = this.session.style.nodeColorsTableHistory[key];
            if (historyEntry && typeof historyEntry === 'object' && !Array.isArray(historyEntry)) {
                Object.keys(historyEntry).forEach(value => {
                    if (typeof historyEntry[value] !== 'string') {
                        historyEntry[value] = '#000000';
                    }
                });
            } else if (historyEntry !== null && typeof historyEntry === 'object') {
                this.session.style.nodeColorsTableHistory[key] = '#000000';
            }
        })

        if (!this.session.style.linkColorsTableHistory) {
            this.session.style.linkColorsTableHistory = {};
        }
        Object.keys(this.session.style.linkColorsTableHistory).forEach(key => {
            if (typeof this.session.style.linkColorsTableHistory[key] == 'object') {
                this.session.style.linkColorsTableHistory[key] = "#000000";
            }
        })

        this.applyStyle(this.session.style);

        console.log('applySession end');

        // TODO: Review if this is necessary
        // if (!links[0]['distance']) {
        //     if (links[0]['tn93']) {
        //         this.session.style.widgets['link-sort-variable'] = 'tn93';
        //     } else {
        //         this.session.style.widgets['link-sort-variable'] = 'snps';
        //     }
        // }
        this.finishUp();
        if (savedUncertaintyLayer?.version === UNCERTAINTY_LAYER_VERSION) {
            // Session/style restoration can publish synchronous updates while
            // finishUp prepares legacy views. Restore the serialized evidence
            // sidecar last so source-era states (for example a sequence that
            // was missing before gap padding) remain authoritative.
            this.session.data.uncertainty = savedUncertaintyLayer;
        }

    };

    /**
     * XXXXX Review if function is necessary XXXXX
     * Sets session.data.nodeFilteredValues = session.data.nodes
     * TODO:: DO WE NEED NODE FILTERED VALUES?
     */
    processData() {
        let nodes = this.session.data.nodes;
        if(this.debugMode) {
            console.log('processing data: ', nodes);
        }

        this.session.data.nodeFilteredValues = nodes;
        this.refreshUncertaintyMissingnessLayer();

        // TODO:: DO WE NEED THIS
        //Add links for nodes with no edges
        // this.uniqueNodes.forEach(x => {
        //     this.commonService.addLink(Object.assign({
        //         source: '' + x,
        //         target: '' + x,
        //         origin: origin,
        //         visible: true,
        //         distance: 0,
        //     }, 'generated'));
        // })
    }

    public refreshUncertaintyMissingnessLayer(): void {
        this.session.data.uncertainty = buildUncertaintyMissingnessLayer(
            this.session.data.nodes,
            this.session.data.nodeFields,
            this.session.data.links,
            this.session.data.linkFields
        );
    }

    public getEvidenceFieldState(
        scope: EvidenceScope,
        record: any,
        baseField: string
    ): EvidenceFieldState | null {
        return getEvidenceFieldState(this.session.data.uncertainty, scope, record, baseField);
    }

    public getEvidenceValueStateLabel(
        scope: EvidenceScope,
        record: any,
        baseField: string
    ): string {
        const fieldState = this.getEvidenceFieldState(scope, record, baseField);
        return fieldState ? describeEvidenceValueState(fieldState.valueState) : '';
    }

    /**
     * Updates session.style with information from style object parameter, also updated Link Color Map, Node Color Map, and Polygon Color Map Functions
     */
    applyStyle(style) {
        if(this.debugMode) {
            console.log('---- applying style: ', style);
        }
        const sourceWidgets = style?.widgets || {};
        const hasExplicitLinkOpacityOverride = Object.prototype.hasOwnProperty.call(
            sourceWidgets,
            'link-opacity-override-enabled'
        );
        const legacyLinkOpacityValue = Number(sourceWidgets['link-opacity']);
        const legacyLinkOpacityOverride = !hasExplicitLinkOpacityOverride
            && Number.isFinite(legacyLinkOpacityValue)
            && legacyLinkOpacityValue !== 0;
        this.ensureVariableColorAssignmentState('node', style);
        this.ensureVariableColorAssignmentState('link', style);
        this.ensureVariableColorScaleState(style, true);
        this.session.style = style;
        this.session.style.widgets = Object.assign({},
            this.defaultWidgets(),
            style.widgets
        );
        if (legacyLinkOpacityOverride) {
            // Sessions written before the explicit flag only changed the
            // non-zero slider value when the user requested a global alpha.
            this.session.style.widgets['link-opacity-override-enabled'] = true;
        } else if (!hasExplicitLinkOpacityOverride) {
            // Legacy sessions used zero as the untouched slider value even
            // though their links rendered fully opaque. Normalize that old
            // sentinel so the control reflects the rendered network.
            this.session.style.widgets['link-opacity'] = 1;
        }

        // if(this.debugMode) {
            console.log('creating link/node/polygon colorMap style: ', style);
        // }
        this.createLinkColorMap();
        this.createNodeColorMap();
        this.createPolygonColorMap();

        // finds id s in template/html where id=widget name, updated the value to the new value in the style file
        // let $id = null;
        // for (let id in this.session.style.widgets) {
        //     $id = $("#" + id);
        //     if ($id.length > 0) {
        //         if (this.includes(["radio", "checkbox"], ($id[0].type))) {
        //             if (this.session.style.widgets[id]) $id.trigger("click");
        //         } else {
        //             if (id == 'default-distance-metric') {
        //                 $id.val(this.session.style.widgets[id].toLowerCase());
        //                 $("#" + id+'2').val(this.session.style.widgets[id].toLowerCase());
        //             } else {
        //                 $id.val(this.session.style.widgets[id]);
        //             }                    
        //         }
        //     }
        // }
        console.log('--- applyStyle called');

        this.onStyleFileApplied();

        if(this.debugMode) {
            console.log('---- Apply Style File Done');
        }

        // TODO: See if this is needed
        // this.visuals.microbeTrace.homepageTabs.forEach(tab => {
        //     if (tab.componentRef && tab.componentRef.instance.updateVisualization) {
        //         tab.componentRef.instance.applyStyleFileSettings();
        //     }
        // })
        // Need session applied variable since this will break restoring full microbe trace file vs loading a style file
        // if (!sessionApplied) {
        // // Trigger global style updates
        // $("#node-color-variable").trigger("change");
        // $("#node-color-border").trigger("change");
        // $("#link-color-variable").trigger("change");
        // $("#selected-color").trigger("change");
        // $("#background-color").trigger("change");

        // // 2d Network Specific
        // $('#node-radius-variable').trigger("change");
        // $('#node-symbol-variable').trigger("change");
        // $('#node-label-variable').trigger("change");
        // } else {
        // sessionApplied = false;
        // }
    };

    applyHIVTrace(hivtrace) {
      console.log("Running applyHIVTrace");
        this.resetData();
        this.session.meta.startTime = Date.now();
        const normalized = normalizeHIVTraceNetwork(hivtrace);
        normalized.nodes.forEach(node => {
          const patientAttributes = node.patient_attributes
            && typeof node.patient_attributes === 'object'
            && !Array.isArray(node.patient_attributes)
              ? JSON.parse(JSON.stringify(node.patient_attributes))
              : {};
          const nodeMetadata = Object.keys(node).reduce((metadata, key) => {
            if (key !== 'id' && key !== 'patient_attributes') {
              metadata[key] = node[key];
            }
            return metadata;
          }, {});
          const newNode = Object.assign({}, nodeMetadata, patientAttributes, {
            _id: '' + node.id,
            origin: ["HIVTRACE Import"]
          });

          Object.keys(newNode).forEach(key => {
            if (key !== 'id' && key !== '_id' && key !== 'origin'
                && !this.session.data.nodeFields.includes(key)) {
              this.session.data.nodeFields.push(key);
            }
          });
          this.addNode(newNode, false);
        });
        this.processData();
        let n = normalized.edges.length;
        let metric = this.session.style.widgets['default-distance-metric'];
        for (let i = 0; i < n; i++) {
            const link = normalized.edges[i];
            const newLink = {
                source: "" + link.sequences[0],
                target: "" + link.sequences[1],
                origin: ["HIVTRACE Import"],
                visible: true,
                directed: Boolean(link.directed)
            };
            newLink[metric] = parseFloat(link.length);
            newLink["distance"] = newLink[metric];
            this.addLink(newLink, false);
        }
        this.session.data.linkFields.push(metric);
        this.runHamsters();
    };

    applyGHOST(ghost) {
        this.session = this.sessionSkeleton();
        this.session.meta.startTime = Date.now();
        ghost["samples"].forEach(node => {
            const newNode = JSON.parse(JSON.stringify(node));
            newNode.origin = ["GHOST Import"];
            newNode.genotypes = JSON.stringify(newNode.genotypes);
            newNode._id = "" + newNode._id;
            this.addNode(newNode, false);
        });
        ["genotypes", "group", "_id", "name"].forEach(key => {
            if (!this.session.data.nodeFields.includes(key)) {
                this.session.data.nodeFields.push(key);
            }
        });
        const links = ghost["links"];
        const n = links.length;
        for (let i = 0; i < n; i++) {
            const link = links[i];
            const newLink = Object.assign({}, link, {
                source: "" + link.source,
                target: "" + link.target,
                distance: parseFloat(link.dist),
                origin: ["GHOST Import"],
                visible: true
            });
            this.addLink(newLink, false);
        }
        [
            "density",
            "dist",
            "shared",
            "src_genotype",
            "src_haps",
            "tgt_genotype",
            "tgt_haps"
        ].forEach(key => {
            if (!this.session.data.linkFields.includes(key))
                this.session.data.linkFields.push(key);
        });
        this.runHamsters();
    };

    getURL(): string {
        const params = new URLSearchParams(window.location.search);
        return params.get('url');
    }

    applyAuspice(auspice) {
      return new Promise(resolve => {
        const auspiceHandler = new AuspiceHandler(this);
        const auspiceData = auspiceHandler.run(auspice);
        resolve(auspiceData);
      });
    };

    openAuspiceUrl(url) {
      
      return new Promise(resolve => {
        let auspiceDataHolder = {};
        this.http.get(url).subscribe((data: Object) => {
          auspiceDataHolder = {
            tree: data["tree"],
            meta: data["meta"],
            version: data["version"],
          };
          // const auspiceHandler = new AuspiceHandler(this);
          // const auspiceData = auspiceHandler.run(auspiceDataHolder);
          resolve(auspiceDataHolder);
        });
      });
      this._debouncedUpdateNetworkVisuals();
      this.updateStatistics();
    };

    /**
     * Decodes the given `x` using the utf-8 TextDecoder object.
     * @param {ArrayBuffer} x - The data to be decoded.
     * @returns {string} - The decoded string.
     */
    decode(x) {
        return this.decoder.decode(x);
    };

   /**
 * Asynchronously parses fasta text on another thread to generate an array of nodes with id and seq
 * @param {string} text fasta string
 * @returns {Promise<Array>} A Promise that resolves to an array of nodes with id and seq.
 */
parseFASTA(text): Promise<any> {
    return new Promise(resolve => {
      const fastaWorker = this.computer.getParseFastaWorker();
      fastaWorker.postMessage({ data: text });
      
      const sub = fastaWorker.onmessage().subscribe((response) => {
        let nodes = JSON.parse(this.decode(new Uint8Array(response.data.nodes)));
        if (this.debugMode) {
          console.log("FASTA Transit time: ", (Date.now() - response.data.start).toLocaleString(), "ms");
        }
        resolve(nodes);
        fastaWorker.terminate();
        sub.unsubscribe();
      });
    });
  }
  

    private fromWorker(worker: Worker): Observable<MessageEvent<any>> {
        return new Observable(observer => {
          const messageHandler = (event: MessageEvent<any>) => observer.next(event);
          const errorHandler = (error: ErrorEvent) => observer.error(error);
      
          worker.addEventListener('message', messageHandler);
          worker.addEventListener('error', errorHandler);
      
          // Cleanup function
          return () => {
            worker.removeEventListener('message', messageHandler);
            worker.removeEventListener('error', errorHandler);
            worker.terminate();
          };
        });
      }

    /**
     * Asynchronously parses csv matrix file content and adds nodes and links to session.data
     * @param {string} file content from csv matrix file
     * @returns {Promise} A Promise that resolves to an object with {numberOfNodesAdded, numberOfLinksAdded, totalNumberofNodes, totalNumberofLinks}
    parseCSVMatrix(file) {
        return new Promise((resolve, reject) => {
            let check = this.session.files.length > 1;
            const origin = [file.name];
            let nn = 0, nl = 0;        
    
            // ✅ Create a New Worker Before Use
            let compute_parse_csv_matrixWorker = this.computer.getParseCsvMatrixWorker(); //new Worker(new URL('../workers/parse-csv-matrix.worker.js', import.meta.url));
    
            compute_parse_csv_matrixWorker.postMessage(file.contents);
    
            // Convert worker messages to Observable
            const workerObservable = this.fromWorker(this.computer.compute_parse_csv_matrixWorker);
    
            const sub = workerObservable.subscribe({
                next: (response: MessageEvent<any>) => {
                    const data = JSON.parse(
                        this.decode(new Uint8Array(response.data.data))
                    );
                    console.log(
                        'CSV Matrix Transit time:',
                        (Date.now() - response.data.start).toLocaleString(),
                        'ms'
                    );              
    
                    const start = Date.now();
                    const nodes = data.nodes;
                    const tn = nodes.length;
                    for (let i = 0; i < tn; i++) {
                        nn += this.addNode(
                            {
                                _id: this.filterXSS(nodes[i]),
                                origin: origin,
                            },
                            check
                        );
                    }
                    const links = data.links;
                    const tl = links.length;
                    for (let j = 0; j < tl; j++) {
                        nl += this.addLink(
                            Object.assign(links[j], {
                                origin: origin,
                                hasDistance: true,
                                distanceOrigin: origin,
                            }),
                            check
                        );
                    }
    
                    console.log(
                        'CSV Matrix Merge time:',
                        (Date.now() - start).toLocaleString(),
                        'ms'
                    );             
    
                    resolve({ nn, nl, tn, tl });
    
                    // ✅ Terminate Worker After Processing
                    this.computer.compute_parse_csv_matrixWorker.terminate();
    
                    // ✅ Reinitialize Worker for Next Dataset
                    setTimeout(() => {
                        compute_parse_csv_matrixWorker = this.computer.getParseCsvMatrixWorker();
                        console.log("Worker reinitialized for next dataset.");
                    }, 100);
    
                    sub.unsubscribe();
                },
                error: (err: ErrorEvent) => {
                    console.error('Worker error:', err);
                    reject(err);
    
                    // ✅ Ensure Worker Terminates on Error
                    this.computer.compute_parse_csv_matrixWorker.terminate();
                    sub.unsubscribe();
    
                    // ✅ Reinitialize Worker on Error
                    setTimeout(() => {
                        compute_parse_csv_matrixWorker = this.computer.getParseCsvMatrixWorker();
                        console.log("Worker reinitialized after error.");
                    }, 100);
                }
            });
        });
    };
     */

    /**
     * XXXXX function not currently called XXXXX
     * @param auspiceData 
     * @returns 
     */
    auspiceCallBack(auspiceData) {
        this.clearData();
        this.session = this.sessionSkeleton();
        this.session.meta.startTime = Date.now();
        this.session.data.tree = auspiceData['tree'];
        this.session.data.newickString = auspiceData['newick'];
        this.session.data.newickSource = 'auspice';
        let nodeCount = 0;
        auspiceData['nodes'].forEach(node => {
            if (!/NODE0*/.exec(node.id)) {
            const nodeKeys = Object.keys(node);
            nodeKeys.forEach( key => {
                if (this.session.data.nodeFields.indexOf(key) === -1) {
                this.session.data.nodeFields.push(key);
                }
                if (! Object.prototype.hasOwnProperty.call(node, 'origin') ) {
                node.origin = [];
                }
                nodeCount += this.addNode(node, true);
            });
            }
        });
        let linkCount = 0;
        auspiceData['links'].forEach(link => {
            linkCount += this.addLink(link, true);
        });
        this.runHamsters();
        // this.showMessage(` - Parsed ${nodeCount} New Nodes and ${linkCount} new Links from Auspice file.`);
        this.processData();
        return nodeCount;
    };

    // Align function using a fresh align worker
align(params): Promise<any> {
    return new Promise(resolve => {
      if (params.aligner === "none") {
        return resolve(params.nodes);
      }
      const n = params.nodes.length;
      const referenceLength = params.reference.length;
      
      // Get a fresh align worker.
      const alignWorker = this.computer.getAlignWorker();
      alignWorker.postMessage(params);
      
      const sub = alignWorker.onmessage().subscribe((response) => {
        let subset = JSON.parse(this.decode(new Uint8Array(response.data.nodes)));
        console.log("Alignment transit time: ", (Date.now() - response.data.start).toLocaleString(), "ms");
        const start = Date.now();
        let minPadding = Infinity;
        let d = null;
        for (let i = 0; i < n; i++) {
          d = subset[i];
          if (!d._seq) d._seq = "";
          if (minPadding > d._padding) minPadding = d._padding;
        }
        for (let j = 0; j < n; j++) {
          d = subset[j];
          d._seq = "-".repeat(d._padding - minPadding) + d._seq;
          if (d._seq.length > referenceLength) {
            d._seq = d._seq.substring(0, referenceLength);
          } else {
            d._seq = d._seq.padEnd(referenceLength, "-");
          }
        }
        this.session.data.nodeFields.push('_score', '_padding', '_cigar');
        console.log("Alignment Padding time: ", (Date.now() - start).toLocaleString(), "ms");
        resolve(subset);
        
        // Terminate the worker and unsubscribe.
        alignWorker.terminate();
        sub.unsubscribe();
      });
    });
  }
  
  
  // Compute consensus using a fresh consensus worker
  computeConsensus(nodes = null): Promise<any> {
    if (!nodes) {
      nodes = this.session.data.nodes.filter(d => d.seq);
    }
    return new Promise(resolve => {
      const requestStart = Date.now();
      const consensusWorker = this.computer.getConsensusWorker();
      consensusWorker.postMessage({ data: nodes });
      
      const sub = consensusWorker.onmessage().subscribe((response) => {
        const responseReceivedAt = Date.now();
        if (this.debugMode) {
          console.log("Consensus Transit time: ", (responseReceivedAt - response.data.start).toLocaleString(), "ms");
        }
        const consensus = this.decode(new Uint8Array(response.data.consensus));
        this.recordPerformanceDuration('sequence', 'computeConsensus', responseReceivedAt - requestStart, {
          sequences: nodes.length,
          sequenceLength: consensus.length,
          ...this.buildWorkerTimingExtra(response.data, requestStart, responseReceivedAt)
        });
        resolve(consensus);
        consensusWorker.terminate();
        sub.unsubscribe();
      });
    });
  }
  
  
  // Compute ambiguity counts using a fresh ambiguity counts worker
  computeAmbiguityCounts(): Promise<void> {
    return new Promise(resolve => {
      const requestStart = Date.now();
      let nodes = this.session.data.nodes;
      let subset = nodes.filter(d => d.seq);
      const subsetLength = subset.length;
      
      const ambiguityWorker = this.computer.getAmbiguityCountsWorker();
      ambiguityWorker.postMessage(subset);
      
      const sub = ambiguityWorker.onmessage().subscribe((response) => {
        const responseReceivedAt = Date.now();
        console.log("Ambiguity Count Transit time: ", (responseReceivedAt - response.data.start).toLocaleString(), "ms");
        const start = Date.now();
        const dists = new Float32Array(response.data.counts);
        for (let j = 0; j < subsetLength; j++) {
          nodes[subset[j].index]._ambiguity = dists[j];
        }
        this.session.data.nodeFields.push('_ambiguity');
        console.log("Ambiguity Count Merge time: ", (Date.now() - start).toLocaleString(), "ms");
        this.recordPerformanceDuration('sequence', 'computeAmbiguityCounts', Date.now() - requestStart, {
          sequences: subsetLength,
          mergeDurationMs: Date.now() - start,
          ...this.buildWorkerTimingExtra(response.data, requestStart, responseReceivedAt)
        });
        resolve();
        ambiguityWorker.terminate();
        sub.unsubscribe();
      });
    });
  }
  
  
  // Compute consensus distances using a fresh consensus worker
  computeConsensusDistances(): Promise<void> {
    return new Promise(resolve => {
      const requestStart = Date.now();
      let nodes = this.session.data.nodes;
      let nodesLength = nodes.length;
      let subset = [];
      for (let i = 0; i < nodesLength; i++) {
        const node = nodes[i];
        if (node.seq) {
          subset.push({ index: i, seq: node.seq });
        } else {
          subset.push({ index: i, seq: "" });
        }
      }
      let subsetLength = subset.length;
      const consensusWorker = this.computer.getConsensusWorker();
      consensusWorker.postMessage({
        data: {
          consensus: this.session.data['consensus'],
          subset: subset,
          start: requestStart
        }
      });
      const sub = consensusWorker.onmessage().subscribe((response) => {
        const responseReceivedAt = Date.now();
        const dists = new Uint16Array(response.data.dists);
        console.log("Consensus Difference Transit time: ", (responseReceivedAt - response.data.start).toLocaleString(), "ms");
        const mergeStart = Date.now();
        for (let j = 0; j < subsetLength; j++) {
          nodes[subset[j].index]._diff = dists[j];
        }
        this.session.data.nodeFields.push('_diff');
        console.log("Consensus Difference Merge time: ", (Date.now() - mergeStart).toLocaleString(), "ms");
        this.recordPerformanceDuration('sequence', 'computeConsensusDistances', Date.now() - requestStart, {
          nodes: nodesLength,
          sequences: subsetLength,
          mergeDurationMs: Date.now() - mergeStart,
          ...this.buildWorkerTimingExtra(response.data, requestStart, responseReceivedAt)
        });
        resolve();
        consensusWorker.terminate();
        sub.unsubscribe();
      });
    });
  }
  
  
  private getSequencePairwiseLinkGuardrails(): SequencePairwiseLinkGuardrails {
    const overrides = (this.session?.meta as any)?.guardrails || {};
    const warningThreshold = Number(overrides.sequencePairwiseLinkWarningThreshold);
    const hardLimit = Number(overrides.sequencePairwiseLinkHardLimit);

    return {
      warningThreshold: Number.isFinite(warningThreshold) && warningThreshold > 0
        ? warningThreshold
        : DEFAULT_SEQUENCE_PAIRWISE_LINK_WARNING_THRESHOLD,
      hardLimit: Number.isFinite(hardLimit) && hardLimit > 0
        ? hardLimit
        : DEFAULT_SEQUENCE_PAIRWISE_LINK_HARD_LIMIT
    };
  }

  private formatPerformanceCount(value: number): string {
    return Number(value || 0).toLocaleString();
  }

  private buildSequencePairwiseLinkGuardrail(
    sequenceCount: number,
    pairCount: number,
    metric: string,
    guardrails: SequencePairwiseLinkGuardrails
  ): SequencePairwiseLinkGuardrailResult | null {
    const hardLimitHit = pairCount > guardrails.hardLimit;
    const warningHit = hardLimitHit || pairCount >= guardrails.warningThreshold;

    if (!warningHit) return null;

    const message = hardLimitHit
      ? `FASTA ${metric.toUpperCase()} distance generation would create ${this.formatPerformanceCount(pairCount)} pairwise genetic links, above the ${this.formatPerformanceCount(guardrails.hardLimit)} browser guardrail. MicrobeTrace skipped genetic-link generation for this sequence set; subset the FASTA, lower the analysis scope, or import a precomputed distance edge list.`
      : `FASTA ${metric.toUpperCase()} distance generation will create ${this.formatPerformanceCount(pairCount)} pairwise genetic links, above the ${this.formatPerformanceCount(guardrails.warningThreshold)} browser warning threshold. This may take longer and use more memory in browser-based MicrobeTrace.`;

    return {
      warningThreshold: guardrails.warningThreshold,
      hardLimit: guardrails.hardLimit,
      pairCount,
      sequenceCount,
      warningHit,
      hardLimitHit,
      metric,
      message
    };
  }

  private recordSequencePairwiseLinkGuardrailWarning(guardrail?: SequencePairwiseLinkGuardrailResult | null): void {
    if (!guardrail?.message) return;

    if (!Array.isArray(this.session.warnings)) {
      this.session.warnings = [];
    }

    const id = `sequence-pairwise-link-guardrail-${guardrail.metric}-${guardrail.sequenceCount}-${guardrail.hardLimit}`;
    const existingIndex = this.session.warnings.findIndex((warning: any) => warning?.id === id);
    const warning = {
      id,
      type: 'sequence-pairwise-link-guardrail',
      severity: guardrail.hardLimitHit ? 'error' : 'warning',
      message: guardrail.message,
      metric: guardrail.metric,
      sequenceCount: guardrail.sequenceCount,
      pairCount: guardrail.pairCount,
      warningThreshold: guardrail.warningThreshold,
      hardLimit: guardrail.hardLimit,
      hardLimitHit: guardrail.hardLimitHit,
      recordedAt: Date.now()
    };

    if (existingIndex >= 0) {
      this.session.warnings[existingIndex] = warning;
    } else {
      this.session.warnings.push(warning);
    }

    this.store.triggerWarningsChanged();
  }

  // Compute links using a fresh links worker
  computeLinks(subset): Promise<any> {
    return new Promise(resolve => {
      const computeLinksStart = Date.now();
      let k = 0;
      const metric = this.session.style.widgets['default-distance-metric'];
      const n = subset.length;
      const pairCount = (n * (n - 1)) / 2;
      const guardrails = this.getSequencePairwiseLinkGuardrails();
      const guardrail = this.buildSequencePairwiseLinkGuardrail(n, pairCount, metric, guardrails);

      this.recordSequencePairwiseLinkGuardrailWarning(guardrail);

      if (guardrail?.hardLimitHit) {
        this.recordPerformanceDuration('load', 'computeLinks', Date.now() - computeLinksStart, {
          metric,
          sequences: n,
          pairCount,
          generatedLinks: 0,
          skippedByGuardrail: true,
          workerComputeDurationMs: null,
          roundTripDurationMs: null,
          responseTransitDurationMs: null,
          mergeDurationMs: 0,
          guardrail
        });
        resolve(0);
        return;
      }

      const linksWorker = this.computer.getLinksWorker();
      const workerRequestStart = Date.now();
      linksWorker.postMessage({
        nodes: subset,
        metric,
        strategy: this.session.style.widgets["ambiguity-resolution-strategy"],
        threshold: this.session.style.widgets["ambiguity-threshold"],
        minimumOverlap: this.session.style.widgets["tn93-minimum-overlap"]
      });
      
      const sub = linksWorker.onmessage().subscribe((response) => {
        const responseReceivedAt = Date.now();
        const workerTiming = this.buildWorkerTimingExtra(response.data, workerRequestStart, responseReceivedAt);
        let dists = metric.toLowerCase() === 'snps'
          ? new Uint16Array(response.data.links)
          : new Float32Array(response.data.links);
        const isTn93 = metric.toLowerCase() === 'tn93';
        const tn93Overlaps = isTn93 && response.data.tn93Overlaps
          ? new Uint32Array(response.data.tn93Overlaps)
          : null;
        const tn93ResolvableAmbiguities = isTn93 && response.data.tn93ResolvableAmbiguities
          ? new Uint32Array(response.data.tn93ResolvableAmbiguities)
          : null;
        const tn93AmbiguityFractions = isTn93 && response.data.tn93AmbiguityFractions
          ? new Float32Array(response.data.tn93AmbiguityFractions)
          : null;
        const tn93Dispositions = isTn93 && response.data.tn93Dispositions
          ? new Uint8Array(response.data.tn93Dispositions)
          : null;

        if (isTn93) {
          [
            'tn93_overlap',
            'tn93_resolvable_ambiguities',
            'tn93_resolvable_ambiguity_fraction',
            'tn93_ambiguity_disposition',
            'tn93_minimum_overlap'
          ].forEach(field => {
            if (!this.session.data.linkFields.includes(field)) {
              this.session.data.linkFields.push(field);
            }
          });
          (this.session.meta as any).tn93PairwiseDiagnostics = {
            minimumOverlap: response.data.tn93MinimumOverlap,
            excludedByMinimumOverlap: response.data.tn93ExcludedByMinimumOverlap || 0,
            pairCount
          };
        }
        
        if (this.debugMode) {
          console.log("Links Transit time: ", (responseReceivedAt - response.data.start).toLocaleString(), "ms");
        }
        const start = Date.now();
        let check = this.session.files.length > 1;
        let l = 0;
        console.log('link same compute---', n);
        for (let i = 0; i < n; i++) {
          const sourceID = subset[i]._id;
          for (let j = 0; j < i; j++) {
            let targetID = subset[j]._id;
            const pairIndex = l++;
            const distance = dists[pairIndex];
            if (!Number.isFinite(distance)) {
              continue;
            }
            const diagnostics = isTn93 ? {
              tn93_overlap: tn93Overlaps?.[pairIndex] ?? null,
              tn93_resolvable_ambiguities: tn93ResolvableAmbiguities?.[pairIndex] ?? null,
              tn93_resolvable_ambiguity_fraction: tn93AmbiguityFractions?.[pairIndex] ?? null,
              tn93_ambiguity_disposition: tn93Dispositions
                ? tn93DispositionLabel(tn93Dispositions[pairIndex])
                : null,
              tn93_minimum_overlap: response.data.tn93MinimumOverlap ?? null
            } : {};
            k += this.addLink({
              source: sourceID,
              target: targetID,
              distance,
              origin: ['Genetic Distance'],
              distanceOrigin: 'Genetic Distance',
              hasDistance: true,
              directed: false,
              ...diagnostics
            }, check);
          }
        }
        if (this.debugMode) {
          console.log("Links Merge time: ", (Date.now() - start).toLocaleString(), "ms");
        }
        const mergeDurationMs = Date.now() - start;
        this.recordPerformanceDuration('load', 'computeLinks', Date.now() - computeLinksStart, {
          metric,
          sequences: n,
          pairCount,
          generatedLinks: k,
          skippedByGuardrail: false,
          workerDurationMs: workerTiming.responseTransitDurationMs,
          mergeDurationMs,
          ...workerTiming,
          ...(guardrail ? { guardrail } : {})
        });
        resolve(k);
        linksWorker.terminate();
        sub.unsubscribe();
      });
    });
  }
  


    hasSeq = x => {
        if (x.seq && (x.seq.includes("a") || x.seq.includes("c") || x.seq.includes("g") || x.seq.includes("t") || x.seq.includes("A") || x.seq.includes("C") || x.seq.includes("G") || x.seq.includes("T"))){
            return true;
        }
        return false;
    }

    getDM(): Promise<any> {
        const start = Date.now();
        return new Promise(resolve => {
            let labels = [];
            let dm : any = '';
            if (this.session.data['newick']){
                let treeObj = patristic.parseNewick(this.session.data['newick']);
                dm = treeObj.toMatrix();
            } else {
                labels = this.session.data.nodes.filter(this.hasSeq).map(d => d.id);
                if (labels.length === 0) labels = this.session.data.nodes.filter(this.hasSeq).map(d => d._id);
                if (labels.length === 0) labels = this.session.data.nodes.map(d => d.id);
                if (labels.length === 0) labels = this.session.data.nodes.map(d => d._id);
                //console.log("Before sorting: " + labels);
                //labels = labels.sort();
                //console.log("After sorting: " + labels);
                let metric = this.session.style.widgets['link-sort-variable'];
                const n = labels.length;
                dm = new Array(n);
                const m = new Array(n);
                for (let i = 0; i < n; i++) {
                    dm[i] = new Array(n);
                    dm[i][i] = 0;
                    let source = labels[i];
                    let row = this.temp.matrix[source];
                    if (row) {
                        for (let j = 0; j < i; j++) {
                            const link = row[labels[j]];
                            if (link) {
                                dm[i][j] = dm[j][i] = link[metric];
                            } else {
                                dm[i][j] = dm[j][i] = null;
                            }
                        }
                    }
                }
            }
            // console.log('matrixx: ',  JSON.stringify(this.temp.matrix));

            if(this.debugMode) {
                console.log("DM Compute time: ", (Date.now() - start).toLocaleString(), "ms");
            }
            resolve({dm, labels});
        });
    };

    computeTree(): Promise<any> {
        if (this.debugMode) {
          console.log('computing tree');
        }
        console.log('------------------------------------------------------');
        return new Promise(resolve => {
          if (this.temp.treeObj) {
            return resolve(this.temp.treeObj.toNewick());
          } else if (this.session.data['newick']) {
            return resolve(this.session.data['newick']);
          } else {
            this.getDM().then(({dm, labels}) => {
              // Get a fresh tree worker from the factory.
              const treeWorker = this.computer.getTreeWorker();
              treeWorker.postMessage({
                labels: labels.length > 0 ? labels : this.session.data.nodes.filter(this.hasSeq).map(a => a._id),
                matrix: dm,
                round: this.session.style.widgets["tree-round"]
              });
              const sub = treeWorker.onmessage().subscribe((response) => {
                // Decode the result from the worker.
                const treeObj = this.decode(new Uint8Array(response.data.tree));
                const treeString = patristic.parseJSON(treeObj).toNewick();
                if (this.debugMode) {
                  console.log('Tree Transit time: ', (Date.now() - response.data.start).toLocaleString(), 'ms');
                }
                // Clean up: terminate the worker and unsubscribe.
                treeWorker.terminate();
                sub.unsubscribe();
                return resolve(treeString);
              });
            });
          }
        });
      }

      computeMST(): Promise<void> {
        const newickString = this.session.data?.newickString;
        if (this.hasNewickBackedDistanceSource(newickString)) {
            const firstDistanceLink = this.session.data.links.find(link => link?.hasDistance && link?.distanceOrigin);
            const distanceOrigins = firstDistanceLink ? this.getLinkDistanceOrigins(firstDistanceLink) : [];
            const distanceOrigin = distanceOrigins[0] || this.getNewickBackedSourceFile()?.name || 'Newick Tree';
            const origin = [distanceOrigin];

            return this.workerComputeService.computePatristicNearestNeighborEdges(
                newickString,
                this.addLink.bind(this),
                this.filterXSS,
                this.session,
                this.temp,
                {
                    origin,
                    distanceOrigin,
                    check: true,
                }
            ).then(() => undefined);
        }

        return new Promise((resolve, reject) => {
            const links = this.session.data.links;
            const found = links.find(l =>
                (l.source === "MZ712879" && l.target === "MZ745515") ||
                (l.source === "MZ745515" && l.target === "MZ712879")
            );
            console.log(" common service Found link in links array?", found);
            const mstWorker = this.computer.getMSTWorker();
            mstWorker.postMessage({
                links: this.session.data.links,
                matrix: this.temp.matrix,
                epsilon: this.session.style.widgets["filtering-epsilon"],
                metric: this.session.style.widgets['link-sort-variable']
            });
            const sub = mstWorker.onmessage().subscribe((response) => {
                if (response.data === "Error") {
                    return reject("MST washed out");
                }
                const output = new Uint8Array(response.data.links);
                if (this.debugMode) {
                    console.log("MST Transit time: ", (Date.now() - response.data.start).toLocaleString(), "ms");
                }
                const start = Date.now();
                let links = this.session.data.links;
                const numLinks = links.length;
                console.log('-----setting NN');
                for (let i = 0; i < numLinks; i++) {
                    links[i].nn = output[i] ? true : false;
                    if(output[i] ? true : false){
                        console.log('-- NN true: ', _.cloneDeep(links[i]));
                    }
                }
                if (this.debugMode) {
                    console.log("MST Merge time: ", (Date.now() - start).toLocaleString(), "ms");
                }
                resolve();
                mstWorker.terminate();
                sub.unsubscribe();
            });
        });
      }
      


      computeNN(): Promise<void> {
        return this.workerComputeService.computeNN(this.session, this.temp);
    }

    ensurePatristicEdgesForThreshold(threshold: number): Promise<any> {
        const newickString = this.session.data?.newickString;

        if (!this.hasNewickBackedDistanceSource(newickString)) {
            return Promise.resolve(null);
        }

        const firstDistanceLink = this.session.data.links.find(link => link?.hasDistance && link?.distanceOrigin);
        const distanceOrigins = firstDistanceLink ? this.getLinkDistanceOrigins(firstDistanceLink) : [];
        const distanceOrigin = distanceOrigins[0] || this.getNewickBackedSourceFile()?.name || 'Newick Tree';
        const origin = [distanceOrigin];

        return this.workerComputeService.ensurePatristicEdgesForThreshold(
            threshold,
            this.addLink.bind(this),
            this.filterXSS,
            this.session,
            {
                origin,
                distanceOrigin,
                check: true,
                newickString,
            }
        );
    }

    async runHamsters() {

        const runHamstersStart = Date.now();
        console.log('running hamsters');
        //if (!this.session.style.widgets['triangulate-false']) this.computeTriangulation();
        // this.computeNN();
        let hasDistances = this.session.data.links.some(l => l.hasDistance === true && l.distance > 0)
        let hasNewickString = typeof this.session.data.newickString === 'string' && this.session.data.newickString.trim().length > 0;
        let computedTree = false;
        if (hasDistances && this.session.data.links.length <= 2500 && !hasNewickString) {
            console.log('run ham computeTree');
            const newickString = await this.computeTree();
            this.session.data.newickString = newickString;
            computedTree = true;
            console.log('compute tree end');
        }
        //if (!this.session.style.widgets['infer-directionality-false']) this.computeDirectionality();
        this.finishUp();
        this.recordPerformanceTiming('load', 'runHamsters', runHamstersStart, {
            nodes: this.session.data.nodes.length,
            links: this.session.data.links.length,
            hasDistances,
            hasNewickString,
            computedTree
        });
    };

    /**
     * Sets node/link values to null when they aren't present. Populates options for
     * #search-field, #link-sort-variable, #node-color-variable, #link-color-variable,
     * and sets the value for #default-distance-metric.
     * Next calls updateThresholdHistogram, tagClusters, setClusterVisibility,
     * setLinkVisibilty, and setNodeVisibility. Updates network statistic table.
     * Launches default view.
     */
    async finishUp() {

        const finishUpStart = Date.now();
        clearTimeout(this.temp.messageTimeout);

        console.log('----- finishUp called');


        console.log('----- finishUp -- node/link fields');

        this.refreshConnectionEvidence();

        // cycles through each node and link and if variable in nodeFields/linkFields not a key for the node/link, it is added with value of null
        const fieldNormalizationStart = Date.now();
        ["node", "link"].forEach(v => {
            let n = this.session.data[v + "s"].length;
            let fields = this.session.data[v + "Fields"];
            for (let i = 0; i < n; i++) {
                let d = this.session.data[v + "s"][i];
                fields.forEach(field => {
                    if (!(field in d)) d[field] = null;
                });
            }
        });
        this.recordPerformanceTiming('load', 'finishUpFieldNormalization', fieldNormalizationStart, {
            nodes: this.session.data.nodes.length,
            links: this.session.data.links.length,
            nodeFields: this.session.data.nodeFields.length,
            linkFields: this.session.data.linkFields.length
        });

        // Files tab updates now choose explicitly whether settings are preserved or reset.

        // TODO:: See if this is needed
        // this.foldMultiSelect();

        console.log('----- finishUp -- search fields, color variable sort varialbe, distance UI');

        this.replaceSelectOptions("#search-field", this.session.data.nodeFields)
            .val(this.session.style.widgets["search-field"]);
        $("#search-form").css("display", "flex");
        this.replaceSelectOptions("#link-sort-variable", this.session.data.linkFields)
            .val(this.session.style.widgets["link-sort-variable"]);
        this.replaceSelectOptions("#node-color-variable", this.getStyleableNodeFields(), true)
            .val(this.session.style.widgets["node-color-variable"]);
        $("#default-distance-metric")
            .val(this.session.style.widgets["default-distance-metric"]);
        this.replaceSelectOptions("#link-color-variable", this.session.data.linkFields, true)
            .val(this.session.style.widgets["link-color-variable"]);
        try {
            // TODO:: Refactoring asses need for this
            // this.updateThresholdHistogram();
            console.log('updateThresholdHistogram called');
        } catch (error) {
            console.error(error);
            $("#loading-information-modal").hide();
        }

        console.log('----- finishUp -- setLinkVisibility before updating network');

        this.setLinkVisibility(true);

        // $("#SettingsTab").attr("data-target", "#global-settings-modal");

        console.log('----- finishUp -- updateNetworkVisuals');
       
        this.updateNetworkVisuals(true);

        // TODO is this needed?
        // setTimeout(() => {
            // if(this.debugMode) {
            //     console.log('ilaunching view: ',this.session.style.widgets['default-view']);
            // }
            // console.log('----- finishUp called Launch Emit');

            // this.launchView(this.session.style.widgets['default-view']);

            // TODO:: Do we need this?
            //this.launchView('Aggregate');
            //setTimeout(() => { $('#overlay button').click()}, 100)
            // currently loading all views isn't ready and is leading to bugs where default data is seeping in when new data is loaded
            //delayFunction(10, loadOtherViews) 
            // function convertName(s: string) {
            //     // can't do alignment view yet;
            //     if (s == 'geo_map') {
            //         return 'Map';
            //     } else if (s == 'table') {
            //         return 'Table'
            //     } else if (s == 'timeline') {
            //         return 'Epi Curve' 
            //     } else if (s == '2d_network') {
            //         return '2D Network'
            //     } else if (s == 'sequences') {
            //         //return 'Alignment View';
            //         return false;
            //         // need to add crosstab as well and fix alignment view; they are not being added to cs.session.layout.content;
            //         // on another note it doesn't close all previous view when new data is added from overlay
            //     } else if (s == 'phylogenetic_tree') {
            //         return 'Phylogenetic Tree'
            //     } else {
            //         console.log(`view ${s} is not currently defined`);
            //         return false;
            //     }
            // }
            // async function delayFunction(x, callback) {
            //     await new Promise(resolve => setTimeout(resolve, x)).then(() => {
            //         callback();
            //     })
            // }
            // async function loadOtherViews() {
            //     this.session.layout.content.forEach(async view => {
            //         let viewName = convertName(view.type)
            //         if (view.type == this.session.style.widgets['default-view']) {
            //             return;
            //         } else if (viewName){
            //             this.visuals.microbeTrace.Viewclick(viewName);
            //         }
            //         if (viewName == 'Epi Curve') {
            //             this.visuals.epiCurve.viewActive = false;
            //         }
            //     })
            //     this.visuals.microbeTrace.Viewclick(convertName( this.session.style.widgets['default-view']))
            // }

        // }, 1000);
        $(".hideForHIVTrace").css("display", "flex");
        this.store.updatecurrentThresholdStepSize(this.session.style.widgets["default-distance-metric"]);
        this.recordPerformanceTiming('load', 'finishUpSync', finishUpStart, {
            nodes: this.session.data.nodes.length,
            links: this.session.data.links.length,
            defaultView: this.session.style.widgets['default-view']
        });
    };

    /**
     * Replaces a select element's options without interpreting field names as HTML.
     */
    private replaceSelectOptions(selector: string, fields: string[], includeNone = false) {
        const select = $(selector).empty();

        if (includeNone) {
            select.append($("<option>").text("None"));
        }

        fields.forEach(field => {
            select.append($("<option>").val(field).text(this.titleize(field)));
        });

        return select;
    }

    updateNetworkVisuals(silent: boolean = false, forceClusterUpdate: boolean = false) {
        const updateStart = Date.now();
        let prevNumberOfVisibleClusters = this.session.data.clusters.filter(cluster => cluster.visible).length;
        let prevVisNodeCount = this.session.data.clusters.filter(cluster => cluster.visible).reduce((acc, cluster) => acc + cluster.nodes, 0)
        const getVisibleLinkKey = (link: any): string => String(
          link.id ?? link.index ?? [link.source, link.target, link.distance].join('|')
        );
        const prevVisibleLinkKeys = new Set(
          this.session.data.links
            .filter(link => link.visible)
            .map(link => getVisibleLinkKey(link))
        );

        // Cluster membership must always be derived from the current threshold,
        // nearest-neighbor, and subset rules rather than stale link.visible values.
        this.setLinkVisibility(true, false);

        this.tagClusters().then(() => {
          this.setClusterVisibility(true);
          this.setNodeVisibility(true);
          this.setLinkVisibility(true);
          // Link origin filtering can change the active color-domain during data updates.
          this.createLinkColorMap();
          this.visuals?.microbeTrace?.publishUpdateLinkColor?.();
          this.updateStatistics();
          if (!silent) this.store.setNetworkUpdated(true);
          let updatedNumberOfVisibleClusters = this.session.data.clusters.filter(cluster => cluster.visible).length;
          let updatedVisNodeCount = this.session.data.clusters.filter(cluster => cluster.visible).reduce((acc, cluster) => acc + cluster.nodes, 0)
          const updatedVisibleLinkKeys = new Set(
            this.session.data.links
              .filter(link => link.visible)
              .map(link => getVisibleLinkKey(link))
          );
          const visibleLinksChanged =
            prevVisibleLinkKeys.size !== updatedVisibleLinkKeys.size ||
            Array.from(prevVisibleLinkKeys).some((key) => !updatedVisibleLinkKeys.has(key));

          if (!silent && (
            prevNumberOfVisibleClusters != updatedNumberOfVisibleClusters ||
            prevVisNodeCount != updatedVisNodeCount ||
            visibleLinksChanged ||
            forceClusterUpdate
          )) {
            console.log('Triggering cluster count update')
            this.store.triggerClusterUpdate();
          }

          console.log('---- Update network visuals end');

          console.log('---- Update network visuals end isFullyLoaded: ', this.session.network.isFullyLoaded);
            const firstLoad = !this.session.network.isFullyLoaded;
            this.recordPerformanceTiming('network', 'updateNetworkVisuals', updateStart, {
                silent,
                forceClusterUpdate,
                firstLoad,
                nodes: this.session.data.nodes.length,
                links: this.session.data.links.length,
                clusters: this.session.data.clusters.length,
                visibleNodes: updatedVisNodeCount,
                visibleClusters: updatedNumberOfVisibleClusters,
                visibleLinks: updatedVisibleLinkKeys.size
            });
            // If network wasn't loaded already, launch default view
            if (firstLoad) {
                this.session.meta.loadTime = Date.now() - this.session.meta.startTime;
                console.log("Total load time Update Network:", this.session.meta.loadTime.toLocaleString(), "ms");
                this.launchView(this.session.style.widgets['default-view']);
                console.log('---- Update network visuals end Total ');
            }
        //   $(document).trigger("node-visibility");
        //   $(document).trigger("network-visuals-updated");
        });
      }


    /**
     * Gets a list of all visible node objects
     * @param {boolean} [copy=false] - optional boolean value to set if you want to deepcopy the nodes
     * @returns a list of node objects
     */    
    getVisibleNodes(copy: any = false) {
        let nodes = this.session.data.nodeFilteredValues;
        let n = nodes.length;
        let out = [];
        for (let i = 0; i < n; i++) {
            const node = nodes[i];
            if (node.visible) {
                if (copy) {
                    out.push(JSON.parse(JSON.stringify(node)));
                } else {
                    out.push(node);
                }
            }
        }
        return out;
    };

    /**
     * Returns the fixed node/link cohort used by threshold-sensitivity analysis.
     * Unlike getVisibleNodes(), this deliberately ignores minimum-cluster-size
     * visibility while retaining the active subset and timeline gates.
     */
    getThresholdSensitivityCohort(copy = false): { nodes: any[]; links: any[] } {
        const resolvedSubsetFilter = this.resolveNetworkSubsetFilter();
        const dateField = this.session.style.widgets["timeline-date-field"];
        const hasTimelineStart = this.hasValidTimelineDateValue(this.session.state.timeStart);
        const hasTimelineEnd = this.hasValidTimelineDateValue(this.session.state.timeEnd);
        const timelineStart = hasTimelineStart ? moment(this.session.state.timeStart).toDate() : null;
        const timelineEnd = hasTimelineEnd ? moment(this.session.state.timeEnd).toDate() : null;

        const nodes = (this.session.data.nodeFilteredValues || [])
            .filter(node => this.nodePassesNetworkSubset(node, resolvedSubsetFilter))
            .filter(node => {
                if (dateField === 'None' || !timelineEnd) return true;
                const rawDateValue = node[dateField];
                if (!this.hasValidTimelineDateValue(rawDateValue)) return true;
                const nodeDate = moment(rawDateValue).toDate();
                return timelineEnd >= nodeDate && (!timelineStart || timelineStart <= nodeDate);
            });
        const nodeIds = new Set(nodes.map(node => this.getNetworkSubsetNodeId(node)));
        const metric = String(this.session.style.widgets["link-sort-variable"] || 'distance');
        const nearestNeighborOnly = Boolean(this.session.style.widgets["link-show-nn"]);
        const links = (this.session.data.links || []).filter((link, index) => {
            if (!this.linkPassesNetworkSubset(link, index, resolvedSubsetFilter)) return false;
            if (!nodeIds.has(this.getLinkEndpointId(link.source)) || !nodeIds.has(this.getLinkEndpointId(link.target))) {
                return false;
            }
            if (link.hasDistance !== true || !Number.isFinite(Number(link[metric]))) return false;
            return !nearestNeighborOnly || Boolean(link.nn);
        });

        if (!copy) return { nodes, links };
        return {
            nodes: nodes.map(node => JSON.parse(JSON.stringify(node))),
            links: links.map(link => JSON.parse(JSON.stringify(link))),
        };
    }

    /** Genetic look-ahead for cluster positioning, independent of the displayed threshold.
     * Epi links and missing distances never supply layout attraction. A tree MST
     * preserves the closest-pair merge hierarchy without materializing all pairs.
     */
    async getClusterMergeLayoutEdges(visibleNodeIds: readonly string[]): Promise<ClusterGeneticEdge[]> {
        const metric = String(this.session.style.widgets['link-sort-variable'] || 'distance');
        const allowed = new Set(visibleNodeIds);
        const cohort = this.getThresholdSensitivityCohort(false);
        const edges: ClusterGeneticEdge[] = [];
        for (const link of cohort.links) {
            if (link.hasDistance !== true) continue;
            const raw = link[metric];
            if ((typeof raw !== 'number' && typeof raw !== 'string') || String(raw).trim() === '') continue;
            const distance = Number(raw);
            const source = this.getLinkEndpointId(link.source);
            const target = this.getLinkEndpointId(link.target);
            if (Number.isFinite(distance) && distance >= 0 && allowed.has(source) && allowed.has(target)) {
                edges.push({ source, target, distance });
            }
        }
        const newick = this.session.data.newickString;
        if (metric !== 'distance' || !this.hasNewickBackedDistanceSource(newick)
            || this.session.style.widgets['link-show-nn'] || this.resolveNetworkSubsetFilter().linkRuleActive) return edges;

        const leafNames = this.workerComputeService.getPatristicLeafNames().map(name => this.filterXSS(name));
        // A full-tree MST need not be an MST of a filtered subset. Use only the
        // measured cohort links in that case rather than infer missing relationships.
        if (!leafNames.length || leafNames.some(id => !allowed.has(id))) return edges;
        const generation = this.getDataLoadGeneration();
        const cached = this.getAnalysisCache().patristicDistanceCache[metric] as StoredDistanceEdgeCache | undefined;
        if (cached && this.storedDistanceCacheMatchesCurrentNodes(cached)) {
            return edges.concat(cached.sortedEdges.map(edge => ({
                source: edge.sourceId, target: edge.targetId, distance: edge.value,
            })));
        }
        if (!this.clusterMergeTreeCache || this.clusterMergeTreeCache.generation !== generation
            || this.clusterMergeTreeCache.newick !== newick) {
            this.clusterMergeTreeCache = {
                generation, newick,
                edges: this.workerComputeService.collectPatristicDistanceAnalysisEdges(this.session, { maxPairs: 0 })
                    .then(result => result.edges.map(edge => ({
                        source: leafNames[edge.sourceIndex], target: leafNames[edge.targetIndex], distance: edge.value,
                    })))
                    .catch(error => {
                        console.warn('Using available genetic links for cluster positioning; tree merge distances are unavailable.', error);
                        return [];
                    }),
            };
        }
        const treeEdges = await this.clusterMergeTreeCache.edges;
        if (!this.isCurrentDataLoad(generation) || this.session.data.newickString !== newick) return [];
        return edges.concat(treeEdges);
    }

    /** Applies a committed link threshold through the shared visibility path. */
    async applyLinkThreshold(threshold: number): Promise<void> {
        const parsedThreshold = Number(threshold);
        if (!Number.isFinite(parsedThreshold)) return;

        this.session.style.widgets["link-threshold"] = parsedThreshold;
        this.GlobalSettingsModel.SelectedLinkThresholdVariable = parsedThreshold;
        this.session.style.widgets["mst-computed"] = false;
        this.store.setLinkThreshold(parsedThreshold);
        await this.ensurePatristicEdgesForThreshold(parsedThreshold);
        this.setLinkVisibility(false, false);
        this.updateNetworkVisuals(false, true);
    }

    private buildNonTimelineVisibleClusterSummary() {
        const nodes = this.getNetworkSubsetBaseNodes(this.session.data.nodeFilteredValues || []);
        const metric = this.session.style.widgets["link-sort-variable"];
        const minClusterSize = Number(this.session.style.widgets["cluster-minimum-size"] ?? 1);
        const summary = buildVisibleClusterSummary(
            nodes,
            this.getVisibleLinksIgnoringTimeline(),
            metric
        );

        summary.clusters.forEach(cluster => {
            cluster.visible = cluster.nodes >= minClusterSize;
        });

        return summary;
    };

    /**
     * Gets nodes that remain available to non-target data views when Timeline is active.
     * This preserves the current non-timeline filtering state (for example cluster visibility)
     * while ignoring the timeline-specific node visibility gate.
     */
    getVisibleNodesIgnoringTimeline(copy: any = false) {
        const nodes = this.getNetworkSubsetBaseNodes(this.session.data.nodeFilteredValues || []);
        const summary = this.buildNonTimelineVisibleClusterSummary();
        const out = [];

        for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i];
            const clusterId = summary.nodeClusterByIndex[i];
            const cluster = summary.clusters[clusterId];
            const visibleIgnoringTimeline = !cluster || cluster.visible;

            if (!visibleIgnoringTimeline) {
                continue;
            }

            const normalizedNode = {
                ...node,
                cluster: clusterId,
                degree: summary.degrees[i] ?? 0,
                visible: true,
            };

            out.push(copy ? JSON.parse(JSON.stringify(normalizedNode)) : normalizedNode);
        }

        return out;
    };

    /**
     * Gets a list of all visible links objects; Similar to twoD.getVlinks(), and twoD.getLLinks()
     * 
     * A link that has multiple origin is stored as a single object
     * 
     * Each link's source and target are strings of the node _id
     * @param {boolean} [copy=false] - optional boolean value to set if you want to deepcopy the links
     * @returns a array of link objects;
     */    
    getVisibleLinks(copy: any = false) {
        let links = this.session.data.links;
        let n = links.length;
        let out = [],
            link = null;
        if (copy) {
            for (let i = 0; i < n; i++) {
                link = links[i];
                if (link.visible) out.push(JSON.parse(JSON.stringify(link)));
            }
        } else {
            for (let j = 0; j < n; j++) {
                link = links[j];
                if (link.visible) out.push(link);
            }
        }
        if(this.debugMode) {
            console.log('get visible links: ', _.cloneDeep(out));
        }
        return out;
    };

    private getLinkEndpointId(endpoint: any): string {
        if (endpoint && typeof endpoint === 'object') {
            return String(endpoint._id ?? endpoint.id ?? '');
        }

        return String(endpoint ?? '');
    }

    /**
     * Gets visible links for timeline-aware tables and statistics.
     * In timeline mode, links are only counted when both endpoints are currently timeline-visible.
     */
    getVisibleLinksForCurrentTimeline(copy: any = false) {
        const visibleLinks = this.getVisibleLinks(copy);
        const timelineDateField = this.session.style.widgets["timeline-date-field"];

        if (timelineDateField == 'None') {
            return visibleLinks;
        }

        const visibleNodeIds = new Set(
            this.getVisibleNodes().map(node => String(node._id ?? node.id ?? ''))
        );

        return visibleLinks.filter(link =>
            visibleNodeIds.has(this.getLinkEndpointId(link.source)) &&
            visibleNodeIds.has(this.getLinkEndpointId(link.target))
        );
    }

    /**
     * Gets links for non-target data views while preserving all non-timeline filters.
     * Link visibility is currently computed independently of the timeline node gate, so the
     * existing visible-link contract is already the correct non-timeline dataset source.
     */
    getVisibleLinksIgnoringTimeline(copy: any = false) {
        return this.getVisibleLinks(copy);
    };

    /**
     * Builds the optional before/after comparison used by Timeline change highlighting.
     * It reads the non-timeline-filtered graph so both snapshots use the same active
     * threshold, subset, and cluster visibility rules.
     */
    getTemporalComparisonResult(): TemporalComparisonResult | null {
        const widgets = this.session.style.widgets;
        const dateField = String(widgets['timeline-date-field'] ?? 'None');
        if (widgets['timeline-change-highlight'] !== true || dateField === 'None') {
            return null;
        }

        if (!this.hasValidTimelineDateValue(this.session.state.timeStart)
            || !this.hasValidTimelineDateValue(this.session.state.timeEnd)) {
            return null;
        }

        return buildTemporalComparison({
            nodes: this.getVisibleNodesIgnoringTimeline(false),
            links: this.getVisibleLinksIgnoringTimeline(false),
            dateField,
            rangeStart: moment(this.session.state.timeStart).toDate(),
            currentDate: moment(this.session.state.timeEnd).toDate(),
            baselineMode: (widgets['timeline-change-baseline-mode'] || 'previous') as TemporalComparisonBaselineMode,
            customBaselineDate: widgets['timeline-change-custom-baseline'] || null,
            fadeUnchangedContext: widgets['timeline-change-fade-context'] !== false
        });
    }

    /**
     * Gets visible clusters for non-target data views while ignoring the timeline-specific node gate.
     * Cluster visibility is recomputed from the current non-timeline visible graph so hidden tabs and
     * non-target data views do not depend on mutable session cluster state.
     */
    getVisibleClustersIgnoringTimeline(copy: any = false) {
        const visibleClusters = this.buildNonTimelineVisibleClusterSummary().clusters
            .filter(cluster => cluster.visible);

        if (!copy) {
            return visibleClusters;
        }

        return visibleClusters.map(cluster => JSON.parse(JSON.stringify(cluster)));
    };

    /**
     * Gets a list of all visible cluster objects
     * @param {boolean} [copy=false] - optional boolean value to set if you want to deepcopy the cluster
     * @returns a list of cluster objects
     */
    getVisibleClusters(copy: any = false) {
        let clusters = this.session.data.clusters;
        if(this.debugMode) {
            console.log('get vis: ', clusters);
        }
        const n = clusters.length;
        const out = [];
        let cluster = null;
        if (copy) {
            for (let i = 0; i < n; i++) {
                cluster = clusters[i];
                if (cluster.visible) out.push(JSON.parse(JSON.stringify(cluster)));
            }
        } else {
            for (let j = 0; j < n; j++) {
                cluster = clusters[j];
                if (cluster.visible) out.push(cluster);
            }
        }
        return out;
    };

    private getTopologyItemId(item: any): string {
        if (item && typeof item === 'object') {
            return String(item._id ?? item.id ?? '');
        }

        return String(item ?? '');
    }

    getVisibleTopologySummary(filterLinksByVisibleNodes: boolean = this.session.style.widgets["timeline-date-field"] !== 'None') {
        const nodes = this.getVisibleNodes();
        let links = this.getVisibleLinks();

        if (filterLinksByVisibleNodes) {
            const visibleNodeIds = new Set(nodes.map(node => this.getTopologyItemId(node)));
            links = links.filter(link =>
                visibleNodeIds.has(this.getTopologyItemId(link.source)) &&
                visibleNodeIds.has(this.getTopologyItemId(link.target))
            );
        }

        const metric = this.session.style.widgets["link-sort-variable"];
        const summary = buildVisibleClusterSummary(
            nodes,
            links.map(link => ({
                ...link,
                source: this.getTopologyItemId(link.source),
                target: this.getTopologyItemId(link.target),
                visible: true,
            })),
            metric
        );

        return {
            nodes,
            links,
            nodeCount: nodes.length,
            selectedNodeCount: nodes.filter(node => node.selected).length,
            linkCount: links.length,
            clusterCount: summary.clusterCount,
            singletonCount: summary.singletonCount,
        };
    }

    /**
     * updates the network statistics table with number of visible nodes, visible links, clusters, and selected links
     * @returns undefined
     */
    updateStatistics() {

        const start = Date.now();
        if ($("#network-statistics-hide").is(":checked")) {
            this.recordPerformanceTiming('statistics', 'updateStatistics', start, {
                skipped: true,
                reason: 'hidden'
            });
            return;
        }
        let vnodes = this.getVisibleNodes();
        let vlinks = this.getVisibleLinks();
        const effectiveVisibleLinks = this.getVisibleLinksForCurrentTimeline();
        console.log('vLinksStats', vlinks.length);
        let linkCount = 0;
        let clusterCount = 0;
        let singletons = 0;
        const timelineDateField = this.session.style.widgets["timeline-date-field"];
        const timelineMode = timelineDateField != 'None';
        if (!timelineMode) {
            linkCount = effectiveVisibleLinks.length;
            // const minSize = this.session.style.widgets['cluster-minimum-size'];
            clusterCount = this.session.data.clusters.filter(
              cluster => cluster.visible && cluster.nodes > 1).length;
            singletons = vnodes.filter(d => d.degree == 0).length;
        } else {
            const metric = this.session.style.widgets["link-sort-variable"];
            const timelineSummary = buildVisibleClusterSummary(
                vnodes,
                effectiveVisibleLinks.map(link => ({ ...link, visible: true })),
                metric
            );

            linkCount = effectiveVisibleLinks.length;
            clusterCount = timelineSummary.clusterCount;
            singletons = timelineSummary.singletonCount;
        }
        $("#numberOfSelectedNodes").text(vnodes.filter(node => node.selected).length.toLocaleString());
        $("#numberOfNodes").text(vnodes.length.toLocaleString());
        $("#numberOfVisibleLinks").text(linkCount.toLocaleString());
        $("#numberOfSingletonNodes").text(singletons.toLocaleString());
        $("#numberOfDisjointComponents").text(clusterCount);
        const hasDistanceDataAvailable = this.hasDistanceDataAvailable();
        $("#link-threshold-statistic").prop("hidden", !hasDistanceDataAvailable);
        $("#currentLinkThreshold").text(hasDistanceDataAvailable
            ? this.formatDisplayedDistanceValue(
                Number(this.session.style.widgets['link-threshold']),
                this.session.style.widgets['link-sort-variable']
            )
            : ""
        );
        this.recordPerformanceTiming('statistics', 'updateStatistics', start, {
            timelineMode,
            timelineDateField,
            nodes: this.session.data.nodes.length,
            links: this.session.data.links.length,
            clusters: this.session.data.clusters.length,
            visibleNodes: vnodes.length,
            rawVisibleLinks: vlinks.length,
            visibleLinks: linkCount,
            visibleClusters: clusterCount,
            singletonNodes: singletons,
            selectedNodes: vnodes.filter(d => d.selected).length
        });
    };

   /**
     * Delegates creation of the node color scales to ColorMappingService.
     * The rest of the code that was here (big D3 logic, etc.) is removed.
     */
    public createNodeColorMap() {
        // 1) Gather the parameters from session & temp
        const nodeColorVariable = this.session.style.widgets['node-color-variable'];
        const nodes = this.session.data.nodes;

        if (!nodeColorVariable || nodeColorVariable === 'None') {
            this.temp.style.nodeColorMap = () => this.session.style.widgets['node-color'];
            this.temp.style.nodeAlphaMap = () => 1;
            this.temp.style.nodeColorScale = null;
            return {};
        }
        
        // The arrays and tables you use to store color config
        //const nodeColors = this.session.style.nodeColors;                 // e.g. [ "#1f77b4", ... ]
        const nodeColors = this.thirtyColorPalette;
        //console.log(nodeColors);
        const nodeAlphas = this.session.style.nodeAlphas;                 // e.g. [ 1, 1, ... ]
        const nodeColorsTable = this.session.style.nodeColorsTable;       // e.g. { varName: [ ... ] }
        const nodeColorsTableKeys = this.session.style.nodeColorsTableKeys;
        const nodeColorsTableHistory = this.session.style.nodeColorsTableHistory;
        const nodeColorAssignments = this.ensureVariableColorAssignmentState('node')[nodeColorVariable] || {};
        const variableColorScaleConfig = this.getVariableColorScaleConfig('node', nodeColorVariable);
        const mixedColorsEnabled = !!this.session.style.widgets['node-mixed-colors-enabled'];
    
        // 2) Call your new colorMappingService
        const result = this.colorMappingService.createNodeColorMap(
        nodes,
        nodeColorVariable,
        nodeColors,
        nodeAlphas,
        nodeColorsTable,
        nodeColorsTableKeys,
        nodeColorsTableHistory,
        nodeColorAssignments,
        this.debugMode,
        variableColorScaleConfig,
        mixedColorsEnabled
        );
    
        // 3) Store the results back into session & temp
        this.temp.style.nodeColorMap = result.colorMap;
        this.temp.style.nodeAlphaMap = result.alphaMap;
        this.temp.style.nodeColorScale = result.resolvedScale;
        this.temp.style.nodeMixedColorInvalidWeightCount = result.invalidMixedWeightCount;
        
        // And also store the updated arrays/tables
        this.session.style.nodeColors          = result.updatedNodeColors;
        this.session.style.nodeAlphas          = result.updatedNodeAlphas;
        this.session.style.nodeColorsTable     = result.updatedColorsTable;
        this.session.style.nodeColorsTableKeys = result.updatedColorsTableKeys;
        this.session.style.nodeColorsTableHistory = result.updatedColorsTableHistory;
    
        // 4) Return the aggregates (if needed by your caller)
        return result.aggregates;
    }

    /**
	 * updates the functions that set the color and transparency of the links [commonService.temp.style.linkColorMap() and commonService.temp.style.linkAlphaMap()]
	 * @returns {Object} where keys are the values to group (ie. origin A, origin B) and values are counts of the number of links for each key
	 */
    public createLinkColorMap() {

        // 1) Gather
        const linkColorVariable = this.session.style.widgets['link-color-variable'];

        console.log('create link color map: ', linkColorVariable);

        if (linkColorVariable == "None") {
            this.temp.style.linkColorMap = () => this.session.style.widgets["link-color"];
            this.temp.style.linkAlphaMap = () => Number(this.session.style.linkAlphas?.[0] ?? 1);
            this.temp.style.linkColorScale = null;
            return [];
        }

        const links = this.getVisibleLinksForCurrentTimeline();
        const colorLinks = this.getLinksWithEffectiveColorValue(links, linkColorVariable);
        const colorDomainLinks = this.getLinksWithEffectiveColorValue(this.session.data.links, linkColorVariable);
        const variableColorScaleConfig = this.getVariableColorScaleConfig('link', linkColorVariable);
        const resolvedScale = this.colorMappingService.resolveVariableColorScale(
            colorDomainLinks,
            linkColorVariable,
            variableColorScaleConfig
        );
      
        let linkColors;
        if (resolvedScale.mode === 'continuous') {
            linkColors = this.session.style.linkColors || d3.schemePaired;
        } else if( this.session.style.linkColorsTable && this.session.style.linkColorsTable[linkColorVariable]) {
            linkColors =  this.session.style.linkColorsTable[linkColorVariable];
        } else if (linkColorVariable == 'source' || linkColorVariable == 'target') {
            this.session.style.linkColorsTable = {};
            this.session.style.linkColorsTableKeys = {};
            linkColors =  this.session.style.linkColorsTable[linkColorVariable] = [d3.schemeCategory10[0]].concat(d3.schemeCategory10.slice(2));
            this.session.style.linkColors = [d3.schemeCategory10[0]].concat(d3.schemeCategory10.slice(2));

        } else if (this.session.style.linkColors) {
            this.session.style.linkColorsTable = {};
            this.session.style.linkColorsTableKeys = {};
            linkColors = this.session.style.linkColors;
        }else {
            this.session.style.linkColorsTable = {};
            this.session.style.linkColorsTableKeys = {};
            linkColors =  this.session.style.linkColorsTable[linkColorVariable] = d3.schemePaired;
            this.session.style.linkColors = d3.schemePaired;
        }
        const linkAlphas = this.session.style.linkAlphas;       // e.g. [1, 1, ...]
        const linkColorsTable = this.session.style.linkColorsTable;
        const linkColorsTableKeys = this.session.style.linkColorsTableKeys;
        const linkColorsTableHistory = this.session.style.linkColorsTableHistory;
        const linkColorAssignments = this.ensureVariableColorAssignmentState('link')[linkColorVariable] || {};
        
        // 2) Delegate to colorMappingService
        const result = this.colorMappingService.createLinkColorMap(
          colorLinks,
          linkColorVariable,
          linkColors,
          linkAlphas,
          linkColorsTable,
          linkColorsTableKeys,
          linkColorsTableHistory,
          this.debugMode,
          variableColorScaleConfig,
          colorDomainLinks,
          linkColorAssignments
        );

      
        // 3) Store updated scales back into session & temp
        this.temp.style.linkColorMap = result.colorMap;
        this.temp.style.linkAlphaMap = result.alphaMap;
        this.temp.style.linkColorScale = result.resolvedScale;
        
        // store the updated arrays
        this.session.style.linkColors       = result.updatedLinkColors;
        this.session.style.linkAlphas       = result.updatedLinkAlphas;
        this.session.style.linkColorsTable  = result.updatedLinkColorsTable;
        this.session.style.linkColorsTableKeys = result.updatedLinkColorsTableKeys;
        this.session.style.linkColorsTableHistory = result.updatedLinkColorsTableHistory;
      
        console.log('create link color map 1: ', this.session.style.linkColorsTable);
        console.log('create link color map 2: ', this.session.style.linkColorsTableKeys);
        console.log('create link color map 3: ', this.session.style.linkColors);
        console.log('create link color map 4: ', this.session.style.linkAlphas);

        return result.aggregates;
      }

    private getLinksWithEffectiveColorValue(links: any[], field: string): any[] {
        if (String(field).toLowerCase() !== 'distance') {
            return links;
        }

        return links.map(link => ({
            ...link,
            [field]: this.getLinkColorValue(link, field)
        }));
    }
    
    /**
	 * updates the functions that set the color and transparency of the polygons [commonService.temp.style.polygonColorMap() and commonService.temp.style.polygonAlphaMap()]
	 * @returns {Object} where keys are the values to group (ie. subtype B,C,D...) and values are counts of the number of node for each key
	 */
    public createPolygonColorMap() {

        
        // If you store your “polygonGroups” in this.temp, do:
        if (!this.temp.polygonGroups || !this.session.style.widgets['polygons-color-show']) {
            this.temp.style.polygonColorMap = () => this.session.style.widgets['polygon-color'];
            // return [];
        }

        // If this.session.style.widgets['polygons-color-show', we need 
        let polygonGroups: { key: string; index?: number; values: any[] }[] = this.temp.polygonGroups || [];
        let polygonColors = this.session.style.polygonColors;

        if (!polygonColors || polygonColors.length === 0) {
            polygonColors = this.polygonPalette;
        }
        const polygonAlphas = this.session.style.polygonAlphas;

        // If polygonGroups length is 0 but polygons-color-show is true, rebuild
        // them from the active grouping field. This path is renderer-neutral and
        // also supports session/style initialization before a graph is mounted.
        if (polygonGroups.length === 0 && this.session.style.widgets['polygons-color-show']) {
            const groupingField = String(this.session.style.widgets['polygons-foci'] || '').trim();
            const groupMap = new Map<string, any[]>();
            this.getVisibleNodes().forEach(node => {
                const rawValue = groupingField && groupingField !== 'None'
                    ? node[groupingField]
                    : null;
                const firstValue = Array.isArray(rawValue) ? rawValue[0] : rawValue;
                const group = firstValue === undefined || firstValue === null
                    ? ''
                    : String(firstValue).trim();
                if (!group || group.toLowerCase() === 'null') {
                    return;
                }

                if (!groupMap.has(group)) {
                    groupMap.set(group, []);
                }
                groupMap.get(group)?.push(node);
            });
            polygonGroups = Array.from(groupMap.entries()).map(([key, values], index) => ({
                key,
                index,
                values: values.map(node => node._id ?? node.id)
            }));

            this.temp.polygonGroups = polygonGroups;
            if (this.session.style.widgets['polygon-color-table-visible'] == null) {
                this.session.style.widgets['polygon-color-table-visible'] = 'Dock';
            }
        }

        const result = this.colorMappingService.createPolygonColorMap(
          polygonGroups,
          polygonColors,
          polygonAlphas,
          this.debugMode
        );
      
        this.temp.style.polygonColorMap = result.colorMap;
        this.temp.style.polygonAlphaMap = result.alphaMap;
      
        this.session.style.polygonColors = result.updatedPolygonColors;
        this.session.style.polygonAlphas = result.updatedPolygonAlphas;
          
        return polygonGroups;
      }

    /**
     * Set commonService.session and commonService.temp back to default values; However keeps previous values for commonService.temp.mapData, commonService.session.files,
     * and commonService.session.meta
     */
    reset() {
        //debugger;

        // $("#network-statistics-hide").parent().trigger("click");
        // $("#SettingsTab").attr("data-target", "#sequence-controls-modal");

        const mapData = this.temp.mapData;
        this.temp = this.tempSkeleton();
        this.temp.mapData = mapData;

        const files = this.session.files;
        const meta = this.session.meta;

        this.session = this.sessionSkeleton();


        if(this.debugMode) {
            console.log('reset called: ', this.session.style.linkColors);
        }
                
        this.session.files = files;
        this.session.meta = meta;
        //this.layout.unbind("stateChanged");

        //this.layout.root.replaceChild(this.layout.root.contentItems[0], {
        //    type: "stack",
        //    content: []
        //});
        //this.session.layout.contentItems = [];
        //this.launchView("files");
    };

    /**
     * Rebuilds loaded graph data while preserving the current analysis settings.
     */
    resetData() {


        const newTempSkeleton = this.tempSkeleton();

        this.temp.matrix = newTempSkeleton.matrix;
        this.temp.trees = newTempSkeleton.trees;

        const files = this.session.files.slice();
        const meta = this.session.meta;

        if(this.debugMode) {
            console.log('reset data called');
            // console.log('session files1', JSON.stringify(this.visuals.microbeTrace.commonService.session.files));
            console.log('session files2', JSON.stringify(this.session.files));

            console.log('session data files: ', JSON.stringify(files));
            console.log('session data matrix: ', JSON.stringify(this.temp.matrix));
            console.log('session data nodes: ', JSON.stringify(this.session.data.nodes));
            console.log('session data nodes common: ',  JSON.stringify(this.session.data.nodes));
        }


        const newSessionSkeleton = this.sessionSkeleton();
        this.session.data = newSessionSkeleton.data;
        this.session.network = newSessionSkeleton.network;

        this.session.files = files;
        this.session.meta = meta;
    };

    getJurisdictions(): Promise<JurisdictionItem[]>{
        const path = `${this.appRootUrl()}assets/common/data/state_county_fips.csv`; // Refactor appRootUrl if necessary
        return this.http.get(path, { responseType: 'text' }).toPromise()
            .then(response => {
                return Papa.parse<JurisdictionItem>(response, { header: true }).data;
            })
            .catch(error => {
                console.error('Error fetching jurisdictions:', error);
                throw new Error('Unable to load jurisdiction reference data.');
            });

        // let options : any = {
        //     observe: "response",
        //     responseType: "blob",
        //     headers: new HttpHeaders({
        //         "Accept": "application/json"
        //     })
        // };

        // return this.http.request("get", path/*, options_*/).pipe(map((fileContents:any)=>{
        //     return Papa.parse(fileContents, {header: true}).data;
        // }));
        // $.get(path, response => {
        //     this.temp.mapData[name] = Papa.parse(response, { header: true }).data;
        //     resolve(this.temp.mapData[name]);
        // });
    }

    setAuspiceMapData(mapData: any) {
        const emptyMapData = this.dataSkeleton().auspiceMapData;
        const normalizedMapData = {
            countries: this.normalizeAuspiceMapLayer(mapData?.countries, emptyMapData.countries),
            states: this.normalizeAuspiceMapLayer(mapData?.states, emptyMapData.states)
        };

        this.session.data.auspiceMapData = normalizedMapData;
        delete this.temp.mapData.countries;
        delete this.temp.mapData.states;
    }

    private normalizeAuspiceMapLayer(layer: any, fallback: any) {
        return {
            ...fallback,
            ...layer,
            features: Array.isArray(layer?.features) ? layer.features : []
        };
    }

    private normalizeMapFeatureValue(value: any): string {
        return String(value ?? '').trim().toLowerCase();
    }

    private getCountryMapAliases(value: any): string[] {
        const normalizedValue = this.normalizeMapFeatureValue(value);
        if (['us', 'usa', 'united states', 'united states of america'].includes(normalizedValue)) {
            return ['us', 'usa', 'united states', 'united states of america'];
        }

        return [];
    }

    private getMapFeatureKeys(name: string, feature: any): string[] {
        const properties = feature?.properties || {};
        const keys = [feature?.id, properties.name];

        if (name === 'states') {
            keys.push(properties.usps);
        } else if (name === 'countries') {
            keys.push(...this.getCountryMapAliases(feature?.id));
            keys.push(...this.getCountryMapAliases(properties.name));
        }

        return keys
            .map(value => this.normalizeMapFeatureValue(value))
            .filter(value => value !== '');
    }

    private mergeAuspiceMapData(name: string, mapData: any) {
        const dynamicFeatures = this.session?.data?.auspiceMapData?.[name]?.features;
        if (!Array.isArray(dynamicFeatures) || dynamicFeatures.length === 0 || !Array.isArray(mapData?.features)) {
            return mapData;
        }

        const merged = {
            ...mapData,
            features: [...mapData.features]
        };
        const existingKeys = new Set<string>();

        merged.features.forEach(feature => {
            this.getMapFeatureKeys(name, feature).forEach(key => existingKeys.add(key));
        });

        dynamicFeatures.forEach(feature => {
            const featureKeys = this.getMapFeatureKeys(name, feature);
            if (featureKeys.length === 0 || featureKeys.some(key => existingKeys.has(key))) {
                return;
            }

            merged.features.push(feature);
            featureKeys.forEach(key => existingKeys.add(key));
        });

        return merged;
    }

    async getMapData(type): Promise<any> {

        //return new Promise(resolve => {

            const parts = type.split(".");
            const name = parts[0],
                format = parts[1];
            if (this.temp.mapData[name]) {
                this.temp.mapData[name] = this.mergeAuspiceMapData(name, this.temp.mapData[name]);
                return this.temp.mapData[name];
            }

            let path: string;


            switch (name) {
                case "zipcodes":

                    if (format == "csv") {
                        path = 'assets/common/data/zipcodes.csv';
                        const response = await firstValueFrom(this.http.get(path, { responseType: 'text' }));
                        this.temp.mapData[name] = Papa.parse(response, { header: true }).data;
                        return this.temp.mapData[name];
                        // return this.http.get(path, { responseType: 'text' }).toPromise()
                        //     .then(response => {
                        //         this.temp.mapData[name] = Papa.parse(response, { header: true }).data;
                        //         return this.temp.mapData[name];
                        //     });
                    }
                    break;
                case "countries":
                    if (format == "json") {
                        path = 'assets/common/data/countries.json';
                        const response = await firstValueFrom(this.http.get(path));
                        this.temp.mapData[name] = this.mergeAuspiceMapData(name, response);
                        return this.temp.mapData[name];
                        // return this.http.get(path).toPromise()
                        //     .then(response => {
                        //         this.temp.mapData[name] = response;
                        //         return this.temp.mapData[name];
                        //     });
                    }
                    break;
                case "counties":
                    if (format == "json") {
                        path = 'assets/common/data/counties.json';
                        const response = await firstValueFrom(this.http.get(path));
                        this.temp.mapData[name] = response;
                        return this.temp.mapData[name];
                    }
                    break;

                case "states":
                    if (format == "json") {
                        // let path = /*this.appRootUrl() +*/ 'assets/common/data/states.json';

                        path = 'assets/common/data/states.json';
                        const response = await firstValueFrom(this.http.get(path));
                        this.temp.mapData[name] = this.mergeAuspiceMapData(name, response);
                        return this.temp.mapData[name];
                        // return this.http.get(path).toPromise()
                        //     .then(response => {
                        //         this.temp.mapData[name] = response;
                        //         return this.temp.mapData[name];
                        //     });
                    }
                    break;

                case "land":
                    if (format == "json") {
                        path = 'assets/common/data/land.json';
                        const response = await firstValueFrom(this.http.get(path));
                        this.temp.mapData[name] = response;
                        return this.temp.mapData[name];

                        // return this.http.get(path).toPromise()
                        //     .then(response => {
                        //         this.temp.mapData[name] = response;
                        //         return this.temp.mapData[name];
                        //     });

                        // $.get(path, response => {
                        //     resolve(this.temp.mapData[name]);
                        // });
                    }
                    break;

            }

            //$.get("data/" + type, response => {
            //    debugger;
            //    if (format == "csv") {
            //        this.temp.mapData[name] = new Papa().parse(response, { header: true }).data;
            //    }
            //    if (format == "json") {
            //        this.temp.mapData[name] = response;
            //    }
            //    resolve(this.temp.mapData[name]);
            //});
        //});
    };

    /** 
     * XXXXX Not currently used; not sure future use XXXXX
     * Predicts whether white or black is most contrasting color
     * @param {string} hexcolor - hexcode representation of a color (ie. '#1e9d00')
     * @returns {string} - for hex representation of color (white or black)
     */
    contrastColor(hexcolor) {
        const r = parseInt(hexcolor.substr(1, 2), 16);
        const g = parseInt(hexcolor.substr(3, 2), 16);
        const b = parseInt(hexcolor.substr(5, 2), 16);
        const yiq = r * 299 + g * 587 + b * 114;
        return yiq >= 128000 ? "#000000" : "#ffffff";
    };

    /**
    *  XXXXX Not currently being executed. It's in the codebase but hidden behind comments XXXXX
    *	Returns the last element of an array
    * @param ra - an array (potentially could take other datatypes as well)
    * @returns {any} the last element in an array
    */
    peek(ra) {
        return ra[ra.length - 1];
    };


    launchView(view, callback: any = null) {


        this.LoadViewEvent.emit(view);


    };

    /**
     * Gives the size of a variable in MB
     * @param thing 
     * @returns {string} Size of thing in MB as a string ('4MB')
     */
    size(thing): string {
        if (!thing) thing = this.session;
        return (JSON.stringify(thing).length / 1024 / 1024).toLocaleString() + 'MB';
    };

    normalizeStyleCategoryValue(value: any): string {
        if (value === undefined || value === null) {
            return 'null';
        }

        if (typeof value === 'number' && Number.isNaN(value)) {
            return 'null';
        }

        if (typeof value === 'string') {
            const trimmedValue = value.trim().toLowerCase();
            if (trimmedValue === '' || trimmedValue === 'nan') {
                return 'null';
            }

            return String(value);
        }

        return String(value);
    }

    /**
     * Converts commonly used titles to a standard output; for less common titles nothing is changed
     * @param {string} title 
     */
    titleize(title: string): string {
        const raw = `${title ?? ''}`;
        const trimmed = raw.trim();
        const small = trimmed.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
        const exactTitles: { [key: string]: string } = {
            'null': '(Empty)',
            'id': 'ID',
            'tn93': 'TN93',
            'snps': 'SNPs',
            '2d network': '2D Network',
            '3d network': '3D Network',
            'geo map': 'Map',
            'nn': 'Nearest Neighbor',
            'seq': 'Sequence',
            'hasdistance': 'Has Distance',
            'distanceorigin': 'Distance Origin',
            'distanceorigins': 'Distance Origins'
        };

        if (exactTitles[small]) return exactTitles[small];

        // Preserve free-form labels that users already wrote with spaces/case.
        if (!/[_-]/.test(trimmed)) {
            return raw;
        }

        // Network import provenance fields use raw snake_case keys internally;
        // keep those keys stable while showing readable labels in the UI.
        const words: { [key: string]: string } = {
            'id': 'ID',
            'ids': 'IDs',
            'mt': 'MicrobeTrace',
            'nn': 'Nearest Neighbor',
            'seq': 'Sequence',
            'snps': 'SNPs',
            'tn93': 'TN93',
            'graphml': 'GraphML',
            'graphmlgraph': 'GraphML Graph',
            'gexf': 'GEXF',
            'xgmml': 'XGMML',
            'cx2': 'CX2',
            'cyjs': 'Cytoscape JSON',
            'cx': 'CX',
            'dot': 'DOT',
            'gml': 'GML',
            'x': 'X',
            'y': 'Y',
            'vx': 'VX',
            'vy': 'VY'
        };
        const readable = trimmed
            .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
            .replace(/[_-]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();

        return readable
            .split(' ')
            .filter(part => part.length > 0)
            .map(part => words[part.toLowerCase()] || part.charAt(0).toUpperCase() + part.slice(1))
            .join(' ');
    };

    /** 
     * Set up the clusters; new clusters are created as needed; node.cluster is set to cluster id.
     * When a node is found that isn't in tempnodes, a cluster is created and a depth-first search is preformed.
     * During DFS, nodes are added to tempnodes, the node.cluster is assigned and information in cluster is updated
     */
    tagClusters(): Promise<void> {
        return new Promise<void>(resolve => {
            const start = Date.now();
            const metric = this.session.style.widgets["link-sort-variable"];
            const resolvedSubsetFilter = this.resolveNetworkSubsetFilter();
            const nodesForClusters = resolvedSubsetFilter.active
                ? this.session.data.nodes.filter(node => this.nodePassesNetworkSubset(node, resolvedSubsetFilter))
                : this.session.data.nodes;
            const linksForClusters = resolvedSubsetFilter.active
                ? this.session.data.links.filter((link, index) => this.linkPassesNetworkSubset(link, index, resolvedSubsetFilter))
                : this.session.data.links;
            const summary = buildVisibleClusterSummary(
                nodesForClusters,
                linksForClusters,
                metric
            );

            this.session.data.clusters = summary.clusters;
            this.temp.nodes = [];

            this.session.data.nodes.forEach(node => {
                node.cluster = null;
                node.degree = 0;
            });

            nodesForClusters.forEach((node, index) => {
                node.cluster = summary.nodeClusterByIndex[index];
                node.degree = summary.degrees[index];
            });

            this.session.data.links.forEach(link => {
                link.cluster = null;
            });

            linksForClusters.forEach((link, index) => {
                link.cluster = summary.linkClusterByIndex[index];
            });

            if (this.debugMode) {
                console.log("Cluster Tagging time:", (Date.now() - start).toLocaleString(), "ms");
            }
            this.recordPerformanceTiming('network', 'tagClusters', start, {
                nodes: this.session.data.nodes.length,
                links: this.session.data.links.length,
                clusters: this.session.data.clusters.length,
                subsetActive: resolvedSubsetFilter.active,
                metric
            });
            resolve();
        });
    };

    /**
     * Sets node visibility to true when it cluster is visible
     * @param {boolean} silent - whether to trigger node-visibility event (True doesn't trigger, False does)
     */
    setNodeVisibility(silent) {
        console.log('--- Set node viz called');
        let start = Date.now();
        let dateField = this.session.style.widgets["timeline-date-field"];
        let nodes = this.session.data.nodes,
            clusters = this.session.data.clusters;
        let n = nodes.length;
        let visibleNodes = 0;
        const hasTimelineStart = this.hasValidTimelineDateValue(this.session.state.timeStart);
        const hasTimelineEnd = this.hasValidTimelineDateValue(this.session.state.timeEnd);
        const timelineStart = hasTimelineStart ? moment(this.session.state.timeStart).toDate() : null;
        const timelineEnd = hasTimelineEnd ? moment(this.session.state.timeEnd).toDate() : null;
        const resolvedSubsetFilter = this.resolveNetworkSubsetFilter();
        for (let i = 0; i < n; i++) {
            const node = nodes[i];

            node.visible = true;
            if (!this.nodePassesNetworkSubset(node, resolvedSubsetFilter)) {
                node.visible = false;
            }
            const cluster = clusters[node.cluster];

            if (node.visible && cluster) {
                // TODO: uncomment if something breaks since this was defaulted to visible
                // cluster.visible = true;
                // console.log('setting cluster vis: ', cluster);
                // console.log('setting node vis: ', node.visible);
                node.visible = node.visible && cluster.visible;
            }
            if (node.visible && dateField != "None") {
                const rawDateValue = node[dateField];
                if (this.hasValidTimelineDateValue(rawDateValue) && timelineEnd) {
                    const nodeDate = moment(rawDateValue).toDate();
                    node.visible =
                        node.visible &&
                        timelineEnd >= nodeDate &&
                        (!timelineStart || timelineStart <= nodeDate);
                }
            }

            if (node.visible) visibleNodes++;

            // if (node._id === "NIMR_NG894803") {
            //     console.log('setting node vis 2: ', _.cloneDeep(node));
            // }
        }
        if (!silent) {
            console.log('--- Set node viz NOT SILENT trigger node-visibility');
            $(document).trigger("node-visibility");
        } 

        this.recordPerformanceTiming('network', 'setNodeVisibility', start, {
            nodes: n,
            visibleNodes,
            silent,
            dateField,
            subsetActive: resolvedSubsetFilter.active
        });

        if(this.debugMode) {
            console.log('--- Set node viz nodes length: ', visibleNodes);
            console.log("Node Visibility Setting time:", (Date.now() - start).toLocaleString(), "ms");        
        }
       
    };

    /**
     * Sets link visibility based on distance, link-threshold, nearestNeighbor setting, etc...
     * @param {boolean} silent - whether to trigger link-visibility event (True doesn't trigger, False does)
     * @param {boolean} [checkCluster=true] - defaults to true; whether to include cluster.visibility when setting link.visibility
     */
    setLinkVisibility(silent: boolean, checkCluster = true) {
        let start = Date.now();
        let metric = this.session.style.widgets["link-sort-variable"],
            threshold = this.session.style.widgets["link-threshold"],
            showNN = this.session.style.widgets["link-show-nn"];
        let links = this.session.data.links;
        let clusters = this.session.data.clusters;
        let n = links.length;
        let visibleLinks = 0;
        const globalOriginOrder = this.normalizeLinkOrigins(this.session.style.widgets['link-origin-array-order']);
        const resolvedSubsetFilter = this.resolveNetworkSubsetFilter();
    
    
        if(this.debugMode) {
            console.log(`Setting Link Visibility with ${metric} ${threshold} ${showNN}`);
            console.log('Global Origin Order:', globalOriginOrder); // Log global order
        }
    
          //log all links that are visible and their origin
          //console.log('--- visible links1 (Start): ', _.cloneDeep(links.filter(l => l.visible)));
    
    
        for (let i = 0; i < n; i++) {
    
            const link = links[i]; // Reference to the object in session.data.links
            const distanceOrigins = this.getLinkDistanceOrigins(link);
            const allOrigins = this.getLinkAllOrigins(link);

            distanceOrigins.forEach(distanceOrigin => {
                if (!allOrigins.includes(distanceOrigin)) {
                    allOrigins.push(distanceOrigin);
                }
            });
            this.setLinkAllOrigins(link, allOrigins);

            let finalOrigins = [...allOrigins];

            let visible = true;
            let overrideNN = false;
    
    
            // Visibility Logic based on metric/threshold/hasDistance
            if (link[metric] == null) { // No distance value for the current metric
                 // Check for non-distance origins using the *copy*
                if (finalOrigins.filter(fileName => !this.isDistanceBackedOrigin(fileName, distanceOrigins)).length > 0) {
                    // Filter the *copy* for visibility check
                    finalOrigins = finalOrigins.filter(fileName => !this.isDistanceBackedOrigin(fileName, distanceOrigins));
                    overrideNN = true;
                    visible = true;
                } else {
                    visible = false;
                }
            } else { // Has a distance value for the current metric
                if (link.hasDistance) {
                    visible = link[metric] <= threshold;
                    if (!visible) {
                         // Distance is above threshold. Check for other origins using the *copy*.
                        if (finalOrigins.filter(fileName => {
                                 const hasAuspice = /[Aa]uspice/.test(fileName); // Preserved Auspice check
                                 const includesDistanceOrigin = this.isDistanceBackedOrigin(fileName, distanceOrigins);
                                 return fileName && !includesDistanceOrigin && !hasAuspice;
                             }).length > 0
                        ) {
                            // Filter the *copy* for visibility check
                              finalOrigins = finalOrigins.filter(fileName => {
                                  const hasAuspice = /[Aa]uspice/.test(fileName);
                                  const includesDistanceOrigin = this.isDistanceBackedOrigin(fileName, distanceOrigins);
                                  return fileName && !includesDistanceOrigin && !hasAuspice;
                              });
                              overrideNN = true;
                              visible = true;
                         }
                         // If only distance origin existed and it's above threshold, 'visible' remains false.
                    }
                } else {
                    // Has a distance value but hasDistance is false? Treat as always visible.
                    overrideNN = true;
                    visible = true;
                }
            }
    
            // NN Pruning Logic
            if (visible && showNN && !overrideNN) {
                 const wasVisible = visible;
                 visible = visible && link.nn;
                 if (!visible && wasVisible) { // Check if NN made it invisible
                      // Check *copy* for other origins
                     if (finalOrigins.filter(fileName => !this.isDistanceBackedOrigin(fileName, distanceOrigins)).length > 0) {
                          // Filter the *copy*
                          finalOrigins = finalOrigins.filter(fileName => !this.isDistanceBackedOrigin(fileName, distanceOrigins));
                          visible = true; // Keep visible due to non-distance origin
                     }
                 }
            }
    
            // Cluster Visibility Check
            if (visible && !this.linkPassesNetworkSubset(link, i, resolvedSubsetFilter)) {
                visible = false;
            }

            const cluster = clusters[link.cluster];
            if (checkCluster && clusters.length > 0) {
                visible = visible && Boolean(cluster) && cluster.visible;
            }
    
            link.origin = this.orderLinkOriginsForDisplay(finalOrigins, globalOriginOrder);
    
            link.visible = visible; // Set final visibility
            if (visible) visibleLinks++;
    
        } // End of loop

        // Evidence status depends on the active genetic metric and threshold, so
        // refresh the compact summaries after visibility inputs are finalized.
        this.refreshConnectionEvidence();
    
        //log all links that are visible and their origin
        //console.log('--- visible links (End of setLinkVisibility): ', _.cloneDeep(links.filter(l => l.visible)));
    
        if (!silent) {
            // $(document).trigger("link-visibility");
        }
    
    
        this.recordPerformanceTiming('network', 'setLinkVisibility', start, {
            links: n,
            visibleLinks,
            silent,
            checkCluster,
            metric,
            threshold,
            showNN,
            subsetActive: resolvedSubsetFilter.active
        });

        if(this.debugMode) {
            console.log("Link Visibility Setting time:", (Date.now() - start).toLocaleString(), "ms");
        }
    };

    /**
     * Set the visibility of each cluster based on if cluster size is greater than cluster-minimum-size
     * @param {boolean} silent whether to trigger cluster-visibility event (True doesn't trigger, False does)
     */
    setClusterVisibility(silent: boolean) {
        //let start = Date.now();
        let min = this.session.style.widgets["cluster-minimum-size"];
        let clusters = this.session.data.clusters;
        let n = clusters.length;
        if (this.debugMode) {
            console.log('cluster nodes ', clusters);
        }
        for (let i = 0; i < n; i++) {
            const cluster = clusters[i];
           
            cluster.visible = cluster.nodes >= min;
        }
        if (!silent) $(document).trigger("cluster-visibility");//$window.trigger("cluster-visibility");
        // console.log("Cluster Visibility Setting time:", (Date.now() - start).toLocaleString(), "ms");
    };


    // updatePinNodes(copy: boolean) {
    //     let nodes =  this.session.network.nodes;
    //     let n = nodes.length;
    //     for (let i = 0; i < n; i++) {
    //         const node = nodes[i]; 
    //         if (copy && node.fixed) node.preFixed = true;
    //         if (!copy &&  this.session.network.timelineNodes[i].preFixed) {
    //             node.fixed = true;
    //             node.fx = node.x;
    //             node.fy = node.y;
    //         }
    //     }
    // }

    /**
     * @returns {any[]} Returns an array with a copy of each node object // TODO:: Do we need this?
     */
    getNetworkNodes = () => {
        let nodes =  this.session.network.nodes;
        let n = nodes.length;
        let out = [];
          for (let i = 0; i < n; i++) {
            const node = nodes[i];
            out.push(JSON.parse(JSON.stringify(node)));
          }
        return out;
      };

    /**
     * Creates and updates the threshold histogram that is found in global settings.
     * Clicking on the histogram will update the link threshold
     * @param [histogram] - optional parameter
     */
    async updateThresholdHistogram(histogram?: any) {

        let width = 260,
        height = 48,
        svg = null;
        const getReadout = () => $("#threshold-sparkline-readout");

        // Update histogram so that it can be altered outside of the main wrapper 
        if(histogram){
            this.thresholdHistogram = histogram;
        }
        
        svg = d3
        .select(this.thresholdHistogram)
        .html(null)
        .attr("width", width)
        .attr("height", height);

        const lsv = this.session.style.widgets["link-sort-variable"];
        const distanceCache = this.getStoredDistanceEdgeCache(lsv);
        const data = [...distanceCache.sortedValues];
        const sweepSummary = this.getThresholdSweepSummary(lsv);
        const thresholdPolicy = this.getDistanceThresholdPolicy(lsv, data);

        if (data.length === 0) {
            const readout = getReadout();
            if (readout.length > 0) {
                readout.text("No threshold readout available");
            }
            return;
        }

        let min = data[0];
        let max = data[data.length - 1];

        // Add all link distances to data, find max and min distances
        // const links = this.session.data.links;
        // const lsv = this.session.style.widgets["link-sort-variable"];
        // const n = links.length;
        // let max = -Infinity;
        // let min = Infinity;
        // const data: number[] = new Array(n);
        // let dist: number;

        // First pass: Compute min and max distances without storing them in a separate array
        // for (let i = 0; i < n; i++) {
        //     const dist = typeof links[i][lsv] === 'string' ? parseFloat(links[i][lsv]) : links[i][lsv];

        //     // Update min and max
        //     if (dist < min) {
        //         min = dist;
        //     }
        //     if (dist > max) {
        //         max = dist;
        //     }
        // }

        
        let range = max - min;
        let ticks = 40;

        if (range === 0) {
            range = 1;
            max = min + range;
        }

        const x = d3
            .scaleLinear()
            .domain([min, max])
            .range([0, width]);

        const bins = d3
            .histogram()
            .domain((x as any).domain())
            .thresholds(x.ticks(ticks))(data);

        const y = d3
            .scaleLinear()
            .domain([0, d3.max(bins, d => (d as any).length)])
            .range([height, 0]);

        const formatThresholdValue = (value: number) => this.formatDisplayedDistanceValue(value, lsv);
        const formatClusterCount = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'cluster' : 'clusters'}`;
        const setDefaultReadout = () => {
            const readout = getReadout();
            if (readout.length === 0) {
                return;
            }

            readout.text("Hover chart for cluster count");
        };

        const bar = svg
            .selectAll(".bar")
            .data(bins)
            .enter()
            .append("g")
            .attr("class", "bar")
            .attr("transform", d => "translate(" + x(d.x0) + "," + y(d.length) + ")");

        bar
            .append("rect")
            .attr("x", 1)
            .attr("width", 6)
            .attr("height", d => height - y(d.length));

        let clusterY = null;
        let hoverGuide = null;
        let hoverDot = null;

        if (sweepSummary.thresholds.length > 0) {
            const maxClusterCount = sweepSummary.clusterCounts.reduce(
                (maxCount, clusterCount) => clusterCount > maxCount ? clusterCount : maxCount,
                1
            );
            const buildSweepLinePoints = () => {
                const thresholdCount = sweepSummary.thresholds.length;
                const maxRenderedPoints = width * 8;

                if (thresholdCount <= maxRenderedPoints) {
                    return sweepSummary.thresholds.map((threshold, index) => ({
                        threshold,
                        clusterCount: sweepSummary.clusterCounts[index]
                    }));
                }

                const bucketCount = Math.max(1, width * 2);
                const thresholdMin = sweepSummary.thresholds[0];
                const thresholdMax = sweepSummary.thresholds[thresholdCount - 1];
                const thresholdSpan = thresholdMax - thresholdMin || 1;
                const selectedIndexes = new Set<number>([0, thresholdCount - 1]);
                let currentBucket = -1;
                let firstIndex = 0;
                let lastIndex = 0;
                let minIndex = 0;
                let maxIndex = 0;

                const flushBucket = () => {
                    selectedIndexes.add(firstIndex);
                    selectedIndexes.add(minIndex);
                    selectedIndexes.add(maxIndex);
                    selectedIndexes.add(lastIndex);
                };

                for (let index = 0; index < thresholdCount; index++) {
                    const threshold = sweepSummary.thresholds[index];
                    const bucket = Math.max(
                        0,
                        Math.min(
                            bucketCount - 1,
                            Math.floor(((threshold - thresholdMin) / thresholdSpan) * bucketCount)
                        )
                    );

                    if (bucket !== currentBucket) {
                        if (currentBucket !== -1) {
                            flushBucket();
                        }

                        currentBucket = bucket;
                        firstIndex = index;
                        lastIndex = index;
                        minIndex = index;
                        maxIndex = index;
                        continue;
                    }

                    lastIndex = index;

                    if (sweepSummary.clusterCounts[index] < sweepSummary.clusterCounts[minIndex]) {
                        minIndex = index;
                    }

                    if (sweepSummary.clusterCounts[index] > sweepSummary.clusterCounts[maxIndex]) {
                        maxIndex = index;
                    }
                }

                flushBucket();

                return Array
                    .from(selectedIndexes)
                    .sort((a, b) => a - b)
                    .map((index) => ({
                        threshold: sweepSummary.thresholds[index],
                        clusterCount: sweepSummary.clusterCounts[index]
                    }));
            };

            const sweepLinePoints = buildSweepLinePoints();
            clusterY = d3
                .scaleLinear()
                .domain([0, maxClusterCount])
                .range([height - 2, 2]);

            const clusterLine = d3
                .line<{ threshold: number; clusterCount: number }>()
                .curve(d3.curveStepAfter)
                .x((point) => x(point.threshold))
                .y((point) => clusterY(point.clusterCount));

            svg
                .append("path")
                .datum(sweepLinePoints)
                .attr("class", "threshold-cluster-sweep")
                .attr("fill", "none")
                .attr("stroke", "#ff8300")
                .attr("stroke-width", 1.5)
                .attr("stroke-linejoin", "round")
                .attr("stroke-linecap", "round")
                .attr("opacity", 0.9)
                .attr("pointer-events", "none")
                .attr("d", clusterLine);

            hoverGuide = svg
                .append("line")
                .attr("class", "threshold-cluster-hover-guide")
                .attr("y1", 2)
                .attr("y2", height - 2)
                .attr("stroke", "#ff8300")
                .attr("stroke-width", 1)
                .attr("stroke-dasharray", "2,2")
                .attr("opacity", 0)
                .attr("pointer-events", "none");

            hoverDot = svg
                .append("circle")
                .attr("class", "threshold-cluster-hover-dot")
                .attr("r", 3)
                .attr("fill", "#ff8300")
                .attr("stroke", "#ffffff")
                .attr("stroke-width", 1)
                .attr("opacity", 0)
                .attr("pointer-events", "none");
        }

        let that = this;
        setDefaultReadout();

        function getHoveredThresholdValue() {
            const xc = Math.max(0, Math.min(width, (d3 as any).mouse(svg.node())[0]));
            const rawThreshold = x.invert(xc);

            if (thresholdPolicy.kind !== 'integer') {
                return rawThreshold;
            }

            const closestIndex = getClosestSweepIndex(rawThreshold);
            return closestIndex >= 0
                ? sweepSummary.thresholds[closestIndex]
                : Math.round(rawThreshold);
        }

        function getClosestSweepIndex(threshold: number): number {
            const thresholds = sweepSummary.thresholds;
            if (thresholds.length === 0) {
                return -1;
            }

            let low = 0;
            let high = thresholds.length - 1;

            while (low < high) {
                const mid = Math.floor((low + high) / 2);
                if (thresholds[mid] < threshold) {
                    low = mid + 1;
                } else {
                    high = mid;
                }
            }

            if (low === 0) {
                return 0;
            }

            const previous = low - 1;
            return Math.abs(thresholds[previous] - threshold) <= Math.abs(thresholds[low] - threshold)
                ? previous
                : low;
        }

        /**
         * Uses the position on the histogram to set the link thresehold value
         */
        function updateThreshold() {
            const hoveredThreshold = getHoveredThresholdValue();
            that.session.style.widgets["link-threshold"] = hoveredThreshold;

            if (
                that.visuals &&
                that.visuals.microbeTrace &&
                typeof that.visuals.microbeTrace.syncThresholdDisplayFromStoredValue === 'function'
            ) {
                that.visuals.microbeTrace.syncThresholdDisplayFromStoredValue();
            } else {
                $("#link-threshold").val(that.toDisplayedDistanceValue(hoveredThreshold, lsv));
            }
        }

        function updateHoverReadout() {
            const readout = getReadout();
            if (readout.length === 0 || sweepSummary.thresholds.length === 0 || !clusterY) {
                return;
            }

            const hoveredThreshold = getHoveredThresholdValue();
            const closestIndex = getClosestSweepIndex(hoveredThreshold);

            if (closestIndex < 0) {
                return;
            }

            const thresholdValue = sweepSummary.thresholds[closestIndex];
            const clusterCount = sweepSummary.clusterCounts[closestIndex];
            readout.text(`Orange line at ${formatThresholdValue(thresholdValue)}: ${formatClusterCount(clusterCount)}`);

            if (hoverGuide) {
                hoverGuide
                    .attr("x1", x(thresholdValue))
                    .attr("x2", x(thresholdValue))
                    .attr("opacity", 0.7);
            }

            if (hoverDot) {
                hoverDot
                    .attr("cx", x(thresholdValue))
                    .attr("cy", clusterY(clusterCount))
                    .attr("opacity", 1);
            }
        }

        function clearHoverReadout() {
            setDefaultReadout();
            if (hoverGuide) {
                hoverGuide.attr("opacity", 0);
            }
            if (hoverDot) {
                hoverDot.attr("opacity", 0);
            }
        }

        svg.on("click", () => {
            updateThreshold();
            this._debouncedUpdateNetworkVisuals();
        });

        svg.on("mouseover", () => {
            updateHoverReadout();
            const hoveredThreshold = getHoveredThresholdValue();
            $('#filtering-threshold').prop('title', `Set the maximum genetic distance allowed for threshold-controlled links. Current hover: ${formatThresholdValue(hoveredThreshold)}.`);
          });

        svg.on("mousemove", () => {
            updateHoverReadout();
        });

        svg.on("mouseleave", () => {
            clearHoverReadout();
        });

        svg.on("mousedown", () => {
            (d3 as any).event.preventDefault();
            svg.on("mousemove", () => {
                updateThreshold();
                updateHoverReadout();
            });
            svg.on("mouseup mouseleave", () => {
                this._debouncedUpdateNetworkVisuals();
                clearHoverReadout();
                svg
                    .on("mousemove", updateHoverReadout)
                    .on("mouseup", null)
                    .on("mouseleave", clearHoverReadout);
            });
        });

        data.length = 0;

    };

}

export interface JurisdictionItem{
    jurisdiction_com_code: string | undefined;
    jurisdiction_com_name: string | undefined;
    subjurisdiction_code: string | undefined;
    subjurisdiction_name: string | undefined;
}

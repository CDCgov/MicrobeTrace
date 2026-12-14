import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Inject,
  OnDestroy,
  OnInit,
  ViewChild,
} from '@angular/core';
import { BaseComponentDirective } from '@app/base-component.directive';
import { CommonService } from '@app/contactTraceCommonServices/common.service';
import { sanitizeExportRows } from '@app/contactTraceCommonServices/export-sanitization';
import {
  applyNetworkNodeCompositionSegments,
  EMPTY_NETWORK_NODE_VISUAL_FEATURES,
} from '@app/contactTraceCommonServices/network-node-features';
import {
  buildPieChartSvgDataUri,
  type PieChartSlice,
} from '@app/contactTraceCommonServices/pie-chart-utils';
import { MicobeTraceNextPluginEvents } from '@app/helperClasses/interfaces';
import {
  captureNetworkRendererComposite,
} from '@app/visualizationComponents/TwoDComponent/network-renderer-export';
import {
  SigmaNetworkRendererAdapter,
  SigmaPocGraphData,
} from '@app/visualizationComponents/TwoDComponent/sigma-network-renderer.adapter';
import { ComponentContainer } from 'golden-layout';
import { saveAs } from 'file-saver';
import * as Papa from 'papaparse';
import {
  AllelicMetadataFieldSummary,
  findMinimalConnectingSubtree,
  summarizeAllelicMetadata,
} from '../../analysis/allelic-tree-projection';
import { buildAllelicTreeLayouts } from '../../analysis/allelic-analysis';
import {
  AllelicTreeAnalysisV1,
  AllelicTreeLayoutKind,
  AllelicTreeLayoutV1,
  AllelicTreeViewStateV1,
  AllelicSampleProfileV1,
  CollapsedAllelicProfileV1,
} from '../../models/allelic-analysis.models';
import { AllelicTreeSessionService } from '../../services/allelic-tree-session.service';

interface AllelicTreeLegendItem {
  value: string;
  color: string;
  sampleCount: number;
  profileCount: number;
}

interface AllelicTreeQualityBand {
  value: string;
  color: string;
  minimumCalledFraction: number;
}

const ALLELIC_TREE_METADATA_PALETTE = [
  '#2563eb', '#db2777', '#16a34a', '#ea580c', '#7c3aed',
  '#0891b2', '#ca8a04', '#be123c', '#4f46e5', '#0f766e',
];
const ALLELIC_TREE_MISSING_VALUE = 'Missing';
const ALLELIC_TREE_QUALITY_BANDS: AllelicTreeQualityBand[] = [
  { value: 'Complete (100%)', color: '#15803d', minimumCalledFraction: 1 },
  { value: 'High (90–99%)', color: '#2563eb', minimumCalledFraction: 0.9 },
  { value: 'Good (85–89%)', color: '#0891b2', minimumCalledFraction: 0.85 },
  { value: 'Moderate (80–84%)', color: '#d97706', minimumCalledFraction: 0.8 },
  { value: 'Low (<80%)', color: '#dc2626', minimumCalledFraction: 0 },
];

@Component({
  selector: 'app-allelic-tree',
  templateUrl: './allelic-tree.component.html',
  styleUrls: ['./allelic-tree.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class AllelicTreeComponent extends BaseComponentDirective
  implements OnInit, AfterViewInit, OnDestroy, MicobeTraceNextPluginEvents {
  static readonly componentTypeName = 'Allelic Tree';

  @ViewChild('sigmaHost') sigmaHost?: ElementRef<HTMLElement>;

  analysis: AllelicTreeAnalysisV1 | null = null;
  layoutKind: AllelicTreeLayoutKind = 'rectangular';
  searchText = '';
  searchMessage = '';
  selectedProfile: CollapsedAllelicProfileV1 | null = null;
  hoveredProfile: CollapsedAllelicProfileV1 | null = null;
  focusedProfileId: string | null = null;
  focusKind: 'branch' | 'selection' | null = null;
  focusMode: 'dim' | 'hide' = 'hide';
  memberSearchText = '';
  filterPanelOpen = false;
  quickFilterField = 'None';
  quickFilterOperator = 'equals';
  quickFilterValue = '';
  stylePanelOpen = false;
  metadataColorField = 'None';
  showPieCharts = true;
  showLegend = true;
  showNodeLabels = true;
  showBranchLabels = true;
  nodeSizeScale = 1;
  displayRootProfileIds: string[] = [];
  availableMetadataFields: string[] = [];
  legendItems: AllelicTreeLegendItem[] = [];
  viewActive = true;
  exportBusy = false;
  rendererLiveStatus = 'Use arrow keys to move through profiles. Press Enter or Space to select and Escape to clear selection.';
  private keyboardFocusedProfileId: string | null = null;

  private renderer: SigmaNetworkRendererAdapter | null = null;
  private destroyed = false;
  private syncingExternalSelection = false;
  private metadataColorByValue = new Map<string, string>();
  private projectedLayouts: Record<AllelicTreeLayoutKind, AllelicTreeLayoutV1> | null = null;

  private readonly handleResize = (): void => {
    window.requestAnimationFrame(() => this.resizeRendererIfReady());
  };

  private readonly handleShow = (): void => {
    this.viewActive = true;
    this.cdr.markForCheck();
    window.setTimeout(() => {
      this.resizeRendererIfReady();
      if (!this.renderer) this.render();
    }, 0);
  };

  private readonly handleHide = (): void => {
    this.viewActive = false;
  };

  private readonly handleExternalSelection = (): void => {
    this.syncRendererSelection();
    if (this.focusKind === 'selection') {
      if (this.selectedProfileIds().size < 2) {
        this.focusKind = null;
        this.persistViewState();
      }
      this.render(true);
    }
    this.cdr.markForCheck();
  };

  private readonly handleExternalVisibility = (): void => {
    this.render(true);
  };

  constructor(
    @Inject(BaseComponentDirective.GoldenLayoutContainerInjectionToken) private container: ComponentContainer,
    elementRef: ElementRef<HTMLElement>,
    public commonService: CommonService,
    private sessionService: AllelicTreeSessionService,
    private cdr: ChangeDetectorRef,
  ) {
    super(elementRef.nativeElement);
  }

  private resizeRendererIfReady(): void {
    const host = this.sigmaHost?.nativeElement;
    if (host && host.clientWidth >= 2 && host.clientHeight >= 2) this.renderer?.resize();
  }

  ngOnInit(): void {
    this.analysis = this.sessionService.getAnalysis();
    const savedViewState = this.sessionService.getViewState();
    this.layoutKind = this.normalizeLayoutKind(
      savedViewState?.layout ?? this.commonService.session?.style?.widgets?.['allelic-tree-layout'],
    );
    this.focusMode = savedViewState?.focusMode === 'dim' ? 'dim' : 'hide';
    this.focusKind = savedViewState?.focusKind === 'selection'
      ? 'selection'
      : savedViewState?.focusedProfileId ? 'branch' : null;
    this.focusedProfileId = savedViewState?.focusedProfileId
      && this.analysis?.profiles.some(profile => profile.profileId === savedViewState.focusedProfileId)
      ? savedViewState.focusedProfileId
      : null;
    this.initializeDisplayRoots(savedViewState);
    this.initializeStyle(savedViewState);
    if (this.focusKind === 'branch' && !this.focusedProfileId) this.focusKind = null;
    this.container.on('resize', this.handleResize);
    this.container.on('show', this.handleShow);
    this.container.on('hide', this.handleHide);
    $(document).on('node-selected.allelicTree', this.handleExternalSelection);
    $(document).on('node-visibility.allelicTree', this.handleExternalVisibility);
  }

  ngAfterViewInit(): void {
    this.render(false, true);
  }

  private normalizeLayoutKind(value: unknown): AllelicTreeLayoutKind {
    return value === 'radial' ? 'radial' : 'rectangular';
  }

  private initializeDisplayRoots(savedViewState: AllelicTreeViewStateV1 | null): void {
    this.displayRootProfileIds = savedViewState?.displayRootProfileIds ?? [];
    this.refreshDisplayLayouts();
  }

  private refreshDisplayLayouts(): void {
    if (!this.analysis) {
      this.projectedLayouts = null;
      this.displayRootProfileIds = [];
      return;
    }
    const validProfileIds = new Set(this.analysis.profiles.map(profile => profile.profileId));
    const requestedRoots = this.displayRootProfileIds.filter(profileId => validProfileIds.has(profileId));
    this.projectedLayouts = buildAllelicTreeLayouts(
      this.analysis.profiles.map(profile => profile.profileId),
      this.analysis.edges,
      requestedRoots,
      new Map(this.analysis.profiles.map(profile => [profile.profileId, profile.memberSampleIds.length])),
    );
    this.displayRootProfileIds = [...this.projectedLayouts.rectangular.displayRoots];
  }

  private get activeLayout(): AllelicTreeLayoutV1 {
    return this.projectedLayouts?.[this.layoutKind]
      ?? this.analysis!.layouts[this.layoutKind];
  }

  private initializeStyle(savedViewState: AllelicTreeViewStateV1 | null): void {
    this.refreshAvailableMetadataFields();
    const savedStyle = savedViewState?.style;
    const requestedField = String(savedStyle?.metadataField ?? '').trim();
    this.metadataColorField = requestedField === 'None'
      ? 'None'
      : this.availableMetadataFields.includes(requestedField)
        ? requestedField
        : this.resolveDefaultMetadataField();
    this.showPieCharts = savedStyle?.showPieCharts !== false;
    this.showLegend = savedStyle?.showLegend !== false;
    this.showNodeLabels = savedStyle?.showNodeLabels !== false;
    this.showBranchLabels = savedStyle?.showBranchLabels !== false;
    this.nodeSizeScale = Math.max(0.6, Math.min(2, Number(savedStyle?.nodeSizeScale) || 1));
  }

  private refreshAvailableMetadataFields(): void {
    this.availableMetadataFields = Array.from(new Set(
      (this.analysis?.samples ?? []).flatMap(sample => Object.keys(sample.metadata)),
    )).sort((left, right) => left.localeCompare(right));
  }

  private resolveDefaultMetadataField(): string {
    if (!this.analysis || !this.availableMetadataFields.length) return 'None';
    const preferredNames = ['region', 'location', 'country', 'facility', 'ward', 'specimen', 'resistance'];
    for (const preferred of preferredNames) {
      const exact = this.availableMetadataFields.find(field => field.toLocaleLowerCase() === preferred);
      if (exact) return exact;
    }
    const usefulCategorical = this.availableMetadataFields.find(field => {
      const values = new Set(this.analysis!.samples.map(sample => this.metadataValue(sample, field)));
      return values.size >= 2 && values.size <= 12;
    });
    return usefulCategorical ?? 'None';
  }

  private metadataValue(sample: AllelicSampleProfileV1, field = this.metadataColorField): string {
    const value = String(sample.metadata[field] ?? '').trim();
    return value || ALLELIC_TREE_MISSING_VALUE;
  }

  get colorLegendTitle(): string {
    return this.metadataColorField === 'None'
      ? 'Profile quality'
      : this.formatMetadataField(this.metadataColorField);
  }

  private profileQualityBand(profile: CollapsedAllelicProfileV1): AllelicTreeQualityBand {
    const calledFraction = this.analysis?.locusIds.length
      ? profile.calledLoci / this.analysis.locusIds.length
      : 0;
    return ALLELIC_TREE_QUALITY_BANDS.find(band => calledFraction >= band.minimumCalledFraction)
      ?? ALLELIC_TREE_QUALITY_BANDS[ALLELIC_TREE_QUALITY_BANDS.length - 1];
  }

  private refreshLegendItems(): void {
    this.legendItems = [];
    this.metadataColorByValue.clear();
    if (!this.analysis) return;

    const visibleSampleIds = this.canonicallyVisibleSampleIds();
    if (this.metadataColorField === 'None') {
      const counts = new Map(ALLELIC_TREE_QUALITY_BANDS.map(band => [band.value, {
        sampleCount: 0,
        profileCount: 0,
      }]));
      this.analysis.profiles.forEach(profile => {
        const visibleMemberCount = profile.memberSampleIds
          .filter(sampleId => visibleSampleIds.has(sampleId)).length;
        if (visibleMemberCount === 0) return;
        const entry = counts.get(this.profileQualityBand(profile).value)!;
        entry.sampleCount += visibleMemberCount;
        entry.profileCount += 1;
      });
      this.legendItems = ALLELIC_TREE_QUALITY_BANDS.map(band => ({
        value: band.value,
        color: band.color,
        sampleCount: counts.get(band.value)!.sampleCount,
        profileCount: counts.get(band.value)!.profileCount,
      }));
      return;
    }

    const allValues = Array.from(new Set(
      this.analysis.samples.map(sample => this.metadataValue(sample)),
    )).sort((left, right) => {
      if (left === ALLELIC_TREE_MISSING_VALUE) return 1;
      if (right === ALLELIC_TREE_MISSING_VALUE) return -1;
      return left.localeCompare(right);
    });
    allValues.forEach((value, index) => {
      this.metadataColorByValue.set(
        value,
        value === ALLELIC_TREE_MISSING_VALUE
          ? '#94a3b8'
          : ALLELIC_TREE_METADATA_PALETTE[index % ALLELIC_TREE_METADATA_PALETTE.length],
      );
    });

    const counts = new Map<string, { sampleCount: number; profileIds: Set<string> }>();
    this.analysis.samples.forEach(sample => {
      if (!visibleSampleIds.has(sample.sampleId)) return;
      const value = this.metadataValue(sample);
      const entry = counts.get(value) ?? { sampleCount: 0, profileIds: new Set<string>() };
      entry.sampleCount += 1;
      const profileId = this.analysis!.sampleToProfileId[sample.sampleId];
      if (profileId) entry.profileIds.add(profileId);
      counts.set(value, entry);
    });
    this.legendItems = allValues
      .filter(value => counts.has(value))
      .map(value => ({
        value,
        color: this.metadataColorByValue.get(value)!,
        sampleCount: counts.get(value)!.sampleCount,
        profileCount: counts.get(value)!.profileIds.size,
      }));
  }

  private get profileById(): Map<string, CollapsedAllelicProfileV1> {
    return new Map((this.analysis?.profiles ?? []).map(profile => [profile.profileId, profile]));
  }

  private selectedProfileIds(): Set<string> {
    return this.sessionService.getSelectedProfileIds();
  }

  private focusedProfileIds(): Set<string> | null {
    if (!this.analysis || !this.focusKind) return null;
    if (this.focusKind === 'selection') {
      return findMinimalConnectingSubtree(
        this.analysis.profiles.map(profile => profile.profileId),
        this.analysis.edges,
        this.selectedProfileIds(),
      );
    }
    if (!this.focusedProfileId) return null;
    const layout = this.activeLayout;
    const focusPosition = layout.positions[this.focusedProfileId];
    if (!focusPosition) return null;
    const rootId = layout.displayRoots[focusPosition.component];
    const adjacency = new Map<string, string[]>();
    this.analysis.profiles.forEach(profile => adjacency.set(profile.profileId, []));
    this.analysis.edges.forEach(edge => {
      adjacency.get(edge.sourceProfileId)?.push(edge.targetProfileId);
      adjacency.get(edge.targetProfileId)?.push(edge.sourceProfileId);
    });
    adjacency.forEach(neighbors => neighbors.sort());
    const parent = new Map<string, string | null>([[rootId, null]]);
    const queue = [rootId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      (adjacency.get(current) ?? []).forEach(neighbor => {
        if (parent.has(neighbor)) return;
        parent.set(neighbor, current);
        queue.push(neighbor);
      });
    }
    const descendants = new Set<string>();
    const stack = [this.focusedProfileId];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (descendants.has(current)) continue;
      descendants.add(current);
      (adjacency.get(current) ?? []).forEach(neighbor => {
        if (parent.get(neighbor) === current) stack.push(neighbor);
      });
    }
    return descendants;
  }

  private canonicallyVisibleSampleIds(): Set<string> {
    const analysisSampleIds = new Set(this.analysis?.sampleIds ?? []);
    return new Set(
      (this.commonService.session?.data?.nodes ?? [])
        .filter(node => node?._id !== undefined && node?.visible !== false && analysisSampleIds.has(String(node._id)))
        .map(node => String(node._id)),
    );
  }

  private canonicallyVisibleProfileIds(): Set<string> {
    const visibleSampleIds = this.canonicallyVisibleSampleIds();
    return new Set(
      (this.analysis?.profiles ?? [])
        .filter(profile => profile.memberSampleIds.some(sampleId => visibleSampleIds.has(sampleId)))
        .map(profile => profile.profileId),
    );
  }

  private buildGraphData(): SigmaPocGraphData | null {
    if (!this.analysis) return null;
    const selected = this.selectedProfileIds();
    const visibleSampleIds = this.canonicallyVisibleSampleIds();
    const sampleById = new Map(this.analysis.samples.map(sample => [sample.sampleId, sample]));
    const canonicalProfileIds = new Set(
      this.analysis.profiles
        .filter(profile => profile.memberSampleIds.some(sampleId => visibleSampleIds.has(sampleId)))
        .map(profile => profile.profileId),
    );
    const focusedProfileIds = this.focusedProfileIds();
    const layout = this.activeLayout;
    const displayRootIds = new Set(layout.displayRoots);
    const nodes = this.analysis.profiles
      .filter(profile => canonicalProfileIds.has(profile.profileId))
      .filter(profile => !focusedProfileIds || this.focusMode === 'dim' || focusedProfileIds.has(profile.profileId))
      .map(profile => {
        const position = layout.positions[profile.profileId] ?? { x: 0, y: 0 };
        const componentIndex = 'component' in position ? position.component : 0;
        const componentRootPosition = layout.positions[layout.displayRoots[componentIndex]];
        const radialLabelPosition = componentRootPosition && position.x < componentRootPosition.x
          ? 'left' as const
          : 'right' as const;
        const visibleMembers = profile.memberSampleIds
          .filter(sampleId => visibleSampleIds.has(sampleId))
          .map(sampleId => sampleById.get(sampleId))
          .filter((sample): sample is AllelicSampleProfileV1 => Boolean(sample));
        const memberCount = visibleMembers.length;
        const dimmed = Boolean(focusedProfileIds && this.focusMode === 'dim' && !focusedProfileIds.has(profile.profileId));
        const categoryCounts = new Map<string, number>();
        if (this.metadataColorField !== 'None') {
          visibleMembers.forEach(sample => {
            const value = this.metadataValue(sample);
            categoryCounts.set(value, (categoryCounts.get(value) ?? 0) + 1);
          });
        }
        const slices: PieChartSlice[] = Array.from(categoryCounts.entries())
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([label, count]) => ({
            label,
            count,
            color: this.metadataColorByValue.get(label) ?? '#94a3b8',
          }));
        const dominantSlice = [...slices].sort((left, right) =>
          right.count - left.count || left.label.localeCompare(right.label))[0];
        const features = applyNetworkNodeCompositionSegments(
          EMPTY_NETWORK_NODE_VISUAL_FEATURES,
          this.metadataColorField,
          slices.map(slice => ({
            value: slice.label,
            color: slice.color,
            weight: slice.count,
          })),
        );
        const piePatternId = `allelic-${profile.profileId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
        return {
          id: profile.profileId,
          x: position.x,
          y: position.y,
          // A node represents an allele profile, so keep its stable profile ID
          // as the primary label. Member counts are already encoded by node
          // size and remain available in the inspector.
          label: this.showNodeLabels ? profile.profileId : '',
          labelSize: 12,
          labelPosition: this.layoutKind === 'rectangular' ? 'above' as const : radialLabelPosition,
          shape: 'circle' as const,
          color: dominantSlice?.color ?? this.profileQualityBand(profile).color,
          imageDataUri: this.showPieCharts && slices.length > 1
            ? buildPieChartSvgDataUri(piePatternId, 64, slices)
            : null,
          borderColor: displayRootIds.has(profile.profileId) ? '#0f172a' : '#ffffff',
          borderWidth: displayRootIds.has(profile.profileId) ? 3 : 1.5,
          opacity: dimmed ? 0.18 : 1,
          size: (7 + Math.min(11, Math.log2(memberCount + 1) * 3)) * this.nodeSizeScale,
          selected: selected.has(profile.profileId),
          features,
          raw: profile,
        };
      });
    const nodeIds = new Set(nodes.map(node => node.id));
    const links = this.analysis.edges
      .filter(edge => nodeIds.has(edge.sourceProfileId) && nodeIds.has(edge.targetProfileId))
      .map(edge => ({
        id: edge.edgeId,
        source: edge.sourceProfileId,
        target: edge.targetProfileId,
        color: '#94a3b8',
        opacity: focusedProfileIds && this.focusMode === 'dim'
          && (!focusedProfileIds.has(edge.sourceProfileId) || !focusedProfileIds.has(edge.targetProfileId)) ? 0.1 : 0.78,
        size: 1.5,
        distance: edge.weight,
        label: this.showBranchLabels ? String(Number(edge.weight.toFixed(4))) : '',
        labelSize: 11,
        routing: this.layoutKind === 'rectangular' ? 'orthogonal' as const : 'straight' as const,
        raw: edge,
      }));
    return {
      nodes,
      links,
      showGroupHulls: false,
      showGroupLabels: false,
      nodeLabelDensity: this.layoutKind === 'radial' ? 0.8 : 1,
      nodeLabelGridCellSize: this.layoutKind === 'radial' ? 96 : 72,
      nodeLabelRenderedSizeThreshold: 0,
      hideNodeLabelsOnMove: false,
      // Radial branches deliberately share angular space. Keep labels enabled
      // by default, but let Sigma suppress collisions until the user zooms,
      // hovers, or selects a node. Rectangular rows have enough separation to
      // continue showing every enabled label.
      alwaysShowNodeLabels: this.showNodeLabels && this.layoutKind === 'rectangular',
      edgeLabelSize: 11,
    };
  }

  private render(preserveCamera = false, restoreSavedCamera = false): void {
    if (this.destroyed || !this.viewActive || !this.sigmaHost?.nativeElement) return;
    const host = this.sigmaHost.nativeElement;
    if (host.clientWidth < 2 || host.clientHeight < 2) {
      window.requestAnimationFrame(() => {
        if (!this.destroyed && this.viewActive && host.clientWidth >= 2 && host.clientHeight >= 2) {
          this.render(preserveCamera, restoreSavedCamera);
        }
      });
      return;
    }
    this.analysis = this.sessionService.getAnalysis();
    this.refreshDisplayLayouts();
    this.refreshAvailableMetadataFields();
    const persistedMetadataField = this.sessionService.getViewState()?.style?.metadataField;
    if (this.metadataColorField === 'None' && persistedMetadataField !== 'None') {
      this.metadataColorField = this.resolveDefaultMetadataField();
    }
    if (this.metadataColorField !== 'None' && !this.availableMetadataFields.includes(this.metadataColorField)) {
      this.metadataColorField = this.resolveDefaultMetadataField();
    }
    this.refreshLegendItems();
    const graphData = this.buildGraphData();
    if (!graphData) {
      this.renderer?.destroy();
      this.renderer = null;
      this.cdr.markForCheck();
      return;
    }
    if (!this.renderer) {
      try {
        this.renderer = new SigmaNetworkRendererAdapter(
          host,
          this.commonService.session?.style?.widgets?.['selected-color'] || '#ff8300',
          {
          onNodeSelectionChange: (selectedIds, changedNodeIds) => {
            if (this.syncingExternalSelection) return;
            this.sessionService.setSelectedProfileIds(selectedIds);
            const newlySelectedProfileId = Array.from(changedNodeIds)
              .find(profileId => selectedIds.has(profileId));
            this.updateSelectedProfile(newlySelectedProfileId);
            this.rendererLiveStatus = `${selectedIds.size.toLocaleString()} profile${selectedIds.size === 1 ? '' : 's'} selected.`;
            this.cdr.markForCheck();
          },
          onNodeHover: node => {
            this.hoveredProfile = node?.raw ?? null;
            this.cdr.markForCheck();
          },
          onSummaryChange: summary => {
            this.rendererLiveStatus = `${summary.residentNodeCount.toLocaleString()} profiles and ${summary.residentLinkCount.toLocaleString()} branches rendered.`;
            this.cdr.markForCheck();
          },
          onViewStateChange: state => {
            if (!this.focusKind) {
              this.persistViewState({
                centerX: state.centerX,
                centerY: state.centerY,
                graphUnitsPerPixel: state.graphUnitsPerPixel,
              });
            }
          },
          onWebglContextLost: () => {
            if (this.renderer?.recoverWebglContext()) return;
            this.rendererLiveStatus = 'The WebGL tree view could not be restored.';
            this.cdr.markForCheck();
          },
          },
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/container has no (width|height)/i.test(message)) {
          window.requestAnimationFrame(() => this.render(preserveCamera, restoreSavedCamera));
          return;
        }
        throw error;
      }
      this.renderer.setEdgeDetailMode('all');
      this.renderer.setNodeDraggingEnabled(false);
    }
    this.renderer.render(graphData, preserveCamera);
    this.renderer.setEdgeDetailMode('all');
    this.renderer.setNodeDraggingEnabled(false);
    if (restoreSavedCamera && !this.focusKind) {
      const camera = this.sessionService.getViewState()?.cameraByLayout?.[this.layoutKind];
      if (camera) this.renderer.setViewState({ ...camera, edgeDetailMode: 'all' });
    }
    if (!this.focusKind) {
      const camera = this.renderer.getViewState();
      if (camera) {
        this.persistViewState({
          centerX: camera.centerX,
          centerY: camera.centerY,
          graphUnitsPerPixel: camera.graphUnitsPerPixel,
        });
      }
    }
    this.updateSelectedProfile();
    this.cdr.markForCheck();
  }

  private updateSelectedProfile(preferredProfileId?: string): void {
    const previousProfileId = this.selectedProfile?.profileId ?? null;
    const selectedIds = Array.from(this.selectedProfileIds()).sort();
    const inspectedProfileId = preferredProfileId && selectedIds.includes(preferredProfileId)
      ? preferredProfileId
      : previousProfileId && selectedIds.includes(previousProfileId)
        ? previousProfileId
        : selectedIds[0] ?? null;
    this.selectedProfile = inspectedProfileId
      ? this.profileById.get(inspectedProfileId) ?? null
      : null;
    if ((this.selectedProfile?.profileId ?? null) !== previousProfileId) this.memberSearchText = '';
  }

  private syncRendererSelection(): void {
    this.syncingExternalSelection = true;
    try {
      this.renderer?.selectNodes(this.selectedProfileIds());
    } finally {
      this.syncingExternalSelection = false;
    }
    this.updateSelectedProfile();
  }

  onRendererPointerInteraction(): void {
    this.keyboardFocusedProfileId = null;
    this.renderer?.setKeyboardFocusedNode(null);
  }

  onRendererKeyboardFocus(): void {
    const profileIds = (this.renderer?.getNodeIds() ?? []).map(String).sort((left, right) => left.localeCompare(right));
    if (!profileIds.length) return;
    this.focusKeyboardProfile(
      this.keyboardFocusedProfileId && profileIds.includes(this.keyboardFocusedProfileId)
        ? this.keyboardFocusedProfileId
        : profileIds[0],
      profileIds,
    );
  }

  onRendererKeydown(event: KeyboardEvent): void {
    const profileIds = (this.renderer?.getNodeIds() ?? []).map(String).sort((left, right) => left.localeCompare(right));
    if (!profileIds.length) return;
    const currentIndex = this.keyboardFocusedProfileId ? profileIds.indexOf(this.keyboardFocusedProfileId) : -1;
    let targetIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      targetIndex = (Math.max(0, currentIndex) + 1) % profileIds.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      targetIndex = (currentIndex <= 0 ? profileIds.length : currentIndex) - 1;
    } else if (event.key === 'Home') {
      targetIndex = 0;
    } else if (event.key === 'End') {
      targetIndex = profileIds.length - 1;
    }
    if (targetIndex !== null) {
      event.preventDefault();
      this.focusKeyboardProfile(profileIds[targetIndex], profileIds);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const profileId = this.keyboardFocusedProfileId ?? profileIds[0];
      const selected = new Set(this.renderer?.getSelectedNodeIds() ?? []);
      const shouldSelect = !selected.has(profileId);
      if (shouldSelect) selected.add(profileId);
      else selected.delete(profileId);
      this.renderer?.selectNodes(selected);
      this.sessionService.setSelectedProfileIds(selected);
      this.updateSelectedProfile();
      this.rendererLiveStatus = `${profileId} ${shouldSelect ? 'selected' : 'deselected'}.`;
      this.cdr.markForCheck();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.renderer?.clearSelection();
      this.sessionService.setSelectedProfileIds([]);
      this.updateSelectedProfile();
      this.rendererLiveStatus = 'Allelic tree selection cleared.';
      this.cdr.markForCheck();
    }
  }

  private focusKeyboardProfile(profileId: string, profileIds: string[]): void {
    this.keyboardFocusedProfileId = profileId;
    this.renderer?.setKeyboardFocusedNode(profileId);
    const profile = this.profileById.get(profileId);
    const position = profileIds.indexOf(profileId) + 1;
    this.rendererLiveStatus = `Profile ${position} of ${profileIds.length}: ${profileId}; ${profile?.memberSampleIds.length ?? 0} member samples.`;
    this.cdr.markForCheck();
  }

  onLayoutChange(value: AllelicTreeLayoutKind): void {
    this.layoutKind = this.normalizeLayoutKind(value);
    this.commonService.session.style.widgets['allelic-tree-layout'] = this.layoutKind;
    this.focusedProfileId = null;
    this.focusKind = null;
    this.persistViewState();
    this.render(false, true);
  }

  search(): void {
    const query = this.searchText.trim().toLocaleLowerCase();
    if (!this.analysis || !query) {
      this.searchMessage = '';
      return;
    }
    const profile = this.analysis.profiles.find(candidate =>
      candidate.profileId.toLocaleLowerCase() === query
      || candidate.memberSampleIds.some(sampleId => sampleId.toLocaleLowerCase().includes(query)),
    );
    if (!profile) {
      this.searchMessage = 'No matching sample or profile.';
      this.cdr.markForCheck();
      return;
    }
    this.sessionService.setSelectedProfileIds([profile.profileId]);
    this.selectedProfile = profile;
    this.searchMessage = `${profile.memberSampleIds.length.toLocaleString()} sample${profile.memberSampleIds.length === 1 ? '' : 's'} in ${profile.profileId}`;
    this.renderer?.selectNodes([profile.profileId]);
    this.cdr.markForCheck();
  }

  focusSelectedBranch(): void {
    if (!this.selectedProfile) return;
    this.focusedProfileId = this.selectedProfile.profileId;
    this.focusKind = 'branch';
    this.persistViewState();
    this.render(false);
  }

  focusSelectedSamples(): void {
    if (this.selectedProfileIds().size < 2) return;
    this.focusedProfileId = null;
    this.focusKind = 'selection';
    this.persistViewState();
    this.render(false);
  }

  restoreFullTree(): void {
    this.focusedProfileId = null;
    this.focusKind = null;
    this.persistViewState();
    this.render(false, true);
  }

  setFocusMode(mode: 'dim' | 'hide'): void {
    this.focusMode = mode;
    this.persistViewState();
    this.render(true);
  }

  private persistViewState(camera?: { centerX: number; centerY: number; graphUnitsPerPixel: number }): void {
    const existing = this.sessionService.getViewState();
    const next: AllelicTreeViewStateV1 = {
      version: 1,
      layout: this.layoutKind,
      displayRootProfileIds: [...this.displayRootProfileIds],
      focusKind: this.focusKind,
      focusedProfileId: this.focusedProfileId,
      focusMode: this.focusMode,
      cameraByLayout: { ...(existing?.cameraByLayout ?? {}) },
      style: {
        metadataField: this.metadataColorField,
        showPieCharts: this.showPieCharts,
        showLegend: this.showLegend,
        showNodeLabels: this.showNodeLabels,
        showBranchLabels: this.showBranchLabels,
        nodeSizeScale: this.nodeSizeScale,
      },
    };
    if (camera) next.cameraByLayout[this.layoutKind] = camera;
    this.sessionService.setViewState(next);
  }

  openMembersInTable(): void {
    if (!this.selectedProfile) return;
    this.sessionService.setSelectedProfileIds([this.selectedProfile.profileId]);
    this.commonService.launchView('Table');
  }

  isMemberSelected(sampleId: string): boolean {
    return this.sessionService.getSelectedSampleIds().has(sampleId);
  }

  toggleMemberSelection(sampleId: string, selected: boolean): void {
    const selectedSampleIds = this.sessionService.getSelectedSampleIds();
    if (selected) selectedSampleIds.add(sampleId);
    else selectedSampleIds.delete(sampleId);
    this.sessionService.setSelectedSampleIds(selectedSampleIds);
    this.syncRendererSelection();
    this.cdr.markForCheck();
  }

  selectAllInspectorMembers(): void {
    const profile = this.inspectorProfile;
    if (!profile) return;
    const selectedSampleIds = this.sessionService.getSelectedSampleIds();
    profile.memberSampleIds.forEach(sampleId => selectedSampleIds.add(sampleId));
    this.sessionService.setSelectedSampleIds(selectedSampleIds);
  }

  clearInspectorMembers(): void {
    const profile = this.inspectorProfile;
    if (!profile) return;
    const selectedSampleIds = this.sessionService.getSelectedSampleIds();
    profile.memberSampleIds.forEach(sampleId => selectedSampleIds.delete(sampleId));
    this.sessionService.setSelectedSampleIds(selectedSampleIds);
  }

  inspectSelectedProfile(profileId: string): void {
    if (!this.selectedProfileIds().has(profileId)) return;
    const profile = this.profileById.get(profileId);
    if (!profile) return;
    this.selectedProfile = profile;
    this.hoveredProfile = null;
    this.memberSearchText = '';
    this.cdr.markForCheck();
  }

  selectAllSelectedProfileMembers(): void {
    const selectedSampleIds = this.sessionService.getSelectedSampleIds();
    this.selectedProfiles.forEach(profile => {
      profile.memberSampleIds.forEach(sampleId => selectedSampleIds.add(sampleId));
    });
    this.sessionService.setSelectedSampleIds(selectedSampleIds);
    this.cdr.markForCheck();
  }

  openFiles(): void {
    this.commonService.launchView('Files');
  }

  openCenter(): void {
    this.renderer?.fit();
  }

  openSettings(): void {
    const filter = this.commonService.ensureNetworkSubsetFilterState().node;
    this.quickFilterField = filter?.enabled && filter.field ? String(filter.field) : 'None';
    this.quickFilterOperator = filter?.operator ? String(filter.operator) : 'equals';
    this.quickFilterValue = filter?.enabled ? String(filter.value ?? '') : '';
    this.filterPanelOpen = !this.filterPanelOpen;
    if (this.filterPanelOpen) this.stylePanelOpen = false;
    this.cdr.markForCheck();
  }

  get quickFilterFields(): string[] {
    return this.availableMetadataFields;
  }

  toggleStylePanel(): void {
    this.stylePanelOpen = !this.stylePanelOpen;
    if (this.stylePanelOpen) this.filterPanelOpen = false;
    this.cdr.markForCheck();
    window.requestAnimationFrame(() => {
      this.resizeRendererIfReady();
      if (!this.renderer) this.render(true);
    });
  }

  closeStylePanel(): void {
    this.stylePanelOpen = false;
    this.cdr.markForCheck();
    window.requestAnimationFrame(() => {
      this.resizeRendererIfReady();
      if (!this.renderer) this.render(true);
    });
  }

  setSelectedAsDisplayRoot(): void {
    if (!this.analysis || !this.selectedProfile || this.selectedIsDisplayRoot) return;
    const position = this.activeLayout.positions[this.selectedProfile.profileId];
    if (!position) return;
    const nextRoots = [...this.activeLayout.displayRoots];
    nextRoots[position.component] = this.selectedProfile.profileId;
    this.displayRootProfileIds = nextRoots;
    this.focusedProfileId = null;
    this.focusKind = null;
    this.refreshDisplayLayouts();
    this.persistViewState();
    this.render(false);
  }

  resetDisplayRoots(): void {
    if (!this.analysis || !this.hasCustomDisplayRoot) return;
    this.displayRootProfileIds = [...this.analysis.layouts.rectangular.displayRoots];
    this.focusedProfileId = null;
    this.focusKind = null;
    this.refreshDisplayLayouts();
    this.persistViewState();
    this.render(false);
  }

  onMetadataColorFieldChange(value: string): void {
    this.metadataColorField = value === 'None' || this.availableMetadataFields.includes(value)
      ? value
      : 'None';
    this.persistViewState();
    this.render(true);
  }

  onTreeStyleChange(): void {
    this.nodeSizeScale = Math.max(0.6, Math.min(2, Number(this.nodeSizeScale) || 1));
    this.persistViewState();
    this.render(true);
  }

  isLegendItemSelected(item: AllelicTreeLegendItem): boolean {
    if (!this.analysis) return false;
    const matchingSampleIds = this.matchingSampleIdsForLegendItem(item);
    const selectedSampleIds = this.sessionService.getSelectedSampleIds();
    return matchingSampleIds.length > 0 && matchingSampleIds.every(sampleId => selectedSampleIds.has(sampleId));
  }

  selectLegendValue(item: AllelicTreeLegendItem, event: MouseEvent): void {
    if (!this.analysis) return;
    const matchingSampleIds = this.matchingSampleIdsForLegendItem(item);
    const additive = event.ctrlKey || event.metaKey || event.shiftKey;
    const selectedSampleIds = additive
      ? this.sessionService.getSelectedSampleIds()
      : new Set<string>();
    const allSelected = matchingSampleIds.length > 0
      && matchingSampleIds.every(sampleId => selectedSampleIds.has(sampleId));
    matchingSampleIds.forEach(sampleId => {
      if (additive && allSelected) selectedSampleIds.delete(sampleId);
      else selectedSampleIds.add(sampleId);
    });
    this.sessionService.setSelectedSampleIds(selectedSampleIds);
    this.syncRendererSelection();
    this.rendererLiveStatus = `${item.value}: ${item.sampleCount.toLocaleString()} matching sample${item.sampleCount === 1 ? '' : 's'} ${additive && allSelected ? 'removed from' : 'added to'} selection.`;
    this.cdr.markForCheck();
  }

  private matchingSampleIdsForLegendItem(item: AllelicTreeLegendItem): string[] {
    if (!this.analysis) return [];
    const visibleSampleIds = this.canonicallyVisibleSampleIds();
    if (this.metadataColorField === 'None') {
      const matchingProfileIds = new Set(this.analysis.profiles
        .filter(profile => this.profileQualityBand(profile).value === item.value)
        .map(profile => profile.profileId));
      return this.analysis.samples
        .filter(sample => visibleSampleIds.has(sample.sampleId)
          && matchingProfileIds.has(this.analysis!.sampleToProfileId[sample.sampleId]))
        .map(sample => sample.sampleId);
    }
    return this.analysis.samples
      .filter(sample => visibleSampleIds.has(sample.sampleId) && this.metadataValue(sample) === item.value)
      .map(sample => sample.sampleId);
  }

  get quickFilterValueOptions(): string[] {
    if (!this.analysis || this.quickFilterField === 'None') return [];
    return Array.from(new Set(
      this.analysis.samples
        .map(sample => String(sample.metadata[this.quickFilterField] ?? '').trim())
        .filter(Boolean),
    )).sort((left, right) => left.localeCompare(right));
  }

  applyQuickFilter(): void {
    const field = this.quickFilterField;
    const value = this.quickFilterValue.trim();
    if (field === 'None' || !value) return;
    const current = this.commonService.ensureNetworkSubsetFilterState();
    this.commonService.setNetworkSubsetFilterState({
      node: { enabled: true, field, operator: this.quickFilterOperator, value },
      link: current.link,
    }, false);
    this.commonService.setNodeVisibility(false);
    this.filterPanelOpen = false;
    this.render(false);
  }

  closeQuickFilter(): void {
    this.filterPanelOpen = false;
    this.cdr.markForCheck();
  }

  async openExport(): Promise<void> {
    await this.exportPng();
  }

  async exportPng(): Promise<void> {
    if (!this.renderer || !this.sigmaHost?.nativeElement || !this.analysis || this.exportBusy) return;
    this.exportBusy = true;
    this.cdr.markForCheck();
    try {
      this.renderer.refreshForExport();
      const summary = this.renderer.getSummary();
      const composite = await captureNetworkRendererComposite(this.sigmaHost.nativeElement, {
        renderer: 'sigma-allelic-tree',
        residentNodeCount: summary.residentNodeCount,
        residentEdgeCount: summary.residentLinkCount,
        drawnNodeCount: summary.residentNodeCount,
        drawnEdgeCount: summary.drawnLinkCount,
        collapsedGroupIds: this.analysis.profiles
          .filter(profile => profile.memberSampleIds.length > 1)
          .map(profile => profile.profileId),
        mixedValueDonutNodeCount: 0,
      }, '#ffffff');
      const response = await fetch(composite.pngDataUrl);
      saveAs(await response.blob(), 'microbetrace-allelic-tree.png');
    } finally {
      this.exportBusy = false;
      this.cdr.markForCheck();
    }
  }

  async exportSvg(): Promise<void> {
    if (!this.renderer || !this.sigmaHost?.nativeElement || !this.analysis || this.exportBusy) return;
    this.exportBusy = true;
    this.cdr.markForCheck();
    try {
      this.renderer.refreshForExport();
      const summary = this.renderer.getSummary();
      const composite = await captureNetworkRendererComposite(this.sigmaHost.nativeElement, {
        renderer: 'sigma-allelic-tree',
        residentNodeCount: summary.residentNodeCount,
        residentEdgeCount: summary.residentLinkCount,
        drawnNodeCount: summary.residentNodeCount,
        drawnEdgeCount: summary.drawnLinkCount,
        collapsedGroupIds: this.analysis.profiles
          .filter(profile => profile.memberSampleIds.length > 1)
          .map(profile => profile.profileId),
        mixedValueDonutNodeCount: 0,
      }, '#ffffff');
      saveAs(
        new Blob([composite.svg], { type: 'image/svg+xml;charset=utf-8' }),
        'microbetrace-allelic-tree.svg',
      );
    } finally {
      this.exportBusy = false;
      this.cdr.markForCheck();
    }
  }

  exportEdges(): void {
    if (!this.analysis) return;
    const csv = Papa.unparse(sanitizeExportRows(this.analysis.edges.map(edge => ({
      source_profile: edge.sourceProfileId,
      target_profile: edge.targetProfileId,
      weight: edge.weight,
      mismatches: edge.mismatches,
      comparable_loci: edge.comparableLoci,
      comparable_fraction: edge.comparableFraction,
    }))));
    saveAs(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'microbetrace-allelic-tree-edges.csv');
  }

  exportMembership(): void {
    if (!this.analysis) return;
    const rows = this.analysis.profiles.flatMap(profile => profile.memberSampleIds.map(sampleId => ({
      profile_id: profile.profileId,
      sample_id: sampleId,
      profile_member_count: profile.memberSampleIds.length,
      called_loci: profile.calledLoci,
      missing_loci: profile.missingLoci,
    })));
    const csv = Papa.unparse(sanitizeExportRows(rows));
    saveAs(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'microbetrace-allelic-tree-membership.csv');
  }

  exportQc(): void {
    if (!this.analysis) return;
    const qc = this.analysis.qc;
    const rows = this.analysis.samples.map(sample => ({
      record_type: 'sample',
      sample_id: sample.sampleId,
      profile_id: this.analysis!.sampleToProfileId[sample.sampleId],
      called_loci: sample.calledLoci,
      missing_loci: sample.missingLoci,
      missing_fraction: this.analysis!.locusIds.length > 0
        ? sample.missingLoci / this.analysis!.locusIds.length
        : 0,
      warning: '',
    }));
    qc.warnings.forEach(warning => rows.push({
      record_type: 'analysis_warning',
      sample_id: '',
      profile_id: '',
      called_loci: 0,
      missing_loci: 0,
      missing_fraction: 0,
      warning,
    }));
    const csv = Papa.unparse(sanitizeExportRows(rows));
    saveAs(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'microbetrace-allelic-tree-qc.csv');
  }

  exportAnalysis(): void {
    if (!this.analysis) return;
    saveAs(
      new Blob([JSON.stringify(this.analysis, null, 2)], { type: 'application/json;charset=utf-8' }),
      'microbetrace-allelic-tree-analysis.json',
    );
  }

  get inspectorProfile(): CollapsedAllelicProfileV1 | null {
    return this.selectedProfile ?? this.hoveredProfile;
  }

  get visibleInspectorMembers(): string[] {
    const query = this.memberSearchText.trim().toLocaleLowerCase();
    const members = this.inspectorProfile?.memberSampleIds ?? [];
    return query ? members.filter(sampleId => sampleId.toLocaleLowerCase().includes(query)) : members;
  }

  get inspectorMetadataSummaries(): AllelicMetadataFieldSummary[] {
    if (!this.analysis || !this.inspectorProfile) return [];
    return summarizeAllelicMetadata(this.analysis.samples, this.inspectorProfile.memberSampleIds);
  }

  formatMetadataField(field: string): string {
    return String(field)
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, character => character.toLocaleUpperCase());
  }

  get selectedProfileCount(): number {
    return this.selectedProfileIds().size;
  }

  get selectedProfiles(): CollapsedAllelicProfileV1[] {
    const selectedIds = this.selectedProfileIds();
    return (this.analysis?.profiles ?? [])
      .filter(profile => selectedIds.has(profile.profileId))
      .sort((left, right) => left.profileId.localeCompare(right.profileId));
  }

  get isFocusActive(): boolean {
    return this.focusKind !== null;
  }

  get activeFilterChips(): Array<{ key: 'subset' | 'timeline'; label: string }> {
    const chips: Array<{ key: 'subset' | 'timeline'; label: string }> = [];
    if (this.commonService.isNetworkSubsetFilterActive()) {
      chips.push({ key: 'subset', label: this.commonService.getNetworkSubsetFilterLabel() });
    }
    const dateField = String(this.commonService.session?.style?.widgets?.['timeline-date-field'] ?? 'None');
    const timeStart = this.commonService.session?.state?.timeStart;
    const timeEnd = this.commonService.session?.state?.timeEnd;
    if (dateField !== 'None' && (timeStart || timeEnd)) {
      const formatDate = (value: unknown): string => {
        if (!value) return 'open';
        const date = new Date(value as any);
        return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString();
      };
      chips.push({ key: 'timeline', label: `${dateField}: ${formatDate(timeStart)} – ${formatDate(timeEnd)}` });
    }
    return chips;
  }

  clearFilterChip(key: 'subset' | 'timeline'): void {
    if (key === 'subset') this.commonService.clearNetworkSubsetFilter(false);
    else {
      this.commonService.session.state.timeStart = null;
      this.commonService.session.state.timeEnd = null;
    }
    this.commonService.setNodeVisibility(false);
    this.render(false, true);
  }

  clearTreeFilters(): void {
    this.commonService.clearNetworkSubsetFilter(false);
    this.commonService.session.state.timeStart = null;
    this.commonService.session.state.timeEnd = null;
    this.commonService.setNodeVisibility(false);
    this.filterPanelOpen = false;
    this.render(false, true);
  }

  get visibleProfileCount(): number {
    const canonical = this.canonicallyVisibleProfileIds();
    const focused = this.focusedProfileIds();
    if (!focused || this.focusMode === 'dim') return canonical.size;
    return Array.from(canonical).filter(profileId => focused.has(profileId)).length;
  }

  get visibleEdgeCount(): number {
    const canonical = this.canonicallyVisibleProfileIds();
    const focused = this.focusedProfileIds();
    return this.analysis?.edges.filter(edge => {
      const canonicallyVisible = canonical.has(edge.sourceProfileId) && canonical.has(edge.targetProfileId);
      if (!canonicallyVisible || !focused || this.focusMode === 'dim') return canonicallyVisible;
      return focused.has(edge.sourceProfileId) && focused.has(edge.targetProfileId);
    }).length ?? 0;
  }


  get filteredOutSampleCount(): number {
    return Math.max(0, (this.analysis?.sampleIds.length ?? 0) - this.canonicallyVisibleSampleIds().size);
  }

  get selectedSampleCount(): number {
    return this.sessionService.getSelectedSampleIds().size;
  }

  get displayRootSummary(): string {
    if (!this.analysis) return 'None';
    const roots = this.activeLayout.displayRoots.map(profileId => {
      const profile = this.profileById.get(profileId);
      return profile?.memberSampleIds[0] ?? profileId;
    });
    return roots.length <= 2 ? roots.join(', ') : `${roots[0]} + ${roots.length - 1} component roots`;
  }

  get selectedIsDisplayRoot(): boolean {
    return Boolean(this.selectedProfile && this.activeLayout.displayRoots.includes(this.selectedProfile.profileId));
  }

  get hasCustomDisplayRoot(): boolean {
    if (!this.analysis) return false;
    const defaults = this.analysis.layouts.rectangular.displayRoots;
    return defaults.length !== this.displayRootProfileIds.length
      || defaults.some((profileId, index) => profileId !== this.displayRootProfileIds[index]);
  }

  updateNodeColors(): void { this.render(true); }
  updateLinkColor(): void { this.render(true); }
  updateVisualization(): void { this.render(true); }
  applyStyleFileSettings(): void { this.render(true); }
  openRefreshScreen(): void { this.render(true); }
  onRecallSession(): void { this.onLoadNewData(); }
  onFilterDataChange(): void { this.render(true); }
  onLoadNewData(): void {
    this.analysis = this.sessionService.getAnalysis();
    this.focusedProfileId = null;
    this.focusKind = null;
    this.persistViewState();
    this.render(false);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.container.off('resize', this.handleResize);
    this.container.off('show', this.handleShow);
    this.container.off('hide', this.handleHide);
    $(document).off('.allelicTree');
    this.renderer?.destroy();
    this.renderer = null;
  }
}

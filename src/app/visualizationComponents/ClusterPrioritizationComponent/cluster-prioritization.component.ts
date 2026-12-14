import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  EventEmitter,
  Inject,
  OnDestroy,
  OnInit,
  Output,
} from '@angular/core';
import { BaseComponentDirective } from '@app/base-component.directive';
import {
  buildClusterPriorityExportSections,
  normalizeClusterPriorityProfile,
  serializeClusterPriorityCsv,
  validateClusterPriorityProfile,
} from '@app/contactTraceCommonServices/cluster-prioritization';
import {
  CLUSTER_PRIORITY_MEASURE_LABELS,
  ClusterPriorityMeasureKey,
  ClusterPriorityMeasureResult,
  ClusterPriorityProfile,
  ClusterPriorityRequest,
  ClusterPriorityResult,
  ClusterPrioritySessionState,
  ClusterPrioritySnapshot,
  ClusterPriorityWorkflowAnnotation,
  createDefaultClusterPrioritySessionState,
} from '@app/contactTraceCommonServices/cluster-prioritization.model';
import { CommonService } from '@app/contactTraceCommonServices/common.service';
import { CommonStoreService } from '@app/contactTraceCommonServices/common-store.services';
import { WorkerComputeService } from '@app/contactTraceCommonServices/worker-compute.service';
import { MicobeTraceNextPluginEvents } from '@app/helperClasses/interfaces';
import { ComponentContainer } from 'golden-layout';
import { saveAs } from 'file-saver';
import { Subject, takeUntil } from 'rxjs';

type WorkflowStatus = ClusterPriorityWorkflowAnnotation['status'];

@Component({
  selector: 'clusterPrioritizationComponent',
  templateUrl: './cluster-prioritization.component.html',
  styleUrls: ['./cluster-prioritization.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class ClusterPrioritizationComponent
  extends BaseComponentDirective
  implements OnInit, OnDestroy, MicobeTraceNextPluginEvents {
  @Output() DisplayGlobalSettingsDialogEvent = new EventEmitter();

  readonly measureLabels = CLUSTER_PRIORITY_MEASURE_LABELS;
  readonly measureKeys: ClusterPriorityMeasureKey[] = [
    'recentGrowth',
    'recency',
    'geographicSpread',
    'bridging',
    'investigationGap',
  ];
  readonly workflowStatuses: Array<{ value: WorkflowStatus; label: string }> = [
    { value: 'not_reviewed', label: 'Not reviewed' },
    { value: 'monitoring', label: 'Monitoring' },
    { value: 'review_planned', label: 'Review planned' },
    { value: 'response_underway', label: 'Response underway' },
    { value: 'closed', label: 'Closed' },
  ];

  viewActive = true;
  loading = false;
  errorMessage = '';
  liveStatus = '';
  snapshot: ClusterPrioritySnapshot | null = null;
  selectedResult: ClusterPriorityResult | null = null;
  availableNodeFields: string[] = [];
  activeProfile: ClusterPriorityProfile;
  draftProfile: ClusterPriorityProfile;
  draftCompleteValues = '';
  configErrors: string[] = [];
  showConfiguration = false;
  showExport = false;
  exportFilename = 'cluster_priorities';
  exportFileType: 'xlsx' | 'csv' = 'xlsx';

  private readonly destroy$ = new Subject<void>();
  private requestId = 0;
  private destroyed = false;

  constructor(
    @Inject(BaseComponentDirective.GoldenLayoutContainerInjectionToken)
    private container: ComponentContainer,
    elRef: ElementRef,
    private cdref: ChangeDetectorRef,
    private commonService: CommonService,
    private store: CommonStoreService,
    private workerComputeService: WorkerComputeService,
  ) {
    super(elRef.nativeElement);
    const state = this.ensureSessionState();
    this.activeProfile = state.profile;
    this.draftProfile = this.cloneProfile(state.profile);
    this.commonService.visuals.clusterPrioritization = this;
  }

  ngOnInit(): void {
    this.availableNodeFields = this.getAvailableNodeFields();
    this.applySuggestedMappingsIfNeeded();

    this.container.on('resize', () => this.cdref.detectChanges());
    this.container.on('hide', () => {
      this.viewActive = false;
      this.cdref.detectChanges();
    });
    this.container.on('show', () => {
      this.viewActive = true;
      void this.refreshPriorities();
    });

    this.store.clusterUpdate$.pipe(takeUntil(this.destroy$)).subscribe(() => {
      if (this.viewActive) void this.refreshPriorities();
    });
    this.store.networkUpdated$.pipe(takeUntil(this.destroy$)).subscribe(updated => {
      if (this.viewActive && updated) void this.refreshPriorities();
    });

    if (this.hasData) void this.refreshPriorities();
  }

  get hasData(): boolean {
    return (this.commonService.session?.data?.nodes?.length || 0) > 0;
  }

  get scoredCount(): number {
    return this.snapshot?.results.filter(result => result.scoreStatus === 'scored').length || 0;
  }

  get unrankedCount(): number {
    return this.snapshot?.results.filter(result => result.scoreStatus === 'insufficient_data').length || 0;
  }

  get scopeSummary(): string {
    if (!this.snapshot) return '';
    const threshold = this.snapshot.scope.threshold === null || this.snapshot.scope.threshold === ''
      ? 'no threshold'
      : `threshold ${this.snapshot.scope.threshold}`;
    return `${this.snapshot.results.length.toLocaleString()} eligible clusters · ${this.snapshot.scope.metricLabel || 'active metric'} · ${threshold}`;
  }

  get asOfDisplay(): string {
    if (!this.snapshot?.asOfDateIso) return 'Unavailable';
    return new Date(this.snapshot.asOfDateIso).toLocaleDateString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric',
    });
  }

  openSettings(): void {
    this.openConfiguration();
  }

  openConfiguration(): void {
    this.draftProfile = this.cloneProfile(this.activeProfile);
    this.draftCompleteValues = this.draftProfile.measures.investigationGap.completeValues.join(', ');
    this.configErrors = [];
    this.showConfiguration = true;
  }

  openExport(): void {
    this.showExport = true;
  }

  openCenter(): void {}

  openRefreshScreen(): void {
    void this.refreshPriorities();
  }

  onLoadNewData(): void {
    this.availableNodeFields = this.getAvailableNodeFields();
    this.applySuggestedMappingsIfNeeded();
    void this.refreshPriorities();
  }

  onFilterDataChange(): void {
    void this.refreshPriorities();
  }

  updateNodeColors(): void {}
  updateVisualization(): void {}
  updateLinkColor(): void {}
  applyStyleFileSettings(): void {}

  onRecallSession(): void {
    const state = this.ensureSessionState();
    this.activeProfile = state.profile;
    this.availableNodeFields = this.getAvailableNodeFields();
    void this.refreshPriorities();
  }

  async refreshPriorities(): Promise<void> {
    if (!this.hasData) {
      this.snapshot = null;
      this.selectedResult = null;
      this.loading = false;
      this.cdref.detectChanges();
      return;
    }

    const currentRequestId = ++this.requestId;
    this.loading = true;
    this.errorMessage = '';
    this.liveStatus = 'Recalculating cluster priorities.';
    this.cdref.detectChanges();

    try {
      const result = await this.workerComputeService.computeClusterPriorities(this.buildRequest());
      if (this.destroyed || currentRequestId !== this.requestId) return;
      this.snapshot = result;
      this.loading = false;
      this.errorMessage = result.warnings.length ? result.warnings.join(' ') : '';
      this.ensureAnnotations(result.results);
      if (this.selectedResult) {
        this.selectedResult = result.results.find(candidate =>
          candidate.membershipFingerprint === this.selectedResult?.membershipFingerprint) || null;
      }
      this.liveStatus = `Cluster priorities updated. ${this.scoredCount} scored and ${this.unrankedCount} unranked.`;
    } catch (error) {
      if (this.destroyed || currentRequestId !== this.requestId) return;
      this.loading = false;
      this.errorMessage = error instanceof Error ? error.message : 'Cluster priorities could not be calculated.';
      this.liveStatus = 'Cluster-priority calculation failed.';
    }
    this.cdref.detectChanges();
  }

  applyConfiguration(): void {
    this.draftProfile.measures.investigationGap.completeValues = this.parseList(this.draftCompleteValues);
    this.configErrors = validateClusterPriorityProfile(this.draftProfile);
    if (this.configErrors.length) return;

    const applied = this.cloneProfile(this.draftProfile);
    applied.configured = true;
    applied.profileVersion = this.activeProfile.profileVersion + 1;
    this.activeProfile = applied;
    this.ensureSessionState().profile = this.cloneProfile(applied);
    this.showConfiguration = false;
    void this.refreshPriorities();
  }

  selectResult(result: ClusterPriorityResult): void {
    this.selectedResult = result;
  }

  getMeasure(result: ClusterPriorityResult, key: ClusterPriorityMeasureKey): ClusterPriorityMeasureResult | undefined {
    return result.measures.find(measure => measure.key === key);
  }

  scoreDisplay(result: ClusterPriorityResult): string {
    return result.score === null ? 'Unranked' : result.score.toFixed(1);
  }

  percentDisplay(value: number | null | undefined): string {
    return value === null || value === undefined ? 'N/A' : `${(value * 100).toFixed(0)}%`;
  }

  contributionWidth(measure: ClusterPriorityMeasureResult): number {
    return Math.max(0, Math.min(100, measure.pointContribution || 0));
  }

  topDriverLabel(result: ClusterPriorityResult): string {
    if (!result.topDrivers.length) return 'No contributing measure';
    return result.topDrivers.map(key => this.measureLabels[key]).join(' + ');
  }

  annotationStatus(result: ClusterPriorityResult): WorkflowStatus {
    return this.ensureSessionState().annotations[result.membershipFingerprint]?.status || 'not_reviewed';
  }

  annotationNote(result: ClusterPriorityResult): string {
    return this.ensureSessionState().annotations[result.membershipFingerprint]?.note || '';
  }

  updateAnnotationStatus(result: ClusterPriorityResult, status: WorkflowStatus): void {
    const annotation = this.getOrCreateAnnotation(result);
    annotation.status = status;
    annotation.updatedAtIso = new Date().toISOString();
  }

  updateAnnotationNote(result: ClusterPriorityResult, note: string): void {
    const annotation = this.getOrCreateAnnotation(result);
    annotation.note = note;
    annotation.updatedAtIso = new Date().toISOString();
  }

  focusCluster(result: ClusterPriorityResult): void {
    const clusterId = result.displayClusterId.replace(/^Cluster\s+/, '');
    const visibleMembers = this.commonService.getVisibleNodesIgnoringTimeline();
    const selectedIds = new Set(
      visibleMembers
        .filter(node => String(node.cluster) === clusterId)
        .map(node => String(node._id ?? node.id ?? '')),
    );
    this.commonService.session.data.nodes.forEach(node => {
      node.selected = selectedIds.has(String(node._id ?? node.id ?? ''));
    });
    $(document).trigger('node-selected');
    window.dispatchEvent(new CustomEvent('node-selected'));
    this.liveStatus = `${result.displayClusterId} focused in linked views. No person-level priority label was added.`;
  }

  async exportPriorities(): Promise<void> {
    if (!this.snapshot) return;
    const filename = (this.exportFilename || 'cluster_priorities').replace(/\.(csv|xlsx)$/i, '');
    const annotations = this.ensureSessionState().annotations;
    if (this.exportFileType === 'csv') {
      this.saveExport(
        new Blob([serializeClusterPriorityCsv(this.snapshot, annotations)], { type: 'text/csv;charset=utf-8' }),
        `${filename}.csv`,
      );
    } else {
      const xlsx = await import('xlsx');
      const workbook = xlsx.utils.book_new();
      buildClusterPriorityExportSections(this.snapshot, annotations).forEach(section => {
        const worksheet = xlsx.utils.aoa_to_sheet(section.rows);
        xlsx.utils.book_append_sheet(workbook, worksheet, section.sheetName.slice(0, 31));
      });
      const output = xlsx.write(workbook, { bookType: 'xlsx', type: 'array' });
      this.saveExport(
        new Blob([output], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        `${filename}.xlsx`,
      );
    }
    this.showExport = false;
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (this.commonService.visuals.clusterPrioritization === this) {
      this.commonService.visuals.clusterPrioritization = undefined;
    }
    this.destroy$.next();
    this.destroy$.complete();
  }

  private ensureSessionState(): ClusterPrioritySessionState {
    const sessionState = this.commonService.session?.state as any;
    if (!sessionState.clusterPrioritization) {
      sessionState.clusterPrioritization = createDefaultClusterPrioritySessionState();
    }
    sessionState.clusterPrioritization.profile = normalizeClusterPriorityProfile(sessionState.clusterPrioritization.profile);
    sessionState.clusterPrioritization.annotations ||= {};
    return sessionState.clusterPrioritization;
  }

  private saveExport(blob: Blob, filename: string): void {
    const testSaveAs = (window as any).__mtTestSaveAs;
    if (typeof testSaveAs === 'function') {
      testSaveAs(blob, filename);
      return;
    }
    saveAs(blob, filename);
  }

  private cloneProfile(profile: ClusterPriorityProfile): ClusterPriorityProfile {
    return JSON.parse(JSON.stringify(profile));
  }

  private getAvailableNodeFields(): string[] {
    const hidden = new Set(['index', '_id', 'selected', 'cluster', 'visible', 'degree', 'origin', 'seq', '_seq', '_seqint']);
    return Array.from(new Set((this.commonService.session?.data?.nodeFields || []).map(String)))
      .filter(field => field && !hidden.has(field.toLowerCase()))
      .sort((left, right) => left.localeCompare(right));
  }

  private suggestField(patterns: RegExp[]): string {
    return this.availableNodeFields.find(field => patterns.some(pattern => pattern.test(field))) || '';
  }

  private applySuggestedMappingsIfNeeded(): void {
    if (this.activeProfile.configured) return;
    const dateField = this.suggestField([/diagnos.*date/i, /collection.*date/i, /sample.*date/i, /event.*date/i, /date/i]);
    const geographyField = this.suggestField([/county/i, /jurisdiction/i, /district/i, /region/i, /state/i, /location/i]);
    const investigationField = this.suggestField([/investigat.*status/i, /investigat/i, /workflow.*status/i]);
    const profile = this.cloneProfile(this.activeProfile);
    profile.measures.recentGrowth.dateField ||= dateField;
    profile.measures.recency.dateField ||= dateField;
    profile.measures.geographicSpread.geographyField ||= geographyField;
    profile.measures.bridging.groupField ||= geographyField;
    profile.measures.investigationGap.statusField ||= investigationField;
    profile.measures.recentGrowth.enabled = Boolean(profile.measures.recentGrowth.dateField);
    profile.measures.recency.enabled = Boolean(profile.measures.recency.dateField);
    profile.measures.geographicSpread.enabled = Boolean(profile.measures.geographicSpread.geographyField);
    profile.measures.bridging.enabled = Boolean(profile.measures.bridging.groupField);
    profile.measures.investigationGap.enabled = Boolean(profile.measures.investigationGap.statusField);
    this.activeProfile = profile;
    this.ensureSessionState().profile = this.cloneProfile(profile);
  }

  private buildRequest(): ClusterPriorityRequest {
    const profile = normalizeClusterPriorityProfile(this.activeProfile);
    const fields = new Set<string>();
    if (profile.measures.recentGrowth.enabled) fields.add(profile.measures.recentGrowth.dateField);
    if (profile.measures.recency.enabled) fields.add(profile.measures.recency.dateField);
    if (profile.measures.geographicSpread.enabled) fields.add(profile.measures.geographicSpread.geographyField);
    if (profile.measures.bridging.enabled) fields.add(profile.measures.bridging.groupField);
    if (profile.measures.investigationGap.enabled) fields.add(profile.measures.investigationGap.statusField);
    fields.delete('');
    const nodes = this.commonService.getVisibleNodesIgnoringTimeline();
    return {
      profile,
      nodes: nodes.map(node => ({
        id: String(node._id ?? node.id ?? ''),
        clusterId: node.cluster,
        values: Array.from(fields).reduce((values, field) => {
          values[field] = node[field];
          return values;
        }, {} as Record<string, unknown>),
      })),
      links: this.commonService.getVisibleLinksIgnoringTimeline().map(link => ({
        source: String(link.source?._id ?? link.source?.id ?? link.source ?? ''),
        target: String(link.target?._id ?? link.target?.id ?? link.target ?? ''),
        visible: true,
      })),
      scope: {
        metricLabel: String(this.commonService.session.style.widgets['link-sort-variable'] || ''),
        threshold: this.commonService.session.style.widgets['link-threshold'] ?? null,
        nearestNeighborIncluded: Boolean(this.commonService.session.style.widgets['link-show-nn']),
        minimumVisibleClusterSize: Number(this.commonService.session.style.widgets['cluster-minimum-size'] || 1),
        subsetDescription: this.commonService.getNetworkSubsetFilterLabel() || 'None',
        timelinePolicy: 'ignored',
      },
    };
  }

  private parseList(value: string): string[] {
    return Array.from(new Set(value.split(',').map(token => token.trim()).filter(Boolean)));
  }

  private ensureAnnotations(results: ClusterPriorityResult[]): void {
    results.forEach(result => this.getOrCreateAnnotation(result));
  }

  private getOrCreateAnnotation(result: ClusterPriorityResult): ClusterPriorityWorkflowAnnotation {
    const annotations = this.ensureSessionState().annotations;
    if (!annotations[result.membershipFingerprint]) {
      annotations[result.membershipFingerprint] = {
        membershipFingerprint: result.membershipFingerprint,
        status: 'not_reviewed',
        note: '',
        updatedAtIso: new Date().toISOString(),
      };
    }
    return annotations[result.membershipFingerprint];
  }
}

export namespace ClusterPrioritizationComponent {
  export const componentTypeName = 'Cluster Priorities';
}

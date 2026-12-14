import { Component, Output, EventEmitter, OnInit, OnDestroy, Inject, ElementRef, ChangeDetectionStrategy, ChangeDetectorRef, NgZone, HostListener } from '@angular/core';
import { CommonService } from '../contactTraceCommonServices/common.service';
import * as XLSX from 'xlsx';
import * as Papa from 'papaparse';
import { saveAs } from 'file-saver';
import * as fileto from 'fileto';
import { generateCanvas } from '../visualizationComponents/AlignmentViewComponent/generateAlignmentViewCanvas';
import * as tn93 from 'tn93';
import * as patristic from 'patristic';
import * as _ from 'lodash';
import JSZip from 'jszip';
import { EventEmitterService } from '@shared/utils/event-emitter.service';
import { BaseComponentDirective } from '@app/base-component.directive';
import { ComponentContainer } from 'golden-layout';
import { cloneDeep } from 'lodash';
import { Subject, Subscription, takeUntil } from 'rxjs';
import { CommonStoreService } from '@app/contactTraceCommonServices/common-store.services';
import { EmbedHandoffService } from '@app/embed/embed-handoff.service';
import { EmbedLaunchOptionsV1, EmbedVariableColorScaleV1, ImportedEmbedFile } from '@app/embed/embed-handoff.types';
import { applyEmbedMapSettingsToWidgets } from '@app/embed/embed-map-launch-settings';
import {
  extractGeoJSONFeatureLocations,
  GEOJSON_FEATURE_ID_FIELD,
  GEOJSON_LATITUDE_FIELD,
  GEOJSON_LONGITUDE_FIELD,
  getGeoJSONIdFields,
  isGeoJSONData,
  parseGeoJSONContent,
  validateGeoJSONLocationData
} from '@app/contactTraceCommonServices/geojson-import';
import { WorkerComputeService } from '@app/contactTraceCommonServices/worker-compute.service';
import { GraphMLService } from '@app/contactTraceCommonServices/graphml.service';
import { clampNegativeBranchLengthsToZero } from '@app/workers/phylogenetic-tree-utils';
import { findRecommendedThresholdIndex } from '@app/contactTraceCommonServices/threshold-analysis';
import { FEATURE_FLAGS } from '@app/feature-flags';
import { DEFAULT_ALLELIC_MISSING_TOKENS } from '@app/features/tree-analytics/analysis/allelic-analysis';
import { AllelicTreeComputeService } from '@app/features/tree-analytics/services/allelic-tree-compute.service';
import { AllelicTreeSessionService } from '@app/features/tree-analytics/services/allelic-tree-session.service';
import { looksLikeMapleAlignment, parseMapleAlignment } from '@app/helperClasses/maple-format';
import {
  buildUncertaintyMissingnessLayer,
  describeEvidenceValueState,
  EVIDENCE_VALUE_STATES,
  type EvidenceScopeState,
  type EvidenceValueState,
  type UncertaintyMissingnessLayerState
} from '@app/contactTraceCommonServices/uncertainty-missingness.model';

interface FileTableOption {
  label: string;
  value: string;
}

interface FileTableRow {
  rowId: number;
  file: any;
  fileName: string;
  headers: string[];
  headerOptions: FileTableOption[];
  format: string;
  field1: string;
  field2: string;
  field3: string;
}

interface AddToTableOptions {
  predictFields?: boolean;
}

interface AllelicFileConfiguration {
  version: 1;
  sampleIdColumn: string;
  locusColumns: string[];
  missingTokens: string[];
  distanceMethod: 'mismatch-count' | 'normalized-mismatch';
  minimumComparableFraction: number;
}

interface AllelicImportPreview {
  sampleCount: number;
  locusCount: number;
  uniqueProfileCount: number;
  missingCellCount: number;
  missingCellFraction: number;
  missingIdCount: number;
  duplicateIds: string[];
}

interface EvidenceReviewScope {
  key: 'node' | 'link';
  label: string;
  state: EvidenceScopeState;
}

const DUPLICATE_NEWICK_ERROR_MESSAGE =
  'Unable to process NWK due to duplication in leaf names. Please re-try after fixing the naming issue.';


@Component({
    selector: 'FilesComponent',
    templateUrl: './files-plugin.component.html',
    styleUrls: ['./files-plugin.component.less'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: false
})

export class FilesComponent extends BaseComponentDirective implements OnInit, OnDestroy {

  @Output() LoadDefaultVisualizationEvent = new EventEmitter();

  readonly smartLaunchEnabled = FEATURE_FLAGS.smartLaunch;
  readonly allelicTreeEnabled = FEATURE_FLAGS.allelicTree;

  auspiceUrlVal: any;

  SelectedDefaultDistanceMetricVariable: string = "snps";
  SelectedAmbiguityResolutionStrategyVariable: string = "AVERAGE";
  SelectedAmbiguityThresholdVariable: any = 0.015;
  SelectedTn93MinimumOverlapVariable: any = 100;
  SelectedDefaultDistanceThresholdVariable: any = 16;
  SelectedDefaultViewVariable: string = "2D Network";
  readonly distanceControlsUnavailableMessage = 'Unavailable because the configured files have no molecular-distance data.';
  readonly DefaultViewOptions: string[] = [
    '2D Network',
    '3D Network',
    'Allelic Tree',
    'Transmission Chain Explorer',
    'Epi Curve',
    'Sankey',
    'Table',
    'Network Statistics',
    'Cluster Priorities',
    'Crosstab',
    'Map',
    'Bubble',
    'Gantt Chart',
    'Phylogenetic Tree',
    'Alignment View',
    'Heatmap',
    'Waterfall'
  ];

  AlignTypes: any = [
    { label: 'None', value: 'None' },
    { label: 'Smith-Waterman', value: 'Smith-Waterman' }
  ];
  SelectedAlignTypeVariable: string = "None";

  isLoadingFiles: boolean = false;

  ReferenceTypes: any = [
    { label: 'LoadFrom FASTA', value: 'LoadFrom FASTA' },
    { label: 'First Sequence', value: 'First Sequence' },
    { label: 'Consensus', value: 'Consensus' }
  ];
  SelectedReferenceTypeVariable: string = "LoadFrom FASTA";

  SelectedRefSeqFileLoadVariable: string = "";


  RefSeqIDTypes: any = [

  ];
  SelectedRefSeqIDVariable: string = "";

  SelectedAlignerMatchVariable: any = "1";
  SelectedAlignerMismatchVariable: any = 1;
  SelectedAlignerGapOVariable: any = 5;
  SelectedAlignerGapEVariable: any = 2;

  IsReferenceSourceSelected: boolean = false;
  IsReferenceOptionsSelected: boolean = true;
  SelectedAuditEmptyVariable: boolean = true;
  SelectedAuditGapsVariable: boolean = true;
  SelectedAuditRNAVariable: boolean = true;
  SelectedAuditAminoAcidsVariable: boolean = true;
  SelectedAuditCIGARVariable: boolean = true;
  SelectedAuditMalformedVariable: boolean = true;

  IsDataAvailable: boolean = false;
  messages: any[];
  displayFileSettings: boolean = false;
  displaySequenceSettings: boolean = false;
  displayloadingInformationModal: boolean = false;
  displayAllelicTreeSettings: boolean = false;
  allelicConfigurationStep = 1;
  allelicConfigurationRow: FileTableRow | null = null;
  allelicSampleIdColumn = '';
  allelicLocusColumns: string[] = [];
  allelicMissingTokensText = DEFAULT_ALLELIC_MISSING_TOKENS.join(', ');
  allelicDistanceMethod: 'mismatch-count' | 'normalized-mismatch' = 'mismatch-count';
  allelicMinimumComparablePercent = 80;
  allelicImportPreview: AllelicImportPreview | null = null;
  displayEvidenceReview: boolean = false;
  handoffError: string | null = null;
  private smartLaunchRequested: boolean = false;

  get hasLaunchableFiles(): boolean {
    return !this.isLoadingFiles && (this.commonService.session?.files?.length ?? 0) > 0;
  }

  get uncertaintyLayer(): UncertaintyMissingnessLayerState {
    return this.commonService.session?.data?.uncertainty;
  }

  get evidenceReviewScopes(): EvidenceReviewScope[] {
    const layer = this.uncertaintyLayer;
    if (!layer) {
      return [];
    }

    return [
      { key: 'node', label: 'Node evidence', state: layer.node },
      { key: 'link', label: 'Link evidence', state: layer.link }
    ].filter(scope => scope.state?.summary?.mappedFieldCount > 0) as EvidenceReviewScope[];
  }

  get hasEvidenceReview(): boolean {
    return this.evidenceReviewScopes.length > 0;
  }

  get evidenceMappedFieldCount(): number {
    return this.evidenceReviewScopes.reduce(
      (total, scope) => total + scope.state.summary.mappedFieldCount,
      0
    );
  }

  get evidenceAttentionCount(): number {
    return this.evidenceReviewScopes.reduce(
      (total, scope) => total + scope.state.summary.attentionCount,
      0
    );
  }

  get evidenceIssueCount(): number {
    return this.evidenceReviewScopes.reduce(
      (total, scope) => total + scope.state.summary.issueCount,
      0
    );
  }

  private getEvidencePreviewRecords(file: any): any[] {
    const extension = String(file?.extension || file?.name?.split('.').pop() || '').toLowerCase();

    try {
      if (extension === 'xlsx' || extension === 'xls') {
        const workbook = XLSX.read(file.contents, { type: 'array', cellDates: true, dateNF: 'mm/dd/yyyy' });
        return XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], {
          dateNF: 'mm/dd/yyyy',
          raw: false
        });
      }

      if (extension === 'json') {
        const parsed = typeof file.contents === 'string' ? JSON.parse(file.contents) : file.contents;
        return Array.isArray(parsed) ? parsed : [];
      }

      if (typeof file?.contents === 'string') {
        const parsed = Papa.parse<Record<string, any>>(file.contents, {
          header: true,
          skipEmptyLines: true
        });
        return Array.isArray(parsed.data) ? parsed.data : [];
      }
    } catch (error) {
      console.warn(`Unable to prepare evidence preview for ${file?.name || 'uploaded file'}.`, error);
    }

    return [];
  }

  /**
   * Builds a lightweight evidence summary as soon as tabular files are staged.
   * The launch pipeline replaces this preview with the normalized node/link
   * layer after it has applied mappings, merges, and generated records.
   */
  private refreshPreLaunchEvidenceReview(): void {
    if (this.commonService.session?.network?.launched) {
      return;
    }

    const nodeRecords: any[] = [];
    const linkRecords: any[] = [];
    const nodeFields = new Set<string>();
    const linkFields = new Set<string>();

    (this.commonService.session?.files || []).forEach(file => {
      const scope = file?.format === 'node' ? 'node' : file?.format === 'link' ? 'link' : null;
      if (!scope) {
        return;
      }

      const records = this.getEvidencePreviewRecords(file);
      const targetRecords = scope === 'node' ? nodeRecords : linkRecords;
      const targetFields = scope === 'node' ? nodeFields : linkFields;

      records.forEach(record => {
        if (!record || typeof record !== 'object') {
          return;
        }
        targetRecords.push(record);
        Object.keys(record).forEach(field => targetFields.add(field));
      });
    });

    this.commonService.session.data.uncertainty = buildUncertaintyMissingnessLayer(
      nodeRecords,
      Array.from(nodeFields),
      linkRecords,
      Array.from(linkFields)
    );
  }

  getEvidenceStateRows(scope: EvidenceScopeState): Array<{ state: EvidenceValueState; label: string; count: number }> {
    return EVIDENCE_VALUE_STATES.map(state => ({
      state,
      label: describeEvidenceValueState(state),
      count: scope.summary.stateCounts[state]
    })).filter(row => row.count > 0);
  }

  openEvidenceReview(): void {
    this.displayEvidenceReview = true;
  }

  readonly fileTableFormatOptions: FileTableOption[] = [
    { label: 'Link', value: 'link' },
    { label: 'Node', value: 'node' },
    ...(FEATURE_FLAGS.allelicTree ? [{ label: 'Allele profile', value: 'allele' }] : []),
    { label: 'Matrix', value: 'matrix' },
    { label: 'FASTA', value: 'fasta' },
    { label: 'MAPLE', value: 'maple' },
    { label: 'Newick', value: 'newick' },
    { label: 'Auspice', value: 'auspice' },
    { label: 'GeoJSON', value: 'geojson' },
    { label: 'Network', value: 'network' },
  ];
  readonly fileTableFieldNumbers = [1, 2, 3];
  fileTableRows: FileTableRow[] = [];
  private nextFileTableRowId = 0;

  nodeIds: { fileName: string; ids: string[] }[] = [];
  edgeIds: { fileName: string; ids: { source: string; target: string }[] }[] = [];

  uniqueNodes: string[] = [];
  uniqueEdgeNodes: string[] = [];

  public title: string;
  public id: string;

  private pendingNetworkImportWarnings: string[] = [];
  private pendingNewickImportWarnings: string[] = [];
  private destroy$ = new Subject<void>();
  private loadViewSubscription?: Subscription;
  private pendingEmbedLaunchOptions: {
    launch: EmbedLaunchOptionsV1 | undefined;
    metadataDatasetName: string | undefined;
  } | null = null;

  

  constructor(
    @Inject(BaseComponentDirective.GoldenLayoutContainerInjectionToken) private container: ComponentContainer, elRef: ElementRef,
    private eventEmitterService: EventEmitterService,
    public commonService: CommonService,
    private cdr: ChangeDetectorRef,
    private store: CommonStoreService,
    private embedHandoffService: EmbedHandoffService,
    private ngZone: NgZone,
    private workerComputeService: WorkerComputeService,
    private graphMLService: GraphMLService,
    private allelicTreeComputeService: AllelicTreeComputeService,
    private allelicTreeSessionService: AllelicTreeSessionService
    ) {

    super(elRef.nativeElement);

    // this.title = this.container.title;
    this.id = this.container.parent.id;

  }

  private refreshTemplateState(): void {
    this.ngZone.run(() => {
      this.cdr.markForCheck();
    });
  }

  private isFileDragEvent(evt: DragEvent): boolean {
    const transfer = evt.dataTransfer;
    if (!transfer) {
      return false;
    }

    return Array.from(transfer.types || []).includes('Files') || transfer.files.length > 0;
  }

  private isFilesViewVisible(): boolean {
    const style = window.getComputedStyle(this.rootHtmlElement);

    return style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      this.rootHtmlElement.getClientRects().length > 0;
  }

  private isFilesPageDropEnabled(): boolean {
    return this.commonService.activeTab === FilesComponent.componentTypeName || this.isFilesViewVisible();
  }

  private getGeoJSONData(file: any): any {
    return parseGeoJSONContent(file?.contents);
  }

  private resolveGeoJSONIdField(file: any, data: any): string {
    const fields = getGeoJSONIdFields(data);
    const selected = file?.field1;
    if (selected && selected !== 'None' && fields.includes(selected)) {
      return selected;
    }

    const preferredFields = ['_id', 'id', 'ID', 'Id', 'node_id', 'nodeId', 'Node ID', 'NodeID', 'Sample ID', 'SampleID', 'sample_id', 'name', 'Name'];
    return preferredFields.find(field => fields.includes(field)) || fields[0] || 'id';
  }

  private ensureGeoJSONNodeFields(): void {
    [GEOJSON_LATITUDE_FIELD, GEOJSON_LONGITUDE_FIELD, GEOJSON_FEATURE_ID_FIELD].forEach(field => {
      if (!this.commonService.includes(this.commonService.session.data.nodeFields, field)) {
        this.commonService.session.data.nodeFields.push(field);
      }
    });
  }

  private applyGeoJSONLocationFiles(): void {
    const geoJSONFiles = this.commonService.session.files.filter(file => file.format === 'geojson');
    if (!geoJSONFiles.length) {
      return;
    }

    this.ensureGeoJSONNodeFields();

    geoJSONFiles.forEach(file => {
      let data: any;
      try {
        data = this.getGeoJSONData(file);
        validateGeoJSONLocationData(data);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unable to parse GeoJSON location data.';
        this.showMessage(` - Skipped ${file.name}: ${message}`);
        return;
      }

      const idField = this.resolveGeoJSONIdField(file, data);
      file.field1 = idField;
      file.field2 = 'None';
      file.field3 = 'None';

      const extracted = extractGeoJSONFeatureLocations(data, idField);
      const nodesById = new Map<string, any>();
      this.commonService.session.data.nodes.forEach(node => {
        const id = String(node?._id ?? node?.id ?? '').trim();
        if (id) {
          nodesById.set(id, node);
        }
      });

      let matchedNodes = 0;
      extracted.locations.forEach(location => {
        const node = nodesById.get(location.id);
        if (!node) {
          return;
        }

        node[GEOJSON_LATITUDE_FIELD] = location.latitude;
        node[GEOJSON_LONGITUDE_FIELD] = location.longitude;
        node[GEOJSON_FEATURE_ID_FIELD] = this.commonService.filterXSS(location.id);

        const existingOrigin = Array.isArray(node.origin) ? node.origin : [];
        node.origin = this.commonService.uniq(existingOrigin.concat([file.name]));
        matchedNodes++;
      });

      this.commonService.session.data.geoJSON = data;
      this.commonService.session.data.geoJSONLayerName = this.commonService.filterXSS(file.name);
      this.commonService.session.style.widgets['map-user-geojson-show'] = false;
      this.commonService.session.style.widgets['map-floorplan-background-mode'] = 'Hide';
      this.commonService.session.style.widgets['map-user-geojson-label-field'] = 'None';

      if (matchedNodes > 0) {
        this.commonService.session.style.widgets['map-field-lat'] = GEOJSON_LATITUDE_FIELD;
        this.commonService.session.style.widgets['map-field-lon'] = GEOJSON_LONGITUDE_FIELD;
      }

      this.showMessage(` - Matched ${matchedNodes} of ${extracted.featureCount} GeoJSON features from ${file.name}.`);
    });
  }

  @HostListener('document:dragover', ['$event'])
  onDocumentDragOver(evt: DragEvent): void {
    if (!this.isFilesPageDropEnabled()) {
      return;
    }

    evt.preventDefault();
    if (evt.dataTransfer) {
      evt.dataTransfer.dropEffect = 'copy';
    }
  }

  @HostListener('document:drop', ['$event'])
  onDocumentDrop(evt: DragEvent): void {
    if (!this.isFilesPageDropEnabled() || !this.isFileDragEvent(evt)) {
      return;
    }

    evt.preventDefault();
    evt.stopPropagation();
    void this.processFiles(evt.dataTransfer?.files);
  }

  private normalizeDefaultView(value: any): string {
    const normalizedView = this.commonService.normalizeViewName(value);
    return normalizedView && this.DefaultViewOptions.includes(normalizedView)
      ? normalizedView
      : '2D Network';
  }

  private setDefaultView(value: any, persist: boolean = true): string {
    const normalizedView = this.normalizeDefaultView(value);
    this.SelectedDefaultViewVariable = normalizedView;
    this.commonService.session.style.widgets['default-view'] = normalizedView;

    if (this.commonService.session.layout?.content?.[0]) {
      this.commonService.session.layout.content[0].type = normalizedView;
    }

    if (persist) {
      this.commonService.localStorageService.setItem('default-view', normalizedView);
    }

    return normalizedView;
  }

  private setLaunchButtonsDisabled(disabled: boolean, focusPrimary: boolean = false): void {
    $(this.rootHtmlElement).find('.files-launch-action').prop('disabled', disabled);
    if (!disabled && focusPrimary) {
      $(this.rootHtmlElement).find('#launch').focus();
    }
    this.refreshTemplateState();
  }

  private normalizeFileTableValue(value: any): string {
    return value === undefined || value === null || value === '' ? 'None' : String(value);
  }

  /**
   * Header names are user-controlled. Keep their original values for field
   * mapping and let Angular bind them as option properties/text instead of
   * attempting to sanitize HTML strings.
   */
  private normalizeFileTableHeaders(headers: any[] = []): string[] {
    return headers.map(header => String(header ?? ''));
  }

  private createFileTableHeaderOptions(headers: any[] = []): FileTableOption[] {
    return this.normalizeFileTableHeaders(headers).map(value => {

      return {
        value,
        label: this.commonService.titleize(value)
      };
    });
  }

  private addFileTableRow(file: any, headers: any[], detectedFormat: string, predictFields: boolean = true): FileTableRow {
    const row: FileTableRow = {
      rowId: ++this.nextFileTableRowId,
      file,
      fileName: String(file?.name ?? ''),
      headers: this.normalizeFileTableHeaders(headers),
      headerOptions: this.createFileTableHeaderOptions(headers || []),
      format: detectedFormat,
      field1: this.normalizeFileTableValue(file?.field1),
      field2: this.normalizeFileTableValue(file?.field2),
      field3: this.normalizeFileTableValue(file?.field3),
    };

    this.fileTableRows = [...this.fileTableRows, row];
    if (predictFields) {
      this.matchFileTableHeaders(row, detectedFormat);
    }
    this.applyFileTableRowMetadata(row);
    if (detectedFormat === 'allele') {
      this.setDefaultView('Allelic Tree');
    }
    this.setLaunchButtonsDisabled(false, true);

    return row;
  }

  private getSessionFileIndexForRow(row: FileTableRow): number {
    const rowIndex = this.fileTableRows.indexOf(row);
    const fileAtRowIndex = this.commonService.session.files?.[rowIndex];

    if (fileAtRowIndex?.name === row.fileName) {
      return rowIndex;
    }

    const exactFileIndex = this.commonService.session.files?.indexOf(row.file) ?? -1;
    if (exactFileIndex >= 0) {
      return exactFileIndex;
    }

    return this.commonService.session.files?.findIndex(file => file.name === row.fileName) ?? -1;
  }

  private getSessionFileForRow(row: FileTableRow): any {
    const fileIndex = this.getSessionFileIndexForRow(row);

    return fileIndex >= 0 ? this.commonService.session.files[fileIndex] : row.file;
  }

  private assignFileTableField(row: FileTableRow, fieldNumber: number, value: any): void {
    const normalizedValue = this.normalizeFileTableValue(value);

    if (fieldNumber === 1) {
      row.field1 = normalizedValue;
    } else if (fieldNumber === 2) {
      row.field2 = normalizedValue;
    } else {
      row.field3 = normalizedValue;
    }
  }

  private matchFileTableHeaders(row: FileTableRow, type: string): void {
    if (type === 'allele') {
      const preferredFields = ['sample_id', 'Sample ID', 'SampleID', 'isolate_id', 'Isolate ID', 'isolate', 'strain', 'accession', '_id', 'id', 'ID'];
      const selected = row.file?.field1;
      row.field1 = selected && this.commonService.includes(row.headers, selected)
        ? selected
        : preferredFields.find(field => this.commonService.includes(row.headers, field)) || row.headers[0] || 'None';
      row.field2 = 'None';
      row.field3 = 'None';
      return;
    }

    if (type === 'geojson') {
      const preferredFields = ['_id', 'id', 'ID', 'Id', 'node_id', 'nodeId', 'Node ID', 'NodeID', 'Sample ID', 'SampleID', 'sample_id', 'name', 'Name'];
      const selected = row.file?.field1;
      const idField = selected && this.commonService.includes(row.headers, selected)
        ? selected
        : preferredFields.find(field => this.commonService.includes(row.headers, field)) || row.headers[0] || 'id';

      row.field1 = idField;
      row.field2 = 'None';
      row.field3 = 'None';
      return;
    }

    const sourceHeaders = type === 'node'
      ? ['id']
      : ['source', 'src', 'from', 'sequence1', 'seq1', 'sample1'];
    const targetHeaders = type === 'node'
      ? ['sequence', 'seq']
      : ['target', 'tgt', 'to', 'sequence2', 'seq2', 'sample2'];
    const distanceHeaders = ['length', 'distance', 'dist', 'snps', 'snpdistance', 'geneticdistance', 'tn93'];
    const explicitSelections = [row.file?.field1, row.file?.field2, row.file?.field3];
    [sourceHeaders, targetHeaders, distanceHeaders].forEach((list, index) => {
      const existingSelection = explicitSelections[index];
      if (existingSelection && (existingSelection === 'None' || this.commonService.includes(row.headers, existingSelection))) {
        this.assignFileTableField(row, index + 1, existingSelection);
        return;
      }

      let selectedValue = 'None';

      const normalizedOptions = new Set(list.map(title => this.normalizeFileTypeSignal(title)));
      const matchedHeader = row.headers.find(header => normalizedOptions.has(this.normalizeFileTypeSignal(header)));
      if (matchedHeader) selectedValue = matchedHeader;

      if (selectedValue === 'None' &&
        !(index === 1 && type === 'node') &&
        !(index === 2 && type === 'link')) {
        selectedValue = row.headers[index] || 'None';
      }

      this.assignFileTableField(row, index + 1, selectedValue);
    });
  }

  private applyFileTableRowMetadata(row: FileTableRow): void {
    const file = this.getSessionFileForRow(row);

    if (!file) {
      return;
    }

    file.format = row.format;
    file.field1 = row.field1;
    file.field2 = row.field2;
    file.field3 = row.field3;
  }

  getFileTableFieldId(row: FileTableRow, fieldNumber: number): string {
    return `file-${row.fileName}-field-${fieldNumber}`;
  }

  getFileTableFieldLabel(row: FileTableRow, fieldNumber: number): string {
    if (fieldNumber === 1) {
      return row.format === 'allele'
        ? 'Sample ID'
        : row.format === 'node' || row.format === 'geojson' ? 'ID' : 'Source';
    }

    if (fieldNumber === 2) {
      return row.format === 'node' ? 'Sequence' : 'Target';
    }

    return 'Distance';
  }

  getFileTableFieldValue(row: FileTableRow, fieldNumber: number): string {
    if (fieldNumber === 1) {
      return row.field1;
    }

    if (fieldNumber === 2) {
      return row.field2;
    }

    return row.field3;
  }

  isFileTableFieldVisible(row: FileTableRow, fieldNumber: number): boolean {
    return row.format === 'link' ||
      (row.format === 'node' && fieldNumber < 3) ||
      (row.format === 'allele' && fieldNumber === 1) ||
      (row.format === 'geojson' && fieldNumber === 1);
  }

  onFileTableFormatChange(row: FileTableRow, format: string): void {
    row.format = format;

    if (format === 'node' || format === 'link' || format === 'geojson' || format === 'allele') {
      this.matchFileTableHeaders(row, format);
    }

    this.applyFileTableRowMetadata(row);
    if (format === 'allele') {
      this.setDefaultView('Allelic Tree');
    }
    this.refreshPreLaunchEvidenceReview();
    this.setLaunchButtonsDisabled(false, true);
  }

  onFileTableFieldChange(row: FileTableRow, fieldNumber: number, value: any): void {
    this.assignFileTableField(row, fieldNumber, value);
    this.applyFileTableRowMetadata(row);
  }

  getAllelicProfileSummary(row: FileTableRow): string {
    const configuration = this.getAllelicFileConfiguration(row.file, row);
    const method = configuration.distanceMethod === 'normalized-mismatch' ? 'normalized mismatch' : 'mismatch count';
    return `${configuration.locusColumns.length.toLocaleString()} loci · ${method} · ${Math.round(configuration.minimumComparableFraction * 100)}% minimum overlap`;
  }

  openAllelicConfiguration(row: FileTableRow): void {
    const configuration = this.getAllelicFileConfiguration(row.file, row);
    this.allelicConfigurationRow = row;
    this.allelicConfigurationStep = 1;
    this.allelicSampleIdColumn = configuration.sampleIdColumn;
    this.allelicLocusColumns = [...configuration.locusColumns];
    this.allelicMissingTokensText = configuration.missingTokens.join(', ');
    this.allelicDistanceMethod = configuration.distanceMethod;
    this.allelicMinimumComparablePercent = Math.round(configuration.minimumComparableFraction * 100);
    this.refreshAllelicImportPreview();
    this.displayAllelicTreeSettings = true;
  }

  closeAllelicConfiguration(): void {
    this.displayAllelicTreeSettings = false;
    this.allelicConfigurationRow = null;
  }

  onAllelicSampleIdChange(value: string): void {
    const previous = this.allelicSampleIdColumn;
    this.allelicSampleIdColumn = value;
    this.allelicLocusColumns = this.allelicLocusColumns.filter(column => column !== value);
    if (previous && previous !== value && this.allelicConfigurationRow?.headers.includes(previous)) {
      this.allelicLocusColumns = [...this.allelicLocusColumns, previous]
        .filter((column, index, columns) => columns.indexOf(column) === index);
    }
    this.refreshAllelicImportPreview();
  }

  onAllelicLocusToggle(column: string, checked: boolean): void {
    this.allelicLocusColumns = checked
      ? [...this.allelicLocusColumns, column].filter((value, index, values) => values.indexOf(value) === index)
      : this.allelicLocusColumns.filter(value => value !== column);
    this.refreshAllelicImportPreview();
  }

  onAllelicMissingTokensChange(value: string): void {
    this.allelicMissingTokensText = value;
    this.refreshAllelicImportPreview();
  }

  isAllelicLocusSelected(column: string): boolean {
    return this.allelicLocusColumns.includes(column);
  }

  get allelicConfigurationCanContinue(): boolean {
    return Boolean(
      this.allelicSampleIdColumn
      && this.allelicLocusColumns.length
      && this.allelicImportPreview
      && this.allelicImportPreview.missingIdCount === 0
      && this.allelicImportPreview.duplicateIds.length === 0
    );
  }

  get allelicEstimatedPairCount(): number {
    const profiles = this.allelicImportPreview?.uniqueProfileCount ?? 0;
    return profiles > 1 ? profiles * (profiles - 1) / 2 : 0;
  }

  get allelicWorkloadSummary(): string {
    const pairCount = this.allelicEstimatedPairCount;
    if (pairCount >= 2_000_000) {
      return 'Large browser workload. Keep this tab open; calculation may take several minutes and can be cancelled.';
    }
    if (pairCount >= 250_000) {
      return 'Moderate browser workload. Calculation runs in a background worker and can be cancelled.';
    }
    return 'Interactive browser workload. Calculation runs in a background worker.';
  }

  previousAllelicConfigurationStep(): void {
    this.allelicConfigurationStep = Math.max(1, this.allelicConfigurationStep - 1);
  }

  nextAllelicConfigurationStep(): void {
    if (!this.allelicConfigurationCanContinue) return;
    this.allelicConfigurationStep = Math.min(4, this.allelicConfigurationStep + 1);
  }

  saveAllelicConfiguration(): void {
    const row = this.allelicConfigurationRow;
    if (!row || !this.allelicConfigurationCanContinue) return;
    const configuration = this.buildAllelicFileConfiguration();
    row.field1 = configuration.sampleIdColumn;
    row.file.allelicTreeConfiguration = configuration;
    this.applyFileTableRowMetadata(row);
    this.setDefaultView('Allelic Tree');
    this.closeAllelicConfiguration();
    this.refreshTemplateState();
  }

  resetFileInput(event: Event): void {
    (event.target as HTMLInputElement).value = '';
  }

  isFileTableRowContentsEmpty(row: FileTableRow): boolean {
    return this.isFileContentsEmpty(this.getSessionFileForRow(row));
  }

  getFileTableDownloadTitle(row: FileTableRow): string {
    return this.isFileTableRowContentsEmpty(row) ? 'Unable to resave this file' : 'Resave this file';
  }

  resaveFileTableRow(row: FileTableRow): void {
    const file = this.getSessionFileForRow(row);

    if (this.isFileContentsEmpty(file)) {
      alert('Unable to resave this file.');
      return;
    }

    saveAs(new Blob([file.contents], { type: file.type || 'text' }), file.name);
  }

  removeFileTableRow(row: FileTableRow): void {
    const fileIndex = this.getSessionFileIndexForRow(row);

    if (fileIndex >= 0) {
      this.commonService.session.files.splice(fileIndex, 1);
    }

    this.removeFile(row.fileName);
    this.fileTableRows = this.fileTableRows.filter(existingRow => existingRow !== row);
    this.refreshPreLaunchEvidenceReview();

    if (this.commonService.session.files.length === 0) {
      this.setLaunchButtonsDisabled(true);
    } else {
      this.setLaunchButtonsDisabled(false, true);
    }
  }

  private syncGlobalSettingsModelFromWidgets(): void {
    const widgets = this.commonService.session.style.widgets;
    Object.assign(this.commonService.GlobalSettingsModel, {
      SelectedColorNodesByVariable: widgets['node-color-variable'] ?? 'None',
      SelectedColorLinksByVariable: widgets['link-color-variable'] ?? 'origin',
      SelectedNodeSymbolVariable: widgets['node-symbol-variable'] ?? 'None',
      SelectedNodeColorVariable: widgets['node-color'] ?? '#1f77b4',
      SelectedNodeMixedColorsEnabled: widgets['node-mixed-colors-enabled'] ?? false,
      SelectedLinkColorVariable: widgets['link-color'] ?? '#a6cee3',
      SelectedPruneWithTypesVariable: 'None',
      SelectedStatisticsTypesVariable: 'Hide',
      SelectedClusterMinimumSizeVariable: widgets['cluster-minimum-size'] ?? 1,
      SelectedLinkSortVariable: widgets['link-sort-variable'] ?? 'distance',
      SelectedLinkThresholdVariable: widgets['link-threshold'] ?? 16,
      SelectedDistanceMetricVariable: widgets['default-distance-metric'] ?? 'snps',
      SelectedLinkColorTableTypesVariable: 'Dock',
      SelectedNodeColorTableTypesVariable: 'Dock',
      SelectedNodeShapeTableTypesVariable: widgets['node-symbol-table-visible'] ?? 'Dock',
      SelectedColorVariable: widgets['selected-color'] ?? '#ff8300',
      SelectedBackgroundColorVariable: widgets['background-color'] ?? '#ffffff',
      SelectedApplyStyleVariable: '',
      SelectedRevealTypesVariable: 'Everything'
    });
  }

  private syncFileSettingsControlsFromWidgets(): void {
    const widgets = this.commonService.session.style.widgets;
    const metric = String(widgets['default-distance-metric'] ?? 'snps').toLowerCase();
    const threshold = widgets['link-threshold'] ?? 16;
    const ambiguityStrategy = widgets['ambiguity-resolution-strategy'] ?? 'AVERAGE';
    const ambiguityThreshold = widgets['ambiguity-threshold'] ?? 0.015;
    const minimumOverlap = widgets['tn93-minimum-overlap'] ?? 100;
    const defaultView = this.normalizeDefaultView(widgets['default-view']);

    this.SelectedDefaultDistanceMetricVariable = metric;
    this.SelectedDefaultDistanceThresholdVariable = threshold;
    this.SelectedAmbiguityResolutionStrategyVariable = ambiguityStrategy;
    this.SelectedAmbiguityThresholdVariable = ambiguityThreshold;
    this.SelectedTn93MinimumOverlapVariable = minimumOverlap;
    this.SelectedDefaultViewVariable = defaultView;
    widgets['default-view'] = defaultView;

    $('#default-distance-metric').val(metric);
    $('#default-distance-threshold').attr('step', this.getDefaultDistanceThresholdInputStep()).val(threshold);
    $('#ambiguity-resolution-strategy').val(ambiguityStrategy);
    $('#ambiguity-threshold').val(ambiguityThreshold);
    $('#tn93-minimum-overlap').val(minimumOverlap);
    $('#default-view').val(defaultView);

    if (metric === 'snps') {
      $('#ambiguities-row').slideUp();
    } else {
      $('#ambiguities-row').slideDown();
    }

    if (ambiguityStrategy === 'HIVTRACE-G' || ambiguityStrategy === 'RESOLVE') {
      $('#ambiguity-threshold-row').slideDown();
    } else {
      $('#ambiguity-threshold-row').slideUp();
    }

    this.store.setMetricChanged(metric);
    this.store.updatecurrentThresholdStepSize(metric);
    this.store.setLinkThreshold(threshold);
  }

  private resetSettingsForLaunch(): void {
    this.commonService.visuals?.microbeTrace?.resetKeyTablesForNewDataset?.();
    this.commonService.session.style = cloneDeep(this.commonService.sessionSkeleton().style);
    this.syncFileSettingsControlsFromWidgets();
    this.syncGlobalSettingsModelFromWidgets();

    const widgets = this.commonService.session.style.widgets;
    const microbeTrace = this.commonService.visuals?.microbeTrace as any;
    if (microbeTrace) {
      microbeTrace.SelectedColorNodesByVariable = widgets['node-color-variable'] ?? 'None';
      microbeTrace.SelectedColorLinksByVariable = widgets['link-color-variable'] ?? 'origin';
      microbeTrace.SelectedNodeSymbolVariable = widgets['node-symbol-variable'] ?? 'None';
      microbeTrace.SelectedNodeColorVariable = widgets['node-color'] ?? '#1f77b4';
      microbeTrace.NodeMixedColorsEnabled = widgets['node-mixed-colors-enabled'] ?? false;
      microbeTrace.SelectedLinkColorVariable = widgets['link-color'] ?? '#a6cee3';
      microbeTrace.SelectedBackgroundColorVariable = widgets['background-color'] ?? '#ffffff';
      microbeTrace.SelectedDistanceMetricVariable = widgets['default-distance-metric'] ?? 'snps';
      microbeTrace.metric = microbeTrace.SelectedDistanceMetricVariable;
      microbeTrace.SelectedLinkThresholdVariable = widgets['link-threshold'] ?? 16;
      microbeTrace.threshold = String(microbeTrace.SelectedLinkThresholdVariable);
      microbeTrace.SelectedLinkSortVariable = widgets['link-sort-variable'] ?? 'distance';
      microbeTrace.syncThresholdDisplayFromStoredValue?.();
      microbeTrace.getGlobalSettingsData?.();
      microbeTrace.refreshKeyTablesView?.();
      microbeTrace.cdref?.markForCheck?.();
    }

    this.commonService.createNodeColorMap();
    this.commonService.createLinkColorMap();
    this.commonService.createPolygonColorMap();
    this.refreshTemplateState();
  }

  ngOnInit() {

    this.RefSeqIDTypes.push(
      { label: 'Pol', value: this.commonService.HXB2.substr(2000, 2100) });

    this.RefSeqIDTypes.push(
      { label: 'Complete', value: this.commonService.HXB2 });


    this.SelectedDefaultDistanceThresholdVariable = this.commonService.GlobalSettingsModel.SelectedLinkThresholdVariable;
    this.SelectedDefaultDistanceMetricVariable = this.commonService.GlobalSettingsModel.SelectedDistanceMetricVariable;
    this.loadViewSubscription = this.commonService.LoadViewEvent.subscribe((v) => { this.loadDefaultVisualization(v); });
    this.commonService.session.data.reference = this.commonService.HXB2.substr(2000, 2100);

    if (this.eventEmitterService.subsVar==undefined) {    
      this.eventEmitterService.subsVar = this.eventEmitterService.    
        invokeFirstComponentFunction.subscribe((name:string) => {    
          this.processFile();    
        });    
    }  

     // Subscribe to new session event
     this.store.newSession$
      .pipe(takeUntil(this.destroy$))
      .subscribe((isNewSession) => {
        if (isNewSession) {
          this.removeAllFiles();
          this.store.setNewSession(false);
        }
      });

    // Subscribe to style file applied event
    this.store.styleFileApplied$
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => {
        this.applyStyleFileSettings();
      });

    this.store.FP_removeFiles$
      .pipe(takeUntil(this.destroy$))
      .subscribe((shouldRemoveFiles) => {
        if (!shouldRemoveFiles) {
          return;
        }

        this.commonService.session.files.forEach(file => {
          this.removeFile(file.name, false);
        });
        this.store.setFP_removeFiles(false);
      });

    // TODO: the rest of ngOnInit can be revised to take advantage of angular features
    $('.alignConfigRow').hide();

    $('#align-sw').parent().on('click', () => {

      this.commonService.session.style.widgets['align-sw'] = true;
      this.commonService.session.style.widgets['align-none'] = false;
      $('.alignConfigRow, #reference-file-row').slideDown();
      $('#alignment-preview').slideUp(function () {

        //debugger;

        $(this).empty().show();
      });
    });

    $('#align-none').parent().on('click', () => {

      this.commonService.session.style.widgets['align-sw'] = false;
      this.commonService.session.style.widgets['align-none'] = true;
      $('.alignConfigRow, #reference-file-row').slideUp();
      $('#alignment-preview').slideUp(function () {

        //debugger;

        $(this).empty().show();
      });
    });

    $('#reference-source-file').parent().on('click', () => {

      //debugger;

      this.commonService.session.style.widgets['reference-source-file'] = true;
      this.commonService.session.style.widgets['reference-source-first'] = false;
      this.commonService.session.style.widgets['reference-source-consensus'] = false;
      this.commonService.session.data.reference = $('#refSeqID').val().toString();

      //debugger;

      if (!this.commonService.session.style.widgets['align-none']) $('#reference-file-row').slideDown();
    });

    $('#reference-source-first').parent().on('click', () => {
      this.commonService.session.style.widgets['reference-source-file'] = false;
      this.commonService.session.style.widgets['reference-source-first'] = true;
      this.commonService.session.style.widgets['reference-source-consensus'] = false;
      $('#reference-file-row').slideUp();
    });

    $('#reference-source-consensus').parent().on('click', () => {
      this.commonService.session.style.widgets['reference-source-file'] = false;
      this.commonService.session.style.widgets['reference-source-first'] = false;
      this.commonService.session.style.widgets['reference-source-consensus'] = true;
      $('#reference-file-row').slideUp();
    });

    $('#reference-file-row').hide();

    $('#refSeqFileLoad').on('change', () => {

      //debugger;

      const file = this.commonService.session.files[0];   //this.files[0];
      let reader = new FileReader();
      reader.onloadend = (e: any) => {
        if (e.target.readyState === FileReader.DONE) {
          this.commonService.parseFASTA(e.target.result).then(nodes => {
            $('#refSeqID')
              .html(nodes.map((d, i) => `
                                <option value="${this.commonService.filterXSS(d.seq)}" ${i === 0 ? "selected" : ""}>${this.commonService.filterXSS(d.id)}</option>
                              `))
              .trigger('change');
          });
          $('label[for="refSeqFileLoad"]').text(this.commonService.filterXSS(file.name));
        }
      };
      reader.readAsText(file);
    });

    $('#refSeqID').html(`
          <option value="${this.commonService.HXB2.substr(2000, 2100)}" selected>Pol</option>
          <option value="${this.commonService.HXB2}">Complete</option>
        `).on('change', (e) => {

          //debugger;
          const target = e.target as HTMLInputElement | HTMLSelectElement | null;
          this.commonService.session.data.reference = target?.value ?? e.data;

        });

    $('#alignment-preview').on('click', () => {
      this.readFastas().then(data => {
        if (this.commonService.session.style.widgets['reference-source-first']) {

          //debugger;

          this.commonService.session.data.reference = ""; //nodes[0].seq;
        }
        if (this.commonService.session.style.widgets['reference-source-consensus']) {
          this.commonService.computeConsensus().then(consensus => this.commonService.session.data.reference = consensus);
        }
        this.updatePreview(data);
      });
    });

    const auditBlock = $('#audited-sequences');

    const logAudit = (parentContext, id, type) => {
      const match = auditBlock.find(`[data-id="${id}"]`);
      const button = $(`<button class="btn btn-warning btn-sm audit-exclude" data-id="${id}">Exclude</button>`).on('click', function () {
        const thi$ = $(this);
        const id = thi$.data('id');
        if (thi$.text() === 'Exclude') {
          parentContext.commonService.session.data.nodeExclusions.push(id);
          thi$.removeClass('btn-warning').addClass('btn-success').text('Include');
        } else {
          parentContext.commonService.session.data.nodeExclusions.splice(parentContext.commonService.session.data.nodeExclusions.indexOf(id), 1);
          thi$.removeClass('btn-success').addClass('btn-warning').text('Exclude');
        }
      });
      const row = $(`<div class="alert alert-warning w-100 d-flex justify-content-between" role="alert"><span>${id} appears to be ${type}.</span></div>`);
      row.append(button);
      auditBlock.append(row);
    };

    $('#audit-launcher').on('click', () => {
      this.readFastas().then(data => {
        const start = Date.now();
        const isGaps = /^-+$/;
        const isRNA = /^[ACGURYMKWSBDHVN-]+$/;
        const isAA = /^[ARNDCQEGHILKMFPSTWYVBZN]+$/;
        const isDNA = /^[ACGTRYMKWSBDHVN-]+$/;
        const isCIGAR = /^[0-9MIDNSHP=X]+$/;
        const isMalformed = /[^ACGTURYMKWSBDHVNQEILFPZX0-9-]+/;
        const checkEmpty = $('#audit-empty').is(':checked');
        const checkGaps = $('#audit-gaps').is(':checked');
        const checkRNA = $('#audit-RNA').is(':checked');
        const checkAA = $('#audit-amino-acids').is(':checked');
        const checkCIGAR = $('#audit-CIGAR').is(':checked');
        const checkMalformed = $('#audit-malformed').is(':checked');
        // const any = false;
        data.forEach(d => {
          const seq = d.seq, id = d.id;
          if (checkEmpty && seq === '') logAudit(this, id, 'empty');
          if (checkGaps && isGaps.test(seq)) logAudit(this, id, 'all gaps')
          if (checkRNA && isRNA.test(seq) && !isGaps.test(seq)) logAudit(this, id, 'RNA');
          if (checkAA && isAA.test(seq) && !isDNA.test(seq)) logAudit(this, id, 'amino acids');
          if (checkCIGAR && isCIGAR.test(seq)) logAudit(this, id, 'a CIGAR');
          if (checkMalformed && isMalformed.test(seq)) logAudit(this, id, 'malformed');
        });
        console.log('Sequence Auditing time:', (Date.now() - start).toLocaleString(), 'ms');
      });
    });

    $('#audit-toggle-all').on('click', () => {
      $('.audit-exclude').trigger('click');
    });

    $('#default-distance-metric').change((e) => {

      //debugger;

      const target = e.target as HTMLInputElement | HTMLSelectElement | null;
      const selectedMetric = String(target?.value ?? e.data ?? 'tn93').toLowerCase();
      const calculationMetric = this.commonService.normalizeDistanceMetric(selectedMetric);
      this.SelectedDefaultDistanceMetricVariable = selectedMetric;
      this.commonService.localStorageService.setItem('default-distance-metric', selectedMetric);
      $('#default-distance-metric').val(selectedMetric);
      console.log(selectedMetric);
      if (calculationMetric === 'snps') {
        $('#ambiguities-row').slideUp();
        $('#default-distance-threshold') //, #link-threshold')
          .attr('step', 1)
          .val(16);
        this.SelectedDefaultDistanceThresholdVariable = 16;
        this.commonService.session.style.widgets['link-threshold'] = 16;
        this.commonService.GlobalSettingsModel.SelectedLinkThresholdVariable = 16;
        console.log('default-distance-metric change file-plugin.component.ts snps');
        this.store.setLinkThreshold(16);
      } else {
        $('#ambiguities-row').slideDown();
        $('#default-distance-threshold') //, #link-threshold')
          .attr('step', 'any')
          .val(0.015);
        this.SelectedDefaultDistanceThresholdVariable = 0.015;
        this.commonService.session.style.widgets['link-threshold'] = 0.015;
        this.commonService.GlobalSettingsModel.SelectedLinkThresholdVariable = 0.015;
        console.log('default-distance-metric change file-plugin.component.ts tn93');
        this.store.setLinkThreshold(0.015);
      }
      this.commonService.session.style.widgets['default-distance-metric'] = calculationMetric;
      this.commonService.GlobalSettingsModel.SelectedDefaultDistanceMetricVariable = calculationMetric;
      this.refreshTemplateState();
    });

    let cachedLSV = "";
    this.commonService.localStorageService.getItem('default-distance-metric', (result) => {
      cachedLSV = result;

      if (cachedLSV) {
        $('#default-distance-metric').val(cachedLSV).trigger('change');
      }
    });



    $('#ambiguity-resolution-strategy').on('change', (e) => {

      //debugger;

      const target = e.target as HTMLInputElement | HTMLSelectElement | null;
      const v = target?.value ?? e.data;
      this.commonService.session.style.widgets['ambiguity-resolution-strategy'] = v;
      if (v === 'HIVTRACE-G') {
        $('#ambiguity-threshold-row').slideDown();
      } else {
        $('#ambiguity-threshold-row').slideUp();
      }
    }).change();

    $('#ambiguity-threshold').on('change', (e) => {

      //debugger;

      const target = e.target as HTMLInputElement | HTMLSelectElement | null;
      const v = parseFloat(String(target?.value ?? e.data));
      this.commonService.session.style.widgets['ambiguity-threshold'] = v;
    });

    $('#default-view')
      .on('change', (e) => {

        //debugger;

        const target = e.target as HTMLInputElement | HTMLSelectElement | null;
        const v = this.setDefaultView(target?.value ?? e.data);
        $(target).val(v);
        this.refreshTemplateState();
      })
      .val(this.setDefaultView(this.commonService.session.style.widgets['default-view'], false));

    this.commonService.localStorageService.getItem('default-view', (_err, result) => {
      const v = this.setDefaultView(result ?? this.commonService.session.style.widgets['default-view'], Boolean(result));
      $('#default-view').val(v);
      this.refreshTemplateState();
    });

    // $.getJSON("../assets/outbreak.microbetrace", (window as any).context.commonService.applySession);
    // Use this when building production (.ie gh-pages branch)
    if (!this.auspiceUrlVal) {
      this.auspiceUrlVal = this.commonService.getURL();
    }

    const skipDemoSession = new URL(window.location.href).searchParams.get('skipDemoSession') === '1';
    const hasLocalSessionLink = new URL(window.location.href).searchParams.has('localSession');
    const hasPendingHandoff = this.embedHandoffService.hasPendingHandoffInUrl();

    if (skipDemoSession || hasPendingHandoff || hasLocalSessionLink) {
      this.commonService.session.network.initialLoad = true;
    }

    if (hasPendingHandoff) {
      this.loadPendingEmbedHandoff();
    }

    if(!this.commonService.session.network.initialLoad && !this.auspiceUrlVal && this.commonService.session.data.nodes.length === 0) {
      console.log('launching outbreak');
      const defaultLoadGeneration = this.commonService.getDataLoadGeneration();

      $.getJSON("COVID_DummySession.microbetrace").then((defaultSession) => {
        if (
          !this.commonService.isCurrentDataLoad(defaultLoadGeneration) ||
          this.commonService.session.network.initialLoad ||
          this.commonService.session.data.nodes.length > 0
        ) {
          return;
        }

        this.commonService.applySession(defaultSession).then(() => {
          this.populateTable();
        });
        this.commonService.session.network.launched = true;
        this.commonService.session.network.initialLoad = true;
      });

    }

    setTimeout(() => {
      if (this.commonService.session.files?.length) {
        this.populateTable();
      } else {
        this.refreshTemplateState();
      }
    });

    // console.log('session: ', this.commonService?.session?.files, this.commonService.session.files.length);
  }

  private setDefaultDistanceControls(metric: 'snps' | 'tn93', threshold: number): void {
    this.commonService.session.style.widgets['default-distance-metric'] = metric;
    this.commonService.session.style.widgets['link-threshold'] = threshold;
    this.SelectedDefaultDistanceMetricVariable = metric;
    this.SelectedDefaultDistanceThresholdVariable = String(threshold);
    this.store.updatecurrentThresholdStepSize(metric);
    this.commonService.GlobalSettingsModel.SelectedDistanceMetricVariable = metric;
    this.commonService.GlobalSettingsModel.SelectedLinkThresholdVariable = threshold;
    $('#default-distance-metric').val(metric);
    $('#default-distance-threshold').attr('step', this.getDefaultDistanceThresholdInputStep()).val(threshold);

    const microbeTrace = this.commonService.visuals?.microbeTrace;
    if (microbeTrace) {
      microbeTrace.SelectedDistanceMetricVariable = metric;
      microbeTrace.metric = metric;
      microbeTrace.SelectedLinkThresholdVariable = threshold;
      microbeTrace.threshold = String(threshold);
      microbeTrace.syncThresholdDisplayFromStoredValue?.();
    }
  }

  private applyEmbedLaunchOptions(launch: EmbedLaunchOptionsV1 | undefined, metadataDatasetName?: string): void {
    const widgets = this.commonService.session.style.widgets;
    const datasetName = launch?.datasetName ?? metadataDatasetName;

    if (datasetName || launch?.networkDistanceSource) {
      const meta = this.commonService.session.meta as any;
      meta.partnerEmbed = {
        ...(meta.partnerEmbed || {}),
        ...(datasetName ? { datasetName } : {}),
        ...(launch?.networkDistanceSource ? { networkDistanceSource: launch.networkDistanceSource } : {}),
      };
    }

    if (!launch) {
      return;
    }

    if (launch.distanceMetric || typeof launch.linkThreshold === 'number') {
      const selectedMetric = launch.distanceMetric ?? String(widgets['default-distance-metric'] ?? 'snps').toLowerCase();
      const metric = selectedMetric === 'tn93' ? 'tn93' : 'snps';
      const currentThreshold = Number(widgets['link-threshold']);
      const defaultThreshold = Number.isFinite(currentThreshold) ? currentThreshold : (metric === 'tn93' ? 0.015 : 16);
      const threshold = launch.linkThreshold ?? (launch.distanceMetric ? (metric === 'tn93' ? 0.015 : 16) : defaultThreshold);

      this.setDefaultDistanceControls(metric, threshold);
    }

    if (launch?.defaultView) {
      this.setDefaultView(launch.defaultView, false);
    }

    if (launch?.ambiguityStrategy) {
      widgets['ambiguity-resolution-strategy'] = launch.ambiguityStrategy;
      this.SelectedAmbiguityResolutionStrategyVariable = launch.ambiguityStrategy;
      $('#ambiguity-resolution-strategy').val(launch.ambiguityStrategy);
    }

    if (typeof launch?.ambiguityThreshold === 'number') {
      widgets['ambiguity-threshold'] = launch.ambiguityThreshold;
      this.SelectedAmbiguityThresholdVariable = launch.ambiguityThreshold;
      $('#ambiguity-threshold').val(launch.ambiguityThreshold);
    }

    const globalSettings = launch?.globalSettings;
    if (globalSettings) {
      if (globalSettings.nodeColorBy) {
        widgets['node-color-variable'] = globalSettings.nodeColorBy;
      }
      if (globalSettings.linkColorBy) {
        widgets['link-color-variable'] = globalSettings.linkColorBy;
      }
      if (globalSettings.nodeColorScale && globalSettings.nodeColorBy) {
        this.applyEmbedVariableColorScale('node', globalSettings.nodeColorBy, globalSettings.nodeColorScale);
      }
      if (globalSettings.linkColorScale && globalSettings.linkColorBy) {
        this.applyEmbedVariableColorScale('link', globalSettings.linkColorBy, globalSettings.linkColorScale);
      }
      if (globalSettings.nodeShapeBy) {
        widgets['node-symbol-variable'] = globalSettings.nodeShapeBy;
      }
      if (globalSettings.nodeColor) {
        widgets['node-color'] = globalSettings.nodeColor;
      }
      if (globalSettings.linkColor) {
        widgets['link-color'] = globalSettings.linkColor;
      }
      if (globalSettings.nodeShape) {
        widgets['node-symbol'] = globalSettings.nodeShape;
      }
      if (globalSettings.selectedColor) {
        widgets['selected-color'] = globalSettings.selectedColor;
        widgets['selected-node-stroke-color'] = globalSettings.selectedColor;
        widgets['selected-color-contrast'] = this.commonService.contrastColor(globalSettings.selectedColor);
      }
      if (typeof globalSettings.clusterMinimumSize === 'number') {
        widgets['cluster-minimum-size'] = globalSettings.clusterMinimumSize;
      }
      if (globalSettings.backgroundColor) {
        widgets['background-color'] = globalSettings.backgroundColor;
        widgets['background-color-contrast'] = this.commonService.contrastColor(globalSettings.backgroundColor);
      }
      if (globalSettings.tn93DistanceDisplayFormat) {
        widgets['tn93-distance-display-format'] = globalSettings.tn93DistanceDisplayFormat;
      }
    }

    this.syncFileSettingsControlsFromWidgets();
    this.syncGlobalSettingsModelFromWidgets();

    const microbeTrace = this.commonService.visuals?.microbeTrace as any;
    if (microbeTrace) {
      microbeTrace.SelectedColorNodesByVariable = widgets['node-color-variable'] ?? 'None';
      microbeTrace.SelectedColorLinksByVariable = widgets['link-color-variable'] ?? 'origin';
      microbeTrace.SelectedNodeSymbolVariable = widgets['node-symbol-variable'] ?? 'None';
      microbeTrace.SelectedClusterMinimumSizeVariable = widgets['cluster-minimum-size'] ?? 1;
      microbeTrace.SelectedNodeColorVariable = widgets['node-color'] ?? '#1f77b4';
      microbeTrace.SelectedLinkColorVariable = widgets['link-color'] ?? '#a6cee3';
      microbeTrace.SelectedColorVariable = widgets['selected-color'] ?? '#ff8300';
      microbeTrace.SelectedBackgroundColorVariable = widgets['background-color'] ?? '#ffffff';
      microbeTrace.SelectedTN93DistanceDisplayFormatVariable = widgets['tn93-distance-display-format'] ?? 'decimal';
      microbeTrace.SelectedDistanceMetricVariable = widgets['default-distance-metric'] ?? 'snps';
      microbeTrace.metric = microbeTrace.SelectedDistanceMetricVariable;
      microbeTrace.SelectedLinkThresholdVariable = widgets['link-threshold'] ?? 16;
      microbeTrace.threshold = String(microbeTrace.SelectedLinkThresholdVariable);
      microbeTrace.syncThresholdDisplayFromStoredValue?.();
      microbeTrace.cdref?.markForCheck?.();
    }
  }

  private getNetworkDistanceSource(): NonNullable<EmbedLaunchOptionsV1['networkDistanceSource']> {
    const source = (this.commonService.session.meta as any)?.partnerEmbed?.networkDistanceSource;
    return source === 'sequences' || source === 'links' || source === 'newick' ? source : 'auto';
  }

  private shouldUseNetworkDistanceSource(source: Exclude<NonNullable<EmbedLaunchOptionsV1['networkDistanceSource']>, 'auto'>): boolean {
    const selectedSource = this.getNetworkDistanceSource();
    return selectedSource === 'auto' || selectedSource === source;
  }

  private applyEmbedVariableColorScale(
    target: 'node' | 'link',
    field: string,
    scale: EmbedVariableColorScaleV1
  ): void {
    const current = this.commonService.getVariableColorScaleConfig(target, field);
    this.commonService.setVariableColorScaleConfig(target, field, {
      mode: scale.mode,
      domain: scale.domain
        ? { kind: 'custom', min: scale.domain.min, max: scale.domain.max }
        : { kind: 'auto' },
      stops: scale.stops?.map(stop => ({ ...stop })),
      missingColor: scale.missingColor ?? current.missingColor,
    });
  }

  private applyPendingEmbedLaunchOptions(finalize = false): void {
    const pending = this.pendingEmbedLaunchOptions;

    if (!pending) {
      return;
    }

    if (finalize) {
      this.pendingEmbedLaunchOptions = null;
    }
    this.applyEmbedLaunchOptions(pending.launch, pending.metadataDatasetName);

    if (finalize && pending.launch?.mapSettings) {
      applyEmbedMapSettingsToWidgets(this.commonService.session.style.widgets, pending.launch.mapSettings);
      this.commonService.visuals?.gisMap?.applyStyleFileSettings?.();
    }
  }

  private applyPatristicDistanceDefaults(maxDistance: number): number {
    const configuredThreshold = parseFloat(
      `${this.commonService.session.style.widgets['link-threshold'] ?? this.SelectedDefaultDistanceThresholdVariable}`
    );
    const configuredMetric = String(
      this.commonService.session.style.widgets['default-distance-metric'] ?? this.SelectedDefaultDistanceMetricVariable
    ).toLowerCase();
    const finiteConfiguredThreshold = Number.isFinite(configuredThreshold) ? configuredThreshold : undefined;

    if (Number.isFinite(maxDistance) && maxDistance > 0 && maxDistance <= 1) {
      const threshold = finiteConfiguredThreshold !== undefined && finiteConfiguredThreshold < 1
        ? finiteConfiguredThreshold
        : 0.015;
      this.setDefaultDistanceControls('tn93', threshold);
      return threshold;
    }

    if (maxDistance > 1 || configuredMetric === 'snps') {
      const threshold = finiteConfiguredThreshold !== undefined && finiteConfiguredThreshold >= 1
        ? finiteConfiguredThreshold
        : 16;
      this.setDefaultDistanceControls('snps', threshold);
      return threshold;
    }

    const threshold = finiteConfiguredThreshold !== undefined ? finiteConfiguredThreshold : 0.015;
    this.setDefaultDistanceControls('tn93', threshold);
    return threshold;
  }

  private async loadPendingEmbedHandoff() {
    this.isLoadingFiles = true;
    this.handoffError = null;
    this.dismissWelcomeOverlay();
    this.cdr.markForCheck();

    const result = await this.embedHandoffService.consumePendingHandoffFromUrl();
    this.embedHandoffService.clearHandoffQueryParams();

    if (result.status === 'none') {
      this.isLoadingFiles = false;
      this.cdr.markForCheck();
      return;
    }

    if (result.status === 'error') {
      this.isLoadingFiles = false;
      this.handoffError = result.message;
      this.cdr.markForCheck();
      return;
    }

    this.removeAllFiles();
    this.commonService.visuals.microbeTrace?.resetKeyTablesForNewDataset();
    result.files.forEach((file: ImportedEmbedFile) => {
      this.commonService.session.files.push(file);
      this.addToTable(file);
    });

    this.pendingEmbedLaunchOptions = {
      launch: result.handoff.launch,
      metadataDatasetName: result.handoff.metadata?.datasetName,
    };

    try {
      this.applyEmbedLaunchOptions(result.handoff.launch, result.handoff.metadata?.datasetName);
    } catch (error) {
      this.pendingEmbedLaunchOptions = null;
      this.isLoadingFiles = false;
      this.handoffError = error instanceof Error ? error.message : 'Unable to apply the partner handoff launch options.';
      this.cdr.markForCheck();
      return;
    }

    this.isLoadingFiles = false;
    this.commonService.session.network.initialLoad = true;
    this.cdr.markForCheck();

    setTimeout(() => {
      this.launchClick({ embedHandoff: true });
    }, 100);
  }

  private dismissWelcomeOverlay() {
    const overlay = $('#overlay');
    overlay.addClass('overlay-hidden').css('pointer-events', 'none');
    overlay.find('.dnd-input').css('pointer-events', 'none');
    overlay.stop(true, true).fadeOut('fast');
    $('.ui-tabview-nav').stop(true, true).fadeTo('fast', 1);
    $('.m-portlet').stop(true, true).fadeTo('fast', 1);
  }

  ngOnDestroy() {
    console.log('---files-plugin.component.ts ngOnDestroy');

    this.destroy$.next();
    this.destroy$.complete();
    //unsubscribe on destroy of files tab
    // this.eventEmitterService.subsVar = this.eventEmitterService.    
    // invokeFirstComponentFunction.subscribe((name:string) => {    
    //   this.processFile();    
    // });   
    this.eventEmitterService.invokeFirstComponentFunction.unsubscribe();
    this.store.setNewSession(false);
    this.store.setStyleFileApplied();  
    this.store.setFP_removeFiles(false);
    this.loadViewSubscription?.unsubscribe();

  }

  /**
   * For each file in commonService.session.files, addToTable(file)
   */
  public populateTable() {  
    this.fileTableRows = [];

    let files = cloneDeep(this.commonService.session.files);
    if (this.commonService.debugMode) {
      console.log('---  Populate TABLE Row Files 2: ', files);
      console.log('--- files table 2 : ', this.fileTableRows);
    }

    if(files && files.length > 0) {
      if (this.commonService.debugMode) {
        console.log('--- Populate for: ', files);
      }
      for(let i = 0; i < files.length; i++) {
        this.addToTable(files[i], { predictFields: false });
      }

      if (this.commonService.debugMode) {
        console.log('--- GetFile Content Populate TABLE End: ', this.fileTableRows);
      }

    } 

    this.refreshTemplateState();

  }
  
  /**
   * Toggles the value of multiple variables associated with sequence setting audit including:
   * SelectedAuditEmptyVariable, SelectedAuditGapsVariable, SelectedAuditRNAVariable, 
   * SelectedAuditAminoAcidsVariable, SelectedAuditCIGARVariable, SelectedAuditMalformedVariable
   */
  toglleAll() {

    this.SelectedAuditEmptyVariable = !this.SelectedAuditEmptyVariable;
    this.SelectedAuditGapsVariable = !this.SelectedAuditGapsVariable;
    this.SelectedAuditRNAVariable = !this.SelectedAuditRNAVariable;
    this.SelectedAuditAminoAcidsVariable = !this.SelectedAuditAminoAcidsVariable;
    this.SelectedAuditCIGARVariable = !this.SelectedAuditCIGARVariable;
    this.SelectedAuditMalformedVariable = !this.SelectedAuditMalformedVariable;
  }

  /**
   * XXXXX
   */
  run() {

  }

  /**
   * Updates isDataAvaible variable based on if any nodes under commonService.session.data
   * 
   * XXXXX not used XXXXX
   */
  InitView() {
    this.IsDataAvailable = (this.commonService.session.data.nodes.length === 0 ? false : true);
  }

  /**
   * @returns {string} "state is here"
   */
  handleContainerStateRequestEvent(): string | undefined {
    return "state is here";
  }

  /**
   * Updated default-view widget and localStorageService
   */
  changeDefaultView(e) {
    this.setDefaultView(e.target.value);
  }

  /**
   * Opens/Closes the settings window
   */
  openSettings() {
    this.displayFileSettings = !this.displayFileSettings;
  }


  /**
   * Opens/Closes Sequence Controls modal/dialog box
   */
  showSequenceSettings() {
    this.displaySequenceSettings = !this.displaySequenceSettings;
  }

  /**
   * Sets commonService.session.messages and this.messages to empty arrays []. Clears and closes loading-information modal.
   * Emits a LoadDefaultVisualizationEvent.
   * @param e 
   */
  loadDefaultVisualization(e: string) {

    console.log('---loadDefaultVisualization Called - stop loading modal');

      this.setLaunchButtonsDisabled(false, true);

      this.displayloadingInformationModal = false;

    console.log('---loadDefaultVisualization End - Lodi');

    this.LoadDefaultVisualizationEvent.emit(e);
  }

  /**
   * Adds msg to this.messages and commonService.session.messages. 
   * Updates messages on loading-information modal based on commonService.session.message
   * @param {string} msg message to add to messages arrays 
   */
  showMessage(msg: string) {

    this.store.setLoadingMessageUpdated(msg);
  }

  showNetworkImportWarnings(fileName: string, warnings: string[]) {
    if (!warnings.length) {
      return;
    }

    this.pendingNetworkImportWarnings.push(...warnings.map(warning => `${fileName}: ${warning}`));
  }

  showGraphMLWarnings(fileName: string, warnings: string[]) {
    this.showNetworkImportWarnings(fileName, warnings);
  }

  flushNetworkImportWarnings() {
    if (!this.pendingNetworkImportWarnings.length) {
      return;
    }

    const warnings = [...this.pendingNetworkImportWarnings];
    this.pendingNetworkImportWarnings = [];

    const microbeTrace = this.commonService.visuals.microbeTrace;
    if (microbeTrace?.openNetworkImportWarnings) {
      microbeTrace.openNetworkImportWarnings(warnings);
      return;
    }
    if (microbeTrace?.openGraphMLImportWarnings) {
      microbeTrace.openGraphMLImportWarnings(warnings);
      return;
    }

    warnings.forEach(warning => this.showMessage(warning));
  }

  flushGraphMLWarnings() {
    this.flushNetworkImportWarnings();
  }

  private addNewickImportWarning(fileName: string, normalizedBranchCount: number): void {
    if (normalizedBranchCount <= 0) {
      return;
    }

    const branchLabel = normalizedBranchCount === 1 ? 'branch length' : 'branch lengths';
    const pronoun = normalizedBranchCount === 1 ? 'it' : 'them';
    this.pendingNewickImportWarnings.push(
      `MicrobeTrace found ${normalizedBranchCount} negative ${branchLabel} in ${fileName} and set ${pronoun} to zero before processing.`,
    );
  }

  private flushNewickImportWarnings(): void {
    if (!this.pendingNewickImportWarnings.length) {
      return;
    }

    const warnings = [...this.pendingNewickImportWarnings];
    this.pendingNewickImportWarnings = [];

    const microbeTrace = this.commonService.visuals.microbeTrace;
    if (microbeTrace?.openNewickImportWarnings) {
      microbeTrace.openNewickImportWarnings(warnings);
      return;
    }

    warnings.forEach(warning => this.showMessage(warning));
  }

  private getNewickImportErrorMessage(error: unknown): string {
    const detail = error instanceof Error ? error.message : String(error || 'Unknown Newick processing error.');
    if (/duplicate leaf name/i.test(detail)) {
      return DUPLICATE_NEWICK_ERROR_MESSAGE;
    }

    return `Unable to process NWK: ${detail}`;
  }

  private stopNewickLoad(loadGeneration: number, error: unknown): void {
    if (!this.commonService.isCurrentDataLoad(loadGeneration)) {
      return;
    }

    console.error('Newick patristic worker error:', error);

    // Invalidate every callback belonging to this launch before clearing any
    // partial graph state. A corrected file can then be launched cleanly.
    this.commonService.beginDataLoad();
    clearTimeout(this.commonService.temp.messageTimeout);
    this.commonService.temp.messageTimeout = null;
    this.workerComputeService.terminatePatristicWorker();
    this.commonService.resetData();
    this.commonService.session.network.isFullyLoaded = false;
    this.smartLaunchRequested = false;
    this.pendingNetworkImportWarnings = [];
    this.pendingNewickImportWarnings = [];
    this.store.setLoadingMessageUpdated('');
    this.setLaunchButtonsDisabled(false, true);

    const message = this.getNewickImportErrorMessage(error);
    const microbeTrace = this.commonService.visuals.microbeTrace;
    if (microbeTrace?.openNewickImportError) {
      microbeTrace.openNewickImportError(message);
      return;
    }

    this.showMessage(message);
  }
  

  /**
   * Resets the value of session.data and temp.trees. Retains current settings by default,
   * or resets all settings when requested by the Files tab reset update action.
   * Calls creatLaunchSequences to process the data files loaded.
   */
  launchClick(options: { resetSettings?: boolean; smartThreshold?: boolean; embedHandoff?: boolean } = {}) {

    this.smartLaunchRequested = this.smartLaunchEnabled && options.smartThreshold === true;

    if (!options.embedHandoff) {
      this.pendingEmbedLaunchOptions = null;
    }

     // Set to false to indicate that the network is not fully loaded  as new network is launching
     const loadGeneration = this.commonService.beginDataLoad();
     const wasAlreadyLaunched = this.commonService.session.network.launched;
     this.commonService.session.network.isFullyLoaded = false;
     
    // launching new network, so set network rendered to false to start loading modal
    this.store.setNetworkRendered(false);
    this.store.setNetworkUpdated(false);
    this.store.setSettingsLoaded(false);

    if (!wasAlreadyLaunched) {
      this.commonService.updateLegacyNodeSymbols();
    }

    const rawThresholdOnLaunch = parseFloat(String(
      $('#default-distance-threshold').val() ??
      this.SelectedDefaultDistanceThresholdVariable ??
      this.commonService.session.style.widgets["link-threshold"]
    ));
    const selectedMetricOnLaunch = String(
      $('#default-distance-metric').val() ??
      this.SelectedDefaultDistanceMetricVariable ??
      this.commonService.session.style.widgets["default-distance-metric"]
    ).toLowerCase();
    const metricOnLaunch = this.commonService.normalizeDistanceMetric(selectedMetricOnLaunch);
    const thresholdOnLaunch = this.commonService.normalizeDistanceThresholdValue(
      rawThresholdOnLaunch,
      'distance',
      undefined,
      metricOnLaunch
    );
    const ambiguityOnLaunch = String(
      $('#ambiguity-resolution-strategy').val() ??
      this.SelectedAmbiguityResolutionStrategyVariable ??
      this.commonService.session.style.widgets["ambiguity-resolution-strategy"]
    );
    const ambiguityThresholdOnLaunch = parseFloat(String(
      $('#ambiguity-threshold').val() ??
      this.SelectedAmbiguityThresholdVariable ??
      this.commonService.session.style.widgets["ambiguity-threshold"]
    ));
    const minimumOverlapOnLaunch = Math.max(0, Math.floor(parseFloat(String(
      $('#tn93-minimum-overlap').val() ??
      this.SelectedTn93MinimumOverlapVariable ??
      this.commonService.session.style.widgets["tn93-minimum-overlap"] ??
      100
    ))));
    const configuredViewOnLaunch = this.normalizeDefaultView(
      $('#default-view').val() ??
      this.SelectedDefaultViewVariable ??
      this.commonService.session.style.widgets["default-view"]
    );
    const isAllelicTreeLaunch = this.commonService.session.files.some(file => file.format === 'allele');
    const viewOnLaunch = isAllelicTreeLaunch
      ? 'Allelic Tree'
      : configuredViewOnLaunch;

    if (options.resetSettings) {
      this.resetSettingsForLaunch();
    }

    // The allelic workspace owns its metadata legend and styling controls, so
    // the general network key tables would only consume canvas space at launch.
    // Users can still open/dock those tables later from another compatible view.
    if (isAllelicTreeLaunch) {
      this.commonService.visuals?.microbeTrace?.resetKeyTablesForNewDataset?.('Hide');
    }


    console.log('launch click');
    this.commonService.resetData();
    this.allelicTreeSessionService.setAnalysis(null);
    this.commonService.session.meta.smartLaunchRecommendation = null;
    this.commonService.session.network.launched = true;
    this.refreshTemplateState();
    if (wasAlreadyLaunched) {
      console.log('launch click launched ', wasAlreadyLaunched);
    } else {
      console.log('launch click not launched ', wasAlreadyLaunched);
    }

    this.SelectedDefaultDistanceMetricVariable = selectedMetricOnLaunch;
    this.commonService.session.style.widgets["default-distance-metric"] = metricOnLaunch;
    this.SelectedAmbiguityResolutionStrategyVariable = ambiguityOnLaunch;
    this.commonService.session.style.widgets["ambiguity-resolution-strategy"] = ambiguityOnLaunch;
    this.SelectedAmbiguityThresholdVariable = ambiguityThresholdOnLaunch;
    this.commonService.session.style.widgets["ambiguity-threshold"] = ambiguityThresholdOnLaunch;
    this.SelectedTn93MinimumOverlapVariable = Number.isFinite(minimumOverlapOnLaunch)
      ? minimumOverlapOnLaunch
      : 100;
    this.commonService.session.style.widgets["tn93-minimum-overlap"] = this.SelectedTn93MinimumOverlapVariable;
    this.SelectedDefaultViewVariable = configuredViewOnLaunch;
    this.commonService.session.style.widgets["default-view"] = viewOnLaunch;
    this.commonService.GlobalSettingsModel.SelectedDistanceMetricVariable = metricOnLaunch;
    this.store.setMetricChanged(metricOnLaunch);
    this.store.updatecurrentThresholdStepSize(metricOnLaunch);

    this.SelectedDefaultDistanceThresholdVariable = thresholdOnLaunch;
    this.commonService.session.style.widgets["link-threshold"] = thresholdOnLaunch;
    this.commonService.GlobalSettingsModel.SelectedLinkThresholdVariable = thresholdOnLaunch;
    this.store.setLinkThreshold(thresholdOnLaunch);

    this.commonService.session.messages = [];
    this.messages = [];
    this.pendingNetworkImportWarnings = [];
    this.pendingNewickImportWarnings = [];

    if (this.commonService.debugMode) {
      console.log('session files', this.commonService.session.files);
    }

    // this.displayloadingInformationModal = true;

    this.showMessage("Starting...");

    setTimeout(() => {
      if (!this.commonService.isCurrentDataLoad(loadGeneration)) {
        return;
      }

      // Process the data files loaded.
      this.creatLaunchSequences(loadGeneration);
    }, 1000);
  }

  /**
   * Processes all files in following order (auspice, newick, matrix, link, node, MAPLE, FASTA).
   * Adds/Updates nodes and links. After processing all files, calls processData.
   */
  private getAllelicProfileText(file: any): string {
    const extension = String(file?.extension ?? file?.name?.split('.').pop() ?? '').toLowerCase();
    if (extension === 'xls' || extension === 'xlsx') {
      const workbook = XLSX.read(file.contents, { type: 'array', cellDates: false, raw: true });
      return XLSX.utils.sheet_to_csv(workbook.Sheets[workbook.SheetNames[0]]);
    }
    if (extension === 'json') {
      const data = typeof file.contents === 'string' ? JSON.parse(file.contents) : file.contents;
      return Papa.unparse(Array.isArray(data) ? data : [data]);
    }
    if (typeof file.contents !== 'string') {
      throw new Error('Allele profiles must be provided as CSV, TSV, Excel, or tabular JSON data.');
    }
    return file.contents;
  }

  private parseAllelicMissingTokens(value: string): string[] {
    const tokens = value.split(',').map(token => token.trim());
    if (value.trim().startsWith(',')) tokens.unshift('');
    const normalized = tokens.map(token => token.toLocaleUpperCase());
    if (!normalized.includes('')) tokens.unshift('');
    return tokens.filter((token, index, values) => values.indexOf(token) === index);
  }

  private getAllelicFileConfiguration(file: any, row?: FileTableRow): AllelicFileConfiguration {
    const saved = file?.allelicTreeConfiguration as Partial<AllelicFileConfiguration> | undefined;
    const headers = row?.headers ?? this.fileTableRows.find(candidate => candidate.file === file)?.headers ?? [];
    const sampleIdColumn = String(saved?.sampleIdColumn || file?.field1 || headers[0] || '');
    const locusColumns = (saved?.locusColumns?.length
      ? saved.locusColumns
      : headers.filter(header => header !== sampleIdColumn))
      .filter(column => column && column !== sampleIdColumn && (!headers.length || headers.includes(column)));
    const minimumComparableFraction = Number(saved?.minimumComparableFraction);
    return {
      version: 1,
      sampleIdColumn,
      locusColumns,
      missingTokens: saved?.missingTokens?.length ? [...saved.missingTokens] : [...DEFAULT_ALLELIC_MISSING_TOKENS],
      distanceMethod: saved?.distanceMethod === 'normalized-mismatch' ? 'normalized-mismatch' : 'mismatch-count',
      minimumComparableFraction: Number.isFinite(minimumComparableFraction)
        ? Math.max(0, Math.min(1, minimumComparableFraction))
        : 0.8,
    };
  }

  private buildAllelicFileConfiguration(): AllelicFileConfiguration {
    return {
      version: 1,
      sampleIdColumn: this.allelicSampleIdColumn,
      locusColumns: [...this.allelicLocusColumns],
      missingTokens: this.parseAllelicMissingTokens(this.allelicMissingTokensText),
      distanceMethod: this.allelicDistanceMethod,
      minimumComparableFraction: Math.max(0, Math.min(100, Number(this.allelicMinimumComparablePercent) || 0)) / 100,
    };
  }

  get allelicAvailableLocusColumns(): string[] {
    return (this.allelicConfigurationRow?.headers ?? []).filter(header => header !== this.allelicSampleIdColumn);
  }

  refreshAllelicImportPreview(): void {
    const row = this.allelicConfigurationRow;
    if (!row) {
      this.allelicImportPreview = null;
      return;
    }
    const parsed = Papa.parse<Record<string, unknown>>(this.getAllelicProfileText(row.file), {
      header: true,
      skipEmptyLines: 'greedy',
    });
    const missingTokens = new Set(this.parseAllelicMissingTokens(this.allelicMissingTokensText)
      .map(token => token.toLocaleLowerCase()));
    const seenIds = new Set<string>();
    const duplicateIds = new Set<string>();
    const profileKeys = new Set<string>();
    let missingIdCount = 0;
    let missingCellCount = 0;
    parsed.data.forEach(record => {
      const sampleId = String(record?.[this.allelicSampleIdColumn] ?? '').trim();
      if (!sampleId) missingIdCount++;
      else if (seenIds.has(sampleId)) duplicateIds.add(sampleId);
      else seenIds.add(sampleId);
      const profile = this.allelicLocusColumns.map(column => {
        const value = String(record?.[column] ?? '').trim();
        if (missingTokens.has(value.toLocaleLowerCase())) {
          missingCellCount++;
          return null;
        }
        return value;
      });
      profileKeys.add(JSON.stringify(profile));
    });
    const totalCells = parsed.data.length * this.allelicLocusColumns.length;
    this.allelicImportPreview = {
      sampleCount: parsed.data.length,
      locusCount: this.allelicLocusColumns.length,
      uniqueProfileCount: profileKeys.size,
      missingCellCount,
      missingCellFraction: totalCells > 0 ? missingCellCount / totalCells : 0,
      missingIdCount,
      duplicateIds: Array.from(duplicateIds).sort(),
    };
  }

  private getAllelicLocusColumns(file: any): string[] {
    const saved = file?.allelicTreeConfiguration as AllelicFileConfiguration | undefined;
    if (saved?.locusColumns?.length) {
      return saved.locusColumns.filter(column => column !== file.field1);
    }
    const row = this.fileTableRows.find(candidate => candidate.file === file || candidate.fileName === file.name);
    if (row?.headers?.length) {
      return row.headers.filter(header => header && header !== file.field1);
    }
    const parsed = Papa.parse(this.getAllelicProfileText(file), { header: true, preview: 1 });
    return (parsed.meta.fields ?? []).map(header => String(header).trim()).filter(header => header && header !== file.field1);
  }

  creatLaunchSequences(loadGeneration: number = this.commonService.getDataLoadGeneration()) {
    const isCurrentLoad = () => this.commonService.isCurrentDataLoad(loadGeneration);
    if (!isCurrentLoad()) {
      return;
    }

    this.commonService.session.meta.startTime = Date.now();
    this.setLaunchButtonsDisabled(true);

    // $('#loading-information').html('');
    this.commonService.temp.messageTimeout = setTimeout(() => {
      $('#loadCancelButton').slideDown();
      // abp.notify.warn('If you stare long enough, you can reverse the DNA Molecule\'s spin direction');
    }, 20000);
    const nFiles = this.commonService.session.files.length - 1;
    const check = nFiles > 0;

    // GeoJSON location files are merged in processData() after node-producing inputs
    // have populated session.data.nodes.
    const hierarchy = ['geojson', 'auspice', 'newick', 'matrix', 'network', 'graphml', 'link', 'node', 'maple', 'fasta', 'allele'];
    this.commonService.session.files.sort((a, b) => hierarchy.indexOf(a.format) - hierarchy.indexOf(b.format));


    this.commonService.session.meta.anySequences = this.commonService.session.files.some(file => (
      file.format === "fasta" || file.format === "maple" ||
      (file.format === "node" && !!file.field2 && file.field2 !== "None")
    ));

    this.commonService.session.files.forEach((file, fileNum) => {
      if (!isCurrentLoad()) return;

      const start = Date.now();
      const origin = [file.name];
      if (file.format === 'auspice') {
        this.showMessage(`Parsing ${file.name} as Auspice...`);
        // this.commonService.localStorageService.setItem('default-view', 'phylogenetic-tree');
        // this.commonService.localStorageService.setItem('default-distance-metric', 'SNPs');
        this.commonService.applyAuspice(file.contents).then(async auspiceData => {
          if (!isCurrentLoad()) return 0;

          const files = this.commonService.session.files.slice();
          this.commonService.clearData();
          this.commonService.session.files = files;
          this.commonService.setAuspiceMapData(auspiceData['mapData']);

          console.log(auspiceData["tree"]["children"][0]);
          // This is a bizarre line, but I need to check if the div values are more or less than one. The first one is always zero, so we need to go to the second one
          if(auspiceData["tree"]["children"][0]["data"]["div"] > 0 && auspiceData["tree"]["children"][0]["data"]["div"] < 1){
            this.commonService.session.style.widgets['default-distance-metric'] = 'tn93';
            this.SelectedDefaultDistanceMetricVariable = 'tn93';
            this.onDistanceMetricChange('tn93');
            this.store.setMetricChanged('tn93');
            this.commonService.GlobalSettingsModel.SelectedDistanceMetricVariable = 'tn93';
            $('#default-distance-metric').val('tn93').trigger('change');
            $('#default-distance-threshold').attr('step', 'any').val(0.015).trigger('change');
            this.commonService.session.style.widgets['link-threshold'] = 0.015;
            this.SelectedDefaultDistanceThresholdVariable = '0.015';
            this.onLinkThresholdChange('0.015');
            this.commonService.GlobalSettingsModel.SelectedLinkThresholdVariable = 0.015;
          } else {
            this.commonService.session.style.widgets['default-distance-metric'] = 'snps';
            this.store.setMetricChanged('snps');
            this.SelectedDefaultDistanceMetricVariable = 'snps';
            this.onDistanceMetricChange('snps');
            this.commonService.GlobalSettingsModel.SelectedDistanceMetricVariable = 'snps';
            $('#default-distance-metric').val('SNPs').trigger('change');
            $('#default-distance-threshold').attr('step', 1).val(16).trigger('change');
            this.commonService.session.style.widgets['link-threshold'] = 16;
            this.SelectedDefaultDistanceThresholdVariable = '16';
            this.onLinkThresholdChange('16');
            this.commonService.GlobalSettingsModel.SelectedLinkThresholdVariable = 16;
          }
          this.applyPendingEmbedLaunchOptions();
          this.commonService.session.meta.startTime = Date.now();
          this.commonService.session.data.tree = auspiceData['tree'];
          this.commonService.session.data.newickString = auspiceData['newick'];
          this.commonService.session.data.newickSource = 'auspice';
          let nodeCount = 0;
          const nodeRegex = /^NODE_[0-9]{7}$/i;
          auspiceData['nodes'].forEach(node => {
            if (!nodeRegex.test(node.id) && node.id !== 'wrapper') {
              const nodeKeys = Object.keys(node);
              nodeKeys.forEach( key => {
                if (this.commonService.session.data.nodeFields.indexOf(key) === -1) {
                  this.commonService.session.data.nodeFields.push(key);
                }
                if (! Object.prototype.hasOwnProperty.call(node, 'origin') ) {
                  node.origin = [];
                }
                nodeCount += this.commonService.addNode(node, true);
              });
            }
          });
          let linkCount = 0;
          try {
            const patristicResult = await this.workerComputeService.computePatristicEdges(
              auspiceData['newickWithLabels'] || auspiceData['newick'],
              parseFloat(`${this.commonService.session.style.widgets['link-threshold']}`),
              this.commonService.addLink.bind(this.commonService),
              this.commonService.filterXSS,
              this.commonService.session,
              {
                origin,
                distanceOrigin: file.name,
                check: true,
              }
            );
            linkCount = patristicResult.newLinks;
          } catch (error: any) {
            console.error('Auspice patristic worker error:', error);
            this.showMessage(` - Error processing Auspice tree: ${error?.message || error}`);
            this.commonService.session.network.isFullyLoaded = false;
            return nodeCount;
          }

          this.showMessage(` - Parsed ${nodeCount} New Nodes and ${linkCount} new Links from Auspice file.`);
          if (fileNum === nFiles) this.processData(loadGeneration);
          return nodeCount;
        });
        if(this.commonService.debugMode) {
          console.log(this.commonService.session);
        }
      } else if (file.format === 'fasta' || file.format === 'maple') {

        const sequenceFormat = file.format === 'maple' ? 'MAPLE' : 'FASTA';
        this.showMessage(`Parsing ${file.name} as ${sequenceFormat}...`);
        let newNodes = 0;
        const parseStart = Date.now();
        const parseSequences = file.format === 'maple'
          ? Promise.resolve().then(() => {
              const parsed = parseMapleAlignment(file.contents);
              if (!this.commonService.session.data.reference) {
                this.commonService.session.data.reference = parsed.reference;
              }
              return parsed.sequences;
            })
          : this.commonService.parseFASTA(file.contents);

        parseSequences.then(seqs => {
          if (!isCurrentLoad()) return;

          this.commonService.recordPerformanceTiming('ingestion', file.format === 'maple' ? 'parseMaple' : 'parseFasta', parseStart, {
            file: file.name,
            sequences: seqs.length,
            bytes: typeof file.contents === 'string' ? file.contents.length : null
          });
          const mergeStart = Date.now();
          const n = seqs.length;
          for (let i = 0; i < n; i++) {
            const node = seqs[i];
            if (!node) continue;
            newNodes += this.commonService.addNode({
              _id: this.commonService.filterXSS(node.id),
              seq: this.commonService.filterXSS(node.seq),
              origin: origin
            }, check);
          }
          this.commonService.recordPerformanceTiming('ingestion', file.format === 'maple' ? 'mergeMapleNodes' : 'mergeFastaNodes', mergeStart, {
            file: file.name,
            newNodes,
            totalSequences: seqs.length
          });

          console.log(`${sequenceFormat} Merge time:`, (Date.now() - start).toLocaleString(), 'ms');
          this.showMessage(` - Parsed ${newNodes} New, ${seqs.length} Total Nodes from ${sequenceFormat}.`);
          if (fileNum === nFiles) this.processData(loadGeneration);
        }).catch(error => {
          console.error(`Unable to parse ${sequenceFormat} file ${file.name}:`, error);
          this.showMessage(` - Unable to parse ${file.name} as ${sequenceFormat}: ${error?.message || error}`);
          this.commonService.session.network.isFullyLoaded = false;
        });

      } else if (file.format === 'network' || file.format === 'graphml') {

        this.showMessage(`Parsing ${file.name} as Network...`);
        try {
          const networkDocument = this.graphMLService.importNetworkDocument(file.contents, { sourceName: file.name });
          let newNodes = 0;
          let newLinks = 0;

          networkDocument.nodeFields.forEach(field => {
            if (!this.commonService.includes(this.commonService.session.data.nodeFields, field)) {
              this.commonService.session.data.nodeFields.push(field);
            }
          });
          networkDocument.linkFields.forEach(field => {
            if (!this.commonService.includes(this.commonService.session.data.linkFields, field)) {
              this.commonService.session.data.linkFields.push(field);
            }
          });

          networkDocument.nodes.forEach(node => {
            newNodes += this.commonService.addNode(node, check);
          });
          networkDocument.links.forEach(link => {
            newLinks += this.commonService.addLink(link, check);
          });

          this.showNetworkImportWarnings(file.name, networkDocument.warnings);

          console.log('Network Parse time:', (Date.now() - start).toLocaleString(), 'ms');
          this.commonService.recordPerformanceTiming('ingestion', networkDocument.format === 'graphml' ? 'parseAndMergeGraphML' : 'parseAndMergeNetworkDocument', start, {
            file: file.name,
            format: networkDocument.format,
            graphs: networkDocument.graphIds.length,
            newNodes,
            totalNodes: networkDocument.nodes.length,
            newLinks,
            totalLinks: networkDocument.links.length,
            warnings: networkDocument.warnings.length
          });
          this.showMessage(` - Parsed ${newNodes} New, ${networkDocument.nodes.length} Total Nodes from ${networkDocument.formatLabel}.`);
          this.showMessage(` - Parsed ${newLinks} New, ${networkDocument.links.length} Total Links from ${networkDocument.graphIds.length} ${networkDocument.formatLabel} Graph${networkDocument.graphIds.length === 1 ? '' : 's'}.`);
          if (fileNum === nFiles) this.processData(loadGeneration);
        } catch (error: any) {
          console.error('Network parse error:', error);
          this.showMessage(` - Error processing Network file: ${error?.message || error}`);
          this.commonService.session.network.isFullyLoaded = false;
        }

      } else if (file.format === 'link') {

        this.showMessage(`Parsing ${file.name} as Link List...`);
        let l = 0;

        const seenTargetsBySource = new Map<string, Set<string>>();

        /**
         * Processes and then adds link. updates value of l
         * @param {object} link 
         */
        const forEachLink = link => {
          const keys = Object.keys(link);
          const n = keys.length;
          const safeLink = {};
          // for each key in link object
          for (let i = 0; i < n; i++) {
            let key = this.commonService.filterXSS(keys[i]);
            // console.log('key is: ',key);

            if(key === "distance") {
              // console.log('key is distance');
              link[key] = parseFloat(link[key]);
            } else if (key === 'origin') {
              // related to zenhub#810: link list csv was exported from table view and unable to be loaded correctly; this code create a new linkField when it runs into field called origin 
              link['originColumnFromFile'] = link['origin'].split('\n')
              safeLink['originColumnFromFile'] = link['originColumnFromFile'];
              link['origin'] = origin;

              if (!this.commonService.includes(this.commonService.session.data.linkFields, 'originColumnFromFile')) {
                this.commonService.session.data.linkFields.push('originColumnFromFile');
              }
            }
            
            safeLink[key] = link[key];
            // console.log('safelink key is: ',safeLink[key]);
            // console.log('safelink is: x',safeLink);

            if (!this.commonService.includes(this.commonService.session.data.linkFields, key)) {
              this.commonService.session.data.linkFields.push(key);
            }
          }

          const src = '' + safeLink[file.field1];
          const tgt = '' + safeLink[file.field2];
          const hasReverseEdge = seenTargetsBySource.get(tgt)?.has(src) ?? false;

          if (!seenTargetsBySource.has(src)) {
            seenTargetsBySource.set(src, new Set<string>());
          }
          seenTargetsBySource.get(src)?.add(tgt);

          const isDistanceFieldMissing = file.field3 == 'None';
          const linkBase = {
            source: src,
            target: tgt,
            origin: origin,
            visible: true,
            directed: isDistanceFieldMissing ? true : false,
            distance: isDistanceFieldMissing ? 0 : parseFloat(safeLink[file.field3]),
            hasDistance: isDistanceFieldMissing ? false : true,
            distanceOrigin: isDistanceFieldMissing ? '' : file.name
          } as any;

          if (hasReverseEdge && isDistanceFieldMissing) {
            linkBase.bidirectional = true;
          }

          l += this.commonService.addLink(Object.assign(linkBase, safeLink), check);

        //  console.log('matrixx1: ',  JSON.stringify((window as any).context.commonService.temp.matrix));


        };

        if (file.extension === 'xls' || file.extension === 'xlsx') {

          const workbook = XLSX.read(file.contents, { type: 'array' , cellDates: true, dateNF: 'mm/dd/yyyy'});
          const data = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], {dateNF: 'mm/dd/yyyy', raw: false});
          data.map(forEachLink);
          this.showMessage(` - Parsed ${l} New, ${data.length} Total Links from Link Excel Table.`);
          let n = 0, t = 0;
          const nodeIDs = [];
          const k = data.length;
          // for each line or excel file, check if node exist, if not add it
          for (let i = 0; i < k; i++) {
            const l = data[i];
            const f1 = l[file.field1];
            if (nodeIDs.indexOf(f1) === -1) {
              t++;
              nodeIDs.push(f1);
              n += this.commonService.addNode({
                _id: '' + f1,
                origin: origin
              }, true);
            }
            const f2 = l[file.field2];
            if (nodeIDs.indexOf(f2) === -1) {
              t++;
              nodeIDs.push(f2);
              n += this.commonService.addNode({
                _id: '' + f2,
                origin: origin
              }, true);
            }
          }

          console.log('Link Excel Parse time:', (Date.now() - start).toLocaleString(), 'ms');
          this.commonService.recordPerformanceTiming('ingestion', 'parseAndMergeLinkExcel', start, {
            file: file.name,
            newLinks: l,
            totalLinks: data.length,
            newNodes: n,
            totalNodes: t
          });
          this.showMessage(` - Parsed ${n} New, ${t} Total Nodes from Link Excel Table.`);
          if (fileNum === nFiles) this.processData(loadGeneration);

        } else if (file.extension === 'json') {
            const results = JSON.parse(file.contents);
            if (!results || results.length === 0) return;

            const data = results;
            data.map(forEachLink);
            this.showMessage(` - Parsed ${l} New, ${data.length} Total Links from Link JSON.`);
            if (data.length > 0)
              Object.keys(data[0]).forEach(key => {
                const safeKey = this.commonService.filterXSS(key);

                if (!this.commonService.includes(this.commonService.session.data.linkFields, safeKey)) {
                  this.commonService.session.data.linkFields.push(safeKey);
                }
              });
            let newNodes = 0, totalNodes = 0;
            const n = data.length;
            const nodeIDs = [];
            // for each object in json, check if node exist, if not add it
            for (let i = 0; i < n; i++) {

              const l = data[i];
              const f1 = l[file.field1];
              if (nodeIDs.indexOf(f1) === -1) {
                totalNodes++;
                newNodes += this.commonService.addNode({
                  _id: '' + f1,
                  origin: origin
                }, true);
              }
              const f2 = l[file.field2];
              if (nodeIDs.indexOf(f2) === -1) {
                totalNodes++;
                newNodes += this.commonService.addNode({
                  _id: '' + f2,
                  origin: origin
                }, true);
              }
            }

            console.log('Link JSON Parse time:', (Date.now() - start).toLocaleString(), 'ms');
            this.commonService.recordPerformanceTiming('ingestion', 'parseAndMergeLinkJson', start, {
              file: file.name,
              newLinks: l,
              totalLinks: data.length,
              newNodes,
              totalNodes
            });
            this.showMessage(` - Parsed ${newNodes} New, ${totalNodes} Total Nodes from Link JSON.`);
            if (fileNum === nFiles) this.processData(loadGeneration);
          } else {

            Papa.parse(file.contents, {
              header: true,
              dynamicTyping: true,
              skipEmptyLines: true,
              complete: results => {
                if (!isCurrentLoad()) return;

                const data = results.data;
                data.map(forEachLink);
                this.showMessage(` - Parsed ${l} New, ${data.length} Total Links from Link CSV.`);
                results.meta.fields.forEach(key => {
                  const safeKey = this.commonService.filterXSS(key);

                  if (!this.commonService.includes(this.commonService.session.data.linkFields, safeKey)) {
                    this.commonService.session.data.linkFields.push(safeKey);
                  }
                });
                let newNodes = 0, totalNodes = 0;
                const n = data.length;
                const nodeIDs = [];
                for (let i = 0; i < n; i++) {
                  const l = data[i];
                  const f1 = l[file.field1];
                  if (nodeIDs.indexOf(f1) === -1) {
                    totalNodes++;
                    newNodes += this.commonService.addNode({
                      _id: '' + f1,
                      origin: origin
                    }, true);
                  }
                  const f2 = l[file.field2];
                  if (nodeIDs.indexOf(f2) === -1) {
                    totalNodes++;
                    newNodes += this.commonService.addNode({
                      _id: '' + f2,
                      origin: origin
                    }, true);
                  }
                }

                console.log('Link CSV Parse time:', (Date.now() - start).toLocaleString(), 'ms');
                this.commonService.recordPerformanceTiming('ingestion', 'parseAndMergeLinkCsv', start, {
                  file: file.name,
                  newLinks: l,
                  totalLinks: data.length,
                  newNodes,
                  totalNodes
                });
                this.showMessage(` - Parsed ${newNodes} New, ${totalNodes} Total Nodes from Link CSV.`);
                if (fileNum === nFiles) this.processData(loadGeneration);
              }
            });
          }
      } else if (file.format === 'allele') {

        this.showMessage(`Validating loci in ${file.name}...`);
        const configuration = this.getAllelicFileConfiguration(file);
        const locusColumns = this.getAllelicLocusColumns(file);
        const build = this.allelicTreeComputeService.build(
          this.getAllelicProfileText(file),
          {
            sourceFileName: file.name,
            sampleIdColumn: file.field1,
            locusColumns,
            missingTokens: configuration.missingTokens,
            distancePolicy: {
              method: configuration.distanceMethod,
              minimumComparableFraction: configuration.minimumComparableFraction,
              noOverlap: 'exclude',
            },
          },
          progress => {
            if (isCurrentLoad()) this.showMessage(`${progress.message}...`);
          },
        );
        const cancelBuild = (): void => build.cancel();
        this.commonService.temp.allelicTreeCancel = cancelBuild;

        build.result.then(analysis => {
          if (!isCurrentLoad()) return;
          this.allelicTreeSessionService.setAnalysis(analysis);
          let newNodes = 0;
          analysis.samples.forEach(sample => {
            const node: Record<string, any> = {
              _id: this.commonService.filterXSS(sample.sampleId),
              origin,
              allelic_profile_id: analysis.sampleToProfileId[sample.sampleId],
              allelic_called_loci: sample.calledLoci,
              allelic_missing_loci: sample.missingLoci,
            };
            analysis.locusIds.forEach((locus, locusIndex) => {
              node[this.commonService.filterXSS(locus)] = sample.alleles[locusIndex] ?? '';
            });
            Object.entries(sample.metadata).forEach(([key, value]) => {
              node[this.commonService.filterXSS(key)] = this.commonService.filterXSS(value);
            });
            Object.keys(node).forEach(field => {
              if (!this.commonService.includes(this.commonService.session.data.nodeFields, field)) {
                this.commonService.session.data.nodeFields.push(field);
              }
            });
            newNodes += this.commonService.addNode(node, check);
          });
          this.showMessage(` - Built Allelic MST with ${analysis.qc.profileCount.toLocaleString()} profiles, ${analysis.edges.length.toLocaleString()} branches, and ${analysis.componentCount.toLocaleString()} component${analysis.componentCount === 1 ? '' : 's'}.`);
          analysis.qc.warnings.forEach(warning => this.showMessage(` - ${warning}`));
          this.commonService.recordPerformanceTiming('ingestion', 'buildAllelicTree', start, {
            file: file.name,
            samples: analysis.qc.sampleCount,
            loci: analysis.qc.locusCount,
            profiles: analysis.qc.profileCount,
            branches: analysis.edges.length,
            components: analysis.componentCount,
            newNodes,
          });
          if (fileNum === nFiles) this.processData(loadGeneration);
        }).catch((error: any) => {
          if (!isCurrentLoad()) return;
          const message = String(error?.message || error);
          if (message.toLocaleLowerCase().includes('cancelled')) {
            this.showMessage(' - Allelic MST calculation cancelled. You can adjust the configuration and launch again.');
          } else {
            console.error('Allelic tree worker error:', error);
            this.showMessage(` - Error building Allelic MST: ${message}`);
          }
          this.commonService.session.network.isFullyLoaded = false;
          this.setLaunchButtonsDisabled(false, true);
        }).finally(() => {
          if (this.commonService.temp.allelicTreeCancel === cancelBuild) {
            this.commonService.temp.allelicTreeCancel = null;
          }
        });

      } else if (file.format === 'node') {

        this.showMessage(`Parsing ${file.name} as Node List...`);
        if(this.commonService.debugMode) {
          console.log(file.field1);
        }

        let m = 0;
        const n = 0;

        if (file.extension === 'xls' || file.extension === 'xlsx') {

          const workbook = XLSX.read(file.contents, { type: 'array', cellDates: true, dateNF: 'mm/dd/yyyy' });
          const data = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { raw: false, dateNF: 'mm/dd/yyyy'});
          data.forEach(node => {
            let safeNode = {
              _id: this.commonService.filterXSS('' + node[file.field1]),
              seq: (!file.field2 || file.field2 === 'None') ? '' : this.commonService.filterXSS(node[file.field2]),
              origin: origin
            };
            Object.keys(node).forEach(key => {
              let safeKey = this.commonService.filterXSS(key);
              if (!this.commonService.includes(this.commonService.session.data.nodeFields, safeKey)) {
                this.commonService.session.data.nodeFields.push(safeKey);
              }
              safeNode[safeKey] = this.commonService.filterXSS(node[key]);
            });
            m += this.commonService.addNode(safeNode, check);
          });

          console.log('Node Excel Parse time:', (Date.now() - start).toLocaleString(), 'ms');
          this.commonService.recordPerformanceTiming('ingestion', 'parseAndMergeNodeExcel', start, {
            file: file.name,
            newNodes: m,
            totalNodes: data.length
          });
          this.showMessage(` - Parsed ${m} New, ${n} Total Nodes from Node Excel Table.`);
          if (fileNum === nFiles) this.processData(loadGeneration);

        } else
          if (file.extension === 'json') {
            const results = JSON.parse(file.contents);
            if (!results || results.length === 0) return;
            results.forEach(data => {

              const node = data;//data[0]             

              if (node[file.field1] && node[file.field1].toString().trim()) {

                let safeNode = {
                  _id: this.commonService.filterXSS('' + node[file.field1]),
                  seq: (!file.field2 || file.field2 === 'None') ? '' : this.commonService.filterXSS(node[file.field2]),
                  origin: origin
                };

                Object.keys(node).forEach(key => {
                  let safeKey = this.commonService.filterXSS(key);
                  if (!this.commonService.includes(this.commonService.session.data.nodeFields, safeKey)) {
                    this.commonService.session.data.nodeFields.push(safeKey);
                  }
                  safeNode[safeKey] = this.commonService.filterXSS(node[key]);
                });
                m += this.commonService.addNode(safeNode, check);
              }
            })

            console.log('Node JSON Parse time:', (Date.now() - start).toLocaleString(), 'ms');
            this.commonService.recordPerformanceTiming('ingestion', 'parseAndMergeNodeJson', start, {
              file: file.name,
              newNodes: m,
              totalNodes: results.length
            });
            this.showMessage(` - Parsed ${m} New, ${n} Total Nodes from Node JSON.`);

            if (fileNum === nFiles) this.processData(loadGeneration);

          } else {

            let nodeCsvRows = 0;
            Papa.parse(file.contents, {
              header: true,
              dynamicTyping: true,
              skipEmptyLines: true,
              step: data => {
                if (!isCurrentLoad()) return;

                nodeCsvRows++;
                const node = data.data;

                if (node[file.field1] && node[file.field1].toString().trim()) {

                  let safeNode = {
                    _id: this.commonService.filterXSS('' + node[file.field1]),
                    seq: (!file.field2 || file.field2 === 'None') ? '' : this.commonService.filterXSS(node[file.field2]),
                    origin: origin
                  };

                  Object.keys(node).forEach(key => {
                    let safeKey = this.commonService.filterXSS(key);
                    if (!this.commonService.includes(this.commonService.session.data.nodeFields, safeKey)) {
                      this.commonService.session.data.nodeFields.push(safeKey);
                    }
                    safeNode[safeKey] = this.commonService.filterXSS(node[key]);
                  });
                  m += this.commonService.addNode(safeNode, check);
                }
              },
              complete: () => {
                if (!isCurrentLoad()) return;

                console.log('Node CSV Parse time:', (Date.now() - start).toLocaleString(), 'ms');
                this.commonService.recordPerformanceTiming('ingestion', 'parseAndMergeNodeCsv', start, {
                  file: file.name,
                  newNodes: m,
                  totalRows: nodeCsvRows
                });
                this.showMessage(` - Parsed ${m} New, ${n} Total Nodes from Node CSV.`);

                if (fileNum === nFiles) this.processData(loadGeneration);
              }
            });
          }

      } else if (file.format === 'matrix') {

        this.showMessage(`Parsing ${file.name} as Distance Matrix...`);

        if (file.extension === 'xls' || file.extension === 'xlsx') {

          const workbook = XLSX.read(file.contents, { type: 'array', cellDates: true, dateNF: 'mm/dd/yyyy' });
          // Preserve full matrix precision so TN93 thresholding matches the source workbook values.
          const data = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], {dateNF: 'mm/dd/yyyy', header: 1, raw: true});
          let nodeIDs = [], nn = 0, nl = 0;
          data.forEach((row: any, i) => {
            if (i === 0) {
              nodeIDs = row;
              nodeIDs.forEach((cell, k) => {
                if (k > 0) {
                  nn += this.commonService.addNode({
                    _id: this.commonService.filterXSS('' + cell),
                    origin: origin
                  }, check);
                }
              });
            } else {
              const source = this.commonService.filterXSS('' + row[0]);
              row.forEach((cell, j) => {
                if (j === 0) return;
                const target = this.commonService.filterXSS('' + nodeIDs[j]);
                if (source === target) return;
                nl += this.commonService.addLink({
                  source: source,
                  target: target,
                  origin: origin,
                  distance: parseFloat(cell),
                  directed: false,
                  hasDistance: true,
                  distanceOrigin: file.name
                }, check);
              });
            }
          });

          console.log('Distance Matrix Excel Parse time:', (Date.now() - start).toLocaleString(), 'ms');
          this.commonService.recordPerformanceTiming('ingestion', 'parseAndMergeMatrixExcel', start, {
            file: file.name,
            newNodes: nn,
            totalNodes: data.length - 1,
            newLinks: nl,
            totalLinks: ((data.length - 1) ** 2 - (data.length - 1)) / 2
          });
          this.showMessage(` - Parsed ${nn} New, ${data.length - 1} Total Nodes from Excel Distance Matrix.`);
          this.showMessage(` - Parsed ${nl} New, ${((data.length - 1) ** 2 - (data.length - 1)) / 2} Total Links from Excel Distance Matrix.`);
          if (fileNum === nFiles) this.processData(loadGeneration);

        } else { // file.format === "matrix" && file.extension === "csv"
 
          let start = Date.now();
          let nodeIDs, n;
          let links = [];
          let output;
          Papa.parse(file.contents, {
            skipEmptyLines: "greedy",
            chunk: result => {
              const rowsInChunk = result.data.length;
              for (let rowInChunk = 0; rowInChunk < rowsInChunk; rowInChunk++) {
                const row = result.data[rowInChunk];
                if (nodeIDs) {
                  const source = "" + row[0];
                  for (let j = 1; j < rowsInChunk+1; j++) {
                    const target = "" + nodeIDs[j];
                    if (source == target) continue;
                    links.push({
                      source: source,
                      target: target,
                      distance: parseFloat(row[j])
                    });
                  }
                } else {
                  nodeIDs = row;
                  n = nodeIDs.length;
                }
              }
            },
            complete: function() {
              console.log("CSV Matrix Parse time: ", (Date.now() - start).toLocaleString(), "ms");
              start = Date.now();
              output = {
                  links: links,
                  nodes: nodeIDs.slice(1)
                }
              console.log(output);
              close();
            }
          });
          let nn = 0, nl = 0;
          const results = { data: output, start: start }
          const f_nodes = output.nodes;
          const tn = f_nodes.length;
          for (let i = 0; i < tn; i++) {
            console.log(f_nodes[i])
            if (f_nodes[i]){
              nn += this.commonService.addNode(
                {
                  _id: this.commonService.filterXSS(f_nodes[i]),
                  origin: origin,
                },
                check
              );
            }
          }
          const f_links = output.links;
          const tl = f_links.length;
          let skip = 0;
          console.log(tl +" links");
          for (let j = 0; j < tl; j++) {
              console.log(this.commonService.session.data.links.length)
              console.log(f_links[j]);
              const reversed = this.commonService.session.data.links.filter(x => x["source"] === f_links[j]["target"] && x["target"] === f_links[j]["source"]);
              const existing = this.commonService.session.data.links.filter(x => x["source"] === f_links[j]["source"] && x["target"] === f_links[j]["target"]);
            if (existing.length > 0 || reversed.length > 0){
                skip++;
                console.log(`${skip}th skip - ${f_links[j]["source"]} and ${f_links[j]["target"]}`);
                continue;
              } 
            if (f_links[j]["source"] == "undefined" || f_links[j]["target"] == "undefined"){
              console.log("skipping undefined source or target");
              continue;
            }
              nl += this.commonService.addLink(
                  {
                    source: f_links[j]["source"],
                    target: f_links[j]["target"],
                    distance: f_links[j]["distance"],
                    origin: origin,
                     hasDistance: true,
                    distanceOrigin: file.name,
                  },
                  check
              );
          }

          console.log(
              'CSV Matrix Merge time:',
              (Date.now() - start).toLocaleString(),
              'ms'
          );
          this.commonService.recordPerformanceTiming('ingestion', 'parseAndMergeMatrixCsv', results.start, {
            file: file.name,
            newNodes: nn,
            totalNodes: tn,
            newLinks: nl,
            totalLinks: tl,
            skippedLinks: skip
          });

          this.showMessage(` - Parsed ${nn} New, ${tn} Total Nodes from Distance Matrix.`);
          this.showMessage(` - Parsed ${nl} New, ${tl} Total Links from Distance Matrix.`);
          if (fileNum === nFiles) this.processData(loadGeneration);
          //this.commonService.parseCSVMatrix(file).then((o: any) => {
          //});
        }

      } else if (file.format === 'geojson') {

        this.showMessage(`Parsing ${file.name} as GeoJSON Location Data...`);
        try {
          const data = this.getGeoJSONData(file);
          validateGeoJSONLocationData(data);
          const idField = this.resolveGeoJSONIdField(file, data);
          file.field1 = idField;
          file.field2 = 'None';
          file.field3 = 'None';
          const extracted = extractGeoJSONFeatureLocations(data, idField);

          this.commonService.session.data.geoJSON = data;
          this.commonService.session.data.geoJSONLayerName = this.commonService.filterXSS(file.name);
          this.commonService.session.style.widgets['map-user-geojson-show'] = false;
          this.commonService.session.style.widgets['map-floorplan-background-mode'] = 'Hide';
          this.commonService.session.style.widgets['map-user-geojson-label-field'] = 'None';

          this.showMessage(` - Parsed ${extracted.featureCount} GeoJSON features from ${file.name}.`);
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Unable to parse GeoJSON location data.';
          this.showMessage(` - Skipped ${file.name}: ${message}`);
        }

        if (fileNum === nFiles) this.processData(loadGeneration);

      } else { // if(file.format === 'newick'){

        let normalizedNewick = file.contents;
        let normalizedBranchCount = 0;
        try {
          const parsedNewick = patristic.parseNewick(normalizedNewick);
          normalizedBranchCount = clampNegativeBranchLengthsToZero(parsedNewick);
          if (normalizedBranchCount > 0) {
            normalizedNewick = parsedNewick.toNewick(false);
            this.addNewickImportWarning(file.name, normalizedBranchCount);
          }
        } catch {
          // Let the patristic worker report parse errors with the existing UI path.
        }

        this.commonService.session.data.newickString = normalizedNewick;
        this.commonService.session.data.newickSource = 'newick';
        const patristicStart = Date.now();
        this.workerComputeService.initPatristicTree(normalizedNewick).then(async treeReady => {
          if (!isCurrentLoad()) return;

          this.commonService.recordPerformanceTiming('ingestion', 'preprocessNewickPatristicTree', patristicStart, {
            file: file.name,
            leaves: treeReady.leafCount,
            maxDistance: treeReady.maxDistance,
            timings: treeReady.timings
          });

          const useNewickForNetwork = this.shouldUseNetworkDistanceSource('newick');
          if (useNewickForNetwork) {
            this.applyPatristicDistanceDefaults(treeReady.maxDistance);
          }
          const leafNames = treeReady.leafNames?.length
            ? treeReady.leafNames.map(this.commonService.filterXSS)
            : this.workerComputeService.getPatristicLeafNames().map(this.commonService.filterXSS);
          let newNodes = 0;
          const mergeStart = Date.now();
          for (const source of leafNames) {
            newNodes += this.commonService.addNode({
              _id: source,
              origin: origin
            }, check);
          }
          this.commonService.recordPerformanceTiming('ingestion', 'mergeNewickNodes', mergeStart, {
            file: file.name,
            newNodes,
            totalLeaves: leafNames.length
          });

          let activeThreshold = Number(this.commonService.session.style.widgets['link-threshold']);
          let newLinks = 0;
          let links = 0;
          let guardrail: any = null;

          if (useNewickForNetwork) {
            const analysisStart = Date.now();
            const analysisResult = await this.workerComputeService.collectPatristicDistanceAnalysisEdges(
              this.commonService.session
            );
            if (!isCurrentLoad()) return;

            if (!analysisResult.skipped && analysisResult.edges.length > 0) {
              this.commonService.setPatristicThresholdAnalysisEdges('distance', leafNames, analysisResult.edges);
            }
            this.commonService.recordPerformanceTiming('ingestion', 'buildNewickThresholdAnalysis', analysisStart, {
              file: file.name,
              totalPairs: analysisResult.totalPairs,
              sampledPairs: analysisResult.edges.length,
              method: analysisResult.method,
              skipped: analysisResult.skipped,
              skipReason: analysisResult.skipReason
            });

            // Newick threshold analysis must be available before the first edge
            // query so Smart Launch cannot generate a guardrailed partial network
            // with the pre-launch default and apply its recommendation afterward.
            await this.applySmartLaunchRecommendation(loadGeneration);
            if (!isCurrentLoad()) return;
            activeThreshold = Number(this.commonService.session.style.widgets['link-threshold']);
            const requeryStart = Date.now();
            const patristicResult = await this.workerComputeService.ensurePatristicEdgesForThreshold(
              activeThreshold,
              this.commonService.addLink.bind(this.commonService),
              this.commonService.filterXSS,
              this.commonService.session,
              {
                origin,
                distanceOrigin: file.name,
                check,
                newickString: normalizedNewick,
              }
            );

            if (!isCurrentLoad()) return;

            this.commonService.recordPerformanceTiming('ingestion', 'computeNewickPatristicEdges', requeryStart, {
              file: file.name,
              leaves: leafNames.length,
              threshold: activeThreshold,
              totalLinks: patristicResult?.totalLinks ?? 0,
              newLinks: patristicResult?.newLinks ?? 0
            });

            newLinks = patristicResult?.newLinks ?? 0;
            links = patristicResult?.totalLinks ?? 0;
            guardrail = patristicResult?.guardrail;
          } else {
            this.commonService.recordPerformanceTiming('ingestion', 'computeNewickPatristicEdges', Date.now(), {
              file: file.name,
              leaves: leafNames.length,
              threshold: activeThreshold,
              totalLinks: 0,
              newLinks: 0,
              skipped: true,
              reason: `network-distance-source-${this.getNetworkDistanceSource()}`
            });
          }

          if (!isCurrentLoad()) return;

          console.log('Newick Tree Parse time:', (Date.now() - start).toLocaleString(), 'ms');
          this.commonService.recordPerformanceTiming('ingestion', 'parseAndMergeNewick', start, {
            file: file.name,
            newNodes,
            totalLeaves: leafNames.length,
            newLinks,
            totalLinks: links,
            activeThreshold
          });
          this.showMessage(` - Parsed ${newNodes} New, ${leafNames.length} Total Nodes from Newick Tree.`);
          if (normalizedBranchCount > 0) {
            const branchLabel = normalizedBranchCount === 1 ? 'branch length' : 'branch lengths';
            this.showMessage(` - Set ${normalizedBranchCount} negative ${branchLabel} to zero.`);
          }
          if (guardrail?.message) {
            this.showMessage(` - ${guardrail.message}`);
          }
          if (useNewickForNetwork) {
            this.showMessage(` - Parsed ${newLinks} New, ${links} Total Links from Newick Tree.`);
          } else {
            this.showMessage(` - Kept ${file.name} for the Phylogenetic Tree without generating network links.`);
          }
          if (fileNum === nFiles) this.processData(loadGeneration);
        }).catch((error: any) => {
          this.stopNewickLoad(loadGeneration, error);
        });
      }
    });

  }

  /**
   * Adds links for nodes with no edge?
   * Then calls processSequence
   */
  processData(loadGeneration: number = this.commonService.getDataLoadGeneration()) {
    if (!this.commonService.isCurrentDataLoad(loadGeneration)) {
      return;
    }

    this.applyGeoJSONLocationFiles();

    this.flushNetworkImportWarnings();
    this.flushNewickImportWarnings();

    let nodes = this.commonService.session.data.nodes;
    if(this.commonService.debugMode) {
      console.log(nodes);
    }
    this.commonService.session.data.nodeFilteredValues = nodes;
    this.applyPendingEmbedLaunchOptions(true);
    this.commonService.refreshUncertaintyMissingnessLayer();
    //Add links for nodes with no edges
    // TODO: This was here before but not sure why we needed this
    // this.uniqueNodes.forEach(x => {
    //   console.log('link same 4: ', x);
    //   this.commonService.addLink(Object.assign({
    //     source: '' + x,
    //     target: '' + x,
    //     origin: origin,
    //     visible: true,
    //     distance: 0,
    //   }, 'generated'));
    // });

    this.processSequence(loadGeneration)
  }

  /**
   * Applies the same highest Component Structure Score suggestion shown in
   * Global Settings before the initial view is rendered.
   */
  private async applySmartLaunchRecommendation(loadGeneration = this.commonService.getDataLoadGeneration()): Promise<void> {
    if (!this.smartLaunchEnabled || !this.smartLaunchRequested) {
      return;
    }

    this.smartLaunchRequested = false;
    const metric = this.commonService.session.style.widgets['link-sort-variable'] || 'distance';
    const summary = this.commonService.getThresholdSweepSummary(metric);
    let recommendedIndex = summary.recommendedIndex;
    let renderLimit: number | null = null;
    let noRenderableThreshold = false;

    if (
      recommendedIndex >= 0
      && this.commonService.session.data.newickSource === 'newick'
      && this.shouldUseNetworkDistanceSource('newick')
    ) {
      const renderable = await this.workerComputeService.findMaxRenderablePatristicThresholdIndex(
        summary.thresholds,
        this.commonService.session,
      );
      if (!this.commonService.isCurrentDataLoad(loadGeneration)) return;

      renderLimit = renderable.hardLimit;
      if (renderable.index >= 0) {
        recommendedIndex = findRecommendedThresholdIndex(
          summary.componentMetrics,
          summary.componentStructureScores,
          renderable.index,
        );
      } else {
        noRenderableThreshold = true;
      }
    }

    const threshold = Number(summary.thresholds[recommendedIndex]);

    if (recommendedIndex < 0 || !Number.isFinite(threshold)) {
      this.showMessage(' - Smart Launch found no genetic threshold suggestion; using the selected threshold.');
      return;
    }

    const score = summary.componentStructureScores[recommendedIndex];
    this.SelectedDefaultDistanceThresholdVariable = threshold;
    this.commonService.session.style.widgets['link-threshold'] = threshold;
    this.commonService.GlobalSettingsModel.SelectedLinkThresholdVariable = threshold;
    this.store.setLinkThreshold(threshold);
    $('#default-distance-threshold').val(threshold);
    if (renderLimit !== null && recommendedIndex !== summary.recommendedIndex) {
      this.commonService.session.meta.smartLaunchRecommendation = {
        generation: loadGeneration,
        metric,
        threshold,
        hardLimit: renderLimit,
      };
    }
    if (noRenderableThreshold) {
      this.showMessage(` - Smart Launch found no clustered threshold within the recommended ${renderLimit.toLocaleString()}-link All-links display limit; using the composite-score leader ${threshold}. Drawing all links may require confirmation in the 2D view.`);
    } else if (renderLimit !== null && recommendedIndex !== summary.recommendedIndex) {
      this.showMessage(` - Smart Launch selected threshold ${threshold} (Component Structure Score ${score.toFixed(1)}), the highest-scoring option within the recommended ${renderLimit.toLocaleString()}-link All-links display limit.`);
    } else {
      this.showMessage(` - Smart Launch selected threshold ${threshold} (Component Structure Score ${score.toFixed(1)}).`);
    }
  }

  /**
   * If sequences are present, processes them by aligning if needed, computing consensus, consensus distances, ambiguity counts, and then links
   */
  async processSequence(loadGeneration: number = this.commonService.getDataLoadGeneration()) {
    const processSequenceStart = Date.now();
    const isCurrentLoad = () => this.commonService.isCurrentDataLoad(loadGeneration);
    if (!isCurrentLoad()) {
      return;
    }

    if (!this.commonService.session.meta.anySequences) {
      this.commonService.recordPerformanceTiming('sequence', 'processSequenceTotal', processSequenceStart, {
        skipped: true,
        reason: 'no-sequences'
      });
      await this.applySmartLaunchRecommendation(loadGeneration);
      if (!isCurrentLoad()) return;
      return this.commonService.runHamsters();
    }

    if (!this.shouldUseNetworkDistanceSource('sequences')) {
      this.commonService.recordPerformanceTiming('sequence', 'processSequenceTotal', processSequenceStart, {
        skipped: true,
        reason: `network-distance-source-${this.getNetworkDistanceSource()}`
      });
      this.showMessage(` - Kept sequence data without recomputing network links; using ${this.getNetworkDistanceSource()} distances.`);
      await this.applySmartLaunchRecommendation(loadGeneration);
      if (!isCurrentLoad()) return;
      return this.commonService.runHamsters();
    }
    this.commonService.session.data.nodeFields.push('seq');
    let subset = [];
    if (this.commonService.debugMode) {
      console.log('link same nodes22: ', this.commonService.session.data.nodes.length, this.commonService.session.data.nodes);
    }
    let nodes = this.commonService.session.data.nodes;
    const n = nodes.length;
    const gapString = '-'.repeat(this.commonService.session.data.reference.length);
    for (let i = 0; i < n; i++) {
      const d = nodes[i];
      if (!d.seq || d.seq.toLowerCase() == 'null' || d.seq.toLowerCase() == 'none' || d.seq.toLowerCase().replace('/', '') == 'na') {
        d.seq = gapString;
      } else {
        subset.push(d);
      }
    }

    if (this.commonService.debugMode) {
      console.log('link same nodes33: ', subset);
    }
    const sequenceLength = subset[0]?.seq?.length ?? 0;

    if (this.commonService.session.style.widgets['align-sw']) {
      this.showMessage('Aligning Sequences...');
      let output = await (this.commonService.session as any).align({
        reference: this.commonService.session.data.reference,
        isLocal: $('#localAlign').is(':checked'),
        match: [$('#alignerMatch').val(), $('#alignerMismatch').val()].map(parseFloat),
        gap: [$('#alignerGapO').val(), $('#alignerGapE').val()].map(parseFloat),
        nodes: subset
      });
      if (!isCurrentLoad()) {
        return;
      }

      const start = Date.now();
      const m = subset.length;
      for (let j = 0; j < m; j++) {
        Object.assign(subset[j], output[j]);
      }
      console.log("Alignment Merge time: ", (Date.now() - start).toLocaleString(), "ms");
    }
    const start = Date.now();
    for (let k = 0; k < n; k++) {
      const node = nodes[k];
      node['_seqInt'] = tn93.toInts(node['seq']);
    }
    console.log("Integer Sequence Translation time: ", (Date.now() - start).toLocaleString(), "ms");
    this.commonService.recordPerformanceTiming('sequence', 'translateToInts', start, {
      nodes: n,
      sequences: subset.length,
      sequenceLength
    });

    const consensus = await this.commonService.computeConsensus();
    if (!isCurrentLoad()) {
      return;
    }
    (this.commonService.session.data as any).consensus = consensus;
    await this.commonService.computeConsensusDistances();
    if (!isCurrentLoad()) {
      return;
    }
    subset.sort((a, b) => a['_diff'] - b['_diff']);
    if (this.commonService.session.style.widgets['ambiguity-resolution-strategy']) {
      await this.commonService.computeAmbiguityCounts();
      if (!isCurrentLoad()) {
        return;
      }
    }
    this.showMessage('Computing Links based on Genomic Proximity...');
    const k = await this.commonService.computeLinks(subset);
    if (!isCurrentLoad()) {
      return;
    }

    this.commonService.recordPerformanceTiming('sequence', 'processSequenceTotal', processSequenceStart, {
      nodes: n,
      sequences: subset.length,
      sequenceLength,
      generatedLinks: k
    });
    this.showMessage(` - Found ${k} New Links from Genomic Proximity`);
    await this.applySmartLaunchRecommendation(loadGeneration);
    if (!isCurrentLoad()) return;
    this.commonService.runHamsters();


    this.showMessage("Finishing...");
    // this.displayloadingInformationModal = false;
    setTimeout(() => {
      this.cdr.detectChanges(); 
    }, 1000);

  };

  /**
   * XXXXX not currently used; if implemented in future switch open parameter to boolean XXXXX
   * @param open 0 or 1
   */
  accordianToggle( open : number) {

    if(open){
      $(".m-content").css("overflow-y", "auto");
    } else {
      $(".m-content").css("overflow-y", "hidden");
    }

  }

  /**
   * When a new file/files are add, each one if processed by processFile
   * @param files 
   */
  async processFiles(files?: FileList): Promise<void> {
    const fileArray = files ? Array.from(files) : [];
    this.isLoadingFiles = fileArray.length > 0;
    this.refreshTemplateState();

    if (!fileArray.length) {
      this.isLoadingFiles = false;
      this.refreshTemplateState();
      return;
    }

    try {
      await Promise.all(fileArray.map(file => this.processFile(file)));
    } finally {
      this.isLoadingFiles = false;
      this.refreshPreLaunchEvidenceReview();
      this.refreshTemplateState();
    }

  };

  private applySerializedSession(payload: any, extension: string) {
    Promise.resolve(this.commonService.processJSON(payload, extension))
      .then(() => this.populateTable())
      .catch(error => console.error('Unable to load MicrobeTrace session file.', error));
  }

  private loadCompressedSession(rawfile: File) {
    JSZip.loadAsync(rawfile)
      .then(zip => {
        const sessionEntries = Object.values(zip.files).filter(entry => {
          if (entry.dir) return false;
          const entryExtension = entry.name.split('.').pop()?.toLowerCase();
          return entryExtension === 'microbetrace' || entryExtension === 'hivtrace';
        });
        const sessionEntry = sessionEntries.find(entry => entry.name.toLowerCase().endsWith('.microbetrace')) || sessionEntries[0];

        if (!sessionEntry) {
          throw new Error('No MicrobeTrace session file found in zip archive.');
        }

        const entryExtension = sessionEntry.name.split('.').pop()?.toLowerCase();
        if (!entryExtension) {
          throw new Error('Compressed session file is missing an extension.');
        }

        return sessionEntry.async('text').then(contents => ({
          contents,
          entryExtension
        }));
      })
      .then(({ contents, entryExtension }) => this.applySerializedSession(contents, entryExtension))
      .catch(error => console.error('Unable to load compressed MicrobeTrace session file.', error));
  }

  /**
   * Gets file extension and calls appropriate function to load info into MicrobeTrace.
   * For example, for json files commonService.processJSON is used.
   * Adds file to commonService.session.files and adds file to table with this.addToTable
   *
   * @returns
   */
  async processFile(rawfile?): Promise<void> {
    if(!rawfile) {
      rawfile = this.commonService.session.files[0];
    }

    if (!rawfile) {
      this.refreshTemplateState();
      return;
    }

    if(this.commonService.debugMode) {
      console.log('raw file: ', rawfile);
    }


    // Loading informaiton null
    // $('#loading-information').html('');

    const extension = rawfile.name.split('.').pop().toLowerCase();

    console.log('process file end');
    if (extension === 'zip') {
      this.loadCompressedSession(rawfile);
      this.refreshTemplateState();
      return;
    }

    if (extension === 'microbetrace' || extension === 'hivtrace') {
      await new Promise<void>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onloadend = out => {
          Promise.resolve(this.commonService.processJSON(out.target, extension))
            .then(() => {
              this.populateTable();
              this.refreshTemplateState();
              resolve();
            })
            .catch(reject);
        };
        reader.readAsText(rawfile, 'UTF-8');
      });
      return;
    }
    if (extension === 'svg') {
      await new Promise<void>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onloadend = out => {
          this.commonService.processSVG(out.target);
          this.refreshTemplateState();
          resolve();
        };
        reader.readAsText(rawfile, 'UTF-8');
      });
      return;
    }
    if (extension === 'json') {
      const fileName = this.commonService.filterXSS(rawfile.name);
      await new Promise<void>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onloadend = (out) => {
          try {
            const rawContents = out.target['result'] as string;
            const output = JSON.parse(rawContents);
            console.log(output);
            if (this.graphMLService.looksLikeCX2(output)) {
              const cxFile = {
                contents: rawContents,
                name: fileName,
                extension: extension,
                type: rawfile.type || 'application/json',
                format: 'network'
              };
              this.commonService.session.files.push(cxFile);
              this.addToTable(cxFile);
            } else if (output.meta && output.tree) {
              const auspiceFile = { contents: output, name: fileName, extension: extension, format: 'auspice', datatype: 'auspice'};
              this.commonService.session.files.push(auspiceFile);
              this.addToTable(auspiceFile);
            } else if (isGeoJSONData(output)) {
              const geoJSONFile = {
                contents: out.target['result'] as string,
                name: fileName,
                extension: extension,
                format: 'geojson',
                field1: this.resolveGeoJSONIdField({ field1: undefined }, output),
                field2: 'None',
                field3: 'None'
              };
              this.commonService.session.files.push(geoJSONFile);
              this.addToTable(geoJSONFile);
            } else {
              this.commonService.processJSON(out.target, extension);
            }
            this.refreshTemplateState();
            resolve();
          } catch (error) {
            reject(error);
          }
        };
        reader.readAsText(rawfile, 'UTF-8');
      });
      return;
    }

    await fileto.promise(rawfile, (extension === 'xlsx' || extension === 'xls') ? 'ArrayBuffer' : 'Text').then(file => {
      //debugger;
      file.name = this.commonService.filterXSS(file.name);
      file.extension = file.name.split('.').pop().toLowerCase();
      this.commonService.session.files.push(file);
      this.addToTable(file);
      this.refreshTemplateState();
    });
  }

  /**
   * Removes all files from commonService.session.files, sets this.nodeIds and this.edgeIds to empty arrays [].
   * Calls nodeEdgeCheck
   */
  removeAllFiles() {
    this.fileTableRows = [];
    this.commonService.session.files = [];
    this.nodeIds = [];
    this.edgeIds = [];

    this.nodeEdgeCheck();
    this.refreshTemplateState();
  }

  private normalizeFileTypeSignal(value: any): string {
    return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  private inferTabularFileFormat(
    file: any,
    headers: any[] = [],
    hints: { isFasta?: boolean; isMaple?: boolean; isNewick?: boolean; isAuspice?: boolean; isNetworkDocument?: boolean; isNetworkXml?: boolean } = {}
  ): string {
    const explicitFormat = String(file?.format ?? '').toLowerCase();
    if (explicitFormat === 'network' || explicitFormat === 'graphml') {
      return 'network';
    }
    const knownFormats = ['link', 'node', 'allele', 'matrix', 'fasta', 'maple', 'newick', 'auspice', 'geojson'];
    if (knownFormats.includes(explicitFormat)) {
      return explicitFormat;
    }

    if (hints.isAuspice) {
      return 'auspice';
    }
    if (hints.isNetworkDocument || hints.isNetworkXml) {
      return 'network';
    }
    if (hints.isFasta) {
      return 'fasta';
    }
    if (hints.isMaple) {
      return 'maple';
    }
    if (hints.isNewick) {
      return 'newick';
    }

    const normalizedHeaders = (headers || []).map(header => this.normalizeFileTypeSignal(header));
    const hasHeader = (aliases: string[]) => aliases.some(alias => normalizedHeaders.includes(this.normalizeFileTypeSignal(alias)));
    const hasHeaderPair = (sourceAliases: string[], targetAliases: string[]) => hasHeader(sourceAliases) && hasHeader(targetAliases);
    const normalizedFileName = this.normalizeFileTypeSignal(file?.name);
    const fileNameIncludes = (signals: string[]) => signals.some(signal => normalizedFileName.includes(this.normalizeFileTypeSignal(signal)));

    const hasLinkHeaders = hasHeaderPair(
      ['source', 'src', 'from', 'id1', 'node1', 'nodea', 'sample1', 'case1', 'sequence1', 'seq1'],
      ['target', 'dst', 'to', 'id2', 'node2', 'nodeb', 'sample2', 'case2', 'sequence2', 'seq2']
    );

    if (hasLinkHeaders) {
      return 'link';
    }

    if (this.allelicTreeEnabled
      && normalizedHeaders.length >= 4
      && fileNameIncludes(['allele', 'allelic', 'mlst', 'wgmlst', 'cgmlst', 'profile'])) {
      return 'allele';
    }

    if (fileNameIncludes(['link', 'links', 'linklist', 'edge', 'edges', 'edgelist', 'contacttracing', 'contacttrace', 'molten'])) {
      return 'link';
    }

    if (fileNameIncludes(['node', 'nodes', 'nodelist', 'metadata', 'meta', 'sample', 'samples', 'isolate', 'isolates'])) {
      return 'node';
    }

    const hasNodeHeaders = hasHeader([
      'id',
      '_id',
      'nodeid',
      'sampleid',
      'caseid',
      'isolateid',
      'accession',
      'strain',
      'virusname',
      'seq',
      'sequence'
    ]);

    if (hasNodeHeaders) {
      return 'node';
    }

    return normalizedHeaders.length > 2 ? 'node' : 'link';
  }

  /**
   * Gets information from file about extension, file type, and header and uses that information to addTableTile for file-table
   */
  addToTable(file, options: AddToTableOptions = {}) {
    if(this.commonService.debugMode) {
      console.log('addToTable: ', file);
    }

    //debugger;
    const extension = file.extension ? file.extension : this.commonService.filterXSS(file.name).split('.').pop().toLowerCase();
    const isFasta = ['fa', 'faa', 'fasta', 'fas', 'fna'].includes(extension);
    const isMaple = extension === 'maple' || looksLikeMapleAlignment(file.contents);
    const isNewick = extension.indexOf('nwk') > -1 || extension.indexOf('newick') > -1;
    // Some network formats are uploaded as generic XML/JSON/text, so detect by
    // extension first and then by document shape.
    const isNetworkDocument = ['graphml', 'gexf', 'xgmml', 'cx', 'cx2', 'dot', 'gv', 'gml'].includes(extension)
      || this.graphMLService.looksLikeNetworkDocument(file.contents);
    const isXL = (extension === 'xlsx' || extension === 'xls');
    const isJSON = (extension === 'json');
    const isAuspice = (extension === 'json' && file.contents && typeof file.contents === 'object' && file.contents.meta && file.contents.tree);
    let parsedGeoJSONData: any = null;
    let isGeoJSON = false;

    if (extension === 'geojson') {
      isGeoJSON = true;
    } else if (isJSON && !isAuspice) {
      try {
        parsedGeoJSONData = this.getGeoJSONData(file);
        isGeoJSON = isGeoJSONData(parsedGeoJSONData);
      } catch {
        isGeoJSON = false;
      }
    }

    const tableFormatHints = { isFasta, isMaple, isNewick, isAuspice, isNetworkDocument };
    if (isXL) {
      try {
        const workbook = XLSX.read(file.contents, { type: 'array', cellDates: true, dateNF: 'mm/dd/yyyy' });
        const data = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], {dateNF: 'mm/dd/yyyy', raw: false});
        const headers = [];
        data.forEach(row => {
          Object.keys(row).forEach(key => {
            const header = String(key ?? '');
            if (!this.commonService.includes(headers, header)) headers.push(header);
          });
        });
        addTableTile(headers, this);
      } catch {
        console.log('Unable to read excel file: ', file.name);
        addTableTile([file.field1, file.field2, file.field3], this);
        return;
      }
    } else if (isGeoJSON) {
      let headers = ['id'];
      file.format = 'geojson';
      file.field2 = 'None';
      file.field3 = 'None';

      try {
        parsedGeoJSONData = parsedGeoJSONData ?? this.getGeoJSONData(file);
        const fields = getGeoJSONIdFields(parsedGeoJSONData);
        headers = fields.length ? fields : headers;
        file.field1 = this.resolveGeoJSONIdField(file, parsedGeoJSONData);
      } catch (error) {
        console.log('Unable to read GeoJSON location file: ', file.name, error);
        file.field1 = file.field1 || 'id';
      }

      addTableTile(headers, this);
      this.nodeEdgeCheck();
    } else if (isNetworkDocument) {
      try {
        const networkDocument = this.graphMLService.importNetworkDocument(file.contents, { sourceName: file.name });
        file.format = 'network';
        const detectedFormat = addTableTile(['network_format', '_id', 'source', 'target', 'distance', 'origin'], this);
        this.nodeIds = this.nodeIds.filter(x => x.fileName !== file.name);
        this.edgeIds = this.edgeIds.filter(x => x.fileName !== file.name);
        this.nodeIds.push({
          fileName: file.name,
          ids: networkDocument.nodes.map(node => '' + node._id)
        });
        this.edgeIds.push({
          fileName: file.name,
          ids: networkDocument.links.map(link => ({
            source: '' + link.source,
            target: '' + link.target
          }))
        });
        networkDocument.warnings.forEach(warning => console.warn(`Network ${file.name}: ${warning}`));
        this.nodeEdgeCheck();
        if(this.commonService.debugMode) {
          console.log('addToTable Network detected format: ', detectedFormat, networkDocument);
        }
      } catch (error) {
        console.error('Unable to read Network file: ', file.name, error);
        addTableTile(['network_format', '_id', 'source', 'target'], this);
      }
    } else if (isJSON) {
        let data = [];
        console.log('This is a JSON file');
        if ( (typeof file.contents) === 'string') {
          data = JSON.parse(file.contents);
        } else {
          console.log(file);
          data = [file.contents];
        }

        const detectedFormat = addTableTile(this.normalizeFileTableHeaders(Object.keys(data[0])), this);

        if (detectedFormat === 'node') {
          this.loadNodes(file.name, data, true);
        }
        if (detectedFormat === 'allele') {
          this.loadAllelicNodeIds(file, data);
        }
        if (detectedFormat === 'link') {
          this.loadEdges(file.name, data, true);
        }

        this.nodeEdgeCheck();

    } else if (isMaple) {
      try {
        parseMapleAlignment(file.contents);
        addTableTile(["id", "seq"], this);
        this.nodeEdgeCheck();
      } catch (error) {
        console.error('Unable to read MAPLE file: ', file.name, error);
        addTableTile(["id", "seq"], this);
      }
    } else if (isFasta) {
      //let that = this;
      this.commonService.parseFASTA(file.contents).then((output) => {
        addTableTile(["id", "seq"], this);

        this.nodeEdgeCheck();
        })
    } else {
      Papa.parse(file.contents, {
        header: true,
        skipEmptyLines: true,
        complete: output => {
          const detectedFormat = addTableTile(this.normalizeFileTableHeaders(output.meta.fields), this);

          if (detectedFormat === 'node') {
            this.loadNodes(file.name, output, false);
          }
          if (detectedFormat === 'allele') {
            this.loadAllelicNodeIds(file, output.data);
          }
          if (detectedFormat === 'link') {
            this.loadEdges(file.name, output, false);
          }

          this.nodeEdgeCheck();

          if(this.commonService.debugMode) {
            console.log('addToTable parse end: ', file);
          }
        }

        
      });

      if(this.commonService.debugMode) {
        console.log('addToTabl End: ', file);
      }
    }

    /**
     * Adds a file-table-row for the file.
     */
    function addTableTile(headers, context) {
      const parentContext = context;
      const detectedFormat = parentContext.inferTabularFileFormat(file, headers, tableFormatHints);
      parentContext.addFileTableRow(file, headers, detectedFormat, options.predictFields !== false);
      console.log('addTableTile end: ', headers);

      return detectedFormat;
    }
  };

  isFileContentsEmpty(file): boolean {
    try { // large link list csv (230K rows) throws error, with try-catch, able to load file
      if (file.contents === null || file.contents === undefined) {
        return true;
      } else if (file.contents instanceof ArrayBuffer && file.contents.byteLength > 0) {
        return false;
      } else if (Object.keys(file.contents).length === 0 || file.contents == '') {
        return true;
      } else {
        return false;
      }
    } catch {
      return false;
    }
  }

  /**
   * Updates commonService.session.files info, such as field1, field2 ...etc, based on value user selects
   */
  updateMetadata(file) {
    this.fileTableRows.forEach(row => this.applyFileTableRowMetadata(row));

  }

  /**
   * Populates this.nodeIds
   */
  loadNodes(fileName: any, output: any, isJson: boolean) {
    if (isJson) {
      const data: any[] = output;
      const firstField = Object.keys(data[0])[0];
      if (this.nodeIds.find(x => x.fileName === fileName)) {
        const currentNodeId = this.nodeIds.find(x => x.fileName === fileName)
        currentNodeId.ids = output.map((x: any) => x[firstField])
      } else {
        this.nodeIds.push(
          {
            fileName: fileName, ids: output.map((x: any) => ('' + x[firstField]))
          });
      }

    }
    else {
      if (this.nodeIds.find(x => x.fileName === fileName)) {
        const currentNodeId = this.nodeIds.find(x => x.fileName === fileName)
        currentNodeId.ids = output.data.map((x: any) => x[output.meta.fields[0]])
      } else {
        this.nodeIds.push(
          {
            fileName: fileName, ids: output.data.map((x: any) => ('' + x[output.meta.fields[0]]))
          });
      }
    }
  }

  private loadAllelicNodeIds(file: any, rows: any[]): void {
    const sampleIdColumn = file.field1;
    const ids = (rows ?? [])
      .map(row => String(row?.[sampleIdColumn] ?? '').trim())
      .filter(Boolean);
    const current = this.nodeIds.find(entry => entry.fileName === file.name);
    if (current) current.ids = ids;
    else this.nodeIds.push({ fileName: file.name, ids });
  }

  /**
   * Populated this.edgeIds
   */
  loadEdges(fileName: any, output: any, isJson: boolean) {
    if (isJson) {
      const data: any[] = output;
      const fields = Object.keys(data[0]);
      if (this.edgeIds.find(x => x.fileName === fileName)) {
        const currentEdgeId = this.edgeIds.find(x => x.fileName === fileName)
        currentEdgeId.ids = output.map((x: any) => ({
          source: '' + x[fields[0]],
          target: '' + x[fields[1]]
        }))
      } else {
        console.log(`Adding edges ${output}`);
        this.edgeIds.push({
          fileName: fileName,
          ids: output.map((x: any) => ({
            source: '' + x[fields[0]],
            target: '' + x[fields[1]]
          }))
        })

      }

    }
    else {
      if (this.edgeIds.find(x => x.fileName === fileName)) {
        const currentEdgeId = this.edgeIds.find(x => x.fileName === fileName)
        currentEdgeId.ids = output.data.map((x: any) => ({
          source: '' + x[output.meta.fields[0]],
          target: '' + x[output.meta.fields[1]]
        }))
      } else {
        this.edgeIds.push({
          fileName: fileName,
          ids: output.data.map((x: any) => ({
            source: '' + x[output.meta.fields[0]],
            target: '' + x[output.meta.fields[1]]
          }))
        })

      }
    }

  }

  /**
   * Updates this.uniqueEdgeNodes and this.uniqueNodes
   */
  nodeEdgeCheck() {
    // populated with a string[] of unique node ids
    let allNodesListNodes: string[] = [];
    this.nodeIds.forEach(x => {
      x.ids.forEach(y => allNodesListNodes.push(y));
    });
    allNodesListNodes = _.uniq(allNodesListNodes);

    // populated with a string[] of unique node ids that have a link/edge
    let allEdgeListNodes: string[] = [];
    this.edgeIds.forEach(x => x.ids.forEach(y => {
      allEdgeListNodes.push(y.source);
      allEdgeListNodes.push(y.target);
    }));
    allEdgeListNodes = _.uniq(allEdgeListNodes);

    this.uniqueEdgeNodes = allEdgeListNodes.filter(x => x && !allNodesListNodes.some(y=>y==x));
    this.uniqueNodes = allNodesListNodes.filter(x => x && !this.uniqueEdgeNodes.some(y=>y==x));
  }

  /**
   * Removes elements of this.nodeIds and this.edgeIds where the fileName == fileName and then calls nodeEdgeCheck to update uniqueEdgeNodes and uniqueNodes
   * @param fileName 
   */
  removeFile(fileName, runNodeEdgeCheck=true) {
    this.nodeIds = this.nodeIds.filter(x => x.fileName != fileName);
    this.edgeIds = this.edgeIds.filter(x => x.fileName != fileName);
    if (runNodeEdgeCheck) this.nodeEdgeCheck();
  }

  /**
   * Async function that reads sequencing data from FASTA/MAPLE files or from csv/excel files with sequence data
   * 
   * @returns An array of sequencing objects [{id, seq},]
   */
  async readFastas() {
    const fastas = this.commonService.session.files.filter(f => f.format === 'fasta');
    const maples = this.commonService.session.files.filter(f => f.format === 'maple');
    const nodeFilesWithSeqs = this.commonService.session.files.filter(f => f.format === "node" && !!f.field2 && f.field2 != "None" && f.field2 != "");
    if (fastas.length === 0 && maples.length === 0 && nodeFilesWithSeqs.length === 0) return [];
    let data = [];
    for (let i = 0; i < fastas.length; i++) {
      let fasta = fastas[i];
      let nodes = await this.commonService.parseFASTA(fasta.contents);
      data = data.concat(nodes);
    }

    for (let i = 0; i < maples.length; i++) {
      data = data.concat(parseMapleAlignment(maples[i].contents).sequences);
    }
    
    for(let j = 0; j < nodeFilesWithSeqs.length; j++){
      if (nodeFilesWithSeqs[j].extension == "csv") {
        const csv = nodeFilesWithSeqs[j];
        const seqLabel = csv['field2']
          await Papa.parse(csv.contents, {
            header: true,
            skipEmptyLines: true,
            complete: output => {
              output.data.forEach((node) => {
                if (node[seqLabel] != '' || node[seqLabel] != undefined || node[seqLabel] != null ) {
                  data = data.concat({
                    'id': node.id,
                    'seq': node[seqLabel]
                  })
                }
              })
            }})
      // TODO: Cannot presently preview sequences in Node XLSX tables.
      } else {
        const file = nodeFilesWithSeqs[j]
        const seqLabel = file['field2']
        const workbook = XLSX.read(file.contents, { type: 'array', cellDates: true, dateNF: 'mm/dd/yyyy' });
        const dataJSON = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], {dateNF: 'mm/dd/yyyy', raw: false});
        const headers = [];
        dataJSON.forEach(row => {
          Object.keys(row).forEach(key => {
            const safeKey = this.commonService.filterXSS(key);
            if (!this.commonService.includes(headers, safeKey)) headers.push(safeKey);
          });
          if ( row[seqLabel] != '' || row[seqLabel] != undefined || row[seqLabel] != null ) {
            data = data.concat({
              'id': row['id'],
              'seq': row[seqLabel]
            })  
          }
        });
          //addTableTile(headers, this);
      }
    }
    return data;
  }

  async updatePreview(data?) {
    if (!data) {
      data = await this.readFastas();
    }
    $('#alignment-preview').empty().append('<div class="spinner-border" role="status"><span class="sr-only">Loading...</span></div>');
    if ($('#align-sw').is(':checked')) {
      data = await this.commonService.align({
        nodes: data,
        reference: this.commonService.session.data.reference,
        match: [parseFloat($('#alignerMatch').val().toString()), -parseFloat($('#alignerMismatch').val().toString())],
        gap: [-parseFloat($('#alignerGapO').val().toString()), -parseFloat($('#alignerGapE').val().toString())]
      })
    }
    generateCanvas(data.map(obj => obj.seq.toUpperCase()), {}).then(function(canvas: HTMLCanvasElement) { 
      $('#alignment-preview').empty().append(canvas); })
  }


  /**
   * Updates SelectedDefaultDistanceThresholdVariable, microbeTrace.SelectedLinkThresholdVariable, and link-threshold widget values.
   * Then calls microbeTrace.onLinkThresholdChanged clusters, nodes, and links as well as visualizations and statistics
   * @param {string} e string representation of link threshold such as '7'
   */
  onLinkThresholdChange = (e) => {
    if(this.commonService.debugMode) {
      console.log('changing link threshold');
    }
    const newValue = e?.target?.value ?? e;

    if (newValue === null || newValue === undefined || newValue === '') {
      return;
    }

    const parsedValue = this.commonService.normalizeDistanceThresholdValue(
      parseFloat(newValue),
      'distance',
      undefined,
      this.commonService.session.style.widgets['default-distance-metric']
    );
    if (!Number.isFinite(parsedValue)) {
      return;
    }

    this.SelectedDefaultDistanceThresholdVariable = parsedValue;
    this.commonService.session.style.widgets['link-threshold'] = parsedValue;
    this.commonService.GlobalSettingsModel.SelectedLinkThresholdVariable = parsedValue;
    this.store.setLinkThreshold(parsedValue);
  }

  /**
   * Updates this.SelectedDefaultDistanceMetricVariable, microbeTrace.SelectedDistanceMetricVariable, and default-distance-metric widget.
   * Updates link-threshold variable to default values and updates clusters, nodes, links as well as visualizations and statitistics
   * @param {string} e such as 'snps' 
   */
  onDistanceMetricChange = (metric: string) => {
    if(this.commonService.debugMode) {
      console.log('distance ch:', metric);
    }
    
    // 1. Update the component's state property for the dropdown
    const selectedMetric = String(metric || 'snps').toLowerCase();
    const calculationMetric = this.commonService.normalizeDistanceMetric(selectedMetric);
    this.SelectedDefaultDistanceMetricVariable = selectedMetric;

    // 2. Update the session state and notify the store (maintains original functionality)
    this.commonService.session.style.widgets['default-distance-metric'] = calculationMetric;
    this.commonService.GlobalSettingsModel.SelectedDistanceMetricVariable = calculationMetric;
    this.store.setMetricChanged(calculationMetric);
    this.store.updatecurrentThresholdStepSize(calculationMetric);

    if (calculationMetric === 'snps') {
      // 3. Update the step attribute and UI visibility
      $('#default-distance-threshold').attr('step', 1);
      $("#ambiguities-row").slideUp();
      
      // 4. Update the threshold value and notify the store
      this.SelectedDefaultDistanceThresholdVariable = 16;
      this.onLinkThresholdChange('16'); 
    } else { // tn93
      $('#default-distance-threshold').attr('step', 'any');
      $("#ambiguities-row").slideDown();

      this.SelectedDefaultDistanceThresholdVariable = 0.015;
      this.onLinkThresholdChange('0.015');
    }
  }

  isMLSTSelected(): boolean {
    return String(this.SelectedDefaultDistanceMetricVariable || '').toLowerCase() === 'mlst';
  }

  get hasConfiguredDistanceDataAvailable(): boolean {
    return (this.commonService.session.files || []).some((file: any) => {
      const format = String(file?.format || '').toLowerCase();
      const field2 = String(file?.field2 || '').toLowerCase();
      const field3 = String(file?.field3 || '').toLowerCase();

      if (['fasta', 'maple', 'newick', 'auspice', 'matrix', 'network', 'graphml'].includes(format)) {
        return true;
      }

      if (format === 'node') {
        return field2.length > 0 && field2 !== 'none';
      }

      return format === 'link' && field3.length > 0 && field3 !== 'none';
    });
  }

  getDefaultDistanceThresholdInputStep(): 1 | 'any' {
    const metric = this.commonService.normalizeDistanceMetric(
      this.SelectedDefaultDistanceMetricVariable
        || this.commonService.session.style.widgets['default-distance-metric']
    );
    return this.commonService.getDistanceThresholdInputStep(
      'distance',
      undefined,
      metric
    );
  }

  onAmbiguityStrategyChanged() {
    this.commonService.session.style.widgets['ambiguity-resolution-strategy'] = this.SelectedAmbiguityResolutionStrategyVariable;
  }

  onAmbiguityThresholdChanged() {
    this.commonService.session.style.widgets['ambiguity-threshold'] = this.SelectedAmbiguityThresholdVariable;
  }

  onTn93MinimumOverlapChanged() {
    const parsed = Math.floor(Number(this.SelectedTn93MinimumOverlapVariable));
    if (Number.isFinite(parsed) && parsed >= 0) {
      this.commonService.session.style.widgets['tn93-minimum-overlap'] = parsed;
    }
  }

  applyStyleFileSettings() {
    if (this.SelectedDefaultDistanceMetricVariable != this.commonService.session.style.widgets['default-distance-metric']){
      this.SelectedDefaultDistanceMetricVariable = this.commonService.session.style.widgets['default-distance-metric'].toLowerCase();
    }

    if (this.SelectedAmbiguityResolutionStrategyVariable != this.commonService.session.style.widgets['ambiguity-resolution-strategy']){
        this.SelectedAmbiguityResolutionStrategyVariable = this.commonService.session.style.widgets['ambiguity-resolution-strategy'];
    }

    if (this.SelectedAmbiguityThresholdVariable != this.commonService.session.style.widgets['ambiguity-threshold']) {
      this.SelectedAmbiguityThresholdVariable = this.commonService.session.style.widgets['ambiguity-threshold'];
    }

    if (this.SelectedTn93MinimumOverlapVariable != this.commonService.session.style.widgets['tn93-minimum-overlap']) {
      this.SelectedTn93MinimumOverlapVariable = this.commonService.session.style.widgets['tn93-minimum-overlap'] ?? 100;
    }

    if (this.SelectedDefaultDistanceThresholdVariable != this.commonService.session.style.widgets['link-threshold']){
        this.SelectedDefaultDistanceThresholdVariable = this.commonService.session.style.widgets['link-threshold'];
    }

    if (this.SelectedDefaultViewVariable != this.commonService.session.style.widgets['default-view']){
      this.setDefaultView(this.commonService.session.style.widgets['default-view'], false);
    }
  }
}

export namespace FilesComponent {
  export const componentTypeName = 'Files';
}

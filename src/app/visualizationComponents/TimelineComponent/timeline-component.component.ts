import { Component, ElementRef, EventEmitter, ChangeDetectorRef, Inject, OnInit, Output, ViewChild, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { CommonService } from '../../contactTraceCommonServices/common.service';
import { BaseComponentDirective } from '@app/base-component.directive';
import { MicobeTraceNextPluginEvents } from '@app/helperClasses/interfaces';
import { ComponentContainer } from 'golden-layout';
import * as d3 from 'd3';
import moment from 'moment';
import { MicrobeTraceNextVisuals } from '@app/microbe-trace-next-plugin-visuals';

import { saveSvg, saveSvgAsPng } from 'save-svg-as-png';
import { SelectItem } from 'primeng/api';
import { Subject, takeUntil } from 'rxjs';
import { CommonStoreService } from '@app/contactTraceCommonServices/common-store.services';
import { parseContinuousNumber, ResolvedVariableColorScale } from '@app/contactTraceCommonServices/variable-color-scale';
import { showColorTransparencyPicker } from '../KeyTablesComponent/color-transparency-picker';

interface ContinuousEpiColorBin {
  key: string;
  label: string;
  low?: number;
  high?: number;
  color: string;
  missing?: boolean;
}

type EpiCurveSeriesType = 'Bar' | 'Line';
type EpiCurveAggregation = 'Count' | 'Sum' | 'Last' | 'Average' | 'Median';
type EpiCurveAxis = 'Left' | 'Right';
type EpiCurveAxisSetting = 'Automatic' | EpiCurveAxis;
type EpiCurveAnnotation = { date: string; label: string; color: string };

type EpiCurveStackSegment = {
  value: number;
  y0: number;
  y1: number;
};

type EpiCurveDataInclusionSummary = {
  totalRecords: number;
  plottedRecords: number;
  invalidDateRecords: number;
  invalidValueRecords: number;
  negativeValueRecords: number;
};

type EpiCurveLegendItem = {
  color: string;
  label: string;
  opacity?: number;
  seriesType?: 'bar' | 'line';
  lineStyle?: string;
};

type EpiCurveLegendSection = {
  id: string;
  title: string;
  items: EpiCurveLegendItem[];
};

@Component({
    selector: 'app-timeline-component',
    templateUrl: './timeline-component.component.html',
    styleUrls: ['./timeline-component.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TimelineComponent extends BaseComponentDirective implements OnInit, MicobeTraceNextPluginEvents, OnDestroy {

  @Output() DisplayGlobalSettingsDialogEvent = new EventEmitter();
  private destroy$ = new Subject<void>();
  private isDestroyed = false;
  @ViewChild('epiCurve') epiCurveElement: ElementRef;
  @ViewChild('epiCurveSVG') epiCurveSVGElement: ElementRef;
  viewActive: boolean = true;

  widgets: object;
  private visuals: MicrobeTraceNextVisuals;

  FieldList: SelectItem[] = [];
  FieldListStack: SelectItem[] = [];
  ValueFieldList: SelectItem[] = [];
  SelectedDateFieldVariable;
  SelectedDateFieldVariable2;
  SelectedDateFieldVariable3;
  SelectedDateFieldVariable4;
  binSizes = ['Day', 'Week', 'Month', 'Quarter', 'Year']
  tickInterval;
  labelSize = 12;
  legendLabelSize = 15;

  graphTypes = ['Single Date Field', 'Multi: Side by Side', 'Multi: Overlay']
  seriesTypeOptions: EpiCurveSeriesType[] = ['Bar', 'Line'];
  aggregationOptions: EpiCurveAggregation[] = ['Count', 'Sum', 'Last', 'Average', 'Median'];
  readonly aggregationHelpText = 'Aggregation produces one value for each date bin. '
    + 'Count counts records with a valid date. Sum adds the numeric values. '
    + 'Last uses the value from the latest dated record with a valid numeric value. '
    + 'Average calculates the arithmetic mean. Median sorts the values and takes the middle value, '
    + 'or the mean of the two middle values when there is an even number. '
    + 'Numeric aggregations use valid, nonnegative values; missing or nonnumeric values are ignored. '
    + 'With Cumulative off, the aggregated value is plotted directly. '
    + 'With Cumulative on, each bin\'s aggregated value is added to the running total, and that total is plotted. '
    + 'Leave Cumulative off when the source values already contain cumulative totals.';
  axisOptions: EpiCurveAxisSetting[] = ['Automatic', 'Left', 'Right'];
  readonly maxAnnotations = 20;
  seriesCumulativeOptions = [
    { label: 'Off (per bin)', value: false },
    { label: 'On (running total)', value: true },
  ];
  lineStyleOptions = ['Solid', 'Dashed'];
  readonly minLineWidth = 1;
  readonly maxLineWidth = 10;
  readonly defaultLineWidth = 3;
  readonly maxSeriesCount = 4;
  seriesCount = 1;
  seriesDataInclusionSummaries: Array<EpiCurveDataInclusionSummary | null> = [];
  private readonly defaultSeriesColors = ['#C6D8EB', '#B79ECC', '#F3BF79', '#80B1D3'];
  private readonly internalEpiCurveFields = new Set([
    'seq',
    'sequence',
    '_seq',
    '_seqint',
    '_cigar',
    'data',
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
    'foci',
  ]);
  selectedGraphType = 'Single Date Field';
  legendPositionOptions = ['Hide', 'Left', 'Top', 'Right', 'Bottom']
  tickUnitOptions = ['Automatic', 'Day', 'Week', 'Month', 'Year'];
  stackOrderOptions = ['Largest at Bottom', 'Smallest at Bottom', 'Custom']
  customStackOrderItems = [];

  ShowEpiSettingsPane: boolean = false;
  ShowEpiExportPane: boolean = false;
  ShowEpiExclusionPane: boolean = false;
  EpiExportFileName: string = "";
  EpiExportFileType: string = "png";
  SelectedNetworkExportScaleVariable: any = 1;
  SelectedNetworkExportQualityVariable: any = 0.92;
  CalculatedResolution: string;

  private localColorMap: any = (x) => undefined;
  private continuousColorBins: ContinuousEpiColorBin[] = [];
  private continuousNodeScale: ResolvedVariableColorScale | null = null;

  private svg;
  private readonly defaultEpiCurveFontFamily = 'Roboto, "Helvetica Neue", sans-serif';
  private epiCurveFontFamily = this.defaultEpiCurveFontFamily;
  private textCanvas?: HTMLCanvasElement;
  private annotationLayout: Array<{ annotation: EpiCurveAnnotation; x: number; left: number; top: number; lines: string[] }> = [];
  private xTitleLines: string[] = [];
  private leftTitleLines: string[] = [];
  private rightTitleLines: string[] = [];
  private chartTitleLines: string[] = [];
  private footnoteLines: string[] = [];
  private footnoteY = 0;
  private legendStartY = 0;
  private margin = { top: 5, left: 45, right: 20, bottom: 50 };
  private width; // Default width, adjust as necessary
  private height; // Default height, adjust as necessary
  private middle;
  private x;
  private y;
  private yRight;
  private histogram;
  private brush;
  private brushG;
  private selection;
  private timer;
  private tick = 0;
  private isPlaying = false;

  private vnodes = []; // Replace with your actual data
  private timeDomainStart;
  private timeDomainEnd;

  private markEpiCurveRendered(): void {
    if (!this.viewActive) return;

    // Epi Curve can be the first rendered view on launch, so it must release
    // the shared processing modal without depending on the 2D render path.
    setTimeout(() => {
      this.store.setNetworkRendered(true);
    });
  }

  constructor(
    private commonService: CommonService,
    @Inject(BaseComponentDirective.GoldenLayoutContainerInjectionToken) private container: ComponentContainer,
    elRef: ElementRef,
    private cdref: ChangeDetectorRef,
    private store: CommonStoreService) {

      super(elRef.nativeElement);
      this.visuals = commonService.visuals;
      this.commonService.visuals.epiCurve = this;
      this.widgets = this.commonService.session.style.widgets;

      this.setDefaultsWidgets();

  }

  private applyEpiCurveFontFamily(): void {
    const svgElement = this.epiCurveSVGElement?.nativeElement as SVGSVGElement | undefined;
    if (!svgElement) {
      return;
    }

    const inheritedFontFamily = window.getComputedStyle(svgElement).fontFamily.trim();
    this.epiCurveFontFamily = inheritedFontFamily || this.defaultEpiCurveFontFamily;

    const svgSelection = d3.select(svgElement)
      .attr('font-family', this.epiCurveFontFamily)
      .style('font-family', this.epiCurveFontFamily);

    // D3 axes set their own generic sans-serif family, so override it with the
    // same font stack used by the rest of the application.
    svgSelection.selectAll('.axis')
      .attr('font-family', this.epiCurveFontFamily)
      .style('font-family', this.epiCurveFontFamily);
  }

  private updateFieldLists(): void {
    this.FieldList = [{ label: "None", value: "None" }];
    this.FieldListStack = [
      { label: "None", value: 'None'},
      { label: "Node Color", value: "Node Color"},
    ];
    this.ValueFieldList = [{ label: "None", value: "None" }];

    const nodeFields = this.commonService.session.data['nodeFields'] || [];
    const nodes = this.commonService.session.data.nodes || [];
    nodeFields.forEach((d) => {
        const label = this.getFieldLabel(d);
        if (!this.isInternalEpiCurveField(d)) {
          const populatedValues = nodes
            .map(node => node?.[d])
            .filter(value => !this.isMissingFieldValue(value));

          if (populatedValues.some(value => this.parseEpiCurveDate(value) != null)) {
            this.FieldList.push({ label, value: d });
          }

          if (populatedValues.some(value => this.isEpiCurveNumericValue(value))) {
            this.ValueFieldList.push({ label, value: d });
          }
        }

        if (`${d}`.toLowerCase() != 'seq' && `${d}`.toLowerCase() != 'sequence') {
          this.FieldListStack.push({ label, value: d });
        }
    });
  }

  getFieldLabel(field): string {
    return this.commonService.capitalize(String(field || '').replace("_", ""));
  }

  private isInternalEpiCurveField(field): boolean {
    const normalizedField = String(field || '').trim().toLowerCase();
    return normalizedField == '' || normalizedField.startsWith('_') || this.internalEpiCurveFields.has(normalizedField);
  }

  private isMissingFieldValue(value): boolean {
    if (value == null) {
      return true;
    }

    const normalizedValue = String(value).trim().toLowerCase();
    return ['', 'null', 'undefined', 'na', 'n/a', 'nan', 'unknown'].includes(normalizedValue);
  }

  private parseEpiCurveDate(value): any | null {
    if (value instanceof Date) {
      const parsedDate = moment(value);
      return parsedDate.isValid() ? parsedDate : null;
    }

    if (typeof value != 'string') {
      return null;
    }

    const normalizedValue = value.trim();
    if (this.isMissingFieldValue(normalizedValue) || /^[-+]?\d+(\.\d+)?$/.test(normalizedValue)) {
      return null;
    }

    const parsedDate = moment(normalizedValue, [
      moment.ISO_8601,
      'M/D/YYYY',
      'M/D/YY',
      'M-D-YYYY',
      'M-D-YY',
      'YYYY/M/D',
      'MMM D, YYYY',
      'MMMM D, YYYY',
      'MMM D YYYY',
      'MMMM D YYYY',
      'D MMM YYYY',
      'D MMMM YYYY',
      'D-MMM-YYYY',
    ], true);
    return parsedDate.isValid() ? parsedDate : null;
  }

  private isEpiCurveNumericValue(value): boolean {
    if (this.isMissingFieldValue(value) || typeof value == 'boolean' || value instanceof Date || this.parseEpiCurveDate(value) != null) {
      return false;
    }

    return Number.isFinite(Number(value));
  }

  private hasSelectOption(options: SelectItem[], value): boolean {
    return options.some(option => option.value == value);
  }

  private isDateFieldCompatible(field): boolean {
    return field != 'None' && this.hasSelectOption(this.FieldList, field);
  }

  private isValueFieldCompatible(field): boolean {
    return field == 'None' || this.hasSelectOption(this.ValueFieldList, field);
  }

  private isSeriesConfigurationValid(index: number): boolean {
    const dateField = this.widgets['epiCurve-date-fields']?.[index];
    const valueField = this.widgets['epiCurve-value-fields']?.[index] || 'None';
    return this.isDateFieldCompatible(dateField) && this.isValueFieldCompatible(valueField);
  }

  getDateFieldValidationMessage(index: number): string {
    const field = this.widgets['epiCurve-date-fields']?.[index];
    if (!field || field == 'None' || this.isDateFieldCompatible(field)) {
      return '';
    }

    return `${this.getFieldLabel(field)} is not a compatible date field. Choose a field containing calendar dates.`;
  }

  getValueFieldValidationMessage(index: number): string {
    const field = this.widgets['epiCurve-value-fields']?.[index];
    if (!field || field == 'None' || this.isValueFieldCompatible(field)) {
      return '';
    }

    return `${this.getFieldLabel(field)} is not a compatible numeric value field. Choose another field or None.`;
  }

  private updateSeriesDataInclusionSummaries(): void {
    const nodes = Array.isArray(this.commonService.session.data.nodes)
      ? this.commonService.session.data.nodes
      : [];

    this.seriesDataInclusionSummaries = Array.from(
      { length: this.maxSeriesCount },
      (_, index) => this.buildSeriesDataInclusionSummary(index, nodes),
    );
  }

  private buildSeriesDataInclusionSummary(
    index: number,
    nodes: any[],
  ): EpiCurveDataInclusionSummary | null {
    const dateField = this.widgets['epiCurve-date-fields']?.[index];
    if (!this.isDateFieldCompatible(dateField)) {
      return null;
    }

    const valueField = this.widgets['epiCurve-value-fields']?.[index] || 'None';
    const usesNumericValue = this.selectedGraphType != 'Single Date Field'
      && valueField != 'None'
      && this.getSeriesAggregation(index) != 'Count';
    let plottedRecords = 0;
    let invalidDateRecords = 0;
    let invalidValueRecords = 0;
    let negativeValueRecords = 0;

    nodes.forEach(node => {
      if (this.parseEpiCurveDate(node?.[dateField]) == null) {
        invalidDateRecords += 1;
        return;
      }

      if (usesNumericValue) {
        if (!this.isEpiCurveNumericValue(node?.[valueField])) {
          invalidValueRecords += 1;
          return;
        }
        if (Number(node[valueField]) < 0) {
          negativeValueRecords += 1;
          return;
        }
      }

      plottedRecords += 1;
    });

    return {
      totalRecords: nodes.length,
      plottedRecords,
      invalidDateRecords,
      invalidValueRecords,
      negativeValueRecords,
    };
  }

  private isSeriesNumericValueUsable(value): boolean {
    return this.isEpiCurveNumericValue(value) && Number(value) >= 0;
  }

  ngOnInit() {

    // populate this.twoD.FieldList with [None, ...nodeFields]
    this.updateFieldLists();

    this.updateSettingsRows();    

    this.store.clusterUpdate$.pipe(takeUntil(this.destroy$)).subscribe(() => {
      const stackColoringIsVisible = this.selectedGraphType == 'Single Date Field'
        || (this.selectedGraphType == 'Multi: Overlay' && this.isOverlayStackEligible());
      if (stackColoringIsVisible && (this.widgets['epiCurve-stackColorBy'] == 'cluster' || (this.widgets['epiCurve-stackColorBy'] == 'Node Color' && this.widgets['node-color-variable'] == 'cluster'))) {
        this.refresh();
      }
    })

    this.store.styleFileApplied$.pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.applyStyleFileSettings();
    })
 }
  
  ngOnDestroy(): void {
    this.isDestroyed = true;
    this.destroy$.next();
    this.destroy$.complete();
  }

  setDefaultsWidgets() {
    // graphType
    if (this.widgets['epiCurve-graphType'] == undefined) {
      this.widgets['epiCurve-graphType'] = 'Single Date Field';
    }
    this.selectedGraphType = this.widgets['epiCurve-graphType'];

    // date fields
    if (!Array.isArray(this.widgets['epiCurve-date-fields'])) {
      if (this.widgets['epi-timeline-date-field'] != undefined) {
        this.widgets['epiCurve-date-fields'] = [this.widgets['epi-timeline-date-field']]
      } else {
        this.widgets['epiCurve-date-fields'] = ['None']
      }
    }
    this.widgets['epiCurve-date-fields'] = this.normalizeSeriesSetting(
      this.widgets['epiCurve-date-fields'],
      'None');

    const savedSeriesCount = Number(this.widgets['epiCurve-series-count']);
    const lastConfiguredSeries = this.widgets['epiCurve-date-fields']
      .reduce((lastIndex, dateField, index) => dateField != 'None' ? index : lastIndex, -1) + 1;
    this.seriesCount = this.clampSeriesCount(Math.max(
      Number.isFinite(savedSeriesCount) ? savedSeriesCount : 1,
      lastConfiguredSeries,
      1,
    ));
    this.widgets['epiCurve-series-count'] = this.seriesCount;
    this.syncSelectedDateFieldVariables();

    const savedValueFields = Array.isArray(this.widgets['epiCurve-value-fields'])
      ? this.widgets['epiCurve-value-fields']
      : [];
    this.widgets['epiCurve-value-fields'] = this.normalizeSeriesSetting(savedValueFields, 'None');

    const savedAggregations = Array.isArray(this.widgets['epiCurve-series-aggregations'])
      ? this.widgets['epiCurve-series-aggregations']
      : [];
    this.widgets['epiCurve-series-aggregations'] = this.widgets['epiCurve-value-fields']
      .map((valueField, index) => {
        const savedAggregation = savedAggregations[index];
        if (this.isAggregation(savedAggregation)) {
          return valueField == 'None' ? 'Count' : savedAggregation;
        }
        return valueField == 'None' ? 'Count' : 'Sum';
      });

    const savedSeriesCumulative = Array.isArray(this.widgets['epiCurve-series-cumulative'])
      ? this.widgets['epiCurve-series-cumulative']
      : [];
    const legacyCumulative = Boolean(this.widgets['epiCurve-cumulative']);
    this.widgets['epiCurve-series-cumulative'] = this.normalizeSeriesSetting(
      savedSeriesCumulative,
      legacyCumulative,
    ).map(value => Boolean(value));

    this.widgets['epiCurve-series-skipMissing'] = this.normalizeSeriesSetting(
      this.widgets['epiCurve-series-skipMissing'], false,
    ).map(value => value === true);

    const savedSeriesLabels = Array.isArray(this.widgets['epiCurve-series-labels'])
      ? this.widgets['epiCurve-series-labels']
      : [];
    this.widgets['epiCurve-series-labels'] = this.normalizeSeriesSetting(savedSeriesLabels, '')
      .map(label => typeof label == 'string' ? label : '');

    // colors
    const savedColors = Array.isArray(this.widgets['epiCurve-colors'])
      ? this.widgets['epiCurve-colors']
      : [];
    this.widgets['epiCurve-colors'] = this.defaultSeriesColors.map((defaultColor, index) =>
      savedColors[index] || defaultColor);

    const defaultLineStyles = ['Solid', 'Solid', 'Dashed', 'Solid'];
    const savedLineStyles = Array.isArray(this.widgets['epiCurve-lineStyles'])
      ? this.widgets['epiCurve-lineStyles']
      : [];
    this.widgets['epiCurve-lineStyles'] = defaultLineStyles.map((defaultStyle, index) =>
      savedLineStyles[index] == 'Solid' || savedLineStyles[index] == 'Dashed'
        ? savedLineStyles[index]
        : defaultStyle);

    const savedLineWidths = Array.isArray(this.widgets['epiCurve-lineWidths'])
      ? this.widgets['epiCurve-lineWidths']
      : [];
    const legacyLineWidth = savedLineWidths.find(value =>
      value != null && value !== '' && Number(value) != this.defaultLineWidth)
      ?? savedLineWidths.find(value => value != null && value !== '');
    this.widgets['epiCurve-lineWidth'] = this.normalizeLineWidth(
      this.widgets['epiCurve-lineWidth'] ?? legacyLineWidth,
    );

    const savedSeriesTypes = Array.isArray(this.widgets['epiCurve-series-types'])
      ? this.widgets['epiCurve-series-types']
      : [];
    const legacySeriesTypes: EpiCurveSeriesType[] = this.selectedGraphType == 'Multi: Overlay'
      ? ['Bar', 'Line', 'Line', 'Bar']
      : ['Bar', 'Bar', 'Bar', 'Bar'];
    this.widgets['epiCurve-series-types'] = legacySeriesTypes.map((defaultType, index) =>
      savedSeriesTypes[index] == 'Line' || savedSeriesTypes[index] == 'Bar'
        ? savedSeriesTypes[index]
        : defaultType);
    this.widgets['epiCurve-series-axes'] = this.normalizeSeriesSetting(this.widgets['epiCurve-series-axes'], 'Automatic')
      .map(value => this.axisOptions.includes(value) ? value : 'Automatic');
    this.widgets['epiCurve-annotations'] = (Array.isArray(this.widgets['epiCurve-annotations'])
      ? this.widgets['epiCurve-annotations'] : [])
      .filter(value => value && typeof value == 'object')
      .slice(0, this.maxAnnotations)
      .map(value => ({ date: String(value.date || ''), label: String(value.label || '').slice(0, 160), color: /^#[\da-f]{6}$/i.test(value.color) ? value.color : '#63409b' }));
    this.widgets['epiCurve-showAnnotations'] ??= true;
    this.widgets['epiCurve-annotationSize'] = Math.min(24, Math.max(10, Number(this.widgets['epiCurve-annotationSize']) || 12));
    ['epiCurve-chartTitle', 'epiCurve-footnote'].forEach(key => {
      this.widgets[key] = typeof this.widgets[key] == 'string' ? this.widgets[key] : '';
    });
    this.labelSize = Math.min(28, Math.max(10, Number(this.widgets['epiCurve-labelSize']) || this.labelSize));
    this.legendLabelSize = Math.min(28, Math.max(10, Number(this.widgets['epiCurve-legendLabelSize']) || this.legendLabelSize));

    // stackColorBy field
    if (this.widgets['epiCurve-stackColorBy'] == undefined) {
      this.widgets['epiCurve-stackColorBy'] = 'None';
    }

    // stack order
    if (this.widgets['epiCurve-stackOrder'] == undefined) {
      this.widgets['epiCurve-stackOrder'] = 'Largest at Bottom';
    }
    if (this.widgets['epiCurve-customStackOrder'] == undefined) {
      this.widgets['epiCurve-customStackOrder'] = [];
    }
    if (this.widgets['epiCurve-stackGroupColors'] == undefined) {
      this.widgets['epiCurve-stackGroupColors'] = {};
    }
    if (this.widgets['epiCurve-stackGroupTransparencies'] == undefined) {
      this.widgets['epiCurve-stackGroupTransparencies'] = {};
    }
    const continuousBinCount = Math.round(Number(this.widgets['epiCurve-continuousBinCount'] ?? 5));
    this.widgets['epiCurve-continuousBinCount'] = Number.isFinite(continuousBinCount)
      ? Math.min(12, Math.max(2, continuousBinCount))
      : 5;

    // binSize
    if (this.widgets['epiCurve-binSize'] == undefined) {
      this.widgets['epiCurve-binSize'] = 'Month'
    }

    //
    if (this.widgets['epiCurve-cumulative'] == undefined) {
      this.widgets['epiCurve-cumulative'] = false;
    }

    // legendPosition
    if (this.widgets['epiCurve-legendPosition'] == undefined) {
      this.widgets['epiCurve-legendPosition'] = 'Bottom';
    }
    if (this.widgets['epiCurve-tickUnit'] == undefined) {
      this.widgets['epiCurve-tickUnit'] = 'Automatic';
    }
    if (this.widgets['epiCurve-tickInterval'] == undefined) {
      this.widgets['epiCurve-tickInterval'] = 1;
    }
    this.tickInterval = Math.max(1, Number(this.widgets['epiCurve-tickInterval']) || 1);

    [
      'epiCurve-xAxisLabel',
      'epiCurve-leftYAxisLabel',
      'epiCurve-rightYAxisLabel',
    ].forEach(widgetName => {
      if (this.widgets[widgetName] == undefined) {
        this.widgets[widgetName] = '';
      }
    });

  }

  get visibleSeriesIndexes(): number[] {
    const count = this.selectedGraphType == 'Single Date Field' ? 1 : this.seriesCount;
    return Array.from({ length: count }, (_, index) => index);
  }

  hasExcludedDataPoints(): boolean {
    return this.visibleSeriesIndexes.some(index => {
      const summary = this.seriesDataInclusionSummaries[index];
      return summary != null
        && (summary.invalidDateRecords > 0 || summary.invalidValueRecords > 0 || summary.negativeValueRecords > 0);
    });
  }

  openExclusionDetails(): void {
    this.ShowEpiExclusionPane = true;
  }

  getSeriesDateLabel(index: number): string {
    return index == 0 ? 'Date Field' : `Date Field ${index + 1}`;
  }

  getSeriesColorInputId(index: number): string {
    return index == 0 ? 'epi-color-select' : `epi-color-select-${index + 1}`;
  }

  getSeriesType(index: number): EpiCurveSeriesType {
    return this.widgets['epiCurve-series-types']?.[index] == 'Line' ? 'Line' : 'Bar';
  }

  getLineWidth(): number {
    return this.normalizeLineWidth(this.widgets['epiCurve-lineWidth']);
  }

  hasVisibleLineSeries(): boolean {
    return this.selectedGraphType != 'Single Date Field'
      && this.visibleSeriesIndexes.some(index => this.getSeriesType(index) == 'Line');
  }

  getSeriesAxis(index: number): EpiCurveAxis {
    if (this.selectedGraphType == 'Single Date Field') return 'Left';
    const setting = this.widgets['epiCurve-series-axes']?.[index];
    if (setting == 'Left' || setting == 'Right') return setting;
    const types = this.visibleSeriesIndexes.filter(i => this.isSeriesConfigurationValid(i)).map(i => this.getSeriesType(i));
    return types.includes('Bar') && types.includes('Line') && this.getSeriesType(index) == 'Bar' ? 'Right' : 'Left';
  }

  onSeriesAxisChange(): void { this.refresh(); }

  get annotations(): EpiCurveAnnotation[] { return this.widgets['epiCurve-annotations']; }

  addAnnotation(): void {
    if (this.annotations.length < this.maxAnnotations) {
      this.annotations.push({ date: '', label: '', color: '#63409b' });
    }
  }

  removeAnnotation(index: number): void {
    this.annotations.splice(index, 1);
    this.refresh();
  }

  onAnnotationChange(): void { this.refresh(); }

  getAnnotationValidationMessage(annotation: EpiCurveAnnotation): string {
    const date = this.parseEpiCurveDate(annotation.date);
    if (!date || !annotation.label.trim()) return 'Enter a valid date and a label to show this annotation.';
    if (this.timeDomainStart && this.timeDomainEnd && (date.valueOf() < +this.timeDomainStart || date.valueOf() > +this.timeDomainEnd)) {
      return 'This date is outside the plotted date range.';
    }
    return '';
  }

  getOverlayStackBarIndex(): number | null {
    if (this.selectedGraphType != 'Multi: Overlay') {
      return null;
    }

    const barIndexes = this.visibleSeriesIndexes
      .filter(index => this.isSeriesConfigurationValid(index) && this.getSeriesType(index) == 'Bar');
    return barIndexes.length == 1 ? barIndexes[0] : null;
  }

  isOverlayStackEligible(): boolean {
    const barIndex = this.getOverlayStackBarIndex();
    if (barIndex == null) {
      return false;
    }

    const aggregation = this.getSeriesAggregation(barIndex);
    return aggregation == 'Count' || aggregation == 'Sum';
  }

  getOverlayStackAvailabilityMessage(): string {
    if (this.selectedGraphType != 'Multi: Overlay') {
      return '';
    }

    const barIndexes = this.visibleSeriesIndexes
      .filter(index => this.isSeriesConfigurationValid(index) && this.getSeriesType(index) == 'Bar');
    if (barIndexes.length != 1) {
      return 'Stack colors are available when Overlay contains exactly one configured bar series.';
    }

    if (!this.isOverlayStackEligible()) {
      return 'Stack colors require the bar series to use Count or Sum. Last, Average, and Median remain unstacked.';
    }

    return 'The bar is stacked by category. Each series uses its selected axis.';
  }

  getSeriesAggregation(index: number): EpiCurveAggregation {
    const aggregation = this.widgets['epiCurve-series-aggregations']?.[index];
    if (this.widgets['epiCurve-value-fields']?.[index] == 'None') {
      return 'Count';
    }
    return this.isAggregation(aggregation) ? aggregation : 'Sum';
  }

  getSeriesCumulative(index: number): boolean {
    return Boolean(this.widgets['epiCurve-series-cumulative']?.[index]);
  }

  getSeriesSkipMissing(index: number): boolean {
    return this.getSeriesAggregation(index) != 'Count'
      && this.widgets['epiCurve-series-skipMissing']?.[index] === true;
  }

  setSeriesSkipMissing(index: number, enabled: boolean): void {
    this.widgets['epiCurve-series-skipMissing'][index] = enabled;
    this.refresh();
  }

  getDefaultSeriesLabel(index: number): string {
    const valueField = this.widgets['epiCurve-value-fields']?.[index];
    const aggregation = this.getSeriesAggregation(index);
    if (aggregation != 'Count' && valueField && valueField != 'None') {
      const aggregationLabel = aggregation == 'Average' ? 'Ave.' : aggregation;
      return `${this.getTooltipLabel(valueField)} (${aggregationLabel})`;
    }

    const dateField = this.widgets['epiCurve-date-fields']?.[index];
    if (dateField && dateField != 'None') {
      return this.getTooltipLabel(dateField);
    }

    return `Series ${index + 1}`;
  }

  getSeriesLabel(index: number): string {
    const customLabel = String(this.widgets['epiCurve-series-labels']?.[index] || '').trim();
    return customLabel || this.getDefaultSeriesLabel(index);
  }

  getDefaultYAxisLabel(axis: EpiCurveAxis): string {
    if (this.selectedGraphType == 'Single Date Field') {
      return this.getSeriesAxisValueLabel(0);
    }

    const labels = this.visibleSeriesIndexes
      .filter(index => this.isSeriesConfigurationValid(index) && this.getSeriesAxis(index) == axis)
      .map(index => this.getSeriesAxisValueLabel(index))
      .filter((label, index, allLabels) => allLabels.indexOf(label) == index);

    return labels.join(' / ') || 'Number of Records';
  }

  getDefaultXAxisLabel(): string {
    return `Date (${this.widgets['epiCurve-binSize'] == 'Day' ? 'Dai' : this.widgets['epiCurve-binSize']}ly Bins)`;
  }

  private getAxisLabel(widgetName: string, defaultLabel: string): string {
    const customLabel = typeof this.widgets[widgetName] == 'string'
      ? this.widgets[widgetName].trim()
      : '';
    return customLabel || defaultLabel;
  }

  private getSeriesAxisValueLabel(index: number): string {
    const valueField = this.widgets['epiCurve-value-fields']?.[index];
    if (this.getSeriesAggregation(index) != 'Count' && valueField && valueField != 'None') {
      return this.getTooltipLabel(valueField);
    }

    const dateField = this.widgets['epiCurve-date-fields']?.[index];
    return dateField && dateField != 'None'
      ? `Count of ${this.getTooltipLabel(dateField)}`
      : 'Number of Records';
  }

  addSeries(): void {
    if (this.seriesCount >= this.maxSeriesCount) {
      return;
    }

    const index = this.seriesCount;
    this.widgets['epiCurve-date-fields'][index] = 'None';
    this.widgets['epiCurve-value-fields'][index] = 'None';
    this.widgets['epiCurve-series-labels'][index] = '';
    this.widgets['epiCurve-series-aggregations'][index] = 'Count';
    this.widgets['epiCurve-series-cumulative'][index] = false;
    this.widgets['epiCurve-series-skipMissing'][index] = false;
    this.widgets['epiCurve-series-types'][index] = 'Bar';
    this.widgets['epiCurve-series-axes'][index] = 'Automatic';
    this.widgets['epiCurve-lineStyles'][index] = 'Solid';
    this.widgets['epiCurve-colors'][index] = this.defaultSeriesColors[index];
    this.seriesCount += 1;
    this.widgets['epiCurve-series-count'] = this.seriesCount;
    this.syncSelectedDateFieldVariables();
    this.refresh();
  }

  removeSeries(index: number): void {
    if (index <= 0 || index >= this.seriesCount) {
      return;
    }

    const defaults = {
      'epiCurve-date-fields': 'None',
      'epiCurve-value-fields': 'None',
      'epiCurve-series-labels': '',
      'epiCurve-series-aggregations': 'Count',
      'epiCurve-series-cumulative': false,
      'epiCurve-series-skipMissing': false,
      'epiCurve-series-types': 'Bar',
      'epiCurve-series-axes': 'Automatic',
      'epiCurve-lineStyles': 'Solid',
    };
    Object.entries(defaults).forEach(([widgetName, defaultValue]) => {
      this.widgets[widgetName].splice(index, 1);
      this.widgets[widgetName].push(defaultValue);
    });
    this.widgets['epiCurve-colors'].splice(index, 1);
    this.widgets['epiCurve-colors'].push(this.defaultSeriesColors[this.maxSeriesCount - 1]);

    this.seriesCount -= 1;
    this.widgets['epiCurve-series-count'] = this.seriesCount;
    this.syncSelectedDateFieldVariables();
    this.refresh();
  }

  private normalizeSeriesSetting(values, defaultValue) {
    return Array.from({ length: this.maxSeriesCount }, (_, index) =>
      values?.[index] ?? defaultValue);
  }

  private normalizeLineWidth(value): number {
    if (value == null || value === '') {
      return this.defaultLineWidth;
    }

    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) {
      return this.defaultLineWidth;
    }

    return Math.min(this.maxLineWidth, Math.max(this.minLineWidth, numericValue));
  }

  private isAggregation(value): value is EpiCurveAggregation {
    return this.aggregationOptions.includes(value);
  }

  private clampSeriesCount(value: number): number {
    return Math.min(this.maxSeriesCount, Math.max(1, Math.round(value)));
  }

  private syncSelectedDateFieldVariables(): void {
    const dateFields = this.widgets['epiCurve-date-fields'];
    this.SelectedDateFieldVariable = dateFields[0];
    this.SelectedDateFieldVariable2 = dateFields[1];
    this.SelectedDateFieldVariable3 = dateFields[2];
    this.SelectedDateFieldVariable4 = dateFields[3];
  }

 ngAfterViewInit() {

  // this.initializeD3Chart();
  this.setupEventListeners();
  this.refresh();
  this.markEpiCurveRendered();
 }
  
/**
 * Clears previous histogram/epi curve and creates a new one; calls refreshMulti if needed
 */
public refresh(): void {
  this.updateSeriesDataInclusionSummaries();

  if (this.selectedGraphType=='Multi: Overlay' || this.selectedGraphType=='Multi: Side by Side') {
    this.refreshMulti();
    return;
  }

  $('#epiCurveSVG').empty()

  if (!this.isDateFieldCompatible(this.SelectedDateFieldVariable)) {
    return;
  }

  const field = this.SelectedDateFieldVariable;
  let times = this.getTimes([field]);

  // updates this.timeDomainStart and this.timeDomainInterval and returns the bin interval
  let binInterval = this.calculateBinInterval(times);
  if (binInterval == 0) {
    return;
  }

  this.updateSizes();

  this.x = d3.scaleTime().domain([this.timeDomainStart, this.timeDomainEnd]).rangeRound([0, this.width]);
  this.y = d3.scaleLinear().range([this.height, 0]);

  //@ts-ignore
  this.histogram = d3.histogram().value(d => d[field as string]).domain(this.x.domain()).thresholds(binInterval);

  this.svg = d3.select(this.epiCurveSVGElement.nativeElement)
    .attr("width", this.width + this.margin.left + this.margin.right)
    .attr("height", this.height + this.margin.top + this.margin.bottom)
    //.attr("transform", `translate(0, ${this.margin.top})`);

  this.applyEpiCurveFontFamily();

  const epiCurve = this.svg.append("g")
    .classed("epiCurve-epi-curve", true)
    .attr("transform", `translate(${this.margin.left}, ${this.margin.top})`);

  let bins = this.histogram(this.vnodes.filter(node => node[field] instanceof Date));
  
  let colorVariable = this.commonService.session.style.widgets['node-color-variable'];
  let nodeColorKeys;
  if (colorVariable != 'None' && this.widgets['epiCurve-stackColorBy'] == 'Node Color') {
    this.continuousNodeScale = this.getActiveContinuousNodeScale();
    if (this.continuousNodeScale) {
      this.continuousColorBins = this.buildContinuousColorBins(this.continuousNodeScale);
      nodeColorKeys = this.continuousColorBins.map(bin => bin.key);
      const colors = new Map(this.continuousColorBins.map(bin => [bin.key, bin.color]));
      this.localColorMap = (key) => colors.get(key) || this.continuousNodeScale?.missingColor;
    } else {
      this.continuousColorBins = [];
      nodeColorKeys = (this.commonService.session.style.nodeColorsTableKeys[colorVariable] || []).map(value => value=='null' ? null: value);
      this.localColorMap = this.commonService.temp.style.nodeColorMap;
    }
  } else if (this.widgets['epiCurve-stackColorBy'] != 'None') {
    this.continuousNodeScale = null;
    this.continuousColorBins = [];
    nodeColorKeys = this.updateLocalColorMap();
  }
  if (nodeColorKeys && !this.continuousNodeScale) {
    nodeColorKeys = this.getOrderedStackKeys(nodeColorKeys, this.widgets['epiCurve-stackColorBy'] == 'Node Color' ? colorVariable : this.widgets['epiCurve-stackColorBy']);
  }

  let maxCount = 0;
  [maxCount, bins] = this.updateBins(bins, this.widgets['epiCurve-stackColorBy'] == 'Node Color' ? colorVariable : this.widgets['epiCurve-stackColorBy'], nodeColorKeys);
  

  this.y.domain([0, maxCount]).nice()//d3.max(bins, d => d.length)]);

  if ((colorVariable != 'None' && this.widgets['epiCurve-stackColorBy'] == 'Node Color') || (this.widgets['epiCurve-stackColorBy'] != 'None' && this.widgets['epiCurve-stackColorBy'] != 'Node Color')) {
    let nodeColors = [];
    let nodeOpacities = [];

    nodeColorKeys.forEach((value, ind) =>{
      const fill = this.getStackFill(value);
      const opacity = this.getStackOpacity(value);
      const rects = epiCurve.selectAll(`rect${ind}`)
      .data(bins)
      .enter()
      .append("rect")
      .attr("transform", d => `translate(${this.x(d.x0)}, ${this.y(d.height[ind])})`)
      .attr("width", d => this.x(d.x1) - this.x(d.x0))
      .attr("height", d => this.height - this.y(d.length2[ind]))
      .attr("fill", fill)
      .attr("opacity", opacity)
      .attr("stroke", "black" );

      rects.append("title")
        .text(d => this.getSingleBinTooltip(d, field, value, this.getSegmentCount(d, ind)))

      nodeColors.push(fill);
      nodeOpacities.push(opacity);
    })
    this.generateLegend(epiCurve, nodeColors, nodeColorKeys, nodeOpacities)
  } else {
    let color = this.widgets['epiCurve-stackColorBy'] == 'None' ? this.widgets['epiCurve-colors'][0] : this.widgets["node-color"];
    const rects = epiCurve.selectAll("rect")
      .data(bins)
      .enter()
      .append("rect")
      .attr("transform", d => `translate(${this.x(d.x0)}, ${this.y(d.length)})`)
      .attr("width", d => this.x(d.x1) - this.x(d.x0))
      .attr("height", d => this.height - this.y(d.length))
      .attr("fill", color)
      .attr("stroke", "black");

    rects.append("title")
      .text(d => this.getSingleBinTooltip(d, field));

    this.generateLegend(epiCurve, [color] ,[this.SelectedDateFieldVariable])
  }

  this.updateAxes();
} 

/**
 * Updated version of refresh that works for multiple date fields to generate the epi curve graph
 * Calls refresh() instead if needed
 */
private refreshMulti(): void {
  if (this.selectedGraphType=='Single Date Field') {
    this.refresh();
    return;
  }

  $('#epiCurveSVG').empty()

  const configuredSeries = this.visibleSeriesIndexes
    .map(fieldIndex => ({
      fieldIndex,
      field: this.widgets['epiCurve-date-fields'][fieldIndex],
      color: this.widgets['epiCurve-colors'][fieldIndex],
      type: this.getSeriesType(fieldIndex),
    }))
    .filter(series => this.isSeriesConfigurationValid(series.fieldIndex));

  if (configuredSeries.length == 0) {
    return;
  }

  const fields = configuredSeries.map(series => series.field);
  const colors = configuredSeries.map(series => series.color);
  const fieldIndexes = configuredSeries.map(series => series.fieldIndex);
  const seriesTypes = configuredSeries.map(series => series.type);
  const seriesLabels = fieldIndexes.map(fieldIndex => this.getSeriesLabel(fieldIndex));
  const useDualAxis = this.isDualAxisMulti();
  const barSeriesIndexes = fields
    .map((_, index) => index)
    .filter(index => seriesTypes[index] == 'Bar');
  const lineSeriesIndexes = fields
    .map((_, index) => index)
    .filter(index => seriesTypes[index] == 'Line');
  const lineStyles = fieldIndexes.map(fieldIndex => this.getLineStyle(fieldIndex));

  // current implementation of times is only used to calculate min and max time of all data given when setting up x axis and bins; there isn't a current need to link times by datapoint with times
  let times = this.getTimes(fields);

  const overlayStackBarFieldIndex = this.isOverlayStackEligible()
    ? this.getOverlayStackBarIndex()
    : null;
  const overlayStackSeriesIndex = overlayStackBarFieldIndex == null
    ? -1
    : fieldIndexes.indexOf(overlayStackBarFieldIndex);
  const overlayStackConfiguration = overlayStackSeriesIndex >= 0
    ? this.getMultiStackColorConfiguration(overlayStackBarFieldIndex)
    : null;
  const overlayLegendSections: EpiCurveLegendSection[] = [];
  if (overlayStackConfiguration) {
    overlayLegendSections.push({
      id: 'stacked-bars',
      title: `Stacked bars — ${seriesLabels[overlayStackSeriesIndex]} by ${this.getTooltipLabel(overlayStackConfiguration.colorVariable)} (${this.getSeriesAxis(fieldIndexes[overlayStackSeriesIndex])} axis)`,
      items: overlayStackConfiguration.keys.map(key => ({
        color: this.getStackFill(key),
        label: this.getTooltipLabel(key),
        opacity: this.getStackOpacity(key),
        seriesType: 'bar',
        lineStyle: 'Solid',
      })),
    });

    if (lineSeriesIndexes.length > 0) {
      overlayLegendSections.push({
        id: 'lines',
        title: new Set(lineSeriesIndexes.map(i => this.getSeriesAxis(fieldIndexes[i]))).size > 1
          ? 'Lines (axes shown per series)' : `Lines (${this.getSeriesAxis(fieldIndexes[lineSeriesIndexes[0]])} axis)`,
        items: lineSeriesIndexes.map(seriesIndex => ({
          color: colors[seriesIndex],
          label: new Set(lineSeriesIndexes.map(i => this.getSeriesAxis(fieldIndexes[i]))).size > 1
            ? `${seriesLabels[seriesIndex]} (${this.getSeriesAxis(fieldIndexes[seriesIndex])} axis)` : seriesLabels[seriesIndex],
          opacity: 1,
          seriesType: 'line',
          lineStyle: lineStyles[seriesIndex],
        })),
      });
    }
  }

  // updates this.timeDomainStart and this.timeDomainInterval and returns the bin interval
  let binInterval = this.calculateBinInterval(times);
  if (binInterval == 0) {
    return;
  }

  this.updateSizes(overlayLegendSections);

  this.x = d3.scaleTime().domain([this.timeDomainStart, this.timeDomainEnd]).rangeRound([0, this.width]);
  this.y = d3.scaleLinear().range([this.height, 0]);
  this.yRight = useDualAxis ? d3.scaleLinear().range([this.height, 0]) : undefined;

  this.svg = d3.select(this.epiCurveSVGElement.nativeElement)
    .attr("width", this.width + this.margin.left + this.margin.right)
    .attr("height", this.height + this.margin.top + this.margin.bottom);

  this.applyEpiCurveFontFamily();

  const epiCurve = this.svg.append("g")
    .classed("epiCurve-epi-curve", true)
    .attr("transform", `translate(${this.margin.left}, ${this.margin.top})`);

  let maxCount = 0;
  let bins = [];
  const axisMax = { Left: 0, Right: 0 };
  fields.forEach((field, ind) => {
    if (field != 'None') {
      //@ts-ignore
      const seriesHistogram = d3.histogram()
        .value(d => d[field])
        .domain(this.x.domain())
        .thresholds(binInterval);
      let currentbin = seriesHistogram(this.vnodes.filter(node => node[field] instanceof Date));
      const [currentCount, updatedBins] = this.updateMultiSeriesBins(currentbin, fieldIndexes[ind]);
      currentbin = updatedBins;
      bins.push(currentbin)
      if (currentCount > maxCount) maxCount = currentCount;
      const axis = this.getSeriesAxis(fieldIndexes[ind]);
      axisMax[axis] = Math.max(axisMax[axis], currentCount);
    }
  })

  if (overlayStackConfiguration) {
    const stackMax = this.updateMultiStackBins(
      bins[overlayStackSeriesIndex],
      overlayStackBarFieldIndex,
      overlayStackConfiguration.colorVariable,
      overlayStackConfiguration.keys);
    const axis = this.getSeriesAxis(overlayStackBarFieldIndex);
    axisMax[axis] = Math.max(axisMax[axis], stackMax);
    maxCount = Math.max(maxCount, stackMax);
  }

  if (useDualAxis) {
    this.y.domain([0, Math.max(1, axisMax.Left * 1.08)]).nice();
    this.yRight.domain([0, Math.max(1, axisMax.Right * 1.1)]).nice();
  } else {
    this.y.domain([0, Math.max(1, maxCount)]).nice();
  }

  const layerBars = this.selectedGraphType == 'Multi: Overlay';

  barSeriesIndexes.forEach((seriesIndex, barPosition) => {
    const fieldIndex = fieldIndexes[seriesIndex];
    const barScale = this.getSeriesAxis(fieldIndex) == 'Right' ? this.yRight : this.y;
    const barCount = Math.max(1, barSeriesIndexes.length);
    const getBarWidth = d => {
      const fullWidth = this.x(d.x1) - this.x(d.x0);
      return layerBars ? fullWidth : fullWidth / barCount;
    };
    const getBarX = d => {
      const fullWidth = this.x(d.x1) - this.x(d.x0);
      return this.x(d.x0) + (layerBars ? 0 : barPosition * fullWidth / barCount);
    };

    if (overlayStackConfiguration && seriesIndex == overlayStackSeriesIndex) {
      overlayStackConfiguration.keys.forEach((stackKey, stackIndex) => {
        const fill = this.getStackFill(stackKey);
        const opacity = this.getStackOpacity(stackKey);
        const rects = epiCurve.selectAll(`rect${seriesIndex}-${stackIndex}`)
          .data(bins[seriesIndex].filter(bin => !bin.isMissing))
          .enter()
          .append("rect")
          .attr("class", "epiCurve-bar-series epiCurve-overlay-bar epiCurve-stacked-bar-segment")
          .attr("data-field-index", fieldIndex)
          .attr("data-series-type", "bar")
          .attr("data-series-axis", this.getSeriesAxis(fieldIndex).toLowerCase())
          .attr("data-aggregation", this.getSeriesAggregation(fieldIndex).toLowerCase())
          .attr("data-cumulative", this.getSeriesCumulative(fieldIndex).toString())
          .attr("data-stack-index", stackIndex)
          .attr("data-stack-key", stackKey == null ? '' : String(stackKey))
          .attr("data-segment-value", d => this.getMultiStackSegment(d, stackIndex).value)
          .attr("data-stack-total", d => this.getBinCount(d))
          .attr("transform", d => {
            const segment = this.getMultiStackSegment(d, stackIndex);
            return `translate(${getBarX(d)}, ${barScale(segment.y1)})`;
          })
          .attr("width", getBarWidth)
          .attr("height", d => {
            const segment = this.getMultiStackSegment(d, stackIndex);
            return Math.max(0, barScale(segment.y0) - barScale(segment.y1));
          })
          .attr("fill", fill)
          .attr("opacity", opacity)
          .attr("stroke", "black");

        rects.append("title")
          .text(d => this.getMultiStackBinTooltip(
            d,
            stackKey,
            this.getMultiStackSegment(d, stackIndex).value,
            overlayStackConfiguration.colorVariable,
            seriesLabels[seriesIndex],
            seriesLabels,
            bins,
            lineSeriesIndexes,
            d.binIndex));
      });
      return;
    }

    const rects = epiCurve.selectAll(`rect${seriesIndex}`)
      .data(bins[seriesIndex].filter(bin => !bin.isMissing))
      .enter()
      .append("rect")
      .attr("class", `epiCurve-bar-series${layerBars ? ' epiCurve-overlay-bar' : ''}`)
      .attr("data-field-index", fieldIndex)
      .attr("data-series-type", "bar")
      .attr("data-series-axis", this.getSeriesAxis(fieldIndex).toLowerCase())
      .attr("data-aggregation", this.getSeriesAggregation(fieldIndex).toLowerCase())
      .attr("data-cumulative", this.getSeriesCumulative(fieldIndex).toString())
      .attr("transform", d => `translate(${getBarX(d)}, ${barScale(this.getBinCount(d))})`)
      .attr("width", getBarWidth)
      .attr("height", d => this.height - barScale(this.getBinCount(d)))
      .attr("fill", colors[seriesIndex])
      .attr("opacity", layerBars && barSeriesIndexes.length > 1 ? 0.6 : 1)
      .attr("stroke", "black");

    rects.append("title")
      .text(d => this.getMultiBinTooltip(seriesLabels, bins, d.binIndex));
  });

  lineSeriesIndexes.forEach(seriesIndex => {
    const fieldIndex = fieldIndexes[seriesIndex];
    const lineScale = this.getSeriesAxis(fieldIndex) == 'Right' ? this.yRight : this.y;
    const lineStyle = this.getLineStyle(fieldIndex);
    const lineWidth = this.getLineWidth();
    const lineGenerator = d3.line<any>()
      .defined((d: any) => !d.isMissing)
      .x((d: any) => this.x(new Date((d.x0.getTime() + d.x1.getTime()) / 2)))
      .y((d: any) => lineScale(this.getBinCount(d)));
    const linePath = epiCurve.append("path")
      .datum(bins[seriesIndex])
      .attr("class", "epiCurve-line-overlay")
      .attr("data-field-index", fieldIndex)
      .attr("data-series-type", "line")
      .attr("data-series-axis", this.getSeriesAxis(fieldIndex).toLowerCase())
      .attr("data-aggregation", this.getSeriesAggregation(fieldIndex).toLowerCase())
      .attr("data-cumulative", this.getSeriesCumulative(fieldIndex).toString())
      .attr("data-line-style", lineStyle.toLowerCase())
      .attr("data-line-width", lineWidth)
      .attr("fill", "none")
      .attr("stroke", colors[seriesIndex])
      .attr("stroke-width", lineWidth)
      .attr("stroke-linecap", "round")
      .attr("stroke-linejoin", "round")
      .attr("stroke-dasharray", this.getLineDashArray(lineStyle))
      .attr("vector-effect", "non-scaling-stroke")
      .attr("d", lineGenerator as any);

    linePath.append("title")
      .text(`${seriesLabels[seriesIndex]} (${lineStyle.toLowerCase()} line)`);

    // A single valid bin between gaps has no line segment, so keep it visible as a point.
    if (this.getSeriesSkipMissing(fieldIndex)) {
      epiCurve.selectAll(`.epiCurve-line-isolated-point-${fieldIndex}`)
        .data(bins[seriesIndex].filter((bin, index, allBins) => !bin.isMissing
          && (index == 0 || allBins[index - 1].isMissing)
          && (index == allBins.length - 1 || allBins[index + 1].isMissing)))
        .enter().append('circle')
        .attr('class', 'epiCurve-line-isolated-point')
        .attr('data-field-index', fieldIndex)
        .attr('data-series-axis', this.getSeriesAxis(fieldIndex).toLowerCase())
        .attr('cx', d => this.x(new Date((d.x0.getTime() + d.x1.getTime()) / 2)))
        .attr('cy', d => lineScale(this.getBinCount(d)))
        .attr('r', Math.max(2, lineWidth))
        .attr('fill', colors[seriesIndex])
        .append('title')
        .text(d => this.getMultiBinTooltip(seriesLabels, bins, d.binIndex));
    }
  });

  this.updateAxes(useDualAxis);
  if (overlayStackConfiguration) {
    this.generateLegendSections(epiCurve, overlayLegendSections);
  } else {
    this.generateLegend(
      epiCurve,
      colors,
      seriesLabels,
      [],
      seriesTypes.map(seriesType => seriesType.toLowerCase()),
      lineStyles,
      false);
  }
} 

isDualAxisMulti(): boolean {
  return this.selectedGraphType != 'Single Date Field' && this.visibleSeriesIndexes
    .some(index => this.isSeriesConfigurationValid(index) && this.getSeriesAxis(index) == 'Right');
}

private getMultiStackColorConfiguration(fieldIndex: number): { colorVariable: string; keys: any[] } | null {
  if (!this.isOverlayStackEligible() || this.getOverlayStackBarIndex() != fieldIndex) {
    return null;
  }

  const colorVariable = this.getCurrentStackColorVariable();
  if (!colorVariable || colorVariable == 'None') {
    return null;
  }

  let keys;
  if (this.widgets['epiCurve-stackColorBy'] == 'Node Color') {
    this.continuousNodeScale = this.getActiveContinuousNodeScale();
    if (this.continuousNodeScale) {
      this.continuousColorBins = this.buildContinuousColorBins(this.continuousNodeScale);
      keys = this.continuousColorBins.map(bin => bin.key);
      const colors = new Map(this.continuousColorBins.map(bin => [bin.key, bin.color]));
      this.localColorMap = (key) => colors.get(key) || this.continuousNodeScale?.missingColor;
    } else {
      this.continuousColorBins = [];
      const savedKeys = this.commonService.session.style.nodeColorsTableKeys[colorVariable] || [];
      keys = savedKeys.map(value => value == 'null' ? null : value);
      this.localColorMap = this.commonService.temp.style.nodeColorMap;
    }
  } else {
    this.continuousNodeScale = null;
    this.continuousColorBins = [];
    keys = this.updateLocalColorMap();
  }

  if (!this.continuousNodeScale) {
    keys = this.getOrderedStackKeys(keys, colorVariable, fieldIndex);
  }
  return keys.length > 0 ? { colorVariable, keys } : null;
}

private updateMultiStackBins(bins, fieldIndex: number, colorVariable: string, keys: any[]): number {
  const aggregation = this.getSeriesAggregation(fieldIndex);
  const valueField = this.widgets['epiCurve-value-fields']?.[fieldIndex] || 'None';
  const cumulative = this.getSeriesCumulative(fieldIndex);
  const runningSegmentValues = keys.map(() => 0);
  let maxStackHeight = 0;

  bins.forEach(bin => {
    const segmentValues = keys.map((key, stackIndex) => {
      const matchingNodes = bin.filter(node => this.isStackGroupMatch(this.getNodeStackValue(node, colorVariable), key));
      const binValue = this.aggregateSeriesBin(matchingNodes, fieldIndex, valueField, aggregation) ?? 0;
      if (cumulative) {
        runningSegmentValues[stackIndex] += binValue;
        return runningSegmentValues[stackIndex];
      }

      return binValue;
    });

    let offset = 0;
    bin.stackSegments = segmentValues.map(value => {
      const segment: EpiCurveStackSegment = {
        value,
        y0: offset,
        y1: offset + value,
      };
      offset = segment.y1;
      return segment;
    });
    bin.displayCount = bin.isMissing ? null : offset;
    maxStackHeight = Math.max(maxStackHeight, bin.displayCount ?? 0);
  });

  return maxStackHeight;
}

private isStackGroupMatch(nodeValue, stackKey): boolean {
  if (nodeValue == null && stackKey == null) {
    return true;
  }

  return nodeValue == stackKey;
}

private getMultiStackSegment(bin, stackIndex: number): EpiCurveStackSegment {
  return bin?.stackSegments?.[stackIndex] || { value: 0, y0: 0, y1: 0 };
}

private updateMultiSeriesBins(bins, fieldIndex: number): [number, any[]] {
  const valueField = this.widgets['epiCurve-value-fields']?.[fieldIndex] || 'None';
  const aggregation = this.getSeriesAggregation(fieldIndex);
  const cumulative = this.getSeriesCumulative(fieldIndex);
  let cumulativeCount = 0;
  let maxCount = 0;

  bins.forEach((bin, binIndex) => {
    const binCount = this.aggregateSeriesBin(bin, fieldIndex, valueField, aggregation);
    cumulativeCount += binCount ?? 0;
    bin.binIndex = binIndex;
    bin.isMissing = binCount == null;
    bin.binCount = binCount;
    bin.cumulativeCount = cumulativeCount;
    bin.displayCount = bin.isMissing ? null : cumulative ? cumulativeCount : binCount;
    maxCount = Math.max(maxCount, bin.displayCount ?? 0);
  });

  return [maxCount, bins];
}

private aggregateSeriesBin(
  bin,
  fieldIndex: number,
  valueField: string,
  aggregation: EpiCurveAggregation,
): number | null {
  if (aggregation == 'Count' || valueField == 'None') {
    return bin.length;
  }

  const dateField = this.widgets['epiCurve-date-fields']?.[fieldIndex];
  const numericEntries = bin.reduce((entries, node, inputIndex) => {
    const rawValue = node?.[valueField];
    if (!this.isSeriesNumericValueUsable(rawValue)) {
      return entries;
    }
    const value = Number(rawValue);

    const timestamp = new Date(node?.[dateField]).getTime();
    entries.push({
      value,
      timestamp: Number.isFinite(timestamp) ? timestamp : Number.NEGATIVE_INFINITY,
      inputIndex,
    });
    return entries;
  }, []);

  if (numericEntries.length == 0) {
    return this.getSeriesSkipMissing(fieldIndex) ? null : 0;
  }

  if (aggregation == 'Sum') {
    return d3.sum(numericEntries, entry => entry.value);
  }

  if (aggregation == 'Average') {
    return d3.mean(numericEntries, entry => entry.value) ?? 0;
  }

  if (aggregation == 'Median') {
    return d3.median(numericEntries, entry => entry.value) ?? 0;
  }

  const lastEntry = numericEntries.reduce((latest, entry) =>
    entry.timestamp > latest.timestamp
      || (entry.timestamp == latest.timestamp && entry.inputIndex > latest.inputIndex)
      ? entry
      : latest);
  return lastEntry.value;
}

private getLineStyle(fieldIndex): string {
  return this.widgets['epiCurve-lineStyles']?.[fieldIndex] == 'Dashed' ? 'Dashed' : 'Solid';
}

private getLineDashArray(lineStyle): string | null {
  return lineStyle == 'Dashed' ? '10 7' : null;
}

/**
 * Return an array of unique options for nodes[this.widgets['epiCurve-stackColorBy']] and then also used that information to update localColorMap function
 */
updateLocalColorMap() {
  let nodeColorTableKeys = [];
  this.commonService.session.data.nodes.forEach((node) => {
    if (!node.visible) return;
    if (!nodeColorTableKeys.some(value => value == node[this.widgets['epiCurve-stackColorBy']])) {
      nodeColorTableKeys.push(node[this.widgets['epiCurve-stackColorBy']])
    }
  })
  this.localColorMap = d3.scaleOrdinal(this.commonService.thirtyColorPalette).domain(nodeColorTableKeys);

  return nodeColorTableKeys;
}

private getOrderedStackKeys(keys, colorVariable, fieldIndex: number | null = null) {
  const order = this.widgets['epiCurve-stackOrder'];
  let orderedKeys;
  if (order == 'Custom') {
    orderedKeys = this.getCustomOrderedStackKeys(keys, colorVariable, false, fieldIndex);
  } else {
    orderedKeys = this.getDefaultOrderedStackKeys(keys, colorVariable, order == 'Smallest at Bottom', fieldIndex);
  }

  this.setStackOrderItemsFromInternalOrder(orderedKeys);
  return orderedKeys;
}

private getDefaultOrderedStackKeys(keys, colorVariable, smallestAtBottom = false, fieldIndex: number | null = null) {
  const counts = new Map();

  keys.forEach((key) => counts.set(key, 0));
  this.vnodes.forEach((node) => {
    if (!this.hasValidStackDate(node, fieldIndex)) return;

    const nodeStackValue = this.getNodeStackValue(node, colorVariable);
    const key = keys.find((value) => value == nodeStackValue);
    if (key === undefined) return;

    counts.set(key, (counts.get(key) || 0) + this.getStackOrderWeight(node, fieldIndex));
  });

  return [...keys]
    .map((key, index) => ({ key, index, count: counts.get(key) || 0 }))
    .sort((a, b) => {
      const countDiff = smallestAtBottom
        ? a.count - b.count
        : b.count - a.count;

      return countDiff || a.index - b.index;
    })
    .map((entry) => entry.key);
}

private getCustomOrderedStackKeys(keys, colorVariable, reset = false, fieldIndex: number | null = null) {
  this.ensureCustomStackOrder(keys, colorVariable, reset, fieldIndex);

  const customOrder = this.widgets['epiCurve-customStackOrder'];
  const orderedKeys = customOrder
    .map((savedKey) => keys.find((key) => key == savedKey))
    .filter((key, index, values) => key !== undefined && values.findIndex((value) => value == key) == index);
  const missingKeys = keys.filter((key) => !orderedKeys.some((orderedKey) => orderedKey == key));

  return [...orderedKeys, ...missingKeys];
}

private ensureCustomStackOrder(keys, colorVariable, reset = false, fieldIndex: number | null = null) {
  const defaultOrder = this.getDefaultOrderedStackKeys(keys, colorVariable, false, fieldIndex);
  const currentOrder = Array.isArray(this.widgets['epiCurve-customStackOrder'])
    ? this.widgets['epiCurve-customStackOrder']
    : [];
  const orderedKeys = reset
    ? []
    : currentOrder
      .map((savedKey) => defaultOrder.find((key) => key == savedKey))
      .filter((key, index, values) => key !== undefined && values.findIndex((value) => value == key) == index);
  const missingKeys = defaultOrder.filter((key) => !orderedKeys.some((orderedKey) => orderedKey == key));
  const nextOrder = reset || orderedKeys.length == 0
    ? defaultOrder
    : [...orderedKeys, ...missingKeys];

  this.widgets['epiCurve-customStackOrder'] = nextOrder;
}

private setStackOrderItemsFromInternalOrder(internalOrder) {
  this.customStackOrderItems = [...internalOrder].reverse().map((key) => ({
    label: this.getTooltipLabel(key),
    value: key,
    color: this.widgets['epiCurve-stackColorBy'] == 'Node Color' ? this.localColorMap(key) : this.getStackGroupColor(key),
    transparency: this.getStackGroupTransparency(key),
  }));
}

private initializeCustomStackOrder(reset = false) {
  const colorVariable = this.getCurrentStackColorVariable();
  if (colorVariable == 'None') {
    this.customStackOrderItems = [];
    this.widgets['epiCurve-customStackOrder'] = [];
    return;
  }

  const keys = this.getCurrentStackKeys(colorVariable);
  this.vnodes = JSON.parse(JSON.stringify(this.commonService.session.data.nodes));
  const fieldIndex = this.selectedGraphType == 'Multi: Overlay'
    ? this.getOverlayStackBarIndex()
    : null;
  const orderedKeys = this.getCustomOrderedStackKeys(keys, colorVariable, reset, fieldIndex);
  this.setStackOrderItemsFromInternalOrder(orderedKeys);
}

private getStackStyleKey(value): string {
  return value == null ? 'null' : `${typeof value}:${String(value)}`;
}

private getStackGroupColor(value): string {
  const colors = this.widgets['epiCurve-stackGroupColors'] || {};
  const key = this.getStackStyleKey(value);
  if (!colors[key]) {
    colors[key] = this.localColorMap(value) || this.commonService.thirtyColorPalette[0] || '#999999';
    this.widgets['epiCurve-stackGroupColors'] = colors;
  }

  return colors[key];
}

private getStackGroupTransparency(value): number {
  const transparencies = this.widgets['epiCurve-stackGroupTransparencies'] || {};
  const transparency = Number(transparencies[this.getStackStyleKey(value)]);
  if (!Number.isFinite(transparency)) {
    return 0;
  }

  return this.clampStackAlpha(transparency);
}

private setStackGroupColor(value, color): void {
  const colors = this.widgets['epiCurve-stackGroupColors'] || {};
  colors[this.getStackStyleKey(value)] = color;
  this.widgets['epiCurve-stackGroupColors'] = colors;
}

private setStackGroupTransparency(value, transparency): void {
  const transparencies = this.widgets['epiCurve-stackGroupTransparencies'] || {};
  const numericTransparency = Number(transparency);
  transparencies[this.getStackStyleKey(value)] = Number.isFinite(numericTransparency)
    ? this.clampStackAlpha(numericTransparency)
    : 0;
  this.widgets['epiCurve-stackGroupTransparencies'] = transparencies;
}

private getStackFill(value): string {
  if (this.widgets['epiCurve-stackColorBy'] == 'Node Color') {
    return this.localColorMap(value);
  }

  return this.getStackGroupColor(value);
}

private getStackOpacity(value): number {
  if (this.widgets['epiCurve-stackColorBy'] == 'Node Color') {
    return 1;
  }

  return this.clampStackAlpha(1 - this.getStackGroupTransparency(value));
}

private clampStackAlpha(value): number {
  return Number(Math.min(1, Math.max(0, Number(value))).toFixed(4));
}

private getCurrentStackColorVariable() {
  const colorVariable = this.commonService.session.style.widgets['node-color-variable'];
  if (this.widgets['epiCurve-stackColorBy'] == 'Node Color') {
    return colorVariable != 'None' ? colorVariable : 'None';
  }

  return this.widgets['epiCurve-stackColorBy'];
}

private getCurrentStackKeys(colorVariable) {
  if (colorVariable == 'None') {
    return [];
  }

  if (this.widgets['epiCurve-stackColorBy'] == 'Node Color') {
    const continuousScale = this.getActiveContinuousNodeScale();
    if (continuousScale) {
      this.continuousNodeScale = continuousScale;
      this.continuousColorBins = this.buildContinuousColorBins(continuousScale);
      return this.continuousColorBins.map(bin => bin.key);
    }
    const nodeColorKeys = this.commonService.session.style.nodeColorsTableKeys[colorVariable] || [];
    return nodeColorKeys.map(value => value=='null' ? null: value);
  }

  let keys = [];
  this.commonService.session.data.nodes.forEach((node) => {
    if (!node.visible) return;
    if (!keys.some(value => value == node[colorVariable])) {
      keys.push(node[colorVariable])
    }
  })

  return keys;
}

private hasValidStackDate(node, fieldIndex: number | null = null) {
  const dateField = fieldIndex == null
    ? this.SelectedDateFieldVariable
    : this.widgets['epiCurve-date-fields']?.[fieldIndex];
  const value = node?.[dateField];
  return this.parseEpiCurveDate(value) != null;
}

private getStackOrderWeight(node, fieldIndex: number | null): number {
  if (fieldIndex == null || this.getSeriesAggregation(fieldIndex) != 'Sum') {
    return 1;
  }

  const valueField = this.widgets['epiCurve-value-fields']?.[fieldIndex];
  return this.isSeriesNumericValueUsable(node?.[valueField]) ? Number(node[valueField]) : 0;
}

private measureChartText(text: string, size: number, weight: string | number = 'normal'): number {
  this.textCanvas ??= document.createElement('canvas');
  const context = this.textCanvas.getContext('2d');
  if (!context) return String(text).length * size * 0.6;
  context.font = weight + ' ' + size + 'px ' + this.epiCurveFontFamily;
  return context.measureText(String(text)).width;
}

private wrapChartText(text: string, width: number, size: number, weight: string | number = 'normal'): string[] {
  const words = String(text).trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? line + ' ' + word : word;
    if (this.measureChartText(candidate, size, weight) <= width) { line = candidate; continue; }
    if (line) { lines.push(line); line = ''; }
    for (const character of Array.from(word)) {
      if (line && this.measureChartText(line + character, size, weight) > width) { lines.push(line); line = ''; }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

private writeChartText(selection, lines: string[], lineHeight: number, center = false): void {
  const x = Number(selection.attr('x')) || 0;
  selection.attr('aria-label', lines.join(' '));
  lines.forEach((line, index) => selection.append('tspan').attr('x', x)
    .attr('dy', index == 0 ? (center ? -(lines.length - 1) * lineHeight / 2 : 0) : lineHeight)
    .text(line + (index < lines.length - 1 ? ' ' : '')));
}

private getLayoutLegendSections(): EpiCurveLegendSection[] {
  if (this.selectedGraphType != 'Single Date Field') {
    return [{ id: 'series', title: '', items: this.visibleSeriesIndexes.filter(i => this.isSeriesConfigurationValid(i))
      .map(i => ({ label: this.getSeriesLabel(i), color: '', seriesType: this.getSeriesType(i) == 'Line' ? 'line' : 'bar' })) }];
  }
  const field = this.getCurrentStackColorVariable();
  const stacked = this.widgets['epiCurve-stackColorBy'] != 'None' && field && field != 'None';
  return [{ id: 'series', title: stacked ? this.getTooltipLabel(field) + ':' : '',
    items: (stacked ? this.getCurrentStackKeys(field) : [this.SelectedDateFieldVariable])
      .map(key => ({ label: this.getTooltipLabel(key), color: '', seriesType: 'bar' })) }];
}

private axisHasSeries(axis: EpiCurveAxis): boolean {
  return this.selectedGraphType == 'Single Date Field' ? axis == 'Left' : this.visibleSeriesIndexes
    .some(i => this.isSeriesConfigurationValid(i) && this.getSeriesAxis(i) == axis);
}

private getAxisTickWidth(axis: EpiCurveAxis): number {
  const nodes = this.commonService.session.data.nodes || [];
  let upper = nodes.length;
  if (this.selectedGraphType != 'Single Date Field') {
    this.visibleSeriesIndexes.filter(i => this.isSeriesConfigurationValid(i) && this.getSeriesAxis(i) == axis).forEach(i => {
      if (this.getSeriesAggregation(i) == 'Count') return;
      const values = nodes.map(node => node[this.widgets['epiCurve-value-fields'][i]])
        .filter(value => this.isSeriesNumericValueUsable(value)).map(Number);
      upper = Math.max(upper, d3.sum(values));
    });
  }
  const paddedUpper = d3.scaleLinear().domain([0, Math.max(1, upper * 1.1)]).nice().domain()[1];
  return Math.max(this.measureChartText('0', this.labelSize), this.measureChartText(this.formatNumericValue(paddedUpper), this.labelSize));
}

private layoutChartAnnotations(plotWidth: number, topOffset = 0): number {
  this.annotationLayout = [];
  if (!this.widgets['epiCurve-showAnnotations'] || !this.timeDomainStart || !this.timeDomainEnd) return 0;
  const size = Number(this.widgets['epiCurve-annotationSize']);
  const lineHeight = Math.ceil(size * 1.3);
  const lanes: Array<{ right: number; height: number }> = [];
  const entries = this.annotations.filter(annotation => !this.getAnnotationValidationMessage(annotation))
    .sort((a, b) => +this.parseEpiCurveDate(a.date) - +this.parseEpiCurveDate(b.date));
  const placements = entries.map(annotation => {
    const x = (+this.parseEpiCurveDate(annotation.date) - +this.timeDomainStart) / (+this.timeDomainEnd - +this.timeDomainStart) * plotWidth;
    const width = Math.min(plotWidth, Math.max(80, Math.min(plotWidth * 0.6, this.measureChartText(annotation.label, size) + 8)));
    const lines = this.wrapChartText(annotation.label, width - 8, size);
    const left = Math.min(Math.max(0, x - width / 2), plotWidth - width);
    let lane = lanes.findIndex(row => row.right + 12 <= left);
    if (lane < 0) { lane = lanes.length; lanes.push({right: 0, height: 0}); }
    lanes[lane].right = left + width;
    lanes[lane].height = Math.max(lanes[lane].height, lines.length * lineHeight + 10);
    return { annotation, x, left, lines, lane };
  });
  this.annotationLayout = placements.map(({ lane, ...entry }) => ({...entry,
    top: topOffset + 6 + lanes.slice(0, lane).reduce((total, row) => total + row.height, 0) }));
  return lanes.reduce((total, lane) => total + lane.height, 0);
}

updateSizes(legendSections: EpiCurveLegendSection[] = []) {
  const wrapper = $(this.epiCurveElement.nativeElement).parent();
  const viewportWidth = Math.max(1, wrapper.width() || 600);
  const viewportHeight = Math.max(1, (wrapper.height() || 450) - 50);
  const sections = legendSections.length ? legendSections : this.getLayoutLegendSections();
  const legendMetrics = this.getLegendLayoutMetrics();
  const aggregationLegendWidth = this.widgets['epiCurve-legendPosition'] == 'Hide' ? 0
    : Math.max(0, ...sections.flatMap(section => section.items.map(item => {
      const suffix = item.label.match(/ \((?:Ave\.|Median|Last|Sum)\)$/)?.[0];
      if (!suffix) return 0;
      const markerWidth = legendMetrics.markerRadius * (item.seriesType == 'line' ? 4 : 2);
      return Math.ceil(legendMetrics.horizontalPadding * 2 + markerWidth + legendMetrics.markerTextGap
        + this.measureChartText('…' + suffix, legendMetrics.fontSize) + 4);
    })));
  const lineHeight = Math.ceil(this.labelSize * 1.25);
  const tickHeight = Math.ceil(this.labelSize * 1.7) + 8;
  const leftTickWidth = this.getAxisTickWidth('Left');
  const rightTickWidth = this.getAxisTickWidth('Right');
  let plotHeight = Math.max(180, viewportHeight - 120);
  let axisSpace = 0;
  let footnoteHeight = 0;
  for (let pass = 0; pass < 3; pass++) {
    this.leftTitleLines = this.wrapChartText(this.getAxisLabel('epiCurve-leftYAxisLabel', this.getDefaultYAxisLabel('Left')), plotHeight, this.labelSize);
    this.rightTitleLines = this.wrapChartText(this.getAxisLabel('epiCurve-rightYAxisLabel', this.getDefaultYAxisLabel('Right')), plotHeight, this.labelSize);
    this.margin.left = this.axisHasSeries('Left') ? Math.ceil(this.leftTitleLines.length * lineHeight + leftTickWidth + 24) : 12;
    this.margin.right = this.axisHasSeries('Right') ? Math.ceil(this.rightTitleLines.length * lineHeight + rightTickWidth + 24) : 16;
    this.width = Math.max(160, this.labelSize * 6, aggregationLegendWidth, viewportWidth - this.margin.left - this.margin.right);
    const textWidth = this.width + this.margin.left + this.margin.right - 24;
    const chartTitle = this.widgets['epiCurve-chartTitle'].trim();
    const footnote = this.widgets['epiCurve-footnote'].trim();
    this.chartTitleLines = chartTitle ? this.wrapChartText(chartTitle, textWidth, this.getChartTitleSize(), 600) : [];
    this.footnoteLines = footnote ? this.wrapChartText(footnote, textWidth, this.labelSize) : [];
    const titleHeight = this.chartTitleLines.length ? this.chartTitleLines.length * Math.ceil(this.getChartTitleSize() * 1.25) + 12 : 0;
    footnoteHeight = this.footnoteLines.length ? this.footnoteLines.length * lineHeight + 12 : 0;
    this.xTitleLines = this.wrapChartText(this.getAxisLabel('epiCurve-xAxisLabel', this.getDefaultXAxisLabel()), this.width - 12, this.labelSize);
    axisSpace = tickHeight + this.xTitleLines.length * lineHeight + 18;
    const legendHeight = this.widgets['epiCurve-legendPosition'] == 'Bottom' ? this.getBottomLegendSectionsHeight(sections, this.width) : 0;
    this.margin.bottom = axisSpace + legendHeight + 20 + footnoteHeight;
    this.margin.top = titleHeight + Math.max(12, this.layoutChartAnnotations(this.width, titleHeight) + 14);
    const verticalLegendHeight = this.widgets['epiCurve-legendPosition'] != 'Bottom' && this.widgets['epiCurve-legendPosition'] != 'Hide'
      ? sections.reduce((sum, section) => sum + (section.items.length + (section.title ? 1 : 0)) * this.getLegendLayoutMetrics().rowHeight + 12, 0) : 0;
    plotHeight = Math.max(180, verticalLegendHeight + 20, viewportHeight - this.margin.top - this.margin.bottom);
  }
  this.height = plotHeight;
  this.middle = this.height / 2;
  this.legendStartY = this.height + axisSpace + this.getLegendLayoutMetrics().fontSize;
  this.footnoteY = this.margin.top + this.height + this.margin.bottom - footnoteHeight + this.labelSize;
  $(this.epiCurveElement.nativeElement).height(viewportHeight + 50);
}

getTimes(fields) {
  let times = [];
  this.vnodes = JSON.parse(JSON.stringify(this.commonService.session.data.nodes));
  this.vnodes.forEach(d => {
    fields.forEach(field => {
      const time = this.parseEpiCurveDate(d[field as string]); // Cast 'field' as string
      if (time) {
        d[field as string] = time.toDate();
        times.push(d[field as string]); // Cast 'field' as string
      } else {
        d[field as string] = null; // Cast 'field' as string
      }
    })
  });

  return times;
}

private getBinDateRange(bin): string {
  if (!bin || !bin.x0 || !bin.x1) {
    return "Date range: Unknown";
  }

  const start = moment(bin.x0);
  let end = moment(bin.x1).subtract(1, "day");

  if (!start.isValid() || !end.isValid()) {
    return "Date range: Unknown";
  }

  if (end.isBefore(start)) {
    end = moment(bin.x1);
  }
  if (this.widgets['epiCurve-binSize'] == 'Day') {
    return `Date: ${start.format("MMM D, YYYY")}`
  } else {
    return `Date range: ${start.format("MMM D, YYYY")} - ${end.format("MMM D, YYYY")}`;
  }
}

private getCount(count): number {
  return Number.isFinite(count) ? count : 0;
}

private getBinCount(bin): number | null {
  if (bin?.isMissing) {
    return null;
  }
  if (!bin) {
    return 0;
  }

  if (bin.displayCount != null) {
    return this.getCount(bin.displayCount);
  }

  if (this.widgets['epiCurve-cumulative']) {
    return this.getCount(bin.cumulativeCount != null ? bin.cumulativeCount : bin.length);
  }

  return this.getCount(bin.binCount != null ? bin.binCount : bin.length);
}

private getSegmentCount(bin, segmentIndex): number {
  if (!bin) {
    return 0;
  }

  if (this.widgets['epiCurve-cumulative']) {
    return this.getCount(bin.cumulativeSegmentCounts?.[segmentIndex]);
  }

  return this.getCount(bin.segmentCounts?.[segmentIndex]);
}

private getTooltipLabel(value): string {
  const continuousBin = this.continuousColorBins.find(bin => bin.key === value);
  if (continuousBin) {
    return continuousBin.label;
  }
  if (value == null) {
    return "(Empty)";
  }

  return this.commonService.capitalize(value.toString().replace(/_/g, " "));
}

private getSingleBinTooltip(bin, field, segmentLabel = undefined, segmentCount = undefined): string {
  const fieldLabel = this.getTooltipLabel(field);
  const lines = [
    this.getBinDateRange(bin)
  ];

  if (segmentLabel !== undefined) {
    lines.push(`${this.getTooltipLabel(segmentLabel)}: ${this.getCount(segmentCount)}`);
    lines.push(`${fieldLabel} total: ${this.getBinCount(bin)}`);
  } else {
    lines.push(`${fieldLabel}: ${this.getBinCount(bin)}`);
  }

  return lines.join("\n");
}

private getMultiBinTooltip(seriesLabels, bins, binIndex): string {
  const firstAvailableBin = bins.find(fieldBins => fieldBins?.[binIndex])?.[binIndex];
  const lines = [
    this.getBinDateRange(firstAvailableBin)
  ];

  seriesLabels.forEach((seriesLabel, seriesIndex) => {
    lines.push(`${seriesLabel}: ${this.formatNumericValue(this.getBinCount(bins[seriesIndex]?.[binIndex]))}`);
  });

  return lines.join("\n");
}

private getMultiStackBinTooltip(
  bin,
  stackKey,
  segmentValue: number,
  colorVariable: string,
  barSeriesLabel: string,
  seriesLabels: string[],
  bins,
  lineSeriesIndexes: number[],
  binIndex: number,
): string {
  const lines = [
    this.getBinDateRange(bin),
    `${this.getTooltipLabel(colorVariable)} — ${this.getTooltipLabel(stackKey)}: ${this.formatNumericValue(segmentValue)}`,
    `${barSeriesLabel} total: ${this.formatNumericValue(this.getBinCount(bin))}`,
  ];

  lineSeriesIndexes.forEach(seriesIndex => {
    lines.push(`${seriesLabels[seriesIndex]}: ${this.formatNumericValue(this.getBinCount(bins[seriesIndex]?.[binIndex]))}`);
  });

  return lines.join("\n");
}

private formatNumericValue(value: number | null): string {
  if (value == null) {
    return 'No data';
  }
  const numericValue = this.getCount(value);
  return numericValue.toLocaleString(undefined, {
    maximumFractionDigits: Number.isInteger(numericValue) ? 0 : 2,
  });
}
onLabelSizeChange() {
  this.widgets['epiCurve-labelSize'] = Number(this.labelSize);
  this.refresh();
}

updateAxes(showRightAxis = false) {
  const xAxis = this.configureXAxisSettings();
  const candidates = xAxis.tickValues() || this.x.ticks(...xAxis.tickArguments());
  let formatTick = xAxis.tickFormat() || this.x.tickFormat(...xAxis.tickArguments());
  const labels = candidates.map(value => String(formatTick(value) ?? '')).filter(Boolean);
  if (labels.length && labels.every(label => /^[A-Za-z]{3} \d{4}$/.test(label))
      && labels.some(label => this.measureChartText(label, this.labelSize) > this.width / 2)) {
    formatTick = d3.timeFormat('%b %y');
    xAxis.tickFormat(formatTick);
  }
  let previousRight = -Infinity;
  const fittingTicks = candidates.filter(value => {
    const label = formatTick(value);
    if (label == null || label === '') return false;
    const textWidth = this.measureChartText(String(label), this.labelSize);
    const left = Math.max(0, Math.min(this.width - textWidth, this.x(value) - textWidth / 2));
    if (left < previousRight + 12) return false;
    previousRight = left + textWidth;
    return true;
  });
  xAxis.tickValues(fittingTicks).tickSizeOuter(0);
  const createTickValues = (scale, axis: EpiCurveAxis) => {
    const tickCount = Math.max(2, Math.min(10, Math.floor(this.height / (this.labelSize * 2.2))));
    const countOnly = this.selectedGraphType == 'Single Date Field' || this.visibleSeriesIndexes
      .filter(index => this.isSeriesConfigurationValid(index) && this.getSeriesAxis(index) == axis)
      .every(index => this.getSeriesAggregation(index) == 'Count');
    return scale.ticks(tickCount).filter(value => !countOnly || Number.isInteger(value));
  };
  const lineHeight = Math.ceil(this.labelSize * 1.25);
  const tickHeight = Math.ceil(this.labelSize * 1.7) + 8;
  const xAxisGroup = this.svg.append('g').attr('class', 'axis axis--x')
    .attr('transform', 'translate(' + this.margin.left + ', ' + (this.margin.top + this.height) + ')')
    .call(xAxis).attr('font-size', this.labelSize);
  xAxisGroup.selectAll('.tick text').attr('text-anchor', 'middle').attr('x', value => {
    const width = this.measureChartText(String(formatTick(value)), this.labelSize);
    return Math.max(0, Math.min(this.width - width, this.x(value) - width / 2)) + width / 2 - this.x(value);
  });
  const drawY = (axis: EpiCurveAxis, scale, right: boolean) => {
    const axisGenerator = (right ? d3.axisRight(scale) : d3.axisLeft(scale)).tickValues(createTickValues(scale, axis))
      .tickFormat((value: number) => this.formatNumericValue(Number(value))).tickSizeOuter(0);
    this.svg.append('g').attr('class', right ? 'axis axis--y-right' : 'axis axis--y')
      .attr('transform', 'translate(' + (this.margin.left + (right ? this.width : 0)) + ', ' + this.margin.top + ')')
      .call(axisGenerator).attr('font-size', this.labelSize);
    const title = this.svg.append('text').attr('class', 'y label label--' + axis.toLowerCase())
      .attr('text-anchor', 'middle').attr('font-size', this.labelSize)
      .attr('transform', 'translate(' + (right
        ? this.margin.left + this.width + this.margin.right - 8 - this.labelSize - (this.rightTitleLines.length - 1) * lineHeight / 2
        : 8 + this.labelSize + (this.leftTitleLines.length - 1) * lineHeight / 2)
        + ', ' + (this.margin.top + this.height / 2) + ') rotate(' + (right ? 90 : -90) + ')');
    this.writeChartText(title, right ? this.rightTitleLines : this.leftTitleLines, lineHeight, true);
  };
  if (this.axisHasSeries('Left')) drawY('Left', this.y, false);
  if (showRightAxis && this.yRight) drawY('Right', this.yRight, true);
  const xTitle = this.svg.append('text').attr('class', 'x label').attr('text-anchor', 'middle')
    .attr('font-size', this.labelSize).attr('x', this.margin.left + this.width / 2)
    .attr('y', this.margin.top + this.height + tickHeight + this.labelSize);
  this.writeChartText(xTitle, this.xTitleLines, lineHeight);
  this.renderChartText();
  this.renderAnnotations();
  this.applyEpiCurveFontFamily();
}

private getChartTitleSize(): number {
  return Math.max(16, this.labelSize + 4);
}

private renderChartText(): void {
  if (this.chartTitleLines.length) {
    const size = this.getChartTitleSize();
    const title = this.svg.append('text').attr('class', 'epiCurve-chart-title')
      .attr('text-anchor', 'middle').attr('font-size', size).attr('font-weight', 600)
      .attr('x', (this.width + this.margin.left + this.margin.right) / 2).attr('y', size + 6);
    this.writeChartText(title, this.chartTitleLines, Math.ceil(size * 1.25));
  }
  if (this.footnoteLines.length) {
    const footnote = this.svg.append('text').attr('class', 'epiCurve-footnote')
      .attr('font-size', this.labelSize).attr('x', 12).attr('y', this.footnoteY);
    this.writeChartText(footnote, this.footnoteLines, Math.ceil(this.labelSize * 1.25));
  }
}

private renderAnnotations(): void {
  const size = Number(this.widgets['epiCurve-annotationSize']);
  this.annotationLayout.forEach(({annotation, x, left, top, lines}) => {
    const group = this.svg.append('g').attr('class', 'epiCurve-annotation').attr('role', 'img')
      .attr('data-annotation-date', annotation.date).attr('aria-label', annotation.date + ': ' + annotation.label);
    group.append('line').attr('class', 'epiCurve-annotation-guide')
      .attr('x1', this.margin.left + x).attr('x2', this.margin.left + x)
      .attr('y1', this.margin.top - 4).attr('y2', this.margin.top + this.height)
      .attr('stroke', annotation.color).attr('stroke-width', 1).attr('stroke-dasharray', '4 3');
    const label = group.append('text').attr('class', 'epiCurve-annotation-label')
      .attr('x', this.margin.left + left + 4).attr('y', top + size).attr('fill', annotation.color)
      .attr('font-size', size).attr('font-weight', 500);
    this.writeChartText(label, lines, Math.ceil(size * 1.3));
    group.append('title').text(annotation.date + ': ' + annotation.label);
  });
}

private fitLegendTextToWidth(textSelection, fullLabel: string, maxWidth: number, legendFontSize: number): number {
  const textNode = textSelection.node() as SVGTextElement;
  const safeMaxWidth = Math.max(0, maxWidth);
  const measureText = () => {
    if (textNode && typeof textNode.getComputedTextLength == 'function') {
      return textNode.getComputedTextLength();
    }

    return String(textSelection.text() || '').length * legendFontSize * 0.55;
  };

  textSelection
    .text(fullLabel)
    .attr('data-full-label', fullLabel);

  if (measureText() <= safeMaxWidth) {
    return measureText();
  }

  const ellipsis = '…';
  // Keep the statistic visible when otherwise identical field names are shortened.
  const suffix = fullLabel.match(/ \((?:Ave\.|Median|Last|Sum)\)$/)?.[0] || '';
  const prefix = suffix ? fullLabel.slice(0, -suffix.length) : fullLabel;
  let longestFit = '';
  let low = 0;
  let high = prefix.length;

  while (low <= high) {
    const midpoint = Math.floor((low + high) / 2);
    const candidate = `${prefix.slice(0, midpoint).trimEnd()}${ellipsis}${suffix}`;
    textSelection.text(candidate);

    if (measureText() <= safeMaxWidth) {
      longestFit = candidate;
      low = midpoint + 1;
    } else {
      high = midpoint - 1;
    }
  }

  if (!longestFit && suffix) {
    textSelection.text(suffix.trim());
    if (measureText() <= safeMaxWidth) longestFit = suffix.trim();
  }

  textSelection
    .text(longestFit)
    .attr('aria-label', fullLabel);
  return measureText();
}

private getLegendLayoutMetrics() {
  const fontSize = Math.max(6, Number(this.legendLabelSize || 15));
  return {
    fontSize,
    fontSizePx: `${fontSize}px`,
    markerRadius: Math.max(4, Math.round(fontSize * 0.35)),
    markerTextGap: Math.max(8, Math.round(fontSize * 0.65)),
    rowHeight: Math.max(22, Math.round(fontSize * 1.9)),
    charWidth: Math.max(5.5, fontSize * 0.55),
    itemGap: Math.max(24, Math.round(fontSize * 1.8)),
    sectionGap: Math.max(12, Math.round(fontSize * 0.9)),
    horizontalPadding: Math.max(12, Math.round(fontSize * 0.8)),
  };
}

private getLegendItemWidth(
  item: EpiCurveLegendItem,
  metrics: ReturnType<TimelineComponent['getLegendLayoutMetrics']>,
): number {
  const markerHalfWidth = item.seriesType == 'line'
    ? metrics.markerRadius * 2
    : metrics.markerRadius;
  return markerHalfWidth * 2
    + metrics.markerTextGap
    + Math.ceil(this.measureChartText(String(item.label || '(Empty)'), metrics.fontSize)) + 2
    + metrics.itemGap;
}

private getBottomLegendSectionRowCount(
  section: EpiCurveLegendSection,
  availableWidth: number,
  metrics: ReturnType<TimelineComponent['getLegendLayoutMetrics']>,
): number {
  let rowCount = 0;
  let usedWidth = 0;

  section.items.forEach(item => {
    const itemWidth = Math.min(availableWidth, this.getLegendItemWidth(item, metrics));
    if (rowCount == 0 || (usedWidth > 0 && usedWidth + itemWidth > availableWidth)) {
      rowCount += 1;
      usedWidth = itemWidth;
    } else {
      usedWidth += itemWidth;
    }
  });

  return rowCount;
}

private getBottomLegendSectionsHeight(
  sections: EpiCurveLegendSection[],
  plotWidth: number,
): number {
  const metrics = this.getLegendLayoutMetrics();
  const availableWidth = Math.max(1, plotWidth - metrics.horizontalPadding * 2);

  return sections.reduce((height, section, sectionIndex) => {
    const itemRows = this.getBottomLegendSectionRowCount(section, availableWidth, metrics);
    return height
      + (sectionIndex > 0 ? metrics.sectionGap : 0)
      + (section.title ? metrics.rowHeight : 0)
      + itemRows * metrics.rowHeight;
  }, 0);
}

private generateLegendSections(epiCurve, sections: EpiCurveLegendSection[]): void {
  const position = this.widgets['epiCurve-legendPosition'];
  if (position == 'Hide' || !sections.length) return;
  const metrics = this.getLegendLayoutMetrics();
  const right = position == 'Right';
  const bottom = position == 'Bottom';
  const inset = metrics.horizontalPadding;
  const availableWidth = Math.max(1, this.width - inset * 2);
  let y = bottom ? (this.legendStartY || this.height + Math.max(58, this.labelSize * 4.2)) : metrics.rowHeight;
  sections.forEach((section, sectionIndex) => {
    const group = epiCurve.append('g').attr('class', 'epiCurve-legend-section epiCurve-legend-section--' + section.id)
      .attr('data-legend-section', section.id).attr('role', 'group').attr('aria-label', section.title || 'Series');
    if (sectionIndex) y += metrics.sectionGap;
    const titleX = right ? this.width - inset : inset;
    if (section.title) {
      const title = group.append('text').attr('class', 'epiCurve-legend-section-title')
        .attr('x', titleX).attr('y', y).attr('text-anchor', right ? 'end' : 'start')
        .style('font-size', metrics.fontSizePx).style('font-weight', 600).attr('alignment-baseline', 'middle');
      this.fitLegendTextToWidth(title, section.title, availableWidth, metrics.fontSize);
      y += metrics.rowHeight;
    }
    let used = 0;
    section.items.forEach((item, itemIndex) => {
      const halfMarker = item.seriesType == 'line' ? metrics.markerRadius * 2 : metrics.markerRadius;
      const itemWidth = Math.min(availableWidth, this.getLegendItemWidth(item, metrics));
      if (bottom && used > 0 && used + itemWidth > availableWidth) { used = 0; y += metrics.rowHeight; }
      const x = bottom ? inset + used : position == 'Top'
        ? Math.max(inset, (this.width - Math.min(availableWidth, this.getLegendItemWidth(item, metrics))) / 2) : inset;
      const label = group.append('text').attr('class', 'epiCurve-legend-label').attr('data-legend-section', section.id)
        .attr('data-series-index', itemIndex).attr('x', right ? this.width - inset : x + halfMarker * 2 + metrics.markerTextGap)
        .attr('y', y).attr('text-anchor', right ? 'end' : 'start').style('font-size', metrics.fontSizePx)
        .attr('alignment-baseline', 'middle');
      const maxWidth = (bottom ? itemWidth : availableWidth) - halfMarker * 2 - metrics.markerTextGap
        - (bottom && itemWidth < availableWidth ? metrics.itemGap : 0);
      const labelWidth = this.fitLegendTextToWidth(label, item.label || '(Empty)', Math.max(0, maxWidth), metrics.fontSize);
      const markerX = right ? this.width - inset - labelWidth - metrics.markerTextGap - halfMarker : x + halfMarker;
      this.appendLegendMarker(group, markerX, y, metrics.markerRadius, item.color, item.opacity ?? 1, item.seriesType, item.lineStyle);
      if (bottom) used += itemWidth; else y += metrics.rowHeight;
    });
    if (bottom) y += metrics.rowHeight;
  });
}

generateLegend(epiCurve, colors, fieldNames, opacities = [], seriesTypes = [], lineStyles = [], formatLabels = true) {
  const field = this.getCurrentStackColorVariable();
  const title = this.selectedGraphType == 'Single Date Field' && this.widgets['epiCurve-stackColorBy'] != 'None' && field && field != 'None'
    ? this.getTooltipLabel(field) + ':' : '';
  this.generateLegendSections(epiCurve, [{id: 'series', title, items: fieldNames.map((name, index) => ({
    color: colors[index], label: formatLabels ? this.getTooltipLabel(name) : String(name ?? '(Empty)'),
    opacity: opacities[index] ?? 1, seriesType: seriesTypes[index] || 'bar', lineStyle: lineStyles[index] || 'Solid',
  }))}]);
}

private appendLegendMarker(
  epiCurve,
  x,
  y,
  markerRadius,
  color,
  opacity,
  seriesType = 'bar',
  lineStyle = 'Solid',
): void {
  if (seriesType == 'line') {
    const normalizedLineWidth = this.getLineWidth();
    epiCurve.append("line")
      .attr("class", "epiCurve-legend-line")
      .attr("data-line-style", lineStyle.toLowerCase())
      .attr("data-line-width", normalizedLineWidth)
      .attr("x1", x - markerRadius * 2)
      .attr("x2", x + markerRadius * 2)
      .attr("y1", y)
      .attr("y2", y)
      .attr("stroke", color)
      .attr("stroke-width", normalizedLineWidth)
      .attr("stroke-linecap", "round")
      .attr("stroke-dasharray", this.getLineDashArray(lineStyle))
      .style("opacity", opacity);
    return;
  }

  if (this.selectedGraphType == 'Multi: Overlay') {
    epiCurve.append("path")
      .attr("class", "epiCurve-legend-marker")
      .attr("data-x", x)
      .attr("data-y", y)
      .attr("d", `M ${x - markerRadius} ${y - markerRadius} h ${markerRadius * 2} v ${markerRadius * 2} h ${-markerRadius * 2} Z`)
      .style("fill", color)
      .style("stroke", "black")
      .style("opacity", opacity);
    return;
  }

  epiCurve.append("circle")
    .attr("class", "epiCurve-legend-marker")
    .attr("cx", x)
    .attr("cy", y)
    .attr("r", markerRadius)
    .style("fill", color)
    .style("opacity", opacity);
}

private setupEventListeners(): void {

  $('#timeline-play').click(() => {
    if (this.isPlaying) {
      $('#timeline-play').html('<span class="oi oi-media-play"></span>');
      this.stopTimeline();
    } else {
      $('#timeline-play').html('<span class="oi oi-media-pause"></span>');
      this.startTimeline();
    }
  });

  $('#timeline-speed').on('change', () => {
    this.setTimer();
  });

  this.container.on('resize', () => { this.goldenLayoutComponentResize() })
  this.container.on('hide', () => { 
    this.viewActive = false; 
    this.cdref.detectChanges();
  })
  this.container.on('show', () => { 
    this.viewActive = true; 
    this.cdref.detectChanges();
  })
}

/**
 * Updates this.timeDomainStart and this.timeDomainEnd based on dates and this.widgets['epiCurve-binSize'];
 * 
 * @param times array of date objects
 * @returns return a d3 time range such as d3.timeMonth.range()
 */
calculateBinInterval(times) {
  const validTimes = (times || []).filter(time => Number.isFinite(new Date(time).getTime()));
  if (validTimes.length == 0) {
    this.timeDomainStart = undefined;
    this.timeDomainEnd = undefined;
    return 0;
  }

  let minTime = Math.min(...validTimes);
  let maxTime = Math.max(...validTimes);

  if (this.widgets['epiCurve-binSize'] == 'Day') {
    //@ts-ignore
    this.timeDomainStart = d3.timeMonth(minTime);
    //@ts-ignore
    this.timeDomainEnd = d3.timeMonth.ceil(maxTime);
    if (this.timeDomainEnd.getTime() <= this.timeDomainStart.getTime()) {
      this.timeDomainEnd = d3.timeMonth.offset(this.timeDomainStart, 1);
    }
    return d3.timeDay.range(this.timeDomainStart, this.timeDomainEnd);
  } else if (this.widgets['epiCurve-binSize'] == 'Week') {
    this.timeDomainStart = d3.timeMonday.floor(new Date(minTime));
    this.timeDomainEnd = d3.timeMonday.ceil(new Date(maxTime));
    if (this.timeDomainEnd.getTime() <= maxTime) {
      this.timeDomainEnd = d3.timeMonday.offset(this.timeDomainEnd, 1);
    }
    return d3.timeMonday.range(this.timeDomainStart, this.timeDomainEnd);
  } else if (this.widgets['epiCurve-binSize'] == 'Month') {
    //@ts-ignore
    this.timeDomainStart = d3.timeMonth(minTime);
    //@ts-ignore
    this.timeDomainEnd = d3.timeMonth.ceil(maxTime);
    if (this.timeDomainEnd.getTime() <= this.timeDomainStart.getTime()) {
      this.timeDomainEnd = d3.timeMonth.offset(this.timeDomainStart, 1);
    }
    return d3.timeMonth.range(this.timeDomainStart, this.timeDomainEnd);
  } else if (this.widgets['epiCurve-binSize'] == 'Quarter') {
    //@ts-ignore
    this.timeDomainStart = d3.timeMonth(minTime, 3);
    //@ts-ignore
    this.timeDomainEnd = d3.timeMonth.ceil(maxTime, 3);
    // for quarter we may need to update earliest month so that quarters are consistant (always start on Jan, April, July, or October)
    if ([1, 2].includes(this.timeDomainStart.getMonth())){
      this.timeDomainStart.setMonth(0);
    } else if ([4,5].includes(this.timeDomainStart.getMonth())) {
      this.timeDomainStart.setMonth(3);
    } else if ([7,8].includes(this.timeDomainStart.getMonth())) {
      this.timeDomainStart.setMonth(6);
    } else if ([10,11].includes(this.timeDomainStart.getMonth())) {
      this.timeDomainStart.setMonth(9);
    }
    if (this.timeDomainEnd.getTime() <= this.timeDomainStart.getTime()) {
      this.timeDomainEnd = d3.timeMonth.offset(this.timeDomainStart, 3);
    }
    return d3.timeMonth.range(this.timeDomainStart, this.timeDomainEnd, 3);
  } else if (this.widgets['epiCurve-binSize'] == 'Year') {
    //@ts-ignore
    this.timeDomainStart = d3.timeYear(minTime);
    //@ts-ignore
    this.timeDomainEnd = d3.timeYear.ceil(maxTime);
    if (this.timeDomainEnd.getTime() <= this.timeDomainStart.getTime()) {
      this.timeDomainEnd = d3.timeYear.offset(this.timeDomainStart, 1);
    }
    return d3.timeYear.range(this.timeDomainStart, this.timeDomainEnd);
  } else {
    alert("Invalid bin size selected");
    return 0;
  }

}

/**
 * @returns updated bins with new attributes. bin.length2 is array of height of each group (ie. 'M', 'F') needed for that bin interval, bin.height represents the offset of that group.
 * 
 * Also returns maxCount which is used for setting y axis max value
 */
updateBins(bins, colorVariable='None', nodeColorKeys=undefined) {
  let maxCount = 0;
  bins.forEach(bin => {
    bin.binCount = bin.length;
  });
  // cumulative with multiple colors per column
  if (this.widgets['epiCurve-stackColorBy'] != 'None' && this.widgets['epiCurve-cumulative'] && colorVariable != 'None') { //useNodeColors
    //heights represents the size of each rect, offset represent the offset of each rect
    let heights = new Array(nodeColorKeys.length).fill(0);
    let offsets = new Array(nodeColorKeys.length).fill(0);
    bins.forEach(bin => {
      bin.length2 = [];
      bin.height = [];
      bin.segmentCounts = [];
      bin.cumulativeSegmentCounts = [];
      nodeColorKeys.forEach((value, ind) => {
        let currentCount = bin.filter((obj)=> this.getNodeStackValue(obj, colorVariable)==value).length
        bin.segmentCounts.push(currentCount);
        heights[ind] += currentCount;
        bin.cumulativeSegmentCounts.push(heights[ind]);
        bin.length2.push(heights[ind]);
        offsets[ind] = bin.length2.reduce((paritalSum, a)=> paritalSum+a,0);
        bin.height.push(offsets[ind]);
        
      })
      maxCount += bin.length;
      bin.cumulativeCount = maxCount;
    })
    // noncumulative with multiple colors per column
  } else if (this.widgets['epiCurve-stackColorBy'] != 'None' && colorVariable != 'None') {
    bins.forEach(bin => {
      bin.length2 = [];
      bin.height = [];
      bin.segmentCounts = [];
      nodeColorKeys.forEach(value => {
        let currentCount = bin.filter((obj)=> this.getNodeStackValue(obj, colorVariable)==value).length
        bin.segmentCounts.push(currentCount);
        bin.length2.push(currentCount);
        bin.height.push(bin.length2.reduce((paritalSum, a)=> paritalSum+a,0));
      })
      if (bin.length > maxCount) maxCount = bin.length
    })
  // else if (useNodeColor == False || (useNodeColor && colorVariable=='None')) and using cumulative
  // cumulative with one color 
  } else if (this.widgets['epiCurve-cumulative']) {
    bins.forEach(bin => {
      maxCount += bin.length;
      bin.cumulativeCount = maxCount;
      bin.length = maxCount;
    });
    // noncumulative with one color
  } else {
    bins.forEach(bin => {
      if (bin.length > maxCount) maxCount = bin.length
    })
  }

  return [maxCount, bins]
}

/**
 * 
 * @return xAxis which is used to determine the interval and label for xAxis ticks
 */
configureXAxisSettings() {
  let xAxis;
  let numberOfDays = d3.timeDay.count(this.timeDomainStart, this.timeDomainEnd);
  const tickUnit = this.widgets['epiCurve-tickUnit'] || 'Automatic';
  const tickInterval = Math.max(1, Number(this.tickInterval) || 1);
  if (tickUnit != 'Automatic') {
    const intervals = {
      Day: d3.timeDay,
      Week: d3.timeWeek,
      Month: d3.timeMonth,
      Year: d3.timeYear,
    };
    const interval = intervals[tickUnit] || d3.timeMonth;
    const tickValues = interval.range(this.timeDomainStart, new Date(this.timeDomainEnd.getTime() + 1), tickInterval);
    const tickFormat = tickUnit == 'Year'
      ? d3.timeFormat('%Y')
      : tickUnit == 'Month'
        ? d3.timeFormat('%b %Y')
        : numberOfDays < 366
          ? d3.timeFormat('%b %-d')
          : d3.timeFormat('%b %-d, %Y');
    return d3.axisBottom(this.x).tickValues(tickValues).tickFormat(tickFormat as any);
  }
  if (this.widgets['epiCurve-binSize'] == 'Year') {
    xAxis = d3.axisBottom(this.x).ticks(d3.timeYear).tickFormat(d3.timeFormat("%Y"));
  } else if (numberOfDays<366) {
    xAxis = d3.axisBottom(this.x).ticks(d3.timeMonth.every(this.tickInterval)).tickFormat(d3.timeFormat("%b %Y"))
  } else if (this.widgets['epiCurve-binSize'] == 'Quarter') {
    xAxis = d3.axisBottom(this.x)
      .ticks(d3.timeMonth.every(this.tickInterval < 3 ? this.tickInterval * 3 : 12))
      .tickFormat((d: Date) => d <= d3.timeYear(d) ? d.getFullYear().toString() : null);
  } else {
    xAxis = d3.axisBottom(this.x)
      .ticks(d3.timeMonth.every(this.tickInterval))
      .tickFormat((d: Date) => d <= d3.timeYear(d) ? d.getFullYear().toString() : null);
  }
  return xAxis;
}

goldenLayoutComponentResize() {
  this.refresh();
  if (this.ShowEpiExportPane && this.EpiExportFileType!='svg') {
    this.setCalculatedResolution();
  }
}

// Handle the change event of the date field
onDateFieldChange(_index: number) {
  this.syncSelectedDateFieldVariables();
  this.refresh();
}

onSeriesTypeChange(index: number) {
  this.widgets['epiCurve-series-types'][index] = this.getSeriesType(index);
  this.refresh();
}

onBinSizeChange() {
  if (this.widgets['epiCurve-binSize'] == 'Year') {
    $('#epi-tick-size').slideUp();
  } else {
    if (this.widgets['epiCurve-binSize'] == 'Quarter') {
      this.tickInterval = 1;
      this.widgets['epiCurve-tickInterval'] = this.tickInterval;
    }
    $('#epi-tick-size').slideDown();
  }
  this.refresh();
}

updateSettingsRows() {
  this.ShowEpiSettingsPane = true;
  setTimeout(() => {
    if (this.selectedGraphType == 'Multi: Side by Side') {
      $('#useNodeColorRow').slideUp();
      $('.additionalDateField').slideDown();
      //$('#epi-color-select').slideUp();
    } else {
      if (this.selectedGraphType == 'Single Date Field') {
        $('.additionalDateField').slideUp();
      } else {
        $('.additionalDateField').slideDown();
      }
      $('#useNodeColorRow').slideDown();
      if (this.selectedGraphType == 'Single Date Field' && this.widgets['epiCurve-stackColorBy'] == 'None') {
        $('#epi-color-select').slideDown();
      }
    }
    //this.ShowEpiSettingsPane = false;
  }, 0)
}

onGraphTypeChange(refresh=true) {
  this.updateSettingsRows();

  this.widgets['epiCurve-graphType'] = this.selectedGraphType;
  if (refresh) this.refresh();
}

onUseNodeColorChange() {
  if (this.widgets['epiCurve-stackColorBy'] == 'None') {
    this.customStackOrderItems = [];
    if (this.selectedGraphType == 'Single Date Field') {
      $('#epi-color-select').slideDown();
    }
  } else if (this.selectedGraphType == 'Single Date Field') {
    $('#epi-color-select').slideUp();
  }
  if (this.widgets['epiCurve-stackOrder'] == 'Custom' && !this.isContinuousNodeColorStack()) {
    this.initializeCustomStackOrder(true);
  }
  this.refresh();
}

onContinuousBinCountChange(): void {
  const value = Math.round(Number(this.widgets['epiCurve-continuousBinCount']));
  this.widgets['epiCurve-continuousBinCount'] = Number.isFinite(value)
    ? Math.min(12, Math.max(2, value))
    : 5;
  this.refresh();
}

isContinuousNodeColorStack(): boolean {
  return !!this.getActiveContinuousNodeScale();
}

private getActiveContinuousNodeScale(): ResolvedVariableColorScale | null {
  if (this.widgets?.['epiCurve-stackColorBy'] !== 'Node Color') {
    return null;
  }
  const field = this.commonService.session?.style?.widgets?.['node-color-variable'];
  if (!field || field === 'None') {
    return null;
  }
  const cached = this.commonService.temp?.style?.nodeColorScale as ResolvedVariableColorScale;
  const resolved = cached?.field === field ? cached : this.commonService.resolveVariableColorScale('node', field);
  return resolved?.mode === 'continuous' ? resolved : null;
}

private buildContinuousColorBins(scale: ResolvedVariableColorScale): ContinuousEpiColorBin[] {
  const format = d3.format('.6~g');
  const { min, max } = scale.domain;
  const requestedCount = Math.min(12, Math.max(2, Math.round(Number(this.widgets['epiCurve-continuousBinCount'] ?? 5))));
  const bins: ContinuousEpiColorBin[] = [];

  if (min === max) {
    bins.push({
      key: '__mt_continuous_0',
      label: format(min),
      low: min,
      high: max,
      color: scale.colorMap(min),
    });
  } else {
    const width = (max - min) / requestedCount;
    for (let index = 0; index < requestedCount; index += 1) {
      const low = min + width * index;
      const high = index === requestedCount - 1 ? max : min + width * (index + 1);
      bins.push({
        key: `__mt_continuous_${index}`,
        label: `[${format(low)}, ${format(high)}${index === requestedCount - 1 ? ']' : ')'}`,
        low,
        high,
        color: scale.colorMap(low + (high - low) / 2),
      });
    }
  }

  if (scale.summary.missingCount + scale.summary.invalidCount > 0) {
    bins.push({
      key: '__mt_continuous_missing',
      label: 'Missing / invalid',
      color: scale.missingColor,
      missing: true,
    });
  }
  return bins;
}

private getNodeStackValue(node, colorVariable) {
  if (!this.continuousNodeScale || this.widgets['epiCurve-stackColorBy'] !== 'Node Color') {
    return node?.[colorVariable];
  }
  const parsed = parseContinuousNumber(node?.[colorVariable]);
  if (parsed.kind !== 'number') {
    return '__mt_continuous_missing';
  }
  const numericBins = this.continuousColorBins.filter(bin => !bin.missing);
  if (numericBins.length <= 1 || this.continuousNodeScale.domain.min === this.continuousNodeScale.domain.max) {
    return numericBins[0]?.key;
  }
  const { min, max } = this.continuousNodeScale.domain;
  const clamped = Math.min(max, Math.max(min, parsed.value));
  const index = clamped === max
    ? numericBins.length - 1
    : Math.floor(((clamped - min) / (max - min)) * numericBins.length);
  return numericBins[Math.min(numericBins.length - 1, Math.max(0, index))]?.key;
}

onStackOrderChange() {
  if (this.widgets['epiCurve-stackOrder'] == 'Custom') {
    this.initializeCustomStackOrder(true);
  }
  this.refresh();
}

onCustomStackOrderReorder() {
  if (this.widgets['epiCurve-stackOrder'] != 'Custom') {
    this.widgets['epiCurve-stackOrder'] = 'Custom';
  }
  this.widgets['epiCurve-customStackOrder'] = [...this.customStackOrderItems].reverse().map((item) => item.value);
  this.refresh();
}

onStackGroupColorChange(item, color) {
  item.color = color;
  this.setStackGroupColor(item.value, color);
  this.refresh();
}

onStackGroupTransparencyChange(item, transparency) {
  const numericTransparency = Number(transparency);
  item.transparency = Number.isFinite(numericTransparency)
    ? this.clampStackAlpha(numericTransparency)
    : 0;
  this.setStackGroupTransparency(item.value, item.transparency);
  this.refresh();
}

openStackGroupTransparencyPicker(event, item) {
  event.preventDefault();
  event.stopPropagation();

  const input = showColorTransparencyPicker(event, this.getStackOpacity(item.value), 99999);
  if (!input) {
    return;
  }

  $(input)
    .off("change")
    .one("change", sliderEvent => {
      const opacity = Number(sliderEvent.target['value']);
      const transparency = Number.isFinite(opacity) ? this.clampStackAlpha(1 - opacity) : 0;
      this.onStackGroupTransparencyChange(item, transparency);
      $("#color-transparency-wrapper").fadeOut();
      this.cdref.markForCheck();
    });
}

onTickIntevalChange() {
  this.tickInterval = Math.max(1, Number(this.tickInterval) || 1);
  this.widgets['epiCurve-tickInterval'] = this.tickInterval;
  this.refresh()
}

onTickUnitChange() {
  this.refresh();
}

onValueFieldChange(index: number) {
  const valueField = this.widgets['epiCurve-value-fields']?.[index];
  const aggregation = this.widgets['epiCurve-series-aggregations']?.[index];
  if (valueField == 'None') {
    this.widgets['epiCurve-series-aggregations'][index] = 'Count';
  } else if (aggregation == 'Count' || !this.isAggregation(aggregation)) {
    this.widgets['epiCurve-series-aggregations'][index] = 'Sum';
  }
  this.refresh();
}

onSeriesAggregationChange(index: number) {
  this.widgets['epiCurve-series-aggregations'][index] = this.getSeriesAggregation(index);
  this.refresh();
}

onSeriesCumulativeChange() {
  this.refresh();
}

onSeriesLabelChange() {
  this.refresh();
}

onAxisTitleChange() {
  this.refresh();
}

onNodeColorChanged() {
  this.refresh();
}

onLineStyleChange() {
  this.refresh();
}

onLineWidthChange() {
  this.widgets['epiCurve-lineWidth'] = this.getLineWidth();
  this.refresh();
}

onLegendPositionChange() {
  this.refresh();
}

onLegendLabelSizeChange() {
  this.legendLabelSize = Number(this.legendLabelSize);
  this.widgets['epiCurve-legendLabelSize'] = this.legendLabelSize;
  this.refresh();
}

openSettings() {
  this.visuals.epiCurve.ShowEpiSettingsPane = !this.visuals.epiCurve.ShowEpiSettingsPane;
}

setCumulative(value: boolean): void {
  this.refresh();
}


/**
 * Sets CalculatedResolution variable to string such as '1250 x 855px'. Only called when export is first opened
 */
setCalculatedResolution() {
  let [width, height] = this.getImageDimensions();
  this.CalculatedResolution = (Math.round(width * this.SelectedNetworkExportScaleVariable) + " x " + Math.round(height * this.SelectedNetworkExportScaleVariable) + "px");
}

  /**
   * Updates CalculatedResolution variable to string such as '1250 x 855px' based on ImageDimensions and SelectedNetworkExportScaleVariable. 
   * This is called anytime SelectedNetworkExportScaleVariable is updated.
   */
  updateCalculatedResolution() {
    let [width, height] = this.getImageDimensions();
    this.CalculatedResolution = (Math.round(width * this.SelectedNetworkExportScaleVariable) + " x " + Math.round(height * this.SelectedNetworkExportScaleVariable) + "px");
    this.cdref.detectChanges();
}

/**
 * @returns an array [width, height] of the svg image
 */
  getImageDimensions() {
    let parent = this.svg.node();
    return [parent.clientWidth, parent.clientHeight] 
  }

private startTimeline(): void {
  this.isPlaying = true;
  this.setTimer();
}

private stopTimeline(): void {
  this.isPlaying = false;
  if (this.timer) {
    this.timer.stop();
  }
}

private setTimer(): void {
  if (this.timer) {
    this.timer.stop();
    d3.timerFlush();
  }
  this.timer = d3.interval(() => {
    const selection = d3.brushSelection(this.brushG.node());
    if (!selection) return this.timer.stop(); // Ignore empty selections
    if (selection[1] >= this.width) {
      this.startTimeline();
      return;
    }
    this.brushG.call(this.brush.move, selection.map(s => s + 1));
    if (++this.tick % 5 == 0) this.propagate();
  }, 110 - parseInt($("#timeline-speed").val() as string));
  if (!this.isPlaying) this.timer.stop();
}

private propagate(): void {
  this.commonService.session.state.timeStart = this.x.invert(this.selection[0]);
  this.commonService.session.state.timeEnd = this.x.invert(this.selection[1]);
  this.commonService.setNodeVisibility(true);
  this.commonService.setLinkVisibility(true);
  this.commonService.tagClusters().then(() => {
    ["node", "link"].forEach((thing: string) => {
      (window as any).trigger(thing + "-visibility");
    });
  });
}

// private initializeD3Chart(): void {
//   this.clearSvg();
//   this.setupDimensions();
//   this.setupScales();
//   this.createSvg();
//   this.populateData();
//   this.drawHistogram();
//   this.setupBrush();
// }

// private clearSvg(): void {
//   d3.select(this.timelineElement.nativeElement).selectAll("*").remove();
// }

// private setupDimensions(): void {
//   const wrapper = this.timelineElement.nativeElement;
//   this.width = wrapper.clientWidth - this.margin.left - this.margin.right;
//   this.height = wrapper.clientHeight - this.margin.top - this.margin.bottom;
// }

// private setupScales(): void {
//   this.x = d3.scaleTime().range([0, this.width]);
//   this.y = d3.scaleLinear().range([this.height, 0]);
// }

// private createSvg(): void {
//   this.svg = d3.select(this.timelineElement.nativeElement)
//     .append("svg")
//     .attr("width", this.width + this.margin.left + this.margin.right)
//     .attr("height", this.height + this.margin.top + this.margin.bottom)
//     .append("g")
//     .attr("transform", `translate(${this.margin.left},${this.margin.top})`);
// }

// private populateData(): void {
//   // Transform your data here
//   this.vnodes.forEach(d => {
//     const time = moment(d.date); // Replace 'date' with your actual date field
//     if (time.isValid()) {
//       d.date = time.toDate();
//     } else {
//       d.date = null;
//     }
//   });

//   this.timeDomainStart = d3.min(this.vnodes, d => d.date);
//   this.timeDomainEnd = d3.max(this.vnodes, d => d.date);
//   this.x.domain([this.timeDomainStart, this.timeDomainEnd]);
// }

// private drawHistogram(): void {
//   // Draw your histogram here
//   this.histogram = d3.histogram()
//     .value(d => d.date) // Replace 'date' with your actual date field
//     .domain(this.x.domain())
//     .thresholds(d3.thresholdScott);

//   const bins = this.histogram(this.vnodes);

//   if (this.cumulative) {
//     let sum = 0;
//     bins.forEach(bin => {
//       sum += bin.length;
//       bin.length = sum;
//     });
//   }

//   this.y.domain([0, d3.max(bins, d => d.length)]);

//   this.svg.selectAll("rect")
//     .data(bins)
//     .enter()
//     .append("rect")
//     .attr("x", d => this.x(d.x0))
//     .attr("y", d => this.y(d.length))
//     .attr("width", d => this.x(d.x1) - this.x(d.x0))
//     .attr("height", d => this.height - this.y(d.length))
//     .attr("fill", "steelblue"); // Change fill as necessary
// }

// private setupBrush(): void {
//   this.brush = d3.brushX()
//     .extent([[0, 0], [this.width, this.height]])
//     .on("end", () => this.onBrushEnd());

//   this.brushG = this.svg.append("g")
//     .attr("class", "brush")
//     .call(this.brush);
// }

// private onBrushEnd(): void {
//   this.selection = d3.brushSelection(this.brushG.node());
//   if (this.selection) {
//     // Handle brush selection change
//   }
// }

// playPauseTimeline(): void {
//   if (this.isPlaying) {
//     this.stopTimeline();
//   } else {
//     this.startTimeline();
//   }
// }

// startTimeline(): void {
//   this.isPlaying = true;
//   this.setTimer();
// }

// stopTimeline(): void {
//   this.isPlaying = false;
//   if (this.timer) {
//     this.timer.stop();
//   }
// }

// setTimer(): void {
//   if (this.timer) {
//     this.timer.stop();
//   }
//   this.timer = d3.interval(() => {
//     // Timer logic for updating the timeline
//     // this.updateTimeline();
//   }, 100); // Adjust interval as needed
// }

updateNodeColors() {
  if(this.selectedGraphType == "Single Date Field" && this.widgets['epiCurve-stackColorBy'] == 'Node Color') {
    this.refresh();
  }
}
updateVisualization() {
  //Not Relevant
}

applyStyleFileSettings() {
  this.widgets = this.commonService.session.style.widgets;
  this.setDefaultsWidgets();
  
  this.updateSettingsRows()
  this.onLegendPositionChange()
}

updateLinkColor() {
  //Not Relevant
}

onRecallSession() {
}

openExport() {
  this.setCalculatedResolution();
  this.ShowEpiExportPane = !this.ShowEpiExportPane;
}

exportVisualization() {
  if (this.EpiExportFileType == 'svg') {
      saveSvg(
        this.epiCurveSVGElement.nativeElement,
        this.EpiExportFileName + '.' + this.EpiExportFileType,
      );
  } else {
      saveSvgAsPng(this.epiCurveSVGElement.nativeElement, this.EpiExportFileName + '.' + this.EpiExportFileType, {
          scale: this.SelectedNetworkExportScaleVariable,
          backgroundColor: "#ffffff",
          encoderType: 'image/' + this.EpiExportFileType,
          //encoderOptions: this.SelectedNetworkExportQualityVariable
      });
  }
  this.ShowEpiExportPane = false;
}

openRefreshScreen() {

}

onLoadNewData() {
  this.widgets = this.commonService.session.style.widgets;
  this.setDefaultsWidgets();
  this.updateFieldLists();
  this.updateSettingsRows();

  if (!this.epiCurveElement?.nativeElement || !this.epiCurveSVGElement?.nativeElement) {
    setTimeout(() => {
      if (!this.isDestroyed) {
        this.onLoadNewData();
      }
    }, 0);
    return;
  }

  this.refresh();
  this.markEpiCurveRendered();
  this.cdref.detectChanges();
}
onFilterDataChange() {
  if (!this.epiCurveElement?.nativeElement || !this.epiCurveSVGElement?.nativeElement) {
    return;
  }

  this.refresh();
}


}



export namespace TimelineComponent {
  export const componentTypeName = 'Epi Curve';
}

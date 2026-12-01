import { NO_ERRORS_SCHEMA, Pipe, PipeTransform } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import * as d3 from 'd3';
import { of } from 'rxjs';

import { BaseComponentDirective } from '@app/base-component.directive';
import { CommonService } from '@app/contactTraceCommonServices/common.service';
import { CommonStoreService } from '@app/contactTraceCommonServices/common-store.services';
import { ExportService } from '@app/contactTraceCommonServices/export.service';
import { resolveVariableColorScale } from '@app/contactTraceCommonServices/variable-color-scale';
import { TimelineComponent } from './timeline-component.component';

@Pipe({ name: 'localize', standalone: false })
class LocalizePipeStub implements PipeTransform {
  transform(value: string): string {
    return value;
  }
}

describe('TimelineComponentComponent', () => {
  let component: TimelineComponent;
  let fixture: ComponentFixture<TimelineComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      declarations: [TimelineComponent, LocalizePipeStub],
      providers: [
        {
          provide: CommonService,
          useValue: {
            capitalize: (value: string) => value,
            session: {
              data: { nodeFields: [] },
              style: { widgets: {} },
            },
            visuals: {},
          },
        },
        {
          provide: BaseComponentDirective.GoldenLayoutContainerInjectionToken,
          useValue: { on: () => undefined },
        },
        {
          provide: CommonStoreService,
          useValue: {
            clusterUpdate$: of(undefined),
            setNetworkRendered: () => undefined,
          },
        },
        { provide: ExportService, useValue: {} },
      ],
      schemas: [NO_ERRORS_SCHEMA],
    })
    .compileComponents();

    fixture = TestBed.createComponent(TimelineComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  const configureChart = (nodes, settings = {}) => {
    const service = (component as any).commonService;
    service.session.data.nodes = nodes;
    service.session.data.nodeFields = Object.keys(nodes[0] || {});
    Object.assign(component.widgets, {
      'epiCurve-graphType': 'Multi: Overlay', 'epiCurve-series-count': 2,
      'epiCurve-date-fields': ['date', 'date'], 'epiCurve-value-fields': ['cases', 'total'],
      'epiCurve-series-types': ['Bar', 'Line'], 'epiCurve-series-aggregations': ['Sum', 'Last'],
      'epiCurve-series-cumulative': [false, false], ...settings,
    });
    component.setDefaultsWidgets();
    (component as any).updateFieldLists();
    fixture.nativeElement.style.width = '600px';
    fixture.nativeElement.style.height = '460px';
  };

  it('keeps partially valid columns selectable and explains every excluded numeric record', () => {
    configureChart([
      { date: '2025-01-01', cases: 3, total: 100 },
      { date: 'bad-date', cases: 9, total: 110 },
      { date: '2025-01-02', cases: 'bad-number', total: 120 },
      { date: '2025-01-03', cases: -5, total: 130 },
      { date: '2025-01-04', cases: '', total: 140 },
    ]);
    component.refresh();
    expect(component.FieldList.map(field => field.value)).toContain('date');
    expect(component.ValueFieldList.map(field => field.value)).toContain('cases');
    expect(component.seriesDataInclusionSummaries[0]).toEqual({
      totalRecords: 5, plottedRecords: 1, invalidDateRecords: 1, invalidValueRecords: 2, negativeValueRecords: 1,
    });
    expect(component.hasExcludedDataPoints()).toBeTrue();
    component.widgets['epiCurve-series-aggregations'][0] = 'Count';
    component.refresh();
    expect(component.seriesDataInclusionSummaries[0].plottedRecords).toBe(4);
    expect(component.seriesDataInclusionSummaries[0].negativeValueRecords).toBe(0);
  });

  it('excludes unsupported numeric values consistently across aggregations without changing empty-bin behavior', () => {
    const bin = [3, -5, 'bad', '', false, null, 7].map((cases, index) => ({ date: new Date(2025, 0, index + 1), cases }));
    component.widgets['epiCurve-date-fields'][0] = 'date';
    const aggregate = (mode) => (component as any).aggregateSeriesBin(bin, 0, 'cases', mode);
    expect(aggregate('Sum')).toBe(10);
    expect(aggregate('Average')).toBe(5);
    expect(aggregate('Last')).toBe(7);
    expect(aggregate('Count')).toBe(7);
    expect((component as any).aggregateSeriesBin([], 0, 'cases', 'Last')).toBe(0);
  });

  it('never coerces invalid dates into observations at the Unix epoch', () => {
    ['Single Date Field', 'Multi: Overlay'].forEach(graphType => {
      configureChart([
        { date: '1969-12-31', cases: 3, total: 100 },
        { date: 'bad-date', cases: 4, total: 120 },
        { date: null, cases: 5, total: 140 },
      ], {
        'epiCurve-graphType': graphType, 'epiCurve-series-count': 1,
        'epiCurve-date-fields': ['date'], 'epiCurve-value-fields': ['None'],
      });
      component.refresh();
      const bars = [...fixture.nativeElement.querySelectorAll('.epiCurve-epi-curve rect')];
      const plotted = bars.reduce((sum: number, bar: Element) => sum + (d3.select(bar).datum() as any).binCount, 0);
      expect(plotted).withContext(graphType).toBe(1);
      expect(component.seriesDataInclusionSummaries[0].plottedRecords).toBe(1);
    });
  });

  it('defaults missing numeric bins to zero and only skips them when requested', () => {
    configureChart([{ date: '2025-01-01', cases: 1, total: 100 }]);
    expect(component.widgets['epiCurve-series-skipMissing']).toEqual([false, false, false, false]);
    const aggregate = (bin, mode) => (component as any).aggregateSeriesBin(bin, 1, 'total', mode);
    expect(aggregate([], 'Last')).toBe(0);
    component.setSeriesSkipMissing(1, true);
    ['Sum', 'Average', 'Median', 'Last'].forEach(mode => {
      expect(aggregate([], mode)).withContext(mode).toBeNull();
      expect(aggregate([{ total: '' }, { total: 'bad' }, { total: -1 }], mode)).toBeNull();
      expect(aggregate([{ total: '' }, { total: 0 }], mode)).toBe(0);
      expect(aggregate([{ total: '' }, { total: 7 }], mode)).toBe(7);
    });
    expect(aggregate([], 'Count')).toBe(0);
    expect(aggregate([{ total: '' }], 'Count')).toBe(1);
    component.widgets['epiCurve-series-aggregations'][1] = 'Count';
    expect(component.getSeriesSkipMissing(1)).toBeFalse();
    component.widgets['epiCurve-series-aggregations'][1] = 'Last';
    component.setDefaultsWidgets();
    expect(component.getSeriesSkipMissing(1)).toBeTrue();
    component.removeSeries(1);
    component.addSeries();
    expect(component.widgets['epiCurve-series-skipMissing'][1]).toBeFalse();
  });

  it('leaves gaps in cumulative numeric data and resumes the running total afterward', () => {
    configureChart([{ date: '2025-01-01', cases: 1, total: 100 }], {
      'epiCurve-series-skipMissing': [false, true],
      'epiCurve-series-cumulative': [false, true],
    });
    const bins: any[] = [[{ total: 2 }], [], [{ total: 0 }], [{ total: '' }], [{ total: 3 }]];
    const [maximum] = (component as any).updateMultiSeriesBins(bins, 1);
    expect(bins.map(bin => bin.displayCount)).toEqual([2, null, 2, null, 5]);
    expect(bins.map(bin => bin.cumulativeCount)).toEqual([2, 2, 2, 2, 5]);
    expect(maximum).toBe(5);
  });

  it('calculates odd and even medians from valid values and accumulates each bin median when requested', () => {
    configureChart([{ date: '2025-01-01', cases: 1, total: 100 }], {
      'epiCurve-series-aggregations': ['Sum', 'Median'],
      'epiCurve-series-skipMissing': [false, true],
      'epiCurve-series-cumulative': [false, true],
    });
    expect(component.getSeriesAggregation(1)).toBe('Median');
    const entries = values => values.map(total => ({ total }));
    const aggregate = values => (component as any).aggregateSeriesBin(entries(values), 1, 'total', 'Median');
    expect(aggregate([100, 1, 3, '', -4, 'bad'])).toBe(3);
    expect(aggregate([100, 1, 3, 0])).toBe(2);
    expect(aggregate([0])).toBe(0);
    expect(aggregate(['', -4, 'bad'])).toBeNull();
    const bins: any[] = [entries([100, 1, 3]), [], entries([2, 8])];
    (component as any).updateMultiSeriesBins(bins, 1);
    expect(bins.map(bin => bin.displayCount)).toEqual([3, null, 8]);
    component.widgets['epiCurve-series-types'][1] = 'Bar';
    component.widgets['epiCurve-series-types'][0] = 'Line';
    expect(component.isOverlayStackEligible()).toBeFalse();
  });

  it('keeps optional chart text empty by default and lays it out around annotations, axes, and legends', () => {
    configureChart([{ date: '2025-01-01', cases: 3, total: 100 }, { date: '2025-01-03', cases: 5, total: 120 }]);
    expect(component.widgets['epiCurve-chartTitle']).toBe('');
    expect(component.widgets['epiCurve-footnote']).toBe('');
    component.refresh();
    const svg: SVGSVGElement = fixture.nativeElement.querySelector('#epiCurveSVG');
    expect(svg.querySelector('.epiCurve-chart-title')).toBeNull();
    expect(svg.querySelector('.epiCurve-footnote')).toBeNull();
    Object.assign(component.widgets, {
      'epiCurve-chartTitle': 'Cases and cumulative vaccination doses reported during the outbreak investigation',
      'epiCurve-footnote': 'Source: synthetic example data. Values are for demonstrating chart features and do not represent surveillance observations.',
      'epiCurve-labelSize': 28, 'epiCurve-legendLabelSize': 28,
      'epiCurve-annotations': [{ date: '2025-01-02', label: 'Enhanced testing launched', color: '#123456' }],
    });
    component.setDefaultsWidgets();
    ['Multi: Overlay', 'Single Date Field'].forEach(graphType => {
      component.selectedGraphType = graphType;
      [380, 1200].forEach(width => {
        fixture.nativeElement.style.width = width + 'px';
        component.refresh();
        const bounds = svg.getBoundingClientRect();
        const title = svg.querySelector('.epiCurve-chart-title');
        const footnote = svg.querySelector('.epiCurve-footnote');
        expect(Number(title.getAttribute('x'))).toBe(Number(svg.getAttribute('width')) / 2);
        expect(title.getBoundingClientRect().bottom).toBeLessThan(svg.querySelector('.epiCurve-annotation-label').getBoundingClientRect().top);
        const legendBottom = Math.max(...[...svg.querySelectorAll('.epiCurve-legend-label')].map(element => element.getBoundingClientRect().bottom));
        expect(footnote.getBoundingClientRect().top).toBeGreaterThan(legendBottom);
        svg.querySelectorAll('.epiCurve-chart-title, .epiCurve-footnote, .label, .epiCurve-annotation-label, .epiCurve-legend-label').forEach(element => {
          const rect = element.getBoundingClientRect();
          expect(rect.left).withContext(element.outerHTML).toBeGreaterThanOrEqual(bounds.left - 1);
          expect(rect.right).withContext(element.outerHTML).toBeLessThanOrEqual(bounds.right + 1);
          expect(rect.top).withContext(element.outerHTML).toBeGreaterThanOrEqual(bounds.top - 1);
          expect(rect.bottom).withContext(element.outerHTML).toBeLessThanOrEqual(bounds.bottom + 1);
        });
        if (width == 380) expect(title.querySelectorAll('tspan').length).toBeGreaterThan(1);
      });
    });
    component.widgets['epiCurve-chartTitle'] = '   ';
    component.widgets['epiCurve-footnote'] = '';
    component.refresh();
    expect(svg.querySelector('.epiCurve-chart-title')).toBeNull();
    expect(svg.querySelector('.epiCurve-footnote')).toBeNull();
  });

  it('identifies numeric aggregations in automatic series labels while preserving custom labels', () => {
    configureChart([{ date: '2025-01-01', cases: 3, total: 100 }]);
    Object.entries({ Sum: 'Sum', Last: 'Last', Average: 'Ave.', Median: 'Median' }).forEach(([aggregation, suffix]) => {
      component.widgets['epiCurve-series-aggregations'][1] = aggregation;
      expect(component.getDefaultSeriesLabel(1)).toBe(`total (${suffix})`);
      expect(component.getSeriesLabel(1)).toBe(`total (${suffix})`);
    });
    component.widgets['epiCurve-series-labels'][1] = 'Clinic median viral load';
    expect(component.getSeriesLabel(1)).toBe('Clinic median viral load');
    component.widgets['epiCurve-series-labels'][1] = '  ';
    expect(component.getSeriesLabel(1)).toBe('total (Median)');
    component.widgets['epiCurve-series-aggregations'][1] = 'Count';
    expect(component.getSeriesLabel(1)).toBe('date');
  });

  it('retains Average and Median suffixes when narrow legends shorten the same field name', () => {
    const field = 'Viral load copies per mL';
    configureChart([{ date: '2025-01-01', [field]: 100 }, { date: '2025-01-02', [field]: 300 }], {
      'epiCurve-value-fields': [field, field], 'epiCurve-series-types': ['Line', 'Line'],
      'epiCurve-series-aggregations': ['Average', 'Median'], 'epiCurve-legendLabelSize': 22,
    });
    fixture.nativeElement.style.width = '320px';
    component.refresh();
    const labels = [...fixture.nativeElement.querySelectorAll('.epiCurve-legend-label')] as Element[];
    expect(labels.map(label => label.getAttribute('data-full-label'))).toEqual([`${field} (Ave.)`, `${field} (Median)`]);
    expect(labels[0].textContent).toMatch(/\(Ave\.\)$/);
    expect(labels[1].textContent).toMatch(/\(Median\)$/);
    expect(labels[0].textContent.length).toBeLessThan(`${field} (Ave.)`.length);
    const bounds = fixture.nativeElement.querySelector('#epiCurveSVG').getBoundingClientRect();
    labels.forEach(label => expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(bounds.right + 1));
  });

  const missingValueNodes = () => [100, 110, '', 130, 0, 'bad', 160].map((total, index) => ({
    date: `2025-01-0${index + 1}`, cases: index + 3, total,
  }));

  it('breaks lines at missing bins and renders isolated valid observations', () => {
    configureChart(missingValueNodes(), { 'epiCurve-binSize': 'Day' });
    component.refresh();
    const line = () => fixture.nativeElement.querySelector('.epiCurve-line-overlay');
    expect((line().getAttribute('d').match(/M/g) || []).length).toBe(1);
    component.setSeriesSkipMissing(1, true);
    expect((line().getAttribute('d').match(/M/g) || []).length).toBe(3);
    const bins = d3.select(line()).datum() as any[];
    expect(bins.slice(0, 7).map(bin => (component as any).getBinCount(bin))).toEqual([100, 110, null, 130, 0, null, 160]);
    expect(fixture.nativeElement.querySelectorAll('.epiCurve-line-isolated-point').length).toBe(1);
    const titles = [...fixture.nativeElement.querySelectorAll('.epiCurve-bar-series title')].map((title: Element) => title.textContent);
    expect(titles[2]).toContain('total (Last): No data');
    expect(titles[4]).toContain('total (Last): 0');
    component.setSeriesSkipMissing(1, false);
    expect((line().getAttribute('d').match(/M/g) || []).length).toBe(1);
    expect(fixture.nativeElement.querySelectorAll('.epiCurve-line-isolated-point').length).toBe(0);
  });

  it('omits missing bars while keeping real zeros and tooltips aligned to the original dates', () => {
    configureChart(missingValueNodes(), {
      'epiCurve-binSize': 'Day', 'epiCurve-series-types': ['Bar', 'Bar'],
      'epiCurve-series-skipMissing': [false, true],
    });
    component.refresh();
    const bars = [...fixture.nativeElement.querySelectorAll('.epiCurve-bar-series[data-field-index="1"]')] as Element[];
    expect(bars.length).toBe(5);
    const values = bars.map(bar => d3.select(bar).datum() as any);
    expect(values.map(bin => bin.binCount)).toEqual([100, 110, 130, 0, 160]);
    expect(bars[2].querySelector('title').textContent).toContain('cases (Sum): 6');
    expect(bars[2].querySelector('title').textContent).toContain('total (Last): 130');
  });

  it('preserves whole-bin gaps in stacked Sum bars without treating absent categories as missing totals', () => {
    configureChart([{ date: '2025-01-01', cases: 1, total: 100 }], {
      'epiCurve-series-skipMissing': [true, false],
      'epiCurve-series-cumulative': [true, false],
    });
    const bins: any[] = [[{ cases: 2, group: 'A' }], [{ cases: '', group: 'B' }], [{ cases: 0, group: 'B' }], [{ cases: 3, group: 'B' }]];
    (component as any).updateMultiSeriesBins(bins, 0);
    (component as any).updateMultiStackBins(bins, 0, 'group', ['A', 'B']);
    expect(bins.map(bin => bin.displayCount)).toEqual([2, null, 2, 5]);
    expect(bins[0].stackSegments.map(segment => segment.value)).toEqual([2, 0]);
    expect(bins[3].stackSegments.map(segment => segment.value)).toEqual([2, 3]);
  });

  it('uses the selected axis scale for bars and lines and retains Automatic defaults', () => {
    configureChart([{ date: '2025-01-01', cases: 200, total: 5 }, { date: '2025-01-02', cases: 100, total: 8 }]);
    expect([component.getSeriesAxis(0), component.getSeriesAxis(1)]).toEqual(['Right', 'Left']);
    component.widgets['epiCurve-series-axes'] = ['Left', 'Right', 'Automatic', 'Automatic'];
    component.refresh();
    expect((component as any).y.domain()[1]).toBeGreaterThanOrEqual(300);
    expect((component as any).yRight.domain()[1]).toBeLessThan(20);
    const svg = fixture.nativeElement.querySelector('#epiCurveSVG');
    expect(svg.querySelector('.epiCurve-bar-series').getAttribute('data-series-axis')).toBe('left');
    expect(svg.querySelector('.epiCurve-line-overlay').getAttribute('data-series-axis')).toBe('right');
    const lineBins = d3.select(svg.querySelector('.epiCurve-line-overlay')).datum() as any[];
    const firstValue = (component as any).getBinCount(lineBins[0]);
    const expectedY = (component as any).yRight(firstValue);
    expect(svg.querySelector('.epiCurve-line-overlay').getAttribute('d')).toContain(',' + expectedY);
    component.widgets['epiCurve-series-axes'][0] = 'Right';
    component.refresh();
    expect(svg.querySelector('.axis--y')).toBeNull();
    expect(svg.querySelector('.axis--y-right')).not.toBeNull();
    component.widgets['epiCurve-series-types'][1] = 'Bar';
    component.widgets['epiCurve-series-axes'][0] = 'Left';
    component.refresh();
    expect(component.isDualAxisMulti()).toBeTrue();
  });

  it('keeps fractional numeric tick values inside the domain and the exported figure', () => {
    configureChart([{ date: '2025-01-01', cases: 1.1, total: 1.1 }]);
    component.refresh();
    const svg: SVGSVGElement = fixture.nativeElement.querySelector('#epiCurveSVG');
    ['.axis--y', '.axis--y-right'].forEach(selector => {
      const scale = selector == '.axis--y' ? (component as any).y : (component as any).yRight;
      svg.querySelectorAll(selector + ' .tick').forEach(tick => {
        expect(Number(d3.select(tick).datum())).toBeLessThanOrEqual(scale.domain()[1]);
        expect(tick.querySelector('text').getBoundingClientRect().top).toBeGreaterThanOrEqual(svg.getBoundingClientRect().top - 1);
      });
    });
  });

  it('retains axis settings when removing series and recalling chart settings', () => {
    configureChart([{ date: '2025-01-01', cases: 3, total: 100 }], {
      'epiCurve-series-count': 3, 'epiCurve-series-axes': ['Right', 'Left', 'Right'],
      'epiCurve-annotations': [{ date: '2025-01-01', label: 'Investigation started', color: '#123456' }],
      'epiCurve-labelSize': 24, 'epiCurve-legendLabelSize': 22,
    });
    component.removeSeries(1);
    expect(component.widgets['epiCurve-series-axes']).toEqual(['Right', 'Right', 'Automatic', 'Automatic']);
    component.setDefaultsWidgets();
    expect(component.annotations[0].label).toBe('Investigation started');
    expect(component.labelSize).toBe(24);
    expect(component.legendLabelSize).toBe(22);
  });

  it('keeps large titles, ticks, legends and nearby annotations within their allocated bounds', () => {
    configureChart([{ date: '2025-01-01', cases: 3, total: 100 }, { date: '2025-01-10', cases: 5, total: 120 }], {
      'epiCurve-labelSize': 28, 'epiCurve-legendLabelSize': 28,
      'epiCurve-leftYAxisLabel': 'Cumulative number of vaccination doses administered',
      'epiCurve-rightYAxisLabel': 'Number of laboratory-confirmed cases reported',
      'epiCurve-xAxisLabel': 'Calendar date of symptom onset during the investigation',
      'epiCurve-annotations': [
        { date: '2025-01-02', label: 'Investigation started and testing expanded', color: '#123456' },
        { date: '2025-01-03', label: 'Vaccination clinic opened', color: '#123456' },
      ],
    });
    fixture.nativeElement.style.width = '380px';
    fixture.nativeElement.style.height = '380px';
    component.refresh();
    const svg: SVGSVGElement = fixture.nativeElement.querySelector('#epiCurveSVG');
    const bounds = svg.getBoundingClientRect();
    svg.querySelectorAll('.label, .epiCurve-legend-label, .epiCurve-annotation-label').forEach(element => {
      const text = element.getBoundingClientRect();
      const context = element.outerHTML;
      expect(text.left).withContext(context).toBeGreaterThanOrEqual(bounds.left - 1);
      expect(text.right).withContext(context).toBeLessThanOrEqual(bounds.right + 1);
      expect(text.top).withContext(context).toBeGreaterThanOrEqual(bounds.top - 1);
      expect(text.bottom).withContext(context).toBeLessThanOrEqual(bounds.bottom + 1);
    });
    const xTitle = svg.querySelector('.x.label').getBoundingClientRect();
    svg.querySelectorAll('.epiCurve-legend-label').forEach(element => expect(element.getBoundingClientRect().top).withContext(element.outerHTML).toBeGreaterThan(xTitle.bottom));
    const ticks = [...svg.querySelectorAll('.axis--x .tick text')].map(element => element.getBoundingClientRect());
    ticks.slice(1).forEach((tick, index) => expect(tick.left).toBeGreaterThan(ticks[index].right));
    const annotationLabels = [...svg.querySelectorAll('.epiCurve-annotation-label')].map(element => element.getBoundingClientRect());
    expect(annotationLabels.length).toBe(2);
    expect(annotationLabels[1].top).toBeGreaterThan(annotationLabels[0].bottom);
    const guides = svg.querySelectorAll('.epiCurve-annotation-guide');
    expect(guides.length).toBe(2);
    component.widgets['epiCurve-showAnnotations'] = false;
    component.refresh();
    expect(svg.querySelectorAll('.epiCurve-annotation').length).toBe(0);
    expect(component.annotations.length).toBe(2);
  });

  it('shows complete legend labels when there is room instead of truncating at fractional glyph widths', () => {
    configureChart([{ date: '2025-01-01', cases: 3, total: 100 }], {
      'epiCurve-series-labels': ['Samples by onset date', 'Symptoms resolved'],
      'epiCurve-legendLabelSize': 16,
    });
    fixture.nativeElement.style.width = '1000px';
    component.refresh();
    const labels = [...fixture.nativeElement.querySelectorAll('.epiCurve-legend-label')].map((label: Element) => label.textContent);
    expect(labels).toEqual(['Samples by onset date', 'Symptoms resolved']);
  });

  it('should default the legend position to the bottom', () => {
    expect(component.widgets['epiCurve-legendPosition']).toBe('Bottom');
  });

  it('should apply the app font family to the exported SVG and D3 axes', () => {
    const svgElement = fixture.nativeElement.querySelector('#epiCurveSVG') as SVGSVGElement;
    svgElement.style.fontFamily = 'Roboto, "Helvetica Neue", sans-serif';
    d3.select(svgElement)
      .append('g')
      .attr('class', 'axis')
      .attr('font-family', 'sans-serif');

    component['applyEpiCurveFontFamily']();

    expect(svgElement.getAttribute('font-family')).toContain('Roboto');
    expect(svgElement.style.fontFamily).toContain('Roboto');
    expect(svgElement.querySelector('.axis')?.getAttribute('font-family')).toContain('Roboto');
  });

  it('should render stacked bars and lines in separate legend sections', () => {
    component.widgets['epiCurve-legendPosition'] = 'Bottom';
    component.selectedGraphType = 'Multi: Overlay';
    component['height'] = 300;
    component['width'] = 600;

    const svgElement = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const epiCurve = d3.select(svgElement).append('g');
    component['generateLegendSections'](epiCurve, [
      {
        id: 'stacked-bars',
        title: 'Stacked bars — Cases by State (Right axis)',
        items: [
          { color: '#f22020', label: 'Texas', seriesType: 'bar' },
          { color: '#0ec434', label: 'Florida', seriesType: 'bar' },
        ],
      },
      {
        id: 'lines',
        title: 'Lines (Left axis)',
        items: [
          { color: '#b79ecc', label: 'Onset trend', seriesType: 'line', lineStyle: 'Solid' },
        ],
      },
    ]);

    const sections = svgElement.querySelectorAll('.epiCurve-legend-section');
    expect(sections.length).toBe(2);
    expect(sections[0].getAttribute('data-legend-section')).toBe('stacked-bars');
    expect(sections[1].getAttribute('data-legend-section')).toBe('lines');
    expect(sections[0].querySelector('.epiCurve-legend-section-title')?.textContent)
      .toContain('Stacked bars');
    expect(sections[1].querySelector('.epiCurve-legend-section-title')?.textContent)
      .toContain('Lines');
    expect([...sections[0].querySelectorAll('.epiCurve-legend-label')]
      .map(label => label.textContent)).toEqual(['Texas', 'Florida']);
    expect([...sections[1].querySelectorAll('.epiCurve-legend-label')]
      .map(label => label.textContent)).toEqual(['Onset trend']);
  });

  it('assigns continuous node-color values across the configured Epi Curve bins', () => {
    const scale = resolveVariableColorScale(
      [{ score: 0 }, { score: 40 }, { score: null }],
      'score',
      {
        mode: 'continuous',
        domain: { kind: 'auto' },
        missingColor: '#eae553',
      },
    );

    component.widgets['epiCurve-stackColorBy'] = 'Node Color';
    component.widgets['epiCurve-continuousBinCount'] = 4;
    (component as any).continuousNodeScale = scale;
    (component as any).continuousColorBins = (component as any).buildContinuousColorBins(scale);

    const getBin = (score: unknown) => (component as any).getNodeStackValue({ score }, 'score');

    expect([getBin(0), getBin(15), getBin(25), getBin(40)]).toEqual([
      '__mt_continuous_0',
      '__mt_continuous_1',
      '__mt_continuous_2',
      '__mt_continuous_3',
    ]);
    expect(getBin(null)).toBe('__mt_continuous_missing');
  });

  it('preserves continuous node-color bins when stacking an Overlay bar series', () => {
    const nodes = [{ score: 0 }, { score: 15 }, { score: 25 }, { score: 40 }, { score: null }];
    const scale = resolveVariableColorScale(nodes, 'score', {
      mode: 'continuous',
      domain: { kind: 'auto' },
      missingColor: '#eae553',
    });
    component.widgets['epiCurve-stackColorBy'] = 'Node Color';
    component.widgets['epiCurve-continuousBinCount'] = 4;
    component.widgets['epiCurve-series-aggregations'] = ['Count'];
    component.widgets['epiCurve-series-cumulative'] = [false];
    (component as any).continuousNodeScale = scale;
    const colorBins = (component as any).buildContinuousColorBins(scale);
    (component as any).continuousColorBins = colorBins;

    const bins: any[] = [nodes];
    const maximum = (component as any).updateMultiStackBins(bins, 0, 'score', colorBins.map(bin => bin.key));

    expect(maximum).toBe(5);
    expect(bins[0].stackSegments.map(segment => segment.value)).toEqual([1, 1, 1, 1, 1]);
  });
});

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

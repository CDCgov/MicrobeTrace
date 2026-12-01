import { closeDashboardTab } from '../../support/dashboard-helpers';
import { goToTransmissionChainView, installSaveAsCaptureHook, visitAppAndAcceptEula, writeCapturedDownloadToDisk } from '../../support/journey-helpers';
import { getTransmissionChainSettings } from '../../../src/app/visualizationComponents/TransmissionChainExplorerComponent/transmission-chain-settings';

const ids = ['first', 'second'] as const;
const epi = 'Contacts.csv';
const genetic = 'Sequences.csv';
const targets = (core: any) => [...new Set(core.edges().map((edge: any) => edge.target().id()))].sort();
const setEvidence = (id: string, mask: boolean[]) => {
  ['contact', 'genetic', 'duo'].forEach((name, index) => {
    const checkbox = cy.get(`[data-chart-settings="${id}"] [data-link-category="${name}"]`);
    if (mask[index]) checkbox.check({ force: true }); else checkbox.uncheck({ force: true });
  });
};
const showComparison = () => {
  cy.get('#transmission-chain-show-second').check({ force: true });
  setEvidence('second', [false, true, false]);
  cy.window().should((win: any) => ids.forEach(id => expect(win.commonService.visuals.transmissionChain.getChartCore(id)?.nodes().length, id).to.equal(4)));
};
const category = (name: string) => cy.get(`[data-chart-settings="first"] [data-link-category="${name}"]`);
const openNodeMenu = (chart: string, nodeId: string) => {
  cy.window().then((win: any) => {
    const core = win.commonService.visuals.transmissionChain.getChartCore(chart);
    core.zoom(1);
    core.center(core.getElementById(nodeId));
  });
  cy.window().then((win: any) => {
    const core = win.commonService.visuals.transmissionChain.getChartCore(chart);
    const point = core.getElementById(nodeId).renderedPosition();
    cy.get(`#${core.container().id} canvas`).last().rightclick(point.x, point.y, { force: true });
  });
  cy.get('#transmission-chain-context-menu').should('be.visible');
};

describe('Transmission Chain Explorer two configurable charts', () => {
  beforeEach(() => {
    cy.viewport(1280, 700);
    visitAppAndAcceptEula({ skipDemoSession: false, dismissWelcomeOverlay: true });
    cy.window().then((win: any) => {
      const service = win.commonService;
      const base = service.session.data.nodes[0];
      const nodes = ['A', 'B', 'C', 'D'].map((id, index) => ({ ...base, id, _id: id, index, selected: false, visible: true,
        cluster: 1, display_cluster: 1, Collection_Date: `2024-01-0${index + 1}`,
        _rawDateValues: { Collection_Date: `2024-01-0${index + 1}` } }));
      const links = [
        { source: 'A', target: 'B', origin: [epi], hasDistance: false, distance: 0 },
        { source: 'A', target: 'C', origin: [genetic], hasDistance: true, distance: 0, distanceOrigins: [genetic], distanceOrigin: genetic },
        { source: 'A', target: 'D', origin: [epi, genetic], hasDistance: true, distance: 1, distanceOrigins: [genetic], distanceOrigin: genetic },
      ].map((link, index) => ({ ...link, index, visible: true }));
      Object.assign(service.session.data, { nodes, nodeFilteredValues: nodes, links, linkFilteredValues: links });
    });
    goToTransmissionChainView();
    cy.get('#transmission-chain-date-field').click({ force: true });
    cy.get('.p-select-overlay:visible').last().find('.p-select-option')
      .filter((_index, option) => option.textContent?.trim() === 'Collection_Date').click({ force: true });
    cy.get('.p-select-overlay:visible').should('not.exist');
    cy.window().should((win: any) => expect(win.commonService.visuals.transmissionChain.cy.nodes().length).to.equal(4));
  });

  it('defaults to one chart, has no display selectors, and places common axis settings below both chart controls', () => {
    cy.get('#transmission-chain-show-second').should('not.be.checked');
    cy.get('#transmission-chain-first-mode, #transmission-chain-second-mode').should('not.exist');
    cy.get('.transmission-chain-chart-title').should('have.text', 'Contact Tracing with Duo-Links');
    for (const id of ['transmission-chain-date-field', 'transmission-chain-undated-position', 'transmission-chain-y-axis-field', 'transmission-chain-axis-label-size']) {
      cy.get(`label[for="${id}"]`).parent().should('have.class', 'col-4');
    }
    cy.get('.transmission-chain-chart-settings').should($charts => {
      const charts = $charts[0];
      const yAxis = charts.ownerDocument.querySelector('label[for="transmission-chain-y-axis-field"]');
      expect(charts.compareDocumentPosition(yAxis) & Node.DOCUMENT_POSITION_FOLLOWING, 'Y-axis follows chart controls').to.be.greaterThan(0);
    });
    cy.window().should((win: any) => {
      const chain = win.commonService.visuals.transmissionChain;
      expect(chain.widgets.charts.first).not.to.have.property('mode');
      expect(chain.widgets.charts.second).not.to.have.property('mode');
      expect(targets(chain.getChartCore('first'))).to.deep.equal(['B', 'D']);
      expect(chain.getChartCore('second')).to.equal(undefined);
      expect(chain.getChartCore('first').edges().length).to.equal(3);
    });
  });

  it('fits either one or two charts into the pane', () => {
    showComparison();
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    for (const [width, height] of [[1280, 700], [1000, 500], [1280, 900], [1280, 700]]) {
      cy.viewport(width, height);
      cy.get('.transmission-chain-chart-stack').should($stack => {
        const stack = $stack[0];
        const box = stack.getBoundingClientRect();
        const charts = Array.from(stack.querySelectorAll('.transmission-chain-chart')).map(chart => chart.getBoundingClientRect());
        expect(charts).to.have.length(2);
        expect(charts[0].width).to.be.closeTo(charts[1].width, 1);
        expect(charts[0].height).to.be.closeTo(charts[1].height, 1);
        expect(charts[0].top).to.be.closeTo(box.top, 1);
        expect(charts[1].bottom).to.be.closeTo(box.bottom, 1);
        expect(stack.scrollHeight, 'no vertical overflow').to.be.at.most(stack.clientHeight + 1);
        expect(box.bottom, 'stack fits above the app footer').to.be.at.most(stack.ownerDocument.getElementById('url-warning-div').getBoundingClientRect().top + 1);
      });
    }
    cy.screenshot('explorer-two-chart-comparison', { capture: 'viewport' });
  });

  it('allows either panel to show the same or different evidence', () => {
    showComparison();
    setEvidence('first', [true, false, false]);
    setEvidence('second', [true, false, false]);
    cy.window().should((win: any) => ids.forEach(id => expect(targets(win.commonService.visuals.transmissionChain.getChartCore(id))).to.deep.equal(['B', 'D'])));
    setEvidence('first', [false, true, false]);
    setEvidence('second', [false, true, false]);
    cy.window().should((win: any) => ids.forEach(id => expect(targets(win.commonService.visuals.transmissionChain.getChartCore(id))).to.deep.equal(['C', 'D'])));
    setEvidence('first', [true, false, true]);
    setEvidence('second', [true, false, true]);
    cy.window().should((win: any) => ids.forEach(id => expect(targets(win.commonService.visuals.transmissionChain.getChartCore(id))).to.deep.equal(['B', 'D'])));
  });

  it('retains enabled evidence from shared pairs for all eight contact/genetic/duo combinations', () => {
    showComparison();
    const cases = [
      { mask: [true, false, false], title: 'Contact Tracing only', targets: ['B', 'D'], duoOrigins: [epi] },
      { mask: [false, true, false], title: 'Genetic Distance only', targets: ['C', 'D'], duoOrigins: [genetic] },
      { mask: [true, true, false], title: 'Contact Tracing and Genetic Distance', targets: ['B', 'C', 'D'], duoOrigins: [epi, genetic] },
      { mask: [false, false, true], title: 'Duo-Links only', targets: ['D'], duoOrigins: [epi, genetic] },
      { mask: [true, false, true], title: 'Contact Tracing with Duo-Links', targets: ['B', 'D'], duoOrigins: [epi, genetic] },
      { mask: [false, true, true], title: 'Genetic Distance with Duo-Links', targets: ['C', 'D'], duoOrigins: [epi, genetic] },
      { mask: [true, true, true], title: 'Contact Tracing and Genetic Distance with Duo-Links', targets: ['B', 'C', 'D'], duoOrigins: [epi, genetic] },
      { mask: [false, false, false], title: 'No Links Selected', targets: [], duoOrigins: [] },
    ];
    for (const test of cases) {
      ['contact', 'genetic', 'duo'].forEach((name, index) => { if (test.mask[index]) category(name).check({ force: true }); else category(name).uncheck({ force: true }); });
      cy.get('[data-chart-kind="first"] .transmission-chain-chart-title').should('have.text', test.title);
      cy.window().should((win: any) => {
        const chain = win.commonService.visuals.transmissionChain;
        const core = chain.getChartCore('first');
        expect(targets(core), String(test.mask)).to.deep.equal(test.targets);
        const shared = core.edges().filter((edge: any) => edge.target().id() === 'D');
        expect(shared.map((edge: any) => edge.data('origin')[0]).sort(), 'enabled shared evidence').to.deep.equal([...test.duoOrigins].sort());
        expect(shared.some((edge: any) => edge.data('secondLink')), 'both evidence types render as a duo').to.equal(test.duoOrigins.length === 2);
        expect(targets(chain.getChartCore('second')), 'second panel is independent').to.deep.equal(['C', 'D']);
        expect(win.commonService.session.data.links[2].origin, 'canonical evidence stays intact').to.deep.equal([epi, genetic]);
      });
    }
  });

  it('keeps origins independent while evidence choices change', () => {
    showComparison();
    category('duo').uncheck({ force: true });
    cy.contains('#transmission-chain-link-origins label', epi).find('input').uncheck({ force: true });
    cy.window().should((win: any) => expect(win.commonService.visuals.transmissionChain.cy.edges().length).to.equal(0));
    setEvidence('first', [false, true, false]);
    cy.window().should((win: any) => expect(targets(win.commonService.visuals.transmissionChain.cy)).to.deep.equal(['C', 'D']));
    setEvidence('first', [true, false, false]);
    cy.window().should((win: any) => expect(win.commonService.visuals.transmissionChain.cy.edges().length).to.equal(0));
    cy.contains('#transmission-chain-link-origins button', 'Select All').click({ force: true });
    setEvidence('first', [true, false, true]);
    cy.window().should((win: any) => {
      const chain = win.commonService.visuals.transmissionChain;
      expect(targets(chain.cy)).to.deep.equal(['B', 'D']);
      expect(targets(chain.getChartCore('second'))).to.deep.equal(['C', 'D']);
      expect(chain.widgets.charts.first.origins).to.include(genetic);
    });
  });

  it('shares hover targets while calculating neighbors from each panel’s visible links', () => {
    showComparison();
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    for (const source of ids) {
      cy.window().then((win: any) => win.commonService.visuals.transmissionChain.getChartCore(source).getElementById('A')
        .emit(win.Object.assign(new win.Object(), { type: 'mouseover', originalEvent: new win.MouseEvent('mousemove') })));
      cy.window().should((win: any) => {
        const chain = win.commonService.visuals.transmissionChain;
        for (const [id, related, unrelated] of [['first', 'B', 'C'], ['second', 'C', 'B']]) {
          const core = chain.getChartCore(id);
          for (const node of ['A', 'D', related]) expect(core.getElementById(node).hasClass('network-neighbor-dimmed'), `${id} ${node}`).to.equal(false);
          expect(core.getElementById(unrelated).hasClass('network-neighbor-dimmed'), `${id} unrelated`).to.equal(true);
          core.edges().forEach((edge: any) => expect(edge.hasClass('highlighted')).to.equal(true));
        }
      });
      cy.window().then((win: any) => win.commonService.visuals.transmissionChain.getChartCore(source).getElementById('A').emit('mouseout'));
      cy.window().should((win: any) => ids.forEach(id => expect(win.commonService.visuals.transmissionChain.getChartCore(id).elements('.network-neighbor-dimmed, .highlighted').length).to.equal(0)));
    }
  });

  it('synchronizes camera, dragging, selection and adjacent paths in both panels', () => {
    showComparison();
    cy.window().then((win: any) => {
      const chain = win.commonService.visuals.transmissionChain;
      const core = chain.getChartCore('second');
      core.pan({ x: core.pan().x + 10, y: core.pan().y + 5 });
      const a = core.getElementById('A');
      a.position({ x: a.position('x'), y: a.position('y') + 10 });
      a.select();
      chain.onTransmissionChainLinkPlacementChange('Adjacent');
      chain.onTransmissionChainLinkGapChange(5);
    });
    cy.window().should((win: any) => {
      const chain = win.commonService.visuals.transmissionChain;
      ids.forEach(id => {
        const core = chain.getChartCore(id);
        expect(core.pan()).to.deep.equal(chain.cy.pan());
        expect(core.zoom()).to.equal(chain.cy.zoom());
        expect(core.getElementById('A').position()).to.deep.equal(chain.cy.getElementById('A').position());
        expect(core.getElementById('A').selected()).to.equal(true);
        core.edges().forEach((edge: any) => {
          expect(edge.style('curve-style')).to.equal('segments');
          expect(edge.sourceEndpoint()).to.have.all.keys('x', 'y');
          expect(edge.targetEndpoint()).to.have.all.keys('x', 'y');
        });
      });
    });
  });

  it('zooms from either node menu to the union of both charts relationships with one shared viewport', () => {
    showComparison();
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    cy.window().then((win: any) => {
      const chain = win.commonService.visuals.transmissionChain;
      // Only the genetic chart connects A to C. Put C well outside the
      // contact chart's neighborhood to make a one-chart fit fail visibly.
      chain.cy.getElementById('C').position('y', 900);
      chain.cy.getElementById('D').select();
      win.__zoomNodePositions = chain.cy.nodes().map((node: any) => ({ id: node.id(), position: { ...node.position() } }));
    });
    for (const chart of ids) {
      openNodeMenu(chart, 'A');
      cy.get('#transmission-chain-zoom-to-node').click();
      cy.get('#transmission-chain-context-menu').should('not.be.visible');
      cy.window().should((win: any) => {
        const chain = win.commonService.visuals.transmissionChain;
        const area = chain.getTimelineViewportArea();
        ids.forEach(id => {
          const core = chain.getChartCore(id);
          expect(core.zoom()).to.equal(chain.cy.zoom());
          expect(core.pan()).to.deep.equal(chain.cy.pan());
          for (const nodeId of ['A', 'B', 'C', 'D']) {
            const box = core.getElementById(nodeId).renderedBoundingBox({ includeLabels: true, includeOverlays: false });
            expect(box.x1, `${id} ${nodeId} left`).to.be.at.least(area.left - 1);
            expect(box.x2, `${id} ${nodeId} right`).to.be.at.most(area.left + area.width + 1);
            expect(box.y1, `${id} ${nodeId} top`).to.be.at.least(area.top - 1);
            expect(box.y2, `${id} ${nodeId} bottom`).to.be.at.most(area.top + area.height + 1);
          }
          expect(core.nodes(':selected').map((node: any) => node.id()), 'selection is preserved').to.deep.equal(['D']);
          expect(core.nodes().map((node: any) => ({ id: node.id(), position: { ...node.position() } })), 'positions are preserved').to.deep.equal(win.__zoomNodePositions);
        });
        expect(chain.cy.zoom(), 'fits the distant genetic neighbor').to.be.lessThan(0.5);
      });
    }
  });

  it('ignores hidden chart relationships and fits an isolated node when only Chart 2 is visible', () => {
    showComparison();
    cy.window().then((win: any) => win.commonService.visuals.transmissionChain.cy.getElementById('C').position('y', 900));
    cy.get('#transmission-chain-show-second').uncheck({ force: true });
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    openNodeMenu('first', 'A');
    cy.get('#transmission-chain-zoom-to-node').click();
    cy.window().should((win: any) => {
      const chain = win.commonService.visuals.transmissionChain;
      const area = chain.getTimelineViewportArea();
      expect(chain.cy.getElementById('C').renderedPosition('y'), 'hidden genetic relationship excluded').to.be.greaterThan(area.top + area.height);
    });
    cy.get('[data-testid="transmission-chain-settings-button"]').click();
    cy.get('#transmission-chain-show-second').check({ force: true });
    cy.get('#transmission-chain-show-first').uncheck({ force: true });
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    // B has no genetic links, so this must still produce a finite, centered fit.
    openNodeMenu('second', 'B');
    cy.get('#transmission-chain-zoom-to-node').click();
    cy.window().should((win: any) => {
      const chain = win.commonService.visuals.transmissionChain;
      const core = chain.getChartCore('second');
      const area = chain.getTimelineViewportArea();
      const point = core.getElementById('B').renderedPosition();
      expect(core.zoom()).to.be.greaterThan(0);
      expect(core.zoom()).to.be.at.most(core.maxZoom());
      expect(point.x).to.be.closeTo(area.left + area.width / 2, 1);
      expect(point.y).to.be.closeTo(area.top + area.height / 2, 1);
    });
  });

  it('preserves evidence and visibility through close/reopen and releases hidden renderers', () => {
    showComparison();
    setEvidence('second', [true, false, true]);
    let retired: any;
    cy.window().then((win: any) => retired = win.commonService.visuals.transmissionChain.getChartCore('second'));
    cy.get('#transmission-chain-show-second').uncheck({ force: true });
    cy.window().should(() => expect(retired.destroyed()).to.equal(true));
    cy.get('#transmission-chain-show-second').check({ force: true });
    cy.get('#transmission-chain-show-first').uncheck({ force: true });
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    closeDashboardTab('Transmission Chain Explorer');
    goToTransmissionChainView();
    cy.window().should((win: any) => {
      const chain = win.commonService.visuals.transmissionChain;
      expect(chain.primaryChart.kind).to.equal('second');
      expect(chain.widgets.charts.second.categories).to.deep.equal(['contact', 'duo']);
      expect(targets(chain.getChartCore('second'))).to.deep.equal(['B', 'D']);
    });
  });

  it('exports both panels in SVG and PNG', () => {
    showComparison();
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    installSaveAsCaptureHook();
    cy.window().then((win: any) => {
      const chain = win.commonService.visuals.transmissionChain;
      chain.onNodeLabelVaribleChange('_id');
      chain.SelectedNetworkExportFileTypeListVariable = 'svg';
      chain.SelectedNetworkExportFilenameVariable = 'two-chart-comparison';
      return chain.exportVisualization();
    });
    const svgPath = `${Cypress.config('downloadsFolder')}/two-chart-comparison.svg`;
    writeCapturedDownloadToDisk('two-chart-comparison.svg', svgPath);
    cy.readFile(svgPath, 'utf8').should(svg => {
      for (const text of ['Contact Tracing with Duo-Links', 'Genetic Distance only']) expect(String(svg).includes(text), text).to.equal(true);
      for (const id of ids) expect(String(svg).includes(`${id}-plot-clip`), `${id} plot clipping`).to.equal(true);
    });
    cy.window().then((win: any) => {
      const chain = win.commonService.visuals.transmissionChain;
      chain.SelectedNetworkExportFileTypeListVariable = 'png';
      return chain.exportVisualization();
    });
    writeCapturedDownloadToDisk('two-chart-comparison.png', `${Cypress.config('downloadsFolder')}/two-chart-comparison.png`);
  });

  it('restores a hidden pair of charts and normalizes object endpoints without changing evidence', () => {
    showComparison();
    cy.get('#transmission-chain-show-first').uncheck({ force: true });
    cy.get('#transmission-chain-show-second').uncheck({ force: true });
    cy.contains('All charts are hidden.').should('be.visible');
    cy.get('#transmission-chain-show-second').check({ force: true });
    cy.window().then((win: any) => {
      const service = win.commonService;
      service.session.data.links.forEach((link: any) => { link.source = { id: link.source }; link.target = { _id: link.target }; });
      return service.visuals.transmissionChain.updateLayout();
    });
    cy.window().should((win: any) => {
      expect(targets(win.commonService.visuals.transmissionChain.cy)).to.deep.equal(['C', 'D']);
      expect(win.commonService.session.data.links[2].origin).to.deep.equal([epi, genetic]);
    });
  });
});

describe('Transmission Chain Explorer chart settings migration', () => {
  it('converts the old three chart settings into at most two independently configured slots', () => {
    const style: any = { transmissionChain: { charts: {
      contact: { visible: true, origins: [epi], categories: ['contact', 'duo'] },
      genetic: { visible: true, origins: [genetic], categories: ['genetic', 'duo'] },
      combined: { visible: true, origins: [epi, genetic], categories: ['contact', 'duo'] },
    } } };
    const settings = getTransmissionChainSettings(style);
    expect(Object.keys(settings.charts)).to.deep.equal(['first', 'second']);
    expect(settings.charts.first.categories).to.deep.equal(['contact', 'duo']);
    expect(settings.charts.second.categories).to.deep.equal(['genetic']);
    expect(settings.charts.first).not.to.have.property('mode');
    expect(settings.charts.second).not.to.have.property('mode');
    expect(settings.charts.first.origins).to.deep.equal([epi, genetic]);
    expect(settings.charts.second.origins).to.deep.equal([genetic]);
    expect(getTransmissionChainSettings(style).charts).to.deep.equal(settings.charts);
  });

  it('preserves the evidence projected by older contact/genetic display modes', () => {
    const settings = getTransmissionChainSettings({ transmissionChain: { charts: {
      first: { mode: 'contact', visible: true, origins: [epi, genetic], categories: ['contact', 'duo'] },
      second: { mode: 'genetic', visible: false, origins: [epi, genetic], categories: ['contact', 'duo'] },
    } } });
    expect(settings.charts.first.categories).to.deep.equal(['contact']);
    expect(settings.charts.second.categories).to.deep.equal(['genetic']);
    expect(settings.charts.second.visible).to.equal(false);
    expect(settings.charts.first).not.to.have.property('mode');
    expect(settings.charts.second).not.to.have.property('mode');
  });
});

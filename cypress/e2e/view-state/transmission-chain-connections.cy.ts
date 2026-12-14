import { goToTransmissionChainView, visitAppAndAcceptEula } from '../../support/journey-helpers';
import { explainTransmissionChainConnections } from '../../../src/app/visualizationComponents/TransmissionChainExplorerComponent/transmission-chain-connections';
import type { TransmissionChainConnectionChart } from '../../../src/app/visualizationComponents/TransmissionChainExplorerComponent/transmission-chain-connections';

const epi = 'Contacts.csv';
const genetic = 'Sequences.csv';
const dialog = () => cy.get('[role="dialog"]').filter(':visible').contains('Connections for ').closest('[role="dialog"]');
const evidence = (id: string, name: string) => cy.get(`[data-chart-settings="${id}"] [data-link-category="${name}"]`);
const rows = () => dialog().find('[data-connection-node]');
const details = (id: string, expanded = false) => dialog().find(`button[aria-label="${expanded ? 'Hide' : 'Show'} connection details for ${id}"]`);
const count = (name: string, value: number) => dialog().find(`[data-evidence-count="${name}"] strong`).should('have.text', String(value));
const explain = (id = 'A', chart = 'first') => {
  cy.window().then((win: any) => {
    const core = win.commonService.visuals.transmissionChain.getChartCore(chart);
    core.zoom(1);
    core.center(core.getElementById(id));
  });
  cy.window().then((win: any) => {
    const core = win.commonService.visuals.transmissionChain.getChartCore(chart);
    const point = core.getElementById(id).renderedPosition();
    cy.get(`#${core.container().id} canvas`).last().rightclick(point.x, point.y, { force: true });
  });
  cy.get('#transmission-chain-explain-connections').should('be.visible').click();
  dialog().should('contain.text', `Connections for ${id}`);
  cy.get('#transmission-chain-context-menu').should('not.be.visible');
};
const comparison = () => {
  cy.get('#transmission-chain-show-second').check({ force: true });
  evidence('second', 'contact').uncheck({ force: true });
  evidence('second', 'genetic').check({ force: true });
  evidence('second', 'duo').uncheck({ force: true });
  cy.window().should((win: any) => expect(win.commonService.visuals.transmissionChain.getChartCore('second')?.nodes().length).to.equal(5));
};

describe('Transmission Chain Explorer connection explanations', () => {
  beforeEach(() => {
    cy.viewport(1280, 800);
    visitAppAndAcceptEula({ skipDemoSession: false, dismissWelcomeOverlay: true });
    cy.window().then((win: any) => {
      const service = win.commonService;
      const base = service.session.data.nodes[0];
      const nodes = ['A', 'B', 'C', 'D', 'E', 'F'].map((id, index) => ({ ...base, id, _id: id, ID: id, index, selected: false, visible: true,
        Collection_Date: id === 'F' ? '' : `2024-01-0${index + 1}`,
        _rawDateValues: { Collection_Date: id === 'F' ? '' : `2024-01-0${index + 1}` } }));
      const links = [
        { source: 'A', target: 'B', origin: [epi], hasDistance: false, distance: 0 },
        { source: 'A', target: 'C', origin: [genetic], hasDistance: true, distance: 0, distanceOrigin: genetic },
        { source: 'A', target: 'D', origin: [epi, genetic], hasDistance: true, distance: 2, distanceOrigin: genetic },
        { source: 'A', target: 'F', origin: [epi], hasDistance: false, distance: 0 },
      ].map((link, index) => ({ ...link, index, visible: true }));
      Object.assign(service.session.data, { nodes, nodeFilteredValues: nodes, links, linkFilteredValues: links });
    });
    goToTransmissionChainView();
    cy.get('#transmission-chain-date-field').click({ force: true });
    cy.get('.p-select-overlay:visible').last().find('.p-select-option')
      .filter((_index, option) => option.textContent?.trim() === 'Collection_Date').click({ force: true });
    cy.window().should((win: any) => expect(win.commonService.visuals.transmissionChain.cy.nodes().length).to.equal(5));
  });

  it('counts logical neighbors and optionally includes evidence hidden by chart settings', () => {
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    explain();
    rows().should('have.length', 2);
    count('contact', 1); count('genetic', 0); count('duo', 1);
    dialog().find('[data-connection-node="D"]').should('contain.text', 'Duo-link').and('contain.text', '2 sources');
    cy.get('#transmission-chain-include-hidden-connections').check();
    rows().should('have.length', 3);
    count('contact', 1); count('genetic', 1); count('duo', 1);
    dialog().find('[data-connection-node="C"]').should('contain.text', 'Not shown');
    dialog().find('[data-connection-node="F"]').should('not.exist');
    details('C').click();
    dialog().should('contain.text', 'Recorded genetic distance: 0').and('contain.text', 'Not shown');
    cy.get('#transmission-chain-include-hidden-connections').uncheck();
    rows().should('have.length', 2);
    dialog().find('.connection-details').should('not.exist');
    dialog().contains('button', 'Close').click();
    cy.get('[role="dialog"]:visible').should('not.exist');
  });

  it('opens from either chart and explains full duo evidence alongside partial chart displays', () => {
    comparison();
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    for (const chart of ['first', 'second']) {
      explain('A', chart);
      rows().should('have.length', 3);
      count('contact', 1); count('genetic', 1); count('duo', 1);
      if (chart === 'first') cy.screenshot('explorer-connection-summary', { capture: 'viewport' });
      details('D').should('contain.text', 'Details').focus().type('{enter}');
      dialog().find('.connection-details').should('contain.text', epi).and('contain.text', genetic).and('contain.text', 'Recorded genetic distance: 2');
      // Revealing the section must bring the useful information into view,
      // without requiring a separate scroll after activating the control.
      dialog().contains('.connection-details h3', 'Why A and D are connected').should('be.visible');
      dialog().contains('.connection-details p', 'Recorded genetic distance: 2').should('be.visible');
      dialog().find('[data-connection-chart="first"]').should('contain.text', 'Duo-link');
      dialog().find('[data-connection-chart="second"]').should('contain.text', 'Genetic component only');
      if (chart === 'first') cy.screenshot('explorer-connection-expanded', { capture: 'viewport' });
      details('D', true).should('have.attr', 'aria-expanded', 'true').click();
      dialog().find('.connection-details').should('not.exist');
      dialog().contains('button', 'Close').click();
    }
  });

  it('explains origin exclusions without losing the pair evidence', () => {
    cy.contains('#transmission-chain-link-origins label', genetic).find('input').uncheck({ force: true });
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    explain();
    dialog().find('[data-connection-node="D"]').should('contain.text', 'Duo-link');
    details('D').click();
    dialog().find('[data-connection-chart="first"]').should('contain.text', 'Contact tracing component only').and('contain.text', 'Genetic origins are not selected.');
    details('B').click();
    dialog().find('.connection-details').should('contain.text', epi).and('not.contain.text', 'Recorded genetic distance');
  });

  it('uses a compact dialog that can be dragged by its title bar', () => {
    comparison();
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    explain();
    let start: DOMRect;
    dialog().should($dialog => {
      const box = $dialog[0].getBoundingClientRect();
      expect(box.width).to.be.closeTo(560, 1);
      expect(box.height).to.be.lessThan(500);
    }).then($dialog => { start = $dialog[0].getBoundingClientRect(); });
    dialog().find('.p-dialog-header').trigger('mousedown', 30, 20, { button: 0, which: 1, eventConstructor: 'MouseEvent' });
    cy.get('body').then($body => {
      cy.wrap($body).trigger('mousemove', { clientX: start.left + 110, clientY: start.top + 50, eventConstructor: 'MouseEvent', force: true });
      cy.wrap($body).trigger('mouseup', { eventConstructor: 'MouseEvent', force: true });
    });
    dialog().should($dialog => {
      const moved = $dialog[0].getBoundingClientRect();
      expect(moved.left - start.left, 'dragged horizontally').to.be.greaterThan(60);
      expect(moved.top - start.top, 'dragged vertically').to.be.greaterThan(20);
    });
  });

  it('supports only Chart 2 and gives isolated nodes an empty state without altering selection or positions', () => {
    comparison();
    cy.get('#transmission-chain-show-first').uncheck({ force: true });
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    cy.window().then((win: any) => {
      const core = win.commonService.visuals.transmissionChain.cy;
      core.getElementById('D').select();
      win.__connectionPositions = core.nodes().map((node: any) => ({ id: node.id(), position: { ...node.position() } }));
    });
    explain('A', 'second');
    rows().should('have.length', 2);
    count('duo', 1); count('genetic', 1); count('contact', 0);
    dialog().contains('button', 'Close').click();
    explain('E', 'second');
    rows().should('not.exist');
    cy.get('#transmission-chain-include-hidden-connections').check();
    dialog().should('contain.text', 'No directly connected nodes in the current filtered data.');
    cy.window().should((win: any) => {
      const core = win.commonService.visuals.transmissionChain.cy;
      expect(core.nodes(':selected').map((node: any) => node.id())).to.deep.equal(['D']);
      expect(core.nodes().map((node: any) => ({ id: node.id(), position: { ...node.position() } }))).to.deep.equal(win.__connectionPositions);
    });
  });

  it('keeps global filters and excluded dates respected and refreshes an open explanation', () => {
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    explain();
    cy.get('#transmission-chain-include-hidden-connections').check();
    rows().should('have.length', 3);
    cy.window().then((win: any) => {
      const service = win.commonService;
      service.session.data.nodeFilteredValues = service.session.data.nodes.filter((node: any) => node._id !== 'B');
      service.session.data.links.find((link: any) => link.target === 'D').visible = false;
      service.visuals.transmissionChain.onFilterDataChange();
    });
    rows().should('have.length', 1).and('have.attr', 'data-connection-node', 'C');
    dialog().find('[data-connection-node="F"]').should('not.exist');
    cy.window().then((win: any) => {
      const service = win.commonService;
      service.session.data.nodeFilteredValues = service.session.data.nodeFilteredValues.filter((node: any) => node._id !== 'A');
      service.visuals.transmissionChain.onFilterDataChange();
    });
    cy.get('[role="dialog"]:visible').should('not.exist');
  });

  it('keeps the summary readable in a narrow viewport', () => {
    comparison();
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    explain();
    cy.viewport(480, 800);
    dialog().should($dialog => {
      const box = $dialog[0].getBoundingClientRect();
      expect(box.left).to.be.at.least(0);
      expect(box.right).to.be.at.most(480);
      const content = $dialog[0].querySelector('.p-dialog-content');
      expect(content.scrollWidth).to.be.at.most(content.clientWidth + 1);
    });
    details('D').click();
    dialog().contains('h3', 'Why A and D are connected').scrollIntoView().should('be.visible');
    dialog().find('[data-connection-chart="second"]').scrollIntoView().should('be.visible');
    dialog().find('.p-dialog-content').should($content => expect($content[0].scrollWidth).to.be.at.most($content[0].clientWidth + 1));
  });
});

describe('Transmission Chain Explorer logical evidence grouping', () => {
  const labels = new Map(['A', 'B', 'C', 'D'].map(id => [id, id]));
  const charts: TransmissionChainConnectionChart[] = [{ kind: 'first', label: 'Chart 1', title: 'All evidence',
    settings: { visible: true, categories: ['contact', 'genetic', 'duo'], origins: [epi, genetic] } }];

  it('deduplicates reversed and object endpoints and sources without changing canonical evidence', () => {
    const links = [
      { source: { _id: 'A' }, target: { id: 'B' }, origin: [epi, epi], hasDistance: false, distance: 0 },
      { source: 'B', target: 'A', origin: [genetic], hasDistance: true, distance: 0 },
      { source: 'A', target: 'A', origin: [epi] },
      { source: 'A', target: 'hidden', origin: [epi] },
    ];
    const original = JSON.stringify(links);
    const result = explainTransmissionChainConnections('A', links, labels, charts, new Set([genetic]));
    expect(result).to.have.length(1);
    expect(result[0].category).to.equal('duo');
    expect(result[0].origins).to.deep.equal([epi, genetic]);
    expect(result[0].distances).to.deep.equal([0]);
    expect(JSON.stringify(links)).to.equal(original);
  });

  it('uses evidence provenance and never treats placeholder zero or missing distances as genetic measurements', () => {
    const result = explainTransmissionChainConnections('A', [
      { source: 'A', target: 'B', origin: [epi], hasDistance: false, distance: 0 },
      { source: 'A', target: 'C', origin: [genetic], hasDistance: true, distance: '' },
      { source: 'A', target: 'D', origin: [genetic], hasDistance: true, distance: null },
    ], labels, charts, new Set([genetic]));
    expect(result.map(row => row.category)).to.deep.equal(['contact', 'genetic', 'genetic']);
    expect(result.every(row => row.distances.length === 0)).to.equal(true);
  });
});

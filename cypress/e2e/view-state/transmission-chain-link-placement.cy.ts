import type { Core, EdgeSingular } from 'cytoscape';
import { goToTransmissionChainView, visitAppAndAcceptEula } from '../../support/journey-helpers';

const graph = () => cy.window().its('commonService.visuals.transmissionChain.cy') as Cypress.Chainable<Core>;
const selectOption = (selector: string, label: string): void => {
  cy.get(selector).click({ force: true });
  cy.get('.p-select-overlay:visible').last().find('.p-select-option')
    .filter((_index, option) => String(option.textContent || '').trim() === label)
    .should('have.length', 1).click({ force: true });
  cy.get('.p-select-overlay:visible').should('not.exist');
};

const expectDrawnPaths = (core: Core, gap = 3): void => {
  const logicalEdges = new Map<string, EdgeSingular>();
  core.edges().forEach(edge => logicalEdges.set(String(edge.data('transmissionChainPathId')), edge));
  const runs: Array<{ id: string; axis: 'x' | 'y'; coordinate: number; start: number; end: number; width: number }> = [];
  const invalid: string[] = [];
  const reversed: string[] = [];
  const overlapping: string[] = [];
  logicalEdges.forEach(edge => {
    const points = [edge.sourceEndpoint(), ...edge.segmentPoints(), edge.targetEndpoint()];
    const source = edge.source().position();
    const target = edge.target().position();
    const direction = { x: Math.sign(target.x - source.x), y: Math.sign(target.y - source.y) };
    points.forEach((point, index) => {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        invalid.push(edge.id());
        return;
      }
      if (!index) return;
      const previous = points[index - 1];
      if (!previous) return;
      for (const axis of ['x', 'y'] as const) {
        if (direction[axis] && (point[axis] - previous[axis]) * direction[axis] < -0.001) reversed.push(`${edge.id()}: ${axis}`);
      }
      const vertical = Math.abs(point.x - previous.x) < 0.001;
      const horizontal = Math.abs(point.y - previous.y) < 0.001;
      if (!vertical && !horizontal) return;
      const start = vertical ? previous.y : previous.x;
      const end = vertical ? point.y : point.x;
      if (Math.abs(end - start) < 0.01) return;
      runs.push({ id: edge.id(), axis: vertical ? 'x' : 'y', coordinate: vertical ? point.x : point.y,
        start: Math.min(start, end), end: Math.max(start, end), width: Number(edge.data('width')) });
    });
  });
  let parallelPairs = 0;
  runs.forEach((first, index) => runs.slice(index + 1).forEach(second => {
    if (first.id === second.id || first.axis !== second.axis) return;
    if (Math.min(first.end, second.end) - Math.max(first.start, second.start) < 0.01) return;
    parallelPairs++;
    if (Math.abs(first.coordinate - second.coordinate) < (first.width + second.width) / 2 + gap - 0.01) overlapping.push(`${first.id}, ${second.id}`);
  }));
  expect(invalid, 'every endpoint and bend is drawable').to.deep.equal([]);
  expect(reversed, 'paths approach nodes without doubling back').to.deep.equal([]);
  expect(overlapping, 'parallel runs retain their gap').to.deep.equal([]);
  expect(parallelPairs, 'parallel runs exercise separation').to.be.greaterThan(0);
};

describe('Transmission Chain Explorer shared paths', () => {
  beforeEach(() => {
    cy.viewport(1280, 600);
    visitAppAndAcceptEula({ skipDemoSession: false, dismissWelcomeOverlay: true });
    goToTransmissionChainView();
    cy.contains('#transmission-chain-link-origins button', 'Select All').click({ force: true });
    cy.get('[data-link-category="genetic"]').check({ force: true });
    cy.get('#transmission-chain-show-second').uncheck({ force: true });
    selectOption('#transmission-chain-date-field', 'Collection_Date');
    graph().should(core => expect(core.edges().length).to.be.greaterThan(2));
    cy.contains('.p-dialog:visible .nav-link', 'Network').click({ force: true });
  });

  it('places shared stepped paths beside each other without changing individual link widths', () => {
    let sharedIds: string[];
    let widths: Record<string, number>;
    cy.get('#transmission-chain-link-placement').should('contain.text', 'Overlapping');
    graph().then(core => {
      widths = Object.fromEntries(core.edges().map(edge => [edge.id(), parseFloat(edge.style('width'))]));
      const edges = core.edges().filter(edge => !edge.data('secondLink')).toArray();
      for (const first of edges) {
        const source = first.source().position();
        const candidates = edges.filter(edge => edge.id() !== first.id()
          && edge.source().id() === first.source().id()
          && Math.sign(edge.target().position('y') - source.y) === Math.sign(first.target().position('y') - source.y)
          && Math.abs(edge.target().position('y') - source.y) > 1);
        if (candidates.length) {
          sharedIds = [first.id(), candidates[0].id()];
          break;
        }
      }
      expect(sharedIds, 'two links with a shared stem').to.have.length(2);
      core.edges().forEach(edge => expect(edge.style('curve-style')).to.equal('taxi'));
    });
    selectOption('#transmission-chain-link-placement', 'Adjacent');
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    graph().should(core => {
      expectDrawnPaths(core);
      core.edges().forEach(edge => {
        expect(edge.style('curve-style')).to.equal('segments');
        expect(parseFloat(edge.style('width')), `${edge.id()} retains its stroke width`).to.equal(widths[edge.id()]);
        edge.segmentPoints().forEach(point => expect(Number.isFinite(point.x) && Number.isFinite(point.y)).to.equal(true));
      });
      const groups = new Map<string, EdgeSingular[]>();
      core.edges().forEach(edge => {
        const id = String(edge.data('transmissionChainPathId'));
        groups.set(id, [...(groups.get(id) || []), edge]);
      });
      const multiOrigin = [...groups.values()].find(edges => edges.length > 1);
      expect(multiOrigin, 'multi-origin link retains both colors').to.have.length.greaterThan(1);
      expect(multiOrigin[1].segmentPoints(), 'solid and dashed colors share one logical path').to.deep.equal(multiOrigin[0].segmentPoints());
    });
    cy.screenshot('explorer-adjacent-shared-paths', { capture: 'viewport' });

    cy.window().then((win: any) => {
      const chain = win.commonService.visuals.transmissionChain;
      chain.widgets['transmission-chain-link-width'] = 20;
      chain.scaleLinkWidth();
      chain.fit();
    });
    graph().should(core => expectDrawnPaths(core));
    graph().then(core => {
      const node = core.getElementById(sharedIds[0]).target();
      node.position('y', node.position('y') + 20);
    });
    graph().should(core => {
      expectDrawnPaths(core);
      core.edges().forEach(edge => expect(parseFloat(edge.style('width'))).to.equal(20));
    });
    cy.get('[data-testid="transmission-chain-settings-button"]').click({ force: true });
    selectOption('#transmission-chain-link-placement', 'Overlapping');
    graph().should(core => core.edges().forEach(edge => {
      expect(edge.style('curve-style')).to.equal('taxi');
      expect(edge.style('edge-distances')).to.equal('intersection');
      expect(parseFloat(edge.style('width'))).to.equal(20);
    }));
  });

  it('retains the shared-path choice when changing line style and rebuilding the graph', () => {
    selectOption('#transmission-chain-link-placement', 'Adjacent');
    selectOption('#transmission-chain-line-style', 'Curved');
    cy.get('#transmission-chain-link-placement').should('not.exist');
    graph().should(core => core.edges().forEach(edge => expect(edge.style('curve-style')).to.equal('unbundled-bezier')));
    selectOption('#transmission-chain-line-style', 'Stepped');
    cy.get('#transmission-chain-link-placement').should('contain.text', 'Adjacent');
    cy.window().then((win: any) => win.commonService.visuals.transmissionChain.updateLayout());
    graph().should(core => core.edges().forEach(edge => {
      expect(edge.style('curve-style')).to.equal('segments');
      expect(edge.segmentPoints().length).to.be.greaterThan(0);
    }));
  });

  it('keeps every path drawable while widths and the parallel gap change repeatedly', () => {
    selectOption('#transmission-chain-link-placement', 'Adjacent');
    cy.get('#transmission-chain-link-gap').should('have.value', '3');
    for (const gap of [0, 6, 3]) {
      cy.get('#transmission-chain-link-gap').invoke('val', gap).trigger('input').trigger('change');
      graph().should(core => expectDrawnPaths(core, gap));
    }
    cy.contains('.p-dialog:visible .nav-link', 'Links').scrollIntoView().click();
    cy.get('.p-dialog:visible .tab-pane.active').contains('p-accordion-header', 'Shapes and Sizes').scrollIntoView().click();
    cy.get('#transmission-chain-link-width-variable').scrollIntoView();
    selectOption('#transmission-chain-link-width-variable', 'None');
    cy.get('#transmission-chain-link-width').scrollIntoView().should('be.visible');
    for (const width of [0.3, 1.2, 3, 6, 12, 20.1, 30, 3]) {
      cy.get('#transmission-chain-link-width').invoke('val', width).trigger('input', { force: true }).trigger('change', { force: true });
      graph().should(core => {
        expectDrawnPaths(core);
        core.edges().forEach(edge => expect(Number(edge.data('width'))).to.be.closeTo(width, 0.001));
      });
    }
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    cy.screenshot('explorer-separated-paths-thin', { capture: 'fullPage' });
  });

  it('keeps same-date paths visible and separated while nodes move', () => {
    selectOption('#transmission-chain-link-placement', 'Adjacent');
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    cy.window().then((win: any) => {
      const service = win.commonService;
      service.getVisibleNodes().forEach((node: any) => {
        node._rawDateValues = { ...node._rawDateValues, Collection_Date: '2021-07-01' };
      });
      return service.visuals.transmissionChain.updateLayout();
    });
    graph().should(core => expectDrawnPaths(core));
    for (const movement of [5, -15, 25, -5]) {
      graph().then(core => {
        const node = core.edges().first().target();
        node.position('y', node.position('y') + movement);
      });
      graph().should(core => expectDrawnPaths(core));
    }
    cy.screenshot('explorer-separated-same-date-paths', { capture: 'fullPage' });
  });
});

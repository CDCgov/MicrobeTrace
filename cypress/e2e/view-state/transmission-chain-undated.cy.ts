import type { Core } from 'cytoscape';
import { goToTransmissionChainView, visitAppAndAcceptEula } from '../../support/journey-helpers';

const dateField = 'Collection_Date';
const undatedIds = ['P1', 'P2', 'P3'];
const graph = () => cy.window().its('commonService.visuals.transmissionChain.cy') as Cypress.Chainable<Core>;
const nodes = (core: Core) => core.nodes(':visible').filter(node => !node.isParent());

const selectOption = (selector: string, label: string): void => {
  cy.get(selector).click({ force: true });
  cy.get('.p-select-overlay:visible').last().find('.p-select-option')
    .filter((_index, option) => String(option.textContent || '').trim() === label)
    .should('have.length', 1).click({ force: true });
  cy.get('.p-select-overlay:visible').should('not.exist');
  cy.window().should((win: any) => {
    const chain = win.commonService.visuals.transmissionChain;
    expect(chain.rendering, 'layout finished').to.equal(false);
    expect(chain.renderQueued, 'no pending layout').to.equal(false);
  });
};

const setPosition = (position: 'Hide' | 'Start' | 'End'): void => {
  selectOption('#transmission-chain-undated-position', { Hide: 'Hide', Start: 'Start / left', End: 'End / right' }[position]);
  cy.window().its('commonService.session.style.transmissionChain.transmission-chain-undated-position').should('equal', position);
};

const expectUndatedLabel = (id = 'P1'): void => {
  cy.get('.timeline-axis-label').filter((_index, element) => element.textContent === 'No date')
    .should('have.length', 1).and('be.visible').should($label => {
      const element = $label[0];
      const core = (element.ownerDocument.defaultView as any).commonService.visuals.transmissionChain.cy as Core;
      expect(Number(element.getAttribute('x')), 'No date label aligns with undated nodes')
        .to.be.closeTo(core.getElementById(id).renderedPosition('x'), 1);
    });
};

describe('Transmission Chain Explorer nodes without dates', () => {
  beforeEach(() => {
    cy.viewport(1280, 900);
    visitAppAndAcceptEula({ skipDemoSession: false, dismissWelcomeOverlay: true });
    goToTransmissionChainView();
    cy.get('#transmission-chain-show-second').uncheck({ force: true });
    selectOption('#transmission-chain-date-field', dateField);
  });

  it('toggles undated nodes and their links between hidden, left and right columns', () => {
    cy.get('#transmission-chain-undated-position').should('contain.text', 'Hide');
    graph().should(core => expect(nodes(core).length).to.equal(30));
    cy.contains('.timeline-axis-label', 'No date').should('not.exist');

    for (const position of ['Start', 'End'] as const) {
      setPosition(position);
      cy.closeSettingsPane('Transmission Chain Explorer Settings');
      graph().should(core => {
        expect(nodes(core).length).to.equal(33);
        const undated = nodes(core).filter(node => undatedIds.includes(node.id()));
        const dated = nodes(core).filter(node => !undatedIds.includes(node.id()));
        expect(undated.map(node => node.id()).sort()).to.deep.equal(undatedIds);
        const datedX = dated.map(node => node.position('x'));
        undated.forEach(node => {
          if (position === 'Start') expect(node.position('x')).to.be.lessThan(Math.min(...datedX));
          else expect(node.position('x')).to.be.greaterThan(Math.max(...datedX));
        });
        expect(undated.connectedEdges().length, 'links to undated nodes are restored').to.be.greaterThan(0);
        const ordered = dated.toArray().sort((a, b) => Date.parse(a.data(dateField)) - Date.parse(b.data(dateField)));
        for (let index = 1; index < ordered.length; index++) {
          expect(ordered[index].position('x'), 'dates remain chronological').to.be.at.least(ordered[index - 1].position('x'));
        }
      });
      cy.get('[data-testid="transmission-chain-excluded-nodes-button"]').should('have.text', '0');
      expectUndatedLabel();
      graph().then(core => core.zoom(core.zoom() * 0.8));
      expectUndatedLabel();
      cy.viewport(1000, 700);
      cy.get('[data-testid="transmission-chain-center-button"]').click({ force: true });
      expectUndatedLabel();
      cy.get('[data-testid="transmission-chain-settings-button"]').click({ force: true });
    }

    setPosition('Hide');
    graph().should(core => {
      expect(nodes(core).length).to.equal(30);
      undatedIds.forEach(id => expect(core.getElementById(id).empty()).to.equal(true));
      expect(core.edges().some(edge => undatedIds.includes(edge.source().id()) || undatedIds.includes(edge.target().id()))).to.equal(false);
    });
    cy.contains('.timeline-axis-label', 'No date').should('not.exist');
    cy.get('[data-testid="transmission-chain-excluded-nodes-button"]').should('have.text', '3');
    cy.window().its('commonService.session.style.widgets').should('not.have.property', 'transmission-chain-undated-position');
  });

  it('opens the undated-node setting from a compact link in the excluded-nodes dialog', () => {
    cy.contains('.p-dialog:visible .nav-link', 'Network').click({ force: true });
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    cy.get('[data-testid="transmission-chain-excluded-nodes-button"]').click({ force: true });
    cy.get('.transmission-chain-excluded-nodes-dialog').should('contain.text', 'To display nodes without dates, update the setting.');
    cy.get('[data-testid="transmission-chain-undated-settings-link"]')
      .should('be.visible').and('have.css', 'font-size', '13px')
      .and('have.css', 'text-decoration-line', 'underline');
    cy.screenshot('explorer-excluded-nodes-setting-link', { capture: 'viewport' });
    cy.get('[data-testid="transmission-chain-undated-settings-link"]').click();
    cy.get('.transmission-chain-excluded-nodes-dialog').should('not.be.visible');
    cy.get('#transmission-chain-undated-position').should('be.visible').find('[role="combobox"]').should('be.focused');
    selectOption('#transmission-chain-undated-position', 'Start / left');
    graph().should(core => expect(nodes(core).length).to.equal(33));
    cy.closeSettingsPane('Transmission Chain Explorer Settings');
    cy.get('[data-testid="transmission-chain-excluded-nodes-button"]').click({ force: true });
    cy.get('.transmission-chain-excluded-nodes-dialog').should('contain.text', 'No nodes are currently excluded');
  });

  it('separates missing and invalid dates from a single valid date and omits the column when all dates are valid', () => {
    let datedId: string;
    let missingId: string;
    cy.window().then((win: any) => {
      const service = win.commonService;
      const source = service.getVisibleNodes();
      datedId = String(source[0]._id ?? source[0].id);
      missingId = String(source[1]._id ?? source[1].id);
      source.forEach((node: any, index: number) => {
        node[dateField] = index === 0 ? '2021-07-01' : [null, undefined, '', 'not-a-date', 'null', '   '][index % 6];
        node._rawDateValues = { ...node._rawDateValues, [dateField]: node[dateField] };
      });
    });
    for (const position of ['Start', 'End'] as const) {
      setPosition(position);
      graph().should(core => {
        expect(nodes(core).length).to.equal(33);
        const datedX = core.getElementById(datedId).position('x');
        nodes(core).filter(node => node.id() !== datedId).forEach(node => {
          if (position === 'Start') expect(node.position('x')).to.be.lessThan(datedX);
          else expect(node.position('x')).to.be.greaterThan(datedX);
        });
      });
      cy.then(() => expectUndatedLabel(missingId));
      cy.contains('.timeline-axis-label', 'Jul 1').should('exist');
    }
    cy.window().then((win: any) => {
      const service = win.commonService;
      service.getVisibleNodes().forEach((node: any) => node._rawDateValues[dateField] = '2021-07-01');
      return service.visuals.transmissionChain.updateLayout();
    });
    graph().should(core => expect(nodes(core).length).to.equal(33));
    cy.contains('.timeline-axis-label', 'No date').should('not.exist');
    cy.contains('.timeline-axis-label', 'Jul 1').should('exist');
  });

  it('renders an all-undated graph with a No date axis value for either placement', () => {
    cy.window().then((win: any) => {
      win.commonService.getVisibleNodes().forEach((node: any) => {
        node._rawDateValues = { ...node._rawDateValues, [dateField]: null };
      });
    });
    for (const position of ['Start', 'End'] as const) {
      setPosition(position);
      graph().should(core => {
        expect(nodes(core).length).to.equal(33);
        const columnX = nodes(core).first().position('x');
        nodes(core).forEach(node => {
          expect(node.position('x')).to.equal(columnX);
          expect(Number.isFinite(node.position('y'))).to.equal(true);
        });
      });
      expectUndatedLabel();
      cy.get('.timeline-axis-label').should('have.length', 1);
    }
    setPosition('Hide');
    graph().should(core => expect(nodes(core).length).to.equal(0));
    cy.get('.timeline-axis-label').should('not.exist');
  });
});

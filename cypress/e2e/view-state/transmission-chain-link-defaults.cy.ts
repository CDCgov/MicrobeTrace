import type { Core } from 'cytoscape';
import { goToTransmissionChainView, visitAppAndAcceptEula } from '../../support/journey-helpers';

const epiOrigin = 'COVID-19_simulated_ContactTracing.csv';
const geneticOrigin = 'COVID_Dummy_distance_edgelist.csv';
const graph = () => cy.window().its('commonService.visuals.transmissionChain.cy') as Cypress.Chainable<Core>;
const selectedOrigins = () => cy.window().its('commonService.visuals.transmissionChain.widgets.transmission-chain-link-origins');
const originCheckbox = (origin: string) => cy.contains('#transmission-chain-link-origins label', origin).find('input[type="checkbox"]');
const selectDateField = (): void => {
  cy.get('#transmission-chain-date-field').click({ force: true });
  cy.get('.p-select-overlay:visible').last().find('.p-select-option')
    .filter((_index, option) => option.textContent?.trim() === 'Collection_Date').click({ force: true });
  cy.get('.p-select-overlay:visible').should('not.exist');
  graph().should(core => expect(core.nodes().length).to.be.greaterThan(0));
};

describe('Transmission Chain Explorer default link lists', () => {
  beforeEach(() => {
    cy.viewport(1280, 800);
    visitAppAndAcceptEula({ skipDemoSession: false, dismissWelcomeOverlay: true });
  });

  it('defaults to contact and duo categories while retaining both origins of duo pairs', () => {
    goToTransmissionChainView();
    selectedOrigins().should('deep.equal', [epiOrigin, geneticOrigin]);
    originCheckbox(epiOrigin).should('be.checked');
    originCheckbox(geneticOrigin).should('be.checked');
    selectDateField();
    cy.window().should((win: any) => {
      const service = win.commonService;
      const core: Core = service.visuals.transmissionChain.cy;
      const ids = new Set(core.nodes().map(node => node.id()));
      const key = (link: any) => `${link.source}:${link.target}:${link.index}`;
      const expected = service.getVisibleLinksIgnoringTimeline().filter((link: any) =>
        link.origin.includes(epiOrigin) && ids.has(String(link.source)) && ids.has(String(link.target)));
      expect([...new Set(core.edges().map(edge => key(edge.data())))].sort(), 'only contact and duo pairs are rendered')
        .to.deep.equal(expected.map(key).sort());
      const merged = expected.find((link: any) => link.origin.includes(geneticOrigin));
      expect(merged, 'sample contains a merged epi/genetic pair').to.exist;
      expect(core.edges().some(edge => key(edge.data()) === key(merged)), 'merged epi evidence is retained').to.equal(true);
      core.edges().forEach(edge => expect(['contact', 'duo']).to.include(edge.data('transmissionChainCategory')));
      expect(service.getVisibleLinksIgnoringTimeline().some((link: any) => link.origin.includes(geneticOrigin)), 'global links are unchanged').to.equal(true);
    });
    cy.screenshot('explorer-contact-links-default', { capture: 'viewport' });
    cy.get('[data-link-category="genetic"]').check({ force: true });
    selectedOrigins().should('include', geneticOrigin);
    graph().should(core => expect(core.edges().some(edge => edge.data('transmissionChainCategory') === 'genetic'), 'genetic-only pairs can be enabled manually').to.equal(true));
    cy.contains('#transmission-chain-link-origins button', 'Clear').click({ force: true });
    selectedOrigins().should('deep.equal', []);
    cy.window().then((win: any) => win.commonService.visuals.transmissionChain.updateLayout());
    graph().should(core => expect(core.edges().length, 'explicitly clearing lists stays empty').to.equal(0));
  });

  it('uses distance provenance, including zero distances and legacy flags, instead of filenames', () => {
    cy.window().then((win: any) => {
      win.commonService.session.data.links = [
        { origin: ['Epi distance survey.csv'], distance: 0, hasDistance: false },
        { origin: ['Epi distance survey.csv', 'Sequence links.csv'], distance: 0, hasDistance: true, distanceOrigins: ['Sequence links.csv'] },
        { origin: 'Legacy sequences.csv', distance: 0, hasDistance: true, distanceOrigin: 'Legacy sequences.csv' },
        { origin: ['Flag-only sequences.csv'], distance: 0, hasDistance: true },
      ];
    });
    goToTransmissionChainView();
    selectedOrigins().should('have.length', 4);
    originCheckbox('Epi distance survey.csv').should('be.checked');
    for (const origin of ['Sequence links.csv', 'Legacy sequences.csv', 'Flag-only sequences.csv']) {
      originCheckbox(origin).should('be.checked');
    }
    cy.window().then((win: any) => {
      const chain = win.commonService.visuals.transmissionChain;
      win.commonService.session.data.links = [{ origin: ['Genetic only.csv'], hasDistance: true, distanceOrigin: 'Genetic only.csv', distance: 0 }];
      expect(chain.TransmissionChainLinkOriginOptions).to.have.length(4);
      chain.widgets.charts.first.origins = null;
      chain.loadSettings();
    });
    selectedOrigins().should('deep.equal', ['Genetic only.csv']);
  });

  it('waits for link data before initializing the default selection', () => {
    cy.window().then((win: any) => win.commonService.session.data.links = []);
    goToTransmissionChainView();
    cy.window().should((win: any) => {
      expect(win.commonService.visuals.transmissionChain.widgets['transmission-chain-link-origins']).to.equal(null);
    });
    cy.window().then((win: any) => {
      win.commonService.session.data.links = [
        { origin: ['Contact tracing.csv'], hasDistance: false },
        { origin: ['Sequences.csv'], hasDistance: true, distanceOrigin: 'Sequences.csv', distance: 0 },
      ];
      win.commonService.visuals.transmissionChain.loadSettings();
    });
    selectedOrigins().should('deep.equal', ['Contact tracing.csv', 'Sequences.csv']);
  });
});

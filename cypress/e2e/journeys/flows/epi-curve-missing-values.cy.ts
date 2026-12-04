/// <reference types="cypress" />

import type { DatasetProfile } from '../datasets/types';
import {
  launchProfileToEpiCurve, openEpiCurveSettingsDialog,
  saveSessionFromFileMenu, visitAppAndAcceptEula, waitForProcessingDialogToClear,
} from '../../../support/journey-helpers';
import { addEpiCurveSeries, selectEpiCurveDropdown } from '../../../support/epi-curve-helpers';

const profile: DatasetProfile = {
  id: 'epi-curve-missing-bins', title: 'Missing values and recorded zeros', tags: ['epi-curve'],
  files: [{ name: 'EpiCurve_MissingBins.csv', datatype: 'node', field1: 'ID' }],
  preLaunch: { metric: 'snps', threshold: 16, defaultView: '2D Network' },
  expectations: { afterLaunch: { nodes: 7, visibleLinks: 0 } },
};

const skip = () => cy.get('#epi-skip-missing-1');
const line = () => cy.get('.epiCurve-line-overlay[data-field-index="0"]');
const bars = () => cy.get('.epiCurve-bar-series[data-field-index="0"]');
const segments = (count: number) => line().invoke('attr', 'd').should(d => {
  expect((d!.match(/M/g) || []).length, 'continuous line segments').to.equal(count);
});
const cumulative = (enabled: boolean) => {
  cy.get('#epi-series-cumulative-select-1').click({ force: true });
  cy.contains('.p-select-overlay:visible [role="option"]', enabled ? 'On (running total)' : 'Off (per bin)').click({ force: true });
  cy.get('body').find('.p-select-overlay:visible').should('have.length', 0);
};

describe('Epi Curve optional missing-value gaps', () => {
  beforeEach(() => {
    launchProfileToEpiCurve(profile);
    openEpiCurveSettingsDialog();
    selectEpiCurveDropdown('Date Field', 'Date');
    selectEpiCurveDropdown('Graph Type', 'Multi: Overlay');
    selectEpiCurveDropdown('Value Field 1', 'Total');
    selectEpiCurveDropdown('Aggregation 1', 'Last');
    selectEpiCurveDropdown('Series Type 1', 'Line');
    selectEpiCurveDropdown('Bin Size', 'Day');
  });

  it('defaults off, breaks lines at missing values, preserves zero, and leaves Count unchanged', () => {
    skip().should('not.be.checked').and('not.be.disabled');
    segments(1);
    skip().check({ force: true });
    segments(3);
    cy.get('.epiCurve-line-isolated-point').should('have.length', 1);
    addEpiCurveSeries(2);
    selectEpiCurveDropdown('Date Field 2', 'Date');
    selectEpiCurveDropdown('Value Field 2', 'Cases');
    cy.get('.epiCurve-bar-series[data-field-index="1"] title').eq(2).should('contain.text', 'Total (Last): No data');
    cy.get('.epiCurve-bar-series[data-field-index="1"] title').eq(4).should('contain.text', 'Total (Last): 0');
    selectEpiCurveDropdown('Aggregation 1', 'Count');
    skip().should('be.disabled').and('not.be.checked');
    segments(1);
    cy.window().should((win: any) => {
      expect(win.commonService.visuals.epiCurve.seriesDataInclusionSummaries[0].plottedRecords).to.equal(7);
    });
    selectEpiCurveDropdown('Aggregation 1', 'Last');
    skip().should('be.checked').uncheck({ force: true });
    segments(1);
  });

  it('omits missing bars and preserves gaps while cumulative totals resume', () => {
    skip().check({ force: true });
    selectEpiCurveDropdown('Series Type 1', 'Bar');
    bars().should('have.length', 5);
    bars().eq(2).find('title').should('contain.text', 'Total (Last): 130');
    bars().eq(3).find('title').should('contain.text', 'Total (Last): 0');
    cumulative(true);
    bars().eq(2).find('title').should('contain.text', 'Total (Last): 340');
    bars().eq(3).find('title').should('contain.text', 'Total (Last): 340');
    bars().last().find('title').should('contain.text', 'Total (Last): 500');
    selectEpiCurveDropdown('Aggregation 1', 'Sum');
    selectEpiCurveDropdown('Color By', 'Group');
    cy.get('.epiCurve-stacked-bar-segment[data-stack-index="0"]').should('have.length', 5);
    cy.get('.epiCurve-stacked-bar-segment').last().should('have.attr', 'data-stack-total', '500');
  });

  it('retains the checkbox through session save/reopen and exports the segmented line', () => {
    skip().check({ force: true });
    cy.closeSettingsPane('Epi Curve Settings');
    const name = `cypress_epi_gaps_${Date.now()}`;
    const path = `${Cypress.config('downloadsFolder')}/${name}.microbetrace`;
    saveSessionFromFileMenu(name);
    cy.readFile(path, 'utf8', { log: false }).should(text => {
      expect(text.includes('epiCurve-series-skipMissing'), 'saved missing-value setting').to.equal(true);
    });
    visitAppAndAcceptEula();
    cy.get('#fileDropRef').selectFile(path, { force: true });
    waitForProcessingDialogToClear(30000);
    cy.window().its('commonService.session.network.isFullyLoaded').should('equal', true);
    cy.get('#epiCurveSVG:visible', { timeout: 20000 }).should('have.length', 1);
    segments(3);
    openEpiCurveSettingsDialog();
    skip().should('be.checked');
    cy.closeSettingsPane('Epi Curve Settings');
    cy.get('#tool-btn-container-epi a[title="Export Screen"]').click({ force: true });
    cy.contains('.p-dialog:visible .p-dialog-title', 'Export Epi Curve').parents('.p-dialog').within(() => {
      cy.get('input[placeholder="Filename"]').type(name);
      cy.get('select.form-control').select('svg');
      cy.contains('button', 'Export').click({ force: true });
    });
    cy.readFile(`cypress/downloads/${name}.svg`, 'utf8', { log: false }).should(text => {
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      const d = doc.querySelector('.epiCurve-line-overlay')!.getAttribute('d')!;
      expect((d.match(/M/g) || []).length, 'exported line segments').to.equal(3);
      expect(doc.querySelectorAll('.epiCurve-line-isolated-point').length, 'exported isolated points').to.equal(1);
    });
  });
});

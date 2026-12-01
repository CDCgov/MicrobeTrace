/// <reference types="cypress" />

import type { DatasetProfile } from '../datasets/types';
import {
  launchProfileToEpiCurve, openEpiCurveSettingsDialog,
  saveSessionFromFileMenu, visitAppAndAcceptEula, waitForProcessingDialogToClear,
} from '../../../support/journey-helpers';
import {
  addEpiCurveSeries, selectEpiCurveDropdown, selectEpiCurveSettingsTab, setEpiCurveRange, setEpiCurveSeriesCumulative,
} from '../../../support/epi-curve-helpers';

const profile: DatasetProfile = {
  id: 'epi-curve-chart-text-median', title: 'Chart text and median aggregation', tags: ['epi-curve'],
  files: [{ name: 'EpiCurve_MissingBins.csv', datatype: 'node', field1: 'ID' }],
  preLaunch: { metric: 'snps', threshold: 16, defaultView: '2D Network' },
  expectations: { afterLaunch: { nodes: 7, visibleLinks: 0 } },
};
const title = 'Observations reported during the outbreak investigation';
const footnote = 'Source: synthetic example data. These observations demonstrate chart features and do not represent surveillance data.';
const bars = () => cy.get('.epiCurve-bar-series[data-field-index="0"]');
const reopenSettings = () => {
  cy.get('body').then($body => {
    const isOpen = $body.find('.p-dialog:visible .p-dialog-title').toArray()
      .some(element => element.textContent?.trim() == 'Epi Curve Settings');
    if (!isOpen) cy.get('#tool-btn-container-epi a[title="Settings"]').click({ force: true });
  });
  cy.contains('.p-dialog:visible .p-dialog-title', 'Epi Curve Settings').should('be.visible');
  selectEpiCurveSettingsTab('Graph');
};

describe('Epi Curve chart text and Median', () => {
  beforeEach(() => {
    launchProfileToEpiCurve(profile);
    openEpiCurveSettingsDialog();
    selectEpiCurveDropdown('Date Field', 'Date');
  });

  it('explains aggregation and plots per-bin medians or their running total', () => {
    selectEpiCurveDropdown('Graph Type', 'Multi: Overlay');
    selectEpiCurveDropdown('Value Field 1', 'Total');
    selectEpiCurveDropdown('Aggregation 1', 'Median');
    cy.get('#epi-aggregation-select-1').parents('.form-group.row').invoke('attr', 'title').should(text => {
      expect(text).to.contain('Median sorts the values');
      expect(text).to.contain('With Cumulative off, the aggregated value is plotted directly.');
      expect(text).to.contain('added to the running total, and that total is plotted.');
    });
    bars().should('have.length', 1).find('title').should('contain.text', 'Total (Median): 110');
    selectEpiCurveDropdown('Bin Size', 'Week');
    bars().should('have.length', 2);
    bars().first().find('title').should('contain.text', 'Total (Median): 105');
    bars().last().find('title').should('contain.text', 'Total (Median): 160');
    setEpiCurveSeriesCumulative(0, true);
    bars().last().find('title').should('contain.text', 'Total (Median): 265');
  });

  it('distinguishes Average and Median for the same field in legends and tooltips', () => {
    selectEpiCurveDropdown('Graph Type', 'Multi: Overlay');
    selectEpiCurveDropdown('Value Field 1', 'Total');
    selectEpiCurveDropdown('Aggregation 1', 'Average');
    selectEpiCurveDropdown('Series Type 1', 'Line');
    addEpiCurveSeries(2);
    selectEpiCurveDropdown('Date Field 2', 'Date');
    selectEpiCurveDropdown('Value Field 2', 'Total');
    selectEpiCurveDropdown('Aggregation 2', 'Median');
    selectEpiCurveDropdown('Series Type 2', 'Line');
    selectEpiCurveDropdown('Bin Size', 'Week');
    cy.get('#epi-series-label-1').should('have.attr', 'placeholder', 'Total (Ave.)');
    cy.get('#epi-series-label-2').should('have.attr', 'placeholder', 'Total (Median)');
    cy.get('#epiCurveSVG .epiCurve-legend-label').should($labels => {
      expect([...$labels].map(label => label.textContent)).to.deep.equal(['Total (Ave.)', 'Total (Median)']);
    });
    cy.get('.epiCurve-line-overlay[data-field-index="0"] title').should('contain.text', 'Total (Ave.)');
    cy.get('.epiCurve-line-overlay[data-field-index="1"] title').should('contain.text', 'Total (Median)');
    cy.get('#epi-series-label-1').type('Clinic average', { delay: 0 });
    selectEpiCurveDropdown('Aggregation 1', 'Last');
    cy.get('#epiCurveSVG .epiCurve-legend-label').first().should('have.text', 'Clinic average');
    cy.get('#epi-series-label-1').clear();
    cy.get('#epiCurveSVG .epiCurve-legend-label').first().should('have.text', 'Total (Last)');
  });

  it('keeps chart text optional and preserves wrapped text in sessions and image exports', () => {
    selectEpiCurveSettingsTab('Appearance');
    cy.get('#epi-chart-title').should('have.value', '').and('not.have.attr', 'placeholder');
    cy.get('#epi-footnote').should('have.value', '');
    cy.get('#epiCurveSVG .epiCurve-chart-title, #epiCurveSVG .epiCurve-footnote').should('not.exist');
    cy.get('#epi-chart-title').type(title, { delay: 0 });
    cy.get('#epi-footnote').type(footnote, { delay: 0 });
    setEpiCurveRange('Label Size', 28);
    cy.closeSettingsPane('Epi Curve Settings');
    cy.viewport(700, 540);
    cy.get('#epiCurveSVG').should($svg => {
      const svg = $svg[0];
      const bounds = svg.getBoundingClientRect();
      const heading = svg.querySelector('.epiCurve-chart-title')!;
      const note = svg.querySelector('.epiCurve-footnote')!;
      expect(Number(heading.getAttribute('x')), 'centered title').to.equal(Number(svg.getAttribute('width')) / 2);
      expect(heading.querySelectorAll('tspan').length, 'wrapped title').to.be.greaterThan(1);
      const legendBottom = Math.max(...[...svg.querySelectorAll('.epiCurve-legend-label')].map(element => element.getBoundingClientRect().bottom));
      expect(note.getBoundingClientRect().top, 'footnote below legend').to.be.greaterThan(legendBottom);
      [heading, note].forEach(element => {
        const rect = element.getBoundingClientRect();
        expect(rect.left).to.be.at.least(bounds.left - 1);
        expect(rect.right).to.be.at.most(bounds.right + 1);
        expect(rect.top).to.be.at.least(bounds.top - 1);
        expect(rect.bottom).to.be.at.most(bounds.bottom + 1);
      });
    });
    cy.viewport(1280, 720);
    reopenSettings();
    selectEpiCurveDropdown('Graph Type', 'Multi: Overlay');
    selectEpiCurveDropdown('Value Field 1', 'Total');
    selectEpiCurveDropdown('Aggregation 1', 'Median');
    cy.closeSettingsPane('Epi Curve Settings');
    const name = `cypress_epi_chart_text_${Date.now()}`;
    const sessionPath = `${Cypress.config('downloadsFolder')}/${name}.microbetrace`;
    saveSessionFromFileMenu(name);
    cy.readFile(sessionPath, 'utf8', { log: false }).should(text => {
      expect(text.includes('epiCurve-chartTitle')).to.equal(true);
      expect(text.includes('epiCurve-footnote')).to.equal(true);
    });
    visitAppAndAcceptEula();
    cy.get('#fileDropRef').selectFile(sessionPath, { force: true });
    waitForProcessingDialogToClear(30000);
    cy.window().its('commonService.session.network.isFullyLoaded').should('equal', true);
    cy.get('#epiCurveSVG:visible', { timeout: 20000 }).should('have.length', 1);
    cy.get('.epiCurve-chart-title').should('have.attr', 'aria-label', title);
    cy.get('.epiCurve-footnote').should('have.attr', 'aria-label', footnote);
    bars().should('have.attr', 'data-aggregation', 'median');
    cy.get('body').then($body => {
      const settingsOpen = $body.find('.p-dialog:visible .p-dialog-title').toArray()
        .some(element => element.textContent?.trim() == 'Epi Curve Settings');
      if (settingsOpen) cy.closeSettingsPane('Epi Curve Settings');
    });
    ['svg', 'png'].forEach(format => {
      cy.get('#tool-btn-container-epi a[title="Export Screen"]').click({ force: true });
      cy.contains('.p-dialog:visible .p-dialog-title', 'Export Epi Curve').parents('.p-dialog').within(() => {
        cy.get('input[placeholder="Filename"]').clear().type(name);
        cy.get('select.form-control').select(format);
        cy.contains('button', 'Export').click({ force: true });
      });
      if (format == 'svg') {
        cy.readFile(`cypress/downloads/${name}.svg`, 'utf8', { log: false }).should(text => {
          const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
          expect(doc.querySelector('.epiCurve-chart-title')!.getAttribute('aria-label')).to.equal(title);
          expect(doc.querySelector('.epiCurve-footnote')!.getAttribute('aria-label')).to.equal(footnote);
        });
      } else {
        cy.readFile(`cypress/downloads/${name}.png`, 'binary').its('length').should('be.greaterThan', 1000);
      }
    });
    reopenSettings();
    selectEpiCurveSettingsTab('Appearance');
    cy.get('#epi-chart-title').should('have.value', title).clear();
    cy.get('#epi-footnote').should('have.value', footnote).clear();
    cy.get('#epiCurveSVG .epiCurve-chart-title, #epiCurveSVG .epiCurve-footnote').should('not.exist');
  });
});

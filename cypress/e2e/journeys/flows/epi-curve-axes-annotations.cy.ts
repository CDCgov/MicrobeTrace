/// <reference types="cypress" />

import type { DatasetProfile } from '../datasets/types';
import {
  launchProfileToEpiCurve, openEpiCurveSettingsDialog,
  saveSessionFromFileMenu, visitAppAndAcceptEula, waitForProcessingDialogToClear,
} from '../../../support/journey-helpers';
import {
  addEpiCurveSeries, selectEpiCurveDropdown, selectEpiCurveSettingsTab,
  setEpiCurveAxisTitle, setEpiCurveRange,
} from '../../../support/epi-curve-helpers';

const profile: DatasetProfile = {
  id: 'epi-curve-mixed-values', title: 'Partially valid Epi Curve columns', tags: ['epi-curve'],
  files: [{ name: 'EpiCurve_MixedValues.csv', datatype: 'node', field1: 'ID' }],
  preLaunch: { metric: 'snps', threshold: 16, defaultView: '2D Network' },
  expectations: { afterLaunch: { nodes: 6, visibleLinks: 0 } },
};

const settings = () => cy.contains('.p-dialog:visible .p-dialog-title', 'Epi Curve Settings').parents('.p-dialog');
const axis = (series: number, value: 'Automatic' | 'Left' | 'Right') => {
  selectEpiCurveSettingsTab('Graph');
  settings().find(`#epi-series-axis-select-${series}`).scrollIntoView().click({ force: true });
  cy.contains('.p-select-overlay:visible [role="option"]', new RegExp(`^${value}$`)).click({ force: true });
  cy.get('body').find('.p-select-overlay:visible').should('have.length', 0);
  cy.window().its(`commonService.session.style.widgets.epiCurve-series-axes.${series - 1}`).should('equal', value);
};
const addAnnotation = (index: number, date: string, label: string) => {
  settings().contains('.nav-link', 'Annotations').click({ force: true });
  settings().find('#epi-add-annotation').click({ force: true });
  settings().find(`#epi-annotation-date-${index}`).type(date, { force: true });
  settings().find(`#epi-annotation-label-${index}`).type(label, { force: true, delay: 0 });
};
const mixedSeries = () => {
  selectEpiCurveDropdown('Graph Type', 'Multi: Overlay');
  selectEpiCurveDropdown('Value Field 1', 'Cases');
  addEpiCurveSeries(2);
  selectEpiCurveDropdown('Date Field 2', 'Date');
  selectEpiCurveDropdown('Value Field 2', 'Total');
  selectEpiCurveDropdown('Series Type 2', 'Line');
};

describe('Epi Curve axes, annotations, validation, and responsive layout', () => {
  beforeEach(() => {
    launchProfileToEpiCurve(profile);
    openEpiCurveSettingsDialog();
    selectEpiCurveDropdown('Date Field', 'Date');
  });

  it('retains mixed-validity columns and explains malformed and negative rows without changing Count', () => {
    cy.window().should((win: any) => {
      const summary = win.commonService.visuals.epiCurve.seriesDataInclusionSummaries[0];
      expect(summary.plottedRecords).to.equal(5);
      expect(summary.invalidDateRecords).to.equal(1);
    });
    selectEpiCurveDropdown('Graph Type', 'Multi: Overlay');
    selectEpiCurveDropdown('Value Field 1', 'Cases');
    cy.window().should((win: any) => expect(win.commonService.visuals.epiCurve.seriesDataInclusionSummaries[0]).to.deep.equal({
      totalRecords: 6, plottedRecords: 2, invalidDateRecords: 1, invalidValueRecords: 2, negativeValueRecords: 1,
    }));
    cy.get('[data-testid="epi-excluded-data-button"]').click({ force: true });
    cy.contains('.p-dialog:visible .p-dialog-title', 'Excluded Data Points').parents('.p-dialog').should(($dialog) => {
      const text = $dialog.text().replace(/\s+/g, ' ');
      expect(text).to.contain('2 of 6 records plotted.');
      expect(text).to.contain('negative. Epi Curve numeric series require zero or positive values.');
      expect(text).to.contain('missing or nonnumeric.');
    });
    cy.closeSettingsPane('Excluded Data Points');
    selectEpiCurveDropdown('Aggregation 1', 'Count');
    cy.window().should((win: any) => expect(win.commonService.visuals.epiCurve.seriesDataInclusionSummaries[0].plottedRecords).to.equal(5));
  });

  it('assigns bars and lines independently to either axis and rescales the selected axis', () => {
    mixedSeries();
    axis(1, 'Left');
    axis(2, 'Right');
    cy.get('.epiCurve-bar-series').first().should('have.attr', 'data-series-axis', 'left');
    cy.get('.epiCurve-line-overlay').should('have.attr', 'data-series-axis', 'right');
    cy.window().should((win: any) => {
      const epi = win.commonService.visuals.epiCurve;
      expect(epi.y.domain()[1]).to.be.lessThan(20);
      expect(epi.yRight.domain()[1]).to.be.greaterThan(700);
    });
    axis(1, 'Right');
    cy.get('#epiCurveSVG .axis--y').should('not.exist');
    cy.get('#epiCurveSVG .axis--y-right').should('exist');
    axis(1, 'Automatic');
    axis(2, 'Automatic');
    cy.get('.epiCurve-bar-series').first().should('have.attr', 'data-series-axis', 'right');
    cy.get('.epiCurve-line-overlay').should('have.attr', 'data-series-axis', 'left');
  });

  it('lays out nearby annotations and large labels on resized panes and includes annotations in exports', () => {
    mixedSeries();
    setEpiCurveRange('Label Size', 28);
    setEpiCurveRange('Legend Size', 28);
    setEpiCurveAxisTitle('X-axis Title', 'Calendar date during the outbreak investigation');
    setEpiCurveAxisTitle('Left Y-axis Title', 'Cumulative number of doses administered');
    setEpiCurveAxisTitle('Right Y-axis Title', 'Number of laboratory-confirmed cases');
    addAnnotation(0, '2025-01-02', 'Enhanced testing started');
    addAnnotation(1, '2025-01-03', 'Vaccination clinic opened');
    settings().find('#epi-annotation-color-0').invoke('val', '#1c7c54').trigger('change');
    cy.closeSettingsPane('Epi Curve Settings');
    cy.viewport(700, 540);
    cy.get('#epiCurveSVG').should(($svg) => {
      const svg = $svg[0];
      const bounds = svg.getBoundingClientRect();
      const title = svg.querySelector('.x.label')!.getBoundingClientRect();
      svg.querySelectorAll('.label, .epiCurve-legend-label, .epiCurve-annotation-label').forEach(element => {
        const rect = element.getBoundingClientRect();
        expect(rect.left, element.textContent || 'left').to.be.at.least(bounds.left - 1);
        expect(rect.right, element.textContent || 'right').to.be.at.most(bounds.right + 1);
        expect(rect.top).to.be.at.least(bounds.top - 1);
        expect(rect.bottom).to.be.at.most(bounds.bottom + 1);
      });
      const ticks = [...svg.querySelectorAll('.axis--x .tick text')].map(element => element.getBoundingClientRect());
      ticks.slice(1).forEach((rect, index) => expect(rect.left).to.be.greaterThan(ticks[index].right));
      svg.querySelectorAll('.epiCurve-legend-label').forEach(element => expect(element.getBoundingClientRect().top).to.be.greaterThan(title.bottom));
      const labels = [...svg.querySelectorAll('.epiCurve-annotation-label')].map(element => element.getBoundingClientRect());
      expect(labels).to.have.length(2);
      expect(labels[1].top).to.be.greaterThan(labels[0].bottom);
    });
    cy.viewport(1280, 720);
    cy.get('.epiCurve-annotation-guide').first().should('have.attr', 'stroke', '#1c7c54');
    const file = `cypress_epi_annotations_${Date.now()}`;
    cy.get('#tool-btn-container-epi a[title="Export Screen"]').click({ force: true });
    cy.contains('.p-dialog:visible .p-dialog-title', 'Export Epi Curve').parents('.p-dialog').within(() => {
      cy.get('input[placeholder="Filename"]').type(file);
      cy.get('select.form-control').select('svg');
      cy.contains('button', 'Export').click({ force: true });
    });
    cy.readFile(`cypress/downloads/${file}.svg`, 'utf8', { log: false }).should(text => {
      expect(text.includes('Enhanced testing started'), 'first annotation in SVG').to.equal(true);
      expect(text.includes('Vaccination clinic opened'), 'second annotation in SVG').to.equal(true);
      expect(text.includes('epiCurve-annotation-guide'), 'annotation guides in SVG').to.equal(true);
      expect(text.includes('#1c7c54'), 'annotation color in SVG').to.equal(true);
    });
    cy.get('#tool-btn-container-epi a[title="Export Screen"]').click({ force: true });
    cy.contains('.p-dialog:visible .p-dialog-title', 'Export Epi Curve').parents('.p-dialog').within(() => {
      cy.get('input[placeholder="Filename"]').clear().type(file);
      cy.get('select.form-control').select('png');
      cy.contains('button', 'Export').click({ force: true });
    });
    cy.readFile(`cypress/downloads/${file}.png`, 'binary').its('length').should('be.greaterThan', 1000);
  });

  it('restores manual axes, annotations, and text sizes after saving and reopening a session', () => {
    mixedSeries();
    axis(1, 'Left');
    axis(2, 'Right');
    setEpiCurveRange('Label Size', 22);
    setEpiCurveRange('Legend Size', 24);
    addAnnotation(0, '2025-01-02', 'Investigation started');
    cy.closeSettingsPane('Epi Curve Settings');
    const name = `cypress_epi_session_${Date.now()}`;
    const path = `${Cypress.config('downloadsFolder')}/${name}.microbetrace`;
    saveSessionFromFileMenu(name);
    cy.readFile(path, 'utf8').should('contain', 'epiCurve-series-axes');
    visitAppAndAcceptEula();
    cy.get('#fileDropRef').selectFile(path, { force: true });
    waitForProcessingDialogToClear(30000);
    cy.window().its('commonService.session.network.isFullyLoaded').should('equal', true);
    cy.get('#epiCurveSVG:visible', { timeout: 20000 }).should('have.length', 1);
    cy.get('.epiCurve-annotation-label').should('contain.text', 'Investigation started');
    cy.get('.epiCurve-bar-series').first().should('have.attr', 'data-series-axis', 'left');
    cy.get('.epiCurve-line-overlay').should('have.attr', 'data-series-axis', 'right');
    cy.get('#epiCurveSVG .axis--x').should('have.attr', 'font-size', '22');
    cy.get('.epiCurve-legend-label').first().should('have.css', 'font-size', '24px');
  });
});

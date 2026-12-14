/// <reference types="cypress" />

import * as XLSX from 'xlsx';
import {
  installSaveAsCaptureHook,
  launchAndWaitForProcessing,
  visitAppAndAcceptEula,
  writeCapturedDownloadToDisk,
} from '../../../support/journey-helpers';

const openClusterPriorities = (): void => {
  cy.get('[data-testid="app-view-menu-button"]', { timeout: 15000 }).click({ force: true });
  cy.get('[data-testid="app-view-menu-cluster-priorities"]', { timeout: 15000 }).click({ force: true });
  cy.get('[data-testid="cluster-priorities-view"]', { timeout: 15000 }).should('be.visible');
};

describe('Journey Flow - transparent cluster prioritization', () => {
  it('ranks clusters transparently, keeps workflow separate, and exports no member identifiers', () => {
    const exportPath = 'cypress/downloads/cluster_priorities.xlsx';

    visitAppAndAcceptEula();
    cy.loadFiles([
      {
        name: 'cluster_priority_links.csv',
        datatype: 'link',
        field1: 'source',
        field2: 'target',
        field3: 'distance',
      },
      {
        name: 'cluster_priority_nodes.csv',
        datatype: 'node',
        field1: 'id',
        field2: 'None',
      },
    ]);
    launchAndWaitForProcessing();
    openClusterPriorities();

    cy.get('[data-testid="cluster-priority-scope"]')
      .should('contain.text', 'Balanced local review v1')
      .and('contain.text', 'threshold');
    cy.get('[data-testid="cluster-priorities-view"]')
      .should('contain.text', 'This ranks clusters for review')
      .and('contain.text', 'does not identify who transmitted an infection');
    cy.get('[data-testid="cluster-priority-row"]').should('have.length', 2);

    cy.window().should((win: any) => {
      const snapshot = win.commonService.visuals.clusterPrioritization.snapshot;
      expect(snapshot.results, 'priority results').to.have.length(2);
      expect(snapshot.results[0].rank).to.equal(1);
      expect(snapshot.results[0].score).to.be.greaterThan(snapshot.results[1].score);
      expect(snapshot.results[0].measures, 'explainable measures').to.satisfy((measures: any[]) =>
        measures.every(measure => Boolean(measure.equation) || measure.availability === 'unavailable'));

      const second = snapshot.results[1];
      expect(second.measures.find((measure: any) => measure.key === 'geographicSpread').numerator)
        .to.equal(3);
      expect(second.measures.find((measure: any) => measure.key === 'bridging').denominator)
        .to.equal(2);
    });

    cy.get('[data-testid="cluster-priority-row"]').first().click({ force: true });
    cy.get('[data-testid="cluster-priority-details"]')
      .should('be.visible')
      .and('contain.text', 'How this score was calculated')
      .and('contain.text', 'Equation')
      .and('contain.text', 'No member receives a priority, source, superspreader, or bridging label.');

    cy.get('[data-testid="cluster-priority-configure"]').click({ force: true });
    cy.get('[data-testid="cluster-priority-config-dialog"]')
      .should('contain.text', 'Minimum coverage (%)')
      .and('contain.text', 'Approved grouping field')
      .find('input')
      .first()
      .clear()
      .type('Operational review');
    cy.get('[data-testid="cluster-priority-apply-config"]').click({ force: true });
    cy.get('[data-testid="cluster-priority-scope"]')
      .should('contain.text', 'Operational review v2')
      .and('not.contain.text', 'Example profile—review mappings');

    cy.get('[aria-label^="Review status for Cluster"]').first().select('Review planned', { force: true });
    cy.get('#cluster-priority-note').clear().type('Review with the regional team.');

    installSaveAsCaptureHook();
    cy.get('[data-testid="cluster-priority-export"]').click({ force: true });
    cy.get('[data-testid="cluster-priority-export-confirm"]').click({ force: true });
    writeCapturedDownloadToDisk('cluster_priorities.xlsx', exportPath);
    cy.readFile(exportPath, 'binary').should((binaryWorkbook) => {
      const workbook = XLSX.read(binaryWorkbook, { type: 'binary' });
      expect(workbook.SheetNames).to.deep.equal([
        'Cluster priorities',
        'Score explanations',
        'Methodology',
      ]);
      const rows = XLSX.utils.sheet_to_json<any[]>(workbook.Sheets['Cluster priorities'], { header: 1 });
      expect(rows[0]).to.include.members(['Review status', 'Analyst note', 'Evidence coverage']);
      expect(JSON.stringify(rows)).to.include('review_planned');
      expect(JSON.stringify(rows)).to.include('Review with the regional team.');

      const workbookValues = workbook.SheetNames.flatMap(sheetName =>
        XLSX.utils.sheet_to_json<any[]>(workbook.Sheets[sheetName], { header: 1 }).flat(),
      ).map(value => String(value));
      ['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4'].forEach(memberId => {
        expect(workbookValues, `member identifier ${memberId}`).not.to.include(memberId);
      });
      expect(workbookValues.join(' ')).to.include('Does not establish direct transmission');
    });
  });
});

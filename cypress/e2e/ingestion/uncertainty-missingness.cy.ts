/// <reference types="cypress" />

import { byTestId, testIds } from '../../support/selectors';
import {
  goToTableView,
  saveSessionFromFileMenu,
} from '../../support/journey-helpers';
import {
  assertTableRowValueByMatch,
  openTableExportDialog,
  setVisibleTableColumns,
} from '../../support/table-helpers';

describe('Uncertainty and missingness ingestion', () => {
  const fixtureName = 'uncertainty_missingness_nodes.csv';

  beforeEach(() => {
    cy.visit('/?skipEula=1&skipDemoSession=1');
    cy.get('#fileDropRef', { timeout: 15000 }).should('exist');
  });

  it('shows the evidence review on the Files load screen after a welcome-overlay drop', () => {
    cy.get('#overlay').selectFile(`cypress/fixtures/${fixtureName}`, {
      action: 'drag-drop',
      force: true,
    });

    cy.contains('#file-table .file-table-row', fixtureName, { timeout: 20000 })
      .should('be.visible');
    cy.get('[data-testid="evidence-review-summary"]', { timeout: 15000 })
      .should('be.visible')
      .and('contain.text', 'Data quality and uncertainty')
      .and('contain.text', '4 fields')
      .then(($card) => {
        const card = $card.get(0);
        const panel = card.closest('#file-panel');
        const cardRect = card.getBoundingClientRect();
        const panelRect = panel?.getBoundingClientRect();

        expect(panelRect, 'Files panel bounds').to.exist;
        expect(cardRect.top, 'card starts inside the visible Files panel').to.be.at.least(panelRect!.top);
        expect(cardRect.bottom, 'card ends inside the visible Files panel').to.be.at.most(panelRect!.bottom);
      });
    cy.get('#launch').should('not.be.disabled');
  });

  it('keeps missing states distinct and exposes canonical states in Files and Table', () => {
    const exportFileBase = `cypress_uncertainty_table_${Date.now()}`;
    const exportPath = `${Cypress.config('downloadsFolder')}/${exportFileBase}.csv`;

    cy.loadFiles([{
      name: fixtureName,
      datatype: 'node',
      field1: '_id',
      field2: 'sequence',
    }]);

    cy.get('#launch').click({ force: true });
    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');

    cy.window().then((win: any) => {
      const layer = win.commonService.session.data.uncertainty;
      const nodeSummary = layer.node.summary;

      expect(layer.version).to.equal(1);
      expect(nodeSummary.recordCount).to.equal(4);
      expect(nodeSummary.mappedFieldCount).to.equal(4);
      expect(nodeSummary.stateCounts.confirmed_negative).to.equal(1);
      expect(nodeSummary.stateCounts.not_collected).to.equal(1);
      expect(nodeSummary.stateCounts.unknown).to.equal(4);
      expect(nodeSummary.stateCounts.withheld).to.equal(1);

      const sourceNode = win.commonService.session.data.nodes.find((node: any) => node._id === 'case-1');
      expect(sourceNode.contact_result, 'source value remains unchanged').to.equal('No contact identified');
      expect(layer.node.records[String(sourceNode.index)].fields.contact_result.valueState)
        .to.equal('confirmed_negative');
    });

    cy.get(byTestId(testIds.appFileMenuButton)).click({ force: true });
    cy.contains('[role="menuitem"]', 'Add Data').click({ force: true });
    cy.get('.lm_tab.lm_active', { timeout: 20000 }).should('contain.text', 'Files');

    cy.get('[data-testid="evidence-review-summary"]', { timeout: 15000 })
      .should('be.visible')
      .and('contain.text', 'Data quality and uncertainty')
      .and('contain.text', '4 fields');

    cy.get('[data-testid="evidence-review-open"]').click({ force: true });
    cy.contains('.p-dialog-title', 'Data quality and uncertainty', { timeout: 15000 })
      .should('be.visible')
      .parents('.p-dialog')
      .as('evidenceReview');
    cy.get('@evidenceReview')
      .should('be.visible')
      .and('contain.text', 'Confirmed negative')
      .and('contain.text', 'Not collected')
      .and('contain.text', 'Unknown');

    cy.get('@evidenceReview').find('button.p-dialog-close-button').click({ force: true });

    goToTableView();
    cy.window().then((win: any) => {
      const node = win.commonService.session.data.nodes.find((candidate: any) => candidate._id === 'case-1');
      const table = win.commonService.visuals.tableComp.SelectedTableData;
      const evidenceColumn = table.availableColumns.find((column: any) => column.value.evidenceBaseField === 'contact_result');
      const row = table.data.find((candidate: any) => candidate._id === 'case-1');

      expect(win.commonService.getEvidenceValueStateLabel('node', node, 'contact_result'), 'shared evidence label')
        .to.equal('Confirmed negative');
      expect(evidenceColumn?.value?.field, 'Table evidence column').to.equal('__mt_evidence_state__contact_result');
      expect(row?.[evidenceColumn.value.field], 'Table evidence row value').to.equal('Confirmed negative');
    });
    setVisibleTableColumns(['Id', 'contact_result value state']);
    assertTableRowValueByMatch('Id', 'case-1', 'contact_result value state', 'Confirmed negative');
    assertTableRowValueByMatch('Id', 'case-2', 'contact_result value state', 'Not collected');
    assertTableRowValueByMatch('Id', 'case-3', 'contact_result value state', 'Unknown');
    assertTableRowValueByMatch('Id', 'case-4', 'contact_result value state', 'Observed');

    openTableExportDialog();
    cy.get('@tableExport').find('input[type="text"]').clear().type(exportFileBase);
    cy.get('@tableExport').contains('button', 'Export').click({ force: true });
    cy.readFile(exportPath, 'utf8', { timeout: 20000 }).should((csvText: string) => {
      expect(csvText).to.include('contact_result value state');
      expect(csvText).to.include('Confirmed negative');
      expect(csvText).to.include('Not collected');
      expect(csvText).to.include('Unknown');
    });
  });

  it('restores the normalized evidence layer from a saved session', () => {
    const sessionFileBase = `cypress_uncertainty_session_${Date.now()}`;
    const sessionPath = `${Cypress.config('downloadsFolder')}/${sessionFileBase}.microbetrace`;

    cy.loadFiles([{
      name: fixtureName,
      datatype: 'node',
      field1: '_id',
      field2: 'sequence',
    }]);
    cy.get('#launch').click({ force: true });
    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');

    saveSessionFromFileMenu(sessionFileBase);
    cy.readFile(sessionPath, 'utf8', { timeout: 30000 }).should((savedSession: string) => {
      const payload = JSON.parse(savedSession);
      const layer = payload.session.data.uncertainty;

      expect(layer.version).to.equal(1);
      expect(layer.node.summary.stateCounts.confirmed_negative).to.equal(1);
      expect(layer.node.summary.stateCounts.not_collected).to.equal(1);
    });

    cy.visit('/?skipEula=1&skipDemoSession=1');
    cy.get('#fileDropRef', { timeout: 15000 }).selectFile(sessionPath, { force: true });
    cy.window({ timeout: 30000 })
      .its('commonService.session.data.nodes')
      .should('have.length', 4);

    cy.window({ timeout: 30000 }).should((win: any) => {
      const layer = win.commonService.session.data.uncertainty;
      const node = win.commonService.session.data.nodes.find((candidate: any) => candidate._id === 'case-1');

      expect(layer.version).to.equal(1);
      expect(layer.node.summary.stateCounts.confirmed_negative).to.equal(1);
      expect(win.commonService.getEvidenceValueStateLabel('node', node, 'contact_result'))
        .to.equal('Confirmed negative');
    });
  });
});


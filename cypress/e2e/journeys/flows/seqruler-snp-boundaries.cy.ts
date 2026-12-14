/// <reference types="cypress" />

import {
  ensureTwoDNetworkView,
  launchAndWaitForProcessing,
  visitAppAndAcceptEula,
} from '../../../support/journey-helpers';
import { byTestId, testIds } from '../../../support/selectors';

describe('Journey Flow - SNP aligned-column boundaries', () => {
  it('includes the terminal base and ignores gaps at the same aligned column', () => {
    visitAppAndAcceptEula();
    cy.loadFiles([
      {
        name: 'seqruler-snp-terminal-gap.fasta',
        datatype: 'fasta',
      },
    ]);

    cy.get(byTestId(testIds.filesSettingsButton), { timeout: 15000 }).click({ force: true });
    cy.contains('.p-dialog-title', 'File Settings', { timeout: 15000 })
      .should('be.visible')
      .parents('.p-dialog')
      .as('fileSettingsDialog');

    cy.get('@fileSettingsDialog').find('#default-distance-metric').select('snps', { force: true });
    cy.get('@fileSettingsDialog').find('#default-distance-threshold')
      .clear()
      .type('0')
      .blur()
      .should('have.value', '0');
    cy.get('@fileSettingsDialog').find('#default-view').select('2D Network', { force: true });
    cy.closeSettingsPane('File Settings');

    launchAndWaitForProcessing(60000);
    ensureTwoDNetworkView();

    cy.window().then((win: any) => {
      const links = win.commonService.session.data.links;
      const distances = Object.fromEntries(links.map((link: any) => {
        const source = typeof link.source === 'object' ? link.source._id : link.source;
        const target = typeof link.target === 'object' ? link.target._id : link.target;
        return [[source, target].sort().join('|'), Number(link.distance)];
      }));

      expect(distances).to.deep.equal({
        'LAST_A|LAST_GAP': 0,
        'LAST_A|LAST_T': 1,
        'LAST_GAP|LAST_T': 0,
      });
    });
    cy.get('#numberOfVisibleLinks').should('have.text', '2');
  });
});

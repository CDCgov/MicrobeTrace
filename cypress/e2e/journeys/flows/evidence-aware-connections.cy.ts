/// <reference types="cypress" />

import { getProfile } from '../datasets/profile';
import {
  assertAfterLaunchCounts,
  expandAccordionTabByHeader,
  launchProfileToTwoD,
  openTwoDSettingsDialog,
} from '../../../support/journey-helpers';

describe('Journey Flow - Evidence-aware connections', () => {
  const profile = getProfile('filtering-mixed-origin-nearest-neighbor');

  it('explains a mixed-evidence link and updates when the genetic threshold conflicts', () => {
    launchProfileToTwoD(profile);
    assertAfterLaunchCounts(profile);

    cy.window().then((win: any) => {
      const service = win.commonService;
      const config = service.connectionEvidenceService.ensureSessionConfig(service.session);
      config.contactField = 'Contact';
      config.geographyField = 'None';
      config.temporalField = 'None';
      service.refreshConnectionEvidence();

      const threshold = Number(service.session.style.widgets['link-threshold']);
      const link = service.session.data.links.find((candidate: any) => (
        candidate.hasDistance === true
        && Number(candidate.distance) <= threshold
        && String(candidate.Contact || '').trim().length > 0
      ));

      expect(link, 'mixed genetic and contact link').to.exist;
      expect(service.session.data.linkFields).to.include.members([
        'evidence_classification',
        'evidence_confidence',
      ]);
      service.visuals.twoD.openConnectionEvidence(link);
      cy.wrap({ id: link.id, distance: Number(link.distance) }, { log: false }).as('evidenceLink');
    });

    cy.get('[data-testid="connection-evidence-panel"]', { timeout: 10000 })
      .should('be.visible')
      .and('have.attr', 'data-classification', 'supported')
      .within(() => {
        cy.contains('Supported').should('be.visible');
        cy.contains('Medium confidence').should('be.visible');
        cy.get('[data-testid="connection-evidence-genetic"]').should('contain.text', 'Supports');
        cy.get('[data-testid="connection-evidence-contact"]').should('contain.text', 'Supports');
        cy.contains('does not establish direct transmission or causality')
          .scrollIntoView()
          .should('be.visible');
      });

    cy.get('[data-testid="connection-evidence-close"]').click();
    cy.get('[data-testid="connection-evidence-panel"]').should('not.exist');

    cy.get('@evidenceLink').then((value) => {
      const evidenceLink = value as unknown as { id: string; distance: number };
      cy.window().then((win: any) => {
        const service = win.commonService;
        service.session.style.widgets['link-threshold'] = Math.max(0, evidenceLink.distance / 2);
        service.refreshConnectionEvidence();
        const link = service.session.data.links.find((candidate: any) => candidate.id === evidenceLink.id);
        service.visuals.twoD.openConnectionEvidence(link);
      });
    });

    cy.get('[data-testid="connection-evidence-panel"]')
      .should('have.attr', 'data-classification', 'conflicting')
      .within(() => {
        cy.contains('Conflicting').should('be.visible');
        cy.get('[data-testid="connection-evidence-genetic"]').should('contain.text', 'exceeds the threshold');
      });

    cy.get('[data-testid="connection-evidence-close"]').click();
    openTwoDSettingsDialog();
    cy.get('@twoDSettings').contains('.nav-link', 'Links').click({ force: true });
    cy.get('@twoDSettings').find('.tab-pane:visible').as('linksTab');
    expandAccordionTabByHeader('@linksTab', 'Evidence');
    cy.get('[data-testid="connection-evidence-settings"]').should('be.visible').within(() => {
      cy.get('[data-testid="connection-evidence-contact-field"]').should('exist');
      cy.get('[data-testid="connection-evidence-geography-field"]').should('exist');
      cy.get('[data-testid="connection-evidence-temporal-field"]').should('exist');
      cy.contains('not the probability of transmission').then(($note) => {
        $note.get(0).scrollIntoView({ block: 'center' });
      });
      cy.contains('not the probability of transmission').should('be.visible');
    });
  });
});

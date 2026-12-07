import { getProfile } from '../datasets/profile';
import {
  goToEpiCurveView,
  goToTableView,
  installSaveAsCaptureHook,
  launchProfileToTwoD,
  saveSessionFromFileMenu,
  visitAppAndAcceptEula,
  waitForProcessingDialogToClear,
  writeCapturedDownloadToDisk,
} from '../../../support/journey-helpers';

const profile = getProfile('style-apply-cypress-test-style');

describe('Journey Flow - Single-view session round-trip', () => {
  const cases = [
    { view: 'Epi Curve', open: goToEpiCurveView, selector: '#epiCurveSVG' },
    { view: 'Table', open: goToTableView, selector: '.table-wrapper' },
  ];

  for (const { view, open, selector } of cases) {
    it(`restores ${view} from a new save and from saved tabs in an older session`, () => {
      launchProfileToTwoD(profile);
      open();
      cy.get('body').then(($body) => {
        const closeKeyTables = $body.find('.lm_tab[title="Docked Key Tables"] .lm_close_tab');
        if (closeKeyTables.length) {
          cy.wrap(closeKeyTables).click({ force: true });
        }
      });
      cy.get('.lm_tab[title="2D Network"] .lm_close_tab').click({ force: true });
      cy.get('.lm_tab[title="2D Network"]').should('not.exist');
      cy.get(`.lm_tab[title="${view}"]`).click({ force: true });

      const name = `cypress_single_view_${Date.now()}`;
      const directory = Cypress.config('downloadsFolder');
      const path = `${directory}/${name}.microbetrace`;
      const legacyPath = `${directory}/${name}_legacy.microbetrace`;
      installSaveAsCaptureHook();
      saveSessionFromFileMenu(name);
      writeCapturedDownloadToDisk(`${name}.microbetrace`, path);

      cy.readFile(path, 'utf8').then((contents) => {
        const saved = JSON.parse(contents);
        expect(saved.dashboardLayout?.root, 'full layout for a single view').to.exist;
        expect(saved.tabs.find((tab: { isActive: boolean }) => tab.isActive)?.label).to.equal(view);
        expect(saved.session.style.widgets['default-view'], 'original launch view').to.equal('2D Network');

        // Older files saved the active tab alongside a layout that only named the launch view.
        delete saved.dashboardLayout;
        delete saved.dashboardState;
        saved.session.layout = { type: 'stack', content: [{ type: '2D Network' }] };
        cy.writeFile(legacyPath, JSON.stringify(saved));
      });

      for (const sessionPath of [path, legacyPath]) {
        visitAppAndAcceptEula();
        cy.get('#fileDropRef').selectFile(sessionPath, { force: true });
        waitForProcessingDialogToClear(60000);
        cy.window({ timeout: 30000 }).its('commonService.activeTab').should('equal', view);
        cy.get(`.lm_tab[title="${view}"]`).should('have.class', 'lm_active');
        cy.get(selector).should('be.visible');
        cy.get('.lm_tab[title="2D Network"]').should('not.exist');
      }
    });
  }
});

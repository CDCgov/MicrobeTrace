/// <reference types="cypress" />

import {
  installSaveAsCaptureHook,
  saveSessionFromFileMenu,
  writeCapturedDownloadToDisk,
} from '../../support/journey-helpers';
import { assertTwoDNetworkSummary } from '../../support/twod-renderer-harness';

type RendererViewState = {
  centerX: number;
  centerY: number;
  graphUnitsPerPixel: number;
  edgeDetailMode: 'overview' | 'detail' | 'all';
};

const loadSampleDataset = (): void => {
  cy.contains('button', 'Continue with Sample Dataset', { timeout: 15000 })
    .should('be.visible')
    .click({ force: true });
  cy.get('#overlay', { timeout: 15000 }).should('not.be.visible');
  assertTwoDNetworkSummary(33, 74);
};

const expectCloseTo = (actual: number, expected: number, label: string): void => {
  const tolerance = Math.max(0.01, Math.abs(expected) * 0.01);
  expect(actual, label).to.be.closeTo(expected, tolerance);
};

describe('Sigma session round-trip', () => {
  it('restores renderer state, styles, selection, and graph counts from a saved session', () => {
    const sessionFileBase = `cypress_sigma_session_${Date.now()}`;
    const sessionFileName = `${sessionFileBase}.microbetrace`;
    const sessionFilePath = `${Cypress.config('downloadsFolder')}/${sessionFileName}`;
    let expectedState: RendererViewState;
    let selectedNodeId = '';

    cy.visit('/?skipEula=1');
    loadSampleDataset();
    installSaveAsCaptureHook();

    cy.window().then(win => {
      const appWindow = win as any;
      const twoD = appWindow.commonService.visuals.twoD;
      const currentState = twoD.getRendererViewState() as RendererViewState;

      expectedState = {
        centerX: currentState.centerX + 4.5,
        centerY: currentState.centerY - 3.25,
        graphUnitsPerPixel: currentState.graphUnitsPerPixel * 1.15,
        edgeDetailMode: 'all',
      };
      twoD.onNodeBorderWidthChange(4);
      twoD.onNodeLabelOrientationChange('Top');
      twoD.onLinkOpacityChange(0.45);
      twoD.setRendererViewState(expectedState);

      selectedNodeId = [...twoD.sigmaRenderer.getNodeIds()].sort()[0];
      twoD.sigmaRenderer.selectNodes([selectedNodeId]);

      expect(appWindow.commonService.session.meta.rendererViewState)
        .to.deep.equal(expectedState);
      expect(twoD.widgets['network-edge-detail-mode']).to.equal('all');
      expect(twoD.widgets['node-border-width']).to.equal(4);
      expect(twoD.widgets['node-label-orientation']).to.equal('Top');
      expect(twoD.widgets['link-opacity']).to.equal(0.45);
      expect(twoD.widgets['link-opacity-override-enabled']).to.equal(true);
      expect(twoD.sigmaRenderer.getSelectedNodeIds()).to.deep.equal([selectedNodeId]);
      expect(appWindow.commonService.session.data.nodes
        .find((node: any) => String(node._id ?? node.id) === selectedNodeId)?.selected)
        .to.equal(true);
    });

    saveSessionFromFileMenu(sessionFileBase);
    writeCapturedDownloadToDisk(sessionFileName, sessionFilePath);

    cy.readFile(sessionFilePath, 'utf8', { timeout: 30000 }).then(savedSessionText => {
      const saved = JSON.parse(String(savedSessionText));
      const rendererState = saved.session.meta.rendererViewState as RendererViewState;
      const selectedNode = saved.session.data.nodes
        .find((node: any) => String(node._id ?? node.id) === selectedNodeId);

      expect(rendererState.edgeDetailMode).to.equal('all');
      expectCloseTo(rendererState.centerX, expectedState.centerX, 'saved camera center x');
      expectCloseTo(rendererState.centerY, expectedState.centerY, 'saved camera center y');
      expectCloseTo(
        rendererState.graphUnitsPerPixel,
        expectedState.graphUnitsPerPixel,
        'saved camera scale',
      );
      expect(saved.session.style.widgets['node-border-width']).to.equal(4);
      expect(saved.session.style.widgets['node-label-orientation']).to.equal('Top');
      expect(saved.session.style.widgets['link-opacity']).to.equal(0.45);
      expect(saved.session.style.widgets['link-opacity-override-enabled']).to.equal(true);
      expect(selectedNode?.selected, 'saved selected node').to.equal(true);

      // Pre-migration sessions stored the slider value but not the explicit
      // override marker. Re-load that shape to verify backward compatibility.
      delete saved.session.style.widgets['link-opacity-override-enabled'];
      cy.writeFile(sessionFilePath, JSON.stringify(saved));
    });

    cy.visit('/?skipEula=1&skipDemoSession=1');
    cy.get('#fileDropRef', { timeout: 15000 }).selectFile(sessionFilePath, { force: true });
    cy.window({ timeout: 60000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('equal', true);
    assertTwoDNetworkSummary(33, 74);
    cy.get('#cy').should('not.exist');

    cy.window().then(win => {
      const appWindow = win as any;
      const twoD = appWindow.commonService.visuals.twoD;
      const restoredState = twoD.getRendererViewState() as RendererViewState;
      const savedState = appWindow.commonService.session.meta.rendererViewState as RendererViewState;
      const graph = twoD.sigmaRenderer.getGraph();
      const firstNodeId = graph.nodes()[0];

      expectCloseTo(savedState.centerX, expectedState.centerX, 'loaded saved camera center x');
      expectCloseTo(savedState.centerY, expectedState.centerY, 'loaded saved camera center y');
      expectCloseTo(
        savedState.graphUnitsPerPixel,
        expectedState.graphUnitsPerPixel,
        'loaded saved camera scale',
      );

      expect(twoD.requestedRendererMode).to.equal('sigma');
      expect(twoD.sigmaSummary.edgeDetailMode).to.equal('all');
      expect(twoD.widgets['network-edge-detail-mode']).to.equal('all');
      expect(twoD.widgets['node-border-width']).to.equal(4);
      expect(twoD.widgets['node-label-orientation']).to.equal('Top');
      expect(twoD.widgets['link-opacity']).to.equal(0.45);
      expect(twoD.widgets['link-opacity-override-enabled']).to.equal(true);
      expect(twoD.SelectedLinkTransparencyVariable).to.equal(0.45);
      expect(graph.getNodeAttribute(firstNodeId, 'borderWidth')).to.equal(4);
      expect(graph.getNodeAttribute(firstNodeId, 'labelPosition')).to.equal('above');
      expect(graph.edges().every((edgeId: string) => (
        Math.abs(Number(graph.getEdgeAttribute(edgeId, 'opacity')) - 0.45) < 0.001
      ))).to.equal(true);
      expect(twoD.sigmaRenderer.getSelectedNodeIds()).to.deep.equal([selectedNodeId]);
      expect(appWindow.commonService.session.data.nodes
        .find((node: any) => String(node._id ?? node.id) === selectedNodeId)?.selected)
        .to.equal(true);
      expectCloseTo(restoredState.centerX, expectedState.centerX, 'restored camera center x');
      expectCloseTo(restoredState.centerY, expectedState.centerY, 'restored camera center y');
      expectCloseTo(
        restoredState.graphUnitsPerPixel,
        expectedState.graphUnitsPerPixel,
        'restored camera scale',
      );

      const rendererResources = win.performance.getEntriesByType('resource')
        .map(entry => entry.name)
        .filter(name => /cytoscape(?:\.esm|-svg)/i.test(name));
      expect(rendererResources, 'Cytoscape resources after Sigma session restore').to.deep.equal([]);
    });
  });

  it('restores the final fitted camera after recalculating the layout', () => {
    const sessionFileBase = `cypress_sigma_fitted_camera_${Date.now()}`;
    const sessionFileName = `${sessionFileBase}.microbetrace`;
    const sessionFilePath = `${Cypress.config('downloadsFolder')}/${sessionFileName}`;
    let expectedState: RendererViewState;

    cy.visit('/?skipEula=1');
    loadSampleDataset();
    installSaveAsCaptureHook();

    cy.window().then(win => {
      const twoD = (win as any).commonService.visuals.twoD;
      const state = twoD.getRendererViewState() as RendererViewState;
      twoD.setRendererViewState({
        ...state,
        centerX: state.centerX + state.graphUnitsPerPixel * 2000,
        centerY: state.centerY - state.graphUnitsPerPixel * 1000,
        graphUnitsPerPixel: state.graphUnitsPerPixel * 0.4,
      });
    });

    cy.get('[data-testid="twod-recalculate-layout-button"]').click();
    cy.window({ timeout: 30000 }).should(win => {
      const twoD = (win as any).commonService.visuals.twoD;
      expect(twoD.isRendererReady(), 'layout and fitted camera finished').to.equal(true);
      const liveState = twoD.getRendererViewState() as RendererViewState;
      const savedState = (win as any).commonService.session.meta.rendererViewState as RendererViewState;
      expectCloseTo(savedState.centerX, liveState.centerX, 'saved fitted camera center x');
      expectCloseTo(savedState.centerY, liveState.centerY, 'saved fitted camera center y');
      expectCloseTo(
        savedState.graphUnitsPerPixel,
        liveState.graphUnitsPerPixel,
        'saved fitted camera scale',
      );
    });
    cy.window().then(win => {
      expectedState = (win as any).commonService.visuals.twoD.getRendererViewState() as RendererViewState;
    });

    saveSessionFromFileMenu(sessionFileBase);
    writeCapturedDownloadToDisk(sessionFileName, sessionFilePath);

    cy.readFile(sessionFilePath, 'utf8', { timeout: 30000 }).then(savedSessionText => {
      const saved = JSON.parse(String(savedSessionText));
      const rendererState = saved.session.meta.rendererViewState as RendererViewState;
      expectCloseTo(rendererState.centerX, expectedState.centerX, 'serialized fitted center x');
      expectCloseTo(rendererState.centerY, expectedState.centerY, 'serialized fitted center y');
      expectCloseTo(
        rendererState.graphUnitsPerPixel,
        expectedState.graphUnitsPerPixel,
        'serialized fitted scale',
      );
    });

    cy.visit('/?skipEula=1&skipDemoSession=1');
    cy.get('#fileDropRef', { timeout: 15000 }).selectFile(sessionFilePath, { force: true });
    cy.window({ timeout: 60000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('equal', true);
    assertTwoDNetworkSummary(33, 74);

    cy.window({ timeout: 30000 }).should(win => {
      const twoD = (win as any).commonService.visuals.twoD;
      expect(twoD.isRendererReady(), 'restored renderer ready').to.equal(true);
      const restoredState = twoD.getRendererViewState() as RendererViewState;
      expectCloseTo(restoredState.centerX, expectedState.centerX, 'restored fitted center x');
      expectCloseTo(restoredState.centerY, expectedState.centerY, 'restored fitted center y');
      expectCloseTo(
        restoredState.graphUnitsPerPixel,
        expectedState.graphUnitsPerPixel,
        'restored fitted scale',
      );
    });
  });
});

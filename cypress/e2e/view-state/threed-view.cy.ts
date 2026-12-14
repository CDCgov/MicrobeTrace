/// <reference types="cypress" />

import { ensureTwoDNetworkView, installSaveAsCaptureHook, launchAndWaitForProcessing, saveSessionFromFileMenu, visitAppAndAcceptEula, writeCapturedDownloadToDisk } from '../../support/journey-helpers';
import { applyDeterministicDashboardSplitLayout, openDashboardExportDialog, setDashboardExportFilename } from '../../support/dashboard-helpers';
import { applyThreeDInvestigationStyling } from '../../support/threed-helpers';

const openThreeD = (): void => {
  cy.get('[data-testid="app-view-menu-button"]').click();
  cy.get('[data-testid="app-view-menu-3d-network"]').click();
  cy.get('[data-testid="threed-webgl-canvas"]', { timeout: 30000 }).should('be.visible');
  cy.get('[data-testid="threed-canvas"]').should('have.attr', 'data-rendered', 'true');
};

const assertVisibleGraphMatchesSession = (): void => {
  cy.window().should((win: any) => {
    const service = win.commonService;
    const view = service.visuals.threeD;
    const ids = new Set(service.getVisibleNodes().map((node: any) => String(node._id ?? node.id)));
    const links = service.getVisibleLinksForCurrentTimeline().filter((link: any) => ids.has(String(link.source)) && ids.has(String(link.target)));
    expect(view.nodeCount, '3D nodes').to.equal(ids.size);
    expect(view.linkCount, '3D links').to.equal(links.length);
    expect(view.error, 'renderer error').to.equal('');
  });
};

describe('3D Network - shared network and view state', () => {
  beforeEach(() => {
    visitAppAndAcceptEula({ skipDemoSession: false, dismissWelcomeOverlay: true, extraQuery: { renderer: 'sigma' } });
    openThreeD();
  });

  it('renders the visible network and keeps 2D coordinates and canonical endpoints independent', () => {
    assertVisibleGraphMatchesSession();
    cy.window().then((win: any) => {
      const data = win.commonService.session.data;
      const coordinates = data.nodes.map((node: any) => [node._id, node.x, node.y]);
      const endpoints = data.links.map((link: any) => [link.source, link.target]);
      win.commonService.visuals.threeD.openRefreshScreen();
      cy.get('[data-testid="threed-freeze-button"]').should('not.exist');
      cy.get('[data-testid="threed-recalculate-button"]').should('not.exist');
      cy.window().should((current: any) => {
        expect(current.commonService.session.data.nodes.map((node: any) => [node._id, node.x, node.y])).to.deep.equal(coordinates);
        expect(current.commonService.session.data.links.map((link: any) => [link.source, link.target])).to.deep.equal(endpoints);
      });
    });
  });

  it('synchronizes selection in both directions while the 2D pane is hidden', () => {
    let unselectedFill: string;
    cy.window().then((win: any) => {
      const service = win.commonService;
      const view = service.visuals.threeD;
      const { source, target } = view.renderer.graphData.links.find((link: any) => link.source.id !== link.target.id);
      const ids = [source.id, target.id];
      unselectedFill = view.renderer.nodes.get(target.id).color;
      view.settings.highlightNeighbors = true;
      view.changeSettings();
      view.selectNode(source.id, { shiftKey: false, ctrlKey: false, metaKey: false });
      view.selectNode(target.id, { shiftKey: true, ctrlKey: false, metaKey: false });
      expect(service.session.data.nodes.filter((node: any) => node.selected).map((node: any) => String(node._id))).to.have.members(ids);
      service.visuals.twoD.sigmaRenderer?.selectNodes([ids[1]]);
      if (!service.visuals.twoD.sigmaRenderer) {
        service.session.data.nodes.forEach((node: any) => node.selected = node._id === ids[1]);
        win.$(win.document).trigger('node-selected');
      }
      cy.wrap(ids[1]).as('selectedId');
    });
    cy.get('@selectedId').then(id => {
      cy.window().should((win: any) => {
        const view = win.commonService.visuals.threeD;
        const node = view.renderer.nodes.get(String(id));
        expect(node.selected).to.equal(true);
        expect(node.color).to.equal(unselectedFill);
        const incidentLinks = view.renderer.graphData.links.filter((link: any) =>
          link.source.id === id || link.target.id === id);
        expect(incidentLinks).not.to.be.empty;
        expect(incidentLinks.every((link: any) => link.highlight?.width > link.width)).to.equal(true);
      });
    });
    cy.get('[data-testid="threed-canvas"]').focus().type('{esc}');
    cy.window().should((win: any) => {
      expect(win.commonService.session.data.nodes.every((node: any) => !node.selected)).to.equal(true);
      expect(win.commonService.visuals.threeD.renderer.graphData.links.every((link: any) => !link.highlight)).to.equal(true);
    });
  });

  it('keeps camera shortcuts and conditional node and shape controls in sync with the view', () => {
    cy.get('[aria-label="3D Network controls"]').find('button').then($buttons => {
      expect([...$buttons].map(button => button.dataset.testid)).to.deep.equal([
        'threed-settings-button', 'threed-export-button', 'threed-drag-mode-toggle',
        'threed-fit-button', 'threed-reset-camera-button', 'threed-play-button',
      ]);
    });
    cy.get('#threed-help').should('contain.text', 'Hold the right mouse button')
      .and('contain.text', 'Scroll or press +/− to zoom');
    cy.get('[data-testid="threed-drag-mode-toggle"]').click();
    cy.get('#threed-help').should('have.text', 'Drag to pan · Scroll or press +/− to zoom');

    const zoomKey = (key: string) => cy.get('[data-testid="threed-canvas"]').trigger('keydown', { eventConstructor: 'KeyboardEvent', key });
    const cameraDistance = (win: any): number => {
      const { position, target } = win.commonService.visuals.threeD.renderer.getState().camera;
      return Math.hypot(position.x - target.x, position.y - target.y, position.z - target.z);
    };
    let initialDistance: number;
    cy.window().then(win => { initialDistance = cameraDistance(win); });
    zoomKey('=');
    cy.window().should(win => expect(cameraDistance(win)).to.be.closeTo(initialDistance * 0.8, 0.001));
    zoomKey('_');
    cy.window().should(win => expect(cameraDistance(win)).to.be.closeTo(initialDistance, 0.001));

    cy.get('[data-testid="threed-settings-button"]').click();
    cy.contains('.p-dialog-title:visible', /^3D Network Settings$/).closest('.p-dialog').within(() => {
      cy.contains('[role="tab"]', /^Nodes$/).click();
      cy.contains('button, [role="button"]', 'Labels and Tooltips').click();
    });
    const chooseOption = (selector: string, option: RegExp) => {
      cy.get(selector).click();
      cy.contains('[role="option"]', option).click();
    };
    chooseOption('#threed-node-label', /^None$/);
    cy.get('#threed-node-label-orientation, #threed-node-label-size').should('not.exist');
    chooseOption('#threed-node-label', /^ID$/);
    cy.get('#threed-node-label-orientation').should('be.visible');
    cy.get('#threed-node-label-size').should('be.visible');
    cy.contains('.p-dialog-title:visible', /^3D Network Settings$/).closest('.p-dialog').within(() => {
      cy.contains('button, [role="button"]', 'Show Shapes').should('not.exist');
      cy.contains('button, [role="button"]', 'Shapes and Sizes').click();
    });
    chooseOption('#threed-shape-by', /^None$/);
    cy.get('#threed-default-shape-label').should('be.visible');
    chooseOption('#threed-shape-by', /^State$/);
    cy.get('#threed-default-shape-label').should('not.exist');
    cy.closeSettingsPane('3D Network Settings');
    cy.get('[data-testid="threed-shape-legend"] [aria-label="3D Shape By"]').should('be.visible');
    cy.get('[aria-label="Float 3D shape table"]').click();
    cy.get('.threed-shape-settings-dialog').should('be.visible')
      .find('[aria-label="3D Shape By"]').should('not.exist');
  });

  it('uses exactly 150 steps and identical coordinates on repeated recalculation', () => {
    let expected: any;
    for (let run = 0; run < 2; run++) {
      cy.window().then({ timeout: 30000 }, (win: any) => new Cypress.Promise<void>(resolve => {
        const view = win.commonService.visuals.threeD;
        const graph = view.renderer.graph;
        const originalTick = graph.onEngineTick();
        const originalStop = graph.onEngineStop();
        let ticks = 0;
        graph.onEngineTick(() => { ticks++; originalTick?.(); });
        graph.onEngineStop(() => {
          graph.onEngineTick(originalTick).onEngineStop(originalStop);
          originalStop?.();
          expect(ticks, 'deterministic simulation steps').to.equal(150);
          const coordinates = view.renderer.getState().positions;
          if (run === 0) expected = coordinates;
          else expect(coordinates, 'repeated layout coordinates').to.deep.equal(expected);
          resolve();
        });
        view.openRefreshScreen();
      }));
    }
  });

  it('follows subset and timeline filtering without retaining dangling links', () => {
    cy.window().then((win: any) => {
      const home = win.commonService.visuals.microbeTrace;
      home.SelectedNetworkSubsetNodeField = 'State';
      home.SelectedNetworkSubsetNodeOperator = 'equals';
      home.SelectedNetworkSubsetNodeValue = 'Texas';
      home.applyNetworkSubsetFilter();
    });
    cy.get('[data-testid="threed-counts"]').should('contain.text', '12 nodes');
    assertVisibleGraphMatchesSession();
    cy.window().then((win: any) => win.commonService.visuals.microbeTrace.clearNetworkSubsetFilter());
    cy.get('[data-testid="threed-counts"]').should('contain.text', '33 nodes');
    cy.window().then((win: any) => {
      const home = win.commonService.visuals.microbeTrace;
      home.onTimelineChanged('Date of symptom onset Date');
      home.onTimelineRangeEndInputChanged('2021-06-28');
    });
    assertVisibleGraphMatchesSession();
  });

  it('restores the camera and positions from a previously frozen layout when reopening', () => {
    cy.window().then((win: any) => {
      win.commonService.visuals.threeD.renderer.setFrozen(true);
    });
    cy.get('[data-testid="threed-canvas"]').focus().type('+');
    cy.window().then((win: any) => {
      const home = win.commonService.visuals.microbeTrace;
      const stash = JSON.parse(JSON.stringify(home.buildSessionStash()));
      expect(stash.session.meta.threeDViewState.layoutFrozen).to.equal(true);
      expect(stash.tabs.some((tab: any) => tab.label === '3D Network')).to.equal(true);
      cy.wrap(stash.session.meta.threeDViewState).as('savedThreeD');
      home._removeGlView('3D Network');
    });
    cy.get('[data-testid="threed-view"]').should('not.exist');
    openThreeD();
    cy.get('@savedThreeD').then((saved: any) => {
      cy.window().should((win: any) => {
        const state = win.commonService.visuals.threeD.renderer.getState();
        expect(state.layoutFrozen).to.equal(true);
        ['x', 'y', 'z'].forEach(axis => expect(state.camera.position[axis]).to.be.closeTo(saved.camera.position[axis], 0.001));
        expect(state.positions).to.deep.equal(saved.positions);
      });
    });
  });

  it('renders a 4× PNG directly at export resolution and preserves the camera and layout', () => {
    let expectedBuffer: number[];
    let exportBuffer: number[];
    let liveBufferBefore: number[];
    let liveBufferAfter: number[];
    let stateBefore: any;
    let stateAfter: any;
    cy.window().then((win: any) => {
      win.__mtTestSaveAs = cy.stub().as('saveImage');
      const adapter = win.commonService.visuals.threeD.renderer;
      const graph = adapter.graph;
      const graphics = graph.renderer();
      const render = graphics.render;
      const liveBuffer = () => [graphics.domElement.width, graphics.domElement.height, graphics.getPixelRatio()];
      const snapshot = adapter.snapshot;
      adapter.snapshot = (scale: number) => {
        expectedBuffer = [graph.width() * 4, graph.height() * 4];
        liveBufferBefore = liveBuffer();
        stateBefore = adapter.getState();
        const result = snapshot.call(adapter, scale);
        liveBufferAfter = liveBuffer();
        stateAfter = adapter.getState();
        return result;
      };
      graphics.render = (...args: any[]) => {
        if (adapter.capturing) {
          const gl = graphics.getContext();
          exportBuffer = [gl.drawingBufferWidth, gl.drawingBufferHeight];
          graphics.render = render;
        }
        return render.apply(graphics, args);
      };
    });
    cy.get('[data-testid="threed-export-button"]').click();
    cy.get('#threed-export-filename').clear().type('3d-regression');
    cy.contains('.p-dialog-title:visible', /^Export Network Image$/).closest('.p-dialog')
      .contains('button, [role="button"]', 'Advanced').click();
    cy.get('#threed-export-scale').should('have.attr', 'max', '4');
    cy.get('#threed-export-scale').clear().type('4');
    cy.get('[data-testid="threed-export-confirm"]').click();
    cy.get('@saveImage', { timeout: 30000 }).should('have.been.calledOnce').then((stub: any) => {
      const [blob, filename] = stub.firstCall.args;
      expect(filename).to.equal('3d-regression.png');
      expect(blob.type).to.equal('image/png');
      expect(blob.size).to.be.greaterThan(1000);
      expect(exportBuffer, 'native WebGL buffer during capture').to.deep.equal(expectedBuffer);
      expect(liveBufferAfter, 'live buffer after capture').to.deep.equal(liveBufferBefore);
      expect(stateAfter, 'camera and positions after capture').to.deep.equal(stateBefore);
      cy.window().then(async (win: any) => {
        const bitmap = await win.createImageBitmap(blob);
        try {
          expect(bitmap.width).to.be.at.least(expectedBuffer[0]);
          expect(bitmap.height).to.be.at.least(expectedBuffer[1]);
        } finally {
          bitmap.close();
        }
      });
    });
  });

  it('restores a Classic session whose only visualization is 3D Network', () => {
    cy.window().then((win: any) => {
      const service = win.commonService;
      const stash = JSON.parse(JSON.stringify(service.visuals.microbeTrace.buildSessionStash()));
      delete stash.dashboardLayout;
      delete stash.dashboardState;
      delete stash.session.meta.threeDViewState;
      stash.tabs = [{ label: 'Files', isActive: false }, { label: '3d_network', isActive: true }];
      stash.session.layout = { type: 'stack', content: [{ type: '3d_network' }] };
      stash.session.style.widgets['default-view'] = '3d_network';
      stash.session.style.widgets['3DNet-node-radius'] = 7.5;
      service.session = service.sessionSkeleton();
      return service.applySession(stash);
    });
    cy.get('[data-testid="threed-webgl-canvas"]', { timeout: 30000 }).should('be.visible');
    cy.window().should((win: any) => {
      expect(win.commonService.session.style.widgets['default-view']).to.equal('3D Network');
      expect(win.commonService.visuals.threeD.settings.nodeSize).to.equal(7.5);
      expect(win.commonService.visuals.microbeTrace.displayloadingInformationModal).to.equal(false);
    });
  });

  it('restores styled 3D coordinates, camera projection, and shared selection from a saved session file', () => {
    const name = `threed-styled-session-${Date.now()}`;
    const path = `${Cypress.config('downloadsFolder')}/${name}.microbetrace`;
    let expected: any;
    let selected: string;
    cy.window().then((win: any) => applyThreeDInvestigationStyling(win));
    cy.get('[data-testid="threed-camera-yz"]').click();
    cy.window().then((win: any) => {
      const view = win.commonService.visuals.threeD;
      selected = view.renderer.graphData.nodes[0].id;
      view.selectNode(selected, { shiftKey: false, ctrlKey: false, metaKey: false });
      expected = JSON.parse(JSON.stringify(view.renderer.getState()));
    });
    installSaveAsCaptureHook();
    saveSessionFromFileMenu(name);
    writeCapturedDownloadToDisk(`${name}.microbetrace`, path);
    cy.visit('/?skipEula=1&skipDemoSession=1');
    cy.get('#fileDropRef').selectFile(path, { force: true });
    cy.get('[data-testid="threed-webgl-canvas"]', { timeout: 60000 }).should('be.visible');
    cy.window().should((win: any) => {
      const common = win.commonService;
      const view = common.visuals.threeD;
      const state = view.renderer.getState();
      expect(state.positions, 'restored coordinates').to.deep.equal(expected.positions);
      expect(state.camera.projection, 'restored camera projection').to.deep.equal(expected.camera.projection);
      for (const part of ['position', 'target', 'up']) for (const axis of ['x', 'y', 'z']) {
        expect(state.camera[part][axis], `restored camera ${part}.${axis}`).to.be.closeTo(expected.camera[part][axis], 1e-6);
      }
      expect(view.settings.nodeShapeField).to.equal('qaCategory');
      expect(view.settings.nodeBorderWidth).to.equal(1.25);
      expect(view.renderer.graphData.links.some((link: any) => link.overlayColor && link.targetArrow)).to.equal(true);
      expect(common.session.data.nodes.filter((node: any) => node.selected).map((node: any) => node._id)).to.deep.equal([selected]);
    });
  });

  it('includes the rendered 3D graph in a real dashboard PNG', () => {
    applyDeterministicDashboardSplitLayout(['2D Network', '3D Network'], '3D Network');
    cy.get('[data-testid="threed-webgl-canvas"]', { timeout: 30000 }).should('be.visible');
    cy.window().then((win: any) => {
      const home = win.commonService.visuals.microbeTrace;
      home.SelectedColorNodesByVariable = 'None'; home.onColorNodesByChanged();
      home.SelectedNodeColorVariable = '#ff00ff'; home.onNodeColorChanged();
      Object.assign(win.commonService.visuals.threeD.settings, { nodeSize: 9, nodeBorderWidth: 0 });
      win.commonService.visuals.threeD.changeSettings();
    });
    cy.window().should((win: any) => {
      expect(win.commonService.visuals.threeD.renderer.graphData.nodes.every((node: any) => /255, 0, 255|#ff00ff/i.test(node.color))).to.equal(true);
    });
    installSaveAsCaptureHook();
    openDashboardExportDialog();
    setDashboardExportFilename('threed-dashboard');
    cy.get('[data-testid="dashboard-export-confirm"]').click();
    cy.window({ timeout: 30000 }).should((win: any) => expect(win.__mtCapturedDownloads?.some((item: any) => item.fileName === 'threed-dashboard.png')).to.equal(true));
    cy.window().then(async (win: any) => {
      const download = win.__mtCapturedDownloads.find((item: any) => item.fileName === 'threed-dashboard.png');
      const bitmap = await win.createImageBitmap(await (await win.fetch(download.dataUrl)).blob());
      const canvas = win.document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
      const context = canvas.getContext('2d'); context.drawImage(bitmap, 0, 0); bitmap.close();
      // Only inspect the right-hand 3D pane. A blank WebGL capture must fail even if 2D renders correctly.
      const pixels = context.getImageData(Math.ceil(canvas.width / 2), 80, Math.floor(canvas.width / 2), canvas.height - 80).data;
      let colored = 0;
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 90 && pixels[i + 2] > 90 && pixels[i + 1] < Math.min(pixels[i], pixels[i + 2]) * 0.65) colored++;
      expect(colored, 'magenta graph pixels in exported 3D pane').to.be.greaterThan(100);
    });
  });

  it('releases styled graphics resources and stops rendering across repeated close/reopen cycles', () => {
    for (let cycle = 0; cycle < 6; cycle++) {
      cy.window().then((win: any) => applyThreeDInvestigationStyling(win));
      cy.window().should((win: any) => {
        const graph = win.commonService.visuals.threeD.renderer.graph;
        expect(graph.renderer().info.memory.textures, 'label textures allocated').to.be.greaterThan(0);
        expect(graph.graphData().links.some((link: any) => link.overlayColor && link.targetArrow)).to.equal(true);
      });
      cy.window().then((win: any) => {
        const common = win.commonService;
        const adapter = common.visuals.threeD.renderer;
        const graph = adapter.graph;
        const renderer = graph.renderer();
        const resources = new Set<any>();
        const disposed = new Set<any>();
        graph.scene().traverse((object: any) => {
          // Sprite geometry is a Three.js singleton, shared by subsequent renderers.
          if (object.geometry && !object.isSprite) resources.add(object.geometry);
          for (const material of object.material ? [object.material].flat() : []) {
            resources.add(material); if (material.map) resources.add(material.map);
          }
        });
        resources.forEach((resource: any) => resource.addEventListener('dispose', () => disposed.add(resource)));
        win.__threeDCleanup = { adapter, renderer, gl: renderer.getContext(), canvas: renderer.domElement, resources, disposed };
        common.visuals.threeD.toggleCameraRotation();
        common.visuals.microbeTrace._removeGlView('3D Network');
      });
      cy.get('[data-testid="threed-view"]').should('not.exist');
      cy.window().should((win: any) => {
        const state = win.__threeDCleanup;
        expect(state.gl.isContextLost(), 'closed WebGL context released').to.equal(true);
        expect(state.canvas.isConnected, 'closed canvas detached').to.equal(false);
        expect(state.disposed.size, 'all scene-owned resources disposed').to.equal(state.resources.size);
        expect(state.adapter.graph).to.equal(null);
        expect(state.adapter.rotationFrame).to.equal(null);
        expect(state.adapter.nodeObjects.meshes.size).to.equal(0);
        expect(state.adapter.linkObjects.size).to.equal(0);
      });
      cy.window().then((win: any) => {
        const state = win.__threeDCleanup;
        const frame = state.renderer.info.render.frame;
        return new Cypress.Promise<void>(resolve => win.setTimeout(() => {
          expect(state.renderer.info.render.frame, 'closed renderer remains stopped').to.equal(frame);
          delete win.__threeDCleanup; resolve();
        }, 200));
      });
      openThreeD();
      assertVisibleGraphMatchesSession();
    }
  });
});

describe('3D Network - large graph filtering', () => {
  it('opens Global Filtering from the warning and renders after applying a smaller subset', () => {
    visitAppAndAcceptEula({ skipDemoSession: true, dismissWelcomeOverlay: true, extraQuery: { renderer: 'sigma' } });
    cy.loadFiles([
      { name: 'performance/average-graph-nodes.csv', datatype: 'node', field1: '_id' },
      { name: 'performance/average-graph-links.csv', datatype: 'link', field1: 'source', field2: 'target', field3: 'distance' },
    ]);
    launchAndWaitForProcessing(60000);
    ensureTwoDNetworkView();
    cy.get('[data-testid="app-view-menu-button"]').click();
    cy.get('[data-testid="app-view-menu-3d-network"]').click();

    const warning = () => cy.contains('.p-dialog-title:visible', /^Large network in 3D$/, { timeout: 30000 });
    const settings = () => cy.contains('.p-dialog-title:visible', /^Global Settings$/).closest('.p-dialog');
    const openFiltering = () => {
      warning().should('be.visible');
      cy.get('[data-testid="threed-performance-filter"]').click();
      warning().should('not.exist');
      settings().should('be.visible').contains('[role="tab"]', /^Filtering$/).should('have.attr', 'aria-selected', 'true');
    };
    openFiltering();
    settings().find('.p-dialog-close-button').click();
    openFiltering();
    settings().contains('button, [role="button"]', /^Subset Nodes$/).click();
    cy.get('[data-testid="network-subset-node-field"]').select('subtype');
    cy.get('[data-testid="network-subset-node-value"]').type('A');
    cy.get('[data-testid="network-subset-apply"]').click();
    cy.get('[data-testid="network-subset-active"]').should('be.visible');
    settings().find('.p-dialog-close-button').click();
    warning().should('not.exist');
    cy.get('[data-testid="threed-canvas"]', { timeout: 30000 }).should('have.attr', 'data-rendered', 'true');
    cy.get('[data-testid="threed-counts"]').should('contain.text', '200 nodes');
    assertVisibleGraphMatchesSession();
  });
});

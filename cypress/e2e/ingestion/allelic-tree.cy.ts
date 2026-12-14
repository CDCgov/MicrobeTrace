/// <reference types="cypress" />

describe('Allelic Tree workflow', () => {
  const expectTreeStatistic = (label: string, value: string | number) => {
    cy.get('[data-testid="allelic-tree-statistics"]')
      .contains('tr', label)
      .should('contain.text', String(value));
  };

  beforeEach(() => {
    cy.visit('/?skipEula=1&skipDemoSession=1');
    cy.get('#fileDropRef', { timeout: 15000 }).should('exist');
  });

  it('recognizes, builds, explores, and links selection for an allele profile', () => {
    cy.get('#fileDropRef').selectFile('cypress/fixtures/allelic-profiles.csv', { force: true });

    cy.contains('#file-table .file-table-row', 'allelic-profiles.csv', { timeout: 20000 })
      .as('allelicRow')
      .should('be.visible');
    cy.get('@allelicRow').find('input[data-type="allele"]').should('be.checked');
    cy.get('@allelicRow').find('label').contains('Sample ID').should('be.visible');
    cy.get('@allelicRow').find('select').first().should('have.value', 'sample_id');
    cy.get('@allelicRow').find('[data-testid="allelic-profile-summary"]')
      .should('contain.text', '7 loci')
      .and('contain.text', '80% minimum overlap');

    cy.get('@allelicRow').find('[data-testid="configure-allelic-tree"]').click();
    cy.contains('.p-dialog-title', 'Configure allelic tree').should('be.visible');
    cy.get('[data-testid="allelic-config-data-step"]')
      .should('contain.text', '6 samples')
      .and('contain.text', '6 preliminary profiles');
    cy.contains('.allelic-locus-grid label', 'region').find('input').uncheck();
    cy.get('[data-testid="allelic-config-data-step"]')
      .should('contain.text', '6 loci')
      .and('contain.text', '5 preliminary profiles');
    cy.get('.p-dialog:visible').contains('button', 'Continue').click();
    cy.get('[data-testid="allelic-config-distance-step"]').should('be.visible');
    cy.get('#allelic-distance-method').select('normalized-mismatch');
    cy.get('#allelic-minimum-overlap').invoke('val', 75).trigger('input').trigger('change');
    cy.get('.p-dialog:visible').contains('button', 'Continue').click();
    cy.get('[data-testid="allelic-config-profiles-step"]')
      .should('contain.text', '6 original samples')
      .and('contain.text', '5 rendered profiles');
    cy.get('.p-dialog:visible').contains('button', 'Continue').click();
    cy.get('[data-testid="allelic-config-review-step"]')
      .should('contain.text', 'mismatches divided by comparable loci')
      .and('contain.text', '75% of selected loci')
      .and('contain.text', '10 profile pairs')
      .and('contain.text', 'background worker');
    cy.get('[data-testid="save-allelic-tree-configuration"]').click();
    cy.get('@allelicRow').find('[data-testid="allelic-profile-summary"]')
      .should('contain.text', 'normalized mismatch')
      .and('contain.text', '75% minimum overlap');

    cy.get('#launch').should('not.be.disabled').click({ force: true });
    cy.get('.lm_tab.lm_active', { timeout: 30000 }).should('contain.text', 'Allelic Tree');
    cy.get('[data-testid="allelic-tree-workspace"]', { timeout: 30000 }).should('be.visible');
    cy.get('.lm_tab[title="Docked Key Tables"]').should('not.exist');
    cy.window().then((win: any) => {
      const labels = win.commonService.visuals.microbeTrace.homepageTabs.map((tab: any) => tab.label);
      expect(labels, 'allelic launch keeps the tree canvas undocked').not.to.include('Docked Key Tables');
    });
    cy.get('[data-testid="allelic-tree-canvas"] canvas').should('have.length.at.least', 1);
    cy.get('[data-testid="allelic-tree-workspace"]').then($workspace => {
      const workspaceHeight = $workspace[0].getBoundingClientRect().height;
      const contentHeight = $workspace[0]
        .querySelector<HTMLElement>('.allelic-tree-content')!
        .getBoundingClientRect().height;
      const metricsHeight = $workspace[0]
        .querySelector<HTMLElement>('.allelic-tree-metrics')!
        .getBoundingClientRect().height;
      const canvasRect = $workspace[0]
        .querySelector<HTMLElement>('.allelic-tree-canvas-wrap')!
        .getBoundingClientRect();
      const metricsRect = $workspace[0]
        .querySelector<HTMLElement>('.allelic-tree-metrics')!
        .getBoundingClientRect();
      expect(contentHeight, 'tree area uses most of the available pane').to.be.greaterThan(workspaceHeight * 0.6);
      expect(metricsHeight, 'summary remains a compact card').to.be.lessThan(140);
      expect(metricsRect.right, 'summary is inset from the canvas right edge').to.be.closeTo(canvasRect.right - 14, 1);
      expect(metricsRect.bottom, 'summary is inset from the canvas bottom edge').to.be.closeTo(canvasRect.bottom - 14, 1);
    });
    cy.get('.allelic-tree-method-strip')
      .should('contain.text', '6 samples')
      .and('contain.text', '5 profiles')
      .and('contain.text', '6 loci')
      .and('contain.text', 'Normalized mismatch')
      .and('contain.text', 'Minimum overlap 75%');
    cy.get('.allelic-tree-export-menu').click();
    cy.get('.allelic-tree-export-menu__panel')
      .should('contain.text', 'PNG image')
      .and('contain.text', 'SVG image')
      .and('contain.text', 'Edge CSV')
      .and('contain.text', 'Membership CSV')
      .and('contain.text', 'QC CSV')
      .and('contain.text', 'Analysis JSON');
    cy.get('.allelic-tree-export-menu__panel').contains('button', 'QC CSV').click();
    cy.readFile('cypress/downloads/microbetrace-allelic-tree-qc.csv', { timeout: 20000 })
      .should('contain', 'record_type')
      .and('contain', 'ISO-001');
    cy.get('.allelic-tree-export-menu__panel').contains('button', 'SVG image').click();
    cy.readFile('cypress/downloads/microbetrace-allelic-tree.svg', { timeout: 30000 })
      .should('contain', '<svg')
      .and('contain', 'microbetrace-renderer-export-metadata');
    cy.get('.allelic-tree-export-menu summary').click();

    cy.window().then((win: any) => {
      const analysis = win.commonService.session.analysis.allelicTree;
      expect(analysis.provenance.algorithmName).to.equal('Allelic MST');
      expect(analysis.sampleToProfileId['ISO-001']).to.equal(analysis.sampleToProfileId['ISO-002']);
      expect(analysis.componentCount).to.equal(1);
      expect(analysis.edges).to.have.length(4);
    });

    cy.get('[data-testid="network-edge-overlay"]')
      .should('have.attr', 'data-orthogonal-link-count', '4');
    cy.get('[data-testid="allelic-tree-layout"]').select('radial').should('have.value', 'radial');
    cy.get('[data-testid="network-edge-overlay"]')
      .should('have.attr', 'data-orthogonal-link-count', '0');
    cy.get('[data-testid="allelic-tree-search"]').type('ISO-002');
    cy.get('.allelic-tree-search').contains('button', 'Search').click();
    cy.get('[data-testid="allelic-tree-member-list"]')
      .should('contain.text', 'ISO-001')
      .and('contain.text', 'ISO-002');
    cy.get('[data-testid="allelic-tree-metadata"]')
      .should('contain.text', 'Region')
      .and('contain.text', 'North')
      .and('contain.text', 'South');
    expectTreeStatistic('Selected samples', 2);
    cy.get('[data-testid="allelic-member-ISO-001"]').uncheck();
    expectTreeStatistic('Selected samples', 1);
    cy.get('[data-testid="allelic-member-ISO-001"]').check();
    expectTreeStatistic('Selected samples', 2);
    cy.contains('button', 'Focus branch').click();
    cy.get('.allelic-tree-breadcrumb').should('contain.text', 'Full tree').and('contain.text', 'Branch');
    cy.get('.allelic-tree-focus-mode').contains('button', 'Dim outside').click().should('have.class', 'active');
    expectTreeStatistic('Visible profiles', 5);
    cy.get('.allelic-tree-focus-mode').contains('button', 'Hide outside').click().should('have.class', 'active');
    cy.get('.allelic-tree-breadcrumb').contains('button', 'Exit focus').click();
    cy.get('.allelic-tree-breadcrumb').should('not.exist');

    cy.get('[data-testid="allelic-tree-filter-data"]').click();
    cy.get('[data-testid="allelic-tree-quick-filter"]').should('be.visible');
    cy.get('[data-testid="allelic-tree-filter-field"]').select('region');
    cy.get('[data-testid="allelic-tree-filter-operator"]').select('equals');
    cy.get('[data-testid="allelic-tree-filter-value"]').clear().type('North');
    cy.get('[data-testid="allelic-tree-filter-apply"]').click();
    cy.get('[data-testid="allelic-tree-filter-bar"]')
      .should('contain.text', 'Nodes: region equals North')
      .and('contain.text', '4 samples hidden');
    expectTreeStatistic('Visible profiles', 2);
    cy.contains('button', 'Clear tree filters').click();
    cy.get('[data-testid="allelic-tree-filter-bar"]').should('not.exist');
    expectTreeStatistic('Visible profiles', 5);

    cy.window().then((win: any) => {
      win.commonService.session.data.nodes.forEach((node: any) => {
        node.selected = node._id === 'ISO-001' || node._id === 'ISO-004';
      });
      win.$(win.document).trigger('node-selected');
    });
    cy.get('.allelic-tree-inspector')
      .should('contain.text', 'Selection')
      .and('not.contain.text', 'Select a profile');
    cy.get('[data-testid="allelic-tree-multi-selection"]')
      .should('contain.text', '2 profiles selected')
      .and('contain.text', '2 samples selected')
      .find('.allelic-tree-multi-selection__connect')
      .should('be.enabled');
    cy.get('[data-testid="allelic-tree-selected-profiles"] .allelic-tree-selected-profile')
      .should('have.length', 2)
      .last()
      .click()
      .should('have.class', 'active');
    cy.get('[data-testid="focus-selected-samples"]').should('not.be.disabled').click();
    cy.get('[data-testid="allelic-tree-focus-context"]')
      .should('contain.text', 'Connecting subtree for 2 selected profiles');
    cy.window().then((win: any) => {
      const analysis = win.commonService.session.analysis.allelicTree;
      const selectedProfiles = new Set([
        analysis.sampleToProfileId['ISO-001'],
        analysis.sampleToProfileId['ISO-004'],
      ]);
      const adjacency = new Map<string, string[]>();
      analysis.profiles.forEach((profile: any) => adjacency.set(profile.profileId, []));
      analysis.edges.forEach((edge: any) => {
        adjacency.get(edge.sourceProfileId).push(edge.targetProfileId);
        adjacency.get(edge.targetProfileId).push(edge.sourceProfileId);
      });
      const [start, target] = Array.from(selectedProfiles) as string[];
      const parent = new Map<string, string | null>([[start, null]]);
      const queue = [start];
      while (queue.length && !parent.has(target)) {
        const current = queue.shift()!;
        adjacency.get(current).forEach((neighbor: string) => {
          if (!parent.has(neighbor)) {
            parent.set(neighbor, current);
            queue.push(neighbor);
          }
        });
      }
      let pathLength = 0;
      let current: string | null = target;
      while (current !== null) {
        pathLength++;
        current = parent.get(current) ?? null;
      }
      expectTreeStatistic('Visible profiles', pathLength);
      expectTreeStatistic('Branches', pathLength - 1);
      expect(win.commonService.session.analysis.allelicTreeViewState.focusKind).to.equal('selection');
    });
    cy.get('[data-testid="allelic-tree-canvas"]').focus().trigger('keydown', { key: 'Escape' });
    expectTreeStatistic('Selected samples', 0);
    cy.get('.allelic-tree-breadcrumb').should('not.exist');
    cy.window().then((win: any) => {
      const viewState = win.commonService.session.analysis.allelicTreeViewState;
      expect(viewState.layout).to.equal('radial');
      expect(viewState.focusedProfileId).to.equal(null);
      expect(viewState.focusKind).to.equal(null);
      expect(viewState.cameraByLayout.radial).to.have.keys('centerX', 'centerY', 'graphUnitsPerPixel');
    });
    cy.get('.runtime-error-banner').should('not.exist');
  });

  it('builds the larger showcase fixture with metadata and missing calls', () => {
    cy.get('#fileDropRef').selectFile('cypress/fixtures/allelic-rich-showcase.csv', { force: true });

    cy.contains('#file-table .file-table-row', 'allelic-rich-showcase.csv', { timeout: 20000 })
      .as('showcaseRow')
      .should('be.visible');
    cy.get('@showcaseRow').find('input[data-type="allele"]').should('be.checked');
    cy.get('@showcaseRow').find('[data-testid="configure-allelic-tree"]').click();
    cy.get('[data-testid="allelic-config-data-step"]').should('contain.text', '240 samples');

    ['region', 'facility', 'ward', 'collection_date', 'specimen', 'resistance', 'cohort', 'patient_group', 'care_status'].forEach(column => {
      cy.contains('.allelic-locus-grid label', column).find('input').uncheck();
    });
    cy.get('[data-testid="allelic-config-data-step"]')
      .should('contain.text', '18 loci')
      .and('contain.text', '48 preliminary profiles');

    cy.get('.p-dialog:visible').contains('button', 'Continue').click();
    cy.get('.p-dialog:visible').contains('button', 'Continue').click();
    cy.get('[data-testid="allelic-config-profiles-step"]')
      .should('contain.text', '240 original samples')
      .and('contain.text', '48 rendered profiles');
    cy.get('.p-dialog:visible').contains('button', 'Continue').click();
    cy.get('[data-testid="save-allelic-tree-configuration"]').click();
    cy.get('#launch').click({ force: true });

    cy.get('[data-testid="allelic-tree-workspace"]', { timeout: 30000 }).should('be.visible');
    cy.get('.allelic-tree-method-strip')
      .should('contain.text', '240 samples')
      .and('contain.text', '48 profiles')
      .and('contain.text', '18 loci')
      .and('contain.text', '13.9% missing');
    expectTreeStatistic('Visible profiles', 48);
    expectTreeStatistic('Branches', 46);
    cy.get('[data-testid="network-edge-overlay"]')
      .should('have.attr', 'data-orthogonal-link-count', '46');
    cy.get('[data-testid="allelic-tree-layout"]').select('radial').should('have.value', 'radial');
    cy.get('[data-testid="network-edge-overlay"]')
      .should('have.attr', 'data-orthogonal-link-count', '0');
    cy.window().then((win: any) => {
      const analysis = win.commonService.session.analysis.allelicTree;
      const degreeByProfile = new Map<string, number>(analysis.profiles.map((profile: any) => [profile.profileId, 0]));
      analysis.edges.forEach((edge: any) => {
        degreeByProfile.set(edge.sourceProfileId, (degreeByProfile.get(edge.sourceProfileId) ?? 0) + 1);
        degreeByProfile.set(edge.targetProfileId, (degreeByProfile.get(edge.targetProfileId) ?? 0) + 1);
      });
      expect(Math.max(...degreeByProfile.values()), 'fixture contains a branching hub').to.be.at.least(3);
      analysis.layouts.radial.displayRoots.forEach((rootId: string) => {
        expect(degreeByProfile.get(rootId), `radial root ${rootId} is not a path endpoint`).to.be.greaterThan(1);
      });
      const componentPositions = new Map<number, any[]>();
      Object.values(analysis.layouts.radial.positions).forEach((position: any) => {
        const positions = componentPositions.get(position.component) ?? [];
        positions.push(position);
        componentPositions.set(position.component, positions);
      });
      componentPositions.forEach((positions, component) => {
        const xs = positions.map(position => position.x);
        const ys = positions.map(position => position.y);
        expect(Math.max(...xs) - Math.min(...xs), `component ${component} radial width`).to.be.greaterThan(500);
        expect(new Set(ys.map(value => Math.round(value))).size, `component ${component} has radial fan-out`).to.be.greaterThan(2);
      });
    });
    cy.contains('button', 'Fit').click();
    cy.get('[data-testid="allelic-tree-statistics"]')
      .should('be.visible')
      .and('contain.text', '240')
      .and('contain.text', 'Samples')
      .and('contain.text', 'Components');
    cy.get('[data-testid="allelic-tree-warning"]')
      .should('contain.text', '2 disconnected components');
    cy.get('[data-testid="allelic-tree-style-button"]').click();
    cy.get('[data-testid="allelic-tree-style-panel"]').should('be.visible');
    cy.get('[data-testid="allelic-tree-color-field"]').select('None');
    cy.get('[data-testid="allelic-tree-legend"]')
      .should('be.visible')
      .and('contain.text', 'Profile quality')
      .and('contain.text', 'Complete (100%)')
      .and('contain.text', 'High (90–99%)')
      .and('contain.text', '40 · 8 profiles')
      .and('contain.text', 'Good (85–89%)')
      .and('contain.text', 'Moderate (80–84%)')
      .and('contain.text', '160 · 32 profiles')
      .and('contain.text', 'Low (<80%)');
    cy.get('[data-testid="allelic-tree-legend-High (90–99%)"]').click();
    expectTreeStatistic('Selected samples', 40);
    cy.get('[data-testid="allelic-tree-color-field"]').select('region');
    cy.get('[data-testid="allelic-tree-legend"]')
      .should('be.visible')
      .and('contain.text', 'Region')
      .and('contain.text', 'North')
      .and('contain.text', 'South')
      .and('contain.text', 'East')
      .and('contain.text', 'West')
      .and('contain.text', 'Central');
    cy.get('[data-testid="allelic-tree-workspace"] [data-testid="network-node-feature-overlay"]')
      .should($layer => {
        expect(Number($layer.attr('data-loaded-image-count')), 'mixed profile pie nodes loaded').to.be.greaterThan(0);
        expect($layer.attr('data-pending-image-count'), 'no pie node images remain pending').to.equal('0');
      });

    cy.get('[data-testid="allelic-tree-color-field"]').should('have.value', 'region').select('facility');
    cy.get('[data-testid="allelic-tree-legend"]')
      .should('contain.text', 'Facility')
      .and('contain.text', 'North General');
    cy.get('[data-testid="allelic-tree-color-field"]').select('region');
    cy.get('[data-testid="allelic-tree-show-node-labels"]').uncheck();
    cy.window().then((win: any) => {
      expect(win.commonService.session.analysis.allelicTreeViewState.style).to.include({
        metadataField: 'region',
        showNodeLabels: false,
        showPieCharts: true,
        showLegend: true,
      });
    });
    cy.get('[data-testid="allelic-tree-show-node-labels"]').check();
    cy.get('[data-testid="allelic-tree-style-panel"]').contains('button', '×').click();

    cy.get('[data-testid="allelic-tree-legend-North"]').click();
    expectTreeStatistic('Selected samples', 48);
    cy.get('[data-testid="allelic-tree-legend-East"]').click({ ctrlKey: true });
    expectTreeStatistic('Selected samples', 96);
    cy.get('[data-testid="allelic-tree-search"]').type('RICH-001');
    cy.get('.allelic-tree-search').contains('button', 'Search').click();
    cy.get('[data-testid="allelic-tree-member-list"]')
      .should('contain.text', 'RICH-001')
      .and('contain.text', 'RICH-002')
      .and('contain.text', 'RICH-003')
      .and('contain.text', 'RICH-004')
      .and('contain.text', 'RICH-005');
    cy.get('[data-testid="allelic-tree-metadata"]')
      .should('contain.text', 'Region')
      .and('contain.text', 'North')
      .and('contain.text', 'South')
      .and('contain.text', 'East')
      .and('contain.text', 'Central')
      .and('contain.text', 'Facility')
      .and('contain.text', 'Collection Date');
    cy.window().then((win: any) => {
      win.__allelicEdgesBeforeReroot = JSON.stringify(win.commonService.session.analysis.allelicTree.edges);
    });
    cy.get('[data-testid="allelic-tree-search"]').clear().type('RICH-006');
    cy.get('.allelic-tree-search').contains('button', 'Search').click();
    cy.get('[data-testid="allelic-tree-set-root"]')
      .should('contain.text', 'Use as display root')
      .click();
    cy.get('.allelic-tree-method-strip').should('contain.text', 'Display root RICH-006');
    cy.window().then((win: any) => {
      const analysis = win.commonService.session.analysis.allelicTree;
      const viewState = win.commonService.session.analysis.allelicTreeViewState;
      expect(viewState.displayRootProfileIds).to.include(analysis.sampleToProfileId['RICH-006']);
      expect(JSON.stringify(analysis.edges), 'rerooting preserves MST topology').to.equal(win.__allelicEdgesBeforeReroot);
    });
    cy.get('[data-testid="allelic-tree-style-button"]').click();
    cy.get('[data-testid="allelic-tree-root-control"]')
      .should('contain.text', 'RICH-006')
      .and('contain.text', 'orientation only');
    cy.get('[data-testid="allelic-tree-reset-root"]').should('be.enabled').click();
    cy.window().then((win: any) => {
      const analysis = win.commonService.session.analysis.allelicTree;
      const viewState = win.commonService.session.analysis.allelicTreeViewState;
      expect(viewState.displayRootProfileIds).to.deep.equal(analysis.layouts.rectangular.displayRoots);
      expect(JSON.stringify(analysis.edges), 'resetting the root preserves MST topology').to.equal(win.__allelicEdgesBeforeReroot);
    });
    cy.get('.runtime-error-banner').should('not.exist');
  });
});

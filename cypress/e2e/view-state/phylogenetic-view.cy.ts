/// <reference types="cypress" />

import { visitAppAndAcceptEula } from '../../support/journey-helpers';

/**
 * Tests for the Phylogenetic Tree visualization component.
 */
describe('Phylogenetic Tree View', () => {

  // Selectors for key elements in the Phylogenetic Tree component
  const selectors = {
    treeContainer: '#phylocanvas',
    treeSvg: '#phylocanvas svg', // Target the SVG element directly
    settingsBtn: '#tool-btn-container-phylo a[title="Settings"]',
    restoreTreeBtn: '#tool-btn-container-phylo a[title="Restore Full Tree"]',
    settingsPane: '#phylotree-settings-pane', // Used only to check for non-visibility
    layoutDropdown: '#tree-layout',
    leafLabelsToggle: '#leaf-label-visibility'
  };

  const captureInitialTreeState = () => {
    cy.window().then((win: any) => {
      cy.wrap(win.commonService.visuals.phylogenetic.tree.data.toNewick(false)).as('initialTreeNewick');
      cy.wrap(win.commonService.visuals.phylogenetic.tree.data.getLeaves().length).as('initialLeafCount');
    });
  };

  const assertRestoreButtonState = (isEnabled: boolean) => {
    cy.window()
      .its('commonService.visuals.phylogenetic.hasTreeBeenModifiedFromOriginal')
      .should(isEnabled ? 'be.true' : 'be.false');
    cy.get(selectors.restoreTreeBtn)
      .should('have.css', 'pointer-events', isEnabled ? 'auto' : 'none');
  };

  const assertTreeMatchesInitialNewick = () => {
    cy.get('@initialTreeNewick').then(initialTreeNewick => {
      cy.window().then((win: any) => {
        expect(win.commonService.visuals.phylogenetic.tree.data.toNewick(false)).to.equal(initialTreeNewick);
      });
    });
  };

  const assertTreeDiffersFromInitialNewick = () => {
    cy.get('@initialTreeNewick').then(initialTreeNewick => {
      cy.window().then((win: any) => {
        expect(win.commonService.visuals.phylogenetic.tree.data.toNewick(false)).to.not.equal(initialTreeNewick);
      });
    });
  };

  const showFloatingNodeColorTable = (): void => {
    cy.get('#node-color-table-row')
      .contains('.p-togglebutton-label', 'Show')
      .click({ force: true });
    cy.window().its('commonService.visuals.microbeTrace.SelectedNodeColorTableTypesVariable').should('equal', 'Show');
  };

  /**
   * This block runs before each test. It loads the application,
   * continues with the sample dataset, and navigates to the view.
   */
  beforeEach(() => {
    visitAppAndAcceptEula({ skipDemoSession: false, dismissWelcomeOverlay: true });
    
    // Open the "View" menu and click on "Phylogenetic Tree"
    cy.contains('button', 'View').click();
    cy.contains('button[mat-menu-item]', 'Phylogenetic Tree').click();
    
    // Wait for the tree container to be visible, indicating the view has loaded
    cy.get(selectors.treeContainer, { timeout: 15000 }).should('be.visible');
  });

  context('Global Settings', () => {
    it('should update node color to all green nodes', () => {
      cy.openGlobalSettings();

      cy.get('#node-color-variable').click()
      cy.get('li[role="option"]').contains('None').click()
      cy.wait(100);
      cy.get('#node-color').invoke('val', '#00ff00').trigger('change');

      cy.wait(100);
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle').first().should('have.css', 'fill', 'rgb(0, 255, 0)');
      cy.closeGlobalSettings();
    })

    it('should update color by to lineage and then change one of the colors', () => {
      cy.openGlobalSettings();

      cy.get('#node-color-variable').click()
      cy.get('li[role="option"]').contains('Lineage').click()

      cy.wait(100);
      cy.closeGlobalSettings();

      cy.get('#key-tables-node-table td input').first().invoke('val', '#777777').trigger('input').trigger('change');  // invoke('val', 24).trigger('input').trigger('change');
      cy.get(selectors.treeSvg)
        .find('g.tidytree-node-leaf circle[title="MZ797519"]')
        .should('have.css', 'fill', 'rgb(119, 119, 119)');

      cy.wait(100);
    })

    it('should apply color table node transparency to leaf nodes', () => {
      const alpha = 0.35;

      cy.openGlobalSettings();
      cy.get('#node-color-variable').click()
      cy.get('li[role="option"]').contains('Lineage').click()
      showFloatingNodeColorTable();
      cy.get('#node-color-table td input', { timeout: 10000 }).should('exist');
      cy.get('#node-color-table tr').eq(1).find('.transparency-symbol').click({ force: true });
      cy.get('#color-transparency').invoke('val', alpha).trigger('change');
      cy.window().its('commonService.session.style.nodeAlphas.0').should('equal', alpha);
      cy.closeGlobalSettings();

      cy.get(selectors.treeSvg)
        .find('g.tidytree-node-leaf circle[title="MZ797519"]')
        .should(($circle) => {
          expect(parseFloat($circle.css('fill-opacity'))).to.be.closeTo(alpha, 0.01);
        });
    })

    it('should set node color variable to cluster, then update link threshold to update node color', () => {
      cy.openGlobalSettings();
      cy.get('#node-color-variable').click()
      cy.get('li[role="option"]').contains('Cluster').click()
      cy.get('#node-color-scale-mode').click()
      cy.get('li[role="option"]').contains('Categorical').click()

      cy.get(selectors.treeSvg)
        .find('g.tidytree-node-leaf circle[title="MZ740979"]')
        .as('cluster2_node1');
      cy.get(selectors.treeSvg)
        .find('g.tidytree-node-leaf circle[title="MZ787305"]')
        .as('cluster2_node2');

      cy.get('@cluster2_node1').should('have.css', 'fill', 'rgb(183, 50, 204)');
      cy.get('@cluster2_node2').should('have.css', 'fill', 'rgb(183, 50, 204)');

      cy.contains('#global-settings-modal .nav-link', 'Filtering').click();
      for (let i = 0; i < 6; i++) {
        cy.get('#link-threshold').type('{uparrow}');
      }
      cy.wait(2000);
      cy.window().then((win: any) => { expect(win.commonService.session.style.widgets["link-threshold"]).to.eq(22)})
      cy.get('@cluster2_node1').should('have.css', 'fill', 'rgb(242, 32, 32)');
      cy.get('@cluster2_node2').should('have.css', 'fill', 'rgb(242, 32, 32)');

      for (let i = 0; i < 8; i++) {
        cy.get('#link-threshold').type('{downarrow}');
      }
      cy.wait(2000);
      cy.window().then((win: any) => { expect(win.commonService.session.style.widgets["link-threshold"]).to.eq(14)})
      cy.get('@cluster2_node1').should('have.css', 'fill', 'rgb(244, 122, 34)');
      cy.get('@cluster2_node2').should('have.css', 'fill', 'rgb(244, 122, 34)');
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle[title="MZ744285"]').should('have.css', 'fill', 'rgb(183, 50, 204)')
    })

    it('should load style file', () => {
      cy.openGlobalSettings();

      cy.contains('#global-settings-modal .nav-link', 'Styling').click();
      cy.get('#apply-style').should('exist');
      cy.attach_files('#apply-style', ['Cypress_Test_Style.style'], ['application/json']);
      cy.wait(1000)
      cy.contains('#global-settings-modal .nav-link', 'Styling').click();
      cy.get('#node-color-variable .p-select-label').should('contain', 'Profession');
      cy.closeGlobalSettings();

      cy.window().its('commonService.session.style.widgets').should(widgets => {
        expect(widgets['node-color-variable']).to.equal('Profession');
        // updated tree-layout to circular, tree mode to smooth, and tree-leaf-size to 12
        expect(widgets['tree-layout-circular']).to.equal(true);
        expect(widgets['tree-layout-horizontal']).to.equal(false);
        expect(widgets['tree-mode-smooth']).to.equal(true);
        expect(widgets['tree-mode-square']).to.equal(false);
        expect(widgets['tree-type']).to.equal('dendrogram')
        expect(widgets['tree-leaf-node-radius-variable']).to.equal('degree');
        expect(widgets['tree-branch-distances-hide']).to.equal(false);
        expect(widgets['tree-branch-distance-size']).to.equal(8);
      });
      cy.window().its('commonService.visuals.phylogenetic').should(tree => {
        expect(tree.SelectedTreeLayoutVariable).to.equal('circular');
        expect(tree.SelectedTreeModeVariable).to.equal('smooth');
        expect(tree.SelectedTreeTypeVariable).to.equal('dendrogram')
        expect(tree.SelectedLeafNodeSizeVariable).to.equal('degree');
        expect(tree.SelectedBranchDistanceShowVariable).to.equal(true);
        expect(tree.SelectedBranchDistanceSizeVariable).to.equal(8);
      })

      // node color and size
      cy.get(selectors.treeSvg)
        .find('g.tidytree-node-leaf circle')
        .first()
        .should('have.css', 'fill', 'rgb(242, 32, 32)')
        .invoke('attr', 'r')
        .then(value => {
          const radius = Number.parseFloat(value || '');
          expect(radius).to.be.closeTo(8.333, 0.01);
        });

      // node distance and font size
      cy.get(selectors.treeSvg)
        .find('g.tidytree-link text')
        .first()
        .should('have.css', 'font-size', '8px')
        .should('have.css', 'opacity', '1')

      // Layout, Mode, and Type
      cy.get(selectors.treeSvg)
        .find('g.tidytree-link path')
        .first()
        .invoke('attr', 'd')
        .should('include', 'C')
    })
  })

  context('Export', () => {
    beforeEach(() => {
      // Open the settings pane
      cy.get('#tool-btn-container-phylo a[title="Export Screen"]').click();
      
      // Verify it's open by finding the title anywhere on the page. This is robust.
      cy.contains('.p-dialog-title', 'Export Phylogenetic Tree').should('be.visible');
    });

    it('should change name and export the image (as png)', () => {
      cy.get('#tree-image-filename').invoke('val', 'cypress_tree_test').trigger('input').trigger('change');
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeImageFilenameVariable').should('equal', 'cypress_tree_test');

      cy.get('#export-tree').click();
      cy.wait(5000);
      cy.readFile('cypress/downloads/cypress_tree_test.png').should('exist')
    })

    it('should change name and export the image (as svg)', () => {
      cy.get('#tree-image-filename').invoke('val', 'cypress_tree_test').trigger('input').trigger('change');
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeImageFilenameVariable').should('equal', 'cypress_tree_test');

      cy.window().its('commonService.visuals.phylogenetic.SelectedNetworkExportFileTypeListVariable').should('equal', 'png');
      cy.get('#network-export-filetype').click();
      cy.contains('li[role="option"]', 'svg').click();
      cy.window().its('commonService.visuals.phylogenetic.SelectedNetworkExportFileTypeListVariable').should('equal', 'svg');
      cy.get('#export-tree').click();
      cy.wait(1000);
      cy.readFile('cypress/downloads/cypress_tree_test.svg').should('exist')
    })

    it('should change name and export newick string', () => {
      cy.contains('.p-dialog-title', 'Export Phylogenetic Tree').parents('.p-dialog').contains('Newick').click()
      cy.get('#newick-string-filename').invoke('val', 'cypress_tree_test_nwk').trigger('input').trigger('change');
      cy.window().its('commonService.visuals.phylogenetic.SelectedNewickStringFilenameVariable').should('equal', 'cypress_tree_test_nwk');

      cy.get('#export-newick').click();
      cy.wait(1000);
      cy.window().its('commonService.session.data.newickString').then(expectedString => {
        cy.readFile('cypress/downloads/cypress_tree_test_nwk.txt').should('equal', expectedString);
      });
    })
  })

  /**
   * Test suite for toolbar and settings pane interactions.
   */
  context('Settings and Interactions', () => {
    beforeEach(() => {
      // Open the settings pane
      cy.get(selectors.settingsBtn).click();
      
      // Verify it's open by finding the title anywhere on the page. This is robust.
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings').should('be.visible');
    });

    it('should open and close the settings pane', () => {
      
      // ✅ FINAL FIX: Find the title, traverse up to the '.p-dialog' container,
      // then find and click the close button inside it.
      cy.closeSettingsPane('Phylogenetic Tree Settings');
    });

    it('should change the tree layout to vertical', () => {
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeLayoutVariable').should('equal', 'horizontal');
      
      // Use the robust method to find the dialog container
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');

      // Perform actions within the found container
      cy.get('@dialogContainer').contains('p-accordion-panel', 'Layout').click();
      cy.get('@dialogContainer').find(selectors.layoutDropdown).click();
      cy.contains('li[role="option"]', 'Vertical').click();
      cy.closeSettingsPane('Phylogenetic Tree Settings');
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeLayoutVariable').should('equal', 'vertical');
      cy.get(selectors.treeSvg).find('g.tidytree-link path').first().invoke('attr', 'd').should('match', /^M.+ H .+ V .+/)
    });

    it('should change the tree layout to circular', () => {
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeLayoutVariable').should('equal', 'horizontal');
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');
      cy.get('@dialogContainer').contains('p-accordion-panel', 'Layout').click();
      cy.get('@dialogContainer').find(selectors.layoutDropdown).click();
      cy.contains('li[role="option"]', 'Circular').click();
      cy.closeSettingsPane('Phylogenetic Tree Settings');
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeLayoutVariable').should('equal', 'circular');
      cy.get(selectors.treeSvg).find('g.tidytree-link path').first().invoke('attr', 'd').should('match', /^M0,0A.+L.+/)
    });

    it('should change the tree mode to smooth', () => {
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeModeVariable').should('equal', 'square');
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');
      cy.get('@dialogContainer').contains('p-accordion-panel', 'Mode').click();
      cy.get('@dialogContainer').find('#tree-mode').click();
      cy.contains('li[role="option"]', 'Smooth').click();
      cy.closeSettingsPane('Phylogenetic Tree Settings');
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeModeVariable').should('equal', 'smooth');
      cy.get(selectors.treeSvg).find('g.tidytree-link path').first().invoke('attr', 'd').should('include', 'C')
    });

    it('should change the tree mode to straight', () => {
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeModeVariable').should('equal', 'square');
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');
      cy.get('@dialogContainer').contains('p-accordion-panel', 'Mode').click();
      cy.get('@dialogContainer').find('#tree-mode').click();
      cy.contains('li[role="option"]', 'Straight').click();
      cy.closeSettingsPane('Phylogenetic Tree Settings');
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeModeVariable').should('equal', 'straight');
      cy.get(selectors.treeSvg).find('g.tidytree-link path').first().invoke('attr', 'd').should('include', ' L ')
    });

    it('should change the tree type to Unweighted (Tree)', () => {
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeTypeVariable').should('equal', 'weighted');
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');
      cy.get('@dialogContainer').contains('p-accordion-panel', 'Type').click();
      cy.get('@dialogContainer').find('#tree-type').click();
      cy.contains('li[role="option"]', 'Unweighted (Tree)').click();
      cy.closeSettingsPane('Phylogenetic Tree Settings');
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeTypeVariable').should('equal', 'tree');
      cy.get(selectors.treeSvg).find('g.tidytree-link path').first().invoke('attr', 'd').should('match', /^M.+ V .+ H .+/)
    });

    it('should change the tree type to Dendrogram', () => {
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeTypeVariable').should('equal', 'weighted');
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');
      cy.get('@dialogContainer').contains('p-accordion-panel', 'Type').click();
      cy.get('@dialogContainer').find('#tree-type').click();
      cy.contains('li[role="option"]', 'Dendrogram').click();
      cy.closeSettingsPane('Phylogenetic Tree Settings');
      cy.window().its('commonService.visuals.phylogenetic.SelectedTreeTypeVariable').should('equal', 'dendrogram');
      cy.get(selectors.treeSvg).find('g.tidytree-link path').first().invoke('attr', 'd').should('match', /^M.+ V .+ H .+/)
    });
  
    it('should toggle leaf labels on and off', () => {
      // Use the robust method to find the dialog container
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');

      // Navigate to the correct settings tab
      cy.get('@dialogContainer').contains('Leaves').click();
      cy.get('@dialogContainer').contains('Labels and Tooltips').click();
    
      // Assert initial state and interact with elements
      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafLabelShowVariable').should('be.true');
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf text').first().should('be.visible');
      
      cy.get('@dialogContainer').find(selectors.leafLabelsToggle).contains('Hide').click();
      
      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafLabelShowVariable').should('be.false');
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf text').first().should('not.be.visible');
    
      cy.get('@dialogContainer').find(selectors.leafLabelsToggle).contains('Show').click();
    
      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafLabelShowVariable').should('be.true');
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf text').first().should('be.visible');
    });

    it('should change leaf label to Lineage and increase size', () => {
      // Use the robust method to find the dialog container
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');

      // Navigate to the correct settings tab
      cy.get('@dialogContainer').contains('Leaves').click();
      cy.get('@dialogContainer').contains('Labels and Tooltips').click();
    
      // Assert initial state and interact with elements
      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafLabelVariable').should('equal', '_id');
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf text').first().should('have.text', 'MZ798055');
      
      cy.get('@dialogContainer').find('#leaf-label-variable').click();
      cy.contains('li[role="option"]', 'Lineage').click();
      
      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafLabelVariable').should('equal', 'Lineage');
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf text').first().should('have.text', 'B.1.617.2');
    
      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafLabelSizeVariable').should('equal', 12);
      cy.get('@dialogContainer').find('#leaf-label-size').invoke('val', 24).trigger('input').trigger('change');
      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafLabelSizeVariable').should('equal', 24);
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf text').first().should('have.css', 'font-size', '24px');    
    });

    it('should toggle on/off leaf tooltip', () => {
      // Use the robust method to find the dialog container
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');

      // Navigate to the correct settings tab
      cy.get('@dialogContainer').contains('Leaves').click();
      cy.get('@dialogContainer').contains('Labels and Tooltips').click();

      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafTooltipShowVariable').should('be.true');

      cy.get('@dialogContainer').find('#leaf-tooltip-visibility').contains('Hide').click();

      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafTooltipShowVariable').should('be.false');
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle').first().trigger('mouseenter', {force: true});
      cy.get('#phyloTooltip').should('not.be.visible');
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle').first().trigger('mouseout', {force: true});
      cy.wait(200);
      cy.get('#phyloTooltip').should('not.be.visible');

      cy.get('@dialogContainer').find('#leaf-tooltip-visibility').contains('Show').click();

      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafTooltipShowVariable').should('be.true');
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle').first().trigger('mouseenter', {force: true});
      cy.get('#phyloTooltip').should('be.visible');
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle').first().trigger('mouseout', {force: true});
      cy.wait(200);
      cy.get('#phyloTooltip').should('not.be.visible');
    });

    it('should change leaf tooltip variable', () => {
      // Use the robust method to find the dialog container
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');

      // Navigate to the correct settings tab
      cy.get('@dialogContainer').contains('Leaves').click();
      cy.get('@dialogContainer').contains('Labels and Tooltips').click();
    
      // // Assert initial state and interact with elements
      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafTooltipVariable').should('equal', '_id');
      
      cy.get('@dialogContainer').find('#leaf-tooltip-variable').click();
      cy.contains('li[role="option"]', 'Lineage').click();
      
      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafTooltipVariable').should('equal', 'Lineage');
      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafTooltipShowVariable').should('be.true');

      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle').first().trigger('mouseenter', {force: true});
      cy.get('#phyloTooltip').should('be.visible').should('have.text', 'B.1.617.2');

      cy.closeSettingsPane('Phylogenetic Tree Settings');
    });

    it('should toggle leaf nodes', () => {
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');

      // Navigate to the correct settings tab
      cy.get('@dialogContainer').contains('Leaves').click();
      cy.get('@dialogContainer').contains('Leaf Size').click();

      cy.get('@dialogContainer').contains('Show Leaf Nodes').parent().as('showHideLeafNodes')
      cy.get('@showHideLeafNodes').contains('Hide').click();
      // check variable

      cy.get(selectors.treeSvg)
        .find('g.tidytree-node-leaf circle')
        .first()
        .should('have.css', 'opacity', '0')

      cy.get('@showHideLeafNodes').contains('p-togglebutton', 'Show').click();

      cy.get(selectors.treeSvg)
        .find('g.tidytree-node-leaf circle')
        .first()
        .should('have.css', 'opacity', '1')
      
      cy.closeSettingsPane('Phylogenetic Tree Settings');
    })

    it('should select a node by clicking on it', () => {
      cy.closeSettingsPane('Phylogenetic Tree Settings');

      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle').first().trigger('click', {force: true}).should('have.css', 'stroke', 'rgb(255, 131, 0)')
      cy.window().then((win: any) => { 
        let node = win.commonService.getVisibleNodes().find(n => n._id == 'MZ798055')
        expect(node).to.not.be.null;
        expect(node.selected).to.be.true;
      }) 
    })

    it('should change leaf size variable and update min and max size', () => {
      // Use the robust method to find the dialog container
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');

      // Navigate to the correct settings tab
      cy.get('@dialogContainer').contains('Leaves').click();
      cy.get('@dialogContainer').contains('Leaf Size').click();

      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle').first().should('have.attr', 'r', 5);
      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafNodeSizeVariable').should('equal', 'None');
      cy.get('@dialogContainer').find('#leaf-size-var').click();
      cy.contains('li[role="option"]', 'Degree').click();

      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle').first().invoke('attr', 'r').then(r => {expect(Number(r)).to.be.closeTo(8.33334, 0.001)});

      cy.window().its('commonService.visuals.phylogenetic.minNodeWidth').should('equal', 5);
      cy.get('@dialogContainer').find('#leaf-size-min').invoke('val', 10).trigger('input').trigger('change');
      cy.window().its('commonService.visuals.phylogenetic.minNodeWidth').should('equal', 10);
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle').first().invoke('attr', 'r').then(r => {expect(Number(r)).to.be.closeTo(11.66666, 0.001)});

      cy.window().its('commonService.visuals.phylogenetic.maxNodeWidth').should('equal', 15);
      cy.get('@dialogContainer').find('#leaf-size-max').invoke('val', 30).trigger('input').trigger('change');
      cy.window().its('commonService.visuals.phylogenetic.maxNodeWidth').should('equal', 30);
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle').first().invoke('attr', 'r').then(r => {expect(Number(r)).to.be.closeTo(16.66666, 0.001)});
    })

    it('should change leaf size', () => {
      // Use the robust method to find the dialog container
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');

      // Navigate to the correct settings tab
      cy.get('@dialogContainer').contains('Leaves').click();
      cy.get('@dialogContainer').contains('Leaf Size').click();

      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafNodeSize').should('equal', 5);
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle').first().invoke('attr', 'r').should('equal', '5')
      cy.get('@dialogContainer').find('#leaf-size').invoke('val', 20).trigger('input').trigger('change');
      cy.window().its('commonService.visuals.phylogenetic.SelectedLeafNodeSize').should('equal', 20);
      cy.get(selectors.treeSvg).find('g.tidytree-node-leaf circle').first().invoke('attr', 'r').should('equal', '20')
    })

    it('should show branch labels and change branch label size', () => {
      // Use the robust method to find the dialog container
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');

      // Navigate to the correct settings tab
      cy.get('@dialogContainer').contains('Branches').click();
      cy.get('@dialogContainer').contains('Branch Labels').click();

      cy.window().its('commonService.visuals.phylogenetic.SelectedBranchDistanceShowVariable').should('be.false');
      cy.get(selectors.treeSvg).find('g.tidytree-link text').first().should('have.css', 'opacity', '0')
      cy.get('@dialogContainer').find('#branch-distance-visibility').contains('Show').click();
      cy.window().its('commonService.visuals.phylogenetic.SelectedBranchDistanceShowVariable').should('be.true');
      cy.get(selectors.treeSvg).find('g.tidytree-link text').first().should('have.css', 'opacity', '1')

      cy.window().its('commonService.visuals.phylogenetic.SelectedBranchDistanceSizeVariable').should('equal', 12);
      cy.get(selectors.treeSvg).find('g.tidytree-link text').first().should('have.css', 'font-size', '12px')
      cy.get('@dialogContainer').find('#link-size').invoke('val', 16).trigger('input').trigger('change');
      cy.window().its('commonService.visuals.phylogenetic.SelectedBranchDistanceSizeVariable').should('equal', 16);
      cy.get(selectors.treeSvg).find('g.tidytree-link text').first().should('have.css', 'font-size', '16px')
    })

    it('should show branch nodes, update branch node size, and update branch size', () => {
      // Use the robust method to find the dialog container
      cy.contains('.p-dialog-title', 'Phylogenetic Tree Settings')
        .parents('.p-dialog').as('dialogContainer');

      // Navigate to the correct settings tab
      cy.get('@dialogContainer').contains('Branches').click();
      cy.get('@dialogContainer').contains('Branch Nodes').click();

      cy.window().its('commonService.visuals.phylogenetic.SelectedBranchNodeShowVariable').should('be.false');
      cy.get('@dialogContainer').find('#branch-node-visibility').contains('Show').click();
      cy.window().its('commonService.visuals.phylogenetic.SelectedBranchNodeShowVariable').should('be.true');
      cy.get(selectors.treeSvg).find('g.tidytree-node-internal circle').first().should('have.css', 'opacity', '1')

      cy.window().its('commonService.visuals.phylogenetic.SelectedBranchNodeSizeVariable').should('equal', 5);
      cy.get('@dialogContainer').find('#branch-node-size').invoke('val', 8).trigger('input').trigger('change');
      cy.window().its('commonService.visuals.phylogenetic.SelectedBranchNodeSizeVariable').should('equal', 8);
      cy.get(selectors.treeSvg).find('g.tidytree-node-internal circle').first().should('have.attr', 'r', '8')

      cy.get('@dialogContainer').contains('Branch Nodes').click();
      cy.get('@dialogContainer').contains('Branch Labels and Size').click();
      cy.window().its('commonService.visuals.phylogenetic.SelectedBranchSizeVariable').should('equal', 3); // Error here
      cy.get('@dialogContainer').find('#branch-size').invoke('val', 7).trigger('input').trigger('change');
      cy.window().its('commonService.visuals.phylogenetic.SelectedBranchSizeVariable').should('equal', 7);
      cy.get(selectors.treeSvg).find('g.tidytree-link path').first().should('have.css', 'stroke-width', '7px')
    })    
    
    it('should root tree on a branch', () => { 
      cy.closeSettingsPane('Phylogenetic Tree Settings');
      captureInitialTreeState();
      assertRestoreButtonState(false);
      cy.get(selectors.treeSvg).find('g.tidytree-link path').eq(42).invoke('attr', 'd').as('initialBranchPath')
      cy.get(selectors.treeSvg).find('g.tidytree-node-internal circle').eq(21).trigger('contextmenu');
      cy.get('#reroot').click()
      cy.get('@initialBranchPath').then(initialBranchPath => {
        cy.get(selectors.treeSvg).find('g.tidytree-link path').eq(37).invoke('attr', 'd').should('not.equal', initialBranchPath)
      });
      assertTreeDiffersFromInitialNewick();
      assertRestoreButtonState(true);
      cy.get(selectors.restoreTreeBtn).click();
      assertTreeMatchesInitialNewick();
      assertRestoreButtonState(false);
    })

    it('should rotate tree at a branch', () => { 
      cy.closeSettingsPane('Phylogenetic Tree Settings');
      captureInitialTreeState();
      assertRestoreButtonState(false);
      cy.get(selectors.treeSvg).find('g.tidytree-node-internal circle').eq(21).trigger('contextmenu');
      cy.get('#rotate').click()
      assertTreeDiffersFromInitialNewick();
      assertRestoreButtonState(true);
      cy.get(selectors.restoreTreeBtn).click();
      assertTreeMatchesInitialNewick();
      assertRestoreButtonState(false);
    })

    it('should flip tree at a branch', () => { 
      cy.closeSettingsPane('Phylogenetic Tree Settings');
      captureInitialTreeState();
      assertRestoreButtonState(false);
      cy.get(selectors.treeSvg).find('g.tidytree-node-internal circle').eq(21).trigger('contextmenu');
      cy.get('#flip').click()
      assertTreeDiffersFromInitialNewick();
      assertRestoreButtonState(true);
      cy.get(selectors.restoreTreeBtn).click();
      assertTreeMatchesInitialNewick();
      assertRestoreButtonState(false);
    })

    it('should create a subtree and then revert back', () => {
      cy.closeSettingsPane('Phylogenetic Tree Settings');
      captureInitialTreeState();
      assertRestoreButtonState(false);

      cy.get(selectors.treeSvg).find('g.tidytree-node-internal circle').eq(21).trigger('contextmenu');
      cy.get('#view-subtree').should('be.visible').click();

      assertTreeDiffersFromInitialNewick();
      cy.get('@initialLeafCount').then(initialLeafCount => {
        cy.window().then((win: any) => {
          const subtreeLeafCount = win.commonService.visuals.phylogenetic.tree.data.getLeaves().length;
          expect(subtreeLeafCount).to.be.lessThan(initialLeafCount as number);
        });
      });
      assertRestoreButtonState(true);

      cy.get(selectors.restoreTreeBtn).click();
      assertTreeMatchesInitialNewick();
      cy.get('@initialLeafCount').then(initialLeafCount => {
        cy.window().then((win: any) => {
          expect(win.commonService.visuals.phylogenetic.tree.data.getLeaves().length).to.equal(initialLeafCount);
        });
      });
      assertRestoreButtonState(false);
    })
  });
});

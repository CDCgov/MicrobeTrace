// cypress/e2e/ingestion/files-ui.cy.ts
/// <reference types="cypress" />

import { byTestId, testIds } from '../../support/selectors';
import { continuePastMissingNodeCoverageWarning } from '../../support/journey-helpers';

describe('File Handling and Processing', () => {
  const nodeFile = 'AngularTesting_nodelist_withseqs_TN93_BS.csv';
  const compatibleNodeFile = 'AngularTesting_nodes_Map.csv';
  const linkFile = 'AngularTesting_Epi_linklist_BS.csv';
  const additionalNodeFile = compatibleNodeFile;
  const geoJSONLocationFile = 'map-node-locations.geojson';
  const coverageNodeFile = 'missing-node-coverage-nodes.csv';
  const coverageLinkFile = 'missing-node-coverage-links.csv';
  const matchedCoverageNodeFile = 'missing-node-coverage-matched-nodes.csv';
  const matchedCoverageLinkFile = 'missing-node-coverage-matched-links.csv';
  const extraCoverageNodeFile = 'missing-node-coverage-extra-node.csv';
  const loadNodeFile = () => cy.loadFiles([{ name: nodeFile, datatype: 'node' }]);

  beforeEach(() => {
    cy.visit('/?skipEula=1&skipDemoSession=1');
    cy.get('#fileDropRef', { timeout: 15000 }).should('exist');
  });

  it('keeps welcome overlay actions reachable on short screens', () => {
    cy.viewport(320, 240);

    cy.get('#add-data-container', { timeout: 10000 }).should(($container) => {
      expect(Number($container.css('opacity'))).to.be.greaterThan(0.9);
    });

    cy.get('#overlay')
      .should('be.visible')
      .then(($overlay) => {
        const overlay = $overlay[0] as HTMLElement;

        expect(overlay.scrollHeight).to.be.greaterThan(overlay.clientHeight);
      });

    cy.get('#overlay')
      .scrollTo('bottom')
      .should(($overlay) => {
        expect(($overlay[0] as HTMLElement).scrollTop).to.be.greaterThan(0);
      });

    cy.contains('a', 'Visit MicrobeTrace Classic').should('be.visible');
    cy.get(byTestId(testIds.appSampleDatasetButton)).should('be.visible');
  });

  it('keeps startup overlay above key table dialogs', () => {
    cy.get('#overlay').should('be.visible');

    cy.get('#global-settings-node-color-table').should(($tableDialog) => {
      const overlayZIndex = Number(Cypress.$('#overlay').css('z-index'));
      const tableZIndex = Number($tableDialog.css('z-index'));

      expect(tableZIndex, 'node color table z-index').to.be.lessThan(overlayZIndex);
    });
  });

  it('uploads multiple files and then sets the datatype and the fields', () => {
    // mostly an example of this function
    cy.loadFiles([
      {name: 'AngularTesting_DistanceMatrix_TN93_BS.xlsx', datatype: 'matrix'},
      {name: 'AngularTesting_seqs_TN93_BS.fasta', datatype: 'fasta'},
      {name: 'AngularTesting_nodes_Map.csv', datatype: 'node', field1: 'seq', field2: '_id'}
    ])
  })

  it('uploads a single node list, auto-configures it, and enables launch', () => {
    loadNodeFile();

    // Assert the file row is visible
    cy.contains('#file-table .file-table-row', nodeFile).should('be.visible');
    cy.get('#file-prompt').should('not.exist');
    cy.get('#launch').should('not.be.disabled');

    // Assert file type is auto-detected as "Node"
    cy.contains('.file-table-row', nodeFile).find('input[data-type="node"]').should('be.checked');

    // Use attribute selector to handle special characters in the ID
    cy.get(`[id="file-${nodeFile}-field-1"]`).should('have.value', '_id');
    cy.get(`[id="file-${nodeFile}-field-2"]`).should('have.value', 'seq');
  });

  it('renders quote-bearing file names as text and keeps file controls functional', () => {
    const unsafeFileName = 'Nodes" autofocus onfocus="window.__mtInjected=true".csv';
    const csvContents = '_id,seq\nA,AAAA\nB,CCCC\n';

    cy.get('#fileDropRef').then(($input) => {
      const input = $input.get(0) as HTMLInputElement;
      const win = input.ownerDocument.defaultView as Window & typeof globalThis & { __mtInjected?: boolean };
      const data = new win.DataTransfer();
      const file = new win.File([csvContents], unsafeFileName, { type: 'text/csv' });

      win.__mtInjected = false;
      data.items.add(file);
      input.files = data.files;
      input.dispatchEvent(new win.Event('change', { bubbles: true }));
    });

    cy.contains('#file-table .file-table-row', unsafeFileName, { timeout: 20000 })
      .as('unsafeFileRow')
      .should('be.visible');
    cy.get('@unsafeFileRow')
      .find('.file-name > span.p-1')
      .should('have.text', unsafeFileName);
    cy.get('@unsafeFileRow').find('[autofocus]').should('not.exist');
    cy.get('@unsafeFileRow').find('[onfocus]').should('not.exist');
    cy.get('@unsafeFileRow').find('input[type="radio"]').should(($radios) => {
      expect(
        [...$radios].map((radio) => radio.getAttribute('data-type')),
        'available file types',
      ).to.deep.equal([
        'link',
        'node',
        'allele',
        'matrix',
        'fasta',
        'maple',
        'newick',
        'auspice',
        'geojson',
        'network',
      ]);
    });
    cy.window().its('__mtInjected').should('equal', false);

    cy.get('@unsafeFileRow').find('input[data-type="node"]').should('be.checked');
    cy.get('@unsafeFileRow').find('input[data-type="link"]').click({ force: true });
    cy.get('@unsafeFileRow').find('select').eq(0).select('seq', { force: true });

    cy.window().then((win: any) => {
      const file = win.commonService.session.files.find((sessionFile: any) => sessionFile.name === unsafeFileName);
      expect(file.format).to.equal('link');
      expect(file.field1).to.equal('seq');
      expect(file.field2).to.equal('seq');
    });
  });

  it('keeps quotes in uploaded file names from creating HTML attributes', () => {
    const quotedFileName = `nodes' data-single='true" data-double="true.csv`;

    cy.get('#fileDropRef').selectFile({
      contents: Cypress.Buffer.from('_id,seq\nsample-1,ACTG'),
      fileName: quotedFileName,
      mimeType: 'text/csv',
    }, { force: true });

    cy.contains('#file-table .file-table-row', quotedFileName, { timeout: 20000 })
      .should('be.visible')
      .then(($row) => {
        const mappingColumns = $row.find('select').closest('.col-4');
        const firstLabel = mappingColumns.eq(0).find('label').get(0) as HTMLLabelElement;
        const firstSelect = mappingColumns.eq(0).find('select').get(0) as HTMLSelectElement;

        expect(mappingColumns).to.have.length(3);
        expect(firstLabel.htmlFor).to.equal(`file-${quotedFileName}-field-1`);
        expect(firstSelect.id).to.equal(`file-${quotedFileName}-field-1`);
        expect($row.find('[data-single], [data-double]')).to.have.length(0);
      });
  });

  it('renders untrusted CSV headers as option text without executing them', () => {
    const fileName = 'csv-header-xss.csv';
    const unsafeHeader = 'x" class="fa-spin" onanimationstart="window.__mtHeaderInjected=true" y="';
    const csvContents = `source,target,${unsafeHeader}\nA,B,1\nB,C,2\n`;

    cy.window().then((win: Window & typeof globalThis & { __mtHeaderInjected?: boolean }) => {
      win.__mtHeaderInjected = false;
    });

    cy.get('#fileDropRef').selectFile({
      contents: Cypress.Buffer.from(csvContents),
      fileName,
      mimeType: 'text/csv',
    }, { force: true });

    cy.contains('#file-table .file-table-row', fileName, { timeout: 20000 })
      .should('be.visible')
      .find('select')
      .first()
      .find('option')
      .then(($options) => {
        const option = Array.from($options).find(item => item.value === unsafeHeader);

        expect(option, 'CSV header option').to.exist;
        expect(option?.getAttribute('class')).to.equal(null);
        expect(option?.getAttribute('onanimationstart')).to.equal(null);
        expect(option?.textContent?.toLowerCase()).to.contain('onanimationstart');
      });

    cy.get('#file-table .file-table-row [onanimationstart]').should('not.exist');
    cy.window().its('__mtHeaderInjected').should('equal', false);
  });

  it('uploads via the welcome overlay input and launches without hitting the error boundary', () => {
    cy.attach_files('#fileDropRef', [nodeFile, linkFile]);

    cy.get('#overlay', { timeout: 15000 }).should('not.be.visible');
    cy.contains('#file-table .file-table-row', nodeFile, { timeout: 20000 }).should('be.visible');
    cy.contains('#file-table .file-table-row', linkFile, { timeout: 20000 }).should('be.visible');
    cy.get('.runtime-error-banner').should('not.exist');
    cy.get('#launch').should('not.be.disabled').click({ force: true });
    continuePastMissingNodeCoverageWarning();
    cy.get('.lm_tab.lm_active', { timeout: 20000 }).should('contain.text', '2D Network');
  });

  it('updates column mapping labels when file type is changed manually', () => {
    loadNodeFile();

    // Initial state: Node - We re-query the row for each assertion for robustness.
    cy.contains('#file-table .file-table-row', nodeFile)
      .find('label').contains('ID').should('be.visible');
    cy.contains('#file-table .file-table-row', nodeFile)
      .find('label').contains('Sequence').should('be.visible');
    cy.contains('#file-table .file-table-row', nodeFile)
      .find('label:contains("Distance")').parent().should('not.be.visible');

    // Change to Link type
    cy.contains('#file-table .file-table-row', nodeFile)
      .find('input[data-type="link"]').click({ force: true });

    // Assert labels changed
    cy.contains('#file-table .file-table-row', nodeFile)
      .find('label').contains('Source').should('be.visible');
    cy.contains('#file-table .file-table-row', nodeFile)
      .find('label').contains('Target').should('be.visible');
    cy.contains('#file-table .file-table-row', nodeFile)
      .find('label').contains('Distance').should('be.visible');
    cy.contains('#file-table .file-table-row', nodeFile)
      .find('label:contains("Sequence")').should('not.exist');
  });

  it('allows a file to be removed', () => {
    loadNodeFile();

    // Ensure the file row exists
    cy.contains('#file-table .file-table-row', nodeFile).should('be.visible');

    // Click the remove button
    cy.contains('.file-table-row', nodeFile).find('.flaticon-delete-1').click({ force: true });

    // Assert the file row is gone and the prompt is back
    cy.contains('#file-table .file-table-row', nodeFile).should('not.exist');
    cy.get('#file-prompt').should('be.visible');
  });

  it('opens and closes the sequence controls modal', () => {
    loadNodeFile();

    // The p-dialog component exists in the DOM but isn't visible
    cy.get('#sequence-controls-modal').should('not.be.visible');

    // Click button to open sequence controls
    cy.contains('button', 'Sequence Controls').click({ force: true });
    
    // Assert that the dialog content is present after opening.
    cy.get('#sequence-controls-modal').should('contain.text', 'Alignment');

    // Click the "Confirm" button to close it
    cy.get('#sequence-controls-modal').contains('button', 'Confirm').click({ force: true });
    cy.get('#sequence-controls-modal').should('not.be.visible');
  });

  it('loads a reference FASTA and keeps its labels as text', () => {
    const firstLabel = 'Reference "A" & 2 < 4';
    const fileName = 'references.fasta';

    loadNodeFile();
    cy.contains('button', 'Sequence Controls').click();
    cy.get('#sequence-controls-modal').contains('.nav-link', 'Alignment').click();
    cy.get('#sequence-controls-modal').contains(/^Smith-Waterman$/).click();
    cy.get('#sequence-controls-modal').contains('p-accordion-header', 'Reference Source Options').click();
    cy.get('#sequence-controls-modal').contains('p-accordion-header', /^Reference Options$/).click();
    cy.get('#refSeqID').should('contain.text', 'Pol');

    cy.get('#refSeqFileLoad').selectFile({
      contents: Cypress.Buffer.from(`>${firstLabel}\nACGT\n>Reference B\nTGCA\n`),
      fileName,
    }, { force: true });

    cy.get('label[for="refSeqFileLoad"]').should('have.text', fileName);
    cy.get('#refSeqID').should('contain.text', firstLabel).click();
    cy.contains('[role="option"]', firstLabel).should('be.visible');
    cy.window().its('commonService.session.data.reference').should('equal', 'ACGT');
    cy.contains('[role="option"]', 'Reference B').click();
    cy.window().its('commonService.session.data.reference').should('equal', 'TGCA');

    cy.get('#sequence-controls-modal').contains('button', 'Confirm').click();
    cy.get('#launch').click();
    cy.window({ timeout: 30000 }).its('commonService.session.network.isFullyLoaded').should('be.true');
    cy.window().its('commonService.session.data.reference').should('equal', 'TGCA');
  });

  it('opens and closes the file settings modal', () => {
    loadNodeFile();

    // Modal should not be visible initially
    cy.get('#file-settings-pane').should('not.be.visible');

    // Click the settings icon to open the modal
    cy.get(byTestId(testIds.filesSettingsButton)).click({ force: true });
    cy.get('#file-settings-pane').should('contain.text', 'Distance Metric');

    // **FIX**: Target the clickable button, not the inner icon span
    cy.get('#file-settings-pane').find('button.p-dialog-close-button').click({ force: true });
    
    cy.get('#file-settings-pane').should('not.be.visible');
  });

  it('loads a compressed MicrobeTrace session zip', () => {
    cy.attach_files('#fileDropRef', ['outbreaknorm_session.zip'], ['application/zip']);

    cy.window({ timeout: 20000 })
      .its('commonService.session.data.nodes.length')
      .should('equal', 80);

    cy.window({ timeout: 20000 })
      .its('commonService.session.data.links.length')
      .should('equal', 1078);

    cy.window({ timeout: 20000 })
      .its('commonService.session.layout.content')
      .should((content: any[]) => {
        expect(content.map((item: any) => item.type)).to.deep.equal([
        '2D Network',
        'geo_map',
        'table'
        ]);
      });
  });
  
  
  it('launches a network from separate node and link lists', () => {
    cy.loadFiles([
      { name: nodeFile, datatype: 'node' },
      { name: linkFile, datatype: 'link' },
    ]);

    cy.get('#launch').click({ force: true });
    continuePastMissingNodeCoverageWarning();
    cy.get('.lm_tab.lm_active', { timeout: 20000 }).should('contain.text', '2D Network');

    cy.window().its('commonService.session.data.nodes').should('have.length.greaterThan', 0);
    cy.window().its('commonService.session.data.links').should('have.length.greaterThan', 0);

    // Verify data from both files was merged
    cy.window().then((win) => {
      const node = win.commonService.session.data.nodes.find(n => n._id === 'KF773425');
      expect(node.subtype).to.equal('C');

      const link = win.commonService.session.data.links.find(l => 
        (l.source === 'KF773571' && l.target === 'KF773578')
      );
      expect(link.Contact).to.equal('Bar');
    });
  });

  it('gates launch when imported node and topology identifiers do not match', () => {
    cy.loadFiles([
      { name: coverageNodeFile, datatype: 'node', field1: 'id' },
      { name: coverageLinkFile, datatype: 'link', field1: 'source', field2: 'target' },
    ]);

    cy.get('#launch').click({ force: true });
    cy.get(byTestId(testIds.filesMissingNodeCoverageDialog), { timeout: 10000 })
      .should('be.visible')
      .parents('.p-dialog')
      .as('coverageDialog');

    cy.get('@coverageDialog')
      .find(byTestId(testIds.filesMissingNodeDataSection))
      .should('contain.text', 'Missing node data (1)')
      .and('contain.text', 'D');
    cy.get('@coverageDialog')
      .find(byTestId(testIds.filesMissingLinkInformationSection))
      .should('contain.text', 'Missing link information (1)')
      .and('contain.text', 'C');
    cy.window().then((win: any) => {
      expect(win.commonService.session.network.launched).to.equal(false);
      expect(win.commonService.session.data.nodes).to.have.length(0);
    });

    cy.get('@coverageDialog')
      .find(byTestId(testIds.filesMissingNodeCoverageCancel))
      .click({ force: true });
    cy.get(byTestId(testIds.filesMissingNodeCoverageDialog)).should('not.exist');
    cy.get('.lm_tab.lm_active').should('contain.text', 'Files');
    cy.window().then((win: any) => {
      expect(win.commonService.session.network.launched).to.equal(false);
      expect(win.commonService.session.files.map((file: any) => file.name)).to.include.members([
        coverageNodeFile,
        coverageLinkFile,
      ]);
    });

    cy.get('#launch').click({ force: true });
    cy.get(byTestId(testIds.filesMissingNodeCoverageDialog), { timeout: 10000 })
      .should('be.visible')
      .parents('.p-dialog')
      .find(byTestId(testIds.filesMissingNodeCoverageContinue))
      .click({ force: true });

    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');
    cy.get('.lm_tab.lm_active', { timeout: 20000 }).should('contain.text', '2D Network');
  });

  it('launches without a coverage dialog when explicit topology is absent or fully matched', () => {
    cy.loadFiles([{ name: coverageNodeFile, datatype: 'node', field1: 'id' }]);
    cy.get('#launch').click({ force: true });
    cy.get(byTestId(testIds.filesMissingNodeCoverageDialog)).should('not.exist');
    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');

    cy.visit('/?skipEula=1&skipDemoSession=1');
    cy.get('#fileDropRef', { timeout: 15000 }).should('exist');

    cy.loadFiles([
      { name: matchedCoverageNodeFile, datatype: 'node', field1: 'id' },
      { name: matchedCoverageLinkFile, datatype: 'link', field1: 'source', field2: 'target' },
    ]);
    cy.get('#launch').click({ force: true });
    cy.get(byTestId(testIds.filesMissingNodeCoverageDialog)).should('not.exist');
    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');
  });

  it('cancels an update without replacing the currently processed network', () => {
    cy.loadFiles([
      { name: matchedCoverageNodeFile, datatype: 'node', field1: 'id' },
      { name: matchedCoverageLinkFile, datatype: 'link', field1: 'source', field2: 'target' },
    ]);
    cy.get('#launch').click({ force: true });
    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');

    cy.get(byTestId(testIds.appFileMenuButton)).click({ force: true });
    cy.contains('[role="menuitem"]', 'Add Data').click({ force: true });
    cy.get('.lm_tab.lm_active', { timeout: 20000 }).should('contain.text', 'Files');
    cy.loadFiles([{ name: extraCoverageNodeFile, datatype: 'node', field1: 'id' }]);

    cy.get(byTestId(testIds.filesUpdateButton)).click({ force: true });
    cy.get(byTestId(testIds.filesMissingNodeCoverageDialog), { timeout: 10000 })
      .should('be.visible')
      .parents('.p-dialog')
      .find(byTestId(testIds.filesMissingNodeCoverageCancel))
      .click({ force: true });

    cy.window().then((win: any) => {
      expect(win.commonService.session.network.launched).to.equal(true);
      expect(win.commonService.session.data.nodes.map((node: any) => node._id).sort())
        .to.deep.equal(['A', 'B']);
      expect(win.commonService.session.files.map((file: any) => file.name))
        .to.include(extraCoverageNodeFile);
    });
  });

  it('detects a GeoJSON location file, joins feature centers to nodes, and stores the layer', () => {
    cy.attach_files('#fileDropRef', [nodeFile, geoJSONLocationFile]);

    cy.contains('#file-table .file-table-row', geoJSONLocationFile, { timeout: 20000 })
      .should('be.visible')
      .within(() => {
        cy.contains('label', 'GeoJSON').should('be.visible');
        cy.get('input[data-type="geojson"]').should('be.checked');
        cy.contains('label', 'ID').should('be.visible');
        cy.get(`select[id="file-${geoJSONLocationFile}-field-1"]`).should('have.value', '_id');
        cy.get(`select[id="file-${geoJSONLocationFile}-field-2"]`).parent().should('not.be.visible');
        cy.get(`select[id="file-${geoJSONLocationFile}-field-3"]`).parent().should('not.be.visible');
      });

    cy.get('#launch').should('not.be.disabled').click({ force: true });
    cy.get('.lm_tab.lm_active', { timeout: 20000 }).should('contain.text', '2D Network');

    cy.window().then((win) => {
      const session = win.commonService.session;
      const firstNode = session.data.nodes.find((node: any) => node._id === 'KF773425');
      const secondNode = session.data.nodes.find((node: any) => node._id === 'KF773426');
      const missingNode = session.data.nodes.find((node: any) => node._id === 'missing-node');

      expect(session.data.geoJSON?.type, 'stored GeoJSON layer').to.equal('FeatureCollection');
      expect(session.data.geoJSONLayerName, 'stored GeoJSON layer name').to.equal(geoJSONLocationFile);
      expect(session.style.widgets['map-user-geojson-show'], 'GeoJSON layer hidden until Map View shows it').to.equal(false);
      expect(session.style.widgets['map-field-lat'], 'GeoJSON latitude field selected').to.equal('GeoJSON Latitude');
      expect(session.style.widgets['map-field-lon'], 'GeoJSON longitude field selected').to.equal('GeoJSON Longitude');

      expect(firstNode['GeoJSON Latitude'], 'point latitude').to.equal(8);
      expect(firstNode['GeoJSON Longitude'], 'point longitude').to.equal(12);
      expect(firstNode['GeoJSON Feature ID'], 'point feature id').to.equal('KF773425');
      expect(firstNode.origin, 'point origin').to.include(geoJSONLocationFile);

      expect(secondNode['GeoJSON Latitude'], 'polygon center latitude').to.equal(8);
      expect(secondNode['GeoJSON Longitude'], 'polygon center longitude').to.equal(22);
      expect(secondNode['GeoJSON Feature ID'], 'polygon feature id').to.equal('KF773426');
      expect(missingNode, 'unmatched feature is not converted into a node').to.not.exist;
    });
  });

  it('appends files dropped onto the Files tab after a network has launched', () => {
    cy.loadFiles([
      { name: nodeFile, datatype: 'node' },
      { name: linkFile, datatype: 'link' },
    ]);

    cy.get('#launch').click({ force: true });
    continuePastMissingNodeCoverageWarning();
    cy.get('.lm_tab.lm_active', { timeout: 20000 }).should('contain.text', '2D Network');

    cy.get(byTestId(testIds.appFileMenuButton)).click({ force: true });
    cy.contains('[role="menuitem"]', 'Add Data').click({ force: true });
    cy.get('.lm_tab.lm_active', { timeout: 20000 }).should('contain.text', 'Files');

    cy.get('body', { timeout: 20000 })
      .selectFile(`${Cypress.config('fixturesFolder')}/${additionalNodeFile}`, {
        action: 'drag-drop',
        force: true,
      });

    cy.contains('#file-table .file-table-row', additionalNodeFile, { timeout: 20000 }).should('be.visible');
    cy.get('#launch', { timeout: 20000 }).should('not.be.disabled');

    cy.window().its('commonService.session.files').should((files: any[]) => {
      const fileNames = files.map((file) => file.name);

      expect(files, 'session files').to.have.length(3);
      expect(fileNames).to.include.members([nodeFile, linkFile, additionalNodeFile]);
    });
  });

  it('preserves analysis styling when files are removed and added back', () => {
    const customNodeColor = '#cc3366';

    cy.loadFiles([
      { name: nodeFile, datatype: 'node' },
      { name: linkFile, datatype: 'link' },
    ]);

    cy.get('#launch').click({ force: true });
    continuePastMissingNodeCoverageWarning();
    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');

    cy.window().then((win) => {
      const microbeTrace = win.commonService.visuals.microbeTrace;
      microbeTrace.SelectedNodeColorVariable = customNodeColor;
      microbeTrace.onNodeColorChanged(true);
    });
    cy.window()
      .its('commonService.session.style.widgets.node-color')
      .should('equal', customNodeColor);

    cy.contains('#file-table .file-table-row', linkFile)
      .find('.flaticon-delete-1')
      .click({ force: true });
    cy.contains('#file-table .file-table-row', linkFile).should('not.exist');
    cy.get('#launch').click({ force: true });
    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');
    cy.window()
      .its('commonService.session.style.widgets.node-color')
      .should('equal', customNodeColor);

    cy.loadFiles([{ name: linkFile, datatype: 'link' }]);
    cy.get('#launch').click({ force: true });
    continuePastMissingNodeCoverageWarning();
    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');
    cy.window()
      .its('commonService.session.style.widgets.node-color')
      .should('equal', customNodeColor);
  });

  it('preserves field-backed styling when files are updated without resetting settings', () => {
    const customNodeColor = '#cc3366';
    const shapeVariable = 'subtype';

    cy.loadFiles([
      { name: nodeFile, datatype: 'node' },
      { name: linkFile, datatype: 'link' },
    ]);

    cy.get('#launch').click({ force: true });
    continuePastMissingNodeCoverageWarning();
    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');

    cy.window().then((win) => {
      const microbeTrace = win.commonService.visuals.microbeTrace;
      microbeTrace.SelectedNodeColorVariable = customNodeColor;
      microbeTrace.onNodeColorChanged(true);
      microbeTrace.onNodeShapeByChanged(true, false, shapeVariable);
    });
    cy.window()
      .its('commonService.session.style.widgets.node-color')
      .should('equal', customNodeColor);
    cy.window()
      .its('commonService.session.style.widgets.node-symbol-variable')
      .should('equal', shapeVariable);

    cy.contains('#file-table .file-table-row', nodeFile)
      .find('.flaticon-delete-1')
      .click({ force: true });
    cy.get('#launch').click({ force: true });
    continuePastMissingNodeCoverageWarning();
    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');
    cy.window().then((win) => {
      expect(win.commonService.session.data.nodeFields).not.to.include(shapeVariable);
      expect(win.commonService.session.style.widgets['node-symbol-variable']).to.equal(shapeVariable);
      expect(win.commonService.GlobalSettingsModel.SelectedNodeSymbolVariable).to.equal(shapeVariable);
      expect(win.commonService.session.style.widgets['node-color']).to.equal(customNodeColor);
    });

    cy.loadFiles([{ name: compatibleNodeFile, datatype: 'node', field1: '_id', field2: 'seq' }]);
    cy.get('#launch').should('contain.text', 'Update').click({ force: true });
    continuePastMissingNodeCoverageWarning();
    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');
    cy.window().then((win) => {
      expect(win.commonService.session.data.nodeFields).to.include(shapeVariable);
      expect(win.commonService.session.style.widgets['node-symbol-variable']).to.equal(shapeVariable);
      expect(win.commonService.GlobalSettingsModel.SelectedNodeSymbolVariable).to.equal(shapeVariable);
      expect(win.commonService.session.style.widgets['node-color']).to.equal(customNodeColor);
    });
  });

  it('resets all settings when files are updated with reset settings', () => {
    const customNodeColor = '#cc3366';
    const shapeVariable = 'subtype';

    cy.loadFiles([
      { name: nodeFile, datatype: 'node' },
      { name: linkFile, datatype: 'link' },
    ]);

    cy.get('#launch').click({ force: true });
    continuePastMissingNodeCoverageWarning();
    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');

    cy.window().then((win) => {
      const microbeTrace = win.commonService.visuals.microbeTrace;
      microbeTrace.SelectedNodeColorVariable = customNodeColor;
      microbeTrace.onNodeColorChanged(true);
      microbeTrace.onNodeShapeByChanged(true, false, shapeVariable);
      win.commonService.session.style.widgets['default-distance-metric'] = 'tn93';
      win.commonService.session.style.widgets['link-threshold'] = 0.015;
      win.commonService.session.style.widgets['default-view'] = 'Map';
      win.commonService.GlobalSettingsModel.SelectedDistanceMetricVariable = 'tn93';
      win.commonService.GlobalSettingsModel.SelectedLinkThresholdVariable = 0.015;
    });

    cy.contains('#file-table .file-table-row', nodeFile)
      .find('.flaticon-delete-1')
      .click({ force: true });
    cy.get('#launch-reset-settings', { timeout: 20000 })
      .should('exist')
      .click({ force: true });
    continuePastMissingNodeCoverageWarning();
    cy.window({ timeout: 30000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('be.true');

    cy.window().then((win) => {
      const widgets = win.commonService.session.style.widgets;

      expect(win.commonService.session.data.nodeFields).not.to.include(shapeVariable);
      expect(widgets['node-color']).to.equal('#1f77b4');
      expect(win.commonService.session.style.widgets['node-symbol-variable']).to.equal('None');
      expect(widgets['default-distance-metric']).to.equal('snps');
      expect(widgets['link-threshold']).to.equal(16);
      expect(widgets['default-view']).to.equal('2D Network');
      expect(win.commonService.GlobalSettingsModel.SelectedNodeSymbolVariable).to.equal('None');
      expect(win.commonService.GlobalSettingsModel.SelectedDistanceMetricVariable).to.equal('snps');
      expect(win.commonService.GlobalSettingsModel.SelectedLinkThresholdVariable).to.equal(16);
      expect(win.commonService.session.style.nodeColorsTable).to.deep.equal({});
      expect(win.commonService.session.style.nodeSymbolsTable).to.deep.equal({});
    });
  });
});

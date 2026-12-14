/// <reference types="cypress" />

import { getProfile } from '../datasets/profile';
import {
  applyPreLaunchFileSettings,
  ensurePreLaunchProfileSynced,
  ensureTwoDNetworkView,
  launchAndWaitForProcessing,
  launchProfileToTwoD,
  openGlobalFilteringTab,
  visitAppAndAcceptEula,
  waitForProcessingDialogToClear,
} from '../../../support/journey-helpers';

describe('Journey Flow - Threshold Stability Panel', () => {
  const profile = getProfile('nn-angulartesting-tn93-edgelist');
  const mixedOriginProfile = getProfile('threshold-score-genetic-policy');
  const newickProfile = {
    ...getProfile('load-twod-newick-tn93-angular-testing'),
    preLaunch: {
      metric: 'snps' as const,
      threshold: 16,
      defaultView: '2D Network' as const,
    },
  };

  const applyNewickGuardrail = (): void => {
    cy.window().then((win: any) => {
      win.commonService.session.meta.guardrails = {
        ...(win.commonService.session.meta.guardrails || {}),
        // This fixture has 14 links at the default 0.015 threshold and 11 at
        // its composite recommendation, so 12 distinguishes the two paths.
        newickVisibleLinkWarningThreshold: 12,
        newickAllLinksRecommendedLimit: 12,
        newickVisibleLinkEmergencyLimit: 200,
      };
    });
  };

  it('smart launches with the highest composite-score threshold', () => {
    visitAppAndAcceptEula();
    cy.loadFiles(mixedOriginProfile.files);
    applyPreLaunchFileSettings(mixedOriginProfile);
    ensurePreLaunchProfileSynced(mixedOriginProfile);

    cy.get('[data-testid="files-smart-launch-button"]')
      .should('be.visible')
      .and('not.be.disabled')
      .and('contain.text', 'Smart Launch')
      .and(($button) => {
        expect(getComputedStyle($button[0]).backgroundImage).to.contain('linear-gradient');
      });

    cy.contains('.files-smart-launch-new', 'New!').should('be.visible');
    cy.get('[data-testid="files-smart-launch-info"]')
      .should('be.visible')
      .focus();
    cy.get('[data-testid="files-smart-launch-tooltip"]')
      .should('be.visible')
      .and('contain.text', 'highest Component Structure Score')
      .and('contain.text', 'genetic-distance evidence only')
      .and('contain.text', 'does not establish an optimal');

    cy.get('[data-testid="files-smart-launch-button"]').click({ force: true });

    waitForProcessingDialogToClear();
    ensureTwoDNetworkView();

    cy.window().should((win: any) => {
      const app = win.commonService.visuals.microbeTrace;
      const openTabs = app.homepageTabs.map((tab: any) => tab.label);

      expect(openTabs, 'Smart Launch opens the docked key-table view')
        .to.include('Docked Key Tables');
      expect(app.isKeyTableDocked('node-color'), 'node color table remains absent').to.equal(false);
      expect(app.isKeyTableDocked('link-color'), 'link origin table is docked').to.equal(true);
      expect(app.isKeyTableDocked('node-shape'), 'node shape table remains absent').to.equal(false);
    });

    cy.get('#key-tables-link-table', { timeout: 15000 }).should('be.visible');
    cy.contains('section.key-table-card', 'Node Colors').should('not.be.visible');
    cy.contains('section.key-table-card', 'Node Shapes').should('not.be.visible');

    cy.window().then((win: any) => {
      const commonService = win.commonService;
      const metric = commonService.session.style.widgets['link-sort-variable'];
      const summary = commonService.getThresholdSweepSummary(metric);
      const recommendedThreshold = summary.thresholds[summary.recommendedIndex];
      const selectedThreshold = Number(commonService.session.style.widgets['link-threshold']);

      expect(recommendedThreshold, 'fixture recommendation').to.equal(2);
      expect(selectedThreshold, 'Smart Launch threshold').to.equal(recommendedThreshold);
    });
  });

  it('uses the composite recommendation for the first Newick edge query during Smart Launch', () => {
    visitAppAndAcceptEula();
    cy.loadFiles(newickProfile.files);
    applyPreLaunchFileSettings(newickProfile);
    ensurePreLaunchProfileSynced(newickProfile);
    applyNewickGuardrail();

    cy.get('[data-testid="files-smart-launch-button"]').click({ force: true });
    waitForProcessingDialogToClear(60000);
    cy.window({ timeout: 60000 })
      .its('commonService.session.network.isFullyLoaded')
      .should('equal', true);

    cy.get('#network-guardrail-warning').should('not.exist');
    cy.window().should((win: any) => {
      const commonService = win.commonService;
      const metric = commonService.session.style.widgets['link-sort-variable'];
      const summary = commonService.getThresholdSweepSummary(metric);
      const recommendedThreshold = Number(summary.thresholds[summary.recommendedIndex]);
      const selectedThreshold = Number(commonService.session.style.widgets['link-threshold']);
      const edgeGeneration = commonService.session.meta.performance.patristic.edgeGeneration;
      const expectedEdges = commonService.temp.analysis.storedDistanceCache[metric].sortedEdges
        .filter((edge: any) => Number(edge.value) <= recommendedThreshold);
      const generatedEdges = commonService.session.data.links
        .filter((link: any) => link.hasDistance === true && Number(link[metric]) <= recommendedThreshold);
      const warnings = commonService.session.warnings || [];

      expect(recommendedThreshold, 'fixture recommendation').to.be.lessThan(0.015);
      expect(selectedThreshold, 'Smart Launch threshold').to.equal(recommendedThreshold);
      expect(Number(edgeGeneration.threshold), 'initial patristic edge query threshold')
        .to.equal(recommendedThreshold);
      expect(edgeGeneration.guardrail, 'recommended threshold stays below the guardrail').to.equal(undefined);
      expect(generatedEdges.length, 'complete recommended-threshold Newick edge set')
        .to.equal(expectedEdges.length);
      expect(
        warnings.filter((warning: any) => warning?.type === 'newick-visible-link-guardrail'),
        'Newick guardrail warnings',
      ).to.have.length(0);
    });
  });

  it('shows the composite recommendation and applies its genetic threshold', () => {
    launchProfileToTwoD(profile);

    openGlobalFilteringTab();

    cy.get('[data-testid="app-global-settings-dialog"] .p-dialog')
      .should('be.visible');
    cy.get('[data-testid="app-global-settings-dialog"] .p-dialog-content')
      .then(($content) => {
        expect($content[0].scrollWidth, 'dialog horizontal overflow').to.be.at.most($content[0].clientWidth);
      });
    cy.get('[data-testid="app-global-settings-dialog"] .modal-body')
      .then(($body) => {
        expect($body[0].scrollWidth, 'settings body horizontal overflow').to.be.at.most($body[0].clientWidth);
      });

    cy.get('[data-testid="threshold-stability-toggle"]')
      .should('exist')
      .scrollIntoView()
      .should('be.visible')
      .and('have.attr', 'aria-expanded', 'false')
      .click({ force: true })
      .should('have.attr', 'aria-expanded', 'true');

    cy.get('[data-testid="threshold-stability-panel"]')
      .should('exist')
      .scrollIntoView()
      .should('be.visible');
    cy.get('[data-testid="app-global-settings-dialog"] .p-dialog-content')
      .then(($content) => {
        expect($content[0].scrollWidth, 'expanded recommendation horizontal overflow').to.be.at.most($content[0].clientWidth);
      });

    cy.contains('[data-testid="threshold-stability-panel"]', 'Genetic evidence only.').should('be.visible');
    cy.get('[data-testid="threshold-analysis-context"]')
      .should('contain.text', 'Metric:')
      .and('contain.text', 'nodes held fixed across the sweep');
    cy.get('[data-testid="threshold-coverage-note"]')
      .should('contain.text', 'possible node pairs');
    cy.get('[data-testid="threshold-genetic-caution"]')
      .should('contain.text', 'do not establish direct transmission')
      .and('contain.text', 'not universal MicrobeTrace defaults');
    cy.get('[data-testid="threshold-score-recommendation"]')
      .should('be.visible')
      .and('contain.text', 'Suggested threshold for exploration')
      .and('contain.text', 'Component Structure Score')
      .and('contain.text', 'Largest / median')
      .and('contain.text', 'sweep');

    cy.get('[data-testid="threshold-score-explanation-toggle"]')
      .should('have.attr', 'aria-expanded', 'false')
      .focus()
      .type('{enter}')
      .should('have.attr', 'aria-expanded', 'true');
    cy.get('[data-testid="threshold-score-explanation"]')
      .should('be.visible')
      .and('contain.text', '100 × (')
      .and('contain.text', 'Structural decision support only')
      .and('not.contain.text', 'V1');

    cy.get('[data-testid="threshold-score-fragmentation-help"]')
      .focus()
      .should('have.attr', 'aria-expanded', 'false')
      .type('{enter}')
      .should('have.attr', 'aria-expanded', 'true');
    cy.get('#threshold-score-fragmentation-tooltip')
      .should('have.class', 'threshold-metric-help__tooltip--visible')
      .and('contain.text', 'maximum clusters in sweep');

    cy.get('[data-testid="threshold-score-equality-help"]')
      .click()
      .should('have.attr', 'aria-expanded', 'true');
    cy.get('#threshold-score-equality-tooltip')
      .should('have.class', 'threshold-metric-help__tooltip--visible')
      .and('contain.text', '1 −');

    cy.get('[data-testid="current-score-help"]')
      .scrollIntoView()
      .focus()
      .should('have.attr', 'aria-expanded', 'false')
      .type('{enter}')
      .should('have.attr', 'aria-expanded', 'true');
    cy.get('#current-score-tooltip')
      .should('have.class', 'threshold-metric-help__tooltip--visible')
      .and('contain.text', 'current threshold')
      .and('contain.text', 'suggestion above')
      .and('contain.text', '100 × (');

    cy.get('[data-testid="current-largest-fraction-help"]')
      .scrollIntoView()
      .should('have.attr', 'aria-expanded', 'false')
      .focus()
      .type('{enter}', { force: true })
      .should('have.attr', 'aria-expanded', 'true');
    cy.get('#current-largest-fraction-tooltip')
      .should('have.class', 'threshold-metric-help__tooltip--visible')
      .and('contain.text', 'At threshold');

    cy.get('[data-testid="threshold-stable-ranges-toggle"]')
      .should('have.attr', 'aria-expanded', 'false')
      .click()
      .should('have.attr', 'aria-expanded', 'true');
    cy.get('[data-testid="threshold-stability-preview"]').its('length').should('be.greaterThan', 0);

    cy.get('[data-testid="threshold-stability-panel"] .threshold-stability-stat__label')
      .each(($label) => {
        expect($label[0].scrollWidth, `${$label.text()} label fits its card`)
          .to.be.at.most($label[0].clientWidth + 1);
        expect(getComputedStyle($label[0]).overflow, `${$label.text()} label overflow`).not.to.equal('hidden');
      });
    cy.get('[data-testid="current-largest-fraction-help"]')
      .then(($help) => {
        const helpRect = $help[0].getBoundingClientRect();
        const labelRect = $help.closest('.threshold-stability-stat__label')[0].getBoundingClientRect();
        const helpCenter = helpRect.top + helpRect.height / 2;
        const labelCenter = labelRect.top + labelRect.height / 2;
        expect(Math.abs(helpCenter - labelCenter), 'largest-fraction icon vertical alignment').to.be.lessThan(1);
      });

    cy.window().then((win: any) => {
      const metric = win.commonService.session.style.widgets['link-sort-variable'];
      const summary = win.commonService.getThresholdSweepSummary(metric);

      expect(summary.recommendedIndex, 'recommended sweep index').to.be.at.least(0);
      expect(summary.componentMetrics, 'metric snapshots').to.have.length(summary.thresholds.length);
      expect(summary.componentStructureScores, 'score snapshots').to.have.length(summary.thresholds.length);
      expect(
        summary.componentStructureScores.every((score: number) => score >= 0 && score <= 100),
        'bounded component-structure scores',
      ).to.equal(true);

      const expectedThreshold = summary.thresholds[summary.recommendedIndex];
      const expectedScore = summary.componentStructureScores[summary.recommendedIndex];
      cy.wrap({ expectedThreshold, expectedScore }, { log: false }).as('scoreRecommendation');
    });

    cy.get<{ expectedThreshold: number; expectedScore: number }>('@scoreRecommendation').then((recommendation) => {
      cy.get('[data-testid="threshold-score-recommendation"]')
        .should('contain.text', recommendation.expectedScore.toFixed(1));
      cy.get('[data-testid="threshold-score-preview"]')
        .should('have.attr', 'data-threshold', String(recommendation.expectedThreshold))
        .click({ force: true });
      cy.get('[data-testid="threshold-preview"]')
        .scrollIntoView()
        .should('be.visible')
        .and('contain.text', 'Genetic links')
        .and('contain.text', 'Isolates')
        .and('contain.text', 'Non-singleton components')
        .and('contain.text', 'Largest-component fraction')
        .and('contain.text', 'No threshold has been changed');
      cy.window().its('commonService.session.style.widgets.link-threshold').should((threshold) => {
        expect(Number(threshold), 'preview does not apply the suggestion').not.to.equal(recommendation.expectedThreshold);
      });
      cy.get('[data-testid="threshold-preview-apply"]')
        .should('have.attr', 'data-threshold', String(recommendation.expectedThreshold))
        .click({ force: true });
    });

    waitForProcessingDialogToClear();

    cy.get<{ expectedThreshold: number }>('@scoreRecommendation').then(({ expectedThreshold }) => {
      cy.window()
        .its('commonService.session.style.widgets.link-threshold')
        .should((threshold) => {
          expect(Number(threshold)).to.equal(expectedThreshold);
        });

      cy.get('#link-threshold').invoke('val').then((value) => {
        expect(Number(value)).to.equal(expectedThreshold);
      });
    });
  });

  it('uses distance-backed genetic links only and applies NN mode consistently', () => {
    launchProfileToTwoD(mixedOriginProfile);

    cy.window().then((win: any) => {
      const commonService = win.commonService;
      const metric = commonService.session.style.widgets['link-sort-variable'];
      const links = commonService.session.data.links as any[];
      const summary = commonService.getThresholdSweepSummary(metric);
      const cache = commonService.temp.analysis.storedDistanceCache[metric];
      const endpointId = (endpoint: any) => String(endpoint?._id ?? endpoint?.id ?? endpoint);
      const endpointKey = (link: any) => [endpointId(link.source), endpointId(link.target)].sort().join('|');
      const cachedEndpointKeys = new Set(cache.sortedEdges.map((edge: any) => (
        [String(edge.sourceId), String(edge.targetId)].sort().join('|')
      )));
      const epiOnlyLinks = links.filter((link) => link.hasDistance !== true);
      const mixedOriginGeneticLinks = links.filter((link) => (
          link.hasDistance === true
          && Array.isArray(link.origin)
          && link.origin.length > 1
          && Number.isFinite(Number(link[metric]))
        ));

      expect(epiOnlyLinks.length, 'epi-only links in fixture').to.be.greaterThan(0);
      expect(mixedOriginGeneticLinks.length, 'distance-backed mixed-origin links in fixture').to.be.greaterThan(0);
      expect(summary.thresholds, 'genetic threshold samples').to.deep.equal([1, 2, 3, 4]);
      expect(summary.componentMetrics[0], 'genetic-only structure at threshold 1').to.deep.include({
        clusterCount: 2,
        singletonCount: 2,
        largestClusterSize: 2,
      });
      expect(summary.thresholds[summary.recommendedIndex], 'recommended genetic threshold').to.equal(2);
      epiOnlyLinks.forEach((link) => {
        expect(cachedEndpointKeys.has(endpointKey(link)), `epi-only link ${endpointKey(link)} excluded from sweep`).to.equal(false);
      });
      mixedOriginGeneticLinks.forEach((link) => {
        expect(cachedEndpointKeys.has(endpointKey(link)), `mixed-origin genetic link ${endpointKey(link)} included in sweep`).to.equal(true);
      });

      const originalSweep = {
        thresholds: [...summary.thresholds],
        clusterCounts: [...summary.clusterCounts],
        componentStructureScores: [...summary.componentStructureScores],
        recommendedIndex: summary.recommendedIndex,
      };
      const epiOnlyLink = epiOnlyLinks[0];
      const originalMetricValue = epiOnlyLink[metric];
      epiOnlyLink[metric] = summary.thresholds[0];
      commonService.invalidateThresholdAnalysisCache();
      const afterEpiMetricMutation = commonService.getThresholdSweepSummary(metric);

      expect({
        thresholds: afterEpiMetricMutation.thresholds,
        clusterCounts: afterEpiMetricMutation.clusterCounts,
        componentStructureScores: afterEpiMetricMutation.componentStructureScores,
        recommendedIndex: afterEpiMetricMutation.recommendedIndex,
      }, 'epi-only metric values do not influence genetic threshold scoring').to.deep.equal(originalSweep);

      epiOnlyLink[metric] = originalMetricValue;
      commonService.invalidateThresholdAnalysisCache();
      commonService.session.style.widgets['link-show-nn'] = true;
      const nearestNeighborSweep = commonService.getThresholdSweepSummary(metric);

      expect(nearestNeighborSweep.thresholds, 'NN sweep retains genetic threshold samples')
        .to.deep.equal(originalSweep.thresholds);
      expect(nearestNeighborSweep.componentMetrics, 'NN mode changes component structure')
        .not.to.deep.equal(summary.componentMetrics);

      commonService.session.style.widgets['link-show-nn'] = false;
      commonService.invalidateThresholdAnalysisCache();
    });
  });

  it('recalculates the sweep for the active subset while holding its node set fixed', () => {
    launchProfileToTwoD(mixedOriginProfile);

    cy.window().then((win: any) => {
      const commonService = win.commonService;
      const app = commonService.visuals.microbeTrace;
      const metric = commonService.session.style.widgets['link-sort-variable'];
      const selectedNodeIds = commonService.session.data.nodes
        .slice(0, 4)
        .map((node: any) => String(node._id ?? node.id));

      commonService.setNetworkSubsetFilterState({
        node: {
          enabled: true,
          field: '_id',
          operator: 'in',
          value: selectedNodeIds.join(','),
        },
      }, false);

      const summary = commonService.getThresholdSweepSummary(metric);
      expect(summary.subsetActive).to.equal(true);
      expect(summary.nodeCount).to.equal(selectedNodeIds.length);
      expect(summary.componentMetrics.every((snapshot: any) => snapshot.nodeCount === selectedNodeIds.length), 'fixed node denominator')
        .to.equal(true);
      expect(summary.possiblePairCount).to.equal(selectedNodeIds.length * (selectedNodeIds.length - 1) / 2);
      app.refreshThresholdStabilityPanel();
    });

    openGlobalFilteringTab();
    cy.get('[data-testid="threshold-stability-toggle"]')
      .scrollIntoView()
      .click({ force: true });
    cy.get('[data-testid="threshold-analysis-context"]')
      .should('contain.text', 'Active subset:')
      .and('contain.text', '4 nodes held fixed across the sweep');

    cy.window().then((win: any) => {
      win.commonService.clearNetworkSubsetFilter(false);
      win.commonService.visuals.microbeTrace.refreshThresholdStabilityPanel();
    });
  });

  it('preserves a fractional generic-distance recommendation when the default metric is SNPs', () => {
    launchProfileToTwoD(mixedOriginProfile);

    cy.window().then((win: any) => {
      const commonService = win.commonService;
      const app = commonService.visuals.microbeTrace;
      const metric = commonService.session.style.widgets['link-sort-variable'];

      commonService.session.data.links.forEach((link: any) => {
        if (link.hasDistance === true && Number.isFinite(Number(link[metric]))) {
          link[metric] = Number(link[metric]) / 10;
        }
      });
      commonService.session.style.widgets['default-distance-metric'] = 'snps';
      commonService.invalidateThresholdAnalysisCache();
      app.SelectedLinkSortVariable = metric;
      app.refreshThresholdStabilityPanel();

      const summary = commonService.getThresholdSweepSummary(metric);
      const recommendation = Number(summary.thresholds[summary.recommendedIndex]);
      expect(recommendation, 'fractional generic-distance recommendation').to.equal(0.2);
      expect(
        commonService.formatDisplayedDistanceValue(recommendation, metric),
        'displayed recommendation',
      ).to.equal('0.2');
    });

    openGlobalFilteringTab();
    cy.get('#link-threshold')
      .should('have.attr', 'step', 'any')
      .and(($input) => {
        expect(($input.get(0) as HTMLInputElement).validity.valid, 'fractional generic threshold validity').to.equal(true);
      });
    cy.click_histogram_at('#link-threshold-sparkline', 0.43);
    cy.window().its('commonService.session.style.widgets.link-threshold').should((threshold) => {
      expect(Number(threshold), 'fractional histogram threshold').to.be.within(0.1, 0.4);
      expect(Number.isInteger(Number(threshold)), 'fractional histogram threshold remains continuous').to.equal(false);
    });
    cy.get('#link-threshold').should(($input) => {
      expect(($input.get(0) as HTMLInputElement).validity.valid, 'fractional histogram input validity').to.equal(true);
    });
    cy.get('[data-testid="threshold-stability-toggle"]')
      .scrollIntoView()
      .click({ force: true });
    cy.get('[data-testid="threshold-score-recommendation"] .threshold-score-recommendation__threshold')
      .should(($threshold) => {
        expect($threshold.text().trim(), 'recommended threshold label').to.equal('0.2');
      });
    cy.get('[data-testid="threshold-score-preview"]')
      .should('have.attr', 'data-threshold', '0.2')
      .and('contain.text', 'Preview threshold 0.2')
      .click({ force: true });
    cy.get('[data-testid="threshold-preview-apply"]')
      .should('have.attr', 'data-threshold', '0.2')
      .click({ force: true });
    waitForProcessingDialogToClear();

    cy.window().its('commonService.session.style.widgets.link-threshold').should((threshold) => {
      expect(Number(threshold), 'applied fractional recommendation').to.equal(0.2);
    });
    cy.get('#link-threshold').invoke('val').should((value) => {
      expect(Number(value), 'Global Settings threshold input').to.equal(0.2);
    });
  });

  it('applies the composite Newick recommendation after an initial network exceeds the All-links recommendation', () => {
    visitAppAndAcceptEula();
    cy.loadFiles(newickProfile.files);
    applyPreLaunchFileSettings(newickProfile);
    ensurePreLaunchProfileSynced(newickProfile);
    applyNewickGuardrail();
    launchAndWaitForProcessing(60000);
    ensureTwoDNetworkView();

    cy.window().then((win: any) => {
      expect(win.commonService.session.style.widgets['default-distance-metric']).to.equal('tn93');
      expect(Number(win.commonService.session.style.widgets['link-threshold'])).to.equal(0.015);
      expect(
        win.commonService.session.meta.performance.patristic.edgeGeneration.guardrail.recommendedLimitExceeded,
        'default threshold exceeds the test recommendation',
      ).to.equal(true);
      expect(
        win.commonService.session.meta.performance.patristic.edgeGeneration.guardrail.hardLimitHit,
        'default threshold is not blocked',
      ).to.equal(false);
    });
    cy.get('#network-guardrail-warning').should('not.exist');

    openGlobalFilteringTab();
    cy.get('#link-threshold-sparkline .bar rect', { timeout: 15000 })
      .its('length')
      .should('be.greaterThan', 0);
    cy.get('[data-testid="threshold-stability-toggle"]')
      .scrollIntoView()
      .should('be.visible')
      .should('contain', 'thresholds analyzed')
      .click({ force: true });
    cy.get('[data-testid="threshold-stability-panel"]')
      .scrollIntoView()
      .should('be.visible')
      .and('contain', 'Genetic evidence only.');

    cy.get('[data-testid="threshold-score-preview"]')
      .should('be.visible')
      .then(($button) => {
        expect(
          Number.isFinite(Number($button.attr('data-threshold'))),
          'recommended threshold button value',
        ).to.equal(true);
        cy.wrap($button).click({ force: true });
      });
    cy.get('[data-testid="threshold-preview-apply"]')
      .scrollIntoView()
      .should('be.visible')
      .click({ force: true });
    waitForProcessingDialogToClear();

    cy.get('#network-guardrail-warning').should('not.exist');
    cy.window().should((win: any) => {
      const commonService = win.commonService;
      const metric = commonService.session.style.widgets['link-sort-variable'];
      const summary = commonService.getThresholdSweepSummary(metric);
      const recommendedThreshold = Number(summary.thresholds[summary.recommendedIndex]);
      const selectedThreshold = Number(commonService.session.style.widgets['link-threshold']);
      const edgeGeneration = commonService.session.meta.performance.patristic.edgeGeneration;
      const expectedEdges = commonService.temp.analysis.storedDistanceCache[metric].sortedEdges
        .filter((edge: any) => Number(edge.value) <= recommendedThreshold);
      const generatedEdges = commonService.session.data.links
        .filter((link: any) => link.hasDistance === true && Number(link[metric]) <= recommendedThreshold);
      const warnings = commonService.session.warnings || [];

      expect(selectedThreshold, 'Global Settings applies the recommended threshold')
        .to.equal(recommendedThreshold);
      expect(Number(edgeGeneration.threshold), 'cached Newick query covers the recommendation')
        .to.be.at.least(recommendedThreshold);
      expect(
        edgeGeneration.guardrail?.recommendedLimitExceeded,
        'generation telemetry retains the advisory state for the larger cached graph',
      ).to.equal(true);
      expect(generatedEdges.length, 'complete recommended-threshold Newick edge set')
        .to.equal(expectedEdges.length);
      expect(
        warnings.filter((warning: any) => warning?.type === 'newick-visible-link-guardrail'),
        'Newick guardrail warnings',
      ).to.have.length(0);
    });
  });
});

# GrapeTree Inspired Allelic Tree Implementation Plan

## Outcome

Add an allelic tree workflow to MicrobeTrace that turns CSV or TSV allele profiles into a scientifically explicit, reproducible allelic minimum spanning tree. The first release should feel like a native MicrobeTrace view, reuse the production Sigma renderer and existing cross-view interactions, and keep the original sample records intact when identical profiles are collapsed.

The feature should be named **Allelic Tree** in the interface. The initial method should be named **Allelic MST**. Do not call the result MSTree V2 or claim GrapeTree equivalence until an independently specified algorithm has passed reference-data comparisons.

## Repository Baseline

The current repository already provides most of the platform capabilities needed for this feature:

- Angular 22 with PrimeNG, Angular Material, Bootstrap, and Golden Layout.
- Sigma 4 with Graphology as the production 2D renderer.
- Cytoscape Canvas as a lazy compatibility fallback for the existing 2D Network view.
- A `SigmaNetworkRendererAdapter` with selection, camera state, keyboard interaction, WebGL recovery, layered export, and resource cleanup.
- Worker-based distance, tree, MST, bootstrap, and patristic calculations.
- A dockable `Phylogenetic Tree` view with reroot, subtree, styling, bootstrap, Newick, and image export behavior.
- Shared session data, filters, timeline state, node selection, table, map, network statistics, session save, and GraphML/image exports.
- Existing Cypress contract, view-state, ingestion, and performance suites.

The implementation should extend these seams. It should not add analytical truth to Graphology or Sigma, and it should not fold another large feature directly into the already large `TwoDComponent`, `PhylogeneticComponent`, `FilesComponent`, or home component.

## Product Principles

1. **Make the scientific choice visible.** Users should always be able to see the distance definition, missing-data policy, overlap requirement, collapse rule, algorithm, display root, and active filters.
2. **Keep samples distinct from rendered profiles.** Every count and export must distinguish original samples, unique profiles, visible rendered nodes, branches, and selected samples.
3. **Preserve the source data.** Import, collapse, filtering, focus, and styling derive new views without rewriting uploaded rows.
4. **Use one sample-level selection.** A collapsed profile node represents member sample IDs; linked brushing and reports operate on those original IDs.
5. **Separate topology from display.** Workers create the topology and deterministic coordinates. Sigma renders them but does not calculate the tree.
6. **Prefer progressive disclosure.** The default path should require only a few understandable decisions, while advanced scientific parameters remain available and documented.
7. **Avoid unsupported interpretation.** The UI and report text must not imply direct transmission, ancestry, or outbreak membership from an allelic edge alone.

## Scope

### First Release

- Detect and configure CSV or TSV allele-profile files.
- Validate sample IDs, loci, allele tokens, and missing values.
- Show import QC before analysis.
- Calculate missing-aware pairwise allelic distances in a worker.
- Collapse strictly identical profiles while retaining member mappings.
- Build a deterministic Allelic MST or forest.
- Render rectangular and radial layouts through Sigma.
- Search, select, inspect, focus, restore, filter, dim, and hide.
- Synchronize sample-level selection with the Table, Map, 2D Network, and timeline behavior.
- Save and restore the analysis and view state in MicrobeTrace sessions.
- Export the current visual, edge table, membership table, analysis configuration, and provenance.

### Later Releases

- Browser-first scientific report builder.
- Validated large-dataset candidate-graph optimizations.
- Independently specified missing-data-aware topology refinement.
- Optional client-side PPTX packaging or an approved service.

### Explicit Non Goals

- Replacing the existing `Phylogenetic Tree` view.
- Treating an unrooted spanning tree as inferred ancestry.
- Treating tree components as epidemiologic clusters without a separate rule.
- Reusing the current `MLST is equivalent to SNP distance` wording for allele-profile analysis.
- Running a force-directed layout on a scientific tree.
- Copying GPL implementation code.
- Uploading report data to a server by default.

## Primary User Journey

### 1. Add and Recognize the File

When a user adds a rectangular CSV or TSV with one identifier column and many allele-like columns, the Files view should offer **Allele profile** as a format. Detection should be a suggestion, never a silent irreversible choice.

The file row should show a concise summary:

```text
outbreak_profiles.tsv                     Allele profile
1,248 samples   84 loci   3.2% missing   6 warnings
Sample ID: isolate_id                      [Configure]
```

The existing `Node`, `Link`, `Matrix`, `FASTA`, and `Newick` formats remain unchanged.

### 2. Configure the Analysis

Open a focused four-step setup dialog instead of placing every option in the general File Settings dialog.

```text
Configure allelic tree

  1 Data       2 Distance       3 Profiles       4 Review
  -------------------------------------------------------
  Sample ID          isolate_id
  Loci               84 selected
  Missing tokens     blank, -, N/A
  Duplicate IDs      0

  Preview: 8 rows x 8 representative loci

                         [Cancel] [Continue]
```

The steps are:

1. **Data** - choose the sample ID, locus columns, optional metadata file/key, and missing tokens.
2. **Distance** - choose the distance definition and minimum comparable-locus requirement.
3. **Profiles** - choose strict identical-profile collapse and review its effect on counts.
4. **Review** - show the complete methods summary, QC warnings, estimated workload, and launch action.

Use plain labels with short inline explanations. Put deeper definitions behind accessible info buttons. Preserve the last valid values when a user moves between steps.

### 3. Review Quality Before Building

The review step should lead with a compact summary rather than a wall of validation messages:

```text
Ready to build Allelic MST

Samples             1,248       Unique profiles       812
Loci                   84       Missing cells         3.2%
Low-overlap pairs      27       Duplicate sample IDs     0

Method: mismatch count among comparable loci
Minimum overlap: 80% of selected loci
No-overlap pairs: excluded
Collapse: exact alleles and identical missingness pattern

[Back]                                      [Build tree]
```

Block only on errors that make the analysis invalid, such as missing sample IDs, duplicate sample IDs, no locus columns, or zero valid profiles. Keep recoverable issues as warnings with the affected row count and a downloadable QC table.

### 4. Explore the Allelic Tree

Open a new Golden Layout view named **Allelic Tree**. Do not overload the existing phylogenetic view because the scientific semantics, collapsed membership, QC, and reporting requirements differ.

The view should use a quiet, high-contrast workspace with three layers of information:

```text
+--------------------------------------------------------------------------------+
| Allelic MST  | Search samples... | Full tree | Focus branch | Layout v | Report |
| 1,248 samples  812 profiles  84 loci  3.2% missing  Display root: ISO-0001      |
+-------------------------------------------------------------+------------------+
|                                                             | Selection        |
|                                                             | Profile P-0042   |
|                    Sigma tree canvas                        | 7 member samples |
|                                                             |                  |
|          precomputed rectangular or radial layout           | Members          |
|                                                             | ISO-14 ...       |
|                                                             | ISO-98 ...       |
|                                                             |                  |
|                                                             | QC and metadata  |
+-------------------------------------------------------------+------------------+
| Samples 1,248 | Visible profiles 812 | Branches 811 | Selected samples 7       |
+--------------------------------------------------------------------------------+
```

The right inspector appears when there is a selection and may be collapsed. On narrow layouts it becomes a PrimeNG drawer. The canvas keeps the maximum available space.

### 5. Focus Without Losing Context

The toolbar should provide:

- **Full tree** - restore the complete view and previous camera state.
- **Focus branch** - orient the display from the chosen root and show descendants of a selected internal or profile node.
- **Selected samples** - focus on the minimal connecting subtree for a multi-selection.
- **Dim outside focus** - preserve context without changing analysis denominators.
- **Hide outside focus** - derive a visible subgraph and clearly mark that counts are scoped.

Use a breadcrumb when focus is active:

```text
Full tree / Root ISO-0001 / Branch P-0042                 [Exit focus]
```

The display root is a layout choice. Label it **Display root** and include the tooltip: `Changes orientation only; it does not infer ancestry or transmission direction.`

### 6. Inspect Collapsed Profiles

A collapsed profile node should communicate its size without relying on color alone:

- node size reflects member count within a restrained range;
- a numeric badge appears for selected or hovered multi-member nodes;
- tooltip and inspector show both profile and sample counts;
- the inspector lists member sample IDs with search and a link to the Table view;
- metadata summaries show heterogeneity rather than copying a representative record;
- selecting the node selects every member sample by default;
- a secondary action lets a user select one or more members without changing the tree topology.

### 7. Build a Reproducible Report

Add **Scientific report** under the File menu in the reporting phase. The report builder should use a frozen snapshot, a section checklist, and a live preview.

```text
Scientific report

Included sections                Preview
[x] Data provenance              --------------------------
[x] Methods and parameters       Title
[x] QC and missingness           Dataset and methods
[x] Allelic tree                 Tree figure
[x] Selection summary            Tables and limitations
[ ] Map
[ ] Timeline
[x] Limitations and citations

Sensitive fields: 3 included     [Review fields]

[Cancel] [Save snapshot] [Download HTML] [Print / PDF]
```

HTML is the primary report artifact. Printing from the browser produces PDF. SVG or PNG visuals and CSV or JSON tables remain separate downloads. PPTX stays deferred until privacy, dependency, and fidelity review is complete.

## Visual Design System

Reuse the current Lara/PrimeNG foundation and MicrobeTrace colors, but make the new workspace more consistent than the legacy icon-only toolbars.

### Layout

- Use an 8 px spacing scale and a minimum 44 px interactive target where space allows.
- Keep the main toolbar 48-56 px high with text labels for uncommon actions.
- Use a 320 px inspector at desktop sizes and a responsive drawer below 900 px.
- Keep metrics in one compact strip with tabular numbers.
- Keep legends in DOM or SVG outside the WebGL canvas so they remain readable and exportable.
- Avoid multiple floating cards over the canvas. One status/summary surface is enough.

### Color and Typography

- Use neutral slate text and surfaces with the existing blue as the primary action color.
- Reserve amber for scientific warnings and red for blocking validation errors.
- Do not use a rainbow palette as the default categorical encoding.
- Use color plus shape, border, label, or pattern for meaningful states.
- Use the application font and a restrained type scale: 12 px metadata, 14 px controls/body, 16-18 px panel headings.

### Interaction Feedback

- Use skeleton/progress states with stage names such as `Validating loci`, `Calculating distances`, `Building tree`, and `Laying out branches`.
- Keep the UI responsive while workers run; allow cancellation before integration.
- Announce completion, cancellation, and errors through `aria-live` regions.
- Keep hover supplemental. Every hover-only detail must also be reachable by keyboard focus or the inspector.
- Respect `prefers-reduced-motion` and avoid animated topology changes by default.

### Empty and Error States

- Empty: explain that the view needs a configured allele profile and offer **Open Files**.
- Invalid analysis: preserve the configuration and link directly to the problem step.
- Disconnected data: render a forest, explain why profiles could not connect, and list the overlap rule.
- WebGL unavailable: use the existing safe fallback policy after a representative benchmark; do not silently allocate a large Canvas graph.
- Worker failure: leave the source session usable and offer retry after showing a concise error.

## Scientific Contract

### Distance Policy

The default first-release policy should be **pairwise comparable mismatch count**:

- compare only loci called in both samples;
- record mismatch count, comparable-locus count, comparable fraction, and missing counts;
- exclude pairs below the configured minimum comparable count or fraction;
- treat zero-overlap pairs as incomparable, never distance zero;
- retain all supporting metrics in the provenance and edge export;
- do not add an arbitrary missing-value penalty to the normalized denominator.

If normalized distance is offered, define it explicitly as `mismatches / comparable loci` and present it as a separate method. The topology must record which edge weight was used.

### Profile Collapse

First release collapse is deliberately strict:

- every selected locus value must match;
- the missingness pattern must match;
- member sample IDs remain ordered and recoverable;
- profile IDs are deterministic hashes or stable ordinal IDs derived from canonical locus order;
- all metadata remains at the sample level;
- profile summaries are derived and never overwrite member metadata.

Compatible-but-not-identical collapse is out of scope until separately specified and validated.

### Topology

- Use a deterministic MST implementation over valid finite distances.
- Use stable sample/profile ID ordering to break equal-weight ties.
- Return a forest when overlap rules make the graph disconnected.
- Do not convert a forest into a connected tree with fabricated high-cost edges.
- Record each edge's weight and overlap metrics.
- Name the method `Allelic MST` in models, UI, and reports.

The existing MST worker can inform implementation but should not be reused unchanged. It currently consumes the general session link matrix and marks existing links. The allelic engine needs typed profile data, explicit incomparable pairs, deterministic outputs, progress, cancellation, and provenance.

### Layout

Workers should return topology and positions separately:

- **Rectangular** - deterministic depth/branch-length x positions and stable leaf ordering.
- **Radial** - allocate angle by subtree leaf count with deterministic tie-breaking.
- **Branch length** - optional only when the chosen distance and edge weights support an honest scale.
- **Display root** - explicit, persisted, and described as orientation only.

Do not use a force-directed layout for the tree.

## Data Model

Add versioned, serializable types under a feature folder rather than adding untyped fields throughout `session`.

```ts
interface AlleleImportConfigurationV1 {
  version: 1;
  sourceFileId: string;
  sampleIdColumn: string;
  locusColumns: string[];
  metadataJoinColumn?: string;
  missingTokens: string[];
}

interface AllelicDistancePolicyV1 {
  version: 1;
  method: 'mismatch-count' | 'normalized-mismatch';
  minimumComparableLoci?: number;
  minimumComparableFraction?: number;
  noOverlap: 'exclude';
}

interface CollapsedProfileV1 {
  profileId: string;
  memberSampleIds: string[];
  calledLoci: number;
  missingLoci: number;
}

interface AllelicTreeEdgeV1 {
  edgeId: string;
  sourceProfileId: string;
  targetProfileId: string;
  weight: number;
  mismatches: number;
  comparableLoci: number;
  comparableFraction: number;
}

interface AllelicTreeAnalysisV1 {
  version: 1;
  analysisId: string;
  importConfiguration: AlleleImportConfigurationV1;
  distancePolicy: AllelicDistancePolicyV1;
  sampleIds: string[];
  locusIds: string[];
  profiles: CollapsedProfileV1[];
  sampleToProfileId: Record<string, string>;
  edges: AllelicTreeEdgeV1[];
  componentCount: number;
  algorithm: { name: 'Allelic MST'; version: string };
  provenance: AllelicAnalysisProvenanceV1;
}
```

Keep `AllelicTreeViewStateV1` separate from the analysis. It contains display root, layout, focus, hide/dim mode, camera, selected sample IDs, open inspector section, and styling. Changing a view option must not mutate topology or provenance.

## State and Linked Brushing

Create `AllelicTreeStateService` as the feature's typed source of truth. It should expose read-only observables or signals for:

- the active immutable analysis;
- current sample-level selection;
- derived selected profile IDs;
- canonical filter and time interval inputs;
- visible profile/edge projection;
- view state and report snapshot.

For the first release, add a compatibility bridge that writes selection to `commonService.session.data.nodes[].selected` and emits the existing `node-selected` event. Existing Table and Map behavior can then stay operational while the feature uses typed state internally. Do not make legacy document events the new feature's primary API.

Filtering order should be explicit and tested:

1. Apply the canonical sample predicate, including metadata subset and time interval.
2. Derive each profile's visible member samples.
3. Hide a profile only when no members remain visible.
4. Derive visible MST or forest edges between visible profiles.
5. Recompute visible components and counts.
6. Apply focus as `dim` or `hide` without changing the stored analysis.

Within-field multi-select is OR; different filter fields are AND. Show active filters as removable chips above the canvas and always expose **Clear tree filters**.

## Renderer Integration

### Reuse Strategy

Add a `TreeSigmaAdapter` that composes the existing `SigmaNetworkRendererAdapter` rather than duplicating Sigma lifecycle code. Map the canonical tree display model to `SigmaPocGraphData` and configure the existing adapter for:

- precomputed x/y coordinates;
- `all` edge detail mode for a tree or forest;
- node dragging disabled by default;
- tree-specific tooltips and context actions;
- sample-level selection translation;
- display-root and focus updates;
- camera persistence and fit;
- WebGL recovery and existing layered export.

Before reuse, add a small renderer port so tree code depends on an interface, not on `TwoDComponent`:

```ts
interface SigmaGraphRendererPort {
  render(data: SigmaPocGraphData, preserveCamera?: boolean): void;
  selectNodes(nodeIds: Iterable<string>): void;
  setViewState(state: NetworkRendererViewState): void;
  getViewState(): NetworkRendererViewState | null;
  fit(): void;
  resize(): void;
  destroy(): void;
}
```

Do not move or rename the 2,000-line renderer adapter in the same change as the first tree slice. Add the interface and wrapper with contract tests, then consider extracting a generic Sigma core in a later refactor.

### Incremental Updates

The adapter currently rebuilds Graphology data through `render`. Add focused update methods only where profiling shows value:

- selection uses the existing `selectNodes` path;
- style-only changes update attributes and refresh affected nodes/edges;
- camera changes use existing view-state methods;
- focus/hide changes may replace the display projection while keeping the canonical analysis untouched;
- topology changes rebuild the resident graph and must be rare.

Avoid a premature generalized diff engine.

## Worker Architecture

Add dedicated typed workers under `src/app/features/tree-analytics/workers`:

- `allele-parse.worker.ts` - parse and validate rows into a compact typed representation;
- `allele-distance.worker.ts` - calculate pairwise metrics and overlap validity;
- `allelic-mst.worker.ts` - produce deterministic tree/forest edges;
- `tree-layout.worker.ts` - produce rectangular or radial coordinates.

Worker requests and responses should include:

- schema version;
- job ID;
- progress stage and completed/total units;
- cancellation;
- transferable typed arrays where practical;
- validation warnings;
- timing metadata;
- algorithm/version provenance.

Integrate them through a narrow `AllelicTreeComputeService`. Do not expand `WorkerComputeService` into another feature monolith.

### Performance Guardrails

Start with correctness and measured limits:

- estimate pair count and memory before starting;
- warn before a calculation that exceeds the reviewed interactive tier;
- cancel cleanly;
- keep parsing, distance, MST, and layout off the main thread;
- use compact encoded allele values and triangular storage where possible;
- avoid materializing JavaScript objects for every pair;
- record timings in the existing performance metadata.

Set actual product limits only after benchmark fixtures establish memory and latency on supported browsers. Candidate-edge or sparse methods belong in a later optimized path and must preserve reference outputs.

## Proposed File Boundaries

```text
src/app/features/tree-analytics/
  models/
    allele-import.models.ts
    allelic-analysis.models.ts
    allelic-view-state.models.ts
    report-snapshot.models.ts
  services/
    allele-import.service.ts
    allelic-tree-compute.service.ts
    allelic-tree-state.service.ts
    allelic-selection-bridge.service.ts
    allelic-session.service.ts
  workers/
    allele-parse.worker.ts
    allele-distance.worker.ts
    allelic-mst.worker.ts
    tree-layout.worker.ts
  components/
    allele-profile-config/
    allelic-tree/
    allelic-tree-inspector/
    allelic-qc-summary/
  rendering/
    tree-sigma.adapter.ts
    tree-display-model.ts
  reporting/
    report-snapshot.builder.ts
    scientific-report.component.ts
    scientific-report-export.service.ts
```

Existing files that need narrow integration changes:

- `src/app/filesComponent/files-plugin.component.*` - new format option, detection result, and configuration entry point.
- `src/app/golden-layout-host.component.ts` - register `Allelic Tree`.
- `src/app/app.module.ts` - declare/import feature components during the current NgModule architecture.
- `src/app/microbe-trace-next-plugin.component.*` - View menu, File report menu, and view lifecycle integration.
- `src/app/feature-flags.ts` - rollout gate for `allelicTree` and later `scientificReport`.
- `src/app/contactTraceCommonServices/common.service.ts` - only versioned session fields and compatibility hooks; do not put algorithms here.
- `src/app/visualizationComponents/TwoDComponent/sigma-network-renderer.adapter.ts` - renderer port conformance and minimal reusable update hooks.

## Session and Export Contract

Store the analysis under a versioned optional session field such as `session.analysis.allelicTree`. Large derived pairwise distance caches should not be serialized by default. Persist enough normalized input/configuration, topology, membership, provenance, and view state to reopen deterministically.

Every export should declare its scope:

- full analysis or visible/focused view;
- sample count and profile count;
- active filters and time interval;
- selected sample IDs if selection-scoped;
- distance and overlap policy;
- collapse rule;
- algorithm and version;
- display root and layout;
- generation timestamp;
- source file names and content hashes where feasible.

Sanitize spreadsheet exports against formula injection by reusing the existing export sanitization utilities.

## Reporting Architecture

Add reporting only after analysis state and exports are stable.

`ReportSnapshotV1` should deep-copy and freeze:

- dataset provenance;
- selected and visible sample IDs;
- profile membership;
- current filters and time interval;
- all analysis parameters and versions;
- summary metrics and QC;
- tree view state;
- captured visual assets;
- included metadata fields;
- limitations and citations.

Use deterministic narrative templates. Statements should describe observed genomic similarity and analysis settings, not infer transmission.

Output paths:

- semantic standalone HTML as the primary report;
- browser print for PDF;
- SVG/PNG figures through existing renderer export capabilities;
- CSV tables for samples, profiles, membership, edges, and QC;
- JSON for the frozen snapshot and configuration.

Do not send report data off-device. Add an explicit field-inclusion review with sensitive fields excluded by default when a reliable sensitivity rule exists; otherwise require users to confirm the chosen fields.

## Accessibility Requirements

- Preserve the Sigma adapter's keyboard node navigation, Enter/Space selection, Escape clear, and live region patterns.
- Provide a synchronized semantic member list and tree summary for screen-reader users.
- Give every icon-only action an accessible name and visible tooltip; prefer text labels for infrequent actions.
- Maintain visible focus indicators and logical focus order between toolbar, canvas, inspector, and dialog.
- Ensure all setup steps and validation errors are keyboard reachable and programmatically associated with their controls.
- Use non-color encodings for missingness, selection, collapsed membership, warnings, and component boundaries.
- Meet WCAG 2.2 AA contrast for text and controls.
- Include alt text and a text summary for each report figure.
- Verify layout at 200% browser zoom and with reduced motion.

## Delivery Plan

### Implementation Status (2026-11-13)

- **Phase 1 engineering implemented:** the allele-profile configuration and QC flow, deterministic analysis engine and forest behavior, rectangular/radial Sigma workspace, PNG/SVG and CSV/JSON exports, cancellable staged worker integration, launch-time workload estimate, and versioned analysis/view-state persistence.
- **Phase 2 engineering implemented:** sample/member-level selection bridging, metadata heterogeneity summaries and styling, canonical metadata/timeline filter chips, dim/hide focus, branch and selected-sample connecting-subtree focus, display rerooting, and defensive session/view-state migration.
- **Verified in repository:** focused engine/service tests (including incomparable forests and deterministic topology), complete small and showcase allele-profile Cypress journeys, export artifact checks, production compilation, and exploratory browser checks for Golden Layout sizing and dock behavior.
- **External release gates still required:** representative browser-tier benchmarks and stakeholder-reviewed workload limits, broader product-suite linked-view/save-restore contract coverage, WCAG/manual assistive-technology review, and scientific/engineering acceptance of the reference datasets and independent-method boundary.
- **Not started:** Phase 3 scientific reporting and Phase 4 validated advanced methods.

### Phase 0 Repository and Scientific Spike

Deliverables:

- finalize the supported allele token and missing-value specification;
- create golden input fixtures with expected pair metrics and topology;
- prototype compact parsing, pairwise distance, deterministic MST/forest, and both layouts in workers;
- prove that `TreeSigmaAdapter` can reuse the existing renderer without 2D regressions;
- benchmark representative sample-by-locus tiers;
- document reviewed first-release guardrails;
- confirm GrapeTree licensing and independent-implementation boundaries.

Gate: scientific reviewer approval of the distance/collapse/topology contract and engineering approval of the measured browser tier.

### Phase 1 Usable Vertical Slice

Deliverables:

- allele-profile format and configuration flow;
- QC summary and downloadable validation details;
- strict profile collapse and member mapping;
- pairwise comparable distance worker;
- deterministic Allelic MST/forest worker;
- rectangular and radial layout worker;
- docked Allelic Tree view with search, selection, fit, display root, focus, restore, inspector, and metrics;
- PNG/SVG, edge CSV, membership CSV, and analysis JSON exports;
- session round trip behind `FEATURE_FLAGS.allelicTree`.

Gate: golden topology tests pass, no main-thread long calculation, keyboard path works, and existing Sigma renderer contract tests remain green.

### Phase 2 Integrated Analysis

Deliverables:

- sample-level linked brushing with Table, Map, 2D Network, and timeline;
- canonical filter chips with hide/dim semantics;
- member-aware metadata summaries;
- selection-to-minimal-subtree focus;
- performance hardening and browser safety modes;
- complete session migration/version handling.

Gate: all linked views agree on original sample counts and selection after filters, focus, collapse, save, and restore.

### Phase 3 Scientific Reporting

Deliverables:

- frozen `ReportSnapshotV1`;
- report checklist, field review, and live preview;
- accessible standalone HTML;
- print/PDF workflow;
- figure, CSV, and JSON bundle;
- deterministic methods, limitations, and citation text.

Gate: reopening the same saved analysis produces equivalent methods, metrics, tables, and topology, with only the generation timestamp changing.

### Phase 4 Validated Advanced Methods

Deliverables are conditional on a separate scientific specification:

- missing-data-aware candidate/refinement method;
- side-by-side reference comparisons;
- algorithm naming approved by scientific and legal review;
- optional PPTX output after privacy and fidelity review.

Gate: never label a method GrapeTree or MSTree V2 equivalent based only on visual similarity.

## Test Plan

### Unit Tests

- CSV and TSV parsing, quoted fields, Unicode IDs, duplicate IDs, and empty rows.
- Missing token normalization without treating allele `0` as missing.
- Zero comparable loci and minimum-overlap boundaries.
- Mismatch and normalized distance calculations.
- Strict collapse identity and stable profile IDs.
- Deterministic equal-weight tie handling.
- Connected tree and disconnected forest invariants.
- Sample/profile selection translation.
- Radial subtree-size allocation and deterministic coordinates.
- Snapshot versioning, export scope, and CSV sanitization.

### Component and Integration Tests

- setup-step validation and retained values;
- cancel/retry behavior for each worker stage;
- inspector contents for single and collapsed profiles;
- full/focus/dim/hide count semantics;
- renderer mount, resize, WebGL recovery, and destroy;
- session save/restore and migration;
- report snapshot immutability.

### Cypress Journeys

Suggested specs:

- `cypress/e2e/ingestion/allele-profile-import.cy.ts`
- `cypress/e2e/journeys/flows/allelic-tree-workspace.cy.ts`
- `cypress/e2e/journeys/flows/allelic-tree-linked-selection.cy.ts`
- `cypress/e2e/journeys/flows/allelic-tree-filtering.contract.cy.ts`
- `cypress/e2e/view-state/allelic-tree-session.cy.ts`
- `cypress/e2e/journeys/flows/scientific-report-export.cy.ts`
- `cypress/e2e/performance/allelic-tree.perf.cy.ts`

Use Playwright/browser automation for exploratory UI work before running the focused Cypress spec. Add stable screenshots for the setup review, default tree workspace, collapsed-node inspector, focus breadcrumb, disconnected forest warning, and report preview; avoid snapshotting animation or transient progress.

### Reference Validation

- Maintain small hand-verifiable fixtures.
- Maintain published or reviewer-approved comparison datasets.
- Compare edge weights, overlap metrics, selected topology, and component counts, not only screenshots.
- Record intentional differences from GrapeTree methods.
- Run the existing Sigma/Cytoscape renderer contract matrix after adapter changes.

## Release Criteria

The first release is ready when:

- a user can configure an allele-profile file without editing it externally;
- blocking and non-blocking data-quality issues are clearly separated;
- the methods summary fully describes distance, overlap, collapse, topology, and rooting;
- repeated runs on the same input produce the same profiles, edges, and coordinates;
- low-overlap data produces an explained forest rather than fabricated connections;
- rendered profile counts never masquerade as sample counts;
- linked views operate on member sample IDs;
- focus and filters are reversible and their scope is visible;
- session restore preserves analysis and view state;
- exports contain enough provenance to reproduce the analysis;
- keyboard, contrast, zoom, reduced-motion, and screen-reader summaries pass review;
- worker cancellation and renderer cleanup leave no active jobs, listeners, graphs, or WebGL contexts;
- targeted unit, Cypress, renderer contract, session, and performance suites pass.

## Decisions Needed Before Coding

1. Which missing tokens must be supported by default, and can projects customize them?
2. Should the default edge weight be mismatch count or normalized mismatch, and what is the default minimum overlap?
3. What sample-by-locus tiers define supported, warning, and blocked workloads after benchmarking?
4. Should metadata arrive in the same allele file, a joined node file, or both?
5. Is strict identical-profile collapse always on, or should the first release allow users to disable it?
6. Which fields, if any, can reliably be identified as sensitive and excluded from reports by default?
7. Which reviewed datasets and external outputs define scientific acceptance?

The recommended starting decision is a gated Phase 0 spike followed by the Phase 1 vertical slice. This establishes the scientific contract and the complete user journey before adding advanced refinement or report packaging.
